# Nordlight — native desktop app

Menu-bar + window Electron app for **Robobloq SyncLight RGBI** USB LED strips.
Runs on **macOS, Windows, and Linux**. Self-contained in this folder; the
headless daemon lives in `../daemon/` and is unchanged. Both share the same
config file (`~/.rgb-led-daemon/config.json`), so calibration carries over.

## Features

- **Menu-bar tray** — popover with color presets, brightness, quick scenes,
  screen-sync toggle, on/off. Right-click for a native quick menu.
- **Main window** — 7 views (Now / Effects / Screen Sync / Audio / Scenes /
  Schedules / Setup), vibrancy, dark/light, live strip preview that runs the
  *same* effect code the device engine uses.
- **Screen sync** — on macOS, a persistent Swift **ScreenCaptureKit** helper
  (`native/screensync/`): GPU-downscaled capture, IOSurface pixel reads,
  ~1 vsync latency, ~180-byte frames over a pipe. No `screencapture` CLI, no
  JPEG-to-disk, no `sharp` (the old path was ~260 ms/frame; this is real-time).
  On Windows/Linux, a hidden-window Chromium capture backend
  (`core/screen-sync-electron.js`, `native/screensync-electron/`) runs the same
  edge-sampling algorithm off Electron's built-in `desktopCapturer`. See
  [../docs/screen-sync.md](../docs/screen-sync.md) for the full breakdown.
- **14 software effects** + firmware effects, schema-driven per-effect options,
  live speed/FPS with actual-FPS readout (same crash-safe pacing as the daemon).
- **Scenes** — snapshot any look, recall from tray/hotkey/schedule.
- **Audio reactivity** — spectrum / VU / beat-pulse from the mic or system
  audio (macOS 13+ loopback via ScreenCaptureKit; falls back to mic).
- **Schedules** — clock or sunrise/sunset rules (built-in solar calc), wake-light
  ramp, plus powerMonitor automation: off on sleep/lock, restore on wake,
  idle-off with auto-restore.
- **Global hotkeys** — toggle on/off, next/prev scene, screen sync, audio.
- **Launch at login** — optionally hidden (tray only).
- **HomeKit** — the strip as a lightbulb in the Home app and Siri, with
  switches for Rainbow, Breathing, and Screen Sync. The desktop and daemon
  bridges have separate pairing identities and ports (47129 and 47128).
- **Local REST API** (optional, off by default) — same JSON contract as the
  daemon, on port 8766, for phone shortcuts/Tailscale/scripts.

For the data flow and implementation details, see the [architecture guide](../docs/architecture.md).

## Layout

```
app/
  core/                 shared engine (CommonJS)
    protocol.js         byte-exact USB HID protocol        (vendored from daemon)
    device.js           HID connection, write pacing        (vendored from daemon)
    effects.js          14 pure effect functions            (vendored from daemon)
    detect.js           walk-test calibration               (vendored from daemon)
    homekit.js          HAP bridge (app identity, port 47129)
    screen-sync.js       platform dispatcher (mac vs. electron backend below)
    screen-sync-mac.js       macOS: drives the native ScreenCaptureKit helper
    screen-sync-electron.js  Windows/Linux: drives a hidden capture window
    screen-sync-sample.js    shared edge-averaging sampler (ported from Swift)
    controller.js       single source of truth (state machine)
    scenes.js           scene snapshots
    scheduler.js        clock/sun rules + wake light
    http-api.js         optional REST wrapper
    config.js           ~/.rgb-led-daemon/config.json (+ app keys)
  native/screensync/            ScreenSyncHelper.swift + build.sh (macOS, ScreenCaptureKit)
  native/screensync-electron/   capture.html + capture-renderer.js (Windows/Linux)
  src/main/             Electron main: tray, windows, power, hotkeys, ipc
  src/preload/          contextBridge → window.rgb
  src/renderer/         Svelte UI (views/, components/, lib/)
  scripts/dev.mjs       vite dev server + electron
```

## Run

```bash
cd app
npm install            # no native rebuild needed — node-hid v3 is N-API
bash native/screensync/build.sh   # macOS only: compile the capture helper (Xcode CLT)
npm run dev            # hot-reload renderer + electron
# or
npm start              # build renderer once, launch electron
```

`build:native` (part of `npm run build`) is a no-op on Windows/Linux — there's
no native helper to compile there; screen sync uses Electron's built-in
capture instead (see [../docs/screen-sync.md](../docs/screen-sync.md)).

> **One controller at a time.** The strip accepts a single exclusive HID
> connection. If the daemon is running (`pm2 stop rgb-led-daemon` to stop it),
> the app will show "found device but could not open it" until the daemon lets
> go — and vice versa. The app auto-connects within ~2.5 s of the device
> freeing up.

Permissions on first use: **Screen Recording** (macOS screen sync),
**Microphone** (audio mode). macOS prompts once; the Screen Sync view has a
shortcut to the right Settings pane if capture fails. Windows/Linux don't gate
screen capture the same way — see [../docs/screen-sync.md](../docs/screen-sync.md).
On Linux, HID access to the strip needs a udev rule — see
[../docs/installation-linux.md](../docs/installation-linux.md).

## Package

```bash
npm run dist           # current platform: builds + electron-builder → release/
npm run dist:mac       # dmg + zip
npm run dist:win       # nsis installer + portable exe
npm run dist:linux     # AppImage (x64/arm64). .deb needs a real Linux host — see docs/installation-linux.md
```

Signing/notarization use your default identity on macOS. Windows and Linux
builds are unsigned — Windows will show a SmartScreen "unknown publisher"
warning until a code-signing certificate is added; Linux AppImage/deb are
unaffected. The Swift helper is bundled as an app resource on macOS only and
`node-hid` ships as an N-API prebuild (`npmRebuild: false`) on every platform.
Building Windows targets from macOS/Linux needs `wine` (`brew install --cask
wine-stable`); building Linux targets from macOS needs nothing extra.

## Memory footprint (honest numbers)

Electron baseline is ~150–250 MB RSS versus ~60 MB for the headless daemon —
that's the cost of the native UI/APIs. Mitigations: single-instance lock,
window hidden until opened, capture helper and audio engine only run while
their feature is on. If you want minimum-footprint background control, run the
daemon instead and use the app only when tweaking.
