/**
 * Per-LED effects engine. Each effect: (ctx) => Array<{r,g,b}> of length n,
 * where ctx = {t, n, speed, params}. t = elapsed seconds, n = LED count,
 * speed = normalized 0..1 (mapped from a 5..100 slider), params = effect options.
 *
 * Frames are emitted in LOGICAL order (index 0 = the end the user calibrated
 * as "start"); Device.setFrame() reverses physically if the strip was wired
 * the other way, so effect code never has to know about wiring direction.
 */

function hsv(h, s, v) {
  h = ((h % 360) + 360) % 360;
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
}
const lerp = (a, b, t) => a + (b - a) * t;
const lerpC = (c1, c2, t) => ({ r: Math.round(lerp(c1.r, c2.r, t)), g: Math.round(lerp(c1.g, c2.g, t)), b: Math.round(lerp(c1.b, c2.b, t)) });
const fill = (n, c) => Array.from({ length: n }, () => ({ ...c }));
const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));

const EFFECTS = {
  rainbow: ({ t, n, speed, params }) => {
    // Group LEDs into bands of the same hue instead of shifting hue every LED —
    // a single LED's hue step is too subtle to read as a distinct color, so the
    // default (12deg/LED on a 60-LED strip) looks like a washed-out blur rather
    // than bold bands. Wider bands = fewer, bolder, more saturated-looking blocks.
    const bandSize = Math.max(1, Math.round(params.bandSize ?? 4));
    const scroll = t * (10 + speed * 60);
    const bands = Math.max(1, Math.ceil(n / bandSize));
    const spread = 360 / bands;
    return Array.from({ length: n }, (_, i) => hsv(scroll + Math.floor(i / bandSize) * spread, 1, 1));
  },

  breathing: ({ t, n, speed, params }) => {
    const base = params.color || { r: 0, g: 120, b: 255 };
    const rate = 0.25 + speed * 1.5;
    const phase = (Math.sin(t * rate * Math.PI) + 1) / 2;
    const min = params.min ?? 0.05;
    const f = min + (1 - min) * phase;
    return fill(n, { r: clamp(base.r * f), g: clamp(base.g * f), b: clamp(base.b * f) });
  },

  colorFlow: ({ t, n, speed, params }) => {
    const pal = params.palette || [
      { r: 255, g: 0, b: 80 }, { r: 0, g: 120, b: 255 },
      { r: 0, g: 255, b: 160 }, { r: 255, g: 180, b: 0 },
    ];
    const rate = 0.05 + speed * 0.35;
    const pos = (t * rate) % pal.length;
    const i = Math.floor(pos);
    const c = lerpC(pal[i], pal[(i + 1) % pal.length], pos - i);
    return fill(n, c);
  },

  // User-built color train (Now view's sequencer): the palette flows along the
  // strip as a smooth drifting gradient with a gentle shimmer and occasional
  // sparkles. Deterministic (hash-based sparkle), so the UI preview matches
  // the device exactly.
  fairy: ({ t, n, speed, params }) => {
    const pal = (params.palette && params.palette.length >= 2) ? params.palette : [
      { r: 255, g: 80, b: 180 }, { r: 120, g: 80, b: 255 },
      { r: 0, g: 200, b: 255 }, { r: 120, g: 255, b: 160 }, { r: 255, g: 210, b: 80 },
    ];
    const stops = pal.length;
    // solid: the same joined color train, frozen in place — no drift, no
    // shimmer/sparkle. One effect, two moods (see the Now view's sequencer).
    const solid = !!params.solid;
    const drift = solid ? 0 : t * (0.15 + speed * 1.1) * stops;
    return Array.from({ length: n }, (_, i) => {
      const pos = (((i / n) * stops - drift) % stops + stops) % stops;
      const j = Math.floor(pos);
      const c = lerpC(pal[j], pal[(j + 1) % stops], pos - j);
      const shimmer = solid ? 1 : 0.78 + 0.22 * Math.sin(t * 2.6 + i * 1.7);
      const h = Math.sin(i * 12.9898 + Math.floor(t * 5) * 78.233) * 43758.5453;
      const sparkle = solid ? 1 : ((h - Math.floor(h)) > 0.96 ? 1.55 : 1);
      return {
        r: clamp(c.r * shimmer * sparkle),
        g: clamp(c.g * shimmer * sparkle),
        b: clamp(c.b * shimmer * sparkle),
      };
    });
  },

  comet: ({ t, n, speed, params }) => {
    const head = (t * (n * (0.3 + speed * 1.5))) % n;
    const tail = Math.max(3, Math.round(n * 0.25));
    const col = params.color || { r: 0, g: 180, b: 255 };
    return Array.from({ length: n }, (_, i) => {
      let d = (head - i + n) % n;
      if (d > tail) return { r: 0, g: 0, b: 0 };
      const f = 1 - d / tail;
      return { r: clamp(col.r * f), g: clamp(col.g * f), b: clamp(col.b * f) };
    });
  },

  meteor: ({ t, n, speed }) => {
    const leds = fill(n, { r: 0, g: 0, b: 0 });
    const count = 3;
    for (let m = 0; m < count; m++) {
      const head = (t * (n * (0.4 + speed)) + m * n / count) % n;
      const tail = Math.max(2, Math.round(n * 0.15));
      const hue = (m * 120 + t * 40) % 360;
      const col = hsv(hue, 1, 1);
      for (let k = 0; k <= tail; k++) {
        // round BEFORE the modulo — rounding a value in [n-0.5, n) up to n and
        // then taking it as an index writes leds[n], one past the end.
        const i = Math.round(head - k + n) % n;
        const f = 1 - k / tail;
        leds[i] = { r: clamp(col.r * f), g: clamp(col.g * f), b: clamp(col.b * f) };
      }
    }
    return leds;
  },

  fire: ({ t, n }) => Array.from({ length: n }, (_, i) => {
    const flick = Math.sin(t * 9 + i * 0.6) * 0.3 + Math.random() * 0.4 + 0.5;
    const heat = Math.max(0.2, Math.min(1, flick));
    return hsv(10 + heat * 35, 1, heat);
  }),

  twinkle: ({ t, n, params }) => {
    const base = params.color || { r: 10, g: 10, b: 40 };
    const leds = fill(n, base);
    const seedTime = Math.floor(t * 8);
    for (let i = 0; i < n; i++) {
      const r = Math.sin(i * 12.9898 + seedTime * 78.233) * 43758.5453;
      const v = r - Math.floor(r);
      if (v > 0.92) {
        const b = (v - 0.92) / 0.08;
        leds[i] = { r: clamp(255 * b), g: clamp(255 * b), b: clamp(255 * b) };
      }
    }
    return leds;
  },

  chase: ({ t, n, speed, params }) => {
    const col = params.color || { r: 255, g: 255, b: 255 };
    const step = Math.floor(t * (2 + speed * 18)) % 3;
    return Array.from({ length: n }, (_, i) => (i % 3 === step) ? col : { r: 0, g: 0, b: 0 });
  },

  wave: ({ t, n, speed, params }) => {
    const col = params.color || { r: 0, g: 150, b: 255 };
    const rate = 0.5 + speed * 4;
    const waves = 2;
    return Array.from({ length: n }, (_, i) => {
      const phase = (i / n) * Math.PI * 2 * waves - t * rate;
      const f = (Math.sin(phase) + 1) / 2;
      return { r: clamp(col.r * f), g: clamp(col.g * f), b: clamp(col.b * f) };
    });
  },

  ocean: ({ t, n }) => Array.from({ length: n }, (_, i) => {
    const h = 180 + Math.sin(t * 0.4 + i * 0.3) * 30;
    const v = 0.5 + Math.sin(t * 0.6 + i * 0.2) * 0.25;
    return hsv(h, 0.9, Math.max(0.15, v));
  }),

  sunset: ({ t, n }) => {
    const pal = [
      { r: 255, g: 94, b: 77 }, { r: 255, g: 154, b: 0 },
      { r: 237, g: 117, b: 188 }, { r: 90, g: 40, b: 120 },
    ];
    return Array.from({ length: n }, (_, i) => {
      const pos = ((i / n) * pal.length + t * 0.2) % pal.length;
      const j = Math.floor(pos);
      return lerpC(pal[j], pal[(j + 1) % pal.length], pos - j);
    });
  },

  police: ({ t, n }) => {
    const phase = Math.floor(t * 4) % 2;
    const half = Math.floor(n / 2);
    return Array.from({ length: n }, (_, i) => {
      const left = i < half;
      if (phase === 0) return left ? { r: 255, g: 0, b: 0 } : { r: 0, g: 0, b: 0 };
      return left ? { r: 0, g: 0, b: 0 } : { r: 0, g: 0, b: 255 };
    });
  },

  storm: ({ t, n }) => {
    if (Math.random() < 0.03) return fill(n, { r: 200, g: 220, b: 255 });
    return Array.from({ length: n }, () => {
      const dim = Math.random() < 0.02 ? 0.5 : 0.04;
      return { r: clamp(20 * dim), g: clamp(40 * dim), b: clamp(90 * dim) };
    });
  },

  gradient: ({ t, n, params }) => {
    const a = params.colorA || { r: 255, g: 0, b: 128 };
    const b = params.colorB || { r: 0, g: 128, b: 255 };
    const shift = (Math.sin(t * 0.5) + 1) / 2;
    return Array.from({ length: n }, (_, i) => {
      const f = (i / Math.max(1, n - 1) + shift) % 1;
      return lerpC(a, b, f);
    });
  },
};

// Per-effect customizable attributes, exposed to the UI via GET /api/effects so
// it can build controls without duplicating this knowledge. `type` drives which
// control renders: 'color' (hex), 'percent' (0-100 slider, sent as 0-1 fraction
// via `scale`), 'palette' (N hex color slots), 'number' (min/max slider, raw value).
const EFFECT_LIST = [
  { id: 'rainbow',   name: 'Rainbow', params: [
      { key: 'bandSize', label: 'LEDs per color', type: 'number', min: 1, max: 20, default: 4 },
    ] },
  { id: 'comet',     name: 'Comet',     params: [
      { key: 'color', label: 'Color', type: 'color', default: '#00b4ff' },
    ] },
  { id: 'meteor',    name: 'Meteor' },
  { id: 'fire',      name: 'Fire' },
  { id: 'twinkle',   name: 'Twinkle',   params: [
      { key: 'color', label: 'Base color', type: 'color', default: '#0a0a28' },
    ] },
  { id: 'chase',     name: 'Chase',     params: [
      { key: 'color', label: 'Color', type: 'color', default: '#ffffff' },
    ] },
  { id: 'wave',      name: 'Wave',      params: [
      { key: 'color', label: 'Color', type: 'color', default: '#0096ff' },
    ] },
  { id: 'breathing', name: 'Breathing', params: [
      { key: 'color', label: 'Color', type: 'color', default: '#0078ff' },
      { key: 'min', label: 'Min brightness %', type: 'percent', scale: 100, default: 5 },
    ] },
  { id: 'colorFlow', name: 'Color Flow', params: [
      { key: 'palette', label: 'Palette', type: 'palette', count: 4, default: ['#ff0050', '#0078ff', '#00ffa0', '#ffb400'] },
    ] },
  // variable-length palette — built by the Now view's color sequencer
  { id: 'fairy',     name: 'Fairy Flow', params: [
      { key: 'palette', label: 'Colors', type: 'palette', default: ['#ff50b4', '#7850ff', '#00c8ff', '#78ffa0', '#ffd250'] },
    ] },
  { id: 'ocean',     name: 'Ocean' },
  { id: 'sunset',    name: 'Sunset' },
  { id: 'gradient',  name: 'Gradient', params: [
      { key: 'colorA', label: 'Color A', type: 'color', default: '#ff0080' },
      { key: 'colorB', label: 'Color B', type: 'color', default: '#0080ff' },
    ] },
  { id: 'police',    name: 'Police' },
  { id: 'storm',     name: 'Storm' },
];

class EffectEngine {
  constructor(device) {
    this.device = device;
    this.timer = null;
    this.current = null;
    this.startTime = 0;
    // Conservative default — this strip's controller (a WCH chip) can crash
    // under sustained per-LED frame streaming; Device.queueFrame() also
    // coalesces bursts, but a lower tick rate keeps the actual write rate
    // the hardware sees well under whatever its real ceiling turns out to be.
    this.fps = 12;
    this.params = {};
    this.speed = 0.5;
  }

  setSpeed(slider) {
    this.speed = Math.max(0, Math.min(1, (slider - 5) / 95));
  }

  /** Update the running effect's custom attributes (color, palette, etc.) live, without resetting its animation phase. */
  setParams(params) {
    this.params = { ...this.params, ...params };
  }

  /** Change the tick rate live, without restarting the running effect's animation phase — for finding this strip's safe streaming-rate ceiling. */
  setFps(fps) {
    this.fps = Math.max(1, Math.min(60, fps | 0));
    if (this.timer) this._restartTimer();
  }

  start(effectId, params = {}) {
    this.stop();
    if (!EFFECTS[effectId]) return false;
    this.current = effectId;
    this.params = params;
    if (params.speed !== undefined) this.setSpeed(params.speed);
    this.startTime = Date.now();
    this._lastFrame = null;
    this._restartTimer();
    return true;
  }

  _restartTimer() {
    if (this.timer) clearInterval(this.timer);
    const interval = 1000 / this.fps;
    this.timer = setInterval(async () => {
      const n = this.device.ledCount || 60;
      const t = (Date.now() - this.startTime) / 1000;
      const leds = EFFECTS[this.current]({ t, n, speed: this.speed, params: this.params });

      const key = leds.map(c => `${c.r},${c.g},${c.b}`).join('|');
      if (key === this._lastFrame) return;
      this._lastFrame = key;

      try { await this.device.setFrame(leds); } catch (_) {}
    }, interval);
  }

  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.current = null;
  }

  isRunning() { return !!this.timer; }
}

module.exports = { EffectEngine, EFFECTS, EFFECT_LIST, hsv };
