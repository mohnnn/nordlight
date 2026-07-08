<script>
  /**
   * Records a keyboard shortcut and emits an Electron accelerator string
   * (e.g. "CommandOrControl+Shift+L"). Click to arm, press keys, Esc clears.
   */
  import { createEventDispatcher } from 'svelte';
  export let value = null; // accelerator string or null
  export let label = '';

  const dispatch = createEventDispatcher();
  let recording = false;

  function onKeydown(e) {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') { value = null; recording = false; dispatch('change', null); return; }
    // ignore bare modifier presses — wait for a real key
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
    const parts = [];
    if (e.metaKey || e.ctrlKey) parts.push('CommandOrControl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    let key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
    const keyMap = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', ' ': 'Space' };
    key = keyMap[e.key] || key;
    parts.push(key);
    // global shortcuts need at least one modifier to avoid swallowing typing
    if (parts.length < 2) return;
    value = parts.join('+');
    recording = false;
    dispatch('change', value);
  }
</script>

<svelte:window on:keydown={onKeydown} />

<div class="hotkey-row">
  <span class="hk-label">{label}</span>
  <button class:recording on:click={() => (recording = !recording)}>
    {recording ? 'Press keys… (Esc clears)' : value || 'Not set'}
  </button>
  {#if value && !recording}
    <button class="clear" title="Clear" on:click={() => { value = null; dispatch('change', null); }}>✕</button>
  {/if}
</div>

<style>
  .hotkey-row { display: flex; align-items: center; gap: 8px; }
  .hk-label { width: 140px; font-size: 12.5px; color: var(--text-dim); }
  button { min-width: 170px; font-variant-numeric: tabular-nums; }
  button.recording { border-color: var(--accent); color: var(--accent); }
  .clear { min-width: unset; padding: 6px 9px; color: var(--text-dim); }
</style>
