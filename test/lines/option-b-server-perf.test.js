"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const F = require("../../modules/projects/format.js");
const L = require("../../modules/projects/layout.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { createProjectLines } = require("../../modules/lines/http.js");
const { ActivityLog } = require("../../modules/agents/activity.js");
const { AgentMemory } = require("../../modules/agents/agent-memory.js");
const { Store } = require("../../modules/projects/store.js");
const { newBundle } = require("../../modules/projects/canvas-file.js");
const Git = require("../../packages/platform/git.js");
const { computeProjectStats } = require("../../apps/web/lines/stats.js");

const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check, label, ms = 10000) {
  const start = Date.now();
  for (;;) {
    const val = await check();
    if (val) return val;
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${label}`);
    await wait(20);
  }
}

function makeTempRoot(t, prefix = "penecho-optb-p1-") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function makeFakeAgents(root, { delayMs = 20 } = {}) {
  const script = path.join(root, "fake-agent.js");
  fs.writeFileSync(script, `
const say = o => console.log(JSON.stringify(o));
let prompt = "";
process.stdin.on("data", d => prompt += d).on("end", () => {
  say({ type:"system", subtype:"init", session_id:"sess-" + Math.random().toString(36).slice(2) });
  setTimeout(() => {
    const text = "Done: " + (prompt.slice(0, 40).replace(/\\s+/g, " "));
    say({ type:"assistant", message:{ content:[{ type:"text", text }] } });
    say({ type:"result", subtype:"success", is_error:false, result:text });
    process.exit(0);
  }, ${Number(delayMs) || 20});
});
`);
  const one = id => ({
    name: id, mono: "Fk", color: "#2563eb", role: "Build",
    resolve: () => ({ command: process.execPath, prefixArgs: [script] }),
    command: launch => ({ command: launch.command, args: [...launch.prefixArgs] }),
  });
  return createAgents({ env: { PATH: "" }, extra: { fake: one("Fake"), other: one("Other") } });
}

async function createTestServer(t, { delayMs = 20, extraService = {} } = {}) {
  const root = makeTempRoot(t);
  const stateDir = path.join(root, "state");
  const docsDir = path.join(root, "docs");
  const browserFile = path.join(root, "browser.json");
  const prevBrowser = process.env.PENECHO_BROWSER_FILE;
  process.env.PENECHO_BROWSER_FILE = browserFile;
  t.after(() => {
    if (prevBrowser === undefined) delete process.env.PENECHO_BROWSER_FILE;
    else process.env.PENECHO_BROWSER_FILE = prevBrowser;
  });
  const agents = makeFakeAgents(root, { delayMs });
  const lines = createProjectLines({
    directory: stateDir,
    docsBase: path.join(root, "docs-base"),
    agents,
    serviceOptions: { autoWatch: false },
    authorizeRead: () => null,
    authorizeWrite: () => null,
    isThisComputer: () => true,
    readJson: req => new Promise((resolve, reject) => {
      let s = "";
      req.on("data", d => { s += d; }).on("end", () => {
        try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); }
      });
    }),
    send: (res, code, data) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    },
    ...extraService,
  });
  const { service, orchestrator } = lines;
  const project = service.store.create({ name: "PerfTest", docsPath: docsDir });
  const server = http.createServer((req, res) => lines.handle(req, res, new URL(req.url, "http://127.0.0.1")));
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.closeAllConnections?.(); server.close(); lines.close(); });
  const json = async (urlPath, opts = {}) => {
    const res = await fetch(`${baseUrl}${urlPath}`, opts);
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch {}
    return { status: res.status, text, body, bytes: Buffer.byteLength(text, "utf8") };
  };
  return { root, stateDir, docsDir, lines, service, orchestrator, project, server, baseUrl, json };
}

// 1x1 valid PNG buffer
const TINY_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489" +
  "0000000d49444154789c6360606060000000050001a5f645400000000049454e44ae426082",
  "hex"
);

// Assertion 1: Decoupling run.now & activity rows from memoryKey/makeState + GET /telemetry
test("1. run.now and activity appends keep memoryKey/makeState stable; /state?for=light&base returns same:true while /telemetry streams updates in <2KB", async t => {
  const { service, project, json } = await createTestServer(t);
  const { slug } = await service.createTopic(project, { text: "Build feature X", agent: "fake", start: false });
  const key = service.key(project, slug);
  const run = { stepId: "work-1", agent: "fake", now: "Reading files", started: Date.now(), heardAt: Date.now(), stopping: false, asking: null };
  service.runs.set(key, run);

  const initial = await json(`/api/lines/projects/${project.id}/state?for=light&full=${slug}`);
  assert.equal(initial.status, 200);
  const tag1 = initial.body.tag;
  assert.ok(tag1, "initial light state must return a tag");

  const memKey1 = service.memoryKey(project);
  let makeStateCalls = 0;
  const origMakeState = service.makeState.bind(service);
  const origMakeStateAsync = service.makeStateAsync.bind(service);
  service.makeState = (...args) => { makeStateCalls++; return origMakeState(...args); };
  service.makeStateAsync = (...args) => { makeStateCalls++; return origMakeStateAsync(...args); };

  // Poll telemetry baseline
  const tel1 = await json(`/api/lines/projects/${project.id}/telemetry?line=${encodeURIComponent(slug)}&after=0&tail=200`);
  assert.equal(tel1.status, 200);
  assert.equal(tel1.body.projectId, project.id);
  assert.equal(tel1.body.activeCount, 1);
  assert.equal(tel1.body.runs[0].now, "Reading files");
  assert.equal(tel1.body.line.slug, slug);
  assert.ok(tel1.bytes < 2048, `telemetry payload should be <2KB, got ${tel1.bytes}`);

  // Unchanged telemetry poll with since=seq returns same:true
  const telSame = await json(`/api/lines/projects/${project.id}/telemetry?since=${tel1.body.seq}&line=${encodeURIComponent(slug)}&after=${tel1.body.line.seq}`);
  assert.equal(telSame.status, 200);
  assert.equal(telSame.body.same, true);

  // Mutate run.now and append activity rows
  run.now = "Running unit tests";
  run.heardAt = Date.now() + 500;
  service.activity.add(project, slug, { kind: "tool", verb: "Ran", target: "npm test", state: "running", step: "work-1" });
  service.activity.add(project, slug, { kind: "say", text: "All tests green.", step: "work-1" });

  // memoryKey must NOT change, and makeState must NOT run!
  assert.equal(service.memoryKey(project), memKey1, "run.now and activity.add must not change memoryKey");

  const poll = await json(`/api/lines/projects/${project.id}/state?for=light&full=${slug}&base=${encodeURIComponent(tag1)}`);
  assert.equal(poll.status, 200);
  assert.equal(poll.body.same, true, "GET /state?for=light&base=<tag> must return same:true during ephemeral telemetry");
  assert.equal(makeStateCalls, 0, "makeState must not be called when only run.now/activity changed");

  // /telemetry MUST show updated now & activitySeq without calling makeState
  const tel2 = await json(`/api/lines/projects/${project.id}/telemetry?since=${tel1.body.seq}&line=${encodeURIComponent(slug)}&after=${tel1.body.line.seq}&tail=200`);
  assert.equal(tel2.status, 200);
  assert.notEqual(tel2.body.same, true);
  assert.ok(tel2.body.seq > tel1.body.seq);
  assert.equal(tel2.body.runs[0].now, "Running unit tests");
  assert.equal(tel2.body.runs[0].activitySeq, 2);
  assert.equal("saying" in tel2.body.runs[0], false, "nothing is sent for an agent that has said nothing");
  run.saying = "The loaf comes first.";
  service.bumpTelemetry(project.id, { slug });
  const tel3 = await json(`/api/lines/projects/${project.id}/telemetry?since=${tel2.body.seq}`);
  assert.equal(tel3.body.runs[0].saying, "The loaf comes first.");
  assert.equal(service.memoryKey(project), memKey1, "what an agent says must not change memoryKey either");
  assert.equal(tel2.body.line.rows.length, 2);
  assert.equal(tel2.body.line.seq, 2);
  assert.ok(tel2.bytes < 2048, `telemetry delta payload should be <2KB, got ${tel2.bytes}`);
  assert.equal(makeStateCalls, 0, "/telemetry must never trigger makeState");

  service.runs.delete(key);
});

// Assertion 2: PE-988 lifecycle transitions MUST still change memoryKey immediately
test("2. PE-988 lifecycle transitions (start, stop, ask, autopilotChoosing, end) change memoryKey immediately", async t => {
  const { service, project } = await createTestServer(t);
  const { slug } = await service.createTopic(project, { text: "Check lifecycle", agent: "fake", start: false });
  const key = service.key(project, slug);

  const kIdle = service.memoryKey(project);

  // Start a Work
  const run = { stepId: "work-1", agent: "fake", now: "Starting", started: Date.now(), stopping: false, reserved: false, asking: null, autopilotChoosing: false };
  service.runs.set(key, run);
  const kStarted = service.memoryKey(project);
  assert.notEqual(kStarted, kIdle, "starting a Work must change memoryKey");

  // autopilotChoosing transition
  run.autopilotChoosing = true;
  const kAuto = service.memoryKey(project);
  assert.notEqual(kAuto, kStarted, "autopilotChoosing transition must change memoryKey");

  // Asking a question
  run.asking = { id: "q1", kind: "tool", questions: [{ text: "Proceed?" }] };
  const kAsking = service.memoryKey(project);
  assert.notEqual(kAsking, kAuto, "asking a question must change memoryKey");

  // Stopping
  run.stopping = true;
  const kStopping = service.memoryKey(project);
  assert.notEqual(kStopping, kAsking, "stopping a Work must change memoryKey");

  // Ending (removing run)
  service.runs.delete(key);
  const kEnded = service.memoryKey(project);
  assert.notEqual(kEnded, kStopping, "ending a Work must change memoryKey");
});

// Assertion 3: 6-Project Warm State LRU
test("3. WARM_STATE_LRU keeps top 6 opened projects warm past KEEP_STATE_MS and evicts 7th idle project", async t => {
  const { root, service } = await createTestServer(t);
  const projects = [];
  for (let i = 0; i < 7; i++) {
    const p = service.store.create({ name: `Proj-${i}`, docsPath: path.join(root, `p-${i}`) });
    projects.push(p);
  }
  // Open all 7 projects in order 0..6 (so 1..6 are the 6 most recent, 0 is the oldest)
  const staleBase = Date.now() - 10 * 60_000;
  for (let i = 0; i < 7; i++) {
    service.cachedState(projects[i], { want: "state" });
    const entry = service.states.get(projects[i].id);
    assert.ok(entry?.state, `project ${i} state should be warm`);
    entry.wantedAt = staleBase + i * 1000; // all past KEEP_STATE_MS (2 min)
  }

  // Call summaryOf for all 7 projects
  for (const p of projects) service.summaryOf(p);

  // Top 6 most-recently-wanted (projects[1..6]) must stay warm!
  for (let i = 1; i < 7; i++) {
    assert.ok(service.states.get(projects[i].id)?.state, `top-6 project ${i} must stay warm`);
  }
  // 7th oldest project (projects[0]) must be evicted!
  assert.equal(service.states.get(projects[0].id)?.state, null, "7th idle project past KEEP_STATE_MS must be evicted");
});

// Assertion 4: Hardened PATCH /projects/:id with { opened: true }
test("4. PATCH /projects/:id with { opened: true } (with and without ?opened=1) updates lastOpenedAt without changed() or sync()", async t => {
  const { service, project, json } = await createTestServer(t);
  let changedCalls = 0, syncCalls = 0;
  const origChanged = service.changed.bind(service);
  const origSync = service.sync.bind(service);
  service.changed = (...args) => { changedCalls++; return origChanged(...args); };
  service.sync = (...args) => { syncCalls++; return origSync(...args); };

  const before = project.lastOpenedAt;
  await wait(15);

  // Without ?opened=1
  const r1 = await json(`/api/lines/projects/${project.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ opened: true }),
  });
  assert.equal(r1.status, 200);
  assert.deepEqual(r1.body, { ok: true });
  assert.ok(project.lastOpenedAt > before, "lastOpenedAt should advance without ?opened=1");
  assert.equal(changedCalls, 0, "PATCH { opened: true } without ?opened=1 must not call service.changed()");
  assert.equal(syncCalls, 0, "PATCH { opened: true } without ?opened=1 must not call service.sync()");

  const mid = project.lastOpenedAt;
  await wait(15);

  // With ?opened=1
  const r2 = await json(`/api/lines/projects/${project.id}?opened=1`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ opened: true }),
  });
  assert.equal(r2.status, 200);
  assert.ok(project.lastOpenedAt > mid, "lastOpenedAt should advance with ?opened=1");
  assert.equal(changedCalls, 0, "PATCH { opened: true }?opened=1 must not call service.changed()");
  assert.equal(syncCalls, 0, "PATCH { opened: true }?opened=1 must not call service.sync()");
});

// Assertion 5: Fast cached /memory (projectFiles + AgentMemory mtime/size cache)
test("5. GET /memory uses folderList+trust, caches branch diffs by tip, and caches AgentMemory notes by mtime/size", async t => {
  const root = makeTempRoot(t, "penecho-optb-mem-");
  const claudeHome = path.join(root, ".claude");
  const codexHome = path.join(root, ".codex");
  const codeDir = path.join(root, "repo");
  fs.mkdirSync(codeDir, { recursive: true });
  spawnSync("git", ["init", "-b", "main"], { cwd: codeDir });
  spawnSync("git", ["config", "user.email", "t@example.com"], { cwd: codeDir });
  spawnSync("git", ["config", "user.name", "Test"], { cwd: codeDir });
  fs.writeFileSync(path.join(codeDir, "README.md"), "# Root\n");
  spawnSync("git", ["add", "."], { cwd: codeDir });
  spawnSync("git", ["commit", "-m", "init"], { cwd: codeDir });
  spawnSync("git", ["checkout", "-b", "feat/docs"], { cwd: codeDir });
  fs.writeFileSync(path.join(codeDir, "GUIDE.md"), "# Guide\n");
  spawnSync("git", ["add", "."], { cwd: codeDir });
  spawnSync("git", ["commit", "-m", "guide"], { cwd: codeDir });
  spawnSync("git", ["checkout", "main"], { cwd: codeDir });

  // Test AgentMemory mtime/size cache directly
  const { encodeFolder } = require("../../modules/agents/conversations.js");
  const claudeMemDir = path.join(claudeHome, "projects", encodeFolder(codeDir), "memory");
  fs.mkdirSync(claudeMemDir, { recursive: true });
  const claudeNote = path.join(claudeMemDir, "tip.md");
  fs.writeFileSync(claudeNote, "---\nname: Tip\ndescription: First\n---\nHello v1\n");
  const codexMemFile = path.join(codexHome, "memories", "MEMORY.md");
  fs.mkdirSync(path.dirname(codexMemFile), { recursive: true });
  fs.writeFileSync(codexMemFile, `# Task Group: Repo Tips\napplies_to: ${codeDir}\nscope: testing\nBody v1\n`);

  const am = new AgentMemory({ env: { CLAUDE_CONFIG_DIR: claudeHome, CODEX_HOME: codexHome } });
  let reads = 0;
  const origRead = fs.readFileSync;
  fs.readFileSync = function (file, ...rest) {
    if (String(file) === claudeNote || String(file) === codexMemFile) reads++;
    return origRead.call(this, file, ...rest);
  };
  t.after(() => { fs.readFileSync = origRead; });

  const first = am.list([codeDir]);
  assert.equal(first.length, 2);
  const readsAfterFirst = reads;
  assert.ok(readsAfterFirst >= 2, "initial load reads both memory files");

  // Second call must hit cache (0 extra file reads)
  const second = am.list([codeDir]);
  assert.equal(reads, readsAfterFirst, "cached AgentMemory.list must not re-read unchanged files");
  assert.deepEqual(second, first);

  // Modify claudeNote & codexMemFile -> must invalidate and refresh
  await wait(20);
  fs.writeFileSync(claudeNote, "---\nname: Tip\ndescription: Second version updated\n---\nHello v2 longer\n");
  fs.writeFileSync(codexMemFile, `# Task Group: Repo Tips\napplies_to: ${codeDir}\nscope: testing-v2\nBody v2 longer\n`);
  const third = am.list([codeDir]);
  assert.ok(reads > readsAfterFirst, "modified file mtime/size must invalidate cache");
  assert.equal(third.find(g => g.agent === "claude").rows[0].about, "Second version updated");
  assert.equal(third.find(g => g.agent === "codex").rows[0].about, "testing-v2");

  // Now test service.projectFiles branch diff cache + folderList/trust
  fs.readFileSync = origRead;
  const { service, project } = await createTestServer(t);
  service.store.update(project.id, { codePath: codeDir });
  const { slug } = await service.createTopic(project, { text: "Doc branch", agent: "fake", start: false, chosen: { branch: "feat/docs" } });
  service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { branch: "feat/docs", base: "main" }));

  let scanCalls = 0, trustedScans = 0, diffCalls = 0;
  const origScan = service.store.scan.bind(service.store);
  service.store.scan = (p, list, opts) => {
    scanCalls++;
    if (Array.isArray(list) && opts?.trust === true) trustedScans++;
    return origScan(p, list, opts);
  };
  const origChanged = Git.changedPaths;
  Git.changedPaths = async (...args) => { diffCalls++; return origChanged(...args); };
  t.after(() => { Git.changedPaths = origChanged; });

  const files1 = await service.projectFiles(project, { local: true });
  assert.ok(files1.some(f => f.path === "GUIDE.md" && f.branch === "feat/docs"));
  assert.equal(trustedScans, scanCalls, "projectFiles must call store.scan with folderList + { trust: true }");
  assert.equal(diffCalls, 1);

  // Second call on same branch tips must hit projectFilesDiffCache (0 new Git.changedPaths calls)
  const files2 = await service.projectFiles(project, { local: true });
  assert.equal(diffCalls, 1, "unchanged branch tips must reuse projectFilesDiffCache");
  assert.deepEqual(files2, files1);
});

// Assertion 6: writeCanvas runs fitPicture pre-write, skips fitSoon, returns pictureMtime + pictureSize
test("6. writeCanvas runs fitPicture before disk write, skips fitSoon, and returns pictureMtime + pictureSize", async t => {
  const { service, project } = await createTestServer(t);
  let fitSoonCalls = 0;
  service.fitSoon = () => { fitSoonCalls++; };

  const sourcePath = "files/canvases/sketch.penecho.json";
  const bundle = newBundle("Sketch");
  const pngDataUrl = `data:image/png;base64,${TINY_PNG.toString("base64")}`;

  const result = await service.writeCanvas(project, sourcePath, { source: bundle, png: pngDataUrl });
  assert.equal(fitSoonCalls, 0, "writeCanvas must not call post-write fitSoon");
  assert.equal(typeof result.pictureMtime, "number", "writeCanvas must return pictureMtime");
  assert.ok(result.pictureMtime > 0);
  assert.equal(typeof result.pictureSize, "number", "writeCanvas must return pictureSize");
  assert.ok(result.pictureSize > 0);

  const picFull = service.store.resolve(project, result.picture);
  const stat = fs.statSync(picFull);
  assert.equal(result.pictureMtime, Math.round(stat.mtimeMs));
  assert.equal(result.pictureSize, stat.size);
});

// Assertion 7: Paginated activity tail + idle ActivityLog LRU eviction
test("7. GET /topics/:slug/activity?after=0&tail=200 returns last 200 rows + total/truncated; LRU evicts idle logs > 24", async t => {
  const { service, project, json } = await createTestServer(t);
  const { slug } = await service.createTopic(project, { text: "Busy line", agent: "fake", start: false });
  for (let i = 1; i <= 500; i++) {
    service.activity.add(project, slug, { kind: "note", text: `Step ${i}`, step: "work-1" });
  }

  const tailRes = await json(`/api/lines/projects/${project.id}/topics/${slug}/activity?after=0&tail=200`);
  assert.equal(tailRes.status, 200);
  assert.equal(tailRes.body.rows.length, 200);
  assert.equal(tailRes.body.total, 500);
  assert.equal(tailRes.body.truncated, true);
  assert.equal(tailRes.body.rows[0].text, "Step 301");
  assert.equal(tailRes.body.rows[199].text, "Step 500");
  assert.equal(tailRes.body.seq, 500);

  // Incremental ?after=<seq> still returns only new rows
  service.activity.add(project, slug, { kind: "note", text: "Step 501", step: "work-1" });
  const incRes = await json(`/api/lines/projects/${project.id}/topics/${slug}/activity?after=500&tail=200`);
  assert.equal(incRes.status, 200);
  assert.equal(incRes.body.rows.length, 1);
  assert.equal(incRes.body.rows[0].text, "Step 501");
  assert.equal(incRes.body.truncated, false);
  assert.equal(incRes.body.total, 501);

  // LRU eviction over 24 idle logs preserves seqs & lastAts
  const tmpDir = makeTempRoot(t, "penecho-optb-act-");
  const act = new ActivityLog(tmpDir, { isActive: k => k === "p1/active-line" });
  const fakeProj = { id: "p1" };
  act.add(fakeProj, "active-line", { kind: "note", text: "Active" });
  for (let i = 0; i < 30; i++) {
    act.add(fakeProj, `idle-${i}`, { kind: "note", text: `Idle ${i}` });
  }
  assert.ok(act.logs.size <= 24, `expected <=24 loaded logs, got ${act.logs.size}`);
  assert.ok(act.logs.has("p1/active-line"), "active log must never be evicted");
  assert.equal(act.seqs.get("p1/idle-0"), 1, "evicted idle log must preserve seqs");
  assert.ok(act.lastAts.get("p1/idle-0") > 0, "evicted idle log must preserve lastAts");
});

// Assertion 8: O(1) requestId Map, fast-ack New Line, debounced nextId save, memoized orchestrator.stats
test("8. O(1) requestId replay/409, fast-ack POST /topics, debounced nextId saveSoon, and memoized orchestrator.stats", async t => {
  const { root, service, orchestrator, project, json } = await createTestServer(t, { delayMs: 250 });
  const fast = service.presets.add({ name: "Fast", agent: "fake", autoAssign: true });

  // 8a. O(1) requestId replay & 409 conflict without rescanning all lines
  const reqId = crypto.randomUUID();
  const saved = await orchestrator.start(project, { goal: "Run job once", preset: fast.id, requestId: reqId }, { deferred: true });
  let fullScans = 0;
  const origScanLinesAsync = service.store.scanLinesAsync.bind(service.store);
  const origScan = service.store.scan.bind(service.store);
  service.store.scanLinesAsync = async (...args) => { fullScans++; return origScanLinesAsync(...args); };
  service.store.scan = (...args) => { fullScans++; return origScan(...args); };

  const replay = await orchestrator.start(project, { goal: "Run job once", preset: fast.id, requestId: reqId }, { deferred: true });
  assert.equal(replay.line, saved.line);
  assert.equal(fullScans, 0, "duplicate requestId replay must use O(1) requestId Map without scanning all lines");

  await assert.rejects(
    orchestrator.start(project, { goal: "Different job", preset: fast.id, requestId: reqId }, { deferred: true }),
    { code: "CONFLICT" }
  );
  assert.equal(fullScans, 0, "requestId 409 conflict must use O(1) requestId Map without scanning all lines");
  service.store.scanLinesAsync = origScanLinesAsync;
  service.store.scan = origScan;

  // 8b. Fast-ack POST /topics resolves while launchWork is still starting asynchronously
  let releaseLaunch;
  const launchGate = new Promise(resolve => { releaseLaunch = resolve; });
  const origLaunchWork = service.launchWork.bind(service);
  let launchEntered = false;
  service.launchWork = async (...args) => {
    launchEntered = true;
    await launchGate;
    return origLaunchWork(...args);
  };
  const createRes = await json(`/api/lines/projects/${project.id}/topics`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "Fast ack topic", agent: "fake", start: true }),
  });
  assert.equal(createRes.status, 200, "POST /topics must fast-ack before launchWork completes");
  assert.ok(createRes.body.slug);
  assert.ok(service.store.exists(project, L.linePath(createRes.body.slug)), "Line .md must be persisted on disk before fast-ack");
  assert.ok([...service.startingWorks.keys()].some(k => k.includes(createRes.body.slug)), "startingWorks must hold reservation before fast-ack");
  releaseLaunch();
  await until(() => launchEntered && !service.runs.size && !service.startingWorks.size && F.parseLine(service.readDoc(project, createRes.body.slug)).status === "done", "fast-ack line finishes");
  service.launchWork = origLaunchWork;

  // 8c. Debounced store.saveSoon() for nextId(project), flushed on save() and close()
  const storeDir = path.join(root, "store-debounce");
  const st = new Store({ directory: storeDir, docsBase: path.join(root, "store-docs"), reconcile: false });
  const sp = st.create({ name: "Debounce", docsPath: path.join(root, "debounce-docs") });
  let saveCalls = 0;
  const origSave = st.save.bind(st);
  st.save = () => { saveCalls++; return origSave(); };
  st.nextId(sp);
  st.nextId(sp);
  st.nextId(sp);
  assert.equal(saveCalls, 0, "nextId must debounce saves via saveSoon()");
  st.flush();
  assert.equal(saveCalls, 1, "flush() must write once for all batched nextId calls");

  // 8d. Memoized orchestrator.stats() & agentRecord()
  const s1 = orchestrator.stats(project, { kind: "", days: 30 });
  const s2 = orchestrator.stats(project, { kind: "", days: 30 });
  assert.equal(s2, s1, "orchestrator.stats must return memoized result on unchanged rev + recordsVersion");
  const ar1 = orchestrator.agentRecord(project);
  const ar2 = orchestrator.agentRecord(project);
  assert.equal(ar2, ar1, "orchestrator.agentRecord must return memoized result on unchanged rev + recordsVersion");

  // Changing prices invalidates cache
  orchestrator.setPrice({ model: "fake-model-1", input: 1, output: 2 });
  const s3 = orchestrator.stats(project, { kind: "", days: 30 });
  assert.notEqual(s3, s1, "price change must invalidate orchestrator.stats cache");
});

// Assertion 9: GET /shelf pagination, counts, filtering, stacking, and by=kind sections
test("9. GET /shelf?limit=120 returns paginated <=120 items, accurate counts, filter/sort/stack/sections matching files.js", async t => {
  const { service, project, json } = await createTestServer(t);
  const { slug } = await service.createTopic(project, { text: "Shelf test line", agent: "fake", start: false });

  // Create 135 files: 125 pictures (same line/day -> stacks when kind=all, unstacked when kind=picture), 5 pages, 3 documents, 2 canvases
  for (let i = 0; i < 125; i++) {
    service.store.writeBytes(project, `files/${slug}/pic-${String(i).padStart(3, "0")}.png`, TINY_PNG);
  }
  for (let i = 0; i < 5; i++) {
    service.store.writeBytes(project, `files/${slug}/page-${i}.html`, Buffer.from(`<html><body>Page ${i}</body></html>`));
  }
  for (let i = 0; i < 3; i++) {
    service.store.writeText(project, `files/${slug}/doc-${i}.md`, `# Doc ${i}\nHello`);
  }
  for (let i = 0; i < 2; i++) {
    await service.writeCanvas(project, `files/canvases/board-${i}.penecho.json`, {
      source: newBundle(`Board ${i}`),
      png: `data:image/png;base64,${TINY_PNG.toString("base64")}`,
    });
  }

  // Unstacked picture filter -> 125 pictures paginated by limit=120
  const page1 = await json(`/api/lines/projects/${project.id}/shelf?kind=picture&offset=0&limit=120`);
  assert.equal(page1.status, 200);
  assert.equal(page1.body.items.length, 120);
  assert.equal(page1.body.shownTotal, 125);
  assert.equal(page1.body.hasMore, true);
  assert.equal(page1.body.counts.picture, 125);
  assert.equal(page1.body.counts.page, 5);
  assert.equal(page1.body.counts.document, 3);
  assert.equal(page1.body.counts.canvas, 2);
  assert.equal(page1.body.counts.all, 135);
  assert.ok(typeof page1.body.items[0].lineTitle === "string", "shelf items must include lineTitle");

  const page2 = await json(`/api/lines/projects/${project.id}/shelf?kind=picture&offset=120&limit=120`);
  assert.equal(page2.status, 200);
  assert.equal(page2.body.items.length, 5);
  assert.equal(page2.body.hasMore, false);

  // Stacking on kind=all collapses the 125 same-line same-day pictures into 1 stack item
  const allStacked = await json(`/api/lines/projects/${project.id}/shelf?kind=all&stack=1&limit=120`);
  assert.equal(allStacked.status, 200);
  const picStack = allStacked.body.items.find(it => Array.isArray(it.items) && it.kind === "picture");
  assert.ok(picStack, "kind=all&stack=1 must stack same-line same-day pictures");
  assert.equal(picStack.items.length, 125);

  // by=kind returns sections
  const byKind = await json(`/api/lines/projects/${project.id}/shelf?kind=all&by=kind`);
  assert.equal(byKind.status, 200);
  assert.ok(Array.isArray(byKind.body.sections) && byKind.body.sections.length >= 4);
  assert.ok(byKind.body.sections.some(s => s.group === "canvas" && s.totalCount === 2));
});

// Assertion 10: GET /statistics matches computeProjectStats in <50 KB and caches on rev
test("10. GET /statistics?period=30d&agent=all matches computeProjectStats in <50KB and caches on rev", async t => {
  const { service, orchestrator, project, json } = await createTestServer(t);
  orchestrator.setPrice({ model: "claude-sonnet-4-6", input: 3, output: 15, cached: 0.3 });

  // Create several lines with completed and rated Works
  for (let i = 0; i < 6; i++) {
    const agent = i % 2 === 0 ? "claude" : "codex";
    const { slug } = await service.createTopic(project, { text: `Task ${i}`, agent, start: false });
    const md = service.readDoc(project, slug);
    let workId = "";
    const nowLabel = F.nowLabel();
    const updated = F.setFront(F.updateSteps(md, steps => {
      const w = steps.find(F.AGENT_LIKE);
      if (w) {
        workId = w.id;
        w.when = nowLabel;
        F.closeStep(w, { slug, took: `${i + 2} min`, summary: `Finished ${i}`, hasDetail: true, done: true });
      }
    }), { status: i < 4 ? "done" : "working" });
    service.writeDoc(project, slug, updated);
    const detailRel = F.detailPath(slug, workId);
    const ratingFront = i === 0 ? "rating: good\nrating note: Great job\n" : i === 1 ? "rating: bad\nrating note: Missed edge case\n" : "";
    service.store.writeText(project, detailRel, `---\nagent: ${agent}\nmodel: claude-sonnet-4-6\nstarted: ${nowLabel}\nfinished: ${nowLabel}\n${ratingFront}---\n\nDone task ${i}\n`);
    service.store.writeText(project, detailRel.replace(/\.md$/, ".tokens.json"), JSON.stringify({
      inputTokens: 10000, outputTokens: 2000, cacheReadInputTokens: 4000, requestModel: "claude-sonnet-4-6",
    }));
  }

  const res = await json(`/api/lines/projects/${project.id}/statistics?period=30d&agent=all`);
  assert.equal(res.status, 200);
  assert.ok(res.bytes < 50 * 1024, `GET /statistics payload should be <50KB, got ${res.bytes}`);

  const fullState = await service.cachedStateAsync(project);
  const expected = computeProjectStats(fullState.state, { period: "30d", agent: "all", prices: orchestrator.prices() });

  assert.equal(res.body.rev, fullState.state.rev);
  assert.equal(res.body.totals.good, 1);
  assert.equal(res.body.totals.bad, 1);
  // The server also reports M15, which the legacy browser calculator omits.
  assert.deepEqual(res.body.totals, {
    ...expected.totals,
    experience:{ method:"7.0", n:0, fellShort:0, kept:0, moved:0, average:70 },
  });
  assert.equal(res.body.agents.length, expected.agents.length);
  for (const expAgent of expected.agents) {
    const gotAgent = res.body.agents.find(a => a.id === expAgent.id);
    assert.ok(gotAgent, `missing agent ${expAgent.id}`);
    assert.equal(gotAgent.works, expAgent.works);
    assert.equal(gotAgent.done, expAgent.done);
    assert.equal(gotAgent.good, expAgent.good);
    assert.equal(gotAgent.bad, expAgent.bad);
    assert.equal(gotAgent.tokens, expAgent.tokens);
    assert.equal(gotAgent.share, expAgent.share);
  }
  assert.deepEqual(res.body.breakdown, expected.breakdown);
  assert.equal(res.body.toRateTotal, expected.toRate.length);
  assert.equal(res.body.toRate.length, expected.toRate.length);
  assert.equal(res.body.days.length, expected.days.length);
  assert.equal(res.body.lineCount, expected.lines.length);
  assert.equal(res.body.openLines, expected.openLines);
  assert.equal(res.body.hasAnyRatings, true);

  // Verify memoization on unchanged rev
  const view1 = await service.statisticsView(project, { period: "30d", agent: "all" });
  const view2 = await service.statisticsView(project, { period: "30d", agent: "all" });
  assert.equal(view2, view1, "statisticsView must return memoized object on unchanged rev");
});

// Finding 1 Proof: 10 real running agent child processes emitting live token usage + progress every 250ms
test("11. 10 real running agent child processes: steady-state /state?for=light&base returns same:true with 0 makeState rebuilds, /telemetry shows live progress+tokens, finish invalidates immediately and flushes canonical .tokens.json", async t => {
  const root = makeTempRoot(t, "penecho-optb-10agents-");
  const stateDir = path.join(root, "state");
  const docsDir = path.join(root, "docs");
  const signalDir = path.join(root, "signals");
  fs.mkdirSync(signalDir, { recursive: true });

  const browserFile = path.join(root, "browser.json");
  const prevBrowser = process.env.PENECHO_BROWSER_FILE;
  process.env.PENECHO_BROWSER_FILE = browserFile;
  t.after(() => {
    if (prevBrowser === undefined) delete process.env.PENECHO_BROWSER_FILE;
    else process.env.PENECHO_BROWSER_FILE = prevBrowser;
  });

  // Real streaming fake-agent child script emitting Claude JSON init, periodic tool_use + token usage every 250ms,
  // and exiting cleanly once its signal file appears (or on SIGTERM).
  const script = path.join(root, "streaming-agent.js");
  fs.writeFileSync(script, `
const fs = require("node:fs");
const path = require("node:path");
const say = o => process.stdout.write(JSON.stringify(o) + "\\n");
const signalDir = ${JSON.stringify(signalDir)};
const lineSlug = process.env.PENECHO_LINE || "unknown";
const doneFile = path.join(signalDir, lineSlug + ".done");
let prompt = "";
process.stdin.on("data", d => { prompt += d; }).on("end", () => {
  say({ type: "system", subtype: "init", session_id: "sess-" + lineSlug, model: "claude-sonnet-4-6" });
  let tick = 0;
  const emit = () => {
    tick++;
    if (fs.existsSync(doneFile)) {
      say({
        type: "assistant",
        message: {
          id: "msg-" + lineSlug + "-final",
          model: "claude-sonnet-4-6",
          usage: { input_tokens: 1500, output_tokens: 400, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 },
          content: [{ type: "text", text: "Completed " + lineSlug }],
        },
      });
      say({
        type: "result",
        subtype: "success",
        is_error: false,
        result: "Completed " + lineSlug,
        usage: { input_tokens: 1000 * tick + 1500, output_tokens: 200 * tick + 400, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 },
      });
      clearInterval(timer);
      process.exit(0);
    }
    say({
      type: "assistant",
      message: {
        id: "msg-" + lineSlug + "-" + tick,
        model: "claude-sonnet-4-6",
        usage: { input_tokens: 1000 + tick * 50, output_tokens: 200 + tick * 20, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 },
        content: [{ type: "tool_use", id: "tool-" + lineSlug + "-" + tick, name: "Read", input: { file_path: "src/mod-" + tick + ".js" } }],
      },
    });
  };
  emit();
  const timer = setInterval(emit, 250);
  process.on("SIGTERM", () => { clearInterval(timer); process.exit(0); });
});
`);

  const one = id => ({
    name: id, mono: "St", color: "#2563eb", role: "Build",
    resolve: () => ({ command: process.execPath, prefixArgs: [script] }),
    command: launch => ({ command: launch.command, args: [...launch.prefixArgs] }),
  });
  const agents = createAgents({ env: { PATH: "" }, extra: { claude: one("Claude") } });
  const lines = createProjectLines({
    directory: stateDir,
    docsBase: path.join(root, "docs-base"),
    agents,
    serviceOptions: { autoWatch: false },
    authorizeRead: () => null,
    authorizeWrite: () => null,
    isThisComputer: () => true,
    readJson: req => new Promise((resolve, reject) => {
      let s = "";
      req.on("data", d => { s += d; }).on("end", () => {
        try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); }
      });
    }),
    send: (res, code, data) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    },
  });
  const { service } = lines;
  const project = service.store.create({ name: "TenAgentsPerf", docsPath: docsDir });
  const server = http.createServer((req, res) => lines.handle(req, res, new URL(req.url, "http://127.0.0.1")));
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const json = async (urlPath, opts = {}) => {
    const res = await fetch(`${baseUrl}${urlPath}`, opts);
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch {}
    return { status: res.status, text, body, bytes: Buffer.byteLength(text, "utf8") };
  };

  t.after(async () => {
    for (const slug of slugs) {
      try { fs.writeFileSync(path.join(signalDir, `${slug}.done`), "1"); } catch {}
    }
    try { service.stopAll(project); } catch {}
    server.closeAllConnections?.();
    server.close();
    lines.close();
  });

  // Launch 10 real agent child processes across 10 Lines
  const slugs = [];
  for (let i = 0; i < 10; i++) {
    const created = await service.createTopic(project, { text: `Streaming job ${i + 1}`, agent: "claude", start: true });
    slugs.push(created.slug);
  }

  // Wait until all 10 processes are running AND have completed initial init + one-time workflow-choice check (steady state)
  await until(() => {
    if (service.runs.size < 10) return false;
    let ready = 0;
    for (const slug of slugs) {
      const run = service.runs.get(service.key(project, slug));
      if (run && run.modelSeen && (run.tokenAttempt?.requests?.length || 0) >= 2 && run.now && (!run.workflowChoosing || run.workflowMarker)) ready++;
    }
    return ready === 10;
  }, "all 10 real agents reach steady state", 15000);
  // Drain any delayed FSEvents from initial startup writes before taking the steady-state baseline
  await wait(200);

  // Establish steady-state light state baseline tag
  const baseState = await json(`/api/lines/projects/${project.id}/state?for=light`);
  assert.equal(baseState.status, 200);
  const steadyTag = baseState.body.tag;
  assert.ok(steadyTag, "baseline light state must return tag");

  // Capture baseline telemetry
  const telStart = await json(`/api/lines/projects/${project.id}/telemetry`);
  assert.equal(telStart.status, 200);
  assert.equal(telStart.body.activeCount, 10, "telemetry must report all 10 running agents");
  const startTokensSum = telStart.body.runs.reduce((s, r) => s + (r.tokens?.inputTokens || 0), 0);
  assert.ok(startTokensSum > 0, "telemetry must report live token counts on running agents");

  // Instrument makeState during steady-state polling (over ~2.5s so the 1.5s saveTokens checkpoint timer fires!)
  let makeStateCalls = 0;
  const origMakeState = service.makeState.bind(service);
  const origMakeStateAsync = service.makeStateAsync.bind(service);
  service.makeState = (...args) => { makeStateCalls++; return origMakeState(...args); };
  service.makeStateAsync = (...args) => { makeStateCalls++; return origMakeStateAsync(...args); };

  let sameCount = 0;
  for (let p = 0; p < 10; p++) {
    await wait(250);
    const poll = await json(`/api/lines/projects/${project.id}/state?for=light&base=${encodeURIComponent(steadyTag)}`);
    assert.equal(poll.status, 200);
    if (poll.body.same === true) sameCount++;
  }

  assert.equal(sameCount, 10, `all 10 steady-state polls must return same:true (got ${sameCount}/10)`);
  assert.equal(makeStateCalls, 0, `steady-state polling with 10 real streaming agents must trigger 0 makeState() rebuilds (got ${makeStateCalls})`);

  // Verify live telemetry advanced (progress + growing tokens) with 0 makeState calls
  const telMid = await json(`/api/lines/projects/${project.id}/telemetry?since=${telStart.body.seq}`);
  assert.equal(telMid.status, 200);
  assert.notEqual(telMid.body.same, true, "telemetry must advance as agents stream progress and tokens");
  assert.equal(telMid.body.activeCount, 10);
  const midTokensSum = telMid.body.runs.reduce((s, r) => s + (r.tokens?.inputTokens || 0), 0);
  assert.ok(midTokensSum > startTokensSum, `live telemetry tokens must grow (${midTokensSum} > ${startTokensSum})`);
  assert.equal(makeStateCalls, 0, "telemetry polling must never call makeState");

  // Verify live token checkpoints were written OUTSIDE docsPath (under stateDir/live-tokens) and tokensOfDetail reads live tokens
  const slug0 = slugs[0];
  const run0 = service.runs.get(service.key(project, slug0));
  const detail0 = F.detailPath(slug0, run0.stepId);
  const liveCheckpoint0 = service.liveTokenPath(project, slug0, run0.stepId);
  assert.ok(fs.existsSync(liveCheckpoint0), "periodic live token checkpoint must be written outside docsPath");
  assert.ok(!liveCheckpoint0.startsWith(docsDir), "live token checkpoint must not be inside docsPath");
  const liveTokens0 = service.tokensOfDetail(project, detail0);
  assert.ok((liveTokens0?.attempts?.[0]?.requests?.length || 0) >= 2, "tokensOfDetail must read live in-memory token evidence");

  // Finish Line 0 cleanly -> verify immediate PE-988 invalidation on the very next poll AND canonical .tokens.json flush + checkpoint removal!
  fs.writeFileSync(path.join(signalDir, `${slug0}.done`), "1");
  await until(() => !service.runs.has(service.key(project, slug0)) && F.parseLine(service.readDoc(project, slug0)).status === "done", "line 0 finishes", 10000);

  const afterFinish = await json(`/api/lines/projects/${project.id}/state?for=light&base=${encodeURIComponent(steadyTag)}`);
  assert.equal(afterFinish.status, 200);
  assert.notEqual(afterFinish.body.same, true, "finishing one of the 10 agents must invalidate light state immediately (PE-988)");
  assert.ok(makeStateCalls >= 1, "finishing an agent must rebuild state on next poll");

  const canonicalTokenFile0 = service.store.resolve(project, detail0.replace(/\.md$/, ".tokens.json"));
  assert.ok(fs.existsSync(canonicalTokenFile0), "canonical works/<slug>/<step>.tokens.json must be written on finish");
  const canonicalJson0 = JSON.parse(fs.readFileSync(canonicalTokenFile0, "utf8"));
  assert.ok(canonicalJson0.attempts?.[0]?.endedAt, "canonical .tokens.json must contain finished attempt");
  assert.ok((canonicalJson0.attempts?.[0]?.requests?.length || 0) >= 2, "canonical .tokens.json must contain accumulated requests");
  assert.ok(!fs.existsSync(liveCheckpoint0), "temporary live token checkpoint must be removed after canonical flush");

  // Verify crash recovery: a live checkpoint newer than canonical is read by tokensOfDetail
  const slug1 = slugs[1];
  const run1 = service.runs.get(service.key(project, slug1));
  const stepId1 = run1.stepId;
  // Finish remaining 9 agents cleanly
  for (let i = 1; i < slugs.length; i++) fs.writeFileSync(path.join(signalDir, `${slugs[i]}.done`), "1");
  await until(() => service.runs.size === 0, "all 10 agents finish", 10000);
  const cp1 = service.liveTokenPath(project, slug1, stepId1);
  const canonical1 = service.tokensOfDetail(project, F.detailPath(slug1, stepId1));
  const synthetic = structuredClone(canonical1);
  synthetic.attempts[0].totals.inputTokens = 987654;
  fs.mkdirSync(path.dirname(cp1), { recursive: true });
  await wait(20);
  fs.writeFileSync(cp1, JSON.stringify(synthetic));
  service._liveTokenKeys = null; // simulate fresh server restart scanning live-tokens dir
  const recovered1 = service.tokensOfDetail(project, F.detailPath(slug1, stepId1));
  assert.equal(recovered1.attempts[0].totals.inputTokens, 987654, "crash recovery must read newer live token checkpoint on restart");
});

// Finding 2 Proof: shelfRev on >2,000-file / nested-file fixture + mtime & picMtime on GET /shelf
test("12. shelfRev advances on nested file changes in >2,000-file projects even when /state?for=light returns same:true, and /shelf exposes mtime & picMtime", async t => {
  const { service, project, docsDir, json } = await createTestServer(t);
  const { slug } = await service.createTopic(project, { text: "Large project line", agent: "fake", start: false });

  // Populate >2,000 nested files under files/<slug>/sub/ so everydayWalk omits nested files
  const subDir = path.join(docsDir, "files", slug, "sub");
  fs.mkdirSync(subDir, { recursive: true });
  for (let i = 0; i < 2010; i++) {
    fs.writeFileSync(path.join(subDir, `item-${String(i).padStart(4, "0")}.txt`), `data ${i}`);
  }
  // Add a Canvas (pic !== path) and a direct picture (pic === path)
  await service.writeCanvas(project, "files/canvases/arch.penecho.json", {
    source: newBundle("Architecture"),
    png: `data:image/png;base64,${TINY_PNG.toString("base64")}`,
  });
  service.store.writeBytes(project, `files/${slug}/photo.png`, TINY_PNG);

  // Let macOS FSEvents finish draining any burst from creating the 2,010 fixture files, then force a fresh walk
  await wait(250);
  service.changed(project);
  const initialList = service.folderList(project, 0);
  assert.equal(service.store.isEveryday(initialList), true, "fixture must activate everydayWalk (>2,000 files)");

  const light1 = await json(`/api/lines/projects/${project.id}/state?for=light`);
  const shelf1 = await json(`/api/lines/projects/${project.id}/shelf?limit=120`);
  const tel1 = await json(`/api/lines/projects/${project.id}/telemetry`);
  assert.equal(light1.status, 200);
  assert.equal(shelf1.status, 200);
  assert.equal(tel1.status, 200);
  assert.ok(light1.body.shelfRev, "GET /state must include shelfRev");
  assert.equal(shelf1.body.shelfRev, light1.body.shelfRev, "GET /shelf shelfRev must match GET /state shelfRev");
  assert.equal(tel1.body.shelfRev, light1.body.shelfRev, "GET /telemetry shelfRev must match GET /state shelfRev");

  // Every shelf item must include mtime, and canvas item (pic !== path) must include picMtime
  for (const it of shelf1.body.items) {
    assert.equal(typeof it.mtime, "number", `item ${it.key} must have numeric mtime`);
    assert.ok(it.mtime > 0, `item ${it.key} mtime must be > 0`);
  }
  const canvasShelf = await json(`/api/lines/projects/${project.id}/shelf?kind=canvas`);
  const arch = canvasShelf.body.items.find(it => it.path === "files/canvases/arch.penecho.json");
  assert.ok(arch, "canvas item must be present in /shelf");
  assert.ok(arch.pic && arch.pic !== arch.path, "canvas item must have distinct pic path");
  assert.equal(typeof arch.picMtime, "number", "canvas item with pic !== path must expose numeric picMtime");
  assert.ok(arch.picMtime > 0);

  // Unchanged poll keeps same shelfRev and same:true
  const pollSame = await json(`/api/lines/projects/${project.id}/state?for=light&base=${encodeURIComponent(light1.body.tag)}`);
  assert.equal(pollSame.status, 200);
  assert.equal(pollSame.body.same, true);
  assert.equal(pollSame.body.shelfRev, light1.body.shelfRev);

  // Add a nested file under files/<slug>/sub/ (omitted from everydayWalk!)
  service.store.writeBytes(project, `files/${slug}/sub/added-nested.png`, TINY_PNG);

  const pollAfter = await json(`/api/lines/projects/${project.id}/state?for=light&base=${encodeURIComponent(light1.body.tag)}`);
  assert.equal(pollAfter.status, 200);
  assert.ok(pollAfter.body.shelfRev, "poll after nested file write must include shelfRev");
  assert.notEqual(pollAfter.body.shelfRev, light1.body.shelfRev, "shelfRev must advance immediately when a nested file is added under files/");

  const telAfter = await json(`/api/lines/projects/${project.id}/telemetry?since=${tel1.body.seq}`);
  assert.equal(telAfter.status, 200);
  assert.notEqual(telAfter.body.same, true, "telemetry must report updated shelfRev");
  assert.equal(telAfter.body.shelfRev, pollAfter.body.shelfRev);

  const shelfAfter = await json(`/api/lines/projects/${project.id}/shelf?kind=picture&q=added-nested`);
  assert.equal(shelfAfter.status, 200);
  assert.notEqual(shelfAfter.body.shelfRev, light1.body.shelfRev, "refetched /shelf shelfRev must advance from baseline");
  assert.ok(shelfAfter.body.items.some(it => it.path === `files/${slug}/sub/added-nested.png`), "newly added nested file must appear in /shelf");

  // Once settled after refetch, /state and /telemetry must agree with /shelf shelfRev (no spurious refetch loop)
  await wait(150);
  const shelfSettled = await json(`/api/lines/projects/${project.id}/shelf?kind=picture&q=added-nested`);
  const stateSettled = await json(`/api/lines/projects/${project.id}/state?for=light&base=${encodeURIComponent(pollAfter.body.tag || light1.body.tag)}`);
  const telSettled = await json(`/api/lines/projects/${project.id}/telemetry`);
  assert.equal(stateSettled.body.shelfRev, shelfSettled.body.shelfRev, "settled /state shelfRev must match /shelf shelfRev");
  assert.equal(telSettled.body.shelfRev, shelfSettled.body.shelfRev, "settled /telemetry shelfRev must match /shelf shelfRev");
});

// Finding 3 Proof: keysOnly=1 on GET /shelf returns all matching selectable keys across all pages (flattened from stacks)
test("13. GET /shelf?keysOnly=1 returns all unpaginated selectable item keys matching files.js semantics", async t => {
  const { service, project, json } = await createTestServer(t);
  const { slug } = await service.createTopic(project, { text: "Select all test", agent: "fake", start: false });

  // Create 255 selectable files under files/<slug>/ (250 pictures that stack on kind=all + 5 html pages)
  for (let i = 0; i < 250; i++) {
    service.store.writeBytes(project, `files/${slug}/shot-${String(i).padStart(3, "0")}.png`, TINY_PNG);
  }
  for (let i = 0; i < 5; i++) {
    service.store.writeBytes(project, `files/${slug}/demo-${i}.html`, Buffer.from(`<html><body>Demo ${i}</body></html>`));
  }
  // Also add a non-selectable docs/ file (path does not start with files/)
  service.store.writeText(project, "docs/guide.md", "# Project Guide\nNot selectable on shelf");

  // keysOnly=1 with stack=1 must still return ALL 255 individual selectable keys (not stack:... keys, not docs/guide.md)
  const allKeys = await json(`/api/lines/projects/${project.id}/shelf?kind=all&stack=1&keysOnly=1`);
  assert.equal(allKeys.status, 200);
  assert.ok(allKeys.body.rev);
  assert.ok(allKeys.body.shelfRev);
  assert.equal(allKeys.body.keys.length, 255, "keysOnly=1 must return all 255 selectable keys unpaginated");
  assert.ok(allKeys.body.keys.every(k => k.startsWith("files/") && !k.startsWith("stack:")), "keys must be individual files/ keys, never stack: or non-files/ keys");

  // keysOnly=true with kind=page filter returns only the 5 pages
  const pageKeys = await json(`/api/lines/projects/${project.id}/shelf?kind=page&keysOnly=true`);
  assert.equal(pageKeys.status, 200);
  assert.equal(pageKeys.body.keys.length, 5);
  assert.equal(pageKeys.body.shownTotal, 5);
  assert.ok(pageKeys.body.keys.every(k => k.endsWith(".html")));
});

// Finding 4 Proof: Statistics rateLimit=0 and rateLimit=all return all eligible unrated Works (and cache separately from default 50)
test("14. GET /statistics supports rateLimit=0 and rateLimit=all for unbounded toRate while omitted defaults to 50", async t => {
  const { service, project, json } = await createTestServer(t);
  const nowLabel = F.nowLabel();

  // Create 75 unrated finished Works across 15 lines (5 Works each)
  for (let l = 0; l < 15; l++) {
    const { slug } = await service.createTopic(project, { text: `Rate batch ${l}`, agent: "claude", start: false });
    const md = service.readDoc(project, slug);
    const stepLines = [];
    for (let w = 1; w <= 5; w++) {
      const workId = `work-${w}`;
      stepLines.push(`## [x] Work ${w} · @claude · 1 min\n\nFinished ${l}-${w}\n\n[Details](../works/${slug}/${workId}.md)`);
      service.store.writeText(project, F.detailPath(slug, workId), `---\nagent: claude\nmodel: claude-sonnet-4-6\nstarted: ${nowLabel}\nfinished: ${nowLabel}\n---\n\nDone ${l}-${w}\n`);
    }
    const header = md.split("## [")[0];
    service.writeDoc(project, slug, F.setFront(`${header}${stepLines.join("\n\n")}\n`, { status: "done" }));
  }

  // Omitted rateLimit defaults to 50
  const defRes = await json(`/api/lines/projects/${project.id}/statistics?period=30d&agent=all`);
  assert.equal(defRes.status, 200);
  assert.equal(defRes.body.toRateTotal, 75);
  assert.equal(defRes.body.toRate.length, 50, "omitted rateLimit must default to 50");

  // rateLimit=0 returns all 75
  const zeroRes = await json(`/api/lines/projects/${project.id}/statistics?period=30d&agent=all&rateLimit=0`);
  assert.equal(zeroRes.status, 200);
  assert.equal(zeroRes.body.toRateTotal, 75);
  assert.equal(zeroRes.body.toRate.length, 75, "rateLimit=0 must return all eligible unrated Works");

  // rateLimit=all returns all 75
  const allRes = await json(`/api/lines/projects/${project.id}/statistics?period=30d&agent=all&rateLimit=all`);
  assert.equal(allRes.status, 200);
  assert.equal(allRes.body.toRateTotal, 75);
  assert.equal(allRes.body.toRate.length, 75, "rateLimit=all must return all eligible unrated Works");

  // Explicit positive rateLimit=12 returns 12
  const smallRes = await json(`/api/lines/projects/${project.id}/statistics?period=30d&agent=all&rateLimit=12`);
  assert.equal(smallRes.status, 200);
  assert.equal(smallRes.body.toRateTotal, 75);
  assert.equal(smallRes.body.toRate.length, 12);
});

// Finding 5 Proof: HEAD /api/lines/projects/:id/file returns 200 + headers + empty body (and 404 when missing)
test("15. HEAD /api/lines/projects/:id/file returns 200 with Content-Type, Content-Length, Last-Modified, ETag and empty body, and 404 when missing", async t => {
  const { service, project, baseUrl } = await createTestServer(t);
  service.store.writeBytes(project, "files/drawings/autosave.png", TINY_PNG);

  const headOk = await fetch(`${baseUrl}/api/lines/projects/${project.id}/file?path=${encodeURIComponent("files/drawings/autosave.png")}`, { method: "HEAD" });
  const headBody = await headOk.arrayBuffer();
  assert.equal(headOk.status, 200, "HEAD on existing file must return 200");
  assert.equal(headBody.byteLength, 0, "HEAD response body must be empty");
  assert.equal(headOk.headers.get("content-type"), "image/png");
  assert.equal(headOk.headers.get("content-length"), String(TINY_PNG.length));
  assert.ok(headOk.headers.get("last-modified"), "HEAD response must include Last-Modified");
  assert.ok(headOk.headers.get("etag"), "HEAD response must include ETag");

  const getOk = await fetch(`${baseUrl}/api/lines/projects/${project.id}/file?path=${encodeURIComponent("files/drawings/autosave.png")}`);
  const getBody = Buffer.from(await getOk.arrayBuffer());
  assert.equal(getOk.status, 200);
  assert.deepEqual(getBody, TINY_PNG);
  assert.equal(getOk.headers.get("etag"), headOk.headers.get("etag"));
  assert.equal(getOk.headers.get("last-modified"), headOk.headers.get("last-modified"));

  const headMissing = await fetch(`${baseUrl}/api/lines/projects/${project.id}/file?path=${encodeURIComponent("files/drawings/does-not-exist.png")}`, { method: "HEAD" });
  const missingBody = await headMissing.arrayBuffer();
  assert.equal(headMissing.status, 404, "HEAD on missing file must return 404");
  assert.equal(missingBody.byteLength, 0, "HEAD 404 body must be empty");
});

// Work 8 P2-4: Long Line's activity log exceeding LOG_MAX must not be evicted and lose unpersisted rows / roll back seq
test("16. ActivityLog does not evict a log with unpersisted rows past LOG_MAX so seq never regresses", async t => {
  const root = makeTempRoot(t, "penecho-optb-p2-actmax-");
  const act = new ActivityLog(root, { maxLoadedLogs: 4 });
  const project = { id: "p1" };

  // Write a >8 MB activity log directly by pushing ~14 KB rows until past LOG_MAX (8 MB) + extra unpersisted rows
  const bigText = "x".repeat(16 * 1024);
  for (let i = 0; i < 560; i++) {
    act.add(project, "big-line", { kind: "say", text: bigText, step: "work-1" });
  }
  const before = act.load(project, "big-line");
  assert.equal(before.seq, 560);
  assert.equal(before.rows.length, 560);

  // Load more than maxLoadedLogs other idle logs to trigger evictIdle()
  for (let i = 0; i < 8; i++) {
    act.add(project, `other-${i}`, { kind: "say", text: "hi", step: "work-1" });
  }

  // Reloading big-line must retain all 560 rows and seq === 560
  const after = act.load(project, "big-line");
  assert.equal(after.seq, 560, "seq must not roll back after eviction pressure on >LOG_MAX log");
  assert.equal(after.rows.length, 560, "unpersisted rows past LOG_MAX must not be lost");
});

// Work 8 P2-5: Active orchestrator review, orphaned run, or live running tool row must not be evicted or marked lost
test("17. ActivityLog protects logs with running tool rows, active reviews, and orphans from eviction and lost-state downgrade", async t => {
  const root = makeTempRoot(t, "penecho-optb-p2-running-");
  const act = new ActivityLog(root, { maxLoadedLogs: 3 });
  const project = { id: "p1" };

  // Case A: Standalone ActivityLog with a running tool row
  act.add(project, "tool-live", { kind: "tool", id: "t1", verb: "Ran", target: "test", state: "running", step: "work-1" });
  for (let i = 0; i < 6; i++) act.add(project, `idle-${i}`, { kind: "say", text: "done", step: "work-1" });
  const reloadedTool = act.load(project, "tool-live");
  assert.equal(reloadedTool.rows[0].state, "running", "running tool row must not be evicted and marked lost");

  // Case B: service.activity.isActive protects orphaned runs and active orchestrator reviews
  const { service, project: srvProj } = await createTestServer(t);
  const orphanKey = service.key(srvProj, "orphan-line");
  service.leftRunning = [{ key: orphanKey, stepId: "work-1", discoveryIncomplete: true }];
  assert.equal(service.activity.isActive(orphanKey), true, "service.activity.isActive must treat orphaned runs as active");

  // Reloading an orphan log from disk when isActive is true must keep state:"running"
  const orphanFile = service.activity.fileOf(srvProj, "orphan-line");
  fs.mkdirSync(path.dirname(orphanFile), { recursive: true });
  fs.writeFileSync(orphanFile, `${JSON.stringify({ i: 0, at: Date.now(), kind: "tool", id: "o1", verb: "Ran", target: "cmd", state: "running", step: "work-1", seq: 1 })}\n`);
  const orphanLoaded = service.activity.load(srvProj, "orphan-line");
  assert.equal(orphanLoaded.rows[0].state, "running", "load() for an active orphan must preserve state:running");

  // Active orchestrator review protection via hasActiveForLine
  const revKey = service.key(srvProj, "review-line");
  const origReviews = service.orchestrator?.reviews;
  service.orchestrator = {
    ...(service.orchestrator || {}),
    reviews: {
      ...(origReviews || {}),
      hasActiveForLine: k => k === revKey,
    },
  };
  assert.equal(service.activity.isActive(revKey), true, "service.activity.isActive must treat active orchestrator reviews as active");
});

// Work 8 P2-6 & P3-3: /shelf?by=kind section cap matches client 60; /shelf?offset=Infinity echoes finite offset (never null)
test("18. GET /shelf?by=kind returns up to 60 items per section and ?offset=Infinity returns finite offset with empty items", async t => {
  const { service, project, json } = await createTestServer(t);
  const { slug } = await service.createTopic(project, { text: "Shelf cap & infinity", agent: "fake", start: false });
  for (let i = 0; i < 75; i++) {
    service.store.writeBytes(project, `files/${slug}/page-${String(i).padStart(3, "0")}.html`, Buffer.from(`<html><body>Page ${i}</body></html>`));
  }

  const byKind = await json(`/api/lines/projects/${project.id}/shelf?by=kind&stack=0`);
  assert.equal(byKind.status, 200);
  const pageSec = byKind.body.sections.find(s => s.group === "page");
  assert.ok(pageSec, "page section must exist");
  assert.equal(pageSec.itemCount, 75);
  assert.equal(pageSec.items.length, 60, "collapsed /shelf?by=kind section must cap at 60 items to match files.js FL_SECTION_MOST");

  const infRes = await json(`/api/lines/projects/${project.id}/shelf?offset=Infinity&stack=0`);
  assert.equal(infRes.status, 200);
  assert.deepEqual(infRes.body.items, [], "offset=Infinity must return empty items");
  assert.equal(typeof infRes.body.offset, "number", "offset=Infinity must echo a finite number, never null");
  assert.ok(Number.isFinite(infRes.body.offset), "echoed offset must be finite");
});

// Work 8 P3-1: writeCanvas defers fitPicture to fitSoon for huge (>2MB) PNGs instead of blocking save
test("19. writeCanvas skips synchronous fitPicture and defers to fitSoon for oversized (>2MB) PNGs", async t => {
  const { service, project } = await createTestServer(t);
  let fitPictureCalls = 0;
  let fitSoonCalls = 0;
  service.fitPicture = async b => { fitPictureCalls++; return b; };
  service.fitSoon = () => { fitSoonCalls++; };

  // Build a >2MB synthetic PNG buffer (PNG magic header + payload)
  const hugePng = Buffer.concat([TINY_PNG, Buffer.alloc(2 * 1024 * 1024 + 64, 0x42)]);
  const res = await service.writeCanvas(project, "files/canvases/huge.penecho.json", {
    source: newBundle("Huge Canvas"),
    png: `data:image/png;base64,${hugePng.toString("base64")}`,
  });
  assert.equal(fitPictureCalls, 0, "oversized >2MB PNG must not block writeCanvas in synchronous fitPicture");
  assert.equal(fitSoonCalls, 1, "oversized >2MB PNG must defer fitting to background fitSoon");
  assert.equal(res.pictureSize, hugePng.length);
  assert.equal(typeof res.pictureMtime, "number");
});

// Work 8 P3-2: orchestrator.stats() memo invalidates across 30-day rolling hour boundary and preset rename
test("20. orchestrator.stats() memo invalidates on rolling hour advance (days > 0) and on preset rename", async t => {
  const { service, project, orchestrator } = await createTestServer(t);
  const { slug } = await service.createTopic(project, { text: "Stats memo edge", agent: "claude", start: false });
  // Use a fixed mid-day local timestamp so +2 hours stays on the same local calendar day
  const midDay = new Date();
  midDay.setHours(12, 0, 0, 0);
  const nowMs = midDay.getTime();
  // Put a Work right inside the 30-day boundary (29 days + 23.5 hours ago)
  const edgeMs = nowMs - (30 * 86400000 - 30 * 60000);
  const d = new Date(edgeMs);
  const pad = n => String(n).padStart(2, "0");
  const label = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const md = service.readDoc(project, slug);
  const header = md.split("## [")[0];
  service.writeDoc(project, slug, F.setFront(`${header}## [x] Work 1 · @claude · 1 min\n\nEdge work\n\n[Details](../works/${slug}/work-1.md)\n`, { status: "done" }));
  service.store.writeText(project, F.detailPath(slug, "work-1"), `---\nagent: claude\nmodel: claude-sonnet-4-6\nstarted: ${label}\nstarted at: ${new Date(edgeMs).toISOString()}\nfinished: ${label}\n---\n\nDone\n`);

  const origNow = Date.now;
  try {
    Date.now = () => nowMs;
    const before = orchestrator.stats(project, { days: 30 });
    assert.equal(before.rows.reduce((n, r) => n + r.works, 0), 1, "Work inside 30d window must be counted");

    // Advance clock by 2 hours on the same local day so edgeMs falls past 30d
    Date.now = () => nowMs + 2 * 3600000;
    const afterHour = orchestrator.stats(project, { days: 30 });
    assert.equal(afterHour.rows.reduce((n, r) => n + r.works, 0), 0, "Work that aged past 30d window must drop out after hour advances");
  } finally {
    Date.now = origNow;
  }

  // Preset rename must also invalidate stats memo at same rev
  let presetName = "Claude Alpha";
  const origPresets = service.presets;
  service.presets = {
    nameFor: () => presetName,
    list: () => ({ presets: [{ id: "p-alpha", name: presetName, agent: "claude", model: "claude-sonnet-4-6" }] }),
    get: () => ({ id: "p-alpha", name: presetName, agent: "claude", model: "claude-sonnet-4-6" }),
  };
  try {
    const s1 = orchestrator.stats(project, { days: 0 });
    assert.equal(s1.rows[0].agent, "Claude Alpha");
    presetName = "Claude Beta";
    const s2 = orchestrator.stats(project, { days: 0 });
    assert.equal(s2.rows[0].agent, "Claude Beta", "renaming a preset must invalidate orchestrator.stats() memo");
  } finally {
    service.presets = origPresets;
  }
});

// Assertion 20 (Work 13): stateSince empty-delta -> same:true, wholeOf preservation, shelfRev stability, gzipped API JSON, and per-folder watch lease
test("20. Work 13: stateSince returns same:true on excluded rev churn, wholeOf preserves entry.whole, shelfRev ignores rev churn, API gzips >=16KB JSON, and watchProject yields to another server holding the same docsPath", async t => {
  const { root, docsDir, service, project, baseUrl, json } = await createTestServer(t);
  const { slug } = await service.createTopic(project, { text: "Work 13 perf test", agent: "fake", start: false });

  // 1) stateSince returns same:true when state.rev moves for a non-light change (zero changes in light view)
  const light1 = service.stateFor(project, "light", { full: slug });
  const r1 = service.stateSince(project, light1, "");
  assert.ok(r1.tag, "initial light state has tag");
  const movedRevLight = { ...light1, rev: `${light1.rev}-moved` };
  const r2 = service.stateSince(project, movedRevLight, r1.tag);
  assert.equal(r2.same, true, "stateSince must return same:true when light view has zero set/list changes even if rev moved");
  assert.equal(r2.rev, movedRevLight.rev, "same:true carries the updated rev so client stays in sync with telemetry");

  // 2) shelfRevOf stays stable across unrelated state.rev / memoryKey changes, and bumps on files/ write
  const shelfRev1 = service.shelfRevOf(project);
  service.changed(project);
  service.readCachedState(project);
  const shelfRev2 = service.shelfRevOf(project);
  assert.equal(shelfRev2, shelfRev1, "shelfRevOf must stay stable when only memoryKey/state.rev rebuilds");
  service.store.writeText(project, "files/note.md", "# hello shelf\n");
  const shelfRev3 = service.shelfRevOf(project);
  assert.notEqual(shelfRev3, shelfRev1, "shelfRevOf must change when a file under files/ is written");

  // 3) wholeOf preserves entry.whole across everyday state rebuilds without re-running makeState
  const everydayEntry = service.readCachedState(project);
  everydayEntry.everyday = true;
  const wholeFiles = service.wholeList(project);
  const w1 = service.wholeOf(project, everydayEntry, wholeFiles);
  assert.ok(w1 && w1.state, "initial wholeOf populates entry.whole");
  let makeStateCount = 0;
  const origMakeState = service.makeState.bind(service);
  service.makeState = (...args) => { makeStateCount++; return origMakeState(...args); };
  try {
    // Simulate everyday state rebuild with new rev but identical line refs and wholeFiles
    const rebuiltEntry = { ...everydayEntry, state: { ...everydayEntry.state, rev: `${everydayEntry.state.rev}-rebuilt` }, whole: w1 };
    const w2 = service.wholeOf(project, rebuiltEntry, wholeFiles);
    assert.equal(makeStateCount, 0, "wholeOf must reuse entry.whole without re-running makeState when wholeList and line refs are unchanged");
    assert.strictEqual(w2.state.files, w1.state.files, "reused whole state keeps files array reference");
  } finally {
    service.makeState = origMakeState;
  }

  // 4) Gzip compression for >= 16 KB JSON responses when client sends Accept-Encoding: gzip
  // Seed enough files so /state exceeds 16 KB
  for (let i = 0; i < 160; i++) {
    service.store.writeText(project, `docs/doc-${i}-with-a-reasonably-long-filename.md`, `# Doc ${i}\n`);
  }
  const rawGzipRes = await new Promise((resolve, reject) => {
    const req = http.get(`${baseUrl}/api/lines/projects/${project.id}/state?for=light&parts=files`, { headers: { "Accept-Encoding": "gzip" } }, res => {
      const chunks = [];
      res.on("data", c => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
  });
  assert.equal(rawGzipRes.status, 200);
  assert.equal(rawGzipRes.headers["content-encoding"], "gzip", ">=16KB JSON response must be gzipped when Accept-Encoding includes gzip");
  const inflated = JSON.parse(require("node:zlib").gunzipSync(rawGzipRes.body).toString("utf8"));
  assert.equal(inflated.project.id, project.id, "gzipped payload decompresses to valid project state JSON");
  assert.ok(rawGzipRes.body.length < Buffer.byteLength(JSON.stringify(inflated), "utf8") * 0.5, "gzipped payload is less than half the raw JSON size");

  // 5) Two servers with separate state folders sharing the same docsPath: second watchProject yields until first closes
  const stateDir2 = path.join(root, "state-2");
  const lines2 = createProjectLines({
    directory: stateDir2,
    docsBase: path.join(root, "docs-base"),
    agents: makeFakeAgents(root),
    serviceOptions: { autoWatch: false },
    authorizeRead: () => null,
    authorizeWrite: () => null,
    isThisComputer: () => true,
    readJson: async () => ({}),
    send: (res, code, data) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(data)); },
  });
  t.after(() => lines2.close());
  const project2 = { ...project };
  assert.equal(service.claimProjectWatch(project), true, "first server claims docsPath watch lease");
  assert.equal(lines2.service.claimProjectWatch(project2), false, "second server with different stateDir yields docsPath watch lease");
  let syncCalls2 = 0;
  const origSync2 = lines2.service.store.syncGenerated.bind(lines2.service.store);
  lines2.service.store.syncGenerated = (...args) => { syncCalls2++; return origSync2(...args); };
  const watched2 = await lines2.service.watchProject(project2);
  assert.equal(watched2, true, "yielding watchProject returns true so other projects still watch");
  assert.equal(syncCalls2, 0, "yielding server must NOT run syncGenerated on shared docsPath");
  // Once first server releases its watch leases, second server can claim after retry window clears
  service.releaseProjectWatches();
  lines2.service.projectWatchRetry.clear();
  assert.equal(lines2.service.claimProjectWatch(project2), true, "second server automatically claims docsPath watch lease once first releases");
});

// Assertion 21 (Work 15 / P1 review fix): External in-place edits under files/ and docs/ advance shelfRev while README churn does not
test("21. Work 15: external in-place edits to files/ and docs/ advance shelfRev without bumping shelfChangeGen, while README edits keep shelfRev stable", async t => {
  const { docsDir, service, project, json } = await createTestServer(t);
  const { slug } = await service.createTopic(project, { text: "External edit shelfRev test", agent: "fake", start: false });

  const reportRel = `files/${slug}/report.html`;
  const docRel = "docs/spec.md";
  const readmeRel = "README.md";
  fs.mkdirSync(path.join(docsDir, `files/${slug}`), { recursive: true });
  fs.mkdirSync(path.join(docsDir, "docs"), { recursive: true });
  fs.writeFileSync(path.join(docsDir, reportRel), "<html>v1</html>\n");
  fs.writeFileSync(path.join(docsDir, docRel), "# Spec v1\n");
  fs.writeFileSync(path.join(docsDir, readmeRel), "# Readme v1\n");

  const t1 = new Date(Date.now() - 10_000);
  fs.utimesSync(path.join(docsDir, reportRel), t1, t1);
  fs.utimesSync(path.join(docsDir, docRel), t1, t1);
  fs.utimesSync(path.join(docsDir, readmeRel), t1, t1);

  service.folderWatch.touch(project.docsPath);
  service.readCachedState(project, { fresh: 0 });
  const shelf1 = await json(`/api/lines/projects/${project.id}/shelf`);
  assert.equal(shelf1.status, 200);
  const baseShelfRev = shelf1.body.shelfRev;
  assert.ok(baseShelfRev, "initial shelfRev is non-empty");
  const reportItem1 = shelf1.body.items.find(it => it.path === reportRel);
  assert.ok(reportItem1, "report.html is listed on shelf");

  // 1) External edit to README.md (not in files/ or docs/): state.rev moves, shelfRev stays unchanged
  const revBeforeReadme = service.readCachedState(project, { fresh: 0 }).state.rev;
  const t2 = new Date(Date.now() - 6_000);
  fs.writeFileSync(path.join(docsDir, readmeRel), "# Readme v2 with more bytes\n");
  fs.utimesSync(path.join(docsDir, readmeRel), t2, t2);
  service.folderWatch.touch(project.docsPath, [readmeRel]);
  const revAfterReadme = service.readCachedState(project, { fresh: 0 }).state.rev;
  assert.notEqual(revAfterReadme, revBeforeReadme, "external README edit moves state.rev");
  assert.equal(service.shelfRevOf(project), baseShelfRev, "external README edit must NOT change shelfRev");

  // 2) External in-place edit to files/<slug>/report.html (outside service.store): shelfRev must advance
  const t3 = new Date(Date.now() - 2_000);
  fs.writeFileSync(path.join(docsDir, reportRel), "<html>v2 regenerated externally with longer content</html>\n");
  fs.utimesSync(path.join(docsDir, reportRel), t3, t3);
  service.folderWatch.touch(project.docsPath, [reportRel]);
  service.readCachedState(project, { fresh: 0 });
  const shelfRevAfterReport = service.shelfRevOf(project);
  assert.notEqual(shelfRevAfterReport, baseShelfRev, "external in-place edit to files/ must advance shelfRev");
  const shelf2 = await json(`/api/lines/projects/${project.id}/shelf`);
  assert.equal(shelf2.status, 200);
  assert.equal(shelf2.body.shelfRev, shelfRevAfterReport, "/shelf shelfRev matches shelfRevOf after external edit");
  const reportItem2 = shelf2.body.items.find(it => it.path === reportRel);
  assert.ok(reportItem2.mtime > reportItem1.mtime, "/shelf reflects updated mtime of externally edited file");
  assert.ok(reportItem2.size > reportItem1.size, "/shelf reflects updated size of externally edited file");

  // 3) External in-place edit to docs/spec.md (outside service.store): shelfRev must advance
  const t4 = new Date(Date.now() + 2_000);
  fs.writeFileSync(path.join(docsDir, docRel), "# Spec v2 updated externally\n");
  fs.utimesSync(path.join(docsDir, docRel), t4, t4);
  service.folderWatch.touch(project.docsPath, [docRel]);
  service.readCachedState(project, { fresh: 0 });
  const shelfRevAfterDoc = service.shelfRevOf(project);
  assert.notEqual(shelfRevAfterDoc, shelfRevAfterReport, "external in-place edit to docs/ must advance shelfRev");

  // 4) Large-project (wholeMemo present) scenario: external edit to files/ advances shelfRev on everyday scan before wholeOf runs
  const everydayEntry = service.readCachedState(project, { fresh: 0 });
  everydayEntry.everyday = true;
  service.wholeOf(project, everydayEntry, service.wholeList(project, 0));
  const shelfRevWithWhole = service.shelfRevOf(project);
  const t5 = new Date(Date.now() + 6_000);
  fs.writeFileSync(path.join(docsDir, reportRel), "<html>v3 regenerated while wholeMemo is cached</html>\n");
  fs.utimesSync(path.join(docsDir, reportRel), t5, t5);
  service.folderWatch.touch(project.docsPath, [reportRel]);
  service.readCachedState(project, { fresh: 0 });
  const shelfRevAfterEveryday = service.shelfRevOf(project);
  assert.notEqual(shelfRevAfterEveryday, shelfRevWithWhole, "external in-place edit to files/ must advance shelfRev even when wholeMemo is cached");
});

test("sidebar reuses identical project rows, read-only helper calls keep caches", async t => {
  const { service, project, json } = await createTestServer(t);
  for (let i = 0; i < 3; i++) await service.createTopic(project, { text:"Example " + i, agent:"fake", start:false });
  const url = "/api/lines/projects";
  const first = (await json(url)).body.projects.find(p => p.id === project.id);
  assert.ok(first.rowsTag);
  const repeated = (await json(url + "?rows=" + first.rowsTag)).body.projects.find(p => p.id === project.id);
  assert.equal(repeated.lines, undefined);
  const slug = first.backlog[0].id;
  service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { orchestrator:"yes" }));
  service.orchestrator.setBase("http://127.0.0.1/api/lines/orchestrate");
  const pass = service.orchestrator.env(project, slug, F.parseLine(service.readDoc(project, slug))).PENECHO_ORCH_PASS;
  const before = service.memoryKey(project);
  const res = await json("/api/lines/orchestrate", { method:"POST", headers:{ "x-penecho-pass":pass }, body:JSON.stringify({ do:"help" }) });
  assert.equal(res.status, 200);
  assert.equal(service.memoryKey(project), before);
  await service.createTopic(project, { text:"One more", agent:"fake", start:false });
  const updated = (await json(url + "?rows=" + first.rowsTag)).body.projects.find(p => p.id === project.id);
  assert.equal(updated.backlog.length, first.backlog.length + 1);
});

test("large Home keeps review actions and branch state but defers idle Task details until opened", () => {
  const { lightState } = require("../../modules/projects/light-state.js");
  const idle = { id:"a", slug:"a", status:"ready", diff:{ added:3 }, stations:[{ id:"w", kind:"work", state:"done", reviewed:true, out:"x".repeat(5000) }] };
  const review = { ...idle, id:"b", slug:"b", stations:[{ ...idle.stations[0], reviewed:false }] };
  const active = { ...idle, id:"c", slug:"c", running:true };
  const state = { lines:[idle, review, active], landed:[], backlog:[], files:Array.from({ length:601 }, () => ({ path:"example" })) };
  const rows = lightState(state).lines;
  assert.equal(rows[0].light, true);
  assert.deepEqual(rows[0].diff, idle.diff);
  assert.equal(rows[1].stations[0].reviewed, false);
  assert.ok(JSON.stringify(rows[1]).length < 1000);
  assert.equal(rows[2], active);
  assert.equal(lightState(state, { full:["b"] }).lines[1], review);
});

test("idle watcher reuses a clean scan and rechecks immediately on a named change", async t => {
  let notify, loseWatcher;
  const { service, project } = await createTestServer(t, { extraService:{ serviceOptions:{ autoWatch:false,
    folderWatch:{ enabled:true, watch:(_folder, _opts, changed) => { notify = changed; return { close() {}, on(event, fn) { if (event === "error") loseWatcher = fn; } }; } },
  } } });
  const { slug } = await service.createTopic(project, { text:"Idle watch", agent:"fake", start:false });
  const original = service.store.syncGeneratedAsync.bind(service.store);
  let scans = 0;
  service.store.syncGeneratedAsync = async (...args) => { scans++; return original(...args); };
  for (let i = 0; i < 3; i++) await service.watchProject(project);
  const warm = scans;
  await service.watchProject(project);
  assert.equal(scans, warm);
  notify("change", L.linePath(slug));
  await service.watchProject(project);
  assert.equal(scans, warm + 1);
  await service.watchProject(project);
  const beforeRace = scans;
  const list = service.folderListAsync.bind(service);
  service.folderListAsync = async (...args) => {
    const files = await list(...args);
    notify("rename", "lines/added.md");
    service.folderListAsync = list;
    return files;
  };
  await service.watchProject(project);
  await service.watchProject(project);
  assert.equal(scans, beforeRace + 2, "pending file changes cannot publish an old scan");
  const beforeLoss = scans;
  loseWatcher();
  await service.watchProject(project);
  await service.watchProject(project);
  assert.equal(scans, beforeLoss + 2, "fall back to scanning without notifications");
});

test("watched Auto sends acknowledge a durable Task without a project walk or global generation", async t => {
  const {service, project, json, orchestrator} = await createTestServer(t, {extraService:{serviceOptions:{
    autoWatch:true, carryOn:false, folderWatch:{enabled:true, watch:()=>({close(){}})}
  }}});
  clearInterval(service.timer);
  service.presets.add({name:"Fast",agent:"fake",autoAssign:true});
  service.sync(project);
  await service.cachedStateAsync(project);
  const walk = t.mock.method(service.store,"everydayWalk");
  const scan = t.mock.method(service.store,"scanLinesAsync");
  const generated = t.mock.method(service.store,"syncGenerated");
  const requestId = crypto.randomUUID();
  const send = goal => json(`/api/lines/projects/${project.id}/orchestrator`,{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({requestId,goal,preset:"auto"})
  });
  const reply = await send("Test a new Task");
  assert.equal(reply.status,200,reply.text);
  const slug = reply.body.line;
  assert.equal(walk.mock.callCount(),0);
  assert.equal(scan.mock.callCount(),0);
  assert.ok(generated.mock.calls.length && generated.mock.calls.every(c=>c.arguments[3]?.statusOnly));
  assert.equal(service.buildSingleLineFast(project,slug).line.id,slug);
  assert.ok(service.projectIndex.queryLines(project.id).items.some(item=>item.slug===slug));
  assert.equal((await send("Test a new Task")).body.line,slug);
  assert.equal((await send("A different Task")).status,409);
  const waited = await orchestrator.call(project,{do:"wait",lines:[slug],seconds:15});
  assert.equal(waited.done,true);
  assert.equal(waited.lines[0].status,"done");
  const syncState = t.mock.method(service,"stateOf");
  const sessions = await json(`/api/lines/projects/${project.id}/orchestrator`);
  assert.ok(sessions.body.sessions.some(s=>s.line===slug));
  assert.equal(syncState.mock.callCount(),0);
  const visible = await json(`/api/lines/projects/${project.id}/state?for=light`);
  assert.ok(visible.body.lines.some(l=>l.id===slug));
  await service.watchProject(project);
  assert.match(fs.readFileSync(path.join(project.docsPath,"README.md"),"utf8"),/Test a new Task/i);
});

test("watched Works end without a global generation, and the next look brings the README up to date", async t => {
  const {service, project, json} = await createTestServer(t, {extraService:{serviceOptions:{
    autoWatch:true, carryOn:false, folderWatch:{enabled:true, watch:()=>({close(){}})}
  }}});
  clearInterval(service.timer);
  project.defaultAgent = "fake";
  service.sync(project);
  await service.cachedStateAsync(project);
  const generated = t.mock.method(service.store,"syncGenerated"), state = t.mock.method(service.orchestrator,"workFinished");
  const reply = await json(`/api/lines/projects/${project.id}/topics`,{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({requestId:crypto.randomUUID(),text:"An ordinary Task",agent:"fake"})
  });
  assert.equal(reply.status,200,reply.text);
  const slug = reply.body.slug || reply.body.line?.slug || reply.body.line || reply.body.id;
  await until(()=>!service.runs.size && !service.startingWorks.size && F.parseLine(service.readDoc(project,slug)).status==="done","the Work to end",20000);
  assert.ok(state.mock.callCount() > 0,"the Work ended through the usual steps");
  const ended = generated.mock.calls.filter(c=>c.stack.stack.includes("endRunSteps") || c.stack.stack.includes(".finish "));
  assert.ok(ended.length > 0);
  assert.ok(ended.every(c=>c.arguments[3]?.statusOnly),"only the Line that changed is brought up to date");
  await service.watchProject(project);
  const line = fs.readFileSync(path.join(project.docsPath,"README.md"),"utf8").split("\n").find(row=>/An ordinary Task/i.test(row));
  assert.match(line || "",/Done/);
});

test("watched request replay catches a new external Task carrying the request id",async t=>{
  const {service,project,orchestrator} = await createTestServer(t,{extraService:{serviceOptions:{
    autoWatch:true,carryOn:false,folderWatch:{enabled:true,watch:()=>({close(){}})}
  }}});
  clearInterval(service.timer);
  const fast = service.presets.add({name:"Fast",agent:"fake",autoAssign:true});
  const goal = "External repeat", id = crypto.randomUUID();
  const request = {goal,preset:fast.id,requestId:id};
  const first = await orchestrator.start(project,request,{deferred:true});
  const rel = L.linePath(first.line), nextId = crypto.randomUUID();
  await service.cachedStateAsync(project);
  await orchestrator.start(project,{...request,requestId:crypto.randomUUID(),goal:"Prime index"},{deferred:true});
  const scans = t.mock.method(service.store,"scanLinesAsync");
  const copy = service.readDoc(project,first.line).replaceAll(id,nextId);
  const external = L.linePath("external");
  fs.writeFileSync(path.join(project.docsPath,external),copy);
  service.folderWatch.touch(project.docsPath,[external]);
  const result = await orchestrator.start(project,{...request,requestId:nextId},{deferred:true});
  assert.equal(result.line,"external");
  assert.equal(scans.mock.callCount(),0);
  assert.ok(fs.existsSync(path.join(project.docsPath,rel)));
});

test("Task wait wakes on its own event without a synchronous project read",async t=>{
  const {service,project,orchestrator} = await createTestServer(t);
  const {slug} = await service.createTopic(project,{text:"Waiting for a task",agent:"fake",start:false});
  const single = service.buildSingleLineFast.bind(service);
  let ready = false;
  const reads = t.mock.method(service,"buildSingleLineFast",(p,id)=>{
    const result = single(p,id);
    result.line = {...result.line,status:ready?"done":"working",running:!ready};
    return result;
  });
  const sync = t.mock.method(service,"stateOf");
  service.eventBus.flush();
  const waiting = orchestrator.call(project,{do:"wait",lines:[slug],seconds:10});
  await until(()=>reads.mock.callCount(),"first wait read");
  service.eventBus.emitLineEvent(project.id,"other");
  service.eventBus.flush();
  await new Promise(r=>setImmediate(r));
  assert.equal(reads.mock.callCount(),1);
  ready = true;
  service.eventBus.emitLineEvent(project.id,slug);
  service.eventBus.flush();
  await new Promise(r=>setImmediate(r));
  assert.equal(reads.mock.callCount(),2);
  assert.equal((await waiting).done,true);
  assert.equal(sync.mock.callCount(),0);
});

// Run the small structural check routinely. npm run bench:task-send expands
// the same fixture and reports wall times without host-specific timing gates.
test("large project sends keep global work out of the acknowledgement",async t=>{
  const busy = process.env.npm_lifecycle_event === "bench:task-refresh";
  const onBranch = busy || process.env.npm_lifecycle_event === "bench:task-send:git";
  const large = onBranch || process.env.npm_lifecycle_event === "bench:task-send";
  const size = large ? 2000 : 24, samples = large ? 5 : 2;
  const {root,service,project,json} = await createTestServer(t,{delayMs:large?500:20,extraService:{serviceOptions:{
    autoWatch:true,carryOn:false,folderWatch:{enabled:true,watch:()=>({close(){}})}
  }}});
  // Keep store notifications, isolate unrelated periodic scanning.
  clearInterval(service.timer);
  project.defaultAgent = "fake";
  service.presets.add({agent:"fake",name:"Fixture",autoAssign:true});
  const code = path.join(root,"code");
  fs.mkdirSync(code);
  if (onBranch) {
    assert.ok((await Git.git(code, ["init", "-q", "-b", "main"])).ok);
    assert.ok((await Git.git(code, ["-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "-c", "commit.gpgSign=false", "commit", "--allow-empty", "-m", "start"])).ok);
  }
  project.codePaths = [code];
  project.follow = false;
  const docs = project.docsPath, map = path.join(docs,".penecho","code-map");
  fs.mkdirSync(path.join(map,"versions","v_test"),{recursive:true});
  fs.writeFileSync(path.join(map,"index.json"),JSON.stringify({currentVersionId:"v_test",
    pinnedVersions:{v_test:Array.from({length:450},(_,i)=>"line:"+i+"-".repeat(45))}}));
  fs.writeFileSync(path.join(map,"versions","v_test","manifest.json"),"{}");
  fs.mkdirSync(path.join(docs,"lines"),{recursive:true});
  for(let i=0;i<size;i++){
    const slug = "example-"+i, dir = path.join(docs,"works",slug);
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,"work-1.md"),'---\nwho: "@fake"\n---\n\n# Work\n\n## Result\n\nOK.');
    fs.writeFileSync(path.join(docs,L.linePath(slug)),[
      "---","id: PB-"+i,"status: done",...(onBranch ? ["base: main","code: "+code] : []),"orchestrator: yes","orchestrator request: "+i,"---","",
      "# Example "+i,"","## Ask · 2026-12-18 10:00","","Test"+".".repeat(500),"",
      "## [x] Work 1 · @fake","","OK.","","[Details](../works/"+slug+"/work-1.md)",""
    ].join("\n"));
  }
  const base = `/api/lines/projects/${project.id}`;
  service.sync(project);
  await service.watchTrunk(project);
  const warm = await service.cachedStateAsync(project);
  assert.equal(warm.topics.length,size);
  if (onBranch) assert.equal(warm.state.lines.filter(l=>l.branch === "main").length,size);
  if (busy || !large) {
    // Simulate live ownership without launching a pool of real processes.
    const active = Math.min(32, size), entries = service.localRunEntries, times = [], reads = [];
    let calls = 0;
    for (let i = 0; i < active; i++) service.runs.set(service.key(project,"example-"+i),{stepId:"work-1",agent:"fake",started:Date.now()});
    service.localRunEntries = function () { calls++; return entries.call(this); };
    try {
      let tag = (await json(base+"/state?for=light")).body.tag;
      for (let i = 0; i < samples; i++) {
        const slug = "example-"+i, run = service.runs.get(service.key(project,slug));
        run.started += 100;
        calls = 0;
        const start = performance.now();
        const page = await json(base+"/state?for=light&base="+encodeURIComponent(tag));
        times.push(Math.round(performance.now()-start));
        reads.push(calls);
        assert.equal(page.body.delta,true);
        assert.deepEqual(page.body.lists.lines.put.map(l=>[l.id,l.runStarted]),[[slug,run.started]]);
        tag = page.body.tag;
      }
      assert.equal((await json(base+"/state?for=light&base="+encodeURIComponent(tag))).body.same,true);
    } finally {
      service.localRunEntries = entries;
      for (let i = 0; i < active; i++) service.runs.delete(service.key(project,"example-"+i));
    }
    if (busy) t.diagnostic(JSON.stringify({size,active,reads,times,medianMs:[...times].sort((a,b)=>a-b)[Math.floor(samples/2)]}));
    assert.ok(Math.min(...reads) < size, "run ownership must not be enumerated for each Task: "+reads);
    if (busy) return;
    await service.cachedStateAsync(project);
  }
  const walk = t.mock.method(service.store,"everydayWalk");
  const generate = t.mock.method(service.store,"syncGenerated");
  const scan = t.mock.method(service.store,"scanLinesAsync");
  // The state made in one go holds the server for every Task there is. It is made in short turns from sending to the Task's end,
  // but for one now and then, when a file changes while that is under way.
  const rebuild = t.mock.method(service,"makeState");
  const timings = [];
  let rebuilt = 0;
  for(let i=0;i<samples;i++){
    for (const spy of [walk,generate,scan]) spy.mock.resetCalls();
    const before = service.folderWatch.mark(project.docsPath);
    const start = performance.now(), elapsed = ()=>Math.round(performance.now()-start);
    const reply = await json(base+"/orchestrator",{method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({requestId:crypto.randomUUID(),goal:"Fixture task "+i,preset:"auto"})});
    const ack = elapsed();
    assert.equal(reply.status,200,reply.text);
    const slug = reply.body.line;
    assert.equal(walk.mock.callCount(),0);
    assert.equal(scan.mock.callCount(),0);
    assert.ok(generate.mock.calls.every(c=>c.arguments[3]?.statusOnly));
    assert.equal((await service.openLineView(project,slug,{fast:true})).line.id,slug);
    const detail = elapsed();
    const page = await json(base+"/state?for=light");
    assert.ok(page.body.lines.some(l=>l.id===slug));
    timings.push({ack,detail,list:elapsed()});
    await until(()=>!service.runs.size && !service.startingWorks.size && F.parseLine(service.readDoc(project,slug)).status==="done","fixture completion",30000);
    const changes = service.folderWatch.namesSince(project.docsPath, before);
    assert.ok(changes?.includes(L.linePath(slug)), "recording the default route must preserve named writes for the next send");
    rebuilt += rebuild.mock.callCount(); rebuild.mock.resetCalls();
    await wait(150);
    await service.cachedStateAsync(project);
  }
  assert.ok(rebuilt < samples, `the whole state made in one go ${rebuilt} times for ${samples} Tasks`);
  if(large){
    const median = key=>timings.map(row=>row[key]).sort((a,b)=>a-b)[Math.floor(samples/2)];
    t.diagnostic(JSON.stringify({size,onBranch,backend:service.projectIndex.backend,node:process.version,platform:process.platform,
      samplesMs:timings,medianMs:{ack:median("ack"),detail:median("detail"),list:median("list")}}));
  }
});
