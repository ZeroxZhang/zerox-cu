import AppKit
import WebKit

// 一次任务一个进程。网址只从启动管道接收，不出现在参数、偏好设置或磁盘历史中。
func pageURL(_ raw: String) -> URL? {
    guard let value = URL(string: raw), let host = value.host, !host.isEmpty,
          ["http", "https"].contains(value.scheme?.lowercased()), value.user == nil, value.password == nil
    else { return nil }
    return value
}

@MainActor final class TaskBrowser: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1120, height: 750),
                          styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
    let address = NSTextField()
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
        status.font = .systemFont(ofSize: 11)
        status.textColor = .secondaryLabelColor
        status.lineBreakMode = .byTruncatingTail
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        guard let content = window.contentView else { exit(1) }
        for view in [bar, web, status] {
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
            status.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -12),
            status.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -4)
        ])
        window.center()
        window.orderBack(nil)
        web.load(URLRequest(url: start))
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
