require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");
const { source } = require("../helpers/source.js");
const { loadLineUi } = require("../helpers/line-page.js");

// Reading a size after a change makes the browser lay the page out again. This counts how often a piece of code asks for that.
function countLayouts(window, sizes, run) {
  const proto = window.Element.prototype, kept = [];
  let changed = true, layouts = 0;
  const put = (owner, name, desc) => { kept.push([owner, name, Object.getOwnPropertyDescriptor(owner, name)]); Object.defineProperty(owner, name, { configurable:true, ...desc }); };
  const owning = name => { let o = proto; while (o && !Object.getOwnPropertyDescriptor(o, name)) o = Object.getPrototypeOf(o); return o; };
  for (const [name, size] of Object.entries(sizes)) put(proto, name, { get() { if (changed) { layouts++; changed = false; } return size(this); } });
  const html = owning("innerHTML"), was = Object.getOwnPropertyDescriptor(html, "innerHTML");
  put(html, "innerHTML", { get:was.get, set(v) { changed = true; was.set.call(this, v); } });
  for (const name of ["setAttribute", "removeAttribute"]) { const o = owning(name), f = o[name]; put(o, name, { writable:true, value(...a) { changed = true; return f.apply(this, a); } }); }
  try { run(); } finally { for (const [owner, name, desc] of kept.reverse()) { if (desc) Object.defineProperty(owner, name, desc); else delete owner[name]; } }
  return layouts;
}
const works = n => Array.from({ length:n }, (_, i) => i + 1).flatMap(i => [
  { id:`ask-${i}`, kind:"ask", state:"done", text:`Request ${i}\nwith a second line\nand a third\nand a fourth\nand a fifth` },
  { id:`work-${i}`, kind:"work", state:"done", agent:"claude", label:`Work ${i}`, out:`Done ${i}.`,
    memoryUsed:[{ key:`k${i}`, id:`PE-${i}`, date:"2026-12-10", line:i, text:`Owner: rule ${i} (PE-${i}, 2026-12-10)` }], docReads:[{ path:"docs/one.md", title:"One" }] },
]);
function longTask(n) {
  const ui = loadLineUi({ line:{ id:"long", slug:"long", title:"Long", status:"done", stations:works(n) }, files:[{ path:"docs/one.md" }] });
  const feed = ui.document.createElement("div");
  feed.id = "lpTasks";
  ui.document.body.append(feed);
  feed.innerHTML = vm.runInContext("tasksFeedHTML(project(), project().lines[0], lineStepsModel(project(), project().lines[0]))", ui.context);
  return { ui, feed };
}

test("fitting the memory strips lays the page out once for each size, however many Works a Task has", () => {
  const passes = n => {
    const { ui, feed } = longTask(n);
    assert.equal(feed.querySelectorAll(".rc[data-rc-key]").length, n, "each Work has its strip");
    // Everything overflows until only the arrow is left, so every size is tried.
    const count = countLayouts(ui.document.defaultView, { clientWidth:() => 300, scrollWidth:el => (el.querySelector?.(".rc-seg, .rc-more") ? 900 : 200) }, () => ui.context.fitAllRecallRows(feed));
    assert.ok([...feed.querySelectorAll(".rc-row")].every(row => row.dataset.fitSig), "all of them are fitted");
    return count;
  };
  const few = passes(3), many = passes(40);
  assert.equal(many, few, "40 Works cost no more layouts than 3");
  assert.ok(many <= 13, `${many} layouts for 12 sizes`);
});

test("cutting long requests at three lines measures all of them together", () => {
  const passes = n => {
    const { ui, feed } = longTask(n);
    assert.equal(feed.querySelectorAll(".ln-ask").length, n);
    const tall = el => /Request \d*[02468]\b/.test(el.textContent);
    const count = countLayouts(ui.document.defaultView, { clientHeight:() => 66, scrollHeight:el => (tall(el) ? 110 : 66) }, () => ui.context.lnFitTexts([feed]));
    for (const el of feed.querySelectorAll(".ln-ask")) {
      const more = el.closest(".ln-said").querySelector(".lt-ask-toggle");
      assert.equal(el.classList.contains("is-over"), tall(el));
      assert.equal(more.hidden, !tall(el), "only a request that is cut has the arrow");
      assert.equal(el.closest(".ln-said").classList.contains("is-foldable"), tall(el));
    }
    return count;
  };
  assert.equal(passes(40), 1);
  assert.equal(passes(4), 1);
});

// ---- Older Works are drawn when they come near ----
function feedOf(n, { supports = () => true, body = i => `Work ${i}` } = {}) {
  const { document } = parseHTML(`<!doctype html><html><body><div id="lpScroll"><div id="lpTasks"><div class="lt-groups"></div></div></div></body></html>`);
  const watched = new Set(), fitted = [], strips = [];
  let near = null;
  class IntersectionObserver {
    constructor(seen, options) { near = rows => seen(rows.map(target => ({ target, isIntersecting:true }))); this.options = options; }
    observe(el) { watched.add(el); } unobserve(el) { watched.delete(el); } disconnect() { watched.clear(); }
  }
  const context = vm.createContext({ document, CSS:{ supports }, IntersectionObserver, RC_FITTED:".rc",
    lnFitTexts:rows => { fitted.push(Array.from(rows, r => r.id)); }, fitRecallRows:els => strips.push(els.length) });
  vm.runInContext(source("apps/web/lines/line/old-works.js"), context);
  const paint = () => { document.querySelector(".lt-groups").innerHTML = Array.from({ length:n }, (_, i) => `<article class="lt-row" id="r${i}">${body(i)}<section class="rc"></section></article>`).join(""); };
  paint();
  const feed = document.getElementById("lpTasks");
  return { document, feed, watched, fitted, strips, near:ids => near(ids.map(id => document.getElementById(id))), hold:() => context.holdOldWorks(feed), jump:id => context.drawOldWorksFrom(document.getElementById(id)),
    later:() => [...document.querySelectorAll("[data-later]")].map(el => el.id), isLater:id => vm.runInContext(`isLater(document.getElementById("${id}").firstElementChild)`, context) };
}
const ids = (from, to) => Array.from({ length:to - from }, (_, i) => `r${from + i}`);

test("a long Task opens with its newest Works drawn, and an older one is drawn once it comes near", () => {
  const t = feedOf(30);
  t.hold();
  assert.deepEqual(t.later(), ids(0, 22), "the newest eight are always drawn: the end of the Task, where it opens, may not move");
  assert.equal(t.watched.size, 22);
  assert.equal(t.isLater("r3"), true, "nothing measures inside one that is not drawn");
  assert.equal(t.isLater("r25"), false);

  t.near(["r20", "r21"]);
  assert.deepEqual(t.later(), ids(0, 20));
  assert.deepEqual(t.fitted, [["r20", "r21"]], "both are fitted together");
  assert.deepEqual(t.strips, [2]);

  // A repaint takes the attribute off the rows it changes. They wait again before anything is measured; the drawn ones stay drawn.
  for (const el of t.document.querySelectorAll("[data-later]")) el.removeAttribute("data-later");
  t.hold();
  assert.deepEqual(t.later(), ids(0, 20));
  t.near(["r20"]);
  assert.equal(t.fitted.length, 1, "one that is drawn is not fitted again");
});

test("a jump to an old Work draws the way there first, so it ends at the right place", () => {
  const t = feedOf(30);
  t.hold();
  t.jump("r10");
  assert.deepEqual(t.later(), ids(0, 8));
  assert.deepEqual(t.fitted, [ids(8, 22)]);
  t.jump("r29");
  assert.equal(t.fitted.length, 1, "nothing left to draw on the way to a new one");
});

test("a jump counts in the lengths of the enlarged Task page, so it ends 12 above the request", () => {
  const { ui, feed } = longTask(6);
  const box = ui.document.createElement("div");
  box.id = "lpScroll";
  feed.before(box); box.append(feed);
  // The page is drawn 1.1 times as large: 3000 on the screen is 2727 of a scroll.
  ui.context.getComputedStyle = el => ({ zoom:el === box ? "1.1" : "1", getPropertyValue:() => "" });
  box.scrollTop = 5000;
  box.getBoundingClientRect = () => ({ top:100, bottom:700, height:600 });
  ui.document.getElementById("lt-task-ask-2").getBoundingClientRect = () => ({ top:-2900, bottom:-2000, height:900 });
  let to = null;
  box.scrollTo = options => { to = options.top; };
  ui.context.jumpToAsk("ask-2");
  assert.equal(Math.round(to), Math.round(5000 - 3000 / 1.1 - 12));
  ui.context.scrollToItem("ask-2");
  assert.equal(Math.round(to), Math.round(5000 - 3000 / 1.1 - 14));
});

test("a Work that runs, asks something or holds the focus is always drawn, and a short Task has nothing to put off", () => {
  const t = feedOf(30, { body:i => (i === 2 ? '<b class="is-run">Working</b>' : i === 4 ? '<b class="is-need">Which one?</b>' : i === 6 ? '<input id="typing">' : `Work ${i}`) });
  Object.defineProperty(t.document, "activeElement", { configurable:true, value:t.document.getElementById("typing") });
  t.hold();
  assert.deepEqual(t.later(), ids(0, 22).filter(id => !["r2", "r4", "r6"].includes(id)));
  const short = feedOf(8);
  short.hold();
  assert.deepEqual(short.later(), []);
});

test("a browser that cannot keep your place while a Work above is drawn gets all of them at once, as before", () => {
  for (const missing of ["content-visibility", "overflow-anchor"]) {
    const t = feedOf(30, { supports:name => name !== missing });
    t.hold(); t.jump("r3");
    assert.deepEqual(t.later(), [], missing);
    assert.equal(t.isLater("r3"), false);
  }
});

test("the style that puts a Work off is only for rows marked so, with a height kept for it", () => {
  const css = source("apps/web/lines/line.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]*)\{([^{}]*content-visibility:\s*auto[^{}]*)\}/g)].filter(m => /lt-row/.test(m[1]));
  assert.equal(rules.length, 1);
  assert.match(rules[0][1], /\.lt-row\[data-later\]\s*$/);
  assert.match(rules[0][2], /contain-intrinsic-size:\s*auto \d+px/);
});

test("the large view of the panel marks the page while it is open, so the window's top bar leaves its clicks alone", () => {
  const { ui } = longTask(1);
  const marked = () => ui.document.body.classList.contains("has-popped-panel");
  vm.runInContext("markPoppedPanel(true)", ui.context);
  assert.equal(marked(), true);
  vm.runInContext("syncPanelPop()", ui.context);
  assert.equal(marked(), false, "gone with the panel");
  const line = source("apps/web/lines/line.js");
  const changes = line.match(/classList\.(remove|toggle|add)\('is-popped'[^;]*;\s*markPoppedPanel\(/g) || [];
  assert.equal(changes.length, (line.match(/classList\.(remove|toggle|add)\('is-popped'/g) || []).length, "each place that opens or closes it says so");
});
