/**
 * Preload — the only bridge between the sandboxed renderer and the main
 * process. Exposes a minimal, promise-based API as window.rgb.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rgb', {
  /** Invoke a main-process method by name (see src/main/ipc.js). */
  call: (method, ...args) => ipcRenderer.invoke('rgb', method, ...args),

  /** Subscribe to pushed state. Returns an unsubscribe function. */
  onState: (cb) => {
    const listener = (e, state) => cb(state);
    ipcRenderer.on('rgb:state', listener);
    return () => ipcRenderer.removeListener('rgb:state', listener);
  },

  /** Global-hotkey request to toggle the renderer-hosted audio engine. */
  onAudioToggle: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('rgb:audio-toggle', listener);
    return () => ipcRenderer.removeListener('rgb:audio-toggle', listener);
  },

  /** Fire-and-forget per-LED frame from the audio engine (high frequency). */
  sendAudioFrame: (leds) => ipcRenderer.send('rgb:audioFrame', leds),

  platform: process.platform,
});
