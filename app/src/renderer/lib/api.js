/** Thin wrapper over the preload bridge — every main-process call goes through here. */

export const call = (method, ...args) => window.rgb.call(method, ...args);
export const onState = (cb) => window.rgb.onState(cb);
export const onAudioToggle = (cb) => window.rgb.onAudioToggle(cb);
export const sendAudioFrame = (leds) => window.rgb.sendAudioFrame(leds);

/** Debounce helper for live sliders — one in-flight timer per key. */
const timers = {};
export function debounced(key, fn, ms = 120) {
  clearTimeout(timers[key]);
  timers[key] = setTimeout(fn, ms);
}
