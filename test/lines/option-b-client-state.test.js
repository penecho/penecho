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

function makeStateHarness({ hosted = false, fetchImpl } = {}) {
  const requests = [];
  const storage = new Map();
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
  const context = vm.createContext({
    console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, WeakMap, Promise, RegExp, Error,
    encodeURIComponent, decodeURIComponent, setTimeout, clearTimeout,
    LINE_STATUS,
    ACT: {},
    HOSTED: hosted ? { base: "/cloud" } : null,
    EMBED: null,
    SAVING: [],
    STARTING: new Map(),
    lineMarks: new Map(),
    treeMarks: new Map(),
    AGENTS: {},
    window: {},
    location: { hash: "#p1" },
    document: { hidden: false, getElementById: () => null, addEventListener() {}, documentElement: { addEventListener() {} } },
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    },
    addEventListener() {},
    fetch,
    hostedFetch: (url, init) => fetch(`/cloud${url}`, init),
    $: () => null,
    $$: () => [],
    isWork: LINE_STATUS.isWork,
    isEnd: LINE_STATUS.isEnd,
    isYours: LINE_STATUS.isYours,
    canReview: LINE_STATUS.canReview,
    renderRail() {},
    refreshAfterChange() {},
  });
  context.globalThis = context;
  vm.runInContext(readLineScript("state.js"), context, { filename: "state.js" });
  return {
    context,
    requests,
    eval: code => vm.runInContext(code, context),
  };
}

function makeMainHarness({ hosted = false, canvasActive = false, apiImpl, applyLineTelemetry, pollActivityImpl } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="app"></div><div id="view"></div><div id="rail"></div><div id="railList"></div><div id="switcher" hidden></div><div id="lightbox" hidden></div><div id="toast" hidden></div></body></html>');
  const intervals = [];
  const apiCalls = [];
  const pollCalls = [];
  const renderCalls = [];
  const railCalls = [];
  const lineTelemetryCalls = [];
  const storage = new Map();

  window.PenEchoCanvasShell = {
    active: canvasActive,
    enabled: () => false,
    parseCanvasHash: () => null,
    close: async () => true,
  };
  window.top = window;

  const context = vm.createContext({
    console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, WeakMap, Promise, RegExp, Error,
    encodeURIComponent, decodeURIComponent, setTimeout, clearTimeout,
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    requestAnimationFrame: fn => setTimeout(fn, 0),
    window,
    document,
    location: { hash: "#p1", port: "3888", protocol: "http:", hostname: "localhost", pathname: "/projects.html", assign() {}, reload() {} },
    history: { state: null, replaceState() {} },
    navigator: { platform: "MacIntel", userAgent: "Mac" },
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener: () => {},
    innerWidth: 1280,
    innerHeight: 800,
    performance: { now: () => Date.now(), getEntriesByType: () => [] },
    CSS: { escape: s => String(s) },
    LINE_STATUS,
    ACT: {},
    HOSTED: hosted ? { base: "/cloud" } : null,
    EMBED: null,
    AGENTS: {},
    SHEET: null,
    Pano: { sheet: null },
    SW: { i: 0, list: [] },
    SET: {},
    SETTINGS_PAGES: new Set(["settings", "agents", "archived", "setup"]),
    $: (sel, root = document) => (root || document).querySelector(sel),
    $$: (sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc: s => String(s ?? ""),
    inlineSay: s => String(s ?? ""),
    isWork: LINE_STATUS.isWork,
    isEnd: LINE_STATUS.isEnd,
    isYours: LINE_STATUS.isYours,
    canReview: LINE_STATUS.canReview,
    homeHTML: () => "", topicsPageHTML: () => "", canvasesHTML: () => "", statsHTML: () => "",
    orchestratorHTML: () => "", memoryHTML: () => "", vaultHTML: () => "", findHTML: () => "",
    archiveHTML: () => "", deletedHTML: () => "", settingsHTML: () => "", lineHTML: () => "",
    newLineHTML: () => "", docHTML: () => "", markupHTML: () => "", schedulesPageHTML: () => "",
    challengersPageHTML: () => "", skillsPageHTML: () => "",
    chromeHTML: () => '<div id="rail"><div id="railList"></div></div><div id="projbar"></div><div id="view"></div><div id="switcher" hidden></div><div id="lightbox" hidden></div>',
    bindRailResize() {},
    showKeptRail: () => false,
    showKeptPage: () => false,
    hostedBoot() {},
    hostedAddress() {},
    hostedRetry() {},
    wireDrop() {},
    restoreBoxes: async () => {},
    rememberBoxes() {},
    keepRail() {},
    keepPage() {},
    railLive() {},
    checkAgents() {},
    readOpenedLine() {},
    syncReads: async () => false,
    renderProjbar() {},
    renderRail: () => { railCalls.push(Date.now()); },
    renderSwitcher() {},
    refreshChrome() {},
    refreshAfterChange: () => { renderCalls.push("refreshAfterChange"); return false; },
    unmountLine() {},
    hideStopCard() {},
    closeMenu() {},
    closeSwitcher() {},
    closeLightbox() {},
    closeSettings() {},
    settingsUp: () => false,
    dropSettingsModal() {},
    renderSettingsModal() {},
    embedRailOnly: () => false,
    embedKeeps: () => true,
    embedShown() {},
    embedTell() {},
    rememberProjectRoute() {},
    captureProjectPosition() {},
    lastProjectRoute: () => ({ view: "home" }),
    projectRoute: r => r || { view: "home" },
    boxUrls() {},
    takeDrawing: async () => {},
    checkTopics: () => [],
    announceTopics() {},
    toast() {},
    endFlight() {},
    wireComposers() {},
    renderTray() {},
    refreshDesk() {},
    showRow() {},
    homeShape: () => "code",
    missedFiles: new Set(),
    projectPositions: new Map(),
    summaryOf: id => vm.runInContext("S", context).projects.find(p => p.id === id),
    railOrder: () => vm.runInContext("S", context).projects,
    loadProjects: async () => vm.runInContext("S", context).projects,
    loadAgents: async () => {},
    pollActivity: pollActivityImpl || (async () => {}),
    activityOf: (p, l) => {
      context._act ||= {};
      return (context._act[`${p.id}:${l.slug || l.id}`] ||= { rows: new Map(), seq: 0, running: false, loaded: false });
    },
    ...(applyLineTelemetry ? { applyLineTelemetry: (p, l, snap) => { lineTelemetryCalls.push({ p, l, snap }); return applyLineTelemetry(p, l, snap); } } : {}),
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ projects: [] }) }),
  });
  context.globalThis = context;
  vm.runInContext(readLineScript("state.js"), context, { filename: "state.js" });

  // Strip trailing auto-boot() call so tests drive main.js functions deterministically.
  const mainSrc = readLineScript("main.js").replace(/\nboot\(\);\s*$/, "\n");
  vm.runInContext(mainSrc, context, { filename: "main.js" });

  // Override api & loadState after loading state.js + main.js
  context.api = async (url, opts = {}) => {
    apiCalls.push({ url, method: opts.method || "GET", body: opts.body });
    if (apiImpl) return apiImpl(url, opts);
    return {};
  };
  const origPoll = context.poll;
  context.poll = async (...args) => {
    pollCalls.push(Date.now());
    return origPoll(...args);
  };
  context.loadState = async () => false;

  return {
    context, window, document, intervals, apiCalls, pollCalls, renderCalls, railCalls, lineTelemetryCalls,
    eval: code => vm.runInContext(code, context),
  };
}

function makePagesHarness({ apiImpl, loadStateImpl } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="rail"><div id="railMine"></div><nav id="railList"></nav><div id="railAccount"></div></div><div id="view"></div><div id="switcher" hidden></div><div id="toast" hidden></div></body></html>');
  const apiCalls = [];
  const loadStateCalls = [];
  const goCalls = [];
  const storage = new Map();

  const context = vm.createContext({
    console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, WeakMap, Promise, RegExp, Error,
    encodeURIComponent, decodeURIComponent, setTimeout, clearTimeout,
    requestAnimationFrame: fn => fn(),
    performance: { now: () => 0 },
    window, document,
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
    matchMedia: () => ({ matches: false }),
    innerWidth: 1280, innerHeight: 800,
    CSS: { escape: s => String(s) },
    LINE_STATUS,
    ACT: {},
    SEND: {},
    HOSTED: null,
    EMBED: null,
    AGENTS: {},
    navigationTransition: 0,
    zoomEnds: 0,
    railProjectGesture: null,
    railLinePositions: {},
    projectOrders: {},
    railProjectOrder: (_group, list) => list,
    $: (sel, root = document) => (root || document).querySelector(sel),
    $$: (sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc: s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic: (name = "", size = 16) => `<svg data-ic="${name}" width="${size}"></svg>`,
    av: (agent = "") => `<span data-av="${agent}"></span>`,
    plural: (n, one, many) => `${n} ${n === 1 ? one : many}`,
    shortPath: s => String(s || ""),
    homeShort: s => String(s || ""),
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
    go: (route, opts) => { goCalls.push({ route, opts }); },
    composerHTML: () => "<form></form>",
    docById: () => null,
    fileEntry: () => null,
    docKey: (pid, p) => `${pid}:${p}`,
    loadDoc: async () => {},
    agentInfo: id => ({ id, name: id }),
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
  });
  context.globalThis = context;
  vm.runInContext(readLineScript("state.js"), context, { filename: "state.js" });
  vm.runInContext(readLineScript("pages.js"), context, { filename: "pages.js" });

  context.api = async (url, opts = {}) => {
    apiCalls.push({ url, method: opts.method || "GET", body: opts.body });
    if (apiImpl) return apiImpl(url, opts);
    return {};
  };
  context.loadState = async (id, opts = {}) => {
    loadStateCalls.push({ id, opts: { ...opts } });
    if (loadStateImpl) return loadStateImpl(id, opts);
    vm.runInContext("S", context).data[id] = {
      id, name: id, rev: "r1", lines: [], landed: [], backlog: [],
      branches: {}, notes: [], pictures: [], files: [], artifacts: [],
      knowledge: [], areas: [], areaDetails: {}, partial: "light", openLines: [], parts: [],
    };
    return true;
  };
  return {
    context, window, document, apiCalls, loadStateCalls, goCalls,
    eval: code => vm.runInContext(code, context),
  };
}

// ---------------------------------------------------------------------------
// 1. Scoped keepWants + slim routeNeeds / PAGE_PARTS
// ---------------------------------------------------------------------------
test("1. Visiting Files/Archive then switching to Home or Docs drops 'files' from stateAsk() while keeping 12-line LRU", () => {
  const h = makeStateHarness({ hosted: false });
  h.eval(`
    S.cur = 'p1';
    S.data.p1 = { id:'p1', rev:'r1', partial:'light', everyLine:false, openLines:[], parts:[], lines:[], landed:[], backlog:[] };
  `);

  // Local server with shelf & stats APIs available: files/canvases/stats omit heavy parts.
  assert.deepEqual(Array.from(h.eval("routeNeeds({ view:'files' }).parts")), []);
  assert.deepEqual(Array.from(h.eval("routeNeeds({ view:'canvases' }).parts")), []);
  assert.deepEqual(Array.from(h.eval("routeNeeds({ view:'stats' }).parts")), []);

  // After 404 fallback (noShelfApi / noStatsApi), routeNeeds asks for files / stats again.
  h.eval("S.noShelfApi = true; S.noStatsApi = true;");
  assert.deepEqual(Array.from(h.eval("routeNeeds({ view:'files' }).parts")), ["files"]);
  assert.deepEqual(Array.from(h.eval("routeNeeds({ view:'canvases' }).parts")), ["files"]);
  assert.deepEqual(Array.from(h.eval("routeNeeds({ view:'stats' }).parts")), ["stats"]);

  // Visiting Files requests parts=files; switching to Home or Docs drops 'files'.
  const filesAsk = h.eval("stateAsk('p1', { route:{ view:'files' } })");
  assert.match(filesAsk.path, /parts=files/);

  const homeAsk = h.eval("stateAsk('p1', { route:{ view:'home' } })");
  assert.doesNotMatch(homeAsk.path, /parts=/, "Home must not keep 'files' from previous Files visit");

  const docsAsk = h.eval("stateAsk('p1', { route:{ view:'docs' } })");
  assert.doesNotMatch(docsAsk.path, /parts=/, "Docs must not keep 'files' from previous Files visit");

  // One-shot needs.parts applies only to that call and does not stick.
  const oneShot = h.eval("stateAsk('p1', { route:{ view:'home' }, needs:{ parts:['tokens', 'stats'] } })");
  assert.match(oneShot.path, /parts=tokens,stats/);
  const afterOneShot = h.eval("stateAsk('p1', { route:{ view:'home' } })");
  assert.doesNotMatch(afterOneShot.path, /parts=/, "One-shot tokens/stats must not permanently accumulate in had.parts");

  // Opened lines keep a 12-item LRU across routes.
  for (let i = 1; i <= 15; i++) {
    h.eval(`stateAsk('p1', { route:{ view:'line', line:'l${i}' } })`);
  }
  const keptLines = Array.from(h.eval("stateAsk('p1', { route:{ view:'home' } }).wants.lines"));
  assert.equal(keptLines.length, 12);
  assert.deepEqual(keptLines, Array.from({ length: 12 }, (_, idx) => `l${idx + 4}`));

  // On HOSTED, files/canvases/stats still request ['files']/['stats'].
  const hosted = makeStateHarness({ hosted: true });
  assert.deepEqual(Array.from(hosted.eval("routeNeeds({ view:'files' }).parts")), ["files"]);
  assert.deepEqual(Array.from(hosted.eval("routeNeeds({ view:'canvases' }).parts")), ["files"]);
  assert.deepEqual(Array.from(hosted.eval("routeNeeds({ view:'stats' }).parts")), ["stats"]);
  assert.deepEqual(Array.from(hosted.eval("routeNeeds({ view:'docs' }).parts")), []);
});

// ---------------------------------------------------------------------------
// 2. routeNeeds({ view: 'docs' }) returns parts: [] and docsHTML defers loadMemoryLists
// ---------------------------------------------------------------------------
test("2. PAGE_PARTS.docs is [], routeNeeds({ view:'docs' }) returns parts: [], and docsHTML defers loadMemoryLists", async () => {
  const h = makeStateHarness();
  assert.deepEqual(Array.from(h.eval("PAGE_PARTS.docs")), []);
  assert.deepEqual(Array.from(h.eval("routeNeeds({ view:'docs' }).parts")), []);

  const pages = makePagesHarness({
    apiImpl: async url => {
      if (url.endsWith("/docs")) return { docs: [], rules: [], prompt: { tokens: 0, most: 3000, docs: [], named: [] }, memory: { lines: [], max: 200, d7: 0, d30: 0 } };
      if (url.endsWith("/memory")) return { files: [], agents: [] };
      return {};
    },
  });
  pages.eval(`
    S.cur = 'p1';
    S.route = { view:'docs', doc:'MEMORY.md' };
    S.data.p1 = { id:'p1', name:'Alpha', rev:'r1', lines:[], landed:[], backlog:[], files:[], pictures:[], vault:{ path:'/docs', code:[] } };
  `);

  pages.eval("docsHTML(S.data.p1, S.route)");
  // Synchronously during docsHTML: /docs is called immediately, /memory is deferred!
  assert.ok(pages.apiCalls.some(c => c.url === "/projects/p1/docs"), "loadDocs fires immediately");
  assert.ok(!pages.apiCalls.some(c => c.url === "/projects/p1/memory"), "loadMemoryLists must be deferred after paint");

  await new Promise(resolve => setTimeout(resolve, 25));
  assert.ok(pages.apiCalls.some(c => c.url === "/projects/p1/memory"), "deferred loadMemoryLists runs after paint");
});

// ---------------------------------------------------------------------------
// 3. loadState preserves warm sentState reuse on force: true for both delta and same
// ---------------------------------------------------------------------------
test("3. loadState(id, { force:true }) reuses unchanged frozen files/lines on delta & same while refreshing savingLines", async () => {
  const baseLine1 = { id: "l1", slug: "l1", title: "Alpha", status: "ready", stations: [{ id: "ask-1", kind: "ask", text: "Hi", state: "done" }] };
  const baseLine2 = { id: "l2", slug: "l2", title: "Beta", status: "working", running: true, stations: [{ id: "w1", kind: "work", state: "active", now: "Working" }] };
  const baseFiles = [
    { path: "files/a.png", mtime: 100, size: 1000 },
    { path: "files/b.md", mtime: 200, size: 2000 },
  ];

  let step = 0;
  const h = makeStateHarness({
    fetchImpl: async (_url, _init, response) => {
      step++;
      if (step === 1) {
        return response({
          format: 2, view: "light", rev: "rev-1", tag: "tag-1",
          full: "*", parts: ["files"],
          project: { id: "p1", name: "Alpha" },
          lines: [baseLine1, baseLine2],
          landed: [], backlog: [],
          files: baseFiles, pictures: [],
        });
      }
      if (step === 2) {
        // Forced delta where only l2 changed; l1 and files are unchanged.
        return response({
          format: 2, delta: true, base: "tag-1", tag: "tag-2", rev: "rev-2",
          lists: {
            lines: {
              put: [{ ...baseLine2, title: "Beta updated" }],
            },
          },
        });
      }
      if (step === 3) {
        // Forced same response; l1 is in savingLines(p1) so l1 must re-parse, l2 & files reuse.
        return response({
          format: 2, same: true, base: "tag-2", tag: "tag-2", rev: "rev-2",
        });
      }
      // step === 4: explicit resetReuse: true drops reuse.
      return response({
        format: 2, same: true, base: "tag-2", tag: "tag-2", rev: "rev-2",
      });
    },
  });

  h.eval("S.cur = 'p1'; S.route = { view:'home' };");
  await h.eval("loadState('p1', { force:true, needs:{ parts:['files'] } })");

  const l1After1 = h.eval("S.data.p1.lines[0]");
  const l2After1 = h.eval("S.data.p1.lines[1]");
  const f0After1 = h.eval("S.data.p1.files[0]");
  const f1After1 = h.eval("S.data.p1.files[1]");
  assert.equal(Object.isFrozen(f0After1), true);

  // Step 2: force:true + delta
  await h.eval("loadState('p1', { force:true, needs:{ parts:['files'] } })");
  const l1After2 = h.eval("S.data.p1.lines[0]");
  const l2After2 = h.eval("S.data.p1.lines[1]");
  const f0After2 = h.eval("S.data.p1.files[0]");
  const f1After2 = h.eval("S.data.p1.files[1]");
  assert.strictEqual(l1After2, l1After1, "unchanged line reuses === reference on force:true delta");
  assert.notStrictEqual(l2After2, l2After1, "changed line is re-parsed");
  assert.equal(l2After2.title, "Beta updated");
  assert.strictEqual(f0After2, f0After1, "unchanged frozen file[0] reuses === reference on force:true delta");
  assert.strictEqual(f1After2, f1After1, "unchanged frozen file[1] reuses === reference on force:true delta");

  // Step 3: force:true + same with l1 in SAVING (optimistic local mutation)
  h.eval("S.data.p1.lines[0].title = 'Optimistic edit'; SAVING.push({ project:'p1', lineId:'l1' });");
  await h.eval("loadState('p1', { force:true, needs:{ parts:['files'] } })");
  const l1After3 = h.eval("S.data.p1.lines[0]");
  const l2After3 = h.eval("S.data.p1.lines[1]");
  const f0After3 = h.eval("S.data.p1.files[0]");
  assert.notStrictEqual(l1After3, l1After2, "line in savingLines(id) is re-parsed cleanly");
  assert.equal(l1After3.title, "Alpha", "optimistic mutation reverted from server truth");
  assert.strictEqual(l2After3, l2After2, "unchanged non-saving line reuses === reference on force:true same");
  assert.strictEqual(f0After3, f0After2, "unchanged frozen file reuses === reference on force:true same");

  // Step 4: explicit resetReuse: true forces fresh objects
  h.eval("SAVING.length = 0;");
  await h.eval("loadState('p1', { force:true, resetReuse:true, needs:{ parts:['files'] } })");
  const l2After4 = h.eval("S.data.p1.lines[1]");
  assert.notStrictEqual(l2After4, l2After3, "explicit resetReuse:true bypasses reuse");
});

// ---------------------------------------------------------------------------
// 4. pollWaits respects 6s pen-pause rule under Canvas so sidebar stays live (Work 8 P2-1)
// ---------------------------------------------------------------------------
test("4. pollWaits() defers within 6s under Canvas (setting S.underCanvasMissed), then polls in pen pauses while still deferring during active pen input", () => {
  const h = makeMainHarness({ canvasActive: true });
  h.eval("S.underCanvasMissed = false; polledAt = 1000; penHeldSince = 0; window.__penechoCanvasInputAt = 0;");

  // Within UNDER_CANVAS_POLL_MS (6000ms): defers and marks underCanvasMissed
  assert.equal(h.eval("pollWaits(1000 + 3000)"), true, "pollWaits defers within 6s under Canvas");
  assert.equal(h.eval("S.underCanvasMissed"), true, "marks S.underCanvasMissed = true when deferred under Canvas");

  // Past UNDER_CANVAS_POLL_MS (6000ms) during a pen pause: allows sidebar poll to run
  assert.equal(h.eval("pollWaits(1000 + 6500)"), false, "pollWaits allows sidebar update in pen pause past 6s");

  // Past 6s while pen is actively drawing: defers until pen pauses or PEN_WAIT_MAX_MS (8s)
  h.eval("penHeldSince = 0; window.__penechoCanvasInputAt = 7400;");
  assert.equal(h.eval("pollWaits(7500)"), true, "pollWaits defers during active pen stroke");
  h.eval("window.__penechoCanvasInputAt = 15600;");
  assert.equal(h.eval("pollWaits(15600)"), false, "pollWaits releases once PEN_WAIT_MAX_MS elapses");

  // Once Canvas closes, pollWaits allows polling immediately when pen is quiet.
  h.window.PenEchoCanvasShell.active = false;
  h.eval("polledAt = 20000; window.__penechoCanvasInputAt = 0; penHeldSince = 0;");
  assert.equal(h.eval("pollWaits(20500)"), false, "pollWaits resumes immediately once Canvas closes");
});

// ---------------------------------------------------------------------------
// 5. applyTelemetry + pollTelemetry + PE-988 lifecycle detection + 404 fallback
// ---------------------------------------------------------------------------
test("5. applyTelemetry updates live fields in-place, flags lifecycleChanged (PE-988), and pollTelemetry handles 404 & snap.line", async () => {
  let telemetryResponse = null;
  let telemetryStatus = 200;
  const h = makeMainHarness({
    applyLineTelemetry: () => {},
    apiImpl: async url => {
      if (url.includes("/telemetry")) {
        if (telemetryStatus !== 200) {
          throw Object.assign(new Error("Not Found"), { status: telemetryStatus });
        }
        return telemetryResponse;
      }
      return {};
    },
  });

  h.eval(`
    S.cur = 'p1';
    S.route = { view:'line', line:'l1' };
    const frozenFiles = Object.freeze([Object.freeze({ path:'a.png', size:10 })]);
    const frozenTokens = Object.freeze({ total:100 });
    S.data.p1 = {
      id:'p1', name:'Alpha', rev:'rev-1',
      lines:[{
        id:'l1', slug:'l1', title:'Build feature', status:'working', running:true,
        runStep:'w1', runAsking:false, asking:null, activitySeq:1, heardAt:100,
        stations:[{ id:'w1', kind:'work', state:'active', now:'Starting' }],
      }],
      landed:[], backlog:[], files:frozenFiles, tokens:frozenTokens, pictures:[],
    };
  `);
  const filesRef = h.eval("S.data.p1.files");
  const tokensRef = h.eval("S.data.p1.tokens");

  // Steady-state telemetry tick: updates now/activitySeq/heardAt in-place, lifecycleChanged=false.
  const r1 = h.eval(`applyTelemetry('p1', {
    projectId:'p1', rev:'rev-1', seq:5, activeCount:1,
    runs:[{ slug:'l1', stepId:'w1', agent:'codex', now:'Editing state.js', started:1000, heardAt:5000, stopping:false, asking:false, activitySeq:12 }],
    reviews:{},
  })`);
  assert.equal(r1.changed, true);
  assert.equal(r1.lifecycleChanged, false);
  assert.deepEqual(Array.from(r1.slugs), ["l1"]);
  assert.equal(h.eval("S.data.p1.lines[0].runNow"), "Editing state.js");
  assert.equal(h.eval("S.data.p1.lines[0].stations[0].now"), "Editing state.js");
  assert.equal(h.eval("S.data.p1.lines[0].activitySeq"), 12);
  assert.equal(h.eval("S.data.p1.lines[0].heardAt"), 5000);
  assert.strictEqual(h.eval("S.data.p1.files"), filesRef, "frozen files untouched");
  assert.strictEqual(h.eval("S.data.p1.tokens"), tokensRef, "frozen tokens untouched");
  assert.equal(h.eval("S.telemetry.p1.seq"), 5);

  // PE-988: asking transition triggers lifecycleChanged = true
  const rAsk = h.eval(`applyTelemetry('p1', {
    projectId:'p1', rev:'rev-1', seq:6, activeCount:1,
    runs:[{ slug:'l1', stepId:'w1', agent:'codex', now:'Waiting for answer', started:1000, heardAt:6000, stopping:false, asking:true, activitySeq:13 }],
    reviews:{},
  })`);
  assert.equal(rAsk.lifecycleChanged, true, "asking transition must set lifecycleChanged");

  // PE-988: run disappearing (Work stopped/finished) triggers lifecycleChanged = true
  const rStop = h.eval(`applyTelemetry('p1', {
    projectId:'p1', rev:'rev-1', seq:7, activeCount:0,
    runs:[], reviews:{},
  })`);
  assert.equal(rStop.lifecycleChanged, true, "stopping/finishing run must set lifecycleChanged");

  // pollTelemetry sends ?since=0&line=l1&after=0&tail=200 on Line view, calls applyLineTelemetry, and skips pollActivity
  telemetryResponse = {
    projectId: "p1", rev: "rev-1", seq: 10, activeCount: 1,
    runs: [{ slug: "l1", stepId: "w1", agent: "codex", now: "Running tests", started: 1000, heardAt: 7000, stopping: false, asking: false, activitySeq: 15 }],
    reviews: {},
    line: { slug: "l1", rows: [{ i: 1, seq: 15 }], seq: 15, total: 15, truncated: false, running: true, now: "Running tests" },
  };
  await h.eval("pollTelemetry()");
  assert.equal(h.apiCalls.length, 1);
  assert.match(h.apiCalls[0].url, /^\/projects\/p1\/telemetry\?since=0&line=l1&after=0&tail=200$/);
  assert.equal(h.lineTelemetryCalls.length, 1, "hands snap.line to applyLineTelemetry");
  assert.equal(h.eval("shouldSkipPollActivity()"), true, "skips redundant pollActivity ticks when telemetry feeds active line");
  assert.equal(h.pollCalls.length, 0, "no full poll triggered when lifecycle and rev are unchanged");
  assert.equal(h.railCalls.length, 0, "no full renderRail morph on telemetry tick");

  // Rev mismatch triggers immediate poll() (PE-988)
  telemetryResponse = {
    projectId: "p1", rev: "rev-2", seq: 11, activeCount: 1,
    runs: [{ slug: "l1", stepId: "w1", agent: "codex", now: "Done", started: 1000, heardAt: 8000, stopping: false, asking: false, activitySeq: 16 }],
    reviews: {},
  };
  await h.eval("pollTelemetry()");
  assert.equal(h.pollCalls.length, 1, "rev change triggers immediate poll()");

  // 404 sets S.noTelemetryApi = true and re-enables pollActivity fallback
  telemetryStatus = 404;
  await h.eval("pollTelemetry()");
  assert.equal(h.eval("S.noTelemetryApi"), true, "404 sets S.noTelemetryApi = true");
  assert.equal(h.eval("shouldSkipPollActivity()"), false, "falls back to pollActivity after 404");
  const callsAfter404 = h.apiCalls.length;
  await h.eval("pollTelemetry()");
  assert.equal(h.apiCalls.length, callsAfter404, "subsequent pollTelemetry calls are no-ops after 404");
});

// ---------------------------------------------------------------------------
// 6. switchProject warm non-forced loadState, renderRail signature skip, quick-line non-blocking saveBehind
// ---------------------------------------------------------------------------
test("6. switchProject omits force:true unless fresh:true, renderRail skips unchanged DOM morph, and quick-line saveBehind skips blocking loadState on default branch", async () => {
  const pages = makePagesHarness();
  pages.eval(`
    S.projects = [
      { id:'p1', name:'Alpha', color:'#2563eb', lines:[], backlog:[] },
      { id:'p2', name:'Beta', color:'#16a34a', lines:[], backlog:[] },
    ];
    S.cur = 'p1';
    S.route = { view:'home' };
    S.data.p1 = { id:'p1', name:'Alpha', rev:'r1', lines:[], landed:[], backlog:[], files:[], pictures:[] };
  `);

  // Switching to p2 without fresh:true must NOT pass force:true to loadState.
  await pages.eval("switchProject('p2')");
  assert.equal(pages.loadStateCalls.length, 1);
  assert.equal(pages.loadStateCalls[0].id, "p2");
  assert.equal(pages.loadStateCalls[0].opts.force, false, "switchProject(id) passes force:false when fresh is omitted");

  // Switching with fresh:true passes force:true.
  await pages.eval("switchProject('p2', { fresh:true })");
  assert.equal(pages.loadStateCalls.length, 2);
  assert.equal(pages.loadStateCalls[1].opts.force, true, "switchProject(id, { fresh:true }) passes force:true");

  // renderRail skips detached DOM build & morph when signature is unchanged.
  pages.eval(`
    var __morphCount = 0, __groupsCount = 0;
    const __railListEl = document.querySelector('#railList');
    const __origMorph = railMorphChildren;
    railMorphChildren = (from, to) => { if (from === __railListEl) __morphCount++; return __origMorph(from, to); };
    const __origGroups = railGroups;
    railGroups = (...a) => { __groupsCount++; return __origGroups(...a); };
    S.railTo = null;
    S.cur = 'p1';
  `);
  pages.eval("renderRail()");
  assert.equal(pages.eval("__morphCount"), 1, "first renderRail after state change morphs rail DOM");
  assert.equal(pages.eval("__groupsCount"), 1, "first renderRail builds rail groups");
  pages.eval("renderRail()");
  assert.equal(pages.eval("__morphCount"), 1, "unchanged second renderRail skips DOM morph");
  assert.equal(pages.eval("__groupsCount"), 1, "unchanged second renderRail skips detached DOM build before railGroups");
  pages.eval("S.cur = 'p2'; renderRail()");
  assert.equal(pages.eval("__morphCount"), 2, "state change invalidates rail signature and morphs");
  assert.equal(pages.eval("__groupsCount"), 2, "state change rebuilds rail groups");

  // quick-line.js saveBehind does NOT block on await loadState(targetId) for default branch placement.
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div><div id="toast" hidden></div></body></html>');
  const order = [];
  let resolveLoadState;
  const loadStateBlocked = new Promise(resolve => { resolveLoadState = resolve; });
  const unrefTimeout = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; };
  const qCtx = vm.createContext({
    console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, WeakMap, Promise, RegExp, Error,
    encodeURIComponent, decodeURIComponent, setTimeout: unrefTimeout, clearTimeout, requestAnimationFrame: fn => fn(),
    window, document,
    location: { hash: "#start/p2" },
    history: { state: null, replaceState() {} },
    navigator: { platform: "MacIntel", userAgent: "Mac" },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    innerWidth: 1280, innerHeight: 800,
    ACT: {}, HOSTED: false, EMBED: false, SHEET: null,
    S: {
      cur: "p1",
      projects: [{ id: "p2", name: "Beta", code: "/tmp/beta", lastOpenedAt: 100 }],
      data: {},
      comp: {},
      route: { view: "home" },
      quickStart: true,
    },
    $: (sel, root = document) => (root || document).querySelector(sel),
    $$: (sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc: s => String(s ?? ""),
    ic: () => "",
    glyph: () => "",
    pathFor: id => `/projects/${encodeURIComponent(id)}`,
    project: id => qCtx.S.data[id || qCtx.S.cur] || null,
    comp: key => (qCtx.S.comp[key] ||= { text: "", files: [], refers: [], flags: {} }),
    closeMenu() {}, closeSwitcher() {}, rememberBoxes() {}, toast() {},
    withFinishedStop: l => l,
    orchPresets: () => [{ id: "auto", name: "Auto", auto: true }],
    orchChosen: () => ({ id: "auto", name: "Auto", auto: true }),
    showAtOnce: () => ({ lineId: "saving-1" }),
    switchProject: async () => { order.push("switchProject"); },
    saveBehind: async (_entry, _key, _took, send) => { return await send(); },
    uploadFiles: async () => [],
    targetBody: (_p, t) => (t?.branch ? { branch: t.branch } : {}),
    loadState: async () => { order.push("loadState"); return loadStateBlocked; },
    api: async (url, opts) => {
      order.push(`POST:${url}`);
      return { line: "new-line-1", body: opts.body };
    },
  });
  qCtx.globalThis = qCtx;
  vm.runInContext(readLineScript("quick-line.js"), qCtx, { filename: "quick-line.js" });
  vm.runInContext(`
    QS.projectId = 'p2';
    QS.orchOn = true;
    QS.branchTarget = null;
    comp(QS_KEY).text = 'Build fast startup';
  `, qCtx);

  // Default branch placement: must complete POST without waiting on loadStateBlocked!
  const submitDone = vm.runInContext("quickStartSubmit(null)", qCtx);
  const outcome = await Promise.race([
    submitDone.then(() => "completed"),
    new Promise(resolve => setTimeout(() => resolve("blocked"), 100)),
  ]);
  assert.equal(outcome, "completed", "default branch placement fires POST without blocking on loadState");
  assert.ok(order.includes("POST:/projects/p2/orchestrator"), "POST fired immediately");
  assert.ok(!order.includes("loadState"), "loadState was not called before POST for default branch");
  resolveLoadState();
});

// ---------------------------------------------------------------------------
// 7. P1 #4: doc & memory restore 'files' part; docs keeps []; assetUrl works in light state while blocking remote/unsafe URLs
// ---------------------------------------------------------------------------
test("7. routeNeeds restores 'files' for doc & memory (keeping docs:[]), assetUrl handles light state safely, and refreshReaders works", async () => {
  const h = makeStateHarness({ hosted: false });
  assert.deepEqual(Array.from(h.eval("PAGE_PARTS.doc")), ["files"]);
  assert.deepEqual(Array.from(h.eval("PAGE_PARTS.memory")), ["files"]);
  assert.deepEqual(Array.from(h.eval("PAGE_PARTS.docs")), []);
  assert.deepEqual(Array.from(h.eval("routeNeeds({ view:'doc', doc:'docs/spec.md' }).parts")), ["files"]);
  assert.deepEqual(Array.from(h.eval("routeNeeds({ view:'memory' }).parts")), ["files"]);
  assert.deepEqual(Array.from(h.eval("routeNeeds({ view:'docs', doc:'docs/spec.md' }).parts")), []);

  // assetUrl on light-state project (!listsFiles(p))
  h.eval(`
    var lightProj = { id:'p1', partial:'light', parts:[], files:[] };
    var fullProj = { id:'p1', partial:'light', parts:['files'], files:[{ path:'docs/known.png', mtime:1234.6, size:50 }] };
  `);
  assert.equal(
    h.eval("assetUrl(lightProj, 'docs/pic.png')"),
    "/api/lines/projects/p1/file?path=docs%2Fpic.png",
    "light state (!listsFiles) resolves local Markdown image without parts=files"
  );
  assert.equal(
    h.eval("assetUrl(lightProj, './docs/pic.png')"),
    "/api/lines/projects/p1/file?path=docs%2Fpic.png",
    "normalizes leading ./ in light state"
  );
  assert.equal(
    h.eval("assetUrl(lightProj, 'docs/pic.png', 1700000000.4)"),
    "/api/lines/projects/p1/file?path=docs%2Fpic.png&v=1700000000",
    "appends &v=... when fallbackMtime is provided"
  );
  assert.equal(
    h.eval("assetUrl(fullProj, 'docs/known.png')"),
    "/api/lines/projects/p1/file?path=docs%2Fknown.png&v=1235",
    "uses fileEntry mtime when present"
  );
  assert.equal(
    h.eval("assetUrl(fullProj, 'docs/missing.png')"),
    "",
    "still returns '' for missing files when listsFiles(p) is true"
  );
  assert.equal(
    h.eval("assetUrl(lightProj, 'data:image/png;base64,AAA')"),
    "data:image/png;base64,AAA",
    "preserves data: URL passthrough"
  );
  assert.equal(
    h.eval("assetUrl(lightProj, 'blob:http://localhost:3888/abc')"),
    "blob:http://localhost:3888/abc",
    "preserves blob: URL passthrough"
  );
  // Remote and unsafe URLs MUST be rejected even in light state or with fallbackMtime
  assert.equal(h.eval("assetUrl(lightProj, 'https://example.com/evil.png')"), "", "blocks https:// remote images");
  assert.equal(h.eval("assetUrl(lightProj, 'http://example.com/evil.png', 999)"), "", "blocks http:// even with fallbackMtime");
  assert.equal(h.eval("assetUrl(lightProj, '//example.com/evil.png')"), "", "blocks protocol-relative URLs");
  assert.equal(h.eval("assetUrl(lightProj, 'javascript:alert(1)')"), "", "blocks javascript: URLs");
  assert.equal(h.eval("assetUrl(lightProj, '../secret.png')"), "", "blocks leading .. traversal in light state");
  assert.equal(h.eval("assetUrl(lightProj, 'docs/../../etc/passwd', 999)"), "", "blocks embedded .. path segments");

  // refreshReaders refreshes open reader when fileEntry (doc view) or /docs list (docs view) reports newer mtime
  const refreshed = [];
  const pages = makePagesHarness({
    apiImpl: async url => {
      if (url.includes("/doc?path=")) return { md: "# Updated", hash: "h2", mtime: 200 };
      if (url.endsWith("/docs")) return { docs: [{ path: "docs/guide.md", name: "guide.md", mtime: 200, size: 10 }], rules: [], prompt: { tokens: 0, most: 3000, docs: [], named: [] }, memory: { lines: [], max: 200, d7: 0, d30: 0 } };
      return {};
    },
  });
  pages.context.Reader = {
    html: doc => `<div class="reader" data-doc="${doc.path}">${doc.md}</div>`,
    bind() {},
    refresh: (_el, fresh) => { refreshed.push(fresh); },
  };
  pages.eval(`
    S.cur = 'p1';
    S.route = { view:'docs', doc:'docs/guide.md' };
    S.data.p1 = { id:'p1', name:'Alpha', rev:'r1', partial:'light', parts:[], lines:[], landed:[], backlog:[], files:[], pictures:[] };
    S.docs['p1:docs/guide.md'] = { id:'docs/guide.md', path:'docs/guide.md', kind:'file', md:'# Old', hash:'h1', mtime:100, title:'Old' };
    S.docsInfo = { p1: { docs:[{ path:'docs/guide.md', name:'guide.md', mtime:200, size:10 }], rules:[], prompt:{ tokens:0, most:3000, docs:[], named:[] }, memory:{ lines:[], max:200, d7:0, d30:0 }, at:Date.now() } };
    document.querySelector('#view').innerHTML = '<div id="readerHost"><div class="reader" data-doc="docs/guide.md"></div></div>';
  `);
  await pages.eval("refreshReaders()");
  assert.equal(refreshed.length, 1, "refreshReaders reloads open doc on Docs page using /docs mtime");
  assert.equal(refreshed[0].md, "# Updated");
});

// ---------------------------------------------------------------------------
// 8. P1 #12: Quick Start cross-project submit awaits Canvas save before copying or clearing composer
// ---------------------------------------------------------------------------
test("8. Quick Start submit to another project awaits PenEchoCanvasShell.awaitSave before copying/clearing and aborts cleanly on failure", async () => {
  function makeQuickStartSaveHarness({ awaitSaveImpl }) {
    const { window, document } = parseHTML('<!doctype html><html><body><div id="view"><div id="qsRoot"><form class="composer qs-composer" data-comp="quick-start"></form></div></div><div id="toast" hidden></div></body></html>');
    const events = [];
    const fetchedUrls = [];
    const uploadedAttachments = [];
    const toasts = [];
    const syncedForms = [];
    let refreshedCount = 0;

    window.PenEchoCanvasShell = {
      awaitSave: async (pid, source) => {
        events.push(`awaitSave:${pid}:${source}`);
        return awaitSaveImpl(pid, source, qCtx);
      },
    };
    const unrefTimeout = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; };
    const qCtx = vm.createContext({
      console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, WeakMap, Promise, RegExp, Error,
      encodeURIComponent, decodeURIComponent, setTimeout: unrefTimeout, clearTimeout, requestAnimationFrame: fn => fn(),
      URL: { revokeObjectURL() {} },
      window, document,
      location: { hash: "#start/p2" },
      history: { state: null, replaceState() {} },
      navigator: { platform: "MacIntel", userAgent: "Mac" },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      addEventListener: () => {},
      matchMedia: () => ({ matches: false }),
      innerWidth: 1280, innerHeight: 800,
      ACT: {}, HOSTED: false, EMBED: false, SHEET: null,
      S: {
        cur: "p1",
        projects: [
          { id: "p1", name: "Alpha", code: "/tmp/alpha", lastOpenedAt: 100 },
          { id: "p2", name: "Beta", code: "/tmp/beta", lastOpenedAt: 200 },
        ],
        data: {
          p1: { id: "p1", name: "Alpha", rev: "r1", lines: [], landed: [], backlog: [] },
          p2: { id: "p2", name: "Beta", rev: "r1", lines: [], landed: [], backlog: [] },
        },
        comp: {},
        route: { view: "home" },
        quickStart: true,
      },
      $: (sel, root = document) => (root || document).querySelector(sel),
      $$: (sel, root = document) => [...(root || document).querySelectorAll(sel)],
      esc: s => String(s ?? ""),
      ic: () => "",
      glyph: () => "",
      pathFor: id => `/projects/${encodeURIComponent(id)}`,
      apiUrl: p => `/api/lines${p}`,
      project: id => qCtx.S.data[id || qCtx.S.cur] || null,
      comp: key => (qCtx.S.comp[key] ||= { text: "", files: [], refers: [], flags: {} }),
      closeMenu() {}, closeSwitcher() {}, rememberBoxes() {},
      toast: msg => toasts.push(msg),
      syncComposer: form => syncedForms.push(form),
      refreshQuickStart: () => { refreshedCount++; },
      withFinishedStop: l => l,
      orchPresets: () => [{ id: "auto", name: "Auto", auto: true }],
      orchChosen: () => ({ id: "auto", name: "Auto", auto: true }),
      showAtOnce: () => {
        events.push("showAtOnce");
        return { lineId: "saving-1" };
      },
      switchProject: async () => { events.push("switchProject"); },
      saveBehind: async (_entry, _key, _took, send) => {
        events.push("saveBehind");
        return await send();
      },
      uploadFiles: async (targetProj, files) => {
        events.push(`uploadFiles:${targetProj.id}`);
        uploadedAttachments.push(...files);
        return files.map(f => ({ path: "files/_incoming/drawing.png", name: f.name, type: f.type }));
      },
      fetch: async url => {
        events.push(`fetch:${url}`);
        fetchedUrls.push(url);
        return { ok: true, blob: async () => ({ size: 4096, fromUrl: url }) };
      },
      targetBody: () => ({}),
      loadState: async () => false,
      api: async (url, opts) => {
        events.push(`api:${url}`);
        return { line: "new-line-1", slug: "new-line-1", body: opts.body };
      },
    });
    qCtx.globalThis = qCtx;
    vm.runInContext(readLineScript("quick-line.js"), qCtx, { filename: "quick-line.js" });
    return { qCtx, events, fetchedUrls, uploadedAttachments, toasts, syncedForms, getRefreshedCount: () => refreshedCount };
  }

  // Case A: awaitSave resolves after saveFinished reconciles f.url from 320px blob: preview to full-res server PNG URL.
  let resolveSave;
  const saveGate = new Promise(r => { resolveSave = r; });
  const okHarness = makeQuickStartSaveHarness({
    awaitSaveImpl: async (pid, source, ctx) => {
      await saveGate;
      // Simulate reconcileSavedDrawing running on saveFinished BEFORE awaitSave continuation reads c.files.
      const box = vm.runInContext("comp(QS_KEY)", ctx);
      const chip = box.files.find(x => x.source === source);
      chip.path = "files/draw-1.png";
      chip.url = `/api/lines/projects/${pid}/file?path=files%2Fdraw-1.png&v=99999`;
      delete chip.savingSource;
      delete chip.previewBlobUrl;
      return { ok: true, failed: false, picture: "files/draw-1.png", pictureMtime: 99999 };
    },
  });
  vm.runInContext(`
    QS.projectId = 'p2';
    QS.orchOn = true;
    comp(QS_KEY).text = 'Send drawing to Beta';
    comp(QS_KEY).files = [{
      id: 'a1',
      name: 'Drawing',
      type: 'image/png',
      path: 'files/draw-1.png',
      source: 'files/draw-1.penecho.json',
      projectId: 'p1',
      url: 'blob:preview-320px',
      previewBlobUrl: 'blob:preview-320px',
      savingSource: 'files/draw-1.penecho.json',
    }];
  `, okHarness.qCtx);

  const submitPromise = vm.runInContext("quickStartSubmit(document.querySelector('.qs-composer'))", okHarness.qCtx);
  await new Promise(r => setTimeout(r, 15));

  // While save is in flight: composer MUST NOT be cleared and fetch/showAtOnce MUST NOT have started!
  assert.equal(vm.runInContext("comp(QS_KEY).files.length", okHarness.qCtx), 1, "composer files stay intact while awaiting save");
  assert.equal(vm.runInContext("comp(QS_KEY).text", okHarness.qCtx), "Send drawing to Beta", "composer text stays intact while awaiting save");
  assert.equal(okHarness.fetchedUrls.length, 0, "qsPrepareFilesForTarget does not fetch while save is in flight");
  assert.ok(!okHarness.events.includes("showAtOnce"), "does not launch optimistic line before save completes");

  // Complete background Canvas save and let submit finish.
  resolveSave();
  await submitPromise;

  assert.equal(okHarness.fetchedUrls.length, 1, "fetched attachment once for cross-project copy");
  assert.equal(
    okHarness.fetchedUrls[0],
    "/api/lines/projects/p1/file?path=files%2Fdraw-1.png&v=99999",
    "copies reconciled full-resolution server PNG URL instead of 320px blob: preview"
  );
  assert.ok(
    okHarness.events.indexOf("awaitSave:p1:files/draw-1.penecho.json") < okHarness.events.indexOf("showAtOnce"),
    "awaitSave runs before clearing composer & launching line"
  );
  assert.equal(vm.runInContext("comp(QS_KEY).files.length", okHarness.qCtx), 0, "composer cleared after successful submit");

  // Case B: awaitSave resolves with { failed: true } -> aborts cleanly without copying or clearing composer!
  const failHarness = makeQuickStartSaveHarness({
    awaitSaveImpl: async () => ({ failed: true, error: "Canvas save failed on disk." }),
  });
  vm.runInContext(`
    QS.projectId = 'p2';
    QS.orchOn = true;
    comp(QS_KEY).text = 'Keep my draft';
    comp(QS_KEY).files = [{
      id: 'a2',
      name: 'Drawing',
      type: 'image/png',
      path: 'files/draw-2.png',
      source: 'files/draw-2.penecho.json',
      projectId: 'p1',
      url: 'blob:preview-320px',
      savingSource: 'files/draw-2.penecho.json',
    }];
  `, failHarness.qCtx);

  await vm.runInContext("quickStartSubmit(document.querySelector('.qs-composer'))", failHarness.qCtx);

  assert.equal(failHarness.fetchedUrls.length, 0, "never calls fetch/qsPrepareFilesForTarget when awaitSave fails");
  assert.ok(!failHarness.events.includes("showAtOnce"), "never launches line when awaitSave fails");
  assert.equal(vm.runInContext("comp(QS_KEY).text", failHarness.qCtx), "Keep my draft", "preserves composer text on save failure");
  assert.equal(vm.runInContext("comp(QS_KEY).files.length", failHarness.qCtx), 1, "preserves composer files on save failure");
  assert.equal(vm.runInContext("Boolean(comp(QS_KEY).sending)", failHarness.qCtx), false, "resets c.sending flag");
  assert.equal(vm.runInContext("QS.sending", failHarness.qCtx), false, "resets QS.sending flag");
  assert.ok(failHarness.syncedForms.length >= 1, "syncs composer after abort");
  assert.ok(failHarness.toasts.some(t => t.includes("Canvas save failed on disk.")), "toasts save error");
});

// ---------------------------------------------------------------------------
// 9. P1 #5: shelfRev plumbing from /state ({ same:true, shelfRev }, delta, full) and /telemetry
// ---------------------------------------------------------------------------
test("9. shelfRev propagates from /state ({ same:true, shelfRev }) and /telemetry to flOnShelfRevChange without busting state cache", async () => {
  let step = 0;
  const h = makeStateHarness({
    fetchImpl: async (_url, _init, response) => {
      step++;
      if (step === 1) {
        return response({
          format: 2, view: "light", rev: "rev-1", shelfRev: "sr-1", tag: "tag-1",
          full: "*", parts: [],
          project: { id: "p1", name: "Alpha" },
          lines: [{ id: "l1", slug: "l1", title: "Work", status: "working", running: true, stations: [{ id: "w1", kind: "work", state: "active" }] }],
          landed: [], backlog: [], pictures: [],
        });
      }
      if (step === 2) {
        // { same: true, tag, shelfRev } with updated shelfRev -> must notify without busting S.data.p1!
        return response({
          same: true, tag: "tag-1", shelfRev: "sr-2",
        });
      }
      if (step === 3) {
        // Unchanged shelfRev -> must NOT notify again.
        return response({
          same: true, tag: "tag-1", shelfRev: "sr-2",
        });
      }
      // Step 4: delta with updated shelfRev
      return response({
        format: 2, delta: true, base: "tag-1", tag: "tag-2", rev: "rev-2", shelfRev: "sr-3",
        lists: {},
      });
    },
  });

  const shelfChanges = [];
  h.context.flOnShelfRevChange = p => shelfChanges.push({ id: p.id, shelfRev: h.eval("shelfRevOf(project('p1'))") });

  h.eval("S.cur = 'p1'; S.route = { view:'files' };");

  // Initial load: stores shelfRev='sr-1' without spurious change notification before view mounts.
  const changed1 = await h.eval("loadState('p1')");
  assert.equal(changed1, true);
  assert.equal(h.eval("S.shelfRev.p1"), "sr-1");
  assert.equal(h.eval("shelfRevOf(S.data.p1)"), "sr-1");
  assert.equal(shelfChanges.length, 0, "initial project load records baseline shelfRev");

  const dataRefBeforeSame = h.eval("S.data.p1");

  // Step 2: { same: true, shelfRev: 'sr-2' } updates S.shelfRev and notifies flOnShelfRevChange without busting cache!
  const changed2 = await h.eval("loadState('p1')");
  assert.equal(changed2, false, "{ same: true, shelfRev } still returns false (state cache not busted)");
  assert.strictEqual(h.eval("S.data.p1"), dataRefBeforeSame, "S.data.p1 object identity preserved (cache untouched)");
  assert.equal(h.eval("S.shelfRev.p1"), "sr-2");
  assert.equal(h.eval("shelfRevOf(S.data.p1)"), "sr-2");
  assert.equal(shelfChanges.length, 1, "flOnShelfRevChange notified on { same: true, shelfRev } change");
  assert.equal(shelfChanges[0].shelfRev, "sr-2");

  // Step 3: same shelfRev 'sr-2' does not re-notify
  await h.eval("loadState('p1')");
  assert.equal(shelfChanges.length, 1, "identical shelfRev does not re-notify");

  // Step 4: empty delta with updated rev + shelfRev 'sr-3' notifies shelf without busting state cache or triggering redraw
  const changed4 = await h.eval("loadState('p1')");
  assert.equal(changed4, false, "empty delta must not trigger false-positive redraw");
  assert.equal(h.eval("S.data.p1.rev"), "rev-2", "empty delta updates rev in-place so telemetry stays in sync");
  assert.equal(h.eval("S.shelfRev.p1"), "sr-3");
  assert.equal(shelfChanges.length, 2, "flOnShelfRevChange notified on delta shelfRev change");
  assert.equal(shelfChanges[1].shelfRev, "sr-3");

  // applyTelemetry on 'canvases' view updates shelfRev and notifies without flagging lifecycleChanged
  h.eval("S.route = { view:'canvases' };");
  const telSame = h.eval("applyTelemetry('p1', { same:true, rev:'rev-2', shelfRev:'sr-4', seq:10 })");
  assert.equal(telSame.changed, false);
  assert.equal(telSame.lifecycleChanged, false);
  assert.equal(h.eval("S.shelfRev.p1"), "sr-4");
  assert.equal(shelfChanges.length, 3, "flOnShelfRevChange notified on telemetry { same:true, shelfRev }");
  assert.equal(shelfChanges[2].shelfRev, "sr-4");

  // applyTelemetry on 'home' view updates S.shelfRev silently without calling flOnShelfRevChange
  h.eval("S.route = { view:'home' };");
  h.eval("applyTelemetry('p1', { rev:'rev-2', shelfRev:'sr-5', seq:11, runs:[{ slug:'l1', stepId:'w1', now:'Working', stopping:false, asking:false }] })");
  assert.equal(h.eval("S.shelfRev.p1"), "sr-5");
  assert.equal(shelfChanges.length, 3, "does not notify flOnShelfRevChange when not viewing files/canvases");

  // shelfRevOf falls back cleanly to p.shelfRev and p.rev
  assert.equal(h.eval("shelfRevOf({ id:'other', shelfRev:'sr-x', rev:'r-x' })"), "sr-x");
  assert.equal(h.eval("shelfRevOf({ id:'other', rev:'r-x' })"), "r-x");
  assert.equal(h.eval("shelfRevOf(null)"), "");

  // End-to-end pollTelemetry in main.js: shelfRev-only change notifies flOnShelfRevChange without calling poll()
  const mainShelfChanges = [];
  const mh = makeMainHarness({
    apiImpl: async url => {
      if (url.includes("/telemetry")) {
        return { same: true, rev: "rev-1", shelfRev: "sr-99", seq: 20, activeCount: 1 };
      }
      return {};
    },
  });
  mh.context.flOnShelfRevChange = p => mainShelfChanges.push(p.id);
  mh.eval(`
    S.cur = 'p1';
    S.route = { view:'files' };
    S.shelfRev.p1 = 'sr-1';
    S.data.p1 = {
      id:'p1', name:'Alpha', rev:'rev-1', shelfRev:'sr-1',
      lines:[{ id:'l1', slug:'l1', status:'working', running:true, stations:[{ id:'w1', kind:'work', state:'active' }] }],
      landed:[], backlog:[], files:[], pictures:[],
    };
  `);
  await mh.eval("pollTelemetry()");
  assert.equal(mh.eval("S.shelfRev.p1"), "sr-99");
  assert.deepEqual(mainShelfChanges, ["p1"], "pollTelemetry propagates shelfRev to flOnShelfRevChange");
  assert.equal(mh.pollCalls.length, 0, "shelfRev-only telemetry tick does not trigger full poll()");
});

// ---------------------------------------------------------------------------
// 10. Work 8 P2-7: Quick Start sends saved home code folder for an unloaded multi-folder project
// ---------------------------------------------------------------------------
test("10. Quick Start sends saved home code folder for an unloaded multi-folder project", async () => {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div><div id="toast" hidden></div></body></html>');
  const posted = [];
  const loadedIds = [];
  const unrefTimeout = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; };
  const qCtx = vm.createContext({
    console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, WeakMap, Promise, RegExp, Error,
    encodeURIComponent, decodeURIComponent, setTimeout: unrefTimeout, clearTimeout, requestAnimationFrame: fn => fn(),
    window, document,
    location: { hash: "#start/multi" },
    history: { state: null, replaceState() {} },
    navigator: { platform: "MacIntel", userAgent: "Mac" },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    innerWidth: 1280, innerHeight: 800,
    ACT: {}, HOSTED: false, EMBED: false, SHEET: null,
    S: {
      cur: "p1",
      projects: [{ id: "multi", name: "Multi", code: "/repo/app-a", lastOpenedAt: 100 }],
      data: {},
      comp: {},
      route: { view: "home" },
      quickStart: true,
    },
    $: (sel, root = document) => (root || document).querySelector(sel),
    $$: (sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc: s => String(s ?? ""),
    ic: () => "",
    glyph: () => "",
    pathFor: id => `/projects/${encodeURIComponent(id)}`,
    project: id => qCtx.S.data[id || qCtx.S.cur] || null,
    comp: key => (qCtx.S.comp[key] ||= { text: "", files: [], refers: [], flags: {} }),
    homeChoice: p => (p?.id === "multi" ? { folder: "/repo/app-b" } : {}),
    projectFolders: p => (Array.isArray(p?.folders) && p.folders.length > 1 ? p.folders : null),
    homeFolder: p => {
      const all = Array.isArray(p?.folders) && p.folders.length > 1 ? p.folders : null;
      const f = p?.id === "multi" ? "/repo/app-b" : "";
      return all && all.some(x => x.path === f) ? f : "";
    },
    folderProject: (p, folder) => {
      const f = (p.folders || []).find(x => x.path === folder) || p.folders?.[0];
      return f ? { ...p, git: f.git, trunk: f.trunk, branches: f.branches || {}, folder: f.path, folderName: f.name } : p;
    },
    targetBody: (p, t) => {
      const place = t?.off ? { offMain: true } : t?.branch ? { branch: t.branch } : t?.new ? { newFrom: t.new } : {};
      const folder = !t?.off ? (t?.folder || qCtx.homeFolder(p)) : "";
      return folder ? { ...place, folder } : place;
    },
    closeMenu() {}, closeSwitcher() {}, rememberBoxes() {}, toast() {},
    withFinishedStop: l => l,
    orchPresets: () => [{ id: "auto", name: "Auto", auto: true }],
    orchChosen: () => ({ id: "auto", name: "Auto", auto: true }),
    showAtOnce: () => ({ lineId: "saving-1" }),
    switchProject: async () => {},
    saveBehind: async (_entry, _key, _took, send) => await send(),
    uploadFiles: async () => [],
    loadState: async id => {
      loadedIds.push(id);
      qCtx.S.data[id] = {
        id,
        name: "Multi",
        rev: "r1",
        folders: [
          { path: "/repo/app-a", name: "app-a", git: true, trunk: "main", branches: {} },
          { path: "/repo/app-b", name: "app-b", git: true, trunk: "main", branches: {} },
        ],
        lines: [], landed: [], backlog: [], files: [], pictures: [],
      };
      return true;
    },
    api: async (url, opts) => {
      posted.push({ url, body: opts.body });
      return { line: "new-line-multi" };
    },
  });
  qCtx.globalThis = qCtx;
  vm.runInContext(readLineScript("quick-line.js"), qCtx, { filename: "quick-line.js" });
  vm.runInContext(`
    QS.projectId = 'multi';
    QS.orchOn = true;
    QS.branchTarget = null;
    comp(QS_KEY).text = 'Fix service B';
  `, qCtx);

  await vm.runInContext("quickStartSubmit(null)", qCtx);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].body.folder, "/repo/app-b", "unloaded multi-folder project must send the user's saved home folder");
  assert.deepEqual(loadedIds, ["multi"], "loads target state to validate saved home folder when folders are not on project summary");
});

// ---------------------------------------------------------------------------
// 11. Work 8 P3-4: railLineSig reflects station-level review/todo/state changes on optimistic marks
// ---------------------------------------------------------------------------
test("11. renderRail detects optimistic Mark reviewed and Todo station changes at the same rev", () => {
  const pages = makePagesHarness();
  pages.eval(`
    S.projects = [
      { id:'p1', name:'Alpha', color:'#2563eb', lines:[], backlog:[] },
    ];
    S.cur = 'p1';
    S.route = { view:'line', line:'l1' };
    S.data.p1 = {
      id:'p1', name:'Alpha', rev:'r-same',
      lines:[{
        id:'l1', slug:'l1', title:'Work Line', status:'done', landed:true, todo:false,
        stations:[{ id:'w1', kind:'work', state:'done', reviewed:false }],
      }],
      landed:[], backlog:[], files:[], pictures:[],
    };
    var __morphCount = 0;
    const __railListEl = document.querySelector('#railList');
    const __origMorph = railMorphChildren;
    railMorphChildren = (from, to) => { if (from === __railListEl) __morphCount++; return __origMorph(from, to); };
  `);

  pages.eval("renderRail()");
  assert.equal(pages.eval("__morphCount"), 1);

  // Optimistic Mark reviewed mutates s.reviewed in place at the same rev
  pages.eval("S.data.p1.lines[0].stations[0].reviewed = true; renderRail();");
  assert.equal(pages.eval("__morphCount"), 2, "optimistic Mark reviewed must invalidate railSignature and morph rail");

  // Optimistic Todo mutates l.todo in place at the same rev
  pages.eval("S.data.p1.lines[0].todo = true; renderRail();");
  assert.equal(pages.eval("__morphCount"), 3, "optimistic Todo must invalidate railSignature and morph rail");
});

// ---------------------------------------------------------------------------
// 12. Work 8 P3-5: /telemetry 404 with code:'NOT_FOUND' (deleted project) does not disable telemetry loop
// ---------------------------------------------------------------------------
test("12. pollTelemetry does not set S.noTelemetryApi on project-missing 404 (code:NOT_FOUND), only on route-missing 404", async () => {
  let errCode = "NOT_FOUND";
  const h = makeMainHarness({
    apiImpl: async url => {
      if (url.includes("/telemetry")) {
        throw Object.assign(new Error("This project is not in PenEcho any more."), { status: 404, code: errCode });
      }
      return {};
    },
  });
  h.eval(`
    S.cur = 'p1';
    S.route = { view:'home' };
    S.noTelemetryApi = false;
    S.data.p1 = {
      id:'p1', name:'Alpha', rev:'r1',
      lines:[{ id:'l1', slug:'l1', status:'working', running:true, stations:[{ id:'w1', kind:'work', state:'active' }] }],
      landed:[], backlog:[], files:[], pictures:[],
    };
  `);

  await h.eval("pollTelemetry()");
  assert.equal(h.eval("S.noTelemetryApi"), false, "project-missing 404 (code:NOT_FOUND) must NOT disable telemetry for the session");

  // Unknown-route 404 from an old server (no NOT_FOUND code) DOES disable telemetry
  errCode = undefined;
  await h.eval("pollTelemetry()");
  assert.equal(h.eval("S.noTelemetryApi"), true, "endpoint-missing 404 without NOT_FOUND disables telemetry loop");
});

// ---------------------------------------------------------------------------
// 13. Work 13 fixes: concurrent loadAgents, rev-free railSignature, hover-intent delay + scroll cooldown
// ---------------------------------------------------------------------------
test("13. loadAgents fetches /agents and /agent-presets concurrently, railSignature ignores rev churn, and rail hover cards defer during scroll", async () => {
  // Part A: loadAgents fires /agents and /agent-presets concurrently before /agents resolves
  let resolveAgents;
  const h = makeStateHarness({
    fetchImpl: (url, _init, response) => {
      if (url.endsWith("/agents")) {
        return new Promise(resolve => {
          resolveAgents = () => resolve(response({ agents: [{ id: "claude", name: "Claude", available: true }], thisComputer: true }));
        });
      }
      if (url.endsWith("/agent-presets")) {
        return Promise.resolve(response({ presets: [{ id: "p1", agent: "claude", available: true }], default: "p1" }));
      }
      return Promise.resolve(response({}));
    },
  });
  const pending = h.eval("loadAgents()");
  await Promise.resolve();
  assert.equal(h.requests.some(r => r.url.endsWith("/agents")), true, "/agents requested");
  assert.equal(h.requests.some(r => r.url.endsWith("/agent-presets")), true, "/agent-presets requested concurrently before /agents resolved");
  resolveAgents();
  await pending;

  // Part B: railSignature ignores curProj.rev changes when rail-visible Line fields are unchanged
  const { window, document } = parseHTML('<!doctype html><html><body><div id="rail"><div id="railAccount"></div><div id="railMine"></div><div id="railList"></div></div></body></html>');
  const pagesCtx = vm.createContext({
    console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, WeakMap, Promise, RegExp, Error,
    encodeURIComponent, decodeURIComponent, setTimeout, clearTimeout,
    window, document,
    innerWidth: 1280, innerHeight: 800,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    readLists: () => ({}),
    writeLists() {},
    ACT: {},
    SEND: {},
    railChoice: {},
    lineReads: {},
    railLinePositions: {},
    projectOrders: {},
    HOSTED: null, EMBED: null, PENECHO_SHOW_COST: false,
    S: {
      cur: "p1", railTo: null, newPage: false, quickStart: false, shelfPage: false, railOpen: false,
      route: { view: "home" },
      projects: [{ id: "p1", name: "Alpha", lines: [{ id: "l1", title: "One", status: "done" }], backlog: [] }],
      data: {
        p1: {
          id: "p1", name: "Alpha", rev: "rev-A",
          lines: [{ id: "l1", title: "One", status: "done", stations: [] }],
          landed: [], backlog: [],
        },
      },
    },
    $: (sel, root = document) => (root || document).querySelector(sel),
    $$: (sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc: s => String(s ?? ""),
    ic: () => "",
    project: id => pagesCtx.S.data[id || pagesCtx.S.cur] || null,
    summaryOf: id => pagesCtx.S.projects.find(p => p.id === id) || null,
    allLines: p => [...(p.lines || []), ...(p.landed || []), ...(p.backlog || [])],
    railIsOpen: () => true,
    railLineMode: () => "all",
    railAccountHTML: () => "",
    railSettingsHTML: () => "",
    railMineHTML: () => "",
    keepRailSoon() {},
    shownState: l => l.status || "",
    canMarkReviewed: () => false,
    needsLook: () => false,
  });
  pagesCtx.globalThis = pagesCtx;
  vm.runInContext(readLineScript("pages.js"), pagesCtx, { filename: "pages.js" });
  const sig1 = vm.runInContext("railSignature()", pagesCtx);
  vm.runInContext("S.data.p1.rev = 'rev-B'", pagesCtx);
  const sig2 = vm.runInContext("railSignature()", pagesCtx);
  assert.equal(sig1, sig2, "railSignature must stay identical when only curProj.rev changes");

  // Part C: hover-intent delay + scroll cooldown prevents immediate tooltip append during scroll
  const row = document.createElement("button");
  row.className = "rail-line";
  row.dataset.tipTitle = "Tooltip Line";
  document.getElementById("railList").append(row);
  // Trigger scroll cooldown, then pointerover -> tooltip must NOT appear immediately or after short wait during cooldown
  window.dispatchEvent(new window.Event("wheel"));
  row.dispatchEvent(new window.Event("pointerover", { bubbles: true }));
  assert.equal(document.querySelector(".rail-line-card"), null, "no zero-delay tooltip append during scroll cooldown");
});

test("14. railPick and railLineSig propagate canUnreviewLine for live and summary Tasks", () => {
  const pages = makePagesHarness();
  pages.eval(`
    S.projects = [
      { id:'p1', name:'Alpha', color:'#2563eb', lines:[], backlog:[] },
      {
        id:'p2', name:'Beta', color:'#16a34a',
        lines:[
          { id:'bg-par', title:'Bg Parent', status:'done', orchestratorRef:'PE-99', unsent:true, shown:'landed', canReviewLine:false, canUnreviewLine:true },
          { id:'bg-sub', title:'Bg Subtask', status:'done', landed:true, orchestratedBy:'PE-99', shown:'landed', canReviewLine:false, canUnreviewLine:true },
          { id:'bg-notes', title:'Bg Notes', status:'notes', shown:'notes', canReviewLine:false, canUnreviewLine:false },
        ],
        backlog:[],
      },
    ];
    S.cur = 'p1';
    S.route = { view:'home' };
    S.data.p1 = {
      id:'p1', name:'Alpha', rev:'r1',
      lines:[
        {
          id:'par', slug:'par', title:'Parent', status:'done', landed:true, orchestratorRef:'PE-1',
          stations:[{ id:'w1', kind:'work', state:'done', reviewed:true }, { id:'a2', kind:'ask', state:'todo', unsent:true }],
        },
        {
          id:'sub', slug:'sub', title:'Subtask', status:'done', landed:true, orchestratedBy:'PE-1',
          stations:[{ id:'w1', kind:'work', state:'done', reviewed:true }],
        },
      ],
      landed:[], backlog:[], files:[], pictures:[],
    };
  `);

  assert.equal(pages.eval("railPick(S.projects[0]).byId.get('sub').canUnreviewLine"), true, "live reviewed Subtask has canUnreviewLine:true");
  assert.equal(pages.eval("railPick(S.projects[1]).byId.get('bg-sub').canUnreviewLine"), true, "summary reviewed Subtask has canUnreviewLine:true");
  assert.equal(pages.eval("railPick(S.projects[1]).byId.get('bg-notes').canUnreviewLine"), false, "summary notes-only Task has canUnreviewLine:false");

  const sigBefore = pages.eval("railLineSig(S.projects[1], S.projects[1].lines[1])");
  pages.eval("S.projects[1].lines[1].canUnreviewLine = false");
  const sigAfter = pages.eval("railLineSig(S.projects[1], S.projects[1].lines[1])");
  assert.notEqual(sigBefore, sigAfter, "railLineSig changes when summary canUnreviewLine flips");
});

test("SSE activity across concurrent Tasks shares a bounded refresh with trailing delivery", () => {
  const js = readLineScript("main.js");
  const listeners = {}, timers = new Map();
  let seq = 0, reads = 0, activity = 0;
  const ctx = vm.createContext({
    S:{ cur:"p" }, document:{ hidden:false },
    EventSource:class { addEventListener(k, f) { listeners[k] = f; } close() {} },
    setTimeout(fn, ms) { timers.set(++seq, { fn, ms }); return seq; },
    clearTimeout(id) { timers.delete(id); },
    shouldSkipPollActivity:() => false, pollTelemetry:() => reads++, pollActivity:() => activity++,
  });
  vm.runInContext(js.slice(js.indexOf("const POLL_MS"), js.indexOf("function routeToHash")) + "\nconnectEventBus()", ctx);
  listeners.ready();
  assert.ok(vm.runInContext("sseLastPollAt", ctx) > 0, "the first fallback window starts when SSE is ready");
  for (let i = 0; i < 40; i++) listeners.activity({ data:JSON.stringify({ projectId:"p", slug:String(i) }) });
  assert.ok(reads <= 1 && activity <= 1);
  assert.equal(timers.size, 1);
  const timer = [...timers.values()][0];
  assert.ok(timer.ms >= 350 && timer.ms <= 600);
  timer.fn();
  assert.ok(reads > 0 && reads <= 2);
  assert.equal(activity, reads);
});

test("sidebar hydrates unchanged rows and concurrent document readers share one request", async () => {
  const h = makeStateHarness({ fetchImpl:(url, init, response) => {
    if (url.includes("/doc?")) return response({ md:"Hello", mtime:1 });
    const compact = url.includes("rows=token");
    return response({ projects:[{ id:"p", rowsTag:"token", name:compact ? "new" : "old", ...(compact ? {} : { lines:[{ id:"a" }], backlog:[], landed:[] }) }] });
  } });
  await h.eval("loadProjects()");
  h.eval("S.projects[0].lines = [{id:'temporary'}]"); // adoptState replaces the visible summary.
  await h.eval("loadProjects()");
  assert.equal(h.eval("S.projects[0].name"), "new");
  assert.equal(h.eval("S.projects[0].lines[0].id"), "a");
  await h.eval("Promise.all([1,2,3].map(() => loadDoc({id:'p', files:[]}, 'works/a/work-1.md')))");
  assert.equal(h.requests.filter(r => r.url.includes("/doc?")).length, 1);
});
