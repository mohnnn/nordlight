<script>
  /**
   * One effect in the gallery — a live animated mini-preview (the tile runs
   * the actual effect function from effects-preview.js), name + tagline, and
   * when active: an inline panel with the effect's OWN speed plus its
   * customization controls. Speed is per-effect — stored with the effect's
   * params, so every effect remembers its own pace.
   */
  import { onMount, onDestroy, createEventDispatcher } from 'svelte';
  import { EFFECTS } from '../lib/effects-preview.js';
  import { paramsUiToWire } from '../lib/effect-params.js';
  import EffectParams from './EffectParams.svelte';
  import Slider from './Slider.svelte';

  export let fx;                // effect definition { id, name, params }
  export let active = false;    // currently running on the strip
  export let paramsUi = {};     // UI-form params (bound by parent when active)
  export let savedWire = {};    // last-used wire-form params (inactive preview; includes .speed)
  export let speed = 50;        // this effect's speed (live value when active)

  const dispatch = createEventDispatcher();

  let canvas;
  let raf = 0;
  let last = 0;
  const start = performance.now() - Math.random() * 4000; // desync tiles

  function draw(now) {
    raf = requestAnimationFrame(draw);
    if (now - last < 45) return; // ~22fps is plenty for a thumbnail
    last = now;
    if (!canvas || !EFFECTS[fx.id]) return;

    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const n = 30;
    const t = (now - start) / 1000;
    const spVal = active ? speed : (savedWire && savedWire.speed) || 50;
    const sp = Math.max(0, Math.min(1, (spVal - 5) / 95));
    // active tile previews the controls as you edit them; inactive tiles show last-used/default params
    const params = active ? paramsUiToWire(fx, paramsUi) : (savedWire || {});
    let leds;
    try { leds = EFFECTS[fx.id]({ t, n, speed: sp, params }); } catch (_) { return; }

    ctx.clearRect(0, 0, w, h);
    const cell = w / n;
    const gap = Math.min(1.5, cell * 0.2);
    for (let i = 0; i < n; i++) {
      const { r, g, b } = leds[i];
      ctx.fillStyle = `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
      ctx.beginPath();
      ctx.roundRect(i * cell + gap / 2, 2, Math.max(1, cell - gap), h - 4, 2);
      ctx.fill();
    }
  }

  onMount(() => { raf = requestAnimationFrame(draw); });
  onDestroy(() => cancelAnimationFrame(raf));
</script>

<div
  class="tile" class:active
  role="button" tabindex="0"
  on:click={() => dispatch('select')}
  on:keydown={(e) => e.key === 'Enter' && dispatch('select')}
>
  <div class="preview"><canvas bind:this={canvas}></canvas></div>
  <div class="meta">
    <span class="name">{fx.name}</span>
    <span class="tag hint">{fx.tagline || ''}</span>
  </div>
  {#if active}
    <!-- stopPropagation so tweaking controls doesn't re-trigger select -->
    <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
    <div class="inline-params" on:click|stopPropagation on:keydown|stopPropagation role="group">
      <div class="speed-row">
        <Slider label="Speed" min={5} max={100} bind:value={speed}
          on:input={() => dispatch('speed', speed)} />
      </div>
      {#if fx.params && fx.params.length}
        <EffectParams {fx} bind:ui={paramsUi} on:change />
      {/if}
    </div>
  {/if}
</div>

<style>
  .tile {
    background: var(--panel);
    border: 1px solid var(--stroke-soft);
    border-radius: 11px;
    padding: 10px;
    cursor: pointer;
    transition: transform 0.12s ease, border-color 0.12s ease, box-shadow 0.12s ease;
  }
  .tile:hover { transform: translateY(-1px); border-color: var(--stroke); }
  .tile.active {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent), 0 6px 22px -8px rgba(110, 123, 255, 0.55);
  }
  .preview {
    border-radius: 7px; overflow: hidden;
    background: rgba(0, 0, 0, 0.45);
    border: 1px solid var(--stroke-soft);
  }
  canvas { width: 100%; height: 30px; display: block; }
  .meta { display: flex; flex-direction: column; gap: 1px; margin-top: 8px; }
  .name { font-size: 12.5px; font-weight: 600; }
  .tag { font-size: 10.5px; line-height: 1.35; }
  .inline-params { margin-top: 4px; cursor: default; }
  .inline-params :global(.params) { margin-top: 8px; padding: 10px 11px; }
  /* controls must fit the tile's narrow width — shrink the slider so the label,
     track and value readout never overflow the card */
  .inline-params :global(.slider-row) { min-width: 0; gap: 8px; }
  .inline-params :global(.slider-label) { width: auto; flex-shrink: 0; }
  .inline-params :global(input[type="range"]) { min-width: 0; }
  .inline-params :global(.slider-value) { min-width: 24px; }
  .speed-row {
    margin-top: 8px; padding: 8px 11px;
    background: var(--panel); border: 1px solid var(--stroke-soft);
    border-radius: 10px;
  }
</style>
