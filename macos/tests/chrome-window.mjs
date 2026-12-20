// 真机回归。只对独立临时配置启动的 Chrome 操作本机页面，不访问用户窗口或使用模型。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const source = pathToFileURL(resolve(process.argv[2] || '.', 'src') + '/');
const { Driver } = await import(new URL('driver.mjs', source));
const { CodeMode } = await import(new URL('codemode.mjs', source));
const { InputCheck } = await import(new URL('input.mjs', source));
const driver = new Driver();
const folder = await mkdtemp('/private/tmp/zerox-cu-chrome-');
const signal = AbortSignal.timeout(60000);
const browser = { bundle: 'com.google.Chrome', name: 'Google Chrome', pids: [] };
const path = '/shop/test/configure/' + 'a'.repeat(124);
let child, exited, runtime, firstRead, opens = 0, clicks = 0, loads = 0;
const server = createServer(async (req, res) => {
  if (req.url !== path) { res.writeHead(204).end(); return; }
  loads++;
  // 等第一次读取窗口后才开始计时，确保旧版的等待时间不足。
  while (!firstRead && !signal.aborted && !res.destroyed) await delay(100);
  if (signal.aborted || res.destroyed) return;
  await delay(5600);
  res.setHeader('Content-Type', 'text/html;charset=utf-8');
  res.end('<!DOCTYPE html><title>Local configurator</title><h1>LoadedOK</h1>' +
    '<button onclick="history.replaceState(null,\'\',\'/shop/test/configure/pending\');' +
    'this.textContent=\'Changing\';setTimeout(()=>{history.replaceState(null,\'\',\'/shop/test/configure/large\');' +
    'this.textContent=\'ConfirmedOK\'},2600)">SelectSize</button>');
});
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + path;
  await driver.start(signal);
  const permissions = await driver.inspect(signal);
  assert.ok(permissions.accessibility, '需要已授权的 CuaDriver');
  const isolated = {
    catalog: driver.catalog,
    async call(name, args, stop) {
      // 只替换启动方式，确保所有真实读取和点击都在测试进程内完成。
      if (name === 'launch_app') {
        assert.equal(++opens, 1);
        assert.deepEqual(args.urls, [url]);
        child = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          ['--user-data-dir=' + folder, '--no-first-run', '--no-default-browser-check',
            '--disable-background-networking', '--disable-extensions', '--new-window', url],
          { stdio: 'ignore', env: { HOME: process.env.HOME, PATH: '/usr/bin:/bin' } });
        exited = once(child, 'exit');
        return { structuredContent: { pid: child.pid, bundle_id: browser.bundle, windows: [] } };
      }
      assert.ok(['get_window_state', 'list_windows', 'click'].includes(name));
      assert.equal(args.pid, child.pid);
      assert.equal(child.exitCode, null);
      if (name === 'click') assert.equal(++clicks, 1);
      if (name === 'get_window_state') firstRead ??= Date.now();
      return driver.call(name, args, stop);
    },
  };
  runtime = new CodeMode({ driver: isolated, inputCheck: new InputCheck(), mode: 'web', fast: true, url,
    canSee: permissions.screen_recording, webOptions: { resolve: async () => browser } });
  const run = async (script, expected) => {
    const r = await runtime.execute(script, signal);
    assert.ok(!r.isError, r.content[0].text);
    assert.match(r.content[0].text, expected);
    assert.equal(runtime.webWindow.lease.pid, child.pid);
    assert.equal(runtime.pendingVerification, false);
    assert.equal(runtime.blocked, undefined);
  };
  await run('return await web.open()', /LoadedOK/);
  const elapsed = Date.now() - firstRead;
  assert.ok(elapsed >= 5600);
  await run('const s=await web.read();await web.click(s.actions.find(x=>x.includes("SelectSize")).split(" ")[0]);return web.read()', /Changing/);
  assert.ok(runtime.webWindow.lease.href.endsWith('/pending'));
  await delay(3100, undefined, { signal });
  await run('return web.read({query:"ConfirmedOK"})', /ConfirmedOK/);
  assert.ok(runtime.webWindow.lease.href.endsWith('/large'));
  assert.deepEqual([loads, opens, clicks], [1, 1, 1]);
  console.log('PASS Chrome 慢加载、连续改址、最终内容回读', { elapsed, loads, opens, clicks });
} finally {
  runtime?.close();
  if (child?.pid && child.exitCode == null) { child.kill('SIGTERM'); await exited; }
  await driver.close();
  server.closeAllConnections();
  server.close();
  await rm(folder, { recursive: true, force: true, maxRetries: 3 });
}
