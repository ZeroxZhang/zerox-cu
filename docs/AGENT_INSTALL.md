# 让 Agent 安装 zerox-cu / Agent installation guide

[中文](#zh) · [English](#en) · [安装命令 / Install commands](#release) · [源码 / Source](#source) · [README](../README.md)

<a name="zh"></a>

## 中文

安装完成后，如果要让 Agent 执行电脑操作，按 [README 接入步骤](../README.md#agents-zh)配置客户端并验证。仅安装 App 不会注册任何 MCP 服务。可以并排安装多个版本。运行中的旧版可能保留之前的免确认权限。启动新版或更改配对前，先通过原连接取回未保存的结果，等旧任务结束，请用户停用旧路径的 MCP 服务并退出其他副本。安装新版后，更新已有 `zerox_cu` 的命令路径和 Skill。已配对的连接保留本机私有 `env`。首次为可信客户端启用免确认时，才需要在 App 里分别复制「免确认」配置。只把配置粘贴到本机个人设置，不要把配对码发给 Agent。在新会话用 `zerox_cu_status` 核对 `version: 1.5.3`。免确认连接应显示 `approvalMode: automatic`，逐次确认连接应显示 `manual`。

使用 [v1.5.3 通用版](https://github.com/ZeroxZhang/zerox-cu/releases/tag/v1.5.3)，支持 macOS 14 及以上的 Apple 芯片和 Intel Mac。应用内置 Node.js、Pi、Vision 辅助程序和命令行，下载版无需 Homebrew、Git、Xcode 或另装 Node.js。

完成标准是应用可以打开，驱动能启动，辅助功能已授权，所选模型已配置。屏幕录制未开启时要明确报告「仅辅助功能树可用」。本机检查通过只能说明配置已找到。用户同意测试 API 后，再确认图片输入和工具调用。不要把待授权、缺密钥或没有实际运行的测试写成通过。

1. 执行下方「安装下载版」。如果发现已有同名应用，先核对版本。不要删除、替换或停止用户正在使用的应用。本指南默认安装到 `~/Applications/zerox-cu-1.5.3.app`，可与旧版并排安装。
2. 执行「安装驱动并打开」。如果 macOS 阻止打开，先向用户说明此版本为本地签名，未经过 Apple 公证。用户确认来源且校验通过后，可按 [Apple 指南](https://support.apple.com/zh-cn/guide/mac-help/mh40616/mac)在「系统设置 → 隐私与安全性」中为此应用选择「仍要打开」。遇到签名或摘要不符、系统报告恶意软件时停止。不要移除隔离属性、关闭 Gatekeeper 或修改隐私数据库。
3. 让用户在「环境检查」中为 **CuaDriver** 开启「辅助功能」。看图、坐标点击和 iPhone 镜像还需要「屏幕与系统音频录制」。可点「请求权限」或各行的「前往系统设置」。列表里找不到驱动时，用「在访达中显示」定位应用，再用系统设置的「+」添加。由用户确认系统授权，返回后检查状态，必要时重开应用。
4. 在「设置 → 模型接入」选择 DeepSeek、OpenAI、OpenRouter 或自定义 OpenAI 兼容接口。DeepSeek 直连使用 `deepseek-flash`。使用 OpenRouter 时，保留预填的 `deepseek/deepseek-v4.1-flash`，或按用户选择更换完整模型 ID。点「获取 API Key」可打开 [OpenRouter 密钥页](https://openrouter.ai/settings/keys)。由用户在安全输入框中填写对应服务的密钥，按需勾选 macOS 钥匙串。不要索要聊天明文、打印环境变量、读取凭据文件原文、把密钥放进命令或在不同服务之间复用凭据。
5. 执行「验收」。最终回复说明安装路径、版本、驱动版本、两项权限、选用的模型和实际完成的测试。如果有待用户处理的步骤，写明具体按钮。不要自动执行个人应用或网页任务。

<a name="en"></a>

## English

To delegate computer operations after installation, follow [Connect your agent](../README.md#agents-en) to configure and check the client. Installing the app alone does not register an MCP server. Versions can be installed side by side. An older running copy may retain automatic approval. Before starting the new app or changing pairings, retrieve outstanding results over the original connection, wait for old tasks to finish and ask the user to disable the old MCP server and quit other copies. After installation, update the existing `zerox_cu` command path and skill. Keep the private local `env` for paired clients. Copy a separate 免确认 snippet for each trusted client when enabling automatic approval for the first time. Paste only into local personal settings. Keep pairing codes out of chat. Check `version: 1.5.3` with `zerox_cu_status` in a new session. Expect `approvalMode: automatic` for a paired client and `manual` for a client that requires review.

Use the [v1.5.3 universal release](https://github.com/ZeroxZhang/zerox-cu/releases/tag/v1.5.3) on Apple silicon or Intel Macs running macOS 14 or later. The app includes Node.js, Pi, the Vision helper and the CLI. The download requires no Homebrew, Git, Xcode or separate Node.js installation.

Verify that the app opens, the driver starts, Accessibility is enabled and a model is configured. Report AX-only mode if Screen Recording is off. A local check confirms that a configuration was found. Verify image input and tool calling separately with the user's consent for API usage. Identify pending permissions, missing credentials and tests you did not run.

1. Run “Install the release” below. If an app already exists, check its version. Preserve existing apps and running sessions. This guide installs to `~/Applications/zerox-cu-1.5.3.app` alongside older versions.
2. Run “Install the driver and open the app”. This build is ad hoc signed and has no Apple notarization. If macOS blocks it, explain that to the user. After verifying the source and checksum, the user can follow [Apple’s instructions](https://support.apple.com/en-us/102445) to select Open Anyway for this app in System Settings → Privacy & Security. Stop on a checksum or signature mismatch or a malware warning. Leave quarantine, Gatekeeper and the privacy database intact.
3. In Environment Check (环境检查), have the user enable Accessibility (辅助功能) for **CuaDriver**. Screenshots, pixel clicks and iPhone Mirroring also need Screen & System Audio Recording (屏幕与系统音频录制). Use Request Permissions (请求权限) or the System Settings links. If the driver is missing from the list, reveal it in Finder (在访达中显示) and add it with “+”. The user approves each system prompt. Recheck when returning and reopen the app if necessary.
4. In Settings → Model Setup (设置 → 模型接入), choose DeepSeek, OpenAI, OpenRouter or a custom OpenAI-compatible endpoint. Direct DeepSeek uses `deepseek-flash`. For OpenRouter, keep the default `deepseek/deepseek-v4.1-flash` or enter the full model ID the user chose. Get API Key (获取 API Key) opens the [OpenRouter key page](https://openrouter.ai/settings/keys). Have the user enter the matching key in the secure field. Keychain storage is optional. Keep keys out of chat, logs and command arguments. Do not print environment variables or credential files, or reuse credentials across services.
5. Run “Verify”. Report the installation path, app and driver versions, both permissions, selected model, tests performed and any buttons the user still needs to click. Do not run a personal app or browser task as an installation check.

<a name="release"></a>

## 安装 v1.5.3 下载版 / Install the v1.5.3 release

在当前用户的 Mac 终端运行。下载地址、版本和 SHA-256 已固定。只清理本次创建的临时目录。如目标路径已被占用，或常见路径已有相同版本和构建的应用，命令会打印路径并退出。确认版本和来源后，把下方各处 `APP` 改成这份应用的实际路径。

Run in the signed-in user's Mac terminal. This pins the release and SHA-256 and removes only its temporary directory. If the destination is occupied or a common path already contains the same version and build, the block prints the path and stops. Verify the version and source, then use that actual path for each `APP` assignment below.

```bash
/bin/bash <<'INSTALL'
set -euo pipefail
[[ "$(uname -s)" == Darwin ]] || { echo "macOS required" >&2; exit 1; }
os="$(/usr/bin/sw_vers -productVersion)"
(( ${os%%.*} >= 14 )) || { echo "macOS 14+ required" >&2; exit 1; }
case "$(uname -m)" in arm64|x86_64) ;; *) exit 1 ;; esac
version=1.5.3
build=21
app="$HOME/Applications/zerox-cu-1.5.3.app"
for existing in "$app" /Applications/zerox-cu-1.5.3.app "$HOME/Applications/zerox-cu.app" /Applications/zerox-cu.app; do
  if [[ -e "$existing" || -L "$existing" ]]; then
    found="$(/usr/bin/plutil -extract CFBundleShortVersionString raw -o - "$existing/Contents/Info.plist" 2>/dev/null || true)"
    found_build="$(/usr/bin/plutil -extract CFBundleVersion raw -o - "$existing/Contents/Info.plist" 2>/dev/null || true)"
    echo "Already present: $existing ($found, build $found_build)"
    if [[ "$existing" == "$app" || ( "$found" == "$version" && "$found_build" == "$build" ) ]]; then exit 3; fi
  fi
done
mkdir -p "$HOME/Applications"
stage="$(mktemp -d "$HOME/Applications/.zerox-cu-install.XXXXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
cd "$stage"
base="https://github.com/ZeroxZhang/zerox-cu/releases/download/v$version"
zip="zerox-cu-$version-macos-universal.zip"
for file in "$zip" SHA256SUMS; do
  /usr/bin/curl -qfsSL --proto '=https' --proto-redir '=https' --retry 2 --connect-timeout 15 --max-time 600 "$base/$file" -o "$file"
done
digest="$(/usr/bin/awk -v file="$zip" '$2 == file {print $1}' SHA256SUMS)"
[[ "$digest" == "067746cb1cbc67d48ee1adbccbc6a4d955b5d1cfe3ccf79a4227af2697551612" ]] || {
  echo "Unexpected release checksum" >&2; exit 1
}
printf '%s  %s\n' "$digest" "$zip" | /usr/bin/shasum -a 256 -c -
/usr/bin/ditto -x -k "$zip" .
/usr/bin/codesign --verify --all-architectures --deep --strict zerox-cu.app
plist="zerox-cu.app/Contents/Info.plist"
[[ "$(/usr/bin/plutil -extract CFBundleIdentifier raw -o - "$plist")" == local.flash-cu.mac ]]
[[ "$(/usr/bin/plutil -extract CFBundleShortVersionString raw -o - "$plist")" == "$version" ]]
[[ "$(/usr/bin/plutil -extract CFBundleVersion raw -o - "$plist")" == "$build" ]]
[[ ! -e "$app" && ! -L "$app" ]] || exit 3
mv zerox-cu.app "$app"
echo "Installed $app"
INSTALL
```

如果 Agent 在受限沙箱里无法验证内置 Node.js 的开发者签名，先停止安装。通过宿主提供的授权机制在 Mac 本机终端重跑上述完整校验，仍然失败时报告错误。不要跳过验签或重新签名。

If an agent sandbox cannot validate the bundled Node.js developer signature, stop the installation. Use the host’s approval mechanism to repeat the full verification in a native Mac terminal. Report any remaining failure. Do not skip verification or re-sign the app.

## 安装驱动并打开 / Install the driver and open the app

下方命令只在驱动缺失时下载 [Cua Driver 0.76.3](https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.76.3)。程序先查 `/Applications`，再查 `~/Applications`，核实签名和版本。新安装会校验安装包的 SHA-256，放入 `~/Applications/CuaDriver.app`。如已有驱动过旧或签名无效，向用户报告路径并停止，保留原文件。

The command downloads [Cua Driver 0.76.3](https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.76.3) only if missing. It looks in `/Applications` and then `~/Applications`, verifying the signature and version. A fresh install verifies the archive’s SHA-256 and uses `~/Applications/CuaDriver.app`. If the existing driver is outdated or fails verification, report its path and stop without replacing it.

```bash
APP="$HOME/Applications/zerox-cu-1.5.3.app"
"$APP/Contents/Helpers/node" "$APP/Contents/Resources/engine/bin/zerox-cu.mjs" setup &&
  /usr/bin/open "$APP"
```

如果系统阻止内置程序运行，先按上面的说明打开已核验的应用，然后在「环境检查」中点「安装 Cua Driver」。以后可在访达中双击，或运行 `open "$HOME/Applications/zerox-cu-1.5.3.app"`。

If macOS blocks the embedded executable, open the verified app as described above and click Install Cua Driver (安装 Cua Driver) under Environment Check. To reopen, double-click in Finder or run `open "$HOME/Applications/zerox-cu-1.5.3.app"`.

## 可选的 Chrome 后台悬停 / Optional background hover in Chrome

独立后台窗口可以直接悬停。需要在 Chrome 被其他窗口遮挡时沿用登录状态，且用户同意安装扩展时，在 zerox-cu 的「环境检查 → Chrome 网页悬停 → 使用说明与后台设置…」点「注册并显示文件夹」。打开 `chrome://extensions`，开启「开发者模式」，点「加载未打包的扩展程序」（部分版本叫「加载已解压的扩展程序」），选中刚才显示的文件夹。可将「zerox-cu · 后台悬停」固定到工具栏。

在目标标签页点一次扩展图标，看到 ON 后，在 zerox-cu 的「已打开的标签页」选择该页。扩展使用 Chrome 调试权限向这一个标签页发送鼠标移动，Chrome 会显示调试提示。再次点击、切换标签页、跳转或满 10 分钟后会断开。无需打开远程调试端口。

The Independent Background Window supports hover directly. To keep using a signed-in Chrome page while another window covers it, get the user's consent to install the extension. In zerox-cu, go to 环境检查 → Chrome 网页悬停 → 使用说明与后台设置… and click 注册并显示文件夹. Open `chrome://extensions`, enable Developer mode, click Load unpacked and select the folder shown in Finder. You can pin “zerox-cu · 后台悬停” to the toolbar.

Click the extension on the target tab. When ON appears, select the tab in zerox-cu under 已打开的标签页. The extension uses Chrome's debugger permission to send mouse movement to that tab. Chrome displays a debugging notice. Click again, switch tabs or navigate to disconnect. The connection expires after 10 minutes. No remote debugging port is needed.

## 验收 / Verify

在「设置」顶部确认版本为 `zerox-cu 1.5.3 (21)`。在「设置 → 复制接入配置 → 逐次确认」检查是否有「Codex · TOML」。下方 `mcp-config` 只打印逐次确认配置。检查安装时不要重新复制免确认配置，否则旧配对码会失效。在「工具库」中查看网页悬停、桌面和网页右键操作。下方 `tools` 命令应列出 `web_hover_read`、`desktop_right_click_read` 和 `web_rightClick_read`。这些检查不会调用模型。

Check for `zerox-cu 1.5.3 (21)` at the top of Settings (设置). Check “设置 → 复制接入配置 → 逐次确认” for “Codex · TOML”. The `mcp-config` command below prints the manual configuration. Avoid copying automatic settings during an installation check because doing so rotates the existing pairing code. In the tool library (工具库), look for web hover and the desktop and web right-click actions. The `tools` command below should list `web_hover_read`, `desktop_right_click_read` and `web_rightClick_read`. These checks make no model requests.

```bash
APP="$HOME/Applications/zerox-cu-1.5.3.app"
zerox_cu_cli() {
  "$APP/Contents/Helpers/node" "$APP/Contents/Resources/engine/bin/zerox-cu.mjs" "$@"
}
zerox_cu_cli --version
zerox_cu_cli mcp-config codex --app "$APP"
zerox_cu_cli tools
zerox_cu_cli doctor --json
```

| 结果 / Result | 处理 / Action |
| --- | --- |
| `0` | 本地各项通过 / Local checks passed |
| `2` | 查看 `accessibility`、`recording` / Check both permission flags |
| `1` | 查看 `localError`、`driverError`、`modelError`、`apiError` / Inspect the specific errors |

CLI 默认直连 DeepSeek，从环境变量或已支持的 DeepSeek 文件读取配置。它不读取图形界面的会话密钥、钥匙串或模型偏好。若仅在应用内配置，请用应用内的「环境检查」核对所选模型。用户已在终端配置 `OPENROUTER_API_KEY` 时，将上方最后一条命令换成下方示例。检查结果中的 `provider` 应为 `openrouter`，`model` 应为对应的完整 ID。

The CLI defaults to direct DeepSeek and reads environment variables or supported DeepSeek credential files. Session keys, Keychain entries and model preferences saved in the app are separate. For GUI-only setups, verify the selected model in Environment Check. If the user has set `OPENROUTER_API_KEY` in the shell, replace the last command above with the following example. Expect `openrouter` in `provider` and the full model ID in `model`.

```bash
zerox_cu_cli doctor --provider openrouter --model deepseek/deepseek-v4.1-flash --json
```

只有用户允许调用 API 时，才点「测试 API 连接」或在选定服务商的 `doctor` 命令中追加 `--live`。测试只发送固定纯色图与指令，可能产生少量费用。需要系统弹窗时可追加 `--request-permissions`，用户仍需亲自授权。

With the user’s consent for a potentially billable API call, click Test API Connection (测试 API 连接) or append `--live` to the chosen provider’s `doctor` command. This sends only a fixed solid-color image and test instructions. Append `--request-permissions` to show system prompts if needed. The user grants them.

<a name="source"></a>

## 从源码安装 / Install from source

无法使用下载版或需要本机构建时，使用下面的独立路径。如果尚未安装 Xcode Command Line Tools，先运行 `xcode-select --install`，等用户在系统弹窗完成安装后再执行 Git 命令。已有可信源码时，从仓库根目录执行最后一行即可。

Use this alternative for a local build or if the release is unavailable. If Xcode Command Line Tools are missing, run `xcode-select --install` and wait for the user to complete the system dialog before running Git. For an existing trusted checkout, run just the last command from its root.

```bash
git clone --depth 1 --branch v1.5.3 https://github.com/ZeroxZhang/zerox-cu.git
cd zerox-cu
bash macos/install.sh --app "$HOME/Applications/zerox-cu-1.5.3.app"
```

脚本会检查 macOS 和 Swift 工具链。缺少可用的 Node.js 22.19+ 或 npm 时，下载并校验临时 Node.js 24.18.0。在临时副本中运行 `npm ci --ignore-scripts`，安装缺失的驱动，构建本机架构的应用并打开。项目原有的 `node_modules` 和系统 Node.js 保持不变。完成后按上面的「验收」执行。

The script checks macOS and Swift tools. If a usable Node.js 22.19+ or npm is missing it fetches and verifies a temporary Node.js 24.18.0. It runs `npm ci --ignore-scripts` in a temporary copy, installs a missing driver, builds the app for the current architecture and opens it. It preserves the project's existing `node_modules` and the system Node.js. Then run “Verify” above.

| 命令 / Command | 用途 / Purpose |
| --- | --- |
| `bash macos/install.sh --check` | 只检查安装前提，缺项返回 2 / Preflight only, returns 2 for missing prerequisites |
| `bash macos/install.sh --no-open` | 安装后不自动打开 / Install without launching |
| `bash macos/install.sh --skip-driver` | 在应用内稍后安装驱动 / Defer driver setup to the app |
| `bash macos/install.sh --app "$HOME/Applications/zerox-cu-1.5.3.app"` | 指定新路径，不覆盖旧版 / Use a new destination and preserve the old version |

同名应用已存在时，安装操作返回 3。工具链需要用户确认时返回 2。其他错误先检查终端输出和网络连接。安装结果不明时检查目标路径和版本，再决定是否重试。

An existing destination returns 3 on installation. A required toolchain confirmation returns 2. For other errors inspect the terminal output and network connection. If installation was interrupted, check the target and version before retrying.
