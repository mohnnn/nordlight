// ScreenSyncHelper — native macOS ambient-capture helper for the RGB strip app.
//
// One long-lived process. Registers a ScreenCaptureKit SCStream once; the GPU
// downscales the chosen display to a tiny frame, and for each pushed
// CMSampleBuffer we lock the IOSurface-backed CVPixelBuffer, average the
// left/top/right edge bands into per-LED colors, and write a compact binary
// frame to stdout. No disk, no JPEG, no per-frame subprocess.
//
// Protocol
//   stdin  : one JSON object per line, e.g.
//            {"displayIndex":1,"ledCount":60,"segments":{"left":{"from":1,"to":17,"reverse":false},
//             "top":{...},"right":{...}},"edge":0.06,"fps":30}
//   stdout : binary frames  [0xA5,0x5A, nLo,nHi, r,g,b × n]  (n = LED count, uint16 LE)
//   stderr : log lines; lines beginning "ERROR:" are surfaced to the user;
//            "STATE:asleep" / "STATE:awake" report the selected display's power
//            state so the caller can fade the strip out/in around it
//   argv   : "--list" prints a JSON array of displays to stdout and exits
//
// Requires macOS 12.3+ (ScreenCaptureKit) and Screen Recording permission.

import Foundation
import CoreGraphics
import CoreVideo
import CoreMedia

#if canImport(ScreenCaptureKit)
import ScreenCaptureKit
#endif

// ── stdout/stderr helpers (only binary frames go to stdout) ────────────────
let stdoutHandle = FileHandle.standardOutput
let stderrHandle = FileHandle.standardError
func logLine(_ s: String) { stderrHandle.write((s + "\n").data(using: .utf8)!) }
func errLine(_ s: String) { stderrHandle.write(("ERROR:" + s + "\n").data(using: .utf8)!) }

// ── Segment / sampling parameters, shared with the capture callback ────────
struct Segment { var from: Int; var to: Int; var reverse: Bool }

final class Params {
    private let lock = NSLock()
    private var _ledCount = 60
    private var _edge = 0.06
    private var _fps = 30
    private var _displayIndex = 1
    private var _segments: [String: Segment] = [
        "left": Segment(from: 1, to: 17, reverse: false),
        "top": Segment(from: 18, to: 46, reverse: false),
        "right": Segment(from: 47, to: 60, reverse: false),
    ]

    var ledCount: Int { lock.lock(); defer { lock.unlock() }; return _ledCount }
    var edge: Double { lock.lock(); defer { lock.unlock() }; return _edge }
    var fps: Int { lock.lock(); defer { lock.unlock() }; return _fps }
    var displayIndex: Int { lock.lock(); defer { lock.unlock() }; return _displayIndex }
    var segments: [String: Segment] { lock.lock(); defer { lock.unlock() }; return _segments }

    /// Apply a decoded JSON config. Returns true if the display or fps changed
    /// (i.e. the stream must be rebuilt).
    func apply(_ json: [String: Any]) -> Bool {
        lock.lock(); defer { lock.unlock() }
        var restart = false
        if let n = json["ledCount"] as? Int { _ledCount = max(1, min(253, n)) }
        if let e = json["edge"] as? Double { _edge = max(0.005, min(0.5, e)) }
        if let f = json["fps"] as? Int, f != _fps { _fps = max(1, min(120, f)); restart = true }
        if let d = json["displayIndex"] as? Int, d != _displayIndex { _displayIndex = max(1, d); restart = true }
        if let segs = json["segments"] as? [String: Any] {
            for key in ["left", "top", "right"] {
                if let s = segs[key] as? [String: Any] {
                    let from = (s["from"] as? Int) ?? _segments[key]?.from ?? 1
                    let to = (s["to"] as? Int) ?? _segments[key]?.to ?? 1
                    let rev = (s["reverse"] as? Bool) ?? _segments[key]?.reverse ?? false
                    _segments[key] = Segment(from: from, to: to, reverse: rev)
                }
            }
        }
        return restart
    }
}

let params = Params()

// ── Edge averaging over a locked BGRA buffer ───────────────────────────────
// Mirrors the JS reference sampler: sub-sample each region on a ~12×12 grid.
@inline(__always)
func avgRegion(_ base: UnsafePointer<UInt8>, _ bpr: Int, _ w: Int, _ h: Int,
               _ rx0: Double, _ ry0: Double, _ rx1: Double, _ ry1: Double) -> (UInt8, UInt8, UInt8) {
    var x0 = max(0, min(w - 1, Int(rx0.rounded())))
    let x1 = max(x0 + 1, min(w, Int(rx1.rounded())))
    var y0 = max(0, min(h - 1, Int(ry0.rounded())))
    let y1 = max(y0 + 1, min(h, Int(ry1.rounded())))
    if x0 >= x1 { x0 = x1 - 1 }
    if y0 >= y1 { y0 = y1 - 1 }
    let stepX = max(1, (x1 - x0) / 12)
    let stepY = max(1, (y1 - y0) / 12)
    var r = 0, g = 0, b = 0, count = 0
    var y = y0
    while y < y1 {
        let row = base + y * bpr
        var x = x0
        while x < x1 {
            let p = row + x * 4        // BGRA
            b += Int(p[0]); g += Int(p[1]); r += Int(p[2])
            count += 1
            x += stepX
        }
        y += stepY
    }
    if count == 0 { return (0, 0, 0) }
    return (UInt8(r / count), UInt8(g / count), UInt8(b / count))
}

func fillSegment(_ leds: inout [(UInt8, UInt8, UInt8)], _ n: Int, _ seg: Segment,
                 _ sampleAt: (Double, Int) -> (UInt8, UInt8, UInt8)) {
    let count = seg.to - seg.from + 1
    if count <= 0 { return }
    for i in 0..<count {
        let t = count == 1 ? 0.0 : Double(i) / Double(count - 1)
        let logical = seg.reverse ? (seg.to - i) : (seg.from + i)  // 1-based
        let idx = logical - 1
        if idx >= 0 && idx < n { leds[idx] = sampleAt(t, count) }
    }
}

func sampleFrame(_ base: UnsafePointer<UInt8>, _ bpr: Int, _ w: Int, _ h: Int) -> [(UInt8, UInt8, UInt8)] {
    let n = params.ledCount
    let segs = params.segments
    var leds = [(UInt8, UInt8, UInt8)](repeating: (0, 0, 0), count: n)
    let edge = Double(max(4, Int(Double(min(w, h)) * params.edge)))
    let dw = Double(w), dh = Double(h)

    if let s = segs["left"] {
        fillSegment(&leds, n, s) { t, count in
            let y = dh - t * dh
            return avgRegion(base, bpr, w, h, 0, y - dh / Double(count), edge, y)
        }
    }
    if let s = segs["top"] {
        fillSegment(&leds, n, s) { t, count in
            let x = t * dw
            return avgRegion(base, bpr, w, h, x, 0, x + dw / Double(count), edge)
        }
    }
    if let s = segs["right"] {
        fillSegment(&leds, n, s) { t, count in
            let y = t * dh
            return avgRegion(base, bpr, w, h, dw - edge, y, dw, y + dh / Double(count))
        }
    }
    return leds
}

func emitFrame(_ leds: [(UInt8, UInt8, UInt8)]) {
    let n = leds.count
    var out = [UInt8](repeating: 0, count: 4 + n * 3)
    out[0] = 0xA5; out[1] = 0x5A
    out[2] = UInt8(n & 0xFF); out[3] = UInt8((n >> 8) & 0xFF)
    for i in 0..<n {
        out[4 + i * 3] = leds[i].0
        out[4 + i * 3 + 1] = leds[i].1
        out[4 + i * 3 + 2] = leds[i].2
    }
    stdoutHandle.write(Data(out))
}

// ── ScreenCaptureKit capture ───────────────────────────────────────────────
// Primary path: a pushed SCStream (lowest latency, ~1 vsync). The OS can kill
// a long-lived stream at any time (display sleep/reconfig, TCC re-checks) —
// that's not fatal here: the stream auto-restarts with backoff, and if it
// keeps dying we degrade to SCScreenshotManager polling (macOS 14+): the same
// GPU-downscaled SCK pipeline, but one-shot calls with no persistent stream
// for the system to stop.
#if canImport(ScreenCaptureKit)
@available(macOS 12.3, *)
final class Capture: NSObject, SCStreamOutput, SCStreamDelegate {
    var stream: SCStream?
    var displays: [SCDisplay] = []
    let queue = DispatchQueue(label: "screensync.capture")
    var restartAttempts = 0
    var usePolling = false
    var pollTimer: DispatchSourceTimer?
    // SCScreenshotManager.captureImage allocates a fresh WindowServer IOSurface
    // per call (unlike the pushed stream, which reuses a small pool) — firing
    // it faster than each call actually completes piles up outstanding
    // surfaces and can trip WindowServer's own internal abort guard. Never let
    // two calls be in flight, and never poll faster than this regardless of
    // the user's configured fps (that's meant for the cheap pushed-stream path).
    var pollInFlight = false
    let pollFpsCap = 10.0

    // Pause capture entirely while the target display is asleep — captures
    // taken right around sleep/wake are exactly the ones prone to stacking up
    // (GPU/compositor busy, display reconfiguring), and there's nothing useful
    // to sample from a blanked screen anyway. Also the fade-out/fade-in signal
    // for the caller (see stderr protocol note above).
    var displayAsleep = false
    var sleepWatchTimer: DispatchSourceTimer?

    func orderedDisplays(_ all: [SCDisplay]) -> [SCDisplay] {
        let mainID = CGMainDisplayID()
        return all.sorted { a, b in
            if a.displayID == mainID { return true }
            if b.displayID == mainID { return false }
            return a.displayID < b.displayID
        }
    }

    func currentDisplay() -> SCDisplay? {
        guard !displays.isEmpty else { return nil }
        let idx = min(max(1, params.displayIndex), displays.count) - 1
        return displays[idx]
    }

    func smallConfig(for display: SCDisplay) -> SCStreamConfiguration {
        let config = SCStreamConfiguration()
        // Small output — GPU downscales before the CPU ever sees pixels. Keep the
        // display's aspect ratio so edge geometry stays correct.
        let targetW = 192
        let aspect = Double(display.height) / Double(max(1, display.width))
        config.width = targetW
        config.height = max(2, Int(Double(targetW) * aspect))
        config.pixelFormat = kCVPixelFormatType_32BGRA
        config.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(max(1, params.fps)))
        config.queueDepth = 3
        config.showsCursor = false
        config.colorSpaceName = CGColorSpace.sRGB
        return config
    }

    func start() {
        // Surface the permission state explicitly — without it SCShareableContent
        // fails (or silently yields nothing) and the user just sees a dead toggle.
        // CGRequestScreenCaptureAccess also registers the app in the TCC list and
        // triggers the system prompt on first use.
        if !CGPreflightScreenCaptureAccess() {
            _ = CGRequestScreenCaptureAccess()
            errLine("Screen Recording permission not granted — enable it for this app in System Settings → Privacy & Security → Screen Recording, then restart the app.")
        }
        startSleepWatch()
        refetchAndRebuild()
    }

    // ── Display sleep/wake watch ────────────────────────────────────────────
    func startSleepWatch() {
        sleepWatchTimer?.cancel()
        let t = DispatchSource.makeTimerSource(queue: DispatchQueue.main)
        t.schedule(deadline: .now() + 0.5, repeating: 0.5)
        t.setEventHandler { [weak self] in self?.checkSleepState() }
        t.resume()
        sleepWatchTimer = t
    }

    func checkSleepState() {
        guard let display = currentDisplay() else { return }
        let asleep = CGDisplayIsAsleep(display.displayID) != 0
        if asleep == displayAsleep { return }
        displayAsleep = asleep
        if asleep {
            logLine("STATE:asleep")
            if let s = stream { s.stopCapture { _ in }; stream = nil }
            pollTimer?.cancel(); pollTimer = nil
        } else {
            logLine("STATE:awake")
            restartAttempts = 0
            refetchAndRebuild()
        }
    }

    func refetchAndRebuild() {
        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { [weak self] content, err in
            guard let self = self else { return }
            if let err = err {
                errLine("shareable content: \(err.localizedDescription)")
                DispatchQueue.main.async { self.scheduleRestart() }
                return
            }
            guard let content = content, !content.displays.isEmpty else {
                errLine("no displays available (permission missing?)")
                DispatchQueue.main.async { self.scheduleRestart() }
                return
            }
            self.displays = self.orderedDisplays(content.displays)
            DispatchQueue.main.async { self.rebuild() }
        }
    }

    /// The stream died or couldn't start. Retry with backoff; after repeated
    /// failures switch to screenshot polling, which has no stream to kill.
    func scheduleRestart() {
        restartAttempts += 1
        if restartAttempts >= 3 {
            if #available(macOS 14.0, *) {
                logLine("stream keeps stopping — switching to screenshot-polling mode")
                usePolling = true
                startPolling()
                return
            }
        }
        let delay = min(5.0, Double(restartAttempts)) // 1s, 2s, … cap 5s
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            self?.refetchAndRebuild()
        }
    }

    func rebuild() {
        // A config line can arrive (and request a rebuild) before the display
        // list exists — never index into an empty array; the content callback
        // rebuilds once displays are known.
        guard let display = currentDisplay() else { return }
        // The sleep watch owns start/stop while asleep — a stray restart
        // (e.g. a backoff timer that was already in flight) must not race it.
        guard !displayAsleep else { return }
        if usePolling {
            if #available(macOS 14.0, *) { startPolling() }
            return
        }
        let filter = SCContentFilter(display: display, excludingWindows: [])
        let config = smallConfig(for: display)

        // Tear down any existing stream before creating the new one.
        if let old = stream {
            old.stopCapture { _ in }
            stream = nil
        }

        let s = SCStream(filter: filter, configuration: config, delegate: self)
        do {
            try s.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
        } catch {
            errLine("addStreamOutput: \(error.localizedDescription)")
            scheduleRestart()
            return
        }
        s.startCapture { [weak self] err in
            if let err = err {
                errLine("startCapture: \(err.localizedDescription)")
                DispatchQueue.main.async { self?.scheduleRestart() }
            } else {
                logLine("capture started on display \(display.displayID) (\(config.width)x\(config.height) @ \(params.fps)fps)")
            }
        }
        stream = s
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        errLine("stream stopped (\(error.localizedDescription)) — restarting")
        DispatchQueue.main.async { [weak self] in
            self?.stream = nil
            self?.scheduleRestart()
        }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen else { return }
        guard sampleBuffer.isValid, let pb = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        // Skip non-"complete" frames (SCK marks blank/idle frames as not complete).
        if let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
           let statusRaw = attachments.first?[.status] as? Int,
           let status = SCFrameStatus(rawValue: statusRaw), status != .complete {
            return
        }
        restartAttempts = 0 // healthy again
        CVPixelBufferLockBaseAddress(pb, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(pb) else { return }
        let w = CVPixelBufferGetWidth(pb)
        let h = CVPixelBufferGetHeight(pb)
        let bpr = CVPixelBufferGetBytesPerRow(pb)
        let ptr = base.assumingMemoryBound(to: UInt8.self)
        let leds = sampleFrame(ptr, bpr, w, h)
        emitFrame(leds)
    }

    // ── Screenshot-polling fallback (macOS 14+) ────────────────────────────
    @available(macOS 14.0, *)
    func startPolling() {
        if let old = stream { old.stopCapture { _ in }; stream = nil }
        pollTimer?.cancel()
        pollInFlight = false
        let effectiveFps = min(Double(max(1, params.fps)), pollFpsCap)
        let t = DispatchSource.makeTimerSource(queue: queue)
        t.schedule(deadline: .now(), repeating: 1.0 / effectiveFps)
        t.setEventHandler { [weak self] in self?.pollOnce() }
        t.resume()
        pollTimer = t
        logLine("screenshot polling active @ \(effectiveFps)fps (capped from \(params.fps)fps)")
    }

    @available(macOS 14.0, *)
    func pollOnce() {
        // Never let calls stack: each is a fresh IOSurface allocation, and a
        // slow/backed-up completion (busy GPU, display reconfiguring) must
        // skip ticks rather than pile more requests on top.
        guard !pollInFlight, !displayAsleep, let display = currentDisplay() else { return }
        pollInFlight = true
        let filter = SCContentFilter(display: display, excludingWindows: [])
        let config = smallConfig(for: display)
        SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) { [weak self] image, err in
            // Completion runs on an unspecified queue — hop back onto `queue`
            // (where pollInFlight is otherwise only ever touched) rather than
            // mutate it from whatever thread SCK calls back on.
            self?.queue.async { self?.pollInFlight = false }
            if let err = err { errLine("screenshot: \(err.localizedDescription)"); return }
            guard let image = image else { return }
            let w = image.width, h = image.height
            let bpr = w * 4
            guard let cs = CGColorSpace(name: CGColorSpace.sRGB),
                  let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8,
                                      bytesPerRow: bpr, space: cs,
                                      // BGRA little-endian — same memory layout the stream path samples
                                      bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
            else { return }
            ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
            guard let base = ctx.data else { return }
            let ptr = base.assumingMemoryBound(to: UInt8.self)
            let leds = sampleFrame(ptr, bpr, w, h)
            emitFrame(leds)
        }
    }
}
#endif

// ── --list mode ────────────────────────────────────────────────────────────
func runList() {
    #if canImport(ScreenCaptureKit)
    if #available(macOS 12.3, *) {
        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { content, err in
            var arr: [[String: Any]] = []
            if let content = content {
                let mainID = CGMainDisplayID()
                let ordered = content.displays.sorted { a, b in
                    if a.displayID == mainID { return true }
                    if b.displayID == mainID { return false }
                    return a.displayID < b.displayID
                }
                for (i, d) in ordered.enumerated() {
                    arr.append([
                        "index": i + 1,
                        "name": "Display \(i + 1)",
                        "main": d.displayID == mainID,
                        "pointsWidth": d.width,
                        "pointsHeight": d.height,
                        "displayID": Int(d.displayID),
                    ])
                }
            }
            if let data = try? JSONSerialization.data(withJSONObject: arr), let s = String(data: data, encoding: .utf8) {
                print(s)
            } else { print("[]") }
            exit(0)
        }
        dispatchMain()
    } else {
        print("[]"); exit(0)
    }
    #else
    print("[]"); exit(0)
    #endif
}

// ── stdin config reader (background thread) ────────────────────────────────
func startStdinReader(_ onRebuild: @escaping () -> Void) {
    Thread.detachNewThread {
        while let line = readLine(strippingNewline: true) {
            guard let data = line.data(using: .utf8),
                  let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { continue }
            let restart = params.apply(json)
            if restart { onRebuild() }
        }
        // stdin closed → parent went away; exit cleanly.
        exit(0)
    }
}

// ── main ───────────────────────────────────────────────────────────────────
if CommandLine.arguments.contains("--list") {
    runList()
} else {
    #if canImport(ScreenCaptureKit)
    if #available(macOS 12.3, *) {
        let capture = Capture()
        if CommandLine.arguments.contains("--poll") { capture.usePolling = true } // force fallback mode (testing)
        startStdinReader { DispatchQueue.main.async { capture.rebuild() } }
        capture.start()
        dispatchMain()
    } else {
        errLine("ScreenCaptureKit requires macOS 12.3 or later.")
        exit(1)
    }
    #else
    errLine("Built without ScreenCaptureKit.")
    exit(1)
    #endif
}
