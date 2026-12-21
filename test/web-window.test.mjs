import test from 'node:test';
import assert from 'node:assert/strict';
import { CodeMode } from '../src/codemode.mjs';
import { WebWindow, describePage } from '../src/window-web.mjs';
import { digest } from '../src/web-tabs.mjs';
import { browserLaunch, pageRect } from '../src/system.mjs';
import { backgroundBundle, backgroundTitle } from '../src/background-web.mjs';
import { instructions } from '../src/prompt.mjs';
import { Recipes } from '../src/recipes.mjs';
import { taskAddress } from '../src/web-start.mjs';
import { parse } from '../bin/zerox-cu.mjs';
import { requestOptions } from '../bin/gui.mjs';

const url = 'https://www.example.org/';
const pid = 100;
const win = window_id => ({ pid, window_id, layer: 0, is_on_screen: true, bounds: { x: -192, y: -1050, width: 1920, height: 1050 } });
const browser = { name: 'Safari', bundle: 'com.apple.Safari', pids: [pid] };
const resume = { pid, window_id: 22, tab: 0, tabCount: 1, href: url, bundle: browser.bundle };
const page = { role: 'AXWebArea', label: '测试站', url, depth: 4, element_index: 5, frame: { x: 48, y: -966, w: 1680, h: 966 } };
function scene(href = url, address = href, id = 's00000001') {
  return {
    pid, window_id: 22, window_bounds: win(22).bounds,
    screenshot_width: 1600, screenshot_height: 875, screenshot_frame_valid: true,
    elements: [
      { role: 'AXTextField', label: '地址和搜索栏', value: address, element_index: 2, element_token: id + ':2',
        frame: { x: 130, y: -1030, w: 800, h: 28 } },
      { role: 'AXRadioButton', subrole: 'AXTabButton', selected: true, title: '其他内容', element_index: 3 },
      { role: 'AXLink', title: 'PRIVATE SIDEBAR', element_index: 4, element_token: id + ':4' },
      { ...page, url: href },
      { role: 'AXGroup', element_index: 6, parent_index: 5 },
      { role: 'AXLink', label: '产品信息', parent_index: 6, element_index: 7, element_token: id + ':7',
        frame: { x: 60, y: -930, w: 48, h: 24 }, url: url + 'product' },
      { role: 'AXTextField', subrole: 'AXSecureTextField', value: 'SECRET', label: 'SECRET', element_token: id + ':8',
        parent_index: 6, element_index: 8 },
      // 页内的产品选择器不是浏览器标签。
      { role: 'AXRadioButton', subrole: 'AXTabButton', parent_index: 6, element_index: 9, selected: true },
      { role: 'AXRadioButton', subrole: 'AXTabButton', parent_index: 6, element_index: 10, in_web_content: true },
    ],
    observations: [
      { role: 'AXStaticText', value: '公开起售价', parent_index: 6, in_web_content: true },
      { role: 'AXStaticText', value: 'PRIVATE TOOLBAR', parent_index: 3, in_web_content: true },
    ],
  };
}

function fixture({ running = true, prior, resolve, crop, edit, extra = [], fast = false, isolated = false, launch,
  start = { mode: 'web', url } } = {}) {
  const calls = [], events = [];
  let created = !!prior, address = created ? url : '', href = created ? url : 'about:blank', serial = 0;
  const driver = {
    catalog: new Map(['launch_app', 'list_windows', 'get_window_state', 'set_value', 'hotkey', 'press_key', 'click', 'right_click', 'move_cursor', 'run_steps']
      .map(name => [name, { name }])),
    call: async (name, args) => {
      calls.push({ name, ...args });
      let data = {}, content = [];
      switch (name) {
        case 'launch_app':
          created = true;
          href = address = args.urls?.[0] || args.additional_arguments?.[1] || url;
          data = { pid, bundle_id: browser.bundle, windows: [win(22), ...extra] };
          break;
        case 'list_windows':
          data.windows = [win(11), ...(created ? [win(22), { ...win(25), is_on_screen: false, z_index: null }, ...extra] : [])];
          break;
        case 'hotkey': if (args.keys.join() === 'cmd,n') created = true; break;
        case 'set_value': address = args.value; break;
        case 'press_key': if (args.key === 'return') href = address; break;
        case 'get_window_state':
          assert.equal(args.window_id, 22, '不能读取已有的个人窗口');
          data = scene(href, address, 's' + String(++serial).padStart(8, '0'));
          edit?.(data, serial, args);
          if (args.include_screenshot) content = [{ type: 'image', data: 'FULL-WINDOW', mimeType: 'image/png' }];
          break;
      }
      return { structuredContent: data, content };
    },
  };
  const options = { isolated, launch, resolve: resolve || (async () => ({ ...browser, pids: running ? [pid] : [] })),
    crop: crop || (async (_frame, _state, rect) => {
      assert.deepEqual([rect.left, rect.top, rect.width, rect.height], [200, 70, 1400, 805]);
      return { type: 'image', mimeType: 'image/jpeg', data: 'PAGE' };
    }) };
  const rt = new CodeMode({ driver, ...start, fast, webOptions: options, resume: prior, emit: e => events.push(e) });
  return { rt, driver, options, calls, events };
}

test('网页模式无网址也只提供网页工具，GUI 和 CLI 都能使用，官网选择只启动一次', async () => {
  for (const address of [undefined, null, '  ']) {
    const opts = requestOptions({ mode: 'web', task: '查找官网的产品', url: address, browser: 'isolated' });
    assert.equal(opts.mode, 'web');
    assert.equal(opts.browser, 'isolated');
    assert.equal(opts.url, undefined);
  }
  for (const address of [3, {}, '不合法', 'file:///tmp', 'https://u:p@example.org']) {
    assert.throws(() => requestOptions({ mode: 'web', task: '读页面', url: address }));
  }
  assert.throws(() => parse(['web', '  ']), /请输入任务/);
  const words = parse(['web', 'Find', 'Apple', 'products']);
  assert.equal(words.task, 'Find Apple products');
  assert.equal(words.url, undefined);
  assert.equal(parse(['web', url, 'Find', 'products']).url, url);
  const start = parse(['web', '在官网查看产品信息']);
  const { rt, calls, events } = fixture({ running: false, fast: true, start });
  assert.equal(rt.mode, 'web');
  assert.match(instructions(rt), /web.open\(\{search/);
  assert.doesNotMatch(instructions(rt), /cua\("launch_app"/);
  const opened = await rt.execute('const s = await web.open("https://www.example.org"); return [s.url,typeof screen,typeof cua]');
  assert.equal(opened.isError, false, opened.content[0].text);
  assert.deepEqual(JSON.parse(opened.content[0].text), [url, 'undefined', 'undefined']);
  assert.equal(events.at(-1).pageHost, 'www.example.org');
  assert.equal((await rt.execute('return web.open("https://elsewhere.org")')).isError, false);
  assert.deepEqual(calls.filter(c => c.name === 'launch_app').map(c => c.urls), [[url]]);
});

test('自动搜索只提交公开关键词，地址编码不能注入参数，异常输入不能启动浏览器', async () => {
  const task = '帮我对比几款产品的价格，再整理成表格';
  const { rt, calls, events } = fixture({ running: false, fast: true, start: { mode: 'web', task } });
  for (const arg of ['file:///tmp', 'https://u:p@example.com/', 'javascript:alert(1)', 'https://127.0.0.1/',
    'https://[::1]/', 'http://public.example', 'https://foo.local', 'https://example.org/?q=abc',
    { search: task }, { search: 'a@example.com' }, { search: '内网项目' }, { search: ' ' }, { search: 'a'.repeat(101) }]) {
    assert.equal((await rt.execute('return web.open(' + JSON.stringify(arg) + ')')).isError, true);
  }
  assert.deepEqual(calls, []);
  const query = 'A&B + 价格#2';
  const result = await rt.execute('return web.open({search:' + JSON.stringify(query) + '})');
  assert.equal(result.isError, false, result.content[0].text);
  const page = new URL(calls[0].urls[0]);
  assert.equal(page.origin + page.pathname, 'https://www.bing.com/search');
  assert.deepEqual([...page.searchParams], [['q', query]]);
  assert.equal(page.hash, '');
  assert.deepEqual(events.at(-1).operations, ['search']);
  assert.ok(!JSON.stringify(calls).includes(task));
});

test('识别任务内链接、中文标点和 Markdown，私有任务或已开标签请求不会默认公开搜索', () => {
  assert.equal(taskAddress('看 https://example.org这篇文章'), 'https://example.org/');
  assert.equal(taskAddress('阅读 [文档](https://example.org/guide_(v2))，再总结。'), 'https://example.org/guide_(v2)');
  assert.equal(taskAddress('请总结 www.example.org/article?x=2&z=3#intro。'), url + 'article?x=2&z=3#intro');
  assert.equal(taskAddress('进入 http://[::1]:8765/first'), 'http://[::1]:8765/first');
  assert.equal(taskAddress('查看 https://example.org/中文路径。'), 'https://example.org/' + encodeURIComponent('中文路径'));
  assert.equal(taskAddress('打开内网 http://localhost:8090/app'), 'http://localhost:8090/app');
  for (const text of ['请看 javascript:alert(1)', 'file:///tmp/test', '请看 https://x:p@a.example/',
    '阅读 http://', '查询内网审批', '对比已打开的标签页', 'Summarize the current tab', '给 user@example.com 查订单',
    '对比我打开的这几个标签页', '我在浏览器上打开了一些待操作的标签', '总结这几个 tab', 'Compare these tabs']) {
    assert.throws(() => taskAddress(text));
  }
});

test('起始页优先级为原会话、指定网址、正文链接、自动选择，独立窗口可直接使用正文链接', async () => {
  const task = '总结 ' + url + ' 的内容';
  let launched;
  const { rt } = fixture({ start: { mode: 'web', task }, fast: true, isolated: true,
    resolve: () => assert.fail('不能启动系统浏览器'),
    launch: async href => { launched = href; return { pid, window_id: 22 }; },
    edit: state => {
      state.window_title = backgroundTitle;
      state.elements[0].automation_id = 'zerox-cu.address';
      state.elements[3].url = url;
    } });
  assert.doesNotMatch(instructions(rt), /web.open\(\{search/);
  assert.equal((await rt.execute('return web.open({search:"不应发送"})')).isError, false);
  assert.equal(launched, url);
  const manual = fixture({ running: false, fast: true, start: { mode: 'web', url, task: '查看 https://different.org' } });
  await manual.rt.execute('return await web.open("https://other.org")');
  assert.deepEqual(manual.calls[0].urls, [url]);
  const next = fixture({ prior: resume, fast: true, start: { mode: 'web', task: '比较 https://different.org' } });
  assert.equal((await next.rt.execute('return await web.open()')).isError, false);
  assert.equal(next.rt.webWindow.lease.href, resume.href);
  assert.ok(next.calls.every(c => ['list_windows', 'get_window_state'].includes(c.name)));
});

test('网页任务只在已运行的默认浏览器内新建一个任务窗口，不读取原窗口或发送整窗截图', async () => {
  const { rt, calls, events } = fixture();
  const r = await rt.execute('const s=await web.open();return {s,raw:typeof cua}');
  assert.equal(r.isError, false, r.content[0].text);
  const { s, raw } = JSON.parse(r.content[0].text);
  assert.equal(raw, 'undefined');
  assert.match(s.text, /公开起售价/);
  assert.deepEqual(s.image, { width: 1400, height: 805 });
  assert.doesNotMatch(JSON.stringify([r, events]), /FULL-WINDOW|PRIVATE|SECRET/);
  assert.equal(r.content[1].data, 'PAGE');
  assert.equal(calls.filter(c => c.name === 'launch_app' || c.name.startsWith('browser_')).length, 0);
  assert.equal(calls.filter(c => c.keys?.[1] === 'n').length, 1);
  assert.deepEqual(calls.filter(c => c.window_id === 11).map(c => c.keys), [['cmd', 'n']]);
  assert.deepEqual(calls.filter(c => c.name === 'set_value').map(c => c.value), [url]);
  assert.ok(!calls.some(c => c.keys?.[1] === 'l'));
  const submit = calls.find(c => c.name === 'press_key');
  assert.match(submit.element_token, /^s\d+:2$/);
  assert.notEqual(submit.element_token, calls.find(c => c.name === 'set_value').element_token);
  assert.equal(events.filter(e => e.type === 'browser').at(-1).name, 'Safari');
  assert.deepEqual(events.at(-1).operations, ['open']);
  assert.deepEqual(rt.webWindow.lease, resume);
  assert.equal(rt.pendingVerification, false);
  const click = await rt.execute('await web.click({x:20,y:31}); return await web.read()');
  assert.equal(click.isError, false, click.content[0].text);
  const at = calls.find(c => c.name === 'click');
  assert.deepEqual([at.pid, at.window_id, at.x, at.y], [100, 22, 220, 101]);
  assert.ok(calls.filter(c => ['click', 'hotkey', 'press_key'].includes(c.name)).every(c => c.delivery_mode === 'background'));
  assert.ok(!calls.some(c => c.name === 'bring_to_front'));
});

test('Chrome 使用受信任的新窗口请求，按原进程新增窗口绑定，优先点击页面内的真实链接', async () => {
  const chrome = { name: 'Chrome', bundle: 'com.google.Chrome', pids: [pid] };
  const { rt, calls } = fixture({ resolve: async () => chrome, fast: true });
  const r = await rt.execute('return await web.open()');
  assert.equal(r.isError, false, r.content[0].text);
  assert.deepEqual(calls.find(c => c.name === 'launch_app'), { name: 'launch_app', bundle_id: chrome.bundle,
    creates_new_application_instance: true, additional_arguments: ['--new-window', url] });
  assert.deepEqual(rt.webWindow.lease, { ...resume, bundle: chrome.bundle });
  assert.equal((await rt.execute('return web.go("/product")')).isError, false);
  assert.deepEqual(calls.filter(c => c.name === 'click').map(c => c.window_id), [22]);
  assert.equal(calls.at(-1).name, 'get_window_state');
  assert.ok(calls.at(-1).include_screenshot);
  assert.ok(!calls.some(c => ['hotkey', 'press_key', 'set_value'].includes(c.name)));
  assert.equal(calls.filter(c => c.name === 'launch_app').length, 1);
});

test('独立窗口无需解析或启动系统浏览器，必须核对窗口身份，不允许跨模式复用上下文', async () => {
  const options = { isolated: true, fast: true, resolve: () => assert.fail('不可转交系统浏览器'),
    launch: async address => { assert.equal(address, url); return { pid, window_id: 22 }; },
    edit: state => {
      state.window_title = backgroundTitle;
      state.elements[0].automation_id = 'zerox-cu.address';
      state.elements[3].url = url;
    } };
  const { rt, calls, events } = fixture(options);
  const r = await rt.execute('return await web.open()');
  assert.equal(r.isError, false, r.content[0].text);
  assert.ok(calls.every(c => c.name === 'get_window_state' && c.window_id === 22));
  assert.deepEqual(rt.webWindow.lease, { ...resume, bundle: backgroundBundle });
  assert.equal(events.find(e => e.type === 'browser').pid, pid);
  for (const changed of [{ ...options, prior: resume }, { prior: rt.webWindow.lease }, { ...options, edit: () => {} }]) {
    const f = fixture(changed);
    assert.equal((await f.rt.execute('return web.open()')).isError, true);
    assert.ok(f.calls.every(c => c.name === 'get_window_state'));
  }
});

test('浏览器未运行时仅启动系统选定的应用，多个恢复窗口时不猜测任务归属', async () => {
  const { rt, calls } = fixture({ running: false });
  const r = await rt.execute('return await web.open()');
  assert.equal(r.isError, false, r.content[0].text);
  assert.deepEqual(calls[0], { name: 'launch_app', bundle_id: browser.bundle, urls: [url] });
  assert.equal(calls.filter(c => c.name === 'launch_app').length, 1);
  const many = fixture({ running: false, extra: [win(43)] });
  assert.equal((await many.rt.execute('return await web.open()')).isError, true);
  assert.deepEqual(many.calls.map(c => c.name), ['launch_app']);
});

test('追问只复用已验证窗口，默认程序、页面或标签变化时不回退到其他浏览器', async () => {
  const { rt, calls, events } = fixture({ prior: resume });
  assert.equal((await rt.execute('return await web.open()')).isError, false);
  assert.ok(calls.every(c => ['list_windows', 'get_window_state'].includes(c.name)));
  assert.deepEqual(events.at(-1).operations, ['resume']);
  for (const options of [
    { resolve: async () => { throw new Error('缺少默认浏览器'); } },
    { prior: { ...resume, pid: 999 } },
    { prior: { ...resume, bundle: 'org.mozilla.firefox' } },
    { edit: state => { state.elements[3].url = url + 'personal'; } },
    { edit: state => { state.elements.push({ role: 'AXTab', selected: false }); } },
  ]) {
    const f = fixture({ prior: resume, ...options });
    const response = await f.rt.execute('return await web.open()');
    assert.equal(response.isError, true);
    assert.equal(response.content.length, 1);
    assert.equal(f.rt.observed, false);
    assert.ok(f.calls.every(c => ['list_windows', 'get_window_state'].includes(c.name)));
  }
});

test('无可靠裁剪时只提供 AX，既不发送整图也不接受无图坐标', async () => {
  const { rt, calls } = fixture({ prior: resume, crop: async () => undefined });
  const opened = await rt.execute('return await web.open()');
  assert.equal(opened.content.length, 1);
  assert.doesNotMatch(opened.content[0].text, /image|SECRET|PRIVATE/);
  assert.equal((await rt.execute('return web.click({x:0,y:0})')).isError, true);
  assert.equal((await rt.execute('return web.rightClick({x:0,y:0})')).isError, true);
  assert.ok(!calls.some(c => c.name.endsWith('click')));
  const bad = { ...scene(), screenshot_frame_valid: false };
  assert.equal(pageRect(bad, page), undefined);
  assert.equal(pageRect(scene(), { frame: { ...page.frame, x: -222 } }), undefined);
  const state = scene();
  const filtered = describePage(state, state.elements[3], { query: '售价' }, 3);
  assert.deepEqual(filtered.content_refs.map(x => x.name), ['公开起售价']);
  assert.equal(filtered.refs.length, 0);
});

test('操作前用新树核对控件身份，拒绝位置变化和复用旧控件，悬停按窗口像素定位', async () => {
  let mode = '';
  const { rt, calls } = fixture({ prior: resume, edit: data => {
    if (mode === 'shift') data.elements[3].frame = { ...page.frame, y: -960, h: 960 };
    if (mode === 'change') data.elements[5].label = '其他操作';
  } });
  const r = await rt.execute('const s=await web.open();store("ref",s.actions[0].split(" ")[0]);return s.url');
  assert.equal(r.isError, false);
  mode = 'shift';
  assert.equal((await rt.execute('return web.click({x:22,y:42})')).isError, true);
  assert.equal((await rt.execute('return web.rightClick(22,42)')).isError, true);
  mode = 'change';
  assert.equal((await rt.execute('return web.click(load("ref"))')).isError, true);
  assert.equal((await rt.execute('return web.rightClick(load("ref"))')).isError, true);
  mode = '';
  const hovered = await rt.execute('return web.hover(load("ref"))');
  assert.equal(hovered.isError, false);
  assert.match(JSON.parse(hovered.content[0].text).notice, /未识别到新增/);
  assert.equal(rt.pendingVerification, false);
  assert.equal(calls.filter(c => c.name === 'move_cursor').length, 1);
  const cursor = calls.find(c => c.name === 'move_cursor');
  assert.deepEqual(cursor.target, { kind: 'window', pid, window_id: 22 });
  assert.deepEqual([cursor.x,cursor.y], [230,110]);
  assert.ok(!calls.some(c => c.name.endsWith('click')));
});

const floating = (role, label, index, y, extra = {}) => ({ role, label,
  parent_index: 5, element_index: index, frame: { x: 60, y, w: 120, h: 24 }, ...extra });

test('悬停自动等待页尾延迟菜单，支持多层悬停，按最新引用仅选择一次', async () => {
  let probes = 0;
  const { rt, calls, events } = fixture({ prior: resume, fast: true, start: { mode: 'web', recipes: new Recipes() },
    edit: (state, n) => {
      state.elements.push(floating('AXStaticText', '实时计数 ' + n, 19, -650));
      for (let i = 0; i < 405; i++) state.elements.push(floating('AXStaticText', '常驻' + i, 20 + i, -100));
      const moves = calls.filter(c => c.name === 'move_cursor').length;
      if (!moves || ++probes < 4 || calls.some(c => c.name === 'click')) return;
      state.elements.push(floating('AXMenuItem', '子菜单', 500, -900, { element_token: 'first' + n }),
        floating('AXButton', '不可用', 501, -800, { element_token: 'bad', enabled: false }),
        floating('AXButton', '不可见', 502, 10, { element_token: 'bad' }),
        floating('AXStaticText', '私密', 503, -840, { protected: true }),
        floating('AXButton', '工具栏', 504, -800, { parent_index: 3, element_token: 'bad' }));
      if (moves > 1) state.elements.push(floating('AXButton', '导出', 505, -850, { element_token: 'next' + n }));
    } });
  const first = await rt.execute('const s=await web.open();return tools.web_hover_read({inputs:[s.actions[0].split(" ")[0]]})');
  assert.equal(first.isError, false, first.content[0].text);
  const sub = JSON.parse(first.content[0].text).hover;
  assert.deepEqual(sub.items.map(i => i.name), ['子菜单']);
  assert.deepEqual(sub.text, []);
  assert.ok(probes >= 5);
  assert.deepEqual(events.at(-1).operations, ['resume', 'hover', 'read']);
  const next = await rt.execute('return web.hover({ref:"' + sub.items[0].ref + '"})');
  const leaf = JSON.parse(next.content[0].text).hover;
  assert.deepEqual(leaf.items.map(i => i.name), ['导出']);
  assert.equal(calls.filter(c => c.name === 'move_cursor').length, 2);
  assert.ok(!calls.some(c => c.name.endsWith('click')));
  assert.equal((await rt.execute('await web.click("' + leaf.items[0].ref + '");return web.read()')).isError, false);
  const writes = calls.filter(c => c.name.endsWith('click'));
  assert.equal(writes.length, 1);
  assert.equal(writes[0].element_token, 'next' + calls.slice(0, calls.indexOf(writes[0])).filter(c => c.name === 'get_window_state').length);
});

test('悬停同一入口时保留已展开的选项，可在一段脚本里按唯一标题点击并核实结果', async () => {
  const { rt, calls } = fixture({ prior: resume, fast: true, edit: state => {
    if (calls.some(c => c.name === 'click')) state.elements.push(floating('AXHeading', '已打开', 30, -830));
    else if (calls.some(c => c.name === 'move_cursor')) state.elements.push(
      floating('AXHeading', '新建文档', 20, -880), floating('AXStaticText', '查看说明', 21, -850));
  } });
  const result = await rt.execute('const s=await web.open();const m=await web.hover(s.actions[0].split(" ")[0]);' +
    'const menu=await web.hover(m.actions[0].split(" ")[0]);const items=menu.hover.items.filter(i=>i.name==="新建文档");' +
    'if(items.length!==1)return menu;await web.click(items[0].ref);return web.read()');
  assert.equal(result.isError, false, result.content[0].text);
  assert.match(result.content[0].text, /已打开/);
  assert.equal(calls.filter(c => c.name === 'move_cursor').length, 2);
  assert.equal(calls.filter(c => c.name === 'click').length, 1);
});

test('悬停卡片只给可见标题一个定位点，点击前复核位置、像素和菜单是否仍在', async () => {
  for (const change of ['none', 'closed', 'moved', 'pixels', 'disabled']) {
    let changed = false;
    const { rt, calls } = fixture({ prior: resume, fast: true,
      crop: async (frame, state, rect) => ({ type: 'image', mimeType: 'image/jpeg',
        data: rect.width === 40 ? frame.data : (changed && change === 'pixels' ? 'NEW' : 'PAGE') }),
      edit: state => {
        if (!calls.some(c => c.name === 'move_cursor') || (changed && change === 'closed')) return;
        const y = changed && change === 'moved' ? -890 : -900;
        state.elements.push(floating('AXHeading', '创建新人群', 15, y, { enabled: !(changed && change === 'disabled') }),
          floating('AXStaticText', '创建新人群', 16, y, { parent_index: 15 }));
      } });
    const result = await rt.execute('await web.open();return web.hover(30,40)');
    assert.equal(result.isError, false, result.content[0].text);
    const hover = JSON.parse(result.content[0].text).hover;
    assert.equal(hover.items.length, 1);
    assert.equal(hover.items[0].kind, 'text');
    assert.deepEqual(hover.text, ['创建新人群']);
    const move = calls.find(c => c.name === 'move_cursor');
    assert.deepEqual([move.x, move.y], [230, 110]);
    changed = true;
    const target = change === 'closed' ? '{x:60,y:65}' : JSON.stringify(hover.items[0].ref);
    const click = await rt.execute('await web.click(' + target + ');return web.read()');
    const clicks = calls.filter(c => c.name === 'click');
    if (change === 'none') {
      assert.equal(click.isError, false, click.content[0].text);
      assert.deepEqual(clicks, [{ name: 'click', pid, window_id: 22, x: 260, y: 135, delivery_mode: 'background' }]);
    } else {
      assert.equal(click.isError, true, change);
      assert.match(click.content[0].text, /本次操作未发送/);
      assert.equal(clicks.length, 0);
    }
  }
});

test('悬停支持按可见行文字定位，过期、越界、混用按键、越权和跨窗口请求不投递', async () => {
  const { rt, calls } = fixture({ prior: resume, fast: true, edit: state => {
    state.observations.push(floating('AXStaticText', '列表行', undefined, -976, { in_web_content: true }));
    if (calls.some(c => c.name === 'move_cursor')) state.elements.push(floating('AXButton', '更多', 15, -890, { element_token: 'more' }));
  } });
  const result = await rt.execute('await web.open();const page=await web.read({query:"列表行",shot:true});' +
    'store("row",page.hoverTargets[0].ref);return page');
  assert.equal(result.isError, false, result.content[0].text);
  for (const script of ['web.click(load("row"))', 'web.hover({ref:load("row"),x:0,y:0})', 'web.hover(-1,2)',
    'web.hover({x:0,y:805})', 'web.hover({x:1,y:3,button:"left"})', 'web.hover({ref:load("row"),foreground:true})',
    'web.hover({ref:load("row"),target:{kind:"window",pid:123}})']) {
    assert.equal((await rt.execute('return ' + script)).isError, true, script);
  }
  assert.ok(!calls.some(c => c.name === 'move_cursor' || c.name === 'click'));
  const active = await rt.execute('await web.hover(load("row"))');
  assert.equal(active.isError, false, active.content[0].text);
  assert.equal(JSON.parse(active.content[0].text).hover.items[0].name, '更多');
  assert.equal(calls.find(c => c.name === 'move_cursor').y, 75);
  assert.equal((await rt.execute('return web.hover(load("row"))')).isError, true);
  assert.equal(calls.filter(c => c.name === 'move_cursor').length, 1);
});

test('Chrome 悬停仅投递给核对过的窗口，不能发送时说明原因，不用虚拟指针冒充成功', async () => {
  const chrome = { ...browser, name: 'Google Chrome', bundle: 'com.google.Chrome' };
  for (const status of ['sent', 'inactive', 'permission', 'changed', 'mismatch']) {
    const checked = [];
    const inputCheck = {
      check: async process => checked.push(process),
      hover: async args => {
        assert.deepEqual(checked, [pid]);
        assert.deepEqual(JSON.parse(JSON.stringify(args)), { pid, window_id: 22, delivery_mode: 'background' });
        checked.push('hover');
        return { structuredContent: { status } };
      },
    };
    const { rt, calls } = fixture({ prior: { ...resume, bundle: chrome.bundle }, fast: true, resolve: async () => chrome,
      start: { mode: 'web', canSee: false, inputCheck },
      edit: (state, n) => {
        delete state.window_bounds;
        if (n > 2) state.elements[5].element_index = 120;
        if (checked.includes('hover')) state.elements.push(floating('AXButton', '出现了', 20, -900, { element_token: 'later' }));
      } });
    const r = await rt.execute('const s=await web.open();return web.hover(s.actions[0].split(" ")[0])');
    assert.equal(r.isError, status === 'changed', r.content[0].text);
    assert.deepEqual(checked, [pid, 'hover']);
    assert.ok(calls.every(c => ['get_window_state', 'list_windows'].includes(c.name) && !c.include_screenshot));
    if (status === 'changed') assert.match(r.content[0].text, /未发送/);
    else if (status === 'sent') assert.equal(JSON.parse(r.content[0].text).hover.items[0].name, '出现了');
    else {
      assert.equal(JSON.parse(r.content[0].text).hover, undefined);
      assert.match(JSON.parse(r.content[0].text).notice, /未发送悬停/);
      assert.match((await rt.execute('return web.click(33,40)')).content[0].text, /本次点击未发送/);
      assert.ok(!calls.some(c => c.name === 'click'));
    }
  }
});

test('独立窗口悬停只允许写入窗口直属的专用控件，不把网页同名输入框当成助手', async () => {
  for (const genuine of [false, true]) {
    const { rt, calls } = fixture({ isolated: true, fast: true, launch: async () => ({ pid, window_id: 22 }),
      start: { mode: 'web', url, canSee: false }, edit: state => {
        state.window_title = backgroundTitle;
        state.elements[0].automation_id = 'zerox-cu.address';
        state.elements[3].url = url;
        state.elements.unshift({ role: 'AXWindow', element_index: 0 });
        const handle = { role: 'AXTextArea', automation_id: 'zerox-cu.hover', frame: { x: 21, y: 1, w: 16, h: 16 } };
        state.elements.push({ ...handle, element_index: 40, element_token: 'malicious', parent_index: 5 });
        if (genuine) state.elements.push({ ...handle, element_index: 41, element_token: 'real', parent_index: 0 });
        if (calls.some(c => c.name === 'set_value')) state.elements.push(floating('AXStaticText', '提示内容', 30, -890));
      } });
    const result = await rt.execute('const s=await web.open();return web.hover(s.actions[0].split(" ")[0])');
    assert.equal(result.isError, !genuine, result.content[0].text);
    const inputs = calls.filter(c => c.name !== 'get_window_state');
    assert.deepEqual(inputs, genuine ? [{ name: 'set_value', pid, window_id: 22, element_token: 'real',
      value: JSON.stringify({ window: 22, addressHash: digest(url), width: 1680, height: 966, x: 36, y: 48 }) }] : []);
    if (genuine) assert.deepEqual(JSON.parse(result.content[0].text).hover.text, ['提示内容']);
  }
});

test('悬停时短暂出现又消失的文字只作记录，失效引用不能点击', async () => {
  let seen = 0;
  const { rt, calls } = fixture({ prior: resume, fast: true, edit: state => {
    if (calls.filter(c => c.name === 'move_cursor').length > seen) {
      state.elements.push(floating('AXMenuItem', '短暂菜单', 15, -800, { element_token: 'transient' }));
      seen++;
    }
  } });
  const result = await rt.execute('await web.open();return web.hover({x:33,y:40})');
  const { hover, notice } = JSON.parse(result.content[0].text);
  assert.deepEqual(hover, { items: [], text: [], disappeared: ['短暂菜单'] });
  assert.match(notice, /已消失/);
  assert.ok(![...rt.webWindow.refs.values()].some(n => n.element_token === 'transient'));
  assert.match((await rt.execute('return web.click(45,143)')).content[0].text, /本次点击未发送/);
  const queued = await rt.execute('await Promise.all([web.hover(33,40),web.rightClick(45,143)])');
  assert.equal(seen, 2);
  assert.match(queued.content[0].text, /本次点击未发送/);
  assert.ok(!calls.some(c => c.name.endsWith('click')));
});

test('只读委派不能通过网页方法或内置模板触发悬停', async () => {
  const { rt, calls } = fixture({ prior: resume, fast: true,
    start: { mode: 'web', recipes: new Recipes(), delegation: { readOnly: true } } });
  await rt.execute('const s=await web.open();store("ref",s.actions[0].split(" ")[0])');
  for (const action of ['web.hover(load("ref"))', 'tools.web_hover_read({inputs:[load("ref")]})']) {
    assert.match((await rt.execute('return ' + action)).content[0].text, /只读网页/);
  }
  assert.ok(calls.every(c => ['get_window_state', 'list_windows'].includes(c.name)));
});

test('工具库右键使用本次网页控件，回读新菜单，选项要用最新引用，右键不产生导航许可', async () => {
  const { rt, calls, events } = fixture({ prior: resume, fast: true, start: { mode: 'web', recipes: new Recipes(), canSee: false },
    edit: (state, n) => {
      if (!calls.some(c => c.name === 'right_click') || calls.some(c => c.name === 'click')) return;
      state.elements.push({ role: 'AXMenu', parent_index: 5, element_index: 18 },
        { role: 'AXMenuItem', parent_index: 18, element_index: 19, label: '打开详情', element_token: 'new' + n + ':19',
          frame: { x: 84, y: -918, w: 130, h: 30 } });
    } });
  assert.match(instructions(rt), /web.rightClick/);
  const result = await rt.execute('const s=await web.open(); const ref=s.actions[0].split(" ")[0];store("old",ref);' +
    'return tools.web_rightClick_read({inputs:[ref]})');
  assert.equal(result.isError, false, result.content[0].text);
  const menu = JSON.parse(result.content[0].text).contextMenu;
  assert.equal(menu.kind, 'page');
  assert.equal(menu.items[0].name, '打开详情');
  assert.ok(!rt.webWindow.following && !rt.pendingVerification);
  assert.deepEqual(events.at(-1).operations, ['resume', 'rightClick', 'read']);
  assert.match(events.at(-1).message, /网页菜单 · 1 个可用选项/);
  const clicks = calls.filter(c => c.name.endsWith('click'));
  assert.equal(clicks.length, 1);
  assert.equal(clicks[0].name, 'right_click');
  assert.equal(clicks[0].delivery_mode, 'background');
  assert.equal(clicks[0].element_token, 's00000003:7');
  assert.ok(!calls.some(c => c.include_screenshot));
  assert.equal((await rt.execute('return web.click(load("old"))')).isError, true);
  const action = await rt.execute('await web.click("' + menu.items[0].ref + '");return web.read()');
  assert.equal(action.isError, false, action.content[0].text);
  assert.equal(JSON.parse(action.content[0].text).contextMenu, undefined);
  assert.match(calls.find(c => c.name === 'click').element_token, /^new\d+:19$/);
});

test('网页坐标右键复用截图裁剪偏移，未见菜单时不重复、不误发左键', async () => {
  const { rt, calls, events } = fixture({ prior: resume, fast: true });
  await rt.execute('return web.open()');
  for (const script of ['web.rightClick({ref:"p2:7",x:0,y:0})', 'web.click({x:0,y:1,button:"middle"})',
    'web.rightClick({x:1,y:2,button:"left"})', 'web.rightClick({x:1400,y:0})',
    'web.rightClick({x:1,y:2,foreground:true})', 'web.click({x:1,y:2,button:"right",foreground_fallback:true})',
    'web.rightClick({x:1,y:2,delivery_mode:"foreground"})', 'web.dismissMenu()']) {
    assert.equal((await rt.execute('return ' + script)).isError, true, script);
  }
  const r = await rt.execute('return web.click({x:22,y:42,button:"right"})');
  assert.equal(r.isError, false, r.content[0].text);
  assert.match(JSON.parse(r.content[0].text).notice, /未识别到菜单/);
  assert.equal(r.content[1].data, 'PAGE');
  assert.ok(!rt.webWindow.following && !rt.pendingVerification);
  assert.deepEqual(calls.filter(c => c.name.endsWith('click') || c.name === 'press_key'), [
    { name: 'right_click', pid, window_id: 22, x: 222, y: 112, delivery_mode: 'background' },
  ]);
  assert.deepEqual(events.at(-1).operations, ['rightClick', 'read']);
  assert.doesNotMatch(JSON.stringify([r, events]), /FULL-WINDOW|PRIVATE|SECRET/);
});

function nativeFixture() {
  const options = { position: 84, inspect: '检查' };
  const fixtureState = fixture({ prior: resume, fast: true, edit: (state, n, args) => {
    const sent = fixtureState.calls.map(c => c.name);
    if (options.large) {
      state.truncated = !args.query;
      state.ui_tree_revision = 17;
      if (!args.query?.includes(sent.includes('click') ? 'AXWebArea' : 'AXMenu')) return;
    }
    state.elements.push({ role: 'AXWindow', element_index: 0 },
      { role: 'AXMenuBar', element_index: 30 },
      { role: 'AXMenu', element_index: 31, parent_index: 30, frame: { x: 84, y: -918, w: 160, h: 115 } },
      { role: 'AXMenuItem', element_index: 32, parent_index: 31, label: 'PRIVATE BAR', element_token: 'bar' });
    if (sent.includes('click')) {
      state.elements.push({ role: 'AXWebArea', url: 'devtools://devtools/bundled/', element_index: 35, frame: page.frame },
        { role: 'AXStaticText', label: 'PRIVATE CONSOLE', element_index: 36, parent_index: 35 });
    } else if ((options.preexisting || sent.includes('right_click')) && !sent.includes('press_key')) {
      const frame = { x: options.position, y: -918, w: 160, h: 115 };
      const item = { role: 'AXMenuItem', parent_index: 11, frame: { ...frame, h: 25 }, actions: ['AXPress','AXPick'] };
      state.elements.push({ role: 'AXMenu', element_index: 11, parent_index: 0, frame },
        { ...item, element_index: 12, label: options.inspect, element_token: 'inspect-' + n },
        { ...item, element_index: 13, label: 'PRIVATE CLIPBOARD', element_token: 'secret' },
        { ...item, element_index: 14, label: 'Copy', enabled: false, element_token: 'disabled' });
    }
  } });
  return { ...fixtureState, options };
}

test('大页面菜单独立读取，中断恢复时复核原菜单，不还原旧令牌或重新右键', async () => {
  const { rt, driver, calls, options } = nativeFixture();
  options.large = true;
  const r = await rt.execute('await web.open();return web.rightClick(30,40)');
  assert.equal(r.isError, false, r.content[0].text);
  const lease = rt.webWindow.lease;
  assert.equal(lease.menu.kind, 'browser');
  assert.match(lease.menu.key, /^[0-9a-f]{64}$/);
  assert.deepEqual(Object.keys(lease.menu).sort(), ['expires', 'key', 'kind']);
  assert.doesNotMatch(JSON.stringify(lease), /CLIPBOARD|检查|inspect-|element_token|"ref"/);
  rt.close();
  const resumeWith = menu => new CodeMode({ mode: 'web', driver, resume: { ...lease, menu }, fast: true, canSee: false,
    webOptions: { resolve: async () => browser }, recovery: { pending: false } });
  for (const bad of [{ ...lease.menu, key: '1'.repeat(64) }, { ...lease.menu, expires: Date.now() - 1 }]) {
    const wrong = resumeWith(bad);
    const result = await wrong.execute('return web.open()');
    assert.equal(JSON.parse(result.content[0].text).contextMenu, undefined);
    assert.equal((await wrong.execute('return web.dismissMenu()')).isError, true);
    wrong.close();
  }
  const restored = resumeWith(lease.menu);
  const result = await restored.execute('return web.open()');
  const item = JSON.parse(result.content[0].text).contextMenu.items[0];
  assert.equal(item.name, '检查');
  assert.deepEqual(restored.webWindow.lease.menu, lease.menu);
  assert.equal(restored.stats.actions, 0);
  const clicked = await restored.execute('await web.click("' + item.ref + '");return web.read()');
  assert.equal(clicked.isError, false, clicked.content[0].text);
  assert.equal(JSON.parse(clicked.content[0].text).inspectorOpen, true);
  assert.equal(restored.webWindow.lease.menu, undefined);
  assert.deepEqual(calls.filter(c => c.name.endsWith('click') || c.name === 'press_key').map(c => c.name), ['right_click', 'click']);
  assert.match(calls[calls.findIndex(c => c.name === 'click') - 1].query, /AXMenu/);
  restored.close();
});

test('只接入本次右键的原生页面菜单，检查使用新令牌，保留网页且不透出控制台', async () => {
  const { rt, calls, events } = nativeFixture();
  const r = await rt.execute('const s=await web.open();await web.click(s.actions[0].split(" ")[0],{button:"right"})');
  assert.equal(r.isError, false, r.content[0].text);
  const menu = JSON.parse(r.content[0].text).contextMenu;
  assert.equal(menu.kind, 'browser');
  assert.match(events.at(-1).message, /浏览器菜单 · 1 个可用选项/);
  assert.deepEqual(menu.items.map(x => x.name), ['检查']);
  const ref = menu.items[0].ref;
  for (const script of ['web.click({x:0,y:0})', 'web.click("m1:0")', 'web.rightClick("' + ref + '")',
    'web.type({ref:"' + ref + '",text:"x"})', 'web.go("/other")']) {
    assert.equal((await rt.execute('return ' + script)).isError, true);
  }
  const reread = await rt.execute('return web.read()');
  assert.equal((await rt.execute('return web.click("' + ref + '")')).isError, true);
  const current = JSON.parse(reread.content[0].text).contextMenu.items[0];
  const select = await rt.execute('await web.click("' + current.ref + '");return web.read({shot:true})');
  assert.equal(select.isError, false, select.content[0].text);
  assert.equal(JSON.parse(select.content[0].text).inspectorOpen, true);
  assert.equal(rt.webWindow.lease.href, url);
  assert.deepEqual(calls.filter(c => c.name.endsWith('click')).map(c => c.name), ['right_click', 'click']);
  const choice = calls.find(c => c.name === 'click');
  assert.equal(choice.element_token, 'inspect-' + calls.slice(0, calls.indexOf(choice)).filter(c => c.name === 'get_window_state').length);
  assert.equal(choice.delivery_mode, 'background');
  assert.doesNotMatch(JSON.stringify([r, reread, select, events]), /PRIVATE|SECRET|FULL-WINDOW|devtools:|inspect-|CLIPBOARD/);
});

test('不接管预先存在、远离指针或已改变的弹层，关闭菜单只向已核实的窗口发送 Escape', async () => {
  for (const mode of ['preexisting', 'away', 'changed', 'dismiss']) {
    const { rt, calls, options } = nativeFixture();
    options.preexisting = mode === 'preexisting';
    if (mode === 'away') options.position = 610;
    const r = await rt.execute('await web.open();return web.rightClick(30,40)');
    if (mode === 'preexisting') assert.equal(r.isError, true);
    else {
      assert.equal(r.isError, false, r.content[0].text);
      const menu = JSON.parse(r.content[0].text).contextMenu;
      if (mode === 'away') assert.equal(menu, undefined);
      if (mode === 'changed') {
        options.inspect = 'Copy';
        assert.equal((await rt.execute('return web.click("' + menu.items[0].ref + '")')).isError, true);
      }
    }
    const dismissed = await rt.execute('return web.dismissMenu()');
    assert.equal(dismissed.isError, mode !== 'dismiss');
    assert.equal(calls.some(c => c.name === 'click'), false);
    assert.equal(calls.filter(c => c.name === 'right_click').length, mode === 'preexisting' ? 0 : 1);
    assert.deepEqual(calls.filter(c => c.name === 'press_key'), mode === 'dismiss' ?
      [{ name: 'press_key', key: 'escape', pid, window_id: 22, delivery_mode: 'background' }] : []);
  }
});

test('系统默认浏览器的地址栏无法验证时不按回车，也不反复创建新窗口', async () => {
  const f = fixture({ edit: data => { data.elements[0].value = url + 'wrong'; } });
  const result = await f.rt.execute('return web.open()');
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /未按回车/);
  assert.equal((await f.rt.execute('return web.open()')).isError, true);
  assert.equal(f.calls.filter(c => c.keys?.[1] === 'n').length, 1);
  assert.ok(!f.calls.some(c => ['press_key','launch_app'].includes(c.name)));
});

test('启动页内同名字段、获得焦点的侧栏和不唯一的地址栏都不会收到输入', async () => {
  for (const edit of [
    data => { Object.assign(data.elements[0], { label: '搜索书签', focused: true }); },
    data => { data.elements.push({ ...data.elements[0], focused: true }); },
    data => {
      const field = data.elements.shift();
      data.elements.push({ ...field, parent_index: 6, focused: true });
    },
  ]) {
    const f = fixture({ edit, fast: true });
    const result = await f.rt.execute('return web.open()');
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /未输入网址/);
    assert.ok(!f.calls.some(c => ['set_value', 'press_key', 'type_text'].includes(c.name)));
  }
});

test('网页表单的点击、全选、输入和回车都走精确窗口的后台路径', async () => {
  const { rt, calls } = fixture({ prior: resume, edit: state => {
    state.elements[5].role = 'AXTextField';
    state.elements[5].label = '探针输入框';
  } });
  const result = await rt.execute('const s=await web.open();return await web.type({ref:s.actions[0].split(" ")[0],text:"test\\n"})');
  assert.equal(result.isError, false, result.content[0].text);
  const writes = calls.filter(c => !['get_window_state','list_windows'].includes(c.name));
  assert.deepEqual(writes.map(c => c.name), ['click','hotkey','type_text','press_key']);
  assert.ok(writes.every(c => c.delivery_mode === 'background' && c.pid === pid && c.window_id === 22 && c.element_token));
});

test('核验期间允许页面从旧内容过渡到新内容，读取稳定后会锁定网址', async () => {
  const adapter = new WebWindow();
  Object.assign(adapter, { w: { pid, window_id: 22 }, opened: true, location: url, browser });
  adapter.follow(scene(), url + 'product');
  let lease;
  const read = href => adapter.snapshot({}, async () => ({ data: scene(href) }), undefined, (_, current) => { lease = current; });
  await read(url);
  await read(url + 'product');
  adapter.commitRead(lease);
  await assert.rejects(read(url + 'other'), /地址已改变/);
});

test('桌面启动浏览器也遵循系统默认选择，拒绝隐式创建实例，不影响普通应用', async () => {
  for (const name of ['Google Chrome', '/Applications/Arc.app', 'Microsoft Edge', 'Safari', 'Firefox Nightly', '默认浏览器']) {
    assert.ok(browserLaunch({ name }), name);
  }
  for (const name of ['Knowledge', 'Calendar', 'Calculator', '/Applications/Research.app']) {
    assert.equal(browserLaunch({ name }), false);
  }
  assert.equal(browserLaunch({ bundle_id: 'com.google.Chrome.canary' }), true);
  const registered = new Set(['org.example.testapp', 'testapp']);
  assert.equal(browserLaunch({ name: '/Applications/TestApp.app' }, registered), true);
  assert.equal(browserLaunch({ bundle_id: 'org.example.TestApp' }, registered), true);
  const { driver, options, calls } = fixture();
  const rt = new CodeMode({ driver, webOptions: options });
  const r = await rt.execute('return cua("launch_app",{name:"Google Chrome",additional_arguments:["--new-window"],creates_new_application_instance:true,webkit_inspector_port:8888})');
  assert.equal(r.isError, false, r.content[0].text);
  assert.deepEqual(calls[0], { name: 'launch_app', bundle_id: 'com.apple.Safari' });
  assert.equal((await rt.execute('return cua("run_steps",{steps:[{launch_app:{name:"Firefox"}}]})')).isError, true);
  assert.equal(calls.length, 1);
});

test('极速网页先用 AX 确认新窗口内容，稳定后只截一次页面，禁止展示原窗口和工具栏', async () => {
  const { rt, calls } = fixture({ fast: true });
  const r = await rt.execute('return await web.open()');
  assert.equal(r.isError, false, r.content[0].text);
  assert.equal(r.content.find(x => x.type === 'image').data, 'PAGE');
  assert.ok(!JSON.stringify(r).includes('PRIVATE'));
  assert.ok(!JSON.stringify(r).includes('FULL-WINDOW'));
  assert.equal(calls.filter(x => x.name === 'get_window_state' && x.include_screenshot).length, 1);
  assert.equal(calls.filter(x => x.name === 'hotkey' && x.keys[1] === 'n').length, 1);
  assert.equal(calls.filter(x => x.name === 'launch_app').length, 0);
  assert.ok(calls.filter(x => x.name === 'get_window_state').every(x => x.window_id === 22));
});

const chrome = { name: 'Chrome', bundle: 'com.google.Chrome', pids: [pid] };
const product = url + 'shop/buy-computer/workstation/';
function storefront(edit) {
  let current = product;
  const fixtureData = fixture({ fast: true, resolve: async () => chrome, start: { mode: 'web', url: product },
    edit(state, serial, args) {
      state.elements[3].url = state.elements[0].value = current;
      Object.assign(state.elements[5], { role: 'AXButton', label: '切换容量', url: undefined });
      edit?.(state, serial, args);
    } });
  return { ...fixtureData, move: address => { current = address; } };
}

function optionPage(edit) {
  return storefront((state, serial, args) => {
    const heading = { role: 'AXHeading', label: '选择容量', value: '2', parent_index: 6, element_index: 15 };
    const radio = { role: 'AXRadioButton', label: '大容量', value: '0', selected: false, enabled: true,
      parent_index: 6, element_index: 16, element_token: 'ref-' + serial };
    state.elements.push(heading, radio);
    edit(state, radio, heading, serial, args);
  });
}

test('选项序号改变时只用新令牌点击一次，等价格和依赖控件更新后回读，已选项不再投递', async () => {
  let moved = false, polls = 0;
  const { rt, calls, events } = optionPage((state, radio, heading, serial) => {
    if (moved) radio.element_index++;
    const sent = calls.some(c => c.name === 'click');
    if (sent) { radio.value = '1'; polls++; }
    state.observations[0].value = polls >= 3 ? '更新后总价' : '旧总价';
    state.elements.push({ ...radio, label: '下一组', element_index: 20, element_token: 'other-' + serial,
      value: '0', enabled: polls >= 3 });
  });
  const start = await rt.execute('const p=await web.open();store("r",p.choices[0].options[0].ref);return p.choices');
  assert.equal(start.isError, false, start.content[0].text);
  assert.match(start.content[0].text, /disabled/);
  assert.match(events.find(e => e.type === 'observed').message, /首次读到 2 个选项，已选 0 个/);
  moved = true;
  const before = calls.filter(c => c.name === 'get_window_state').length;
  const result = await rt.execute('await web.click(load("r"));return web.read()');
  assert.equal(result.isError, false, result.content[0].text);
  const s = JSON.parse(result.content[0].text);
  assert.equal(s.lastChoice.status, 'sent');
  assert.equal(s.lastChoice.urlChanged, false);
  assert.equal(s.lastChoice.wasChecked, false);
  assert.equal(s.lastChoice.checked, true);
  assert.deepEqual(s.initialChoices, { total: 2, selected: 0, unknown: 0, partial: false });
  assert.deepEqual(s.recentClicks, [{ name: '大容量', checked: true, urlChanged: false }]);
  assert.match(events.findLast(e => e.type === 'observed').message, /点击「大容量」 · 回读已选中/);
  assert.match(s.text, /更新后总价/);
  assert.equal(s.choices[0].options[0].checked, true);
  assert.ok(s.choices[0].options[1].ref);
  assert.equal(calls.find(c => c.name === 'click').element_token, 'ref-' + (before + 1));
  assert.equal(calls.filter(c => c.include_screenshot).length, 2);
  const duplicate = await rt.execute('await web.click(' + JSON.stringify(s.choices[0].options[0].ref) + ');return web.read()');
  assert.match(duplicate.content[0].text, /already_selected/);
  assert.match(events.findLast(e => e.type === 'observed').message, /已选，跳过/);
  assert.deepEqual(JSON.parse(duplicate.content[0].text).recentClicks, s.recentClicks);
  assert.equal(calls.filter(c => c.name === 'click').length, 1);
  assert.equal(rt.browser.choiceLog.length, 1);
  assert.equal(rt.pendingVerification, false);
});

test('单选快捷操作使用最新引用，差价消失时按同组唯一项回读，不能用模糊匹配发出点击', async () => {
  let changedBeforeClick = false;
  const { rt, calls, events } = optionPage((state, radio) => {
    const selected = calls.some(c => c.name === 'click');
    radio.label = selected || changedBeforeClick ? '大容量' : '大容量 + RMB 1,250';
    radio.value = selected ? '1' : '0';
    state.observations[0].value = selected ? '新总价' : '起价';
  });
  const open = await rt.execute('return web.open()');
  const ref = JSON.parse(open.content[0].text).choices[0].options[0].ref;
  changedBeforeClick = true;
  assert.equal((await rt.execute('return web.choose(' + JSON.stringify(ref) + ')')).isError, true);
  assert.equal(calls.filter(c => c.name === 'click').length, 0);
  changedBeforeClick = false;
  const r = await rt.execute('const s=await web.read();return web.choose(s.choices[0].options[0].ref)');
  assert.equal(r.isError, false, r.content[0].text);
  const s = JSON.parse(r.content[0].text);
  assert.match(s.text, /新总价/);
  assert.equal(s.lastChoice.name, '大容量 + RMB 1,250');
  assert.equal(s.lastChoice.checked, true);
  assert.equal(s.choices[0].options[0].name, '大容量');
  assert.equal(s.actions, undefined);
  assert.doesNotMatch(r.content[0].text, /observedChoices|element_token|observationKey/);
  assert.match(events.findLast(e => e.type === 'observed').message, /回读已选中/);
  const dup = await rt.execute('return web.choose(' + JSON.stringify(s.choices[0].options[0].ref) + ')');
  assert.match(dup.content[0].text, /already_selected/);
  assert.equal(calls.filter(c => c.name === 'click').length, 1);
});

test('单选快捷操作不接收按钮、未知状态、坐标、过期引用或只读委派', async () => {
  const { rt, calls } = optionPage((_state, radio) => { delete radio.value; });
  const page = JSON.parse((await rt.execute('return web.open()')).content[0].text);
  for (const value of [page.actions[0].split(' ')[0], page.choices[0].options[0].ref, { x: 1, y: 2 }, 'p0:1']) {
    const result = await rt.execute('return web.choose(' + JSON.stringify(value) + ')');
    assert.equal(result.isError, true);
  }
  const readOnly = optionPage(() => {});
  readOnly.rt.delegation = { readOnly: true };
  const r = await readOnly.rt.execute('const s=await web.open();return web.choose(s.choices[0].options[0].ref)');
  assert.equal(r.isError, true);
  assert.equal([...calls, ...readOnly.calls].filter(c => c.name === 'click').length, 0);
});

test('同组出现重名项时不推断回读状态，筛选结果不能冒充点击证据', async () => {
  const { rt, calls, events } = optionPage((state, radio) => {
    if (!calls.some(c => c.name === 'click')) return;
    state.elements.push({ ...radio, element_index: 27, value: '1', element_token: 'another' });
  });
  const r = await rt.execute('const s=await web.open();await web.click(s.choices[0].options[0].ref);return web.read()');
  assert.equal(r.isError, false, r.content[0].text);
  const s = JSON.parse(r.content[0].text);
  assert.equal(s.lastChoice.checked, null);
  assert.equal(s.recentClicks[0].checked, null);
  assert.match(events.findLast(e => e.type === 'observed').message, /未核实选中状态/);
  await rt.execute('return web.read({query:"不存在的选项"})');
  assert.match(events.findLast(e => e.type === 'observed').message, /匹配 0 项/);
  await rt.execute('return web.read({query:"不 存在的选项"})');
  assert.match(events.findLast(e => e.type === 'observed').message, /重复查找，匹配 0 项/);
});

test('单选点击未生效时不反复投递，观察到页面实际更新后允许重新定位', async () => {
  let updated = false;
  const { rt, calls } = optionPage((state, radio) => {
    if (updated) state.observations[0].value = '已恢复供应';
    if (calls.filter(c => c.name === 'click').length > 1) radio.value = '1';
  });
  const run = async script => {
    const r = await rt.execute(script);
    assert.equal(r.isError, false, r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  const pick = page => run('await web.click(' + JSON.stringify(page.choices[0].options[0].ref) + ');return web.read()');
  const first = await pick(await run('return web.open()'));
  assert.equal(first.lastChoice.checked, false);
  assert.match(first.notice, /未选中/);
  const second = await pick(first);
  assert.equal(second.lastChoice.status, 'unchanged_choice');
  assert.equal(calls.filter(c => c.name === 'click').length, 1);
  assert.equal(second.recentClicks.length, 1);
  updated = true;
  const after = await pick(await run('return web.read()'));
  assert.equal(after.lastChoice.checked, true);
  assert.equal(calls.filter(c => c.name === 'click').length, 2);
  assert.equal(after.recentClicks.length, 2);
});

test('单选项遇到重名、分组变化、地址变化或复选框状态变化时不重定位、不误点', async () => {
  for (const reason of ['duplicate', 'sameIndex', 'section', 'url', 'checkbox']) {
    let changed = false;
    const { rt, calls, move } = optionPage((state, radio, heading) => {
      if (reason === 'checkbox') radio.role = 'AXCheckBox';
      if (!changed) return;
      if (reason === 'checkbox') radio.value = '1';
      else radio.element_index++;
      if (reason === 'section') heading.label = '不同分组';
      if (reason === 'duplicate') state.elements.push({ ...radio, element_index: 24, element_token: 'dup' });
      if (reason === 'sameIndex') state.elements.splice(-1, 0, { ...radio, element_index: 16, element_token: 'new' });
    });
    await rt.execute('const p=await web.open();store("r",p.choices[0].options[0].ref)');
    changed = true;
    if (reason === 'url') move(product + '?changed=1');
    const result = await rt.execute('return web.click(load("r"))');
    assert.equal(result.isError, true, reason);
    assert.ok(!calls.some(c => c.name === 'click'), reason);
    assert.equal(rt.browser.choiceLog.length, 0);
  }
});

test('选配后异步改址只保留新地址与新控件，不把动作状态当成选中证据', async () => {
  const next = product + 'large';
  let turns = 0;
  const { rt, calls } = optionPage((state, radio) => {
    if (!calls.some(c => c.name === 'click')) return;
    if (++turns >= 2) state.elements[3].url = state.elements[0].value = next;
    if (turns >= 3) radio.value = '1';
  });
  const result = await rt.execute('const p=await web.open();await web.click(p.choices[0].options[0].ref);return web.read()');
  assert.equal(result.isError, false, result.content[0].text);
  const p = JSON.parse(result.content[0].text);
  assert.equal(p.url, next);
  assert.equal(p.lastChoice.urlChanged, true);
  assert.equal(p.choices[0].options[0].checked, true);
  assert.equal(rt.webWindow.lease.href, next);
  assert.deepEqual(rt.browser.choiceLog, [{ name: '大容量', checked: true, urlChanged: true }]);
  assert.equal(calls.filter(c => c.name === 'click').length, 1);
});

test('选择后每次探测均限制在同一标签和原任务页，不能读取同站其他页面或同名选项', async () => {
  await Promise.all(['path', 'title', 'heading', 'origin', 'tab', 'delayed'].map(async reason => {
    let probes = 0;
    const { rt, calls, events } = optionPage((state, radio, heading) => {
      if (!calls.some(c => c.name === 'click')) return;
      if (reason === 'delayed' && ++probes < 3) return;
      const next = reason === 'path' || reason === 'delayed' ? url + 'private/invoices/18' :
        reason === 'origin' ? 'https://other.example.com/' : reason === 'title' ? product : product + 'large';
      if (reason === 'title') state.elements[3].label = '发票详情';
      if (reason === 'heading') heading.label = '个人订单';
      if (reason === 'tab') {
        state.elements[1].selected = false;
        state.elements.push({ ...state.elements[1], element_index: 32, selected: true, title: '新标签' });
      }
      state.elements[3].url = state.elements[0].value = next;
      state.observations[0].value = '别的页面私有正文';
      radio.value = '1';
    });
    const r = await rt.execute('const p=await web.open();return web.choose(p.choices[0].options[0].ref)');
    assert.ok(r.isError, reason);
    assert.ok(rt.blocked, reason);
    assert.equal(rt.webWindow.lease.href, product);
    assert.equal(rt.browser.choiceLog.length, 0);
    assert.equal(calls.filter(c => c.name === 'click').length, 1);
    assert.doesNotMatch(JSON.stringify([r, events]), /别的页面私有正文|回读已选中|private\/invoices/);
    assert.ok(!r.content.some(c => c.type === 'image'));
  }));
});

test('同一网址下主体已更换时不点击也不交付新页，缺少网页标题时仍检查正文和标签', async () => {
  await Promise.all(['before', 'after', 'untitled'].map(async phase => {
    let change = false;
    const { rt, calls } = optionPage((state, radio) => {
      const clicked = calls.some(c => c.name === 'click');
      const title = (phase === 'before' ? change : clicked) ? '另一个客户的订单' : '原客户的订单';
      if (phase === 'untitled') {
        state.elements[3].label = '';
        if (clicked) state.elements[3].url = state.elements[0].value = product + '?size=large';
      } else {
        state.elements[3].label = phase === 'before' ? title : '';
        state.elements[1].title = title;
        state.elements.splice(-2, 0, { role: 'AXHeading', label: title, element_index: 14, parent_index: 6 });
      }
      if (clicked) radio.value = '1';
    });
    await rt.execute('const p=await web.open();store("r",p.choices[0].options[0].ref)');
    change = true;
    const r = await rt.execute('return web.choose(load("r"))');
    assert.equal(calls.filter(c => c.name === 'click').length, phase === 'before' ? 0 : 1);
    if (phase === 'untitled') {
      assert.equal(r.isError, false, r.content[0].text);
      assert.equal(JSON.parse(r.content[0].text).lastChoice.checked, true);
    } else {
      assert.ok(r.isError);
      assert.ok(rt.blocked);
      assert.doesNotMatch(JSON.stringify(r), /另一个客户/);
      assert.equal(rt.browser.choiceLog.length, 0);
    }
  }));
});

test('没有网页和正文标题时，点击前后均核对选项所属的父分组', async () => {
  await Promise.all(['before', 'after'].map(async phase => {
    let opened = false;
    const { rt, calls } = optionPage((state, radio, group) => {
      const changed = phase === 'before' ? opened : calls.some(c => c.name === 'click');
      const id = changed ? 'B' : 'A';
      state.elements[3].label = '';
      state.elements[4].automation_id = 'record-' + id;
      group.role = 'AXRadioGroup';
      group.automation_id = 'size-' + id;
      radio.parent_index = group.element_index;
      radio.element_token = 'selection-' + id;
      if (changed) {
        state.observations[0].value = '其他客户订单';
        radio.value = phase === 'before' ? '0' : '1';
      }
    });
    await rt.execute('const p=await web.open();store("r",p.choices[0].options[0].ref)');
    opened = true;
    const r = await rt.execute('return web.choose(load("r"))');
    assert.ok(r.isError && rt.blocked);
    assert.deepEqual(calls.filter(c => c.name === 'click').map(c => c.element_token), phase === 'before' ? [] : ['selection-A']);
    assert.doesNotMatch(JSON.stringify(r), /其他客户订单/);
    assert.equal(rt.browser.choiceLog.length, 0);
  }));
});

test('跳过已选或未生效操作时只回读原页，不授予跳转权限', async () => {
  await Promise.all(['selected', 'unchanged'].map(async reason => {
    let armed = false, checks = 0;
    const { rt, calls } = optionPage((state, radio) => {
      if (reason === 'selected') radio.value = '1';
      if (armed && ++checks >= 2) {
        if (reason === 'selected') state.elements[3].label = '另一个订单';
        else state.elements[3].url = state.elements[0].value = product + '?other=1';
        state.observations[0].value = '其他客户订单';
      }
    });
    const before = reason === 'selected' ? 'web.open()' : 'web.choose((await web.open()).choices[0].options[0].ref)';
    await rt.execute('const p=await ' + before + ';store("r",p.choices[0].options[0].ref)');
    armed = true;
    const r = await rt.execute('return web.choose(load("r"))');
    assert.ok(r.isError && rt.blocked, reason);
    assert.doesNotMatch(JSON.stringify(r), /其他客户订单/);
    assert.equal(rt.webWindow.lease.href, product);
    assert.equal(calls.filter(c => c.name === 'click').length, reason === 'selected' ? 0 : 1);
  }));
});

test('非任务标签的标题更新不会阻止当前页面选配', async () => {
  const { rt, calls } = fixture({ prior: { ...resume, tabCount: 2 }, fast: true, edit(state, serial) {
    state.elements.push({ role: 'AXRadioButton', subrole: 'AXTabButton', element_index: 20, title: '邮箱' + serial });
    state.elements.push({ role: 'AXHeading', label: '选择容量', element_index: 21, parent_index: 6 },
      { role: 'AXRadioButton', label: '容量', value: calls.some(c => c.name === 'click') ? '1' : '0',
        element_index: 22, element_token: 'size', parent_index: 6 });
  } });
  const r = await rt.execute('const p=await web.open();return web.choose(p.choices[0].options[0].ref)');
  assert.equal(r.isError, false, r.content[0].text);
  assert.equal(JSON.parse(r.content[0].text).lastChoice.checked, true);
  assert.equal(calls.filter(c => c.name === 'click').length, 1);
  assert.doesNotMatch(JSON.stringify(r), /邮箱/);
});

test('同名单选按唯一身份分别去重，交替选择两个未生效项各投递一次', async () => {
  const { rt, calls } = optionPage((state, radio) => {
    radio.automation_id = 'A';
    state.elements.push({ ...radio, automation_id: 'B', element_index: 17, element_token: 'optionB' });
  });
  let page = JSON.parse((await rt.execute('return web.open()')).content[0].text);
  for (const [i, expected] of ['sent', 'sent', 'unchanged_choice', 'unchanged_choice'].entries()) {
    const ref = page.choices[0].options[i % 2].ref;
    const r = await rt.execute('return web.choose(' + JSON.stringify(ref) + ')');
    assert.equal(r.isError, false, r.content[0].text);
    page = JSON.parse(r.content[0].text);
    assert.equal(page.lastChoice.status, expected);
  }
  assert.equal(calls.filter(c => c.name === 'click').length, 2);
  assert.equal(calls.filter(c => c.name === 'click')[1].element_token, 'optionB');
  assert.equal(rt.browser.progress.stalls, 2);
});

test('并发读取不能取走 web.choose 的回读，选项名、标题和近期操作在截短前脱敏', async () => {
  const { rt, calls, events } = optionPage((_state, radio, heading) => {
    radio.label = '选项' + 'x'.repeat(122) + ' zcu_pair_' + 'a'.repeat(64);
    heading.label = 'zcu_pair_' + 'b'.repeat(64);
    if (calls.some(c => c.name === 'click')) radio.value = '1';
  });
  const r = await rt.execute('const p=await web.open();return Promise.all([web.choose(p.choices[0].options[0].ref),web.read()])');
  assert.equal(r.isError, false, r.content[0].text);
  const [choice, read] = JSON.parse(r.content[0].text);
  assert.equal(choice.lastChoice.checked, true);
  assert.equal(read.lastChoice, undefined);
  assert.doesNotMatch(JSON.stringify([r, rt.browser.choiceLog, events]), /zcu_pair_|a{25}|b{25}/);
  assert.equal(calls.filter(c => c.name === 'click').length, 1);
});

test('脚本连续滚动到同一边界不再投递，动态内容更新后重新放行', async () => {
  let update = false;
  const { rt, calls } = storefront(state => {
    for (let i = 0; i < 4; i++) state.elements.push({ role: 'AXStaticText', label: '段落' + i + update, parent_index: 6,
      element_index: 20 + i, frame: { x: 80, y: -740 + i * 60, w: 130, h: 28 } });
  });
  const s = await rt.execute('await web.open();for(let i=0;i<4;i++) await web.scroll(400);return web.read()');
  assert.equal(s.isError, false, s.content[0].text);
  assert.match(s.content[0].text, /跳过重复滚动/);
  assert.equal(calls.filter(c => c.name === 'scroll').length, 2);
  update = true;
  const again = await rt.execute('return web.scroll(400)');
  assert.equal(again.isError, false, again.content[0].text);
  assert.equal(calls.filter(c => c.name === 'scroll').length, 3);
  assert.equal(rt.pendingVerification, false);
});

test('后台 Chrome 只显示工具栏时只探测一次应用角色，等到原窗口正文出现才交付', async () => {
  let probes = 0;
  const { rt, calls } = storefront((state, n) => {
    if (!probes || n < 5) state.elements.length = 3;
  });
  const stop = new AbortController();
  rt.webWindow.primeChrome = async (processId, signal) => {
    assert.equal(processId, pid);
    assert.equal(signal.aborted, false);
    assert.equal(++probes, 1);
    return true;
  };
  const result = await rt.execute('return web.open()', stop.signal);
  assert.equal(result.isError, false, result.content[0].text);
  assert.equal(probes, 1);
  assert.match(result.content[0].text, /切换容量/);
  assert.doesNotMatch(result.content[0].text, /PRIVATE/);
  assert.equal(rt.webWindow.lease.href, product);
  assert.equal(calls.filter(x => x.name === 'launch_app').length, 1);
  assert.ok(calls.every(x => ['launch_app', 'list_windows', 'get_window_state'].includes(x.name)));
  assert.equal(rt.pendingVerification, false);
});

test('探测不可用时保留原窗口校验，不能仅凭地址栏或新标签交付正文', async () => {
  let probes = 0;
  const { rt, calls } = storefront((state, n) => {
    if (n < 5) state.elements.length = 3;
    else state.elements.push({ role: 'AXRadioButton', subrole: 'AXTabButton', selected: false });
  });
  rt.webWindow.primeChrome = async () => { probes++; return false; };
  const result = await rt.execute('return web.open()');
  assert.equal(probes, 1);
  assert.equal(result.isError, true);
  assert.doesNotMatch(result.content[0].text, /切换容量|PRIVATE/);
  assert.equal(rt.webWindow.lease, undefined);
  assert.equal(calls.filter(x => x.name === 'launch_app').length, 1);
  assert.ok(calls.every(x => ['launch_app', 'list_windows', 'get_window_state'].includes(x.name)));
});

test('Chrome 冷启动超过 20 秒时只等待匹配的单标签新窗口，迟到的正文仍需验证', async t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  for (const variant of ['loaded', 'timeout', 'different', 'tab', 'blank', 'existing', 'search', 'go', 'cancel']) {
    now = 0;
    const events = [], controller = new AbortController();
    const adapter = new WebWindow({ fast: true, emit: event => events.push(event) });
    Object.assign(adapter, { w: { pid, window_id: 22 }, opened: true, browser: chrome,
      ...(variant === 'go' && { openingChrome: true, lease: resume }),
      ...(variant === 'existing' ? { location: product } : { initial: product, expected: product }) });
    let reads = 0, delivered = 0;
    const call = async (name, args) => {
      assert.equal(name, 'get_window_state');
      assert.equal(args.window_id, 22);
      const data = scene(product);
      if (++reads === 1) {
        now = variant === 'timeout' ? 60001 : 50329;
        data.elements.length = 3;
        data.elements[0].value = variant === 'different' ? 'example.org/private' : 'example.org/shop/buy-computer/workstation';
        if (variant === 'search') data.elements[0].label = '站内搜索';
        if (variant === 'tab') data.elements.push({ role: 'AXTab', selected: false });
        if (variant === 'blank') data.elements.push({ ...page, url: 'about:blank' });
        if (variant === 'cancel') setTimeout(() => controller.abort(new Error('取消冷启动')), 5);
      }
      return { data };
    };
    const result = adapter.snapshot({}, call, controller.signal, (_, lease) => {
      delivered++;
      assert.equal(lease.href, product);
    });
    if (variant === 'loaded') {
      const snapshot = await result;
      assert.equal(snapshot.page.url, product);
      assert.equal(reads, 2);
      assert.equal(delivered, 1);
    } else {
      await assert.rejects(result, variant === 'cancel' ? /abort|取消冷启动/i : /网页区域|空白页/);
      assert.equal(reads, 1);
      assert.equal(delivered, 0);
    }
    assert.equal(events.some(e => /Chrome 尚未/.test(e.message)), ['loaded', 'cancel'].includes(variant));
  }
});

test('Chrome 延长等待后每帧都要核对唯一起始标签，临时命中不能接管其他页面或重置等待时限', async t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  for (const variant of ['path', 'scheme', 'query', 'missingTab', 'laterFrame', 'deadline', 'stable']) {
    now = 0;
    const events = [];
    const adapter = new WebWindow({ fast: true, emit: event => events.push(event) });
    Object.assign(adapter, { w: { pid, window_id: 22 }, opened: true, browser: chrome, initial: product, expected: product });
    let delivered = 0, reads = 0;
    const call = async name => {
      assert.equal(name, 'get_window_state');
      const data = scene(product);
      if (++reads === 1 || (variant === 'deadline' && reads === 3)) {
        now += 50329;
        data.elements.length = 3;
      } else if (variant !== 'stable' && reads === (variant === 'laterFrame' ? 3 : 2)) {
        if (variant === 'missingTab') data.elements.splice(1, 1);
        else data.elements[3].url = data.elements[0].value =
          ({ path: url + 'private/22', scheme: product.replace('https:', 'http:'), query: product + '?order=22',
             laterFrame: 'https://other.example.org/private/' })[variant] ?? product;
      }
      return { data };
    };
    const capture = (_image, lease) => {
      delivered++;
      assert.equal(lease.href, product);
    };
    const read = () => adapter.snapshot({}, call, undefined, capture);
    if (['laterFrame', 'deadline', 'stable'].includes(variant)) {
      await read();
      if (variant === 'stable') {
        await read();
        adapter.commitRead({ ...resume, href: product, bundle: chrome.bundle });
        assert.equal(adapter.chromeStart, undefined);
      } else {
        await assert.rejects(read(), /目标已改变|稳定的任务网页/);
        assert.equal(delivered, 1);
      }
    } else {
      await assert.rejects(read(), /目标已改变/);
      assert.equal(delivered, 0);
    }
    assert.equal(events.filter(e => /Chrome 尚未/.test(e.message)).length, 1);
  }
});

test('慢加载时只轮询任务窗口，首屏超过旧的十轮等待也不重开窗口或重复截图', async () => {
  const { rt, calls, events } = storefront((state, n) => {
    if (n < 7) state.elements = state.elements.slice(0, 2);
    else if (n < 13) state.elements[3].url = 'about:blank';
  });
  const r = await rt.execute('return web.open()');
  assert.equal(r.isError, false, r.content[0].text);
  assert.equal(rt.webWindow.lease.href, product);
  assert.equal(calls.filter(x => x.name === 'launch_app').length, 1);
  assert.equal(calls.filter(x => x.include_screenshot).length, 1);
  assert.ok(events.some(e => e.type === 'phase' && /加载/.test(e.message)));
  assert.equal(rt.pendingVerification, false);
});

test('同一商品配置连续改址和延迟改址可以继续，旧引用不能点击，续跑只保留最后核实的地址', async () => {
  const { rt, calls, move } = storefront();
  await rt.execute('return web.open()');
  const old = rt.webWindow.refs.keys().next().value;
  await rt.execute('return web.click(' + JSON.stringify(old) + ')');
  move(product + 'small');
  const first = await rt.execute('return web.read()');
  assert.equal(first.isError, false, first.content[0].text);
  const stale = rt.webWindow.refs.keys().next().value;
  move(product + 'large?color=black');
  const next = await rt.execute('return web.read({query:"切换容量"})');
  assert.equal(next.isError, false, next.content[0].text);
  assert.equal(rt.webWindow.lease.href, product + 'large?color=black');
  assert.equal(rt.blocked, undefined);
  assert.ok((await rt.execute('return web.click(' + JSON.stringify(stale) + ')')).isError);
  assert.equal(calls.filter(c => c.name === 'click').length, 1);
});

test('操作前恰好改址时丢弃旧点击，自动回读并提示重新定位，同一任务可以继续', async () => {
  const { rt, move, calls } = storefront();
  await rt.execute('return web.open()');
  const stale = rt.webWindow.refs.keys().next().value;
  move(product + '?variant=2');
  const r = await rt.execute('return web.click(' + JSON.stringify(stale) + ')');
  assert.equal(rt.blocked, undefined);
  assert.equal(rt.webWindow.lease.href, product + '?variant=2');
  assert.ok(r.isError);
  assert.match(r.content[0].text, /未发送/);
  assert.equal(calls.filter(c => c.name === 'click').length, 0);
  const fresh = await rt.execute('const s=await web.read();return web.click(s.actions[0].split(" ")[0])');
  assert.equal(fresh.isError, false, fresh.content[0].text);
  assert.equal(calls.filter(c => c.name === 'click').length, 1);
});

test('脚本捕获改址错误也不能在同一轮对新画面重发旧坐标', async () => {
  const { rt, move, calls } = storefront();
  await rt.execute('return web.open()');
  move(product + '?size=2');
  const r = await rt.execute('try { await web.click({x:21,y:31}) } catch {} return web.click({x:21,y:31})');
  assert.ok(r.isError);
  assert.equal(calls.filter(c => c.name === 'click').length, 0);
  assert.equal(rt.pendingVerification, false);
  assert.equal(rt.blocked, undefined);
});

test('同轮普通读取跨地址也会淘汰旧图，串行和并发排队的旧坐标都不能落到新页', async () => {
  for (const script of ['await web.read({shot:true});return web.click(21,31)',
    'return Promise.all([web.read({shot:true}),web.click(21,31)])']) {
    const { rt, move, calls } = storefront();
    await rt.execute('return web.open()');
    move(product + '?color=red');
    const r = await rt.execute(script);
    assert.equal(r.isError, true);
    assert.equal(calls.filter(c => c.name === 'click').length, 0);
    assert.equal(rt.webWindow.lease.href, product + '?color=red');
    assert.equal(rt.blocked, undefined);
  }
  const { rt } = storefront((state, n) => {
    if (n >= 3) state.elements[3].url = product + '?color=red';
  });
  const r = await rt.execute('await web.open();return web.read()');
  assert.equal(r.isError, false, r.content[0].text);
  assert.match(r.content[0].text, /color=red/);
  assert.equal(r.content.length, 1);
});

test('按钮已回读后不继承任意跳转权限，目录前缀和标题相同也需要可核对的页面内容', async () => {
  for (const dest of ['https://other.example/private', product + 'account/payment/edit', product + 'unrelated']) {
    let changed = false;
    const { rt, move, calls } = storefront(state => {
      if (changed) {
        state.observations[0].value = 'PRIVATE DATA';
        if (dest.endsWith('unrelated')) state.elements[5].label = '其他控件';
      }
    });
    await rt.execute('return web.open()');
    const ref = rt.webWindow.refs.keys().next().value;
    await rt.execute('return web.click(' + JSON.stringify(ref) + ')');
    assert.equal(rt.pendingVerification, false);
    changed = true;
    move(dest);
    const r = await rt.execute('return web.read({shot:true})');
    assert.ok(r.isError && rt.blocked);
    assert.equal(rt.webWindow.lease.href, product);
    assert.equal(calls.filter(c => c.name === 'click').length, 1);
    assert.doesNotMatch(JSON.stringify(r), /PRIVATE DATA|FULL-WINDOW/);
  }
});

test('同一窗口内切到其他页面、标签或不同来源，不能凭相同标题接管', async () => {
  for (const dest of [url + 'private', url + 'shop/buy-computer/other', 'https://elsewhere.test/shop/buy-computer/workstation/',
    'http://www.example.org/shop/buy-computer/workstation/', 'switch', 'title', 'expired']) {
    let changed = false;
    const { rt, move, calls } = storefront(state => {
      if (changed && dest === 'switch') state.elements.push({ role: 'AXTab', selected: false, title: 'other' });
      if (changed && dest === 'title') state.elements[3].label = '个人页面';
    });
    await rt.execute('return web.open()');
    changed = true;
    if (dest === 'expired') rt.webWindow.route.until = Date.now() - 1;
    move(dest.startsWith('http') ? dest : product + '?variant=new');
    const response = await rt.execute('return web.read({shot:true})');
    assert.ok(response.isError && rt.blocked, dest);
    assert.equal(response.content.length, 1);
    assert.equal(rt.webWindow.lease.href, product);
    assert.ok(!calls.some(x => x.name === 'click'));
  }
});

test('没有相关操作时拒绝同目录的其他记录，同名导航链接不能覆盖不同正文标题', async () => {
  for (const kind of ['sibling', 'heading', 'sharedMenu']) {
    let changed = false;
    const { rt, move } = storefront(state => {
      state.elements[3].label = state.elements[1].title = '订单详情';
      state.elements.push({ role: 'AXLink', parent_index: 6, label: '返回首页', url, element_token: 'shared' });
      if (kind === 'heading') state.elements.push({ role: 'AXHeading', parent_index: 6, label: changed ? '订单 200' : '订单 100' });
      if (kind === 'sharedMenu') state.elements[5].label = changed ? '切换收件人' : '更改电话';
      if (changed) state.observations[0].value = 'PRIVATE ORDER';
    });
    move(product + '100');
    await rt.execute('return web.open()');
    assert.equal(rt.webWindow.lease.href, product + '100');
    changed = true;
    move(product + (kind === 'sibling' ? '200' : '100?id=200'));
    const r = await rt.execute('return web.read({shot:true})');
    assert.ok(r.isError && rt.blocked);
    assert.doesNotMatch(JSON.stringify(r), /PRIVATE ORDER/);
    assert.equal(rt.webWindow.lease.href, product + '100');
  }
});

test('点链接后已回读原页，只接入精确目的地，不能通过同模板页面改址规则接管其他记录', async () => {
  const link = product + 'promo';
  for (const href of ['http://www.example.org:8080/account/private', product + '200', link]) {
    const original = product + '100';
    const { rt, move, calls } = storefront(state => {
      Object.assign(state.elements[5], { role: 'AXLink', url: link });
      state.elements.push({ role: 'AXButton', parent_index: 6, label: '显示商品', element_token: 'same' },
        { role: 'AXHeading', parent_index: 6, label: '订单详情' });
      if (state.elements[3].url !== original) state.observations[0].value = '目标正文';
    });
    move(original);
    await rt.execute('return web.open()');
    const ref = rt.webWindow.refs.keys().next().value;
    await rt.execute('return web.click(' + JSON.stringify(ref) + ')');
    assert.equal(rt.pendingVerification, false);
    assert.equal(rt.webWindow.route, undefined);
    move(href);
    const r = await rt.execute('return web.read()');
    if (href === link) {
      assert.equal(r.isError, false, r.content[0].text);
      assert.match(r.content[0].text, /目标正文/);
      assert.equal(rt.webWindow.lease.href, href);
    } else {
      assert.ok(r.isError && rt.blocked);
      assert.doesNotMatch(JSON.stringify(r), /目标正文/);
      assert.equal(rt.webWindow.lease.href, original);
    }
    assert.equal(calls.filter(c => c.name === 'click').length, 1);
  }
});

test('网页改址后旧分页和范围均不能套到新内容，空白过渡后连续核实新地址', async () => {
  for (const query of ['{scope_ref:ref}', '{continuation:"500"}']) {
    let loading;
    const { rt, move } = storefront(state => {
      if (loading > 0) { state.elements[3].url = 'about:blank'; loading--; }
    });
    await rt.execute('return web.open()');
    const stale = rt.webWindow.refs.keys().next().value;
    move(product + '?variant=new');
    loading = 3;
    const r = await rt.execute('const ref=' + JSON.stringify(stale) + ';return web.read(' + query + ')');
    assert.equal(r.isError, false, r.content[0].text);
    assert.match(r.content[0].text, /原范围或分页已失效/);
    assert.match(r.content[0].text, /公开起售价/);
    assert.equal(rt.webWindow.lease.href, product + '?variant=new');
    assert.equal(rt.webWindow.refs.has(stale), false);
  }
});

test('浏览器错误页有可回传的原因，未把窗口截图当成功证据，也不重新提交网址', async () => {
  const checkpoints = [];
  const { rt, calls } = storefront(state => {
    state.elements[3].url = 'chrome-error://chromewebdata/';
    state.elements.push({ ...page, element_index: 19, parent_index: 5, depth: 5, url: product, title: 'PRIVATE' },
      { role: 'AXStaticText', parent_index: 19, value: 'PRIVATE' });
  });
  rt.checkpoint = event => checkpoints.push(event);
  const r = await rt.execute('return web.open()');
  assert.equal(r.isError, true);
  assert.equal(rt.observed, false);
  assert.equal(rt.pendingVerification, true);
  assert.equal(checkpoints.at(-1).webIssue, 'browser_error_page');
  assert.equal(r.content.length, 1);
  assert.match(r.content[0].text, /浏览器显示加载错误页/);
  assert.doesNotMatch(r.content[0].text, /PRIVATE/);
  await assert.rejects(rt.execute('return web.open()'), /网络或证书/);
  assert.equal(calls.filter(c => c.name === 'launch_app').length, 1);
  assert.equal(calls.filter(c => c.include_screenshot).length, 0);
});

test('首屏一直在跳转时不把最后一次探测当作稳定落地页', async () => {
  const { rt } = storefront((state, n) => { state.elements[3].url = product + '?next=' + n; });
  const r = await rt.execute('return web.open()');
  assert.ok(r.isError && rt.blocked);
  assert.equal(rt.observed, false);
  assert.equal(rt.webWindow.lease, undefined);
  assert.equal(rt.pendingVerification, true);
  assert.equal(r.content.length, 1);
});

test('无正文、控件或截图时继续等待且不能核验成功，筛选无命中仍可正常返回', async () => {
  const { rt, calls } = storefront(state => { state.elements.length = 4; state.observations = []; });
  rt.webWindow.canSee = false;
  const r = await rt.execute('return web.open()');
  assert.ok(r.isError && rt.blocked);
  assert.equal(rt.observed, false);
  assert.equal(rt.pendingVerification, true);
  assert.equal(calls.filter(c => c.name === 'launch_app').length, 1);
  const ready = storefront().rt;
  ready.webWindow.canSee = false;
  const match = await ready.execute('await web.open();return web.read({query:"无命中的关键词"})');
  assert.equal(match.isError, false, match.content[0].text);
  assert.equal(JSON.parse(match.content[0].text).text, '');
});

test('网页加载期间能立即取消，后续不再查询或写入', async () => {
  const controller = new AbortController();
  const { rt, calls } = storefront((state, n) => {
    state.elements[3].url = 'about:blank';
    if (n === 2) setTimeout(() => controller.abort(new Error('测试取消')), 15);
  });
  await assert.rejects(rt.execute('return web.open()', controller.signal), /测试取消/);
  assert.equal(calls.filter(c => c.name === 'get_window_state').length, 2);
  assert.equal(calls.filter(c => c.name === 'launch_app').length, 1);
});
