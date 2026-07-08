/**
 * HTTP API — a thin REST wrapper over a Controller instance, preserving the
 * original daemon's endpoint contract so HomeKit remote access and phone/
 * Tailscale control keep working. The Electron renderer talks to the same
 * Controller over IPC instead; this exists only for headless/remote use and is
 * off by default (main enables it when HOST/PORT are configured).
 */

const http = require('http');

function readJSON(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) { reject(new Error('body too large')); req.destroy(); } });
    req.on('end', () => { if (!data) return resolve({}); try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function buildRoutes(controller, scenes) {
  const { EFFECT_LIST } = require('./effects');
  return {
    'GET /api/state': async (q, res) => sendJSON(res, 200, controller.getState()),
    'GET /api/effects': async (q, res) => sendJSON(res, 200, EFFECT_LIST),
    'GET /api/displays': async (q, res) => sendJSON(res, 200, await controller.listDisplays()),

    'POST /api/color': async (q, res, b) => sendJSON(res, 200, await controller.setColor(b.r, b.g, b.b)),
    'POST /api/brightness': async (q, res, b) => sendJSON(res, 200, await controller.setBrightness(b.value)),
    'POST /api/off': async (q, res) => sendJSON(res, 200, await controller.off()),

    'POST /api/effect': async (q, res, b) => {
      const r = controller.startEffect(b.id, b.params || {}, b.speed);
      sendJSON(res, r.error ? 400 : 200, r);
    },
    'POST /api/effect/params': async (q, res, b) => sendJSON(res, 200, controller.setEffectParams(b.params || {})),
    'POST /api/speed': async (q, res, b) => sendJSON(res, 200, controller.setSpeed(b.value)),
    'POST /api/fps': async (q, res, b) => sendJSON(res, 200, controller.setFps(b.value)),

    'POST /api/screen-sync/display': async (q, res, b) => sendJSON(res, 200, controller.setScreenSyncDisplay(b.index)),
    'POST /api/screen-sync/start': async (q, res, b) => {
      const r = controller.startScreenSync(b);
      if (r.error) return sendJSON(res, 400, r);
      sendJSON(res, r.ok ? 200 : 500, r.state);
    },
    'POST /api/screen-sync/stop': async (q, res) => sendJSON(res, 200, controller.stopScreenSync()),
    'POST /api/screen-sync/enabled': async (q, res, b) => sendJSON(res, 200, controller.setScreenSyncEnabled(b.enabled)),
    'POST /api/screen-sync/segments': async (q, res, b) => sendJSON(res, 200, controller.setScreenSyncSegments(b)),

    'GET /api/homekit/status': async (q, res) =>
      sendJSON(res, 200, { ...controller.getState().homekit, pincode: controller.homekitPincode, setupUri: controller.homekitSetupUri }),
    'POST /api/homekit/enable': async (q, res, b) => sendJSON(res, 200, controller.setHomekitEnabled(b.enabled)),

    'POST /api/detect/auto': async (q, res) => sendJSON(res, 200, await controller.autoDetect()),
    'POST /api/detect/walk/start': async (q, res, b) => sendJSON(res, 200, controller.startWalk(b.total)),
    'POST /api/detect/walk/next': async (q, res) => sendJSON(res, 200, controller.walkNext()),
    'POST /api/detect/walk/prev': async (q, res) => sendJSON(res, 200, controller.walkPrev()),
    'POST /api/detect/walk/goto': async (q, res, b) => sendJSON(res, 200, controller.walkGoto(b.index)),
    'POST /api/detect/walk/stop': async (q, res) => sendJSON(res, 200, controller.walkStop()),
    'POST /api/detect/confirm': async (q, res, b) => sendJSON(res, 200, controller.confirmCalibration(b.ledCount, b.reversed)),

    'GET /api/scenes': async (q, res) => sendJSON(res, 200, scenes.listFull()),
    'POST /api/scenes/save': async (q, res, b) => sendJSON(res, 200, scenes.save(b.name)),
    'POST /api/scenes/apply': async (q, res, b) => sendJSON(res, 200, (await scenes.apply(b.id)) || { error: 'no such scene' }),
    'POST /api/scenes/rename': async (q, res, b) => sendJSON(res, 200, scenes.rename(b.id, b.name)),
    'POST /api/scenes/update': async (q, res, b) => sendJSON(res, 200, scenes.update(b.id)),
    'POST /api/scenes/remove': async (q, res, b) => sendJSON(res, 200, scenes.remove(b.id)),
    'POST /api/scenes/reorder': async (q, res, b) => sendJSON(res, 200, scenes.reorder(b.ids || [])),
  };
}

/** Create an http.Server backed by the given controller. Does not call listen(). */
function createServer(controller, { scenes } = {}) {
  const routes = buildRoutes(controller, scenes);
  return http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const u = new URL(req.url, `http://${req.headers.host}`);
    const handler = routes[`${req.method} ${u.pathname}`];
    if (!handler) { res.writeHead(404); return res.end('not found'); }
    try {
      const body = req.method === 'POST' ? await readJSON(req) : {};
      await handler(u, res, body);
    } catch (e) { sendJSON(res, 500, { error: e.message }); }
  });
}

module.exports = { createServer };
