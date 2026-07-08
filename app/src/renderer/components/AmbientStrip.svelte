<script>
  /**
   * Ambient wall-wash — the strip's light IS the window background.
   *
   * No crisp LED bar anymore: an unseen light source sits above the top edge
   * (like the physical strip above a wall) and its color washes down the
   * whole screen, strongest at the top and dissolving away by ~85% height.
   * Implementation stays nearly free: an n×1-pixel canvas (one pixel per LED)
   * stretched over the window with a heavy CSS blur and a vertical fade mask.
   *
   * Renders two siblings: the absolute background layer (z 0, click-through)
   * and a slim in-flow top bar that provides the drag region + status chip.
   */
  import { onMount, onDestroy } from 'svelte';
  import { frameFor } from '../lib/preview-frame.js';

  export let state;

  let washCanvas;
  let raf = 0;
  let last = 0;
  const start = performance.now();

  function draw(now) {
    raf = requestAnimationFrame(draw);
    if (now - last < 33) return; // 30fps is plenty for a blurred wash
    last = now;
    if (!washCanvas) return;

    const leds = frameFor(state, (now - start) / 1000);
    const n = leds.length;
    const bri = (state.brightness ?? 200) / 255;

    if (washCanvas.width !== n) { washCanvas.width = n; washCanvas.height = 1; }
    const g = washCanvas.getContext('2d');
    const img = g.createImageData(n, 1);
    for (let i = 0; i < n; i++) {
      img.data[i * 4] = Math.round(leds[i].r * bri);
      img.data[i * 4 + 1] = Math.round(leds[i].g * bri);
      img.data[i * 4 + 2] = Math.round(leds[i].b * bri);
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }

  onMount(() => { raf = requestAnimationFrame(draw); });
  onDestroy(() => cancelAnimationFrame(raf));

  $: modeLabel =
    state.mode === 'effect' ? state.effect :
    state.mode === 'screen-sync' ? 'screen sync' :
    state.mode === 'audio' ? 'audio reactive' :
    state.mode === 'off' ? 'off' : 'solid color';
  $: showFps = state.mode === 'effect' || state.mode === 'screen-sync';
</script>

<div class="ambient" aria-hidden="true">
  <canvas class="wash" bind:this={washCanvas}></canvas>
  <div class="grain"></div>
</div>

<header class="topbar">
  <div class="chip">
    <span class="chip-dot" class:on={state.connected}></span>
    <span class="chip-mode">{modeLabel}</span>
    {#if showFps}<span class="chip-fps mono">{state.actualFps || 0} fps</span>{/if}
  </div>
</header>

<style>
  /* full-window background layer — the light on the wall */
  .ambient {
    position: absolute;
    inset: 0;
    z-index: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .wash {
    position: absolute;
    left: -80px; right: -80px; top: -70px;
    width: calc(100% + 160px);
    height: calc(100% + 70px);
    filter: blur(60px) saturate(1.6);
    opacity: 0.62;
    -webkit-mask-image: linear-gradient(to bottom,
      rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.6) 25%, rgba(0,0,0,0.22) 55%, transparent 85%);
    mask-image: linear-gradient(to bottom,
      rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.6) 25%, rgba(0,0,0,0.22) 55%, transparent 85%);
  }
  /* faint texture, fading with the light, so wide gradients don't band */
  .grain {
    position: absolute;
    inset: 0;
    background-image: radial-gradient(rgba(255,255,255,0.025) 1px, transparent 1px);
    background-size: 3px 3px;
    mix-blend-mode: overlay;
    -webkit-mask-image: linear-gradient(to bottom, black 0%, transparent 70%);
    mask-image: linear-gradient(to bottom, black 0%, transparent 70%);
  }

  /* slim top bar: window drag + status, floating on the wash */
  .topbar {
    position: relative;
    z-index: 1;
    height: 52px;
    flex-shrink: 0;
    display: flex;
    justify-content: flex-end;
    align-items: center;
    padding: 0 16px;
    -webkit-app-region: drag;
  }
  .chip {
    display: flex; align-items: center; gap: 7px;
    padding: 5px 11px;
    border-radius: 999px;
    font-size: 11.5px;
    color: var(--text-dim);
    background: rgba(0, 0, 0, 0.28);
    border: 1px solid rgba(255, 255, 255, 0.08);
    backdrop-filter: blur(14px);
    -webkit-app-region: no-drag;
  }
  @media (prefers-color-scheme: light) {
    .chip { background: rgba(255, 255, 255, 0.45); border-color: rgba(0, 0, 0, 0.08); }
  }
  .chip-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--red); }
  .chip-dot.on { background: var(--green); }
  .chip-mode { text-transform: capitalize; }
  .chip-fps { opacity: 0.7; }
</style>
