// 使用本机 Codex app-server 的真实 MCP 客户端。默认只做发现和状态检查。
// --live 使用 App 的模型和测试窗口，可能产生 API 费用。--automatic 断言配对后全程不弹确认框。
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import pkg from '../../package.json' with { type: 'json' };
import { mcpConfig } from '../../bin/zerox-cu.mjs';

const app = resolve(process.argv[2]);
const registered = process.argv.includes('--registered');
const command = app + '/Contents/MacOS/zerox-cu';
if (registered) {
  assert.ok(!process.argv.includes('--fixture') && !process.argv.includes('--virtual'));
  const entry = JSON.parse(execFileSync('codex', ['mcp', 'get', 'zerox_cu', '--json'], { encoding: 'utf8' }));
  assert.equal(entry.enabled, true);
  assert.equal(entry.transport.command, command);
  assert.deepEqual(entry.transport.args, ['mcp']);
}
const home = mkdtempSync(join(tmpdir(), 'zerox-cu-codex-'));
const virtual = process.argv.includes('--virtual');
const isolated = virtual || process.argv.includes('--fixture');
const pairing = isolated ? 'zcu_pair_' + randomBytes(32).toString('hex') : '';
if (!registered) {
  const config = mcpConfig('codex', command, isolated).replace('__ZEROX_CU_PAIRING__', pairing);
  writeFileSync(join(home, 'config.toml'), config + '\n', { mode: 0o600 });
}
const child = spawn('codex', ['app-server'], {
  env: registered ? process.env : { ...process.env, CODEX_HOME: home }, cwd: home, stdio: ['pipe', 'pipe', 'pipe'],
});
const requests = new Map();
let number = 0;
let threadId;
let fixture, rows, target, marker;
async function startHost() {
  const env = Object.fromEntries(['HOME', 'PATH', 'TMPDIR', 'USER', 'LOGNAME', 'LANG'].filter(k => process.env[k]).map(k => [k,process.env[k]]));
  fixture = spawn(command, ['--fixture'], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...env, ZEROX_CU_TEST_PAIRING: pairing } });
  rows = createInterface({ input: fixture.stdout })[Symbol.asyncIterator]();
  ({ target, marker } = JSON.parse((await rows.next()).value));
  assert.match(marker, /^QA-[0-9a-f]{8}$/);
  assert.ok(target.pid > 0 && target.window_id > 0);
}
const send = msg => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
child.stderr.on('data', () => {}); // 不回显宿主环境或日志
child.on('error', error => { for (const req of requests.values()) req.reject(error); });
child.once('exit', () => { for (const req of requests.values()) req.reject(new Error('Codex exited')); });
createInterface({ input: child.stdout }).on('line', line => {
  const msg = JSON.parse(line);
  const req = requests.get(msg.id);
  if (msg.method && msg.id != null) {
    send({ id: msg.id, error: { code: -32601, message: 'No external requests in this test' } });
  } else if (req) {
    if (msg.error) req.reject(new Error(msg.error.message));
    else req.resolve(msg.result);
  }
});

async function rpc(method, params) {
  const id = ++number;
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      requests.set(id, { resolve, reject });
      timer = setTimeout(() => reject(new Error('Codex timeout ' + method)), 35000);
      send({ id, method, params });
    });
  } finally { clearTimeout(timer); requests.delete(id); }
}
async function call(name, args = {}, error = false) {
  const r = await rpc('mcpServer/tool/call', { threadId, server: 'zerox_cu', tool: 'zerox_cu_' + name, arguments: args });
  assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
  if (!!r.isError !== error) throw new Error(name + ' ' + JSON.stringify(r.structuredContent));
  return r.structuredContent;
}
async function ready() {
  for (let n = 0; ; n++) {
    const info = await call('status');
    if (info.status === 'checking' && n < 30) { await delay(500); continue; }
    assert.equal(info.version, pkg.version);
    if (!isolated && !process.argv.includes('--live') && info.status === 'needs_input' && info.code === 'screen_locked') {
      assert.ok(!info.requestId);
      console.log('检测到锁屏，无新任务 ID');
      return info;
    }
    if (info.status !== 'ready') throw new Error(info.message || info.status);
    return info;
  }
}

async function startWindow() {
  const executable = join(home, 'InputFixture');
  execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library',
    '-module-cache-path', process.env.ZEROX_CU_MODULE_CACHE || join(home, 'modules'),
    'macos/tests/InputFixture.swift', '-o', executable]);
  fixture = spawn(executable, ['--agent'], { stdio: ['pipe', 'pipe', 'inherit'] });
  rows = createInterface({ input: fixture.stdout })[Symbol.asyncIterator]();
  target = JSON.parse((await rows.next()).value);
  assert.equal(target.pid, fixture.pid);
  marker = 'QA-' + randomUUID().slice(0, 8);
}
async function live(info) {
  if (!isolated) await startWindow();
  const args = { requestId: info.requestId, mode: 'desktop', target, readOnly: false,
    task: '只在测试窗口把 Probe field 替换成 context.marker 的完整值。优先用 set_value 填写，重新读取界面后用最新的 element_token 点击 Probe button 一次。最后回读输入值和新显示的六位回执。',
    context: { marker }, constraints: ['仅本次测试窗口，不操作其他应用，按钮最多点击一次。'],
    successCriteria: ['result.marker 为回读的文本框内容，result.receipt 为点击后按钮右边的六位数字。'] };
  let job = await call('run', args);
  const id = job.taskId;
  assert.equal(id, info.requestId);
  console.log('仅测试窗口', target, isolated ? '仅限此测试包' : info.approvalMode, id.slice(0, 8));
  try {
    assert.equal((await call('run', args)).taskId, id);
    assert.equal((await call('run', { ...args, task: '重复请求应被拒绝' }, true)).code, 'id_conflict');
    const deadline = Date.now() + 480000;
    let last;
    while (['needs_approval', 'queued', 'running', 'stopping'].includes(job.status)) {
      if (isolated || process.argv.includes('--automatic')) assert.notEqual(job.status, 'needs_approval');
      if (last !== job.status) console.log(job.status);
      last = job.status;
      assert.ok(Date.now() < deadline, '超出验收等待时间');
      job = await call('get_task', { taskId: id, waitSeconds: 5 });
    }
    const { taskId, sessionId, ...receipt } = job;
    console.log(receipt);
    if (!virtual) fixture.stdin.write('check\n');
    const actual = JSON.parse(virtual ? readFileSync(join(app, '..', 'fixture-result.json'), 'utf8') : (await rows.next()).value);
    console.log('独立核对', { fieldMatches: actual.field === marker, clicks: actual.clicks, receipt: actual.receipt });
    assert.equal(job.status, 'completed');
    assert.equal(job.verification.verified, true);
    assert.equal(job.warnings, undefined);
    assert.deepEqual(job.modelUsed, { ...info.configuredModel, source: 'zerox-cu-app' });
    assert.equal(actual.clicks, 1);
    assert.equal(actual.field, marker);
    assert.equal(job.result.marker, actual.field);
    assert.match(actual.receipt, /^\d{6}$/);
    assert.equal(String(job.result.receipt), actual.receipt);
    const artifact = await call('get_artifact', { taskId, artifactId: 'result.json' });
    assert.deepEqual(artifact.result, job.result);
    console.log('PASS Codex → MCP → App → 模型 →', virtual ? '内存模拟窗口' : 'Cua Driver → 独立测试窗口', '→ 回执 → Codex');
  } finally {
    if (['needs_approval', 'queued', 'running', 'stopping'].includes(job.status)) await call('cancel', { taskId: id }).catch(() => {});
  }
}
try {
  if (isolated) await startHost();
  const { userAgent } = await rpc('initialize', { clientInfo: { name: 'zerox_cu_qa', title: 'zerox-cu QA', version: pkg.version },
    capabilities: { experimentalApi: true } });
  send({ method: 'initialized', params: {} });
  if (registered) {
    const list = await rpc('skills/list', { cwds: [home], forceReload: true });
    const skills = list.data.flatMap(row => row.skills).filter(x => x.name === 'zerox-cu' && x.enabled);
    console.log('Codex 所见的 Skill', skills.map(x => x.path));
    assert.equal(skills.length, 1);
    assert.equal(readFileSync(skills[0].path, 'utf8'), readFileSync(join(app, 'Contents/Resources/skills/zerox-cu/SKILL.md'), 'utf8'));
  }
  const { thread } = await rpc('thread/start', { cwd: home, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'on-request' });
  threadId = thread.id;
  let server;
  for (let n = 0; n < 28; n++) {
    const list = await rpc('mcpServerStatus/list', { threadId, serverName: 'zerox_cu' });
    server = list.data.find(x => x.name === 'zerox_cu');
    if (Object.keys(server?.tools || {}).length) break;
    if ([0, 12, 27].includes(n)) console.log('等待 Codex MCP 就绪', server?.name ?? 'not registered');
    await delay(400);
  }
  assert.equal(Object.keys(server?.tools || {}).length, 6, 'Codex 没有发现全部工具');
  console.log(userAgent.split(' ')[0], '已连接', server.name, Object.keys(server.tools).length, '个工具');
  const info = await ready();
  console.log('App', info.version, info.configuredModel, info.driver, info.approvalMode);
  if (isolated || process.argv.includes('--automatic')) assert.equal(info.approvalMode, 'automatic');
  const bad = await call('run', { requestId: info.requestId ?? randomUUID(), mode: 'desktop', task: '禁止执行', provider: 'custom' }, true);
  assert.equal(bad.code, 'invalid_arguments');
  if (isolated || process.argv.includes('--live')) await live(info);
} finally {
  fixture?.stdin.end();
  child.stdin.end();
  if (child.exitCode == null) await Promise.race([new Promise(done => child.once('exit', done)), delay(1500)]);
  if (child.exitCode == null) child.kill();
  if (fixture && fixture.exitCode == null) {
    await Promise.race([new Promise(done => fixture.once('exit', done)), delay(3000)]);
    if (fixture.exitCode == null) fixture.kill();
  }
  rmSync(home, { recursive: true, force: true });
}
