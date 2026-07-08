/**
 * HomeKit bridge — exposes the LED strip as a HomeKit Lightbulb accessory.
 *
 * Once running, the strip appears in Apple Home (iPhone/iPad/Mac) and can be
 * controlled by Siri: "Hey Siri, turn the desk light blue", "set brightness
 * to 50%".
 *
 * The actual HAP work happens in ./homekit-child.js, forked with a real
 * system Node binary rather than run in-process. hap-nodejs hard-requires
 * the 'chacha20-poly1305' cipher for HAP session encryption, and Electron's
 * bundled Node (linked against BoringSSL) doesn't implement it —
 * `crypto.createCipheriv('chacha20-poly1305', ...)` throws "Unknown cipher"
 * there even though it's not the check hap-nodejs itself makes
 * (crypto.getCiphers().includes(...)) — so hap-nodejs can never load inside
 * Electron's own process. This class owns cfg/persistence and the identity
 * (username/pincode), and proxies start/stop/update calls to the child over
 * its IPC channel; the daemon's plain-Node build (lib/homekit.js) doesn't
 * need any of this since it already runs on a real Node.
 *
 * The Lightbulb service exposes On/Brightness/Hue/Saturation (a single solid
 * color) — most effects and screen sync aren't representable in that model,
 * so they just leave HomeKit's "last known" state stale, same as the old app.
 *
 * Effects and Screen Sync are the exception: one extra Switch service per
 * configured entry in `cfg.modes` (`{ id, kind: 'effect'|'screenSync', name? }`)
 * sits on the same accessory, so each is reachable from the Home app / Siri
 * ("turn on Fire") even though it can't be expressed as a Lightbulb color.
 * Turning one on turns any other running mode switch off — the strip can
 * only run one thing at a time.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { fork } = require('child_process');
const logger = require('./logger');

function randomUsername() {
  const bytes = crypto.randomBytes(6);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
}

/**
 * Electron apps launched from Finder/login-item don't inherit a Terminal's
 * shell PATH (no Homebrew/nvm dirs), so PATH alone isn't enough to find a
 * real Node binary — check common install locations too.
 */
function findNodeBinary() {
  const candidates = [];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (dir) candidates.push(path.join(dir, 'node'));
  }
  candidates.push('/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node');
  try {
    const nvmDir = path.join(os.homedir(), '.nvm', 'versions', 'node');
    const versions = fs.readdirSync(nvmDir).sort().reverse();
    for (const v of versions) candidates.push(path.join(nvmDir, v, 'bin', 'node'));
  } catch (_) { /* no nvm install */ }

  const seen = new Set();
  for (const p of candidates) {
    if (seen.has(p)) continue;
    seen.add(p);
    try { fs.accessSync(p, fs.constants.X_OK); logger.log('homekit', 'using node binary:', p); return p; } catch (_) {}
  }
  logger.error('homekit', 'no system Node binary found. Checked:', candidates.join(', '));
  return null;
}

class HomeKitBridge {
  constructor({ cfg, save, onSet, onEffect, initialColor }) {
    this.cfg = cfg; // persisted slice: { pincode, username, modes }
    this.save = save; // () => persist cfg
    this.onSet = onSet; // ({on, brightness, hue, sat, rgb}) => void
    this.onEffect = onEffect; // (id, on) => void — a mode switch was toggled
    this.initialColor = initialColor;
    this.child = null;
    this.running = false;
    this.setupUriValue = null;
    this.nodeBin = findNodeBinary();

    if (!this.cfg.username) { this.cfg.username = randomUsername(); this.save(); }
    if (!this.cfg.pincode) { this.cfg.pincode = '031-45-154'; this.save(); }
  }

  available() { return !!this.nodeBin; }
  isRunning() { return this.running; }
  get pincode() { return this.cfg.pincode; }

  /**
   * Each advertised service is `{ id, kind, name? }` — kind is 'effect' (id is
   * an effects.js effect id) or 'screenSync' (id is always 'screenSync').
   * `name`, if set, overrides the default Home app label. Older configs stored
   * this as a plain array of effect id strings — normalize those on read.
   */
  get modes() {
    const raw = this.cfg.modes && this.cfg.modes.length ? this.cfg.modes : [{ id: 'rainbow', kind: 'effect' }];
    return raw.map((m) => (typeof m === 'string' ? { id: m, kind: 'effect' } : m));
  }

  /** X-HM:// setup payload — rendered as a QR code the Home app / iPhone camera can scan to pair. */
  get setupUri() { return this.setupUriValue; }

  /** Change which effects/services get their own Switch service. Republishes if already running. */
  setModes(modes) {
    this.cfg.modes = Array.isArray(modes) && modes.length ? modes : [{ id: 'rainbow', kind: 'effect' }];
    this.save();
    if (this.running) { this.stop(); this.start(); }
  }

  start() {
    if (this.running) return true;
    if (!this.nodeBin) {
      logger.error('homekit', 'No system Node.js runtime found — install Node (nodejs.org, '
        + 'or "brew install node") to enable the app\'s HomeKit bridge.');
      return false;
    }

    // __dirname resolves inside app.asar even though asarUnpack (electron-builder.yml)
    // writes the real file next to it under app.asar.unpacked — that transparent
    // asar reading is an Electron-only fs shim, and the forked child below runs on
    // a real system Node binary that has never heard of asar and can't resolve a
    // path pointing into the archive. Redirect to the unpacked copy that's actually
    // on disk (a no-op in dev, where there's no app.asar at all).
    const childScript = path.join(__dirname, 'homekit-child.js').replace(
      `${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
    logger.log('homekit', 'forking bridge child:', this.nodeBin, childScript,
      '(exists on disk:', fs.existsSync(childScript), ')');

    const child = fork(childScript, [], {
      execPath: this.nodeBin,
      silent: true, // pipe child stdout/stderr back instead of inheriting Electron's
    });
    this.child = child;
    this.setupUriValue = null;

    // The child logs to the file itself (its own logger.js instance) — just
    // mirror its stdout/stderr to this process's for terminal visibility in dev.
    child.stdout.on('data', (d) => process.stdout.write(`[homekit-child] ${d}`));
    child.stderr.on('data', (d) => process.stderr.write(`[homekit-child] ${d}`));
    // stop()+start() (e.g. setModes) tears down the old child and spawns a new
    // one right away, so this child's events can still arrive after it's no
    // longer `this.child` — guard every handler so a stale child's belated
    // 'stopped'/'exit' can't clobber the new child's already-running state.
    child.on('message', (msg) => { if (this.child === child) this._onChildMessage(msg); });
    child.on('error', (err) => {
      if (this.child !== child) return;
      logger.error('homekit', 'failed to start bridge child process:', err.message);
      this.running = false;
    });
    child.on('exit', (code, signal) => {
      if (this.child !== child) return;
      this.child = null;
      this.running = false;
      this.setupUriValue = null;
      if (code) logger.error('homekit', `bridge child process exited unexpectedly (code ${code}, signal ${signal})`);
    });

    child.send({
      type: 'start',
      cfg: { username: this.cfg.username, pincode: this.cfg.pincode },
      modes: this.modes,
      initialColor: this.initialColor,
    });

    this.running = true;
    logger.log('homekit', `Bridge starting. Pair with code: ${this.cfg.pincode}`);
    return true;
  }

  _onChildMessage(msg) {
    switch (msg.type) {
      case 'started':
        this.setupUriValue = msg.setupUri || null;
        logger.log('homekit', 'bridge child reported started. setupUri:', this.setupUriValue ? 'present' : 'missing');
        break;
      case 'stopped':
        this.running = false;
        logger.log('homekit', 'bridge child reported stopped');
        break;
      case 'onSet':
        if (this.onSet) this.onSet(msg.payload);
        break;
      case 'onEffect':
        if (this.onEffect) this.onEffect(msg.id, msg.on);
        break;
    }
  }

  /** Reflect app-side changes (web UI, scenes, etc.) back into HomeKit so the Home app stays in sync. */
  update(patch) {
    if (!this.running || !this.child) return;
    this.child.send({ type: 'update', payload: patch });
  }

  stop() {
    if (this.child) {
      const child = this.child;
      try { child.send({ type: 'stop' }); } catch (_) {}
      setTimeout(() => { try { child.kill(); } catch (_) {} }, 1500);
      this.child = null;
    }
    this.running = false;
    this.setupUriValue = null;
  }
}

module.exports = { HomeKitBridge };
