/**
 * AudioEngine — Web Audio analysis driving per-LED frames.
 *
 * Sources:
 *   'mic'    — getUserMedia microphone (processing disabled for honest levels)
 *   'system' — getDisplayMedia loopback audio; main's DisplayMediaRequestHandler
 *              grants the primary screen + 'loopback'. If the OS/Electron combo
 *              can't do loopback, start() throws and the caller falls back to mic.
 *
 * Modes (n = LED count):
 *   'spectrum' — log-spaced FFT bins mapped across the strip, hue by position
 *   'vu'       — overall level lights k of n LEDs, green → amber → red
 *   'pulse'    — beat-follow envelope scales a base color across all LEDs
 *
 * Frames are throttled to ~30/s; the device's latest-frame-wins writer
 * coalesces further if the hardware can't keep up.
 */

import { hsvToRgb } from './colors.js';
import { sendAudioFrame } from './api.js';

const FRAME_MS = 33;

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.analyser = null;
    this.stream = null;
    this.raf = 0;
    this.running = false;
    this.source = 'mic';
    this.mode = 'spectrum';
    this.sensitivity = 1.0;
    this.smoothing = 0.6;
    this.baseColor = { r: 0, g: 120, b: 255 };
    this.ledCount = 60;
    this.onLevels = null; // (Uint8Array bins, 0..1 level) => void — for the UI visualizer
    this._lastSend = 0;
    this._envelope = 0;
    this._avgEnergy = 0;
  }

  async start(opts = {}) {
    Object.assign(this, opts);
    await this.stop();

    if (this.source === 'system') {
      // Video track is required by getDisplayMedia; we only keep the audio.
      this.stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });
      if (!this.stream.getAudioTracks().length) {
        this.stream.getTracks().forEach((t) => t.stop());
        this.stream = null;
        throw new Error('System audio loopback unavailable — falling back to microphone.');
      }
      this.stream.getVideoTracks().forEach((t) => t.stop());
    } else {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    }

    this.ctx = new AudioContext();
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = Math.max(0, Math.min(0.95, this.smoothing));
    src.connect(this.analyser);

    this.running = true;
    this._loop();
  }

  async stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    if (this.stream) { this.stream.getTracks().forEach((t) => t.stop()); this.stream = null; }
    if (this.ctx) { try { await this.ctx.close(); } catch (_) {} this.ctx = null; }
    this.analyser = null;
  }

  setConfig(patch) {
    Object.assign(this, patch);
    if (this.analyser && patch.smoothing !== undefined) {
      this.analyser.smoothingTimeConstant = Math.max(0, Math.min(0.95, this.smoothing));
    }
  }

  _loop() {
    if (!this.running || !this.analyser) return;
    this.raf = requestAnimationFrame(() => this._loop());

    const bins = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(bins);

    // Overall level (weighted toward low/mid where music energy lives)
    let sum = 0;
    const usable = Math.floor(bins.length * 0.6);
    for (let i = 0; i < usable; i++) sum += bins[i];
    const level = Math.min(1, (sum / usable / 255) * 1.6 * this.sensitivity);

    if (this.onLevels) this.onLevels(bins, level);

    const now = performance.now();
    if (now - this._lastSend < FRAME_MS) return;
    this._lastSend = now;

    const n = this.ledCount;
    let leds;
    if (this.mode === 'vu') {
      const lit = Math.round(level * n);
      leds = Array.from({ length: n }, (_, i) => {
        if (i >= lit) return { r: 0, g: 0, b: 0 };
        const t = i / Math.max(1, n - 1);
        return hsvToRgb(120 - t * 120, 1, 1); // green → red
      });
    } else if (this.mode === 'pulse') {
      // Beat follow: envelope jumps on energy spikes vs the rolling average, decays smoothly.
      this._avgEnergy = this._avgEnergy * 0.95 + level * 0.05;
      const spike = level > this._avgEnergy * 1.25 ? level : 0;
      this._envelope = Math.max(spike, this._envelope * 0.88);
      const f = Math.max(0.04, this._envelope);
      const c = this.baseColor;
      leds = Array.from({ length: n }, () => ({
        r: Math.round(c.r * f), g: Math.round(c.g * f), b: Math.round(c.b * f),
      }));
    } else {
      // spectrum: log-spaced bins across the strip, hue sweeps along it
      leds = Array.from({ length: n }, (_, i) => {
        const t = i / Math.max(1, n - 1);
        const bin = Math.min(bins.length - 1, Math.floor(Math.pow(t, 1.7) * usable));
        const e = Math.min(1, (bins[bin] / 255) * this.sensitivity * 1.3);
        return hsvToRgb(260 - t * 260, 1, e * e); // squared for punchier darks
      });
    }

    sendAudioFrame(leds);
  }
}
