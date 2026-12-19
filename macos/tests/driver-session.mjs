// 专用进程正常退出后，MCP 代理不得在同一 socket 上自动拉起另一份服务。
// 仅检查测试进程及其系统权限，不读取应用窗口，不执行输入。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Driver } from '../../src/driver.mjs';
import { env } from '../../src/lifetime.mjs';

const driver = new Driver();
const signal = AbortSignal.timeout(30000);
const exists = path => lstat(path).then(() => true, error => {
  if (error.code === 'ENOENT') return false;
  throw error;
});
try {
  await driver.start(signal, { fullAccess: false });
  const info = await driver.inspect(signal);
  console.log(info.version, '工具数量', driver.catalog.size);
  const pid = (await readFile(driver.pidfile, 'utf8')).trim();
  assert.match(pid, /^[1-9]\d*$/);
  await promisify(execFile)(join(driver.app, 'Contents/MacOS/cua-driver'),
    ['stop', '--socket', driver.socket, '--expected-pid', pid], { env, timeout: 8000 });
  assert.equal(await exists(driver.socket), false);
  // 再让原连接只读检查一次。必须明确失败，并且没有替代实例。
  await assert.rejects(driver.inspect(signal));
  assert.equal(await exists(driver.socket), false);
} finally {
  await driver.close();
  if (driver.dir) assert.equal(await exists(driver.dir), false);
}
console.log('私有驱动退出后未自动重启，目录已清理');
