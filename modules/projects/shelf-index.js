"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { editsBetween } = require("./file-delta.js");
const { isProjectedShelf, normalizeShelfQuery, shelfViewFromBase, projectShelf, flGroup, emptyCounts, buildBaseShelf } = require("./shelf-view.js");

const SHELF_INDEX_SCHEMA_VERSION = 1;
const schema = `
  CREATE TABLE shelf_meta(project_id TEXT PRIMARY KEY, shelf_rev TEXT, state_rev TEXT, files_sig TEXT,
    total_count INTEGER, counts_json TEXT, canvas_groups_json TEXT, complete INTEGER, updated_at INTEGER,
    favorites_json TEXT, my_canvases INTEGER);
  CREATE TABLE shelf_items(project_id TEXT, item_key TEXT, path TEXT, kind TEXT, group_name TEXT, usage TEXT,
    line_slug TEXT, canvas_group TEXT, name_lc TEXT, path_lc TEXT, mtime INTEGER, pic_mtime INTEGER,
    size INTEGER, payload_json TEXT, title TEXT, made INTEGER, PRIMARY KEY(project_id,item_key));
  CREATE INDEX idx_shelf_mtime ON shelf_items(project_id,mtime DESC,item_key);
  CREATE INDEX idx_shelf_size ON shelf_items(project_id,size DESC,item_key);
  CREATE INDEX idx_shelf_kind ON shelf_items(project_id,kind,mtime DESC);
  CREATE INDEX idx_shelf_usage ON shelf_items(project_id,usage,mtime DESC);
  CREATE INDEX idx_shelf_path ON shelf_items(project_id,path);
  CREATE INDEX idx_shelf_invalid ON shelf_items(project_id) WHERE NOT json_valid(payload_json);
  CREATE TABLE shelf_file_refs(project_id TEXT, rel_path TEXT, mtime INTEGER, size INTEGER, paths_json TEXT,
    PRIMARY KEY(project_id,rel_path));
  CREATE TABLE shelf_canvas_meta(project_id TEXT, rel_path TEXT, mtime INTEGER, size INTEGER, info_json TEXT,
    PRIMARY KEY(project_id,rel_path));
  PRAGMA user_version = ${SHELF_INDEX_SCHEMA_VERSION};
`;

function corrupt(e) {
  return [11, 26].includes(e.errcode & 255) || ["SQLITE_CORRUPT", "SQLITE_NOTADB"].includes(e.code);
}

// SQL sorts equal times by rowid. An in-place update keeps that order.
// A reinsert can only follow the unchanged rows in its time group.
function replacementPatch(before, after) {
  const delta = editsBetween(before, after);
  if (!delta) return null;
  const removePaths = [];
  let shift = 0;
  for (const { at, count, insert } of delta.edits) {
    const old = before.slice(at - shift, at - shift + count);
    shift += insert.length - count;
    if (count === insert.length && old.every((it, i) => it.key === insert[i].key && it.mtime === insert[i].mtime)) continue;
    if (insert.length && insert.at(-1).mtime === after[at + insert.length]?.mtime) return null;
    for (const it of old) removePaths.push(it.path);
  }
  return { upsert:delta.added, removePaths };
}

function createShelfIndex({ directory, cloudOnly = false } = {}) {
  const file = directory && path.join(directory, "shelf-index.sqlite");
  let db, memory;
  const published = new Map();

  function close() {
    published.clear();
    db?.close();
    db = null;
  }

  function reset() {
    close();
    for (const suffix of ["-wal", "-shm", ""]) fs.rmSync(file + suffix, { force:true });
  }

  function open(retry = true) {
    if (db || memory) return;
    if (!cloudOnly && file) {
      try {
        const { DatabaseSync } = require("node:sqlite");
        fs.mkdirSync(directory, { recursive:true });
        db = new DatabaseSync(file);
        db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL");
        const version = db.prepare("PRAGMA user_version").get().user_version;
        if (version !== SHELF_INDEX_SCHEMA_VERSION) {
          if (version || db.prepare("SELECT 1 FROM sqlite_master LIMIT 1").get()) {
            reset();
            if (!retry) throw new Error("Could not initialize shelf schema");
            return open(false);
          }
          transaction(() => db.exec(schema));
        }
        return;
      } catch (e) {
        close();
        if (retry && corrupt(e)) {
          try { reset(); return open(false); } catch { /* Unwritable cache. */ }
        }
      }
    }
    memory = new Map();
  }

  function transaction(work) {
    db.exec("BEGIN IMMEDIATE");
    try {
      work();
      db.exec("COMMIT");
    } catch (e) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw e;
    }
  }

  function run(fn) {
    return (...args) => {
      open();
      try { return fn(...args); }
      catch (e) {
        if (!db || (!corrupt(e) && (e.errcode & 255) !== 8)) throw e;
        if (corrupt(e)) {
          try { reset(); open(); } catch { memory = new Map(); }
        } else {
          close();
          memory = new Map();
        }
        return fn(...args);
      }
    };
  }

  function store(id) {
    if (!memory.has(id)) memory.set(id, { items:new Map(), paths:new Map(), info:new Map() });
    return memory.get(id);
  }

  function readMeta(id) {
    if (!db) return memory.get(id)?.meta || null;
    const row = db.prepare("SELECT * FROM shelf_meta WHERE project_id=?").get(id);
    if (!row) return null;
    return { shelfRev:row.shelf_rev, stateRev:row.state_rev, filesSig:row.files_sig, totalCount:row.total_count,
      counts:JSON.parse(row.counts_json), canvasGroups:JSON.parse(row.canvas_groups_json), complete:row.complete,
      updatedAt:row.updated_at, favoriteFiles:JSON.parse(row.favorites_json), myCanvases:Boolean(row.my_canvases) };
  }

  function getMeta(id) {
    const meta = readMeta(id);
    if (!meta) return null;
    const { favoriteFiles, myCanvases, ...result } = meta;
    return result;
  }

  function update(id, { upsert = [], removePaths = [], metaPatch = {} }, replace = false) {
    const baseline = published.get(id);
    published.delete(id);
    const previous = replace ? null : readMeta(id);
    if (!replace && !previous) return;
    const meta = { shelfRev:"", stateRev:"", filesSig:"", complete:1, canvasGroups:[], favoriteFiles:[],
      ...previous, ...metaPatch, updatedAt:metaPatch?.updatedAt ?? Date.now() };
    meta.complete = Number(Boolean(meta.complete));
    meta.myCanvases ??= Boolean(meta.canvasGroups.length);
    const counts = emptyCounts();
    if (!db) {
      const project = store(id);
      const items = replace ? new Map() : new Map(project.items);
      const removed = new Set(removePaths);
      for (const [key,item] of items) if (removed.has(item.path)) items.delete(key);
      for (const item of upsert) items.set(item.key, item);
      for (const item of items.values()) {
        const group = flGroup(item.kind);
        counts[group] = (counts[group] || 0) + 1;
      }
      counts.all = items.size;
      project.items = items;
      project.meta = { ...meta, counts, totalCount:items.size };
      return;
    }
    const snapshot = replace && meta.complete && isProjectedShelf(upsert) ? upsert : null;
    let version;
    transaction(() => {
      // Verify the connection under the write lock. An external writer,
      // pending repair, eviction or reopen requires complete replacement.
      if (snapshot) version = db.prepare("PRAGMA data_version").get().data_version;
      const before = snapshot && baseline?.version === version && baseline.rows.deref();
      const patch = before && replacementPatch(before, snapshot);
      if (patch) ({ upsert, removePaths } = patch);
      else if (replace) db.prepare("DELETE FROM shelf_items WHERE project_id=?").run(id);
      const remove = db.prepare("DELETE FROM shelf_items WHERE project_id=? AND path=?");
      for (const rel of removePaths) remove.run(id, rel);
      // Keep rowid stable for ties in the original mtime-ordered projection.
      const put = db.prepare(`INSERT INTO shelf_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(project_id,item_key) DO UPDATE SET path=excluded.path,kind=excluded.kind,
        group_name=excluded.group_name,usage=excluded.usage,line_slug=excluded.line_slug,
        canvas_group=excluded.canvas_group,name_lc=excluded.name_lc,path_lc=excluded.path_lc,
        mtime=excluded.mtime,pic_mtime=excluded.pic_mtime,size=excluded.size,
        payload_json=excluded.payload_json,title=excluded.title,made=excluded.made`);
      for (const it of upsert) {
        put.run(id, it.key, it.path, it.kind, flGroup(it.kind), it.usage ?? "", it.line ?? null,
          it.canvas?.group || "", `${it.title} ${it.lineTitle || ""}`.toLowerCase(), it.path.toLowerCase(),
          it.mtime || 0, it.picMtime ?? null, Number.isFinite(it.size) ? it.size : null,
          JSON.stringify(it), String(it.title), Number(Boolean(it.by && it.by !== "you")));
      }
      for (const row of db.prepare("SELECT kind,count(*) n FROM shelf_items WHERE project_id=? GROUP BY kind").all(id)) {
        const group = flGroup(row.kind);
        counts[group] = (counts[group] || 0) + row.n;
        counts.all += row.n;
      }
      db.prepare("INSERT OR REPLACE INTO shelf_meta VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(id, meta.shelfRev,
        meta.stateRev, meta.filesSig, counts.all, JSON.stringify(counts), JSON.stringify(meta.canvasGroups),
        meta.complete, meta.updatedAt, JSON.stringify(meta.favoriteFiles), Number(meta.myCanvases));
    });
    if (snapshot) published.set(id, { version, rows:new WeakRef(snapshot) });
  }

  function replaceProject(id, { meta, items = [], artifacts = [] }) {
    const upsert = artifacts.length ? [...items] : items;
    if (artifacts.length) {
      const keys = new Set(items.map(it => it.key));
      for (const item of buildBaseShelf({ artifacts }).items) if (!keys.has(item.key)) upsert.push(item);
    }
    update(id, { upsert, metaPatch:meta }, true);
  }

  function parse(id, json, array = false) {
    try {
      const value = JSON.parse(json);
      if (value && typeof value === "object" && Array.isArray(value) === array) return value;
    } catch { /* A failed cache row must trigger enrichment again. */ }
    published.delete(id);
    db.prepare("UPDATE shelf_meta SET complete=0 WHERE project_id=?").run(id);
    return null;
  }

  function queryShelf(id, raw, options = {}) {
    const meta = readMeta(id);
    if (!meta) return null;
    // The partial index is normally empty. Prune bad payloads before counting,
    // including keys-only requests that never fetch the JSON.
    if (db && db.prepare("SELECT 1 FROM shelf_items WHERE project_id=? AND NOT json_valid(payload_json) LIMIT 1").get(id)) {
      const bad = db.prepare("SELECT path FROM shelf_items WHERE project_id=? AND NOT json_valid(payload_json)").all(id);
      update(id, { removePaths:bad.map(row => row.path), metaPatch:{ complete:0 } });
      return queryShelf(id, raw, options);
    }
    const query = normalizeShelfQuery(raw);
    const view = { shelfRev:meta.shelfRev, ...options };
    if (!db) {
      const items = [...store(id).items.values()].sort((a,b) => (b.mtime || 0) - (a.mtime || 0));
      return shelfViewFromBase({ ...meta, items }, { rev:meta.stateRev, project:meta }, query, view);
    }

    const clauses = ["project_id=?"], args = [id];
    function where(sql, value) { clauses.push(sql); args.push(value); }
    if (query.kind === "other") clauses.push("kind IN ('file','data','media','other')");
    else if (query.kind !== "all") where("kind=?", query.kind);
    if (query.filter === "unused") clauses.push("usage IN ('unused','unlinked')");
    if (query.line) where("line_slug=?", query.line);
    if (query.who !== "all") where("made=?", Number(query.who === "ai"));
    if (query.sizeNum) where("size>=?", query.sizeNum);
    if (query.usage === "review") clauses.push("usage IN ('archived','deleted','unlinked')");
    else if (query.usage) where("usage=?", query.usage);
    if (query.group && meta.myCanvases) where("canvas_group=?", query.group);
    if (query.q) where("instr(name_lc,?)>0", query.q);
    const favorites = JSON.stringify(meta.favoriteFiles);
    const favorite = "item_key IN (SELECT value FROM json_each(?))";
    const hasFavorites = Boolean(meta.favoriteFiles.length && db.prepare(
      "SELECT 1 FROM shelf_items WHERE project_id=? AND " + favorite + " LIMIT 1").get(id, favorites));
    if (query.fav) where(favorite, favorites);
    const from = " FROM shelf_items WHERE " + clauses.join(" AND ");
    const order = " ORDER BY mtime DESC,rowid";
    const projection = { ...view, total:meta.totalCount, rev:meta.stateRev, counts:meta.counts,
      canvasGroups:meta.canvasGroups, hasFavorites };
    if (!query.keysOnly && query.by === "time" && (!query.stack || query.sizeNum || query.usage || query.fav || query.kind !== "all")) {
      projection.pageStats = db.prepare("SELECT count(*) shownTotal,coalesce(sum(size),0) shownBytes" + from).get(...args);
      const rows = db.prepare("SELECT payload_json" + from + order + " LIMIT ? OFFSET ?").all(...args, query.limit, query.offset);
      return projectShelf(rows.map(row => parse(id, row.payload_json)).filter(Boolean), query, projection);
    }

    // Locale ordering and local calendar days must agree with the in-process view.
    const fields = "item_key AS key,path,kind,line_slug AS line,mtime,size" + (query.by === "name" ? ",title" : "");
    const rows = db.prepare("SELECT " + fields + from + order).all(...args);
    for (const row of rows) if (row.line === null) row.line = undefined;
    projection.hydrate = result => {
      const lists = [result, ...(result.sections || [])];
      const keys = new Set();
      for (const list of lists) for (const it of list.items) {
        if (it.items) for (const child of it.items) keys.add(child.key);
        else keys.add(it.key);
      }
      const payloads = new Map();
      const sql = "SELECT item_key,payload_json FROM shelf_items WHERE project_id=? AND item_key IN (SELECT value FROM json_each(?))";
      for (const row of db.prepare(sql).all(id, JSON.stringify([...keys]))) payloads.set(row.item_key, parse(id,row.payload_json));
      for (const list of lists) list.items = list.items.map(it => {
        if (!it.items) return payloads.get(it.key);
        const items = it.items.map(child => payloads.get(child.key)).filter(Boolean);
        return items.length > 1 ? { ...items[0], key:it.key, items } : items[0];
      }).filter(Boolean);
    };
    return projectShelf(rows, query, projection);
  }

  function memo(table, field) {
    return {
      load:run(id => {
        if (!db) return new Map(store(id)[field]);
        const result = new Map();
        for (const row of db.prepare(`SELECT * FROM ${table} WHERE project_id=?`).all(id)) {
          const value = parse(id, row[field + "_json"], field === "paths");
          if (value) result.set(row.rel_path, { mtime:row.mtime, size:row.size, [field]:value });
        }
        return result;
      }),
      save:run((id, updates = [], removePaths = []) => {
        if (!db) {
          const map = store(id)[field];
          for (const rel of removePaths) map.delete(rel);
          for (const { relPath, ...data } of updates) map.set(relPath, data);
          return;
        }
        transaction(() => {
          const remove = db.prepare(`DELETE FROM ${table} WHERE project_id=? AND rel_path=?`);
          const save = db.prepare(`INSERT OR REPLACE INTO ${table} VALUES(?,?,?,?,?)`);
          for (const rel of removePaths) remove.run(id, rel);
          for (const row of updates) save.run(id, row.relPath, row.mtime, row.size, JSON.stringify(row[field]));
        });
      }),
    };
  }

  const refs = memo("shelf_file_refs", "paths"), canvases = memo("shelf_canvas_meta", "info");
  return {
    isOpen:() => Boolean(db), close, getMeta:run(getMeta), queryShelf:run(queryShelf),
    replaceProject:run(replaceProject), patchItems:run(update),
    loadFileRefs:refs.load, saveFileRefs:refs.save, loadCanvasMetas:canvases.load, saveCanvasMetas:canvases.save,
    deleteProject:run(id => {
      published.delete(id);
      if (!db) { memory.delete(id); return; }
      transaction(() => {
        for (const table of ["shelf_meta","shelf_items","shelf_file_refs","shelf_canvas_meta"])
          db.prepare(`DELETE FROM ${table} WHERE project_id=?`).run(id);
      });
    }),
  };
}

module.exports = { SHELF_INDEX_SCHEMA_VERSION, createShelfIndex };
