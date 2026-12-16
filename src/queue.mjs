import { setTimeout as delay } from 'node:timers/promises';

const reads = new Set([
  'list_windows', 'list_apps', 'get_window_state', 'get_browser_state', 'get_screen_size',
  'get_guide', 'check_permissions', 'verify_state', 'zoom', 'get_cursor_position',
]);

export function isRead(name) {
  return reads.has(name);
}

// 同一窗口/标签的树读取也会使旧 token 过期。独立读最多四路，所有写入都是排他屏障。
export class ActionQueue {
  waiting = [];
  active = new Set();
  writing = false;
  constructor(width = 4) { this.width = width; }

  run(name, args, signal, fn) {
    const write = !isRead(name);
    const resource = args.tab_id ? 'tab.' + args.tab_id :
      args.window_id ? 'win.' + args.pid + '.' + args.window_id : name + '.' + (args.pid || '');
    return new Promise((resolve, reject) => {
      this.waiting.push({ write, resource, signal, fn, resolve, reject });
      this.pump();
    });
  }

  pump() {
    if (this.writing) return;
    for (let i = 0; i < this.waiting.length && this.active.size < this.width;) {
      const job = this.waiting[i];
      if (job.signal?.aborted) {
        this.waiting.splice(i, 1);
        job.reject(job.signal.reason);
        continue;
      }
      if (job.write && (this.active.size || i)) break;
      if (this.active.has(job.resource)) { i++; continue; }
      this.waiting.splice(i, 1);
      this.writing = job.write;
      this.active.add(job.resource);
      Promise.resolve().then(() => {
        job.signal?.throwIfAborted();
        return job.fn();
      }).then(job.resolve, job.reject).finally(() => {
        this.active.delete(job.resource);
        this.writing = false;
        this.pump();
      });
      if (job.write) break;
    }
  }
}

export function transient(error) {
  return /(?:\b(?:408|409|429|50[0234])\b|timeout|timed? ?out|temporar|connection (?:error|closed|reset)|ECONN|EPIPE|transport.*closed|stream.*(?:closed|ended|disconnect)|fetch failed|socket hang up|app_unresponsive|ax_app_launching|user_busy|overloaded)/i.test(error?.message ?? error);
}

export async function retryRead(name, fn, signal, notify, baseDelay = 280) {
  for (let n = 0; ; n++) {
    signal?.throwIfAborted();
    try { return await fn(); } catch (error) {
      if (!isRead(name) || n === 2 || !transient(error)) throw error;
      notify?.('重试只读操作 ' + name + ' (' + (n + 1) + '/2)');
      await delay(baseDelay * 2 ** n, undefined, { signal });
    }
  }
}
