import assert from 'node:assert/strict';

// 前两层完全依赖 CSS。异步菜单在入口之外插入，只有真实的鼠标进入事件才会触发。
export const hoverFixture = `
<style>
  .hov {position:fixed; left:60px; top:230px; width:160px}
  .hov button,#later,#hint {display:block;width:160px;height:38px}
  #sub,#leaf,#hint span {display:none}
  #main:hover #sub,#sub:hover #leaf,#hint:hover span {display:block}
  #later,#hint {position:fixed;top:230px;left:280px}
  #hint {left:64vw;top:60vh}
  #create {position:fixed;left:298px;top:125px;width:100px;height:34px}
  #cards {position:fixed;z-index:3;top:163px;left:298px;background:white}
  #cards div {cursor:pointer;width:200px;padding:6px 20px}
  #cards h5,#cards p {line-height:20px;margin:0}
  #row {position:fixed;left:64vw;top:90px;width:220px;height:55px}
  #row button {display:none}
  #row:hover button {display:inline-block}
  #surface {position:fixed;left:64vw;top:74vh;width:21vw;height:18vh;background:#eee}
  #surface div {position:absolute;bottom:0;width:100%;height:50%;opacity:0;pointer-events:none;background:#246;color:#fff}
  #surface:hover div {opacity:1;pointer-events:auto}
</style>
<button id="create" onclick="bad()">创建</button>
<div id="main" class="hov">
  <button onclick="bad()">HoverProbe</button>
  <div id="sub"><button onclick="bad()">SubProbe</button>
    <button id="leaf" onclick="done('NestedOK')">LeafProbe</button>
  </div>
</div>
<button id="later" onclick="bad()">DelayedProbe</button>
<div id="hint">HintProbe<span role="tooltip">TooltipOK</span></div>
<div id="row"><span>RowProbe</span><button onclick="done('RowOK')">RowAction</button></div>
<div id="surface" aria-hidden="true">ImageProbe<div onclick="done('ImageOK')">ImageOnly</div></div>
<p id="receipt"></p>
<script>
  let mistakes = 0, count = 0;
  function bad() { document.getElementById("receipt").textContent = "UnexpectedTrigger" + ++mistakes }
  function done(name) { document.getElementById("receipt").textContent = mistakes ? "UnexpectedTrigger" : name + ++count }
  // 与常见业务组件相同，菜单在 body 末尾挂载，每项只有标题和说明，外层 div 响应点击。
  const entry = document.getElementById('create');
  entry.onmouseenter = event => {
    if (!event.isTrusted || event.buttons !== 0) return bad();
    if (document.getElementById('cards')) return;
    const cards = document.createElement('section');
    cards.id = 'cards';
    cards.innerHTML = '<div><h5>创建新人群</h5><p>自定义你的人群包</p></div>' +
      '<div><h5>从 TikTok 广告管理平台同步</h5><p>以客户文件格式导入人群</p></div>';
    cards.firstChild.onclick = () => { done("CardOK"); cards.remove() };
    cards.lastChild.onclick = bad;
    let timer;
    entry.onmouseleave = cards.onmouseleave = () => timer = setTimeout(() => cards.remove(), 150);
    cards.onmouseenter = () => clearTimeout(timer);
    document.body.appendChild(cards);
  };
  document.getElementById("later").addEventListener("pointerenter", e => {
    if (!e.isTrusted || e.buttons !== 0 || e.pointerType !== "mouse") return bad();
    setTimeout(() => {
      const b = document.createElement("button");
      b.textContent = "PortalProbe";
      b.style = "position:fixed;left:280px;top:275px";
      b.onclick = () => done("DelayedOK");
      document.body.appendChild(b);
    }, 640);
  }, {once:true});
</script>`;

export async function checkHover(run, screenshots) {
  const parse = result => JSON.parse(result.content[0].text);
  const find = name => 'const s=await web.read();const ref=s.actions.find(x=>x.endsWith(" ' + name + '")).split(" ")[0];';
  const item = (result, name) => {
    assert.ok(!result.details.calls.some(x => ['click', 'right_click', 'type_text', 'press_key'].includes(x)));
    if (screenshots) assert.equal(result.content[1]?.type, 'image');
    const ref = parse(result).hover.items.find(x => x.name === name)?.ref;
    assert.ok(ref, result.content[0].text);
    return JSON.stringify(ref);
  };
  const first = await run(find('HoverProbe') + 'return web.hover(ref)', 'SubProbe');
  assert.doesNotMatch(first.content[0].text, /LeafProbe|UnexpectedTrigger/);
  const second = await run('return web.hover(' + item(first, 'SubProbe') + ')', 'LeafProbe');
  const nested = await run('await web.click(' + item(second, 'LeafProbe') + ');return web.read()', 'NestedOK1');
  assert.equal(nested.details.calls.filter(x => x === 'click').length, 1);
  const delayed = await run(find('DelayedProbe') + 'return web.hover(ref)', 'PortalProbe');
  const picked = await run('await web.click(' + item(delayed, 'PortalProbe') + ');return web.read()', 'DelayedOK2');
  assert.equal(picked.details.calls.filter(x => x === 'click').length, 1);
  const row = await run('const s=await web.read({query:"RowProbe"});' +
    'return web.hover(s.hoverTargets.find(x=>x.name==="RowProbe").ref)', 'RowAction');
  const rowClick = await run('await web.click(' + item(row, 'RowAction') + ');return web.read()', 'RowOK3');
  assert.equal(rowClick.details.calls.filter(x => x === 'click').length, 1);
  if (screenshots) {
    const hint = await run('const {image}=await web.read({shot:true});' +
      'return web.hover({x:Math.round(image.width*0.67),y:Math.round(image.height*0.62)})', 'TooltipOK');
    assert.ok(parse(hint).hover.text.includes('TooltipOK'));
    const cards = await run(find('创建') + 'return web.hover({ref})', '创建新人群');
    const titles = parse(cards).hover.items;
    assert.equal(titles.filter(x => x.name === '创建新人群').length, 1);
    assert.ok(titles.some(x => x.name === '从 TikTok 广告管理平台同步'));
    const selected = await run('await web.click(' + item(cards, '创建新人群') + ');return web.read()', 'CardOK4');
    assert.equal(selected.details.calls.filter(x => x === 'click').length, 1);
    assert.doesNotMatch(selected.content[0].text, /UnexpectedTrigger/);
    // 模拟只在画面上可见、辅助功能树没有菜单节点的控件。位置由上方本机测试页的样式确定。
    const surface = await run('const {image}=await web.read({shot:true});' +
      'return web.hover(Math.round(image.width*.74),Math.round(image.height*.78))', 'RowProbe');
    assert.equal(surface.content[1].type, 'image');
    assert.doesNotMatch(surface.content[0].text, /ImageOnly/);
    const { width, height } = parse(surface).image;
    const imageClick = await run('await web.click(' + Math.round(width * .74) + ',' +
      Math.round(height * .87) + ');return web.read()', 'ImageOK5');
    assert.equal(imageClick.details.calls.filter(x => x === 'click').length, 1);
  }
}
