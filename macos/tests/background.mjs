// 可选真机测试。只读取本脚本启动的样例窗口，不使用模型、剪贴板内容或个人应用。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const source = pathToFileURL(resolve(process.argv[3] || '.', 'src') + '/');
const { Driver } = await import(new URL('driver.mjs', source));
const { CodeMode } = await import(new URL('codemode.mjs', source));
const { InputCheck } = await import(new URL('input.mjs', source));
const driver = new Driver();
const signal = AbortSignal.timeout(process.argv[4] === '--web' ? 90000 : 45000);
let runtime, child;

try {
  await driver.start(signal);
  const permissions = await driver.inspect(signal);
  assert.ok(permissions.accessibility, '自检需要已授权的 CuaDriver 辅助功能');
  child = spawn(process.argv[2], [], { stdio: ['pipe', 'pipe', 'inherit'], signal, env: { HOME: process.env.HOME, PATH: '/usr/bin:/bin' } });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const read = async () => JSON.parse((await lines.next()).value);
  const w = await read();
  assert.equal(child.pid, w.pid);
  assert.ok(w.window_id > 0);
  await delay(350);
  runtime = new CodeMode({ driver, inputCheck: new InputCheck(), canSee: false });
  const execute = async script => {
    const result = await runtime.execute(script, signal);
    assert.ok(!result.isError, result.content[0].text);
    assert.equal(result.content.length, 1);
    return result.content[0].text;
  };
  const script = 'const w=' + JSON.stringify(w) + ';';
  const view = 'const view=await cua("get_window_state",{...w,include_screenshot:false,tree_format:"elements"});';
  await execute(script + view + 'return view.elements.map(e=>e.role)');
  // 先用空闲窗口做对照。测试中若出现鼠标活动，仍按原标准检查，不能把干扰当成通过。
  let before;
  for (let n = 0; n < 12; n++) {
    child.stdin.write('begin\n');
    await read();
    await delay(400);
    child.stdin.write('check\n');
    before = await read();
    if (!before.pointerActivity && before.cursorUnchanged) break;
  }
  assert.ok(!before.pointerActivity && before.cursorUnchanged, '空闲对照期间检测到鼠标移动，请在指针静止时重测');
  assert.equal(before.activated, false);
  const verify = async (clicks, field = 'background-ok') => {
    child.stdin.write('check\n');
    const state = await read();
    assert.equal(state.tookFront, false, '样例进程曾被系统切到前台');
    assert.equal(state.frontUnchanged && !state.frontChanged, true, '前台进程发生变化，需在未切换应用时重测');
    assert.equal(state.cursorUnchanged, true, state.pointerActivity ?
      '指针位置变化且系统记录到鼠标移动，请保持指针静止后重测' : '未检测到鼠标移动但指针位置改变，请核对驱动投递路径');
    assert.equal(state.pasteboardUnchanged, true, '剪贴板变化次数不一致');
    assert.equal(state.field, field);
    assert.equal(state.clicks, clicks);
    return state;
  };
  if (process.argv[4] === '--web') {
    const { checkWeb } = await import('./web-background.mjs');
    await checkWeb({ driver, CodeMode, InputCheck, signal, permissions, verify: () => verify(0, 'initial') });
  } else {
    const fill = await execute(script + view + 'const field=view.elements.find(e=>e.role==="AXTextField");' +
      'return await cua("set_value",{...w,element_token:field.element_token,value:"background-ok"})');
    assert.equal(JSON.parse(fill).delivery.mode, 'background');
    await verify(0);
    const key = await execute(script + view + 'const field=view.elements.find(e=>e.role==="AXTextField");' +
      'return await cua("press_key",{...w,element_token:field.element_token,key:"end"})');
    assert.equal(JSON.parse(key).delivery.mode, 'background');
    await verify(0);
    const click = await execute(script + view + 'const btn=view.elements.find(e=>e.role==="AXButton" && (e.title||e.label)==="Probe button");' +
      'return await cua("click",{...w,element_token:btn.element_token})');
    assert.equal(JSON.parse(click).delivery.mode, 'background');
    await delay(300);
    const evidence = await execute(script + view + 'return view.elements.find(e=>e.role==="AXTextField").value');
    assert.equal(evidence, 'background-ok');
    await verify(1);
    const batch = await execute(script + view + 'const field=view.elements.find(e=>e.role==="AXTextField");' +
      'return await cua("run_steps",{...w,steps:[{set_value:{element_token:field.element_token,value:"batch-ok"}},{press_key:{key:"end"}}]})');
    assert.equal(JSON.parse(batch).executed, 2);
    await verify(1, 'batch-ok');
    const typed = await execute(script + view + 'const field=view.elements.find(e=>e.role==="AXTextField");' +
      'return await cua("type_text",{...w,element_token:field.element_token,text:"test123",literal:true})');
    assert.equal(JSON.parse(typed).delivery.mode, 'background');
    let after = await verify(1, 'test123');
    if (permissions.screen_recording) {
      runtime.close();
      runtime = new CodeMode({ driver, inputCheck: new InputCheck(), canSee: true });
      // 使用样例窗口自己的像素尺寸，坐标由可访问性树中已确认的按钮计算。
      const state = await runtime.execute(script +
        'const view=await cua("get_window_state",{...w,include_screenshot:true,tree_format:"elements"});' +
        'const button=view.elements.find(e=>e.role==="AXButton"&&(e.title||e.label)==="Probe button");' +
        'const r=button.frame,b=view.window_bounds;' +
        'const x=Math.round((r.x+r.w/2-b.x)*view.screenshot_width/b.width);' +
        'const y=Math.round((r.y+r.h/2-b.y)*view.screenshot_height/b.height);' +
        'if(!(x>0&&y>0&&x<view.screenshot_width&&y<view.screenshot_height))throw Error("按钮越界");return {x,y}', signal);
      assert.ok(!state.isError, state.content[0].text);
      const coords = 'const {x,y}=' + state.content[0].text + ';';
      const moved = JSON.parse(await execute(script + coords +
        'return await cua("move_cursor",{target:{kind:"window",...w},x,y})'));
      assert.notEqual(moved.route, 'global_input');
      await verify(1, 'test123');
      const pixel = JSON.parse(await execute(script + coords + 'return await cua("click",{...w,x,y})'));
      assert.equal(pixel.delivery.mode, 'background');
      await delay(180);
      after = await verify(2, 'test123');
      const secondary = JSON.parse(await execute(script + coords + 'return await cua("right_click",{...w,x,y})'));
      assert.equal(secondary.delivery.mode, 'background');
      await delay(180);
      after = await verify(2, 'test123');
      assert.equal(after.rightClicks, 1);
      console.log('虚拟指针、窗口内左键和右键点击通过。');
    } else console.log('未授权录屏，跳过虚拟指针和像素点击。');
    if (after.activated) console.log('收到应用内激活事件，系统未将该应用切到前台。');
    console.log('后台窗口写值、按键、点击、批处理、文字输入和回读通过。前台进程、指针位置和剪贴板变化次数未改变。');
  }
} finally {
  child?.stdin.end();
  runtime?.close();
  await driver.close();
}
