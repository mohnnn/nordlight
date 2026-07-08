/**
 * Window management — the main window (hidden-inset title bar, vibrancy) and
 * the compact tray popover. Both load the same Svelte renderer; the popover
 * routes to the tray view via #/tray.
 */

const { BrowserWindow } = require('electron');
const path = require('path');

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const PRELOAD = path.join(__dirname, '../preload/index.js');
const INDEX = path.join(__dirname, '../../dist/renderer/index.html');

let mainWindow = null;
let trayWindow = null;
let quitting = false;

function markQuitting() { quitting = true; }

function load(win, hash = '') {
  if (DEV_URL) win.loadURL(DEV_URL + (hash ? '#' + hash : ''));
  else win.loadFile(INDEX, hash ? { hash } : {});
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1060,
    height: 700,
    minWidth: 840,
    minHeight: 560,
    show: false,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    vibrancy: 'under-window',
    visualEffectState: 'active',
    backgroundColor: '#00000000',
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  load(mainWindow);
  mainWindow.once('ready-to-show', () => mainWindow.show());
  // Hide instead of destroy — the audio engine (renderer) keeps running, and
  // reopening is instant. Real teardown happens on quit.
  mainWindow.on('close', (e) => {
    if (!quitting) { e.preventDefault(); mainWindow.hide(); }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  return mainWindow;
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
  else { mainWindow.show(); mainWindow.focus(); }
  return mainWindow;
}

function getMainWindow() { return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null; }

function createTrayWindow() {
  trayWindow = new BrowserWindow({
    width: 320,
    height: 440,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    vibrancy: 'menu',
    visualEffectState: 'active',
    backgroundColor: '#00000000',
    roundedCorners: true,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  load(trayWindow, '/tray');
  trayWindow.on('blur', () => trayWindow.hide());
  trayWindow.on('closed', () => { trayWindow = null; });
  return trayWindow;
}

/** Toggle the popover under the tray icon. */
function toggleTrayWindow(trayBounds) {
  if (!trayWindow || trayWindow.isDestroyed()) createTrayWindow();
  if (trayWindow.isVisible()) { trayWindow.hide(); return; }
  if (trayBounds && trayBounds.x !== 0) {
    const { width } = trayWindow.getBounds();
    const x = Math.round(trayBounds.x + trayBounds.width / 2 - width / 2);
    const y = Math.round(trayBounds.y + trayBounds.height + 6);
    trayWindow.setPosition(x, y, false);
  }
  trayWindow.show();
  trayWindow.focus();
}

function anyVisible() {
  return BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isVisible());
}

function broadcast(channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(channel, payload);
  }
}

module.exports = {
  createMainWindow, showMainWindow, getMainWindow,
  toggleTrayWindow, anyVisible, broadcast, markQuitting,
};
