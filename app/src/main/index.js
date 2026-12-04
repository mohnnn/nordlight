/**
 * Electron main — app lifecycle, tray, window, native integrations.
 *
 * Owns one Controller (core/controller.js) — the same single source of truth
 * the headless daemon uses — and exposes it to the renderer over IPC, to
 * HomeKit via core/homekit.js, and optionally to the LAN via core/http-api.js.
 */

const { app, ipcMain, nativeTheme, session, desktopCapturer } = require('electron');
const path = require('path');

const config = require('../../core/config');
const Controller = require('../../core/controller');
const Scenes = require('../../core/scenes');
const Scheduler = require('../../core/scheduler');
const windows = require('./windows');
const tray = require('./tray');
const power = require('./power');
const hotkeys = require('./hotkeys');
const { registerIpc, broadcastState } = require('./ipc');

// Single instance — a second launch just surfaces the existing window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let controller = null;
  let scenes = null;
  let scheduler = null;

  app.on('second-instance', () => windows.showMainWindow());

  app.whenReady().then(() => {
    const cfg = config.load();

    nativeTheme.themeSource = cfg.ui?.theme || 'system';

    // Dev runs under the stock Electron binary — give the dock the Nordlight
    // icon anyway (the packaged app gets it from the bundle).
    if (process.platform === 'darwin' && app.dock) {
      try { app.dock.setIcon(path.join(__dirname, '../../build/icon.png')); } catch (_) {}
    }

    controller = new Controller(cfg);
    scenes = new Scenes(controller);
    scheduler = new Scheduler(controller, scenes);
    scheduler.start();

    // System-audio capture for audio reactivity: grant the primary screen with
    // loopback audio when the renderer calls getDisplayMedia. On macOS this
    // rides ScreenCaptureKit; if the OS/Electron combo can't do loopback, the
    // renderer falls back to the microphone.
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
      desktopCapturer.getSources({ types: ['screen'] }).then((sources) => {
        callback({ video: sources[0], audio: 'loopback' });
      }).catch(() => callback({}));
    });

    registerIpc({ controller, scenes, scheduler, cfg });

    // Debounced state push on every mutation + a 1s tick for live counters
    // (actualFps, screen-sync cycle) — only while something is visible.
    let pushTimer = null;
    controller.on('state', () => {
      clearTimeout(pushTimer);
      pushTimer = setTimeout(() => broadcastState(controller.getState()), 30);
    });
    setInterval(() => {
      if (windows.anyVisible()) broadcastState(controller.getState());
    }, 1000);

    tray.create({ controller, scenes });
    hotkeys.apply({ controller, scenes, cfg });
    power.attach({ controller, cfg });

    // Launch-at-login → start hidden to the tray; normal launch → show window.
    const hidden = cfg.startup?.openHidden &&
      (app.getLoginItemSettings().wasOpenedAtLogin || process.argv.includes('--hidden'));
    if (!hidden) windows.showMainWindow();
  });

  // Tray app: closing the window doesn't quit.
  app.on('window-all-closed', () => {});
  app.on('activate', () => windows.showMainWindow());

  // Async teardown with a hard cap. The HID handle MUST be closed before the
  // process can exit (native read thread), but nothing is allowed to hold the
  // quit hostage — after 1.5s we exit regardless.
  let shuttingDown = false;
  app.on('before-quit', (e) => {
    if (shuttingDown) return;
    shuttingDown = true;
    e.preventDefault();
    windows.markQuitting();
    hotkeys.unregisterAll();
    if (scheduler) scheduler.stop();
    const teardown = controller ? controller.shutdown() : Promise.resolve();
    Promise.race([
      teardown,
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]).then(() => app.exit(0), () => app.exit(0));
  });
}
