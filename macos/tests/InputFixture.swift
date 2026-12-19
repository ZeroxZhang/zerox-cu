import AppKit

@MainActor final class ProbeButton: NSButton {
    var rightClicks = 0
    override func rightMouseDown(with event: NSEvent) { rightClicks += 1 }
}

// 自检专用的后台窗口。仅比较指针、前台进程和剪贴板变化次数，不记录它们的原始值。
@MainActor final class Fixture: NSObject, NSApplicationDelegate {
    let window = NSWindow(contentRect: NSRect(x: 40, y: 100, width: 350, height: 130),
                          styleMask: [.titled], backing: .buffered, defer: false)
    let field = NSTextField(frame: NSRect(x: 24, y: 77, width: 300, height: 25))
    let button = ProbeButton(frame: NSRect(x: 20, y: 18, width: 170, height: 35))
    let receipt = NSTextField(labelWithString: "")
    var clicks = 0
    var activated = false
    var tookFront = false
    var frontChanged = false
    var cursor = NSEvent.mouseLocation
    var pointer = CGEvent(source: nil)?.location
    var movements = [UInt32]()
    func pointerCounts() -> [UInt32] {
        // 系统把按住鼠标键时的移动单独记为拖动。
        let types: [CGEventType] = [.mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged,
            .leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp, .otherMouseDown, .otherMouseUp]
        return types.map { CGEventSource.counterForEventType(.hidSystemState, eventType: $0) }
    }
    var front = NSWorkspace.shared.frontmostApplication?.processIdentifier
    var changes = NSPasteboard.general.changeCount

    func applicationDidFinishLaunching(_ notification: Notification) {
        window.title = "zerox-cu input fixture"
        field.setAccessibilityLabel("Probe field")
        field.stringValue = "initial"
        button.title = "Probe button"
        button.target = self
        button.action = #selector(clicked)
        window.contentView?.addSubview(field)
        window.contentView?.addSubview(button)
        if CommandLine.arguments.contains("--agent") {
            receipt.frame = NSRect(x: 200, y: 22, width: 135, height: 25)
            receipt.stringValue = "Not yet"
            receipt.setAccessibilityLabel("Receipt")
            window.contentView?.addSubview(receipt)
        }
        window.orderBack(nil)
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(changed(_:)),
            name: NSWorkspace.didActivateApplicationNotification, object: nil)
        send(["window_id": window.windowNumber, "pid": ProcessInfo.processInfo.processIdentifier])
        DispatchQueue.global().async {
            while let command = readLine() {
                DispatchQueue.main.async { self.command(command) }
            }
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        // Cua 可能仅向目标进程发送 AppKit 激活事件。另行核实系统前台是否真的发生变化。
        activated = true
        if NSWorkspace.shared.frontmostApplication?.processIdentifier == ProcessInfo.processInfo.processIdentifier {
            tookFront = true
        }
    }

    @objc func changed(_ notification: Notification) {
        frontChanged = true
        let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
        if app?.processIdentifier == ProcessInfo.processInfo.processIdentifier { tookFront = true }
    }

    @objc func clicked() {
        clicks += 1
        if receipt.superview != nil { receipt.stringValue = String(Int.random(in: 100000...999999)) }
    }

    func command(_ value: String) {
        if value == "begin" {
            cursor = NSEvent.mouseLocation
            pointer = CGEvent(source: nil)?.location
            movements = pointerCounts()
            front = NSWorkspace.shared.frontmostApplication?.processIdentifier
            changes = NSPasteboard.general.changeCount
            activated = NSApp.isActive
            tookFront = false
            frontChanged = false
        }
        send(["activated": activated, "tookFront": tookFront, "frontChanged": frontChanged,
              "frontUnchanged": front == NSWorkspace.shared.frontmostApplication?.processIdentifier,
              "cursorUnchanged": NSEvent.mouseLocation == cursor && pointer == CGEvent(source: nil)?.location,
              "pointerActivity": movements != pointerCounts(),
              "pasteboardUnchanged": changes == NSPasteboard.general.changeCount,
              "clicks": clicks, "receipt": receipt.stringValue, "rightClicks": button.rightClicks, "field": field.stringValue])
    }

    func send(_ result: [String: Any]) {
        var data = try! JSONSerialization.data(withJSONObject: result)
        data.append(10)
        FileHandle.standardOutput.write(data)
    }
}

@main struct InputFixture {
    @MainActor static func main() {
        let application = NSApplication.shared
        application.setActivationPolicy(.accessory)
        let delegate = Fixture()
        application.delegate = delegate
        withExtendedLifetime(delegate) { application.run() }
    }
}
