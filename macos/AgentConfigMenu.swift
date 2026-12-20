import SwiftUI

// 只清理本次签发的配置。用户复制了其他内容时不改剪贴板。
@MainActor enum PairingClipboard {
    private static var ownedChange: Int?

    static func track() {
        let change = NSPasteboard.general.changeCount
        ownedChange = change
        DispatchQueue.main.asyncAfter(deadline: .now() + 90) {
            if ownedChange == change { clear() }
        }
    }

    static func clear() {
        guard let change = ownedChange else { return }
        ownedChange = nil
        if NSPasteboard.general.changeCount == change {
            NSPasteboard.general.prepareForNewContents(with: .currentHostOnly)
        }
    }
}

// 通过内置 CLI 生成配置，使 App 与命令行输出一致。只有用户主动选择时才写入剪贴板。
struct AgentConfigMenu: View {
    @ObservedObject var app: Workspace
    @LocalState private var label = "复制接入配置"
    @LocalState private var working = false

    var body: some View {
        Menu(label) {
            Menu("免确认 · 重新复制会撤销旧连接的免确认权限") { clients(paired: true) }
                .disabled(!app.agentEnabled || app.agentIssue != nil)
            Menu("逐次确认") { clients(paired: false) }
            Divider()
            Button("在访达中显示 Skill") {
                let url = Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/skills/zerox-cu")
                NSWorkspace.shared.activateFileViewerSelecting([url])
            }
        }.fixedSize().disabled(working)
    }

    @ViewBuilder private func clients(paired: Bool) -> some View {
        Button("Codex · TOML") { copy("codex", "Codex", paired) }
        Button("TRAE · JSON") { copy("trae", "TRAE", paired) }
        Button("Antigravity · JSON") { copy("antigravity", "Antigravity", paired) }
        Button("Grok Build · JSON") { copy("grok", "Grok Build", paired) }
        Button("DeepSeek Harness · YAML") { copy("deepseek", "DeepSeek Harness", paired) }
    }

    private func copy(_ client: String, _ name: String, _ paired: Bool) {
        working = true
        Task {
            let value = await Task.detached { Self.config(client, paired) }.value
            if let value, paired {
                label = copyPrivate(value, name) ? "免确认配置已复制" : "复制失败"
            } else if let value {
                NSPasteboard.general.clearContents()
                label = NSPasteboard.general.setString(value, forType: .string) ? "配置已复制" : "复制失败"
            } else { label = "生成失败" }
            try? await Task.sleep(nanoseconds: 1_300_000_000)
            label = "复制接入配置"
            working = false
        }
    }

    private func copyPrivate(_ template: String, _ name: String) -> Bool {
        let marker = "__ZEROX_CU_PAIRING__"
        guard app.agentEnabled, app.agentIssue == nil, template.components(separatedBy: marker).count == 2 else { return false }
        let pairing = AgentCaller.newPairing()
        guard let digest = AgentCaller(name, pairing: pairing).fingerprint else { return false }
        let pasteboard = NSPasteboard.general
        pasteboard.prepareForNewContents(with: .currentHostOnly)
        let item = NSPasteboardItem()
        guard item.setString(template.replacingOccurrences(of: marker, with: pairing), forType: .string),
              item.setData(Data(), forType: .init("org.nspasteboard.ConcealedType")),
              pasteboard.writeObjects([item]) else { return false }
        app.agentPairings[name] = digest
        PairingClipboard.track()
        return true
    }

    nonisolated private static func config(_ client: String, _ paired: Bool) -> String? {
        let app = Bundle.main.bundleURL
        let process = Process(), output = Pipe()
        process.executableURL = app.appendingPathComponent("Contents/Helpers/node")
        process.arguments = [app.appendingPathComponent("Contents/Resources/engine/bin/zerox-cu.mjs").path,
                             "mcp-config", client] + (paired ? ["--pairing-template"] : []) + ["--app", app.path]
        process.environment = ["PATH": "/usr/bin:/bin:/usr/sbin:/sbin"]
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        do { try process.run() } catch { return nil }
        let data = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        guard process.terminationStatus == 0, !data.isEmpty else { return nil }
        return String(data: data, encoding: .utf8)
    }
}
