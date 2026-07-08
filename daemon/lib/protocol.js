/**
 * Robobloq SyncLight USB HID Protocol.
 * Verified byte-identical to the official app (see PROTOCOL.md at repo root).
 *
 * VID 0x1A86 (6790)   PID 0xFE07 (65031)
 *   - checksum = SUM of all packet bytes, mod 256
 *   - sid = incrementing sequence byte, wraps 1..254
 *   - most commands use ASCII header "RB"; setSyncScreen uses "SC" + UInt16BE length
 *   - opened by PATH on interface 0 (manufacturer "ROBOBLOQ")
 *   - each HID write = report-ID byte (0x00) prepended, then up to 64 data bytes
 */

const VID = 0x1A86;
const PID = 0xFE07;

const ACTION = {
  setSyncScreen:      128, // 0x80
  setSectionLED:      134, // 0x86  ← static color / segments
  writeDeviceInfo:    129, // 0x81
  readDeviceInfo:     130, // 0x82
  readDeviceUUID:     131, // 0x83
  setLedEffect:       133, // 0x85
  setBrightness:      135, // 0x87
  setAutoOff:         137, // 0x89
  setDynamicSpeed:    138, // 0x8A
  setSoundSensitivity:139, // 0x8B
  setExternalAudio:   145, // 0x91
  setOpenUrl:         147, // 0x93
  setLampsAmount:     149, // 0x95
  setWhiteBright:     150, // 0x96
  turnOffLight:       151, // 0x97
  setComputerRhythm:  152, // 0x98
};

let _id = 1;
function setID() {
  _id = _id + 1;
  if (_id >= 255) _id = 1;
  return _id;
}

function sum256(buf) {
  let t = 0;
  for (let i = 0; i < buf.length; i++) t += buf[i];
  return t % 256;
}

const HEADER = 'RB';

function turnOffLight() {
  const id = setID();
  const b = Buffer.alloc(6);
  b.write(HEADER, 0, 2, 'utf8');
  b.writeUInt8(6, 2);
  b.writeUInt8(id, 3);
  b.writeUInt8(ACTION.turnOffLight, 4);
  b.writeUInt8(sum256(b), 5);
  return b;
}

function setBrightness(value) {
  const id = setID();
  const b = Buffer.alloc(7);
  b.write(HEADER, 0, 2, 'utf8');
  b.writeUInt8(7, 2);
  b.writeUInt8(id, 3);
  b.writeUInt8(ACTION.setBrightness, 4);
  b.writeUInt8(value & 0xFF, 5);
  b.writeUInt8(sum256(b), 6);
  return b;
}

function setDynamicSpeed(value) {
  const id = setID();
  const b = Buffer.alloc(7);
  b.write(HEADER, 0, 2, 'utf8');
  b.writeUInt8(7, 2);
  b.writeUInt8(id, 3);
  b.writeUInt8(ACTION.setDynamicSpeed, 4);
  b.writeUInt8(value & 0xFF, 5);
  b.writeUInt8(sum256(b), 6);
  return b;
}

function setLedEffect(effectType, effectIndex) {
  const id = setID();
  const b = Buffer.alloc(8);
  b.write(HEADER, 0, 2, 'utf8');
  b.writeUInt8(8, 2);
  b.writeUInt8(id, 3);
  b.writeUInt8(ACTION.setLedEffect, 4);
  b.writeUInt8(effectType & 0xFF, 5);
  b.writeUInt8(effectIndex & 0xFF, 6);
  b.writeUInt8(sum256(b), 7);
  return b;
}

function setComputerRhythm(e, t) {
  const id = setID();
  const b = Buffer.alloc(8);
  b.write(HEADER, 0, 2, 'utf8');
  b.writeUInt8(8, 2);
  b.writeUInt8(id, 3);
  b.writeUInt8(ACTION.setComputerRhythm, 4);
  b.writeUInt8(e & 0xFF, 5);
  b.writeUInt8(t & 0xFF, 6);
  b.writeUInt8(sum256(b), 7);
  return b;
}

function setSoundSensitivity(value) {
  const id = setID();
  const b = Buffer.alloc(7);
  b.write(HEADER, 0, 2, 'utf8');
  b.writeUInt8(7, 2);
  b.writeUInt8(id, 3);
  b.writeUInt8(ACTION.setSoundSensitivity, 4);
  b.writeUInt8(value & 0xFF, 5);
  b.writeUInt8(sum256(b), 6);
  return b;
}

/**
 * setSectionLED(data) — data = flat array of 5-byte groups
 * [startIdx, R, G, B, endIdx, ...]. Whole strip solid: [1, R, G, B, 254].
 */
function setSectionLED(data) {
  const id = setID();
  const len = 6 + data.length;
  const b = Buffer.alloc(len);
  b.write(HEADER, 0, 2, 'utf8');
  b.writeUInt8(len, 2);
  b.writeUInt8(id, 3);
  b.writeUInt8(ACTION.setSectionLED, 4);
  for (let i = 0; i < data.length; i += 5) {
    const off = i + 5;
    b.writeUInt8(data[i]     & 0xFF, off);
    b.writeUInt8(data[i + 1] & 0xFF, off + 1);
    b.writeUInt8(data[i + 2] & 0xFF, off + 2);
    b.writeUInt8(data[i + 3] & 0xFF, off + 3);
    b.writeUInt8(data[i + 4] & 0xFF, off + 4);
  }
  b.writeUInt8(sum256(b), len - 1);
  return b;
}

/**
 * setSyncScreen(data) — "SC" header + UInt16BE length, per-pixel streaming.
 * data = flat array of 5-byte groups [idx, R, G, B, idx2, ...].
 */
function setSyncScreen(data) {
  const id = setID();
  const len = 7 + data.length;
  const b = Buffer.alloc(len);
  b.writeUInt8(0x53, 0); // 'S'
  b.writeUInt8(0x43, 1); // 'C'
  b.writeUInt16BE(len, 2);
  b.writeUInt8(id, 4);
  b.writeUInt8(ACTION.setSyncScreen, 5);
  for (let i = 0; i < data.length; i += 5) {
    const off = i + 6;
    b.writeUInt8(data[i]     & 0xFF, off);
    b.writeUInt8(data[i + 1] & 0xFF, off + 1);
    b.writeUInt8(data[i + 2] & 0xFF, off + 2);
    b.writeUInt8(data[i + 3] & 0xFF, off + 3);
    b.writeUInt8(data[i + 4] & 0xFF, off + 4);
  }
  b.writeUInt8(sum256(b), len - 1);
  return b;
}

function readDeviceInfo() {
  const id = setID();
  const b = Buffer.alloc(6);
  b.write(HEADER, 0, 2, 'utf8');
  b.writeUInt8(6, 2);
  b.writeUInt8(id, 3);
  b.writeUInt8(ACTION.readDeviceInfo, 4);
  b.writeUInt8(sum256(b), 5);
  return b;
}

/** getDeviceFullInfo response → byte 20 = lampsAmount (LED count). */
function getDeviceFullInfo() {
  return readDeviceInfo();
}

function sectionData(segments) {
  const data = [];
  for (const s of segments) {
    data.push(s.start & 0xFF, s.r & 0xFF, s.g & 0xFF, s.b & 0xFF, s.end & 0xFF);
  }
  return data;
}

/** Solid color across whole strip. */
function staticColor(r, g, b, lampsAmount = 0) {
  let data = [1, r & 0xFF, g & 0xFF, b & 0xFF, 254];
  if (lampsAmount > 0 && lampsAmount < 254) {
    data = [1, r & 0xFF, g & 0xFF, b & 0xFF, lampsAmount, lampsAmount + 1, 0, 0, 0, 254];
  }
  return setSectionLED(data);
}

/**
 * PER-LED FRAME — every LED individually, via setSyncScreen.
 * leds: Array<{r,g,b}> in physical wire order (index 0 → LED 1, etc.)
 */
function perLedFrame(leds) {
  const data = [];
  for (let i = 0; i < leds.length; i++) {
    const idx = (i + 1) & 0xFF;
    const { r, g, b } = leds[i];
    data.push(idx, r & 0xFF, g & 0xFF, b & 0xFF, idx);
  }
  return setSyncScreen(data);
}

/** Light exactly one LED (1-based index), all others off. Used for detection/walk-test. */
function singleLed(index, n, r = 255, g = 255, b = 255) {
  const leds = Array.from({ length: n }, (_, i) =>
    (i + 1 === index) ? { r, g, b } : { r: 0, g: 0, b: 0 });
  return perLedFrame(leds);
}

module.exports = {
  VID, PID, ACTION,
  setID, sum256,
  turnOffLight,
  setBrightness,
  setDynamicSpeed,
  setLedEffect,
  setComputerRhythm,
  setSoundSensitivity,
  setSectionLED,
  setSyncScreen,
  readDeviceInfo,
  getDeviceFullInfo,
  staticColor,
  sectionData,
  perLedFrame,
  singleLed,
};
