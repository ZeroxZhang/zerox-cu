import Foundation

// 精确停在发送前或发送中，确保取消一次 RPC 永远不会向 App 误发取消任务的请求。
private func checkCancelledRPC() throws {
    let id = UUID().uuidString
    for (wait, beforeSend) in [(0, false), (10, false), (10, true)] {
        let worker = DispatchQueue(label: "zerox-cu.test.cancel")
        let reached = DispatchSemaphore(value: 0), resume = DispatchSemaphore(value: 0)
        var sent = [String]()
        let server = MCPServer(worker: worker) { request, _ in
            sent.append(request["tool"] as! String)
            if !beforeSend && sent.count == 1 {
                reached.signal()
                precondition(resume.wait(timeout: .now() + 5) == .success)
            }
            return ["status": "running", "taskId": id]
        }
        let args: AgentObject = ["requestId": id, "mode": "desktop", "waitSeconds": wait,
                                 "task": beforeSend ? "同一编号下不同的任务" : "重试原任务"]
        let params: AgentObject = ["name": AgentTool.run.rawValue, "arguments": args,
            "_meta": ["io.modelcontextprotocol/protocolVersion": MCPServer.modern]]
        let request: AgentObject = ["jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": params]
        let cancel: AgentObject = ["jsonrpc": "2.0", "method": "notifications/cancelled", "params": ["requestId": 7]]
        if beforeSend { worker.suspend() }
        server.handle(try JSONSerialization.data(withJSONObject: request))
        if !beforeSend { precondition(reached.wait(timeout: .now() + 5) == .success) }
        server.handle(try JSONSerialization.data(withJSONObject: cancel))
        if beforeSend { worker.resume() } else { resume.signal() }
        worker.sync { precondition(sent == (beforeSend ? [] : [AgentTool.run.rawValue])) }
    }
}

// 使用真实收件箱和 Run，仅用内存记录代替启动引擎。拒绝、撤销和排队不能触发执行。
func checkAgentFlow() throws {
    try checkCancelledRPC()
    var model = ModelSettings()
    model.provider = .openrouter
    model.routerInput = "vendor/vision"
    let suite = "zerox-cu-agent-test." + UUID().uuidString
    let settings = UserDefaults(suiteName: suite)!
    defer { settings.removePersistentDomain(forName: suite) }
    let app = Workspace(model: model, agentDefaults: settings)
    app.check = Event(type: "health", model: model.model, provider: model.provider.rawValue, source: "模拟凭据", sandbox: true,
                      driver: "cua-driver 0.76.3", accessibility: true, recording: true)
    var starts = [Run]()
    var locked = true
    let inbox = AgentInbox(app, screenLocked: { locked }) { [weak app] run in
        starts.append(run)
        app?.active = run.id
    }
    app.agents = inbox
    func call(_ tool: AgentTool, _ input: AgentObject = [:], _ name: String = "codex") -> AgentObject {
        inbox.handle(["tool": tool.rawValue, "client": name, "arguments": input])
    }
    func request(_ name: String = "codex") -> String { call(.status, [:], name)["requestId"] as! String }
    let blocked = call(.status)
    precondition(blocked["status"] as? String == "needs_input" && blocked["code"] as? String == "screen_locked" && blocked["requestId"] == nil)
    locked = false
    let id = request()
    let task: AgentObject = ["requestId": id, "mode": "desktop", "task": "读取回执", "target": ["pid": 5, "window_id": 111],
                              "context": ["marker": "QA-中文"], "constraints": ["仅测试窗口"], "successCriteria": ["返回回执"]]
    for bad in [["key": "test"], ["model": "wrong"], ["url": "file:///tmp/a"]] {
        precondition(call(.run, task.merging(bad) { _, n in n })["code"] as? String == "invalid_arguments")
    }
    for bad: AgentObject in [["readOnly": 1], ["waitSeconds": true], ["context": ["provider": "wrong"]],
                             ["target": ["pid": 5]], ["target": ["pid": true, "window_id": 1]],
                             ["context": ["inner": ["apiKey": "private"]]], ["task": "sk-synthetic0000"], ["task": "凭据sk-synthetic0000"]] {
        precondition(call(.run, task.merging(bad) { _, n in n })["status"] as? String == "error")
    }
    locked = true
    precondition(call(.run, task)["code"] as? String == "screen_locked" && starts.isEmpty)
    locked = false
    let one = call(.run, task)
    precondition(one["status"] as? String == "needs_approval" && app.panel == .agentReview(id) && starts.isEmpty)
    precondition(call(.run, task)["taskId"] as? String == id && app.agentQueueCount == 1)
    precondition(call(.run, task.merging(["task": "其他任务"]) { _, n in n })["code"] as? String == "id_conflict")
    precondition(call(.get, ["taskId": id], "trae")["code"] as? String == "task_unavailable")
    let second = request("trae")
    let web: AgentObject = ["requestId": second, "mode": "web", "task": "查看我选择的标签页", "context": ["marker": "task-12345678"]]
    precondition(call(.run, web, "trae")["status"] as? String == "queued" && app.agentQueueCount == 2)
    precondition(call(.cancel, ["taskId": second], "trae")["status"] as? String == "cancelled" && starts.isEmpty)
    let job = inbox.review!
    precondition(job.readOnly && job.profile.model == "vendor/vision")
    inbox.approve(job)
    inbox.approve(job)
    let run = starts[0]
    precondition(starts.count == 1 && run.agentClient == "codex" && run.profile == model)
    let running = call(.get, ["taskId": id])
    precondition(running["status"] as? String == "running")
    precondition((running["progress"] as? AgentObject)?["elapsedMs"] is Int)
    let receipt = ["provider": "openrouter", "model": "vendor/vision", "thinking": app.reasoning.rawValue]
    let body = #"{"status":"completed","summary":"已核实","result":{"receipt":42},"evidence":["测试界面显示 42"]}"#
    run.receive(Event(type: "checkpoint", modelUsed: receipt))
    run.receive(Event(type: "checkpoint", cleanupWarning: true))
    run.receive(Event(type: "result", count: 1, answer: "已核实", modelUsed: receipt, reportJSON: body, reads: 1, actions: 0))
    run.complete(0, at: run.started + .milliseconds(40520))
    app.active = nil
    inbox.finished(run)
    locked = true
    let result = call(.get, ["taskId": id])
    precondition((result["progress"] as? AgentObject)?["elapsedMs"] as? Int == 40520)
    precondition(call(.run, task)["status"] as? String == "completed")
    locked = false
    precondition(result["status"] as? String == "completed" && result["canContinue"] as? Bool == true)
    precondition((result["warnings"] as? [String])?.count == 1)
    precondition((result["modelUsed"] as? [String: String])?["model"] == model.model)
    let data = try JSONSerialization.data(withJSONObject: result)
    let text = String(decoding: data, as: UTF8.self)
    precondition(!text.contains("QA-中文") && !text.contains("模拟凭据") && !text.contains("https://"))
    let artifact = call(.artifact, ["taskId": id, "artifactId": "result.json"])
    precondition((artifact["result"] as? [String: Int])?["receipt"] == 42)
    precondition(call(.artifact, ["taskId": id, "artifactId": "../a"])["status"] as? String == "error")
    let next = request()
    let more: AgentObject = ["taskId": id, "requestId": next, "task": "复查", "context": ["currency": "USD"]]
    precondition(call(.resume, more)["status"] as? String == "needs_approval")
    precondition(inbox.review?.session == run.thread)
    precondition(inbox.review?.priorID == id && inbox.review?.priorTask == "读取回执")
    precondition(inbox.review?.reviewTarget == "指定桌面窗口 · PID 5 · 窗口 111")
    let merged = inbox.review?.delegation["context"] as? [String: String]
    precondition(merged == ["marker": "QA-中文", "currency": "USD"])
    inbox.approve(inbox.review!)
    let follow = starts[1]
    precondition(follow.past.first?.elapsedMs == 40520 && follow.elapsedMs(at: follow.started) == 0)
    precondition(follow.past.first?.response == "已核实" && follow.thread == run.thread)
    follow.receive(Event(type: "checkpoint", pending: true))
    follow.complete(1)
    app.active = nil
    inbox.finished(follow)
    let unknown = call(.get, ["taskId": next])
    precondition(unknown["status"] as? String == "uncertain" && unknown["canContinue"] as? Bool == false)
    precondition(call(.run, task)["taskId"] as? String == id && starts.count == 2)
    inbox.clear()
    precondition(call(.get, ["taskId": id])["status"] as? String == "error")
    precondition(call(.run, task)["code"] as? String == "invalid_ticket")
    let selectedID = request()
    let pick: AgentObject = ["requestId": selectedID, "mode": "web", "task": "核对所选页面"]
    _ = call(.run, pick)
    inbox.approve(inbox.review!)
    precondition(app.panel == .agentTabs(selectedID) && starts.count == 2)
    _ = call(.cancel, ["taskId": selectedID])
    precondition(app.panel == nil && app.agentQueueCount == 0)
    let stale = request()
    app.check?.provider = "other"
    precondition(call(.status)["status"] as? String == "needs_input")
    app.check?.provider = model.provider.rawValue
    app.check?.model = "other"
    precondition(call(.run, ["requestId": stale, "mode": "desktop", "task": "无效"])["code"] as? String == "not_ready")
    precondition(starts.count == 2)
    app.check?.model = model.model
    let source = request()
    _ = call(.run, ["requestId": source, "mode": "web", "url": "https://example.com/", "browser": "isolated", "task": "查找详情"])
    inbox.approve(inbox.review!)
    let original = starts.last!
    original.lease = WebLease(pid: 71, window_id: 42, tab: 1, tabCount: 1, bundle: "test", href: "https://example.org/details")
    original.receive(Event(type: "result", count: 1, answer: "已核实", modelUsed: receipt, reportJSON: body, reads: 1, actions: 0))
    original.complete(0)
    app.active = nil
    inbox.finished(original)
    _ = call(.resume, ["requestId": request(), "taskId": source, "task": "复查详情"])
    precondition(inbox.review?.priorID == source && inbox.review?.priorTask == "查找详情")
    precondition(inbox.review?.reviewTarget == "独立窗口 · 上次核验的页面 · https://example.org/details")
    inbox.cancel(inbox.review!)

    let secret = AgentCaller.newPairing()
    let dsh = "dsh-mcp-client"
    let paired = AgentCaller(dsh, pairing: secret)
    let other = AgentCaller.newPairing()
    precondition(paired.fingerprint != nil && AgentCaller(dsh, pairing: "invalid").fingerprint == nil)
    app.agentPairings["DeepSeek Harness"] = paired.fingerprint
    precondition(Workspace(model: model, agentDefaults: settings).pairedName(paired) == "DeepSeek Harness")
    func connected(_ tool: AgentTool, _ args: AgentObject = [:], key: String? = nil) -> AgentObject {
        inbox.handle(["tool": tool.rawValue, "client": dsh, "arguments": args, "pairing": key ?? secret])
    }
    let auto = connected(.status)
    precondition(auto["approvalMode"] as? String == "automatic" && !String(describing: auto).contains(secret))
    precondition(connected(.status, key: other)["approvalMode"] as? String == "manual")
    precondition(call(.status, [:], dsh)["approvalMode"] as? String == "manual")
    let autoID = auto["requestId"] as! String
    let action: AgentObject = ["requestId": autoID, "mode": "web", "url": "https://example.com/",
                               "task": "核对已选容量", "readOnly": false, "context": ["marker": "SAMPLE"]]
    precondition(call(.run, action, dsh)["code"] as? String == "invalid_ticket")
    precondition(connected(.run, action.merging(["task": secret]) { _, new in new })["code"] as? String == "sensitive_input")
    precondition(connected(.run, action.merging(["pairing": secret]) { _, new in new })["code"] as? String == "invalid_arguments")
    locked = true
    precondition(connected(.run, action)["code"] as? String == "screen_locked")
    locked = false
    let count = starts.count
    precondition(connected(.run, action)["status"] as? String == "running")
    precondition(connected(.run, action)["status"] as? String == "running" && starts.count == count + 1)
    precondition(inbox.review == nil && app.panel == nil && app.agentQueueCount == 0)
    precondition(connected(.get, ["taskId": autoID], key: other)["code"] as? String == "task_unavailable")
    let automatic = starts.last!
    precondition(automatic.agentClient == "DeepSeek Harness" && automatic.delegation?["readOnly"] as? Bool == false)
    precondition(!String(describing: automatic.delegation).contains(secret))
    automatic.lease = original.lease
    automatic.receive(Event(type: "result", count: 1, answer: "已核实", modelUsed: receipt, reportJSON: body, reads: 1, actions: 0))
    automatic.complete(0)
    app.active = nil
    inbox.finished(automatic)
    let followID = connected(.status)["requestId"] as! String
    let continuation: AgentObject = ["requestId": followID, "taskId": autoID, "task": "继续核对"]
    precondition(connected(.resume, continuation)["status"] as? String == "running" && app.panel == nil)
    let continued = starts.last!
    precondition(continued.thread == automatic.thread && continued.lease?.href == automatic.lease?.href)
    precondition((continued.delegation?["context"] as? [String: String])?["marker"] == "SAMPLE")
    continued.receive(Event(type: "checkpoint", pending: true, webIssue: "browser_error_page"))
    continued.receive(Event(type: "error", message: "不要把 https://private.example 发给调用方"))
    continued.complete(1)
    app.active = nil
    inbox.finished(continued)
    let failure = connected(.get, ["taskId": followID])
    precondition(failure["status"] as? String == "uncertain" && failure["code"] as? String == "browser_error_page")
    precondition(!String(describing: failure).contains("private.example"))
    let pickerID = connected(.status)["requestId"] as! String
    let tabs = connected(.run, ["requestId": pickerID, "mode": "web", "task": "读取指定标签"])
    precondition(tabs["code"] as? String == "select_tabs" && app.panel == .agentTabs(pickerID))
    let previousPanel = app.panel
    let previousJob = inbox.review!
    let secondPicker = connected(.status)["requestId"] as! String
    _ = connected(.run, ["requestId": secondPicker, "mode": "web", "task": "另一个委派"])
    _ = connected(.cancel, ["taskId": pickerID])
    inbox.pump()
    precondition(previousPanel != app.panel && app.panel == .agentTabs(secondPicker))
    inbox.approve(previousJob)
    precondition(inbox.review?.id == secondPicker && app.panel?.jobID == secondPicker)
    _ = connected(.cancel, ["taskId": secondPicker])
    app.panel = .preferences
    let waiting = connected(.status)["requestId"] as! String
    precondition(connected(.run, ["requestId": waiting, "mode": "desktop", "task": "读取窗口"])["status"] as? String == "queued")
    let secondApp = Workspace(model: model, agentDefaults: settings)
    let stalePairings = secondApp.agentPairings
    secondApp.agentPairings["DeepSeek Harness"] = AgentCaller(dsh, pairing: other).fingerprint
    precondition(connected(.status)["approvalMode"] as? String == "manual")
    precondition(connected(.status, key: other)["approvalMode"] as? String == "manual")
    let rotated = secondApp.agentPairings
    // 模拟另一进程先读旧表、在轮换后才完成一次无关写入。旧实例和新启动的实例都要拒绝旧码。
    settings.set(stalePairings, forKey: "agentPairings")
    precondition(connected(.status)["approvalMode"] as? String == "manual")
    precondition(Workspace(model: model, agentDefaults: settings).pairedName(paired) == nil)
    settings.set(rotated, forKey: "agentPairings")
    secondApp.agentPairings.removeAll()
    settings.set(rotated, forKey: "agentPairings")
    let rotatedCaller = AgentCaller(dsh, pairing: other)
    precondition(Workspace(model: model, agentDefaults: settings).pairedName(rotatedCaller) == nil)
    settings.set(stalePairings, forKey: "agentPairings")
    app.agentPairings["Another client"] = AgentCaller("test", pairing: AgentCaller.newPairing()).fingerprint
    precondition(Workspace(model: model, agentDefaults: settings).pairedName(paired) == nil)
    precondition(connected(.status)["approvalMode"] as? String == "manual")
    app.panel = nil
    inbox.pump()
    precondition(inbox.review?.id == waiting && inbox.review?.readOnly == true && app.panel == .agentReview(waiting))
    app.agentEnabled = false
    precondition(app.panel == nil && connected(.status)["code"] as? String == "disabled")
    precondition(starts.count == count + 2)
    // 首次升级时还没有逐客户端记录，已有配对继续可用。撤销后即便旧表再次出现也不再生效。
    let legacySuite = "zerox-cu-upgrade-test." + UUID().uuidString
    let legacy = UserDefaults(suiteName: legacySuite)!
    defer { legacy.removePersistentDomain(forName: legacySuite) }
    legacy.set(["Codex": paired.fingerprint!], forKey: "agentPairings")
    let upgraded = Workspace(model: model, agentDefaults: legacy)
    precondition(upgraded.pairedName(paired) == "Codex")
    upgraded.agentPairings.removeAll()
    legacy.set(["Codex": paired.fingerprint!], forKey: "agentPairings")
    precondition(Workspace(model: model, agentDefaults: legacy).pairedName(paired) == nil)
    let invalid = UserDefaults(suiteName: "zerox-cu-test." + UUID().uuidString)!
    invalid.set(Data("{}".utf8), forKey: "modelSettings")
    precondition(ModelSettings.invalidSavedProfile(invalid))
    invalid.removeObject(forKey: "modelSettings")
    print("Agent 配对、免确认委派和追问、撤销、手动确认、标签选择、队列、幂等、连接隔离和网页诊断通过")
}
