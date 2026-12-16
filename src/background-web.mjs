import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { env } from './lifetime.mjs';
import { httpUrl } from './browser.mjs';

const bundled = fileURLToPath(new URL('../../../Helpers/BackgroundWeb', import.meta.url));
const source = fileURLToPath(new URL('../macos/resources/BackgroundWeb.swift', import.meta.url));
export const backgroundBundle = 'local.flash-cu.mac.background-web';
export const backgroundTitle = 'zerox-cu · 独立后台窗口';

// 只接收一次窗口标识，后续操作仍走与浏览器相同的 Cua 窗口校验和输入保护。
// 加载成功后保留窗口供用户查看和追问，关窗即退出，没有监听端口或常驻服务。
export async function openBackgroundWindow(url, signal) {
  signal?.throwIfAborted();
  const address = httpUrl(url);
  const ready = existsSync(bundled);
  const child = spawn(ready ? bundled : '/usr/bin/xcrun', ready ? [] : ['swift', source],
    { env, detached: true, stdio: ['pipe', 'pipe', 'ignore'] });
  return new Promise((resolve, reject) => {
    let complete = false;
    const fail = () => finish(new Error('独立后台窗口未能载入页面，请检查网址、网络或重新安装应用。'));
    const cancel = () => finish(signal.reason);
    const timer = setTimeout(fail, 40000);
    function finish(error, target) {
      if (complete) return;
      complete = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      child.stdin.destroy();
      child.stdout.destroy();
      child.unref();
      if (error) {
        if (!child.killed && child.exitCode == null) child.kill();
        reject(error);
      } else resolve(target);
    }
    let reply = '';
    child.on('error', fail);
    child.once('exit', fail);
    child.stdin.on('error', fail);
    child.stdout.on('error', fail);
    child.stdout.on('data', chunk => {
      reply += chunk;
      if (reply.length > 512) return fail();
      if (!reply.includes('\n')) return;
      try {
        const { pid, window_id } = JSON.parse(reply);
        if (pid !== child.pid || !Number.isSafeInteger(window_id) || window_id <= 0) return fail();
        finish(null, { pid, window_id });
      } catch { fail(); }
    });
    signal?.addEventListener('abort', cancel, { once: true });
    child.stdin.end(address + '\n');
  });
}
