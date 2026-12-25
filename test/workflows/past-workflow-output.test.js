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
const { lightLine } = require("../../modules/projects/light-state.js");
const F = require("../../modules/projects/format.js");
const WorkflowRun = require("../../modules/workflows/workflow-run.js");

async function until(find, what = "condition", timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const value = find();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

function makeServerFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wf-past-"));
  const directory = path.join(root, "state");
  fs.mkdirSync(directory, { recursive:true });

  const script = path.join(root, "runner.cjs");
  fs.writeFileSync(script, `
const plan = JSON.parse(process.argv[2]), resume = process.argv[3], say = o => console.log(JSON.stringify(o));
require("node:readline").createInterface({ input:process.stdin }).once("line", line => {
  require("node:fs").writeFileSync(plan.promptFile, JSON.parse(line).message.content.map(p => p.text || "").join(""));
  const id = resume || plan.session;
  say({ type:"system", subtype:"init", session_id:id, model:plan.model || "fixture" });
  if (plan.streamChunks) {
    let elapsed = 0;
    for (const chunk of plan.streamChunks) {
      elapsed += chunk.delay || 10;
      setTimeout(() => say({ type:"stream_event", event:{ type:"content_block_delta", delta:{ type:"text_delta", text:chunk.text } } }), elapsed);
    }
  }
  if (plan.result && !plan.delay) {
    say({ type:"assistant", message:{ id:plan.promptFile, model:plan.model || "fixture", usage:{ input_tokens:20, cache_read_input_tokens:0, cache_creation_input_tokens:0, output_tokens:20 }, content:[{ type:"text", text:plan.result }] } });
  }
  setTimeout(() => {
    if (plan.result && plan.delay) {
      say({ type:"assistant", message:{ id:plan.promptFile, model:plan.model || "fixture", usage:{ input_tokens:20, cache_read_input_tokens:0, cache_creation_input_tokens:0, output_tokens:20 }, content:[{ type:"text", text:plan.result }] } });
    }
    say({ type:"result", session_id:id, is_error:false, result:plan.result || "Done." });
    process.stdin.unref();
  }, plan.delay || 5);
});`);

  const runners = [
    { id:"claude", name:"Claude Code", available:true },
    { id:"codex", name:"Codex", available:true },
  ];
  const presets = [
    { id:"p-claude", name:"Claude Code · opus", agent:"claude", model:"claude-opus-4-6", effort:"high", available:true, showInPicker:true, allowDelegation:true },
    { id:"p-codex", name:"Codex · gpt-5", agent:"codex", model:"gpt-5.3-codex", effort:"high", available:true, showInPicker:true, allowDelegation:true },
  ];
  const calls = [], plans = [];
  const agents = {
    available:() => runners,
    command:(agent, { workdir, resume, model }) => {
      const next = plans.shift() || {};
      const plan = { session:`session-${calls.length + 1}`, model:model || agent, ...next, promptFile:path.join(root, `prompt-${calls.length}`) };
      calls.push({ agent, resume, model:plan.model, prompt:() => fs.readFileSync(plan.promptFile, "utf8") });
      return { command:process.execPath, args:[script, JSON.stringify(plan), resume || ""], cwd:workdir, input:"stream-json", ownInstructions:true };
    },
  };

  const service = new Service({
    directory,
    agents,
    autoWatch:false,
    memory:{ home:root, env:{} },
    conversations:{ home:root, env:{} },
  });
  service.presets = {
    list:() => ({ presets, default:"p-claude" }),
    get:id => presets.find(p => p.id === id) || null,
    handOver:p => (p && !p.auto ? { model:p.model, effort:p.effort } : {}),
    nameFor:p => p?.name || p?.agent || "",
  };
  const project = service.store.create({ name:"Past workflows test", docsPath:path.join(root, "docs") });
  project.follow = false;

  t.after(async () => {
    for (const job of service.runningJobs()) await service.stopWork(project, job.slug).catch(() => {});
    service.close();
    fs.rmSync(root, { recursive:true, force:true });
  });

  const doc = slug => F.parseLine(service.readDoc(project, slug));
  const rest = slug => until(() => !service.heldWorks(project, slug).length && doc(slug).status !== "working" && doc(slug), "Line to rest");
  const lineView = slug => {
    const text = service.readDoc(project, slug);
    const parsed = F.parseLine(text);
    return service.lineFrom(project, { slug, path:`lines/${slug}.md`, title:parsed.title, doc:parsed, text, mtime:Date.now() });
  };
  return { service, project, calls, plans, doc, rest, lineView };
}

function loadLineUi({ line, files = [], wfRules = {} } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  if (window.Element?.prototype) {
    window.Element.prototype.scrollTo ||= () => {};
    window.Element.prototype.scrollIntoView ||= () => {};
  }
  const calls = [];
  const ACT = {};
  const LINE_STATUS = require("../../packages/shared/line-status.js");
  const proj = { id:"p1", name:"PenEcho", rev:"r1", lines:[line], files, pictures:[] };
  const S = { cur:"p1", route:{ view:"line", line:line.id }, lineFolded:true, lineRawThread:false, lineSel:null, thisComputer:true, docs:{} };
  const WF = {
    loaded:true,
    canRun:true,
    rules:{ enabled:true, showSteps:true, showHelpers:true, allowChange:true, ...wfRules },
    list:[
      { id:"ui-design", name:"UI design", description:"Design options and review.", enabled:true, valid:true },
      { id:"coding", name:"Coding task", description:"Build and review.", enabled:true, valid:true },
      { id:"small-bug-fix", name:"Small bug fix", description:"Fix and review.", enabled:true, valid:true },
    ],
  };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(),
    addEventListener:() => {}, removeEventListener:() => {},
    innerWidth:1440, innerHeight:900,
    CSS:{ escape:s => String(s) },
    S, ACT, WF, LINE_STATUS, HOSTED:false, EMBED:false,
    KL_MONTHS:["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],
    STATE_COLOR:{ working:"#0284C7", waiting:"#D97706", done:"#047857", error:"#BE123C" },
    KIND:{ ask:"Ask", work:"Work", note:"Note", canvas:"Canvas" },
    SEND:{},
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    texInline:s => String(s ?? ""),
    wordsMd:s => String(s ?? ""),
    replaceMarkdownLinks:s => String(s ?? ""),
    holdMath:s => String(s ?? ""),
    nodeTools:() => "", deleteTool:() => "", stepMeta:() => "",
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    av:(id, sz = 20) => `<span class="av" data-agent="${id}" style="--s:${sz}px">${String(id || "pe").slice(0, 2).toUpperCase()}</span>`,
    agentInfo:id => ({ id, name:{ antigravity:"Antigravity", claude:"Claude Code", codex:"Codex" }[id] || id || "Agent" }),
    project:() => proj,
    lineById:(p, id) => (p?.lines || []).find(x => x.id === id) || null,
    stationById:(l, id) => (l?.stations || []).find(s => s.id === id) || null,
    fileEntry:(p, rel) => (p?.files || []).find(f => f.path === rel) || null,
    fileUrl:(p, rel) => `/api/lines/${p.id}/file?path=${encodeURIComponent(rel)}`,
    assetUrl:(p, rel) => `/api/lines/${p.id}/file?path=${encodeURIComponent(rel)}`,
    pathFor:id => `/projects/${id}`,
    apiUrl:rel => `/api/lines${rel}`,
    shortPath:p => String(p || ""),
    copyText:() => {},
    api:async (url, opts = {}) => { calls.push({ url, method:opts.method || "GET", body:opts.body }); return { ok:true, rows:[], files:[] }; },
    act:async (l, verb, body) => { calls.push({ url:`/topics/${l.slug}/${verb}`, method:"POST", body }); return { ok:true }; },
    toast:() => {}, renderRail:() => {}, loadState:async () => {}, loadDoc:async () => ({ md:"" }),
    openQuestions:() => [], isPinned:() => false,
    lineState:() => line.status || "done",
    currentStation:l => l.stations[l.stations.length - 1] || null,
    stateChip:() => "", projectsToggleHTML:() => "", chatButtons:() => "",
    availableAgents:() => [{ id:"antigravity" }, { id:"claude" }, { id:"codex" }],
    composerHTML:() => '<div class="composer"></div>',
    syncComposer:() => {}, focusComposer:() => {}, syncHash:() => {},
    reducedMotion:() => true, workPanelDocked:() => true,
    can:() => true, canMerge:() => false, canRate:() => false,
    reviewMark:() => "", ratingBadge:() => "", orchRatingBadge:() => "",
    nodeIcon:() => "", stepLabel:s => s?.label || "Work",
    lineWorking:l => Boolean(l?.running),
    workRunning:LINE_STATUS.workRunning,
    lineNeedsYou:LINE_STATUS.lineNeedsYou, orchAnswers:LINE_STATUS.orchAnswers, orchOwned:LINE_STATUS.orchOwned,
    branchChip:() => "", parentBarHTML:() => "", walkHTML:() => "",
    renderLineHeader:() => {}, subLinesOf:() => [],
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(require("../helpers/source.js").source("packages/shared/work-pricing.js"), ctx, { filename:"work-pricing.js" });
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/line.js"), ctx, { filename:"line.js" });

  document.querySelector("#view").innerHTML = `
    <section class="lp is-tasks-view" id="linePage">
      <div id="lpHead"></div>
      <div id="lpScroll"><div id="lpTasks"></div><div id="lpThread" hidden></div><div id="lpLifecycle"></div></div>
      <aside id="lpPanel" hidden></aside>
    </section>`;
  ctx.paintLineLifecycle(proj, line);
  return { ctx, document, ACT, S, WF, proj, line, calls };
}

test("cold project reads resolve a shared workflow once per build without scanning the catalog", async t => {
  const { service, project } = makeServerFixture(t);
  for (let i = 1; i <= 12; i++) {
    service.store.writeText(project, `lines/task-${i}.md`, [
      "---", `id: PB-${i}`, "status: done", "workflow: small-bug-fix@1.0.0", "workflow state: done", "workflow run: 1", "---",
      "", `# Task ${i}`, "", "## Ask · 2026-12-01 15:00", "", "Fix this.", "", "## [x] Work 1 · @codex", "",
    ].join("\n"));
    service.store.writeText(project, `works/task-${i}/work-1.md`, "---\nworkflow step: fix\nworkflow run: 1\nworkflow id: small-bug-fix\n---\n\n## Result\n\nDone.\n");
  }
  const current = service.workflows.get("small-bug-fix").workflow;
  const frozen = current.raw.replace(/^- skills: .+$/m, "- skills: prove-it");
  service.store.writeText(project, "works/task-1/wf-run-1.md", frozen);
  const catalog = t.mock.method(service.workflows, "listAll");
  const lookup = t.mock.method(service.workflows, "get");
  const first = await service.makeStateAsync(project);
  assert.equal(first.state.lines.length, 12);
  assert.ok(first.state.lines.every(line => line.workflow?.id === "small-bug-fix" && line.workflow.steps.length));
  for (const line of first.state.lines) {
    const skills = line.workflow.steps[0].helpers.skills.map(skill => skill.id);
    assert.deepEqual(skills, line.slug === "task-1" ? ["prove-it"] : current.steps[0].skills);
  }
  assert.deepEqual([catalog.mock.callCount(), lookup.mock.callCount()], [0, 1]);
  const next = service.makeState(project, null, { fresh:true });
  assert.deepEqual(next.state.lines.map(l => l.workflow), first.state.lines.map(l => l.workflow));
  assert.deepEqual([catalog.mock.callCount(), lookup.mock.callCount()], [0, 2], "the next build checks the workflow again");
});

test("server preserves all past workflow runs when later workflows run or clear to none, and never collides run numbers", async t => {
  const f = makeServerFixture(t);

  // Workflow Run 1: ui-design (Design produces 3 pages, Review finds 2 P2s -> fix skipped, resultStepId = work-1).
  f.plans.push(
    { result:'<!-- penecho: workflow="ui-design" -->\nCreated 3 homepage designs.' },
    { result:"Walked through all 3 pages.\n[P2] Tighten spacing on mobile.\n[P2] Align hero caption.\nNot checked: none.\nReview: P0=0 P1=0 P2=2 P3=0" },
  );
  const { slug } = await f.service.request(f.project, { text:"Design 3 homepage options", topic:"new", preset:"p-claude" });
  await f.rest(slug);

  const afterRun1 = f.lineView(slug);
  assert.equal(afterRun1.workflow.id, "ui-design");
  assert.equal(afterRun1.workflow.run, 1);
  assert.equal(afterRun1.workflow.state, "done");
  assert.equal(afterRun1.workflow.resultStepId, "work-1");
  assert.equal(afterRun1.workflowRuns, undefined, "single-workflow Line keeps compact payload without redundant workflowRuns");

  // Workflow Run 2: coding on the same Line (overwrites doc.front.workflow to coding, run 2).
  f.plans.push(
    { result:'<!-- penecho: workflow="coding" -->\nImplemented homepage option 1.' },
    { result:"Verified homepage build.\n[P2] Minor contrast polish.\nNot checked: none.\nReview: P0=0 P1=0 P2=1 P3=0" },
  );
  await f.service.request(f.project, { text:"Implement option 1 in code", topic:slug, preset:"p-claude" });
  await f.rest(slug);

  const afterRun2 = f.lineView(slug);
  assert.equal(afterRun2.workflow.id, "coding");
  assert.equal(afterRun2.workflow.run, 2);
  assert.equal(afterRun2.workflow.resultStepId, "work-3");
  assert.ok(Array.isArray(afterRun2.workflowRuns), "multi-workflow Line exposes workflowRuns");
  assert.equal(afterRun2.workflowRuns.length, 2, "both Run 1 and Run 2 are preserved");
  assert.equal(afterRun2.workflowRuns[0].id, "ui-design");
  assert.equal(afterRun2.workflowRuns[0].run, 1);
  assert.equal(afterRun2.workflowRuns[0].state, "done");
  assert.equal(afterRun2.workflowRuns[0].resultStepId, "work-1", "Run 1 keeps its design work as resultStepId");
  assert.equal(afterRun2.workflowRuns[0].steps[1].review.verdict.p2, 2, "Run 1 keeps its review verdict");
  assert.equal(afterRun2.workflowRuns[0].steps[2].state, "skipped", "Run 1 keeps its skipped fix step");
  assert.equal(afterRun2.workflowRuns[1].id, "coding");
  assert.equal(afterRun2.workflowRuns[1].run, 2);

  // Light line strips workflowRuns to keep project list payloads small.
  const light = lightLine(afterRun2);
  assert.equal(light.workflowRuns, undefined, "lightLine omits workflowRuns");

  // Turn 3: start a workflow, then clear it to "none" during Step 1 via workflow-change.
  f.plans.push(
    { delay:1500, streamChunks:[{ delay:20, text:'<!-- penecho: workflow="small-bug-fix" -->\nWorking...' }], result:'<!-- penecho: workflow="small-bug-fix" -->\nQuick answer with no workflow.' },
  );
  await f.service.request(f.project, { text:"Quick question about slogans", topic:slug, preset:"p-claude" });
  await until(() => f.lineView(slug).workflow?.canChange === true && f.lineView(slug).workflow?.run === 3, "Run 3 active in Step 1");
  await f.service.act(f.project, slug, "workflow-change", { workflow:"none" });
  await f.rest(slug);

  const afterClear = f.lineView(slug);
  assert.equal(afterClear.workflow, undefined, "current workflow cleared by user");
  assert.equal(afterClear.workflowNone?.by, "user");
  assert.ok(Array.isArray(afterClear.workflowRuns), "past workflowRuns survive clearing a later turn to none");
  assert.deepEqual(afterClear.workflowRuns.map(r => [r.run, r.id, r.resultStepId]), [
    [1, "ui-design", "work-1"],
    [2, "coding", "work-3"],
  ], "discarded Run 3 does not create a ghost entry, and Runs 1 & 2 stay intact");

  // Turn 4: starting another workflow after clearing to "none" must allocate a higher run number (never reusing 1 or 2).
  f.plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed the slogan typo.' },
    { result:"Clean fix.\nReview: P0=0 P1=0 P2=0 P3=0" },
  );
  await f.service.request(f.project, { text:"Fix the slogan typo", topic:slug, preset:"p-claude" });
  await f.rest(slug);

  const afterRun4 = f.lineView(slug);
  assert.ok(afterRun4.workflow.run >= 4, `new workflow run (${afterRun4.workflow.run}) must not collide with past runs 1..3`);
  assert.equal(afterRun4.workflowRuns.length, 3, "Runs 1, 2, and 4 are all preserved without collision");
  assert.equal(afterRun4.workflowRuns[0].resultStepId, "work-1");
  assert.equal(afterRun4.workflowRuns[1].resultStepId, "work-3");
  assert.equal(afterRun4.workflowRuns[2].id, "small-bug-fix");
});

test("Line detail UI keeps past workflow header, steps, 3 HTML design previews, panel switcher, and isolated findings toggles when later workflows run", () => {
  const T0 = Date.now() - 3600_000;
  const designFiles = [
    { path:"files/redesign/design-1.html", name:"design-1.html", title:"Direction 1: PenEcho Line", mtime:T0 + 60_000 },
    { path:"files/redesign/design-2.html", name:"design-2.html", title:"Direction 2: Empirical Dossier", mtime:T0 + 60_000 },
    { path:"files/redesign/design-3.html", name:"design-3.html", title:"Direction 3: Precision Workbench", mtime:T0 + 60_000 },
  ];
  const run1 = {
    id:"ui-design", name:"UI design", run:1, state:"done", canChange:false,
    step1WorkId:"work-1", resultStepId:"work-1", startedAt:T0, endedAt:T0 + 300_000, totalDurationMs:300_000,
    steps:[
      { id:"design", name:"Design", state:"done", workId:"work-1", agent:"Antigravity · gemini-4-neon", agentId:"antigravity", startedAt:T0, endedAt:T0 + 240_000, durationMs:240_000,
        helpers:{ skills:[{ id:"ui-craft", name:"UI craft" }], opinions:[] } },
      { id:"review", name:"Walk through it", state:"done", workId:"work-2", agent:"Claude Code · sonnet", agentId:"claude", isChecking:true, startedAt:T0 + 240_000, endedAt:T0 + 300_000, durationMs:60_000,
        review:{ verdict:{ p0:0, p1:0, p2:2, p3:0 }, findings:[{ sev:"P2", text:"Tighten mobile hero spacing." }, { sev:"P2", text:"Blur private rail names." }] },
        helpers:{ skills:[], opinions:[{ id:"ui-review", name:"UI review" }], verdict:{ p0:0, p1:0, p2:2, p3:0 }, findings:[{ sev:"P2", text:"Tighten mobile hero spacing." }, { sev:"P2", text:"Blur private rail names." }] } },
      { id:"fix", name:"Fix what needs fixing", state:"skipped", why:"Not needed: the review found nothing serious", workId:"", fixes:"review", fixesOn:"p0p1" },
    ],
  };
  const run2 = {
    id:"coding", name:"Coding task", run:2, state:"running", canChange:true,
    step1WorkId:"work-3", resultStepId:"", startedAt:T0 + 600_000, endedAt:null, totalDurationMs:null,
    steps:[
      { id:"build", name:"Build", state:"done", workId:"work-3", agent:"Antigravity · gemini-4-neon", agentId:"antigravity", startedAt:T0 + 600_000, endedAt:T0 + 720_000, durationMs:120_000 },
      { id:"review", name:"Review", state:"done", workId:"work-4", agent:"Claude Code · sonnet", agentId:"claude", isChecking:true, startedAt:T0 + 720_000, endedAt:T0 + 780_000, durationMs:60_000,
        review:{ verdict:{ p0:0, p1:0, p2:1, p3:0 }, findings:[{ sev:"P2", text:"Auto-play pauses after click." }] },
        helpers:{ skills:[], opinions:[{ id:"code-review", name:"Code review" }], verdict:{ p0:0, p1:0, p2:1, p3:0 }, findings:[{ sev:"P2", text:"Auto-play pauses after click." }] } },
      { id:"fix-findings", name:"Fix findings", state:"running", workId:"work-5", agent:"Antigravity", agentId:"antigravity", fixes:"review", fixesOn:"p0p1", startedAt:T0 + 780_000, endedAt:null, durationMs:null },
    ],
  };
  const line = {
    id:"redesign", slug:"redesign", title:"Homepage Redesign", status:"working", running:true, pictures:[],
    workflow:run2,
    workflowRuns:[run1, run2],
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Design 3 different homepage options", when:"2026-12-11 12:00", files:[], pictures:[] },
      { id:"work-1", index:1, kind:"work", label:"Work 1", state:"done", agent:"antigravity", workflowStep:"design", out:"Designed three light-only PenEcho homepages.", startedAt:T0, endedAt:T0 + 240_000, took:"4 min", files:[], pictures:[],
        outputs:designFiles.map(f => ({ kind:"page", path:f.path, title:f.title })) },
      { id:"ask-2", index:2, kind:"ask", via:"Workflow", workflow:{ run:1, step:"review" }, text:'Workflow "UI design": Walk through it.', files:[], pictures:[] },
      { id:"work-2", index:3, kind:"work", label:"Work 2", state:"done", agent:"claude", workflowStep:"review", review:{ p0:0, p1:0, p2:2, p3:0 }, out:"The three pages load without errors, with two P2 items.", startedAt:T0 + 240_000, endedAt:T0 + 300_000, took:"1 min", files:[], pictures:[] },
      { id:"ask-3", index:4, kind:"ask", text:"Implement option 1 in code", when:"2026-12-11 13:04", files:[], pictures:[] },
      { id:"work-3", index:5, kind:"work", label:"Work 3", state:"done", agent:"antigravity", workflowStep:"build", out:"Implemented homepage option 1.", startedAt:T0 + 600_000, endedAt:T0 + 720_000, took:"2 min", files:[], pictures:[] },
      { id:"ask-4", index:6, kind:"ask", via:"Workflow", workflow:{ run:2, step:"review" }, text:'Workflow "Coding task": Review.', files:[], pictures:[] },
      { id:"work-4", index:7, kind:"work", label:"Work 4", state:"done", agent:"claude", workflowStep:"review", review:{ p0:0, p1:0, p2:1, p3:0 }, out:"One P2 issue found in autoplay.", startedAt:T0 + 720_000, endedAt:T0 + 780_000, took:"1 min", files:[], pictures:[] },
      { id:"ask-5", index:8, kind:"ask", via:"Workflow", workflow:{ run:2, step:"fix-findings" }, text:'Workflow "Coding task": Fix findings.', files:[], pictures:[] },
      { id:"work-5", index:9, kind:"work", label:"Work 5", state:"active", agent:"antigravity", workflowStep:"fix-findings", now:"Fixing findings", startedAt:T0 + 780_000, files:[], pictures:[] },
    ],
  };

  const ui = loadLineUi({ line, files:designFiles });
  const task1 = ui.document.querySelector("#lt-task-ask-1");
  const task2 = ui.document.querySelector("#lt-task-ask-3");
  assert.ok(task1 && task2, "both workflow turns render");

  // 1. Past workflow turn (Run 1) keeps its UI design header, 3-step ledger, and work-1 as result with all 3 HTML design preview cards!
  assert.match(task1.querySelector(".lt-jhead.is-wf")?.textContent || "", /UI design/, "Run 1 keeps its UI design workflow header");
  assert.equal(task1.querySelectorAll(".wf-step-row").length, 3, "Run 1 keeps its 3-step ledger");
  const res1 = task1.querySelector(".lt-res");
  assert.equal(res1?.dataset.step, "work-1", "Run 1 displays work-1 (Design) as its result, NOT work-2 (Review)");
  assert.equal(res1.querySelectorAll(".lt-pv-card, .lt-page-card, [data-act='open-page'], iframe").length >= 3 || (res1.textContent || "").includes("Direction 1: PenEcho Line") && (res1.textContent || "").includes("Direction 2: Empirical Dossier") && (res1.textContent || "").includes("Direction 3: Precision Workbench"), true, "Run 1 renders all 3 HTML design outputs inline");
  assert.equal(task1.querySelector("[data-act='wf-line-stop']"), null, "past workflow never renders current-line Stop workflow button");
  assert.equal(task1.querySelector("[data-act='wf-change-menu']"), null, "past workflow never renders Change workflow button");

  // 2. Active workflow turn (Run 2) keeps its Coding task header and active controls.
  assert.match(task2.querySelector(".lt-jhead.is-wf")?.textContent || "", /Coding task/, "Run 2 shows Coding task header");
  assert.equal(task2.querySelectorAll(".wf-step-row").length, 3, "Run 2 renders its 3-step ledger");

  // 3. Toggling findings on Run 1 does not collapse findings on Run 2 (keys are isolated per step workId).
  assert.equal(task1.querySelectorAll(".lt-fl").length, 2, "Run 1 shows 2 review findings");
  assert.equal(task2.querySelectorAll(".lt-fl").length, 1, "Run 2 shows 1 review finding");
  ui.ACT["lt-findings-toggle"](task1.querySelector(".lt-found"));
  assert.equal(ui.document.querySelectorAll("#lt-task-ask-1 .lt-fl").length, 0, "Run 1 findings collapsed");
  assert.equal(ui.document.querySelectorAll("#lt-task-ask-3 .lt-fl").length, 1, "Run 2 findings stayed open");

  // 4. Opening Run 1's Design step in #lpPanel preserves Run 1's eyebrow, step switcher, and Run 1's Review Challengers tab.
  ui.ACT["line-work"](ui.document.querySelector("#lt-task-ask-1 .wf-step-pick[data-step='work-1']"));
  assert.match(ui.document.querySelector("#lpPanel .lpp-wf-k")?.textContent || "", /UI design · Step 1 of 3/, "panel eyebrow shows past workflow name and step count");
  const switcherOpts = [...ui.document.querySelectorAll("#lpPanel .lpp-wf-sel option")].map(o => o.value);
  assert.deepEqual(switcherOpts, ["work-1", "work-2"], "panel step switcher navigates Run 1's steps, not Run 2's");

  ui.ACT["wf-helper"](ui.document.querySelector("#lt-task-ask-1 .wf-h-name[data-step='work-2']"));
  assert.match(ui.document.querySelector("#lppChallengers")?.textContent || "", /Tighten mobile hero spacing/, "panel Challengers tab shows Run 1's findings");

  // 5. Fallback defense-in-depth: even without workflowRuns (e.g. older payload), Run 1's main result still picks work-1 over work-2 (review verdict).
  const legacyLine = { ...line, workflowRuns:undefined };
  const legacyUi = loadLineUi({ line:legacyLine, files:designFiles });
  const legacyRes1 = legacyUi.document.querySelector("#lt-task-ask-1 .lt-res");
  assert.equal(legacyRes1?.dataset.step, "work-1", "even without workflowRuns, review Work (work-2) is never mistaken for the main output");

  // 6. A past stopped workflow still shows its finished Step 1 output and never renders current-line retry/finish buttons.
  const stoppedRun1 = {
    id:"ui-design", name:"UI design", run:1, state:"stopped", canChange:false,
    step1WorkId:"work-1", resultStepId:"work-1", startedAt:T0, endedAt:T0 + 280_000, totalDurationMs:280_000,
    steps:[
      { id:"design", name:"Design", state:"done", workId:"work-1", agent:"Antigravity", agentId:"antigravity", startedAt:T0, endedAt:T0 + 240_000, durationMs:240_000 },
      { id:"review", name:"Walk through it", state:"stopped", why:"Stopped by you", workId:"work-2", agent:"Claude Code", agentId:"claude", isChecking:true, startedAt:T0 + 240_000, endedAt:T0 + 280_000, durationMs:40_000 },
      { id:"fix", name:"Fix what needs fixing", state:"skipped", why:"Workflow stopped", workId:"", fixes:"review", fixesOn:"p0p1" },
    ],
  };
  const stoppedLine = {
    ...line,
    workflowRuns:[stoppedRun1, run2],
    stations:line.stations.map(s => (s.id === "work-2" ? { ...s, state:"off", off:"stopped", review:undefined } : s)),
  };
  const stoppedUi = loadLineUi({ line:stoppedLine, files:designFiles });
  const stoppedTask1 = stoppedUi.document.querySelector("#lt-task-ask-1");
  assert.equal(stoppedTask1.querySelector(".lt-res")?.dataset.step, "work-1", "past stopped workflow still surfaces Step 1's result");
  assert.equal(stoppedTask1.querySelector("[data-act='wf-line-retry-step']"), null, "past stopped workflow omits current-line Run again button");
  assert.equal(stoppedTask1.querySelector("[data-act='wf-line-finish']"), null, "past stopped workflow omits current-line Finish without it button");
});

test("past workflow preserves finishWithoutStep final state, retried attempts, and removed workflow definitions across later runs", async t => {
  const f = makeServerFixture(t);

  // Run 1: start a custom workflow, finish Step 1, stop Step 2, click "Finish without it" (final state = done), then delete the custom workflow!
  const customMd = `---
format: 1
id: custom-design-check
name: Custom design check
version: 1.0.0
description: Custom two-step design flow.
not for: Anything else.
author: Test
---

# Custom design check

## Step 1 · Sketch
- id: sketch
- type: normal
- role: design

Sketch it.

## Step 2 · Inspect
- id: inspect
- type: review
- role: review
- checks: sketch

Inspect it.
`;
  const created = f.service.workflows.create({ from:"blank", name:"Custom design check" });
  const customId = created.workflow?.id || created.id;
  f.service.workflows.save(customId, { files:[{ path:"workflow.md", text:customMd.replace(/custom-design-check/g, customId) }] });

  f.plans.push(
    { result:`<!-- penecho: workflow="${customId}" -->\nCreated custom mockup.` },
    { delay:15_000, result:"Review: P0=0 P1=0 P2=0 P3=0" },
  );
  const { slug } = await f.service.request(f.project, { text:"Make custom mockup", topic:"new", preset:"p-claude" });
  await until(() => f.calls.length === 2 && f.service.heldWorks(f.project, slug).length === 1, "Step 2 running");
  await f.service.stopWork(f.project, slug);
  await f.service.act(f.project, slug, "workflow-finish", {});
  await f.rest(slug);

  // Delete the custom workflow before Run 2 starts.
  f.service.workflows.remove(customId);

  // Run 2: coding workflow on the same Line.
  f.plans.push(
    { result:'<!-- penecho: workflow="coding" -->\nImplemented the custom mockup.' },
    { result:"Verified.\nReview: P0=0 P1=0 P2=0 P3=0" },
  );
  await f.service.request(f.project, { text:"Implement custom mockup", topic:slug, preset:"p-claude" });
  await f.rest(slug);

  const view = f.lineView(slug);
  assert.equal(view.workflowRuns.length, 2, "both deleted custom Run 1 and Run 2 are present");
  const past1 = view.workflowRuns[0];
  assert.equal(past1.run, 1);
  assert.equal(past1.id, customId);
  assert.equal(past1.state, "done", "finishWithoutStep's done state is preserved even after a later workflow runs");
  assert.equal(past1.resultStepId, "work-1", "deleted historical workflow still keeps Step 1 as resultStepId");
  assert.equal(past1.steps.length, 2, "deleted historical workflow synthesizes steps from its ran Works");
  assert.equal(past1.steps[1].isChecking, true, "stopped inspect step retains checking metadata");
});
