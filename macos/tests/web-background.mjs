import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { checkHover, hoverFixture } from './hover-fixture.mjs';

// 只在回环地址提供本地页面，无外链、无登录、无模型请求。子窗口的进程号来自应用自己的启动管道。
export async function checkWeb({ driver, CodeMode, InputCheck, signal, permissions, verify }) {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('<!doctype html><title>Web probe</title><h1>' + (req.url === '/first' ? 'AlphaOne' : 'BetaTwo') +
      '</h1><button onclick="this.textContent=\'CheckedOK\'">ClickProbe</button>' +
      '<button onclick="this.textContent=\'UnexpectedLeft\'" oncontextmenu="choices.hidden=false;return false">RightProbe</button>' +
      '<div id="choices" role="menu" hidden><button role="menuitem" onclick="choices.hidden=true;result.textContent=\'SelectedOK\'">ChooseProbe</button></div>' +
      '<p id="result"></p>' +
      '<input aria-label="TextProbe" oninput="document.querySelector(&quot;#echo&quot;).textContent=this.value">' +
      '<p id="echo"></p><a target="_blank" href="/popup">NewPageProbe</a>' + hoverFixture);
  });
  let runtime, pid;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port + '/first';
    const start = resume => new CodeMode({
      driver, inputCheck: new InputCheck(), fast: true, canSee: permissions.screen_recording, mode: 'web', resume,
      task: resume ? '在原页面继续' : '请查看 ' + url + '。',
      webOptions: { isolated: true, resolve: () => assert.fail('不得访问系统浏览器') },
      emit: event => {
        if (event.type === 'browser' && event.name === '独立后台窗口') pid ??= event.pid;
      },
    });
    const run = async (script, expected) => {
      const result = await runtime.execute(script, signal);
      assert.ok(!result.isError, result.content[0].text);
      assert.ok(result.content[0].text.includes(expected), expected + ' 未成功回读 ' + result.content[0].text);
      assert.equal(runtime.webWindow.lease.pid, pid);
      await verify();
      return result;
    };
    runtime = start();
    const opened = await run('return await web.open()', 'AlphaOne');
    if (permissions.screen_recording) assert.equal(opened.content[1].type, 'image');
    await checkHover(run, permissions.screen_recording);
    const control = 'const s=await web.read();const find=name=>s.actions.find(x=>x.includes(name)).split(" ")[0];';
    const menu = await run(control + 'return web.rightClick(find("RightProbe"))', 'ChooseProbe');
    assert.equal(menu.details.calls.filter(name => name === 'right_click').length, 1);
    assert.ok(!menu.details.calls.includes('click'));
    const entry = JSON.parse(menu.content[0].text).contextMenu.items.find(x => x.name === 'ChooseProbe');
    assert.ok(entry);
    const selected = await run('await web.click(' + JSON.stringify(entry.ref) + ');return web.read()', 'SelectedOK');
    assert.doesNotMatch(selected.content[0].text, /UnexpectedLeft/);
    await run(control + 'await web.click(find("ClickProbe"));return await web.read()', 'CheckedOK');
    await run(control + 'await web.type({ref:find("TextProbe"),text:"Echo938"});return await web.read()', 'Echo938');
    await run('await web.go("/second");return await web.read()', 'BetaTwo');
    const lease = runtime.webWindow.lease;
    runtime.close();
    runtime = start(lease);
    await run('return await web.open()', 'BetaTwo');
    await run(control + 'await web.click(find("NewPageProbe"));return await web.read()', '/popup');
    assert.deepEqual(seen.filter(path => path !== '/favicon.ico'), ['/first', '/second', '/popup']);
    console.log('独立后台网页打开、悬停及级联菜单、延迟按钮、右键选择、输入、导航、追问复用和新窗口链接通过，前台、指针和剪贴板未改变。');
  } finally {
    runtime?.close();
    if (pid) {
      try { process.kill(pid, 'SIGTERM'); } catch (e) { if (e.code !== 'ESRCH') throw e; }
    }
    server.closeAllConnections();
    server.close();
  }
}
