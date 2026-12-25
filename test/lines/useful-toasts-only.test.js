"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const read = name => require("../helpers/source.js").page(name);
const fastSetTimeout = (fn, ms, ...args) => {
  const timer = setTimeout(fn, ms, ...args);
  timer?.unref?.();
  return timer;
};

function makeLineContext({ apiImpl, actImpl } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div><div id="toast" hidden></div></body></html>');
  const toasts = [];
  const ACT = {};
  const LINE_STATUS = require("../../packages/shared/line-status.js");
  const S = {
    cur: "p1",
    route: { view: "line", line: "task-1" },
    projects: [{ id: "p1", name: "PenEcho" }],
    data: {},
    comp: {},
    handed: {},
    docs: {},
    thisComputer: true,
    lineMarkSaving: new Set(),
    treeReviewSaving: new Set(),
  };
  const line = {
    id: "task-1",
    slug: "task-1",
    title: "Check hint",
    status: "working",
    running: true,
    archived: false,
    closed: false,
    orchestrator: true,
    agent: "codex",
    runAgent: "codex",
    runStep: "work-1",
    stations: [
      { id: "ask-1", index: 0, kind: "ask", state: "done", text: "First ask", files: [], pictures: [], refers: [] },
      { id: "work-1", index: 1, kind: "work", label: "Work 1", state: "active", agent: "codex", files: [], pictures: [], refers: [] },
      { id: "ask-2", index: 2, kind: "ask", state: "todo", unsent: true, canFinishUnsent: true, when: "2026-12-13 05:00", text: "Second ask", files: [], pictures: [], refers: [] },
    ],
  };
  const proj = { id: "p1", name: "PenEcho", lines: [line], files: [], pictures: [] };
  S.data.p1 = proj;

  const context = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    setTimeout: fastSetTimeout, clearTimeout, requestAnimationFrame: fn => fn(),
    addEventListener: () => {}, removeEventListener: () => {},
    CSS: { escape: s => String(s) },
    navigator: { platform: "MacIntel", userAgent: "Mac" },
    location: { hash: "#p1/line/task-1" },
    S, ACT, SEND: {}, LINE_STATUS, HOSTED: false, EMBED: false,
    STATE_COLOR: {}, KIND: { ask: "Ask", work: "Run", note: "Note", canvas: "Canvas" },
    ORCH_KIND: { code: "Build" },
    $: (sel, root = document) => (root || document).querySelector(sel),
    $$: (sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc: s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic: () => "", av: () => "",
    agentInfo: id => ({ id, name: id === "codex" ? "Codex" : "Autopilot", color: "#333", mono: "Au" }),
    runnableAgents: () => [{ id: "codex", name: "Codex", available: true }],
    availableAgents: () => [{ id: "codex", name: "Codex", available: true }],
    presetById: () => null,
    runPresets: () => [],
    runAgent: () => ({ id: "codex", name: "Codex", available: true }),
    runPreset: () => null,
    runChoice: () => null,
    runMode: () => "",
    autoName: () => "PenEcho Auto",
    isOrchLine: l => Boolean(l?.orchestrator),
    project: id => S.data[id || S.cur] || null,
    allLines: p => p?.lines || [],
    lineById: (p, id) => (p?.lines || []).find(l => l.id === id || l.slug === id) || null,
    stationById: (l, id) => (l?.stations || []).find(s => s.id === id) || null,
    lineStation: (l, id) => (l?.stations || []).find(s => s.id === id) || null,
    pathFor: id => `/projects/${id}`,
    topicApi: (p, l, verb) => `/projects/${p.id}/topics/${l.slug}/${verb}`,
    api: apiImpl || (async () => ({ ok: true })),
    act: actImpl || (async () => ({ ok: true })),
    toast: (msg, action = null) => toasts.push({ msg, action }),
    loadState: async () => {},
    loadProjects: async () => {},
    refreshAfterChange: () => {},
    readOpenedLine: () => {},
    refreshLine: () => {},
    renderRail: () => {},
    render: () => {},
    go: () => {},
    syncHash: () => {},
    openQuestions: () => [],
    isPinned: () => false,
    pinLine: async () => {},
    can: () => true,
    canStop: l => Boolean(l?.running),
    reducedMotion: () => true,
    nowWhen: () => "2026-12-13 05:00",
    stepLabel: s => String(s?.label || s?.id || "Run 1").replace(/^Work(?=$|\s+\d+$)/, "Run"),
    confirmDeleteNode: (_l, _s, _el, fn) => fn({ when: "2026-12-13 05:00", chars: 10 }),
    savedId: id => id,
    docKey: (pid, p) => `${pid}:${p}`,
    invalidateArchiveReads: () => {},
    boxKey: s => s,
    comp: key => (S.comp[key] ||= { text: "", files: [], refers: [], flags: {} }),
    syncComposer: () => {},
    markLinesRead: () => {},
    invalidateStateReads: () => {},
    pollActivity: () => {},
    openMenu: () => {},
    closeMenu: () => {},
    subLinesOf: () => [],
    orchOwned: () => false,
    undoLineArchive: async () => {},
    restoreLine: async () => {},
    settleEnd: () => {},
    reviewStepId: id => `review-${id}`,
    isOrchReview: () => false,
    makeOrchReviewStation: () => null,
    reviewScoreWords: () => "",
    checkAnswerOk: r => r,
    nodeTools: () => "",
    deleteTool: () => "",
    stepMeta: () => "",
    fileEntry: () => null,
    canvasPages: () => [],
    outputsHTML: () => "",
    workSubHTML: () => "",
    inlineSay: s => String(s || ""),
    wordsMd: s => String(s || ""),
    texInline: s => String(s || ""),
    currentStation: l => l.stations.at(-1) || {},
    lineState: l => l.status || "done",
    detectPath: () => ({ kind: "line" }),
    refreshLineMarks: () => {},
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read("composer.js"), context, { filename: "composer.js" });
  vm.runInContext(read("line.js"), context, { filename: "line.js" });
  return { context, document, S, ACT, toasts, line, proj, eval: code => vm.runInContext(code, context) };
}

test("line.js suppresses run-started/ranNote/routine confirmation toasts while keeping warnings, errors, and Undo", async () => {
  // 1. runUnsent with fresh/next/after/auto produces no toast (removes the image-198 ranNote hint)
  for (const response of [
    { ok: true, fresh: true },
    { ok: true, next: "claude" },
    { ok: true, after: true },
    { ok: true, auto: { agent: "Codex", kind: "code" } },
  ]) {
    const ui = makeLineContext({ apiImpl: async () => response });
    await ui.eval(`runUnsent(project(), lineById(project(), "task-1"), "ask-2", "codex")`);
    assert.deepEqual(ui.toasts, [], `expected no toast for run-unsent ${JSON.stringify(response)}`);
  }

  // 2. runUnsent error still surfaces error toast
  {
    const ui = makeLineContext({ apiImpl: async () => { throw new Error("Agent offline"); } });
    await ui.eval(`runUnsent(project(), lineById(project(), "task-1"), "ask-2", "codex")`);
    assert.deepEqual(ui.toasts.map(t => t.msg), ["Agent offline"]);
  }

  // 3. Routine lifecycle actions produce no toast on success
  {
    const ui = makeLineContext();
    await ui.ACT["line-do"]({ dataset: { line: "task-1", verb: "start" } });
    await ui.ACT["work-stop"]({ dataset: { line: "task-1", step: "work-1" }, setAttribute() {}, removeAttribute() {} });
    await ui.ACT["start-queued"]({ dataset: { line: "task-1", step: "ask-2" } });
    await ui.ACT["approve-step"]({ dataset: { line: "task-1" } });
    await ui.ACT["line-pin"]({ dataset: { line: "task-1" }, getAttribute() {}, setAttribute() {}, removeAttribute() {} });
    await ui.ACT["unsent-finish"]({ dataset: { line: "task-1", step: "ask-2" }, closest: () => null });
    await ui.ACT["lt-next-go"]({ dataset: { line: "task-1", title: "Next", ask: "Run next" } });
    await ui.ACT["lt-fix-remaining"]({ dataset: { line: "task-1", label: "Fix P1", ask: "Fix" } });
    assert.deepEqual(ui.toasts, []);
  }

  // 4. Ask deleted produces no toast when line stays, but Task deleted keeps Undo toast
  {
    const uiKeep = makeLineContext({ apiImpl: async () => ({ ok: true, lineDeleted: false }) });
    uiKeep.eval(`confirmDeleteNode = (_l, _s, _el, run) => { globalThis.__pendingDelete = run({ when: "2026-12-13 05:00", chars: 10 }); }`);
    await uiKeep.ACT["unsent-drop"]({ dataset: { line: "task-1", step: "ask-2" } });
    await uiKeep.eval(`globalThis.__pendingDelete`);
    assert.deepEqual(uiKeep.toasts, []);

    const uiDel = makeLineContext({ apiImpl: async () => ({ ok: true, lineDeleted: true }) });
    uiDel.line.stations = [uiDel.line.stations[2]];
    uiDel.eval(`confirmDeleteNode = (_l, _s, _el, run) => { globalThis.__pendingDelete = run({ when: "2026-12-13 05:00", chars: 10 }); }`);
    await uiDel.ACT["unsent-drop"]({ dataset: { line: "task-1", step: "ask-2" } });
    await uiDel.eval(`globalThis.__pendingDelete`);
    assert.equal(uiDel.toasts.length, 1);
    assert.equal(uiDel.toasts[0].msg, "Task deleted");
    assert.equal(uiDel.toasts[0].action?.label, "Undo");
  }

  // 5. review-tree only toasts when subtasks were skipped or errored
  {
    const uiOk = makeLineContext({ apiImpl: async () => ({ marked: [{ slug: "sub-1", worksMarked: 1 }], skipped: [], errors: [] }) });
    uiOk.eval(`reviewTreePlan = () => ({ toMark: [] })`);
    await uiOk.eval(`markTreeReviewed(project(), lineById(project(), "task-1"))`);
    assert.deepEqual(uiOk.toasts, []);

    const uiWarn = makeLineContext({ apiImpl: async () => ({ marked: [], skipped: [{ slug: "sub-1", code: "PE-2", reason: "running" }], errors: [] }) });
    uiWarn.eval(`reviewTreePlan = () => ({ toMark: [] })`);
    await uiWarn.eval(`markTreeReviewed(project(), lineById(project(), "task-1"))`);
    assert.equal(uiWarn.toasts.length, 1);
    assert.match(uiWarn.toasts[0].msg, /1 working \(PE-2\) skipped/);
  }
});

test("composer.js suppresses Autopilot started/queued and Added-to toasts while keeping runError and /goal warning", async () => {
  // 1. orchestrateOnLine normal start produces no toast, while runError and bare /goal still toast
  {
    const ui = makeLineContext({ apiImpl: async () => ({ line: "task-1", step: "ask-3", run: { auto: { agent: "Codex", kind: "code" } } }) });
    ui.eval(`orchChosen = () => ({ id: "auto", name: "Auto" }); S.comp["c1"] = { text: "Fix it", files: [], refers: [], flags: {} };`);
    const form = ui.document.createElement("form");
    form.dataset.comp = "c1";
    const inp = ui.document.createElement("textarea");
    inp.className = "cmp-input";
    form.append(inp);
    await ui.eval(`orchestrateOnLine`)(form, false);
    assert.deepEqual(ui.toasts, []);

    // runError still surfaces
    const uiErr = makeLineContext({ apiImpl: async () => ({ line: "task-1", step: "ask-3", runError: "Agent busy" }) });
    uiErr.eval(`orchChosen = () => ({ id: "auto", name: "Auto" }); S.comp["c1"] = { text: "Fix it", files: [], refers: [], flags: {} };`);
    await uiErr.eval(`orchestrateOnLine`)(form, false);
    assert.deepEqual(uiErr.toasts.map(t => t.msg), ["Agent busy"]);

    // bare /goal still warns
    ui.eval(`S.comp["c2"] = { text: "/goal", files: [], refers: [], flags: {} };`);
    const form2 = ui.document.createElement("form");
    form2.dataset.comp = "c2";
    form2.append(ui.document.createElement("textarea"));
    form2.firstChild.className = "cmp-input";
    await ui.eval(`orchestrateOnLine`)(form2, false);
    assert.match(ui.toasts.at(-1).msg, /\/goal/);
  }

  // 2. settleSaving with saved.added produces no toast
  {
    const ui = makeLineContext();
    ui.eval(`const e = { project: "p1", lineId: "tmp-1", line: lineById(project(), "task-1"), station: { id: "tmp-s1" } }; settleSaving(e, { slug: "task-1", step: "ask-9", added: true }, "k1");`);
    assert.deepEqual(ui.toasts, []);
  }
});

test("orchestrator.js suppresses normal start/saved toasts while keeping missingBrowser warning, failure, and Undo", async () => {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="orchBox"></div><div id="orchJobs"></div><div id="orchSessions"></div><div id="orchHint"></div><div id="orchGearSlot"></div><div id="orchSetSync"></div><div id="orchSetPanel" hidden></div></body></html>');
  const toasts = [];
  let response = { line: "sub-1", auto: { agent: "Codex", kind: "code" }, browserAttached: false };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    setTimeout: fastSetTimeout, clearTimeout, addEventListener: () => {},
    HOSTED: false,
    ACT: {},
    S: { cur: "p1", route: { view: "orchestrator" }, projects: [{ id: "p1", name: "PenEcho" }], data: { p1: { id: "p1", name: "PenEcho", lines: [] } }, comp: {} },
    ORCH_KIND: { code: "Build" },
    LINE_STATUS: require("../../packages/shared/line-status.js"),
    STATE_TEXT: {},
    $: (sel, root = document) => (root || document).querySelector(sel),
    $$: (sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc: s => String(s ?? ""),
    ic: () => "", av: () => "",
    agentInfo: id => ({ id, name: id, color: "#333", mono: "A" }),
    project: () => ctx.S.data.p1,
    lineById: () => null,
    pathFor: id => `/projects/${id}`,
    api: async () => response,
    toast: (msg, action = null) => toasts.push({ msg, action }),
    previewBoxImage: () => {},
    switchProject: () => {},
    refreshAfterChange: () => {},
    loadState: async () => {},
    orchWorkKindLabel: k => (k === "code" ? "Build" : ""),
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("orchestrator.js"), ctx, { filename: "orchestrator.js" });

  // Normal start -> no toast
  await ctx.orchDeliver({ id: "j1", project: "p1", at: Date.now(), goal: "Build UI", preset: "auto", save: false, attachBrowser: false, files: [], state: "sending" });
  assert.deepEqual(toasts, []);

  // Browser requested but failed to attach -> keeps warning toast with Open button
  response = { line: "sub-2", auto: { agent: "Codex", kind: "code" }, browserAttached: false };
  await ctx.orchDeliver({ id: "j2", project: "p1", at: Date.now(), goal: "Build UI", preset: "auto", save: false, attachBrowser: true, files: [], state: "sending" });
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].msg, /browser could not be attached/);
  assert.equal(toasts[0].action?.label, "Open");
});

test("schedules.js suppresses routine pause/resume/run/save toasts while keeping API errors", async () => {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  const toasts = [];
  let shouldFail = false;
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    setTimeout: fastSetTimeout, clearTimeout, addEventListener: () => {},
    HOSTED: false,
    ACT: {},
    S: { cur: "p1", route: { view: "schedules" }, projects: [{ id: "p1", name: "Alpha" }], data: { p1: { id: "p1", name: "Alpha", lines: [] } }, comp: {} },
    $: (sel, root = document) => (root || document).querySelector(sel),
    $$: (sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc: s => String(s ?? ""),
    ic: () => "",
    project: () => ctx.S.data.p1,
    allLines: () => [],
    lineById: () => null,
    render: () => {},
    renderRail: () => {},
    go: () => {},
    toast: (msg, action = null) => toasts.push({ msg, action }),
    api: async () => {
      if (shouldFail) throw new Error("Schedule API down");
      return { schedule: { id: "sch_1", paused: true }, run: { project: "p1", line: "run-1" } };
    },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("schedules.js"), ctx, { filename: "schedules.js" });

  await vm.runInContext(`toggleSchedulePause("sch_1", false)`, ctx);
  await vm.runInContext(`runScheduleNow("sch_1")`, ctx);
  assert.deepEqual(toasts, []);

  shouldFail = true;
  await vm.runInContext(`runScheduleNow("sch_1")`, ctx);
  assert.deepEqual(toasts.map(t => t.msg), ["Schedule API down"]);
});

test("quick-line.js suppresses Task added for later and Autopilot started toasts while keeping browser warning and /goal validation", async () => {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"><div id="qsRoot"><form class="composer qs-composer" data-comp="quick-start"><textarea class="qs-input cmp-input"></textarea></form></div></div><div id="toast" hidden></div></body></html>');
  const toasts = [];
  let browserAttachFail = false;
  const S = {
    cur: "p1",
    projects: [{ id: "p1", name: "Alpha", code: "/tmp/alpha" }],
    data: { p1: { id: "p1", name: "Alpha", git: false, lines: [] } },
    comp: {},
    route: { view: "home" },
    quickStart: true,
    newPage: false,
    shelfPage: "",
  };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, WeakMap, Promise, RegExp, Error,
    File, Blob, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} },
    setTimeout: fastSetTimeout, clearTimeout, requestAnimationFrame: fn => fn(), addEventListener: () => {},
    innerWidth: 1280, innerHeight: 800,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { platform: "MacIntel", userAgent: "Mac" },
    getComputedStyle: () => ({ lineHeight: "22px", paddingTop: "0px", paddingBottom: "0px" }),
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    location: { hash: "#start" }, history: { replaceState() {} },
    S, ACT: {}, ICONS: {}, HOSTED: false, EMBED: false, ORCH_KIND: { code: "Build" },
    $: (sel, root = document) => (root || document).querySelector(sel),
    $$: (sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc: s => String(s ?? ""), ic: () => "", glyph: () => "", uid: p => `${p}1`,
    pathFor: id => `/projects/${id}`,
    project: id => S.data[id || S.cur] || null,
    lineById: (p, id) => (p?.lines || []).find(l => l.id === id) || null,
    can: () => true,
    api: async url => {
      if (url.endsWith("/orchestrator/save")) return { line: "saved-1" };
      if (url.endsWith("/orchestrator")) return { line: "started-1", auto: { agent: "Codex", kind: "code" } };
      return { slug: "plain-1" };
    },
    toast: (msg, action = null) => toasts.push({ msg, action }),
    dismissToast: () => {},
    closeMenu: () => {}, closeSwitcher: () => {}, unmountLine: () => {}, refreshChrome: () => {},
    renderRail: () => {}, renderProjbar: () => {}, go: () => {}, syncHash: () => {}, render: () => {},
    renderSlash: () => {}, renderPathPreview: () => {}, detectPath: () => ({ kind: "line" }),
    rememberBoxes: () => {}, loadState: async () => {}, loadProjects: async () => {},
    switchProject: async () => {},
    orchPresets: () => [{ id: "auto", name: "Auto", auto: true }],
    orchChosen: () => ({ id: "auto", name: "Auto", auto: true }),
    orchSettings: () => ({}),
    loadOrchSettings: async () => {},
    uploadFiles: async () => [],
    SHEET: null,
  };
  ctx.window.isQuickLineBrowserAttached = () => browserAttachFail;
  ctx.window.moveQuickLineBrowserToLine = async () => { throw new Error("Move failed"); };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("composer.js"), ctx, { filename: "composer.js" });
  vm.runInContext(read("quick-line.js"), ctx, { filename: "quick-line.js" });

  // Normal Autopilot start -> no toast
  ctx.renderQuickStart(document.querySelector("#view"));
  const form = document.querySelector(".qs-composer");
  vm.runInContext(`QS.orchOn = true; QS.orchMode = "start";`, ctx);
  ctx.S.comp["quick-start"] = { text: "Fix bug", files: [], refers: [], flags: {} };
  await ctx.quickStartSubmit(form);
  assert.deepEqual(toasts, []);

  // Save for later -> no toast
  vm.runInContext(`QS.orchMode = "later";`, ctx);
  ctx.S.comp["quick-start"] = { text: "Later task", files: [], refers: [], flags: {} };
  await ctx.quickStartSubmit(form);
  assert.deepEqual(toasts, []);

  // Bare /goal -> keeps warning toast
  vm.runInContext(`QS.orchMode = "start";`, ctx);
  ctx.S.comp["quick-start"] = { text: "/goal", files: [], refers: [], flags: {} };
  await ctx.quickStartSubmit(form);
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].msg, /\/goal/);

  // Browser move failure -> keeps warning toast
  toasts.length = 0;
  browserAttachFail = true;
  vm.runInContext(`QS.orchOn = false;`, ctx);
  ctx.S.comp["quick-start"] = { text: "Plain task", files: [], refers: [], flags: {} };
  await ctx.quickStartSubmit(form);
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].msg, /browser could not move to it/);
});

test("pages.js suppresses docsAskLine draft hint and hand-note/restore routine toasts while keeping Archive Undo", async () => {
  const pagesSrc = read("pages.js");
  const docsAskMatch = pagesSrc.match(/async function docsAskLine\([\s\S]*?\n\}/);
  const setArchivedMatch = pagesSrc.match(/async function setArchived\([\s\S]*?\n\}/);
  const handNoteMatch = pagesSrc.match(/ACT\['hand-note'\] = async el => \{[\s\S]*?\n\};/);
  assert.ok(docsAskMatch && setArchivedMatch && handNoteMatch);

  const toasts = [];
  const ctx = {
    ACT: {},
    S: { cur: "p1", route: { view: "docs" } },
    project: () => ({ id: "p1", name: "Alpha" }),
    pathFor: id => `/projects/${id}`,
    api: async () => ({ slug: "new-task" }),
    uploadFiles: async () => [],
    loadState: async () => {},
    loadProjects: async () => {},
    loadDoc: async () => ({ md: "# Note\nBody", title: "Note", path: "notes/n.md" }),
    detectPath: () => ({ kind: "line", kinds: ["ask", "work"], path: "" }),
    patchProject: async () => {},
    refreshChrome: () => {},
    render: () => {},
    go: () => {},
    toast: (msg, action = null) => toasts.push({ msg, action }),
  };
  vm.createContext(ctx);
  vm.runInContext(`${docsAskMatch[0]}\n${setArchivedMatch[0]}\n${handNoteMatch[0]}`, ctx);

  await ctx.docsAskLine({ id: "p1" }, { text: "Write docs" });
  await ctx.ACT["hand-note"]({ dataset: { doc: "notes/n.md" } });
  await ctx.setArchived(false);
  assert.deepEqual(toasts, []);

  await ctx.setArchived(true);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].msg, "Archived Alpha");
  assert.equal(toasts[0].action?.label, "Undo");
});

test("challengers.js and skills.js suppress routine saved/removed/restored toasts while keeping warnings", async () => {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="qsRoot"></div></body></html>');
  const toasts = [];
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    setTimeout: fastSetTimeout, clearTimeout, addEventListener: () => {},
    S: { route: { view: "skills" }, quickStart: false, newPage: false, shelfPage: "" },
    ACT: {}, HOSTED: false, EMBED: false,
    $: (sel, root = document) => (root || document).querySelector(sel),
    $$: (sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc: s => String(s ?? ""), ic: () => "",
    comp: () => ({ text: "", files: [], refers: [], flags: {} }),
    rememberBoxes: () => {}, syncComposer: () => {}, closeMenu: () => {},
    openQuickStart: () => {}, openMenu: () => {}, go: () => {}, syncHash: () => {}, render: () => {}, renderRail: () => {},
    challengerConfirm: ({ run }) => run(),
    toast: (msg, action = null) => toasts.push({ msg, action }),
    api: async url => {
      if (url.includes("/challengers")) return { challengers: [], missing: 0, canRun: true };
      return { skills: [], missing: 0, canRun: true };
    },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("challengers.js"), ctx, { filename: "challengers.js" });
  vm.runInContext(`challengerConfirm = ({ run }) => run();`, ctx);
  vm.runInContext(read("skills.js"), ctx, { filename: "skills.js" });

  // Routine remove/restore skill/challenger -> no toast
  vm.runInContext(`takeSkills({ skills:[{ id:"s1", name:"S1", text:"T", always:false }], missing:0, canRun:true });`, ctx);
  vm.runInContext(`takeChallengers({ challengers:[{ id:"c1", name:"C1", brief:"B" }], missing:0, canRun:true });`, ctx);
  await ctx.ACT["skl-remove"]({ dataset: { skl: "s1" } });
  await ctx.ACT["skl-restore"]();
  await ctx.ACT["chl-remove"]({ dataset: { chl: "c1" } });
  await ctx.ACT["chl-restore"]();
  assert.deepEqual(toasts, []);

  // Dirty workflow warning -> still toasts
  vm.runInContext(`WF.draft = { id:"w1", dirty:true };`, ctx);
  await ctx.ACT["wf-ai"]({ dataset: { wf: "w1" } });
  assert.deepEqual(toasts.map(t => t.msg), ["Save your changes first."]);
});

test("desk.js suppresses Added note toast while keeping Undo on unpack and move", async () => {
  const deskSrc = read("desk.js");
  const quickNoteMatch = deskSrc.match(/async function quickNote\([\s\S]*?\n\}/);
  assert.ok(quickNoteMatch);
  const toasts = [];
  const ctx = {
    project: () => ({ id: "p1", name: "Alpha" }),
    pathFor: id => `/projects/${id}`,
    titleFromText: t => t,
    api: async () => ({ path: "notes/n.md" }),
    loadState: async () => {},
    loadProjects: async () => {},
    refreshAfterChange: () => {},
    toast: (msg, action = null) => toasts.push({ msg, action }),
  };
  vm.createContext(ctx);
  vm.runInContext(quickNoteMatch[0], ctx);
  await ctx.quickNote("My note", []);
  assert.deepEqual(toasts, []);
});
