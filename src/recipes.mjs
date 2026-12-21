import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const webActions = new Set(['go', 'click', 'rightClick', 'hover', 'scroll', 'type']);
const nativeActions = new Set(['click', 'right_click', 'press_key', 'hotkey', 'type_text', 'scroll', 'set_value', 'double_click', 'run_steps']);

// 只把观察验证过的操作类型抽成模板。输入、页面、图像、窗口标识和模型代码一律不落盘。
export function deriveRecipe(mode, trace) {
  const web = mode === 'web';
  const tail = web ? 'read' : 'get_window_state';
  const allowed = web ? webActions : nativeActions;
  const steps = [];
  for (const name of trace) {
    if (name === tail) {
      if (steps.length && steps.length <= 5) {
        const id = mode + '_' + steps.join('_') + '_read';
        return { id, mode, steps };
      }
      steps.length = 0;
    } else if (allowed.has(name)) {
      if (steps.at(-1) !== name) steps.push(name);
    } else steps.length = 0;
  }
}

// 内置操作随引擎提供，首次使用即可调用，不写入用户的模板目录。
const builtIns = new Map([
  deriveRecipe('web', ['hover', 'read']),
  deriveRecipe('web', ['rightClick', 'read']),
  deriveRecipe('desktop', ['right_click', 'get_window_state']),
].map(recipe => [recipe.id, { ...recipe, builtIn: true }]));

export class Recipes {
  items = new Map();
  constructor(directory = join(homedir(), '.local/share/flash-cu/tools')) {
    this.directory = directory;
  }

  async load() {
    const files = await readdir(this.directory).catch(e => { if (e.code === 'ENOENT') return []; throw e; });
    for (const file of files.filter(name => /^[0-9a-f]{20}\.json$/.test(name)).slice(0, 80)) {
      try {
        const { mode, steps } = JSON.parse(await readFile(join(this.directory, file), 'utf8'));
        if (!['web', 'desktop'].includes(mode) || !Array.isArray(steps) || steps.length > 5) continue;
        const valid = deriveRecipe(mode, [...steps, mode === 'web' ? 'read' : 'get_window_state']);
        if (valid && !builtIns.has(valid.id) && JSON.stringify(valid.steps) === JSON.stringify(steps)) this.items.set(valid.id, valid);
      } catch { /* 单个损坏的模板不影响其他工具。 */ }
    }
    return this;
  }

  async learn(mode, trace) {
    const recipe = deriveRecipe(mode, trace);
    if (!recipe || builtIns.has(recipe.id) || this.items.has(recipe.id) || this.items.size >= 80) return;
    const file = createHash('sha256').update(recipe.id).digest('hex').slice(0, 20) + '.json';
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    try {
      await writeFile(join(this.directory, file), JSON.stringify(recipe) + '\n', { mode: 0o600, flag: 'wx' });
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    this.items.set(recipe.id, recipe);
    return recipe.id;
  }

  list(mode) {
    return [...this.items.values(), ...builtIns.values()].filter(x => !mode || x.mode === mode);
  }

  async use(mode, id, args, act) {
    const recipe = builtIns.get(id) ?? this.items.get(id);
    if (!recipe || recipe.mode !== mode) throw new Error('找不到当前模式的模板 ' + id);
    const { inputs, target = {}, read = {} } = args || {};
    if (!Array.isArray(inputs) || inputs.length !== recipe.steps.length) {
      throw new Error('inputs 需要按顺序传入每步参数，重复步骤可传数组。步骤为 ' + recipe.steps.join(' → '));
    }
    if (mode === 'desktop' && (!target.pid || !target.window_id)) throw new Error('缺少当前窗口 target={pid,window_id}。');
    let result;
    for (const [i, step] of recipe.steps.entries()) {
      const list = Array.isArray(inputs[i]) ? inputs[i] : [inputs[i]];
      if (!list.length || list.length > 64) throw new Error('每步可重复 1 到 64 次。');
      if (['rightClick', 'right_click'].includes(step) && list.length !== 1) throw new Error('右键后请先核对菜单，不能批量重复。');
      if (step === 'hover' && list.length !== 1) throw new Error('悬停后请先核对界面，不能批量重复。');
      for (const arg of list) result = await act(step, mode === 'web' ? arg : { ...arg, ...target });
    }
    if (['rightClick', 'hover'].includes(recipe.steps.at(-1)) && !Object.keys(read).length) return result;
    return mode === 'web' ? act('read', read) : act('get_window_state', { ...read, ...target });
  }
}
