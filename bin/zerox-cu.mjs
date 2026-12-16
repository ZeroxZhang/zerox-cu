#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { clean } from '../src/model.mjs';
import { withDriver } from '../src/engine.mjs';
import { Recipes } from '../src/recipes.mjs';
import { httpUrl } from '../src/browser.mjs';

const help = [
  'zerox-cu 1.2.0  ·  DeepSeek Flash + Pi Agent + Cua Driver',
  '',
  '  zerox-cu web https://www.apple.com.cn "找到最新的 MacBook Pro，查看起售价"',
  '  zerox-cu desktop "打开计算器，计算 1234 × 5678"',
  '  zerox-cu doctor [--live]     检查本机，--live 另做一次无桌面内容的模型测试',
  '  zerox-cu tools               查看自动封装的工具',
  '',
  '  --thinking off|low|high|max  推理强度，默认 off',
  '  --max-turns N                自动多轮上限，默认 100',
  '  --timeout N                  总超时秒数，默认 1800',
  '  -v, --verbose                输出模型的 run_script 脚本，可能包含输入内容',
  '  -q, --quiet                  只输出最终结果',
  '',
  '默认 full access，任务内不逐步询问。目标窗口的截图和选取的内容会发送至 DeepSeek 官方 API。',
  '网页使用系统默认浏览器，可能沿用登录状态。按 Ctrl+C 停止。请只执行你信任的任务。',
].join('\n');

function positive(s, name, limit) {
  if (!/^[1-9]\d*$/.test(s) || Number(s) > limit) throw new Error(name + ' 应为 1 至 ' + limit + ' 的整数。');
  return Number(s);
}

export function parse(argv) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' },
    verbose: { type: 'boolean', short: 'v' }, quiet: { type: 'boolean', short: 'q' },
    thinking: { type: 'string', default: 'off' }, live: { type: 'boolean' },
    timeout: { type: 'string', default: '1800' }, 'max-turns': { type: 'string', default: '100' },
  } });
  if (values.version) return { mode: 'version' };
  const [mode, ...rest] = positionals;
  if (!mode || mode === 'help' || values.help) return { mode: 'help' };
  if (!['web', 'desktop', 'doctor', 'tools'].includes(mode)) throw new Error('未知命令，请查看 zerox-cu --help。');
  if (!['off', 'low', 'high', 'max'].includes(values.thinking)) throw new Error('--thinking 可选 off、low、high、max。');
  if (values.live && mode !== 'doctor') throw new Error('--live 仅用于 doctor。');
  if (['doctor', 'tools'].includes(mode) && rest.length) throw new Error('多余的参数，请查看 zerox-cu --help。');
  const url = mode === 'web' ? httpUrl(rest.shift()) : undefined;
  const task = rest.join(' ').trim();
  if (['web', 'desktop'].includes(mode) && !task) throw new Error('请输入任务。示例见 zerox-cu --help。');
  return { ...values, mode, url, task, timeout: positive(values.timeout, '--timeout', 86400),
    maxTurns: positive(values['max-turns'], '--max-turns', 2000) };
}

function printCheck(info, live) {
  const ok = v => v ? '已开启' : '未开启';
  console.log('Node ' + info.node + ' · Pi Agent / CodeMode 1.10.0 · ' + info.driver);
  console.log('DeepSeek 官方 ' + info.model + ' · 凭据来源 ' + info.source);
  console.log('辅助功能 ' + ok(info.accessibility) + ' · 屏幕录制 ' + ok(info.recording));
  console.log('PTC 自检通过 · 唯一入口 run_script');
  if (live) console.log('DeepSeek API 实测通过。');
  if (!info.accessibility || !info.recording) {
    console.log(info.accessibility ? '未授予屏幕录制权限，桌面和网页任务只能使用辅助功能树。' :
      '桌面和网页任务都需要辅助功能权限。请在系统设置中为 CuaDriver 开启。');
    process.exitCode = 2;
  }
}

export async function main(argv) {
  const opts = parse(argv);
  if (opts.mode === 'version') return console.log('zerox-cu 1.2.0');
  if (opts.mode === 'help') return console.log(help);
  if (opts.mode === 'tools') {
    const recipes = await new Recipes().load();
    const rows = recipes.list().map(x => x.id + '  ' + x.steps.join(' → ') + ' → 回读');
    return console.log(rows.join('\n') || '暂无工具。成功执行操作并回读界面后会自动封装。');
  }
  const log = msg => { if (!opts.quiet) console.error(clean(msg)); };
  const controller = new AbortController();
  const interrupt = () => controller.abort(new Error('已中止。'));
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    if (opts.mode !== 'doctor') log('zerox-cu · deepseek-flash · ' + opts.mode + ' · PTC · full access · Ctrl+C 停止');
    const r = await withDriver(opts, { signal: controller.signal, log });
    if (opts.mode === 'doctor') return printCheck(r, opts.live);
    log('完成 ' + r.turns + ' 轮 · ' + r.scripts + ' 段脚本 · ' + r.calls + ' 次 Cua 调用 · ' + r.images + ' 张截图');
    console.log(r.answer);
  } finally {
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(e => {
    console.error('zerox-cu · ' + clean(e.message));
    process.exitCode = 1;
  });
}
