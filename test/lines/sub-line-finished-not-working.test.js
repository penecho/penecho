"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const F = require("../../modules/projects/format.js");
const LINE_STATUS = require("../../packages/shared/line-status.js");
const { createProjectLines } = require("../../modules/lines/http.js");

function fakeAgents() {
  return {
    available:() => [{ id:"fake", name:"Fake", available:true, runs:true, answers:true }],
    get:id => ({ id, name:"Fake", available:true, runs:true, answers:true }),
    nameOf:() => "Fake",
    command:() => ({ command:process.execPath, args:["-e", "process.stdout.write('Done.\\n')"], cwd:process.cwd() }),
    listLevels:async () => null, whenUpdated:async () => null,
    desktop:() => null, appOnly:() => null, terminal:() => "",
  };
}
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await new Promise(r => setTimeout(r, 25)); }
  throw new Error(`Timed out waiting for: ${label}`);
}

// The real Ask of the sub-Line that showed Working although it had finished (PE-1949): "select" is a model picker here and "prototype" a deliverable.
const UI_ASK = "Add a theme to the Autopilot popup (model select, sync, How it works, close, tabs if present). Include an unobtrusive prototype";

function subLine(service, project, session, slug, askText, workText, regular = false) {
  service.writeDoc(project, slug, [
    "---", `id: PE-${slug}`, "status: done", 'who: "@fake"', ...(regular ? [] : [`orchestrated by slug: ${session.line}`]), "created: 2026-12-10 12:00", "---", "",
    `# ${slug}`, "", "## Ask · 2026-12-10 12:01", "", askText, "", "## [x] Work 1 · @fake · 2 min", "", workText, "",
  ].join("\n"));
  const state = service.stateOf(project);
  return [...state.lines, ...state.landed].find(l => l.id === slug);
}

test("a finished sub-Line is not Working: UI text with 'select' and 'prototype' is no prototype choice, and a guessed reply never waits on the parent", async t => {
  const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "sub-line-idle-"));
  const stateDir = path.join(root, "state"), docsPath = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive:true }); fs.mkdirSync(docsPath, { recursive:true });
  const lines = createProjectLines({ directory:stateDir, agents:fakeAgents(), autoWatch:false });
  t.after(() => { try { lines.close(); } catch {} fs.rmSync(root, { recursive:true, force:true }); });
  const { service, orchestrator } = lines;
  const project = service.store.create({ name:"PenEcho", docsPath });
  const fast = service.presets.add({ name:"Fake", agent:"fake" });
  const session = await orchestrator.start(project, { goal:"Theme the popup", preset:fast.id });
  await until(() => F.parseLine(service.readDoc(project, session.line)).status === "done" && !service.runs.size, "parent finished");

  // Before the fix: asking was a made-up "Choose which prototype or option to go with" and shownState was "working".
  const finished = subLine(service, project, session, "sub-theme", UI_ASK, "Done. The prototype is saved with the theme applied.");
  assert.equal(finished.orchOwned, true);
  assert.equal(finished.running, false);
  assert.equal(finished.asking || null, null, "no choice is guessed from a UI list");
  assert.notEqual(LINE_STATUS.shownState(finished), "working");
  assert.equal(LINE_STATUS.orchAnswers(finished), false);
  assert.equal(LINE_STATUS.filters.working(finished), false);

  // A real request to choose between prototypes is still found; on a sub-Line it is the parent's to see as an ordinary finished Line, not Working.
  const real = subLine(service, project, session, "sub-real", "Make two prototypes and let me choose one", "Here are both. Which prototype do you prefer?");
  assert.equal(real.asking?.kind, "reply", "a real choice request still gets its reply prompt");
  assert.notEqual(LINE_STATUS.shownState(real), "working", "a guessed reply on an idle sub-Line is not Working");
  assert.equal(LINE_STATUS.orchAnswers(real), false);
});

test("only real choice wording counts as a prototype choice, in one sentence or across two", async t => {
  const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "prototype-choice-"));
  const stateDir = path.join(root, "state"), docsPath = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive:true }); fs.mkdirSync(docsPath, { recursive:true });
  const lines = createProjectLines({ directory:stateDir, agents:fakeAgents(), autoWatch:false });
  t.after(() => { try { lines.close(); } catch {} fs.rmSync(root, { recursive:true, force:true }); });
  const { service, orchestrator } = lines;
  const project = service.store.create({ name:"PenEcho", docsPath });
  const fast = service.presets.add({ name:"Fake", agent:"fake" });
  const session = await orchestrator.start(project, { goal:"Theme", preset:fast.id });
  await until(() => F.parseLine(service.readDoc(project, session.line)).status === "done" && !service.runs.size, "parent finished");
  const result = "Done. The prototype is saved. Which prototype do you prefer?";
  const none = ["Add a theme with model select and an unobtrusive prototype", "Create a prototype and select a model", UI_ASK, "Build a prototype where users select a plan"];
  none.forEach((ask, i) => {
    const line = subLine(service, project, session, `plain-${i}`, ask, result, true);
    assert.equal(line.asking || null, null, ask);
    assert.notEqual(LINE_STATUS.shownState(line), "working", ask);
  });
  const real = ["Make two prototypes. Let me choose one.", "Make 3 prototypes and let me choose one", "Pick a prototype", "Choose between the prototypes", "给我三个原型，我来选"];
  real.forEach((ask, i) => {
    const line = subLine(service, project, session, `real-${i}`, ask, result, true);
    assert.equal(line.asking?.kind, "reply", ask);
  });
});

test("orchAnswers ignores a guessed reply asking but keeps real questions on a sub-Line", () => {
  const idle = { status:"done", orchOwned:true, running:false, asking:{ kind:"reply", questions:[{ text:"Choose which prototype or option to go with" }] },
    stations:[{ id:"work-1", kind:"work", state:"done", reviewed:false }] };
  assert.equal(LINE_STATUS.orchAnswers(idle), false);
  assert.equal(LINE_STATUS.shownState(idle), "landed");
  for (const asking of [{ kind:"tool", questions:[{ text:"Run it?" }] }, { kind:"topic", questions:[{ text:"Which?" }] }]) {
    assert.equal(LINE_STATUS.orchAnswers({ ...idle, asking }), true, asking.kind);
  }
  assert.equal(LINE_STATUS.orchAnswers({ ...idle, asking:null, questions:[{ text:"Which?" }] }), true);
  assert.equal(LINE_STATUS.orchAnswers({ ...idle, status:"waiting", asking:null }), true);
  // A regular Line still asks the person for the guessed reply.
  assert.equal(LINE_STATUS.lineNeedsYou({ ...idle, orchOwned:false }), true);
});
