import Foundation
import ImageIO
import Vision
import CoreText

func recognize(_ image: CGImage) throws -> [VNRecognizedTextObservation] {
    let request = VNRecognizeTextRequest()
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    request.usesLanguageCorrection = false
    request.recognitionLevel = .accurate
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    return request.results ?? []
}

// 首次启动 Vision 可能需要生成本机缓存。在后台只用内存中的示例字样预热，不接触桌面。
if CommandLine.arguments.dropFirst().first == "--warm" {
    if let ctx = CGContext(data: nil, width: 320, height: 120, bitsPerComponent: 8, bytesPerRow: 320,
                           space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) {
        ctx.setFillColor(gray: 1, alpha: 1)
        ctx.fill(CGRect(x: 0, y: 0, width: 320, height: 120))
        let font = CTFontCreateWithName("PingFangSC-Regular" as CFString, 28, nil)
        let label = NSAttributedString(string: "识别  zerox-cu  123", attributes: [
            NSAttributedString.Key(kCTFontAttributeName as String): font
        ])
        ctx.textPosition = CGPoint(x: 16, y: 42)
        CTLineDraw(CTLineCreateWithAttributedString(label), ctx)
        if let frame = ctx.makeImage() { _ = try? recognize(frame) }
    }
    exit(0)
}

// 仅接收 Cua 已读取的窗口像素。不枚举窗口，不自行截屏，不持久化图片或文字。
func analyze(_ line: String) throws -> Data {
    let ocr = line.first == "t"
    guard (ocr || line.first == "g"), line.utf8.count <= 16 * 1024 * 1024,
          let bytes = Data(base64Encoded: String(line.dropFirst())),
          let source = CGImageSourceCreateWithData(bytes as CFData, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
          image.width <= 4096, image.height <= 4096 else { return Data("{}".utf8) }
    let w = image.width, h = image.height
    let cols = 32, rows = 48
    var pixels = [UInt8](repeating: 0, count: cols * rows)
    let ok = pixels.withUnsafeMutableBytes { raw in
        guard let ctx = CGContext(data: raw.baseAddress, width: cols, height: rows, bitsPerComponent: 8,
            bytesPerRow: cols, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)
        else { return false }
        ctx.interpolationQuality = .medium
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: cols, height: rows))
        return true
    }
    guard ok else { return Data("{}".utf8) }
    var result: [String: Any] = ["width": w, "height": h, "grid": Data(pixels).base64EncodedString()]
    if ocr {
        result["lines"] = try recognize(image).prefix(250).compactMap { observation -> [String: Any]? in
            guard let best = observation.topCandidates(1).first else { return nil }
            let b = observation.boundingBox
            return ["text": best.string, "confidence": best.confidence,
                    "x": Int((b.midX * Double(w)).rounded()), "y": Int(((1-b.midY) * Double(h)).rounded()),
                    "w": Int((b.width * Double(w)).rounded()), "h": Int((b.height * Double(h)).rounded())]
        }
    }
    return try JSONSerialization.data(withJSONObject: result)
}

while let line = readLine() {
    autoreleasepool {
        var result = (try? analyze(line)) ?? Data("{}".utf8)
        result.append(10)
        FileHandle.standardOutput.write(result)
    }
}
