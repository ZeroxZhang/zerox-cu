import Foundation

struct Recipe: Decodable, Identifiable {
    let id: String
    let mode: String
    let steps: [String]
    let builtIn: Bool?
}

struct WebTab: Decodable, Identifiable, Equatable {
    let pid, window_id, tab, tabCount: Int
    let bundle, title, windowKey: String
    let active: Bool
    let host, pageKey: String?
    var id: String { "\(bundle)/\(pid)/\(window_id)/\(tab)" }
    var state: [String: Any] {
        var item: [String: Any] = ["pid": pid, "window_id": window_id, "tab": tab, "tabCount": tabCount,
            "bundle": bundle, "title": title, "windowKey": windowKey, "active": active]
        item["host"] = host
        item["pageKey"] = pageKey
        return item
    }
}

struct WebLease: Decodable {
    struct MenuStamp: Decodable {
        let kind, key: String
        let expires: Int
        var state: [String: Any] { ["kind": kind, "key": key, "expires": expires] }
    }
    struct Hop: Decodable {
        let target: String
        let strip: String?
        let expires: Int
        var state: [String: Any] {
            var result: [String: Any] = ["target": target, "expires": expires]
            result["strip"] = strip
            return result
        }
    }
    let pid, window_id, tab, tabCount: Int
    let bundle, href: String
    var tabs: [WebTab]?
    var hop: Hop?
    var menu: MenuStamp?
    var state: [String: Any] {
        var item: [String: Any] = ["pid": pid, "window_id": window_id, "tab": tab, "tabCount": tabCount, "bundle": bundle, "href": href]
        item["tabs"] = tabs?.map(\.state)
        item["hop"] = hop?.state
        item["menu"] = menu?.state
        return item
    }
}

struct Event: Decodable {
    let type: String
    var pid: Int?
    var message: String?
    var name: String?
    var number: Int?
    var calls: [String]?
    var count: Int?
    var failed: Bool?
    var elapsed: Int?
    var images: Int?
    var scanned: Int?
    var reviewScreen: Int?
    var preview: String?
    var answer: String?
    var turns: Int?
    var model: String?
    var provider: String?
    var source: String?
    var macOS, arch, driverPath, helpers: String?
    var sandbox: Bool?
    var localError, driverError, modelError, apiError: String?
    var driver: String?
    var node: String?
    var accessibility: Bool?
    var recording: Bool?
    var steps: [String]?
    var items: [Recipe]?
    var lease: WebLease?
    var operation: String?
    var operations: [String]?
    var pageTitle: String?
    var pageHost: String?
    var tabs: [WebTab]?
    var pending: Bool?
    var needsSelection: Bool?
    var webIssue: String?
    var cleanupWarning: Bool?
    var modelUsed: [String: String]?
    var reportJSON: String?
    var reads, actions: Int?
}

// 窗口消费标准 AG-UI 事件。只有收到 RUN_FINISHED 才把回答标记为已核实。
private struct Packet: Decodable {
    let type: String
    var stepName, messageId, delta, message: String?
    var result, content, value: Event?
    var snapshot: StateSnapshot?
    struct StateSnapshot: Decodable {
        var last: String
        var phase, browser, action, plan: Event?
        var current: Event? {
            switch last {
            case "phase": return phase
            case "browser": return browser
            case "action": return action
            case "plan": return plan
            default: return nil
            }
        }
    }
}

// JSON 按换行符分帧。按字节拼接，避免中文、表情或截图在管道分块时被截断。
struct EventReader {
    private var buffer = Data()
    private var response = ""
    private var messageId: String?

    private mutating func decode() throws -> Event? {
        let decoder = JSONDecoder()
        let packet = try decoder.decode(Packet.self, from: buffer)
        switch packet.type {
        case "RUN_STARTED":
            response = ""
            return Event(type: "phase", message: "正在连接执行引擎")
        case "STEP_STARTED": return Event(type: "step", number: Int(packet.stepName ?? ""))
        case "STATE_SNAPSHOT": return packet.snapshot?.current
        case "ACTIVITY_SNAPSHOT": return packet.content
        case "CUSTOM": return packet.value
        case "TEXT_MESSAGE_START":
            messageId = packet.messageId
            response = ""
        case "TEXT_MESSAGE_CONTENT":
            if messageId == packet.messageId { response += packet.delta ?? "" }
        case "RUN_FINISHED":
            guard var result = packet.result, !response.isEmpty else { throw CocoaError(.fileReadCorruptFile) }
            result.answer = response
            return result
        case "RUN_ERROR": return Event(type: "error", message: packet.message)
        case "TEXT_MESSAGE_END", "STEP_FINISHED": break
        default: return try decoder.decode(Event.self, from: buffer)
        }
        return nil
    }
    mutating func accept(_ chunk: Data, deliver: (Event) -> Void) throws {
        var tail = chunk[...]
        while let separator = tail.firstIndex(of: 10) {
            try append(tail[..<separator])
            if !buffer.isEmpty, let event = try decode() { deliver(event) }
            buffer.removeAll(keepingCapacity: false)
            tail = tail[tail.index(after: separator)...]
        }
        try append(tail)
    }

    private mutating func append(_ bytes: Data) throws {
        if bytes.count + buffer.count > 32 * 1024 * 1024 { throw CocoaError(.fileReadTooLarge) }
        buffer.append(bytes)
    }
}

final class EnginePipe {
    private let process = Process()
    private let input = Pipe()
    private let output = Pipe()
    private var cancelled = false

    // 只执行随应用打包的 Node 和入口，不经过 shell。任务、网址和可选凭据都不出现在命令行中。
    func start(_ request: [String: Any], event: @escaping (Event) -> Void, finish: @escaping (Int32) -> Void) throws {
        let contents = Bundle.main.bundleURL.appendingPathComponent("Contents")
        let engine = contents.appendingPathComponent("Resources/engine")
        var data = try JSONSerialization.data(withJSONObject: request)
        data.append(10)
        process.executableURL = contents.appendingPathComponent("Helpers/node")
        process.arguments = [engine.appendingPathComponent("bin/gui.mjs").path]
        process.currentDirectoryURL = engine
        var allowed = ["HOME","USER","LOGNAME","TMPDIR","LANG","LC_ALL","__CF_USER_TEXT_ENCODING"]
        // GUI 自定义地址只使用用户在当前服务中主动提供的密钥。
        if (request["key"] as? String ?? "").isEmpty,
           let profile = request["profile"] as? [String: String], let provider = profile["provider"],
           let variable = ModelProvider(rawValue: provider)?.keyVariable {
            allowed.append(variable)
        }
        var env = ProcessInfo.processInfo.environment.filter { allowed.contains($0.key) }
        env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
        env["HOME"] = FileManager.default.homeDirectoryForCurrentUser.path
        process.environment = env
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        try process.run()
        DispatchQueue.global(qos: .userInitiated).async { [self, data] in
            let reader = output.fileHandleForReading
            var records = EventReader()
            do {
                try input.fileHandleForWriting.write(contentsOf: data)
                while true {
                    // FileHandle.read(upToCount:) 在 macOS 管道上会等待读满。按现有字节立即刷新进度。
                    let bytes = reader.availableData
                    if bytes.isEmpty { break }
                    try records.accept(bytes) { value in
                        DispatchQueue.main.async { event(value) }
                    }
                }
            } catch {
                DispatchQueue.main.async { [self] in
                    event(Event(type: "error", message: "窗口与执行引擎的连接中断了，已停止任务。"))
                    stop()
                }
            }
            try? reader.close()
            try? input.fileHandleForWriting.close()
            process.waitUntilExit()
            let code = process.terminationStatus
            DispatchQueue.main.async { finish(code) }
        }
    }

    func stop() {
        guard !cancelled, process.isRunning else { return }
        cancelled = true
        process.terminate()
        // Node 通常会主动中止模型并释放独立会话。仅在无响应时终止本次子进程。
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in
            guard let self, self.process.isRunning else { return }
            kill(self.process.processIdentifier, SIGKILL)
        }
    }
}
