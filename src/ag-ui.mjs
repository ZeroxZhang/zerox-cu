import { EventType as Type } from '@ag-ui/core';
import { EventSchemas, RunAgentInputSchema } from '@ag-ui/core/schemas';
import { clean } from './model.mjs';
import { httpUrl } from './browser.mjs';
import { validateTabs } from './web-tabs.mjs';

// 中断记录只接收有界的文字摘要。历史脚本、控件引用、图片和任意工具参数都不能恢复执行。
function readRecovery(value) {
  if (value == null) return;
  const valid = (list, max) => Array.isArray(list) && list.length <= max && list.every(s => typeof s === 'string');
  if (!Number.isSafeInteger(value.steps) || value.steps < 0 || typeof value.pending !== 'boolean' ||
      !valid(value.plan, 16) || !valid(value.recent, 12) || typeof value.issue !== 'string' ||
      typeof value.progress !== 'string') throw new Error('上次任务的进度不完整，请核对目标。');
  return { steps: value.steps, pending: value.pending, plan: value.plan.map(s => clean(s).slice(0, 240)),
    recent: value.recent.map(s => clean(s).slice(0, 240)), issue: clean(value.issue).slice(0, 900),
    progress: clean(value.progress).slice(0, 750) };
}

// AG-UI 使用本机管道传输。前端的 tools 和 context 不能扩展模型工具权限。
export function readThread(input) {
  const parsed = RunAgentInputSchema.safeParse(input);
  if (!parsed.success) throw new Error('无法解析对话，请重新创建任务。');
  const { messages, tools, context, state, threadId, runId } = parsed.data;
  if (tools.length || context.length || !messages.length || messages.length > 17 ||
      messages.some((m, i) => m.role !== (i % 2 ? 'assistant' : 'user') || typeof m.content !== 'string' || m.toolCalls?.length) ||
      messages.at(-1).role !== 'user') throw new Error('该对话包含不支持的操作或消息。');
  const history = messages.slice(0, -1).map(m => ({ role: m.role, content: clean(m.content).slice(0, 3600) }));
  const lease = state?.lease;
  const recovery = readRecovery(state?.recovery);
  if (lease?.tabs != null) validateTabs(lease.tabs);
  if (lease?.menu != null) {
    const { kind, key, expires } = lease.menu;
    if (lease.hop != null || !['page', 'browser'].includes(kind) || typeof key !== 'string' ||
        !/^[0-9a-f]{64}$/.test(key) || !Number.isSafeInteger(expires) || expires > Date.now() + 120000) {
      throw new Error('无法核对上次的右键菜单，请重新选择页面。');
    }
    lease.menu = { kind, key, expires };
  }
  if (lease?.hop != null) {
    const { target, strip, expires } = lease.hop;
    const key = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
    if (!recovery?.pending || !key(target) || (strip != null && !key(strip)) ||
        !Number.isSafeInteger(expires) || expires > Date.now() + 120000) throw new Error('无法核对中断时的跳转，请重新选择页面。');
  }
  if (lease && ((!history.length && !recovery) || ![lease.pid,lease.window_id,lease.tabCount].every(n => Number.isSafeInteger(n) && n > 0) ||
      !Number.isSafeInteger(lease.tab) || lease.tab < 0 || lease.tab >= lease.tabCount ||
      typeof lease.bundle !== 'string' || httpUrl(lease.href) !== lease.href)) throw new Error('上一次的窗口标识不完整，请新建任务。');
  return { threadId, runId, history, lease, recovery, task: messages.at(-1).content };
}

export function eventStream({ threadId, runId }, write) {
  const send = event => write(EventSchemas.parse({ ...event, timestamp: Date.now() }));
  const ids = { threadId, runId };
  const messageId = runId + '-answer';
  let terminal = false;
  let stepName;
  let state = {};
  send({ type: Type.RUN_STARTED, ...ids });
  function finishStep() {
    if (stepName) send({ type: Type.STEP_FINISHED, stepName });
    stepName = undefined;
  }
  return event => {
    if (terminal) return;
    if (event.type === 'step') {
      finishStep();
      stepName = String(event.number);
      send({ type: Type.STEP_STARTED, stepName });
    } else if (event.type === 'observed') {
      send({ type: Type.ACTIVITY_SNAPSHOT, messageId: runId + '-step-' + event.number,
        activityType: 'zerox-cu.step', content: event });
      finishStep();
    } else if (event.type === 'result') {
      finishStep();
      const { answer, ...result } = event;
      send({ type: Type.TEXT_MESSAGE_START, messageId, role: 'assistant' });
      send({ type: Type.TEXT_MESSAGE_CONTENT, messageId, delta: answer });
      send({ type: Type.TEXT_MESSAGE_END, messageId });
      send({ type: Type.RUN_FINISHED, ...ids, result });
      terminal = true;
    } else if (event.type === 'error') {
      finishStep();
      send({ type: Type.RUN_ERROR, message: clean(event.message) || '任务中断。' });
      terminal = true;
    } else if (['action','plan','phase','browser'].includes(event.type)) {
      state = { ...state, [event.type]: event };
      send({ type: Type.STATE_SNAPSHOT, snapshot: { ...state, last: event.type } });
    } else if (['recipes', 'notice', 'checkpoint'].includes(event.type)) {
      send({ type: Type.CUSTOM, name: 'zerox-cu.' + event.type, value: event });
    }
  };
}
