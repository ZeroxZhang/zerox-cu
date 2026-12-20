import SwiftUI

struct RunView: View {
    @ObservedObject var app: Workspace
    @ObservedObject var run: Run
    @LocalState private var expanded = false
    @LocalState private var copied = false
    @LocalState private var planOpen = false
    @LocalState private var details = true
    @LocalState private var selectedFrame: UUID?
    @FocusState private var replying: Bool
    private var shown: PreviewFrame? { run.frames.first { $0.id == selectedFrame } ?? run.frames.last }
    private var web: Bool { run.draft.mode == .web }

    var body: some View {
        VStack(spacing: 0) {
            bar
            Divider()
            if expanded, let item = shown {
                VStack(spacing: 10) {
                    preview(item.image, large: true)
                    frameNavigation
                }.padding(20).frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                GeometryReader { size in
                    HStack(spacing: 0) {
                        VStack(spacing: 0) {
                            conversation
                            composer
                        }
                        .frame(maxWidth: .infinity)
                        if details {
                            Divider()
                            inspector.frame(width: min(510, max(314, size.size.width * 0.42)))
                        }
                    }
                }
            }
        }
    }

    private var bar: some View {
        HStack(spacing: 9) {
            if web, run.draft.browser == .system, let icon = app.browser.icon {
                Image(nsImage: icon).resizable().frame(width: 21, height: 21)
            } else { Image(systemName: run.draft.mode.symbol).foregroundStyle(.secondary) }
            Text(web ? run.browserName ?? (run.draft.browser == .isolated ? "独立后台窗口" : app.browser.name) : "桌面应用")
                .font(.system(size: 13, weight: .medium)).lineLimit(1)
            if web {
                Text("·").foregroundStyle(.secondary)
                Text(run.site).font(.callout).foregroundStyle(.secondary).lineLimit(1)
                if run.draft.browser == .isolated, !run.state.live, let pid = run.browserPID,
                   let processID = pid_t(exactly: pid), let target = NSRunningApplication(processIdentifier: processID),
                   target.executableURL?.resolvingSymlinksInPath() == Bundle.main.bundleURL
                    .appendingPathComponent("Contents/Helpers/BackgroundWeb").resolvingSymlinksInPath() {
                    Button("查看网页") { target.activate(options: [.activateAllWindows]) }.buttonStyle(.link)
                }
            }
            if let client = run.agentClient {
                Label(client, systemImage: "point.3.connected.trianglepath.dotted").lineLimit(1)
                    .font(.caption).padding(.horizontal, 7).padding(.vertical, 3)
                    .background(Color.brand.opacity(0.08), in: Capsule())
            }
            Spacer()
            if run.state.live {
                TimelineView(.periodic(from: .now, by: 1)) { _ in
                    timing(run.elapsedMs())
                }
            } else {
                timing(run.elapsedMs())
            }
            if run.state.live {
                Button { app.stop() } label: {
                    Label("停止任务", systemImage: "stop.fill")
                }.buttonStyle(CallToAction(destructive: true)).disabled(run.state == .stopping)
                    .help("停止任务  ⌘.").accessibilityLabel("停止任务")
            } else if run.delegation == nil {
                Button { app.prepare(run.editableDraft) } label: {
                    Label("编辑任务", systemImage: "square.and.pencil").padding(.horizontal, 9).frame(height: 29)
                }.buttonStyle(SoftButton(fill: Color.tintBase)).help("编辑后作为新任务开始")
            }
            if expanded {
                Button { expanded = false } label: { Label("收起截图", systemImage: "arrow.down.right.and.arrow.up.left") }
                    .buttonStyle(.bordered).keyboardShortcut(.cancelAction)
            } else {
                Button { withAnimation(.easeInOut(duration: 0.16)) { details.toggle() } } label: {
                    Image(systemName: "sidebar.right").font(.system(size: 16))
                        .foregroundStyle(details ? Color.brand : .secondary).frame(width: 30, height: 29)
                }.buttonStyle(SoftButton()).help("显示或隐藏执行过程").accessibilityLabel("切换执行过程")
            }
        }
        .padding(.horizontal, 19).frame(height: 55)
    }

    private var conversation: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    ForEach(run.past) { pair in
                        question(pair.request)
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            assistant
                            timing(pair.elapsedMs, steps: pair.steps)
                        }
                        Text(markdown(pair.response)).font(.system(size: 15)).lineSpacing(5).textSelection(.enabled)
                            .fixedSize(horizontal: false, vertical: true)
                        Divider()
                    }
                    question(run.draft.trimmed).id("current")
                    if let input = run.delegation, let data = try? JSONSerialization.data(withJSONObject: input, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]) {
                        DisclosureGroup("委派上下文和权限") {
                            Text(verbatim: String(decoding: data, as: UTF8.self)).font(.system(size: 12, design: .monospaced))
                                .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                        }.foregroundStyle(.secondary)
                    }
                    assistant
                    if run.state.live {
                        HStack(spacing: 9) {
                            ProgressView().controlSize(.small)
                            Text(run.phase).font(.system(size: 14, weight: .medium))
                            Spacer()
                            if run.steps > 0 { Text("第 \(run.steps) 步").font(.callout).foregroundStyle(.secondary) }
                        }
                        .padding(13).background(Color.brand.opacity(0.065), in: RoundedRectangle(cornerRadius: 12))
                    } else { answer }
                }
                .padding(.horizontal, 23).padding(.vertical, 24)
                .frame(maxWidth: 820, alignment: .leading)
            }
            .scrollBounceBehavior(.basedOnSize)
            .onAppear { if !run.past.isEmpty { DispatchQueue.main.async { proxy.scrollTo("current", anchor: .top) } } }
            .onChange(of: run.state) { _, outcome in
                if !outcome.live && !run.past.isEmpty { DispatchQueue.main.async { proxy.scrollTo("current", anchor: .top) } }
            }
        }
    }

    private func question(_ text: String) -> some View {
        Text(text).font(.system(size: 15)).lineSpacing(4).textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 15).padding(.vertical, 12)
            .background(Color.brand.opacity(0.095), in: RoundedRectangle(cornerRadius: 16))
            .padding(.leading, 22).frame(maxWidth: .infinity, alignment: .trailing)
    }

    private var assistant: some View {
        HStack(spacing: 7) {
            Image(nsImage: NSApplication.shared.applicationIconImage).resizable().frame(width: 28, height: 28)
            Text("zerox-cu").font(.system(size: 15, weight: .semibold, design: .monospaced)).tracking(-0.45)
        }.padding(.bottom, -12)
    }

    @ViewBuilder private var composer: some View {
        VStack(spacing: 8) {
            if run.delegation != nil {
                HStack {
                    Text(run.pending && !run.state.live ? "操作结果待核实，请先检查界面，不要重复提交。" : "请回到发起任务的 Agent 查看结果或继续提问。")
                        .font(.callout).foregroundStyle(.secondary)
                    Spacer()
                    if !run.state.live { Button("新建任务") { app.prepare() } }
                }
            } else if (run.canContinue || run.canResume) && !run.profile.canContinue(with: app.model) {
                HStack {
                    Text("切回 " + (run.profile.provider == .openrouter ? run.profile.title : run.profile.destination) + " 后可继续原对话。")
                        .font(.callout).foregroundStyle(.secondary).lineLimit(2).truncationMode(.middle)
                        .help(run.profile.model)
                    Spacer()
                    Button("模型接入") { app.panel = .model }
                    Button("新建任务") { app.prepare() }
                }
            } else if run.canContinue || run.canResume || run.state.live {
                VStack(spacing: 9) {
                    ZStack(alignment: .topLeading) {
                        TextEditor(text: $run.reply).font(.system(size: 14.5)).lineSpacing(4)
                            .scrollContentBackground(.hidden).frame(height: 44).padding(.horizontal, -4)
                            .focused($replying).accessibilityLabel(run.canResume ? "补充说明（选填）" : "继续提问")
                        if run.reply.isEmpty {
                            Text(run.canResume ? "补充说明（选填），也可以直接继续…" : run.state.live ? "可以先写下一步，完成后发送…" : "继续提问，或告诉我下一步要做什么…")
                                .font(.system(size: 14)).foregroundStyle(.secondary).allowsHitTesting(false)
                        }
                    }
                    if run.canResume {
                        HStack {
                            if run.canReselect && !run.needsSelection {
                                Button("重新选择标签页") { app.panel = .tabs }
                                    .buttonStyle(.link).help("切换到你指定的页面，保留原任务和进度")
                            }
                            Spacer()
                            Button { app.resume(run) } label: {
                                Label("继续任务", systemImage: "play.fill")
                            }.buttonStyle(CallToAction()).help("继续任务  ⌘↩").accessibilityLabel("继续任务")
                        }.disabled(app.testing || app.isRunning || run.resumeTask.utf16.count > 32000)
                    } else {
                        followUpActions
                    }
                }
                .padding(14).background(Color.surface, in: RoundedRectangle(cornerRadius: 17))
                .overlay(RoundedRectangle(cornerRadius: 17).stroke(replying ? Color.brand.opacity(0.5) : Color.stroke))
                .shadow(color: .black.opacity(0.045), radius: 9, y: 3)
                Text(composerHint).font(.system(size: 11.5)).foregroundStyle(.secondary)
            } else {
                HStack {
                    Text("再次执行前请先核对目标界面。").font(.callout).foregroundStyle(.secondary)
                    Spacer()
                    Button("新建任务") { app.prepare() }.buttonStyle(.bordered)
                }
            }
        }.frame(maxWidth: 820).padding(.horizontal, 19).padding(.top, 8).padding(.bottom, 16)
    }

    private var composerHint: String {
        if run.canResume {
            if run.resumeTask.utf16.count > 32000 { return "补充后的任务过长，请缩短说明。" }
            if run.needsSelection { return "继续时先选择目标标签页，已完成的步骤会保留。" }
            if run.pending { return "上次操作可能已生效，继续时会先检查当前界面。" }
            return "保留任务进度，重新核对当前界面后继续。"
        }
        if run.state.live { return "完全访问 · 执行中请勿切换目标页面或窗口。" }
        return web ? "保留任务页面即可追问。页面发生变化时会停止操作。" : "会带上最近的对话，重新核对应用状态。"
    }

    private var followUpActions: some View {
        HStack {
            Label(web ? "继续使用当前任务窗口" : "继续当前对话", systemImage: web ? "globe" : "bubble.left.and.bubble.right")
                .font(.system(size: 12)).foregroundStyle(.secondary)
            Spacer()
            if run.reply.utf16.count > 32000 { Text("内容过长").foregroundStyle(.orange) }
            Button { app.followUp(run) } label: {
                Image(systemName: "arrow.up").font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Color.onBrand).frame(width: 33, height: 33)
            }
            .buttonStyle(SoftButton(fill: .brand, radius: 17))
            .disabled(!run.canContinue || app.testing || run.reply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || run.reply.utf16.count > 32000)
            .accessibilityLabel("发送追问").help("发送追问  ⌘↩")
        }
    }

    private var inspector: some View {
        VStack(alignment: .leading, spacing: 13) {
            HStack {
                Text("画面预览").font(.system(size: 14, weight: .semibold))
                Spacer()
                frameNavigation
            }
            if let item = shown {
                preview(item.image, large: false).frame(height: 216)
            } else {
                VStack(spacing: 11) {
                    Image(systemName: "rectangle.dashed").font(.system(size: 26))
                    Text(run.state.live ? "等待目标界面" : "本次没有返回截图").font(.callout)
                }
                .foregroundStyle(.secondary).frame(maxWidth: .infinity).frame(height: 163)
                .background(Color.tintBase, in: RoundedRectangle(cornerRadius: 12))
            }
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 17) {
                    if !run.plan.isEmpty {
                        DisclosureGroup("任务计划", isExpanded: $planOpen) {
                            VStack(alignment: .leading, spacing: 7) {
                                ForEach(Array(run.plan.enumerated()), id: \.offset) { index, item in
                                    Text("\(index + 1).  \(item)").font(.system(size: 13)).textSelection(.enabled)
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                            }.frame(maxWidth: .infinity, alignment: .leading).padding(.top, 7)
                        }.font(.headline)
                    }
                    timeline
                }.padding(.vertical, 3)
            }.scrollBounceBehavior(.basedOnSize)
        }.padding(.horizontal, 17).padding(.top, 17).padding(.bottom, 8).background(Color.brand.opacity(0.026))
    }

    @ViewBuilder private var frameNavigation: some View {
        if let item = shown, let i = run.frames.firstIndex(where: { $0.id == item.id }) {
            HStack(spacing: 4) {
                if i < run.frames.count - 1 {
                    Button("最新") { selectedFrame = nil }.buttonStyle(.link).help("回到最新画面")
                }
                Button { selectedFrame = run.frames[max(0, i - 1)].id } label: {
                    Image(systemName: "chevron.left").frame(width: 23, height: 24)
                }.buttonStyle(SoftButton()).disabled(i == 0).accessibilityLabel("上一张截图")
                let prior = item.step <= run.previousSteps || run.pending || (run.canResume && item.step < run.steps)
                Text(item.reviewScreen.map { "历史 · 第 \($0) 屏" } ?? (prior ? "上次 · " : "") + "第 \(item.step) 步")
                    .font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary)
                Button {
                    selectedFrame = i + 1 < run.frames.count - 1 ? run.frames[i + 1].id : nil
                } label: {
                    Image(systemName: "chevron.right").frame(width: 23, height: 24)
                }.buttonStyle(SoftButton()).disabled(i == run.frames.count - 1).accessibilityLabel("下一张截图")
            }
        }
    }

    private func timing(_ elapsedMs: Int, steps: Int = 0) -> some View {
        HStack(spacing: 10) {
            if steps > 0 { Text("\(steps) 步") }
            Label("总用时 \(taskTime(elapsedMs))", systemImage: "timer")
        }
        .font(.system(size: 12)).monospacedDigit().foregroundStyle(.secondary)
        .fixedSize().help("本轮任务的执行时间，包括继续执行的时间，不含排队和中断等待。")
    }

    private var answer: some View {
        VStack(alignment: .leading, spacing: 13) {
            HStack(spacing: 8) {
                StepIcon(state: run.state).font(.system(size: 17))
                Text(run.outcomeLabel).font(.system(size: 15, weight: .semibold))
                Spacer()
                if let answer = run.answer {
                    Button {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(answer, forType: .string)
                        copied = true
                        DispatchQueue.main.asyncAfter(deadline: .now() + 1.8) { copied = false }
                    } label: {
                        Label(copied ? "已复制" : "复制结果", systemImage: copied ? "checkmark" : "doc.on.doc")
                            .padding(.horizontal, 7).frame(height: 26)
                    }.buttonStyle(SoftButton()).foregroundStyle(Color.brand)
                }
            }
            timing(run.elapsedMs(), steps: run.steps)
            if let result = run.answer {
                Text(markdown(result)).font(.system(size: 15)).lineSpacing(5).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            } else if run.state == .stopped {
                Text(run.delegation == nil ? "已停止操作。可以从当前进度继续。" : "已停止操作，请核对当前进度。").font(.body).foregroundStyle(.secondary)
            } else if let issue = run.issue {
                Text(markdown(issue)).font(.body).textSelection(.enabled).lineSpacing(4)
                if app.requiredIssue != nil {
                    Button("检查运行环境") { app.panel = .environment }.buttonStyle(.link)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)

    }

    func markdown(_ value: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        let display = value.replacingOccurrences(of: #"(?m)^([ \t]*)[-*] "#, with: "$1• ", options: .regularExpression)
        guard var text = try? AttributedString(markdown: display, options: options) else { return AttributedString(value) }
        for run in text.runs where run.link != nil && !["https", "http"].contains(run.link?.scheme?.lowercased()) {
            text[run.range].link = nil
        }
        return text
    }

    private var timeline: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("执行记录").font(.headline)
                Spacer()
                let turns = run.turns > 0 ? "\(run.turns) 轮模型  ·  " : ""
                Text(turns + "\(run.totalCalls) 次操作  ·  \(run.totalImages) 张回传图")
                    .font(.caption).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.85)
            }
            if run.history.isEmpty {
                Text(run.state.live ? "操作完成后会显示在这里。" : "没有已完成的步骤。")
                    .font(.callout).foregroundStyle(.secondary).padding(.vertical, 10)
            }
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(run.history.reversed()) { entry in
                    HStack(alignment: .top, spacing: 10) {
                        VStack(spacing: 3) {
                            Group {
                                if let n = entry.number { Text(String(n)).monospacedDigit() }
                                else { Image(systemName: "info") }
                            }.font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(entry.failed ? Color.orange : Color.brand)
                                .frame(width: 23, height: 23)
                                .background((entry.failed ? Color.orange : Color.brand).opacity(0.1), in: Circle())
                            if entry.id != run.history.first?.id { Rectangle().fill(Color.stroke).frame(width: 1) }
                        }
                        VStack(alignment: .leading, spacing: 5) {
                            HStack(alignment: .top, spacing: 6) {
                                Text(entry.text).font(.system(size: 13.5, weight: .medium)).lineSpacing(3)
                                    .textSelection(.enabled).help(entry.actions ?? entry.text)
                                Spacer(minLength: 0)
                                if let frame = run.frames.first(where: { $0.step == entry.number }) {
                                    Button {
                                        selectedFrame = frame.id == run.frames.last?.id ? nil : frame.id
                                    } label: {
                                        Image(systemName: "photo").font(.system(size: 12, weight: .medium))
                                            .frame(width: 22, height: 18)
                                            .foregroundStyle(shown?.id == frame.id ? Color.brand : .secondary)
                                    }.buttonStyle(SoftButton()).help("预览这一步的画面")
                                        .accessibilityLabel("查看第 \(frame.step) 步截图")
                                }
                            }
                            if let title = entry.page, !title.isEmpty {
                                Text(title).font(.system(size: 12)).foregroundStyle(.secondary)
                                    .lineLimit(1).help(title)
                            }
                            if let details = entry.details {
                                Text((entry.failed ? "操作遇阻  ·  " : "") + details).font(.caption)
                                    .foregroundStyle(entry.failed ? Color.orange : Color.secondary)
                            }
                        }.padding(.top, 2).padding(.bottom, 16).frame(maxWidth: .infinity, alignment: .leading)
                    }.fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    func preview(_ image: NSImage, large: Bool) -> some View {
        Button { expanded.toggle() } label: {
            Image(nsImage: image)
                .resizable().scaledToFit().padding(web ? 3 : 9)
                .frame(maxWidth: .infinity, maxHeight: large ? .infinity : 216)
                .frame(minHeight: large ? 280 : 216)
                .background(Color.tintBase)
                .overlay(alignment: .bottomTrailing) {
                    Image(systemName: large ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right")
                        .font(.system(size: 12, weight: .semibold)).frame(width: 27, height: 27)
                        .background(.regularMaterial, in: Circle()).padding(8)
                }
                .clipShape(RoundedRectangle(cornerRadius: 12)).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel(large ? "缩小截图" : "放大截图")
    }
}
