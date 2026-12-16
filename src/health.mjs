import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync } from 'node:fs';
import { CodeMode } from './codemode.mjs';
import { clean, connectModel, testModel } from './model.mjs';
import { findDriver, supportedVersion } from './installation.mjs';
import { modelProfile } from './profile.mjs';

// 下载版依赖包内可执行文件，源码版依赖 Swift。检查时不编译、不申请权限。
function helperStatus() {
  const bundled = existsSync(new URL('../../../Info.plist', import.meta.url));
  try {
    for (const name of ['InputCheck', 'BrowserSupport', 'ScreenReader', 'BackgroundWeb']) {
      const file = bundled ? '../../../Helpers/' + name : '../macos/resources/' + name + '.swift';
      accessSync(new URL(file, import.meta.url), bundled ? constants.X_OK : constants.R_OK);
    }
    if (!bundled) {
      execFileSync('/usr/bin/xcode-select', ['-p'], { stdio: 'ignore', timeout: 3000 });
      execFileSync('/usr/bin/xcrun', ['--find', 'swift'], { stdio: 'ignore', timeout: 5000 });
    }
    return { helpers: bundled ? 'bundled' : 'swift' };
  } catch {
    return { localError: bundled ? '缺少可执行的辅助程序，请重新安装完整的 zerox-cu.app。' :
      '缺少 Swift 工具链或辅助程序源码，请在完整项目中运行 bash macos/install.sh。' };
  }
}

export function systemInfo() {
  const node = process.version;
  const supportedNode = supportedVersion(process.versions.node, '22.19.0');
  let macOS;
  if (process.platform === 'darwin') {
    try { macOS = execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8', timeout: 3000 }).trim(); }
    catch { /* 保留其他检查结果。 */ }
  }
  const localError = !macOS || Number(macOS.split('.')[0]) < 14 ? '需要 macOS 14 或更高版本。' :
    !supportedNode ? '需要 Node.js 22.19.0 或更高版本。' : undefined;
  return { node, macOS, arch: process.arch, ...(localError ? { localError } : helperStatus()) };
}

async function verifySandbox(signal) {
  const runtime = new CodeMode({ driver: { catalog: new Map() } });
  try {
    const result = await runtime.execute('return [typeof process,typeof require,typeof fetch,6*7]', signal);
    if (result.isError || JSON.parse(result.content[0].text).join() !== 'undefined,undefined,undefined,42') {
      throw new Error('CodeMode 自检失败。');
    }
  } finally { runtime.close(); }
}

export function healthStatus(report) {
  if (report.localError || !report.sandbox || report.driverError || !report.driver ||
      report.modelError || !report.source || report.apiError) return 1;
  return report.accessibility && report.recording ? 0 : 2;
}

// 每个检查项独立收集结果。无密钥仍能检查 TCC，缺少驱动时也能验证模型配置。
export async function diagnose(opts, { driver, auth, signal, emit, connect = connectModel,
  probe = testModel, sandbox = verifySandbox, system = systemInfo, path = findDriver() }) {
  const report = { ...system(), driverPath: path, sandbox: false };
  let connection;
  try {
    const profile = modelProfile(opts.profile);
    report.model = profile.model;
    report.provider = profile.provider;
    connection = connect(auth, profile);
    report.source = connection.source;
  } catch (err) { report.modelError = clean(err.message); }
  try {
    await sandbox(signal);
    report.sandbox = true;
  } catch {
    signal?.throwIfAborted();
    report.localError ||= 'CodeMode 自检失败，请重新安装应用或运行源码安装脚本。';
  }
  try {
    await driver.start(signal, { fullAccess: false });
    const info = await driver.inspect(signal, opts.requestPermissions === true);
    Object.assign(report, { driver: info.version, accessibility: info.accessibility, recording: info.screen_recording });
  } catch (err) {
    signal?.throwIfAborted();
    report.driverError = clean(err.message);
  }
  emit?.({ type: 'health', ...report });
  if (opts.live && connection) {
    try {
      await probe(connection, signal);
      report.connected = true;
      emit?.({ type: 'connected' });
    } catch (err) {
      signal?.throwIfAborted();
      report.apiError = connection.redact(err.message).slice(0, 400);
      emit?.({ type: 'health', ...report });
    }
  }
  return report;
}
