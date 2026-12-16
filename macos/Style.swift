import SwiftUI
import AppKit

// 独立 Command Line Tools 不带 SwiftUI 宏插件，显式选用系统的属性包装器。
typealias LocalState<Value> = SwiftUI.State<Value>

extension Color {
    static let ink = Color.primary.opacity(0.90)
    static let stroke = Color.primary.opacity(0.105)
    static let tintBase = Color.primary.opacity(0.038)
    static let surface = Color(nsColor: .textBackgroundColor)
    static let page = Color(nsColor: .controlBackgroundColor)
    static let subtle = Color.secondary.opacity(0.84)
    private static func adaptive(_ day: NSColor, _ night: NSColor) -> Color {
        Color(nsColor: NSColor(name: nil) { appearance in
            appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? night : day
        })
    }
    static let brand = adaptive(NSColor(white: 0.09, alpha: 1), NSColor(white: 0.93, alpha: 1))
    static let onBrand = adaptive(.white, NSColor(white: 0.07, alpha: 1))
    static let success = adaptive(NSColor(srgbRed: 0.03, green: 0.51, blue: 0.24, alpha: 1),
                                  NSColor(srgbRed: 0.28, green: 0.91, blue: 0.49, alpha: 1))
    static let indicator = adaptive(NSColor(srgbRed: 0.07, green: 0.73, blue: 0.31, alpha: 1),
                                    NSColor(srgbRed: 0.32, green: 0.97, blue: 0.51, alpha: 1))
}

struct SoftButton: ButtonStyle {
    var fill: Color = .clear
    var radius: CGFloat = 8
    @Environment(\.isEnabled) private var enabled
    @LocalState private var hover = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .background(fill)
            .background(Color.primary.opacity(configuration.isPressed ? 0.12 : hover && enabled ? 0.06 : 0))
            .clipShape(RoundedRectangle(cornerRadius: radius))
            .opacity(enabled ? 1 : 0.46)
            .onHover { hover = $0 }
            .animation(.easeOut(duration: 0.14), value: hover)
    }
}

struct CallToAction: ButtonStyle {
    var destructive = false
    @LocalState private var hover = false
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        let fill: Color = destructive ? .red : .brand
        return configuration.label
            .font(.system(size: 14, weight: .semibold))
            .padding(.horizontal, 19).frame(height: 39)
            .foregroundStyle(destructive ? Color.white : Color.onBrand)
            .contentShape(Rectangle())
            .background(fill)
            .overlay((destructive ? Color.white : Color.onBrand).opacity(configuration.isPressed ? 0.21 : hover && enabled ? 0.08 : 0))
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .shadow(color: (destructive ? .red : Color.black).opacity(enabled ? 0.13 : 0), radius: 5, y: 3)
            .opacity(enabled ? 1 : 0.46)
            .onHover { hover = $0 }
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

struct CircleMark: View {
    let symbol: String
    let color: Color
    var size: CGFloat = 34
    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: size * 0.47, weight: .medium))
            .foregroundStyle(color)
            .frame(width: size, height: size)
            .background(color.opacity(0.105), in: RoundedRectangle(cornerRadius: size * 0.29))
    }
}

struct MacBackdrop: NSViewRepresentable {
    func makeNSView(context: Context) -> NSVisualEffectView {
        let material = NSVisualEffectView()
        material.material = .sidebar
        material.blendingMode = .behindWindow
        material.state = .active
        return material
    }
    func updateNSView(_ nsView: NSVisualEffectView, context: Context) {}
}

struct TitleRegion: NSViewRepresentable {
    final class DragView: NSView {
        override var mouseDownCanMoveWindow: Bool { true }
        override func mouseDown(with event: NSEvent) {
            if event.clickCount > 1 { window?.zoom(nil) } else { window?.performDrag(with: event) }
        }
    }
    func makeNSView(context: Context) -> DragView { DragView() }
    func updateNSView(_ nsView: DragView, context: Context) {}
}

struct StepIcon: View {
    var state: Outcome
    var body: some View {
        switch state {
        case .running, .stopping: ProgressView().controlSize(.small)
        case .success: Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.success)
        case .failed: Image(systemName: "exclamationmark.circle.fill").foregroundStyle(.orange)
        case .stopped: Image(systemName: "stop.circle").foregroundStyle(.secondary)
        }
    }
}

extension View {
    func panelStyle(_ padding: CGFloat = 18, radius: CGFloat = 16) -> some View {
        self.padding(padding)
            .background(Color.surface, in: RoundedRectangle(cornerRadius: radius))
            .overlay(RoundedRectangle(cornerRadius: radius).stroke(Color.stroke, lineWidth: 1))
    }
}
