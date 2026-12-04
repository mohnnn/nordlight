# Installing on Windows

## Prebuilt

The v1.0.0 downloads use the original **Nor Light** name and filenames
beginning with `Nor.Light`.

1. Download the latest release from [Releases](https://github.com/mohnnn/nordlight/releases):
   - The x64 EXE with `Setup` in its filename installs a Start Menu shortcut
     and registers the uninstaller.
   - The other x64 EXE runs as a portable app.
2. **SmartScreen warning**: these builds are currently unsigned (no
   code-signing certificate yet), so Windows will show "Windows protected
   your PC". Click **More info → Run anyway**. This is expected for an
   unsigned open-source build, not a sign of a corrupted download — verify
   against the release's published checksum if you want to double-check.

## Permissions

- **Screen sync** works without any special permission grant — Windows
  doesn't gate `desktopCapturer`-based capture the way macOS does. See
  [screen-sync.md](screen-sync.md) for how it works under the hood.
- **HomeKit bridge / Local Network**: set your network profile to **Private**
  (Settings → Network & Internet → your network → Network profile type).
  Public profiles block the mDNS/Bonjour traffic HomeKit pairing depends on.
  Windows Defender Firewall will prompt to allow Nordlight through on first
  bridge start — allow it for private networks.
- **Microphone**: Settings → Privacy & Security → Microphone → allow desktop
  apps, if you use mic-based audio reactivity.

## Hardware

The strip (VID `0x1A86` / a WCH USB-HID chip) uses the standard Windows HID
class driver — no vendor driver to install. Plug it in via USB before
launching the app, or use the in-app **Setup** view's walk-test calibration.

## Building from source

Windows build/dev requires Node.js 18+ and Git. From `app/`:

```powershell
npm install
npm run dev      # hot-reload renderer + electron
# or
npm start
```

Screen sync's native helper is macOS-only and is skipped automatically on
Windows (`npm run build:native` no-ops); the Windows/Linux capture backend
needs no separate build step. To produce a Windows installer/portable build:

```powershell
npm run dist:win
```
