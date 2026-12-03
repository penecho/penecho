"use strict";
require("./helpers/safety.js");
// A new Line must not make the whole project again. Saving one (Quick Start, the home's box) made every Line of the project from its
// file once more, read every Line's id, and read every Line twice to write the README: 3-4 s on a project of 930 Lines, with
// "Sending…" showing all the while. Now the Lines already made are kept, and only the new one is made.
const { test, after } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { Service } = require("../src/server/project-lines/service.js");
const { createAgents } = require("../src/server/project-lines/agents.js");
const F = require("../src/server/project-lines/format.js");

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "penecho-new-line-fast-")));
after(() => fs.rmSync(temp, { recursive:true, force:true }));
let folder = 0;
async function setup(t, lines = 14) {
  const root = path.join(temp, `p${++folder}`);
  const service = new Service({ directory:path.join(root, "state"), agents:createAgents({ env:{ PATH:"" } }), autoWatch:false, memory:{ home:root, env:{} }, conversations:{ home:root, env:{} } });
  t.after(() => service.close());
  const project = service.store.create({ name:"Demo", docsPath:path.join(root, "docs") });
  for (let i = 0; i < lines; i++) await service.createTopic(project, { text:`Job number ${i} for the demo`, start:false });
  const all = () => { const s = service.stateOf(project); return [...s.lines, ...s.landed, ...s.backlog]; };
  const count = (name, run) => { const was = service[name], calls = []; service[name] = function (...args) { calls.push(args); return was.apply(this, args); }; return Promise.resolve(run()).then(result => { service[name] = was; return { result, calls }; }, error => { service[name] = was; throw error; }); };
  return { service, project, all, count };
}
const plain = value => JSON.parse(JSON.stringify(value));

test("saving a new Line makes only that Line again, and the state is the one made from scratch", async t => {
  const { service, project, all, count } = await setup(t);
  assert.equal(all().length, 14);
  const { result:saved, calls:made } = await count("lineFrom", () => service.saveUnsent(project, { text:"A brand new job for the demo", topic:"new" }).then(saved => { service.stateOf(project); return saved; }));
  assert.ok(made.length >= 1 && made.length <= 2, `${made.length} Lines were made again, not just the new one`);
  assert.ok(all().some(l => l.id === saved.slug), "the new Line is in the state");
  assert.equal(all().length, 15);
  // What a project is made from scratch, as it is after a restart, is what was kept. Backlog and files come in the order the folder was listed in.
  const kept = service.stateOf(project), scratch = service.makeState(project, null, { fresh:true }).state, by = key => (a, b) => String(a[key]).localeCompare(String(b[key]));
  for (const list of ["lines", "landed", "backlog"]) assert.deepEqual(plain(kept[list]).sort(by("id")), plain(scratch[list]).sort(by("id")), `${list} are the same as made from scratch`);
  assert.deepEqual(plain(kept.files).sort(by("path")), plain(scratch.files).sort(by("path")));
  assert.deepEqual(plain(kept.pictures).sort(by("source")), plain(scratch.pictures).sort(by("source")));
});

test("every new Line after the first is made alone too", async t => {
  const { service, project, count } = await setup(t, 10);
  await service.stateOf(project);
  for (let i = 0; i < 3; i++) {
    const { calls } = await count("lineFrom", async () => { await service.saveUnsent(project, { text:`Another new job ${i} for the demo`, topic:"new" }); service.stateOf(project); });
    assert.ok(calls.length <= 3, `save ${i}: ${calls.length} Lines made again`);
  }
});

test("a Line that named another Line shows it once that Line exists, and only that Line is made again", async t => {
  const { service, project, all, count } = await setup(t, 8);
  const naming = (await service.createTopic(project, { text:"First job that names things", kinds:["ask", "work"], start:false })).slug;
  const work = F.parseLine(service.readDoc(project, naming)).steps.find(F.AGENT_LIKE);
  await service.closeDetail(project, naming, work.id, { result:"Made it. See [Later job](../../lines/later-job.md).", who:"codex" });
  const outputs = () => all().find(l => l.id === naming).stations.find(s => s.id === work.id).outputs || [];
  assert.deepEqual(outputs().filter(o => o.kind === "line"), [], "it names a Line that is not there yet");
  const { calls } = await count("lineFrom", async () => { await service.createTopic(project, { text:"Later job", start:false }); service.stateOf(project); });
  assert.deepEqual(outputs().filter(o => o.kind === "line").map(o => o.line), ["later-job"], "the Line it named is there now");
  assert.ok(calls.length <= 3, `${calls.length} Lines made again`);
});

test("a Line saved as Not sent writes the project's README and statuses once", async t => {
  const { service, project, count } = await setup(t, 6);
  const { calls } = await count("sync", () => service.saveUnsent(project, { text:"Saved, not sent, for the demo", topic:"new" }));
  assert.equal(calls.length, 1);
  assert.match(fs.readFileSync(path.join(project.docsPath, "README.md"), "utf8"), /Saved, not sent, for the demo/);
});

test("a new Line's id is still above every id in the folder, however the Lines got there", async t => {
  const { service, project } = await setup(t, 5);
  const prefix = project.prefix, number = slug => Number(F.parseLine(service.readDoc(project, slug)).front.id.slice(prefix.length + 1));
  const first = number((await service.createTopic(project, { text:"First of the demo", start:false })).slug);
  const there = (name, id) => fs.writeFileSync(path.join(project.docsPath, "lines", `${name}.md`), `---\nid: ${prefix}-${id}\nstatus: done\n---\n\n# ${name}\n\n## Ask · 2026-11-22 02:31\n\nFrom elsewhere.\n`);
  there("from-cloud", first + 40);
  assert.equal(number((await service.createTopic(project, { text:"After a Line from elsewhere", start:false })).slug), first + 41);
  // The same file rewritten with a higher id is read again, though a file not changed is not.
  there("from-cloud", first + 90);
  assert.equal(number((await service.createTopic(project, { text:"After that file changed", start:false })).slug), first + 91);
  assert.equal(number((await service.createTopic(project, { text:"And one more after it", start:false })).slug), first + 92);
});

test("making a new Line does not open every Line to read its id", async t => {
  const { service, project } = await setup(t, 60);
  await service.createTopic(project, { text:"One to read every id once", start:false });
  const opened = [], open = fs.openSync;
  fs.openSync = (file, ...rest) => { if (String(file).startsWith(path.join(project.docsPath, "lines") + path.sep)) opened.push(path.basename(String(file))); return open(file, ...rest); };
  try { await service.createTopic(project, { text:"One more that reads few", start:false }); } finally { fs.openSync = open; }
  assert.ok(opened.length < 10, `${opened.length} Line files opened for one new Line`);
});
