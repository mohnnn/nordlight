<script>
  /** Labeled slider with live value readout. Emits `input` with the numeric value. */
  import { createEventDispatcher } from 'svelte';
  export let label = '';
  export let min = 0;
  export let max = 100;
  export let step = 1;
  export let value = 0;
  export let suffix = '';
  const dispatch = createEventDispatcher();
</script>

<div class="slider-row">
  {#if label}<span class="slider-label">{label}</span>{/if}
  <input
    type="range" {min} {max} {step}
    value={value}
    on:input={(e) => { value = Number(e.target.value); dispatch('input', value); }}
  />
  <span class="slider-value mono">{value}{suffix}</span>
</div>

<style>
  .slider-row { display: flex; align-items: center; gap: 10px; flex: 1; min-width: 220px; }
  .slider-label { font-size: 12.5px; color: var(--text-dim); width: 86px; flex-shrink: 0; }
  input[type="range"] {
    flex: 1; accent-color: var(--accent); height: 4px; cursor: pointer; min-width: 90px;
  }
  .slider-value { font-size: 12px; color: var(--text-dim); min-width: 38px; text-align: right; }
</style>
