<script>
  import { onMount } from 'svelte';
  import { state } from '../lib/stores.js';
  import { call } from '../lib/api.js';

  let scenes = [];
  let newName = '';
  let renamingId = null;
  let renameText = '';

  async function refresh() { scenes = await call('scenesList'); }
  onMount(refresh);
  // keep in sync when scenes change elsewhere (tray, hotkeys)
  $: if ($state.scenes) refresh();

  async function saveCurrent() {
    await call('sceneSave', newName || 'Scene');
    newName = '';
    await refresh();
  }

  async function move(i, dir) {
    const ids = scenes.map((s) => s.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await call('sceneReorder', ids);
    await refresh();
  }

  function describe(snap) {
    if (!snap) return '';
    switch (snap.mode) {
      case 'static': return `Solid rgb(${snap.color.r},${snap.color.g},${snap.color.b}) · ${snap.brightness}`;
      case 'effect': return `Effect · ${snap.effect}`;
      case 'screen-sync': return 'Screen sync';
      case 'audio': return 'Audio reactive';
      case 'off': return 'Off';
      default: return snap.mode;
    }
  }
</script>

<h1>Scenes</h1>
<p class="hint" style="margin: 4px 0 18px">
  A scene snapshots everything — mode, color, effect + attributes, brightness, screen-sync setup —
  and recalls it in one click from here, the menu bar, or a hotkey.
</p>

<div class="card">
  <div class="row">
    <input type="text" class="grow" placeholder="Scene name (e.g. Movie night)"
      bind:value={newName} on:keydown={(e) => e.key === 'Enter' && saveCurrent()} />
    <button class="primary" on:click={saveCurrent}>Save current as scene</button>
  </div>
</div>

{#if scenes.length === 0}
  <p class="hint">No scenes yet — set up a look you like, then save it above.</p>
{:else}
  {#each scenes as s, i (s.id)}
    <div class="card scene-row">
      <div class="scene-info">
        {#if renamingId === s.id}
          <input type="text" bind:value={renameText}
            on:keydown={async (e) => {
              if (e.key === 'Enter') { await call('sceneRename', s.id, renameText); renamingId = null; refresh(); }
              if (e.key === 'Escape') renamingId = null;
            }} />
        {:else}
          <h2>{s.name}</h2>
        {/if}
        <span class="hint">{describe(s.snapshot)}</span>
      </div>
      <div class="row scene-actions">
        <button class="primary" on:click={() => call('sceneApply', s.id)}>Apply</button>
        <button title="Overwrite with current state" on:click={async () => { await call('sceneUpdate', s.id); refresh(); }}>Update</button>
        <button on:click={() => { renamingId = s.id; renameText = s.name; }}>Rename</button>
        <button disabled={i === 0} on:click={() => move(i, -1)}>↑</button>
        <button disabled={i === scenes.length - 1} on:click={() => move(i, 1)}>↓</button>
        <button class="danger" on:click={async () => { await call('sceneRemove', s.id); refresh(); }}>Delete</button>
      </div>
    </div>
  {/each}
{/if}

<style>
  .scene-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .scene-info { display: flex; flex-direction: column; gap: 3px; min-width: 180px; }
  .scene-actions { flex-wrap: nowrap; }
</style>
