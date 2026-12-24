require("../helpers/safety.js");
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { Service } = require("../../modules/lines/service.js");
const F = require("../../modules/projects/format.js");
const L = require("../../modules/projects/layout.js");
const WorkflowRun = require("../../modules/workflows/workflow-run.js");
const WorkflowContract = require("../../modules/workflows/workflow-contract.js");

function mkDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeProject(t, { code = false } = {}) {
  const root = mkDir(t, "penecho-wf-contract-");
  const stateDir = path.join(root, "state");
  const docsDir = path.join(root, "docs");
  const codeDir = path.join(root, "code");
  fs.mkdirSync(stateDir, { recursive: true });
  if (code) fs.mkdirSync(codeDir, { recursive: true });
  const service = new Service({ directory: stateDir, autoWatch: false, recoverOnStart: false });
  t.after(() => service.close());
  const project = service.store.create({ name: "ContractTest", docsPath: docsDir, ...(code ? { codePath: codeDir } : {}) });
  return { root, stateDir, docsDir, codeDir, service, project };
}

function seedActiveWorkflowLine(service, project, slug, { workflow = "coding@2.0.0", run = 1, state = "running", status = "working" } = {}) {
  const baseMd = F.initialLine({
    title: "Feature Task",
    id: "PE-101",
    status,
    who: "codex",
    created: "2026-12-13 10:00",
    steps: [
      F.askStep({ words: "Implement the contract reconciler.", when: "2026-12-13 10:00" }),
      F.workStep({ who: "codex", done: true, took: "1 min", body: `Implemented step 1.\n\n[Details](${L.detailHref(slug, "work-1")})` }),
    ],
  });
  const md = F.setFront(baseMd, {
    workflow,
    "workflow run": String(run),
    "workflow state": state,
  });
  service.store.writeText(project, L.linePath(slug), md);
  service.store.writeText(project, F.detailPath(slug, "work-1"), [
    "---",
    `line: ../../lines/${slug}.md`,
    "step: Work 1",
    'who: "@codex"',
    "workflow id: coding",
    "workflow step: do",
    `workflow run: ${run}`,
    "workflow artifacts: code:src/app.js",
    "---",
    "",
    "# Work 1",
    "",
    "## Result",
    "Implemented src/app.js.",
    "",
  ].join("\n"));
  const wfRec = service.workflows.get("coding");
  WorkflowRun.freezeWorkflowDefinition(service, project, slug, run, wfRec);
  const doc = F.parseLine(service.readDoc(project, slug));
  const contract = WorkflowContract.syncContract(service, project, slug, doc, null, {
    workflowId: "coding",
    workflowVersion: wfRec.workflow.version,
    run,
    state,
    currentStep: "review",
    activeWorkId: "",
  });
  return { doc, contract };
}

test("workflow contract persists across Service restart (PE-640) and reconcileTracked runs in O(active) with zero full folder scans", async t => {
  const { stateDir, service, project } = makeProject(t);

  // Add 30 inactive/done Lines alongside 1 active workflow Line.
  for (let i = 1; i <= 30; i++) {
    const slug = `inactive-${i}`;
    service.store.writeText(project, L.linePath(slug), F.initialLine({
      title: `Inactive ${i}`,
      id: `PE-${200 + i}`,
      status: "done",
      created: "2026-12-13 09:00",
      steps: [F.askStep({ words: `Done task ${i}`, when: "2026-12-13 09:00" })],
    }));
  }
  const { contract } = seedActiveWorkflowLine(service, project, "active-feature");
  const diskContract = WorkflowContract.readContractFromDisk(service, project, "active-feature", 1);
  assert.equal(diskContract.workflowId, "coding");
  assert.equal(diskContract.state, "running");
  assert.equal(contract.run, 1);

  // Simulate full server restart with a brand new Service instance pointing at the same stateDir.
  service.close();
  const restarted = new Service({ directory: stateDir, autoWatch: false, recoverOnStart: false });
  t.after(() => restarted.close());
  const project2 = restarted.store.projects.find(p => p.id === project.id);
  assert.ok(project2);

  // Spy on store.scan and service.next: reconcileTracked must NEVER call store.scan!
  let scanCalls = 0;
  const origScan = restarted.store.scan.bind(restarted.store);
  restarted.store.scan = (...args) => { scanCalls++; return origScan(...args); };

  const nudgedSlugs = [];
  restarted.next = async (p, slug) => {
    nudgedSlugs.push(slug);
  };

  const res = await WorkflowRun.reconcileTracked(restarted);
  assert.equal(scanCalls, 0, "reconcileTracked must never scan all project Tasks");
  assert.equal(res.active, 1);
  assert.equal(res.checked, 1);
  assert.equal(res.nudged, 1);
  assert.deepEqual(nudgedSlugs, ["active-feature"]);
});

test("concurrent reconcileTracked calls are fenced by per-Line lock and activeDispatchId (zero duplicate spawns) and stall after bounded nudges", async t => {
  const { service, project } = makeProject(t);
  seedActiveWorkflowLine(service, project, "fenced-line");

  let nextCalls = 0;
  let seenDispatchIdDuringNext = "";
  service.next = async (p, slug) => {
    nextCalls++;
    const c = WorkflowContract.readContractFromDisk(service, p, slug, 1);
    seenDispatchIdDuringNext = c?.activeDispatchId || "";
    // Hold briefly to maximize concurrency overlap across all 5 parallel reconcile calls.
    await new Promise(r => setTimeout(r, 35));
    // Simulate a successful step spawn by opening a real Work step on disk after first call.
    if (nextCalls === 1) {
      const nextMd = F.updateSteps(service.readDoc(p, slug), steps => {
        steps.push(F.workStep({ who: "codex", done: false }));
      });
      service.writeDoc(p, slug, nextMd);
    }
  };

  // Fire 5 concurrent reconcileTracked calls simultaneously.
  await Promise.all([
    WorkflowRun.reconcileTracked(service),
    WorkflowRun.reconcileTracked(service),
    WorkflowRun.reconcileTracked(service),
    WorkflowRun.reconcileTracked(service),
    WorkflowRun.reconcileTracked(service),
  ]);

  assert.equal(nextCalls, 1, "concurrent reconcilers must dispatch service.next exactly once");
  assert.ok(seenDispatchIdDuringNext.length >= 8, "activeDispatchId must be durably persisted BEFORE launching service.next");

  // Now verify bounded nudges -> stalledReason when service.next repeatedly fails to open a step.
  seedActiveWorkflowLine(service, project, "stalling-line");
  let stallNextCalls = 0;
  service.next = async () => { stallNextCalls++; };

  const r1 = await WorkflowRun.reconcileTracked(service, { maxNudges: 2 });
  const r2 = await WorkflowRun.reconcileTracked(service, { maxNudges: 2 });
  const r3 = await WorkflowRun.reconcileTracked(service, { maxNudges: 2 });
  assert.equal(stallNextCalls, 2, "must cap automatic recovery nudges to maxNudges");
  assert.equal(r1.nudged, 1);
  assert.equal(r2.nudged, 1);
  assert.equal(r3.stalled, 1);

  const stalledContract = WorkflowContract.readContractFromDisk(service, project, "stalling-line", 1);
  assert.ok(stalledContract.stalledReason.length > 0);
  const runState = WorkflowRun.stateOf(F.parseLine(service.readDoc(project, "stalling-line")), { service, project, slug: "stalling-line" });
  assert.ok(runState.stalledReason.length > 0, "stateOf must expose stalledReason for UI Stalled badge");

  // Manual retryStoppedStep clears stalledReason and resets nudges.
  let manualNext = 0;
  service.next = async () => { manualNext++; };
  await WorkflowRun.retryStoppedStep(service, project, "stalling-line");
  assert.equal(manualNext, 1);
  const resetContract = WorkflowContract.readContractFromDisk(service, project, "stalling-line", 1);
  assert.equal(resetContract.stalledReason, "");
  assert.deepEqual(resetContract.recoveryNudges, {});
});

test("stopWorkflow sets after-current stopIntent while running vs stopWork immediate stop suppresses automatic reconcile", async t => {
  const { service, project } = makeProject(t);
  seedActiveWorkflowLine(service, project, "stop-after-line");

  // Simulate an actively running work held by Service.
  const fakeHeld = [{ stepId: "work-1", stopping: false }];
  const origHeld = service.heldWorks.bind(service);
  service.heldWorks = (p, slug) => (slug === "stop-after-line" ? fakeHeld : origHeld(p, slug));

  WorkflowRun.stopWorkflow(service, project, "stop-after-line");
  const afterContract = WorkflowContract.readContractFromDisk(service, project, "stop-after-line", 1);
  assert.equal(afterContract.state, "running", "stopWorkflow while active must not prematurely finalize");
  assert.equal(afterContract.stopIntent, "after-current");

  // Immediate stop via onStepStopped({ immediate: true }) marks contract stopped and suppresses reconcileTracked.
  seedActiveWorkflowLine(service, project, "stop-now-line");
  WorkflowRun.onStepStopped(service, project, "stop-now-line", "", { immediate: true });
  const immContract = WorkflowContract.readContractFromDisk(service, project, "stop-now-line", 1);
  assert.equal(immContract.state, "stopped");
  assert.equal(immContract.stopIntent, "immediate");

  let nextCalls = 0;
  service.next = async () => { nextCalls++; };
  await WorkflowRun.reconcileTracked(service);
  assert.equal(nextCalls, 0, "immediately stopped workflow must never be automatically nudged");
});

test("review uses stripped memory, skips empty memory and finishes without a ledger", async t => {
  const { codeDir, service, project } = makeProject(t, { code: true });
  const appFile = path.join(codeDir, "src", "app.css");
  fs.mkdirSync(path.dirname(appFile), { recursive: true });
  fs.writeFileSync(appFile, ".card { border-inline-start: 3px solid red; }\n");

  // Write MEMORY.md with author, date, and PE-xxxx clutter.
  service.store.writeText(project, "MEMORY.md", [
    "# Project memory",
    "",
    "## Decisions",
    "- Owner: Never cover the top bar with modals or banners. (PE-1552, 2026-12-03)",
    "- Created by Alice: Always display tokens instead of bytes. (PE-1725, 2026-12-07)",
    "",
  ].join("\n"));

  const slug = "review-e2e";
  const wfRec = service.workflows.get("coding");
  const baseMd = F.initialLine({
    title: "Review E2E",
    id: "PE-500",
    status: "working",
    who: "codex",
    created: "2026-12-13 10:00",
    steps: [
      F.askStep({ words: "Style the card cleanly.", when: "2026-12-13 10:00" }),
      F.workStep({ who: "codex", done: true, took: "1 min", body: `Updated src/app.css.\n\n[Details](${L.detailHref(slug, "work-1")})` }),
      F.askStep({ words: 'Workflow "Coding task": Review.', refs: [F.workflowMark(1, "review", 0)], via: F.WORKFLOW_VIA, when: "2026-12-13 10:01" }),
      F.workStep({ who: "claude", done: false }),
    ],
  });
  const md = F.setFront(baseMd, {
    workflow: `coding@${wfRec.workflow.version}`,
    "workflow run": "1",
    "workflow state": "running",
  });
  service.store.writeText(project, L.linePath(slug), md);
  service.store.writeText(project, F.detailPath(slug, "work-1"), [
    "---",
    `line: ../../lines/${slug}.md`,
    "step: Work 1",
    'who: "@codex"',
    "workflow id: coding",
    "workflow step: build",
    "workflow run: 1",
    "workflow artifacts: code:src/app.css",
    "---",
    "",
    "# Work 1",
    "",
    "## Result",
    "Edited src/app.css.",
    "",
  ].join("\n"));
  service.store.writeText(project, F.detailPath(slug, "work-2"), [
    "---",
    `line: ../../lines/${slug}.md`,
    "step: Work 2",
    'who: "@claude"',
    "workflow id: coding",
    "workflow step: review",
    "workflow step checking: yes",
    "workflow run: 1",
    "workflow checked work: work-1",
    "---",
    "",
    "# Work 2",
    "",
  ].join("\n"));

  WorkflowRun.freezeWorkflowDefinition(service, project, slug, 1, wfRec);

  const doc = F.parseLine(service.readDoc(project, slug));
  const reviewWork = doc.steps.find(s => s.id === "work-2");
  assert.ok(reviewWork, "review Work 2 should be parsed");
  const promptWithMem = WorkflowRun.stepPrompt(service, project, slug, doc, reviewWork);

  assert.match(promptWithMem, /Never cover the top bar with modals or banners/);
  assert.match(promptWithMem, /Always display tokens instead of bytes/);
  assert.doesNotMatch(promptWithMem, /Owner:|Created by Alice|PE-1552|PE-1725|2026-12-03|2026-12-07/);

  service.workflows.patch("coding", { steps:{ review:{ disabledChallengers:["memory"] } } });
  assert.doesNotMatch(WorkflowRun.stepPrompt(service, project, slug, doc, reviewWork), /Never cover the top bar/);
  service.workflows.patch("coding", { steps:{ review:{ disabledChallengers:[] } } });
  assert.match(WorkflowRun.stepPrompt(service, project, slug, doc, reviewWork), /Never cover the top bar/);

  service.store.writeText(project, "MEMORY.md", "# Project memory\n\n## Decisions\n\n## Facts\n");
  const promptEmptyMem = WorkflowRun.stepPrompt(service, project, slug, doc, reviewWork);
  assert.doesNotMatch(promptEmptyMem, /Project memory/);
  assert.doesNotMatch(promptEmptyMem, /Never cover the top bar/);

  service.store.writeText(project, F.detailPath(slug, "work-2"), [
    "---",
    `line: ../../lines/${slug}.md`,
    "step: Work 2",
    'who: "@claude"',
    "workflow id: coding",
    "workflow step: review",
    "workflow step checking: yes",
    "workflow run: 1",
    "workflow checked work: work-1",
    "---",
    "",
    "# Work 2",
    "",
    "## Result",
    "Everything verified cleanly.\n\nReview: P0=0 P1=0 P2=0 P3=0",
    "",
  ].join("\n"));
  const doneMd = F.updateSteps(service.readDoc(project, slug), steps => {
    const s = steps.find(x => x.id === "work-2");
    if (s) F.closeStep(s, { slug, took: "1 min", summary: "Review: P0=0 P1=0 P2=0 P3=0", done: true });
  });
  service.writeDoc(project, slug, doneMd);

  await WorkflowRun.due(service, project, slug, F.parseLine(service.readDoc(project, slug)));

  assert.equal(fs.existsSync(path.join(project.docsPath, ".penecho", "evidence-ledger.json")), false);
});

test("WorkflowContract.reconcileTracked treats step-keyed startingWorks entries as live and never double-nudges", async t => {
  const { service, project } = makeProject(t);
  const slug = "starting-works-fence";
  const md = [
    "---",
    "id: PE-START-1",
    "status: working",
    'who: "@claude"',
    "created: 2026-12-13 10:00",
    "workflow: coding@1.0.0",
    "workflow run: 1",
    "workflow state: running",
    "---",
    "",
    "# Starting work fence test",
    "",
    "## Ask · 2026-12-13 10:00",
    "Implement cache",
    "",
  ].join("\n");
  service.writeDoc(project, slug, md);
  WorkflowContract.syncContract(service, project, slug, F.parseLine(md), null, {
    workflowId: "coding",
    workflowVersion: "1.0.0",
    run: 1,
    state: "running",
    currentStep: "build",
  });

  let nextCalls = 0;
  service.next = async () => { nextCalls++; };
  const lineKey = service.key(project, slug);
  service.startingWorks.set(`${lineKey}:work-1`, { stepId: "work-1" });

  const res = await WorkflowRun.reconcileTracked(service);
  assert.equal(res.checked, 1);
  assert.equal(res.nudged, 0, "step-keyed startingWorks suppresses reconcile nudge");
  assert.equal(nextCalls, 0);
});

test("idle non-working Tasks skip repeated contract checks without starting work or editing the Task", async t => {
  const { service, project } = makeProject(t);
  for (const status of ["done", "not-started"]) {
    seedActiveWorkflowLine(service, project, status, { status });
  }
  const before = ["done", "not-started"].map(slug => service.readDoc(project, slug));
  const first = await WorkflowRun.reconcileTracked(service);
  assert.equal(first.checked, 2);
  assert.equal(first.nudged, 0);
  assert.equal((await WorkflowRun.reconcileTracked(service)).checked, 0);
  assert.deepEqual(["done", "not-started"].map(slug => service.readDoc(project, slug)), before);
});

test("idle reconciliation observes new owners and direct contract edits on the next tick", async t => {
  const { service, project } = makeProject(t);
  const slug = "idle-owner";
  seedActiveWorkflowLine(service, project, slug, { status:"done" });
  await WorkflowRun.reconcileTracked(service);
  const held = service.heldWorks;
  service.heldWorks = () => [{ stepId:"work-2" }];
  assert.equal((await WorkflowRun.reconcileTracked(service)).adopted, 1);
  service.heldWorks = held;
  await WorkflowRun.reconcileTracked(service);
  const rel = WorkflowContract.contractRelPath(slug, 1);
  const raw = JSON.parse(service.store.readText(project, rel).text);
  service.store.writeText(project, rel, JSON.stringify({ ...raw, stopIntent:"immediate" }));
  await WorkflowRun.reconcileTracked(service);
  assert.equal(WorkflowContract.readContract(service, project, slug, 1).state, "stopped");
});
