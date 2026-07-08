/**
 * Screen Ambient Sync — platform dispatcher.
 *
 * macOS   → screen-sync-mac.js (native ScreenCaptureKit helper, lowest latency)
 * Windows/Linux → screen-sync-electron.js (Chromium desktopCapturer/getUserMedia)
 *
 * Both export the same interface (constructor(device), start/stop/setSegments/
 * status/isRunning, static listDisplays), so controller.js just does
 * `new ScreenSync(device)` without caring which platform it's on.
 */

module.exports = process.platform === 'darwin'
  ? require('./screen-sync-mac')
  : require('./screen-sync-electron');
