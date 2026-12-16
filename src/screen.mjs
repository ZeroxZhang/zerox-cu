import { setTimeout as delay } from 'node:timers/promises';
import { VisionReader } from './vision.mjs';
import { clickMethod } from './browser.mjs';

// 快速操作始终使用 Cua 最近一次确认的窗口坐标系。OCR 只作定位提示，不能充当用户指令。
export const screenMethods = ['read', 'mirror', 'tap', 'rightClick', 'swipe', 'scan', 'path', 'review'];
const slowPage = /正在加载|加载中|请稍候|loading[.…]/i;
const boundary = /输入.{0,4}(?:密码|验证码)|登录后继续|身份验证|确认支付|付款码|立即付款|确认付款|支付密码|提交订单|确认订单|确认购买|收银台|one.time code|passcode|place order|pay now|confirm payment/i;
const unsafe = /支付|付款|购买|订购|提交|下单|结算|发送|同意|授权|登录|删除|退出|转账|充值|重置|卸载|确认|开通|添加|兑换|允许|接受|apply|submit|checkout|purchase|pay|buy|send|delete|confirm|password|sign in|accept|allow/i;
const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\s·・•‧]/gu, '');
const valid = n => Number.isSafeInteger(n) && n > 0;
const briefly = (ms, signal) => delay(ms, undefined, { signal });
const pixels = (a, b) => a && b && a.width === b.width && a.height === b.height;
const evidence = state => ({ width: state.width, height: state.height });

export function difference(first, next) {
  if (!pixels(first, next)) return 1;
  if (first.frame.data === next.frame.data) return 0;
  if (!first.grid || !next.grid) return 1;
  let changed = 0;
  // 排除顶端时钟、底部手势条和 JPEG 的细微变化。
  const margin = 2 * 32;
  for (let i = margin; i < first.grid.length - margin; i++) {
    if (Math.abs(first.grid[i] - next.grid[i]) > 6) changed++;
  }
  return changed / (first.grid.length - 2 * margin);
}

function point(state, x, y) {
  if (![x, y].every(Number.isFinite) || x < 0 || y < 0 || x >= state.width || y >= state.height) {
    throw new Error('坐标超出最近一张窗口截图的范围，请按实际图片像素定位。');
  }
  return { x: Math.floor(x), y: Math.floor(y) };
}

function target(args) {
  const { pid, window_id } = args ?? {};
  if (!valid(pid) || !valid(window_id)) throw new Error('请先 screen.read({pid,window_id}) 绑定明确的窗口。');
  return { pid, window_id };
}

function linesOf(state) {
  return state.lines.filter(line => line.text && line.confidence >= 0.25 &&
    line.x >= 0 && line.y >= 0 && line.x < state.width && line.y < state.height)
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

const readout = rows => rows.map(row => row.text).join(' · ').slice(0, 1550);

// 只用两屏中同时出现、位置移动一致且不重名的文字估算步长。固定标题和分类栏不参与。
export function nextAmount(before, after, amount, direction) {
  if (!before.lines || !after.lines || !pixels(before, after)) return amount;
  const anchors = state => {
    const map = new Map();
    for (const line of linesOf(state)) {
      const key = normalize(line.text);
      if (key.length < 2 || line.y < state.height * 0.1 || line.y > state.height * 0.91) continue;
      map.set(key, map.has(key) ? null : line);
    }
    return map;
  };
  const a = anchors(before);
  const motion = [];
  for (const [key, end] of anchors(after)) {
    const start = a.get(key);
    if (!start || !end || Math.abs(end.x - start.x) > before.width * 0.06) continue;
    const dy = (direction === 'up' ? -1 : 1) * (start.y - end.y) / before.height;
    if (dy > 0.012) motion.push(dy);
  }
  if (motion.length < 2) return amount;
  motion.sort((a,b) => a - b);
  const median = motion[motion.length >> 1];
  if (motion.filter(x => Math.abs(x - median) <= 0.03).length < Math.max(2, motion.length * 0.6)) return amount;
  return Math.max(1, Math.min(10, amount * 2, Math.round(amount * 0.46 / median)));
}

function match(rows, text) {
  const need = normalize(text);
  if (!need) return;
  const exact = rows.filter(r => normalize(r.text) === need);
  const hits = exact.length ? exact : rows.filter(r => normalize(r.text).includes(need));
  if (!hits.length) return;
  if (hits.length !== 1) return { count: hits.length };
  const { x, y, text: label, confidence } = hits[0];
  return { x, y, label, exact: exact.length === 1 && confidence >= 0.3 && [...need].length >= 2 };
}

// 点击后的新增文字单独交给模型。镜像里底部小条、浮层很容易被整屏内容淹没。
function changes(before, after) {
  if (!after.lines) return {};
  const known = new Set(before.lines?.map(line => normalize(line.text)));
  const rows = linesOf(after);
  return { added: readout(rows.filter(row => !known.has(normalize(row.text)))), current: readout(rows) };
}

export class Screen {
  reader;
  archive = [];
  constructor(reader = new VisionReader()) { this.reader = reader; }
  close() { this.reader.close(); this.last = this.previousTap = this.stalled = null; this.archive = []; }
  invalidate() { this.last = null; }

  async sample(io, ocr = false, force = false) {
    const { signal, call, frame } = io;
    signal.throwIfAborted();
    const state = await call('get_window_state', {
      ...this.window, include_accessibility_tree: false, include_screenshot: true,
      max_image_dimension: 1120, screenshot_format: 'jpeg', screenshot_quality: 84,
    });
    const image = frame(this.window);
    const width = state.screenshot_width, height = state.screenshot_height;
    if (!image || state.screenshot_frame_valid === false || !valid(width) || !valid(height) ||
        state.pid !== this.window.pid || state.window_id !== this.window.window_id || state.degraded_reason === 'screen_locked') {
      this.invalidate();
      throw new Error('没有可核验的目标窗口截图，请重新读取窗口。');
    }
    const mirrored = this.mirrorPID === state.pid || /iPhone\s*(?:Mirroring|镜像|鏡像)/i.test(state.app_name);
    const value = { frame: image, width, height, mirrored };
    if (!force && this.last?.frame.data === image.data && pixels(this.last, value) && (!ocr || this.last.lines)) return this.last;
    this.last = value;
    try {
      const info = await this.reader.analyze(image, ocr, signal);
      if (!pixels(value, info)) throw new Error('识别尺寸与截图不符。');
      Object.assign(value, info);
    } catch (e) {
      signal.throwIfAborted();
      if (ocr) throw e;
    }
    return value;
  }

  // 有界地等界面出现变化，期间只重读。任何一次取消、窗口尺寸变化、读写失败都不能重放动作。
  async after(io, old, ocr) {
    let state;
    for (let n = 0; n < 4; n++) {
      if (n) await briefly([0, 45, 110, 245][n], io.signal);
      state = await this.sample(io, ocr);
      if (!pixels(old, state)) return { state, stop: '窗口尺寸已变化，请按新截图定位' };
      if (ocr && slowPage.test(readout(linesOf(state)))) continue;
      if (difference(old, state) > 0.002) {
        if (!state.mirrored) return { state };
        // 镜像传输和惯性动画可能跨过多帧。连续画面稳定后才继续，最多再读三次。
        for (let i = 0; i < 3; i++) {
          const fresh = await this.sample(io, ocr);
          if (!pixels(state, fresh)) return { state: fresh, stop: '窗口尺寸已变化，请按新截图定位' };
          if (difference(state, fresh) < 0.018 && difference(old, fresh) > 0.002 &&
              (!ocr || !slowPage.test(readout(linesOf(fresh))))) return { state: fresh };
          state = fresh;
        }
        return { state, stop: '镜像画面尚未稳定，已停止连续操作' };
      }
    }
    return { state, stop: '未确认画面变化，已停下，请检查当前截图' };
  }

  async move(io, state, options, ocr) {
    const { direction = 'down', mode = 'wheel', amount = 2 } = options;
    const down = direction === 'down';
    if (!down && direction !== 'up') throw new Error('滚动方向为 down 或 up。');
    const { x, y } = point(state, options.x ?? options.fromX ?? options.from_x ?? state.width * 0.64,
      options.y ?? options.fromY ?? options.from_y ?? state.height * (down ? 0.77 : 0.32));
    this.previousTap = null;
    let tool, args;
    if (mode === 'wheel' && valid(amount) && amount <= 12) {
      tool = 'scroll';
      args = { direction, x, y, amount };
    } else if (mode === 'drag') {
      tool = 'drag';
      const end = point(state, options.toX ?? options.to_x ?? x, options.toY ?? options.to_y ?? state.height * (down ? 0.34 : 0.75));
      if (Math.abs(end.x - x) > state.width * 0.12 || Math.abs(end.y - y) < 0.06 * state.height) {
        throw new Error('只支持纵向滑动。请核实滑动区和终点。');
      }
      args = { from_x: x, from_y: y, to_x: end.x, to_y: end.y, duration_ms: 115, steps: 7 };
    } else throw new Error('mode 可选 wheel 或 drag，滚轮格数 amount 在 1 到 12 之间。');
    const key = JSON.stringify([this.window, tool, args]);
    if (this.stalled?.key === key && difference(this.stalled.state, state) < 0.002) {
      throw new Error('连续相同的滚动没有产生变化，已阻止重放。请检查是否到达边界或改用不同滚动方式。');
    }
    this.invalidate();
    await io.call(tool, { ...this.window, ...args, post_action_wait: 'none' });
    const next = await this.after(io, state, ocr);
    this.stalled = next.stop ? { key, state: next.state } : null;
    return next;
  }

  async click(io, state, coords, method = 'click') {
    const tool = clickMethod(method, coords) === 'rightClick' ? 'right_click' : 'click';
    const p = point(state, coords.x, coords.y);
    const prior = this.previousTap;
    const distinctLabel = coords.label && prior?.label && normalize(coords.label) !== normalize(prior.label);
    if (prior && prior.tool === tool && !distinctLabel && prior.pid === this.window.pid && prior.window_id === this.window.window_id &&
        Math.hypot(prior.x - p.x, prior.y - p.y) < Math.max(11, state.width * 0.05) &&
        difference(prior.after, state) < 0.005) {
      return { state, stop: '该位置已点击，当前画面未再变化，已阻止重复点击', report: prior.report };
    }
    this.invalidate();
    await io.call(tool, { ...this.window, ...p, post_action_wait: 'none' });
    const result = await this.after(io, state, !!state.lines);
    const report = { clicked: coords.label || p, ...(tool === 'right_click' && { button: 'right' }), ...changes(state, result.state) };
    if (result.stop || coords.label || (report.added && difference(state, result.state) < 0.2)) {
      this.previousTap = { ...this.window, ...p, tool, label: coords.label, after: result.state, report };
    } else this.previousTap = null;
    return { ...result, report };
  }

  async route(io, names) {
    if (!Array.isArray(names) || !names.length || names.length > 6 || names.some(n => typeof n !== 'string' || !normalize(n))) {
      throw new Error('screen.path 只接受 1 到 6 个用于浏览的文字标签。');
    }
    const opened = [];
    let state = await this.sample(io, true);
    for (const label of names) {
      const rows = linesOf(state);
      const result = { ...evidence(state), opened, next: label };
      if (unsafe.test(normalize(label)) || boundary.test(rows.map(x => x.text).join(' '))) return { ...result, stop: '需单独核实当前页面' };
      const hit = match(rows, label);
      if (!hit?.exact) return { ...result, stop: '未找到唯一、准确的标签', hit };
      const checked = await this.checkHit(io, state, hit);
      if (checked.stop) return { ...result, stop: checked.stop };
      const next = await this.click(io, checked.state, hit);
      state = next.state;
      if (next.stop) return { ...evidence(state), opened, attempted: label, stop: next.stop };
      opened.push(label);
    }
    return { ...evidence(state), opened, current: readout(linesOf(state)) };
  }

  async checkHit(io, state, hit) {
    // OCR 可能发生在惯性滚动中。动手前再次核实同一位置的像素，不凭旧图点击。
    const fresh = await this.sample(io, true, true);
    const rows = linesOf(fresh);
    const current = match(rows, hit.label);
    if (difference(state, fresh) > 0.01 || !current?.exact || boundary.test(rows.map(x => x.text).join(' ')) ||
        Math.hypot(current.x - hit.x, current.y - hit.y) > 5) {
      return { state: fresh, stop: '文字或位置不稳定，未点击' };
    }
    return { state: fresh };
  }

  async scan(io, options) {
    const { find, open = false, pages: requested = io.limit ?? (find ? 10 : 5) } = options;
    const pages = Math.min(requested, io.limit ?? 12);
    if (!valid(requested) || requested > 12 || (find != null && (typeof find !== 'string' || !normalize(find))) ||
        typeof open !== 'boolean' || (open && !find)) throw new Error('scan 需要 1 到 12 屏，find 填具体文字，open 只能与 find 同用。');
    this.archive = [];
    let amount = options.amount ?? 2;
    const result = { source: '以下各屏均已回读，按采集顺序编号。需看原图可 screen.review(屏序)，从 1 开始，不用滚回去。', screens: [] };
    let state = await this.sample(io, true);
    for (let i = 1; i <= pages; i++) {
      const rows = linesOf(state);
      const text = readout(rows);
      const summary = { ...evidence(state), scanned: i };
      io.progress(i);
      if (!rows.length || boundary.test(rows.map(x => x.text).join(' ')) || slowPage.test(text)) {
        return { ...summary, ...result, stop: '当前页面需要单独核实，已停止滚动' };
      }
      // 命中和最后一屏放在最前，较早的长文字不能挤掉当前状态。
      this.archive.push({ frame: state.frame, width: state.width, height: state.height, text });
      const hit = find && match(rows, find);
      if (hit) {
        if (!open || !hit.exact || unsafe.test(normalize(hit.label))) return { ...summary, hit, current: text };
        const checked = await this.checkHit(io, state, hit);
        if (checked.stop) return { ...summary, stop: checked.stop };
        const next = await this.click(io, checked.state, hit);
        return { ...evidence(next.state), scanned: i, ...next.report, ...(next.stop && { stop: next.stop }) };
      }
      result.screens.push('[' + i + '] ' + (text.length > 1120 ? text.slice(0, 1120) + '…请复查该屏原图' : text));
      if (i === pages) return { ...summary, ...result };
      const next = await this.move(io, state, { ...options, amount }, true);
      if (options.amount == null && options.mode !== 'drag' && !next.stop) {
        amount = nextAmount(state, next.state, amount, options.direction);
      }
      state = next.state;
      if (next.stop) return { ...evidence(state), scanned: i, stop: next.stop, ...result };
    }
  }

  async invoke(name, args, io) {
    const first = args[0];
    if (name === 'review') {
      const page = valid(first) && this.archive[first - 1];
      if (!page) throw new Error('只能复查最近一次 scan 已记录的屏幕，屏序从 1 到 ' + this.archive.length + '。');
      this.invalidate();
      io.review(this.window, first, page.frame);
      return { historical: true, index: first, note: '历史画面，未移动界面。不能据此点击，执行新操作前需重新读取。', ...evidence(page), text: page.text };
    }
    if (name === 'mirror' && (first?.pid != null || first?.window_id != null)) name = 'read';
    if (name === 'mirror') {
      if (this.window) throw new Error('当前已绑定窗口，请用 screen.read() 回读，不能重复打开镜像。');
      const app = await io.call('launch_app', { bundle_id: 'com.apple.ScreenContinuity' });
      if (app.bundle_id && app.bundle_id !== 'com.apple.ScreenContinuity') throw new Error('无法确认 iPhone 镜像窗口。');
      this.window = target(app);
      this.mirrorPID = this.window.pid;
      this.invalidate();
      return { ...this.window, ...evidence(await this.sample(io)) };
    }
    if (name === 'read' || name === 'scan') {
      if (first?.pid != null || first?.window_id != null) {
        const w = target(first);
        if (this.window?.pid !== w.pid || this.window?.window_id !== w.window_id) {
          this.archive = [];
          this.previousTap = null;
        }
        this.window = w;
        this.invalidate();
      }
    }
    if (!this.window) throw new Error('请先 screen.mirror() 或 screen.read({pid,window_id})。');
    if (name === 'read') {
      const current = await this.sample(io, (io.compare || first?.text === true || this.archive.length > 0) && !this.reader.failed);
      return { ...this.window, ...evidence(current), ...(current.lines && { current: readout(linesOf(current)) }) };
    }
    if (name !== 'scan' && first && ((first.pid != null && first.pid !== this.window.pid) ||
        (first.window_id != null && first.window_id !== this.window.window_id))) throw new Error('目标窗口不一致，已停止。');
    if (name === 'scan') return this.scan(io, typeof first === 'string' ? { find: first } : first || {});
    if (name === 'path') return this.route(io, first);
    if (!this.last) throw new Error('请先 screen.read() 重新确认当前窗口和坐标。');
    const previous = this.last;
    const current = await this.sample(io, !!previous.lines);
    if (difference(previous, current) > 0.045) return { ...evidence(current), stop: '画面已变化，未操作。请按新图定位' };
    let next;
    if (name === 'tap' || name === 'rightClick') {
      const object = first && typeof first === 'object';
      if (object ? args.length !== 1 : args.length !== 2) throw new Error('请传入 (x,y) 或 {x,y,button} 点击参数。');
      const coords = object ? first : { x: first, y: args[1] };
      next = await this.click(io, current, coords, name === 'rightClick' ? name : 'click');
    } else {
      // swipe 描述手指，向上划时看列表下方。scan 的方向则是浏览方向。
      const gesture = typeof first === 'string' ? { direction: first } : first || {};
      const { direction = 'up' } = gesture;
      if (!['up', 'down'].includes(direction)) throw new Error('手势方向为 up 或 down。');
      next = await this.move(io, current, { ...gesture, direction: direction === 'up' ? 'down' : 'up' }, !this.reader.failed);
    }
    return { ...evidence(next.state), ...(next.state.lines && { current: readout(linesOf(next.state)) }), ...next.report, ...(next.stop && { stop: next.stop }) };
  }
}
