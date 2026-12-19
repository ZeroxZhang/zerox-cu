import SwiftUI

// 通过内置 CLI 生成配置，使 App 与命令行输出一致。只有用户主动选择时才写入剪贴板。
struct AgentConfigMenu: View {
    @LocalState private var label = "复制接入配置"
    @LocalState private var working = false

    var body: some View {
        Menu(label) {
            Button("Codex · TOML") { copy("codex") }
            Button("TRAE · JSON") { copy("trae") }
            Button("Antigravity · JSON") { copy("antigravity") }
            Button("Grok Build · JSON") { copy("grok") }
            Button("DeepSeek Harness · YAML") { copy("deepseek") }
            Divider()
            Button("在访达中显示 Skill") {
                let url = Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/skills/zerox-cu")
                NSWorkspace.shared.activateFileViewerSelecting([url])
            }
        }.fixedSize().disabled(working)
    }

    private func copy(_ client: String) {
        working = true
        Task {
            let value = await Task.detached { Self.config(client) }.value
            if let value {
                NSPasteboard.general.clearContents()
                label = NSPasteboard.general.setString(value, forType: .string) ? "配置已复制" : "复制失败"
            } else { label = "生成失败" }
            try? await Task.sleep(nanoseconds: 1_300_000_000)
            label = "复制接入配置"
            working = false
        }
    }

    nonisolated private static func config(_ client: String) -> String? {
        let app = Bundle.main.bundleURL
        let process = Process(), output = Pipe()
        process.executableURL = app.appendingPathComponent("Contents/Helpers/node")
        process.arguments = [app.appendingPathComponent("Contents/Resources/engine/bin/zerox-cu.mjs").path,
                             "mcp-config", client, "--app", app.path]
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
