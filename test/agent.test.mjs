import test from 'node:test';
import assert from 'node:assert/strict';
import { fauxAssistantMessage as assistant, fauxToolCall as tool, createFauxCore } from '@earendil-works/pi-ai/providers/faux';
import { CodeMode } from '../src/codemode.mjs';
import { runTask, enforcePTC } from '../src/agent.mjs';
import { compact, userMessage } from '../src/context.mjs';
import { WebProgress } from '../src/web-progress.mjs';

const script = src => assistant(tool('run_script', { script: src }), { stopReason: 'toolUse' });
const read = 'return await cua("get_window_state",{pid:1,window_id:7})';
const write = 'return await cua("click",{pid:1,window_id:7,element_token:"s00000001:1"})';
function setup(steps, override = {}) {
  const core = createFauxCore({});
  core.setResponses(steps);
  const log = [], calls = [], summaries = [];
  const driver = {
    catalog: new Map(['get_window_state', 'click'].map(name => [name, { name }])),
    async call(name, args) {
      calls.push(name);
      const result = name === 'click' ? { status: 'ok' } : { tree_markdown: '实际界面 #' + calls.length, snapshot_id: 's00000001' };
      return { structuredContent: result, content: [] };
    },
    ...override,
  };
  const connection = {
    model: core.getModel(), stream: core.streamSimple,
    summarize: async data => { summaries.push(data); return '阶段性进展'; },
  };
  const runtime = new CodeMode({ driver });
  return { calls, log, runtime, core, summaries,
    run: opts => runTask({ runtime, connection, task: '仅测试', log: line => log.push(line), ...opts }),
  };
}

test('模型只获得一个 PTC 入口，拒绝请求中额外的直连工具', async () => {
  enforcePTC({ tools: [{ function: { name: 'run_script' } }] });
  for (const tools of [[], [{ function: { name: 'click' } }], [{ function: { name: 'run_script' } }, {}]]) {
    assert.throws(() => enforcePTC({ tools }));
  }
  let declared;
  const s = setup([context => { declared = context.messages[0].toolsAdded; return script(read); }, assistant('完成')]);
  await s.run();
  assert.deepEqual(declared.map(x => x.name), ['run_script']);
});

test('模型早答时要求真实回读，手动构造 run_script 之外的工具不会执行', async () => {
  const s = setup([assistant(tool('click', { x: 7, y: 4 }), { stopReason: 'toolUse' }), assistant('猜测完成'),
    script(read), script(write), assistant('写入完成'), script(read), assistant('已核验')]);
  const r = await s.run();
  assert.deepEqual(s.calls, ['get_window_state', 'click', 'get_window_state']);
  assert.equal(r.answer, '已核验');
});

test('重复空查找与不同脚本输出交替时按网页进度纠偏，最后保留可核验的部分结果', async () => {
  const progress = new WebProgress();
  const attempts = Array.from({ length: 6 }, (_, i) => script('return ' + i));
  const s = setup([...attempts, ctx => {
    const history = JSON.stringify(ctx.messages.filter(m => m.role === 'user'));
    assert.match(history, /停止反复滚动/);
    assert.match(history, /只整理现有证据/);
    return assistant('{"status":"partial","summary":"只查到名称","result":{"name":"样品"},"evidence":["已展示名称，未找到规格"]}');
  }]);
  s.runtime.browser = { progress };
  s.runtime.delegation = { readOnly: true };
  s.runtime.execute = async script => {
    const find = { key: script.endsWith('0') || script.endsWith('2') ? 'a' : 'b', matches: 0, scope: 'document' };
    progress.observe({ facts: { document: 'same', headings: [] }, find }, { find });
    s.runtime.observed = true;
    return { content: [{ type: 'text', text: script }], details: { calls: ['get_window_state'] } };
  };
  const result = await s.run({ task: '核查名称和规格' });
  assert.equal(result.report.status, 'partial');
  assert.equal(result.report.result.name, '样品');
  assert.equal(result.turns, 7);
});

test('相同网页只读结果连续重复时保留已有证据，不以执行错误中断', async () => {
  const s = setup([...Array.from({ length: 6 }, () => script('回读')), ctx => {
    assert.match(JSON.stringify(ctx.messages.filter(m => m.role === 'user')), /只整理现有证据/);
    return assistant('读到产品名，没找到容量');
  }]);
  s.runtime.browser = { progress: new WebProgress() };
  s.runtime.execute = async () => {
    s.runtime.observed = true;
    return { content: [{ type: 'text', text: '相同结果' }], details: { calls: ['get_window_state'] } };
  };
  assert.equal((await s.run()).answer, '读到产品名，没找到容量');
});

test('进入网页收尾后即使模型忽略 tool_choice 也不能再执行脚本', async () => {
  const s = setup([...Array.from({ length: 6 }, () => script(read)), script(write), assistant('只核实已有资料')]);
  s.runtime.browser = { progress: new WebProgress() };
  const executed = [];
  s.runtime.execute = async code => {
    executed.push(code);
    s.runtime.observed = true;
    return { content: [{ type: 'text', text: '相同结果' }], details: { calls: ['get_window_state'] } };
  };
  const result = await s.run();
  assert.equal(result.answer, '只核实已有资料');
  assert.equal(result.turns, 8);
  assert.deepEqual(executed, Array(6).fill(read));
});

test('单轮批量查找未命中时仍允许下一轮换方法继续', async () => {
  const progress = new WebProgress();
  const s = setup([script('批量确认'), ctx => {
    assert.doesNotMatch(JSON.stringify(ctx.messages.filter(m => m.role === 'user')), /只整理现有证据/);
    return script('换页读取');
  }, assistant('新页面核实成功')]);
  s.runtime.browser = { progress };
  s.runtime.execute = async script => {
    if (script === '批量确认') {
      for (let i = 0; i < 12; i++) {
        const find = { key: 'absent', matches: 0, scope: 'document' };
        progress.observe({ facts: { document: 'previous', headings: [] }, find }, { find });
      }
    } else progress.observe({ facts: { document: 'next' } }, {});
    s.runtime.observed = true;
    return { content: [{ type: 'text', text: script }] };
  };
  assert.equal((await s.run()).answer, '新页面核实成功');
  assert.equal(progress.stalls, 0);
});

test('只看过页面、明确承认未读到用户要求的源码时保留失败原因，普通说明不受影响', async () => {
  const answer = '已经看过页面，**仍未读到源码**，无法确认结果。';
  const failed = setup([script(read), assistant(answer)]);
  await assert.rejects(failed.run({ task: '查看网页源代码' }), /仍未读到源码/);
  const info = setup([script(read), assistant('网页目前没有右键菜单。')]);
  assert.equal((await info.run({ task: '为什么没有右键菜单？' })).answer, '网页目前没有右键菜单。');
  const readOK = setup([script(read), assistant('已核对示例，未看到源码中的拼写错误。')]);
  assert.match((await readOK.run({ task: '检查示例源码的拼写' })).answer, /已核对/);
});

test('明确要求右键而模型误称没有右键工具时提醒一次，操作后不用提示重复写入', async () => {
  const right = 'await cua("right_click",{pid:1,window_id:7,element_token:"s00000001:1"});' + read;
  const driver = { catalog: new Map(['get_window_state', 'right_click'].map(name => [name, { name }])) };
  const ok = setup([script(read), assistant('没能自己右键。'), script(right), assistant('已看到菜单。')], driver);
  assert.equal((await ok.run({ task: '右键打开菜单' })).answer, '已看到菜单。');
  assert.equal(ok.calls.filter(x => x === 'right_click').length, 1);
  const no = setup([script(read), script(right), assistant('未能打开开发者工具。')], driver);
  await assert.rejects(no.run({ task: '右键打开开发者工具' }), /未能打开/);
  assert.equal(no.calls.filter(x => x === 'right_click').length, 1);
});

test('模型误报网页不支持悬停时只纠正一次，试过或只读时不再推动操作', async () => {
  const make = (steps, traces, readOnly) => {
    const s = setup(steps);
    s.runtime.browser = { progress: new WebProgress() };
    s.runtime.observed = true;
    s.runtime.traces = traces;
    if (readOnly) s.runtime.delegation = { readOnly: true };
    return s;
  };
  const task = '悬停创建按钮查看选项';
  const no = () => assistant('无法直接悬停按钮。');
  const first = make([no(), context => {
    assert.match(JSON.stringify(context.messages.filter(m => m.role === 'user')), /web\.hover/);
    return no();
  }], ['open', 'read']);
  await assert.rejects(first.run({ task }), /无法直接悬停/);
  assert.equal(first.core.state.callCount, 2);
  for (const [steps, readOnly] of [[['open', 'hover', 'read'], false], [['open'], true]]) {
    const s = make([no()], steps, readOnly);
    await assert.rejects(s.run({ task }), /无法直接悬停/);
    assert.equal(s.core.state.callCount, 1);
  }
});

test('模拟模型流在成功写入后中断，恢复时只继续读取，不重放写入', async () => {
  const s = setup([script(read), script(write), assistant([], { stopReason: 'error', errorMessage: 'connection reset' }),
    script(read), assistant('恢复成功')]);
  assert.equal((await s.run()).answer, '恢复成功');
  assert.deepEqual(s.calls, ['get_window_state', 'click', 'get_window_state']);
  assert.ok(s.log.some(line => line.includes('恢复中断')));
});

test('凭据失败不重试，达到轮数上限停止，无回读不得报成功', async () => {
  const auth = setup([assistant([], { stopReason: 'error', errorMessage: '401 invalid credentials' })]);
  await assert.rejects(auth.run(), /401/);
  assert.equal(auth.core.state.callCount, 1);
  await assert.rejects(setup([script(read), script(write)]).run({ maxTurns: 2 }), /轮上限/);
  await assert.rejects(setup([assistant('猜测'), assistant('猜测'), assistant('猜测')]).run(), /未得到/);
});

test('自动压缩超过 15 轮的上下文，保留计划、反思、持久变量和 PTC 工具声明', async () => {
  let seen;
  const s = setup([script('await plan(["检查","复核"]);await reflect("已记录");store("win",7);' + read),
    ...Array.from({ length: 15 }, () => script(read)), ctx => {
      seen = ctx.messages;
      return script('if (load("win")!==7) throw Error("lost");' + read);
    }, assistant('完成')]);
  const r = await s.run();
  assert.equal(r.turns, 18);
  assert.ok(s.summaries.some(s => s.includes('复核') && s.includes('已记录') && s.includes('win')));
  assert.equal(seen[0].toolsAdded[0].name, 'run_script');
  assert.ok(seen[1].content[0].text.includes('仅测试'));
  assert.ok(seen[2].content[0].text.includes('阶段性进展'));
  assert.ok(seen.length < 20);
  assert.equal(s.runtime.stats.failures, 0);
});

test('摘要端点失败时保留本地证据，丢弃旧图片并保留成组的工具请求和响应', async () => {
  const messages = [{ role: 'system', content: '系统' }, userMessage('目标')];
  for (let i = 0; i < 8; i++) {
    messages.push(assistant([{ type: 'thinking', thinking: '隐藏内容' }, tool('run_script', { script: '占位代码' }, { id: 'r' + i })]));
    messages.push({ role: 'toolResult', toolCallId: 'r' + i, content: [{ type: 'text', text: '记录' + i }, { type: 'image', data: '图像数据', mimeType: 'image/png' }] });
  }
  let submitted;
  const result = await compact(messages, {
    summarize: async data => { submitted = data; throw Error('不可用'); },
    runtime: { plan: ['阶段'], reflection: '进度', store: {}, browser: {
      choiceLog: [{ name: '早期选项', urlChanged: false, url: 'https://example.com/store?api_key=private' }],
    } }, budget: 10,
  });
  assert.doesNotMatch(submitted, /图像数据|隐藏内容|占位代码/);
  assert.match(result[2].content[0].text, /记录3/);
  assert.match(result[2].content[0].text, /早期选项/);
  assert.doesNotMatch(submitted, /api_key=private/);
  assert.equal(result.filter(x => x.role === 'toolResult' && x.content.some(c => c.type === 'image')).length, 3);
  for (let i = 3; i < result.length; i += 2) assert.equal(result[i].content.at(-1).id, result[i + 1].toolCallId);
});

test('普通与极速压缩都不带入选项日志里的网址、令牌和旧引用', async () => {
  const messages = [userMessage('选择规格')];
  for (let i = 0; i < 5; i++) {
    messages.push(assistant('检查状态'), { role: 'toolResult', content: [{ type: 'text',
      text: 'https://public.example/?access_token=querySecret&count=1#id_token=fragmentSecret' }] });
  }
  for (const fast of [false, true]) {
    let submitted;
    const result = await compact(messages, {
      force: true, summarize: async text => { submitted = text; return text; },
      runtime: { fast, plan: [], reflection: '', store: { 'https://private.example/?access_token=storeSecret': 1, kept: 2 },
        browser: { choiceLog: [
        { name: '大容量', checked: true, urlChanged: true, ref: 'oldRef',
          url: 'https://private.example/?access_token=accessSecret#id_token=idSecret' },
      ] } },
    });
    assert.equal(!!submitted, !fast);
    for (const text of [submitted, result[1].content[0].text].filter(Boolean)) {
      assert.match(text, /大容量/);
      assert.match(text, /"urlChanged":true/);
      assert.match(text, /count=1/);
      assert.match(text, /kept/);
      assert.doesNotMatch(text, /private\.example|Secret|oldRef/);
    }
  }
});

test('中止信号能打断真实 QuickJS 脚本', async () => {
  const ctrl = new AbortController();
  const s = setup([script('await sleep(7000)')]);
  const pending = s.run({ signal: ctrl.signal });
  setTimeout(() => ctrl.abort(new Error('中止测试')), 65);
  await assert.rejects(pending, /中止测试/);
  assert.deepEqual(s.calls, []);
});

test('Cua 明确拒绝锁屏操作时立即停止，不浪费下一轮模型或重试写入', async () => {
  let writes = 0;
  const s = setup([script(write), script(write), assistant('不应执行')], {
    async call() {
      writes++;
      return { isError: true, content: [{ type:'text', text:'Background input refused (screen_locked)' }] };
    },
  });
  await assert.rejects(s.run(), /锁屏/);
  assert.equal(writes, 1);
  assert.equal(s.core.state.callCount, 1);
});
