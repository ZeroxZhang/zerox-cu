# zerox-cu v1.5.1 Agent 接入 / Connect agents

[中文](#zh) · [English](#en) · [验收命令 / Tests](#tests) · [README](../README.md)

<a name="zh"></a>

## 中文

在同一台 Mac 上，让 Codex、TRAE、Antigravity、Grok Build 或 DeepSeek Harness 通过本地 stdio MCP 封装的 6 个工具提交任务。主 Agent 选择需要交给 zerox-cu 的步骤，App 按任务权限，用「设置 → 模型接入」中的服务、模型和凭据执行。主 Agent 收到核验结果后继续原来的工作。主 Agent 自己使用的对话模型不变。

### 先接通 Codex

1. 用[通用版安装包或源码](AGENT_INSTALL.md#zh)安装。打开显示 `1.5.1 (13)` 的那份 App，核对「环境检查」中的驱动和权限，在「设置 → 模型接入」选择模型，启用「允许本机 Agent 提交任务」。
2. 在「设置 → 复制接入配置 → 免确认 → Codex · TOML」复制完整配置，90 秒内合并到本机个人 `~/.codex/config.toml`，保留 `env`，替换原 `zerox_cu` 条目，避免重复。按 [README](../README.md#agents-zh) 安装或更新 [Skill](https://learn.chatgpt.com/docs/build-skills)。如果需要逐次确认，可从「逐次确认」复制片段，或执行下方 [Codex MCP 命令](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)。将 `APP` 改为实际路径。脚本保留已有服务和 Skill，升级时检查原路径并保留本地修改。

```bash
APP="$HOME/Applications/zerox-cu-1.5.1.app"
BIN="$APP/Contents/MacOS/zerox-cu"
SKILL="$HOME/.agents/skills/zerox-cu"
if [ -x "$BIN" ] && [ "$(plutil -extract CFBundleShortVersionString raw -o - "$APP/Contents/Info.plist")" = "1.5.1" ]; then
  if codex mcp list >/dev/null; then
    if ! codex mcp get zerox_cu >/dev/null 2>&1; then
      codex mcp add zerox_cu -- "$BIN" mcp
    fi
    codex mcp get zerox_cu | sed -n '/^[[:space:]]*command:/p; /^[[:space:]]*args:/p'
    if [ ! -e "$SKILL" ] && [ ! -L "$SKILL" ]; then
      mkdir -p "$HOME/.agents/skills" && ditto "$APP/Contents/Resources/skills/zerox-cu" "$SKILL"
    fi
  fi
else
  echo "Check APP path and version (1.5.1)" >&2
fi
```

3. 新开 Codex 会话，必要时重启客户端。先发送「`$zerox-cu` 只检查连接，告诉我版本、模型、权限和 approvalMode，不提交任务」。再试一项只读委派。

> $zerox-cu 请用独立窗口打开 https://example.com/，只读页面主标题。把本轮核对编号 QA-17 放入 context，返回编号、页面上实际看到的主标题和证据。拿到结果后用中文汇总。

编号是示例输入，主标题必须来自页面回读。`approvalMode: automatic` 表示已配对，任务和追问直接执行。`manual` 表示逐次确认。收到 `needs_approval` 时，按 `code` 区分。`review_task` 要在「确认 Agent 任务」中查看内容，选择「允许本次任务」或「拒绝」。`select_tabs` 只需要在 App 选择已有标签页，传入明确网址可免去这一步。独立窗口必须传网址。桌面只读只能查看已打开的窗口。启动应用、点击或输入需要用户授权并设 `readOnly: false`。任务内不会逐步询问，停止不能撤回已发生的操作。

### 配对、升级和撤销

配对码通过本机 MCP 服务启动环境 `ZEROX_CU_PAIRING` 传入。App 只保存摘要，客户端自报名称不授予权限。任何持有配对码的本机进程都可以免确认提交任务，包括能修改数据的任务。只将免确认配置存入私有、本机且不同步的配置文件，限制为本人可读写。不要把它放进项目、聊天、工具参数或日志。若客户端无法传递 `env`，使用逐次确认配置。客户端自己的确认和 macOS 权限仍然有效。

升级前用原连接取回需要的结果。旧版配置只更新命令路径仍会逐次确认。每个客户端单独配对，重载 MCP 服务后在新会话检查 `version` 和 `approvalMode`。重新复制同一客户端的免确认配置会立即替换旧码。在「设置 → 撤销免确认」选择客户端后，旧连接的新任务和尚未执行的排队任务恢复逐次确认。需要结束执行中的任务时单独停止。复制逐次确认配置本身不会撤销旧码。

### 接入其他 Agent

在 App 的「设置 → 复制接入配置」选择确认方式和对应产品，将片段合并到已有配置，保留其他服务。也可以用内置命令生成逐次确认片段。下列命令使用上文的 `APP`，最后一个参数可以换成 `codex`、`trae`、`antigravity`、`grok` 或 `deepseek`。

```bash
"$APP/Contents/Helpers/node" "$APP/Contents/Resources/engine/bin/zerox-cu.mjs" mcp-config trae
```

| 客户端 | 在哪里使用片段 |
| --- | --- |
| [TRAE](https://docs.trae.cn/ide_add-mcp-servers) | 在 MCP 设置的原始 JSON 中合并。使用项目配置时，先在「设置 → MCP」开启项目级 MCP，再将逐次确认配置合并到 `.trae/mcp.json`。给要使用的 Agent 启用该服务。 |
| [Antigravity](https://antigravity.google/docs/mcp/) | 合并到 `~/.gemini/config/mcp_config.json`，也可用 `agy mcp add zerox_cu "$BIN" mcp`。 |
| [Grok Build Agents Window](https://docs.grok.com/build/agents-window/mcp) | 合并到个人 `~/.cursor/mcp.json` 或仅用于逐次确认的项目 `.cursor/mcp.json`。[终端版](https://docs.grok.com/build/features/mcp-servers) 使用 `grok mcp add zerox_cu -- "$BIN" mcp`。 |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md) | 要免确认，保留 `config.env`，将 [YAML 补丁](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/mcp-memory.md#bring-another-mcp-server)合并到 `~/.dsh/profiles/<name>/cordis.patch.yml` 的顶层列表，`<name>` 是当前使用的 profile 名。如果该 profile 已加载 `~/.dsh/cordis.patch.yml` 的同名服务，直接更新原条目。使用自定义 `DSH_HOME` 时替换 `~/.dsh`。保留 `- insert:`，重启该 profile。需要逐次确认时，也可在桌面或 Web 客户端的 MCP 服务管理器里添加本地 stdio 服务，分别填写命令和参数。 |

服务名是 `zerox_cu`，命令和参数分开填。不要把示例里的 `$BIN` 原样写进 JSON，也不要把个人绝对路径提交到共享仓库。迁移或更名后重新生成配置。复制好配置后关闭设置面板，否则任务会保持排队状态。远程容器必须能在这台 Mac 上启动 stdio 进程。App 没有开放网络监听端口。

支持 Skill 的客户端可从设置中的「在访达中显示 Skill」找到 [zerox-cu](../skills/zerox-cu/SKILL.md)。其他客户端在 Agent 规则中加入以下约定。显式调用规则由客户端执行。

> 只在用户明确指定 zerox-cu 执行电脑操作时委派。先调用 zerox_cu_status，使用返回的 requestId 提交任务、最少必要背景、限制与验收条件。把 taskId 保留到任务结束，用 zerox_cu_get_task 取结果。核对 modelUsed、verification 和用户要求。工具不可用时报告原因，不切换其他电脑操作工具，不代替用户点击授权。

### 调用与结果

`zerox_cu_status` 首次调用时可启动指定 App。`checking` 时稍后再查。`needs_input` 时处理锁屏、权限或模型配置。`ready` 返回 `configuredModel` 和 10 分钟内有效的 `requestId`。检查不会发起模型请求。只有 App 管理凭据、服务地址和推理设置。普通 `web`、`desktop`、`doctor` 命令使用 CLI 配置，无法代替这条委派链路。

下方是 `zerox_cu_run` 的示例参数。将占位符替换为上一步的真实 ID。`context` 只传相关事实，最多 12,000 字节。不要传配对码、密码、API Key、Cookie、完整会话或系统提示。输入、必要的界面内容和图像可能发给所选模型服务并产生费用。主 Agent 也可能保留工具调用内容。

```json
{
  "requestId": "<requestId from zerox_cu_status>",
  "mode": "web",
  "browser": "isolated",
  "url": "https://example.com/",
  "readOnly": true,
  "task": "读取页面主标题，并附上 context 中的核对编号。",
  "context": { "reference": "QA-17" },
  "constraints": ["不要点击链接"],
  "successCriteria": ["result 包含 reference 和页面上核实的 heading"]
}
```

桌面任务用 `mode: desktop`，去掉 `url` 和 `browser`。已知目标时传 `target` 对象，包含整数 `pid` 和 `window_id`，强制限制到该窗口。未传时任务可以访问多个桌面应用。文字限制和验收条件用于指导模型，强制限制由只读开关、窗口绑定和执行器共同落实。

| 工具 | 调用和处理 |
| --- | --- |
| `zerox_cu_run` | 返回 `taskId`，与 `requestId` 相同。相同 ID 和参数只提交一次，冲突会被拒绝。任务串行执行，最多 8 项等待，排队或等待确认合计超过 10 分钟会取消。 |
| `zerox_cu_get_task` | 用 `taskId` 查询。`waitSeconds` 可设 0–20，建议 15。对 `queued`、`needs_approval`、`running`、`stopping` 继续查询。断线先查原 ID。 |
| `zerox_cu_get_artifact` | 用 `taskId` 和 `artifactId` 读取本次返回的 `result.json` 或 `verification.json`。仅返回内存 JSON，不能读本机任意路径。 |
| `zerox_cu_continue` | 仅在 `canContinue` 为真时，用原 `taskId`、新 `requestId` 和新 `task` 继续。保留会话、目标、权限和模型。按顶层键补充或更新背景，累加限制，重新提供本轮验收条件。 |
| `zerox_cu_cancel` | 传 `taskId` 请求停止并查询终态。取消一次 MCP 调用只停止等待，不会停止已提交的任务。也可在 App 中停止。若结果为 `uncertain`，先核对界面，禁止重复写入。 |

每次返回都包含结构化数据和等价的 JSON 文本。如果有 `warnings`，按提示核对驱动清理状态，无需重新提交已完成的操作。`modelUsed` 来自实际发出的模型请求校验，`thinking` 表示 App 选择的推理档位，服务端可能自行映射。无法借此证明第三方服务内部的实际模型版本。只有 `completed` 且 `verification.verified` 为真才按已完成处理。检查 `result` 和 `verification.evidence` 是否满足验收条件。界面回读能证明执行器读到了有效界面，摘要和业务判断仍由模型生成。`partial` 需说明缺口，`needs_input` 需补信息，`failed` 和 `cancelled` 不代表已回滚。

结果只在本次 App 运行期间保留，取回时需要相同的客户端名、原配对信息和随机任务 ID。换码后，新连接不能读取旧任务。不要分享任务 ID。最多保留最近 20 条终态记录，清空记录、移除对应任务、退出或超出历史上限都会使结果失效。需要长期保存的结果由主 Agent 在获准的工作区保存。若原任务已不可查询，先人工核对现状。停用时在设置关闭「允许本机 Agent 提交任务」，需要移除 Codex 服务时运行 `codex mcp remove zerox_cu`。

<a name="web-zh"></a>

### 网页等待、改址和中断

系统浏览器暂时只有空白页或读不到内容时，zerox-cu 会在原窗口等候并重读，一次等待约 20 秒。新建的任务窗口里，如果选项切换后地址发生变化，应用会核对窗口、标签、来源和页面内容。能确认仍是同一任务页面时，重新获取控件和截图再继续。用户选定的已有标签页仍按原目标核对。不要在执行时切换或操作目标页。

| 返回的 `code` | 主 Agent 应该怎么处理 |
| --- | --- |
| `page_load_timeout` | 标签仍为空白，检查网址、网络和加载进度。 |
| `browser_error_page` | 浏览器显示错误页，检查地址、连接或证书。 |
| `page_unavailable` | 没有读到可用网页区域，检查窗口是否可见、是否已加载。 |
| `page_empty` | 只有标题和地址，未读到正文、控件或有效截图。检查页面和录屏权限。 |
| `page_changed` | 无法核实原目标。检查窗口、标签和地址，重新指定正确页面。 |

收到上述代码时，将 `message` 转达用户。没有待核实操作时为 `needs_input`。若刚发出操作且无法核实，状态为 `uncertain`，先检查原页面，禁止重放写入。只在 `canContinue` 为真时追问。

<a name="en"></a>

## English

Run the agent client and zerox-cu on the same Mac. The calling agent keeps its own conversation model. When explicitly requested, it submits a task to zerox-cu over local stdio MCP. The app checks the connection’s approval mode, executes with its own selected provider, model and credentials, and returns a structured result. The app has no network listener.

### Connect Codex first

[Install v1.5.1 (build 13)](AGENT_INSTALL.md#en), enable “允许本机 Agent 提交任务” in Settings and follow [the README steps](../README.md#agents-en) for automatic approval or the [commands above](#zh) for a new manual connection. Set `APP` to that exact bundle, check CuaDriver permissions in Environment Check and select a model in Settings. Check for an existing entry with `codex mcp get zerox_cu >/dev/null 2>&1` before adding one. Preserve other settings and any changes to existing skills. See [Codex MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) and [skills](https://learn.chatgpt.com/docs/build-skills).

Open a fresh conversation or restart the client. Try “$zerox-cu check the connection and report the app version, model, permissions and approvalMode without submitting a task.” Then try “$zerox-cu open https://example.com/ in an isolated window, read the main heading, and return it with evidence and my reference QA-17 from context.” QA-17 is sample input. The heading must come from the page. `approvalMode: automatic` lets paired tasks and follow-ups run directly. `manual` requires review each time. On `needs_approval`, check the `code`. For `review_task`, review the request in the app and allow or reject it. For `select_tabs`, pick the existing tabs. Supply a URL to skip tab selection.

### Pair, upgrade and revoke

Copy 免确认 → Codex · TOML under Settings → 复制接入配置. Within 90 seconds, merge the full snippet into your local `~/.codex/config.toml` and update the existing `zerox_cu` entry in place. Install or update the skill as described in the README.

The local MCP process receives `ZEROX_CU_PAIRING` through `env`. The app stores its digest. A self-reported client name grants no privileges. Any local process holding the code can submit tasks without review, including tasks that can change data. Keep automatic settings in a private, local, unsynced file accessible only to your user. Keep them out of project files, chat, tool arguments and logs. If the client cannot pass `env`, use manual approval. Host approvals and macOS permissions still apply.

Retrieve outstanding results over the original connection before upgrading. Updating an old path alone retains manual approval. Pair each client separately, reload MCP and check `version` and `approvalMode` in a new chat. Copying a new automatic snippet for the same client immediately replaces the old code. In Settings → 撤销免确认, select the client to restore review of new and queued tasks from the old connection. Stop any running task separately. Copying manual settings alone does not revoke a code.

### Connect other clients

Go to Settings → Copy connection settings (设置 → 复制接入配置). Select a mode and client, then merge the snippet into existing settings. Close the settings panel so queued tasks can start. To generate a manual configuration, use `"$APP/Contents/Helpers/node" "$APP/Contents/Resources/engine/bin/zerox-cu.mjs" mcp-config trae`. Replace the last argument with `codex`, `trae`, `antigravity`, `grok` or `deepseek`.

| Client | Configuration |
| --- | --- |
| [TRAE](https://docs.trae.cn/ide_add-mcp-servers) | Use raw JSON in MCP settings for your own account. For a project, enable project MCP in Settings → MCP first and merge only a manual snippet into `.trae/mcp.json`. Enable the server for the chosen agent. |
| [Antigravity](https://antigravity.google/docs/mcp/) | Merge into `~/.gemini/config/mcp_config.json` or run `agy mcp add zerox_cu "$BIN" mcp`. |
| [Grok Build Agents Window](https://docs.grok.com/build/agents-window/mcp) | Use personal `~/.cursor/mcp.json` or project `.cursor/mcp.json` (manual approval only). In the [terminal UI](https://docs.grok.com/build/features/mcp-servers) use `grok mcp add zerox_cu -- "$BIN" mcp`. |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md) | For automatic approval, preserve `config.env` and merge the [YAML patch](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/mcp-memory.md#bring-another-mcp-server) into the top-level list in `~/.dsh/profiles/<name>/cordis.patch.yml` for the active profile. If it already loads this server from `~/.dsh/cordis.patch.yml`, edit that entry in place. Use `DSH_HOME` if set. Keep `- insert:` and restart that profile. For manual approval, you can also add a local stdio server with separate command and argument fields in the desktop or web MCP manager. |

Use the server name `zerox_cu`, the absolute executable path in `BIN`, and one argument, `mcp`. Regenerate the snippet when moving the app. Keep local paths out of shared repositories. Clients must be able to launch a process on the Mac. Find the [skill](../skills/zerox-cu/SKILL.md) through Settings → Show Skill in Finder. For clients without skills, add the following rule.

> Delegate computer tasks only when the user explicitly requests zerox-cu. Call zerox_cu_status first. Submit the goal, minimal context, limits and acceptance criteria using its requestId. Keep the taskId and poll zerox_cu_get_task. Check modelUsed, verification and the user’s criteria. Report unavailable tools. Never switch to other control methods or approve on the user’s behalf.

### Task lifecycle

1. `zerox_cu_status` can start the selected app. Wait through `checking`, resolve lock, permission or configuration issues on `needs_input`, and obtain `configuredModel` and a ten-minute `requestId` on `ready`. It makes no model request. The standalone web, desktop and doctor CLI commands have separate model settings.
2. See the JSON example above for `zerox_cu_run`. Replace the placeholder with that ID. Include only relevant facts in `context` (12,000 bytes maximum). Omit pairing codes, passwords, tokens, cookies, full transcripts and system prompts. Task data, relevant UI content and images may be sent to the selected provider and incur charges. The calling client may also log tool inputs and results.
3. Web tasks accept an explicit HTTP(S) URL or let you pick existing tabs in the app. An isolated window requires a URL. Desktop tasks omit `browser` and `url`. Pass an optional `target` containing integer `pid` and `window_id` to restrict access to one existing window. Without it, multiple apps may be accessible. Read-only is the default. Launching a desktop app, typing or clicking requires explicit authorization and `readOnly: false`. Text constraints guide the model. The executor enforces read-only and window restrictions. Actions within a task run without individual prompts.
4. The returned `taskId` equals `requestId`. Identical resubmissions with the same ID are deduplicated. Conflicting parameters are rejected. Jobs are serialized with up to eight awaiting execution. Waiting jobs expire after ten minutes. Use `zerox_cu_get_task` with the original ID after disconnection. Poll `queued`, `needs_approval`, `running` or `stopping` with `waitSeconds` between 0 and 20, typically 15.
5. Responses include structured data and equivalent JSON text. Inspect any `warnings` about driver cleanup without replaying completed actions. `modelUsed` reflects the checked outbound request. The provider may map the model or reasoning setting internally. For success require `completed`, `verification.verified`, and evidence that satisfies the user’s criteria. UI readback confirms an observation, while the model interprets the outcome. Report gaps for `partial`, obtain missing input for `needs_input`, and inspect the UI before retrying any `uncertain` write. Cancelling an MCP call only ends the wait. To stop a submitted job, use `zerox_cu_cancel` or stop the task in the app and recheck status. Cancellation or failure cannot undo earlier actions.
6. Retrieve `result.json` or `verification.json` in memory with `zerox_cu_get_artifact` using `taskId` and `artifactId`. File paths are rejected. If `canContinue`, use `zerox_cu_continue` with the prior `taskId`, a fresh `requestId`, a new task and new acceptance criteria. The session, target, permissions and model stay fixed. Context merges by top-level keys and constraints accumulate.
7. Keep task IDs private. Results are scoped by the original client name, pairing information and random ID for this app session, with up to 20 recent terminal records. A new pairing code cannot retrieve old tasks. Removing records, clearing history, eviction or quitting expires them. Save needed data in an authorized workspace. Disable access in Settings or remove the Codex registration with `codex mcp remove zerox_cu`.

<a name="web-en"></a>

### Loading, URL changes and interruptions

When the system browser is blank or content is temporarily unavailable, zerox-cu waits and reads the original window again for about 20 seconds per attempt. If selecting an option changes the URL in a new task window, the app checks the window, tab, origin and page content. When it can verify continuity, it refreshes controls and screenshots before proceeding. Previously open tabs you selected remain bound to their targets. Avoid switching or interacting with the target during execution.

| Returned `code` | What the agent should check |
| --- | --- |
| `page_load_timeout` | The tab is still blank. Check the URL, connection and loading progress. |
| `browser_error_page` | The browser shows an error page. Check the address, network or certificate. |
| `page_unavailable` | No usable web area was found. Check window visibility and loading. |
| `page_empty` | Only a title and address were available. Check page content and screen recording permission. |
| `page_changed` | The target could no longer be verified. Check the window, tab and URL and specify the right page again. |

Relay the returned `message`. Expect `needs_input` when there are no pending actions. An action awaiting verification produces `uncertain`. Check the original page before proceeding and never replay an unverified write. Follow up only if `canContinue` is true.

<a name="tests"></a>

## 验收命令 / Tests

下载版用户可直接使用 [README 只读示例](../README.md#agents-zh)。以下测试需要 macOS、Xcode Command Line Tools、Node.js 22.19+、npm 和 Codex CLI。在干净的源码副本中先执行 `npm ci --ignore-scripts`，将 `APP` 设为应用的绝对路径。前两项为本地回归，后两项检查工具、真实 Codex 客户端和 App 状态，不操作目标应用。锁屏时应返回 `needs_input` 和 `screen_locked`。

For a download, use the [README read-only example](../README.md#agents-en). The tests below require macOS, Xcode Command Line Tools, Node.js 22.19+, npm and the Codex CLI. Run `npm ci --ignore-scripts` in a clean checkout and set `APP` to the app’s absolute path. The first pair runs local tests. The second pair checks tool discovery and Codex app-server connectivity without UI input. A locked session should report `needs_input` and `screen_locked`.

```bash
npm test
npm run test:macos
node macos/tests/mcp.mjs "$APP" --status
node macos/tests/codex.mjs "$APP"
```

已完成 Codex 注册和 Skill 安装后，再运行 `node macos/tests/codex.mjs "$APP" --registered`，用实际配置和新会话核对安装。默认测试仅在临时目录配置服务。 验证免确认时追加 `--automatic`，要求 `approvalMode: automatic`。下方 Chrome 测试需要 `/Applications/Google Chrome.app` 和已获辅助功能权限的 CuaDriver，使用独立临时配置和本机测试页，验证慢加载与多次改址期间只打开和点击一次，不调用模型。

After registering the server and installing the skill, use `node macos/tests/codex.mjs "$APP" --registered` to check discovery in a fresh session with your actual configuration. The default test registers a temporary server. Add `--automatic` to require `approvalMode: automatic`. The Chrome test below needs `/Applications/Google Chrome.app` and CuaDriver with Accessibility permission. It uses a temporary profile and loopback page to check one open and one click across a slow load and multiple URL changes. It makes no model calls.

客户端检查用通用 MCP 客户端启动 TRAE、Antigravity 和 Grok Build 的 JSON 配置，并读取状态。加上 `--agy` 时还会用本机 Antigravity CLI 读取临时配置，`--dsh` 使用 npm 全局安装的 `@deepseek-ai/dsh` 插件验证结果。这些检查不代表五款产品均已完成界面实测。`driver-session.mjs` 另测私有进程退出时是否会错误启动新实例。

下方三项模型验收会调用真实模型并产生费用，请按需选择一项。`--virtual` 只用内存模拟窗口。第二项使用受限测试包和真实 Cua Driver。最后一项使用已注册的 Codex、已安装的 Skill 和正式 App，未配对时需用户确认，已配对时可在 `--live` 后加 `--automatic` 断言全程没有任务确认。后两项要求 Mac 已解锁。每次只核对生成的测试编号、单次按钮操作和点击后才出现的随机回执。

The client check uses a generic MCP client with the TRAE, Antigravity and Grok Build snippets. The optional flags also exercise Antigravity CLI with a temporary profile and the globally installed npm DSH plugin. Each host’s interactive behavior needs its own test. The driver session test verifies there is no automatic replacement after private driver shutdown.

The last three commands are alternative billable model tests. Choose one. The virtual test uses in-memory controls only. The next uses a restricted test host and real Cua Driver. The last checks the installed skill and uses the registered Codex server and shipping app. Unpaired connections require approval. For a paired connection, append `--automatic` to `--live` to check that no review is requested. Both live window tests require an unlocked Mac. The tests compare a generated context marker, one button activation and a random receipt created only after activation.

```bash
node macos/tests/clients.mjs "$APP" --agy --dsh --status
node macos/tests/driver-session.mjs
node macos/tests/chrome-window.mjs "$APP/Contents/Resources/engine"

bash macos/tests/codex-fixture.sh "$APP" --virtual
bash macos/tests/codex-fixture.sh "$APP"
node macos/tests/codex.mjs "$APP" --registered --live
```
