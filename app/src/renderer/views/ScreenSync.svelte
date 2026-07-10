<script>
  import { onMount } from 'svelte';
  import { state } from '../lib/stores.js';
  import { call, debounced } from '../lib/api.js';
  import Slider from '../components/Slider.svelte';
  import Toggle from '../components/Toggle.svelte';

  let displays = [];
  // Tuning values hydrate ONCE from saved state, then are owned locally —
  // re-deriving them on every 1s state push clobbered the sliders mid-drag
  // and made the debounced update send the snapped-back stale value.
  let smoothing = 50, saturation = 115, syncFps = 30;
  let fadeOnSleep = true, fadeOnWake = true;
  let tuneHydrated = false;
  let segs = null; // local editable copy; loaded once so typing isn't clobbered

  $: sync = $state.screenSync || {};
  $: if (!tuneHydrated && sync.segments && sync.segments.left) {
    tuneHydrated = true;
    smoothing = Math.round((sync.smoothing ?? 0.5) * 100);
    saturation = Math.round((sync.saturationBoost ?? 1.15) * 100);
    syncFps = sync.fps ?? 30;
    fadeOnSleep = sync.fadeOnSleep ?? true;
    fadeOnWake = sync.fadeOnWake ?? true;
    segs = JSON.parse(JSON.stringify(sync.segments));
  }

  onMount(async () => { displays = await call('listDisplays'); });

  function opts() {
    return {
      fps: syncFps,
      smoothing: smoothing / 100,
      saturationBoost: saturation / 100,
      fadeOnSleep,
      fadeOnWake,
    };
  }

  function liveUpdate() {
    if (!sync.running) return;
    debounced('syncopts', () => call('startScreenSync', { ...opts(), segments: segs }), 150);
  }

  async function start() {
    // Native permission gate: if Screen Recording isn't granted, this shows a
    // system alert with a direct jump to the Settings pane. "try" proceeds
    // anyway so macOS registers the app in the Screen Recording list.
    const perm = await call('ensureScreenPermission');
    if (perm.choice === 'settings' || perm.choice === 'cancel') return;
    await call('setScreenSyncEnabled', true);
    await call('startScreenSync', { ...opts(), segments: segs });
  }
</script>

<h1>Screen Sync</h1>
<p class="hint" style="margin: 4px 0 18px">
  {#if window.rgb.platform === 'darwin'}
    Mirrors your monitor's edge colors onto the strip via the native ScreenCaptureKit helper —
    real-time (~1 frame of latency), no per-frame subprocess.
  {:else}
    Mirrors your monitor's edge colors onto the strip via Chromium's screen capture
    (desktopCapturer) — a frame or two more latency than the native macOS path, same
    edge-sampling and calibration.
  {/if}
</p>

<div class="card">
  <div class="row spread">
    <Toggle
      label="Enable screen sync"
      checked={sync.enabled}
      on:change={(e) => call('setScreenSyncEnabled', e.detail)}
    />
    <span class="hint mono">
      {sync.running ? `running · frame gap ${sync.lastCycleMs ?? '–'}ms` : 'stopped'}
    </span>
  </div>

  <div class="row" style="margin-top: 12px">
    <label>Display
      <select
        value={String(sync.displayIndex ?? '')}
        on:change={(e) => { call('setScreenSyncDisplay', e.target.value ? Number(e.target.value) : null); liveUpdate(); }}
      >
        <option value="">Main display</option>
        {#each displays as d}
          <option value={String(d.index)}>{d.name}{d.main ? ' (main)' : ''} — {d.pointsWidth}×{d.pointsHeight}</option>
        {/each}
      </select>
    </label>
  </div>

  <div class="row" style="margin-top: 12px">
    {#if sync.running}
      <button on:click={() => call('stopScreenSync')}>Stop</button>
    {:else}
      <button class="primary" disabled={!sync.enabled} on:click={start}>Start screen sync</button>
    {/if}
  </div>

  {#if sync.lastError}
    <p class="hint" style="color: var(--orange); margin-top: 10px">{sync.lastError}</p>
    {#if window.rgb.platform === 'darwin'}
      <div class="row" style="margin-top: 8px">
        <button on:click={() => call('openScreenRecordingSettings')}>Open Screen Recording settings…</button>
      </div>
    {/if}
  {/if}
</div>

<div class="card">
  <h3>Tuning</h3>
  <div class="row">
    <Slider label="FPS" min={5} max={60} bind:value={syncFps} on:input={liveUpdate} />
  </div>
  <div class="row">
    <Slider label="Smoothing" min={0} max={95} bind:value={smoothing} on:input={liveUpdate} />
  </div>
  <div class="row">
    <Slider label="Saturation" min={50} max={250} bind:value={saturation} on:input={liveUpdate} />
  </div>
  <div class="row spread" style="margin-top: 12px">
    <Toggle
      label="Fade out on display sleep"
      checked={fadeOnSleep}
      on:change={(e) => { fadeOnSleep = e.detail; liveUpdate(); }}
    />
  </div>
  <div class="row spread">
    <Toggle
      label="Fade in on display wake"
      checked={fadeOnWake}
      on:change={(e) => { fadeOnWake = e.detail; liveUpdate(); }}
    />
  </div>
</div>

{#if segs}
  <div class="card">
    <h3>Perimeter mapping</h3>
    <p class="hint" style="margin-bottom: 10px">
      Which logical LEDs belong to each monitor edge (from your walk test). Flip "reverse" on any
      segment that visibly runs backwards.
    </p>
    {#each ['left', 'top', 'right'] as edge}
      <div class="row">
        <strong class="edge-label">{edge}</strong>
        <label>from <input type="number" min="1" max="253" bind:value={segs[edge].from} /></label>
        <label>to <input type="number" min="1" max="253" bind:value={segs[edge].to} /></label>
        <label><input type="checkbox" bind:checked={segs[edge].reverse} /> reverse</label>
      </div>
    {/each}
    <div class="row" style="margin-top: 12px">
      <button on:click={() => { call('setScreenSyncSegments', segs); liveUpdate(); }}>Save mapping</button>
    </div>
  </div>
{/if}

<style>
  .edge-label { width: 44px; text-transform: capitalize; font-size: 12.5px; }
</style>
