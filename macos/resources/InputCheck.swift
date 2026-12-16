import AppKit
import CoreGraphics

// 只查询 HID 活动时间和前台进程，不注册监听器，也不读取键值、指针位置或剪贴板。
let events: [CGEventType] = [.keyDown, .keyUp, .flagsChanged, .leftMouseDown, .leftMouseUp,
    .rightMouseDown, .rightMouseUp, .otherMouseDown, .scrollWheel, .leftMouseDragged, .rightMouseDragged]
let buttons: [CGMouseButton] = [.left, .right, .center]

func check(_ line: String) -> String {
    guard let pid = Int32(line), pid > 0 else { return "unknown" }
    // 让 AppKit 接收上次查询以来的激活变更。
    RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.001))
    guard let front = NSWorkspace.shared.frontmostApplication else { return "unknown" }
    if front.processIdentifier != pid { return "idle" }
    if buttons.contains(where: { CGEventSource.buttonState(.hidSystemState, button: $0) }) { return "busy" }
    let active = events.contains { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0) < 1.5 }
    return active ? "busy" : "idle"
}

while let line = readLine() {
    autoreleasepool {
        FileHandle.standardOutput.write(Data((check(line) + "\n").utf8))
    }
}
