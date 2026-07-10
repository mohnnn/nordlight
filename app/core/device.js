/**
 * Device — owns the HID connection. Auto-reconnect, write queue, byte-20
 * LED-count parsing. No Electron dependency; opens by path on interface 0
 * (manufacturer ROBOBLOQ), same enumeration strategy as the verified app.
 */

const HID = require('node-hid');
const EventEmitter = require('events');
const proto = require('./protocol');

const { VID, PID } = proto;

function withReportId(buf) {
  const out = Buffer.alloc(buf.length + 1);
  out[0] = 0;
  buf.copy(out, 1);
  return out;
}
function chunk64(buf) {
  const chunks = [];
  for (let i = 0; i < buf.length; i += 64) chunks.push(buf.slice(i, i + 64));
  return chunks;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Inter-chunk pacing, in ms, between successive 64-byte HID writes that make
 * up one packet. The strip's controller (VID 0x1A86, a WCH chip) has a small
 * USB buffer — bursting multi-chunk packets back-to-back at animation rates
 * (e.g. 30fps per-LED frames) overflows it, the firmware crashes, and macOS
 * re-enumerates the device with a new path until physically replugged.
 */
const CHUNK_DELAY_MS = 4;
/** Minimum gap between consecutive animation frames, on top of inter-chunk pacing — caps effective frame rate the hardware actually receives. */
const FRAME_GAP_MS = 8;

class Device extends EventEmitter {
  constructor() {
    super();
    this.hid = null;
    this.path = '';
    this.connected = false;
    this.ledCount = 60;
    /** physical wiring direction: false = LED 1 is the first one streamed, true = reverse the frame before sending */
    this.reversed = false;
    /** once true, the firmware-reported count (often unreliable) no longer auto-overwrites ledCount */
    this.calibrated = false;
    this._watch = null;
    this._reconnecting = false;
    this._connecting = false;
    this._queue = [];
    this._busy = false;
    this._lastLoggedLines = {};
    /** latest-frame-wins slot for animation frames — never lets bursts queue up faster than the hardware can absorb */
    this._pendingFrame = null;
    this._frameBusy = false;
    /** rolling count of frames actually written in the last second — the real throughput, vs. whatever rate the effect engine is requesting */
    this._frameTimestamps = [];
    /** serializes ALL packet writes — the command queue (_drain) and the frame loop (queueFrame) each await _writeRaw independently, and without a shared chain a multi-chunk frame's writes interleave with (or land after) a turnOff/setColor written by the other loop */
    this._writeChain = Promise.resolve();
  }

  /** Frames actually written to the wire in the last ~1s — compare against the requested fps to see when coalescing starts dropping frames (that's the real hardware ceiling). */
  get actualFps() {
    const cutoff = Date.now() - 1000;
    this._frameTimestamps = this._frameTimestamps.filter((t) => t > cutoff);
    return this._frameTimestamps.length;
  }

  /** Log a status line only when it changes FOR ITS OWN KEY, so two alternating message types (e.g. candidates / open-failed) don't defeat dedup against each other. */
  _logOnce(key, line) {
    if (this._lastLoggedLines[key] === line) return;
    this._lastLoggedLines[key] = line;
    console.log(line);
  }

  static async list() {
    let all;
    try { all = await HID.devicesAsync(); }
    catch (e) { console.log('[device] devicesAsync failed:', e.message); return []; }

    const byVidPid = all.filter(d => d.productId === PID && d.vendorId === VID);
    if (!byVidPid.length) return [];

    let match = byVidPid.filter(d => d.interface === 0 && d.manufacturer === 'ROBOBLOQ');
    if (match.length) return match;

    match = byVidPid.filter(d => d.interface === 0);
    if (match.length) { console.log('[device] using interface-0 fallback (no mfr match)'); return match; }

    match = byVidPid.filter(d => d.usagePage === 0xFF00);
    if (match.length) { console.log('[device] using usagePage 0xFF00 fallback'); return match; }

    console.log('[device] using raw VID/PID fallback');
    return byVidPid;
  }

  async connect() {
    // once disconnect() ran (app quitting), a stray reconnect timer must never
    // reopen the HID handle — an open async handle blocks process exit.
    if (this._closed) return false;
    if (this._connecting || this._reconnecting) return false;
    this._connecting = true;
    await this._close();

    const list = await Device.list();
    if (!list.length) {
      this._connecting = false;
      this._defer('status', { connected: false, reason: 'No ROBOBLOQ device found. Is the official SyncLight app still running? Quit it and retry.' });
      return false;
    }

    this._logOnce('candidates', `[device] candidates: ${list.map(d => `iface=${d.interface} mfr=${d.manufacturer} usage=${d.usagePage} path=${d.path}`).join(' | ')}`);

    for (const target of list) {
      try {
        const hid = await HID.HIDAsync.open(target.path);
        this.hid = hid;
        this.path = target.path;
        this.connected = true;
        this._reconnecting = false;
        this._connecting = false;
        this._lastLoggedLines = {};

        hid.on('data', (data) => {
          const tag = data.toString('utf8', 0, 2);
          if (tag === 'RB' || tag === 'SC') {
            if (data.length > 20) {
              const count = data.readUInt8(20);
              // Byte 20 is NOT a reliable lampsAmount on this firmware — it has been observed
              // to flip between unrelated values (e.g. 229 then 127) within a single connection,
              // with no new query in between. It must never auto-apply to the live ledCount:
              // EffectEngine reads ledCount on every animation tick to size each frame, so a
              // stray flip mid-effect would suddenly build a wildly larger multi-chunk frame and
              // flood the strip's controller. Surface it ONLY for the explicit detect/auto button.
              if (count > 0 && count < 254) this._defer('reportedCount', count);
            }
            this.emit('report', data);
          }
        });
        hid.on('error', (err) => {
          const reason = (err && err.message) || (typeof err === 'string' ? err : 'unknown HID error') || String(err);
          console.log('[device] runtime error:', reason, err && err.stack ? '' : `(raw: ${JSON.stringify(err)})`);
          this.connected = false;
          this.hid = null;
          this._defer('status', { connected: false, reason });
          this._scheduleReconnect();
        });

        console.log(`[device] CONNECTED on ${target.path}`);
        this.enqueue(proto.getDeviceFullInfo()).catch(() => {});
        this._defer('status', { connected: true, path: target.path, product: target.product, ledCount: this.ledCount });
        return true;
      } catch (err) {
        this._logOnce('openFailed', `[device] open failed on ${target.path}: ${err.message}`);
      }
    }

    this._connecting = false;
    this.connected = false;
    this.hid = null;
    this._defer('status', { connected: false, reason: 'Found device but could not open it. Quit the official SyncLight app (it holds the device), then retry.' });
    return false;
  }

  async _close() {
    if (this.hid) { try { await this.hid.close(); } catch (_) {} this.hid = null; }
    this.connected = false;
  }

  /**
   * Terminal shutdown: stop the watcher, forbid reconnects, and close the HID
   * handle. node-hid's async handle runs a native read thread — if it isn't
   * closed, the process never fully exits and macOS reports the app as
   * "Not Responding" on quit.
   */
  async disconnect() {
    this._closed = true;
    this._stopWatch();
    await this._close();
    this.emit('status', { connected: false, reason: 'Disconnected' });
  }

  startWatch(ms = 2500) {
    this._stopWatch();
    this.connect();
    this._watch = setInterval(() => {
      if (!this.connected && !this._reconnecting && !this._connecting) this._scheduleReconnect(0);
    }, ms);
  }
  _stopWatch() { if (this._watch) { clearInterval(this._watch); this._watch = null; } }

  _scheduleReconnect(delay = 3000) {
    if (this._reconnecting || this._connecting) return;
    this._reconnecting = true;
    setTimeout(async () => { this._reconnecting = false; await this.connect(); }, delay);
  }

  _defer(ev, ...a) { setImmediate(() => this.emit(ev, ...a)); }

  /** Write one packet, paced across its 64-byte chunks. Throws on failure. */
  _writeRaw(buf) {
    const write = this._writeChain.then(() => this._writeChunks(buf));
    this._writeChain = write.catch(() => {});
    return write;
  }

  async _writeChunks(buf) {
    if (buf.length > 64) {
      const chunks = chunk64(buf);
      for (let i = 0; i < chunks.length; i++) {
        await this.hid.write(Array.from(withReportId(chunks[i])));
        if (i < chunks.length - 1) await sleep(CHUNK_DELAY_MS);
      }
    } else {
      await this.hid.write(Array.from(withReportId(buf)));
    }
  }

  _handleWriteError(err) {
    console.log('[device] write failed:', err.message);
    this.connected = false; this.hid = null;
    this._defer('status', { connected: false, reason: err.message });
    this._scheduleReconnect();
  }

  enqueue(buf) {
    return new Promise((resolve) => {
      this._queue.push({ buf, resolve });
      this._drain();
    });
  }

  async _drain() {
    if (this._busy) return;
    this._busy = true;
    while (this._queue.length) {
      const { buf, resolve } = this._queue.shift();
      if (!this.hid || !this.connected) {
        resolve(false);
        continue;
      }
      try {
        await this._writeRaw(buf);
        resolve(true);
      } catch (err) {
        resolve(false);
        this._handleWriteError(err);
      }
    }
    this._busy = false;
  }

  /**
   * Latest-frame-wins writer for animation frames. If a frame is already
   * being sent when a new one arrives, the new one replaces whatever was
   * pending — superseded frames are dropped rather than queued, so the
   * device only ever sees one frame in flight at a time.
   */
  queueFrame(buf) {
    this._pendingFrame = buf;
    if (this._frameBusy) return;
    this._frameBusy = true;
    (async () => {
      while (this._pendingFrame) {
        const next = this._pendingFrame;
        this._pendingFrame = null;
        if (!this.hid || !this.connected) break;
        try {
          await this._writeRaw(next);
          this._frameTimestamps.push(Date.now());
        } catch (err) {
          this._handleWriteError(err);
          break;
        }
        if (this._pendingFrame) await sleep(FRAME_GAP_MS);
      }
      this._frameBusy = false;
    })();
  }

  /** Send readDeviceInfo and wait for the raw byte-20 response (or null on timeout). Does not mutate ledCount. */
  waitForDeviceInfo(timeoutMs = 2500) {
    return new Promise((resolve) => {
      let done = false;
      const onCount = (count) => { if (done) return; done = true; clearTimeout(timer); this.off('reportedCount', onCount); resolve(count); };
      const timer = setTimeout(() => { if (done) return; done = true; this.off('reportedCount', onCount); resolve(null); }, timeoutMs);
      this.on('reportedCount', onCount);
      this.enqueue(proto.getDeviceFullInfo()).catch(() => {});
    });
  }

  // ── High-level helpers ──────────────────────────────────────────────────
  // setColor/turnOff drop any parked animation frame first: an effect/sync
  // loop stopped a moment ago can still have a frame waiting in the
  // latest-frame-wins slot, and writing it afterwards repaints the strip —
  // the exact "switched Rainbow off in Home but the strip stayed lit" bug.
  async setColor(r, g, b)        { this._pendingFrame = null; return this.enqueue(proto.staticColor(r, g, b, this.ledCount)); }
  async setBrightness(v)         { return this.enqueue(proto.setBrightness(Math.max(1, Math.min(255, v)))); }
  async setEffect(type, index)   { return this.enqueue(proto.setLedEffect(type, index)); }
  async setSpeed(v)              { return this.enqueue(proto.setDynamicSpeed(Math.max(5, Math.min(100, v)))); }
  async turnOff()                { this._pendingFrame = null; return this.enqueue(proto.turnOffLight()); }

  /**
   * Stream a full per-LED frame. leds: Array<{r,g,b}>, logical order (index 0
   * = "start" as the user perceives it). Non-blocking, latest-frame-wins —
   * safe to call every animation tick without overrunning the hardware.
   */
  setFrame(leds) {
    const out = this.reversed ? leds.slice().reverse() : leds;
    this.queueFrame(proto.perLedFrame(out));
  }

  /** Light exactly one LED by its LOGICAL (user-perceived) index, all others off. */
  async setSingleLed(logicalIndex, r = 255, g = 255, b = 255) {
    const n = this.ledCount;
    const physicalIndex = this.reversed ? (n - logicalIndex + 1) : logicalIndex;
    return this.enqueue(proto.singleLed(physicalIndex, n, r, g, b));
  }

  setLedCount(n) { this.ledCount = Math.max(1, Math.min(253, n)); }
  setReversed(v) { this.reversed = !!v; }
  setCalibrated(v) { this.calibrated = !!v; }
}

module.exports = Device;
