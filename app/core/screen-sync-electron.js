/**
 * Screen Ambient Sync — Windows/Linux backend.
 *
 * macOS drives this off a native ScreenCaptureKit helper (screen-sync-mac.js).
 * There is no equivalent single cross-platform native API available without
 * writing and maintaining separate DXGI Desktop Duplication (Windows) and
 * X11/PipeWire (Linux) capture code — instead this rides Chromium's own
 * screen capture via Electron's `desktopCapturer` + `getUserMedia`, which
 * already wraps the native OS capture path (DXGI on Windows, X11/XSHM or the
 * PipeWire portal on Linux/Wayland) under one API. A hidden BrowserWindow
 * (native/screensync-electron/) hosts the actual <video>/<canvas> capture
 * loop — `getUserMedia` only works in a renderer — and reports sampled LED
 * colors back over IPC. Same public interface as screen-sync-mac.js, so
 * controller.js does not need to know which backend is active.
 *
 * Tradeoff vs. the mac path: goes through Chromium's compositor instead of a
 * direct GPU-downscaled IOSurface read, so expect a few frames more latency
 * and a higher CPU floor. Functionally equivalent otherwise (same edge
 * sampler, same segment/calibration format, same config).
 */

const { BrowserWindow, desktopCapturer, ipcMain, screen: electronScreen, powerMonitor } = require('electron');
const path = require('path');

const CAPTURE_HTML = path.join(__dirname, '..', 'native', 'screensync-electron', 'capture.html');

async function listDisplays() {
  const [sources, displays] = await Promise.all([
    desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }),
    Promise.resolve(electronScreen.getAllDisplays()),
  ]);
  const primaryId = electronScreen.getPrimaryDisplay().id;
  return sources.map((s, i) => {
    const displayId = Number(s.display_id) || null;
    const d = displays.find((x) => x.id === displayId);
    return {
      index: i + 1,
      name: s.name || `Display ${i + 1}`,
      main: displayId === primaryId,
      pointsWidth: d ? d.size.width : null,
      pointsHeight: d ? d.size.height : null,
      sourceId: s.id,
    };
  });
}

class ScreenSync {
  constructor(device) {
    this.device = device;
    this.enabled = false;
    this.win = null;
    this.fps = 30;
    this.smoothing = 0.5;
    this.saturationBoost = 1.15;
    this.brightness = 1.0;
    this.displayIndex = null;
    // No per-display power state is available cross-platform through Electron —
    // powerMonitor's suspend/resume is system-level (not "this monitor turned
    // off"), but it's the best signal we have on Windows/Linux and still gives
    // a nicer transition than snapping to black/full on the common case (lid
    // close, sleep/wake).
    this.fadeOnSleep = true;
    this.fadeOnWake = true;
    this.segments = {
      left: { from: 1, to: 17, reverse: false },
      top: { from: 18, to: 46, reverse: false },
      right: { from: 47, to: 60, reverse: false },
    };
    this._prev = null;
    this.lastError = null;
    this.lastCycleMs = null;
    this._lastFrameAt = 0;
    this._sources = null;
    this._fadeOutTimer = null;
    this._fadingIn = false;
    this._wakeFadeStart = 0;
    this._suspended = false;
    this._onFrame = (event, leds) => {
      if (!this.win || event.sender !== this.win.webContents) return;
      this._ingestLeds(leds);
    };
    this._onError = (event, msg) => {
      if (!this.win || event.sender !== this.win.webContents) return;
      this.lastError = msg;
    };
    this._onSuspend = () => {
      this._suspended = true;
      this._fadingIn = false;
      if (this.fadeOnSleep) this._fadeOut();
    };
    this._onResume = () => {
      this._suspended = false;
      clearInterval(this._fadeOutTimer);
      this._fadeOutTimer = null;
      if (this.fadeOnWake) { this._fadingIn = true; this._wakeFadeStart = Date.now(); }
    };
  }

  isRunning() { return !!this.win; }

  setSegments(segments) {
    this.segments = {
      left: { ...this.segments.left, ...(segments.left || {}) },
      top: { ...this.segments.top, ...(segments.top || {}) },
      right: { ...this.segments.right, ...(segments.right || {}) },
    };
    if (this.win) this._sendConfig();
  }

  start(opts = {}) {
    if (opts.segments) { this.setSegments(opts.segments); delete opts.segments; }
    Object.assign(this, opts);
    this._prev = null;
    this.lastError = null;

    if (this.win) { this._sendConfig(); return true; }

    this.win = new BrowserWindow({
      show: false,
      width: 320, height: 240,
      webPreferences: { nodeIntegration: true, contextIsolation: false, offscreen: true },
    });
    this.win.loadFile(CAPTURE_HTML);
    this.win.on('closed', () => { this.win = null; });
    ipcMain.on('screensync:frame', this._onFrame);
    ipcMain.on('screensync:error', this._onError);
    powerMonitor.on('suspend', this._onSuspend);
    powerMonitor.on('resume', this._onResume);
    this.win.webContents.once('did-finish-load', () => this._sendConfig());
    return true;
  }

  stop() {
    if (this.win) {
      try { this.win.webContents.send('screensync:stop'); } catch (_) {}
      try { this.win.close(); } catch (_) {}
      this.win = null;
    }
    ipcMain.removeListener('screensync:frame', this._onFrame);
    ipcMain.removeListener('screensync:error', this._onError);
    powerMonitor.removeListener('suspend', this._onSuspend);
    powerMonitor.removeListener('resume', this._onResume);
    clearInterval(this._fadeOutTimer);
    this._fadeOutTimer = null;
    this._fadingIn = false;
    this._suspended = false;
    this._prev = null;
  }

  async _sendConfig() {
    if (!this.win) return;
    const sourceId = await this._resolveSourceId();
    if (!sourceId) { this.lastError = 'No capturable display found.'; return; }
    this.win.webContents.send('screensync:config', {
      sourceId,
      ledCount: this.device.ledCount || 60,
      segments: this.segments,
      edge: 0.06,
      fps: this.fps,
    });
  }

  async _resolveSourceId() {
    const list = await listDisplays();
    if (!list.length) return null;
    const idx = Math.min(Math.max(1, this.displayIndex || 1), list.length) - 1;
    return list[idx].sourceId;
  }

  _ingestLeds(leds) {
    const now = Date.now();
    if (this._lastFrameAt) this.lastCycleMs = now - this._lastFrameAt;
    this._lastFrameAt = now;
    this.lastError = null;
    const rgb = leds.map(([r, g, b]) => this._enhance({ r, g, b }));
    this.device.setFrame(this._applyWakeFade(this._smooth(rgb)));
  }

  /** Ramp the last-shown frame down to black over ~600ms on suspend. */
  _fadeOut(durationMs = 600) {
    clearInterval(this._fadeOutTimer);
    const start = this._prev;
    if (!start || !start.length) return;
    const stepMs = 30;
    const totalSteps = Math.max(1, Math.round(durationMs / stepMs));
    let step = 0;
    this._fadeOutTimer = setInterval(() => {
      step++;
      const mul = Math.max(0, 1 - step / totalSteps);
      const frame = start.map((c) => ({
        r: Math.round(c.r * mul), g: Math.round(c.g * mul), b: Math.round(c.b * mul),
      }));
      this.device.setFrame(frame); // synchronous, latest-frame-wins queue — no promise to catch
      if (step >= totalSteps) { clearInterval(this._fadeOutTimer); this._fadeOutTimer = null; }
    }, stepMs);
  }

  /** Scale a frame up from black over ~600ms right after resume, instead of snapping to full. */
  _applyWakeFade(leds, durationMs = 600) {
    if (!this._fadingIn) return leds;
    const elapsed = Date.now() - this._wakeFadeStart;
    if (elapsed >= durationMs) { this._fadingIn = false; return leds; }
    const mul = Math.max(0, elapsed / durationMs);
    return leds.map((c) => ({ r: Math.round(c.r * mul), g: Math.round(c.g * mul), b: Math.round(c.b * mul) }));
  }

  _enhance({ r, g, b }) {
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const s = this.saturationBoost;
    r = lum + (r - lum) * s;
    g = lum + (g - lum) * s;
    b = lum + (b - lum) * s;
    const br = this.brightness;
    return {
      r: Math.max(0, Math.min(255, Math.round(r * br))),
      g: Math.max(0, Math.min(255, Math.round(g * br))),
      b: Math.max(0, Math.min(255, Math.round(b * br))),
    };
  }

  _smooth(leds) {
    if (!this._prev || this._prev.length !== leds.length) { this._prev = leds; return leds; }
    const a = this.smoothing;
    const out = leds.map((c, i) => {
      const p = this._prev[i];
      return {
        r: Math.round(p.r * a + c.r * (1 - a)),
        g: Math.round(p.g * a + c.g * (1 - a)),
        b: Math.round(p.b * a + c.b * (1 - a)),
      };
    });
    this._prev = out;
    return out;
  }

  status() {
    return {
      enabled: this.enabled,
      running: this.isRunning(),
      fps: this.fps,
      smoothing: this.smoothing,
      saturationBoost: this.saturationBoost,
      brightness: this.brightness,
      segments: this.segments,
      displayIndex: this.displayIndex,
      fadeOnSleep: this.fadeOnSleep,
      fadeOnWake: this.fadeOnWake,
      lastError: this.lastError,
      lastCycleMs: this.lastCycleMs,
    };
  }
}

module.exports = ScreenSync;
module.exports.listDisplays = listDisplays;
