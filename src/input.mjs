import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { env } from './lifetime.mjs';
import { isRead } from './queue.mjs';
import { httpUrl } from './browser.mjs';
import { extensionHover, hoverSocket } from './chrome-hover.mjs';

const inputs = new Set(['click', 'double_click', 'right_click', 'scroll', 'move_cursor', 'drag',
  'press_key', 'hotkey', 'type_text', 'set_value', 'invoke_menu']);
const forbidden = '仅允许后台操作，不能切换前台、接管真实指针或发送全局按键。';
const exact = n => Number.isSafeInteger(n) && n > 0;
const object = item => item && typeof item === 'object' && !Array.isArray(item);
// 只有本机网页适配器能生成这个标记。模型提供的 JSON 不能构造 Symbol 或追加启动参数。
const chromeURL = Symbol('Chrome task window');
export const chromeWindow = url => ({ [chromeURL]: httpUrl(url) });
const webPoint = Symbol('Verified web hover');
export const windowHover = (w, request) => ({ ...w, [webPoint]: request });

function requireBackground(args) {
  if (!object(args) || (args.delivery_mode != null && args.delivery_mode !== 'background') ||
      args.foreground_fallback || args.foreground || args.locked_input ||
      (args.scope != null && args.scope !== 'window') || (args.target != null && args.target.kind !== 'window')) {
    throw new Error(forbidden);
  }
}

function stepArgs(step, parent, canSee) {
  requireBackground(step);
  const named = Object.keys(step).filter(k => inputs.has(k));
  const tool = step.tool ?? named[0];
  const { wait_for, expect, timeout_ms, ...fields } = step;
  if (!tool && !Object.keys(fields).length && (wait_for || expect)) return step;
  if (!inputs.has(tool) || tool === 'invoke_menu' || named.length > 1 || (step.tool && named.length)) {
    throw new Error('批处理中只能包含后台窗口输入和检查，不能启动应用或嵌套批处理。');
  }
  let args;
  if (named.length) {
    if (Object.keys(fields).length !== 1) throw new Error('批处理步骤中存在冲突的参数。');
    args = step[tool];
  } else if ('args' in fields) {
    if (Object.keys(fields).length !== 2) throw new Error('批处理步骤中存在冲突的参数。');
    args = step.args;
  } else {
    const { tool: _, ...inline } = fields;
    args = inline;
  }
  requireBackground(args);
  if (args.app != null || args.window != null || args.target != null ||
      (args.pid != null && args.pid !== parent.pid) || (args.window_id != null && args.window_id !== parent.window_id)) {
    throw new Error('批处理必须使用同一目标窗口。');
  }
  const target = tool === 'move_cursor' ? { target: { kind: 'window', pid: parent.pid, window_id: parent.window_id } } :
    { pid: parent.pid, window_id: parent.window_id };
  return { tool, args: backgroundArgs(tool, { ...args, ...target }, canSee), wait_for, expect, timeout_ms };
}

// 所有桌面、网页、screen、模板和批处理输入都经过此处。不能只依靠模型遵守提示词。
export function backgroundArgs(name, raw, canSee = true) {
  requireBackground(raw);
  if (isRead(name)) return raw;
  if (name === 'launch_app') {
    if (raw[chromeURL]) return { bundle_id: 'com.google.Chrome', creates_new_application_instance: true,
      additional_arguments: ['--new-window', raw[chromeURL]] };
    if (raw.additional_arguments || raw.webkit_inspector_port || raw.creates_new_application_instance) {
      throw new Error('后台启动只允许普通应用和打开目标，不接受额外启动参数。');
    }
    return raw;
  }
  if (!inputs.has(name) && name !== 'run_steps' && !(name === 'window_hover' && raw[webPoint])) throw new Error(forbidden);
  const args = { ...raw };
  const target = args.target ?? args;
  if (!exact(target.pid) || !exact(target.window_id) ||
      (args.pid != null && args.pid !== target.pid) || (args.window_id != null && args.window_id !== target.window_id) ||
      (name === 'move_cursor' && !args.target) || (name === 'run_steps' && (args.app || args.window || args.target))) {
    throw new Error('后台输入需要明确且一致的 pid 和 window_id。移动指针需使用窗口 target。');
  }
  if (!canSee && (name === 'drag' || name === 'move_cursor' || args.x != null || args.y != null || args.from_zoom)) {
    throw new Error('没有录屏权限，无法按图操作。请使用 AX element_token。');
  }
  if (name === 'run_steps') {
    if (!Array.isArray(args.steps) || !args.steps.length || args.steps.length > 64) throw new Error('run_steps 需要 1 到 64 个步骤。');
    args.steps = args.steps.map(step => stepArgs(step, args, canSee));
    args.foreground_fallback = false;
    if (args.observe != null) {
      const view = args.observe;
      requireBackground(view);
      if (view.screenshot_out_file || view.debug_image_out || (view.pid != null && view.pid !== args.pid) ||
          (view.window_id != null && view.window_id !== args.window_id)) throw new Error('只能在内存中回读当前窗口。');
      if (!canSee) args.observe = { ...view, include_screenshot: false };
    }
  }
  // set_value 通过 AX 控件写值，其 schema 没有 delivery_mode。
  if (name === 'set_value') delete args.delivery_mode;
  else args.delivery_mode = 'background';
  return args;
}

const helper = fileURLToPath(new URL('../../../Helpers/InputCheck', import.meta.url));
const source = fileURLToPath(new URL('../macos/resources/InputCheck.swift', import.meta.url));
const unavailable = '无法检查目标应用是否正由你操作，已停止输入。请重新检查安装。';
const busy = '你正在操作目标应用，已停止本次输入。请核对窗口后再继续。';

// 写入在 ActionQueue 内串行。助手只接收进程号或本机核对过的悬停位置，不记录按键、指针或窗口名。
export class InputCheck {
  async check(pid, signal) {
    if (!exact(pid)) throw new Error(unavailable);
    if (await this.request(String(pid), signal) !== 'idle') throw new Error(unavailable);
  }

  async hover(args, signal) {
    if (!args[webPoint]) throw new Error(forbidden);
    const socket = await hoverSocket(args.pid);
    const target = { ...args[webPoint], pid: args.pid, window: args.window_id, viaExtension: !!socket };
    let result;
    try { result = await this.request(JSON.stringify(target), signal); }
    catch (error) {
      if (error.message === busy) return { structuredContent: { refusal: { code: 'user_busy' } } };
      throw error;
    }
    if (result === 'locked') return { structuredContent: { degraded_reason: 'screen_locked' } };
    if (socket && result === 'ready') result = await extensionHover(socket, target, signal);
    if (!['sent', 'inactive', 'permission', 'changed', 'mismatch'].includes(result)) throw new Error(unavailable);
    return { structuredContent: { status: result } };
  }

  request(request, signal) {
    signal?.throwIfAborted();
    if (!this.child) {
      const bundled = existsSync(helper);
      const child = this.child = spawn(bundled ? helper : '/usr/bin/xcrun', bundled ? [] : ['swift', source],
        { env, stdio: ['pipe', 'pipe', 'ignore'] });
      const failed = () => { if (this.child === child) this.close(); };
      child.on('error', failed);
      child.stdin.on('error', failed);
      child.stdout.on('error', failed);
      child.once('exit', failed);
      this.lines = createInterface({ input: child.stdout });
      this.lines.on('line', line => {
        if (this.child === child) this.pending?.(line === 'busy' ? new Error(busy) : null, line);
      });
    }
    return new Promise((resolve, reject) => {
      const cancel = () => this.close(signal.reason);
      const timer = setTimeout(() => this.close(), existsSync(helper) ? 3000 : 30000);
      this.pending = (error, result) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        this.pending = undefined;
        if (error) reject(error);
        else resolve(result);
      };
      signal?.addEventListener('abort', cancel, { once: true });
      this.child.stdin.write(request + '\n');
    });
  }

  close(error = new Error(unavailable)) {
    const child = this.child;
    this.child = undefined;
    this.pending?.(error);
    this.lines?.close();
    child?.stdin.destroy();
    if (child && child.exitCode == null && !child.killed) child.kill();
  }
}
