/**
 * Global hotkeys — system-wide shortcuts registered from cfg.hotkeys
 * (Electron accelerator strings; null = unbound). Re-applied whenever the
 * user edits them in Setup.
 */

const { globalShortcut } = require('electron');

const windows = require('./windows');

function apply({ controller, scenes, cfg }) {
  globalShortcut.unregisterAll();

  const actions = {
    toggleOnOff: () => controller.toggle(),
    nextScene: () => scenes.cycle(1),
    prevScene: () => scenes.cycle(-1),
    toggleScreenSync: () => {
      if (controller.state.mode === 'screen-sync') controller.stopScreenSync();
      else { controller.setScreenSyncEnabled(true); controller.startScreenSync({}); }
    },
    // The audio engine lives in the renderer (Web Audio) and is driven by
    // requestAnimationFrame, which Chromium pauses while the window is hidden —
    // so always show + focus the window (not just when it's missing) before
    // asking the renderer to flip its engine.
    toggleAudio: () => {
      windows.showMainWindow();
      windows.broadcast('rgb:audio-toggle', {});
    },
  };

  for (const [key, accelerator] of Object.entries(cfg.hotkeys || {})) {
    if (!accelerator || !actions[key]) continue;
    try {
      const ok = globalShortcut.register(accelerator, actions[key]);
      if (!ok) console.log(`[hotkeys] could not register ${accelerator} for ${key} (taken by another app?)`);
    } catch (err) {
      console.log(`[hotkeys] invalid accelerator "${accelerator}" for ${key}: ${err.message}`);
    }
  }
}

function unregisterAll() { globalShortcut.unregisterAll(); }

module.exports = { apply, unregisterAll };
