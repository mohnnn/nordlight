/**
 * IPC — one invoke channel ('rgb') dispatching by method name to the
 * Controller / Scenes / Scheduler / app settings, plus a fire-and-forget
 * channel for high-frequency audio frames.
 */

const { ipcMain, app, nativeTheme, systemPreferences, shell, dialog } = require('electron');
const crypto = require('crypto');

const config = require('../../core/config');
const { EFFECT_LIST } = require('../../core/effects');
const { createServer } = require('../../core/http-api');
const windows = require('./windows');
const hotkeys = require('./hotkeys');

let httpServer = null;

function startHttpApi(controller, scenes, cfg) {
  stopHttpApi();
  const { port = 8766, host = '127.0.0.1' } = cfg.httpApi || {};
  httpServer = createServer(controller, { scenes });
  httpServer.on('error', (err) => console.log('[http-api] error:', err.message));
  httpServer.listen(port, host, () => console.log(`[http-api] listening on http://${host}:${port}`));
}
function stopHttpApi() {
  if (httpServer) { try { httpServer.close(); } catch (_) {} httpServer = null; }
}

function registerIpc({ controller, scenes, scheduler, cfg }) {
  if (cfg.httpApi?.enabled) startHttpApi(controller, scenes, cfg);

  const methods = {
    // ── state / effects ──
    getState: () => controller.getState(),
    listEffects: () => EFFECT_LIST,

    // ── color / brightness / power ──
    setColor: (r, g, b) => controller.setColor(r, g, b),
    setBrightness: (v) => controller.setBrightness(v),
    off: () => controller.off(),
    toggle: () => controller.toggle(),

    // ── software effects ──
    startEffect: (id, params, speed) => controller.startEffect(id, params, speed),
    setEffectParams: (params) => controller.setEffectParams(params),
    setSpeed: (v) => controller.setSpeed(v),
    setFps: (v) => controller.setFps(v),

    // ── audio ──
    startAudio: () => controller.startAudio(),
    stopAudio: () => controller.stopAudio(),
    setAudioConfig: (patch) => controller.setAudioConfig(patch),

    // ── screen sync ──
    listDisplays: () => controller.listDisplays(),
    setScreenSyncDisplay: (i) => controller.setScreenSyncDisplay(i),
    startScreenSync: (opts) => controller.startScreenSync(opts || {}),
    stopScreenSync: () => controller.stopScreenSync(),
    setScreenSyncEnabled: (en) => controller.setScreenSyncEnabled(en),
    setScreenSyncSegments: (segs) => controller.setScreenSyncSegments(segs),

    // ── homekit ──
    homekitStatus: () => ({
      ...controller.getState().homekit,
      pincode: controller.homekitPincode,
      setupUri: controller.homekitSetupUri,
    }),
    setHomekitEnabled: (en) => controller.setHomekitEnabled(en),
    setHomekitModes: (modes) => controller.setHomekitModes(modes),

    // ── calibration ──
    autoDetect: () => controller.autoDetect(),
    walkStart: (total) => controller.startWalk(total),
    walkNext: () => controller.walkNext(),
    walkPrev: () => controller.walkPrev(),
    walkGoto: (i) => controller.walkGoto(i),
    walkStop: () => controller.walkStop(),
    confirmCalibration: (n, rev) => controller.confirmCalibration(n, rev),

    // ── scenes ──
    scenesList: () => scenes.listFull(),
    sceneSave: (name) => scenes.save(name),
    sceneApply: (id) => scenes.apply(id),
    sceneRename: (id, name) => scenes.rename(id, name),
    sceneUpdate: (id) => scenes.update(id),
    sceneRemove: (id) => scenes.remove(id),
    sceneReorder: (ids) => scenes.reorder(ids),

    // ── schedules ──
    schedulesList: () => cfg.schedules || [],
    scheduleAdd: (rule) => {
      const r = { id: crypto.randomUUID(), enabled: true, days: [], ...rule };
      cfg.schedules = [...(cfg.schedules || []), r];
      config.save(cfg); scheduler.reload();
      return cfg.schedules;
    },
    scheduleUpdate: (id, patch) => {
      cfg.schedules = (cfg.schedules || []).map((r) => (r.id === id ? { ...r, ...patch, id } : r));
      config.save(cfg); scheduler.reload();
      return cfg.schedules;
    },
    scheduleRemove: (id) => {
      cfg.schedules = (cfg.schedules || []).filter((r) => r.id !== id);
      config.save(cfg); scheduler.reload();
      return cfg.schedules;
    },
    setLocation: (lat, lon) => controller.setLocation(lat, lon),

    // ── app settings ──
    getSettings: () => ({
      hotkeys: cfg.hotkeys, startup: cfg.startup, power: cfg.power,
      ui: cfg.ui, location: cfg.location, httpApi: cfg.httpApi, audio: cfg.audio,
    }),
    setHotkeys: (patch) => {
      cfg.hotkeys = { ...cfg.hotkeys, ...patch };
      config.save(cfg);
      hotkeys.apply({ controller, scenes, cfg });
      return cfg.hotkeys;
    },
    setStartup: (patch) => {
      cfg.startup = { ...cfg.startup, ...patch };
      config.save(cfg);
      app.setLoginItemSettings({
        openAtLogin: !!cfg.startup.openAtLogin,
        openAsHidden: !!cfg.startup.openHidden,
      });
      return cfg.startup;
    },
    setPower: (patch) => {
      cfg.power = { ...cfg.power, ...patch };
      config.save(cfg);
      return cfg.power;
    },
    setUi: (patch) => {
      cfg.ui = { ...cfg.ui, ...patch };
      config.save(cfg);
      nativeTheme.themeSource = cfg.ui.theme || 'system';
      return cfg.ui;
    },
    setHttpApi: (patch) => {
      cfg.httpApi = { ...cfg.httpApi, ...patch };
      config.save(cfg);
      if (cfg.httpApi.enabled) startHttpApi(controller, scenes, cfg);
      else stopHttpApi();
      return cfg.httpApi;
    },

    // ── permissions / shell ──
    micPermission: async () => {
      const status = systemPreferences.getMediaAccessStatus('microphone');
      if (status === 'not-determined') {
        const granted = await systemPreferences.askForMediaAccess('microphone');
        return granted ? 'granted' : 'denied';
      }
      return status;
    },
    openScreenRecordingSettings: () =>
      process.platform === 'darwin'
        ? shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
        : Promise.resolve(),

    // Called when the user clicks "Start screen sync". If Screen Recording
    // isn't granted, shows a native alert and can jump straight to the right
    // System Settings pane. "Try Anyway" matters: macOS only adds an app to
    // the Screen Recording list (and shows its own one-time prompt) after the
    // app actually attempts a capture.
    //
    // Windows/Linux use Electron's desktopCapturer (core/screen-sync-electron.js),
    // which doesn't gate behind an OS permission the way macOS's TCC does — Linux
    // under a Wayland compositor may still show its own portal picker the first
    // time, outside the app's control.
    ensureScreenPermission: async () => {
      if (process.platform !== 'darwin') return { status: 'granted', choice: 'granted' };
      const status = systemPreferences.getMediaAccessStatus('screen');
      if (status === 'granted') return { status, choice: 'granted' };
      const { response } = await dialog.showMessageBox(windows.getMainWindow() || undefined, {
        type: 'warning',
        message: 'Screen Recording permission required',
        detail:
          'Screen sync mirrors your display onto the LED strip using ScreenCaptureKit, ' +
          'which needs the Screen Recording permission.\n\n' +
          'Open System Settings → Privacy & Security → Screen Recording and enable it for this app, ' +
          'then start screen sync again. If the app isn\'t in the list yet, choose "Try Anyway" once — ' +
          'macOS adds it to the list on the first capture attempt.',
        buttons: ['Open System Settings', 'Try Anyway', 'Cancel'],
        defaultId: 0,
        cancelId: 2,
      });
      if (response === 0) {
        await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
      }
      return { status, choice: ['settings', 'try', 'cancel'][response] };
    },

    // ── window / app control (tray popover) ──
    openWindow: () => { windows.showMainWindow(); },
    hideTray: () => {}, // popover hides itself on blur; kept for symmetry
    quitApp: () => { app.quit(); },
  };

  ipcMain.handle('rgb', async (e, method, ...args) => {
    const fn = methods[method];
    if (!fn) throw new Error(`unknown method: ${method}`);
    return fn(...args);
  });

  // High-frequency, fire-and-forget audio frames from the renderer's engine.
  ipcMain.on('rgb:audioFrame', (e, leds) => controller.pushAudioFrame(leds));
}

function broadcastState(state) {
  windows.broadcast('rgb:state', state);
}

module.exports = { registerIpc, broadcastState };
