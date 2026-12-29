// Narrow, local text recognition for a user-selected screenshot. No path arguments.
import Foundation
import ImageIO
import Vision

let data = FileHandle.standardInput.readDataToEndOfFile()
guard data.count <= 3_600_000,
      let source = CGImageSourceCreateWithData(data as CFData, nil),
      let type = CGImageSourceGetType(source) as String?,
      ["public.png", "public.jpeg"].contains(type),
      let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = props[kCGImagePropertyPixelWidth] as? Int,
      let height = props[kCGImagePropertyPixelHeight] as? Int,
      (1...8000).contains(width), (1...8000).contains(height), width*height <= 16_000_000
else { exit(2) }

let request = VNRecognizeTextRequest()
request.recognitionLanguages = ["zh-Hans", "en-US"]
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
do {
    try VNImageRequestHandler(data: data).perform([request])
    var output: [[Any]] = []
    for obs in request.results ?? [] {
        if let result = obs.topCandidates(1).first {
            // Preserve column alignment. Only accept uncertain text as a label
            // (the parser requires exact matches). Never guess a missing number.
            let doubtful = result.confidence < 0.4 && result.string.contains(where: { $0.isNumber })
            let value = doubtful ? "?" : result.string
            let box = obs.boundingBox
            output.append([box.minX, 1-box.midY, box.height, value])
        }
    }
    let json = try JSONSerialization.data(withJSONObject: output)
    FileHandle.standardOutput.write(json)
} catch {
    exit(3)
}
