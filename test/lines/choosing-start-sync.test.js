"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const { Service } = require("../../modules/lines/service.js");
const Autopilot = require("../../modules/workflows/autopilot.js");
const F = require("../../modules/projects/format.js");
const { newBundle } = require("../../modules/projects/canvas-file.js");

function makeTempService(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-choosing-start-"));
  const docsPath = path.join(root, "docs");
  const codePath = path.join(root, "code");
  const dir = path.join(root, "state");
  fs.mkdirSync(docsPath, { recursive: true });
  fs.mkdirSync(codePath, { recursive: true });
  fs.mkdirSync(dir, { recursive: true });
  const presets = new Map([
    ["p-ag", { id: "p-ag", name: "Antigravity Fast", agent: "antigravity", model: "gemini-flash", available: true }],
    ["p-claude", { id: "p-claude", name: "Claude Opus", agent: "claude", model: "claude-opus", available: true }],
  ]);
  const agents = {
    available: () => [
      { id: "antigravity", name: "Antigravity", available: true, runs: true },
      { id: "claude", name: "Claude", available: true, runs: true },
    ],
    get: id => ({ id, available: true, runs: true }),
    nameOf: id => ({ antigravity: "Antigravity", claude: "Claude" }[id] || id),
    command: () => null,
  };
  const service = new Service({ directory: dir, agents, autoWatch: false });
  const project = service.store.create({ name: "Demo", docsPath, codePaths: [codePath] });
  service.presets = {
    get: id => presets.get(id) || null,
    nameFor: p => p?.name || p?.agent || "",
    list: () => ({ presets: [...presets.values()] }),
  };
  t.after(() => {
    try { service.close?.(); } catch {}
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { root, dir, project, service, presets };
}

test("server shouldChooseWorkflowAtStart + launchNow held exposes workflowChoosing before run spawns, and skips canvas/workflows-off/explicit pick", async t => {
  const { project, service } = makeTempService(t);

  // 1. Fresh plain Ask with manual agent -> held starts with workflowChoosing=true before agent spawns
  const plain = await service.createTopic(project, { text: "Investigate login timeout", kinds: ["ask", "work"], agent: "claude", start: false });
  const plainDoc = F.parseLine(service.readDoc(project, plain.slug));
  const plainStep = plainDoc.steps.find(F.AGENT_LIKE);
  assert.equal(service.shouldChooseWorkflowAtStart(project, plain.slug, plainDoc, plainStep), true);

  // Simulate held work in startingWorks (before run exists)
  const key = service.key(project, plain.slug);
  service.writeDoc(project, plain.slug, F.setFront(service.readDoc(project, plain.slug), { status: "working" }));
  service.startingWorks.set(`${key}:${plainStep.id}`, {
    stepId: plainStep.id,
    agent: "claude",
    lane: false,
    now: "Starting",
    started: Date.now(),
    reserved: true,
    workflowChoosing: true,
    place: { project, slug: plain.slug },
  });
  const openPlain = await service.openLineView(project, plain.slug);
  assert.deepEqual(openPlain.line.workflowChoosing, { workId: "work-1" });
  const telPlain = service.telemetryOf(project, { line: plain.slug });
  assert.equal(telPlain.line?.choosing, true);
  assert.equal(telPlain.line?.choosingStepId, "work-1");
  service.startingWorks.delete(`${key}:${plainStep.id}`);

  // 2. Workflows off on Line -> never chooses
  const wfOff = await service.createTopic(project, { text: "Investigate timeout", kinds: ["ask", "work"], agent: "claude", workflows: false, start: false });
  const wfOffDoc = F.parseLine(service.readDoc(project, wfOff.slug));
  assert.equal(service.shouldChooseWorkflowAtStart(project, wfOff.slug, wfOffDoc, wfOffDoc.steps.find(F.AGENT_LIKE)), false);

  // 3. Explicit workflow pick -> never shows choosing
  const picked = await service.createTopic(project, { text: "Fix header", kinds: ["ask", "work"], agent: "claude", workflow: "small-bug-fix", start: false });
  const pickedDoc = F.parseLine(service.readDoc(project, picked.slug));
  assert.equal(service.shouldChooseWorkflowAtStart(project, picked.slug, pickedDoc, pickedDoc.steps.find(F.AGENT_LIKE)), false);

  // 4. Canvas Ask -> never shows choosing
  const canvasRel = "files/canvas-1/canvas.penecho.json";
  service.store.writeBytes(project, canvasRel, JSON.stringify(newBundle({ id: "c1", name: "Canvas 1" })));
  const savedCanvas = await service.saveUnsent(project, { text: "Draw a box", canvas: canvasRel });
  service.writeDoc(project, savedCanvas.slug, F.updateSteps(service.readDoc(project, savedCanvas.slug), steps => {
    const ask = steps.find(s => s.kind === "ask");
    if (ask) ask.via = "";
    steps.push(F.workStep({ who: "claude" }));
  }));
  const canvasDoc = F.parseLine(service.readDoc(project, savedCanvas.slug));
  assert.equal(service.shouldChooseWorkflowAtStart(project, savedCanvas.slug, canvasDoc, canvasDoc.steps.find(F.AGENT_LIKE)), false);
});

test("Autopilot.choose calls no reader: the agent-first pick shows at once and that agent keeps choosing the workflow", async t => {
  const { project, service, presets } = makeTempService(t);

  let readerCalls = 0;
  let syncCount = 0;
  const origSync = service.sync.bind(service);
  service.sync = p => { syncCount++; return origSync(p); };
  service.answerWith = async () => { readerCalls++; return "{}"; };
  service.orchestrator = {
    guessKind: () => "build",
    guessScope: () => "standard",
    recordChoice: () => {},
    // One model rule (model-rule.js): Autopilot asks PenEcho Auto for the request's kind; the old Planning/Coding/Research pool is gone.
    autopilotAgent: () => { throw new Error("Autopilot asks autoPreset, not the old agent-first pool"); },
    autoPreset: (_project, opts) => {
      assert.equal(opts.role, opts.kind, "the request's kind picks the Settings → Models list");
      return { id: "p-claude", name: "Claude", source: "role", why: "Claude: set for Build in Settings → Models." };
    },
  };
  service.workflows.setRoles({ roles: { coding: ["p-claude"] } });

  // 1. A real request: the agent is picked locally (even when the Line front had a stale @antigravity), and it checks the catalog.
  const made = await service.createTopic(
    project,
    { text: "Fix the authentication crash in checkout flow", kinds: ["ask", "work"], agent: "", autoPick: true, start: false },
    { orchestrator: "yes", who: "@antigravity" },
  );
  service.writeDoc(project, made.slug, F.setFront(service.readDoc(project, made.slug), { status: "working" }));
  const doc1 = F.parseLine(service.readDoc(project, made.slug));
  const step1 = doc1.steps.find(F.AGENT_LIKE);
  const key1 = service.key(project, made.slug);
  const held = { stepId: step1.id, agent: "", lane: false, now: "Starting", started: Date.now(), reserved: true, workflowChoosing: true, place: { project, slug: made.slug } };
  service.startingWorks.set(`${key1}:${step1.id}`, held);

  const syncsBefore = syncCount;
  const chosen = await Autopilot.choose(service, { project, slug: made.slug, doc: doc1, step: step1, held });
  assert.equal(readerCalls, 0, "no model reads the request");
  assert.equal(chosen.chosen.preset.id, "p-claude");
  assert.equal(chosen.chosen.agentChecks, true, "the chosen agent checks the workflow catalog");
  assert.equal(chosen.chosen.workflow, "", "PenEcho does not choose the workflow itself");
  assert.ok(syncCount > syncsBefore, "sync called right after the pick");
  assert.equal(held.autopilotChoosing, false);
  assert.equal(held.workflowChoosing, true, "still choosing: the agent decides the workflow in its own Work");
  assert.equal(held.agent, "claude");
  assert.equal(held.autopilotPicked, true);

  const afterView = await service.openLineView(project, made.slug);
  assert.deepEqual(afterView.line.workflowChoosing, { workId: "work-1" }, "choosing shows the chosen agent, not a reader");
  assert.equal(afterView.line.workflow, undefined, "no workflow until the agent says one fits");
  assert.equal(afterView.line.stations.find(s => s.id === "work-1")?.agent, "claude", "station switches at once to the chosen agent");
  assert.equal(afterView.line.agent, "claude", "line agent switches at once (not stale @antigravity)");
  const front1 = F.splitFront(service.store.readText(project, F.detailPath(made.slug, step1.id)).text).front;
  assert.equal(front1.autopilot, "agent");
  assert.equal(front1["autopilot workflow"] || "", "");
  service.startingWorks.delete(`${key1}:${step1.id}`);

  // 2. A greeting: no catalog to check, so choosing ends at once with no workflow.
  const hi = await service.createTopic(project, { text: "hi", kinds: ["ask", "work"], agent: "", autoPick: true, start: false }, { orchestrator: "yes" });
  service.writeDoc(project, hi.slug, F.setFront(service.readDoc(project, hi.slug), { status: "working" }));
  const doc2 = F.parseLine(service.readDoc(project, hi.slug));
  const step2 = doc2.steps.find(F.AGENT_LIKE);
  const key2 = service.key(project, hi.slug);
  const held2 = { stepId: step2.id, agent: "", lane: false, now: "Starting", started: Date.now(), reserved: true, workflowChoosing: true, place: { project, slug: hi.slug } };
  service.startingWorks.set(`${key2}:${step2.id}`, held2);
  const chose2 = await Autopilot.choose(service, { project, slug: hi.slug, doc: doc2, step: step2, held: held2 });
  assert.equal(readerCalls, 0);
  assert.equal(chose2.chosen.agentChecks, false);
  assert.equal(held2.workflowChoosing, false);
  assert.equal(held2.agent, "claude");
  assert.equal(F.splitFront(service.store.readText(project, F.detailPath(hi.slug, step2.id)).text).front["autopilot workflow"], "none");
  service.startingWorks.delete(`${key2}:${step2.id}`);
  void presets;
});

test("client optimistic choosing renders Choosing a workflow + 3 skeleton bars from frame 0, and keeps Waiting to start when not choosing", () => {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  const LINE_STATUS = require("../../packages/shared/line-status.js");
  const S = { cur: "p1", route: { view: "line", line: "l1" }, lineFolded: true, lineRawThread: false, lineSel: null, thisComputer: true, docs: {}, comp: {}, handed: {}, askFor: {} };
  const WF = { loaded: true, canRun: true, rules: { enabled: true, showSteps: true, showTrail: false, allowChange: true }, list: [{ id: "small-bug-fix", name: "Small bug fix", enabled: true, valid: true }] };
  const proj = { id: "p1", name: "PenEcho", rev: "r1", lines: [], landed: [], backlog: [], files: [], pictures: [] };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error, WeakMap,
    setTimeout, clearTimeout, requestAnimationFrame: fn => fn(),
    addEventListener: () => {}, removeEventListener: () => {},
    innerWidth: 1440, innerHeight: 900,
    CSS: { escape: s => String(s) },
    S, ACT: {}, WF, LINE_STATUS, HOSTED: false, EMBED: false,
    KL_MONTHS: ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],
    STATE_COLOR: { working: "#0284C7", waiting: "#D97706", done: "#047857", error: "#BE123C" },
    KIND: { ask: { label: "Ask" }, work: { label: "Work" }, note: { label: "Note" }, canvas: { label: "Canvas" } },
    SEND: {},
    $: (sel, root = document) => (root || document).querySelector(sel),
    $$: (sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc: s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    texInline: s => String(s ?? ""), wordsMd: s => String(s ?? ""), replaceMarkdownLinks: s => String(s ?? ""), holdMath: s => String(s ?? ""),
    nodeTools: () => "", deleteTool: () => "", stepMeta: () => "",
    ic: (name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    av: (id, sz = 20) => `<span class="av" data-agent="${id}" style="--s:${sz}px">${String(id || "pe").slice(0, 2).toUpperCase()}</span>`,
    agentInfo: id => ({ id, name: { claude: "Claude", antigravity: "Antigravity" }[id] || id || "Agent" }),
    project: () => proj,
    allLines: p => [...(p?.lines || []), ...(p?.landed || []), ...(p?.backlog || [])],
    lineById: (p, id) => [...(p?.lines || []), ...(p?.landed || []), ...(p?.backlog || [])].find(x => x.id === id || x.slug === id) || null,
    stationById: (l, id) => (l?.stations || []).find(s => s.id === id) || null,
    fileEntry: () => null, fileUrl: (p, rel) => `/f/${rel}`, assetUrl: (p, rel) => `/f/${rel}`, pathFor: id => `/projects/${id}`, apiUrl: rel => `/api/lines${rel}`,
    shortPath: p => String(p || ""), copyText: () => {},
    api: async () => ({ ok: true }), act: async () => ({ ok: true }), toast: () => {},
    renderRail: () => {}, loadState: async () => {}, loadDoc: async () => ({ md: "" }),
    openQuestions: () => [], isPinned: () => false,
    lineState: l => l.status || "done",
    currentStation: l => l.stations[l.stations.length - 1] || null,
    stateChip: () => "", projectsToggleHTML: () => "", chatButtons: () => "",
    availableAgents: () => [{ id: "antigravity" }, { id: "claude" }],
    composerHTML: () => '<div class="composer"></div>', syncComposer: () => {}, focusComposer: () => {}, syncHash: () => {},
    reducedMotion: () => true, workPanelDocked: () => true,
    can: () => true, canMerge: () => false, canRate: () => false,
    reviewMark: () => "", ratingBadge: () => "", orchRatingBadge: () => "",
    nodeIcon: () => "", stepLabel: s => s?.label || "Work",
    lineWorking: l => Boolean(l?.running),
    workRunning: LINE_STATUS.workRunning,
    lineNeedsYou: LINE_STATUS.lineNeedsYou, orchAnswers: LINE_STATUS.orchAnswers, orchOwned: LINE_STATUS.orchOwned,
    branchChip: () => "", parentBarHTML: () => "", walkHTML: () => "",
    renderLineHeader: () => {}, subLinesOf: () => [],
    nowWhen: () => "2026-12-13 12:00",
    guessTitle: t => String(t || "").slice(0, 40),
    withFinishedStop: () => {}, settleEnd: () => {},
    refreshAfterChange: () => {}, scrollToItem: () => {}, go: () => {},
    savingId: (() => { let n = 0; return () => `saving-${++n}`; })(),
    SAVING: [], SAVED: new Map(), isSaving: id => String(id || "").startsWith("saving-"), savedId: id => id,
    boxKey: k => k, rememberStationImagePreviews: () => {}, isSentImagePreviewRetained: () => false,
    isOrchLine: l => Boolean(l?.orchestratorRef && !l.orchWorks),
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(require("../helpers/source.js").source("packages/shared/work-pricing.js"), ctx, { filename: "work-pricing.js" });
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/line.js"), ctx, { filename: "line.js" });
  const composerSrc = require("../helpers/source.js").source("apps/web/lines/composer.js");
  const showAtOnceStart = composerSrc.indexOf("function savingStation(");
  const showAtOnceEnd = composerSrc.indexOf("// Recognize a server twin");
  vm.runInContext(composerSrc.slice(showAtOnceStart, showAtOnceEnd), ctx, { filename: "composer-optimistic.js" });

  document.querySelector("#view").innerHTML = `
    <section class="lp is-tasks-view" id="linePage">
      <div id="lpHead"></div>
      <div id="lpScroll"><div id="lpTasks"></div><div id="lpThread" hidden></div><div id="lpLifecycle"></div></div>
      <aside id="lpPanel" hidden></aside>
    </section>`;

  // 1. New Line with manual agent (Antigravity) -> frame 0 shows avatar + "Choosing a workflow" + 3 skeleton bars, no agent name
  const e1 = ctx.showAtOnce(proj, {
    kind: "ask", text: "Fix login timeout", took: { text: "Fix login timeout", files: [], refers: [] },
    sent: true, status: "working", open: false, orchestrator: true, orchestrate: true, agent: "antigravity", work: true,
  });
  assert.deepEqual({ ...e1.line.workflowChoosing }, { workId: "work-1" });
  S.route = { view: "line", line: e1.line.id };
  ctx.paintLineLifecycle(proj, e1.line);
  assert.match(document.querySelector(".ln-run.is-live .ln-say").textContent, /Choosing a workflow/);
  assert.equal(document.querySelector(".ln-run.is-live .ln-nm"), null, "agent name hidden while choosing");
  assert.equal(document.querySelectorAll(".lt-res-skeleton .wf-sk").length, 3, "three shimmering skeleton bars shown");
  assert.match(document.querySelector(".ln-run.is-live .ln-gl").getAttribute("aria-label"), /Antigravity/);

  // 2. New Line with workflows:false -> NO workflowChoosing
  const eOff = ctx.showAtOnce(proj, {
    kind: "ask", text: "Quick note", took: { text: "Quick note", files: [], refers: [], workflows: false },
    sent: true, status: "working", open: false, orchestrator: true, agent: "antigravity", work: true,
  });
  assert.equal(eOff.line.workflowChoosing, undefined);

  // 3. Follow-up Ask on an existing Line before work-2 exists -> renders Choosing a workflow + 3 bars (not Waiting to start)
  const existing = {
    id: "l-existing", slug: "l-existing", title: "Existing", status: "done", running: false, starting: true,
    agent: "claude",
    stations: [
      { id: "ask-1", index: 0, kind: "ask", state: "done", text: "First ask" },
      { id: "work-1", index: 1, kind: "work", state: "done", agent: "claude", out: "Done." },
    ],
  };
  proj.lines.push(existing);
  ctx.showAtOnce(proj, {
    kind: "ask", text: "Second ask", took: { text: "Second ask", files: [], refers: [] },
    here: existing, sent: true, orchestrate: true,
  });
  assert.equal(existing.workflowChoosing?.workId, "");
  assert.ok(existing.workflowChoosing?.askId);
  S.route = { view: "line", line: existing.id };
  ctx.paintLineLifecycle(proj, existing);
  const task2 = document.querySelector(`#lt-task-${existing.workflowChoosing.askId}`);
  assert.match(task2.textContent, /Choosing a workflow/);
  assert.doesNotMatch(task2.textContent, /Waiting to start/);
  assert.equal(task2.querySelectorAll(".lt-res-skeleton .wf-sk").length, 3);

  // 4. runUnsent (asksSent) sets workflowChoosing immediately on a plain unsent Ask, and skips canvas Asks
  const unsentLine = {
    id: "l-unsent", slug: "l-unsent", title: "Unsent", status: "waiting", running: false,
    stations: [{ id: "ask-1", index: 0, kind: "ask", state: "todo", unsent: true, text: "Build dark mode" }],
  };
  ctx.asksSent("ask-1", "claude", "")(unsentLine);
  assert.deepEqual({ ...unsentLine.workflowChoosing }, { workId: "starting-ask-1" });

  const canvasUnsentLine = {
    id: "l-canvas", slug: "l-canvas", title: "Canvas", status: "waiting", running: false,
    stations: [{ id: "ask-1", index: 0, kind: "ask", state: "todo", unsent: true, canvas: "files/c.penecho.json", text: "Add clock" }],
  };
  ctx.asksSent("ask-1", "claude", "")(canvasUnsentLine);
  assert.equal(canvasUnsentLine.workflowChoosing, undefined, "canvas Ask never enters choosing state");
});

test("pollTelemetry triggers openLineFast immediately on choosing flip or reader->model agent change even when revChanged is also true", async () => {
  const mainSrc = require("../helpers/source.js").source("apps/web/lines/main.js");
  const pollTelMatch = mainSrc.match(/let telemetryBusy = false;\nconst telemetrySeq = new Map\(\);\nconst telemetryChoosingSynced = new Map\(\);[\s\S]*?\nasync function pollTelemetry\(\) \{[\s\S]*?\n\}/);
  assert.ok(pollTelMatch, "pollTelemetry block found in main.js");

  const lineA = {
    id: "task-a", slug: "task-a", running: true,
    workflowChoosing: { workId: "work-1", reader: "" },
    stations: [{ id: "work-1", kind: "work", state: "active", agent: "" }],
  };
  const proj = { id: "p1", rev: "rev-1", lines: [lineA], landed: [], backlog: [] };
  const S = { cur: "p1", route: { view: "line", line: "task-a" }, data: { p1: proj } };
  let snap = null, pollCalls = 0, refreshed = 0;
  const openCalls = [];

  const mainCtx = {
    Date, Map, Set, Number, String, Boolean, encodeURIComponent,
    S, HOSTED: false, EMBED: null, TELEMETRY_MS: 1500,
    document: { hidden: false },
    underCanvas: () => false, penBusy: () => false,
    project: () => proj,
    allLines: p => p.lines,
    lineById: (p, id) => p.lines.find(l => l.id === id || l.slug === id) || null,
    pathFor: pid => `/projects/${pid}`,
    activityOf: () => null, isSaving: () => false,
    applyTelemetry: () => ({ changed: false, lifecycleChanged: false, slugs: [] }),
    applyLineTelemetry: () => {}, paintTelemetryLabels: () => {},
    refreshAfterChange: () => { refreshed++; },
    poll: async () => { pollCalls++; },
    openLineFast: async (_p, id) => {
      openCalls.push(id);
      if (snap.line?.choosing === true && snap.runs?.[0]?.agent) {
        lineA.workflowChoosing = { workId: "work-1", reader: snap.runs[0].agent };
        lineA.stations[0].agent = snap.runs[0].agent;
      } else if (snap.line?.choosing === false) {
        delete lineA.workflowChoosing;
        lineA.stations[0].agent = snap.runs?.[0]?.agent || "claude";
      }
      return true;
    },
    api: async () => snap,
  };
  vm.createContext(mainCtx);
  vm.runInContext(pollTelMatch[0], mainCtx, { filename: "pollTelemetry" });

  // 1. Reader agent appears ("antigravity") while choosing stays true -> triggers openLineFast
  snap = {
    projectId: "p1", rev: "rev-1", seq: 2, activeCount: 1,
    runs: [{ slug: "task-a", stepId: "work-1", agent: "antigravity", now: "Choosing workflow and model", started: 1000 }],
    line: { slug: "task-a", rows: [], seq: 0, total: 0, running: true, choosing: true, choosingStepId: "work-1" },
  };
  await mainCtx.pollTelemetry();
  await new Promise(r => setImmediate(r));
  assert.deepEqual(openCalls, ["task-a"], "reader agent arrival syncs visible line immediately");
  assert.equal(refreshed, 1);

  // 2. Reader picks claude + rev ALSO changed -> openLineFast STILL runs immediately alongside poll()
  snap = {
    projectId: "p1", rev: "rev-2", seq: 3, activeCount: 1,
    runs: [{ slug: "task-a", stepId: "work-1", agent: "claude", now: "Starting", started: 1000 }],
    line: { slug: "task-a", rows: [], seq: 0, total: 0, running: true, choosing: false },
  };
  await mainCtx.pollTelemetry();
  await new Promise(r => setImmediate(r));
  assert.deepEqual(openCalls, ["task-a", "task-a"], "choosing flip runs openLineFast immediately even when revChanged is true");
  assert.equal(pollCalls, 1);
  assert.equal(refreshed, 2);
});
