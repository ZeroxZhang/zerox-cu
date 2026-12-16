import SwiftUI

struct Inspector: View {
    @ObservedObject var app: Workspace
    let page: Panel
    @LocalState private var key = ""
    @LocalState private var replacing = false

    var title: String {
        switch page {
        case .environment: return "环境检查"
        case .preferences: return "设置"
        case .tools: return "工具库"
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack {
                Text(title).font(.system(size: 21, weight: .bold))
                Spacer()
                Button("完成") { app.panel = nil }.keyboardShortcut(.defaultAction)
            }
            switch page {
            case .preferences: settings
            case .environment: diagnostics
            case .tools: library
            }
        }
        .frame(width: 475).padding(26)
        .onExitCommand { app.panel = nil }
    }

    var settings: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                CircleMark(symbol: "bolt.fill", color: .brand)
                VStack(alignment: .leading, spacing: 3) {
                    Text("DeepSeek Flash").font(.headline)
                    Text("DeepSeek 官方 API  ·  deepseek-flash").font(.callout).foregroundStyle(.secondary)
                }
                Spacer()
                Button("环境检查") { app.panel = .environment }
            }.frame(maxWidth: .infinity, alignment: .leading).panelStyle(14)
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("推理强度")
                    Spacer()
                    Picker("推理强度", selection: $app.reasoning) {
                        ForEach(Reasoning.allCases) { option in Text(option.title).tag(option) }
                    }.pickerStyle(.segmented).labelsHidden().frame(width: 248)
                }
                if app.reasoning == .off || app.reasoning == .low {
                    Text(app.reasoning == .off ? "极速模式关闭深度思考，在本机连续识别列表并核对操作结果。" : "快速模式保留轻量推理，在本机连续识别列表。")
                        .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
                Divider()
                limit("轮数上限", value: $app.maxTurns, choices: [10, 25, 50, 100, 200, 500, 1000, 2000], unit: "轮")
                limit("最长执行时间", value: $app.minutes, choices: [1, 5, 10, 15, 30, 60, 120, 240, 720, 1440], unit: "分钟")
            }.panelStyle(16)
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "lock.open").foregroundStyle(Color.brand)
                VStack(alignment: .leading, spacing: 6) {
                    Text("完全访问").font(.headline)
                    Text("只通过 Pi CodeMode 操作。任务、选取的界面内容和截图会发给 DeepSeek，API 费用由当前账户承担。已执行的操作不会因停止而撤销。")
                        .foregroundStyle(.secondary).lineSpacing(3).fixedSize(horizontal: false, vertical: true)
                }
            }.padding(.top, 4)
            Divider()
            HStack {
                Text("最近任务仅保留在本次打开期间。").font(.callout).foregroundStyle(.secondary)
                Spacer()
                Button("清空记录") { app.history.removeAll(); app.selected = nil }.disabled(app.history.isEmpty || app.isRunning)
            }
        }
    }

    func limit(_ title: String, value: Binding<Int>, choices: [Int], unit: String) -> some View {
        HStack {
            Text(title)
            Spacer()
            Picker(title, selection: value) {
                ForEach(choices, id: \.self) { item in Text("\(item) \(unit)").tag(item) }
            }.labelsHidden().frame(width: 130)
        }
    }

    var diagnostics: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(spacing: 14) {
                line("Node.js", app.check?.node)
                line("Pi Agent / CodeMode", app.check == nil ? nil : "run_script 已就绪")
                line("Cua Driver", app.check?.driver?.replacingOccurrences(of: "cua-driver ", with: ""))
                line("DeepSeek Flash", app.check?.source)
                line("系统默认浏览器", app.browser.name)
                Divider()
                permission("辅助功能", app.check?.accessibility, url: "Privacy_Accessibility")
                permission("屏幕录制", app.check?.recording, url: "Privacy_ScreenCapture")
            }.panelStyle(16)
            if let issue = app.checkFailure {
                ScrollView { Text(issue).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
                    .foregroundStyle(.orange).frame(maxHeight: 65)
            } else if app.check != nil && !app.environmentOK {
                Text("在系统设置中为 CuaDriver 开启缺少的权限，然后重新检查。没有录屏权限时只读取辅助功能树。")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                if app.testing {
                    ProgressView().controlSize(.small)
                    Text("正在检查…").foregroundStyle(.secondary)
                } else if app.verified {
                    Label("API 连接成功", systemImage: "checkmark.circle.fill").foregroundStyle(Color.success)
                } else {
                    Text("本机检查不调用 API").font(.callout).foregroundStyle(.secondary)
                }
                Spacer()
                Button("重新检查") { app.diagnose() }.disabled(app.testing)
                Button("测试 API 连接") { app.diagnose(live: true) }.disabled(app.testing)
                    .help("向 DeepSeek 发送一条简短的测试消息，不含窗口内容")
            }
            Divider()
            if replacing {
                HStack {
                    SecureField("粘贴官方 API Key", text: $key).textFieldStyle(.roundedBorder)
                    Button("取消") { replacing = false; key = "" }
                    Button("使用") { setSessionKey(key.trimmingCharacters(in: .whitespacesAndNewlines)) }
                        .disabled(app.testing || !key.trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix("sk-"))
                }
                Text("仅在本次打开期间使用，退出后恢复原有配置。").font(.callout).foregroundStyle(.secondary)
            } else {
                HStack {
                    Text("测试连接会发送一条不含桌面信息的短消息。").font(.callout).foregroundStyle(.secondary)
                    Spacer()
                    if !app.sessionKey.isEmpty {
                        Button("恢复默认") { setSessionKey("") }.disabled(app.testing)
                    } else {
                        Button("临时更换密钥") { replacing = true }.disabled(app.testing)
                    }
                }
            }
        }
    }

    private func setSessionKey(_ value: String) {
        app.sessionKey = value
        replacing = false
        key = ""
        app.check = nil
        app.verified = false
        app.diagnose(live: !value.isEmpty)
    }

    func line(_ label: String, _ value: String?) -> some View {
        HStack {
            Text(label)
            Spacer()
            Text(value ?? "待检查").foregroundStyle(.secondary)
        }
    }

    func permission(_ title: String, _ granted: Bool?, url: String) -> some View {
        HStack {
            Text(title)
            Spacer()
            if let enabled = granted {
                if enabled {
                    Label("已开启", systemImage: "checkmark.circle.fill").foregroundStyle(Color.success)
                } else {
                    Button("前往系统设置") {
                        if let destination = URL(string: "x-apple.systempreferences:com.apple.preference.security?" + url) {
                            NSWorkspace.shared.open(destination)
                        }
                    }
                }
            } else { Text("待检查").foregroundStyle(.secondary) }
        }
    }

    var library: some View {
        VStack(alignment: .leading, spacing: 13) {
            Text("完成操作并核对结果后，zerox-cu 会自动保存可复用的步骤。执行新任务时，它会按需选择模板并重新定位目标。")
                .font(.body).foregroundStyle(.secondary).lineSpacing(3)
            if app.recipes.isEmpty {
                Text("暂无工具。试试运行一个示例任务。").foregroundStyle(.secondary).padding(.vertical, 18)
            } else {
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(app.recipes.sorted(by: { $0.id < $1.id })) { recipe in
                            let web = recipe.mode == "web"
                            HStack(spacing: 12) {
                                CircleMark(symbol: web ? "globe" : "macwindow", color: .brand)
                                VStack(alignment: .leading, spacing: 5) {
                                    Text(actionTitle(recipe.steps) + (web ? " → 核对网页" : " → 核对窗口"))
                                        .font(.system(size: 14, weight: .medium))
                                    Text(recipe.id).font(.system(size: 11, design: .monospaced)).foregroundStyle(.secondary)
                                        .textSelection(.enabled)
                                }
                                Spacer()
                                Text(web ? "网页" : "桌面应用").font(.callout).foregroundStyle(.secondary)
                            }.padding(.vertical, 12)
                            Divider()
                        }
                    }.padding(.horizontal, 12)
                }.frame(height: min(338, CGFloat(app.recipes.count * 65 + 8)))
            }
            Label("模板只保存操作类型，不保存输入内容和截图。", systemImage: "lock.shield")
                .font(.callout).foregroundStyle(.secondary)
        }
    }
}
