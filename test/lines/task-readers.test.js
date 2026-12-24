"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const RunUpdates = require("../../modules/lines/service/run-updates.js");
const Sidebar = require("../../modules/lines/service/sidebar.js");
const { LINKED } = require("../../modules/lines/service/state-inputs.js");
const { filesForLine, findFile } = require("../../modules/lines/service/detail-files.js");

const project = { id:"a", name:"A", docsPath:"/example/folder" };
const task = id => ({ id, title:id, stations:[], questions:[], status:"done", orchestratorRef:"ref-" + id });

test("run progress uses one set of owners and a private token cache, even on a frozen run", () => {
  let reads = 0, tokens = 0;
  const evidence = { outputTokens:1 };
  const run = Object.freeze({ stepId:"first", now:"Plan", workflowChoosing:true, tokenEvidence:evidence });
  const other = { stepId:"second", now:"Check", tokenEvidence:evidence };
  const reader = new RunUpdates({
    revisions:() => ({ rev:"v1" }), tokens:e => { tokens++; return e; },
    localEntries:() => { reads++; return [["a/x", run], ["a/x", other], ["ab/x", run]]; },
    remoteEntries:() => [], remote:() => [], orphans:() => [], interrupted:() => [],
    primary:() => run, reviewing:() => [], reviewNows:() => ({}),
    since:() => ({ rows:[], seq:1 }), tailSeq:() => 1, activitySeq:() => 1,
  });
  const first = reader.telemetryOf(project, { line:"x" });
  assert.equal(reads, 1);
  assert.equal(first.activeCount, 2);
  assert.deepEqual(first.line.nows, { first:"Plan", second:"Check" });
  assert.equal(first.line.choosingStepId, "first");
  const same = reader.telemetryOf(project, { line:"x", since:first.seq, after:1 });
  assert.ok(same.same);
  assert.equal(tokens, 2);
  other.tokenEvidence = { outputTokens:7 };
  const next = reader.telemetryOf(project, { line:"x", since:first.seq, after:1 });
  assert.equal(next.runs[1].tokens.outputTokens, 7);
  assert.notEqual(next.seq, first.seq);
  assert.equal(tokens, 3);
  assert.equal(reads, 3);
});

test("a warm Task detail visits its files and links in inventory order without revisiting unrelated files", () => {
  let visits = 0;
  const files = Array.from({ length:2000 }, (_, i) => ({ get path() { visits++; return 'files/other/' + i; } }));
  const owner = { path:"files/x/one" }, work = { path:"works/x/work-1.md" }, linked = { path:"docs/doc.md" };
  files.splice(17, 0, owner, linked, work);
  const line = { slug:"x", stations:[{ docsRead:[linked.path] }] };
  const extra = { path:"files/deep/more" };
  LINKED.set(line, [linked, extra]);
  assert.deepEqual(filesForLine(files, line), [owner, linked, work, extra]);
  visits = 0;
  assert.equal(findFile(files, owner.path), owner);
  assert.deepEqual(filesForLine(files, line), [owner, linked, work, extra]);
  assert.equal(visits, 0);
  const updated = { ...owner, size:123 };
  assert.equal(findFile([updated], owner.path), updated);
  assert.equal(findFile([], owner.path), null);
});

test("the sidebar projects only changed immutable rows and reports duplicate IDs outside the visible archive", () => {
  const reader = new Sidebar({});
  const first = task("one"), second = task("two");
  const state = { lines:[first, second], backlog:[], landed:[{ ...first, id:"old" }, ...Array.from({ length:6 }, (_, i) => task(String(i)))], pictures:[], notes:[], files:[] };
  const base = reader.summaryFrom(project, state);
  const next = reader.summaryFrom({ ...project, name:"New" }, { ...state, lines:[first, { ...second, running:true }] });
  assert.deepEqual(next.ambiguousOrchestratorRefs, ["ref-one"]);
  assert.equal(next.landed.length, 6);
  assert.equal(next.lines[0], base.lines[0]);
  assert.equal(next.lines[1].running, true);
  assert.equal(base.lines[1].running, false);
  assert.equal(next.name, "New");
});

test("overlapping sidebar saves leave the newest complete revision, including multi-chunk Unicode lists", async t => {
  const reader = new Sidebar({ closing:() => false });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sidebar-snapshot-"));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const file = path.join(root, "cache.json");
  const lines = Array.from({ length:2000 }, (_, i) => task("任务🌱-" + i));
  const save = rev => ({ rev, summary:{ id:"a", lines, backlog:[], landed:[task("z")] } });
  await Promise.all([1, 2, 3].map(n => reader.persist(file, save(n))));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), save(3));
  assert.deepEqual(fs.readdirSync(root), ["cache.json"]);
  assert.equal(reader.writing.size, 0);
});

test("local and Cloud revision histories are isolated and formerly ambiguous lists are replaced", () => {
  const { stateSince } = require("../../modules/projects/state-delta.js");
  const local = new Map(), cloud = new Map();
  const row = task("same");
  const first = stateSince(local, "p", { rev:"one", lines:[row, { ...row }] }, "");
  const now = { rev:"two", lines:[row] };
  assert.deepEqual(stateSince(local, "p", now, first.tag).lists.lines, { all:[row] });
  assert.deepEqual(stateSince(cloud, "p", now, first.tag).lines, [row]);
  assert.deepEqual(stateSince(local, "other", now, first.tag).lines, [row]);
});
