"use strict";

require("../helpers/safety.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createHomeMetricsDb } = require("../../modules/insights/home-metrics-db.js");

function makeTmp(label) {
  fs.mkdirSync(os.tmpdir(), { recursive:true });
  return fs.mkdtempSync(path.join(os.tmpdir(), `penecho-home-metrics-${label}-`));
}

test("home-metrics-db persists visits across reopen, enforces MAX(visited_at), clamps future timestamps, trims >200, and never touches docsPath", t => {
  const stateDir = makeTmp("state");
  const docsDir = makeTmp("docs");
  t.after(() => {
    fs.rmSync(stateDir, { recursive:true, force:true });
    fs.rmSync(docsDir, { recursive:true, force:true });
  });

  const now = 1_760_000_000_000;
  let db = createHomeMetricsDb({ directory:stateDir });
  t.after(() => db?.close?.());

  // Seed + visits with Unicode/CJK slug, future timestamp clamp, and invalid slugs ignored
  const v1 = db.recordVisits("proj-1", {
    seed:{
      "alpha-task":now - 5000,
      "首页优化-2026":now - 2000,
      "../escape":now,
      "bad/slash":now,
      "bad\\backslash":now,
      ".":now,
      "..":now,
      "":"bad",
      ["x".repeat(201)]:now,
      "bad\0nul":now,
    },
    visits:{
      "alpha-task":now - 1000,
      "future-task":now + 9_999_999,
      "zero-ts":0,
      "neg-ts":-5,
      "nan-ts":"nope",
    },
  }, now);

  assert.equal(v1["future-task"], now + 60000);
  assert.equal(v1["alpha-task"], now - 1000);
  assert.equal(v1["首页优化-2026"], now - 2000);
  assert.equal("../escape" in v1, false);
  assert.equal("bad/slash" in v1, false);
  assert.equal("bad\\backslash" in v1, false);
  assert.equal("." in v1, false);
  assert.equal(".." in v1, false);
  assert.equal("zero-ts" in v1, false);
  assert.equal("neg-ts" in v1, false);
  assert.equal("nan-ts" in v1, false);

  // Older timestamp must never overwrite newer MAX(visited_at)
  const v2 = db.recordVisits("proj-1", { visits:{ "alpha-task":now - 90_000 } }, now);
  assert.equal(v2["alpha-task"], now - 1000);

  // Insert 230 visits to verify per-project trim to 200 and getVisits cap of 40 ordered DESC
  const bulk = {};
  for (let i = 1; i <= 230; i++) bulk[`task-${String(i).padStart(3, "0")}`] = now - (300 - i) * 1000;
  const v3 = db.recordVisits("proj-1", { visits:bulk }, now);
  const keys = Object.keys(v3);
  assert.equal(keys.length, 40);
  assert.equal(keys[0], "future-task");
  assert.equal(keys[1], "alpha-task");
  assert.equal(keys[2], "首页优化-2026");
  assert.equal(keys[3], "task-230");
  assert.equal(v3["task-230"] > v3["task-229"], true);

  // Close and reopen: verify persistence and trim <= 200
  db.close();
  assert.equal(fs.existsSync(path.join(stateDir, "home-metrics.sqlite")), true);
  assert.deepEqual(fs.readdirSync(docsDir), []);

  db = createHomeMetricsDb({ directory:stateDir });
  const reopened40 = db.getVisits("proj-1");
  assert.equal(Object.keys(reopened40).length, 40);
  assert.equal(reopened40["future-task"], now + 60000);
  assert.equal(reopened40["task-230"], now - 70 * 1000);

  const reopenedAll = db.getVisits("proj-1", 500);
  assert.ok(Object.keys(reopenedAll).length <= 200);
  assert.equal("task-001" in reopenedAll, false);
});

test("home-metrics-db renameVisit moves and merges keeping MAX(visited_at) across reopen", t => {
  const stateDir = makeTmp("rename");
  t.after(() => fs.rmSync(stateDir, { recursive:true, force:true }));

  const now = 1_760_000_000_000;
  let db = createHomeMetricsDb({ directory:stateDir });
  t.after(() => db?.close?.());

  db.recordVisits("proj-1", { visits:{ "old-slug":now - 1000, "target-slug":now - 5000, "other-slug":now - 2000 } }, now);
  db.renameVisit("proj-1", "old-slug", "target-slug");
  const afterMerge = db.getVisits("proj-1");
  assert.equal("old-slug" in afterMerge, false);
  assert.equal(afterMerge["target-slug"], now - 1000);

  // Rename to brand-new slug
  db.renameVisit("proj-1", "other-slug", "renamed-slug");
  db.close();

  db = createHomeMetricsDb({ directory:stateDir });
  const reopened = db.getVisits("proj-1");
  assert.equal("other-slug" in reopened, false);
  assert.equal(reopened["renamed-slug"], now - 2000);
  assert.equal(reopened["target-slug"], now - 1000);
});

test("home-metrics-db syncProject persists findings & model runs across reopen and skips unchanged (stateRev, recordsVer)", t => {
  const stateDir = makeTmp("sync");
  t.after(() => fs.rmSync(stateDir, { recursive:true, force:true }));

  const now = 1_760_000_000_000;
  let db = createHomeMetricsDb({ directory:stateDir });
  t.after(() => db?.close?.());

  const finding1 = {
    projectId:"proj-1",
    slug:"fix-auth",
    workId:"work-2",
    title:"Fix auth flow",
    workflowId:"large-feature",
    workflowName:"Large feature",
    stepId:"review",
    challengerIds:["code-review", "acceptance-review"],
    challengerName:"Code review + Acceptance review",
    categoryId:"code",
    categoryName:"Code / Bug",
    reviewerModel:"claude-opus-4-6",
    p0:1,
    p1:1,
    p2:0,
    p3:0,
    serious:true,
    status:"fixed",
    fixed:true,
    open:false,
    findings:[{ sev:"P0", text:"Session token leaked in query string" }],
    checkedAt:now - 3600_000,
  };
  const run1 = {
    projectId:"proj-1",
    slug:"fix-auth",
    workId:"work-1",
    runner:"claude",
    model:"claude-opus-4-6",
    effort:"high",
    role:"Coding",
    scope:"standard",
    state:"done",
    score:4.8,
    verdict:"ready",
    durationMs:45_000,
    isReview:false,
    p0:0,
    p1:0,
    fixed:false,
    routeSource:"workflow",
    createdAt:now - 7200_000,
  };

  db.syncProject({
    projectId:"proj-1",
    stateRev:"rev-1",
    recordsVer:"rec-1",
    findingsRows:[finding1],
    modelRunRows:[run1],
  });

  // Calling syncProject again with identical (stateRev, recordsVer) must skip writes
  db.syncProject({
    projectId:"proj-1",
    stateRev:"rev-1",
    recordsVer:"rec-1",
    findingsRows:[],
    modelRunRows:[],
  });

  let findings = db.queryWorkflowFindings("proj-1", now - 86_400_000);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].slug, "fix-auth");
  assert.deepEqual(findings[0].challengerIds, ["code-review", "acceptance-review"]);
  assert.deepEqual(findings[0].findings, [{ sev:"P0", text:"Session token leaked in query string" }]);
  assert.equal(findings[0].fixed, true);

  let runs = db.queryModelRoleRuns(["proj-1"], now - 86_400_000);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].model, "claude-opus-4-6");
  assert.equal(runs[0].score, 4.8);
  assert.equal(runs[0].routeSource, "workflow");

  // Close & reopen: rows persist
  db.close();
  db = createHomeMetricsDb({ directory:stateDir });
  findings = db.queryWorkflowFindings("proj-1", now - 86_400_000);
  runs = db.queryModelRoleRuns(["proj-1"], now - 86_400_000);
  assert.equal(findings.length, 1);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].routeSource, "workflow");

  // Changing recordsVer replaces the project's rows atomically
  db.syncProject({
    projectId:"proj-1",
    stateRev:"rev-1",
    recordsVer:"rec-2",
    findingsRows:[],
    modelRunRows:[{ ...run1, workId:"work-9", score:4.2, verdict:"caveats" }],
  });
  assert.equal(db.queryWorkflowFindings("proj-1", 0).length, 0);
  const updatedRuns = db.queryModelRoleRuns(["proj-1"], 0);
  assert.equal(updatedRuns.length, 1);
  assert.equal(updatedRuns[0].workId, "work-9");
  assert.equal(updatedRuns[0].score, 4.2);
});

test("home-metrics-db auto-recovers when home-metrics.sqlite is overwritten with corrupt bytes", t => {
  const stateDir = makeTmp("corrupt");
  t.after(() => fs.rmSync(stateDir, { recursive:true, force:true }));

  const now = 1_760_000_000_000;
  let db = createHomeMetricsDb({ directory:stateDir });
  db.recordVisits("proj-1", { visits:{ "before-corrupt":now - 500 } }, now);
  db.close();

  const dbFile = path.join(stateDir, "home-metrics.sqlite");
  fs.writeFileSync(dbFile, "THIS IS COMPLETELY CORRUPT NON-SQLITE GARBAGE BYTES!!!".repeat(50));
  fs.writeFileSync(`${dbFile}-wal`, "GARBAGE WAL");
  fs.writeFileSync(`${dbFile}-shm`, "GARBAGE SHM");

  db = createHomeMetricsDb({ directory:stateDir });
  t.after(() => db?.close?.());

  const visits = db.recordVisits("proj-1", { visits:{ "after-recovery":now } }, now);
  assert.deepEqual(visits, { "after-recovery":now });

  db.close();
  db = createHomeMetricsDb({ directory:stateDir });
  assert.deepEqual(db.getVisits("proj-1"), { "after-recovery":now });

  // Verify WAL mode and user_version = 3, and schema mismatch rebuilds cache tables while preserving line_visits
  const { loadSqlite } = require("../../packages/platform/sqlite.js");
  const sqlite = loadSqlite();
  if (sqlite?.DatabaseSync) {
    db.close();
    const raw = new sqlite.DatabaseSync(dbFile);
    assert.equal(String(raw.prepare("PRAGMA journal_mode").get().journal_mode).toLowerCase(), "wal");
    assert.equal(Number(raw.prepare("PRAGMA user_version").get().user_version), 3);
    raw.exec("PRAGMA user_version = 99;");
    raw.close();

    db = createHomeMetricsDb({ directory:stateDir });
    assert.deepEqual(db.getVisits("proj-1"), { "after-recovery":now });
    db.recordVisits("proj-1", { visits:{ "after-reset":now + 10 } }, now + 10);
    db.close();

    const check = new sqlite.DatabaseSync(dbFile);
    assert.equal(Number(check.prepare("PRAGMA user_version").get().user_version), 3);
    check.close();
    db = createHomeMetricsDb({ directory:stateDir });
    assert.deepEqual(db.getVisits("proj-1"), { "after-reset":now + 10, "after-recovery":now });
  }
});

test("home-metrics-db schema v1->v2 upgrade preserves line_visits, rebuilds cache tables, and persists routeSource", t => {
  const { loadSqlite } = require("../../packages/platform/sqlite.js");
  const sqlite = loadSqlite();
  if (!sqlite?.DatabaseSync) return;

  const stateDir = makeTmp("v1-to-v2");
  t.after(() => fs.rmSync(stateDir, { recursive:true, force:true }));
  const dbFile = path.join(stateDir, "home-metrics.sqlite");
  const now = 1_760_000_000_000;

  // Create a genuine v1 SQLite database (no route_source column on model_role_runs) with visits + cached rows.
  const raw = new sqlite.DatabaseSync(dbFile);
  raw.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE line_visits (
      project_id TEXT NOT NULL,
      slug TEXT NOT NULL,
      visited_at INTEGER NOT NULL,
      PRIMARY KEY (project_id, slug)
    );
    CREATE TABLE project_sync_meta (
      project_id TEXT PRIMARY KEY,
      state_rev TEXT NOT NULL,
      records_ver TEXT NOT NULL,
      synced_at INTEGER NOT NULL
    );
    CREATE TABLE workflow_findings (
      project_id TEXT NOT NULL,
      slug TEXT NOT NULL,
      work_id TEXT NOT NULL,
      checked_at INTEGER NOT NULL,
      PRIMARY KEY (project_id, slug, work_id)
    );
    CREATE TABLE model_role_runs (
      project_id TEXT NOT NULL,
      slug TEXT NOT NULL,
      work_id TEXT NOT NULL,
      runner TEXT NOT NULL,
      model TEXT NOT NULL,
      effort TEXT NOT NULL,
      role TEXT NOT NULL,
      scope TEXT NOT NULL,
      state TEXT NOT NULL,
      score REAL,
      verdict TEXT NOT NULL,
      duration_ms INTEGER,
      is_review INTEGER NOT NULL,
      p0 INTEGER NOT NULL,
      p1 INTEGER NOT NULL,
      fixed INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (project_id, slug, work_id, role)
    );
    PRAGMA user_version = 1;
  `);
  raw.prepare("INSERT INTO line_visits (project_id, slug, visited_at) VALUES (?, ?, ?)").run("proj-1", "keep-this-visit", now - 5000);
  raw.prepare("INSERT INTO line_visits (project_id, slug, visited_at) VALUES (?, ?, ?)").run("proj-1", "首页任务", now - 1000);
  raw.prepare("INSERT INTO project_sync_meta (project_id, state_rev, records_ver, synced_at) VALUES (?, ?, ?, ?)").run("proj-1", "rev-old", "rec-old", now - 1000);
  raw.prepare("INSERT INTO model_role_runs VALUES ('proj-1','old','w1','claude','claude-opus-4-6','high','Coding','standard','done',4.5,'ready',1000,0,0,0,0,?)").run(now - 2000);
  raw.close();

  // Open with createHomeMetricsDb -> should upgrade to v2, preserve visits, drop stale cache tables.
  let db = createHomeMetricsDb({ directory:stateDir });
  t.after(() => db?.close?.());

  assert.deepEqual(db.getVisits("proj-1"), { "首页任务":now - 1000, "keep-this-visit":now - 5000 });
  assert.equal(db.getSyncMeta("proj-1"), null);
  assert.deepEqual(db.queryModelRoleRuns(["proj-1"], 0), []);

  // Now sync v2 model_role_runs with routeSource and verify persistence across reopen.
  db.syncProject({
    projectId:"proj-1",
    stateRev:"rev-2",
    recordsVer:"rec-2",
    findingsRows:[],
    modelRunRows:[
      {
        projectId:"proj-1", slug:"s1", workId:"w1", runner:"claude", model:"claude-opus-4-6", effort:"high",
        role:"Coding", scope:"standard", state:"done", score:4.8, verdict:"ready", durationMs:2000,
        isReview:false, p0:0, p1:0, fixed:false, routeSource:"workflow", createdAt:now - 300,
      },
      {
        projectId:"proj-1", slug:"s2", workId:"w2", runner:"codex", model:"gpt-5.2", effort:"medium",
        role:"Coding", scope:"standard", state:"done", score:4.5, verdict:"ready", durationMs:1500,
        isReview:false, p0:0, p1:0, fixed:false, routeSource:"autopilot", createdAt:now - 200,
      },
      {
        projectId:"proj-1", slug:"s3", workId:"w3", runner:"gemini", model:"gemini-3-pro", effort:"high",
        role:"Design", scope:"standard", state:"done", score:4.2, verdict:"caveats", durationMs:1800,
        isReview:false, p0:0, p1:0, fixed:false, routeSource:"manual", createdAt:now - 100,
      },
    ],
  });
  db.close();

  const check = new sqlite.DatabaseSync(dbFile);
  assert.equal(Number(check.prepare("PRAGMA user_version").get().user_version), 3);
  check.close();

  db = createHomeMetricsDb({ directory:stateDir });
  assert.deepEqual(db.getVisits("proj-1"), { "首页任务":now - 1000, "keep-this-visit":now - 5000 });
  const runs = db.queryModelRoleRuns(["proj-1"], 0);
  assert.equal(runs.length, 3);
  assert.equal(runs.find(r => r.workId === "w1").routeSource, "workflow");
  assert.equal(runs.find(r => r.workId === "w2").routeSource, "autopilot");
  assert.equal(runs.find(r => r.workId === "w3").routeSource, "manual");
});

test("home-metrics-db degrades cleanly to in-memory Map fallback when SQLite is unavailable or directory is falsy", () => {
  const now = 1_760_000_000_000;
  for (const opts of [{ directory:"" }, { directory:"/tmp/unused", loadSqlite:() => null }]) {
    const db = createHomeMetricsDb(opts);
    const visits = db.recordVisits("proj-mem", { visits:{ "line-a":now - 100, "line-b":now } }, now);
    assert.deepEqual(Object.keys(visits), ["line-b", "line-a"]);
    db.renameVisit("proj-mem", "line-a", "line-c");
    assert.equal(db.getVisits("proj-mem")["line-c"], now - 100);
    assert.equal("line-a" in db.getVisits("proj-mem"), false);

    db.syncProject({
      projectId:"proj-mem",
      stateRev:"r1",
      recordsVer:"v1",
      findingsRows:[{
        projectId:"proj-mem", slug:"line-b", workId:"w1", title:"Line B", workflowId:"coding", workflowName:"Coding",
        stepId:"review", challengerIds:["code-review"], challengerName:"Code review", categoryId:"code", categoryName:"Code / Bug",
        reviewerModel:"gpt-5", p0:0, p1:1, p2:0, p3:0, serious:true, status:"open", fixed:false, open:true,
        findings:[{ sev:"P1", text:"Null deref" }], checkedAt:now - 50,
      }],
      modelRunRows:[{
        projectId:"proj-mem", slug:"line-b", workId:"w1", runner:"codex", model:"gpt-5", effort:"high", role:"Review",
        scope:"standard", state:"done", score:null, verdict:"", durationMs:12000, isReview:true, p0:0, p1:1, fixed:false, routeSource:"workflow", createdAt:now - 50,
      }],
    });
    assert.equal(db.queryWorkflowFindings("proj-mem", now - 1000).length, 1);
    const memRuns = db.queryModelRoleRuns(["proj-mem"], now - 1000);
    assert.equal(memRuns.length, 1);
    assert.equal(memRuns[0].routeSource, "workflow");
    db.close();
  }
});

test("home-metrics-db feedbackLabelsVersion tracks per-project and global writes across updates, reopen, schema rebuild, upgrade, and memory fallback", t => {
  const { loadSqlite } = require("../../packages/platform/sqlite.js");
  const stateDir = makeTmp("label-ver");
  t.after(() => fs.rmSync(stateDir, { recursive:true, force:true }));

  let db = createHomeMetricsDb({ directory:stateDir });
  t.after(() => db?.close?.());

  const hashA = "0123456789abcdef";
  const hashB = "fedcba9876543210";

  assert.equal(db.feedbackLabelsVersion("proj-1"), 0);
  assert.equal(db.feedbackLabelsVersion(), 0);

  // Invalid write does not bump version
  assert.equal(db.setWorkFeedbackLabel({ projectId:"proj-1", slug:"s1", workId:"w1", askHash:"bad", label:"N", source:"model", labeledAt:1000 }), false);
  assert.equal(db.feedbackLabelsVersion("proj-1"), 0);
  assert.equal(db.feedbackLabelsVersion(), 0);

  // First write bumps proj-1 and global, not proj-2
  assert.equal(db.setWorkFeedbackLabel({ projectId:"proj-1", slug:"s1", workId:"w1", askHash:hashA, label:"N", source:"model", labeledAt:1000 }), true);
  assert.equal(db.feedbackLabelsVersion("proj-1"), 1);
  assert.equal(db.feedbackLabelsVersion("proj-2"), 0);
  assert.equal(db.feedbackLabelsVersion(), 1);

  // Updating the same Work's label even with the exact same labeledAt still bumps version
  assert.equal(db.setWorkFeedbackLabel({ projectId:"proj-1", slug:"s1", workId:"w1", askHash:hashA, label:"C", source:"model", labeledAt:1000 }), true);
  assert.equal(db.feedbackLabelsVersion("proj-1"), 2);
  assert.equal(db.feedbackLabelsVersion(), 2);

  // Writing to another project bumps that project and global only
  assert.equal(db.setWorkFeedbackLabel({ projectId:"proj-2", slug:"s2", workId:"w2", askHash:hashB, label:"R", source:"model", labeledAt:2000 }), true);
  assert.equal(db.feedbackLabelsVersion("proj-1"), 2);
  assert.equal(db.feedbackLabelsVersion("proj-2"), 1);
  assert.equal(db.feedbackLabelsVersion(), 3);

  // Persists across close & reopen and survives schema rebuild
  db.close();
  const sqlite = loadSqlite();
  if (sqlite?.DatabaseSync) {
    const raw = new sqlite.DatabaseSync(path.join(stateDir, "home-metrics.sqlite"));
    raw.exec("PRAGMA user_version = 99;");
    raw.close();
  }
  db = createHomeMetricsDb({ directory:stateDir });
  assert.equal(db.feedbackLabelsVersion("proj-1"), 2);
  assert.equal(db.feedbackLabelsVersion("proj-2"), 1);
  assert.equal(db.feedbackLabelsVersion(), 3);

  // Pre-existing v3 DB with work_feedback_labels rows but no work_feedback_meta table seeds version from existing rows
  if (sqlite?.DatabaseSync) {
    const legacyDir = makeTmp("label-ver-legacy");
    t.after(() => fs.rmSync(legacyDir, { recursive:true, force:true }));
    const raw = new sqlite.DatabaseSync(path.join(legacyDir, "home-metrics.sqlite"));
    raw.exec(`
      CREATE TABLE work_feedback_labels (
        project_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        work_id TEXT NOT NULL,
        ask_hash TEXT NOT NULL,
        label TEXT NOT NULL CHECK(label IN ('C','R','N','X')),
        source TEXT NOT NULL CHECK(source IN ('model','rule')),
        model TEXT NOT NULL DEFAULT '',
        labeled_at INTEGER NOT NULL,
        PRIMARY KEY (project_id, slug, work_id)
      );
      PRAGMA user_version = 3;
    `);
    raw.prepare("INSERT INTO work_feedback_labels VALUES ('proj-old','s1','w1',?, 'N','model','',100)").run(hashA);
    raw.prepare("INSERT INTO work_feedback_labels VALUES ('proj-old','s1','w2',?, 'N','model','',200)").run(hashB);
    raw.close();

    const upgraded = createHomeMetricsDb({ directory:legacyDir });
    t.after(() => upgraded.close());
    assert.equal(upgraded.feedbackLabelsVersion("proj-old"), 2);
    assert.equal(upgraded.feedbackLabelsVersion(), 2);
  }

  // In-memory fallback tracks versions identically
  for (const opts of [{ directory:"" }, { directory:"/tmp/unused", loadSqlite:() => null }]) {
    const mem = createHomeMetricsDb(opts);
    assert.equal(mem.feedbackLabelsVersion("proj-mem"), 0);
    assert.equal(mem.feedbackLabelsVersion(), 0);
    assert.equal(mem.setWorkFeedbackLabel({ projectId:"proj-mem", slug:"s1", workId:"w1", askHash:hashA, label:"N", source:"model", labeledAt:10 }), true);
    assert.equal(mem.feedbackLabelsVersion("proj-mem"), 1);
    assert.equal(mem.feedbackLabelsVersion(), 1);
    assert.equal(mem.setWorkFeedbackLabel({ projectId:"proj-mem", slug:"s1", workId:"w1", askHash:hashA, label:"C", source:"model", labeledAt:10 }), true);
    assert.equal(mem.feedbackLabelsVersion("proj-mem"), 2);
    assert.equal(mem.feedbackLabelsVersion(), 2);
    mem.close();
  }
});

test("a changed statistics revision only writes changed model runs", t => {
  const sqlite = require("../../packages/platform/sqlite.js").loadSqlite();
  if (!sqlite?.DatabaseSync) return t.skip("SQLite unavailable");
  const dir = makeTmp("incremental"), db = createHomeMetricsDb({ directory:dir });
  const rows = ["a", "b"].map(slug => ({ slug, workId:"one", role:"Build", runner:"test", model:"model", createdAt:100 }));
  const sync = rev => db.syncProject({ projectId:"p", stateRev:rev, modelRunRows:rows });
  sync("1");
  const raw = new sqlite.DatabaseSync(path.join(dir, "home-metrics.sqlite"));
  t.after(() => { raw.close(); db.close(); fs.rmSync(dir, { recursive:true, force:true }); });
  raw.exec("CREATE TABLE edits(slug TEXT); CREATE TRIGGER inserted AFTER INSERT ON model_role_runs BEGIN INSERT INTO edits VALUES (new.slug); END");
  sync("2");
  rows[0].score = 4;
  sync("3");
  rows.shift();
  sync("4");
  assert.deepEqual(raw.prepare("SELECT slug FROM edits").all().map(r => r.slug), ["a"]);
  assert.deepEqual(raw.prepare("SELECT slug FROM model_role_runs").all().map(r => r.slug), ["b"]);
});
