import { setTimeout as delay } from 'node:timers/promises';
import { automaticAddress, httpUrl, taskAddress } from './web-start.mjs';
import { PageChangedError, PageUnavailableError } from './web-tabs.mjs';
import { WebProgress } from './web-progress.mjs';
import { clean } from './model.mjs';
export { httpUrl } from './web-start.mjs';

export function pageSummary(state) {
  const { refs = [], content_refs = [], snapshot = {}, screenshot } = state;
  const actions = refs.filter(x => x.name || x.actions?.some(a => a !== 'pointer')).map(x =>
    [x.ref, x.role, x.name || x.value || '', x.visibility === 'in_viewport' ? '' : x.visibility].join(' ').trim());
  const words = content_refs.filter(x => x.name && !['generic', 'rootwebarea'].includes(x.role)).map(x => x.name);
  return {
    ...state.page, ...(state.page?.url && { url: clean(state.page.url) }),
    ...(state.page?.title && { title: clean(state.page.title) }),
    ...(state.hover && { hover: state.hover }),
    ...(state.hoverTargets?.length && { hoverTargets: state.hoverTargets }),
    ...(state.contextMenu && { contextMenu: state.contextMenu }),
    ...(state.notice && { notice: state.notice }),
    ...(state.find && { find: { scope: state.find.scope, matches: state.find.matches, partial: state.find.partial } }),
    ...(state.choices?.length && { choices: state.choices }),
    ...(snapshot.continuation && { continuation: snapshot.continuation }),
    actions, text: words.filter((s, i) => s !== words[i - 1]).join('\n') || state.outline || '',
    ...(screenshot && { image: { width: screenshot.width, height: screenshot.height } }),
  };
}

// 过滤不停变化的快照编号，关注导航控件和视口文字本身。
function viewKey(state) {
  const top = (state.refs || []).filter(x => x.visibility === 'in_viewport').slice(0, 18);
  return JSON.stringify([state.page?.url, state.page?.title, state.page?.inspectorOpen, state.facts?.document,
    state.contextMenu?.kind, state.contextMenu?.items.map(x => x.name), top.map(x => [x.role, x.name]),
    (state.content_refs || []).filter(x => x.name).slice(0, 10).map(x => x.name)]);
}

// 在记录步骤之前识别按键，避免右键被当作左键执行或保存。
export function clickMethod(name, arg) {
  if (!['click', 'rightClick', 'hover'].includes(name)) return name;
  if (arg?.foreground || arg?.foreground_fallback || arg?.locked_input ||
      (arg?.delivery_mode != null && arg.delivery_mode !== 'background')) throw new Error('仅允许后台指针操作。');
  if (name === 'hover') {
    if (arg?.button != null || arg?.scope != null || arg?.target != null) throw new Error('悬停不能指定按键或切换窗口。');
    return name;
  }
  const button = arg?.button ?? (name === 'rightClick' ? 'right' : 'left');
  if (button === 'right') return 'rightClick';
  if (name === 'click' && button === 'left') return 'click';
  throw new Error('鼠标按键无效或冲突，右键请用 rightClick。');
}

export function toCSS(meta, { x, y }) {
  if (!meta || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= meta.width || y >= meta.height) {
    throw new Error('缺少有效截图或坐标超出范围，请先 web.read({shot:true})，按图片像素定位。');
  }
  if (!(meta.pixel_to_css_scale_x > 0) || !(meta.pixel_to_css_scale_y > 0)) throw new Error('截图缺少视口比例，请重新截图。');
  return { x: x * meta.pixel_to_css_scale_x, y: y * meta.pixel_to_css_scale_y };
}

export async function waitWindow(pid, call, signal, initial = []) {
  for (let i = 0; i < 22; i++) {
    const windows = i === 0 && initial.length ? initial : (await call('list_windows', { pid })).windows || [];
    const found = windows.filter(w => w.pid === pid && w.layer === 0 && w.kind !== 'window_sharing_indicator' &&
      w.bounds?.width > 1 && w.bounds?.height > 1 && w.window_id != null)
      .sort((a, b) => Number(b.is_on_screen) - Number(a.is_on_screen) || (b.z_index ?? -1) - (a.z_index ?? -1));
    if (found.length) return { pid, window_id: found[0].window_id };
    await delay(Math.min(150 * (i + 1), 400), undefined, { signal });
  }
  throw new Error('进程 ' + pid + ' 暂无可用窗口。用 list_windows 复查，避免重复启动。');
}

// 网页脚本只见任务标签的语义快照。平台适配器负责把这些动作限定在系统浏览器的任务窗口。
export class Browser {
  constructor(url, fast = false, task = '', attached = false, progress = new WebProgress()) {
    this.attached = attached;
    this.url = attached ? undefined : url ? httpUrl(url) : taskAddress(task);
    this.task = task;
    this.fast = fast;
    this.progress = progress;
    this.choiceLog = [];
  }

  async bind(call, signal, tabId) {
    signal?.throwIfAborted();
    const info = await call('browser_tabs', { tabId });
    this.target = info.target;
    this.shot = null;
    return info.tabs;
  }

  async open(call, signal, arg) {
    if (!this.started) {
      const url = this.attached ? undefined : this.url ?? automaticAddress(arg, this.task);
      this.target = await call('open_default_browser', { url });
      this.url = url;
      this.started = true;
      this.transition = { type: 'open' };
    }
    return this.read({ shot: true }, call, signal);
  }

  async read(options, call, signal) {
    const { query, continuation, scope_ref } = options || {};
    const transition = this.transition;
    const shot = !!(options?.shot || transition);
    const opts = {
      ...this.target, snapshot_format: 'semantic_v2', include_screenshot: Boolean(shot),
      ...(query && { query }), ...(continuation && { continuation }), ...(scope_ref && { scope_ref }),
      ...(shot && { max_image_dimension: 1440, screenshot_format: 'jpeg', screenshot_quality: 86 }),
    };
    const full = !query && !continuation && !scope_ref;
    let prior, priorURL, changes = 0, stableSince = 0;
    const choosing = transition?.choice && transition.status === 'sent';
    const skipped = transition?.choice && !choosing;
    const hovering = transition?.type === 'hover';
    let settling = !!choosing || (hovering && !transition.notice), headerOnly = false, appeared;
    const started = Date.now();
    for (let n = 0; ; n++) {
      // 首次确认导航和空白页轮询只读 AX，画面稳定时再截取并裁剪网页。
      const probe = transition && !transition.notice && !skipped && (n === 0 || settling || headerOnly);
      const state = await call('get_browser_state', probe ? { ...opts, include_screenshot: false } : opts);
      const key = viewKey(state);
      const empty = !state.page?.url || state.page.url === 'about:blank' || (state.emptyDocument ?? (full &&
        !state.refs?.length && !state.content_refs?.some(x => x.name && x.role !== 'rootwebarea')));
      const unchanged = transition && transition.previous === key;
      // 仅有地址、标题不能核实页面。原页有正文但筛选无命中时，emptyDocument 仍为 false。
      const noEvidence = empty && !state.contextMenu && !state.screenshot;
      if (noEvidence && (n >= 24 || Date.now() - started >= 20000)) {
        throw new PageUnavailableError('page_empty', '页面只有标题和地址，未读到正文、控件或有效截图。请检查加载状态和录屏权限。');
      }
      const changedURL = transition && priorURL !== undefined && priorURL !== state.page?.url;
      if (changedURL && ++changes >= 5) {
        throw new PageChangedError('任务页仍在连续跳转，无法核实稳定的落地页。');
      }
      // 单页应用可能先出现通用导航栏与页脚，首屏正文仍为空。短暂等待实际正文，避免返回空壳。
      if (transition?.type === 'open' && state.facts?.headerOnly && n < 5 && Date.now() - started < 2400) {
        headerOnly = true;
        priorURL = state.page.url;
        await delay([200, 350, 500, 650, 750][n], undefined, { signal });
        continue;
      }
      if (headerOnly) {
        headerOnly = false;
        prior = key;
        priorURL = state.page?.url;
        continue;
      }
      // 菜单常在悬停几百毫秒后才挂载到页尾，首屏标题与网址都可能不变。
      // 看到新内容就尽快截取下一帧。有些菜单停留很短，回读期间消失的选项不再提供引用。
      if (hovering && settling) {
        const elapsed = Date.now() - started;
        const { items = [], text = [] } = state.hover || {};
        if (items.length || text.length) appeared = [...new Set([...items.map(i => i.name), ...text])].slice(0, 16);
        settling = n < 7 && elapsed < 2000 && !appeared;
        if (settling) await delay([90, 140, 220, 300, 360, 450, 480][n], undefined, { signal });
        else if (appeared && elapsed < 150) await delay(150 - elapsed, undefined, { signal });
        continue;
      }
      // 选中标志、依赖选项和正文可能分批更新。只轮询原页面，稳定后再取一次截图，绝不重发点击。
      if (choosing && !noEvidence && n < 10 && Date.now() - started < 5500) {
        const elapsed = Date.now() - started;
        if (prior !== key) stableSince = elapsed;
        const locked = this.facts?.disabled && state.facts?.enabled <= this.facts.enabled;
        settling = elapsed - stableSince < 420 || elapsed < (locked ? 2800 : 800);
        if (settling || probe) {
          prior = key;
          priorURL = state.page?.url;
          if (settling) await delay([200, 340, 480, 650][n] ?? 750, undefined, { signal });
          continue;
        }
      } else if (settling && (!noEvidence || n >= 10)) {
        settling = false;
        if (probe) continue;
      }
      // 地区提示、字体和异步入口可能在首屏完成后挪动点击坐标。
      // 发生导航后等待连续两次读取稳定，只重读页面，不重发导航或点击。
      if (noEvidence || changedURL || (n < 5 && ((full && empty && !state.contextMenu) || (state.missingFrame && n < 2) ||
          (transition?.type === 'rightClick' && !state.contextMenu && n < 3) ||
          (transition?.type === 'inspect' && !state.page?.inspectorOpen) ||
          (transition && !hovering && !skipped && (prior !== key || (unchanged && n < 3)))))) {
        prior = key;
        priorURL = state.page?.url;
        if (noEvidence && state.emptyDocument) opts.include_screenshot = true;
        const pause = n >= 5 ? 1000 : this.fast && !unchanged ? [110, 185, 310, 495, 800][n] : 380;
        await delay(pause, undefined, { signal });
        continue;
      }
      this.shot = state.screenshot;
      this.facts = state.facts;
      const before = this.location;
      this.location = state.page?.url;
      this.key = key;
      this.transition = null;
      const summary = pageSummary(state);
      const sameOrigin = before && this.location && new URL(before).origin === new URL(this.location).origin;
      if (!sameOrigin || transition?.type === 'selectTab' || transition?.type === 'go' ||
          (transition && !transition.choice && before !== this.location)) {
        this.choiceLog.length = 0;
        this.initialChoices = undefined;
      }
      if (transition?.type === 'open' && state.facts?.selection) this.initialChoices = state.facts.selection;
      if (transition?.choice && before && this.location) {
        // 回读只使用原窗口完整网页中的唯一状态，不把“已经发送”写成“已经选中”。
        const checked = sameOrigin && transition.observation ? state.observedChoices?.get(transition.observation) ?? null : null;
        summary.lastChoice = { ...transition.choice, status: transition.status, checked, urlChanged: before !== this.location };
        if (choosing && sameOrigin) {
          this.choiceLog.push({ name: clean(summary.lastChoice.name), checked, urlChanged: before !== this.location });
          if (this.choiceLog.length > 8) this.choiceLog.shift();
        }
        if (choosing && prior !== key) summary.notice ??= '页面内容还在更新。核对当前选项和正文，必要时只回读，不要重发点击。';
      }
      this.progress.observe(state, summary, transition);
      // 悬停没有发出或浮层在回读中消失时，上一帧的坐标可能落到底层页面。
      // 在重新取得快照或再次悬停前，拒绝直接跟随的点击，包括已排队的操作。
      this.lostHover = hovering && (!!transition.notice || !summary.hover);
      if (hovering && !summary.hover?.items?.length && !summary.hover?.text?.length) {
        if (appeared && summary.hover) {
          this.lostHover = true;
          summary.hover.disappeared = appeared;
          summary.notice ??= '悬停时出现过新内容，最新画面中已消失。需要选择时重新悬停，不能按原位置点击。';
        } else summary.notice ??= transition.notice || '悬停后未识别到新增控件或文字。请核对最新截图，勿把悬停当成已展开，也不要盲点入口。';
      }
      if (state.contextMenu?.kind === 'browser' && !state.contextMenu.items.length) summary.notice = '已打开浏览器菜单，当前没有可用选项。可用 web.dismissMenu() 关闭菜单。';
      else if (transition?.type === 'rightClick' && !state.contextMenu) summary.notice ??= '右键已发送，暂未识别到菜单。请核对画面和页面内容，不要直接重复点击。';
      else if (transition?.type === 'inspect' && !state.page?.inspectorOpen) summary.notice = '已选择检查，尚未确认开发者工具打开。';
      else if ((full && unchanged) || state.waiting) summary.notice ??= '未观测到导航或首屏变化，先检查是否打开了新标签或出现弹窗，避免重复操作。' +
        (transition?.type === 'click' && !transition.choice ? '如果入口是下拉菜单或隐藏操作，可用 web.hover(最新ref) 核对。' : '');
      const { notice, lastChoice, ...rest } = summary;
      // 只保留核对过程所需的简短记录。旧控件引用不能再次操作。
      const recentClicks = this.choiceLog.map(x => ({ ...x, name: x.name.slice(0, 48) }));
      return { ...(notice && { notice }), ...(lastChoice && { lastChoice }),
        ...(this.initialChoices && { initialChoices: this.initialChoices }),
        ...(recentClicks.length && { recentClicks }), ...rest };
    }
  }

  async invoke(name, arg, call, signal) {
    name = clickMethod(name, arg);
    if (name === 'open') return this.open(call, signal, arg);
    if (!this.started) throw new Error('请先 return await web.open()。');
    if (name === 'tabs') return this.bind(call, signal);
    if (name === 'selectTab') {
      await this.bind(call, signal, arg);
      this.transition = { type: name };
      return this.read({ shot: true }, call, signal);
    }
    if (name === 'read') return this.read(arg, call, signal);
    if (this.lostHover && (name === 'click' || name === 'rightClick')) {
      throw new Error('悬停未发送或浮层已消失，本次点击未发送。请重新悬停或回读页面核对目标。');
    }
    const target = { ...this.target };
    let result;
    if (name === 'go') {
      const url = httpUrl(arg, this.location || this.url);
      result = await call('browser_navigate', { ...target, url });
    } else if (name === 'click' || name === 'rightClick' || name === 'hover') {
      if (arg === '' || (arg?.ref != null && (typeof arg.ref !== 'string' || !arg.ref || arg.x != null || arg.y != null))) {
        throw new Error('请提供一个网页引用或一对截图坐标，不能混用。');
      }
      const pos = typeof arg === 'string' ? { ref: arg } : arg?.ref ? { ref: arg.ref } : toCSS(this.shot, arg || {});
      const method = name === 'hover' ? 'browser_pointer' : name === 'rightClick' ? 'browser_right_click' : 'browser_click';
      result = await call(method, { ...target, ...pos, ...(name === 'hover' && { action: 'hover' }), delivery_mode: 'background' });
    } else if (name === 'dismissMenu') {
      result = await call('browser_dismiss_menu', target);
    } else if (name === 'type') {
      result = await call('browser_type', { ...target, ref: arg.ref, text: arg.text, replace: arg.replace !== false });
    } else if (name === 'scroll') {
      result = await call('browser_pointer', { ...target, action: 'scroll', x: 400, y: 350, delta_y: Number(arg) });
    } else {
      throw new Error('未知网页操作。');
    }
    const wantsNavigation = name === 'go' || name === 'click' || (name === 'type' && arg?.text?.endsWith('\n'));
    const autoRead = name === 'rightClick' || name === 'dismissMenu' || name === 'hover';
    this.transition = autoRead ? { type: name, notice: result.notice } : result.status === 'inspect' ? { type: 'inspect' } :
      wantsNavigation ? { type: name, previous: this.key, status: result.status, choice: result.choice, observation: result.observation } : null;
    this.shot = null;
    const pause = this.fast ? (wantsNavigation ? 90 : 65) : (wantsNavigation ? 460 : 230);
    await delay(pause, undefined, { signal });
    if (autoRead) return this.read({ shot: true }, call, signal);
    return { status: result.status, url: result.url, effect: result.effect, dialog: result.dialog };
  }
}
