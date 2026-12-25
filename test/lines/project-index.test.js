"use strict";

require("../helpers/safety.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { loadSqlite } = require("../../packages/platform/sqlite.js");
const {
  createProjectIndex,
  SCHEMA_VERSION,
  ACTIVE_CONTRACT_STATES,
  isCorruptError,
} = require("../../modules/projects/project-index.js");

function makeTmp(label) {
  fs.mkdirSync(os.tmpdir(), { recursive: true });
  return fs.mkdtempSync(path.join(os.tmpdir(), `penecho-proj-index-${label}-`));
}

// Shared parity suite executed identically against SQLite, cloudOnly Map, and sqliteLoader: () => null.
async function runFullParityScenario(idx) {
  // Empty project returns null for meta & home counts
  assert.equal(idx.getProjectMeta("proj-1"), null);
  assert.equal(idx.getHomeCounts("proj-1"), null);
  assert.deepEqual(idx.queryLines("proj-1"), { items: [], total: 0, hasMore: false });

  // Seed contracts BEFORE snapshot to prove snapshot never wipes them
  const c1 = idx.upsertContract("proj-1", "task-alpha", {
    version: 1,
    run: 1,
    gen: 1,
    state: "done",
    workflowId: "coding",
    currentStep: "review",
    currentRound: 1,
    updatedAt: 1000,
    activeWorkId: "work-1",
    steps: { review: { rounds: { 1: { workId: "work-1", verdict: "PASS" } } } },
  });
  assert.equal(c1.runNum, 1);
  assert.equal(c1.state, "done");

  const c2 = idx.upsertContract("proj-1", "task-alpha", {
    version: 1,
    runNum: 2,
    gen: 4,
    state: "running",
    workflowId: "coding",
    currentStep: "implement",
    currentRound: 2,
    stopIntent: "",
    activeDispatchId: "disp-42",
    activeWorkId: "work-7",
    nextCheckAt: 5000,
    stalledReason: "",
    updatedAt: 2000,
    steps: { implement: { rounds: { 2: { workId: "work-7" } } } },
  });
  assert.equal(c2.runNum, 2);
  assert.equal(c2.activeDispatchId, "disp-42");
  assert.equal(c2.activeWorkId, "work-7");

  idx.upsertContract("proj-1", "task-beta", {
    runNum: 1,
    state: "waiting",
    workflowId: "feature-dev",
    currentStep: "grill",
    updatedAt: 1500,
  });
  idx.upsertContract("proj-2", "other-task", {
    runNum: 1,
    state: "stopping",
    workflowId: "small-bug-fix",
    stopIntent: "after-current",
    updatedAt: 1200,
  });
  idx.upsertContract("proj-2", "paused-task", {
    runNum: 1,
    state: "paused",
    workflowId: "coding",
    updatedAt: 900,
  });

  // Upsert snapshot with active lines, archived lines, and works
  const snapMeta = idx.upsertProjectSnapshot("proj-1", {
    rev: "rev-1",
    scannedAt: 10_000,
    lines: [
      {
        slug: "z-pinned",
        id: "PE-100",
        title: "Pinned Critical Fix",
        status: "working",
        pinned: true,
        area: "Backend",
        priority: "P0",
        who: "claude",
        createdAt: 100,
        updatedAt: 500,
        lastActivityAt: 500,
        unread: true,
        workCount: 2,
        openWorkCount: 1,
        workflowId: "coding",
        workflowState: "running",
        workflowRun: 2,
        fileMtimeMs: 1234.5,
        fileHash: "h-pin",
        summary: { questions: 0, review: 0, tags: ["urgent"] },
      },
      {
        slug: "b-tie",
        id: "PE-102",
        title: "Beta Tie 100% Ready",
        status: "waiting",
        pinned: false,
        area: "UI",
        who: "codex",
        createdAt: 200,
        updatedAt: 900,
        workCount: 1,
        openWorkCount: 0,
        summary: { questions: 1 },
      },
      {
        slug: "a-tie",
        id: "PE-101",
        title: "Alpha Tie Review",
        status: "review",
        pinned: false,
        area: "UI",
        who: "gemini",
        createdAt: 150,
        updatedAt: 900,
        workCount: 1,
        openWorkCount: 0,
        summary: { review: 1 },
      },
      {
        slug: "首页优化",
        id: "PE-103",
        title: "首页性能优化_v2",
        status: "done",
        pinned: false,
        area: "Frontend",
        who: "claude",
        createdAt: 120,
        updatedAt: 700,
        workCount: 1,
        openWorkCount: 0,
        summary: { review: 2 },
      },
      {
        slug: "c-clean-done",
        id: "PE-104",
        title: "Clean Finished Task",
        status: "done",
        pinned: false,
        area: "Docs",
        who: "claude",
        createdAt: 110,
        updatedAt: 600,
        workCount: 0,
        openWorkCount: 0,
        summary: { review: 0 },
      },
    ],
    archived: [
      {
        slug: "old-arch-1",
        id: "PE-001",
        title: "Old Archived Alpha",
        status: "done",
        updatedAt: 300,
        workCount: 1,
        summary: { note: "archived" },
      },
      {
        slug: "old-arch-2",
        id: "PE-002",
        title: "Old Archived Beta",
        status: "done",
        updatedAt: 400,
        workCount: 0,
      },
    ],
    works: [
      { slug: "z-pinned", workId: "work-1", stepIndex: 1, who: "claude", model: "opus", done: true, off: false, startedAt: 100, endedAt: 200, workflowStep: "plan", workflowRound: 1, verdict: "PASS", fileHash: "w1" },
      { slug: "z-pinned", workId: "work-2", stepIndex: 2, who: "claude", model: "opus", done: false, off: false, startedAt: 250, endedAt: 0, workflowStep: "implement", workflowRound: 1, verdict: "", fileHash: "w2" },
      { slug: "b-tie", workId: "work-1", stepIndex: 1, who: "codex", model: "gpt-5", done: true, off: false, startedAt: 300, endedAt: 350 },
      { slug: "a-tie", workId: "work-1", stepIndex: 1, who: "gemini", model: "pro", done: true, off: false, startedAt: 310, endedAt: 360 },
      { slug: "首页优化", workId: "work-1", stepIndex: 1, who: "claude", model: "sonnet", done: true, off: false, startedAt: 320, endedAt: 370 },
      { slug: "old-arch-1", workId: "work-1", stepIndex: 1, who: "claude", model: "sonnet", done: true, off: false, startedAt: 50, endedAt: 60 },
    ],
  });

  assert.deepEqual(snapMeta, {
    projectId: "proj-1",
    rev: "rev-1",
    scannedAt: 10_000,
    lineCount: 5,
    archivedCount: 2,
  });
  assert.deepEqual(idx.getProjectMeta("proj-1"), snapMeta);

  // Contracts survived snapshot intact
  assert.equal(idx.getContract("proj-1", "task-alpha").runNum, 2);
  assert.equal(idx.getContract("proj-1", "task-alpha", 1).state, "done");

  // queryLines ordering: pinned DESC, updated_at DESC, slug ASC
  const allActive = idx.queryLines("proj-1", { archived: false, limit: 10, offset: 0 });
  assert.equal(allActive.total, 5);
  assert.equal(allActive.hasMore, false);
  assert.deepEqual(
    allActive.items.map(i => i.slug),
    ["z-pinned", "a-tie", "b-tie", "首页优化", "c-clean-done"]
  );
  assert.deepEqual(allActive.items[0].summary, { questions: 0, review: 0, tags: ["urgent"] });
  assert.equal(allActive.items[0].pinned, true);
  assert.equal(allActive.items[0].unread, true);
  assert.equal(allActive.items[0].fileMtimeMs, 1234.5);

  // Pagination: limit / offset / hasMore
  const page1 = idx.queryLines("proj-1", { limit: 2, offset: 0 });
  assert.equal(page1.total, 5);
  assert.equal(page1.hasMore, true);
  assert.deepEqual(page1.items.map(i => i.slug), ["z-pinned", "a-tie"]);

  const page2 = idx.queryLines("proj-1", { limit: 2, offset: 2 });
  assert.equal(page2.total, 5);
  assert.equal(page2.hasMore, true);
  assert.deepEqual(page2.items.map(i => i.slug), ["b-tie", "首页优化"]);

  const page3 = idx.queryLines("proj-1", { limit: 2, offset: 4 });
  assert.equal(page3.total, 5);
  assert.equal(page3.hasMore, false);
  assert.deepEqual(page3.items.map(i => i.slug), ["c-clean-done"]);

  // Archived filter
  const archPage = idx.queryLines("proj-1", { archived: true });
  assert.equal(archPage.total, 2);
  assert.deepEqual(archPage.items.map(i => i.slug), ["old-arch-2", "old-arch-1"]);
  assert.deepEqual(archPage.items[1].summary, { note: "archived" });

  // Status filter (case-insensitive)
  const workingOnly = idx.queryLines("proj-1", { status: "WORKING" });
  assert.equal(workingOnly.total, 1);
  assert.equal(workingOnly.items[0].slug, "z-pinned");

  // Search filter (case-insensitive, CJK, and SQLite wildcard escaping for % and _)
  assert.deepEqual(idx.queryLines("proj-1", { search: "100%" }).items.map(i => i.slug), ["b-tie"]);
  assert.deepEqual(idx.queryLines("proj-1", { search: "_v2" }).items.map(i => i.slug), ["首页优化"]);
  assert.deepEqual(idx.queryLines("proj-1", { search: "性能优化" }).items.map(i => i.slug), ["首页优化"]);
  assert.deepEqual(idx.queryLines("proj-1", { search: "PE-101" }).items.map(i => i.slug), ["a-tie"]);
  assert.deepEqual(idx.queryLines("proj-1", { search: "codex" }).items.map(i => i.slug), ["b-tie"]);

  // getHomeCounts: active=5, working=1 (z-pinned), waiting=1 (b-tie), review=2 (a-tie + 首页优化 via summary.review), archived=2, totalWorks=6
  assert.deepEqual(idx.getHomeCounts("proj-1"), {
    active: 5,
    working: 1,
    waiting: 1,
    review: 2,
    archived: 2,
    totalWorks: 6,
    scannedAt: 10_000,
  });

  // upsertLine without workRows updates line and keeps existing works intact
  idx.upsertLine("proj-1", {
    slug: "z-pinned",
    title: "Pinned Updated",
    status: "waiting",
    pinned: true,
    updatedAt: 950,
    workCount: 2,
  }, null);
  assert.equal(idx.queryWorks("proj-1", { slug: "z-pinned" }).length, 2);
  assert.equal(idx.getHomeCounts("proj-1").working, 0);
  assert.equal(idx.getHomeCounts("proj-1").waiting, 2);

  // upsertLine WITH workRows atomically replaces works and inserts a new active line, updating project_meta counts
  idx.upsertLine("proj-1", {
    slug: "new-line",
    title: "New Active Task",
    status: "working",
    updatedAt: 1100,
  }, [
    { workId: "w-a", stepIndex: 1, done: true, off: false },
    { workId: "w-b", stepIndex: 2, done: false, off: false },
  ]);
  assert.equal(idx.getProjectMeta("proj-1").lineCount, 6);
  assert.equal(idx.queryWorks("proj-1", { slug: "new-line" }).length, 2);
  const newLineRow = idx.queryLines("proj-1", { search: "new-line" }).items[0];
  assert.equal(newLineRow.workCount, 2);
  assert.equal(newLineRow.openWorkCount, 1);

  // deleteLine removes line + its works and updates counts
  assert.equal(idx.deleteLine("proj-1", "new-line"), true);
  assert.equal(idx.deleteLine("proj-1", "does-not-exist"), false);
  assert.equal(idx.getProjectMeta("proj-1").lineCount, 5);
  assert.equal(idx.queryWorks("proj-1", { slug: "new-line" }).length, 0);

  // listActiveContracts: O(active) ordered by updated_at ASC
  const allActiveContracts = idx.listActiveContracts();
  assert.deepEqual(
    allActiveContracts.map(c => `${c.projectId}:${c.slug}:${c.runNum}:${c.state}`),
    [
      "proj-2:other-task:1:stopping",
      "proj-1:task-beta:1:waiting",
      "proj-1:task-alpha:2:running",
    ]
  );
  // Filtered by projectId
  const p1Contracts = idx.listActiveContracts({ projectId: "proj-1" });
  assert.deepEqual(
    p1Contracts.map(c => `${c.slug}:${c.runNum}`),
    ["task-beta:1", "task-alpha:2"]
  );
  // Re-upserting a returned contract does not recursively nest `contract`
  const reUpserted = idx.upsertContract("proj-1", "task-alpha", { ...p1Contracts[1], gen: 5 });
  assert.equal(reUpserted.gen, 5);
  assert.equal(reUpserted.activeWorkId, "work-7");
  assert.equal("contract" in reUpserted.contract, false);

  // removeContract specific run vs all runs
  assert.equal(idx.removeContract("proj-1", "task-alpha", 1), true);
  assert.equal(idx.getContract("proj-1", "task-alpha", 1), null);
  assert.equal(idx.getContract("proj-1", "task-alpha").runNum, 2);
  assert.equal(idx.removeContract("proj-1", "task-alpha"), true);
  assert.equal(idx.getContract("proj-1", "task-alpha"), null);

  // invalidateProject clears meta/lines/works while preserving contracts by default
  idx.invalidateProject("proj-1");
  assert.equal(idx.getProjectMeta("proj-1"), null);
  assert.equal(idx.getHomeCounts("proj-1"), null);
  assert.equal(idx.queryLines("proj-1").total, 0);
  assert.equal(idx.queryWorks("proj-1").length, 0);
  assert.equal(idx.listActiveContracts({ projectId: "proj-1" }).length, 1); // task-beta preserved
  assert.equal(idx.listActiveContracts({ projectId: "proj-2" }).length, 1); // proj-2 untouched

  // invalidateProject with includeContracts clears contracts too
  idx.invalidateProject("proj-1", { includeContracts: true });
  assert.equal(idx.listActiveContracts({ projectId: "proj-1" }).length, 0);
  assert.equal(idx.listActiveContracts({ projectId: "proj-2" }).length, 1);

  // rebuildFromDisk works with both sync and async scanFn
  const syncRebuilt = idx.rebuildFromDisk("proj-1", () => ({
    rev: "rev-sync",
    scannedAt: 20_000,
    lines: [{ slug: "rebuilt-sync", title: "Sync Rebuilt", status: "working", updatedAt: 20_000 }],
    archived: [],
    works: [],
  }));
  assert.equal(syncRebuilt.rev, "rev-sync");
  assert.equal(idx.queryLines("proj-1").items[0].slug, "rebuilt-sync");

  const asyncRebuilt = await idx.rebuildFromDisk("proj-1", async () => ({
    rev: "rev-async",
    scannedAt: 30_000,
    lines: [{ slug: "rebuilt-async", title: "Async Rebuilt", status: "ready", updatedAt: 30_000 }],
    archived: [{ slug: "arch-async", title: "Archived", status: "done", updatedAt: 100 }],
    works: [{ slug: "rebuilt-async", workId: "w-1", done: true }],
  }));
  assert.equal(asyncRebuilt.rev, "rev-async");
  assert.deepEqual(idx.getHomeCounts("proj-1"), {
    active: 1,
    working: 0,
    waiting: 0,
    review: 1,
    archived: 1,
    totalWorks: 1,
    scannedAt: 30_000,
  });
}

test("project-index exports expected constants and honors PE-940 lazy open with zero disk I/O at construction", t => {
  assert.equal(SCHEMA_VERSION, 1);
  assert.deepEqual([...ACTIVE_CONTRACT_STATES], ["running", "waiting", "stopping"]);

  const baseDir = makeTmp("lazy");
  const nestedDir = path.join(baseDir, "not-yet-created");
  t.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));

  let loaderCalls = 0;
  const idx = createProjectIndex({
    directory: nestedDir,
    sqliteLoader: () => {
      loaderCalls++;
      return loadSqlite();
    },
  });
  t.after(() => idx.close());

  // ZERO disk I/O, ZERO loader calls, ZERO directory or sqlite file created before first op
  assert.equal(idx.isOpen(), false);
  assert.equal(idx.backend, "closed");
  assert.equal(loaderCalls, 0);
  assert.equal(fs.existsSync(nestedDir), false);
  assert.equal(fs.existsSync(idx.dbPath), false);

  // First operation lazily opens SQLite
  assert.equal(idx.getProjectMeta("proj-1"), null);
  assert.equal(loaderCalls, 1);

  const sqlite = loadSqlite();
  if (sqlite?.DatabaseSync) {
    assert.equal(idx.isOpen(), true);
    assert.equal(idx.backend, "sqlite");
    assert.equal(fs.existsSync(idx.dbPath), true);

    idx.close();
    assert.equal(idx.isOpen(), false);
    assert.equal(idx.backend, "closed");
    // close() is idempotent
    idx.close();

    // Verify WAL mode, user_version = 1, and all required tables & indexes
    const raw = new sqlite.DatabaseSync(idx.dbPath);
    try {
      assert.equal(String(raw.prepare("PRAGMA journal_mode").get().journal_mode).toLowerCase(), "wal");
      assert.equal(Number(raw.prepare("PRAGMA user_version").get().user_version), SCHEMA_VERSION);
      const tables = new Set(
        raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(r => r.name)
      );
      for (const tbl of ["project_meta", "lines_index", "works_index", "workflow_contracts"]) {
        assert.equal(tables.has(tbl), true, `missing table ${tbl}`);
      }
      assert.equal(tables.has("evidence_index"), false);
      const indexes = new Set(
        raw.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(r => r.name)
      );
      for (const name of ["idx_lines_project_arch_upd", "idx_lines_wf_state", "idx_wf_contracts_state"]) {
        assert.equal(indexes.has(name), true, `missing index ${name}`);
      }
    } finally {
      raw.close();
    }
  }
});

test("project-index SQLite backend passes full CRUD, pagination, home counts, contracts, and persists across reopen", async t => {
  const dir = makeTmp("sqlite-crud");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  let idx = createProjectIndex({ directory: dir });
  t.after(() => idx?.close?.());

  await runFullParityScenario(idx);

  const sqlite = loadSqlite();
  if (sqlite?.DatabaseSync) {
    assert.equal(idx.backend, "sqlite");
    idx.close();

    // Ignore a legacy table even when its columns differ from today's schema.
    const raw = new sqlite.DatabaseSync(idx.dbPath);
    try { raw.exec("CREATE TABLE evidence_index (legacy TEXT)"); } finally { raw.close(); }
    idx = createProjectIndex({ directory: dir });
    assert.equal(idx.isOpen(), false);
    assert.equal(idx.getProjectMeta("proj-1").rev, "rev-async");
    assert.equal(idx.isOpen(), true);
    assert.equal(idx.queryLines("proj-1").items[0].slug, "rebuilt-async");
    assert.equal(idx.queryLines("proj-1", { archived: true }).items[0].slug, "arch-async");
    assert.equal(idx.listActiveContracts({ projectId: "proj-2" }).length, 1);
  }
});

test("project-index Map fallbacks (cloudOnly: true and sqliteLoader: () => null) behave identically with zero disk I/O", async t => {
  const dirCloud = makeTmp("cloud-only");
  const dirNoSqlite = makeTmp("no-sqlite");
  t.after(() => {
    fs.rmSync(dirCloud, { recursive: true, force: true });
    fs.rmSync(dirNoSqlite, { recursive: true, force: true });
  });

  // 1) cloudOnly: true
  const cloudIdx = createProjectIndex({ directory: dirCloud, cloudOnly: true });
  t.after(() => cloudIdx.close());
  assert.equal(cloudIdx.isOpen(), false);
  assert.equal(cloudIdx.backend, "memory");
  await runFullParityScenario(cloudIdx);
  assert.equal(cloudIdx.isOpen(), false);
  assert.equal(cloudIdx.backend, "memory");
  assert.equal(fs.existsSync(cloudIdx.dbPath), false);

  // 2) sqliteLoader: () => null
  const noSqliteIdx = createProjectIndex({ directory: dirNoSqlite, sqliteLoader: () => null });
  t.after(() => noSqliteIdx.close());
  assert.equal(noSqliteIdx.isOpen(), false);
  assert.equal(noSqliteIdx.backend, "closed");
  await runFullParityScenario(noSqliteIdx);
  assert.equal(noSqliteIdx.isOpen(), false);
  assert.equal(noSqliteIdx.backend, "memory");
  assert.equal(fs.existsSync(noSqliteIdx.dbPath), false);
});

test("project-index auto-recovers without throwing when project-index.sqlite is corrupted on disk", t => {
  const sqlite = loadSqlite();
  if (!sqlite?.DatabaseSync) return;

  const dir = makeTmp("corrupt-disk");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const warnings = [];
  const logger = { warn: msg => warnings.push(msg) };

  let idx = createProjectIndex({ directory: dir, logger });
  idx.upsertProjectSnapshot("proj-1", {
    rev: "before-corrupt",
    lines: [{ slug: "before", title: "Before Corrupt", status: "working", updatedAt: 100 }],
  });
  idx.close();

  // Overwrite SQLite file + WAL + SHM with corrupt garbage bytes
  fs.writeFileSync(idx.dbPath, "CORRUPT_NON_SQLITE_GARBAGE_BYTES!!!".repeat(64));
  fs.writeFileSync(`${idx.dbPath}-wal`, "CORRUPT_WAL");
  fs.writeFileSync(`${idx.dbPath}-shm`, "CORRUPT_SHM");

  // Reopen & read: recovers cleanly without throwing
  idx = createProjectIndex({ directory: dir, logger });
  t.after(() => idx?.close?.());

  assert.equal(idx.getProjectMeta("proj-1"), null);
  assert.equal(idx.backend, "sqlite");
  assert.equal(idx.isOpen(), true);
  assert.ok(warnings.length >= 1);

  // Subsequent writes & reads succeed and persist across reopen
  idx.upsertProjectSnapshot("proj-1", {
    rev: "after-recovery",
    lines: [{ slug: "recovered", title: "After Recovery", status: "working", updatedAt: 200 }],
  });
  idx.close();

  idx = createProjectIndex({ directory: dir });
  assert.equal(idx.getProjectMeta("proj-1").rev, "after-recovery");
  assert.equal(idx.queryLines("proj-1").items[0].slug, "recovered");
});

test("project-index recovers from mid-run SQLITE_CORRUPT errors and falls back to memory if recreation fails", t => {
  const sqlite = loadSqlite();
  if (!sqlite?.DatabaseSync) return;

  const dir = makeTmp("corrupt-midrun");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  // 1) Inject one-shot SQLITE_CORRUPT during a query after open -> rebuilds & retries transparently
  let opens = 0;
  const oneShotCorruptLoader = () => ({
    DatabaseSync: class FakeOnceCorruptDb {
      constructor(p) {
        opens++;
        this._real = new sqlite.DatabaseSync(p);
        this._failNextRun = opens === 1;
      }
      exec(sql) { return this._real.exec(sql); }
      close() { return this._real.close(); }
      prepare(sql) {
        const stmt = this._real.prepare(sql);
        if (!this._failNextRun || !sql.includes("INSERT INTO workflow_contracts")) return stmt;
        return {
          run: (...args) => {
            if (this._failNextRun) {
              this._failNextRun = false;
              const err = new Error("database disk image is malformed");
              err.errcode = 11;
              err.errstr = "SQLITE_CORRUPT";
              throw err;
            }
            return stmt.run(...args);
          },
          get: (...args) => stmt.get(...args),
          all: (...args) => stmt.all(...args),
        };
      }
    },
  });

  const idx1 = createProjectIndex({ directory: dir, sqliteLoader: oneShotCorruptLoader });
  t.after(() => idx1.close());
  const saved = idx1.upsertContract("proj-1", "recover-slug", { runNum: 1, state: "running", updatedAt: 500 });
  assert.equal(saved.slug, "recover-slug");
  assert.equal(opens, 2); // first handle corrupted -> unlinked & rebuilt on second open -> retried cleanly!
  assert.equal(idx1.backend, "sqlite");
  assert.equal(idx1.getContract("proj-1", "recover-slug").state, "running");

  // 2) Persistent unrecoverable corruption -> falls back to memory without throwing
  const alwaysCorruptLoader = () => ({
    DatabaseSync: class AlwaysCorruptDb {
      constructor() {
        const err = new Error("file is not a database");
        err.errstr = "SQLITE_NOTADB";
        throw err;
      }
    },
  });
  assert.equal(isCorruptError({ message: "file is not a database" }), true);

  const dir2 = makeTmp("corrupt-fallback");
  t.after(() => fs.rmSync(dir2, { recursive: true, force: true }));
  const idx2 = createProjectIndex({ directory: dir2, sqliteLoader: alwaysCorruptLoader });
  t.after(() => idx2.close());

  idx2.upsertLine("proj-1", { slug: "mem-fallback", title: "Survived", status: "working", updatedAt: 999 });
  assert.equal(idx2.backend, "memory");
  assert.equal(idx2.isOpen(), false);
  assert.equal(idx2.queryLines("proj-1").items[0].slug, "mem-fallback");
});

test("project-index rebuilds cleanly when PRAGMA user_version mismatches SCHEMA_VERSION", t => {
  const sqlite = loadSqlite();
  if (!sqlite?.DatabaseSync) return;

  const dir = makeTmp("schema-mismatch");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  let idx = createProjectIndex({ directory: dir });
  idx.upsertProjectSnapshot("proj-1", {
    rev: "v1-data",
    lines: [{ slug: "stale-line", title: "Stale", status: "working", updatedAt: 100 }],
  });
  idx.upsertContract("proj-1", "stale-line", { runNum: 1, state: "running", updatedAt: 100 });
  idx.close();

  // Bump user_version to 999 directly in SQLite
  const raw = new sqlite.DatabaseSync(idx.dbPath);
  raw.exec("PRAGMA user_version = 999;");
  raw.close();

  // Reopening detects mismatch, unlinks old DB, recreates clean SCHEMA_VERSION DB
  idx = createProjectIndex({ directory: dir });
  t.after(() => idx?.close?.());

  assert.equal(idx.getProjectMeta("proj-1"), null);
  assert.equal(idx.queryLines("proj-1").total, 0);
  assert.equal(idx.listActiveContracts().length, 0);
  assert.equal(idx.backend, "sqlite");

  idx.upsertProjectSnapshot("proj-1", {
    rev: "rebuilt-v1",
    lines: [{ slug: "fresh-line", title: "Fresh", status: "ready", updatedAt: 500 }],
  });
  idx.close();

  const verify = new sqlite.DatabaseSync(idx.dbPath);
  try {
    assert.equal(Number(verify.prepare("PRAGMA user_version").get().user_version), SCHEMA_VERSION);
  } finally {
    verify.close();
  }

  idx = createProjectIndex({ directory: dir });
  assert.equal(idx.getProjectMeta("proj-1").rev, "rebuilt-v1");
  assert.equal(idx.queryLines("proj-1").items[0].slug, "fresh-line");
});

test("snapshot reconciliation writes only changed rows, including after direct and external writes", t => {
  const sqlite = loadSqlite();
  if (!sqlite?.DatabaseSync) return t.skip("SQLite unavailable");
  const directory = makeTmp("delta");
  const idx = createProjectIndex({ directory });
  const snapshot = { lines:[{ slug:"a" }, { slug:"b" }], works:[{ slug:"a", workId:"one" }, { slug:"b", workId:"two" }] };
  const sync = () => idx.upsertProjectSnapshot("p", snapshot);
  sync();
  const db = new sqlite.DatabaseSync(idx.dbPath);
  t.after(() => { db.close(); idx.close(); fs.rmSync(directory, { recursive:true, force:true }); });
  db.exec("CREATE TABLE changes_log (op TEXT)");
  for (const table of ["lines_index", "works_index"]) for (const op of ["INSERT", "UPDATE", "DELETE"]) {
    db.exec(`CREATE TRIGGER log_${table}_${op} AFTER ${op} ON ${table} BEGIN INSERT INTO changes_log VALUES ('${table} ${op}'); END`);
  }
  const changes = () => db.prepare("SELECT * FROM changes_log").all().map(r => r.op);
  sync();
  assert.deepEqual(changes(), []);
  snapshot.lines[0].title = "changed";
  snapshot.works.pop();
  sync();
  assert.deepEqual(changes().sort(), ["lines_index UPDATE", "works_index DELETE"]);
  idx.upsertLine("p", { slug:"a", title:"temporary" }, []);
  sync();
  assert.equal(idx.queryWorks("p").length, 1);
  idx.upsertProjectSnapshot("q", snapshot);
  db.exec("DELETE FROM lines_index WHERE slug='a'; UPDATE works_index SET model='other' WHERE project_id='q'");
  sync();
  idx.upsertProjectSnapshot("q", snapshot);
  assert.equal(idx.queryLines("q").total, 2);
  assert.equal(idx.queryWorks("q")[0].model, "");
  assert.equal(idx.queryLines("p").total, 2);
  assert.equal(idx.queryLines("p").items.find(l => l.slug === "a").title, "changed");
  db.exec("CREATE TRIGGER fail_title BEFORE UPDATE ON lines_index WHEN new.title='bad' BEGIN SELECT RAISE(ABORT, 'invalid title'); END");
  sync();
  snapshot.lines[0].title = "good";
  snapshot.lines[1].title = "bad";
  assert.throws(sync, /invalid title/);
  assert.equal(idx.queryLines("p").items.find(l => l.slug === "a").title, "changed");
  snapshot.lines[1].title = "fixed";
  sync();
  assert.equal(idx.queryLines("p").items.find(l => l.slug === "a").title, "good");
  idx.deleteLine("p", "a");
  sync();
  assert.equal(idx.queryWorks("p").length, 1);
});

test("single Task edits leave project totals alone and membership changes adjust them once", t => {
  const sqlite = loadSqlite();
  if (!sqlite?.DatabaseSync) return t.skip("SQLite unavailable");
  const directory = makeTmp("targeted-counts"), idx = createProjectIndex({ directory });
  idx.upsertProjectSnapshot("p", { lines:[{slug:"a"}] });
  const db = new sqlite.DatabaseSync(idx.dbPath);
  t.after(() => { db.close(); idx.close(); fs.rmSync(directory, { recursive:true, force:true }); });
  db.exec("CREATE TABLE touched(n); CREATE TRIGGER log_meta AFTER UPDATE ON project_meta BEGIN INSERT INTO touched VALUES (1); END;");
  idx.upsertProjectSnapshot("p", { lines:[{slug:"a"}] });
  const touches = () => db.prepare("SELECT count(*) AS n FROM touched").get().n;
  const initial = touches();
  const counts = () => { const meta = idx.getProjectMeta("p"); return [meta.lineCount, meta.archivedCount]; };
  idx.upsertLine("p", { slug:"a", title:"changed" });
  assert.equal(touches(), initial);
  idx.upsertLine("p", { slug:"a", archived:true });
  assert.deepEqual(counts(), [0,1]);
  idx.upsertLine("p", { slug:"a", archived:false });
  idx.upsertLine("p", { slug:"b", archived:true });
  assert.deepEqual(counts(), [1,1]);
  idx.deleteLine("p", "b");
  assert.deepEqual(counts(), [1,0]);
  db.exec("UPDATE lines_index SET archived=1 WHERE slug='a'");
  idx.upsertLine("p", {slug:"c"});
  assert.deepEqual(counts(), [1,1]);
});
