# Nordlight architecture

Nordlight drives the Robobloq SyncLight RGBI USB strip from the computer that the strip is plugged into. The desktop app owns the HID connection and turns color settings, animated effects, sampled screen edges, or audio levels into commands for the strip.

## Desktop app

| Layer | Technology | Source |
| --- | --- | --- |
| Window and tray | Electron main process, tray menu, OS power events, and global shortcuts | [`app/src/main/`](../app/src/main/) |
| Interface | Svelte components and stores, bundled by Vite. The preview renders the effect functions used by the strip. | [`app/src/renderer/`](../app/src/renderer/) |
| Process boundary | A context-isolated preload exposes a small `window.rgb` API. Electron IPC carries UI commands, state updates, and audio frames. | [Preload](../app/src/preload/index.js), [IPC handlers](../app/src/main/ipc.js) |
| Lighting controller | A Node.js state machine coordinates mode changes, effects, calibration, scene recall, and device reconnects. A scheduler handles clock and solar rules. | [Controller](../app/core/controller.js), [scheduler](../app/core/scheduler.js) |
| USB transport | `node-hid` opens vendor ID `1a86`, product ID `fe07`. The app encodes device-specific HID reports and paces writes. Calibration records the LED count, direction, and screen-edge ranges. | [Protocol](../app/core/protocol.js), [device](../app/core/device.js), [LED walk test](../app/core/detect.js) |

A Home button click goes through `window.rgb` and the IPC handler to the controller, which updates the mode and sends HID reports. State updates flow back to the interface. HomeKit and the optional HTTP API use the same controller.

## Screen and audio pipelines

- **macOS screen sync.** A persistent Swift helper captures the chosen display using ScreenCaptureKit, samples its edges, and passes compact RGB frames to Node.js through a pipe. The helper requires macOS 12.3 or later and Screen Recording permission. [Swift helper](../app/native/screensync/ScreenSyncHelper.swift)
- **Windows and Linux screen sync.** A hidden Electron window uses Chromium display capture. On Wayland, capture depends on PipeWire and the desktop portal. A JavaScript sampler maps the left, top, and right edges to calibrated LED ranges using the same mapping model as the Swift helper. [Electron backend](../app/core/screen-sync-electron.js) · [Screen sync guide](screen-sync.md)
- **Audio reactivity.** Web Audio analyzes an input in the renderer and turns frequency bands or signal levels into LED frames. Windows can use Electron’s system-audio loopback. Frames travel over IPC to the controller for USB output. [Audio engine](../app/src/renderer/lib/audio.js)

## Local settings and integrations

Calibration, preferences, scenes, schedules, and bridge settings are stored in `~/.rgb-led-daemon/config.json`. Both controllers use that location, so calibration carries over when switching between them. The HID device accepts one controller at a time.

The desktop app starts **HAP-NodeJS** in a system Node.js child process to provide the cryptography needed by HomeKit. It advertises over mDNS and exposes a lightbulb plus Rainbow, Breathing, and Screen Sync switches. The desktop bridge listens on TCP 47129 and has its own pairing identity. [Bridge code](../app/core/homekit.js) · [Pairing guide](homekit-setup.md)

The optional desktop **HTTP API** defaults to `127.0.0.1:8766` and is off until enabled in Setup. The separate headless **daemon** runs directly in Node.js, serves a browser UI and JSON API on port 8765, and has its own HomeKit bridge. Device-protocol code lives in both projects. [Desktop HTTP API](../app/core/http-api.js) · [Daemon guide](../daemon/README.md)

## Build and verification

Vite builds the Svelte interface. On macOS, Xcode Command Line Tools build the Swift helper. Electron Builder packages the result as a DMG/ZIP on macOS, installer and portable EXE on Windows, or AppImage on Linux. GitHub Actions checks renderer builds on all three platforms and compiles the helper on macOS. [Build instructions](../app/README.md#package) · [CI workflow](../.github/workflows/build.yml)
