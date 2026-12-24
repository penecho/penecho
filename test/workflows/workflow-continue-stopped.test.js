"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Service } = require("../../modules/lines/service.js");
const { antigravityStamp } = require("../../modules/agents/conversations.js");
const F = require("../../modules/projects/format.js");
const { loadSqlite } = require("../../packages/platform/sqlite.js");

function writeAntigravityStore(cliHome, { sessionId, cwd, title = "Round table", status = "CASCADE_RUN_STATUS_RUNNING", updatedAt, transcriptLines = [], transcriptMtimeMs = 0 }) {
  const sqlite = loadSqlite();
  assert.ok(sqlite, "node:sqlite is required for Antigravity summary DB test");
  fs.mkdirSync(cliHome, { recursive:true });
  const dbPath = path.join(cliHome, "conversation_summaries.db");
  const db = new sqlite.DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS conversation_summaries (
        conversation_id TEXT PRIMARY KEY,
        title TEXT,
        last_modified_time TEXT,
        workspace_uris TEXT,
        status TEXT,
        source TEXT,
        parent_conversation_id TEXT,
        nesting_depth INTEGER,
        app_data_dir TEXT
      );
    `);
    const iso = new Date(updatedAt).toISOString();
    const uris = JSON.stringify([`file://${cwd}`]);
    db.prepare(`
      INSERT OR REPLACE INTO conversation_summaries
      (conversation_id, title, last_modified_time, workspace_uris, status, source, parent_conversation_id, nesting_depth, app_data_dir)
      VALUES (?, ?, ?, ?, ?, 'cli', '', 0, ?)
    `).run(sessionId, title, iso, uris, status, cliHome);
  } finally {
    db.close();
  }
  const logDir = path.join(cliHome, "brain", sessionId, ".system_generated", "logs");
  fs.mkdirSync(logDir, { recursive:true });
  const transcriptFile = path.join(logDir, "transcript_full.jsonl");
  fs.writeFileSync(transcriptFile, transcriptLines.map(o => JSON.stringify(o)).join("\n") + (transcriptLines.length ? "\n" : ""));
  if (transcriptMtimeMs > 0) {
    const sec = transcriptMtimeMs / 1000;
    fs.utimesSync(transcriptFile, sec, sec);
  }
  return { dbPath, transcriptFile };
}

async function until(find, what = "condition", timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const value = find();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

function makeFixture(t, { antigravity = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wf-continue-"));
  const directory = path.join(root, "state");
  const agyCliHome = path.join(root, ".gemini", "antigravity-cli");
  const agyDesktopHome = path.join(root, ".gemini", "antigravity");
  fs.mkdirSync(directory, { recursive:true });
  const script = path.join(root, "runner.cjs");
  fs.writeFileSync(script, `
const plan = JSON.parse(process.argv[2]), resume = process.argv[3], say = o => console.log(JSON.stringify(o));
require("node:readline").createInterface({ input:process.stdin }).once("line", line => {
  require("node:fs").writeFileSync(plan.promptFile, JSON.parse(line).message.content.map(p => p.text || "").join(""));
  const id = resume || plan.session;
  say({ type:"system", subtype:"init", session_id:id, model:"fixture" });
  if (plan.result) say({ type:"assistant", message:{ id:plan.promptFile, model:"fixture", usage:{ input_tokens:20, cache_read_input_tokens:0, cache_creation_input_tokens:0, output_tokens:20 }, content:[{ type:"text", text:plan.result }] } });
  setTimeout(() => { say({ type:"result", session_id:id, is_error:false, result:plan.result || "Done." }); process.stdin.unref(); }, plan.delay || 5);
});`);
  const calls = [], plans = [];
  const avail = [
    { id:"claude", name:"Claude Code", available:true },
    { id:"codex", name:"Codex", available:true },
    ...(antigravity ? [{ id:"antigravity", name:"Antigravity", available:true }] : []),
  ];
  const agents = {
    available:() => avail,
    command:(agent, { workdir, resume }) => {
      const plan = { session:`session-${calls.length + 1}`, ...(plans.shift() || {}), promptFile:path.join(root, `prompt-${calls.length}`) };
      calls.push({ agent, resume, prompt:() => fs.readFileSync(plan.promptFile, "utf8") });
      return { command:process.execPath, args:[script, JSON.stringify(plan), resume || ""], cwd:workdir, input:"stream-json", ownInstructions:true };
    },
  };
  const presets = [
    { id:"p-claude", name:"Claude Code · opus", agent:"claude", model:"claude-opus-4-6", effort:"high", available:true, showInPicker:true, allowDelegation:true },
    { id:"p-codex", name:"Codex · gpt-5", agent:"codex", model:"gpt-5.3-codex", effort:"high", available:true, showInPicker:true, allowDelegation:true },
    ...(antigravity ? [{ id:"p-agy", name:"Antigravity · gemini-4-neon · xhigh effort", agent:"antigravity", model:"gemini-4-neon", effort:"xhigh", available:true, showInPicker:true, allowDelegation:true }] : []),
  ];
  const convEnv = antigravity ? { HOME:root, ANTIGRAVITY_CLI_HOME:agyCliHome, ANTIGRAVITY_HOME:agyDesktopHome } : {};
  const openService = () => {
    const svc = new Service({ directory, agents, autoWatch:false, memory:{ home:root, env:{} }, conversations:{ home:root, env:convEnv } });
    svc.presets = { list:() => ({ presets, default:antigravity ? "p-agy" : "p-claude" }), get:id => presets.find(p => p.id === id) || null, handOver:p => (p && !p.auto ? { model:p.model, effort:p.effort } : {}), nameFor:p => p?.name || p?.agent || "" };
    return svc;
  };
  let service = openService();
  let project = service.store.create({ name:"Continue test", docsPath:path.join(root, "docs") });
  project.follow = antigravity;
  service.store.save();
  t.after(async () => {
    for (const job of service.runningJobs()) await service.stopWork(project, job.slug).catch(() => {});
    service.close();
    fs.rmSync(root, { recursive:true, force:true });
  });
  const restart = () => {
    service.close();
    service = openService();
    project = service.store.projects.find(p => p.id === project.id) || service.store.projects[0];
    project.follow = antigravity;
    return { service, project };
  };
  const doc = slug => F.parseLine(service.readDoc(project, slug));
  const contract = slug => JSON.parse(fs.readFileSync(path.join(project.docsPath, "works", slug, "wf-run-1.contract.json"), "utf8"));
  return { root, directory, agyCliHome, get service() { return service; }, get project() { return project; }, restart, calls, plans, doc, contract };
}

// Continue on a workflow step the person stopped resumes its session, and the workflow runs on from that step (PE-2300):
// before, the run stayed "workflow state: stopped", so the Line finished after the one Work and the later steps never ran.
test("Continue on a stopped workflow step resumes its session, updates the contract, and runs the next step", async t => {
  const f = makeFixture(t);
  f.plans.push(
    { delay:15_000, result:'<!-- penecho: workflow="small-bug-fix" -->\nFixing...' },
    { delay:400, result:"Applied fix." },
    { result:"Clean.\nReview: P0=0 P1=0 P2=0 P3=0" },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix the null check in the parser", topic:"new", preset:"p-claude" });
  await until(() => f.calls.length === 1 && f.doc(slug).front["workflow run"] && f.service.heldWorks(f.project, slug).length === 1, "Step 1 running inside the workflow");
  const work = f.doc(slug).steps.find(F.AGENT_LIKE);
  await f.service.stopWork(f.project, slug);
  await until(() => !f.service.heldWorks(f.project, slug).length, "Work stopped");
  const stopped = f.doc(slug);
  assert.equal(stopped.status, "stopped");
  assert.equal(stopped.front["workflow state"], "stopped");
  const station = f.service.stateOf(f.project).lines.find(l => l.id === slug).stations.find(s => s.id === work.id);
  assert.equal(station.canContinue, true, "the stopped Work offers Continue");

  assert.deepEqual(await f.service.act(f.project, slug, "continue", { step:work.id }), { ok:true, step:work.id });
  const midContract = f.contract(slug);
  assert.equal(midContract.state, "running", "contract transitions back to running on Continue");
  assert.equal(midContract.activeWorkId, work.id, "contract records the continued Work as activeWorkId");
  assert.equal(midContract.steps.fix?.rounds?.["1"]?.status, "running", "continued workflow step round returns to running");
  await until(() => f.calls.length >= 2, "Continue started the agent");
  assert.equal(f.calls[1].resume, "session-1", "Continue resumes the stopped Work's session");

  const done = await until(() => {
    const d = f.doc(slug);
    return !f.service.heldWorks(f.project, slug).length && !f.service.startingWorks.size && d.status !== "working" && d;
  }, "the Line to come to rest");
  assert.equal(f.calls.length, 3, "the workflow's next step ran after the continued Work");
  assert.match(f.calls[2].prompt(), new RegExp(work.id), "the next step checks the continued Work");
  assert.equal(done.front["workflow state"], "done", "the workflow finished instead of staying stopped");
});

// PE-2300: stopping an Antigravity run can leave CASCADE_RUN_STATUS_RUNNING in Antigravity's SQLite summary DB
// with timestamps older than PenEcho's stop cutoff. Polling that stale row must not flip turnOpen=true / lastAt=Date.now()
// and block Continue with 409 BUSY / SESSION_BUSY, while genuinely newer external activity after stop still blocks Continue.
test("Continue succeeds after manual Stop when Antigravity DB retains stale CASCADE_RUN_STATUS_RUNNING, and still blocks genuinely newer external runs", async t => {
  const f = makeFixture(t, { antigravity:true });
  const agySession = "11d060a2-1fbd-494f-9592-e20e7a9a42df";
  f.plans.push(
    { session:agySession, delay:15_000, result:'<!-- penecho: workflow="small-bug-fix" -->\nWorking...' },
    { result:"Applied fix after continue." },
    { result:"Clean.\nReview: P0=0 P1=0 P2=0 P3=0" },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix the null check in the parser", topic:"new", preset:"p-agy" });
  await until(() => f.calls.length === 1 && f.doc(slug).front["workflow run"] && f.service.heldWorks(f.project, slug).length === 1, "Antigravity Step 1 running inside workflow");
  const work = f.doc(slug).steps.find(F.AGENT_LIKE);

  // Simulate Antigravity's store right before Stop: summary DB says RUNNING, transcript has steps prior to Stop.
  const preStopAt = Date.now() - 1000;
  writeAntigravityStore(f.agyCliHome, {
    sessionId:agySession,
    cwd:f.project.docsPath,
    title:"Multi-Model Round Table Review",
    status:"CASCADE_RUN_STATUS_RUNNING",
    updatedAt:preStopAt,
    transcriptMtimeMs:preStopAt,
    transcriptLines:[
      { step_index:0, source:"USER_EXPLICIT", type:"USER_INPUT", status:"DONE", created_at:new Date(preStopAt - 5000).toISOString(), content:"Fix the null check" },
      { step_index:1, source:"MODEL", type:"GENERIC", status:"CANCELED", created_at:new Date(preStopAt).toISOString(), content:"Step was canceled" },
    ],
  });

  await f.service.stopWork(f.project, slug);
  await until(() => !f.service.heldWorks(f.project, slug).length, "Antigravity Work stopped");

  // Run scanAntigravity while SQLite STILL has stale CASCADE_RUN_STATUS_RUNNING from before Stop.
  const roots = await f.service.conversations.rootsOf(f.project);
  await f.service.conversations.scanAntigravity([{ project:f.project, roots }]);

  const rec = f.service.conversations.records[`antigravity:${agySession}`];
  assert.ok(rec, "Antigravity conversation record exists");
  assert.equal(rec.turnOpen, false, "stale pre-stop CASCADE_RUN_STATUS_RUNNING must not reopen turnOpen");
  assert.equal(rec.explicitIdle, true, "stale pre-stop Antigravity row stays explicitly idle");
  assert.equal(f.service.conversations.isActive(rec), false, "stopped Antigravity record is not treated as active");
  assert.equal(f.service.hasActiveOwner(f.project, slug), false, "stopped Task has no active owner");

  // Continue must succeed immediately (previously threw 409 BUSY before touching any file).
  assert.deepEqual(await f.service.act(f.project, slug, "continue", { step:work.id }), { ok:true, step:work.id });
  await until(() => f.calls.length >= 2, "Continue started the Antigravity agent");
  assert.equal(f.calls[1].resume, agySession, "Continue resumes the stopped Antigravity session");

  const done = await until(() => {
    const d = f.doc(slug);
    return !f.service.heldWorks(f.project, slug).length && !f.service.startingWorks.size && d.status !== "working" && d;
  }, "continued Antigravity workflow to finish");
  assert.equal(f.calls.length, 3, "review step ran after continued Antigravity Step 1");
  assert.equal(done.front["workflow state"], "done", "workflow finished cleanly");

  // Opposite guard: genuinely NEW external Antigravity activity strictly after stopCutoff must still mark turnOpen=true and block Continue.
  const f2 = makeFixture(t, { antigravity:true });
  const extSession = "22d060a2-1fbd-494f-9592-e20e7a9a42df";
  f2.plans.push({ session:extSession, delay:15_000, result:"Working..." });
  const { slug:slug2 } = await f2.service.request(f2.project, { text:"External resume guard", topic:"new", preset:"p-agy" });
  await until(() => f2.calls.length === 1 && f2.service.heldWorks(f2.project, slug2).length === 1 && f2.service.conversations.records[`antigravity:${extSession}`], "second Antigravity Work running with bound session");
  const work2 = f2.doc(slug2).steps.find(F.AGENT_LIKE);
  await f2.service.stopWork(f2.project, slug2);
  await until(() => !f2.service.heldWorks(f2.project, slug2).length, "second Antigravity Work stopped");

  const rec2 = f2.service.conversations.records[`antigravity:${extSession}`];
  const afterCutoff = Math.max(rec2.skipUntil || 0, rec2.runEndedAt || 0) + 5000;
  writeAntigravityStore(f2.agyCliHome, {
    sessionId:extSession,
    cwd:f2.project.docsPath,
    title:"External resume guard",
    status:"CASCADE_RUN_STATUS_RUNNING",
    updatedAt:afterCutoff,
    transcriptMtimeMs:afterCutoff,
    transcriptLines:[
      { step_index:0, source:"USER_EXPLICIT", type:"USER_INPUT", status:"DONE", created_at:new Date(afterCutoff).toISOString(), content:"New message sent in Antigravity app" },
    ],
  });
  const roots2 = await f2.service.conversations.rootsOf(f2.project);
  await f2.service.conversations.scanAntigravity([{ project:f2.project, roots:roots2 }]);
  assert.equal(rec2.turnOpen, true, "genuinely newer external Antigravity turn marks turnOpen=true");
  await assert.rejects(
    () => f2.service.act(f2.project, slug2, "continue", { step:work2.id }),
    err => err?.status === 409 && (err.code === "BUSY" || err.code === "SESSION_BUSY"),
    "Continue still refuses when a genuinely newer external Antigravity turn is running",
  );
});

// P0 regression: an Antigravity session stopped under the previous reader already has a cached busy record
// (`turnOpen: true`, `explicitIdle: false`, recent `lastAt`, and matching `agStamp`) in conversations.json and
// `.penecho/imports/sessions/`. After restarting onto the fixed reader, an unchanged `agStamp` must still
// re-evaluate against `runEndedAt` once so Continue succeeds instead of failing with 409 BUSY, and skip on later ticks.
test("Continue recovers a previously cached busy Antigravity record even when agStamp is unchanged after restart", async t => {
  const f = makeFixture(t, { antigravity:true });
  const agySession = "33d060a2-1fbd-494f-9592-e20e7a9a42df";
  f.plans.push(
    { session:agySession, delay:15_000, result:'<!-- penecho: workflow="small-bug-fix" -->\nWorking...' },
    { result:"Applied fix after restart recovery." },
    { result:"Clean.\nReview: P0=0 P1=0 P2=0 P3=0" },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix cached stopped session", topic:"new", preset:"p-agy" });
  await until(() => f.calls.length === 1 && f.doc(slug).front["workflow run"] && f.service.heldWorks(f.project, slug).length === 1, "Antigravity Step 1 running");
  const work = f.doc(slug).steps.find(F.AGENT_LIKE);

  const preStopAt = Date.now() - 1000;
  const { transcriptFile } = writeAntigravityStore(f.agyCliHome, {
    sessionId:agySession,
    cwd:f.project.docsPath,
    title:"Cached stopped session",
    status:"CASCADE_RUN_STATUS_RUNNING",
    updatedAt:preStopAt,
    transcriptMtimeMs:preStopAt,
    transcriptLines:[
      { step_index:0, source:"USER_EXPLICIT", type:"USER_INPUT", status:"DONE", created_at:new Date(preStopAt - 5000).toISOString(), content:"Fix cached stopped session" },
      { step_index:1, source:"MODEL", type:"GENERIC", status:"CANCELED", created_at:new Date(preStopAt).toISOString(), content:"Step was canceled" },
    ],
  });

  await f.service.stopWork(f.project, slug);
  await until(() => !f.service.heldWorks(f.project, slug).length, "Antigravity Work stopped");

  // Populate the persisted cache with the exact stale busy state the previous reader wrote after Stop.
  const prevRec = f.service.conversations.records[`antigravity:${agySession}`];
  assert.ok(prevRec?.runEndedAt > 0, "stopWork recorded runEndedAt");
  const stat = fs.statSync(transcriptFile);
  const stamp = antigravityStamp(
    { file:transcriptFile, busy:true, status:"CASCADE_RUN_STATUS_RUNNING", title:"Cached stopped session", updated:preStopAt },
    stat,
  );
  Object.assign(prevRec, {
    file:transcriptFile,
    offset:stat.size,
    size:stat.size,
    updated:preStopAt,
    turnOpen:true,
    pendingTask:false,
    explicitIdle:false,
    lastAt:prevRec.runEndedAt + 2800,
    agStamp:stamp,
  });
  f.service.conversations.dirty = true;
  f.service.conversations.shared.save(f.project, prevRec);
  f.service.conversations.flush();

  // Restart onto a fresh Service (simulating server upgrade/restart with persisted conversations.json + shared import state).
  f.restart();
  const cached = f.service.conversations.records[`antigravity:${agySession}`];
  assert.equal(cached.turnOpen, true, "restarted service loaded the stale cached busy record");
  assert.equal(cached.agStamp, stamp, "restarted service kept the unchanged agStamp");

  let reads = 0;
  const origRead = f.service.conversations.readAntigravity.bind(f.service.conversations);
  f.service.conversations.readAntigravity = (...args) => { reads++; return origRead(...args); };

  const roots = await f.service.conversations.rootsOf(f.project);
  await f.service.conversations.scanAntigravity([{ project:f.project, roots }]);
  assert.equal(reads, 1, "first scan re-evaluates the stale cached busy record despite unchanged agStamp");
  assert.equal(cached.turnOpen, false, "recovery clears stale turnOpen on cached record");
  assert.equal(cached.pendingTask, false, "recovery clears stale pendingTask on cached record");
  assert.equal(cached.explicitIdle, true, "recovery marks cached pre-stop record explicitly idle");
  assert.equal(f.service.conversations.isActive(cached), false, "recovered record is no longer active");
  assert.equal(f.service.hasActiveOwner(f.project, slug), false, "recovered Task has no active owner");
  const sharedAfter = JSON.parse(fs.readFileSync(f.service.conversations.shared.file(f.project, cached), "utf8"));
  assert.equal(sharedAfter.record.turnOpen, false, "recovery persists cleared turnOpen to shared import state");
  assert.equal(sharedAfter.record.explicitIdle, true, "recovery persists explicitIdle=true to shared import state");

  // Second scan with the still-unchanged stamp must skip without re-taking the shared lock.
  await f.service.conversations.scanAntigravity([{ project:f.project, roots }]);
  assert.equal(reads, 1, "subsequent scan skips the now-idle unchanged entry");

  // Continue succeeds (previously failed 409 BUSY twice) and completes the workflow.
  assert.deepEqual(await f.service.act(f.project, slug, "continue", { step:work.id }), { ok:true, step:work.id });
  await until(() => f.calls.length >= 2, "Continue started the recovered Antigravity session");
  assert.equal(f.calls[1].resume, agySession, "Continue resumes the recovered session");
  const done = await until(() => {
    const d = f.doc(slug);
    return !f.service.heldWorks(f.project, slug).length && !f.service.startingWorks.size && d.status !== "working" && d;
  }, "recovered workflow to finish");
  assert.equal(f.calls.length, 3, "review step ran after recovered Continue");
  assert.equal(done.front["workflow state"], "done", "workflow finished cleanly");
});

// P1 regression: genuine external Antigravity activity strictly after runEndedAt but inside the 1-second skipUntil
// transcript-dedup grace window (e.g. +182 ms after Stop) must still be detected as busy and block Continue with 409,
// while keeping the skipUntil grace window separate for transcript deduplication.
test("Continue rejects genuine external Antigravity activity 182 ms after Stop while keeping skipUntil for transcript deduplication", async t => {
  const f = makeFixture(t, { antigravity:true });
  const extSession = "44d060a2-1fbd-494f-9592-e20e7a9a42df";
  f.plans.push({ session:extSession, delay:15_000, result:"Working..." });
  const { slug } = await f.service.request(f.project, { text:"Short post-stop external activity", topic:"new", preset:"p-agy" });
  await until(() => f.calls.length === 1 && f.service.heldWorks(f.project, slug).length === 1 && f.service.conversations.records[`antigravity:${extSession}`], "Antigravity Work running with bound session");
  const work = f.doc(slug).steps.find(F.AGENT_LIKE);

  await f.service.stopWork(f.project, slug);
  await until(() => !f.service.heldWorks(f.project, slug).length, "Antigravity Work stopped");

  const rec = f.service.conversations.records[`antigravity:${extSession}`];
  assert.ok(rec.runEndedAt > 0, "stopWork recorded actual runEndedAt");
  assert.ok(rec.skipUntil > rec.runEndedAt + 500, "skipUntil extends ~1 s beyond runEndedAt for transcript dedup");

  const asksBefore = f.doc(slug).steps.filter(s => s.kind === "ask").length;
  const externalAt = rec.runEndedAt + 182;
  assert.ok(externalAt > rec.runEndedAt && externalAt < rec.skipUntil, "external activity falls after runEndedAt but inside skipUntil grace window");

  writeAntigravityStore(f.agyCliHome, {
    sessionId:extSession,
    cwd:f.project.docsPath,
    title:"Short post-stop external activity",
    status:"CASCADE_RUN_STATUS_RUNNING",
    updatedAt:externalAt,
    transcriptMtimeMs:externalAt,
    transcriptLines:[
      { step_index:0, source:"USER_EXPLICIT", type:"USER_INPUT", status:"DONE", created_at:new Date(externalAt).toISOString(), content:"New message sent in Antigravity 182ms after stop" },
    ],
  });

  const roots = await f.service.conversations.rootsOf(f.project);
  await f.service.conversations.scanAntigravity([{ project:f.project, roots }]);

  assert.equal(rec.turnOpen, true, "external activity 182 ms after Stop marks turnOpen=true");
  assert.equal(rec.explicitIdle, false, "external activity 182 ms after Stop clears explicitIdle");
  assert.equal(f.service.conversations.isActive(rec), true, "external activity 182 ms after Stop is treated as active");
  assert.equal(f.doc(slug).steps.filter(s => s.kind === "ask").length, asksBefore, "skipUntil grace window still deduplicates transcript events");
  await assert.rejects(
    () => f.service.act(f.project, slug, "continue", { step:work.id }),
    err => err?.status === 409 && (err.code === "BUSY" || err.code === "SESSION_BUSY"),
    "Continue rejects concurrent external Antigravity activity 182 ms after Stop",
  );
});
