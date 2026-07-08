<script>
  import { state, effects } from '../lib/stores.js';
  import { call, debounced } from '../lib/api.js';
  import { paramsUiToWire, paramsWireToUi } from '../lib/effect-params.js';
  import EffectTile from '../components/EffectTile.svelte';

  const TAGLINES = {
    rainbow: 'Scrolling hue bands',
    fairy: 'Your color train, drifting',
    comet: 'Bright head, fading tail',
    meteor: 'Three crossing streaks',
    fire: 'Flickering embers',
    twinkle: 'Starfield sparkles',
    chase: 'Theater marquee',
    wave: 'Sine swell',
    breathing: 'Slow inhale / exhale',
    colorFlow: 'Whole-strip palette blend',
    ocean: 'Rolling teal swells',
    sunset: 'Warm gradient drift',
    gradient: 'Two-color sweep',
    police: 'Red / blue strobes',
    storm: 'Lightning over dark water',
  };
  $: gallery = $effects.map((fx) => ({ ...fx, tagline: TAGLINES[fx.id] || '' }));

  // ── selection + per-effect customization (speed lives with each effect) ──
  let selectedFx = null;
  let paramsUi = {};
  let fxSpeed = 50;

  async function startEffect(fx) {
    if (selectedFx && selectedFx.id === fx.id && $state.mode === 'effect' && $state.effect === fx.id) return;
    const saved = ($state.effectParams && $state.effectParams[fx.id]) || {};
    paramsUi = paramsWireToUi(fx, saved);
    fxSpeed = saved.speed ?? 50;
    selectedFx = fx;
    await call('startEffect', fx.id, { ...paramsUiToWire(fx, paramsUi), speed: fxSpeed }, fxSpeed);
  }

  // Follow effects started elsewhere (tray, scene, hotkey) so their card
  // lights up and exposes its controls here.
  $: if ($state.mode === 'effect' && $state.effect && (!selectedFx || selectedFx.id !== $state.effect)) {
    const fx = gallery.find((f) => f.id === $state.effect);
    if (fx) {
      selectedFx = fx;
      const saved = ($state.effectParams && $state.effectParams[fx.id]) || {};
      paramsUi = paramsWireToUi(fx, saved);
      fxSpeed = saved.speed ?? 50;
    }
  }

  function pushParams() {
    if (!selectedFx) return;
    debounced('fxparams', () =>
      call('setEffectParams', { ...paramsUiToWire(selectedFx, paramsUi), speed: fxSpeed }), 120);
  }
  function onSpeed(e) { fxSpeed = e.detail; pushParams(); }
</script>

<h1>Effects</h1>
<p class="hint" style="margin: 4px 0 18px">
  Every card is a live preview — click one to send it to the strip, then shape its speed and
  colors right on the card. Each effect remembers its own settings.
</p>

<div class="gallery">
  {#each gallery as fx (fx.id)}
    <EffectTile
      {fx}
      active={$state.mode === 'effect' && $state.effect === fx.id}
      savedWire={($state.effectParams && $state.effectParams[fx.id]) || {}}
      speed={$state.mode === 'effect' && $state.effect === fx.id ? fxSpeed : (($state.effectParams && $state.effectParams[fx.id] && $state.effectParams[fx.id].speed) || 50)}
      bind:paramsUi
      on:select={() => startEffect(fx)}
      on:change={pushParams}
      on:speed={onSpeed}
    />
  {/each}
</div>

<style>
  .gallery {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
    gap: 10px;
  }
</style>
