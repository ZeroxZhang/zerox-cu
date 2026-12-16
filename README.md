<p align="center">
  <img src="assets/zerox-cu.png" width="88" height="88" alt="zerox-cu">
</p>
<h1 align="center">zerox-cu</h1>
<p align="center">
  <a href="#zh">中文</a> · <a href="#en">English</a> · <a href="#demo">演示 / Demo</a> · <a href="LICENSE">MIT</a>
</p>
<p align="center">
  说出任务，让 Mac 操作桌面应用、默认浏览器和 iPhone 镜像。<br>
  Describe a task. Your Mac works through native apps, your default browser and iPhone Mirroring.
</p>

<p align="center">
  <a href="package.json"><img alt="Version 1.2.0" src="https://img.shields.io/badge/version-1.2.0-25272A?style=flat-square"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-218754?style=flat-square"></a>
  <a href="macos/resources/Info.plist"><img alt="macOS 14+" src="https://img.shields.io/badge/macOS-14%2B-25272A?style=flat-square"></a>
  <a href="package.json"><img alt="Node.js 22.19+" src="https://img.shields.io/badge/Node.js-22.19%2B-43474C?style=flat-square"></a>
  <a href="https://github.com/ZeroxZhang/zerox-cu/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/ZeroxZhang/zerox-cu?style=flat-square&amp;color=25272A"></a>
  <a href="https://github.com/ZeroxZhang/zerox-cu/forks"><img alt="GitHub forks" src="https://img.shields.io/github/forks/ZeroxZhang/zerox-cu?style=flat-square&amp;color=43474C"></a>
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

zerox-cu 是一个原生 macOS 应用。用中文描述目标，DeepSeek Flash 通过 Pi Agent 和 Cua Driver 读取界面、操作控件，再核对结果。图形界面和命令行共用一个执行引擎。日常使用只需打开应用。

<a name="speed-zh"></a>

### 从 50.96 秒到 7.37 秒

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

### 从源码运行

准备 macOS 14 或更高版本、Xcode Command Line Tools、Node.js 22.19.0 或更高版本，以及官方 DeepSeek API 密钥。另行安装 [Cua Driver 0.76.3](https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.76.3)，确认应用位于 `/Applications/CuaDriver.app`。使用 iPhone 镜像前，请先在 Mac 上确认可以正常打开并操作镜像。

```bash
git clone https://github.com/ZeroxZhang/zerox-cu.git
cd zerox-cu
npm ci --ignore-scripts
npm test
bash macos/build.sh
open build/zerox-cu.app
```

构建脚本会把 Node.js 和项目依赖打进应用。可以把生成的 `zerox-cu.app` 拖进「应用程序」。再次构建时，已有文件会保留，可用 `bash macos/build.sh build/zerox-cu-new.app` 指定其他输出路径。

> [!WARNING]
> **默认完全访问。** 开始任务后，应用可以直接修改数据，停止任务无法撤销已完成的操作。任务文本、选取的界面内容和目标截图可能发送给 DeepSeek，API 用量由你的账户承担。网页可能沿用已有登录状态。只运行可信任务，涉及提交、发送或付款时请明确要求提前停止，并亲自核对。演示视频的打码是在录制后完成的，运行时不会自动打码。

1. 在「系统设置 → 隐私与安全性」为 **CuaDriver** 开启「辅助功能」。截图和坐标点击还需要「屏幕与系统音频录制」。没有录屏权限时，只能使用辅助功能树（AX）。
2. 打开左下角「环境检查」。可在此输入本次会话使用的官方密钥，退出后失效。自动读取顺序为 `DEEPSEEK_API_KEY`、`~/.dsh/.credentials.yaml`、`~/.pi/agent/auth.json`。应用不改写这些文件。点「测试 API 连接」只会发送一条不含桌面内容的短消息。
3. 选择「桌面应用」，试试「打开计算器，计算 1234 × 5678」。或选择「网页」，填入 `https://www.apple.com.cn` 并输入「找到最新的 MacBook Pro，查看起售价」。点「开始执行」才会实际操作。
4. 右侧可查看计划、执行记录和最近 6 张预览，点「停止任务」可中断。成功后可以直接追问。网页追问会核对原窗口、标签和地址，请保留页面。

网页任务使用 **macOS 的默认浏览器**，在专用窗口操作。无法核实窗口或浏览器不支持所需辅助功能时会停止。只向模型提供任务页面的辅助功能内容和裁剪后的页面截图，无法确认裁剪区域时仅使用文字和控件。

### 执行与复用

新安装默认用「极速」关闭深度思考。「快速」保留轻量推理。「标准」和「深入」保留最近三张截图，适合需要更多上下文的任务。侧栏最多保留本次打开期间的 20 个对话，追问会附带当前对话最近 8 轮的文字摘录。

[SwiftUI 界面](macos/) 通过本机管道接收 AG-UI 事件。Pi Agent 只向模型开放 [`run_script`](src/agent.mjs) 一个工具。模型在 pi-codemode 的 QuickJS 沙箱里编写 JavaScript，把观察、操作和核验放在一起执行。沙箱无法直接访问 Node.js、网络或 API 密钥。长任务用 `plan`、`reflect` 跟踪进展。遇到限流或短暂断线时会退避重试，点击或输入结果不明时先回读，避免重复操作。

<details>
<summary>CodeMode 示例和可复用工具</summary>

在桌面任务的 `run_script` 中，绑定 iPhone 镜像后按名称查找。下面只查找，不点开。

```js
await screen.mirror()
return await screen.scan({ pages: 6, find: "茉莉咖啡" })
```

`screen.read({pid,window_id})` 可绑定指定窗口。`screen.tap(x,y)` 使用最新截图的窗口内像素坐标。`screen.path(["入口","栏目"])` 用于连续导航。历史截图仅在本次任务的内存中复查，`store/load` 同样限本次任务。

有回读记录的操作会被封装成[可复用模板](src/recipes.mjs)。「工具库」能查看已学会的模板。为兼容旧版本，模板保存在 `~/.local/share/flash-cu/tools/`，只记录任务模式和操作类型。每次重新提供窗口、控件和输入。模板不保存截图、页面内容、用户输入或可执行脚本。

</details>

<details>
<summary>可选命令行和诊断</summary>

在项目根目录运行一次，并确保 `~/.local/bin` 位于 `PATH` 中。移动项目后需更新链接。

```bash
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/bin/zerox-cu.mjs" "$HOME/.local/bin/zerox-cu"
zerox-cu doctor
zerox-cu web https://www.apple.com.cn "找到最新的 MacBook Pro，查看起售价"
zerox-cu desktop "打开计算器，计算 1234 × 5678"
zerox-cu tools
```

`doctor` 在本机检查驱动、权限、凭据来源和沙箱，`doctor --live` 额外测试官方 API。退出码 0 表示通过，2 表示缺少部分原生权限，1 表示执行失败。用 `Ctrl+C` 停止任务。

可选参数有 `--thinking off|low|high|max`、`--max-turns 100`、`--timeout 1800`（秒）。默认向 stderr 输出进度，向 stdout 输出答案。`--quiet` 只输出答案，`--verbose` 打印脚本，可能包含私人输入，请勿公开日志。

</details>

### 开源协议

项目代码采用 [MIT 协议](LICENSE)。Cua Driver 需单独安装，第三方依赖及外部服务各自适用其许可或服务条款。

<a name="en"></a>

## English

zerox-cu is a native macOS app. Describe a goal and DeepSeek Flash uses Pi Agent and Cua Driver to inspect the interface, interact with controls and verify the result. The app and CLI share one engine. After setup, you can work entirely in the app.

<a name="speed-en"></a>

### From 50.96 seconds to 7.37 seconds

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

### Run from source

You need macOS 14 or later, Xcode Command Line Tools, Node.js 22.19.0 or later and an official DeepSeek API key. Install [Cua Driver 0.76.3](https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.76.3) separately at `/Applications/CuaDriver.app`. For iPhone tasks, first check that you can use iPhone Mirroring on your Mac.

```bash
git clone https://github.com/ZeroxZhang/zerox-cu.git
cd zerox-cu
npm ci --ignore-scripts
npm test
bash macos/build.sh
open build/zerox-cu.app
```

The build bundles Node.js and the project dependencies. You can drag `zerox-cu.app` into Applications. The build script preserves existing files. For another build, choose a new output path such as `bash macos/build.sh build/zerox-cu-new.app`.

> [!WARNING]
> **Full access is on by default.** Tasks can change app data without per-step confirmation. Stopping a task cannot undo completed actions. DeepSeek may receive task text, selected interface content and target screenshots. API usage is billed to your account. Web tasks may use existing logins. Run only trusted tasks. For submissions, messages or payments, explicitly ask the agent to stop early and verify the result yourself. The demo was redacted after recording. Live tasks do not apply this redaction automatically.

1. In System Settings → Privacy & Security, enable Accessibility for **CuaDriver**. Screenshots and coordinate clicks also require Screen & System Audio Recording. Without recording permission, only the Accessibility (AX) tree is available.
2. Open Environment Check (环境检查) at the bottom left. You can enter a session key that expires when you quit. Automatic discovery checks `DEEPSEEK_API_KEY`, `~/.dsh/.credentials.yaml` and `~/.pi/agent/auth.json` in that order. The app leaves those files unchanged. Test API Connection (测试 API 连接) sends a short message without desktop content.
3. Choose Desktop (桌面应用) and try “Open Calculator and compute 1234 × 5678.” Or choose Web (网页), enter `https://www.apple.com.cn` and ask “Find the latest MacBook Pro and its starting price.” Click Start (开始执行) to run the task.
4. The right pane shows the plan, activity log and six most recent previews. Use Stop (停止任务) to interrupt the task. Ask a follow-up after it finishes. Web follow-ups verify the original window, tab and URL, so leave the page open.

Web tasks run in a dedicated window of **your macOS default browser**. Execution stops if the target cannot be verified or the browser lacks the required accessibility support. The model receives accessibility content from the task page and screenshots cropped to the page. When the crop cannot be verified, it uses text and controls alone.

### Execution and reuse

Fresh installs default to Turbo (极速), which disables extended reasoning. Fast (快速) uses light reasoning. Standard (标准) and Deep (深入) keep the latest three images for tasks needing more context. The sidebar retains up to 20 conversations until you quit. Follow-ups include text excerpts from the last eight exchanges in the current conversation.

The [SwiftUI app](macos/) receives AG-UI events over local pipes. Pi Agent exposes one tool to the model, [`run_script`](src/agent.mjs). The model writes JavaScript in the pi-codemode QuickJS sandbox to combine observation, action and verification. Scripts have no direct access to Node.js, the network or API keys. Long tasks track progress with `plan` and `reflect`. Rate limits and temporary connection errors use backoff. When the outcome of a click or text entry is uncertain, the agent reads the interface again to avoid repeating it.

<details>
<summary>CodeMode example and reusable tools</summary>

This desktop `run_script` example binds iPhone Mirroring and searches by name without opening the result.

```js
await screen.mirror()
return await screen.scan({ pages: 6, find: "茉莉咖啡" })
```

Bind a specific window with `screen.read({pid,window_id})`. `screen.tap(x,y)` uses window-relative pixels from the latest live screenshot. Use `screen.path(["entry","section"])` for a sequence of navigation steps. Historical screenshots for review and `store/load` values are scoped to the current task.

Actions followed by observations become [reusable templates](src/recipes.mjs). The tool library (工具库) lists learned templates. For compatibility, they remain in `~/.local/share/flash-cu/tools/`. They record only the mode and action types. Each call supplies fresh windows, elements and inputs. Templates never store screenshots, page contents, user input or executable scripts.

</details>

<details>
<summary>Optional CLI and diagnostics</summary>

Run these commands from the project root with `~/.local/bin` on your `PATH`. Update the link if you move the project.

```bash
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/bin/zerox-cu.mjs" "$HOME/.local/bin/zerox-cu"
zerox-cu doctor
zerox-cu web https://www.apple.com.cn "Find the latest MacBook Pro and its starting price"
zerox-cu desktop "Open Calculator and compute 1234 × 5678"
zerox-cu tools
```

`doctor` checks the local driver, permissions, credential source and sandbox. `doctor --live` also tests the official API. Exit status 0 means success, 2 indicates missing native permissions and 1 indicates a failure. Press `Ctrl+C` to interrupt a task.

Options include `--thinking off|low|high|max`, `--max-turns 100` and `--timeout 1800` (seconds). Progress goes to stderr and answers to stdout. `--quiet` prints the answer alone. `--verbose` prints scripts, which may include private input. Keep logs private.

</details>

### License

The project code is available under the [MIT License](LICENSE). Install Cua Driver separately. Third-party dependencies and external services have their own licenses or terms.
