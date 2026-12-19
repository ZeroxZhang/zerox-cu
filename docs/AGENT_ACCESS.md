# zerox-cu v1.5.0 Agent 接入 / Connect agents

[中文](#zh) · [English](#en) · [验收命令 / Tests](#tests) · [README](../README.md)

<a name="zh"></a>

## 中文

在同一台 Mac 上，让 Codex、TRAE、Antigravity、Grok Build 或 DeepSeek Harness 通过本地 stdio MCP 封装的 6 个工具提交任务。主 Agent 选择需要交给 zerox-cu 的步骤，App 按你确认的范围，用「设置 → 模型接入」中的服务、模型和凭据执行。主 Agent 收到核验结果后继续原来的工作。主 Agent 自己使用的对话模型不变。

### 先接通 Codex

1. 用[通用版安装包或源码](AGENT_INSTALL.md#zh)安装。打开显示 `1.5.0 (12)` 的那份 App，核对「环境检查」中的驱动和权限，在「设置 → 模型接入」选择模型，启用「允许本机 Agent 提交任务」。
2. 按 [README 的 Codex 接入步骤](../README.md#agents-zh)合并 TOML 或执行下面的 [Codex MCP 命令](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)。将 `APP` 改为实际安装路径。脚本保留已有服务和 [Skill](https://learn.chatgpt.com/docs/build-skills)，请对照输出检查旧路径，更新时保留本地改动。

```bash
APP="$HOME/Applications/zerox-cu-1.5.0.app"
BIN="$APP/Contents/MacOS/zerox-cu"
SKILL="$HOME/.agents/skills/zerox-cu"
if [ -x "$BIN" ] && [ "$(plutil -extract CFBundleShortVersionString raw -o - "$APP/Contents/Info.plist")" = "1.5.0" ]; then
  if codex mcp list >/dev/null; then
    if ! codex mcp get zerox_cu >/dev/null 2>&1; then
      codex mcp add zerox_cu -- "$BIN" mcp
    fi
    codex mcp get zerox_cu
    if [ ! -e "$SKILL" ] && [ ! -L "$SKILL" ]; then
      mkdir -p "$HOME/.agents/skills" && ditto "$APP/Contents/Resources/skills/zerox-cu" "$SKILL"
    fi
  fi
else
  echo "Check APP path and version (1.5.0)" >&2
fi
```

3. 新开 Codex 会话，必要时重启客户端。先发送「`$zerox-cu` 只检查连接，告诉我版本、模型和权限，不提交任务」。再试一项只读委派。

> $zerox-cu 请用独立窗口打开 https://example.com/，只读页面主标题。把本轮核对编号 QA-17 放入 context，返回编号、页面上实际看到的主标题和证据。拿到结果后用中文汇总。

编号是示例输入，主标题必须来自页面回读。在「确认 Agent 任务」核对目标、权限、上下文和模型，选择「允许本次任务」或「拒绝」。每次追问也要确认。网页省略网址时由你在 App 选择浏览器标签页。桌面只读只能查看已打开的窗口。需要点击、启动应用或输入时须明确授权，设为 `readOnly: false`。App 不会为每次点击再询问。停止无法撤回已发生的操作。

### 接入其他 Agent

在 App 的「设置 → 复制接入配置」选择对应产品，将片段合并到已有配置，保留其他服务。也可以用内置命令生成同一片段。下列命令使用上文的 `APP`，最后一个参数可以换成 `codex`、`trae`、`antigravity`、`grok` 或 `deepseek`。

```bash
"$APP/Contents/Helpers/node" "$APP/Contents/Resources/engine/bin/zerox-cu.mjs" mcp-config trae
```

| 客户端 | 在哪里使用片段 |
| --- | --- |
| [TRAE](https://docs.trae.cn/ide_add-mcp-servers) | 在 MCP 设置的原始 JSON 中合并，或先在「设置 → MCP」开启项目级 MCP 再使用 `.trae/mcp.json`，给要使用的 Agent 启用该服务。 |
| [Antigravity](https://antigravity.google/docs/mcp/) | 合并到 `~/.gemini/config/mcp_config.json`，也可用 `agy mcp add zerox_cu "$BIN" mcp`。 |
| [Grok Build Agents Window](https://docs.grok.com/build/agents-window/mcp) | 合并到个人 `~/.cursor/mcp.json` 或项目 `.cursor/mcp.json`。[终端版](https://docs.grok.com/build/features/mcp-servers) 使用 `grok mcp add zerox_cu -- "$BIN" mcp`。 |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md) | 桌面或 Web 客户端在 MCP 服务管理器添加本地 stdio 服务，分别填命令和参数。CLI 将复制的 [YAML 补丁](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/mcp-memory.md#bring-another-mcp-server)合并到 `~/.dsh/profiles/<name>/cordis.patch.yml` 的顶层列表。`<name>` 是实际使用的 profile 名。设置过 `DSH_HOME` 时用它替换 `~/.dsh`。保留 `- insert:`，同名条目只保留一份。重启该 profile。 |

服务名是 `zerox_cu`，命令和参数分开填。不要把示例里的 `$BIN` 原样写进 JSON，也不要把个人绝对路径提交到共享仓库。迁移或更名后重新生成配置。复制好配置后关闭设置面板，否则任务会保持排队状态。远程容器必须能在这台 Mac 上启动 stdio 进程。App 没有开放网络监听端口。

支持 Skill 的客户端可从设置中的「在访达中显示 Skill」找到 [zerox-cu](../skills/zerox-cu/SKILL.md)。其他客户端在 Agent 规则中加入以下约定。显式调用规则由客户端执行，App 端独立要求本机用户确认，客户端自报名称只作提示。

> 只在用户明确指定 zerox-cu 执行电脑操作时委派。先调用 zerox_cu_status，使用返回的 requestId 提交任务、最少必要背景、限制与验收条件。把 taskId 保留到任务结束，用 zerox_cu_get_task 取结果。核对 modelUsed、verification 和用户要求。工具不可用时报告原因，不切换其他电脑操作工具，不代替用户点击授权。

### 调用与结果

`zerox_cu_status` 首次调用时可启动指定 App。`checking` 时稍后再查。`needs_input` 时处理锁屏、权限或模型配置。`ready` 返回 `configuredModel` 和 10 分钟内有效的 `requestId`。检查不会发起模型请求。只有 App 管理凭据、服务地址和推理设置。普通 `web`、`desktop`、`doctor` 命令使用 CLI 配置，无法代替这条委派链路。

下方是 `zerox_cu_run` 的示例参数。将占位符替换为上一步的真实 ID。`context` 只传相关事实，最多 12,000 字节。不要传密码、API Key、Cookie、完整会话或系统提示。输入、必要的界面内容和图像可能发给所选模型服务并产生费用。主 Agent 也可能保留工具调用内容。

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

结果只在本次 App 运行期间保留，可通过客户端名和随机任务 ID 取回。不要分享任务 ID。最多保留最近 20 条终态记录，清空记录、移除对应任务、退出或超出历史上限都会使结果失效。需要长期保存的结果由主 Agent 在获准的工作区保存。若原任务已不可查询，先人工核对现状。停用时在设置关闭「允许本机 Agent 提交任务」，需要移除 Codex 服务时运行 `codex mcp remove zerox_cu`。

<a name="en"></a>

## English

Run the agent client and zerox-cu on the same Mac. The calling agent keeps its own conversation model. When explicitly requested, it submits a task to zerox-cu over local stdio MCP. The app displays the task for review, executes with its own selected provider, model and credentials, and returns a structured result. The app has no network listener.

### Connect Codex first

[Install v1.5.0 (build 12)](AGENT_INSTALL.md#en), enable “允许本机 Agent 提交任务” in Settings and follow [the README steps](../README.md#agents-en) or the [commands above](#zh). Set `APP` to that exact bundle, check CuaDriver permissions in Environment Check and select a model in Settings. Check for an existing entry with `codex mcp get zerox_cu` before adding one. Preserve other settings and any changes to existing skills. See [Codex MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) and [skills](https://learn.chatgpt.com/docs/build-skills).

Open a fresh conversation or restart the client. Try “$zerox-cu check the connection and report the app version, model and permissions without submitting a task.” Then try “$zerox-cu open https://example.com/ in an isolated window, read the main heading, and return it with evidence and my reference QA-17 from context.” QA-17 is sample input. The heading must come from the page. Review the request inside the app before allowing or rejecting it.

### Connect other clients

Go to Settings → Copy connection settings (设置 → 复制接入配置). Merge the selected snippet into existing settings. Close the settings panel so queued tasks can reach the review screen. The equivalent bundled command is `"$APP/Contents/Helpers/node" "$APP/Contents/Resources/engine/bin/zerox-cu.mjs" mcp-config trae`. Replace the last argument with `codex`, `trae`, `antigravity`, `grok` or `deepseek`.

| Client | Configuration |
| --- | --- |
| [TRAE](https://docs.trae.cn/ide_add-mcp-servers) | Use raw JSON in MCP settings or enable project MCP before using `.trae/mcp.json`. Enable the server for the chosen agent. |
| [Antigravity](https://antigravity.google/docs/mcp/) | Merge into `~/.gemini/config/mcp_config.json` or run `agy mcp add zerox_cu "$BIN" mcp`. |
| [Grok Build Agents Window](https://docs.grok.com/build/agents-window/mcp) | Use personal `~/.cursor/mcp.json` or project `.cursor/mcp.json`. In the [terminal UI](https://docs.grok.com/build/features/mcp-servers) use `grok mcp add zerox_cu -- "$BIN" mcp`. |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md) | In the desktop or web MCP manager, add a local stdio server with separate command and argument fields. For CLI use, merge the [YAML patch](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/mcp-memory.md#bring-another-mcp-server) into the top-level list in `~/.dsh/profiles/<name>/cordis.patch.yml` for your chosen profile. Replace `~/.dsh` with `DSH_HOME` if set. Keep `- insert:`, avoid duplicate entries and restart that profile. |

Use the server name `zerox_cu`, the absolute executable path in `BIN`, and one argument, `mcp`. Regenerate the snippet when moving the app. Keep local paths out of shared repositories. Clients must be able to launch a process on the Mac. Find the [skill](../skills/zerox-cu/SKILL.md) through Settings → Show Skill in Finder. For clients without skills, add the following rule.

> Delegate computer tasks only when the user explicitly requests zerox-cu. Call zerox_cu_status first. Submit the goal, minimal context, limits and acceptance criteria using its requestId. Keep the taskId and poll zerox_cu_get_task. Check modelUsed, verification and the user’s criteria. Report unavailable tools. Never switch to other control methods or approve on the user’s behalf.

### Task lifecycle

1. `zerox_cu_status` can start the selected app. Wait through `checking`, resolve lock, permission or configuration issues on `needs_input`, and obtain `configuredModel` and a ten-minute `requestId` on `ready`. It makes no model request. The standalone web, desktop and doctor CLI commands have separate model settings.
2. See the JSON example above for `zerox_cu_run`. Replace the placeholder with that ID. Include only relevant facts in `context` (12,000 bytes maximum). Omit passwords, tokens, cookies, full transcripts and system prompts. Task data, relevant UI content and images may be sent to the selected provider and incur charges. The calling client may also log tool inputs and results.
3. Web tasks accept an explicit HTTP(S) URL or let you pick existing tabs in the app. An isolated window requires a URL. Desktop tasks omit `browser` and `url`. Pass an optional `target` containing integer `pid` and `window_id` to restrict access to one existing window. Without it, multiple apps may be accessible. Read-only is the default. Launching a desktop app, typing or clicking requires explicit authorization and `readOnly: false`. Text constraints guide the model. The executor enforces read-only and window restrictions. Each task and continuation requires separate user review. The client name is self-reported. Actions inside an approved task do not prompt individually.
4. The returned `taskId` equals `requestId`. Identical resubmissions with the same ID are deduplicated. Conflicting parameters are rejected. Jobs are serialized with up to eight awaiting execution. Waiting jobs expire after ten minutes. Use `zerox_cu_get_task` with the original ID after disconnection. Poll `queued`, `needs_approval`, `running` or `stopping` with `waitSeconds` between 0 and 20, typically 15.
5. Responses include structured data and equivalent JSON text. Inspect any `warnings` about driver cleanup without replaying completed actions. `modelUsed` reflects the checked outbound request. The provider may map the model or reasoning setting internally. For success require `completed`, `verification.verified`, and evidence that satisfies the user’s criteria. UI readback confirms an observation, while the model interprets the outcome. Report gaps for `partial`, obtain missing input for `needs_input`, and inspect the UI before retrying any `uncertain` write. Cancelling an MCP call only ends the wait. To stop a submitted job, use `zerox_cu_cancel` or stop the task in the app and recheck status. Cancellation or failure cannot undo earlier actions.
6. Retrieve `result.json` or `verification.json` in memory with `zerox_cu_get_artifact` using `taskId` and `artifactId`. File paths are rejected. If `canContinue`, use `zerox_cu_continue` with the prior `taskId`, a fresh `requestId`, a new task and new acceptance criteria. The session, target, permissions and model stay fixed. Context merges by top-level keys and constraints accumulate.
7. Keep task IDs private. Results are scoped by the supplied client name and random ID for this app session, with up to 20 recent terminal records. Removing records, clearing history, eviction or quitting expires them. Save needed data in an authorized workspace. Disable access in Settings or remove the Codex registration with `codex mcp remove zerox_cu`.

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

已完成 Codex 注册和 Skill 安装后，再运行 `node macos/tests/codex.mjs "$APP" --registered`，用实际配置和新会话核对安装。默认测试仅在临时目录配置服务。

After registering the server and installing the skill, use `node macos/tests/codex.mjs "$APP" --registered` to check discovery in a fresh session with your actual configuration. The default test registers a temporary server.

客户端检查用通用 MCP 客户端启动 TRAE、Antigravity 和 Grok Build 的 JSON 配置，并读取状态。加上 `--agy` 时还会用本机 Antigravity CLI 读取临时配置，`--dsh` 使用 npm 全局安装的 `@deepseek-ai/dsh` 插件验证结果。这些检查不代表五款产品均已完成界面实测。`driver-session.mjs` 另测私有进程退出时是否会错误启动新实例。

下方三项模型验收会调用真实模型并产生费用，请按需选择一项。`--virtual` 只用内存模拟窗口。第二项使用受限测试包和真实 Cua Driver。最后一项使用已注册的 Codex、已安装的 Skill 和正式 App，需要用户在 App 确认。后两项要求 Mac 已解锁。每次只核对生成的测试编号、单次按钮操作和点击后才出现的随机回执。

The client check uses a generic MCP client with the TRAE, Antigravity and Grok Build snippets. The optional flags also exercise Antigravity CLI with a temporary profile and the globally installed npm DSH plugin. Each host’s interactive behavior needs its own test. The driver session test verifies there is no automatic replacement after private driver shutdown.

The last three commands are alternative billable model tests. Choose one. The virtual test uses in-memory controls only. The next uses a restricted test host and real Cua Driver. The last checks the installed skill and uses the registered Codex server and shipping app. It requires your approval. Both live window tests require an unlocked Mac. The tests compare a generated context marker, one button activation and a random receipt created only after activation.

```bash
node macos/tests/clients.mjs "$APP" --agy --dsh --status
node macos/tests/driver-session.mjs

bash macos/tests/codex-fixture.sh "$APP" --virtual
bash macos/tests/codex-fixture.sh "$APP"
node macos/tests/codex.mjs "$APP" --registered --live
```
