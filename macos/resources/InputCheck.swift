import AppKit
import CoreGraphics
import CryptoKit

// 只查询 HID 活动时间和前台进程，不注册监听器，也不读取键值、指针位置或剪贴板。
let events: [CGEventType] = [.keyDown, .keyUp, .flagsChanged, .leftMouseDown, .leftMouseUp,
    .rightMouseDown, .rightMouseUp, .otherMouseDown, .scrollWheel, .leftMouseDragged, .rightMouseDragged]
let buttons: [CGMouseButton] = [.left, .right, .center]

func check(_ pid: Int32) -> String {
    guard pid > 0 else { return "unknown" }
    // 让 AppKit 接收上次查询以来的激活变更。
    RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.001))
    guard let front = NSWorkspace.shared.frontmostApplication else { return "unknown" }
    if front.processIdentifier != pid { return "idle" }
    if buttons.contains(where: { CGEventSource.buttonState(.hidSystemState, button: $0) }) { return "busy" }
    let active = events.contains { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0) < 1.5 }
    return active ? "busy" : "idle"
}

// 按前后顺序读取这个浏览器的普通窗口。仅保留编号和位置，不读取窗口标题或页面内容。
func chromeWindows(_ pid: Int32) -> [(id: CGWindowID, frame: CGRect)] {
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
                                                kCGNullWindowID) as? [[String: Any]] else { return [] }
    return rows.compactMap { row in
        guard row[kCGWindowOwnerPID as String] as? Int32 == pid, row[kCGWindowLayer as String] as? Int == 0,
              let id = row[kCGWindowNumber as String] as? CGWindowID, id > 0,
              let bounds = row[kCGWindowBounds as String] as? NSDictionary,
              let rect = CGRect(dictionaryRepresentation: bounds), rect.width > 180, rect.height > 120 else { return nil }
        return (id, rect)
    }
}

// 用户在 Chrome 里点扩展时记下这扇窗口，之后不随其他窗口的前后顺序改变。
if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--chrome-window" {
    guard let pid = Int32(CommandLine.arguments[2]), pid > 1,
          let app = NSRunningApplication(processIdentifier: pid), !app.isTerminated, !app.isHidden,
          ["com.google.Chrome", "com.google.chrome.for.testing"].contains(app.bundleIdentifier ?? ""),
          let first = chromeWindows(pid).first else { exit(1) }
    print(first.id)
    exit(0)
}

// 只有本机网页适配器能构造这个请求。窗口和网页的位置均为屏幕点，允许副屏负坐标。
// 不启动或激活应用，不申请权限，不读取真实指针，不向系统事件流发送事件。
struct WebHover: Decodable {
    let pid: Int32
    let window: CGWindowID
    let bundle: String
    let addressHash: String
    let bounds: CGRect
    let page: CGRect
    let point: CGPoint
    let viaExtension: Bool?

    // 网页回读完毕后仍可能锁屏。新通道发送前再核实一次，不能只依赖前一帧。
    var locked: Bool {
        (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool == true
    }

    func matchesPage(focused: inout Bool) -> Bool {
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 0.35)
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(app, Float(point.x), Float(point.y), &hit) == .success else { return false }
        // 从实际命中的位置向上核实最外层文档。只在进程内比较摘要，不输出网址或文本。
        var url: URL?
        for _ in 0..<64 {
            guard let node = hit else { return false }
            var role: CFTypeRef?
            guard AXUIElementCopyAttributeValue(node, kAXRoleAttribute as CFString, &role) == .success else { return false }
            if role as? String == "AXWebArea" {
                var value: CFTypeRef?
                guard AXUIElementCopyAttributeValue(node, kAXURLAttribute as CFString, &value) == .success else { return false }
                url = value as? URL
            }
            if role as? String == "AXWindow" {
                guard let url else { return false }
                var current: CFTypeRef?
                focused = AXUIElementCopyAttributeValue(app, kAXFocusedWindowAttribute as CFString, &current) == .success &&
                    current.map { CFEqual($0, node) } == true
                return SHA256.hash(data: Data(url.absoluteString.utf8)).map { String(format: "%02x", $0) }.joined() == addressHash
            }
            var parent: CFTypeRef?
            guard AXUIElementCopyAttributeValue(node, kAXParentAttribute as CFString, &parent) == .success,
                  let parent, CFGetTypeID(parent) == AXUIElementGetTypeID() else { return false }
            hit = (parent as! AXUIElement)
        }
        return false
    }

    func send() -> String {
        guard pid > 0, window > 0, !page.isEmpty, bounds.contains(page), page.contains(point),
              ["com.google.Chrome", "com.google.chrome.for.testing"].contains(bundle),
              let app = NSRunningApplication(processIdentifier: pid), app.bundleIdentifier == bundle,
              !app.isTerminated, !app.isHidden else { return "changed" }
        if viaExtension == true {
            // 多个最大化窗口可以完全重叠。本机消息进程还会核对点扩展时绑定的窗口编号。
            guard chromeWindows(pid).contains(where: { $0.id == window && $0.frame == bounds }) else { return "changed" }
            if locked { return "locked" }
            return check(pid) == "idle" ? "ready" : "busy"
        }
        guard app.isActive else { return "inactive" }
        guard AXIsProcessTrusted(), CGPreflightPostEventAccess() else { return "permission" }
        var focused = false
        guard matchesPage(focused: &focused) else { return "changed" }
        guard focused else { return "inactive" }
        guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]],
              let top = rows.first(where: { row in
                  guard row[kCGWindowOwnerPID as String] as? Int32 == pid,
                        let rect = row[kCGWindowBounds as String] as? NSDictionary,
                        let frame = CGRect(dictionaryRepresentation: rect) else { return false }
                  return frame.contains(point)
              }), top[kCGWindowNumber as String] as? CGWindowID == window,
              top[kCGWindowLayer as String] as? Int == 0,
              let rect = top[kCGWindowBounds as String] as? NSDictionary,
              CGRect(dictionaryRepresentation: rect) == bounds,
              let event = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left)
        else { return "changed" }
        guard check(pid) == "idle" else { return "busy" }
        if locked { return "locked" }
        guard app.isActive else { return "inactive" }
        event.flags = []
        event.setIntegerValueField(.eventTargetUnixProcessID, value: Int64(pid))
        event.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(window))
        event.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(window))
        event.postToPid(pid)
        return "sent"
    }
}

while let line = readLine() {
    autoreleasepool {
        let result: String
        if let pid = Int32(line) { result = check(pid) }
        else if line.utf8.count < 1024, let hover = try? JSONDecoder().decode(WebHover.self, from: Data(line.utf8)) {
            result = hover.send()
        } else { result = "unknown" }
        FileHandle.standardOutput.write(Data((result + "\n").utf8))
    }
}
