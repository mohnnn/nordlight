/**
 * Scheduler — time-of-day and sunrise/sunset automation, plus a gradual
 * "wake light" brightness ramp.
 *
 * rule = {
 *   id, enabled,
 *   type: 'clock' | 'sunrise' | 'sunset',
 *   at: 'HH:MM',              // type 'clock'
 *   offsetMin: 0,             // sunrise/sunset ±minutes
 *   days: [0..6],             // weekdays (0=Sun); empty = every day
 *   action: { kind: 'on'|'off'|'scene'|'wakeLight', sceneId, durationMin,
 *             targetBrightness, color },
 * }
 *
 * Sunrise/sunset use a trimmed SunCalc algorithm (needs cfg.location.lat/lon).
 */

const rad = Math.PI / 180;
const dayMs = 86400000;
const J1970 = 2440588, J2000 = 2451545;
const e = rad * 23.4397;

const toJulian = (date) => date.valueOf() / dayMs - 0.5 + J1970;
const fromJulian = (j) => new Date((j + 0.5 - J1970) * dayMs);
const toDays = (date) => toJulian(date) - J2000;
const solarMeanAnomaly = (d) => rad * (357.5291 + 0.98560028 * d);
function eclipticLongitude(M) {
  const C = rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  return M + C + rad * 102.9372 + Math.PI;
}
const declination = (l) => Math.asin(Math.sin(e) * Math.sin(l));
const J0 = 0.0009;
const solarTransitJ = (ds, M, L) => J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
function hourAngle(h, phi, d) {
  return Math.acos((Math.sin(h) - Math.sin(phi) * Math.sin(d)) / (Math.cos(phi) * Math.cos(d)));
}

/** { sunrise, sunset } as Date objects, or null (polar day/night). */
function sunTimes(date, lat, lng) {
  const lw = rad * -lng;
  const phi = rad * lat;
  const d = toDays(date);
  const n = Math.round(d - J0 - lw / (2 * Math.PI));
  const ds = J0 + (0 + lw) / (2 * Math.PI) + n;
  const M = solarMeanAnomaly(ds);
  const L = eclipticLongitude(M);
  const dec = declination(L);
  const Jnoon = solarTransitJ(ds, M, L);
  const w = hourAngle(-0.833 * rad, phi, dec);
  if (Number.isNaN(w)) return null;
  const Jset = solarTransitJ(J0 + (w + lw) / (2 * Math.PI) + n, M, L);
  const Jrise = Jnoon - (Jset - Jnoon);
  return { sunrise: fromJulian(Jrise), sunset: fromJulian(Jset) };
}

const pad = (n) => String(n).padStart(2, '0');
const stampMinute = (d) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}-${pad(d.getMinutes())}`;

class Scheduler {
  constructor(controller, scenes) {
    this.controller = controller;
    this.scenes = scenes;
    this.cfg = controller.cfg;
    this.timer = null;
    this._fired = new Map();
    this._wake = null;
  }

  start() {
    this.stop();
    this.timer = setInterval(() => this._tick(), 20000); // 20s poll never misses a minute
    this._tick();
  }

  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this._stopWake();
  }

  reload() { if (this.timer) this._tick(); }

  _triggerFor(rule, now) {
    if (rule.type === 'clock') {
      const [h, m] = String(rule.at || '00:00').split(':').map((x) => parseInt(x, 10) || 0);
      const d = new Date(now); d.setHours(h, m, 0, 0);
      return d;
    }
    const { lat, lon } = this.cfg.location || {};
    if (lat == null || lon == null) return null;
    const t = sunTimes(now, lat, lon);
    if (!t) return null;
    const base = rule.type === 'sunrise' ? t.sunrise : t.sunset;
    return new Date(base.getTime() + (rule.offsetMin || 0) * 60000);
  }

  _tick() {
    const now = new Date();
    for (const rule of this.cfg.schedules || []) {
      if (!rule.enabled) continue;
      if (rule.days && rule.days.length && !rule.days.includes(now.getDay())) continue;
      const trig = this._triggerFor(rule, now);
      if (!trig) continue;
      if (stampMinute(trig) !== stampMinute(now)) continue;
      if (this._fired.get(rule.id) === stampMinute(now)) continue;
      this._fired.set(rule.id, stampMinute(now));
      this._fire(rule).catch((err) => console.log('[scheduler] fire failed:', err.message));
    }
  }

  async _fire(rule) {
    const a = rule.action || {};
    console.log(`[scheduler] firing ${rule.id} → ${a.kind}`);
    switch (a.kind) {
      case 'off': return this.controller.off();
      case 'on': {
        const c = this.cfg.color || { r: 255, g: 255, b: 255 };
        await this.controller.setBrightness(this.cfg.brightness || 200);
        return this.controller.setColor(c.r, c.g, c.b);
      }
      case 'scene': return this.scenes.apply(a.sceneId);
      case 'wakeLight': return this._startWake(a);
      default: return null;
    }
  }

  async _startWake({ durationMin = 15, targetBrightness = 255, color = { r: 255, g: 160, b: 60 } }) {
    this._stopWake();
    const steps = Math.max(1, Math.min(255, Math.round(durationMin * 4))); // ~15s/step
    const stepMs = (durationMin * 60000) / steps;
    const target = Math.max(1, Math.min(255, targetBrightness | 0));
    let i = 0;
    await this.controller.setColor(color.r, color.g, color.b);
    await this.controller.setBrightness(1);
    this._wake = setInterval(async () => {
      i++;
      const b = Math.max(1, Math.round((i / steps) * target));
      try { await this.controller.setBrightness(b); } catch (_) {}
      if (i >= steps) this._stopWake();
    }, stepMs);
  }

  _stopWake() { if (this._wake) { clearInterval(this._wake); this._wake = null; } }
}

module.exports = Scheduler;
module.exports.sunTimes = sunTimes;
