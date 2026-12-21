import { Agent } from '@earendil-works/pi-agent-core';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { answerText, clean, modelFailure } from './model.mjs';
import { transient } from './queue.mjs';
import { compact, userMessage } from './context.mjs';
import { instructions, visualPlan, scanLimit } from './prompt.mjs';
import { delegatedPrompt, parseReport } from './delegation.mjs';

export function enforcePTC(payload) {
  if (payload.tools?.length !== 1 || payload.tools[0].function?.name !== 'run_script') {
    throw new Error('请求的工具列表不符合 PTC 要求，已停止。');
  }
}

// 镜像、画布等窗口的 AX 文字可能一直相同。忽略每轮变化的定位编号，但保留真实像素变化。
export function resultKey(results) {
  const hash = createHash('sha256');
  for (const result of results) {
    for (const part of result.content) {
      if (part.type === 'image') hash.update(part.data);
      if (part.type === 'text') hash.update(part.text.replace(/s[0-9a-f]{8}|[phv]\d+:|bc-[a-z0-9-]+/g, '#'));
    }
  }
  return hash.digest('base64');
}

const hoverIntent = /悬停|悬浮|移入|划过|移上|下拉|hover/i;
// 有回读只说明看过界面。用户要查的内容被明确报告为未读到时，保留进度供继续。
function incompleteInspection(intent, answer, report) {
  if (report && report.status !== 'completed') return false;
  if (/^(?:为什么|为何|如何|怎么|请解释|why |how )/i.test(intent.trim())) return false;
  const text = answer.replace(/[*_\x60]/g, '');
  if (/源代码|原始碼|源码|source code|page source/i.test(intent)) {
    const missing = /(?:未能?|没(?:有|能)?|无法|不能|尚未)(?:直接|实际|成功|真正)?(?:读取?|看到?|访问|获取|查看|打开)(?:到|过)?(?:本页|该页|网页|页面|完整|原始|实际|的|\s){0,6}(?:源代码|原始碼|源码)(?:内容|正文)?(?=$|[，、。！？\s,.!])/;
    if (missing.test(text) || /(?:could not|couldn't|unable to|did not|cannot|can't) (?:read|see|access|open) (?:the )?(?:page )?source\b/i.test(text)) return true;
  }
  if (hoverIntent.test(intent) &&
      /(?:没能|未能|无法|不能|没有|不支持|缺少)(?:自己|直接|成功|使用|执行|模拟|鼠标|完成|网页){0,3}(?:悬停|悬浮|移入|hover)|(?:could not|couldn't|unable to|cannot|can't) hover/i.test(text)) return true;
  if (!/右键|右鍵|开发者(?:工具|模式)|right[- ]click|devtools|developer tools/i.test(intent)) return false;
  return /(?:没能|未能|无法|不能|没有)(?:自己|直接|成功|使用|执行|打开|进入){0,3}(?:右键|右鍵|开发者(?:工具|模式))/.test(text) ||
    /(?:could not|couldn't|unable to|cannot|can't) (?:right[- ]click|open (?:devtools|developer tools))/i.test(text);
}

export async function runTask({ runtime, connection, task, intent = task, signal, thinking = 'high', maxTurns = 100, log = () => {} }) {
  let turns = 0, recovery = 0, premature = 0, errors = 0, force = false, repeats = 0;
  let previous = '', singleScrolls = 0, stalledTurns = 0, finalAttempts = 0, repeatedRead = false;
  runtime.visualPlan = runtime.screen ? visualPlan(intent) : undefined;
  runtime.compare = runtime.visualPlan === 'compare';
  runtime.scanLimit = runtime.compare ? scanLimit(intent) : undefined;
  const sessionId = randomUUID();
  const web = runtime.browser?.progress;
  // 进入收尾后不再执行脚本。部分兼容端会忽略 tool_choice，服务端提示不能代替本地拦截。
  let finishing = false;
  const agent = new Agent({
    initialState: { model: connection.model, tools: [runtime.tool],
      systemPrompt: [instructions(runtime), delegatedPrompt(runtime.delegation, !!runtime.browser)].filter(Boolean).join('\n'),
      thinkingLevel: thinking },
    streamFn: connection.stream,
    sessionId, toolExecution: 'sequential',
    onPayload: payload => {
      enforcePTC(payload);
      // 多次回到同一组空结果时，给模型一次依据现有证据收尾的机会，避免继续重放或直接丢失结果。
      if (finishing) payload.tool_choice = 'none';
    },
    beforeToolCall: async () => finishing ? { block: true, reason: '已停止重复操作。请仅用现有证据回答。' } : undefined,
    onResponse: ({ status }) => {
      if (status === 429 || status >= 500) log('模型服务 HTTP ' + status + '，按退避策略重试。');
    },
    prepareRequest: async ({ context }, abortSignal) => {
      const messages = await compact(context.messages, { signal: abortSignal, runtime, summarize: connection.summarize, sessionId, log, force });
      force = false;
      agent.state.messages = messages;
      return { context: { ...context, messages } };
    },
    finishTurn: ({ message, toolResults }) => {
      turns++;
      if (message.stopReason === 'aborted' || message.stopReason === 'error') return;
      if (runtime.blocked || turns >= maxTurns) return { action: 'end' };
      if (!toolResults.length) {
        const answer = answerText(message);
        if (/^BLOCKED\b/i.test(answer)) return;
        const report = runtime.delegation ? parseReport(answer) : undefined;
        if (incompleteInspection(intent, answer, report)) {
          if (runtime.browser && !runtime.delegation?.readOnly && !runtime.pendingVerification && hoverIntent.test(intent) &&
              runtime.traces.every(step => ['open', 'read', 'tabs'].includes(step)) && premature++ === 0) {
            agent.steer(userMessage('还没有尝试悬停。核对入口后用 return await web.hover(ref) 或 web.hover({x,y})，按 hover.items、hover.text 和最新画面核实。不要点击入口。未能确认时以 BLOCKED 开头。'));
          } else if (!runtime.stats.actions && !runtime.pendingVerification && premature++ === 0 && /右键|右鍵|right[- ]click/i.test(intent)) {
            const method = runtime.browser ? 'web.rightClick(ref) 或 web.rightClick({x,y})' : 'cua("right_click",{...w,element_token})';
            agent.steer(userMessage('本轮尚未操作。需要右键时可用 ' + method + '。请核对目标后按原任务执行并回读。仍无法核实时以 BLOCKED 开头。'));
          }
          return;
        }
        if ((!runtime.observed || runtime.pendingVerification || !answer || message.stopReason === 'length') && premature++ < 2) {
          agent.steer(userMessage('还缺少完成证据。先用 run_script 读取指定目标的最新实际界面，核实结果再答复。确实受阻时用 BLOCKED 开头。'));
        } else if (runtime.delegation && runtime.observed && !runtime.pendingVerification &&
                   !report && premature++ < 2) {
          agent.steer(userMessage('只整理已有结果，不要重新操作。最后仅返回 JSON，包含 status、summary、result 对象和 evidence 非空字符串数组。'));
        }
        return;
      }
      const bad = toolResults.some(r => r.isError || r.details?.failed);
      errors = bad ? errors + 1 : 0;
      const fingerprint = resultKey(toolResults);
      repeats = previous === fingerprint ? repeats + 1 : 0;
      previous = fingerprint;
      // 同一脚本内的批量检查只算一轮。切换到新内容即可继续，无须重新发起任务。
      stalledTurns = web?.stalls ? stalledTurns + 1 : 0;
      repeatedRead = !bad && repeats >= 5 && toolResults.every(r =>
        r.details?.calls?.length && r.details.calls.every(name => name === 'get_window_state'));
      if (web && (repeatedRead || (stalledTurns >= 3 && web.exhausted)) &&
          runtime.observed && !runtime.pendingVerification) finishing = true;
      if (finishing) finalAttempts++;
      if (errors >= 5 || (finalAttempts ? finalAttempts > 2 : repeats >= 5)) return { action: 'end' };
      const movements = toolResults.flatMap(r => r.details?.calls || []).filter(name => name === 'scroll' || name === 'drag');
      singleScrolls = movements.length === 1 ? singleScrolls + 1 : 0;
      if (finishing) {
        agent.steer(userMessage('已多次回到相同网页和查找结果。只整理现有证据并作答，不再操作。逐项核对原任务，仍缺少关键证据时明确说明缺口，委派任务标为 partial。'));
      } else if (web?.stalls >= 2 && !runtime.pendingVerification) {
        agent.steer(userMessage('页面没有新增证据。查找已包括屏幕外的内容，停止反复滚动或改写相同关键词。先用现有选项的 checked 和正文核对目标。足够就作答，否则只做能获得新证据且符合权限的操作。'));
      } else if (runtime.compare && !bad && toolResults.some(r => r.details?.scanned >= 3)) {
        agent.steer(userMessage('以上是实际逐屏截图的回读。已覆盖所需范围就直接比较并回答。需要复核原图请用 return await screen.review(采集序号)，不需要把页面滚回去。若还需点击，先回到该目标的实时画面。'));
      } else if (runtime.screen?.window && singleScrolls === (runtime.compare ? 1 : 2)) {
        agent.steer(userMessage(runtime.visualPlan === 'find' ?
          '若还没找到目标，直接 return await screen.scan({find:"完整名称"})，不要逐屏滑动。仅在用户要求点开普通条目时加 open:true。' :
          '如还需连续浏览，用一次 return await screen.scan({pages:剩余屏数含当前屏})。它会逐屏识别并保留各屏文字，默认向列表下方浏览。不要为每屏单开脚本。已获得证据就直接回答。'));
      } else if (turns === (runtime.fast ? 6 : 4) && !runtime.plan.length && errors < 2 && repeats < 2) {
        agent.steer(userMessage('若目标尚未完成，下一段脚本先用 await plan(["当前阶段及验证条件",...]) 更新剩余计划，然后继续执行。若已核实目标，直接给出结果。'));
      } else if (errors >= 2 || repeats >= 2 || turns % (runtime.fast ? 10 : 6) === 0) {
        const reason = errors || repeats ? '有连续错误或重复观察，请检查原因、更新目标和方法，避免重放副作用。' : '进入阶段核对。';
        agent.steer(userMessage(reason + '用 await reflect("已完成、证据、下一步") 记录进度，必要时更新 plan。若目标已由当前界面验证，直接结束。'));
      }
    },
  });
  const abort = () => agent.abort();
  signal?.throwIfAborted();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    await agent.prompt(task);
    for (;;) {
      signal?.throwIfAborted();
      if (runtime.blocked) throw new Error(runtime.blocked);
      const last = agent.state.messages.at(-1);
      if (last.role !== 'assistant') {
        if (errors >= 5 || repeats >= 5 || finishing) throw new Error('连续操作没有进展，已停止以免重复写入。最后操作 ' + (runtime.recent.at(-1)?.calls.join(', ') || '脚本校验'));
        throw new Error('达到 ' + maxTurns + ' 轮上限。请先检查界面，再根据需要调整 --max-turns。');
      }
      if (last.stopReason !== 'error' && last.stopReason !== 'aborted') {
        const answer = (connection.redact ?? clean)(answerText(last));
        if (/^BLOCKED\b/i.test(answer)) throw new Error(answer.replace(/^BLOCKED[\s:：-]*/i, ''));
        const report = runtime.delegation ? parseReport(answer) : undefined;
        if (incompleteInspection(intent, answer, report)) throw new Error(answer);
        if (!runtime.observed || runtime.pendingVerification || !answer || last.stopReason === 'length') {
          throw new Error('未得到经过界面回读的完整结果，不能确认完成。');
        }
        if (runtime.delegation && !report) throw new Error('未得到可验证的结构化结果，请核对实际进度。');
        if (!runtime.delegation) {
          try { await runtime.learn(); } catch (e) { log('任务已结束，保存工具模板失败。' + clean(e.message)); }
        }
        return { answer: report?.summary ?? answer, turns, ...runtime.stats, ...(report && { report }) };
      }
      const error = modelFailure(connection, last.errorMessage || agent.state.errorMessage || '模型请求中断。');
      const overflow = /context.{0,30}(length|exceed|window|limit)|too many tokens/i.test(error);
      if (recovery >= 2 || turns >= maxTurns || (!transient(error) && !overflow)) throw new Error(error);
      force = overflow;
      log('恢复中断的模型请求，保留工具执行结果。');
      // 只去掉失败的助手消息。已提交的工具结果保留，禁止由恢复逻辑重放。
      agent.state.messages = agent.state.messages.slice(0, -1);
      await delay(800 * 2 ** recovery++, undefined, { signal });
      await agent.continue();
    }
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}
