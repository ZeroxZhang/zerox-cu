import AppKit
import SwiftUI

struct MainWindow: View {
    @ObservedObject var app: Workspace
    var body: some View {
        HStack(spacing: 0) {
            if app.sidebar { MenuColumn(app: app) }
            VStack(spacing: 0) {
                WindowBar(app: app)
                if let run = app.viewing {
                    RunView(app: app, run: run).id(run.id)
                } else {
                    NewTask(app: app)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background {
                ZStack {
                    Color.surface
                    if app.viewing == nil {
                        RadialGradient(colors: [Color.brand.opacity(0.043), .clear], center: .top,
                                       startRadius: 5, endRadius: 470)
                    }
                }
            }
        }
        .ignoresSafeArea()
        .tint(.brand)
        .sheet(item: $app.panel) { page in Inspector(app: app, page: page) }
        .environment(\.locale, Locale(identifier: "zh_Hans_CN"))
    }
}

@MainActor final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private let app = Workspace()
    private var window: NSWindow!
    private let transport = AgentTransport()
    private var closing = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            try transport.start { [weak self] request in
                self?.app.agents.handle(request) ?? AgentError.disconnected.result
            }
        } catch let error as AgentError where error.code == "already_open" {
            NSApp.terminate(nil)
            return
        } catch {
            app.agentIssue = "未能启动 Agent 接入。请退出该版本后重新打开。"
        }
        NSApp.mainMenu = menu()
        let frame = NSRect(x: 0, y: 0, width: 1160, height: 756)
        window = NSWindow(contentRect: frame, styleMask: [.titled, .fullSizeContentView, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.setFrame(frame, display: false)
        window.minSize = NSSize(width: 960, height: 665)
        window.title = "zerox-cu"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.titlebarSeparatorStyle = .none
        window.isReleasedWhenClosed = false
        window.isOpaque = false
        window.backgroundColor = .clear
        window.isRestorable = false
        window.tabbingMode = .disallowed
        window.delegate = self
        window.contentView = NSHostingView(rootView: MainWindow(app: app))
        window.center()
        window.makeKeyAndOrderFront(nil)
        app.loadKey()
        app.diagnose()
        if app.reasoning == .off || app.reasoning == .low {
            DispatchQueue.global(qos: .utility).async {
                let warmup = Process()
                warmup.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/ScreenReader")
                warmup.arguments = ["--warm"]
                warmup.environment = ProcessInfo.processInfo.environment.filter { ["HOME", "TMPDIR", "LANG", "PATH", "USER"].contains($0.key) }
                warmup.standardInput = FileHandle.nullDevice
                warmup.standardOutput = FileHandle.nullDevice
                warmup.standardError = FileHandle.nullDevice
                try? warmup.run()
            }
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        PairingClipboard.clear()
        app.agents.shutdown()
        transport.stop()
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        guard app.recheckOnReturn, !app.testing, !app.isRunning else { return }
        app.recheckOnReturn = false
        app.diagnose()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        window.deminiaturize(nil)
        window.makeKeyAndOrderFront(nil)
        return true
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        NSApp.terminate(nil)
        return false
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if !app.isRunning { app.closeInspector(); return .terminateNow }
        if closing { return .terminateLater }
        let prompt = NSAlert()
        prompt.messageText = "要停止任务并退出吗？"
        prompt.informativeText = "已经完成的操作仍然有效。如果希望任务继续，可以最小化窗口。"
        prompt.addButton(withTitle: "继续执行")
        prompt.addButton(withTitle: "停止并退出")
        guard prompt.runModal() == .alertSecondButtonReturn else { return .terminateCancel }
        if !app.isRunning { return .terminateNow }
        closing = true
        app.agents.shutdown()
        app.onIdle = { NSApp.reply(toApplicationShouldTerminate: true) }
        app.stop()
        return .terminateLater
    }

    @objc private func newTask() { if app.panel == nil { app.prepare() } }
    @objc private func start() { app.start() }
    @objc private func stop() { app.stop() }
    @objc private func settings() { if app.panel == nil && !app.isRunning { app.panel = .preferences } }
    @objc private func environment() { if app.panel == nil && !app.isRunning { app.panel = .environment } }
    @objc private func library() { if app.panel == nil && !app.isRunning { app.panel = .tools } }

    private func menu() -> NSMenu {
        let bar = NSMenu()
        func group(_ name: String) -> NSMenu {
            let item = NSMenuItem()
            let menu = NSMenu(title: name)
            item.submenu = menu
            bar.addItem(item)
            return menu
        }
        let home = group("zerox-cu")
        home.addItem(withTitle: "关于 zerox-cu", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        home.addItem(withTitle: "设置…", action: #selector(settings), keyEquivalent: ",").target = self
        home.addItem(.separator())
        home.addItem(withTitle: "隐藏 zerox-cu", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        home.addItem(withTitle: "退出 zerox-cu", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let task = group("任务")
        task.addItem(withTitle: "新建任务", action: #selector(newTask), keyEquivalent: "n").target = self
        task.addItem(withTitle: "开始执行", action: #selector(start), keyEquivalent: "\r").target = self
        task.addItem(withTitle: "停止任务", action: #selector(stop), keyEquivalent: ".").target = self
        task.addItem(.separator())
        task.addItem(withTitle: "工具库", action: #selector(library), keyEquivalent: "").target = self
        task.addItem(withTitle: "环境检查", action: #selector(environment), keyEquivalent: "").target = self
        let edit = group("编辑")
        edit.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        edit.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "复制", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        let windows = group("窗口")
        windows.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windows.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.windowsMenu = windows
        return bar
    }
}

@main
struct ZeroxCU {
    @MainActor static func main() {
        if CommandLine.arguments.dropFirst().first == "mcp" {
            guard CommandLine.arguments.count == 2 else { exit(2) }
            MCPServer().serve()
            return
        }
        let application = NSApplication.shared
        let delegate = AppDelegate()
        application.delegate = delegate
        application.setActivationPolicy(.regular)
        withExtendedLifetime(delegate) { application.run() }
    }
}
