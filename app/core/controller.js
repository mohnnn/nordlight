/**
 * Controller — the single source of truth for light state.
 *
 * All the orchestration the original daemon kept inline in server.js (the
 * `state` object, mode transitions, save-on-change, homekit.update bookkeeping)
 * lives here so it can be driven identically by:
 *   - the Electron main process (IPC),
 *   - the optional localhost HTTP API (core/http-api.js, for remote/Tailscale),
 *   - HomeKit / Siri (core/homekit.js callbacks).
 *
 * Emits 'state' (the full getState() payload) after every mutation.
 */

const EventEmitter = require('events');

const Device = require('./device');
const Detector = require('./detect');
const { EffectEngine } = require('./effects');
const ScreenSync = require('./screen-sync');
const { HomeKitBridge } = require('./homekit');
const config = require('./config');

class Controller extends EventEmitter {
  constructor(cfg) {
    super();
    this.cfg = cfg;

    this.device = new Device();
    this.device.setLedCount(cfg.ledCount);
    this.device.setReversed(cfg.reversed);
    this.device.setCalibrated(cfg.calibrated);

    this.detector = new Detector(this.device);
    this.effects = new EffectEngine(this.device);

    this.screenSync = new ScreenSync(this.device);
    Object.assign(this.screenSync, {
      enabled: !!cfg.screenSync.enabled,
      fps: cfg.screenSync.fps,
      smoothing: cfg.screenSync.smoothing,
      saturationBoost: cfg.screenSync.saturationBoost,
      brightness: cfg.screenSync.brightness,
      displayIndex: cfg.screenSync.displayIndex,
      fadeOnSleep: cfg.screenSync.fadeOnSleep,
      fadeOnWake: cfg.screenSync.fadeOnWake,
    });
    this.screenSync.setSegments(cfg.screenSync.segments);

    this.state = {
      mode: 'static', // static | effect | off | screen-sync | audio
      color: cfg.color || { r: 255, g: 255, b: 255 },
      brightness: cfg.brightness,
      effect: null,
      speed: 50,
      fps: cfg.fps,
    };
    this.effects.setFps(this.state.fps);

    this.homekit = new HomeKitBridge({
      cfg: cfg.homekitApp,
      initialColor: this.state.color,
      save: () => this.save(),
      onSet: ({ on, brightness, rgb }) => {
        this.effects.stop();
        this.screenSync.stop();
        if (on === false) {
          this.device.turnOff();
          this.state.mode = 'off';
        } else {
          this.device.setBrightness(brightness);
          this.device.setColor(rgb.r, rgb.g, rgb.b);
          this.state.mode = 'static';
          this.state.color = rgb;
          this.state.brightness = brightness;
          this.cfg.color = rgb;
          this.cfg.brightness = brightness;
          this.save();
        }
        this.state.effect = null;
        this.homekit.update({ effect: null });
        this._emit();
      },
      onEffect: (kind, id, on) => {
        if (kind === 'screenSync') {
          if (on) {
            const result = this.startScreenSync();
            // Screen Sync is off in the app itself — nothing to start; reflect
            // the switch back off instead of leaving it stuck "on" with no effect.
            if (result?.error) this.homekit.update({ effect: null });
          } else {
            this.off();
          }
          return;
        }
        this.screenSync.stop();
        if (on) {
          // Effects stream per-LED color (separate from the hardware brightness
          // register) and never touch brightness — reassert it so a stale/near-
          // zero register from an earlier off doesn't make this invisible.
          this._reassertBrightness();
          // Honor the user's saved customization for this effect (color, min,
          // and especially speed) exactly as the Effects view would apply it —
          // saved speed wins over the session slider default.
          const params = this.cfg.effectParams[id] || {};
          if (params.speed !== undefined) this.state.speed = params.speed;
          this.effects.start(id, { speed: this.state.speed, ...params });
          this.state.mode = 'effect';
          this.state.effect = id;
          this.homekit.update({ on: true, effect: id });
        } else {
          this.effects.stop();
          this.state.mode = 'off';
          this.state.effect = null;
          this.device.turnOff().catch(() => {});
          this.homekit.update({ on: false });
        }
        this._emit();
      },
    });
    if (cfg.homekitApp.enabled) this.homekit.start();

    this.device.startWatch(2500);
    this.device.setBrightness(this.state.brightness).catch(() => {});

    this.device.on('status', (s) => { console.log('[status]', JSON.stringify(s)); this._emit(); });
    this.device.on('reportedCount', (n) =>
      console.log('[device] firmware reported LED count (informational only, not auto-applied):', n));
  }

  save() { config.save(this.cfg); }
  _emit() { this.emit('state', this.getState()); }

  /**
   * Reassert hardware brightness to full before turning on an effect/audio/sync — a
   * running effect already drives per-LED color/intensity itself, so the hardware
   * brightness register is just a dimmer on top of that and should be all the way up.
   * This also fixes state.brightness getting pinned near zero: the Home app's
   * brightness slider sends a stream of intermediate values while being dragged down
   * to off (e.g. 200 -> ... -> 2), each persisted as the "current" brightness before
   * the final on:false write lands, which would otherwise make the next "turn on
   * Rainbow" invisibly dim. Also pushes the new value back into HomeKit — otherwise
   * the Home app's own cached Brightness characteristic stays stale, which it renders
   * as the tile looking "off" even after the On characteristic goes true.
   */
  _reassertBrightness() {
    this.state.brightness = 255;
    this.cfg.brightness = 255;
    this.save();
    this.device.setBrightness(255).catch(() => {});
    this.homekit.update({ brightness255: 255 });
  }

  getState() {
    return {
      connected: this.device.connected,
      ledCount: this.device.ledCount,
      reversed: this.device.reversed,
      calibrated: this.cfg.calibrated,
      mode: this.state.mode,
      color: this.state.color,
      brightness: this.state.brightness,
      effect: this.state.effect,
      speed: this.state.speed,
      fps: this.state.fps,
      effectParams: this.cfg.effectParams,
      actualFps: this.device.actualFps,
      walk: this.detector.state(),
      screenSync: this.screenSync.status(),
      homekit: {
        available: this.homekit.available(),
        enabled: this.cfg.homekitApp.enabled,
        running: this.homekit.isRunning(),
        modes: this.homekit.modes,
      },
      scenes: (this.cfg.scenes || []).map(({ id, name }) => ({ id, name })),
      audio: this.cfg.audio,
    };
  }

  _persistCalibration() {
    this.cfg.ledCount = this.device.ledCount;
    this.cfg.reversed = this.device.reversed;
    this.cfg.calibrated = true;
    this.save();
  }

  // ── Color / brightness / off ────────────────────────────────────────────
  async setColor(r, g, b) {
    r |= 0; g |= 0; b |= 0;
    this.effects.stop();
    this.screenSync.stop();
    await this.device.setColor(r, g, b);
    this.state.mode = 'static';
    this.state.color = { r, g, b };
    this.state.effect = null;
    this.cfg.color = this.state.color;
    this.save();
    this.homekit.update({ on: true, r, g, b, effect: null });
    this._emit();
    return this.getState();
  }

  async setBrightness(value) {
    const v = Math.max(1, Math.min(255, value | 0));
    await this.device.setBrightness(v);
    this.state.brightness = v;
    this.cfg.brightness = v;
    this.save();
    this.homekit.update({ brightness255: v });
    this._emit();
    return this.getState();
  }

  async off() {
    this.effects.stop();
    this.screenSync.stop();
    // Leave audio mode BEFORE the await — pushAudioFrame() gates on
    // mode === 'audio', and a frame slipping through during the turnOff
    // write would repaint the strip right after it went dark.
    this.state.mode = 'off';
    this.state.effect = null;
    await this.device.turnOff();
    this.homekit.update({ on: false, effect: null });
    this._emit();
    return this.getState();
  }

  /** Convenience toggle for tray/hotkey: off if lit, else restore last color. */
  async toggle() {
    if (this.state.mode === 'off') {
      const c = this.state.color;
      return this.setColor(c.r, c.g, c.b);
    }
    return this.off();
  }

  // ── Software effects ─────────────────────────────────────────────────────
  startEffect(id, params = {}, speed) {
    if (speed !== undefined) this.state.speed = speed;
    this.screenSync.stop();
    this._reassertBrightness();
    const ok = this.effects.start(id, { ...params, speed: this.state.speed });
    if (!ok) return { error: 'unknown effect: ' + id };
    this.state.mode = 'effect';
    this.state.effect = id;
    if (Object.keys(params).length) {
      this.cfg.effectParams[id] = params;
      this.save();
    }
    this.homekit.update({ on: true, effect: id });
    this._emit();
    return this.getState();
  }

  setEffectParams(params = {}) {
    if (this.state.mode === 'effect' && this.state.effect) {
      // speed rides inside each effect's params (per-effect speed) — apply it
      // to the running engine live, like any other attribute
      if (params.speed !== undefined) {
        const v = Math.max(5, Math.min(100, params.speed | 0));
        this.state.speed = v;
        this.effects.setSpeed(v);
      }
      this.effects.setParams(params);
      this.cfg.effectParams[this.state.effect] = { ...this.cfg.effectParams[this.state.effect], ...params };
      this.save();
    }
    this._emit();
    return this.getState();
  }

  setSpeed(value) {
    const v = Math.max(5, Math.min(100, value | 0));
    this.state.speed = v;
    this.effects.setSpeed(v);
    this._emit();
    return this.getState();
  }

  setFps(value) {
    const v = Math.max(1, Math.min(60, value | 0));
    this.effects.setFps(v);
    this.state.fps = v;
    this.cfg.fps = v;
    this.save();
    this._emit();
    return this.getState();
  }

  // ── Audio reactivity (per-LED frames streamed in from the renderer) ──────
  startAudio() {
    this.effects.stop();
    this.screenSync.stop();
    this._reassertBrightness();
    this.state.mode = 'audio';
    this.state.effect = null;
    this.homekit.update({ on: true, effect: null });
    this._emit();
    return this.getState();
  }

  stopAudio() {
    if (this.state.mode === 'audio') { this.state.mode = 'static'; this._emit(); }
    return this.getState();
  }

  /** Push one externally-generated per-LED frame. Ignored unless in audio mode. */
  pushAudioFrame(leds) {
    if (this.state.mode === 'audio' && Array.isArray(leds)) this.device.setFrame(leds);
  }

  setAudioConfig(patch = {}) {
    this.cfg.audio = { ...this.cfg.audio, ...patch };
    this.save();
    this._emit();
    return this.getState();
  }

  // ── Screen sync ──────────────────────────────────────────────────────────
  async listDisplays() { return ScreenSync.listDisplays(); }

  setScreenSyncDisplay(index) {
    this.screenSync.displayIndex = index ?? null;
    this.cfg.screenSync.displayIndex = this.screenSync.displayIndex;
    this.save();
    this._emit();
    return this.getState();
  }

  startScreenSync(opts = {}) {
    if (!this.screenSync.enabled) return { error: 'Screen Sync is disabled — enable it first' };
    this.effects.stop();
    this._reassertBrightness();
    const ok = this.screenSync.start(opts);
    this.state.mode = 'screen-sync';
    this.state.effect = null;
    this.cfg.screenSync = {
      enabled: this.screenSync.enabled,
      fps: this.screenSync.fps,
      smoothing: this.screenSync.smoothing,
      saturationBoost: this.screenSync.saturationBoost,
      brightness: this.screenSync.brightness,
      displayIndex: this.screenSync.displayIndex,
      fadeOnSleep: this.screenSync.fadeOnSleep,
      fadeOnWake: this.screenSync.fadeOnWake,
      segments: this.screenSync.segments,
    };
    this.save();
    // 'screenSync' is a sentinel (not a real effect id) the HomeKit bridge maps
    // to its own Switch service, alongside the per-effect ones.
    this.homekit.update({ on: true, effect: 'screenSync' });
    this._emit();
    return { ok, state: this.getState() };
  }

  stopScreenSync() {
    this.screenSync.stop();
    if (this.state.mode === 'screen-sync') this.state.mode = 'static';
    this.homekit.update({ effect: null });
    this._emit();
    return this.getState();
  }

  setScreenSyncEnabled(enabled) {
    enabled = !!enabled;
    this.screenSync.enabled = enabled;
    this.cfg.screenSync.enabled = enabled;
    this.save();
    if (!enabled) {
      this.screenSync.stop();
      if (this.state.mode === 'screen-sync') this.state.mode = 'static';
    }
    this._emit();
    return this.getState();
  }

  setScreenSyncSegments(segments) {
    this.screenSync.setSegments(segments);
    this.cfg.screenSync.segments = this.screenSync.segments;
    this.save();
    this._emit();
    return this.getState();
  }

  // ── HomeKit ──────────────────────────────────────────────────────────────
  get homekitPincode() { return this.homekit.pincode; }
  get homekitSetupUri() { return this.homekit.setupUri; }

  setHomekitEnabled(enabled) {
    enabled = !!enabled;
    this.cfg.homekitApp.enabled = enabled;
    this.save();
    if (enabled) this.homekit.start(); else this.homekit.stop();
    this._emit();
    return this.getState();
  }

  // ── Detection / calibration ──────────────────────────────────────────────
  async autoDetect() { return { count: await this.detector.autoCount(2500) }; }
  startWalk(total) { const r = this.detector.startWalk(total || this.device.ledCount || 60); this._emit(); return r; }
  walkNext() { const r = this.detector.next() || { running: false }; this._emit(); return r; }
  walkPrev() { const r = this.detector.prev() || { running: false }; this._emit(); return r; }
  walkGoto(index) { const r = this.detector.goto(index) || { running: false }; this._emit(); return r; }
  walkStop() { this.detector.stopWalk(); this._emit(); return { running: false }; }

  confirmCalibration(ledCount, reversed) {
    this.detector.stopWalk();
    const total = Math.max(1, Math.min(253, ledCount | 0));
    this.device.setLedCount(total);
    this.device.setReversed(!!reversed);
    this.device.setCalibrated(true);
    this._persistCalibration();
    this._emit();
    return this.getState();
  }

  // ── Location (for sunrise/sunset schedules) ──────────────────────────────
  setLocation(lat, lon) {
    this.cfg.location = { lat, lon };
    this.save();
    this._emit();
    return this.getState();
  }

  // ── Scenes support ───────────────────────────────────────────────────────
  snapshot() {
    return {
      mode: this.state.mode,
      color: { ...this.state.color },
      brightness: this.state.brightness,
      effect: this.state.effect,
      speed: this.state.speed,
      effectParams: this.state.effect ? (this.cfg.effectParams[this.state.effect] || {}) : {},
      screenSync: this.screenSync.status(),
    };
  }

  async applySnapshot(snap) {
    if (!snap) return this.getState();
    await this.setBrightness(snap.brightness ?? this.state.brightness);
    switch (snap.mode) {
      case 'off': return this.off();
      case 'effect': return this.startEffect(snap.effect, snap.effectParams || {}, snap.speed);
      case 'screen-sync':
        this.setScreenSyncEnabled(true);
        return (this.startScreenSync(snap.screenSync || {}).state) || this.getState();
      case 'audio': return this.startAudio();
      case 'static':
      default: return this.setColor(snap.color.r, snap.color.g, snap.color.b);
    }
    return this.getState();
  }

  /** Full teardown for app quit. Must close the HID handle (see Device.disconnect) or the process hangs on exit. */
  async shutdown() {
    this.effects.stop();
    this.screenSync.stop();
    try { this.homekit.stop(); } catch (_) {}
    await this.device.disconnect().catch(() => {});
  }
}

module.exports = Controller;
