/**
 * Runs inside a hidden BrowserWindow (nodeIntegration on, contextIsolation
 * off — local static asset only, controlled entirely by the main process).
 * Captures one screen via getUserMedia(chromeMediaSource:'desktop'), downscales
 * to a small canvas (mirrors the ~192px-wide GPU downscale the mac Swift
 * helper does), and runs the same edge-averaging sampler used there.
 *
 * IPC (all channel names prefixed to avoid clashing with the app's own IPC):
 *   main  -> renderer  'screensync:config' { sourceId, ledCount, segments, edge, fps }
 *   main  -> renderer  'screensync:stop'
 *   renderer -> main   'screensync:frame'  Array<[r,g,b]>
 *   renderer -> main   'screensync:error'  string
 */

const { ipcRenderer } = require('electron');
const { sampleFrame } = require('../../core/screen-sync-sample');

const video = document.getElementById('v');
const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });

let stream = null;
let cfg = null;
let timer = null;

async function applyConfig(next) {
  const sourceChanged = !cfg || cfg.sourceId !== next.sourceId;
  cfg = next;

  if (sourceChanged) {
    stopStream();
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          mandatory: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: cfg.sourceId,
            maxWidth: 3840,
            maxHeight: 2160,
          },
        },
      });
      video.srcObject = stream;
      await video.play();
    } catch (err) {
      ipcRenderer.send('screensync:error', `getUserMedia failed: ${err.message}`);
      return;
    }
  }
  restartLoop();
}

function stopStream() {
  if (stream) { for (const t of stream.getTracks()) t.stop(); stream = null; }
  video.srcObject = null;
}

function restartLoop() {
  clearInterval(timer);
  if (!cfg) return;
  const fps = Math.max(1, Math.min(60, cfg.fps || 30));
  timer = setInterval(tick, 1000 / fps);
}

function tick() {
  if (!cfg || !video.videoWidth) return;
  const targetW = 192;
  const aspect = video.videoHeight / video.videoWidth;
  const w = targetW;
  const h = Math.max(2, Math.round(targetW * aspect));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  try {
    ctx.drawImage(video, 0, 0, w, h);
  } catch (_) { return; } // video not ready yet on first few ticks
  let imgData;
  try { imgData = ctx.getImageData(0, 0, w, h); } catch (_) { return; }
  const leds = sampleFrame(imgData.data, w, h, cfg.ledCount, cfg.segments, cfg.edge);
  ipcRenderer.send('screensync:frame', leds);
}

ipcRenderer.on('screensync:config', (_e, next) => { applyConfig(next); });
ipcRenderer.on('screensync:stop', () => { clearInterval(timer); timer = null; stopStream(); cfg = null; });
