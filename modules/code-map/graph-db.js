"use strict";
// Persistent SQLite reference map (<docs>/.penecho/code-map/code-map.sqlite).
// Stores abstract modules, the 6 architecture layers, many-to-many file<->module
// mappings (with stat + SHA-256 baselines), many-to-one module->parent_module
// hierarchy, sub-map ownership, rich module_relations, and normalized workflow /
// sequence diagram flows.
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {loadSqlite} = require("../../packages/platform/sqlite.js");
const Git = require("../../packages/platform/git.js");
const {LAYERS,LABELS,SUBLAYERS,SUBLAYERS_BY_LAYER,SUBLAYER_LABELS,SUBLAYER_DESCRIPTIONS,layerOf,sublayerOf,linksOf} = require("./layers.js");
const {ignored,inScope} = require("./scanner.js");
const rootsMod = require("./roots.js");

const DB_FILE = "code-map.sqlite";
const SCHEMA_VERSION = "2";
const LAYER_DESCRIPTIONS = {
  surface:"UIs, web/mobile pages, canvases, and CLI or desktop commands a person interacts with directly.",
  entry:"HTTP/WebSocket servers, API routes, networking endpoints, launchers, and IPC entrypoints.",
  logic:"Domain services, orchestration rules, workflows, decision engines, and shared runtime libraries.",
  workers:"Background job runners, agent adapters, child processes, and training/inference workers.",
  data:"Databases, persistent stores, files, sessions, schemas, and caches.",
  outside:"External third-party APIs, cloud services, and systems."
};
const CORRUPT_RE = /corrupt|malformed|not a database|sqlite_corrupt|sqlite_notadb|disk image is malformed|file is encrypted/i;

// Lightweight in-memory read projection per dbPath, invalidated on write or mtime change.
const snapshots = new Map();

function dbLocation(project) {
  if (!project?.docsPath) return null;
  let file = path.resolve(project.docsPath);
  for (const part of [".penecho","code-map",DB_FILE]) {
    file = path.join(file,part);
    if (fs.lstatSync(file,{throwIfNoEntry:false})?.isSymbolicLink()) throw new Error("Map symlink refused");
  }
  return file;
}

function initSchema(db) {
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 3000;
    PRAGMA synchronous = NORMAL;

    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS layers (
      layer_key TEXT PRIMARY KEY,
      ordinal INTEGER NOT NULL,
      label_en TEXT NOT NULL,
      label_zh TEXT NOT NULL,
      description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sublayers (
      sublayer_key TEXT PRIMARY KEY,
      layer_key TEXT NOT NULL REFERENCES layers(layer_key),
      ordinal INTEGER NOT NULL,
      label_en TEXT NOT NULL,
      label_zh TEXT NOT NULL,
      description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS source_files (
      root_id TEXT NOT NULL,
      path TEXT NOT NULL,
      sha256 TEXT,
      size_bytes INTEGER,
      mtime_ms REAL,
      ctime_ms REAL,
      language TEXT NOT NULL DEFAULT '',
      is_entry INTEGER NOT NULL DEFAULT 0,
      inbound_ref_count INTEGER,
      last_scanned_at TEXT,
      PRIMARY KEY (root_id, path)
    );

    CREATE TABLE IF NOT EXISTS maps (
      map_id TEXT PRIMARY KEY,
      parent_map_id TEXT,
      owner_module_id TEXT UNIQUE,
      title TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT '',
      scope_root_id TEXT,
      scope_paths_json TEXT NOT NULL DEFAULT '["."]',
      state TEXT NOT NULL DEFAULT 'ready',
      depth INTEGER NOT NULL DEFAULT 0,
      regions_json TEXT NOT NULL DEFAULT '[]',
      uncertainties_json TEXT NOT NULL DEFAULT '[]',
      blob_hash TEXT,
      version_id TEXT,
      abstracted_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS modules (
      module_id TEXT PRIMARY KEY,
      parent_module_id TEXT REFERENCES modules(module_id) ON DELETE SET NULL,
      map_id TEXT NOT NULL REFERENCES maps(map_id) ON DELETE CASCADE,
      sub_map_id TEXT,
      draft_key TEXT,
      name TEXT NOT NULL,
      layer_key TEXT NOT NULL REFERENCES layers(layer_key),
      sublayer_key TEXT,
      kind TEXT NOT NULL DEFAULT 'service',
      group_key TEXT NOT NULL DEFAULT '',
      group_label TEXT NOT NULL DEFAULT '',
      group_color TEXT NOT NULL DEFAULT 'blue',
      role TEXT NOT NULL DEFAULT '',
      expand_root_id TEXT,
      expand_paths_json TEXT,
      expand_why TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      former_ids_json TEXT NOT NULL DEFAULT '[]',
      merged_into_id TEXT,
      abstracted_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      code_changed INTEGER NOT NULL DEFAULT 0,
      sub_map_changed INTEGER NOT NULL DEFAULT 0,
      changed_files_json TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS idx_modules_map ON modules(map_id, status);
    CREATE INDEX IF NOT EXISTS idx_modules_parent ON modules(parent_module_id);
    CREATE INDEX IF NOT EXISTS idx_modules_layer ON modules(layer_key);

    CREATE TABLE IF NOT EXISTS module_files (
      module_id TEXT NOT NULL REFERENCES modules(module_id) ON DELETE CASCADE,
      root_id TEXT NOT NULL,
      path TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'core',
      tier TEXT NOT NULL DEFAULT 'direct_def',
      why TEXT NOT NULL DEFAULT '',
      is_entry INTEGER NOT NULL DEFAULT 0,
      inferred INTEGER NOT NULL DEFAULT 0,
      symbols_json TEXT NOT NULL DEFAULT '[]',
      mapped_sha256 TEXT,
      mapped_mtime_ms REAL,
      mapped_size_bytes INTEGER,
      changed_since_mapped INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (module_id, root_id, path)
    );
    CREATE INDEX IF NOT EXISTS idx_module_files_file ON module_files(root_id, path);

    CREATE TABLE IF NOT EXISTS module_relations (
      relation_id TEXT PRIMARY KEY,
      map_id TEXT NOT NULL REFERENCES maps(map_id) ON DELETE CASCADE,
      from_module_id TEXT NOT NULL REFERENCES modules(module_id) ON DELETE CASCADE,
      to_module_id TEXT NOT NULL REFERENCES modules(module_id) ON DELETE CASCADE,
      relation_kind TEXT NOT NULL DEFAULT 'call',
      direction TEXT NOT NULL DEFAULT 'unidirectional',
      sync_mode TEXT NOT NULL DEFAULT 'sync',
      protocol TEXT NOT NULL DEFAULT '',
      label TEXT NOT NULL DEFAULT '',
      payload_type TEXT NOT NULL DEFAULT '',
      condition_expr TEXT NOT NULL DEFAULT '',
      cardinality TEXT NOT NULL DEFAULT '',
      evidence_files_json TEXT NOT NULL DEFAULT '[]',
      symbols_json TEXT NOT NULL DEFAULT '[]',
      weight REAL NOT NULL DEFAULT 1.0,
      sequence_hint INTEGER,
      updated_at TEXT NOT NULL,
      UNIQUE(map_id, from_module_id, to_module_id, relation_kind)
    );
    CREATE INDEX IF NOT EXISTS idx_relations_from ON module_relations(from_module_id);
    CREATE INDEX IF NOT EXISTS idx_relations_to ON module_relations(to_module_id);
    CREATE INDEX IF NOT EXISTS idx_relations_map ON module_relations(map_id);

    CREATE TABLE IF NOT EXISTS diagram_flows (
      flow_id TEXT PRIMARY KEY,
      map_id TEXT NOT NULL REFERENCES maps(map_id) ON DELETE CASCADE,
      flow_type TEXT NOT NULL,
      name TEXT NOT NULL,
      question TEXT NOT NULL DEFAULT '',
      trigger_text TEXT NOT NULL DEFAULT '',
      result_text TEXT NOT NULL DEFAULT '',
      participants_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS diagram_flow_steps (
      flow_id TEXT NOT NULL REFERENCES diagram_flows(flow_id) ON DELETE CASCADE,
      step_order INTEGER NOT NULL,
      step_key TEXT NOT NULL,
      actor_module_id TEXT,
      target_module_id TEXT,
      label TEXT NOT NULL,
      message_kind TEXT NOT NULL DEFAULT 'call',
      sync_mode TEXT NOT NULL DEFAULT 'sync',
      condition_expr TEXT NOT NULL DEFAULT '',
      branches_json TEXT NOT NULL DEFAULT '[]',
      files_json TEXT NOT NULL DEFAULT '[]',
      PRIMARY KEY (flow_id, step_order)
    );
  `);

  const upsertLayer = db.prepare(`
    INSERT INTO layers (layer_key, ordinal, label_en, label_zh, description)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(layer_key) DO UPDATE SET
      ordinal = excluded.ordinal,
      label_en = excluded.label_en,
      label_zh = excluded.label_zh,
      description = excluded.description
  `);
  LAYERS.forEach((key,idx)=>{
    upsertLayer.run(key,idx,LABELS.en[key] || key,LABELS.zh[key] || key,LAYER_DESCRIPTIONS[key] || "");
  });
  const upsertSublayer = db.prepare(`
    INSERT INTO sublayers (sublayer_key, layer_key, ordinal, label_en, label_zh, description)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(sublayer_key) DO UPDATE SET
      layer_key = excluded.layer_key,
      ordinal = excluded.ordinal,
      label_en = excluded.label_en,
      label_zh = excluded.label_zh,
      description = excluded.description
  `);
  for (const layerKey of LAYERS) {
    (SUBLAYERS_BY_LAYER[layerKey] || []).forEach((subKey,idx)=>{
      upsertSublayer.run(
        subKey,
        layerKey,
        idx,
        SUBLAYER_LABELS.en[subKey] || subKey,
        SUBLAYER_LABELS.zh[subKey] || subKey,
        SUBLAYER_DESCRIPTIONS[subKey] || ""
      );
    });
  }
  const modCols = db.prepare("PRAGMA table_info(modules)").all();
  if (!modCols.some(c=>c.name==="sublayer_key")) {
    db.exec("ALTER TABLE modules ADD COLUMN sublayer_key TEXT");
  }
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)").run(SCHEMA_VERSION);
}

function withDb(project,fn,{create=true}={}) {
  const sqlite = loadSqlite();
  const file = dbLocation(project);
  if (!sqlite?.DatabaseSync || !file) return null;
  if (!create && !fs.existsSync(file)) return null;
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const runOnce = ()=>{
    const db = new sqlite.DatabaseSync(file);
    try {
      initSchema(db);
      return fn(db,file);
    } finally {
      try { db.close(); } catch {}
    }
  };
  try {
    return runOnce();
  } catch (err) {
    if (CORRUPT_RE.test(String(err?.message || ""))) {
      for (const suffix of ["","-wal","-shm"]) try { fs.rmSync(file+suffix,{force:true}); } catch {}
      snapshots.delete(file);
      return runOnce();
    }
    throw err;
  }
}

function invalidateSnapshot(project) {
  const file = dbLocation(project);
  if (file) snapshots.delete(file);
}

function inferProtocol(fromEntity,toEntity,label="",kind="call") {
  const text = `${label} ${fromEntity?.displayName || ""} ${toEntity?.displayName || ""} ${fromEntity?.responsibility || ""} ${toEntity?.responsibility || ""}`.toLowerCase();
  if (/\bwebsocket|\bws\b|\bsse\b|event[- ]?stream/.test(text)) return "ws";
  if (/\bsqlite|\bsql\b|\bpostgres|\bdb\b|database|query/.test(text) || toEntity?.kind==="store") return "sql";
  if (/\bipc\b|electron|preload/.test(text)) return "ipc";
  if (/\bhttp\b|\brest\b|\bfetch\b|\bapi\b|route|endpoint/.test(text) || toEntity?.kind==="external") return "http";
  if (/\bspawn\b|\bcli\b|child_process|subprocess/.test(text) || toEntity?.kind==="worker") return "process";
  if (kind==="data") return "data";
  if (kind==="config") return "config";
  return "fn";
}

function statFileSyncSafe(rootMap,rootId,relPath) {
  const absRoot = rootMap.get(rootId);
  if (!absRoot || !relPath) return null;
  try {
    const full = path.join(absRoot,relPath);
    const real = fs.realpathSync(full);
    const rel = path.relative(absRoot,real);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    const st = fs.statSync(real);
    if (!st.isFile()) return null;
    return {size:st.size,mtimeMs:st.mtimeMs,ctimeMs:st.ctimeMs,real};
  } catch {
    return null;
  }
}

function hashFileSyncSafe(realPath,maxBytes=32*1024*1024) {
  try {
    const st = fs.statSync(realPath);
    if (!st.isFile() || st.size>maxBytes) return null;
    const buf = fs.readFileSync(realPath);
    return "sha256:"+createHash("sha256").update(buf).digest("hex");
  } catch {
    return null;
  }
}

function rootAbsMap(project,sourceRoots=[]) {
  const out = new Map();
  for (const r of sourceRoots) if (r?.rootId && r?.absPath) out.set(r.rootId,r.absPath);
  for (const raw of project?.codePaths || []) {
    try {
      const real = fs.realpathSync(raw);
      const id = "r_"+createHash("sha256").update(real).digest("hex").slice(0,8);
      if (!out.has(id)) out.set(id,real);
    } catch {}
  }
  return out;
}

// Recompute roll-up sub_map_changed flags up the many-to-one parent_module_id chain.
function recomputeAncestorRollups(db) {
  db.exec("UPDATE modules SET sub_map_changed = 0");
  const rows = db.prepare("SELECT module_id, parent_module_id, code_changed FROM modules WHERE status = 'active'").all();
  const byId = new Map(rows.map(r=>[r.module_id,r]));
  const dirtyAncestors = new Set();
  for (const r of rows) {
    if (!r.code_changed) continue;
    let cur = r.parent_module_id;
    const seen = new Set([r.module_id]);
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      dirtyAncestors.add(cur);
      cur = byId.get(cur)?.parent_module_id || null;
    }
  }
  if (dirtyAncestors.size) {
    const mark = db.prepare("UPDATE modules SET sub_map_changed = 1 WHERE module_id = ?");
    for (const id of dirtyAncestors) mark.run(id);
  }
}

// Sync a published manifest (and all ready/stub pages, or a single newly published page) into SQLite.
function syncManifestVersion(project,{index,manifest,updatedPage=null,sourceRoots=[],readPageFn}={}) {
  if (!manifest?.versionId || !manifest?.pageRefs) return null;
  const nowIso = manifest.createdAt || new Date().toISOString();
  const rootsById = rootAbsMap(project,sourceRoots.length ? sourceRoots : (index?.sourceRoots || manifest.sourceRoots || []));
  const stalePages = index?.stalePages || {};

  return withDb(project,db=>{
    const prevModules = new Map(
      db.prepare("SELECT module_id, abstracted_at, code_changed, changed_files_json, sub_map_id FROM modules").all()
        .map(r=>[r.module_id,r])
    );
    const prevFiles = new Map(
      db.prepare("SELECT module_id, root_id, path, mapped_sha256, mapped_mtime_ms, mapped_size_bytes, changed_since_mapped FROM module_files").all()
        .map(r=>[`${r.module_id}\0${r.root_id}:${r.path}`,r])
    );
    const prevMaps = new Map(
      db.prepare("SELECT map_id, abstracted_at, blob_hash FROM maps").all().map(r=>[r.map_id,r])
    );

    db.exec("BEGIN IMMEDIATE");
    try {
      const upsertMap = db.prepare(`
        INSERT INTO maps (
          map_id, parent_map_id, owner_module_id, title, purpose, scope_root_id, scope_paths_json,
          state, depth, regions_json, uncertainties_json, blob_hash, version_id, abstracted_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(map_id) DO UPDATE SET
          parent_map_id = excluded.parent_map_id,
          owner_module_id = excluded.owner_module_id,
          title = excluded.title,
          purpose = excluded.purpose,
          scope_root_id = excluded.scope_root_id,
          scope_paths_json = excluded.scope_paths_json,
          state = excluded.state,
          depth = excluded.depth,
          regions_json = excluded.regions_json,
          uncertainties_json = excluded.uncertainties_json,
          blob_hash = excluded.blob_hash,
          version_id = excluded.version_id,
          abstracted_at = excluded.abstracted_at,
          updated_at = excluded.updated_at
      `);

      // Remove maps that no longer exist in pageRefs.
      const validMapIds = new Set(Object.keys(manifest.pageRefs));
      for (const oldId of prevMaps.keys()) {
        if (!validMapIds.has(oldId)) db.prepare("DELETE FROM maps WHERE map_id = ?").run(oldId);
      }

      const pagesById = new Map();
      const sortedRefs = Object.entries(manifest.pageRefs).sort(([,a],[,b])=>(a.depth ?? 0)-(b.depth ?? 0));

      for (const [mapId,ref] of sortedRefs) {
        let page = null;
        if (updatedPage && updatedPage.pageId===mapId) page = updatedPage;
        else if (ref.blobHash && typeof readPageFn==="function") {
          try { page = readPageFn(project,manifest.versionId,mapId); } catch {}
        }
        if (page) pagesById.set(mapId,page);
        const priorMap = prevMaps.get(mapId);
        const blobChanged = !priorMap || priorMap.blob_hash!==(ref.blobHash || null);
        const abstractedAt = !blobChanged && priorMap?.abstracted_at ? priorMap.abstracted_at : (page?.generatedAt || nowIso);
        // Clear any stale owner_module_id collision before assigning.
        if (ref.parentEntityId) {
          db.prepare("UPDATE maps SET owner_module_id = NULL WHERE owner_module_id = ? AND map_id != ?").run(ref.parentEntityId,mapId);
        }
        upsertMap.run(
          mapId,
          ref.parentPageId || null,
          ref.parentEntityId || null,
          page?.title || ref.title || mapId,
          page?.purpose || "",
          ref.scope?.rootId || page?.scope?.rootId || null,
          JSON.stringify(ref.scope?.paths || page?.scope?.paths || ["."]),
          ref.state || (ref.blobHash ? "ready" : "stub"),
          ref.depth ?? 0,
          JSON.stringify(page?.regions || []),
          JSON.stringify(page?.uncertainties || []),
          ref.blobHash || null,
          manifest.versionId,
          abstractedAt,
          nowIso
        );
      }

      const upsertModule = db.prepare(`
        INSERT INTO modules (
          module_id, parent_module_id, map_id, sub_map_id, draft_key, name, layer_key, sublayer_key, kind,
          group_key, group_label, group_color, role, expand_root_id, expand_paths_json, expand_why,
          status, former_ids_json, merged_into_id, abstracted_at, updated_at, code_changed, sub_map_changed, changed_files_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        ON CONFLICT(module_id) DO UPDATE SET
          parent_module_id = excluded.parent_module_id,
          map_id = excluded.map_id,
          sub_map_id = excluded.sub_map_id,
          draft_key = COALESCE(excluded.draft_key, modules.draft_key),
          name = excluded.name,
          layer_key = excluded.layer_key,
          sublayer_key = excluded.sublayer_key,
          kind = excluded.kind,
          group_key = excluded.group_key,
          group_label = excluded.group_label,
          group_color = excluded.group_color,
          role = excluded.role,
          expand_root_id = excluded.expand_root_id,
          expand_paths_json = excluded.expand_paths_json,
          expand_why = excluded.expand_why,
          status = excluded.status,
          former_ids_json = excluded.former_ids_json,
          merged_into_id = excluded.merged_into_id,
          abstracted_at = excluded.abstracted_at,
          updated_at = excluded.updated_at,
          code_changed = excluded.code_changed,
          changed_files_json = excluded.changed_files_json
      `);

      const upsertSourceFile = db.prepare(`
        INSERT INTO source_files (root_id, path, sha256, size_bytes, mtime_ms, ctime_ms, is_entry, inbound_ref_count, last_scanned_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(root_id, path) DO UPDATE SET
          sha256 = COALESCE(excluded.sha256, source_files.sha256),
          size_bytes = COALESCE(excluded.size_bytes, source_files.size_bytes),
          mtime_ms = COALESCE(excluded.mtime_ms, source_files.mtime_ms),
          ctime_ms = COALESCE(excluded.ctime_ms, source_files.ctime_ms),
          is_entry = MAX(source_files.is_entry, excluded.is_entry),
          inbound_ref_count = COALESCE(excluded.inbound_ref_count, source_files.inbound_ref_count),
          last_scanned_at = excluded.last_scanned_at
      `);

      const insertModuleFile = db.prepare(`
        INSERT OR REPLACE INTO module_files (
          module_id, root_id, path, role, tier, why, is_entry, inferred, symbols_json,
          mapped_sha256, mapped_mtime_ms, mapped_size_bytes, changed_since_mapped
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const insertRelation = db.prepare(`
        INSERT INTO module_relations (
          relation_id, map_id, from_module_id, to_module_id, relation_kind, direction, sync_mode,
          protocol, label, payload_type, condition_expr, cardinality, evidence_files_json,
          symbols_json, weight, sequence_hint, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(map_id, from_module_id, to_module_id, relation_kind) DO UPDATE SET
          direction = excluded.direction,
          sync_mode = excluded.sync_mode,
          protocol = excluded.protocol,
          label = CASE WHEN excluded.label != '' THEN excluded.label ELSE module_relations.label END,
          condition_expr = CASE WHEN excluded.condition_expr != '' THEN excluded.condition_expr ELSE module_relations.condition_expr END,
          evidence_files_json = excluded.evidence_files_json,
          symbols_json = excluded.symbols_json,
          weight = excluded.weight,
          sequence_hint = COALESCE(excluded.sequence_hint, module_relations.sequence_hint),
          updated_at = excluded.updated_at
      `);

      const insertFlow = db.prepare(`
        INSERT OR REPLACE INTO diagram_flows (
          flow_id, map_id, flow_type, name, question, trigger_text, result_text, participants_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertFlowStep = db.prepare(`
        INSERT OR REPLACE INTO diagram_flow_steps (
          flow_id, step_order, step_key, actor_module_id, target_module_id, label,
          message_kind, sync_mode, condition_expr, branches_json, files_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const activeModuleIds = new Set();

      // Process pages in topological parent->child order so parent_module_id FK always exists first.
      for (const [mapId,ref] of sortedRefs) {
        const page = pagesById.get(mapId);
        if (!page) continue;
        const justPublished = Boolean(updatedPage && updatedPage.pageId===mapId) || !prevMaps.has(mapId) || prevMaps.get(mapId)?.blob_hash!==ref.blobHash;
        const pageLayers = layerOf(page);
        const pageSublayers = sublayerOf(page,pageLayers);
        const regionsById = new Map((page.regions || []).map(r=>[r.id,r]));
        const stubsByEntity = new Map((page.childStubs || []).map(s=>[s.entityId,s]));
        const parentModuleId = ref.parentEntityId && activeModuleIds.has(ref.parentEntityId) ? ref.parentEntityId : null;
        const pageStaleChanged = new Set((stalePages[mapId]?.changedFiles || []).map(f=>f.includes(":")?f.split(":").slice(1).join(":"):f));
        const basisFiles = page.sourceBasis?.files || {};

        if (justPublished) {
          db.prepare("DELETE FROM module_relations WHERE map_id = ?").run(mapId);
          const oldFlows = db.prepare("SELECT flow_id FROM diagram_flows WHERE map_id = ?").all(mapId);
          for (const f of oldFlows) db.prepare("DELETE FROM diagram_flow_steps WHERE flow_id = ?").run(f.flow_id);
          db.prepare("DELETE FROM diagram_flows WHERE map_id = ?").run(mapId);
        }

        const entityById = new Map();
        const filesByEntity = new Map();

        for (const e of page.entities || []) {
          activeModuleIds.add(e.id);
          entityById.set(e.id,e);
          const regEntry = manifest.entityRegistry?.[e.id] || {};
          const region = regionsById.get(e.regionId) || {};
          const stub = stubsByEntity.get(e.id) || (e.childPageId && manifest.pageRefs[e.childPageId] ? {
            pageId:e.childPageId,
            scope:manifest.pageRefs[e.childPageId].scope,
            why:""
          } : null);
          const layerKey = LAYERS.includes(e.layer) ? e.layer : (pageLayers.get(e.id) || "logic");
          const sublayerKey = pageSublayers.get(e.id) || (SUBLAYERS.includes(e.sublayer) ? e.sublayer : null);
          const prevMod = prevModules.get(e.id);
          const abstractedAt = justPublished || !prevMod ? (page.generatedAt || nowIso) : prevMod.abstracted_at;

          const myEvidence = (page.evidence || []).filter(ev=>Array.isArray(ev.entityIds) && ev.entityIds.includes(e.id));
          filesByEntity.set(e.id,myEvidence);

          const modChangedFiles = [];
          if (!justPublished && prevMod?.code_changed) {
            try { modChangedFiles.push(...JSON.parse(prevMod.changed_files_json || "[]")); } catch {}
          }
          for (const ev of myEvidence) {
            if (pageStaleChanged.has(ev.path)) modChangedFiles.push(ev.path);
          }
          const uniqueChanged = [...new Set(modChangedFiles)];

          upsertModule.run(
            e.id,
            parentModuleId,
            mapId,
            e.childPageId || stub?.pageId || null,
            e.draftKey || null,
            regEntry.displayName || e.displayName || e.id,
            layerKey,
            sublayerKey,
            e.kind || "service",
            e.regionId || "",
            region.label || "",
            region.color || "blue",
            e.responsibility || e.subtitle || "",
            stub?.scope?.rootId || null,
            stub?.scope?.paths ? JSON.stringify(stub.scope.paths) : null,
            stub?.why || null,
            "active",
            JSON.stringify(e.formerIds || regEntry.formerIds || []),
            null,
            abstractedAt,
            nowIso,
            uniqueChanged.length ? 1 : 0,
            JSON.stringify(uniqueChanged)
          );

          db.prepare("DELETE FROM module_files WHERE module_id = ?").run(e.id);
          for (const ev of myEvidence) {
            const fileKey = `${ev.rootId}:${ev.path}`;
            const prevFile = prevFiles.get(`${e.id}\0${fileKey}`);
            const st = statFileSyncSafe(rootsById,ev.rootId,ev.path);
            let mappedSha = basisFiles[fileKey] || (ev.observedSha256 ? "sha256:"+ev.observedSha256 : null);
            let mappedMtime = st?.mtimeMs ?? null;
            let mappedSize = st?.size ?? null;
            if (!justPublished && prevFile?.mapped_sha256) {
              mappedSha = prevFile.mapped_sha256;
              mappedMtime = prevFile.mapped_mtime_ms ?? mappedMtime;
              mappedSize = prevFile.mapped_size_bytes ?? mappedSize;
            }
            const fileChanged = uniqueChanged.includes(ev.path) ? 1 : (!justPublished && prevFile ? prevFile.changed_since_mapped : 0);
            upsertSourceFile.run(
              ev.rootId,
              ev.path,
              mappedSha,
              st?.size ?? null,
              st?.mtimeMs ?? null,
              st?.ctimeMs ?? null,
              ev.isEntry ? 1 : 0,
              ev.inboundRefCount ?? null,
              nowIso
            );
            insertModuleFile.run(
              e.id,
              ev.rootId,
              ev.path,
              ev.role || (ev.isEntry ? "entry" : ev.tier==="direct_call" ? "support" : "core"),
              ev.tier || "direct_def",
              ev.why || ev.reason || "",
              ev.isEntry ? 1 : 0,
              ev.inferred ? 1 : 0,
              JSON.stringify(ev.symbols || []),
              mappedSha,
              mappedMtime,
              mappedSize,
              fileChanged ? 1 : 0
            );
          }
        }

        // Populate rich module_relations and diagram_flows when page is synced.
        if (justPublished) {
          const structLinks = linksOf(page);
          structLinks.forEach((l,idx)=>{
            const fromEnt = entityById.get(l.from), toEnt = entityById.get(l.to);
            if (!fromEnt || !toEnt) return;
            const relKind = l.kind || "call";
            const evFiles = [
              ...(filesByEntity.get(l.from) || []).slice(0,2).map(f=>f.path),
              ...(filesByEntity.get(l.to) || []).slice(0,2).map(f=>f.path)
            ];
            const syms = [
              ...(filesByEntity.get(l.from) || []).flatMap(f=>f.symbols || []),
              ...(filesByEntity.get(l.to) || []).flatMap(f=>f.symbols || [])
            ].slice(0,12);
            insertRelation.run(
              `rel_${mapId}_${l.from}_${l.to}_${relKind}`,
              mapId,
              l.from,
              l.to,
              relKind,
              relKind==="return" ? "reply" : "unidirectional",
              "sync",
              inferProtocol(fromEnt,toEnt,l.label,relKind),
              l.label || "",
              "",
              "",
              "",
              JSON.stringify([...new Set(evFiles)]),
              JSON.stringify([...new Set(syms)]),
              1.0,
              idx+1,
              nowIso
            );
          });

          for (const d of page.diagrams || []) {
            if (d.type==="workflow") {
              const flowId = `flow_${mapId}_${d.id}`;
              const nodes = d.semantic?.nodes || [];
              const edges = d.semantic?.edges || [];
              const bindNodes = d.elementMap?.nodes || {};
              const participants = [...new Set(nodes.map(n=>bindNodes[n.id]?.entityId).filter(Boolean))];
              insertFlow.run(flowId,mapId,"workflow",d.name || "Main flow",d.question || "",
                nodes.find(n=>n.type==="start")?.label || "",nodes.find(n=>n.type==="end")?.label || "",
                JSON.stringify(participants),nowIso);
              let stepOrder = 0;
              const stepNodes = nodes.filter(n=>!["start","end"].includes(n.type));
              for (const n of stepNodes) {
                const actor = bindNodes[n.id]?.entityId || null;
                const outEdges = edges.filter(ed=>ed.from===n.id);
                const nextEntity = outEdges.map(ed=>bindNodes[ed.to]?.entityId).find(id=>id && id!==actor) || null;
                const branches = outEdges.filter(ed=>ed.label).map(ed=>({when:ed.label,to:ed.to,toModuleId:bindNodes[ed.to]?.entityId || null}));
                const stepFiles = actor ? (filesByEntity.get(actor) || []).slice(0,3).map(f=>f.path) : [];
                insertFlowStep.run(
                  flowId,
                  ++stepOrder,
                  n.id,
                  actor,
                  nextEntity,
                  n.label || "",
                  n.type==="decision" ? "decision" : "step",
                  "sync",
                  branches.map(b=>b.when).join(" | "),
                  JSON.stringify(branches),
                  JSON.stringify(stepFiles)
                );
                if (actor && nextEntity && actor!==nextEntity && activeModuleIds.has(actor) && activeModuleIds.has(nextEntity)) {
                  insertRelation.run(
                    `rel_${mapId}_${actor}_${nextEntity}_call`,
                    mapId,actor,nextEntity,"call","unidirectional","sync",
                    inferProtocol(entityById.get(actor),entityById.get(nextEntity),n.label,"call"),
                    n.label || "","",branches[0]?.when || "","",
                    JSON.stringify(stepFiles),"[]",1.0,stepOrder,nowIso
                  );
                }
              }
            } else if (d.type==="sequence") {
              const flowId = `seq_${mapId}_${d.id}`;
              const bindPart = d.elementMap?.participants || {};
              const participants = (d.semantic?.participants || []).map(p=>bindPart[p.id]?.entityId).filter(Boolean);
              insertFlow.run(flowId,mapId,"sequence",d.name || "Sequence",d.question || "","","",JSON.stringify(participants),nowIso);
              (d.semantic?.messages || []).forEach((m,idx)=>{
                const fromMod = bindPart[m.from]?.entityId || null;
                const toMod = bindPart[m.to]?.entityId || null;
                const msgKind = m.kind || "call";
                const syncMode = msgKind==="async" ? "async" : "sync";
                insertFlowStep.run(
                  flowId,idx+1,m.id || `m_${idx+1}`,fromMod,toMod,m.label || "",
                  msgKind,syncMode,"","[]","[]"
                );
                if (fromMod && toMod && fromMod!==toMod && activeModuleIds.has(fromMod) && activeModuleIds.has(toMod)) {
                  const relKind = msgKind==="return" ? "return" : "call";
                  insertRelation.run(
                    `rel_${mapId}_${fromMod}_${toMod}_${relKind}`,
                    mapId,fromMod,toMod,relKind,
                    msgKind==="return" ? "reply" : "unidirectional",
                    syncMode,
                    inferProtocol(entityById.get(fromMod),entityById.get(toMod),m.label,relKind),
                    m.label || "","","","","[]","[]",1.0,idx+1,nowIso
                  );
                }
              });
            }
          }
        }
      }

      // Mark retired/merged/split modules in SQLite so history & successor links remain queryable.
      for (const id of prevModules.keys()) {
        if (activeModuleIds.has(id)) continue;
        const item = manifest.entityRegistry?.[id];
        db.prepare("UPDATE modules SET status = ?, merged_into_id = ?, sub_map_id = CASE WHEN ? IS NOT NULL THEN NULL ELSE sub_map_id END, updated_at = ? WHERE module_id = ?")
          .run(item?.status || "retired",item?.mergedInto || null,item?.mergedInto || null,nowIso,id);
      }

      recomputeAncestorRollups(db);
      db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('synced_version_id', ?)").run(manifest.versionId);
      db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('synced_at', ?)").run(nowIso);
      db.exec("COMMIT");
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch {}
      throw err;
    }
  });
}

function ensureSynced(project,storeMod) {
  if (!project?.docsPath || !storeMod) return false;
  const index = storeMod.readIndex(project);
  if (!index?.currentVersionId) return false;
  const currentId = index.currentVersionId;
  const already = withDb(project,db=>{
    const row = db.prepare("SELECT value FROM meta WHERE key = 'synced_version_id'").get();
    return row?.value===currentId;
  },{create:false});
  if (already) return true;
  const manifest = storeMod.readManifest(project,currentId);
  if (!manifest) return false;
  syncManifestVersion(project,{
    index,
    manifest,
    sourceRoots:index.sourceRoots || manifest.sourceRoots || [],
    readPageFn:(proj,ver,pid)=>storeMod.readPage(proj,ver,pid)
  });
  invalidateSnapshot(project);
  return true;
}

function loadSnapshot(project,storeMod) {
  const file = dbLocation(project);
  if (!file) return null;
  ensureSynced(project,storeMod);
  let mtimeMs = 0;
  try { mtimeMs = fs.statSync(file).mtimeMs; } catch { return null; }
  const hit = snapshots.get(file);
  if (hit && hit.mtimeMs===mtimeMs) return hit.data;

  const data = withDb(project,db=>{
    const versionId = db.prepare("SELECT value FROM meta WHERE key = 'synced_version_id'").get()?.value || null;
    const layers = db.prepare("SELECT * FROM layers ORDER BY ordinal ASC").all();
    const maps = db.prepare("SELECT * FROM maps ORDER BY depth ASC, map_id ASC").all();
    const modules = db.prepare("SELECT * FROM modules WHERE status = 'active'").all();
    const moduleFiles = db.prepare(`
      SELECT mf.* FROM module_files mf
      JOIN modules m ON m.module_id = mf.module_id
      WHERE m.status = 'active'
    `).all();
    const relations = db.prepare(`
      SELECT r.* FROM module_relations r
      JOIN modules a ON a.module_id = r.from_module_id AND a.status = 'active'
      JOIN modules b ON b.module_id = r.to_module_id AND b.status = 'active'
    `).all();

    const byModule = new Map();
    const byFile = new Map();
    const byDir = new Map();
    const expandScopes = [];

    for (const m of modules) {
      let changedFiles = [], expandPaths = null;
      try { changedFiles = JSON.parse(m.changed_files_json || "[]"); } catch {}
      if (m.expand_paths_json) try { expandPaths = JSON.parse(m.expand_paths_json); } catch {}
      byModule.set(m.module_id,{...m,changedFiles,expandPaths,files:[]});
      if (Array.isArray(expandPaths) && expandPaths.length) {
        const mapRow = maps.find(mp=>mp.map_id===m.map_id);
        expandScopes.push({
          moduleId:m.module_id,
          rootId:m.expand_root_id || mapRow?.scope_root_id || null,
          depth:mapRow?.depth ?? 0,
          paths:expandPaths
        });
      }
    }
    for (const mf of moduleFiles) {
      const mod = byModule.get(mf.module_id);
      if (mod) mod.files.push(mf);
      const key = `${mf.root_id}:${mf.path}`;
      let arr = byFile.get(key);
      if (!arr) { arr = []; byFile.set(key,arr); }
      if (!arr.includes(mf.module_id)) arr.push(mf.module_id);

      const slash = mf.path.lastIndexOf("/");
      if (slash>0) {
        const dirKey = `${mf.root_id}:${mf.path.slice(0,slash)}`;
        let dset = byDir.get(dirKey);
        if (!dset) { dset = new Set(); byDir.set(dirKey,dset); }
        dset.add(mf.module_id);
      }
    }
    return {versionId,layers,maps,byModule,byFile,byDir,expandScopes,relations};
  },{create:false});

  if (data) {
    if (snapshots.size>32) snapshots.delete(snapshots.keys().next().value);
    try { mtimeMs = fs.statSync(file).mtimeMs; } catch {}
    snapshots.set(file,{mtimeMs,data});
  }
  return data;
}

// Per-module change summary for UI badges & actions.
function getModuleChanges(project,{storeMod}={}) {
  const snap = loadSnapshot(project,storeMod);
  if (!snap) return {};
  const out = {};
  for (const [id,m] of snap.byModule) {
    if (m.code_changed || m.sub_map_changed) {
      out[id] = {
        codeChanged:Boolean(m.code_changed),
        subMapChanged:Boolean(m.sub_map_changed),
        changedFiles:m.changedFiles || [],
        subMapId:m.sub_map_id || null
      };
    }
  }
  return out;
}

// Reference modules for a specific map_id, enriched with SQLite layer, sub-map, files, and change flags.
function getReferenceModules(project,mapId,{storeMod}={}) {
  const snap = loadSnapshot(project,storeMod);
  if (!snap) return [];
  const out = [];
  for (const m of snap.byModule.values()) {
    if (m.map_id!==mapId) continue;
    const subMap = m.sub_map_id ? snap.maps.find(mp=>mp.map_id===m.sub_map_id) : null;
    out.push({
      id:m.module_id,
      parentModuleId:m.parent_module_id || null,
      mapId:m.map_id,
      subMapId:m.sub_map_id || null,
      subMapReady:subMap?.state==="ready",
      name:m.name,
      layer:m.layer_key,
      sublayer:m.sublayer_key || null,
      kind:m.kind,
      groupKey:m.group_key,
      groupLabel:m.group_label,
      role:m.role,
      expandRootId:m.expand_root_id || subMap?.scope_root_id || null,
      expandPaths:m.expandPaths || (subMap?.scope_paths_json ? JSON.parse(subMap.scope_paths_json) : null),
      expandWhy:m.expand_why || "",
      codeChanged:Boolean(m.code_changed),
      subMapChanged:Boolean(m.sub_map_changed),
      changedFiles:m.changedFiles || [],
      files:m.files.map(f=>({rootId:f.root_id,path:f.path,role:f.role,why:f.why,changed:Boolean(f.changed_since_mapped)}))
    });
  }
  return out;
}

// Sync stale.js page check / watcher hint results directly into SQLite module_files & modules
// without re-opening source files a second time.
function applyPageCheckResults(project,results,{index=null,storeMod}={}) {
  if (!results || !results.size) return;
  ensureSynced(project,storeMod);
  const idx = index || storeMod?.readIndex?.(project);
  withDb(project,db=>{
    const modsOnMap = db.prepare("SELECT module_id FROM modules WHERE map_id = ? AND status = 'active'");
    const filesOfMod = db.prepare("SELECT root_id, path FROM module_files WHERE module_id = ?");
    const setFileFlag = db.prepare("UPDATE module_files SET changed_since_mapped = ? WHERE module_id = ? AND root_id = ? AND path = ?");
    const setModFlag = db.prepare("UPDATE modules SET code_changed = ?, changed_files_json = ? WHERE module_id = ?");

    db.exec("BEGIN IMMEDIATE");
    try {
      let touched = false;
      for (const [mapId,res] of results) {
        const mods = modsOnMap.all(mapId);
        if (!mods.length) continue;
        if (res.changed?.length) {
          const changedKeys = new Set(res.changed);
          // Also include prior changedFiles from index.stalePages when merged.
          const mergedRel = new Set(idx?.stalePages?.[mapId]?.changedFiles || []);
          for (const k of changedKeys) {
            const sep = k.indexOf(":");
            if (sep>0) mergedRel.add(k.slice(sep+1));
          }
          for (const {module_id:modId} of mods) {
            const mfiles = filesOfMod.all(modId);
            const mine = [];
            for (const mf of mfiles) {
              const isChg = changedKeys.has(`${mf.root_id}:${mf.path}`) || mergedRel.has(mf.path);
              setFileFlag.run(isChg ? 1 : 0,modId,mf.root_id,mf.path);
              if (isChg) mine.push(mf.path);
            }
            mine.sort();
            setModFlag.run(mine.length ? 1 : 0,JSON.stringify(mine),modId);
            touched = true;
          }
        } else if (res.clearStale || res.state==="verified") {
          for (const {module_id:modId} of mods) {
            const mfiles = filesOfMod.all(modId);
            for (const mf of mfiles) setFileFlag.run(0,modId,mf.root_id,mf.path);
            setModFlag.run(0,"[]",modId);
            touched = true;
          }
        }
      }
      if (touched) recomputeAncestorRollups(db);
      db.exec("COMMIT");
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch {}
      throw err;
    }
  },{create:false});
  invalidateSnapshot(project);
}

// Synchronous fast mark when Runs or file watchers report edited paths.
function markFilesChangedInDb(project,relPaths,{storeMod}={}) {
  if (!Array.isArray(relPaths) || !relPaths.length) return;
  ensureSynced(project,storeMod);
  const index = storeMod?.readIndex?.(project);
  const rootsList = index?.sourceRoots || [];
  withDb(project,db=>{
    const findDirect = db.prepare(`
      SELECT mf.module_id, mf.path, m.changed_files_json
      FROM module_files mf
      JOIN modules m ON m.module_id = mf.module_id
      WHERE m.status = 'active' AND mf.root_id = ? AND mf.path = ?
    `);
    const markModFile = db.prepare("UPDATE module_files SET changed_since_mapped = 1 WHERE module_id = ? AND root_id = ? AND path = ?");
    const updateMod = db.prepare("UPDATE modules SET code_changed = 1, changed_files_json = ? WHERE module_id = ?");
    const allExpand = db.prepare("SELECT module_id, map_id, expand_root_id, expand_paths_json, changed_files_json FROM modules WHERE status = 'active' AND expand_paths_json IS NOT NULL").all();

    db.exec("BEGIN IMMEDIATE");
    try {
      let touched = false;
      for (const item of relPaths) {
        const raw = typeof item==="string" ? item : item?.path;
        if (!raw) continue;
        const m = /^([^:]+):(.*)$/.exec(raw);
        const file = m ? m[2] : raw;
        const explicitRoot = m?.[1] || item?.rootId || null;
        if (ignored(file)) continue;
        const targets = explicitRoot ? [explicitRoot] : rootsList.map(r=>r.rootId);
        for (const rootId of targets) {
          const hits = findDirect.all(rootId,file);
          if (hits.length) {
            for (const h of hits) {
              markModFile.run(h.module_id,rootId,file);
              let list = [];
              try { list = JSON.parse(h.changed_files_json || "[]"); } catch {}
              if (!list.includes(file)) list.push(file);
              updateMod.run(JSON.stringify(list.sort()),h.module_id);
              touched = true;
            }
          } else {
            // Attribute new/unmapped file in a module's expand scope so the owning module lights up too.
            for (const ex of allExpand) {
              if (ex.expand_root_id && ex.expand_root_id!==rootId) continue;
              let paths = [];
              try { paths = JSON.parse(ex.expand_paths_json || "[]"); } catch {}
              if (paths.some(p=>{
                const clean = String(p).replace(/\/+$/,"").replace(/^\.\//,"");
                return clean && clean!=="." && (file===clean || file.startsWith(clean+"/"));
              })) {
                let list = [];
                try { list = JSON.parse(ex.changed_files_json || "[]"); } catch {}
                if (!list.includes(file)) list.push(file);
                updateMod.run(JSON.stringify(list.sort()),ex.module_id);
                touched = true;
              }
            }
          }
        }
      }
      if (touched) recomputeAncestorRollups(db);
      db.exec("COMMIT");
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch {}
      throw err;
    }
  },{create:false});
  invalidateSnapshot(project);
}

// Fast two-tier workspace change scanner:
// Tier 1: O(1) stat (size_bytes + mtime_ms) skips reading unchanged files completely.
// Tier 2: SHA-256 content hash verifies bytes when stat changed (ignoring harmless touch/checkout).
// Tier 3: Git status / ls-files detects newly added source files inside map & module scopes.
async function scanWorkspaceChanges(project,{storeMod,roots:givenRoots,pageIds=null,includeNewFiles=true}={}) {
  const checkedAt = new Date().toISOString();
  ensureSynced(project,storeMod);
  const list = givenRoots || await rootsMod.listRoots(project);
  const byRoot = new Map(list.map(r=>[r.rootId,r]));
  const snap = loadSnapshot(project,storeMod);
  if (!snap) return {checkedAt,changedFiles:[],addedFiles:[],deletedFiles:[],moduleChanges:{},affectedMapIds:[]};

  // Collect unique mapped files to check.
  const fileEntries = new Map();
  for (const mod of snap.byModule.values()) {
    if (pageIds && !pageIds.includes(mod.map_id)) continue;
    for (const mf of mod.files) {
      const key = `${mf.root_id}:${mf.path}`;
      let entry = fileEntries.get(key);
      if (!entry) {
        entry = {rootId:mf.root_id,path:mf.path,rows:[]};
        fileEntries.set(key,entry);
      }
      entry.rows.push(mf);
    }
  }

  const changedByKey = new Map(); // key -> {status:"modified"|"deleted", hash, size, mtimeMs}
  const verifiedStatUpdates = []; // [{moduleId, rootId, path, sha256, mtimeMs, size}]
  const deletedFiles = [];
  const changedFiles = [];

  const keys = [...fileEntries.values()];
  for (let i=0;i<keys.length;i+=16) {
    await Promise.all(keys.slice(i,i+16).map(async item=>{
      const root = byRoot.get(item.rootId);
      const key = `${item.rootId}:${item.path}`;
      if (!root) {
        changedByKey.set(key,{status:"deleted"});
        deletedFiles.push(key);
        return;
      }
      let st = null;
      try {
        const full = path.join(root.absPath,item.path);
        const real = await fs.promises.realpath(full);
        const rel = path.relative(root.absPath,real);
        if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error("escape");
        const s = await fs.promises.stat(real);
        if (!s.isFile()) throw new Error("notfile");
        st = {size:s.size,mtimeMs:s.mtimeMs,ctimeMs:s.ctimeMs};
      } catch {
        changedByKey.set(key,{status:"deleted"});
        deletedFiles.push(key);
        return;
      }

      // If every module row mapping this file has matching (size, mtime) and a baseline sha256, skip hashing!
      const allStatMatch = item.rows.every(r=>
        r.mapped_sha256 && r.mapped_size_bytes!=null && r.mapped_mtime_ms!=null &&
        r.mapped_size_bytes===st.size && Math.abs(r.mapped_mtime_ms - st.mtimeMs)<1
      );
      if (allStatMatch) {
        for (const r of item.rows) if (r.changed_since_mapped) {
          verifiedStatUpdates.push({moduleId:r.module_id,rootId:item.rootId,path:item.path,sha256:r.mapped_sha256,mtimeMs:st.mtimeMs,size:st.size});
        }
        return;
      }

      let currentHash = null;
      try { currentHash = (await rootsMod.readCited(root,item.path)).hash; }
      catch {
        changedByKey.set(key,{status:"deleted"});
        deletedFiles.push(key);
        return;
      }

      for (const r of item.rows) {
        if (!r.mapped_sha256) {
          verifiedStatUpdates.push({moduleId:r.module_id,rootId:item.rootId,path:item.path,sha256:currentHash,mtimeMs:st.mtimeMs,size:st.size});
        } else if (r.mapped_sha256===currentHash) {
          verifiedStatUpdates.push({moduleId:r.module_id,rootId:item.rootId,path:item.path,sha256:currentHash,mtimeMs:st.mtimeMs,size:st.size});
        } else {
          changedByKey.set(key,{status:"modified",hash:currentHash,size:st.size,mtimeMs:st.mtimeMs,moduleId:r.module_id});
          if (!changedFiles.includes(key)) changedFiles.push(key);
        }
      }
    }));
  }

  // Tier 3: Detect newly added unmapped files in Git workspaces (fast git status --porcelain).
  const addedFiles = [];
  const addedByModule = new Map();
  const addedByMap = new Map();
  if (includeNewFiles) {
    for (const root of list) {
      if (!root.isGit) continue;
      const st = await Git.git(root.absPath,["status","--porcelain=v1","-z","--no-renames","--untracked-files=all","--","."]);
      if (!st.ok) continue;
      for (const entry of st.stdout.split("\0")) {
        if (!entry) continue;
        const code = entry.slice(0,2), file = entry.slice(3);
        if (!file || ignored(file)) continue;
        if (!code.includes("?") && !code.includes("A")) continue;
        const key = `${root.rootId}:${file}`;
        if (snap.byFile.has(key)) continue;
        addedFiles.push(key);
        // Attribute to narrowest module expand scope or sibling directory owner.
        const owners = resolveScopeModuleIds(snap,{rootId:root.rootId,path:file});
        for (const modId of owners) {
          let arr = addedByModule.get(modId);
          if (!arr) { arr = []; addedByModule.set(modId,arr); }
          arr.push(file);
        }
        for (const mp of snap.maps) {
          if (mp.state!=="ready") continue;
          let paths = ["."];
          try { paths = JSON.parse(mp.scope_paths_json || '["."]'); } catch {}
          if (inScope({rootId:mp.scope_root_id,paths},root.rootId,file)) {
            let arr = addedByMap.get(mp.map_id);
            if (!arr) { arr = []; addedByMap.set(mp.map_id,arr); }
            arr.push(file);
          }
        }
      }
    }
  }

  // Persist updated change flags & refreshed stat baselines to SQLite.
  const affectedMaps = new Set(addedByMap.keys());
  withDb(project,db=>{
    const updateBaseline = db.prepare(`
      UPDATE module_files
      SET mapped_sha256 = ?, mapped_mtime_ms = ?, mapped_size_bytes = ?, changed_since_mapped = 0
      WHERE module_id = ? AND root_id = ? AND path = ?
    `);
    const markFileChanged = db.prepare(`
      UPDATE module_files SET changed_since_mapped = 1 WHERE module_id = ? AND root_id = ? AND path = ?
    `);
    const updateSource = db.prepare(`
      INSERT INTO source_files (root_id, path, sha256, size_bytes, mtime_ms, last_scanned_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(root_id, path) DO UPDATE SET
        sha256 = COALESCE(excluded.sha256, source_files.sha256),
        size_bytes = COALESCE(excluded.size_bytes, source_files.size_bytes),
        mtime_ms = COALESCE(excluded.mtime_ms, source_files.mtime_ms),
        last_scanned_at = excluded.last_scanned_at
    `);
    const setModState = db.prepare("UPDATE modules SET code_changed = ?, changed_files_json = ? WHERE module_id = ?");

    db.exec("BEGIN IMMEDIATE");
    try {
      for (const u of verifiedStatUpdates) {
        updateBaseline.run(u.sha256,u.mtimeMs,u.size,u.moduleId,u.rootId,u.path);
        updateSource.run(u.rootId,u.path,u.sha256,u.size,u.mtimeMs,checkedAt);
      }
      for (const [id,mod] of snap.byModule) {
        if (pageIds && !pageIds.includes(mod.map_id)) continue;
        const modChanged = [];
        for (const mf of mod.files) {
          const key = `${mf.root_id}:${mf.path}`;
          const hit = changedByKey.get(key);
          if (hit && (!mf.mapped_sha256 || mf.mapped_sha256!==hit.hash || hit.status==="deleted")) {
            markFileChanged.run(id,mf.root_id,mf.path);
            modChanged.push(mf.path);
            if (hit.hash) updateSource.run(mf.root_id,mf.path,hit.hash,hit.size,hit.mtimeMs,checkedAt);
          }
        }
        for (const added of addedByModule.get(id) || []) {
          if (!modChanged.includes(added)) modChanged.push(added);
        }
        modChanged.sort();
        setModState.run(modChanged.length ? 1 : 0,JSON.stringify(modChanged),id);
        if (modChanged.length) {
          affectedMaps.add(mod.map_id);
          if (mod.sub_map_id) {
            const sub = snap.maps.find(mp=>mp.map_id===mod.sub_map_id);
            if (sub?.state==="ready") affectedMaps.add(mod.sub_map_id);
          }
        }
      }
      recomputeAncestorRollups(db);
      db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('last_scanned_at', ?)").run(checkedAt);
      db.exec("COMMIT");
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch {}
      throw err;
    }
  },{create:false});

  invalidateSnapshot(project);
  const moduleChanges = getModuleChanges(project,{storeMod});
  return {
    checkedAt,
    changedFiles:changedFiles.sort(),
    addedFiles:addedFiles.sort(),
    deletedFiles:deletedFiles.sort(),
    addedByMap:Object.fromEntries(addedByMap),
    moduleChanges,
    affectedMapIds:[...affectedMaps]
  };
}

function resolveScopeModuleIds(snap,file) {
  let best = null, bestLen = -1, bestDepth = -1;
  for (const ex of snap.expandScopes) {
    if (ex.rootId && ex.rootId!==file.rootId) continue;
    for (const raw of ex.paths) {
      const p = String(raw).replace(/\/+$/,"").replace(/^\.\//,"");
      const len = p==="." || p==="" ? 0 : p.length;
      if (len && file.path!==p && !file.path.startsWith(p+"/")) continue;
      if (len>bestLen || (len===bestLen && ex.depth>bestDepth)) {
        best = ex.moduleId;
        bestLen = len;
        bestDepth = ex.depth;
      }
    }
  }
  if (best) return [best];

  // Directory prefix lookup in O(path depth) using snap.byDir!
  let dir = file.path;
  while (dir.includes("/")) {
    dir = dir.slice(0,dir.lastIndexOf("/"));
    if (!dir) break;
    const hit = snap.byDir.get(`${file.rootId}:${dir}`);
    if (hit?.size) return [...hit];
  }
  return [];
}

// Fast O(1) indexed lookup for Run Impact (impact.js): resolves (rootId, path) -> moduleIds
// using the SQLite snapshot's many-to-many file index and O(depth) directory scope index.
function resolveImpactFile(project,versionId,file,{storeMod}={}) {
  const snap = loadSnapshot(project,storeMod);
  if (!snap || (versionId && snap.versionId!==versionId)) return null;
  const key = `${file.rootId}:${file.path}`;
  const direct = snap.byFile.get(key);
  if (direct?.length) return {entityIds:[...direct],byScope:false};
  if (!file.attributed) return {entityIds:[],byScope:false};
  const scoped = resolveScopeModuleIds(snap,file);
  return {entityIds:scoped,byScope:scoped.length>0};
}

// Query full SQLite relational graph (layers, modules, many-to-many files, rich relations, flows) for tests & diagrams.
function readGraphSummary(project,{mapId=null,storeMod}={}) {
  ensureSynced(project,storeMod);
  return withDb(project,db=>{
    const layers = db.prepare("SELECT * FROM layers ORDER BY ordinal ASC").all();
    const maps = mapId
      ? db.prepare("SELECT * FROM maps WHERE map_id = ?").all(mapId)
      : db.prepare("SELECT * FROM maps ORDER BY depth ASC, map_id ASC").all();
    const modules = mapId
      ? db.prepare("SELECT * FROM modules WHERE map_id = ? AND status = 'active' ORDER BY rowid ASC").all(mapId)
      : db.prepare("SELECT * FROM modules WHERE status = 'active' ORDER BY map_id ASC, rowid ASC").all();
    const files = mapId
      ? db.prepare("SELECT mf.* FROM module_files mf JOIN modules m ON m.module_id = mf.module_id WHERE m.map_id = ? AND m.status = 'active'").all(mapId)
      : db.prepare("SELECT mf.* FROM module_files mf JOIN modules m ON m.module_id = mf.module_id WHERE m.status = 'active'").all();
    const relations = mapId
      ? db.prepare("SELECT * FROM module_relations WHERE map_id = ? ORDER BY sequence_hint ASC, relation_id ASC").all(mapId)
      : db.prepare("SELECT * FROM module_relations ORDER BY map_id ASC, sequence_hint ASC").all();
    const flows = mapId
      ? db.prepare("SELECT * FROM diagram_flows WHERE map_id = ? ORDER BY flow_id ASC").all(mapId)
      : db.prepare("SELECT * FROM diagram_flows ORDER BY map_id ASC, flow_id ASC").all();
    const flowSteps = mapId
      ? db.prepare("SELECT s.* FROM diagram_flow_steps s JOIN diagram_flows f ON f.flow_id = s.flow_id WHERE f.map_id = ? ORDER BY s.flow_id ASC, s.step_order ASC").all(mapId)
      : db.prepare("SELECT * FROM diagram_flow_steps ORDER BY flow_id ASC, step_order ASC").all();
    return {layers,maps,modules,files,relations,flows,flowSteps};
  },{create:false});
}

module.exports = {
  DB_FILE,
  dbLocation,
  withDb,
  syncManifestVersion,
  ensureSynced,
  scanWorkspaceChanges,
  applyPageCheckResults,
  markFilesChangedInDb,
  getModuleChanges,
  getReferenceModules,
  resolveImpactFile,
  readGraphSummary,
  invalidateSnapshot
};
