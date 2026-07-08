<script>
  /** Compact menu-bar popover — the essentials, one click from anywhere. */
  import { state } from '../lib/stores.js';
  import { call, debounced } from '../lib/api.js';
  import StripPreview from '../components/StripPreview.svelte';
  import Slider from '../components/Slider.svelte';

  const presets = [
    '#ffffff', '#ffd9a0', '#ff453a', '#ff9f0a',
    '#30d158', '#64d2ff', '#0a84ff', '#bf5af2',
  ];

  let brightness;
  $: brightness = $state.brightness;

  function pickHex(hex) {
    const v = parseInt(hex.slice(1), 16);
    const rgb = { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 };
    state.update((s) => ({ ...s, mode: 'static', color: rgb }));
    debounced('color', () => call('setColor', rgb.r, rgb.g, rgb.b), 90);
  }

  $: syncRunning = $state.mode === 'screen-sync';
  async function toggleSync() {
    if (syncRunning) await call('stopScreenSync');
    else { await call('setScreenSyncEnabled', true); await call('startScreenSync', {}); }
  }
</script>

<div class="tray">
  <div class="row spread head">
    <div class="row" style="gap: 7px">
      <span class="dot" class:on={$state.connected}></span>
      <span class="hint">{$state.connected ? `${$state.ledCount} LEDs` : 'not connected'}</span>
    </div>
    <span class="hint mode">
      {#if $state.mode === 'effect'}{$state.effect}
      {:else if $state.mode === 'screen-sync'}screen sync
      {:else if $state.mode === 'audio'}audio
      {:else}{$state.mode}{/if}
    </span>
  </div>

  <StripPreview state={$state} height={18} />

  <div class="swatches">
    {#each presets as hex}
      <button class="swatch" style="background:{hex}" on:click={() => pickHex(hex)} aria-label={hex}></button>
    {/each}
  </div>

  <Slider min={1} max={255} bind:value={brightness}
    on:input={(e) => debounced('brightness', () => call('setBrightness', e.detail), 100)} />

  {#if $state.scenes.length}
    <div class="scenes">
      {#each $state.scenes.slice(0, 4) as s}
        <button class="scene" on:click={() => call('sceneApply', s.id)}>{s.name}</button>
      {/each}
    </div>
  {/if}

  <div class="row actions">
    <button class:active={syncRunning} on:click={toggleSync}>Screen Sync</button>
    {#if $state.mode === 'off'}
      <button class="primary grow" on:click={() => call('toggle')}>Turn On</button>
    {:else}
      <button class="grow" on:click={() => call('off')}>Turn Off</button>
    {/if}
  </div>

  <div class="row spread footer">
    <button class="link" on:click={() => call('openWindow')}>Open RGB Strip…</button>
    <button class="link" on:click={() => call('quitApp')}>Quit</button>
  </div>
</div>

<style>
  .tray {
    height: 100vh; padding: 14px;
    display: flex; flex-direction: column; gap: 12px;
  }
  .head { min-height: 20px; }
  .mode { text-transform: capitalize; }
  .swatches { display: flex; gap: 7px; justify-content: space-between; }
  .swatch {
    width: 28px; height: 28px; border-radius: 50%;
    border: 1px solid var(--stroke); padding: 0;
  }
  .swatch:hover { transform: scale(1.1); }
  .scenes { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
  .scene { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .actions { margin-top: auto; }
  .footer { border-top: 1px solid var(--stroke-soft); padding-top: 10px; }
  .link {
    background: none; border: none; padding: 2px 4px;
    color: var(--text-dim); font-size: 12px;
  }
  .link:hover { color: var(--text); background: none; }
</style>
