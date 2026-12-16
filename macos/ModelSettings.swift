import Foundation
import Security

enum ModelProvider: String, Codable, CaseIterable, Identifiable {
    case deepseek, openai, custom
    var id: Self { self }
    var label: String {
        switch self {
        case .deepseek: return "DeepSeek"
        case .openai: return "OpenAI"
        case .custom: return "自定义"
        }
    }
    var website: URL? {
        switch self {
        case .deepseek: return URL(string: "https://www.deepseek.com/")
        case .openai: return URL(string: "https://openai.com/api/")
        case .custom: return nil
        }
    }
    var keys: URL? {
        switch self {
        case .deepseek: return URL(string: "https://platform.deepseek.com/api_keys")
        case .openai: return URL(string: "https://platform.openai.com/api-keys")
        case .custom: return nil
        }
    }
    var documentation: URL? {
        switch self {
        case .deepseek: return URL(string: "https://api-docs.deepseek.com/zh-cn/")
        case .openai: return URL(string: "https://developers.openai.com/api/docs/models/gpt-5.4-mini")
        case .custom: return nil
        }
    }
}

// UserDefaults 只存非密配置。Key 按服务和完整 API 地址隔离，改地址时不能沿用上一项的 Key。
struct ModelSettings: Codable, Equatable {
    var provider = ModelProvider.deepseek
    var customURL = ""
    var customID = ""

    var title: String {
        switch provider {
        case .deepseek: return "DeepSeek V4.1 Flash"
        case .openai: return "GPT-5.4 mini"
        case .custom: return customID.isEmpty ? "自定义模型" : customID
        }
    }
    var model: String {
        switch provider {
        case .deepseek: return "deepseek-flash"
        case .openai: return "gpt-5.4-mini"
        case .custom: return customID.trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }
    var endpoint: String {
        switch provider {
        case .deepseek: return "https://api.deepseek.com"
        case .openai: return "https://api.openai.com/v1"
        case .custom:
            let value = customURL.trimmingCharacters(in: .whitespacesAndNewlines)
            return value.replacingOccurrences(of: #"(?i)(/chat/completions)?/+$|/chat/completions$"#,
                                              with: "", options: .regularExpression)
        }
    }
    var destination: String { URL(string: endpoint)?.host ?? provider.label }
    var local: Bool { ["localhost", "127.0.0.1", "[::1]", "::1"].contains(destination.lowercased()) }
    var account: String { provider.rawValue + "|" + endpoint }
    var request: [String: String] { ["provider": provider.rawValue, "baseUrl": endpoint, "model": model] }
    var issue: String? {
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

    func save(_ defaults: UserDefaults = .standard) {
        guard issue == nil else { return }
        var safe = self
        safe.provider = .custom
        // 切换到预设时，也不把未通过检查的自定义输入保存到偏好设置。
        if safe.issue != nil { safe.customID = ""; safe.customURL = "" }
        else { safe.customID = safe.model; safe.customURL = safe.endpoint }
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
        if status == errSecItemNotFound {
            UserDefaults.standard.removeObject(forKey: service + "|" + account)
            return ""
        }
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
