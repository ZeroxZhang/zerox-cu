import SwiftUI

struct MenuColumn: View {
    @ObservedObject var app: Workspace
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 7) {
                Image(nsImage: NSApplication.shared.applicationIconImage)
                    .resizable().frame(width: 41, height: 41)
                Text("zerox-cu").font(.system(size: 22, weight: .semibold, design: .monospaced)).tracking(-0.9)
                    .foregroundStyle(Color.ink)
            }.padding(.horizontal, 17).padding(.top, 53).padding(.bottom, 24)

            Button { app.prepare() } label: {
                HStack(spacing: 9) {
                    Image(systemName: "plus").font(.system(size: 15, weight: .medium))
                    Text("新建任务").font(.system(size: 14, weight: .semibold))
                    Spacer()
                    Text("⌘ N").font(.system(size: 12, weight: .medium)).opacity(0.74)
                }
                .padding(.horizontal, 13).frame(height: 39).foregroundStyle(Color.onBrand)
                .background(Color.brand)
            }
            .buttonStyle(SoftButton(radius: 11)).disabled(app.isRunning).padding(.horizontal, 14)

            Text("最近对话").font(.system(size: 12, weight: .semibold)).foregroundStyle(.secondary)
                .padding(.horizontal, 24).padding(.top, 30).padding(.bottom, 10)
            if app.history.isEmpty {
                Label("还没有对话", systemImage: "bubble.left").font(.system(size: 13)).foregroundStyle(.secondary).padding(.horizontal, 24).padding(.top, 6)
            }
            ScrollView {
                LazyVStack(spacing: 4) {
                    ForEach(app.history) { run in
                        Button { app.selected = run.id } label: {
                            HStack(spacing: 8) {
                                Image(systemName: run.draft.mode.symbol).foregroundStyle(.secondary).frame(width: 16)
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(run.title).lineLimit(1).font(.system(size: 13, weight: .medium))
                                    Text((run.draft.mode == .web ? run.site : "桌面应用") + " · \(run.past.count + 1) 轮")
                                        .font(.system(size: 11)).lineLimit(1).foregroundStyle(.secondary)
                                }
                                Spacer(minLength: 0)
                                StepIcon(state: run.state).font(.system(size: 12))
                            }
                            .frame(height: 54).padding(.horizontal, 10)
                        }
                        .buttonStyle(SoftButton(fill: app.selected == run.id ? Color.brand.opacity(0.1) : .clear))
                        .disabled(app.isRunning && app.active != run.id)
                        .help(run.title)
                        .contextMenu {
                            Button("编辑任务") { app.prepare(run.draft) }.disabled(app.isRunning)
                            Button("移除记录") { app.forget(run.id) }.disabled(run.id == app.active)
                        }
                    }
                }.padding(.horizontal, 13)
            }
            VStack(spacing: 3) {
                navigation("工具库", symbol: "square.grid.2x2", to: .tools, badge: String(app.recipes.count))
                navigation("设置", symbol: "slider.horizontal.3", to: .preferences)
                Divider().padding(.horizontal, 10).padding(.vertical, 9)
                Button { app.panel = .environment } label: {
                    HStack(spacing: 11) {
                        Circle().fill(app.testing ? Color.secondary : app.environmentOK ? Color.indicator : Color.orange)
                            .frame(width: 8, height: 8)
                            .overlay(Circle().strokeBorder(Color.black.opacity(0.13), lineWidth: 0.75))
                            .shadow(color: app.environmentOK && !app.testing ? Color.indicator.opacity(0.36) : .clear, radius: 3)
                            .frame(width: 17)
                        Text(app.testing ? "正在检查环境" : app.environmentOK ? "环境已就绪" : "检查运行环境")
                            .font(.system(size: 13, weight: .medium))
                        Spacer()
                        Image(systemName: "chevron.right").font(.system(size: 11, weight: .medium)).foregroundStyle(.secondary)
                    }
                    .padding(.horizontal, 10).frame(height: 37)
                }
                .buttonStyle(SoftButton()).accessibilityLabel("环境检查").disabled(app.isRunning)
            }.padding(.horizontal, 13).padding(.bottom, 13)
        }
        .frame(width: 226)
        .background(Color.brand.opacity(0.025))
        .background(MacBackdrop())
        .overlay(alignment: .trailing) { Divider() }
        .overlay(alignment: .top) { TitleRegion().frame(height: 43) }
    }

    func navigation(_ title: String, symbol: String, to panel: Panel, badge: String? = nil) -> some View {
        Button { app.panel = panel } label: {
            HStack(spacing: 11) {
                Image(systemName: symbol).font(.system(size: 15)).foregroundStyle(.secondary).frame(width: 17)
                Text(title).font(.system(size: 14))
                Spacer()
                if let badge {
                    Text(badge).font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary)
                        .padding(.horizontal, 7).frame(height: 20).background(Color.tintBase, in: Capsule())
                }
            }
            .padding(.horizontal, 10).frame(height: 37)
        }.buttonStyle(SoftButton()).disabled(app.isRunning)
    }
}

struct WindowBar: View {
    @ObservedObject var app: Workspace
    var body: some View {
        HStack(spacing: 9) {
            Button {
                withAnimation(.easeInOut(duration: 0.16)) { app.sidebar.toggle() }
            } label: {
                Image(systemName: "sidebar.left").font(.system(size: 16)).foregroundStyle(.secondary).frame(width: 31, height: 30)
            }
            .buttonStyle(SoftButton()).help(app.sidebar ? "收起侧栏" : "展开侧栏").accessibilityLabel("切换侧栏")
            if !app.sidebar && !app.isRunning {
                Button { app.prepare() } label: {
                    Image(systemName: "square.and.pencil").font(.system(size: 16)).frame(width: 32, height: 30)
                }.buttonStyle(SoftButton()).help("新建任务").accessibilityLabel("新建任务")
            }
            if let current = app.viewing {
                Text(current.title).lineLimit(1).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.ink)
            }
            Spacer()
            Button { app.panel = .preferences } label: {
                HStack(spacing: 7) {
                    Image(systemName: "bolt.fill").font(.system(size: 13)).foregroundStyle(Color.brand)
                    Text("DeepSeek Flash").font(.system(size: 13.5, weight: .semibold))
                    if !app.isRunning {
                        Divider().frame(height: 13)
                        Text(app.reasoning.title).font(.system(size: 12)).foregroundStyle(.secondary)
                        Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(.secondary)
                    }
                }.padding(.horizontal, 10).frame(height: 29)
            }
            .buttonStyle(SoftButton(fill: Color.tintBase, radius: 10)).allowsHitTesting(!app.isRunning)
            .help("模型与推理强度")
        }
        .padding(.leading, app.sidebar ? 17 : 86).padding(.trailing, 23).frame(height: 55)
        .background(TitleRegion())
        .overlay(alignment: .bottom) { if app.viewing != nil { Divider() } }
    }
}

struct ModeChoice: View {
    @Binding var choice: Mode
    var body: some View {
        HStack(spacing: 3) {
            ForEach(Mode.allCases) { item in
                let selected = item == choice
                Button {
                    choice = item
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: item.symbol).font(.system(size: 14, weight: .medium))
                        Text(item.title).font(.system(size: 13, weight: selected ? .semibold : .medium))
                    }
                    .padding(.horizontal, 13).frame(height: 31)
                    .foregroundStyle(selected ? Color.brand : .secondary)
                }
                .buttonStyle(SoftButton(fill: selected ? Color.surface : .clear, radius: 8))
                .shadow(color: .black.opacity(selected ? 0.09 : 0), radius: 2, y: 1)
                .accessibilityAddTraits(selected ? .isSelected : [])
                .accessibilityLabel(item.title)
            }
        }
        .padding(3)
        .background(Color.tintBase, in: RoundedRectangle(cornerRadius: 10))
    }
}

struct Sample: View {
    let title: String
    let detail: String
    let symbol: String
    let color: Color
    let choose: () -> Void
    @LocalState private var hovered = false
    var body: some View {
        Button(action: choose) {
            HStack(spacing: 12) {
                if let path = NSWorkspace.shared.urlForApplication(withBundleIdentifier: symbol) {
                    Image(nsImage: NSWorkspace.shared.icon(forFile: path.path)).resizable().frame(width: 40, height: 40)
                } else { CircleMark(symbol: "globe", color: color, size: 38) }
                VStack(alignment: .leading, spacing: 5) {
                    Text(title).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.ink).lineLimit(1)
                    Text(detail).font(.system(size: 12)).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 2)
                Image(systemName: "arrow.up.left").font(.system(size: 12, weight: .medium))
                    .foregroundStyle(hovered ? .primary : .tertiary)
            }
            .padding(.horizontal, 15).frame(height: 74).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .background(hovered ? color.opacity(0.055) : Color.surface.opacity(0.73), in: RoundedRectangle(cornerRadius: 15))
        .overlay(RoundedRectangle(cornerRadius: 15).stroke(hovered ? color.opacity(0.52) : Color.stroke))
        .onHover { hovered = $0 }
        .accessibilityLabel(title).help("填入任务，确认后再执行")
    }
}

struct NewTask: View {
    @ObservedObject var app: Workspace
    @FocusState private var focus: Field?
    enum Field { case address, task }
    @LocalState private var accessInfo = false

    private var isWeb: Bool { app.draft.mode == .web }
    private var invalid: Bool { isWeb && !app.draft.url.isEmpty && app.draft.address == nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(spacing: 9) {
                Image(nsImage: NSApplication.shared.applicationIconImage).resizable().frame(width: 78, height: 78)
                    .shadow(color: Color.black.opacity(0.11), radius: 9, y: 5)
                    .accessibilityHidden(true)
                Text("想让电脑做什么？").font(.system(size: 30, weight: .bold)).foregroundStyle(Color.ink)
                Text("说出目标，查看每一步，也可以接着追问。")
                    .font(.system(size: 14)).foregroundStyle(.secondary)
            }.frame(maxWidth: .infinity).padding(.bottom, 24)
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 10) {
                    ModeChoice(choice: $app.draft.mode)
                        .onChange(of: app.draft.mode) { _, _ in
                            app.browser = .resolve(app.draft.address)
                            focus = isWeb && app.draft.url.isEmpty ? .address : .task
                        }
                    Spacer()
                    if isWeb {
                        if let icon = app.browser.icon {
                            Image(nsImage: icon).resizable().frame(width: 22, height: 22)
                        }
                        Text(app.browser.name + " · 系统默认")
                            .font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary).lineLimit(1)
                    } else {
                        Label("本机应用", systemImage: "desktopcomputer").foregroundStyle(.secondary)
                            .font(.system(size: 12, weight: .medium))
                    }
                }
                if isWeb {
                    HStack(spacing: 9) {
                        Image(systemName: "link").foregroundStyle(.secondary)
                        TextField("起始网址", text: $app.draft.url, prompt: Text("输入网址，或直接粘贴网页链接").foregroundStyle(.secondary))
                            .focused($focus, equals: .address).textFieldStyle(.plain).font(.system(size: 14))
                            .accessibilityLabel("起始网址").onSubmit { focus = .task }
                            .onChange(of: app.draft.address?.scheme) { _, _ in app.browser = .resolve(app.draft.address) }
                        if !app.draft.url.isEmpty {
                            Button { app.draft.url = "" } label: {
                                Image(systemName: "xmark.circle.fill").foregroundStyle(.tertiary)
                            }.buttonStyle(.plain).accessibilityLabel("清空网址")
                        }
                    }
                    .padding(.horizontal, 11).frame(height: 36)
                    .background(Color.tintBase, in: RoundedRectangle(cornerRadius: 9))
                    .padding(.top, 13)
                }
                ZStack(alignment: .topLeading) {
                    TextEditor(text: $app.draft.task).font(.system(size: 16))
                        .lineSpacing(5).scrollContentBackground(.hidden)
                        .focused($focus, equals: .task).accessibilityLabel("任务描述")
                        .frame(height: isWeb ? 54 : 103).padding(.horizontal, -4)
                    if app.draft.task.isEmpty {
                        Text(isWeb ? "想在这个网页上查找或完成什么？" : "例如，打开计算器，帮我算一下…")
                            .foregroundStyle(.tertiary).font(.system(size: 16))
                            .padding(.top, 1).padding(.leading, 1).allowsHitTesting(false)
                    }
                }.padding(.top, 18).padding(.bottom, 8)
                HStack(spacing: 6) {
                    Button { accessInfo.toggle() } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "lock.open").font(.system(size: 13))
                            Text("完全访问").font(.system(size: 13))
                            Image(systemName: "info.circle").font(.system(size: 11))
                        }
                        .foregroundStyle(.secondary).padding(.horizontal, 5).frame(height: 28)
                    }
                    .buttonStyle(SoftButton()).padding(.leading, -4)
                    .popover(isPresented: $accessInfo, arrowEdge: .bottom) {
                        VStack(alignment: .leading, spacing: 9) {
                            Text("完全访问").font(.headline)
                            Text("zerox-cu 会连续操作授权的应用，不会逐步询问。只运行可信任务，已完成的操作无法通过停止任务撤回。")
                            Text(isWeb ? "网页任务会在系统默认浏览器中打开任务窗口，可能使用你的登录状态。任务结束后保留页面供你核对。" : "桌面任务能操作已登录的原生应用，并读取指定窗口。")
                        }.font(.system(size: 13)).lineSpacing(3).padding(18).frame(width: 318)
                    }
                    Spacer()
                    if invalid || app.draft.trimmed.utf16.count > 32000 {
                        Text(invalid ? "请填写有效的 http(s) 网址" : "任务超过 32000 字符")
                            .foregroundStyle(.orange).font(.caption)
                    }
                    Button { app.start() } label: {
                        HStack(spacing: 10) {
                            Text("开始执行")
                            Image(systemName: "arrow.up").font(.system(size: 13, weight: .bold))
                        }
                    }.buttonStyle(CallToAction()).disabled(!app.canStart).help("开始执行  ⌘↩").accessibilityLabel("开始执行")
                }
            }
            .padding(19)
            .background(Color.surface, in: RoundedRectangle(cornerRadius: 21))
            .overlay(RoundedRectangle(cornerRadius: 21).stroke(focus != nil ? Color.brand.opacity(0.46) : Color.stroke, lineWidth: 1.1))
            .shadow(color: Color.black.opacity(0.045), radius: 18, y: 7)
            .shadow(color: Color.black.opacity(0.035), radius: 3, y: 2)

            HStack(spacing: 6) {
                Image(systemName: "hand.raised").font(.system(size: 12)).accessibilityHidden(true)
                Text(isWeb ? "可能沿用默认浏览器的登录状态。任务和网页内容会发送给 DeepSeek。" : "任务和目标窗口内容会发送给 DeepSeek。执行期间不逐步询问。")
            }.font(.system(size: 12)).foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.top, 13)

            HStack(spacing: 14) {
                Rectangle().fill(Color.stroke).frame(height: 1)
                Text("试试这些任务").font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary).fixedSize()
                Rectangle().fill(Color.stroke).frame(height: 1)
            }.padding(.top, 25).padding(.bottom, 14)
            HStack(spacing: 14) {
                Sample(title: "用计算器算一道题", detail: "桌面应用  ·  1234 × 5678", symbol: "com.apple.calculator", color: .brand) {
                    app.prepare(.calculator)
                    focus = .task
                }
                Sample(title: "查询 MacBook Pro 起售价", detail: "网页  ·  Apple 中国官网", symbol: app.browser.app.flatMap { Bundle(url: $0)?.bundleIdentifier } ?? "globe", color: .brand) {
                    app.prepare(.apple)
                    focus = .task
                }
            }
        }
        .frame(maxWidth: 700)
        .padding(.horizontal, 44)
        .padding(.bottom, 36)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            app.browser = .resolve(app.draft.address)
        }
    }
}
