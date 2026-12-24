require("../helpers/safety.js");
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const LINE_STATUS = require("../../packages/shared/line-status.js");
const readLineScript = name => require("../helpers/source.js").page(name);

function makeLine(id, title = `Task ${id}`, extra = {}) {
  return {
    id,
    slug: id,
    code: "",
    title,
    status: "working",
    landed: false,
    closed: false,
    archived: false,
    queued: false,
    running: true,
    pinned: false,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    lastActivityAt: 1700000000000,
    statusAt: 1700000000000,
    topicPath: `lines/${id}.md`,
    ask: { text: title, when: "2026-12-20 10:00", who: "you", via: "", files: [], later: [] },
    stations: [
      { id: "ask-1", index: 0, kind: "ask", label: "Ask", state: "done", agent: "you", text: title, when: "2026-12-20 10:00", files: [], pictures: [], refers: [] },
      { id: "work-1", index: 1, kind: "work", label: "Run 1", state: "active", agent: "codex", text: "", out: "", when: "2026-12-20 10:00", files: [], pictures: [], refers: [] },
    ],
    questions: [],
    decided: [],
    handoffs: [],
    result: { text: "", files: [] },
    pictures: [],
    labels: ["Work"],
    removed: [],
    ...extra,
  };
}

function makeStatePayload(pid, name, rev, lines, extra = {}) {
  return {
    format: 2,
    view: "light",
    rev,
    project: { id: pid, name, color: "#2563eb", docsPath: `/tmp/${pid}`, vault: { path: `/tmp/${pid}`, code: [] }, folders: [] },
    lines,
    landed: [],
    backlog: [],
    full: extra.full || [],
    parts: extra.parts || [],
    files: [],
    pictures: [],
    notes: [],
    artifacts: [],
    branches: {},
    knowledge: [],
    areas: [],
    areaDetails: {},
    ...extra,
  };
}

function makeUiHarness({ hosted = false, fetchImpl } = {}) {
  const { window, document } = parseHTML(
    '<!doctype html><html><body><div id="app"><aside id="rail"><div id="railMine"></div><div id="railList"></div><div id="railAccount"></div></aside><div id="projbar"></div><main id="view"></main></div><div id="switcher" hidden></div><div id="lightbox" hidden></div><div id="toast" hidden></div><div id="planTray" hidden></div></body></html>'
  );
  const requests = [];
  const storage = new Map();
  const renderedViews = [];
  const toasts = [];
  let renderRailCount = 0;
  let getState = () => ({ projects: [], comp: {} });
  let getLineById = () => null;

  window.PenEchoCanvasShell = { active: false, enabled: () => false, parseCanvasHash: () => null, close: async () => true, syncChrome() {} };
  window.top = window;

  const response = (data, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  });

  const fetch = async (url, init = {}) => {
    requests.push({ url, method: init.method || "GET", body: init.body });
    if (fetchImpl) return fetchImpl(url, init, response);
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const ctx = vm.createContext({
    console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, WeakMap, Promise, RegExp, Error,
    encodeURIComponent, decodeURIComponent, setTimeout, clearTimeout, AbortController, URLSearchParams, URL,
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: fn => setTimeout(fn, 0),
    window,
    document,
    location: { hash: "#p1", port: "3888", protocol: "http:", hostname: "localhost", pathname: "/projects.html", origin: "http://localhost:3888", assign() {}, reload() {} },
    history: { state: null, replaceState(state, _title, url) { this.state = state; if (typeof url === "string" && url.startsWith("#")) ctx.location.hash = url; } },
    navigator: { platform: "MacIntel", userAgent: "Mac" },
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener: () => {},
    removeEventListener: () => {},
    innerWidth: 1280,
    innerHeight: 800,
    performance: { now: () => Date.now(), getEntriesByType: () => [] },
    CSS: { escape: s => String(s) },
    LINE_STATUS,
    ACT: {},
    SEND: {},
    ICONS: {},
    HOSTED: hosted ? { key: "p1", base: "/api/v1/line-projects/p1", read: false, shared: false } : null,
    EMBED: null,
    AGENTS: {},
    SHEET: null,
    Pano: { sheet: null, mount() {}, update() {} },
    SW: { i: 0, list: [] },
    SET: {},
    SETTINGS_PAGES: new Set(["settings", "agents", "archived", "setup"]),
    BotsPage: { page: () => "", title: () => "Bots", mount() {}, refresh() {}, chrome() {}, rail: () => "" },
    $: (sel, root = document) => (root || document).querySelector(sel),
    $$: (sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc: s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c])),
    ic: () => "",
    inlineSay: s => String(s ?? ""),
    fetch,
    hostedFetch: (url, init) => fetch(`/hosted${url}`, init),
    isWork: LINE_STATUS.isWork,
    isEnd: LINE_STATUS.isEnd,
    isYours: LINE_STATUS.isYours,
    canReview: LINE_STATUS.canReview,
    homeShape: () => "work",
    showsMap: () => false,
    homeHTML: p => { renderedViews.push(`home:${p.id}`); return `<div id="homePage" data-p="${p.id}">Home ${p.name}</div>`; },
    lineHTML: (p, r) => {
      const l = getLineById(p, r.line);
      renderedViews.push(`line:${p.id}:${r.line}:${l ? "ok" : "missing"}`);
      return l ? `<div id="linePage" data-p="${p.id}" data-line="${l.id}"><h1>${l.title}</h1></div>` : `<div class="empty-line">Missing</div>`;
    },
    newLineHTML: () => "<div>New</div>",
    canvasesHTML: () => "",
    statsHTML: () => "",
    orchestratorHTML: () => "",
    memoryHTML: () => "",
    vaultHTML: () => "",
    findHTML: () => "",
    archiveHTML: () => "",
    deletedHTML: () => "",
    settingsHTML: () => "",
    docHTML: () => "",
    markupHTML: () => "",
    welcomeHTML: () => "<div id='welcomePanel'>Welcome</div>",
    mountWelcome() {},
    mountLine() {},
    unmountLine() {},
    mountMarkup() {},
    wireComposers() {},
    saveComposerCarets() {},
    renderTray() {},
    refreshDesk() {},
    refreshBelow() {},
    refreshEmptyAgents() {},
    refreshReaders() {},
    refreshFiles() {},
    refreshStats() {},
    refreshLine() {},
    fvRefresh() {},
    boxUrls() {},
    renderProjbar() {},
    renderExamplesOffer() {},
    renderSwitcher() {},
    closeMenu() {},
    closeSwitcher() {},
    closeLightbox() {},
    hideStopCard() {},
    endFlight() {},
    zoomIn() {},
    zoomOutClone() {},
    showRow() {},
    spyLine() {},
    settingsUp: () => false,
    renderSettingsModal() {},
    dropSettingsModal() {},
    embedRailOnly: () => false,
    embedKeeps: () => true,
    embedShown() {},
    embedTell() {},
    hostedAddress() {},
    hostedBoot() {},
    hostedRetry() {},
    toast: msg => toasts.push(msg),
    summaryOf: id => getState().projects.find(p => p.id === id) || null,
    comp: key => (getState().comp[key] ||= { text: "", files: [], refers: [], flags: {}, defaults: {} }),
    boxKey: name => name,
    rememberStationImagePreviews() {},
    isSentImagePreviewRetained: () => false,
    pollActivity() {},
    syncComposer() {},
    scrollToItem() {},
    railGoing() {},
    renderRail: () => { renderRailCount++; },
    refreshChrome: () => { renderRailCount++; },
  });
  ctx.globalThis = ctx;

  vm.runInContext(readLineScript("state.js"), ctx, { filename: "state.js" });
  getState = () => vm.runInContext("S", ctx);
  getLineById = (p, id) => vm.runInContext("lineById", ctx)(p, id);
  vm.runInContext(readLineScript("navigation.js"), ctx, { filename: "navigation.js" });

  // Load the optimistic saving + settleSaving slice from composer.js.
  const composerSrc = readLineScript("composer.js");
  const savingStart = composerSrc.indexOf("const SAVING = [], SAVED = new Map()");
  const savingEnd = composerSrc.indexOf("// A drawing that starts a line of its own:");
  assert.ok(savingStart > 0 && savingEnd > savingStart, "locate SAVING/settleSaving block in composer.js");
  vm.runInContext(composerSrc.slice(savingStart, savingEnd), ctx, { filename: "composer-saving.js" });
  ctx.refreshSentProjects = () => {};

  // Load switchProject and refreshAfterChange from pages.js.
  const pagesSrc = readLineScript("pages.js");
  const refreshStart = pagesSrc.indexOf("function refreshAfterChange()");
  const refreshEnd = pagesSrc.indexOf("// ---------- Memory and files ----------");
  assert.ok(refreshStart > 0 && refreshEnd > refreshStart, "locate refreshAfterChange in pages.js");
  vm.runInContext(pagesSrc.slice(refreshStart, refreshEnd), ctx, { filename: "pages-refresh.js" });

  const switchStart = pagesSrc.indexOf("async function switchProject(");
  const switchEnd = pagesSrc.indexOf("ACT['open-switcher'] =");
  assert.ok(switchStart > 0 && switchEnd > switchStart, "locate switchProject in pages.js");
  vm.runInContext(pagesSrc.slice(switchStart, switchEnd), ctx, { filename: "pages-switch.js" });

  // Load ACT['open-line'] and ACT['open-step'] from line.js.
  const lineSrc = readLineScript("line.js");
  const openLineStart = lineSrc.indexOf("ACT['open-line'] =");
  const openLineEnd = lineSrc.indexOf("const STARTS = new Set");
  assert.ok(openLineStart > 0 && openLineEnd > openLineStart, "locate ACT['open-line'] in line.js");
  vm.runInContext(lineSrc.slice(openLineStart, openLineEnd), ctx, { filename: "line-open.js" });

  // Load refreshLine header guard check by loading main.js (excluding boot() auto-run if any).
  const mainSrc = readLineScript("main.js");
  const bootCallIdx = mainSrc.lastIndexOf("boot();");
  vm.runInContext(bootCallIdx > 0 ? mainSrc.slice(0, bootCallIdx) : mainSrc, ctx, { filename: "main.js" });

  return {
    ctx,
    document,
    requests,
    renderedViews,
    toasts,
    get renderRailCount() { return renderRailCount; },
    eval: code => vm.runInContext(code, ctx),
  };
}

test("1. settleSaving syncs S.projects summary, S.routes, and rail, and clicking a stale saving-* sidebar button opens the settled task instead of Home", async () => {
  const h = makeUiHarness({
    fetchImpl: async (url, _init, response) => {
      if (url.includes("/state")) {
        return response(makeStatePayload("p1", "Alpha", "r2", [makeLine("real-task-1", "Build sync fix")]));
      }
      if (url.includes("/lines/real-task-1/open")) {
        return response({ line: makeLine("real-task-1", "Build sync fix"), rev: "r2", lineFiles: [] });
      }
      return response({ ok: true });
    },
  });

  h.eval(`
    S.projects = [
      { id:'p1', name:'Alpha', lines:[], backlog:[] },
      { id:'p2', name:'Beta', lines:[], backlog:[] },
    ];
    S.data.p1 = adoptState(JSON.parse(${JSON.stringify(JSON.stringify(makeStatePayload("p1", "Alpha", "r1", [])))}));
    S.data.p2 = adoptState(JSON.parse(${JSON.stringify(JSON.stringify(makeStatePayload("p2", "Beta", "r1", [])))}));
    S.cur = 'p1';
    S.route = { view:'home' };
    S.routes = { p1:{ view:'home' }, p2:{ view:'home' } };
  `);

  // Create optimistic task in p1, then adoptState copies saving-* into S.projects summary, then user switches to p2 before save settles.
  const oldId = h.eval(`
    const entry = showAtOnce(S.data.p1, {
      kind:'ask', text:'Build sync fix', took:{ text:'Build sync fix', files:[], refers:[] },
      here:null, sent:true, status:'working', open:true,
    });
    S.projects[0].lines = [{ id:entry.lineId, title:'Build sync fix', status:'working' }];
    S.routes.p1 = { view:'line', line:entry.lineId };
    S.cur = 'p2';
    S.route = { view:'home' };
    globalThis.__entry = entry;
    entry.lineId;
  `);
  assert.match(oldId, /^saving-/);

  const railBefore = h.renderRailCount;
  h.eval(`settleSaving(__entry, { slug:'real-task-1', step:'ask-1' }, 'home-p1')`);

  // Verify S.projects summary, S.routes, and rail updated immediately even though S.cur === 'p2'.
  assert.equal(h.eval("S.projects[0].lines[0].id"), "real-task-1", "S.projects summary updated from saving-* to real slug");
  assert.equal(h.eval("S.routes.p1.line"), "real-task-1", "saved project route updated to real slug");
  assert.ok(h.renderRailCount > railBefore, "renderRail ran even when user had switched away from the saving project");

  // Even if a sidebar button DOM node STILL holds the stale saving-* data-line (e.g. mid-flight click),
  // clicking it must resolve savedId and open real-task-1 instead of falling back to Home.
  const staleBtn = h.document.createElement("button");
  staleBtn.dataset.act = "open-line";
  staleBtn.dataset.p = "p1";
  staleBtn.dataset.line = oldId;
  h.ctx.ACT["open-line"](staleBtn);
  await new Promise(r => setTimeout(r, 30));

  assert.equal(h.eval("S.cur"), "p1");
  assert.equal(h.eval("S.route.view"), "line", "must open task detail, never Home");
  assert.equal(h.eval("S.route.line"), "real-task-1");
  assert.ok(h.document.querySelector('#linePage[data-line="real-task-1"]'), "task detail DOM rendered");
});

test("2. clicking a newly created task in another project whose S.data is stale-cached fetches fresh state and opens the task instead of falling back to Home", async () => {
  let resolveState;
  const stateGate = new Promise(r => { resolveState = r; });

  const h = makeUiHarness({
    fetchImpl: async (url, init, response) => {
      if (init.method === "PATCH") return response({ ok: true });
      if (url.includes("/projects/p2/state")) {
        await stateGate;
        return response(makeStatePayload("p2", "Beta", "r2", [
          makeLine("old-task", "Old Task"),
          makeLine("brand-new-task", "Brand New Task"),
        ], { full: ["brand-new-task"] }));
      }
      if (url.includes("/projects/p2/lines/brand-new-task/open")) {
        return response({ line: makeLine("brand-new-task", "Brand New Task"), rev: "r2", lineFiles: [] });
      }
      return response({ ok: true });
    },
  });

  // p2 was visited earlier (stale S.data.p2 only has old-task), while S.projects sidebar summary already has brand-new-task.
  h.eval(`
    S.projects = [
      { id:'p1', name:'Alpha', lines:[], backlog:[] },
      { id:'p2', name:'Beta', lines:[{ id:'brand-new-task', title:'Brand New Task' }, { id:'old-task', title:'Old Task' }], backlog:[] },
    ];
    S.data.p1 = adoptState(JSON.parse(${JSON.stringify(JSON.stringify(makeStatePayload("p1", "Alpha", "r1", [])))}));
    S.data.p2 = adoptState(JSON.parse(${JSON.stringify(JSON.stringify(makeStatePayload("p2", "Beta", "r1", [makeLine("old-task", "Old Task")])))}));
    // Re-seed sidebar summary as if /projects refreshed with the new task while user was on p1.
    S.projects[1].lines = [{ id:'brand-new-task', title:'Brand New Task' }, { id:'old-task', title:'Old Task' }];
    S.cur = 'p1';
    S.route = { view:'home' };
  `);

  const btn = h.document.createElement("button");
  btn.dataset.act = "open-line";
  btn.dataset.p = "p2";
  btn.dataset.line = "brand-new-task";
  h.ctx.ACT["open-line"](btn);
  await new Promise(r => setTimeout(r, 15));

  // While loading fresh state, it must stay on the task route with outline skeleton (NOT fall back to Home!).
  assert.equal(h.eval("S.cur"), "p2");
  assert.equal(h.eval("S.route.view"), "line", "route stays 'line' while fetching fresh state");
  assert.equal(h.eval("S.route.line"), "brand-new-task");
  assert.ok(h.document.querySelector(".sk-page.is-outline"), "shows loading outline instead of Home");
  assert.match(h.document.querySelector(".sk-title")?.textContent || "", /Brand New Task/, "outline shows sidebar task title");
  assert.ok(!h.renderedViews.includes("home:p2"), "Home must never be rendered during switch");

  resolveState();
  await new Promise(r => setTimeout(r, 30));

  assert.equal(h.eval("S.route.view"), "line");
  assert.equal(h.eval("S.route.line"), "brand-new-task");
  assert.ok(h.document.querySelector('#linePage[data-line="brand-new-task"]'), "renders task detail once fresh state arrives");
});

test("3. clicking a newly created task in the current project when S.data is stale resolves via /open on both fast (<160ms) and slow (>160ms HOLD_MS) paths without Home fallback", async () => {
  let slowDelay = 10;
  const h = makeUiHarness({
    fetchImpl: async (url, _init, response) => {
      if (url.includes("/lines/fast-new/open")) {
        return response({ line: makeLine("fast-new", "Fast New Task"), rev: "r2", lineFiles: [] });
      }
      if (url.includes("/lines/slow-new/open")) {
        await new Promise(r => setTimeout(r, slowDelay));
        return response({ line: makeLine("slow-new", "Slow New Task"), rev: "r3", lineFiles: [] });
      }
      return response({ ok: true });
    },
  });

  h.eval(`
    S.projects = [{ id:'p1', name:'Alpha', lines:[{ id:'fast-new', title:'Fast New Task' }, { id:'slow-new', title:'Slow New Task' }], backlog:[] }];
    S.data.p1 = adoptState(JSON.parse(${JSON.stringify(JSON.stringify(makeStatePayload("p1", "Alpha", "r1", [makeLine("existing", "Existing")])))}));
    S.projects[0].lines = [{ id:'fast-new', title:'Fast New Task' }, { id:'slow-new', title:'Slow New Task' }, { id:'existing', title:'Existing' }];
    S.cur = 'p1';
    S.quickStart = true;
    S.route = { view:'home' };
  `);

  // Fast path (< 160ms): opens directly from Quick Start into fast-new without touching Home.
  const fastBtn = h.document.createElement("button");
  fastBtn.dataset.act = "open-line";
  fastBtn.dataset.p = "p1";
  fastBtn.dataset.line = "fast-new";
  h.ctx.ACT["open-line"](fastBtn);
  await new Promise(r => setTimeout(r, 40));

  assert.equal(h.eval("S.route.view"), "line");
  assert.equal(h.eval("S.route.line"), "fast-new");
  assert.ok(h.document.querySelector('#linePage[data-line="fast-new"]'), "fast path opens task detail directly");
  assert.ok(!h.renderedViews.includes("home:p1"), "fast path never falls back to Home");

  // Slow path (> 160ms HOLD_MS): must show outline while /open is in flight, survive unrelated refreshAfterChange(), then open slow-new.
  slowDelay = 240;
  const slowBtn = h.document.createElement("button");
  slowBtn.dataset.act = "open-line";
  slowBtn.dataset.p = "p1";
  slowBtn.dataset.line = "slow-new";
  h.ctx.ACT["open-line"](slowBtn);

  // Wait past HOLD_MS (160ms) while /open (240ms) is still in flight.
  await new Promise(r => setTimeout(r, 190));
  assert.equal(h.eval("S.route.view"), "line", "route stays 'line' after HOLD_MS timeout");
  assert.equal(h.eval("S.route.line"), "slow-new");
  assert.ok(h.document.querySelector(".sk-page.is-outline"), "renders outline while /open is still in flight");
  assert.ok(!h.renderedViews.includes("home:p1"), "never falls back to Home after HOLD_MS");

  // Unrelated refreshAfterChange while resolving must not prematurely fall back to Home.
  h.eval("refreshAfterChange()");
  assert.equal(h.eval("S.route.view"), "line");
  assert.equal(h.eval("S.route.line"), "slow-new");

  // Wait for slow /open to finish.
  await new Promise(r => setTimeout(r, 100));
  assert.equal(h.eval("S.route.view"), "line");
  assert.equal(h.eval("S.route.line"), "slow-new");
  assert.ok(h.document.querySelector('#linePage[data-line="slow-new"]'), "slow path renders task detail once /open resolves");
  assert.ok(!h.renderedViews.includes("home:p1"), "slow path never fell back to Home");
});

test("4. older in-flight /state poll cannot erase a newly opened task inserted by openLineFast", async () => {
  let resolveOldState;
  const oldStateGate = new Promise(r => { resolveOldState = r; });

  const h = makeUiHarness({
    fetchImpl: async (url, _init, response) => {
      if (url.includes("/projects/p1/state")) {
        await oldStateGate;
        return response(makeStatePayload("p1", "Alpha", "r1", [makeLine("existing", "Existing")]));
      }
      if (url.includes("/lines/just-created/open")) {
        return response({ line: makeLine("just-created", "Just Created"), rev: "r2", lineFiles: [] });
      }
      return response({ ok: true });
    },
  });

  h.eval(`
    S.projects = [{ id:'p1', name:'Alpha', lines:[{ id:'just-created', title:'Just Created' }], backlog:[] }];
    S.data.p1 = adoptState(JSON.parse(${JSON.stringify(JSON.stringify(makeStatePayload("p1", "Alpha", "r1", [makeLine("existing", "Existing")])))}));
    S.cur = 'p1';
    S.route = { view:'home' };
  `);

  // Start an older /state poll BEFORE openLineFast runs.
  const oldPoll = h.eval("loadState('p1', { force:true })");
  await new Promise(r => setTimeout(r, 5));

  // User clicks newly created task -> openLineFast runs with higher request sequence and inserts just-created.
  const btn = h.document.createElement("button");
  btn.dataset.act = "open-line";
  btn.dataset.p = "p1";
  btn.dataset.line = "just-created";
  h.ctx.ACT["open-line"](btn);
  await new Promise(r => setTimeout(r, 30));
  assert.ok(h.document.querySelector('#linePage[data-line="just-created"]'));

  // Now the older /state poll finishes without just-created; upsertLineInLists must keep just-created intact.
  resolveOldState();
  await oldPoll;
  assert.ok(h.eval("Boolean(lineById(S.data.p1, 'just-created'))"), "newly opened line survives older /state poll");
  assert.equal(h.eval("S.route.view"), "line");
  assert.equal(h.eval("S.route.line"), "just-created");
});

test("5. clicking a genuinely deleted task falls back cleanly to Home after one authoritative check without looping", async () => {
  let openCalls = 0;
  const h = makeUiHarness({
    fetchImpl: async (url, _init, response) => {
      if (url.includes("/lines/gone-task/open")) {
        openCalls++;
        return response({ error: "Task not found.", code: "NOT_FOUND" }, 404);
      }
      return response({ ok: true });
    },
  });

  h.eval(`
    S.projects = [{ id:'p1', name:'Alpha', lines:[], backlog:[] }];
    S.data.p1 = adoptState(JSON.parse(${JSON.stringify(JSON.stringify(makeStatePayload("p1", "Alpha", "r1", [makeLine("existing", "Existing")])))}));
    S.cur = 'p1';
    S.route = { view:'home' };
  `);

  const btn = h.document.createElement("button");
  btn.dataset.act = "open-line";
  btn.dataset.p = "p1";
  btn.dataset.line = "gone-task";
  h.ctx.ACT["open-line"](btn);
  await new Promise(r => setTimeout(r, 40));

  assert.equal(openCalls, 1, "checks server exactly once for missing task");
  assert.equal(h.eval("S.route.view"), "home", "falls back to Home when server confirms 404 NOT_FOUND");
  assert.ok(h.document.querySelector('#homePage[data-p="p1"]'));
});

test("6. hostedSwitch (Cloud Lines UI) refreshes stale cached project when opening a newly created sidebar task", async () => {
  const h = makeUiHarness({
    hosted: true,
    fetchImpl: async (url, init, response) => {
      if (init.method === "PATCH") return response({ ok: true });
      if (url.includes("/projects/p2/state")) {
        return response(makeStatePayload("p2", "Cloud Beta", "r2", [
          makeLine("old-cloud", "Old Cloud"),
          makeLine("new-cloud-task", "New Cloud Task"),
        ], { view: undefined }));
      }
      return response({ ok: true });
    },
  });

  // Load hostedSwitch from hosted.js into the harness.
  const hostedSrc = readLineScript("hosted.js");
  const swStart = hostedSrc.indexOf("async function hostedSwitch(");
  const swEnd = hostedSrc.indexOf("// Back, Forward or a link to another project's page:");
  assert.ok(swStart > 0 && swEnd > swStart, "locate hostedSwitch in hosted.js");
  h.ctx.hostedRekey = id => { h.ctx.HOSTED.key = id; return Promise.resolve(); };
  h.ctx.loadAgents = () => Promise.resolve();
  vm.runInContext(hostedSrc.slice(swStart, swEnd), h.ctx, { filename: "hosted-switch.js" });

  h.eval(`
    const ownSwitch = switchProject;
    switchProject = (id, options = {}) => (id === HOSTED.key || HOSTED.shared ? ownSwitch(id, options) : hostedSwitch(ownSwitch, id, options));
    S.projects = [
      { id:'p1', name:'Cloud Alpha', lines:[], backlog:[] },
      { id:'p2', name:'Cloud Beta', lines:[{ id:'new-cloud-task', title:'New Cloud Task' }], backlog:[] },
    ];
    S.data.p1 = adoptState(JSON.parse(${JSON.stringify(JSON.stringify(makeStatePayload("p1", "Cloud Alpha", "r1", [], { view: undefined })))}));
    S.data.p2 = adoptState(JSON.parse(${JSON.stringify(JSON.stringify(makeStatePayload("p2", "Cloud Beta", "r1", [makeLine("old-cloud", "Old Cloud")], { view: undefined })))}));
    S.cur = 'p1';
    S.route = { view:'home' };
  `);

  const btn = h.document.createElement("button");
  btn.dataset.act = "open-line";
  btn.dataset.p = "p2";
  btn.dataset.line = "new-cloud-task";
  h.ctx.ACT["open-line"](btn);
  await new Promise(r => setTimeout(r, 40));

  assert.equal(h.eval("S.cur"), "p2");
  assert.equal(h.eval("S.route.view"), "line", "Cloud sidebar click opens new task instead of Home");
  assert.equal(h.eval("S.route.line"), "new-cloud-task");
  assert.ok(h.document.querySelector('#linePage[data-line="new-cloud-task"]'), "renders Cloud task detail");
  assert.ok(!h.renderedViews.includes("home:p2"), "never rendered Home on Cloud project switch");
});

test("7. clicking a saving-* sidebar item while its save is still in flight waits for settlement instead of falling back to Home", async () => {
  let resolveSave;
  const saveGate = new Promise(r => { resolveSave = r; });

  const h = makeUiHarness({
    fetchImpl: async (url, _init, response) => {
      if (url.includes("/projects/p1/state")) {
        return response(makeStatePayload("p1", "Alpha", "r2", [makeLine("settled-slug-7", "New Optimistic Task")]));
      }
      if (url.includes("/lines/settled-slug-7/open")) {
        return response({ line: makeLine("settled-slug-7", "New Optimistic Task"), rev: "r2", lineFiles: [] });
      }
      return response({ ok: true });
    },
  });

  h.eval(`
    S.projects = [{ id:'p1', name:'Alpha', lines:[], backlog:[] }];
    S.data.p1 = adoptState(JSON.parse(${JSON.stringify(JSON.stringify(makeStatePayload("p1", "Alpha", "r1", [])))}));
    S.cur = 'p1';
    S.route = { view:'home' };
  `);

  const savingLineId = h.eval(`
    const entry = showAtOnce(S.data.p1, {
      kind:'ask', text:'New Optimistic Task', took:{ text:'New Optimistic Task', files:[], refers:[] },
      here:null, sent:true, status:'working', open:false,
    });
    // Simulate a race where S.data.p1 was replaced before entry.done settled, while the sidebar still shows saving-*.
    S.data.p1.lines = [];
    S.projects[0].lines = [{ id:entry.lineId, title:'New Optimistic Task', status:'working' }];
    globalThis.__pendingEntry = entry;
    entry.lineId;
  `);
  h.ctx.__pendingEntry.done = saveGate.then(() => {
    const saved = { slug: "settled-slug-7", step: "ask-1" };
    h.ctx.S_data_ref = h.eval("S.data.p1");
    h.eval(`S.data.p1.lines = [__pendingEntry.line]; settleSaving(__pendingEntry, { slug:'settled-slug-7', step:'ask-1' }, 'home-p1')`);
    return saved;
  });

  const btn = h.document.createElement("button");
  btn.dataset.act = "open-line";
  btn.dataset.p = "p1";
  btn.dataset.line = savingLineId;
  h.ctx.ACT["open-line"](btn);

  await new Promise(r => setTimeout(r, 190));
  assert.equal(h.eval("S.route.view"), "line", "stays on line route while in-flight save settles");
  assert.equal(h.eval("S.route.line"), savingLineId);
  assert.ok(h.document.querySelector(".sk-page.is-outline"), "shows outline instead of Home");
  assert.ok(!h.renderedViews.includes("home:p1"), "must not fall back to Home while save is in flight");

  resolveSave();
  await new Promise(r => setTimeout(r, 40));

  assert.equal(h.eval("S.route.view"), "line");
  assert.equal(h.eval("S.route.line"), "settled-slug-7", "route promoted to settled slug");
  assert.ok(h.document.querySelector('#linePage[data-line="settled-slug-7"]'), "renders settled task detail");
  assert.ok(!h.renderedViews.includes("home:p1"), "never fell back to Home");
});
