import { lstat, mkdir } from 'node:fs/promises';
import { connect } from 'node:net';

// 每个 Chrome 进程最多有一个由用户临时开启的连接。未开启时不创建目录或监听端口。
export async function hoverSocket(pid, create = false) {
  if (!Number.isSafeInteger(pid) || pid <= 1) return;
  const dir = '/private/tmp/zerox-cu-hover-' + process.getuid();
  if (create) await mkdir(dir, { mode: 0o700, recursive: true });
  const owner = async path => {
    const entry = await lstat(path).catch(() => null);
    if (entry?.uid === process.getuid() && !(entry.mode & 0o077)) return entry;
  };
  if (!(await owner(dir))?.isDirectory()) return;
  const path = dir + '/window-' + pid + '.sock';
  if (create || (await owner(path))?.isSocket()) return path;
}

// 窗口编号只供本机消息进程核对。连接中断后无法确定事件是否送达，不能改走另一条路径重发。
export async function extensionHover(path, { window, addressHash, bounds, page, point }, signal) {
  signal?.throwIfAborted();
  const socket = connect({ path, signal });
  const failed = new Error('Chrome 后台悬停连接中断，无法核实是否送达。请先回读页面。');
  try {
    socket.setTimeout(2200, () => socket.destroy(failed));
    socket.end(JSON.stringify({ window, addressHash, bounds, page, point }));
    let result = '';
    for await (const chunk of socket) {
      result += chunk;
      if (result.length > 20) throw failed;
    }
    if (result === 'sent' || result === 'mismatch') return result;
    throw failed;
  } catch {
    signal?.throwIfAborted();
    throw failed;
  } finally { socket.destroy(); }
}
