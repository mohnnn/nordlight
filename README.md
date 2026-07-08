<p align="center">
  <img src="assets/hero.svg" alt="Nor Light — desktop monitor background LED strip control, screen sync, Apple HomeKit, macOS/Windows/Linux" width="100%">
</p>

# Nor Light

**Desktop monitor background LED light strip control — with real screen sync,
Apple HomeKit, and no cloud account required.**

Nor Light drives a **Robobloq SyncLight RGBI** USB LED strip (the kind mounted
behind a monitor for bias/ambient lighting) with a native desktop app: live
screen-sync ambient lighting, color effects, audio reactivity, schedules, and
a real Siri/Home app integration — the things the stock **Sync Lights** app and
**Robobloq**'s own app don't do well (or at all). See
[docs/comparison.md](docs/comparison.md) for the point-by-point breakdown.

| | |
|---|---|
| **Platforms** | macOS (full native screen sync), Windows, Linux — see [OS support](#os-support) |
| **Smart home** | Apple HomeKit (Siri, Home app, automations) — no separate hub |
| **Screen sync** | Mirrors your monitor's edges onto the strip in real time |
| **License** | MIT — see [LICENSE](LICENSE) |

## Two ways to run it

| Folder | What it is | When to use |
|---|---|---|
| [`app/`](app/) | **Nor Light** — native menu-bar/tray + window app. Screen sync, scenes, audio reactivity, schedules, hotkeys, HomeKit. | Interactive use, native integrations. This is the one described below. |
| [`daemon/`](daemon/) | Headless pure-Node daemon + web UI on `:8765` (~60 MB RSS, pm2-friendly) | Always-on background control, remote/Tailscale, lowest footprint, no desktop UI |

Both share one verified USB HID protocol and one config file
(`~/.rgb-led-daemon/config.json`) — calibration carries over between them.
**Run one controller at a time** — the strip accepts a single exclusive HID
connection.

## OS support

| Feature | macOS | Windows | Linux |
|---|---|---|---|
| Color / effects / scenes / schedules | ✅ | ✅ | ✅ |
| Audio reactivity | ✅ | ✅ | ✅ |
| HomeKit bridge | ✅ | ✅ | ✅ |
| Screen sync | ✅ native (ScreenCaptureKit, ~1 vsync latency) | ✅ via Chromium screen capture | ✅ via Chromium screen capture (X11; Wayland uses the desktop portal picker) |
| Global hotkeys, launch at login | ✅ | ✅ | ✅ |

Screen sync works on every platform. macOS gets it "for free" from a
dedicated native helper; Windows and Linux drive the same edge-sampling
algorithm off Electron's built-in screen capture, which itself rides each
OS's native capture path (DXGI on Windows, X11/PipeWire on Linux) — a few
frames more latency than the mac path, same calibration format. Details in
[docs/screen-sync.md](docs/screen-sync.md).

## Install

Prebuilt releases: see [Releases](../../releases) — `.dmg`/`.zip` (macOS),
`.exe` installer + portable (Windows), `.AppImage` (Linux, x64 + arm64). Per-OS
setup notes (permissions, first-run, HID access) are in:

- [docs/installation-macos.md](docs/installation-macos.md)
- [docs/installation-windows.md](docs/installation-windows.md)
- [docs/installation-linux.md](docs/installation-linux.md)

To build from source, see [app/README.md](app/README.md).

## HomeKit

Nor Light exposes the strip as a HomeKit lightbulb (+ a "Rainbow" switch and a
"Breathing" switch for those effects) via its own HAP bridge — no Homebridge,
no third-party hub. Setup and pairing: [docs/homekit-setup.md](docs/homekit-setup.md).

## Documentation

- [docs/comparison.md](docs/comparison.md) — vs. Sync Lights and Robobloq's app
- [docs/screen-sync.md](docs/screen-sync.md) — how ambient screen sync works per OS
- [docs/homekit-setup.md](docs/homekit-setup.md) — pairing with Home/Siri
- [docs/troubleshooting.md](docs/troubleshooting.md) — common issues per OS
- [app/README.md](app/README.md) — full technical/architecture reference
- [daemon/README.md](daemon/README.md) — headless daemon reference
- [CONTRIBUTING.md](CONTRIBUTING.md)

## Website

The project's GitHub Pages site is generated from [`docs/`](docs/) — see
[docs/index.html](docs/index.html).
