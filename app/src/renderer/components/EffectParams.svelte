<script>
  /**
   * Schema-driven controls for one effect's custom attributes (color, percent,
   * palette, number — the same schema GET /api/effects always exposed).
   * Emits `change` with the wire-form params, debounced by the parent.
   */
  import { createEventDispatcher } from 'svelte';
  import Slider from './Slider.svelte';

  export let fx;          // effect definition { id, name, params: [...] }
  export let ui = {};     // UI-form values (hex strings / percents)

  const dispatch = createEventDispatcher();
  const changed = () => dispatch('change', ui);
</script>

{#if fx.params && fx.params.length}
  <div class="params">
    <h3>{fx.name} attributes</h3>
    {#each fx.params as p}
      <div class="row">
        {#if p.type === 'color'}
          <label>{p.label}
            <input type="color" bind:value={ui[p.key]} on:input={changed} />
          </label>
        {:else if p.type === 'percent'}
          <Slider label={p.label} min={0} max={100} bind:value={ui[p.key]} suffix="%" on:input={changed} />
        {:else if p.type === 'number'}
          <Slider label={p.label} min={p.min ?? 1} max={p.max ?? 100} step={p.step ?? 1} bind:value={ui[p.key]} on:input={changed} />
        {:else if p.type === 'palette'}
          <span class="plabel">{p.label}</span>
          <div class="swatches">
            {#each ui[p.key] || [] as _, i}
              <input type="color" bind:value={ui[p.key][i]} on:input={changed} />
            {/each}
          </div>
        {/if}
      </div>
    {/each}
  </div>
{/if}

<style>
  .params {
    margin-top: 12px; padding: 13px 14px;
    background: var(--panel); border: 1px solid var(--stroke-soft);
    border-radius: 10px;
  }
  .plabel { font-size: 12.5px; color: var(--text-dim); width: 86px; }
  .swatches { display: flex; gap: 6px; }
</style>
