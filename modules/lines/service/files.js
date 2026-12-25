"use strict";
// A project's files, and taking a Line to another project with everything it holds.
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const path = require("node:path");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const { failure, writeAtomic, safeName, clip, MY_CANVASES_ID, QUICK_LINES_ID } = require("../../projects/store.js");
const ProjectDocs = require("../../projects/project-docs.js");
const { rekeySources } = require("../../projects/canvas-file.js");
const { partsOf } = require("../../projects/project-files.js");
const { deletedPreview } = require("../../projects/deleted-preview.js");
const { CANVAS_TRASH, FILE_TRASH, KEEP_DELETED_MS, OWN_CANVAS, REMOVED, cleanTitle, pictureOf } = require("./names.js");

module.exports = class Files {
  // ---------- Files on the Canvases & files page (N3) ----------
  // A file the page shows, as the state has it. A Canvas has its own routes; this is for every other kind.
  shownFile(project, relative) {
    const rel = path.posix.normalize(String(relative || ""));
    if (!rel.startsWith("files/") || rel.split("/").includes("..") || /\.penecho\.json$/.test(rel)) throw failure("BAD_PATH", "That is not a file of this project.");
    const state = this.wholeStateOf(project), entry = state.files.find(f => f.path === rel);
    if (!entry?.kind) throw failure("NOT_FOUND", "That file is not in the folder any more.", 404);
    return { rel, entry, parts:partsOf(rel, new Set(state.files.map(f => f.path)), Boolean(entry.folder)) };
  }
  // Every link in the project's Lines, Works and Topics that points at `from` (a file, or a folder and what is in it) is made to point at `to`.
  relink(project, from, to) {
    const moved = rel => (rel === from ? to : rel.startsWith(`${from}/`) ? to + rel.slice(from.length) : "");
    for (const f of this.store.walk(project)) {
      if (!/^(?:lines|works|topics)\/.+\.md$/.test(f.path) && f.path !== L.UNDERSTANDING) continue;
      let text; try { text = this.store.readText(project, f.path).text; } catch { continue; }
      if (!text.includes(path.posix.basename(from))) continue;
      const dir = path.posix.dirname(f.path);
      const next = text.replace(/(!?\[[^\]\n]*\]\()([^)\n]+)(\))/g, (all, open, href, close) => {
        if (/^[a-z]+:/i.test(href) || href.startsWith("#")) return all;
        let plain = href; try { plain = decodeURI(href); } catch { /* As written. */ }
        const target = moved(path.posix.normalize(path.posix.join(dir, plain)));
        // Written as PenEcho writes a picture's link, so the lines still find it.
        return target ? `${open}${path.posix.relative(dir, target)}${close}` : all;
      });
      if (next !== text) { this.store.writeText(project, f.path, next); this.markSeenIfTopic(project, f.path); }
    }
  }
  // A new name for a file, its extension kept. A picture's .webp copy and the links to it in the lines follow; a page folder is renamed whole.
  async renameFile(project, { path:relative, name } = {}) {
    const { rel, parts } = this.shownFile(project, relative), from = parts.folder || rel, ext = parts.folder ? "" : path.posix.extname(from);
    let stem = safeName(String(name || "").trim(), "");
    if (ext && stem.toLowerCase().endsWith(ext.toLowerCase())) stem = stem.slice(0, -ext.length).trim();
    if (!stem) throw failure("BAD_TITLE", "Give it a name.");
    const to = `${path.posix.dirname(from)}/${stem}${ext}`;
    if (to === from) return { ok:true, path:rel };
    const pairs = parts.files.map(file => [file, file === from ? to : `${path.posix.dirname(file)}/${stem}${path.posix.extname(file)}`]);
    if (pairs.some(([, next]) => fs.existsSync(this.store.resolve(project, next, { forWrite:true })))) throw failure("CONFLICT", "Something in that folder already has that name.", 409);
    this.changed(project);
    for (const [file, next] of pairs) { fs.renameSync(this.store.resolve(project, file), this.store.resolve(project, next, { forWrite:true })); this.relink(project, file, next); }
    const renamed = parts.folder ? `${to}/${path.posix.basename(rel)}` : to;
    this.store.moveFavorite(project, rel, renamed);
    this.sync(project);
    return { ok:true, path:renamed };
  }
  // A file you delete goes to the project's Trash (.trash/files) with its .webp copy, and a picture leaves the lines that showed it. Undo brings all of it back.
  async deleteFile(project, { path:relative } = {}) {
    const { rel, parts } = this.shownFile(project, relative), id = randomBytes(6).toString("hex");
    const dir = this.store.resolve(project, `${FILE_TRASH}/${id}`, { forWrite:true });
    fs.mkdirSync(dir, { recursive:true });
    const links = parts.folder ? [] : parts.files.filter(file => /\.(png|jpe?g|gif|webp|svg)$/i.test(file)).flatMap(file => this.unlinkPicture(project, file, { restorable:true }));
    const files = parts.files.map((from, i) => ({ from, name:`${i}-${path.posix.basename(from)}` }));
    fs.writeFileSync(path.join(dir, "file.json"), JSON.stringify({ v:1, id, title:parts.folder ? path.posix.basename(parts.folder) : path.posix.basename(rel), path:rel, deletedAt:Date.now(), files, links }, null, 2));
    this.changed(project);
    for (const file of files) fs.renameSync(this.store.resolve(project, file.from), path.join(dir, file.name));
    this.sync(project);
    return { ok:true, removed:id };
  }
  async restoreFile(project, { removed } = {}) {
    const id = String(removed || ""), gone = () => failure("NOT_FOUND", "That file is not in the Trash any more.", 404);
    if (!/^[a-f0-9]{12}$/.test(id)) throw gone();
    let dir = "", rec = null;
    try { dir = this.store.resolve(project, `${FILE_TRASH}/${id}`); rec = JSON.parse(fs.readFileSync(path.join(dir, "file.json"), "utf8")); } catch { throw gone(); }
    const files = (Array.isArray(rec?.files) ? rec.files : []).filter(f => typeof f?.from === "string" && (f.from.startsWith("files/") || ProjectDocs.isDocPath(f.from)) && !f.from.split("/").includes("..") && typeof f.name === "string" && path.basename(f.name) === f.name && fs.existsSync(path.join(dir, f.name)));
    if (!files.length) throw gone();
    const targets = files.map(f => this.store.resolve(project, f.from, { forWrite:true }));
    if (targets.some(file => fs.existsSync(file))) throw failure("CONFLICT", "Something else is where this file was. Move that away first.", 409);
    this.changed(project);
    files.forEach((f, i) => { fs.mkdirSync(path.dirname(targets[i]), { recursive:true }); fs.renameSync(path.join(dir, f.name), targets[i]); });
    fs.rmSync(dir, { recursive:true, force:true });
    this.relinkPicture(project, rec.links);
    this.sync(project);
    return { ok:true, path:String(rec.path || files[0].from) };
  }
  // Files deleted in the last week, for the Deleted page. Older ones are gone for good.
  deletedFiles(project) {
    let dir = "", ids = [];
    try { dir = this.store.resolve(project, FILE_TRASH); ids = fs.readdirSync(dir); } catch { return []; }
    const out = [];
    for (const id of ids) {
      if (!/^[a-f0-9]{12}$/.test(id)) continue;
      try {
        const rec = JSON.parse(fs.readFileSync(path.join(dir, id, "file.json"), "utf8")), deletedAt = Number(rec.deletedAt) || 0;
        if (deletedAt < Date.now() - KEEP_DELETED_MS) { fs.rmSync(path.join(dir, id), { recursive:true, force:true }); continue; }
        out.push({ removed:id, title:clip(rec.title, 160) || "File", path:String(rec.path || ""), deletedAt, goneAt:deletedAt + KEEP_DELETED_MS, ...deletedPreview(this.store, project, "files", id, rec) });
      } catch { /* A folder someone changed by hand is left alone. */ }
    }
    return out.sort((a, b) => b.deletedAt - a.deletedAt);
  }
  // Canvases deleted in the last week. Older ones are gone for good, as deleted lines are.
  deletedCanvases(project) {
    let dir = "", ids = [];
    try { dir = this.store.resolve(project, CANVAS_TRASH); ids = fs.readdirSync(dir); } catch { return []; }
    const out = [];
    for (const id of ids) {
      if (!/^[a-f0-9]{12}$/.test(id)) continue;
      try {
        const rec = JSON.parse(fs.readFileSync(path.join(dir, id, "canvas.json"), "utf8")), deletedAt = Number(rec.deletedAt) || 0;
        if (deletedAt < Date.now() - KEEP_DELETED_MS) { fs.rmSync(path.join(dir, id), { recursive:true, force:true }); continue; }
        out.push({ removed:id, title:clip(rec.title, 160) || path.basename(String(rec.source), ".penecho.json"), source:String(rec.source), deletedAt, goneAt:deletedAt + KEEP_DELETED_MS, steps:(rec.links || []).filter(link => link.removed).map(link => `${link.slug}:${link.removed}`), ...deletedPreview(this.store, project, "canvases", id, rec) });
      } catch { /* A folder someone changed by hand is left alone. */ }
    }
    return out.sort((a, b) => b.deletedAt - a.deletedAt);
  }
  // A Canvas leaves the line it is on and becomes a Canvas of its own, in a folder of its own, with the files it was drawn from.
  // The line keeps everything else. A line left with nothing on it goes to Deleted.
  async looseCanvas(project, { path:relative } = {}) {
    const source = this.checkSource(relative), picture = pictureOf(source), own = OWN_CANVAS.exec(source), folder = (/^files\/([^/]+)\/[^/]+$/.exec(source) || [])[1] || "";
    if (!this.store.exists(project, source)) throw failure("NOT_FOUND", "That Canvas is not in the folder any more.", 404);
    if (this.canvasBusy(project, source)) throw failure("BUSY", "This Canvas is being saved. Try again in a moment.", 409);
    const shown = this.linesShowing(project, picture).map(t => t.slug);
    if (!shown.length && !(folder && this.isLine(project, folder))) return { ok:true, slug:own?.[1] || "", source, picture, moved:false, linesDeleted:[] };
    return this.withCanvas(project, source, () => {
      const bundle = this.readBundle(project, source);
      if (!bundle) throw failure("BAD_CANVAS", "That Canvas file could not be read, so it stays where it is.");
      const title = this.canvasTitle(project, source) || "Canvas", slug = this.freeSlug(project, F.slugify(title, "canvas")), from = source.replace(/\.penecho\.json$/, ""), to = `files/${slug}/canvas`;
      const carried = [picture, ...this.sourceFiles(project, source)].filter(rel => this.store.exists(project, rel)).map(rel => [rel, `${to}${rel.slice(from.length)}`]);
      if (!cleanTitle(bundle.name)) bundle.name = title;
      // The new copy is whole before anything is taken away.
      fs.mkdirSync(this.store.resolve(project, `files/${slug}`, { forWrite:true }), { recursive:true });
      this.store.writeBytes(project, `${to}.penecho.json`, JSON.stringify(rekeySources(bundle, from, to, this.plusNames(project, source))));
      this.changed(project);
      for (const [was, now] of carried) fs.copyFileSync(this.store.resolve(project, was), this.store.resolve(project, now, { forWrite:true }));
      this.unlinkPicture(project, picture);
      for (const note of this.store.scan(project).notes) {
        const md = this.store.readText(project, note.path).text, next = md.split(`](../${picture})`).join(`](../${to}.png)`);
        if (next !== md) this.store.writeText(project, note.path, next, { history:true });
      }
      for (const rel of [source, ...carried.map(pair => pair[0])]) fs.rmSync(this.store.resolve(project, rel), { force:true });
      this.canvasMoved.set(this.canvasKey(project, source), { project:project.id, path:`${to}.penecho.json`, id:typeof bundle.id === "string" ? bundle.id : "" });
      const linesDeleted = [];
      for (const line of shown) {
        if (!this.isLine(project, line) || F.parseLine(this.readDoc(project, line)).steps.length || this.runs.has(this.key(project, line))) continue;
        try { this.store.deleteTopic(project, line, { baseHash:this.store.readText(project, L.linePath(line)).hash }); linesDeleted.push(line); } catch { /* An empty line that stays is no harm. */ }
      }
      this.sync(project);
      return { ok:true, slug, source:`${to}.penecho.json`, picture:`${to}.png`, moved:true, linesDeleted };
    });
  }
  // A line goes to another project whole: its Markdown file, its work details and its files folder, with what PenEcho remembers of it.
  // A Canvas that is on no line yet goes the same way. Everything is copied first, and only then taken away from here.
  async moveLine(project, slug, options = {}) {
    const records = Object.values(this.conversations.records).filter(r => r.projectId === project.id && r.slug === slug);
    const release = this.conversations.shared.holdRecords(project, records);
    try { return await this.moveLineOwned(project, slug, options); } finally { release(); }
  }
  async moveLineOwned(project, slug, { to } = {}) {
    const target = to === MY_CANVASES_ID ? this.store.myCanvases() : to === QUICK_LINES_ID ? this.store.quickLines() : this.store.get(String(to || ""));
    if (target.id === project.id) throw failure("SAME_PROJECT", "It is already in this project.");
    if (!slug || /[\\/\0]/.test(slug) || slug.startsWith(".")) throw failure("BAD_PATH", "That Task does not exist.");
    if (!fs.existsSync(target.docsPath)) throw failure("FOLDER_MISSING", `PenEcho cannot find that project's docs folder at ${target.docsPath}.`, 410);
    const line = this.isLine(project, slug), key = this.key(project, slug), isDir = rel => { try { return fs.statSync(this.store.full(project, rel)).isDirectory(); } catch { return false; } };
    if (!line && !this.store.exists(project, `files/${slug}/canvas.penecho.json`)) throw failure("NOT_FOUND", "That Task is not in this project any more.", 404);
    const records = line ? Object.values(this.conversations.records).filter(r => r.projectId === project.id && r.slug === slug) : [];
    if (line) {
      const front = F.parseLine(this.readDoc(project, slug)).front;
      if (this.heldWorks(project, slug).length || this.orphansOf(project, slug).length || this.live.get(key)?.size || records.some(r => (r.active || r.turnOpen) && this.conversations.isActive(r))) throw failure("BUSY", "This Task is still running. Wait for its agents to finish before moving it.", 409);
      if (front.branch || front["new branch from"]) throw failure("HAS_BRANCH", "This Task has a branch of its own in this project's code, so it stays in this project.", 409);
    }
    const canvases = this.store.walk(project).filter(f => f.path.startsWith(`files/${slug}/`) && f.path.endsWith(".penecho.json")).map(f => f.path), canvasIds = new Map(canvases.map(file => [file, this.metaOf(project, file).id]));
    if (canvases.some(file => this.canvasBusy(project, file))) throw failure("BUSY", "A Canvas on this Task is being saved. Try again in a moment.", 409);
    const next = this.freeSlug(target, slug), renamed = next !== slug, into = rel => this.store.resolve(target, rel, { forWrite:true }), made = [];
    // The destination is recorded before the copy starts, so a copy that fails half way is taken back whole (review finding 12).
    const copy = rel => { const dest = into(rel.replace(/^(files|works)\/[^/]+/, `$1/${next}`)); if (fs.existsSync(dest)) throw failure("CONFLICT", "Something is already there.", 409); made.push(dest); fs.cpSync(this.store.full(project, rel), dest, { recursive:true, errorOnExist:true, force:false, preserveTimestamps:true }); };
    try {
      if (isDir(`files/${slug}`)) copy(`files/${slug}`);
      if (isDir(L.worksDir(slug))) copy(L.worksDir(slug));
      if (line) {
        const md = this.readDoc(project, slug), was = F.parseLine(md).front.id || "";
        const moved = F.setFront(md, { id:this.store.nextId(target), "moved from":`${was ? `${was} in ` : ""}${project.name}`, code:target.codePaths[0] || null, base:null, git:target.codePaths.length ? "no" : null });
        const file = into(L.linePath(next));
        writeAtomic(file, renamed ? moved.split(`files/${slug}/`).join(`files/${next}/`).split(`works/${slug}/`).join(`works/${next}/`).split(`](${slug}/`).join(`](${next}/`) : moved);
        made.push(file);
      }
      if (renamed) {
        // Under a new name its links and its Widgets' ids follow.
        if (isDir(L.worksDir(slug))) for (const name of fs.readdirSync(into(L.worksDir(next)))) {
          if (!name.endsWith(".md")) continue;
          const file = path.join(into(L.worksDir(next)), name), md = fs.readFileSync(file, "utf8");
          fs.writeFileSync(file, md.split(`lines/${slug}.md`).join(`lines/${next}.md`).split(`../${slug}.md`).join(`../${next}.md`).split(`files/${slug}/`).join(`files/${next}/`));
        }
        for (const rel of canvases) {
          const there = rel.replace(`files/${slug}/`, `files/${next}/`), bundle = this.readBundle(target, there);
          if (bundle) this.store.writeBytes(target, there, JSON.stringify(rekeySources(bundle, rel.replace(/\.penecho\.json$/, ""), there.replace(/\.penecho\.json$/, ""), this.plusNames(target, there))));
        }
      }
    } catch (error) {
      for (const file of made) { try { fs.rmSync(file, { recursive:true, force:true }); } catch { /* Left for the person to clear. */ } }
      this.changed(target);
      throw failure("MOVE_FAILED", `The Task could not be copied to ${target.name}, so nothing was moved.`, 500);
    }
    // The copy is whole: it leaves this project now, before anything else can fail and leave it in both (review finding 12).
    let warning = "";
    try {
      for (const rel of [...(line ? [L.linePath(slug)] : []), L.worksDir(slug), L.filesDir(slug)]) {
        const file = this.store.full(project, rel);
        if (rel.endsWith(".md") || isDir(rel)) { try { fs.rmSync(file, { recursive:true, force:true }); this.store.cache.delete(file); } catch { warning = `It is in ${target.name} now, but its old copy could not be removed from ${project.name}.`; } }
      }
      for (const rel of canvases) this.canvasMoved.set(this.canvasKey(project, rel), { project:target.id, path:rel.replace(`files/${slug}/`, `files/${next}/`), id:canvasIds.get(rel) });
      try { this.carryLine(project, target, slug, next, key, records, into); }
      catch { warning ||= `It is in ${target.name} now; some of what PenEcho kept about it (its activity or conversations) stayed behind.`; }
      if (line) this.markSeen(target, next);
    } finally { this.changed(project); this.changed(target); }
    this.sync(project); this.sync(target);
    return { ok:true, project:target.id, slug:next, ...(warning ? { warning } : {}) };
  }
  // A copy of a line, in another project, that goes its own way: its Markdown file, its work details, its files and Canvases, and
  // what its agents did. The line here keeps its branch and its agents' conversations, so a line with a branch can be copied too.
  async copyLine(project, slug, { to } = {}) {
    const target = to === MY_CANVASES_ID ? this.store.myCanvases() : to === QUICK_LINES_ID ? this.store.quickLines() : this.store.get(String(to || ""));
    if (target.id === project.id) throw failure("SAME_PROJECT", "It is already in this project.");
    if (!slug || /[\\/\0]/.test(slug) || slug.startsWith(".")) throw failure("BAD_PATH", "That Task does not exist.");
    if (!fs.existsSync(target.docsPath)) throw failure("FOLDER_MISSING", `PenEcho cannot find that project's docs folder at ${target.docsPath}.`, 410);
    if (!this.isLine(project, slug)) throw failure("NOT_FOUND", "That Task is not in this project any more.", 404);
    const key = this.key(project, slug), isDir = rel => { try { return fs.statSync(this.store.full(project, rel)).isDirectory(); } catch { return false; } };
    const records = Object.values(this.conversations.records).filter(r => r.projectId === project.id && r.slug === slug);
    if (this.heldWorks(project, slug).length || this.orphansOf(project, slug).length || this.live.get(key)?.size || records.some(r => (r.active || r.turnOpen) && this.conversations.isActive(r))) throw failure("BUSY", "This Task is still running. Wait for its agents to finish before copying it.", 409);
    const canvases = this.store.walk(project).filter(f => f.path.startsWith(`files/${slug}/`) && f.path.endsWith(".penecho.json")).map(f => f.path);
    if (canvases.some(file => this.canvasBusy(project, file))) throw failure("BUSY", "A Canvas on this Task is being saved. Try again in a moment.", 409);
    const next = this.freeSlug(target, slug), renamed = next !== slug, into = rel => this.store.resolve(target, rel, { forWrite:true }), made = [];
    const copy = rel => { const dest = into(rel.replace(/^(files|works)\/[^/]+/, `$1/${next}`)); if (fs.existsSync(dest)) throw failure("CONFLICT", "Something is already there.", 409); made.push(dest); fs.cpSync(this.store.full(project, rel), dest, { recursive:true, errorOnExist:true, force:false, preserveTimestamps:true }); };
    const relink = text => renamed ? text.split(`lines/${slug}.md`).join(`lines/${next}.md`).split(`../${slug}.md`).join(`../${next}.md`).split(`files/${slug}/`).join(`files/${next}/`).split(`works/${slug}/`).join(`works/${next}/`).split(`](${slug}/`).join(`](${next}/`) : text;
    try {
      if (isDir(`files/${slug}`)) copy(`files/${slug}`);
      if (isDir(L.worksDir(slug))) copy(L.worksDir(slug));
      const md = this.readDoc(project, slug), was = F.parseLine(md).front.id || "";
      // Its branch, its place under an orchestrator and what ties it to a request or an imported session all stay with the line here.
      const copied = F.setFront(md, {
        id:this.store.nextId(target), "copied from":`${was ? `${was} in ` : ""}${project.name}`, code:target.codePaths[0] || null, base:null, git:target.codePaths.length ? "no" : null,
        branch:null, "new branch from":null, "orchestrated by":null, "orchestrated by slug":null, "orchestrator request":null, "request fingerprint":null, "import session":null, "attached browser":null, pinned:null, schedule:null, "schedule name":null, "schedule run":null, "schedule trigger":null, "schedule linked":null,
      });
      const file = into(L.linePath(next));
      if (fs.existsSync(file)) throw failure("CONFLICT", "Something is already there.", 409);
      writeAtomic(file, relink(copied));
      made.push(file);
      if (renamed && isDir(L.worksDir(slug))) for (const name of fs.readdirSync(into(L.worksDir(next)))) {
        if (!name.endsWith(".md")) continue;
        const work = path.join(into(L.worksDir(next)), name);
        fs.writeFileSync(work, relink(fs.readFileSync(work, "utf8")));
      }
      // Each copied Canvas is a Canvas of its own: a new id, and under a new name its Widgets' ids follow.
      for (const rel of canvases) {
        const there = rel.replace(`files/${slug}/`, `files/${next}/`), bundle = this.readBundle(target, there);
        if (!bundle) continue;
        bundle.id = `lines-${randomBytes(12).toString("hex")}`;
        this.store.writeBytes(target, there, JSON.stringify(renamed ? rekeySources(bundle, rel.replace(/\.penecho\.json$/, ""), there.replace(/\.penecho\.json$/, ""), this.plusNames(target, there)) : bundle));
      }
    } catch (error) {
      for (const file of made) { try { fs.rmSync(file, { recursive:true, force:true }); } catch { /* Left for the person to clear. */ } }
      this.changed(target);
      throw failure("COPY_FAILED", `The Task could not be copied to ${target.name}.`, 500);
    }
    let warning = "";
    try {
      // The notes and drawings taken off it can come back on the copy too.
      try {
        const dir = this.store.resolve(project, REMOVED);
        for (const name of fs.readdirSync(dir)) {
          if (!name.startsWith(`${slug}--`) || !name.endsWith(".json")) continue;
          const rec = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")), dest = into(`${REMOVED}/${next}--${name.slice(slug.length + 2)}`);
          fs.mkdirSync(path.dirname(dest), { recursive:true });
          fs.writeFileSync(dest, JSON.stringify({ ...rec, slug:next }, null, 2));
        }
      } catch { /* Nothing was taken off it. */ }
      // What its agents did is copied. Their conversations stay here.
      try {
        for (const [from, dest] of [this.activity.fileOf, this.activity.picturesOf].map(of => [of.call(this.activity, project, slug), of.call(this.activity, target, next)])) {
          if (!fs.existsSync(from)) continue;
          fs.mkdirSync(path.dirname(dest), { recursive:true });
          fs.cpSync(from, dest, { recursive:true, force:true });
        }
        this.activity.forget(target, next);
      } catch { warning = `The copy is in ${target.name}; some of what its agents did was not copied.`; }
      this.markSeen(target, next);
    } finally { this.changed(target); }
    this.sync(target);
    return { ok:true, project:target.id, slug:next, ...(warning ? { warning } : {}) };
  }
  // What PenEcho keeps about a moved line beside its files: what was taken off it, its activity, conversations, read marks.
  carryLine(project, target, slug, next, key, records, into) {
    const nextKey = this.key(target, next);
    // Notes and drawings taken off the line can still come back, there.
    try {
      const dir = this.store.resolve(project, REMOVED);
      for (const name of fs.readdirSync(dir)) {
        if (!name.startsWith(`${slug}--`) || !name.endsWith(".json")) continue;
        const rec = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")), dest = into(`${REMOVED}/${next}--${name.slice(slug.length + 2)}`);
        fs.mkdirSync(path.dirname(dest), { recursive:true });
        fs.writeFileSync(dest, JSON.stringify({ ...rec, slug:next }, null, 2));
        fs.rmSync(path.join(dir, name), { force:true });
      }
    } catch { /* Nothing was taken off it. */ }
    // What its agents did, and the conversations they did it in.
    for (const file of [this.activity.fileOf, this.activity.picturesOf].map(of => [of.call(this.activity, project, slug), of.call(this.activity, target, next)])) {
      try { if (fs.existsSync(file[0])) { fs.mkdirSync(path.dirname(file[1]), { recursive:true }); fs.renameSync(file[0], file[1]); } } catch { /* The line still reads from its Markdown. */ }
    }
    this.activity.forget(project, slug); this.activity.forget(target, next);
    if (this.sessions[key]) { this.sessions[nextKey] = Object.fromEntries(Object.entries(this.sessions[key]).map(([name, session]) => [name, { ...session, from:session.from || project.id }])); delete this.sessions[key]; this.saveSessions(project.id, target.id); }
    if (this.seen[project.id]?.[slug]) { (this.seen[target.id] ||= {})[next] = this.seen[project.id][slug]; delete this.seen[project.id][slug]; writeAtomic(this.seenFile, JSON.stringify(this.seen)); }
    if (this.homeMetricsDb) {
      if (project.id === target.id) {
        this.homeMetricsDb.renameVisit(project.id, slug, next);
      } else {
        const prevVisits = this.homeMetricsDb.getVisits(project.id, 200);
        if (prevVisits[slug]) this.homeMetricsDb.recordVisits(target.id, { visits:{ [next]:prevVisits[slug] } });
      }
    }
    if (this.updates[key]) { this.updates[nextKey] = this.updates[key]; delete this.updates[key]; writeAtomic(this.updatesFile, JSON.stringify(this.updates)); }
    for (const rec of records) {
      // Its conversation is still read in the folder where it happens, and what is said there goes to the line's new project.
      const reader = rec.readBy || project.id;
      Object.assign(rec, { projectId:target.id, slug:next });
      if (reader === target.id) delete rec.readBy; else rec.readBy = reader;
      this.conversations?.syncRecordIndex?.(rec);
      const source = this.store.projects.find(p => p.id === reader) || project;
      rec.reservedSlug = next;
      this.conversations.shared.save(source, rec);
      this.conversations.shared.save(target, rec);
    }
    if (records.length) { this.conversations.dirty = true; this.conversations.save(); }
    this.notes.delete(key); this.gitCache.delete(key);
  }
};
