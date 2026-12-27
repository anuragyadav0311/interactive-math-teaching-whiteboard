// Optional Apple Vision literal text extraction. No network, file input,
// configuration, confidence-based authority, or mathematical reconstruction.
import Foundation
import Vision

struct TextResult: Codable { let lines: [String] }
let input = FileHandle.standardInput.readDataToEndOfFile()
guard input.count >= 45 && input.count <= 1024 * 1024 else { exit(2) }
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
request.recognitionLanguages = ["en-US"]
do {
    try VNImageRequestHandler(data: input, options: [:]).perform([request])
    let observations = request.results ?? []
    // More than 8 lines is still only a refusal, never a partial answer.
    guard observations.count <= 8 else { exit(3) }
    let lines = observations.compactMap { $0.topCandidates(1).first?.string }
    guard lines.count == observations.count, lines.allSatisfy({ $0.utf8.count <= 1024 }) else { exit(3) }
    let data = try JSONEncoder().encode(TextResult(lines: lines))
    FileHandle.standardOutput.write(data)
} catch {
    // Do not leak source content or runtime diagnostics.
    exit(3)
}
