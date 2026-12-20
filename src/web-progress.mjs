import { digest, label } from './web-tabs.mjs';
import { clean } from './model.mjs';

export const choiceRole = node => node.role === 'AXRadioButton' && node.subrole !== 'AXTabButton' ? 'radio' :
  node.role === 'AXCheckBox' ? 'checkbox' : undefined;

// Chrome 的单选按钮即使选中也可能一直返回 selected:false。不能把缺失值、混合态当成未选中。
export function checked(node) {
  const value = node.checked ?? node.value;
  if ([true, 1, '1', 'true'].includes(value)) return true;
  if ([false, 0, '0', 'false'].includes(value)) return false;
  if (value == null && node.selected === true) return true;
  return null;
}

export const folded = text => text.normalize('NFKC').toLowerCase().replace(/[\s\u200b\u00ad]+/gu, '');

export function inView(node, area) {
  const f = node.frame;
  return !!(f && f.w > 1 && f.h > 1 && f.x < area.x + area.w && f.y < area.y + area.h &&
    f.x + f.w > area.x && f.y + f.h > area.y);
}

// 使用整个已授权网页的语义状态。筛选词、引用代次、截图编码及浏览器工具栏都不能代表页面进度。
export function pageFacts(state, page, nodes) {
  const document = [state.pid, state.window_id, page.url, label(page)], viewport = [], scrollbars = [], headings = [];
  let enabled = 0, disabled = 0, selected = 0, unknown = 0, body = false, anchor = false, visible = 0;
  for (const node of nodes) {
    if (node.role === 'AXScrollBar' && node.value != null && String(node.value).trim() && Number.isFinite(+node.value)) {
      scrollbars.push(+node.value);
    }
    const role = choiceRole(node);
    const name = label(node);
    if (!name && !role) continue;
    const value = role && checked(node);
    if (role) {
      if (node.enabled === false) disabled++;
      else enabled++;
      if (value === true) selected++;
      if (value === null) unknown++;
    }
    if (node.role === 'AXHeading' && headings.length < 12) headings.push(clean(name).slice(0, 70));
    document.push([node.role, name, node.url, node.automation_id, node.enabled !== false, value]);
    if (name && node.role !== 'AXGroup' && node.frame?.h > 1 && node.frame.w > 1) {
      // 固定的页眉页脚可能始终不动。保留屏外正文的位置，避免把向目标滚动误判为停在边界。
      const y = node.frame.y - page.frame.y;
      viewport.push([document.length, Math.round(y / 16)]);
      if (inView(node, page.frame)) {
        visible++;
        if (y > page.frame.h * 0.18) body = true;
        if (y > page.frame.h * 0.1 && y < page.frame.h * 0.9 &&
            (role || ['AXHeading', 'AXStaticText', 'AXImage'].includes(node.role))) anchor = true;
      }
    }
  }
  return {
    document: digest(JSON.stringify(document)), viewport: digest(JSON.stringify([viewport, scrollbars])),
    // 缺少足够的网页结构时，文字不变不代表画面不变（例如画布、视频或虚拟列表）。
    measurable: !state.truncated && body && visible >= 3 && (anchor || scrollbars.length > 0),
    headerOnly: !body && visible >= 8 && !enabled,
    enabled, disabled, headings, truncated: !!state.truncated,
    ...(enabled + disabled && { selection: { total: enabled + disabled, selected, unknown, partial: !!state.truncated } }),
  };
}

function remember(list, value) {
  list.push(value);
  if (list.length > 16) list.shift();
}

// 只保留本任务最近的查找和滚动。每次仍由浏览器重新验证页面及令牌，不能缓存可操作引用。
export class WebProgress {
  lookups = [];
  paths = [];
  unapplied = [];
  stalls = 0;
  repeats = 0;

  reset() {
    this.lookups.length = this.paths.length = this.unapplied.length = this.stalls = this.repeats = 0;
    this.scroll = undefined;
  }

  // 只对能唯一核实、点击后仍明确为未选的单选项生效。其他选项和已更新的页面照常可用。
  unchangedChoice(observation, facts) {
    return !facts.truncated && facts.document === this.document && this.unapplied.includes(observation);
  }

  beforeScroll(facts, direction, amount) {
    // 同一脚本也可能不经 web.read 连续滚动。下一次操作前的真实窗口状态可用来核对上一段路径。
    if (this.scroll && !this.scroll.skip && this.scroll.facts.measurable && this.scroll.facts.document === facts.document) {
      remember(this.paths, this.scroll.key);
    }
    const key = [facts.document, facts.viewport, direction, amount].join('/');
    const skip = facts.measurable && this.paths.filter(x => x === key).length >= 2;
    this.scroll = { key, facts, skip };
    return skip;
  }

  observe(state, summary, transition) {
    const facts = state.facts;
    if (!facts) return;
    const scroll = this.scroll;
    this.scroll = undefined;
    const skipped = ['already_selected', 'unchanged_choice'].includes(transition?.status);
    const item = summary.lastChoice;
    const failedChoice = item?.status === 'sent' && item.role === 'radio' &&
      item.wasChecked === false && item.checked === false && transition?.observation;
    if (facts.document !== this.document || state.contextMenu || (transition && !skipped && !failedChoice)) {
      this.reset();
      this.document = facts.document;
    }
    let repeated = false;
    if (scroll && scroll.facts.document === facts.document && scroll.facts.measurable && facts.measurable) {
      const unchanged = scroll.facts.viewport === facts.viewport;
      repeated = scroll.skip || unchanged || this.paths.includes(scroll.key);
      if (!scroll.skip) remember(this.paths, scroll.key);
      if (repeated) summary.notice ??= scroll.skip ? '已跳过重复滚动。此前在相同位置按同一方向反复滚动，请依据控件和文字继续。' :
        unchanged ? '滚动后可见内容未变，请检查是否到达边界，优先使用现有控件。' : '已回到浏览过的范围，不要来回滚动。';
    }
    const find = state.find;
    if (find && !find.partial && find.scope === 'document' && !state.contextMenu) {
      const duplicate = this.lookups.some(item => item.key === find.key);
      const same = duplicate || (find.matches > 0 && !!find.result && this.lookups.some(item => item.result === find.result));
      repeated ||= same;
      if (same) summary.find.repeated = true;
      remember(this.lookups, find);
      if (!same && find.matches) this.paths.length = 0;
      if (same || !find.matches) {
        if (facts.headings.length) summary.find.headings = facts.headings;
        summary.notice ??= (same ? '已查过相同内容。' : '当前网页的可读取内容中无匹配。') +
          '查找已包含屏幕外的控件。请依据现有文字和 choices 操作，必要时查看完整页面或截图。';
      }
    }
    if (failedChoice) {
      remember(this.unapplied, transition.observation);
      summary.notice = '点击后回读仍未选中。请核对页面提示，内容未变时不要重发同一点击。';
    }
    if (skipped) {
      repeated = true;
      summary.notice = transition.status === 'already_selected' ? '已选中，本次未重复点击。请核对选中状态，继续下一项。' :
        '该项点击后未选中，页面仍未变化。本次未重复点击，请检查提示或说明缺口。';
    }
    if (repeated || (find && !find.partial && !find.matches && find.scope === 'document')) {
      this.stalls++;
      if (repeated) this.repeats++;
    } else if (find?.matches || scroll || transition) {
      this.stalls = this.repeats = 0;
    }
  }

  get exhausted() {
    // 连换多个没有结果的新关键词也属于无效查找，只有完整整页查询才参与计数。
    return (this.stalls >= 6 && this.repeats >= 3) ||
      (this.stalls >= 8 && this.lookups.length >= 8 && this.lookups.slice(-8).every(item => !item.matches));
  }
}
