import { setTimeout as delay } from 'node:timers/promises';
import { httpUrl, waitWindow } from './browser.mjs';
import { cropPage, defaultBrowser, pageRect } from './system.mjs';
import { backgroundBundle, backgroundTitle, openBackgroundWindow } from './background-web.mjs';
import { chromeWindow, windowHover } from './input.mjs';
import { clean } from './model.mjs';
import { ContextMenu, pageMenuItems, popupMenus } from './web-menu.mjs';
import { HoverChanges } from './web-hover.mjs';
import { checked, choiceRole, folded, inView, pageFacts, WebProgress } from './web-progress.mjs';
import { mainWindows, browserControls, tabsOf, selectedTab, pageOf, label, tabTitle, windowTabs,
  readTabStrip, selectExisting, validateTabs, digest, TransitionError, PageChangedError, PageUnavailableError } from './web-tabs.mjs';

const wait = (ms, signal) => delay(ms, undefined, { signal });
const pause = (signal, ms = 170) => wait(ms, signal);
const sameSite = (a, b) => new URL(a).hostname.replace(/^www\./, '') === new URL(b).hostname.replace(/^www\./, '');
const stripKey = titles => digest(JSON.stringify(titles));
const pageLoadTimeout = 20000;
const chromeStartTimeout = 60000;
const routeLifetime = 60000;

// 区分网页尚未交给辅助功能、浏览器错误页和窗口归属变化，不把地址栏内容当成网页。
function unavailable(state) {
  const areas = state.elements.filter(x => x.role === 'AXWebArea');
  if (areas.some(x => /^(?:chrome-error:|about:(?:neterror|certerror)|webkit-error:)/i.test(x.url))) {
    return new PageUnavailableError('browser_error_page', '浏览器显示加载错误页，请检查网址、网络或证书。');
  }
  if (areas.some(x => /^(?:about:blank|chrome:\/\/newtab)/i.test(x.url))) {
    return new PageUnavailableError('page_load_timeout', '任务标签仍停留在空白页，请检查网址和网络连接。');
  }
  return new PageUnavailableError('page_unavailable', !areas.length ?
    '浏览器尚未提供可读取的网页区域，请检查任务窗口是否正常显示、网页是否加载完成。' :
    '任务窗口没有可核实的 HTTP(S) 网页或网页区域不可见，请检查地址和窗口。');
}

// 仅在发出动作之前抛出。调用方先回读新页面，不能使用原来的引用、表单内容或坐标重放动作。
export class RefreshPageError extends Error {}

// 同源筛选、锚点和商品选配可能在首屏稳定后再次改址。不同栏目或只同域名不足以确认。
function relatedAddress(route, to) {
  const a = new URL(route.href), b = new URL(to);
  if (a.origin !== b.origin) return false;
  if (a.pathname === b.pathname) return true;
  if (!route.interacted) return false;
  const parts = s => s.pathname.split('/').filter(Boolean);
  const left = parts(a), right = parts(b);
  // 允许在同一条具体路径上增减选项，或在至少三级相同的目录下更换最后一段。
  const count = Math.min(left.length, right.length);
  if (count >= 2 && Math.abs(left.length - right.length) <= 1 && left.slice(0, count).every((part, i) => part === right[i])) return true;
  // 不把同模板的不同记录编号视作商品选项。跨同级路径需要稳定的正文标题。
  return !!route.stamp.heading && count >= 4 && left.length === right.length &&
    left.slice(0, -1).every((part, i) => part === right[i]);
}

function pageStamp(root, tabs, nodes, forChoice = false) {
  const title = label(root);
  // 缺少网页标题时，选项仍需比较标签栏、正文标题与控件。普通导航保持原有要求。
  if (!title && !forChoice) return;
  // 仅保存少量本地摘要，避免依靠相同标题接入不同内容。动态文字和控件编号不参与比较。
  const heading = nodes.find(x => x.role === 'AXHeading' && label(x));
  const text = !heading && nodes.find(x => x.role === 'AXStaticText' && label(x));
  const controls = nodes.filter(x => x.role !== 'AXLink' && actionable.has(x.role) && label(x))
    .slice(0, 48).map(fingerprint);
  return {
    key: digest(JSON.stringify([title, root.automation_id, tabs.map(tabTitle)])),
    heading: heading && digest(fingerprint(heading)),
    text: text ? digest(fingerprint(text)) : undefined,
    controls: controls.length ? digest(JSON.stringify(controls)) : undefined,
  };
}

function matchesPage(old, current) {
  if (!old || !current || old.key !== current.key) return false;
  // 公共导航链接不能证明是同一条记录。优先对照正文标题，缺少标题时要求非链接控件组完全一致。
  if (old.heading || current.heading) return !!old.heading && old.heading === current.heading;
  return !!old.controls && old.controls === current.controls && old.text === current.text;
}

function sameChoicePage(old, current) {
  return !!old && !!current && old.key === current.key && old.heading === current.heading;
}

function choiceStamp(root, strip, nodes) {
  const tabs = tabsOf(strip);
  const active = tabs[selectedTab(strip, tabs)];
  return pageStamp(root, active ? [active] : [], nodes, true);
}

// 只接收操作后唯一新增且已激活的标签。去掉它应能还原原标签栏，不能把原有的其他标签接入任务。
function isChildTab(action, tabs, active) {
  if (!action?.strip || tabs.length !== action.count + 1 ||
      (active !== action.tab + 1 && active !== tabs.length - 1)) return false;
  return action.strip === stripKey(tabs.filter((_, i) => i !== active).map(tabTitle));
}

function addressField(state) {
  const page = pageOf(state);
  // 新建窗口时焦点也可能在起始页或侧栏。只接受唯一、可识别的浏览器地址栏。
  const candidates = browserControls(state).filter(item =>
    !item.protected && item.enabled !== false && item.subrole !== 'AXSecureTextField' && item.element_token &&
    /^(AXTextField|AXComboBox|AXSearchField)$/.test(item.role) &&
    (!page || item.frame && item.frame.y + item.frame.h <= page.frame.y + 1));
  const named = candidates.filter(item => /地址|网址|網址|智能搜索|智慧型搜尋|address|omnibox|location|smart search|urlbar|urlfield|アドレス|搜尋或輸入/i
    .test([label(item), item.automation_id].join(' ')));
  if (named.length === 1) return named[0];
}

// 冷启动时 Chrome 可能早已显示标题和地址，但尚未提供网页树。地址栏仅用于判断是否值得继续
// 等待，不能用于确认页面、交付内容或授权操作。任何输出仍须经过 pageOf 和 validate。
function waitingForChromePage(state, expected) {
  const tabs = tabsOf(state);
  if (tabs.length !== 1 || selectedTab(state, tabs) !== 0) return false;
  const address = addressField(state);
  if (typeof address?.value !== 'string' || !address.value.trim()) return false;
  try {
    const target = new URL(expected);
    const shown = address.value.trim();
    const current = new URL(/^https?:\/\//i.test(shown) ? shown : target.protocol + '//' + shown);
    return !current.username && !current.password && current.protocol === target.protocol &&
      current.port === target.port && sameSite(current, target) &&
      current.pathname.replace(/\/$/, '') === target.pathname.replace(/\/$/, '');
  } catch { return false; }
}

const fingerprint = x => JSON.stringify([x.role, label(x), x.url, x.automation_id]);
const section = node => node.role === 'AXHeading' || (node.role === 'AXRadioGroup' && !!label(node));
const choiceKey = (node, heading, owner) => JSON.stringify([owner, heading, fingerprint(node)]);

// AX 序号是临时的。用所属分组的层次和稳定标识核对同名选项，避免切换记录后误选。
function groupOwners(nodes) {
  const owners = new Map();
  for (const node of nodes) {
    if (node.element_index == null) continue;
    const parent = owners.get(node.parent_index);
    const id = node.automation_id || label(node);
    const group = id && (node.role === 'AXRadioGroup' || node.role === 'AXGroup');
    owners.set(node.element_index, group ? digest(JSON.stringify([parent, node.role, id])) : parent);
  }
  return owners;
}

// 选择后有的商店把「容量 + 货币差价」改成「容量」。此键只供只读核验，不能用于定位或发送点击。
function observationKey(node, heading, owner) {
  const name = label(node);
  const base = heading && choiceRole(node) === 'radio' ?
    name.replace(/\s+[+−-]\s*(?:\p{Sc}|RMB|CNY|USD|HKD|EUR|GBP|CAD|AUD|JPY|INR)\s*\d[\d,.]*$/u, '') : name;
  return digest(JSON.stringify([owner, heading, choiceRole(node), base, node.url, node.automation_id]));
}

// 仅对完整网页中前后都唯一、同标题下的同名单选项容忍序号平移。歧义项不能靠首个匹配恢复。
function choiceAnchors(nodes) {
  let heading = '';
  const headings = new Map(), unique = new Map(), observed = new Map();
  const owners = groupOwners(nodes);
  for (const node of nodes) {
    if (section(node)) heading = label(node);
    if (!choiceRole(node)) continue;
    headings.set(node, heading);
    if (!label(node)) continue;
    const owner = owners.get(node.parent_index);
    const observation = observationKey(node, heading, owner);
    observed.set(observation, observed.has(observation) ? null : checked(node));
    const key = choiceKey(node, heading, owner);
    unique.set(key, unique.has(key) ? null : node);
  }
  return { headings, owners, unique, observed };
}

const geometry = x => x && [x.x, x.y, x.w ?? x.width, x.h ?? x.height].join(',');
const actionable = new Set(['AXLink', 'AXButton', 'AXTextField', 'AXTextArea', 'AXMenuButton', 'AXPopUpButton',
  'AXCheckBox', 'AXRadioButton', 'AXComboBox', 'AXSlider', 'AXDisclosureTriangle', 'AXMenuItem']);
const control = node => actionable.has(node.role) && !!node.element_token && node.enabled !== false;
const roleName = x => ({ AXTextArea: 'textbox', AXTextField: 'textbox' })[x.role] || x.role.slice(2).toLowerCase();

// 只读取选定 AXWebArea 的后代。工具栏、侧栏、其他标签和自动填充弹层都不属于这个子树。
export function contentOf(state, page) {
  const members = new Set([page.element_index]);
  const nodes = [];
  for (const item of state.elements) {
    if (item === page || !members.has(item.parent_index) || item.subrole === 'AXSecureTextField' || item.protected) continue;
    if (item.element_index != null) members.add(item.element_index);
    nodes.push(item);
  }
  for (const item of state.observations || []) {
    if (members.has(item.parent_index) && item.in_web_content && !item.protected && item.subrole !== 'AXSecureTextField') nodes.push(item);
  }
  return nodes;
}

// 先搜索完整标签，再取命中附近的原文。不能用截短后的展示名判定整页无结果。
function excerpt(text, needles, limit) {
  const prefix = text.slice(0, limit);
  if (!needles.length || text.length <= limit || needles.some(key => folded(prefix).includes(key))) return prefix;
  const full = folded(text);
  const hit = needles.find(key => full.includes(key));
  if (!hit) return prefix;
  const start = Math.max(0, full.indexOf(hit) - Math.max(0, Math.min(60, limit - hit.length - 1)));
  let offset = 0, position = 0;
  for (const char of text) {
    if (position >= start) break;
    position += folded(char).length;
    offset += char.length;
  }
  return '…' + text.slice(offset, offset + limit - 1);
}

export function describePage(state, page, options, generation, nodes = contentOf(state, page)) {
  const needles = [...new Set(String(options.query || '').split('|').map(folded).filter(Boolean))];
  const refs = [], words = [], index = new Map(), choices = [], hits = [], hoverTargets = [];
  const start = Math.max(0, parseInt(options.continuation, 10) || 0);
  const scoped = new Set(options.scope == null ? [] : [options.scope]);
  let seen = 0, more, heading = '', group, choiceSize = 0;
  for (const [position, node] of nodes.entries()) {
    if (options.scope != null && node.element_index !== options.scope && !scoped.has(node.parent_index)) continue;
    if (node.element_index != null) scoped.add(node.element_index);
    const text = clean(label(node));
    const role = choiceRole(node);
    if (section(node)) {
      heading = text;
      group = undefined;
    }
    const target = control(node);
    const readable = text && (node.role === 'AXStaticText' || node.role === 'AXHeading' || node.role === 'AXImage' || target || role);
    if (!target && !readable) continue;
    if (needles.length) {
      const terms = [text, clean(node.url || ''), role ? heading : ''].map(folded);
      if (!needles.some(k => terms.some(term => term.includes(k)))) continue;
    }
    if (seen < start) { seen++; continue; }
    if (seen - start >= 390 || choiceSize > 5400) { more = String(seen); break; }
    seen++;
    const name = excerpt(text, needles, 420);
    const groupName = role && excerpt(heading, needles, 120);
    if (needles.length) hits.push([position, heading, fingerprint(node), name, groupName, role && checked(node)]);
    let ref;
    if (target) {
      ref = 'p' + generation + ':' + node.element_index;
      refs.push({ ref, role: roleName(node), name: name || roleName(node), visibility: inView(node, page.frame) ? 'in_viewport' : 'offscreen' });
      index.set(ref, node);
    } else if (needles.length && !role && name && node.enabled !== false && inView(node, page.frame) && hoverTargets.length < 24) {
      // 卡片、表格行或导航标题可能只有可见文字，没有可点击的 AX 令牌。
      const hoverRef = 'h' + generation + ':' + position;
      hoverTargets.push({ name: name.slice(0, 160), ref: hoverRef });
      index.set(hoverRef, node);
    }
    if (role && name) {
      if (group?.role !== role) {
        group = { heading: groupName, role, options: [] };
        choices.push(group);
      }
      group.options.push({ name, checked: checked(node), ...(ref && { ref }), ...(node.enabled === false && { disabled: true }) });
      choiceSize += name.length + 60;
    }
    if (readable) words.push({ role: roleName(node), name });
  }
  const find = needles.length && {
    key: digest(JSON.stringify(needles.sort())), result: digest(JSON.stringify(hits)),
    scope: options.scope == null ? 'document' : 'control', matches: Math.max(0, seen - start),
    partial: !!(state.truncated || more || start),
  };
  return { index, snapshot: { continuation: more }, refs, content_refs: words, choices, find, hoverTargets,
    facts: pageFacts(state, page, nodes) };
}

// 适配网页操作到已有系统浏览器的专用窗口。所有与应用的交互仍然由传入的 CodeMode 调用完成。
export class WebWindow {
  constructor({ resolve = defaultBrowser, crop = cropPage, canSee = true, fast = false, resume, emit, picks, checkpoint, recovery,
    isolated = false, launch = openBackgroundWindow, primeChrome } = {}) {
    this.resolve = resolve;
    this.primeChrome = primeChrome;
    this.isolated = isolated;
    this.launch = launch;
    this.crop = crop;
    this.canSee = canSee;
    this.fast = fast;
    this.resume = resume;
    this.menu = ContextMenu.resume(resume?.menu);
    this.checkpoint = checkpoint;
    this.resumeIsolated = isolated && resume && recovery;
    if (picks || resume?.tabs) {
      if (isolated || (picks && resume)) throw new Error('已打开的标签页不能与独立窗口或其他对话混用。');
      this.picks = validateTabs(resume?.tabs ?? picks);
    }
    this.emit = emit;
    this.generation = 0;
    this.tabCount = 1;
    this.refs = new Map();
    this.progress = new WebProgress();
    this.tab = 0;
  }

  async state(call, shot = false, limit = 2000, menuTarget = false) {
    const w = this.w;
    const read = () => call('get_window_state', { ...w, tree_format: 'elements', max_elements: limit,
      timeout_ms: 2500, include_screenshot: !!shot && this.canSee, ...(shot && this.canSee &&
      { max_image_dimension: 1600, screenshot_format: 'png' }) });
    // 大网页可能只返回半截标签栏。先核对完整标签栏，再读正文，保证操作使用最后一次读取的控件令牌。
    for (let attempt = 0; attempt < 3; attempt++) {
      const strip = this.largePage ? await this.tabStrip(w, call, !!this.menu) : null;
      // 长页面可能在菜单中途被截断。点菜单时仅用含标签栏与菜单的最新一次查询，防止后读正文使令牌失效。
      if (strip && menuTarget) return { state: strip, strip };
      const { data, frame } = await read();
      if (!Array.isArray(data?.elements) || data.pid !== w.pid || data.window_id !== w.window_id) {
        throw new Error('无法验证任务窗口，请检查浏览器窗口是否仍在运行。');
      }
      if (this.isolated && (data.window_title !== backgroundTitle ||
          !browserControls(data).some(x => x.role === 'AXTextField' && x.automation_id === 'zerox-cu.address'))) {
        throw new Error('无法核对独立后台窗口，未继续操作。');
      }
      this.largePage = !this.isolated && !!data.truncated;
      if (!this.largePage) return { state: data, frame, strip: data };
      // 点击后页面可能恰好更新。只重读，绝不为此重放操作。
      if (strip?.ui_tree_revision != null && strip.ui_tree_revision === data.ui_tree_revision &&
          pageOf(strip)?.url === pageOf(data)?.url) return { state: data, frame, strip };
    }
    throw new TransitionError('读取时页面发生变化，请重新读取后再操作。');
  }

  tabStrip(w, call, includeMenus = false) {
    return readTabStrip(w, async (name, args) => (await call(name, args)).data, includeMenus);
  }

  async windows(pid, call) {
    const { data } = await call('list_windows', { pid });
    return mainWindows(data.windows, pid);
  }

  get chrome() { return this.browser?.bundle.toLowerCase() === 'com.google.chrome'; }

  async newWindow(url, pid, before, call, signal) {
    // Chrome 的启动请求会转交已有实例，返回的进程可能马上退出。只接收原进程唯一新增的窗口。
    if (this.chrome) await call('launch_app', chromeWindow(url));
    else {
      const origin = before.sort((a,b) => Number(b.is_on_screen) - Number(a.is_on_screen) || (b.z_index ?? 0) - (a.z_index ?? 0))[0];
      await call('hotkey', { pid, window_id: origin.window_id, keys: ['cmd', 'n'], delivery_mode: 'background' });
    }
    for (let n = 0; n < 18; n++) {
      await wait(this.fast ? [35, 85, 160][n] ?? 235 : n ? 200 : 350, signal);
      const added = (await this.windows(pid, call)).filter(w =>
        (w.is_on_screen !== false || w.z_index != null) && !before.some(old => old.window_id === w.window_id));
      if (added.length > 1) throw new Error('有多个新窗口，无法确认任务归属，已停止。');
      if (added.length === 1) return { pid, window_id: added[0].window_id };
    }
    throw new Error('默认浏览器没有创建可验证的任务窗口。已保留原有页面。');
  }

  async open(url, call, signal) {
    if (this.opened) return this.target();
    if (this.attempted) throw new Error('本次已尝试打开浏览器。请勿重复创建窗口，请检查任务页面。');
    this.attempted = true;
    if (this.resume && (this.resume.bundle === backgroundBundle) !== this.isolated) {
      throw new Error('不能在不同浏览器模式之间转移对话，请新建任务。');
    }
    const browser = this.isolated ?
      { name: '独立后台窗口', bundle: backgroundBundle, pids: this.resume ? [this.resume.pid] : [] } :
      await this.resolve(this.picks ? 'https://example.com/' : url, signal);
    this.browser = browser;
    if (!this.isolated) this.emit?.({ type: 'browser', name: browser.name, bundle: browser.bundle });
    if (browser.pids.length > 1) throw new Error('存在多个默认浏览器进程，无法唯一绑定。请保留目标实例后重试。');
    const pid = browser.pids[0];
    const before = pid ? await this.windows(pid, call) : [];
    if (this.resume) {
      const last = this.resume;
      if (this.picks) {
        this.pickIndex = this.picks.findIndex(p => p.active && p.window_id === last.window_id &&
          p.pid === last.pid && p.bundle === last.bundle && p.tab === last.tab && p.tabCount === last.tabCount &&
          p.pageKey === digest(last.href));
        if (this.pickIndex < 0) throw new Error('未能核对上次选中的标签页。请重新选择。');
      }
      if (last.bundle !== browser.bundle || last.pid !== pid ||
          !before.some(w => w.window_id === last.window_id && (!this.isolated || w.title === backgroundTitle))) {
        throw new PageChangedError(this.isolated ? '独立后台窗口已关闭，请编辑任务重新打开。' :
          '上次的浏览器窗口已关闭或浏览器已更换。请重新选择任务页面。');
      }
      this.w = { pid, window_id: last.window_id };
      // 在首次读取得到完整、稳定的页面后统一复核。等待加载时不改变上一次的绑定。
      this.location = last.href;
      this.tab = last.tab;
      this.tabCount = last.tabCount;
    } else if (this.picks) {
      await this.useExisting(0, before, call, signal);
    } else if (this.isolated) {
      this.w = await this.launch(url, signal);
      this.initial = this.expected = url;
    } else if (before.length || (pid && this.chrome)) {
      // 新建本进程内的一扇任务窗口，绝不读取原窗口的树或图片，也不接管原来的标签。
      this.w = await this.newWindow(url, pid, before, call, signal);
      if (this.chrome) this.initial = this.expected = url;
      else {
        const { strip } = await this.state(call, false, 400);
        if (tabsOf(strip).length > 1) throw new Error('新窗口包含多个标签，无法安全定位任务。');
        await this.navigate(url, call, signal);
      }
    } else {
      const { data } = await call('launch_app', { bundle_id: browser.bundle, urls: [url] });
      if (!data.pid || data.bundle_id?.toLowerCase() !== browser.bundle.toLowerCase()) throw new Error('系统默认浏览器启动后身份不匹配。');
      const soleWindow = rows => {
        const found = mainWindows(rows, data.pid).filter(w => w.is_on_screen !== false || w.z_index != null);
        if (found.length > 1) throw new Error('默认浏览器启动后有多个窗口，无法确认任务归属。未读取其他页面。');
        return found;
      };
      const scan = async () => ({ windows: soleWindow(await this.windows(data.pid, call)) });
      this.w = await waitWindow(data.pid, scan, signal, soleWindow(data.windows));
      this.initial = url;
      this.expected = url;
    }
    if (this.isolated) this.emit?.({ type: 'browser', name: browser.name, bundle: browser.bundle, pid: this.w.pid });
    this.opened = true;
    return this.target();
  }

  // 模型只能使用选择列表中的相对编号，不能用浏览器里的真实序号访问其他标签。
  target() { return { target_id: this.w.window_id, tab_id: 'tab-' + ((this.pickIndex ?? this.tab) + 1) }; }

  async useExisting(index, windows, call, signal) {
    const pick = this.picks[index];
    if (pick.bundle !== this.browser.bundle || !windows.some(w => w.pid === pick.pid && w.window_id === pick.window_id)) {
      throw new PageChangedError('所选窗口已关闭或默认浏览器已更换，请重新选择标签页。');
    }
    const w = { pid: pick.pid, window_id: pick.window_id };
    const href = await selectExisting(pick, () => this.tabStrip(w, call),
      token => call('click', { ...w, element_token: token, delivery_mode: 'background' }), signal);
    this.w = w;
    this.pickIndex = index;
    this.tab = pick.tab;
    this.tabCount = pick.tabCount;
    this.location = href;
    this.menu = undefined;
    this.hover = undefined;
    this.navigation = undefined;
    this.largePage = false;
    this.rect = undefined;
    this.refs.clear();
  }

  async navigate(url, call, signal) {
    const address = httpUrl(url);
    const w = { ...this.w, delivery_mode: 'background' };
    // 不使用 ⌘L。直接操作已确认的地址栏，并用回读后的新 token 提交。
    let { state: before, strip } = await this.state(call, false, 500);
    if (this.fast && !addressField(before) && selectedTab(strip) === this.tab && tabsOf(strip).length <= this.tabCount) {
      await pause(signal, 85);
      ({ state: before, strip } = await this.state(call, false, 500));
    }
    const field = addressField(before);
    if (!field || selectedTab(strip) !== this.tab || tabsOf(strip).length > this.tabCount) {
      throw new Error('无法确认默认浏览器的地址栏，未输入网址。');
    }
    await call('set_value', { ...this.w, element_token: field.element_token, value: address });
    if (!this.fast) await pause(signal, 120);
    let verified;
    for (let n = 0; n < 4; n++) {
      const { state, strip } = await this.state(call, false, 500);
      if (selectedTab(strip) !== this.tab || tabsOf(strip).length > this.tabCount) break;
      const current = addressField(state);
      try {
        if (current && new URL(current.value).href === address) {
          verified = this.isolated ? browserControls(state).find(x => x.role === 'AXButton' &&
            x.automation_id === 'zerox-cu.go' && x.enabled !== false)?.element_token : current.element_token;
          break;
        }
      } catch { /* 地址可能仍在加载。 */ }
      if (n < 3) await pause(signal, 120);
    }
    if (!verified) throw new Error('无法确认地址栏中的网址，未按回车。请检查任务窗口。');
    if (this.isolated) await call('click', { ...w, element_token: verified });
    else await call('press_key', { ...w, element_token: verified, key: 'return' });
    this.priorAddress = this.location ?? pageOf(before)?.url;
    this.expected = address;
    this.expectedSeen = true;
    this.rect = undefined;
    this.refs.clear();
    await wait(this.fast ? 60 : 550, signal);
  }

  // 只在任务自己的点击、提交之后开启跟踪。标签标题只在适配器内比较，不进入日志、模型或续跑数据。
  follow(strip, link) {
    const titles = tabsOf(strip).map(tabTitle);
    this.route = undefined;
    this.navigation = { until: Date.now() + 15000, routeUntil: Date.now() + routeLifetime, tab: this.tab, count: this.tabCount,
      strip: titles.length ? stripKey(titles) : undefined, link: /^https?:\/\//i.test(link) ? link : undefined };
  }

  get following() { return this.navigation?.until > Date.now(); }

  guardChoice(owner, sent) {
    this.navigation = this.route = undefined;
    this.choiceRoute = { owner, stamp: this.choices.stamp, href: this.location, interacted: sent,
      until: sent ? Date.now() + routeLifetime : undefined };
  }

  async clickPage(strip, link, input, call) {
    let address;
    try { if (link) address = httpUrl(link, this.location); } catch { /* 脚本按钮无可验证的目标网址。 */ }
    const before = address && !this.isolated ? await this.windows(this.w.pid, call) : [];
    await call('click', { ...this.w, ...input, delivery_mode: 'background' });
    this.follow(strip, address);
    if (address && this.lease) {
      // 点击与回读之间也可能中止。只保存目标和原标签栏的摘要，继续时必须重新匹配，不能重放点击。
      const hop = { target: digest(address), strip: this.navigation.strip, expires: Date.now() + 120000 };
      const { menu, ...page } = this.lease;
      this.checkpoint?.({ lease: { ...page, hop }, pending: true });
    }
    if (before.some(w => w.window_id === this.w.window_id)) this.navigation.windows = before.map(w => w.window_id);
  }

  // 有的站点把链接交给新窗口。仅检查同一进程内唯一新增窗口的标签栏，网址必须与刚点击的链接完全一致。
  async checkPopup(call) {
    const { windows, link } = this.navigation;
    if (!windows) return false;
    const pid = this.w.pid;
    const added = (await this.windows(pid, call)).filter(w => !windows.includes(w.window_id));
    if (added.length !== 1) return false;
    const w = { pid, window_id: added[0].window_id };
    const strip = await this.tabStrip(w, call);
    const current = windowTabs(strip, this.browser.bundle).find(t => t.active);
    if (current?.tabCount !== 1 || current.pageKey !== digest(link)) return false;
    this.w = w;
    this.location = link;
    this.tab = 0;
    this.tabCount = 1;
    this.navigation = undefined;
    this.largePage = false;
    this.refs.clear();
    this.rect = undefined;
    if (this.picks) {
      this.pickIndex = this.picks.length;
      this.picks = [...this.picks, current];
    }
    return true;
  }

  validate(strip, root, reading = false, state = strip) {
    if (!root) throw unavailable(strip);
    const href = httpUrl(root.url);
    const tabs = tabsOf(strip), tab = selectedTab(strip, tabs), tabCount = Math.max(1, tabs.length);
    if (tab < 0) throw new PageChangedError('未能确认唯一的任务标签页，请检查当前页面。');
    // 延长等待只为原网址保留。即使中间一帧命中过，也不能把下一帧其他页面交给脚本。
    const startup = this.chromeStart;
    if (startup?.extended && (this.w !== startup.window || tabs.length !== 1 || tab !== 0 || href !== startup.href)) {
      throw new PageChangedError('等待 Chrome 加载期间目标已改变，未读取其他页面。请重新选择任务页面。');
    }
    // 新启动的系统浏览器可能恢复私人页面。首次须见到目标站点，或已通过地址栏验证提交了该网址。
    if (reading && this.expected === href) this.expectedSeen = true;
    const verified = this.isolated || this.expectedSeen;
    if (this.initial && (tabCount > 1 || (!verified && !sameSite(this.initial, href)))) {
      throw new TransitionError('默认浏览器启动时恢复了其他页面，无法唯一验证目标。已停止。');
    }
    const hop = !this.lease && this.resume?.hop;
    const reconnect = hop?.expires > Date.now() && hop.target === digest(href);
    // 点击后若已回读到原页面，只接受被点链接的精确目标。按域名猜测会误接入其他标签内容。
    const followsLink = this.following && (!this.navigation.settled || href === this.location || this.navigation.link === href);
    const action = reading && (followsLink ? this.navigation :
      reconnect ? { tab: this.tab, count: this.tabCount, strip: hop.strip, sawLink: true } : undefined);
    const child = isChildTab(action, tabs, tab);
    if (!child && (tabCount !== this.tabCount || tab !== this.tab)) {
      throw new PageChangedError('任务窗口的标签已被切换。请重新选择标签页继续。');
    }
    // 选项只授权回读原页面，不继承普通链接的跨页或新标签许可。每次探测都与点击前的状态核对。
    const choiceNodes = this.choiceRoute && contentOf(state, root);
    const currentChoice = this.choiceRoute && choiceStamp(root, strip, choiceNodes);
    if (this.choiceRoute) {
      if (this.lease?.pid !== this.w.pid || this.lease?.window_id !== this.w.window_id || child ||
          (!this.choiceRoute.interacted && href !== this.choiceRoute.href) ||
          (this.choiceRoute.owner && !new Set(groupOwners(choiceNodes).values()).has(this.choiceRoute.owner)) ||
          !sameChoicePage(this.choiceRoute.stamp, currentChoice)) {
        throw new PageChangedError('选项操作后无法核实原任务页面，已停止回读。请核对页面后继续。');
      }
    }
    if (child) {
      // 新标签的标题先于网页树更新。此时 AX 可能仍返回上一页，不能把它记作新页或向模型交付。
      if (action.link) {
        const title = tabTitle(tabs[tab]);
        const link = new URL(action.link);
        const path = link.host.replace(/^www\./, '') + link.pathname;
        if (title.replace(/^https?:\/\//, '').replace(/^www\./, '').startsWith(path)) action.sawLink = true;
        if (sameSite(action.link, href) && href !== this.location) action.sawLink = true;
      }
      if (href === this.location && href !== action.link && !reconnect) throw new TransitionError('新标签正在加载，请稍后读取。');
      if (this.picks && !action.sawLink) throw new PageChangedError('无法核对新标签的来源，请选择目标标签页继续。');
    }
    if (this.location && href !== this.location && !action && !this.expected && !(reading && !this.lease && this.resumeIsolated)) {
      const route = this.choiceRoute ?? this.route;
      if (!route || route.until <= Date.now() || this.lease?.window_id !== this.w.window_id ||
          !relatedAddress(route, href) || !matchesPage(route.stamp, currentChoice ?? pageStamp(root, tabs, contentOf(state, root)))) {
        throw new PageChangedError(this.isolated ? '任务页面的地址已改变，请核对独立窗口后继续。' :
          '任务标签的地址已改变。请重新选择标签页继续。');
      }
      if (!reading) throw new RefreshPageError();
    }
    if (!reading && this.location !== href) throw new Error('页面已更新，先重新读取后再操作。');
    if (this.expected && !verified && !sameSite(this.expected, href)) throw new TransitionError('跳转后的站点与目标不同，未读取该页面。');
    if (this.expected && this.expected !== this.priorAddress && href === this.priorAddress) {
      throw new TransitionError('地址栏已提交，但目标网页尚未加载。请等候后再读取，避免重复跳转。');
    }

    const lease = { ...this.w, href, bundle: this.browser.bundle, tab, tabCount };
    if (this.picks) {
      const current = windowTabs(strip, this.browser.bundle).find(t => t.active);
      if (!current || current.tab !== tab) throw new TransitionError('无法确认当前选中的标签页，已停止。');
      // 原有相对编号保持不变；只把经核对的新页追加到任务范围，其他窗口保持原样。
      lease.tabs = this.picks.map((p, i) => {
        if (p.window_id !== current.window_id) return p;
        if (!child && i === this.pickIndex) return current;
        return { ...p, tab: child && p.tab >= tab ? p.tab + 1 : p.tab, tabCount, windowKey: current.windowKey, active: false };
      });
      if (child) lease.tabs.push(current);
    }
    return lease;
  }

  // 探测时不改变当前绑定，连续读取得到稳定结果后一次性更新窗口、标签、地址和可继续的页面。
  commitRead(lease, stamp) {
    const moved = this.location !== lease.href || this.tab !== lease.tab || this.tabCount !== lease.tabCount;
    if (lease.menu) this.menu?.confirm(lease.menu);
    this.lease = lease;
    this.location = lease.href;
    this.tab = lease.tab;
    this.tabCount = lease.tabCount;
    if (lease.tabs) {
      this.picks = lease.tabs;
      this.pickIndex = lease.tabs.findIndex(t => t.window_id === lease.window_id && t.tab === lease.tab);
    }
    // 只在本轮新建的专用窗口或本轮刚刚操作过的页面短时跟踪，不凭历史 URL 接管新页面。
    // 有明确目标的链接独占跳转许可。不能让普通页面改址规则接管未命中链接的请求。
    const until = this.choiceRoute?.until ?? (this.following && !this.navigation.link ? this.navigation.routeUntil : undefined);
    this.choiceRoute = undefined;
    if (!this.picks && stamp && lease.tabCount === 1 && (this.expected || until)) {
      this.route = { stamp, href: lease.href, interacted: !!until, until: until ?? Date.now() + routeLifetime };
    } else if (this.route?.stamp.key !== stamp?.key || lease.tabCount !== 1) this.route = undefined;
    if (moved || !this.following || !this.navigation.link) this.navigation = undefined;
    else this.navigation.settled = true;
    this.openingChrome = false;
    this.chromeStart = undefined;
    this.expectedSeen = false;
    this.expected = this.priorAddress = this.initial = undefined;
  }

  async snapshot(options, call, signal, accept) {
    let state, root, frame, strip, lease;
    // 首次打开会进行多轮语义探测和最终截图。共用一次冷启动时限，不为每轮重新计时。
    if (this.chrome && this.initial && !this.lease && !this.openingChrome && !this.picks && !this.resume) {
      this.chromeStart ??= { window: this.w, href: httpUrl(this.initial), started: Date.now() };
    }
    const startup = this.chromeStart;
    const started = startup?.started ?? Date.now();
    let confirming, loading = false, failures = 0;
    for (let n = 0; ; n++) {
      try {
        root = undefined;
        ({ state, frame, strip } = await this.state(call, options.include_screenshot && !loading));
        root = pageOf(state);
        if (root && startup?.matched && Date.now() - started >= pageLoadTimeout) startup.extended = true;
        if (startup?.extended && Date.now() - started >= chromeStartTimeout) {
          throw new PageUnavailableError('page_unavailable', 'Chrome 仍未提供稳定的任务网页，请检查页面加载状态。');
        }
        const hop = !this.lease && this.resume?.hop;
        if (hop?.expires > Date.now() && n < 5 && root && digest(root.url) !== hop.target) {
          throw new TransitionError('正在核对中断时的跳转。');
        }
        lease = this.validate(strip, root, true, state);
        const changed = this.location && (lease.href !== this.location || lease.tab !== this.tab);
        if (changed && (!this.following || this.navigation.settled) && !this.expected && this.route && confirming !== lease.href) {
          if (n >= 24 || Date.now() - started >= pageLoadTimeout) throw new PageChangedError('任务地址持续变化，无法确认稳定页面。');
          confirming = lease.href;
          await wait(this.fast ? 110 : 300, signal);
          continue;
        }
        if (loading && options.include_screenshot && this.canSee) {
          loading = false;
          continue;
        }
        if (this.following && !this.navigation.waited && this.navigation.link && this.navigation.link !== this.location && lease.href === this.location) {
          // 异步路由可能先更新控件，几百毫秒后才更换地址。筛选过的旧快照与整页快照也不能直接比较。
          if ([1, 3, 5].includes(n) && await this.checkPopup(call)) continue;
          if (n < 6) throw new TransitionError('正在等待链接打开。');
          this.navigation.waited = true;
        }
        break;
      } catch (error) {
        if (error instanceof PageUnavailableError) {
          // 浏览器先创建窗口，再发布 AXWebArea。只轮询原窗口，在脚本调用上限内保留后续核验空间。
          const elapsed = Date.now() - started;
          const toolbarOnly = this.chrome && error.code === 'page_unavailable' && !state.truncated &&
            !state.elements.some(x => x.role === 'AXWebArea') && state.elements.some(x => x.role === 'AXTextField');
          const cold = toolbarOnly && startup && startup.window === this.w && waitingForChromePage(strip, startup.href);
          if (cold) startup.matched = true;
          const timeout = cold ? chromeStartTimeout : pageLoadTimeout;
          if (n >= (cold ? 42 : 24) || elapsed >= timeout || (error.code === 'browser_error_page' && n >= 3)) throw error;
          if (!loading && n >= 2) this.emit?.({ type: 'phase', message: '等待任务网页加载，正在核对原窗口' });
          if (cold && elapsed >= pageLoadTimeout && !startup.extended) {
            startup.extended = true;
            this.emit?.({ type: 'phase', message: 'Chrome 尚未提供网页内容，正在原窗口等待，未重复打开' });
          }
          loading = n >= 2;
          confirming = undefined;
          // 部分后台 Chrome 窗口已显示地址栏，网页树却一直未发布。只探测一次应用角色，
          // 留出渲染进程发布网页的时间。下一轮仍须核对相同窗口、标签和真实网页区域。
          if (loading && toolbarOnly && this.primeChrome && this.primedWindow !== this.w) {
            this.primedWindow = this.w;
            const primed = await this.primeChrome(this.w.pid, signal);
            await wait(Math.max(0, Math.min(timeout - (Date.now() - started), primed ? 2350 : 1000)), signal);
            continue;
          }
          const pause = [80, 160, 300, 500, 750][n] ?? (elapsed >= pageLoadTimeout ? 2500 : 1000);
          await wait(Math.min(timeout - elapsed, pause), signal);
          continue;
        }
        if (startup?.extended && error instanceof PageChangedError) throw error;
        const reconnecting = !this.lease && this.resume?.hop?.expires > Date.now();
        if (!(error instanceof TransitionError) || n >= 24 || failures >= 10 ||
            (root && !this.following && !this.expected && !reconnecting && failures >= 2)) throw error;
        failures++;
        await wait(this.fast ? [80, 160, 245, 345][n] ?? 550 : 400, signal);
      }
    }
    if (lease.href !== this.location || lease.tab !== this.tab) {
      this.refs.clear();
      this.rect = undefined;
      this.hover = undefined;
      if (options.scope_ref || options.continuation) throw new RefreshPageError();
    }
    const scope = options.scope_ref ? this.refs.get(options.scope_ref) : null;
    if (options.scope_ref && (!scope || scope.element_index == null)) throw new Error('范围引用已过期，请重新读取。');
    const nodes = contentOf(state, root);
    const { index, ...page } = describePage(state, root, { ...options, scope: scope?.element_index }, ++this.generation, nodes);
    if (this.menu && (lease.href !== this.location || lease.tab !== this.tab)) this.menu = undefined;
    const menuState = this.menu ? strip : state;
    const menus = popupMenus(menuState);
    if (menus.length) this.hover = undefined;
    const contextMenu = this.menu?.describe(menuState, menus, contentOf(menuState, pageOf(menuState)), root.frame, this.generation, index);
    if (contextMenu) lease.menu = this.menu.stamp;
    if (!contextMenu && (this.menu?.kind || menus.length)) this.menu = undefined;
    const inspectorOpen = strip.elements.some(x => x.role === 'AXWebArea' && /^devtools:\/\//i.test(x.url) &&
      x.parent_index === pageOf(strip)?.parent_index && x.frame?.w > 40 && x.frame.h > 40);
    this.refs = index;
    this.choices = choiceAnchors(nodes);
    this.choices.stamp = choiceStamp(root, strip, nodes);
    if (state.truncated) {
      this.choices.unique.clear();
      this.choices.observed.clear();
    }
    this.geometry = geometry(root.frame);
    const rect = frame && pageRect(state, root);
    const image = rect && await this.crop(frame, state, rect, signal);
    this.rect = image && rect;
    const changes = this.hover?.describe(nodes, root.frame, this.generation, index, image, !!scope);
    accept(image, lease, label(root), pageStamp(root, tabsOf(strip), nodes));
    return { ...page, ...changes, observedChoices: this.choices.observed,
      page: { url: root.url, title: label(root), ...(inspectorOpen && { inspectorOpen }) }, screenshot: this.rect,
      emptyDocument: !nodes.some(x => (actionable.has(x.role) && x.element_token && x.enabled !== false) ||
        (['AXHeading', 'AXStaticText', 'AXImage'].includes(x.role) && label(x))),
      contextMenu, ...(menus.length && !contextMenu && { notice: '窗口中有无法核实来源的菜单，请先关闭后再继续。' }),
      missingFrame: options.include_screenshot && this.canSee && !image,
      waiting: this.navigation?.waited && lease.href === this.location };
  }

  async perform(name, args, call, signal, accept) {
    if (name === 'open_default_browser') return this.open(args.url, call, signal);
    if (!this.opened) throw new Error('请先 web.open()。');
    if (name === 'get_browser_state') return this.snapshot(args, call, signal, accept);
    const hover = name === 'browser_pointer' && args.action === 'hover';
    const secondary = name === 'browser_right_click';
    const clicking = name === 'browser_click' || secondary;
    const labelRef = typeof args.ref === 'string' && args.ref.startsWith('v');
    const coordinates = (clicking || hover) && (!args.ref || labelRef);
    const menuTarget = this.menu?.kind === 'browser' ||
      (this.menu?.kind === 'page' && name === 'browser_click' && this.refs.get(args.ref)?.role === 'AXMenuItem');
    const { state, strip, frame: windowImage } = await this.state(call,
      (hover && !this.isolated && !this.chrome) || coordinates, 2000, menuTarget);
    const page = pageOf(state);
    if (!page || (this.following && page.url !== this.location && this.navigation.link === page.url)) throw new RefreshPageError();
    this.validate(strip, page, false, state);
    const w = this.w;
    const hovering = this.hover;
    if (name === 'browser_navigate' || (name === 'browser_tabs' && args.tabId)) this.hover = undefined;
    const menus = popupMenus(state);
    if ((menus.length || this.menu?.kind === 'browser' || name === 'browser_dismiss_menu') &&
        !(name === 'browser_tabs' && !args.tabId)) {
      if (!this.menu) throw new Error('没有可核实的任务右键菜单，未操作。请先检查页面。');
      const choice = this.menu.selection(state, menus, name, args.ref);
      this.menu = this.rect = this.navigation = undefined;
      this.refs.clear();
      if (choice.dismiss) await call('press_key', { ...w, key: 'escape', delivery_mode: 'background' });
      else await call('click', { ...w, element_token: choice.token, delivery_mode: 'background' });
      return { status: choice.inspect ? 'inspect' : 'sent' };
    }
    if (name !== 'browser_tabs' || args.tabId) this.menu = undefined;
    if (name === 'browser_tabs') {
      if (this.picks) {
        const tabs = this.picks.map((p, i) => ({ tab_id: 'tab-' + (i + 1), active: this.pickIndex === i, title: p.title }));
        if (args.tabId && args.tabId !== this.target().tab_id) {
          const index = tabs.findIndex(t => t.tab_id === args.tabId);
          if (index < 0) throw new Error('只能切换到用户选中的标签页。');
          if (this.expected) throw new Error('请先回读当前页，再切换到下一个标签页。');
          await this.useExisting(index, await this.windows(w.pid, call), call, signal);
        }
        return { tabs, target: this.target() };
      }
      const tabs = tabsOf(strip).map((x, i) => ({ tab_id: 'tab-' + (i + 1), active: i === this.tab, title: tabTitle(x) }));
      if (!tabs.length) tabs.push({ ...this.target(), active: true, title: label(page) });
      if (args.tabId && args.tabId !== this.target().tab_id) {
        const idx = tabs.findIndex(x => x.tab_id === args.tabId);
        const pick = windowTabs(strip, this.browser.bundle).find(t => t.tab === idx);
        if (!pick) throw new Error('无法唯一确认此任务标签。');
        this.location = await selectExisting(pick, () => this.tabStrip(w, call),
          token => call('click', { ...w, element_token: token, delivery_mode: 'background' }), signal);
        this.tab = idx;
        this.navigation = undefined;
        this.refs.clear();
        this.rect = undefined;
      }
      return { tabs, target: this.target() };
    }
    if (name === 'browser_navigate') {
      if (this.chrome || this.picks) {
        // 优先通过当前页确实存在的链接导航。Chrome 的地址栏快捷键和回车可能抢走前台。
        const address = httpUrl(args.url);
        const links = contentOf(state, page).filter(x => x.role === 'AXLink' && x.url === address &&
          x.element_token && x.enabled !== false);
        if (links.length) {
          await this.clickPage(strip, address, { element_token: links[0].element_token }, call);
        } else {
          if (this.picks) throw new Error('已选标签页只允许通过页内链接跳转，未新建或替换窗口。');
          if (this.openingChrome) throw new Error('已尝试打开新窗口，请先核对上一次操作。');
          this.openingChrome = true;
          this.w = await this.newWindow(address, w.pid, await this.windows(w.pid, call), call, signal);
          this.tab = 0;
          this.tabCount = 1;
          this.navigation = undefined;
          this.initial = this.expected = address;
        }
        this.priorAddress = this.location;
        this.rect = undefined;
        this.refs.clear();
      } else await this.navigate(args.url, call, signal);
      return { status: 'navigated', url: args.url };
    }
    const pos = {};
    let frame, link, point, choice, observation, owner;
    if (args.ref) {
      const old = this.refs.get(args.ref);
      const nodes = contentOf(state, page);
      const id = old && fingerprint(old);
      let fresh = old && nodes.find(x => x.element_index === old.element_index && fingerprint(x) === id);
      const hoverOnly = typeof args.ref === 'string' && args.ref.startsWith('h');
      // 实时列表会增删行，导致同一入口的 AX 序号变化。仅悬停允许用唯一同名同位置的入口重新定位。
      if (hoverOnly || labelRef || (hover && old && label(old) && !fresh)) {
        if (!hover && !(labelRef && name === 'browser_click')) throw new Error('请使用适用于此操作的网页控件。该引用只可用于悬停或定位。');
        if (labelRef && !hovering?.targets.has(old)) throw new RefreshPageError();
        const matches = old && nodes.filter(x => fingerprint(x) === id && geometry(x.frame) === geometry(old.frame));
        fresh = matches?.length === 1 ? matches[0] : undefined;
      }
      // 页面异步填充会使后面的 AX 序号整体移动。只为唯一的同名同地址链接换用本次读取的新令牌。
      if (!fresh && clicking && old?.role === 'AXLink' && /^https?:\/\//i.test(old.url)) {
        const matches = nodes.filter(x => x.role === 'AXLink' && fingerprint(x) === id);
        if (matches.length === 1) fresh = matches[0];
      }
      if (old && name === 'browser_click' && choiceRole(old)) {
        const stamp = choiceStamp(page, strip, nodes);
        const current = choiceAnchors(nodes);
        owner = this.choices.owners.get(old.parent_index);
        if (!sameChoicePage(this.choices.stamp, stamp) || (!stamp.heading && stamp.text !== this.choices.stamp.text) ||
            (owner && !new Set(current.owners.values()).has(owner))) {
          throw new PageChangedError('选择前任务页面已改变，未发送点击。请核对原页面后继续。');
        }
        const heading = this.choices.headings.get(old);
        const identity = choiceKey(old, heading, owner);
        const unique = current.unique.get(identity);
        // 新插入的同名控件可能恰好占用旧序号。即使序号命中，操作前后也必须在同组唯一。
        if (state.truncated || this.choices.unique.get(identity) !== old || !unique) throw new RefreshPageError();
        if (!fresh && heading && choiceRole(old) === 'radio' && checked(old) === false && checked(unique) === false) {
          fresh = unique;
        }
        if (fresh !== unique || choiceRole(fresh) !== choiceRole(old) ||
            !fresh.element_token || fresh.enabled === false) throw new RefreshPageError();
        choice = { role: choiceRole(fresh), name: clean(label(fresh)).slice(0, 180),
          heading: clean(heading).slice(0, 120), wasChecked: checked(fresh) };
        const key = observationKey(fresh, heading, owner);
        if (this.choices.observed.get(key) != null && current.observed.get(key) != null) observation = key;
        if (choice.role === 'radio' && choice.wasChecked === true) {
          this.guardChoice(owner, false);
          return { status: 'already_selected', choice, observation };
        }
        if (checked(old) !== checked(fresh)) throw new RefreshPageError();
        if (observation && choice.role === 'radio' && choice.wasChecked === false &&
            this.progress.unchangedChoice(observation, pageFacts(state, page, nodes))) {
          this.guardChoice(owner, false);
          return { status: 'unchanged_choice', choice, observation };
        }
      }
      if (hovering?.targets.has(old) && (!fresh || fresh.enabled === false || (!labelRef && !hoverOnly && !fresh.element_token))) {
        throw new RefreshPageError();
      }
      if (!fresh || (!hoverOnly && !labelRef && !fresh.element_token) || fresh.enabled === false) throw new Error('网页控件已经变化。请重新 web.read()，使用新引用。');
      if (hovering && !hovering.matches(nodes, page.frame, old, fresh)) throw new RefreshPageError();
      frame = fresh.frame;
      if (frame) point = { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 };
      if (fresh.role === 'AXLink') link = fresh.url;
      if (!labelRef) pos.element_token = fresh.element_token;
    }
    if (coordinates) {
      const updated = pageRect(state, page);
      if (!this.rect || !updated || ['left','top','width','height'].some(k => this.rect[k] !== updated[k]) ||
        this.geometry !== geometry(page.frame)) {
        throw new Error('截图已过期或坐标不在网页内。请重新读取带截图的网页。');
      }
      const win = state.window_bounds;
      pos.x = labelRef ? Math.floor((point.x - win.x) * state.screenshot_width / win.width) : this.rect.left + args.x;
      pos.y = labelRef ? Math.floor((point.y - win.y) * state.screenshot_height / win.height) : this.rect.top + args.y;
      if (![pos.x, pos.y].every(Number.isFinite) || pos.x < updated.left || pos.y < updated.top ||
          pos.x >= updated.left + updated.width || pos.y >= updated.top + updated.height) throw new RefreshPageError();
      const x = win.x + pos.x * win.width / state.screenshot_width;
      const y = win.y + pos.y * win.height / state.screenshot_height;
      point = { x, y };
      const nodes = contentOf(state, page);
      if (hovering && (!hovering.matches(nodes, page.frame, null, null, point) ||
          !await hovering.samePoint(await this.crop(windowImage, state, updated, signal), updated, pos, this.crop, signal))) {
        throw new RefreshPageError();
      }
      const links = nodes.filter(({ role, frame: f, url }) => role === 'AXLink' && url &&
        f && x >= f.x && x < f.x + f.w && y >= f.y && y < f.y + f.h);
      if (!labelRef && links.length === 1 && (!hovering || hovering.added(nodes, page.frame).includes(links[0]))) link = links[0].url;
    }
    this.rect = undefined;
    this.refs.clear();
    this.hover = undefined;
    const delivery_mode = 'background';
    if (secondary) {
      // 右键不会授予跳转到链接或新标签的权限。即使投递结果不确定，也只回读，绝不补发左键。
      this.navigation = undefined;
      const menu = new ContextMenu(point, pageMenuItems(contentOf(state, page), page.frame));
      await call('right_click', { ...w, ...pos, delivery_mode });
      this.menu = menu;
    } else if (name === 'browser_click' && choice) {
      this.guardChoice(owner, true);
      await call('click', { ...w, ...pos, delivery_mode });
    } else if (name === 'browser_click') {
      await this.clickPage(strip, link, pos, call);
    } else if (name === 'browser_pointer' && args.action === 'scroll') {
      const delta = Number(args.delta_y);
      if (!Number.isFinite(delta) || delta === 0) throw new Error('滚动距离无效。');
      const direction = delta > 0 ? 'down' : 'up';
      const amount = Math.max(1, Math.round(Math.abs(delta) / page.frame.h));
      if (this.progress.beforeScroll(pageFacts(state, page, contentOf(state, page)), direction, amount)) {
        return { status: 'skipped', effect: '重复滚动已跳过，请先回读网页。' };
      }
      await call('scroll', { ...w, direction, by: 'page', amount });
    } else if (hover) {
      const area = page.frame;
      if (args.ref) {
        if (!inView({ frame }, area)) throw new Error('控件不在当前可见区域，请先滚动。');
        // 局部可见的行或长卡片只能取与视口相交部分的中心。
        point = { x: (Math.max(frame.x, area.x) + Math.min(frame.x + frame.w, area.x + area.w)) / 2,
          y: (Math.max(frame.y, area.y) + Math.min(frame.y + frame.h, area.y + area.h)) / 2 };
      }
      if (!point || ![point.x, point.y].every(Number.isFinite) || point.x < area.x || point.y < area.y ||
          point.x >= area.x + area.w || point.y >= area.y + area.h) throw new Error('悬停位置不在网页内。');
      this.navigation = this.route = undefined;
      // 再次悬停同一入口时，已展开的菜单仍须可读。进入下一层时才改用新的对照页面。
      const changes = hovering?.sameTrigger(point, area) ? hovering :
        new HoverChanges(contentOf(state, page), area, control, point);
      if (this.isolated) {
        const controls = browserControls(state);
        const root = controls.find(n => n.role === 'AXWindow' && n.parent_index == null);
        const handles = controls.filter(n => root?.element_index != null && n.parent_index === root.element_index &&
          n.role === 'AXTextArea' && n.automation_id === 'zerox-cu.hover' &&
          n.element_token && !n.protected && n.enabled !== false && n.frame?.y >= area.y + area.h - 1);
        if (handles.length !== 1) throw new Error('此独立窗口不支持悬停，请用新版独立窗口重新打开。');
        const value = JSON.stringify({ window: w.window_id, addressHash: digest(page.url),
          width: area.w, height: area.h, x: point.x - area.x, y: point.y - area.y });
        await call('set_value', { ...w, element_token: handles[0].element_token, value });
      } else if (this.chrome || this.browser?.bundle === 'com.google.chrome.for.testing') {
        const win = state.window_bounds ?? (await this.windows(w.pid, call)).find(x => x.window_id === w.window_id)?.bounds;
        if (!win) throw new RefreshPageError();
        const { data } = await call('window_hover', windowHover(w, {
          bundle: this.browser.bundle, addressHash: digest(page.url),
          bounds: [[win.x, win.y], [win.width, win.height]],
          page: [[area.x, area.y], [area.w, area.h]], point: [point.x, point.y],
        }));
        if (data.status === 'changed') throw new RefreshPageError();
        if (data.status === 'mismatch') return { status: data.status,
          notice: '未发送悬停。后台悬停扩展与目标标签页或页面尺寸不符，请核对窗口后重新连接。' };
        if (data.status !== 'sent') return { status: data.status, notice: data.status === 'permission' ?
          '未发送悬停。请在系统设置的辅助功能中允许 zerox-cu 操作，或改用独立后台窗口。' :
          '该 Chrome 窗口当前未激活，未发送悬停。请保持目标窗口在最前并暂停操作，或在环境检查中配置 Chrome 后台悬停。不需要原登录态时也可选独立后台窗口。' };
      } else {
        const rect = pageRect(state, page), win = state.window_bounds;
        if (!rect) throw new Error('无有效截图，无法确认悬停位置。');
        const x = Math.floor((point.x - win.x) * state.screenshot_width / win.width);
        const y = Math.floor((point.y - win.y) * state.screenshot_height / win.height);
        if (x < rect.left || y < rect.top || x >= rect.left + rect.width || y >= rect.top + rect.height) {
          throw new Error('控件不在当前可见区域，请先滚动。');
        }
        await call('move_cursor', { target: { ...w, kind: 'window' }, x, y });
      }
      this.hover = changes;
    } else if (name === 'browser_type' && pos.element_token && typeof args.text === 'string') {
      const key = { ...w, ...pos, delivery_mode };
      await call('click', key);
      if (args.replace) await call('hotkey', { ...key, keys: ['cmd', 'a'] });
      const submit = args.text.endsWith('\n');
      const content = submit ? args.text.slice(0, -1) : args.text;
      if (content) await call('type_text', { ...key, text: content, literal: true });
      if (submit) {
        await call('press_key', { ...key, key: 'return' });
        this.follow(strip);
      }
    } else throw new Error('网页操作缺少有效引用或参数。');
    return { status: 'sent', ...(choice && { choice, observation }) };
  }
}
