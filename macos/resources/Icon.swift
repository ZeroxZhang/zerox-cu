import AppKit

// 坐标基准为 1024 × 1024，原点在左上。逐个尺寸绘制，避免多次采样吞掉细线。
let space = CGColorSpace(name: CGColorSpace.sRGB)!
func gray(_ brightness: CGFloat, _ alpha: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: brightness, green: brightness, blue: brightness, alpha: alpha)
}
func fade(_ a: CGColor, _ b: CGColor) -> CGGradient {
    CGGradient(colorsSpace: space, colors: [a,b] as CFArray, locations: [0,1])!
}

func tile(_ inset: CGFloat = 0) -> CGPath {
    let lo = 100 + inset, hi = 1024 - lo
    let r = 255 - inset
    let k = r * 0.30
    let p = CGMutablePath()
    p.move(to: .init(x:lo+r, y:lo))
    p.addLine(to: .init(x:hi-r, y:lo))
    p.addCurve(to: .init(x:hi, y:lo+r), control1: .init(x:hi-k, y:lo), control2: .init(x:hi, y:lo+k))
    p.addLine(to: .init(x:hi, y:hi-r))
    p.addCurve(to: .init(x:hi-r, y:hi), control1: .init(x:hi, y:hi-k), control2: .init(x:hi-k, y:hi))
    p.addLine(to: .init(x:lo+r, y:hi))
    p.addCurve(to: .init(x:lo, y:hi-r), control1: .init(x:lo+k, y:hi), control2: .init(x:lo, y:hi-k))
    p.addLine(to: .init(x:lo, y:lo+r))
    p.addCurve(to: .init(x:lo+r, y:lo), control1: .init(x:lo, y:lo+k), control2: .init(x:lo+k, y:lo))
    p.closeSubpath()
    return p
}

func indicator(_ c: CGContext, pixels: Int) {
    let r: CGFloat = pixels <= 16 ? 62 : pixels <= 32 ? 50 : pixels <= 64 ? 43 : 37
    let center = CGPoint(x:768, y:256)
    let frame = CGRect(x:center.x-r, y:center.y-r, width:2*r, height:2*r)
    let green = CGColor(srgbRed:0.26, green:0.96, blue:0.48, alpha:1)
    c.saveGState()
    if pixels > 32 {
        c.drawRadialGradient(fade(green.copy(alpha:0.25)!,green.copy(alpha:0)!),
                             startCenter:center, startRadius:r*0.55, endCenter:center, endRadius:r*2.4, options:[])
        c.setFillColor(gray(0.03))
        c.fillEllipse(in:frame.insetBy(dx:-r*0.2,dy:-r*0.2))
        c.addEllipse(in:frame)
        c.clip()
        let light = CGColor(srgbRed:0.44, green:1, blue:0.58, alpha:1)
        let edge = CGColor(srgbRed:0.15, green:0.86, blue:0.39, alpha:1)
        c.drawRadialGradient(fade(light,edge),startCenter:.init(x:center.x-r*0.2,y:center.y-r*0.38),
                             startRadius:0,endCenter:center,endRadius:r*1.12,options:[.drawsAfterEndLocation])
    } else {
        c.setFillColor(green)
        c.fillEllipse(in:frame)
    }
    c.restoreGState()
}

func paint(_ pixels: Int, to file: URL) throws {
    let c = CGContext(data:nil, width:pixels, height:pixels, bitsPerComponent:8, bytesPerRow:pixels*4,
                      space:space, bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
    let scale = CGFloat(pixels) / 1024
    let small = pixels <= 32
    let tiny = pixels <= 16
    c.translateBy(x:0, y:CGFloat(pixels))
    c.scaleBy(x:scale, y:-scale)
    c.setLineJoin(.round)
    c.setLineCap(.round)

    let base = tile()
    c.saveGState()
    c.setShadow(offset:CGSize(width:0,height:-12*scale), blur:20*scale, color:gray(0,0.28))
    c.addPath(base)
    c.setFillColor(gray(0.08))
    c.fillPath()
    c.restoreGState()
    c.saveGState()
    c.addPath(base)
    c.clip()
    c.drawLinearGradient(fade(gray(0.20),gray(0.035)), start:.init(x:320,y:85),end:.init(x:640,y:928),
                         options:[.drawsBeforeStartLocation,.drawsAfterEndLocation])
    if !small {
        c.addPath(tile(5))
        c.setLineWidth(7)
        c.replacePathWithStrokedPath()
        c.clip()
        c.drawLinearGradient(fade(gray(1,0.26),gray(1,0.07)), start:.init(x:512,y:96),end:.init(x:512,y:928),options:[])
    }
    c.restoreGState()

    // 两组相对的取景框共用同一条基线。小于 32 像素时去掉短刻线。
    let corner: CGFloat = tiny ? 224 : small ? 240 : 244
    let lineWidth: CGFloat = tiny ? 57 : small ? 34 : 28
    for turn in 0...1 {
        c.saveGState()
        if turn == 1 {
            c.translateBy(x:1024, y:1024)
            c.scaleBy(x:-1, y:-1)
        }
        c.move(to:.init(x:corner,y:476))
        c.addArc(tangent1End:.init(x:corner,y:corner),tangent2End:.init(x:480,y:corner),radius:48)
        c.addLine(to:.init(x:480,y:corner))
        c.setLineWidth(lineWidth)
        c.setStrokeColor(gray(small ? 0.73 : 0.65))
        c.strokePath()
        if !tiny {
            c.move(to:.init(x:563,y:corner))
            c.addLine(to:.init(x:630,y:corner))
            c.setStrokeColor(gray(small ? 0.56 : 0.42))
            c.strokePath()
        }
        c.restoreGState()
    }

    // Z 的两处折角和端点有不同曲率，对齐相邻的水平线。
    let left: CGFloat = tiny ? 325 : 338
    let top: CGFloat = small ? 352 : 356
    let right = 1024 - left, bottom = 1024 - top
    c.move(to:.init(x:left,y:top))
    c.addArc(tangent1End:.init(x:right,y:top),tangent2End:.init(x:left,y:bottom),radius:10)
    c.addArc(tangent1End:.init(x:left,y:bottom),tangent2End:.init(x:right,y:bottom),radius:10)
    c.addLine(to:.init(x:right,y:bottom))
    c.setLineWidth(tiny ? 92 : small ? 73 : 60)
    c.setStrokeColor(gray(0.985))
    c.strokePath()
    indicator(c, pixels:pixels)

    let raster = NSBitmapImageRep(cgImage:c.makeImage()!)
    try raster.representation(using:.png,properties:[:])!.write(to:file)
}

let dest = URL(fileURLWithPath:CommandLine.arguments[1], isDirectory:true)
for n in [16,32,128,256,512] {
    for factor in [1,2] {
        let filename = "icon_\(n)x\(n)" + (factor == 2 ? "@2x" : "") + ".png"
        try paint(n * factor, to:dest.appendingPathComponent(filename))
    }
}
