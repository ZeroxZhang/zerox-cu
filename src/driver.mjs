import { execFile } from 'node:child_process';
import { chmod, mkdtemp, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { CodemodeSandbox } from '@earendil-works/pi-codemode';
import { env, guard, stopPrivate } from './lifetime.mjs';
import { McpClient, StdioTransport } from '@earendil-works/pi-mcp';
import { verifyDriver, findDriver } from './installation.mjs';
import pkg from '../package.json' with { type: 'json' };

const run = promisify(execFile);

// 每次运行使用私有 socket。只关闭本次启动的实例，不改变常驻服务或其他客户端的权限。
export class Driver {
  async start(signal, { fullAccess = true } = {}) {
    signal?.throwIfAborted();
    if (process.platform !== 'darwin') throw new Error('zerox-cu 需要 macOS。');
    // GUI 安装后可在同一进程里立即复检。启动和后续 MCP 调用使用同一份已验证的驱动。
    const app = findDriver();
    await verifyDriver(app, signal);
    this.app = app;
    this.dir = await mkdtemp('/private/tmp/zerox-cu-');
    await chmod(this.dir, 0o700);
    this.socket = join(this.dir, 'cua.sock');
    this.pidfile = join(this.dir, 'cua.pid');
    try {
      await run('/usr/bin/open', ['-n', '-g', '-a', app, '--args', 'serve',
        '--socket', this.socket, '--pid-file', this.pidfile,
        // --no-overlay 也会禁用窗口专用的虚拟指针。任务保留该能力，关闭移动动画并尽快隐藏。
        ...(fullAccess ? ['--permission-mode', 'unrestricted', '--dangerously-bypass-approvals',
          '--cursor-reduced-motion', 'on', '--glide-ms', '0', '--dwell-ms', '0', '--idle-hide-ms', '120'] : ['--no-overlay']),
        // 系统授权由 doctor/CLI 单独检查。这里停用重复的引导窗口，macOS 的实际授权不变。
        '--no-permissions-gate', '--no-automation-prompts'], { env, timeout: 12_000 });
      for (let i = 0; i < 100; i++) {
        if (await stat(this.socket).then(s => s.isSocket(), () => false)) break;
        if (i === 99) throw new Error('CuaDriver 未能启动专用服务。请检查 macOS 权限和 Cua Driver 版本。');
        await delay(i < 8 ? 28 : 130, undefined, { signal });
      }
      signal?.throwIfAborted();
      this.stopGuard = await guard(this.dir);
      await this.connect(signal);
      return this;
    } catch (e) {
      await this.close();
      throw e;
    }
  }

  async inspect(signal, prompt = false) {
    // 默认只读。只有用户点击「请求权限」或显式传入 CLI 参数才触发系统弹窗。
    const vm = new CodemodeSandbox({ timeoutMs: 12000, tools: [
      { name: 'check_permissions', execute: (_, ctx) => this.call('check_permissions', { prompt }, ctx.signal) },
    ] });
    try {
      const result = await vm.execute('return await tools.check_permissions({})', { signal });
      const info = result.value?.structuredContent;
      if (!result.ok || typeof info?.accessibility !== 'boolean' || typeof info.screen_recording !== 'boolean') {
        throw new Error('Cua Driver 暂未报告系统权限。' + (result.error?.message || result.value?.content?.[0]?.text || ''));
      }
      return { version: 'cua-driver ' + this.client.serverInfo.version, ...info };
    } finally {
      await vm.close();
    }
  }

  async connect(signal) {
    if (this.connecting) return this.connecting;
    this.connecting = this.openConnection(signal);
    try { await this.connecting; } finally { this.connecting = undefined; }
  }

  async openConnection(signal) {
    signal?.throwIfAborted();
    const transport = new StdioTransport({
      // 只使用本次由 App 启动的服务。原进程中断时不允许 MCP 自动另起实例接管同一 socket。
      command: join(this.app, 'Contents/MacOS/cua-driver'), args: ['mcp', '--embedded', '--socket', this.socket],
      env, inheritEnv: false, maxMessageBytes: 24 * 1024 ** 2,
    });
    const client = new McpClient({ name: 'zerox-cu', version: pkg.version, requestTimeoutMs: 30_000, connectTimeoutMs: 12_000 });
    this.client = client;
    await client.connect(transport);
    this.catalog = new Map((await client.listTools({ signal })).map(t => [t.name, t]));
  }

  async call(name, args, signal) {
    if (this.closed) throw new Error('Cua Driver 已关闭。');
    if (this.client?.connectionState !== 'connected') await this.connect(signal);
    if (!this.catalog.has(name)) throw new Error('驱动不支持 ' + name);
    return this.client.callTool(name, args, { signal });
  }

  async close() {
    if (!this.dir || this.closed) return;
    this.closed = true;
    await this.client?.close().catch(() => {});
    await stopPrivate(this.dir, this.app);
    this.stopGuard?.();
  }
}
