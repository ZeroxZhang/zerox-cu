import test from 'node:test';
import assert from 'node:assert/strict';
import { cliProfile, parse } from '../bin/zerox-cu.mjs';
import { dispatch } from '../bin/gui.mjs';
import { environmentProfile, modelProfile } from '../src/profile.mjs';
import { connectModel, resolveAuth, testModel } from '../src/model.mjs';
import { runTask } from '../src/agent.mjs';
import { CodeMode } from '../src/codemode.mjs';

const custom = { provider: 'custom', model: 'vendor/fast-vision:latest', baseUrl: 'https://example.org/v1' };
const router = { provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash', baseUrl: 'https://openrouter.ai/api/v1' };
const fakeKey = { key: 'test-token.without-prefix', source: 'test' };

function streamResponse(model, { name = 'check_color', args = { color: 'blue' }, text } = {}) {
  const chunk = { id: 'test', object: 'chat.completion.chunk', created: 123, model, choices: [{
    index: 0, finish_reason: text ? 'stop' : 'tool_calls',
    delta: text ? { role: 'assistant', content: text } : { role: 'assistant', tool_calls: [{
      index: 0, id: 'call_1', type: 'function', function: { name, arguments: JSON.stringify(args) },
    }] },
  }] };
  return new Response('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n', {
    headers: { 'content-type': 'text/event-stream' },
  });
}

test('内置模型使用官方地址和模型名，自定义地址和模型 ID 经过规范化', () => {
  assert.equal(modelProfile().model, 'deepseek-flash');
  assert.equal(modelProfile({ model: 'deepseek-v4.1-flash' }).model, 'deepseek-flash');
  assert.equal(modelProfile({ provider: 'openai' }).model, 'gpt-5.4-mini');
  assert.equal(modelProfile({ ...custom, baseUrl: custom.baseUrl + '/chat/completions/' }).baseUrl, custom.baseUrl);
  for (const baseUrl of ['http://127.0.0.1:123/v1', 'http://localhost:8000/v1', 'http://[::1]:1234/v1']) {
    assert.ok(modelProfile({ ...custom, baseUrl }).local);
  }
  for (const baseUrl of ['file:///tmp/test', 'https://user:secret@host/', 'http://127.0.0.1.example.org',
    'https://example.org/v1?key=secret', 'https://example.org/v1#secret', 'http://example.org',
    'https://a\\@b.com', 'invalid']) {
    assert.throws(() => modelProfile({ ...custom, baseUrl }));
  }
  for (const item of [{ ...custom, model: 'a\nb' }, { ...custom, model: '' }, { provider: 'foo' },
    { provider: 'deepseek', baseUrl: custom.baseUrl }, { provider: 'openai', model: 'other' }]) {
    assert.throws(() => modelProfile(item));
  }
});

test('所有服务的凭据来源隔离，修改地址不会把官方凭据转给自定义服务', () => {
  const env = { DEEPSEEK_API_KEY: 'sk-test-example', OPENAI_API_KEY: 'openai-test' };
  const official = modelProfile();
  const profile = modelProfile(custom);
  const local = modelProfile({ ...custom, baseUrl: 'http://localhost:1234/v1' });
  assert.equal(resolveAuth(official, null, env).source, 'DEEPSEEK_API_KEY');
  assert.throws(() => resolveAuth(official, null, { DEEPSEEK_API_KEY: 'mistyped' }), /格式/);
  assert.equal(resolveAuth(modelProfile({ provider: 'openai' }), null, env).source, 'OPENAI_API_KEY');
  assert.throws(() => resolveAuth(profile, null, env), /ZEROX_CU_API_KEY/);
  assert.equal(resolveAuth(local, null, env).key, undefined);
  assert.equal(resolveAuth(profile, fakeKey, env).key, fakeKey.key);
  assert.throws(() => resolveAuth(profile, { key: 'token\rinjected' }, env));
  assert.throws(() => resolveAuth(official, fakeKey, env));
  assert.equal(modelProfile(environmentProfile({ ZEROX_CU_BASE_URL: custom.baseUrl, ZEROX_CU_MODEL: 'fast' })).provider, 'custom');
  assert.equal(modelProfile(cliProfile(parse(['doctor', '--provider', 'deepseek']), {
    ZEROX_CU_BASE_URL: custom.baseUrl, ZEROX_CU_MODEL: 'fast',
  })).provider, 'deepseek');
  assert.equal(modelProfile(cliProfile(parse(['doctor', '--base-url', custom.baseUrl, '--model', 'fast']), {})).provider, 'custom');
  assert.throws(() => parse(['desktop', 'test', '--request-permissions']));
  assert.throws(() => parse(['desktop', 'test', '--api-key', 'fake']));
});

test('命令行覆盖自定义服务地址时不沿用旧地址的密钥，等价地址允许复用', () => {
  const env = { ZEROX_CU_BASE_URL: custom.baseUrl + '/chat/completions/', ZEROX_CU_API_KEY: fakeKey.key,
    ZEROX_CU_MODEL: custom.model };
  const resolve = url => resolveAuth(modelProfile(cliProfile(parse(['doctor', '--base-url', url]), env)), null, env);
  assert.equal(resolve(custom.baseUrl).key, fakeKey.key);
  for (const url of ['https://example.net/v1', 'https://example.org/v2', 'http://localhost:5555/v1']) {
    assert.throws(() => resolve(url), /不一致/);
  }
});

test('OpenRouter 固定官方地址，命令行支持默认模型、完整 ID 和路由后缀', () => {
  const profile = (args, env = {}) => modelProfile(cliProfile(parse(['doctor', ...args]), env));
  const select = ['--provider', 'openrouter'];
  const env = { ZEROX_CU_PROVIDER: 'openrouter', ZEROX_CU_MODEL: 'google/gemini-3.8-flash' };
  assert.equal(profile(select).baseUrl, router.baseUrl);
  assert.equal(profile(select, { ZEROX_CU_MODEL: 'custom', ZEROX_CU_BASE_URL: custom.baseUrl }).model, router.model);
  assert.equal(profile([], env).model, env.ZEROX_CU_MODEL);
  assert.equal(profile(['--model', '  vendor/vision:free  '], env).model, 'vendor/vision:free');
  assert.equal(profile(['--provider', 'openai'], env).model, 'gpt-5.4-mini');
  assert.equal(profile([], { OPENROUTER_API_KEY: 'fake' }).provider, 'deepseek');
  for (const model of ['', 'vendor', '/foo', 'vendor/', 'x/../y', 'x/y?key=t', 'x/y:batch',
    'https://example.org', 'x/y\ntest', 'x/' + 'y'.repeat(199)]) {
    assert.throws(() => profile([...select, '--model', model]), /OpenRouter/);
  }
  for (const baseUrl of [custom.baseUrl, router.baseUrl + '/other', 'https://openrouter.ai.example.org/api/v1']) {
    assert.throws(() => profile([...select, '--base-url', baseUrl]), /OpenRouter/);
    assert.throws(() => modelProfile({ ...router, baseUrl }), /OpenRouter/);
  }
});

test('OpenRouter 密钥不与其他预设或相同地址的自定义服务混用', () => {
  const env = { DEEPSEEK_API_KEY: 'sk-deepseek-example', OPENAI_API_KEY: 'other-token', ZEROX_CU_API_KEY: 'custom-token' };
  const profile = modelProfile(router);
  assert.throws(() => resolveAuth(profile, null, env), /OPENROUTER_API_KEY/);
  const only = { OPENROUTER_API_KEY: 'router-token' };
  assert.deepEqual(resolveAuth(profile, null, { ...env, ...only }), { source: 'OPENROUTER_API_KEY', key: 'router-token' });
  assert.deepEqual(resolveAuth(profile, fakeKey, only), fakeKey);
  assert.throws(() => resolveAuth(modelProfile({ ...router, provider: 'custom' }), null, only), /ZEROX_CU_API_KEY/);
  assert.throws(() => resolveAuth(modelProfile({ provider: 'openai' }), null, only), /OPENAI_API_KEY/);
});

test('图形界面校验自定义模型并传递非 sk 密钥，体检与任务均使用同一接口', async () => {
  const modes = [];
  for (const mode of ['doctor', 'desktop', 'web']) {
    await dispatch({ mode, url: 'https://example.com/', task: 'test', key: fakeKey.key, profile: custom }, undefined,
      () => {}, async (opts, { auth }) => {
        modes.push(opts.mode);
        const conn = connectModel(auth, opts.profile);
        assert.equal(conn.model.id, custom.model);
        assert.equal(conn.model.baseUrl, custom.baseUrl);
        assert.doesNotMatch(conn.redact('error ' + fakeKey.key), /without-prefix/);
        return { answer: 'test' };
      });
  }
  assert.deepEqual(modes, ['doctor', 'desktop', 'web']);
});

test('四种配置的 Pi 流式协议都发送图片与测试工具，禁止跟随重定向', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const payload = JSON.parse(opts.body);
    requests.push({ url, opts, payload });
    return streamResponse(payload.model);
  });
  for (const [profile, auth] of [[{}, { key: 'sk-fake-test-only' }], [{ provider: 'openai' }, fakeKey],
    [custom, fakeKey], [{ provider: 'openrouter' }, fakeKey]]) {
    const actual = [];
    const connection = connectModel(auth, profile, receipt => actual.push(receipt));
    await testModel(connection, AbortSignal.timeout(5000));
    const { url, opts, payload } = requests.at(-1);
    assert.deepEqual(actual, [{ provider: modelProfile(profile).provider, model: payload.model }]);
    assert.equal(url, modelProfile(profile).baseUrl + '/chat/completions');
    assert.equal(opts.headers.get('authorization'), 'Bearer ' + auth.key);
    assert.equal(opts.redirect, 'error');
    assert.equal(payload.model, modelProfile(profile).model);
    assert.equal(payload.stream, true);
    assert.equal(payload.tools[0].function.name, 'check_color');
    assert.deepEqual(payload.messages[0].content.map(x => x.type), ['text', 'image_url']);
    assert.match(payload.messages[0].content[1].image_url.url, /^data:image\/png;base64,/);
    assert.doesNotMatch(JSON.stringify(payload), /without-prefix|fake-test-only/);
  }
  assert.equal(requests[0].payload.thinking.type, 'disabled');
  assert.equal(requests[1].payload.reasoning_effort, 'none');
  assert.equal(requests[2].payload.max_tokens, 512);
  assert.ok(!('reasoning_effort' in requests[2].payload) && !('store' in requests[2].payload));
  assert.equal(requests.length, 4);
  const routed = requests[3];
  assert.equal(routed.payload.model, router.model);
  assert.equal(routed.opts.headers.get('x-openrouter-title'), 'zerox-cu');
  assert.equal(routed.opts.headers.get('http-referer'), 'https://github.com/ZeroxZhang/zerox-cu');
  assert.equal(routed.payload.reasoning.effort, 'none');
  assert.ok(!('thinking' in routed.payload) && !('reasoning_effort' in routed.payload));
});

test('OpenRouter 的推理参数按模型能力选择，其他模型沿用服务端默认值', async t => {
  let payload;
  t.mock.method(globalThis, 'fetch', async (_url, opts) => {
    payload = JSON.parse(opts.body);
    return streamResponse(payload.model, { text: 'ok' });
  });
  for (const [model, reasoning, effort] of [
    [router.model, 'max', 'max'], ['google/gemini-3.8-flash', 'off', 'low'],
    ['google/gemini-3.8-flash', 'high', 'medium'], ['openai/gpt-5.4-mini', 'max', 'xhigh'],
    ['vendor/vision:free', 'high', undefined],
  ]) {
    const connection = connectModel(fakeKey, { ...router, model });
    const result = await connection.stream(connection.model, {
      messages: [{ role: 'user', content: 'test', timestamp: 123 }],
    }, { reasoning }).result();
    assert.equal(result.stopReason, 'stop');
    assert.equal(payload.model, model);
    assert.deepEqual(payload.reasoning, effort ? { effort } : undefined);
  }
});

test('OpenRouter 鉴权和余额错误给出处理建议，不回显密钥和上游原文', async t => {
  const connection = connectModel(fakeKey, router);
  for (const [status, hint] of [[401, /API Key/], [402, /余额/], [404, /模型 ID/]]) {
    const mock = t.mock.method(globalThis, 'fetch', async () =>
      Response.json({ error: { code: status, message: fakeKey.key, metadata: { raw: 'private-data' } } }, { status }));
    await assert.rejects(testModel(connection, AbortSignal.timeout(3000)), error => {
      assert.match(error.message, hint);
      assert.doesNotMatch(error.message, /without-prefix|private-data/);
      return true;
    });
    mock.mock.restore();
  }
});

test('测试工具不执行模型输出，不会把只会回复文字的接口标记为通过', async t => {
  const connection = connectModel(fakeKey, custom);
  for (const reply of [{ text: 'READY' }, { args: { color: 'red' } }, { name: 'run_script', args: { script: 'throw 1' } }]) {
    const mock = t.mock.method(globalThis, 'fetch', async () => streamResponse(custom.model, reply));
    await assert.rejects(testModel(connection, AbortSignal.timeout(3000)), /图片识别或工具调用未通过/);
    mock.mock.restore();
  }
});

for (const profile of [custom, router]) test(profile.provider + ' 走 Pi Agent 工具循环，读取后把图片送回同一地址', async t => {
  const messages = [];
  const connection = connectModel(fakeKey, profile);
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url, profile.baseUrl + '/chat/completions');
    const payload = JSON.parse(opts.body);
    assert.equal(payload.model, profile.model);
    assert.deepEqual(payload.tools.map(x => x.function.name), ['run_script']);
    messages.push(payload.messages);
    return streamResponse(profile.model, messages.length === 1 ?
      { name: 'run_script', args: { script: 'return await cua("get_window_state",{pid:9,window_id:42})' } } :
      { text: '实际回读结果' });
  });
  const driver = {
    catalog: new Map([['get_window_state', { name: 'get_window_state' }]]),
    call: async () => ({ structuredContent: { tree_markdown: 'fixture-window' },
      content: [{ type: 'image', mimeType: 'image/png', data: 'ZmFrZQ==' }] }),
  };
  const runtime = new CodeMode({ driver });
  const outcome = await runTask({ runtime, connection, task: '只读测试', thinking: 'off', signal: AbortSignal.timeout(6000) });
  assert.equal(outcome.answer, '实际回读结果');
  assert.equal(outcome.calls, 1);
  assert.equal(messages.length, 2);
  assert.match(JSON.stringify(messages[1]), /fixture-window/);
  assert.match(JSON.stringify(messages[1]), /image_url/);
});
