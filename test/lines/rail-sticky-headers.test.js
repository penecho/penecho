"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const LINE_STATUS = require("../../packages/shared/line-status.js");
const readLineFile = name => require("../helpers/source.js").page(name);

function makeRailHarness({ reducedMotion = false, zh = false } = {}) {
  const { window, document } = parseHTML(
    '<!doctype html><html><body><aside id="rail"><div id="railMine"></div><nav class="rail-list" id="railList"></nav><div id="railAccount"></div></aside><div id="view"></div><div id="switcher" hidden></div><div id="toast" hidden></div></body></html>'
  );
  const storage = new Map();
  if (zh) storage.set("penecho-language", "zh");
  const scrollCalls = [];

  const listEl = document.querySelector("#railList");
  listEl.scrollTop = 0;
  listEl.scrollTo = opts => { scrollCalls.push(opts); };

  const context = vm.createContext({
    console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, WeakMap, Promise, RegExp, Error,
    encodeURIComponent, decodeURIComponent, setTimeout, clearTimeout,
    requestAnimationFrame: fn => fn(),
    performance: { now: () => 0 },
    window,
    document,
    location: { hash: "#p1" },
    history: { state: null, replaceState() {} },
    navigator: { platform: "MacIntel", userAgent: "Mac" },
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener: () => {},
    matchMedia: q => ({
      matches: q.includes("prefers-reduced-motion") ? reducedMotion : false,
    }),
    innerWidth: 1280,
    innerHeight: 860,
    CSS: { escape: s => String(s) },
    LINE_STATUS,
    ACT: {},
    SEND: {},
    HOSTED: null,
    EMBED: null,
    AGENTS: {},
    navigationTransition: 0,
    zoomEnds: 0,
    isWork: LINE_STATUS.isWork,
    isEnd: LINE_STATUS.isEnd,
    isYours: LINE_STATUS.isYours,
    canReview: LINE_STATUS.canReview,
    needsLook: () => false,
    railSettingsHTML: () => '<button class="rail-gear"></button>',
    projectsToggleHTML: () => "",
    saveOpenEdit: async () => true,
    captureProjectPosition() {},
    rememberProjectRoute() {},
    lastProjectRoute: () => ({ view: "home" }),
    projectPosition: () => null,
    projectLineFilter: () => null,
    restoreProjectPosition() {},
    holdFor: async () => null,
    boxUrls() {},
    toast() {},
    poll() {},
    render() {},
    go() {},
    composerHTML: () => "<form></form>",
    docById: () => null,
    fileEntry: () => null,
    docKey: (pid, p) => `${pid}:${p}`,
    loadDoc: async () => {},
    agentInfo: id => ({ id, name: id }),
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    linesIsZh: () => zh,
    linesTranslateTree: root => context.linesTranslateTree?.(root),
  });
  context.globalThis = context;
  vm.runInContext(readLineFile("core.js"), context, { filename: "core.js" });
  vm.runInContext(readLineFile("i18n.js"), context, { filename: "i18n.js" });
  vm.runInContext(readLineFile("state.js"), context, { filename: "state.js" });
  vm.runInContext(readLineFile("project-order.js"), context, { filename: "project-order.js" });
  vm.runInContext(readLineFile("pages.js"), context, { filename: "pages.js" });
  vm.runInContext(readLineFile("quick-line.js"), context, { filename: "quick-line.js" });

  return {
    context,
    window,
    document,
    listEl,
    scrollCalls,
    eval: code => vm.runInContext(code, context),
  };
}

function seedProjects(h, { pinnedCount = 2, quickOpen = true, quickCount = 2 } = {}) {
  const pinnedLines = [];
  for (let i = 1; i <= pinnedCount; i++) {
    pinnedLines.push({ id: `pin-${i}`, title: `Pinned task ${i}`, status: "working", running: true, pinned: true, createdAt: 2000 - i });
  }
  const quickLines = [];
  for (let i = 1; i <= quickCount; i++) {
    quickLines.push({ id: `ql-${i}`, title: `Quick task ${i}`, status: "working", running: true, createdAt: 1500 - i });
  }
  h.eval(`
    railChoice = ${JSON.stringify({ "quick-lines": quickOpen, p1: true, p2: true })};
    S.projects = [
      { id: "p1", name: "PenEcho", color: "#2563eb", lastOpenedAt: 1000, lines: ${JSON.stringify([...pinnedLines, { id: "t1", title: "Normal task", status: "working", running: true, createdAt: 100 }])} },
      { id: "p2", name: "Canvas Engine", color: "#16a34a", lastOpenedAt: 900, lines: [{ id: "t2", title: "Ink curve", status: "wait", asking: true, createdAt: 90 }] },
      { id: "quick-lines", name: "Quick Tasks", quickLines: true, color: "#64748b", lines: ${JSON.stringify(quickLines)} }
    ];
    S.cur = "p1";
    S.route = { view: "home" };
  `);
}

function setRect(el, { top, bottom, left = 0, width = 311, height }) {
  const h = height ?? Math.max(0, bottom - top);
  const b = bottom ?? (top + h);
  el.getBoundingClientRect = () => ({ top, bottom: b, left, right: left + width, width, height: h });
  Object.defineProperty(el, "offsetHeight", { configurable: true, value: h });
}

function applyMockGeometry(h, listHeight, specs) {
  const { listEl } = h;
  setRect(listEl, { top: 100, bottom: 100 + listHeight, height: listHeight });
  for (const [sec, spec] of Object.entries(specs)) {
    const wrap = listEl.querySelector(`.rail-sec-wrap[data-sec="${sec}"]`);
    assert.ok(wrap, `expected section wrapper for ${sec}`);
    const sentinel = wrap.querySelector(".rail-sec-sentinel");
    const sticky = wrap.querySelector(".rail-sec-sticky");
    const stickyH = spec.stickyH ?? 31;
    setRect(wrap, { top: 100 + spec.wrapTop, bottom: 100 + spec.wrapBottom });
    setRect(sentinel, { top: 100 + spec.sentinelTop, height: 0 });
    setRect(sticky, { top: 100 + spec.stickyTop, height: stickyH });
  }
}

test("core.js defines linear icons for sticky sidebar headers (pin, spark, projectsStack, upArrow)", () => {
  const core = readLineFile("core.js");
  const ctx = vm.createContext({ window: {}, document: {}, matchMedia: () => ({ matches: false }) });
  const icons = vm.runInContext(`${core}\nICONS;`, ctx);
  for (const name of ["pin", "spark", "projectsStack", "upArrow"]) {
    assert.ok(typeof icons[name] === "string" && icons[name].includes("<path"), `ICONS.${name} must exist`);
  }
});

test("renderRail wraps Pinned, Quick Tasks, and Projects in sticky section containers in order", () => {
  const h = makeRailHarness();
  seedProjects(h, { pinnedCount: 2, quickOpen: true, quickCount: 2 });
  h.eval("renderRail()");

  const wraps = [...h.listEl.querySelectorAll(".rail-sec-wrap")];
  assert.deepEqual(wraps.map(w => w.dataset.sec), ["pinned", "quick", "projects"]);

  // Pinned section
  const pinnedSticky = wraps[0].querySelector('.rail-sec-sticky[data-sec-hd="pinned"]');
  assert.ok(pinnedSticky, "Pinned has sticky header");
  assert.ok(wraps[0].querySelector(".rail-sec-sentinel"), "Pinned has sentinel");
  assert.ok(pinnedSticky.querySelector('.rail-sec-ic svg[data-ic="pin"]') || pinnedSticky.querySelector(".rail-sec-ic svg"), "Pinned has pin icon");
  assert.ok(pinnedSticky.querySelector('[data-act="rail-scroll-sec"][data-sec="pinned"]'), "Pinned header triggers rail-scroll-sec");
  assert.equal(pinnedSticky.querySelector(".rail-sec-meta .meta-num")?.textContent.trim(), "2", "Pinned sticky meta shows pinned count");
  assert.equal(wraps[0].querySelectorAll(".rail-pins .rail-line").length, 2, "Pinned rows sit inside Pinned wrapper");

  // Quick Tasks section
  const quickSticky = wraps[1].querySelector('.rail-sec-sticky[data-sec-hd="quick"]');
  assert.ok(quickSticky, "Quick Tasks has sticky header");
  assert.ok(quickSticky.classList.contains("rail-item") && quickSticky.classList.contains("has-fold"), "Quick Tasks header keeps rail-item.has-fold semantics");
  assert.ok(quickSticky.querySelector('.rail-sec-ic svg'), "Quick Tasks has spark icon");
  assert.ok(quickSticky.querySelector('button[data-act="switch-project"][data-p="quick-lines"]'), "Quick Tasks retains switch-project click action");
  assert.ok(quickSticky.querySelector('button[data-act="rail-fold"][data-p="quick-lines"]'), "Quick Tasks retains fold chevron");
  assert.ok(quickSticky.querySelector('button[data-act="quick-new-line"]'), "Quick Tasks retains + action");
  assert.equal(wraps[1].querySelectorAll(".rail-lines .rail-line").length, 2, "Quick Tasks rows sit inside Quick Tasks wrapper");

  // Projects section
  const projSticky = wraps[2].querySelector('.rail-sec-sticky[data-sec-hd="projects"]');
  assert.ok(projSticky, "Projects has sticky header");
  assert.ok(projSticky.classList.contains("rail-sec-projects"), "Projects header keeps .rail-sec-projects for compatibility");
  assert.ok(projSticky.querySelector(".rail-sec-ic svg"), "Projects has stacked-folder icon");
  assert.ok(projSticky.querySelector('[data-act="rail-scroll-sec"][data-sec="projects"]'), "Projects header triggers rail-scroll-sec");
  assert.ok(projSticky.querySelector('button.rail-new[data-act="new-project"]'), "Projects retains + new-project button");
  assert.equal(wraps[2].querySelectorAll(".rail-projects-body .rail-project").length, 2, "Projects rows sit inside .rail-projects-body");
});

test("syncRailStickyHeaders transitions progressively top -> Pinned -> Quick Tasks -> Projects and back, never sticking folded/empty sections", () => {
  const h = makeRailHarness();
  seedProjects(h, { pinnedCount: 3, quickOpen: true, quickCount: 2 });
  h.eval("renderRail()");

  const stuckStates = () => ({
    pinned: h.listEl.querySelector('[data-sec-hd="pinned"]').dataset.stuck,
    pinnedUnder: h.listEl.querySelector('[data-sec-hd="pinned"]').dataset.underflow,
    quick: h.listEl.querySelector('[data-sec-hd="quick"]').dataset.stuck,
    quickUnder: h.listEl.querySelector('[data-sec-hd="quick"]').dataset.underflow,
    projects: h.listEl.querySelector('[data-sec-hd="projects"]').dataset.stuck,
    projectsUnder: h.listEl.querySelector('[data-sec-hd="projects"]').dataset.underflow,
  });

  // 1. Top rest state (first-child padding-top = 14)
  applyMockGeometry(h, 400, {
    pinned: { wrapTop: 0, sentinelTop: 14, stickyTop: 14, wrapBottom: 150 },
    quick: { wrapTop: 166, sentinelTop: 166, stickyTop: 166, wrapBottom: 260 },
    projects: { wrapTop: 276, sentinelTop: 276, stickyTop: 276, wrapBottom: 620 },
  });
  h.eval("syncRailStickyHeaders()");
  assert.deepEqual(stuckStates(), { pinned: "false", pinnedUnder: "false", quick: "false", quickUnder: "false", projects: "false", projectsUnder: "false" });

  // 2. Inside Pinned range
  applyMockGeometry(h, 400, {
    pinned: { wrapTop: -40, sentinelTop: -26, stickyTop: 0, wrapBottom: 110 },
    quick: { wrapTop: 126, sentinelTop: 126, stickyTop: 126, wrapBottom: 220 },
    projects: { wrapTop: 236, sentinelTop: 236, stickyTop: 236, wrapBottom: 580 },
  });
  h.eval("syncRailStickyHeaders()");
  assert.deepEqual(stuckStates(), { pinned: "true", pinnedUnder: "true", quick: "false", quickUnder: "false", projects: "false", projectsUnder: "false" });

  // 3. Pinned fully scrolled out, Quick Tasks stuck
  applyMockGeometry(h, 400, {
    pinned: { wrapTop: -190, sentinelTop: -176, stickyTop: -71, wrapBottom: -40 },
    quick: { wrapTop: -24, sentinelTop: -24, stickyTop: 0, wrapBottom: 70 },
    projects: { wrapTop: 86, sentinelTop: 86, stickyTop: 86, wrapBottom: 430 },
  });
  h.eval("syncRailStickyHeaders()");
  assert.deepEqual(stuckStates(), { pinned: "false", pinnedUnder: "false", quick: "true", quickUnder: "true", projects: "false", projectsUnder: "false" });

  // 4. Projects stuck: Pinned and Quick Tasks both fully hidden
  applyMockGeometry(h, 400, {
    pinned: { wrapTop: -310, sentinelTop: -296, stickyTop: -191, wrapBottom: -160 },
    quick: { wrapTop: -144, sentinelTop: -144, stickyTop: -81, wrapBottom: -50 },
    projects: { wrapTop: -34, sentinelTop: -34, stickyTop: 0, wrapBottom: 310 },
  });
  h.eval("syncRailStickyHeaders()");
  assert.deepEqual(stuckStates(), { pinned: "false", pinnedUnder: "false", quick: "false", quickUnder: "false", projects: "true", projectsUnder: "true" });

  // 5. Scrolling back UP restores Quick Tasks sticky state, then top rest state
  applyMockGeometry(h, 400, {
    pinned: { wrapTop: -190, sentinelTop: -176, stickyTop: -71, wrapBottom: -40 },
    quick: { wrapTop: -24, sentinelTop: -24, stickyTop: 0, wrapBottom: 70 },
    projects: { wrapTop: 86, sentinelTop: 86, stickyTop: 86, wrapBottom: 430 },
  });
  h.eval("syncRailStickyHeaders()");
  assert.equal(stuckStates().quick, "true", "scrolling back up restores Quick Tasks sticky header");
  assert.equal(stuckStates().projects, "false");

  // 6. Poll renderRail() while stuck must NOT reset data-stuck="true" back to "false"
  h.eval("S.projects[0].lines[1].title = 'Updated title'; renderRail();");
  assert.equal(h.listEl.querySelector('[data-sec-hd="quick"]').dataset.stuck, "true", "renderRail morph keeps stuck attribute during live updates");

  // 7. Folded Quick Tasks as :first-child (with 14px top padding) NEVER triggers data-stuck="true"
  seedProjects(h, { pinnedCount: 0, quickOpen: false, quickCount: 3 });
  h.eval("renderRail()");
  assert.equal(h.listEl.querySelector('[data-sec="pinned"]'), null, "no Pinned section when empty");
  applyMockGeometry(h, 400, {
    quick: { wrapTop: -20, sentinelTop: -6, stickyTop: -6, wrapBottom: 25 },
    projects: { wrapTop: 41, sentinelTop: 41, stickyTop: 41, wrapBottom: 380 },
  });
  h.eval("syncRailStickyHeaders()");
  assert.equal(h.listEl.querySelector('[data-sec-hd="quick"]').dataset.stuck, "false", "folded Quick Tasks with 14px first-child padding stays unstuck");
});

test("ACT['rail-scroll-sec'] scrolls smoothly to section top and respects reduced-motion", () => {
  const h = makeRailHarness({ reducedMotion: false });
  seedProjects(h, { pinnedCount: 2, quickOpen: true, quickCount: 2 });
  h.eval("renderRail()");
  h.listEl.scrollTop = 180;
  applyMockGeometry(h, 400, {
    pinned: { wrapTop: -180, sentinelTop: -166, stickyTop: 0, wrapBottom: 50 },
    quick: { wrapTop: 66, sentinelTop: 66, stickyTop: 66, wrapBottom: 160 },
    projects: { wrapTop: 176, sentinelTop: 176, stickyTop: 176, wrapBottom: 500 },
  });
  h.eval("ACT['rail-scroll-sec'](document.querySelector('[data-act=\"rail-scroll-sec\"][data-sec=\"pinned\"]'))");
  assert.deepEqual(JSON.parse(JSON.stringify(h.scrollCalls.at(-1))), { top: 0, behavior: "smooth" });

  const hReduced = makeRailHarness({ reducedMotion: true });
  seedProjects(hReduced, { pinnedCount: 2, quickOpen: true, quickCount: 2 });
  hReduced.eval("renderRail()");
  hReduced.listEl.scrollTop = 220;
  applyMockGeometry(hReduced, 400, {
    pinned: { wrapTop: -220, sentinelTop: -206, stickyTop: -100, wrapBottom: -80 },
    quick: { wrapTop: -64, sentinelTop: -64, stickyTop: -10, wrapBottom: 20 },
    projects: { wrapTop: 36, sentinelTop: 36, stickyTop: 36, wrapBottom: 420 },
  });
  hReduced.eval("ACT['rail-scroll-sec'](document.querySelector('[data-act=\"rail-scroll-sec\"][data-sec=\"projects\"]'))");
  assert.deepEqual(JSON.parse(JSON.stringify(hReduced.scrollCalls.at(-1))), { top: 256, behavior: "auto" });
});

test("project-order.js drag resolution supports sticky section wrappers for both Pinned lines and Projects", () => {
  const h = makeRailHarness();
  seedProjects(h, { pinnedCount: 2, quickOpen: true, quickCount: 2 });
  h.eval("renderRail()");

  const pinnedDrop = h.eval(`(() => {
    const firstPin = document.querySelector('.rail-pins .rail-line');
    const g = railOrderItem(firstPin);
    g.visible = new Set(orderMembers(g, true).map(f => f.key));
    const secHd = document.querySelector('[data-sec-hd="pinned"]');
    return resolveRailOrderDrop(g, secHd, null);
  })()`);
  assert.ok(pinnedDrop && pinnedDrop.over.id.includes("pin-1") && pinnedDrop.after === false, "dropping on Pinned sticky header targets first pinned row");

  const projDrop = h.eval(`(() => {
    const secondProj = document.querySelectorAll('.rail-projects-body .rail-project .rail-row')[1];
    const g = railOrderItem(secondProj);
    g.visible = new Set(orderMembers(g, true).map(f => f.key));
    const projHead = document.querySelector('.rail-sec-projects');
    return resolveRailOrderDrop(g, projHead, null);
  })()`);
  assert.ok(projDrop && projDrop.over.id === "p1" && projDrop.after === false, "dropping on Projects sticky header targets first project");
});

test("the left rail scrolls vertically without extending sticky headers past the list", () => {
  const list = readLineFile("lines.css").match(/\.rail-list\s*\{([^}]*)\}/)[1];
  assert.match(list, /overflow-x:\s*hidden/);
  assert.match(list, /overflow-y:\s*auto/);
  const header = readLineFile("rail.css").match(/\.rail-sec-sticky\s*\{([^}]*)\}/)[1];
  assert.doesNotMatch(header, /margin(?:-inline|-right)?:[^;]*-\d/);
  assert.match(header, /padding:\s*0\b/);
});

test("rail.css, line.css, and i18n.js define sticky styles, icon-rail overrides, and Chinese translations", () => {
  const railCss = readLineFile("rail.css");
  const lineCss = readLineFile("line.css");
  assert.match(railCss, /\.rail-sec-sticky\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;/s);
  assert.match(railCss, /\.rail-sec-sticky\[data-stuck="true"\]\s+\.rail-sec-track\s*\{[^}]*transform:\s*translateX\(29px\)/s);
  assert.match(lineCss, /@media\s*\(min-width:\s*601px\)\s+and\s+\(max-width:\s*1100px\)[\s\S]*\.rail-sec-wrap\[data-sec="pinned"\]/);

  const h = makeRailHarness({ zh: true });
  seedProjects(h, { pinnedCount: 2, quickOpen: true, quickCount: 1 });
  h.eval("renderRail()");
  assert.equal(h.listEl.querySelector('[data-sec-hd="pinned"] .rail-sec-label')?.textContent.trim(), "已置顶");
  assert.equal(h.listEl.querySelector('[data-sec-hd="quick"] .rail-name')?.textContent.trim(), "快速任务");
  assert.equal(h.listEl.querySelector('[data-sec-hd="projects"] .rail-sec-label')?.textContent.trim(), "项目");
});

test("rail loads the Canvas shell's current project before navigating to its unloaded page", async () => {
  const h = makeRailHarness();
  h.eval(readLineFile("canvases.js"));
  h.eval(`
    S.projects = [{ id:"mine", myCanvases:true }];
    S.cur = "mine";
    S.route = { view:"canvases" };
  `);
  h.window.PenEchoCanvasShell = { active: true };
  const calls = [];
  h.context.switchProject = (id, options) => calls.push(["load", id, options?.view]);
  h.context.go = route => calls.push(["go", route.view]);
  const actions = h.eval("ACT");
  const row = { dataset: { p: "mine" }, closest: () => null };
  await actions["open-my-canvases"]();
  actions["switch-project"](row);
  h.eval('S.data.mine = S.projects[0]');
  await actions["open-my-canvases"]();
  actions["switch-project"](row);
  assert.deepEqual(calls, [
    ["load", "mine", "canvases"], ["load", "mine", "home"],
    ["go", "canvases"], ["go", "home"],
  ]);
});

test("a late project refresh replaces the welcome panel before incremental file updates", () => {
  const h = makeRailHarness();
  h.eval('S.cur = "mine"; S.route = { view:"canvases" }; S.data.mine = { id:"mine", myCanvases:true }');
  const view = h.document.querySelector("#view");
  view.innerHTML = h.eval("welcomeHTML()");
  const calls = [];
  h.context.refreshChrome = h.context.refreshReaders = () => {};
  h.context.render = () => { calls.push("render"); view.innerHTML = '<div id="flBody"></div>'; };
  h.context.refreshFiles = () => calls.push("files");
  h.context.refreshAfterChange();
  h.context.refreshAfterChange();
  assert.deepEqual(calls, ["render", "files"]);
});
