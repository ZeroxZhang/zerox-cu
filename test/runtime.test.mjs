import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { CodeMode, unwrap } from '../src/codemode.mjs';
import { Recipes, deriveRecipe } from '../src/recipes.mjs';
import { ActionQueue, retryRead } from '../src/queue.mjs';
import { Browser, pageSummary, toCSS, waitWindow } from '../src/browser.mjs';
import { parse } from '../bin/zerox-cu.mjs';
import { credentials, clean } from '../src/model.mjs';

const windowRef = { pid: 123, window_id: 400 };
const ok = structuredContent => ({ structuredContent, content: [] });
const tree = { tree_markdown: '[1] AXButton', snapshot_id: 's00000001' };
const fake = (call = async () => ok(tree)) => ({
  catalog: new Map(['get_window_state', 'list_windows', 'launch_app', 'click', 'right_click', 'run_steps', 'type_text', 'hotkey', 'press_key']
    .map(name => [name, { name, inputSchema: { properties: { session: { type: 'string' } } } }])), call,
});
const temp = async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zerox-cu-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};

test('CLI 解析两种任务、Markdown 地址，拒绝危险 URL 及不合法上限', () => {
  const web = parse(['web', '[https://www.apple.com.cn](https://www.apple.com.cn)', '查看起售价']);
  assert.equal(web.url, 'https://www.apple.com.cn/');
  assert.equal(parse(['desktop', '计算', '1 + 2', '--max-turns', '28']).task, '计算 1 + 2');
  assert.throws(() => parse(['desktop', 'a', '--max-turns', '0']));
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'https://a:b@example.com/']) {
    assert.throws(() => parse(['web', url, '读网页']));
  }
});

test('凭据按环境变量、Harness、Pi 选择，忽略第三方凭据和命令', async t => {
  const h = await temp(t);
  assert.throws(() => credentials({}, h), /DEEPSEEK_API_KEY/);
  await mkdir(join(h, '.pi/agent'), { recursive: true });
  const pi = join(h, '.pi/agent/auth.json');
  await writeFile(pi, JSON.stringify({ deepseek: { type: 'api_key', key: '!never-run' }, 'opencode-go': { type: 'api_key', key: 'not-allowed' } }));
  assert.throws(() => credentials({}, h));
  await writeFile(pi, JSON.stringify({ deepseek: { type: 'api_key', key: 'sk-unit-fake-pi' } }));
  assert.equal(credentials({}, h).source, 'Pi');
  await mkdir(join(h, '.dsh'));
  await writeFile(join(h, '.dsh/.credentials.yaml'), 'refs:\n  DEEPSEEK_API_KEY: sk-unit-fake-dsh\n');
  assert.equal(credentials({}, h).source, 'DeepSeek Harness');
  assert.equal(credentials({ DEEPSEEK_API_KEY: 'sk-fake-env' }, h).key, 'sk-fake-env');
  assert.doesNotMatch(clean('sk-unit-fake-secret Bearer dummy_token'), /fake|dummy/);
});

test('QuickJS 不提供主机 API。只有 run_script 能调用 Cua，失败脚本不污染 store', async () => {
  const runtime = new CodeMode({ driver: fake() });
  assert.equal(runtime.tool.name, 'run_script');
  const result = await runtime.execute('store("sum",9);return [typeof process,typeof require,typeof fetch,typeof Bun,typeof Deno,typeof WebAssembly]');
  assert.deepEqual(JSON.parse(result.content[0].text), Array(6).fill('undefined'));
  const bad = await runtime.execute('store("sum",11);await cua("run_script",{script:"return 1"})');
  assert.equal(bad.isError, true);
  assert.equal((await runtime.execute('return load("sum")')).content[0].text, '9');
  assert.equal(runtime.stats.calls, 0);
});

test('截图作为真实图片块附上，保留同窗口最后一张，不接受脚本伪造的图像', async () => {
  const data = [];
  const rt = new CodeMode({ driver: fake(async (_, args) => {
    data.push(args);
    return { structuredContent: tree, content: [{ type: 'image', mimeType: 'image/png', data: String(data.length) }] };
  }) });
  const r = await rt.execute('const w={pid:1,window_id:2};await cua("get_window_state",w);image("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");return await tools.get_window_state(w)');
  assert.equal(r.isError, false);
  assert.equal(r.content.length, 2);
  assert.equal(r.content[1].data, '2');
  assert.equal(data[0].session, rt.session);
  assert.match(r.content[0].text, /AXButton/);
  assert.equal(rt.observed, true);
});

test('无录屏时仍读取原生 AX 树，并拒绝无图的坐标点击', async () => {
  const requests = [];
  const rt = new CodeMode({ canSee: false, driver: fake(async (name, args) => { requests.push({ name, args }); return ok(tree); }) });
  const r = await rt.execute('return cua("get_window_state",{pid:4,window_id:12})');
  assert.match(r.content[0].text, /AXButton/);
  assert.equal(requests[0].args.include_screenshot, false);
  assert.equal((await rt.execute('return cua("click",{pid:4,window_id:12,x:4,y:10})')).isError, true);
  assert.equal((await rt.execute('return cua("list_windows",{})')).isError, true);
  assert.equal(requests.length, 1);
});

test('独立读并行、同一窗口不并发、写入前后按顺序隔离', async () => {
  const events = [];
  const q = new ActionQueue(2);
  let n = 0, peak = 0;
  const action = (kind, window_id, tag) => q.run(kind, { pid: 1, window_id }, undefined, async () => {
    events.push('start ' + tag);
    peak = Math.max(peak, ++n);
    await delay(10);
    --n;
    events.push('end ' + tag);
  });
  await Promise.all([
    action('get_window_state', 2, 'w1'), action('get_window_state', 2, 'w1-again'),
    action('get_window_state', 3, 'w2'), action('click', 2, 'write'), action('get_window_state', 4, 'after'),
  ]);
  assert.equal(peak, 2);
  assert.ok(events.indexOf('start w1-again') > events.indexOf('end w1'));
  assert.ok(events.indexOf('start write') > events.indexOf('end w1-again'));
  assert.ok(events.indexOf('start write') > events.indexOf('end w2'));
  assert.ok(events.indexOf('start after') > events.indexOf('end write'));
});

test('脚本 Promise.all 发出并行查询，已取消的排队写入不会执行', async () => {
  let live = 0, peak = 0;
  const runtime = new CodeMode({ driver: fake(async (_, args) => {
    peak = Math.max(peak, ++live);
    await delay(30);
    live--;
    return ok({ ...tree, pid: args.pid });
  }) });
  const r = await runtime.execute('return Promise.all([1,2,3].map(pid=>cua("get_window_state",{pid,window_id:pid})))');
  assert.equal(r.isError, false);
  assert.equal(peak, 3);
  const q = new ActionQueue();
  const ctrl = new AbortController();
  const first = q.run('click', {}, undefined, () => delay(20));
  const second = q.run('type_text', {}, ctrl.signal, () => assert.fail('取消后不应发送输入'));
  ctrl.abort();
  await Promise.all([first, assert.rejects(second, /abort/i)]);
});

test('读取可退避重试，写入即使超时也不重复，普通拒绝不重试', async () => {
  let attempts = 0;
  const value = await retryRead('get_window_state', async () => {
    if (++attempts < 3) throw new Error('ETIMEDOUT');
    return 'OK';
  }, undefined, undefined, 1);
  assert.equal(value, 'OK');
  for (const [method, msg] of [['click', 'timeout'], ['type_text', 'connection closed'], ['get_window_state', 'stale_revision']]) {
    let count = 0;
    await assert.rejects(retryRead(method, () => { count++; throw new Error(msg); }, undefined, undefined, 1));
    assert.equal(count, 1);
  }
  assert.throws(() => unwrap(ok({ status: 'refused', refusal: { code: 'wrong_window' } })), /wrong_window/);
});

test('窗口筛选排除错误进程、零尺寸和共享状态指示器', async () => {
  const good = { ...windowRef, layer: 0, bounds: { width: 600, height: 280 } };
  const list = [ { ...good, pid: 321 }, { ...good, window_id: 401, bounds: { width: 0, height: 0 } },
    { ...good, window_id: 402, kind: 'window_sharing_indicator' }, good ];
  assert.deepEqual(await waitWindow(windowRef.pid, async () => ({ windows: list })), windowRef);
});

test('网页截图像素换算到 CSS 视口，快照过期不再允许按旧图点击', async () => {
  const meta = { width: 1440, height: 900, pixel_to_css_scale_x: 0.75, pixel_to_css_scale_y: 0.8 };
  assert.deepEqual(toCSS(meta, { x: 120, y: 100 }), { x: 90, y: 80 });
  assert.throws(() => toCSS(meta, { x: 1440, y: 0 }));
  const browser = new Browser('https://example.com/');
  browser.started = true; browser.shot = meta;
  browser.target = { target_id: 'A', tab_id: 'B' };
  await browser.invoke('click', { x: 120, y: 100 }, async (name, args) => {
    assert.equal(name, 'browser_click'); assert.equal(args.tab_id, 'B'); assert.equal(args.y, 80);
    return { status: 'ok' };
  });
  await assert.rejects(browser.invoke('click', { x: 120, y: 100 }, () => assert.fail()), /截图/);
  const s = pageSummary({ page: { title: '例' }, refs: [{ role: 'link', ref: 'p1:3', name: '入口' }],
    content_refs: [{ role: 'statictext', name: '价格' }], snapshot: { continuation: 'more' } });
  assert.equal(s.actions[0], 'p1:3 link 入口');
  assert.equal(s.text, '价格'); assert.equal(s.continuation, 'more');
});

test('自动提炼、跨进程载入和参数化重用，不存真实输入，也不接受其他模式的模板', async t => {
  const path = await temp(t);
  const r = new Recipes(path);
  const runtime = new CodeMode({ driver: fake(), recipes: r });
  const outcome = await runtime.execute('const w={pid:42,window_id:55}; await cua("type_text",{...w,text:"private42"});return cua("get_window_state",w)');
  assert.equal(outcome.isError, false);
  await runtime.learn();
  const files = await readdir(path);
  assert.equal(files.length, 1);
  assert.doesNotMatch(await readFile(join(path, files[0]), 'utf8'), /private|42|55/);
  const reload = await new Recipes(path).load();
  const id = reload.list('desktop')[0].id;
  assert.equal(id, 'desktop_type_text_read');
  const calls = [];
  await reload.use('desktop', id, { target: windowRef, inputs: [{ text: '替换' }] }, (n, a) => calls.push([n, a]));
  assert.deepEqual(calls, [['type_text', { ...windowRef, text: '替换' }], ['get_window_state', windowRef]]);
  await assert.rejects(reload.use('web', id, {}));
  assert.equal(deriveRecipe('desktop', ['click', 'break', 'get_window_state']), undefined);
  assert.deepEqual(deriveRecipe('web', ['click', 'click', 'read']).steps, ['click']);
});

test('工具库首次启动即含网页悬停与右键，桌面模板回读同一窗口，内置操作不重复落盘', async t => {
  const path = await temp(t);
  const library = await new Recipes(path).load();
  assert.deepEqual(library.list().map(r => [r.id, r.mode, r.builtIn]), [
    ['web_hover_read', 'web', true],
    ['web_rightClick_read', 'web', true], ['desktop_right_click_read', 'desktop', true],
  ]);
  const calls = [];
  const rt = new CodeMode({ driver: fake(async (name, arg) => { calls.push({ name, ...arg }); return ok(tree); }),
    recipes: library, canSee: false });
  const r = await rt.execute('return tools.desktop_right_click_read({target:{pid:123,window_id:400},inputs:[{element_token:"t:4"}]})');
  assert.equal(r.isError, false, r.content[0].text);
  assert.deepEqual(calls.map(x => [x.name, x.pid, x.window_id]), [['right_click',123,400], ['get_window_state',123,400]]);
  assert.equal(calls[0].delivery_mode, 'background');
  assert.equal(calls[1].include_screenshot, false);
  assert.equal(rt.pendingVerification, false);
  await rt.learn();
  await library.learn('web', ['rightClick', 'read']);
  await library.learn('web', ['hover', 'read']);
  assert.deepEqual(await readdir(path), []);
  await assert.rejects(library.use('web', 'web_rightClick_read', { inputs: [['a','b']] }, () => assert.fail()), /不能批量/);
  await assert.rejects(library.use('web', 'web_hover_read', { inputs: [['a','b']] }, () => assert.fail()), /不能批量/);
  assert.equal(library.list('desktop').length, 1);
  assert.equal(library.list('web').length, 2);
  rt.close();
});


test('传输在点击时超时，直到回读同一目标才可再操作', async () => {
  let clicks = 0;
  const rt = new CodeMode({ driver: fake(async name => {
    if (name === 'click' && ++clicks === 1) throw new Error('timed out');
    return ok(tree);
  }) });
  const action = 'return cua("click",{pid:1,window_id:22,x:10,y:10})';
  const read = id => 'return cua("get_window_state",{pid:1,window_id:' + id + '})';
  assert.equal((await rt.execute(action)).isError, true);
  assert.match((await rt.execute(action)).content[0].text, /先回读/);
  await rt.execute(read(99));
  assert.equal((await rt.execute(action)).isError, true);
  assert.equal(clicks, 1);
  await rt.execute(read(22));
  assert.equal((await rt.execute(action)).isError, false);
  assert.equal(clicks, 2);
  assert.equal(rt.pendingVerification, true);
});

test('自动生成的模板注册到沙箱 tools，跨任务用新窗口和参数调用', async t => {
  const path = await temp(t);
  const library = new Recipes(path);
  await library.learn('desktop', ['click','click','get_window_state']);
  const requests = [];
  const rt = new CodeMode({ driver: fake(async (name, params) => { requests.push([name, params]); return ok(tree); }),
    recipes: await new Recipes(path).load() });
  const r = await rt.execute('return tools.desktop_click_read({target:{pid:4,window_id:9},inputs:[[{x:3,y:6},{x:9,y:7}]]})');
  assert.equal(r.isError, false);
  assert.deepEqual(requests.map(([method, params]) => [method, params.window_id, params.x]),
    [['click', 9, 3], ['click', 9, 9], ['get_window_state', 9, undefined]]);
});

test('禁用录屏时不能通过批处理偷偷启用截图或像素点击', async () => {
  const rt = new CodeMode({ canSee: false, driver: fake() });
  const r = await rt.execute('return cua("run_steps",{pid:1,window_id:7,steps:[{click:{x:1,y:1}}]})');
  assert.equal(r.isError, true);
  assert.equal(rt.stats.calls, 0);
});


test('页面初始空树和延迟出现的横幅稳定后才返回新控件，等待期间不重发点击', async () => {
  const browser = new Browser('https://example.com');
  browser.started = true;
  browser.target = { target_id: 'T', tab_id: 'A' };
  browser.transition = { type: 'open' };
  const link = (ref, name) => ({ ref, role: 'link', name, visibility: 'in_viewport' });
  const responses = [
    { page: { url: 'https://example.com/' }, refs: [], content_refs: [{ role: 'rootwebarea', name: '暂未就绪' }] },
    { page: { url: 'https://example.com/' }, refs: [link('p2:0', 'Mac')] },
    { page: { url: 'https://example.com/' }, refs: [link('p3:0', '地区'), link('p3:1', 'Mac')] },
    { page: { url: 'https://example.com/' }, refs: [link('p4:0', '地区'), link('p4:1', 'Mac')] },
  ];
  const state = await browser.read({}, async method => {
    assert.equal(method, 'get_browser_state');
    return responses.shift();
  });
  assert.deepEqual(state.actions, ['p4:0 link 地区', 'p4:1 link Mac']);
  assert.equal(responses.length, 0);
});
