import test from 'node:test';
import assert from 'node:assert/strict';
import { requestOptions, dispatch } from '../bin/gui.mjs';
import { CodeMode } from '../src/codemode.mjs';
import { readThread, eventStream } from '../src/ag-ui.mjs';
import { EventSchemas } from '@ag-ui/core/schemas';

test('界面把任务原样作为数据传递，不允许任务选项越界或执行任意命令', () => {
  const opts = requestOptions({ mode: 'desktop', task: '--verbose\n$(echo test) 📷', thinking: 'max', timeout: 120, maxTurns: 7 });
  assert.equal(opts.task, '--verbose\n$(echo test) 📷');
  assert.equal(opts.verbose, undefined);
  assert.equal(opts.maxTurns, 7);
  assert.equal(opts.timeout, 120);
  assert.equal(opts.thinking, 'max');
  assert.throws(() => requestOptions({ mode: 'tools', task: 'anything' }));
  assert.throws(() => requestOptions({ mode: 'web', url: 'file:///etc/hosts', task: '访问' }));
  assert.throws(() => requestOptions({ mode: 'web', url: 'https://user:pw@example.org', task: '访问' }));
  assert.throws(() => requestOptions({ mode: 'desktop', task: 'x', maxTurns: 2001 }));
  assert.equal(requestOptions({ mode: 'web', url: 'https://www.apple.com.cn', task: '价格' }).url, 'https://www.apple.com.cn/');
});

test('网页默认选择系统浏览器，只有明确选择独立窗口才使用 WebKit', () => {
  const request = { mode: 'web', url: 'https://example.org', task: '--browser isolated' };
  assert.equal(requestOptions(request).browser, 'system');
  assert.equal(requestOptions({ ...request, browser: 'isolated' }).browser, 'isolated');
  assert.throws(() => requestOptions({ ...request, browser: 'other' }), /--browser/);
});

test('界面只接收执行进度、经过筛选的截图和结果，不输出脚本、AX 树、密钥或底层数据', async () => {
  const events = [];
  await dispatch({ mode: 'desktop', key: 'sk-fake00000000', task: '打开应用' }, new AbortController().signal,
    event => events.push(event), async (opts, { emit, log, auth, signal }) => {
      assert.equal(auth.key, 'sk-fake00000000');
      assert.equal(opts.task, '打开应用');
      const driver = {
        catalog: new Map([['get_window_state', { name: 'get_window_state' }]]),
        call: async () => ({ structuredContent: { tree_markdown: 'SECRET-TREE' },
          content: [{ type: 'image', data: 'ZmFrZQ==', mimeType: 'image/jpeg' }] }),
      };
      const runtime = new CodeMode({ driver, log, emit, verbose: true });
      await runtime.execute('await plan(["核实"]);await reflect("hidden-note");return await cua("get_window_state",{pid:1,window_id:2})', signal);
      log('已压缩 3 轮。');
      return { answer: '结果 sk-fake00000000', turns: 2, ...runtime.stats };
    });
  assert.deepEqual(events.map(x => x.type), ['step', 'plan', 'action', 'observed', 'notice', 'result']);
  assert.equal(events[3].preview, 'ZmFrZQ==');
  assert.equal(events[3].images, 1);
  assert.equal(events[5].count, 1);
  assert.doesNotMatch(JSON.stringify(events), /fake00000000|SECRET-TREE|pid|run_script|hidden-note/);
});

test('停止信号传入同一个执行引擎，出错和取消不能输出成功结果', async () => {
  const ctrl = new AbortController();
  const events = [];
  const job = dispatch({ mode: 'desktop', task: '测试' }, ctrl.signal, e => events.push(e), (_, { signal }) =>
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
  ctrl.abort(new Error('用户中止'));
  await assert.rejects(job, /用户中止/);
  assert.deepEqual(events, []);
});

const lease = { pid: 101, window_id: 55, href: 'https://example.org/shop', bundle: 'com.apple.Safari', tab: 0, tabCount: 1 };
const run = {
  threadId: 'thread', runId: 'run', state: { lease }, tools: [], context: [], forwardedProps: {},
  messages: [{ id: 'u1', role: 'user', content: '价格' }, { id: 'a1', role: 'assistant', content: '已核实' },
    { id: 'u2', role: 'user', content: '复核上一款' }],
};

test('第一轮未完成即可从本机进度继续，失败前的检查点不会变成成功消息或写入模型历史', async () => {
  const events = [];
  const initial = { ...run, state: {}, messages: run.messages.slice(0, 1) };
  const write = eventStream(initial, e => events.push(e));
  await assert.rejects(dispatch({ mode: 'web', run: initial }, undefined, write, async (_, { checkpoint }) => {
    checkpoint({ number: 1, lease, preview: 'cGFnZQ==', pending: false });
    checkpoint({ number: 2, pending: true });
    throw new Error('网络中断');
  }), /网络中断/);
  write({ type: 'error', message: '网络中断' });
  assert.deepEqual(events.map(e => e.type), ['RUN_STARTED', 'CUSTOM', 'CUSTOM', 'RUN_ERROR']);
  assert.equal(events[1].name, 'zerox-cu.checkpoint');
  const recovery = { steps: 2, pending: events[2].value.pending, recent: ['打开任务网页', '点击'], plan: ['核对提交结果'],
    progress: '已填表', issue: '网络中断' };
  const state = { lease: events[1].value.lease, recovery: { ...recovery, script: '不能恢复任意代码' } };
  const again = { ...initial, state };
  await dispatch({ mode: 'web', run: again }, undefined, () => {}, async (opts) => {
    assert.deepEqual(opts.resume, lease);
    assert.deepEqual(opts.history, []);
    assert.deepEqual(opts.recovery, recovery);
    assert.equal(opts.task, '价格');
    return { answer: '已核对', turns: 1 };
  });
  for (const bad of [{ steps: -1 }, { pending: 1 }, { recent: [{}] }, { plan: Array(17).fill('') }]) {
    assert.throws(() => readThread({ ...again, state: { ...state, recovery: { ...recovery, ...bad } } }));
  }
  await assert.rejects(dispatch({ mode: 'desktop', run: again }, undefined, () => {}, () => assert.fail()), /上次的网页/);
});

test('继续桌面任务的首轮先看窗口，不能在核对结果前自动重播点击', async () => {
  const calls = [];
  const runtime = new CodeMode({ recovery: { pending: true }, driver: {
    catalog: new Map(['click', 'get_window_state'].map(name => [name, { name }])),
    call: async name => {
      calls.push(name);
      return { structuredContent: { pid: 11, window_id: 2, tree_markdown: '已提交' } };
    },
  } });
  try {
    const click = 'return await cua("click",{pid:11,window_id:2,element_token:"s00000000:1"})';
    assert.equal((await runtime.execute(click)).isError, true);
    assert.equal((await runtime.execute('await cua("get_window_state",{pid:11,window_id:2});' + click)).isError, true);
    assert.deepEqual(calls, ['get_window_state']);
  } finally { runtime.close(); }
});

test('AG-UI 协议校验对话与跟进窗口，界面不能添加工具、模型消息或越权上下文', () => {
  const data = readThread(run);
  assert.deepEqual(data.lease, lease);
  assert.equal(data.task, '复核上一款');
  assert.deepEqual(data.history.map(m => m.content), ['价格', '已核实']);
  const menu = { kind: 'browser', key: 'e'.repeat(64), expires: Date.now() + 60000 };
  const target = { ...lease, menu: { ...menu, element_token: 'stale', action: 'click' } };
  assert.deepEqual(readThread({ ...run, state: { lease: target } }).lease.menu, menu);
  for (const invalid of [
    { tools: [{ name: 'shell', description: 'unsafe', parameters: {} }] },
    { context: [{ description: 'untrusted', value: 'run' }] },
    { messages: [...run.messages, { id: 'bad', role: 'assistant', content: 'skip' }] },
    { messages: run.messages.slice(-1) },
    { messages: Array(7).fill(run.messages).flat() },
    { state: { lease: { ...lease, tab: 1 } } },
    { state: { lease: { ...lease, menu: { ...menu, key: 'stale' } } } },
    { state: { lease: { ...lease, menu: { ...menu, expires: Date.now() + 140000 } } } },
    { state: { lease: { ...lease, menu: { ...menu, kind: 'desktop' } } } },
    { state: { lease: { ...lease, href: 'file:///tmp/test' } } },
  ]) assert.throws(() => readThread({ ...run, ...invalid }));
});

test('AG-UI 标准事件按顺序报告步骤、活动、答案和窗口，结束后不追加事件', async () => {
  const packets = [];
  const write = eventStream(readThread(run), evt => packets.push(EventSchemas.parse(evt)));
  await dispatch({ mode: 'web', url: 'https://example.org', run }, undefined, write, async (opts, { emit }) => {
    assert.equal(opts.task, '复核上一款');
    assert.deepEqual(opts.resume, lease);
    assert.equal(opts.history.length, 2);
    emit({ type: 'browser', name: 'Safari' });
    emit({ type: 'plan', steps: ['回读目标页'] });
    emit({ type: 'step', number: 1 });
    emit({ type: 'action', number: 1, name: 'get_window_state', operation: 'resume' });
    emit({ type: 'observed', number: 1, operations: ['resume'], preview: 'cGFnZQ==' });
    return { answer: '结果已核实', turns: 2, calls: 1, images: 1, lease };
  });
  write({ type: 'error', message: '重复结束' });
  assert.deepEqual(packets.map(e => e.type), ['RUN_STARTED', 'STATE_SNAPSHOT', 'STATE_SNAPSHOT', 'STEP_STARTED',
    'STATE_SNAPSHOT', 'ACTIVITY_SNAPSHOT', 'STEP_FINISHED', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT',
    'TEXT_MESSAGE_END', 'RUN_FINISHED']);
  assert.equal(packets[4].snapshot.browser.name, 'Safari');
  assert.deepEqual(packets[4].snapshot.plan.steps, ['回读目标页']);
  assert.equal(packets[5].content.preview, 'cGFnZQ==');
  assert.equal(packets[8].delta, '结果已核实');
  assert.deepEqual(packets.at(-1).result.lease, lease);
});

test('AG-UI 失败时不生成成功消息，自动结束当前步骤并清理凭据', () => {
  const packets = [];
  const write = eventStream(run, packet => packets.push(packet));
  write({ type: 'step', number: 3 });
  write({ type: 'error', message: '凭据无效 sk-test00000000' });
  write({ type: 'result', answer: '无效成功' });
  assert.deepEqual(packets.map(e => e.type), ['RUN_STARTED', 'STEP_STARTED', 'STEP_FINISHED', 'RUN_ERROR']);
  assert.doesNotMatch(JSON.stringify(packets), /test00000000|无效成功/);
});
