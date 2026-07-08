<script>
  import { onMount, onDestroy } from 'svelte';
  import { settings } from '../lib/stores.js';
  import { call } from '../lib/api.js';
  import {
    audioRunning, audioError,
    configureAudio, startAudio, stopAudio, setLevelsHook,
  } from '../lib/audio-controller.js';
  import { rgbToHex, hexToRgb } from '../lib/colors.js';
  import Slider from '../components/Slider.svelte';

  // running/error state now live in the app-lifetime controller (survives tab switches)
  $: running = $audioRunning;
  $: error = $audioError;

  let source = 'mic';
  let mode = 'spectrum';
  let sensitivity = 100; // percent
  let smoothing = 60;    // percent
  let baseHex = '#0078ff';
  let level = 0;
  let vizCanvas;

  // hydrate controls from persisted audio config once
  let hydrated = false;
  $: if (!hydrated && $settings.audio && $settings.audio.mode) {
    hydrated = true;
    const a = $settings.audio;
    source = a.source || 'mic';
    mode = a.mode || 'spectrum';
    sensitivity = Math.round((a.sensitivity ?? 1) * 100);
    smoothing = Math.round((a.smoothing ?? 0.6) * 100);
    baseHex = a.baseColor ? rgbToHex(a.baseColor) : '#0078ff';
  }

  function drawViz(bins) {
    if (!vizCanvas) return;
    const ctx = vizCanvas.getContext('2d');
    const w = vizCanvas.clientWidth, h = vizCanvas.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (vizCanvas.width !== w * dpr) { vizCanvas.width = w * dpr; vizCanvas.height = h * dpr; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const bars = 48;
    const usable = Math.floor(bins.length * 0.6);
    const bw = w / bars;
    for (let i = 0; i < bars; i++) {
      const bin = Math.floor(Math.pow(i / bars, 1.7) * usable);
      const v = bins[bin] / 255;
      const bh = Math.max(2, v * h);
      ctx.fillStyle = `hsl(${260 - (i / bars) * 260}, 90%, ${45 + v * 20}%)`;
      ctx.fillRect(i * bw + 1, h - bh, bw - 2, bh);
    }
  }

  function audioParams() {
    return {
      source, mode,
      sensitivity: sensitivity / 100,
      smoothing: smoothing / 100,
      baseColor: hexToRgb(baseHex),
    };
  }

  async function start() {
    configureAudio(audioParams());
    await startAudio();
    persist();
  }

  async function stop() {
    await stopAudio();
    level = 0;
  }

  function persist() {
    call('setAudioConfig', audioParams());
  }

  function applyLive() {
    configureAudio(audioParams());
    persist();
  }

  onMount(() => {
    // register the visualizer only while this view is on screen; the engine
    // itself keeps running (in the controller) when we navigate away
    setLevelsHook((bins, lv) => { level = lv; drawViz(bins); });
  });
  onDestroy(() => setLevelsHook(null));
</script>

<h1>Audio</h1>
<p class="hint" style="margin: 4px 0 18px">
  Drive the strip from sound — system audio (macOS 13+) or the microphone.
</p>

<div class="card">
  <div class="row spread">
    <div class="row">
      <label>Source
        <select bind:value={source} disabled={running}>
          <option value="mic">Microphone</option>
          <option value="system">System audio</option>
        </select>
      </label>
      <label>Mode
        <select bind:value={mode} on:change={applyLive}>
          <option value="spectrum">Spectrum</option>
          <option value="vu">VU meter</option>
          <option value="pulse">Beat pulse</option>
        </select>
      </label>
      {#if mode === 'pulse'}
        <label>Color <input type="color" bind:value={baseHex} on:input={applyLive} /></label>
      {/if}
    </div>
    {#if running}
      <button on:click={stop}>Stop</button>
    {:else}
      <button class="primary" on:click={start}>Start</button>
    {/if}
  </div>

  {#if error}
    <p class="hint" style="color: var(--orange); margin-top: 10px">{error}</p>
  {/if}

  <div class="viz-wrap">
    <canvas bind:this={vizCanvas}></canvas>
    <div class="level-bar"><div class="level-fill" style="width:{level * 100}%"></div></div>
  </div>
</div>

<div class="card">
  <h3>Tuning</h3>
  <div class="row">
    <Slider label="Sensitivity" min={20} max={300} bind:value={sensitivity} suffix="%" on:input={applyLive} />
  </div>
  <div class="row">
    <Slider label="Smoothing" min={0} max={95} bind:value={smoothing} suffix="%" on:input={applyLive} />
  </div>
</div>

<style>
  .viz-wrap { margin-top: 14px; }
  canvas {
    width: 100%; height: 110px; display: block;
    background: rgba(0, 0, 0, 0.35);
    border-radius: 8px; border: 1px solid var(--stroke-soft);
  }
  .level-bar {
    height: 4px; margin-top: 8px; border-radius: 2px;
    background: var(--panel-2); overflow: hidden;
  }
  .level-fill {
    height: 100%; border-radius: 2px;
    background: linear-gradient(90deg, var(--green), var(--orange), var(--red));
    transition: width 60ms linear;
  }
</style>
