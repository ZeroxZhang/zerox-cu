import Foundation
import Security

enum ModelProvider: String, Codable, CaseIterable, Identifiable {
    case deepseek, openai, openrouter, custom
    var id: Self { self }
    var label: String {
        switch self {
        case .deepseek: return "DeepSeek"
        case .openai: return "OpenAI"
        case .openrouter: return "OpenRouter"
        case .custom: return "自定义"
        }
    }
    var keyVariable: String? {
        switch self {
        case .deepseek: return "DEEPSEEK_API_KEY"
        case .openai: return "OPENAI_API_KEY"
        case .openrouter: return "OPENROUTER_API_KEY"
        case .custom: return nil
        }
    }
    var website: URL? {
        switch self {
        case .deepseek: return URL(string: "https://www.deepseek.com/")
        case .openai: return URL(string: "https://openai.com/api/")
        case .openrouter: return URL(string: "https://openrouter.ai/")
        case .custom: return nil
        }
    }
    var keys: URL? {
        switch self {
        case .deepseek: return URL(string: "https://platform.deepseek.com/api_keys")
        case .openai: return URL(string: "https://platform.openai.com/api-keys")
        case .openrouter: return URL(string: "https://openrouter.ai/settings/keys")
        case .custom: return nil
        }
    }
    var documentation: URL? {
        switch self {
        case .deepseek: return URL(string: "https://api-docs.deepseek.com/zh-cn/")
        case .openai: return URL(string: "https://developers.openai.com/api/docs/models/gpt-5.4-mini")
        case .openrouter: return URL(string: "https://openrouter.ai/docs/quickstart")
        case .custom: return nil
        }
    }
}

enum OpenRouterModel: String, CaseIterable {
    case deepseek = "deepseek/deepseek-v4.1-flash"
    case gemini = "google/gemini-3.8-flash"
    case gpt = "openai/gpt-5.4-mini"

    var label: String {
        switch self {
        case .deepseek: return "DeepSeek V4.1 Flash"
        case .gemini: return "Gemini 3.8 Flash"
        case .gpt: return "GPT-5.4 mini"
        }
    }
}

// UserDefaults 只存非密配置。Key 按服务和完整 API 地址隔离，改地址时不能沿用上一项的 Key。
struct ModelSettings: Codable, Equatable {
    var provider = ModelProvider.deepseek
    var customURL = ""
    var customID = ""
    // 可选字段让 1.3.0 的偏好设置仍能解码。独立保存，切换服务时两处输入互不覆盖。
    var openRouterID: String?
    var routerInput: String {
        get { openRouterID ?? OpenRouterModel.deepseek.rawValue }
        set { openRouterID = newValue }
    }

    var title: String {
        switch provider {
        case .deepseek: return "DeepSeek V4.1 Flash"
        case .openai: return "GPT-5.4 mini"
        case .openrouter: return "OpenRouter · " + (OpenRouterModel(rawValue: model)?.label ?? model)
        case .custom: return customID.isEmpty ? "自定义模型" : customID
        }
    }
    var model: String {
        switch provider {
        case .deepseek: return "deepseek-flash"
        case .openai: return "gpt-5.4-mini"
        case .openrouter: return routerInput.trimmingCharacters(in: .whitespacesAndNewlines)
        case .custom: return customID.trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }
    var endpoint: String {
        switch provider {
        case .deepseek: return "https://api.deepseek.com"
        case .openai: return "https://api.openai.com/v1"
        case .openrouter: return "https://openrouter.ai/api/v1"
        case .custom:
            let value = customURL.trimmingCharacters(in: .whitespacesAndNewlines)
            return value.replacingOccurrences(of: #"(?i)(/chat/completions)?/+$|/chat/completions$"#,
                                              with: "", options: .regularExpression)
        }
    }
    var destination: String { URL(string: endpoint)?.host ?? provider.label }
    var local: Bool { ["localhost", "127.0.0.1", "[::1]", "::1"].contains(destination.lowercased()) }
    var account: String { provider.rawValue + "|" + endpoint }
    // 同一 OpenRouter 密钥可用于多个模型，但不能在换模型后自动转发旧对话。
    func canContinue(with next: ModelSettings) -> Bool {
        account == next.account && (provider != .openrouter || model == next.model)
    }
    var request: [String: String] { ["provider": provider.rawValue, "baseUrl": endpoint, "model": model] }
    var issue: String? {
        if provider == .openrouter {
            guard model.utf8.count <= 200,
                  model.range(of: #"^~?[A-Za-z0-9_][A-Za-z0-9_.-]*/[A-Za-z0-9_][A-Za-z0-9_.+-]*(?::[A-Za-z0-9_.+-]+)*$"#, options: .regularExpression) != nil
            else { return "请从 OpenRouter 模型目录复制完整模型 ID，例如 deepseek/deepseek-v4.1-flash。" }
            if model.split(separator: ":").contains("batch") { return "批处理模型无法实时调用工具，请选择支持流式响应的 OpenRouter 模型。" }
            return nil
        }
        guard provider == .custom else { return nil }
        guard let parts = URLComponents(string: endpoint), let host = parts.host, !host.isEmpty,
              parts.scheme?.lowercased() == "https" || (local && parts.scheme?.lowercased() == "http"),
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              endpoint.rangeOfCharacter(from: .whitespacesAndNewlines) == nil, !endpoint.contains("\\"),
              endpoint.utf8.count <= 1024 else { return "请输入不含密钥和参数的 HTTPS 地址。本机回环地址可以使用 HTTP。" }
        guard model.range(of: #"^[A-Za-z0-9_][A-Za-z0-9_./:@+-]{0,199}$"#, options: .regularExpression) != nil
        else { return "请填写服务商提供的模型 ID。" }
        return nil
    }

    static func load(_ defaults: UserDefaults = .standard) -> Self {
        guard let data = defaults.data(forKey: "modelSettings"),
              let result = try? JSONDecoder().decode(Self.self, from: data), result.issue == nil else { return Self() }
        return result
    }

    static func invalidSavedProfile(_ defaults: UserDefaults = .standard) -> Bool {
        guard defaults.object(forKey: "modelSettings") != nil else { return false }
        guard let data = defaults.data(forKey: "modelSettings"),
              let value = try? JSONDecoder().decode(Self.self, from: data) else { return true }
        return value.issue != nil
    }

    func save(_ defaults: UserDefaults = .standard) {
        guard issue == nil else { return }
        var safe = self
        safe.provider = .custom
        // 切换到预设时，也不把未通过检查的自定义输入保存到偏好设置。
        if safe.issue != nil { safe.customID = ""; safe.customURL = "" }
        else { safe.customID = safe.model; safe.customURL = safe.endpoint }
        if safe.openRouterID != nil {
            safe.provider = .openrouter
            safe.openRouterID = safe.issue == nil ? safe.model : nil
        }
        safe.provider = provider
        defaults.set(try? JSONEncoder().encode(safe), forKey: "modelSettings")
    }
}

enum ModelKeys {
    private static let service = "local.flash-cu.mac.model"
    private static func query(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
         kSecAttrAccount as String: account]
    }

    static func saved(_ account: String) -> Bool {
        UserDefaults.standard.bool(forKey: service + "|" + account)
    }

    static func read(_ account: String) throws -> String {
        guard saved(account) else { return "" }
        var search = query(account)
        search[kSecReturnData as String] = true
        search[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(search as CFDictionary, &result)
        // 保留已保存标记，避免下一次启动静默改用其他凭据。
        if status == errSecItemNotFound { return "" }
        guard status == errSecSuccess, let data = result as? Data,
              let key = String(data: data, encoding: .utf8) else { throw KeyError.access }
        return key
    }

    static func write(_ key: String, account: String) throws {
        let search = query(account)
        let value = [kSecValueData as String: Data(key.utf8)]
        var status = SecItemUpdate(search as CFDictionary, value as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(search.merging(value) { _, new in new } as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw KeyError.access }
        UserDefaults.standard.set(true, forKey: service + "|" + account)
    }

    static func remove(_ account: String) throws {
        let status = SecItemDelete(query(account) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw KeyError.access }
        UserDefaults.standard.removeObject(forKey: service + "|" + account)
    }

    enum KeyError: Error { case access }
}
