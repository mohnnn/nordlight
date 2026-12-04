# Installing on macOS

## Prebuilt

The v1.0.0 downloads use the original **Nor Light** name and filenames
beginning with `Nor.Light`.

1. Download the macOS DMG or ZIP from
   [Releases](https://github.com/mohnnn/nordlight/releases).
2. Open the DMG or extract the ZIP, then move the app to Applications.
3. First launch: right-click → Open the first time if Gatekeeper flags it as
   from an unidentified developer (only applies to unsigned/unnotarized
   builds).

## Permissions

On first use the app will ask for:

- **Screen Recording** — required for screen sync (System Settings →
  Privacy & Security → Screen Recording). macOS only prompts once the app
  actually attempts a capture; the Screen Sync view has a button that jumps
  straight to this pane if it's not granted yet.
- **Microphone** — only if you use audio-reactive effects with the mic
  source (system-audio loopback mode doesn't need this).
- **Local Network** — needed for the HomeKit bridge to advertise itself via
  Bonjour/mDNS. See [homekit-setup.md](homekit-setup.md).

## Hardware

Plug in the Robobloq SyncLight RGBI strip via USB before launching, or use
the in-app **Setup** view's walk-test calibration if you're setting it up for
the first time. No drivers to install — macOS's built-in HID class driver
handles it.

## One controller at a time

If you've also set up the headless daemon (`daemon/`) via `pm2`, stop it
before launching the app — the strip only accepts one exclusive USB HID
connection:

```bash
pm2 stop rgb-led-daemon
```

## Building from source

See [../app/README.md](../app/README.md) — `npm install`, then
`bash native/screensync/build.sh` (needs Xcode command-line tools) before
`npm run dev`/`npm start`.
