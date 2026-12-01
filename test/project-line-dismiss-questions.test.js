"use strict";
require("./helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Service } = require("../src/server/project-lines/service.js");
const F = require("../src/server/project-lines/format.js");

const agents = { available:() => [], desktop:() => null, terminal:() => "" };
const question = (text, workId = "") => ({ text, workId, options:["Yes", "No"] });
function setup(t, { questions = [], why = questions[0]?.text || "Tell me which folder to use", works = [{}] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "line-dismiss-")), directory = path.join(root, "state");
  fs.mkdirSync(directory);
  const service = new Service({ directory, agents, autoWatch:false });
  t.after(() => { service.close(); fs.rmSync(root, { recursive:true, force:true }); });
  const project = service.store.create({ name:"Dismiss", docsPath:path.join(root, "docs") });
  project.follow = false;
  const steps = works.map(({ who = "claude", done = false, queued = false }) =>
    F.workStep({ who, done, ...(queued ? {} : { took:"5 min", body:"Reviewed." }) }));
  let md = F.initialLine({ title:"One", status:"waiting", steps:[F.askStep({ words:"Review it" }), ...steps] });
  if (questions.length) md = F.setAbove(md, F.QUESTIONS, F.renderQuestions(questions));
  service.writeDoc(project, "one", F.setFront(md, { why }));
  for (const [i, { who = "claude", queued = false, questions:workQs = [] }] of works.entries()) {
    if (queued) continue;
    const detail = F.initialDetail({ slug:"one", title:"One", label:`Work ${i + 1}`, who, started:"2026-11-27 09:00", now:"" });
    service.store.writeText(project, F.detailPath("one", `work-${i + 1}`), F.setDetailQuestions(F.setResult(detail, "Reviewed."), workQs));
  }
  service.sync(project);
  const line = () => {
    const { lines, backlog } = service.stateOf(project);
    return [...lines, ...backlog].find(l => l.id === "one");
  };
  const work = id => line().stations.find(s => s.id === id);
  return { service, project, line, work };
}

test("dismissing an agent question finishes its open Work without sending a reply", async t => {
  const { service:s, project:p, line, work } = setup(t, { questions:[question("Build the fixes now?")] });
  assert.equal(line().asking.questions[0].text, "Build the fixes now?");
  assert.equal(line().status, "waiting");
  assert.equal(work("work-1").state, "wait");

  await s.act(p, "one", "dismiss-questions", { step:"work-1" });

  assert.equal(line().questions.length, 0);
  assert.equal(line().status, "done");
  assert.equal(work("work-1").state, "done");
  assert.equal(Boolean(line().waitingForReply), false);
  const doc = F.parseLine(s.readDoc(p, "one"));
  assert.deepEqual(doc.asks.map(ask => ask.text), ["Review it"]);
  assert.deepEqual(doc.decided, []);
  assert.equal(doc.front.why, undefined);
  assert.equal(work("work-1").out, "Reviewed.");
});

test("questions written in the Work file are dismissed too", async t => {
  const { service:s, project:p, line, work } = setup(t, { why:"Ship it?", works:[{ questions:[question("Ship it?")] }] });
  assert.equal(line().questions.length, 1);
  await s.act(p, "one", "dismiss-questions", {});
  assert.equal(line().questions.length, 0);
  assert.equal(line().status, "done");
  assert.equal(work("work-1").state, "done");
  const detail = s.store.readText(p, F.detailPath("one", "work-1")).text;
  assert.deepEqual(F.parseDetailQuestions(detail), []);
  assert.equal(F.resultOf(F.sectionText(detail, "Result")).text, "Reviewed.");
});

test("dismissing one Work's question leaves the other Work waiting with its own question", async t => {
  const { service:s, project:p, line, work } = setup(t, {
    why:"Build the fixes now?",
    works:[{ questions:[question("Build the fixes now?")] }, { who:"codex" }],
    questions:[question("Which folder should I use?", "work-2")],
  });

  await s.act(p, "one", "dismiss-questions", { step:"work-1" });
  assert.equal(line().status, "waiting");
  assert.equal(line().why, "Which folder should I use?");
  assert.equal(work("work-1").state, "done");
  assert.deepEqual(work("work-1").questions, []);
  assert.deepEqual(work("work-2").questions.map(q => q.text), ["Which folder should I use?"]);
  assert.equal(work("work-2").state, "wait");

  await s.act(p, "one", "dismiss-questions", { step:"work-2" });
  assert.equal(line().status, "done");
  assert.equal(work("work-2").state, "done");
  assert.deepEqual(line().questions, []);
});

test("dismissing a plain wait leaves a queued Work open", async t => {
  const { service:s, project:p, line, work } = setup(t, { works:[{}, { who:"codex", queued:true }] });
  assert.equal(work("work-1").waitingReply, true);

  await s.act(p, "one", "dismiss-questions", { step:"work-1" });

  assert.equal(line().status, "not-started");
  assert.equal(Boolean(line().waitingForReply), false);
  assert.equal(work("work-1").state, "done");
  assert.equal(work("work-2").state, "todo");
});

test("a plain wait can also be dismissed on an already finished Work", async t => {
  const { service:s, project:p, line, work } = setup(t, { works:[{ done:true }] });
  assert.equal(work("work-1").waitingReply, true);
  await s.act(p, "one", "dismiss-questions", { step:"work-1" });
  assert.equal(line().status, "done");
});
