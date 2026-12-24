"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");
const F = require("../../modules/projects/format.js");
const { Service } = require("../../modules/lines/service.js");
const LINE_STATUS = require("../../packages/shared/line-status.js");

function makeTempProject() {
  const base = path.join(__dirname, "../../.tmp-test-run");
  fs.mkdirSync(base, { recursive: true });
  const root = fs.mkdtempSync(path.join(base, "task-detail-sync-"));
  const stateDir = path.join(root, "state");
  const docsPath = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(docsPath, { recursive: true });
  const agents = {
    available: () => [{ id: "antigravity", available: true }],
    get: id => ({ id, available: true }),
  };
  const service = new Service({ directory: stateDir, agents, autoWatch: false });
  const project = service.store.create({ name: "Sync Demo", docsPath });
  return {
    root,
    project,
    service,
    cleanup: () => {
      try { service.close?.(); } catch {}
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

function loadStateSandbox(extra = {}) {
  const code = require("../helpers/source.js").source("apps/web/lines/state.js");
  const ctx = {
    console,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Promise,
    Array,
    Object,
    Number,
    String,
    Boolean,
    RegExp,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    addEventListener: () => {},
    S: { data: {}, projects: [], telemetry: {}, shelfRev: {}, route: { view: "line" }, cur: "p1" },
    LINE_STATUS,
    HOSTED: false,
    allLines: p => [...(p.lines || []), ...(p.landed || []), ...(p.backlog || [])],
    lineById: (p, id) => [...(p.lines || []), ...(p.landed || []), ...(p.backlog || [])].find(l => l.id === id || l.slug === id) || null,
    pathFor: pid => `/projects/${pid}`,
    fillLight: () => {},
    withFinishedStop: () => {},
    settleEnd: () => {},
    keepWants: () => {},
    savingLines: () => new Set(),
    listsFiles: () => false,
    noteShelfRev: () => {},
    api: async () => ({}),
    ...extra,
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: "state.js" });
  if (extra.api) ctx.api = extra.api;
  ctx.S = vm.runInContext("S", ctx);
  return ctx;
}

test("server memoryKey, keptLines, openLineView, and telemetryOf reflect workflowChoosing -> workflowMarker changes immediately", async () => {
  const ctx = makeTempProject();
  try {
    const { project, service } = ctx;
    const { slug } = await service.createTopic(project, {
      text: "Remove default template design",
      title: "Remove default template design",
      kinds: ["ask", "work"],
      agent: "antigravity",
      start: false,
    });
    const key = service.key(project, slug);
    const run = {
      stepId: "work-1",
      agent: "antigravity",
      started: Date.now() - 5000,
      heardAt: Date.now() - 1000,
      now: "Thinking",
      workflowChoosing: true,
      workflowMarker: null,
      onCanvas: false,
    };
    service.runs.set(key, run);

    // 1. Initial openLineView & telemetryOf show workflowChoosing = active on the opened line only
    const firstKey = service.memoryKey(project);
    const open1 = await service.openLineView(project, slug);
    assert.deepEqual(open1.line.workflowChoosing, { workId: "work-1" });
    const tel1 = service.telemetryOf(project, { line: slug });
    const telRun1 = tel1.runs.find(r => r.slug === slug);
    assert.ok(telRun1, "telemetry includes active run");
    assert.equal("choosing" in telRun1, false, "project-wide telemetry runs omit choosing to avoid background syncs");
    assert.equal(tel1.line?.choosing, true, "visible line telemetry reports choosing=true");
    assert.equal(tel1.line?.choosingStepId, "work-1");

    // 2. Agent picks "none" in memory without touching the line markdown file
    run.workflowMarker = { id: "none", guess: true, raw: '<!-- penecho: workflow="none" -->' };

    const secondKey = service.memoryKey(project);
    assert.notEqual(secondKey, firstKey, "memoryKey must change when workflowMarker is set");

    const telSame = service.telemetryOf(project, { since: tel1.seq, line: slug });
    assert.equal(telSame.same, true, "choosing change alone does not invalidate project-wide telemetry seq");
    assert.equal(telSame.lineChoosing, false, "same=true telemetry still reports cleared choosing for the visible line");

    const open2 = await service.openLineView(project, slug);
    assert.equal(open2.line.workflowChoosing, undefined, "workflowChoosing must clear immediately on openLineView");
    assert.equal(open2.line.workflowNone?.by, "agent");

    const tel2 = service.telemetryOf(project, { line: slug });
    assert.equal(tel2.line?.choosing, false, "visible line telemetry reports choosing=false once workflowMarker is set");
  } finally {
    ctx.cleanup();
  }
});

test("background task workflow choosing triggers zero /state or /open refreshes; visible task uses only /open", async () => {
  const ctx = makeTempProject();
  try {
    const { project, service } = ctx;
    const { slug: slugA } = await service.createTopic(project, {
      text: "Visible task A",
      title: "Visible task A",
      kinds: ["ask", "work"],
      agent: "antigravity",
      start: false,
    });
    const { slug: slugB } = await service.createTopic(project, {
      text: "Background task B",
      title: "Background task B",
      kinds: ["ask", "work"],
      agent: "antigravity",
      start: false,
    });
    const startedA = Date.now() - 12000;
    const startedB = Date.now() - 8000;
    const runA = {
      stepId: "work-1",
      agent: "antigravity",
      started: startedA,
      heardAt: startedA + 1000,
      now: "Thinking",
      workflowChoosing: true,
      workflowMarker: null,
      onCanvas: false,
    };
    const runB = {
      stepId: "work-1",
      agent: "antigravity",
      started: startedB,
      heardAt: startedB + 1000,
      now: "Starting",
      workflowChoosing: false,
      workflowMarker: null,
      onCanvas: false,
    };
    service.runs.set(service.key(project, slugA), runA);
    service.runs.set(service.key(project, slugB), runB);

    const warmState = service.stateOf(project);
    const stateCtx = loadStateSandbox();
    const lineA = {
      id: slugA,
      slug: slugA,
      running: true,
      workflowChoosing: { workId: "work-1" },
      stations: [{ id: "work-1", kind: "work", state: "active", agent: "antigravity" }],
    };
    const lineB = {
      id: slugB,
      slug: slugB,
      running: true,
      stations: [{ id: "work-1", kind: "work", state: "active", agent: "antigravity", startedAt: startedB }],
    };
    const proj = { id: project.id, rev: warmState.rev, openLines: [slugB, slugA], lines: [lineA, lineB], landed: [], backlog: [] };
    stateCtx.S.data[project.id] = proj;
    stateCtx.S.cur = project.id;
    stateCtx.S.route = { view: "line", line: slugA };

    const mainSrc = require("../helpers/source.js").source("apps/web/lines/main.js");
    const pollTelMatch = mainSrc.match(/let telemetryBusy = false;\nconst telemetrySeq = new Map\(\);\nconst telemetryChoosingSynced = new Map\(\);[\s\S]*?\nasync function pollTelemetry\(\) \{[\s\S]*?\n\}/);
    assert.ok(pollTelMatch, "pollTelemetry block found in main.js");

    let pollCalls = 0;
    const openCalls = [];
    let refreshed = 0;
    const mainCtx = {
      Date,
      Map,
      Set,
      Number,
      String,
      Boolean,
      encodeURIComponent,
      S: stateCtx.S,
      HOSTED: false,
      EMBED: null,
      TELEMETRY_MS: 1500,
      document: { hidden: false },
      underCanvas: () => false,
      penBusy: () => false,
      project: id => stateCtx.S.data[id || stateCtx.S.cur],
      allLines: p => [...(p.lines || []), ...(p.landed || []), ...(p.backlog || [])],
      lineById: (p, id) => [...(p.lines || []), ...(p.landed || []), ...(p.backlog || [])].find(l => l.id === id || l.slug === id) || null,
      pathFor: pid => `/projects/${pid}`,
      activityOf: () => null,
      isSaving: () => false,
      applyTelemetry: (pid, snap) => stateCtx.applyTelemetry(pid, snap),
      applyLineTelemetry: () => {},
      paintTelemetryLabels: () => {},
      refreshAfterChange: () => { refreshed++; },
      poll: async () => { pollCalls++; },
      openLineFast: async (_p, id) => {
        openCalls.push(id);
        if (id === slugA) delete lineA.workflowChoosing;
        return true;
      },
      api: async url => {
        const u = new URL(url, "http://local");
        return service.telemetryOf(project, {
          since: Number(u.searchParams.get("since")) || 0,
          line: u.searchParams.get("line") || "",
          after: Number(u.searchParams.get("after")) || 0,
          tail: Number(u.searchParams.get("tail")) || 200,
        });
      },
    };
    vm.createContext(mainCtx);
    vm.runInContext(pollTelMatch[0], mainCtx, { filename: "pollTelemetry" });

    // Initial baseline poll while task A is still choosing: backfills startedAt, no /state or /open calls
    await mainCtx.pollTelemetry();
    assert.equal(lineA.stations[0].startedAt, startedA, "backfills missing active station startedAt");
    assert.equal(lineA.runStarted, startedA);
    assert.equal(pollCalls, 0);
    assert.deepEqual(openCalls, []);

    // Background task B enters choosing, changes now text, then clears choosing -> ZERO /state and ZERO /open calls
    runB.workflowChoosing = true;
    await mainCtx.pollTelemetry();
    runB.now = "Reading files";
    await mainCtx.pollTelemetry();
    runB.workflowMarker = { id: "none", guess: true, raw: '<!-- penecho: workflow="none" -->' };
    await mainCtx.pollTelemetry();
    assert.equal(pollCalls, 0, "background task B workflow changes must never trigger /state poll()");
    assert.deepEqual(openCalls, [], "background task B workflow changes must never trigger /open");

    // Visible task A finishes choosing -> triggers ONLY task A's /open (never /state poll())
    runA.workflowMarker = { id: "none", guess: true, raw: '<!-- penecho: workflow="none" -->' };
    await mainCtx.pollTelemetry();
    await new Promise(r => setImmediate(r));
    assert.equal(pollCalls, 0, "visible task A choosing transition must use /open instead of /state poll()");
    assert.deepEqual(openCalls, [slugA], "visible task A choosing transition syncs only task A via /open");
    assert.equal(refreshed, 1, "UI refreshes once after visible task A /open finishes");

    // Subsequent poll after task A cleared workflowChoosing must not loop
    await mainCtx.pollTelemetry();
    await new Promise(r => setImmediate(r));
    assert.equal(pollCalls, 0);
    assert.deepEqual(openCalls, [slugA]);
  } finally {
    ctx.cleanup();
  }
});

test("openLineFast deduplicates concurrent requests and readLineFiles syncs already-open lines on open", async () => {
  let apiCalls = 0;
  let resolveFetch;
  const ctx = loadStateSandbox({
    api: () => {
      apiCalls++;
      return new Promise(resolve => { resolveFetch = resolve; });
    },
  });
  const p = {
    id: "p1",
    rev: "r1",
    partial: "light",
    everyLine: false,
    openLines: ["t1"],
    lines: [{ id: "t1", slug: "t1", running: true, workflowChoosing: { workId: "work-1" }, stations: [] }],
    landed: [],
    backlog: [],
    files: [],
  };
  ctx.S.data.p1 = p;

  const p1 = ctx.openLineFast(p, "t1");
  const p2 = ctx.openLineFast(p, "t1");
  assert.equal(apiCalls, 1, "concurrent openLineFast calls for same line share one request");
  resolveFetch({
    rev: "r2",
    line: { id: "t1", slug: "t1", running: true, stations: [{ id: "work-1", kind: "work", state: "active", startedAt: Date.now() - 4000 }] },
    lineFiles: [],
  });
  const [ok1, ok2] = await Promise.all([p1, p2]);
  assert.equal(ok1, true);
  assert.equal(ok2, true);
  assert.equal(p.lines[0].workflowChoosing, undefined, "applyOpenedLine replaced stale line");

  // Verify main.js readLineFiles invokes openLineFast even when id is already in openLines
  const mainSrc = require("../helpers/source.js").source("apps/web/lines/main.js");
  const fnMatch = mainSrc.match(/let filesSoon = 0;\nfunction readLineFiles[\s\S]*?\n\}/);
  assert.ok(fnMatch, "readLineFiles definition found in main.js");
  let syncedId = "";
  let refreshed = 0;
  const mainCtx = {
    S: { cur: "p1", route: { view: "line", line: "t1" }, noViews: false, noLineOpenApi: false, newPage: false, shelfPage: false },
    HOSTED: false,
    document: { hidden: false },
    missedFiles: new Set(),
    clearTimeout,
    setTimeout,
    project: () => p,
    listsFiles: () => false,
    isSaving: () => false,
    refreshAfterChange: () => { refreshed++; },
    openLineFast: async (_p, id) => { syncedId = id; return true; },
    readLines: async () => { throw new Error("should not call readLines when already in openLines"); },
  };
  vm.createContext(mainCtx);
  vm.runInContext(fnMatch[0], mainCtx, { filename: "readLineFiles" });
  mainCtx.readLineFiles(p, "t1");
  await new Promise(r => setImmediate(r));
  assert.equal(syncedId, "t1", "readLineFiles quickly syncs already-open line via openLineFast");
  assert.equal(refreshed, 1, "readLineFiles refreshes UI after sync applies changes");
});

test("tickLineElapsed updates live run, workflow step, and panel elapsed times in place without repainting", () => {
  const lineSrc = require("../helpers/source.js").source("apps/web/lines/line.js");
  const dom = parseHTML(`<!doctype html><html><body>
    <div id="linePage">
      <div id="lpTasks">
        <button class="ln-tm-hit ln-tm" data-started="100000" data-tm-fmt="run">0m 01s</button>
        <span class="lt-lrow-tm ln-tm" data-started="100000" data-tm-fmt="wf">0m 01s</span>
      </div>
      <div id="lppRows">
        <time class="at-time" data-started="100000">1s</time>
      </div>
    </div>
  </body></html>`);
  let now = 105_000;
  const FakeDate = class extends Date {
    static now() { return now; }
  };
  const elapsedMatch = lineSrc.match(/const elapsed = started => [^\n]+;/);
  const wfFmtMatch = lineSrc.match(/function wfFormatDuration\(ms, fallback = ''\) \{[\s\S]*?\n\}/);
  const runFmtMatch = lineSrc.match(/function runStartedMs\(s, l = null, p = null\) \{[\s\S]*?\nfunction formatRunElapsed\(s, l = null, p = null\) \{[\s\S]*?\n\}/);
  const tickMatch = lineSrc.match(/let lineElapsedTimer = 0;\nfunction tickLineElapsed\(\) \{[\s\S]*?\nfunction stopLineElapsedTimer\(\) \{[\s\S]*?\n\}/);
  assert.ok(elapsedMatch && wfFmtMatch && runFmtMatch && tickMatch, "elapsed helpers found in line.js");

  const ctx = {
    Date: FakeDate,
    Math,
    Number,
    String,
    setInterval,
    clearInterval,
    document: dom.window.document,
    S: { route: { view: "line", line: "t1" } },
    $: (sel, root = dom.window.document) => root.querySelector(sel),
    $$: (sel, root = dom.window.document) => [...root.querySelectorAll(sel)],
  };
  vm.createContext(ctx);
  vm.runInContext([elapsedMatch[0], wfFmtMatch[0], runFmtMatch[0], tickMatch[0]].join("\n"), ctx, { filename: "line-elapsed" });

  ctx.tickLineElapsed();
  assert.equal(dom.window.document.querySelector(".ln-tm-hit").textContent, "0m 05s");
  assert.equal(dom.window.document.querySelector(".lt-lrow-tm").textContent, "0m 05s");
  assert.equal(dom.window.document.querySelector(".at-time").textContent, "5s");

  // Advance clock past 1 minute
  now = 175_000;
  ctx.tickLineElapsed();
  assert.equal(dom.window.document.querySelector(".ln-tm-hit").textContent, "1m 15s");
  assert.equal(dom.window.document.querySelector(".lt-lrow-tm").textContent, "1m 15s");
  assert.equal(dom.window.document.querySelector(".at-time").textContent, "1m 15s");

  // Verify runStartedMs falls back to line.runStarted when station.startedAt is missing
  assert.equal(ctx.formatRunElapsed({ state: "active" }, { running: true, runStarted: 100_000 }), "1m 15s");
});

test("openLineView({ fast:true }) returns settled workflow or workflowNone without rebuilding full project state", async () => {
  const ctx = makeTempProject();
  try {
    const { service, project } = ctx;
    const WorkflowRun = require("../../modules/workflows/workflow-run.js");

    // Seed two tasks: one will settle to a workflow, the other to "none"
    const tWf = await service.createTopic(project, { text: "Fix login timeout bug", agent: "antigravity", start: false });
    const tNone = await service.createTopic(project, { text: "Quick question", agent: "antigravity", start: false });
    const slugWf = tWf.slug;
    const slugNone = tNone.slug;
    for (const slug of [slugWf, slugNone]) {
      const md = service.readDoc(project, slug);
      service.writeDoc(project, slug, F.setFront(md, { status: "working" }));
    }

    // Warm project state once while both are still choosing
    const heldWf = { stepId: "work-1", agent: "antigravity", started: Date.now(), now: "Starting", reserved: true, workflowChoosing: true, onCanvas: false, place: { project, slug: slugWf } };
    const heldNone = { stepId: "work-1", agent: "antigravity", started: Date.now(), now: "Starting", reserved: true, workflowChoosing: true, onCanvas: false, place: { project, slug: slugNone } };
    service.startingWorks.set(`${service.key(project, slugWf)}:work-1`, heldWf);
    service.startingWorks.set(`${service.key(project, slugNone)}:work-1`, heldNone);
    service.stateOf(project);

    // Spy on cachedStateAsync / makeStateAsync — fast single-line open must NOT rebuild the whole project!
    let fullRebuildCalls = 0;
    const origCached = service.cachedStateAsync.bind(service);
    service.cachedStateAsync = async (...args) => { fullRebuildCalls++; return origCached(...args); };

    // 1. Settle tWf to a real workflow and invalidate project state via service.sync()
    const docWf = F.parseLine(service.readDoc(project, slugWf));
    const stepWf = docWf.steps.find(F.AGENT_LIKE);
    const wfRec = service.workflows.get("small-bug-fix");
    assert.ok(wfRec?.valid, "small-bug-fix workflow exists");
    const startedRun = WorkflowRun.startChosen(service, project, slugWf, stepWf, wfRec, null, {});
    heldWf.workflowChoosing = false;
    heldWf.workflowMarker = { id: wfRec.id, skip: [], raw: `<!-- penecho: workflow="${wfRec.id}" -->`, soft: true };
    heldWf.workflowRun = startedRun;
    service.sync(project);

    const openedWf = await service.openLineView(project, slugWf, { fast: true });
    assert.equal(fullRebuildCalls, 0, "fast single-line open must not trigger full project state rebuild");
    assert.equal(openedWf.fast, true);
    assert.equal(openedWf.line.workflowChoosing, undefined, "workflowChoosing cleared immediately");
    assert.equal(openedWf.line.workflow?.id, "small-bug-fix", "chosen workflow present immediately");

    // 2. Settle tNone to "none" and invalidate project state via service.sync()
    const docNone = F.parseLine(service.readDoc(project, slugNone));
    const stepNone = docNone.steps.find(F.AGENT_LIKE);
    WorkflowRun.startChosen(service, project, slugNone, stepNone, null, null, {});
    heldNone.workflowChoosing = false;
    heldNone.workflowMarker = { id: "none", skip: [], raw: '<!-- penecho: workflow="none" -->' };
    service.sync(project);

    const openedNone = await service.openLineView(project, slugNone, { fast: true });
    assert.equal(fullRebuildCalls, 0, "fast single-line open for none must not trigger full project state rebuild");
    assert.equal(openedNone.line.workflowChoosing, undefined, "workflowChoosing cleared immediately for none");
    assert.equal(openedNone.line.workflowNone?.by, "agent", "workflowNone present immediately");
  } finally {
    ctx.cleanup();
  }
});

test("emitWorkflowSync publishes immediate (non-coalesced) line-updated event and client syncVisibleLineWorkflow only syncs the open Task Detail page", async () => {
  const { createEventBus } = require("../../packages/platform/event-bus.js");
  const ctx = makeTempProject();
  try {
    const { service, project } = ctx;
    const bus = createEventBus({ heartbeatMs: 0, coalesceMs: 500 });
    service.eventBus = bus;
    const frames = [];
    const fakeRes = {
      writeHead() {},
      flushHeaders() {},
      write(chunk) { frames.push(String(chunk)); },
      end() {},
      on() {},
      off() {},
    };
    bus.attach({ on() {}, off() {} }, fakeRes, { projectId: project.id });
    frames.length = 0; // discard ready frame

    // Immediate emit must deliver synchronously (0ms), bypassing the 500ms coalesce window
    service.emitWorkflowSync(project, "task-a", { stepId: "work-1", workflow: "small-bug-fix" });
    assert.equal(frames.length, 1, "workflowSync event delivered immediately without coalescing delay");
    assert.match(frames[0], /event: line-updated/);
    assert.match(frames[0], /"workflowSync":true/);
    assert.match(frames[0], /"slug":"task-a"/);
    bus.close();

    // Verify client syncVisibleLineWorkflow ONLY fetches when viewing that exact Task Detail page
    const mainSrc = require("../helpers/source.js").source("apps/web/lines/main.js");
    const fnMatch = mainSrc.match(/function syncVisibleLineWorkflow\(pid, slug\) \{[\s\S]*?\n\}/);
    assert.ok(fnMatch, "syncVisibleLineWorkflow found in main.js");

    const calls = [];
    let refreshed = 0;
    const proj = { id: "p1", lines: [{ id: "task-a", slug: "task-a" }, { id: "task-b", slug: "task-b" }], landed: [], backlog: [] };
    const S = { cur: "p1", route: { view: "home" }, newPage: false, quickStart: false, shelfPage: false, noLineOpenApi: false };
    const mainCtx = {
      S,
      HOSTED: false,
      EMBED: null,
      document: { hidden: false },
      underCanvas: () => false,
      project: id => (id === "p1" ? proj : null),
      lineById: (p, id) => p.lines.find(l => l.id === id || l.slug === id) || null,
      savedId: id => id,
      isSaving: () => false,
      refreshAfterChange: () => { refreshed++; },
      openLineFast: async (_p, slug, opts) => { calls.push({ slug, opts }); return true; },
    };
    vm.createContext(mainCtx);
    vm.runInContext(fnMatch[0], mainCtx, { filename: "syncVisibleLineWorkflow" });

    // On Home -> no-op
    assert.equal(mainCtx.syncVisibleLineWorkflow("p1", "task-a"), false);
    assert.equal(calls.length, 0);

    // Viewing Task B -> event for Task A is a no-op
    S.route = { view: "line", line: "task-b" };
    assert.equal(mainCtx.syncVisibleLineWorkflow("p1", "task-a"), false);
    assert.equal(calls.length, 0);

    // Viewing Task A -> immediately triggers fast+fresh single-line open and refreshes UI
    S.route = { view: "line", line: "task-a" };
    assert.equal(mainCtx.syncVisibleLineWorkflow("p1", "task-a"), true);
    await new Promise(r => setImmediate(r));
    assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ slug: "task-a", opts: { fast: true, fresh: true } }]);
    assert.equal(refreshed, 1);
  } finally {
    ctx.cleanup();
  }
});

test("stale loadState never reverts a newer openLineFast workflow update, fresh:true bypasses stale in-flight /open, and Grill fast-pass settles SAVING", async () => {
  let fetchIndex = 0;
  const resolvers = [];
  const urls = [];
  const ctx = loadStateSandbox({
    WeakMap,
    decodeURIComponent,
    EMBED: null,
    SAVING: [],
    STARTING: new Map(),
    lineMarks: new Map(),
    treeMarks: new Map(),
    isWork: LINE_STATUS.isWork,
    isEnd: LINE_STATUS.isEnd,
    isYours: LINE_STATUS.isYours,
    canReview: LINE_STATUS.canReview,
    renderRail: () => {},
    refreshAfterChange: () => {},
    api: url => {
      urls.push(url);
      const idx = fetchIndex++;
      return new Promise(resolve => { resolvers[idx] = resolve; });
    },
  });
  ctx.S.projects = [{ id: "p1", name: "Demo" }];
  const p = {
    id: "p1",
    rev: "r1",
    partial: "light",
    everyLine: false,
    openLines: ["t1"],
    lines: [{ id: "t1", slug: "t1", running: true, workflowChoosing: { workId: "work-1" }, stations: [{ id: "work-1", kind: "work", state: "active" }] }],
    landed: [],
    backlog: [],
    files: [],
  };
  ctx.S.data.p1 = p;
  ctx.S.cur = "p1";
  ctx.S.route = { view: "line", line: "t1" };

  // 1. Start a slow /state poll (request #1) BEFORE workflow settles
  const slowState = ctx.loadState("p1", { force: true });
  // 2. Start an earlier /open (request #2), then workflow settles and triggers fresh fast /open (request #3)
  const staleOpen = ctx.openLineFast(p, "t1");
  const freshOpen = ctx.openLineFast(p, "t1", { fast: true, fresh: true });
  assert.equal(urls.length, 3, "fresh:true started a new /open?fast=1 request instead of reusing stale in-flight /open");
  assert.match(urls[2], /\/lines\/t1\/open\?fast=1$/);

  // Fresh fast /open resolves FIRST with the chosen workflow
  resolvers[2]({
    rev: "",
    fast: true,
    line: { id: "t1", slug: "t1", running: true, workflow: { id: "small-bug-fix", state: "running", steps: [{ id: "fix", workId: "work-1", state: "running" }] }, stations: [{ id: "work-1", kind: "work", state: "active" }] },
    lineFiles: [],
  });
  assert.equal(await freshOpen, true);
  assert.equal(ctx.S.data.p1.lines[0].workflow?.id, "small-bug-fix");
  assert.equal(ctx.S.data.p1.lines[0].workflowChoosing, undefined);

  // Stale /open resolves late -> ignored
  resolvers[1]({
    rev: "r1",
    line: { id: "t1", slug: "t1", running: true, workflowChoosing: { workId: "work-1" }, stations: [{ id: "work-1", kind: "work", state: "active" }] },
    lineFiles: [],
  });
  assert.equal(await staleOpen, false);
  assert.equal(ctx.S.data.p1.lines[0].workflow?.id, "small-bug-fix");

  // Slow /state from request #1 resolves late with stale workflowChoosing -> MUST NOT revert t1!
  resolvers[0]({
    format: 2,
    project: { id: "p1", name: "Demo" },
    rev: "r1",
    view: "light",
    full: ["t1"],
    lines: [{ id: "t1", slug: "t1", running: true, workflowChoosing: { workId: "work-1" }, stations: [{ id: "work-1", kind: "work", state: "active" }] }],
    landed: [],
    backlog: [],
    files: [],
  });
  await slowState;
  assert.equal(ctx.S.data.p1.lines[0].workflow?.id, "small-bug-fix", "stale /state must preserve newer fast-opened workflow");
  assert.equal(ctx.S.data.p1.lines[0].workflowChoosing, undefined, "stale /state must never revert line back to workflowChoosing");

  // 3. Grill fast-pass replaces work-1 with work-2: settleSavedLine must settle optimistic SAVING immediately
  const composerSrc = require("../helpers/source.js").source("apps/web/lines/composer.js");
  const settleMatch = composerSrc.match(/function extraStationsSettled\(e, line\) \{[\s\S]*?\nfunction settleSavedLine\(p, line\) \{[\s\S]*?\n\}/);
  assert.ok(settleMatch, "extraStationsSettled + settleSavedLine found in composer.js");
  const compCtx = {
    SAVING: [{
      project: "p1",
      line: { id: "t-grill" },
      lineId: "t-grill",
      station: { id: "ask-1", kind: "ask", pendingFiles: [] },
      extraStations: [{ id: "work-1", kind: "work" }],
      saved: { slug: "t-grill", step: "ask-1", at: Date.now() },
    }],
    HOSTED: null,
    isSaving: id => String(id || "").startsWith("saving-"),
    stationById: (l, id) => (l.stations || []).find(s => s.id === id) || null,
    rememberStationImagePreviews: () => {},
  };
  vm.createContext(compCtx);
  vm.runInContext(settleMatch[0], compCtx, { filename: "settleSavedLine" });
  const fastPassedLine = {
    id: "t-grill",
    workflow: { id: "feature-plan", state: "running", steps: [{ id: "grill", state: "skipped" }, { id: "plan", workId: "work-2", state: "running" }] },
    stations: [{ id: "ask-1", kind: "ask" }, { id: "work-2", kind: "work", state: "active" }],
  };
  assert.equal(compCtx.settleSavedLine({ id: "p1" }, fastPassedLine), true);
  assert.equal(compCtx.SAVING.length, 0, "optimistic SAVING settles immediately when Grill fast-pass replaces work-1 with work-2");
});

test("Ask.runAgent early-exits plain-text streamChoose once complete JSON arrives without exiting on partial JSON", async () => {
  const Ask = require("../../modules/agents/ask.js");
  const Workflows = require("../../modules/workflows/workflows.js");
  const script = `
    process.stdout.write('{"workflow":"small-bug-fix",');
    setTimeout(() => {
      process.stdout.write('"kind":"build","scope":"standard"}\\n');
    }, 40);
    setInterval(() => {}, 5000);
  `;
  const started = Date.now();
  const reply = await Ask.runAgent(
    { command: process.execPath, args: ["-e", script], streamChoose: true },
    "choose",
    {
      cwd: os.tmpdir(),
      waitMs: 5000,
      earlyExitCheck: text => Boolean(Workflows.parseChooseReply(text, [])),
    },
  );
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 1500, `expected fast early exit, took ${elapsed}ms`);
  const parsed = JSON.parse(reply);
  assert.equal(parsed.workflow, "small-bug-fix");
  assert.equal(parsed.kind, "build");
  assert.equal(parsed.scope, "standard");
});

test("a fast Task detail reflects added, replaced and moved attachments without rebuilding the project", async t => {
  const { service, project, cleanup } = makeTempProject();
  t.after(cleanup);
  const { slug } = await service.createTopic(project, { text:"A live folder", agent:"antigravity", start:false });
  const rel = 'files/' + slug + '/sample.txt';
  service.store.writeBytes(project, rel, Buffer.from("old"));
  await service.cachedStateAsync(project);
  const rebuild = t.mock.method(service, "makeStateAsync");
  const read = async () => (await service.openLineView(project, slug, { fast:true })).lineFiles.filter(f => f.path.endsWith(".txt"));
  service.store.writeBytes(project, rel, Buffer.from("replaced"));
  assert.equal((await read()).find(f => f.path === rel).size, 8);
  assert.equal(service.lookupFiles(project, [rel]).files[0].size, 8);
  const next = rel.replace("sample", "renamed");
  fs.renameSync(path.join(project.docsPath, rel), path.join(project.docsPath, next));
  service.folderWatch.touch(project.docsPath, [rel, next]);
  assert.deepEqual((await read()).map(f => f.path), [next]);
  assert.deepEqual(service.lookupFiles(project, [rel, next]).files.map(f => f.path), [next]);
  assert.equal(rebuild.mock.callCount(), 0);
});
