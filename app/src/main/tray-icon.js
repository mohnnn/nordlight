/**
 * Tray icon — a hue-ring glyph drawn straight into a BGRA bitmap, used as a
 * macOS template image (alpha-only, so it adapts to menu-bar light/dark and
 * the "reduce transparency" accessibility setting). No binary asset needed.
 */

const { nativeImage } = require('electron');

/** Render an anti-aliased annulus (ring) into a BGRA buffer of size px×px. */
function drawRing(px) {
  const buf = Buffer.alloc(px * px * 4);
  const c = (px - 1) / 2;
  const rOuter = px * 0.42;
  const rInner = px * 0.24;
  const aa = px * 0.06; // anti-alias falloff width
  const cov = (d, edge) => Math.max(0, Math.min(1, (edge - d) / aa + 0.5));
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const d = Math.hypot(x - c, y - c);
      // coverage inside outer edge minus coverage inside inner edge → ring
      const alpha = Math.max(0, cov(d, rOuter) - cov(d, rInner));
      const i = (y * px + x) * 4;
      // template image: black + alpha (BGRA)
      buf[i] = 0; buf[i + 1] = 0; buf[i + 2] = 0;
      buf[i + 3] = Math.round(alpha * 255);
    }
  }
  return buf;
}

function createTrayIcon() {
  const img = nativeImage.createEmpty();
  for (const scale of [1, 2]) {
    const px = 18 * scale;
    img.addRepresentation({
      scaleFactor: scale,
      width: px,
      height: px,
      buffer: drawRing(px),
    });
  }
  img.setTemplateImage(true);
  return img;
}

module.exports = { createTrayIcon };
