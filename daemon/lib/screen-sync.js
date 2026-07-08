/**
 * Screen Ambient Sync — mirrors the monitor's edge colors onto the strip.
 *
 * Electron's desktopCapturer isn't available in pure Node, so this shells
 * out to macOS's built-in `screencapture` CLI (the same OS mechanism
 * Electron uses under the hood) and decodes the result with `sharp`
 * (native, libvips-backed) — no Electron, just one native image dependency.
 *
 * Requires the "Screen Recording" permission (System Settings → Privacy &
 * Security) for whichever terminal/process actually runs `node server.js`.
 *
 * PERFORMANCE: measured on the actual hardware this runs on. The first
 * instinct — crop to thin edge-band rectangles via `screencapture -R` to
 * shrink the decode — turned out to be the wrong fix: `screencapture`'s
 * fixed per-invocation overhead (talking to the WindowServer/compositor,
 * ~130-200ms) dominates regardless of crop size, and three concurrent
 * invocations contend with each other rather than truly parallelizing
 * (~365ms for three small crops). One full-screen capture pays that fixed
 * cost once (~200ms) and sharp decodes even a 6K image fast enough
 * (~60ms) that it's the *faster* overall path (~265ms vs ~390ms) — and it
 * also removes the need to know a display's exact point-resolution or
 * global position, so the same code handles any selected display (not
 * just the main one) for free.
 */

const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Lazy-loaded — sharp pulls in libvips natively and costs ~20MB+ RSS just to
// require(), even if screen sync is never used. Defer that cost until the
// first actual capture.
let sharp = null;

function runScreencapture(args) {
  return new Promise((resolve, reject) => {
    execFile('screencapture', args, (err) => (err ? reject(err) : resolve()));
  });
}

/** Decode to a raw pixel buffer — { data, width, height, channels }. */
async function decodeImage(file) {
  if (!sharp) sharp = require('sharp');
  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

/** List displays via system_profiler (no special permission needed). Index matches screencapture's -D ordering (1 = main). */
function listDisplays() {
  return new Promise((resolve) => {
    execFile('system_profiler', ['SPDisplaysDataType', '-json'], { maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve([]);
      try {
        const data = JSON.parse(stdout);
        const displays = [];
        for (const gpu of data.SPDisplaysDataType || []) {
          for (const d of gpu.spdisplays_ndrvs || []) {
            const pointsMatch = /(\d+)\s*x\s*(\d+)/.exec(d._spdisplays_resolution || d.spdisplays_resolution || '');
            const pixelsMatch = /(\d+)\s*x\s*(\d+)/.exec(d._spdisplays_pixels || d.spdisplays_pixelresolution || '');
            displays.push({
              index: displays.length + 1, // 1-based, matches screencapture -D
              name: d._name || `Display ${displays.length + 1}`,
              main: d.spdisplays_main === 'spdisplays_yes',
              pointsWidth: pointsMatch ? parseInt(pointsMatch[1], 10) : null,
              pointsHeight: pointsMatch ? parseInt(pointsMatch[2], 10) : null,
              pixelsWidth: pixelsMatch ? parseInt(pixelsMatch[1], 10) : null,
              pixelsHeight: pixelsMatch ? parseInt(pixelsMatch[2], 10) : null,
            });
          }
        }
        resolve(displays);
      } catch (_) {
        resolve([]);
      }
    });
  });
}

class ScreenSync {
  constructor(device) {
    this.device = device;
    this.enabled = false;
    this.timer = null;
    this.fps = 5; // real ceiling is ~3-4fps (capture-bound, see PERFORMANCE note above) — requesting more just gets coalesced away
    this.smoothing = 0.5; // 0 = instant, 1 = frozen
    this.saturationBoost = 1.15;
    this.brightness = 1.0;
    this.displayIndex = null; // null = main display
    // Physical layout as measured by the walk test: LEDs 1-17 left edge,
    // 18-46 top edge, 47-60 right edge. Direction within each side is a
    // best guess at a continuous perimeter path (bottom-left → top-left →
    // top-right → bottom-right) — flip `reverse` on whichever segment runs
    // backwards once you can see it lit.
    this.segments = {
      left: { from: 1, to: 17, reverse: false }, // bottom → top
      top: { from: 18, to: 46, reverse: false }, // left → right
      right: { from: 47, to: 60, reverse: false }, // top → bottom
    };
    this._prev = null;
    this._busy = false;
    this._consecutiveErrors = 0;
    this.lastError = null;
    this.lastCycleMs = null;
    this._tmpDir = os.tmpdir();
    this._pid = process.pid;
  }

  start(opts = {}) {
    this.stop();
    if (opts.segments) { this.setSegments(opts.segments); delete opts.segments; }
    Object.assign(this, opts);
    this._prev = null;
    this._consecutiveErrors = 0;
    this.lastError = null;

    const interval = 1000 / this.fps;
    this.timer = setInterval(() => this._tick(), interval);
    return true;
  }

  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this._prev = null;
    try { fs.unlinkSync(this._tmpFile()); } catch (_) {}
  }

  isRunning() { return !!this.timer; }

  setSegments(segments) {
    this.segments = {
      left: { ...this.segments.left, ...(segments.left || {}) },
      top: { ...this.segments.top, ...(segments.top || {}) },
      right: { ...this.segments.right, ...(segments.right || {}) },
    };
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
      lastError: this.lastError,
      lastCycleMs: this.lastCycleMs,
    };
  }

  _tmpFile() {
    return path.join(this._tmpDir, `rgb-led-daemon-sync-${this._pid}.jpg`);
  }

  async _tick() {
    if (this._busy) return; // previous cycle still in flight — skip rather than pile up
    this._busy = true;
    const cycleStart = Date.now();
    try {
      const n = this.device.ledCount || 60;
      const file = this._tmpFile();
      const args = this.displayIndex && this.displayIndex !== 1
        ? ['-x', '-t', 'jpg', `-D${this.displayIndex}`, file]
        : ['-x', '-t', 'jpg', '-m', file];
      await runScreencapture(args);
      const img = await decodeImage(file);
      const leds = this._sampleEdges(img, n);
      const smoothed = this._smooth(leds);
      this.device.setFrame(smoothed);
      this._consecutiveErrors = 0;
      this.lastError = null;
    } catch (err) {
      this._consecutiveErrors++;
      this.lastError = this._consecutiveErrors >= 3
        ? `Capture failing repeatedly (${err.message}). Check System Settings → Privacy & Security → Screen Recording for this terminal/app.`
        : err.message;
    } finally {
      this.lastCycleMs = Date.now() - cycleStart;
      this._busy = false;
    }
  }

  /** Average a pixel block over a rectangle, sub-sampling for speed on large images. img = { data, width, height, channels } from decodeImage(). */
  _avgRegion(img, x0, y0, x1, y1) {
    const { data: buf, width: w, height: h, channels: ch } = img;
    x0 = Math.max(0, Math.min(w - 1, Math.round(x0)));
    x1 = Math.max(x0 + 1, Math.min(w, Math.round(x1)));
    y0 = Math.max(0, Math.min(h - 1, Math.round(y0)));
    y1 = Math.max(y0 + 1, Math.min(h, Math.round(y1)));
    const stepX = Math.max(1, Math.floor((x1 - x0) / 12));
    const stepY = Math.max(1, Math.floor((y1 - y0) / 12));
    let r = 0, g = 0, b = 0, count = 0;
    for (let y = y0; y < y1; y += stepY) {
      for (let x = x0; x < x1; x += stepX) {
        const i = (y * w + x) * ch;
        r += buf[i]; g += buf[i + 1]; b += buf[i + 2];
        count++;
      }
    }
    if (!count) return { r: 0, g: 0, b: 0 };
    return this._enhance({ r: r / count, g: g / count, b: b / count });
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

  /** Fill one segment's logical LED slots (1-based from/to) by sampling t=0..1 along its edge. */
  _fillSegment(leds, n, { from, to, reverse }, sampleAt) {
    const count = to - from + 1;
    if (count <= 0) return;
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : i / (count - 1);
      const logicalIndex = reverse ? (to - i) : (from + i); // 1-based
      const idx = logicalIndex - 1; // 0-based array slot
      if (idx >= 0 && idx < n) leds[idx] = sampleAt(t, count);
    }
  }

  /** Crop left/top/right edges directly out of one full-frame image. */
  _sampleEdges(img, n) {
    const { width: w, height: h } = img;
    const leds = Array.from({ length: n }, () => ({ r: 0, g: 0, b: 0 }));
    const edge = Math.max(4, Math.floor(Math.min(w, h) * 0.06));

    this._fillSegment(leds, n, this.segments.left, (t, count) => {
      const y = h - t * h;
      return this._avgRegion(img, 0, y - h / count, edge, y);
    });
    this._fillSegment(leds, n, this.segments.top, (t, count) => {
      const x = t * w;
      return this._avgRegion(img, x, 0, x + w / count, edge);
    });
    this._fillSegment(leds, n, this.segments.right, (t, count) => {
      const y = t * h;
      return this._avgRegion(img, w - edge, y, w, y + h / count);
    });

    return leds;
  }

  _smooth(leds) {
    if (!this._prev || this._prev.length !== leds.length) {
      this._prev = leds;
      return leds;
    }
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
}

module.exports = ScreenSync;
module.exports.listDisplays = listDisplays;
