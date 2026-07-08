# Troubleshooting

## "Found device but could not open it" / strip not responding

The strip only accepts **one exclusive USB HID connection**. This almost
always means something else already has it open:

- The headless daemon is running: `pm2 stop rgb-led-daemon` (or
  `pm2 delete rgb-led-daemon`), then re-plug or wait ~2.5s — the app
  auto-reconnects once the device frees up.
- Another instance of the app is running (check for a second tray icon).
- On Linux, also check the udev rule is in place — see
  [installation-linux.md](installation-linux.md#usb-hid-access-udev-rule).
  A missing rule shows up as a permissions error, not a "not found" error.

## Screen sync

| Symptom | Platform | Fix |
|---|---|---|
| Toggle does nothing, error mentions Screen Recording | macOS | Grant Screen Recording (System Settings → Privacy & Security). Button in the Screen Sync view jumps there directly. |
| "Capture helper not built" | macOS | Run `bash app/native/screensync/build.sh` (needs Xcode CLT), or use a released build. |
| Black frames / frozen strip | Windows/Linux | Wrong display selected — check the Display dropdown in Screen Sync. On multi-GPU laptops, try the other display index. |
| Repeated portal picker on every start | Linux/Wayland | Expected on some compositors — the portal doesn't always remember a prior grant per-app the way it does for browsers. No app-side fix; a compositor/portal-version issue. |
| High latency vs. expectations | Windows/Linux | Expected — Chromium's capture path adds a frame or two vs. macOS's native path. See [screen-sync.md](screen-sync.md). |

## HomeKit

| Symptom | Fix |
|---|---|
| Accessory never appears in "Add Accessory" | Same network/subnet, no client isolation on Wi-Fi, correct firewall/network-profile settings — see [homekit-setup.md](homekit-setup.md#network-requirements). |
| Pairing code rejected | Use the code shown in-app (Setup → HomeKit), not an old one from memory — it's generated/persisted per install. |
| Works, then "no response" after a reboot | The bridge only runs while the app (or daemon) is running — set launch-at-login if you want it always available. |

## App won't start / crashes on launch

1. Check you don't have two conflicting installs (e.g. an old daemon-managed
   pm2 process and the app both trying to grab the tray/HID at boot).
2. Delete `~/.rgb-led-daemon/config.json` as a last resort if a corrupted
   config is suspected (you'll lose calibration/scenes/schedules — back it up
   first if you want to inspect it).
3. File an issue with your OS, app version, and the log output — logging
   utilities are in `app/core/logger.js`.

## Still stuck?

Open an issue on GitHub with: OS + version, app version (Setup view), what
you did, what you expected, what happened instead, and any error text shown
in the app.
