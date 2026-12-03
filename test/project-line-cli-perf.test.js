"use strict";
require("./helpers/safety.js");
// Regression & performance tests for PenEcho CLI server CPU, memory, and event-loop stall fixes:
// 1. ActivityLog.lastAtOf / hasStep avoid loading historical .activity.jsonl into RAM on orchestrator.sessions() and hasWorkProvenance().
// 2. refreshGit() throttles multi-codePath projects before running folderMatch(), and folderMatch() handles in-place codePaths updates.
// 3. memoryKey() tracks session mutations per project without JSON.stringify'ing every session on every poll.
// 4. Store default maxEntries leaves ample headroom above 20k files, and walkAsync() matches walk() while yielding to timers.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const { ActivityLog } = require("../src/server/project-lines/activity.js");
const { createAgents } = require("../src/server/project-lines/agents.js");
const { createOrchestrator } = require("../src/server/project-lines/orchestrator.js");
const { Service } = require("../src/server/project-lines/service.js");

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "penecho-cli-perf-")));
const closing = [];
after(async () => {
  for (const close of closing.reverse()) await close();
  fs.rmSync(temp, { recursive:true, force:true });
});

let seq = 0;
function makeService() {
  const n = ++seq;
  const dir = path.join(temp, `state-${n}`);
  const docsBase = path.join(temp, `docs-${n}`);
  fs.mkdirSync(dir, { recursive:true });
  fs.mkdirSync(docsBase, { recursive:true });
  const service = new Service({
    directory:dir,
    agents:createAgents({ env:{ PATH:"" } }),
    autoWatch:false,
    docsBase,
  });
  closing.push(() => service.close());
  return { service, dir, docsBase };
}

test("ActivityLog.lastAtOf and hasStep match load() without retaining historical logs in RAM", () => {
  const dir = path.join(temp, "activity-meta");
  const project = { id:"p1" };
  const writer = new ActivityLog(dir);
  const first = writer.add(project, "line-a", { kind:"tool", id:"t1", step:"work-1", verb:"Ran", target:"echo 1", state:"running", at:1000 });
  writer.add(project, "line-a", { kind:"say", step:"work-1", text:"Middle", at:2000 });
  writer.add(project, "line-a", { kind:"say", step:"work-2", text:"Final", at:3500 });
  // Patching an earlier row appends a line at EOF with smaller `i` and older `at`.
  // lastAtOf must still return rows.at(-1).at (3500), matching load().rows.at(-1).at.
  writer.patch(project, "line-a", first.id, { state:"done", output:"ok" }, "work-1");

  const reader = new ActivityLog(dir);
  assert.equal(reader.logs.size, 0);
  assert.equal(reader.lastAtOf(project, "line-a"), 3500, "lastAtOf returns rows.at(-1).at even when an earlier row was patched last");
  assert.equal(reader.seqOf(project, "line-a"), 4, "seqOf tracks highest seq across patches");
  assert.equal(reader.hasStep(project, "line-a", "work-1"), true);
  assert.equal(reader.hasStep(project, "line-a", "work-2"), true);
  assert.equal(reader.hasStep(project, "line-a", "work-99"), false);
  assert.equal(reader.logs.size, 0, "neither lastAtOf, seqOf, nor hasStep loads rows into activity.logs");

  // Exact equivalence with load()
  const loaded = reader.load(project, "line-a");
  assert.equal(loaded.rows.at(-1)?.at, 3500);
  assert.equal(reader.lastAtOf(project, "line-a"), 3500);
  assert.equal(reader.hasStep(project, "line-a", "work-2"), true);

  // Mutations after load update lastAtOf immediately
  reader.add(project, "line-a", { kind:"say", step:"work-3", text:"Live", at:4800 });
  assert.equal(reader.lastAtOf(project, "line-a"), 4800);
  assert.equal(reader.hasStep(project, "line-a", "work-3"), true);

  // forget clears cached metadata
  reader.forget(project, "line-a");
  assert.equal(reader.logs.size, 0);
  assert.equal(reader.lastAtOf(project, "line-a"), 4800);
  assert.equal(reader.logs.size, 0);
});

test("orchestrator.sessions() and service.hasWorkProvenance() do not load historical activity logs into RAM", () => {
  const { service, dir, docsBase } = makeService();
  const project = service.store.create({ name:"OrchMem", docsPath:path.join(docsBase, "OrchMem") });
  const writer = new ActivityLog(dir);
  for (let i = 1; i <= 5; i++) {
    const slug = `orch-line-${i}`;
    fs.writeFileSync(
      path.join(project.docsPath, `lines/${slug}.md`),
      `---\nid: PE-${i}\nstatus: done\nwho: "@claude"\norchestrator: yes\n---\n\n# Orch ${i}\n\n## Ask · 2026-11-29 10:00\n\nDo ${i}.\n\n## [x] Work 1 · @claude · 1 min\n\nDone ${i}.\n`,
    );
    writer.add(project, slug, { kind:"say", step:"work-1", text:`Step ${i}`, at:10000 + i * 100 });
  }
  const orchestrator = createOrchestrator({ service, directory:dir });
  closing.push(() => orchestrator.close?.());
  service.orchestrator = orchestrator;

  assert.equal(service.activity.logs.size, 0);
  const sessions = orchestrator.sessions(project);
  assert.equal(sessions.length, 5);
  assert.equal(sessions.find(s => s.line === "orch-line-3").lastActivityAt >= 10300, true);
  assert.equal(service.activity.logs.size, 0, "orchestrator.sessions() must not retain historical activity logs in RAM");

  assert.equal(service.hasWorkProvenance(project, "orch-line-2", "work-1"), true);
  assert.equal(service.hasWorkProvenance(project, "orch-line-2", "work-9"), false);
  assert.equal(service.activity.logs.size, 0, "hasWorkProvenance() must not retain historical activity logs in RAM");
});

test("refreshGit throttles multi-codePath projects before folderMatch, and folderMatch tracks codePaths changes", () => {
  const { service, docsBase } = makeService();
  const repoA = path.join(temp, "repo-a");
  const repoB = path.join(temp, "repo-b");
  const repoC = path.join(temp, "repo-c");
  fs.mkdirSync(repoA, { recursive:true });
  fs.mkdirSync(repoB, { recursive:true });
  fs.mkdirSync(repoC, { recursive:true });
  const project = service.store.create({ name:"MultiRepo", docsPath:path.join(docsBase, "MultiRepo"), codePath:repoA });
  project.codePaths = [repoA, repoB];

  // Build synthetic topics: 200 finished/unbranched + 2 active branched
  const topics = [];
  for (let i = 0; i < 200; i++) {
    topics.push({ slug:`done-${i}`, doc:{ status:"done", front:{ code:repoA, branch:"feat-old" } } });
  }
  topics.push({ slug:"active-a", doc:{ status:"working", front:{ code:repoA, branch:"feat-a" } } });
  topics.push({ slug:"active-b", doc:{ status:"working", front:{ code:repoB, branch:"feat-b" } } });

  let folderMatchCalls = 0;
  const origFolderMatch = service.folderMatch.bind(service);
  service.folderMatch = (...args) => { folderMatchCalls++; return origFolderMatch(...args); };

  // First call: only the 2 active branched topics should be matched across the 2 due repos (<= 4 calls, not 404).
  service.refreshGit(project, topics);
  assert.ok(folderMatchCalls <= 6, `expected <= 6 folderMatch calls on initial due refresh, got ${folderMatchCalls}`);

  // Subsequent polls within 2 s: 0 folderMatch calls!
  folderMatchCalls = 0;
  for (let i = 0; i < 10; i++) service.refreshGit(project, topics);
  assert.equal(folderMatchCalls, 0, "throttled refreshGit polls must do zero folderMatch calls");

  // In-place mutation of project.codePaths must still be seen immediately by folderMatch.
  assert.equal(service.folderMatch(project, path.join(repoC, "sub")), "");
  project.codePaths.push(repoC);
  assert.equal(service.folderMatch(project, path.join(repoC, "sub")), repoC);
});

test("memoryKey tracks session mutations per project without scanning every session", () => {
  const { service, docsBase } = makeService();
  const p1 = service.store.create({ name:"ProjOne", docsPath:path.join(docsBase, "ProjOne") });
  const p2 = service.store.create({ name:"ProjTwo", docsPath:path.join(docsBase, "ProjTwo") });

  const k1Before = service.memoryKey(p1);
  const k2Before = service.memoryKey(p2);

  // Direct test assignment on p1 changes p1's memoryKey immediately, not p2's.
  service.sessions[`${p1.id}/line-1`] = { claude:{ id:"s1", workId:"work-1" } };
  const k1AfterSet = service.memoryKey(p1);
  assert.notEqual(k1AfterSet, k1Before, "direct sessions[key] assignment updates project memoryKey");
  assert.equal(service.memoryKey(p2), k2Before, "project 1 session mutation does not invalidate project 2 memoryKey");

  // saveSessions (used for nested mutations like remember/forgetSession) updates memoryKey immediately.
  service.remember(p1, "line-1", "codex", "s2", "work", "");
  const k1AfterRemember = service.memoryKey(p1);
  assert.notEqual(k1AfterRemember, k1AfterSet, "remember() updates project memoryKey");
  assert.equal(service.memoryKey(p2), k2Before, "remember() on p1 leaves p2 memoryKey unchanged");

  // Deleting a key updates memoryKey immediately.
  delete service.sessions[`${p1.id}/line-1`];
  assert.notEqual(service.memoryKey(p1), k1AfterRemember, "delete sessions[key] updates project memoryKey");

  // Replacing service.sessions object still wraps and invalidates.
  const k2Mid = service.memoryKey(p2);
  service.sessions = { [`${p2.id}/line-2`]:{ claude:{ id:"s3" } } };
  assert.notEqual(service.memoryKey(p2), k2Mid, "replacing service.sessions updates memoryKey");
});

test("Store default maxEntries is raised above 20k and walkAsync matches walk while yielding", async () => {
  const { service, docsBase } = makeService();
  assert.ok(service.store.maxEntries >= 50000, `expected default maxEntries >= 50000, got ${service.store.maxEntries}`);

  const project = service.store.create({ name:"WalkAsync", docsPath:path.join(docsBase, "WalkAsync") });
  // Create 1,200 files across folders so walkAsync crosses multiple yield points.
  for (let d = 0; d < 12; d++) {
    const sub = path.join(project.docsPath, `files/dir-${d}`);
    fs.mkdirSync(sub, { recursive:true });
    for (let f = 0; f < 100; f++) {
      fs.writeFileSync(path.join(sub, `item-${f}.txt`), `v-${d}-${f}`);
    }
  }
  fs.writeFileSync(
    path.join(project.docsPath, "lines/sample.md"),
    "---\nid: W-1\nstatus: done\n---\n\n# Sample\n\n## Ask · 2026-11-29 10:00\n\nHi.\n",
  );

  const syncList = service.store.walk(project, { limit:Infinity, strict:true });
  let ticks = 0;
  const timer = setInterval(() => { ticks++; }, 1);
  let asyncList;
  try {
    asyncList = await service.store.walkAsync(project, { limit:Infinity, strict:true });
  } finally {
    clearInterval(timer);
  }
  assert.deepEqual(
    asyncList.map(f => [f.path, f.size, f.mtime, f.gen]),
    syncList.map(f => [f.path, f.size, f.mtime, f.gen]),
    "walkAsync must return the exact same file inventory as walk()",
  );
  assert.ok(ticks >= 1, `expected timer callbacks to interleave during walkAsync, got ${ticks}`);
});
