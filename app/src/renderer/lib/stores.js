import { writable } from 'svelte/store';
import { call, onState } from './api.js';

/** Live device/state snapshot pushed from main (see Controller.getState()). */
export const state = writable({
  connected: false, ledCount: 60, reversed: false, calibrated: false,
  mode: 'static', color: { r: 255, g: 255, b: 255 }, brightness: 200,
  effect: null, speed: 50, fps: 12, effectParams: {},
  actualFps: 0, walk: { running: false },
  screenSync: { enabled: false, running: false, segments: {} },
  homekit: { available: false, enabled: false, running: false, modes: [{ id: 'rainbow', kind: 'effect' }] },
  scenes: [], audio: {},
});

/** Static effect catalog (id/name/param schemas). */
export const effects = writable([]);

/** Which menu item is showing. Shared so shortcut cards can deep-link to a
    settings view (e.g. Now → "Customize" → Effects) and the audio hotkey can
    surface the Audio view from anywhere. */
export const view = writable('now');

/** App settings (hotkeys/startup/power/ui/location/httpApi/audio). */
export const settings = writable({
  hotkeys: {}, startup: {}, power: {}, ui: {}, location: {}, httpApi: {}, audio: {},
});

export async function initStores() {
  onState((s) => state.set(s));
  const [s, fx, cfg] = await Promise.all([
    call('getState'),
    call('listEffects'),
    call('getSettings'),
  ]);
  state.set(s);
  effects.set(fx);
  settings.set(cfg);
}

export async function refreshSettings() {
  settings.set(await call('getSettings'));
}
