"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const F = require("../../modules/projects/format.js");
const { Service } = require("../../modules/lines/service.js");
const WorkflowRun = require("../../modules/workflows/workflow-run.js");

function makeEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-wf-drop-"));
  const docs = path.join(root, "docs");
  const directory = path.join(root, "state");
  const home = path.join(root, "home");
  fs.mkdirSync(docs, { recursive: true });
  fs.mkdirSync(directory, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  const service = new Service({ directory, home, autoWatch: false, agents: {} });
  const project = service.store.create({ name: "Demo", docsPath: docs, codePath: null });
  return {
    root,
    docs,
    service,
    project,
    cleanup() {
      service.close();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

function workflowRaw(service, id) {
  const rec = service.workflows.get(id);
  assert.ok(rec?.workflow?.raw, `expected shipped workflow ${id}`);
  return rec.workflow.raw;
}

function writeLine(service, project, slug, steps, front = {}) {
  const header = Object.entries({ status: "stopped", ...front })
    .filter(([, v]) => v !== null && v !== undefined)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
  const md = `---\n${header}\n---\n\n# test\n\n${F.renderSteps(steps)}\n`;
  service.store.writeText(project, `lines/${slug}.md`, md);
  return F.parseLine(service.readDoc(project, slug));
}

function writeWorkDetail(service, project, slug, workId, front = {}, body = "Result text.") {
  const header = Object.entries({
    line: `../../lines/${slug}.md`,
    step: workId,
    ...front,
  }).map(([k, v]) => `${k}: ${v}`).join("\n");
  service.store.writeText(project, `works/${slug}/${workId}.md`, `---\n${header}\n---\n\n# ${workId}\n\n${body}\n`);
}

function seenFor(doc, step) {
  return {
    kind: step.kind,
    when: step.when || "",
    text: String(step.text || "").slice(0, 400),
    chars: String(step.text || "").length,
    count: doc.steps.filter(x => x.kind === step.kind).length,
  };
}

test("deleting Step 1 when it is the only Work clears workflow frontmatter, removes frozen def, and drops orphaned steps card", async () => {
  const env = makeEnv();
  try {
    const { service, project } = env;
    const slug = "wf-only-step1";
    const steps = [
      F.askStep({ words: "test", when: "2026-12-13 04:10", via: "PenEcho", refs: [F.workflowPickMark("document")] }),
      { kind: "work", num: 1, done: true, off: "stopped", who: "deepseek", took: "10s", body: "You stopped it" },
    ];
    const doc = writeLine(service, project, slug, steps, {
      status: "stopped",
      workflow: "document@1",
      "workflow run": "1",
      "workflow state": "stopped",
    });
    writeWorkDetail(service, project, slug, "work-1", {
      "workflow id": "document",
      "workflow step": "write",
      "workflow run": "1",
    });
    service.store.writeText(project, WorkflowRun.frozenDefPath(slug, 1), workflowRaw(service, "document"));

    // Sanity check: before delete, workflow is present with work-1 on step 1.
    let line = service.stateOf(project).lines.find(l => l.id === slug);
    assert.equal(line.workflow?.id, "document");
    assert.equal(line.workflow?.steps?.[0]?.workId, "work-1");

    const w1 = doc.steps.find(s => s.id === "work-1");
    const res = await service.dropNode(project, slug, { step: w1.id, seen: seenFor(doc, w1) });
    assert.equal(res.ok, true);

    const afterDoc = F.parseLine(service.readDoc(project, slug));
    assert.equal(afterDoc.front.workflow, undefined, "workflow frontmatter cleared");
    assert.equal(afterDoc.front["workflow run"], undefined, "workflow run cleared");
    assert.equal(afterDoc.front["workflow state"], undefined, "workflow state cleared");
    assert.equal(service.store.exists(project, WorkflowRun.frozenDefPath(slug, 1)), false, "frozen def removed");

    line = service.stateOf(project).lines.find(l => l.id === slug);
    assert.equal(line.workflow, undefined, "no orphaned workflow card in line state");
    assert.equal(line.workflowRuns, undefined, "no orphaned workflowRuns in line state");
    assert.deepEqual(line.stations.map(s => s.id), ["ask-1"]);

    // Undo restores both the Work and its workflow state cleanly.
    await service.restoreYours(project, slug, { removed: res.removed });
    const restoredDoc = F.parseLine(service.readDoc(project, slug));
    assert.equal(restoredDoc.front.workflow, "document@1");
    assert.equal(restoredDoc.front["workflow run"], "1");
    assert.equal(restoredDoc.front["workflow state"], "stopped");
    assert.equal(service.store.exists(project, WorkflowRun.frozenDefPath(slug, 1)), true, "frozen def restored");

    line = service.stateOf(project).lines.find(l => l.id === slug);
    assert.equal(line.workflow?.id, "document");
    assert.equal(line.workflow?.steps?.[0]?.workId, "work-1");
  } finally {
    env.cleanup();
  }
});

test("deleting multi-step workflow Works one by one preserves workflow while a step remains, then clears when last Work is deleted", async () => {
  const env = makeEnv();
  try {
    const { service, project } = env;
    const slug = "wf-multi-step";
    const steps = [
      F.askStep({ words: "write doc", when: "2026-12-13 04:10", via: "PenEcho", refs: [F.workflowPickMark("document")] }),
      { kind: "work", num: 1, done: true, who: "codex", took: "1m", body: "Draft written." },
      F.askStep({ words: 'Workflow "Document": Cold read.', when: "2026-12-13 04:11", via: F.WORKFLOW_VIA, refs: [F.workflowMark(1, "review")] }),
      { kind: "work", num: 2, done: true, off: "stopped", who: "deepseek", took: "10s", body: "You stopped it" },
    ];
    let doc = writeLine(service, project, slug, steps, {
      status: "stopped",
      workflow: "document@1",
      "workflow run": "1",
      "workflow state": "stopped",
    });
    writeWorkDetail(service, project, slug, "work-1", {
      "workflow id": "document",
      "workflow step": "write",
      "workflow run": "1",
    });
    writeWorkDetail(service, project, slug, "work-2", {
      "workflow id": "document",
      "workflow step": "review",
      "workflow run": "1",
    });
    service.store.writeText(project, WorkflowRun.frozenDefPath(slug, 1), workflowRaw(service, "document"));

    // 1. Delete Step 1 while Step 2 still exists: workflow header stays intact.
    const w1 = doc.steps.find(s => s.id === "work-1");
    await service.dropNode(project, slug, { step: w1.id, seen: seenFor(doc, w1) });
    doc = F.parseLine(service.readDoc(project, slug));
    assert.equal(doc.front.workflow, "document@1", "workflow header kept while work-2 remains");
    assert.equal(service.store.exists(project, WorkflowRun.frozenDefPath(slug, 1)), true);
    let line = service.stateOf(project).lines.find(l => l.id === slug);
    assert.equal(line.workflow?.id, "document");
    assert.equal(line.workflow?.steps?.[1]?.workId, "work-2");

    // 2. Delete Step 2 (last remaining Work): workflow header, frozen def, and hidden workflow ask are all cleaned up.
    const w2 = doc.steps.find(s => s.id === "work-2");
    const res2 = await service.dropNode(project, slug, { step: w2.id, seen: seenFor(doc, w2) });
    assert.equal(res2.ok, true);
    doc = F.parseLine(service.readDoc(project, slug));
    assert.equal(doc.front.workflow, undefined, "workflow header cleared after last Work deleted");
    assert.equal(service.store.exists(project, WorkflowRun.frozenDefPath(slug, 1)), false);
    assert.deepEqual(doc.steps.map(s => s.id), ["ask-1"], "internal workflow ask removed alongside its Work");

    line = service.stateOf(project).lines.find(l => l.id === slug);
    assert.equal(line.workflow, undefined);
    assert.equal(line.workflowRuns, undefined);

    // 3. Undo Step 2 restores work-2, its internal workflow ask, and the workflow header.
    await service.restoreYours(project, slug, { removed: res2.removed });
    doc = F.parseLine(service.readDoc(project, slug));
    assert.equal(doc.front.workflow, "document@1");
    assert.ok(doc.steps.some(s => s.id === "work-2"));
    assert.ok(doc.steps.some(s => s.kind === "ask" && s.workflow?.step === "review"));
  } finally {
    env.cleanup();
  }
});

test("Undo after a newer workflow run started does not clobber the newer run or collide on run number", async () => {
  const env = makeEnv();
  try {
    const { service, project } = env;
    const slug = "wf-undo-no-clobber";
    const steps = [
      F.askStep({ words: "test", when: "2026-12-13 04:10", via: "PenEcho", refs: [F.workflowPickMark("document")] }),
      { kind: "work", num: 1, done: true, off: "stopped", who: "deepseek", took: "10s", body: "You stopped it" },
    ];
    let doc = writeLine(service, project, slug, steps, {
      status: "stopped",
      workflow: "document@1",
      "workflow run": "1",
      "workflow state": "stopped",
    });
    writeWorkDetail(service, project, slug, "work-1", {
      "workflow id": "document",
      "workflow step": "write",
      "workflow run": "1",
    });
    service.store.writeText(project, WorkflowRun.frozenDefPath(slug, 1), workflowRaw(service, "document"));

    // Delete Run 1's only Work.
    const w1 = doc.steps.find(s => s.id === "work-1");
    const res = await service.dropNode(project, slug, { step: w1.id, seen: seenFor(doc, w1) });
    doc = F.parseLine(service.readDoc(project, slug));

    // Start a newer workflow run via startChosen so run number allocation is exercised end-to-end.
    const md2 = F.updateSteps(service.readDoc(project, slug), s => {
      s.push(
        F.askStep({ words: "fix bug", when: "2026-12-13 04:15", via: "PenEcho", refs: [F.workflowPickMark("small-bug-fix")] }),
        { kind: "work", num: 2, done: true, who: "codex", took: "1m", body: "Fixed." },
      );
    });
    service.writeDoc(project, slug, md2);
    doc = F.parseLine(service.readDoc(project, slug));
    const w2Step = doc.steps.find(s => s.id === "work-2");
    const nextRun = WorkflowRun.startChosen(service, project, slug, w2Step, service.workflows.get("small-bug-fix"));
    assert.equal(nextRun, 2, "new workflow run must get run 2 instead of colliding with deleted run 1");
    service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { status: "done", "workflow state": "done" }));

    // Now Undo deleted Run 1 Work: must NOT clobber Run 2's frontmatter or frozen def.
    await service.restoreYours(project, slug, { removed: res.removed });
    const afterUndo = F.parseLine(service.readDoc(project, slug));
    assert.equal(afterUndo.front.workflow, `small-bug-fix@${service.workflows.get("small-bug-fix").workflow.version}`, "newer workflow frontmatter preserved");
    assert.equal(afterUndo.front["workflow run"], "2", "newer workflow run preserved");
    assert.equal(afterUndo.front["workflow state"], "done", "newer workflow state preserved");
    assert.ok(service.store.readText(project, WorkflowRun.frozenDefPath(slug, 2)).text.includes("id: small-bug-fix"));
    assert.ok(service.store.readText(project, WorkflowRun.frozenDefPath(slug, 1)).text.includes("id: document"));

    const line = service.stateOf(project).lines.find(l => l.id === slug);
    assert.equal(line.workflow?.id, "small-bug-fix");
    assert.equal(line.workflow?.run, 2);
    assert.equal(line.workflowRuns?.length, 2, "both restored Run 1 and current Run 2 are represented");
    assert.equal(line.workflowRuns[0].id, "document");
    assert.equal(line.workflowRuns[1].id, "small-bug-fix");
  } finally {
    env.cleanup();
  }
});

test("already-affected orphaned stopped/done workflow on disk is suppressed without breaking running/waiting/paused workflows", () => {
  const env = makeEnv();
  try {
    const { service, project } = env;

    // 1. Orphaned stopped workflow on disk (exact screenshot state).
    const slugStopped = "wf-disk-orphaned-stopped";
    writeLine(service, project, slugStopped, [
      F.askStep({ words: "test", when: "2026-12-13 04:10", via: "PenEcho", refs: [F.workflowPickMark("document")] }),
    ], {
      status: "stopped",
      workflow: "document@1",
      "workflow run": "1",
      "workflow state": "stopped",
    });
    service.store.writeText(project, WorkflowRun.frozenDefPath(slugStopped, 1), workflowRaw(service, "document"));
    const docStopped = F.parseLine(service.readDoc(project, slugStopped));
    assert.equal(WorkflowRun.stateOf(docStopped, { service, project, slug: slugStopped }), null);
    assert.deepEqual(WorkflowRun.allStatesOf(docStopped, { service, project, slug: slugStopped }), []);
    assert.equal(service.stateOf(project).lines.find(l => l.id === slugStopped).workflow, undefined);

    // 2. Orphaned done workflow on disk with 0 Works.
    const slugDone = "wf-disk-orphaned-done";
    writeLine(service, project, slugDone, [
      F.askStep({ words: "test", when: "2026-12-13 04:10", via: "PenEcho" }),
    ], {
      status: "done",
      workflow: "document@1",
      "workflow run": "1",
      "workflow state": "done",
    });
    service.store.writeText(project, WorkflowRun.frozenDefPath(slugDone, 1), workflowRaw(service, "document"));
    const docDone = F.parseLine(service.readDoc(project, slugDone));
    assert.equal(WorkflowRun.stateOf(docDone, { service, project, slug: slugDone }), null);

    // 3. Genuinely running, waiting, and paused workflows with 0 Works yet are NOT suppressed.
    for (const st of ["running", "waiting", "paused"]) {
      const slugLive = `wf-live-${st}`;
      writeLine(service, project, slugLive, [
        F.askStep({ words: "test", when: "2026-12-13 04:10", via: "PenEcho" }),
      ], {
        status: st === "running" ? "working" : "waiting",
        workflow: "document@1",
        "workflow run": "1",
        "workflow state": st,
      });
      service.store.writeText(project, WorkflowRun.frozenDefPath(slugLive, 1), workflowRaw(service, "document"));
      const docLive = F.parseLine(service.readDoc(project, slugLive));
      const state = WorkflowRun.stateOf(docLive, { service, project, slug: slugLive });
      assert.ok(state, `${st} workflow with 0 works must still be returned`);
      assert.equal(state.state, st);
    }
  } finally {
    env.cleanup();
  }
});

test("deleting a stopped workflow Step 1 while an earlier Run is actively working preserves the active Run and clears the orphaned workflow", async () => {
  const env = makeEnv();
  try {
    const { service, project } = env;
    const slug = "wf-drop-while-working";
    const steps = [
      F.askStep({ words: "Earlier active work", when: "2026-12-13 04:00", via: "PenEcho" }),
      { kind: "work", num: 1, done: false, who: "antigravity", took: "", body: "Working..." },
      F.askStep({ words: "test", when: "2026-12-13 04:10", via: "PenEcho", refs: [F.workflowPickMark("document")] }),
      { kind: "work", num: 2, done: true, off: "stopped", who: "codex", took: "10s", body: "You stopped it" },
    ];
    const doc = writeLine(service, project, slug, steps, {
      status: "working",
      workflow: "document@1",
      "workflow run": "1",
      "workflow state": "stopped",
    });
    writeWorkDetail(service, project, slug, "work-2", {
      "workflow id": "document",
      "workflow step": "write",
      "workflow run": "1",
    });
    service.store.writeText(project, WorkflowRun.frozenDefPath(slug, 1), workflowRaw(service, "document"));

    const key = service.key(project, slug);
    service.runs.set(key, { stepId: "work-1", agent: "antigravity", session: "antigravity", sessionId: "sess-active" });
    service.sessions[key] = {
      antigravity: { id: "sess-active", workId: "work-1", policyVersion: 5, dropped: false },
      codex: { id: "sess-stopped", workId: "work-2", policyVersion: 5, dropped: false },
    };

    const w2 = doc.steps.find(s => s.id === "work-2");
    const res = await service.dropNode(project, slug, { step: w2.id, seen: seenFor(doc, w2) });
    assert.equal(res.ok, true);

    const afterDoc = F.parseLine(service.readDoc(project, slug));
    assert.equal(afterDoc.status, "working", "Task stays working while work-1 is active");
    assert.equal(afterDoc.front.workflow, undefined, "orphaned workflow header cleared");
    assert.equal(service.sessions[key].antigravity.dropped, false, "active Run session preserved");
    assert.equal(service.sessions[key].codex.dropped, true, "deleted Run session invalidated");

    const line = service.stateOf(project).lines.find(l => l.id === slug);
    assert.equal(line.workflow, undefined, "no orphaned workflow card");
    assert.deepEqual(line.stations.map(s => s.id), ["ask-1", "work-1", "ask-2"]);
  } finally {
    env.cleanup();
  }
});

test("client isOrphanedTerminalWorkflow detects orphaned terminal workflows while preserving active/panel/non-empty ones", () => {
  const src = require("../helpers/source.js").source("apps/web/lines/line.js");
  const start = src.indexOf("function isOrphanedTerminalWorkflow(");
  assert.ok(start >= 0, "missing isOrphanedTerminalWorkflow in line.js");
  const end = src.indexOf("function allWorkflowRuns(", start);
  assert.ok(end > start, "missing allWorkflowRuns in line.js");
  const ctx = {};
  vm.runInNewContext(src.slice(start, end), ctx);

  assert.equal(ctx.isOrphanedTerminalWorkflow({
    id: "document",
    run: 1,
    state: "stopped",
    steps: [
      { id: "write", state: "skipped", why: "Workflow stopped", workId: "" },
      { id: "review", state: "skipped", why: "Workflow stopped", workId: "" },
    ],
  }), true);

  assert.equal(ctx.isOrphanedTerminalWorkflow({
    id: "document",
    run: 1,
    state: "done",
    steps: [{ id: "write", state: "skipped", why: "Not run", workId: "" }],
  }), true);

  assert.equal(ctx.isOrphanedTerminalWorkflow({
    id: "document",
    run: 1,
    state: "running",
    steps: [{ id: "write", state: "next", workId: "" }],
  }), false);

  assert.equal(ctx.isOrphanedTerminalWorkflow({
    id: "document",
    run: 1,
    state: "waiting",
    steps: [{ id: "write", state: "waiting", workId: "" }],
  }), false);

  assert.equal(ctx.isOrphanedTerminalWorkflow({
    id: "document",
    run: 1,
    state: "paused",
    steps: [{ id: "write", state: "next", workId: "" }],
  }), false);

  assert.equal(ctx.isOrphanedTerminalWorkflow({
    id: "document",
    run: 1,
    state: "stopped",
    steps: [
      { id: "write", state: "stopped", workId: "work-1" },
      { id: "review", state: "skipped", workId: "" },
    ],
  }), false);

  assert.equal(ctx.isOrphanedTerminalWorkflow({
    id: "document",
    run: 1,
    state: "stopped",
    steps: [
      { id: "write", state: "stopped", workId: "", attempts: [{ workId: "work-1" }] },
    ],
  }), false);

  assert.equal(ctx.isOrphanedTerminalWorkflow({
    id: "round-table",
    run: 1,
    state: "stopped",
    steps: [{ id: "panel", state: "stopped", workId: "" }],
  }), true);
});
