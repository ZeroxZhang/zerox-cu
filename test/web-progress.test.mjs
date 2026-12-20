import test from 'node:test';
import assert from 'node:assert/strict';
import { pageSummary } from '../src/browser.mjs';
import { describePage } from '../src/window-web.mjs';
import { WebProgress, checked } from '../src/web-progress.mjs';

const page = { role: 'AXWebArea', element_index: 1, url: 'https://example.com/store', frame: { x: 0, y: 0, w: 900, h: 640 } };
function snapshot(query, { selected = '1', shift = 0, truncated = false, options = {}, generation = 1 } = {}) {
  const nodes = [
    { role: 'AXHeading', label: '可选容量' },
    { role: 'AXRadioButton', label: '128 GB', selected: false, value: '0' },
    { role: 'AXRadioButton', label: '５１２\u00a0GB', selected: false, value: selected },
    { role: 'AXRadioButton', label: '1TB', enabled: false, value: '0' },
    { role: 'AXHeading', label: '服务' },
    { role: 'AXCheckBox', label: '延长服务', value: '2' },
    { role: 'AXRadioButton', subrole: 'AXTabButton', label: '页签', selected: true },
    { role: 'AXRadioButton', label: '密码', protected: true, value: '1' },
    { role: 'AXStaticText', label: '总额 1234' },
  ].map((row, i) => ({ ...row, element_index: 2 + i, parent_index: 1, element_token: 't' + generation + i,
    frame: { x: 0, y: 140 + i * 60 + shift, w: 200, h: 40 } }));
  const state = { elements: [page, ...nodes], truncated, pid: 3, window_id: 4 };
  return describePage(state, page, { query, ...options }, generation);
}
function observe(progress, state, transition) {
  const summary = pageSummary(state);
  progress.observe(state, summary, transition);
  return summary;
}

test('网页按标题归纳选项，区分禁用、混合、未知、未选和已选，跳过保护字段及标签页', () => {
  const s = pageSummary(snapshot());
  assert.deepEqual(s.choices, [
    { heading: '可选容量', role: 'radio', options: [
      { name: '128 GB', checked: false, ref: 'p1:3' },
      { name: '５１２ GB', checked: true, ref: 'p1:4' },
      { name: '1TB', checked: false, disabled: true },
    ] },
    { heading: '服务', role: 'checkbox', options: [{ name: '延长服务', checked: null, ref: 'p1:7' }] },
  ]);
  assert.doesNotMatch(JSON.stringify(s), /密码/);
  assert.equal(checked({ selected: false }), null);
  assert.equal(checked({ checked: false }), false);
  assert.equal(checked({ value: '1', selected: false }), true);
  assert.equal(checked({ value: 'mixed', selected: true }), null);
  assert.equal(checked({ selected: true }), true);
});

test('整页筛选兼容大小写、单位间空格与全角字符，按标题找出屏外选项，命中使用新引用', () => {
  const p = new WebProgress();
  const s = observe(p, snapshot('512gb|不存在', { shift: 900 }));
  assert.equal(s.find.matches, 1);
  assert.match(s.actions[0], /offscreen/);
  const again = observe(p, snapshot('不存在 | 512 GB', { generation: 4 }));
  assert.equal(again.find.repeated, true);
  assert.equal(again.choices[0].options[0].ref, 'p4:4');
  const group = observe(p, snapshot('容量'));
  assert.equal(group.choices[0].options.length, 3);
  assert.equal(group.find.matches, 4);
  assert.equal(p.stalls, 0);
});

test('多种空查找交替出现时识别循环，状态变化解除限制，局部搜索与截断不宣称已经查完', () => {
  const p = new WebProgress();
  for (let i = 0; i < 6; i++) {
    observe(p, snapshot(undefined, { generation: i }));
    const result = observe(p, snapshot(i % 2 ? '没有A' : '没有B', { generation: i }));
    assert.equal(result.find.matches, 0);
    assert.deepEqual(result.find.headings, ['可选容量', '服务']);
  }
  assert.ok(p.exhausted);
  const changed = observe(p, snapshot('没有A', { selected: '0' }));
  assert.equal(changed.find.repeated, undefined);
  assert.ok(!p.exhausted);
  for (const params of [{ truncated: true }, { options: { continuation: '20' } }, { options: { scope: 3 } }]) {
    const partial = observe(p, snapshot('没有A', params));
    assert.equal(partial.notice, undefined);
    assert.equal(partial.find.repeated, undefined);
  }
});

test('同一结果换词查找和连续新词查空都能收尾，新增命中可以继续', () => {
  const p = new WebProgress();
  for (const term of ['512', '51', '512g', '512gb', '12g', '12gb', '2gb']) {
    const row = observe(p, snapshot(term));
    assert.equal(row.find.matches, 1);
  }
  assert.equal(p.exhausted, true);
  observe(p, snapshot('总额'));
  assert.equal(p.exhausted, false);
  for (let n = 0; n < 8; ++n) {
    observe(p, snapshot('未匹配' + n));
    assert.equal(p.exhausted, n === 7);
  }
  observe(p, snapshot('容量'));
  assert.equal(p.exhausted, false);
});

test('不同分组的同名选项不是重复命中，查找使用未截短的全文并回传命中处文字', () => {
  const progress = new WebProgress();
  const nodes = Array.from({ length: 7 }, (_, i) => [
    { role: 'AXRadioGroup', label: '配置' + i },
    { role: 'AXRadioButton', label: '标准', value: '0', element_token: 'item' + i, element_index: 10 + i },
  ]).flat();
  nodes.push({ role: 'AXStaticText', value: '长段落 '.repeat(200) + '精确总价 RMB 1,000' });
  const query = term => observe(progress, describePage({ elements: [] }, page, { query: term }, 1, nodes));
  for (let i = 0; i < 7; ++i) {
    const result = query('配置' + i);
    assert.equal(result.choices[0].heading, '配置' + i);
    assert.equal(result.find.matches, 1);
    assert.equal(result.find.repeated, undefined);
  }
  assert.equal(progress.exhausted, false);
  assert.match(query('精确 总价').text, /精确总价 RMB 1,000/);
  assert.equal(query('rmb1000').find.matches, 0);
  assert.match(query('RMB 1,000').text, /RMB 1,000/);
  assert.equal(query('rmb1,000').find.repeated, true);
});

test('同一个长文本节点中不同位置的新证据可以继续查找', () => {
  const progress = new WebProgress();
  const fields = ['处理器', '存储容量', '键盘', '电源', '显示器', '配件', '支持服务', '合计'];
  const value = fields.map((key, i) => key + '金额 ' + (i + 1) * 120 + 'x'.repeat(500)).join(' ');
  for (const [i, query] of fields.entries()) {
    const result = observe(progress, describePage({}, page, { query }, 1, [{ role: 'AXStaticText', value }]));
    assert.ok(result.text.includes(query + '金额 ' + (i + 1) * 120));
    assert.equal(result.find.repeated, undefined);
    assert.equal(progress.exhausted, false);
  }
});

test('网页提示在截短标题前隐藏令牌，查找不能用敏感字段推测命中', () => {
  const secret = 'zcu_pair_' + 'a'.repeat(64);
  const nodes = [{ role: 'AXHeading', label: secret },
    { role: 'AXLink', url: page.url + '?access_token=privateQuery#id_token=privateHash', element_token: 't' }];
  const result = describePage({}, page, { query: 'privateQuery|privateHash|aaaaa' }, 1, nodes);
  const summary = observe(new WebProgress(), result);
  assert.equal(summary.find.matches, 0);
  assert.deepEqual(summary.find.headings, ['[已隐藏]']);
});

test('固定导航栏不能证明已经到底，滚动条和屏外正文仍在变化时允许继续滚动', () => {
  const progress = new WebProgress();
  const row = (y, role = 'AXButton') => ({ role, label: '标题', frame: { x: 5, y, w: 20, h: 20 } });
  const fixed = [row(4), row(590), row(613)];
  const facts = nodes => describePage({}, page, {}, 1, nodes).facts;
  assert.equal(facts(fixed).measurable, false);
  for (let i = 0; i < 5; i++) {
    const data = facts([...fixed, { role: 'AXScrollBar', value: i / 6 }]);
    assert.equal(data.measurable, true);
    assert.equal(progress.beforeScroll(data, 'down', 1), false);
  }
  for (let i = 0; i < 5; i++) {
    const data = facts([...fixed, row(300, 'AXStaticText'), row(3600 - 640 * i, 'AXStaticText')]);
    assert.equal(data.measurable, true);
    assert.equal(progress.beforeScroll(data, 'down', 1), false);
  }
});

test('双向滚动时识别回到同一段，只拦截走过两次的路径，允许反向、内容更新以及不可测量的页面', () => {
  const p = new WebProgress();
  const a = snapshot(), b = snapshot(undefined, { shift: -110 });
  observe(p, a);
  for (let i = 0; i < 2; i++) {
    assert.equal(p.beforeScroll(a.facts, 'down', 1), false);
    observe(p, b);
    assert.equal(p.beforeScroll(b.facts, 'up', 1), false);
    observe(p, a);
  }
  assert.equal(p.beforeScroll(a.facts, 'down', 1), true);
  assert.match(observe(p, a).notice, /跳过重复滚动/);
  assert.equal(p.beforeScroll(a.facts, 'up', 1), false);
  assert.match(observe(p, a).notice, /未变/);
  assert.equal(p.beforeScroll(snapshot(undefined, { truncated: true }).facts, 'down', 1), false);
  const updated = snapshot(undefined, { selected: '0' });
  assert.equal(p.beforeScroll(updated.facts, 'down', 1), false);
  observe(p, updated);
  assert.equal(p.beforeScroll(a.facts, 'down', 1), false);
});

test('长选项列表分页时既不漏选项也不重复上一页，禁用状态不生成可用令牌', () => {
  const nodes = Array.from({ length: 180 }, (_, i) => ({
    role: 'AXRadioButton', label: '选项 ' + i, parent_index: 1, element_index: i + 10,
    element_token: 'token' + i, enabled: i % 5 !== 0, value: '0',
  }));
  const names = [];
  let continuation;
  do {
    const info = describePage({ elements: [page, ...nodes] }, page, { query: '选项', continuation }, 3);
    for (const item of info.choices[0].options) {
      names.push(item.name);
      if (item.disabled) assert.equal(item.ref, undefined);
    }
    continuation = info.snapshot.continuation;
  } while (continuation && names.length <= nodes.length);
  assert.deepEqual(names, nodes.map(n => n.label));
});
