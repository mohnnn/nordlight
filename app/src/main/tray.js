/**
 * Menu-bar tray — click toggles the compact popover; right-click shows a
 * native context menu with quick actions (scenes, on/off, open, quit).
 */

const { Tray, Menu, app } = require('electron');

const windows = require('./windows');
const { createTrayIcon } = require('./tray-icon');

let tray = null;

function create({ controller, scenes }) {
  try {
    tray = new Tray(createTrayIcon());
  } catch (err) {
    // If the drawn bitmap ever fails, fall back to a text-only tray item.
    tray = new Tray(require('electron').nativeImage.createEmpty());
    tray.setTitle('RGB');
    console.log('[tray] icon fallback:', err.message);
  }
  tray.setToolTip('Nordlight');

  tray.on('click', (e, bounds) => windows.toggleTrayWindow(bounds));

  tray.on('right-click', () => {
    const state = controller.getState();
    const sceneItems = state.scenes.slice(0, 8).map((s) => ({
      label: s.name,
      click: () => scenes.apply(s.id),
    }));
    const menu = Menu.buildFromTemplate([
      {
        label: state.connected ? `Connected · ${state.ledCount} LEDs` : 'Not connected',
        enabled: false,
      },
      { type: 'separator' },
      ...(sceneItems.length ? [...sceneItems, { type: 'separator' }] : []),
      {
        label: state.mode === 'off' ? 'Turn On' : 'Turn Off',
        click: () => controller.toggle(),
      },
      {
        label: 'Screen Sync',
        type: 'checkbox',
        checked: state.mode === 'screen-sync',
        click: () => {
          if (state.mode === 'screen-sync') controller.stopScreenSync();
          else { controller.setScreenSyncEnabled(true); controller.startScreenSync({}); }
        },
      },
      { type: 'separator' },
      { label: 'Open Nordlight…', click: () => windows.showMainWindow() },
      { label: 'Quit', click: () => app.quit() },
    ]);
    tray.popUpContextMenu(menu);
  });

  return tray;
}

module.exports = { create };
