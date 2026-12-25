require("../helpers/safety.js");
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");
const { source } = require("../helpers/source.js");

function makeLine(id, stations, over = {}) {
  return {
    id,
    slug:id,
    title:`Line ${id}`,
    status:"done",
    running:false,
    workdir:"/code/demo",
    branch:"main",
    topicPath:`lines/${id}.md`,
    stations,
    ask:{ text:"", files:[] },
    result:{ text:"", files:[] },
    questions:[],
    pictures:[],
    labels:[],
    ...over,
  };
}

function makeToolRow(i, over = {}) {
  return {
    i,
    seq:i + 1,
    kind:"tool",
    step:"work-1",
    verb:"Read",
    target:`src/file-${i}.js`,
    state:"done",
    output:`contents of file-${i}.js`,
    at:1730000000000 + i * 1000,
    ...over,
  };
}

function loadScrollEnv({ lines, rowsByLine = {}, storage = null, nowRef = { now:Date.parse("2026-12-25T08:00:00Z") }, loadDocImpl = null } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  if (window.Element?.prototype) {
    window.Element.prototype.scrollTo ||= function scrollTo(opts) {
      if (opts && typeof opts.top === "number") this.scrollTop = opts.top;
    };
    window.Element.prototype.scrollIntoView ||= () => {};
    window.Element.prototype.focus ||= function focus() { document.__focused = this; };
  }
  document.adoptedStyleSheets = [];
  const store = storage || new Map();
  const localStorage = {
    getItem:k => (store.has(k) ? store.get(k) : null),
    setItem:(k, v) => store.set(k, String(v)),
    removeItem:k => store.delete(k),
  };
  const proj = {
    id:"p1",
    name:"PenEcho",
    code:true,
    trunk:"main",
    lines,
    landed:[],
    backlog:[],
    notes:[],
    pictures:[],
    files:[],
    vault:{ path:"/docs" },
  };
  const resizeCallbacks = new Map();
  class FakeResizeObserver {
    constructor(cb) { this.cb = cb; this.els = []; }
    observe(el) {
      this.els.push(el);
      if (el?.id) resizeCallbacks.set(el.id, this.cb);
    }
    disconnect() {
      for (const el of this.els) if (el?.id && resizeCallbacks.get(el.id) === this.cb) resizeCallbacks.delete(el.id);
      this.els = [];
    }
  }
  let rafQueue = [];
  let rafId = 1;
  const ctxObj = {
    window,
    document,
    URLSearchParams,
    URL,
    setTimeout,
    clearTimeout,
    Date:class extends Date {
      constructor(...args) { super(...(args.length ? args : [nowRef.now])); }
      static now() { return nowRef.now; }
    },
    ResizeObserver:FakeResizeObserver,
    fileUrl:(_p, rel) => `/files/${rel}`,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    HOSTED:null,
    EMBED:null,
    navigationTransition:0,
    navigator:{ platform:"MacIntel" },
    location:{ hash:"", search:"" },
    innerWidth:1440,
    innerHeight:900,
    CSSStyleSheet:class { replaceSync() {} },
    MutationObserver:class { observe() {} disconnect() {} },
    history:{ replaceState() {}, pushState() {} },
    localStorage,
    matchMedia:() => ({ matches:false, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame:fn => { const id = rafId++; rafQueue.push({ id, fn }); return id; },
    cancelAnimationFrame:id => { rafQueue = rafQueue.filter(item => item.id !== id); },
    getComputedStyle:() => ({ lineHeight:"22px", paddingTop:"4px", paddingBottom:"4px", position:"static" }),
    CSS:{ escape:s => String(s) },
    fetch:async () => ({ ok:true, status:200, json:async () => ({}) }),
    can:() => true,
    homeShape:() => "code",
    embedCanvas:() => ({}),
    embedShown() {},
    highlightSource:text => String(text),
    toast() {},
    syncComposer() {},
    renderPathPreview() {},
    railSettingsHTML:() => "",
    projectsToggleHTML:() => "",
    orchSettings:() => ({ reviewer:"auto", reviewers:[] }),
  };
  const ctx = vm.createContext(ctxObj);
  ctx.globalThis = ctx;
  for (const name of ["core", "markdown", "state", "panorama", "composer", "pages", "desk", "line", "hosted", "navigation"]) {
    vm.runInContext(source(`apps/web/lines/${name}.js`), ctx, { filename:name });
  }
  ctx.__proj = proj;
  ctx.__rowsByLine = rowsByLine;
  ctx.__loadDocImpl = loadDocImpl;
  vm.runInContext(`
    refreshAfterChange = refreshChrome = renderRail = renderSwitcher = syncHash = go = poll = () => {};
    pollActivity = async () => {};
    loadState = async () => false;
    loadProjects = async () => [];
    docById = () => null;
    loadDoc = async (...args) => (typeof __loadDocImpl === "function" ? __loadDocImpl(...args) : null);
    api = async url => {
      const m = /\\/topics\\/([^/]+)\\/activity/.exec(String(url));
      const slug = m ? decodeURIComponent(m[1]) : "";
      const rows = __rowsByLine[slug] || [];
      return { rows, seq:rows.length, total:rows.length, truncated:false, running:false, started:0, heardAt:0, heardAts:{}, now:"", nows:{}, reviews:{} };
    };
    S.cur = "p1";
    S.data.p1 = __proj;
    S.route = { view:"line", line:${JSON.stringify(lines[0].id)} };
    S.agents = [
      { id:"claude", name:"Claude Code", available:true, runs:true, opens:true },
      { id:"codex", name:"Codex", available:true, runs:true, opens:true },
    ];
    for (const [slug, rows] of Object.entries(__rowsByLine)) {
      const l = lineById(__proj, slug);
      if (!l) continue;
      const a = activityOf(__proj, l);
      for (const r of rows) a.rows.set(r.i, r);
      a.seq = rows.reduce((mx, r) => Math.max(mx, r.seq || r.i || 0), 0);
      a.total = rows.length;
      a.loaded = true;
    }
    this.__S = S;
    this.__ACT = ACT;
  `, ctx);
  const flushRaf = (limit = 10) => {
    for (let i = 0; i < limit && rafQueue.length; i++) {
      const batch = rafQueue.splice(0);
      for (const item of batch) item.fn();
    }
  };
  const triggerResize = id => { const cb = resizeCallbacks.get(id); if (cb) cb(); };
  return {
    ctx,
    window,
    document,
    proj,
    store,
    nowRef,
    S:ctx.__S,
    ACT:ctx.__ACT,
    run:code => vm.runInContext(`(() => {\n${code}\n})()`, ctx),
    flushRaf,
    triggerResize,
  };
}

function attachBoxMetrics(el, metrics) {
  let rawTop = 0;
  Object.defineProperties(el, {
    scrollHeight:{ get:() => metrics.scrollHeight, configurable:true },
    clientHeight:{ get:() => metrics.clientHeight, configurable:true },
    scrollTop:{
      get:() => rawTop,
      set:v => {
        const max = Math.max(0, metrics.scrollHeight - metrics.clientHeight);
        rawTop = Math.max(0, Math.min(Number(v) || 0, max));
      },
      configurable:true,
    },
  });
}

test("Task page remembers scroll position across leaving and returning within 30 minutes, holding across async hydration", () => {
  const lineA = makeLine("task-a", [
    { id:"ask-1", index:0, kind:"ask", text:"First ask", when:"2026-12-25 08:00", files:[], pictures:[] },
    { id:"work-1", index:1, kind:"work", label:"Run 1", agent:"claude", state:"done", out:"First answer", when:"2026-12-25 08:01", files:[], pictures:[] },
    { id:"ask-2", index:2, kind:"ask", text:"Second ask", when:"2026-12-25 08:05", files:[], pictures:[] },
    { id:"work-2", index:3, kind:"work", label:"Run 2", agent:"claude", state:"done", out:"Second answer", when:"2026-12-25 08:06", files:[], pictures:[] },
  ]);
  const lineB = makeLine("task-b", [
    { id:"ask-b1", index:0, kind:"ask", text:"Other task", when:"2026-12-25 08:10", files:[], pictures:[] },
  ]);
  const env = loadScrollEnv({ lines:[lineA, lineB] });

  // Open Task A, scroll to mid-page (900 out of 3200), then leave for Task B.
  env.run(`
    const p = project();
    S.route = { view:"line", line:"task-a" };
    document.getElementById("view").innerHTML = lineHTML(p, S.route);
    mountLine(p, S.route);
  `);
  const box1 = env.document.getElementById("lpScroll");
  const m1 = { scrollHeight:3200, clientHeight:800 };
  attachBoxMetrics(box1, m1);
  box1.dispatchEvent(new env.window.Event("wheel"));
  box1.scrollTop = 900;
  box1.dispatchEvent(new env.window.Event("scroll"));
  env.run(`unmountLine()`);

  // Advance 5 minutes (still fresh < 30 min) and reopen Task A in light/short layout (scrollHeight=1000 initially).
  env.nowRef.now += 5 * 60 * 1000;
  env.run(`
    const p = project();
    S.route = { view:"line", line:"task-a" };
    document.getElementById("view").innerHTML = lineHTML(p, S.route);
  `);
  const box2 = env.document.getElementById("lpScroll");
  const m2 = { scrollHeight:1000, clientHeight:800 };
  attachBoxMetrics(box2, m2);
  env.run(`mountLine(project(), S.route)`);
  // Initially clamped to max (200) while docs/hydration haven't arrived yet.
  assert.equal(box2.scrollTop, 200);

  // Hydration adds stations (refreshLine) and docs expand #lpTasks to 3200px.
  lineA.stations.push(
    { id:"ask-3", index:4, kind:"ask", text:"Hydrated ask", when:"2026-12-25 08:07", files:[], pictures:[] },
    { id:"work-3", index:5, kind:"work", label:"Run 3", agent:"claude", state:"done", out:"Hydrated answer", when:"2026-12-25 08:08", files:[], pictures:[] },
  );
  m2.scrollHeight = 3200;
  env.run(`refreshLine()`);
  env.triggerResize("lpTasks");
  env.flushRaf();
  assert.equal(box2.scrollTop, 900, "restores exact saved position after hydration instead of jumping to middle or bottom");

  // Once the user scrolls manually, the restore hold lets go.
  box2.dispatchEvent(new env.window.Event("wheel"));
  box2.scrollTop = 450;
  box2.dispatchEvent(new env.window.Event("scroll"));
  m2.scrollHeight = 3600;
  env.triggerResize("lpTasks");
  assert.equal(box2.scrollTop, 450, "user scroll releases restore hold");
});

test("Task page goes to latest (bottom) when returning after > 30 minutes or opening with r.step and no saved scroll", () => {
  const line = makeLine("task-stale", [
    { id:"ask-1", index:0, kind:"ask", text:"First", when:"2026-12-25 08:00", files:[], pictures:[] },
    { id:"work-1", index:1, kind:"work", label:"Run 1", agent:"claude", state:"done", out:"Done", when:"2026-12-25 08:01", files:[], pictures:[] },
  ]);
  const env = loadScrollEnv({ lines:[line] });

  // Open with r.step="work-1" and no saved position: must open at bottom (not scrollToLatestTask halfway).
  env.run(`
    const p = project();
    S.route = { view:"line", line:"task-stale", step:"work-1" };
    document.getElementById("view").innerHTML = lineHTML(p, S.route);
  `);
  const box0 = env.document.getElementById("lpScroll");
  const m0 = { scrollHeight:3000, clientHeight:700 };
  attachBoxMetrics(box0, m0);
  env.run(`mountLine(project(), S.route)`);
  assert.equal(box0.scrollTop, 2300, "fresh open with r.step lands at bottom, not halfway");

  // Scroll up to 600 and leave.
  box0.dispatchEvent(new env.window.Event("wheel"));
  box0.scrollTop = 600;
  box0.dispatchEvent(new env.window.Event("scroll"));
  env.run(`unmountLine()`);

  // Advance 31 minutes (> 30 min staleness window) and reopen.
  env.nowRef.now += 31 * 60 * 1000;
  env.run(`
    const p = project();
    S.route = { view:"line", line:"task-stale" };
    document.getElementById("view").innerHTML = lineHTML(p, S.route);
  `);
  const box1 = env.document.getElementById("lpScroll");
  const m1 = { scrollHeight:3400, clientHeight:700 };
  attachBoxMetrics(box1, m1);
  env.run(`mountLine(project(), S.route)`);
  assert.equal(box1.scrollTop, 2700, "expired scroll position (>30m) falls back to latest/bottom");
});

test("Task page left at bottom stays pinned to new latest bottom when returning within 30 minutes", () => {
  const line = makeLine("task-bot", [
    { id:"ask-1", index:0, kind:"ask", text:"Ask", when:"2026-12-25 08:00", files:[], pictures:[] },
    { id:"work-1", index:1, kind:"work", label:"Run 1", agent:"claude", state:"done", out:"Answer", when:"2026-12-25 08:01", files:[], pictures:[] },
  ]);
  const env = loadScrollEnv({ lines:[line] });
  env.run(`
    const p = project();
    S.route = { view:"line", line:"task-bot" };
    document.getElementById("view").innerHTML = lineHTML(p, S.route);
  `);
  const box1 = env.document.getElementById("lpScroll");
  const m1 = { scrollHeight:2000, clientHeight:800 };
  attachBoxMetrics(box1, m1);
  env.run(`mountLine(project(), S.route)`);
  assert.equal(box1.scrollTop, 1200);
  env.run(`unmountLine()`);

  // Return 2 minutes later after content grew to 3500px: must pin to new bottom 2700, not old 1200.
  env.nowRef.now += 2 * 60 * 1000;
  env.run(`
    const p = project();
    S.route = { view:"line", line:"task-bot" };
    document.getElementById("view").innerHTML = lineHTML(p, S.route);
  `);
  const box2 = env.document.getElementById("lpScroll");
  const m2 = { scrollHeight:3500, clientHeight:800 };
  attachBoxMetrics(box2, m2);
  env.run(`mountLine(project(), S.route)`);
  assert.equal(box2.scrollTop, 2700, "Task left at bottom returns to latest bottom when new content arrives");
});

test("Run detail Steps tab on an active Run pins to true bottom even as content-visibility rows expand across frames", () => {
  const work1 = { id:"work-1", index:1, kind:"work", label:"Run 31", agent:"claude", state:"active", now:"Working", when:"2026-12-25 08:01", files:[], pictures:[] };
  const line = makeLine("live-run", [
    { id:"ask-1", index:0, kind:"ask", text:"Run analysis", when:"2026-12-25 08:00", files:[], pictures:[] },
    work1,
  ], { status:"working", running:true });
  const rows = Array.from({ length:40 }, (_, i) => makeToolRow(i, { seq:i + 1 }));
  const env = loadScrollEnv({ lines:[line], rowsByLine:{ "live-run":rows } });
  env.run(`
    const p = project(), l = lineById(p, "live-run");
    activityOf(p, l).running = true;
    S.route = { view:"line", line:"live-run", step:"work-1" };
    document.getElementById("view").innerHTML = lineHTML(p, S.route);
    mountLine(p, S.route);
  `);
  const scroller = env.document.getElementById("lppScroll");
  assert.equal(scroller.getAttribute("data-htab"), "steps");
  const m = { scrollHeight:1800, clientHeight:700 };
  attachBoxMetrics(scroller, m);
  // Trigger initial bottom pin & simulate Chromium content-visibility:auto expanding tall markdown tables across 2 frames.
  env.run(`showPanelBottom(document.getElementById("lppScroll"))`);
  assert.equal(scroller.scrollTop, 1100);
  m.scrollHeight = 4200;
  env.flushRaf(1);
  assert.equal(scroller.scrollTop, 3500, "follows first content-visibility expansion to new bottom");
  m.scrollHeight = 6100;
  env.triggerResize("lppRows");
  assert.equal(scroller.scrollTop, 5400, "follows subsequent ResizeObserver expansion to true bottom instead of sticking halfway");

  // User scrolls up to inspect an earlier step: bottom pin releases immediately.
  scroller.dispatchEvent(new env.window.Event("wheel"));
  scroller.scrollTop = 1200;
  scroller.dispatchEvent(new env.window.Event("scroll"));
  m.scrollHeight = 6800;
  env.triggerResize("lppRows");
  assert.equal(scroller.scrollTop, 1200, "user scroll releases panel bottom hold");
});

test("Run detail remembers tab & scroll position across close/reopen within 30m (not clobbered by live paintRows or async loadDoc) and resets after >30m", async () => {
  const work1 = { id:"work-1", index:1, kind:"work", label:"Run 1", agent:"claude", state:"active", detail:"works/run-mem/work-1.md", now:"Working", when:"2026-12-25 08:01", files:[], pictures:[] };
  const work2 = { id:"work-2", index:2, kind:"work", label:"Run 2", agent:"claude", state:"done", detail:"works/run-mem/work-2.md", out:"Done report", when:"2026-12-25 08:02", files:[], pictures:[] };
  const line = makeLine("run-mem", [
    { id:"ask-1", index:0, kind:"ask", text:"Do work", when:"2026-12-25 08:00", files:[], pictures:[] },
    work1,
    work2,
  ], { status:"working", running:true });
  const rows = Array.from({ length:30 }, (_, i) => makeToolRow(i, { seq:i + 1, step:"work-1" }));
  let resolveDoc = null;
  const env = loadScrollEnv({
    lines:[line],
    rowsByLine:{ "run-mem":rows },
    loadDocImpl:() => new Promise(r => { resolveDoc = r; }),
  });

  env.run(`
    const p = project(), l = lineById(p, "run-mem");
    activityOf(p, l).running = true;
    S.route = { view:"line", line:"run-mem", step:"work-1" };
    document.getElementById("view").innerHTML = lineHTML(p, S.route);
    mountLine(p, S.route);
  `);

  // User is on active Run 1's Steps tab, scrolls up to 640 (out of 3000), then closes the panel.
  const s1 = env.document.getElementById("lppScroll");
  const m1 = { scrollHeight:3000, clientHeight:700 };
  attachBoxMetrics(s1, m1);
  s1.dispatchEvent(new env.window.Event("wheel"));
  s1.scrollTop = 640;
  s1.dispatchEvent(new env.window.Event("scroll"));
  env.ACT["panel-close"]();

  // Reopen Run 1 3 minutes later via ACT['line-work']!
  env.nowRef.now += 3 * 60 * 1000;
  env.ACT["line-work"]({ dataset:{ line:"run-mem", step:"work-1" }, matches:() => false });
  const s2 = env.document.getElementById("lppScroll");
  const m2 = { scrollHeight:3000, clientHeight:700 };
  attachBoxMetrics(s2, m2);
  // Simulate live activity arriving via paintRows: must restore 640, NOT slam to bottom!
  env.run(`
    const p = project(), l = lineById(p, "run-mem");
    const a = activityOf(p, l);
    a.rows.set(30, { i:30, seq:31, kind:"tool", step:"work-1", verb:"Read", target:"next.js", state:"done", at:1730000031000 });
    a.seq = 31; a.total = 31;
    paintRows(p, l, S.lineSel);
  `);
  env.flushRaf();
  assert.equal(s2.getAttribute("data-htab"), "steps");
  assert.equal(s2.scrollTop, 640, "reopening active Run within 30m restores exact Steps scrollTop without live paintRows clobbering it");

  // Now open finished Run 2 (Result tab), scroll to 1100, close, reopen while loadDoc is still pending (short height), then resolve loadDoc.
  env.ACT["line-work"]({ dataset:{ line:"run-mem", step:"work-2" }, matches:() => false });
  const r1 = env.document.getElementById("lppScroll");
  attachBoxMetrics(r1, { scrollHeight:2800, clientHeight:700 });
  r1.scrollTop = 1100;
  r1.dispatchEvent(new env.window.Event("scroll"));
  env.ACT["panel-close"]();

  env.nowRef.now += 4 * 60 * 1000;
  env.ACT["line-work"]({ dataset:{ line:"run-mem", step:"work-2" }, matches:() => false });
  const r2 = env.document.getElementById("lppScroll");
  const rm2 = { scrollHeight:120, clientHeight:700 };
  attachBoxMetrics(r2, rm2);
  // While loading skeleton is short, scrollTop is clamped to 0, but hold keeps target 1100.
  assert.equal(r2.scrollTop, 0);
  // Now loadDoc resolves with full markdown result and height grows to 2800.
  rm2.scrollHeight = 2800;
  resolveDoc({ path:"works/run-mem/work-2.md", workResult:"# Report\n\nLong detailed body." });
  await new Promise(r => setTimeout(r, 0));
  env.flushRaf();
  assert.equal(r2.scrollTop, 1100, "restores Run Result scrollTop once async loadDoc finishes");

  // Switch Run 2 to Steps tab, close, then advance > 30 minutes and reopen Run 2: must reset to default Result tab at 0!
  env.ACT["panel-htab"]({ dataset:{ tab:"steps" } });
  env.ACT["panel-close"]();
  env.nowRef.now += 35 * 60 * 1000;
  env.ACT["line-work"]({ dataset:{ line:"run-mem", step:"work-2" }, matches:() => false });
  const r3 = env.document.getElementById("lppScroll");
  assert.equal(r3.getAttribute("data-htab"), null, "after >30m expiry, finished Run resets to default Result tab");
  assert.equal(r3.scrollTop, 0, "after >30m expiry, finished Run Result starts at top");
});

test("scroll memory persists to localStorage and survives fresh page reload within 30m, dropping stale entries", () => {
  const sharedStore = new Map();
  const nowRef = { now:Date.parse("2026-12-25T09:00:00Z") };
  const line = makeLine("persist-line", [
    { id:"ask-1", index:0, kind:"ask", text:"Hello", when:"2026-12-25 09:00", files:[], pictures:[] },
    { id:"work-1", index:1, kind:"work", label:"Run 1", agent:"claude", state:"done", out:"World", when:"2026-12-25 09:01", files:[], pictures:[] },
  ]);

  // Session 1: scroll to 777 and leave.
  const env1 = loadScrollEnv({ lines:[line], storage:sharedStore, nowRef });
  env1.run(`
    const p = project();
    S.route = { view:"line", line:"persist-line" };
    document.getElementById("view").innerHTML = lineHTML(p, S.route);
    mountLine(p, S.route);
  `);
  const b1 = env1.document.getElementById("lpScroll");
  attachBoxMetrics(b1, { scrollHeight:2400, clientHeight:800 });
  b1.dispatchEvent(new env1.window.Event("wheel"));
  b1.scrollTop = 777;
  b1.dispatchEvent(new env1.window.Event("scroll"));
  env1.run(`unmountLine()`);
  assert.ok(sharedStore.has("penecho-line-scroll-v1"), "scroll memory persisted to localStorage");

  // Session 2 (fresh VM, 10 minutes later): restores 777 from localStorage.
  nowRef.now += 10 * 60 * 1000;
  const env2 = loadScrollEnv({ lines:[line], storage:sharedStore, nowRef });
  env2.run(`
    const p = project();
    S.route = { view:"line", line:"persist-line" };
    document.getElementById("view").innerHTML = lineHTML(p, S.route);
  `);
  const b2 = env2.document.getElementById("lpScroll");
  attachBoxMetrics(b2, { scrollHeight:2400, clientHeight:800 });
  env2.run(`mountLine(project(), S.route, { reload:true })`);
  assert.equal(b2.scrollTop, 777, "fresh reload restores saved scroll position from localStorage");

  // Session 3 (fresh VM, 40 minutes after original save): stale entry ignored -> opens at bottom 1600.
  nowRef.now += 31 * 60 * 1000;
  const env3 = loadScrollEnv({ lines:[line], storage:sharedStore, nowRef });
  env3.run(`
    const p = project();
    S.route = { view:"line", line:"persist-line" };
    document.getElementById("view").innerHTML = lineHTML(p, S.route);
  `);
  const b3 = env3.document.getElementById("lpScroll");
  attachBoxMetrics(b3, { scrollHeight:2400, clientHeight:800 });
  env3.run(`mountLine(project(), S.route, { reload:true })`);
  assert.equal(b3.scrollTop, 1600, "stale reload (>30m) ignores expired position and opens at bottom/latest");
});
