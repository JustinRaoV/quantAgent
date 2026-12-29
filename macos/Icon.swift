// Build the app icon from the same vector mark as the browser UI.
import Cocoa

let file = URL(fileURLWithPath: CommandLine.arguments[1])
let output = URL(fileURLWithPath: CommandLine.arguments[2])
guard let mark = NSImage(contentsOf: file) else { fatalError("Invalid vector mark") }
for side in [16, 32, 128, 256, 512] {
  for scale in 1...2 {
    let n = side * scale
    let dim = CGFloat(n)
    let canvas = NSBitmapImageRep(
      bitmapDataPlanes: nil, pixelsWide: n, pixelsHigh: n,
      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
      colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: canvas)
    NSGraphicsContext.current?.imageInterpolation = .high
    let inset = (dim * 0.095).rounded()
    mark.draw(in: NSRect(x: inset, y: inset, width: dim - inset * 2, height: dim - inset * 2))
    NSGraphicsContext.restoreGraphicsState()
    let name = "icon_\(side)x\(side)" + (scale == 1 ? "" : "@2x") + ".png"
    try canvas.representation(using: .png, properties: [:])!.write(
      to: output.appendingPathComponent(name))
  }
}
