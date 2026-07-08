/**
 * Runs the actual HAP accessory server for the Electron app's HomeKit bridge.
 *
 * hap-nodejs hard-requires the 'chacha20-poly1305' cipher for HAP session
 * encryption. Electron's bundled Node is linked against BoringSSL, which
 * doesn't implement that cipher (`crypto.createCipheriv('chacha20-poly1305',
 * ...)` throws "Unknown cipher" there, not just missing from
 * crypto.getCiphers()) — so hap-nodejs can never run inside Electron's own
 * process. This file is forked with a real system Node binary instead (see
 * ./homekit.js, which owns cfg/persistence and talks to this over the fork's
 * IPC channel) and does the actual accessory/service/characteristic work.
 */

const os = require('os');
const path = require('path');
const hap = require('hap-nodejs');
const { EFFECT_LIST } = require('./effects');
const logger = require('./logger');

process.on('uncaughtException', (err) => {
  logger.error('homekit-child', 'uncaught exception:', err.stack || err.message);
});
process.on('unhandledRejection', (err) => {
  logger.error('homekit-child', 'unhandled rejection:', err && err.stack || err);
});

logger.log('homekit-child', 'child process starting. node:', process.version, 'platform:', process.platform);

const EFFECT_NAMES = Object.fromEntries(EFFECT_LIST.map((e) => [e.id, e.name]));

function hsvToRgb(h, s, v) {
  s /= 100; v /= 100;
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((b + m) * 255),
  };
}

function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  return { h, s: s * 100, v: max * 100 };
}

hap.HAPStorage.setCustomStoragePath(path.join(os.homedir(), '.rgb-led-daemon', 'homekit-persist-app'));

const { Accessory, Categories, Characteristic, Service, uuid } = hap;

let accessory = null;
let bulb = null;
let modeSwitches = {};
const state = { on: true, brightness: 100, hue: 0, sat: 0, activeMode: null };

function push() {
  const rgb = hsvToRgb(state.hue, state.sat, 100);
  const brightness255 = Math.round(state.brightness / 100 * 255);
  // See app/core/homekit.js's original _push() comment: the Home app's
  // brightness slider sends Brightness=0 as its own write (often before
  // On=false lands) to mean "drag to off" — route that through the same
  // path as on:false so the hardware brightness register never gets pinned
  // near-zero.
  const payload = brightness255 <= 0
    ? { on: false, brightness: 1, hue: state.hue, sat: state.sat, rgb }
    : { on: state.on, brightness: brightness255, hue: state.hue, sat: state.sat, rgb };
  process.send({ type: 'onSet', payload });
}

function syncModeSwitches() {
  for (const [key, sw] of Object.entries(modeSwitches)) {
    sw.updateCharacteristic(Characteristic.On, state.activeMode === key);
  }
}

function modeKey(kind, id) { return `${kind}:${id}`; }

// The controller pushes the active mode over the wire as a plain string:
// an effect id, the sentinel 'screenSync', or null for nothing running.
function keyForEffect(effect) {
  if (!effect) return null;
  return effect === 'screenSync' ? modeKey('screenSync', 'screenSync') : modeKey('effect', effect);
}

function start({ cfg, modes, initialColor }) {
  if (initialColor) {
    const { h, s } = rgbToHsv(initialColor.r, initialColor.g, initialColor.b);
    state.hue = h;
    state.sat = s;
  }

  const accUuid = uuid.generate('com.rgbstripapp.robobloq.strip');
  const acc = new Accessory('Nor Light', accUuid);

  acc.getService(Service.AccessoryInformation)
    .setCharacteristic(Characteristic.Manufacturer, 'Nor Light')
    .setCharacteristic(Characteristic.Model, 'Robobloq SyncLight')
    .setCharacteristic(Characteristic.SerialNumber, 'RGBLD-0001');

  const bulbService = acc.addService(Service.Lightbulb, 'Nor Light');

  bulbService.getCharacteristic(Characteristic.On)
    .onGet(() => state.on)
    .onSet((value) => {
      const on = !!value;
      // Siri resolving "turn on Rainbow" (and the Home app's grouped accessory
      // tile) writes On=true to the Lightbulb alongside the Switch. While a
      // mode is running that redundant write must not fall through to push():
      // the app side treats a bulb write as "set static color", which would
      // kill the effect, repaint the last solid color, and bounce the switch
      // back off in Home. On=false is a real intent and passes through.
      if (on && state.activeMode) { state.on = true; return; }
      state.on = on;
      push();
    });

  bulbService.getCharacteristic(Characteristic.Brightness)
    .onGet(() => state.brightness)
    .onSet((value) => { state.brightness = value; push(); });

  bulbService.getCharacteristic(Characteristic.Hue)
    .onGet(() => state.hue)
    .onSet((value) => { state.hue = value; push(); });

  bulbService.getCharacteristic(Characteristic.Saturation)
    .onGet(() => state.sat)
    .onSet((value) => { state.sat = value; push(); });

  modeSwitches = {};
  for (const m of modes) {
    const kind = m.kind === 'screenSync' ? 'screenSync' : 'effect';
    const id = kind === 'screenSync' ? 'screenSync' : m.id;
    const key = modeKey(kind, id);
    const defaultLabel = kind === 'screenSync' ? 'Screen Sync' : (EFFECT_NAMES[id] || id);
    const label = (m.name && m.name.trim()) || defaultLabel;
    const sw = acc.addService(Service.Switch, label, `mode-${key}`);
    sw.getCharacteristic(Characteristic.On)
      .onGet(() => state.activeMode === key)
      .onSet((value) => {
        if (value) {
          state.activeMode = key;
          process.send({ type: 'onEffect', kind, id, on: true });
        } else if (state.activeMode === key) {
          state.activeMode = null;
          process.send({ type: 'onEffect', kind, id, on: false });
        }
        syncModeSwitches();
      });
    modeSwitches[key] = sw;
  }

  try {
    acc.publish({
      username: cfg.username,
      pincode: cfg.pincode,
      port: 47129, // the daemon's bridge uses 47128 — keep both bindable at once
      category: Categories.LIGHTBULB,
    });
    logger.log('homekit-child', 'accessory published (mDNS/Bonjour advertisement). If HomeKit still '
      + 'can\'t see it in a built app, check System Settings > Privacy & Security > Local Network '
      + 'for this app.');
  } catch (err) {
    logger.error('homekit-child', 'acc.publish() threw — likely a Local Network permission or port-bind '
      + 'issue:', err.stack || err.message);
    throw err;
  }

  accessory = acc;
  bulb = bulbService;

  let setupUri = null;
  try { setupUri = acc.setupURI(); } catch (_) {}
  process.send({ type: 'started', setupUri });
}

function applyUpdate({ on, brightness255, r, g, b, effect }) {
  if (!accessory) return;
  if (on !== undefined) {
    state.on = on;
    bulb.updateCharacteristic(Characteristic.On, on);
  }
  if (brightness255 !== undefined) {
    state.brightness = Math.round(brightness255 / 255 * 100);
    bulb.updateCharacteristic(Characteristic.Brightness, state.brightness);
  }
  if (r !== undefined) {
    const { h, s } = rgbToHsv(r, g, b);
    state.hue = h;
    state.sat = s;
    bulb.updateCharacteristic(Characteristic.Hue, h);
    bulb.updateCharacteristic(Characteristic.Saturation, s);
  }
  if (effect !== undefined) {
    const key = keyForEffect(effect);
    if (state.activeMode !== key) {
      state.activeMode = key;
      syncModeSwitches();
    }
  }
}

process.on('message', (msg) => {
  switch (msg.type) {
    case 'start':
      try { start(msg); } catch (err) { logger.error('homekit-child', 'start() failed:', err.stack || err.message); }
      break;
    case 'update': applyUpdate(msg.payload); break;
    case 'stop':
      if (accessory) { try { accessory.unpublish(); } catch (_) {} }
      process.send({ type: 'stopped' });
      process.exit(0);
  }
});

// Parent process died without a clean 'stop' — don't linger holding the port.
process.on('disconnect', () => process.exit(0));
