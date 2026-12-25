"use strict";
require("../helpers/safety.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { Service } = require("../../modules/lines/service.js");
const { createAgents } = require("../../modules/agents/agents.js");
const F = require("../../modules/projects/format.js");
const { wantsOf } = require("../../modules/projects/light-state.js");

const task = (title, status = "done") => F.initialLine({
  title, status, id:"T-" + title, steps:[F.askStep({ words:"Check " + title })],
});
const withWork = (slug, owner = slug) => task(slug) +
  `\n## [x] Work 1 · @fake\n\nDone.\n\n[Details](../works/${owner}/work-1.md)\n`;
const work = result => `---\nwho: "@fake"\n---\n\n# Work\n\n## Result\n\n${result}\n`;
const wire = value => JSON.parse(JSON.stringify(value));

function fixture(t, count = 8) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-task-table-")), docsPath = path.join(root, "docs");
  let notify, fail;
  function open(name, enabled) {
    const directory = path.join(root, name);
    fs.mkdirSync(directory);
    const service = new Service({
      directory, docsBase:root, autoWatch:false, keepAgents:false, agents:createAgents({ env:{ PATH:"" } }),
      folderWatch:{ enabled, watch:(_dir, _opts, callback) => {
        notify = callback;
        return { close() {}, on:(_event, fn) => { fail = fn; } };
      } },
    });
    service.queueTokenBackfill = () => {};
    return service;
  }
  const live = open("reader", true), oracle = open("full", false);
  t.after(async () => {
    for (const service of [live, oracle]) {
      service.runs.clear();
      service.lanes.clear();
      service.live.clear();
      service.startsNow.clear();
      await service.close();
    }
    fs.rmSync(root, { recursive:true, force:true });
  });
  const project = live.store.create({ name:"Tables", docsPath }), copy = { ...project };
  oracle.store.projects.push(copy);
  const write = (name, text, signal = true) => {
    const file = path.join(docsPath, name);
    fs.mkdirSync(path.dirname(file), { recursive:true });
    fs.writeFileSync(file, text);
    if (signal) notify?.("change", name);
    return file;
  };
  for (let i = 0; i < count; i++) write(`lines/seed-${i}.md`, task("seed-" + i));
  const read = () => live.cachedStateAsync(project);
  async function check(label, summaryFirst = false) {
    const summary = summaryFirst && await live.summaryOfAsync(project);
    const page = await live.stateForAsync(project, "light");
    const entry = live.states.get(project.id);
    // The relister intentionally appends new files. Hold that order constant
    // while a separate reader parses all headers and rebuilds every row.
    const inventory = files => files.map(f => [f.path, f.gen]).sort(([a], [b]) => a.localeCompare(b));
    assert.deepEqual(inventory(entry.files), inventory(oracle.store.walk(copy, { strict:true })), label + " inventory");
    const full = oracle.makeState(copy, entry.files, { fresh:true });
    assert.deepEqual(wire(entry.state), wire(full.state), label + " full payload");
    const built = { ...full, views:new Map(), everyday:entry.everyday };
    const light = oracle.shapeStateFor(copy, built, built, "light", wantsOf({}), "light");
    assert.deepEqual(wire(page), wire(light), label + " light payload");
    assert.deepEqual(wire(summary || await live.summaryOfAsync(project)), wire(oracle.summaryFrom(copy, full.state)), label + " summary");
    return entry;
  }
  return { live, oracle, project, write, read, check, signal:name => notify("change", name), fail:() => fail() };
}

test("named Task appends and same-size edits only key affected rows, including Works discovered by relisting", async t => {
  // This case exercises the trusted interval even on loaded CI runners.
  // Expiration is covered independently below.
  t.mock.timers.enable({ apis:["Date"], now:Date.now() });
  const { live, project, read, write, check, signal } = fixture(t, 260);
  const first = await read();
  const stable = first.state.lines.find(l => l.id === "seed-2");
  const calls = t.mock.method(live.store, "besideCount"), scans = t.mock.method(live.store, "scanAsync");
  const touched = () => [...new Set(calls.mock.calls.map(call => call.arguments[1]))].sort();
  write("works/new/work-1.md", work("A result"), false);
  write("lines/new.md", withWork("new"));
  const added = await check("addition", true);
  assert.deepEqual(touched(), ["new"]);
  assert.deepEqual(scans.mock.calls.map(c => c.arguments[1].map(f => f.path)), [["lines/new.md"]]);
  assert.equal(added.state.lines.find(l => l.id === "seed-2"), stable);
  assert.ok(added.files.some(f => f.path === "works/new/work-1.md"));
  assert.ok(!first.files.some(f => f.path === "works/new/work-1.md"));
  assert.ok(!live.scanIndexMemo.get(first.files).fileMap.has("works/new/work-1.md"));
  calls.mock.resetCalls();
  const old = added.files.find(f => f.path === "lines/new.md");
  const file = write(old.path, withWork("new").replace("# new", "# NEW"), false);
  fs.utimesSync(file, old.mtime / 1000, old.mtime / 1000);
  signal(old.path);
  const changed = await check("same-size replacement");
  assert.equal(changed.state.lines.find(l => l.id === "new").title, "NEW");
  assert.deepEqual(touched(), ["new"]);
  calls.mock.resetCalls();
  write("lines/x.md", task("x"));
  write("lines/y.md", task("y"));
  await check("two additions");
  write("lines/x.md", task("edited"));
  await check("edit first of two");
  assert.deepEqual(touched(), ["x", "y"]);
  assert.equal(live.states.get(project.id).state.lines.find(l => l.id === "x").title, "edited");
});

test("a newly resolved Task output and edits to another Task's Work invalidate their readers", async t => {
  const { live, write, check } = fixture(t);
  write("lines/source.md", withWork("source"));
  write("lines/linked.md", withWork("linked", "source"));
  write("works/source/work-1.md", work("[Target](../../lines/target.md)"));
  await check("missing target");
  const keys = t.mock.method(live.store, "besideCount");
  write("lines/target.md", task("target"));
  const entry = await check("resolved Task");
  const results = entry.state.lines.find(l => l.id === "source").stations.flatMap(s => s.outputs || []);
  assert.ok(results.some(o => o.kind === "line" && o.line === "target"));
  assert.ok(keys.mock.calls.every(c => !c.arguments[1].startsWith("seed-")));
  keys.mock.resetCalls();
  write("works/source/work-1.md", work("A replacement"));
  await check("linked Work");
  assert.deepEqual([...new Set(keys.mock.calls.map(c => c.arguments[1]))].sort(), ["linked", "source"]);
});

test("run owner, lane, live and stop transitions update just their rows without scanning headers", async t => {
  const { live, oracle, project, check } = fixture(t);
  const key = live.key(project, "seed-3"), other = live.key(project, "seed-4");
  const run = { agent:"fake", stepId:"work-1", started:123, launchId:"one" };
  for (const s of [live, oracle]) s.runs.set(other, { ...run });
  await check("baseline");
  const keys = t.mock.method(live.store, "besideCount"), scans = t.mock.method(live.store, "scanAsync");
  for (const [label, change] of [
    ["starting", s => s.startsNow.set(key, 1)],
    ["primary", s => { s.startsNow.delete(key); s.runs.set(key, run); }],
    ["new launch", () => { run.launchId = "two"; }],
    ["lane", s => { s.runs.delete(key); s.lanes.set(key, new Map([[run.stepId, run]])); }],
    ["stopping", () => { run.stopping = true; }],
    ["remote owner", s => { s.lanes.delete(key); s.live.set(key, new Map([["remote", { ...run }]])); }],
    ["stopped", s => s.live.delete(key)],
  ]) {
    for (const s of [live, oracle]) change(s);
    keys.mock.resetCalls();
    await check(label);
    assert.deepEqual([...new Set(keys.mock.calls.map(c => c.arguments[1]))], ["seed-3"], label);
  }
  assert.equal(scans.mock.callCount(), 0);
});

test("a stopped Task follows session use on another Task and rechecks resume availability", async t => {
  const { live, oracle, project, write, check } = fixture(t);
  const stopped = live.key(project, "paused"), owner = live.key(project, "seed-0");
  write("lines/paused.md", F.initialLine({ title:"Paused", status:"stopped",
    steps:[F.askStep({ words:"Wait" }), F.workStep({ who:"penecho" })] }));
  write("works/paused/work-1.md", work("Paused"));
  let available = true;
  for (const s of [live, oracle]) {
    s.agents.hasResumeSession = () => available;
    s.sessions[stopped] = { ":work:work-1":{ name:"penecho", agent:"penecho", id:"shared" } };
  }
  const canResume = entry => !!entry.state.lines.find(l => l.id === "paused").stations.find(s => s.id === "work-1").canContinue;
  assert.ok(canResume(await check("stopped")));
  for (const s of [live, oracle]) s.runs.set(owner, { stepId:"work-1", agent:"penecho", threadId:"shared", started:10 });
  assert.ok(!canResume(await check("busy session")));
  for (const s of [live, oracle]) s.runs.delete(owner);
  assert.ok(canResume(await check("free session")));
  available = false;
  assert.ok(!canResume(await check("resume unavailable")));
});

test("untrusted inventories, deletion, note conversion and explicit eviction recover through full keys", async t => {
  const { live, project, write, signal, check, fail } = fixture(t);
  await check("initial");
  const keys = t.mock.method(live.store, "besideCount");
  const all = async label => {
    await check(label);
    assert.ok(keys.mock.calls.some(c => c.arguments[1] === "seed-6"), label);
    keys.mock.resetCalls();
  };
  write("lines/seed-1.md", "# Note\n\nNo Task header.");
  await all("Task to note");
  write("lines/seed-1.md", task("back"));
  await all("note to Task");
  fs.unlinkSync(path.join(project.docsPath, "lines/seed-2.md"));
  signal("lines/seed-2.md");
  await all("deletion");
  assert.ok(!live.lineMemo.has(live.key(project, "seed-2")));
  write("lines/seed-0.md", task("unreported"), false);
  signal(null);
  await all("unnamed");
  write("lines/seed-3.md", task("newer"));
  await live.folderListAsync(project);
  write("lines/seed-4.md", task("another"));
  await all("intervening relist");
  live.lineMemo.delete(live.key(project, "seed-6"));
  live.changedState(project);
  await all("memo eviction");
  fail();
  await all("watch lost");
  live.changedState(project);
  await all("polling");
});

test("an overlapping write or run transition cannot publish a reusable mixed table", async t => {
  const { live, oracle, project, write, check, read } = fixture(t);
  await read();
  const key = live.key(project, "seed-6");
  let once = true;
  const build = live.makeStateAsync;
  live.makeStateAsync = async function (...args) {
    const made = await build.apply(this, args);
    if (once) {
      once = false;
      write("lines/seed-2.md", task("during read"));
      for (const s of [live, oracle]) s.runs.set(key, { agent:"fake", stepId:"work-1", started:9 });
    }
    return made;
  };
  write("lines/added.md", task("addition"));
  const entry = await check("overlap");
  assert.ok(entry.state.lines.some(l => l.id === "seed-2" && l.title === "during read"));
  assert.ok(entry.state.lines.some(l => l.id === "seed-6" && l.running));
  write("lines/seed-5.md", task("next"));
  await check("next read");
});

test("the Markdown deadline does not slide, and partial or interrupted reads cannot seed the table", async t => {
  const { createTaskSnapshotReader, snapshotOf } = require("../../modules/projects/task-snapshot.js");
  const { live, project, write } = fixture(t);
  const files = await live.folderListAsync(project);
  let now = 0, stamp = 1, names = [], interrupt = false, partial = false;
  const snapshot = createTaskSnapshotReader({
    read:async (...args) => {
      const scan = await live.store.scanAsync(...args);
      if (interrupt) stamp++;
      if (partial) scan.incomplete = true;
      return scan;
    },
    stamp:() => stamp, mark:() => stamp, changes:() => names, generation:() => 1, now:() => now, maxAge:10,
  });
  const read = () => snapshot(project, files, files);
  const start = await read();
  now = 8;
  stamp++;
  names = ["works/seed-3/work-1.md"];
  const incremental = await read();
  assert.equal(incremental.topics, start.topics);
  write("lines/seed-1.md", task("missed"), false);
  now = 11;
  names = [];
  const expired = await read();
  assert.equal(expired.topics.find(r => r.slug === "seed-1").title, "missed");
  assert.ok(!snapshotOf(expired).delta);
  stamp++;
  names = null;
  interrupt = true;
  assert.ok(!snapshotOf(await read()));
  interrupt = false;
  partial = true;
  assert.ok(!snapshotOf(await read()));
  partial = false;
  assert.ok(!snapshotOf(await read()).delta);
});

test("a relist can branch from a past inventory without sharing mutations or changing revision bytes", async t => {
  const { listSig } = require("../../modules/lines/service/state-inputs.js");
  const { live, project, read, write } = fixture(t);
  const first = (await read()).files;
  const relist = (before, slug, title) => {
    const path = "lines/" + slug + ".md";
    write(path, task(title), false);
    const files = live.store.relisted(project, before, [path]);
    assert.ok(files);
    assert.equal(listSig(files), listSig(files.slice()));
    return files;
  };
  const a = relist(first, "a", "a"), b = relist(first, "b", "b");
  assert.equal(a.at(-1).path, "lines/a.md");
  assert.equal(b.at(-1).path, "lines/b.md");
  assert.equal(a.length, first.length + 1);
  assert.equal(b.length, a.length);
  const both = relist(a, "b", "b");
  assert.equal(both.length, a.length + 1);
  assert.equal(relist(both, "b", "edit").length, both.length);
});

test("an external output can appear after its Work, change, then disappear", async t => {
  const { write, check, signal, project } = fixture(t);
  write("lines/report.md", withWork("report"));
  write("works/report/work-1.md", work("[Document](../../files/shared/result.pdf)"));
  const name = "files/shared/result.pdf";
  const linked = entry => entry.state.lines.find(l => l.id === "report").stations.flatMap(s => s.outputs || []).some(o => o.path === name);
  assert.ok(!linked(await check("missing link")));
  write(name, "first");
  assert.ok(linked(await check("late external output")));
  write(name, "second");
  assert.ok(linked(await check("changed external output")));
  fs.unlinkSync(path.join(project.docsPath, name));
  signal(name);
  assert.ok(!linked(await check("removed external output")));
});

test("sparse Git, score and assignment inputs are compared by value, including removal", async t => {
  const { live, oracle, project, write, check } = fixture(t);
  const scores = new Map(), assigned = new Map();
  for (const s of [live, oracle]) {
    s.orchestrator = { scoresByLine:() => scores, assignedByLine:() => assigned };
  }
  write("lines/rated.md", withWork("rated"));
  write("works/rated/work-1.md", work("Rated"));
  await check("empty inputs");
  const keys = t.mock.method(live.store, "besideCount");
  const gitKey = live.key(project, "seed-1");
  for (const s of [live, oracle]) s.gitCache.set(gitKey, { sig:"a", diff:{ add:3, del:0 } });
  scores.set("rated", [{ work:"work-1", score:2 }]);
  assigned.set("seed-4", new Set(["work-1"]));
  const changed = async (label, expected) => {
    live.changedState(project);
    await check(label);
    assert.deepEqual([...new Set(keys.mock.calls.map(c => c.arguments[1]))].sort(), expected);
    keys.mock.resetCalls();
  };
  await changed("new inputs", ["rated", "seed-1", "seed-4"]);
  scores.get("rated")[0].score = 4;
  await changed("in-place score", ["rated"]);
  for (const s of [live, oracle]) s.gitCache.delete(gitKey);
  assigned.clear();
  scores.clear();
  await changed("removed inputs", ["rated", "seed-1", "seed-4"]);
});

test("a summary-only reader can release its full state and still re-key one row", async t => {
  const { live, project, write } = fixture(t);
  await live.summaryOfAsync(project);
  assert.equal(live.states.get(project.id).state, null);
  const keys = t.mock.method(live.store, "besideCount");
  write("lines/next.md", task("next"));
  const next = await live.summaryOfAsync(project);
  assert.ok(next.lines.some(l => l.id === "next"));
  assert.deepEqual([...new Set(keys.mock.calls.map(c => c.arguments[1]))], ["next"]);
});

test("folder keys and file lookups stay equivalent across overlay compaction", async () => {
  const { prepareIndex, folderText } = require("../../modules/lines/service/task-index.js");
  const memo = new WeakMap(), tick = async () => {};
  let files = [{ path:"works/a/zero.md", size:1, mtime:0 }];
  await prepareIndex(memo, files, null, tick);
  const original = memo.get(files);
  let compacted = false;
  for (let i = 1; i < 180; i++) {
    const previous = files, at = i % 5 ? files.length : 0;
    files = previous.slice();
    files[at] = { path:at ? "works/a/" + i + ".md" : files[0].path, size:i, mtime:i };
    await prepareIndex(memo, files, { previous, positions:[at] }, tick);
    if (!memo.get(files).base) compacted = true;
    const authoritative = new WeakMap();
    await prepareIndex(authoritative, files, null, tick);
    assert.equal(folderText(memo.get(files), "a"), folderText(authoritative.get(files), "a"));
    for (const file of files) assert.equal(memo.get(files).fileMap.get(file.path), file);
  }
  assert.ok(compacted);
  assert.equal(original.fileMap.size, 1);
  assert.equal(original.fileMap.get("works/a/zero.md").mtime, 0);
});
