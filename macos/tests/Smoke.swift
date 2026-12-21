import Foundation

// 不访问桌面或外部 API，专门覆盖图形桥接和可见状态转换。
@main struct Smoke {
    static func checkChromeHover() throws {
        let files = FileManager.default
        let temp = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? files.removeItem(at: temp) }
        let resources = temp.appendingPathComponent("Test.app/Contents/Resources")
        let setup = ChromeHover(resources: resources, support: temp.appendingPathComponent("support"))
        try files.createDirectory(at: resources, withIntermediateDirectories: true)
        try files.copyItem(at: URL(fileURLWithPath: "macos/resources/ChromeHover"),
                           to: resources.appendingPathComponent("ChromeHover"))
        let host = resources.appendingPathComponent("ChromeHoverHost")
        try files.copyItem(at: URL(fileURLWithPath: "macos/resources/ChromeHoverHost"), to: host)
        try files.setAttributes([.posixPermissions: 0o755], ofItemAtPath: host.path)
        precondition(!files.fileExists(atPath: setup.registration.path))
        let folder = try setup.prepare()
        let again = try setup.prepare()
        precondition(folder == again && files.fileExists(atPath: folder.appendingPathComponent("worker.js").path))
        let config = try JSONSerialization.jsonObject(with: Data(contentsOf: setup.registration)) as? [String: Any]
        precondition(config?["path"] as? String == host.path)
        precondition(config?["allowed_origins"] as? [String] == ["chrome-extension://blfiffgnogajjpjacajgphglckgnhdni/"])
        try setup.unregister()
        precondition(!files.fileExists(atPath: setup.registration.path))
        let other = Data("{}".utf8)
        try other.write(to: setup.registration)
        do { _ = try setup.prepare(); preconditionFailure("不应覆盖其他注册") }
        catch CocoaError.fileWriteFileExists {}
        do { try setup.unregister(); preconditionFailure("不应删除其他注册") }
        catch CocoaError.fileWriteFileExists {}
        let preserved = try Data(contentsOf: setup.registration)
        precondition(preserved == other)
    }

    static func main() throws {
        try checkAgentFlow()
        try checkChromeHover()
        let tools = Data(#"[{"id":"web_rightClick_read","mode":"web","steps":["rightClick"],"builtIn":true},{"id":"desktop_click_read","mode":"desktop","steps":["click"]}]"#.utf8)
        let recipes = try JSONDecoder().decode([Recipe].self, from: tools)
        precondition(recipes.first?.builtIn == true && recipes.last?.builtIn == nil)
        precondition(actionTitle(["rightClick", "read"]) == "右键点击 → 读取网页")
        precondition(actionTitle(["hover", "read"]) == "悬停 → 读取网页")
        precondition(actionTitle(["right_click", "get_window_state"]) == "右键点击 → 读取窗口")
        let picture = String(repeating: "AA", count: 75000)
        let json = "{\"type\":\"phase\",\"message\":\"正在检查 📸\"}\n" +
            "{\"type\":\"observed\",\"preview\":\"\(picture)\",\"images\":1}\n" +
            "{\"type\":\"result\",\"answer\":\"已核实\"}\n"
        let bytes = Data(json.utf8)
        for size in [1, 7, 4096, 65536, bytes.count] {
            var parser = EventReader()
            var events = [Event]()
            for i in stride(from: 0, to: bytes.count, by: size) {
                try parser.accept(bytes[i..<min(i + size, bytes.count)]) { events.append($0) }
            }
            precondition(events.count == 3)
            precondition(events[0].message == "正在检查 📸")
            precondition(events[1].preview == picture)
            precondition(events[2].answer == "已核实")
        }
        var draft = Draft.apple
        for address in ["file:///Users/x", "https://u:p@domain.com", "javascript:alert(1)", " ", "https://"] {
            draft.url = address
            precondition(draft.address == nil)
        }
        for address in ["example.org", "https://example.org", "[site](https://example.org)"] {
            draft.url = address
            precondition(draft.address?.host == "example.org")
        }
        let sequence = Array(repeating: ["get_window_state", "click"], count: 10).flatMap { $0 }
        precondition(actionSummary(sequence) == "读取窗口 10 次 · 点击 10 次")
        precondition(actionSummary(["click","read"]) == "点击 → 读取网页")
        precondition(Reasoning.off.title == "极速")
        let suite = "local.zerox-cu.tests." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let defaultModel = ModelSettings.load(defaults)
        precondition(defaultModel.model == "deepseek-flash" && defaultModel.issue == nil)
        precondition(defaultModel.provider.keys?.host == "platform.deepseek.com")
        let custom = ModelSettings(provider: .custom, customURL: "http://localhost:9011/v1/chat/completions/", customID: "vision/test")
        precondition(custom.local && custom.issue == nil && custom.endpoint == "http://localhost:9011/v1")
        precondition(custom.account != defaultModel.account)
        custom.save(defaults)
        precondition(ModelSettings.load(defaults).request == custom.request)
        for raw in ["http://remote.test", "https://a:b@example.org", "file:///tmp", "https://host/v1?key=test", "https://host#test"] {
            let invalid = ModelSettings(provider: .custom, customURL: raw, customID: "vision-test")
            precondition(invalid.issue != nil)
            invalid.save(defaults)
            precondition(ModelSettings.load(defaults).request == custom.request)
        }
        // 旧版设置没有 openRouterID。升级和切换到 OpenRouter 后仍要保留之前的自定义地址。
        let legacy = #"{"provider":"custom","customURL":"http://localhost:9011/v1","customID":"vision/test"}"#
        defaults.set(Data(legacy.utf8), forKey: "modelSettings")
        var router = ModelSettings.load(defaults)
        precondition(router.request == custom.request && router.routerInput == "deepseek/deepseek-v4.1-flash")
        router.provider = .openrouter
        precondition(router.provider.keys?.absoluteString == "https://openrouter.ai/settings/keys")
        precondition(router.provider.keyVariable == "OPENROUTER_API_KEY" && ModelProvider.custom.keyVariable == nil)
        precondition(router.request == ["provider": "openrouter", "baseUrl": "https://openrouter.ai/api/v1",
                                        "model": "deepseek/deepseek-v4.1-flash"])
        let original = router
        let sameURL = ModelSettings(provider: .custom, customURL: router.endpoint, customID: router.model)
        precondition(router.account != sameURL.account && !router.canContinue(with: sameURL))
        for option in OpenRouterModel.allCases {
            router.routerInput = option.rawValue
            precondition(router.issue == nil && router.account == original.account)
            precondition(router.canContinue(with: original) == (option == .deepseek))
        }
        router.routerInput = "  vendor/vision:free  "
        router.save(defaults)
        var restored = ModelSettings.load(defaults)
        precondition(restored.routerInput == "vendor/vision:free" && restored.request == router.request)
        restored.provider = .custom
        precondition(restored.request == custom.request)
        for invalid in ["", "deepseek-flash", "vendor/", "v/foo?key=bad", "https://example.org/v1",
                        "vendor/a\nb", "a/b:batch", "a/" + String(repeating: "x", count: 199)] {
            router.routerInput = invalid
            precondition(router.issue != nil)
            router.save(defaults)
            precondition(ModelSettings.load(defaults).model == "vendor/vision:free")
        }
        router.provider = .custom
        router.save(defaults)
        precondition(ModelSettings.load(defaults).openRouterID == nil)
        let app = Workspace(model: defaultModel)
        app.draft = .calculator
        var diagnostics = EventReader()
        try diagnostics.accept(Data((#"{"type":"health","node":"v24","sandbox":true,"modelError":"缺少密钥","driverError":"缺少驱动"}"# + "\n").utf8)) { app.check = $0 }
        precondition(app.reminder == "需要安装 Cua Driver" && !app.environmentOK)
        app.start()
        precondition(app.draft.trimmed == Draft.calculator.trimmed && app.panel == .environment && !app.isRunning)
        app.panel = nil
        app.check?.driver = "cua-driver 0.76.3"
        app.check?.accessibility = false
        precondition(app.requiredIssue?.contains("辅助功能") == true)
        app.check?.accessibility = true
        precondition(app.requiredIssue?.contains("API Key") == true)
        app.check?.modelError = nil
        app.check?.source = "test"
        app.check?.recording = false
        precondition(app.requiredIssue == nil && app.reminder?.contains("屏幕录制") == true)
        app.check?.recording = true
        precondition(app.environmentOK)
        app.check?.apiError = "test failed"
        precondition(!app.environmentOK && app.requiredIssue != nil)
        app.check?.apiError = nil
        app.prepare(.apple)
        precondition(app.draft.address == nil && app.canStart)
        app.draft.url = "  \n"
        precondition(app.canStart)
        app.draft.url = "file:///tmp"
        precondition(app.draft.invalidAddress && !app.canStart)
        app.draft.url = "www.example.org"
        precondition(app.canStart && app.draft.address?.scheme == "https")
        app.draft.url = ""
        app.draft.task = ""
        precondition(!app.canStart)
        for task in ["总结当前标签页", "对比我打开的这几个标签页", "我在浏览器上打开了一些待操作的标签", "总结这几个 tab", "Compare these tabs"] {
            app.draft.task = task
            precondition(app.draft.needsTabSelection)
        }
        app.draft.task = "总结这个页面 https://www.example.org/"
        precondition(!app.draft.needsTabSelection)
        app.draft.task = "总结当前标签页"
        app.start()
        precondition(app.panel == .tabs && !app.isRunning)
        app.panel = nil
        let selection = #"{"type":"tabs","tabs":[{"pid":101,"window_id":3,"tab":1,"tabCount":3,"bundle":"com.apple.Safari","title":"测试标签","windowKey":"demo","active":false}]}"#
        var picker = EventReader()
        try picker.accept(Data((selection + "\n").utf8)) { app.draft.useTabs($0.tabs!) }
        precondition(app.draft.usesTabs && app.draft.url.isEmpty && !app.draft.needsTabSelection && app.canStart)
        let chosen = Run(app.draft)
        precondition(chosen.site == "已选 1 个标签页")
        chosen.receive(Event(type: "observed", number: 1, operations: ["attach"], pageHost: "www.example.org"))
        precondition(chosen.site == "example.org" && chosen.history.first?.text == "核对所选标签页")
        chosen.lease = WebLease(pid: 101, window_id: 3, tab: 1, tabCount: 3, bundle: "com.apple.Safari",
                                href: "https://example.org/", tabs: app.draft.tabs)
        chosen.lease?.menu = .init(kind: "browser", key: String(repeating: "a", count: 64), expires: 1234567890)
        let encoded = try JSONSerialization.data(withJSONObject: chosen.lease!.state)
        let decoded = try JSONDecoder().decode(WebLease.self, from: encoded)
        precondition(decoded.menu?.kind == "browser" && decoded.menu?.key == chosen.lease?.menu?.key)
        chosen.lease?.menu = nil
        precondition(decoded.tabs == app.draft.tabs && JSONSerialization.isValidJSONObject(chosen.requestBody))
        app.prepare()
        precondition(!app.draft.usesTabs && app.draft.tabs.isEmpty && !app.canStart)
        let old = Run(.calculator, profile: custom)
        old.answer = "测试数据"
        old.state = .success
        old.reply = "追问"
        app.selected = old.id
        app.history = [old]
        app.followUp(old)
        precondition(!app.isRunning && app.panel == .model && app.history.first?.id == old.id)
        let scan = Run(.calculator)
        scan.receive(Event(type: "observed", number: 1, calls: ["scroll","get_window_state","click","get_window_state"],
                           elapsed: 1112, images: 1, scanned: 6))
        precondition(scan.history.last?.text == "本机识别 6 屏 → 点击并回读")
        scan.receive(Event(type: "observed", number: 2, calls: [], elapsed: 21, images: 1, reviewScreen: 4))
        precondition(scan.history.last?.text == "复查历史截图 · 第 4 屏")
        let run = Run(.calculator)
        run.receive(Event(type: "step", number: 1))
        run.receive(Event(type: "action", name: "launch_app"))
        run.receive(Event(type: "observed", number: 1, calls: ["launch_app"]))
        precondition(run.steps == 1 && run.totalCalls == 1 && run.history.count == 1)
        run.receive(Event(type: "step", number: 2))
        run.receive(Event(type: "action", name: "click"))
        run.state = .stopping
        run.receive(Event(type: "error", message: "终止"))
        run.complete(1)
        precondition(run.state == .stopped && run.issue == nil)
        precondition(run.history.last?.number == 2 && run.history.last?.details?.contains("中途停止") == true)
        let invalid = Run(.apple)
        precondition(invalid.elapsedMs(at: invalid.started + .milliseconds(1234)) == 1234)
        invalid.complete(0, at: invalid.started + .milliseconds(2345))
        precondition(invalid.elapsedMs(at: invalid.started + .seconds(3600)) == 2345)
        precondition(invalid.state == .failed && invalid.issue != nil)
        let success = Run(.apple)
        success.receive(Event(type: "result", answer: "核实成功"))
        success.complete(0, at: success.started + .seconds(3665))
        precondition(taskTime(success.elapsedMs()) == "1:01:05")
        precondition(taskTime(0) == "00:00" && taskTime(3_599_999) == "59:59")
        precondition(success.state == .success)
        precondition(!success.canContinue)

        let packets = #"""
        {"type":"RUN_STARTED","threadId":"t","runId":"r"}
        {"type":"STATE_SNAPSHOT","snapshot":{"last":"browser","browser":{"type":"browser","name":"Safari"}}}
        {"type":"STEP_STARTED","stepName":"1"}
        {"type":"STATE_SNAPSHOT","snapshot":{"last":"action","action":{"type":"action","name":"list_windows","operation":"resume"}}}
        {"type":"ACTIVITY_SNAPSHOT","activityType":"zerox-cu.step","content":{"type":"observed","number":1,"operations":["resume"],"calls":["list_windows","get_window_state"],"pageTitle":"界面测试"}}
        {"type":"STEP_FINISHED","stepName":"1"}
        {"type":"TEXT_MESSAGE_START","messageId":"a"}
        {"type":"TEXT_MESSAGE_CONTENT","messageId":"a","delta":"已核对"}
        {"type":"TEXT_MESSAGE_CONTENT","messageId":"unrelated","delta":"忽略"}
        {"type":"TEXT_MESSAGE_CONTENT","messageId":"a","delta":"当前页面 📸"}
        {"type":"TEXT_MESSAGE_END","messageId":"a"}
        """# + "\n"
        let page = Run(.apple)
        var stream = EventReader()
        for byte in packets.utf8 {
            try stream.accept(Data([byte])) { page.receive($0) }
        }
        precondition(page.answer == nil && !page.canContinue)
        precondition(page.browserName == "Safari" && page.totalCalls == 1 && page.steps == 1)
        precondition(page.history.first?.text == "核对上次的页面" && page.history.first?.page == "界面测试")
        let end = #"{"type":"RUN_FINISHED","result":{"type":"result","count":2,"lease":{"bundle":"com.apple.Safari","pid":101,"window_id":1,"tab":0,"tabCount":1,"href":"https://www.example.org/"}}}"# + "\n"
        try stream.accept(Data(end.utf8)) { page.receive($0) }
        page.complete(0)
        precondition(page.answer == "已核对当前页面 📸" && page.canContinue && page.site == "example.org")
        page.past = (1...10).map { Exchange(id: UUID(), request: "问题\($0)", response: "回复\($0)", steps: $0, elapsedMs: 900) }
        let request = page.requestBody
        let messages = request["messages"] as! [[String: String]]
        precondition(messages.count == 17 && messages[0]["content"] == "问题3")
        precondition(messages.last?["content"] == Draft.apple.task)
        precondition(JSONSerialization.isValidJSONObject(request))
        let failure = Run(.apple)
        var other = EventReader()
        try other.accept(Data((packets + #"{"type":"RUN_ERROR","message":"任务已取消"}"# + "\n").utf8)) { failure.receive($0) }
        failure.complete(1)
        precondition(failure.state == .failed && !failure.canContinue && failure.answer == nil)
        precondition(failure.canResume && failure.canReselect && !page.canResume)
        precondition(run.canResume && !run.canReselect)
        let interrupted = Run(.apple)
        let checkpoint = #"{"type":"CUSTOM","name":"zerox-cu.checkpoint","value":{"type":"checkpoint","number":1,"pending":false,"lease":{"bundle":"com.apple.Safari","pid":101,"window_id":1,"tab":0,"tabCount":1,"href":"https://example.org/repository"}}}"# + "\n"
        var incoming = EventReader()
        try incoming.accept(Data((packets + checkpoint).utf8)) { interrupted.receive($0) }
        interrupted.receive(Event(type: "plan", steps: ["核对仓库", "核对发布页"]))
        interrupted.receive(Event(type: "checkpoint", message: "已到仓库"))
        interrupted.receive(Event(type: "step", number: 2))
        interrupted.receive(Event(type: "action", name: "click"))
        interrupted.state = .stopping
        interrupted.receive(Event(type: "checkpoint", pending: true))
        interrupted.complete(1, at: interrupted.started + .milliseconds(59990))
        precondition(interrupted.elapsedMs(at: interrupted.started + .seconds(600)) == 59990)
        precondition(interrupted.pending && interrupted.state == .stopped && interrupted.canResume)
        precondition(interrupted.site == "example.org" && interrupted.lease?.href == "https://example.org/repository")
        let resumed = interrupted.resumed(profile: defaultModel)
        precondition(resumed.elapsedMs(at: resumed.started) == 59990)
        precondition(resumed.thread == interrupted.thread && resumed.id != interrupted.id && resumed.past.isEmpty)
        precondition(resumed.plan == interrupted.plan && resumed.steps == 2 && resumed.totalCalls == 2)
        let resumeRequest = resumed.requestBody
        let resumeState = resumeRequest["state"] as! [String: Any]
        let resumeProgress = resumeState["recovery"] as! [String: Any]
        precondition(resumeProgress["pending"] as? Bool == true && resumeProgress["progress"] as? String == "已到仓库")
        precondition(resumeState["lease"] != nil && JSONSerialization.isValidJSONObject(resumeRequest))
        precondition((resumeRequest["messages"] as! [[String: String]]).count == 1 && resumed.draft.task == interrupted.draft.task)
        resumed.receive(Event(type: "step", number: 1))
        resumed.receive(Event(type: "observed", number: 1, calls: ["get_window_state"], images: 1))
        precondition(resumed.steps == 3 && resumed.history.last?.number == 3)
        resumed.receive(Event(type: "result", count: 4, images: 1, answer: "已验证", lease: interrupted.lease))
        resumed.complete(0, at: resumed.started + .milliseconds(1200))
        precondition(resumed.elapsedMs() == 61190 && taskTime(resumed.elapsedMs()) == "01:01")
        precondition(resumed.totalCalls == 6 && resumed.totalImages == 1 && resumed.canContinue && !resumed.canResume)
        interrupted.reply = "从当前标签检查发布页"
        let rebound = interrupted.resumed(profile: defaultModel, tabs: chosen.draft.tabs)
        precondition(rebound.lease == nil && rebound.draft.usesTabs && rebound.draft.address == nil)
        precondition(rebound.draft.task.contains(interrupted.reply) && rebound.thread == interrupted.thread)
        precondition((rebound.requestBody["state"] as! [String: Any])["lease"] == nil)
        let failedEarly = Run(chosen.draft)
        failedEarly.complete(1)
        precondition(failedEarly.needsSelection)
        print("图形界面管道、AG-UI 事件、模型、诊断、权限、对话、网址和任务状态测试通过")
    }
}
