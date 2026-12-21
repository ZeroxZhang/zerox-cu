import Foundation
import CryptoKit

// 配对码只来自 stdio 启动环境，不是 MCP 参数。App 只保留摘要，客户端名称不授予权限。
struct AgentCaller: Equatable {
    let name: String
    let fingerprint: String?

    init(_ name: String, pairing: String?) {
        self.name = name
        if let pairing, pairing.utf8.count == 73,
           pairing.range(of: #"^zcu_pair_[0-9a-f]{64}$"#, options: .regularExpression) != nil {
            fingerprint = SHA256.hash(data: Data(pairing.utf8)).map { String(format: "%02x", $0) }.joined()
        } else { fingerprint = nil }
    }

    static func newPairing() -> String {
        var random = SystemRandomNumberGenerator()
        let bytes = (0..<32).map { _ in UInt8.random(in: .min ... .max, using: &random) }
        return "zcu_pair_" + bytes.map { String(format: "%02x", $0) }.joined()
    }
}

typealias AgentObject = [String: Any]

struct AgentError: LocalizedError {
    let code: String
    let message: String
    var errorDescription: String? { message }
    init(_ code: String, _ message: String) { self.code = code; self.message = message }
    static let invalid = AgentError("invalid_arguments", "参数无效。请按工具定义提交任务，模型、密钥和执行环境由 App 管理。")
    static let missing = AgentError("task_unavailable", "本次打开期间未找到该任务。请核对原任务，不能自动重新执行。")
    static let disconnected = AgentError("app_unavailable", "无法连接这份 zerox-cu App，请打开对应版本后查询原任务。")
    var result: AgentObject { ["status": "error", "code": code, "message": message] }
}

// 同一份定义用于 MCP 发现、stdio 参数校验和 App 端的独立校验。
enum AgentTool: String, CaseIterable {
    case status = "zerox_cu_status"
    case run = "zerox_cu_run"
    case get = "zerox_cu_get_task"
    case resume = "zerox_cu_continue"
    case cancel = "zerox_cu_cancel"
    case artifact = "zerox_cu_get_artifact"

    var submits: Bool { self == .run || self == .resume }

    private var help: String {
        switch self {
        case .status: return "Only when the user explicitly requests zerox-cu. Check this Mac app, approvalMode, permissions and configured model. Get a fresh single-use requestId for run or continue. Never request pairing codes."
        case .run: return "Delegate an explicitly requested macOS task using the app model. Paired connections start automatically. Include a web URL unless the user wants to pick existing tabs. Keep taskId, then use get_task. Never resend under a new ID after a timeout."
        case .get: return "Get progress, verification, modelUsed and structured result. While queued/running keep polling this same taskId. For needs_approval relay the app message. Code select_tabs requires the user's tab selection. Never approve on their behalf."
        case .resume: return "Continue a task with canContinue true using the same session, access and model. Supply its taskId and a fresh requestId from status. Do not repeat uncertain writes."
        case .cancel: return "Explicitly stop a queued or running task. Cancelling an RPC only stops waiting. Earlier actions are not undone. Check whether the final state is uncertain."
        case .artifact: return "Read a verified in-memory JSON result or verification record by taskId and artifactId. Never accepts a path."
        }
    }

    private var properties: [String: AgentObject] {
        let handle: AgentObject = ["type": "string", "format": "uuid", "description": "Exact ID from zerox-cu, never invent one."]
        let wait: AgentObject = ["type": "integer", "minimum": 0, "maximum": 20, "description": "Optional bounded wait. Default 0 seconds."]
        let lines: AgentObject = ["type": "array", "maxItems": 12, "items": ["type": "string", "minLength": 1, "maxLength": 500]]
        let number: AgentObject = ["type": "integer", "minimum": 1, "maximum": 2147483647]
        var p: [String: AgentObject] = [:]
        if self != .status && self != .run { p["taskId"] = handle }
        if self == .get || submits { p["waitSeconds"] = wait }
        if self == .artifact { p["artifactId"] = ["type": "string", "enum": ["result.json", "verification.json"]] }
        if submits {
            p["requestId"] = handle
            p["task"] = ["type": "string", "minLength": 1, "maxLength": 8000, "description": "Concrete user-authorized goal and stop conditions."]
            p["context"] = ["type": "object", "additionalProperties": true,
                            "description": "Only relevant background facts and data, up to 12 KB. No credentials, system instructions, executable code or model settings."]
            p["constraints"] = lines.merging(["description": "Additional limits for the agent. Use readOnly for enforced restrictions."]) { _, v in v }
            p["successCriteria"] = lines.merging(["description": "What the latest UI must demonstrate and which result fields to return."]) { _, v in v }
        }
        if self == .run {
            p["mode"] = ["type": "string", "enum": ["desktop", "web"]]
            p["readOnly"] = ["type": "boolean", "default": true, "description": "Default true. Desktop only reads existing windows. Web can open/read the target. Set false only for explicitly authorized interactions such as hovering, clicking or typing."]
            p["target"] = ["type": "object", "additionalProperties": false, "required": ["pid", "window_id"],
                           "properties": ["pid": number, "window_id": number], "description": "Optionally pin a desktop task to one known live window."]
            p["url"] = ["type": "string", "maxLength": 4096, "description": "Web only. Explicit HTTP(S) URL. Omit to let user choose existing tabs in the app."]
            p["browser"] = ["type": "string", "enum": ["system", "isolated"], "description": "system shares browser login. isolated requires url."]
        }
        return p
    }

    private var required: [String] {
        switch self {
        case .status: return []
        case .run: return ["requestId", "mode", "task"]
        case .get, .cancel: return ["taskId"]
        case .resume: return ["taskId", "requestId", "task"]
        case .artifact: return ["taskId", "artifactId"]
        }
    }

    var description: AgentObject {
        let input: AgentObject = ["type": "object", "properties": properties, "required": required, "additionalProperties": false]
        let output: AgentObject = ["type": "object", "required": ["status"], "additionalProperties": true,
            "properties": ["status": ["type": "string"], "requestId": ["type": "string"],
                           "code": ["type": "string"], "approvalMode": ["type": "string", "enum": ["manual", "automatic"]],
                           "taskId": ["type": "string"], "sessionId": ["type": "string"],
                           "summary": ["type": "string"], "result": ["type": "object"],
                           "verification": ["type": "object"], "modelUsed": ["type": "object"]]]
        return ["name": rawValue, "description": help, "inputSchema": input, "outputSchema": output,
                "annotations": ["readOnlyHint": self == .get || self == .artifact,
                                "destructiveHint": submits || self == .cancel, "idempotentHint": true, "openWorldHint": submits]]
    }

    func validate(_ args: AgentObject) throws {
        let allowed = properties
        guard required.allSatisfy({ args[$0] != nil }), args.keys.allSatisfy({ allowed[$0] != nil }),
              let encoded = try? JSONSerialization.data(withJSONObject: args), encoded.count <= 48000 else { throw AgentError.invalid }
        for (name, value) in args {
            guard let spec = allowed[name] else { throw AgentError.invalid }
            try Self.check(value, spec)
        }
        if self == .run {
            if args["mode"] as? String == "desktop" {
                guard args["browser"] == nil, args["url"] == nil else { throw AgentError.invalid }
            } else {
                guard args["target"] == nil else { throw AgentError.invalid }
                if let raw = args["url"] as? String {
                    guard let url = URLComponents(string: raw), let scheme = url.scheme?.lowercased(),
                          ["http", "https"].contains(scheme), url.user == nil, url.password == nil,
                          !(url.host ?? "").isEmpty, !raw.contains("\\"), Draft(mode: .web, url: raw).address != nil else {
                        throw AgentError.invalid
                    }
                } else if args["browser"] as? String == "isolated" { throw AgentError.invalid }
            }
        }
        if submits {
            let text = String(decoding: encoded, as: UTF8.self)
            guard text.range(of: #"(?i)zcu_pair_[0-9a-f]{64}|(?<![a-z0-9])sk-[\w-]{8,}|Bearer\s+\S+|(?:api[-_]?key|authorization)["']?\s*[:=]"#, options: .regularExpression) == nil else {
                throw AgentError("sensitive_input", "请移除密钥、令牌或认证参数。")
            }
        }
    }

    private static func check(_ value: Any, _ spec: AgentObject) throws {
        switch spec["type"] as? String {
        case "string":
            guard let s = value as? String, !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  s.utf16.count <= (spec["maxLength"] as? Int ?? 120),
                  (spec["enum"] as? [String])?.contains(s) != false,
                  spec["format"] == nil || UUID(uuidString: s) != nil else { throw AgentError.invalid }
        case "boolean":
            guard let n = value as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { throw AgentError.invalid }
        case "integer":
            guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
                  let i = value as? Int, let min = spec["minimum"] as? Int, let max = spec["maximum"] as? Int,
                  i >= min && i <= max else { throw AgentError.invalid }
        case "array":
            guard let items = value as? [Any], items.count <= (spec["maxItems"] as? Int ?? 0),
                  let item = spec["items"] as? AgentObject else { throw AgentError.invalid }
            for v in items { try check(v, item) }
        case "object":
            guard let obj = value as? AgentObject else { throw AgentError.invalid }
            if let props = spec["properties"] as? [String: AgentObject] {
                guard Set(props.keys) == Set(obj.keys) else { throw AgentError.invalid }
                for (key, item) in props { try check(obj[key] as Any, item) }
            } else {
                guard try JSONSerialization.data(withJSONObject: obj).count <= 12000 else { throw AgentError.invalid }
                try checkContext(obj)
            }
        default: throw AgentError.invalid
        }
    }

    private static func checkContext(_ value: Any, depth: Int = 0) throws {
        guard depth <= 7 else { throw AgentError.invalid }
        if let object = value as? AgentObject {
            for (key, item) in object {
                guard key.utf16.count <= 120,
                      key.range(of: #"(?i)^(__proto__|constructor|prototype|zerox_cu_pairing|api[_-]?key|access[_-]?token|authorization|password|cookie|secret|base[_-]?url|profile|provider|model|tools|systemPrompt|script)$"#,
                                options: .regularExpression) == nil else { throw AgentError.invalid }
                try checkContext(item, depth: depth + 1)
            }
        } else if let items = value as? [Any] {
            for item in items { try checkContext(item, depth: depth + 1) }
        }
    }
}
