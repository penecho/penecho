"use strict";
// Rebuildable local SQLite read-projection for PenEcho Projects (project-index.sqlite).
// Projects Lines, Works, Archive rows, active Workflow Run Contracts in WAL mode
// inside PenEcho's state directory (never inside project docs/git). Markdown remains 100% authoritative.
// Lazy-opens on first read/write (PE-940), auto-recovers on corruption or schema mismatch, and degrades
// cleanly to an identical in-memory Map backend when cloudOnly is true or node:sqlite is unavailable.

const fs = require("node:fs");
const path = require("node:path");
const { loadSqlite } = require("../../packages/platform/sqlite.js");

const SCHEMA_VERSION = 1;
const DB_FILENAME = "project-index.sqlite";
const ACTIVE_CONTRACT_STATES = Object.freeze(["running", "waiting", "stopping"]);
const ACTIVE_CONTRACT_STATE_SET = new Set(ACTIVE_CONTRACT_STATES);
const CORRUPT_RE = /corrupt|malformed|not a database|sqlite_corrupt|sqlite_notadb|disk image is malformed|file is encrypted|no such table|no such column|sqlite_ioerr|short read/i;

class SchemaMismatchError extends Error {
  constructor(found, expected) {
    super(`project-index schema version mismatch: found ${found}, expected ${expected}`);
    this.name = "SchemaMismatchError";
    this.code = "SCHEMA_MISMATCH";
  }
}

function isCorruptError(err) {
  if (!err) return false;
  const msg = String(err?.message || err || "");
  const code = String(err?.errcode || err?.errstr || err?.code || "");
  return CORRUPT_RE.test(msg) || CORRUPT_RE.test(code);
}

function logWarn(logger, message, err) {
  if (!logger) return;
  try {
    if (typeof logger === "function") logger(message, err);
    else if (typeof logger.warn === "function") logger.warn(message, err);
    else if (typeof logger.error === "function") logger.error(message, err);
    else if (typeof logger.log === "function") logger.log(message, err);
  } catch {}
}

function toInt(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function toFloat(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function parseJsonObject(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    try { return JSON.parse(JSON.stringify(raw)); } catch { return {}; }
  }
  if (typeof raw !== "string" || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function escapeLike(str) {
  return String(str).replace(/[\\%_]/g, "\\$&");
}

function cmpStr(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeLineRow(projectId, raw, defaultArchived = false) {
  if (!raw || typeof raw !== "object") return null;
  const pid = String(raw.projectId ?? raw.project_id ?? projectId ?? "").trim();
  const slug = String(raw.slug || "").trim();
  if (!pid || !slug) return null;
  const archived = raw.archived !== undefined ? Boolean(raw.archived) : Boolean(defaultArchived);
  const updatedAt = toInt(raw.updatedAt ?? raw.updated_at, 0);
  const lastActivityAt = toInt(raw.lastActivityAt ?? raw.last_activity_at, updatedAt);
  const summaryObj = parseJsonObject(raw.summary ?? raw.summary_json ?? raw.summaryJson);
  return {
    project_id: pid,
    slug,
    id: String(raw.id ?? raw.code ?? ""),
    title: String(raw.title ?? ""),
    status: String(raw.status ?? ""),
    archived: archived ? 1 : 0,
    pinned: raw.pinned ? 1 : 0,
    area: String(raw.area ?? ""),
    priority: String(raw.priority ?? ""),
    who: String(raw.who ?? raw.agent ?? ""),
    created_at: toInt(raw.createdAt ?? raw.created_at, 0),
    updated_at: updatedAt,
    last_activity_at: lastActivityAt,
    unread: raw.unread ? 1 : 0,
    work_count: Math.max(0, toInt(raw.workCount ?? raw.work_count, 0)),
    open_work_count: Math.max(0, toInt(raw.openWorkCount ?? raw.open_work_count, 0)),
    workflow_id: String(raw.workflowId ?? raw.workflow_id ?? ""),
    workflow_state: String(raw.workflowState ?? raw.workflow_state ?? ""),
    workflow_run: Math.max(0, toInt(raw.workflowRun ?? raw.workflow_run, 0)),
    parent_slug: String(raw.parentSlug ?? raw.parent_slug ?? ""),
    file_mtime_ms: toFloat(raw.fileMtimeMs ?? raw.file_mtime_ms, 0),
    file_hash: String(raw.fileHash ?? raw.file_hash ?? ""),
    summary_json: JSON.stringify(summaryObj),
  };
}

function lineFromDbRow(row) {
  if (!row) return null;
  return {
    projectId: row.project_id,
    slug: row.slug,
    id: row.id,
    title: row.title,
    status: row.status,
    archived: Boolean(row.archived),
    pinned: Boolean(row.pinned),
    area: row.area,
    priority: row.priority,
    who: row.who,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    lastActivityAt: Number(row.last_activity_at) || 0,
    unread: Boolean(row.unread),
    workCount: Number(row.work_count) || 0,
    openWorkCount: Number(row.open_work_count) || 0,
    workflowId: row.workflow_id,
    workflowState: row.workflow_state,
    workflowRun: Number(row.workflow_run) || 0,
    parentSlug: row.parent_slug,
    fileMtimeMs: Number(row.file_mtime_ms) || 0,
    fileHash: row.file_hash,
    summary: parseJsonObject(row.summary_json),
  };
}

function normalizeWorkRow(projectId, raw, defaultSlug = "") {
  if (!raw || typeof raw !== "object") return null;
  const pid = String(raw.projectId ?? raw.project_id ?? projectId ?? "").trim();
  const slug = String(raw.slug ?? defaultSlug ?? "").trim();
  const workId = String(raw.workId ?? raw.work_id ?? raw.id ?? "").trim();
  if (!pid || !slug || !workId) return null;
  return {
    project_id: pid,
    slug,
    work_id: workId,
    step_index: toInt(raw.stepIndex ?? raw.step_index, 0),
    who: String(raw.who ?? raw.agent ?? ""),
    model: String(raw.model ?? ""),
    done: raw.done ? 1 : 0,
    off: raw.off ? 1 : 0,
    started_at: toInt(raw.startedAt ?? raw.started_at, 0),
    ended_at: toInt(raw.endedAt ?? raw.ended_at, 0),
    workflow_step: String(raw.workflowStep ?? raw.workflow_step ?? ""),
    workflow_round: Math.max(0, toInt(raw.workflowRound ?? raw.workflow_round, 0)),
    verdict: String(raw.verdict ?? ""),
    file_hash: String(raw.fileHash ?? raw.file_hash ?? ""),
  };
}

function workFromDbRow(row) {
  if (!row) return null;
  return {
    projectId: row.project_id,
    slug: row.slug,
    workId: row.work_id,
    stepIndex: Number(row.step_index) || 0,
    who: row.who,
    model: row.model,
    done: Boolean(row.done),
    off: Boolean(row.off),
    startedAt: Number(row.started_at) || 0,
    endedAt: Number(row.ended_at) || 0,
    workflowStep: row.workflow_step,
    workflowRound: Number(row.workflow_round) || 0,
    verdict: row.verdict,
    fileHash: row.file_hash,
  };
}

function normalizeContractRow(projectId, slug, raw) {
  if (!raw || typeof raw !== "object") return null;
  const pid = String(projectId ?? raw.projectId ?? raw.project_id ?? "").trim();
  const sl = String(slug ?? raw.slug ?? "").trim();
  if (!pid || !sl) return null;
  const rawRun = raw.runNum ?? raw.run_num ?? raw.run;
  const runNum = rawRun !== undefined && rawRun !== null && Number.isFinite(Number(rawRun))
    ? Math.max(0, Math.trunc(Number(rawRun)))
    : 1;
  const gen = Math.max(0, toInt(raw.gen, 0));
  const state = String(raw.state ?? "");
  const workflowId = String(raw.workflowId ?? raw.workflow_id ?? "");
  const currentStep = String(raw.currentStep ?? raw.current_step ?? "");
  const currentRound = Math.max(0, toInt(raw.currentRound ?? raw.current_round, 0));
  const stopIntent = String(raw.stopIntent ?? raw.stop_intent ?? "");
  const activeDispatchId = String(raw.activeDispatchId ?? raw.active_dispatch_id ?? "");
  const nextCheckAt = Math.max(0, toInt(raw.nextCheckAt ?? raw.next_check_at, 0));
  const stalledReason = String(raw.stalledReason ?? raw.stalled_reason ?? "");
  const updatedAt = Math.max(0, toInt(raw.updatedAt ?? raw.updated_at, Date.now()));

  const nested = raw.contract && typeof raw.contract === "object" && !Array.isArray(raw.contract)
    ? raw.contract
    : (typeof raw.contract_json === "string" ? parseJsonObject(raw.contract_json) : null);
  const baseObj = nested ? { ...nested, ...raw } : { ...raw };
  delete baseObj.contract;
  delete baseObj.contract_json;
  const cleanJson = JSON.stringify(parseJsonObject(baseObj));

  return {
    project_id: pid,
    slug: sl,
    run_num: runNum,
    gen,
    state,
    workflow_id: workflowId,
    current_step: currentStep,
    current_round: currentRound,
    stop_intent: stopIntent,
    active_dispatch_id: activeDispatchId,
    next_check_at: nextCheckAt,
    stalled_reason: stalledReason,
    updated_at: updatedAt,
    contract_json: cleanJson,
  };
}

function contractFromDbRow(row) {
  if (!row) return null;
  const parsed = parseJsonObject(row.contract_json);
  const contractCopy = parseJsonObject(row.contract_json);
  return {
    ...parsed,
    projectId: row.project_id,
    slug: row.slug,
    runNum: Number(row.run_num) || 0,
    gen: Number(row.gen) || 0,
    state: row.state,
    workflowId: row.workflow_id,
    currentStep: row.current_step,
    currentRound: Number(row.current_round) || 0,
    stopIntent: row.stop_intent,
    activeDispatchId: row.active_dispatch_id,
    nextCheckAt: Number(row.next_check_at) || 0,
    stalledReason: row.stalled_reason,
    updatedAt: Number(row.updated_at) || 0,
    contract: contractCopy,
  };
}

function metaFromDbRow(row) {
  if (!row) return null;
  return {
    projectId: row.project_id,
    rev: row.rev,
    scannedAt: Number(row.scanned_at) || 0,
    lineCount: Number(row.line_count) || 0,
    archivedCount: Number(row.archived_count) || 0,
  };
}

function classifyLineForCounts(row) {
  const status = String(row.status || "").toLowerCase();
  if (status === "working") return "working";
  if (status === "waiting" || status === "wait") return "waiting";
  if (status === "review" || status === "ready" || status === "to-review") return "review";
  const summary = parseJsonObject(row.summary_json);
  if (Number(summary.review) > 0) return "review";
  return "other";
}

function createProjectIndex({ directory = "", cloudOnly = false, logger = null, sqliteLoader = loadSqlite } = {}) {
  const dir = typeof directory === "string" ? directory.trim() : "";
  const dbPath = dir ? path.join(dir, DB_FILENAME) : "";
  const canUseSqlite = Boolean(dir) && !cloudOnly;

  let db = null;
  let stmts = null;
  let closed = false;
  // "closed" before first lazy open; "sqlite" when open; "memory" when cloudOnly/no dir/no sqlite/fallback.
  let mode = canUseSqlite ? "closed" : "memory";

  // In-memory Map fallback storing DB-row-shaped objects for 100% behavioral parity with SQLite.
  const memMeta = new Map(); // projectId -> metaRow
  const memLines = new Map(); // projectId -> Map<slug, lineRow>
  const memWorks = new Map(); // projectId -> Map<`${slug}\0${workId}`, workRow>
  const memContracts = new Map(); // `${projectId}\0${slug}\0${runNum}` -> contractRow

  // Only compare against rows known to have committed on this handle. Other
  // connections change data_version; our own targeted writes patch this map.
  const snapshots = new Map();
  // Only the service projection supplies immutable rows. Public callers may
  // edit a snapshot in place between calls, so normalize those every time.
  const normalized = new WeakMap();
  function snapshotRow(pid, raw, normalize, immutable, archived) {
    if (!immutable || !raw || typeof raw !== "object") return normalize(pid, raw, archived);
    const prior = normalized.get(raw);
    if (prior?.project_id === pid) return prior;
    const row = normalize(pid, raw, archived);
    if (row) normalized.set(raw, row);
    return row;
  }
  const workKey = row => `${row.slug}\0${row.work_id}`;
  function differs(prev, row) {
    if (prev === row) return false;
    if (!prev) return true;
    for (const k in row) if (prev[k] !== row[k]) return true;
    return false;
  }
  function patchSnapshot(pid, slug, line, works) {
    const snapshot = snapshots.get(pid);
    if (!snapshot) return;
    if (line) snapshot.lines.set(slug, line);
    else snapshot.lines.delete(slug);
    if (works) {
      for (const [key, row] of snapshot.works) if (row.slug === slug) snapshot.works.delete(key);
      for (const row of works) snapshot.works.set(workKey(row), row);
    }
  }

  function createTables(conn) {
    conn.exec(`
      CREATE TABLE IF NOT EXISTS project_meta (
        project_id TEXT PRIMARY KEY,
        rev TEXT NOT NULL DEFAULT '',
        scanned_at INTEGER NOT NULL DEFAULT 0,
        line_count INTEGER NOT NULL DEFAULT 0,
        archived_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS lines_index (
        project_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        id TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT '',
        archived INTEGER NOT NULL DEFAULT 0,
        pinned INTEGER NOT NULL DEFAULT 0,
        area TEXT NOT NULL DEFAULT '',
        priority TEXT NOT NULL DEFAULT '',
        who TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0,
        last_activity_at INTEGER NOT NULL DEFAULT 0,
        unread INTEGER NOT NULL DEFAULT 0,
        work_count INTEGER NOT NULL DEFAULT 0,
        open_work_count INTEGER NOT NULL DEFAULT 0,
        workflow_id TEXT NOT NULL DEFAULT '',
        workflow_state TEXT NOT NULL DEFAULT '',
        workflow_run INTEGER NOT NULL DEFAULT 0,
        parent_slug TEXT NOT NULL DEFAULT '',
        file_mtime_ms REAL NOT NULL DEFAULT 0,
        file_hash TEXT NOT NULL DEFAULT '',
        summary_json TEXT NOT NULL DEFAULT '{}',
        PRIMARY KEY (project_id, slug)
      );
      CREATE INDEX IF NOT EXISTS idx_lines_project_arch_upd ON lines_index(project_id, archived, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_lines_wf_state ON lines_index(workflow_state);

      CREATE TABLE IF NOT EXISTS works_index (
        project_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        work_id TEXT NOT NULL,
        step_index INTEGER NOT NULL DEFAULT 0,
        who TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        done INTEGER NOT NULL DEFAULT 0,
        off INTEGER NOT NULL DEFAULT 0,
        started_at INTEGER NOT NULL DEFAULT 0,
        ended_at INTEGER NOT NULL DEFAULT 0,
        workflow_step TEXT NOT NULL DEFAULT '',
        workflow_round INTEGER NOT NULL DEFAULT 0,
        verdict TEXT NOT NULL DEFAULT '',
        file_hash TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (project_id, slug, work_id)
      );
      CREATE INDEX IF NOT EXISTS idx_works_project_slug ON works_index(project_id, slug);

      CREATE TABLE IF NOT EXISTS workflow_contracts (
        project_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        run_num INTEGER NOT NULL,
        gen INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL DEFAULT '',
        workflow_id TEXT NOT NULL DEFAULT '',
        current_step TEXT NOT NULL DEFAULT '',
        current_round INTEGER NOT NULL DEFAULT 0,
        stop_intent TEXT NOT NULL DEFAULT '',
        active_dispatch_id TEXT NOT NULL DEFAULT '',
        next_check_at INTEGER NOT NULL DEFAULT 0,
        stalled_reason TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL DEFAULT 0,
        contract_json TEXT NOT NULL DEFAULT '{}',
        PRIMARY KEY (project_id, slug, run_num)
      );
      CREATE INDEX IF NOT EXISTS idx_wf_contracts_state ON workflow_contracts(state);
    `);
  }

  function initSchema(conn) {
    conn.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 3000;
      PRAGMA temp_store = MEMORY;
    `);
    const versionRow = conn.prepare("PRAGMA user_version").get();
    const currentVersion = Number(versionRow?.user_version ?? 0);
    if (currentVersion !== 0 && currentVersion !== SCHEMA_VERSION) {
      throw new SchemaMismatchError(currentVersion, SCHEMA_VERSION);
    }
    if (currentVersion === 0) {
      const existing = conn.prepare(
        "SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
      ).get();
      if (Number(existing?.cnt || 0) > 0) {
        throw new SchemaMismatchError(0, SCHEMA_VERSION);
      }
    }
    createTables(conn);
    conn.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  }

  function prepareStatements(conn) {
    return {
      getMeta: conn.prepare("SELECT * FROM project_meta WHERE project_id = ?"),
      upsertMeta: conn.prepare(`
        INSERT INTO project_meta (project_id, rev, scanned_at, line_count, archived_count)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET
          rev = excluded.rev,
          scanned_at = excluded.scanned_at,
          line_count = excluded.line_count,
          archived_count = excluded.archived_count
      `),
      adjustMetaCounts: conn.prepare("UPDATE project_meta SET line_count = line_count + ?, archived_count = archived_count + ? WHERE project_id = ?"),
      refreshMetaCounts: conn.prepare(`
        UPDATE project_meta
        SET
          line_count = (SELECT COUNT(*) FROM lines_index WHERE project_id = ? AND archived = 0),
          archived_count = (SELECT COUNT(*) FROM lines_index WHERE project_id = ? AND archived = 1)
        WHERE project_id = ?
      `),
      deleteMeta: conn.prepare("DELETE FROM project_meta WHERE project_id = ?"),

      dataVersion: conn.prepare("PRAGMA main.data_version"),
      snapshotLines: conn.prepare("SELECT * FROM lines_index WHERE project_id = ?"),
      snapshotWorks: conn.prepare("SELECT * FROM works_index WHERE project_id = ?"),
      deleteWork: conn.prepare("DELETE FROM works_index WHERE project_id = ? AND slug = ? AND work_id = ?"),
      deleteProjectLines: conn.prepare("DELETE FROM lines_index WHERE project_id = ?"),
      deleteProjectWorks: conn.prepare("DELETE FROM works_index WHERE project_id = ?"),
      deleteLine: conn.prepare("DELETE FROM lines_index WHERE project_id = ? AND slug = ?"),
      deleteLineWorks: conn.prepare("DELETE FROM works_index WHERE project_id = ? AND slug = ?"),

      upsertLine: conn.prepare(`
        INSERT INTO lines_index (
          project_id, slug, id, title, status, archived, pinned, area, priority, who,
          created_at, updated_at, last_activity_at, unread, work_count, open_work_count,
          workflow_id, workflow_state, workflow_run, parent_slug, file_mtime_ms, file_hash, summary_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id, slug) DO UPDATE SET
          id = excluded.id,
          title = excluded.title,
          status = excluded.status,
          archived = excluded.archived,
          pinned = excluded.pinned,
          area = excluded.area,
          priority = excluded.priority,
          who = excluded.who,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at,
          last_activity_at = excluded.last_activity_at,
          unread = excluded.unread,
          work_count = excluded.work_count,
          open_work_count = excluded.open_work_count,
          workflow_id = excluded.workflow_id,
          workflow_state = excluded.workflow_state,
          workflow_run = excluded.workflow_run,
          parent_slug = excluded.parent_slug,
          file_mtime_ms = excluded.file_mtime_ms,
          file_hash = excluded.file_hash,
          summary_json = excluded.summary_json
      `),

      upsertWork: conn.prepare(`
        INSERT INTO works_index (
          project_id, slug, work_id, step_index, who, model, done, off,
          started_at, ended_at, workflow_step, workflow_round, verdict, file_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id, slug, work_id) DO UPDATE SET
          step_index = excluded.step_index,
          who = excluded.who,
          model = excluded.model,
          done = excluded.done,
          off = excluded.off,
          started_at = excluded.started_at,
          ended_at = excluded.ended_at,
          workflow_step = excluded.workflow_step,
          workflow_round = excluded.workflow_round,
          verdict = excluded.verdict,
          file_hash = excluded.file_hash
      `),

      queryProjectWorks: conn.prepare(`
        SELECT * FROM works_index
        WHERE project_id = ?
        ORDER BY slug ASC, step_index ASC, work_id ASC
      `),
      querySlugWorks: conn.prepare(`
        SELECT * FROM works_index
        WHERE project_id = ? AND slug = ?
        ORDER BY step_index ASC, work_id ASC
      `),

      homeLineRows: conn.prepare(`
        SELECT status, archived, work_count, summary_json FROM lines_index WHERE project_id = ?
      `),
      homeWorksCount: conn.prepare(`
        SELECT COUNT(*) AS cnt FROM works_index WHERE project_id = ?
      `),

      upsertContract: conn.prepare(`
        INSERT INTO workflow_contracts (
          project_id, slug, run_num, gen, state, workflow_id, current_step, current_round,
          stop_intent, active_dispatch_id, next_check_at, stalled_reason, updated_at, contract_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id, slug, run_num) DO UPDATE SET
          gen = excluded.gen,
          state = excluded.state,
          workflow_id = excluded.workflow_id,
          current_step = excluded.current_step,
          current_round = excluded.current_round,
          stop_intent = excluded.stop_intent,
          active_dispatch_id = excluded.active_dispatch_id,
          next_check_at = excluded.next_check_at,
          stalled_reason = excluded.stalled_reason,
          updated_at = excluded.updated_at,
          contract_json = excluded.contract_json
      `),
      getContractByRun: conn.prepare(`
        SELECT * FROM workflow_contracts WHERE project_id = ? AND slug = ? AND run_num = ?
      `),
      getLatestContract: conn.prepare(`
        SELECT * FROM workflow_contracts WHERE project_id = ? AND slug = ? ORDER BY run_num DESC LIMIT 1
      `),
      deleteContractByRun: conn.prepare(`
        DELETE FROM workflow_contracts WHERE project_id = ? AND slug = ? AND run_num = ?
      `),
      deleteContractsForSlug: conn.prepare(`
        DELETE FROM workflow_contracts WHERE project_id = ? AND slug = ?
      `),
      deleteProjectContracts: conn.prepare(`
        DELETE FROM workflow_contracts WHERE project_id = ?
      `),
      listAllActiveContracts: conn.prepare(`
        SELECT * FROM workflow_contracts
        WHERE state IN ('running', 'waiting', 'stopping')
        ORDER BY updated_at ASC, project_id ASC, slug ASC, run_num ASC
      `),
      listProjectActiveContracts: conn.prepare(`
        SELECT * FROM workflow_contracts
        WHERE project_id = ? AND state IN ('running', 'waiting', 'stopping')
        ORDER BY updated_at ASC, slug ASC, run_num ASC
      `),
    };
  }

  function closeHandle() {
    snapshots.clear();
    stmts = null;
    if (db) {
      try { db.close(); } catch {}
      db = null;
    }
    if (mode === "sqlite") mode = "closed";
  }

  function unlinkDbFiles() {
    if (!dbPath) return;
    for (const suffix of ["", "-wal", "-shm"]) {
      const target = dbPath + suffix;
      try {
        if (fs.existsSync(target)) fs.unlinkSync(target);
      } catch {}
    }
  }

  function openFresh(sqlite) {
    fs.mkdirSync(dir, { recursive: true });
    const conn = new sqlite.DatabaseSync(dbPath);
    try {
      initSchema(conn);
      // Probe all 5 tables so corrupt files or bad schemas fail fast and recover cleanly.
      conn.prepare("SELECT 1 FROM project_meta LIMIT 1").get();
      conn.prepare("SELECT 1 FROM lines_index LIMIT 1").get();
      conn.prepare("SELECT 1 FROM works_index LIMIT 1").get();
      conn.prepare("SELECT 1 FROM workflow_contracts LIMIT 1").get();
      stmts = prepareStatements(conn);
      db = conn;
      mode = "sqlite";
      return db;
    } catch (err) {
      try { conn.close(); } catch {}
      throw err;
    }
  }

  function openDb() {
    if (!canUseSqlite || closed || mode === "memory") return null;
    if (db) return db;
    const sqlite = typeof sqliteLoader === "function" ? sqliteLoader() : null;
    if (!sqlite?.DatabaseSync) {
      mode = "memory";
      return null;
    }
    try {
      return openFresh(sqlite);
    } catch (err) {
      if (err instanceof SchemaMismatchError || isCorruptError(err)) {
        logWarn(logger, `[project-index] rebuilding ${dbPath}: ${err.message}`, err);
        closeHandle();
        unlinkDbFiles();
        try {
          return openFresh(sqlite);
        } catch (retryErr) {
          logWarn(logger, `[project-index] rebuild failed, falling back to memory: ${retryErr.message}`, retryErr);
          closeHandle();
          mode = "memory";
          return null;
        }
      }
      logWarn(logger, `[project-index] open failed, falling back to memory: ${err.message}`, err);
      closeHandle();
      mode = "memory";
      return null;
    }
  }

  function runWithRecovery(fn, fallback) {
    const conn = openDb();
    if (!conn) return fallback();
    try {
      return fn(conn, stmts);
    } catch (err) {
      if (err instanceof SchemaMismatchError || isCorruptError(err)) {
        logWarn(logger, `[project-index] query/write corruption detected, rebuilding: ${err.message}`, err);
        closeHandle();
        unlinkDbFiles();
        const fresh = openDb();
        if (fresh) {
          try {
            return fn(fresh, stmts);
          } catch (retryErr) {
            logWarn(logger, `[project-index] retry after rebuild failed, falling back to memory: ${retryErr.message}`, retryErr);
            closeHandle();
            mode = "memory";
            return fallback();
          }
        }
        mode = "memory";
        return fallback();
      }
      throw err;
    }
  }

  function bindLineParams(stmt, row) {
    stmt.run(
      row.project_id, row.slug, row.id, row.title, row.status, row.archived, row.pinned,
      row.area, row.priority, row.who, row.created_at, row.updated_at, row.last_activity_at,
      row.unread, row.work_count, row.open_work_count, row.workflow_id, row.workflow_state,
      row.workflow_run, row.parent_slug, row.file_mtime_ms, row.file_hash, row.summary_json
    );
  }

  function bindWorkParams(stmt, row) {
    stmt.run(
      row.project_id, row.slug, row.work_id, row.step_index, row.who, row.model,
      row.done, row.off, row.started_at, row.ended_at, row.workflow_step,
      row.workflow_round, row.verdict, row.file_hash
    );
  }

  function countDelta(before, after) {
    const open = row => row && !row.archived ? 1 : 0;
    return [open(after) - open(before), (after?.archived || 0) - (before?.archived || 0)];
  }

  // Called inside BEGIN IMMEDIATE, before patchSnapshot. Recount only when
  // another connection could have changed the baseline, or after a reopen.
  function adjustCounts(s, pid, slug, after) {
    const snapshot = snapshots.get(pid);
    if (!snapshot || snapshot.version !== s.dataVersion.get().data_version) {
      s.refreshMetaCounts.run(pid, pid, pid);
      return;
    }
    const [open, archived] = countDelta(snapshot.lines.get(slug), after);
    if (open || archived) s.adjustMetaCounts.run(open, archived, pid);
  }

  function adjustMemCounts(pid, before, after) {
    const meta = memMeta.get(pid);
    if (!meta) return;
    const [open, archived] = countDelta(before, after);
    meta.line_count += open;
    meta.archived_count += archived;
  }

  function getProjectMeta(projectId) {
    const pid = String(projectId || "").trim();
    if (!pid) return null;
    return runWithRecovery(
      (_conn, s) => metaFromDbRow(s.getMeta.get(pid)),
      () => metaFromDbRow(memMeta.get(pid) || null)
    );
  }

  function upsertProjectSnapshot(projectId, { lines = [], archived = [], works = [], rev = "", scannedAt = Date.now(), immutable = false } = {}) {
    const pid = String(projectId || "").trim();
    if (!pid) return null;

    const lineMap = new Map();
    if (Array.isArray(lines)) {
      for (const raw of lines) {
        const norm = snapshotRow(pid, raw, normalizeLineRow, immutable, false);
        if (norm) lineMap.set(norm.slug, norm);
      }
    }
    if (Array.isArray(archived)) {
      for (const raw of archived) {
        const norm = snapshotRow(pid, raw, normalizeLineRow, immutable, true);
        if (norm) lineMap.set(norm.slug, norm);
      }
    }
    const lineRows = [...lineMap.values()];

    const workMap = new Map();
    if (Array.isArray(works)) {
      for (const raw of works) {
        const norm = snapshotRow(pid, raw, normalizeWorkRow, immutable);
        if (norm) workMap.set(`${norm.slug}\0${norm.work_id}`, norm);
      }
    }
    const workRows = [...workMap.values()];

    let lineCount = 0;
    let archivedCount = 0;
    for (const row of lineRows) {
      if (row.archived) archivedCount++;
      else lineCount++;
    }
    const metaRow = {
      project_id: pid,
      rev: String(rev ?? ""),
      scanned_at: Math.max(0, toInt(scannedAt, Date.now())),
      line_count: lineCount,
      archived_count: archivedCount,
    };

    return runWithRecovery(
      (conn, s) => {
        conn.exec("BEGIN IMMEDIATE");
        try {
          const version = s.dataVersion.get().data_version;
          const cached = snapshots.get(pid);
          const previous = cached?.version === version ? cached : {
            lines:new Map(s.snapshotLines.all(pid).map(r => [r.slug, r])),
            works:new Map(s.snapshotWorks.all(pid).map(r => [workKey(r), r])),
          };
          for (const slug of previous.lines.keys()) if (!lineMap.has(slug)) s.deleteLine.run(pid, slug);
          for (const [key, row] of previous.works) if (!workMap.has(key)) s.deleteWork.run(pid, row.slug, row.work_id);
          for (const [slug, row] of lineMap) if (differs(previous.lines.get(slug), row)) bindLineParams(s.upsertLine, row);
          for (const [key, row] of workMap) if (differs(previous.works.get(key), row)) bindWorkParams(s.upsertWork, row);
          s.upsertMeta.run(metaRow.project_id, metaRow.rev, metaRow.scanned_at, metaRow.line_count, metaRow.archived_count);
          conn.exec("COMMIT");
          snapshots.set(pid, { version, lines:lineMap, works:workMap });
          return metaFromDbRow(metaRow);
        } catch (err) {
          try { conn.exec("ROLLBACK"); } catch {}
          throw err;
        }
      },
      () => {
        memLines.set(pid, new Map(lineRows.map(r => [r.slug, { ...r }])));
        memWorks.set(pid, new Map(workRows.map(r => [`${r.slug}\0${r.work_id}`, { ...r }])));
        memMeta.set(pid, { ...metaRow });
        return metaFromDbRow(metaRow);
      }
    );
  }

  function upsertLine(projectId, lineRow, workRows = null) {
    const pid = String(projectId || "").trim();
    if (!pid || !lineRow || typeof lineRow !== "object") return null;

    const hasWorks = Array.isArray(workRows);
    const normWorks = [];
    if (hasWorks) {
      const seen = new Map();
      for (const raw of workRows) {
        const norm = normalizeWorkRow(pid, raw, lineRow.slug);
        if (norm) seen.set(norm.work_id, norm);
      }
      normWorks.push(...seen.values());
    }

    const lineInput = { ...lineRow };
    if (hasWorks) {
      if (lineInput.workCount === undefined && lineInput.work_count === undefined) {
        lineInput.workCount = normWorks.length;
      }
      if (lineInput.openWorkCount === undefined && lineInput.open_work_count === undefined) {
        lineInput.openWorkCount = normWorks.filter(w => !w.done && !w.off).length;
      }
    }

    const normLine = normalizeLineRow(pid, lineInput, false);
    if (!normLine) return null;

    return runWithRecovery(
      (conn, s) => {
        conn.exec("BEGIN IMMEDIATE");
        try {
          bindLineParams(s.upsertLine, normLine);
          if (hasWorks) {
            s.deleteLineWorks.run(pid, normLine.slug);
            for (const w of normWorks) bindWorkParams(s.upsertWork, w);
          }
          adjustCounts(s, pid, normLine.slug, normLine);
          conn.exec("COMMIT");
          patchSnapshot(pid, normLine.slug, normLine, hasWorks ? normWorks : null);
          return lineFromDbRow(normLine);
        } catch (err) {
          try { conn.exec("ROLLBACK"); } catch {}
          throw err;
        }
      },
      () => {
        let projLines = memLines.get(pid);
        if (!projLines) memLines.set(pid, projLines = new Map());
        adjustMemCounts(pid, projLines.get(normLine.slug), normLine);
        projLines.set(normLine.slug, { ...normLine });
        if (hasWorks) {
          let projWorks = memWorks.get(pid);
          if (!projWorks) memWorks.set(pid, projWorks = new Map());
          const prefix = `${normLine.slug}\0`;
          for (const k of [...projWorks.keys()]) {
            if (k.startsWith(prefix)) projWorks.delete(k);
          }
          for (const w of normWorks) projWorks.set(`${w.slug}\0${w.work_id}`, { ...w });
        }
        return lineFromDbRow(normLine);
      }
    );
  }

  function deleteLine(projectId, slug) {
    const pid = String(projectId || "").trim();
    const sl = String(slug || "").trim();
    if (!pid || !sl) return false;

    return runWithRecovery(
      (conn, s) => {
        conn.exec("BEGIN IMMEDIATE");
        try {
          const res = s.deleteLine.run(pid, sl);
          s.deleteLineWorks.run(pid, sl);
          adjustCounts(s, pid, sl, null);
          conn.exec("COMMIT");
          patchSnapshot(pid, sl, null, []);
          return Number(res?.changes || 0) > 0;
        } catch (err) {
          try { conn.exec("ROLLBACK"); } catch {}
          throw err;
        }
      },
      () => {
        const projLines = memLines.get(pid);
        adjustMemCounts(pid, projLines?.get(sl), null);
        const deleted = Boolean(projLines?.delete(sl));
        const projWorks = memWorks.get(pid);
        if (projWorks) {
          const prefix = `${sl}\0`;
          for (const k of [...projWorks.keys()]) {
            if (k.startsWith(prefix)) projWorks.delete(k);
          }
        }
        return deleted;
      }
    );
  }

  function queryLines(projectId, { archived = false, status = "", search = "", limit = 100, offset = 0 } = {}) {
    const pid = String(projectId || "").trim();
    if (!pid) return { items: [], total: 0, hasMore: false };

    const filterArchived = archived !== null && archived !== "all";
    const archFlag = Boolean(archived) ? 1 : 0;
    const statusFilter = typeof status === "string" ? status.trim().toLowerCase() : "";
    const searchFilter = typeof search === "string" ? search.trim().toLowerCase() : "";
    const safeLimit = Math.max(0, toInt(limit, 100));
    const safeOffset = Math.max(0, toInt(offset, 0));

    return runWithRecovery(
      (conn) => {
        const where = ["project_id = ?"];
        const params = [pid];
        if (filterArchived) {
          where.push("archived = ?");
          params.push(archFlag);
        }
        if (statusFilter) {
          where.push("LOWER(status) = ?");
          params.push(statusFilter);
        }
        if (searchFilter) {
          const pattern = `%${escapeLike(searchFilter)}%`;
          where.push(
            "(LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(slug) LIKE ? ESCAPE '\\' OR LOWER(id) LIKE ? ESCAPE '\\' OR LOWER(area) LIKE ? ESCAPE '\\' OR LOWER(who) LIKE ? ESCAPE '\\')"
          );
          params.push(pattern, pattern, pattern, pattern, pattern);
        }
        const whereSql = where.join(" AND ");
        const totalRow = conn.prepare(`SELECT COUNT(*) AS cnt FROM lines_index WHERE ${whereSql}`).get(...params);
        const total = Number(totalRow?.cnt || 0);
        if (safeLimit === 0 || safeOffset >= total) {
          return { items: [], total, hasMore: safeOffset < total };
        }
        const rows = conn.prepare(`
          SELECT * FROM lines_index
          WHERE ${whereSql}
          ORDER BY pinned DESC, updated_at DESC, slug ASC
          LIMIT ? OFFSET ?
        `).all(...params, safeLimit, safeOffset);
        const items = rows.map(lineFromDbRow);
        return { items, total, hasMore: safeOffset + items.length < total };
      },
      () => {
        const projLines = memLines.get(pid);
        if (!projLines || !projLines.size) return { items: [], total: 0, hasMore: false };
        const matched = [];
        for (const row of projLines.values()) {
          if (filterArchived && row.archived !== archFlag) continue;
          if (statusFilter && row.status.toLowerCase() !== statusFilter) continue;
          if (searchFilter) {
            const hit = row.title.toLowerCase().includes(searchFilter)
              || row.slug.toLowerCase().includes(searchFilter)
              || row.id.toLowerCase().includes(searchFilter)
              || row.area.toLowerCase().includes(searchFilter)
              || row.who.toLowerCase().includes(searchFilter);
            if (!hit) continue;
          }
          matched.push(row);
        }
        matched.sort((a, b) => (b.pinned - a.pinned) || (b.updated_at - a.updated_at) || cmpStr(a.slug, b.slug));
        const total = matched.length;
        const page = safeLimit === 0 ? [] : matched.slice(safeOffset, safeOffset + safeLimit).map(lineFromDbRow);
        return { items: page, total, hasMore: safeOffset + page.length < total };
      }
    );
  }

  function queryWorks(projectId, { slug = "" } = {}) {
    const pid = String(projectId || "").trim();
    if (!pid) return [];
    const sl = String(slug || "").trim();
    return runWithRecovery(
      (_conn, s) => {
        const rows = sl ? s.querySlugWorks.all(pid, sl) : s.queryProjectWorks.all(pid);
        return rows.map(workFromDbRow);
      },
      () => {
        const projWorks = memWorks.get(pid);
        if (!projWorks || !projWorks.size) return [];
        const rows = [];
        for (const row of projWorks.values()) {
          if (sl && row.slug !== sl) continue;
          rows.push(row);
        }
        rows.sort((a, b) => (sl ? 0 : cmpStr(a.slug, b.slug)) || (a.step_index - b.step_index) || cmpStr(a.work_id, b.work_id));
        return rows.map(workFromDbRow);
      }
    );
  }

  function getHomeCounts(projectId) {
    const pid = String(projectId || "").trim();
    if (!pid) return null;

    function computeCounts(meta, lineRows, worksIndexCount) {
      let active = 0;
      let working = 0;
      let waiting = 0;
      let review = 0;
      let archived = 0;
      let sumLineWorks = 0;
      for (const row of lineRows) {
        sumLineWorks += Number(row.work_count) || 0;
        if (row.archived) {
          archived++;
          continue;
        }
        active++;
        const bucket = classifyLineForCounts(row);
        if (bucket === "working") working++;
        else if (bucket === "waiting") waiting++;
        else if (bucket === "review") review++;
      }
      return {
        active,
        working,
        waiting,
        review,
        archived,
        totalWorks: Math.max(Number(worksIndexCount) || 0, sumLineWorks),
        scannedAt: Number(meta.scanned_at) || 0,
      };
    }

    return runWithRecovery(
      (_conn, s) => {
        const meta = s.getMeta.get(pid);
        if (!meta) return null;
        const lineRows = s.homeLineRows.all(pid);
        const worksRow = s.homeWorksCount.get(pid);
        return computeCounts(meta, lineRows, worksRow?.cnt || 0);
      },
      () => {
        const meta = memMeta.get(pid);
        if (!meta) return null;
        const lineRows = memLines.get(pid) ? [...memLines.get(pid).values()] : [];
        const worksCount = memWorks.get(pid)?.size || 0;
        return computeCounts(meta, lineRows, worksCount);
      }
    );
  }

  function upsertContract(projectId, slug, contract) {
    const norm = normalizeContractRow(projectId, slug, contract);
    if (!norm) return null;

    return runWithRecovery(
      (_conn, s) => {
        s.upsertContract.run(
          norm.project_id, norm.slug, norm.run_num, norm.gen, norm.state, norm.workflow_id,
          norm.current_step, norm.current_round, norm.stop_intent, norm.active_dispatch_id,
          norm.next_check_at, norm.stalled_reason, norm.updated_at, norm.contract_json
        );
        return contractFromDbRow(norm);
      },
      () => {
        memContracts.set(`${norm.project_id}\0${norm.slug}\0${norm.run_num}`, { ...norm });
        return contractFromDbRow(norm);
      }
    );
  }

  function getContract(projectId, slug, runNum = null) {
    const pid = String(projectId || "").trim();
    const sl = String(slug || "").trim();
    if (!pid || !sl) return null;
    const hasRun = runNum !== null && runNum !== undefined && Number.isFinite(Number(runNum));
    const run = hasRun ? Math.max(0, Math.trunc(Number(runNum))) : null;

    return runWithRecovery(
      (_conn, s) => {
        const row = hasRun ? s.getContractByRun.get(pid, sl, run) : s.getLatestContract.get(pid, sl);
        return contractFromDbRow(row || null);
      },
      () => {
        if (hasRun) {
          return contractFromDbRow(memContracts.get(`${pid}\0${sl}\0${run}`) || null);
        }
        let best = null;
        for (const row of memContracts.values()) {
          if (row.project_id !== pid || row.slug !== sl) continue;
          if (!best || row.run_num > best.run_num) best = row;
        }
        return contractFromDbRow(best);
      }
    );
  }

  function removeContract(projectId, slug, runNum = null) {
    const pid = String(projectId || "").trim();
    const sl = String(slug || "").trim();
    if (!pid || !sl) return false;
    const hasRun = runNum !== null && runNum !== undefined && Number.isFinite(Number(runNum));
    const run = hasRun ? Math.max(0, Math.trunc(Number(runNum))) : null;

    return runWithRecovery(
      (_conn, s) => {
        const res = hasRun ? s.deleteContractByRun.run(pid, sl, run) : s.deleteContractsForSlug.run(pid, sl);
        return Number(res?.changes || 0) > 0;
      },
      () => {
        if (hasRun) {
          return memContracts.delete(`${pid}\0${sl}\0${run}`);
        }
        let removed = false;
        const prefix = `${pid}\0${sl}\0`;
        for (const key of [...memContracts.keys()]) {
          if (key.startsWith(prefix)) {
            memContracts.delete(key);
            removed = true;
          }
        }
        return removed;
      }
    );
  }

  function listActiveContracts({ projectId = "" } = {}) {
    const pid = String(projectId || "").trim();
    return runWithRecovery(
      (_conn, s) => {
        const rows = pid ? s.listProjectActiveContracts.all(pid) : s.listAllActiveContracts.all();
        return rows.map(contractFromDbRow);
      },
      () => {
        const out = [];
        for (const row of memContracts.values()) {
          if (!ACTIVE_CONTRACT_STATE_SET.has(row.state)) continue;
          if (pid && row.project_id !== pid) continue;
          out.push(row);
        }
        out.sort((a, b) =>
          (a.updated_at - b.updated_at)
          || cmpStr(a.project_id, b.project_id)
          || cmpStr(a.slug, b.slug)
          || (a.run_num - b.run_num)
        );
        return out.map(contractFromDbRow);
      }
    );
  }

  function invalidateProject(projectId, { includeContracts = false } = {}) {
    const pid = String(projectId || "").trim();
    if (!pid) return;
    const clearContracts = Boolean(includeContracts);

    runWithRecovery(
      (conn, s) => {
        conn.exec("BEGIN IMMEDIATE");
        try {
          snapshots.delete(pid);
          s.deleteMeta.run(pid);
          s.deleteProjectLines.run(pid);
          s.deleteProjectWorks.run(pid);
          if (clearContracts) s.deleteProjectContracts.run(pid);
          conn.exec("COMMIT");
        } catch (err) {
          try { conn.exec("ROLLBACK"); } catch {}
          throw err;
        }
      },
      () => {
        memMeta.delete(pid);
        memLines.delete(pid);
        memWorks.delete(pid);
        if (clearContracts) {
          const prefix = `${pid}\0`;
          for (const key of [...memContracts.keys()]) {
            if (key.startsWith(prefix)) memContracts.delete(key);
          }
        }
      }
    );
  }

  function rebuildFromDisk(projectId, scanFn) {
    if (typeof scanFn !== "function") {
      throw new TypeError("rebuildFromDisk requires a scanFn function");
    }
    const scanned = scanFn(projectId);
    if (scanned && typeof scanned.then === "function") {
      return scanned.then(snapshot => upsertProjectSnapshot(projectId, snapshot || {}));
    }
    return upsertProjectSnapshot(projectId, scanned || {});
  }

  function close() {
    closed = true;
    closeHandle();
  }

  return {
    dbPath,
    get backend() {
      return mode;
    },
    isOpen() {
      return db !== null;
    },
    getProjectMeta,
    upsertProjectSnapshot,
    upsertLine,
    deleteLine,
    queryLines,
    queryWorks,
    getHomeCounts,
    upsertContract,
    getContract,
    removeContract,
    listActiveContracts,
    invalidateProject,
    rebuildFromDisk,
    close,
  };
}

module.exports = {
  createProjectIndex,
  SCHEMA_VERSION,
  ACTIVE_CONTRACT_STATES,
  DB_FILENAME,
  isCorruptError,
};
