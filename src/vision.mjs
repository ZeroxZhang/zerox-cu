import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { env } from './lifetime.mjs';

const bundled = fileURLToPath(new URL('../../../Helpers/ScreenReader', import.meta.url));
const installed = '/Applications/zerox-cu.app/Contents/Helpers/ScreenReader';
const swift = fileURLToPath(new URL('../macos/resources/ScreenReader.swift', import.meta.url));
const invalid = '本机图像分析暂不可用，已停止批量操作。请查看当前截图后继续。';

// 一个任务最多一个按需启动的 Vision 进程。只传内存里的目标窗口图像，子进程不继承 API Key。
export class VisionReader {
  constructor(binary = [bundled, installed].find(path => existsSync(path))) { this.binary = binary; }

  analyze(frame, ocr, signal) {
    signal?.throwIfAborted();
    if (this.failed || !frame?.data) throw new Error(invalid);
    if (this.job) throw new Error('同一窗口的分析需要依次 await。');
    if (!this.child) {
      const child = this.child = spawn(this.binary || '/usr/bin/xcrun', this.binary ? [] : ['swift', swift],
        { env, stdio: ['pipe', 'pipe', 'ignore'] });
      this.lines = createInterface({ input: child.stdout });
      const stop = () => { if (this.child === child) this.close(); };
      child.on('error', stop);
      child.stdin.on('error', stop);
      child.once('exit', stop);
      this.lines.on('error', stop);
      this.lines.on('line', line => {
        if (this.child !== child || !this.job) return;
        try {
          const data = JSON.parse(line);
          const grid = Buffer.from(data.grid, 'base64');
          if (grid.length !== 32 * 48 || !data.width || !data.height || (this.job.ocr && !Array.isArray(data.lines))) {
            throw new Error(invalid);
          }
          this.job.finish(null, { ...data, grid });
        } catch { stop(); }
      });
    }
    return new Promise((resolve, reject) => {
      const abort = () => this.close(signal.reason);
      const timer = setTimeout(() => this.close(), ocr ? 5500 : 2400);
      this.job = { ocr, finish: (err, value) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        this.job = undefined;
        if (err) reject(err);
        else resolve(value);
      } };
      signal?.addEventListener('abort', abort, { once: true });
      this.child.stdin.write((ocr ? 't' : 'g') + frame.data + '\n');
    });
  }

  close(error = new Error(invalid)) {
    const child = this.child;
    this.child = undefined;
    this.failed = true;
    this.job?.finish(error);
    this.lines?.close();
    child?.stdin.destroy();
    if (child && child.exitCode == null && !child.killed) child.kill();
  }
}
