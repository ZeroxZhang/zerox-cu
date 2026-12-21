// 只在测试浏览器的临时配置里注册打包的本机程序。额外的本机网址权限和自动触发只存在于测试副本。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { appendFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function prepareExtension(folder, engine, page) {
  const chrome = process.env.ZEROX_CU_CHROME_TEST;
  assert.ok(chrome?.endsWith('/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'));
  assert.equal(new URL(page).hostname, '127.0.0.1');
  const resources = resolve(engine, '..');
  const extension = folder + '/test-extension';
  await cp(resolve(resources, 'ChromeHover'), extension, { recursive: true });
  const manifest = JSON.parse(await readFile(extension + '/manifest.json'));
  const id = Array.from(createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex').slice(0, 32),
    h => String.fromCharCode(97 + parseInt(h, 16))).join('');
  manifest.host_permissions = ['http://127.0.0.1/*'];
  await writeFile(extension + '/manifest.json', JSON.stringify(manifest));
  await appendFile(extension + '/worker.js', `
    chrome.tabs.onUpdated.addListener(async (id, changes) => {
      if (changes.url !== ${JSON.stringify(page)} || current) return;
      await chrome.tabs.setZoom(id, 1.25);
      // 地址变化事件可能先于加载完成。只在本机目标页就绪后模拟用户点扩展图标。
      for (let i = 0; i < 20; i++) {
        const tab = await chrome.tabs.get(id);
        if (tab.url !== changes.url || current) return;
        if (tab.status === 'complete' && !tab.pendingUrl) {
          await toggle(tab);
          // 连接后再放入一扇与测试窗口完全重叠的窗口，模拟两扇窗口都已最大化。
          for (let j = 0; j < 60; j++) {
            if (await chrome.action.getBadgeText({}) === 'ON') {
              const { left, top, width, height } = await chrome.windows.get(tab.windowId);
              const bounds = { left, top, width, height };
              const other = await chrome.windows.create({ ...bounds, focused: false, url: 'about:blank' });
              await chrome.windows.update(other.id, bounds);
              return;
            }
            await new Promise(resolve => setTimeout(resolve, 100));
          }
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    });
  `);
  const hosts = folder + '/NativeMessagingHosts';
  await mkdir(hosts);
  await writeFile(hosts + '/local.zerox_cu.hover.json', JSON.stringify({
    name: 'local.zerox_cu.hover', type: 'stdio', description: 'zerox-cu test',
    path: resolve(resources, 'ChromeHoverHost'), allowed_origins: ['chrome-extension://' + id + '/'],
  }));
  return { chrome, flags: ['--disable-extensions-except=' + extension, '--load-extension=' + extension,
    '--use-mock-keychain', '--window-size=1120,800'] };
}

export async function checkExtension({ pid, window_id }, source, signal, driver, inputCheck) {
  const { hoverSocket, extensionHover } = await import(new URL('chrome-hover.mjs', source));
  for (let n = 0; n < 20 && !await hoverSocket(pid); n++) await delay(150, undefined, { signal });
  const socket = await hoverSocket(pid);
  assert.ok(socket, '测试扩展没有连接到本机程序');
  const result = await extensionHover(socket, { window: window_id, addressHash: '0'.repeat(64),
    bounds: [[0, 0], [1120, 800]], page: [[0, 100], [1120, 700]], point: [101, 110] }, signal);
  assert.equal(result, 'mismatch');
  const { windows } = (await driver.call('list_windows', { pid }, signal)).structuredContent;
  const main = windows.find(w => w.window_id === window_id);
  const other = windows.find(w => w.window_id !== window_id && w.layer === 0 &&
    ['x', 'y', 'width', 'height'].every(k => w.bounds[k] === main.bounds[k]));
  assert.ok(other, '需要两扇完全重叠的测试窗口');
  const request = inputCheck.request.bind(inputCheck);
  let tested = false;
  inputCheck.request = async (line, stop) => {
    const status = await request(line, stop);
    if (!tested && status === 'ready') {
      // 仅替换 macOS 窗口编号，保留真实标签页摘要、边界和坐标。本机程序应在投递前拒绝。
      const original = JSON.parse(line);
      assert.equal(original.window, window_id);
      assert.equal(await extensionHover(socket, { ...original, window: other.window_id }, stop), 'mismatch');
      tested = true;
    }
    return status;
  };
  const test = fileURLToPath(new URL('ChromeCover.swift', import.meta.url));
  const cover = spawn('/usr/bin/xcrun', ['swift', test, String(pid)], { stdio: ['pipe', 'pipe', 'inherit'], signal });
  const exit = once(cover, 'exit');
  const ready = await Promise.race([once(cover.stdout, 'data').then(([b]) => b.toString().trim()), exit]);
  assert.equal(ready, 'ready', '无法确认测试浏览器已在后台');
  return async () => {
    cover.stdin.end();
    const [code] = await exit;
    assert.equal(code, 0, '测试浏览器被激活或指针位置发生变化');
    assert.ok(tested, '未核实错窗口拦截');
  };
}
