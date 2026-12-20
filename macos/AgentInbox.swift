import AppKit

// 仅在主线程处理请求。任务 ID 由本次打开的 App 签发，既是查询凭据，也是超时重试时的去重依据。
private struct Ticket {
    let caller: AgentCaller
    let profile: ModelSettings
    let reasoning: Reasoning
    let expires = Date().addingTimeInterval(600)

    func matches(_ app: Workspace) -> Bool {
        profile.request == app.model.request && reasoning == app.reasoning
    }
}

final class AgentJob {
    let id: String
    let caller: AgentCaller
    var client: String { caller.name }
    let profile: ModelSettings
    let reasoning: Reasoning
    let signature: Data
    let draft: Draft
    let delegation: AgentObject
    let priorID: String?
    let priorTask: String?
    private let priorPage: String?
    let session: UUID
    var run: Run?
    var status = "queued"
    var message: String?
    var selectingTabs = false
    var successor: String?
    var readOnly: Bool { delegation["readOnly"] as? Bool ?? true }
    var needsTabs: Bool { priorID == nil && draft.mode == .web && draft.url.isEmpty }
    var canContinue: Bool {
        guard successor == nil, let run, !run.pending else { return false }
        return run.canContinue && ["completed", "partial", "needs_input"].contains(status)
    }

    fileprivate init(id: String, ticket: Ticket, args: AgentObject, signature: Data, prior: AgentJob?) throws {
        self.id = id
        self.profile = ticket.profile
        self.reasoning = ticket.reasoning
        self.caller = ticket.caller
        self.signature = signature
        self.priorID = prior?.id
        self.priorTask = prior?.draft.trimmed
        self.priorPage = prior?.run?.lease?.href
        self.session = prior?.session ?? UUID()
        var draft = prior?.run?.editableDraft ?? Draft(mode: args["mode"] as? String == "web" ? .web : .desktop,
            url: args["url"] as? String ?? "", browser: args["browser"] as? String == "isolated" ? .isolated : .system)
        draft.task = args["task"] as? String ?? ""
        self.draft = draft
        var body: AgentObject = prior?.delegation ?? ["readOnly": args["readOnly"] as? Bool ?? true]
        if let target = args["target"] { body["target"] = target }
        let previous = body["context"] as? AgentObject ?? [:]
        let merged = previous.merging(args["context"] as? AgentObject ?? [:]) { _, new in new }
        guard try JSONSerialization.data(withJSONObject: merged).count <= 12000 else { throw AgentError.invalid }
        body["context"] = merged
        let limits = body["constraints"] as? [String] ?? []
        body["constraints"] = (args["constraints"] as? [String] ?? []).reduce(into: limits) { acc, value in
            if !acc.contains(value) { acc.append(value) }
        }
        body["successCriteria"] = args["successCriteria"] ?? [String]()
        guard try JSONSerialization.data(withJSONObject: body).count <= 24000,
              (body["constraints"] as? [String] ?? []).count <= 12 else { throw AgentError.invalid }
        delegation = body
    }

    var reviewTarget: String {
        if needsTabs { return "由你选择已打开的标签页" }
        if draft.mode == .web {
            let browser = draft.browser == .isolated ? "独立窗口" : "系统浏览器"
            let page = priorPage.map { "上次核验的页面 · " + $0 } ?? draft.address?.absoluteString ?? ""
            let tabs = draft.tabs.map { "标签页 · " + ($0.host ?? $0.bundle) + " · " + $0.title }
            return ([browser + " · " + page] + tabs).joined(separator: "\n")
        }
        if let t = delegation["target"] as? [String: Int] {
            return "指定桌面窗口 · PID \(t["pid"] ?? 0) · 窗口 \(t["window_id"] ?? 0)"
        }
        return "桌面应用 · 未限定窗口"
    }

    var visibleDetails: String {
        guard let data = try? JSONSerialization.data(withJSONObject: delegation, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]) else { return "" }
        return String(decoding: data, as: UTF8.self)
    }

    func snapshot() -> AgentObject {
        var obj: AgentObject = ["status": status, "taskId": id, "sessionId": session.uuidString, "canContinue": canContinue]
        obj["message"] = message
        if status == "needs_approval" {
            obj["code"] = selectingTabs ? "select_tabs" : "review_task"
            obj["message"] = selectingTabs ? "请在 zerox-cu 中选择要使用的已打开标签页。" : "请在 zerox-cu App 中查看并确认这项任务。"
        }
        guard let run else { return obj }
        obj["progress"] = ["steps": run.steps, "calls": run.totalCalls, "elapsedMs": run.elapsedMs(),
                           "phase": run.state.live ? run.phase : run.outcomeLabel]
        if var model = run.modelUsed {
            model["source"] = "zerox-cu-app"
            obj["modelUsed"] = model
        }
        obj["pendingVerification"] = run.pending
        if let code = run.webIssue { obj["code"] = code }
        if run.cleanupWarning {
            obj["warnings"] = ["未能确认专用驱动已退出，请检查任务记录，不要重复提交。"]
        }
        if run.state == .success, ["completed", "partial", "needs_input"].contains(status), let report = run.report {
            obj["summary"] = report["summary"]
            obj["result"] = report["result"]
            obj["verification"] = ["verified": status == "completed", "uiReadback": true,
                                   "reads": run.reads, "actions": run.actionsCount, "evidence": report["evidence"] ?? []]
            obj["artifacts"] = ["result.json", "verification.json"]
        }
        return obj
    }
}

final class AgentInbox {
    private unowned let app: Workspace
    private var tickets = [String: Ticket]()
    private var jobs = [String: AgentJob]()
    private var queue = [String]()
    private var completed = [String]()
    private var closing = false
    private(set) var review: AgentJob?
    private let startRun: (Run) -> Void
    private let screenLocked: () -> Bool
    // 系统有时不提供会话标记。执行中仍由 Cua Driver 独立判断锁屏与屏保。
    private static func locked() -> Bool {
        let session = CGSessionCopyCurrentDictionary() as? [String: Any]
        return session?["CGSSessionScreenIsLocked"] as? Bool == true
    }
    private let lockedMessage = "Mac 已锁屏，请先由用户解锁。解锁后重新检查状态。"

    init(_ app: Workspace, screenLocked: @escaping () -> Bool = AgentInbox.locked, start: ((Run) -> Void)? = nil) {
        self.app = app
        self.screenLocked = screenLocked
        self.startRun = start ?? { [weak app] run in app?.execute(run) }
    }

    private var issue: String? {
        if ModelSettings.invalidSavedProfile() { return "模型配置损坏，请在「模型接入」中重新应用。" }
        if app.requiredIssue == nil && (app.check?.model != app.model.model || app.check?.provider != app.model.provider.rawValue) {
            return "请重新检查 App 当前模型和服务商。"
        }
        return app.requiredIssue
    }

    private func status(_ caller: AgentCaller) -> AgentObject {
        let config = ["provider": app.model.provider.rawValue, "model": app.model.model, "thinking": app.reasoning.rawValue]
        var obj: AgentObject = ["version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev",
            "configuredModel": config, "busy": app.isRunning, "queueLength": queue.count,
            "approvalMode": app.pairedName(caller) == nil ? "manual" : "automatic",
            "accessibility": app.check?.accessibility ?? false, "recording": app.check?.recording ?? false,
            "driver": app.check?.driver ?? "", "modelTested": app.verified]
        if app.testing { obj["status"] = "checking" }
        else if let issue { obj["status"] = "needs_input"; obj["message"] = issue }
        else if screenLocked() {
            obj["status"] = "needs_input"
            obj["code"] = "screen_locked"
            obj["message"] = lockedMessage
        } else {
            tickets = tickets.filter { $0.value.expires > Date() }
            if tickets.count >= 256 { return AgentError("busy", "请稍后再获取任务 ID。").result }
            let id = UUID().uuidString
            tickets[id] = Ticket(caller: caller, profile: app.model, reasoning: app.reasoning)
            obj["status"] = "ready"
            obj["requestId"] = id
        }
        return obj
    }

    func handle(_ request: AgentObject) -> AgentObject {
        do {
            guard let name = request["tool"] as? String, let tool = AgentTool(rawValue: name),
                  let client = request["client"] as? String, !client.isEmpty, client.utf8.count <= 64,
                  let args = request["arguments"] as? AgentObject else { throw AgentError.invalid }
            try tool.validate(args)
            guard !closing, app.agentEnabled else { throw AgentError("disabled", "请先在 zerox-cu 设置中允许 Agent 提交任务。") }
            let caller = AgentCaller(client, pairing: request["pairing"] as? String)
            if tool == .status { return status(caller) }
            if tool.submits { return try submit(args, caller).snapshot() }
            guard let id = args["taskId"] as? String, let job = jobs[id], job.caller == caller else { throw AgentError.missing }
            if tool == .cancel { cancel(job) }
            let result = job.snapshot()
            if tool == .artifact {
                guard let artifact = args["artifactId"] as? String,
                      let data = result[artifact == "result.json" ? "result" : "verification"] else {
                    throw AgentError("artifact_unavailable", "任务尚无这项结果。")
                }
                return ["status": job.status, "taskId": id, "artifactId": artifact, "mimeType": "application/json", "result": data]
            }
            return result
        } catch let error as AgentError { return error.result }
        catch { return AgentError.invalid.result }
    }

    private func submit(_ args: AgentObject, _ caller: AgentCaller) throws -> AgentJob {
        guard let id = args["requestId"] as? String else { throw AgentError.invalid }
        let signature = try JSONSerialization.data(withJSONObject: args.filter { $0.key != "waitSeconds" }, options: .sortedKeys)
        if let old = jobs[id] {
            guard old.caller == caller, old.signature == signature else {
                throw AgentError("id_conflict", "该 ID 已经用于另一项请求，未重复执行。")
            }
            return old
        }
        guard let ticket = tickets[id], ticket.caller == caller, ticket.expires > Date() else {
            throw AgentError("invalid_ticket", "请先调用 zerox_cu_status 获取本次打开期间的 requestId。如为重试，请先查询原任务。")
        }
        guard ticket.matches(app) else { throw AgentError("model_changed", "模型配置已改变，请重新核对。") }
        guard !app.testing, issue == nil else { throw AgentError("not_ready", issue ?? "环境检查中。") }
        guard !screenLocked() else { throw AgentError("screen_locked", lockedMessage) }
        guard queue.count < 8 else { throw AgentError("busy", "任务队列已满。") }
        var prior: AgentJob?
        if let task = args["taskId"] as? String {
            guard let parent = jobs[task], parent.caller == caller, parent.canContinue else { throw AgentError.missing }
            guard parent.profile.request == app.model.request, parent.reasoning == app.reasoning else {
                throw AgentError("model_changed", "继续任务前请切回原模型、服务地址和推理强度。")
            }
            prior = parent
        }
        let job = try AgentJob(id: id, ticket: ticket, args: args, signature: signature, prior: prior)
        tickets[id] = nil
        jobs[id] = job
        prior?.successor = id
        queue.append(id)
        app.agentQueueCount = queue.count
        DispatchQueue.main.asyncAfter(deadline: .now() + 600) { [weak self] in
            if let item = self?.jobs[id], item.run == nil, self?.queue.contains(id) == true { self?.cancel(item) }
        }
        pump()
        return job
    }

    func pump() {
        guard !closing, app.agentEnabled, review == nil, !app.testing, !app.isRunning, app.panel == nil,
              let id = queue.first, let job = jobs[id] else { return }
        guard job.profile.request == app.model.request, job.reasoning == app.reasoning, issue == nil else {
            return finishWaiting(job, "failed", issue ?? "排队期间模型或推理强度已改变，未执行。")
        }
        guard !screenLocked() else { return finishWaiting(job, "needs_input", lockedMessage) }
        review = job
        // 到达队首时复核配对，撤销后排队中的任务也会恢复为逐次确认。
        if app.pairedName(job.caller) != nil {
            approve(job)
            return
        }
        job.status = "needs_approval"
        app.panel = .agentReview(job.id)
        NSApp?.requestUserAttention(.informationalRequest)
    }

    func approve(_ job: AgentJob, tabs: [WebTab] = []) {
        guard review === job, !closing, app.agentEnabled, !app.isRunning, !app.testing else { return }
        guard job.profile.request == app.model.request, job.reasoning == app.reasoning, issue == nil else {
            return finishWaiting(job, "failed", issue ?? "确认前配置已改变，未执行。")
        }
        guard !screenLocked() else { return finishWaiting(job, "needs_input", lockedMessage) }
        if job.needsTabs && tabs.isEmpty {
            job.status = "needs_approval"
            job.selectingTabs = true
            app.panel = .agentTabs(job.id)
            NSApp?.requestUserAttention(.informationalRequest)
            return
        }
        var draft = job.draft
        if job.needsTabs { draft.useTabs(tabs) }
        let run = Run(draft, profile: app.model)
        run.thread = job.session
        run.delegation = job.delegation
        run.agentClient = app.pairedName(job.caller) ?? job.client
        if let id = job.priorID {
            guard let parent = jobs[id]?.run, let answer = parent.answer, parent.state == .success else {
                return finishWaiting(job, "failed", "原任务已不可用，未继续。")
            }
            run.past = Array((parent.past + [parent.exchange(answer)]).suffix(8))
            run.lease = parent.lease
            run.browserPID = parent.browserPID
        }
        dequeue(job)
        job.run = run
        job.status = "running"
        startRun(run)
    }

    private func dequeue(_ job: AgentJob) {
        queue.removeAll { $0 == job.id }
        app.agentQueueCount = queue.count
        if review === job { review = nil; app.panel = nil }
    }

    private func record(_ job: AgentJob) {
        completed.append(job.id)
        while completed.count > 20 { jobs[completed.removeFirst()] = nil }
        DispatchQueue.main.async { [weak self] in self?.pump() }
    }

    private func finishWaiting(_ job: AgentJob, _ status: String, _ message: String) {
        dequeue(job)
        if let prior = job.priorID { jobs[prior]?.successor = nil }
        job.status = status
        job.message = message
        record(job)
    }

    func cancel(_ job: AgentJob) {
        if queue.contains(job.id) { finishWaiting(job, "cancelled", "任务未获批准或已取消，没有执行。") }
        else if let run = job.run, run.id == app.active {
            job.status = "stopping"
            app.stop()
        }
    }

    func finished(_ run: Run) {
        guard let job = jobs.values.first(where: { $0.run === run }) else { pump(); return }
        // 只转发固定诊断，不把地址、标签标题或上游错误内容传给其他 Agent。
        let webIssues = [
            "browser_error_page": "浏览器显示加载错误页。请检查网址、网络或证书。",
            "page_load_timeout": "等待网页加载超时，任务标签仍为空白页。请检查网址和网络。",
            "page_unavailable": "未能读取浏览器的网页区域。请检查窗口是否正常显示、页面是否加载完成。",
            "page_empty": "仅有网页标题和地址，未读到正文、控件或有效截图。请检查加载状态和录屏权限。",
            "page_changed": "任务窗口、标签或页面地址已改变，无法核实原页面。请检查目标页面。"
        ]
        if let code = run.webIssue, let reason = webIssues[code] {
            job.status = run.pending ? "uncertain" : "needs_input"
            job.message = reason + (run.pending ? "有操作尚未核实，请检查原窗口，勿重复提交。" : "")
        } else if run.pending {
            job.status = "uncertain"
            job.message = "已发出操作但未核实结果，请先检查界面。不要重复提交。"
        } else if run.state == .stopped {
            job.status = "cancelled"
        } else if run.state == .success, let result = run.report?["status"] as? String,
                  ["completed", "partial", "needs_input"].contains(result),
                  run.modelUsed?["thinking"] == job.reasoning.rawValue {
            job.status = result
        } else {
            // 仅向调用方发送已知问题和处理建议，错误原文可能包含本机路径、服务地址或上游响应。
            let detail = run.issue ?? ""
            if detail.hasPrefix("Mac 已锁屏") || detail.contains("屏幕保护程序") {
                job.status = "needs_input"
                job.message = "Mac 已锁屏或正在显示屏保，请解锁后检查任务进度。"
            } else {
                job.status = "failed"
                if detail.contains("模型") || detail.contains("凭据") || detail.contains("API Key") {
                    job.message = "模型调用或配置校验未通过，请在 zerox-cu 中核对模型接入与任务记录。"
                } else if detail.contains("超时") || detail.contains("上限") {
                    job.message = "达到时间或轮数上限。请检查当前进度，勿重复执行。"
                } else {
                    job.message = "任务未完成。请在 zerox-cu 中检查目标界面和任务记录，勿直接重试。"
                }
            }
        }
        record(job)
    }

    func forget(_ runID: UUID) {
        let ids = jobs.values.filter { $0.run?.id == runID }.map(\.id)
        for id in ids { jobs[id] = nil; completed.removeAll { $0 == id } }
    }

    func clear() {
        for id in completed { jobs[id] = nil }
        completed.removeAll()
        tickets.removeAll()
    }

    func disable() {
        for id in queue { if let job = jobs[id] { cancel(job) } }
        clear()
    }

    func shutdown() { closing = true; disable() }
}
