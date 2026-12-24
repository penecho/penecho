"use strict";
// Rebuildable local SQLite cache for Project Home metrics (home-metrics.sqlite).
// Stores visit timestamps, categorized workflow review findings, model-by-role runs and reader-model next-Ask labels
// (work_feedback_labels, Your Experience Rate M15) in WAL mode
// inside PenEcho's state directory (never inside project docs/git). Auto-recovers on corruption or
// schema mismatch and degrades cleanly to an in-memory Map fallback when node:sqlite is unavailable.

const fs = require("node:fs");
const path = require("node:path");
const { loadSqlite } = require("../../packages/platform/sqlite.js");

// v3: work_feedback_labels, and Experience Rate (M15) signal columns on model_role_runs. line_visits and
// work_feedback_labels are kept across rebuilds; the other tables are derived and rebuilt from project files.
const SCHEMA_VERSION = 3;
const FEEDBACK_LABELS = new Set(["C", "R", "N", "X"]);
const FEEDBACK_SOURCES = new Set(["model", "rule"]);
const EXP_STRATUM_RE = /^(?:[dos][0-3]|u)$/;
const MAX_VISITS_STORED = 200;
const DEFAULT_VISITS_LIMIT = 40;
const FUTURE_CLAMP_MS = 60_000;
const SLUG_RE = /^[^/\\\0]{1,200}$/;
const CORRUPT_RE = /corrupt|malformed|not a database|sqlite_corrupt|sqlite_notadb/i;

function isCorruptError(err) {
  const msg = String(err?.message || err || "");
  const code = String(err?.errcode || err?.code || "");
  return CORRUPT_RE.test(msg) || CORRUPT_RE.test(code);
}

function validSlug(slug) {
  return typeof slug === "string" && SLUG_RE.test(slug) && slug !== "." && slug !== "..";
}

function clampTimestamp(raw, maxTs) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const clamped = Math.min(Math.floor(num), maxTs);
  return clamped > 0 ? clamped : 0;
}

function parseJsonArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normalizeFindingInput(projectId, row) {
  const challengerIds = Array.isArray(row.challengerIds)
    ? row.challengerIds.map(x => String(x || "")).filter(Boolean)
    : parseJsonArray(row.challenger_ids_json);
  const findings = Array.isArray(row.findings)
    ? row.findings
    : parseJsonArray(row.findings_json);
  const p0 = Math.max(0, Math.trunc(Number(row.p0) || 0));
  const p1 = Math.max(0, Math.trunc(Number(row.p1) || 0));
  const p2 = Math.max(0, Math.trunc(Number(row.p2) || 0));
  const p3 = Math.max(0, Math.trunc(Number(row.p3) || 0));
  const serious = row.serious != null ? Boolean(row.serious) : (p0 + p1 > 0);
  const status = String(row.status || (serious ? "open" : "clean"));
  const fixed = row.fixed != null ? Boolean(row.fixed) : status === "fixed";
  const open = row.open != null ? Boolean(row.open) : status === "open";
  return {
    projectId:String(row.projectId ?? row.project_id ?? projectId),
    slug:String(row.slug || ""),
    workId:String(row.workId ?? row.work_id ?? ""),
    title:String(row.title || ""),
    workflowId:String(row.workflowId ?? row.workflow_id ?? ""),
    workflowName:String(row.workflowName ?? row.workflow_name ?? ""),
    stepId:String(row.stepId ?? row.step_id ?? ""),
    challengerIds,
    challengerName:String(row.challengerName ?? row.challenger_name ?? ""),
    categoryId:String(row.categoryId ?? row.category_id ?? "acceptance"),
    categoryName:String(row.categoryName ?? row.category_name ?? "Acceptance"),
    reviewerModel:String(row.reviewerModel ?? row.reviewer_model ?? row.reviewer ?? ""),
    p0,
    p1,
    p2,
    p3,
    serious,
    status,
    fixed,
    open,
    findings,
    checkedAt:Math.trunc(Number(row.checkedAt ?? row.checked_at ?? row.at) || 0),
  };
}

function findingFromDbRow(row) {
  return {
    projectId:row.project_id,
    slug:row.slug,
    workId:row.work_id,
    title:row.title,
    workflowId:row.workflow_id,
    workflowName:row.workflow_name,
    stepId:row.step_id,
    challengerIds:parseJsonArray(row.challenger_ids_json),
    challengerName:row.challenger_name,
    categoryId:row.category_id,
    categoryName:row.category_name,
    reviewerModel:row.reviewer_model,
    p0:Number(row.p0) || 0,
    p1:Number(row.p1) || 0,
    p2:Number(row.p2) || 0,
    p3:Number(row.p3) || 0,
    serious:Boolean(row.serious),
    status:row.status,
    fixed:Boolean(row.fixed),
    open:Boolean(row.open),
    findings:parseJsonArray(row.findings_json),
    checkedAt:Number(row.checked_at) || 0,
  };
}

function normalizeModelRunInput(projectId, row) {
  const rawScore = row.score;
  const score = rawScore != null && Number.isFinite(Number(rawScore)) ? Number(rawScore) : null;
  const rawDuration = row.durationMs ?? row.duration_ms;
  const durationMs = rawDuration != null && Number.isFinite(Number(rawDuration)) ? Math.trunc(Number(rawDuration)) : null;
  return {
    projectId:String(row.projectId ?? row.project_id ?? projectId),
    slug:String(row.slug || ""),
    workId:String(row.workId ?? row.work_id ?? ""),
    runner:String(row.runner || ""),
    model:String(row.model || ""),
    effort:String(row.effort || ""),
    role:String(row.role || ""),
    scope:String(row.scope || "standard"),
    state:String(row.state || "done"),
    score,
    verdict:String(row.verdict || ""),
    durationMs,
    isReview:Boolean(row.isReview ?? row.is_review),
    p0:Math.max(0, Math.trunc(Number(row.p0) || 0)),
    p1:Math.max(0, Math.trunc(Number(row.p1) || 0)),
    fixed:Boolean(row.fixed),
    routeSource:String(row.routeSource ?? row.route_source ?? "").trim().toLowerCase(),
    createdAt:Math.trunc(Number(row.createdAt ?? row.created_at) || 0),
    ...normalizeExpInput(row),
  };
}

// Experience Rate (M15) per Work: y in {0, 0.5, 1} or null, its stratum, and v/k for the fell-short and kept/moved counts.
function normalizeExpInput(row) {
  const rawY = row.expY ?? row.exp_y;
  const y = rawY === 0 || rawY === 0.5 || rawY === 1 ? rawY : null;
  const stratum = String(row.expStratum ?? row.exp_stratum ?? "");
  const bit = value => (value === 0 || value === 1 ? value : null);
  return {
    expY:y,
    expStratum:y != null && EXP_STRATUM_RE.test(stratum) ? stratum : "",
    expV:y != null ? bit(row.expV ?? row.exp_v) : null,
    expK:y != null ? bit(row.expK ?? row.exp_k) : null,
    expMark:y != null && Boolean(row.expMark ?? row.exp_mark),
  };
}

function modelRunFromDbRow(row) {
  return {
    projectId:row.project_id,
    slug:row.slug,
    workId:row.work_id,
    runner:row.runner,
    model:row.model,
    effort:row.effort,
    role:row.role,
    scope:row.scope,
    state:row.state,
    score:row.score == null ? null : Number(row.score),
    verdict:row.verdict,
    durationMs:row.duration_ms == null ? null : Number(row.duration_ms),
    isReview:Boolean(row.is_review),
    p0:Number(row.p0) || 0,
    p1:Number(row.p1) || 0,
    fixed:Boolean(row.fixed),
    routeSource:String(row.route_source || ""),
    createdAt:Number(row.created_at) || 0,
    ...normalizeExpInput({ expY:row.exp_y == null ? null : Number(row.exp_y), expStratum:row.exp_stratum, expV:row.exp_v == null ? null : Number(row.exp_v), expK:row.exp_k == null ? null : Number(row.exp_k), expMark:Number(row.exp_mark) === 1 }),
  };
}

function createHomeMetricsDb({ directory = "", loadSqlite: loadSqliteFn = loadSqlite } = {}) {
  const enabled = Boolean(directory);
  const dbPath = enabled ? path.join(directory, "home-metrics.sqlite") : "";
  let db = null;
  let stmts = null;
  let closed = false;

  // In-memory Map fallback (used when directory is falsy or node:sqlite is unavailable).
  const memVisits = new Map(); // projectId -> Map<slug, visitedAt>
  const memSyncMeta = new Map(); // projectId -> { stateRev, recordsVer, syncedAt }
  const memFindings = new Map(); // projectId -> Array<finding>
  const memRuns = new Map(); // projectId -> Array<modelRun>
  const memLabels = new Map(); // `${projectId}\0${slug}\0${workId}` -> label row
  const memLabelRevs = new Map(); // projectId -> monotonic write count
  let memLabelTotalRev = 0;
  const snapshots = new Map(), labelMaps = new Map();
  let metricsVersion = 0;
  // Preserve INSERT OR REPLACE's last-row-wins behavior for duplicate keys.
  const byKey = (rows, key) => new Map(rows.map(row => [key(row), row]));
  const findingKey = row => JSON.stringify([row.slug, row.workId]);
  const runKey = row => JSON.stringify([row.slug, row.workId, row.role]);

  function createTables(conn) {
    conn.exec(`
      CREATE TABLE IF NOT EXISTS line_visits (
        project_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        visited_at INTEGER NOT NULL,
        PRIMARY KEY (project_id, slug)
      );
      CREATE INDEX IF NOT EXISTS idx_line_visits_proj ON line_visits(project_id, visited_at DESC);

      CREATE TABLE IF NOT EXISTS project_sync_meta (
        project_id TEXT PRIMARY KEY,
        state_rev TEXT NOT NULL,
        records_ver TEXT NOT NULL,
        synced_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflow_findings (
        project_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        work_id TEXT NOT NULL,
        title TEXT NOT NULL,
        workflow_id TEXT NOT NULL,
        workflow_name TEXT NOT NULL,
        step_id TEXT NOT NULL,
        challenger_ids_json TEXT NOT NULL,
        challenger_name TEXT NOT NULL,
        category_id TEXT NOT NULL,
        category_name TEXT NOT NULL,
        reviewer_model TEXT NOT NULL,
        p0 INTEGER NOT NULL,
        p1 INTEGER NOT NULL,
        p2 INTEGER NOT NULL,
        p3 INTEGER NOT NULL,
        serious INTEGER NOT NULL,
        status TEXT NOT NULL,
        fixed INTEGER NOT NULL,
        open INTEGER NOT NULL,
        findings_json TEXT NOT NULL,
        checked_at INTEGER NOT NULL,
        PRIMARY KEY (project_id, slug, work_id)
      );
      CREATE INDEX IF NOT EXISTS idx_wf_proj_at ON workflow_findings(project_id, checked_at DESC);

      CREATE TABLE IF NOT EXISTS model_role_runs (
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
        route_source TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        exp_y REAL,
        exp_stratum TEXT NOT NULL DEFAULT '',
        exp_v INTEGER,
        exp_k INTEGER,
        exp_mark INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (project_id, slug, work_id, role)
      );
      CREATE INDEX IF NOT EXISTS idx_mrr_at_role ON model_role_runs(created_at DESC, role, model);

      CREATE TABLE IF NOT EXISTS work_feedback_labels (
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

      CREATE TABLE IF NOT EXISTS work_feedback_meta (
        project_id TEXT PRIMARY KEY,
        rev INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  function initSchema(conn) {
    conn.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 3000;
    `);
    const versionRow = conn.prepare("PRAGMA user_version").get();
    const currentVersion = Number(versionRow?.user_version ?? 0);
    // Install the schema atomically, avoiding a WAL commit per table/index.
    conn.exec("BEGIN IMMEDIATE");
    try {
      if (currentVersion !== 0 && currentVersion !== SCHEMA_VERSION) {
        conn.exec(`
          DROP TABLE IF EXISTS project_sync_meta;
          DROP TABLE IF EXISTS workflow_findings;
          DROP TABLE IF EXISTS model_role_runs;
        `);
      }
      createTables(conn);
      conn.exec(`
        INSERT OR IGNORE INTO work_feedback_meta (project_id, rev)
        SELECT project_id, COUNT(*) FROM work_feedback_labels GROUP BY project_id;
      `);
      conn.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
      conn.exec("COMMIT");
    } catch (error) {
      try { conn.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }

  function prepareStatements(conn) {
    return {
      upsertVisit:conn.prepare(`
        INSERT INTO line_visits (project_id, slug, visited_at)
        VALUES (?, ?, ?)
        ON CONFLICT(project_id, slug) DO UPDATE SET visited_at = MAX(line_visits.visited_at, excluded.visited_at)
      `),
      trimVisits:conn.prepare(`
        DELETE FROM line_visits
        WHERE project_id = ? AND slug NOT IN (
          SELECT slug FROM line_visits WHERE project_id = ? ORDER BY visited_at DESC, slug ASC LIMIT ${MAX_VISITS_STORED}
        )
      `),
      getVisits:conn.prepare(`
        SELECT slug, visited_at FROM line_visits
        WHERE project_id = ?
        ORDER BY visited_at DESC, slug ASC
        LIMIT ?
      `),
      // One read transaction on warm Home requests, including projects with no visits.
      homeRefresh:conn.prepare(`
        SELECT NULL AS slug, COALESCE(SUM(rev), 0) AS value FROM work_feedback_meta
        UNION ALL
        SELECT slug, visited_at FROM (
          SELECT slug, visited_at FROM line_visits WHERE project_id = ?
          ORDER BY visited_at DESC, slug ASC LIMIT ?
        )
      `),
      getSingleVisit:conn.prepare("SELECT visited_at FROM line_visits WHERE project_id = ? AND slug = ?"),
      deleteVisit:conn.prepare("DELETE FROM line_visits WHERE project_id = ? AND slug = ?"),
      syncVersions:conn.prepare("SELECT m.project_id, m.state_rev, m.records_ver, COALESCE(f.rev, 0) AS labels_rev FROM project_sync_meta m LEFT JOIN work_feedback_meta f ON f.project_id = m.project_id"),
      projectLabels:conn.prepare("SELECT slug, work_id, ask_hash, label, labeled_at FROM work_feedback_labels WHERE project_id = ?"),
      deleteLabel:conn.prepare("DELETE FROM work_feedback_labels WHERE project_id = ? AND slug = ? AND work_id = ?"),
      getSyncMeta:conn.prepare("SELECT state_rev, records_ver, synced_at FROM project_sync_meta WHERE project_id = ?"),
      upsertSyncMeta:conn.prepare(`
        INSERT INTO project_sync_meta (project_id, state_rev, records_ver, synced_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET
          state_rev = excluded.state_rev,
          records_ver = excluded.records_ver,
          synced_at = excluded.synced_at
      `),
      version:conn.prepare("PRAGMA main.data_version"),
      allFindings:conn.prepare("SELECT * FROM workflow_findings WHERE project_id = ?"),
      projectRuns:conn.prepare("SELECT * FROM model_role_runs WHERE project_id = ?"),
      deleteFinding:conn.prepare("DELETE FROM workflow_findings WHERE project_id = ? AND slug = ? AND work_id = ?"),
      insertFinding:conn.prepare(`
        INSERT OR REPLACE INTO workflow_findings (
          project_id, slug, work_id, title, workflow_id, workflow_name, step_id,
          challenger_ids_json, challenger_name, category_id, category_name, reviewer_model,
          p0, p1, p2, p3, serious, status, fixed, open, findings_json, checked_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      queryFindings:conn.prepare(`
        SELECT * FROM workflow_findings
        WHERE project_id = ? AND checked_at >= ?
        ORDER BY checked_at DESC, slug ASC, work_id ASC
      `),
      deleteRun:conn.prepare("DELETE FROM model_role_runs WHERE project_id = ? AND slug = ? AND work_id = ? AND role = ?"),
      insertRun:conn.prepare(`
        INSERT OR REPLACE INTO model_role_runs (
          project_id, slug, work_id, runner, model, effort, role, scope, state,
          score, verdict, duration_ms, is_review, p0, p1, fixed, route_source, created_at,
          exp_y, exp_stratum, exp_v, exp_k, exp_mark
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      getLabel:conn.prepare("SELECT ask_hash, label, source, model, labeled_at FROM work_feedback_labels WHERE project_id = ? AND slug = ? AND work_id = ?"),
      upsertLabel:conn.prepare(`
        INSERT INTO work_feedback_labels (project_id, slug, work_id, ask_hash, label, source, model, labeled_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id, slug, work_id) DO UPDATE SET
          ask_hash = excluded.ask_hash, label = excluded.label, source = excluded.source,
          model = excluded.model, labeled_at = excluded.labeled_at
      `),
      bumpLabelRev:conn.prepare(`
        INSERT INTO work_feedback_meta (project_id, rev)
        VALUES (?, 1)
        ON CONFLICT(project_id) DO UPDATE SET rev = work_feedback_meta.rev + 1
      `),
      getProjectLabelRev:conn.prepare("SELECT rev FROM work_feedback_meta WHERE project_id = ?"),
      getTotalLabelRev:conn.prepare("SELECT COALESCE(SUM(rev), 0) AS rev FROM work_feedback_meta"),
      queryAllRuns:conn.prepare(`
        SELECT * FROM model_role_runs
        WHERE created_at >= ?
        ORDER BY created_at DESC
      `),
    };
  }

  function closeHandle() {
    snapshots.clear();
    labelMaps.clear();
    metricsVersion++;
    stmts = null;
    if (db) {
      try { db.close(); } catch {}
      db = null;
    }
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
    fs.mkdirSync(directory, { recursive:true });
    const conn = new sqlite.DatabaseSync(dbPath);
    try {
      initSchema(conn);
      // Probe reads on open so corrupted/non-SQLite files fail fast and recover cleanly.
      conn.prepare("SELECT 1 FROM project_sync_meta LIMIT 1").get();
      conn.prepare("SELECT 1 FROM line_visits LIMIT 1").get();
      stmts = prepareStatements(conn);
      db = conn;
      return db;
    } catch (err) {
      try { conn.close(); } catch {}
      throw err;
    }
  }

  function openDb() {
    if (!enabled || closed) return null;
    if (db) return db;
    const sqlite = typeof loadSqliteFn === "function" ? loadSqliteFn() : null;
    if (!sqlite?.DatabaseSync) return null;
    try {
      return openFresh(sqlite);
    } catch (err) {
      if (isCorruptError(err)) {
        closeHandle();
        unlinkDbFiles();
        try {
          return openFresh(sqlite);
        } catch {
          return null;
        }
      }
      return null;
    }
  }

  function runWithRecovery(fn, fallback) {
    const conn = openDb();
    if (!conn) return fallback();
    try {
      return fn(conn, stmts);
    } catch (err) {
      if (isCorruptError(err)) {
        closeHandle();
        unlinkDbFiles();
        const fresh = openDb();
        if (fresh) {
          try { return fn(fresh, stmts); } catch { /* Fall back below. */ }
        }
        return fallback();
      }
      throw err;
    }
  }

  function memGetVisits(projectId, limit = DEFAULT_VISITS_LIMIT) {
    const map = memVisits.get(projectId);
    if (!map || !map.size) return {};
    const cap = Math.max(1, Math.trunc(Number(limit) || DEFAULT_VISITS_LIMIT));
    const entries = [...map.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, cap);
    const out = {};
    for (const [slug, ts] of entries) out[slug] = ts;
    return out;
  }

  function recordVisits(projectId, { visits = {}, seed = {} } = {}, now = Date.now()) {
    const pid = String(projectId || "").trim();
    if (!pid) return {};
    const maxTs = Math.floor(Number.isFinite(Number(now)) ? Number(now) : Date.now()) + FUTURE_CLAMP_MS;
    const merged = new Map();
    for (const source of [seed, visits]) {
      if (!source || typeof source !== "object") continue;
      for (const [slug, rawTs] of Object.entries(source)) {
        if (!validSlug(slug)) continue;
        const ts = clampTimestamp(rawTs, maxTs);
        if (!ts) continue;
        const prev = merged.get(slug) || 0;
        if (ts > prev) merged.set(slug, ts);
      }
    }

    return runWithRecovery(
      (conn, s) => {
        if (merged.size) {
          conn.exec("BEGIN IMMEDIATE");
          try {
            for (const [slug, ts] of merged.entries()) s.upsertVisit.run(pid, slug, ts);
            s.trimVisits.run(pid, pid);
            conn.exec("COMMIT");
          } catch (err) {
            try { conn.exec("ROLLBACK"); } catch {}
            throw err;
          }
        }
        const rows = s.getVisits.all(pid, DEFAULT_VISITS_LIMIT);
        const out = {};
        for (const r of rows) out[r.slug] = Number(r.visited_at);
        return out;
      },
      () => {
        let map = memVisits.get(pid);
        if (!map) memVisits.set(pid, map = new Map());
        for (const [slug, ts] of merged.entries()) {
          const prev = map.get(slug) || 0;
          if (ts > prev) map.set(slug, ts);
        }
        if (map.size > MAX_VISITS_STORED) {
          const keep = [...map.entries()]
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .slice(0, MAX_VISITS_STORED);
          memVisits.set(pid, new Map(keep));
        }
        return memGetVisits(pid, DEFAULT_VISITS_LIMIT);
      }
    );
  }

  function getVisits(projectId, limit = DEFAULT_VISITS_LIMIT) {
    const pid = String(projectId || "").trim();
    if (!pid) return {};
    const cap = Math.max(1, Math.trunc(Number(limit) || DEFAULT_VISITS_LIMIT));
    return runWithRecovery(
      (_conn, s) => {
        const rows = s.getVisits.all(pid, cap);
        const out = {};
        for (const r of rows) out[r.slug] = Number(r.visited_at);
        return out;
      },
      () => memGetVisits(pid, cap)
    );
  }

  function homeRefresh(projectId, limit) {
    return runWithRecovery((_conn, s) => {
      const rows = s.homeRefresh.all(projectId, limit);
      const visits = {};
      let labels = 0;
      for (const row of rows) {
        if (row.slug === null) labels = Number(row.value) || 0;
        else visits[row.slug] = Number(row.value);
      }
      return { visits, labels };
    }, () => ({ visits:memGetVisits(projectId, limit), labels:memLabelTotalRev }));
  }

  function renameVisit(projectId, fromSlug, toSlug) {
    const pid = String(projectId || "").trim();
    if (!pid || !validSlug(fromSlug) || !validSlug(toSlug) || fromSlug === toSlug) return;
    runWithRecovery(
      (conn, s) => {
        conn.exec("BEGIN IMMEDIATE");
        try {
          const prev = s.getSingleVisit.get(pid, fromSlug);
          if (prev && Number(prev.visited_at) > 0) {
            s.upsertVisit.run(pid, toSlug, Number(prev.visited_at));
            s.deleteVisit.run(pid, fromSlug);
          }
          conn.exec("COMMIT");
        } catch (err) {
          try { conn.exec("ROLLBACK"); } catch {}
          throw err;
        }
      },
      () => {
        const map = memVisits.get(pid);
        if (!map || !map.has(fromSlug)) return;
        const ts = map.get(fromSlug);
        const existing = map.get(toSlug) || 0;
        if (ts > existing) map.set(toSlug, ts);
        map.delete(fromSlug);
      }
    );
  }

  function getSyncMeta(projectId) {
    const pid = String(projectId || "").trim();
    if (!pid) return null;
    return runWithRecovery(
      (_conn, s) => {
        const row = s.getSyncMeta.get(pid);
        return row ? { stateRev:row.state_rev, recordsVer:row.records_ver, syncedAt:Number(row.synced_at) || 0 } : null;
      },
      () => memSyncMeta.get(pid) || null
    );
  }

  function getProjectSyncVersions(records = null, labels = null) {
    const versions = new Map();
    runWithRecovery((_conn, s) => {
      for (const row of s.syncVersions.all()) {
        versions.set(row.project_id, row.state_rev);
        records?.set(row.project_id, row.records_ver);
        labels?.set(row.project_id, row.labels_rev);
      }
    }, () => {
      for (const [id, meta] of memSyncMeta) {
        versions.set(id, meta.stateRev);
        records?.set(id, meta.recordsVer);
        labels?.set(id, memLabelRevs.get(id) || 0);
      }
    });
    return versions;
  }

  function syncProject({ projectId, stateRev = "", recordsVer = "", findingsRows = [], modelRunRows = [] } = {}) {
    const pid = String(projectId || "").trim();
    if (!pid) return false;
    const sr = String(stateRev ?? "");
    const rv = String(recordsVer ?? "");
    const normalizedFindings = Array.isArray(findingsRows) ? findingsRows.map(r => normalizeFindingInput(pid, r)) : [];
    const normalizedRuns = Array.isArray(modelRunRows) ? modelRunRows.map(r => normalizeModelRunInput(pid, r)) : [];

    return runWithRecovery(
      (conn, s) => {
        if (sr || rv) {
          const existing = s.getSyncMeta.get(pid);
          if (existing && existing.state_rev === sr && existing.records_ver === rv) return false;
        }
        conn.exec("BEGIN IMMEDIATE");
        try {
          const version = s.version.get().data_version;
          const cached = snapshots.get(pid);
          const prev = cached?.version === version ? cached : {
            findings:byKey(s.allFindings.all(pid).map(findingFromDbRow), findingKey),
            runs:byKey(s.projectRuns.all(pid).map(modelRunFromDbRow), runKey),
          };
          const findings = byKey(normalizedFindings, findingKey), runs = byKey(normalizedRuns, runKey);
          let changed = findings.size !== prev.findings.size || runs.size !== prev.runs.size;
          for (const [key, f] of prev.findings) if (!findings.has(key)) s.deleteFinding.run(pid, f.slug, f.workId);
          for (const [key, r] of prev.runs) if (!runs.has(key)) s.deleteRun.run(pid, r.slug, r.workId, r.role);
          for (const [key, f] of findings) {
            const json = JSON.stringify(f);
            // Findings may contain mutable input objects. Cache a detached copy.
            findings.set(key, JSON.parse(json));
            if (JSON.stringify(prev.findings.get(key)) === json) continue;
            changed = true;
            s.insertFinding.run(
              pid, f.slug, f.workId, f.title, f.workflowId, f.workflowName, f.stepId,
              JSON.stringify(f.challengerIds), f.challengerName, f.categoryId, f.categoryName, f.reviewerModel,
              f.p0, f.p1, f.p2, f.p3, f.serious ? 1 : 0, f.status, f.fixed ? 1 : 0, f.open ? 1 : 0,
              JSON.stringify(f.findings), f.checkedAt
            );
          }
          for (const [key, r] of runs) {
            const old = prev.runs.get(key);
            if (old && Object.keys(r).every(k => old[k] === r[k])) continue;
            changed = true;
            s.insertRun.run(
              pid, r.slug, r.workId, r.runner, r.model, r.effort, r.role, r.scope, r.state,
              r.score, r.verdict, r.durationMs, r.isReview ? 1 : 0, r.p0, r.p1, r.fixed ? 1 : 0,
              r.routeSource, r.createdAt,
              r.expY, r.expStratum, r.expV, r.expK, r.expMark ? 1 : 0
            );
          }
          s.upsertSyncMeta.run(pid, sr, rv, Date.now());
          conn.exec("COMMIT");
          if (changed) metricsVersion++;
          snapshots.set(pid, { version, findings, runs });
          return true;
        } catch (err) {
          try { conn.exec("ROLLBACK"); } catch {}
          throw err;
        }
      },
      () => {
        if (sr || rv) {
          const existing = memSyncMeta.get(pid);
          if (existing && existing.stateRev === sr && existing.recordsVer === rv) return false;
        }
        if (JSON.stringify(memFindings.get(pid) || []) !== JSON.stringify(normalizedFindings)
          || JSON.stringify(memRuns.get(pid) || []) !== JSON.stringify(normalizedRuns)) metricsVersion++;
        memFindings.set(pid, normalizedFindings);
        memRuns.set(pid, normalizedRuns);
        memSyncMeta.set(pid, { stateRev:sr, recordsVer:rv, syncedAt:Date.now() });
        return true;
      }
    );
  }

  function queryWorkflowFindings(projectId, sinceMs = 0) {
    const pid = String(projectId || "").trim();
    if (!pid) return [];
    const since = Math.trunc(Number(sinceMs) || 0);
    return runWithRecovery(
      (_conn, s) => s.queryFindings.all(pid, since).map(findingFromDbRow),
      () => (memFindings.get(pid) || [])
        .filter(f => f.checkedAt >= since)
        .sort((a, b) => b.checkedAt - a.checkedAt || a.slug.localeCompare(b.slug) || a.workId.localeCompare(b.workId))
        .map(f => ({ ...f, challengerIds:[...f.challengerIds], findings:f.findings.map(x => ({ ...x })) }))
    );
  }

  function queryModelRoleRuns(projectIds, sinceMs = 0) {
    const since = Math.trunc(Number(sinceMs) || 0);
    const hasFilter = Array.isArray(projectIds);
    const ids = hasFilter ? [...new Set(projectIds.map(x => String(x || "").trim()).filter(Boolean))] : null;
    if (hasFilter && !ids.length) return [];

    return runWithRecovery(
      (conn, s) => {
        if (!hasFilter) return s.queryAllRuns.all(since).map(modelRunFromDbRow);
        // The commit path already owns normalized copies. Avoid decoding
        // thousands of identical rows again in the same event-loop turn.
        const version = s.version.get().data_version;
        const missing = [], rows = [];
        for (const id of ids) {
          const cached = snapshots.get(id);
          if (cached?.version !== version) { missing.push(id); continue; }
          for (const row of cached.runs.values()) {
            if (row.createdAt >= since) rows.push({ ...row, projectId:id });
          }
        }
        if (!missing.length) return rows.sort((a,b) => b.createdAt - a.createdAt);
        const placeholders = missing.map(() => "?").join(", ");
        const stmt = conn.prepare(`
          SELECT * FROM model_role_runs
          WHERE project_id IN (${placeholders}) AND created_at >= ?
          ORDER BY created_at DESC
        `);
        for (const row of stmt.all(...missing, since)) rows.push(modelRunFromDbRow(row));
        return rows.sort((a,b) => b.createdAt - a.createdAt);
      },
      () => {
        const out = [];
        const targets = hasFilter ? ids : [...memRuns.keys()];
        for (const pid of targets) {
          for (const r of memRuns.get(pid) || []) {
            if (r.createdAt >= since) out.push({ ...r });
          }
        }
        out.sort((a, b) => b.createdAt - a.createdAt);
        return out;
      }
    );
  }

  // A reader model's label of the Ask that followed a Work (autopilot.js). It holds only for that exact Ask text (askHash):
  // an edited or different next Ask falls back to the deterministic rule. Kept outside project folders and git.
  function getWorkFeedbackLabel(projectId, slug, workId, askHash) {
    const pid = String(projectId || "").trim(), sl = String(slug || ""), wid = String(workId || ""), hash = String(askHash || "");
    if (!pid || !validSlug(sl) || !wid || !hash) return null;
    const shape = row => row && row.ask_hash === hash
      ? { label:row.label, source:row.source, model:row.model || "", hash:row.ask_hash, labeledAt:Number(row.labeled_at) || 0 }
      : null;
    return runWithRecovery(
      (_conn, s) => shape(s.getLabel.get(pid, sl, wid)),
      () => shape(memLabels.get(`${pid}\0${sl}\0${wid}`))
    );
  }

  function setWorkFeedbackLabel({ projectId, slug, workId, askHash, label, source = "model", model = "", labeledAt = Date.now() } = {}) {
    const pid = String(projectId || "").trim(), sl = String(slug || ""), wid = String(workId || ""), hash = String(askHash || "");
    if (!pid || !validSlug(sl) || !wid || !/^[0-9a-f]{16}$/.test(hash) || !FEEDBACK_LABELS.has(label) || !FEEDBACK_SOURCES.has(source)) return false;
    const at = Math.max(0, Math.trunc(Number(labeledAt) || 0)), name = String(model || "").slice(0, 200);
    return runWithRecovery(
      (conn, s) => {
        conn.exec("BEGIN IMMEDIATE");
        try {
          s.upsertLabel.run(pid, sl, wid, hash, label, source, name, at);
          s.bumpLabelRev.run(pid);
          conn.exec("COMMIT");
          return true;
        } catch (err) {
          try { conn.exec("ROLLBACK"); } catch {}
          throw err;
        }
      },
      () => {
        memLabels.set(`${pid}\0${sl}\0${wid}`, { ask_hash:hash, label, source, model:name, labeled_at:at });
        memLabelRevs.set(pid, (memLabelRevs.get(pid) || 0) + 1);
        memLabelTotalRev++;
        return true;
      }
    );
  }

  function getProjectFeedbackLabels(projectId) {
    const pid = String(projectId || "").trim();
    const rev = feedbackLabelsVersion(pid);
    const cached = labelMaps.get(pid);
    if (cached?.rev === rev) return cached.labels;
    const labels = new Map();
    const add = (key, row) => labels.set(key, { label:row.label, hash:row.ask_hash, updatedAt:Number(row.labeled_at) || 0 });
    runWithRecovery((_conn, s) => {
      for (const row of s.projectLabels.all(pid)) add(row.slug + "\0" + row.work_id, row);
    }, () => {
      const prefix = pid + "\0";
      for (const [key, row] of memLabels) if (key.startsWith(prefix)) add(key.slice(prefix.length), row);
    });
    labelMaps.set(pid, { rev, labels });
    return labels;
  }

  function makeBatchLabelLookup(projectId) {
    const labels = getProjectFeedbackLabels(projectId);
    return (slug, workId, hash) => {
      const row = labels.get(slug + "\0" + workId);
      return row && row.hash === hash ? row : null;
    };
  }

  function clearWorkFeedbackLabel(projectId, slug, workId) {
    if (typeof projectId === "object" && projectId) ({ projectId, slug, workId } = projectId);
    const pid = String(projectId || "").trim();
    if (!pid || !validSlug(slug) || !workId) return false;
    return runWithRecovery((conn, s) => {
      conn.exec("BEGIN IMMEDIATE");
      try {
        const changed = !!s.deleteLabel.run(pid, slug, workId).changes;
        if (changed) s.bumpLabelRev.run(pid);
        conn.exec("COMMIT");
        return changed;
      } catch (err) {
        try { conn.exec("ROLLBACK"); } catch {}
        throw err;
      }
    }, () => {
      if (!memLabels.delete(pid + "\0" + slug + "\0" + workId)) return false;
      memLabelRevs.set(pid, (memLabelRevs.get(pid) || 0) + 1);
      memLabelTotalRev++;
      return true;
    });
  }

  function feedbackLabelsVersion(projectId = "") {
    const pid = String(projectId || "").trim();
    return runWithRecovery(
      (_conn, s) => {
        const row = pid ? s.getProjectLabelRev.get(pid) : s.getTotalLabelRev.get();
        return Number(row?.rev) || 0;
      },
      () => (pid ? (memLabelRevs.get(pid) || 0) : memLabelTotalRev)
    );
  }

  function close() {
    closed = true;
    closeHandle();
  }

  return {
    recordVisits,
    getVisits,
    homeRefresh,
    renameVisit,
    getSyncMeta,
    syncProject,
    queryWorkflowFindings,
    queryModelRoleRuns,
    version:() => metricsVersion,
    getProjectSyncVersions,
    getProjectFeedbackLabels,
    makeBatchLabelLookup,
    clearWorkFeedbackLabel,
    getWorkFeedbackLabel,
    setWorkFeedbackLabel,
    feedbackLabelsVersion,
    close,
  };
}

module.exports = { createHomeMetricsDb, isCorruptError, SCHEMA_VERSION };
