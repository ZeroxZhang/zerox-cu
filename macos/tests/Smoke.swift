import Foundation

// 不访问桌面或外部 API，专门覆盖图形桥接和可见状态转换。
@main struct Smoke {
    static func main() throws {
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
        invalid.complete(0)
        precondition(invalid.state == .failed && invalid.issue != nil)
        let success = Run(.apple)
        success.receive(Event(type: "result", answer: "核实成功"))
        success.complete(0)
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
        page.past = (1...10).map { Exchange(id: UUID(), request: "问题\($0)", response: "回复\($0)") }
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
        print("图形界面管道、AG-UI 事件、对话、网址和任务状态测试通过")
    }
}
