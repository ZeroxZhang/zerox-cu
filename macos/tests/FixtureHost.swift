@preconcurrency import Dispatch
import AppKit

// 只编译到临时验收包。这个进程创建自己的输入框子进程，任何其他 PID、窗口、任务都不能运行。
// 正式 App 的入口在 ZeroxCU.swift，不能通过启动参数启用本测试入口。
@main struct FixtureHost {
    @MainActor static func main() throws {
        if CommandLine.arguments.dropFirst().first == "mcp" { MCPServer().serve(); return }
        guard CommandLine.arguments.dropFirst().first == "--fixture", isatty(STDIN_FILENO) == 0 else { exit(2) }
        let gui = NSApplication.shared
        gui.setActivationPolicy(.accessory)
        // 临时偏好只保存验收连接的摘要，配对与执行走正式路径，不模拟点击批准。
        let suite = "zerox-cu-fixture." + UUID().uuidString
        guard let settings = UserDefaults(suiteName: suite),
              let fingerprint = AgentCaller("fixture", pairing: ProcessInfo.processInfo.environment["ZEROX_CU_TEST_PAIRING"]).fingerprint else { exit(2) }
        defer { settings.removePersistentDomain(forName: suite) }
        let app = Workspace(agentDefaults: settings)
        app.agentPairings = ["Fixture": fingerprint]
        let fixture = Process()
        #if SIMULATED_DRIVER
        // 此分支的测试包只含内存模拟器，没有真实驱动或测试窗口。
        app.agents = AgentInbox(app, screenLocked: { false })
        let target = ["pid": 424242, "window_id": 7]
        let available = { true }
        #else
        let input = Pipe(), output = Pipe()
        fixture.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/InputFixture")
        fixture.arguments = ["--agent"]
        fixture.standardInput = input
        fixture.standardOutput = output
        try fixture.run()
        defer { try? input.fileHandleForWriting.close() }
        let data = output.fileHandleForReading.availableData
        guard let target = try JSONSerialization.jsonObject(with: data) as? [String: Int],
              target["pid"] == Int(fixture.processIdentifier), let win = target["window_id"], win > 0 else { exit(2) }
        let available = { fixture.isRunning }
        #endif
        let marker = "QA-" + String(UUID().uuidString.lowercased().prefix(8))
        let transport = AgentTransport()
        var submitted: String?
        try transport.start { request in
            guard let raw = request["tool"] as? String, let tool = AgentTool(rawValue: raw),
                  let args = request["arguments"] as? AgentObject, available() else { return AgentError.invalid.result }
            guard tool != .resume else { return AgentError.invalid.result }
            if tool == .run {
                guard args["target"] as? [String: Int] == target, args["mode"] as? String == "desktop",
                      let id = args["requestId"] as? String, submitted == nil || submitted == id,
                      (args["context"] as? [String: String])?["marker"] == marker else { return AgentError.invalid.result }
            }
            let response = app.agents.handle(request)
            if tool == .run, submitted == nil { submitted = response["taskId"] as? String }
            return response
        }
        app.loadKey()
        app.diagnose()
        let first: AgentObject = ["target": target, "marker": marker]
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: first) + Data([10]))
        let cleanup = DispatchWorkItem {
            app.agents.shutdown()
            app.closeInspector()
            transport.stop()
            if app.isRunning {
                app.onIdle = { gui.terminate(nil) }
                app.stop()
            } else { gui.terminate(nil) }
        }
        DispatchQueue.global().async {
            while let command = readLine() {
                #if !SIMULATED_DRIVER
                if command == "check" {
                    input.fileHandleForWriting.write(Data("check\n".utf8))
                    FileHandle.standardOutput.write(output.fileHandleForReading.availableData)
                }
                #endif
            }
            DispatchQueue.main.async(execute: cleanup)
        }
        withExtendedLifetime((fixture, app, transport)) { gui.run() }
    }
}
