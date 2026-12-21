import Foundation
import CryptoKit

// 仅在用户点击设置按钮后注册本机消息。Chrome 加载的是副本，避免它写入签名应用包。
struct ChromeHover {
    let resources: URL
    let support: URL
    private let name = "local.zerox_cu.hover"
    private let origin = "chrome-extension://blfiffgnogajjpjacajgphglckgnhdni/"
    private let files = FileManager.default
    var registration: URL {
        support.appendingPathComponent("Google/Chrome/NativeMessagingHosts/\(name).json")
    }

    private func checkRegistration() throws {
        guard files.fileExists(atPath: registration.path) else { return }
        let values = try registration.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
        guard values.isRegularFile == true, values.isSymbolicLink != true,
              let old = try JSONSerialization.jsonObject(with: Data(contentsOf: registration)) as? [String: Any],
              old["name"] as? String == name, old["allowed_origins"] as? [String] == [origin],
              old["type"] as? String == "stdio", let path = old["path"] as? String,
              path.hasSuffix("/Contents/Resources/ChromeHoverHost") else {
            throw CocoaError(.fileWriteFileExists)
        }
    }

    func prepare() throws -> URL {
        let host = resources.appendingPathComponent("ChromeHoverHost")
        guard files.isExecutableFile(atPath: host.path) else { throw CocoaError(.fileNoSuchFile) }
        try checkRegistration()
        let source = resources.appendingPathComponent("ChromeHover")
        let manifest = try Data(contentsOf: source.appendingPathComponent("manifest.json"))
        let worker = try Data(contentsOf: source.appendingPathComponent("worker.js"))
        let version = SHA256.hash(data: manifest + worker).prefix(6).map { String(format: "%02x", $0) }.joined()
        let folder = support.appendingPathComponent("zerox-cu/ChromeHover-\(version)", isDirectory: true)
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        for (file, data) in [("manifest.json", manifest), ("worker.js", worker)] {
            let target = folder.appendingPathComponent(file)
            if !files.fileExists(atPath: target.path) {
                try data.write(to: target, options: .withoutOverwriting)
            } else if try Data(contentsOf: target) != data {
                throw CocoaError(.fileWriteFileExists)
            }
        }
        let config: [String: Any] = ["name": name, "description": "zerox-cu Chrome Hover", "type": "stdio",
                                     "path": host.path, "allowed_origins": [origin]]
        try files.createDirectory(at: registration.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONSerialization.data(withJSONObject: config).write(to: registration, options: .atomic)
        return folder
    }

    func unregister() throws {
        try checkRegistration()
        if files.fileExists(atPath: registration.path) { try files.removeItem(at: registration) }
    }
}
