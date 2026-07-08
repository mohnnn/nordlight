<script>
  /** macOS-style switch. Emits `change` with the new boolean. */
  import { createEventDispatcher } from 'svelte';
  export let checked = false;
  export let label = '';
  export let disabled = false;
  const dispatch = createEventDispatcher();
  function flip() {
    if (disabled) return;
    checked = !checked;
    dispatch('change', checked);
  }
</script>

<button type="button" class="toggle-wrap" class:disabled on:click={flip} aria-pressed={checked}>
  <span class="track" class:on={checked}><span class="knob"></span></span>
  {#if label}<span class="toggle-label">{label}</span>{/if}
</button>

<style>
  .toggle-wrap {
    display: inline-flex; align-items: center; gap: 8px;
    background: none; border: none; padding: 0; cursor: pointer;
    color: var(--text); font-size: 13px;
  }
  .toggle-wrap.disabled { opacity: 0.4; cursor: default; }
  .track {
    width: 36px; height: 21px; border-radius: 11px;
    background: var(--panel-2); border: 1px solid var(--stroke);
    position: relative; transition: background 0.18s ease; flex-shrink: 0;
  }
  .track.on { background: var(--green); border-color: transparent; }
  .knob {
    position: absolute; top: 1px; left: 1px;
    width: 17px; height: 17px; border-radius: 50%;
    background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,0.3);
    transition: transform 0.18s ease;
  }
  .track.on .knob { transform: translateX(15px); }
</style>
