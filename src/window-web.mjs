import { setTimeout as delay } from 'node:timers/promises';
import { httpUrl, waitWindow } from './browser.mjs';
import { cropPage, defaultBrowser, pageRect } from './system.mjs';
import { backgroundBundle, backgroundTitle, openBackgroundWindow } from './background-web.mjs';
import { chromeWindow } from './input.mjs';
import { mainWindows, browserControls, tabsOf, selectedTab, pageOf, label, windowTabs, readTabStrip, selectExisting, validateTabs } from './web-tabs.mjs';

const wait = (ms, signal) => delay(ms, undefined, { signal });
const pause = (signal, ms = 170) => wait(ms, signal);
const sameSite = (a, b) => new URL(a).hostname.replace(/^www\./, '') === new URL(b).hostname.replace(/^www\./, '');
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

const fingerprint = x => JSON.stringify([x.role, label(x), x.url, x.automation_id]);
const geometry = x => x && [x.x, x.y, x.w ?? x.width, x.h ?? x.height].join(',');
const actionable = new Set(['AXLink', 'AXButton', 'AXTextField', 'AXTextArea', 'AXMenuButton', 'AXPopUpButton',
  'AXCheckBox', 'AXRadioButton', 'AXComboBox', 'AXSlider', 'AXDisclosureTriangle']);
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

export function describePage(state, page, options, generation) {
  const area = page.frame;
  const nodes = contentOf(state, page);
  const needles = String(options.query || '').toLowerCase().split('|').filter(Boolean);
  const visible = node => {
    const f = node.frame;
    return f && f.w > 1 && f.h > 1 && f.x < area.x + area.w && f.y < area.y + area.h && f.x + f.w > area.x && f.y + f.h > area.y;
  };
  const refs = [], words = [], index = new Map();
  const start = Math.max(0, parseInt(options.continuation, 10) || 0);
  const scoped = new Set(options.scope == null ? [] : [options.scope]);
  let seen = 0, more;
  for (const node of nodes) {
    if (options.scope != null && node.element_index !== options.scope && !scoped.has(node.parent_index)) continue;
    if (node.element_index != null) scoped.add(node.element_index);
    const name = label(node).slice(0, 420);
    if (needles.length && !needles.some(k => (name + ' ' + (node.url || '')).toLowerCase().includes(k))) continue;
    if (seen++ < start) continue;
    if (seen - start > 390) { more = String(seen - 1); break; }
    const target = actionable.has(node.role) && node.element_token && node.enabled !== false;
    if (target) {
      const ref = 'p' + generation + ':' + node.element_index;
      refs.push({ ref, role: roleName(node), name: name || roleName(node), visibility: visible(node) ? 'in_viewport' : 'offscreen' });
      index.set(ref, node);
    }
    if (name && (node.role === 'AXStaticText' || node.role === 'AXHeading' || node.role === 'AXImage' || target)) {
      words.push({ role: roleName(node), name });
    }
  }
  return { index, snapshot: { continuation: more }, refs, content_refs: words };
}

// 适配网页操作到已有系统浏览器的专用窗口。所有与应用的交互仍然由传入的 CodeMode 调用完成。
export class WebWindow {
  constructor({ resolve = defaultBrowser, crop = cropPage, canSee = true, fast = false, resume, emit, picks,
    isolated = false, launch = openBackgroundWindow } = {}) {
    this.resolve = resolve;
    this.isolated = isolated;
    this.launch = launch;
    this.crop = crop;
    this.canSee = canSee;
    this.fast = fast;
    this.resume = resume;
    if (picks || resume?.tabs) {
      if (isolated || (picks && resume)) throw new Error('已打开的标签页不能与独立窗口或其他对话混用。');
      this.picks = validateTabs(resume?.tabs ?? picks);
    }
    this.emit = emit;
    this.generation = 0;
    this.tabCount = 1;
    this.refs = new Map();
    this.tab = 0;
  }

  async state(call, shot = false, limit = 2000) {
    const w = this.w;
    const read = () => call('get_window_state', { ...w, tree_format: 'elements', max_elements: limit,
      timeout_ms: 2500, include_screenshot: !!shot && this.canSee, ...(shot && this.canSee &&
      { max_image_dimension: 1600, screenshot_format: 'png' }) });
    // 大网页可能只返回半截标签栏。先核对完整标签栏，再读正文，保证操作使用最后一次读取的控件令牌。
    for (let attempt = 0; attempt < 3; attempt++) {
      const strip = this.largePage ? await this.tabStrip(w, call) : null;
      const { data, frame } = await read();
      if (!Array.isArray(data?.elements) || data.pid !== w.pid || data.window_id !== w.window_id) {
        throw new Error('无法验证任务窗口，请检查浏览器窗口是否仍在运行。');
      }
      if (this.isolated && (data.window_title !== backgroundTitle ||
          !browserControls(data).some(x => x.role === 'AXTextField' && x.automation_id === 'zerox-cu.address'))) {
        throw new Error('无法核对独立后台窗口，未继续操作。');
      }
      this.largePage = !!(this.picks && data.truncated);
      if (!this.largePage) return { state: data, frame, strip: data };
      // 点击后页面可能恰好更新。只重读，绝不为此重放操作。
      if (strip?.ui_tree_revision != null && strip.ui_tree_revision === data.ui_tree_revision &&
          pageOf(strip)?.url === pageOf(data)?.url) return { state: data, frame, strip };
    }
    throw new Error('读取时页面发生变化，请重新读取后再操作。');
  }

  tabStrip(w, call) {
    return readTabStrip(w, async (name, args) => (await call(name, args)).data);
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
    if (this.picks) {
      const last = this.resume;
      const index = last ? this.picks.findIndex(p => p.active && p.window_id === last.window_id &&
        p.pid === last.pid && p.bundle === last.bundle && p.tab === last.tab && p.tabCount === last.tabCount) : 0;
      if (index < 0) throw new Error('未能核对上次选中的标签页。请重新选择。');
      await this.useExisting(index, before, call, signal);
      if (last && last.href !== this.location) throw new Error('上次的任务页面已经改变，请重新选择标签页。');
    } else if (this.resume) {
      const last = this.resume;
      if (last.bundle !== browser.bundle || last.pid !== pid ||
          !before.some(w => w.window_id === last.window_id && (!this.isolated || w.title === backgroundTitle))) {
        throw new Error('上次的浏览器窗口已关闭或浏览器已更换。请从「新建任务」重新开始。');
      }
      this.w = { pid, window_id: last.window_id };
      const { state } = await this.state(call);
      const root = pageOf(state);
      if (!root || root.url !== last.href || selectedTab(state) !== last.tab || Math.max(1, tabsOf(state).length) !== last.tabCount) {
        throw new Error('上次的任务页面已经改变。请切回原页面，或新建网页任务。');
      }
      this.location = root.url;
      this.tab = last.tab;
      this.tabCount = last.tabCount;
    } else if (this.isolated) {
      this.w = await this.launch(url, signal);
      this.initial = this.expected = url;
    } else if (before.length || (pid && this.chrome)) {
      // 新建本进程内的一扇任务窗口，绝不读取原窗口的树或图片，也不接管原来的标签。
      this.w = await this.newWindow(url, pid, before, call, signal);
      if (this.chrome) this.initial = this.expected = url;
      else {
        const { state } = await this.state(call, false, 400);
        if (tabsOf(state).length > 1) throw new Error('新窗口包含多个标签，无法安全定位任务。');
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
      throw new Error('所选窗口已关闭或默认浏览器已更换，请重新选择标签页。');
    }
    const w = { pid: pick.pid, window_id: pick.window_id };
    const href = await selectExisting(pick, () => this.tabStrip(w, call),
      token => call('click', { ...w, element_token: token, delivery_mode: 'background' }), signal);
    this.w = w;
    this.pickIndex = index;
    this.tab = pick.tab;
    this.tabCount = pick.tabCount;
    this.location = href;
    this.rect = undefined;
    this.refs.clear();
  }

  async navigate(url, call, signal) {
    const address = httpUrl(url);
    const w = { ...this.w, delivery_mode: 'background' };
    // 不使用 ⌘L。直接操作已确认的地址栏，并用回读后的新 token 提交。
    let before = (await this.state(call, false, 500)).state;
    if (this.fast && !addressField(before) && selectedTab(before) === this.tab && tabsOf(before).length <= this.tabCount) {
      await pause(signal, 85);
      before = (await this.state(call, false, 500)).state;
    }
    const field = addressField(before);
    if (!field || selectedTab(before) !== this.tab || tabsOf(before).length > this.tabCount) {
      throw new Error('无法确认默认浏览器的地址栏，未输入网址。');
    }
    await call('set_value', { ...this.w, element_token: field.element_token, value: address });
    if (!this.fast) await pause(signal, 120);
    let verified;
    for (let n = 0; n < 4; n++) {
      const { state } = await this.state(call, false, 500);
      if (selectedTab(state) !== this.tab || tabsOf(state).length > this.tabCount) break;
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
    this.priorAddress = this.location;
    this.expected = address;
    this.rect = undefined;
    this.refs.clear();
    await wait(this.fast ? 60 : 550, signal);
  }

  validate(strip, root, reading = false) {
    if (!root) throw new Error('当前没有可核实的 HTTP 网页。请先等待页面加载。');
    const current = this.picks && windowTabs(strip, this.browser.bundle).find(t => t.active);
    if (this.picks && !current) throw new Error('无法确认当前选中的标签页，已停止。');
    const count = current?.tabCount ?? tabsOf(strip).length, tab = current?.tab ?? selectedTab(strip);
    if (this.initial && (count > 1 || !sameSite(this.initial, root.url))) {
      throw new Error('默认浏览器启动时恢复了其他页面，无法唯一验证目标。已停止。');
    }
    const following = reading && this.following > Date.now();
    const opened = !this.picks && following && count === this.tabCount + 1 && tab === count - 1;
    if (!opened && (Math.max(1, count) !== this.tabCount || tab !== this.tab)) throw new Error('任务窗口的标签已被切换。请先切回目标标签。');
    if (this.location && root.url !== this.location && !following && !this.expected) {
      throw new Error('任务标签的地址已改变，未继续读取或输入。请先检查目标页面。');
    }
    if (!reading && this.location !== root.url) throw new Error('页面已更新，先重新读取后再操作。');
    if (this.expected && !sameSite(this.expected, root.url)) {
      throw new Error('跳转后的站点与目标不同，未读取该页面。');
    }
    if (opened) { this.tabCount = count; this.tab = tab; }
    return current;
  }

  commitRead(lease) {
    this.lease = lease;
    if (lease.tabs) this.picks = lease.tabs;
    this.openingChrome = false;
    this.expected = this.priorAddress = this.initial = this.following = undefined;
  }

  async snapshot(options, call, signal, accept) {
    let state, root, frame, strip;
    for (let n = 0; n < 9; n++) {
      ({ state, frame, strip } = await this.state(call, options.include_screenshot));
      root = pageOf(state);
      const oldPage = this.expected && this.priorAddress && this.expected !== this.priorAddress && root?.url === this.priorAddress;
      if (root && !oldPage && (!this.expected || sameSite(this.expected, root.url))) break;
      if (n < 8) await wait(this.fast ? [80, 160, 245, 345][n] ?? 550 : 320, signal);
    }
    const current = this.validate(strip, root, true);
    if (this.expected && this.expected !== this.priorAddress && root.url === this.priorAddress) {
      throw new Error('地址栏已提交，但目标网页尚未加载。请等候后再读取，避免重复跳转。');
    }
    const scope = options.scope_ref ? this.refs.get(options.scope_ref) : null;
    if (options.scope_ref && !scope) throw new Error('范围引用已过期，请重新读取。');
    const { index, ...page } = describePage(state, root, { ...options, scope: scope?.element_index }, ++this.generation);
    this.refs = index;
    this.location = root.url;
    this.geometry = geometry(root.frame);
    const rect = frame && pageRect(state, root);
    const image = rect && await this.crop(frame, state, rect, signal);
    this.rect = image && rect;
    const lease = { ...this.w, href: root.url, bundle: this.browser.bundle, tab: this.tab, tabCount: this.tabCount };
    if (current) {
      lease.tabs = this.picks.map((p, i) => i === this.pickIndex ? current : p.window_id !== current.window_id ? p :
        { ...p, windowKey: current.windowKey, active: false });
    }
    accept(image, lease, label(root));
    return { ...page, page: { url: root.url, title: label(root) }, screenshot: this.rect };
  }

  async perform(name, args, call, signal, accept) {
    if (name === 'open_default_browser') return this.open(args.url, call, signal);
    if (!this.opened) throw new Error('请先 web.open()。');
    if (name === 'get_browser_state') return this.snapshot(args, call, signal, accept);
    const hover = name === 'browser_pointer' && args.action === 'hover';
    const coordinates = name === 'browser_click' && !args.ref;
    const { state, strip } = await this.state(call, hover || coordinates);
    const page = pageOf(state);
    this.validate(strip, page);
    const w = this.w;
    if (name === 'browser_tabs') {
      if (this.picks) {
        const tabs = this.picks.map((p, i) => ({ tab_id: 'tab-' + (i + 1), active: this.pickIndex === i, title: p.title }));
        if (args.tabId && args.tabId !== this.target().tab_id) {
          const index = tabs.findIndex(t => t.tab_id === args.tabId);
          if (index < 0) throw new Error('只能切换到用户选中的标签页。');
          if (this.expected || this.following) throw new Error('请先回读当前页，再切换到下一个标签页。');
          await this.useExisting(index, await this.windows(w.pid, call), call, signal);
        }
        return { tabs, target: this.target() };
      }
      const tabs = tabsOf(state).map((x, i) => ({ tab_id: 'tab-' + (i + 1), active: i === this.tab, title: label(x) }));
      if (!tabs.length) tabs.push({ ...this.target(), active: true, title: label(page) });
      if (args.tabId && args.tabId !== this.target().tab_id) {
        const idx = tabs.findIndex(x => x.tab_id === args.tabId);
        const token = tabsOf(state)[idx]?.element_token;
        if (!token || idx < 0 || idx >= this.tabCount) throw new Error('此标签不属于任务窗口。');
        await call('click', { ...w, element_token: token });
        await wait(400, signal);
        this.tab = idx;
        this.following = Date.now() + 15000;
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
          await call('click', { ...w, element_token: links[0].element_token });
          this.following = Date.now() + 15000;
        } else {
          if (this.picks) throw new Error('已选标签页只允许通过页内链接跳转，未新建或替换窗口。');
          if (this.openingChrome) throw new Error('已尝试打开新窗口，请先核对上一次操作。');
          this.openingChrome = true;
          this.w = await this.newWindow(address, w.pid, await this.windows(w.pid, call), call, signal);
          this.tab = 0;
          this.tabCount = 1;
          this.initial = address;
        }
        this.priorAddress = this.location;
        this.expected = address;
        this.rect = undefined;
        this.refs.clear();
      } else await this.navigate(args.url, call, signal);
      return { status: 'navigated', url: args.url };
    }
    const pos = {};
    let frame;
    if (args.ref) {
      const old = this.refs.get(args.ref);
      const nodes = contentOf(state, page);
      const fresh = old && nodes.find(x => x.element_index === old.element_index && fingerprint(x) === fingerprint(old));
      if (!fresh?.element_token) throw new Error('网页控件已经变化。请重新 web.read()，使用新引用。');
      frame = fresh.frame;
      pos.element_token = fresh.element_token;
    } else if (name === 'browser_click') {
      const updated = pageRect(state, page);
      if (!this.rect || !updated || ['left','top','width','height'].some(k => this.rect[k] !== updated[k]) ||
        this.geometry !== geometry(page.frame) || ![args.x,args.y].every(Number.isFinite) ||
        args.x < 0 || args.y < 0 || args.x >= this.rect.width || args.y >= this.rect.height) {
        throw new Error('截图已过期或坐标不在网页内。请重新读取带截图的网页。');
      }
      pos.x = this.rect.left + args.x;
      pos.y = this.rect.top + args.y;
    }
    this.rect = undefined;
    this.refs.clear();
    const delivery_mode = 'background';
    if (name === 'browser_click') {
      await call('click', { ...w, ...pos, delivery_mode });
      this.following = Date.now() + 15000;
    } else if (name === 'browser_pointer' && args.action === 'scroll') {
      const delta = Number(args.delta_y);
      if (!Number.isFinite(delta) || delta === 0) throw new Error('滚动距离无效。');
      await call('scroll', { ...w, direction: delta > 0 ? 'down' : 'up', by: 'page', amount: Math.max(1, Math.round(Math.abs(delta) / page.frame.h)) });
    } else if (name === 'browser_pointer' && args.action === 'hover' && pos.element_token) {
      const rect = pageRect(state, page);
      const win = state.window_bounds;
      if (!frame || !rect) throw new Error('无有效截图或控件边界，无法悬停。');
      const x = Math.floor((frame.x + frame.w / 2 - win.x) * state.screenshot_width / win.width);
      const y = Math.floor((frame.y + frame.h / 2 - win.y) * state.screenshot_height / win.height);
      if (![x, y].every(Number.isSafeInteger) || x < rect.left || y < rect.top ||
          x >= rect.left + rect.width || y >= rect.top + rect.height) throw new Error('控件不在当前可见区域，请先滚动。');
      await call('move_cursor', { target: { ...w, kind: 'window' }, x, y });
    } else if (name === 'browser_type' && pos.element_token && typeof args.text === 'string') {
      const key = { ...w, ...pos, delivery_mode };
      await call('click', key);
      if (args.replace) await call('hotkey', { ...key, keys: ['cmd', 'a'] });
      const submit = args.text.endsWith('\n');
      const content = submit ? args.text.slice(0, -1) : args.text;
      if (content) await call('type_text', { ...key, text: content, literal: true });
      if (submit) {
        await call('press_key', { ...key, key: 'return' });
        this.following = Date.now() + 15000;
      }
    } else throw new Error('网页操作缺少有效引用或参数。');
    return { status: 'sent' };
  }
}
