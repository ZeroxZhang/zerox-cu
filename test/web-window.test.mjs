import test from 'node:test';
import assert from 'node:assert/strict';
import { CodeMode } from '../src/codemode.mjs';
import { WebWindow, describePage } from '../src/window-web.mjs';
import { browserLaunch, pageRect } from '../src/system.mjs';
import { backgroundBundle, backgroundTitle } from '../src/background-web.mjs';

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

function fixture({ running = true, prior, resolve, crop, edit, extra = [], fast = false, isolated = false, launch } = {}) {
  const calls = [], events = [];
  let created = !!prior, address = created ? url : '', href = created ? url : 'about:blank', serial = 0;
  const driver = {
    catalog: new Map(['launch_app', 'list_windows', 'get_window_state', 'set_value', 'hotkey', 'press_key', 'click', 'move_cursor', 'run_steps']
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
        case 'press_key': href = address; break;
        case 'get_window_state':
          assert.equal(args.window_id, 22, '不能读取已有的个人窗口');
          data = scene(href, address, 's' + String(++serial).padStart(8, '0'));
          edit?.(data, serial);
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
  const rt = new CodeMode({ driver, url, fast, webOptions: options, resume: prior, emit: e => events.push(e) });
  return { rt, driver, options, calls, events };
}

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
  assert.equal(calls.at(-1).name, 'click');
  assert.equal(calls.at(-1).window_id, 22);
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
  assert.ok(!calls.some(c => c.name === 'click'));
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
  mode = 'change';
  assert.equal((await rt.execute('return web.click(load("ref"))')).isError, true);
  mode = '';
  assert.equal((await rt.execute('return web.hover(load("ref"))')).isError, false);
  const cursor = calls.find(c => c.name === 'move_cursor');
  assert.deepEqual(cursor.target, { kind: 'window', pid, window_id: 22 });
  assert.deepEqual([cursor.x,cursor.y], [230,110]);
  assert.ok(!calls.some(c => c.name === 'click'));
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
  Object.assign(adapter, { w: { pid, window_id: 22 }, opened: true, location: url, browser, following: Date.now() + 10000 });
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
