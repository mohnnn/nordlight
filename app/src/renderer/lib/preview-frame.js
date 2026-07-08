/**
 * Shared preview-frame computation — what the physical strip is (approximately)
 * showing right now, as Array<{r,g,b}>. Software effects run the same pure
 * functions the device engine uses (effects-preview.js mirror); screen-sync /
 * audio modes get a gentle shimmer placeholder since their real frames
 * aren't visible from the renderer.
 */

import { EFFECTS } from './effects-preview.js';

export function frameFor(state, t) {
  const n = state.ledCount || 60;
  if (state.mode === 'off') {
    return Array.from({ length: n }, () => ({ r: 8, g: 8, b: 10 }));
  }
  if (state.mode === 'effect' && state.effect && EFFECTS[state.effect]) {
    const speed = Math.max(0, Math.min(1, ((state.speed ?? 50) - 5) / 95));
    const params = (state.effectParams && state.effectParams[state.effect]) || {};
    try { return EFFECTS[state.effect]({ t, n, speed, params }); } catch (_) { /* fall through */ }
  }
  if (state.mode === 'screen-sync' || state.mode === 'audio') {
    return Array.from({ length: n }, (_, i) => {
      const v = 0.25 + 0.2 * Math.sin(t * 2.2 + i * 0.45);
      const c = state.color || { r: 110, g: 123, b: 255 };
      return { r: c.r * v, g: c.g * v, b: c.b * v };
    });
  }
  const c = state.color || { r: 255, g: 255, b: 255 };
  return Array.from({ length: n }, () => c);
}
