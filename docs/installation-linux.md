# Installing on Linux

## Prebuilt

Download the **AppImage** (x64 or arm64) from [Releases](https://github.com/mohnnn/nordlight/releases).
Use the downloaded filename in the commands below.

```bash
chmod +x ./Nordlight.AppImage
./Nordlight.AppImage
```

If your distribution lacks FUSE, run `./Nordlight.AppImage --appimage-extract`
and then `./squashfs-root/AppRun`. The v1.0.0 downloads begin with `Nor.Light`.

It's currently unsigned (no repo-signing key yet), same as the Windows
builds. A `.deb` isn't published yet — building Debian packages reliably
needs a real Linux host (electron-builder's `.deb` step is unreliable when
cross-built from macOS); run `electron-builder --linux deb` on Linux/CI if
you need one. See [CONTRIBUTING.md](../CONTRIBUTING.md).

## USB HID access (udev rule)

Linux normally restricts raw HID device access to root. Without a udev rule,
the app will detect the strip but fail to open it. Create
`/etc/udev/rules.d/99-norlight.rules`:

```
SUBSYSTEM=="hidraw", ATTRS{idVendor}=="1a86", ATTRS{idProduct}=="fe07", MODE="0660", TAG+="uaccess"
```

Then reload udev and re-plug the strip:

```bash
sudo udevadm control --reload-rules
sudo udevadm trigger
```

`TAG+="uaccess"` grants access to the currently logged-in local user via
systemd-logind (works on most modern distros — GNOME/KDE/most systemd-based
setups). If your distro doesn't use `uaccess`, add your user to whichever
group owns the device node instead (commonly `plugdev`) and re-login.

## Screen sync

Uses Electron's `desktopCapturer`:

- **X11**: works directly, no extra prompt.
- **Wayland**: goes through the `xdg-desktop-portal` screen-capture picker —
  your compositor will ask you to choose a screen/window the first time
  screen sync starts. That dialog belongs to the desktop portal, not the app.
  Requires `xdg-desktop-portal` + a backend for your compositor
  (`xdg-desktop-portal-gnome`, `-kde`, `-wlr`, etc.) to be installed — most
  desktop distros ship this already.

See [screen-sync.md](screen-sync.md) for the full explanation.

## HomeKit / Local Network

Needs an mDNS responder on the network. Most desktops already run
`avahi-daemon`; if not:

```bash
sudo apt install avahi-daemon    # Debian/Ubuntu
sudo systemctl enable --now avahi-daemon
```

Check your firewall (`ufw`, `firewalld`) allows UDP 5353 (mDNS) and the
HomeKit bridge's TCP port (47129) on your local network.

## Building from source

```bash
cd app
npm install
npm run dev      # hot-reload renderer + electron
# or
npm start
```

The macOS native helper build step is skipped automatically on Linux. To
produce Linux packages:

```bash
npm run dist:linux   # AppImage + deb
```
