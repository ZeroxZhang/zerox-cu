// 仅复制到临时模拟包。没有 Cua Driver、系统输入或获取真实窗口的能力。
// 不读取任务或上下文，回执只能在模拟按钮被点击后产生。
import { randomInt } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const target = { pid: 424242, window_id: 7 };
const state = { field: 'initial', receipt: 'Not yet', clicks: 0 };
const file = new URL('../../../../../fixture-result.json', import.meta.url);

export class Driver {
  catalog = new Map([
    ['get_window_state', 'Read current test window', {}],
    ['set_value', 'Replace text using element_token', { element_token: 'string', value: 'string' }],
    ['click', 'Click by element_token', { element_token: 'string' }],
  ].map(([name, description, extra]) => {
    const props = { pid: 'integer', window_id: 'integer', ...extra };
    return [name, { name, description, inputSchema: { required: Object.keys(props),
      properties: Object.fromEntries(Object.entries(props).map(([k, type]) => [k, { type }])) } }];
  }));
  async start() {}
  async close() {}
  async inspect() { return { version: 'VirtualDriver (test only)', accessibility: true, screen_recording: false }; }
  async call(name, input) {
    if (input.pid !== target.pid || input.window_id !== target.window_id) throw new Error('Only the test window exists');
    if (name === 'get_window_state') {
      const tree_markdown = [
        'AXTextField "Probe field" element_token="field" value=' + JSON.stringify(state.field),
        'AXButton "Probe button" element_token="button"',
        'AXStaticText "Receipt" value=' + JSON.stringify(state.receipt),
      ].join('\n');
      return { structuredContent: { ...target, tree_markdown } };
    }
    if (name === 'set_value' && input.element_token === 'field' && typeof input.value === 'string') {
      state.field = input.value;
    } else if (name === 'click' && input.element_token === 'button') {
      state.clicks++;
      state.receipt = String(randomInt(100000, 1000000));
    } else throw new Error('Use set_value on field or click on button');
    writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
    return { structuredContent: { ok: true } };
  }
}
