<script>
  /**
   * Compact strip preview (tray popover) — same shared frame computation as
   * the main window's ambient hero (lib/preview-frame.js), drawn as a simple
   * flat bar.
   */
  import { onMount, onDestroy } from 'svelte';
  import { frameFor } from '../lib/preview-frame.js';

  export let state;
  export let height = 26;

  let canvas;
  let raf = 0;
  const start = performance.now();

  function draw(now) {
    raf = requestAnimationFrame(draw);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.clientWidth;
    if (!w) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== w * dpr) { canvas.width = w * dpr; canvas.height = height * dpr; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const leds = frameFor(state, (now - start) / 1000);
    const n = leds.length;
    const bri = (state.brightness ?? 200) / 255;
    const cell = w / n;
    ctx.clearRect(0, 0, w, height);
    for (let i = 0; i < n; i++) {
      const { r, g, b } = leds[i];
      ctx.fillStyle = `rgb(${Math.round(r * bri)},${Math.round(g * bri)},${Math.round(b * bri)})`;
      ctx.fillRect(i * cell + 0.5, 0, Math.max(1, cell - 1), height);
    }
  }

  onMount(() => { raf = requestAnimationFrame(draw); });
  onDestroy(() => cancelAnimationFrame(raf));
</script>

<div class="strip" style="height:{height}px">
  <canvas bind:this={canvas} style="height:{height}px"></canvas>
</div>

<style>
  .strip {
    border-radius: 8px; overflow: hidden;
    border: 1px solid var(--stroke-soft);
    background: #000;
  }
  canvas { width: 100%; display: block; }
</style>
