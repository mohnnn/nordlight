/**
 * Schema-driven effect parameter conversion — ported from the daemon's
 * public/app.js. "UI form" = hex strings / 0-100 percents (what controls
 * hold); "wire form" = {r,g,b} / 0-1 fractions (what the effect engine eats).
 */

import { hexToRgb, rgbToHex } from './colors.js';

export function paramsUiToWire(fx, ui) {
  const out = {};
  for (const p of fx.params || []) {
    const v = ui[p.key];
    if (v === undefined) continue;
    if (p.type === 'color') out[p.key] = hexToRgb(v);
    else if (p.type === 'percent') out[p.key] = Number(v) / (p.scale || 100);
    else if (p.type === 'palette') out[p.key] = v.map(hexToRgb);
    else if (p.type === 'number') out[p.key] = Number(v);
    else out[p.key] = v;
  }
  return out;
}

export function paramsWireToUi(fx, wire) {
  const out = {};
  for (const p of fx.params || []) {
    const v = wire ? wire[p.key] : undefined;
    if (v === undefined) { out[p.key] = p.default; continue; }
    if (p.type === 'color') out[p.key] = rgbToHex(v);
    else if (p.type === 'percent') out[p.key] = Math.round(Number(v) * (p.scale || 100));
    else if (p.type === 'palette') out[p.key] = v.map(rgbToHex);
    else out[p.key] = v;
  }
  return out;
}
