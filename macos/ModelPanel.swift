import SwiftUI

struct ModelPanel: View {
    @ObservedObject var app: Workspace
    @LocalState private var draft: ModelSettings
    @LocalState private var key = ""
    @LocalState private var remember = false
    @LocalState private var clear = false
    @LocalState private var failure: String?

    init(app: Workspace) {
        self.app = app
        _draft = LocalState(initialValue: app.model)
    }

    private var current: Bool { draft.account == app.model.account }
    private var hasKey: Bool { (current && !app.sessionKey.isEmpty) || ModelKeys.saved(draft.account) }
    private var issue: String? {
        if let problem = draft.issue { return problem }
        let value = key.trimmingCharacters(in: .whitespacesAndNewlines)
        if !value.isEmpty {
            if value.range(of: #"^[!-~]{1,4096}$"#, options: .regularExpression) == nil { return "请检查密钥中的空格或换行。" }
            if draft.provider == .deepseek && value.range(of: #"^sk-[\w-]{8,}$"#, options: .regularExpression) == nil {
                return "请检查 DeepSeek API Key 格式。"
            }
        }
        return nil
    }
    private var hint: String {
        if hasKey && !clear { return "已配置，留空继续使用。输入新密钥可替换" }
        if draft.provider == .custom { return draft.local ? "本机免密服务可留空" : "请输入此 API 地址专用的密钥" }
        if let variable = draft.provider.keyVariable, draft.provider != .deepseek { return "留空使用 " + variable }
        return "留空自动查找 DeepSeek 凭据"
    }

    private var serviceLinks: some View {
        HStack(spacing: 16) {
            if let home = draft.provider.website { Link("官网 ↗", destination: home) }
            if draft.provider == .openrouter, let catalog = URL(string: "https://openrouter.ai/models?input_modalities=image&supported_parameters=tools") {
                Link("模型目录 ↗", destination: catalog)
            }
            if let docs = draft.provider.documentation { Link("API 文档 ↗", destination: docs) }
            Spacer()
            if let keys = draft.provider.keys { Link("获取 API Key ↗", destination: keys).fontWeight(.medium) }
        }.tint(.blue)
    }

    private var routerSettings: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("模型 ID").font(.headline)
                Spacer()
                Menu("推荐模型") {
                    ForEach(OpenRouterModel.allCases, id: \.rawValue) { option in
                        Button(option.label) { draft.routerInput = option.rawValue }
                    }
                }.fixedSize()
            }
            TextField("厂商/模型", text: $draft.routerInput)
                .textFieldStyle(.roundedBorder).font(.system(.body, design: .monospaced))
                .accessibilityLabel("OpenRouter 模型 ID")
            Text("可选推荐模型或粘贴支持看图、流式响应和工具调用的模型 ID。OpenRouter 会把请求转发给上游服务商。")
                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            Divider()
            serviceLinks
        }.panelStyle(15)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 15) {
            Picker("服务", selection: $draft.provider) {
                ForEach(ModelProvider.allCases) { option in Text(option.label).tag(option) }
            }
            .pickerStyle(.segmented).labelsHidden()
            .onChange(of: draft.account) { _, _ in
                key = ""
                remember = false
                clear = false
                failure = nil
            }
            if draft.provider == .openrouter {
                routerSettings
            } else if draft.provider == .custom {
                VStack(alignment: .leading, spacing: 10) {
                    Text("OpenAI 兼容接口").font(.headline)
                    Text("选择支持图片输入、流式响应和工具调用的快速模型。只向信任的服务提供密钥和窗口内容。")
                        .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 10) {
                        GridRow {
                            Text("Base URL")
                            TextField("https://api.example.com/v1", text: $draft.customURL).textFieldStyle(.roundedBorder)
                        }
                        GridRow {
                            Text("模型 ID")
                            TextField("服务商的模型 ID", text: $draft.customID).textFieldStyle(.roundedBorder)
                        }
                    }
                }.panelStyle(15)
            } else {
                VStack(alignment: .leading, spacing: 11) {
                    HStack {
                        CircleMark(symbol: "bolt.fill", color: .brand)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(draft.title).font(.headline)
                            Text(draft.model).font(.system(.callout, design: .monospaced)).textSelection(.enabled).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Text("推荐 · 快速多模态").font(.callout).foregroundStyle(Color.success)
                    }
                    Text(draft.provider == .deepseek ? "适合反复看图、点击和回读。官方 API 使用 deepseek-flash。" :
                            "支持图片输入和工具调用，适合需要快速响应的桌面任务。")
                        .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    Divider()
                    serviceLinks
                }.panelStyle(15)
            }
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("API Key").font(.headline)
                    Spacer()
                    if hasKey && key.isEmpty {
                        Button(clear ? "撤销移除" : "移除此服务的密钥") { clear.toggle() }.buttonStyle(.link)
                    }
                }
                SecureField(hint, text: $key).textFieldStyle(.roundedBorder).accessibilityLabel("API Key")
                    .onChange(of: key) { _, value in
                        if !value.isEmpty { clear = false }
                        failure = nil
                    }
                if clear {
                    Text("应用后会移除当前服务的会话及钥匙串密钥，保留原有环境变量和凭据文件。")
                        .font(.callout).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true)
                } else {
                    Toggle("将新密钥存入 macOS 钥匙串", isOn: $remember).disabled(key.isEmpty)
                    Text("不勾选时，新密钥只用于本次打开。更换 API 地址后需要单独配置。")
                        .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
            }
            if let message = failure ?? issue {
                Text(message).font(.callout).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true)
            }
            Divider()
            Text("测试会向所选服务发送一张纯色图和测试指令，可能产生少量 API 费用。不会发送桌面内容。")
                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            HStack {
                if issue == nil {
                    Text(draft.destination).font(.callout).lineLimit(1).truncationMode(.middle).foregroundStyle(.secondary)
                }
                Spacer()
                Button("应用") { apply(live: false) }
                Button("应用并测试") { apply(live: true) }.buttonStyle(.borderedProminent)
            }.disabled(issue != nil || app.testing || app.isRunning)
        }
    }

    private func apply(live: Bool) {
        do { try app.applyModel(draft, key: key, remember: remember, clear: clear, live: live) }
        catch { failure = "钥匙串操作失败，请检查授权，或取消勾选并仅在本次使用。" }
    }
}
