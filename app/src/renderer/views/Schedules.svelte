<script>
  import { onMount } from 'svelte';
  import { state, settings, refreshSettings } from '../lib/stores.js';
  import { call } from '../lib/api.js';
  import Toggle from '../components/Toggle.svelte';

  let rules = [];
  let showForm = false;

  // new-rule form model
  let form = defaultForm();
  function defaultForm() {
    return {
      type: 'clock', at: '20:00', offsetMin: 0, days: [],
      action: { kind: 'scene', sceneId: '', durationMin: 15, targetBrightness: 255 },
    };
  }

  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  async function refresh() { rules = await call('schedulesList'); }
  onMount(refresh);

  async function addRule() {
    if (form.action.kind === 'scene' && !form.action.sceneId && $state.scenes.length) {
      form.action.sceneId = $state.scenes[0].id;
    }
    await call('scheduleAdd', form);
    form = defaultForm();
    showForm = false;
    await refresh();
  }

  function describeRule(r) {
    const when =
      r.type === 'clock' ? `at ${r.at}` :
      r.type === 'sunrise' ? `at sunrise${r.offsetMin ? ` ${r.offsetMin > 0 ? '+' : ''}${r.offsetMin}m` : ''}` :
      `at sunset${r.offsetMin ? ` ${r.offsetMin > 0 ? '+' : ''}${r.offsetMin}m` : ''}`;
    const days = r.days && r.days.length ? r.days.map((d) => dayNames[d]).join(' ') : 'every day';
    const what =
      r.action?.kind === 'scene' ? `scene "${$state.scenes.find((s) => s.id === r.action.sceneId)?.name || '?'}"` :
      r.action?.kind === 'wakeLight' ? `wake light (${r.action.durationMin}m ramp)` :
      r.action?.kind;
    return `${what} · ${when} · ${days}`;
  }

  // location for sunrise/sunset
  let lat = '', lon = '';
  let locHydrated = false;
  $: if (!locHydrated && $settings.location) {
    locHydrated = true;
    lat = $settings.location.lat ?? '';
    lon = $settings.location.lon ?? '';
  }
  async function saveLocation() {
    await call('setLocation', lat === '' ? null : Number(lat), lon === '' ? null : Number(lon));
    await refreshSettings();
  }

  // power automation
  async function setPower(patch) {
    await call('setPower', patch);
    await refreshSettings();
  }
</script>

<h1>Schedules</h1>
<p class="hint" style="margin: 4px 0 18px">
  Time and sunrise/sunset rules, a gradual wake-light, and sleep/wake automation.
</p>

<div class="card">
  <div class="row spread">
    <h3 style="margin: 0">Rules</h3>
    <button on:click={() => (showForm = !showForm)}>{showForm ? 'Cancel' : '+ Add rule'}</button>
  </div>

  {#if showForm}
    <div class="form">
      <div class="row">
        <label>When
          <select bind:value={form.type}>
            <option value="clock">Time of day</option>
            <option value="sunrise">Sunrise</option>
            <option value="sunset">Sunset</option>
          </select>
        </label>
        {#if form.type === 'clock'}
          <input type="time" bind:value={form.at} />
        {:else}
          <label>offset <input type="number" min="-120" max="120" bind:value={form.offsetMin} /> min</label>
        {/if}
      </div>
      <div class="row">
        <span class="hint">Days:</span>
        {#each dayNames as d, i}
          <label class="day">
            <input type="checkbox"
              checked={form.days.includes(i)}
              on:change={(e) => {
                form.days = e.target.checked ? [...form.days, i] : form.days.filter((x) => x !== i);
              }} />{d}
          </label>
        {/each}
        <span class="hint">(none = every day)</span>
      </div>
      <div class="row">
        <label>Do
          <select bind:value={form.action.kind}>
            <option value="scene">Apply scene</option>
            <option value="on">Turn on</option>
            <option value="off">Turn off</option>
            <option value="wakeLight">Wake light (sunrise ramp)</option>
          </select>
        </label>
        {#if form.action.kind === 'scene'}
          <select bind:value={form.action.sceneId}>
            {#each $state.scenes as s}<option value={s.id}>{s.name}</option>{/each}
          </select>
          {#if !$state.scenes.length}<span class="hint">save a scene first</span>{/if}
        {:else if form.action.kind === 'wakeLight'}
          <label>ramp <input type="number" min="1" max="60" bind:value={form.action.durationMin} /> min</label>
        {/if}
      </div>
      <div class="row">
        <button class="primary" on:click={addRule}>Add rule</button>
      </div>
    </div>
  {/if}

  {#if rules.length === 0 && !showForm}
    <p class="hint" style="margin-top: 8px">No rules yet.</p>
  {/if}
  {#each rules as r (r.id)}
    <div class="rule row spread">
      <div class="row">
        <Toggle checked={r.enabled} on:change={async (e) => { await call('scheduleUpdate', r.id, { enabled: e.detail }); refresh(); }} />
        <span>{describeRule(r)}</span>
      </div>
      <button class="danger" on:click={async () => { await call('scheduleRemove', r.id); refresh(); }}>Delete</button>
    </div>
  {/each}

  {#if rules.some((r) => r.type !== 'clock') || showForm}
    <div class="row" style="margin-top: 14px">
      <span class="hint">Sunrise/sunset needs your location:</span>
      <label>lat <input type="number" step="0.01" bind:value={lat} style="width: 84px" /></label>
      <label>lon <input type="number" step="0.01" bind:value={lon} style="width: 84px" /></label>
      <button on:click={saveLocation}>Save</button>
    </div>
  {/if}
</div>

<div class="card">
  <h3>Power automation</h3>
  <div class="row" style="margin-bottom: 10px">
    <Toggle label="Turn off when the Mac sleeps or locks"
      checked={$settings.power?.offOnSleep}
      on:change={(e) => setPower({ offOnSleep: e.detail })} />
  </div>
  <div class="row" style="margin-bottom: 10px">
    <Toggle label="Restore on wake/unlock"
      checked={$settings.power?.restoreOnWake}
      on:change={(e) => setPower({ restoreOnWake: e.detail })} />
  </div>
  <div class="row">
    <label>Turn off after
      <input type="number" min="0" max="480"
        value={$settings.power?.idleOffMinutes ?? 0}
        on:change={(e) => setPower({ idleOffMinutes: Number(e.target.value) })} />
      minutes idle
    </label>
    <span class="hint">(0 = never; restores automatically when you're back)</span>
  </div>
</div>

<style>
  .form {
    margin-top: 12px; padding: 13px;
    background: var(--panel); border: 1px solid var(--stroke-soft); border-radius: 10px;
    display: flex; flex-direction: column; gap: 10px;
  }
  .rule { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--stroke-soft); }
  .day { font-size: 12px; gap: 3px; }
</style>
