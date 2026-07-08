<script>
  /**
   * HSV color wheel (hue = angle, saturation = radius) on a canvas.
   * Emits `pick` with {r,g,b} while dragging; the current color renders as a
   * ring marker. Brightness is handled by the separate device slider.
   */
  import { onMount, createEventDispatcher } from 'svelte';
  import { hsvToRgb, rgbToHsv } from '../lib/colors.js';

  export let color = { r: 255, g: 255, b: 255 };
  export let size = 208;

  const dispatch = createEventDispatcher();
  let canvas;
  let dragging = false;

  function drawWheel() {
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const img = ctx.createImageData(size * dpr, size * dpr);
    const c = (size * dpr) / 2;
    const rad = c - 2 * dpr;
    for (let y = 0; y < size * dpr; y++) {
      for (let x = 0; x < size * dpr; x++) {
        const dx = x - c, dy = y - c;
        const d = Math.hypot(dx, dy);
        const i = (y * size * dpr + x) * 4;
        if (d > rad) { img.data[i + 3] = 0; continue; }
        const hue = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
        const sat = Math.min(1, d / rad);
        const { r, g, b } = hsvToRgb(hue, sat, 1);
        img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b;
        // soft anti-aliased rim
        img.data[i + 3] = d > rad - 1.5 * dpr ? Math.round(255 * (rad - d) / (1.5 * dpr)) : 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function pickAt(e) {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left - size / 2;
    const y = e.clientY - rect.top - size / 2;
    const rad = size / 2 - 2;
    const d = Math.min(Math.hypot(x, y), rad);
    const hue = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
    const sat = d / rad;
    const rgb = hsvToRgb(hue, sat, 1);
    dispatch('pick', rgb);
  }

  // marker position derived from the current color
  $: marker = (() => {
    const { h, s } = rgbToHsv(color.r, color.g, color.b);
    const rad = size / 2 - 2;
    const a = (h * Math.PI) / 180;
    return {
      x: size / 2 + Math.cos(a) * s * rad,
      y: size / 2 + Math.sin(a) * s * rad,
    };
  })();

  onMount(drawWheel);
</script>

<div class="wheel" style="width:{size}px;height:{size}px">
  <canvas
    bind:this={canvas}
    style="width:{size}px;height:{size}px"
    on:pointerdown={(e) => { dragging = true; canvas.setPointerCapture(e.pointerId); pickAt(e); }}
    on:pointermove={(e) => dragging && pickAt(e)}
    on:pointerup={() => (dragging = false)}
  ></canvas>
  <div
    class="marker"
    style="left:{marker.x}px;top:{marker.y}px;background:rgb({color.r},{color.g},{color.b})"
  ></div>
</div>

<style>
  .wheel { position: relative; flex-shrink: 0; }
  canvas { border-radius: 50%; cursor: crosshair; display: block; }
  .marker {
    position: absolute; width: 18px; height: 18px;
    border: 2.5px solid #fff; border-radius: 50%;
    box-shadow: 0 1px 5px rgba(0,0,0,0.45);
    transform: translate(-50%, -50%);
    pointer-events: none;
  }
</style>
