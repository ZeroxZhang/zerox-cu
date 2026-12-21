import AppKit

// 仅当这个临时 Chrome for Testing 在前台时，才用测试窗口遮挡它。其他应用已在前台时保持原状。
guard let pid = Int32(CommandLine.arguments[1]), let target = NSRunningApplication(processIdentifier: pid),
      target.bundleIdentifier == "com.google.chrome.for.testing" else { exit(1) }
let app = NSApplication.shared
var cover: NSWindow?
if target.isActive {
    guard let list = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]],
          let row = list.first(where: { $0[kCGWindowOwnerPID as String] as? Int32 == pid && $0[kCGWindowLayer as String] as? Int == 0 }),
          let bounds = row[kCGWindowBounds as String] as? NSDictionary, let rect = CGRect(dictionaryRepresentation: bounds),
          let screen = NSScreen.screens.first else { exit(1) }
    app.setActivationPolicy(.regular)
    cover = NSWindow(contentRect: NSRect(x: rect.minX + 40, y: screen.frame.maxY - rect.minY - 640,
        width: 540, height: 405), styleMask: [.titled], backing: .buffered, defer: false)
    cover?.title = "zerox-cu · 临时遮挡测试"
    app.finishLaunching()
    if target.isActive {
        app.activate(ignoringOtherApps: true)
        cover?.makeKeyAndOrderFront(nil)
    }
}
RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.5))
guard !target.isActive else { exit(1) }
let cursor = NSEvent.mouseLocation
let movements = CGEventSource.counterForEventType(.hidSystemState, eventType: .mouseMoved)
var activated = false
let observer = NSWorkspace.shared.notificationCenter.addObserver(
    forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
) { event in
    if (event.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.processIdentifier == pid {
        activated = true
    }
}
FileHandle.standardOutput.write(Data("ready\n".utf8))
DispatchQueue.global().async {
    _ = readLine()
    DispatchQueue.main.async {
        let moved = movements != CGEventSource.counterForEventType(.hidSystemState, eventType: .mouseMoved)
        let changed = cursor != NSEvent.mouseLocation
        if target.isActive || activated || changed {
            let log = "测试浏览器激活 \(activated || target.isActive)，指针位置变化 \(changed)，系统有鼠标活动 \(moved)\n"
            FileHandle.standardError.write(Data(log.utf8))
            exit(1)
        }
        exit(0)
    }
}
DispatchQueue.main.asyncAfter(deadline: .now() + 60) { exit(1) }
app.run()
