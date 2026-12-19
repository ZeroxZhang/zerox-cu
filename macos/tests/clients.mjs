// 可选的兼容测试。只使用临时 Antigravity 配置和已安装的 DSH 插件，绝不加载用户的 Harness 设置。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { McpClient, StdioTransport } from '@earendil-works/pi-mcp';
import { findApp, mcpConfig } from '../../bin/zerox-cu.mjs';
import pkg from '../../package.json' with { type: 'json' };

const command = findApp(resolve(process.argv[2]));
const checkStatus = process.argv.includes('--status');

// 从各客户端的 JSON 片段读取命令，使用通用 MCP 客户端实测启动。该检查只覆盖配置及协议。
for (const [clientName, protocolVersion] of [['trae', '2024-11-05'], ['antigravity', '2025-03-26'], ['grok', '2025-06-18']]) {
  const entry = JSON.parse(mcpConfig(clientName, command)).mcpServers.zerox_cu;
  const client = new McpClient({ name: 'zerox-cu-config-test', version: pkg.version, protocolVersion, requestTimeoutMs: 15000 });
  try {
    await client.connect(new StdioTransport({ command: entry.command, args: entry.args, inheritEnv: false }));
    assert.equal(client.protocolVersion, protocolVersion);
    assert.equal(client.serverInfo.version, pkg.version);
    const tools = await client.listTools();
    assert.equal(tools.length, 6);
    if (checkStatus) {
      const state = await client.callTool('zerox_cu_status', {});
      const data = JSON.parse(state.content[0].text);
      assert.deepEqual(data, state.structuredContent);
      assert.equal(data.version, pkg.version);
      assert.ok(data.configuredModel.model);
      console.log(clientName, '配置片段', client.protocolVersion, '工具', tools.length, '状态', data.status, data.configuredModel.model);
    } else console.log(clientName, '配置片段', client.protocolVersion, '工具', tools.length);
  } finally { await client.close(); }
}
if (process.argv.includes('--agy')) {
  const home = mkdtempSync(join(tmpdir(), 'zerox-cu-agy-'));
  try {
    const dir = join(home, '.gemini/config');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'mcp_config.json'), mcpConfig('antigravity', command));
    const out = execFileSync('agy', ['mcp', 'list'], { cwd: home, timeout: 15000, encoding: 'utf8',
      env: { HOME: home, PATH: process.env.PATH, TMPDIR: home, XDG_CONFIG_HOME: join(home, '.config') } });
    assert.ok(out.includes('zerox_cu'), 'Antigravity 未识别临时配置');
    console.log('Antigravity CLI 识别 zerox_cu');
  } finally { rmSync(home, { recursive: true, force: true }); }
}

if (process.argv.includes('--dsh')) {
  const root = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
  const req = createRequire(join(root, '@deepseek-ai/dsh/package.json'));
  const { Config, createMcpToolDefinition } = req('@deepseek-ai/dsh-mcp-client');
  const { Client } = req('@modelcontextprotocol/client');
  const { StdioClientTransport } = req('@modelcontextprotocol/client/stdio');
  // 先在空配置树实际加载 profile 补丁，避免把仅可覆盖旧条目的 YAML 误判为首次接入成功。
  const { applyEntryPatches } = req('@deepseek-ai/cordis-plugin-include');
  const { data } = applyEntryPatches([], parse(mcpConfig('deepseek', command)), (...args) => assert.fail(args.join(' ')));
  assert.equal(data.length, 1);
  assert.equal(data[0].name, '@deepseek-ai/dsh-mcp-client');
  const config = Config(data[0].config);
  assert.equal(config.serverName, 'zerox_cu');
  assert.equal(config.command, command);
  assert.deepEqual(config.args, ['mcp']);
  const client = new Client({ name: 'dsh-mcp-client', version: '0.0.1' },
    { capabilities: {}, versionNegotiation: { mode: 'auto' } });
  try {
    await client.connect(new StdioClientTransport({ command: config.command, args: config.args }));
    const { tools } = await client.listTools();
    assert.equal(tools.length, 6);
    const definitions = tools.map(tool => createMcpToolDefinition({}, {
      ...tool, rawName: tool.name, call: args => client.callTool({ name: tool.name, arguments: args }),
    }));
    console.log('DSH MCP 插件配置、协议协商和', definitions.length, '个工具通过');
    if (checkStatus) {
      const check = definitions.find(t => t.name === 'zerox_cu_status');
      const response = await check.execute({}, {});
      assert.deepEqual(JSON.parse(response.content[0].text), response.structuredContent);
      assert.equal(response.structuredContent.version, pkg.version);
      console.log('DSH 解析状态', response.structuredContent.status, response.structuredContent.configuredModel);
    }
  } finally { await client.close(); }
}
