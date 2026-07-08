/**
 * Pure Node.js daemon — no Electron, no framework. Built-in `http` only.
 * Run directly (`node server.js`) or under pm2 (see ecosystem.config.js).
 *
 * Serves a small static web UI + a JSON API on PORT (default 8765).
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const Device = require('./lib/device');
const Detector = require('./lib/detect');
const { EffectEngine, EFFECT_LIST } = require('./lib/effects');
const ScreenSync = require('./lib/screen-sync');
const { HomeKitBridge, rgbToHsv } = require('./lib/homekit');
const config = require('./lib/config');

const PORT = parseInt(process.env.PORT, 10) || 8765;
// Localhost-only by default — this API has no auth and can control hardware
// and read the HomeKit pincode, so it shouldn't be reachable from the LAN
// unless explicitly opted into (e.g. HOST=0.0.0.0 for remote/Tailscale access).
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');

const cfg = config.load();

const device = new Device();
device.setLedCount(cfg.ledCount);
device.setReversed(cfg.reversed);
device.setCalibrated(cfg.calibrated);

const detector = new Detector(device);
const effects = new EffectEngine(device);

const screenSync = new ScreenSync(device);
Object.assign(screenSync, {
  enabled: !!cfg.screenSync.enabled,
  fps: cfg.screenSync.fps,
  smoothing: cfg.screenSync.smoothing,
  saturationBoost: cfg.screenSync.saturationBoost,
  brightness: cfg.screenSync.brightness,
  displayIndex: cfg.screenSync.displayIndex,
});
screenSync.setSegments(cfg.screenSync.segments);

const state = {
  mode: 'static',     // static | effect | off | hardware | screen-sync
  color: cfg.color || { r: 255, g: 255, b: 255 },
  brightness: cfg.brightness,
  effect: null,
  speed: 50,
  fps: cfg.fps,
  hwSpeed: cfg.hwSpeed,
};
effects.setFps(state.fps);

/**
 * Reassert hardware brightness before turning on an effect/screen sync, floored so a
 * near-zero relic never hides what's supposed to be visibly on. state.brightness can end
 * up pinned there because the Home app's brightness slider sends a stream of intermediate
 * values while being dragged down to off (e.g. 200 -> ... -> 2), and each one gets
 * persisted as the "current" brightness before the final on:false write lands. Also pushes
 * the corrected value back into HomeKit — otherwise the Home app's own cached Brightness
 * characteristic stays pinned near zero, which it renders as the tile looking "off" even
 * after the On characteristic goes true.
 */
function reassertBrightness() {
  const floor = 26; // ~10% of 255 — dim but clearly visible, not a full reset of the user's chosen level
  if (state.brightness < floor) {
    state.brightness = floor;
    cfg.brightness = floor;
    config.save(cfg);
  }
  device.setBrightness(state.brightness).catch(() => {});
  homekit.update({ brightness255: state.brightness });
}

const homekit = new HomeKitBridge({
  cfg: cfg.homekit,
  initialColor: state.color,
  save: () => config.save(cfg),
  onSet: ({ on, brightness, rgb }) => {
    effects.stop();
    screenSync.stop();
    if (on === false) {
      device.turnOff();
      state.mode = 'off';
    } else {
      device.setBrightness(brightness);
      device.setColor(rgb.r, rgb.g, rgb.b);
      state.mode = 'static';
      state.color = rgb;
      state.brightness = brightness;
      cfg.color = rgb;
      cfg.brightness = brightness;
      config.save(cfg);
    }
    state.effect = null;
    homekit.update({ effect: null }); // solid color / off from Siri implies leaving Rainbow, if it was running
  },
  // Rainbow/Breathing Switch toggled from the Home app / Siri ("turn on Rainbow").
  onEffect: (id, on) => {
    screenSync.stop();
    if (on) {
      // Effects stream per-LED color (a separate command from the strip's hardware
      // brightness register) and never touch brightness themselves — reassert it so
      // a stale/near-zero register from an earlier off doesn't make this invisible.
      reassertBrightness();
      effects.start(id, { ...(cfg.effectParams[id] || {}), speed: state.speed });
      state.mode = 'effect';
      state.effect = id;
      homekit.update({ on: true });
    } else {
      effects.stop();
      state.mode = 'off';
      state.effect = null;
      device.turnOff().catch(() => {});
      homekit.update({ on: false });
    }
  },
});
if (cfg.homekit.enabled) homekit.start();

device.startWatch(2500);
device.setBrightness(state.brightness).catch(() => {});

device.on('status', (s) => console.log('[status]', JSON.stringify(s)));
device.on('reportedCount', (n) => console.log('[device] firmware reported LED count (informational only, not auto-applied):', n));

// ── tiny JSON body reader ───────────────────────────────────────────────
function readJSON(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 1e6) { reject(new Error('body too large')); req.destroy(); }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

function serveStatic(req, res, urlPath) {
  let rel = urlPath === '/' ? '/index.html' : urlPath;
  const filePath = path.join(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

function currentState() {
  return {
    connected: device.connected,
    ledCount: device.ledCount,
    reversed: device.reversed,
    calibrated: cfg.calibrated,
    mode: state.mode,
    color: state.color,
    brightness: state.brightness,
    effect: state.effect,
    speed: state.speed,
    fps: state.fps,
    hwSpeed: state.hwSpeed,
    effectParams: cfg.effectParams,
    actualFps: device.actualFps,
    walk: detector.state(),
    screenSync: screenSync.status(),
    // pincode deliberately omitted here — this payload is polled continuously;
    // fetch it on demand from GET /api/homekit/status instead.
    homekit: {
      available: homekit.available(),
      enabled: cfg.homekit.enabled,
      running: homekit.isRunning(),
    },
  };
}

function persistCalibration() {
  cfg.ledCount = device.ledCount;
  cfg.reversed = device.reversed;
  cfg.calibrated = true;
  config.save(cfg);
}

const routes = {
  'GET /api/state': async (req, res) => sendJSON(res, 200, currentState()),

  'GET /api/effects': async (req, res) => sendJSON(res, 200, EFFECT_LIST),

  'POST /api/color': async (req, res, body) => {
    const r = body.r | 0, g = body.g | 0, b = body.b | 0;
    effects.stop();
    screenSync.stop();
    await device.setColor(r, g, b);
    state.mode = 'static';
    state.color = { r, g, b };
    state.effect = null;
    cfg.color = state.color;
    config.save(cfg);
    homekit.update({ on: true, r, g, b, effect: null });
    sendJSON(res, 200, currentState());
  },

  'POST /api/brightness': async (req, res, body) => {
    const v = Math.max(1, Math.min(255, body.value | 0));
    await device.setBrightness(v);
    state.brightness = v;
    cfg.brightness = v;
    config.save(cfg);
    homekit.update({ brightness255: v });
    sendJSON(res, 200, currentState());
  },

  'POST /api/effect': async (req, res, body) => {
    const { id, params = {}, speed } = body;
    if (speed !== undefined) state.speed = speed;
    screenSync.stop();
    reassertBrightness();
    const ok = effects.start(id, { ...params, speed: state.speed });
    if (!ok) return sendJSON(res, 400, { error: 'unknown effect: ' + id });
    state.mode = 'effect';
    state.effect = id;
    if (Object.keys(params).length) {
      cfg.effectParams[id] = params;
      config.save(cfg);
    }
    homekit.update({ on: true, effect: id }); // color/brightness aren't representable mid-effect, but at least "On"/Rainbow stay honest
    sendJSON(res, 200, currentState());
  },

  // Live attribute change (color, palette, etc.) for the running effect — applies on
  // its next tick without restarting the animation phase, and remembers the choice
  // for next time this effect is selected.
  'POST /api/effect/params': async (req, res, body) => {
    if (state.mode === 'effect' && state.effect) {
      effects.setParams(body.params || {});
      cfg.effectParams[state.effect] = { ...cfg.effectParams[state.effect], ...body.params };
      config.save(cfg);
    }
    sendJSON(res, 200, currentState());
  },

  // Live speed change — applies on the running effect's next tick without restarting it.
  'POST /api/speed': async (req, res, body) => {
    const v = Math.max(5, Math.min(100, body.value | 0));
    state.speed = v;
    effects.setSpeed(v);
    sendJSON(res, 200, currentState());
  },

  // Speed for the strip's own firmware-side effects (setDynamicSpeed). Independent of
  // the software-effects speed above — sends immediately if a hardware effect is active.
  'POST /api/hardware-speed': async (req, res, body) => {
    const v = Math.max(5, Math.min(100, body.value | 0));
    state.hwSpeed = v;
    cfg.hwSpeed = v;
    config.save(cfg);
    if (state.mode === 'hardware') await device.setSpeed(v);
    sendJSON(res, 200, currentState());
  },

  // Tune the software-effects tick rate live (no animation restart) — for finding
  // this strip's safe streaming-rate ceiling without guessing blind.
  'POST /api/fps': async (req, res, body) => {
    const v = Math.max(1, Math.min(60, body.value | 0));
    effects.setFps(v);
    state.fps = v;
    cfg.fps = v;
    config.save(cfg);
    sendJSON(res, 200, currentState());
  },

  // List connected displays (system_profiler — no permission prompt) so the
  // user can pick which monitor the strip is mounted on.
  'GET /api/displays': async (req, res) => sendJSON(res, 200, await ScreenSync.listDisplays()),

  'POST /api/screen-sync/display': async (req, res, body) => {
    screenSync.displayIndex = body.index ?? null;
    cfg.screenSync.displayIndex = screenSync.displayIndex;
    config.save(cfg);
    sendJSON(res, 200, currentState());
  },

  // Mirrors monitor edge colors onto the strip — left/top/right bands,
  // sampled from a full-screen capture (see lib/screen-sync.js for why).
  'POST /api/screen-sync/start': async (req, res, body) => {
    if (!screenSync.enabled) return sendJSON(res, 400, { error: 'Screen Sync is disabled — enable it first' });
    effects.stop();
    reassertBrightness();
    const ok = screenSync.start(body);
    state.mode = 'screen-sync';
    state.effect = null;
    cfg.screenSync = {
      fps: screenSync.fps,
      smoothing: screenSync.smoothing,
      saturationBoost: screenSync.saturationBoost,
      brightness: screenSync.brightness,
      displayIndex: screenSync.displayIndex,
      segments: screenSync.segments,
    };
    config.save(cfg);
    homekit.update({ on: true, effect: null });
    sendJSON(res, ok ? 200 : 500, currentState());
  },

  'POST /api/screen-sync/stop': async (req, res) => {
    screenSync.stop();
    if (state.mode === 'screen-sync') state.mode = 'static';
    sendJSON(res, 200, currentState());
  },

  // Gates the feature so sharp (libvips, ~20MB+ RSS) only ever loads once a
  // user actually opts into screen sync — see lib/screen-sync.js.
  'POST /api/screen-sync/enabled': async (req, res, body) => {
    const enabled = !!body.enabled;
    screenSync.enabled = enabled;
    cfg.screenSync.enabled = enabled;
    config.save(cfg);
    if (!enabled) {
      screenSync.stop();
      if (state.mode === 'screen-sync') state.mode = 'static';
    }
    sendJSON(res, 200, currentState());
  },

  // Adjust the perimeter mapping (which logical LEDs belong to which edge, and
  // direction) without restarting the capture loop — for fixing the direction
  // guess once you can see which way each segment is actually running.
  'POST /api/screen-sync/segments': async (req, res, body) => {
    screenSync.setSegments(body);
    cfg.screenSync.segments = screenSync.segments;
    config.save(cfg);
    sendJSON(res, 200, currentState());
  },

  // Firmware-side effect: the strip's own MCU runs the animation — a single
  // small command, no per-frame streaming, so it can't overrun the USB link
  // the way software per-LED effects can. Use this if software effects prove
  // unstable on your strip's controller.
  'POST /api/hardware-effect': async (req, res, body) => {
    const type = body.type | 0, index = body.index | 0;
    effects.stop();
    screenSync.stop();
    await device.setEffect(type, index);
    await device.setSpeed(state.hwSpeed);
    state.mode = 'hardware';
    state.effect = `hw:${type}:${index}`;
    homekit.update({ on: true, effect: state.effect });
    sendJSON(res, 200, currentState());
  },

  'POST /api/off': async (req, res) => {
    effects.stop();
    screenSync.stop();
    await device.turnOff();
    state.mode = 'off';
    state.effect = null;
    homekit.update({ on: false, effect: null });
    sendJSON(res, 200, currentState());
  },

  'GET /api/homekit/status': async (req, res) => sendJSON(res, 200, { ...currentState().homekit, pincode: homekit.pincode }),

  'POST /api/homekit/enable': async (req, res, body) => {
    const enabled = !!body.enabled;
    cfg.homekit.enabled = enabled;
    config.save(cfg);
    if (enabled) homekit.start(); else homekit.stop();
    sendJSON(res, 200, currentState());
  },

  'POST /api/detect/auto': async (req, res) => {
    const count = await detector.autoCount(2500);
    sendJSON(res, 200, { count });
  },

  'POST /api/detect/walk/start': async (req, res, body) => {
    const total = body.total || device.ledCount || 60;
    sendJSON(res, 200, detector.startWalk(total));
  },
  'POST /api/detect/walk/next': async (req, res) => sendJSON(res, 200, detector.next() || { running: false }),
  'POST /api/detect/walk/prev': async (req, res) => sendJSON(res, 200, detector.prev() || { running: false }),
  'POST /api/detect/walk/goto': async (req, res, body) => sendJSON(res, 200, detector.goto(body.index) || { running: false }),
  'POST /api/detect/walk/stop': async (req, res) => { detector.stopWalk(); sendJSON(res, 200, { running: false }); },

  'POST /api/detect/confirm': async (req, res, body) => {
    detector.stopWalk();
    const total = Math.max(1, Math.min(253, body.ledCount | 0));
    device.setLedCount(total);
    device.setReversed(!!body.reversed);
    device.setCalibrated(true);
    persistCalibration();
    sendJSON(res, 200, currentState());
  },
};

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const u = new URL(req.url, `http://${req.headers.host}`);
  const key = `${req.method} ${u.pathname}`;
  const handler = routes[key];

  if (handler) {
    try {
      const body = req.method === 'POST' ? await readJSON(req) : {};
      await handler(req, res, body);
    } catch (e) {
      sendJSON(res, 500, { error: e.message });
    }
    return;
  }

  if (req.method === 'GET') return serveStatic(req, res, u.pathname);

  res.writeHead(404);
  res.end('not found');
});

server.listen(PORT, HOST, () => {
  console.log(`[server] listening on http://${HOST}:${PORT}  (pid ${process.pid})`);
});

process.on('SIGTERM', () => { effects.stop(); screenSync.stop(); homekit.stop(); server.close(() => process.exit(0)); });
process.on('SIGINT', () => { effects.stop(); screenSync.stop(); homekit.stop(); server.close(() => process.exit(0)); });
