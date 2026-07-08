# RGB LED Daemon

A pure Node.js controller for **Robobloq SyncLight RGBI** USB LED strips —
no Electron. One small `http` server (built-in module, no framework) holds
the USB connection and serves a tiny browser UI on port `8765`. Designed to
run continuously under `pm2`, with the lowest memory footprint that's
practical: idle RSS is roughly **60MB**, versus 150-300MB+ for the Electron
app this replaced.

Built on the same verified protocol as the original app (`SUM % 256`
checksum, `RB`/`SC` framing, opened by path on interface 0) — see
`../PROTOCOL.md` at the repo root for the full byte-level spec.

---

## Why this exists

The original Electron app (`../src/`) had a problem actually driving
effects reliably. This daemon is a from-scratch rewrite that:

1. **Detects every LED in the strip** — both the firmware-reported count
   (often wrong) and a manual walk-test calibration you watch with your own
   eyes, including which physical direction the strip is wired.
2. **Drives effects** without overrunning the strip's USB controller, which
   turned out to be the real cause of the original crashes (see
   [Why effects used to crash](#why-effects-used-to-crash) below).

---

## Install & run

```bash
cd led-daemon
npm install        # node-hid, sharp, hap-nodejs — all have prebuilt
                    # binaries for macOS, no compile step
npm start           # nodemon server.js (auto-reloads on file changes)
# or: node server.js
```

Open **http://localhost:8765**.

No `electron-rebuild` step — `node-hid`'s prebuilt binary matches your
system Node's ABI directly, unlike Electron's separate ABI.

### Run persistently with pm2

```bash
npm run pm2:start     # pm2 start ecosystem.config.js
npm run pm2:logs
npm run pm2:stop
npm run pm2:restart
```

`ecosystem.config.js` caps the process at `max_memory_restart: 60M` with
`--max-old-space-size=64`, so it self-restarts if it ever balloons instead
of slowly eating memory.

---

## First-time setup

1. **Detect your strip** (section 1 in the UI):
   - **Auto-detect count** asks the firmware for its LED count. Treat this
     as a *hint only* — see the warning below, it's frequently wrong.
   - **Walk test** is the real calibration: it lights physical LEDs one at a
     time in wire order so you watch your actual strip and find (a) where it
     truly ends and (b) which physical end LED 1 is on.
   - Enter the **true count** and whether it's **reversed**, then **Save
     calibration**. This locks in `ledCount`/`reversed` so effects and
     screen sync map onto the strip correctly regardless of which way you
     mounted it.

2. **Try a color or hardware effect first** (sections 2 and 4) — both use
   tiny, single-shot commands and can't destabilize the connection. Once
   those work, move on to software Effects (section 3).

---

## Why effects used to crash

Two real bugs were found by testing against the actual hardware, not by
inspection:

1. **The firmware's "LED count" byte is noise, not a count.** It was
   observed flipping between unrelated values (e.g. 229, then 127) *within
   a single connection*, with no new query in between. The software effects
   engine reads `device.ledCount` on every animation tick to size each
   frame — so a stray flip mid-effect would suddenly build a wildly larger
   per-LED frame than the strip was handling a moment ago and flood its USB
   controller. **Fix:** that byte never auto-applies to the live LED count
   anymore. It's surfaced only as an informational hint via "Auto-detect".
   The live count only ever comes from your saved calibration.

2. **No back-pressure on streamed frames.** The original code queued every
   animation frame for writing, so if the strip couldn't keep up, frames
   piled up and got sent in an unthrottled burst. **Fix:**
   `Device.queueFrame()` (in `lib/device.js`) is latest-frame-wins — a new
   frame replaces whatever's still pending rather than queuing behind it,
   and writes are paced (`CHUNK_DELAY_MS`, `FRAME_GAP_MS`) so the strip's
   controller (a WCH chip, VID `0x1A86`, with a small USB buffer) never gets
   more than it can absorb.

The **FPS** slider in section 3 lets you find your own strip's safe ceiling
empirically: it shows *requested* fps next to *actual* fps (frames really
written per second, from `Device.actualFps`) — when actual stops climbing
with requested, you've found the real ceiling (frames are being coalesced,
not lost). If actual ever drops to 0, the connection died — back off below
your last stable value.

---

## Features

### 1. LED detection — `lib/detect.js`
Firmware auto-count (advisory only) + a walk test that lights LEDs one at a
time in true wire order, so you can confirm count and physical direction by
eye. Confirmed calibration persists to `~/.rgb-led-daemon/config.json` and
is never silently overwritten again.

### 2. Solid color — `lib/protocol.js` `staticColor()`
HSV/RGB color, brightness (1-255 — not 0; 1 is effectively off, confirmed
on hardware).

### 3. Software per-LED effects — `lib/effects.js`
14 effects (rainbow, comet, meteor, fire, twinkle, chase, wave, breathing,
colorFlow, ocean, sunset, gradient, police, storm), each a pure function of
`{t, n, speed, params} → Array<{r,g,b}>`. Rendered via `Device.setFrame()`,
which is orientation-aware (`device.reversed`) so effect code never needs to
know which way the strip is physically wired. Speed and FPS are both
live-adjustable while an effect runs, without restarting its animation
phase.

### 4. Hardware effects — `device.setEffect()`
The strip firmware's own built-in animations. A single small command, no
per-frame streaming — can't destabilize the connection. Good fallback if
software effects ever misbehave on a given strip.

### 5. Screen Ambient Sync — `lib/screen-sync.js`
Mirrors your monitor's edge colors onto the strip (left/top/right bands, by
default mapped 1-17 / 18-46 / 47-60 to match a strip measured by walk test).
No Electron `desktopCapturer` available in pure Node, so this shells out to
macOS's `screencapture` CLI and decodes with `sharp` (native, libvips).

**Performance note, found empirically, not assumed:** the obvious fix
("crop to thin edge bands instead of the whole screen") turned out to be
*slower* than just capturing the whole screen — `screencapture`'s fixed
per-invocation overhead (~130-200ms talking to the WindowServer) dominates
regardless of crop size, and concurrent invocations contend with each other
instead of parallelizing. One full capture pays that fixed cost once and
`sharp` decodes even a 6K image in ~60ms, so **one full-screen capture +
JS-side edge sampling** is the actual fastest path (~260ms/cycle measured,
versus 400ms+ for three small region captures, versus 1000ms+ for the
original pure-JS PNG decoder). The UI shows live cycle time so you can see
this on your own hardware rather than trust a number from somewhere else.

Requires the **Screen Recording** permission (System Settings → Privacy &
Security) for whichever terminal/process runs `node server.js` — grant it
and relaunch that terminal app if capture keeps failing (macOS won't apply
a permission grant to an already-running process).

Multi-display: `GET /api/displays` lists connected displays via
`system_profiler` (no permission prompt needed); pick one in the UI to
capture from a non-main monitor.

### 6. Apple HomeKit — `lib/homekit.js`
Exposes the strip as a HomeKit Lightbulb (On, Brightness, Hue, Saturation)
via `hap-nodejs` — control from the Home app and Siri. Bidirectionally
synced with the web UI's color/brightness/off controls. Effects and screen
sync aren't representable as a single color, so HomeKit's display goes
stale while those run (same limitation the original app had) — switching
back to a solid color re-syncs it. Pairing identity is randomly generated
per install and persisted to `~/.rgb-led-daemon/homekit-persist/`.

---

## Architecture

```
┌──────────────┐   fetch (poll 1s)   ┌──────────────────┐   USB HID    ┌──────────┐
│  Browser UI  │ ◄─────────────────► │   server.js       │ ───────────► │  Strip   │
│  (public/)   │     JSON over        │   (http, no deps) │              │ 0x1A86   │
└──────────────┘     plain REST       │                   │              │ 0xFE07   │
                                      │  device.js   ──────┼─ write queue + back-pressure
                                      │  effects.js  ──────┼─ 14 software animations
                                      │  screen-sync.js ───┼─ screencapture + sharp
                                      │  detect.js   ──────┼─ calibration / walk test
                                      │  homekit.js  ──────┼─ hap-nodejs bridge
                                      │  config.js   ──────┼─ ~/.rgb-led-daemon/config.json
                                      └──────────────────┘
```

- **`lib/protocol.js`** — byte-identical port of the verified USB protocol,
  zero dependencies.
- **`lib/device.js`** — owns the HID connection: enumerate/open/auto-reconnect,
  a FIFO write queue for one-shot commands, and a separate latest-frame-wins
  queue (`queueFrame`) for animation frames so bursts can't overrun the
  hardware.
- **`server.js`** — plain Node `http`, no Express/Fastify/etc. Routes are a
  flat `{ "METHOD /path": handler }` map; static files served straight off
  disk from `public/`.
- **`public/`** — vanilla HTML/CSS/JS, no build step, no framework. Polls
  `GET /api/state` once a second to stay in sync.

---

## API reference

All endpoints are JSON over plain HTTP on `:8765` (override with `PORT=...`).

| Method & path | Body | Does |
|---|---|---|
| `GET /api/state` | — | Full current state (connection, calibration, mode, all subsystem statuses) |
| `GET /api/effects` | — | List of software effect IDs/names |
| `GET /api/displays` | — | Connected displays (for screen sync) |
| `POST /api/color` | `{r,g,b}` | Solid color |
| `POST /api/brightness` | `{value}` | 1-255 |
| `POST /api/off` | — | Turn off |
| `POST /api/effect` | `{id, params?, speed?}` | Start a software effect |
| `POST /api/speed` | `{value}` | 5-100, live |
| `POST /api/fps` | `{value}` | 1-60, live (see [Why effects used to crash](#why-effects-used-to-crash)) |
| `POST /api/hardware-effect` | `{type, index}` | Firmware-side effect |
| `POST /api/detect/auto` | — | Ask firmware for its LED count (advisory) |
| `POST /api/detect/walk/start` | `{total}` | Begin walk test |
| `POST /api/detect/walk/next` \| `/prev` \| `/goto` | `{index?}` | Step through |
| `POST /api/detect/walk/stop` | — | End walk test |
| `POST /api/detect/confirm` | `{ledCount, reversed}` | Save calibration |
| `POST /api/screen-sync/start` | `{fps?, smoothing?, saturationBoost?, segments?}` | Start ambient sync |
| `POST /api/screen-sync/stop` | — | Stop |
| `POST /api/screen-sync/segments` | `{left?, top?, right?}` | Adjust perimeter mapping live |
| `POST /api/screen-sync/display` | `{index}` | Pick capture display |
| `GET /api/homekit/status` | — | HomeKit bridge status |
| `POST /api/homekit/enable` | `{enabled}` | Start/stop the HomeKit bridge |

---

## Troubleshooting

**"Not connected" / lights don't respond** — the strip can only be
controlled by one app at a time. Quit the official SyncLight app (check
Activity Monitor) if it's still running, and quit any other instance of
this daemon. The watcher reconnects automatically every 2.5s once the
device is free.

**Effects destabilize the connection** — lower the FPS slider (section 3)
until "actual" tracks "requested" without the connection dropping. Try
hardware effects (section 4) as a zero-streaming fallback.

**LED count shows something absurd (e.g. 229)** — expected; the firmware
byte is unreliable (see [Why effects used to crash](#why-effects-used-to-crash)).
Run the walk test and save calibration instead of trusting auto-detect.

**Screen sync: "Capture failing repeatedly"** — grant **Screen Recording**
permission to whatever terminal/app runs `node server.js`, then fully quit
and relaunch that terminal (macOS won't retroactively apply the grant).

**HomeKit section greyed out** — `hap-nodejs` isn't installed; run
`npm install` in this directory.

---

## Config file

Everything persists to `~/.rgb-led-daemon/config.json`: LED count,
orientation, brightness, effect FPS, screen-sync settings (including the
perimeter segment mapping), and HomeKit pairing identity. Delete it to
reset to defaults.
