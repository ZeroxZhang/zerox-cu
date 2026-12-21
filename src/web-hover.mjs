import { clean } from './model.mjs';
import { inView } from './web-progress.mjs';
import { label } from './web-tabs.mjs';

const identity = node => JSON.stringify([node.role, label(node), node.url, node.automation_id, node.enabled !== false]);
const readable = new Set(['AXStaticText', 'AXHeading', 'AXImage', 'AXHelpTag', 'AXToolTip']);
const location = node => [node.frame.x, node.frame.y, node.frame.w, node.frame.h].join('/');
const textSlot = node => [node.role, node.parent_index, node.element_index, node.frame.x, node.frame.y].join('/');
const contains = (f, p) => p.x >= f.x && p.y >= f.y && p.x < f.x + f.w && p.y < f.y + f.h;
const textPoint = new Set(['AXHeading', 'AXStaticText', 'AXImage']);

// 菜单有时是 div 中的标题和说明。只有最新画面上的非控件文字才提供定位点。
// 按钮内的文字沿用按钮本身，不能靠子节点绕过禁用状态或把提示框当作按钮。
function labelCandidates(nodes, control) {
  const excluded = new Set(), result = new Set();
  for (const node of nodes) {
    const blocked = excluded.has(node.parent_index) || node.enabled === false || control(node) ||
      node.role === 'AXHelpTag' || node.role === 'AXToolTip';
    if (!blocked && textPoint.has(node.role)) result.add(node);
    if ((blocked || (node.role === 'AXHeading' && label(node))) && node.element_index != null) {
      excluded.add(node.element_index);
    }
  }
  return result;
}

// 只比较网页内可见的控件和文字。先抵消原位置不变的同名项，再抵消被菜单挤动的原有内容。
// 不比较令牌、树编号或浏览器工具栏。新增内容也可能来自异步刷新，不推断它们一定属于菜单。
export class HoverChanges {
  targets = new Set();

  constructor(nodes, area, control, point) {
    this.control = control;
    this.point = point;
    this.area = area;
    this.before = new Map();
    this.slots = new Set();
    for (const node of this.visible(nodes, area)) {
      if (node.role === 'AXStaticText') this.slots.add(textSlot(node));
      const key = identity(node);
      if (!this.before.has(key)) this.before.set(key, []);
      this.before.get(key).push(location(node));
    }
  }

  sameTrigger(point, area) {
    return Math.abs(point.x - this.point.x) < 1 && Math.abs(point.y - this.point.y) < 1 &&
      ['x', 'y', 'w', 'h'].every(key => area[key] === this.area[key]);
  }

  visible(nodes, area) {
    return nodes.filter(n => inView(n, area) && (this.control(n) || (readable.has(n.role) && label(n))));
  }

  added(nodes, area) {
    const old = new Map(Array.from(this.before, ([key, frames]) => [key, frames.slice()]));
    return this.visible(nodes, area).filter(node => {
      const frames = old.get(identity(node));
      if (!frames?.length) return true;
      const i = frames.indexOf(location(node));
      if (i < 0) return true;
      frames.splice(i, 1);
      return false;
    }).filter(node => {
      const moved = old.get(identity(node));
      // 倒计时和实时统计只替换原有文字，不应提前结束对延迟菜单的等待。
      if (!moved?.length) return node.role !== 'AXStaticText' || !this.slots.has(textSlot(node));
      moved.pop();
      return false;
    });
  }

  describe(nodes, area, generation, refs, image, scoped) {
    const items = [], text = new Set();
    const added = this.added(nodes, area);
    this.targets = new Set(added);
    this.image = image;
    if (scoped) return;
    for (const node of added) {
      const name = clean(label(node)).slice(0, 180);
      if (this.control(node) && items.length < 40) {
        const ref = 'p' + generation + ':' + node.element_index;
        refs.set(ref, node);
        items.push({ name: name || node.role.slice(2).toLowerCase(), ref });
      } else if (name && text.size < 16) text.add(name);
    }
    if (image) {
      const candidates = labelCandidates(nodes, this.control);
      for (const [i, node] of added.entries()) {
        if (items.length >= 40) break;
        if (!candidates.has(node)) continue;
        const ref = 'v' + generation + ':' + i;
        refs.set(ref, node);
        items.push({ name: clean(label(node)).slice(0, 180), ref, kind: 'text' });
      }
    }
    return { hover: { items, text: [...text] } };
  }

  // 菜单收起、同名选项移位或被底层控件替代后，不能沿用上次的引用或坐标。
  matches(nodes, area, old, fresh, point) {
    const targets = old ? (this.targets.has(old) ? [old] : []) :
      [...this.targets].filter(n => contains(n.frame, point));
    if (!targets.length) return true;
    const current = this.added(nodes, area);
    if (old && !this.control(old) && !labelCandidates(nodes, this.control).has(fresh)) return false;
    return targets.every(n => current.some(x => (!old || x === fresh) &&
      identity(n) === identity(x) && location(n) === location(x)));
  }

  // 没有 AX 节点的浮层也可能收起。只在内存中比对两张网页截图的落点附近，
  // 忽略页面其他位置的计时器和动图。无法确认时重新读取，不回落到底层控件。
  async samePoint(image, rect, pos, crop, signal) {
    if (!this.image?.data || !image?.data) return false;
    if (image.data === this.image.data) return true;
    const area = { width: 40, height: 32,
      left: Math.max(0, Math.min(rect.width - 40, Math.floor(pos.x - rect.left) - 20)),
      top: Math.max(0, Math.min(rect.height - 32, Math.floor(pos.y - rect.top) - 16)) };
    const meta = { screenshot_width: rect.width, screenshot_height: rect.height };
    const [before, after] = await Promise.all([this.image, image].map(x => crop(x, meta, area, signal)));
    return !!before?.data && before.data === after?.data;
  }
}
