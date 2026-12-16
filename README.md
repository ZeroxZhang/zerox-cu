<p align="center">
  <img src="assets/zerox-cu.png" width="88" height="88" alt="zerox-cu">
</p>
<h1 align="center">zerox-cu</h1>
<p align="center">
  <a href="#zh">中文</a> · <a href="#en">English</a> · <a href="https://github.com/ZeroxZhang/zerox-cu/releases/download/v1.4.2/zerox-cu-1.4.2-macos-universal.zip">下载 Mac 版 / Download</a> · <a href="docs/AGENT_INSTALL.md">Agent 安装指南 / Agent install</a> · <a href="#demo">演示 / Demo</a>
</p>
<p align="center">
  说出任务，让 Mac 操作桌面应用、网页和 iPhone 镜像。<br>
  Describe a task. Your Mac works through native apps, web pages and iPhone Mirroring.
</p>

<p align="center">
  <a href="package.json"><img alt="Version 1.4.2" src="https://img.shields.io/badge/version-1.4.2-25272A?style=flat-square"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-218754?style=flat-square"></a>
  <a href="macos/resources/Info.plist"><img alt="macOS 14+" src="https://img.shields.io/badge/macOS-14%2B-25272A?style=flat-square"></a>
  <a href="https://github.com/ZeroxZhang/zerox-cu/releases/tag/v1.4.2"><img alt="Universal macOS" src="https://img.shields.io/badge/Mac-Apple%20silicon%20%2B%20Intel-43474C?style=flat-square"></a>
  <a href="https://github.com/ZeroxZhang/zerox-cu/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/ZeroxZhang/zerox-cu?style=flat-square&amp;color=25272A"></a>
  <a href="https://github.com/ZeroxZhang/zerox-cu/forks"><img alt="GitHub forks" src="https://img.shields.io/github/forks/ZeroxZhang/zerox-cu?style=flat-square&amp;color=43474C"></a>
</p>

<p align="center">
  <a href="#install-zh">安装和打开</a> · <a href="#install-en">Install and open</a> · <a href="https://github.com/ZeroxZhang/zerox-cu/releases/tag/v1.4.2">v1.4.2 发布说明 / Release notes</a><br>
  <sub>内置 Node.js，可在应用内安装驱动、检查权限，接入 DeepSeek、OpenAI、OpenRouter 或自定义服务。<br>Bundled Node.js, in-app driver installation, permission checks and support for DeepSeek, OpenAI, OpenRouter and custom endpoints.</sub>
</p>

<p align="center">
  <strong>50.96 s → 7.37 s &nbsp; · &nbsp; 6.9×</strong><br>
  <a href="#speed-zh">跨屏查价任务的中位用时</a> · <a href="#speed-en">Median time for a multi-screen price lookup</a><br>
  <sub>v1.1.1 快速 / Fast → v1.2.0 极速 / Turbo · 每组 3 次 / 3 runs each</sub>
</p>

<a name="demo"></a>

[![zerox-cu 通过 iPhone 镜像选好两杯咖啡，停在付款前。Selecting two coffees in iPhone Mirroring and stopping before payment.](assets/zerox-cu-preview.gif)](https://github.com/ZeroxZhang/zerox-cu/raw/refs/heads/main/assets/zerox-cu-demo.mp4)

<p align="center">
  <a href="assets/zerox-cu-demo.mp4"><strong>完整原速录屏 / Full recording · 1× · 65 s · MP4</strong></a>
  &nbsp;·&nbsp; <a href="https://github.com/ZeroxZhang/zerox-cu/raw/refs/heads/main/assets/zerox-cu-demo.mp4">下载 / Download</a>
</p>

演示中，zerox-cu 通过 iPhone 镜像在淘宝闪购中搜索咖啡、选规格、把数量改为两杯，停在付款前。动图从手机出现时开始，放大了手机画面。两份视频素材都已做隐私处理。下方测速使用单独的本地菜单任务。

In the demo, zerox-cu uses iPhone Mirroring to find coffee in Taobao, choose the options and set the quantity to two. It stops before payment. The preview enlarges the phone from its first appearance. Both recordings are redacted. The benchmark below uses a separate local menu.

<a name="zh"></a>

## 中文

zerox-cu 是一个原生 macOS 应用。用中文描述目标，所选多模态模型通过 Pi Agent 和 Cua Driver 读取界面、在指定窗口中执行操作并核对结果。图形界面和命令行共用一个执行引擎。

<a name="install-zh"></a>

### 安装和打开

**1.4.2 新增**　网页和桌面任务都能右键点击。网页跳转后，应用会跟踪能确认来源的新页面并更新预览。任务中断后，可在原对话点「继续任务」。在「设置」顶部可以核对版本号和构建号。

**直接下载** [zerox-cu 1.4.2 通用版 ZIP](https://github.com/ZeroxZhang/zerox-cu/releases/download/v1.4.2/zerox-cu-1.4.2-macos-universal.zip) · [SHA-256 校验文件](https://github.com/ZeroxZhang/zerox-cu/releases/download/v1.4.2/SHA256SUMS) · [给 Agent 的完整安装指南和命令](docs/AGENT_INSTALL.md#zh)

1. 使用 macOS 14 或更高版本。解压后把 `zerox-cu.app` 拖到「应用程序」，双击打开。Apple 芯片和 Intel Mac 共用一个安装包，已内置 Node.js 和 npm 依赖。以后也可用 Spotlight 搜索 `zerox-cu`，或运行 `open /Applications/zerox-cu.app`。
2. **首次打开**时，此版本使用本地签名，未经过 Apple 公证。如果系统提示无法验证开发者，请先确认下载来源并核对 SHA-256，再按 [Apple 指南](https://support.apple.com/zh-cn/guide/mac-help/mh40616/mac)在「系统设置 → 隐私与安全性」中选择「仍要打开」。如果校验不符或系统提示恶意软件，请停止安装。
3. 打开左下角「环境检查」。缺少驱动时点「安装 Cua Driver」，应用会下载[官方 0.76.3 通用包](https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.76.3)，核验 SHA-256 和开发者签名后安装到 `~/Applications/CuaDriver.app`。首先检查 `/Applications/CuaDriver.app`，已有驱动不会被覆盖。
4. 点击「请求权限」，为 **CuaDriver** 开启「辅助功能」。看图、坐标点击和 iPhone 镜像还需要「屏幕与系统音频录制」。每项都能直接前往系统设置。列表里没有驱动时，用「在访达中显示」找到它，再点系统设置的「+」添加。返回应用后会重新检查。未开启录屏仍能用辅助功能树（AX）操作控件。
5. 在「设置 → 模型接入」选择服务并配置密钥。点击「应用」只做本机检查。「应用并测试」会发送固定纯色图和测试指令，检查图片输入和工具调用，可能产生少量 API 费用，不发送桌面内容。

**让 Agent 代装**时，可以直接把这句话发给它。

> 请按 [zerox-cu 的 Agent 安装指南](https://github.com/ZeroxZhang/zerox-cu/blob/v1.4.2/docs/AGENT_INSTALL.md) 安装并打开应用，核对版本、驱动和权限，保留已有安装。遇到系统授权和输入密钥时让我亲自处理。

### 选择模型

桌面操作会反复看图和调用工具，推荐先用快速多模态模型。应用内可直接打开官网、API 文档和密钥页面。实际速度也取决于网络和页面加载。

| 服务 | API 模型 ID | 获取与说明 |
| --- | --- | --- |
| DeepSeek V4.1 Flash，默认推荐 | `deepseek-flash` | [获取密钥](https://platform.deepseek.com/api_keys) · [官方模型名](https://api-docs.deepseek.com/zh-cn/) |
| GPT-5.4 mini | `gpt-5.4-mini` | [获取密钥](https://platform.openai.com/api-keys) · [模型文档](https://developers.openai.com/api/docs/models/gpt-5.4-mini) |
| OpenRouter | 默认 `deepseek/deepseek-v4.1-flash`，可更换 | [获取密钥](https://openrouter.ai/settings/keys) · [模型目录](https://openrouter.ai/models?input_modalities=image&supported_parameters=tools) · [API 文档](https://openrouter.ai/docs/quickstart) |
| 自定义 | 服务商提供的模型 ID | 需要 OpenAI Chat Completions、流式响应、图片输入和工具调用 |

**使用 OpenRouter** 时，在「设置 → 模型接入」选择「OpenRouter」，填入 OpenRouter 的 API Key。应用已固定使用 `https://openrouter.ai/api/v1`。在「推荐模型」里可选 [DeepSeek V4.1 Flash](https://openrouter.ai/deepseek/deepseek-v4.1-flash)、[Gemini 3.8 Flash](https://openrouter.ai/google/gemini-3.8-flash) 或 [GPT-5.4 mini](https://openrouter.ai/openai/gpt-5.4-mini)。也可以从模型目录复制完整的 `厂商/模型` ID。选择支持图片输入、流式响应和工具调用的模型，再点「应用并测试」验证。批处理模型无法用于实时任务。

OpenRouter 会把请求路由到上游服务商。更换 OpenRouter 模型可以沿用同一个密钥，继续旧对话需要切回原模型 ID。如果曾用「自定义」接入 OpenRouter，原配置仍保留，首次切换到新预设时需要单独提供密钥。

自定义服务填写 Base URL、模型 ID 和专用 API Key。例如本机服务的地址可以是 `http://127.0.0.1:1234/v1`，实际端口和模型 ID 由服务决定。本机免密服务可留空。远程地址必须使用 HTTPS，不能在 URL 中夹带凭据、查询参数或片段。切换服务地址后，旧对话需要切回原地址才能追问。

新输入的密钥默认只在本次打开期间使用，也可以勾选保存到 macOS 钥匙串。没有手动提供密钥时，DeepSeek 按顺序检查 `DEEPSEEK_API_KEY`、`~/.dsh/.credentials.yaml` 和 `~/.pi/agent/auth.json`，OpenAI 检查 `OPENAI_API_KEY`，OpenRouter 检查 `OPENROUTER_API_KEY`。应用不会修改这些文件，也不会把官方凭据自动带到自定义地址。从访达打开时，终端中设置的环境变量可能不可见，直接在「模型接入」中填写即可。

### 开始任务与后台操作

- **操作已打开的网页**。选「网页 → 已打开的标签页」，在系统默认浏览器的标签列表中搜索并勾选一个或多个页面。点「使用所选标签页」，输入「对比这几个页面的价格和主要差异」，再点「开始执行」。列表只在本机显示。应用会按需切换到所选页面，接手时不重新加载。遇到重名或无法确认的标签，先切到目标页再刷新列表。
- **从新网页开始**。直接输入「在 Apple 中国官网查找最新的 MacBook Pro，查看起售价」，也可以把链接粘进任务。起始网址选填，填写后优先使用。没有链接时，模型可打开已知官网或用 Bing 检索公开关键词。处理内部或私人页面时，请先选择已打开的标签页或指定起始网址。
- **操作桌面应用**。选择「桌面应用」，试试「打开计算器，计算 1234 × 5678」。使用 iPhone 镜像前，先确认在本机能手动打开并操作镜像。
- **使用右键**。工具库已内置网页和桌面右键。试试「右键点击这个按钮，告诉我有哪些可用选项」。浏览器原生菜单可能不会出现在截图里，可以在执行记录中查看识别到的菜单类型和可用选项数量。网页模式只支持部分原生菜单命令，在 Chrome 中选「检查」可以打开开发者工具，当前还不能直接读取面板里的源码或控制台。
- **查看跳转后的页面**。点击链接或提交后，应用会重新读取网页，跟踪重定向和能核实来源的新标签页或窗口。右侧显示计划、执行记录和最近 6 张预览。发送给模型的截图仅包含任务页面，无法核实裁剪边界时只提供文字和控件。
- **继续任务**。任务未完成或点过「停止任务」时，可在原对话下方补充说明或直接点「继续任务」。应用会保留计划、执行记录和预览，先核对当前界面再接着做。系统浏览器页面已关闭或切换时，点「重新选择标签页」指定目标。已完成的任务仍可追问。退出应用后，对话和进度会清除。
- **网页默认使用系统浏览器**，可以沿用已有登录状态。没有选择现有标签时，浏览器会新建任务窗口，可能短暂切到前台。此时 Chrome 会优先使用已有链接，目标地址没有对应链接时可能再开一个专用窗口。
- **需要保持当前焦点时**，在网页任务右上角的浏览器菜单中选「独立后台窗口」。它使用 macOS WebKit，不共享系统浏览器的登录状态。新窗口链接留在同一个任务窗口，文件选择、下载和外部应用跳转受限。任务完成后可点「查看网页」。关闭独立窗口会结束临时会话，也不能再追问操作这个页面。
- 输入限定在目标窗口。操作时可能短暂显示一个独立的虚拟指针。应用拒绝全局键鼠、窗口置顶和前台重试。你可以继续使用其他应用。目标窗口可以被其他窗口遮住，最小化或隐藏时驱动可能拒绝输入。写入前检测到你刚在目标应用操作时，任务会停止。第三方应用自行激活、网页需要前台交互或驱动拒绝后台输入时，先核对界面，再由你接手。已经发出的操作不会自动撤销。不要同时操作同一目标窗口。

> [!WARNING]
> **默认完全访问。** 任务内不会逐步询问。任务描述、选取的界面内容、目标截图和追问所需的历史可能发送给所选模型服务，费用由你的账户承担。只运行可信任务。提交、发送或付款前请明确要求停止，并亲自核对。演示视频经过后期打码，运行时不会自动打码。

<a name="speed-zh"></a>

### v1.2.0 历史实测 · 从 50.96 秒到 7.37 秒

在一个 12 屏的本地测试菜单里，目标商品在第 6 屏。任务要求逐屏找到「茉莉咖啡 · 中杯」，点开商品详情，读出门店价。两组各运行 3 次，6 次都点开了正确商品并读出了测试价格 ¥12。

| 每次完整任务的中位数 | v1.1.1 快速 | v1.2.0 极速 |
| --- | ---: | ---: |
| 从启动驱动到返回答案 | 50.96 秒 | **7.37 秒** |
| 模型轮数 | 14 | **2** |
| `run_script` 调用 | 13 | **1** |
| 返回给模型的截图 | 10 | **1** |

完整任务耗时减少 **85.5%**。最大的变化是减少了每翻一屏就等一次模型回复的情况。

- **一次脚本连续看多屏。** [`screen.scan`](src/screen.mjs) 用本机 Vision 识别文字，最多连续查看 12 屏。找到目标就停止。遇到重名或位置不稳时，暂停自动点开。
- **少传截图。** 极速和快速模式保留最近一张图与逐屏文字，在本地[压缩上下文](src/context.mjs)。执行记录分别统计本机识别屏数和回传图片数。
- **只并行互不干扰的读取。** [调度器](src/queue.mjs) 支持最多四路独立读取。同一窗口的快照按顺序获取，点击和输入独占执行。
- **看过的画面可以直接复查。** 在另一项本地测试中，从第 9 屏滚回第 1 屏并重新截图需要 1,691 毫秒，`screen.review(1)` 读取同一张历史图只用 **22 毫秒**，约 **77 倍**。该数字仅衡量本地复查。复查不会移动页面，再次操作前仍需读取实时画面。

<details>
<summary>测试环境、计时范围和每次用时</summary>

测试使用 Apple 芯片 Mac、macOS 27.2.1、Node.js 24.18.0、Cua Driver 0.76.3 和官方 `deepseek-flash`。计时从进入 [`withDriver`](src/engine.mjs) 开始，到引擎返回答案为止，包含驱动启动、模型请求、界面操作与回读，排除应用和 Node.js 进程启动。

| 测试 | 第 1 次 | 第 2 次 | 第 3 次 |
| --- | ---: | ---: | ---: |
| v1.1.1 快速，秒 | 84.889 | 50.959 | 40.936 |
| v1.2.0 极速，秒 | 8.452 | 6.202 | 7.369 |
| 滚回 8 屏再截图，毫秒 | 1,646 | 1,724 | 1,691 |
| 内存复查，毫秒 | 22 | 21 | 22 |

前两行同时改变了软件版本和推理强度，无法单独归因于某一项改动。后两行在 v1.2.0 候选版本上计时，比较静态菜单同一屏的图像，三组图像摘要均一致，不含模型推理。加速倍数按两组用时的中位数之比计算。样本量小，网络、页面加载和模型更新都会影响实际速度。仓库中的 `npm test` 运行回归测试，不重跑这组实测。

</details>

### 从源码安装

已有 Git 和 Xcode Command Line Tools 时，可以在终端执行下方命令。完整流程和无工具链时的处理见 [Agent 安装指南](docs/AGENT_INSTALL.md#source)。

```bash
git clone --depth 1 --branch v1.4.2 https://github.com/ZeroxZhang/zerox-cu.git
cd zerox-cu
bash macos/install.sh
```

脚本默认构建到 `~/Applications/zerox-cu.app` 并打开。缺少 Node.js 22.19+ 或 npm 时会下载、校验临时 Node.js，并在临时副本中按锁文件安装依赖。缺少 Swift 工具链时会请求系统安装，完成后重新运行脚本。用 `--check` 只检查，`--no-open` 只安装，`--skip-driver` 稍后安装驱动。已有文件不会被覆盖，可用 `--app "$HOME/Applications/zerox-cu-1.4.2.app"` 指定新路径。

### 执行与复用

新安装默认用「极速」。DeepSeek V4.1 Flash 和 GPT-5.4 mini 在「极速」关闭深度思考，「快速」保留轻量推理。通过 OpenRouter 使用 Gemini 3.8 Flash 时，这两档均使用低强度推理。其他 OpenRouter 模型和自定义服务沿用服务端推理设置。「标准」和「深入」保留最近三张截图，适合需要更多上下文的任务。侧栏最多保留本次打开期间的 20 个对话，追问会附带当前对话最近 8 轮的文字摘录。

[SwiftUI 界面](macos/) 通过本机管道接收 AG-UI 事件。Pi Agent 只向模型开放 [`run_script`](src/agent.mjs) 一个工具。模型在 pi-codemode 的 QuickJS 沙箱里编写 JavaScript，把观察、操作和核验放在一起执行。沙箱无法直接访问 Node.js、网络或 API 密钥。长任务用 `plan`、`reflect` 跟踪进展。遇到限流或短暂断线时会退避重试，点击或输入结果不明时先回读，避免重复操作。

<details>
<summary>CodeMode 示例和可复用工具</summary>

在桌面任务的 `run_script` 中，绑定 iPhone 镜像后按名称查找。下面只查找，不点开。

```js
await screen.mirror()
return await screen.scan({ pages: 6, find: "茉莉咖啡" })
```

`screen.read({pid,window_id})` 可绑定指定窗口。`screen.tap(x,y)` 使用最新截图的窗口内像素坐标。`screen.path(["入口","栏目"])` 用于连续导航。历史截图仅在本次任务的内存中复查，`store/load` 同样限本次任务。

网页脚本用 `web.rightClick(ref)` 或 `web.rightClick({x,y})` 右键点击并回读页面。用 `web.click(ref)` 选择最新 `contextMenu.items` 中的选项。用 `web.dismissMenu()` 关闭这次操作打开的浏览器原生菜单。菜单摘要从右键点击起最多有效两分钟。继续时会重新核实窗口、页面和菜单，使用本次读取的新引用。桌面脚本可用 `screen.rightClick(x,y)`，或用 `cua("right_click",{...w,element_token})` 后回读窗口。

有回读记录的操作会被封装成[可复用模板](src/recipes.mjs)。「工具库」和 `zerox-cu tools` 都能查看内置操作和已学会的模板。为兼容旧版本，自动学会的模板保存在 `~/.local/share/flash-cu/tools/`，只记录任务模式和操作类型。每次重新提供窗口、控件和输入。模板不保存截图、页面内容、用户输入或可执行脚本。

</details>

<details>
<summary>可选命令行和诊断</summary>

从源码使用 CLI 时，先准备 Node.js 22.19+，在项目根目录执行下列命令，并确保 `~/.local/bin` 位于 `PATH` 中。移动项目后需更新链接。

```bash
npm ci --ignore-scripts
npm test
npm run test:macos
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/bin/zerox-cu.mjs" "$HOME/.local/bin/zerox-cu"
zerox-cu doctor
zerox-cu web "在 Apple 中国官网查看 MacBook Pro 起售价"
zerox-cu web https://www.apple.com.cn "找到最新的 MacBook Pro，查看起售价"
zerox-cu desktop "打开计算器，计算 1234 × 5678"
zerox-cu tools
```

下载版也能直接使用[内置 CLI](docs/AGENT_INSTALL.md#release)。网页命令默认使用 `--browser system`，需要独立窗口时执行 `zerox-cu web --browser isolated https://www.apple.com.cn "查看 MacBook Pro 起售价"`。`zerox-cu setup` 安装缺失的驱动。`doctor --json` 分项报告系统、驱动、权限、模型配置和沙箱。`doctor --request-permissions` 触发系统提示，`doctor --live` 另测所选模型。退出码 0 表示通过，2 表示权限不全，1 表示有其他错误。用 `Ctrl+C` 停止任务。

CLI 默认使用 DeepSeek。OpenAI 预设使用 `--provider openai` 和 `OPENAI_API_KEY`。CLI 不读取图形界面的钥匙串和服务偏好。请通过环境变量提供密钥，避免写入命令行参数。

使用 OpenRouter 时，先在当前终端配置 `OPENROUTER_API_KEY`，再传入 `--provider openrouter`。省略 `--model` 时使用 `deepseek/deepseek-v4.1-flash`。也可以设置 `ZEROX_CU_PROVIDER=openrouter` 和 `ZEROX_CU_MODEL`。下方命令仅做本机检查，添加 `--live` 才会发送测试图并可能产生费用。

```bash
zerox-cu doctor --provider openrouter --json
zerox-cu doctor --provider openrouter --model google/gemini-3.8-flash --json
```

自定义接口使用 `--provider custom --base-url URL --model ID`，或设置 `ZEROX_CU_PROVIDER`、`ZEROX_CU_BASE_URL`、`ZEROX_CU_MODEL`。密钥从 `ZEROX_CU_API_KEY` 读取。若同时设置了 `ZEROX_CU_BASE_URL`，临时改用不同地址前需要一起更新地址和密钥。以下为本机免密服务示例，模型 ID 和端口需要替换。

```bash
zerox-cu doctor --live --provider custom --base-url http://127.0.0.1:1234/v1 --model vision-model
```

可选的真机自检命令 `npm run test:macos -- --background` 需要已授权辅助功能的 CuaDriver。测试只操作临时样例窗口，检查前台应用、指针位置和剪贴板变化次数，不调用模型。已授权录屏时还会测试虚拟指针、窗口内左键和右键点击。用 `npm run test:macos -- --web` 可在本机测试页验证独立窗口的右键菜单选择、输入、导航和追问。测试期间移动鼠标或切换应用会影响结果。

可选参数有 `--thinking off|low|high|max`、`--max-turns 100`、`--timeout 1800`（秒）。默认向 stderr 输出进度，向 stdout 输出答案。`--quiet` 只输出答案，`--verbose` 打印脚本，可能包含私人输入，请勿公开日志。

</details>

### 开源协议

项目代码采用 [MIT 协议](LICENSE)。Cua Driver 通过应用或安装脚本另行下载。第三方依赖及外部服务各自适用其许可或服务条款。

<a name="en"></a>

## English

zerox-cu is a native macOS app. Describe a goal and your chosen multimodal model uses Pi Agent and Cua Driver to inspect the interface, work in a specific window and verify the result. The app and CLI share one engine.

<a name="install-en"></a>

### Install and open

**New in 1.4.2**　Right-click in web and desktop tasks, follow verified page changes with updated previews, and resume interrupted work in the same conversation. Check the version and build number at the top of Settings (设置).

**Download** [zerox-cu 1.4.2 universal ZIP](https://github.com/ZeroxZhang/zerox-cu/releases/download/v1.4.2/zerox-cu-1.4.2-macos-universal.zip) · [SHA-256 checksums](https://github.com/ZeroxZhang/zerox-cu/releases/download/v1.4.2/SHA256SUMS) · [Full Agent installation guide and commands](docs/AGENT_INSTALL.md#en)

1. On macOS 14 or later, unzip and drag `zerox-cu.app` to Applications, then double-click it. The same download works on Apple silicon and Intel Macs and bundles Node.js and npm dependencies. Reopen with Spotlight or `open /Applications/zerox-cu.app`.
2. **First launch** may show a warning because this build is ad hoc signed and has no Apple notarization. If macOS cannot verify the developer, check the source and SHA-256 first, then follow [Apple’s instructions](https://support.apple.com/en-us/102445) for Open Anyway in System Settings → Privacy & Security. Stop if the checksum differs or macOS reports malware.
3. Open Environment Check (环境检查) at the bottom left. If the driver is missing, click Install Cua Driver (安装 Cua Driver). The app downloads the [official 0.76.3 universal archive](https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.76.3), checks SHA-256 and the developer signature, then installs to `~/Applications/CuaDriver.app`. It checks `/Applications/CuaDriver.app` first and preserves existing drivers.
4. Click Request Permissions (请求权限) and enable Accessibility for **CuaDriver**. Screenshots, pixel clicks and iPhone Mirroring also need Screen & System Audio Recording. Each permission links to System Settings. If the driver is missing, reveal it in Finder (在访达中显示) and add it with “+” in System Settings. Switching back triggers another check. Without recording, the Accessibility (AX) tree remains available.
5. In Settings → Model Setup (设置 → 模型接入), choose a service and set a key. Apply (应用) checks locally. Apply and Test (应用并测试) sends a fixed solid-color image and instructions to verify image input and tool calling. This may incur a small API charge and sends no desktop content.

**To delegate installation**, send this to your agent.

> Follow [the zerox-cu Agent installation guide](https://github.com/ZeroxZhang/zerox-cu/blob/v1.4.2/docs/AGENT_INSTALL.md#en) to install and open the app. Check the version, driver and permissions. Preserve existing installations and let me handle system approvals and key entry.

### Choose a model

Desktop tasks process images and call tools repeatedly. Start with a fast multimodal model. Open the provider website, API docs and key page from the app. Network and page load times also affect speed.

| Service | API model ID | Access and requirements |
| --- | --- | --- |
| DeepSeek V4.1 Flash, recommended default | `deepseek-flash` | [Get a key](https://platform.deepseek.com/api_keys) · [Official model name](https://api-docs.deepseek.com/) |
| GPT-5.4 mini | `gpt-5.4-mini` | [Get a key](https://platform.openai.com/api-keys) · [Model docs](https://developers.openai.com/api/docs/models/gpt-5.4-mini) |
| OpenRouter | Defaults to `deepseek/deepseek-v4.1-flash`, editable | [Get a key](https://openrouter.ai/settings/keys) · [Model catalog](https://openrouter.ai/models?input_modalities=image&supported_parameters=tools) · [API docs](https://openrouter.ai/docs/quickstart) |
| Custom | Your provider's model ID | OpenAI Chat Completions with streaming, images and tool calls |

**To use OpenRouter**, choose OpenRouter in Settings → Model Setup and enter your OpenRouter API key. The endpoint is fixed at `https://openrouter.ai/api/v1`. Choose [DeepSeek V4.1 Flash](https://openrouter.ai/deepseek/deepseek-v4.1-flash), [Gemini 3.8 Flash](https://openrouter.ai/google/gemini-3.8-flash) or [GPT-5.4 mini](https://openrouter.ai/openai/gpt-5.4-mini) under Recommended Models (推荐模型), or paste a full `vendor/model` ID from the catalog. Choose a model with image input, streaming and tool calling, then click Apply and Test to verify it. Batch models cannot run interactive tasks.

OpenRouter routes requests to upstream providers. You can reuse one OpenRouter key across models. Switch back to the original model ID to resume a conversation. If you used OpenRouter through Custom, your custom settings remain available. Supply a separate key entry the first time you switch to the OpenRouter preset.

For a custom service, enter a Base URL, model ID and dedicated API key. A local server might use `http://127.0.0.1:1234/v1`. Replace the port and model ID with your server's values. Local servers without authentication can use a blank key. Remote endpoints require HTTPS. Keep credentials, query strings and fragments out of the URL. To continue an old conversation after switching endpoints, switch back to the original service.

New keys expire when the app quits unless you choose macOS Keychain storage. Without a manually supplied key, DeepSeek checks `DEEPSEEK_API_KEY`, `~/.dsh/.credentials.yaml` and `~/.pi/agent/auth.json` in order. OpenAI checks `OPENAI_API_KEY` and OpenRouter checks `OPENROUTER_API_KEY`. The app leaves those files unchanged and keeps official credentials separate from custom endpoints. Finder launches may lack shell environment variables. In that case, enter the key in Model Setup.

### Start a task and keep working

- **Use open pages.** Choose Web → Open Tabs (网页 → 已打开的标签页). Search the list of tabs in your default browser and select one or more. Click Use Selected Tabs (使用所选标签页), enter “Compare the prices and main differences on these pages,” and click Start (开始执行). The list stays on your Mac. The app switches between selected tabs as needed without reloading them when it connects. If a title is duplicated or a tab is missing, switch to it in the browser and refresh the list.
- **Start on a new page.** Ask “Find the latest MacBook Pro and its starting price on Apple's China website” or paste a link into the task. An optional starting URL takes priority. Without a link, the model can open a known official site or search Bing using public keywords. For private or internal pages, select a tab or supply a starting URL.
- **Use a desktop app.** Choose Desktop (桌面应用) and try “Open Calculator and compute 1234 × 5678.” Before using iPhone Mirroring, verify you can operate it manually on this Mac.
- **Right-click a target.** The tool library includes right-click actions for both web and desktop tasks. Try “Right-click this button and tell me which options are available.” Native browser menus may be absent from screenshots. The activity log shows the detected menu type and the number of available options. Web mode supports a limited set of native commands. In Chrome, selecting Inspect can open DevTools. Web mode cannot read source code or console output directly from that panel.
- **Follow page changes.** After clicks and submissions, the app reads the page again and follows redirects and new tabs or windows it can verify as part of the task. The right pane shows the plan, activity log and six latest previews. Screenshots sent to the model are cropped to the task page. If the crop cannot be verified, the model receives only text and controls.
- **Resume a task.** If a task fails or you click Stop (停止任务), click Resume Task (继续任务) in the same conversation. You can add instructions first. The app keeps the plan, activity log and previews, then checks the current screen before continuing. If the browser page closed or changed, use Reselect Tabs (重新选择标签页) to identify the target. Completed tasks still support follow-up questions. Quitting the app clears conversations and progress.
- **Web tasks use the system browser by default** and can use existing logins. If you haven't selected open tabs, the browser opens a task window and may briefly come to the foreground. In this mode Chrome uses existing links where possible and may open another task window if the page has no matching link.
- **To keep focus on your work**, choose Independent Background Window (独立后台窗口) from the browser menu at the top right of the web task. It uses a separate macOS WebKit session without system browser logins. New-window links stay in this window. File pickers, downloads and external app launches are restricted. Click View Page (查看网页) after the task. Closing the independent window ends the temporary session and prevents further operations on that page.
- Input stays scoped to the target window. A separate virtual pointer may appear briefly. Global input, raising windows and foreground retries are blocked. You can keep working in another app. Other windows may cover the target, but hiding or minimizing it can cause the driver to refuse input. A check before writing stops the task if you recently interacted with the target app. If a third-party app activates itself, a site needs foreground input or the driver refuses background input, inspect the result and take over. Completed actions remain in effect. Avoid interacting with the same target window during a task.

> [!WARNING]
> **Full access is on by default.** Tasks can change app data without per-step confirmation. Your chosen model provider may receive task text, selected interface content, target screenshots and history for follow-ups. API usage is billed to your account. Run only trusted tasks. For submissions, messages or payments, explicitly ask the agent to stop early and verify the result yourself. The demo was redacted after recording. Live tasks do not apply this redaction automatically.

<a name="speed-en"></a>

### Historical v1.2.0 benchmark · From 50.96 seconds to 7.37 seconds

A local test menu spanned 12 screens. The target was on screen six. The task was to find “茉莉咖啡 · 中杯” (medium jasmine coffee), open its details and report the in-store price. Each version ran three times. All six runs opened the correct item and returned the fixture price of ¥12.

| Median per completed task | v1.1.1 Fast | v1.2.0 Turbo |
| --- | ---: | ---: |
| Driver startup through final answer | 50.96 s | **7.37 s** |
| Model turns | 14 | **2** |
| `run_script` calls | 13 | **1** |
| Images returned to the model | 10 | **1** |

Median elapsed time fell by **85.5%**. The largest change was cutting the number of times the agent had to wait for a model response between screens.

- **Scan several screens in one script.** [`screen.scan`](src/screen.mjs) reads text locally with Apple Vision, up to 12 screens at a time. It stops at a match and avoids opening items automatically when labels are ambiguous or positions shift.
- **Send fewer images.** Turbo and Fast keep the latest image and text from scanned screens, then [compact context locally](src/context.mjs). The activity log counts screens processed locally and images returned to the model separately.
- **Parallelize independent reads.** The [scheduler](src/queue.mjs) allows up to four independent reads. Snapshots of the same window stay ordered. Clicks and typing run exclusively.
- **Review a previous screen in place.** In a separate local test, scrolling from screen nine back to screen one and taking a new screenshot took 1,691 ms. Retrieving the same image with `screen.review(1)` took **22 ms**, about **77×** faster for that local operation alone. Review leaves the live view unchanged. Read it again before acting.

<details>
<summary>Environment, timing boundaries and individual runs</summary>

The test used an Apple silicon Mac running macOS 27.2.1, Node.js 24.18.0, Cua Driver 0.76.3 and the official `deepseek-flash` model. Timing starts at [`withDriver`](src/engine.mjs) and ends when the engine returns the answer. It includes driver startup, model requests, UI actions and verification. It excludes app and Node.js process startup.

| Test | Run 1 | Run 2 | Run 3 |
| --- | ---: | ---: | ---: |
| v1.1.1 Fast, seconds | 84.889 | 50.959 | 40.936 |
| v1.2.0 Turbo, seconds | 8.452 | 6.202 | 7.369 |
| Scroll back eight screens and capture, ms | 1,646 | 1,724 | 1,691 |
| Review from memory, ms | 22 | 21 | 22 |

The first comparison changes both the software version and reasoning setting, so it cannot isolate either change. The last two rows measure a v1.2.0 candidate on a static menu, excluding model inference. The image hashes matched in all three pairs. Speedups are ratios of median times. This is a small sample. Network latency, page loading and model updates affect real tasks. The repository’s `npm test` runs regression tests separately from these measurements.

</details>

### Install from source

With Git and Xcode Command Line Tools installed, run the commands below. See the [Agent guide](docs/AGENT_INSTALL.md#source) for toolchain setup and the full procedure.

```bash
git clone --depth 1 --branch v1.4.2 https://github.com/ZeroxZhang/zerox-cu.git
cd zerox-cu
bash macos/install.sh
```

The script builds and opens `~/Applications/zerox-cu.app`. If Node.js 22.19+ or npm is missing it downloads and verifies a temporary runtime. It installs locked dependencies in a temporary copy. If Swift tools are missing, it requests their installation. Rerun the script after the system installer finishes. Use `--check` for preflight, `--no-open` to skip launch or `--skip-driver` to install the driver later. Existing apps are preserved. Choose another path with `--app "$HOME/Applications/zerox-cu-1.4.2.app"`.

### Execution and reuse

Fresh installs default to Turbo (极速). For DeepSeek V4.1 Flash and GPT-5.4 mini, Turbo disables extended reasoning and Fast (快速) uses light reasoning. Gemini 3.8 Flash on OpenRouter uses low effort in both modes. Other OpenRouter models and custom services use the server’s reasoning settings. Standard (标准) and Deep (深入) keep the latest three images for tasks needing more context. The sidebar retains up to 20 conversations until you quit. Follow-ups include text excerpts from the last eight exchanges in the current conversation.

The [SwiftUI app](macos/) receives AG-UI events over local pipes. Pi Agent exposes one tool to the model, [`run_script`](src/agent.mjs). The model writes JavaScript in the pi-codemode QuickJS sandbox to combine observation, action and verification. Scripts have no direct access to Node.js, the network or API keys. Long tasks track progress with `plan` and `reflect`. Rate limits and temporary connection errors use backoff. When the outcome of a click or text entry is uncertain, the agent reads the interface again to avoid repeating it.

<details>
<summary>CodeMode example and reusable tools</summary>

This desktop `run_script` example binds iPhone Mirroring and searches by name without opening the result.

```js
await screen.mirror()
return await screen.scan({ pages: 6, find: "茉莉咖啡" })
```

Bind a specific window with `screen.read({pid,window_id})`. `screen.tap(x,y)` uses window-relative pixels from the latest live screenshot. Use `screen.path(["entry","section"])` for a sequence of navigation steps. Historical screenshots for review and `store/load` values are scoped to the current task.

Web scripts use `web.rightClick(ref)` or `web.rightClick({x,y})` to right-click and read back the page. Use `web.click(ref)` with a fresh reference from `contextMenu.items`. Use `web.dismissMenu()` to close a native browser menu opened by the task. A menu fingerprint stays valid for up to two minutes. On resume, the app rechecks the window, page and menu and uses fresh references. Desktop scripts can use `screen.rightClick(x,y)` or call `cua("right_click",{...w,element_token})` and read the window again.

Actions followed by observations become [reusable templates](src/recipes.mjs). The tool library (工具库) and `zerox-cu tools` list built-in actions and learned templates. For compatibility, learned templates are saved in `~/.local/share/flash-cu/tools/`. They record only the mode and action types. Each call supplies fresh windows, elements and inputs. Templates never store screenshots, page contents, user input or executable scripts.

</details>

<details>
<summary>Optional CLI and diagnostics</summary>

For the source CLI, use Node.js 22.19+ and run these commands from the project root with `~/.local/bin` on your `PATH`. Update the link if you move the project.

```bash
npm ci --ignore-scripts
npm test
npm run test:macos
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/bin/zerox-cu.mjs" "$HOME/.local/bin/zerox-cu"
zerox-cu doctor
zerox-cu web "Find the MacBook Pro starting price on Apple's China website"
zerox-cu web https://www.apple.com.cn "Find the latest MacBook Pro and its starting price"
zerox-cu desktop "Open Calculator and compute 1234 × 5678"
zerox-cu tools
```

The download includes a [bundled CLI](docs/AGENT_INSTALL.md#release). Web commands default to `--browser system`. To use an isolated window, run `zerox-cu web --browser isolated https://www.apple.com.cn "Find the starting price of a MacBook Pro"`. `zerox-cu setup` installs a missing driver. `doctor --json` checks the system, driver, permissions, model configuration and sandbox separately. `doctor --request-permissions` asks macOS to prompt. `doctor --live` also tests the selected model. Exit status 0 means success, 2 indicates missing permissions and 1 indicates another error. Press `Ctrl+C` to interrupt a task.

The CLI defaults to DeepSeek. For OpenAI use `--provider openai` and `OPENAI_API_KEY`. The CLI does not read the app’s Keychain entries or service preferences. Supply keys through environment variables and keep them out of command arguments.

For OpenRouter, set `OPENROUTER_API_KEY` in the current shell and pass `--provider openrouter`. Omitting `--model` selects `deepseek/deepseek-v4.1-flash`. You can also set `ZEROX_CU_PROVIDER=openrouter` and `ZEROX_CU_MODEL`. Both checks below run locally. Add `--live` to send a test image, which may incur a charge.

```bash
zerox-cu doctor --provider openrouter --json
zerox-cu doctor --provider openrouter --model google/gemini-3.8-flash --json
```

For a custom service use `--provider custom --base-url URL --model ID`, or set `ZEROX_CU_PROVIDER`, `ZEROX_CU_BASE_URL` and `ZEROX_CU_MODEL`. Supply the key through `ZEROX_CU_API_KEY`. If `ZEROX_CU_BASE_URL` is set, change both the URL and key when switching to another endpoint. Replace the model ID and port in this example for a local service without authentication.

```bash
zerox-cu doctor --live --provider custom --base-url http://127.0.0.1:1234/v1 --model vision-model
```

The optional device test `npm run test:macos -- --background` requires CuaDriver with Accessibility access. It uses only a temporary fixture window, checks the frontmost app, pointer position and clipboard change count, and makes no model request. With Screen Recording enabled it also checks virtual pointer movement and window-relative left and right clicks. Run `npm run test:macos -- --web` to test right-click menu selection, input, navigation and follow-up in an isolated window using local pages. Switching apps or moving the pointer during these tests affects the result.

Options include `--thinking off|low|high|max`, `--max-turns 100` and `--timeout 1800` (seconds). Progress goes to stderr and answers to stdout. `--quiet` prints the answer alone. `--verbose` prints scripts, which may include private input. Keep logs private.

</details>

### License

The project code is available under the [MIT License](LICENSE). The app or installer downloads Cua Driver separately. Third-party dependencies and external services have their own licenses or terms.
