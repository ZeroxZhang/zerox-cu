// 显式网址、任务中的链接和后续跳转使用同一套协议及凭据检查。
export function httpUrl(raw, base) {
  const s = String(raw ?? '').trim();
  if (!s) throw new Error('网页地址不能为空。');
  const value = s.match(/^\[[^\]]+\]\((https?:\/\/.+)\)$/i)?.[1] || s;
  let url;
  try { url = new URL(value, base); }
  catch { throw new Error('网址无效，请检查 HTTP 或 HTTPS 地址。'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('只接受不含登录凭据的 http(s) 网址。');
  }
  return url.href;
}

// 只从本轮用户文字提取明确的链接。保留路径里的配对括号，排除 Markdown 和句末标点。
export function taskAddress(task) {
  const match = task.match(/(?:https?:\/\/|(?<![\w@./-])www\.)[^\s<>"'“”‘’「」【】，。！？；：（）《》、\x60]+/i);
  if (match) {
    let link = match[0].replace(/[.,!?;:]+$/, '');
    // 中文紧接在英文域名后时，避免把「这篇文章」等正文解析成国际化域名。
    const host = link.match(/^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?=[\p{Script=Han}])/iu);
    if (host) link = host[0];
    const closers = link.match(/[)\]]+$/)?.[0] ?? '';
    const extra = link.split(/[)\]]/).length - link.split(/[(\[]/).length;
    if (closers && extra > 0) link = link.slice(0, -Math.min(extra, closers.length));
    return httpUrl(/^www\./i.test(link) ? 'https://' + link : link);
  }
  if (/:\/\/|(?:javascript|data|file|mailto):/i.test(task)) {
    throw new Error('任务中的链接无效，请使用 HTTP 或 HTTPS 网址。');
  }
  if (/(?:当前|现在的|正在浏览的?|浏览器[里中上]|打开[的了]|这些|这个|这几|这[一二三四五六七八九十两\d]+个).{0,12}(?:网页|页面|标签页?|tabs?\b)|\b(?:current|active|open|opened|these|selected) (?:browser )?(?:tabs?|pages?)\b/i.test(task)) {
    throw new Error('请在「已打开的标签页」中选择要操作的页面。此功能使用系统默认浏览器。');
  }
  if (privateText.test(task)) {
    throw new Error('任务可能包含私有信息，未进行公开搜索。请选择已打开的标签页或指定起始网址。');
  }
}

// 自动搜索只接收模型提炼的公开关键词，不把任务、历史或网页内容拼入搜索地址。
const privateText = /内网|公司内部|内部系统|内部文档|私有|机密|保密|密码|验证码|密钥|身份证|银行卡|我的(?:订单|账单|邮件|账户|病历)|\b(?:intranet|internal|confidential|private|password|passcode|api[-_ ]?key|access[-_ ]?token|bearer|localhost)\b|sk-[\w-]{8,}|\S@\S|\d{8,}/i;

export function automaticAddress(arg, task) {
  if (typeof arg === 'string') {
    const url = new URL(httpUrl(arg));
    // 只允许模型直接选择公开站点的 HTTPS 首页，具体路径和查询参数要有用户或页面依据。
    if (url.protocol !== 'https:' || url.port || url.pathname !== '/' || url.search || url.hash ||
        !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname) ||
        /\.(?:localhost|local|internal|lan|home|corp)$/i.test(url.hostname)) {
      throw new Error('自动选择网站只接受公开网站的 HTTPS 首页。网址不确定时请用 web.open({search:"公开关键词"})。');
    }
    return url.href;
  }
  // 无参数时只开空白搜索首页，避免把用户的原话作为查询发出去。
  if (arg == null) return 'https://www.bing.com/';
  const query = typeof arg.search === 'string' ? arg.search.trim() : '';
  if (!query || query.length > 100 || /[\r\n@]|:\/\//.test(query) || privateText.test(query) ||
      (query === task.trim() && query.length > 16)) {
    throw new Error('请仅传入简短的公开搜索关键词，不能包含任务原文、网址或私有信息。');
  }
  const url = new URL('https://www.bing.com/search');
  url.searchParams.set('q', query);
  return url.href;
}
