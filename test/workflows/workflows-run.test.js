"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Service } = require("../../modules/lines/service.js");
const { createProjectLines } = require("../../modules/lines/http.js");
const F = require("../../modules/projects/format.js");
const Workflows = require("../../modules/workflows/workflows.js");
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

function makeFixture(t, {
  runners = [{ id:"claude", name:"Claude Code", available:true }, { id:"codex", name:"Codex", available:true }],
  presets = [
    { id:"p-claude", name:"Claude Code · opus", agent:"claude", model:"claude-opus-4-6", effort:"high", available:true, showInPicker:true, allowDelegation:true },
    { id:"p-codex", name:"Codex · gpt-5", agent:"codex", model:"gpt-5.3-codex", effort:"high", available:true, showInPicker:true, allowDelegation:true },
  ],
  defaultPreset = "p-claude",
  preSeedState = null,
  quotaBlocks = null,
  nowFn = null,
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wf-run-"));
  const directory = path.join(root, "state");
  fs.mkdirSync(directory, { recursive:true });
  if (preSeedState) preSeedState(directory);

  const script = path.join(root, "runner.cjs");
  fs.writeFileSync(script, `
const plan = JSON.parse(process.argv[2]), resume = process.argv[3], say = o => console.log(JSON.stringify(o));
require("node:readline").createInterface({ input:process.stdin }).once("line", line => {
  require("node:fs").writeFileSync(plan.promptFile, JSON.parse(line).message.content.map(p => p.text || "").join(""));
  const id = resume || plan.session;
  say({ type:"system", subtype:"init", session_id:id, model:plan.model || "fixture" });
  if (plan.result) {
    say({ type:"assistant", message:{ id:plan.promptFile, model:plan.model || "fixture", usage:{ input_tokens:20, cache_read_input_tokens:0, cache_creation_input_tokens:0, output_tokens:20 }, content:[{ type:"text", text:plan.result }] } });
  }
  // A held run ends once the test lets it go (free), however slow the computer is; any other after its delay.
  const whenFree = then => plan.held && !require("node:fs").existsSync(plan.held) ? setTimeout(whenFree, 20, then) : then();
  setTimeout(whenFree, plan.delay || 5, () => {
    if (plan.exitCode) {
      if (plan.stderr) process.stderr.write(plan.stderr + "\\n");
      process.exit(plan.exitCode);
    } else {
      say({ type:"result", session_id:id, is_error:false, result:plan.result || "Done." });
      process.stdin.unref();
    }
  });
});`);

  const calls = [], plans = [];
  const agents = {
    available:() => runners,
    command:(agent, { workdir, resume, model }) => {
      const next = plans.shift() || {};
      const plan = { session:`session-${calls.length + 1}`, model:model || agent, ...next, ...(next.held ? { held:path.join(root, next.held) } : {}), promptFile:path.join(root, `prompt-${calls.length}`) };
      calls.push({ agent, resume, model:plan.model, prompt:() => fs.readFileSync(plan.promptFile, "utf8") });
      return { command:process.execPath, args:[script, JSON.stringify(plan), resume || ""], cwd:workdir, input:"stream-json", ownInstructions:true };
    },
  };

  function buildService() {
    const svc = new Service({
      directory,
      agents,
      autoWatch:false,
      memory:{ home:root, env:{} },
      conversations:{ home:root, env:{} },
    });
    svc.presets = {
      list:() => ({ presets, default:defaultPreset }),
      get:id => presets.find(p => p.id === id) || null,
      handOver:p => (p && !p.auto ? { model:p.model, effort:p.effort } : {}),
      nameFor:p => p?.name || p?.agent || "",
    };
    if (quotaBlocks) {
      svc.agentQuotas = {
        quotaBlockForPreset:(p, atNow) => quotaBlocks(p, atNow),
        recordLimitHit:() => {},
        snapshot:() => ({ providers:{} }),
      };
    }
    if (nowFn) svc.now = nowFn;
    return svc;
  }

  let service = buildService();
  const project = service.store.create({ name:"Workflows test", docsPath:path.join(root, "docs") });
  project.follow = false;

  t.after(async () => {
    for (const job of service.runningJobs()) await service.stopWork(project, job.slug).catch(() => {});
    service.close();
    fs.rmSync(root, { recursive:true, force:true });
  });

  const doc = slug => F.parseLine(service.readDoc(project, slug));
  const detail = (slug, stepId) => {
    const rel = F.detailPath(slug, stepId);
    const text = service.store.readText(project, rel).text;
    return { text, front:F.splitFront(text).front, result:F.resultOf(F.sectionText(text, "Result")).text };
  };
  const rest = slug => until(() => !service.heldWorks(project, slug).length && doc(slug).status !== "working" && doc(slug), "Line to come to rest");
  const restart = () => {
    service.close();
    service = buildService();
    return service;
  };
  return { get service() { return service; }, project, calls, plans, doc, detail, rest, restart, directory, root, free:name => fs.writeFileSync(path.join(root, name), "") };
}

test("(1) small-bug-fix with P0=0 P1=0 P2=2 P3=1 ends after 2 Works with Fix 3 smaller findings button and result on Work 1", async t => {
  const f = makeFixture(t);
  f.plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed the typo in foo.js.' },
    { result:"Found three small polish items.\n[P2] Unused import.\n[P2] Redundant cast.\n[P3] Rename helper.\nNot checked: none.\nReview: P0=0 P1=0 P2=2 P3=1" },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix the typo in foo.js", topic:"new", preset:"p-claude" });
  const finalDoc = await f.rest(slug);

  const works = finalDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(works.length, 2, "only Step 1 and Step 2 run");
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(f.calls.length, 2);

  // Active file was written to <docs>/.penecho/workflows/small-bug-fix.md
  assert.ok(fs.existsSync(path.join(f.project.docsPath, ".penecho", "workflows", "small-bug-fix.md")));
  assert.match(f.calls[0].prompt(), /PenEcho Workflows: start reply with <!-- penecho: workflow="<id>" -->/);
  assert.match(f.calls[0].prompt(), /\.penecho\/workflows\/<id>\.md/);

  // Marker is stripped from Work 1 result.
  const d1 = f.detail(slug, works[0].id);
  assert.doesNotMatch(d1.result, /penecho:\s*workflow/);
  assert.match(d1.result, /Fixed the typo in foo\.js/);
  const nextBtns = JSON.parse(d1.front.next || "[]");
  assert.equal(nextBtns[0].label, "Fix 3 smaller findings");

  // Result shown on Line view comes from Work 1 (not the review Work 2).
  const line = f.service.lineFrom(f.project, { slug, path:`lines/${slug}.md`, title:finalDoc.title, doc:finalDoc, text:f.service.readDoc(f.project, slug), mtime:Date.now() });
  assert.equal(line.workflow.state, "done");
  assert.equal(line.workflow.resultStepId, works[0].id);
  assert.match(line.result.text, /Fixed the typo in foo\.js/);
  assert.match(line.workflow.reviewSummary.text, /nothing serious, 3 smaller findings/);
});

test("(2) small-bug-fix with P1=1 runs a 3rd Work continuing Work 1's conversation, and no 4th", async t => {
  const f = makeFixture(t);
  f.plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed the bug.' },
    { result:"Found one P1 regression.\n[P1] Edge case crashes.\nNot checked: none.\nReview: P0=0 P1=1 P2=0 P3=0" },
    { result:"Fixed the P1 edge case." },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix the crash in bar.js", topic:"new", preset:"p-claude" });
  const finalDoc = await f.rest(slug);

  const works = finalDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(works.length, 3, "Step 1, Step 2 (review), Step 3 (fix-findings), and no 4th");
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(f.calls.length, 3);
  assert.equal(f.calls[0].agent, "claude");
  assert.equal(f.calls[1].agent, "codex", "reviewer is different model family");
  assert.equal(f.calls[2].agent, "claude", "fix step returns to Work 1's agent");
  assert.equal(f.calls[2].resume, "session-1", "Step 3 continues Work 1's conversation");
  assert.match(f.calls[2].prompt(), /Edge case crashes/);
});

test("(3) autoFix:'off' with P0=1 runs no fix and offers 'Fix 1 serious finding'", async t => {
  const f = makeFixture(t);
  f.service.workflows.setRules({ autoFix:"off" });
  f.plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nApplied fix.' },
    { result:"Critical failure.\n[P0] Data loss on empty input.\nNot checked: none.\nReview: P0=1 P1=0 P2=0 P3=0" },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix save bug", topic:"new", preset:"p-claude" });
  const finalDoc = await f.rest(slug);

  const works = finalDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(works.length, 2, "no fix step runs when autoFix is off");
  assert.equal(finalDoc.front["workflow state"], "done");
  const d1 = f.detail(slug, works[0].id);
  const nextBtns = JSON.parse(d1.front.next || "[]");
  assert.equal(nextBtns[0].label, "Fix 1 serious finding");
});

test("(4) blocked first candidate falls back and records ran with / instead of", async t => {
  const resetTime = Date.now() + 3600 * 1000;
  const f = makeFixture(t, {
    quotaBlocks:preset => preset.id === "p-codex" ? { blocked:true, resetsAt:resetTime, reason:"limit" } : { blocked:false },
    runners:[
      { id:"claude", name:"Claude Code", available:true },
      { id:"codex", name:"Codex", available:true },
      { id:"gemini", name:"Gemini", available:true },
    ],
    presets:[
      { id:"p-claude", name:"Claude Code · opus", agent:"claude", model:"claude-opus-4-6", effort:"high", available:true, showInPicker:true, allowDelegation:true },
      { id:"p-codex", name:"Codex · gpt-5", agent:"codex", model:"gpt-5.3-codex", effort:"high", available:true, showInPicker:true, allowDelegation:true },
      { id:"p-gemini", name:"Gemini · pro", agent:"gemini", model:"gemini-2.5-pro", effort:"high", available:true, showInPicker:true, allowDelegation:true },
    ],
  });
  f.service.workflows.setRoles({ roles:{ review:["p-codex", "p-gemini"] } });
  f.plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed.' },
    { result:"Clean.\nReview: P0=0 P1=0 P2=0 P3=0" },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix typo", topic:"new", preset:"p-claude" });
  const finalDoc = await f.rest(slug);

  const works = finalDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(works.length, 2);
  assert.equal(works[1].who, "gemini");
  const d2 = f.detail(slug, works[1].id);
  assert.equal(d2.front["ran with"], "Gemini · pro");
  assert.match(d2.front["instead of"], /Codex · gpt-5.*out of usage/);
});

test("(5) all candidates blocked gives workflow state: waiting and starts when clock passes workflow retry", async t => {
  let fakeNow = Date.now();
  const retryAt = fakeNow + 5000;
  let allBlocked = true;
  const f = makeFixture(t, {
    nowFn:() => fakeNow,
    quotaBlocks:() => allBlocked ? { blocked:true, resetsAt:retryAt, reason:"limit" } : { blocked:false },
  });
  f.plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed it.' },
    { result:"Looks clean.\nReview: P0=0 P1=0 P2=0 P3=0" },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix bug", topic:"new", preset:"p-claude" });
  const waitingDoc = await until(() => {
    const d = f.doc(slug);
    return d.front["workflow state"] === "waiting" ? d : null;
  }, "workflow to enter waiting state");

  assert.equal(waitingDoc.status, "waiting");
  assert.equal(waitingDoc.front["workflow state"], "waiting");
  assert.ok(waitingDoc.front["workflow retry"], "workflow retry timestamp recorded");
  assert.equal(f.calls.length, 1, "Step 2 has not started while blocked");

  // Advance clock past workflow retry and lift quota block.
  fakeNow = retryAt + 1000;
  allBlocked = false;
  await WorkflowRun.wakeIfDue(f.service, f.project, slug);
  const finalDoc = await f.rest(slug);

  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(f.calls.length, 2, "Step 2 ran once clock passed workflow retry");
});

test("(6) reviewer is of another model family than the worker when one exists", async t => {
  const f = makeFixture(t);
  f.plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nDone fixing.' },
    { result:"All good.\nReview: P0=0 P1=0 P2=0 P3=0" },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix small bug", topic:"new", preset:"p-claude" });
  await f.rest(slug);
  assert.equal(f.calls.length, 2);
  assert.equal(WorkflowRun.familyOf(f.calls[0].agent, f.calls[0].model), "claude");
  assert.equal(WorkflowRun.familyOf(f.calls[1].agent, f.calls[1].model), "openai");
});

test("(7) workflow='none', unknown id, and Workflows off add no steps and no list", async t => {
  const f = makeFixture(t);

  // workflow="none"
  f.plans.push({ result:'<!-- penecho: workflow="none" -->\nJust answering your question.' });
  const noneRes = await f.service.request(f.project, { text:"What is 2+2?", topic:"new", preset:"p-claude" });
  const noneDoc = await f.rest(noneRes.slug);
  assert.equal(noneDoc.steps.filter(F.AGENT_LIKE).length, 1);
  assert.equal(noneDoc.front.workflow, undefined);

  // Unknown id adds note line to Work file
  f.plans.push({ result:'<!-- penecho: workflow="does-not-exist" -->\nAnswer.' });
  const unkRes = await f.service.request(f.project, { text:"Unknown wf", topic:"new", preset:"p-claude" });
  const unkDoc = await f.rest(unkRes.slug);
  const unkWork = unkDoc.steps.find(F.AGENT_LIKE);
  assert.match(f.detail(unkRes.slug, unkWork.id).text, /Chose a workflow that is not here: does-not-exist/);
  assert.equal(unkDoc.front.workflow, undefined);

  // Workflows off on the Line -> no list in prompt, no steps added even if agent outputs marker
  f.plans.push({ result:'<!-- penecho: workflow="small-bug-fix" -->\nPlain work.' });
  const offRes = await f.service.request(f.project, { text:"Do plain work", topic:"new", preset:"p-claude", workflows:false });
  const offDoc = await f.rest(offRes.slug);
  assert.doesNotMatch(f.calls.at(-1).prompt(), /PenEcho Workflows:/);
  assert.equal(offDoc.steps.filter(F.AGENT_LIKE).length, 1);
  assert.equal(offDoc.front.workflow, undefined);
});

test("(8) restarting the service mid-run continues the workflow from Markdown state", async t => {
  const f = makeFixture(t);
  // Create a Line in mid-run state: Step 1 (fix) finished, Step 2 (review) not started yet.
  const { slug } = await f.service.createTopic(f.project, { text:"Fix crash", preset:"p-claude", agent:"claude", start:false });
  const d0 = f.doc(slug);
  const w1 = d0.steps.find(F.AGENT_LIKE);
  let md = f.service.readDoc(f.project, slug);
  md = F.updateSteps(md, steps => {
    const s = steps.find(x => x.id === w1.id);
    s.done = true; s.took = "1 min"; s.body = "Fixed the bug.\n\n[details](../works/" + slug + "/" + w1.id + ".md)";
  });
  md = F.setFront(md, { status:"working", workflow:"small-bug-fix@1.0.0", "workflow run":"1", "workflow state":"running" });
  f.service.writeDoc(f.project, slug, md);
  f.service.store.writeText(f.project, F.detailPath(slug, w1.id), F.setFront(
    F.initialDetail({ slug, title:d0.title, label:w1.label, who:"claude", started:F.nowLabel(), asks:F.asksFor(d0.steps, w1) }),
    { "workflow step":"fix", "workflow run":"1", "saved agent id":"p-claude" },
  ));

  // Restart service cleanly -> brand new Service instance with no in-memory state!
  f.restart();
  f.plans.push({ result:"Verified clean.\nReview: P0=0 P1=0 P2=0 P3=0" });
  await f.service.next(f.project, slug);
  const finalDoc = await f.rest(slug);

  const works = finalDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(works.length, 2, "Step 2 ran after restart");
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(works[1].who, "codex");
});

test("(9) an auto step's Ask carries the orchestrate mark", async t => {
  const f = makeFixture(t);
  // Provide minimal orchestrator stub so rules.autoSteps uses auto mode.
  f.service.orchestrator = {
    env:() => null,
    brief:() => "",
    briefMode:() => "",
    briefTag:() => "",
  };
  f.plans.push(
    { result:'<!-- penecho: workflow="large-feature" -->\nPlanned 3 parts.' },
    { result:"Built all 3 parts." },
    { result:"Reviewed all 3 parts.\nReview: P0=0 P1=0 P2=0 P3=0" },
  );
  const { slug } = await f.service.request(f.project, { text:"Build large feature", topic:"new", preset:"p-claude" });
  const finalDoc = await f.rest(slug);

  const asks = finalDoc.steps.filter(s => s.kind === "ask");
  const buildAsk = asks.find(a => a.workflow?.step === "build");
  const reviewAsk = asks.find(a => a.workflow?.step === "review");
  assert.ok(buildAsk, "build step Ask exists");
  assert.equal(buildAsk.orchestrate, true, "auto step Ask carries <!-- penecho-orchestrate -->");
  assert.ok(reviewAsk, "auto review step Ask exists");
  assert.equal(reviewAsk.orchestrate, true, "auto review step Ask carries <!-- penecho-orchestrate -->");
});

test("a workflow reviews only completed parts of its checked step in this run and passes those parts to fixes", async t => {
  const f = makeFixture(t);
  const slug = "parent";
  const md = `---
id: PE-1
orchestrator: yes
workflow: large-feature@1.0.0
workflow run: 2
workflow state: running
---
# Parent

## Ask · 2026-12-10 03:00
Build the old feature.

## [x] Work 1 · @claude

## Ask · 2026-12-10 05:00
Build the new feature.

## [x] Work 2 · @claude

## Ask · 2026-12-10 06:00 · Workflow
Build the parts.

<!-- penecho-workflow: run="2" step="build" -->

## [x] Work 3 · @claude

## Ask · 2026-12-10 06:20 · Workflow
Review the parts.

<!-- penecho-workflow: run="2" step="review" -->

## [x] Work 4 · @codex

## Ask · 2026-12-10 06:30 · Workflow
Fix what the reviews found.

<!-- penecho-workflow: run="2" step="fix-findings" -->

## [ ] Work 5 · @claude
`;
  f.service.writeDoc(f.project, slug, md);
  const saveDetail = (work, step, start, end) => f.service.store.writeText(f.project, F.detailPath(slug, work), F.setFront("---\n---\n", {
    "workflow run":"2", "workflow step":step, started:`2026-12-10 ${start}`, ...(end ? { ended:`2026-12-10 ${end}` } : {}),
  }));
  saveDetail("work-2", "plan", "05:00", "06:00");
  saveDetail("work-3", "build", "06:00", "06:20");
  saveDetail("work-4", "review", "06:20", "06:30");
  saveDetail("work-5", "fix-findings", "06:30", "");
  const child = (slug, created, work = "", status = "done") => ({ slug, doc:F.parseLine(`---
id: PE-2
status: ${status}
created: 2026-12-10 ${created}
${status === "ready" ? `branch: ${slug}\n` : ""}${work ? `orchestrator work: ${work}\n` : ""}---
# ${slug}

## [${status === "done" || status === "ready" ? "x" : " "}] Work 1 · @claude
`) });
  f.service.childLinesOf = () => [
    child("old-workflow-part", "03:05"),
    child("old-ready-part", "03:06", "work-1", "ready"),
    child("plan-part", "05:15", "work-2"),
    child("unfinished-build-part", "06:06", "work-3", "working"),
    child("current-build-part", "06:04", "work-3"),
    child("current-ready-part", "06:07", "work-3", "ready"),
    child("older-format-build-part", "06:05"),
    child("current-review-part", "06:21", "work-4"),
  ];
  const doc = f.doc(slug);
  const prompt = id => WorkflowRun.stepPrompt(f.service, f.project, slug, doc, doc.steps.find(s => s.id === id));
  const buildPrompt = prompt("work-3");
  assert.match(buildPrompt, /work-2\.md/);
  assert.doesNotMatch(buildPrompt, /work-1\.md|old-workflow-part/);
  for (const [name, id] of [["review prompt", "work-4"], ["fix prompt", "work-5"]]) {
    await t.test(name, () => {
      const text = prompt(id);
      assert.match(text, /current-build-part\.md/);
      assert.match(text, /older-format-build-part\.md/);
      assert.match(text, /current-ready-part\.md/);
      assert.doesNotMatch(text, /old-workflow-part|old-ready-part|plan-part|unfinished-build-part|current-review-part/);
    });
  }
});

test("legacy flags switched off: helperDb/semanticEncoder null, /helpers/match 410, New box always creates new Line", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wf-legacy-"));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const dir = path.join(root, "state");
  const lines = createProjectLines({
    directory:dir,
    authorizeRead:() => null,
    authorizeWrite:() => null,
    readJson:async req => req._body ?? {},
    send:(res, code, data) => { res.writeHead(code); res.end(JSON.stringify(data)); },
    computerRounds:0,
    serviceOptions:{ autoWatch:false, recoverOnStart:false },
    agents:{ available:() => [{ id:"claude", name:"Claude", available:true }], command:() => null },
  });
  t.after(() => lines.close());

  assert.equal(lines.service.helperDb, null);
  assert.equal(lines.service.semanticEncoder, null);

  const callHttp = async (method, urlPath, body = null) => {
    const req = {
      method,
      url:urlPath,
      _body:body,
      headers:{ host:"127.0.0.1", "content-type":"application/json" },
      socket:{ remoteAddress:"127.0.0.1" },
    };
    let status = 0, payload = "";
    const res = {
      headersSent:false,
      writeHead(code) { status = code; this.headersSent = true; },
      end(data) { payload = String(data || ""); },
      destroy() {},
    };
    await lines.handle(req, res, new URL(`http://127.0.0.1${urlPath}`));
    return { status, body:payload ? JSON.parse(payload) : null };
  };

  // Retired routes -> 410 RETIRED
  const matchRes = await callHttp("POST", "/api/lines/helpers/match", { text:"fix bug" });
  assert.equal(matchRes.status, 410);
  assert.equal(matchRes.body.code, "RETIRED");

  const semRes = await callHttp("GET", "/api/lines/helpers/semantic");
  assert.equal(semRes.status, 410);
  assert.equal(semRes.body.code, "RETIRED");

  const dismissRes = await callHttp("POST", "/api/lines/playbooks/dismiss", { helperId:"x" });
  assert.equal(dismissRes.status, 410);
  assert.equal(dismissRes.body.code, "RETIRED");

  // Playbooks rules only accepts relevantDocs & suggestTemplates
  const pbPatch = await callHttp("PATCH", "/api/lines/playbooks/rules", { relevantDocs:false, autoFill:false });
  assert.equal(pbPatch.status, 200);
  assert.equal(pbPatch.body.rules.relevantDocs, false);
  assert.equal(pbPatch.body.rules.autoFill, true, "autoFill ignored when legacy flag off");

  // New-box send (topic:"auto") always creates a new Line instead of joining
  const proj = lines.service.store.create({ name:"No join", docsPath:path.join(root, "docs") });
  const first = await lines.service.request(proj, { text:"First task", topic:"auto", start:false });
  const second = await lines.service.request(proj, { text:"First task follow up", topic:"auto", start:false });
  assert.notEqual(first.slug, second.slug, "topic:'auto' always creates a new Line");

  // Workflows HTTP contract (Offers B + guarded Offers D)
  const getWf = await callHttp("GET", "/api/lines/workflows");
  assert.equal(getWf.status, 200);
  assert.equal(getWf.body.canRun, true);
  assert.equal(getWf.body.workflows.length, 16);
  assert.ok(getWf.body.workflows.some(w => w.id === "feature-dev" && w.source === "shipped" && w.enabled));
  assert.ok(getWf.body.workflows.some(w => w.id === "goal-loop" && w.source === "shipped" && w.enabled));
  assert.ok(!getWf.body.workflows.some(w => w.id === "round-table"));
  assert.ok(getWf.body.workflows.some(w => w.id === "create-workflow" && w.source === "shipped" && w.enabled));

  const patchRules = await callHttp("PATCH", "/api/lines/workflows/rules", { autoFix:"p0" });
  assert.equal(patchRules.status, 200);
  assert.equal(patchRules.body.rules.autoFix, "p0");

  const putRoles = await callHttp("PUT", "/api/lines/workflows/roles", { roles:{ coding:["p1"] }, customRoles:[{ id:"legal", name:"Legal" }] });
  assert.equal(putRoles.status, 200);
  assert.deepEqual(putRoles.body.roles.coding, ["p1"]);
  assert.equal(putRoles.body.roleNames.legal, "Legal");

  const putOrder = await callHttp("PUT", "/api/lines/workflows/order", { ids:["coding", "small-bug-fix"] });
  assert.equal(putOrder.status, 200);
  assert.equal(putOrder.body.workflows[0].id, "coding");

  const created = await callHttp("POST", "/api/lines/workflows", { from:"blank", name:"Smoke Flow" });
  assert.equal(created.status, 200);
  const newId = created.body.workflow.id;

  const badPut = await callHttp("PUT", `/api/lines/workflows/${newId}`, { files:[{ path:"workflow.md", text:"---\nformat: 1\nid: " + newId + "\n---\n" }] });
  assert.equal(badPut.status, 400);
  assert.ok(Array.isArray(badPut.body.errors) && badPut.body.errors.length > 0);

  const delRes = await callHttp("DELETE", `/api/lines/workflows/${newId}`);
  assert.equal(delRes.status, 200);

  // Guarded workflow-market.js hand-off: 200 when Part D is installed, 501 when absent (never a crash)
  const mktRes = await callHttp("GET", "/api/lines/workflows/small-bug-fix/export");
  assert.ok(mktRes.status === 200 || mktRes.status === 501, `expected 200 or 501, got ${mktRes.status}`);
});

test("migration: playbooks.json (fix disabled, selfFix:false) and skills.json (custom skill) migrate once", t => {
  const f = makeFixture(t, {
    preSeedState:dir => {
      fs.writeFileSync(path.join(dir, "playbooks.json"), JSON.stringify({
        rules:{ selfFix:false, relevantDocs:true },
        overrides:{ fix:{ enabled:false }, feature:{ enabled:false } },
      }));
      fs.writeFileSync(path.join(dir, "skills.json"), JSON.stringify({
        skills:[
          { id:"my-brand", name:"My brand voice", text:"Keep copy crisp and direct.", always:true, stage:"make", kinds:["docs"] },
        ],
        known:[],
      }));
    },
  });

  const snap = f.service.workflows.snapshot();
  assert.equal(snap.rules.autoFix, "off");
  assert.equal(snap.workflows.find(w => w.id === "small-bug-fix").enabled, false);
  assert.equal(snap.workflows.find(w => w.id === "quick-bug-fix").enabled, false);
  assert.equal(snap.workflows.find(w => w.id === "large-feature").enabled, false);
  assert.equal(snap.workflows.find(w => w.id === "coding").enabled, false);
  assert.equal(snap.workflows.find(w => w.id === "art").enabled, true);

  // Custom skill written to <state>/skills/my-brand.md and loaded by skills store.
  const migratedSkillFile = path.join(f.directory, "skills", "my-brand.md");
  assert.ok(fs.existsSync(migratedSkillFile), "migrated custom skill file exists");
  const md = fs.readFileSync(migratedSkillFile, "utf8");
  assert.match(md, /Keep copy crisp and direct\./);
  assert.ok(f.service.skills.get("my-brand"), "skills store loads migrated skill");
});

test("review #1a: mid-run usage limit then wait wakes and re-runs the stopped step cold with its Work file", async t => {
  let fakeNow = Date.now();
  const retryAt = fakeNow + 60_000;
  let blockOthers = false;
  const f = makeFixture(t, {
    nowFn:() => fakeNow,
    quotaBlocks:p => (blockOthers ? { blocked:true, resetsAt:retryAt, reason:"limit" } : { blocked:false }),
  });
  f.plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed the bug.' },
    { exitCode:1, stderr:"You've hit your usage limit. Try again later.", delay:20 },
    { result:"Reviewed cleanly.\nReview: P0=0 P1=0 P2=0 P3=0" },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix crash", topic:"new", preset:"p-claude" });
  // Once review (call 2) has launched, mark all candidates blocked so mid-run limit enters waiting.
  await until(() => f.calls.length === 2, "review Work to start");
  blockOthers = true;

  const waitDoc = await until(() => {
    const d = f.doc(slug);
    return d.front["workflow state"] === "waiting" ? d : null;
  }, "workflow to enter waiting after mid-run limit");
  assert.equal(waitDoc.status, "waiting");
  const worksBeforeWake = waitDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(worksBeforeWake.length, 2);
  assert.equal(worksBeforeWake[1].off, "stopped");

  // Advance clock past workflow retry and unblock models; wakeIfDue must re-run review cold with stopped Work file.
  fakeNow = retryAt + 5_000;
  blockOthers = false;
  const woke = await WorkflowRun.wakeIfDue(f.service, f.project, slug);
  assert.equal(woke, true);

  const finalDoc = await f.rest(slug);
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(f.calls.length, 3, "stopped review step re-ran after wake");
  assert.ok(!f.calls[2].resume, "retried stopped step starts cold");
  assert.match(f.calls[2].prompt(), new RegExp(worksBeforeWake[1].id), "retried prompt points to the stopped Work file");
});

test("review #1b: retryStoppedStep re-runs a person-stopped step cold with the stopped Work file", async t => {
  const f = makeFixture(t);
  f.plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nApplied fix.' },
    { delay:15_000, result:"Still reviewing..." },
    { result:"Clean after retry.\nReview: P0=0 P1=0 P2=0 P3=0" },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix null check", topic:"new", preset:"p-claude" });
  await until(() => f.calls.length === 2 && f.service.heldWorks(f.project, slug).length === 1, "review Work running");
  const reviewWork = f.doc(slug).steps.filter(F.AGENT_LIKE)[1];
  await f.service.stopOneWork(f.project, slug, reviewWork.id);

  const stoppedDoc = f.doc(slug);
  assert.equal(stoppedDoc.front["workflow state"], "stopped");

  // Click "Run review again" (workflow-retry action).
  await f.service.act(f.project, slug, "workflow-retry", {});
  const finalDoc = await f.rest(slug);

  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(f.calls.length, 3, "stopped step re-ran on workflow-retry");
  assert.ok(!f.calls[2].resume, "retried stopped step starts cold");
  assert.match(f.calls[2].prompt(), new RegExp(reviewWork.id), "retried prompt points to the stopped Work file");
});

test("review #2: stopOneWork and stopWork both set workflow state to stopped and allow future Workflows list", async t => {
  const f = makeFixture(t);

  // Path A: stopOneWork on a running review step
  f.plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed A.' },
    { delay:15_000, result:"Reviewing A..." },
    { result:'<!-- penecho: workflow="none" -->\nFollow-up handled.' },
  );
  const { slug:slugA } = await f.service.request(f.project, { text:"Fix A", topic:"new", preset:"p-claude" });
  await until(() => f.calls.length === 2 && f.service.heldWorks(f.project, slugA).length === 1, "review A running");
  const work2A = f.doc(slugA).steps.filter(F.AGENT_LIKE)[1];
  await f.service.stopOneWork(f.project, slugA, work2A.id);

  const afterOne = f.doc(slugA);
  assert.equal(afterOne.front["workflow state"], "stopped", "stopOneWork sets workflow state: stopped");

  // A follow-up Ask on the same Line gets the Workflows list again.
  await f.service.request(f.project, { text:"One more question", topic:slugA, preset:"p-claude" });
  await f.rest(slugA);
  assert.equal(f.calls.length, 3);
  assert.match(f.calls[2].prompt(), /PenEcho Workflows:/, "follow-up Ask after stopOneWork gets the Workflows list");

  // Path B: stopWork on a running review step
  f.plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed B.' },
    { delay:15_000, result:"Reviewing B..." },
  );
  const { slug:slugB } = await f.service.request(f.project, { text:"Fix B", topic:"new", preset:"p-claude" });
  await until(() => f.calls.length === 5 && f.service.heldWorks(f.project, slugB).length === 1, "review B running");
  await f.service.stopWork(f.project, slugB);

  const afterLineStop = f.doc(slugB);
  assert.equal(afterLineStop.front["workflow state"], "stopped", "stopWork sets workflow state: stopped");
});

test("review #3: an Ask that ends while a workflow run is waiting restores Line status waiting and reason", async t => {
  let fakeNow = Date.now();
  const retryAt = fakeNow + 3_600_000;
  let allBlocked = true;
  const f = makeFixture(t, {
    nowFn:() => fakeNow,
    quotaBlocks:() => (allBlocked ? { blocked:true, resetsAt:retryAt, reason:"limit" } : { blocked:false }),
  });
  f.plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed.' },
    { result:"Answered your side question." },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix bug", topic:"new", preset:"p-claude" });
  const waitDoc = await until(() => {
    const d = f.doc(slug);
    return d.front["workflow state"] === "waiting" ? d : null;
  }, "workflow waiting");
  assert.equal(waitDoc.status, "waiting");
  const originalWhy = waitDoc.front.why;
  assert.ok(originalWhy, "waiting reason recorded");

  // Send another Ask while the workflow run is still waiting (before retryAt).
  await f.service.request(f.project, { text:"Quick side question", topic:slug, preset:"p-claude" });
  const settledDoc = await f.rest(slug);

  assert.equal(settledDoc.status, "waiting", "Line returns to waiting instead of staying working");
  assert.equal(settledDoc.front["workflow state"], "waiting");
  assert.equal(settledDoc.front.why, originalWhy, "waiting reason is restored");
});

test("review #4: limit-retry Works do not count toward max works so small-bug-fix still runs fix-findings", async t => {
  const f = makeFixture(t, {
    runners:[
      { id:"claude", name:"Claude Code", available:true },
      { id:"codex", name:"Codex", available:true },
      { id:"gemini", name:"Gemini", available:true },
    ],
    presets:[
      { id:"p-claude", name:"Claude Code · opus", agent:"claude", model:"claude-opus-4-6", effort:"high", available:true, showInPicker:true, allowDelegation:true },
      { id:"p-codex", name:"Codex · gpt-5", agent:"codex", model:"gpt-5.3-codex", effort:"high", available:true, showInPicker:true, allowDelegation:true },
      { id:"p-gemini", name:"Gemini · pro", agent:"gemini", model:"gemini-2.5-pro", effort:"high", available:true, showInPicker:true, allowDelegation:true },
    ],
  });
  f.service.workflows.setRoles({ roles:{ review:["p-codex", "p-gemini"] } });
  f.plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed the bug.' },
    { exitCode:1, stderr:"You've hit your usage limit.", delay:10 },
    { result:"Found a serious issue.\n[P1] Missing bounds check.\nNot checked: none.\nReview: P0=0 P1=1 P2=0 P3=0" },
    { result:"Added the bounds check." },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix index crash", topic:"new", preset:"p-claude" });
  const finalDoc = await f.rest(slug);

  const works = finalDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(f.calls.length, 4, "Step 1 (Claude), Step 2 attempt 1 (Codex limit), Step 2 retry (Gemini P1=1), Step 3 fix-findings (Claude)");
  assert.equal(works.length, 4);
  assert.equal(f.calls[0].agent, "claude");
  assert.equal(f.calls[1].agent, "codex");
  assert.equal(f.calls[2].agent, "gemini");
  assert.equal(f.calls[3].agent, "claude");
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.match(f.calls[3].prompt(), /Missing bounds check/);
});

test("review #5: fix Work after a hand-picked Challenger does not get the Workflows list", async t => {
  const f = makeFixture(t);
  f.plans.push(
    { result:'<!-- penecho: workflow="none" -->\nImplemented the helper.' },
    { result:"Found a blocking defect.\n1. [blocker] Off-by-one bug.\nChallenge: 1 to fix (1 blocking)" },
    { result:"Fixed the off-by-one bug." },
  );
  const { slug } = await f.service.request(f.project, {
    text:"Write helper function",
    topic:"new",
    preset:"p-claude",
    challengers:["code-correctness"],
  });
  const finalDoc = await f.rest(slug);

  assert.equal(f.calls.length, 3, "Work 1 + Challenger Work 2 + fix Work 3");
  assert.match(f.calls[0].prompt(), /PenEcho Workflows:/, "Work 1 (person Ask) gets the Workflows list");
  assert.doesNotMatch(f.calls[1].prompt(), /PenEcho Workflows:/, "Challenger Work 2 gets no Workflows list");
  assert.doesNotMatch(f.calls[2].prompt(), /PenEcho Workflows:/, "fix Work 3 after Challenger gets no Workflows list");
  assert.equal(finalDoc.front.workflow, undefined);
});

test("review #6: turning Workflows off mid-run (Settings or Line toggle) stops adding steps", async t => {
  const f = makeFixture(t);

  // Path A: Line toggle off mid-run while Step 1 is running (after marker already set workflow state: running)
  f.plans.push(
    { held:"part-1", result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed part 1.' },
  );
  const { slug:slugLineOff } = await f.service.request(f.project, { text:"Fix with line toggle off", topic:"new", preset:"p-claude" });
  await until(() => f.doc(slugLineOff).front["workflow state"] === "running", "streaming marker sets workflow state: running (line toggle)");
  await f.service.act(f.project, slugLineOff, "workflows", { enabled:false });
  f.free("part-1");
  const docLineOff = await f.rest(slugLineOff);
  assert.equal(f.calls.length, 1, "no Step 2 added after Line toggle off mid-run");
  assert.equal(docLineOff.front["workflow state"], "stopped");
  assert.equal(docLineOff.steps.filter(F.AGENT_LIKE).length, 1);

  // Path B: Settings enabled:false mid-run while Step 1 is running (after marker already set workflow state: running)
  f.plans.push(
    { held:"part-2", result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed part 2.' },
  );
  const { slug:slugSettingsOff } = await f.service.request(f.project, { text:"Fix with settings off", topic:"new", preset:"p-claude" });
  await until(() => f.doc(slugSettingsOff).front["workflow state"] === "running", "streaming marker sets workflow state: running");
  f.service.workflows.setRules({ enabled:false });
  f.free("part-2");
  const docSettingsOff = await f.rest(slugSettingsOff);
  assert.equal(f.calls.length, 2, "no Step 2 added after Settings turned Workflows off mid-run");
  assert.equal(docSettingsOff.front["workflow state"], "stopped");
  assert.equal(docSettingsOff.steps.filter(F.AGENT_LIKE).length, 1);
});

test("review #7: install/save backup folder starts with a dot and stray dot-backups are never listed", t => {
  const f = makeFixture(t);
  const created = f.service.workflows.create({ from:"blank", name:"Backup Check" });
  const id = created.workflow.id;
  const wfFile = created.workflow.files.find(x => x.path === "workflow.md").text;
  const mineParent = path.join(f.directory, "workflows", "mine");

  // Intercept fs.renameSync during save to verify the backup folder starts with a dot.
  const origRename = fs.renameSync;
  const seenRenames = [];
  fs.renameSync = (from, to) => {
    seenRenames.push({ from, to });
    return origRename(from, to);
  };
  try {
    f.service.workflows.save(id, { files:[{ path:"workflow.md", text:wfFile.replace("version: 1.0.0", "version: 1.0.1") }] });
  } finally {
    fs.renameSync = origRename;
  }
  const backupMove = seenRenames.find(r => r.from === path.join(mineParent, id));
  assert.ok(backupMove, "existing folder moved to backup during atomic save");
  assert.ok(path.basename(backupMove.to).startsWith("."), `backup folder "${path.basename(backupMove.to)}" must start with a dot`);

  // Even if a crash left that dot-backup directory behind, listAll/views skips it cleanly.
  const stray = path.join(mineParent, `.bak-${id}-99999`);
  fs.mkdirSync(stray, { recursive:true });
  fs.writeFileSync(path.join(stray, "workflow.md"), "not valid yaml", "utf8");
  const views = f.service.workflows.views();
  assert.equal(views.some(v => v.id.includes(".bak-")), false, "dot-backup folder is not listed as a broken workflow");
  assert.equal(views.every(v => v.valid), true);
});

test("review #8: get(id) caches parsed workflows and invalidates on write/install/remove or file mtime change", t => {
  const f = makeFixture(t);
  const store = f.service.workflows;
  const created = store.create({ from:"blank", name:"Cache Check" });
  const id = created.workflow.id;

  // Prime cache with get(id).
  const first = store.get(id);
  assert.equal(first.workflow.version, "1.0.0");

  // Subsequent get(id) calls should hit the cache with zero fs.readFileSync calls.
  const origRead = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = (...args) => {
    reads += 1;
    return origRead(...args);
  };
  try {
    const second = store.get(id);
    const third = store.get(id);
    assert.equal(second.workflow.version, "1.0.0");
    assert.equal(third.workflow.version, "1.0.0");
    assert.equal(reads, 0, "cached get(id) does not re-read workflow files");
  } finally {
    fs.readFileSync = origRead;
  }

  // Invalidate on save().
  const wfText = created.workflow.files.find(x => x.path === "workflow.md").text;
  store.save(id, { files:[{ path:"workflow.md", text:wfText.replace("version: 1.0.0", "version: 1.0.2") }] });
  assert.equal(store.get(id).workflow.version, "1.0.2");

  // Invalidate on direct external file edit (mtime/size change).
  const wfPath = path.join(f.directory, "workflows", "mine", id, "workflow.md");
  const edited = fs.readFileSync(wfPath, "utf8").replace("version: 1.0.2", "version: 1.0.3");
  fs.writeFileSync(wfPath, edited, "utf8");
  const future = new Date(Date.now() + 5000);
  fs.utimesSync(wfPath, future, future);
  assert.equal(store.get(id).workflow.version, "1.0.3", "cache invalidates on file mtime change");

  // Invalidate on install().
  const bundle = store.exportBundle(id);
  bundle.version = "1.0.4";
  bundle.files = bundle.files.map(file => file.path === "workflow.md" ? { ...file, text:file.text.replace("version: 1.0.3", "version: 1.0.4") } : file);
  store.install(bundle, { to:"mine" });
  assert.equal(store.get(id).workflow.version, "1.0.4", "cache invalidates on install()");

  // Invalidate on remove().
  store.remove(id);
  assert.equal(store.get(id), null, "cache invalidates on remove()");
});

// ---------- Work 3's acceptance review: models set per step, and a review step's Skills ----------
const THREE = {
  runners:[{ id:"claude", name:"Claude Code", available:true }, { id:"codex", name:"Codex", available:true }],
  presets:[
    { id:"p-claude", name:"Opus", agent:"claude", model:"claude-opus-4-6", effort:"high", available:true, showInPicker:true, allowDelegation:true },
    { id:"p-sonnet", name:"Sonnet", agent:"claude", model:"claude-sonnet-4-6", effort:"high", available:true, showInPicker:true, allowDelegation:true },
    { id:"p-codex", name:"Codex", agent:"codex", model:"gpt-5.3-codex", effort:"high", available:true, showInPicker:true, allowDelegation:true },
  ],
};
const FOUND_P1 = { result:"One regression.\n[P1] Edge case crashes.\nNot checked: none.\nReview: P0=0 P1=1 P2=0 P3=0" };
const CLEAN = { result:"Clean.\nNot checked: none.\nReview: P0=0 P1=0 P2=0 P3=0" };
const worksOf = line => line.steps.filter(F.AGENT_LIKE);

test("step model: the fix step runs on the model set for it, in a new conversation, not on the one it continues", async t => {
  for (const [id, agent, model] of [["p-codex", "codex", "gpt-5.3-codex"], ["p-sonnet", "claude", "claude-sonnet-4-6"]]) {
    const f = makeFixture(t, THREE);
    f.service.workflows.patch("small-bug-fix", { steps:{ "fix-findings":{ agent:id } } });
    f.plans.push({ result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed the bug.' }, FOUND_P1, { result:"Fixed the P1." });
    const { slug } = await f.service.request(f.project, { text:"Fix the crash in bar.js", topic:"new", preset:"p-claude" });
    const works = worksOf(await f.rest(slug));
    assert.equal(works.length, 3);
    assert.equal(f.calls[2].agent, agent);
    assert.equal(f.calls[2].model, model);
    assert.ok(!f.calls[2].resume, "another model starts a new conversation");
    assert.match(f.calls[2].prompt(), /done in another conversation, so you are starting fresh from its saved Run file: .*work-1\.md/);
    assert.match(f.calls[2].prompt(), /Edge case crashes/);
  }
});

test("step model: a review step keeps the model set for it, even the one that did the work", async t => {
  const f = makeFixture(t, THREE);
  f.service.workflows.patch("small-bug-fix", { steps:{ review:{ agent:"p-claude" } } });
  f.plans.push({ result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed.' }, CLEAN);
  const { slug } = await f.service.request(f.project, { text:"Fix typo", topic:"new", preset:"p-claude" });
  await f.rest(slug);
  assert.equal(f.calls[1].model, "claude-opus-4-6");
  assert.ok(!f.calls[1].resume);
});

for (const entry of ["new", "draft", "named workflow"]) test("manual agent keeps workflow choice and Step 1: " + entry, async t => {
  const f = makeFixture(t, THREE);
  f.service.workflows.patch("small-bug-fix", { steps:{ fix:{ agent:"p-codex" }, review:{ agent:"p-codex" } } });
  f.plans.push({ result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed.' }, CLEAN);
  let slug;
  if (entry === "draft") {
    ({ slug } = await f.service.saveUnsent(f.project, { topic:"new", text:"Fix typo" }));
    await f.service.runUnsent(f.project, slug, { step:"ask-1", preset:"p-claude", manualStep1:true });
  } else {
    ({ slug } = await f.service.request(f.project, { text:"Fix typo", topic:"new", preset:"p-claude", manualStep1:true, ...(entry === "new" ? {} : { workflow:"small-bug-fix" }) }));
  }
  const line = await f.rest(slug);
  assert.deepEqual(f.calls.map(c => c.agent), ["claude", "codex"]);
  assert.doesNotMatch(f.calls[0].prompt(), /marker only, then stop: small-bug-fix|Give that Step 1 to it/);
  const [first, review] = worksOf(line);
  assert.equal(f.detail(slug, first.id).front["agent selection"], "manual");
  assert.equal(f.detail(slug, review.id).front["agent selection"], "step");
  const view = f.service.stateOf(f.project).lines.find(l => l.slug === slug);
  assert.equal(view.draftStarterId, first.id);
  assert.equal(view.stations.find(s => s.id === review.id).agentSelection, "step");
});

test("step model: Step 1 moves to the model set for it once the agent chose the workflow, with the whole Ask", async t => {
  const f = makeFixture(t, THREE);
  f.service.workflows.patch("small-bug-fix", { steps:{ fix:{ agent:"p-codex" } } });
  f.plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nSmall bug fix fits.' },
    { result:"Fixed the crash." },
    CLEAN,
  );
  const { slug } = await f.service.request(f.project, { text:"Fix the crash in bar.js", topic:"new", preset:"p-claude" });
  const line = await f.rest(slug), works = worksOf(line);
  assert.match(f.calls[0].prompt(), /; marker only, then stop: small-bug-fix\n/);
  assert.deepEqual(f.calls.map(c => c.agent), ["claude", "codex", "claude"]);
  assert.equal(works[0].off, "discarded");
  assert.equal(f.service.stateOf(f.project).lines.find(l => l.slug === slug).draftStarterId, works[1].id);
  assert.equal(f.detail(slug, works[1].id).front["agent selection"], "step");
  assert.equal(works[1].replaces, works[0].id);
  assert.match(f.calls[1].prompt(), /Fix the crash in bar\.js/);
  assert.match(f.calls[1].prompt(), /chose the workflow "small-bug-fix"/);
  assert.equal(f.detail(slug, works[1].id).front["workflow step"], "fix");
  assert.equal(line.front["workflow state"], "done");
  assert.equal(line.front["workflow run"], "1");
});

test("step model: an agent that goes on working after naming such a workflow is stopped, and Step 1 runs once", async t => {
  const f = makeFixture(t, THREE);
  f.service.workflows.patch("small-bug-fix", { steps:{ fix:{ agent:"p-codex" } } });
  f.plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nI will fix it.', delay:60000 },
    { result:"Fixed the crash." },
    CLEAN,
  );
  const started = Date.now();
  const { slug } = await f.service.request(f.project, { text:"Fix the crash in bar.js", topic:"new", preset:"p-claude" });
  await until(() => f.calls.length >= 3, "the review to start", 20000);
  const line = await f.rest(slug), works = worksOf(line);
  assert.ok(Date.now() - started < 30000, "it did not wait for the first agent to end");
  assert.deepEqual(f.calls.map(c => c.agent), ["claude", "codex", "claude"]);
  assert.deepEqual(works.map(w => w.off || "done"), ["discarded", "done", "done"]);
  assert.equal(line.front["workflow state"], "done");
});

test("step model: Step 1 set to its role runs on the role's model, and set to the Line's own agent stays put", async t => {
  const f = makeFixture(t, THREE);
  f.service.workflows.setRoles({ roles:{ coding:["p-codex"] } });
  const rec = () => f.service.workflows.get("small-bug-fix");
  assert.equal(WorkflowRun.step1Preset(f.service, rec(), { agent:"claude", preset:THREE.presets[0] }).id, "p-codex");
  assert.equal(WorkflowRun.step1Preset(f.service, rec(), { agent:"codex", preset:THREE.presets[2] }), null);
  f.plans.push({ result:'<!-- penecho: workflow="small-bug-fix" -->\nSmall bug fix.' }, { result:"Fixed." }, CLEAN);
  const { slug } = await f.service.request(f.project, { text:"Fix typo", topic:"new", preset:"p-claude" });
  await f.rest(slug);
  assert.deepEqual(f.calls.map(c => c.agent), ["claude", "codex", "claude"]);
  const same = structuredClone(rec());
  same.workflow.steps[0].model = "same";
  assert.equal(WorkflowRun.step1Preset(f.service, same, { agent:"claude", preset:THREE.presets[0] }), null);
});

test("step model: an Autopilot non-manual chooser hands Step 1 off to the Step 1 model", async t => {
  const presets = THREE.presets.map(p => p.id === "p-sonnet" ? { ...p, allowDelegation:false } : p);
  const f = makeFixture(t, { ...THREE, presets });
  f.service.workflows.patch("small-bug-fix", { steps:{ fix:{ agent:"p-codex" } } });
  f.service.workflows.patch("coding", { steps:{ build:{ agent:"p-sonnet" } } });
  const running = { agent:"claude", preset:presets[0] };
  const said = WorkflowRun.coordinatorSays(f.service, running);
  assert.match(said, /small-bug-fix → Codex\. Give that Step 1 to it as a part/);
  assert.doesNotMatch(said, /Sonnet/, "never an agent kept from handed-out work");
  assert.equal(WorkflowRun.coordinatorSays(f.service, running, "coding"), "");
  const front = { orchestrator:"yes" };
  const { slug } = await f.service.createTopic(f.project, { text:"Fix typo", agent:"claude", preset:"p-claude", start:false }, front);
  f.plans.push({ result:'<!-- penecho: workflow="small-bug-fix" -->\nSmall bug fix fits.' }, { result:"Fixed." }, CLEAN);
  await f.service.begin(f.project, slug);
  await f.rest(slug);
  assert.deepEqual(f.calls.map(c => c.agent), ["claude", "codex", "claude"]);
  assert.match(f.calls[0].prompt(), /marker only, then stop:[^\n]*small-bug-fix/);
});

test("step model: no hand-over when Step 1's model is the one already choosing, is out of usage, or was not picked", async t => {
  const f = makeFixture(t, { ...THREE, quotaBlocks:p => p.id === "p-codex" ? { blocked:true, resetsAt:Date.now() + 3600000 } : { blocked:false } });
  f.service.workflows.patch("small-bug-fix", { steps:{ fix:{ agent:"p-claude" } } });
  f.service.workflows.patch("coding", { steps:{ build:{ agent:"p-codex" } } });
  f.plans.push({ result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed.' }, CLEAN);
  const { slug } = await f.service.request(f.project, { text:"Fix typo", topic:"new", preset:"p-claude" });
  const works = worksOf(await f.rest(slug));
  assert.doesNotMatch(f.calls[0].prompt(), /marker only, then stop/);
  assert.equal(works.length, 2);
  assert.ok(!works[0].off);
});

test("step model: a workflow picked by hand starts on the model set for its Step 1", async t => {
  const f = makeFixture(t, THREE);
  f.service.workflows.patch("small-bug-fix", { steps:{ fix:{ agent:"p-codex" } } });
  f.plans.push({ result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed.' }, CLEAN);
  const { slug } = await f.service.request(f.project, { text:"Fix typo", topic:"new", preset:"p-claude", workflow:"small-bug-fix" });
  const works = worksOf(await f.rest(slug));
  assert.equal(works.length, 2, "nothing is run twice");
  assert.deepEqual(f.calls.map(c => c.agent), ["codex", "claude"]);
  assert.equal(works[0].who, "codex");
  assert.equal(f.calls[0].model, "gpt-5.3-codex");
});

test("UI Design Step 1 uses the preset catalog when the person leaves the template open", async t => {
  const f = makeFixture(t);
  const toolDir = path.join(f.project.docsPath, ".penecho");
  const catalog = path.join(toolDir, "ui-templates.md");
  const workflowFile = path.join(toolDir, "workflows", "ui-design.md");
  const ask = "Design a dashboard for a team to track project issues.";

  for (const [title, make] of [
    ["no Make selection", undefined],
    ["AI picks", { kind:"ui", sub:"auto" }],
    ["explicit template and palette", { kind:"ui", sub:"precision-saas", color:"chalk-violet" }],
  ]) {
    await t.test(title, async () => {
      const firstCall = f.calls.length;
      f.plans.push({ result:"Designed the dashboard." }, CLEAN);
      const { slug } = await f.service.request(f.project, { text:ask, topic:"new", preset:"p-claude", workflow:"ui-design", make });
      await f.rest(slug);
      const prompt = f.calls[firstCall].prompt();
      const workflow = fs.readFileSync(workflowFile, "utf8");
      assert.ok(prompt.includes(workflowFile), "the selected workflow is delivered to the runner");
      assert.match(fs.readFileSync(catalog, "utf8"), /Precision SaaS \(`precision-saas`\)[\s\S]*Reference HTML/);
      assert.match(workflow, /Use the template and any palette the person selected or named/);
      assert.match(workflow, /If they left the template open, including AI picks, read the Docs folder's `\.penecho\/ui-templates\.md` and choose exactly one preset that best fits/);
      assert.match(workflow, /Inspect the chosen preset's reference HTML.*Name the preset in your result/s);
      if (make?.sub === "auto") assert.match(prompt, /visual template left to you/);
      else if (make) assert.match(prompt, /They chose the "Precision SaaS" UI design template.*Use the "Chalk Violet" color palette/);
      else assert.doesNotMatch(prompt, /They chose a UI design|They chose the ".*" UI design template/);
    });
  }
});

test("Quick design is one Work: one design, no review, the page as the result", async t => {
  const f = makeFixture(t);
  const workflowFile = path.join(f.project.docsPath, ".penecho", "workflows", "quick-design.md");
  const firstCall = f.calls.length;
  // A second plan waits in case a review were started: it must stay unused.
  f.plans.push({ result:"Designed the card: [Card](../../files/card/card.html)" }, CLEAN);
  const { slug } = await f.service.request(f.project, { text:"Design a small pricing card.", topic:"new", preset:"p-claude", workflow:"quick-design" });
  const view = await f.rest(slug);
  assert.equal(worksOf(view).length, 1, "no review and no fix Work follows");
  assert.equal(f.calls.length - firstCall, 1, "one agent run in all");
  assert.equal(f.plans.length, 1, "the review plan was never taken");
  assert.match(view.front.workflow, /^quick-design@/);
  assert.equal(view.front["workflow state"], "done");
  assert.ok(f.calls[firstCall].prompt().includes(workflowFile), "the workflow file is delivered to the runner");
  const file = fs.readFileSync(workflowFile, "utf8");
  assert.match(file, /one direction, no alternatives and no rounds of correction/);
  assert.match(file, /### Distinct design/);
  assert.doesNotMatch(file, /## Step 2|### Design every state/);
});

test("Quick bug fix is one Work: lightweight/headless-browser check, no full tests, no review", async t => {
  const f = makeFixture(t);
  const workflowFile = path.join(f.project.docsPath, ".penecho", "workflows", "quick-bug-fix.md");
  const firstCall = f.calls.length;
  // A second plan waits in case a review were started: it must stay unused.
  f.plans.push({ result:"Fixed the button alignment and verified it in a headless browser." }, CLEAN);
  const { slug } = await f.service.request(f.project, { text:"Fix the misaligned Save button padding.", topic:"new", preset:"p-claude", workflow:"quick-bug-fix" });
  const view = await f.rest(slug);
  assert.equal(worksOf(view).length, 1, "no review and no fix Work follows");
  assert.equal(f.calls.length - firstCall, 1, "one agent run in all");
  assert.equal(f.plans.length, 1, "the review plan was never taken");
  assert.match(view.front.workflow, /^quick-bug-fix@/);
  assert.equal(view.front["workflow state"], "done");
  assert.ok(f.calls[firstCall].prompt().includes(workflowFile), "the workflow file is delivered to the runner");
  const file = fs.readFileSync(workflowFile, "utf8");
  assert.match(file, /headless browser/i);
  assert.match(file, /no full test/i);
  assert.match(file, /### Small safe change/);
  assert.match(file, /### Prove it before done/);
  assert.doesNotMatch(file, /## Step 2|### Find the root cause/);
});

test("a Skill added to a review step reaches the reviewer, before the reviewer's rules", async t => {
  const f = makeFixture(t, THREE);
  f.service.workflows.create({ from:"small-bug-fix", name:"My fix" });
  const files = f.service.workflows.detail("my-fix").workflow.files.map(x => x.path === "workflow.md"
    ? { ...x, text:x.text.replace(/^(- challengers:.*)$/m, "$1\n- skills: house-style") } : x);
  files.push({ path:"skills/house-style.md", text:"---\nid: house-style\nname: House style\nversion: 1.0.0\ndescription: Ours.\nauthor: me\n---\n\nFlag every tab character as a P2.\n" });
  f.service.workflows.save("my-fix", { files });
  f.plans.push({ result:'<!-- penecho: workflow="my-fix" -->\nFixed.' }, CLEAN);
  const { slug } = await f.service.request(f.project, { text:"Fix typo", topic:"new", preset:"p-claude" });
  await f.rest(slug);
  const prompt = f.calls[1].prompt();
  assert.match(prompt, /<skill name="House style">\nFlag every tab character as a P2\.\n<\/skill>/);
  assert.ok(prompt.indexOf("House style") < prompt.indexOf("Change nothing"));
});

// ---------- Helpers in steps: what a step was given, what the agent said each Skill changed, what the check found ----------
test("helpers in steps: the prompt asks for one hidden line per Skill, the note is hidden from the result and shown only for a Skill really given", async t => {
  const f = makeFixture(t, THREE);
  f.service.workflows.create({ from:"small-bug-fix", name:"My fix" });
  const files = f.service.workflows.detail("my-fix").workflow.files.map(x => x.path === "workflow.md"
    ? { ...x, text:x.text.replace(/^(- challengers:.*)$/m, "$1\n- skills: house-style") } : x);
  files.push({ path:"skills/house-style.md", text:"---\nid: house-style\nname: House style\nversion: 1.0.0\ndescription: Ours.\nauthor: me\n---\n\nFlag every tab character as a P2.\n" });
  f.service.workflows.save("my-fix", { files });
  f.plans.push(
    { result:'<!-- penecho: workflow="my-fix" -->\nFixed.' },
    { result:'Found one regression.\n1. [P1] `foo.js:4` Edge case crashes on empty input. Fix: guard it.\n2. [P3] Rename helper.\nNot checked: none.\nReview: P0=0 P1=1 P2=0 P3=1\n<!-- penecho: helper="House style | Flagged two tab characters as P2." -->\n<!-- penecho: helper="A Skill nobody gave | It rewrote everything." -->' },
    { result:"Fixed the P1." },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix typo", topic:"new", preset:"p-claude" });
  const finalDoc = await f.rest(slug);
  const works = worksOf(finalDoc);

  const reviewPrompt = f.calls[1].prompt();
  assert.match(reviewPrompt, /end with <!-- penecho: helper="Skill name \| in under 20 words, what it changed, or that it did not matter" --> once for each Skill above/);
  assert.ok(reviewPrompt.indexOf("helper=") > reviewPrompt.indexOf("</skill>") && reviewPrompt.indexOf("helper=") < reviewPrompt.indexOf("Change nothing"));
  assert.match(f.calls[2].prompt(), /helper="Skill name/, "the fix step's own Skills are asked about too");

  const d2 = f.detail(slug, works[1].id);
  assert.doesNotMatch(d2.result, /penecho:|House style \||nobody gave/);
  assert.match(d2.result, /Edge case crashes/);
  assert.deepEqual(JSON.parse(d2.front["helper notes"]), [{ name:"House style", text:"Flagged two tab characters as P2." }, { name:"A Skill nobody gave", text:"It rewrote everything." }]);

  const line = f.service.lineFrom(f.project, { slug, path:`lines/${slug}.md`, title:finalDoc.title, doc:finalDoc, text:f.service.readDoc(f.project, slug), mtime:Date.now() });
  const review = line.workflow.steps.find(st => st.isChecking);
  assert.equal(review.helpers.skills.length, 1);
  assert.equal(review.helpers.skills[0].name, "House style");
  assert.ok(review.helpers.opinions.length >= 1, "its second opinion is named");
  assert.deepEqual(review.helpers.notes, [{ id:"house-style", name:"House style", text:"Flagged two tab characters as P2." }], "a note for a Skill that was not given never shows");
  assert.deepEqual(review.helpers.verdict, { p0:0, p1:1, p2:0, p3:1 });
  assert.deepEqual(review.helpers.findings.map(x => x.sev), ["P1", "P3"]);
  assert.match(review.helpers.findings[0].text, /^`?foo\.js:4`? ?Edge case crashes|foo\.js:4 Edge case crashes/);
  const fix = line.workflow.steps.find(st => st.fixes);
  assert.equal(fix.fixes, review.id, "the fix step says which check it follows");
  assert.deepEqual(fix.helpers.skills.map(x => x.id), ["take-review-findings", "prove-it"], "the fix step names the Skills its prompt gave");
  assert.equal(fix.helpers.notes, undefined, "no note was said for them");
});

test("helpers in steps: a Work that ends without the line has no notes, and a stopped Work keeps none", async t => {
  const f = makeFixture(t, THREE);
  f.service.workflows.create({ from:"small-bug-fix", name:"My fix" });
  const files = f.service.workflows.detail("my-fix").workflow.files.map(x => x.path === "workflow.md"
    ? { ...x, text:x.text.replace(/^(- challengers:.*)$/m, "$1\n- skills: house-style") } : x);
  files.push({ path:"skills/house-style.md", text:"---\nid: house-style\nname: House style\nversion: 1.0.0\ndescription: Ours.\nauthor: me\n---\n\nFlag every tab character as a P2.\n" });
  f.service.workflows.save("my-fix", { files });
  f.plans.push({ result:'<!-- penecho: workflow="my-fix" -->\nFixed.' }, CLEAN);
  const { slug } = await f.service.request(f.project, { text:"Fix typo", topic:"new", preset:"p-claude" });
  const finalDoc = await f.rest(slug);
  const works = worksOf(finalDoc);
  assert.equal(f.detail(slug, works[1].id).front["helper notes"], undefined);
  const line = f.service.lineFrom(f.project, { slug, path:`lines/${slug}.md`, title:finalDoc.title, doc:finalDoc, text:f.service.readDoc(f.project, slug), mtime:Date.now() });
  const review = line.workflow.steps.find(st => st.isChecking);
  assert.equal(review.helpers.notes, undefined);
  assert.deepEqual(review.helpers.findings, [], "a clean check lists nothing");
  assert.deepEqual(review.helpers.verdict, { p0:0, p1:0, p2:0, p3:0 });
});

test("PATCH /agents/quotas/manual-allow wakes an already-waiting workflow even while workflow retry is still in the future", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wf-manual-allow-wake-"));
  const dir = path.join(root, "state");
  fs.mkdirSync(dir, { recursive:true });

  const script = path.join(root, "runner.cjs");
  fs.writeFileSync(script, `
const plan = JSON.parse(process.argv[2]), resume = process.argv[3], say = o => console.log(JSON.stringify(o));
require("node:readline").createInterface({ input:process.stdin }).once("line", line => {
  require("node:fs").writeFileSync(plan.promptFile, JSON.parse(line).message.content.map(p => p.text || "").join(""));
  const id = resume || plan.session;
  say({ type:"system", subtype:"init", session_id:id, model:plan.model || "fixture" });
  if (plan.result) {
    say({ type:"assistant", message:{ id:plan.promptFile, model:plan.model || "fixture", usage:{ input_tokens:20, cache_read_input_tokens:0, cache_creation_input_tokens:0, output_tokens:20 }, content:[{ type:"text", text:plan.result }] } });
  }
  setTimeout(() => {
    say({ type:"result", session_id:id, is_error:false, result:plan.result || "Done." });
    process.stdin.unref();
  }, plan.delay || 5);
});`);

  const calls = [], plans = [];
  const runners = [
    { id:"claude", name:"Claude Code", available:true },
    { id:"codex", name:"Codex", available:true },
  ];
  const agents = {
    available:() => runners,
    command:(agent, { workdir, resume, model }) => {
      const next = plans.shift() || {};
      const plan = { session:`session-${calls.length + 1}`, model:model || agent, ...next, promptFile:path.join(root, `prompt-${calls.length}`) };
      calls.push({ agent, resume, model:plan.model });
      return { command:process.execPath, args:[script, JSON.stringify(plan), resume || ""], cwd:workdir, input:"stream-json", ownInstructions:true };
    },
  };

  const lines = createProjectLines({
    directory:dir,
    authorizeRead:() => null,
    authorizeWrite:() => null,
    readJson:async req => req._body ?? {},
    send:(res, code, data) => { res.writeHead(code); res.end(JSON.stringify(data)); },
    computerRounds:0,
    serviceOptions:{ autoWatch:false, recoverOnStart:false, schedules:false, memory:{ home:root, env:{} }, conversations:{ home:root, env:{} } },
    agents,
  });
  const project = lines.service.store.create({ name:"Manual allow wake test", docsPath:path.join(root, "docs") });
  project.follow = false;

  t.after(async () => {
    for (const job of lines.service.runningJobs()) await lines.service.stopWork(project, job.slug).catch(() => {});
    lines.close();
    fs.rmSync(root, { recursive:true, force:true });
  });

  const pClaude = lines.service.presets.add({ name:"Claude Code · opus", agent:"claude", model:"claude-opus-4-6", effort:"high" });
  lines.service.presets.add({ name:"Codex · gpt-5", agent:"codex", model:"gpt-5.3-codex", effort:"high" });

  // Block both candidates with a future reset (+1 hour).
  const futureReset = Date.now() + 3600 * 1000;
  lines.service.agentQuotas.recordLimitHit({ runner:"claude", resetsAt:futureReset, reason:"Claude limit" });
  lines.service.agentQuotas.recordLimitHit({ runner:"codex", resetsAt:futureReset, reason:"Codex limit" });

  const callHttp = async (method, urlPath, body = null) => {
    const req = {
      method,
      url:urlPath,
      _body:body,
      headers:{ host:"127.0.0.1", "content-type":"application/json" },
      socket:{ remoteAddress:"127.0.0.1" },
    };
    let status = 0, payload = "";
    const res = {
      headersSent:false,
      writeHead(code) { status = code; this.headersSent = true; },
      end(data) { payload = String(data || ""); },
      destroy() {},
    };
    await lines.handle(req, res, new URL(`http://127.0.0.1${urlPath}`));
    return { status, body:payload ? JSON.parse(payload) : null };
  };

  const doc = slug => F.parseLine(lines.service.readDoc(project, slug));

  plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed it.' },
    { result:"Looks clean.\nReview: P0=0 P1=0 P2=0 P3=0" },
  );

  const { slug } = await lines.service.request(project, { text:"Fix bug", topic:"new", preset:pClaude.id });
  const waitingDoc = await until(() => {
    const d = doc(slug);
    return d.front["workflow state"] === "waiting" ? d : null;
  }, "workflow to enter waiting state");

  const retryAtMs = Date.parse(waitingDoc.front["workflow retry"]);
  assert.ok(retryAtMs > Date.now() + 60_000, "workflow retry is well in the future");
  assert.equal(calls.length, 1, "Step 2 has not started while all candidates are blocked");

  // Regular (non-forced) poll check must still respect the future retryAt.
  WorkflowRun.checkWaitingWorkflows(lines.service);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(doc(slug).front["workflow state"], "waiting");
  assert.equal(calls.length, 1);

  // Manually allowing an unrelated agent keeps this workflow waiting because its candidates are still blocked.
  const unrelatedRes = await callHttp("PATCH", "/api/lines/agents/quotas/manual-allow", { key:"kimi", allowed:true });
  assert.equal(unrelatedRes.status, 200);
  await until(() => doc(slug).front["workflow state"] === "waiting", "workflow to stay waiting when only unrelated agent is allowed");
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(doc(slug).front["workflow state"], "waiting");
  assert.equal(calls.length, 1);

  // Manually allowing Codex while retryAt is still in the future must immediately wake Step 2 and complete the workflow.
  const allowRes = await callHttp("PATCH", "/api/lines/agents/quotas/manual-allow", { key:"codex", allowed:true });
  assert.equal(allowRes.status, 200);

  const finalDoc = await until(() => {
    const d = doc(slug);
    return !lines.service.heldWorks(project, slug).length && d.front["workflow state"] === "done" ? d : null;
  }, "waiting workflow to wake and finish after manual allow");

  assert.ok(retryAtMs > Date.now(), "retryAt remained in the future throughout");
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(calls.length, 2, "Step 2 ran after manual allow");
  assert.equal(calls[1].agent, "codex", "normal candidate selection chose the manually allowed reviewer");
});

test("canvas sidebar requests never look for, prompt with, or start a workflow", async t => {
  const { newBundle } = require("../../modules/projects/canvas-file.js");
  const { service, project, calls, plans, doc } = makeFixture(t);
  const canvasRel = "files/canvas-107/canvas.penecho.json";
  service.store.writeBytes(project, canvasRel, JSON.stringify(newBundle({ id:"lines-canvas-107", name:"Canvas 107" })));

  // Even if the agent emits a workflow marker in its response, canvas sidebar requests must never start a workflow
  // or prompt the agent with workflows.
  plans.push(
    { delay:40, result:'<!-- penecho: workflow="coding" -->\nAdded London clock.' },
  );

  const made = await service.request(project, {
    text:"add clock for london",
    canvas:canvasRel,
    preset:"p-claude",
  });
  const slug = made.slug;

  // While running, lineView must never report workflowChoosing or workflowNone for a canvas sidebar Work.
  const liveView = service.stateOf(project).lines.find(l => l.slug === slug);
  assert.ok(liveView, "canvas line appears in state while running");
  assert.equal(liveView.workflow, undefined, "no active workflow on canvas request");
  assert.equal(liveView.workflowChoosing, undefined, "canvas sidebar request never shows Choosing a workflow");
  assert.equal(liveView.workflowNone, undefined, "canvas sidebar request never shows No workflow");

  await until(() => {
    const d = doc(slug);
    return !service.heldWorks(project, slug).length && d.steps.some(s => F.AGENT_LIKE(s) && s.done);
  }, "first canvas work to finish");

  assert.equal(calls.length, 1, "only one Work ran — no review/follow-up workflow steps");
  const prompt1 = calls[0].prompt();
  assert.doesNotMatch(prompt1, /<!--\s*penecho:\s*workflow=/i, "canvas prompt never instructs agent to pick a workflow");
  assert.doesNotMatch(prompt1, /\.penecho\/workflows\//i, "canvas prompt never lists project workflow files");
  assert.equal(doc(slug).front.workflow, undefined, "workflow front matter stays unset on canvas line");

  const doneView = service.stateOf(project).lines.find(l => l.slug === slug);
  assert.equal(doneView.workflow, undefined);
  assert.equal(doneView.workflowChoosing, undefined);
  assert.equal(doneView.workflowNone, undefined, "done canvas work never shows No workflow");

  // Even if a pre-existing canvas Work had a legacy "workflow marker: none" on disk, lineView suppresses workflowNone.
  const firstWork = doc(slug).steps.find(F.AGENT_LIKE);
  const detRel = F.detailPath(slug, firstWork.id);
  service.store.writeText(project, detRel, F.setFront(service.store.readText(project, detRel).text, {
    "workflow marker":'<!-- penecho: workflow="none" -->',
  }));
  const legacyView = service.stateOf(project).lines.find(l => l.slug === slug);
  assert.equal(legacyView.workflowNone, undefined, "legacy workflow marker none is suppressed for canvas work");

  // Follow-up request on the same Canvas sidebar also skips workflows completely, even when asking a question.
  plans.push({ result:'Which background?\n<!-- penecho: ask="Style? | Light | Dark" -->' });
  await service.request(project, {
    text:"make it black background",
    canvas:canvasRel,
    topic:slug,
    preset:"p-claude",
  });
  await until(() => {
    const d = doc(slug);
    return !service.heldWorks(project, slug).length && service.lineQuestionsState(project, slug, d).allQuestions.length > 0;
  }, "second canvas work to pause on its question");
  assert.equal(calls.length, 2, "follow-up canvas request ran as one Work with no workflow steps");
  assert.doesNotMatch(calls[1].prompt(), /<!--\s*penecho:\s*workflow=/i);
  assert.equal(doc(slug).front.workflow, undefined);

  // Answering a question on a Canvas sidebar Work inherits the canvas binding and still skips workflows.
  const q = service.lineQuestionsState(project, slug, doc(slug)).allQuestions[0];
  assert.ok(q, "second canvas work recorded its question");
  plans.push({ result:'<!-- penecho: workflow="coding" -->\nSwitched to Dark.' });
  await service.answer(project, slug, q.id, "Dark");
  await until(() => {
    const d = doc(slug);
    return !service.heldWorks(project, slug).length && calls.length === 3 && d.steps.filter(s => F.AGENT_LIKE(s) && s.done).length >= 2;
  }, "answer work on canvas line to finish");
  assert.equal(calls.length, 3, "answering a canvas question ran as one Work with no workflow steps");
  assert.doesNotMatch(calls[2].prompt(), /<!--\s*penecho:\s*workflow=/i);
  assert.equal(doc(slug).front.workflow, undefined);
});

test("canvas sidebar reply to a question on an existing workflow runs standalone and preserves history", async t => {
  const { newBundle } = require("../../modules/projects/canvas-file.js");
  const { service, project, calls, plans, doc } = makeFixture(t);

  // Start a normal Small bug fix workflow whose Step 1 asks a question and pauses.
  plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nShould I change the footer too?\n<!-- penecho: ask="Change footer? | Yes | No" -->' },
  );
  const made = await service.request(project, {
    text:"fix the login typo",
    topic:"new",
    preset:"p-claude",
  });
  const slug = made.slug;
  await until(() => {
    const d = doc(slug);
    return !service.heldWorks(project, slug).length && service.lineQuestionsState(project, slug, d).allQuestions.length > 0;
  }, "Small bug fix Step 1 to pause on its question");

  assert.equal(calls.length, 1);
  assert.match(String(doc(slug).front.workflow || ""), /^small-bug-fix@/, "Small bug fix started before canvas reply");
  assert.equal(doc(slug).front["workflow state"], "running");

  // Attach a Canvas to this Task (so replying from its Canvas sidebar routes to this Task).
  const canvasRel = `files/${slug}/canvas.penecho.json`;
  service.store.writeBytes(project, canvasRel, JSON.stringify(newBundle({ id:`lines-${slug}`, name:"Bug board" })));

  // Reply from the Canvas sidebar: must run as standalone work and NEVER start Small bug fix's Review step.
  plans.push({ result:'<!-- penecho: workflow="coding" -->\nUpdated the board without touching the footer.' });
  await service.request(project, {
    text:"No, just sketch the fix on the canvas",
    canvas:canvasRel,
    preset:"p-claude",
  });

  await until(() => {
    const d = doc(slug);
    return !service.heldWorks(project, slug).length && calls.length >= 2 && d.steps.filter(s => F.AGENT_LIKE(s) && s.done).length >= 2 && d.status === "done";
  }, "canvas sidebar reply to finish without starting Review");

  // Give any trailing async due() tick a moment to ensure no Review step starts.
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(calls.length, 2, "only the standalone canvas reply ran — Review step never started");
  assert.doesNotMatch(calls[1].prompt(), /<!--\s*penecho:\s*workflow=/i, "canvas reply prompt has no workflow instructions");
  assert.doesNotMatch(calls[1].prompt(), /PenEcho continues the workflow|Workflow "Small bug fix"/i, "canvas reply was not run as the Review step");

  const finalDoc = doc(slug);
  assert.match(String(finalDoc.front.workflow || ""), /^small-bug-fix@/, "earlier workflow is preserved in Task history");
  assert.equal(finalDoc.front["workflow state"], "done", "superseded workflow is settled as done");
  const wfWorks = finalDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(wfWorks.length, 2, "only Step 1 and the standalone canvas reply exist");
  const step1Det = F.splitFront(service.store.readText(project, F.detailPath(slug, wfWorks[0].id)).text).front;
  const replyDet = F.splitFront(service.store.readText(project, F.detailPath(slug, wfWorks[1].id)).text).front;
  assert.equal(step1Det["workflow step"], "fix", "Step 1 retains its workflow step in history");
  assert.equal(replyDet["workflow step"], undefined, "canvas reply is standalone work, not a workflow step");
  const wfState = WorkflowRun.stateOf(finalDoc, { service, project, slug });
  assert.equal(wfState.state, "done");
  assert.equal(wfState.steps[0].state, "done");
  assert.equal(wfState.steps[1].state, "skipped");
});

test("canvas sidebar reply to a Step 2 workflow question runs standalone and never starts Step 3", async t => {
  const { newBundle } = require("../../modules/projects/canvas-file.js");
  const { service, project, calls, plans, doc } = makeFixture(t);

  // Step 1 finishes Small bug fix's fix step, then Step 2 (Review) asks a question and pauses.
  plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed the typo.' },
    { result:'Need clarification before reviewing.\n<!-- penecho: ask="Check mobile too? | Yes | No" -->' },
  );
  const made = await service.request(project, {
    text:"fix the checkout typo",
    topic:"new",
    preset:"p-claude",
  });
  const slug = made.slug;
  await until(() => {
    const d = doc(slug);
    return !service.heldWorks(project, slug).length && calls.length === 2 && service.lineQuestionsState(project, slug, d).allQuestions.length > 0;
  }, "Small bug fix Review step to pause on its question");

  const canvasRel = `files/${slug}/canvas.penecho.json`;
  service.store.writeBytes(project, canvasRel, JSON.stringify(newBundle({ id:`lines-${slug}`, name:"Review board" })));

  plans.push({ result:'Review: P0=1 P1=0 P2=0 P3=0\nSketched on canvas.' });
  await service.request(project, {
    text:"Skip mobile and draw the flow on canvas",
    canvas:canvasRel,
    preset:"p-codex",
  });

  await until(() => {
    const d = doc(slug);
    return !service.heldWorks(project, slug).length && calls.length >= 3 && d.status === "done";
  }, "canvas reply to Step 2 question to finish standalone");

  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(calls.length, 3, "Step 3 (Fix findings) never started after canvas sidebar reply");
  assert.doesNotMatch(calls[2].prompt(), /PenEcho continues the workflow/i, "canvas reply did not receive a workflow step prompt");
  const finalDoc = doc(slug);
  assert.match(String(finalDoc.front.workflow || ""), /^small-bug-fix@/, "earlier workflow stays in history");
  assert.equal(finalDoc.front["workflow state"], "done");
  const wfState = WorkflowRun.stateOf(finalDoc, { service, project, slug });
  assert.equal(wfState.steps[1].workId, finalDoc.steps.filter(F.AGENT_LIKE)[1].id, "Step 2 history keeps the original review Work, not the canvas reply");
  assert.equal(wfState.steps[2].state, "skipped");
});

test("run-unsent validates supplied canvas before consuming an ordinary saved draft", async t => {
  const { newBundle } = require("../../modules/projects/canvas-file.js");
  const { service, project, calls, plans, doc } = makeFixture(t);

  // Save an ordinary unsent draft (no canvas link in the draft body).
  const saved = await service.saveUnsent(project, {
    text:"fix the header alignment",
    topic:"new",
  });
  const slug = saved.slug;
  const missingCanvasRel = `files/${slug}/canvas.penecho.json`;

  // Running that draft from the sidebar after its Canvas file disappears must fail and keep the draft intact.
  await assert.rejects(
    () => service.act(project, slug, "run-unsent", { step:saved.step, canvas:missingCanvasRel, preset:"p-claude" }),
    err => err && err.code === "NOT_FOUND" && err.status === 404,
    "missing canvas rejects with 404 NOT_FOUND",
  );
  assert.equal(calls.length, 0, "no agent ran when supplied canvas was missing");
  assert.ok(doc(slug).steps.some(s => s.id === saved.step && F.isUnsent(s)), "draft stays available after missing canvas rejection");
  assert.equal(doc(slug).front.workflow, undefined, "no workflow started");

  // Invalid canvas path also rejects without consuming the draft.
  await assert.rejects(
    () => service.act(project, slug, "run-unsent", { step:saved.step, canvas:"../escape.penecho.json", preset:"p-claude" }),
    err => err && err.code === "BAD_PATH",
    "invalid canvas path rejects with BAD_PATH",
  );
  assert.ok(doc(slug).steps.some(s => s.id === saved.step && F.isUnsent(s)), "draft stays available after invalid canvas path");

  // Once the Canvas file exists, run-unsent binds it, consumes the draft, and skips workflows.
  service.store.writeBytes(project, missingCanvasRel, JSON.stringify(newBundle({ id:`lines-${slug}`, name:"Header board" })));
  plans.push({ result:'<!-- penecho: workflow="small-bug-fix" -->\nAdjusted header on canvas.' });
  await service.act(project, slug, "run-unsent", { step:saved.step, canvas:missingCanvasRel, preset:"p-claude" });
  await until(() => {
    const d = doc(slug);
    return !service.heldWorks(project, slug).length && d.steps.some(s => F.AGENT_LIKE(s) && s.done);
  }, "validated canvas draft to run and finish");

  assert.equal(calls.length, 1, "only one Work ran with no workflow steps");
  assert.doesNotMatch(calls[0].prompt(), /<!--\s*penecho:\s*workflow=/i, "canvas-bound draft skipped workflow prompt");
  assert.equal(doc(slug).front.workflow, undefined, "no workflow started on canvas-bound draft");
  assert.equal(doc(slug).steps.some(s => s.id === saved.step && F.isUnsent(s)), false, "draft was consumed once canvas existed");
});

test("in-flight workflow on a Canvas sidebar Task settles cleanly without advancing to Review", async t => {
  const { newBundle } = require("../../modules/projects/canvas-file.js");
  const { service, project, calls, doc } = makeFixture(t);

  const slug = "canvas-48";
  const canvasRel = `files/${slug}/canvas.penecho.json`;
  service.store.writeBytes(project, canvasRel, JSON.stringify(newBundle({ id:`lines-${slug}`, name:"Canvas 48" })));
  service.store.writeText(project, `lines/${slug}.md`, [
    "---",
    "id: MY-28",
    "status: working",
    "who: \"@claude\"",
    "workflow: small-bug-fix@1.0.0",
    "workflow run: 1",
    "workflow state: running",
    "---",
    "",
    "# Canvas 48",
    "",
    "## Ask · 2026-12-11 15:10",
    "",
    "draw a clock on canvas",
    "",
    `> On the Canvas [Canvas 48](../${canvasRel})`,
    "",
    "## [x] Work 1 · @claude · 2 min",
    "",
    "Drew the clock.",
    "",
    `[Details](../works/${slug}/work-1.md)`,
    "",
  ].join("\n"));
  service.store.writeText(project, `works/${slug}/work-1.md`, [
    "---",
    `line: ../../lines/${slug}.md`,
    "step: Work 1",
    "who: \"@claude\"",
    "workflow pick: small-bug-fix",
    "workflow step: fix",
    "workflow run: 1",
    "---",
    "",
    "# Work 1: Canvas 48",
    "",
    "## Result",
    "",
    "Drew the clock.",
    "",
  ].join("\n"));

  const acted = await WorkflowRun.due(service, project, slug, doc(slug));
  assert.equal(acted, false, "due() does not launch Review on a Canvas sidebar workflow");
  assert.equal(calls.length, 0, "no follow-up workflow agent started");
  const settled = doc(slug);
  assert.equal(settled.front["workflow state"], "done", "legacy in-flight Canvas workflow is settled as done");
  assert.equal(settled.steps.filter(F.AGENT_LIKE).length, 1, "no Review Work was appended");
  const detFront = F.splitFront(service.store.readText(project, `works/${slug}/work-1.md`).text).front;
  assert.equal(detFront.next, undefined, "no workflow Next buttons were stamped onto the Canvas Work");

  // Direct startChosen() on a Canvas Work is also a no-op.
  const wfRec = service.workflows.get("small-bug-fix");
  const work1 = settled.steps.find(F.AGENT_LIKE);
  service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { workflow:null, "workflow run":null, "workflow state":null }));
  assert.equal(WorkflowRun.startChosen(service, project, slug, work1, wfRec), 0);
  assert.equal(doc(slug).front.workflow, undefined, "startChosen never starts a workflow on a Canvas Work");
});

test("canvas sidebar request with a manually selected workflow runs Step 1 and advances to Review", async t => {
  const { newBundle } = require("../../modules/projects/canvas-file.js");
  const { service, project, calls, plans, doc } = makeFixture(t);

  const canvasRel = "files/canvas-manual-wf/canvas.penecho.json";
  service.store.writeBytes(project, canvasRel, JSON.stringify(newBundle({ id:"lines-canvas-manual-wf", name:"Canvas Manual" })));

  // Save an unsent Ask from the Canvas sidebar with a manually picked workflow, then run it.
  const saved = await service.saveUnsent(project, { text:"Fix the clock hands on canvas", canvas:canvasRel, workflow:"small-bug-fix" });
  const unsentDoc = doc(saved.slug);
  const unsentAsk = unsentDoc.steps.find(s => s.id === saved.step);
  assert.equal(unsentAsk?.workflowPick, "small-bug-fix", "saveUnsent records the manual workflow pick on the Canvas Ask");

  plans.push({ result:"Fixed the clock hands." });
  plans.push({ result:"Review: P0=0 P1=0 P2=0 P3=0\nVerified clean." });
  await service.act(project, saved.slug, "run-unsent", { step:saved.step, preset:"p-claude" });
  await until(() => {
    const d = doc(saved.slug);
    return calls.length >= 2 && d.front["workflow state"] === "done" && d.steps.filter(F.AGENT_LIKE).every(w => w.done);
  }, "manual Canvas workflow to finish Step 1 and Review");

  assert.equal(calls.length, 2, "Step 1 and Review both ran for manually selected Canvas workflow");
  assert.match(calls[0].prompt(), /The person chose the workflow "small-bug-fix"/i, "Step 1 prompt includes the manually picked workflow");
  assert.match(calls[1].prompt(), /PenEcho continues the workflow|small-bug-fix/i, "Step 2 received the workflow step prompt");
  const finished = doc(saved.slug);
  assert.equal(finished.front.workflow, "small-bug-fix@1.0.0");
  assert.equal(finished.front["workflow state"], "done");
});

test("canvas sidebar draft with saved workflow refuses to launch standalone when Workflows are off and keeps the draft", async t => {
  const { newBundle } = require("../../modules/projects/canvas-file.js");
  const { service, project, calls, plans, doc } = makeFixture(t);

  const canvasRel = "files/canvas-wf-off/canvas.penecho.json";
  service.store.writeBytes(project, canvasRel, JSON.stringify(newBundle({ id:"lines-canvas-wf-off", name:"Canvas WF Off" })));

  // Save a draft with a manual workflow pick while Workflows are on.
  const saved = await service.saveUnsent(project, { text:"Fix layout spacing", canvas:canvasRel, workflow:"small-bug-fix" });
  const slug = saved.slug;

  // Turn Workflows off globally -> run-unsent rejects with WORKFLOWS_OFF and keeps the draft intact.
  service.workflows.setRules({ enabled:false });
  await assert.rejects(
    () => service.act(project, slug, "run-unsent", { step:saved.step, preset:"p-claude" }),
    err => err?.code === "WORKFLOWS_OFF" && err?.status === 409,
    "global Workflows off blocks launching a draft with a saved workflow pick",
  );
  assert.equal(calls.length, 0, "no standalone Run launched while global Workflows are off");
  assert.equal(doc(slug).steps.filter(F.AGENT_LIKE).length, 0, "no Work step appended");
  const keptGlobal = doc(slug).steps.find(s => s.id === saved.step);
  assert.equal(F.isUnsent(keptGlobal), true, "draft stays unsent when blocked by global Workflows off");
  assert.equal(keptGlobal?.workflowPick, "small-bug-fix", "draft preserves saved workflow choice");

  // Turn global Workflows back on, then turn Workflows off for this Task -> still blocked and draft kept.
  service.workflows.setRules({ enabled:true });
  await service.act(project, slug, "workflows", { enabled:false });
  await assert.rejects(
    () => service.act(project, slug, "run-unsent", { step:saved.step, preset:"p-claude" }),
    err => err?.code === "WORKFLOWS_OFF" && err?.status === 409,
    "Task-level Workflows off blocks launching a draft with a saved workflow pick",
  );
  assert.equal(calls.length, 0, "no standalone Run launched while Task Workflows are off");
  const keptLine = doc(slug).steps.find(s => s.id === saved.step);
  assert.equal(F.isUnsent(keptLine), true, "draft stays unsent when blocked by Task Workflows off");

  // Re-enable Task Workflows -> the same kept draft now launches and runs Step 1 + Review.
  await service.act(project, slug, "workflows", { enabled:true });
  plans.push({ result:"Fixed layout spacing." });
  plans.push({ result:"Review: P0=0 P1=0 P2=0 P3=0\nAll good." });
  await service.act(project, slug, "run-unsent", { step:saved.step, preset:"p-claude" });
  await until(() => {
    const d = doc(slug);
    return calls.length >= 2 && d.front["workflow state"] === "done" && d.steps.filter(F.AGENT_LIKE).every(w => w.done);
  }, "re-enabled draft to complete Small bug fix");
  assert.equal(calls.length, 2);
  assert.match(calls[0].prompt(), /The person chose the workflow "small-bug-fix"/i);
  assert.equal(doc(slug).front.workflow, "small-bug-fix@1.0.0");
});

test("canvas sidebar Ask with a new workflow settles a workflow paused on Step 1 question and runs the new workflow through Review", async t => {
  const { newBundle } = require("../../modules/projects/canvas-file.js");
  const { service, project, calls, plans, doc } = makeFixture(t);

  // Start Small bug fix whose Step 1 pauses on a question.
  plans.push({ result:'<!-- penecho: workflow="small-bug-fix" -->\nShould I keep the old button?\n<!-- penecho: ask="Keep old button? | Yes | No" -->' });
  const made = await service.request(project, { text:"Fix the broken button", topic:"new", preset:"p-claude" });
  const slug = made.slug;
  await until(() => {
    const d = doc(slug);
    return !service.heldWorks(project, slug).length && service.lineQuestionsState(project, slug, d).allQuestions.length > 0;
  }, "Small bug fix Step 1 to pause on its question");
  assert.match(String(doc(slug).front.workflow || ""), /^small-bug-fix@/);
  assert.equal(doc(slug).front["workflow state"], "running");

  const canvasRel = `files/${slug}/canvas.penecho.json`;
  service.store.writeBytes(project, canvasRel, JSON.stringify(newBundle({ id:`lines-${slug}`, name:"Paused WF Canvas" })));

  // Save a Canvas Ask with Coding task and run it on the same agent.
  const saved = await service.saveUnsent(project, { text:"Build the new panel layout on canvas", canvas:canvasRel, workflow:"coding" });
  plans.push({ result:"Built the new panel layout." });
  plans.push({ result:"Review: P0=0 P1=0 P2=0 P3=0\nVerified clean." });
  await service.act(project, slug, "run-unsent", { step:saved.step, preset:"p-claude" });

  await until(() => {
    const d = doc(slug);
    return !service.heldWorks(project, slug).length && calls.length >= 3 && d.front["workflow state"] === "done" && d.steps.filter(F.AGENT_LIKE).every(w => w.done);
  }, "Coding task Step 1 and Review to finish after superseding paused Small bug fix");

  assert.equal(calls.length, 3, "Small bug fix Step 1 + Coding task Step 1 + Coding task Review ran");
  assert.match(calls[1].prompt(), /The person chose the workflow "coding"/i, "Coding task Step 1 received Coding task instructions");
  assert.match(calls[2].prompt(), /PenEcho continues the workflow "Coding task"/i, "Coding task Review step started");

  const finalDoc = doc(slug);
  assert.equal(finalDoc.front.workflow, "coding@1.0.0");
  assert.equal(finalDoc.front["workflow run"], "2");
  assert.equal(finalDoc.front["workflow state"], "done");
  const allRuns = WorkflowRun.allStatesOf(finalDoc, { service, project, slug });
  assert.equal(allRuns.length, 2, "both Small bug fix Run 1 and Coding task Run 2 are preserved");
  assert.equal(allRuns[0].id, "small-bug-fix");
  assert.equal(allRuns[0].state, "done");
  assert.equal(allRuns[1].id, "coding");
  assert.equal(allRuns[1].state, "done");
});

test("canvas sidebar Ask with a new workflow settles a workflow paused on Step 2 Review question (same agent) and runs the new workflow through Review", async t => {
  const { newBundle } = require("../../modules/projects/canvas-file.js");
  const { service, project, calls, plans, doc } = makeFixture(t);

  // Small bug fix Step 1 finishes, then Step 2 (Review) pauses on a question.
  plans.push(
    { result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed the typo.' },
    { result:'Need clarification before reviewing.\n<!-- penecho: ask="Check mobile too? | Yes | No" -->' },
  );
  const made = await service.request(project, { text:"Fix checkout typo", topic:"new", preset:"p-claude" });
  const slug = made.slug;
  await until(() => {
    const d = doc(slug);
    return !service.heldWorks(project, slug).length && calls.length === 2 && service.lineQuestionsState(project, slug, d).allQuestions.length > 0;
  }, "Small bug fix Step 2 Review to pause on its question");

  const reviewWork = doc(slug).steps.filter(F.AGENT_LIKE)[1];
  const reviewPreset = reviewWork.who === "codex" ? "p-codex" : "p-claude";

  const canvasRel = `files/${slug}/canvas.penecho.json`;
  service.store.writeBytes(project, canvasRel, JSON.stringify(newBundle({ id:`lines-${slug}`, name:"Paused Step2 Canvas" })));

  // Save a Canvas Ask with Coding task and run it on the SAME agent as Step 2 Review.
  const saved = await service.saveUnsent(project, { text:"Rebuild checkout flow on canvas", canvas:canvasRel, workflow:"coding" });
  plans.push({ result:"Rebuilt the checkout flow." });
  plans.push({ result:"Review: P0=0 P1=0 P2=0 P3=0\nVerified clean." });
  await service.act(project, slug, "run-unsent", { step:saved.step, preset:reviewPreset });

  await until(() => {
    const d = doc(slug);
    return !service.heldWorks(project, slug).length && calls.length >= 4 && d.front["workflow state"] === "done" && d.steps.filter(F.AGENT_LIKE).every(w => w.done);
  }, "Coding task Step 1 and Review to finish after superseding paused Step 2");

  assert.equal(calls.length, 4, "Small bug fix Step 1 + Review + Coding task Step 1 + Coding task Review ran");
  assert.match(calls[2].prompt(), /The person chose the workflow "coding"/i, "Coding task Step 1 received Coding task instructions");
  assert.match(calls[3].prompt(), /PenEcho continues the workflow "Coding task"/i, "Coding task Review step started");

  const finalDoc = doc(slug);
  assert.equal(finalDoc.front.workflow, "coding@1.0.0");
  assert.equal(finalDoc.front["workflow run"], "2");
  assert.equal(finalDoc.front["workflow state"], "done");
});

test("the agent's own marker freezes wf-run-<n>.md; reading or naming another workflow later changes nothing", async t => {
  const f = makeFixture(t);
  f.plans.push(
    { delay:400, result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed the export.' },
    { result:"Review: P0=0 P1=0 P2=0 P3=0\nVerified clean." },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix the export flow", topic:"new", preset:"p-claude" });
  const held = await until(() => f.service.heldWorks(f.project, slug)[0], "Step 1 held Work");

  WorkflowRun.observeMarker(f.service, f.project, slug, held, '<!-- penecho: workflow="small-bug-fix" -->');
  assert.equal(f.doc(slug).front.workflow, "small-bug-fix@1.0.0");
  assert.equal(WorkflowRun.readFrozenWorkflow(f.service, f.project, slug, 1)?.id, "small-bug-fix");

  assert.equal(WorkflowRun.observeCall(f.service, f.project, slug, held, { kind:"tool", i:1, verb:"Read", target:".penecho/workflows/coding.md" }), false);
  assert.equal(WorkflowRun.observeMarker(f.service, f.project, slug, held, '<!-- penecho: workflow="coding" -->'), null, "a second, different marker is ignored");
  assert.equal(f.doc(slug).front.workflow, "small-bug-fix@1.0.0");
  assert.equal(WorkflowRun.readFrozenWorkflow(f.service, f.project, slug, 1)?.id, "small-bug-fix");

  const midState = WorkflowRun.stateOf(f.doc(slug), { service:f.service, project:f.project, slug });
  assert.equal(midState.steps[0].id, "fix");
  assert.equal(midState.steps[0].workId, held.stepId);

  const finalDoc = await f.rest(slug);
  const works = finalDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(finalDoc.front.workflow, "small-bug-fix@1.0.0");
  assert.equal(finalDoc.front["workflow run"], "1");
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(f.calls.length, 2, "Step 1 + Review only (Step 1 was not re-run)");
  assert.equal(f.detail(slug, works[0].id).front["workflow step"], "fix");
  assert.equal(f.detail(slug, works[1].id).front["workflow step"], "review");
});

test("the agent's own marker backed out with none removes stale wf-run-<n>.md", async t => {
  const f = makeFixture(t);
  f.plans.push({ delay:400, result:'<!-- penecho: workflow="none" -->\nAnswered directly.' });
  const { slug } = await f.service.request(f.project, { text:"Quick question about exports", topic:"new", preset:"p-claude" });
  const held = await until(() => f.service.heldWorks(f.project, slug)[0], "Step 1 held Work");

  WorkflowRun.observeMarker(f.service, f.project, slug, held, '<!-- penecho: workflow="small-bug-fix" -->');
  const frozenRel = WorkflowRun.frozenDefPath(slug, 1);
  assert.equal(f.service.store.exists(f.project, frozenRel), true);

  WorkflowRun.observeMarker(f.service, f.project, slug, held, '<!-- penecho: workflow="none" -->');
  assert.equal(f.service.store.exists(f.project, frozenRel), false, "stale wf-run-1.md removed when tentative run is cleared");
  assert.equal(f.doc(slug).front.workflow || "", "");

  const finalDoc = await f.rest(slug);
  assert.equal(f.calls.length, 1);
  assert.equal(finalDoc.front.workflow || "", "");
});

test("changeWorkflow with handover: true overwrites wf-run-<n>.md on the same run", async t => {
  const f = makeFixture(t);
  f.plans.push(
    { delay:400, result:'<!-- penecho: workflow="small-bug-fix" -->\nInitial attempt.' },
    { result:"Built the feature cleanly." },
    { result:"Review: P0=0 P1=0 P2=0 P3=0\nVerified clean." },
  );
  const { slug } = await f.service.request(f.project, { text:"Build feature with handover", topic:"new", preset:"p-claude" });
  const held = await until(() => f.service.heldWorks(f.project, slug)[0], "Step 1 held Work");

  WorkflowRun.observeMarker(f.service, f.project, slug, held, '<!-- penecho: workflow="small-bug-fix" -->');
  assert.equal(WorkflowRun.readFrozenWorkflow(f.service, f.project, slug, 1)?.id, "small-bug-fix");

  await WorkflowRun.changeWorkflow(f.service, f.project, slug, { workflow:"coding", handover:true });
  assert.equal(f.doc(slug).front.workflow, "coding@1.0.0");
  assert.equal(f.doc(slug).front["workflow run"], "1", "handover reuses the same workflow run");
  assert.equal(WorkflowRun.readFrozenWorkflow(f.service, f.project, slug, 1)?.id, "coding", "wf-run-1.md overwritten to coding");

  const finalDoc = await f.rest(slug);
  assert.equal(finalDoc.front.workflow, "coding@1.0.0");
  assert.equal(finalDoc.front["workflow run"], "1");
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(f.calls.length, 3, "superseded Work 1 + handed-over Step 1 + Review");
});

test("mismatched frozen wf-run-<n>.md is ignored by readFrozenWorkflow and stateForHeader so Step 1 Work stays visible and due() does not re-run Step 1", async t => {
  const f = makeFixture(t);
  f.plans.push(
    { delay:400, result:"Built the feature." },
    { result:"Review: P0=0 P1=0 P2=0 P3=0\nVerified clean." },
  );
  const { slug } = await f.service.request(f.project, { text:"Build feature with stale frozen def", topic:"new", preset:"p-claude", workflow:"coding" });
  const held = await until(() => f.service.heldWorks(f.project, slug)[0], "Step 1 held Work");

  // Simulate a stale/mismatched wf-run-1.md belonging to small-bug-fix (Step 1 id: fix) while header.id is coding (Step 1 id: build).
  const wrongRec = f.service.workflows.get("small-bug-fix");
  f.service.store.writeText(f.project, WorkflowRun.frozenDefPath(slug, 1), `${wrongRec.workflow.raw.trim()}\n`);

  assert.equal(WorkflowRun.readFrozenWorkflow(f.service, f.project, slug, 1)?.id, "small-bug-fix");
  assert.equal(WorkflowRun.readFrozenWorkflow(f.service, f.project, slug, 1, "coding"), null, "mismatched frozen id rejected");

  const midState = WorkflowRun.stateOf(f.doc(slug), { service:f.service, project:f.project, slug });
  assert.equal(midState.workflow.id, "coding", "stateForHeader fell back to catalog workflow coding");
  assert.equal(midState.steps[0].id, "build");
  assert.equal(midState.steps[0].workId, held.stepId, "active Step 1 Work is not hidden by mismatched frozen file");

  const finalDoc = await f.rest(slug);
  const works = finalDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(f.calls.length, 2, "due() advanced to Review without re-running Step 1");
  assert.equal(works.length, 2);
  assert.equal(f.detail(slug, works[0].id).front["workflow step"], "build");
  assert.equal(f.detail(slug, works[1].id).front["workflow step"], "review");
});

test("same-ID confirmation with skip retains frozen wf-run-<n>.md despite mid-run catalog edit", async t => {
  const f = makeFixture(t);
  f.plans.push(
    { delay:400, result:'<!-- penecho: workflow="coding" skip="review" -->\nBuilt the export flow.' },
    { result:"Review: P0=0 P1=0 P2=0 P3=0\nVerified clean." },
  );
  const { slug } = await f.service.request(f.project, { text:"Build export flow with mid-run edit", topic:"new", preset:"p-claude" });
  const held = await until(() => f.service.heldWorks(f.project, slug)[0], "Step 1 held Work");

  // The agent's marker freezes wf-run-1.md to coding with original Step 1 id: build.
  WorkflowRun.observeMarker(f.service, f.project, slug, held, '<!-- penecho: workflow="coding" -->');
  assert.equal(WorkflowRun.readFrozenWorkflow(f.service, f.project, slug, 1)?.steps?.[0]?.id, "build");
  assert.equal(f.detail(slug, held.stepId).front["workflow step"], "build");

  // Mid-run edit to live catalog changes coding's Step 1 id from build to implement.
  const origDetail = f.service.workflows.detail("coding").workflow;
  f.service.workflows.save("coding", {
    files:origDetail.files.map(file => file.path === "workflow.md"
      ? { ...file, text:file.text.replace("- id: build", "- id: implement").replace("- checks: build", "- checks: implement").replace("- continues: build", "- continues: implement") }
      : file),
  });
  assert.equal(f.service.workflows.get("coding")?.workflow?.steps?.[0]?.id, "implement");

  // Same-ID confirmation with skip="review" must NOT overwrite wf-run-1.md or shift active Step 1.
  WorkflowRun.observeMarker(f.service, f.project, slug, held, '<!-- penecho: workflow="coding" skip="review" -->');
  assert.equal(WorkflowRun.readFrozenWorkflow(f.service, f.project, slug, 1)?.steps?.[0]?.id, "build", "wf-run-1.md retained original Step 1 id build");
  assert.equal(f.detail(slug, held.stepId).front["workflow step"], "build", "Step 1 detail retained original step id build");

  const midState = WorkflowRun.stateOf(f.doc(slug), { service:f.service, project:f.project, slug });
  assert.equal(midState.steps[0].id, "build");
  assert.equal(midState.steps[0].workId, held.stepId);

  const finalDoc = await f.rest(slug);
  const works = finalDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(works.length, 2);
  assert.equal(f.detail(slug, works[0].id).front["workflow step"], "build");
  assert.equal(f.detail(slug, works[1].id).front["workflow step"], "review");
});

test("manual-only (auto: no) workflows are blocked from takeChoice and due() auto-selection unless manually picked, and reading one chooses nothing", async t => {
  const f = makeFixture(t);
  f.plans.push({ delay:400, result:'<!-- penecho: workflow="goal-loop" -->\nTried to auto-select goal-loop.' });
  const { slug } = await f.service.request(f.project, { text:"Fix a simple typo in README", topic:"new", preset:"p-claude" });
  const held = await until(() => f.service.heldWorks(f.project, slug)[0], "Step 1 held Work");

  // 1. Reading goal-loop.md chooses nothing.
  const obs = WorkflowRun.observeCall(f.service, f.project, slug, held, {
    kind:"tool", i:1, verb:"Read", target:".penecho/workflows/goal-loop.md",
  });
  assert.equal(obs, false, "reading a workflow file chooses nothing");
  assert.equal(held.workflowMarker, undefined, "workflowMarker remains unset after the read");

  // 2. takeChoice / observeMarker refuses goal-loop marker when not manually picked.
  const taken = WorkflowRun.takeChoice(f.service, f.project, slug, held, {
    id:"goal-loop", skip:[], raw:'<!-- penecho: workflow="goal-loop" -->',
  });
  assert.equal(taken, null, "takeChoice refuses auto-selecting goal-loop");
  assert.equal(held.workflowMarker, undefined);

  // 3. After Work ends with raw marker in detail front, due() refuses to start goal-loop.
  const finished = await f.rest(slug);
  assert.equal(finished.front.workflow, undefined, "due() did not start manual-only goal-loop");
  assert.equal(finished.front["workflow state"], undefined);
  const work1 = finished.steps.find(F.AGENT_LIKE);
  assert.equal(f.detail(slug, work1.id).front["workflow checked"], "yes");
  assert.equal(f.calls.length, 1, "only 1 Work ran; goal-loop did not launch");

  // 4. Direct due() test with workflow manual: yes allows goal-loop even without Ask workflowPick.
  f.plans.push(
    { result:"Work round 1 done." },
    { result:"- [PASS] Checked\nChecks: pass=1 fail=0 unverified=0" },
  );
  const manualSlug = "manual-flag-goal-loop";
  f.service.writeDoc(f.project, manualSlug, F.initialLine({
    id:"PE-ML1", status:"working", who:"@claude", area:"Work", labels:["Work"], priority:2,
    created:F.nowLabel(), title:"Manual Flag Test",
    steps:[
      F.askStep({ words:"Do goal", when:F.nowLabel() }),
      { ...F.workStep({ kind:"work", who:"claude" }), id:"work-1", done:true },
    ],
  }));
  const detText = F.setSection(
    F.initialDetail({ slug:manualSlug, title:"Manual Flag Test", label:"Work 1", who:"claude", started:F.nowLabel(), asks:[] }),
    "Result",
    "## Criteria\n- C1: Verified."
  );
  f.service.store.writeText(f.project, F.detailPath(manualSlug, "work-1"), F.setFront(detText, {
    "workflow manual":"yes",
    "workflow marker":'<!-- penecho: workflow="goal-loop" -->',
  }));
  const acted = await WorkflowRun.due(f.service, f.project, manualSlug, f.doc(manualSlug));
  assert.equal(acted, true, "due() allows goal-loop when workflow manual: yes is set");
  assert.match(f.doc(manualSlug).front.workflow, /^goal-loop@/);
  await f.rest(manualSlug);
});

test("allStatesOf and stateOf preserve executed steps when Step 1 and Step 2+ disagree on workflow id, while still ignoring unattested stale wf-run-<n>.md", t => {
  const f = makeFixture(t);
  const slug = "wf-mixed-and-stale-freeze";
  const now = F.nowLabel();
  const s1 = { ...F.workStep({ kind:"work", who:"antigravity" }), id:"work-1", done:true };
  const s2 = { ...F.workStep({ kind:"work", who:"codex" }), id:"work-2", done:true };
  const s3 = { ...F.workStep({ kind:"work", who:"antigravity" }), id:"work-3", done:true };
  const md = F.setFront(F.initialLine({
    id:"PE-WFMIX", status:"done", who:"@antigravity", area:"Code", labels:["Code"], priority:2,
    created:now, title:"Mixed Freeze History",
    steps:[
      F.askStep({ words:"First fix", when:now }),
      s1,
      F.askStep({ words:'Workflow "Small bug fix": Review.', when:now, workflow:{ run:1, step:"review" } }),
      s2,
      F.askStep({ words:"Second tweak", when:now }),
      s3,
    ],
  }), {
    workflow:"small-bug-fix@1.0.0",
    "workflow run":"2",
    "workflow state":"done",
  });
  f.service.writeDoc(f.project, slug, md);

  // Run 1 (historical): Step 1 recorded stale quick-bug-fix, but wf-run-1.md and Step 2 actually ran small-bug-fix.
  WorkflowRun.freezeWorkflowDefinition(f.service, f.project, slug, 1, f.service.workflows.get("small-bug-fix"), { overwrite:true });
  f.service.store.writeText(f.project, F.detailPath(slug, "work-1"), F.setFront(
    F.initialDetail({ slug, title:"Mixed Freeze History", label:"Work 1", who:"antigravity", started:now, asks:[] }),
    { "workflow id":"quick-bug-fix", "workflow step":"fix", "workflow run":"1", "saved agent":"Antigravity · gemini-4-neon · high effort" }
  ));
  f.service.store.writeText(f.project, F.detailPath(slug, "work-2"), F.setFront(
    F.initialDetail({ slug, title:"Mixed Freeze History", label:"Work 2", who:"codex", started:now, asks:[] }),
    { "workflow id":"small-bug-fix", "workflow step":"review", "workflow step checking":"yes", "workflow run":"1", review:"P0=0 P1=0 P2=0 P3=0", "workflow final":"done", "saved agent":"Codex · medium effort" }
  ));

  // Run 2 (current): stale unattested wf-run-2.md says quick-design (step: design), while header + work-3 ran small-bug-fix (step: fix).
  WorkflowRun.freezeWorkflowDefinition(f.service, f.project, slug, 2, f.service.workflows.get("quick-design"), { overwrite:true });
  f.service.store.writeText(f.project, F.detailPath(slug, "work-3"), F.setFront(
    F.initialDetail({ slug, title:"Mixed Freeze History", label:"Work 3", who:"antigravity", started:now, asks:[] }),
    { "workflow id":"small-bug-fix", "workflow step":"fix", "workflow run":"2", "workflow final":"done", "saved agent":"Antigravity · gemini-4-neon · xhigh effort" }
  ));

  const states = WorkflowRun.allStatesOf(f.doc(slug), { service:f.service, project:f.project, slug });
  assert.equal(states.length, 2);

  // Run 1 resolves to small-bug-fix and keeps BOTH work-1 (fix) and work-2 (review).
  assert.equal(states[0].run, 1);
  assert.equal(states[0].id, "small-bug-fix");
  assert.equal(states[0].steps.find(st => st.id === "fix")?.workId, "work-1");
  assert.equal(states[0].steps.find(st => st.id === "review")?.workId, "work-2");

  // Run 2 ignores unattested stale quick-design wf-run-2.md and keeps work-3 (fix) under small-bug-fix.
  assert.equal(states[1].run, 2);
  assert.equal(states[1].id, "small-bug-fix");
  assert.equal(states[1].steps.find(st => st.id === "fix")?.workId, "work-3");
  assert.equal(states[1].steps.find(st => st.id === "fix")?.state, "done");

  // Also verify current-run attested frozen adoption (e.g. header says quick-bug-fix, but wf-run-1.md + work-2 ran small-bug-fix).
  const slug2 = "wf-current-attested-freeze";
  const md2 = F.setFront(F.initialLine({
    id:"PE-WFCUR", status:"done", who:"@antigravity", area:"Code", labels:["Code"], priority:2,
    created:now, title:"Current Attested Freeze",
    steps:[
      F.askStep({ words:"Fix bug", when:now }),
      s1,
      F.askStep({ words:'Workflow "Small bug fix": Review.', when:now, workflow:{ run:1, step:"review" } }),
      s2,
    ],
  }), {
    workflow:"quick-bug-fix@1.0.0",
    "workflow run":"1",
    "workflow state":"done",
  });
  f.service.writeDoc(f.project, slug2, md2);
  WorkflowRun.freezeWorkflowDefinition(f.service, f.project, slug2, 1, f.service.workflows.get("small-bug-fix"), { overwrite:true });
  f.service.store.writeText(f.project, F.detailPath(slug2, "work-1"), F.setFront(
    F.initialDetail({ slug:slug2, title:"Current Attested Freeze", label:"Work 1", who:"antigravity", started:now, asks:[] }),
    { "workflow id":"quick-bug-fix", "workflow step":"fix", "workflow run":"1" }
  ));
  f.service.store.writeText(f.project, F.detailPath(slug2, "work-2"), F.setFront(
    F.initialDetail({ slug:slug2, title:"Current Attested Freeze", label:"Work 2", who:"codex", started:now, asks:[] }),
    { "workflow id":"small-bug-fix", "workflow step":"review", "workflow step checking":"yes", "workflow run":"1", review:"P0=0 P1=0 P2=0 P3=0", "workflow final":"done" }
  ));
  const curState = WorkflowRun.stateOf(f.doc(slug2), { service:f.service, project:f.project, slug:slug2 });
  assert.equal(curState.id, "small-bug-fix");
  assert.equal(curState.steps.find(st => st.id === "fix")?.workId, "work-1");
  assert.equal(curState.steps.find(st => st.id === "review")?.workId, "work-2");
});

test("create-workflow runs Step 1 grill (clarify) -> waits on open question -> advances to Step 2 (save) with skills and criteria", async t => {
  const f = makeFixture(t);
  f.plans.push(
    { result:'A couple of quick questions:\n\n<!-- penecho: ask="Should it run a review check? | Yes, with cold-reader | No review" -->' },
    { result:"Settled plan:\n- Action: create\n- id: weekly-digest\n- Steps: draft (writing) -> check (review)" },
    { result:"Created weekly-digest via $PENECHO_WORKFLOW_URL and verified valid: true, enabled: true.\n\nChecked:\n- get weekly-digest returned valid=true, enabled=true\nNot checked: none" },
  );

  const { slug } = await f.service.request(f.project, {
    text:"Create a weekly digest workflow",
    topic:"new",
    preset:"p-claude",
    workflow:"create-workflow",
  });

  // Step 1 asks a grill question and pauses before Step 2.
  const waitingDoc = await f.rest(slug);
  assert.match(waitingDoc.front.workflow, /^create-workflow@/);
  assert.equal(waitingDoc.front["workflow state"], "running");
  assert.equal(f.calls.length, 1, "stopped at Step 1 while grill question is open");
  const p1 = f.calls[0].prompt();
  assert.match(p1, /## Step 1 · Clarify workflow plan/);
  assert.match(p1, /<skill name="Workflow authoring">/);
  assert.match(p1, /\$PENECHO_WORKFLOW_URL/);

  // User answers the grill question; Step 1 settles with zero open questions and Step 2 runs automatically.
  await f.service.addFeedback(f.project, slug, { text:"Yes, with cold-reader.", taskMode:"continue" });
  const finalDoc = await f.rest(slug);
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(f.calls.length, 3, "Step 1 round 1 -> Step 1 settled -> Step 2 save");
  const pSave = f.calls[2].prompt();
  assert.match(pSave, /Save and verify workflow/);
  assert.match(pSave, /<criteria>[\s\S]*weekly-digest[\s\S]*<\/criteria>/);
  assert.match(pSave, /<skill name="Workflow authoring">/);
  assert.match(pSave, /<skill name="Prove it before done">/);
});

test("Autopilot does not fast-path away a workflow update ask: the chosen agent checks the catalog, nothing reads it first", async t => {
  const Autopilot = require("../../modules/workflows/autopilot.js");
  const f = makeFixture(t);
  let readerPromptSeen = "";
  f.service.orchestrator = {
    guessKind:() => "plan",
    guessScope:() => "standard",
    autoPreset:() => ({ id:"p-claude", why:"best for plan" }),
    recordChoice:() => {},
  };
  f.service.answerWith = async (_presetId, prompt) => {
    readerPromptSeen = prompt;
    return '{"workflow":"create-workflow","category":"plan","difficulty":"common"}';
  };

  const slug = "auto-create-wf";
  const now = F.nowLabel();
  const work = { ...F.workStep({ kind:"work", who:"claude" }), id:"work-1" };
  f.service.writeDoc(f.project, slug, F.initialLine({
    id:"PE-ACW", status:"working", who:"@claude", area:"Work", labels:["Work"], priority:2,
    created:now, title:"Update workflows",
    steps:[
      F.askStep({ words:"Can we update our workflows to add a review step?", when:now, autoPick:true }),
      work,
    ],
  }));

  const doc = f.doc(slug);
  const res = await Autopilot.choose(f.service, { project:f.project, slug, doc, step:work });
  assert.equal(readerPromptSeen, "", "no model reads the request first");
  assert.equal(res?.chosen?.agentChecks, true, "not fast-pathed: the agent gets the workflow catalog");
  assert.equal(res?.chosen?.workflow, "", "PenEcho leaves the workflow choice to the agent");
  assert.ok(Autopilot.workflowChoices(f.service).some(r => r.id === "create-workflow"), "create-workflow is in the catalog it gets");
});

test("stopWorkflow preserves stopped run in stateOf/allStatesOf, writes workflow final, and allows retryStoppedStep", async t => {
  const f = makeFixture(t);
  f.plans.push(
    { delay:400, result:"Implemented the feature." },
    { result:"Review: P0=0 P1=0 P2=0 P3=0\nVerified clean." },
  );
  const { slug } = await f.service.request(f.project, { text:"Build feature then stop after step 1", topic:"new", preset:"p-claude", workflow:"coding" });
  await until(() => f.service.heldWorks(f.project, slug)[0], "Step 1 held Work");

  // Stop after current Work finishes -> finalizeRun(stopped).
  WorkflowRun.stopWorkflow(f.service, f.project, slug);
  const stoppedDoc = await f.rest(slug);
  assert.equal(stoppedDoc.front["workflow state"], "stopped");

  const stoppedState = WorkflowRun.stateOf(stoppedDoc, { service:f.service, project:f.project, slug });
  assert.ok(stoppedState, "stopped workflow remains visible in stateOf");
  assert.equal(stoppedState.state, "stopped");
  assert.equal(stoppedState.steps[0].state, "done");
  assert.equal(WorkflowRun.allStatesOf(stoppedDoc, { service:f.service, project:f.project, slug }).length, 1);

  const w1 = stoppedDoc.steps.filter(F.AGENT_LIKE)[0];
  assert.equal(f.detail(slug, w1.id).front["workflow final"], "stopped");

  // Retrying the stopped workflow must succeed and advance directly to Step 2 (Review).
  const retried = await WorkflowRun.retryStoppedStep(f.service, f.project, slug);
  assert.equal(retried.ok, true, "retryStoppedStep succeeds on stopped workflow");
  const finalDoc = await f.rest(slug);
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(f.calls.length, 2, "Step 1 + Review only (Step 1 was not re-run)");
});

test("changeWorkflow during Step 1 keeps the running Work as Step 1 of the new workflow (no restart)", async t => {
  const f = makeFixture(t);
  f.plans.push(
    { delay:400, result:"Fixed the bug cleanly." },
    { result:"Review: P0=0 P1=0 P2=0 P3=0\nAll checks pass." },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix crash on save", topic:"new", preset:"p-claude", workflow:"coding" });
  const held = await until(() => f.service.heldWorks(f.project, slug)[0], "Step 1 held Work");

  const changed = await WorkflowRun.changeWorkflow(f.service, f.project, slug, { workflow:"small-bug-fix" });
  assert.equal(changed.ok, true);
  assert.equal(changed.workflow, "small-bug-fix");
  assert.equal(changed.continued, true);
  assert.equal(changed.workId, held.stepId, "the running Work stays Step 1");
  assert.equal(f.service.heldWorks(f.project, slug)[0], held, "the running Work was not stopped");

  const midDoc = f.doc(slug);
  const midState = WorkflowRun.stateOf(midDoc, { service:f.service, project:f.project, slug });
  assert.equal(midState.id, "small-bug-fix", "changed workflow is visible in stateOf");
  assert.equal(midState.steps[0].workId, held.stepId, "the running Work is tracked as Step 1 of the new workflow");
  assert.equal(midState.steps[0].state, "running");

  const finalDoc = await f.rest(slug);
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(f.calls.length, 2, "Step 1 (never restarted) + the new workflow's Review");
  const works = finalDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(works.length, 2);
  assert.ok(!works.some(w => w.off === "discarded"), "nothing was discarded");
  assert.equal(f.detail(slug, works[0].id).front["workflow step"], "fix");
  assert.equal(f.detail(slug, works[1].id).front["workflow step"], "review");
});

test("clearing workflow to none via changeWorkflow lets the running Work finish alone and leaks no workflow gen into a later run", async t => {
  const f = makeFixture(t);
  f.plans.push(
    { delay:400, result:'<!-- penecho: workflow="coding" -->\nAnswered without a workflow.' },
    { result:'<!-- penecho: workflow="coding" -->\nBuilt the follow-up feature.' },
    { result:"Review: P0=0 P1=0 P2=0 P3=0\nVerified clean." },
  );
  const { slug } = await f.service.request(f.project, { text:"First ask", topic:"new", preset:"p-claude", workflow:"coding" });
  const held = await until(() => f.service.heldWorks(f.project, slug)[0], "Step 1 held Work");

  const changed = await WorkflowRun.changeWorkflow(f.service, f.project, slug, { workflow:"none" });
  assert.equal(changed.continued, true);
  assert.equal(f.service.heldWorks(f.project, slug)[0], held, "the running Work was not stopped");
  const restDoc = await f.rest(slug);
  assert.equal(f.calls.length, 1, "the Work finished alone: no restart and no later steps");
  assert.equal(restDoc.front.workflow, undefined);
  assert.equal(restDoc.front["workflow cleared"], "user");
  assert.equal(restDoc.steps.filter(F.AGENT_LIKE).length, 1);

  // Follow-up Ask on the same Line starts a new workflow via agent marker.
  await f.service.request(f.project, { text:"Now build the follow-up feature", topic:slug, preset:"p-claude" });
  const finalDoc = await f.rest(slug);
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(Number(finalDoc.front["workflow run"]), 2, "the dropped run's number is not reused");
  assert.equal(f.calls.length, 3, "first Work + new Step 1 + Review (no duplicate Step 1)");
});

// ---------- Part 2: only the marker chooses; reads choose nothing; back-out ----------

const wfPath = (f, id) => path.join(f.project.docsPath, ".penecho", "workflows", `${id}.md`);
const heldOf = (f, slug) => until(() => f.service.heldWorks(f.project, slug)[0], "Step 1 held Work");

test("Part 2 takeMeta: a named workflow backs out with a later none marker in what the agent said", async t => {
  const f = makeFixture(t);
  f.plans.push({ delay:600, result:'Done.\n<!-- penecho: workflow="none" -->' });
  const { slug } = await f.service.request(f.project, { text:"Fix the crash on save", topic:"new", preset:"p-claude" });
  const held = await heldOf(f, slug);
  WorkflowRun.observeStreamText(f.service, f.project, slug, held, '<!-- penecho: workflow="small-bug-fix" -->\n');
  assert.equal(f.doc(slug).front.workflow, "small-bug-fix@1.0.0");
  held.said = 'Done.\n<!-- penecho: workflow="none" -->';
  f.service.takeMeta(f.project, slug, held);
  assert.equal(f.doc(slug).front.workflow || "", "", "takeMeta's none clears the named workflow");
  assert.equal(f.service.store.exists(f.project, WorkflowRun.frozenDefPath(slug, 1)), false);
  const finalDoc = await f.rest(slug);
  assert.equal(finalDoc.front.workflow || "", "");
  assert.equal(f.calls.length, 1);
});

test("Part 2 soft pick: a workflow PenEcho picked backs out through takeMeta, its run cleared and pick set to none", async t => {
  const f = makeFixture(t);
  f.service.orchestrator = {
    guessKind:() => "build",
    guessScope:() => "standard",
    autoPreset:() => ({ id:"p-claude", why:"best for build" }),
    recordChoice:() => {},
    env:() => null,
    brief:() => "",
  };
  f.plans.push({ delay:800, result:'Nothing to fix after all.\n<!-- penecho: workflow="none" -->' });
  const slug = "soft-pick-none";
  const now = F.nowLabel();
  const work = { ...F.workStep({ kind:"work", who:"claude" }), id:"work-1" };
  f.service.writeDoc(f.project, slug, F.initialLine({
    id:"PE-SOFT", status:"working", who:"@claude", area:"Work", labels:["Work"], priority:2, created:now, title:"Save crash",
    steps:[F.askStep({ words:"The app crashes when I save a file with a long name; please fix it so saving works again.", when:now, autoPick:true }), work],
  }));
  // PenEcho's own pick (as Make slides or a retried Step 1 gets): soft, so Step 1 may still back out.
  WorkflowRun.startChosen(f.service, f.project, slug, work, f.service.workflows.get("small-bug-fix"), f.service.presets.get("p-claude"));
  await f.service.advance(f.project, slug);
  const held = await until(() => f.service.heldWorks(f.project, slug).find(r => r.workflowMarker), "Step 1 Work on PenEcho's pick");
  assert.equal(f.doc(slug).front.workflow, "small-bug-fix@1.0.0");
  assert.equal(held.workflowMarker.soft, true, "PenEcho's pick is soft");
  assert.equal(held.workflowRun, Number(f.doc(slug).front["workflow run"]), "the run is the one startChosen wrote");
  assert.match(await until(() => { try { return f.calls[0]?.prompt(); } catch { return ""; } }, "Work 1 prompt"), /workflow="none"/, "Step 1 is told how to back out");

  held.said = 'Nothing to fix after all.\n<!-- penecho: workflow="none" -->';
  f.service.takeMeta(f.project, slug, held);
  assert.equal(f.doc(slug).front.workflow || "", "");
  assert.equal(f.doc(slug).front["workflow state"] || "", "");
  assert.equal(f.detail(slug, held.stepId).front["workflow pick"], "none");
  const finalDoc = await f.rest(slug);
  assert.equal(finalDoc.front.workflow || "", "");
  assert.equal(f.calls.length, 1, "no Step 2");
});

test("Part 2 soft pick: another workflow's marker does not replace a PenEcho pick", async t => {
  const f = makeFixture(t);
  const run = { workflowMarker:{ id:"small-bug-fix", skip:[], raw:'<!-- penecho: workflow="small-bug-fix" -->', soft:true } };
  assert.equal(WorkflowRun.markerOpen(run), true);
  assert.equal(WorkflowRun.markerOpen({}), true);
  assert.equal(WorkflowRun.markerOpen({ workflowMarker:{ id:"coding" } }), false);
  assert.equal(WorkflowRun.takeChoice(f.service, f.project, "nope", run, { id:"coding", skip:[], raw:"" }), null);
  assert.equal(run.workflowMarker.id, "small-bug-fix");
});

for (const heavy of ["feature-dev", "large-feature"]) {
  test(`Part 2 incident 1: reading ${heavy}.md chooses nothing`, async t => {
    const f = makeFixture(t);
    f.plans.push({ delay:600, result:"| Model | Effort |\n|---|---|\n| fixture | high |" });
    const { slug } = await f.service.request(f.project, { text:"ask five different models to reply their model ID and thinking effort", topic:"new", preset:"p-claude" });
    const held = await heldOf(f, slug);
    WorkflowRun.observeCall(f.service, f.project, slug, held, { kind:"tool", i:1, verb:"Ran", target:"ls" });
    assert.equal(WorkflowRun.observeCall(f.service, f.project, slug, held, { kind:"tool", i:2, verb:"Read", target:wfPath(f, heavy) }), false);
    assert.equal(f.doc(slug).front.workflow || "", "");
    WorkflowRun.observeCall(f.service, f.project, slug, held, { kind:"tool", i:3, verb:"Ran", target:"pwd" });
    const finalDoc = await f.rest(slug);
    assert.equal(finalDoc.front.workflow || "", "");
    assert.equal(f.service.store.exists(f.project, WorkflowRun.frozenDefPath(slug, 1)), false, "no wf-run-1.md");
    assert.equal(f.calls.length, 1);
  });
}

test("Part 2: a heavy workflow still starts by its marker after its file was read", async t => {
  const f = makeFixture(t);
  f.plans.push({ delay:3000, result:"Framing." });
  const { slug } = await f.service.request(f.project, { text:"Build a new plugin marketplace feature end to end", topic:"new", preset:"p-claude" });
  const held = await heldOf(f, slug);
  assert.equal(WorkflowRun.observeCall(f.service, f.project, slug, held, { kind:"tool", i:1, verb:"Read", target:wfPath(f, "feature-dev") }), false);
  WorkflowRun.observeStreamText(f.service, f.project, slug, held, '<!-- penecho: workflow="feature-dev" -->\nFraming.');
  assert.match(f.doc(slug).front.workflow, /^feature-dev@/);
  await f.service.stopWork(f.project, slug);
});

test("reading a workflow file without a marker chooses nothing, however it is read", async t => {
  const f = makeFixture(t);
  for (const [text, row] of [
    ["Fix the crash on save", { verb:"Read", target:wfPath(f, "small-bug-fix") }],
    ["Fix the crash on save", { verb:"Ran", target:`cat ${wfPath(f, "small-bug-fix")}` }],
    ["Fix the crash on save", { verb:"Ran", target:`sed -n '1,200p' ${wfPath(f, "small-bug-fix")}` }],
    ["why did it pick quick bug fix?", { verb:"Read", target:wfPath(f, "quick-bug-fix") }],
  ]) {
    f.plans.push({ delay:400, result:"Answered." });
    const { slug } = await f.service.request(f.project, { text, topic:"new", preset:"p-claude" });
    const held = await heldOf(f, slug);
    assert.equal(WorkflowRun.observeCall(f.service, f.project, slug, held, { kind:"tool", i:1, ...row }), false, `${text} / ${row.target}`);
    assert.equal(held.workflowMarker, undefined);
    assert.equal(f.doc(slug).front.workflow || "", "");
    const done = await f.rest(slug);
    assert.equal(done.front.workflow || "", "", "a Work that ends without a marker has no workflow");
    assert.match(f.detail(slug, done.steps.filter(F.AGENT_LIKE)[0].id).front["workflow marker"] || "", /workflow="none"/, "and is recorded as none");
  }
  assert.equal(f.calls.length, 4, "no Step 2 for any of them");
});

test("after a few tool calls without a marker the Line stops showing Choosing; a later marker still chooses", async t => {
  const f = makeFixture(t);
  f.plans.push({ delay:3000, result:"Working." });
  const { slug } = await f.service.request(f.project, { text:"Fix the crash on save", topic:"new", preset:"p-claude" });
  const held = await heldOf(f, slug);
  assert.equal(held.workflowChoosing, true);
  for (const i of [1, 2]) assert.equal(WorkflowRun.observeCall(f.service, f.project, slug, held, { kind:"tool", i, verb:"Read", target:`/src/file-${i}.js` }), false);
  assert.equal(WorkflowRun.observeCall(f.service, f.project, slug, held, { kind:"tool", i:2, verb:"Read", target:"/src/file-2.js" }), false, "the same call seen again counts once");
  assert.equal(held.workflowChoosing, true);
  assert.equal(WorkflowRun.observeCall(f.service, f.project, slug, held, { kind:"tool", i:3, verb:"Ran", target:"ls" }), true);
  assert.equal(held.workflowChoosing, false, "no longer shown choosing");
  assert.equal(held.workflowMarker, undefined, "nothing chosen");
  assert.equal(f.doc(slug).front.workflow || "", "");
  WorkflowRun.observeStreamText(f.service, f.project, slug, held, '<!-- penecho: workflow="small-bug-fix" -->\n');
  assert.equal(f.doc(slug).front.workflow, "small-bug-fix@1.0.0");
  assert.equal(held.workflowMarker.soft, true, "it may still back out with none");
  await f.service.stopWork(f.project, slug);
});

test("PE-2341: reading study.md after naming ui-design keeps ui-design", async t => {
  const f = makeFixture(t);
  f.plans.push({ delay:3000, result:"Designed the page." });
  const { slug } = await f.service.request(f.project, { text:"For study type of Task, design the task detail page first, do not code.", topic:"new", preset:"p-claude" });
  const held = await heldOf(f, slug);
  WorkflowRun.observeStreamText(f.service, f.project, slug, held, '<!-- penecho: workflow="ui-design" -->\nReading the workflows.');
  assert.match(f.doc(slug).front.workflow, /^ui-design@/);
  const read = (i, id) => WorkflowRun.observeCall(f.service, f.project, slug, held, { kind:"tool", i, verb:"Read", target:wfPath(f, id) });
  assert.equal(read(1, "ui-design"), false);
  assert.equal(read(2, "quick-design"), false);
  assert.equal(read(3, "study"), false);
  assert.match(f.doc(slug).front.workflow, /^ui-design@/);
  assert.equal(held.workflowMarker.id, "ui-design");
  // Quoting another workflow's marker later (as its file says to) does not replace the choice either.
  assert.equal(WorkflowRun.observeMarker(f.service, f.project, slug, held, '<!-- penecho: workflow="study" -->'), null);
  assert.match(f.doc(slug).front.workflow, /^ui-design@/);
  await f.service.stopWork(f.project, slug);
});

test("Part 2: a named workflow backs out through streamed text", async t => {
  const f = makeFixture(t);
  f.plans.push({ delay:600, result:"Answered." });
  const { slug } = await f.service.request(f.project, { text:"Fix the crash on save", topic:"new", preset:"p-claude" });
  const held = await heldOf(f, slug);
  WorkflowRun.observeStreamText(f.service, f.project, slug, held, '<!-- penecho: workflow="small-bug-fix" -->\n');
  assert.equal(f.doc(slug).front.workflow, "small-bug-fix@1.0.0");
  WorkflowRun.observeStreamText(f.service, f.project, slug, held, '<!-- penecho: workflow="small-bug-fix" -->\nAnswered.\n<!-- penecho: workflow="none" -->', { replace:true });
  assert.equal(f.doc(slug).front.workflow || "", "");
  const finalDoc = await f.rest(slug);
  assert.equal(finalDoc.front.workflow || "", "");
  assert.equal(f.calls.length, 1);
});

test("a marker for a workflow whose Step 1 is another model's hands Step 1 over; reading its file does not", async t => {
  const f = makeFixture(t);
  f.service.workflows.patch("small-bug-fix", { steps:{ fix:{ agent:"p-codex" } } });
  f.plans.push({ delay:3000, result:"Waiting for handover." }, { result:"Fixed the crash." }, { result:"Review: P0=0 P1=0 P2=0 P3=0\nVerified clean." });
  const { slug } = await f.service.request(f.project, { text:"Fix the crash on save", topic:"new", preset:"p-claude" });
  const held = await heldOf(f, slug);
  const prompt1 = await until(() => { try { return f.calls[0]?.prompt(); } catch { return ""; } }, "Work 1 prompt");
  assert.match(prompt1, /; marker only, then stop: small-bug-fix/);
  assert.equal(WorkflowRun.observeCall(f.service, f.project, slug, held, { kind:"tool", i:1, verb:"Read", target:wfPath(f, "small-bug-fix") }), false);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(f.calls.length, 1, "reading the file hands nothing over");
  assert.equal(f.doc(slug).front.workflow || "", "");
  WorkflowRun.observeStreamText(f.service, f.project, slug, held, '<!-- penecho: workflow="small-bug-fix" -->');
  await until(() => f.calls.length >= 2, "Step 1 handed over");
  assert.equal(f.calls[1].agent, "codex");
  const finalDoc = await f.rest(slug);
  const works = finalDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(works[0].off, "discarded", "the choosing Work gives way");
  assert.equal(finalDoc.front.workflow, "small-bug-fix@1.0.0");
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(f.detail(slug, works[1].id).front["workflow step"], "fix");
});

test("Part 2: a workflow the person picked stays locked when its agent writes none", async t => {
  const f = makeFixture(t);
  f.plans.push(
    { delay:200, result:'Fixed the typo.\n<!-- penecho: workflow="none" -->' },
    { result:"Review: P0=0 P1=0 P2=0 P3=0\nVerified clean." },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix typo", topic:"new", preset:"p-claude", workflow:"small-bug-fix" });
  const finalDoc = await f.rest(slug);
  assert.equal(finalDoc.front.workflow, "small-bug-fix@1.0.0");
  assert.equal(f.calls.length, 2, "Step 2 (Review) ran");
  const works = finalDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(f.detail(slug, works[1].id).front["workflow step"], "review");
});

test("Part 2 Finding 3: PenEcho-picked soft Step 1 confirming its own marker early can still back out with trailing none", async t => {
  const f = makeFixture(t);
  f.service.orchestrator = {
    guessKind:() => "build",
    guessScope:() => "standard",
    autoPreset:() => ({ id:"p-claude", why:"best for build" }),
    recordChoice:() => {},
    env:() => null,
    brief:() => "",
  };
  f.plans.push({
    delay:500,
    result:'<!-- penecho: workflow="small-bug-fix" -->\nChecked the file — nothing to fix after all.\n<!-- penecho: workflow="none" -->',
  });
  const slug = "soft-confirm-then-none";
  const now = F.nowLabel();
  const work = { ...F.workStep({ kind:"work", who:"claude" }), id:"work-1" };
  f.service.writeDoc(f.project, slug, F.initialLine({
    id:"PE-SCNONE", status:"working", who:"@claude", area:"Work", labels:["Work"], priority:2, created:now, title:"Confirm then back out",
    steps:[F.askStep({ words:"The app crashes when I save a file with a long name; please fix it.", when:now, autoPick:true }), work],
  }));
  // PenEcho's own pick (as Make slides or a retried Step 1 gets): soft, so Step 1 may still back out.
  WorkflowRun.startChosen(f.service, f.project, slug, work, f.service.workflows.get("small-bug-fix"), f.service.presets.get("p-claude"));
  await f.service.advance(f.project, slug);
  const held = await until(() => f.service.heldWorks(f.project, slug).find(r => r.workflowMarker), "Step 1 Work on PenEcho's pick");
  assert.equal(held.workflowMarker.soft, true, "starts soft");

  // Early confirmation of its own marker during streaming must preserve soft: true.
  WorkflowRun.observeStreamText(f.service, f.project, slug, held, '<!-- penecho: workflow="small-bug-fix" -->\nChecking...');
  assert.equal(held.workflowMarker.id, "small-bug-fix");
  assert.equal(held.workflowMarker.soft, true, "confirming own marker keeps soft: true");

  const finalDoc = await f.rest(slug);
  assert.equal(finalDoc.front.workflow || "", "", "trailing workflow=none cancelled the workflow");
  assert.equal(finalDoc.front["workflow state"] || "", "");
  assert.equal(f.detail(slug, held.stepId).front["workflow pick"], "none");
  assert.equal(f.calls.length, 1, "only 1 Work ran — no Review Step 2");
});

test("Part 2 Finding 4: handed-over feature-dev Step 1 requires explicit marker and can back out with workflow=none", async t => {
  const f = makeFixture(t);
  const fdStep1 = f.service.workflows.get("feature-dev").workflow.steps[0].id;
  f.service.workflows.patch("feature-dev", { steps:{ [fdStep1]:{ agent:"p-codex" } } });

  f.plans.push(
    { delay:1500, result:"Waiting for handover." },
    { delay:100, result:'Actually a quick single-model answer is enough.\n<!-- penecho: workflow="none" -->' },
  );

  const { slug } = await f.service.request(f.project, {
    text:"Should we adopt a monorepo or stay with polyrepo?",
    topic:"new",
    preset:"p-claude",
  });
  const held1 = await heldOf(f, slug);
  const prompt1 = await until(() => { try { return f.calls[0]?.prompt(); } catch { return ""; } }, "Work 1 prompt");

  // Work 1 prompt lists feature-dev under the marker-only handover clause.
  assert.match(prompt1, /marker only, then stop:[^\n]*feature-dev/);

  // Reading feature-dev.md alone must NOT start a handover.
  assert.equal(
    WorkflowRun.observeCall(f.service, f.project, slug, held1, { kind:"tool", i:1, verb:"Read", target:wfPath(f, "feature-dev") }),
    false,
    "reading feature-dev.md does not trigger handover",
  );
  assert.equal(f.doc(slug).front.workflow || "", "");
  assert.equal(f.calls.length, 1);

  // Emitting the explicit marker hands Step 1 over to p-codex.
  WorkflowRun.observeStreamText(f.service, f.project, slug, held1, '<!-- penecho: workflow="feature-dev" -->');
  await until(() => f.calls.length >= 2, "handed-over Step 1 Work 2 to start on p-codex");
  const prompt2 = await until(() => { try { return f.calls[1]?.prompt(); } catch { return ""; } }, "Work 2 prompt");
  assert.equal(f.calls[1].agent, "codex", "Step 1 handed over to p-codex");
  assert.match(prompt2, /workflow="none"/, "handed-over Step 1 prompt includes the back-out line");

  // Work 2 ends with workflow="none" -> workflow is cancelled and no Step 2 runs.
  const finalDoc = await f.rest(slug);
  const works = finalDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(works.length, 2, "Work 1 (discarded) and Work 2 only — no Step 2");
  assert.equal(works[0].off, "discarded", "Work 1 was discarded on handover");
  assert.equal(finalDoc.front.workflow || "", "", "workflow cancelled on Line");
  assert.equal(finalDoc.front["workflow state"] || "", "");
  assert.equal(f.detail(slug, works[1].id).front["workflow pick"], "none");
  assert.equal(f.calls.length, 2, "no Step 2 ran");
});

// ---- One model rule (rulemodel) for workflow steps: role list in the person's order, then the Agent index ----
function modelRuleStub(f, { counts = {}, index = null } = {}) {
  const calls = [];
  f.service.orchestrator = {
    runningPresetCounts:() => p => counts[p?.id] || 0,
    indexPick:(project, opts = {}) => {
      calls.push({ project, ...opts });
      const id = typeof index === "function" ? index(opts) : index;
      const preset = id ? f.service.presets.get(id) : null;
      return preset ? { preset, id:preset.id, name:preset.name, why:`Agent index · ${opts.kind || "All steps"}` } : null;
    },
  };
  return calls;
}

test("model rule: Step 1 takes the first model in its role list not running a job; when all are, the least busy, the first on a tie", t => {
  const f = makeFixture(t, THREE);
  f.service.workflows.setRoles({ roles:{ coding:["p-sonnet", "p-codex"] } });
  const rec = f.service.workflows.get("small-bug-fix");
  const running = { agent:"claude", preset:THREE.presets[0] };
  const counts = {};
  modelRuleStub(f, { counts });
  assert.equal(WorkflowRun.step1Preset(f.service, rec, running, { project:f.project })?.id, "p-sonnet");
  counts["p-sonnet"] = 1;
  const moved = WorkflowRun.step1Preset(f.service, rec, running, { project:f.project });
  assert.equal(moved?.id, "p-codex", "one job on the first model is enough to move on");
  assert.equal(moved.selectionOrigin, "role");
  counts["p-codex"] = 1;
  assert.equal(WorkflowRun.step1Preset(f.service, rec, running, { project:f.project })?.id, "p-sonnet", "all busy → the first");
  counts["p-sonnet"] = 2;
  assert.equal(WorkflowRun.step1Preset(f.service, rec, running, { project:f.project })?.id, "p-codex", "then the least busy");
});

test("model rule: Step 1 with an empty role list hands over to the Agent index pick, and the chooser keeps it when that is itself", t => {
  const f = makeFixture(t, THREE);
  f.service.workflows.setRoles({ roles:{} });
  const rec = f.service.workflows.get("small-bug-fix");
  const running = { agent:"claude", preset:THREE.presets[0] };
  let pick = "p-codex";
  const calls = modelRuleStub(f, { index:() => pick });
  const set = WorkflowRun.step1Preset(f.service, rec, running, { project:f.project });
  assert.equal(set?.id, "p-codex");
  assert.equal(set.selectionOrigin, "index");
  assert.equal(calls.at(-1).project, f.project);
  assert.equal(calls.at(-1).kind, "build", "role coding → Agent index kind build");
  pick = "p-claude";
  assert.equal(WorkflowRun.step1Preset(f.service, rec, running, { project:f.project }), null, "same model as the chooser: it does Step 1 itself");
  const before = calls.length;
  pick = "p-codex";
  assert.equal(WorkflowRun.step1Preset(f.service, rec, running), null, "no project, no Agent index");
  assert.equal(calls.length, before);
});

test("model rule: step1Handovers asks the Agent index once per kind; coordinatorSays lists only models the person set", t => {
  const f = makeFixture(t, THREE);
  f.service.workflows.setRoles({ roles:{} });
  f.service.workflows.patch("small-bug-fix", { steps:{ fix:{ agent:"p-sonnet" } } });
  const calls = modelRuleStub(f, { index:"p-codex" });
  const running = { agent:"claude", preset:THREE.presets[0] };
  const handovers = WorkflowRun.step1Handovers(f.service, running, { project:f.project });
  assert.equal(handovers.get("small-bug-fix")?.id, "p-sonnet");
  assert.equal(handovers.get("small-bug-fix").selectionOrigin, "step");
  assert.equal(handovers.get("coding")?.id, "p-codex");
  assert.equal(handovers.get("coding").selectionOrigin, "index");
  const kinds = calls.map(c => c.kind);
  assert.deepEqual(kinds, [...new Set(kinds)], "one Agent index call per kind in one pass");
  assert.ok(kinds.includes("build"));
  const said = WorkflowRun.coordinatorSays(f.service, running, "", { project:f.project });
  assert.match(said, /small-bug-fix → Sonnet/);
  assert.doesNotMatch(said, /coding → Codex/, "an Agent index pick is not something the person set");
});

test("model rule: Step 2+ with an empty role list uses the Agent index pick, not the default saved agent", t => {
  const f = makeFixture(t, THREE);
  f.service.workflows.setRoles({ roles:{} });
  const rec = f.service.workflows.get("small-bug-fix");
  const runState = { id:rec.id, workflowRecord:rec, worksByStep:new Map(), detailByWorkId:new Map() };
  const step = { id:"build-more", type:"normal", role:"coding" };
  const calls = modelRuleStub(f, { index:opts => ["p-codex", "p-sonnet"].find(id => !(opts.exclude || []).includes(id)) });
  const pick = WorkflowRun.agentFor(f.service, f.project, "t-index", step, runState);
  assert.equal(pick.preset?.id, "p-codex", "default p-claude is not used");
  assert.equal(pick.selection, "index");
  assert.equal(calls.at(-1).kind, "build");
  assert.deepEqual(calls.at(-1).exclude, []);
  const retry = WorkflowRun.agentFor(f.service, f.project, "t-index", step, runState, { excludePresets:["p-codex"] });
  assert.deepEqual(calls.at(-1).exclude, ["p-codex"], "models already tried are left out of the Agent index");
  assert.equal(retry.preset?.id, "p-sonnet");
  const custom = WorkflowRun.agentFor(f.service, f.project, "t-index", { id:"x", type:"normal", role:"my-own-role" }, runState);
  assert.equal(calls.at(-1).kind, "", "a custom role reads All steps");
  assert.equal(custom.preset?.id, "p-codex");
});

test("model rule: a role list with no model that can run counts as empty, so the Agent index answers (Step 1 and Step 2+)", t => {
  const index = opts => ["p-codex", "p-claude"].find(id => !(opts.exclude || []).includes(id));
  // Step 1: the only listed model may not be handed work.
  const noHand = makeFixture(t, { ...THREE, presets:THREE.presets.map(p => p.id === "p-sonnet" ? { ...p, allowDelegation:false } : p) });
  noHand.service.workflows.setRoles({ roles:{ coding:["p-sonnet"] } });
  const step1Calls = modelRuleStub(noHand, { index });
  const set = WorkflowRun.step1Preset(noHand.service, noHand.service.workflows.get("small-bug-fix"), { agent:"claude", preset:THREE.presets[0] }, { project:noHand.project });
  assert.equal(set?.id, "p-codex");
  assert.equal(set.selectionOrigin, "index");
  assert.equal(step1Calls.at(-1)?.kind, "build");
  // Step 2+: the only listed model was tried already.
  const f = makeFixture(t, THREE);
  const rec = f.service.workflows.get("small-bug-fix");
  f.service.workflows.setRoles({ roles:{ coding:["p-sonnet"] } });
  const calls = modelRuleStub(f, { index });
  const runState = { id:rec.id, workflowRecord:rec, worksByStep:new Map(), detailByWorkId:new Map() };
  const step = { id:"build-more", type:"normal", role:"coding" };
  const tried = WorkflowRun.agentFor(f.service, f.project, "t-dead-list", step, runState, { excludePresets:["p-sonnet"] });
  assert.equal(tried.preset?.id, "p-codex");
  assert.equal(tried.selection, "index");
  assert.deepEqual(calls.at(-1).exclude, ["p-sonnet"]);
  // Step 2+: the only listed model is out of usage.
  f.service.agentQuotas = { quotaBlockForPreset:p => (p?.id === "p-sonnet" ? { blocked:true, until:Date.now() + 3600000 } : null) };
  const blocked = WorkflowRun.agentFor(f.service, f.project, "t-dead-list", step, runState);
  assert.equal(blocked.preset?.id, "p-codex", "not the default saved agent");
  assert.equal(blocked.selection, "index");
});

test("model rule: Step 2+ uses the role list (data borrows Research) and spreads load inside it only", t => {
  const f = makeFixture(t, THREE);
  const rec = f.service.workflows.get("small-bug-fix");
  const runState = { id:rec.id, workflowRecord:rec, worksByStep:new Map(), detailByWorkId:new Map() };
  const counts = {};
  const calls = modelRuleStub(f, { counts, index:"p-claude" });
  f.service.workflows.setRoles({ roles:{ research:["p-codex"] } });
  const data = WorkflowRun.agentFor(f.service, f.project, "t-data", { id:"analyse-more", type:"normal", role:"data" }, runState);
  assert.equal(data.preset?.id, "p-codex", "data's empty list borrows Research's");
  assert.equal(data.selection, "role");
  assert.equal(calls.length, 0, "a set list never reads the Agent index");
  f.service.workflows.setRoles({ roles:{ coding:["p-sonnet", "p-codex"] } });
  const step = { id:"build-more", type:"normal", role:"coding" };
  counts["p-sonnet"] = 1;
  assert.equal(WorkflowRun.agentFor(f.service, f.project, "t-load", step, runState).preset?.id, "p-codex");
  counts["p-codex"] = 1;
  assert.equal(WorkflowRun.agentFor(f.service, f.project, "t-load", step, runState).preset?.id, "p-sonnet");
  counts["p-claude"] = 0;
  assert.notEqual(WorkflowRun.agentFor(f.service, f.project, "t-load", step, runState).preset?.id, "p-claude", "a free model outside the list does not take the load");
});

test("model rule: a checking step's Agent index pick still differs from the model that did the work", t => {
  const f = makeFixture(t, THREE);
  f.service.workflows.setRoles({ roles:{} });
  f.service.reviewerFor = () => null;
  const rec = f.service.workflows.get("small-bug-fix");
  const builder = { id:"work-1", who:"claude" };
  const runState = {
    id:rec.id, workflowRecord:rec,
    worksByStep:new Map([["fix", builder]]),
    detailByWorkId:new Map([["work-1", { front:{ "saved agent id":"p-claude", model:"claude-opus-4-6" } }]]),
  };
  const calls = modelRuleStub(f, { index:opts => ["p-claude", "p-sonnet", "p-codex"].find(id => !(opts.exclude || []).includes(id)) });
  const review = { id:"review", type:"review", role:"review", isChecking:true, checks:["fix"] };
  const pick = WorkflowRun.agentFor(f.service, f.project, "t-review", review, runState);
  assert.equal(pick.preset?.id, "p-codex");
  assert.equal(pick.selection, "index");
  assert.equal(calls.at(-1).kind, "check");
  assert.ok(calls.at(-1).exclude.includes("p-claude") && calls.at(-1).exclude.includes("p-sonnet"), "the builder's family is left out of the Agent index");
});

test("model rule: Step 2+ skips role models that may not be handed work (Auto-assign off), so the Agent index answers", t => {
  const f = makeFixture(t, { ...THREE, presets:THREE.presets.map(p => p.id === "p-sonnet" ? { ...p, allowDelegation:false } : p) });
  const rec = f.service.workflows.get("small-bug-fix");
  const runState = { id:rec.id, workflowRecord:rec, worksByStep:new Map(), detailByWorkId:new Map() };
  const step = { id:"build-more", type:"normal", role:"coding" };
  const calls = modelRuleStub(f, { index:"p-codex" });
  f.service.workflows.setRoles({ roles:{ coding:["p-sonnet"] } });
  const only = WorkflowRun.agentFor(f.service, f.project, "t-no-hand", step, runState);
  assert.equal(only.preset?.id, "p-codex", "the Auto-assign-off model never runs Step 2+ from the role list");
  assert.equal(only.selection, "index");
  assert.equal(calls.at(-1)?.kind, "build");
  f.service.workflows.setRoles({ roles:{ coding:["p-sonnet", "p-claude"] } });
  const before = calls.length;
  const next = WorkflowRun.agentFor(f.service, f.project, "t-no-hand", step, runState);
  assert.equal(next.preset?.id, "p-claude", "the next delegatable model in the list runs");
  assert.equal(next.selection, "role");
  assert.equal(calls.length, before, "a usable role model means no Agent index call");
});

test("model rule: a checking step with an empty role list asks the Agent index before reviewerFor; reviewerFor only when the index has none", t => {
  const f = makeFixture(t, {
    runners:[...THREE.runners, { id:"gemini", name:"Gemini", available:true }],
    presets:[...THREE.presets, { id:"p-gemini", name:"Gemini", agent:"gemini", model:"gemini-3-pro", effort:"high", available:true, showInPicker:true, allowDelegation:true }],
  });
  f.service.workflows.setRoles({ roles:{} });
  const reviewerAsks = [];
  f.service.reviewerFor = (project, slug, opts) => {
    reviewerAsks.push(opts);
    return { preset:f.service.presets.get("p-codex") };
  };
  const rec = f.service.workflows.get("small-bug-fix");
  const runState = {
    id:rec.id, workflowRecord:rec,
    worksByStep:new Map([["fix", { id:"work-1", who:"claude" }]]),
    detailByWorkId:new Map([["work-1", { front:{ "saved agent id":"p-claude", model:"claude-opus-4-6" } }]]),
  };
  let index = opts => ["p-claude", "p-sonnet", "p-gemini", "p-codex"].find(id => !(opts.exclude || []).includes(id));
  const calls = modelRuleStub(f, { index:opts => index(opts) });
  const review = { id:"review", type:"review", role:"review", isChecking:true, checks:["fix"] };
  const pick = WorkflowRun.agentFor(f.service, f.project, "t-review-order", review, runState);
  assert.equal(pick.preset?.id, "p-gemini", "the Agent index pick wins over reviewerFor's");
  assert.equal(pick.selection, "index");
  assert.equal(calls.at(-1).kind, "check");
  assert.equal(reviewerAsks.length, 0, "reviewerFor is not asked while the Agent index answers");
  index = () => null;
  const fallback = WorkflowRun.agentFor(f.service, f.project, "t-review-order", review, runState);
  assert.equal(fallback.preset?.id, "p-codex", "with no Agent index pick, reviewerFor's pick runs");
  assert.equal(fallback.selection, "review");
  assert.equal(reviewerAsks.length, 1);
});

test("model rule: a loop step that continues itself spreads load across its role list in round 1 and keeps its model from round 2", t => {
  const f = makeFixture(t, THREE);
  f.service.workflows.setRoles({ roles:{ coding:["p-sonnet", "p-codex"] } });
  const counts = { "p-sonnet":1 };
  modelRuleStub(f, { counts });
  const rec = f.service.workflows.get("small-bug-fix");
  const step = { id:"fix", type:"normal", role:"coding", continues:"self", loopId:"loop-1" };
  const round1 = { id:rec.id, workflowRecord:rec, worksByStep:new Map(), worksByRoundStep:new Map(), detailByWorkId:new Map() };
  const first = WorkflowRun.agentFor(f.service, f.project, "t-loop", step, round1, { round:1 });
  assert.equal(first.preset?.id, "p-codex", "round 1 has nothing to continue: the busy first model hands over to the free second");
  assert.equal(first.selection, "load");
  const prior = { id:"work-2", who:"claude" };
  const round2 = {
    id:rec.id, workflowRecord:rec, worksByStep:new Map(),
    worksByRoundStep:new Map([["fix@1", prior]]),
    detailByWorkId:new Map([["work-2", { front:{ "saved agent id":"p-sonnet", model:"claude-sonnet-4-6" } }]]),
  };
  const second = WorkflowRun.agentFor(f.service, f.project, "t-loop", step, round2, { round:2 });
  assert.equal(second.preset?.id, "p-sonnet", "round 2 continues the earlier round's model even when it is busy");
  assert.equal(second.selection, "continue");
});

// PE-2587: a bot's (or the person's) second message queues a Run behind the running step. When that step then stopped with an error,
// the queued Run blocked the retry, so the whole Task stopped with the first agent's error and the queued Run never started.
test("a step that errors with another Run queued behind it still goes on with another agent, then the queued Run runs", async t => {
  const f = makeFixture(t);
  f.plans.push(
    { exitCode:1, stderr:"Authentication required", delay:300 },
    { result:"Built paste support." },
    { result:"Hid the notice." },
  );
  const { slug } = await f.service.request(f.project, { text:"Bots should support image paste", topic:"new", preset:"p-claude", workflow:"coding" });
  await until(() => f.calls.length === 1, "Build to start");
  await f.service.addAgentTask(f.project, slug, { text:"and do not show the slow notice", preset:"p-codex" });

  const done = await f.rest(slug);
  const works = done.steps.filter(F.AGENT_LIKE);
  assert.equal(done.status, "done", "the Task did not stop with the first agent's error");
  assert.deepEqual(works.map(w => `${w.id}:${w.off || "done"}`), ["work-1:stopped", "work-3:done", "work-2:done"], "retry runs before the queued Run");
  assert.deepEqual(f.calls.map(c => c.agent), ["claude", "codex", "codex"]);
  assert.equal(f.detail(slug, "work-3").front["workflow retry from"], "work-1");
  assert.match(f.calls[1].prompt(), /Bots should support image paste/);
  assert.match(f.calls[2].prompt(), /do not show the slow notice/);
});
