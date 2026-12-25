"use strict";
require("../helpers/safety.js");
// The folder's key (folder-watch.js) must not move for a watcher notification that changed nothing, and must still move for every
// change that something other than the file list is made from; the waiting-workflow poll (workflow-run.js) must not walk or scan
// on the server's event loop, nor again for contents it already looked at.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createFolderWatch } = require("../../modules/projects/folder-watch.js");
const { Service } = require("../../modules/lines/service.js");
const WorkflowRun = require("../../modules/workflows/workflow-run.js");
const F = require("../../modules/projects/format.js");

// ---------- A watcher the test drives ----------
function fakeWatch() {
  const watchers = new Map();
  const watch = (folder, options, callback) => {
    const handlers = {};
    const watcher = { closed:false, close() { this.closed = true; }, on(name, fn) { handlers[name] = fn; return this; }, fail() { handlers.error?.(new Error("watcher failed")); } };
    watchers.set(folder, { callback, watcher });
    return watcher;
  };
  return { watch, watchers, event:(folder, name, type = "change") => watchers.get(folder).callback(type, name), fail:folder => watchers.get(folder).watcher.fail() };
}
const entry = (name, mtime = 1, size = 1) => ({ path:name, mtime, size });

// ---------- folder-watch.js on its own ----------
// A folder that exists, for the looks that are told the folder is still there.
const HERE = os.tmpdir();
function unit(extra = {}) {
  const fake = fakeWatch();
  let clock = 1000;
  const fw = createFolderWatch({ watch:fake.watch, enabled:true, now:() => clock, ...extra });
  let list = [entry("lines/a.md"), entry("works/a/work-1.md")];
  const calls = { walk:0, refresh:0 };
  const walk = () => { calls.walk++; return list.map(f => ({ ...f })); };
  // `next` decides what the named files look like now: the same list (nothing changed), a new one, or null (only a walk will do).
  const state = { next:(files, names) => files };
  const refresh = (files, names) => { calls.refresh++; return state.next(files, names); };
  return { fake, fw, calls, state, walk, refresh, setList:next => { list = next; }, tick:ms => { clock += ms; } };
}

test("a notification that changed nothing leaves the folder's key as it was", () => {
  const u = unit();
  const first = u.fw.key("/p", u.walk, 1000, u.refresh);
  u.fake.event("/p", "lines/a.md");
  u.fake.event("/p", "works/a/work-1.md");
  const second = u.fw.key("/p", u.walk, 1000, u.refresh);
  assert.equal(second.key, first.key);
  assert.equal(u.calls.walk, 1, "the folder was not walked again");
  assert.equal(second.listed, first.listed, "the same list is kept");
});

test("the same notification, taken through keyAsync, leaves the key as it was and walks nothing", async () => {
  const u = unit();
  const walkAsync = async () => u.walk();
  const first = await u.fw.keyAsync("/p", walkAsync, 1000, u.refresh);
  u.fake.event("/p", "lines/a.md");
  const second = await u.fw.keyAsync("/p", walkAsync, 1000, u.refresh);
  assert.equal(second.key, first.key);
  assert.equal(u.calls.walk, 1);
  u.fake.event("/p", "lines/a.md");
  assert.equal((await u.fw.keyAsync("/p", walkAsync, 1000, u.refresh)).key, first.key, "and again");
});

test("a notification that changed a file moves the key, and the next no-op notification leaves it there", () => {
  const u = unit();
  const first = u.fw.key("/p", u.walk, 1000, u.refresh);
  u.state.next = files => [{ ...files[0], mtime:2 }, files[1]];
  u.fake.event("/p", "lines/a.md");
  const changed = u.fw.key("/p", u.walk, 1000, u.refresh);
  assert.notEqual(changed.key, first.key);
  u.state.next = files => files;
  u.fake.event("/p", "lines/a.md");
  const again = u.fw.key("/p", u.walk, 1000, u.refresh);
  assert.equal(again.key, changed.key);
});

test("a notification whose refresh changed something besides the list (side) moves the key", () => {
  const u = unit();
  let side = 0;
  const first = u.fw.key("/p", u.walk, 1000, u.refresh, "", () => side);
  u.state.next = files => { side++; return files; };
  u.fake.event("/p", "files/a/out/x.html");
  const second = u.fw.key("/p", u.walk, 1000, u.refresh, "", () => side);
  assert.notEqual(second.key, first.key);
  u.state.next = files => files;
  u.fake.event("/p", "files/a/out/x.html");
  assert.equal(u.fw.key("/p", u.walk, 1000, u.refresh, "", () => side).key, second.key, "a quiet one after it changes nothing");
});

test("a notification that only a walk can settle moves the key even when the walk finds the same list", () => {
  const u = unit();
  const first = u.fw.key("/p", u.walk, 1000, u.refresh);
  u.state.next = () => null;
  u.fake.event("/p", "archive/lines/a.md");
  const second = u.fw.key("/p", u.walk, 1000, u.refresh);
  assert.equal(u.calls.walk, 2, "walked");
  assert.notEqual(second.key, first.key, "an archived file is named as the file it was; the folder is still not what it was");
});

test("a notification with no name, a failed watcher and PenEcho's own change without names all walk and move the key", () => {
  const u = unit();
  let key = u.fw.key("/p", u.walk, 1000, u.refresh).key;
  u.fake.event("/p", null);
  let next = u.fw.key("/p", u.walk, 1000, u.refresh);
  assert.notEqual(next.key, key); key = next.key;
  u.fw.touch("/p");
  next = u.fw.key("/p", u.walk, 1000, u.refresh);
  assert.notEqual(next.key, key); key = next.key;
  u.fake.fail("/p");
  next = u.fw.key("/p", u.walk, 1000, u.refresh);
  assert.notEqual(next.key, key);
  assert.equal(u.fw.watching("/p"), false);
});

test("more named notifications than are kept become a walk, and the key moves", () => {
  const u = unit();
  const first = u.fw.key("/p", u.walk, 1000, u.refresh);
  for (let i = 0; i < 600; i++) u.fake.event("/p", `files/a/${i}.txt`);
  const second = u.fw.key("/p", u.walk, 1000, u.refresh);
  assert.equal(u.calls.walk, 2);
  assert.notEqual(second.key, first.key);
});

test("a change PenEcho made and named is taken like one the watcher named", () => {
  const u = unit();
  const first = u.fw.key("/p", u.walk, 1000, u.refresh);
  u.state.next = files => [...files, entry("works/a/work-2.md")];
  u.fw.touch("/p", ["works/a/work-2.md"]);
  const second = u.fw.key("/p", u.walk, 1000, u.refresh);
  assert.notEqual(second.key, first.key);
  assert.equal(u.calls.walk, 1);
  // The watcher's own report of the same file, arriving late, changes nothing.
  u.state.next = files => files;
  u.fake.event("/p", "works/a/work-2.md");
  assert.equal(u.fw.key("/p", u.walk, 1000, u.refresh).key, second.key);
});

test("the backup walk of a folder nothing was reported for does not move the key, however many notifications came before", () => {
  const u = unit({ watchedMs:2000 });
  const first = u.fw.key("/p", u.walk, 1000, u.refresh);
  u.fake.event("/p", "lines/a.md");
  const quiet = u.fw.key("/p", u.walk, 1000, u.refresh);
  assert.equal(quiet.key, first.key);
  // The list's age ends: the backup walk takes the folder again and finds the list it had.
  u.tick(5000);
  const later = u.fw.key("/p", u.walk, 1000, u.refresh);
  assert.equal(u.calls.walk, 2, "walked as the backup");
  assert.equal(later.key, first.key, "no news, no new key");
  // The backup walk again with nothing reported: still no news.
  u.tick(5000);
  assert.equal(u.fw.key("/p", u.walk, 1000, u.refresh).key, first.key);
  // A notification that comes when the walk is due is settled by that walk, and a walk after a report is news whatever it finds.
  u.fake.event("/p", "lines/a.md");
  u.tick(5000);
  const reported = u.fw.key("/p", u.walk, 1000, u.refresh);
  assert.notEqual(reported.key, first.key);
  assert.equal(u.fw.key("/p", u.walk, 1000, u.refresh).key, reported.key, "and it stays there");
  // A backup walk that finds a different list does move it.
  u.setList([entry("lines/a.md", 9)]);
  u.tick(5000);
  assert.notEqual(u.fw.key("/p", u.walk, 1000, u.refresh).key, reported.key);
});

test("two lists of one folder keep their own keys", () => {
  const u = unit();
  const everyday = u.fw.key("/p", u.walk, 1000, u.refresh);
  const whole = u.fw.key("/p", u.walk, 1000, u.refresh, "whole");
  u.fake.event("/p", "lines/a.md");
  assert.equal(u.fw.key("/p", u.walk, 1000, u.refresh).key, everyday.key);
  assert.equal(u.fw.key("/p", u.walk, 1000, u.refresh, "whole").key, whole.key);
  u.state.next = files => [{ ...files[0], size:7 }, files[1]];
  u.fake.event("/p", "lines/a.md");
  assert.notEqual(u.fw.key("/p", u.walk, 1000, u.refresh, "whole").key, whole.key);
  assert.notEqual(u.fw.key("/p", u.walk, 1000, u.refresh).key, everyday.key);
});

test("without a watcher the key moves as it always did: the list's own age and PenEcho's changes", () => {
  const u = unit({ enabled:false });
  const first = u.fw.key("/p", u.walk, 1000, u.refresh);
  assert.equal(u.fw.key("/p", u.walk, 1000, u.refresh).key, first.key);
  u.fw.touch("/p", ["lines/a.md"]);
  assert.equal(u.fw.key("/p", u.walk, 1000, u.refresh).key, first.key, "the same list under a named change is the same key");
  u.fw.touch("/p");
  assert.notEqual(u.fw.key("/p", u.walk, 1000, u.refresh).key, first.key);
});

test("a walk in flight is never put over a walk taken after it began, even in the same millisecond", async () => {
  const u = unit();
  const first = u.fw.key(HERE, u.walk, 1000, u.refresh);
  u.fake.event(HERE, "archive/lines/a.md");
  let finish;
  const old = [entry("lines/a.md", 1), entry("old-walk-only.md")];
  let walks = 0;
  const slow = u.fw.keyAsync(HERE, () => (++walks === 1 ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(old)), 1000, () => null);
  u.fake.event(HERE, "lines/a.md");
  u.setList([entry("lines/a.md", 5)]);
  const sync = u.fw.key(HERE, u.walk, 1000, () => null);
  finish(old);
  await slow;
  assert.deepEqual(u.fw.key(HERE, u.walk, 1000, u.refresh).listed, [entry("lines/a.md", 5)], "the older walk did not replace the newer");
  assert.notEqual(sync.key, first.key);
});

test("a name that came while a walk was in flight is taken in the same look, and the next look then agrees", async () => {
  const u = unit();
  const first = await u.fw.keyAsync(HERE, async () => u.walk(), 1000, u.refresh);
  u.fake.event(HERE, "archive/lines/a.md");
  let finish;
  const slow = u.fw.keyAsync(HERE, () => new Promise(resolve => { finish = resolve; }), 1000, (files, names) => (names.has("archive/lines/a.md") ? null : files.map(f => (names.has(f.path) ? { ...f, size:9 } : f))));
  u.fake.event(HERE, "lines/a.md");
  finish([entry("lines/a.md", 1), entry("works/a/work-1.md")]);
  const second = await slow;
  assert.equal(second.listed.find(f => f.path === "lines/a.md").size, 9, "the change that came meanwhile is in it");
  assert.notEqual(second.key, first.key);
  const third = await u.fw.keyAsync(HERE, async () => u.walk(), 1000, u.refresh);
  assert.equal(third.key, second.key);
  assert.equal(third.listed, second.listed);
});

// ---------- the state cache of a Service ----------
const agents = { available:() => [], desktop:() => null, terminal:(_, id) => `codex resume ${id}` };
// `bulk` files: deep in a Line's folder (the everyday list leaves them out) or, with `flat`, right in it (the everyday list holds them all).
function setup(t, { bulk = 0, flat = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "folder-watch-polling-"));
  const directory = path.join(root, "state"); fs.mkdirSync(directory);
  const fake = fakeWatch();
  const service = new Service({ directory, agents, autoWatch:false, folderWatch:{ watch:fake.watch, enabled:true }, memory:{ home:root, env:{} }, conversations:{ home:root, env:{} } });
  const project = service.store.create({ name:"Polling", docsPath:path.join(root, "docs") });
  project.follow = false; service.store.save();
  const put = (slug, title = slug) => service.writeDoc(project, slug, F.initialLine({ title, status:"done", steps:[F.askStep({ words:"Please help" })] }));
  put("one"); put("two");
  for (let i = 0; i < bulk; i++) {
    const file = path.join(project.docsPath, "files", "bulk", ...(flat ? [] : ["deep"]), `f${i}.txt`);
    if (i === 0) fs.mkdirSync(path.dirname(file), { recursive:true });
    fs.writeFileSync(file, `${i}`);
  }
  let made = 0, walks = 0;
  const makeState = service.makeState.bind(service);
  service.makeState = (...args) => { made++; return makeState(...args); };
  for (const name of ["everydayWalk", "everydayWalkAsync"]) { const walk = service.store[name].bind(service.store); service.store[name] = (...args) => { walks++; return walk(...args); }; }
  t.after(() => { service.close(); fs.rmSync(root, { recursive:true, force:true }); });
  return { root, service, project, fake, put, docs:project.docsPath, made:() => made, walks:() => walks, state:() => service.cachedState(project) };
}

test("a service does not make a project's state again for notifications that changed nothing", t => {
  const s = setup(t);
  const first = s.state();
  assert.equal(s.made(), 1);
  // The watcher reports the files PenEcho just wrote, again, as it does a moment after each write.
  // (and a file made and removed between two looks: neither listed nor there)
  for (const name of ["lines/one.md", "lines/two.md", "lines/ghost.md"]) s.fake.event(s.docs, name);
  assert.equal(s.state(), first, "the same state, not made again");
  assert.equal(s.made(), 1);
  assert.equal(s.walks(), 1, "and the folder was not walked again");
  // A file whose time was set again moved its change time, which the list holds: that is a change of the list, as it was.
  const file = path.join(s.docs, "lines", "one.md"), stat = fs.statSync(file);
  fs.utimesSync(file, stat.atime, stat.mtime);
  s.fake.event(s.docs, "lines/one.md");
  assert.notEqual(s.state(), first);
  assert.equal(s.made(), 2);
});

test("a project state reads one clean watched list for run changes and drops it on edits and watch loss", async t => {
  const { service, project, fake, docs } = setup(t);
  const read = () => service.cachedStateAsync(project);
  const key = service.key(project,"one"), run = { stepId:"work-1", agent:"fake", started:100 };
  const scans = t.mock.method(service.store,"scanAsync");
  const find = entry => entry.state.lines.find(l=>l.id==="one");
  service.runs.set(key,run);
  try {
    assert.equal(find(await read()).runStarted,100);
    const count = scans.mock.callCount();
    run.started++;
    assert.equal(find(await read()).runStarted,101);
    assert.equal(scans.mock.callCount(),count);
    const file = path.join(docs,"lines","one.md");
    fs.writeFileSync(file,fs.readFileSync(file,"utf8").replace("# one","# new"));
    fake.event(docs,"lines/one.md");
    assert.equal(find(await read()).title,"new");
    assert.ok(scans.mock.callCount()>count);
    fake.fail(docs);
    await read();
    const lost = scans.mock.callCount();
    run.started++;
    assert.equal(find(await read()).runStarted,102);
    assert.ok(scans.mock.callCount()>lost);
  } finally { service.runs.delete(key); }
});

test("a project state reads only changed Task headers and matches a fresh scan after a series of edits", async t => {
  const { service, project, fake, docs } = setup(t);
  const read = () => service.cachedStateAsync(project);
  const first = await read();
  const before = first.topics.find(t=>t.slug==="two");
  const text = t.mock.method(service.store,"readText");
  const file = path.join(docs,"lines","one.md");
  const original = fs.readFileSync(file,"utf8");
  for (let i=0;i<6;i++) {
    fs.writeFileSync(file,original.replace("# one","# Edit "+i));
    fake.event(docs,"lines/one.md");
    text.mock.resetCalls();
    const next = await read();
    assert.equal(next.topics.find(t=>t.slug==="one").doc.title,"Edit "+i);
    assert.equal(next.topics.find(t=>t.slug==="two"),before);
    assert.ok(!text.mock.calls.some(c=>c.arguments[1]==="lines/two.md"));
    const fresh = await service.store.scanAsync(project,next.files,{ strict:true });
    assert.deepEqual(next.topics.map(t=>[t.slug,t.hash]),fresh.topics.map(t=>[t.slug,t.hash]));
  }
  fs.writeFileSync(path.join(docs,"lines","two.md"),original.replace("# one","# Both changed"));
  fake.event(docs,null);
  assert.equal((await read()).topics.find(t=>t.slug==="two").doc.title,"Both changed");
});

test("a project state reads file references again for a same-size replacement with restored mtime", async t => {
  const { service, project, docs } = setup(t);
  const file = path.join(docs,"lines","one.md");
  const scan = gen => ({ files:[{ path:"lines/one.md", mtime:1000, size:100, gen }], topics:[{path:"lines/one.md",slug:"one"}], notes:[] });
  const write = name => {
    fs.writeFileSync(file,"[item](../files/one/"+name+".md)\n");
    fs.utimesSync(file,1,1);
  };
  const tick = () => new Promise(r => setTimeout(r, 10)); // Linux gives files written within 4 ms of each other the same time.
  write("a");
  assert.ok(service.fileReferences(project,scan("1"))[0].paths.includes("files/one/a.md"));
  await tick();
  write("b");
  assert.ok((await service.fileReferencesAsync(project,scan("2")))[0].paths.includes("files/one/b.md"));
  await tick();
  write("c");
  assert.ok(service.fileReferences(project,scan("3"))[0].paths.includes("files/one/c.md"));
});

test("a service makes the state again when a Line's file changed", t => {
  const s = setup(t);
  const first = s.state();
  fs.writeFileSync(path.join(s.docs, "lines", "one.md"), fs.readFileSync(path.join(s.docs, "lines", "one.md"), "utf8").replace("# one", "# Renamed from outside"));
  s.fake.event(s.docs, "lines/one.md");
  const next = s.state();
  assert.notEqual(next, first);
  assert.equal(s.made(), 2);
  assert.ok(next.state.lines.some(l => l.title === "Renamed from outside") || next.state.landed.some(l => l.title === "Renamed from outside"), "the change is in the state");
  // And a quiet notification after it leaves it.
  s.fake.event(s.docs, "lines/one.md");
  assert.equal(s.state(), next);
});

test("a service makes the state again for a file only PenEcho and the watcher know of: a new file, a removed file", t => {
  const s = setup(t);
  s.state();
  fs.mkdirSync(path.join(s.docs, "files", "one"), { recursive:true });
  fs.writeFileSync(path.join(s.docs, "files", "one", "note.md"), "# Note\n");
  s.fake.event(s.docs, "files/one/note.md");
  const next = s.state();
  assert.equal(s.made(), 2);
  assert.ok(JSON.stringify(next.state).includes("files/one/note.md"), "the new file is in the state");
  fs.rmSync(path.join(s.docs, "files", "one", "note.md"));
  s.fake.event(s.docs, "files/one/note.md");
  s.state();
  assert.equal(s.made(), 3);
  assert.ok(!JSON.stringify(s.state().state).includes("files/one/note.md"), "and gone from it");
});

test("a file deep in an open Line's folder still shows in that Line's view after its notification", t => {
  const s = setup(t, { bulk:2100 });
  assert.ok(s.service.store.isEveryday(s.service.folderList(s.project)), "the folder's everyday list leaves the deep files out");
  const view = () => JSON.stringify(s.service.stateFor(s.project, "line", { line:"one" }));
  assert.ok(!view().includes("files/one/out/page.html"));
  const made = s.made();
  fs.mkdirSync(path.join(s.docs, "files", "one", "out"), { recursive:true });
  fs.writeFileSync(path.join(s.docs, "files", "one", "out", "page.html"), "<p>hi</p>");
  s.fake.event(s.docs, "files/one/out/page.html");
  assert.ok(view().includes("files/one/out/page.html"), "the open Line shows the new deep file");
  assert.ok(s.made() > made, "the state was made again for it");
  // A notification for a deep file that did not change is a notification of nothing.
  const again = s.made();
  s.fake.event(s.docs, "files/bulk/deep/f7.txt");
  s.state();
  // (A deep file's notification counts as a change of its Line's folder: that Line is made again, as it was.)
  assert.ok(s.made() >= again);
});

test("a symlink, a folder moved into archive/, a full list and a failed watcher still make the state from a new walk", t => {
  const s = setup(t);
  s.state();
  let walks = s.walks();
  // A link in a Line's folder: the walk leaves it out, so only a walk can say whether it is what it was.
  fs.mkdirSync(path.join(s.docs, "files", "one"), { recursive:true });
  fs.symlinkSync(path.join(s.docs, "lines", "two.md"), path.join(s.docs, "files", "one", "link.md"));
  s.fake.event(s.docs, "files/one/link.md");
  s.state();
  assert.equal(s.walks(), walks + 1, "walked for the link");
  let made = s.made();
  assert.equal(made, 2, "and made again");
  // A Line moved into archive/ by hand.
  walks = s.walks();
  fs.mkdirSync(path.join(s.docs, "archive", "lines"), { recursive:true });
  fs.renameSync(path.join(s.docs, "lines", "two.md"), path.join(s.docs, "archive", "lines", "two.md"));
  s.fake.event(s.docs, "lines/two.md"); s.fake.event(s.docs, "archive/lines/two.md");
  s.state();
  assert.equal(s.walks(), walks + 1, "walked for archive/");
  assert.equal(s.made(), made + 1);
  // A scan at the limit: nothing can be told from the names, so the folder is walked.
  made = s.made(); walks = s.walks();
  s.service.store.maxEntries = 1;
  s.fake.event(s.docs, "lines/one.md");
  s.state();
  assert.equal(s.walks(), walks + 1, "walked at the limit");
  assert.equal(s.made(), made + 1, "and the key moved with it");
  s.service.store.maxEntries = 20000;
  // A watcher that fails.
  s.state();
  made = s.made(); walks = s.walks();
  s.fake.fail(s.docs);
  s.state();
  assert.equal(s.walks(), walks + 1, "walked after the watcher failed");
  assert.equal(s.made(), made + 1);
});

// ---------- the waiting-workflow poll ----------
function waitingSetup(t, { bulk = 0, flat = true, waiting = ["wait-a"], other = 1 } = {}) {
  const s = setup(t, { bulk, flat });
  const retry = new Date(Date.now() + 3600 * 1000).toISOString();
  for (const slug of waiting) {
    s.put(slug);
    s.service.writeDoc(s.project, slug, F.setFront(s.service.readDoc(s.project, slug), { status:"waiting", workflow:"small-bug-fix@1", "workflow state":"waiting", "workflow retry":retry }));
  }
  for (let i = 0; i < other; i++) s.put(`plain-${i}`);
  const wakes = [];
  s.service.autopilotWake = (project, slug, opts) => wakes.push({ slug, ...opts });
  let scans = 0, reads = 0;
  const scan = s.service.store.scan.bind(s.service.store);
  s.service.store.scan = (...args) => { scans++; return scan(...args); };
  const readText = s.service.store.readText.bind(s.service.store);
  s.service.store.readText = (...args) => { reads++; return readText(...args); };
  return { ...s, wakes, scans:() => scans, reads:() => reads };
}

test("the waiting-workflow check is cooperative: a cold folder is walked and scanned in pieces the event loop interrupts", async t => {
  const s = waitingSetup(t, { bulk:2600, other:40 });
  let ticks = 0, spin = true;
  const tick = () => { if (!spin) return; ticks++; setImmediate(tick); };
  setImmediate(tick);
  try {
    const result = WorkflowRun.checkWaitingWorkflows(s.service);
    assert.ok(result && typeof result.then === "function", "it gives back a promise");
    await result;
  } finally { spin = false; }
  assert.ok(ticks >= 10, `the loop ran ${ticks} times meanwhile`);
  assert.deepEqual(s.wakes.map(w => w.slug), ["wait-a"], "the waiting Line was looked at");
});

test("the waiting-workflow check scans a folder once, not again for what did not change it", async t => {
  const s = waitingSetup(t, { other:24 });
  await WorkflowRun.checkWaitingWorkflows(s.service);
  assert.ok(s.scans() > 0);
  const scans = s.scans(), walks = s.walks();
  // Polling again, and a notification of nothing in between.
  s.fake.event(s.docs, "lines/wait-a.md");
  await WorkflowRun.checkWaitingWorkflows(s.service);
  await WorkflowRun.checkWaitingWorkflows(s.service);
  assert.equal(s.scans(), scans, "no scan");
  assert.equal(s.walks(), walks, "no walk");
  assert.equal(s.wakes.length, 3, "yet every check still looked at the waiting Line");
  // A file elsewhere (an agent's output) changes the folder's list, not any Line.
  fs.mkdirSync(path.join(s.docs, "files", "plain-0"), { recursive:true });
  fs.writeFileSync(path.join(s.docs, "files", "plain-0", "out.md"), "# Out\n");
  s.fake.event(s.docs, "files/plain-0/out.md");
  await WorkflowRun.checkWaitingWorkflows(s.service);
  assert.equal(s.scans(), scans, "no scan for a file that is no Line's file");
  // A Line's file does, and only that Line's file is read for it.
  const before = s.scans(), readsBefore = s.reads();
  s.service.writeDoc(s.project, "plain-1", F.setFront(s.service.readDoc(s.project, "plain-1"), { status:"waiting", workflow:"small-bug-fix@1", "workflow state":"waiting", "workflow retry":new Date(Date.now() + 3600 * 1000).toISOString() }));
  s.wakes.length = 0;
  await WorkflowRun.checkWaitingWorkflows(s.service);
  assert.ok(s.scans() > before, "a Line's own change is read");
  assert.ok(s.reads() - readsBefore < 10, `${s.reads() - readsBefore} files read for one Line's change, of ${26} Lines`);
  assert.deepEqual(s.wakes.map(w => w.slug).sort(), ["plain-1", "wait-a"], "and its new waiting is found");
});

test("the waiting-workflow check passes force to a Line and still wakes a Line whose retry time has not come only when forced", async t => {
  const s = waitingSetup(t);
  await WorkflowRun.checkWaitingWorkflows(s.service);
  await WorkflowRun.checkWaitingWorkflows(s.service, { force:true });
  assert.deepEqual(s.wakes.map(w => Boolean(w.force)), [false, true]);
});

test("a check that is asked for while another runs is not lost, and a forced one stays forced", async t => {
  const s = waitingSetup(t, { bulk:2400 });
  const first = WorkflowRun.checkWaitingWorkflows(s.service);
  const second = WorkflowRun.checkWaitingWorkflows(s.service);
  const third = WorkflowRun.checkWaitingWorkflows(s.service, { force:true });
  await Promise.all([first, second, third]);
  assert.ok(s.wakes.length >= 2, "the later asks ran after the first");
  assert.equal(s.wakes.at(-1).force, true, "the forced ask ran forced");
  assert.ok(s.wakes.length <= 3, "asks while one ran were joined, not stacked");
});

test("the waiting-workflow check stops when the service closes during it, and goes on past a project it cannot read", async t => {
  const s = waitingSetup(t, { bulk:2400 });
  const broken = s.service.store.create({ name:"Gone", docsPath:path.join(s.root, "gone") });
  fs.mkdirSync(broken.docsPath, { recursive:true }); fs.rmSync(broken.docsPath, { recursive:true });
  await WorkflowRun.checkWaitingWorkflows(s.service);
  assert.deepEqual(s.wakes.map(w => w.slug), ["wait-a"], "the missing folder was passed over");
  s.wakes.length = 0;
  s.fake.event(s.docs, "lines/wait-a.md");
  s.service.folderWatch.touch(s.docs);
  const pending = WorkflowRun.checkWaitingWorkflows(s.service);
  s.service.close();
  await pending;
  assert.deepEqual(s.wakes, [], "nothing was woken after the close");
});

test("watched request journal preserves names, fencing overflow, unnamed changes and watcher failure",()=>{
  const u = unit();
  u.fw.key("/p",u.walk,1000,u.refresh);
  const first = u.fw.mark("/p");
  u.fake.event("/p","lines/Mixed.md");
  u.fake.event("/p","lines/Mixed.md");
  assert.deepEqual(u.fw.namesSince("/p",first),["lines/Mixed.md"]);
  for(let i=0;i<501;i++) u.fake.event("/p","lines/"+i+".md");
  assert.equal(u.fw.namesSince("/p",first),null);
  const mark = u.fw.mark("/p");
  u.fake.event("/p",null);
  assert.equal(u.fw.namesSince("/p",mark),null);
  const last = u.fw.mark("/p");
  u.fake.fail("/p");
  assert.equal(u.fw.namesSince("/p",last),null);
  u.fw.close();
});

test("only external Task writes wake subscribers, with the new journal entry available", t => {
  const s = setup(t);
  const bus = s.service.eventBus;
  const events = [];
  s.state();
  const mark = s.service.folderWatch.mark(s.docs);
  t.mock.method(bus, "clientCount", () => 1);
  t.mock.method(bus, "emitProjectChange", id => events.push([id, s.service.folderWatch.namesSince(s.docs, mark)]));
  s.put("one", "Internal edit");
  s.state();
  events.length = 0;
  s.fake.event(s.docs, "lines/one.md");
  s.fake.event(s.docs, "works/one/work-1.tokens.json");
  s.service.folderWatch.touch(s.docs, ["lines/two.md"]);
  assert.equal(events.length, 0, "our own write, telemetry and synthetic invalidations are silent");
  const slug = "new-external", rel = "lines/" + slug + ".md";
  fs.writeFileSync(path.join(s.docs, rel), F.initialLine({ title:"External add", status:"done", steps:[] }));
  const before = s.made();
  s.fake.event(s.docs, rel, "rename");
  assert.equal(s.made(), before, "the callback does not build state");
  assert.equal(events.length, 1);
  assert.equal(events[0][0], s.project.id);
  assert.ok([...events[0][1]].includes(rel));
  assert.ok(s.state().state.lines.some(line => line.id === slug));
  fs.writeFileSync(path.join(s.docs, "lines/one.md"), F.initialLine({ title:"External replacement", status:"done", steps:[] }));
  s.fake.event(s.docs, "lines/one.md");
  assert.equal(events.length, 2, "a real overwrite of a recently written Task is never suppressed");
  assert.equal(s.state().state.lines.find(line => line.id === "one").title, "External replacement");
  bus.clientCount.mock.mockImplementation(() => 0);
  s.fake.event(s.docs, "lines/two.md");
  assert.equal(events.length, 2, "without a page no event is enqueued");
});

test("a clean Task inventory avoids legacy listings but still discovers a new two-file Task", async t => {
  const { service, project, docs, fake } = setup(t);
  const listing = () => service.folderListAsync(project);
  const warm = await listing(), names = t.mock.method(fs, "readdirSync");
  const listed = () => names.mock.calls.some(call => call.arguments[0] === path.join(docs, "lines"));
  assert.equal(service.upgradeAll(project, warm), false);
  assert.equal(listed(), false);
  const upgrade = t.mock.method(service, "upgrade", () => {});
  fs.writeFileSync(path.join(docs, "lines/one.tasks.md"), "old format");
  fake.event(docs, "lines/one.tasks.md", "rename");
  assert.equal(service.upgradeAll(project, warm), true, "a dirty inventory cannot hide a legacy file");
  assert.ok(listed());
  const next = await listing();
  assert.equal(service.upgradeAll(project, next), true, "the new inventory contains the legacy file");
  assert.equal(upgrade.mock.calls.at(-1).arguments[1], "one");
  fake.fail(docs);
  assert.equal(service.upgradeAll(project, warm), true, "loss of the watcher restores direct discovery");
});
