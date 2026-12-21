import AppKit
import SwiftUI

enum Mode: String, CaseIterable, Identifiable {
    case desktop, web
    var id: Self { self }
    var title: String { self == .desktop ? "桌面应用" : "网页" }
    var symbol: String { self == .desktop ? "macwindow" : "globe" }
}

enum WebMode: String {
    case system, isolated
}

struct Draft {
    var mode: Mode = .desktop
    var url = ""
    var task = ""
    var browser = WebMode.system
    var tabs = [WebTab]()
    var usesTabs: Bool { mode == .web && !tabs.isEmpty }
    mutating func useTabs(_ selection: [WebTab]) {
        browser = .system
        url = ""
        tabs = selection
    }
    static let calculator = Draft(task: "打开计算器，计算 1234 × 5678")
    static let apple = Draft(mode: .web, task: "在 Apple 中国官网查找最新的 MacBook Pro，查看起售价")
    var trimmed: String { task.trimmingCharacters(in: .whitespacesAndNewlines) }
    var needsTabSelection: Bool {
        guard mode == .web, browser == .system, tabs.isEmpty, address == nil,
              !task.localizedCaseInsensitiveContains("://"), !task.localizedCaseInsensitiveContains("www.") else { return false }
        let pattern = #"(?:当前|现在的|正在浏览的?|浏览器[里中上]|打开[的了]|这些|这个|这几|这[一二三四五六七八九十两\d]+个).{0,12}(?:网页|页面|标签页?|tabs?\b)|\b(?:current|active|open|opened|these|selected) (?:browser )?(?:tabs?|pages?)\b"#
        return task.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
    }
    var invalidAddress: Bool {
        mode == .web && !url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && address == nil
    }
    var address: URL? {
        var raw = url.trimmingCharacters(in: .whitespacesAndNewlines)
        if raw.hasPrefix("["), raw.hasSuffix(")"), let cut = raw.range(of: "](") {
            raw = String(raw[cut.upperBound...].dropLast())
        }
        guard !raw.isEmpty, raw.rangeOfCharacter(from: .whitespacesAndNewlines) == nil else { return nil }
        if !raw.contains("://") { raw = "https://" + raw }
        guard let result = URL(string: raw), ["https","http"].contains(result.scheme?.lowercased()),
              let host = result.host, !host.isEmpty, result.user == nil, result.password == nil,
              host.contains(".") || host == "localhost" || host.contains(":") else { return nil }
        return result
    }
}

enum Panel: Hashable, Identifiable {
    case environment, tools, preferences, model, tabs
    case agentReview(String), agentTabs(String)
    var id: Self { self }
    var jobID: String? {
        switch self {
        case .agentReview(let id), .agentTabs(let id): return id
        default: return nil
        }
    }
}

enum Reasoning: String, CaseIterable, Identifiable {
    case off, low, high, max
    var id: Self { self }
    var title: String { self == .off ? "极速" : self == .low ? "快速" : self == .high ? "标准" : "深入" }
}

enum Outcome {
    case running, stopping, stopped, success, failed
    var label: String {
        switch self {
        case .running: return "执行中"
        case .stopping: return "正在停止"
        case .stopped: return "已停止"
        case .success: return "已完成"
        case .failed: return "未完成"
        }
    }
    var live: Bool { self == .running || self == .stopping }
}

let actions = [
    "launch_app": "打开应用", "list_apps": "查找应用", "list_windows": "定位窗口",
    "get_window_state": "读取窗口", "click": "点击", "double_click": "双击", "right_click": "右键点击",
    "scroll": "滚动", "move_cursor": "移动虚拟指针", "window_hover": "悬停网页", "drag": "拖动", "press_key": "按键",
    "hotkey": "组合键", "type_text": "输入文字", "set_value": "填写内容", "invoke_menu": "选择菜单",
    "run_steps": "连续操作", "verify_state": "验证界面", "bring_to_front": "切换窗口", "set_window_frame": "调整窗口",
    "zoom": "放大检查", "get_screen_size": "读取屏幕尺寸", "get_guide": "读取操作说明", "get_cursor_position": "定位指针",
    "browser_navigate": "打开网页", "get_browser_state": "读取网页",
    "browser_click": "点击网页", "browser_right_click": "右键点击网页", "browser_type": "填写网页", "browser_pointer": "滚动或悬停",
    "rightClick": "右键点击", "dismissMenu": "关闭右键菜单",
    "open": "打开任务网页", "search": "搜索公开网页", "attach": "核对所选标签页", "resume": "核对上次的页面",
    "read": "读取网页", "find": "在网页内查找",
    "go": "前往网页", "hover": "悬停", "type": "填写网页", "tabs": "查看任务标签", "selectTab": "切换任务标签"
]

func actionTitle(_ calls: [String]) -> String {
    var groups = [(String, Int)]()
    for key in calls {
        let label = actions[key] ?? key
        if groups.last?.0 == label { groups[groups.count - 1].1 += 1 }
        else { groups.append((label, 1)) }
    }
    return groups.isEmpty ? "整理信息" : groups.map { $0.0 + ($0.1 > 1 ? " ×\($0.1)" : "") }.joined(separator: " → ")
}

// 长脚本常在每次点击后回读，优先显示次数，具体顺序保留在悬停说明里。
func actionSummary(_ calls: [String]) -> String {
    let full = actionTitle(calls)
    guard calls.count > 5 && full.count > 27 else { return full }
    var seen = Set<String>()
    let distinct = calls.filter { seen.insert($0).inserted }
    let counts = Dictionary(grouping: calls, by: { $0 }).mapValues(\.count)
    let labels = distinct.prefix(4).map { (actions[$0] ?? $0) + " \(counts[$0] ?? 1) 次" }
    return labels.joined(separator: " · ") + (distinct.count > 4 ? " 等" : "")
}

struct Record: Identifiable {
    let id = UUID()
    var number: Int?
    var text: String
    var details: String?
    var failed = false
    var page: String?
    var actions: String?
}

struct BrowserInfo {
    var app: URL?
    var name: String { app?.deletingPathExtension().lastPathComponent ?? "未找到默认浏览器" }
    var icon: NSImage? { app.map { NSWorkspace.shared.icon(forFile: $0.path) } }
    static func resolve(_ address: URL? = nil) -> BrowserInfo {
        let sample = URL(string: (address?.scheme == "http" ? "http" : "https") + "://example.com/")!
        return BrowserInfo(app: NSWorkspace.shared.urlForApplication(toOpen: sample))
    }
}

struct Exchange: Identifiable {
    let id: UUID
    let request: String
    let response: String
    let steps: Int
    let elapsedMs: Int
}

func taskTime(_ elapsedMs: Int) -> String {
    let seconds = elapsedMs / 1000
    if seconds < 3600 { return String(format: "%02d:%02d", seconds / 60, seconds % 60) }
    return String(format: "%d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60)
}

struct PreviewFrame: Identifiable {
    let id = UUID()
    let step: Int
    let image: NSImage
    var reviewScreen: Int?
}

final class Run: ObservableObject, Identifiable {
    let id = UUID()
    let draft: Draft
    let profile: ModelSettings
    var thread = UUID()
    var past: [Exchange] = []
    var lease: WebLease?
    var agentClient: String?
    var delegation: AgentObject?
    private(set) var cleanupWarning = false
    private(set) var webIssue: String?
    private(set) var modelUsed: [String: String]?
    private(set) var report: AgentObject?
    private(set) var reads = 0
    private(set) var actionsCount = 0
    var title: String { past.first?.request ?? draft.trimmed }
    var editableDraft: Draft {
        var copy = draft
        if let tabs = lease?.tabs { copy.tabs = tabs }
        return copy
    }
    var site: String {
        guard let host = pageHost ?? lease.flatMap({ URL(string: $0.href)?.host }) ?? draft.address?.host else {
            if draft.usesTabs { return "已选 \(draft.tabs.count) 个标签页" }
            return state.live ? "自动选择网站" : "网页"
        }
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }
    @Published private var pageHost: String?
    @Published var browserName: String?
    @Published var browserPID: Int?
    @Published var reply = ""
    @Published var frames = [PreviewFrame]()
    let started = ContinuousClock.now
    private var finished: ContinuousClock.Instant?
    @Published var state: Outcome = .running
    @Published var phase = "正在准备任务"
    @Published var history = [Record]()
    @Published var plan = [String]()
    @Published var answer: String?
    @Published var issue: String?
    @Published var steps = 0
    @Published var totalCalls = 0
    @Published var totalImages = 0
    @Published var turns = 0
    private var pendingActions = [String]()
    private var progress = ""
    private var recovery: [String: Any]?
    private var previousCalls = 0
    private var previousImages = 0
    private(set) var previousSteps = 0
    private var previousDuration = Duration.zero
    @Published private(set) var pending = false
    @Published private var changedPage = false

    init(_ draft: Draft, profile: ModelSettings = ModelSettings()) {
        self.draft = draft
        self.profile = profile
    }

    // 每轮从开始执行计时。中断后继续只累计运行时间，独立追问另起一轮。
    private func elapsed(at now: ContinuousClock.Instant) -> Duration {
        previousDuration + max(.zero, started.duration(to: finished ?? now))
    }

    func elapsedMs(at now: ContinuousClock.Instant = .now) -> Int {
        let parts = elapsed(at: now).components
        return Int(parts.seconds * 1000 + parts.attoseconds / 1_000_000_000_000_000)
    }

    func exchange(_ answer: String) -> Exchange {
        Exchange(id: id, request: draft.trimmed, response: answer, steps: steps, elapsedMs: elapsedMs())
    }

    var requestBody: [String: Any] {
        var messages = [[String: String]]()
        for item in past.suffix(8) {
            messages.append(["id": item.id.uuidString + "-user", "role": "user", "content": String(item.request.prefix(2200))])
            messages.append(["id": item.id.uuidString + "-answer", "role": "assistant", "content": String(item.response.prefix(3200))])
        }
        messages.append(["id": id.uuidString + "-user", "role": "user", "content": draft.trimmed])
        var state = [String: Any]()
        if let lease, draft.mode == .web { state["lease"] = lease.state }
        state["recovery"] = recovery
        return ["threadId": thread.uuidString, "runId": id.uuidString, "state": state, "messages": messages,
                "tools": [], "context": [], "forwardedProps": [String: Any]()]
    }

    var outcomeLabel: String {
        if state == .failed {
            switch webIssue {
            case "page_load_timeout": return "网页加载超时"
            case "browser_error_page": return "浏览器加载失败"
            case "page_unavailable", "page_empty": return "网页暂不可读"
            case "page_changed": return "目标页面已变化"
            default: break
            }
        }
        if pending && !state.live { return "待核实" }
        guard state == .success else { return state.label }
        switch report?["status"] as? String {
        case "partial": return "部分完成"
        case "needs_input": return "需要补充信息"
        default: return state.label
        }
    }

    var canContinue: Bool {
        state == .success && (draft.mode == .desktop || lease != nil)
    }

    var canResume: Bool { state == .failed || state == .stopped }
    var canReselect: Bool { canResume && draft.mode == .web && draft.browser == .system }
    var needsSelection: Bool { canReselect && (changedPage || (lease == nil && (pending || draft.usesTabs))) }
    var resumeTask: String {
        let extra = reply.trimmingCharacters(in: .whitespacesAndNewlines)
        return extra.isEmpty ? draft.trimmed : draft.trimmed + "\n\n补充说明\n" + extra
    }

    // 继续使用原对话，只把进度摘要和已核实的页面交给新引擎。历史画面仅留在本机，不能用于点击。
    func resumed(profile: ModelSettings, tabs: [WebTab]? = nil) -> Run {
        var next = draft
        next.task = resumeTask
        if let tabs { next.useTabs(tabs) }
        let run = Run(next, profile: profile)
        run.past = past
        run.thread = thread
        run.lease = tabs == nil ? lease : nil
        run.browserName = browserName
        run.browserPID = browserPID
        run.plan = plan
        run.frames = frames
        run.previousDuration = elapsed(at: .now)
        run.steps = steps
        run.previousSteps = steps
        run.totalCalls = totalCalls
        run.previousCalls = totalCalls
        run.totalImages = totalImages
        run.previousImages = totalImages
        run.pending = pending
        run.progress = progress
        let recent = history.compactMap { item -> String? in
            guard let number = item.number else { return nil }
            return String(("\(number) " + item.text + (item.failed ? "（遇阻）" : "") +
                           (item.page.map { " · " + $0 } ?? "")).prefix(240))
        }
        run.recovery = ["steps": steps, "pending": pending, "recent": Array(recent.suffix(12)), "plan": plan,
                        "issue": String((issue ?? state.label).prefix(900)), "progress": progress]
        run.history = history
        run.history.append(Record(text: tabs == nil ? "继续任务" : "从重新选择的标签页继续",
                                  details: pending ? "先检查上次操作是否已生效" : "重新核对当前界面"))
        run.phase = "正在恢复任务进度"
        return run
    }

    private func addPreview(_ event: Event, step: Int) {
        guard let raw = event.preview, let data = Data(base64Encoded: raw), let image = NSImage(data: data) else { return }
        if frames.last?.step == step { frames.removeLast() }
        frames.append(PreviewFrame(step: step, image: image, reviewScreen: event.reviewScreen))
        if frames.count > 6 { frames.removeFirst() }
    }

    func receive(_ event: Event) {
        if state == .stopping && !["result", "checkpoint", "observed"].contains(event.type) { return }
        let step = event.number.map { previousSteps + $0 } ?? steps
        switch event.type {
        case "phase": phase = event.message ?? phase
        case "browser":
            browserName = event.name
            if draft.browser == .isolated, let pid = event.pid { browserPID = pid }
        case "step":
            steps = step
            phase = "正在执行第 \(steps) 步"
        case "checkpoint":
            if event.cleanupWarning == true { cleanupWarning = true }
            if let code = event.webIssue { webIssue = code }
            if let receipt = event.modelUsed { modelUsed = receipt }
            if let value = event.pending { pending = value }
            if let value = event.needsSelection { changedPage = value }
            if let message = event.message { progress = message }
            if let current = event.lease {
                lease = current
                pageHost = URL(string: current.href)?.host
            }
            addPreview(event, step: step)
        case "action":
            let label = actions[event.operation ?? event.name ?? ""] ?? "正在操作"
            phase = event.scanned.map { "本机识别 · 第 \($0) 屏 · \(label)" } ?? label
            if let name = event.name { pendingActions.append(name) }
            totalCalls += 1
        case "observed":
            pendingActions.removeAll()
            if let host = event.pageHost { pageHost = host }
            let count = event.images ?? 0
            totalImages += count
            addPreview(event, step: step)
            let ms = event.elapsed ?? 0
            let duration = ms < 1000 ? "\(ms) 毫秒" : String(format: "%.1f 秒", Double(ms) / 1000)
            let detail = (event.message.map { $0 + "  ·  " } ?? "") + duration + (count > 0 ? "  ·  \(count) 张回传图" : "")
            let failed = event.failed == true
            let raw = actionTitle(event.calls ?? [])
            let title: String
            if let index = event.reviewScreen {
                title = "复查历史截图 · 第 \(index) 屏"
            } else if let scanned = event.scanned {
                title = "本机识别 \(scanned) 屏" + ((event.calls ?? []).contains("click") ? " → 点击并回读" : "")
            } else {
                title = actionSummary(event.operations ?? event.calls ?? [])
            }
            history.append(Record(number: step, text: title, details: detail, failed: failed,
                                  page: event.pageTitle, actions: title == raw ? nil : raw))
            if state != .stopping { phase = failed ? "正在检查上一步的结果" : "模型正在核对结果" }
        case "plan": plan = event.steps ?? []
        case "notice":
            if let text = event.message { history.append(Record(text: text)) }
        case "error": issue = event.message
        case "result":
            if let json = event.reportJSON {
                report = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? AgentObject
            }
            if let receipt = event.modelUsed { modelUsed = receipt }
            reads = event.reads ?? 0
            actionsCount = event.actions ?? 0
            answer = event.answer
            lease = event.lease ?? lease
            if let images = event.images { totalImages = previousImages + images }
            if let count = event.count { totalCalls = previousCalls + count }
            turns = event.turns ?? turns
        default: break
        }
    }

    func complete(_ code: Int32, at end: ContinuousClock.Instant = .now) {
        guard finished == nil else { return }
        finished = end
        if !pendingActions.isEmpty {
            history.append(Record(number: steps, text: actionSummary(pendingActions), details: "这一步中途停止，请检查实际界面。", failed: true))
            pendingActions.removeAll()
        }
        if state == .stopping {
            state = .stopped
        } else if delegation != nil && (report == nil || modelUsed?["model"] != profile.model ||
                    modelUsed?["provider"] != profile.provider.rawValue || pending || reads < 1) {
            issue = issue ?? "未收到可核对的模型请求或界面结果。"
            state = .failed
        } else if answer != nil && code == 0 {
            state = .success
        } else {
            if issue == nil { issue = "执行引擎意外退出。请在「环境检查」中重新检测，然后检查目标窗口。" }
            state = .failed
        }
    }
}

final class Workspace: ObservableObject {
    @Published var draft = Draft()
    @Published var history = [Run]()
    @Published var selected: UUID?
    @Published var active: UUID?
    @Published var panel: Panel? {
        didSet { if panel == nil { DispatchQueue.main.async { [weak self] in self?.agents.pump() } } }
    }
    lazy var agents = AgentInbox(self)
    @Published var agentIssue: String?
    @Published var agentQueueCount = 0
    private let agentDefaults: UserDefaults
    private let savedAgentSettings: () -> [String: Any]

    // 旧版只有整张配对表。新版另存每个客户端当前有效的摘要，空串表示已撤销。
    // 即使另一个实例稍后写回旧表，也不能用它恢复已撤销或已轮换的码。
    private static func pairingKey(_ name: String) -> String { "agentPairing." + name }

    private static func validPairings(_ settings: [String: Any]) -> [String: String] {
        let pairs = settings["agentPairings"] as? [String: String] ?? [:]
        return pairs.filter { name, digest in
            guard let expected = settings[pairingKey(name)] else { return true }
            return !digest.isEmpty && expected as? String == digest
        }
    }

    @Published var agentPairings: [String: String] {
        didSet {
            let changed = Set(oldValue.keys).union(agentPairings.keys).filter { oldValue[$0] != agentPairings[$0] }
            guard !changed.isEmpty else { return }
            for name in changed {
                agentDefaults.set(agentPairings[name] ?? "", forKey: Self.pairingKey(name))
            }
            var saved = Self.validPairings(savedAgentSettings())
            for name in changed { saved[name] = agentPairings[name] }
            agentDefaults.set(saved, forKey: "agentPairings")
        }
    }

    func pairedName(_ caller: AgentCaller) -> String? {
        guard let fingerprint = caller.fingerprint,
              let name = agentPairings.first(where: { $0.value == fingerprint })?.key else { return nil }
        // 仅在本实例和持久设置都认可该配对时免确认。外部撤销、轮换或无法读取时回到逐次确认。
        let saved = savedAgentSettings()
        guard saved["agentEnabled"] as? Bool != false, Self.validPairings(saved)[name] == fingerprint else { return nil }
        return name
    }
    @Published var agentEnabled: Bool {
        didSet {
            agentDefaults.set(agentEnabled, forKey: "agentEnabled")
            if !agentEnabled { agents.disable() }
        }
    }
    @Published var sidebar = true
    @Published var browser = BrowserInfo.resolve()
    @Published var check: Event?
    @Published var checkFailure: String?
    @Published var testing = false
    @Published var checkProgress = ""
    @Published var verified = false
    @Published var recipes = [Recipe]()
    @Published private(set) var model: ModelSettings
    @Published private(set) var sessionKey = ""
    @Published private(set) var usingSavedKey = false
    @Published private(set) var keyIssue: String?
    var recheckOnReturn = false
    @Published var reasoning = Reasoning(rawValue: UserDefaults.standard.string(forKey: "reasoning") ?? "") ?? .off {
        didSet { UserDefaults.standard.set(reasoning.rawValue, forKey: "reasoning") }
    }
    @Published var maxTurns = UserDefaults.standard.integer(forKey: "turns").clamped(or: 100, limit: 2000) {
        didSet { UserDefaults.standard.set(maxTurns, forKey: "turns") }
    }
    @Published var minutes = UserDefaults.standard.integer(forKey: "minutes").clamped(or: 30, limit: 1440) {
        didSet { UserDefaults.standard.set(minutes, forKey: "minutes") }
    }
    private var pipe: EnginePipe?
    private var inspector: EnginePipe?
    var onIdle: (() -> Void)?
    init(model: ModelSettings = ModelSettings.load(), agentDefaults: UserDefaults? = nil) {
        self.model = model
        self.agentDefaults = agentDefaults ?? .standard
        // 正式 App 只从自己的持久域读取授权，忽略启动参数和全局偏好中同名的键。
        let load = {
            agentDefaults?.dictionaryRepresentation() ??
                Bundle.main.bundleIdentifier.flatMap { UserDefaults.standard.persistentDomain(forName: $0) } ?? [:]
        }
        savedAgentSettings = load
        let saved = load()
        agentEnabled = saved["agentEnabled"] as? Bool ?? true
        agentPairings = Self.validPairings(saved)
    }
    var viewing: Run? { history.first { $0.id == selected } }
    var isRunning: Bool { active != nil }
    var requiredIssue: String? {
        if let error = checkFailure { return error }
        guard let check else { return "请先检查运行环境" }
        if let error = check.localError { return error }
        if check.sandbox != true { return "请检查内置引擎" }
        if check.driver == nil { return check.driverPath == nil ? "需要安装 Cua Driver" : "请检查 Cua Driver" }
        if check.accessibility != true { return "请为 CuaDriver 开启辅助功能" }
        if let keyIssue { return keyIssue }
        if check.modelError != nil || check.source == nil { return "请配置模型和 API Key" }
        if check.apiError != nil { return "模型测试未通过，请检查配置" }
        return nil
    }
    var reminder: String? {
        if testing { return nil }
        return requiredIssue ?? (check?.recording == true ? nil : "屏幕录制未开启，目前只能读取辅助功能树")
    }
    var environmentOK: Bool { !testing && reminder == nil }
    var canStart: Bool {
        guard !isRunning, !testing else { return false }
        if requiredIssue != nil { return true }
        return !draft.trimmed.isEmpty && draft.trimmed.utf16.count <= 32000 && !draft.invalidAddress
    }

    func loadKey() {
        do {
            let expected = ModelKeys.saved(model.account)
            sessionKey = try ModelKeys.read(model.account)
            usingSavedKey = !sessionKey.isEmpty
            keyIssue = expected && !usingSavedKey ? "未找到已保存的密钥，请在「模型接入」中核对。" : nil
        } catch {
            sessionKey = ""
            usingSavedKey = false
            keyIssue = "无法读取钥匙串，请在「模型接入」中重新输入密钥。"
        }
    }

    func applyModel(_ next: ModelSettings, key: String, remember: Bool, clear: Bool, live: Bool) throws {
        guard !testing, !isRunning, next.issue == nil else { return }
        let changed = next.account != model.account
        let value = key.trimmingCharacters(in: .whitespacesAndNewlines)
        if clear && ModelKeys.saved(next.account) { try ModelKeys.remove(next.account) }
        if remember && !value.isEmpty { try ModelKeys.write(value, account: next.account) }
        next.save()
        model = ModelSettings.load()
        if !value.isEmpty {
            sessionKey = value
            usingSavedKey = remember
            keyIssue = nil
        } else if changed || clear || keyIssue != nil { loadKey() }
        verified = false
        check = nil
        panel = .environment
        diagnose(live: live)
    }

    private var modelRequest: [String: Any] {
        ["profile": model.request, "key": sessionKey, "saved": usingSavedKey]
    }

    func diagnose(live: Bool = false, install: Bool = false, prompt: Bool = false) {
        guard !testing, !isRunning else { return }
        browser = .resolve(draft.address)
        let tester = EnginePipe()
        inspector = tester
        testing = true
        checkProgress = install ? "正在准备安装" : prompt ? "请确认系统权限" : live ? "正在检查环境并测试模型" : "正在检查环境"
        checkFailure = nil
        verified = false
        var request = modelRequest
        request["mode"] = install ? "setup" : "doctor"
        request["live"] = live
        request["requestPermissions"] = prompt
        do {
            try tester.start(request, event: { [weak self] event in
                guard let self else { return }
                switch event.type {
                case "health": self.check = event
                case "phase": self.checkProgress = event.message ?? self.checkProgress
                case "connected": self.verified = true
                case "recipes": self.recipes = event.items ?? []
                case "error": self.checkFailure = event.message
                default: break
                }
            }, finish: { [weak self] code in
                guard let self else { return }
                if code != 0 && self.checkFailure == nil { self.checkFailure = "未能启动本地引擎，请检查安装。" }
                self.testing = false
                self.inspector = nil
                self.agents.pump()
                if self.recheckOnReturn && NSApp.isActive && self.panel == .environment {
                    self.recheckOnReturn = false
                    self.diagnose()
                }
            })
        } catch {
            testing = false
            inspector = nil
            checkFailure = "无法启动内置的 Node.js 引擎。"
        }
    }

    func prepare(_ next: Draft = Draft()) {
        guard !isRunning else { selected = active; return }
        selected = nil
        draft = next
        browser = .resolve(next.address)
    }

    func start() {
        guard panel == nil, !isRunning else { return }
        if let prior = viewing {
            if prior.canResume { resume(prior) } else { followUp(prior) }
            return
        }
        guard canStart else { return }
        guard requiredIssue == nil else { panel = .environment; return }
        guard !draft.needsTabSelection else { panel = .tabs; return }
        let run = Run(draft, profile: model)
        draft = Draft()
        execute(run)
    }

    func resume(_ prior: Run, tabs: [WebTab]? = nil) {
        guard prior.delegation == nil, prior.id == selected, !isRunning, !testing, panel == nil, prior.canResume,
              prior.resumeTask.utf16.count <= 32000 else { return }
        guard prior.profile.canContinue(with: model) else { panel = .model; return }
        guard requiredIssue == nil else { panel = .environment; return }
        if let tabs {
            guard prior.canReselect, !tabs.isEmpty else { return }
        } else if prior.needsSelection { panel = .tabs; return }
        let run = prior.resumed(profile: model, tabs: tabs)
        history.removeAll { $0.id == prior.id }
        execute(run)
    }

    func followUp(_ prior: Run) {
        let text = prior.reply.trimmingCharacters(in: .whitespacesAndNewlines)
        guard prior.delegation == nil, prior.id == selected, !isRunning, !testing, panel == nil, prior.canContinue,
              !text.isEmpty, text.utf16.count <= 32000, let answer = prior.answer else { return }
        guard prior.profile.canContinue(with: model) else { panel = .model; return }
        guard requiredIssue == nil else { panel = .environment; return }
        var next = prior.editableDraft
        next.task = text
        let run = Run(next, profile: model)
        run.past = prior.past + [prior.exchange(answer)]
        run.thread = prior.thread
        run.lease = prior.lease
        run.browserName = prior.browserName
        run.browserPID = prior.browserPID
        history.removeAll { $0.id == prior.id }
        execute(run)
    }

    func execute(_ run: Run) {
        for item in history where item.frames.count > 1 { item.frames = Array(item.frames.suffix(1)) }
        history.insert(run, at: 0)
        if history.count > 20 { agents.forget(history.removeLast().id) }
        selected = run.id
        active = run.id
        var request = modelRequest
        request["delegation"] = run.delegation
        if run.delegation != nil { request["expectedSource"] = check?.source }
        request.merge(["mode": run.draft.mode.rawValue, "run": run.requestBody,
            "thinking": reasoning.rawValue, "maxTurns": maxTurns, "timeout": minutes * 60]) { _, value in value }
        if run.draft.mode == .web {
            request["url"] = run.draft.address?.absoluteString
            request["browser"] = run.draft.browser.rawValue
            if run.draft.usesTabs && run.lease == nil { request["tabs"] = run.draft.tabs.map(\.state) }
        }
        let engine = EnginePipe()
        pipe = engine
        do {
            try engine.start(request, event: { [weak self] event in
                if event.type == "recipes" { self?.recipes = event.items ?? [] }
                else { run.receive(event) }
            }, finish: { [weak self] code in
                run.complete(code)
                self?.active = nil
                self?.pipe = nil
                self?.agents.finished(run)
                self?.onIdle?()
            })
        } catch {
            run.issue = "无法启动执行引擎，请检查应用安装。"
            run.complete(1)
            active = nil
            pipe = nil
            agents.finished(run)
        }
    }

    func stop() {
        guard let run = history.first(where: { $0.id == active }), run.state == .running else { return }
        run.state = .stopping
        run.phase = "正在关闭本次连接"
        pipe?.stop()
    }

    func forget(_ id: UUID) {
        guard active != id else { return }
        agents.forget(id)
        if selected == id { selected = nil }
        history.removeAll { $0.id == id }
    }

    func closeInspector() { inspector?.stop() }
}

private extension Int {
    func clamped(or fallback: Int, limit: Int) -> Int { (1...limit).contains(self) ? self : fallback }
}
