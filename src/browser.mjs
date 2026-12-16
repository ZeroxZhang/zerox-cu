import { setTimeout as delay } from 'node:timers/promises';

export function httpUrl(raw, base) {
  const s = String(raw ?? '').trim();
  if (!s) throw new Error('网页地址不能为空。');
  const value = s.match(/^\[[^\]]+\]\((https?:\/\/.+)\)$/i)?.[1] || s;
  const url = new URL(value, base);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('只接受不含登录凭据的 http(s) 网址。');
  }
  return url.href;
}

export function pageSummary(state) {
  const { refs = [], content_refs = [], snapshot = {}, screenshot } = state;
  const actions = refs.filter(x => x.name || x.actions?.some(a => a !== 'pointer')).map(x =>
    [x.ref, x.role, x.name || x.value || '', x.visibility === 'in_viewport' ? '' : x.visibility].join(' ').trim());
  const words = content_refs.filter(x => x.name && !['generic', 'rootwebarea'].includes(x.role)).map(x => x.name);
  return {
    ...state.page, actions, text: words.filter((s, i) => s !== words[i - 1]).join('\n') || state.outline || '',
    ...(snapshot.continuation && { continuation: snapshot.continuation }),
    ...(screenshot && { image: { width: screenshot.width, height: screenshot.height } }),
  };
}

// 过滤不停变化的快照编号，关注导航控件和视口文字本身。
function viewKey(state) {
  const top = (state.refs || []).filter(x => x.visibility === 'in_viewport').slice(0, 18);
  return JSON.stringify([state.page?.url, state.page?.title, top.map(x => [x.role, x.name]),
    (state.content_refs || []).filter(x => x.name).slice(0, 10).map(x => x.name)]);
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
  constructor(url, fast = false) { this.url = httpUrl(url); this.fast = fast; }

  async bind(call, signal, tabId) {
    signal?.throwIfAborted();
    const info = await call('browser_tabs', { tabId });
    this.target = info.target;
    this.shot = null;
    return info.tabs;
  }

  async open(call, signal) {
    if (!this.started) {
      this.target = await call('open_default_browser', { url: this.url });
      this.started = true;
      this.transition = { type: 'open' };
    }
    return this.read({ shot: true }, call, signal);
  }

  async read(options, call, signal) {
    const { shot = false, query, continuation, scope_ref } = options || {};
    const opts = {
      ...this.target, snapshot_format: 'semantic_v2', include_screenshot: Boolean(shot),
      ...(query && { query }), ...(continuation && { continuation }), ...(scope_ref && { scope_ref }),
      ...(shot && { max_image_dimension: 1440, screenshot_format: 'jpeg', screenshot_quality: 86 }),
    };
    const transition = this.transition;
    const full = !query && !continuation && !scope_ref;
    let prior;
    for (let n = 0; ; n++) {
      // 首次确认导航和空白页轮询只读 AX，画面稳定时再截取并裁剪网页。
      const probe = this.fast && full && transition && shot && n === 0;
      const state = await call('get_browser_state', probe ? { ...opts, include_screenshot: false } : opts);
      const key = viewKey(state);
      const empty = !state.page?.url || state.page.url === 'about:blank' || (!state.refs?.length &&
        !state.content_refs?.some(x => x.name && x.role !== 'rootwebarea'));
      const unchanged = transition && transition.previous === key;
      // 地区提示、字体和异步入口可能在首屏完成后挪动点击坐标。
      // 发生导航后等待连续两次读取稳定，只重读页面，不重发导航或点击。
      if (full && n < 5 && (empty || (transition && (prior !== key || (unchanged && n < 3))))) {
        prior = key;
        const pause = this.fast && !unchanged ? [110, 185, 310, 495, 800][n] : 380;
        await delay(pause, undefined, { signal });
        continue;
      }
      this.shot = state.screenshot;
      this.location = state.page?.url;
      this.key = key;
      this.links = new Set((state.refs || []).filter(x => x.role === 'link').map(x => x.ref));
      this.transition = null;
      const summary = pageSummary(state);
      if (full && unchanged) summary.notice = '未观测到导航或首屏变化，先检查是否打开了新标签或出现弹窗，避免重复操作。';
      return summary;
    }
  }

  async invoke(name, arg, call, signal) {
    if (name === 'open') return this.open(call, signal);
    if (!this.started) throw new Error('请先 return await web.open()。');
    if (name === 'tabs') return this.bind(call, signal);
    if (name === 'selectTab') {
      await this.bind(call, signal, arg);
      return this.read({ shot: true }, call, signal);
    }
    if (name === 'read') return this.read(arg, call, signal);
    const target = { ...this.target };
    let result;
    if (name === 'go') {
      const url = httpUrl(arg, this.location || this.url);
      result = await call('browser_navigate', { ...target, url });
    } else if (name === 'click') {
      if (arg?.foreground || (arg?.delivery_mode && arg.delivery_mode !== 'background')) throw new Error('网页任务仅允许后台点击。');
      const pos = typeof arg === 'string' ? { ref: arg } : arg?.ref ? { ref: arg.ref } : toCSS(this.shot, arg || {});
      result = await call('browser_click', { ...target, ...pos, delivery_mode: 'background' });
    } else if (name === 'type') {
      result = await call('browser_type', { ...target, ref: arg.ref, text: arg.text, replace: arg.replace !== false });
    } else if (name === 'scroll') {
      result = await call('browser_pointer', { ...target, action: 'scroll', x: 400, y: 350, delta_y: Number(arg) });
    } else if (name === 'hover') {
      result = await call('browser_pointer', { ...target, action: 'hover', ref: arg });
    } else {
      throw new Error('未知网页操作。');
    }
    const wantsNavigation = name === 'go' || (name === 'type' && arg?.text?.endsWith('\n')) ||
      (name === 'click' && (arg?.x != null || this.links?.has(arg?.ref || arg)));
    this.transition = wantsNavigation ? { type: name, previous: this.key } : null;
    this.shot = null;
    const pause = this.fast ? (wantsNavigation ? 90 : 65) : (wantsNavigation ? 460 : 230);
    await delay(pause, undefined, { signal });
    return { status: result.status, url: result.url, effect: result.effect, dialog: result.dialog };
  }
}
