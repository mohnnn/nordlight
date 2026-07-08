// Nor Light app icon generator — draws the brand motif (an LED bar whose
// light blooms upward like an aurora) into a macOS rounded-square icon.
// Run via build-icon.sh; writes icon.png (1024×1024) next to itself.

import Foundation
import CoreGraphics
import ImageIO

let S = 1024
let cs = CGColorSpace(name: CGColorSpace.sRGB)!
let ctx = CGContext(data: nil, width: S, height: S, bitsPerComponent: 8,
                    bytesPerRow: 0, space: cs,
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!

func rgba(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat) -> CGColor {
    CGColor(colorSpace: cs, components: [r, g, b, a])!
}

ctx.clear(CGRect(x: 0, y: 0, width: S, height: S))

// macOS icon grid: ~824pt rounded square centered in 1024 with transparent margin
let inset: CGFloat = 100
let rect = CGRect(x: inset, y: inset, width: CGFloat(S) - inset * 2, height: CGFloat(S) - inset * 2)
let rounded = CGPath(roundedRect: rect, cornerWidth: 186, cornerHeight: 186, transform: nil)
ctx.saveGState()
ctx.addPath(rounded)
ctx.clip()

// deep-night background
let bg = CGGradient(colorsSpace: cs,
                    colors: [rgba(0.055, 0.06, 0.13, 1), rgba(0.016, 0.016, 0.045, 1)] as CFArray,
                    locations: [0, 1])!
ctx.drawLinearGradient(bg, start: CGPoint(x: 0, y: CGFloat(S)), end: CGPoint(x: 0, y: 0), options: [])

// aurora palette (northern-light teals/cyans → violet/pink)
let colors: [(CGFloat, CGFloat, CGFloat)] = [
    (0.22, 0.90, 0.69), // teal
    (0.31, 0.82, 1.00), // cyan
    (0.36, 0.55, 1.00), // blue
    (0.63, 0.42, 1.00), // violet
    (1.00, 0.42, 0.76), // pink
]
let n = colors.count
let barY: CGFloat = 315

// upward bloom: one soft radial glow per color, rising from the bar
for (i, c) in colors.enumerated() {
    let x = rect.minX + rect.width * (CGFloat(i) + 0.5) / CGFloat(n)
    let g = CGGradient(colorsSpace: cs,
                       colors: [rgba(c.0, c.1, c.2, 0.72), rgba(c.0, c.1, c.2, 0)] as CFArray,
                       locations: [0, 1])!
    ctx.drawRadialGradient(g,
        startCenter: CGPoint(x: x, y: barY + 30), startRadius: 0,
        endCenter: CGPoint(x: x, y: barY + 265), endRadius: 445,
        options: [])
}

// crisp LED bar: rounded cells, colors interpolated across the palette
func palColor(_ t: CGFloat) -> (CGFloat, CGFloat, CGFloat) {
    let pos = t * CGFloat(n - 1)
    let j = min(n - 2, Int(pos))
    let f = pos - CGFloat(j)
    let a = colors[j], b = colors[j + 1]
    return (a.0 + (b.0 - a.0) * f, a.1 + (b.1 - a.1) * f, a.2 + (b.2 - a.2) * f)
}
let cellN = 9
let barRect = CGRect(x: rect.minX + 98, y: barY - 36, width: rect.width - 196, height: 72)
let gap: CGFloat = 15
let cw = (barRect.width - gap * CGFloat(cellN - 1)) / CGFloat(cellN)
for i in 0..<cellN {
    let c = palColor(CGFloat(i) / CGFloat(cellN - 1))
    let cell = CGRect(x: barRect.minX + CGFloat(i) * (cw + gap), y: barRect.minY, width: cw, height: barRect.height)
    let p = CGPath(roundedRect: cell, cornerWidth: 19, cornerHeight: 19, transform: nil)
    ctx.saveGState()
    ctx.setShadow(offset: .zero, blur: 58, color: rgba(c.0, c.1, c.2, 0.95))
    ctx.addPath(p)
    ctx.setFillColor(rgba(c.0, c.1, c.2, 1))
    ctx.fillPath()
    ctx.restoreGState()
}

ctx.restoreGState()

let img = ctx.makeImage()!
let out = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "icon.png")
let dest = CGImageDestinationCreateWithURL(out as CFURL, "public.png" as CFString, 1, nil)!
CGImageDestinationAddImage(dest, img, nil)
CGImageDestinationFinalize(dest)
print("wrote \(out.path)")
