import test from 'node:test';
import assert from 'node:assert/strict';
import { CodeMode } from '../src/codemode.mjs';
import { WebWindow, describePage } from '../src/window-web.mjs';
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
  assert.equal((await rt.execute('return web.hover(load("ref"))')).isError, false);
  const cursor = calls.find(c => c.name === 'move_cursor');
  assert.deepEqual(cursor.target, { kind: 'window', pid, window_id: 22 });
  assert.deepEqual([cursor.x,cursor.y], [230,110]);
  assert.ok(!calls.some(c => c.name.endsWith('click')));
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
