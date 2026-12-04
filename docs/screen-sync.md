# Screen sync — how it works, per OS

Screen sync mirrors your monitor's edge colors onto the strip: the left, top,
and right LED segments each sample the corresponding screen edge, average it
down to a color, smooth it over time, and push it to the strip. The sampling
math (`app/core/screen-sync-sample.js`) is identical on every platform —
segments, edge width, temporal smoothing, and saturation/brightness enhancement
all behave the same regardless of OS. What differs is **how the pixels get
captured**.

## macOS — native ScreenCaptureKit helper

`app/native/screensync/ScreenSyncHelper.swift`, compiled by
`app/native/screensync/build.sh`, is a small long-lived process that:

1. Registers one `SCStream` against the chosen display, configured to have the
   **GPU downscale** the capture to ~192px wide before the CPU ever touches a
   pixel.
2. Locks the resulting IOSurface-backed `CVPixelBuffer` and averages the
   left/top/right edge bands directly against it (`sampleFrame` in the Swift
   file).
3. Streams a compact binary frame (`[0xA5,0x5A, nLo,nHi, r,g,b × n]`, ~180
   bytes for a 60-LED strip) back to the Electron app over a pipe.

Result: about one vsync of latency, no disk writes, no JPEG decode, no
per-frame subprocess spawn (the old daemon path spawned `screencapture` fresh
every frame — ~260 ms/cycle; this is real-time). If the OS kills the stream
(display sleep, TCC re-check), it auto-restarts with backoff, and on macOS 14+
falls back to `SCScreenshotManager` polling if the stream keeps dying.

Requires the **Screen Recording** permission for the app itself (a packaged,
signed app gets its own entry in System Settings → Privacy & Security →
Screen Recording — it won't inherit a grant from your dev Electron binary).

## Windows / Linux — Chromium's `desktopCapturer`

There's no single native capture API that's both cross-platform and doesn't
require writing and maintaining separate low-level backends (DXGI Desktop
Duplication on Windows, X11/XSHM or the Wayland `xdg-desktop-portal` on
Linux). Rather than ship an unverified hand-written native capture path with
no way to test it on real Windows/Linux hardware during development, Nor
Light uses **Electron's own screen capture** (`desktopCapturer` +
`getUserMedia`) — which already wraps each OS's native capture path under one
API, because it's the same code Chromium uses for `chrome://` screen-sharing.

Implementation (`app/core/screen-sync-electron.js`,
`app/native/screensync-electron/`):

1. `desktopCapturer.getSources({ types: ['screen'] })` in the main process
   lists displays (same list contract as macOS's `--list` mode).
2. A **hidden `BrowserWindow`** loads `capture.html`, because `getUserMedia`
   only works in a renderer context, not the main process.
3. That hidden window calls
   `getUserMedia({ video: { mandatory: { chromeMediaSource: 'desktop',
   chromeMediaSourceId } } })`, draws each video frame onto a small (~192px
   wide) canvas, reads it back with `getImageData`, and runs the *same*
   `sampleFrame` edge-averaging function as the Swift helper (ported to JS in
   `screen-sync-sample.js`).
4. Sampled LED colors go back to the main process over IPC
   (`screensync:frame`), which feeds them into the same enhance/smooth/device
   pipeline as macOS.

### Tradeoffs vs. the native macOS path

- **Latency**: a frame or two more, since capture goes through Chromium's
  compositor and a full IPC round trip instead of a direct GPU-downscaled
  buffer read. Still comfortably real-time for ambient bias lighting.
- **Permission model**: Windows doesn't gate this behind an OS permission
  dialog the way macOS's TCC does — it works out of the box. Linux under a
  Wayland compositor may show the desktop's own portal picker the first time
  a source is requested; that dialog belongs to the compositor, not the app,
  and Nordlight can't skip or pre-answer it.
- **CPU floor**: slightly higher than the native path, since Chromium's own
  encode/decode pipeline is involved even though nothing is actually encoded
  to video — it's just how `desktopCapturer` sources work.

If you have a Windows or Linux machine and hit capture issues (wrong display,
black frames, permission prompts that never resolve), please file an issue —
this backend was built without access to real Windows/Linux hardware for
end-to-end testing, so field reports are the fastest way to harden it.
