# Nordlight vs. Sync Lights vs. Robobloq

Nordlight targets the same hardware family (Robobloq/"Sync Lights"-style USB
RGBI monitor-backlight strips) with a different premise: everything runs
locally, the source is open, and the features the stock apps gate or omit are
first-class.

| | **Nordlight** | Sync Lights app | Robobloq app |
|---|---|---|---|
| Screen/ambient sync | ✅ real-time, per-OS native capture | Limited/absent depending on strip model | Basic or absent |
| Effects library | 14 software effects + firmware effects, live params | Fixed preset list | Fixed preset list |
| Scenes (save/recall) | ✅ | ❌ | ❌ |
| Schedules (clock + sunrise/sunset + wake-light) | ✅ | ❌ | ❌ |
| Audio reactivity (spectrum/VU/beat) | ✅ mic or system audio | ❌ | ❌ |
| Apple HomeKit (Siri, Home app, automations) | ✅ built-in HAP bridge, no hub | ❌ | ❌ |
| Local REST API | ✅ | ❌ | ❌ |
| Runs without an account / cloud | ✅ | Varies | Varies |
| Source available | ✅ MIT-licensed | ❌ closed | ❌ closed |
| Platforms | macOS, Windows, Linux | Windows/Android (varies) | Windows/Android (varies) |
| Menu-bar/tray footprint option | ✅ (or run the headless daemon instead, ~60 MB RSS) | N/A | N/A |

## Why this exists

The stock control apps for these strips are built for the retail
"RGB gaming" crowd: color pickers and canned presets, tied to a specific
vendor UI, with no automation story. Nordlight instead treats the strip as
what it physically is — a **bias-lighting accessory for the desk** — and adds
what a desk setup actually wants: the light matching what's on screen, a
schedule so it isn't blasting full brightness during a call at 2 a.m., and
control from Siri/Shortcuts/HomeKit alongside the rest of a smart home,
without waiting on a companion cloud service.

It also doesn't hide the protocol: [`app/core/protocol.js`](../app/core/protocol.js)
and [`daemon/lib/protocol.js`](../daemon/lib/protocol.js) are the reverse-engineered,
byte-exact USB HID protocol for this strip family, documented and reusable
outside this app.
