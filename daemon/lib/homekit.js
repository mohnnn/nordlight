/**
 * HomeKit bridge — exposes the LED strip as a HomeKit Lightbulb accessory.
 *
 * Once running, the strip appears in Apple Home (iPhone/iPad/Mac) and can be
 * controlled by Siri: "Hey Siri, turn the desk light blue", "set brightness
 * to 50%". Uses hap-nodejs (the same library Homebridge is built on) — no
 * Electron involved, this runs fine in the plain Node daemon.
 *
 * The Lightbulb service exposes On/Brightness/Hue/Saturation (a single solid
 * color) — most effects and screen sync aren't representable in that model,
 * so they just leave HomeKit's "last known" state stale, same as the old app.
 *
 * Rainbow and Breathing are the exception: each gets its own Switch service
 * on the same accessory, so it's reachable from the Home app / Siri ("turn
 * on Rainbow") even though it can't be expressed as a Lightbulb color.
 * Turning one on turns the other (and the Lightbulb) off.
 */

const os = require('os');
const path = require('path');
const crypto = require('crypto');

let hap;
try { hap = require('hap-nodejs'); } catch (_) { hap = null; }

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

function randomUsername() {
  const bytes = crypto.randomBytes(6);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
}

class HomeKitBridge {
  constructor({ cfg, save, onSet, onEffect, initialColor }) {
    this.cfg = cfg; // persisted slice: { pincode, username }
    this.save = save; // () => persist cfg
    this.onSet = onSet; // ({on, brightness, hue, sat, rgb}) => void
    this.onEffect = onEffect; // (id, on) => void — a mode switch was toggled ('rainbow' | 'breathing')
    this.accessory = null;
    this.bulb = null;
    this.rainbowSwitch = null;
    this.breathingSwitch = null;
    const init = initialColor ? rgbToHsv(initialColor.r, initialColor.g, initialColor.b) : { h: 0, s: 0 };
    this.state = { on: true, brightness: 100, hue: init.h, sat: init.s, activeMode: null };
    this.running = false;

    if (!this.cfg.username) { this.cfg.username = randomUsername(); this.save(); }
    if (!this.cfg.pincode) { this.cfg.pincode = '031-45-154'; this.save(); }

    if (hap && hap.HAPStorage) {
      hap.HAPStorage.setCustomStoragePath(path.join(os.homedir(), '.rgb-led-daemon', 'homekit-persist'));
    }
  }

  available() { return !!hap; }
  isRunning() { return this.running; }
  get pincode() { return this.cfg.pincode; }

  start() {
    if (!hap) {
      console.log('[homekit] hap-nodejs not installed — run "npm install" in led-daemon to enable HomeKit.');
      return false;
    }
    if (this.running) return true;

    const { Accessory, Categories, Characteristic, Service, uuid } = hap;

    const accUuid = uuid.generate('com.rgbleddaemon.robobloq.strip');
    const acc = new Accessory('RGB Strip', accUuid);

    acc.getService(Service.AccessoryInformation)
      .setCharacteristic(Characteristic.Manufacturer, 'RGB LED Daemon')
      .setCharacteristic(Characteristic.Model, 'Robobloq SyncLight')
      .setCharacteristic(Characteristic.SerialNumber, 'RGBLD-0001');

    const bulb = acc.addService(Service.Lightbulb, 'RGB Strip');

    bulb.getCharacteristic(Characteristic.On)
      .onGet(() => this.state.on)
      .onSet((value) => { this.state.on = !!value; this._push(); });

    bulb.getCharacteristic(Characteristic.Brightness)
      .onGet(() => this.state.brightness)
      .onSet((value) => { this.state.brightness = value; this._push(); });

    bulb.getCharacteristic(Characteristic.Hue)
      .onGet(() => this.state.hue)
      .onSet((value) => { this.state.hue = value; this._push(); });

    bulb.getCharacteristic(Characteristic.Saturation)
      .onGet(() => this.state.sat)
      .onSet((value) => { this.state.sat = value; this._push(); });

    const rainbowSwitch = acc.addService(Service.Switch, 'Rainbow', 'rainbow');
    rainbowSwitch.getCharacteristic(Characteristic.On)
      .onGet(() => this.state.activeMode === 'rainbow')
      .onSet((value) => this._onModeSwitch('rainbow', !!value));

    const breathingSwitch = acc.addService(Service.Switch, 'Breathing', 'breathing');
    breathingSwitch.getCharacteristic(Characteristic.On)
      .onGet(() => this.state.activeMode === 'breathing')
      .onSet((value) => this._onModeSwitch('breathing', !!value));

    acc.publish({
      username: this.cfg.username,
      pincode: this.cfg.pincode,
      port: 47128,
      category: Categories.LIGHTBULB,
    });

    this.accessory = acc;
    this.bulb = bulb;
    this.rainbowSwitch = rainbowSwitch;
    this.breathingSwitch = breathingSwitch;
    this.running = true;
    console.log(`[homekit] Bridge published. Pair with code: ${this.cfg.pincode}`);
    return true;
  }

  /** A mode Switch (Rainbow/Breathing) was toggled in the Home app / Siri. */
  _onModeSwitch(id, on) {
    if (on) {
      this.state.activeMode = id;
    } else if (this.state.activeMode === id) {
      this.state.activeMode = null;
    }
    this._syncModeSwitches();
    if (this.onEffect) this.onEffect(id, on);
  }

  _syncModeSwitches() {
    const { Characteristic } = hap;
    if (this.rainbowSwitch) this.rainbowSwitch.updateCharacteristic(Characteristic.On, this.state.activeMode === 'rainbow');
    if (this.breathingSwitch) this.breathingSwitch.updateCharacteristic(Characteristic.On, this.state.activeMode === 'breathing');
  }

  _push() {
    if (!this.onSet) return;
    const rgb = hsvToRgb(this.state.hue, this.state.sat, 100);
    const brightness255 = Math.round(this.state.brightness / 100 * 255);
    // The Home app's brightness slider sends Brightness=0 as its own write — often
    // before the On=false write lands — to mean "drag to off". Treating that as
    // on:true + brightness:1 left the strip's hardware brightness register pinned
    // near-zero (turnOff() and effects never reassert it), so anything started
    // afterward — Rainbow included — rendered, just invisibly dim. Routing a
    // zero-brightness push through the same path as on:false avoids ever setting
    // that register that low in the first place.
    this.onSet(brightness255 <= 0
      ? { on: false, brightness: 1, hue: this.state.hue, sat: this.state.sat, rgb }
      : { on: this.state.on, brightness: brightness255, hue: this.state.hue, sat: this.state.sat, rgb });
  }

  /** Reflect app-side changes (web UI, scenes, etc.) back into HomeKit so the Home app stays in sync. */
  update({ on, brightness255, r, g, b, effect }) {
    if (!this.running || !hap) return;
    const { Characteristic } = hap;
    if (on !== undefined) {
      this.state.on = on;
      this.bulb.updateCharacteristic(Characteristic.On, on);
    }
    if (brightness255 !== undefined) {
      this.state.brightness = Math.round(brightness255 / 255 * 100);
      this.bulb.updateCharacteristic(Characteristic.Brightness, this.state.brightness);
    }
    if (r !== undefined) {
      const { h, s } = rgbToHsv(r, g, b);
      this.state.hue = h;
      this.state.sat = s;
      this.bulb.updateCharacteristic(Characteristic.Hue, h);
      this.bulb.updateCharacteristic(Characteristic.Saturation, s);
    }
    if (effect !== undefined) {
      const key = (effect === 'rainbow' || effect === 'breathing') ? effect : null;
      if (this.state.activeMode !== key) {
        this.state.activeMode = key;
        this._syncModeSwitches();
      }
    }
  }

  stop() {
    if (this.accessory) {
      try { this.accessory.unpublish(); } catch (_) {}
      this.accessory = null;
      this.bulb = null;
      this.rainbowSwitch = null;
      this.breathingSwitch = null;
    }
    this.running = false;
  }
}

module.exports = { HomeKitBridge, hsvToRgb, rgbToHsv };
