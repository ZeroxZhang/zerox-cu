import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { diagnose, healthStatus } from '../src/health.mjs';
import { driverLocations, findDriver, installDriver, supportedVersion, verifyArchive } from '../src/installation.mjs';
import { requestOptions } from '../bin/gui.mjs';

function checks(overrides = {}) {
  const events = [];
  const calls = [];
  const driver = {
    start: async (_signal, opts) => calls.push(['start', opts]),
    inspect: async (_signal, prompt) => {
      calls.push(['inspect', prompt]);
      return { accessibility: true, screen_recording: true, version: 'test' };
    },
  };
  const deps = { driver, path: '/Applications/CuaDriver.app', emit: event => events.push(event),
    connect: () => ({ source: 'mock', redact: error => error.replaceAll('private-value', 'hidden') }),
    system: () => ({ node: 'v24.18.0', arch: 'arm64', macOS: '14.0' }),
    probe: async () => calls.push(['probe']), ...overrides };
  return { calls, events, check: (opts = {}) => diagnose(opts, deps) };
}

test('只读检查不触发权限提示或 API 账单，缺少密钥不妨碍权限、驱动和沙箱检测', async () => {
  const { check, calls, events } = checks({ connect() { throw new Error('缺少 API Key'); } });
  const report = await check();
  assert.equal(healthStatus(report), 1);
  assert.deepEqual(calls, [['start', { fullAccess: false }], ['inspect', false]]);
  assert.equal(events[0].sandbox, true);
  assert.equal(report.accessibility, true);
  assert.equal(report.recording, true);
  assert.match(report.modelError, /缺少/);
});

test('没有驱动也能测试模型；失败项共存且不会输出密钥', async () => {
  const { check, events, calls } = checks({ driver: { start() { throw new Error('缺少驱动'); } },
    path: null, sandbox() { throw new Error('unsafe'); } });
  const report = await check({ live: true });
  assert.equal(healthStatus(report), 1);
  assert.equal(report.connected, true);
  assert.match(report.driverError, /缺少驱动/);
  assert.match(report.localError, /CodeMode/);
  assert.deepEqual(calls, [['probe']]);
  assert.deepEqual(events.map(e => e.type), ['health', 'connected']);
  const invalid = checks({ probe() { throw new Error('401 private-value'); } });
  assert.equal(healthStatus(await invalid.check({ live: true })), 1);
  assert.doesNotMatch(JSON.stringify(invalid.events), /private-value/);
  assert.equal(invalid.events.at(-1).apiError, '401 hidden');
});

test('仅显式请求时提示系统权限，默认 CLI 状态码区分可用、缺少权限和故障', async () => {
  const { calls, check } = checks();
  const opts = requestOptions({ mode: 'doctor', requestPermissions: true });
  const result = await check(opts);
  assert.equal(healthStatus(result), 0);
  assert.deepEqual(calls.at(-1), ['inspect', true]);
  assert.equal(healthStatus({ ...result, accessibility: false }), 2);
  assert.equal(healthStatus({ ...result, recording: false }), 2);
  assert.equal(healthStatus({ ...result, modelError: 'test', recording: false }), 1);
  assert.ok(!requestOptions({ mode: 'doctor', requestPermissions: 'false', live: 'yes' }).requestPermissions);
  assert.ok(!requestOptions({ mode: 'desktop', task: 'setup', requestPermissions: true }).requestPermissions);
});

test('版本号按数值比较，检查两个标准安装位置，校验失败绝不执行解包', async t => {
  const root = await mkdtemp(join(tmpdir(), 'zerox-cu-driver-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.ok(supportedVersion('0.100.0', '0.76.3'));
  assert.ok(supportedVersion('0.76.3', '0.76.3'));
  assert.ok(!supportedVersion('0.76.2', '0.76.3'));
  assert.ok(!supportedVersion('22.9.1', '22.19.0'));
  assert.ok(!supportedVersion('not-a-version', '22.19.0'));
  const [system, user] = driverLocations(root);
  assert.equal(system, '/Applications/CuaDriver.app');
  assert.equal(user, join(root, 'Applications/CuaDriver.app'));
  assert.equal(findDriver([user]), undefined);
  const file = join(root, 'invalid');
  await writeFile(file, 'tampered');
  await assert.rejects(verifyArchive(file), /SHA-256/);
  if (process.platform === 'darwin') {
    await assert.rejects(installDriver({ locations: [user], fetchArchive: path => writeFile(path, 'invalid') }), /SHA-256/);
    assert.deepEqual(await readdir(join(root, 'Applications')), []);
    await mkdir(user);
    let downloaded = false;
    await assert.rejects(installDriver({ locations: [user], fetchArchive: () => { downloaded = true; } }), /签名/);
    assert.equal(downloaded, false);
    assert.deepEqual(await readdir(user), []);
  }
});
