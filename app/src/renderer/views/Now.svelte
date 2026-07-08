<script>
  /**
   * Home — a status-first dashboard. The hero shows what's actually running on
   * the strip right now; below it, one-tap shortcuts to the trending modes so
   * you can switch fast. Fine-tuning each mode lives in its own menu item
   * (Effects / Screen Sync / Audio / Scenes) — the "Customize" links jump there.
   */
  import { state, effects, view } from '../lib/stores.js';
  import { call, debounced } from '../lib/api.js';
  import { startAudio, audioRunning } from '../lib/audio-controller.js';
  import StripPreview from '../components/StripPreview.svelte';
  import Slider from '../components/Slider.svelte';

  // Curated "trending" effects — the ones people reach for. Names/taglines come
  // from the live catalog so this stays in step with the effect engine.
  const TREND_IDS = ['rainbow', 'fire', 'ocean', 'sunset', 'fairy', 'twinkle'];
  const TAGLINES = {
    rainbow: 'Scrolling hue bands',
    fire: 'Flickering embers',
    ocean: 'Rolling teal swells',
    sunset: 'Warm gradient drift',
    fairy: 'Your color train, drifting',
    twinkle: 'Starfield sparkles',
  };
  const SWATCH = {
    rainbow: 'conic-gradient(#ff453a,#ff9f0a,#ffd60a,#30d158,#64d2ff,#bf5af2,#ff453a)',
    fire: 'linear-gradient(120deg,#ff9f0a,#ff453a)',
    ocean: 'linear-gradient(120deg,#0a84ff,#30d1c8)',
    sunset: 'linear-gradient(120deg,#ff9f0a,#ff2d92)',
    fairy: 'linear-gradient(120deg,#bf5af2,#64d2ff)',
    twinkle: 'linear-gradient(120deg,#ffd60a,#64d2ff)',
  };
  $: trend = TREND_IDS
    .map((id) => $effects.find((f) => f.id === id))
    .filter(Boolean)
    .map((f) => ({ ...f, tagline: TAGLINES[f.id] || '', swatch: SWATCH[f.id] }));

  const solids = [
    { hex: '#ffffff', name: 'Bright White' },
    { hex: '#ffd9a0', name: 'Warm White' },
    { hex: '#ff453a', name: 'Red' },
    { hex: '#30d158', name: 'Green' },
    { hex: '#0a84ff', name: 'Blue' },
    { hex: '#bf5af2', name: 'Purple' },
  ];

  let brightness;
  $: brightness = $state.brightness;

  // ── current-mode summary for the hero ──────────────────────────────────
  $: effName = ($effects.find((f) => f.id === $state.effect) || {}).name || $state.effect;
  $: hero = (() => {
    switch ($state.mode) {
      case 'static':
        return { eyebrow: 'Solid color', title: 'Static',
                 detail: `rgb(${$state.color.r}, ${$state.color.g}, ${$state.color.b})` };
      case 'effect':
        return { eyebrow: 'Effect', title: effName, detail: TAGLINES[$state.effect] || 'Animated' };
      case 'screen-sync':
        return { eyebrow: 'Screen Sync', title: 'Mirroring your display', detail: 'Ambient screen glow' };
      case 'audio':
        return { eyebrow: 'Audio', title: 'Sound reactive', detail: 'Dancing to your audio' };
      default:
        return { eyebrow: 'Standby', title: 'Off', detail: 'Lights are off' };
    }
  })();

  // ── launchers — one tap switches the strip; tuning is in each menu ──────
  function setSolid(hex) {
    const v = parseInt(hex.slice(1), 16);
    const rgb = { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 };
    state.update((s) => ({ ...s, mode: 'static', color: rgb }));
    debounced('color', () => call('setColor', rgb.r, rgb.g, rgb.b), 60);
  }

  function launchEffect(id) {
    const saved = ($state.effectParams && $state.effectParams[id]) || {};
    call('startEffect', id, saved, saved.speed ?? 50);
  }

  async function launchSync() {
    const perm = await call('ensureScreenPermission');
    if (perm.choice === 'settings' || perm.choice === 'cancel') { view.set('sync'); return; }
    await call('setScreenSyncEnabled', true);
    await call('startScreenSync', {});
  }

  function launchAudio() { startAudio(); }

  async function applyScene(id) { await call('sceneApply', id); }

  $: isEffect = (id) => $state.mode === 'effect' && $state.effect === id;
  $: isSolid = (hex) => {
    if ($state.mode !== 'static') return false;
    const v = parseInt(hex.slice(1), 16);
    return $state.color.r === ((v >> 16) & 255) && $state.color.g === ((v >> 8) & 255) && $state.color.b === (v & 255);
  };
</script>

<h1>Home</h1>

<!-- ── Now Playing: what's actually on the strip right now ── -->
<div class="hero card" class:off={$state.mode === 'off'}>
  <div class="hero-head">
    <span class="eyebrow">
      <span class="dot" class:on={$state.mode !== 'off'}></span>
      {hero.eyebrow}
    </span>
    {#if $state.mode === 'off'}
      <button class="primary" on:click={() => call('toggle')}>Turn On</button>
    {:else}
      <button on:click={() => call('off')}>Turn Off</button>
    {/if}
  </div>

  <div class="hero-title">{hero.title}</div>
  <div class="hero-detail hint">{hero.detail}</div>

  <div class="hero-strip"><StripPreview state={$state} height={44} /></div>

  <div class="hero-bright">
    <Slider label="Brightness" min={1} max={255} bind:value={brightness}
      on:input={(e) => debounced('brightness', () => call('setBrightness', e.detail), 100)} />
  </div>
</div>

<!-- ── Solid colors ── -->
<div class="section-head">
  <h3>Solid colors</h3>
</div>
<div class="grid solids">
  {#each solids as s}
    <button class="chip" class:active={isSolid(s.hex)} on:click={() => setSolid(s.hex)}>
      <span class="chip-swatch" style="background:{s.hex}"></span>
      <span class="chip-name">{s.name}</span>
    </button>
  {/each}
</div>

<!-- ── Trending effects ── -->
<div class="section-head">
  <h3>Trending effects</h3>
  <button class="link" on:click={() => view.set('effects')}>All effects →</button>
</div>
<div class="grid trend">
  {#each trend as fx (fx.id)}
    <button class="tile" class:active={isEffect(fx.id)} on:click={() => launchEffect(fx.id)}>
      <span class="tile-swatch" style="background:{fx.swatch}"></span>
      <span class="tile-text">
        <span class="tile-name">{fx.name}</span>
        <span class="tile-tag hint">{fx.tagline}</span>
      </span>
    </button>
  {/each}
</div>

<!-- ── Sources / scenes ── -->
<div class="section-head">
  <h3>Sync & scenes</h3>
</div>
<div class="grid trend">
  <button class="tile" class:active={$state.mode === 'screen-sync'} on:click={launchSync}>
    <span class="tile-swatch" style="background:linear-gradient(120deg,#0a84ff,#bf5af2)">▤</span>
    <span class="tile-text">
      <span class="tile-name">Screen Sync</span>
      <span class="tile-tag hint">Mirror your display · <button class="inline-link" on:click|stopPropagation={() => view.set('sync')}>tune</button></span>
    </span>
  </button>

  <button class="tile" class:active={$state.mode === 'audio' || $audioRunning} on:click={launchAudio}>
    <span class="tile-swatch" style="background:linear-gradient(120deg,#30d158,#64d2ff)">♫</span>
    <span class="tile-text">
      <span class="tile-name">Audio Reactive</span>
      <span class="tile-tag hint">React to sound · <button class="inline-link" on:click|stopPropagation={() => view.set('audio')}>tune</button></span>
    </span>
  </button>

  {#each $state.scenes.slice(0, 4) as sc}
    <button class="tile" on:click={() => applyScene(sc.id)}>
      <span class="tile-swatch" style="background:linear-gradient(120deg,#ff9f0a,#ff2d92)">☰</span>
      <span class="tile-text">
        <span class="tile-name">{sc.name}</span>
        <span class="tile-tag hint">Saved scene</span>
      </span>
    </button>
  {/each}
</div>

<style>
  /* ── hero ── */
  .hero { padding: 18px 18px 16px; margin-bottom: 22px; }
  .hero.off { opacity: 0.82; }
  .hero-head { display: flex; align-items: center; justify-content: space-between; }
  .eyebrow {
    display: inline-flex; align-items: center; gap: 7px;
    font-size: 11px; font-weight: 600; text-transform: uppercase;
    letter-spacing: 0.06em; color: var(--text-dim);
  }
  .hero-title { font-size: 26px; font-weight: 700; letter-spacing: -0.02em; margin-top: 12px; }
  .hero-detail { margin-top: 2px; }
  .hero-strip { margin: 16px 0 14px; }
  .hero-bright { padding-top: 2px; }

  /* ── sections ── */
  .section-head {
    display: flex; align-items: baseline; justify-content: space-between;
    margin: 0 2px 10px;
  }
  .section-head h3 { margin: 0; }
  .link {
    background: none; border: none; padding: 0;
    color: var(--accent); font-size: 12px; font-weight: 500;
  }
  .link:hover { background: none; text-decoration: underline; }

  .grid { display: grid; gap: 10px; margin-bottom: 22px; }
  .solids { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
  .trend { grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); }

  /* solid chips */
  .chip {
    display: flex; align-items: center; gap: 10px;
    padding: 10px 12px; border-radius: 11px; text-align: left;
    background: var(--panel); border: 1px solid var(--stroke-soft);
  }
  .chip-swatch {
    width: 22px; height: 22px; border-radius: 50%; flex-shrink: 0;
    border: 1px solid var(--stroke);
  }
  .chip-name { font-size: 12.5px; font-weight: 500; }

  /* effect / source tiles */
  .tile {
    display: flex; align-items: center; gap: 12px;
    padding: 12px; border-radius: 12px; text-align: left;
    background: var(--panel); border: 1px solid var(--stroke-soft);
  }
  .tile:hover { transform: translateY(-1px); border-color: var(--stroke); }
  .tile-swatch {
    width: 40px; height: 40px; border-radius: 10px; flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
    font-size: 17px; color: rgba(255, 255, 255, 0.92);
    border: 1px solid var(--stroke);
  }
  .tile-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .tile-name { font-size: 13px; font-weight: 600; }
  .tile-tag { font-size: 10.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .chip.active, .tile.active {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent), 0 6px 22px -8px rgba(110, 123, 255, 0.55);
  }

  .inline-link {
    background: none; border: none; padding: 0;
    color: var(--text-dim); font-size: 10.5px; text-decoration: underline;
  }
  .inline-link:hover { background: none; color: var(--text); }
</style>
