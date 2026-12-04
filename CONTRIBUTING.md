# Contributing

Issues and PRs welcome — this is a small hobby-scale project, so keep changes
focused and reasonably scoped.

## Where things live

- [`app/`](app/) — the Nordlight desktop app (Electron/Svelte). Most feature
  work happens here. See the [architecture guide](docs/architecture.md) for the data flow.
- [`daemon/`](daemon/) — the headless controller. Shares the USB HID protocol
  and config format with the app but is otherwise independent.

## Especially wanted

- **Real-world testing on Windows and Linux.** The Windows/Linux screen-sync
  backend (`app/core/screen-sync-electron.js`) was built without access to
  physical Windows/Linux hardware — field reports (or fixes) for capture
  issues, display selection, and Wayland portal behavior are the most
  valuable contribution right now. See [docs/screen-sync.md](docs/screen-sync.md).
- Packaging fixes for other Linux formats (rpm, Flatpak, Snap).
- Code-signing setup for Windows/macOS releases, if you have access to
  certificates.

## Before opening a PR

- Keep the USB HID protocol changes (`core/protocol.js`) in sync between
  `app/core/` and `daemon/lib/` if you touch the wire format — they're
  intentionally vendored copies, not a shared package, so they can drift if
  only one is updated.
- Match the existing code style (no added abstractions/comments beyond what's
  already there — see each file's header comment for its own conventions).
- If you change screen sync, verify both the macOS and Windows/Linux paths
  still produce the same LED mapping for a given `segments` config — they
  share `screen-sync-sample.js` for exactly this reason.

## Reporting bugs

Include: OS + version, app version, what you did, what you expected, what
happened, and any error text/logs. See [docs/troubleshooting.md](docs/troubleshooting.md)
for common issues first.
