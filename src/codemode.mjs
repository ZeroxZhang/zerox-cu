import { CodemodeSandbox } from '@earendil-works/pi-codemode';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { isRead, ActionQueue, retryRead } from './queue.mjs';
import { Browser, clickMethod, waitWindow } from './browser.mjs';
import { WebWindow, RefreshPageError } from './window-web.mjs';
import { checked, choiceRole } from './web-progress.mjs';
import { PageChangedError, PageUnavailableError } from './web-tabs.mjs';
import { defaultBrowser, browserLaunch } from './system.mjs';
import { Screen, screenMethods } from './screen.mjs';
import { clean } from './model.mjs';
import { backgroundArgs } from './input.mjs';
import { checkDelegatedAction } from './delegation.mjs';

const native = [
  'launch_app', 'list_apps', 'list_windows', 'get_window_state', 'click', 'double_click', 'right_click',
  'scroll', 'move_cursor', 'drag', 'press_key', 'hotkey', 'type_text', 'set_value', 'invoke_menu',
  'run_steps', 'verify_state', 'zoom', 'get_screen_size', 'get_guide',
];
const web = ['open', 'go', 'read', 'click', 'rightClick', 'dismissMenu', 'scroll', 'type', 'hover', 'tabs', 'selectTab'];
const observation = new Set(['get_window_state', 'verify_state', 'get_browser_state', 'zoom']);
const clip = (s, limit) => s.length > limit ? s.slice(0, limit) + '\n[已截断，用 query 或在脚本内筛选]' : s;
const encode = value => typeof value === 'string' ? value : JSON.stringify(value);

export function unwrap(result) {
  const body = result.structuredContent;
  const text = (result.content || []).filter(v => v.type === 'text').map(v => v.text).join('\n');
  if (result.isError || body?.refusal || body?.effect === 'refused' || ['refused', 'error', 'failed'].includes(body?.status) || body?.ok === false) {
    throw new Error(clip([body?.refusal?.code, body?.refusal?.message, text || encode(body), body?.hint].filter(Boolean).join(' '), 1800) || 'Cua 拒绝了本次操作。');
  }
  if (body !== undefined) return body;
  try { return JSON.parse(text); } catch { return text; }
}

function compactDescription(tool) {
  if (!tool) throw new Error('当前不可用的工具。');
  return {
    name: tool.name, description: tool.description?.slice(0, 900), required: tool.inputSchema?.required || [],
    params: Object.fromEntries(Object.entries(tool.inputSchema?.properties || {}).map(([key, v]) =>
      [key, v.enum || (v.type + ' ' + (v.description || '').slice(0, 180))])),
  };
}

function nativeArgs(name, raw, canSee) {
  const args = { ...raw };
  if (!canSee && name === 'verify_state') args.include_screenshot = false;
  if (name === 'list_windows' && !args.pid && !args.app) throw new Error('请用 app 或 pid 筛选目标应用。');
  if (name === 'get_window_state') {
    if (!args.pid || !args.window_id) throw new Error('需要 pid 和 window_id，先用 launch_app 或 list_windows。');
    if (!canSee) {
      if (args.include_accessibility_tree === false) throw new Error('录屏未授权，改用 AX 树。');
      args.include_screenshot = false;
    } else if (args.include_screenshot !== false && args.max_image_dimension === undefined) {
      args.max_image_dimension = 1440;
    }
  }
  if (!canSee && (name === 'zoom' || (args.x != null && args.y != null))) {
    throw new Error('没有录屏权限，无法按图点击。请通过 AX element_token 操作。');
  }
  if (args.scope === 'desktop' || args.target?.kind === 'desktop') throw new Error('请使用目标窗口和窗口内坐标。');
  if (args.screenshot_out_file || args.debug_image_out) throw new Error('截图由内存直接返回。');
  return args;
}

function saveWrites(store, writes) {
  for (const name of writes.delete) delete store[name];
  for (const [name, val] of Object.entries(writes.set)) store[name] = val;
}

export class CodeMode {
  queue = new ActionQueue(4);
  store = Object.create(null);
  session = 'zerox-' + randomUUID().slice(0, 8);
  stats = { scripts: 0, calls: 0, images: 0, reads: 0, actions: 0, failures: 0 };
  observed = false;
  pendingVerification = false;
  uncertainWrite = false;
  plan = [];
  reflection = '';
  recent = [];
  traces = [];
  constructor({ driver, url, resume, mode = url || resume ? 'web' : 'desktop', task, canSee = true, recipes,
    log = () => {}, verbose = false, emit, checkpoint, recovery, webOptions = {}, fast = false, vision, inputCheck, delegation }) {
    this.delegation = delegation;
    this.driver = driver;
    this.inputCheck = inputCheck;
    this.mode = mode;
    if (mode === 'web') {
      this.webWindow = new WebWindow({ canSee, fast, emit, resume, checkpoint, recovery, ...webOptions });
      this.browser = new Browser(resume?.href ?? url, fast, task, !!this.webWindow.picks, this.webWindow.progress);
    } else if (mode === 'desktop') {
      if (canSee) this.screen = new Screen(vision);
      if (delegation) this.pendingWindows = new Set();
    } else throw new Error('不支持的任务模式。');
    this.canSee = canSee;
    this.fast = fast;
    this.resolve = webOptions.resolve || defaultBrowser;
    this.registeredBrowsers = webOptions.registeredBrowsers;
    this.webLock = Promise.resolve();
    this.recipes = recipes;
    this.log = log;
    this.verbose = verbose;
    this.emit = emit;
    this.checkpoint = checkpoint;
    this.recovery = recovery;
    this.plan = recovery?.plan ?? [];
  }

  close() { this.screen?.close(); this.inputCheck?.close(); }

  get tool() {
    return {
      name: 'run_script', label: 'PTC CodeMode', executionMode: 'sequential',
      description: '唯一操作入口。Pi CodeMode async JS 函数体，await 调用并 return 证据，截图自动附上。' +
        (this.delegation?.readOnly ? '本次只读，不能发送悬停、点击或输入操作。' :
          this.browser ? '网页悬停展开用 return await web.hover(ref) 或 web.hover({x,y})，核对 hover.items 和截图。网页右键用 return await web.rightClick(ref) 或 web.rightClick({x,y})，回读 contextMenu。' :
          '窗口右键用 await cua("right_click",{...w,element_token})，再回读窗口。') +
        (this.compare ? '列表比较一次 return await screen.scan({pages:屏数})，未绑定窗口则同时填 pid、window_id。' :
          this.visualPlan === 'find' ? '在列表中查找用 return await screen.scan({pid,window_id,find:"完整名称"})。用户要求打开条目时一并加 open:true。' : ''),
      parameters: {
        type: 'object', properties: { script: { type: 'string', minLength: 1, maxLength: 24000 } },
        required: ['script'], additionalProperties: false,
      },
      execute: (_id, { script }, signal) => this.execute(script, signal),
    };
  }

  async execute(script, signal = new AbortController().signal) {
    signal?.throwIfAborted();
    if (this.blocked) throw new Error(this.blocked);
    const number = ++this.stats.scripts;
    const checking = this.recovery && !this.observed;
    const trace = [], calls = [], frames = new Map(), operations = [], webNotes = [];
    let pageTitle, pageHost, scanned, reviewScreen, scanIndex, menuMessage, menuEvidence;
    const start = Date.now();
    this.emit?.({ type: 'step', number });
    this.log(number + ' run_script' + (this.verbose ? ' ' + clean(JSON.stringify({ script })) : ''));
    let count = 0;
    let failed = false;
    let refreshedPage = false;
    const allowed = this.browser ? [] : native.filter(n => this.driver.catalog.has(n) &&
      (!this.delegation?.readOnly || ['list_windows', 'list_apps', 'get_window_state', 'get_guide'].includes(n)));

    const dispatch = async (name, args, subSignal) => {
      subSignal.throwIfAborted();
      if (++count > 80) throw new Error('每段脚本最多 80 次底层调用，请分批继续。');
      args = backgroundArgs(name, args, this.canSee);
      if (this.driver.catalog.get(name)?.inputSchema?.properties?.session) args = { ...args, session: this.session };
      const write = !isRead(name);
      return this.queue.run(name, args, subSignal, async () => {
        if (this.blocked) throw new Error(this.blocked);
        if (write && checking && !this.webWindow) {
          throw new Error('继续任务时请先读取目标窗口，核对上次的操作结果。');
        }
        if (this.reviewing && write) throw new Error('当前查看历史截图，请先回读实际窗口，再执行操作。');
        if (write && this.uncertainWrite) throw new Error('上一次操作结果不确定，请先回读目标界面，避免重复输入。');
        const targetPID = name === 'launch_app' ? this.webWindow?.browser?.pids?.[0] : args.target?.pid ?? args.pid;
        if (write && targetPID && this.inputCheck) {
          try { await this.inputCheck.check(targetPID, subSignal); }
          catch (error) {
            subSignal.throwIfAborted();
            this.blocked = error.message;
            throw error;
          }
          subSignal.throwIfAborted();
        }
        calls.push(name);
        this.emit?.({ type: 'action', number, name, ...(scanIndex && { scanned: scanIndex }), ...(this.webWindow && { operation: operations.at(-1) }) });
        this.stats.calls++;
        if (write) {
          this.stats.actions++;
          if (!this.pendingVerification) this.checkpoint?.({ number, pending: true });
          this.pendingVerification = true;
          const target = args.target ?? args;
          if (this.pendingWindows) {
            // 写入串行执行。未拿到启动 PID 之前，任何窗口都不能替代这次启动的回读。
            this.pendingWindows.add(name === 'launch_app' ? 'launch' : target.pid + '/' + target.window_id);
          } else this.expected = { pid: target.pid, window_id: target.window_id, tab_id: target.tab_id };
          // 同一脚本中操作前的截图不可充当操作后的依据。
          if (target.tab_id || target.window_id) frames.delete(target.tab_id || (target.pid + '/' + target.window_id));
          else frames.clear();
        } else this.stats.reads++;
        let raw;
        try {
          const data = await retryRead(name, async () => {
            raw = name === 'window_hover' ? await this.inputCheck.hover(args, subSignal) :
              await this.driver.call(name, args, subSignal);
            const body = raw.structuredContent;
            if (write && (body?.self_activation_suppressed === false || body?.route === 'global_input' || body?.user_disturbance ||
                body?.delivery?.mode === 'foreground' || body?.refusal?.code === 'user_busy' || body?.error?.code === 'user_busy')) {
              this.blocked = '目标应用正在使用或无法保持后台操作，已停止。请核对当前窗口。';
              throw new Error(this.blocked);
            }
            if (/^screen_locked\b/.test(raw.structuredContent?.degraded_reason)) throw new Error('screen_locked');
            const data = unwrap(raw);
            if (['app_unresponsive', 'ax_app_launching'].includes(data?.degraded_reason)) {
              throw new Error(data.degraded_reason);
            }
            return data;
          }, subSignal, this.log);
          const frame = this.canSee && raw.content?.find(item => item.type === 'image' && /^(image\/png|image\/jpeg|image\/webp)$/.test(item.mimeType));
          const ref = args.tab_id || (args.pid + '/' + args.window_id);
          // 网页模式的原始整窗内容只传给受信任的本地适配器，严禁直接进入工具结果。
          if (this.webWindow) return { data, frame };
          if (name === 'get_window_state' && ((data?.pid != null && data.pid !== args.pid) ||
              (data?.window_id != null && data.window_id !== args.window_id) || data?.degraded_reason === 'screen_locked')) {
            frames.delete(ref);
            throw new Error('无法核验原窗口，未使用返回的画面。');
          }
          if (frame && data?.screenshot_frame_valid !== false) {
            frames.delete(ref);
            frames.set(ref, { type: 'image', data: frame.data, mimeType: frame.mimeType });
          }
          if (name === 'launch_app' && this.pendingWindows) {
            if (!Number.isSafeInteger(data?.pid) || data.pid <= 0) throw new Error('启动后无法确定应用进程。');
            this.pendingWindows.delete('launch');
            this.pendingWindows.add(data.pid + '/*');
          } else if (name === 'launch_app' && data.pid) this.expected = { pid: data.pid };
          const observing = this.pendingWindows ? name === 'get_window_state' : observation.has(name);
          if (observing && data?.mode !== 'bind' && ((frame && data?.screenshot_frame_valid !== false) || data?.tree_markdown ||
            data?.elements?.length || data?.page?.url || data?.verified || (typeof data === 'string' && data.length))) {
            this.observed = true;
            if (name === 'get_window_state' && frame && this.reviewing &&
                (this.reviewing === ref || (this.screenBusy && this.screen?.window?.window_id === args.window_id && this.screen.window.pid === args.pid))) {
              this.reviewing = undefined;
              reviewScreen = undefined;
            }
            const expected = this.expected || {};
            if (this.pendingWindows) {
              this.pendingWindows.delete(args.pid + '/' + args.window_id);
              this.pendingWindows.delete(args.pid + '/*');
            }
            const matches = this.pendingWindows ? !this.pendingWindows.size :
              (!expected.tab_id || expected.tab_id === args.tab_id) &&
              (!expected.pid || expected.pid === args.pid) && (!expected.window_id || expected.window_id === args.window_id);
            if (matches) {
              if (this.pendingVerification) this.checkpoint?.({ number, pending: false });
              this.pendingVerification = false;
              this.uncertainWrite = false;
            }
          }
          return data;
        } catch (e) {
          failed = true;
          if (name === 'launch_app' && this.pendingWindows?.has('launch')) {
            this.uncertainWrite = true;
            this.blocked = '启动应用后无法确认目标进程，已停止。请核对实际窗口，勿重复启动。';
          }
          if (write && /\b(minimized_or_hidden_window|user_busy)\b/i.test(e.message)) {
            this.blocked = /minimized_or_hidden_window/i.test(e.message) ?
              '目标窗口已最小化或隐藏，后台输入被拒绝。请展开目标窗口后重试，可以让其他窗口挡在前面。' :
              '你正在操作目标应用，已停止输入。请核对窗口后再继续。';
            throw new Error(this.blocked);
          }
          if (/\bscreen_locked\b/i.test(e.message) || raw?.structuredContent?.refusal?.reason === 'screen_locked') {
            frames.clear();
            this.blocked = 'Mac 已锁屏或正在显示屏幕保护程序，已停止操作。解锁后请检查当前进度再继续。';
            throw new Error(this.blocked);
          }
          if (write && !raw) this.uncertainWrite = true;
          throw new Error(name + ' ' + clean(e.message) + (write ? '。先回读实际状态，切勿直接重放。' : ''));
        }
      });
    };

    const act = async (name, arg, subSignal, inScreen = false) => {
      const call = (method, params) => dispatch(method, params, subSignal);
      const choose = this.browser && name === 'choose';
      if (choose) name = 'click';
      checkDelegatedAction(this.delegation, !!this.browser, name, arg, process.ppid);
      if (this.browser) name = clickMethod(name, arg);
      else if (name === 'click' && arg?.button === 'right' && allowed.includes('right_click')) {
        name = 'right_click';
        arg = { ...arg };
        delete arg.button;
      }
      trace.push(name);
      if (this.browser) {
        if (!web.includes(name)) throw new Error('请用 web.open/read/click/rightClick 等网页方法。');
        if (checking && !['open', 'read', 'tabs'].includes(name)) throw new Error('继续任务的首轮仅核对当前页面，请先返回回读结果。');
        // 同一个浏览器窗口的读写必须串行，旧的 AX token 会在下一次读取时失效。
        const job = this.webLock.then(async () => {
          if (choose) {
            const node = typeof arg === 'string' && this.webWindow.refs.get(arg);
            if (!node || choiceRole(node) !== 'radio' || checked(node) == null) {
              throw new Error('web.choose 只接收最新 choices 中状态明确的单选项 ref。本次未点击。');
            }
          }
          if (refreshedPage && !['open', 'read', 'tabs'].includes(name)) {
            throw new Error('网页已更新，本轮剩余操作未发送。核对新快照后再用下一段脚本操作。');
          }
          if (this.browser.transition && !['open', 'read', 'tabs', 'selectTab'].includes(name)) {
            throw new Error('上次操作尚未核实，请先 web.read() 核对结果。');
          }
          const isResume = name === 'open' && !this.browser.started && this.webWindow.resume;
          const isPick = name === 'open' && !this.browser.started && this.browser.attached;
          const isSearch = name === 'open' && !this.browser.url && !this.browser.attached && typeof arg?.search === 'string';
          // 只向模型交付稳定读取的最后一帧。导航过程中遇到错误时，早先的画面不能作为成功证明。
          let snapshot;
          const capture = (frame, lease, title, stamp) => { snapshot = { frame, lease, title, stamp }; };
          const invoke = (method, params) => this.webWindow.perform(method, params, call, subSignal, capture);
          const commit = () => {
            if (!snapshot) return;
            const { frame, lease, title, stamp } = snapshot;
            snapshot = undefined;
            const prior = this.webWindow.lease;
            if (prior && (prior.href !== lease.href || prior.pid !== lease.pid ||
                prior.window_id !== lease.window_id || prior.tab !== lease.tab)) {
              frames.clear();
              menuEvidence = menuMessage = undefined;
              refreshedPage = true;
            }
            this.webWindow.commitRead(lease, stamp);
            this.browser.target = this.webWindow.target();
            this.observed = true;
            this.pendingVerification = this.uncertainWrite = false;
            pageTitle = clean(title || '').slice(0, 110);
            pageHost = new URL(lease.href).hostname;
            const ref = lease.pid + '/' + lease.window_id;
            if (frame) frames.set(ref, frame);
            this.checkpoint?.({ number, lease, pending: false, preview: frame?.data });
          };
          // 点击后模型有时先列出标签。先复核跳转，再按更新后的任务范围返回列表。
          if (['tabs', 'selectTab'].includes(name) && (this.browser.transition || this.webWindow.following)) {
            operations.push('read');
            await this.browser.read({ shot: true }, invoke, subSignal);
            commit();
          }
          operations.push(isResume ? 'resume' : isPick ? 'attach' : isSearch ? 'search' : name === 'read' && arg?.query ? 'find' :
            name === 'open' && this.browser.started ? 'read' : name);
          if (name === 'read' && (this.webWindow.following || this.webWindow.hover)) arg = { ...arg, shot: true };
          let result;
          try {
            result = await this.browser.invoke(name, arg, invoke, subSignal);
            if (choose) {
              // 选择和回读共用同一个串行任务，其他排队的读取不能取走这次选择的结果。
              trace.push('read');
              operations.push('read');
              const { actions, ...page } = await this.browser.read({ shot: true }, invoke, subSignal);
              result = page;
            }
          } catch (error) {
            if (!(error instanceof RefreshPageError)) throw error;
            // 新画面在脚本返回后才会交给模型。即使脚本捕获错误，也不能让排队中的旧坐标落在新页面上。
            refreshedPage = true;
            operations.push('read');
            const page = await this.browser.read({ shot: true }, invoke, subSignal);
            commit();
            if (name === 'read') return { ...page, notice: '网页已更新，原范围或分页已失效。已从新页面开头重新读取。' };
            if (name === 'tabs') return this.browser.invoke(name, arg, invoke, subSignal);
            failed = true;
            throw new Error('网页在操作前更新，本次操作未发送。已回读新页面，请按新内容重新定位，勿复用旧引用或坐标。\n' +
              clip(encode(page), 6000));
          }
          commit();
          if (name === 'open' && result.initialChoices && operations.at(-1) !== 'read') {
            const { total, selected, unknown, partial } = result.initialChoices;
            webNotes.push('首次读到 ' + total + ' 个选项，已选 ' + selected + ' 个' +
              (unknown ? '，状态未知 ' + unknown + ' 个' : '') + (partial ? '（部分页面）' : ''));
          }
          if (result.lastChoice) {
            const { name: option, status, checked } = result.lastChoice;
            const outcome = checked == null ? '未核实选中状态' : checked ? '回读已选中' : '回读未选中';
            const action = status === 'already_selected' ? '已选，跳过' : status === 'unchanged_choice' ? '未生效，跳过重复点击' : '点击';
            webNotes.push(action + '「' + clean(option).slice(0, 38) + '」 · ' + outcome);
          }
          if (result.find) {
            webNotes.push((result.find.repeated ? '重复查找，' : '') + '匹配 ' + result.find.matches +
              ' 项' + (result.find.partial ? '（部分内容）' : ''));
          }
          if (result.status === 'skipped' && name === 'scroll') webNotes.push('已跳过重复滚动');
          menuEvidence = undefined;
          if (result.contextMenu || name === 'rightClick') {
            const menu = result.contextMenu;
            menuMessage = menu ? (menu.kind === 'browser' ? '浏览器菜单' : '网页菜单') +
              (menu.items.length ? ' · ' + menu.items.length + ' 个可用选项' : ' · 暂无可用选项') : '暂未识别到右键菜单';
            menuEvidence = { contextMenu: menu, notice: result.notice };
          } else if (name === 'hover') {
            const { items = [], text = [] } = result.hover || {};
            const points = items.filter(item => item.kind === 'text').length;
            const changes = [items.length > points && (items.length - points) + ' 个控件',
              points && points + ' 个文字定位点'].filter(Boolean);
            menuMessage = changes.length ? '悬停后新增 ' + changes.join('和') :
              text.length ? '悬停后出现新文字' : result.notice || '悬停后未识别到新增内容';
            menuEvidence = { hover: result.hover, notice: result.notice };
          } else if (name === 'dismissMenu') menuMessage = result.notice ? '未确认菜单关闭' : '右键菜单已关闭';
          else if (result.inspectorOpen && operations.includes('click')) menuMessage = '已检测到开发者工具';
          if (name === 'rightClick' || name === 'dismissMenu' || name === 'hover') {
            trace.push('read');
            operations.push('read');
          }
          return result;
        }).catch(error => {
          if (error instanceof PageChangedError || error instanceof PageUnavailableError) {
            this.blocked = error.message;
            this.checkpoint?.({ number, webIssue: error.code ?? 'page_changed',
              ...(!this.webWindow.isolated && { needsSelection: true }) });
          }
          throw error;
        });
        this.webLock = job.catch(() => {});
        return job;
      }
      if (!allowed.includes(name)) throw new Error('未提供该能力，请用 ALL_TOOLS 查询可用工具。');
      if (!inScreen && this.screenBusy) throw new Error('请先 await 当前屏幕操作，再执行其他命令。');
      const args = nativeArgs(name, arg, this.canSee);
      if (!inScreen && (!isRead(name) || name === 'get_window_state' || name === 'zoom')) this.screen?.invalidate();
      // 纯图像列表有时由模型直接循环 cua("drag")。只收紧默认的纵向滑动，不改指定时长、拖放或其他应用的手势。
      if (this.fast && ['find', 'compare'].includes(this.visualPlan) && !inScreen && args.pid && args.window_id &&
          !args.target && !args.from_zoom && args.delivery_mode !== 'foreground' && !args.modifier &&
          (!this.screen?.window || (this.screen.window.pid === args.pid && this.screen.window.window_id === args.window_id))) {
        const schema = this.driver.catalog.get(name)?.inputSchema?.properties;
        const swipe = name === 'drag' && (args.button ?? 'left') === 'left' && args.duration_ms == null &&
          args.steps == null && [args.from_x, args.to_x, args.from_y, args.to_y].every(Number.isFinite) &&
          Math.abs(args.from_y - args.to_y) >= 150 && Math.abs(args.to_x - args.from_x) <= 24;
        if (swipe && schema?.duration_ms && schema?.steps) {
          args.duration_ms = 115;
          args.steps = 7;
        }
        if ((swipe || name === 'scroll') && schema?.post_action_wait) args.post_action_wait ??= 'none';
      }
      if (this.fast && name === 'get_window_state' && args.include_screenshot !== false && !args.screenshot_format &&
          this.driver.catalog.get(name)?.inputSchema?.properties?.screenshot_format) {
        args.screenshot_format = 'jpeg';
        args.screenshot_quality ??= 86;
      }
      if (name === 'launch_app' && browserLaunch(args, this.registeredBrowsers)) {
        const href = args.urls?.find?.(s => /^https?:\/\//i.test(s));
        const browser = await this.resolve(href || 'https://example.com', subSignal);
        delete args.name;
        delete args.additional_arguments;
        delete args.creates_new_application_instance;
        delete args.webkit_inspector_port;
        args.bundle_id = browser.bundle;
        this.emit?.({ type: 'browser', name: browser.name, bundle: browser.bundle });
      }
      const data = await call(name, args);
      if (name === 'launch_app' && data.pid) {
        try {
          const target = await waitWindow(data.pid, call, subSignal, data.windows);
          const window = data.windows?.find(w => w.window_id === target.window_id) || target;
          return { pid: data.pid, name: data.name, bundle_id: data.bundle_id, windows: [window], ...target };
        } catch (e) {
          subSignal.throwIfAborted();
          return { ...data, hint: e.message };
        }
      }
      return data;
    };

    const reuse = (id, args, ctx) => this.recipes.use(this.mode, id, args, (name, input) => act(name, input, ctx.signal));
    const globals = [
      { name: 'sleep', execute: (ms, ctx) => delay(Math.min(10000, Math.max(0, Number(ms))), null, { signal: ctx.signal }) },
      { name: 'plan', execute: steps => {
        if (!Array.isArray(steps) || !steps.length || steps.some(s => typeof s !== 'string')) throw new Error('plan 需要字符串数组。');
        this.plan = steps.slice(0, 16).map(s => clean(s).slice(0, 240));
        this.emit?.({ type: 'plan', steps: this.plan });
        return this.plan;
      } },
      { name: 'reflect', execute: status => {
        if (typeof status !== 'string') throw new Error('reflect 需要一句进度摘要。');
        this.reflection = clean(status).slice(0, 750);
        this.checkpoint?.({ number, message: this.reflection });
        return this.reflection;
      } },
      { name: 'recipes', execute: () => this.recipes?.list(this.mode) || [] },
      { name: 'reuse', spread: true, execute: ([id, args], ctx) => reuse(id, args, ctx) },
    ];
    if (this.browser) {
      if (!this.delegation?.readOnly) globals.push({ name: 'web.choose', execute: (ref, ctx) => act('choose', ref, ctx.signal) });
      for (const name of web) {
        if (name === 'click' || name === 'rightClick' || name === 'hover') {
          globals.push({ name: 'web.' + name, spread: true, execute: (args, ctx) => {
            let [target, options] = args;
            if (args.length > 1) {
              if (args.length === 2 && typeof target === 'number' && typeof options === 'number') {
                target = { x: target, y: options };
              } else if (args.length === 2 && typeof target === 'string' && options && typeof options === 'object') {
                target = { ...options, ref: target };
              } else throw new Error('请传入单个 ref 或 {x,y} 网页坐标。');
            }
            return act(name, target, ctx.signal);
          } });
        } else globals.push({ name: 'web.' + name, execute: (arg, ctx) => act(name, arg, ctx.signal) });
      }
    } else {
      globals.push({ name: 'cua', spread: true, execute: ([name, args = {}], ctx) => act(name, args, ctx.signal) });
      if (this.screen) for (const method of screenMethods) {
        globals.push({ name: 'screen.' + method, spread: true, execute: async (args, ctx) => {
          if (this.screenBusy) throw new Error('同一屏幕的操作必须按顺序 await。');
          this.screenBusy = true;
          try {
            const value = await this.screen.invoke(method, args, {
              signal: ctx.signal, compare: this.compare, limit: this.scanLimit,
              call: (name, params) => {
                // 截图缺失时不能误取上一帧，尤其是 OCR 二次定位。
                if (name === 'get_window_state') frames.delete(params.pid + '/' + params.window_id);
                return act(name, params, ctx.signal, true);
              },
              frame: w => frames.get(w.pid + '/' + w.window_id),
              progress: index => {
                scanIndex = index;
                this.emit?.({ type: 'phase', message: '正在本机识别第 ' + index + ' 屏' });
              },
              review: (w, index, frame) => {
                const ref = w.pid + '/' + w.window_id;
                this.reviewing = ref;
                reviewScreen = index;
                frames.delete(ref);
                frames.set(ref, frame);
              },
            });
            if (method === 'scan') scanned = (scanned || 0) + (value.scanned || 0);
            return value;
          } finally { this.screenBusy = false; scanIndex = undefined; }
        } });
      }
      globals.push({ name: 'schema', execute: name => compactDescription(allowed.includes(name) && this.driver.catalog.get(name)) });
    }
    const tools = allowed.map(name => ({
      name, description: this.driver.catalog.get(name).description?.split('\n')[0]?.slice(0, 110),
      execute: (args, ctx) => act(name, args, ctx.signal),
    }));
    for (const recipe of this.recipes?.list(this.mode) || []) {
      tools.push({ name: recipe.id, description: recipe.steps.join(' → ') + ' → 回读。参数 {inputs,read?,target?}',
        execute: (args, ctx) => reuse(recipe.id, args, ctx) });
    }
    const sandbox = new CodemodeSandbox({
      globals, tools,
      timeoutMs: 90_000, memoryLimitBytes: 64 * 1024 ** 2,
    });
    let res;
    try {
      res = await sandbox.execute(script, { store: this.store, signal });
    } finally {
      await sandbox.close();
    }
    signal?.throwIfAborted();
    const parts = res.output.filter(x => x.type === 'text').map(x => x.text);
    if (res.ok) {
      saveWrites(this.store, res.storeWrites);
      if (res.value !== undefined) parts.push(encode(res.value));
      if (!parts.length && menuEvidence) parts.push(encode(menuEvidence));
      // 脚本只发出了导航时，也要把落地页的画面和文字带回本轮。回读失败绝不重发写操作。
      if (!failed && ((this.browser?.transition && ['go', 'click', 'type'].includes(trace.at(-1))) ||
          (this.browser?.progress.scroll && trace.at(-1) === 'scroll'))) {
        try {
          const page = await act('read', { shot: true }, signal);
          parts.push('操作后回读 ' + encode(page));
        } catch (error) {
          signal.throwIfAborted();
          failed = true;
          parts.unshift('操作已发送，回读未完成。' + clean(error.message) + ' 请先检查页面，不要重放。');
        }
      }
    } else {
      this.stats.failures++;
      parts.unshift('脚本失败 ' + clean(res.error.message).replace(/。$/, '') + '。保留前面可能已发生的操作，检查状态后再继续。');
    }
    const images = this.blocked ? [] : [...frames.values()].slice(-3);
    this.stats.images += images.length;
    if (res.ok && !failed && trace.length) this.traces.push(...trace);
    if (failed || !res.ok) this.traces.push('break');
    const text = clip(clean(parts.join('\n') || (calls.length ? '已调用 ' + calls.join(', ') : '脚本没有返回值。')), 16000);
    const details = { calls, elapsed: Date.now() - start, images: images.length, failed: !res.ok || failed,
      ...(scanned && { scanned }), ...(reviewScreen && { reviewScreen }) };
    const message = [menuMessage, ...webNotes].filter(Boolean).join(' · ').slice(0, 320);
    this.emit?.({ type: 'observed', number, ...details, ...(this.webWindow && { operations, pageTitle, pageHost }),
      ...(message && { message }),
      preview: this.webWindow && this.checkpoint ? undefined : images.at(-1)?.data });
    this.recent.push(details);
    if (this.recent.length > 6) this.recent.shift();
    this.log('  ' + (calls.join(' → ') || '本地脚本') + (images.length ? '  ·  ' + images.length + ' 张截图' : '') +
      '  ·  ' + details.elapsed + ' ms' + (res.ok ? '' : '  ·  ' + clip(clean(res.error.message), 170)));
    return { content: [{ type: 'text', text }, ...images], details, isError: !res.ok };
  }

  async learn() {
    if (!this.recipes) return;
    const observed = this.browser ? 'read' : 'get_window_state';
    let chunk = [];
    for (const name of this.traces) {
      chunk.push(name);
      if (name === observed) {
        const id = await this.recipes.learn(this.mode, chunk);
        if (id) this.log('已封装 ' + id);
        chunk = [];
      }
      if (name === 'break') chunk = [];
    }
  }
}
