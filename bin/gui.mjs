import { realpathSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parse } from './zerox-cu.mjs';
import { withDriver } from '../src/engine.mjs';
import { Recipes } from '../src/recipes.mjs';
import { eventStream, readThread } from '../src/ag-ui.mjs';
import { clean } from '../src/model.mjs';
import { installDriver } from '../src/installation.mjs';
import { validateTabs } from '../src/web-tabs.mjs';
import { httpUrl } from '../src/web-start.mjs';
import { readDelegation } from '../src/delegation.mjs';

// 单次运行使用私有管道。引擎没有监听端口，外部委派只经过 App 的本机接入层。
export function requestOptions(input) {
  if (input?.mode === 'doctor') return parse(['doctor', '--timeout', '75', ...(input.live === true ? ['--live'] : []),
    ...(input.requestPermissions === true ? ['--request-permissions'] : [])]);
  if (!['desktop', 'web'].includes(input?.mode) || typeof input.task !== 'string') throw new Error('任务类型或内容无效。');
  if (input.task.length > 32000) throw new Error('任务超过 32000 个字符，请拆分后执行。');
  if (input.mode === 'web' && input.url != null && typeof input.url !== 'string') throw new Error('起始网址格式无效。');
  const opts = parse(['--thinking', String(input.thinking ?? 'off'), '--timeout', String(input.timeout ?? 1800),
    '--max-turns', String(input.maxTurns ?? 100),
    ...(input.mode === 'web' ? ['--browser', String(input.browser ?? 'system')] : []), '--', input.mode, input.task]);
  if (opts.mode === 'web' && input.url?.trim()) opts.url = httpUrl(input.url);
  if (input.tabs != null) {
    if (opts.mode !== 'web' || opts.browser !== 'system' || opts.url) throw new Error('请只选择已打开的标签页或起始网址。');
    opts.tabs = validateTabs(input.tabs);
  }
  return opts;
}

export async function dispatch(input, signal, emit, execute = withDriver) {
  if (input?.mode === 'tabs' && !input.run) {
    const tabs = await execute({ mode: 'tabs', timeout: 30 }, { signal });
    emit({ type: 'tabs', tabs });
    return;
  }
  if (input?.mode === 'setup' && !input.run) {
    await installDriver({ signal, progress: message => emit({ type: 'phase', message }) });
    input = { ...input, mode: 'doctor', live: false, requestPermissions: false };
  }
  const thread = input.run && readThread(input.run);
  const opts = requestOptions(thread ? { ...input, task: thread.task } : input);
  opts.profile = input.profile ?? { provider: 'deepseek' };
  if (thread && opts.mode === 'doctor') throw new Error('任务不能触发环境设置。');
  if (thread) {
    opts.history = thread.history;
    opts.recovery = thread.recovery;
    if (thread.lease && (opts.mode !== 'web' || opts.tabs)) throw new Error('请选择上次的网页或重新选择标签页。');
    if (opts.mode === 'web') opts.resume = thread.lease;
  }
  if (input.delegation != null) {
    if (!thread || !input.profile?.provider || !input.profile?.model || !input.profile?.baseUrl) {
      throw new Error('委派任务缺少 App 当前模型。');
    }
    opts.delegation = readDelegation(input.delegation, opts);
    opts.expectedSource = input.expectedSource;
  }
  const key = typeof input.key === 'string' ? input.key.trim() : '';
  const auth = key ? { key, source: input.saved === true ? 'macOS 钥匙串' : '本次打开期间' } : undefined;
  const log = message => {
    // 不把脚本、参数、AX 树或底层异常原文作为进度日志发送给图形界面。
    if (/^(重试只读操作|已封装|已压缩|模型服务 HTTP|录屏未授权|恢复中断|任务已结束)/.test(message)) {
      emit({ type: 'notice', message: clean(message).slice(0, 300) });
    }
  };
  const checkpoint = thread ? data => emit({ type: 'checkpoint', ...data }) : undefined;
  const result = await execute(opts, { signal, emit, auth, log, checkpoint });
  if (opts.mode !== 'doctor') emit({ type: 'result', answer: clean(result.answer), ...(result.lease && { lease: result.lease }),
    turns: result.turns, count: result.calls, images: result.images,
    ...(opts.delegation && result.report && { modelUsed: result.modelUsed,
      reportJSON: JSON.stringify(result.report), reads: result.reads, actions: result.actions }) });
}

async function bridge() {
  const controller = new AbortController();
  const abort = () => controller.abort(new Error('已停止任务。'));
  process.once('SIGTERM', abort);
  process.once('SIGINT', abort);
  // 主窗口意外退出也必须停止继续操作。正常运行时窗口会始终保留输入管道。
  process.stdin.once('end', abort);
  process.stdout.on('error', abort);
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let emit = event => {
    if (process.stdout.writable) process.stdout.write(JSON.stringify(event) + '\n');
  };
  try {
    const row = await lines[Symbol.asyncIterator]().next();
    if (row.done || row.value.length > 512000) throw new Error('无法读取请求。');
    let input;
    try { input = JSON.parse(row.value); } catch { throw new Error('任务数据无效。'); }
    if (input?.run) emit = eventStream(readThread(input.run), emit);
    let final;
    await dispatch(input, controller.signal, event => {
      if (event.type === 'result') final = event;
      else emit(event);
    });
    if (input?.mode === 'tabs') return;
    // 模板浏览和模型请求相互独立。模板目录不可用不能把已完成的任务改成失败。
    const recipes = await new Recipes().load().catch(() => null);
    if (recipes) emit({ type: 'recipes', items: recipes.list() });
    if (final) emit(final);
  } catch (err) {
    emit({ type: 'error', message: clean(err.message).replace('调整 --max-turns', '在设置中调整轮数上限') });
    process.exitCode = 1;
  } finally {
    lines.close();
    process.stdin.destroy();
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await bridge();
}
