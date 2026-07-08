/**
 * Persistent file logger for the packaged app. A built .app launched from
 * Finder/login-item has no visible terminal, so console.log alone disappears
 * — everything here also gets appended to ~/.rgb-led-daemon/app.log so it can
 * be inspected after the fact (e.g. to diagnose HomeKit only failing in the
 * built app, not under `npm start`).
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const LOG_DIR = path.join(os.homedir(), '.rgb-led-daemon');
const LOG_FILE = path.join(LOG_DIR, 'app.log');

try { fs.mkdirSync(LOG_DIR, { recursive: true }); } catch (_) {}

function write(tag, args) {
  const line = `[${new Date().toISOString()}] [${tag}] ${args.map(String).join(' ')}\n`;
  try { fs.appendFileSync(LOG_FILE, line); } catch (_) {}
}

function log(tag, ...args) {
  console.log(`[${tag}]`, ...args);
  write(tag, args);
}

function error(tag, ...args) {
  console.error(`[${tag}]`, ...args);
  write(`${tag}:error`, args);
}

module.exports = { log, error, LOG_FILE };
