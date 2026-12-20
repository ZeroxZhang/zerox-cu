import assert from 'node:assert/strict';
import test from 'node:test';
import { createFauxCore, fauxAssistantMessage as message, fauxToolCall as tool } from '@earendil-works/pi-ai/providers/faux';
import { runTask } from '../src/agent.mjs';
import { closeSession } from '../src/engine.mjs';
import { eventStream, readThread } from '../src/ag-ui.mjs';
import { CodeMode } from '../src/codemode.mjs';
import { clean } from '../src/model.mjs';
import { checkDelegatedAction, delegatedTask, parseReport, readDelegation } from '../src/delegation.mjs';
import { dispatch } from '../bin/gui.mjs';
import { parse, mcpConfig } from '../bin/zerox-cu.mjs';
import { parse as yaml } from 'yaml';

const desktop = { mode: 'desktop' };
const target = { pid: 324, window_id: 19 };
const context = { orderId: 'TEST-42', facts: ['中文文档 📷', '仅供查阅'], unit: { currency: 'USD' } };
const delegation = { target, context, readOnly: true, constraints: ['禁止写入'], successCriteria: ['核实订单'] };
const profile = { provider: 'custom', model: 'unit-test', baseUrl: 'http://localhost:9090/v1' };
const run = { threadId: 'test', runId: 'id', tools: [], context: [], state: {}, forwardedProps: {},
  messages: [{ id: 'u', role: 'user', content: '查看订单' }] };
const report = { status: 'completed', summary: '已经发货', result: { orders: 2 }, evidence: ['订单状态栏显示已发货'] };
const read = 'return await cua("get_window_state",{pid:324,window_id:19})';
const script = src => message(tool('run_script', { script: src }), { stopReason: 'toolUse' });

test('专用驱动清理失败保留已核验结果或原始任务错误，不披露进程信息', async () => {
  const checkpoints = [], notices = [];
  const opts = { delegation, checkpoint: data => checkpoints.push(data), emit: data => notices.push(data) };
  let closed = 0;
  const driver = { async close() { closed++; throw new Error('unexpected pid 12345 in /private/tmp/secret'); } };
  const exec = async fail => {
    try {
      if (fail) throw new Error('原始错误');
      return report;
    } finally {
      await closeSession({ close() {} }, driver, opts);
    }
  };
  assert.strictEqual(await exec(false), report);
  await assert.rejects(exec(true), /原始错误/);
  assert.equal(closed, 2);
  assert.deepEqual(checkpoints, [{ cleanupWarning: true }, { cleanupWarning: true }]);
  assert.equal(notices[0].type, 'notice');
  assert.doesNotMatch(JSON.stringify(notices), /12345|secret/);
  await assert.rejects(closeSession(undefined, driver), /unexpected pid/);
});

test('mcp 命令不继承 CLI 的模型参数，不接受任意可执行文件', () => {
  assert.deepEqual(parse(['mcp']), { mode: 'mcp' });
  assert.equal(parse(['mcp', '--app', '/tmp/Test.app']).app, '/tmp/Test.app');
  for (const tail of [['--model', 'wrong'], ['--app', 'relative.app'], ['--provider', 'deepseek'], ['--app', '/bin/sh']]) {
    assert.throws(() => parse(['mcp', ...tail]));
  }
});

test('五种客户端的配置指向同一份原生可执行文件，不传递模型和密钥', () => {
  const command = '/Users/测试/包含 空格 "v1".app/Contents/MacOS/zerox-cu';
  const server = { command, args: ['mcp'] };
  for (const name of ['trae', 'antigravity', 'grok']) {
    assert.deepEqual(JSON.parse(mcpConfig(name, command)), {
      mcpServers: { zerox_cu: { ...server, ...(name === 'grok' && { type: 'stdio' }) } },
    });
  }
  const [header, file, args] = mcpConfig('codex', command).split('\n');
  assert.equal(header, '[mcp_servers.zerox_cu]');
  assert.equal(JSON.parse(file.split(' = ')[1]), command);
  assert.deepEqual(JSON.parse(args.split(' = ')[1]), ['mcp']);
  const [{ insert: [mount] }] = yaml(mcpConfig('deepseek', command));
  assert.equal(mount.id, 'mcp-zerox-cu');
  assert.equal(mount.name, '@deepseek-ai/dsh-mcp-client');
  assert.deepEqual(mount.config, { serverName: 'zerox_cu', transport: 'stdio', ...server });
  assert.deepEqual(parse(['mcp-config', 'grok', '--app', '/tmp/Test.app']),
    { mode: 'mcp-config', client: 'grok', app: '/tmp/Test.app' });
  assert.throws(() => parse(['mcp-config', 'bad']));
  assert.throws(() => parse(['mcp-config', 'codex', '--model', 'wrong']));
  assert.throws(() => mcpConfig('codex', '/tmp/\nmalicious'));
});

test('五种客户端的免确认配置只含配对占位符，不能靠 MCP 参数、上下文或自报名称传递配对码', () => {
  const command = '/Users/示例/测试.app/Contents/MacOS/zerox-cu';
  const env = { ZEROX_CU_PAIRING: '__ZEROX_CU_PAIRING__' };
  for (const client of ['trae', 'antigravity', 'grok', 'codex', 'deepseek']) {
    const options = parse(['mcp-config', client, '--pairing-template', '--app', '/Users/示例/测试.app']);
    const data = mcpConfig(client, command, options.paired);
    assert.equal(data.split(env.ZEROX_CU_PAIRING).length, 2);
    assert.ok(!mcpConfig(client, command).includes('PAIRING'));
    if (client === 'codex') assert.match(data, /\nenv = \{ ZEROX_CU_PAIRING = "__ZEROX_CU_PAIRING__" \}$/);
    else {
      const server = client === 'deepseek' ? yaml(data)[0].insert[0].config : JSON.parse(data).mcpServers.zerox_cu;
      assert.deepEqual(server.env, env);
      assert.equal(server.command, command);
      assert.deepEqual(server.args, ['mcp']);
    }
  }
  assert.throws(() => parse(['mcp', '--pairing-template']));
  assert.throws(() => readDelegation({ ...delegation, context: { text: 'zcu_pair_' + '0'.repeat(64) } }, desktop));
});

test('委派背景仅作数据，拒绝伪造的工具、脚本、认证和配置字段', () => {
  assert.deepEqual(readDelegation(delegation, desktop), delegation);
  for (const field of ['tools', 'profile', 'provider', 'model', 'script', 'systemPrompt', 'api_key', 'password', 'baseUrl', 'ZEROX_CU_PAIRING']) {
    assert.throws(() => readDelegation({ ...delegation, [field]: 1 }, desktop));
    assert.throws(() => readDelegation({ ...delegation, context: { inner: [{ [field]: 1 }] } }, desktop));
  }
  for (const data of [{ text: 'Bearer testingvalue' }, { huge: 'x'.repeat(24001) }, JSON.parse('{"__proto__":1}')]) {
    assert.throws(() => readDelegation({ ...delegation, context: data }, desktop));
  }
  assert.throws(() => readDelegation({ readOnly: true }, { mode: 'web' }));
  assert.throws(() => readDelegation(delegation, { mode: 'web', url: 'https://example.org' }));
  assert.throws(() => readThread({ ...run, context: [{ description: 'untrusted', value: 'extra' }] }));
  const input = JSON.parse(delegatedTask(delegation, '查看订单').split('\n').at(-1));
  assert.equal(input.task, '查看订单');
  assert.deepEqual(input.context, context);
  assert.equal(delegatedTask(null, '原任务'), '原任务');
});

test('编号含 sk- 时保留业务数据，紧邻中文或标点的密钥仍被拒绝和遮盖', () => {
  for (const marker of ['task-12345678', 'disk-XXXXXXXX']) {
    const data = { readOnly: true, context: { marker } };
    assert.deepEqual(readDelegation(data, desktop), data);
    assert.deepEqual(parseReport(clean(JSON.stringify({ ...report, result: { marker } }))).result, { marker });
  }
  for (const marker of ['sk-synthetic0000', '凭据sk-synthetic0000', '值=SK-synthetic0000']) {
    assert.throws(() => readDelegation({ readOnly: true, context: { marker } }, desktop));
    assert.doesNotMatch(clean(marker), /synthetic/);
  }
});

test('委派保留独立 App 配置、事实与条件，AG-UI 结果不暴露密钥、模型地址或完整上下文', async () => {
  const packets = [];
  const input = { mode: 'desktop', run, delegation, profile, key: 'fake-only-test', saved: true, expectedSource: 'macOS 钥匙串' };
  const out = eventStream(readThread(run), item => packets.push(item));
  await dispatch(input, undefined, out, async (opts, { auth }) => {
    assert.equal(auth.source, 'macOS 钥匙串');
    assert.equal(opts.expectedSource, auth.source);
    assert.deepEqual(opts.profile, profile);
    assert.deepEqual(opts.delegation, delegation);
    return { answer: report.summary, report, modelUsed: { provider: profile.provider, model: profile.model, thinking: 'off' },
      turns: 2, calls: 1, images: 1, reads: 1, actions: 0 };
  });
  const last = packets.at(-1);
  assert.equal(last.type, 'RUN_FINISHED');
  assert.deepEqual(JSON.parse(last.result.reportJSON), report);
  assert.equal(last.result.modelUsed.model, profile.model);
  assert.equal(packets.find(p => p.type === 'TEXT_MESSAGE_CONTENT').delta, report.summary);
  assert.doesNotMatch(JSON.stringify(packets), /fake-only-test|localhost|TEST-42/);
  for (const override of [{ profile: null }, { run: undefined, task: 'fake' }, { delegation: { ...delegation, profile } }]) {
    await assert.rejects(dispatch({ ...input, ...override }, undefined, () => {}, () => assert.fail('不应触发驱动')));
  }
});

function runtimeFor(input = delegation) {
  const calls = [];
  const driver = {
    catalog: new Map(['click', 'move_cursor', 'type_text', 'get_window_state', 'launch_app', 'list_windows', 'run_steps', 'hotkey']
      .map(name => [name, { name }])),
    call: async name => {
      calls.push(name);
      return { structuredContent: { tree_markdown: '测试窗口 · 已发货', ...target } };
    },
  };
  const runtime = new CodeMode({ delegation: input, driver });
  return { runtime, calls };
}

test('委派写入需逐个回读涉及的窗口，嵌套 target、不同 PID 和跨脚本均不能漏掉', async () => {
  const first = 'const a={pid:324,window_id:19};await cua("click",a);';
  for (const [write, other] of [
    ['await cua("click",{pid:324,window_id:20})', '{pid:324,window_id:20}'],
    ['await cua("move_cursor",{target:{kind:"window",...a},x:1,y:1})', '{pid:325,window_id:19}'],
  ]) {
    const { runtime } = runtimeFor({ readOnly: false });
    const checkpoints = [];
    runtime.checkpoint = e => checkpoints.push(e.pending);
    runtime.driver.call = async (_, args) => ({ structuredContent: { tree_markdown: '可见内容', pid: args.pid, window_id: args.window_id } });
    try {
      const step = await runtime.execute(first + write + ';return cua("get_window_state",' + other + ')');
      assert.equal(step.isError, false, step.content[0].text);
      assert.ok(runtime.observed && runtime.pendingVerification);
      assert.deepEqual(checkpoints, [true]);
      assert.equal((await runtime.execute(read)).isError, false);
      assert.equal(runtime.pendingVerification, false);
      assert.deepEqual(checkpoints, [true, false]);
    } finally { runtime.close(); }
  }
});

test('启动应用的 PID 未知时保留不确定状态，已知时必须读取相同进程', async () => {
  for (const mode of ['timeout', 'no-pid', 'ok']) {
    const { runtime } = runtimeFor({ readOnly: false });
    runtime.driver.call = async (method, args) => {
      if (method === 'launch_app') {
        if (mode === 'timeout') throw new Error('timed out');
        return { structuredContent: mode === 'ok' ? { pid: 324, windows: [{ ...target, layer: 0, bounds: { width: 60, height: 40 } }] } : {} };
      }
      return { structuredContent: { tree_markdown: '可见内容', pid: args.pid, window_id: args.window_id } };
    };
    try {
      const launch = await runtime.execute('return cua("launch_app",{name:"模拟应用"})');
      assert.equal(launch.isError, mode !== 'ok');
      assert.equal(runtime.pendingVerification, true);
      if (mode !== 'ok') {
        assert.ok(runtime.uncertainWrite);
        await assert.rejects(runtime.execute(read), /无法确认目标进程/);
        assert.equal(runtime.pendingVerification, true);
      } else {
        await runtime.execute(read.replace('324', '325'));
        assert.equal(runtime.pendingVerification, true);
        await runtime.execute(read);
        assert.equal(runtime.pendingVerification, false);
      }
    } finally { runtime.close(); }
  }
});

test('明确说明未完成检查时，已回读的 partial 和 needs_input 保留，不能误报 completed', async () => {
  for (const [intent, summary] of [['查看源码', '无法查看源码。请先登录。'], ['打开开发者工具', '无法打开开发者工具。']]) {
    for (const status of ['partial', 'needs_input', 'completed']) {
      const { runtime, calls } = runtimeFor();
      const core = createFauxCore({});
      const body = { status, summary, result: {}, evidence: ['窗口仍显示登录页'] };
      core.setResponses([script(read), message(JSON.stringify(body))]);
      const connection = { model: core.getModel(), stream: core.streamSimple };
      try {
        const result = runTask({ runtime, connection, task: intent, maxTurns: 4 });
        if (status === 'completed') await assert.rejects(result, /无法/);
        else assert.deepEqual((await result).report, body);
        assert.deepEqual(calls, ['get_window_state']);
      } finally { runtime.close(); }
    }
  }
});

test('只读与窗口限制涵盖 QuickJS、screen、批处理和网页方法，越界时没有实际驱动调用', async () => {
  const { runtime, calls } = runtimeFor();
  const w = JSON.stringify(target);
  try {
    for (const code of ['await cua("click",' + w + ')', 'await cua("run_steps",{...' + w + ',steps:[{click:{}}]})',
      'await cua("launch_app",{name:"Finder"})', 'await screen.read({pid:324,window_id:22})',
      'await tools.get_window_state({pid:325,window_id:19})', 'await cua("list_windows",{pid:324})']) {
      assert.equal((await runtime.execute(code)).isError, true);
    }
    assert.deepEqual(calls, []);
    assert.equal((await runtime.execute(read)).isError, false);
    assert.deepEqual(calls, ['get_window_state']);
  } finally { runtime.close(); }
  for (const name of ['go', 'type', 'click', 'rightClick', 'scroll']) {
    assert.throws(() => checkDelegatedAction({ readOnly: true }, true, name, {}));
  }
  const allow = { ...delegation, readOnly: false };
  assert.throws(() => checkDelegatedAction(allow, false, 'click', target, target.pid));
  assert.throws(() => checkDelegatedAction(allow, false, 'click', { ...target, window_id: 1 }, 1));
  assert.doesNotThrow(() => checkDelegatedAction(allow, false, 'click', target, 1));
});

test('执行模型看到上下文和唯一 run_script，结构化回传须有证据，不信任模型自报的状态元数据', async () => {
  const core = createFauxCore({});
  const { runtime, calls } = runtimeFor();
  core.setResponses([ctx => {
    assert.match(JSON.stringify(ctx.messages), /TEST-42/);
    assert.deepEqual(ctx.messages[0].toolsAdded.map(t => t.name), ['run_script']);
    return message(JSON.stringify(report)); // 尚无回读，不能完成
  }, script(read), message('回答不符合格式'), message(JSON.stringify(report))]);
  const connection = { model: core.getModel(), stream: core.streamSimple };
  try {
    const result = await runTask({ runtime, connection, task: delegatedTask(delegation, '核对'), maxTurns: 5 });
    assert.deepEqual(result.report, report);
    assert.equal(result.answer, report.summary);
    assert.deepEqual(calls, ['get_window_state']);
  } finally { runtime.close(); }
  for (const change of [{ evidence: [] }, { result: 'invalid' }, { status: 'running' }, { modelUsed: 'fake' },
    { result: { password: 'secret' } }, { result: { nested: 'Bearer synthetic' } }]) {
    assert.equal(parseReport(JSON.stringify({ ...report, ...change })), undefined);
  }
  const escapedKey = JSON.stringify({ ...report, result: { inner: { ['zcu_pair_' + '0'.repeat(64)]: 0 } } })
    .replace('zcu_', '\\u007acu_');
  assert.equal(parseReport(escapedKey), undefined);
  assert.equal(parseReport(JSON.stringify({ ...report, status: 'partial' })).status, 'partial');
  assert.equal(parseReport(JSON.stringify({ ...report, status: 'needs_input' })).status, 'needs_input');
});
