require("../helpers/safety.js");
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

function makeLine(stations, over = {}) {
  return {
    id:"demo",
    slug:"demo",
    title:"Demo Line",
    status:"working",
    running:true,
    workdir:"/code/demo",
    branch:"main",
    topicPath:"lines/demo.md",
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

function loadLineEnv({ line, rows = [], apiHandler = null, IntersectionObserver: ioCtor = undefined, extra = "" } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  if (window.Element?.prototype) {
    window.Element.prototype.scrollTo ||= function scrollTo(opts) {
      if (opts && typeof opts.top === "number") this.scrollTop = opts.top;
    };
    window.Element.prototype.scrollIntoView ||= () => {};
    window.Element.prototype.focus ||= function focus() { document.__focused = this; };
  }
  document.adoptedStyleSheets = [];
  const apiCalls = [];
  const proj = {
    id:"p1",
    name:"PenEcho",
    code:true,
    trunk:"main",
    lines:[line],
    landed:[],
    backlog:[],
    notes:[],
    pictures:[],
    files:[],
    vault:{ path:"/docs" },
  };
  const ctxObj = {
    window,
    document,
    URLSearchParams,
    URL,
    setTimeout,
    clearTimeout,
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
    localStorage:{ getItem:() => null, setItem() {}, removeItem() {} },
    matchMedia:() => ({ matches:false, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame:fn => { fn(); return 1; },
    cancelAnimationFrame() {},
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
  if (ioCtor !== undefined) {
    ctxObj.IntersectionObserver = ioCtor;
    window.IntersectionObserver = ioCtor;
  }
  const ctx = vm.createContext(ctxObj);
  ctx.globalThis = ctx;
  for (const name of ["core", "markdown", "state", "panorama", "composer", "pages", "desk", "line", "hosted"]) {
    vm.runInContext(require("../helpers/source.js").source(`apps/web/lines/${name}.js`), ctx, { filename:name });
  }
  ctx.__proj = proj;
  ctx.__rows = rows;
  ctx.__apiCalls = apiCalls;
  const activityCalls = [];
  ctx.__activityCalls = activityCalls;
  ctx.__apiHandler = apiHandler;
  vm.runInContext(`
    refreshAfterChange = refreshChrome = renderRail = renderSwitcher = syncHash = go = poll = () => {};
    pollActivity = async () => {};
    loadState = async () => false;
    loadProjects = async () => [];
    docById = () => null;
    loadDoc = async () => null;
    api = async (url, opts) => {
      const s = String(url);
      __apiCalls.push(s);
      if (s.includes("/activity")) __activityCalls.push(s);
      if (typeof __apiHandler === "function") return __apiHandler(s, opts);
      return { rows:__rows, seq:__rows.length, total:__rows.length, truncated:false, running:false, started:0, heardAt:0, heardAts:{}, now:"", nows:{}, reviews:{} };
    };
    S.cur = "p1";
    S.data.p1 = __proj;
    S.route = { view:"line", line:${JSON.stringify(line.id)} };
    S.agents = [
      { id:"claude", name:"Claude Code", available:true, runs:true, opens:true },
      { id:"codex", name:"Codex", available:true, runs:true, opens:true },
    ];
    if (__rows.length) {
      const a = activityOf(__proj, lineById(__proj, ${JSON.stringify(line.id)}));
      for (const r of __rows) a.rows.set(r.i, r);
      a.seq = __rows.reduce((m, r) => Math.max(m, r.seq || r.i || 0), 0);
      a.total = __rows.length;
      a.loaded = true;
    }
    this.__S = S;
    this.__ACT = ACT;
    ${extra}
  `, ctx);
  return {
    ctx,
    window,
    document,
    proj,
    apiCalls,
    activityCalls,
    S:ctx.__S,
    ACT:ctx.__ACT,
    run:code => vm.runInContext(code, ctx),
  };
}

function mountPanelWithSteps(env, stepId = "work-1") {
  env.run(`(() => {
    const p = project(), l = lineById(p, "demo");
    const s = lineStation(l, ${JSON.stringify(stepId)});
    S.route = { view:"line", line:l.id, step:s.id };
    document.getElementById("view").innerHTML = lineHTML(p, S.route);
    mountLine(p, S.route);
    S.lineSel = s;
    const panel = document.getElementById("lpPanel");
    panel.hidden = false;
    panel.innerHTML = panelBody(p, l, s);
    LINE_LIFE.wfHelperTab.set(l.id + ":" + s.id, { tab:"steps", focus:"" });
    syncPanelHelpers(p, l, s);
  })()`);
}

test("1. initial loadActivity calls activity?after=0&tail=200 and act-load-earlier fetches full history (after=0) and clears truncated banner", async () => {
  const work1 = { id:"work-1", kind:"work", label:"Work 1", state:"done", agent:"claude", pictures:[], reviewed:false, took:"1m" };
  const line = makeLine([{ id:"ask-1", kind:"ask", state:"done", text:"Do work", when:"2026-12-11 10:00", files:[], pictures:[] }, work1], { status:"done", running:false });
  const tailRows = Array.from({ length:100 }, (_, idx) => makeToolRow(400 + idx, { seq:401 + idx }));
  const fullRows = Array.from({ length:500 }, (_, idx) => makeToolRow(idx, { seq:idx + 1 }));
  const env = loadLineEnv({
    line,
    apiHandler:url => {
      if (url.includes("activity?after=0&tail=200")) {
        return { rows:tailRows, seq:500, total:500, truncated:true, running:false, started:0, heardAt:0, heardAts:{}, now:"", nows:{}, reviews:{} };
      }
      if (url.endsWith("/activity?after=0")) {
        return { rows:fullRows, seq:500, total:500, truncated:false, running:false, started:0, heardAt:0, heardAts:{}, now:"", nows:{}, reviews:{} };
      }
      if (url.includes("activity?after=500")) {
        return { rows:[], seq:500, total:500, truncated:false, running:false, started:0, heardAt:0, heardAts:{}, now:"", nows:{}, reviews:{} };
      }
      return { files:[] };
    },
  });
  await env.run(`loadActivity(project(), lineById(project(), "demo"))`);
  assert.equal(env.activityCalls.length, 1, "one initial activity call");
  assert.match(env.activityCalls[0], /\/topics\/demo\/activity\?after=0&tail=200$/, "initial loadActivity requests ?after=0&tail=200");

  mountPanelWithSteps(env, "work-1");
  await new Promise(r => setTimeout(r, 0));
  env.run(`paintRows(project(), lineById(project(), "demo"), S.lineSel)`);
  assert.equal(env.run(`activityOf(project(), lineById(project(), "demo")).truncated`), true);
  assert.equal(env.run(`activityOf(project(), lineById(project(), "demo")).total`), 500);

  // An incremental poll after=500 must NOT clear truncated before full history is loaded.
  const beforeInc = env.activityCalls.length;
  await env.run(`loadActivity(project(), lineById(project(), "demo"))`);
  assert.match(env.activityCalls[beforeInc], /\/topics\/demo\/activity\?after=500$/, "incremental loadActivity uses after=<seq> without tail");
  assert.equal(env.run(`activityOf(project(), lineById(project(), "demo")).truncated`), true, "incremental poll preserves truncated flag");

  const btn = env.document.querySelector('#lppRows [data-act="act-load-earlier"]');
  assert.ok(btn, "truncated banner with act-load-earlier is rendered");
  assert.match(btn.textContent, /Show earlier/i);

  // Verify scroll preservation when loading earlier steps.
  const scroller = env.document.getElementById("lppScroll");
  let fakeHeight = 600;
  Object.defineProperty(scroller, "scrollHeight", { get:() => fakeHeight, configurable:true });
  scroller.scrollTop = 120;
  const origPaintRows = env.ctx.paintRows;
  env.ctx.paintRows = (...args) => {
    const out = origPaintRows(...args);
    if (env.run(`activityOf(project(), lineById(project(), "demo")).windowExpanded`)) fakeHeight = 1800;
    return out;
  };

  assert.equal(typeof env.ACT["act-load-earlier"], "function", "ACT['act-load-earlier'] is registered");
  const beforeFull = env.activityCalls.length;
  await env.ACT["act-load-earlier"](btn);

  assert.match(env.activityCalls[beforeFull], /\/topics\/demo\/activity\?after=0$/, "act-load-earlier fetches full history with after=0");
  assert.equal(env.run(`activityOf(project(), lineById(project(), "demo")).truncated`), false, "truncated cleared after full fetch");
  assert.equal(env.run(`activityOf(project(), lineById(project(), "demo")).windowExpanded`), true, "windowExpanded set after full fetch");
  assert.equal(env.document.querySelector('#lppRows [data-act="act-load-earlier"]'), null, "truncated banner is cleared");
  assert.equal(env.document.querySelectorAll("#lppRows .act-rows [data-row]").length, 500, "all 500 rows are rendered");
  assert.equal(scroller.scrollTop, 120 + (1800 - 600), "scrollTop adjusted by added scrollHeight delta");
});

test("2. appending 5 new rows and patching a running row in 50-row #lppRows preserves existing DOM identity and open <details>", () => {
  const work1 = { id:"work-1", kind:"work", label:"Work 1", state:"active", agent:"claude", pictures:[], reviewed:false, now:"Reading" };
  const line = makeLine([{ id:"ask-1", kind:"ask", state:"done", text:"Work on it", when:"2026-12-11 10:00", files:[], pictures:[] }, work1]);
  const initialRows = Array.from({ length:50 }, (_, i) => makeToolRow(i, {
    seq:i + 1,
    state:i === 49 ? "running" : "done",
  }));
  const env = loadLineEnv({ line, rows:initialRows });
  mountPanelWithSteps(env, "work-1");
  env.run(`(() => {
    const a = activityOf(project(), lineById(project(), "demo"));
    a.running = true;
    a.started = Date.now() - 5000;
    a.now = "Reading file-49.js";
    paintRows(project(), lineById(project(), "demo"), S.lineSel);
  })()`);

  const host = env.document.getElementById("lppRows");
  const group = host.querySelector(".act-rows details.at-group");
  const row0 = host.querySelector('.act-rows [data-row="0"]');
  const row10 = host.querySelector('.act-rows [data-row="10"]');
  const row25 = host.querySelector('.act-rows [data-row="25"]');
  const row49 = host.querySelector('.act-rows [data-row="49"]');
  assert.ok(group && row0 && row10 && row25 && row49, "initial 50 rows rendered");
  assert.equal(row49.classList.contains("s-running"), true, "row 49 starts running");

  // User opens the tool group, row 10, and running row 49.
  group.open = true;
  row10.open = true;
  row49.open = true;

  // Patch row 49 to done (seq 51) and append 5 new rows (i=50..54, seq=52..56).
  env.run(`(() => {
    const a = activityOf(project(), lineById(project(), "demo"));
    a.rows.set(49, { i:49, seq:51, kind:"tool", step:"work-1", verb:"Read", target:"src/file-49.js", state:"done", output:"finished output", at:1730000050000 });
    for (let i = 50; i < 55; i++) {
      a.rows.set(i, { i, seq:i + 2, kind:"tool", step:"work-1", verb:"Read", target:"src/file-" + i + ".js", state:"done", output:"out " + i, at:1730000050000 + i * 1000 });
    }
    a.seq = 56;
    a.total = 55;
    paintRows(project(), lineById(project(), "demo"), S.lineSel);
  })()`);

  assert.equal(host.querySelector(".act-rows details.at-group"), group, "tool group DOM node keeps === identity");
  assert.equal(host.querySelector('.act-rows [data-row="0"]'), row0, "row 0 keeps === identity");
  assert.equal(host.querySelector('.act-rows [data-row="10"]'), row10, "row 10 keeps === identity");
  assert.equal(host.querySelector('.act-rows [data-row="25"]'), row25, "row 25 keeps === identity");
  assert.equal(group.open, true, "open tool group stays open");
  assert.equal(row10.open, true, "open <details> on row 10 stays open");

  const updated49 = host.querySelector('.act-rows [data-row="49"]');
  assert.equal(updated49.classList.contains("s-done"), true, "patched row 49 updated to s-done");
  assert.equal(updated49.open, true, "open <details> on patched row 49 stays open");
  assert.equal(host.querySelectorAll(".act-rows [data-row]").length, 55, "5 new rows appended (55 total)");
  assert.ok(host.querySelector('.act-rows [data-row="54"]'), "row 54 is present");

  assert.ok(host._actState, "host._actState is tracked");
  assert.equal(host._actState.key, "p1:demo:work-1");
  assert.equal(host._actState.lastSeq, 56);
  assert.equal(host._actState.rowCount, 55);
  assert.equal(host._actState.windowed, false);
  assert.equal(host._actState.live, true);
  assert.equal(typeof host._actState.rowIds?.get, "function");
  assert.equal(host._actState.rowIds.size, 55);
});

test("3. 300-row log renders a 150-row visible window with Show earlier control, trims on append, and expands locally", async () => {
  const work1 = { id:"work-1", kind:"work", label:"Work 1", state:"active", agent:"claude", pictures:[], reviewed:false };
  const line = makeLine([{ id:"ask-1", kind:"ask", state:"done", text:"Big run", when:"2026-12-11 10:00", files:[], pictures:[] }, work1]);
  const rows300 = Array.from({ length:300 }, (_, i) => makeToolRow(i, { seq:i + 1 }));
  const env = loadLineEnv({ line, rows:rows300 });
  mountPanelWithSteps(env, "work-1");
  env.run(`(() => {
    const a = activityOf(project(), lineById(project(), "demo"));
    a.running = true;
    a.started = Date.now() - 10000;
    paintRows(project(), lineById(project(), "demo"), S.lineSel);
  })()`);

  const host = env.document.getElementById("lppRows");
  const rendered = host.querySelectorAll(".act-rows [data-row]");
  assert.equal(rendered.length, 150, "renders 150-row visible window by default");
  assert.equal(rendered[0].dataset.row, "150", "window starts at row 150");
  assert.equal(rendered[149].dataset.row, "299", "window ends at row 299");
  assert.equal(host._actState.windowed, true, "host._actState.windowed is true");

  const earlierBtn = host.querySelector('[data-act="act-load-earlier"]');
  assert.ok(earlierBtn, "Show earlier control is rendered");
  assert.match(earlierBtn.textContent, /Show earlier\s+150\s+steps/i);

  // Append 5 new rows: oldest 5 in DOM are trimmed, existing middle row keeps === identity.
  const row200 = host.querySelector('.act-rows [data-row="200"]');
  env.run(`(() => {
    const a = activityOf(project(), lineById(project(), "demo"));
    for (let i = 300; i < 305; i++) {
      a.rows.set(i, { i, seq:i + 1, kind:"tool", step:"work-1", verb:"Read", target:"src/file-" + i + ".js", state:"done", output:"out", at:1730000400000 + i * 1000 });
    }
    a.seq = 305;
    a.total = 305;
    paintRows(project(), lineById(project(), "demo"), S.lineSel);
  })()`);
  const afterAppend = host.querySelectorAll(".act-rows [data-row]");
  assert.equal(afterAppend.length, 150, "stays windowed at 150 rows after appending 5 more");
  assert.equal(afterAppend[0].dataset.row, "155", "oldest 5 rows trimmed from front");
  assert.equal(afterAppend[149].dataset.row, "304", "newest row 304 appended");
  assert.equal(host.querySelector('.act-rows [data-row="200"]'), row200, "existing middle row keeps === identity after trim+append");
  assert.match(host.querySelector('[data-act="act-load-earlier"]').textContent, /Show earlier\s+155\s+steps/i);

  // Clicking act-load-earlier expands local window without network call.
  env.activityCalls.length = 0;
  await env.ACT["act-load-earlier"](host.querySelector('[data-act="act-load-earlier"]'));
  assert.equal(env.activityCalls.length, 0, "local window expand makes zero network calls when not truncated");
  assert.equal(host.querySelectorAll(".act-rows [data-row]").length, 305, "all 305 rows rendered after expand");
  assert.equal(host.querySelector('[data-act="act-load-earlier"]'), null, "Show earlier button removed after full local expand");
});

test("4. applyLineTelemetry updates #lppRows and active .lp-sum directly without calling GET /activity", () => {
  const work1 = { id:"work-1", kind:"work", label:"Work 1", state:"active", agent:"claude", pictures:[], reviewed:false, now:"Starting…" };
  const line = makeLine([{ id:"ask-1", kind:"ask", state:"done", text:"Run checks", when:"2026-12-11 10:00", files:[], pictures:[] }, work1]);
  const env = loadLineEnv({ line });
  mountPanelWithSteps(env, "work-1");
  env.activityCalls.length = 0;

  assert.equal(typeof env.ctx.applyLineTelemetry, "function", "applyLineTelemetry is exposed globally");

  const snap1 = {
    slug:"demo",
    rows:[makeToolRow(0, { seq:1, verb:"Read", target:"src/a.js" }), makeToolRow(1, { seq:2, verb:"Edited", target:"src/b.js" })],
    seq:2,
    total:2,
    truncated:false,
    running:true,
    started:Date.now() - 3000,
    heardAt:Date.now(),
    heardAts:{ "work-1":Date.now() },
    now:"Running unit tests",
    nows:{ "work-1":"Running unit tests" },
    reviews:{},
  };
  env.ctx.applyLineTelemetry(env.proj, line, snap1);

  assert.equal(env.activityCalls.length, 0, "applyLineTelemetry never calls GET /activity");
  const host = env.document.getElementById("lppRows");
  const row0 = host.querySelector('.act-rows [data-row="0"]');
  assert.ok(row0 && host.querySelector('.act-rows [data-row="1"]'), "telemetry rows painted into #lppRows");

  const activeSum = env.document.querySelector(".lp-work.w-active .lp-sum");
  assert.ok(activeSum, "active work summary element exists");
  assert.equal(activeSum.textContent, "Running unit tests", "active .lp-work.w-active .lp-sum updated from telemetry");

  // Second telemetry tick appends incrementally without rebuilding row0.
  env.ctx.applyLineTelemetry(env.proj, line, {
    ...snap1,
    rows:[makeToolRow(2, { seq:3, verb:"Ran", target:"npm test", code:true })],
    seq:3,
    total:3,
    now:"Finishing up",
    nows:{ "work-1":"Finishing up" },
  });
  assert.equal(env.activityCalls.length, 0, "still zero GET /activity calls");
  assert.equal(host.querySelector('.act-rows [data-row="0"]'), row0, "row 0 kept === identity across telemetry ticks");
  assert.ok(host.querySelector('.act-rows [data-row="2"]'), "new telemetry row appended");
  assert.equal(activeSum.textContent, "Finishing up", ".lp-sum updated on second tick");
});

test("4b. WeakMap memoization of itemHTML in refreshLine reuses HTML for unchanged stations", () => {
  const stations = [];
  for (let i = 1; i <= 10; i++) {
    stations.push({ id:`ask-${i}`, kind:"ask", state:"done", text:`Request ${i} with **markdown**`, when:`2026-12-11 10:${String(i).padStart(2, "0")}`, files:[], pictures:[] });
    stations.push({ id:`work-${i}`, kind:"work", label:`Work ${i}`, state:"done", agent:"claude", out:`Done ${i}`, took:"1m", reviewed:false, pictures:[], files:[] });
  }
  const line = makeLine(stations, { status:"done", running:false });
  const env = loadLineEnv({ line });
  env.run(`(() => {
    const p = project(), l = lineById(p, "demo");
    S.route = { view:"line", line:l.id };
    document.getElementById("view").innerHTML = lineHTML(p, S.route);
    mountLine(p, S.route);
  })()`);

  env.run(`(() => {
    this.__askCalls = [];
    this.__workCalls = [];
    const origAsk = askItem, origWork = workItem;
    askItem = (p, l, s) => { __askCalls.push(s.id); return origAsk(p, l, s); };
    workItem = (p, l, s) => { __workCalls.push(s.id); return origWork(p, l, s); };
  })()`);

  // No station changed: refreshLine should hit WeakMap cache for all 20 stations.
  env.run(`refreshLine()`);
  assert.deepEqual([...env.ctx.__askCalls], [], "unchanged ask stations hit WeakMap memo cache");
  assert.deepEqual([...env.ctx.__workCalls], [], "unchanged work stations hit WeakMap memo cache");

  // Mutate one station's reviewed flag: only that one station recomputes.
  env.run(`(() => {
    const l = lineById(project(), "demo");
    lineStation(l, "work-10").reviewed = true;
    refreshLine();
  })()`);
  assert.deepEqual([...env.ctx.__askCalls], [], "asks still cached when one work changes");
  assert.deepEqual([...env.ctx.__workCalls], ["work-10"], "only the changed work-10 station recomputed");
  assert.equal(env.document.querySelector("#lpThread #item-work-10").classList.contains("is-reviewed"), true, "DOM updated for work-10");
});

test("5. spyLine uses IntersectionObserver when available (zero per-scroll getBoundingClientRect loop) and falls back cleanly when absent", () => {
  const stations = [
    { id:"ask-1", kind:"ask", state:"done", text:"First", when:"2026-12-11 10:00", files:[], pictures:[] },
    { id:"work-1", kind:"work", label:"Work 1", state:"done", agent:"claude", out:"One", took:"1m", reviewed:false, pictures:[], files:[] },
    { id:"ask-2", kind:"ask", state:"done", text:"Second", when:"2026-12-11 10:05", files:[], pictures:[] },
    { id:"work-2", kind:"work", label:"Work 2", state:"done", agent:"claude", out:"Two", took:"1m", reviewed:false, pictures:[], files:[] },
  ];

  // Part A: IntersectionObserver available
  const instances = [];
  class FakeIntersectionObserver {
    constructor(cb, options) {
      this.cb = cb;
      this.options = options;
      this.observed = new Set();
      this.disconnected = false;
      instances.push(this);
    }
    observe(el) { this.observed.add(el); }
    unobserve(el) { this.observed.delete(el); }
    disconnect() { this.disconnected = true; this.observed.clear(); }
    trigger(entries) { this.cb(entries, this); }
  }

  const envA = loadLineEnv({ line:makeLine(stations, { status:"done", running:false }), IntersectionObserver:FakeIntersectionObserver });
  envA.run(`
    const p = project(), l = lineById(p, "demo");
    S.route = { view:"line", line:l.id };
    document.getElementById("view").innerHTML = lineHTML(p, S.route);
    mountLine(p, S.route);
  `);

  const box = envA.document.getElementById("lpScroll");
  assert.equal(instances.length, 1, "one IntersectionObserver created on mount");
  const io = instances[0];
  assert.equal(io.options.root, box, "observer rooted at #lpScroll");
  assert.equal(io.options.rootMargin, "-60px 0px -70% 0px", "exact rootMargin");
  assert.equal(io.options.threshold, 0, "exact threshold");
  const stepEls = [...envA.document.getElementById("lpThread").children].filter(el => el.dataset?.step);
  assert.equal(stepEls.length, 4);
  for (const el of stepEls) assert.equal(io.observed.has(el), true, `observing ${el.dataset.step}`);

  // Spy on getBoundingClientRect of every [data-step] element during scroll events.
  let rectCalls = 0;
  for (const el of stepEls) {
    el.getBoundingClientRect = () => { rectCalls++; return { top:100, bottom:200, left:0, right:100, width:100, height:100 }; };
  }
  box.dispatchEvent(new envA.window.Event("scroll"));
  box.dispatchEvent(new envA.window.Event("scroll"));
  box.dispatchEvent(new envA.window.Event("scroll"));
  assert.equal(rectCalls, 0, "zero per-scroll getBoundingClientRect calls on [data-step] when IntersectionObserver is active");

  // Trigger observer callback for work-2.
  const work2El = stepEls.find(el => el.dataset.step === "work-2");
  io.trigger([{ target:work2El, isIntersecting:true }]);
  assert.equal(envA.document.querySelector('#lpList .lps[data-step="work-2"]').classList.contains("here"), true, "observer callback marks active step in #lpList");

  // Leave view: observer disconnects cleanly.
  envA.run(`unmountLine()`);
  assert.equal(io.disconnected, true, "IntersectionObserver disconnected on unmountLine()");

  // Part B: IntersectionObserver absent (LinkeDOM fallback)
  const envB = loadLineEnv({ line:makeLine(stations, { status:"done", running:false }) });
  envB.run(`
    const p = project(), l = lineById(p, "demo");
    S.route = { view:"line", line:l.id };
    document.getElementById("view").innerHTML = lineHTML(p, S.route);
    mountLine(p, S.route);
  `);
  const boxB = envB.document.getElementById("lpScroll");
  boxB.getBoundingClientRect = () => ({ top:0, bottom:600, left:0, right:800, width:800, height:600 });
  Object.defineProperty(boxB, "scrollHeight", { value:2000, configurable:true });
  Object.defineProperty(boxB, "clientHeight", { value:600, configurable:true });
  boxB.scrollTop = 300;
  const tops = { "ask-1":-200, "work-1":20, "ask-2":180, "work-2":360 };
  for (const el of envB.document.querySelectorAll("#lpThread [data-step]")) {
    const t = tops[el.dataset.step];
    el.getBoundingClientRect = () => ({ top:t, bottom:t + 100, left:0, right:600, width:600, height:100 });
  }
  envB.run(`spyLine()`);
  assert.equal(envB.document.querySelector('#lpList .lps[data-step="work-1"]').classList.contains("here"), true, "fallback spyLine marks work-1 when IntersectionObserver is absent");
});

test("6. rail.css, lines.css, and line.css apply content-visibility: auto with contain-intrinsic-size while keeping overflow-anchor intact", () => {
  const readCss = name => require("../helpers/source.js").source(`apps/web/lines/${name}`);
  const railCss = readCss("rail.css");
  const linesCss = readCss("lines.css");
  const lineCss = readCss("line.css");

  assert.match(railCss, /\.rail-line-item[^{]*\{[^}]*content-visibility:\s*auto[^}]*contain-intrinsic-size:\s*auto\s+31px/s, "rail.css contains .rail-line-item with auto 31px on desktop");
  assert.match(railCss, /@media\s*\(max-width:\s*600px\)[\s\S]*\.rail-line-item\s*\{\s*contain-intrinsic-size:\s*auto\s+44px/, "rail.css sets auto 44px on coarse/mobile");
  assert.doesNotMatch(railCss, /\.rail-line-item:is\(:hover,\s*:focus-within\)\s*>\s*\.rail-line\s*\{\s*padding-right:\s*78px/s, "rail.css hover no longer mutates padding-right");
  assert.match(linesCss, /(?:\.hl-row|\.home-line)[^{]*\{[^}]*content-visibility:\s*auto[^}]*contain-intrinsic-size:\s*auto\s+72px/s, "lines.css contains home list rows with auto 72px");
  assert.match(lineCss, /\.lp-item[^{]*\.lt-turn[^{]*\{[^}]*content-visibility:\s*auto[^}]*contain-intrinsic-size:\s*auto\s+120px/s, "line.css contains .lp-item/.lt-turn with auto 120px");
  assert.match(lineCss, /\.act-rows\s*>\s*\*[^{]*\{[^}]*content-visibility:\s*auto[^}]*contain-intrinsic-size:\s*auto\s+32px/s, "line.css contains .act-rows > * with auto 32px");
  assert.match(lineCss, /\.lp-dock\s*\{\s*overflow-anchor:\s*none;\s*\}/, "line.css preserves scroll anchoring rule on .lp-dock");
});

test("7. P1 regression: older Work with 0 rows after 200-row tail load renders Show earlier while pending/failed and auto-loads full history", async () => {
  const work1 = { id:"work-1", kind:"work", label:"Work 1", state:"done", agent:"claude", out:"Done 1", took:"2m", pictures:[], reviewed:false };
  const work2 = { id:"work-2", kind:"work", label:"Work 2", state:"done", agent:"claude", out:"Done 2", took:"1m", pictures:[], reviewed:false };
  const stations = [
    { id:"ask-1", kind:"ask", state:"done", text:"First ask", when:"2026-12-11 10:00", files:[], pictures:[] },
    work1,
    { id:"ask-2", kind:"ask", state:"done", text:"Second ask", when:"2026-12-11 10:10", files:[], pictures:[] },
    work2,
  ];
  const work1Rows = Array.from({ length:400 }, (_, idx) => makeToolRow(idx + 1, { seq:idx + 1, step:"work-1", target:`src/w1-${idx + 1}.js` }));
  const work2Rows = Array.from({ length:200 }, (_, idx) => makeToolRow(idx + 401, { seq:idx + 401, step:"work-2", target:`src/w2-${idx + 401}.js` }));
  const allRows = [...work1Rows, ...work2Rows];

  // Part A: Pending full fetch renders [data-act="act-load-earlier"], deduplicates in-flight full fetches, then renders work-1's 400 rows on resolve.
  let resolveFull;
  let fullFetchCount = 0;
  const env = loadLineEnv({
    line:makeLine(stations, { status:"done", running:false }),
    apiHandler:url => {
      if (url.includes("activity?after=0&tail=200")) {
        return { rows:work2Rows, seq:600, total:600, truncated:true, running:false, started:0, heardAt:0, heardAts:{}, now:"", nows:{}, reviews:{} };
      }
      if (url.endsWith("/activity?after=0")) {
        fullFetchCount++;
        return new Promise(resolve => { resolveFull = resolve; });
      }
      if (url.includes("activity?after=600")) {
        return { rows:[], seq:600, total:600, truncated:false, running:false, started:0, heardAt:0, heardAts:{}, now:"", nows:{}, reviews:{} };
      }
      return { files:[] };
    },
  });

  await env.run(`loadActivity(project(), lineById(project(), "demo"))`);
  assert.equal(env.activityCalls.length, 1);
  assert.match(env.activityCalls[0], /\/topics\/demo\/activity\?after=0&tail=200$/);
  assert.equal(env.run(`activityOf(project(), lineById(project(), "demo")).truncated`), true);
  assert.equal(env.run(`activityOf(project(), lineById(project(), "demo")).total`), 600);

  // Mount Line with work-2 selected first: work-2 has 200 loaded rows so no full fetch is triggered.
  mountPanelWithSteps(env, "work-2");
  env.run(`paintRows(project(), lineById(project(), "demo"), S.lineSel)`);
  assert.equal(fullFetchCount, 0, "viewing work-2 with loaded tail rows does not auto-fetch full history");
  assert.equal(env.document.querySelectorAll("#lppRows .act-rows [data-row]").length, 150, "work-2 renders 150 windowed rows");

  // Now select older work-1 (0 rows in tail): must immediately render Show earlier AND start a single ?after=0 full load.
  env.run(`(() => {
    const l = lineById(project(), "demo");
    const w1 = lineStation(l, "work-1");
    LINE_LIFE.wfHelperTab.set(l.id + ":" + w1.id, { tab:"steps", focus:"" });
    pickStep(l, w1, { scroll:false });
  })()`);
  // Triggering paintRows again while the full fetch is still in flight must NOT duplicate ?after=0.
  env.run(`paintRows(project(), lineById(project(), "demo"), S.lineSel)`);

  assert.equal(fullFetchCount, 1, "selecting older work-1 triggers exactly one ?after=0 full fetch (guarded against duplicates)");
  assert.ok(env.activityCalls.some(u => u.endsWith("/topics/demo/activity?after=0")), "requested full history ?after=0");
  const pendingBtn = env.document.querySelector('#lppRows [data-act="act-load-earlier"]');
  assert.ok(pendingBtn, "while full fetch is pending, [data-act='act-load-earlier'] is rendered instead of an empty dead state");
  assert.match(pendingBtn.textContent, /^Show earlier steps$/i);

  // Resolve full fetch with all 600 rows.
  resolveFull({ rows:allRows, seq:600, total:600, truncated:false, running:false, started:0, heardAt:0, heardAts:{}, now:"", nows:{}, reviews:{} });
  await new Promise(r => setTimeout(r, 10));

  assert.equal(env.run(`activityOf(project(), lineById(project(), "demo")).truncated`), false, "truncated cleared after full fetch");
  const w1Rendered = env.document.querySelectorAll("#lppRows .act-rows [data-row]");
  assert.equal(w1Rendered.length, 400, "all 400 rows of work-1 are displayed");
  assert.equal(w1Rendered[0].dataset.row, "1", "starts at work-1's first row");
  assert.equal(w1Rendered[399].dataset.row, "400", "ends at work-1's last row");
  assert.equal(env.document.querySelector('#lppRows [data-act="act-load-earlier"]'), null, "Show earlier banner cleared after full load");

  // Part B: If full fetch fails, Show earlier control remains rendered (no empty dead state, no retry storm) and clicking it retries.
  let failFull = true;
  let fullAttemptsB = 0;
  const envB = loadLineEnv({
    line:makeLine(stations, { status:"done", running:false }),
    apiHandler:url => {
      if (url.includes("activity?after=0&tail=200")) {
        return { rows:work2Rows, seq:600, total:600, truncated:true, running:false, started:0, heardAt:0, heardAts:{}, now:"", nows:{}, reviews:{} };
      }
      if (url.endsWith("/activity?after=0")) {
        fullAttemptsB++;
        if (failFull) return Promise.reject(new Error("network offline"));
        return { rows:allRows, seq:600, total:600, truncated:false, running:false, started:0, heardAt:0, heardAts:{}, now:"", nows:{}, reviews:{} };
      }
      if (url.includes("activity?after=600")) {
        return { rows:[], seq:600, total:600, truncated:false, running:false, started:0, heardAt:0, heardAts:{}, now:"", nows:{}, reviews:{} };
      }
      return { files:[] };
    },
  });

  await envB.run(`loadActivity(project(), lineById(project(), "demo"))`);
  mountPanelWithSteps(envB, "work-2");
  envB.run(`(() => {
    const l = lineById(project(), "demo");
    const w1 = lineStation(l, "work-1");
    LINE_LIFE.wfHelperTab.set(l.id + ":" + w1.id, { tab:"steps", focus:"" });
    pickStep(l, w1, { scroll:false });
  })()`);
  await new Promise(r => setTimeout(r, 10));

  assert.equal(fullAttemptsB, 1, "attempted full fetch once on work-1 selection");
  // Subsequent paintRows after failure must not spin in a retry loop.
  envB.run(`paintRows(project(), lineById(project(), "demo"), S.lineSel)`);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(fullAttemptsB, 1, "no retry loop after failed auto full fetch");

  const failedBtn = envB.document.querySelector('#lppRows [data-act="act-load-earlier"]');
  assert.ok(failedBtn, "after failed full fetch, [data-act='act-load-earlier'] is still rendered");
  assert.match(failedBtn.textContent, /^Show earlier steps$/i);

  // Network recovers: manual click on Show earlier loads work-1's 400 rows.
  failFull = false;
  await envB.ACT["act-load-earlier"](failedBtn);
  assert.equal(fullAttemptsB, 2, "manual click retries ?after=0");
  assert.equal(envB.document.querySelectorAll("#lppRows .act-rows [data-row]").length, 400, "manual retry renders all 400 rows of work-1");
  assert.equal(envB.document.querySelector('#lppRows [data-act="act-load-earlier"]'), null, "Show earlier banner removed after manual retry");
});

test("8. Work 8 P2-8: Show earlier counts only the selected Work's local hidden rows and omits banner once selected Work's start row is loaded", async () => {
  const work1 = { id:"work-1", kind:"work", label:"Work 1", state:"done", agent:"claude", out:"Done 1", took:"2m", pictures:[], reviewed:false };
  const work2 = { id:"work-2", kind:"work", label:"Work 2", state:"done", agent:"claude", out:"Done 2", took:"1m", pictures:[], reviewed:false };
  const stations = [
    { id:"ask-1", kind:"ask", state:"done", text:"First", when:"2026-12-11 10:00", files:[], pictures:[] },
    work1,
    { id:"ask-2", kind:"ask", state:"done", text:"Second", when:"2026-12-11 10:10", files:[], pictures:[] },
    work2,
  ];
  const work2Rows = [
    { i:401, seq:401, kind:"start", agent:"claude", at:1700000401000, step:"work-2" },
    ...Array.from({ length:199 }, (_, idx) => makeToolRow(idx + 402, { seq:idx + 402, step:"work-2", target:`src/w2-${idx + 1}.js` })),
  ];
  let fullFetches = 0;
  const env = loadLineEnv({
    line:makeLine(stations, { status:"done", running:false }),
    apiHandler:url => {
      if (url.includes("activity?after=0&tail=200")) {
        return { rows:work2Rows, seq:600, total:600, truncated:true, running:false, started:0, heardAt:0, heardAts:{}, now:"", nows:{}, reviews:{} };
      }
      if (url.endsWith("/activity?after=0")) {
        fullFetches++;
        return { rows:work2Rows, seq:600, total:600, truncated:false, running:false, started:0, heardAt:0, heardAts:{}, now:"", nows:{}, reviews:{} };
      }
      return { files:[] };
    },
  });

  await env.run(`loadActivity(project(), lineById(project(), "demo"))`);
  mountPanelWithSteps(env, "work-2");
  env.run(`paintRows(project(), lineById(project(), "demo"), S.lineSel)`);

  // work-2 has 200 rows (150 visible, 50 hidden locally) + 400 server-hidden rows belonging to work-1.
  const btn = env.document.querySelector('#lppRows [data-act="act-load-earlier"]');
  assert.ok(btn, "Show earlier button rendered for work-2's 50 local hidden rows");
  assert.equal(btn.textContent.trim(), "Show earlier 50 steps", "count must be work-2's 50 local hidden rows, not 450 across the whole Line");

  // Expanding local rows reveals work-2's start row, so banner disappears with 0 full-history fetch!
  await env.ACT["act-load-earlier"](btn);
  assert.equal(fullFetches, 0, "must not fetch full history when work-2 already has its start row");
  assert.equal(env.document.querySelector('#lppRows [data-act="act-load-earlier"]'), null, "banner disappears once work-2's start row is visible");
});

test("9. Work 8 P2-9: act-jump expands windowed rows and jumps to rows outside the 150-row DOM window", async () => {
  const work = { id:"work-1", kind:"work", label:"Work 1", state:"done", agent:"claude", out:"Done", took:"3m", pictures:[], reviewed:false };
  const rows = Array.from({ length:300 }, (_, idx) => makeToolRow(idx + 1, { seq:idx + 1, step:"work-1", target:`src/file-${idx + 1}.js` }));
  const env = loadLineEnv({
    line:makeLine([work], { status:"done", running:false }),
    apiHandler:() => ({ rows, seq:300, total:300, truncated:false, running:false, started:0, heardAt:0, heardAts:{}, now:"", nows:{}, reviews:{} }),
  });

  await env.run(`loadActivity(project(), lineById(project(), "demo"))`);
  mountPanelWithSteps(env, "work-1");
  env.run(`paintRows(project(), lineById(project(), "demo"), S.lineSel)`);

  // Row 3 is outside the 150-row window (rows 151..300 are mounted).
  assert.equal(env.document.querySelector('#lppRows .act-rows [data-row="3"]'), null, "row 3 initially outside 150-row DOM window");

  let jumpedRow = null;
  const fakeChip = env.document.createElement("button");
  fakeChip.dataset.act = "act-jump";
  fakeChip.dataset.row = "3";
  await env.ACT["act-jump"](fakeChip);

  jumpedRow = env.document.querySelector('#lppRows .act-rows [data-row="3"]');
  assert.ok(jumpedRow, "act-jump must expand window so row 3 is in the DOM");
  assert.equal(jumpedRow.classList.contains("flash"), true, "act-jump must flash the target row after expanding");
  const group = jumpedRow.closest("details.at-group");
  if (group) assert.equal(group.open, true, "enclosing details group must be opened");
});

test("10. Work 8 P2-10: itemHTML cache invalidates when Line-level l.asking, l.questions, or waitingForReply changes optimistically", () => {
  const work = { id:"work-1", kind:"work", label:"Work 1", state:"wait", agent:"claude", out:"Need choice", took:"1m", asked:true, pictures:[], files:[] };
  const line = makeLine([work], {
    status:"waiting",
    running:false,
    asking:{ kind:"tool", answerable:true, step:"work-1", requestId:"req-1", questions:[{ id:"q1", text:"Proceed?", options:[{ label:"Yes" }] }] },
    questions:[],
  });
  const env = loadLineEnv({ line });

  const htmlBefore = env.run(`(() => { const p = project(), l = lineById(p, "demo"); return itemHTML(p, l, l.stations[0]); })()`);
  assert.match(htmlBefore, /Proceed\?/, "initial itemHTML renders Line-level asking card");

  // Optimistic answer mutates l.asking = null in place without replacing work object
  const htmlAfter = env.run(`(() => {
    const p = project(), l = lineById(p, "demo");
    l.asking = null;
    return itemHTML(p, l, l.stations[0]);
  })()`);
  assert.doesNotMatch(htmlAfter, /Proceed\?/, "itemHTML cache must invalidate when l.asking is cleared optimistically");
});

test("11. Work 8 P3-6: loadActivity and applyLineTelemetry recover when activity seq rolls back after Line delete + recreate under same slug", async () => {
  const work = { id:"work-1", kind:"work", label:"Work 1", state:"active", agent:"claude", out:"", took:"", pictures:[], reviewed:false };
  let phase = 1;
  const env = loadLineEnv({
    line:makeLine([work], { status:"working", running:true }),
    apiHandler:url => {
      if (phase === 1) {
        return {
          rows:[
            makeToolRow(1, { seq:100, step:"work-1", target:"old-1.js" }),
            makeToolRow(2, { seq:200, step:"work-1", target:"old-2.js" }),
          ],
          seq:200, total:200, truncated:false, running:true, started:0, heardAt:0, heardAts:{}, now:"", nows:{}, reviews:{},
        };
      }
      // Phase 2: Line was deleted and recreated under same slug -> seq rolled back to 2!
      if (url.includes("after=200")) {
        return { rows:[], seq:2, total:2, truncated:false, running:true, started:0, heardAt:0, heardAts:{}, now:"Fresh", nows:{}, reviews:{} };
      }
      return {
        rows:[
          makeToolRow(1, { seq:1, step:"work-1", target:"new-1.js" }),
          makeToolRow(2, { seq:2, step:"work-1", target:"new-2.js" }),
        ],
        seq:2, total:2, truncated:false, running:true, started:0, heardAt:0, heardAts:{}, now:"Fresh", nows:{}, reviews:{},
      };
    },
  });

  // Phase 1: old Line at seq=200
  await env.run(`loadActivity(project(), lineById(project(), "demo"))`);
  assert.equal(env.run(`activityOf(project(), lineById(project(), "demo")).seq`), 200);
  assert.equal(env.run(`activityOf(project(), lineById(project(), "demo")).rows.size`), 2);

  // Phase 2: recreated Line has seq=2 (< 200) -> poll sees rollback, clears old rows, resets seq so next poll fetches new rows
  phase = 2;
  await env.run(`loadActivity(project(), lineById(project(), "demo"))`);
  assert.equal(env.run(`activityOf(project(), lineById(project(), "demo")).rows.size`), 0, "stale rows from deleted Line must be cleared on seq rollback");
  assert.equal(env.run(`activityOf(project(), lineById(project(), "demo")).seq`), 0, "seq resets to 0 so incremental poll does not skip new rows 1..2");

  // Next poll fetches the recreated Line's rows 1..2
  await env.run(`loadActivity(project(), lineById(project(), "demo"))`);
  assert.equal(env.run(`activityOf(project(), lineById(project(), "demo")).seq`), 2);
  assert.equal(env.run(`activityOf(project(), lineById(project(), "demo")).rows.get(1)?.target`), "new-1.js");

  // Also test rollback via applyLineTelemetry
  env.run(`applyLineTelemetry(project(), lineById(project(), "demo"), { slug:"demo", rows:[], seq:1, total:1, running:true })`);
  assert.equal(env.run(`activityOf(project(), lineById(project(), "demo")).seq`), 0, "applyLineTelemetry resets seq on rollback");
  assert.equal(env.run(`activityOf(project(), lineById(project(), "demo")).rows.size`), 0, "applyLineTelemetry clears old rows on rollback");
});

test("12. Work 8 P3-7: syncSpyObserver observes nested [data-step] descendants and incorporates filterBarHeight into rootMargin", () => {
  const stations = [
    { id:"ask-1", kind:"ask", state:"done", text:"First", when:"2026-12-11 10:00", files:[], pictures:[] },
    { id:"work-1", kind:"work", label:"Work 1", state:"done", agent:"claude", out:"One", took:"1m", reviewed:false, pictures:[], files:[] },
  ];
  const instances = [];
  class FakeIntersectionObserver {
    constructor(cb, options) {
      this.cb = cb;
      this.options = options;
      this.observed = new Set();
      this.disconnected = false;
      instances.push(this);
    }
    observe(el) { this.observed.add(el); }
    unobserve(el) { this.observed.delete(el); }
    disconnect() { this.disconnected = true; this.observed.clear(); }
  }
  const env = loadLineEnv({ line:makeLine(stations, { status:"done", running:false }), IntersectionObserver:FakeIntersectionObserver });
  env.run(`
    const p = project(), l = lineById(p, "demo");
    S.route = { view:"line", line:l.id };
    document.getElementById("view").innerHTML = lineHTML(p, S.route);
    const bar = document.getElementById("lpStuck") || document.getElementById("lpFilters");
    Object.defineProperty(bar, "offsetHeight", { value:44, configurable:true });
    mountLine(p, S.route);
  `);

  assert.equal(instances.length, 1);
  assert.equal(instances[0].options.rootMargin, "-104px 0px -70% 0px", "rootMargin must include 60 + filterBarHeight()");

  // Add a nested [data-step] descendant inside a wrapper div in #lpThread
  const nested = env.document.createElement("div");
  nested.dataset.step = "work-nested";
  const wrap = env.document.createElement("div");
  wrap.className = "lp-wrap";
  wrap.appendChild(nested);
  env.document.getElementById("lpThread").appendChild(wrap);
  env.run(`syncSpyObserver()`);
  assert.equal(instances[instances.length - 1].observed.has(nested), true, "syncSpyObserver must observe nested #lpThread [data-step] descendants, not only direct children");

  // Changing filterBarHeight recreates observer with updated rootMargin
  env.run(`(() => {
    const bar2 = document.getElementById("lpStuck") || document.getElementById("lpFilters");
    Object.defineProperty(bar2, "offsetHeight", { value:0, configurable:true });
    syncSpyObserver();
  })()`);
  assert.equal(instances.length, 2, "observer recreates when filterBarHeight changes");
  assert.equal(instances[0].disconnected, true, "previous observer disconnected on rootMargin update");
  assert.equal(instances[1].options.rootMargin, "-60px 0px -70% 0px");
});

test("words sent into a Run show their start with an ellipsis, open whole, and stay open while new steps arrive (PE-2780)", () => {
  const work1 = { id:"work-1", kind:"work", label:"Work 1", state:"active", agent:"claude", pictures:[], reviewed:false };
  const line = makeLine([{ id:"ask-1", kind:"ask", state:"done", text:"Do work", when:"2026-12-24 17:16", files:[], pictures:[] }, work1]);
  const note = (i, text, over = {}) => ({ i, seq:i + 1, kind:"note", step:"work-1", at:1730000000000 + i, text, ...over });
  const long = `You steered: ${"字".repeat(299)}😀${"尾".repeat(400)}<b>`, list = `You replied: ${Array.from({ length:14 }, (_, n) => `${n + 1}. item`).join("\n")}`;
  const rows = [
    note(0, long, { sent:true }),
    note(1, "You steered: Keep it brief", { sent:true }),
    note(2, list, { sent:true }),
    note(3, `You steered: ${"旧".repeat(300)}`),
    note(4, `Something the agent's app said: ${"x".repeat(300)}`),
  ];
  const env = loadLineEnv({ line, rows });
  mountPanelWithSteps(env);
  env.run(`paintRows(project(), lineById(project(), "demo"), S.lineSel)`);
  const at = i => env.document.querySelector(`#lppRows [data-row="${i}"]`), more = i => at(i).querySelector('[data-act="sent-more"]'), words = i => at(i).querySelector("span").textContent;

  assert.ok(words(0).endsWith("字…"), "cut between characters, never inside one");
  assert.ok(words(0).length < 320);
  assert.equal(more(0).textContent, "Show all");
  assert.equal(more(0).getAttribute("aria-expanded"), "false");
  assert.equal(at(1).textContent, "You steered: Keep it brief");
  assert.equal(more(1), null, "short words need no button");
  assert.ok(words(2).endsWith("8. item…"), "many short lines fold too");
  assert.ok(at(3).textContent.endsWith("旧…"), "a row saved short says it was cut");
  assert.ok(at(4).textContent.endsWith("x"), "other notes stay as they are");

  const row0 = at(0);
  env.ACT["sent-more"](more(0));
  assert.equal(words(0), long, "all of it, as text");
  assert.equal(more(0).textContent, "Show less");
  assert.equal(more(0).getAttribute("aria-expanded"), "true");

  env.ctx.__more = makeToolRow(5);
  env.run(`(() => { const a = activityOf(project(), lineById(project(), "demo")); a.rows.set(5, __more); a.seq = 6; paintRows(project(), lineById(project(), "demo"), S.lineSel); })()`);
  assert.equal(at(0), row0, "a new step leaves the row in place");
  assert.equal(words(0), long);
  env.run(`(() => { const host = document.getElementById("lppRows"); host.dataset.sig = ""; host._actState = null; paintRows(project(), lineById(project(), "demo"), S.lineSel); })()`);
  assert.equal(words(0), long, "still open after the list is drawn again");

  env.ACT["sent-more"](more(0));
  assert.ok(words(0).endsWith("字…"));
  assert.equal(more(0).textContent, "Show all");
});
