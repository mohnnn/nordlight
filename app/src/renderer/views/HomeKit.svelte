<script>
  import { state, effects } from '../lib/stores.js';
  import { call } from '../lib/api.js';
  import Toggle from '../components/Toggle.svelte';

  import QRCode from 'qrcode';
  let pincode = '';
  let qrData = '';
  let hkLoading = false;
  $: if ($state.homekit?.running && !pincode && !hkLoading) loadHomekit();
  $: if (!$state.homekit?.running && pincode) { pincode = ''; qrData = ''; }
  async function loadHomekit() {
    hkLoading = true;
    try {
      // brief retry — the setup URI exists only once the accessory is published
      for (let i = 0; i < 5; i++) {
        const s = await call('homekitStatus');
        pincode = s.pincode || '';
        if (s.setupUri) {
          qrData = await QRCode.toDataURL(s.setupUri, { margin: 1, width: 300 });
          break;
        }
        await new Promise((r) => setTimeout(r, 600));
      }
    } catch (_) { /* card falls back to pincode-only */ }
    hkLoading = false;
  }

  // ── advertised modes ──
  // Each checked effect/service gets its own Switch service in HomeKit/Siri, in
  // addition to the Lightbulb (on/off/brightness/color). Only one can be "on" at
  // a time — the strip can only run one thing — so turning one on turns the rest
  // off. Each entry is `{ id, kind: 'effect' | 'screenSync', name? }`; `name`
  // overrides the default Home app label.
  $: modes = $state.homekit?.modes || [];
  let pendingModes = null; // optimistic local copy while a toggle request is in flight
  $: displayModes = pendingModes || modes;
  $: screenSyncMode = displayModes.find((m) => m.kind === 'screenSync');

  function findMode(kind, id) { return displayModes.find((m) => m.kind === kind && m.id === id); }

  async function toggleService(kind, id, checked) {
    const next = checked
      ? [...displayModes, { kind, id }]
      : displayModes.filter((m) => !(m.kind === kind && m.id === id));
    pendingModes = next;
    await call('setHomekitModes', next);
    pendingModes = null;
  }

  async function renameService(kind, id, name) {
    const next = displayModes.map((m) => (m.kind === kind && m.id === id ? { ...m, name: name || undefined } : m));
    pendingModes = next;
    await call('setHomekitModes', next);
    pendingModes = null;
  }
</script>

<h1>Apple HomeKit</h1>
<p class="hint" style="margin: 4px 0 18px">Expose the strip to Siri and the Home app — no Electron
  involved on the wire, this runs the same HAP bridge the headless daemon uses.</p>

<div class="card">
  <h3>Bridge</h3>
  {#if !$state.homekit?.available}
    <p class="hint">No system Node.js runtime found — the HomeKit bridge runs in a
      separate Node process (Electron's own Node can't run it). Install Node from
      nodejs.org or "brew install node", then restart Nor Light.</p>
  {:else}
    <div class="row spread">
      <Toggle label="Enable HomeKit bridge (Siri / Home app)"
        checked={$state.homekit.enabled}
        on:change={(e) => call('setHomekitEnabled', e.detail)} />
      <span class="hint">{$state.homekit.enabled ? ($state.homekit.running ? 'running' : 'starting…') : ''}</span>
    </div>
    {#if $state.homekit.running && pincode}
      <div class="pairing">
        {#if qrData}
          <img class="hk-qr" src={qrData} alt="HomeKit pairing QR code" />
        {/if}
        <div class="hk-info">
          <strong class="pincode mono">{pincode}</strong>
          <p class="hint">
            Scan the code with your iPhone camera or the Home app to pair —
            or add manually: Home app → + → Add Accessory → More options →
            "Nor Light" and enter the code.
          </p>
          <p class="hint">
            Once paired: "Hey Siri, set Nor Light to blue", brightness, on/off,
            plus one switch per mode below.
          </p>
        </div>
      </div>
    {/if}
  {/if}
</div>

{#if $state.homekit?.available}
  <div class="card">
    <h3>Advertise modes</h3>
    <p class="hint" style="margin-bottom: 10px">
      Each item checked here shows up as its own switch in the Home app / Siri
      ("Hey Siri, turn on Fire"). Only one runs at a time, so turning one on
      turns the others off — same as the physical strip. Give any of them a
      custom name to change what Siri calls it.
    </p>
    <div class="mode-grid">
      {#each $effects as fx (fx.id)}
        {@const m = findMode('effect', fx.id)}
        <label class="mode-item">
          <input type="checkbox"
            checked={!!m}
            disabled={!$state.homekit?.enabled}
            on:change={(e) => toggleService('effect', fx.id, e.target.checked)} />
          {#if m}
            <input class="mode-name" type="text" placeholder={fx.name} value={m.name || ''}
              disabled={!$state.homekit?.enabled}
              on:change={(e) => renameService('effect', fx.id, e.target.value)} />
          {:else}
            <span>{fx.name}</span>
          {/if}
        </label>
      {/each}
      <label class="mode-item">
        <input type="checkbox"
          checked={!!screenSyncMode}
          disabled={!$state.homekit?.enabled}
          on:change={(e) => toggleService('screenSync', 'screenSync', e.target.checked)} />
        {#if screenSyncMode}
          <input class="mode-name" type="text" placeholder="Screen Sync" value={screenSyncMode.name || ''}
            disabled={!$state.homekit?.enabled}
            on:change={(e) => renameService('screenSync', 'screenSync', e.target.value)} />
        {:else}
          <span>Screen Sync</span>
        {/if}
      </label>
    </div>
    {#if !$state.screenSync?.enabled}
      <p class="hint" style="margin-top: 8px">Screen Sync is off in the app itself — the switch will show up in
        the Home app but won't do anything until you enable Screen Sync.</p>
    {/if}
    {#if !displayModes.length}
      <p class="hint" style="margin-top: 8px">No modes selected — only the Lightbulb (color/brightness/on-off) is exposed.</p>
    {/if}
  </div>
{/if}

<style>
  .pairing {
    margin-top: 12px; padding: 14px;
    background: var(--panel); border: 1px solid var(--stroke-soft); border-radius: 10px;
    display: flex; gap: 16px; align-items: center;
  }
  .hk-qr {
    width: 136px; height: 136px;
    background: #fff; border-radius: 12px; padding: 8px;
    flex-shrink: 0;
  }
  .hk-info { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
  .hk-info .pincode { font-size: 17px; }
  .pincode {
    color: var(--green); background: rgba(48, 209, 88, 0.12);
    padding: 2px 8px; border-radius: 6px; letter-spacing: 0.04em;
  }
  .mode-grid {
    display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: 6px 12px;
  }
  .mode-item {
    display: flex; align-items: center; gap: 7px;
    font-size: 13px; color: var(--text);
  }
  .mode-name {
    flex: 1; min-width: 0;
    background: var(--panel); border: 1px solid var(--stroke-soft); border-radius: 6px;
    padding: 3px 6px; font-size: 13px; color: var(--text);
  }
</style>
