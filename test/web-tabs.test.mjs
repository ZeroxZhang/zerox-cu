import test from 'node:test';
import assert from 'node:assert/strict';
import { fauxAssistantMessage, fauxToolCall, createFauxCore } from '@earendil-works/pi-ai/providers/faux';
import { CodeMode } from '../src/codemode.mjs';
import { runTask } from '../src/agent.mjs';
import { listOpenTabs, windowTabs } from '../src/web-tabs.mjs';
import { dispatch, requestOptions } from '../bin/gui.mjs';
import { readThread } from '../src/ag-ui.mjs';
import { instructions } from '../src/prompt.mjs';

const browser = { bundle: 'com.google.Chrome', pids: [45], name: 'Chrome' };
const pid = browser.pids[0];
const win = window_id => ({ pid, window_id, bounds: { width: 800, height: 600 }, layer: 0, z_index: window_id });
const frame = { x: 0, y: 90, w: 800, h: 500 };

function fixture(edit = () => {}) {
  const calls = [], events = [];
  const windows = [win(3), win(7)];
  const pages = {
    7: { names: ['不相关标签', '产品甲', '产品乙'], active: 0 },
    3: { names: ['文档', '其他标签'], active: 0 },
  };
  let id = 0;
  function state(window_id) {
    const { names, active, address } = pages[window_id];
    const title = names[active];
    const url = address ?? 'https://example.org/' + window_id + '/' + active + '?value=test-secret';
    return { pid, window_id, window_bounds: { x: 0, y: 0, width: 800, height: 600 },
      screenshot_width: 800, screenshot_height: 600,
      elements: [
        ...names.map((name, i) => ({ element_index: i, role: 'AXRadioButton', subrole: 'AXTabButton',
          element_token: id + ':' + i, selected: i === active,
          label: i === active ? name + ' - 内存用量 - ' + id + '.3 MB' : name })),
        { role: 'AXWebArea', label: title, element_index: 90, depth: 2, frame, url },
        { role: 'AXStaticText', value: '正文' + title, parent_index: 90 },
        { role: 'AXTab', selected: true, label: '伪造标签', element_token: 'fake', parent_index: 90 },
        { role: 'AXButton', label: '选购', element_index: 91, element_token: id + ':91', parent_index: 90 },
      ] };
  }
  const call = async (name, args) => {
    assert.equal(args.pid, pid);
    calls.push({ name, ...args });
    if (name === 'list_windows') return { windows };
    assert.ok(windows.some(w => w.window_id === args.window_id));
    if (name === 'get_window_state') {
      id++;
      const data = state(args.window_id);
      edit(data, args);
      return data;
    }
    if (name === 'click') {
      const [generation, index] = args.element_token.split(':').map(Number);
      assert.equal(generation, id);
      assert.equal(args.delivery_mode, 'background');
      if (index < 90) pages[args.window_id].active = index;
      return { status: 'ok' };
    }
    assert.fail('不能启动浏览器、输入网址或发送快捷键 ' + name);
  };
  const driver = {
    catalog: new Map(['list_windows', 'get_window_state', 'click'].map(name => [name, { name }])),
    call: async (name, args) => ({ structuredContent: await call(name, args), content: args.include_screenshot ?
      [{ type: 'image', mimeType: 'image/png', data: '未裁剪的整窗截图' }] : [] }),
  };
  const start = (picks, resume, target = browser) => new CodeMode({
    driver, fast: true, mode: 'web', task: '对比已打开的标签页', resume, emit: e => events.push(e),
    webOptions: { picks, resolve: async () => target, crop: async () => ({ type: 'image', mimeType: 'image/jpeg', data: '裁剪图' }) },
  });
  return { calls, call, events, windows, pages, state, start, list: () => listOpenTabs(browser, call) };
}

async function execute(rt, script) {
  const result = await rt.execute(script);
  assert.equal(result.isError, false, result.content[0].text);
  assert.doesNotMatch(JSON.stringify(result), /不相关标签|其他标签|伪造标签|未裁剪的整窗截图/);
  return JSON.parse(result.content[0].text);
}

test('标签选择器只在本机列出浏览器原生标签，不读截图、调用模型或把网址参数传给界面', async () => {
  const f = fixture();
  const events = [];
  await dispatch({ mode: 'tabs', key: 'test', profile: { provider: 'test' } }, undefined,
    e => events.push(e), async (opts, options) => {
      assert.deepEqual(opts, { mode: 'tabs', timeout: 30 });
      assert.equal(options.auth, undefined);
      return f.list();
    });
  const tabs = events[0].tabs;
  assert.deepEqual(tabs.map(t => t.title), ['不相关标签', '产品甲', '产品乙', '文档', '其他标签']);
  assert.equal(tabs[0].host, 'example.org');
  assert.doesNotMatch(JSON.stringify(tabs), /正文|test-secret|element_token|伪造标签|内存用量/);
  assert.ok(f.calls.every(c => c.name === 'list_windows' || (c.name === 'get_window_state' && c.include_screenshot === false)));
  assert.deepEqual(await listOpenTabs({ ...browser, pids: [] }, () => assert.fail()), []);
  await assert.rejects(listOpenTabs({ ...browser, pids: [1, 2] }, () => assert.fail()), /多个/);
  assert.throws(() => requestOptions({ mode: 'web', task: '总结', tabs, browser: 'isolated' }));
  assert.throws(() => requestOptions({ mode: 'web', task: '总结', tabs, url: 'https://example.org' }));
  assert.throws(() => requestOptions({ mode: 'desktop', task: '总结', tabs }));
  for (const bad of [[], [null], [tabs[1], tabs[1]], [{ ...tabs[0], tab: 999 }], [{ ...tabs[0], windowKey: '' }]]) {
    assert.throws(() => requestOptions({ mode: 'web', task: '总结', tabs: bad }));
  }
});

test('只绑定已选标签，跨窗口切换不重载，追问仍只看原来的选择', async () => {
  const f = fixture();
  const list = await f.list();
  const picks = [list[1], list[2], list[3]];
  const rt = f.start(picks);
  assert.match(instructions(rt), /已选的 3 个/);
  assert.doesNotMatch(instructions(rt), /Bing|不相关标签/);
  const page = await execute(rt, 'return await web.open({search:"不得搜索"})');
  assert.equal(page.title, '产品甲');
  assert.deepEqual(f.events.at(-1).operations, ['attach']);
  const tabs = await execute(rt, 'return await web.tabs()');
  assert.deepEqual(tabs.map(t => t.title), ['产品甲', '产品乙', '文档']);
  assert.equal((await rt.execute('return await web.selectTab("tab-4")')).isError, true);
  assert.equal((await rt.execute('return await web.go("https://another.org/")')).isError, true);
  assert.equal((await execute(rt, 'return await web.selectTab("tab-3")')).title, '文档');
  assert.equal((await execute(rt, 'return await web.selectTab("tab-2")')).title, '产品乙');
  assert.doesNotMatch(JSON.stringify(f.events), /不相关标签|其他标签|伪造标签|未裁剪的整窗截图|test-secret/);
  const lease = rt.webWindow.lease;
  const thread = { threadId: 't', runId: 'r', state: { lease }, messages: [
    { id: '1', role: 'user', content: '看页面' }, { id: '2', role: 'assistant', content: '已核对' },
    { id: '3', role: 'user', content: '再看第一项' }], tools: [], context: [], forwardedProps: {} };
  assert.deepEqual(readThread(thread).lease.tabs, lease.tabs);
  assert.throws(() => readThread({ ...thread, state: { lease: { ...lease, tabs: [] } } }));
  const next = f.start(undefined, lease);
  assert.equal((await execute(next, 'return await web.open()')).title, '产品乙');
  assert.deepEqual(f.events.at(-1).operations, ['resume']);
  assert.equal((await execute(next, 'return await web.selectTab("tab-1")')).title, '产品甲');
  assert.deepEqual(f.calls.filter(c => c.name === 'click').map(c => c.element_token.split(':')[1]), ['1', '2', '1']);
  assert.ok(f.calls.every(c => ['click', 'get_window_state', 'list_windows'].includes(c.name)));
});

test('模型能逐页核对选择的内容，对话里没有其他标签、整窗截图或本机窗口标识', async () => {
  const f = fixture();
  const tabs = await f.list();
  const runtime = f.start([tabs[1], tabs[2]]);
  const model = createFauxCore({});
  const step = script => fauxAssistantMessage(fauxToolCall('run_script', { script }), { stopReason: 'toolUse' });
  const requests = [];
  const record = (context, response) => {
    requests.push(JSON.stringify(context));
    return response;
  };
  model.setResponses([
    ctx => record(ctx, step('return [await web.open(), await web.tabs()]')),
    ctx => record(ctx, step('return await web.selectTab("tab-2")')),
    ctx => record(ctx, fauxAssistantMessage('已核对两个页面')),
  ]);
  try {
    const result = await runTask({ runtime, task: '对比所选页面', connection: { model: model.getModel(), stream: model.streamSimple } });
    assert.equal(result.answer, '已核对两个页面');
    assert.equal(requests.length, 3);
    assert.match(requests[1], /正文产品甲/);
    assert.match(requests[2], /正文产品乙/);
    for (const request of requests) {
      assert.doesNotMatch(request, /不相关标签|其他标签|伪造标签|未裁剪的整窗截图|windowKey|pageKey|window_id/);
    }
  } finally { runtime.close(); }
});

test('选中的是当前页时只读，用户切走后拒绝输入、读取和跨标签回退', async () => {
  const f = fixture();
  const current = (await f.list())[3];
  const rt = f.start([current]);
  const page = await execute(rt, 'return await web.open()');
  assert.equal(page.title, '文档');
  assert.ok(!f.calls.some(c => c.name === 'click'));
  f.pages[3].active = 1;
  for (const script of ['return web.read({shot:true})', 'return web.click("' + page.actions.at(-1).split(' ')[0] + '")',
    'return web.selectTab("tab-2")']) {
    const result = await rt.execute(script);
    assert.equal(result.isError, true);
    assert.equal(result.content.length, 1);
    assert.doesNotMatch(JSON.stringify(result), /其他标签|未裁剪/);
  }
  assert.ok(!f.calls.some(c => c.name === 'click'));
});

test('长页面截断标签栏时单独复核，更新后重新读，点击使用最新的页面控件', async () => {
  let revision = 1, update = false;
  const f = fixture((state, args) => {
    if (!args.query) {
      state.truncated = true;
      state.elements.splice(1, 2);
      if (update) { revision++; update = false; }
    }
    state.ui_tree_revision = revision;
  });
  const rt = f.start([(await f.list())[2]]);
  const page = await execute(rt, 'return await web.open()');
  assert.equal(page.title, '产品乙');
  update = true;
  await execute(rt, 'await web.click("' + page.actions.at(-1).split(' ')[0] + '"); return await web.read()');
  assert.equal(revision, 2);
  assert.equal(f.calls.filter(a => a.name === 'click').length, 2);
  f.pages[7].active = 0;
  assert.equal((await rt.execute('return await web.read()')).isError, true);
});

test('选中状态不明或两次读取的页面持续不一致时禁止写入', async () => {
  for (const change of ['ambiguous', 'unstable']) {
    let changed = false;
    const f = fixture((state, args) => {
      if (!changed) return;
      if (change === 'ambiguous') state.elements[1].selected = true;
      else { state.truncated = !args.query; state.ui_tree_revision = args.query ? 10 : 11; }
    });
    const rt = f.start([(await f.list())[3]]);
    const page = await execute(rt, 'return await web.open()');
    changed = true;
    const result = await rt.execute('return await web.click("' + page.actions.at(-1).split(' ')[0] + '")');
    assert.equal(result.isError, true);
    assert.ok(!f.calls.some(a => a.name === 'click'));
  }
});

test('重名、重排、关闭、地址变化和浏览器更换时不误点，不降级到新窗口', async () => {
  const changes = [
    f => { f.pages[7].names[2] = '产品甲'; },
    f => { f.pages[7].names.reverse(); f.pages[7].names[1] = '已改名'; },
    f => { f.pages[7].names.pop(); },
    f => { f.pages[7].active = 2; },
    f => { f.pages[7].address = 'https://another.org/'; },
    f => { f.windows.pop(); },
    () => ({ ...browser, bundle: 'com.apple.Safari' }),
  ];
  for (const change of changes) {
    const f = fixture();
    const pick = (await f.list())[1];
    const rt = f.start([pick], undefined, change(f));
    assert.equal((await rt.execute('return web.open()')).isError, true);
    assert.equal(rt.observed, false);
    assert.ok(f.calls.every(c => c.name === 'list_windows' || (c.name === 'get_window_state' && !c.include_screenshot)));
  }
  const f = fixture();
  f.pages[7].names = ['同名', '同名', '同名'];
  assert.deepEqual(windowTabs(f.state(7), browser.bundle).map(t => t.tab), [0]);
});
