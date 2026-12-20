import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { httpUrl } from './web-start.mjs';

export class TransitionError extends Error {}
export class PageChangedError extends TransitionError {}
export class PageUnavailableError extends TransitionError {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
class LockedError extends Error {}

export const mainWindows = (rows, pid) => (rows || []).filter(w => w.pid === pid && w.layer === 0 && w.window_id != null &&
  w.kind !== 'window_sharing_indicator' && w.bounds?.width > 180 && w.bounds?.height > 120);
export const browserControls = state => {
  const web = new Set();
  return state.elements.filter(x => {
    if (x.role === 'AXWebArea' || x.in_web_content || web.has(x.parent_index)) {
      if (x.element_index != null) web.add(x.element_index);
      return false;
    }
    return true;
  });
};
// Chrome 的翻译弹窗和网页上方的其他浮层也有原生 AXTabButton，且父节点可能直接是窗口。
// 只接受位于网页视口外的标签栏（包括侧边栏）。不依赖弹窗语言或工具栏的固定高度。
export function tabsOf(state) {
  const area = pageOf(state)?.frame;
  return browserControls(state).filter(x => {
    if (x.subrole !== 'AXTabButton' && x.role !== 'AXTab') return false;
    const f = x.frame;
    if (!f || !area) return true;
    const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
    return cx < area.x || cx >= area.x + area.w || cy < area.y || cy >= area.y + area.h;
  });
}
export function selectedTab(state, tabs = tabsOf(state)) {
  if (!tabs.length) return 0;
  const active = tabs.filter(t => t.selected || t.value === '1');
  return active.length === 1 ? tabs.indexOf(active[0]) : -1;
}
export const pageOf = state => {
  // 错误页和空白页仍可能带有上一个文档的 HTTP 子树。先确定最外层视口，再检查它自己的协议。
  const roots = state.elements.filter(x => x.role === 'AXWebArea' && !/^devtools:\/\//i.test(x.url) && x.frame?.w > 40 && x.frame?.h > 40);
  if (!roots.length) return;
  const depth = Math.min(...roots.map(y => y.depth ?? 0));
  const top = roots.filter(x => (x.depth ?? 0) === depth);
  if (top.length !== 1) throw new TransitionError('窗口中有多个网页区域，无法唯一确定任务页面。');
  return /^https?:\/\//i.test(top[0].url) ? top[0] : undefined;
};
export const label = x => String(x.label || x.title || x.description || (x.role === 'AXStaticText' ? x.value : '') || '').replace(/\s+/g, ' ').trim();

// Chrome 会把不断变化的内存用量附在标签名后。后台标签通常只有标题，没有网址。
export const tabTitle = x => label(x).replace(/\s+[-–—]\s+(?:内存用量|記憶體用量|memory usage)\s*[-–—:：]\s*[\d.,]+\s*[KMG]B$/i, '');
export const digest = value => createHash('sha256').update(value).digest('hex');
const changed = '所选标签页已关闭、切换或无法唯一确认。请重新选择已打开的标签页。';

// 选取阶段只把标题、站点和用于复核的摘要交给本机界面，不返回正文、完整网址或控件令牌。
export function windowTabs(state, bundle) {
  const tabs = tabsOf(state);
  const current = selectedTab(state, tabs);
  if (current < 0) return [];
  const root = pageOf(state);
  if (!tabs.length && !root) return [];
  const titles = tabs.length ? tabs.map(tabTitle) : [label(root)];
  const counts = new Map();
  for (const title of titles) counts.set(title, (counts.get(title) ?? 0) + 1);
  const windowKey = digest(JSON.stringify([current, titles.length, root?.url ?? titles[current]]));
  const { pid, window_id } = state;
  return titles.flatMap((name, tab) => {
    const item = tabs[tab];
    const selected = current === tab;
    if (!selected && (!item.element_token || item.enabled === false || !name || counts.get(name) !== 1)) return [];
    let href;
    try {
      if (selected || item?.url) href = httpUrl(selected ? root?.url : item.url);
    } catch { return []; }
    const host = href && new URL(href).hostname;
    return [{ bundle, pid, window_id, tab, tabCount: titles.length, active: selected, title: name || host,
      windowKey, ...(href && { host, pageKey: digest(href) }) }];
  });
}

// 查询只按命中项计数，防止控件很多的网页挤掉树末尾的原生标签栏。
export async function readTabStrip(w, call, includeMenus = false) {
  const state = await call('get_window_state', { ...w, tree_format: 'elements', include_screenshot: false,
    query: 'AXRadioButton|AXTab|AXWebArea' + (includeMenus ? '|AXWindow|AXMenu' : ''),
    max_depth: includeMenus ? 22 : 8, max_elements: 2000, timeout_ms: 2500 });
  if (/^screen_locked\b/.test(state.degraded_reason)) throw new LockedError('Mac 已锁屏，请解锁后刷新标签页。');
  if (state.pid !== w.pid || state.window_id !== w.window_id || !Array.isArray(state.elements) || state.truncated) {
    throw new Error(changed);
  }
  return state;
}

// 仅在用户展开选择器时调用，不启动浏览器，不读截图，也不向模型发送标签列表。
export async function listOpenTabs(browser, call, signal) {
  if (browser.pids.length > 1) throw new Error('有多个默认浏览器进程，无法确认目标。请保留一个实例后重试。');
  const [pid] = browser.pids;
  if (!pid) return [];
  const windows = mainWindows((await call('list_windows', { pid })).windows, pid)
    .sort((a, b) => (b.z_index ?? -1) - (a.z_index ?? -1));
  const result = [];
  let failed = false;
  for (const { window_id } of windows) {
    signal?.throwIfAborted();
    try {
      const state = await readTabStrip({ pid, window_id }, call);
      result.push(...windowTabs(state, browser.bundle).sort((a, b) => Number(b.active) - Number(a.active)));
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof LockedError) throw error;
      failed = true;
    }
  }
  if (!result.length && failed) throw new Error('无法读取浏览器标签页，请检查辅助功能权限并展开浏览器窗口。');
  return result;
}

export function validateTabs(tabs) {
  const positive = n => Number.isSafeInteger(n) && n > 0;
  const key = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  if (!Array.isArray(tabs) || !tabs.length || tabs.some(t => !t || !positive(t.pid) || !positive(t.window_id) ||
      !positive(t.tabCount) || !Number.isSafeInteger(t.tab) || t.tab < 0 || t.tab >= t.tabCount ||
      typeof t.bundle !== 'string' || !t.bundle || t.bundle !== tabs[0].bundle || t.pid !== tabs[0].pid ||
      typeof t.active !== 'boolean' || typeof t.title !== 'string' || !t.title || !key(t.windowKey) ||
      (t.pageKey != null && !key(t.pageKey)) || (t.active && !t.pageKey)) ||
      new Set(tabs.map(t => t.window_id + '/' + t.tab)).size !== tabs.length) throw new Error(changed);
  return tabs;
}

// 只点击重新读取的原生标签控件。没有可靠网址时，要求标题在同一窗口内唯一并在切换后与页面对应。
export async function selectExisting(pick, read, click, signal) {
  const before = await read();
  const item = windowTabs(before, pick.bundle).find(t => t.tab === pick.tab);
  if (!item || item.windowKey !== pick.windowKey || item.tabCount !== pick.tabCount ||
      item.active !== pick.active || (item.pageKey && pick.pageKey && item.pageKey !== pick.pageKey) ||
      (!item.active && item.title !== pick.title)) throw new PageChangedError(changed);
  if (item.active) return pageOf(before).url;
  await click(tabsOf(before)[pick.tab].element_token);
  for (let i = 0; i < 9; i++) {
    await delay(i ? 180 : 80, undefined, { signal });
    const state = await read();
    const now = windowTabs(state, pick.bundle).find(t => t.active);
    if (now?.tab !== pick.tab || now.tabCount !== pick.tabCount) continue;
    const root = pageOf(state);
    if (pick.pageKey ? now.pageKey === pick.pageKey :
        now.title === pick.title && (label(root) === pick.title || root.url === pick.title)) return root.url;
  }
  throw new PageChangedError(changed);
}
