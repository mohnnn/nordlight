const $ = (id) => document.getElementById(id);

async function api(path, body) {
  const opts = body !== undefined
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : { method: 'GET' };
  const res = await fetch('/api' + path, opts);
  return res.json();
}

function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 };
}
function rgbToHex({ r, g, b }) {
  return '#' + [r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
}

let walking = false;
let syncRunning = false;
let segmentsLoaded = false;
let latestState = {};

function renderState(s) {
  latestState = s;
  $('dot').classList.toggle('on', s.connected);
  $('statusText').textContent = s.connected
    ? `connected · ${s.ledCount} LEDs${s.reversed ? ' (reversed)' : ''}`
    : 'not connected';

  $('brightness').value = s.brightness;
  $('brightnessVal').textContent = s.brightness;
  $('speed').value = s.speed;
  $('speedVal').textContent = s.speed;
  $('fps').value = s.fps;
  $('fpsVal').textContent = s.fps;
  $('actualFps').textContent = s.actualFps ?? 0;
  $('hwSpeed').value = s.hwSpeed;
  $('hwSpeedVal').textContent = s.hwSpeed;

  document.querySelectorAll('#effectGrid button').forEach(b => {
    b.classList.toggle('active', s.mode === 'effect' && s.effect === b.dataset.id);
  });
  if (s.mode !== 'effect') $('effectParamsPanel').hidden = true;

  walking = !!(s.walk && s.walk.running);
  $('walkControls').hidden = !walking;
  $('walkStopBtn').disabled = !walking;
  $('walkStartBtn').disabled = walking;
  if (walking) {
    $('walkIndex').textContent = `LED ${s.walk.index} / ${s.walk.total}`;
    $('confirmCount').value = s.walk.total;
  }

  if (s.screenSync) {
    syncRunning = s.screenSync.running;
    if (document.activeElement !== $('syncEnable')) $('syncEnable').checked = s.screenSync.enabled;
    $('syncStartBtn').disabled = syncRunning || !s.screenSync.enabled;
    $('syncStopBtn').disabled = !syncRunning;
    $('syncFps').value = s.screenSync.fps;
    $('syncFpsVal').textContent = s.screenSync.fps;
    $('syncSmoothing').value = Math.round(s.screenSync.smoothing * 100);
    $('syncSmoothingVal').textContent = Math.round(s.screenSync.smoothing * 100);
    $('syncSaturation').value = Math.round(s.screenSync.saturationBoost * 100);
    $('syncSaturationVal').textContent = Math.round(s.screenSync.saturationBoost * 100);
    $('syncError').textContent = s.screenSync.lastError || '';
    $('syncCycleMs').textContent = s.screenSync.lastCycleMs ?? '–';
    if (document.activeElement !== $('syncDisplay')) {
      $('syncDisplay').value = String(s.screenSync.displayIndex ?? '');
    }

    // Only populate the segment fields once — they're typed inputs, re-syncing
    // every poll would clobber whatever the user is mid-edit on.
    if (!segmentsLoaded && s.screenSync.segments) {
      segmentsLoaded = true;
      const { left, top, right } = s.screenSync.segments;
      $('segLeftFrom').value = left.from; $('segLeftTo').value = left.to; $('segLeftRev').checked = left.reverse;
      $('segTopFrom').value = top.from; $('segTopTo').value = top.to; $('segTopRev').checked = top.reverse;
      $('segRightFrom').value = right.from; $('segRightTo').value = right.to; $('segRightRev').checked = right.reverse;
    }
  }

  if (s.homekit) {
    $('hkUnavailable').hidden = s.homekit.available;
    if (document.activeElement !== $('hkEnable')) $('hkEnable').checked = s.homekit.enabled;
    $('hkEnable').disabled = !s.homekit.available;
    $('hkRunning').textContent = s.homekit.enabled ? (s.homekit.running ? 'running' : 'starting…') : '';
    $('hkPairingRow').hidden = !s.homekit.running;
    if (s.homekit.running) loadPincode(); else hkPincodeLoaded = false;
  }
}

// The pincode isn't part of the polled /state payload (kept out of the
// high-frequency response on purpose) — fetched once on demand instead.
let hkPincodeLoaded = false;
async function loadPincode() {
  if (hkPincodeLoaded) return;
  hkPincodeLoaded = true;
  const status = await api('/homekit/status');
  $('hkPincode').textContent = status.pincode || '–';
}

function readSegments() {
  return {
    left: { from: Number($('segLeftFrom').value), to: Number($('segLeftTo').value), reverse: $('segLeftRev').checked },
    top: { from: Number($('segTopFrom').value), to: Number($('segTopTo').value), reverse: $('segTopRev').checked },
    right: { from: Number($('segRightFrom').value), to: Number($('segRightTo').value), reverse: $('segRightRev').checked },
  };
}

async function refresh() {
  try { renderState(await api('/state')); } catch (_) {}
}

// ── Per-effect customizable attributes ──────────────────────────────────
// fx.params (from GET /api/effects) describes each effect's extra attributes.
// "UI form" = what the DOM controls hold (hex strings, 0-100 percents).
// "wire form" = what the server/effect functions expect ({r,g,b}, 0-1 fractions).

function paramsUiToWire(fx, ui) {
  const out = {};
  for (const p of fx.params || []) {
    const v = ui[p.key];
    if (v === undefined) continue;
    if (p.type === 'color') out[p.key] = hexToRgb(v);
    else if (p.type === 'percent') out[p.key] = Number(v) / (p.scale || 100);
    else if (p.type === 'palette') out[p.key] = v.map(hexToRgb);
    else if (p.type === 'number') out[p.key] = Number(v);
    else out[p.key] = v;
  }
  return out;
}

function paramsWireToUi(fx, wire) {
  const out = {};
  for (const p of fx.params || []) {
    const v = wire[p.key];
    if (v === undefined) { out[p.key] = p.default; continue; }
    if (p.type === 'color') out[p.key] = rgbToHex(v);
    else if (p.type === 'percent') out[p.key] = Math.round(Number(v) * (p.scale || 100));
    else if (p.type === 'palette') out[p.key] = v.map(rgbToHex);
    else out[p.key] = v;
  }
  return out;
}

function readEffectParamsUi(fx) {
  const ui = {};
  for (const p of fx.params || []) {
    if (p.type === 'palette') {
      const arr = [];
      for (let i = 0; i < (p.count || (p.default || []).length); i++) {
        const el = $(`efp_${fx.id}_${p.key}_${i}`);
        if (el) arr.push(el.value);
      }
      ui[p.key] = arr;
    } else {
      const el = $(`efp_${fx.id}_${p.key}`);
      if (el) ui[p.key] = el.value;
    }
  }
  return ui;
}

let effectParamsTimer = null;
function liveEffectParamsUpdate(fx) {
  clearTimeout(effectParamsTimer);
  effectParamsTimer = setTimeout(() => {
    const params = paramsUiToWire(fx, readEffectParamsUi(fx));
    api('/effect/params', { params });
  }, 120);
}

function buildEffectParamsPanel(fx) {
  const panel = $('effectParamsPanel');
  panel.innerHTML = '';
  if (!fx.params || !fx.params.length) { panel.hidden = true; return; }
  panel.hidden = false;

  const title = document.createElement('div');
  title.className = 'params-panel-title';
  title.textContent = `${fx.name} attributes`;
  panel.appendChild(title);

  const saved = (latestState.effectParams && latestState.effectParams[fx.id]) || {};
  const ui = paramsWireToUi(fx, saved);

  for (const p of fx.params) {
    const row = document.createElement('div');
    row.className = 'row';
    const label = document.createElement('label');
    label.textContent = p.label;
    row.appendChild(label);

    if (p.type === 'color') {
      const input = document.createElement('input');
      input.type = 'color';
      input.id = `efp_${fx.id}_${p.key}`;
      input.value = ui[p.key] || p.default;
      input.oninput = () => liveEffectParamsUpdate(fx);
      row.appendChild(input);
    } else if (p.type === 'percent') {
      const input = document.createElement('input');
      input.type = 'range'; input.min = '0'; input.max = '100';
      input.id = `efp_${fx.id}_${p.key}`;
      input.value = ui[p.key] ?? p.default;
      const val = document.createElement('span');
      val.textContent = input.value;
      input.oninput = () => { val.textContent = input.value; liveEffectParamsUpdate(fx); };
      row.appendChild(input);
      row.appendChild(val);
    } else if (p.type === 'palette') {
      const wrap = document.createElement('div');
      wrap.className = 'palette-swatches';
      const values = ui[p.key] || p.default;
      const count = p.count || values.length;
      for (let i = 0; i < count; i++) {
        const input = document.createElement('input');
        input.type = 'color';
        input.id = `efp_${fx.id}_${p.key}_${i}`;
        input.value = values[i] || p.default[i] || '#ffffff';
        input.oninput = () => liveEffectParamsUpdate(fx);
        wrap.appendChild(input);
      }
      row.appendChild(wrap);
    } else if (p.type === 'number') {
      const input = document.createElement('input');
      input.type = 'range'; input.min = String(p.min ?? 1); input.max = String(p.max ?? 100); input.step = String(p.step ?? 1);
      input.id = `efp_${fx.id}_${p.key}`;
      input.value = ui[p.key] ?? p.default;
      const val = document.createElement('span');
      val.textContent = input.value;
      input.oninput = () => { val.textContent = input.value; liveEffectParamsUpdate(fx); };
      row.appendChild(input);
      row.appendChild(val);
    }
    panel.appendChild(row);
  }
}

function buildEffectGrid(list) {
  const grid = $('effectGrid');
  grid.innerHTML = '';
  for (const fx of list) {
    const btn = document.createElement('button');
    btn.textContent = fx.name;
    btn.dataset.id = fx.id;
    btn.onclick = async () => {
      const saved = (latestState.effectParams && latestState.effectParams[fx.id]) || {};
      const params = fx.params
        ? paramsUiToWire(fx, paramsWireToUi(fx, saved)) // fill in any missing keys with schema defaults
        : {};
      const s = await api('/effect', { id: fx.id, params, speed: Number($('speed').value) });
      renderState(s);
      buildEffectParamsPanel(fx);
    };
    grid.appendChild(btn);
  }
}

$('autoDetectBtn').onclick = async () => {
  $('autoDetectResult').textContent = 'asking device…';
  const { count } = await api('/detect/auto', {});
  $('autoDetectResult').textContent = count ? `device reports ${count} LEDs` : 'no response (timed out)';
  if (count) $('confirmCount').value = count;
};

$('walkStartBtn').onclick = async () => {
  const total = Number($('walkTotal').value) || 60;
  const s = await api('/detect/walk/start', { total });
  walking = true;
  $('walkControls').hidden = false;
  $('walkIndex').textContent = `LED ${s.index} / ${s.total}`;
  $('confirmCount').value = s.total;
};
$('walkStopBtn').onclick = async () => { await api('/detect/walk/stop', {}); refresh(); };
$('walkNextBtn').onclick = async () => {
  const s = await api('/detect/walk/next', {});
  if (s) $('walkIndex').textContent = `LED ${s.index} / ${s.total}`;
};
$('walkPrevBtn').onclick = async () => {
  const s = await api('/detect/walk/prev', {});
  if (s) $('walkIndex').textContent = `LED ${s.index} / ${s.total}`;
};

$('confirmBtn').onclick = async () => {
  const ledCount = Number($('confirmCount').value) || 60;
  const reversed = $('confirmReversed').checked;
  await api('/detect/confirm', { ledCount, reversed });
  refresh();
};

$('applyColorBtn').onclick = async () => {
  const { r, g, b } = hexToRgb($('colorPicker').value);
  await api('/color', { r, g, b });
  refresh();
};
$('offBtn').onclick = async () => { await api('/off', {}); refresh(); };

let brightnessTimer = null;
$('brightness').oninput = (e) => {
  $('brightnessVal').textContent = e.target.value;
  clearTimeout(brightnessTimer);
  brightnessTimer = setTimeout(() => api('/brightness', { value: Number(e.target.value) }), 120);
};

let speedTimer = null;
$('speed').oninput = (e) => {
  $('speedVal').textContent = e.target.value;
  clearTimeout(speedTimer);
  speedTimer = setTimeout(() => api('/speed', { value: Number(e.target.value) }), 120);
};

let fpsTimer = null;
$('fps').oninput = (e) => {
  $('fpsVal').textContent = e.target.value;
  clearTimeout(fpsTimer);
  fpsTimer = setTimeout(() => api('/fps', { value: Number(e.target.value) }), 120);
};

let hwSpeedTimer = null;
$('hwSpeed').oninput = (e) => {
  $('hwSpeedVal').textContent = e.target.value;
  clearTimeout(hwSpeedTimer);
  hwSpeedTimer = setTimeout(() => api('/hardware-speed', { value: Number(e.target.value) }), 120);
};

function syncOpts() {
  return {
    fps: Number($('syncFps').value),
    smoothing: Number($('syncSmoothing').value) / 100,
    saturationBoost: Number($('syncSaturation').value) / 100,
    displayIndex: $('syncDisplay').value ? Number($('syncDisplay').value) : null,
  };
}

async function buildDisplayDropdown() {
  const sel = $('syncDisplay');
  const displays = await api('/displays');
  sel.innerHTML = '';
  const auto = document.createElement('option');
  auto.value = '';
  auto.textContent = 'Auto (main display, fastest)';
  sel.appendChild(auto);
  for (const d of displays) {
    const opt = document.createElement('option');
    opt.value = String(d.index);
    opt.textContent = `${d.name}${d.main ? ' (main)' : ''} — ${d.pointsWidth}x${d.pointsHeight}`;
    sel.appendChild(opt);
  }
}

$('syncEnable').onchange = async (e) => {
  await api('/screen-sync/enabled', { enabled: e.target.checked });
  refresh();
};
$('syncStartBtn').onclick = async () => {
  await api('/screen-sync/start', { ...syncOpts(), segments: readSegments() });
  refresh();
};
$('syncStopBtn').onclick = async () => { await api('/screen-sync/stop', {}); refresh(); };
$('segSaveBtn').onclick = async () => { await api('/screen-sync/segments', readSegments()); refresh(); };

let syncTimer = null;
function liveSyncUpdate() {
  if (!syncRunning) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => api('/screen-sync/start', { ...syncOpts(), segments: readSegments() }), 150);
}
$('syncFps').oninput = (e) => { $('syncFpsVal').textContent = e.target.value; liveSyncUpdate(); };
$('syncSmoothing').oninput = (e) => { $('syncSmoothingVal').textContent = e.target.value; liveSyncUpdate(); };
$('syncSaturation').oninput = (e) => { $('syncSaturationVal').textContent = e.target.value; liveSyncUpdate(); };
$('syncDisplay').onchange = async () => {
  const index = $('syncDisplay').value ? Number($('syncDisplay').value) : null;
  await api('/screen-sync/display', { index });
  liveSyncUpdate();
};

$('hkEnable').onchange = async (e) => {
  await api('/homekit/enable', { enabled: e.target.checked });
  refresh();
};

function buildHwEffectGrid() {
  const grid = $('hwEffectGrid');
  grid.innerHTML = '';
  const items = [
    { label: 'Breathing', type: 2, index: 0 },
    ...Array.from({ length: 8 }, (_, i) => ({ label: `Dynamic ${i + 1}`, type: 1, index: i })),
  ];
  for (const it of items) {
    const btn = document.createElement('button');
    btn.textContent = it.label;
    btn.onclick = () => api('/hardware-effect', { type: it.type, index: it.index }).then(renderState);
    grid.appendChild(btn);
  }
}

(async function init() {
  const list = await api('/effects');
  buildEffectGrid(list);
  buildHwEffectGrid();
  await buildDisplayDropdown();
  await refresh();
  setInterval(refresh, 1000);
})();
