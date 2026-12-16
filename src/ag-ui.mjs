import { EventType as Type } from '@ag-ui/core';
import { EventSchemas, RunAgentInputSchema } from '@ag-ui/core/schemas';
import { clean } from './model.mjs';
import { httpUrl } from './browser.mjs';
import { validateTabs } from './web-tabs.mjs';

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
  if (lease?.tabs != null) validateTabs(lease.tabs);
  if (lease && (!history.length || ![lease.pid,lease.window_id,lease.tabCount].every(n => Number.isSafeInteger(n) && n > 0) ||
      !Number.isSafeInteger(lease.tab) || lease.tab < 0 || lease.tab >= lease.tabCount ||
      typeof lease.bundle !== 'string' || httpUrl(lease.href) !== lease.href)) throw new Error('上一次的窗口标识不完整，请新建任务。');
  return { threadId, runId, history, lease, task: messages.at(-1).content };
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
    } else if (['recipes', 'notice'].includes(event.type)) {
      send({ type: Type.CUSTOM, name: 'zerox-cu.' + event.type, value: event });
    }
  };
}
