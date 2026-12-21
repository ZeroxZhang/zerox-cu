import AppKit
import CryptoKit
import WebKit

// 一次任务一个进程。网址只从启动管道接收，不出现在参数、偏好设置或磁盘历史中。
func pageURL(_ raw: String) -> URL? {
    guard let value = URL(string: raw), let host = value.host, !host.isEmpty,
          ["http", "https"].contains(value.scheme?.lowercased()), value.user == nil, value.password == nil
    else { return nil }
    return value
}

// WebKit 在窗口失去键盘焦点后会忽略鼠标移动。只在本进程投递时通知视图，
// 不调用 makeKey、activate、orderFront，也不改变系统的指针和键盘接收者。
@MainActor final class TaskWindow: NSWindow {
    private var trackingHover = false
    override var isKeyWindow: Bool { trackingHover || super.isKeyWindow }

    func track(_ send: @escaping () -> Void) {
        if super.isKeyWindow { send(); return }
        guard !trackingHover else { return }
        trackingHover = true
        NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: self)
        // 给 WebKit 一轮时间将窗口状态传到网页进程，再投递一次移动。
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.06) { [self] in
            send()
            trackingHover = false
            if !isKeyWindow { NotificationCenter.default.post(name: NSWindow.didResignKeyNotification, object: self) }
        }
    }
}

// 独立窗口自己的 AXValue 接收点。没有文本编辑器，不能向网页或地址栏打字。
// 当网页在读取和投递之间切换时，不能把旧菜单的位置发送到新页面。
struct HoverRequest: Decodable {
    let window: Int
    let addressHash: String
    let width, height, x, y: Double
}

@MainActor final class HoverControl: NSView {
    var move: ((HoverRequest) -> Bool)?
    private var last = ""
    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .textArea }
    override func accessibilityValue() -> Any? { last }
    override func isAccessibilitySelectorAllowed(_ selector: Selector) -> Bool {
        selector == #selector(setAccessibilityValue(_:)) || super.isAccessibilitySelectorAllowed(selector)
    }
    override func setAccessibilityValue(_ value: Any?) {
        guard let raw = value as? String, raw.utf8.count <= 320,
              let request = try? JSONDecoder().decode(HoverRequest.self, from: Data(raw.utf8)),
              move?(request) == true else { return }
        last = raw
    }
}

@MainActor final class TaskBrowser: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    let window = TaskWindow(contentRect: NSRect(x: 0, y: 0, width: 1120, height: 750),
                          styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
    let address = NSTextField()
    let hover = HoverControl()
    let status = NSTextField(labelWithString: "正在载入网页…")
    let web: WKWebView
    let start: URL
    var reported = false

    init(start: URL) {
        self.start = start
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        web = WKWebView(frame: .zero, configuration: configuration)
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        window.title = "zerox-cu · 独立后台窗口"
        window.delegate = self
        window.isReleasedWhenClosed = false
        window.isRestorable = false
        window.tabbingMode = .disallowed
        window.minSize = NSSize(width: 540, height: 360)
        if let screen = NSScreen.main?.visibleFrame {
            window.setContentSize(NSSize(width: min(1120, screen.width - 50), height: min(750, screen.height - 78)))
        }
        let back = NSButton(title: "后退", target: self, action: #selector(goBack))
        let submit = NSButton(title: "前往", target: self, action: #selector(go))
        submit.setAccessibilityIdentifier("zerox-cu.go")
        address.stringValue = start.absoluteString
        address.setAccessibilityLabel("zerox-cu 地址栏")
        address.setAccessibilityIdentifier("zerox-cu.address")
        address.target = self
        address.action = #selector(go)
        address.lineBreakMode = .byTruncatingMiddle
        address.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let bar = NSStackView(views: [back, address, submit])
        bar.orientation = .horizontal
        bar.spacing = 8
        hover.setAccessibilityIdentifier("zerox-cu.hover")
        hover.setAccessibilityLabel("网页悬停位置")
        hover.move = { [weak self] fields in self?.movePointer(fields) ?? false }
        status.font = .systemFont(ofSize: 11)
        status.textColor = .secondaryLabelColor
        status.lineBreakMode = .byTruncatingTail
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        guard let content = window.contentView else { exit(1) }
        for view in [bar, hover, web, status] {
            view.translatesAutoresizingMaskIntoConstraints = false
            content.addSubview(view)
        }
        NSLayoutConstraint.activate([
            bar.topAnchor.constraint(equalTo: content.topAnchor, constant: 8),
            bar.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 12),
            bar.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -12),
            web.topAnchor.constraint(equalTo: bar.bottomAnchor, constant: 8),
            web.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: status.topAnchor, constant: -4),
            status.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 12),
            status.trailingAnchor.constraint(equalTo: hover.leadingAnchor),
            hover.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -12),
            hover.widthAnchor.constraint(equalToConstant: 16),
            hover.heightAnchor.constraint(equalToConstant: 16),
            hover.centerYAnchor.constraint(equalTo: status.centerYAnchor),
            status.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -4)
        ])
        window.center()
        window.orderBack(nil)
        web.load(URLRequest(url: start))
    }

    func movePointer(_ request: HoverRequest) -> Bool {
        let point = NSPoint(x: request.x, y: request.y)
        guard let url = web.url, request.window == window.windowNumber,
              SHA256.hash(data: Data(url.absoluteString.utf8)).map({ String(format: "%02x", $0) }).joined() == request.addressHash,
              abs(request.width - web.bounds.width) <= 1, abs(request.height - web.bounds.height) <= 1,
              window.isVisible, !window.isMiniaturized, !NSApp.isHidden, web.visibleRect.contains(point) else { return false }
        let frame = web.frame
        window.track { [self] in
            let session = CGSessionCopyCurrentDictionary() as? [String: Any]
            guard web.url == url, web.frame == frame, window.isVisible, !window.isMiniaturized,
                  session?["CGSSessionScreenIsLocked"] as? Bool != true,
                  !NSApp.isHidden, window.attachedSheet == nil, web.visibleRect.contains(point) else { return }
            let location = web.convert(point, to: nil)
            guard let event = NSEvent.mouseEvent(with: .mouseMoved, location: location, modifierFlags: [],
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil,
                eventNumber: 0, clickCount: 0, pressure: 0) else { return }
            // WKWebView 把鼠标跟踪交给 trackingArea 的 owner，直接调用视图的 mouseMoved 不会通知网页。
            let selector = #selector(NSResponder.mouseMoved(with:))
            for area in web.trackingAreas where area.options.contains(.mouseMoved) {
                if let owner = area.owner as? NSObject, owner.responds(to: selector) {
                    owner.perform(selector, with: event)
                    break
                }
            }
        }
        return true
    }

    @objc func go() {
        guard let url = pageURL(address.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)) else {
            status.stringValue = "请填写不含用户名和密码的 HTTP 或 HTTPS 地址。"
            return
        }
        web.load(URLRequest(url: url))
    }
    @objc func goBack() { if web.canGoBack { web.goBack() } }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard !action.shouldPerformDownload, let url = action.request.url,
              pageURL(url.absoluteString) != nil || (action.targetFrame?.isMainFrame == false && url.absoluteString == "about:blank") else {
            decisionHandler(.cancel)
            return
        }
        // 新窗口链接留在这个任务里，不向系统浏览器或其他应用转交网址。
        if action.targetFrame == nil {
            decisionHandler(.cancel)
            webView.load(action.request)
        } else { decisionHandler(.allow) }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        address.stringValue = webView.url?.absoluteString ?? ""
        status.stringValue = "独立会话 · 关闭此窗口后清除登录状态，原对话将无法继续操作网页。"
        if !reported {
            reported = true
            let target = ["pid": Int(ProcessInfo.processInfo.processIdentifier), "window_id": window.windowNumber]
            var data = try! JSONSerialization.data(withJSONObject: target)
            data.append(10)
            FileHandle.standardOutput.write(data)
            try? FileHandle.standardOutput.close()
        }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if address.currentEditor() == nil { address.stringValue = webView.url?.absoluteString ?? "" }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        if !reported { exit(2) }
        status.stringValue = "页面无法载入，请检查地址或网络。"
    }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        completionHandler(nil)
    }
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) { decisionHandler(.deny) }
    func windowWillClose(_ notification: Notification) { NSApp.terminate(nil) }
}

guard let input = readLine(), let start = pageURL(input) else { exit(1) }
MainActor.assumeIsolated {
    let application = NSApplication.shared
    application.setActivationPolicy(.accessory)
    let controller = TaskBrowser(start: start)
    application.delegate = controller
    withExtendedLifetime(controller) { application.run() }
}
