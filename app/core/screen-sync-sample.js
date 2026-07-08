/**
 * Pure-JS port of ScreenSyncHelper.swift's edge-averaging sampler (sampleFrame
 * / avgRegion / fillSegment). Used by the Windows/Linux capture backend
 * (screen-sync-electron.js), which reads pixel data from a <canvas> instead of
 * a locked CVPixelBuffer — same math, same segment/edge semantics, so
 * calibration and segment config carry over identically across platforms.
 *
 * `pixels` is a Uint8ClampedArray/Uint8Array in RGBA order (canvas
 * ImageData.data layout), `stride` is bytes per row (usually w * 4).
 */

function avgRegion(pixels, stride, w, h, rx0, ry0, rx1, ry1) {
  let x0 = Math.max(0, Math.min(w - 1, Math.round(rx0)));
  const x1 = Math.max(x0 + 1, Math.min(w, Math.round(rx1)));
  let y0 = Math.max(0, Math.min(h - 1, Math.round(ry0)));
  const y1 = Math.max(y0 + 1, Math.min(h, Math.round(ry1)));
  if (x0 >= x1) x0 = x1 - 1;
  if (y0 >= y1) y0 = y1 - 1;
  const stepX = Math.max(1, Math.floor((x1 - x0) / 12));
  const stepY = Math.max(1, Math.floor((y1 - y0) / 12));
  let r = 0, g = 0, b = 0, count = 0;
  for (let y = y0; y < y1; y += stepY) {
    const row = y * stride;
    for (let x = x0; x < x1; x += stepX) {
      const p = row + x * 4; // RGBA
      r += pixels[p]; g += pixels[p + 1]; b += pixels[p + 2];
      count++;
    }
  }
  if (count === 0) return [0, 0, 0];
  return [Math.round(r / count), Math.round(g / count), Math.round(b / count)];
}

function fillSegment(leds, n, seg, sampleAt) {
  const count = seg.to - seg.from + 1;
  if (count <= 0) return;
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0 : i / (count - 1);
    const logical = seg.reverse ? (seg.to - i) : (seg.from + i); // 1-based
    const idx = logical - 1;
    if (idx >= 0 && idx < n) leds[idx] = sampleAt(t, count);
  }
}

/**
 * @param {Uint8ClampedArray} pixels RGBA canvas ImageData data
 * @param {number} w frame width in px, {number} h frame height in px
 * @param {number} ledCount, {object} segments {left,top,right}, {number} edgeFrac
 * @returns {Array<[number,number,number]>} leds
 */
function sampleFrame(pixels, w, h, ledCount, segments, edgeFrac) {
  const n = ledCount;
  const leds = new Array(n).fill(null).map(() => [0, 0, 0]);
  const stride = w * 4;
  const edge = Math.max(4, Math.floor(Math.min(w, h) * edgeFrac));
  const dw = w, dh = h;

  if (segments.left) {
    fillSegment(leds, n, segments.left, (t, count) => {
      const y = dh - t * dh;
      return avgRegion(pixels, stride, w, h, 0, y - dh / count, edge, y);
    });
  }
  if (segments.top) {
    fillSegment(leds, n, segments.top, (t, count) => {
      const x = t * dw;
      return avgRegion(pixels, stride, w, h, x, 0, x + dw / count, edge);
    });
  }
  if (segments.right) {
    fillSegment(leds, n, segments.right, (t, count) => {
      const y = t * dh;
      return avgRegion(pixels, stride, w, h, dw - edge, y, dw, y + dh / count);
    });
  }
  return leds;
}

module.exports = { sampleFrame, avgRegion, fillSegment };
