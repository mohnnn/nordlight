# HomeKit setup

Nordlight bridges the LED strip into Apple HomeKit as its own accessory — no
Homebridge, no third-party hub, no cloud account. It's a self-contained
[HAP](https://developer.apple.com/homekit/) bridge (`hap-nodejs`) running
inside the app.

## What you get

- **A lightbulb accessory** — on/off, brightness, and color map to the
  strip's current static color/effect.
- **A "Rainbow" switch and a "Breathing" switch** — sentinel toggles
  Siri/Home can flip to start one of those effects (HomeKit's lightbulb model
  doesn't have a concept of "ambient mode", so this is the accessory-model
  workaround). Only one runs at a time — turning one on turns the other (and
  the lightbulb) off — and turning the running one off turns the light off too.
- Full Siri support ("Hey Siri, turn on the desk light") and Home app
  automations (sunset triggers, presence, scenes alongside your other
  HomeKit accessories).

## Pairing

1. Open **Setup → HomeKit** in the app and turn the bridge on.
2. On your iPhone/iPad/Mac: **Home app → + → Add Accessory → More options…**
   (or scan the QR code the Setup view shows, if your device is on the same
   network).
3. Enter the pairing code shown in the app (default `031-45-154` — the app
   generates/persists its own on first run; use the one shown in-app, not this
   default, if it differs).
4. Once paired, the accessory shows up like any other HomeKit lightbulb —
   assign it to a room, add it to scenes, wire it into automations.

## Network requirements

The bridge advertises itself over **Bonjour/mDNS** (`_hap._tcp`) — your
computer and your Apple devices need to be on the same local network/subnet
(no VLANs splitting them, no client isolation on the Wi-Fi AP). If the
accessory never appears in "Add Accessory":

- **macOS**: the packaged app needs the **Local Network** permission
  (System Settings → Privacy & Security → Local Network → Nordlight). It's
  requested automatically on first bridge start; if you dismissed it, re-enable
  it there.
- **Windows**: check that your network profile is set to **Private**, not
  Public (Public profiles block mDNS discovery in Windows Firewall). Windows
  Defender Firewall may prompt to allow Nordlight on first bridge start —
  allow it for private networks.
- **Linux**: needs an mDNS responder reachable on the network — most desktop
  distros ship `avahi-daemon` already running; if not,
  `sudo apt install avahi-daemon` (Debian/Ubuntu) or the equivalent for your
  distro, then make sure UDP 5353 isn't blocked by a local firewall.

## Two bridges, two identities

The app's bridge and the headless daemon's bridge use **different ports**
(47129 vs. 47128) and separate persisted identities, specifically so you can
run either one without them colliding if you ever have both installed. You
still only run one *controller* at a time (see the root
[README](../README.md)) — but their HomeKit identities don't fight over the
same accessory.
