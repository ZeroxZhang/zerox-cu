import SwiftUI

struct AgentReview: View {
    @ObservedObject var app: Workspace
    let job: AgentJob

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                CircleMark(symbol: "macwindow", color: .brand)
                VStack(alignment: .leading, spacing: 3) {
                    Text(verbatim: job.client).font(.headline).lineLimit(1)
                    Text("客户端自报名称 · 仅接受你刚刚发起的请求").font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                if app.agentQueueCount > 1 { Text("另有 \(app.agentQueueCount - 1) 项排队").font(.callout) }
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    if let id = job.priorID, let original = job.priorTask {
                        Text("继续任务 · \(String(id.prefix(8)))").font(.callout.weight(.medium))
                        Text(verbatim: original).foregroundStyle(.secondary).lineLimit(3).textSelection(.enabled)
                    }
                    Text(verbatim: job.reviewTarget).foregroundStyle(.secondary).textSelection(.enabled)
                    Text(verbatim: job.draft.trimmed).font(.system(size: 15, weight: .medium)).lineSpacing(3).textSelection(.enabled)
                    Divider()
                    Text("上下文、限制与验收条件").font(.callout.weight(.medium))
                    Text(verbatim: job.visibleDetails).font(.system(size: 12, design: .monospaced))
                        .textSelection(.enabled).foregroundStyle(.secondary)
                }.frame(maxWidth: .infinity, alignment: .leading).padding(.trailing, 6)
            }.frame(height: 238).panelStyle(14)
            VStack(alignment: .leading, spacing: 7) {
                Label(job.readOnly ? "只读" : "允许操作 · 可能修改数据", systemImage: job.readOnly ? "eye" : "exclamationmark.triangle")
                    .font(.headline).foregroundStyle(job.readOnly ? Color.brand : Color.orange)
                Text(job.readOnly ? (job.draft.mode == .web ? "允许打开指定页面或切换所选标签，不点击页面控件、不填写。" : "只读取已打开的窗口，不能启动应用或输入。") :
                     "会在任务内自动点击和输入，可能提交、发送或删除。只批准可信的完整任务，停止无法撤销已发生的操作。")
                Text("任务、必要的界面内容和截图会发给 \(job.profile.title)（\(job.reasoning.title)）。调用方收到结果和核验摘要。")
                    .foregroundStyle(.secondary)
            }.font(.callout).fixedSize(horizontal: false, vertical: true)
            HStack {
                Text(String(job.id.prefix(8))).font(.system(size: 11, design: .monospaced)).foregroundStyle(.secondary)
                Spacer()
                Button("拒绝") { if app.agents.review === job { app.agents.cancel(job) } }
                Button(job.needsTabs ? "选择标签页…" : "允许本次任务") { app.agents.approve(job) }
                    .buttonStyle(.borderedProminent)
            }
        }
    }
}
