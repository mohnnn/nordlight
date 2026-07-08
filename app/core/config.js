/**
 * Calibration + settings persistence — plain JSON file, no DB/store dependency.
 *
 * Keeps the same path as the original daemon (~/.rgb-led-daemon/config.json) so
 * an existing install's calibration and HomeKit identity carry straight over.
 * The native app adds scenes/schedules/hotkeys/audio/startup/power keys on top
 * of the original schema — unknown keys are preserved by the { ...DEFAULTS,
 * ...parsed } merge, so the daemon and the app can share the file safely.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const DIR = path.join(os.homedir(), '.rgb-led-daemon');
const FILE = path.join(DIR, 'config.json');

const DEFAULTS = {
  ledCount: 60,
  reversed: false,
  brightness: 200,
  color: { r: 255, g: 255, b: 255 },
  calibrated: false,
  fps: 12,
  effectParams: {}, // { [effectId]: { ...last-used custom attributes } }
  screenSync: {
    enabled: false,
    fps: 30,
    smoothing: 0.5,
    saturationBoost: 1.15,
    brightness: 1.0,
    displayIndex: null,
    segments: {
      left: { from: 1, to: 17, reverse: false },
      top: { from: 18, to: 46, reverse: false },
      right: { from: 47, to: 60, reverse: false },
    },
  },
  homekit: {
    enabled: false,
    pincode: null,
    username: null,
  },

  // The app's own HomeKit bridge identity — deliberately separate from the
  // daemon's `homekit` slice (different username/port/persist dir), so a
  // still-running daemon bridge and the app never collide on mdns or the HAP
  // port. Pairing starts fresh for the app.
  homekitApp: {
    enabled: false,
    pincode: null,
    username: null,
    // Extra HomeKit Switch services: [{ id, kind: 'effect'|'screenSync', name? }]
    modes: [{ id: 'rainbow', kind: 'effect' }],
  },

  // ── Native-app additions ────────────────────────────────────────────────
  scenes: [],   // [{ id, name, snapshot: {...} }] — see core/scenes.js
  schedules: [], // [{ id, enabled, type, at, offsetMin, days, action }] — see core/scheduler.js
  location: { lat: null, lon: null }, // for sunrise/sunset rules

  audio: {
    source: 'mic',    // 'mic' | 'system'
    mode: 'spectrum', // 'spectrum' | 'vu' | 'pulse'
    sensitivity: 1.0,
    smoothing: 0.6,
    baseColor: { r: 0, g: 120, b: 255 },
  },

  hotkeys: {
    toggleOnOff: null,
    nextScene: null,
    prevScene: null,
    toggleScreenSync: null,
    toggleAudio: null,
  },

  startup: {
    openAtLogin: false,
    openHidden: true, // launch-at-login starts to the tray with no window
  },

  power: {
    offOnSleep: false,
    restoreOnWake: true,
    idleOffMinutes: 0, // 0 = disabled
  },

  ui: {
    theme: 'system', // 'system' | 'dark' | 'light'
  },

  // Optional localhost REST API (same contract as the headless daemon) for
  // phone/Tailscale/scripting access while the app runs. Off by default —
  // enable it in Setup. Uses a different default port than the daemon (8765)
  // so both can coexist without a bind conflict.
  httpApi: {
    enabled: false,
    port: 8766,
    host: '127.0.0.1',
  },
};

// Merge nested objects one level deep so newly-added sub-keys (e.g. a new
// screenSync field) get their defaults even when an older config file exists.
function deepDefaults(parsed) {
  const out = { ...DEFAULTS, ...parsed };
  for (const k of Object.keys(DEFAULTS)) {
    if (DEFAULTS[k] && typeof DEFAULTS[k] === 'object' && !Array.isArray(DEFAULTS[k])) {
      out[k] = { ...DEFAULTS[k], ...(parsed && parsed[k]) };
    }
  }
  return out;
}

function load() {
  try {
    return deepDefaults(JSON.parse(fs.readFileSync(FILE, 'utf8')));
  } catch (_) {
    return deepDefaults({});
  }
}

// Write atomically: a crash (or a concurrent daemon read) mid-write must never
// leave a truncated config.json, because load() silently falls back to DEFAULTS
// on a parse error — which would wipe calibration, scenes, and HomeKit identity.
// Write a temp file in the same dir (so rename is a same-filesystem atomic swap),
// then rename over the target.
function save(cfg) {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
    fs.renameSync(tmp, FILE);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch (_) {}
    throw err;
  }
}

module.exports = { load, save, FILE, DEFAULTS };
