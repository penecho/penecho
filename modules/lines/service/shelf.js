"use strict";
// The list of files a project shows, and its numbers.
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../projects/format.js");
const { failure } = require("../../projects/store.js");
const { SOURCE:PICTURE_SOURCE, SLIDE_FILE } = require("../../projects/canvas-file.js");
const { buildFileDirIndex, shelfItemForFile } = require("../../projects/project-files.js");
const { buildBaseShelf, shelfViewFromState, normalizeShelfQuery } = require("../../projects/shelf-view.js");
const { SHELF_FILE_PATH, STATE_FRESH_MS, WARM_STATE_LRU, listSig, singleFlight } = require("./state-inputs.js");
const { labelTime } = require("./steps.js");

module.exports = class Shelf {
  constructor(source) {
    this.source = source;
    this.shelfIndex = source.index;
    this.shelfTimers = source.timers;
    this.inflightShelfRefresh = source.refreshes;
    this.inflightShelfPage = source.pages;
    this.canvasMetas = source.canvasMetas;
    this.referenceMemo = source.references;
    this.shelfEvents = new Map();
    this.shelfSnapshots = new Map();
    this.shelfPages = new Map();
    this.shelfHydrated = new Map();
    this.shelfChanges = new Map();
    this.shelfChangeGen = new Map();
  }
  written(id, named) {
    this.shelfChangeGen.set(id, (this.shelfChangeGen.get(id) || 0) + 1);
    if (!named) this.shelfSnapshots.delete(id);
  }
  shelfRevOf(project) {
    if (!project?.id) return "";
    const entry = this.source.current(project);
    return F.hashText(JSON.stringify([entry?.filesSig, entry?.facets, project.favoriteFiles || [],
      this.shelfChangeGen.get(project.id) || 0, this.source.generation(project)])).slice(0, 24);
  }
  noteShelfPath(project, rel) {
    // External top-level files only enter filesSig on the next state read.
    // Fence an in-flight shelf build without counting unrelated Work writes.
    this.shelfEvents.set(project.id, (this.shelfEvents.get(project.id) || 0) + 1);
    if (!this.shelfSnapshots.has(project.id)) return;
    let names = this.shelfChanges.get(project.id);
    if (!names) this.shelfChanges.set(project.id, names = new Set());
    names.add(rel);
    if (names.size > 256) {
      this.shelfChanges.delete(project.id);
      this.shelfSnapshots.delete(project.id);
    }
  }
  hydrateShelf(project) {
    const id = project.id;
    if (this.source.held() || this.source.closing() || this.shelfHydrated.has(id)) return;
    const refs = this.shelfIndex.loadFileRefs(id), canvases = this.shelfIndex.loadCanvasMetas(id);
    for (const [rel, row] of refs) if (!this.referenceMemo.has(id + "\0" + rel)) this.referenceMemo.set(id + "\0" + rel, row);
    for (const [rel, row] of canvases) if (!this.canvasMetas.has(this.source.canvasKey(project, rel))) this.canvasMetas.set(this.source.canvasKey(project, rel), row);
    this.shelfHydrated.set(id, { refs, canvases });
  }
  saveShelfMemos(project, files) {
    const id = project.id, saved = this.shelfHydrated.get(id);
    const update = (previous, memo, prefix, suffix, save) => {
      const removed = new Set(previous.keys()), changes = [];
      for (const f of files) {
        if (!f.path.endsWith(suffix)) continue;
        const row = memo.get(prefix + f.path);
        if (!row || row.mtime !== f.mtime || row.size !== f.size) continue;
        removed.delete(f.path);
        if (previous.get(f.path) !== row) changes.push({ relPath:f.path, ...row });
      }
      if (!changes.length && !removed.size) return;
      save(id, changes, [...removed]);
      for (const rel of removed) previous.delete(rel);
      for (const { relPath } of changes) previous.set(relPath, memo.get(prefix + relPath));
    };
    update(saved.refs, this.referenceMemo, id + "\0", ".md", this.shelfIndex.saveFileRefs);
    update(saved.canvases, this.canvasMetas, this.source.canvasKey(project, ""), ".penecho.json", this.shelfIndex.saveCanvasMetas);
  }
  publishShelf(project, entry, state, complete) {
    const id = project.id, base = buildBaseShelf(state);
    const meta = { shelfRev:this.shelfRevOf(project), stateRev:state.rev, filesSig:entry.filesSig,
      favoriteFiles:project.favoriteFiles || [], myCanvases:Boolean(project.myCanvases), canvasGroups:base.canvasGroups, complete };
    if (complete) this.saveShelfMemos(project, state.files);
    this.shelfIndex.replaceProject(id, { items:base.items, meta });
    this.shelfPages.delete(id);
    this.shelfSnapshots.set(id, { files:entry.files, facets:entry.facets, pictures:state.pictures,
      dirIndex:buildFileDirIndex(state.files), walks:this.source.walks(project) });
    this.shelfChanges.delete(id);
  }
  patchShelf(project, entry, meta) {
    const id = project.id, last = this.shelfSnapshots.get(id);
    if (!last || last.facets !== entry.facets) return false;
    const changed = this.shelfChanges.get(id) || new Set();
    if (last.files !== entry.files) {
      const previous = new Map(last.files.filter(f => SHELF_FILE_PATH.test(f.path)).map(f => [f.path, f]));
      for (const f of entry.files) {
        if (!SHELF_FILE_PATH.test(f.path)) continue;
        const old = previous.get(f.path);
        if (!old || old.size !== f.size || old.mtime !== f.mtime || old.gen !== f.gen) changed.add(f.path);
        previous.delete(f.path);
      }
      for (const rel of previous.keys()) changed.add(rel);
    }
    // Moving a directory, a deck, a page root or a canvas can affect other cards.
    if (!changed.size || changed.size > 32 || [...changed].some(rel => !rel.startsWith("files/") ||
      /(?:\.penecho\.json|\/index\.html?|\.webp)$/i.test(rel) || SLIDE_FILE.test(rel) || PICTURE_SOURCE.test(rel)
      || last.pictures.some(pic => pic.path === rel))) return false;
    const { lines, landed, backlog } = entry.state;
    const context = { dirIndex:last.dirIndex, pictures:last.pictures, lines:[...lines, ...landed, ...backlog],
      referencesPending:true, resultOf:s => this.source.stationResult(project, s), timeOf:s => s.endedAt || s.startedAt || labelTime(s.when) || 0 };
    const upsert = [], removePaths = [];
    for (const rel of changed) {
      let stat;
      try { stat = fs.statSync(this.source.resolve(project, rel)); }
      catch (error) { if (!["NOT_FOUND", "ENOENT"].includes(error.code)) return false; }
      if ((stat && !stat.isFile()) || last.dirIndex.has(rel)) return false;
      const dir = path.posix.dirname(rel), siblings = (last.dirIndex.get(dir) || []).filter(f => f.path !== rel);
      if (stat) {
        const file = { path:rel, size:stat.size, mtime:stat.mtimeMs };
        const item = shelfItemForFile(file, context);
        if (item) { delete item.group; upsert.push(item); }
        else removePaths.push(rel);
        siblings.push(file);
      } else removePaths.push(rel);
      last.dirIndex.set(dir, siblings);
    }
    this.shelfIndex.patchItems(id, { upsert, removePaths, metaPatch:{ ...meta, updatedAt:Date.now(), complete:0,
      filesSig:entry.filesSig, shelfRev:this.shelfRevOf(project), stateRev:entry.state.rev, favoriteFiles:project.favoriteFiles || [] } });
    this.shelfPages.delete(id);
    last.files = entry.files;
    this.shelfChanges.delete(id);
    return true;
  }
  refreshShelfAsync(project, { background = false, trailing = false } = {}) {
    const id = project.id;
    return singleFlight(this.inflightShelfRefresh, id, async () => {
      if (background) await new Promise(resolve => setTimeout(resolve, 100));
      for (let attempt = 0; !this.source.closing() && !this.source.held(); attempt++) {
        const events = this.shelfEvents.get(id);
        const entry = await this.source.load(project);
        const shelfRev = this.shelfRevOf(project);
        this.hydrateShelf(project);
        const whole = await this.source.whole(project, entry, STATE_FRESH_MS);
        if (this.source.closing() || this.source.held()) return;
        if (events === this.shelfEvents.get(id) && shelfRev === this.shelfRevOf(project)) {
          // A client may still be displaying the persisted page. Offline edits
          // have no watcher event to invalidate it on the next light poll.
          const persisted = entry.everyday && !this.shelfSnapshots.has(id) && this.shelfIndex.getMeta(id);
          if (persisted?.shelfRev === shelfRev && persisted.stateRev !== whole.state.rev) {
            this.shelfChangeGen.set(id, (this.shelfChangeGen.get(id) || 0) + 1);
          }
          this.publishShelf(project, entry, whole.state, 1);
          return { state:whole.state, shelfRev:this.shelfRevOf(project) };
        }
        if (!attempt) continue;
        // Never replace a newer patch with this older inventory. A trailing
        // flight starts after singleFlight releases its slot and cannot chain.
        if (!trailing) setImmediate(() => this.backgroundShelf(project, true));
        return { state:whole.state, shelfRev, warming:true };
      }
    });
  }
  backgroundShelf(project, trailing = false) {
    if (this.source.closing() || this.source.held() || this.inflightShelfRefresh.has(project.id)) return;
    this.refreshShelfAsync(project, { background:true, trailing }).catch(error => {
      if (!this.source.closing() && error.code !== "FOLDER_MISSING") console.warn("Shelf refresh failed", error.message);
    });
  }
  scheduleShelfWarmup(project) {
    const id = project.id;
    if (this.source.closing() || this.source.held() || this.shelfTimers.has(id) || this.shelfIndex.getMeta(id)) return;
    const timer = setTimeout(() => {
      this.shelfTimers.delete(id);
      if (this.source.closing() || this.source.held() || this.inflightShelfPage.has(id)) return;
      if (!this.source.current(project)?.everyday) return this.backgroundShelf(project);
      // Prepare the same first page the user will ask for. Starting the full
      // reference scan first competes with the cold click for disk and CPU.
      this.shelfView(project, { limit:120 }).catch(error => {
        if (!this.source.closing() && error.code !== "FOLDER_MISSING") console.warn("Shelf warmup failed", error.message);
      });
    // Start the cheap projection while the client parses its initial state.
    // Full enrichment still waits for the first page and its background delay.
    }, this.source.current(project)?.everyday ? 25 : 150);
    timer.unref();
    this.shelfTimers.set(id, timer);
  }
  async provisionalShelf(project, entry) {
    const listed = this.source.listed(project.docsPath, "whole", STATE_FRESH_MS);
    const files = await this.source.list(project, { listed, everydayFiles:entry.files });
    if (listed && entry.whole?.sig === listSig(listed) && entry.whole.linedRev === entry.state.rev) return entry.whole.state;
    const base = entry.state;
    const nested = rel => /^(?:archive\/)?files\/[^/]+\/[^/]+\//.test(rel);
    const extra = listed ? files.filter(f => nested(f.path)) : files;
    if (!extra.length) return base;
    // The everyday projection includes linked nested files. Replace them
    // with their actual directory inventory, including page/deck companions.
    // An ancestor index page can hide its entire subtree.
    const indexes = base.files.filter(f => /^files\/[^/]+\/index\.html?$/i.test(f.path));
    const paths = new Set(extra.map(f => f.path));
    for (const f of base.files) if (nested(f.path) && !paths.has(f.path)) extra.push(f);
    const added = (await this.source.build(project, [...indexes, ...extra], { lined:entry, pending:true })).state;
    return { ...base, files:[...base.files.filter(f => !nested(f.path)), ...added.files.filter(f => nested(f.path))],
      pictures:[...base.pictures.filter(c => !nested(c.source)), ...added.pictures] };
  }
  indexedShelfPage(project, query, meta) {
    const id = project.id, shelfRev = meta.shelfRev, last = this.shelfSnapshots.get(id);
    const key = JSON.stringify([shelfRev, meta.stateRev, meta.complete, meta.updatedAt, normalizeShelfQuery(query)]);
    const cached = this.shelfPages.get(id);
    const page = cached?.key === key ? cached.value
      : this.shelfIndex.queryShelf(id, query, { shelfRev, warming:!meta.complete });
    if (cached?.key !== key) {
      if (this.shelfPages.size >= WARM_STATE_LRU) this.shelfPages.delete(this.shelfPages.keys().next().value);
      this.shelfPages.set(id, { key, value:page });
    }
    if (!meta.complete || (last && last.walks !== this.source.walks(project))) this.backgroundShelf(project);
    return page;
  }
  async shelfView(project, query = {}) {
    if (this.source.held()) throw failure("FOLDERS_HELD", "Project folders are held.", 423);
    const id = project.id, needsRefs = query.filter === "unused" || Boolean(query.usage);
    clearTimeout(this.shelfTimers.get(id));
    this.shelfTimers.delete(id);
    for (let attempt = 0; ; attempt++) {
      const events = this.shelfEvents.get(id);
      const entry = await this.source.load(project);
      if (this.source.closing()) throw failure("CLOSING", "PenEcho is shutting down.", 503);
      this.hydrateShelf(project);
      const shelfRev = this.shelfRevOf(project), meta = this.shelfIndex.getMeta(id);
      const valid = meta && meta.shelfRev === shelfRev && meta.filesSig === entry.filesSig;
      // A persisted everyday signature omits nested files. On first use
      // after restart, serve it only as warming until this process has
      // checked the whole inventory. Reference filters wait for that check.
      // The project may also have shrunk below the everyday threshold
      // while closed. Its current small state already has the full list.
      const revalidate = !this.shelfSnapshots.has(id);
      if (valid && (revalidate ? entry.everyday && !needsRefs : meta.complete || !needsRefs)) {
        return this.indexedShelfPage(project, query, revalidate ? { ...meta, complete:0 } : meta);
      }
      if (!entry.everyday || needsRefs) {
        const result = await this.refreshShelfAsync(project);
        if (!result) throw failure("CLOSING", "PenEcho is shutting down.", 503);
        return shelfViewFromState(result.state, query, { shelfRev:result.shelfRev, warming:result.warming });
      }
      if (meta && events === this.shelfEvents.get(id) && this.patchShelf(project, entry, meta)) {
        return this.indexedShelfPage(project, query, this.shelfIndex.getMeta(id));
      }
      const built = await singleFlight(this.inflightShelfPage, id, async () => {
        const state = await this.provisionalShelf(project, entry);
        if (this.source.closing() || this.source.held()) return;
        if (events === this.shelfEvents.get(id) && shelfRev === this.shelfRevOf(project)) {
          const current = this.shelfIndex.getMeta(id);
          if (!current?.complete || current.shelfRev !== shelfRev) this.publishShelf(project, entry, state, 0);
        }
        return { state, shelfRev };
      });
      if (!built || this.source.closing()) throw failure("CLOSING", "PenEcho is shutting down.", 503);
      const current = this.shelfIndex.getMeta(id);
      if (current && current.shelfRev === this.shelfRevOf(project)) return this.indexedShelfPage(project, query, current);
      if (!attempt) continue;
      this.backgroundShelf(project, true);
      return shelfViewFromState(built.state, query, { shelfRev:built.shelfRev, warming:true });
    }
  }
};
