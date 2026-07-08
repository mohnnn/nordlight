<script>
  import { onMount, onDestroy } from 'svelte';
  import { get } from 'svelte/store';
  import { initStores, state, settings, view } from './lib/stores.js';
  import { onAudioToggle } from './lib/api.js';
  import { configureAudio, toggleAudio, stopIfSuperseded } from './lib/audio-controller.js';

  import AmbientStrip from './components/AmbientStrip.svelte';
  import Now from './views/Now.svelte';
  import Effects from './views/Effects.svelte';
  import ScreenSync from './views/ScreenSync.svelte';
  import Audio from './views/Audio.svelte';
  import Scenes from './views/Scenes.svelte';
  import Schedules from './views/Schedules.svelte';
  import HomeKit from './views/HomeKit.svelte';
  import Setup from './views/Setup.svelte';
  import Tray from './views/Tray.svelte';

  const isTray = window.location.hash === '#/tray';

  const views = [
    { id: 'now', label: 'Home', icon: '●', component: Now },
    { id: 'effects', label: 'Effects', icon: '✦', component: Effects },
    { id: 'sync', label: 'Screen Sync', icon: '▤', component: ScreenSync },
    { id: 'audio', label: 'Audio', icon: '♫', component: Audio },
    { id: 'scenes', label: 'Scenes', icon: '☰', component: Scenes },
    { id: 'schedules', label: 'Schedules', icon: '◷', component: Schedules },
    { id: 'homekit', label: 'HomeKit', icon: '⌂', component: HomeKit },
    { id: 'setup', label: 'Setup', icon: '⚙', component: Setup },
  ];
  let ready = false;
  let unsubAudioToggle = null;
  onMount(async () => {
    await initStores();

    // Seed the app-lifetime audio engine from persisted settings so the global
    // hotkey can start audio even if the Audio tab was never opened this session.
    const a = get(settings).audio || {};
    configureAudio({
      source: a.source || 'mic',
      mode: a.mode || 'spectrum',
      sensitivity: a.sensitivity ?? 1,
      smoothing: a.smoothing ?? 0.6,
      baseColor: a.baseColor || { r: 0, g: 120, b: 255 },
    });
    // Global hotkey → toggle audio from any view (main also shows the window).
    unsubAudioToggle = onAudioToggle(() => { view.set('audio'); toggleAudio(); });

    ready = true;
  });
  onDestroy(() => { if (unsubAudioToggle) unsubAudioToggle(); });

  // If a scene/effect/screen-sync/off takes over on the device, stop the mic engine.
  $: if (ready) stopIfSuperseded($state.mode);

  $: activeView = views.find((v) => v.id === $view) || views[0];
</script>

{#if !ready}
  <div class="loading">Connecting…</div>
{:else if isTray}
  <Tray />
{:else}
  <div class="frame">
    <AmbientStrip state={$state} />
    <div class="shell">
      <aside class="sidebar">
        <div class="brand">
          <span class="brand-ring"></span>
          Nor Light
        </div>
        <nav>
          {#each views as v}
            <button class="nav-item" class:selected={$view === v.id} on:click={() => view.set(v.id)}>
              <span class="nav-icon">{v.icon}</span>{v.label}
            </button>
          {/each}
        </nav>
        <div class="conn">
          <span class="dot" class:on={$state.connected}></span>
          <span class="hint">
            {$state.connected ? `${$state.ledCount} LEDs${$state.reversed ? ' · reversed' : ''}` : 'not connected'}
          </span>
        </div>
      </aside>
      <main class="content">
        <svelte:component this={activeView.component} />
      </main>
    </div>
  </div>
{/if}

<style>
  .loading {
    height: 100%; display: flex; align-items: center; justify-content: center;
    color: var(--text-dim);
  }
  .frame { display: flex; flex-direction: column; height: 100%; position: relative; }
  /* content floats above the ambient wall-wash background layer */
  .shell { display: flex; flex: 1; min-height: 0; position: relative; z-index: 1; }

  .sidebar {
    width: 190px; flex-shrink: 0;
    display: flex; flex-direction: column;
    padding: 14px 10px;
    border-right: 1px solid var(--stroke-soft);
  }
  .brand {
    display: flex; align-items: center; gap: 8px;
    font-size: 14px; font-weight: 700; letter-spacing: -0.01em;
    padding: 0 8px 14px;
  }
  .brand-ring {
    width: 14px; height: 14px; border-radius: 50%;
    border: 3.5px solid transparent;
    background:
      linear-gradient(var(--panel), var(--panel)) padding-box,
      conic-gradient(#ff453a, #ff9f0a, #30d158, #64d2ff, #bf5af2, #ff453a) border-box;
  }
  nav { display: flex; flex-direction: column; gap: 2px; }
  .nav-item {
    display: flex; align-items: center; gap: 9px;
    background: none; border: none; text-align: left;
    padding: 7px 10px; border-radius: 8px;
    color: var(--text); font-size: 13px;
  }
  .nav-item:hover { background: var(--panel); }
  .nav-item.selected { background: var(--sidebar-active); font-weight: 600; }
  .nav-icon { width: 16px; text-align: center; color: var(--text-dim); font-size: 12px; }
  .nav-item.selected .nav-icon { color: var(--accent); }

  .conn {
    margin-top: auto; display: flex; align-items: center; gap: 8px;
    padding: 8px 10px;
  }

  .content {
    flex: 1; overflow-y: auto;
    padding: 24px 26px 30px;
  }
</style>
