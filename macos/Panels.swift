import SwiftUI
import ApplicationServices

private final class HoverPanelState: ObservableObject {
    @Published var presented = false
    @Published var status = ""
}

private struct HoverSetup: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var status: String
    private var setup: ChromeHover {
        ChromeHover(resources: Bundle.main.bundleURL.appendingPathComponent("Contents/Resources"),
                    support: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0])
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("网页悬停").font(.title2.bold())
                Spacer()
                Button("完成") { dismiss() }.keyboardShortcut(.defaultAction)
            }
            Text("不需要原有登录状态时，直接选「独立后台窗口」。需要 Chrome 登录状态时，让目标窗口保持在最前，暂停操作即可。")
            if !AXIsProcessTrusted() || !CGPreflightPostEventAccess() {
                HStack {
                    Text("在最前面的 Chrome 窗口悬停需要允许 zerox-cu 使用辅助功能。")
                    Button("系统设置") {
                        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
                            NSWorkspace.shared.open(url)
                        }
                    }
                }
            }
            Divider()
            Text("Chrome 被其他窗口遮挡时也能悬停（可选）").font(.headline)
            Text("扩展申请的调试权限范围较大。它只向你点选的标签页发送鼠标移动，Chrome 会显示调试提示。切换标签、跳转、再次点击扩展或满 10 分钟后断开。")
            Text("1. 注册本机连接并在访达中显示扩展文件夹。此步骤不会安装扩展或更改 Chrome 设置。")
            HStack {
                Button("注册并显示文件夹") {
                    do {
                        let folder = try setup.prepare()
                        status = "已注册，请在 Chrome 加载访达中选中的文件夹。"
                        NSWorkspace.shared.activateFileViewerSelecting([folder])
                    } catch { status = "注册失败，\(error.localizedDescription)" }
                }
                Button("取消注册") {
                    do {
                        try setup.unregister()
                        status = "已取消本机注册。如已加载扩展，请在 Chrome 中移除。"
                    } catch { status = "取消注册失败，\(error.localizedDescription)" }
                }
            }
            Text("2. 打开 chrome://extensions，开启开发者模式，点「加载未打包的扩展程序」（部分版本叫「加载已解压的扩展程序」），选择上一步的文件夹。").textSelection(.enabled)
            Text("3. 在目标标签页点一次扩展，看到 ON 后，在 zerox-cu 选择这个已打开的标签页。")
            if !status.isEmpty { Text(status).foregroundStyle(.secondary) }
        }
        .fixedSize(horizontal: false, vertical: true).frame(width: 435).padding(22)
    }
}

struct Inspector: View {
    @ObservedObject var app: Workspace
    let page: Panel
    @StateObject private var hoverSetup = HoverPanelState()

    var title: String {
        switch page {
        case .environment: return "环境检查"
        case .preferences: return "设置"
        case .tools: return "工具库"
        case .model: return "模型接入"
        case .tabs: return "已打开的标签页"
        case .agentReview: return "确认 Agent 任务"
        case .agentTabs: return "为 Agent 选择标签页"
        }
    }
    private var reviewing: Bool { page.jobID != nil }
    private var job: AgentJob? {
        guard let id = page.jobID, let current = app.agents.review, current.id == id else { return nil }
        return current
    }
    private func dismiss() {
        guard app.panel == page else { return }
        if let job { app.agents.cancel(job) }
        else if !reviewing { app.panel = nil }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack {
                Text(title).font(.system(size: 21, weight: .bold))
                if page == .preferences,
                   let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String {
                    let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
                    let display = version + (build.map { " (\($0))" } ?? "")
                    Text("zerox-cu \(display)").font(.callout).foregroundStyle(.secondary)
                        .textSelection(.enabled).accessibilityLabel("应用版本 \(display)")
                }
                Spacer()
                if reviewing {
                    Text("本机 MCP").font(.caption).foregroundStyle(.secondary)
                    if case .agentTabs = page { Button("取消任务") { dismiss() } }
                } else { Button(page == .model || page == .tabs ? "取消" : "完成") { dismiss() } }
            }
            switch page {
            case .preferences: settings
            case .environment: diagnostics
            case .model: ModelPanel(app: app)
            case .tools: library
            case .tabs: TabPicker(app: app, job: nil)
            case .agentTabs:
                if let job { TabPicker(app: app, job: job).id(job.id) }
            case .agentReview:
                if let job { AgentReview(app: app, job: job).id(job.id) }
            }
        }
        .frame(width: reviewing ? 530 : page == .environment || page == .model ? 520 : 475).padding(24)
        .interactiveDismissDisabled(reviewing)
        .onExitCommand { dismiss() }
    }

    var settings: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                CircleMark(symbol: "bolt.fill", color: .brand)
                VStack(alignment: .leading, spacing: 3) {
                    Text(app.model.title).font(.headline).lineLimit(1)
                    Text(app.model.destination).font(.callout).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer()
                Button("模型接入") { app.panel = .model }
            }.frame(maxWidth: .infinity, alignment: .leading).panelStyle(14)
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("推理强度")
                    Spacer()
                    Picker("推理强度", selection: $app.reasoning) {
                        ForEach(Reasoning.allCases) { option in Text(option.title).tag(option) }
                    }.pickerStyle(.segmented).labelsHidden().frame(width: 248)
                }
                if app.model.provider == .custom || (app.model.provider == .openrouter && OpenRouterModel(rawValue: app.model.model) == nil) {
                    Text("当前模型沿用服务端推理设置。极速和快速模式仍在本机压缩上下文。")
                        .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                } else if app.model.provider == .openrouter && app.model.model == OpenRouterModel.gemini.rawValue {
                    Text("Gemini 3.8 Flash 要求开启推理。极速和快速模式使用低强度推理，并在本机压缩上下文。")
                        .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                } else if app.reasoning == .off || app.reasoning == .low {
                    Text(app.reasoning == .off ? "极速模式关闭深度思考，在本机连续识别列表并核对操作结果。" : "快速模式保留轻量推理，在本机连续识别列表。")
                        .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
                Divider()
                limit("轮数上限", value: $app.maxTurns, choices: [10, 25, 50, 100, 200, 500, 1000, 2000], unit: "轮")
                limit("最长执行时间", value: $app.minutes, choices: [1, 5, 10, 15, 30, 60, 120, 240, 720, 1440], unit: "分钟")
            }.panelStyle(16)
            VStack(alignment: .leading, spacing: 5) {
                HStack {
                    Toggle("允许本机 Agent 提交任务", isOn: $app.agentEnabled).toggleStyle(.switch)
                        .disabled(app.agentIssue != nil)
                    Spacer()
                    AgentConfigMenu(app: app)
                }
                Text(app.agentIssue ?? "已配对的连接无需逐次确认，可按任务权限点击、输入和修改数据。免确认配置含私密配对码，只粘贴到本机个人配置。未配对的任务逐次确认。")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                if !app.agentPairings.isEmpty {
                    HStack {
                        Text("免确认 · " + app.agentPairings.keys.sorted().joined(separator: "、"))
                            .font(.callout).lineLimit(1).truncationMode(.tail)
                        Spacer()
                        Menu("撤销免确认") {
                            ForEach(app.agentPairings.keys.sorted(), id: \.self) { key in
                                Button(key) { app.agentPairings.removeValue(forKey: key) }
                            }
                        }.fixedSize()
                    }
                }
            }.panelStyle(12)
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "lock.open").foregroundStyle(Color.brand)
                VStack(alignment: .leading, spacing: 6) {
                    Text("后台操作 · 完全访问").font(.headline)
                    Text("操作只发送到指定窗口。后台输入不可用时不会切到前台。任务、选取的界面内容和截图可能发给所选模型服务，API 费用由当前账户承担。停止任务无法撤销已完成的操作。")
                        .foregroundStyle(.secondary).lineSpacing(3).fixedSize(horizontal: false, vertical: true)
                }
            }.padding(.top, 4)
            Divider()
            HStack {
                Text("最近任务仅保留在本次打开期间。").font(.callout).foregroundStyle(.secondary)
                Spacer()
                Button("清空记录") { app.agents.clear(); app.history.removeAll(); app.selected = nil }.disabled(app.history.isEmpty || app.isRunning)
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
            Group {
                VStack(alignment: .leading, spacing: 10) {
                    VStack(spacing: 8) {
                        line("macOS", app.check?.macOS.map { $0 + " · " + (app.check?.arch ?? "") })
                        line("Node.js", app.check?.node)
                        line("Pi Agent / CodeMode", app.check?.sandbox.map {
                            $0 ? (app.check?.helpers == nil ? "沙箱自检通过" : "沙箱和辅助程序就绪") : "自检失败"
                        })
                        line("默认浏览器", app.browser.name)
                        HStack {
                            Text("Chrome 网页悬停")
                            Spacer()
                            Button("使用说明与后台设置…") { hoverSetup.presented = true }
                                .sheet(isPresented: $hoverSetup.presented) { HoverSetup(status: $hoverSetup.status) }
                        }
                        Divider()
                        HStack {
                            Text("Cua Driver").fontWeight(.medium)
                            Spacer()
                            if let version = app.check?.driver {
                                Text(version.replacingOccurrences(of: "cua-driver ", with: "")).foregroundStyle(.secondary)
                            } else if app.check != nil && app.check?.driverPath == nil {
                                Button("安装 Cua Driver") { app.diagnose(install: true) }
                                    .buttonStyle(.borderedProminent).disabled(app.testing)
                                    .help("下载并校验官方通用安装包，安装到 ~/Applications")
                            }
                            if let link = URL(string: "https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.76.3") {
                                Link("官方发布页 ↗", destination: link).tint(.blue)
                            }
                        }
                        if let path = app.check?.driverPath {
                            HStack {
                                Text(path).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                                Spacer()
                                Button("在访达中显示") {
                                    NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
                                }.buttonStyle(.link)
                            }
                        } else if app.check != nil {
                            Text("将下载约 73 MB，验证 SHA-256 和开发者签名后安装到 ~/Applications。")
                                .font(.caption).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }.panelStyle(12)
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text("CuaDriver 的系统权限").font(.headline)
                            Spacer()
                            if app.check?.accessibility == false || app.check?.recording == false {
                                Button("请求权限") {
                                    app.recheckOnReturn = true
                                    app.diagnose(prompt: true)
                                }.disabled(app.testing).help("让 CuaDriver 调用 macOS 授权提示，可能进行本机截图检测")
                            }
                        }
                        permission("辅助功能 · 必需", app.check?.accessibility, url: "Privacy_Accessibility")
                        permission("屏幕与系统音频录制 · 看图时需要", app.check?.recording, url: "Privacy_ScreenCapture")
                        if app.check?.driver == nil || app.check?.accessibility != true || app.check?.recording != true {
                            Text(app.check?.driver == nil ? "驱动启动后才能检查权限。" :
                                "请在系统设置中勾选 CuaDriver。列表里没有时点「+」添加上方驱动。未开启录屏时仅使用辅助功能树。")
                                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                        }
                    }.panelStyle(12)
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(app.model.title).font(.headline).lineLimit(1)
                            Spacer()
                            Button("模型接入") { app.panel = .model }.disabled(app.testing)
                        }
                        line(app.model.destination, app.check?.source ?? (app.check != nil ? "未配置" : nil))
                    }.panelStyle(12)
                }.padding(1)
            }.fixedSize(horizontal: false, vertical: true)
            if !issues.isEmpty {
                ScrollView {
                    Text(issues.joined(separator: "\n")).textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true)
                }.font(.callout).foregroundStyle(.orange).frame(height: 46)
            }
            HStack(spacing: 8) {
                if app.testing {
                    ProgressView().controlSize(.small)
                    Text(app.checkProgress).lineLimit(2).foregroundStyle(.secondary)
                } else if app.verified {
                    Label("图片与工具调用通过", systemImage: "checkmark.circle.fill").foregroundStyle(Color.success)
                } else {
                    Text("本机检查不调用 API").font(.callout).foregroundStyle(.secondary)
                }
                Spacer()
                Button("重新检查") { app.diagnose() }.disabled(app.testing)
                Button("测试 API 连接") { app.diagnose(live: true) }
                    .disabled(app.testing || app.check?.source == nil || app.keyIssue != nil)
                    .help("发送纯色测试图和测试指令，不含桌面内容，可能产生少量 API 费用")
            }
        }
    }

    private var issues: [String] {
        [app.checkFailure, app.check?.localError, app.check?.driverError, app.keyIssue,
         app.check?.modelError, app.check?.apiError].compactMap { $0 }
    }

    func line(_ label: String, _ value: String?) -> some View {
        HStack {
            Text(label).lineLimit(1).truncationMode(.middle)
            Spacer()
            Text(value ?? "待检查").foregroundStyle(.secondary).lineLimit(1)
        }
    }

    func permission(_ title: String, _ granted: Bool?, url: String) -> some View {
        HStack {
            Text(title)
            Spacer()
            if granted == true {
                Label("已开启", systemImage: "checkmark.circle.fill").foregroundStyle(Color.success)
            } else if granted == false {
                Button("前往系统设置") {
                    if let destination = URL(string: "x-apple.systempreferences:com.apple.preference.security?" + url) {
                        app.recheckOnReturn = NSWorkspace.shared.open(destination)
                    }
                }.disabled(app.testing)
            } else { Text("待检查").foregroundStyle(.secondary) }
        }
    }

    var library: some View {
        VStack(alignment: .leading, spacing: 13) {
            Text("在任务里直接说“悬停在更多上，选择下拉菜单中的详情”或“右键点击目标，查看菜单”。zerox-cu 也会保存已核对的操作步骤，方便复用。")
                .font(.body).foregroundStyle(.secondary).lineSpacing(3)
            if app.recipes.isEmpty {
                Text("暂无工具。试试运行一个示例任务。").foregroundStyle(.secondary).padding(.vertical, 18)
            } else {
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(app.recipes.sorted { a, b in
                            let preset = a.builtIn == true
                            return preset == (b.builtIn == true) ? a.id < b.id : preset
                        }) { recipe in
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
                                if recipe.builtIn == true {
                                    Text("内置").font(.caption.weight(.medium)).foregroundStyle(Color.brand)
                                        .padding(.horizontal, 6).padding(.vertical, 3)
                                        .background(Color.brand.opacity(0.09), in: Capsule())
                                }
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
