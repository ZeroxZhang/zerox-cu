import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { env } from './lifetime.mjs';

const bundled = fileURLToPath(new URL('../../../Helpers/BrowserSupport', import.meta.url));
const installed = '/Applications/zerox-cu.app/Contents/Helpers/BrowserSupport';
const swift = fileURLToPath(new URL('../macos/resources/BrowserSupport.swift', import.meta.url));

// 正式应用使用包内辅助程序。独立运行源码时可以用同机安装的副本或 Command Line Tools。
async function support(args, signal, binary) {
  const executable = [bundled, installed].find(path => existsSync(path));
  const options = { env, signal, timeout: executable ? 7000 : 90000, encoding: 'buffer', maxBuffer: 12 * 1024 ** 2 };
  return new Promise((resolve, reject) => {
    const child = execFile(executable || '/usr/bin/xcrun', executable ? args : ['swift', swift, ...args],
      options, (error, stdout) => error ? reject(error) : resolve(stdout));
    child.stdin.on('error', () => {});
    child.stdin.end(binary);
  });
}

export async function defaultBrowser(url, signal) {
  const scheme = new URL(url).protocol.slice(0, -1);
  if (!['https', 'http'].includes(scheme)) throw new Error('仅支持 HTTP 或 HTTPS 网页。');
  try {
    const result = JSON.parse((await support(['resolve', scheme], signal)).toString());
    if (!result.name || !result.bundle || !Array.isArray(result.pids) || result.scheme !== scheme) throw new Error();
    return result;
  } catch {
    signal?.throwIfAborted();
    throw new Error('无法确认系统默认浏览器。请在 macOS 系统设置中检查默认网页浏览器。没有启动其他浏览器。');
  }
}

// 仅在任务窗口持续缺少 AXWebArea 时尝试。没有现有授权或辅助程序不可用时，仍由驱动核验网页。
export async function primeChrome(pid, signal) {
  try {
    const stop = AbortSignal.timeout(1800);
    await support(['chrome-role', String(pid)], signal ? AbortSignal.any([signal, stop]) : stop);
    return true;
  } catch {
    signal?.throwIfAborted();
    return false;
  }
}

export function pageRect(state, page) {
  const win = state.window_bounds;
  const area = page.frame;
  const width = state.screenshot_width, height = state.screenshot_height;
  if (state.screenshot_frame_valid === false || !win?.width || !win.height || !width || !height || !area) return;
  const xScale = width / win.width, yScale = height / win.height;
  if (Math.abs(xScale - yScale) > 0.02 || xScale <= 0 || yScale <= 0) return;
  const left = Math.ceil((area.x - win.x) * xScale), top = Math.ceil((area.y - win.y) * yScale);
  const right = Math.floor((area.x + area.w - win.x) * xScale);
  const bottom = Math.floor((area.y + area.h - win.y) * yScale);
  if (![left, right, top, bottom].every(Number.isSafeInteger) || right - left < 50 || bottom - top < 40 ||
    left < 0 || top < 0 || right > width || bottom > height) return;
  return { left, top, width: right - left, height: bottom - top, pixel_to_css_scale_x: 1, pixel_to_css_scale_y: 1 };
}

export async function cropPage(frame, state, rect, signal) {
  if (!frame?.data || !rect) return;
  const dimensions = [state.screenshot_width, state.screenshot_height, rect.left, rect.top, rect.width, rect.height];
  try {
    const data = await support(['crop', ...dimensions.map(String)], signal, Buffer.from(frame.data, 'base64'));
    if (data?.length) return { type: 'image', mimeType: 'image/jpeg', data: data.toString('base64') };
  } catch { signal?.throwIfAborted(); }
  // 无法证明裁剪边界时保留网页 AX 数据，不回退到含个人标签和工具栏的整窗图片。
}

export async function browserHandlers(signal) {
  try {
    const names = JSON.parse((await support(['handlers'], signal)).toString());
    return new Set(names.map(name => name.toLowerCase()));
  } catch {
    signal?.throwIfAborted();
    return new Set();
  }
}

export function browserLaunch(args, registered) {
  if (args.urls?.some?.(value => /^https?:\/\//i.test(value))) return true;
  // 名称或应用路径整段匹配，避免把名称以 edge、arc 等结尾的普通应用识别成浏览器。
  const title = String(args.name || '').trim().split('/').filter(Boolean).pop()?.replace(/\.app$/i, '') || '';
  if (registered?.has(title.toLowerCase()) || registered?.has(String(args.bundle_id || '').toLowerCase())) return true;
  const names = /^(?:(?:google\s*)?chrome|chromium|safari|firefox|(?:microsoft\s*)?edge|brave(?: browser)?|vivaldi|opera(?: gx)?|orion|comet|arc|dia|dola|zen(?: browser)?|duckduckgo|waterfox|librewolf|tor browser|browser|(?:谷歌|火狐|夸克|系统默认|默认)?浏览器)(?:\s*(?:beta|canary|nightly|developer edition|technology preview|dev|esr))?$/i;
  const bundles = /(?:^|\.)(?:chrome|chromium|safari(?:technologypreview)?|firefox|microsoftedge|brave|vivaldi|opera|orion|comet|arc|dia|dola|zen|browser|duckduckgo|waterfox|librewolf|torbrowser)(?:browser|beta|canary|nightly|dev)?(?:$|\.)/i;
  return names.test(title) || bundles.test(String(args.bundle_id || '')) || bundles.test(title) ||
    /^(?:company\.thebrowser\.(?:browser|dia)|org\.mozilla\.(?:nightly|firefoxdeveloperedition))$/i.test(args.bundle_id || '');
}
