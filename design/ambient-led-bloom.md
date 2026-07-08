# Ambient LED Bloom

A reusable visual design pattern, born as the header of the RGB Strip macOS app
(`app/src/renderer/components/AmbientStrip.svelte`). Saved here to be reused as
an **fx background for a classic MP3-player app (music-driven)** or a **web page
with switchable effects**.

## The idea

> Full-width ambient hero, fixed at the top of every view. The metaphor is the
> hardware itself: a crisp LED bar (individual rounded cells, per-LED gaps) sits
> along the hero's bottom edge, and its light blooms upward as a blurred
> gradient wash that fades out toward the top.

Two layers, one light source:

```
┌────────────────────────────────────────────────────────┐
│            ← soft, fades to transparent →              │   blurred bloom
│      ·  ·   diffuse color wash rising upward  ·  ·     │   (the "light on
│   ▒▒▒▒▓▓▓▓████ stronger near the source ████▓▓▓▓▒▒▒▒   │    the wall")
│  ▐█▌▐█▌▐█▌▐█▌▐█▌▐█▌▐█▌▐█▌▐█▌▐█▌▐█▌▐█▌▐█▌▐█▌▐█▌▐█▌▐█▌  │ ← crisp LED cells
└────────────────────────────────────────────────────────┘
   content sits below, lit from above
```

The bar is the *instrument*; the bloom is the *room*. Everything animates from a
single per-frame array of colors — `[{r,g,b}, …]`, one entry per LED/band.

## The recipe (cheap, GPU-friendly)

1. **Glow field** — an *n×1-pixel* canvas (one pixel per LED/band). Write the
   frame colors as raw pixels, then let CSS do all the optics:

   ```css
   .glow {
     position: absolute;
     /* overscan so the blur doesn't fade at the edges */
     left: -60px; right: -60px; top: -30px; bottom: -30px;
     filter: blur(38px) saturate(1.6);
     opacity: 0.75;
     mask-image: linear-gradient(to top,
       rgba(0,0,0,1) 0%, rgba(0,0,0,0.55) 55%, transparent 100%);
   }
   ```

   Stretching 60 pixels across the viewport + blur = a smooth ambient wash for
   essentially zero render cost. Flip the mask direction to bloom downward
   (e.g. bar at top of a player, glow washing over the track list).

2. **Crisp bar** — a second canvas: rounded cells (`ctx.roundRect`), a small gap
   per cell (`gap ≈ min(2px, cellWidth × 0.22)`), radius ~2.5px. Multiply a
   global brightness into **both** canvases so dimming feels physical.

3. **Anti-banding grain** — wide soft gradients band on dark backgrounds; a
   faint dot grid fixes it:

   ```css
   .grain {
     background-image: radial-gradient(rgba(255,255,255,0.028) 1px, transparent 1px);
     background-size: 3px 3px;
     mix-blend-mode: overlay;
   }
   ```

4. **One rAF loop** computes the frame once and paints both canvases.

## Feeding it frames

The pattern doesn't care where colors come from — anything that yields
`({t, n, speed, params}) → Array<{r,g,b}>` drives it:

- **Music (MP3-player fx):** Web Audio `AnalyserNode` FFT → log-spaced bands →
  per-cell color. See `app/src/renderer/lib/audio.js` (spectrum / VU / beat-pulse
  modes — spectrum maps `hue = 260 − t·260`, `value = energy²` for punchy darks).
- **Pure effects (web page):** the 14 pure functions in
  `app/src/renderer/lib/effects-preview.js` (rainbow, fire, ocean, sunset,
  comet, …) — swap the function, the whole mood changes.
- **Live hardware mirror:** the original use — the app's real LED strip state.

## Tasteful defaults

| Parameter | Value | Why |
|---|---|---|
| Hero height | ~108 px | enough room for the bloom to breathe |
| Bar height | 13 px | reads as hardware, not a progress bar |
| Blur | 38 px | melts cells together without losing hue locality |
| Saturate | 1.6 | blur desaturates; this restores the vividness |
| Glow opacity | 0.75 | lets the backdrop (vibrancy/album art) show through |
| Fade | solid → 55% → transparent | light falls off like real diffusion |

Overlay UI (status chips, transport controls) floats on the bloom as glassy
pills: `backdrop-filter: blur(14px)`, translucent fill, hairline border.
