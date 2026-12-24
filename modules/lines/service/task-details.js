"use strict";
// Task detail and file reads share only a snapshot and read operations. The
// targeted path never asks for another Task unless it needs a legacy lookup.
const { fileOwner } = require("../../projects/light-state.js");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const { failure } = require("../../../packages/platform/failure.js");
const { LINKED } = require("./state-inputs.js");
const { filesForLine, findFile } = require("./detail-files.js");

module.exports = class TaskDetails {
  constructor(source) {
    this.source = source;
    this.folders = new Map();
  }
  nested(project, line) {
    const id = `${project.id}/${line.slug}`;
    const version = this.source.folderVersion(project, line.slug);
    const previous = this.folders.get(id);
    if (version != null && previous?.version === version && previous.archived === line.archived) return previous.files;
    const files = this.source.nested(project, line.slug);
    if (version == null) this.folders.delete(id);
    else {
      this.folders.set(id, { version, archived:line.archived, files });
      if (this.folders.size > 200) this.folders.delete(this.folders.keys().next().value);
    }
    return files;
  }
  currentFile(project, path, old) {
    const stat = this.source.stat(project, path);
    if (!stat) return null;
    return old?.mtime === stat.mtimeMs && old.size === stat.size ? old : { path, size:stat.size, mtime:stat.mtimeMs };
  }
  // Generated slugs are safe direct lookups. Keep short codes and legacy names
  // on the ordered lookup path. Never revive a Task with a deletion record.
  taskBySlug(project, slug) {
    if (typeof slug !== "string" || !/^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u.test(slug) || slug !== slug.toLowerCase() || this.source.deleted(project, slug)) return null;
    return this.buildSingleLineFast(project, slug, { detailsOnly:true })?.line || null;
  }
  buildSingleLineFast(project, slug, { detailsOnly = false } = {}) {
    if (!project || !slug || slug.includes("/") || slug.includes("\\")) return null;
    this.source.check(project);
    const activeRel = L.linePath(slug);
    const archivedRel = `${L.ARCHIVE}/${activeRel}`;
    let rel = activeRel;
    let fileEntry = this.source.read(project, activeRel);
    if (!fileEntry?.text) {
      rel = archivedRel;
      fileEntry = this.source.read(project, archivedRel);
    }
    if (!fileEntry?.text) return null;
    const doc = fileEntry.doc || F.parseLine(fileEntry.text);
    if (!doc?.isLine) return null;
    const topic = { slug, title:doc.title || slug, doc, text:fileEntry.text, hash:fileEntry.hash, path:rel, mtime:fileEntry.mtime };
    const cached = this.source.cached(project) || null;
    const line = this.source.build(project, topic, cached);
    if (detailsOnly) return { line, cached };
    const prevLine = cached?.state ? this.source.row(cached.state, slug) : null;
    line.removed = Array.isArray(prevLine?.removed) ? prevLine.removed : [];
    if (cached?.state?.pictures?.length && line.pictures?.length) {
      const picsByPath = this.source.pictures(cached.state);
      for (const pic of line.pictures) {
        const hit = pic?.path ? picsByPath?.get(pic.path) : null;
        if (hit?.source && !pic.source) pic.source = hit.source;
      }
    }
    return { line, cached };
  }
  async openLineView(project, slug, { fast = false } = {}) {
    let entry = null;
    let l = null;
    let fastBuilt = false;
    if (fast) {
      const built = this.buildSingleLineFast(project, slug);
      if (built?.line) {
        l = built.line;
        entry = built.cached;
        fastBuilt = true;
      }
    }
    if (!l) {
      entry = await this.source.current(project);
      l = entry?.state ? this.source.row(entry.state, slug) : null;
    }
    if (!l) throw failure("NOT_FOUND", "Task not found.", 404);
    let stationsChanged = false;
    const stations = Array.isArray(l.stations) ? l.stations.map(st => {
      if (!st?.detail || st.fullOut) return st;
      const full = this.source.result(project, st);
      if (!full) return st;
      stationsChanged = true;
      return { ...st, fullOut:full };
    }) : l.stations;
    const line = stationsChanged ? { ...l, stations } : l;
    const lineFiles = [], had = new Set();
    const addFile = file => {
      if (!file?.path || had.has(file.path)) return;
      had.add(file.path);
      lineFiles.push(file);
    };
    const listed = filesForLine(entry?.state?.files, l);
    if (fastBuilt && (!entry?.state || !this.source.clean(project, entry))) {
      // A dirty snapshot can miss a new attachment or still name a removed
      // one. Check just this Task's folders and the links it explicitly names.
      const owned = new Map(this.source.owned(project, l.slug).map(f => [f.path, f]));
      for (const file of listed) {
        if (fileOwner(file) !== l.slug) addFile(this.currentFile(project, file.path, file));
        else {
          const hit = owned.get(file.path);
          if (hit) addFile(hit.mtime === file.mtime && hit.size === file.size ? file : hit);
        }
      }
      for (const file of owned.values()) addFile(file);
    } else {
      for (const file of listed) addFile(file);
      if (entry?.everyday && l.slug) for (const file of this.nested(project, l)) addFile(file);
    }
    const lifecycle = this.source.lifecycle(project, line);
    return { rev:fastBuilt ? "" : (entry?.state?.rev || ""), line, lineFiles, lifecycle, ...(fastBuilt ? { fast:true } : {}) };
  }
  lookupFiles(project, paths = []) {
    if (!Array.isArray(paths) || !paths.length) return { files:[] };
    const cached = this.source.cached(project);
    const cachedFiles = cached?.state?.files, clean = cachedFiles && this.source.clean(project, cached);
    const seen = new Set(), files = [];
    for (const raw of paths) {
      if (seen.size >= 200) break;
      if (typeof raw !== "string") continue;
      const rel = raw.trim().replace(/^\.\//, "");
      if (!rel || rel.length > 500 || seen.has(rel)) continue;
      if (/^[a-z][a-z0-9+.-]*:/i.test(rel) || rel.startsWith("/") || rel.includes("\\") || /(?:^|\/)\.\.(?:\/|$)/.test(rel)) continue;
      if (!/^(?:files|docs|topics|lines|works|archive)\//.test(rel)) continue;
      seen.add(rel);
      const hit = findFile(cachedFiles, rel);
      const file = clean && hit ? hit : this.currentFile(project, rel, hit);
      if (file) files.push(file);
    }
    return { files };
  }
  withStationResults(project, shaped, open) {
    const every = open === "*", wanted = every ? null : new Set(open);
    if (!every && !wanted.size) return shaped;
    const enrichLine = l => {
      if (!l || l.light || (!every && !(wanted.has(l.id) || wanted.has(l.slug))) || !Array.isArray(l.stations) || !l.stations.length) return l;
      let changed = false;
      const stations = l.stations.map(st => {
        if (!st?.detail || st.fullOut) return st;
        const full = this.source.result(project, st);
        if (!full) return st;
        changed = true;
        return { ...st, fullOut:full };
      });
      return changed ? { ...l, stations } : l;
    };
    const mapList = list => {
      if (!Array.isArray(list)) return list;
      let changed = false;
      const next = list.map(l => { const out = enrichLine(l); if (out !== l) changed = true; return out; });
      return changed ? next : list;
    };
    const lines = mapList(shaped.lines), landed = mapList(shaped.landed), backlog = mapList(shaped.backlog);
    if (lines === shaped.lines && landed === shaped.landed && backlog === shaped.backlog) return shaped;
    return { ...shaped, lines, landed, backlog };
  }
  withLinkedLineFiles(fullState, shaped, open) {
    const wanted = new Set(open), list = shaped.lineFiles || [], had = new Set(list.map(f => f.path)), extraPaths = new Set();
    for (const l of [...fullState.lines, ...fullState.landed, ...fullState.backlog]) {
      if (!(wanted.has(l.id) || wanted.has(l.slug))) continue;
      for (const f of LINKED.get(l) || []) if (f?.path && !had.has(f.path)) extraPaths.add(f.path);
    }
    if (!extraPaths.size) return shaped;
    const more = [];
    for (const f of fullState.files || []) if (extraPaths.has(f.path) && !had.has(f.path)) { had.add(f.path); more.push(f); }
    return more.length ? { ...shaped, lineFiles:[...list, ...more] } : shaped;
  }
  withLineFolders(project, shaped, open) {
    const wanted = new Set(open), list = shaped.lineFiles || shaped.files || [], had = new Set(list.map(f => f.path)), more = [];
    for (const l of [...shaped.lines, ...shaped.landed, ...shaped.backlog]) {
      if (!(wanted.has(l.id) || wanted.has(l.slug)) || !l.slug) continue;
      for (const f of this.nested(project, l)) if (!had.has(f.path)) { had.add(f.path); more.push(f); }
    }
    if (!more.length) return shaped;
    return shaped.lineFiles ? { ...shaped, lineFiles:[...list, ...more] } : { ...shaped, files:[...list, ...more] };
  }
};
