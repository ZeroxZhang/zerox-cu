import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { backgroundArgs, InputCheck, windowHover } from '../src/input.mjs';

const worker = await readFile(new URL('../macos/resources/ChromeHover/worker.js', import.meta.url), 'utf8');
const url = 'https://example.org/one';
const target = { addressHash: createHash('sha256').update(url).digest('hex'),
  bounds: [[-1200, 30], [1000, 740]], page: [[-1200, 120], [1000, 650]], point: [-1000, 270] };

function setup() {
  const tab = { id: 7, windowId: 11, active: true, url };
  const win = { left: -1200, top: 30, width: 1000, height: 740 };
  const viewport = { clientWidth: 800, clientHeight: 520, scale: 1 };
  const events = {}, calls = [], replies = [];
  const on = name => ({ addListener: fn => { events[name] = fn; } });
  const port = { onDisconnect: on('disconnect'), onMessage: on('message'),
    postMessage: message => replies.push(message.status), disconnect: () => calls.push('close') };
  const chrome = {
    action: { onClicked: on('click'), setBadgeText() {}, setTitle() {} },
    tabs: { onActivated: on('activate'), onUpdated: on('update'), onDetached: on('move'), onRemoved: on('remove'),
      get: async () => tab, getZoom: async () => 1.25 },
    windows: { get: async () => win },
    runtime: { connectNative: () => port },
    debugger: { onDetach: on('cancel'), attach: async () => calls.push('attach'), detach: async () => calls.push('detach'),
      sendCommand: async ({ tabId }, method, data) => {
        assert.equal(tabId, tab.id);
        if (method === 'Page.getLayoutMetrics') return { cssVisualViewport: viewport };
        calls.push({ method, ...data });
      } },
  };
  runInNewContext(worker, { chrome, crypto, TextEncoder, clearTimeout() {},
    setTimeout(fn, ms) { assert.ok(ms <= 600000); events.expire = fn; } });
  return { tab, win, viewport, events, calls, replies };
}

test('后台扩展需要主动点选，只能给目标页发送不带按键的移动，考虑负坐标和缩放', async () => {
  const { tab, events, calls, replies } = setup();
  assert.deepEqual(calls, []);
  for (const invalid of [{ incognito: true }, { url: 'chrome://settings' }, { active: false }, { pendingUrl: url }, { status: 'loading' }]) {
    await events.click({ ...tab, ...invalid });
  }
  assert.deepEqual(calls, []);
  await events.click(tab);
  await events.message({ ...target, method: 'ignored', button: 'right', type: 'mousePressed' });
  assert.deepEqual(replies, ['sent']);
  assert.deepEqual(calls, ['attach', { method: 'Input.dispatchMouseEvent', type: 'mouseMoved', x: 160, y: 120,
    button: 'none', buttons: 0, pointerType: 'mouse' }]);
});

test('网址、标签、窗口、可见范围、工具栏或缩放不匹配时扩展不发送事件', async () => {
  const { tab, win, viewport, events, calls, replies } = setup();
  await events.click(tab);
  for (const request of [{ addressHash: 'wrong' }, { point: [-1000, 119] }, { point: [-200, 140] },
    { point: [NaN, 140] }, { page: [[-1200, 120], [800, 650]] }]) {
    await events.message({ ...target, ...request });
  }
  for (const [item, key, value] of [[tab, 'active', false], [tab, 'url', url + '?other'], [tab, 'windowId', 12],
    [win, 'top', 32], [win, 'state', 'minimized'], [viewport, 'scale', 1.3], [viewport, 'clientHeight', 510],
    [viewport, 'clientWidth', undefined], [tab, 'status', 'loading']]) {
    const old = item[key];
    item[key] = value;
    await events.message(target);
    item[key] = old;
  }
  assert.deepEqual(replies, Array(14).fill('mismatch'));
  assert.deepEqual(calls, ['attach']);
});

test('可见区域扣除滚动条后仍能按缩放定位，拒绝落在滚动条上或未经标签尺寸证实的差值', async () => {
  const { tab, viewport, events, calls, replies } = setup();
  Object.assign(tab, { width: 1000, height: 650 });
  Object.assign(viewport, { clientWidth: 794, clientHeight: 514 });
  await events.click(tab);
  await events.message(target);
  await events.message({ ...target, point: [-206, 260] });
  await events.message({ ...target, point: [-900, 766] });
  tab.width = 990;
  await events.message(target);
  tab.width = 1000;
  viewport.clientHeight = 480;
  await events.message(target);
  viewport.clientHeight = 530;
  await events.message(target);
  assert.deepEqual(replies, ['sent', 'mismatch', 'mismatch', 'mismatch', 'mismatch', 'mismatch']);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].x, 160);
  assert.equal(calls[1].y, 120);
});

test('切换标签、跳转、关闭、取消、超时或断线后旧连接失效', async () => {
  for (const stop of [e => e.activate({ windowId: 11, tabId: 8 }), e => e.update(7, { status: 'loading' }),
    e => e.update(7, { url: url + '#new' }), e => e.move(7), e => e.remove(7), e => e.cancel({ tabId: 7 }),
    e => e.expire(), e => e.disconnect(), e => e.click()]) {
    const { events, calls, replies, tab } = setup();
    await events.click(tab);
    events.activate({ windowId: 21, tabId: 8 });
    assert.deepEqual(calls, ['attach']);
    await stop(events);
    await events.message(target);
    assert.deepEqual(replies, []);
    assert.equal(calls[1], 'close');
    assert.ok(calls.every(c => typeof c === 'string'));
  }
});

test('模型不能伪造窗口悬停或指定扩展通道，未获辅助功能权限时没有替代输入', async () => {
  const win = { pid: 2147483646, window_id: 22 };
  assert.throws(() => backgroundArgs('window_hover', { ...win, ...target }), /仅允许后台操作/);
  const check = new InputCheck();
  const sent = [];
  check.request = async json => { sent.push(JSON.parse(json)); return 'permission'; };
  const result = await check.hover(backgroundArgs('window_hover', windowHover(win, { ...target, viaExtension: true })));
  assert.deepEqual(sent, [{ ...target, viaExtension: false, pid: win.pid, window: 22 }]);
  assert.equal(result.structuredContent.status, 'permission');
  check.request = async () => 'locked';
  const locked = await check.hover(backgroundArgs('window_hover', windowHover(win, target)));
  assert.equal(locked.structuredContent.degraded_reason, 'screen_locked');
});
