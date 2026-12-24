"use strict";
// A project's Canvases: making, naming, linking, deleting and bringing back.
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const path = require("node:path");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const { failure, safeName, clip } = require("../../projects/store.js");
const { canvasBase, SOURCE:PICTURE_SOURCE, bundleInfo, bundleSigs, sourceHash, nameBundle, previewPng, linesFor, newBundle, validBundle } = require("../../projects/canvas-file.js");
const { ARCHIVED } = require("./steps.js");
const { CANVAS_SIG_CACHE_MAX, CANVAS_SIZE_MOST, CANVAS_TRASH, KEPT_FOLDERS, NO_CANVAS_META, NO_CANVAS_SIG, OWN_CANVAS, PNG_DATA, cleanTitle, lineHref, niceName, pictureOf } = require("./names.js");

module.exports = class Canvases {
  // Link an existing Canvas file to an existing Line as a Canvas node without moving its folder.
  async attachCanvasToLine(project, { path: sourcePath, topic } = {}) {
    const source = this.checkSource(sourcePath), slug = String(topic || "").trim();
    if (!this.store.exists(project, source)) throw failure("NOT_FOUND", "That Canvas is not in the folder any more.", 404);
    if (!slug || !this.isLine(project, slug)) throw failure("NOT_FOUND", "That Task does not exist.", 404);
    return this.withCanvas(project, source, async () => {
      const picture = pictureOf(source);
      if (!this.store.exists(project, picture)) {
        const bundle = this.readBundle(project, source);
        const preview = bundle ? await previewPng(bundle) : null;
        if (!preview) throw failure("NO_PICTURE", "Save the Canvas first so it has a preview to add.", 409);
        this.store.writeBytes(project, picture, preview);
      }
      if (!this.isLine(project, slug)) throw failure("NOT_FOUND", "That Task does not exist.", 404);
      const md = this.readDoc(project, slug), doc = F.parseLine(md);
      const existing = doc.steps.find(step => step.kind === "canvas" && (step.pictures.some(p => p.path === picture) || step.body.includes(picture)));
      if (existing) return { ok:true, slug, step:existing.id, source, picture, alreadyAdded:true };
      const title = this.canvasTitle(project, source) || "Drawing";
      const nextMd = F.addYours(md, F.canvasStep({ picture:`../${picture}`, title }));
      this.writeDoc(project, slug, nextMd);
      this.markSeen(project, slug);
      this.sync(project);
      const added = F.parseLine(nextMd).steps.find(step => step.kind === "canvas" && (step.pictures.some(p => p.path === picture) || step.body.includes(picture)));
      return { ok:true, slug, step:added?.id || "", source, picture, alreadyAdded:false };
    });
  }
  // Remove only the Canvas node step from a Line while keeping the Canvas file and the Line intact.
  async detachCanvasFromLine(project, { path: sourcePath, topic, step = "" } = {}) {
    const source = this.checkSource(sourcePath), slug = String(topic || "").trim();
    if (!slug || !this.isLine(project, slug)) throw failure("NOT_FOUND", "That Task does not exist.", 404);
    return this.withCanvas(project, source, async () => {
      if (!this.isLine(project, slug)) throw failure("NOT_FOUND", "That Task does not exist.", 404);
      const picture = pictureOf(source), md = this.readDoc(project, slug);
      let removed = false;
      const nextMd = F.updateSteps(md, steps => {
        for (let i = steps.length - 1; i >= 0; i--) {
          const item = steps[i];
          const matchesStep = step && item.id === step && item.kind === "canvas";
          const matchesPicture = item.kind === "canvas" && (item.pictures?.some(p => p.path === picture) || item.body.includes(picture));
          if (matchesStep || (!step && matchesPicture)) {
            steps.splice(i, 1);
            removed = true;
            if (matchesStep) break;
          }
        }
      });
      if (removed) {
        this.writeDoc(project, slug, nextMd);
        this.sync(project);
      }
      return { ok:true, slug, source, removed };
    });
  }
  // Your arrow is kept with the Topic. Only path data is accepted, so this can never carry a script.
  saveArrow(project, slug, ink) {
    if (!ink?.d || !/^[MLQZmlqz0-9.,\s-]{1,200000}$/.test(ink.d)) return null;
    const w = Math.min(4000, Math.max(1, Number(ink.w) || 800)), h = Math.min(4000, Math.max(1, Number(ink.h) || 400));
    const relative = this.store.uniquePath(project, `files/${slug}`, "merge-arrow.svg");
    this.store.writeBytes(project, relative, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><path d="${ink.d}" fill="#2563eb"/></svg>\n`);
    return relative;
  }
  // ---------- Canvas pictures ----------
  checkSource(relative) {
    if (!/^files\/.+\.penecho\.json$/.test(String(relative))) throw failure("BAD_PATH", "That is not a Canvas file in this folder.");
    return String(relative);
  }
  canvasKey(project, source) { return `${project.id}:${source}`; }
  // One thing after another happens to a Canvas file: a page's save, a picture an agent asked for, a new name. Each waits for the one before it.
  withCanvas(project, source, work) {
    const key = this.canvasKey(project, source), run = (this.canvasTurns.get(key) || Promise.resolve()).then(work), turn = run.catch(() => {});
    this.canvasTurns.set(key, turn);
    turn.then(() => { if (this.canvasTurns.get(key) === turn) this.canvasTurns.delete(key); });
    return run;
  }
  canvasBusy(project, source) { return this.canvasTurns.has(this.canvasKey(project, source)); }
  canvasMeta(project, file) {
    if (file.size > CANVAS_SIZE_MOST) return NO_CANVAS_META;
    const key = this.canvasKey(project, file.path), known = this.canvasMetas.get(key);
    if (known && known.mtime === file.mtime && known.size === file.size) return known.info;
    let info = NO_CANVAS_META;
    try { info = bundleInfo(fs.readFileSync(this.store.resolve(project, file.path), "utf8")); } catch { /* A file that cannot be read says nothing about itself. */ }
    this.canvasMetas.set(key, { mtime:file.mtime, size:file.size, info });
    return info;
  }
  metaOf(project, source) {
    try { const stat = fs.statSync(this.store.resolve(project, source)); return this.canvasMeta(project, { path:source, mtime:stat.mtimeMs, size:stat.size }); } catch { return NO_CANVAS_META; }
  }
  rememberCanvasSig(project, source, stat, sig, bundle = null) {
    if (!stat || !sig) return sig;
    const key = this.canvasKey(project, source);
    this.canvasSigs.delete(key);
    this.canvasSigs.set(key, { mtime:stat.mtimeMs, size:stat.size, sig });
    if (this.canvasSigs.size > CANVAS_SIG_CACHE_MAX) this.canvasSigs.delete(this.canvasSigs.keys().next().value);
    if (bundle) {
      const knownMeta = this.canvasMetas.get(key);
      if (!knownMeta || knownMeta.mtime !== stat.mtimeMs || knownMeta.size !== stat.size) {
        this.canvasMetas.set(key, { mtime:stat.mtimeMs, size:stat.size, info:bundleInfo(bundle) });
      }
    }
    return sig;
  }
  canvasSigOf(project, source) {
    let stat;
    try { stat = fs.statSync(this.store.resolve(project, source)); } catch { return NO_CANVAS_SIG; }
    if (stat.size > CANVAS_SIZE_MOST) return NO_CANVAS_SIG;
    const key = this.canvasKey(project, source), known = this.canvasSigs.get(key);
    if (known && known.mtime === stat.mtimeMs && known.size === stat.size && (!known.sig.sha || this.canvasMetas.has(key))) return known.sig;
    let sig = NO_CANVAS_SIG, bundle = null;
    try {
      const raw = fs.readFileSync(this.store.resolve(project, source), "utf8");
      const parsed = JSON.parse(raw);
      if (validBundle(parsed)) {
        bundle = parsed;
        sig = { sha:sourceHash(raw), ...bundleSigs(parsed) };
      }
    } catch { /* A file that cannot be read says nothing about itself. */ }
    return this.rememberCanvasSig(project, source, stat, sig, bundle);
  }
  canvasNeedsReload(meta, sig, { theirs = {}, renamed = false, clientSha = null, clientBase = null, clientContentSig = null, clientWidgetsSig = null, forWrite = false } = {}) {
    const ahead = Object.entries(meta.sources || {}).some(([id, made]) => theirs[id] !== made);
    const sameRev = clientBase === null || !meta.rev || meta.rev === clientBase;
    if (!sameRev) return false;
    if (clientSha !== null) {
      if (!clientSha) return Boolean(sig.hasNonWidgetContent || (!ahead && meta.widgets.length > 0));
      if (!sig.sha || clientSha === sig.sha) return false;
      if (clientContentSig !== null) {
        const contentChanged = Boolean(sig.contentSig && clientContentSig !== sig.contentSig);
        const widgetsChanged = clientWidgetsSig !== null && Boolean(sig.widgetsSig && clientWidgetsSig !== sig.widgetsSig);
        return contentChanged || (!ahead && widgetsChanged);
      }
      return (!ahead && !renamed) || (ahead && Boolean(sig.hasNonWidgetContent)) || (forWrite && Boolean(sig.hasNonWidgetContent));
    }
    // A direct or legacy save/redraw without client signatures still refuses to overwrite same-revision agent ink or edits.
    if (forWrite && meta.rev) {
      const contentChanged = Boolean(meta.savedContentSig && sig.contentSig && meta.savedContentSig !== sig.contentSig);
      const widgetsChanged = Boolean(meta.savedWidgetsSig && sig.widgetsSig && meta.savedWidgetsSig !== sig.widgetsSig);
      return contentChanged || (!ahead && widgetsChanged);
    }
    return false;
  }
  readBundle(project, source) {
    try { const bundle = JSON.parse(fs.readFileSync(this.store.resolve(project, source), "utf8")); return validBundle(bundle) ? bundle : null; } catch { return null; }
  }
  // The files an agent wrote that this Canvas is drawn from: a diagram, a page, or a deck's slides, named as the Canvas is.
  sourceFiles(project, source, dirIndex = null) {
    const base = source.replace(/\.penecho\.json$/, ""), dir = path.posix.dirname(source);
    if (dirIndex) return (dirIndex.get(dir) || []).map(f => f.path).filter(rel => PICTURE_SOURCE.test(rel) && canvasBase(rel) === base).sort();
    let names = [];
    try { names = fs.readdirSync(this.store.resolve(project, dir)); } catch { return []; }
    return names.map(name => `${dir}/${name}`).filter(rel => PICTURE_SOURCE.test(rel) && canvasBase(rel) === base).sort();
  }
  // The lines that show a picture, in a drawing, an Ask or a Work.
  linesShowing(project, picture) {
    return this.store.scan(project).topics.filter(t => t.doc.pictures.some(p => lineHref(p.href) === picture));
  }
  // What the project's pages call a Canvas.
  canvasTitle(project, source) {
    try { return this.stateOf(project).pictures.find(p => p.source === source)?.title || ""; } catch { return ""; }
  }
  pngBytes(png) {
    if (typeof png !== "string" || !png.startsWith(PNG_DATA)) return null;
    const bytes = Buffer.from(png.slice(PNG_DATA.length), "base64");
    if (bytes.subarray(0, 4).toString("latin1") !== "\x89PNG") throw failure("BAD_CANVAS", "The picture is not a PNG.");
    return bytes;
  }
  // A name no line, no folder and nothing in Deleted has in this project.
  freeSlug(project, base) {
    const taken = slug => KEPT_FOLDERS.has(slug) || this.store.isDeleted(project, slug) || [L.linePath(slug), L.worksDir(slug), L.filesDir(slug), `${L.ARCHIVE}/${L.linePath(slug)}`].some(rel => fs.existsSync(this.store.full(project, rel)));
    let slug = base, n = 2;
    while (taken(slug)) slug = `${base}-${n++}`;
    return slug;
  }
  // A new Canvas with no name of its own is the next free Canvas N, its folder canvas-N: pages that have not read the project lately name none.
  freeCanvasName(project) {
    let n = 1;
    while (this.freeSlug(project, `canvas-${n}`) !== `canvas-${n}`) n++;
    return `Canvas ${n}`;
  }
  // A Canvas of its own: a folder under files with canvas.penecho.json in it, whether or not it is on a line.
  // With a Canvas sent along (one copied from the Library), that copy is kept there; the one it came from is not touched.
  // With none, only the folder is made, and the Canvas page saves into it once something is drawn.
  async createCanvas(project, { title, source, png, from, blank, group } = {}) {
    let sent = source !== undefined && source !== null;
    if (sent && !validBundle(source)) throw failure("BAD_CANVAS", "That is not a Canvas PenEcho can keep.");
    const origin = clip(from, 200).trim(), bytes = this.pngBytes(png);
    // The same Canvas copied twice is still one Canvas, here or in the project it was moved on to. Safe to ask on every save: nothing is written.
    const had = origin ? this.importedFrom(origin, project) : null;
    if (had) return { slug:(OWN_CANVAS.exec(had.source) || [])[1] || "", source:had.source, picture:pictureOf(had.source), title:this.canvasTitle(had.project, had.source), hasPicture:this.store.exists(had.project, pictureOf(had.source)), written:true, existing:true, ...(had.project.id !== project.id ? { project:had.project.id } : {}) };
    // A Library Canvas named by `from` alone (server:<id> or cloud:<id>): the server fetches it. Its old project's name comes with it as a label.
    let label = typeof group === "string" ? cleanTitle(group) : "";
    if (!sent && origin && !/^(server|cloud):/.test(origin)) throw failure("BAD_FROM", "Only server: and cloud: Canvases can be brought in by name; send a browser's Canvas with its content.");
    if (!sent && origin) {
      if (!this.library) throw failure("NOT_FOUND", "This PenEcho has no Library to bring Canvases in from.", 404);
      const fetched = await this.library.fetch(origin);
      if (!validBundle(fetched.bundle)) throw failure("BAD_CANVAS", "That Library Canvas is not one PenEcho can keep.");
      source = fetched.bundle; sent = true; title = cleanTitle(title) || cleanTitle(fetched.title); label = label || cleanTitle(fetched.group);
    }
    const name = cleanTitle(title) || cleanTitle(sent ? source.name : "") || (sent ? "Canvas" : this.freeCanvasName(project)), slug = this.freeSlug(project, F.slugify(name, "canvas"));
    const sourcePath = `files/${slug}/canvas.penecho.json`, picture = pictureOf(sourcePath);
    fs.mkdirSync(this.store.resolve(project, `files/${slug}`, { forWrite:true }), { recursive:true });
    if (!sent && !blank) return { slug, source:sourcePath, picture, title:name, hasPicture:false, written:false };
    return this.withCanvas(project, sourcePath, async () => {
      const bundle = sent ? source : newBundle({ id:`lines-${randomBytes(12).toString("hex")}`, name });
      if (cleanTitle(title) || !cleanTitle(bundle.name)) bundle.name = name;
      if (origin) linesFor(bundle).from = origin;
      if (label) linesFor(bundle).group = label;
      // A Canvas nobody has opened has no full picture. The small one it carries stands in until it is opened here.
      const shown = bytes || (sent ? await previewPng(bundle) : null);
      this.store.writeBytes(project, sourcePath, JSON.stringify(bundle));
      if (shown) { this.store.writeBytes(project, picture, shown); this.fitSoon(project, picture); }
      this.sync(project);
      return { slug, source:sourcePath, picture, title:name, hasPicture:Boolean(shown), written:true };
    });
  }
  // The Canvas in any project that was copied in from this Library Canvas, this project first.
  importedFrom(origin, first = null) {
    for (const project of [first, ...this.store.projects.filter(p => p !== first)].filter(Boolean)) {
      let files = [];
      try { files = this.store.walk(project); } catch { continue; }
      const hit = files.find(f => f.path.endsWith(".penecho.json") && this.canvasMeta(project, f).from === origin);
      if (hit) return { project, source:hit.path };
    }
    return null;
  }
  // A first open: no own project (examples, My Canvases and Quick Lines do not count), and nothing kept in My Canvases or Quick Lines yet.
  // The Projects shell then opens directly on a fresh blank Canvas in My Canvases. Once anything exists, PenEcho restores where you left off.
  firstOpen() {
    if (this.store.projects.some(p => !p.myCanvases && !p.quickLines && !p.example)) return false;
    for (const special of [this.store.myCanvases({ create:false }), this.store.quickLines({ create:false })]) {
      if (!special) continue;
      let files;
      try { files = this.store.walk(special); } catch { continue; }
      if (files.some(f => OWN_CANVAS.test(f.path) || L.isLinePath(f.path))) return false;
    }
    return true;
  }
  // The old Library, each Canvas saying whether it is already in a project.
  async libraryList() {
    const listed = this.library ? await this.library.list() : { canvases:[], cloud:{ signedIn:false } };
    const imported = new Set();
    for (const project of this.store.projects) {
      let files = [];
      try { files = this.store.walk(project); } catch { continue; }
      for (const f of files) if (f.path.endsWith(".penecho.json")) { const from = this.canvasMeta(project, f).from; if (from) imported.add(from); }
    }
    return { ...listed, canvases:listed.canvases.map(c => ({ ...c, imported:imported.has(c.from) })) };
  }
  // A project made from one label of My Canvases: every Canvas of its own there with that label moves into it, whole, as a Canvas of the new project.
  async projectFromGroup({ name, fromGroup, docsPath } = {}) {
    const label = cleanTitle(fromGroup), title = clip(name, 80).trim() || label;
    if (!label) throw failure("BAD_GROUP", "Say which label to make the project from.");
    const mine = this.store.myCanvases({ create:false });
    const members = mine ? this.store.walk(mine).filter(f => OWN_CANVAS.test(f.path) && this.canvasMeta(mine, f).group === label).map(f => OWN_CANVAS.exec(f.path)[1]) : [];
    let folder = docsPath;
    if (!folder) {
      const base = path.join(this.store.docsBase, safeName(title, "Project")), taken = dir => fs.existsSync(dir) || this.store.projects.some(p => p.docsPath === dir);
      folder = base; for (let n = 2; taken(folder); n++) folder = `${base} ${n}`;
    }
    const project = this.store.create({ name:title, docsPath:folder });
    this.store.syncGenerated(project, "Project");
    const moved = [], failed = [];
    for (const slug of members) {
      try { await this.moveLine(mine, slug, { to:project.id }); moved.push(slug); }
      catch (error) { failed.push({ slug, error:error.message }); }
    }
    this.sync(project);
    if (mine) this.sync(mine);
    return { project:this.summaryOf(project), moved:moved.length, ...(failed.length ? { failed } : {}) };
  }
  // The line a Canvas belongs to, made now if it has none. Only the line's Markdown file is written: the Canvas stays where it is,
  // so a page that has it open keeps saving to the same file.
  async lineOfCanvas(project, relative, { title = "", chosen = {} } = {}) {
    const source = this.checkSource(relative), picture = pictureOf(source), own = OWN_CANVAS.exec(source);
    if (source.startsWith("files/_incoming/") || !this.store.exists(project, source)) throw failure("NOT_FOUND", "That Canvas is not in the folder any more.", 404);
    const shown = this.linesShowing(project, picture)[0];
    if (shown) return { slug:shown.slug, created:false };
    if (own && this.isLine(project, own[1])) return { slug:own[1], created:false };
    const name = cleanTitle(title) || cleanTitle(this.metaOf(project, source).name) || (own ? niceName(own[1]) : "Drawing");
    if (!this.store.exists(project, picture)) { const small = await previewPng(this.readBundle(project, source)); if (small) this.store.writeBytes(project, picture, small); }
    const free = own && !this.store.isDeleted(project, own[1]) && !this.store.exists(project, L.linePath(own[1]));
    const slug = await this.newYoursLine(project, { title:name, chosen, slug:free ? own[1] : "" });
    this.writeDoc(project, slug, F.addYours(this.readDoc(project, slug), F.canvasStep({ picture:`../${picture}`, title:name })));
    this.markSeen(project, slug);
    this.sync(project);
    return { slug, created:true };
  }
  // A new name for a Canvas: in its file, and under its picture wherever a line shows it.
  async renameCanvas(project, { path:relative, title } = {}) {
    const source = this.checkSource(relative), name = cleanTitle(title), picture = pictureOf(source);
    if (!name) throw failure("BAD_TITLE", "Give the Canvas a name.");
    if (!this.store.exists(project, source)) throw failure("NOT_FOUND", "That Canvas is not in the folder any more.", 404);
    return this.withCanvas(project, source, () => {
      const bundle = this.readBundle(project, source);
      if (!bundle) throw failure("BAD_CANVAS", "That Canvas file could not be read, so its name stays.");
      nameBundle(bundle, name);
      this.store.writeBytes(project, source, JSON.stringify(bundle));
      for (const t of this.linesShowing(project, picture)) {
        const md = this.readDoc(project, t.slug), next = md.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (all, alt, href) => (lineHref(href) === picture ? `![${name}](${href})` : all));
        if (next !== md) { this.writeDoc(project, t.slug, next); this.markSeenIfTopic(project, L.linePath(t.slug)); }
      }
      this.sync(project);
      return { ok:true, source, title:name };
    });
  }
  // Takes a picture off every line that shows it. A drawing goes whole; from an Ask or a Work only the picture's own line goes. Says what went, so it can come back.
  // When the picture is deleted (restorable), an archived line is a record: its step stays, and a note saying the file was deleted takes the picture's place.
  unlinkPicture(project, picture, { restorable = false } = {}) {
    const links = [], note = `(File deleted on ${F.nowLabel().slice(0, 10)}: ${path.posix.basename(picture)})`;
    for (const t of this.linesShowing(project, picture)) {
      const left = new Set(), kept = restorable && ARCHIVED.has(t.doc.status);
      for (let turn = 0; turn < 60; turn++) {
        const step = F.parseLine(this.readDoc(project, t.slug)).steps.find(s => !left.has(s.id) && s.pictures.some(p => lineHref(p.href) === picture));
        if (!step) break;
        if (kept) {
          const gone = [];
          this.writeDoc(project, t.slug, F.updateSteps(this.readDoc(project, t.slug), steps => {
            const at = steps.findIndex(s => s.id === step.id);
            if (at >= 0) steps[at].body = steps[at].body.split("\n").map(line => { const hit = F.isLinkOnly(line) && F.linksIn(line).some(link => lineHref(link.href) === picture); if (hit) gone.push(line.trim()); return hit ? note : line; }).join("\n");
          }));
          left.add(step.id);
          for (const block of gone) links.push({ slug:t.slug, step:step.id, block, note });
          continue;
        }
        if (step.kind === "canvas" && restorable) { links.push({ slug:t.slug, removed:this.dropYours(project, t.slug, { step:step.id }).removed }); continue; }
        const gone = [];
        this.writeDoc(project, t.slug, F.updateSteps(this.readDoc(project, t.slug), steps => {
          const at = steps.findIndex(s => s.id === step.id);
          if (at < 0) return;
          if (steps[at].kind === "canvas") { steps.splice(at, 1); return; }
          steps[at].body = steps[at].body.split("\n").filter(line => { const hit = F.isLinkOnly(line) && F.linksIn(line).some(link => lineHref(link.href) === picture); if (hit) gone.push(line.trim()); return !hit; }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
        }));
        // A picture inside a sentence is someone's words, and stays.
        if (step.kind !== "canvas") left.add(step.id);
        for (const block of gone) links.push({ slug:t.slug, step:step.id, block });
      }
      this.markSeenIfTopic(project, L.linePath(t.slug));
    }
    return links;
  }
  relinkPicture(project, links = []) {
    for (const link of Array.isArray(links) ? links : []) {
      try {
        if (!this.isLine(project, link.slug)) continue;
        if (link.removed) { this.restoreYours(project, link.slug, { removed:link.removed }); continue; }
        const md = this.readDoc(project, link.slug);
        if (typeof link.block !== "string" || md.includes(link.block)) continue;
        this.writeDoc(project, link.slug, F.updateSteps(md, steps => {
          const step = steps.find(s => s.id === link.step);
          if (!step) return;
          // On an archived line the picture goes back where its note is.
          if (typeof link.note === "string" && link.note && step.body.includes(link.note)) { step.body = step.body.replace(link.note, () => link.block); return; }
          const at = step.body.search(/\n*\[details\]\(/i);
          step.body = at < 0 ? [step.body, link.block].filter(Boolean).join("\n\n") : `${step.body.slice(0, at).trimEnd()}\n\n${link.block}\n\n${step.body.slice(at).trim()}`;
        }));
      } catch { /* The line changed too much for this to go back where it was. The Canvas itself is back. */ }
    }
  }
  // A Canvas you delete goes to the project's Deleted with its picture and the files it was drawn from, and leaves the lines that showed it. Restore brings all of it back.
  async deleteCanvas(project, { path:relative } = {}) {
    const source = this.checkSource(relative);
    if (!this.store.exists(project, source)) throw failure("NOT_FOUND", "That Canvas is not in the folder any more.", 404);
    if (this.canvasBusy(project, source)) throw failure("BUSY", "This Canvas is being saved. Try again in a moment.", 409);
    return this.withCanvas(project, source, () => {
      const id = randomBytes(6).toString("hex"), picture = pictureOf(source), title = this.canvasTitle(project, source), canvasId = this.metaOf(project, source).id;
      const files = [source, picture, ...this.sourceFiles(project, source)].filter(rel => this.store.exists(project, rel)).map((rel, i) => ({ from:rel, name:`${i}-${path.basename(rel)}` }));
      const dir = this.store.resolve(project, `${CANVAS_TRASH}/${id}`, { forWrite:true });
      fs.mkdirSync(dir, { recursive:true });
      const links = this.unlinkPicture(project, picture, { restorable:true });
      fs.writeFileSync(path.join(dir, "canvas.json"), JSON.stringify({ v:1, id, title, source, picture, deletedAt:Date.now(), files, links }, null, 2));
      this.changed(project);
      for (const file of files) fs.renameSync(this.store.resolve(project, file.from), path.join(dir, file.name));
      this.canvasMoved.set(this.canvasKey(project, source), { deleted:true, removed:id, id:canvasId });
      this.sync(project);
      return { ok:true, removed:id };
    });
  }
  async restoreCanvas(project, { removed } = {}) {
    const id = String(removed || ""), gone = () => failure("NOT_FOUND", "That Canvas is not in Deleted any more.", 404);
    if (!/^[a-f0-9]{12}$/.test(id)) throw gone();
    let dir = "", rec = null;
    try { dir = this.store.resolve(project, `${CANVAS_TRASH}/${id}`); rec = JSON.parse(fs.readFileSync(path.join(dir, "canvas.json"), "utf8")); } catch { throw gone(); }
    const source = this.checkSource(rec?.source);
    return this.withCanvas(project, source, () => {
      const files = (Array.isArray(rec.files) ? rec.files : []).filter(f => typeof f?.from === "string" && f.from.startsWith("files/") && typeof f.name === "string" && path.basename(f.name) === f.name && fs.existsSync(path.join(dir, f.name)));
      if (!files.some(f => f.from === source)) throw gone();
      const targets = files.map(f => this.store.resolve(project, f.from, { forWrite:true }));
      if (targets.some(file => fs.existsSync(file))) throw failure("CONFLICT", "Something else is where this Canvas was. Move that away first.", 409);
      // All of it comes back, or none: a restore that fails half way puts back in Deleted what it had moved (review finding 12).
      const back = [];
      this.changed(project);
      try { files.forEach((f, i) => { fs.mkdirSync(path.dirname(targets[i]), { recursive:true }); fs.renameSync(path.join(dir, f.name), targets[i]); back.push(i); }); }
      catch (error) {
        for (const i of back.reverse()) { try { fs.renameSync(targets[i], path.join(dir, files[i].name)); } catch { /* Left where it is; it is still this Canvas's file. */ } }
        throw failure("RESTORE_FAILED", `The Canvas could not be put back (${error.code || error.message}). It is still in Deleted.`, 500);
      }
      fs.rmSync(dir, { recursive:true, force:true });
      this.canvasMoved.delete(this.canvasKey(project, source));
      this.relinkPicture(project, rec.links);
      this.sync(project);
      return { ok:true, source, picture:pictureOf(source) };
    });
  }
};
