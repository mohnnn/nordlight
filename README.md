# Nordlight

![Green aurora curtains with red and violet edges over a dark Norwegian fjord](docs/media/aurora.webp)

**Local desktop control for the Robobloq SyncLight RGBI USB LED strip.** Match the colors at the edges of your monitor, react to audio, or set a steady backlight. Nordlight runs on macOS, Windows, and Linux and requires no cloud account.

[Project website](https://mohnnn.github.io/nordlight/) · [Downloads](https://github.com/mohnnn/nordlight/releases) · [Architecture](docs/architecture.md)

## Get started

1. Plug the strip into the computer running Nordlight. Close any other app or daemon using the strip so Nordlight can open the USB connection.
2. Follow the [macOS](docs/installation-macos.md), [Windows](docs/installation-windows.md), or [Linux](docs/installation-linux.md) installation guide. The published v1.0.0 installers use the original **Nor Light** name. Build from the current source for the Nordlight-branded app. [Build instructions](app/README.md#run)
3. Open **Setup** and use the LED walk test to confirm the strip length and direction. For screen sync, map the left, top, and right edges to the corresponding LED ranges. [Calibration guide](docs/screen-sync.md)

## What it does

| Feature | How to use it |
| --- | --- |
| Color, brightness, and effects | Set a solid color in **Home** or tune animated presets in **Effects**. The app shows a live strip preview. |
| Screen sync | In **Screen Sync**, pick a display, map the LED ranges, and adjust capture rate, smoothing and saturation. macOS uses ScreenCaptureKit. Windows and Linux use Chromium capture, with a portal picker on Wayland. |
| Audio reactivity | Turn an audio input into a spectrum, VU meter, or beat pulse. Windows also supports system audio. |
| Scenes and schedules | Save a light setting as a scene and recall it from the tray, with a shortcut, or on a clock or sunrise/sunset schedule. |
| Apple Home | Pair the strip as a lightbulb for the Home app and Siri, with separate switches for Rainbow, Breathing, and Screen Sync. The desktop bridge requires system Node.js. [HomeKit setup](docs/homekit-setup.md) |
| Local automation | Enable the optional JSON API in **Setup** for scripts and shortcuts. It binds to localhost by default. [API and headless daemon](daemon/README.md) |

Global shortcuts are available on macOS, Windows, and Linux/X11. Launch at login is built into the macOS and Windows apps. On Linux, configure it through your desktop environment.

## Screenshots

Screenshots show the macOS desktop interface with sample device data.

![Nordlight Home view with an animated strip preview, brightness control, color presets, and effect shortcuts](docs/media/home.webp)

| Effects | Screen Sync |
| --- | --- |
| ![Effects gallery with animated previews and playback controls](docs/media/effects.webp) | ![Screen Sync settings for display selection, tuning, and mapping LEDs to monitor edges](docs/media/screen-sync.webp) |

## How it works

The desktop app combines an **Electron** shell and a **Svelte** interface built with **Vite**. In the Electron main process, a Node.js controller sends **USB HID** reports through `node-hid`. Screen capture turns monitor-edge pixels into per-LED colors. Web Audio turns frequency and level data into LED frames. **HAP-NodeJS** provides the local HomeKit bridge.

The [architecture guide](docs/architecture.md) covers the capture pipelines, device protocol, and local integrations. Start with the [desktop development guide](app/README.md) to build the app, or see the [Node.js daemon](daemon/README.md) for a headless controller with a web UI. The two controllers share calibration settings. Run one controller at a time because the HID connection is exclusive.

[Troubleshooting](docs/troubleshooting.md) · [Compare with vendor apps](docs/comparison.md) · [Contributing](CONTRIBUTING.md) · [MIT License](LICENSE)
