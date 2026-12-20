#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { realpathSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { httpUrl } from '../src/browser.mjs';
import { installDriver } from '../src/installation.mjs';
import { environmentProfile, modelProfile } from '../src/profile.mjs';
import pkg from '../package.json' with { type: 'json' };

const help = [
  'zerox-cu ' + pkg.version + '  ·  Pi Agent + Cua Driver',
  '',
  '  zerox-cu web "在 Apple 中国官网查找最新的 MacBook Pro，查看起售价"',
  '  zerox-cu web https://www.apple.com.cn "查看 MacBook Pro 起售价"',
  '  zerox-cu desktop "打开计算器，计算 1234 × 5678"',
  '  zerox-cu mcp [--app /绝对路径/zerox-cu.app]  通过本机 App 提供 stdio MCP 服务',
  '  zerox-cu mcp-config codex|trae|antigravity|grok|deepseek [--app /绝对路径/zerox-cu.app]',
  '                               输出接入片段，不修改其他 Agent 的配置',
  '  zerox-cu setup               安装并验证缺失的 Cua Driver，不覆盖已有应用',
  '  zerox-cu doctor [--json]     分别检查系统、引擎、驱动、权限和模型配置',
  '    --live                     测试图片输入和工具调用，不发送桌面内容',
  '    --request-permissions      让 CuaDriver 请求缺少的系统权限',
  '  zerox-cu tools               查看网页和桌面右键等内置操作，以及自动保存的模板',
  '',
  '  --provider deepseek|openai|openrouter|custom    默认 DeepSeek V4.1 Flash',
  '  --provider openrouter [--model 厂商/模型]    使用 OPENROUTER_API_KEY，默认 deepseek/deepseek-v4.1-flash',
  '  --base-url URL --model ID    自定义 OpenAI 兼容服务，使用 ZEROX_CU_API_KEY',
  '  --browser system|isolated    网页默认使用系统浏览器，isolated 使用独立后台窗口',
  '  --thinking off|low|high|max  推理强度，默认 off',
  '  --max-turns N                自动多轮上限，默认 100',
  '  --timeout N                  总超时秒数，默认 1800',
  '  -v, --verbose                输出模型的 run_script 脚本，可能包含输入内容',
  '  -q, --quiet                  只输出最终结果',
  '',
  '只使用后台窗口输入。任务内不逐步询问，任务和目标窗口内容可能发送至所选模型服务。',
  '起始网址选填。未指定时优先使用任务中的链接，也可能用 Bing 搜索公开关键词。',
  '默认浏览器可能沿用登录状态或自行到前台。独立窗口不共享登录状态。按 Ctrl+C 停止。',
].join('\n');

function positive(s, name, limit) {
  if (!/^[1-9]\d*$/.test(s) || Number(s) > limit) throw new Error(name + ' 应为 1 至 ' + limit + ' 的整数。');
  return Number(s);
}

export function parse(argv) {
  if (argv[0] === 'mcp' || argv[0] === 'mcp-config') {
    const [mode, ...rest] = argv;
    const opts = { mode };
    if (mode === 'mcp-config') {
      opts.client = rest.shift();
      if (!['codex', 'trae', 'antigravity', 'grok', 'deepseek'].includes(opts.client)) {
        throw new Error('请选择 codex、trae、antigravity、grok 或 deepseek。');
      }
      if (rest[0] === '--pairing-template') { rest.shift(); opts.paired = true; }
    }
    if (rest.length === 0) return opts;
    if (rest.length === 2 && rest[0] === '--app' && isAbsolute(rest[1]) && rest[1].endsWith('.app')) {
      return { ...opts, app: rest[1] };
    }
    throw new Error('MCP 仅接受 --app 和应用的绝对路径，不接受模型、密钥或任务参数。');
  }
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' },
    verbose: { type: 'boolean', short: 'v' }, quiet: { type: 'boolean', short: 'q' },
    thinking: { type: 'string', default: 'off' }, live: { type: 'boolean' },
    json: { type: 'boolean' }, 'request-permissions': { type: 'boolean' },
    provider: { type: 'string' }, model: { type: 'string' }, 'base-url': { type: 'string' },
    browser: { type: 'string' },
    timeout: { type: 'string', default: '1800' }, 'max-turns': { type: 'string', default: '100' },
  } });
  if (values.version) return { mode: 'version' };
  const [mode, ...rest] = positionals;
  if (!mode || mode === 'help' || values.help) return { mode: 'help' };
  if (!['web', 'desktop', 'doctor', 'tools', 'setup'].includes(mode)) throw new Error('未知命令，请查看 zerox-cu --help。');
  if (!['off', 'low', 'high', 'max'].includes(values.thinking)) throw new Error('--thinking 可选 off、low、high、max。');
  if (values.browser != null && (mode !== 'web' || !['system', 'isolated'].includes(values.browser))) {
    throw new Error('仅网页任务支持 --browser system 或 --browser isolated。');
  }
  if (mode === 'web') values.browser ??= 'system';
  if ((values.live || values.json || values['request-permissions']) && mode !== 'doctor') {
    throw new Error('--live、--json 和 --request-permissions 仅用于 doctor。');
  }
  if (['doctor', 'tools', 'setup'].includes(mode) && rest.length) throw new Error('多余的参数，请查看 zerox-cu --help。');
  // 显式协议或 Markdown 链接仍按旧格式校验，普通的多词任务无需用引号包住。
  const hasAddress = mode === 'web' && rest.length > 1 && /^(?:[a-z][a-z0-9+.-]*:|\[[^\]]+\]\()/i.test(rest[0].trim());
  const url = hasAddress ? httpUrl(rest.shift()) : undefined;
  const task = rest.join(' ').trim();
  if (['web', 'desktop'].includes(mode) && !task) throw new Error('请输入任务。示例见 zerox-cu --help。');
  return { ...values, mode, url, task, timeout: positive(values.timeout, '--timeout', 86400),
    requestPermissions: values['request-permissions'], maxTurns: positive(values['max-turns'], '--max-turns', 2000) };
}

export function cliProfile(opts, env = process.env) {
  const fallback = environmentProfile(env);
  const provider = opts.provider ?? (opts['base-url'] ? 'custom' : fallback.provider);
  const same = provider === fallback.provider;
  return { provider, model: opts.model ?? (same ? fallback.model : undefined),
    baseUrl: opts['base-url'] ?? (same ? fallback.baseUrl : undefined) };
}

function printCheck(info) {
  const ok = v => v == null ? '无法检查' : v ? '已开启' : '未开启';
  console.log('macOS ' + (info.macOS || '未知') + ' · ' + info.arch + ' · Node ' + info.node +
    ' · Pi Agent / CodeMode ' + (info.sandbox ? '沙箱自检通过' : '自检失败'));
  if (info.helpers) console.log('后台输入、浏览器和读屏辅助程序 · ' + (info.helpers === 'bundled' ? '内置' : 'Swift 源码'));
  console.log('Cua Driver · ' + (info.driver || '不可用') + (info.driverPath ? ' · ' + info.driverPath : ''));
  console.log('辅助功能 ' + ok(info.accessibility) + ' · 屏幕录制 ' + ok(info.recording));
  console.log('模型 ' + (info.model || '未配置') + ' · 凭据来源 ' + (info.source || '未配置'));
  for (const message of [info.localError, info.driverError, info.modelError, info.apiError]) if (message) console.log(message);
  if (info.connected) console.log('图片输入和工具调用测试通过。');
  if (info.accessibility === false || info.recording === false) {
    console.log('请运行 zerox-cu doctor --request-permissions，或在「系统设置 → 隐私与安全性」中为 CuaDriver 开启缺少的权限。');
    if (info.accessibility === true) console.log('未开启录屏时只能使用辅助功能树。');
  }
}

export function findApp(explicit) {
  const versioned = 'zerox-cu-' + pkg.version + '.app';
  const bundled = fileURLToPath(new URL('../../../../', import.meta.url)).replace(/\/$/, '');
  const candidates = explicit ? [explicit] : [bundled, join(homedir(), 'Applications', versioned),
    join(homedir(), 'Applications/zerox-cu.app'), '/Applications/zerox-cu.app',
    fileURLToPath(new URL('../build/zerox-cu.app', import.meta.url))];
  for (const app of candidates) {
    if (!app.endsWith('.app')) continue;
    try {
      const plist = join(app, 'Contents/Info.plist');
      const read = name => execFileSync('/usr/bin/plutil', ['-extract', name, 'raw', '-o', '-', plist],
        { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', timeout: 3000 }).trim();
      if (read('CFBundleIdentifier') === 'local.flash-cu.mac' && read('CFBundleShortVersionString') === pkg.version &&
          read('CFBundleExecutable') === 'zerox-cu') return join(realpathSync(app), 'Contents/MacOS/zerox-cu');
    } catch { /* 只尝试这一版本，不退回普通 CLI。 */ }
  }
  throw new Error('未找到 zerox-cu ' + pkg.version + ' App，请用 mcp --app 指定已安装的绝对路径。');
}

// 只生成片段。客户端直接使用 App 的原生 stdio 入口，不依赖外部 Node 或 PATH。
export function mcpConfig(client, command, paired = false) {
  if (!isAbsolute(command) || /[\u0000-\u001f\u007f]/.test(command)) throw new Error('无效的应用路径。');
  const server = { command, args: ['mcp'] };
  // 只有 App 中主动复制免确认配置才会签发配对码，命令行只能生成占位符。
  const value = '__ZEROX_CU_PAIRING__';
  if (paired) server.env = { ZEROX_CU_PAIRING: value };
  const path = JSON.stringify(command);
  if (client === 'codex') return '[mcp_servers.zerox_cu]\ncommand = ' + path + '\nargs = ["mcp"]' +
    (paired ? '\nenv = { ZEROX_CU_PAIRING = "' + value + '" }' : '');
  // profile 的 cordis.patch.yml 需要 insert。裸 id 只更新已有插件，首次接入不会挂载。
  if (client === 'deepseek') return [
    '- insert:', '    - id: mcp-zerox-cu', "      name: '@deepseek-ai/dsh-mcp-client'", '      config:',
    '        serverName: zerox_cu', '        transport: stdio', '        command: ' + path, '        args: ["mcp"]',
    ...(paired ? ['        env:', '          ZEROX_CU_PAIRING: "' + value + '"'] : []),
  ].join('\n');
  if (client === 'grok') server.type = 'stdio';
  else if (!['trae', 'antigravity'].includes(client)) throw new Error('未知客户端。');
  return JSON.stringify({ mcpServers: { zerox_cu: server } }, null, 2);
}

async function runMCP(app) {
  const executable = findApp(app);
  const child = spawn(executable, ['mcp'], { stdio: 'inherit',
    env: { HOME: homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: process.env.LANG,
      ZEROX_CU_PAIRING: process.env.ZEROX_CU_PAIRING } });
  const stop = () => child.kill('SIGTERM');
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', code => { process.exitCode = code ?? 1; resolve(); });
    });
  } finally {
    process.removeListener('SIGTERM', stop);
    process.removeListener('SIGINT', stop);
  }
}

export async function main(argv) {
  const opts = parse(argv);
  if (opts.mode === 'mcp') return runMCP(opts.app);
  if (opts.mode === 'mcp-config') return console.log(mcpConfig(opts.client, findApp(opts.app), opts.paired));
  if (opts.mode === 'version') return console.log('zerox-cu ' + pkg.version);
  if (opts.mode === 'help') return console.log(help);
  const started = performance.now();
  const controller = new AbortController();
  const interrupt = () => controller.abort(new Error('已中止。'));
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    if (opts.mode === 'setup') {
      const result = await installDriver({ signal: controller.signal, progress: console.error });
      return console.log('Cua Driver ' + result.version + ' 已就绪 · ' + result.path);
    }
    if (opts.mode === 'tools') {
      const { Recipes } = await import('../src/recipes.mjs');
      const recipes = await new Recipes().load();
      const rows = recipes.list().map(x => x.id + '  ' + x.steps.join(' → ') + ' → 回读');
      return console.log(rows.join('\n') || '暂无工具。成功执行操作并回读界面后会自动封装。');
    }
    const { withDriver } = await import('../src/engine.mjs');
    const { clean } = await import('../src/model.mjs');
    const log = msg => { if (!opts.quiet && !opts.json) console.error(clean(msg)); };
    opts.profile = cliProfile(opts);
    if (opts.mode !== 'doctor') {
      const profile = modelProfile(opts.profile);
      log('zerox-cu · ' + profile.model + ' · ' + new URL(profile.baseUrl).host + ' · ' + opts.mode + ' · 后台操作 · 完全访问 · Ctrl+C 停止');
      if (opts.mode === 'web') log(opts.browser === 'isolated' ? '独立后台窗口 · 登录状态与系统浏览器隔离' :
        '系统默认浏览器 · 可能沿用现有登录状态，打开新窗口时浏览器可能自行切到前台。');
    }
    const r = await withDriver(opts, { signal: controller.signal, log });
    if (opts.mode === 'doctor') {
      const { healthStatus } = await import('../src/health.mjs');
      process.exitCode = healthStatus(r);
      return opts.json ? console.log(JSON.stringify(r)) : printCheck(r);
    }
    log('完成 ' + r.turns + ' 轮 · ' + r.scripts + ' 段脚本 · ' + r.calls + ' 次 Cua 调用 · ' + r.images + ' 张截图');
    console.log(r.answer);
  } finally {
    if (!opts.quiet && (opts.mode === 'web' || opts.mode === 'desktop')) {
      console.error('总用时 ' + ((performance.now() - started) / 1000).toFixed(1) + ' 秒');
    }
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(async e => {
    if (e.code === 'ERR_MODULE_NOT_FOUND') console.error('缺少引擎依赖，请在项目根目录运行 bash macos/install.sh 或 npm ci --ignore-scripts。');
    else {
      const { clean } = await import('../src/model.mjs').catch(() => ({ clean: () => '请检查参数和安装环境。' }));
      console.error('zerox-cu · ' + clean(e.message));
    }
    process.exitCode = 1;
  });
}
