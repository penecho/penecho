"use strict";
require("../helpers/safety.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { Service } = require("../../modules/lines/service.js");
const F = require("../../modules/projects/format.js");
const AskGuard = require("../../modules/projects/ask-guard.js");

const LINE = `---
id: PE-1
status: working
---

# what I typed

## Ask · 2026-12-09 12:39

what I typed, word for word. keep it.

<!-- penecho-task: new -->

## [x] Work 1 · @claude · 3 min

Done the first part.

## Ask · 2026-12-09 13:00

and a second ask

## [ ] Work 2 · @claude
`;
const asks = md => F.parseLine(md).steps.filter(s => s.kind === "ask").map(s => s.text);

test("an Ask an agent reworded goes back to the person's words, with PenEcho's markers kept", () => {
  const kept = AskGuard.snapshot(LINE);
  const edited = LINE.replace("what I typed, word for word. keep it.", "Goal: keep the typed words (rewritten by the agent).")
    .replace("and a second ask", "and a second ask\n\n<!-- penecho-answered -->");
  const back = AskGuard.keep(edited, kept);
  assert.equal(back.restored, 1);
  assert.deepEqual(asks(back.md), ["what I typed, word for word. keep it.", "and a second ask"]);
  assert.match(back.md, /<!-- penecho-task: new -->/);
  assert.match(back.md, /<!-- penecho-answered -->/, "a marker PenEcho added is not an edit of the words");
});

test("an Ask an agent removed comes back in its place", () => {
  const kept = AskGuard.snapshot(LINE);
  const removed = LINE.replace(/## Ask · 2026-12-09 13:00\n\nand a second ask\n\n/, "");
  const back = AskGuard.keep(removed, kept);
  assert.equal(back.restored, 1);
  const steps = F.parseLine(back.md).steps.map(s => `${s.kind}:${s.text || ""}`.slice(0, 30));
  assert.deepEqual(steps.map(s => s.split(":")[0]), ["ask", "work", "ask", "work"]);
  assert.equal(F.parseLine(back.md).steps[2].text, "and a second ask");
  assert.equal(F.parseLine(back.md).steps[2].when, "2026-12-09 13:00");
});

test("PenEcho's own change (still unchanged on disk) passes, and the title and an unsent Ask are free", () => {
  const withUnsent = `${LINE}\n## Ask · 2026-12-09 13:10 · Not sent\n\ndraft words\n`;
  const kept = AskGuard.snapshot(withUnsent);
  assert.equal(kept.length, 2, "only sent Asks are kept");
  const penechoDeleted = withUnsent.replace(/## Ask · 2026-12-09 13:00\n\nand a second ask\n\n/, "");
  assert.equal(AskGuard.keep(penechoDeleted, kept, withUnsent).restored, 0);
  const renamed = withUnsent.replace("# what I typed", "# Typed words stay").replace("draft words", "better draft");
  assert.equal(AskGuard.keep(renamed, kept).restored, 0);
});

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-ask-guard-")), directory = path.join(root, "state"), home = path.join(root, "home");
  const agents = { available:() => [{ id:"pi", available:true, name:"Pi" }], classifier:() => null,
    command:options => ({ command:"stand-in", args:[], cwd:options?.workdir, stdin:true, dialect:"pi" }) };
  const service = new Service({ directory, agents, autoWatch:false, conversations:{ home, env:{} }, spawnFn:() =>
    Object.assign(new EventEmitter(), { stdout:new PassThrough(), stderr:new PassThrough(), stdin:new PassThrough(), kill() {} }) });
  const project = service.store.create({ name:"Demo", docsPath:path.join(root, "docs") });
  project.defaultAgent = "pi"; service.store.save();
  t.after(() => { service.runs.clear(); service.close(); fs.rmSync(root, { recursive:true, force:true }); });
  return { service, project };
}

test("while a Work runs, an agent's edit to the Ask is undone; its title and other notes stay", async t => {
  const { service, project } = await fixture(t);
  const typed = "what I input in textbox should always be the same in Line node. llm should not change that.";
  const { slug } = await service.createTopic(project, { text:typed, agent:"pi", kinds:["ask", "work"], start:false });
  await service.begin(project, slug);
  const run = service.runs.get(service.key(project, slug));
  assert.ok(run, "the Work runs");
  assert.ok(service.askKeep.has(service.key(project, slug)), "the Line's Asks are watched while it runs");
  const file = path.join(project.docsPath, "lines", `${slug}.md`);

  // The agent writes the Line file itself: a Brief, and its own wording of the Ask.
  const md = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, md.replace(typed, "Goal: the Line node must show the typed Ask.").replace(/(\n## Ask)/, "\n## Brief\n\nGoal: keep Asks.\n$1"));
  // PenEcho writes the Line for its own reasons in the middle of the run: the Ask is put back then.
  service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { priority:"1" }));
  assert.deepEqual(asks(service.readDoc(project, slug)), [typed]);

  // Once more just before it ends, now with only the file changed: the end puts it back.
  service.nameLine(project, slug, "Typed Asks stay as typed", "pi");
  fs.writeFileSync(file, service.readDoc(project, slug).replace(typed, "Shortened by the agent"));
  run.said = "Done.";
  await service.ended(project, slug, run, 0);
  const doc = F.parseLine(service.readDoc(project, slug));
  assert.deepEqual(asks(service.readDoc(project, slug)), [typed]);
  assert.equal(doc.title, "Typed Asks stay as typed", "the agent may still name the Line");
  assert.match(service.readDoc(project, slug), /## Brief\n\nGoal: keep Asks\./, "what else the agent wrote stays");
  assert.equal(service.askKeep.has(service.key(project, slug)), false, "the watch ends with the Work");

  // With nothing running, a person's own edit to the file stands.
  fs.writeFileSync(file, service.readDoc(project, slug).replace(typed, "my own fix"));
  service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { priority:"2" }));
  assert.deepEqual(asks(service.readDoc(project, slug)), ["my own fix"]);
});
