/**
 * Detection / calibration.
 *
 * Two complementary steps, because the strip can be installed in either
 * direction and the device-reported count can be wrong:
 *
 *  1. autoCount()  — ask the firmware (readDeviceInfo → byte 20).
 *  2. walk test    — light physical LEDs one at a time, in actual wire
 *     order (index 1..N), so a human watching the strip can (a) see where
 *     it actually stops lighting (true count) and (b) see which physical
 *     end LED 1 is at, to set the `reversed` flag so effects animate the
 *     direction the strip was actually mounted.
 */

const proto = require('./protocol');

class Detector {
  constructor(device) {
    this.device = device;
    this.walk = null; // { total, index }
  }

  /** Ask the firmware for its reported LED count. Returns a number or null on timeout. */
  async autoCount(timeoutMs = 2500) {
    return this.device.waitForDeviceInfo(timeoutMs);
  }

  /** Start walking physical LEDs 1..total, one lit at a time (wire order, ignores any saved orientation). */
  startWalk(total) {
    this.walk = { total: Math.max(1, Math.min(253, total | 0)), index: 1 };
    this._light();
    return this.state();
  }

  next() {
    if (!this.walk) return null;
    this.walk.index = this.walk.index >= this.walk.total ? 1 : this.walk.index + 1;
    this._light();
    return this.state();
  }

  prev() {
    if (!this.walk) return null;
    this.walk.index = this.walk.index <= 1 ? this.walk.total : this.walk.index - 1;
    this._light();
    return this.state();
  }

  goto(index) {
    if (!this.walk) return null;
    this.walk.index = Math.max(1, Math.min(this.walk.total, index | 0));
    this._light();
    return this.state();
  }

  _light() {
    if (!this.walk) return;
    this.device.enqueue(proto.singleLed(this.walk.index, this.walk.total)).catch(() => {});
  }

  stopWalk() {
    this.walk = null;
    this.device.turnOff().catch(() => {});
  }

  state() {
    return this.walk ? { running: true, ...this.walk } : { running: false };
  }
}

module.exports = Detector;
