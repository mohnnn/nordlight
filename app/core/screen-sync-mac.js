/**
 * Screen Ambient Sync — mirrors the monitor's edge colors onto the strip via a
 * persistent native ScreenCaptureKit helper (../native/screensync).
 *
 * The original daemon spawned macOS's `screencapture` CLI *fresh every frame*,
 * wrote a JPEG to disk, and decoded it with `sharp` (~260ms/cycle, ~3-4fps
 * ceiling). This version spawns ONE long-lived Swift helper that registers an
 * SCStream once: the GPU downscales the display, the helper reads the
 * IOSurface-backed pixel buffer, averages the left/top/right edge bands into
 * per-LED colors, and streams tiny binary frames (~180 bytes) back over a pipe
 * at up to display refresh rate (~1 vsync latency). No disk, no JPEG, no
 * per-frame subprocess, and no sharp/libvips dependency.
 *
 * Temporal smoothing (_smooth) and saturation/brightness (_enhance) stay in JS
 * so those sliders remain live without restarting the helper; the helper only
 * does the raw edge averaging + segment mapping.
 *
 * Requires the "Screen Recording" permission for whichever process launches
 * the helper (in the packaged app that's the app itself).
 */

const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

// stdout frame framing: [0xA5, 0x5A, nLo, nHi, r,g,b × n]
const MAGIC0 = 0xA5, MAGIC1 = 0x5A;

function resolveHelper() {
  if (process.env.RGB_SCREENSYNC_HELPER) return process.env.RGB_SCREENSYNC_HELPER;
  const candidates = [
    process.resourcesPath && path.join(process.resourcesPath, 'ScreenSyncHelper'),
    path.join(__dirname, '..', 'native', 'screensync', 'ScreenSyncHelper'),
  ].filter(Boolean);
  for (const c of candidates) { try { if (fs.statSync(c).isFile()) return c; } catch (_) {} }
  return candidates[candidates.length - 1]; // dev path → clearer ENOENT message
}

/** List displays. Prefer the helper's `--list`; fall back to system_profiler (no prompt). */
function listDisplays() {
  return new Promise((resolve) => {
    execFile(resolveHelper(), ['--list'], { timeout: 4000 }, (err, stdout) => {
      if (!err && stdout) {
        try { const arr = JSON.parse(stdout); if (Array.isArray(arr) && arr.length) return resolve(arr); } catch (_) {}
      }
      listViaProfiler().then(resolve);
    });
  });
}

function listViaProfiler() {
  return new Promise((resolve) => {
    execFile('system_profiler', ['SPDisplaysDataType', '-json'], { maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve([]);
      try {
        const data = JSON.parse(stdout);
        const displays = [];
        for (const gpu of data.SPDisplaysDataType || []) {
          for (const d of gpu.spdisplays_ndrvs || []) {
            const pm = /(\d+)\s*x\s*(\d+)/.exec(d._spdisplays_resolution || d.spdisplays_resolution || '');
            displays.push({
              index: displays.length + 1,
              name: d._name || `Display ${displays.length + 1}`,
              main: d.spdisplays_main === 'spdisplays_yes',
              pointsWidth: pm ? parseInt(pm[1], 10) : null,
              pointsHeight: pm ? parseInt(pm[2], 10) : null,
            });
          }
        }
        resolve(displays);
      } catch (_) { resolve([]); }
    });
  });
}

class ScreenSync {
  constructor(device) {
    this.device = device;
    this.enabled = false;
    this.helper = null;
    this._buf = Buffer.alloc(0);
    this.fps = 30;              // native path is real-time; device back-pressure coalesces
    this.smoothing = 0.5;      // 0 = instant, 1 = frozen
    this.saturationBoost = 1.15;
    this.brightness = 1.0;
    this.displayIndex = null;  // null/1 = main
    this.fadeOnSleep = true;   // fade the strip out when the helper reports the display went to sleep
    this.fadeOnWake = true;    // fade back in (from black) when it wakes, instead of snapping to full
    this.segments = {
      left: { from: 1, to: 17, reverse: false },
      top: { from: 18, to: 46, reverse: false },
      right: { from: 47, to: 60, reverse: false },
    };
    this._prev = null;
    this._consecutiveErrors = 0;
    this.lastError = null;
    this.lastCycleMs = null;
    this._lastFrameAt = 0;
    this._fadeOutTimer = null;
    this._fadingIn = false;
    this._wakeFadeStart = 0;
    this._displayAsleep = false;
  }

  isRunning() { return !!this.helper; }

  setSegments(segments) {
    this.segments = {
      left: { ...this.segments.left, ...(segments.left || {}) },
      top: { ...this.segments.top, ...(segments.top || {}) },
      right: { ...this.segments.right, ...(segments.right || {}) },
    };
    if (this.helper) this._sendConfig();
  }

  start(opts = {}) {
    if (opts.segments) { this.setSegments(opts.segments); delete opts.segments; }
    Object.assign(this, opts);
    this._prev = null;
    this._consecutiveErrors = 0;
    this.lastError = null;

    if (this.helper) { this._sendConfig(); return true; }

    const bin = resolveHelper();
    try {
      this.helper = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      this.lastError = `Could not launch capture helper (${err.message}). Build it: app/native/screensync/build.sh`;
      this.helper = null;
      return false;
    }

    this.helper.on('error', (err) => {
      this.lastError = err.code === 'ENOENT'
        ? 'Capture helper not built — run app/native/screensync/build.sh (needs Xcode command-line tools).'
        : err.message;
      this.helper = null;
    });
    // Guard against the killed helper's already-buffered stdout: 'data' can
    // still fire after stop() nulled this.helper, and an un-guarded straggler
    // frame would repaint the strip right after stop()'s caller turned it off.
    const helper = this.helper;
    helper.stdout.on('data', (chunk) => { if (this.helper === helper) this._onData(chunk); });
    this.helper.stderr.on('data', (d) => {
      // A chunk can carry more than one line (or, rarely, a partial one) —
      // this is now a control channel (STATE:*) as well as free-text log
      // lines, so split rather than assume one line per 'data' event.
      for (const raw of d.toString().split('\n')) {
        const line = raw.trim();
        if (!line) continue;
        if (line.startsWith('ERROR:')) {
          this._consecutiveErrors++;
          this.lastError = line.slice(6).trim() ||
            'Capture failing — check System Settings → Privacy & Security → Screen Recording.';
        } else if (line === 'STATE:asleep') {
          this._onDisplayAsleep();
        } else if (line === 'STATE:awake') {
          this._onDisplayAwake();
        } else {
          console.log('[screensync]', line);
        }
      }
    });
    this.helper.on('close', (code, signal) => {
      // code is null when killed by a signal (including a native crash) — that
      // must surface too, or the UI shows a silently dead toggle.
      if (!this._stopping && !this.lastError) {
        this.lastError = `capture helper exited unexpectedly (${signal || `code ${code}`}) — try again; if it persists check Screen Recording permission.`;
      }
      this.helper = null;
    });

    this._sendConfig();
    this._startWatchdog();
    return true;
  }

  /**
   * Last line of defense above the helper's own stream auto-restart: if the
   * helper process is alive (or died) but no frames have arrived for 6s while
   * sync is supposed to run, respawn it fresh. Gives up after 3 fruitless
   * respawns so a missing permission doesn't cause an endless spawn loop.
   */
  _startWatchdog() {
    clearInterval(this._watchdog);
    this._spawnedAt = Date.now();
    this._respawns = 0;
    this._watchdog = setInterval(() => {
      if (this._stopping) return;
      // No frames while the display is asleep is expected (the helper pauses
      // capture on purpose) — not a stuck helper. Don't respawn into a loop.
      if (this._displayAsleep) return;
      const lastSign = Math.max(this._lastFrameAt || 0, this._spawnedAt);
      if (Date.now() - lastSign < 6000) return;
      if (this._respawns >= 3) { clearInterval(this._watchdog); this._watchdog = null; return; }
      this._respawns++;
      console.log(`[screensync] no frames for 6s — respawning capture helper (attempt ${this._respawns})`);
      if (this.helper) { this._stopping = true; try { this.helper.kill(); } catch (_) {} this.helper = null; this._stopping = false; }
      this._spawnedAt = Date.now();
      this.start({});
    }, 3000);
  }

  stop() {
    clearInterval(this._watchdog);
    this._watchdog = null;
    clearInterval(this._fadeOutTimer);
    this._fadeOutTimer = null;
    this._fadingIn = false;
    this._displayAsleep = false;
    if (this.helper) {
      this._stopping = true; // deliberate kill — not an "unexpected exit"
      try { this.helper.kill(); } catch (_) {}
      this.helper = null;
      setTimeout(() => { this._stopping = false; }, 500);
    }
    this._buf = Buffer.alloc(0);
    this._prev = null;
  }

  /** Helper reported the target display went to sleep — fade the strip to black and go quiet (no frames will arrive until it wakes). */
  _onDisplayAsleep() {
    this._displayAsleep = true;
    this._fadingIn = false;
    if (this.fadeOnSleep) this._fadeOut();
  }

  /** Helper reported the target display woke up and is about to resume sending frames. */
  _onDisplayAwake() {
    this._displayAsleep = false;
    clearInterval(this._fadeOutTimer);
    this._fadeOutTimer = null;
    if (this.fadeOnWake) {
      this._fadingIn = true;
      this._wakeFadeStart = Date.now();
    }
  }

  /** Ramp the last-shown frame down to black over ~600ms. Runs on its own timer since no new frames arrive while asleep. */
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

  _sendConfig() {
    if (!this.helper || !this.helper.stdin.writable) return;
    const cfg = {
      displayIndex: this.displayIndex ?? 1,
      ledCount: this.device.ledCount || 60,
      segments: this.segments,
      edge: 0.06,
      fps: this.fps,
    };
    try { this.helper.stdin.write(JSON.stringify(cfg) + '\n'); } catch (_) {}
  }

  _onData(chunk) {
    this._buf = this._buf.length ? Buffer.concat([this._buf, chunk]) : chunk;
    while (this._buf.length >= 4) {
      if (this._buf[0] !== MAGIC0 || this._buf[1] !== MAGIC1) {
        const idx = this._buf.indexOf(MAGIC0, 1);
        if (idx === -1) { this._buf = Buffer.alloc(0); return; }
        this._buf = this._buf.slice(idx);
        continue;
      }
      const n = this._buf.readUInt16LE(2);
      const need = 4 + n * 3;
      if (this._buf.length < need) return;
      const body = this._buf.slice(4, need);
      this._buf = this._buf.slice(need);
      this._emitFrame(n, body);
    }
  }

  _emitFrame(n, body) {
    const now = Date.now();
    if (this._lastFrameAt) this.lastCycleMs = now - this._lastFrameAt;
    this._lastFrameAt = now;
    this._consecutiveErrors = 0;
    this.lastError = null;

    const leds = new Array(n);
    for (let i = 0; i < n; i++) {
      leds[i] = this._enhance({ r: body[i * 3], g: body[i * 3 + 1], b: body[i * 3 + 2] });
    }
    this.device.setFrame(this._applyWakeFade(this._smooth(leds)));
  }

  /** Scale a frame up from black over ~600ms right after wake, instead of snapping to full. */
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
