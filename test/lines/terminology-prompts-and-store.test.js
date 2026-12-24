"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const F = require("../../modules/projects/format.js");
const L = require("../../modules/projects/layout.js");
const { Store, QUICK_LINES, QUICK_LINES_ID } = require("../../modules/projects/store.js");
const TaskContext = require("../../modules/orchestration/task-context.js");
const ServiceMod = require("../../modules/lines/service.js");
const { Service } = ServiceMod;
const { createOrchestrator } = require("../../modules/orchestration/orchestrator.js");
const OrchReview = require("../../modules/orchestration/orch-review.js");
const Workflows = require("../../modules/workflows/workflows.js");
const { createSchedules, QUICK } = require("../../modules/schedules/schedules.js");
const { statisticsViewFromState } = require("../../modules/insights/stats-view.js");
const { createDraw } = require("../../modules/canvas/draw.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { createProjectLines } = require("../../modules/lines/http.js");

function mkTmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  return dir;
}

function makeFakeAgents(root) {
  const script = path.join(root, "fake-agent.js");
  const promptLog = path.join(root, "prompt.log");
  fs.writeFileSync(script, `
const fs = require("fs");
let prompt = "";
process.stdin.on("data", d => prompt += d).on("end", () => {
  fs.writeFileSync(${JSON.stringify(promptLog)}, prompt);
  console.log(JSON.stringify({ type:"system", subtype:"init", session_id:"sess-1" }));
  console.log(JSON.stringify({ type:"assistant", message:{ content:[{ type:"text", text:"Done with the task." }] } }));
  console.log(JSON.stringify({ type:"result", subtype:"success", is_error:false, result:"Done with the task.", session_id:"sess-1" }));
});
`);
  const agents = createAgents({
    env:{ PATH:"" },
    extra:{
      fake:{
        name:"Fake",
        mono:"Fk",
        color:"#000",
        role:"Build",
        resolve:() => ({ command:process.execPath, prefixArgs:[script] }),
        command:(launch, { workdir, resume }) => ({ command:launch.command, args:[...launch.prefixArgs, ...(resume ? [`--resume=${resume}`] : [])], cwd:workdir, stdin:true }),
      },
    },
  });
  return { agents, promptLog };
}

async function until(fn, label = "condition", ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise(r => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

test("task-context runEnvelope uses PenEcho Run / Task wording while keeping disk paths", () => {
  const ctx = {
    topicPath:"lines/demo-task.md",
    docs:"/docs/demo",
    detailPath:"works/demo-task/work-1.md",
    askTitle:true,
    shown:["diagram.png"],
  };
  const envNew = TaskContext.runEnvelope(ctx, { label:"Work 1" }, { mode:"new" });
  assert.match(envNew, /^Current PenEcho Run: Run 1\. Task: new independent task\./);
  assert.match(envNew, /\nAuthoritative Task record: lines\/demo-task\.md\. Project docs: \/docs\/demo\./);
  assert.match(envNew, /\nRun file: works\/demo-task\/work-1\.md\. PenEcho saves your last message there as this Run's result; this replaces any older Run path in the conversation\./);
  assert.match(envNew, /\nThe Task still needs its first agent-assigned name\. Never change the person's Asks in the Task record\./);
  assert.match(envNew, /This Task's Canvas shows diagram\.png\./);

  const envContinue = TaskContext.runEnvelope(
    { ...ctx, askTitle:false, shown:[] },
    { label:"Work" },
    { mode:"continue" },
  );
  assert.match(envContinue, /^Current PenEcho Run: Run\. Task: continue the selected task\./);
  assert.match(envContinue, /\nKeep this Task's existing name\. Never change the person's Asks in the Task record\./);
});

test("Antigravity import skips Code map sessions even without a recorded session ID", async () => {
  const { parseAntigravityStep } = require("../../modules/agents/antigravity-sessions.js");
  const { buildPrompt, repairPrompt } = require("../../modules/code-map/contract.js");
  const drill = buildPrompt({ mode:"drill", parent:{ name:"Agent adapters and runners" } });
  const imported = [];
  const service = {
    conversations:{}, importAskSeen:() => false, broughtFiles:() => [], pastedElsewhere:() => null,
    conversationTopic:(_project, _rec, words) => imported.push(words),
  };
  async function replay(content) {
    const rec = { agent:"antigravity" };
    const { changes } = parseAntigravityStep(JSON.stringify({ type:"USER_INPUT", content }));
    await Service.prototype.conversationChanges.call(service, { docsPath:"" }, rec, changes);
    return rec;
  }
  for (const prompt of [buildPrompt(), drill, repairPrompt(drill, "{}", [])]) {
    const rec = await replay(prompt);
    assert.equal(imported.length, 0);
    assert.equal(rec.penechoRun, true);
  }
  const question = "Why did this appear?\n" + drill;
  await replay(question);
  const quotedFirst = "You are drawing one page of PenEcho's Code map: a top-down, layered picture of a codebase that helps a person understand what the code does and how it works.\n\nExplore the code yourself.\n\n请翻译上面两句话";
  const quotedRec = await replay(quotedFirst);
  assert.equal(quotedRec.penechoRun, undefined);
  assert.deepEqual(imported, [question, quotedFirst]);
});

test("service isRunPrompt and isReviewPrompt recognize both legacy and new envelopes", () => {
  assert.equal(typeof ServiceMod.isRunPrompt, "function");
  assert.equal(typeof ServiceMod.isReviewPrompt, "function");

  const legacyRun = "Current PenEcho Work: Work 1. Task: new independent task.\nAuthoritative Line record: lines/a.md. Project docs: /docs.";
  const legacyTopicsRun = "Current PenEcho Work: Work 1. Task: new independent task.\nAuthoritative Line record: topics/a.md. Project docs: /docs.";
  const newRun = "Current PenEcho Run: Run 1. Task: new independent task.\nAuthoritative Task record: lines/a.md. Project docs: /docs.";
  const legacyStandalone = "A person using PenEcho started a standalone Line (no project):\n\n<request>\nhi\n</request>";
  const newStandalone = "A person using PenEcho started a standalone Task (no project):\n\n<request>\nhi\n</request>";
  const legacyReview = "Please review Work 1 on this Line and rate it according to the scoring standard and report format below.";
  const newReview = "Please review Run 1 on this Task and rate it according to the scoring standard and report format below.";

  assert.equal(ServiceMod.isRunPrompt(legacyRun), true);
  assert.equal(ServiceMod.isRunPrompt(legacyTopicsRun), true);
  assert.equal(ServiceMod.isRunPrompt(newRun), true);
  assert.equal(ServiceMod.isRunPrompt(legacyStandalone), true);
  assert.equal(ServiceMod.isRunPrompt(newStandalone), true);
  assert.equal(ServiceMod.isRunPrompt(legacyReview), true);
  assert.equal(ServiceMod.isRunPrompt(newReview), true);
  assert.equal(ServiceMod.isRunPrompt("Hello, write a summary."), false);

  assert.equal(ServiceMod.isReviewPrompt(legacyReview), true);
  assert.equal(ServiceMod.isReviewPrompt(newReview), true);
  assert.equal(ServiceMod.isReviewPrompt(`<request>\n${newReview}\n</request>`), true);
  assert.equal(ServiceMod.isReviewPrompt("Please review my essay."), false);

  // orch-review prompt builders emit new Task/Run wording and still match isReviewPrompt/isRunPrompt.
  const reviewPrompt = OrchReview.reviewPrompt({
    workLabel:"Run 1",
    ctx:{ project:"Demo", docs:"/docs", slug:"demo", topicPath:"lines/demo.md", detailPath:"works/demo/work-1.md" },
  });
  assert.equal(ServiceMod.isReviewPrompt(reviewPrompt), true);
  assert.equal(ServiceMod.isRunPrompt(reviewPrompt), true);
  assert.match(reviewPrompt, /Current PenEcho Run: Review of Run 1\./);
  assert.match(reviewPrompt, /Authoritative Task record: lines\/demo\.md\./);
});

test("Service writes lines/<slug>.md (## [x] Work 1) and works/<slug>/work-1.md while sending new Run/Task prompt and PenEcho Subtasks rule", async t => {
  const root = mkTmp(t, "term-svc-");
  const stateDir = path.join(root, "state");
  const docsPath = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive:true });
  const { agents, promptLog } = makeFakeAgents(root);
  const service = new Service({ directory:stateDir, agents, autoWatch:false });
  const orchestrator = service.orchestrator = createOrchestrator({ service, directory:stateDir });
  t.after(() => { try { service.close(); } catch {} });

  const project = service.store.create({ name:"Demo", docsPath });
  project.defaultAgent = "fake";
  const { slug } = await service.createTopic(project, { text:"Add a greeting" });
  await until(() => ["ready", "done"].includes(F.parseLine(service.readDoc(project, slug)).status), "task settled");

  // Disk invariants MUST remain untouched: lines/<slug>.md with ## [x] Work 1 and works/<slug>/work-1.md.
  assert.equal(F.KIND_LABELS.work, "Work");
  const lineDisk = fs.readFileSync(path.join(docsPath, "lines", `${slug}.md`), "utf8");
  assert.match(lineDisk, /^## Ask\b/m);
  assert.match(lineDisk, /^## \[x\] Work 1 · @fake\b/m);
  const workDisk = fs.readFileSync(path.join(docsPath, "works", slug, "work-1.md"), "utf8");
  assert.match(workDisk, /Done with the task\./);

  // Prompt sent to agent uses new Run / Task envelope.
  const p0 = fs.readFileSync(promptLog, "utf8");
  assert.match(p0, /Current PenEcho Run: Run 1\./);
  assert.match(p0, new RegExp(`Authoritative Task record: lines/${slug}\\.md\\.`));
  assert.match(p0, new RegExp(`Run file: works/${slug}/work-1\\.md\\.`));

  // Orchestrator brief carries exact PenEcho Subtasks rule.
  const orchDoc = F.parseLine("---\norchestrator: yes\nstatus: working\nwho: @fake\n---\n\n# Orch\n\n## Ask · 2026-12-11 10:00\n\nSplit this into parts.\n");
  const briefFull = orchestrator.brief(project, slug, orchDoc, { agent:"fake", askText:"Implement a multi-part architecture refactor across modules" });
  assert.match(
    briefFull,
    /In PenEcho, "sub-agents" means PenEcho Subtasks via `\$PENECHO_ORCH_HELPER` \(agents \/ decide \/ create-line\): use them for any user-requested sub-agent\/multi-agent task, and prefer them over a built-in general worker Agent\/subagent whenever running or delegating work in a child process \(even short asks\)\. For your own capability sub-tasks \(such as image generation like image-generator, web search, or private read-only search\), prefer your own built-in tools and capability subagents\./,
  );
  assert.match(briefFull, /run PenEcho Subtasks, naming each part's agent/);
});

test("Store normalizes legacy Quick Lines projects.json to Quick Tasks and emits exact error strings", t => {
  assert.equal(QUICK_LINES, "Quick Tasks");
  assert.equal(QUICK_LINES_ID, "quick-lines");

  const root = mkTmp(t, "term-store-");
  const quickDocs = path.join(root, "quick-lines");
  fs.mkdirSync(path.join(quickDocs, "lines"), { recursive:true });
  fs.writeFileSync(path.join(root, "projects.json"), JSON.stringify({
    version:1,
    projects:[{
      id:"quick-lines",
      name:"Quick Lines",
      docsPath:quickDocs,
      codePaths:[],
      quickLines:true,
      prefix:"QL",
      seq:1,
    }],
  }, null, 2));

  const store = new Store({ directory:root, reconcile:false });
  const loaded = store.quickLines({ create:false });
  assert.ok(loaded);
  assert.equal(loaded.id, "quick-lines");
  assert.equal(loaded.name, "Quick Tasks");
  assert.equal(loaded.docsPath, quickDocs);

  // Re-write legacy name on disk and verify reload() normalizes again.
  fs.writeFileSync(path.join(root, "projects.json"), JSON.stringify({
    version:1,
    projects:[{ id:"quick-lines", name:"Quick Lines", docsPath:quickDocs, codePaths:[], quickLines:true, prefix:"QL", seq:1 }],
  }));
  store.reload();
  assert.equal(store.quickLines({ create:false }).name, "Quick Tasks");
  assert.equal(store.quickLines({ create:false }).id, "quick-lines");

  // Exact store.js error strings.
  const otherDir = path.join(root, "other");
  fs.mkdirSync(otherDir, { recursive:true });
  assert.throws(() => store.update("quick-lines", { docsPath:otherDir }), { message:"Quick Tasks stays where it is." });
  assert.throws(() => store.update("quick-lines", { archived:true }), { message:"Quick Tasks stays where it is. It cannot be archived." });
  assert.throws(() => store.update("quick-lines", { codePath:otherDir }), { message:"Quick Tasks is for standalone Tasks without a project. Move a Task to a project to link a code folder." });
  assert.throws(() => store.forget("quick-lines"), { message:"Quick Tasks stays where it is. It cannot be removed." });

  // Fresh Store.quickLines() creates Quick Tasks with quick-lines folder path.
  const freshRoot = mkTmp(t, "term-store-fresh-");
  const freshStore = new Store({ directory:freshRoot, reconcile:false });
  const created = freshStore.quickLines();
  assert.equal(created.name, "Quick Tasks");
  assert.equal(created.docsPath, path.join(freshRoot, "quick-lines"));
});

test("schedules, draw, stats-view, and http emit exact Task / Quick Tasks / Run display and error copy", async t => {
  // 1. schedules.js projectName
  const schDir = mkTmp(t, "term-sch-");
  const schedules = createSchedules({
    directory:schDir,
    service:{ store:{ projects:[], quickLines:() => null }, presets:{ get:() => null } },
  });
  t.after(() => schedules.close());
  const sQuick = schedules.create({ instructions:"Daily check", when:{ every:"day", time:"09:00" }, project:QUICK });
  assert.equal(schedules.view(sQuick).projectName, "Quick Tasks");
  const missingView = schedules.view({ ...sQuick, project:"missing-proj" });
  assert.equal(missingView.projectName, "Project not here");

  // 2. draw.js Quick Tasks error copy
  const drawRoot = mkTmp(t, "term-draw-");
  const drawStore = new Store({ directory:drawRoot, reconcile:false });
  const draw = createDraw({ service:{ store:drawStore }, stateDirectory:drawRoot });
  await assert.rejects(() => draw.look({ project:QUICK_LINES_ID }), { message:"There are no Quick Tasks yet." });

  // 3. stats-view.js titleOf fallback & Run labels
  const now = Date.now();
  const stats = statisticsViewFromState({
    rev:"r1",
    lines:[{
      id:"t1",
      title:"",
      name:"",
      slug:"",
      status:"done",
      stations:[
        { id:"work-1", kind:"work", label:"Work 1", state:"done", agent:"claude", startedAt:now - 2000, endedAt:now - 1000 },
        { id:"work-2", kind:"work", label:"Work", state:"done", agent:"claude", startedAt:now - 1000, endedAt:now },
        { id:"work-3", kind:"work", label:"", state:"done", agent:"claude", startedAt:now - 500, endedAt:now },
        { id:"review-1", kind:"review", label:"Review", state:"done", agent:"codex", startedAt:now - 400, endedAt:now },
      ],
    }],
    landed:[],
    backlog:[],
  }, { now });
  const byStep = new Map(stats.toRate.map(w => [w.stepId, w]));
  assert.equal(byStep.get("work-1").lineTitle, "Task");
  assert.equal(byStep.get("work-1").label, "Run 1");
  assert.equal(byStep.get("work-2").label, "Run");
  assert.equal(byStep.get("work-3").label, "Run");
  assert.equal(stats.totals.works, 4);

  // 4. http.js & service.js exact Quick Tasks / Subtask error strings
  const httpRoot = mkTmp(t, "term-http-");
  const { agents:httpAgents } = makeFakeAgents(httpRoot);
  const responses = [];
  const lines = createProjectLines({
    directory:httpRoot,
    agents:httpAgents,
    authorizeRead:() => null,
    authorizeWrite:() => null,
    readJson:async req => req._body || {},
    send:(res, status, data) => { responses.push({ status, data }); },
    isThisComputer:() => true,
    cloud:{
      status:() => ({ accountSession:{ signedIn:true } }),
    },
    serviceOptions:{ autoWatch:false },
  });
  t.after(() => { try { lines.close(); } catch {} });
  lines.service.store.quickLines();

  const callHttp = async (method, pathname, body = {}) => {
    responses.length = 0;
    const req = { method, url:pathname, headers:{ host:"127.0.0.1" }, _body:body };
    const url = new URL(`http://127.0.0.1${pathname}`);
    await lines.handle(req, {}, url);
    return responses.at(-1);
  };
  const delRes = await callHttp("DELETE", "/api/lines/projects/quick-lines");
  assert.equal(delRes.data.error, "Quick Tasks stays where it is. It cannot be removed.");
  const cloudRes = await callHttp("POST", "/api/lines/projects/quick-lines/cloud", { sync:true });
  assert.equal(cloudRes.data.error, "Quick Tasks stays on this computer. Move a Task to a project to sync or share it.");
  const shareRes = await callHttp("POST", "/api/lines/projects/quick-lines/share", {});
  assert.equal(shareRes.data.error, "Quick Tasks stays on this computer. Move a Task to a project to share it.");

  // Subtask question rejection copy from service.js
  const docsPath = path.join(httpRoot, "proj-docs");
  const project = lines.service.store.create({ name:"ParentProj", docsPath });
  lines.service.writeDoc(project, "sub-one", [
    "---",
    "status: waiting",
    "why: Your answer",
    "orchestrated by: parent-one",
    "orchestrated by slug: parent-one",
    "---",
    "",
    "# Subtask",
    "",
    "## Questions",
    "",
    "- [ ] Proceed? (`Opt A` | `Opt B`)",
    "",
    "## Ask · 2026-12-11 10:00",
    "",
    "Do the sub part.",
    "",
    "## [x] Work 1 · @fake · 1 min",
    "",
    "Proceed?",
    "",
  ].join("\n"));
  await assert.rejects(
    () => lines.service.act(project, "sub-one", "dismiss-questions", {}),
    { code:"PARENT_HANDLES_QUESTIONS", message:"Subtask questions are handled by the parent Task." },
  );
  await assert.rejects(
    () => lines.service.answer(project, "sub-one", "Proceed?", "Opt A"),
    { code:"PARENT_HANDLES_QUESTIONS", message:"Subtask questions are handled by the parent Task. Answer on the parent Task instead." },
  );
});

test("workflows.js accepts both max works and max runs in YAML frontmatter and uses Task/Subtask/Run prose", () => {
  const mk = fmLine => [
    "---",
    "format: 1",
    "id: sample-wf",
    "name: Sample",
    "version: 1.0.0",
    "description: Handle sample tasks cleanly.",
    "not for: Unrelated work.",
    "author: PenEcho",
    fmLine,
    "---",
    "",
    "## Step 1 · Build",
    "- id: build",
    "- type: normal",
    "- role: coding",
    "",
    "Build it.",
    "",
  ].join("\n");

  const withWorks = Workflows.parse(mk("max works: 4"));
  assert.equal(withWorks.ok, true);
  assert.equal(withWorks.workflow.maxWorks, 4);

  const withRuns = Workflows.parse(mk("max runs: 5"));
  assert.equal(withRuns.ok, true);
  assert.equal(withRuns.workflow.maxWorks, 5);

  const badRuns = Workflows.parse(mk("max runs: 9"));
  assert.equal(badRuns.ok, false);

  const stepPrompt = Workflows.stepSays({
    workflow:{ name:"Coding" },
    step:{ name:"Fix", brief:"Fix it." },
    stepIndex:1,
    totalSteps:3,
    continuedFile:"works/demo/work-1.md",
    priorWorkFiles:["works/demo/work-1.md"],
    request:"Fix bug",
    lineFile:"lines/demo.md",
  });
  assert.match(stepPrompt, /on this Task:/);
  assert.match(stepPrompt, /Leave Subtasks from previous runs as history\./);
  assert.match(stepPrompt, /saved Run file: works\/demo\/work-1\.md/);

  const revPrompt = Workflows.reviewSays({
    workflow:{ name:"Coding" },
    step:{ name:"Review", brief:"Check it." },
    stepIndex:1,
    totalSteps:2,
    workFiles:["works/demo/work-1.md"],
    subLines:["lines/sub-1.md"],
    request:"Fix bug",
    lineFile:"lines/demo.md",
  });
  assert.match(revPrompt, /on this Task:/);
  assert.match(revPrompt, /done on Subtasks; each one's Task file names its Runs:/);
  assert.match(revPrompt, /Leave Subtasks from previous runs and unfinished parts out of the review\./);
});

test("server failure() messages in service, http, orchestrator, and cloud-share use Task/Subtask/Run instead of Line/Work", () => {
  const files = [
    "modules/lines/service.js",
    "modules/lines/http.js",
    "modules/orchestration/orchestrator.js",
    "modules/cloud/cloud-share.js",
  ];
  const allowedMessages = new Set([
    // Literal text line (not a PenEcho Task)
    "Say which line to delete.",
    "Use a title between 1 and 160 characters on one line.",
    // Verb or general uncountable work
    "Skills work in PenEcho on a computer.",
    "Split jobs have been removed. Existing work is still available as separate Tasks.",
    // $PENECHO_ORCH_HELPER action names kept intact
    "That Run is not on this Task. Use line for its Runs.",
    "Choose a pending Ask from line and send its step id and revision.",
    "No open question ${id} on this Task. Read it again with line.",
    "That Task has an orchestrator of its own, which only the person starts. Put the work on a new Subtask with create-line.",
    "Your own Task holds only your work. Start the first related part on a new Subtask with create-line, then add the others to that Subtask with add-task.",
  ]);
  const legacyTerm = /\b(work|works|line|lines|sub-?line|sub-?lines|child line)\b/i;
  const bad = [];
  for (const rel of files) {
    const src = require("../helpers/source.js").source(rel);
    const rx = /\bfailure\s*\(/g;
    let m;
    while ((m = rx.exec(src))) {
      let i = m.index + m[0].length, depth = 1, str = null, esc = false;
      while (i < src.length && depth > 0) {
        const ch = src[i++];
        if (str) {
          if (esc) { esc = false; continue; }
          if (ch === "\\") { esc = true; continue; }
          if (ch === str) str = null;
        } else {
          if (ch === "\"" || ch === "'" || ch === "`") str = ch;
          else if (ch === "(") depth++;
          else if (ch === ")") depth--;
        }
      }
      const call = src.slice(m.index + m[0].length, i - 1);
      // Skip the first argument (error code) and inspect every string/template literal in the message argument
      const comma = call.indexOf(",");
      if (comma < 0) continue;
      const rest = call.slice(comma + 1);
      const litRx = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|`((?:\\.|[^`\\])*)`/g;
      let lm;
      while ((lm = litRx.exec(rest))) {
        const msg = lm[1] ?? lm[2] ?? lm[3] ?? "";
        if (legacyTerm.test(msg) && !allowedMessages.has(msg)) {
          const lineNo = src.slice(0, m.index).split("\n").length;
          bad.push(`${rel}:${lineNo}: ${msg}`);
        }
      }
    }
  }
  assert.deepEqual(bad, [], `Unexpected legacy Line/Work terms in failure() messages:\n${bad.join("\n")}`);
});
