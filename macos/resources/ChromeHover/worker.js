// 只响应用户点选的一张标签，不注册内容脚本，也不接受网页或模型传入的调试命令。
const nativeHost = 'local.zerox_cu.hover';
let current;
const badge = (text, title) => Promise.all([
  chrome.action.setBadgeText({ text }), chrome.action.setTitle({ title }),
]);

async function stop(session, reason, detached = false) {
  if (!session || session !== current) return;
  current = null;
  clearTimeout(session.timer);
  session.port?.disconnect();
  if (session.attached && !detached) await chrome.debugger.detach(session.target).catch(() => {});
  if (!current) await badge(reason ? '!' : '', reason || '在当前标签页允许 zerox-cu 后台悬停');
}

async function hash(url) {
  const data = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
  return Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, '0')).join('');
}

// macOS 的网页区域包含滚动条，Chrome 的可视视口不包含。存在差值时，须由标签页本身
// 证实外框尺寸，并且只允许向可见内容发送事件。网页缩放时仍按 CSS 像素换算。
function insideViewport(outer, tabSize, visible, zoom, offset) {
  if (!Number.isFinite(visible) || visible <= 0 || offset >= visible * zoom) return false;
  const gap = outer - visible * zoom;
  if (Math.abs(gap) <= 2) return true;
  return Number.isFinite(tabSize) && Math.abs(tabSize - outer) <= 1 && gap > 0 && gap <= 24 * zoom + 2;
}

async function move(session, request) {
  const { target, windowId, url } = session;
  const { addressHash, bounds: [[left, top], [width, height]], page: [[px, py], [pw, ph]], point: [x, y] } = request;
  if (session !== current || addressHash !== await hash(url) ||
      ![left, top, width, height, px, py, pw, ph, x, y].every(Number.isFinite) ||
      px < left || py < top || px + pw > left + width || py + ph > top + height ||
      x < px || y < py || x >= px + pw || y >= py + ph) return 'mismatch';
  const [win, zoom, metrics] = await Promise.all([
    chrome.windows.get(windowId), chrome.tabs.getZoom(target.tabId),
    chrome.debugger.sendCommand(target, 'Page.getLayoutMetrics'),
  ]);
  const viewport = metrics.cssVisualViewport;
  // macOS 窗口和辅助功能树使用屏幕点，网页事件使用视口 CSS 像素。缩放、侧栏或工具条变化时拒绝猜测。
  if (win.state === 'minimized' || win.left !== left || win.top !== top || win.width !== width || win.height !== height ||
      !Number.isFinite(zoom) || zoom <= 0 || !viewport || viewport.scale !== 1) return 'mismatch';
  const tab = await chrome.tabs.get(target.tabId);
  if (current !== session || !tab.active || tab.windowId !== windowId || tab.url !== url || tab.pendingUrl || tab.status === 'loading' ||
      !insideViewport(pw, tab.width, viewport.clientWidth, zoom, x - px) ||
      !insideViewport(ph, tab.height, viewport.clientHeight, zoom, y - py) ||
      Date.now() >= session.expires) return 'mismatch';
  await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: (x - px) / zoom, y: (y - py) / zoom, button: 'none', buttons: 0, pointerType: 'mouse',
  });
  return 'sent';
}

async function toggle(tab) {
  if (current) return stop(current);
  if (!tab.active || !/^https?:\/\//.test(tab.url) || tab.pendingUrl || tab.status === 'loading' || tab.incognito) {
    return badge('!', '请在已加载完成的普通 HTTP(S) 标签页上点击');
  }
  const session = current = { target: { tabId: tab.id }, windowId: tab.windowId, url: tab.url,
    expires: Date.now() + 600000 };
  session.timer = setTimeout(() => stop(session), 600000);
  try {
    await chrome.debugger.attach(session.target, '1.3');
    if (current !== session) return chrome.debugger.detach(session.target).catch(() => {});
    session.attached = true;
    const port = session.port = chrome.runtime.connectNative(nativeHost);
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      stop(session, '连接已断开，请检查 zerox-cu 环境检查中的后台悬停设置');
    });
    port.onMessage.addListener(async request => {
      if (current !== session) return;
      if (request.ready === true) return badge('ON', '当前标签页已允许后台悬停，再点一次断开');
      const status = await move(session, request).catch(() => 'uncertain');
      if (current === session) port.postMessage({ status });
    });
  } catch { await stop(session, '无法连接这个标签页，请检查权限或关闭此页的开发者工具'); }
}

chrome.action.onClicked.addListener(toggle);
chrome.debugger.onDetach.addListener(target => {
  if (current && current.target.tabId === target.tabId) stop(current, undefined, true);
});
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  if (current?.windowId === windowId && current.target.tabId !== tabId) stop(current);
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (current?.target.tabId === tabId && (change.status === 'loading' || change.url)) stop(current);
});
chrome.tabs.onDetached.addListener(tabId => { if (current?.target.tabId === tabId) stop(current); });
chrome.tabs.onRemoved.addListener(tabId => { if (current?.target.tabId === tabId) stop(current); });
