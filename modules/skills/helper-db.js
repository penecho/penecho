"use strict";
// Unified local SQLite helper database & hybrid ranker (helpers.sqlite).
// Indexes built-in + custom Skills/Challengers (FTS5 + CJK bigrams + trigram + optional 256-dim INT8 vectors),
// curated 8-language playbook exemplars, and per-project/global helper feedback counters.
// JSON files (skills.json, challengers.json, playbooks.json) remain the source of truth.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { loadSqlite } = require("../../packages/platform/sqlite.js");
const T = require("../../packages/language/helper-text.js");
const L = require("../../packages/language/helper-lexicon.js");

const SCHEMA_VERSION = 1;
const COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

// Bare prose-ambiguous phrases on distinct-design require a UI cue/context so prose asks ("给这篇文章去 AI 味") do not match.
const PROSE_AMBIGUOUS_UI_PHRASES = new Set(["去ai味", "去 ai 味", "去除ai味", "unslop", "反平均"]);
const EXTRA_UI_CONTEXT_CUES = [
  "landing", "website", "web site", "homepage", "home page", "frontend", "front-end",
  "mockup", "wireframe", "prototype", "webapp", "web app", "navbar", "hero",
  "网页", "网站", "首页", "主页", "落地页", "前端", "原型", "仪表盘", "仪表板", "控制台", "看板",
  "ページ", "サイト", "ウェブ", "デザイン",
  "페이지", "웹", "디자인",
  "pagina", "sitio web", "maqueta", "prototipo",
  "page web", "maquette", "prototype",
  "webseite", "seite", "startseite", "oberflache", "prototyp",
];
// Curated aliases that intentionally begin with a negation cue ("no ai slop", "avoid generic ai look", "不要ai味界面", "eviter ...").
const SELF_NEGATING_ALIAS_RE = /^(?:no |avoid |sin |sans |ohne |eviter |不要|不用|别)/;

function hasUiContextForDistinctDesign(q, activeKind, allowedKinds) {
  if (String(q?.make?.kind || "").toLowerCase() === "ui") return true;
  if (activeKind === "design" || Boolean(allowedKinds && allowedKinds.has("design"))) return true;
  const hay = q?.folded || q?.positiveFolded || "";
  if (!hay) return false;
  return T.hasAnyCue(hay, L.PLAYBOOK_SIGNAL_CUES.ui) || T.hasAnyCue(hay, EXTRA_UI_CONTEXT_CUES);
}

// Map canonical job-kind or legacy kind to helper `kinds` buckets (`code`, `design`, `slides`, `research`, `data`, `docs`, `learn`, `any`).
const KIND_TO_HELPER_BUCKET = {
  build:"code",
  code:"code",
  fix:"code",
  check:"code",
  design:"design",
  slides:"slides",
  research:"research",
  data:"data",
  write:"docs",
  docs:"docs",
  doc:"docs",
  learn:"learn",
  learning:"learn",
  plan:"any",
  chat:"any",
  any:"any",
};

function clamp01(n) {
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

function toHelperBucket(kind) {
  const k = String(kind || "").trim().toLowerCase();
  return KIND_TO_HELPER_BUCKET[k] || "any";
}

function quantizeUnitFloat32ToInt8(vec) {
  if (!vec || !vec.length) return { blob:null, scale:0 };
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  if (!norm || !Number.isFinite(norm)) return { blob:null, scale:0 };
  const blob = Buffer.allocUnsafe(vec.length);
  for (let i = 0; i < vec.length; i++) {
    const q = Math.round((vec[i] / norm) * 127);
    blob.writeInt8(q > 127 ? 127 : q < -127 ? -127 : q, i);
  }
  return { blob, scale:1 / 127 };
}

function cosineInt8(queryFloat32, blobBuffer, scale) {
  if (!queryFloat32 || !blobBuffer || !scale) return 0;
  const len = Math.min(queryFloat32.length, blobBuffer.length);
  let dot = 0;
  for (let i = 0; i < len; i++) dot += queryFloat32[i] * blobBuffer.readInt8(i);
  const sim = dot * scale;
  return sim > 1 ? 1 : sim < -1 ? -1 : sim;
}

function isCorruptError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  const code = String(err?.errcode || err?.code || "").toLowerCase();
  return /corrupt|malformed|not a database|disk i\/o|sqlite_corrupt|sqlite_notadb|sqlite_ioerr/.test(msg)
    || /corrupt|notadb/.test(code);
}

// Build a safe FTS5 OR expression from tokens/bigrams (sanitizing punctuation & FTS keywords).
function buildFtsOrQuery(terms, maxTerms = 24) {
  const out = [];
  const seen = new Set();
  for (const raw of terms) {
    const clean = String(raw || "").replace(/["'`*^(){}\[\]:;\\|<>!?~@#$%&+=,/.-]+/g, " ").trim();
    if (!clean) continue;
    for (const part of clean.split(/\s+/)) {
      if (!part) continue;
      if (!T.isCjk(part) && part.length < 2) continue;
      if (/^(?:and|or|not|near)$/i.test(part)) continue;
      const key = part.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(`"${part.replace(/"/g, "")}"`);
      if (out.length >= maxTerms) break;
    }
    if (out.length >= maxTerms) break;
  }
  return out.join(" OR ");
}

// Build a safe FTS5 trigram query from 3-char slices of Latin words >= 5 chars.
function buildTrigramQuery(tokens, maxGrams = 24) {
  const grams = [];
  const seen = new Set();
  for (const tok of tokens) {
    const clean = String(tok || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    if (clean.length < 5) continue;
    for (let i = 0; i <= clean.length - 3; i++) {
      const g = clean.slice(i, i + 3);
      if (seen.has(g)) continue;
      seen.add(g);
      grams.push(`"${g}"`);
      if (grams.length >= maxGrams) break;
    }
    if (grams.length >= maxGrams) break;
  }
  return grams.join(" OR ");
}

function fileContextBoost(helperId, type, q) {
  const id = String(helperId || "").toLowerCase();
  if (!id) return { boost:0, why:"" };
  const files = q.fileNames || [];
  let hasPdf = false, hasSheet = false, hasSlides = false, hasPaperFile = false;
  for (const f of files) {
    if (/\.pdf$/.test(f)) hasPdf = true;
    else if (/\.(xlsx|xls|csv)$/.test(f)) hasSheet = true;
    else if (/\.(pptx|ppt|key)$/.test(f)) hasSlides = true;
    else if (/\.(bib|ris|enw|tex)$/.test(f)) hasPaperFile = true;
  }
  const makeKind = String(q.make?.kind || "").toLowerCase();
  const hasCanvas = Boolean(makeKind === "canvas" || q.make?.canvas);

  if (hasPdf && type === "skill" && id === "work-with-pdfs") return { boost:0.88, why:"pdf file" };
  if (hasSheet) {
    if (type === "skill" && id === "build-a-spreadsheet") return { boost:0.86, why:"spreadsheet file" };
    if (type === "skill" && id === "analyse-data") return { boost:0.74, why:"spreadsheet file" };
    if (type === "challenger" && id === "spreadsheet-audit") return { boost:0.86, why:"spreadsheet file" };
  }
  if (hasSlides || makeKind === "slides") {
    if (type === "skill" && id === "make-a-presentation") return { boost:0.88, why:hasSlides ? "slides file" : "make slides" };
    if (type === "challenger" && id === "slides-design") return { boost:0.84, why:hasSlides ? "slides file" : "make slides" };
  }
  if (hasPaperFile) {
    if (type === "skill" && id === "cite-papers") return { boost:0.86, why:"paper bibliography file" };
    if (type === "challenger" && id === "citation-check") return { boost:0.86, why:"paper bibliography file" };
  }
  if (makeKind === "ui") {
    if (type === "skill" && id === "design-a-web-page") return { boost:0.86, why:"make ui" };
    if (type === "challenger" && id === "screen-walkthrough") return { boost:0.84, why:"make ui" };
  }
  if (makeKind === "doc") {
    if (type === "skill" && id === "draft-a-document") return { boost:0.84, why:"make doc" };
    if (type === "challenger" && id === "document-proofread") return { boost:0.84, why:"make doc" };
  }
  if (hasCanvas && type === "challenger" && id === "matches-drawing") {
    return { boost:0.88, why:"canvas drawing" };
  }
  return { boost:0, why:"" };
}

function createHelperDb({
  directory = "",
  skills = null,
  challengers = null,
  playbooks = null,
  semanticEncoder = null,
  cloudOnly = false,
  builtInSkills = null,
  builtInChallengers = null,
} = {}) {
  const enabled = Boolean(directory) && !cloudOnly;
  const dbPath = enabled ? path.join(directory, "helpers.sqlite") : "";
  let db = null;
  let stmts = null;
  let sqliteAvailable = false;
  let dirty = true;
  let lastSourceHash = "";
  let lastVersions = "";
  let lastMtimes = "";
  let lastMtimeCheckAt = 0;
  let lastModelId = "";
  let closed = false;

  // Built-in default keyword lookup so we know which keywords on a built-in helper are user-added (`own: true`).
  const defaultKwByKey = new Map();
  if (Array.isArray(builtInSkills)) {
    for (const s of builtInSkills) defaultKwByKey.set(`skill:${s.id}`, new Set((s.keywords || []).map(k => T.normalizeForMatch(k))));
  }
  if (Array.isArray(builtInChallengers)) {
    for (const c of builtInChallengers) defaultKwByKey.set(`challenger:${c.id}`, new Set((c.keywords || []).map(k => T.normalizeForMatch(k))));
  }

  // In-memory index mirror (kept in sync with SQLite; also powers graceful fallback if SQLite is unavailable).
  let memHelpers = [];
  let memHelpersByRowid = new Map();
  let memPlaybooks = new Map();
  let memExemplars = [];
  let memExemplarsByRowid = new Map();
  let cachedSkillViews = [];
  let cachedChallengerViews = [];
  let memFeedback = new Map(); // fallback feedback store when SQLite is unavailable
  let feedbackRowsCache = null; // cached SQLite helper_feedback rows (invalidated on writes/reset/close)
  let globalKnownVocab = new Set(); // exact Latin tokens across all helpers (so valid domain words aren't misread as typos of other helpers)

  const EXEMPLAR_GENERIC_TERMS = L.EXEMPLAR_GENERIC_TERMS;

  const jsonFiles = enabled
    ? [path.join(directory, "skills.json"), path.join(directory, "challengers.json"), path.join(directory, "playbooks.json")]
    : [];

  function readMtimesKey() {
    if (!jsonFiles.length) return "";
    return jsonFiles.map(f => {
      try { return String(Math.trunc(fs.statSync(f).mtimeMs)); } catch { return "0"; }
    }).join("|");
  }

  function readVersionsKey() {
    const sv = typeof skills?.version === "function" ? skills.version() : 0;
    const cv = typeof challengers?.version === "function" ? challengers.version() : 0;
    const pv = typeof playbooks?.version === "function" ? playbooks.version() : 0;
    return `${sv}:${cv}:${pv}`;
  }

  function currentSemanticModelId() {
    if (!semanticEncoder) return "";
    const rules = playbooks?.getRules?.() || {};
    if (rules.semanticMatch === false) return "";
    try {
      return semanticEncoder.isReady?.() ? (semanticEncoder.getModelId?.() || "static-similarity-mrl-multilingual-v1") : "";
    } catch {
      return "";
    }
  }

  function initSchema(conn) {
    conn.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=2000;
      PRAGMA user_version=${SCHEMA_VERSION};

      CREATE TABLE IF NOT EXISTS meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS helpers (
        rowid     INTEGER PRIMARY KEY,
        type      TEXT NOT NULL CHECK(type IN ('skill', 'challenger')),
        id        TEXT NOT NULL,
        built_in  TEXT NOT NULL DEFAULT '',
        custom    INTEGER NOT NULL DEFAULT 0,
        name      TEXT NOT NULL,
        stage     TEXT NOT NULL DEFAULT '',
        kinds     TEXT NOT NULL,
        auto      INTEGER NOT NULL DEFAULT 1,
        always_on INTEGER NOT NULL DEFAULT 0,
        na_streak INTEGER NOT NULL DEFAULT 0,
        helped    INTEGER NOT NULL DEFAULT 0,
        false_alarms INTEGER NOT NULL DEFAULT 0,
        keywords  TEXT NOT NULL,
        aliases   TEXT NOT NULL,
        vec       BLOB,
        vec_scale REAL DEFAULT 0,
        UNIQUE(type, id)
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS helpers_fts USING fts5(
        name,
        keywords,
        aliases,
        applies,
        body,
        cjk,
        tokenize='porter unicode61 remove_diacritics 2'
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS helpers_trigram USING fts5(
        text,
        tokenize='trigram',
        detail=none
      );

      CREATE TABLE IF NOT EXISTS playbooks (
        id      TEXT PRIMARY KEY,
        name    TEXT NOT NULL,
        kind    TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS playbook_exemplars (
        rowid       INTEGER PRIMARY KEY,
        playbook_id TEXT NOT NULL,
        lang        TEXT NOT NULL,
        text        TEXT NOT NULL,
        vec         BLOB,
        vec_scale   REAL DEFAULT 0
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS exemplars_fts USING fts5(
        text,
        cjk,
        tokenize='porter unicode61 remove_diacritics 2'
      );

      CREATE TABLE IF NOT EXISTS helper_feedback (
        project_id TEXT NOT NULL,
        type       TEXT NOT NULL CHECK(type IN ('skill', 'challenger')),
        helper_id  TEXT NOT NULL,
        surface    TEXT NOT NULL CHECK(surface IN ('new', 'line')),
        shown      INTEGER NOT NULL DEFAULT 0,
        accepted   INTEGER NOT NULL DEFAULT 0,
        dismissed  INTEGER NOT NULL DEFAULT 0,
        removed    INTEGER NOT NULL DEFAULT 0,
        last_at    INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (project_id, type, helper_id, surface)
      );
    `);
  }

  function prepareHotStatements(conn) {
    return {
      ftsHelpers:conn.prepare(`
        SELECT rowid, bm25(helpers_fts, 8.0, 6.0, 5.0, 2.0, 1.0, 5.0) AS rank
        FROM helpers_fts
        WHERE helpers_fts MATCH ?
        ORDER BY rank
        LIMIT 40
      `),
      triHelpers:conn.prepare("SELECT rowid FROM helpers_trigram WHERE helpers_trigram MATCH ? LIMIT 45"),
      ftsExemplars:conn.prepare(`
        SELECT e.rowid, e.playbook_id, bm25(exemplars_fts, 1.0, 1.2) AS rank
        FROM exemplars_fts
        JOIN playbook_exemplars e ON e.rowid = exemplars_fts.rowid
        WHERE exemplars_fts MATCH ?
        ORDER BY rank
        LIMIT 16
      `),
      allFeedback:conn.prepare("SELECT project_id, type, helper_id, accepted, dismissed, removed, last_at FROM helper_feedback"),
    };
  }

  function closeHandle() {
    stmts = null;
    feedbackRowsCache = null;
    if (db) {
      try { db.close(); } catch {}
      db = null;
    }
    sqliteAvailable = false;
  }

  function recoverCorruptDb() {
    closeHandle();
    if (!dbPath) return;
    const ts = Date.now();
    for (const suffix of ["", "-wal", "-shm"]) {
      const src = dbPath + suffix;
      if (fs.existsSync(src)) {
        try { fs.renameSync(src, `${dbPath}.corrupt.${ts}${suffix}`); } catch {
          try { fs.unlinkSync(src); } catch {}
        }
      }
    }
    lastSourceHash = "";
    dirty = true;
  }

  function openDb() {
    if (!enabled || closed) return null;
    if (db) return db;
    const sqlite = loadSqlite();
    if (!sqlite?.DatabaseSync) {
      sqliteAvailable = false;
      return null;
    }
    try {
      fs.mkdirSync(directory, { recursive:true });
      const conn = new sqlite.DatabaseSync(dbPath);
      initSchema(conn);
      // Integrity quick check on open to immediately detect corrupt files (e.g. non-SQLite garbage).
      conn.prepare("SELECT value FROM meta WHERE key = ?").get("source_hash");
      db = conn;
      stmts = prepareHotStatements(conn);
      sqliteAvailable = true;
      return db;
    } catch (err) {
      if (isCorruptError(err)) {
        recoverCorruptDb();
        try {
          fs.mkdirSync(directory, { recursive:true });
          const conn = new sqlite.DatabaseSync(dbPath);
          initSchema(conn);
          db = conn;
          stmts = prepareHotStatements(conn);
          sqliteAvailable = true;
          return db;
        } catch {
          sqliteAvailable = false;
          return null;
        }
      }
      sqliteAvailable = false;
      return null;
    }
  }

  function runWithRecovery(fn) {
    const conn = openDb();
    if (!conn) return null;
    try {
      return fn(conn);
    } catch (err) {
      if (isCorruptError(err)) {
        recoverCorruptDb();
        const fresh = openDb();
        if (!fresh) return null;
        dirty = true;
        ensureSynced();
        return fn(fresh);
      }
      throw err;
    }
  }

  function collectSources() {
    const skillViews = (skills?.views?.() || []).filter(s => s && s.id && !s.virtual);
    const challengerViews = (challengers?.views?.() || []).filter(c => c && c.id && !c.virtual);
    const pbViews = playbooks?.views?.() || [];
    return { skillViews, challengerViews, pbViews };
  }

  function computeSourceHash(skillViews, challengerViews, pbViews, modelId) {
    const payload = {
      v:SCHEMA_VERSION,
      lex:L.LEXICON_VERSION,
      model:modelId || "",
      skills:skillViews.map(s => [s.id, s.name, s.builtIn ? 1 : 0, s.stage, s.kinds, s.auto, s.always, s.autopilotAlways, s.applies, s.keywords, s.helped, s.text?.slice(0, 260)]),
      challengers:challengerViews.map(c => [c.id, c.name, c.builtIn ? 1 : 0, c.stage, c.kinds, c.auto, c.applies, c.keywords, c.helped, c.falseAlarms, c.naStreak, c.brief?.slice(0, 260)]),
      playbooks:pbViews.map(p => [p.id, p.name, p.kind, p.enabled, p.defaultSkills, p.defaultChallengers]),
    };
    return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  }

  function buildHelperRecords(skillViews, challengerViews, modelId) {
    const rawItems = [];
    for (const s of skillViews) {
      const isBuiltIn = Boolean(s.builtIn);
      const biId = typeof s.builtIn === "string" ? s.builtIn : (isBuiltIn ? s.id : "");
      rawItems.push({
        type:"skill",
        id:s.id,
        builtIn:biId,
        custom:isBuiltIn ? 0 : 1,
        name:String(s.name || ""),
        stage:String(s.stage || "make"),
        kinds:Array.isArray(s.kinds) && s.kinds.length ? s.kinds.map(toHelperBucket) : ["any"],
        auto:s.auto !== false ? 1 : 0,
        alwaysOn:(s.always || s.autopilotAlways) ? 1 : 0,
        naStreak:0,
        helped:Number(s.helped) || 0,
        falseAlarms:0,
        applies:String(s.applies || ""),
        body:String(s.text || "").slice(0, 800),
        rawKeywords:Array.isArray(s.keywords) ? s.keywords : [],
      });
    }
    for (const c of challengerViews) {
      const isBuiltIn = Boolean(c.builtIn);
      const biId = typeof c.builtIn === "string" ? c.builtIn : (isBuiltIn ? c.id : "");
      rawItems.push({
        type:"challenger",
        id:c.id,
        builtIn:biId,
        custom:isBuiltIn ? 0 : 1,
        name:String(c.name || ""),
        stage:String(c.stage || "check"),
        kinds:Array.isArray(c.kinds) && c.kinds.length ? c.kinds.map(toHelperBucket) : ["any"],
        auto:c.auto !== false ? 1 : 0,
        alwaysOn:0,
        naStreak:Number(c.naStreak) || 0,
        helped:Number(c.helped) || 0,
        falseAlarms:Number(c.falseAlarms) || 0,
        applies:String(c.applies || ""),
        body:String(c.brief || "").slice(0, 800),
        rawKeywords:Array.isArray(c.keywords) ? c.keywords : [],
      });
    }

    // Automatic IDF document frequency across all indexed helpers.
    const dfMap = new Map();
    const itemNormKws = rawItems.map(item => {
      const seen = new Set();
      const kws = [];
      for (const kw of item.rawKeywords) {
        const norm = T.normalizeForMatch(kw);
        if (!norm || seen.has(norm)) continue;
        seen.add(norm);
        kws.push({ k:String(kw), norm });
        dfMap.set(norm, (dfMap.get(norm) || 0) + 1);
      }
      return kws;
    });

    const records = [];
    for (let i = 0; i < rawItems.length; i++) {
      const item = rawItems[i];
      const baseDefaults = item.builtIn ? defaultKwByKey.get(`${item.type}:${item.builtIn}`) : null;
      const keywords = itemNormKws[i].map(({ k, norm }) => {
        const df = dfMap.get(norm) || 1;
        const w = df >= 4 ? 0.4 : df === 3 ? 0.7 : df === 2 ? 0.9 : 1.0;
        const own = item.custom === 1 || Boolean(baseDefaults && !baseDefaults.has(norm));
        return { k, norm, w, own, df };
      });
      const curatedAliases = (item.builtIn && L.HELPER_ALIASES[item.builtIn]) || L.HELPER_ALIASES[item.id] || [];
      const aliasSet = new Set();
      const aliases = [];
      for (const a of curatedAliases) {
        const norm = T.normalizeForMatch(a);
        if (!norm || aliasSet.has(norm)) continue;
        aliasSet.add(norm);
        aliases.push(norm);
      }
      const nameFolded = T.normalizeForMatch(item.name);
      const kwText = keywords.map(k => k.norm).join(" ");
      const aliasText = aliases.join(" ");
      const appliesFolded = T.normalizeForMatch(item.applies);
      const bodyFolded = T.normalizeForMatch(item.body);
      const cjkText = T.cjkBigrams(`${nameFolded} ${kwText} ${aliasText} ${appliesFolded}`).join(" ");
      const trigramText = [...new Set([
        ...T.latinTokens(nameFolded, { minLen:4 }),
        ...T.latinTokens(kwText, { minLen:4 }),
        ...T.latinTokens(aliasText, { minLen:4 }),
      ])].join(" ");

      let vec = null;
      let vecScale = 0;
      if (modelId && semanticEncoder?.encode) {
        try {
          const embedText = `${item.name}. ${keywords.map(k => k.k).join(", ")}. ${aliases.slice(0, 12).join(", ")}. ${item.applies}`;
          const f32 = semanticEncoder.encode(embedText);
          if (f32) {
            const q = quantizeUnitFloat32ToInt8(f32);
            vec = q.blob;
            vecScale = q.scale;
          }
        } catch { /* Leave vector NULL on encoder error. */ }
      }

      // Distinctive target tokens for fuzzy typo checking (Latin words >= 5 chars)
      const fuzzyTargets = [];
      const fuzzySeen = new Set();
      const addFuzzy = (tok, df, fromName) => {
        if (tok.length < 5 || fuzzySeen.has(tok) || L.STOP_WORDS.has(tok)) return;
        fuzzySeen.add(tok);
        fuzzyTargets.push({ tok, df, fromName });
      };
      for (const tok of T.latinTokens(nameFolded, { minLen:5 })) addFuzzy(tok, 1, true);
      for (const kw of keywords) {
        for (const tok of T.latinTokens(kw.norm, { minLen:5 })) addFuzzy(tok, kw.df, false);
      }
      for (const al of aliases) {
        for (const tok of T.latinTokens(al, { minLen:5 })) addFuzzy(tok, 1, false);
      }

      records.push({
        rowid:i + 1,
        ...item,
        nameFolded,
        keywords,
        aliases,
        kwText,
        aliasText,
        appliesFolded,
        bodyFolded,
        hayFolded:`${nameFolded} ${kwText} ${aliasText} ${appliesFolded}`,
        cjkText,
        trigramText,
        fuzzyTargets,
        vec,
        vecScale,
      });
    }
    return records;
  }

  function buildExemplarRecords(modelId) {
    return L.PLAYBOOK_EXEMPLARS.map((ex, idx) => {
      const folded = T.normalizeForMatch(ex.text);
      const cjk = T.cjkBigrams(folded).join(" ");
      let vec = null, vecScale = 0;
      if (modelId && semanticEncoder?.encode) {
        try {
          const f32 = semanticEncoder.encode(ex.text);
          if (f32) {
            const q = quantizeUnitFloat32ToInt8(f32);
            vec = q.blob;
            vecScale = q.scale;
          }
        } catch {}
      }
      return { rowid:idx + 1, playbookId:ex.playbook, lang:ex.lang, text:ex.text, folded, cjk, vec, vecScale };
    });
  }

  function rebuildIndex(conn, hash, skillViews, challengerViews, pbViews, modelId) {
    const records = buildHelperRecords(skillViews, challengerViews, modelId);
    const exemplars = buildExemplarRecords(modelId);

    memHelpers = records;
    memHelpersByRowid = new Map(records.map(r => [r.rowid, r]));
    globalKnownVocab = new Set();
    for (const r of records) {
      for (const ft of r.fuzzyTargets) globalKnownVocab.add(ft.tok);
    }
    memPlaybooks = new Map(pbViews.map(p => [p.id, p]));
    memExemplars = exemplars;
    memExemplarsByRowid = new Map(exemplars.map(ex => [ex.rowid, ex]));
    lastSourceHash = hash;
    lastModelId = modelId;

    if (!conn) return;

    conn.exec("BEGIN IMMEDIATE");
    try {
      conn.exec(`
        DELETE FROM helpers;
        DELETE FROM helpers_fts;
        DELETE FROM helpers_trigram;
        DELETE FROM playbooks;
        DELETE FROM playbook_exemplars;
        DELETE FROM exemplars_fts;
      `);

      const insHelper = conn.prepare(`
        INSERT INTO helpers (
          rowid, type, id, built_in, custom, name, stage, kinds, auto, always_on,
          na_streak, helped, false_alarms, keywords, aliases, vec, vec_scale
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insFts = conn.prepare(`
        INSERT INTO helpers_fts (rowid, name, keywords, aliases, applies, body, cjk)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      const insTri = conn.prepare(`
        INSERT INTO helpers_trigram (rowid, text) VALUES (?, ?)
      `);

      for (const r of records) {
        insHelper.run(
          r.rowid, r.type, r.id, r.builtIn, r.custom, r.name, r.stage,
          JSON.stringify(r.kinds), r.auto, r.alwaysOn,
          r.naStreak, r.helped, r.falseAlarms,
          JSON.stringify(r.keywords.map(({ k, norm, w, own }) => ({ k, norm, w, own }))),
          JSON.stringify(r.aliases),
          r.vec, r.vecScale
        );
        insFts.run(r.rowid, r.nameFolded, r.kwText, r.aliasText, r.appliesFolded, r.bodyFolded, r.cjkText);
        if (r.trigramText) insTri.run(r.rowid, r.trigramText);
      }

      const insPb = conn.prepare("INSERT INTO playbooks (id, name, kind, enabled) VALUES (?, ?, ?, ?)");
      for (const p of pbViews) insPb.run(p.id, p.name, p.kind, p.enabled !== false ? 1 : 0);

      const insEx = conn.prepare("INSERT INTO playbook_exemplars (rowid, playbook_id, lang, text, vec, vec_scale) VALUES (?, ?, ?, ?, ?, ?)");
      const insExFts = conn.prepare("INSERT INTO exemplars_fts (rowid, text, cjk) VALUES (?, ?, ?)");
      for (const ex of exemplars) {
        insEx.run(ex.rowid, ex.playbookId, ex.lang, ex.text, ex.vec, ex.vecScale);
        insExFts.run(ex.rowid, ex.folded, ex.cjk);
      }

      const upsertMeta = conn.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
      upsertMeta.run("source_hash", hash);
      upsertMeta.run("vec_model", modelId || "");
      upsertMeta.run("lexicon_version", L.LEXICON_VERSION);
      upsertMeta.run("updated_at", String(Date.now()));

      conn.exec("COMMIT");
    } catch (err) {
      try { conn.exec("ROLLBACK"); } catch {}
      throw err;
    }
  }

  function hydrateMemoryFromDb(conn, hash, pbViews, modelId) {
    const rows = conn.prepare("SELECT * FROM helpers ORDER BY rowid").all();
    const records = rows.map(row => {
      const keywords = JSON.parse(row.keywords || "[]");
      const aliases = JSON.parse(row.aliases || "[]");
      const kinds = JSON.parse(row.kinds || '["any"]');
      const nameFolded = T.normalizeForMatch(row.name);
      const fuzzyTargets = [];
      const seen = new Set();
      const addF = (tok, df, fromName) => {
        if (tok.length < 5 || seen.has(tok) || L.STOP_WORDS.has(tok)) return;
        seen.add(tok);
        fuzzyTargets.push({ tok, df, fromName });
      };
      for (const tok of T.latinTokens(nameFolded, { minLen:5 })) addF(tok, 1, true);
      for (const kw of keywords) {
        const df = kw.w <= 0.4 ? 4 : kw.w <= 0.7 ? 3 : kw.w <= 0.9 ? 2 : 1;
        for (const tok of T.latinTokens(kw.norm, { minLen:5 })) addF(tok, df, false);
      }
      for (const al of aliases) {
        for (const tok of T.latinTokens(al, { minLen:5 })) addF(tok, 1, false);
      }
      const vec = row.vec ? Buffer.from(row.vec.buffer, row.vec.byteOffset, row.vec.byteLength) : null;
      return {
        rowid:row.rowid,
        type:row.type,
        id:row.id,
        builtIn:row.built_in || "",
        custom:row.custom ? 1 : 0,
        name:row.name,
        nameFolded,
        stage:row.stage || "",
        kinds,
        auto:row.auto ? 1 : 0,
        alwaysOn:row.always_on ? 1 : 0,
        naStreak:row.na_streak || 0,
        helped:row.helped || 0,
        falseAlarms:row.false_alarms || 0,
        keywords:keywords.map(kw => ({ ...kw, df:kw.w <= 0.4 ? 4 : kw.w <= 0.7 ? 3 : kw.w <= 0.9 ? 2 : 1 })),
        aliases,
        hayFolded:`${nameFolded} ${keywords.map(k => k.norm).join(" ")} ${aliases.join(" ")}`,
        fuzzyTargets,
        vec,
        vecScale:Number(row.vec_scale) || 0,
      };
    });
    const exRows = conn.prepare("SELECT * FROM playbook_exemplars ORDER BY rowid").all();
    memExemplars = exRows.map(r => ({
      rowid:r.rowid,
      playbookId:r.playbook_id,
      lang:r.lang,
      text:r.text,
      folded:T.normalizeForMatch(r.text),
      vec:r.vec ? Buffer.from(r.vec.buffer, r.vec.byteOffset, r.vec.byteLength) : null,
      vecScale:Number(r.vec_scale) || 0,
    }));
    memExemplarsByRowid = new Map(memExemplars.map(ex => [ex.rowid, ex]));
    memHelpers = records;
    memHelpersByRowid = new Map(records.map(r => [r.rowid, r]));
    globalKnownVocab = new Set();
    for (const r of records) {
      for (const ft of r.fuzzyTargets) globalKnownVocab.add(ft.tok);
    }
    memPlaybooks = new Map(pbViews.map(p => [p.id, p]));
    lastSourceHash = hash;
    lastModelId = modelId;
  }

  function ensureSynced({ force = false } = {}) {
    if (closed) return { sqlite:false, synced:false };
    const modelId = currentSemanticModelId();
    const verKey = readVersionsKey();
    const now = Date.now();

    if (!force && !dirty && memHelpers.length && verKey === lastVersions && modelId === lastModelId) {
      if (now - lastMtimeCheckAt < 500) {
        return { sqlite:sqliteAvailable, synced:false };
      }
      lastMtimeCheckAt = now;
      const mtimeKey = readMtimesKey();
      if (mtimeKey === lastMtimes) {
        return { sqlite:sqliteAvailable, synced:false };
      }
      lastMtimes = mtimeKey;
    }

    const mtimeKey = readMtimesKey();
    lastMtimeCheckAt = now;

    const { skillViews, challengerViews, pbViews } = collectSources();
    cachedSkillViews = skillViews;
    cachedChallengerViews = challengerViews;
    const hash = computeSourceHash(skillViews, challengerViews, pbViews, modelId);

    const conn = openDb();
    let rebuilt = false;
    if (conn) {
      try {
        const stored = conn.prepare("SELECT value FROM meta WHERE key = ?").get("source_hash")?.value || "";
        const count = conn.prepare("SELECT COUNT(*) AS n FROM helpers").get()?.n || 0;
        if (force || stored !== hash || (skillViews.length + challengerViews.length > 0 && count === 0)) {
          rebuildIndex(conn, hash, skillViews, challengerViews, pbViews, modelId);
          rebuilt = true;
        } else if (!memHelpers.length || lastSourceHash !== hash) {
          hydrateMemoryFromDb(conn, hash, pbViews, modelId);
        }
      } catch (err) {
        if (isCorruptError(err)) {
          recoverCorruptDb();
          const fresh = openDb();
          rebuildIndex(fresh, hash, skillViews, challengerViews, pbViews, modelId);
          rebuilt = true;
        } else {
          // Graceful fallback to in-memory index
          rebuildIndex(null, hash, skillViews, challengerViews, pbViews, modelId);
          rebuilt = true;
        }
      }
    } else {
      if (force || !memHelpers.length || lastSourceHash !== hash) {
        rebuildIndex(null, hash, skillViews, challengerViews, pbViews, modelId);
        rebuilt = true;
      }
    }

    dirty = false;
    lastVersions = verKey;
    lastMtimes = mtimeKey;
    return { sqlite:sqliteAvailable, synced:rebuilt };
  }

  function markDirty() {
    dirty = true;
  }

  // Record user feedback (accept / dismiss / remove / undo) in SQLite helper_feedback.
  function recordFeedback({ projectId = "global", type = "", id = "", action = "", surface = "line" } = {}) {
    if (closed) return { ok:false };
    const cleanType = type === "skill" || type === "challenger" ? type : "";
    const cleanId = String(id || "").trim();
    const cleanSurface = surface === "new" ? "new" : "line";
    const cleanProj = String(projectId || "global").trim() || "global";
    const cleanAction = String(action || "").trim().toLowerCase();
    if (!cleanType || !cleanId || !["accept", "dismiss", "remove", "undo", "shown"].includes(cleanAction)) {
      return { ok:false };
    }
    const now = Date.now();
    const deltas = {
      shown:cleanAction === "shown" ? 1 : 0,
      accepted:cleanAction === "accept" ? 1 : 0,
      dismissed:cleanAction === "dismiss" ? 1 : 0,
      removed:cleanAction === "remove" ? 1 : (cleanAction === "undo" ? -1 : 0),
    };

    const runDb = conn => {
      conn.prepare(`
        INSERT INTO helper_feedback (project_id, type, helper_id, surface, shown, accepted, dismissed, removed, last_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, MAX(0, ?), ?)
        ON CONFLICT(project_id, type, helper_id, surface) DO UPDATE SET
          shown = MAX(0, helper_feedback.shown + excluded.shown),
          accepted = MAX(0, helper_feedback.accepted + excluded.accepted),
          dismissed = MAX(0, helper_feedback.dismissed + excluded.dismissed),
          removed = MAX(0, helper_feedback.removed + ?),
          last_at = excluded.last_at
      `).run(
        cleanProj, cleanType, cleanId, cleanSurface,
        deltas.shown, deltas.accepted, deltas.dismissed, deltas.removed, now,
        deltas.removed
      );
    };

    if (enabled) {
      const done = runWithRecovery(conn => { runDb(conn); return true; });
      if (done) { feedbackRowsCache = null; return { ok:true }; }
    }

    // In-memory fallback
    const key = `${cleanProj}|${cleanType}|${cleanId}|${cleanSurface}`;
    const cur = memFeedback.get(key) || { project_id:cleanProj, type:cleanType, helper_id:cleanId, surface:cleanSurface, shown:0, accepted:0, dismissed:0, removed:0, last_at:0 };
    cur.shown = Math.max(0, cur.shown + deltas.shown);
    cur.accepted = Math.max(0, cur.accepted + deltas.accepted);
    cur.dismissed = Math.max(0, cur.dismissed + deltas.dismissed);
    cur.removed = Math.max(0, cur.removed + deltas.removed);
    cur.last_at = now;
    memFeedback.set(key, cur);
    return { ok:true };
  }

  function clearFeedback({ projectId = "" } = {}) {
    if (closed) return { ok:true, cleared:0 };
    const cleanProj = String(projectId || "").trim();
    if (enabled) {
      const res = runWithRecovery(conn => {
        if (cleanProj) {
          const info = conn.prepare("DELETE FROM helper_feedback WHERE project_id = ?").run(cleanProj);
          return Number(info?.changes) || 0;
        }
        const info = conn.prepare("DELETE FROM helper_feedback").run();
        return Number(info?.changes) || 0;
      });
      if (res !== null) { feedbackRowsCache = null; return { ok:true, cleared:res }; }
    }
    let cleared = 0;
    for (const [k, v] of [...memFeedback.entries()]) {
      if (!cleanProj || v.project_id === cleanProj) { memFeedback.delete(k); cleared++; }
    }
    return { ok:true, cleared };
  }

  function loadFeedbackMap(projectId) {
    const cleanProj = String(projectId || "global").trim() || "global";
    const byKey = new Map();
    const accumulate = row => {
      const key = `${row.type}:${row.helper_id}`;
      const cur = byKey.get(key) || {
        projAccepted:0, projDismissed:0, projRemoved:0, projLastAt:0,
        globalAccepted:0, globalDismissed:0, globalRemoved:0,
      };
      if (row.project_id === cleanProj) {
        cur.projAccepted += Number(row.accepted) || 0;
        cur.projDismissed += Number(row.dismissed) || 0;
        cur.projRemoved += Number(row.removed) || 0;
        cur.projLastAt = Math.max(cur.projLastAt, Number(row.last_at) || 0);
      } else {
        cur.globalAccepted += Number(row.accepted) || 0;
        cur.globalDismissed += Number(row.dismissed) || 0;
        cur.globalRemoved += Number(row.removed) || 0;
      }
      byKey.set(key, cur);
    };

    if (enabled && sqliteAvailable) {
      let rows = feedbackRowsCache;
      if (!rows) {
        rows = runWithRecovery(() => stmts.allFeedback.all());
        if (Array.isArray(rows)) feedbackRowsCache = rows;
      }
      if (Array.isArray(rows)) {
        for (const r of rows) accumulate(r);
        return byKey;
      }
    }
    for (const r of memFeedback.values()) accumulate(r);
    return byKey;
  }

  // Count non-overlapping substantive term hits between query terms and a playbook exemplar.
  // Prevents single generic tokens ("new", "教えて", "해줘") or overlapping bigrams of a 3-char verb from causing false promotions.
  function countExemplarSubstantiveHits(exFolded, q) {
    let hits = 0;
    for (const tok of q.tokens) {
      if (tok.length < 3 || EXEMPLAR_GENERIC_TERMS.has(tok)) continue;
      if (T.findPhrase(exFolded, tok) >= 0) hits++;
    }
    if (q.cjk.length) {
      const spans = [];
      for (const bi of q.cjk) {
        if (bi.length < 2 || EXEMPLAR_GENERIC_TERMS.has(bi)) continue;
        let idx = exFolded.indexOf(bi);
        while (idx >= 0) {
          const end = idx + bi.length;
          if (!spans.some(([s, e]) => idx < e && end > s)) {
            spans.push([idx, end]);
            hits++;
            break;
          }
          idx = exFolded.indexOf(bi, idx + 1);
        }
      }
    }
    return hits;
  }

  // Fallback multilingual playbook promotion via SQLite `exemplars_fts` + optional semantic vectors.
  function matchPlaybookExemplars(q, queryVec) {
    const scores = new Map(); // playbookId -> best score
    const lexScores = new Map();
    const terms = [...q.tokens, ...q.cjk].filter(t => !EXEMPLAR_GENERIC_TERMS.has(t));
    const ftsQuery = buildFtsOrQuery(terms, 24);

    if (ftsQuery && sqliteAvailable) {
      const rows = runWithRecovery(() => {
        try {
          return stmts.ftsExemplars.all(ftsQuery);
        } catch {
          return [];
        }
      }) || [];
      for (const row of rows) {
        const pbId = row.playbook_id;
        if (q.negatesCode && (pbId === "feature" || pbId === "fix")) continue;
        const ex = memExemplarsByRowid.get(row.rowid);
        if (!ex || countExemplarSubstantiveHits(ex.folded, q) < 2) continue;
        const pos = Math.max(0, -Number(row.rank || 0));
        const lexScore = 1 - Math.exp(-pos / 7.5);
        lexScores.set(pbId, Math.max(lexScores.get(pbId) || 0, lexScore));
        scores.set(pbId, Math.max(scores.get(pbId) || 0, lexScore));
      }
    } else if (terms.length) {
      // In-memory exemplar overlap fallback when SQLite is absent
      for (const ex of memExemplars) {
        if (q.negatesCode && (ex.playbookId === "feature" || ex.playbookId === "fix")) continue;
        const hits = countExemplarSubstantiveHits(ex.folded, q);
        if (hits >= 2) {
          const lexScore = 1 - Math.exp(-hits / 3.0);
          lexScores.set(ex.playbookId, Math.max(lexScores.get(ex.playbookId) || 0, lexScore));
          scores.set(ex.playbookId, Math.max(scores.get(ex.playbookId) || 0, lexScore));
        }
      }
    }

    if (queryVec && q.contentWordCount >= 3) {
      for (const ex of memExemplars) {
        if (!ex.vec || !ex.vecScale) continue;
        if (q.negatesCode && (ex.playbookId === "feature" || ex.playbookId === "fix")) continue;
        const cos = cosineInt8(queryVec, ex.vec, ex.vecScale);
        const sem = clamp01((cos - 0.34) / (0.68 - 0.34));
        if (sem > 0) {
          const cur = scores.get(ex.playbookId) || 0;
          if (cur > 0) {
            scores.set(ex.playbookId, Math.max(cur, 0.72 * cur + 0.28 * sem));
          } else if (sem >= 0.72) {
            scores.set(ex.playbookId, sem * 0.85);
          }
        }
      }
    }

    const ranked = [...scores.entries()]
      .filter(([pbId]) => {
        const pb = memPlaybooks.get(pbId);
        return !pb || pb.enabled !== false;
      })
      .sort((a, b) => b[1] - a[1]);

    if (!ranked.length) return null;
    const [topId, topScore] = ranked[0];
    const runnerScore = ranked[1]?.[1] || 0;
    if (topScore >= 0.48 && (topScore - runnerScore) >= 0.08) {
      return { id:topId, score:topScore, margin:topScore - runnerScore, semanticOnly:!lexScores.has(topId) };
    }
    return null;
  }

  // Check whether a helper is explicitly vetoed by code-change negation or a hard-vetoed negation span.
  const NORM_OPT = { normalized:true };
  function isHelperVetoed(h, q) {
    if (!h) return false;
    if (q.negatesCode && L.CODE_EDIT_HELPERS.has(h.builtIn || h.id)) return true;
    if (!q.negatedSpans.length) return false;
    const nameNeg = T.termInNegatedSpans(h.nameFolded, q.negatedSpans, NORM_OPT);
    if (nameNeg.negated && nameNeg.hardVeto) return true;
    for (const al of h.aliases) {
      if (al.length < 3 && !T.isCjk(al)) continue;
      const res = T.termInNegatedSpans(al, q.negatedSpans, NORM_OPT);
      if (res.negated && res.hardVeto) return true;
    }
    for (const kw of h.keywords) {
      if (kw.df > 2) continue;
      if (kw.norm.length < 4 && !T.isCjk(kw.norm)) continue;
      const res = T.termInNegatedSpans(kw.norm, q.negatedSpans, NORM_OPT);
      if (res.negated && res.hardVeto) return true;
    }
    return false;
  }

  function buildVetoedSet(q) {
    const vetoedIds = new Set();
    if (!q.negatesCode && !q.negatedSpans.length) return vetoedIds;
    for (const h of memHelpers) {
      if (isHelperVetoed(h, q)) vetoedIds.add(`${h.type}:${h.id}`);
    }
    return vetoedIds;
  }

  // Score all indexed helpers using the 5 normalized signals: D, L, T, V, P.
  function scoreHelpers(q, { activeKind = "any", allowedKinds = null, strictKind = false, projectId = "global", queryVec = null, learnEnabled = true, vetoedIds = null, now = Date.now() } = {}) {
    const semanticActive = Boolean(queryVec);
    const feedbackMap = learnEnabled ? loadFeedbackMap(projectId) : new Map();

    // Signal L: SQLite FTS5 BM25 on positive terms & CJK bigrams.
    const lexByRowid = new Map();
    const ftsQuery = buildFtsOrQuery([...q.tokens, ...q.cjk], 28);
    if (ftsQuery && sqliteAvailable) {
      const rows = runWithRecovery(() => {
        try {
          return stmts.ftsHelpers.all(ftsQuery);
        } catch {
          return [];
        }
      }) || [];
      for (const row of rows) {
        const pos = Math.max(0, -Number(row.rank || 0));
        lexByRowid.set(row.rowid, 1 - Math.exp(-pos / 11.0));
      }
    }

    // Signal T: SQLite Trigram candidate pre-filter only for unknown Latin tokens >= 5 chars (skip known vocab!).
    const unknownLongTokens = q.longLatinTokens.filter(t => !globalKnownVocab.has(t));
    const trigramCandidates = new Set();
    if (unknownLongTokens.length && sqliteAvailable) {
      const triQuery = buildTrigramQuery(unknownLongTokens, 24);
      if (triQuery) {
        const rows = runWithRecovery(() => {
          try {
            return stmts.triHelpers.all(triQuery);
          } catch {
            return [];
          }
        }) || [];
        for (const r of rows) trigramCandidates.add(r.rowid);
      }
    }

    const positiveTerms = [...new Set([...q.tokens, ...q.cjk])];
    const hasUiCtx = hasUiContextForDistinctDesign(q, activeKind, allowedKinds);
    let hasProseAmbiguousUiPhrase = false;
    if (!hasUiCtx) {
      for (const phrase of PROSE_AMBIGUOUS_UI_PHRASES) {
        if (T.findPhrase(q.folded, phrase) >= 0) { hasProseAmbiguousUiPhrase = true; break; }
      }
    }
    const results = [];

    for (const h of memHelpers) {
      // Check negations & vetoes first
      if (vetoedIds ? vetoedIds.has(`${h.type}:${h.id}`) : isHelperVetoed(h, q)) continue;
      const isDistinctDesign = h.type === "skill" && (h.builtIn === "distinct-design" || h.id === "distinct-design");

      // ---- Signal D (Deterministic) ----
      let D = 0;
      let hardEvidence = false;
      let exactNameHit = false;
      let why = "";
      const matchedExactTokens = new Set();

      // 1. Exact helper name match
      if (h.nameFolded.length >= 4 || (T.isCjk(h.nameFolded) && h.nameFolded.length >= 2)) {
        const idx = T.findPhrase(q.positiveFolded, h.nameFolded);
        if (idx >= 0) {
          D = Math.max(D, 0.92 * (idx < 240 ? 1 : 0.7));
          hardEvidence = true;
          exactNameHit = true;
          why = "exact helper name";
          for (const tok of T.latinTokens(h.nameFolded, { minLen:3 })) matchedExactTokens.add(tok);
        }
      }

      // 2. File extension / Make context signal
      const ctxBoost = fileContextBoost(h.builtIn || h.id, h.type, q);
      if (ctxBoost.boost > 0) {
        D = Math.max(D, ctxBoost.boost);
        hardEvidence = true;
        if (!why) why = ctxBoost.why;
      }

      // 3. Curated multilingual alias phrases
      let bestAliasScore = 0;
      for (const al of h.aliases) {
        if (isDistinctDesign && !hasUiCtx && PROSE_AMBIGUOUS_UI_PHRASES.has(al)) continue;
        let idx = T.findPhrase(q.positiveFolded, al);
        if (idx < 0 && SELF_NEGATING_ALIAS_RE.test(al)) {
          idx = T.findPhrase(q.folded, al);
        }
        if (idx < 0) continue;
        const posW = idx < 240 ? 1.0 : 0.55;
        const isMultiOrCjk = al.includes(" ") || T.isCjk(al) || al.length >= 7;
        const sc = (isMultiOrCjk ? 0.84 : 0.66) * posW;
        if (sc > bestAliasScore) {
          bestAliasScore = sc;
          if (isMultiOrCjk && posW >= 0.8) {
            hardEvidence = true;
            if (!why) why = `matched "${al}"`;
          }
        }
        for (const tok of T.latinTokens(al, { minLen:3 })) matchedExactTokens.add(tok);
      }
      D = Math.max(D, bestAliasScore);

      // 4. Weighted keywords (position × ownership × IDF rarity)
      let kwSum = 0;
      let ownHits = 0;
      let strongKwHits = 0;
      let bestKw = "";
      for (const kw of h.keywords) {
        if (isDistinctDesign && !hasUiCtx && PROSE_AMBIGUOUS_UI_PHRASES.has(kw.norm)) continue;
        const idx = T.findPhrase(q.positiveFolded, kw.norm);
        if (idx < 0) continue;
        const posW = idx < 240 ? 1.0 : 0.45;
        const ownW = kw.own ? 1.25 : 1.0;
        const base = (kw.norm.includes(" ") || T.isCjk(kw.norm) || kw.norm.length >= 6) ? 0.62 : 0.44;
        const contrib = base * posW * ownW * kw.w;
        kwSum += contrib;
        if (kw.own) ownHits++;
        if (kw.w >= 0.7 || kw.own) strongKwHits++;
        if (!bestKw) bestKw = kw.k;
        for (const tok of T.latinTokens(kw.norm, { minLen:3 })) matchedExactTokens.add(tok);
      }
      if (kwSum > 0) {
        const kwNorm = 1 - Math.exp(-kwSum / 0.82);
        // Combine additive bonus when alias + keywords reinforce each other
        D = clamp01(D > 0 ? Math.max(D, kwNorm) + Math.min(0.14, kwNorm * 0.2) : kwNorm);
        if (h.custom === 1 && ownHits >= 1 && (strongKwHits >= 1 || ownHits >= 2) && kwNorm >= 0.50) {
          hardEvidence = true;
          if (!why) why = `custom keyword "${bestKw}"`;
        } else if (strongKwHits >= 2 && kwNorm >= 0.72) {
          hardEvidence = true;
          if (!why) why = `keywords "${bestKw}"`;
        } else if (!why && bestKw) {
          why = `keyword "${bestKw}"`;
        }
      }

      // If distinct-design only saw a bare prose-ambiguous phrase without UI context, block FTS/fuzzy leakage too.
      if (isDistinctDesign && !hasUiCtx && hasProseAmbiguousUiPhrase && D === 0) continue;

      // ---- Signal L (SQLite FTS5 BM25) ----
      let Lsig = lexByRowid.get(h.rowid) || 0;
      // Count distinct positive terms hitting name/keywords/aliases/cjk/applies so single generic body terms cannot spoof L
      let distinctTerms = 0;
      if (Lsig > 0 || !sqliteAvailable) {
        const hay = h.hayFolded || `${h.nameFolded} ${h.keywords.map(k => k.norm).join(" ")} ${h.aliases.join(" ")} ${h.appliesFolded || ""}`;
        for (const t of positiveTerms) {
          if (T.isCjk(t) ? hay.includes(t) : (t.length >= 3 && hay.includes(t))) distinctTerms++;
        }
        if (!sqliteAvailable && distinctTerms > 0) {
          Lsig = 1 - Math.exp(-distinctTerms / 3.0);
        }
      }

      // ---- Signal T (Fuzzy Trigram + Damerau-Levenshtein for typos) ----
      let Tsig = 0;
      let typoWhy = "";
      if (unknownLongTokens.length && (trigramCandidates.has(h.rowid) || !sqliteAvailable)) {
        for (const tok of unknownLongTokens) {
          if (matchedExactTokens.has(tok)) continue;
          for (const target of h.fuzzyTargets) {
            if (target.tok === tok) continue;
            if (target.df >= 4 && !target.fromName) continue;
            const sim = T.fuzzyTokenSimilarity(tok, target.tok);
            if (sim >= 0.75 && sim > Tsig) {
              Tsig = sim;
              typoWhy = `similar to "${target.tok}"`;
            }
          }
        }
      }

      // ---- Signal V (Semantic Vector) ----
      let Vsig = 0;
      if (semanticActive && h.vec && h.vecScale) {
        const cos = cosineInt8(queryVec, h.vec, h.vecScale);
        Vsig = clamp01((cos - 0.32) / (0.68 - 0.32));
        if (Vsig >= 0.78 && !why) why = "multilingual semantic match";
      }

      // Skip zero-signal candidates fast
      if (D === 0 && Lsig === 0 && Tsig === 0 && Vsig === 0) continue;

      // ---- Signal P (Feedback Prior) & 30-day Cooldown ----
      const fb = feedbackMap.get(`${h.type}:${h.id}`);
      let P = 0;
      let cooledDown = false;
      if (learnEnabled) {
        if (fb) {
          const effAccepted = fb.projAccepted + 0.35 * fb.globalAccepted;
          const effNegative = (fb.projDismissed + fb.projRemoved) + 0.35 * (fb.globalDismissed + fb.globalRemoved);
          P += Math.min(0.05, effAccepted * 0.02);
          P -= Math.min(0.08, effNegative * 0.025);
          if ((fb.projDismissed + fb.projRemoved) >= 2 && fb.projAccepted === 0 && (now - fb.projLastAt) <= COOLDOWN_MS) {
            cooledDown = true;
          }
        }
        if (h.naStreak >= 3 || (h.falseAlarms > 0 && h.falseAlarms > h.helped)) {
          P -= 0.04;
        }
        P = Math.max(-0.08, Math.min(0.05, P));
      }

      // ---- Score Fusion & Work-Kind Compatibility ----
      let rawS = semanticActive
        ? clamp01(0.45 * D + 0.25 * Lsig + 0.10 * Tsig + 0.20 * Vsig)
        : clamp01(0.55 * D + 0.33 * Lsig + 0.12 * Tsig);

      // Strong fuzzy typo lift: when a single typo word is the user's clear target (e.g. "check securty audit" -> "security"),
      // allow T >= 0.75 to lift rawS cleanly even when another keyword gave a partial D.
      if (Tsig >= 0.75) {
        rawS = Math.max(rawS, clamp01(0.68 * Tsig + 0.22 * Lsig + 0.10 * D));
        if (!why && typoWhy) why = typoWhy;
      }
      // Strong exact/alias/custom hard-evidence floor so a single clear multilingual phrase (e.g. "スライドを作って" or custom keyword)
      // clears the gate cleanly without requiring redundant FTS5 token repetition.
      if (hardEvidence && D >= 0.75) {
        rawS = Math.max(rawS, clamp01(0.82 * D + 0.18 * Lsig));
      }

      const buckets = allowedKinds && allowedKinds.size ? allowedKinds : new Set([toHelperBucket(activeKind)]);
      const kindCompatible = buckets.has("any") || h.kinds.includes("any") || h.kinds.some(k => buckets.has(k));

      // Strong pure-semantic lift for non-core languages (50-language static pack): surfaces in Suggest (never auto-fills, since hardEvidence is false).
      if (Vsig >= 0.78 && kindCompatible && q.contentWordCount >= 3 && D < 0.45) {
        const semLift = 0.54 + 0.16 * clamp01((Vsig - 0.78) / 0.22);
        rawS = Math.max(rawS, semLift);
      }

      if (!kindCompatible) {
        // When a helper matched a strong curated alias/custom keyword on a standalone ask (no explicit Line context),
        // soften rather than halve-and-kill it so cross-domain asks (e.g. "i18n translations" or "PDF invoice") still surface accurately.
        if (!strictKind && hardEvidence && D >= 0.78) {
          rawS *= 0.85;
        } else {
          rawS *= 0.5;
        }
      }

      const S = clamp01(rawS + P);

      // Grounded evidence check for Suggest dual gate
      const grounded = (
        D >= 0.45
        || (Lsig >= 0.55 && distinctTerms >= 2)
        || (Tsig >= 0.75)
        || (Vsig >= 0.78 && kindCompatible && q.contentWordCount >= 3)
      );

      results.push({
        helper:h,
        type:h.type,
        id:h.id,
        name:h.name,
        stage:h.stage,
        score:Number(S.toFixed(4)),
        rawScore:Number(rawS.toFixed(4)),
        D, L:Lsig, T:Tsig, V:Vsig, P,
        hardEvidence,
        exactNameHit,
        kindCompatible,
        grounded,
        cooledDown,
        why:why || typoWhy || "matched topic",
      });
    }

    results.sort((a, b) => b.score - a.score || b.D - a.D || a.name.localeCompare(b.name));
    return results;
  }

  // Apply Suggest dual gate, margin & flatness guard, sibling deduplication, and caps.
  function selectSuggestions(scored, {
    chosenSkills = new Set(),
    chosenChallengers = new Set(),
    filledSkills = new Set(),
    filledChallengers = new Set(),
    allowSkills = true,
    allowChallengers = true,
    maxTotal = 3,
  } = {}) {
    const eligible = scored.filter(r => {
      if (r.helper.alwaysOn) return false;
      if (r.type === "skill" && (!allowSkills || chosenSkills.has(r.id) || filledSkills.has(r.id))) return false;
      if (r.type === "challenger" && (!allowChallengers || chosenChallengers.has(r.id) || filledChallengers.has(r.id))) return false;
      if (r.cooledDown && !r.exactNameHit) return false;
      if (!r.kindCompatible && !r.exactNameHit && !(r.hardEvidence && r.D >= 0.78)) return false;
      if (!r.grounded) return false;
      // Dual gate: rawScore >= 0.48 so feedback prior P alone never promotes a non-qualifying helper
      return r.rawScore >= 0.48 && r.score >= 0.50;
    });

    const filterPerType = type => {
      const list = eligible.filter(r => r.type === type);
      if (!list.length) return [];
      const top = list[0];
      // Margin guard: drop candidates more than 0.14 below top of their type
      const close = list.filter(r => top.score - r.score <= 0.14);
      // Flatness guard: if >= 4 cluster within 0.05 of top and none has hardEvidence -> return 0 (or top 1 if >= 0.75)
      const cluster = close.filter(r => top.score - r.score <= 0.05);
      if (cluster.length >= 4 && !cluster.some(r => r.hardEvidence)) {
        return top.score >= 0.75 ? [top] : [];
      }
      return close;
    };

    const sList = filterPerType("skill");
    const cList = filterPerType("challenger");

    // Combine and apply sibling group deduplication
    const combined = [...sList, ...cList].sort((a, b) => b.score - a.score || (b.hardEvidence ? 1 : 0) - (a.hardEvidence ? 1 : 0));
    const kept = [];
    for (const cand of combined) {
      const candKey = cand.helper.builtIn || cand.id;
      let suppressed = false;
      for (const group of L.SIBLING_GROUPS) {
        if (!group.includes(candKey)) continue;
        const already = kept.find(k => group.includes(k.helper.builtIn || k.id));
        if (already) {
          // Suppress weaker sibling unless BOTH have independent hard evidence
          if (!(already.hardEvidence && cand.hardEvidence && cand.D >= 0.80)) {
            suppressed = true;
            break;
          }
        }
      }
      if (!suppressed) kept.push(cand);
      if (kept.length >= maxTotal) break;
    }

    const fmt = r => ({ id:r.id, name:r.name, stage:r.stage, score:r.score, why:r.why });
    return {
      skills:kept.filter(r => r.type === "skill").map(fmt),
      challengers:kept.filter(r => r.type === "challenger").map(fmt),
    };
  }

  // Pick at most 1 Skill and 1 Challenger for the reserved hard-evidence specialist/custom slot on New (mode: "fill").
  function selectReservedFill(scored, { skipped = new Set(), chosenSkills = new Set(), chosenChallengers = new Set(), defaultSkills = new Set(), defaultChallengers = new Set(), fillSkills = true, fillChallengers = true } = {}) {
    const isDefault = (defaults, r) => defaults.has(r.id) || (r.helper.builtIn && defaults.has(r.helper.builtIn));
    const pickOne = (type, allowed, chosen, defaults) => {
      if (!allowed) return null;
      const list = scored.filter(r =>
        r.type === type
        && r.hardEvidence
        && r.kindCompatible
        && r.helper.auto === 1
        && !r.helper.alwaysOn
        && !r.cooledDown
        && !skipped.has(r.id)
        && !chosen.has(r.id)
        && !isDefault(defaults, r)
        && r.rawScore >= 0.70
        && r.score >= 0.72
      );
      if (!list.length) return null;
      // Clear lead over unrelated grounded candidates of the same type (allow sibling/companion close scores).
      const top = list[0];
      const topKey = top.helper.builtIn || top.id;
      const rival = scored.find(r => {
        if (r.type !== type || r.id === top.id || r.helper.alwaysOn || !r.kindCompatible || !r.grounded || chosen.has(r.id) || isDefault(defaults, r)) return false;
        const rKey = r.helper.builtIn || r.id;
        return !L.SIBLING_GROUPS.some(g => g.includes(topKey) && g.includes(rKey));
      });
      // If custom helper matched a user-written keyword directly, or exact name/file hit, don't block on close specialist tie.
      if (rival && !top.exactNameHit && top.helper.custom !== 1 && (top.score - rival.score) < 0.08 && top.D < 0.85) {
        return null;
      }
      return top;
    };
    return {
      skill:pickOne("skill", fillSkills, chosenSkills, defaultSkills),
      challenger:pickOne("challenger", fillChallengers, chosenChallengers, defaultChallengers),
    };
  }

  // Unified classification pipeline: substance gate + negation + deterministic playbook + SQLite exemplar fallback.
  function classify({
    text = "",
    make = null,
    files = [],
    usual = "",
    note = false,
    semantic = true,
    q: prepped = null,
    queryVec: providedVec = undefined,
  } = {}) {
    ensureSynced();
    const q = prepped || T.prepareQuery(text, { files, make, note });
    const modelId = semantic ? currentSemanticModelId() : "";

    if (!q.substance.ok) {
      const genPb = playbooks?.get?.("general") || { id:"general", name:"General task", kind:"any", stopsLabel:"0 stops · Verified delivery", formsLine:false, stages:[] };
      const classified = {
        id:genPb.id,
        name:genPb.name,
        kind:genPb.kind,
        baseKind:"plan",
        scope:"light",
        formsLine:false,
        touchesUi:false,
        hasPdf:false,
        hasSheet:false,
        hasCanvas:false,
        facts:{ paper:false, finance:false, figures:false, factcheck:false },
        from:[],
        substance:q.substance,
        negatesCode:q.negatesCode,
        promotedByDb:false,
        promotedBySemantic:false,
      };
      return { classified, classifyInput:q.cleanedText, q, queryVec:null, modelId };
    }

    let queryVec = providedVec !== undefined ? providedVec : null;
    if (providedVec === undefined) {
      const semanticInput = q.negatedSpans.length ? q.positiveFolded : q.cleanedText;
      if (modelId && semanticEncoder?.encode && semanticInput) {
        try { queryVec = semanticEncoder.encode(semanticInput); } catch { queryVec = null; }
      }
    }

    const classifyInput = q.negatesCode ? (q.positiveFolded || q.cleanedText) : q.cleanedText;
    let classified = playbooks?.classifyPlaybook
      ? playbooks.classifyPlaybook(classifyInput, { make, files, usual })
      : { id:"general", name:"General task", kind:"any", baseKind:"plan", scope:"standard", formsLine:false, touchesUi:false, hasPdf:false, hasSheet:false, hasCanvas:false, facts:{ paper:false, finance:false, figures:false, factcheck:false }, from:[] };

    if (q.negatesCode && (classified.id === "feature" || classified.id === "fix")) {
      const gen = playbooks?.get?.("general");
      classified = {
        ...classified,
        id:"general",
        name:gen?.name || "General task",
        kind:"any",
        baseKind:"plan",
        formsLine:false,
      };
    }

    let promotedByDb = false;
    let promotedBySemantic = false;
    if (classified.id === "general") {
      const promoted = matchPlaybookExemplars(q, semantic ? queryVec : null);
      if (promoted) {
        const pb = playbooks?.get?.(promoted.id);
        if (pb) {
          promotedByDb = true;
          promotedBySemantic = Boolean(promoted.semanticOnly);
          classified = {
            ...classified,
            id:pb.id,
            name:pb.name,
            kind:pb.kind,
            baseKind:pb.kind === "slides" || pb.kind === "design" ? "design" : pb.kind === "docs" || pb.kind === "learn" ? "write" : pb.kind === "research" || pb.kind === "data" ? "research" : "build",
            formsLine:pb.formsLine || classified.scope === "heavy",
            touchesUi:classified.touchesUi || pb.id === "design",
            from:[...(classified.from || []), "local db"].slice(0, 3),
          };
        }
      }
    }

    classified = {
      ...classified,
      substance:q.substance,
      negatesCode:q.negatesCode,
      promotedByDb,
      promotedBySemantic,
    };
    return { classified, classifyInput, q, queryVec, modelId };
  }

  // Management search across Skills & Second opinions (no dual gates, no feedback suppression).
  // Combines folded substring, FTS5 prefix on the last token, 8-language aliases, and typo similarity.
  function search({ q: rawQuery = "", type = "all", limit = 60 } = {}) {
    ensureSynced();
    const raw = String(rawQuery || "").trim();
    const cleanType = type === "skill" || type === "challenger" ? type : "all";
    const engine = { sqlite:sqliteAvailable, semantic:Boolean(currentSemanticModelId()), model:currentSemanticModelId() };
    if (!raw) return { q:"", type:cleanType, results:[], skills:[], challengers:[], engine };

    const folded = T.normalizeForMatch(raw);
    const rawLow = raw.toLowerCase();
    const tokens = T.unicodeTokens(folded, { minLen:2 });
    const cjk = T.cjkBigrams(folded);
    const longLatin = tokens.filter(t => /^[a-z0-9_-]+$/.test(t) && t.length >= 5 && !/^\d+$/.test(t));

    // Build FTS5 prefix-aware query: prefix-match the trailing token so typing "secur" finds "security".
    const ftsScores = new Map();
    if (sqliteAvailable) {
      const ftsParts = [];
      const seenFts = new Set();
      const rawParts = folded.split(/\s+/).filter(Boolean);
      const lastPart = rawParts[rawParts.length - 1] || "";
      const lastClean = lastPart.replace(/[^a-z0-9]/g, "");
      for (const t of [...tokens, ...cjk]) {
        const clean = String(t).replace(/["'`*^(){}\[\]:;\\|<>!?~@#$%&+=,/.-]+/g, "").trim();
        if (!clean || /^(?:and|or|not|near)$/i.test(clean)) continue;
        if (!T.isCjk(clean) && clean.length < 2) continue;
        if (seenFts.has(clean)) continue;
        seenFts.add(clean);
        if (clean === lastClean && /^[a-z0-9]{2,}$/.test(clean)) ftsParts.push(`"${clean}"*`);
        else ftsParts.push(`"${clean}"`);
        if (ftsParts.length >= 20) break;
      }
      if (!ftsParts.length && /^[a-z0-9]{2,}$/.test(lastClean)) ftsParts.push(`"${lastClean}"*`);
      if (ftsParts.length) {
        const rows = runWithRecovery(() => {
          try { return stmts.ftsHelpers.all(ftsParts.join(" OR ")); } catch { return []; }
        }) || [];
        for (const r of rows) {
          const pos = Math.max(0, -Number(r.rank || 0));
          ftsScores.set(r.rowid, 1 - Math.exp(-pos / 10));
        }
      }
    }

    const trigramCandidates = new Set();
    if (sqliteAvailable && longLatin.length) {
      const triQ = buildTrigramQuery(longLatin, 20);
      if (triQ) {
        const rows = runWithRecovery(() => {
          try { return stmts.triHelpers.all(triQ); } catch { return []; }
        }) || [];
        for (const r of rows) trigramCandidates.add(r.rowid);
      }
    }

    const hits = [];
    for (const h of memHelpers) {
      if (cleanType !== "all" && h.type !== cleanType) continue;
      let score = 0;
      let matchKind = "";
      const nameLow = String(h.name || "").toLowerCase();
      const idLow = String(h.id || "").toLowerCase();

      if (h.nameFolded === folded || nameLow === rawLow || idLow === rawLow) {
        score = Math.max(score, 1.0);
        matchKind = "exact";
      } else if (h.nameFolded.includes(folded) || nameLow.includes(rawLow) || idLow.includes(rawLow)) {
        score = Math.max(score, h.nameFolded.startsWith(folded) ? 0.94 : 0.88);
        matchKind = "name";
      }

      if (h.hayFolded && h.hayFolded.includes(folded)) {
        score = Math.max(score, 0.82);
        if (!matchKind) matchKind = "text";
      }

      for (const al of h.aliases) {
        if (al === folded || al.includes(folded) || (folded.length >= 2 && T.findPhrase(folded, al) >= 0)) {
          score = Math.max(score, 0.86);
          if (!matchKind) matchKind = "alias";
          break;
        }
      }

      for (const kw of h.keywords) {
        if (kw.norm.includes(folded) || (folded.length >= 2 && T.findPhrase(folded, kw.norm) >= 0)) {
          score = Math.max(score, 0.80);
          if (!matchKind) matchKind = "keyword";
          break;
        }
      }

      const fts = ftsScores.get(h.rowid) || 0;
      if (fts > 0) {
        score = Math.max(score, 0.45 + 0.35 * fts);
        if (!matchKind) matchKind = "fts";
      }

      if (longLatin.length && (trigramCandidates.has(h.rowid) || !sqliteAvailable)) {
        for (const tok of longLatin) {
          for (const target of h.fuzzyTargets) {
            const sim = T.fuzzyTokenSimilarity(tok, target.tok);
            if (sim >= 0.72) {
              score = Math.max(score, 0.74 * sim);
              if (!matchKind) matchKind = "typo";
            }
          }
        }
      }

      if (score > 0) {
        hits.push({ id:h.id, type:h.type, name:h.name, score:Number(score.toFixed(4)), matchKind });
      }
    }

    hits.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    const capped = hits.slice(0, Math.max(1, Math.min(200, Number(limit) || 60)));
    return {
      q:raw,
      type:cleanType,
      results:capped,
      skills:capped.filter(x => x.type === "skill").map(x => x.id),
      challengers:capped.filter(x => x.type === "challenger").map(x => x.id),
      engine,
    };
  }

  // Unified matcher entry point for POST /helpers/match (both mode: "fill" and mode: "suggest").
  function match({
    text = "",
    make = null,
    files = [],
    usual = "",
    projectId = "global",
    mode = "",
    autopilot = true,
    lineKind = "",
    linePlaybook = "",
    chosen = null,
    phone = false,
    maxTotal = 0,
    note = false,
  } = {}) {
    ensureSynced();
    const rules = playbooks?.getRules?.() || {
      autoEquip:true, selfFix:true, autoFormLines:true, autoFill:true,
      autoSkills:true, autoChallengers:true, autoJoin:true,
      suggestHelpers:true, learnHelperChoices:true, semanticMatch:true,
      relevantDocs:true, suggestTemplates:true,
    };
    const effectiveMode = mode === "suggest" || autopilot === false ? "suggest" : "fill";
    const chosenSkills = new Set(Array.isArray(chosen?.skills) ? chosen.skills.map(String) : []);
    const chosenChallengers = new Set(Array.isArray(chosen?.challengers) ? chosen.challengers.map(String) : []);

    const { classified, classifyInput, q, queryVec, modelId } = classify({ text, make, files, usual, note, semantic:true });
    const engine = { sqlite:sqliteAvailable, semantic:Boolean(modelId), model:modelId };

    // Substance gate: greetings, empty, slash, note -> confidence: "none", 0 helpers, 0 suggestions.
    if (!q.substance.ok) {
      const genPb = playbooks?.get?.("general") || { id:"general", name:"General task", kind:"any", stopsLabel:"0 stops · Verified delivery", formsLine:false, stages:[] };
      return {
        mode:effectiveMode,
        confidence:"none",
        playbook:{ id:genPb.id, name:genPb.name, kind:genPb.kind, stopsLabel:genPb.stopsLabel, formsLine:false },
        classified,
        stages:(genPb.stages || []).map(st => ({ id:st.id, name:st.name, optional:Boolean(st.optional) })),
        rules,
        skills:[],
        challengers:[],
        suggested:{ skills:[], challengers:[] },
        engine,
      };
    }

    // Determine compatible work kinds: when an existing Line supplies linePlaybook/lineKind, always honor it alongside classified.kind!
    let activeKind = classified.kind;
    const allowedKinds = new Set([toHelperBucket(classified.kind)]);
    let hasExplicitLineCtx = false;
    if (effectiveMode === "suggest") {
      const ctxPb = linePlaybook ? playbooks?.get?.(linePlaybook) : null;
      if (ctxPb && ctxPb.kind && ctxPb.kind !== "any") {
        activeKind = ctxPb.kind;
        allowedKinds.add(toHelperBucket(ctxPb.kind));
        hasExplicitLineCtx = true;
      } else if (lineKind) {
        const lk = toHelperBucket(lineKind);
        if (lk !== "any") {
          activeKind = lk;
          allowedKinds.add(lk);
          hasExplicitLineCtx = true;
        }
      }
    }

    // Step 2: Build explicit veto set once, then score all helpers in SQLite (D, L, T, V, P).
    const vetoedIds = buildVetoedSet(q);
    const scored = scoreHelpers(q, {
      activeKind,
      allowedKinds,
      strictKind:effectiveMode === "fill" || hasExplicitLineCtx,
      projectId,
      queryVec,
      learnEnabled:rules.learnHelperChoices !== false,
      vetoedIds,
    });

    const pb = playbooks?.get?.(classified.id) || playbooks?.get?.("general") || { id:"general", name:"General task", kind:"any", stopsLabel:"", formsLine:false, stages:[] };
    const stages = (pb.stages || [])
      .filter(st => !(st.id === "design" && pb.id === "feature" && !classified.touchesUi))
      .map(st => ({ id:st.id, name:st.name, optional:Boolean(st.optional) }));

    // ---- Mode 2: Strictly suggestion-only (Existing Line or Non-Autopilot New) ----
    if (effectiveMode === "suggest") {
      const allowSuggest = rules.suggestHelpers !== false;
      const cap = maxTotal > 0 ? Math.min(3, Math.max(1, Number(maxTotal))) : (phone ? 2 : 3);
      const suggested = allowSuggest
        ? selectSuggestions(scored, {
            chosenSkills,
            chosenChallengers,
            allowSkills:true,
            allowChallengers:true,
            maxTotal:cap,
          })
        : { skills:[], challengers:[] };
      const topScore = Math.max(
        suggested.skills[0]?.score || 0,
        suggested.challengers[0]?.score || 0,
      );
      return {
        mode:"suggest",
        confidence:topScore >= 0.72 ? "high" : (suggested.skills.length || suggested.challengers.length ? "low" : "none"),
        playbook:{ id:pb.id, name:pb.name, kind:pb.kind, stopsLabel:pb.stopsLabel, formsLine:classified.formsLine },
        classified,
        stages,
        rules,
        skills:[],
        challengers:[],
        suggested,
        engine,
      };
    }

    // ---- Mode 1: New with Autopilot ON (`mode: "fill"`) ----
    const skipped = playbooks?.dismissedFor ? playbooks.dismissedFor(projectId, pb.id) : new Set();
    const fillSkills = rules.autoFill !== false && rules.autoSkills !== false && rules.autoEquip !== false && pb.enabled !== false;
    const fillChallengers = rules.autoFill !== false && rules.autoChallengers !== false && rules.autoEquip !== false && pb.enabled !== false;

    const defaultSkills = new Set([
      ...(pb.defaultSkills || []),
      ...(classified.touchesUi ? (pb.uiSkills || []) : []),
    ]);
    const defaultChallengers = new Set([
      ...(pb.defaultChallengers || []),
      ...(classified.touchesUi ? (pb.uiChallengers || []) : []),
    ]);
    const reserved = selectReservedFill(scored, {
      skipped,
      chosenSkills,
      chosenChallengers,
      defaultSkills,
      defaultChallengers,
      fillSkills,
      fillChallengers,
    });

    const hasWorkEvidence = scored.some(r =>
      r.grounded
      && r.kindCompatible
      && r.rawScore >= 0.48
      && (r.D >= 0.45 || r.L >= 0.55 || r.T >= 0.75)
    );

    const equipped = playbooks?.equipForAsk
      ? playbooks.equipForAsk({
          text:classifyInput,
          make,
          files,
          usual,
          projectId,
          skills:cachedSkillViews.length ? cachedSkillViews : (skills?.views?.() || []),
          challengers:cachedChallengerViews.length ? cachedChallengerViews : (challengers?.views?.() || []),
          autopilot:true,
          classifiedOverride:classified,
          reservedSkillId:reserved.skill?.id || "",
          reservedChallengerId:reserved.challenger?.id || "",
          vetoedIds,
          hasWorkEvidence,
        })
      : { playbook:{ id:pb.id, name:pb.name, kind:pb.kind, stopsLabel:pb.stopsLabel, formsLine:classified.formsLine }, classified, stages, rules, skills:[], challengers:[] };

    const finalSkills = (equipped.skills || []).filter(s => !vetoedIds.has(`skill:${s.id}`));
    const finalChallengers = (equipped.challengers || []).filter(c => !vetoedIds.has(`challenger:${c.id}`));

    // 1-click top-up suggestions beside the New strip (max 2 total, excluding already filled/chosen)
    const filledSkillSet = new Set(finalSkills.map(s => s.id));
    const filledChlSet = new Set(finalChallengers.map(c => c.id));
    const suggested = rules.suggestHelpers !== false
      ? selectSuggestions(scored, {
          chosenSkills,
          chosenChallengers,
          filledSkills:filledSkillSet,
          filledChallengers:filledChlSet,
          allowSkills:true,
          allowChallengers:true,
          maxTotal:2,
        })
      : { skills:[], challengers:[] };

    const hasAnyOutput = finalSkills.length > 0 || finalChallengers.length > 0 || suggested.skills.length > 0 || suggested.challengers.length > 0;
    const confidence = (classified.id !== "general" || reserved.skill || reserved.challenger)
      ? "high"
      : (hasAnyOutput ? "low" : "none");

    return {
      ...equipped,
      mode:"fill",
      confidence,
      skills:finalSkills,
      challengers:finalChallengers,
      suggested,
      engine,
    };
  }

  function stats() {
    ensureSynced();
    return {
      sqlite:sqliteAvailable,
      dbPath,
      helpers:memHelpers.length,
      exemplars:memExemplars.length,
      model:currentSemanticModelId(),
    };
  }

  function close() {
    if (closed) return;
    closed = true;
    closeHandle();
  }

  return {
    ensureSynced,
    markDirty,
    classify,
    search,
    match,
    recordFeedback,
    clearFeedback,
    stats,
    close,
    sourceHash:() => { ensureSynced(); return lastSourceHash; },
    semanticModelId:() => currentSemanticModelId(),
    get dbPath() { return dbPath; },
  };
}

module.exports = {
  createHelperDb,
  quantizeUnitFloat32ToInt8,
  cosineInt8,
  buildFtsOrQuery,
  buildTrigramQuery,
  toHelperBucket,
};
