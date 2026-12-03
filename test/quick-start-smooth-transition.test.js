"use strict";
require("./helpers/safety.js");

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const { parseHTML } = require("./helpers/dom.js");

const ROOT = path.resolve(__dirname, "..");
const readLineFile = name => fs.readFileSync(path.join(ROOT, "public/lines", name), "utf8");

test("Quick Start Orchestrator launch keeps visible prompt intact until switchProject, skips serial loadProjects, and sets S.qsLaunch", async () => {
  const { document, window } = parseHTML(`<!doctype html><html><body><main id="view"></main></body></html>`);
  const proj = { id:"p1", name:"PenEcho", color:"#2563eb", code:"/tmp/penecho", docsPath:"/tmp/docs", lastOpenedAt:100 };
  const S = {
    projects:[proj],
    data:{ p1:{ ...proj, git:false, lines:[], landed:[], backlog:[], branches:{} } },
    cur:"p1",
    route:{ view:"home" },
    comp:{},
    quickStart:true,
    shelfPage:false,
    flying:false,
  };
  const comp = key => (S.comp[key] ||= { text:"", files:[], refers:[], flags:{}, cmd:null });
  const events = [];
  let sawDuringSwitch = null;

  const ctx = vm.createContext({
    window, document, S, ACT:{}, HOSTED:false, EMBED:null,
    $:(s, r = document) => r.querySelector(s),
    $$:(s, r = document) => [...r.querySelectorAll(s)],
    esc:v => String(v ?? ""),
    ic:() => "",
    glyph:() => "",
    brandMark:() => "",
    comp,
    pathFor:id => `/projects/${id}`,
    assetUrl:(p, rel) => `/api/file/${p.id}/${rel}`,
    targetBody:() => ({}),
    uploadFiles:async () => [],
    orchPresets:() => [{ id:"pre-1", name:"Antigravity", agent:"antigravity", available:true }],
    orchChosen:() => ({ id:"pre-1", name:"Antigravity", agent:"antigravity", available:true }),
    orchAgentLabel:p => p.name,
    orchAgentInnerHTML:(p, label) => `<span>${label}</span>`,
    orchGearHTML:() => "",
    orchSettings:() => ({}),
    api:async (route, opts = {}) => {
      events.push(`api ${opts.method || "GET"} ${route}`);
      return { line:"smooth-line", status:"working" };
    },
    loadProjects:async () => { events.push("loadProjects"); },
    loadState:async () => { events.push("loadState"); },
    switchProject:async (id, opts) => {
      events.push("switchProject");
      const ta = document.querySelector("#qsRoot .qs-input");
      sawDuringSwitch = {
        id,
        opts,
        quickStart:S.quickStart,
        qsLaunch:S.qsLaunch ? { ...S.qsLaunch } : null,
        textareaValue:ta?.value,
        sending:S.comp["quick-start"].sending,
      };
    },
    wireComposers:() => {},
    syncComposer:() => {},
    rememberBoxes:() => {},
    closeMenu:() => {},
    refreshChrome:() => {},
    unmountLine:() => {},
    SHEET:null,
    toast:() => {},
    location:{ hash:"#start/p1" },
    history:{ replaceState:() => {} },
    localStorage:{ getItem:() => null, setItem:() => {} },
    URL,
    setTimeout:() => 0,
    clearTimeout,
    Date, JSON, Math, Object, Array, Set, Map, Promise, Boolean, String, Number,
    encodeURIComponent, decodeURIComponent,
  });

  vm.runInContext(readLineFile("quick-line.js"), ctx);
  const view = document.getElementById("view");
  ctx.renderQuickStart(view);
  const form = view.querySelector(".qs-composer");
  const ta = view.querySelector(".qs-input");
  ta.value = "from pic1 to pic2 should be smooth";
  S.comp["quick-start"].text = ta.value;

  await ctx.quickStartSubmit(form);

  assert.equal(sawDuringSwitch.id, "p1");
  assert.equal(sawDuringSwitch.opts.route.line, "smooth-line");
  assert.equal(sawDuringSwitch.quickStart, true, "S.quickStart stays true until switchProject -> go() commits the swap");
  assert.equal(sawDuringSwitch.qsLaunch?.projectId, "p1");
  assert.equal(sawDuringSwitch.qsLaunch?.line, "smooth-line");
  assert.equal(sawDuringSwitch.textareaValue, "from pic1 to pic2 should be smooth", "visible textarea is not wiped blank before leaving pic1");
  assert.equal(sawDuringSwitch.sending, true, "sending state stays steady until transition starts");
  assert.equal(events.indexOf("switchProject") < events.indexOf("loadProjects"), true, "switchProject does not wait serially on loadProjects");
  assert.equal(S.quickStart, false, "S.quickStart is cleared after submit");
  assert.equal(S.qsLaunch, null, "S.qsLaunch is cleaned up after submit");
  assert.equal(S.comp["quick-start"].text, "", "composer draft model is cleared");
  assert.equal(S.comp["quick-start"].sending, undefined, "sending flag is cleared");
});

test("Quick Start Orchestrator Add for later (second option or Cmd+Enter) also keeps visible prompt intact until switchProject and sets S.qsLaunch", async () => {
  const { document, window } = parseHTML(`<!doctype html><html><body><main id="view"></main></body></html>`);
  const proj = { id:"p1", name:"PenEcho", color:"#2563eb", code:"/tmp/penecho", docsPath:"/tmp/docs", lastOpenedAt:100 };
  const S = {
    projects:[proj],
    data:{ p1:{ ...proj, git:false, lines:[], landed:[], backlog:[], branches:{} } },
    cur:"p1",
    route:{ view:"home" },
    comp:{},
    quickStart:true,
    shelfPage:false,
    flying:false,
  };
  const comp = key => (S.comp[key] ||= { text:"", files:[], refers:[], flags:{}, cmd:null });
  const events = [];
  const toasts = [];
  let sawDuringSwitch = null;

  const ctx = vm.createContext({
    window, document, S, ACT:{}, HOSTED:false, EMBED:null, MOD_ENTER:"⌘↵",
    $:(s, r = document) => r.querySelector(s),
    $$:(s, r = document) => [...r.querySelectorAll(s)],
    esc:v => String(v ?? ""),
    ic:() => "",
    glyph:() => "",
    brandMark:() => "",
    comp,
    pathFor:id => `/projects/${id}`,
    assetUrl:(p, rel) => `/api/file/${p.id}/${rel}`,
    targetBody:() => ({}),
    uploadFiles:async () => [],
    orchPresets:() => [{ id:"pre-1", name:"Antigravity", agent:"antigravity", available:true }],
    orchChosen:() => ({ id:"pre-1", name:"Antigravity", agent:"antigravity", available:true }),
    orchAgentLabel:p => p.name,
    orchAgentInnerHTML:(p, label) => `<span>${label}</span>`,
    orchGearHTML:() => "",
    orchSettings:() => ({}),
    api:async (route, opts = {}) => {
      events.push(`api ${opts.method || "GET"} ${route}`);
      return { line:"deferred-smooth-line", status:"waiting" };
    },
    loadProjects:async () => { events.push("loadProjects"); },
    loadState:async () => { events.push("loadState"); },
    switchProject:async (id, opts) => {
      events.push("switchProject");
      const ta = document.querySelector("#qsRoot .qs-input");
      sawDuringSwitch = {
        id,
        opts,
        quickStart:S.quickStart,
        qsLaunch:S.qsLaunch ? { ...S.qsLaunch } : null,
        textareaValue:ta?.value,
        sending:S.comp["quick-start"].sending,
      };
    },
    wireComposers:() => {},
    syncComposer:() => {},
    rememberBoxes:() => {},
    closeMenu:() => {},
    openMenu:(_el, items) => { ctx._menuItems = items; },
    refreshChrome:() => {},
    unmountLine:() => {},
    SHEET:null,
    toast:(msg, action) => { toasts.push({ msg, action }); },
    location:{ hash:"#start/p1" },
    history:{ replaceState:() => {} },
    localStorage:{ getItem:() => null, setItem:() => {} },
    URL,
    setTimeout:() => 0,
    clearTimeout,
    Date, JSON, Math, Object, Array, Set, Map, Promise, Boolean, String, Number,
    encodeURIComponent, decodeURIComponent,
  });

  vm.runInContext(readLineFile("quick-line.js"), ctx);
  const view = document.getElementById("view");
  ctx.renderQuickStart(view);
  ctx.ACT["qs-send-mode"](view.querySelector('[data-act="qs-send-mode"]'));
  const laterItem = ctx._menuItems.find(i => i.label === "Add for later");
  assert.equal(laterItem.note, "Save deferred task & open the new Line");
  laterItem.fn();

  const form = view.querySelector(".qs-composer");
  const ta = view.querySelector(".qs-input");
  ta.value = "defer this smoothly";
  S.comp["quick-start"].text = ta.value;

  await ctx.quickStartSubmit(form);

  assert.ok(events.includes("api POST /projects/p1/orchestrator/save"), "posts to /orchestrator/save");
  assert.equal(sawDuringSwitch.id, "p1");
  assert.equal(sawDuringSwitch.opts.route.line, "deferred-smooth-line");
  assert.equal(sawDuringSwitch.opts.fresh, true);
  assert.equal(sawDuringSwitch.quickStart, true, "S.quickStart stays true until switchProject -> go() commits the swap");
  assert.equal(sawDuringSwitch.qsLaunch?.projectId, "p1");
  assert.equal(sawDuringSwitch.qsLaunch?.line, "deferred-smooth-line");
  assert.equal(sawDuringSwitch.qsLaunch?.deferred, true, "marks deferred launch so switchProject skips unnecessary activity preload");
  assert.equal(sawDuringSwitch.textareaValue, "defer this smoothly", "visible textarea is not cleared before smooth transition");
  assert.equal(sawDuringSwitch.sending, true, "sending state stays steady until transition starts");
  assert.equal(events.indexOf("switchProject") < events.indexOf("loadProjects"), true, "switchProject does not wait serially on loadProjects");
  assert.equal(S.quickStart, false, "S.quickStart is cleared after submit");
  assert.equal(S.qsLaunch, null, "S.qsLaunch is cleaned up after submit");
  assert.equal(S.comp["quick-start"].text, "", "composer draft model is cleared");
  assert.equal(S.comp["quick-start"].sending, undefined, "sending flag is cleared");
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].msg, "Task added for later");
  assert.equal(toasts[0].action, undefined);
});

test("flightFromQuickStart captures pic1 elements, morphs composer -> Ask, animates pic2 panels, pauses polls, and cleans up cleanly", async () => {
  const { document, window } = parseHTML(`<!doctype html><html><body>
    <header id="projbar" class="projbar bare"><span class="projbar-title">New line</span></header>
    <main id="view">
      <div class="page qs-page" id="qsRoot">
        <div class="qs-stage">
          <header class="qs-hero"><div class="qs-mark"></div><h1 class="qs-title">What should we work on?</h1></header>
          <div class="qs-dock">
            <div class="qs-context-bar"><span>PenEcho</span></div>
            <form class="composer qs-composer" data-comp="quick-start">
              <textarea class="cmp-input qs-input"></textarea>
              <div class="cmp-bar qs-cmp-bar"><button type="button" class="send-btn">Start</button></div>
            </form>
            <p class="qs-foot-hint">Orchestrator in PenEcho</p>
          </div>
        </div>
      </div>
    </main>
  </body></html>`);

  const ta = document.querySelector("#qsRoot .qs-input");
  ta.value = "Make transition magical";

  const rects = new Map();
  const rect = (left, top, width, height) => ({ left, top, width, height, right:left + width, bottom:top + height });
  rects.set("view", rect(0, 46, 1280, 754));
  rects.set("qsHero", rect(350, 120, 580, 120));
  rects.set("qsCtx", rect(274, 280, 732, 42));
  rects.set("qsComp", rect(260, 310, 760, 126));
  rects.set("qsFoot", rect(260, 448, 760, 22));
  rects.set("barTitle", rect(96, 12, 80, 22));

  const animations = [];
  const attachAnimate = el => {
    el.animate = (keyframes, opts) => {
      let resolveFinished;
      const finished = new Promise(resolve => { resolveFinished = resolve; });
      const anim = { el, keyframes, opts, cancelled:false, finished, finishNow:() => resolveFinished(), cancel() { this.cancelled = true; resolveFinished(); } };
      animations.push(anim);
      return anim;
    };
  };
  const walkAnimate = root => {
    attachAnimate(root);
    root.querySelectorAll?.("*").forEach(attachAnimate);
  };
  walkAnimate(document.body);

  const origCreate = document.createElement.bind(document);
  document.createElement = tag => {
    const el = origCreate(tag);
    attachAnimate(el);
    return el;
  };
  const origClone = window.Element.prototype.cloneNode;
  window.Element.prototype.cloneNode = function cloneWithAnimate(deep) {
    const c = origClone.call(this, deep);
    walkAnimate(c);
    return c;
  };

  let reduced = false, refreshCount = 0, pollActCount = 0;
  const S = { projects:[], data:{}, cur:"p1", route:{ view:"line", line:"smooth-line" }, comp:{}, flying:false, flyMissed:false };
  const flightCleanups = [];

  const lineSrc = readLineFile("line.js");
  // Extract flightFromQuickStart + helpers cleanly in a minimal sandbox.
  const startIdx = lineSrc.indexOf("function flightFromQuickStart(");
  const endIdx = lineSrc.indexOf("// ---------- Draw on any Markdown file.");
  assert.ok(startIdx > 0 && endIdx > startIdx, "found flightFromQuickStart in line.js");
  const snippet = lineSrc.slice(startIdx, endIdx);

  const ctx = vm.createContext({
    window, document, S, flightCleanups,
    $:(s, r = document) => r.querySelector(s),
    $$:(s, r = document) => [...r.querySelectorAll(s)],
    clamp:(v, a, b) => Math.min(b, Math.max(a, v)),
    reducedMotion:() => reduced,
    cleanFlight:() => { while (flightCleanups.length) flightCleanups.pop()(); },
    flightRect:el => {
      if (!el) return rect(0, 0, 0, 0);
      if (el.id === "view") return rects.get("view");
      if (el.classList.contains("qs-hero")) return rects.get("qsHero");
      if (el.classList.contains("qs-context-bar")) return rects.get("qsCtx");
      if (el.classList.contains("qs-composer")) return rects.get("qsComp");
      if (el.classList.contains("qs-foot-hint")) return rects.get("qsFoot");
      if (el.classList.contains("projbar-title")) return rects.get("barTitle");
      if (el.classList.contains("lp-ask")) return rect(220, 140, 560, 96);
      if (el.classList.contains("lp-dock")) return rect(220, 680, 560, 90);
      return rect(0, 0, 100, 40);
    },
    refreshAfterChange:() => { refreshCount += 1; },
    pollActivity:() => { pollActCount += 1; },
    zoomEnds:0,
    performance:{ now:() => 1000 },
    setTimeout:() => 0,
    clearTimeout:() => {},
    Promise, Math, Array, Set, Map, Object,
  });
  vm.runInContext(snippet, ctx);

  // Reduced motion returns null and leaves no ghost.
  reduced = true;
  assert.equal(ctx.flightFromQuickStart("smooth-line"), null);
  assert.equal(document.querySelector(".qs-fly-stage"), null);

  // Normal motion captures live pic1 ghosts before #view swaps.
  reduced = false;
  const run = ctx.flightFromQuickStart("smooth-line");
  assert.equal(typeof run, "function");
  const stage = document.querySelector(".qs-fly-stage");
  assert.ok(stage, "viewport-clipped ghost stage appended");
  const ghostTa = stage.querySelector("textarea");
  assert.equal(ghostTa?.value, "Make transition magical", "live textarea value copied into morphing composer ghost");
  assert.equal(stage.querySelector("[id]"), null, "no duplicate IDs inside ghost stage");
  assert.ok(document.querySelector(".qs-bar-ghost"), "standalone projbar title ghost captured");

  // Simulate render() swapping #projbar and #view to pic2 (#linePage).
  const bar = document.getElementById("projbar");
  bar.classList.remove("bare");
  bar.innerHTML = `<button class="project-name">PenEcho</button><nav class="subnav"></nav><div class="bar-right"></div>`;
  walkAnimate(bar);
  const view = document.getElementById("view");
  view.innerHTML = `<div class="lp has-panel" id="linePage">
    <aside class="lp-side" id="lpSide"></aside>
    <header class="lp-head" id="lpHead"></header>
    <main class="lp-main" id="lpScroll">
      <div class="lp-sheet" id="lpThread">
        <div class="lp-kl k-ask"></div>
        <section class="lp-ask" id="item-ask-1" data-step="ask-1"></section>
        <div class="lp-kl k-work"></div>
        <article class="lp-work" id="item-work-1" data-step="work-1"></article>
      </div>
      <div class="lp-dock"><form class="composer"></form></div>
    </main>
    <aside class="lp-panel" id="lpPanel"></aside>
  </div>`;
  walkAnimate(view);

  run();
  assert.equal(S.flying, true, "marks S.flying while transition runs");
  assert.equal(document.getElementById("linePage").classList.contains("qs-entering"), true);
  assert.ok(animations.some(a => a.el.id === "item-ask-1"), "Ask card animates from pic1 composer");
  assert.ok(animations.some(a => a.el.id === "item-work-1"), "Work 1 card blooms out");
  assert.ok(animations.some(a => a.el.id === "lpPanel"), "Right Work panel glides in");
  assert.ok(animations.some(a => a.el.id === "lpSide"), "Left line rail glides in");
  assert.ok(animations.some(a => a.el.id === "lpHead"), "Line header glides down");
  assert.ok(animations.some(a => a.el.classList.contains("lp-dock")), "Bottom composer dock glides down");
  assert.ok(animations.some(a => a.el.classList.contains("subnav")), "Top project nav crossfades in");

  // Simulate a poll arriving mid-flight, then finish animations.
  S.flyMissed = true;
  S.flightEnd();
  assert.equal(S.flying, false, "S.flying cleared on finish");
  assert.equal(S.flyMissed, false, "S.flyMissed flushed on finish");
  assert.equal(document.querySelector(".qs-fly-stage"), null, "ghost stage removed on finish");
  assert.equal(document.querySelector(".qs-bar-ghost"), null, "bar ghost removed on finish");
  assert.equal(document.getElementById("linePage").classList.contains("qs-entering"), false);
  assert.equal(refreshCount, 1, "deferred refreshAfterChange flushed once");
  assert.equal(pollActCount, 1, "deferred pollActivity flushed once");
});

test("panelInto pre-paints active Work live view before loadActivity returns, and loadActivity deduplicates concurrent requests", async () => {
  const { document, window } = parseHTML(`<!doctype html><html><body>
    <div class="lp" id="linePage"><aside class="lp-panel" id="lpPanel"></aside></div>
  </body></html>`);
  const lineSrc = readLineFile("line.js");
  // Check source-level invariants for Frame-1 pre-paint, deduplication, and S.flying guards.
  assert.match(lineSrc, /const activityInFlight = new Map\(\);/, "loadActivity deduplicates in-flight requests");
  assert.match(lineSrc, /!a\.loaded && Boolean\(l\?\.running\)/, "stepLive treats running active Work as live on Frame 1 before activity loads");
  assert.match(lineSrc, /if \(a\.loaded \|\| stepLive\(a, s, l\)\) paintRows\(p, l, s\);/, "panelInto synchronously paints live panel on Frame 1");
  assert.match(lineSrc, /if \(S\.flying\) \{ S\.flyMissed = true; return; \}/, "pollActivity defers redraws while flying");

  const pagesSrc = readLineFile("pages.js");
  assert.match(pagesSrc, /if \(!known && !qsLaunching\) railGoing\(id\);/, "switchProject skips railGoing spinner blink on Quick Start launch");
  assert.match(pagesSrc, /loadActivity\(\{ id \}, \{ slug:targetRoute\.line \}\)/, "switchProject preloads activity in parallel with loadState on Quick Start launch");
  assert.ok(window && document);
});

function createOptimisticQuickStartEnv({ projLoaded = true, orchOn = true } = {}) {
  const { document, window } = parseHTML(`<!doctype html><html><body><main id="view"></main></body></html>`);
  const proj = { id:"p1", name:"PenEcho", color:"#2563eb", code:"/tmp/penecho", docsPath:"/tmp/docs", lastOpenedAt:100 };
  const S = {
    projects:[proj],
    data:projLoaded ? { p1:{ ...proj, git:false, lines:[], landed:[], backlog:[], branches:{}, files:[], pictures:[] } } : {},
    cur:"p1",
    route:{ view:"home" },
    comp:{},
    quickStart:true,
    shelfPage:false,
    flying:false,
  };
  const events = [];
  const toasts = [];
  const pendingApis = [];
  let sawDuringSwitch = null;
  let pollActCount = 0;
  let endFlightCount = 0;
  let reopenArgs = null;

  const deferApi = (route, opts = {}) => new Promise((resolve, reject) => {
    events.push(`api-start ${opts.method || "GET"} ${route}`);
    pendingApis.push({ route, opts, resolve, reject });
  });

  const ctx = vm.createContext({
    window, document, S, ACT:{}, HOSTED:false, EMBED:null, MOD_ENTER:"⌘↵",
    COMMANDS:[], TOPIC_TEMPLATES:[],
    KIND:{ ask:{ label:"Ask" }, note:{ label:"Note" }, work:{ label:"Work" } },
    STATE_TEXT:{ ready:"Finished", todo:"Todo", review:"To review", reviewed:"Reviewed" },
    navigator:{ platform:"MacIntel", userAgent:"Mac" },
    $:(s, r = document) => r.querySelector(s),
    $$:(s, r = document) => [...r.querySelectorAll(s)],
    esc:v => String(v ?? ""),
    ic:() => "",
    glyph:() => "",
    brandMark:() => "",
    clamp:(v, a, b) => Math.min(b, Math.max(a, v)),
    uid:p => `${p}-1`,
    getComputedStyle:() => ({ lineHeight:"22px", paddingTop:"8px", paddingBottom:"8px" }),
    project:id => S.data[id || S.cur] || null,
    summaryOf:id => S.projects.find(p => p.id === id) || null,
    allLines:p => [...(p?.lines || []), ...(p?.landed || []), ...(p?.backlog || [])],
    lineById:(p, id) => [...(p?.lines || []), ...(p?.landed || []), ...(p?.backlog || [])].find(l => l.id === id || l.slug === id) || null,
    stationById:(l, id) => (l?.stations || []).find(s => s.id === id) || null,
    withFinishedStop:l => {
      if (!l.stations.some(s => s.finished) && l.stations.some(s => s.kind === "ask" || s.kind === "work")) {
        l.stations.push({ id:"finished", index:l.stations.length, kind:"deliver", label:"Finished", state:"todo", finished:true });
      }
    },
    settleEnd:() => {},
    can:() => true,
    pathFor:id => `/projects/${id}`,
    assetUrl:(p, rel) => `/api/file/${p.id}/${rel}`,
    listsFiles:() => false,
    fileEntry:() => null,
    targetBody:() => ({}),
    uploadFiles:async () => [],
    orchPresets:() => [{ id:"pre-1", name:"Antigravity", agent:"antigravity", available:true }],
    orchChosen:() => ({ id:"pre-1", name:"Antigravity", agent:"antigravity", available:true }),
    orchAgentLabel:p => p.name,
    orchAgentInnerHTML:(p, label) => `<span>${label}</span>`,
    orchGearHTML:() => "",
    orchSettings:() => ({}),
    ORCH_KIND:{ code:"Code" },
    api:deferApi,
    loadProjects:async () => { events.push("loadProjects"); },
    loadState:async id => {
      events.push(`loadState ${id}`);
      if (S.data[id]?.provisional) S.data[id] = { ...proj, git:false, lines:[], landed:[], backlog:[], branches:{}, files:[], pictures:[] };
      if (typeof ctx.keepSaving === "function" && S.data[id]) ctx.keepSaving(S.data[id]);
    },
    switchProject:async (id, opts) => {
      events.push(`switchProject ${id} ${opts?.route?.line} fresh=${Boolean(opts?.fresh)}`);
      const ta = document.querySelector("#qsRoot .qs-input");
      const sendSlot = document.querySelector("#qsSendSlot");
      sawDuringSwitch = {
        id,
        opts,
        quickStart:S.quickStart,
        qsLaunch:S.qsLaunch ? { ...S.qsLaunch } : null,
        textareaValue:ta?.value,
        sendText:sendSlot?.textContent || "",
        isLaunching:document.getElementById("qsRoot")?.classList.contains("is-launching"),
        sending:S.comp["quick-start"].sending,
      };
      S.cur = id;
      S.route = opts.route;
      S.quickStart = false;
    },
    routeToHash:r => `${S.cur}/line/${r.line}`,
    syncHash:() => { events.push(`syncHash ${S.route.line}`); },
    embedShown:() => {},
    refreshAfterChange:() => { events.push("refreshAfterChange"); },
    readOpenedLine:() => {},
    pollActivity:() => { pollActCount += 1; events.push("pollActivity"); },
    endFlight:() => { endFlightCount += 1; },
    renderRail:() => {},
    closeMenu:() => {},
    closeSwitcher:() => {},
    refreshChrome:() => {},
    unmountLine:() => {},
    go:route => { events.push(`go ${route.view}`); },
    SHEET:null,
    toast:(msg, action) => { toasts.push({ msg, action }); },
    location:{ hash:"#start/p1" },
    history:{ replaceState:() => {} },
    localStorage:{ getItem:k => (k === "penecho-quick-start-orch-v1" ? (orchOn ? "1" : "0") : null), setItem:() => {} },
    sessionStorage:{ getItem:() => null, setItem:() => {}, removeItem:() => {} },
    URL,
    setTimeout:() => 0,
    clearTimeout,
    Date, JSON, Math, Object, Array, Set, Map, WeakMap, Promise, Boolean, String, Number,
    encodeURIComponent, decodeURIComponent,
  });

  vm.runInContext(readLineFile("composer.js"), ctx);
  vm.runInContext(readLineFile("quick-line.js"), ctx);
  const origOpenQuickStart = ctx.openQuickStart;
  ctx.openQuickStart = opts => {
    reopenArgs = opts;
    events.push(`openQuickStart ${opts?.projectId || ""}`);
    return origOpenQuickStart(opts);
  };

  return {
    ctx, document, window, S, events, toasts, pendingApis,
    getSawDuringSwitch:() => sawDuringSwitch,
    getPollActCount:() => pollActCount,
    getEndFlightCount:() => endFlightCount,
    getReopenArgs:() => reopenArgs,
  };
}

test("Quick Start Orchestrator Enter transitions immediately into optimistic Line with Ask + Work 1 before API responds, never shows Starting…", async () => {
  const env = createOptimisticQuickStartEnv({ projLoaded:true, orchOn:true });
  const view = env.document.getElementById("view");
  env.ctx.renderQuickStart(view);
  const form = view.querySelector(".qs-composer");
  const ta = view.querySelector(".qs-input");
  ta.value = "Build instant animation";
  env.S.comp["quick-start"].text = ta.value;

  const submitPromise = env.ctx.quickStartSubmit(form);
  // Flush microtasks only — API promise is STILL pending!
  await new Promise(resolve => setImmediate(resolve));

  const saw = env.getSawDuringSwitch();
  assert.ok(saw, "switchProject ran immediately without waiting for POST /orchestrator");
  assert.equal(saw.id, "p1");
  assert.equal(saw.opts.fresh, false, "opens immediately from optimistic state without blocking on fresh loadState");
  assert.match(saw.opts.route.line, /^saving-/, "navigates immediately to optimistic saving line");
  assert.equal(saw.textareaValue, "Build instant animation", "pic1 visible textarea stays intact for flightFromQuickStart");
  assert.doesNotMatch(saw.sendText, /Starting…|Sending…|Adding…/, "never flashes Starting… button on pic1");
  assert.equal(saw.isLaunching, false, "never enters slow launching wait state");
  assert.equal(saw.sending, undefined, "does not lock composer with sending=true");
  assert.equal(env.S.comp["quick-start"].text, "", "composer draft model cleared immediately");

  // Optimistic Line already contains Ask + active Work 1 + Orchestrator badge + Finished.
  const optLine = env.S.data.p1.lines[0];
  assert.ok(optLine, "optimistic line inserted into project state");
  assert.equal(optLine.id, saw.opts.route.line);
  assert.equal(optLine.running, true);
  assert.equal(optLine.status, "working");
  assert.ok(optLine.orchestratorRef, "orchestrator badge present on Frame 1");
  assert.equal(optLine.stations[0].kind, "ask");
  assert.equal(optLine.stations[0].text, "Build instant animation");
  assert.equal(optLine.stations[0].unsent, false);
  assert.equal(optLine.stations[1].kind, "work");
  assert.equal(optLine.stations[1].id, "work-1");
  assert.equal(optLine.stations[1].state, "active");
  assert.equal(optLine.stations[1].agent, "antigravity");
  assert.equal(optLine.stations[1].now, "Starting…");

  // A mid-save poll arriving before POST /orchestrator finishes preserves both Ask and Work 1.
  const pollState = { ...env.S.data.p1, lines:[] };
  env.ctx.keepSaving(pollState);
  assert.equal(pollState.lines.length, 1);
  assert.equal(pollState.lines[0].stations.some(s => s.kind === "ask"), true);
  assert.equal(pollState.lines[0].stations.some(s => s.id === "work-1"), true);

  // Pure-UI actions on the optimistic Line work immediately; server actions wait for settlement.
  const makeBtn = act => ({ dataset:{ act, line:optLine.id }, closest:sel => (sel === "#linePage" ? {} : null) });
  assert.equal(env.ctx.whenSaved(makeBtn("panel-close"), () => {}), false, "UI panel toggle does not block while saving");
  assert.equal(env.ctx.whenSaved(makeBtn("line-fold"), () => {}), false, "UI rail fold does not block while saving");
  assert.equal(env.ctx.whenSaved(makeBtn("line-do"), () => {}), true, "server action waits until slug settles");

  // Now resolve the background POST /orchestrator.
  assert.equal(env.pendingApis.length, 1);
  assert.equal(env.pendingApis[0].route, "/projects/p1/orchestrator");
  env.pendingApis[0].resolve({ line:"build-instant-animation", status:"working", auto:{ agent:"Antigravity", kind:"code" } });
  await submitPromise;

  assert.equal(env.S.route.line, "build-instant-animation", "route settles seamlessly to server slug");
  assert.equal(vm.runInContext(`savedId(${JSON.stringify(saw.opts.route.line)})`, env.ctx), "build-instant-animation");
  assert.ok(env.getPollActCount() >= 1, "starts polling live activity immediately on settlement");
  assert.ok(env.toasts.some(t => /Orchestrator started.*Antigravity/.test(t.msg)));
});

test("Quick Start background failure rolls back optimistic Line, restores prompt into Quick Start, and returns to Quick Start", async () => {
  const env = createOptimisticQuickStartEnv({ projLoaded:false, orchOn:true });
  // Simulate loadState failing as well so provisional state stays provisional until rollback.
  env.ctx.loadState = async () => { throw new Error("network down"); };
  const view = env.document.getElementById("view");
  env.ctx.renderQuickStart(view);
  const form = view.querySelector(".qs-composer");
  const ta = view.querySelector(".qs-input");
  ta.value = "Will fail on server";
  env.S.comp["quick-start"].text = ta.value;

  const submitPromise = env.ctx.quickStartSubmit(form);
  await new Promise(resolve => setImmediate(resolve));

  // Even when project state was not loaded yet, transition happens immediately via provisional state!
  const saw = env.getSawDuringSwitch();
  assert.ok(saw, "unloaded project still transitions immediately via provisional state");
  assert.match(saw.opts.route.line, /^saving-/);
  assert.equal(env.pendingApis.length, 1);

  // Reject background POST /orchestrator.
  env.pendingApis[0].reject(new Error("Agent offline"));
  await submitPromise;

  assert.equal(env.S.comp["quick-start"].text, "Will fail on server", "prompt restored back into Quick Start box");
  assert.equal(env.S.data.p1, undefined, "provisional project state cleaned up on rollback");
  assert.equal(env.getEndFlightCount(), 1, "cancels any in-progress flight before returning");
  assert.deepEqual({ ...env.getReopenArgs() }, { projectId:"p1", noProject:false });
  assert.ok(env.toasts.some(t => t.msg === "Agent offline"));
});

test("Quick Start non-Orchestrator draft and Orchestrator Add for later also transition immediately without Sending… / Adding…", async () => {
  // 1. Draft mode (Orchestrator OFF)
  {
    const env = createOptimisticQuickStartEnv({ projLoaded:true, orchOn:false });
    const view = env.document.getElementById("view");
    env.ctx.renderQuickStart(view);
    const form = view.querySelector(".qs-composer");
    const ta = view.querySelector(".qs-input");
    ta.value = "Quick draft note";
    env.S.comp["quick-start"].text = ta.value;

    const p = env.ctx.quickStartSubmit(form);
    await new Promise(resolve => setImmediate(resolve));

    const saw = env.getSawDuringSwitch();
    assert.ok(saw, "draft transitions immediately before POST /unsent resolves");
    assert.doesNotMatch(saw.sendText, /Sending…/);
    assert.equal(env.S.data.p1.lines[0].stations[0].unsent, true);

    env.pendingApis[0].resolve({ slug:"quick-draft-note", step:"ask-1" });
    await p;
    assert.equal(env.S.route.line, "quick-draft-note");
  }

  // 2. Orchestrator Add for later (alt / Cmd+Enter)
  {
    const env = createOptimisticQuickStartEnv({ projLoaded:true, orchOn:true });
    const view = env.document.getElementById("view");
    env.ctx.renderQuickStart(view);
    const form = view.querySelector(".qs-composer");
    const ta = view.querySelector(".qs-input");
    ta.value = "Defer this task";
    env.S.comp["quick-start"].text = ta.value;

    const p = env.ctx.quickStartSubmit(form, { alt:true });
    await new Promise(resolve => setImmediate(resolve));

    const saw = env.getSawDuringSwitch();
    assert.ok(saw, "Add for later transitions immediately before POST /orchestrator/save resolves");
    assert.equal(saw.qsLaunch?.deferred, true);
    assert.doesNotMatch(saw.sendText, /Adding…|Starting…/);
    assert.equal(env.S.data.p1.lines[0].running, false);
    assert.equal(env.S.data.p1.lines[0].stations[0].unsent, true);

    assert.equal(env.pendingApis[0].route, "/projects/p1/orchestrator/save");
    env.pendingApis[0].resolve({ line:"defer-this-task", status:"waiting" });
    await p;
    assert.equal(env.S.route.line, "defer-this-task");
    assert.ok(env.toasts.some(t => t.msg === "Task added for later"));
  }
});
