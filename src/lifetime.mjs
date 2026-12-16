import { execFile, spawn } from 'node:child_process';
import { lstat, readFile, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { findDriver, verifyDriver } from './installation.mjs';

export const env = Object.fromEntries(['HOME', 'PATH', 'USER', 'LOGNAME', 'TMPDIR', 'LANG', 'LC_ALL', '__CF_USER_TEXT_ENCODING']
  .filter(k => process.env[k]).map(k => [k, process.env[k]]));
const file = fileURLToPath(import.meta.url);
const run = promisify(execFile);

export async function stopPrivate(dir, app) {
  if (!/^\/private\/tmp\/zerox-cu-[a-zA-Z0-9]{6}$/.test(dir)) throw new Error('专用目录无效。');
  const info = await lstat(dir).catch(() => null);
  if (!info) return;
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) throw new Error('拒绝清理非本次用户的私有目录。');
  const pidfile = join(dir, 'cua.pid');
  const socket = join(dir, 'cua.sock');
  const pid = (await readFile(pidfile, 'utf8').catch(() => '')).trim();
  if ((await lstat(socket).catch(() => null))?.isSocket()) {
    if (!/^[1-9]\d*$/.test(pid)) throw new Error('没有有效的驱动进程编号，未停止其他实例。');
    if (!app) {
      app = findDriver();
      await verifyDriver(app);
    }
    const executable = join(app, 'Contents/MacOS/cua-driver');
    const args = ['stop', '--socket', socket, '--expected-pid', pid];
    try { await run(executable, args, { env, timeout: 8000 }); } catch {
      if (await lstat(socket).catch(() => null)) throw new Error('驱动尚未退出，可执行 cua-driver ' + args.join(' '));
    }
  }
  for (const name of [pidfile, socket, socket + '.lock']) {
    await unlink(name).catch(e => { if (e.code !== 'ENOENT') throw e; });
  }
  await rmdir(dir).catch(e => { if (e.code !== 'ENOENT') throw e; });
}

// macOS 通过 LaunchServices 启动的 .app 不随 CLI 一同退出。
// 这个进程只在父进程存在时等待；管道意外关闭时回收本次驱动，没有定时任务或登录项。
export async function guard(dir) {
  const child = spawn(process.execPath, [file, dir], { env, stdio: ['pipe', 'ignore', 'ignore'], detached: true });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  child.stdin.on('error', () => {});
  child.stdin.unref();
  child.unref();
  return () => child.stdin.end('closed');
}

if (process.argv[1] === file) {
  process.stdin.setEncoding('utf8');
  let msg = '';
  for await (const chunk of process.stdin) msg += chunk;
  if (msg !== 'closed') {
    await delay(250);
    await stopPrivate(process.argv[2]);
  }
}
