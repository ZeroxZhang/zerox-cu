import { browserControls, digest, label } from './web-tabs.mjs';

// 原生菜单有时含有剪贴板、账号和扩展信息。只向网页任务提供固定的页面命令。
const inspect = /^(?:检查|检查元素|檢查|檢查元素|Inspect|Inspect Element|検証|要素を調査)$/i;
const other = /^(?:复制|複製|全选|全選|复制链接地址|複製連結網址|复制图片地址|複製圖片網址|复制图片|複製圖片|Copy|Copy (?:Link|Image) (?:Address|Location)|Copy Image|Select All)$/i;
const lifetime = 120000;

// 只匹配任务窗口的直属弹出菜单，排除菜单栏、侧栏、网页内部及其他窗口。
export function popupMenus(state) {
  const controls = browserControls(state);
  const root = controls.find(x => x.role === 'AXWindow' && x.parent_index == null);
  if (root?.element_index == null) return [];
  return controls.filter(x => x.role === 'AXMenu' && x.parent_index === root.element_index &&
    x.frame?.w > 1 && x.frame.h > 1 && !x.protected && x.element_index != null);
}

function anchored(f, p) {
  // 靠近屏幕边缘时菜单会向左或向上展开。
  return p && Math.min(Math.abs(p.x - f.x), Math.abs(p.x - f.x - f.w)) <= 14 &&
    p.y >= f.y - 14 && p.y <= f.y + f.h + 14;
}

export function pageMenuItems(nodes, area) {
  const parents = new Set();
  return nodes.filter(node => {
    const inside = parents.has(node.parent_index);
    if ((node.role === 'AXMenu' || inside) && node.element_index != null) parents.add(node.element_index);
    const f = node.frame;
    return (node.role === 'AXMenuItem' || (inside && ['AXButton', 'AXLink'].includes(node.role))) &&
      node.element_token && node.enabled !== false && label(node) && f?.w > 1 && f.h > 1 &&
      f.x < area.x + area.w && f.y < area.y + area.h && f.x + f.w > area.x && f.y + f.h > area.y;
  });
}

const identity = node => JSON.stringify([node.role, label(node), node.url, node.automation_id]);

// 只在刚发出的右键之后短暂等待菜单出现。选项用最新快照编号表示，执行时再校验整组菜单。
export class ContextMenu {
  constructor(point, prior = []) {
    this.point = point;
    this.prior = new Set(prior.map(identity));
    this.started = Date.now();
  }

  // 对话只带走短时有效的摘要。恢复时仍需重新读取同一窗口、页面和菜单，绝不恢复控件令牌。
  static resume(stamp) {
    if (!stamp || stamp.expires <= Date.now()) return;
    const menu = new ContextMenu();
    menu.confirm(stamp);
    menu.started = stamp.expires - lifetime;
    return menu;
  }

  // 动画期间菜单内容可能还在填充，只固定最终交付给模型的那一帧。
  confirm({ kind, key }) {
    this.kind = kind;
    this.key = key;
  }

  match(state, menus) {
    if (menus.length !== 1 || (!this.key && !anchored(menus[0].frame, this.point))) return;
    const menu = menus[0];
    const entries = state.elements.filter(x => x.parent_index === menu.element_index && x.role === 'AXMenuItem');
    const f = menu.frame;
    const items = entries.filter(x => x.element_token && x.enabled !== false && !x.protected &&
      (inspect.test(label(x)) || other.test(label(x))) && x.actions?.includes('AXPress') &&
      entries.filter(y => label(y) === label(x)).length === 1 &&
      x.frame?.w > 1 && x.frame.h > 1 && x.frame.x >= f.x - 1 && x.frame.y >= f.y - 1 &&
      x.frame.x + x.frame.w <= f.x + f.w + 1 && x.frame.y + x.frame.h <= f.y + f.h + 1);
    const key = digest(JSON.stringify([state.pid, state.window_id, f.x, f.y, f.w, f.h,
      entries.map(x => [identity(x), x.enabled]), items.map(identity)]));
    if (this.key && this.key !== key) return;
    return { key, items };
  }

  describe(state, menus, nodes, area, generation, refs) {
    const elapsed = Date.now() - this.started;
    if (elapsed > lifetime || (!this.kind && elapsed > 3500)) return;
    if (menus.length) {
      if (this.kind === 'page') return;
      const match = this.match(state, menus);
      if (!match) return;
      this.stamp = { kind: 'browser', key: match.key, expires: this.started + lifetime };
      this.generation = generation;
      return { kind: 'browser', items: match.items.map((item, i) => ({
        name: label(item), ref: 'm' + generation + ':' + i,
      })) };
    }
    if (this.kind === 'browser') return;
    const added = pageMenuItems(nodes, area).filter(node => !this.prior.has(identity(node)));
    if (!added.length) return;
    const key = digest(JSON.stringify([state.pid, state.window_id, added.map(identity)]));
    if (this.key && this.key !== key) return;
    this.stamp = { kind: 'page', key, expires: this.started + lifetime };
    // 长文档中的菜单可能排在常规分页上限之后，仍要给出可点击的最新页面引用。
    return { kind: 'page', items: added.slice(0, 48).map(node => {
      const ref = 'p' + generation + ':' + node.element_index;
      refs.set(ref, node);
      return { name: label(node).slice(0, 180), ref };
    }) };
  }

  selection(state, menus, name, ref) {
    const match = this.kind === 'browser' && Date.now() - this.started <= lifetime && this.match(state, menus);
    if (!match) throw new Error('右键菜单已经变化或无法核实来源，未操作。请重新 web.read()。');
    if (name === 'browser_dismiss_menu') return { dismiss: true };
    const item = name === 'browser_click' && match.items.find((_, i) => ref === 'm' + this.generation + ':' + i);
    if (!item) throw new Error('请使用最新 contextMenu 中的选项点击，或用 web.dismissMenu() 关闭本次菜单。');
    return { token: item.element_token, inspect: inspect.test(label(item)) };
  }
}
