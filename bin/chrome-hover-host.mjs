import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { hoverSocket } from '../src/chrome-hover.mjs';

// Chrome 原生消息专用入口。使用父进程号绑定浏览器，不从网页或任务参数获取路径。
if (process.argv[2] !== 'chrome-extension://blfiffgnogajjpjacajgphglckgnhdni/') process.exit(1);
process.umask(0o077);
const pid = process.ppid;
// 每次主动点选都会启动一个新进程。绑定当时的 macOS 窗口，扩展另行核对 Chrome 标签、网址和视口。
const helper = fileURLToPath(new URL('../../../Helpers/InputCheck', import.meta.url));
let boundWindow;
try {
  boundWindow = Number(execFileSync(helper, ['--chrome-window', String(pid)],
    { timeout: 2500, maxBuffer: 64, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
} catch { process.exit(1); }
if (!Number.isSafeInteger(boundWindow) || boundWindow < 1 || process.ppid !== pid) process.exit(1);
const path = await hoverSocket(pid, true);
if (!path) process.exit(1);
let pending;
function post(message) {
  const body = Buffer.from(JSON.stringify(message));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  process.stdout.write(Buffer.concat([size, body]));
}

// 一问一答。遇到超时或损坏的消息就结束本次连接，避免把上次结果交给下一次操作。
const server = createServer({ allowHalfOpen: true }, socket => {
  socket.on('error', () => {});
  socket.setTimeout(1800, () => pending === socket ? close() : socket.destroy());
  let data = '';
  socket.on('data', chunk => {
    data += chunk;
    if (data.length > 1024) socket.destroy();
  });
  socket.on('end', () => {
    if (pending || socket.destroyed) return socket.destroy();
    try {
      const { window, addressHash, bounds, page, point } = JSON.parse(data);
      if (window !== boundWindow) return socket.end('mismatch');
      if (!/^[a-f0-9]{64}$/.test(addressHash) || ![bounds, page].every(rect => Array.isArray(rect) &&
          rect.length === 2 && rect.every(pair)) || !pair(point)) return socket.destroy();
      pending = socket;
      post({ addressHash, bounds, page, point });
    } catch { socket.destroy(); }
  });
});
const pair = a => Array.isArray(a) && a.length === 2 && a.every(Number.isFinite);
function close() {
  pending?.destroy();
  server.close();
  process.stdin.destroy();
}
server.once('error', close);
process.on('SIGTERM', close);
process.stdout.on('error', close);
process.stdin.on('end', close);
process.stdin.on('error', close);
let buffer = Buffer.alloc(0);
process.stdin.on('data', chunk => {
  buffer = Buffer.concat([buffer, chunk]);
  if (!pending || buffer.length > 256) return close();
  if (buffer.length < 4) return;
  const length = buffer.readUInt32LE(0);
  if (length > 252 || length + 4 < buffer.length) return close();
  if (buffer.length < length + 4) return;
  try {
    const { status } = JSON.parse(buffer.subarray(4).toString());
    if (status !== 'sent' && status !== 'mismatch') return close();
    buffer = Buffer.alloc(0);
    pending.end(status);
    pending = undefined;
  } catch { close(); }
});
server.listen(path, () => post({ ready: true }));
