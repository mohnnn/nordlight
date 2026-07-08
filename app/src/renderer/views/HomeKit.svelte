<script>
  import { state } from '../lib/stores.js';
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
            plus a Rainbow and a Breathing switch.
          </p>
        </div>
      </div>
    {/if}
  {/if}
</div>

{#if $state.homekit?.available}
  <div class="card">
    <h3>Switches</h3>
    <p class="hint">
      Alongside the Lightbulb (color/brightness/on-off), Nor Light always exposes two
      switches — <strong>Rainbow</strong> and <strong>Breathing</strong> — since the Home
      app has no way to trigger an animated effect from a Lightbulb tile itself. Only one
      can run at a time: turning one on turns the other (and the Lightbulb) off, and
      turning the running one off turns the light off too.
    </p>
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
</style>
