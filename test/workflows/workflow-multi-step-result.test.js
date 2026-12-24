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
const F = require("../../modules/projects/format.js");
const Workflows = require("../../modules/workflows/workflows.js");
const WorkflowRun = require("../../modules/workflows/workflow-run.js");
const WorkflowContext = require("../../modules/workflows/workflow-context.js");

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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wf-multi-res-"));
  const directory = path.join(root, "state");
  fs.mkdirSync(directory, { recursive:true });

  const script = path.join(root, "runner.cjs");
  fs.writeFileSync(script, `
const plan = JSON.parse(process.argv[2]), resume = process.argv[3], say = o => console.log(JSON.stringify(o));
require("node:readline").createInterface({ input:process.stdin }).once("line", line => {
  require("node:fs").writeFileSync(plan.promptFile, JSON.parse(line).message.content.map(p => p.text || "").join(""));
  const id = resume || plan.session;
  say({ type:"system", subtype:"init", session_id:id, model:plan.model || "fixture" });
  say({ type:"assistant", message:{ id:plan.promptFile, model:plan.model || "fixture", usage:{ input_tokens:20, cache_read_input_tokens:0, cache_creation_input_tokens:0, output_tokens:20 }, content:[{ type:"text", text:plan.result || "Done." }] } });
  setTimeout(() => {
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
  const project = service.store.create({ name:"Workflow multi-step test", docsPath:path.join(root, "docs") });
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

function makeDocAndRunState(wfMd, stepWorks = [], { state = "done", historical = false } = {}) {
  const parsed = Workflows.parse(wfMd);
  assert.equal(parsed.ok, true, `Workflow parse errors: ${JSON.stringify(parsed.errors)}`);
  const wf = parsed.workflow;
  const worksByStep = new Map();
  const allWorksByStep = new Map();
  const worksByRoundStep = new Map();
  const detailByWorkId = new Map();
  const docSteps = [{ id:"ask-1", index:0, kind:"ask", text:"Do the job" }];

  for (const item of stepWorks) {
    const round = item.round || 1;
    const w = {
      id:item.workId,
      index:docSteps.length,
      kind:"work",
      who:item.who || "claude",
      done:item.done !== false,
      off:item.off || "",
      out:item.text || "",
    };
    docSteps.push(w);
    if (!allWorksByStep.has(item.stepId)) allWorksByStep.set(item.stepId, []);
    allWorksByStep.get(item.stepId).push(w);
    if (w.off !== "discarded") {
      worksByStep.set(item.stepId, w);
      worksByRoundStep.set(`${item.stepId}@${round}`, w);
    }
    detailByWorkId.set(w.id, {
      rel:`works/demo/${w.id}.md`,
      front:{
        "workflow step":item.stepId,
        "workflow run":"1",
        ...(round > 1 ? { "workflow round":String(round) } : {}),
        ...(item.next ? { next:JSON.stringify(item.next) } : {}),
      },
      resultText:item.text || "",
    });
  }
  const doc = { front:{}, steps:docSteps };
  const runState = {
    id:wf.id,
    format:wf.format || 1,
    name:wf.name,
    run:1,
    state,
    ...(historical ? { historical:true } : {}),
    workflow:wf,
    worksByStep,
    allWorksByStep,
    worksByRoundStep,
    detailByWorkId,
    verdicts:new Map(),
    steps:wf.steps.map(s => ({
      id:s.id,
      name:s.name,
      type:s.type,
      isChecking:Boolean(s.isChecking),
      state:worksByStep.get(s.id)?.done ? "done" : "skipped",
      workId:worksByStep.get(s.id)?.id || "",
    })),
  };
  return { doc, runState, wf };
}

function loadLineUi({ line, files = [], docs = {}, failDocs = new Set(), wfRules = {} } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  if (window.Element?.prototype) {
    window.Element.prototype.scrollTo ||= () => {};
    window.Element.prototype.scrollIntoView ||= () => {};
  }
  const calls = [], toasts = [], copied = [], loadedDocs = [];
  const ACT = {};
  const LINE_STATUS = require("../../packages/shared/line-status.js");
  const proj = { id:"p1", name:"PenEcho", rev:"r1", docsPath:"/docs/penecho", vault:{ path:"/docs/penecho" }, lines:[line], files, pictures:[] };
  const S = { cur:"p1", route:{ view:"line", line:line.id }, lineFolded:true, lineRawThread:false, lineSel:null, thisComputer:true, docs:{} };
  for (const [rel, text] of Object.entries(docs)) {
    S.docs[`p1:${rel}`] = { path:rel, md:text };
  }
  const WF = {
    loaded:true,
    canRun:true,
    rules:{ enabled:true, showSteps:true, showTrail:true, allowChange:true, ...wfRules },
    list:[
      { id:"small-bug-fix", name:"Small bug fix", description:"Fix a bug.", enabled:true, valid:true },
      { id:"coding", name:"Coding task", description:"Build then review.", enabled:true, valid:true },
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
    canvasByPath:() => null,
    canvasForFilePath:() => null,
    canvasForExplorerPath:() => null,
    canvasPage:() => null,
    isStandalonePagePath:(_p, rel) => /\.html?$/i.test(String(rel || "")),
    pageTitleFor:(_p, rel, title) => title || String(rel || "").split("/").pop(),
    outputName:(_p, o) => o?.title || String(o?.path || "").split("/").pop(),
    outputThere:(_p, o) => Boolean(o?.path),
    resolvePath:(fromFile, href) => {
      if (/^(data:|https?:|blob:|#)/.test(href)) return href;
      const parts = String(fromFile || "").split("/").slice(0, -1);
      for (const seg of String(href || "").split("/")) {
        if (seg === "..") parts.pop();
        else if (seg && seg !== ".") parts.push(seg);
      }
      return parts.join("/");
    },
    linkedPath:(fromFile, href) => ctx.resolvePath(fromFile, href),
    fileUrl:(p, rel) => `/api/lines/${p.id}/file?path=${encodeURIComponent(rel)}`,
    assetUrl:(p, rel) => `/api/lines/${p.id}/file?path=${encodeURIComponent(rel)}`,
    docsFile:(p, rel) => `${p?.docsPath || "/docs"}/${rel}`,
    pathFor:id => `/projects/${id}`,
    routeToHash:() => "#",
    apiUrl:rel => `/api/lines${rel}`,
    shortPath:p => String(p || ""),
    canCopyFiles:() => false,
    docById:(rel, p) => S.docs[`${p?.id || "p1"}:${rel}`] || null,
    mdSection:(md, name) => {
      const m = new RegExp(`^##\\s+${name}\\s*\\n([\\s\\S]*?)(?=^##\\s+|$)`, "im").exec(String(md || ""));
      return m ? m[1].trim() : "";
    },
    resultParts:(p, s, doc) => {
      const md = doc?.md || "";
      const sec = ctx.mdSection(md, "Result") || s.fullOut || s.out || "";
      const pics = (s.pictures || []).map(x => ({ path:x.path }));
      const links = (s.outputs || []).filter(o => o.path).map(o => ({ path:o.path }));
      return { pics, links, text:sec, stopped:"" };
    },
    latestWork:l => (l.stations || []).findLast(x => x.kind === "work") || null,
    madeByLatest:() => [],
    copyText:async (text, label) => { copied.push({ text, label }); },
    api:async (url, opts = {}) => {
      calls.push({ url, method:opts.method || "GET", body:opts.body });
      if (String(url).includes("/activity")) return { rows:[], seq:0, running:false, started:0, now:"", nows:{}, reviews:{} };
      if (String(url).includes("/diff")) return { files:[] };
      return { ok:true };
    },
    act:async (l, verb, body) => { calls.push({ url:`/topics/${l.slug}/${verb}`, method:"POST", body }); return { ok:true }; },
    toast:m => toasts.push(m),
    renderRail:() => {}, loadState:async () => {},
    loadDoc:async (p, rel) => {
      loadedDocs.push(rel);
      if (failDocs.has(rel)) throw new Error(`Failed to load ${rel}`);
      return S.docs[`${p.id}:${rel}`] || { path:rel, md:"" };
    },
    openQuestions:() => [], isPinned:() => false,
    lineState:() => line.status || "done",
    currentStation:l => l.stations[l.stations.length - 1] || null,
    stateChip:() => "", projectsToggleHTML:() => "", chatButtons:() => "",
    availableAgents:() => [{ id:"antigravity" }, { id:"claude" }, { id:"codex" }],
    composerHTML:() => '<div class="composer"></div>',
    syncComposer:() => {}, focusComposer:() => {}, syncHash:() => {},
    reducedMotion:() => true, workPanelDocked:() => true,
    can:() => true, canMerge:() => false, canRate:() => true,
    reviewMark:() => "", ratingBadge:() => "", orchRatingBadge:() => "",
    nodeIcon:() => "", stepLabel:s => s?.label || "Work",
    lineWorking:l => Boolean(l?.running),
    branchChip:() => "", parentBarHTML:() => "", walkHTML:() => "",
    renderLineHeader:() => {}, subLinesOf:() => [],
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/markdown.js"), ctx, { filename:"markdown.js" });
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/line.js"), ctx, { filename:"line.js" });

  document.querySelector("#view").innerHTML = `
    <section class="lp is-tasks-view" id="linePage">
      <div id="lpHead"></div>
      <div id="lpScroll"><div id="lpTasks"></div><div id="lpThread" hidden></div><div id="lpLifecycle"></div></div>
      <aside id="lpPanel" hidden></aside>
    </section>`;
  ctx.paintLineLifecycle(proj, line);
  return { ctx, document, window, ACT, S, WF, proj, line, calls, toasts, copied, loadedDocs };
}

test("1. Work -> Review -> skipped Fix: single resultStep, Step 1 main-body prompt contract, and 1-step zero overhead", async t => {
  const fx = makeServerFixture(t);

  // Verify 1-step workflows spend zero extra prompt tokens.
  const quickWf = fx.service.workflows.get("quick-bug-fix").workflow;
  assert.equal(WorkflowContext.resultContractSays({ workflow:quickWf, step:quickWf.steps[0], stepIndex:0 }), "");
  const quickInline = WorkflowContext.step1InlineSays({ workflow:quickWf });
  assert.doesNotMatch(quickInline, /Result format:/);

  // Run small-bug-fix (Fix -> Review -> skipped Fix what the review found).
  fx.plans.push(
    { result:"Fixed the null pointer in parser.\n\n- ✓ 12/12 unit tests passed\n\n<!-- penecho: next=\"Add docs | Document the parser edge case\" -->" },
    { result:"Everything looks solid.\n\nReview: P0=0 P1=0 P2=0 P3=0" },
  );
  const created = await fx.service.request(fx.project, {
    text:"Fix null pointer in parser",
    topic:"new",
    workflow:"small-bug-fix",
    preset:"p-claude",
  });
  await fx.rest(created.slug);

  const step1Prompt = fx.calls[0].prompt();
  assert.match(step1Prompt, /Result format: Your result stays as the main workflow Result/);
  assert.match(step1Prompt, /its reply is shown under its own step when clicked rather than below yours/);

  const view = fx.lineView(created.slug);
  assert.equal(view.workflow.state, "done");
  assert.equal(view.workflow.resultStepId, "work-1");
  assert.equal(view.workflow.mainResultStepId, "work-1");
  assert.deepEqual(view.workflow.resultSteps, [
    { stepId:"fix", name:"Fix", workId:"work-1" },
  ]);
  assert.match(view.result.text, /Fixed the null pointer in parser/);
  assert.doesNotMatch(view.result.text, /Everything looks solid/);
  assert.doesNotMatch(view.result.text, /### /);
});

test("2. Work -> Review (P1) -> Fix: single main Result (Step 1), Fix owns resultStepId & next buttons, askingOn ignores resolved earlier questions, prompt & skill aligned", async t => {
  const fx = makeServerFixture(t);

  // Verify take-review-findings skill has no "only result" or "appended below" conflict.
  const skillPath = path.join(__dirname, "../../modules/workflows/library/_shared/skills/take-review-findings.md");
  const skillText = fs.readFileSync(skillPath, "utf8");
  assert.doesNotMatch(skillText, /only result the person reads/i);
  assert.match(skillText, /shown under this fix step when opened/i);

  fx.plans.push(
    {
      // Include a trailing question in Step 1 prose to verify operationalResultText prevents askingOn from reopening it after Step 3 finishes!
      result:"Implemented cache invalidation for user sessions.\n\nShould we also flush guest sessions?\n\n- ✓ 38/38 tests passed\n\nNot checked: live redis cluster",
    },
    {
      result:"Found one serious issue:\n- [P1] Stale TTL kept on logout in `session.js:44`.\n\nReview: P0=0 P1=1 P2=0 P3=0",
    },
    {
      result:"Fixed the logout TTL bug in `session.js:44` and verified logout clears the key.\n\nAll session paths now expire cleanly.\n\n- ✓ 52/52 tests passed\n\nNot checked: none\n\n<!-- penecho: next=\"Ship release | Tag and ship the session fix\" -->",
    },
  );
  const created = await fx.service.request(fx.project, {
    text:"Invalidate user sessions on logout",
    topic:"new",
    workflow:"small-bug-fix",
    preset:"p-claude",
  });
  await fx.rest(created.slug);

  assert.equal(fx.calls.length, 3, "Fix -> Review -> Rework all ran");
  const fixPrompt = fx.calls[2].prompt();
  assert.match(fixPrompt, /Result format: The earlier main step stays as the main workflow Result; your reply is shown under this fix step in the workflow list when clicked \(not appended below the main Result\)\./);
  assert.match(fixPrompt, /Do not repeat or rewrite earlier summaries or unchanged files/);
  assert.match(fixPrompt, /close with one brief finishing takeaway/);
  assert.match(fixPrompt, /shown under this fix step when opened/);

  const view = fx.lineView(created.slug);
  assert.equal(view.workflow.state, "done");
  assert.equal(view.workflow.resultStepId, "work-3", "Final substantive Fix step owns resultStepId");
  assert.equal(view.workflow.mainResultStepId, "work-1", "Step 1 stays as the single mainResultStepId");
  assert.deepEqual(view.workflow.resultSteps, [
    { stepId:"fix", name:"Fix", workId:"work-1" },
    { stepId:"fix-findings", name:"Fix what the review found", workId:"work-3" },
  ]);

  // line.result.text uses ONLY the main step (Step 1) and excludes Step 2 review & Step 3 fix text.
  assert.match(view.result.text, /^Implemented cache invalidation for user sessions\./);
  assert.doesNotMatch(view.result.text, /### Fix what the review found/);
  assert.doesNotMatch(view.result.text, /Fixed the logout TTL bug/);
  assert.doesNotMatch(view.result.text, /Found one serious issue/);

  // askingOn used operationalResultText (work-3 only), so Step 1's question did NOT reopen asking.
  assert.equal(view.asking, null, "Earlier step's question must not reopen askingOn");

  // Next buttons attached to work-3 (final action owner).
  const work3Det = fx.service.detailOf(fx.project, `works/${created.slug}/work-3.md`);
  const nextBtns = JSON.parse(work3Det.front.next || "[]");
  assert.ok(nextBtns.some(b => b.label === "Ship release"), "Next button attached to final resultStepId work-3");
});

test("3. Plan -> Build -> Review -> Fix (3+ substantive steps): resultSteps preserves all 3 in definition order", () => {
  const wfMd = `---
format: 1
id: plan-build-review-fix
name: Plan and build
version: 1.0.0
description: Plan, build, review, and fix.
not for: One-line edits.
---

# Plan and build

## Step 1 · Plan
- id: plan
- type: normal
- role: planning

Write the plan.

## Step 2 · Build
- id: build
- type: normal
- role: coding

Implement the plan.

## Step 3 · Review
- id: review
- type: review
- role: review
- checks: build

Review the implementation.

## Step 4 · Fix findings
- id: fix
- type: normal
- role: coding
- when: review found P0 or P1

Fix serious findings.
`;
  const { doc, runState, wf } = makeDocAndRunState(wfMd, [
    { stepId:"plan", workId:"work-1", text:"Agreed on 2-tier architecture." },
    { stepId:"build", workId:"work-2", text:"Built tier 1 and tier 2 modules." },
    { stepId:"review", workId:"work-3", text:"[P1] Missing error guard.\nReview: 0 P0, 1 P1, 0 P2, 0 P3" },
    { stepId:"fix", workId:"work-4", text:"Added error guard and regression test." },
  ]);

  const resultSteps = WorkflowRun.resultStepsOf(doc, runState);
  assert.deepEqual(resultSteps, [
    { stepId:"plan", name:"Plan", workId:"work-1" },
    { stepId:"build", name:"Build", workId:"work-2" },
    { stepId:"fix", name:"Fix findings", workId:"work-4" },
  ]);
  const mainStep = WorkflowRun.mainResultStepOf(doc, runState);
  assert.deepEqual(mainStep, { stepId:"build", name:"Build", workId:"work-2" });
  const resWork = WorkflowRun.resultStep(doc, runState);
  assert.equal(resWork.id, "work-4");

  // Fallback when all completed substantive steps are conditional: returns the first completed substantive step.
  const allCond = makeDocAndRunState(wfMd, [
    { stepId:"review", workId:"work-3", text:"[P1] Needs fix.\nReview: 0 P0, 1 P1, 0 P2, 0 P3" },
    { stepId:"fix", workId:"work-4", text:"Fixed findings." },
  ]);
  assert.deepEqual(WorkflowRun.mainResultStepOf(allCond.doc, allCond.runState), { stepId:"fix", name:"Fix findings", workId:"work-4" });

  // Verify step-role result contracts: Plan defers to later main step, Build is main Result, Fix stays under its own step.
  const p1 = WorkflowContext.resultContractSays({ workflow:wf, step:wf.steps[0], stepIndex:0, hasPriorSubstantive:false });
  assert.match(p1, /shown under this step in the workflow list while a later step produces the main workflow Result/);
  const p2 = WorkflowContext.resultContractSays({ workflow:wf, step:wf.steps[1], stepIndex:1, hasPriorSubstantive:true });
  assert.match(p2, /Your result is shown as the main workflow Result/);
  assert.match(p2, /later post-review fix step appears under its own step when clicked/);
  const p4 = WorkflowContext.resultContractSays({ workflow:wf, step:wf.steps[3], stepIndex:3, hasPriorSubstantive:true });
  assert.match(p4, /earlier main step stays as the main workflow Result; your reply is shown under this fix step in the workflow list when clicked/);

  // Verify intermediate substantive step with a definite later non-fix substantive step defers to the later step.
  const threeDefiniteWf = {
    id:"three-definite",
    steps:[
      { id:"plan", type:"normal", isChecking:false, optional:false, when:{ kind:"always" } },
      { id:"build", type:"normal", isChecking:false, optional:false, when:{ kind:"always" } },
      { id:"summary", type:"normal", isChecking:false, optional:false, when:{ kind:"always" } },
    ],
  };
  const midPrompt = WorkflowContext.resultContractSays({ workflow:threeDefiniteWf, step:threeDefiniteWf.steps[1], stepIndex:1, hasPriorSubstantive:true });
  assert.match(midPrompt, /while a later step produces the main workflow Result/);
});

test("4. format: 2 Grill -> Review -> Synthesize, legacy historical panel read tolerance, Grill -> Spec -> Loop[Build x 3 -> Verify], warm delta resume & pure-Grill fallback", () => {
  // 4a. format: 2 Grill -> Synthesize (and pure-Grill fallback)
  const grillSynthMd = `---
format: 2
id: test-grill-synth
name: Grill and synthesize
version: 1.0.0
description: Clarify requirements and produce a recommendation.
not for: Simple tasks.
---

# Grill and synthesize

## Step 1 · Align
- id: grill
- type: grill
- role: planning

Clarify the decision.

## Step 2 · Synthesize
- id: synth
- type: normal
- role: planning

Synthesize the final recommendation.
`;
  const rt = makeDocAndRunState(grillSynthMd, [
    { stepId:"grill", workId:"work-1", text:"Pinned decision criteria." },
    { stepId:"synth", workId:"work-2", text:"Final recommendation: adopt Option B." },
  ]);
  assert.deepEqual(WorkflowRun.resultStepsOf(rt.doc, rt.runState), [
    { stepId:"synth", name:"Synthesize", workId:"work-2" },
  ]);
  assert.deepEqual(WorkflowRun.mainResultStepOf(rt.doc, rt.runState), { stepId:"synth", name:"Synthesize", workId:"work-2" });
  assert.equal(WorkflowRun.resultStep(rt.doc, rt.runState).id, "work-2");

  // Pure-Grill fallback when only Grill ran and workflow finished.
  const pureGrill = makeDocAndRunState(grillSynthMd, [
    { stepId:"grill", workId:"work-1", text:"Clarified scope and answered everything." },
  ], { state:"done" });
  assert.deepEqual(WorkflowRun.resultStepsOf(pureGrill.doc, pureGrill.runState), [
    { stepId:"grill", name:"Align", workId:"work-1" },
  ]);
  assert.deepEqual(WorkflowRun.mainResultStepOf(pureGrill.doc, pureGrill.runState), { stepId:"grill", name:"Align", workId:"work-1" });
  assert.equal(WorkflowRun.resultStep(pureGrill.doc, pureGrill.runState).id, "work-1");

  // Historical read tolerance: a completed legacy round-table@2.0.0 run (with a panel step in its parsed frozen AST)
  // still excludes the legacy panel step from main results and surfaces Synthesize cleanly.
  const legacyRoundTableMd = `---
format: 2
id: round-table
name: Round table
version: 2.0.0
description: Historical panel discussion.
not for: Simple tasks.
---

# Round table

## Step 1 · Align
- id: grill
- type: grill
- role: planning

Clarify the decision.

## Step 2 · Discuss
- id: discuss
- type: panel
- role: planning

Debate options.

## Step 3 · Synthesize
- id: synth
- type: normal
- role: planning
- inputs: discuss

Synthesize the final recommendation.
`;
  const parsedLegacy = Workflows.parse(legacyRoundTableMd);
  assert.equal(parsedLegacy.ok, false, "new/edited type: panel workflows are rejected");
  assert.ok(parsedLegacy.workflow, "frozen AST remains readable for historical completed Tasks");
  const legacyWf = parsedLegacy.workflow;
  const legacyDoc = F.parseLine(`---\nid: PE-HIST\nstatus: done\nworkflow: round-table@2.0.0\nworkflow run: 1\nworkflow state: done\nworkflow panel: 1/discuss/1/2\n---\n\n# Historical\n\n## Ask · 2026-12-10 10:00\nDecide option A vs B\n\n## [x] Work 1 · @claude · 1 min\nCriteria.\n\n## [x] Work 2 · @claude · 1 min\nPanel rollup.\n\n## [x] Work 3 · @claude · 1 min\nFinal recommendation: adopt Option B.\n`);
  const legacyRunState = WorkflowRun.stateOf(legacyDoc, {
    workflows:{ get:() => null, getRules:() => Workflows.DEFAULT_RULES },
    readDetail:w => ({
      front:{ "workflow run":"1", "workflow step":w.id === "work-1" ? "grill" : w.id === "work-2" ? "discuss" : "synth" },
      resultText:w.out || "",
    }),
  });
  assert.ok(legacyRunState, "historical round-table@2.0.0 Task renders cleanly via fallback steps");
  const legacyWithFrozen = {
    ...legacyRunState,
    workflow:legacyWf,
  };
  assert.deepEqual(WorkflowRun.resultStepsOf(legacyDoc, legacyWithFrozen), [
    { stepId:"synth", name:"Synthesize", workId:"work-3" },
  ]);
  assert.equal(WorkflowRun.mainResultStepOf(legacyDoc, legacyWithFrozen).workId, "work-3");
  assert.equal(WorkflowRun.resultStep(legacyDoc, legacyWithFrozen).id, "work-3");

  // 4b. feature-dev / goal-loop shape: Grill -> Spec -> Loop[Build x 3 -> Verify]
  const loopMd = `---
format: 2
id: test-feature-loop
name: Feature loop
version: 1.0.0
description: Spec and iterative build loop.
not for: Tiny fixes.
---

# Feature loop

## Step 1 · Grill
- id: grill
- type: grill
- role: planning

Clarify requirements.

## Step 2 · Spec
- id: spec
- type: normal
- role: planning

Write the design spec.

## Loop · Build and verify
- id: build-loop
- max rounds: 3
- until: verify checks pass
- on limit: pause

### Step 1 · Build
- id: build
- type: normal
- role: coding
- continues: self

Build the feature.

### Step 2 · Verify
- id: verify
- type: review
- role: review
- checks: build
- verdict: checklist

Verify every acceptance criterion.
`;
  const fl = makeDocAndRunState(loopMd, [
    { stepId:"grill", workId:"work-1", text:"Agreed criteria C1, C2." },
    { stepId:"spec", workId:"work-2", text:"Architecture spec finalized." },
    { stepId:"build", workId:"work-3", round:1, text:"Build round 1 draft." },
    { stepId:"verify", workId:"work-4", round:1, text:"- [FAIL] C2 | edge case" },
    { stepId:"build", workId:"work-5", round:2, text:"Build round 2 update." },
    { stepId:"verify", workId:"work-6", round:2, text:"- [UNVERIFIED] C2 | missing test" },
    { stepId:"build", workId:"work-7", round:3, text:"Build round 3 complete with all checks passing." },
    { stepId:"verify", workId:"work-8", round:3, text:"- [PASS] C1 | ok\n- [PASS] C2 | ok" },
  ]);
  const flResultSteps = WorkflowRun.resultStepsOf(fl.doc, fl.runState);
  assert.deepEqual(flResultSteps, [
    { stepId:"spec", name:"Spec", workId:"work-2" },
    { stepId:"build", name:"Build", workId:"work-7", round:3 },
  ]);
  assert.deepEqual(WorkflowRun.mainResultStepOf(fl.doc, fl.runState), { stepId:"build", name:"Build", workId:"work-7", round:3 });
  assert.equal(WorkflowRun.resultStep(fl.doc, fl.runState).id, "work-7");

  // Verify warm isDeltaResume prompt includes loop replacement result contract!
  const loopBlk = fl.wf.blocks.find(b => b.kind === "loop");
  const buildStep = fl.wf.steps.find(s => s.id === "build");
  const warmPrompt = WorkflowContext.stepSaysV2({
    workflow:fl.wf,
    step:buildStep,
    stepIndex:2,
    totalSteps:4,
    loop:loopBlk,
    loopRound:2,
    resumedSession:true,
    findings:"- [FAIL] C2 | edge case",
    hasPriorSubstantive:true,
    isLoopReplacement:true,
  });
  assert.match(warmPrompt, /continuing step "Build" in your existing session/);
  assert.match(warmPrompt, /Result format: Your reply replaces your earlier round's result as the main workflow Result \(earlier steps stay under their own steps in the workflow list\)\./);

  // Verify cold reset prompt uses updated prevRoundWorkFile wording and self-contained loop replacement contract when !hasPriorSubstantive (goal-loop shape).
  const coldPrompt = WorkflowContext.stepSaysV2({
    workflow:fl.wf,
    step:buildStep,
    stepIndex:2,
    totalSteps:4,
    loop:loopBlk,
    loopRound:2,
    resumedSession:false,
    prevRoundWorkFile:"/docs/works/demo/work-3.md",
    hasPriorSubstantive:false,
    isLoopReplacement:true,
  });
  assert.match(coldPrompt, /fresh session reset — read to carry forward valid outcomes/);
  assert.match(coldPrompt, /Result format: Your reply replaces your earlier round's result as the main workflow Result\./);

  // 4c. goal-loop shape: Grill -> Loop[Work x 2 -> Verify] picks latest Work round as mainResultStepOf.
  const goalLoopMd = loopMd.replace(/## Step 2 · Spec[\s\S]*?(?=## Loop)/, "");
  const gl = makeDocAndRunState(goalLoopMd, [
    { stepId:"grill", workId:"work-1", text:"Criteria C1." },
    { stepId:"build", workId:"work-2", round:1, text:"Work round 1." },
    { stepId:"verify", workId:"work-3", round:1, text:"- [FAIL] C1 | missing" },
    { stepId:"build", workId:"work-4", round:2, text:"Work round 2 final." },
    { stepId:"verify", workId:"work-5", round:2, text:"- [PASS] C1 | ok" },
  ]);
  assert.deepEqual(WorkflowRun.mainResultStepOf(gl.doc, gl.runState), { stepId:"build", name:"Build", workId:"work-4", round:2 });
});

test("5. Lines UI rendering, deliverables carry-forward & dedupe, authoritative verification, folded view, preloading & Copy Result", async () => {
  const t0 = Date.now() - 240_000;
  const work1Detail = "works/demo/work-1.md";
  const work2Detail = "works/demo/work-2.md";
  const work3Detail = "works/demo/work-3.md";

  const work1Md = `---
who: @claude
---

## Result

Built the session cache invalidation layer with token cleanup.

Added the core cache manager and preview mock ([Session Notes](../../files/demo/session-notes.md)).

- ✓ 38/38 tests passed
- ✓ Session store unit coverage verified

Not checked: live logout TTL expiry
`;
  const work2Md = `---
who: @codex
---

## Result

Found 1 serious issue in logout path:
- [P1] Logout leaves stale TTL key in \`session.js:44\`.

Not checked: browser e2e suite

Review: 0 P0, 1 P1, 0 P2, 0 P3
`;
  const work3Md = `---
who: @claude
---

## Result

Fixed the stale TTL bug in \`session.js:44\` and confirmed keys expire immediately.

Updated [Session Notes](../../files/demo/session-notes.md) and added [Fix Notes](../../files/demo/fix-notes.md). All session invalidation paths are now verified end to end.

- ✓ 52/52 tests passed

Not checked: none
`;

  const files = [
    { path:"files/demo/architecture.html", size:1200, mtime:t0 + 50_000 },
    { path:"files/demo/overview.png", size:8000, mtime:t0 + 60_000 },
    { path:"files/demo/session-notes.md", size:500, mtime:t0 + 70_000 },
    { path:"files/demo/fix-notes.md", size:400, mtime:t0 + 210_000 },
  ];

  const line = {
    id:"l-multi", slug:"demo", title:"Session cache invalidation", status:"done",
    pictures:[],
    workflow:{
      id:"small-bug-fix", name:"Small bug fix", description:"Fix cleanly.",
      run:1, state:"done", canChange:false, step1WorkId:"work-1", resultStepId:"work-3",
      resultSteps:[
        { stepId:"fix", name:"Fix", workId:"work-1" },
        { stepId:"rework", name:"Fix what the review found", workId:"work-3" },
      ],
      startedAt:t0, endedAt:t0 + 240_000, totalDurationMs:240_000,
      steps:[
        { id:"fix", name:"Fix", type:"normal", isChecking:false, state:"done", why:"", workId:"work-1", agent:"Claude Code", agentId:"claude", startedAt:t0, endedAt:t0 + 100_000, durationMs:100_000 },
        { id:"review", name:"Review", type:"review", isChecking:true, state:"done", why:"", workId:"work-2", agent:"Codex", agentId:"codex", review:{ verdict:{ p0:0, p1:1, p2:0, p3:0 }, findings:[] }, startedAt:t0 + 100_000, endedAt:t0 + 160_000, durationMs:60_000 },
        { id:"rework", name:"Fix what the review found", type:"normal", isChecking:false, fixes:"review", state:"done", why:"", workId:"work-3", agent:"Claude Code", agentId:"claude", startedAt:t0 + 160_000, endedAt:t0 + 240_000, durationMs:80_000 },
      ],
    },
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Invalidate user sessions on logout", when:"2026-12-12 10:00" },
      {
        id:"work-1", index:1, kind:"work", label:"Work 1", state:"done", agent:"claude",
        detail:work1Detail,
        out:"Built the session cache invalidation layer with token cleanup.",
        pictures:[{ path:"files/demo/overview.png", title:"Cache Overview" }],
        outputs:[
          { kind:"page", path:"files/demo/architecture.html", title:"Architecture Prototype" },
          { kind:"document", path:"files/demo/session-notes.md", title:"Session Notes (v1)" },
        ],
        files:[], startedAt:t0, endedAt:t0 + 100_000,
      },
      { id:"ask-2", index:2, kind:"ask", via:"Workflow", workflow:{ run:1, step:"review" }, text:'Workflow "Small bug fix": Review.' },
      {
        id:"work-2", index:3, kind:"work", label:"Work 2", state:"done", agent:"codex",
        detail:work2Detail,
        out:"Found 1 serious issue in logout path.",
        review:{ p0:0, p1:1, p2:0, p3:0 },
        pictures:[], outputs:[], files:[], startedAt:t0 + 100_000, endedAt:t0 + 160_000,
      },
      { id:"ask-3", index:4, kind:"ask", via:"Workflow", workflow:{ run:1, step:"rework" }, text:'Workflow "Small bug fix": Fix what the review found.' },
      {
        id:"work-3", index:5, kind:"work", label:"Work 3", state:"done", agent:"claude",
        detail:work3Detail,
        out:"Fixed the stale TTL bug in session.js:44 and confirmed keys expire immediately.",
        pictures:[],
        outputs:[
          { kind:"document", path:"files/demo/session-notes.md", title:"Session Notes (Updated)" },
          { kind:"document", path:"files/demo/fix-notes.md", title:"Fix Notes" },
        ],
        files:[], startedAt:t0 + 160_000, endedAt:t0 + 240_000,
      },
    ],
  };

  const ui = loadLineUi({
    line,
    files,
    docs:{
      [work1Detail]:work1Md,
      [work2Detail]:work2Md,
      [work3Detail]:work3Md,
    },
  });

  // A pause keeps the substantive result visible without completing the workflow.
  for (const state of ["paused", "running"]) {
    const view = loadLineUi({
      line:{ ...line, status:state === "paused" ? "waiting" : "working", workflow:{ ...line.workflow, state } },
      files,
      docs:{ [work1Detail]:work1Md, [work2Detail]:work2Md, [work3Detail]:work3Md },
    });
    const results = view.document.querySelectorAll("#lpTasks .lt-res");
    assert.equal(results.length, state === "paused" ? 1 : 0, state);
    if (state === "paused") {
      assert.match(results[0].textContent, /Built the session cache invalidation layer/);
      assert.doesNotMatch(results[0].textContent, /Found 1 serious issue/);
      assert.ok(view.document.querySelector(".lp-wf-paused [data-act='wf-line-resume-loop']"));
      assert.ok(view.document.querySelector(".lp-wf-paused [data-act='wf-line-finish']"));
      assert.equal(view.document.querySelector(".q-card.is-waiting-reply"), null, "paused workflow does not render a bogus waiting-for-reply card");
    }
  }

  // 5a. Primary head shows Step 1's lead & opens work-1; NO .lt-res-append blocks rendered; review & Step 3 bodies excluded from .lt-res.
  const resEl = ui.document.querySelector("#lpTasks .lt-res");
  assert.ok(resEl, ".lt-res rendered");
  assert.equal(resEl.dataset.step, "work-3", ".lt-res keeps final action owner work-3");

  const headBtn = resEl.querySelector("button.lt-res-head");
  assert.ok(headBtn, ".lt-res-head button rendered");
  assert.equal(headBtn.dataset.step, "work-1", "Primary head opens Step 1 (work-1)");
  assert.match(headBtn.textContent, /Built the session cache invalidation layer/);

  assert.equal(resEl.querySelectorAll(".lt-res-append").length, 0, "Zero .lt-res-append blocks rendered in main-only Result");
  const resTxt = resEl.querySelector(".lt-res-txt")?.textContent || "";
  assert.doesNotMatch(resTxt, /Fix what the review found/, "Fix step heading is not appended below main Result");
  assert.doesNotMatch(resTxt, /Fixed the stale TTL bug/, "Fix step body is not appended below main Result");

  // Review transcript must NOT appear in .lt-res!
  assert.doesNotMatch(resEl.textContent, /Found 1 serious issue/);

  // Clicking Step 3 in the workflow ledger above opens Step 3 (work-3) in #lpPanel.
  const step3Pick = ui.document.querySelector('#lpTasks .wf-step-pick[data-step="work-3"]');
  assert.ok(step3Pick, "Step 3 ledger row is clickable");
  ui.ACT["line-work"](step3Pick);
  const panel = ui.document.querySelector("#lpPanel");
  assert.equal(panel.hidden, false, "#lpPanel opened from workflow ledger step");
  assert.equal(panel.dataset.step, "work-3");
  assert.equal(step3Pick.getAttribute("aria-pressed"), "true");

  // 5b. Merged deliverables: Step 1 prototype + picture preserved, session-notes.md deduplicated with Step 3's updated title, fix-notes.md included.
  assert.ok(resEl.innerHTML.includes("files/demo/overview.png"), "Step 1 screenshot carried forward");
  assert.ok(resEl.innerHTML.includes("Architecture Prototype"), "Step 1 prototype carried forward");
  const fileChips = [...resEl.querySelectorAll(".lt-out-open")];
  const chipLabels = fileChips.map(el => el.textContent.trim());
  assert.equal(chipLabels.filter(x => x.includes("Session Notes")).length, 1, "Updated path appears only once");
  assert.ok(chipLabels.some(x => x.includes("Session Notes (Updated)")), "Step 3 metadata replaces Step 1 in place");
  assert.ok(chipLabels.some(x => x.includes("Fix Notes")), "Step 3 new deliverable included");

  // 5c. Authoritative verification across the displayed Result + footer:
  // 52/52 supersedes 38/38 everywhere, non-test Step 1 check preserved, and Not checked: none clears Step 1 & Review Not checked!
  const checksEl = resEl.querySelector(".lt-res-checks");
  assert.ok(checksEl, ".lt-res-checks rendered");
  assert.match(checksEl.textContent, /52\/52 tests passed/);
  assert.doesNotMatch(checksEl.textContent, /38\/38 tests passed/, "Stale Step 1 test count must be superseded in footer");
  assert.doesNotMatch(resEl.textContent, /38\/38/, "Superseded Step 1 test count must not remain in displayed Result body");
  assert.match(checksEl.textContent, /Session store unit coverage verified/, "Non-test check from Step 1 backfilled");
  assert.equal(resEl.querySelector(".lt-not"), null, "Resolved Step 1 Not checked & Review Not checked must not appear");
  assert.doesNotMatch(resEl.textContent, /live logout TTL expiry/, "Resolved Step 1 Not checked limitation must not remain in displayed Result body");
  assert.doesNotMatch(resEl.textContent, /browser e2e suite/, "Review Not checked must not appear in displayed Result");
  assert.doesNotMatch(resEl.textContent, /Not checked:\s*none/i, "Explicit Not checked: none boilerplate must not remain in displayed Result body");

  // 5d. Action bar owns work-3, and ACT['lt-copy-result'] copies ONLY the single main result Markdown + deduplicated paths!
  const copyBtn = resEl.querySelector('[data-act="lt-copy-result"]');
  assert.ok(copyBtn, "Copy button rendered");
  assert.equal(copyBtn.dataset.step, "work-3");
  await ui.ACT["lt-copy-result"](copyBtn);
  assert.equal(ui.copied.length, 1, `Copy executed (toasts: ${JSON.stringify(ui.toasts)})`);
  const copiedText = ui.copied[0].text;
  assert.match(copiedText, /^Built the session cache invalidation layer with token cleanup\./);
  assert.doesNotMatch(copiedText, /### Fix what the review found/);
  assert.doesNotMatch(copiedText, /Fixed the stale TTL bug/);
  assert.doesNotMatch(copiedText, /Found 1 serious issue/);
  assert.match(copiedText, /\/docs\/penecho\/files\/demo\/overview\.png/);
  assert.match(copiedText, /\/docs\/penecho\/files\/demo\/session-notes\.md/);
  assert.match(copiedText, /\/docs\/penecho\/files\/demo\/fix-notes\.md/);
  // Verify deduplication of session-notes.md in Attached: list.
  const attachedSection = copiedText.split("\n\nAttached:\n")[1] || "";
  assert.equal((attachedSection.match(/files\/demo\/session-notes\.md/g) || []).length, 1, "Attached paths deduplicated");

  // 5e. Folded summary uses Step 1's summary and merged deliverables across Step 1 + Step 3.
  const model = ui.ctx.lineStepsModel(ui.proj, ui.line);
  const foldedHtml = ui.ctx.foldedResHTML(ui.proj, ui.line, model.tasks[0]);
  assert.match(foldedHtml, /Built the session cache invalidation layer/);
  assert.match(foldedHtml, /Architecture Prototype/);
  assert.match(foldedHtml, /Session Notes \(Updated\)/);
  assert.match(foldedHtml, /Fix Notes/);

  // 5f. Preloading enqueues all resultRuns docs when docs aren't cached yet.
  const uiPreload = loadLineUi({ line, files, docs:{} });
  assert.ok(uiPreload.loadedDocs.includes(work1Detail), "loadTaskDocs enqueues Step 1 result doc");
  assert.ok(uiPreload.loadedDocs.includes(work3Detail), "loadTaskDocs enqueues Step 3 result doc");

  // 5g. Copy error handling: fails cleanly with toast if any required resultRun doc fails to load.
  const uiFail = loadLineUi({
    line,
    files,
    docs:{ [work3Detail]:work3Md },
    failDocs:new Set([work1Detail]),
  });
  const failCopyBtn = uiFail.document.querySelector('[data-act="lt-copy-result"]');
  await uiFail.ACT["lt-copy-result"](failCopyBtn);
  assert.equal(uiFail.copied.length, 0, "Does not copy partial result on load failure");
  assert.ok(uiFail.toasts.length >= 1, "Shows error toast when a required step doc fails to load");

  // 5h. Plan -> Build -> Review -> Fix (large-feature shape) shows ONLY Build (last non-fix substantive step), NOT Plan and NOT Fix.
  const lfLine = {
    id:"l-lf", slug:"lf", title:"Large feature", status:"done", pictures:[],
    workflow:{
      id:"large-feature", name:"Large feature", description:"Plan, build, review, fix.",
      run:1, state:"done", canChange:false, step1WorkId:"work-1", resultStepId:"work-4",
      resultSteps:[
        { stepId:"plan", name:"Plan", workId:"work-1" },
        { stepId:"build", name:"Build", workId:"work-2" },
        { stepId:"fix-findings", name:"Fix what the reviews found", workId:"work-4" },
      ],
      startedAt:t0, endedAt:t0 + 240_000, totalDurationMs:240_000,
      steps:[
        { id:"plan", name:"Plan", type:"normal", isChecking:false, state:"done", workId:"work-1", agent:"Claude Code", agentId:"claude", durationMs:40_000 },
        { id:"build", name:"Build", type:"auto", isChecking:false, state:"done", workId:"work-2", agent:"Claude Code", agentId:"claude", durationMs:100_000 },
        { id:"review", name:"Review", type:"auto", isChecking:true, state:"done", workId:"work-3", agent:"Codex", agentId:"codex", review:{ verdict:{ p0:0, p1:1, p2:0, p3:0 }, findings:[] }, durationMs:50_000 },
        { id:"fix-findings", name:"Fix what the reviews found", type:"auto", isChecking:false, fixes:"review", state:"done", workId:"work-4", agent:"Claude Code", agentId:"claude", durationMs:50_000 },
      ],
    },
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Build the full billing module", when:"2026-12-12 10:00" },
      { id:"work-1", index:1, kind:"work", label:"Work 1", state:"done", agent:"claude", detail:"works/lf/work-1.md", out:"Planned 3 billing parts.", pictures:[], outputs:[], files:[] },
      { id:"work-2", index:2, kind:"work", label:"Work 2", state:"done", agent:"claude", detail:"works/lf/work-2.md", out:"Built the entire billing module and API endpoints.", pictures:[], outputs:[], files:[] },
      { id:"work-3", index:3, kind:"work", label:"Work 3", state:"done", agent:"codex", detail:"works/lf/work-3.md", out:"[P1] Fix invoice rounding.", review:{ p0:0, p1:1, p2:0, p3:0 }, pictures:[], outputs:[], files:[] },
      { id:"work-4", index:4, kind:"work", label:"Work 4", state:"done", agent:"claude", detail:"works/lf/work-4.md", out:"Fixed invoice rounding.", pictures:[], outputs:[], files:[] },
    ],
  };
  const lfUi = loadLineUi({
    line:lfLine,
    docs:{
      "works/lf/work-1.md":"## Result\n\nPlanned 3 billing parts.\n",
      "works/lf/work-2.md":"## Result\n\nBuilt the entire billing module and API endpoints.\n\n- ✓ 24/24 billing tests passed\n",
      "works/lf/work-3.md":"## Result\n\n[P1] Fix invoice rounding.\nReview: P0=0 P1=1 P2=0 P3=0\n",
      "works/lf/work-4.md":"## Result\n\nFixed invoice rounding.\n\n- ✓ 26/26 billing tests passed\n",
    },
  });
  const lfRes = lfUi.document.querySelector("#lpTasks .lt-res");
  assert.equal(lfRes.querySelectorAll(".lt-res-append").length, 0);
  assert.equal(lfRes.querySelector("button.lt-res-head").dataset.step, "work-2", "Build (work-2) is the main Result head");
  assert.match(lfRes.textContent, /Built the entire billing module/);
  assert.doesNotMatch(lfRes.textContent, /Planned 3 billing parts/);
  assert.doesNotMatch(lfRes.textContent, /Fixed invoice rounding/);
  assert.match(lfRes.querySelector(".lt-res-checks").textContent, /26\/26 billing tests passed/);
  assert.doesNotMatch(lfRes.textContent, /24\/24/);
  const lfModel = lfUi.ctx.lineStepsModel(lfUi.proj, lfUi.line);
  assert.match(lfUi.ctx.foldedResHTML(lfUi.proj, lfUi.line, lfModel.tasks[0]), /Built the entire billing module/);
  await lfUi.ACT["lt-copy-result"](lfRes.querySelector('[data-act="lt-copy-result"]'));
  assert.match(lfUi.copied[0].text, /^Built the entire billing module/);
  assert.doesNotMatch(lfUi.copied[0].text, /Fixed invoice rounding/);
});

test("6. Verification safety: unpreserved failure warnings never vanish, while superseded & consolidated verification is stripped cleanly", () => {
  const t0 = Date.now() - 180_000;
  const renderTwoStep = (work1Body, work3Body) => {
    const work1Detail = "works/verify/work-1.md";
    const work2Detail = "works/verify/work-2.md";
    const work3Detail = "works/verify/work-3.md";
    const line = {
      id:"l-verify", slug:"verify", title:"Verification safety", status:"done",
      pictures:[],
      workflow:{
        id:"coding", name:"Coding task", description:"Build then review.",
        run:1, state:"done", canChange:false, step1WorkId:"work-1", resultStepId:"work-3",
        resultSteps:[
          { stepId:"build", name:"Build", workId:"work-1" },
          { stepId:"fix-findings", name:"Fix what the review found", workId:"work-3" },
        ],
        startedAt:t0, endedAt:t0 + 180_000, totalDurationMs:180_000,
        steps:[
          { id:"build", name:"Build", type:"normal", isChecking:false, state:"done", workId:"work-1", agent:"Claude Code", agentId:"claude", durationMs:60_000 },
          { id:"review", name:"Review", type:"review", isChecking:true, state:"done", workId:"work-2", agent:"Codex", agentId:"codex", review:{ verdict:{ p0:1, p1:0, p2:0, p3:0 }, findings:[] }, durationMs:60_000 },
          { id:"fix-findings", name:"Fix what the review found", type:"normal", isChecking:false, fixes:"review", state:"done", workId:"work-3", agent:"Claude Code", agentId:"claude", durationMs:60_000 },
        ],
      },
      stations:[
        { id:"ask-1", index:0, kind:"ask", text:"Fix logout across browsers", when:"2026-12-12 10:00" },
        { id:"work-1", index:1, kind:"work", label:"Work 1", state:"done", agent:"claude", detail:work1Detail, out:"Implemented cross-browser logout.", pictures:[], outputs:[], files:[], startedAt:t0, endedAt:t0 + 60_000 },
        { id:"ask-2", index:2, kind:"ask", via:"Workflow", workflow:{ run:1, step:"review" }, text:'Workflow "Coding task": Review.' },
        { id:"work-2", index:3, kind:"work", label:"Work 2", state:"done", agent:"codex", detail:work2Detail, out:"Found Safari issue.", review:{ p0:1, p1:0, p2:0, p3:0 }, pictures:[], outputs:[], files:[], startedAt:t0 + 60_000, endedAt:t0 + 120_000 },
        { id:"ask-3", index:4, kind:"ask", via:"Workflow", workflow:{ run:1, step:"fix-findings" }, text:'Workflow "Coding task": Fix what the review found.' },
        { id:"work-3", index:5, kind:"work", label:"Work 3", state:"done", agent:"claude", detail:work3Detail, out:"Attempted Safari cookie patch.", pictures:[], outputs:[], files:[], startedAt:t0 + 120_000, endedAt:t0 + 180_000 },
      ],
    };
    const ui = loadLineUi({
      line,
      docs:{
        [work1Detail]:`---\nwho: @claude\n---\n\n## Result\n\n${work1Body}\n`,
        [work2Detail]:`---\nwho: @codex\n---\n\n## Result\n\n[P0] Safari cookie issue.\n\nReview: P0=1 P1=0 P2=0 P3=0\n`,
        [work3Detail]:`---\nwho: @claude\n---\n\n## Result\n\n${work3Body}\n`,
      },
    });
    return { ui, resEl:ui.document.querySelector("#lpTasks .lt-res") };
  };
  const renderSingleMain = body => {
    const work1Detail = "works/single/work-1.md";
    const line = {
      id:"l-single", slug:"single", title:"Single main result", status:"done",
      pictures:[],
      workflow:{
        id:"quick-bug-fix", name:"Quick bug fix", description:"Fix directly.",
        run:1, state:"done", canChange:false, step1WorkId:"work-1", resultStepId:"work-1",
        resultSteps:[{ stepId:"fix", name:"Fix", workId:"work-1" }],
        startedAt:t0, endedAt:t0 + 60_000, totalDurationMs:60_000,
        steps:[{ id:"fix", name:"Fix", type:"normal", isChecking:false, state:"done", workId:"work-1", agent:"Claude Code", agentId:"claude", durationMs:60_000 }],
      },
      stations:[
        { id:"ask-1", index:0, kind:"ask", text:"Fix logout across browsers", when:"2026-12-12 10:00" },
        { id:"work-1", index:1, kind:"work", label:"Work 1", state:"done", agent:"claude", detail:work1Detail, out:"Attempted Safari cookie patch.", pictures:[], outputs:[], files:[], startedAt:t0, endedAt:t0 + 60_000 },
      ],
    };
    const ui = loadLineUi({
      line,
      docs:{ [work1Detail]:`---\nwho: @claude\n---\n\n## Result\n\n${body}\n` },
    });
    return ui.document.querySelector("#lpTasks .lt-res");
  };

  // 6a. [P0] Exact reproduction: unpreserved failure warnings & partial pass ratios never vanish, and two-step view stays main-only.
  {
    const { ui, resEl } = renderTwoStep(
      `Implemented cross-browser logout.\n\n- ✓ 38/38 tests passed`,
      `Attempted Safari cookie patch.\n\n### Verification\nSafari logout failed. Do not deploy.`
    );
    assert.equal(resEl.querySelectorAll(".lt-res-append").length, 0, "No .lt-res-append in multi-step view");
    assert.equal(ui.document.querySelector('#lpTasks .wf-step-pick[data-step="work-3"]')?.dataset.act, "line-work", "Step 3 remains clickable in ledger");

    const singleFail = renderSingleMain(`Attempted Safari cookie patch.\n\n### Verification\nSafari logout failed. Do not deploy.`);
    assert.match(singleFail.textContent, /Verification/, "Verification heading preserved when warning beneath it is unpreserved");
    assert.match(singleFail.textContent, /Safari logout failed\. Do not deploy\./, "Failure warning never vanishes");

    const { resEl:resPartial } = renderTwoStep(
      `Implemented cross-browser logout.\n\n- ✓ 38/38 tests passed`,
      `Attempted Safari cookie patch.\n\n### Verification\n50/52 tests passed.`
    );
    assert.doesNotMatch(resPartial.textContent, /38\/38/, "Superseded Step 1 count removed when Step 3 runs tests");
    assert.match(resPartial.querySelector(".lt-res-checks").textContent, /50\/52 tests passed/, "Partial pass ratio reaches verification footer");

    const singlePartial = renderSingleMain(`Attempted Safari cookie patch.\n\n### Verification\n50/52 tests passed.`);
    assert.match(singlePartial.textContent, /50\/52 tests passed\./, "Partial pass ratio (50/52) stays visible under Verification");
  }

  // 6b. [P0] Mixed verification block + inline Checked warning + overflow (>4 checks) + >120-char check with trailing caveat.
  {
    const longWarnBullet = "- ✓ Ran automated cookie clearing checks across Chromium, Firefox, and WebKit harnesses in local staging; WARNING: Safari logout failed on partitioned cookies — do not deploy.";
    const work3Body = [
      "Patched session cookie clearing.",
      "",
      "### Verification",
      "- ✓ 52/52 unit tests passed",
      "- ✓ Session header audit passed",
      "- ✓ CSRF token rotation verified",
      "- ✓ Rate limiter audit passed",
      "- ✓ Fifth check beyond four-item footer cap stays visible",
      longWarnBullet,
      "- Safari logout failed. Do not deploy.",
      "",
      "Checked: Manual Safari smoke check failed — do not deploy.",
    ].join("\n");
    const { resEl } = renderTwoStep(
      `Implemented cross-browser logout.\n\n### Checked\n- ✓ 38/38 tests passed\n- ✓ Cookie attributes validated`,
      work3Body
    );
    assert.equal(resEl.querySelectorAll(".lt-res-append").length, 0);
    assert.doesNotMatch(resEl.textContent, /38\/38/, "Superseded Step 1 test count removed");
    assert.match(resEl.textContent, /Cookie attributes validated/, "Step 1 check excluded by 4-item footer cap is preserved in Step 1 body");
    assert.match(resEl.querySelector(".lt-res-checks").textContent, /52\/52 unit tests passed/);

    const singleMixed = renderSingleMain(work3Body);
    assert.match(singleMixed.querySelector(".lt-res-checks").textContent, /52\/52 unit tests passed/);
    assert.match(singleMixed.textContent, /Fifth check beyond four-item footer cap stays visible/, "5th check excluded by footer cap is kept in body");
    assert.match(singleMixed.textContent, /WARNING: Safari logout failed on partitioned cookies/, "Truncated >120-char check bullet is kept in full");
    assert.match(singleMixed.textContent, /Safari logout failed\. Do not deploy\./, "Unpreserved failure bullet in Verification block stays visible");
    assert.match(singleMixed.textContent, /Manual Safari smoke check failed — do not deploy\./, "Inline Checked: warning not in footer stays visible");
  }

  // 6c. [P1] Structured verification blocks in Step 1 (`### Checked & Not checked`, `Done when:`, `### Not checked`) are cleanly superseded without leaving orphan headings.
  {
    const { resEl } = renderTwoStep(
      [
        "Implemented cross-browser logout.",
        "",
        "Done when: ✓ 38/38 tests passed · ✓ Logout endpoint idempotent",
        "",
        "### Checked & Not checked",
        "- **Checked:**",
        "  - `node --test test/logout.test.js` → 38/38 passed, 0 failed",
        "- **Not checked:** live Safari logout; Redis cluster failover",
      ].join("\n"),
      [
        "Verified Redis failover and updated remaining check scope.",
        "",
        "### Checked",
        "- ✓ 52/52 tests passed",
        "",
        "### Not checked",
        "- Windows Electron installer",
      ].join("\n")
    );
    assert.equal(resEl.querySelectorAll(".lt-res-append").length, 0);
    assert.doesNotMatch(resEl.textContent, /38\/38/, "No stale 38/38 test count anywhere in Result");
    assert.doesNotMatch(resEl.textContent, /live Safari logout/, "Superseded Step 1 Not checked removed from body");
    assert.doesNotMatch(resEl.textContent, /Redis cluster failover/, "Superseded Step 1 Not checked removed from body");
    assert.doesNotMatch(resEl.textContent, /Checked & Not checked/, "Empty verification heading removed after all children stripped");
    assert.match(resEl.textContent, /Logout endpoint idempotent/, "Non-superseded Done-when segment preserved");
    const checksEl = resEl.querySelector(".lt-res-checks");
    assert.match(checksEl.querySelector(".lt-proof").textContent, /52\/52 tests passed/);
    assert.match(checksEl.querySelector(".lt-not").textContent, /Windows Electron installer/);
    assert.equal((resEl.textContent.match(/Windows Electron installer/g) || []).length, 1, "Updated Not checked appears once (in footer)");
  }
});
