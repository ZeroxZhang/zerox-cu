// 真正的 stdio 协议往返。默认只发现工具和拒绝非法参数，不唤起 App，也不调用模型。
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { McpClient, StdioTransport } from '@earendil-works/pi-mcp';
import pkg from '../../package.json' with { type: 'json' };

const app = resolve(process.argv[2]);
const live = process.argv.includes('--status');
for (const protocol of [undefined, '2026-07-28']) {
  const client = new McpClient({ name: 'zerox-cu-probe', version: '1.0.0', protocol, requestTimeoutMs: 15000 });
  try {
    const command = app + '/Contents/MacOS/zerox-cu';
    await client.connect(new StdioTransport({ command, args: ['mcp'], inheritEnv: false }));
    assert.equal(client.serverInfo.version, pkg.version);
    const tools = await client.listTools();
    assert.deepEqual(tools.map(t => t.name).sort(), ['status', 'run', 'get_task', 'cancel', 'continue', 'get_artifact']
      .map(n => 'zerox_cu_' + n).sort());
    for (const t of tools) {
      assert.equal(t.inputSchema.additionalProperties, false);
      assert.ok(t.outputSchema.properties.status);
      assert.ok(!['key', 'model', 'provider', 'baseUrl', 'profile', 'run_script'].some(k => k in t.inputSchema.properties));
    }
    const probe = await client.callTool('zerox_cu_run', { requestId: 'cf668ec6-f02b-4929-a764-318390f74eb7',
      mode: 'desktop', task: '禁止启动', model: 'invalid' });
    assert.equal(probe.isError, true);
    assert.equal(probe.structuredContent.code, 'invalid_arguments');
    console.log(protocol ?? 'initialize', tools.length, '个工具，参数隔离通过');
    if (live) {
      for (let attempt = 0; ; attempt++) {
        const r = await client.callTool('zerox_cu_status', {});
        assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
        const { requestId, ...report } = r.structuredContent;
        if (report.status === 'checking' && attempt < 25) {
          await new Promise(done => setTimeout(done, 500));
          continue;
        }
        console.log(report);
        if (report.status === 'needs_input' && report.code === 'screen_locked') assert.ok(!requestId);
        else {
          assert.equal(report.status, 'ready');
          assert.ok(requestId);
        }
        break;
      }
    }
  } finally { await client.close(); }
}
