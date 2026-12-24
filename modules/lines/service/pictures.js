"use strict";
// Pictures made from what a Work wrote.
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const { clip } = require("../../projects/store.js");
const { makePicture, slideUnchanged, pictureBase, canvasBase, sourceWidgetId, namedWidget, SOURCE:PICTURE_SOURCE, SLIDE_FILE, NOTE_FILE, widgetId, emptyBundle, onlyWidget, sourceApplied, sourceHash, linesFor, validBundle } = require("../../projects/canvas-file.js");
const { AGENT_STEPS, openSteps } = require("./steps.js");
const { PICTURE_WAIT_MS, fileVersion, pictureOf } = require("./names.js");

module.exports = class Pictures {
  // Pictures an agent asked for by writing a file. They become real Canvas files, linked from their Topic.
  // `files`: the folder's list when the caller has it already.
  async makePictures(project, files = null) {
    if (this.picturing.has(project.id)) {
      this.picturePending.add(project.id);
      return [];
    }
    this.picturing.add(project.id);
    const problems = [];
    try {
      const fresh = !files;
      let list = files;
      if (!list) {
        const deep = (this.store.besideNamedTaken?.(project) || []).filter(rel => PICTURE_SOURCE.test(rel) && this.store.exists(project, rel));
        const base = this.store.everydayWalk(project);
        list = deep.length ? [...base, ...deep.map(rel => ({ path:rel }))] : base;
      }
      // Each one waits its turn for its Canvas file, so it never lands in the middle of a page's save.
      for (const f of list) {
        if (!PICTURE_SOURCE.test(f.path)) continue;
        const source = this.ontoLineCanvas(project, f.path);
        await this.withCanvas(project, `${canvasBase(source)}.penecho.json`, () => this.pictureFrom(project, source, problems, fresh ? { fresh:true } : undefined));
      }
    } catch { /* The folder may be gone. The next look will say so. */ } finally {
      this.picturing.delete(project.id);
      this.lastCanvasText = null;
      if (this.picturePending.delete(project.id) && !this.closing && !this.closed) {
        setImmediate(() => { if (!this.closing && !this.closed) this.makePictures(project).catch(() => {}); });
      }
    }
    return problems;
  }
  // The Canvas an Ask on this line was sent from: the latest sent Ask decides. What an agent draws for this line goes there.
  lineCanvas(project, slug) {
    if (!slug) return "";
    const entry = this.store.readIfThere(project, L.linePath(slug), { trust:true });
    if (!entry) return "";
    const doc = entry.doc || (entry.doc = F.parseLine(entry.text));
    const ask = [...doc.steps].reverse().find(F.isSentAsk);
    return ask?.canvas && this.store.exists(project, ask.canvas.path, { trust:true }) ? ask.canvas.path : "";
  }
  // A drawing dropped in files/<line>/ for a line whose Ask came from a Canvas is drawn onto that Canvas, as one more picture on it.
  // A picture that already has a Canvas of its own on the line stays there.
  ontoLineCanvas(project, source) {
    const m = /^files\/([^/]+)\/([^/+]+)\.(diagram\.json|explorer\.html|note\.json|slide-\d{1,2}\.html)$/.exec(source);
    if (!m) return source;
    const canvas = this.lineCanvas(project, m[1]), base = canvas.replace(/\.penecho\.json$/, "");
    if (!canvas || canvasBase(source) === base || this.store.exists(project, `files/${m[1]}/${m[2]}.penecho.json`, { trust:true })) return source;
    const onto = `${base}+${F.slugify(m[2], "picture")}.${m[3]}`;
    try {
      fs.mkdirSync(path.dirname(this.store.resolve(project, onto, { forWrite:true })), { recursive:true });
      fs.renameSync(this.store.resolve(project, source), this.store.resolve(project, onto, { forWrite:true }));
      this.changed(project, [source, onto].map(rel => this.store.place(project, rel)));
      return onto;
    } catch { return source; }
  }
  // The `+<name>` parts of the pictures drawn onto a Canvas beside its own.
  plusNames(project, source) {
    const base = source.replace(/\.penecho\.json$/, "");
    return [...new Set(this.sourceFiles(project, source).map(rel => pictureBase(rel)).filter(b => b.startsWith(`${base}+`)).map(b => b.slice(base.length + 1)))];
  }
  // One source file becomes its Canvas, or updates it, when the Canvas does not hold it as written. Its Canvas file's turn is held by the caller.
  // `now`: someone is waiting for this picture (POST /api/draw), so it is not held back for a conversation to catch up.
  async pictureFrom(project, source, problems = [], { now = false, fresh = false, placement } = {}) {
    const trust = !now && !fresh;
    const srcHit = this.store.statIfThere(project, source, { trust });
    if (!srcHit) return;
    const stat = srcHit.stat;
    let base = pictureBase(source), onto = canvasBase(source) !== base;
    const out = `${canvasBase(source)}.penecho.json`, slug = (source.match(/^files\/([^/]+)\//) || [])[1], slide = SLIDE_FILE.test(source), seen = `${project.id}:${source}`, mtime = stat.mtimeMs;
    const outStat = this.store.statIfThere(project, out, { trust })?.stat || null;
    // A deck's slides share one Canvas: it is read once while it stays as it is, not once for each slide (a 1 MB deck was read ten times every 3 s).
    const canvasKey = outStat ? `${project.id}:${out}|${fileVersion(outStat)}` : "";
    const text = () => fs.readFileSync(this.store.resolve(project, source), "utf8"), canvasText = () => {
      if (!outStat) return null;
      if (this.lastCanvasText?.key === canvasKey) return this.lastCanvasText.text;
      const read = fs.readFileSync(this.store.resolve(project, out), "utf8");
      this.lastCanvasText = { key:canvasKey, text:read };
      return read;
    };
    if (outStat && !this.pictureDue.has(seen)) {
      // The source and its Canvas as they were when this last found nothing to draw: the answer is the same, so neither is read again.
      const settled = `${fileVersion(stat)}|${canvasKey}`, nothingToDraw = () => { if ((this.picturesSettled ||= new Map()).size > 5000) this.picturesSettled.clear(); this.picturesSettled.set(seen, settled); };
      if (this.picturesSettled?.get(seen) === settled) return;
      // The Canvas says which text each of its Widgets was drawn from. A page saving it later changes the file's time, never that.
      const meta = this.canvasMeta(project, { path:out, mtime:outStat.mtimeMs, size:outStat.size });
      let applied = sourceApplied(meta, source, this.hashOfSource(seen, stat, text));
      // One more picture on someone's Canvas is not there until its Widget is.
      if (applied === null && onto && !meta.widgets.includes(sourceWidgetId(source))) applied = false;
      if (applied === true) return this.mendName(project, source, mtime) ? undefined : nothingToDraw();
      const baseDir = path.dirname(this.store.resolve(project, source));
      const pptxCacheDir = this.pptxCacheDir();
      // A Canvas made before that was kept: a slide is compared with what the Canvas holds, anything else by which file is newer.
      if (applied === null && (slide ? slideUnchanged(canvasText(), source, text(), { baseDir, pptxCacheDir }) : outStat.mtimeMs >= mtime)) return nothingToDraw();
    }
    const older = this.supersededSource(project, source, mtime);
    if (older === true) return;
    base = this.ownBase(project, source); onto = canvasBase(source) !== base;
    const hasTopic = slug && this.store.exists(project, L.linePath(slug));
    if (this.pictureProblems.get(seen)?.mtime === mtime) { problems.push({ path:source, slug, error:this.pictureProblems.get(seen).error }); return; }
    const by = hasTopic ? this.whoWrote(project, slug, path.basename(source))?.step || "" : "", rel = `../${base}.png`;
    // Another PenEcho on this docs folder runs this Line's Works and heard who wrote this; this one did not, and would put it on the newest Work. It is left to that PenEcho.
    if (!now && hasTopic && !by && this.conversations?.shared?.hasLiveLineOwner?.(project, slug)) return;
    try {
      // Two Works are open and neither has been heard writing this yet. Their conversations catch up within seconds, and a picture is easier to wait for than to move.
      if (!now && hasTopic && !by && Date.now() - mtime < PICTURE_WAIT_MS) {
        const doc = this.readDoc(project, slug);
        if (!doc.includes(`](${rel})`) && openSteps(F.parseLine(doc).steps).filter(s => AGENT_STEPS.has(s.kind)).length > 1) { this.pictureDue.add(seen); return; }
      }
      // What the drawing is put on is read now, never from the copy kept for the comparison: an edit saved meanwhile stays.
      const existing = outStat ? fs.readFileSync(this.store.resolve(project, out), "utf8") : null;
      let beforeBundle = null;
      if (existing) { try { beforeBundle = JSON.parse(existing); } catch { /* Checked in makePicture below. */ } }
      const wasEmpty = !existing || (validBundle(beforeBundle) && emptyBundle(beforeBundle));
      const openView = placement?.view || this.openCanvas(project, out)?.box || null;
      const resolvedPlacement = openView ? { ...(placement || {}), view:openView } : placement;
      const baseDir = path.dirname(this.store.resolve(project, source));
      const pptxCacheDir = this.pptxCacheDir();
      const made = await makePicture({ source, text:text(), existing, name:path.basename(base), placement:resolvedPlacement, baseDir, pptxCacheDir, ...(this.renderPage ? { renderPage:this.renderPage } : {}) });
      if (made.png) this.store.writeBytes(project, `${base}.png`, made.png);
      // One more picture on a Canvas that has none yet (or held only a blank Canvas / this single Widget) gives it one; a Canvas with other content
      // keeps its picture until its page draws one with both, which it does while it is open or when it opens next (`behind`). A deck and a set of cards show their first one.
      const alone = onlyWidget(made.bundle, sourceWidgetId(source));
      const keeps = onto && !alone && !wasEmpty && this.store.exists(project, pictureOf(out)), cover = !onto && (slide || NOTE_FILE.test(source));
      if (onto && made.png && !keeps) this.store.writeBytes(project, pictureOf(out), made.png);
      if (!cover) { if (keeps || !alone) linesFor(made.bundle).behind = true; else delete linesFor(made.bundle).behind; }
      this.store.writeBytes(project, out, JSON.stringify(made.bundle));
      // The older files for this Widget go only now that this one is drawn and saved: a broken edit keeps the last good one.
      const kept = this.takeOwnName(project, source, base), gone = older.filter(rel => rel !== `${base}${source.slice(pictureBase(source).length)}`);
      if (gone.length) this.changed(project, gone.map(rel => this.store.place(project, rel)));
      for (const rel of gone) { try { fs.rmSync(this.store.resolve(project, rel), { force:true }); } catch { /* Gone already. */ } }
      this.pictureProblems.delete(seen);
      this.pictureDue.delete(seen);
      this.pictureChecks.delete(seen);
      if (made.checks?.length) this.pictureChecks.set(`${project.id}:${kept}`, { slug, path:kept, at:Date.now(), checks:made.checks });
      if (hasTopic) {
        const doc = L.linePath(slug), topic = this.readDoc(project, slug);
        if (!onto && !topic.includes(`](${rel})`)) { this.store.writeText(project, doc, F.addPicture(topic, `![${made.title}](${rel})`, by)); this.markSeenIfTopic(project, doc); }
        if (!slide || !existing) this.activity.add(project, slug, { kind:"note", text:slide ? `Made slides "${made.title}" on the Canvas` : `Drew "${made.title}" on the Canvas`, picture:`${base}.png`, step:by || this.currentStep(project, slug) });
      }
      return made;
    } catch (error) {
      this.pictureProblems.set(seen, { mtime, error:clip(error.message, 300) });
      problems.push({ path:source, slug, error:clip(error.message, 300) });
      if (hasTopic) this.activity.add(project, slug, { kind:"note", text:`Could not make a picture from ${path.basename(source)}: ${clip(error.message, 300)}`, step:by || this.currentStep(project, slug) });
    }
  }
  // The layout findings of prototypes on this line drawn since `since` that still hold for the file as it is now.
  layoutChecksFor(project, slug, since = 0) {
    const out = [];
    for (const [seen, c] of this.pictureChecks) if (seen.startsWith(`${project.id}:`) && c.slug === slug && c.at >= since && this.store.exists(project, c.path)) out.push(c);
    return out;
  }
  // Two files for one Widget (its first file, and `+widget-N` an agent wrote to change it) would redraw each other forever.
  // The newest one is the Widget. True: this one is the older, and is not drawn. Otherwise the older files, which go once this one is drawn and saved,
  // so the folder holds exactly what the Canvas shows and a broken edit never takes the last good file with it.
  supersededSource(project, source, mtime) {
    if (SLIDE_FILE.test(source)) return [];
    const id = sourceWidgetId(source), mtimeOf = rel => { try { return fs.statSync(this.store.resolve(project, rel)).mtimeMs; } catch { return -1; } };
    const same = this.sourceFiles(project, `${canvasBase(source)}.penecho.json`).filter(rel => rel !== source && !SLIDE_FILE.test(rel) && sourceWidgetId(rel) === id);
    const newer = rel => { const t = mtimeOf(rel); return t > mtime || (t === mtime && rel > source); };
    return same.some(newer) ? true : same;
  }
  // The name a Widget's file goes by. The Canvas's own picture is always `<canvas>.<kind>`, and a Widget with a file of an agent's own naming keeps it,
  // so a change that comes as `+widget-N` goes into the file the Widget already has: its picture and its page (Open page) stay its own.
  ownBase(project, source) {
    const id = namedWidget(source), base = canvasBase(source);
    if (!id) return pictureBase(source);
    if (id === widgetId(base)) return base;
    const own = this.sourceFiles(project, `${base}.penecho.json`).find(rel => !namedWidget(rel) && !SLIDE_FILE.test(rel) && sourceWidgetId(rel) === id);
    return own ? pictureBase(own) : pictureBase(source);
  }
  // The slide file a Widget on this Canvas is drawn from, or "".
  slideFile(project, canvas, id) {
    return this.sourceFiles(project, canvas).find(rel => SLIDE_FILE.test(rel) && sourceWidgetId(rel) === id) || "";
  }
  // A file takes its Widget's name, in place of an older file there. It says what it is called now.
  takeOwnName(project, source, base) {
    const to = `${base}${source.slice(pictureBase(source).length)}`;
    if (to === source) return source;
    try { fs.renameSync(this.store.resolve(project, source), this.store.resolve(project, to, { forWrite:true })); } catch { return source; }
    this.changed(project, [source, to].map(rel => this.store.place(project, rel)));
    return to;
  }
  // A Canvas's page that was left under `+widget-N` gets its name back, and the Canvas's picture is made to show it: from its own picture when it is
  // all the Canvas holds, and otherwise by the page that opens the Canvas next. Nothing is drawn, so what was changed on the Canvas since stays.
  mendName(project, source, mtime) {
    if (!namedWidget(source)) return false;
    const base = this.ownBase(project, source), from = pictureBase(source), out = `${canvasBase(source)}.penecho.json`;
    if (base === from || this.supersededSource(project, source, mtime) === true || this.takeOwnName(project, source, base) === source) return false;
    const timeOf = rel => { try { return fs.statSync(this.store.resolve(project, rel)).mtimeMs; } catch { return 0; } };
    if (timeOf(`${from}.png`) <= timeOf(`${base}.png`)) return true;
    const bundle = this.readBundle(project, out), alone = bundle && onlyWidget(bundle, sourceWidgetId(source));
    if (base !== canvasBase(source) || alone) this.store.writeBytes(project, `${base}.png`, fs.readFileSync(this.store.resolve(project, `${from}.png`)));
    else if (bundle) { linesFor(bundle).behind = true; this.store.writeBytes(project, out, JSON.stringify(bundle)); }
    return true;
  }
  hashOfSource(key, stat, text) {
    const known = this.sourceHashes.get(key);
    if (known && known.mtime === stat.mtimeMs && known.size === stat.size) return known.hash;
    const hash = sourceHash(text());
    this.sourceHashes.set(key, { mtime:stat.mtimeMs, size:stat.size, hash });
    return hash;
  }
};
