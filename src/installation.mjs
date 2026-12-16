import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { access, constants, lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const driverVersion = '0.76.3';
const folder = 'cua-driver-rs-' + driverVersion + '-darwin-universal';
const release = 'https://github.com/trycua/cua/releases/download/cua-driver-rs-v' + driverVersion;
export const driverArchive = release + '/' + folder + '.tar.gz';
const checksum = '75152a94d69f0fd3577aeb0c49049e4912af0e5e59c4976cddede0938c7f6bbb';
const requirement = 'anchor apple generic and identifier "com.trycua.driver" and certificate leaf[subject.OU] = "YCK386LBJ7"';
const safeEnv = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: homedir() };

export function driverLocations(home = homedir()) {
  return ['/Applications/CuaDriver.app', join(home, 'Applications/CuaDriver.app')];
}

export function findDriver(locations = driverLocations()) {
  return locations.find(path => existsSync(path));
}

export function supportedVersion(value, minimum) {
  if (!/^\d+\.\d+\.\d+$/.test(value)) return false;
  const current = value.split('.').map(Number);
  const target = minimum.split('.').map(Number);
  const index = target.findIndex((n, i) => current[i] !== n);
  return index === -1 || current[index] > target[index];
}

export async function verifyDriver(path, signal) {
  if (!path) throw new Error('缺少 Cua Driver，请在「环境检查」中安装或运行 zerox-cu setup。');
  const options = { env: safeEnv, timeout: 18000, signal };
  try {
    await access(join(path, 'Contents/MacOS/cua-driver'), constants.X_OK);
    await run('/usr/bin/codesign', ['--verify', '--strict', '-R=' + requirement, path], options);
  } catch {
    signal?.throwIfAborted();
    throw new Error('无法验证 Cua Driver 的官方签名或可执行文件，请从官方发布页重新安装。未覆盖现有应用。');
  }
  const { stdout } = await run('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-',
    join(path, 'Contents/Info.plist')], options);
  const version = stdout.trim();
  if (!supportedVersion(version, driverVersion)) throw new Error('Cua Driver 版本过旧或不可识别，请安装 ' + driverVersion + ' 或更高版本。');
  return version;
}

export async function verifyArchive(path, signal) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
  if (hash.digest('hex') !== checksum) throw new Error('Cua Driver 安装包 SHA-256 校验失败，已取消安装。');
}

async function download(path, signal) {
  try {
    await run('/usr/bin/curl', ['-q', '--fail', '--silent', '--show-error', '--location', '--proto', '=https',
      '--proto-redir', '=https', '--retry', '2', '--connect-timeout', '15', '--max-time', '240',
      '--output', path, driverArchive], { env: safeEnv, timeout: 300000, signal });
  } catch {
    signal?.throwIfAborted();
    throw new Error('下载 Cua Driver 失败。请检查 GitHub 连接后重试，或从官方发布页安装。');
  }
}

// 独立于 npm 依赖。下载、验签和解压全部在私有目录内，验证通过才移动到用户的应用程序目录。
export async function installDriver({ signal, progress = () => {}, locations = driverLocations(), fetchArchive = download } = {}) {
  signal?.throwIfAborted();
  if (process.platform !== 'darwin') throw new Error('安装 Cua Driver 需要 macOS。');
  const present = findDriver(locations);
  if (present) {
    const version = await verifyDriver(present, signal);
    return { version, path: present, installed: false };
  }
  const destination = locations.at(-1);
  const parent = join(destination, '..');
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, '.zerox-cu-'));
  try {
    const archive = join(staging, 'driver.tar.gz');
    progress('正在下载 Cua Driver ' + driverVersion + '（约 73 MB）');
    await fetchArchive(archive, signal);
    progress('正在校验安装包和开发者签名');
    await verifyArchive(archive, signal);
    await run('/usr/bin/tar', ['-xzf', archive, '-C', staging, folder + '/CuaDriver.app'],
      { signal, env: safeEnv, timeout: 60000 });
    const app = join(staging, folder, 'CuaDriver.app');
    const version = await verifyDriver(app, signal);
    if (version !== driverVersion) throw new Error('安装包版本不符。');
    if (findDriver(locations) || await lstat(destination).catch(e => { if (e.code !== 'ENOENT') throw e; })) {
      throw new Error('检测到已有 CuaDriver.app，未覆盖。请重新检查。');
    }
    signal?.throwIfAborted();
    await rename(app, destination);
    return { version, path: destination, installed: true };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
