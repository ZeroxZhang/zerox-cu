// 只有受信任的配置入口可以选择 API 地址。任务正文、模型返回和对话历史都不能改变它。
const presets = {
  deepseek: { model: 'deepseek-flash', baseUrl: 'https://api.deepseek.com', title: 'DeepSeek V4.1 Flash' },
  openai: { model: 'gpt-5.4-mini', baseUrl: 'https://api.openai.com/v1', title: 'GPT-5.4 mini' },
  openrouter: { model: 'deepseek/deepseek-v4.1-flash', baseUrl: 'https://openrouter.ai/api/v1' },
};

export function environmentProfile(env = process.env) {
  return { provider: env.ZEROX_CU_PROVIDER || (env.ZEROX_CU_BASE_URL ? 'custom' : 'deepseek'),
    baseUrl: env.ZEROX_CU_BASE_URL, model: env.ZEROX_CU_MODEL };
}

export function modelProfile(input = {}) {
  const provider = input?.provider ?? 'deepseek';
  if (provider !== 'custom') {
    if (typeof provider !== 'string' || !Object.hasOwn(presets, provider)) throw new Error('请选择 deepseek、openai、openrouter 或 custom。');
    const preset = presets[provider];
    if (provider === 'openrouter') {
      if (input.baseUrl != null && input.baseUrl !== preset.baseUrl) {
        throw new Error('OpenRouter 仅使用 https://openrouter.ai/api/v1。其他地址请选 custom 并单独设置密钥。');
      }
      const model = input.model === undefined ? preset.model : typeof input.model === 'string' ? input.model.trim() : '';
      if (model.length > 200 || !/^~?[\w][\w.-]*\/[\w][\w.+-]*(?::[\w.+-]+)*$/.test(model)) {
        throw new Error('请从 OpenRouter 模型目录复制完整模型 ID，例如 ' + preset.model + '。');
      }
      if (model.split(':').includes('batch')) throw new Error('批处理模型无法实时调用工具，请选择支持流式响应的 OpenRouter 模型。');
      return { provider, model, baseUrl: preset.baseUrl, title: 'OpenRouter · ' + model };
    }
    const alias = provider === 'deepseek' && input.model === 'deepseek-v4.1-flash';
    if ((input.baseUrl && input.baseUrl !== preset.baseUrl) || (input.model && !alias && input.model !== preset.model)) {
      throw new Error('官方预设使用固定的 API 地址和模型，其他服务请选 custom 并单独设置密钥。');
    }
    return { provider, ...preset };
  }
  const model = typeof input.model === 'string' ? input.model.trim() : '';
  if (!/^[\w][\w./:@+-]{0,199}$/.test(model)) throw new Error('请填写服务商提供的模型 ID，例如 vendor/vision-flash。');
  const raw = typeof input.baseUrl === 'string' ? input.baseUrl.trim() : '';
  let url;
  try { url = new URL(raw); } catch { throw new Error('请填写有效的 API Base URL，包含协议和版本路径。'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!/^https?:\/\//i.test(raw) || (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || /[\s\\?#]/.test(raw) || raw.length > 1024) {
    throw new Error('API 地址需要 HTTPS，不能带凭据、查询参数或片段。仅本机回环地址可用 HTTP。');
  }
  const baseUrl = url.href.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  return { provider, model, baseUrl, local, title: model };
}

export function validateKey(raw, provider) {
  if (raw == null || raw === '') return '';
  if (typeof raw !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(raw.trim())) throw new Error('请检查 API Key 是否包含空格或换行。');
  if (provider === 'deepseek' && !/^sk-[\w-]{8,}$/.test(raw.trim())) throw new Error('请检查 DeepSeek API Key 格式。');
  return raw.trim();
}
