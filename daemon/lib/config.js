/**
 * Calibration persistence — plain JSON file, no DB/store dependency.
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
  hwSpeed: 50,
  effectParams: {}, // { [effectId]: { ...last-used custom attributes } }
  screenSync: {
    enabled: false, // gate so sharp (libvips, ~20MB+ RSS) only loads when this feature is actually used
    fps: 5,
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
    pincode: null, // generated on first use if unset
    username: null, // generated on first use if unset
  },
};

function load() {
  try {
    const raw = fs.readFileSync(FILE, 'utf8');
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch (_) {
    return { ...DEFAULTS };
  }
}

function save(cfg) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2));
}

module.exports = { load, save, FILE };
