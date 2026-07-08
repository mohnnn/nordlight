/**
 * Audio controller — a single app-lifetime AudioEngine, lifted OUT of the
 * Audio view.
 *
 * The engine used to live inside Audio.svelte, which broke it three ways:
 *   - navigating to another tab unmounted the view → onDestroy stopped audio;
 *   - the global "toggle audio" hotkey only worked while the Audio tab was
 *     open (its onAudioToggle subscription only existed while mounted);
 *   - a hidden window has its requestAnimationFrame paused by Chromium, so no
 *     frames were produced.
 *
 * Owning the engine here (App subscribes once, always mounted) fixes all three:
 * audio survives tab switches, the hotkey works from anywhere, and the Audio
 * view is now just a control panel that registers its visualizer while open.
 */

import { get, writable } from 'svelte/store';
import { AudioEngine } from './audio.js';
import { call } from './api.js';
import { state } from './stores.js';

const engine = new AudioEngine();

export const audioRunning = writable(false);
export const audioError = writable('');

let levelsHook = null;
/** The Audio view registers its spectrum visualizer while mounted; null clears it. */
export function setLevelsHook(cb) {
  levelsHook = cb || null;
  engine.onLevels = levelsHook;
}

let cfg = {
  source: 'mic',
  mode: 'spectrum',
  sensitivity: 1,
  smoothing: 0.6,
  baseColor: { r: 0, g: 120, b: 255 },
};

/** Merge new audio settings and push them to the running engine live. */
export function configureAudio(patch = {}) {
  cfg = { ...cfg, ...patch };
  engine.setConfig({ ...cfg, onLevels: levelsHook });
}

export async function startAudio() {
  audioError.set('');
  try {
    if (cfg.source === 'mic') {
      const perm = await call('micPermission');
      if (perm !== 'granted') {
        audioError.set('Microphone access denied — allow it in System Settings → Privacy & Security.');
        return;
      }
    }
    await call('startAudio');
    const opts = { ...cfg, ledCount: get(state).ledCount || 60, onLevels: levelsHook };
    try {
      await engine.start(opts);
    } catch (e) {
      if (cfg.source === 'system') {
        // loopback unavailable → fall back to the microphone
        audioError.set(e.message);
        cfg.source = 'mic';
        await engine.start({ ...opts, source: 'mic' });
      } else throw e;
    }
    audioRunning.set(true);
  } catch (e) {
    audioError.set(e.message || String(e));
    await call('stopAudio').catch(() => {});
    audioRunning.set(false);
  }
}

export async function stopAudio() {
  await engine.stop();
  await call('stopAudio').catch(() => {});
  audioRunning.set(false);
}

export async function toggleAudio() {
  if (get(audioRunning)) await stopAudio();
  else await startAudio();
}

/** Stop the engine if another mode (scene/effect/screen-sync/off) took over on the device. */
export function stopIfSuperseded(mode) {
  if (get(audioRunning) && mode !== 'audio') stopAudio();
}
