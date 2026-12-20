import SwiftUI

// 选择器不用模型配置。关闭后只保留用户明确选择的标签页。
struct TabPicker: View {
    @ObservedObject var app: Workspace
    let job: AgentJob?
    @LocalState private var tabs = [WebTab]()
    @LocalState private var picks = [WebTab]()
    @LocalState private var query = ""
    @LocalState private var pipe: EnginePipe?
    @LocalState private var issue: String?
    @LocalState private var selectionChanged = false
    private var resuming: Run? {
        guard job == nil, let run = app.viewing, run.canReselect else { return nil }
        return run
    }

    private var matching: [WebTab] {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? tabs : tabs.filter {
            $0.title.localizedCaseInsensitiveContains(text) || $0.host?.localizedCaseInsensitiveContains(text) == true
        }
    }

    private func refresh() {
        guard pipe == nil else { return }
        if let job, app.agents.review !== job { return }
        issue = nil
        let engine = EnginePipe()
        pipe = engine
        do {
            try engine.start(["mode": "tabs"], event: { event in
                guard pipe === engine else { return }
                if let list = event.tabs, event.type == "tabs" {
                    tabs = list
                    let available = list.reduce(into: [String: WebTab]()) { $0[$1.id] = $1 }
                    let retained = picks.filter { available[$0.id] == $0 }
                    selectionChanged = retained.count != picks.count
                    picks = retained
                } else if event.type == "error" { issue = event.message }
            }, finish: { code in
                guard pipe === engine else { return }
                if code != 0 && issue == nil { issue = "无法读取标签页，请刷新重试。" }
                pipe = nil
            })
        } catch {
            issue = "无法启动本机引擎，请检查应用安装。"
            pipe = nil
        }
    }

    private func row(_ tab: WebTab, window: Int) -> some View {
        let index = picks.firstIndex(of: tab)
        return Button {
            selectionChanged = false
            if let index { picks.remove(at: index) }
            else { picks.append(tab) }
        } label: {
            HStack(spacing: 10) {
                Image(systemName: index == nil ? "square" : "checkmark.square.fill")
                    .font(.system(size: 16)).foregroundStyle(index == nil ? Color.secondary : Color.brand)
                VStack(alignment: .leading, spacing: 3) {
                    Text(tab.title).lineLimit(1).font(.system(size: 13, weight: .medium))
                    Text(["窗口 \(window)", "标签 \(tab.tab + 1)", tab.host].compactMap { $0 }.joined(separator: " · "))
                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer()
                if tab.active {
                    Text("当前页").foregroundStyle(.secondary).font(.caption)
                        .padding(.horizontal, 7).padding(.vertical, 4).background(Color.tintBase, in: Capsule())
                }
            }.padding(.horizontal, 10).frame(height: 52)
        }
        .buttonStyle(SoftButton(fill: index == nil ? .clear : Color.tintBase))
        .help(tab.title).accessibilityAddTraits(index == nil ? [] : .isSelected)
    }

    var body: some View {
        let windows = tabs.reduce(into: [Int: Int]()) { order, tab in
            if order[tab.window_id] == nil { order[tab.window_id] = order.count + 1 }
        }
        VStack(alignment: .leading, spacing: 12) {
            if let job {
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(verbatim: app.pairedName(job.caller) ?? job.client + "（自报名称）").lineLimit(1)
                        Spacer()
                        Text(job.readOnly ? "只读" : "允许操作 · 可能修改数据")
                            .foregroundStyle(job.readOnly ? Color.brand : Color.orange)
                    }.font(.headline)
                    Text(verbatim: job.draft.trimmed).lineLimit(2).help(job.draft.trimmed)
                }
            }
            HStack(spacing: 9) {
                TextField("搜索标签标题或站点", text: $query)
                    .textFieldStyle(.roundedBorder).disabled(tabs.isEmpty)
                Button { refresh() } label: { Image(systemName: "arrow.clockwise") }
                    .disabled(pipe != nil).help("刷新标签页").accessibilityLabel("刷新标签页")
            }
            Group {
                if pipe != nil {
                    ProgressView("正在读取 \(app.browser.name) 的标签页…").controlSize(.small)
                } else if let issue {
                    Text(issue).foregroundStyle(.orange)
                } else if tabs.isEmpty {
                    Text("没有找到可用的网页。\n请在 \(app.browser.name) 中打开网页，再点刷新。")
                } else if matching.isEmpty {
                    Text("没有匹配的标签页")
                } else {
                    ScrollView {
                        LazyVStack(spacing: 2) {
                            ForEach(matching) { tab in row(tab, window: windows[tab.window_id] ?? 1) }
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, minHeight: 260, maxHeight: 260)
            .panelStyle(6, radius: 12)
            Text("可以多选。列表只在本机显示，执行时会切换到所选标签页。找不到目标或有同名标签时，请先切到目标页再刷新。")
                .font(.callout).foregroundStyle(.secondary).lineSpacing(3).fixedSize(horizontal: false, vertical: true)
            HStack {
                Text("已选 \(picks.count) 个").foregroundStyle(.secondary)
                if selectionChanged { Text("部分标签已变化，请核对选择。").font(.caption).foregroundStyle(.orange) }
                Spacer()
                Button(job != nil ? "使用所选页面开始" : resuming == nil ? "使用所选标签页" : "从所选页面继续") {
                    if let job {
                        guard app.panel == .agentTabs(job.id) else { return }
                        app.agents.approve(job, tabs: picks)
                        return
                    }
                    guard app.panel == .tabs else { return }
                    let prior = resuming
                    app.panel = nil
                    if let prior { app.resume(prior, tabs: picks) }
                    else { app.draft.useTabs(picks) }
                }.keyboardShortcut(.defaultAction).disabled(picks.isEmpty || pipe != nil || issue != nil)
            }
        }
        .onAppear { picks = job == nil && app.panel == .tabs && resuming == nil ? app.draft.tabs : []; refresh() }
        .onDisappear { pipe?.stop(); pipe = nil }
    }
}
