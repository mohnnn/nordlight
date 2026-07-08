<script>
  import { state, settings, refreshSettings } from '../lib/stores.js';
  import { call } from '../lib/api.js';
  import Toggle from '../components/Toggle.svelte';
  import HotkeyInput from '../components/HotkeyInput.svelte';
  import Slider from '../components/Slider.svelte';

  let fps;
  $: fps = $state.fps;

  // ── calibration ──
  let walkTotal = 60;
  let confirmCount = 60;
  let confirmReversed = false;
  let autoResult = '';
  let hydrated = false;
  $: if (!hydrated && $state.ledCount) {
    hydrated = true;
    walkTotal = $state.ledCount;
    confirmCount = $state.ledCount;
    confirmReversed = $state.reversed;
  }
  $: walk = $state.walk || { running: false };

  async function autoDetect() {
    autoResult = 'asking device…';
    const { count } = await call('autoDetect');
    autoResult = count ? `device reports ${count} LEDs (advisory — verify with walk test)` : 'no response (timed out)';
    if (count) confirmCount = count;
  }

  // ── hotkeys ──
  const hotkeyDefs = [
    { key: 'toggleOnOff', label: 'Toggle on / off' },
    { key: 'nextScene', label: 'Next scene' },
    { key: 'prevScene', label: 'Previous scene' },
    { key: 'toggleScreenSync', label: 'Toggle screen sync' },
    { key: 'toggleAudio', label: 'Toggle audio mode' },
  ];
  async function setHotkey(key, accelerator) {
    await call('setHotkeys', { [key]: accelerator });
    await refreshSettings();
  }

  async function setStartup(patch) { await call('setStartup', patch); await refreshSettings(); }
  async function setUi(patch) { await call('setUi', patch); await refreshSettings(); }
  async function setHttpApi(patch) { await call('setHttpApi', patch); await refreshSettings(); }
</script>

<h1>Setup</h1>
<p class="hint" style="margin: 4px 0 18px">Calibration, shortcuts, and app behavior.</p>

<div class="card">
  <h3>Startup</h3>
  <div class="row" style="margin-bottom: 10px">
    <Toggle label="Launch at login"
      checked={$settings.startup?.openAtLogin}
      on:change={(e) => setStartup({ openAtLogin: e.detail })} />
  </div>
  <div class="row">
    <Toggle label="Start hidden (menu bar only)"
      checked={$settings.startup?.openHidden}
      on:change={(e) => setStartup({ openHidden: e.detail })} />
  </div>
</div>

<div class="card">
  <h3>Global shortcuts</h3>
  {#each hotkeyDefs as h}
    <div class="row" style="margin-bottom: 8px">
      <HotkeyInput label={h.label} value={$settings.hotkeys?.[h.key]}
        on:change={(e) => setHotkey(h.key, e.detail)} />
    </div>
  {/each}
</div>

<div class="card">
  <h3>LED calibration</h3>
  <p class="hint" style="margin-bottom: 10px">
    Run once after installing the strip. The walk test lights one LED at a time in wire order —
    watch the strip to find the true count and which end LED 1 is on.
  </p>
  <div class="row" style="margin-bottom: 10px">
    <button on:click={autoDetect}>Auto-detect count</button>
    <span class="hint">{autoResult}</span>
  </div>
  <div class="row" style="margin-bottom: 10px">
    <label>Walk total <input type="number" min="1" max="253" bind:value={walkTotal} /></label>
    {#if walk.running}
      <button on:click={() => call('walkStop')}>Stop walk</button>
      <button on:click={() => call('walkPrev')}>◀ Prev</button>
      <span class="mono walk-pos">LED {walk.index} / {walk.total}</span>
      <button on:click={() => call('walkNext')}>Next ▶</button>
    {:else}
      <button on:click={() => call('walkStart', walkTotal)}>Start walk test</button>
    {/if}
  </div>
  <div class="row">
    <label>True count <input type="number" min="1" max="253" bind:value={confirmCount} /></label>
    <label><input type="checkbox" bind:checked={confirmReversed} /> LED 1 is at the far end (reversed)</label>
    <button class="primary" on:click={() => call('confirmCalibration', confirmCount, confirmReversed)}>Save calibration</button>
  </div>
  {#if $state.calibrated}
    <p class="hint" style="margin-top: 8px; color: var(--green)">
      Calibrated: {$state.ledCount} LEDs{$state.reversed ? ', reversed' : ''}
    </p>
  {/if}
</div>

<div class="card">
  <h3>Performance</h3>
  <p class="hint" style="margin-bottom: 10px">
    How many frames per second software effects stream to the strip. The controller can crash if
    streamed too fast — raise this while an effect runs and watch "actual": once it stops climbing,
    that's the hardware's real ceiling.
  </p>
  <div class="row">
    <Slider label="Streaming FPS" min={1} max={60} bind:value={fps}
      on:input={(e) => call('setFps', e.detail)} />
    <span class="hint mono">actual: {$state.actualFps}/s</span>
  </div>
</div>

<div class="card">
  <h3>Local REST API</h3>
  <p class="hint" style="margin-bottom: 10px">
    Same JSON API as the headless daemon — for phone shortcuts, Tailscale, or scripts, while the app runs.
  </p>
  <div class="row">
    <Toggle label="Enable"
      checked={$settings.httpApi?.enabled}
      on:change={(e) => setHttpApi({ enabled: e.detail })} />
    <label>port <input type="number" min="1024" max="65535"
      value={$settings.httpApi?.port ?? 8766}
      on:change={(e) => setHttpApi({ port: Number(e.target.value) })} /></label>
    <span class="hint mono">{$settings.httpApi?.enabled ? `http://${$settings.httpApi?.host}:${$settings.httpApi?.port}` : ''}</span>
  </div>
</div>

<div class="card">
  <h3>Appearance</h3>
  <div class="row">
    <label>Theme
      <select value={$settings.ui?.theme || 'system'} on:change={(e) => setUi({ theme: e.target.value })}>
        <option value="system">System</option>
        <option value="dark">Dark</option>
        <option value="light">Light</option>
      </select>
    </label>
  </div>
</div>

<style>
  .walk-pos { min-width: 96px; text-align: center; }
</style>
