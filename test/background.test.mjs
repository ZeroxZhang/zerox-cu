import test from 'node:test';
import assert from 'node:assert/strict';
import { CodeMode } from '../src/codemode.mjs';
import { backgroundArgs } from '../src/input.mjs';
import { Browser } from '../src/browser.mjs';

const w = { pid: 17, window_id: 21 };
const target = { kind: 'window', ...w };
const names = ['click', 'right_click', 'double_click', 'scroll', 'drag', 'hotkey', 'type_text', 'press_key', 'invoke_menu'];
const fixture = (extra = {}, result = {}) => {
  const calls = [];
  const driver = {
    catalog: new Map([...names, 'bring_to_front', 'set_window_frame', 'move_cursor', 'run_steps', 'get_window_state',
      'set_value', 'launch_app'].map(name => [name, { name }])),
    call: async (name, args) => {
      calls.push({ name, args });
      return { structuredContent: name === 'get_window_state' ? { tree_markdown: '测试' } : result };
    },
  };
  return { rt: new CodeMode({ driver, ...extra }), calls };
};

test('后台输入只接受具体窗口，AX 写值和虚拟指针分别使用驱动支持的参数', () => {
  for (const name of names) {
    assert.equal(backgroundArgs(name, w).delivery_mode, 'background');
    assert.equal(backgroundArgs(name, { target }).delivery_mode, 'background');
    for (const invalid of [{}, { pid: 3 }, { ...w, scope: 'desktop' }, { ...w, target: { ...target, pid: 19 } },
      { ...w, delivery_mode: 'auto' }, { ...w, delivery_mode: 'foreground' }, { ...w, locked_input: true },
      { target: { ...target, kind: 'desktop' } }, { ...w, pid: -1 }, { ...w, foreground_fallback: true }]) {
      assert.throws(() => backgroundArgs(name, invalid));
    }
  }
  assert.deepEqual(backgroundArgs('set_value', { ...w, delivery_mode: 'background' }), w);
  assert.equal(backgroundArgs('move_cursor', { target, x: 5, y: 4 }).delivery_mode, 'background');
  assert.throws(() => backgroundArgs('move_cursor', { ...w, x: 5, y: 4 }));
  assert.throws(() => backgroundArgs('drag', { ...w, from_x: 2 }, false));
});

test('所有批处理写法统一限制为后台，显式禁用整批的前台回退，不能换窗或越过截图权限', () => {
  const batch = backgroundArgs('run_steps', { ...w, observe: { include_screenshot: true }, steps: [
    { click: { element_token: 'abc:1' } },
    { tool: 'press_key', key: 'a' },
    { tool: 'type_text', args: { text: '测试' }, expect: [{ text: '测试' }] },
    { set_value: { element_token: 'abc:2', value: 'abc' } },
  ] }, false);
  assert.equal(batch.delivery_mode, 'background');
  assert.equal(batch.foreground_fallback, false);
  assert.equal(batch.observe.include_screenshot, false);
  assert.equal(batch.steps.length, 4);
  assert.deepEqual(batch.steps[2].expect, [{ text: '测试' }]);
  for (const step of batch.steps.slice(0, 3)) {
    assert.equal(step.args.delivery_mode, 'background');
    assert.equal(step.args.pid, w.pid);
    assert.equal(step.args.window_id, w.window_id);
  }
  assert.ok(!('delivery_mode' in batch.steps[3].args));
  const checked = { ...w, steps: [{ click: {} }] };
  for (const step of [{ launch_app: {} }, { tool: 'run_steps', args: {} }, { tool: 'bring_to_front' },
    { click: { delivery_mode: 'foreground' } }, { tool: 'hotkey', args: { foreground_fallback: true } },
    { tool: 'click', scope: 'desktop' }, { tool: 'click', args: {}, click: { scope: 'desktop' } },
    { click: { x: 1, y: 1 } }, { drag: { from_x: 3 } }, { click: { pid: 58 } },
    { press_key: { window: 'Other' } }, { tool: 'click', args: {}, other: { launch_app: {} } },
    { tool: 'click', args: { target: { kind: 'desktop' } } }, null]) {
    assert.throws(() => backgroundArgs('run_steps', { ...w, steps: [step] }, false));
  }
  for (const extra of [{ foreground_fallback: true }, { delivery_mode: 'foreground' }, { observe: { screenshot_out_file: '/tmp/photo' } }]) {
    assert.throws(() => backgroundArgs('run_steps', { ...checked, ...extra }));
  }
});

test('脚本和工具模板均不能发出前台输入；不允许调整或置顶用户窗口', async () => {
  const { rt, calls } = fixture({ recipes: {
    list: () => [{ id: 'desktop_click_read', steps: ['click'] }],
    use: (_mode, _id, args, call) => call('click', { ...w, ...args }),
  } });
  for (const script of [
    'return cua("bring_to_front",{pid:17,window_id:21})',
    'return cua("set_window_frame",{pid:17,window_id:21})',
    'return tools.hotkey({pid:17,window_id:21,delivery_mode:"foreground",keys:["cmd","n"]})',
    'return tools.move_cursor({x:1,y:1,scope:"desktop"})',
    'return cua("run_steps",{pid:17,window_id:21,steps:[{click:{delivery_mode:"foreground"}}]})',
    'return tools.desktop_click_read({delivery_mode:"foreground"})',
    'return cua("launch_app",{name:"Calculator",additional_arguments:["-activate"]})',
  ]) {
    const r = await rt.execute(script);
    assert.equal(r.isError, true, script);
  }
  assert.equal(calls.length, 0);
  const r = await rt.execute('return tools.desktop_click_read({element_token:"abc:1"})');
  assert.equal(r.isError, false);
  assert.equal(calls[0].args.delivery_mode, 'background');
});

test('用户正在操作时，已排队输入也会停止。检查发生在写入前而非提前批量检查', async () => {
  const checked = [];
  const { rt, calls } = fixture({ inputCheck: {
    check: async pid => { checked.push(pid); if (checked.length === 2) throw new Error('用户正在操作'); },
  } });
  const result = await rt.execute('const w={pid:17,window_id:21}; return Promise.all([1,2,3].map(n => cua("press_key",{...w,key:String(n)})))');
  assert.equal(result.isError, true);
  assert.equal(calls.length, 1);
  assert.deepEqual(checked, [17, 17]);
  await assert.rejects(rt.execute('return cua("get_window_state",{pid:17,window_id:21})'), /正在操作/);
});

test('检测到应用自行抢焦点、异常全局投递或用户占用时，不再发送后续指令', async () => {
  for (const result of [{ self_activation_suppressed: false }, { route: 'global_input' },
    { delivery: { mode: 'foreground' } }, { refusal: { code: 'user_busy' } }, { user_disturbance: 'restored' }]) {
    const { rt, calls } = fixture({}, result);
    await rt.execute('try{await cua("launch_app",{name:"Fixture"})}catch{}; return cua("click",{pid:17,window_id:21,x:3,y:3})');
    assert.match(rt.blocked, /已停止/);
    assert.equal(calls.length, 1);
  }
});

test('网页入口不能请求把用户的窗口切到前台', async () => {
  const web = new Browser('https://example.org/');
  web.started = true;
  web.target = { target_id: 2, tab_id: 'tab-1' };
  await assert.rejects(web.invoke('click', { ref: 'p1:4', foreground: true }, () => assert.fail()), /后台/);
  await assert.rejects(web.invoke('rightClick', { ref: 'p1:4', foreground: true }, () => assert.fail()), /后台/);
});

test('桌面 click 请求右键时只调用右键，执行记录与模板都不会当成普通点击', async () => {
  const { rt, calls } = fixture();
  const r = await rt.execute('const w={pid:17,window_id:21};await cua("click",{...w,button:"right",x:4,y:7});return cua("get_window_state",w)');
  assert.equal(r.isError, false, r.content[0].text);
  assert.deepEqual(calls[0], { name: 'right_click', args: { ...w, x: 4, y: 7, delivery_mode: 'background' } });
  assert.deepEqual(r.details.calls, ['right_click', 'get_window_state']);
  assert.deepEqual(rt.traces, r.details.calls);
  rt.close();
});

test('驱动用文本报告目标隐藏或用户占用时也要停止，脚本不能捕获后继续输入', async () => {
  for (const code of ['minimized_or_hidden_window', 'user_busy']) {
    const { rt, calls } = fixture();
    rt.driver.call = async name => {
      calls.push(name);
      return { isError: true, content: [{ type: 'text', text: 'Background input refused (' + code + ')' }] };
    };
    await rt.execute('const w={pid:17,window_id:21};try{await cua("hotkey",{...w,keys:["cmd","a"]})}catch{};return cua("click",{...w,x:5,y:5})');
    assert.equal(calls.length, 1);
    assert.match(rt.blocked, /最小化|你正在操作/);
  }
});
