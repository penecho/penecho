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

function makeService() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-drop-idle-"));
  const docs = path.join(root, "docs");
  const directory = path.join(root, "state");
  const home = path.join(root, "home");
  fs.mkdirSync(docs, { recursive: true });
  fs.mkdirSync(directory, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  const service = new Service({ directory, home, autoWatch: false });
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

function writeLine(service, project, slug, steps, front = {}) {
  const header = Object.entries({ status: "working", ...front }).map(([k, v]) => `${k}: ${v}`).join("\n");
  const md = `---\n${header}\n---\n\n# Fix what the review found\n\n${F.renderSteps(steps)}\n`;
  service.store.writeText(project, `lines/${slug}.md`, md);
  return F.parseLine(service.readDoc(project, slug));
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

function loadClientYoursDrop() {
  const src = require("../helpers/source.js").source("apps/web/lines/line.js");
  const start = src.indexOf("function restoreYours(");
  assert.ok(start >= 0, "missing restoreYours in line.js");
  const end = src.indexOf("\n// Above each card:", start);
  assert.ok(end > start, "missing end of ACT['yours-drop'] in line.js");
  const queuedLine = src.match(/^const isQueued = .*$/m)?.[0];
  assert.ok(queuedLine, "missing isQueued in line.js");
  const code = [queuedLine, src.slice(start, end)].join("\n");

  const toasts = [];
  const confirms = [];
  let currentLine = null;
  const ACT = {};
  const ctx = {
    ACT,
    S: { cur: "p1", route: { view: "line", line: "task-1" } },
    project: () => ({ id: "p1" }),
    lineById: (_p, id) => (currentLine && currentLine.id === id ? currentLine : null),
    lineStation: (l, stepId) => (l.stations || []).find(s => s.id === stepId) || null,
    isWork: s => ["work", "review", "grill"].includes(s.kind),
    isOrchReview: s => s.kind === "orch-review",
    removedWord: kind => ({ ask: "Ask", note: "Note", "orch-review": "Review" }[kind] || "Run"),
    toast: msg => toasts.push(msg),
    confirmDeleteNode: (l, s) => confirms.push({ line: l.id, step: s.id }),
    act: async () => ({ ok: true, removed: "abcdef123456" }),
    refreshAfterChange: () => {},
    syncHash: () => {},
  };
  vm.runInNewContext(code, ctx);
  return {
    setLine(l) { currentLine = l; },
    drop(stepId) {
      toasts.length = 0;
      confirms.length = 0;
      ACT["yours-drop"]({ dataset: { line: currentLine.id, step: stepId } });
      return { toasts: [...toasts], confirms: [...confirms] };
    },
  };
}

test("server dropNode allows deleting a stopped Run and its Ask while an earlier Run is still working", async () => {
  const env = makeService();
  try {
    const { service, project } = env;
    const slug = "task-1";
    const steps = [
      F.askStep({ words: "Fix what the review found", when: "2026-12-12 10:00", via: "PenEcho" }),
      { kind: "work", num: 1, done: false, who: "antigravity", took: "", body: "Working..." },
      F.askStep({ words: "test", when: "2026-12-12 10:05", via: "PenEcho" }),
      { kind: "work", num: 2, done: true, off: "stopped", who: "deepseek", took: "1 min", body: "You stopped it" },
    ];
    let doc = writeLine(service, project, slug, steps);
    const key = service.key(project, slug);
    // Simulate work-1 actively running, with askKeep armed and sessions for both runs.
    service.runs.set(key, { stepId: "work-1", agent: "antigravity", session: "antigravity", sessionId: "sess-active" });
    service.watchAsks(project, slug);
    service.sessions[key] = {
      antigravity: { id: "sess-active", workId: "work-1", policyVersion: 5, dropped: false },
      deepseek: { id: "sess-stopped", workId: "work-2", policyVersion: 5, dropped: false },
    };

    // 1. Deleting the stopped second Run succeeds while work-1 is still running.
    const work2 = doc.steps.find(s => s.id === "work-2");
    const resWork = await service.dropNode(project, slug, { step: work2.id, seen: seenFor(doc, work2) });
    assert.equal(resWork.ok, true);
    assert.match(resWork.removed, /^[a-f0-9]{12}$/);

    doc = F.parseLine(service.readDoc(project, slug));
    assert.equal(doc.status, "working", "Task stays working while work-1 is active");
    assert.deepEqual(doc.steps.map(s => s.id), ["ask-1", "work-1", "ask-2"]);
    assert.equal(service.sessions[key].antigravity.dropped, false, "active Run session is preserved");
    assert.equal(service.sessions[key].antigravity.policyVersion, 5);
    assert.equal(service.sessions[key].deepseek.dropped, true, "idle Run session is invalidated");

    // 2. Deleting the second Ask ("test") also succeeds after work-2 is gone, and keepAsks does not bring it back.
    const ask2 = doc.steps.find(s => s.id === "ask-2");
    const resAsk = await service.dropNode(project, slug, { step: ask2.id, seen: seenFor(doc, ask2) });
    assert.equal(resAsk.ok, true);
    doc = F.parseLine(service.readDoc(project, slug));
    assert.deepEqual(doc.steps.map(s => s.id), ["ask-1", "work-1"]);
    assert.equal(doc.status, "working");

    // When work-1 finishes and keepAsks runs, deleted ask-2 must NOT be restored.
    service.runs.delete(key);
    service.keepAsks(project, slug, { done: true });
    doc = F.parseLine(service.readDoc(project, slug));
    assert.deepEqual(doc.steps.map(s => s.id), ["ask-1", "work-1"], "keepAsks does not restore deliberately deleted Ask");

    // 3. Restoring the deleted stopped Run while another Run is active preserves working status.
    service.runs.set(key, { stepId: "work-1", agent: "antigravity", session: "antigravity", sessionId: "sess-active" });
    await service.restoreYours(project, slug, { removed: resWork.removed });
    doc = F.parseLine(service.readDoc(project, slug));
    assert.equal(doc.status, "working");
    assert.ok(doc.steps.some(s => s.id === "work-2" && s.off === "stopped"));
  } finally {
    env.cleanup();
  }
});

test("server dropNode still blocks active Run, its Ask, queued Run, replaces-source, startsNow, and unidentified working state", async () => {
  const env = makeService();
  try {
    const { service, project } = env;
    const slug = "task-2";
    const steps = [
      F.askStep({ words: "Original request", when: "2026-12-12 10:00", via: "PenEcho" }),
      { kind: "work", num: 1, done: true, off: "stopped", who: "antigravity", took: "1 min", body: "Stopped earlier" },
      { kind: "work", num: 2, done: false, who: "antigravity", replaces: "work-1", took: "", body: "<!-- penecho-replaces: work-1 -->\nRetrying..." },
      F.askStep({ words: "Queued request", when: "2026-12-12 10:05", via: "PenEcho" }),
      { kind: "work", num: 3, done: false, who: "claude", took: "", body: "" },
      F.askStep({ words: "Idle request", when: "2026-12-12 10:10", via: "PenEcho" }),
      { kind: "work", num: 4, done: true, off: "stopped", who: "deepseek", took: "10s", body: "You stopped it" },
    ];
    const doc = writeLine(service, project, slug, steps);
    const key = service.key(project, slug);
    service.runs.set(key, { stepId: "work-2", agent: "antigravity" });

    for (const id of ["work-2", "work-1", "ask-1", "work-3", "ask-2"]) {
      const target = doc.steps.find(s => s.id === id);
      await assert.rejects(
        () => service.dropNode(project, slug, { step: target.id, seen: seenFor(doc, target) }),
        err => err.code === "BUSY" && err.status === 409,
        `expected ${id} to be blocked while running`
      );
    }

    // While startsNow is active, even idle work-4 is blocked.
    const work4 = doc.steps.find(s => s.id === "work-4");
    service.startsNow.set(key, 1);
    await assert.rejects(
      () => service.dropNode(project, slug, { step: work4.id, seen: seenFor(doc, work4) }),
      err => err.code === "BUSY" && err.status === 409,
      "startsNow blocks non-note delete"
    );
    service.startsNow.delete(key);

    // Unidentified working state (status=working, no active run and no open work) fails closed.
    const slug3 = "task-3";
    const doc3 = writeLine(service, project, slug3, [
      F.askStep({ words: "Done ask", when: "2026-12-12 10:00", via: "PenEcho" }),
      { kind: "work", num: 1, done: true, off: "stopped", who: "deepseek", took: "10s", body: "You stopped it" },
    ]);
    const w1 = doc3.steps.find(s => s.id === "work-1");
    await assert.rejects(
      () => service.dropNode(project, slug3, { step: w1.id, seen: seenFor(doc3, w1) }),
      err => err.code === "BUSY" && err.status === 409,
      "unidentified working state fails closed"
    );
  } finally {
    env.cleanup();
  }
});

test("client ACT['yours-drop'] allows deleting stopped Run and its Ask while another Run is active, but blocks active/queued/asking Runs", () => {
  const ui = loadClientYoursDrop();
  ui.setLine({
    id: "task-1",
    running: true,
    elsewhere: false,
    stations: [
      { id: "ask-1", kind: "ask", text: "Fix what the review found" },
      { id: "work-1", kind: "work", state: "active", stopOne: true },
      { id: "ask-2", kind: "ask", text: "test" },
      { id: "work-2", kind: "work", state: "off", off: "stopped" },
      { id: "ask-3", kind: "ask", text: "queued" },
      { id: "work-3", kind: "work", state: "todo" },
    ],
  });

  // Idle stopped Run and its Ask open the confirm dialog.
  assert.deepEqual(ui.drop("work-2"), { toasts: [], confirms: [{ line: "task-1", step: "work-2" }] });
  assert.deepEqual(ui.drop("ask-2"), { toasts: [], confirms: [{ line: "task-1", step: "ask-2" }] });

  // Active Run, its Ask, queued Run, and queued Run's Ask still toast and block.
  for (const blocked of ["work-1", "ask-1", "work-3", "ask-3"]) {
    const out = ui.drop(blocked);
    assert.deepEqual(out.confirms, [], `${blocked} must not open delete confirm`);
    assert.equal(out.toasts[0], "Wait for the Run to finish before deleting this.");
  }

  // After work-2 is deleted, trailing ask-2 is still deletable while work-1 is active.
  ui.setLine({
    id: "task-1",
    running: true,
    elsewhere: false,
    stations: [
      { id: "ask-1", kind: "ask", text: "Fix what the review found" },
      { id: "work-1", kind: "work", state: "active", stopOne: true },
      { id: "ask-2", kind: "ask", text: "test" },
    ],
  });
  assert.deepEqual(ui.drop("ask-2"), { toasts: [], confirms: [{ line: "task-1", step: "ask-2" }] });

  // Running Work waiting on a blocking question (state='wait', asked=true, stopOne=true) and any queued todo Work are still protected.
  ui.setLine({
    id: "task-1",
    running: true,
    elsewhere: false,
    stations: [
      { id: "ask-1", kind: "ask", text: "Question ask" },
      { id: "work-1", kind: "work", state: "wait", asked: true, stopOne: true },
      { id: "work-2", kind: "work", state: "off", off: "stopped" },
      { id: "ask-3", kind: "ask", text: "Queued while asking" },
      { id: "work-3", kind: "work", state: "todo" },
    ],
  });
  assert.equal(ui.drop("work-1").toasts[0], "Wait for the Run to finish before deleting this.");
  assert.equal(ui.drop("ask-1").toasts[0], "Wait for the Run to finish before deleting this.");
  assert.equal(ui.drop("work-3").toasts[0], "Wait for the Run to finish before deleting this.");
  assert.equal(ui.drop("ask-3").toasts[0], "Wait for the Run to finish before deleting this.");
  assert.deepEqual(ui.drop("work-2").confirms, [{ line: "task-1", step: "work-2" }]);

  // Fail-closed when running is true but no station is identifiable as active.
  ui.setLine({
    id: "task-1",
    running: true,
    elsewhere: false,
    stations: [
      { id: "work-1", kind: "work", state: "off", off: "stopped" },
    ],
  });
  assert.equal(ui.drop("work-1").toasts[0], "Wait for the Run to finish before deleting this.");
});

test("server stateOf exposes starting while startsNow is active, answered after finished Run deletion, and settles cleanly after deleting a stopped Run and its Ask", async () => {
  const env = makeService();
  try {
    const { service, project } = env;
    const slug = "task-settled";
    const steps = [
      F.askStep({ words: "Earlier finished task", when: "2026-12-12 10:00", via: "PenEcho" }),
      { kind: "work", num: 1, done: true, who: "codex", took: "1 min", body: "Done." },
      F.askStep({ words: "test", when: "2026-12-12 10:05", via: "PenEcho" }),
      { kind: "work", num: 2, done: true, off: "stopped", who: "deepseek", took: "5s", body: "You stopped it" },
    ];
    let doc = writeLine(service, project, slug, steps, { status: "stopped" });
    const key = service.key(project, slug);

    // 1. Delete the stopped Run: Task settles to done, starting is unset, ask-2 remains until deleted.
    const work2 = doc.steps.find(s => s.id === "work-2");
    await service.dropNode(project, slug, { step: work2.id, seen: seenFor(doc, work2) });
    let line = service.stateOf(project).lines.find(l => l.id === slug);
    assert.equal(line.status, "done");
    assert.equal(Boolean(line.starting), false);
    assert.deepEqual(line.stations.map(s => s.id), ["ask-1", "work-1", "ask-2"]);

    // 2. While startsNow is active, line.starting is exposed as true.
    service.startsNow.set(key, 1);
    line = service.stateOf(project).lines.find(l => l.id === slug);
    assert.equal(line.starting, true);
    service.startsNow.delete(key);

    // 3. Delete the orphaned "test" Ask, then Undo via restoreYours.
    doc = F.parseLine(service.readDoc(project, slug));
    const ask2 = doc.steps.find(s => s.id === "ask-2");
    const droppedAsk = await service.dropNode(project, slug, { step: ask2.id, seen: seenFor(doc, ask2) });
    assert.equal(droppedAsk.ok, true);
    line = service.stateOf(project).lines.find(l => l.id === slug);
    assert.deepEqual(line.stations.map(s => s.id), ["ask-1", "work-1"]);
    await service.restoreYours(project, slug, { removed: droppedAsk.removed });
    line = service.stateOf(project).lines.find(l => l.id === slug);
    assert.deepEqual(line.stations.map(s => s.id), ["ask-1", "work-1", "ask-2"]);

    // 4. Deleting a finished Run marks its Ask answered:true in serialized stations.
    doc = F.parseLine(service.readDoc(project, slug));
    const work1 = doc.steps.find(s => s.id === "work-1");
    await service.dropNode(project, slug, { step: work1.id, seen: seenFor(doc, work1) });
    line = service.stateOf(project).lines.find(l => l.id === slug);
    const ask1Station = line.stations.find(s => s.id === "ask-1");
    assert.equal(ask1Station.answered, true);
  } finally {
    env.cleanup();
  }
});
