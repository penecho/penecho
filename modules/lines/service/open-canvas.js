"use strict";
// A Canvas that is open: saving it, its Widgets, and what the person sees of it.
const fs = require("node:fs");
const { randomUUID, randomBytes } = require("node:crypto");
const path = require("node:path");
const F = require("../../projects/format.js");
const { failure, clip } = require("../../projects/store.js");
const { canvasSlides, bundleSigs, sourceHash, keepSources, keepName, linesFor, linesOf, sourcesOf } = require("../../projects/canvas-file.js");
const { CANVAS_SIZE_MOST, NO_CANVAS_SIG, VIEW_OPEN_MS, VIEW_WAIT_MS, pictureOf } = require("./names.js");

module.exports = class OpenCanvas {
  // A Canvas that holds slides can be downloaded as one PowerPoint file from its card.
  canvasSlides(project, relative) {
    const source = this.checkSource(relative);
    if (!this.store.exists(project, source)) throw failure("NOT_FOUND", "That Canvas is not in the folder any more.", 404);
    const file = this.store.resolve(project, source);
    if (fs.statSync(file).size > CANVAS_SIZE_MOST) throw failure("TOO_LARGE", "That Canvas is too large to read its slides.", 413);
    const text = fs.readFileSync(file, "utf8"), slides = canvasSlides(text);
    let name = "";
    try { name = String(JSON.parse(text).name || ""); } catch { /* The file name is enough. */ }
    return { source, title:slides.find(slide => slide.deck)?.deck || name || path.basename(source, ".penecho.json"), slides };
  }
  canvasInfo(project, relative, { doc, haveSha = "", haveRev = "" } = {}) {
    const source = this.checkSource(relative), exists = this.store.exists(project, source);
    let context = "";
    if (doc && this.store.exists(project, doc)) context = clip(this.store.readText(project, doc).text, 12000);
    const cleanHaveSha = typeof haveSha === "string" ? haveSha.trim() : "";
    if (exists && cleanHaveSha) {
      const sig = this.canvasSigOf(project, source);
      if (sig.sha && cleanHaveSha === sig.sha) {
        const meta = this.metaOf(project, source);
        return {
          exists:true, unchanged:true, sha:sig.sha,
          ...(sig.contentSig ? { contentSig:sig.contentSig } : {}),
          ...(sig.widgetsSig ? { widgetsSig:sig.widgetsSig } : {}),
          base:meta.rev || (typeof haveRev === "string" ? haveRev : ""),
          context, picture:pictureOf(source),
        };
      }
    }
    // A Canvas with ink on it is far larger than any text file, so it is read as it is.
    const full = exists ? this.store.resolve(project, source) : "";
    const raw = exists ? fs.readFileSync(full, "utf8") : null;
    const sha = raw !== null ? sourceHash(raw) : "";
    const bundle = raw !== null ? JSON.parse(raw) : null;
    const sigs = bundle ? bundleSigs(bundle) : null;
    if (exists && bundle && sigs) {
      try { this.rememberCanvasSig(project, source, fs.statSync(full), { sha, ...sigs }, bundle); } catch { /* Best-effort cache prime. */ }
    }
    if (exists && cleanHaveSha && sha && cleanHaveSha === sha) {
      return {
        exists:true, unchanged:true, sha,
        ...(sigs?.contentSig ? { contentSig:sigs.contentSig } : {}),
        ...(sigs?.widgetsSig ? { widgetsSig:sigs.widgetsSig } : {}),
        base:(typeof linesOf(bundle)?.rev === "string" && linesOf(bundle).rev) || (typeof haveRev === "string" ? haveRev : ""),
        context, picture:pictureOf(source),
      };
    }
    // `base`: the version of the Canvas a page opened. A save that names it is refused if another page saved since (review finding 6).
    // `behind`: the picture in the folder does not show all of it, so the page draws it again.
    return {
      exists,
      ...(sha ? { sha } : {}),
      ...(sigs?.contentSig ? { contentSig:sigs.contentSig } : {}),
      ...(sigs?.widgetsSig ? { widgetsSig:sigs.widgetsSig } : {}),
      source:bundle,
      base:typeof linesOf(bundle)?.rev === "string" ? linesOf(bundle).rev : "",
      context,
      picture:pictureOf(source),
      ...(linesOf(bundle)?.behind === true ? { behind:true } : {}),
    };
  }
  // The Canvas page saves what it holds. It waits its turn for the file, so it never lands in the middle of a picture being made.
  async saveCanvas(project, body = {}) {
    const sourcePath = this.checkSource(body.path);
    if (body.redraw === true) return this.withCanvas(project, sourcePath, () => this.redrawPicture(project, sourcePath, body));
    if (!body.source || typeof body.source !== "object") throw failure("BAD_CANVAS", "The Canvas could not be read.");
    return this.withCanvas(project, sourcePath, () => this.writeCanvas(project, sourcePath, body));
  }
  // The page that opened a Canvas whose picture was behind drew that picture again, and changed nothing on it. It is taken while the folder's copy is
  // what that page shows: no other page has saved since, and no agent has drawn.
  redrawPicture(project, sourcePath, { png, base, sources, sha:bodySha, contentSig:bodyContentSig, widgetsSig:bodyWidgetsSig }) {
    const picture = pictureOf(sourcePath), bytes = this.pngBytes(png), bundle = bytes && this.readBundle(project, sourcePath);
    if (!bundle) return { picture, taken:false };
    const lines = linesFor(bundle), theirs = sources && typeof sources === "object" ? sources : {};
    if ((lines.rev || "") !== base || Object.entries(sourcesOf(bundle) || {}).some(([id, made]) => theirs[id] !== made)) return { picture, taken:false };
    const sig = this.canvasSigOf(project, sourcePath);
    const meta = this.metaOf(project, sourcePath);
    const clientSha = typeof bodySha === "string" ? bodySha.trim() : null;
    const clientBase = typeof base === "string" ? base : null;
    const clientContentSig = typeof bodyContentSig === "string" && bodyContentSig.trim() ? bodyContentSig.trim() : null;
    const clientWidgetsSig = typeof bodyWidgetsSig === "string" && bodyWidgetsSig.trim() ? bodyWidgetsSig.trim() : null;
    if (this.canvasNeedsReload(meta, sig, { theirs, clientSha, clientBase, clientContentSig, clientWidgetsSig, forWrite:true })) {
      return {
        picture, taken:false, reload:true,
        ...(sig.sha ? { sha:sig.sha } : {}),
        ...(sig.contentSig ? { contentSig:sig.contentSig } : {}),
        ...(sig.widgetsSig ? { widgetsSig:sig.widgetsSig } : {}),
      };
    }
    let sha = sig.sha || "";
    if (lines.behind === true) {
      delete lines.behind;
      const serialized = JSON.stringify(bundle);
      sha = sourceHash(serialized);
      this.store.writeBytes(project, sourcePath, serialized);
      try {
        const stat = fs.statSync(this.store.resolve(project, sourcePath));
        this.rememberCanvasSig(project, sourcePath, stat, { ...sig, sha }, bundle);
      } catch { /* Best-effort cache prime. */ }
    }
    this.store.writeBytes(project, picture, bytes);
    this.fitSoon(project, picture);
    this.sync(project);
    return {
      picture, taken:true,
      ...(sha ? { sha } : {}),
      ...(sig.contentSig ? { contentSig:sig.contentSig } : {}),
      ...(sig.widgetsSig ? { widgetsSig:sig.widgetsSig } : {}),
    };
  }
  async writeCanvas(project, sourcePath, { doc, title, summary, source, png, base, view, sha:bodySha, contentSig:bodyContentSig, widgetsSig:bodyWidgetsSig }) {
    if (view) this.sawCanvas(project, sourcePath, view);
    const picture = pictureOf(sourcePath), moved = this.canvasMoved.get(this.canvasKey(project, sourcePath));
    // The page still has it open under a place it has left. Saving there would make a second Canvas. A new Canvas that takes the same place is another Canvas, and saves.
    if (moved && !this.store.exists(project, sourcePath)) {
      const { id, ...where } = moved;
      if (id && source.id === id) throw Object.assign(moved.deleted ? failure("DELETED", "This Canvas was deleted. Restore it from Deleted to go on.", 410) : failure("MOVED", "This Canvas has moved.", 409), { moved:where });
      this.canvasMoved.delete(this.canvasKey(project, sourcePath));
    }
    // Two pages open on one Canvas: each page's save carries the version it started from. Only a page's save makes a new version:
    // an agent's drawing, a rename or a picture does not, and those are taken into the save below. Another page's save is not (review finding 6).
    if (typeof base === "string") {
      const current = this.metaOf(project, sourcePath).rev;
      if (current && base !== current) throw Object.assign(failure("canvas_changed", "This Canvas was saved from another page since this page opened it.", 409), { body:{ error:"canvas_changed", message:"This Canvas was saved from another page since this page opened it.", current } });
    }
    // What an agent asked for since the page read this Canvas is drawn first, so the folder's copy holds it before the page's copy takes its place.
    for (const file of this.sourceFiles(project, sourcePath)) await this.pictureFrom(project, file);
    const theirs = sourcesOf(source) || {};
    if (this.store.exists(project, sourcePath)) {
      const sig = this.canvasSigOf(project, sourcePath);
      const meta = this.metaOf(project, sourcePath);
      const clientSha = typeof bodySha === "string" ? bodySha.trim() : null;
      const clientBase = typeof base === "string" ? base : null;
      const clientContentSig = typeof bodyContentSig === "string" && bodyContentSig.trim() ? bodyContentSig.trim() : null;
      const clientWidgetsSig = typeof bodyWidgetsSig === "string" && bodyWidgetsSig.trim() ? bodyWidgetsSig.trim() : null;
      const renamed = Boolean(meta.renamed && linesOf(source)?.name !== meta.renamed);
      if (this.canvasNeedsReload(meta, sig, { theirs, renamed, clientSha, clientBase, clientContentSig, clientWidgetsSig, forWrite:true })) {
        const message = "An agent updated this Canvas since this page last loaded it.";
        throw Object.assign(failure("canvas_agent_changed", message, 409), {
          body:{
            error:"canvas_agent_changed", code:"canvas_agent_changed", reload:true, message,
            ...(sig.sha ? { sha:sig.sha } : {}),
            ...(sig.contentSig ? { contentSig:sig.contentSig } : {}),
            ...(sig.widgetsSig ? { widgetsSig:sig.widgetsSig } : {}),
            ...(meta.rev ? { base:meta.rev } : {}),
          },
        });
      }
    }
    // The folder's copy is read only when it holds something the page's copy does not: most saves have nothing to take from it.
    const meta = this.metaOf(project, sourcePath);
    const disk = Array.isArray(source.assets) && ((meta.renamed && linesOf(source)?.name !== meta.renamed) || Object.entries(meta.sources || {}).some(([id, made]) => theirs[id] !== made)) ? this.readBundle(project, sourcePath) : null;
    // Then every Widget an agent drew after the page read the Canvas goes into what the page sent, and a name given elsewhere stays.
    const widgets = disk ? keepSources(source, disk) : [], name = disk ? keepName(source, disk) : "";
    const rev = randomBytes(9).toString("base64url");
    const sigs = bundleSigs(source);
    const lines = linesFor(source);
    lines.rev = rev;
    lines.savedContentSig = sigs.contentSig;
    lines.savedWidgetsSig = sigs.widgetsSig;
    // A save without its picture, or with one that lacks what an agent drew, leaves the picture behind.
    if (png && !widgets.length) delete lines.behind; else lines.behind = true;
    const serialized = JSON.stringify(source);
    const sha = sourceHash(serialized);
    this.store.writeBytes(project, sourcePath, serialized);
    try {
      const stat = fs.statSync(this.store.resolve(project, sourcePath));
      this.rememberCanvasSig(project, sourcePath, stat, { sha, ...sigs }, source);
    } catch { /* Best-effort cache prime. */ }
    const bytes = this.pngBytes(png);
    let pictureMtime, pictureSize;
    // A picture the page drew before it had the agent's drawing would hide that drawing, so the picture made with it stays until the page sends one that shows both.
    // Normal Canvas PNGs are fitted pre-write to avoid a delayed mtime bump, while oversized (>2 MB) noisy PNGs write immediately and defer fitting to fitSoon.
    const SYNC_FIT_MAX_BYTES = 2 * 1024 * 1024;
    if (bytes && (!widgets.length || !this.store.exists(project, picture))) {
      const deferFit = bytes.length > SYNC_FIT_MAX_BYTES;
      const outBytes = deferFit ? bytes : ((await this.fitPicture(bytes).catch(() => bytes)) || bytes);
      this.store.writeBytes(project, picture, outBytes);
      if (deferFit) this.fitSoon(project, picture);
      try {
        const stat = fs.statSync(this.store.resolve(project, picture));
        pictureMtime = Math.round(stat.mtimeMs);
        pictureSize = stat.size;
      } catch { /* Omit picture metadata if stat fails. */ }
    }
    if (bytes && doc && this.store.exists(project, doc)) {
      const text = this.store.readText(project, doc).text, rel = path.relative(path.dirname(doc), picture).split(path.sep).join("/");
      if (!text.includes(`](${rel})`)) {
        const label = clip(title, 120).trim() || path.basename(picture, ".png");
        const block = `![${label}](${rel})${summary ? `\n\n${clip(summary, 2000)}` : ""}`;
        this.store.writeText(project, doc, F.addPicture(text, block));
        this.markSeenIfTopic(project, doc);
      }
      await this.finishSketch(project, doc);
    }
    this.sync(project);
    return {
      picture, base:rev, sha,
      ...(pictureMtime !== undefined ? { pictureMtime, pictureSize } : {}),
      ...(sigs.contentSig ? { contentSig:sigs.contentSig } : {}),
      ...(sigs.widgetsSig ? { widgetsSig:sigs.widgetsSig } : {}),
      changed:widgets.map(widget => widget.id), widgets, sources:sourcesOf(source) || {},
      ...(name ? { name } : {}),
    };
  }
  // What an agent drew on this Canvas since the open page read it, in the shapes saveCanvas answers, writing nothing.
  // `sources` is the page's manifest.extensions["penecho.lines"].sources; `name`, if sent, its manifest.extensions["penecho.lines"].name.
  // The Widgets carry the folder's x/y/w/h: a page that already shows one keeps its own place for it.
  // When `sha` is sent, non-widget agent updates (native raster ink, text boxes, images, object edits) are detected via the open-canvas
  // lazy signature cache and answered with `reload: true` without reading or sending the full bundle on unchanged polls.
  async pullCanvas(project, body = {}) {
    const sourcePath = this.checkSource(body.path), want = this.sawCanvas(project, sourcePath, body.view);
    const answer = await this.pullWidgets(project, sourcePath, body);
    return want ? { ...answer, capture:want } : answer;
  }
  pullWidgets(project, sourcePath, body) {
    const given = body.sources && typeof body.sources === "object" && !Array.isArray(body.sources) ? body.sources : {};
    const theirs = Object.fromEntries(Object.entries(given).filter(([id, made]) => typeof id === "string" && typeof made === "string").slice(0, 1000));
    const clientSha = typeof body.sha === "string" ? body.sha.trim() : null;
    const clientBase = typeof body.base === "string" ? body.base : null;
    const clientContentSig = typeof body.contentSig === "string" && body.contentSig.trim() ? body.contentSig.trim() : null;
    const clientWidgetsSig = typeof body.widgetsSig === "string" && body.widgetsSig.trim() ? body.widgetsSig.trim() : null;
    return this.withCanvas(project, sourcePath, () => {
      if (!this.store.exists(project, sourcePath)) throw failure("NOT_FOUND", "That Canvas is not in the folder any more.", 404);
      // Read the lazy open-canvas signature first on modern polls so a miss primes canvasMetas in the same file read.
      const sig = clientSha !== null ? this.canvasSigOf(project, sourcePath) : NO_CANVAS_SIG;
      const meta = this.metaOf(project, sourcePath);
      const ahead = Object.entries(meta.sources || {}).some(([id, made]) => theirs[id] !== made);
      const renamed = Boolean(meta.renamed && typeof body.name === "string" && body.name !== meta.renamed);
      const reload = this.canvasNeedsReload(meta, sig, { theirs, renamed, clientSha, clientBase, clientContentSig, clientWidgetsSig, forWrite:false });
      const metaFields = clientSha !== null ? {
        ...(sig.sha ? { sha:sig.sha } : {}),
        ...(sig.contentSig ? { contentSig:sig.contentSig } : {}),
        ...(sig.widgetsSig ? { widgetsSig:sig.widgetsSig } : {}),
      } : {};
      if (reload) return { widgets:[], sources:meta.sources || theirs, name:renamed ? meta.renamed : "", reload:true, ...metaFields };
      if (!ahead && !renamed) return { widgets:[], sources:theirs, name:"", ...metaFields };
      const disk = this.readBundle(project, sourcePath);
      if (!disk) return { widgets:[], sources:theirs, name:"", ...metaFields };
      const page = { assets:[], manifest:{ extensions:{ "penecho.lines":{ sources:{ ...theirs }, ...(typeof body.name === "string" ? { name:body.name } : {}) } } } };
      const widgets = ahead ? keepSources(page, disk) : [], name = renamed ? keepName(page, disk) : "";
      return { widgets, sources:sourcesOf(page) || {}, name, ...metaFields };
    });
  }
  // ---------- What the person sees on an open Canvas ----------
  // The open page says what part of the Canvas is on its screen each time it looks for new drawings (every 4 s while in front).
  // An agent asking for the view (GET /api/draw?view=1) is answered by that page with a picture of it, on its next look,
  // so no agent starts a browser of its own to see the Canvas (PE-539). Asked for and not taken, a view request is the page's id.
  sawCanvas(project, sourcePath, view) {
    const key = `${project.id}:${sourcePath}`, box = view && typeof view === "object" ? Object.fromEntries(["x", "y", "w", "h"].map(k => [k, Math.round(Number(view[k]))])) : null;
    this.openCanvases ||= new Map();
    this.openCanvases.set(key, { project, path:sourcePath, at:Date.now(), box:box && Object.values(box).every(Number.isFinite) && box.w > 0 && box.h > 0 ? box : null });
    if (this.openCanvases.size > 50) this.openCanvases.delete(this.openCanvases.keys().next().value);
    return [...(this.viewWants?.entries() || [])].find(([, w]) => w.key === key)?.[0] || "";
  }
  // The Canvas open in front now: this one, or else the one of this project (or any) that looked last.
  openCanvas(project, sourcePath = "") {
    const fresh = [...(this.openCanvases?.values() || [])].filter(o => Date.now() - o.at < VIEW_OPEN_MS && (!project || o.project.id === project.id) && (!sourcePath || o.path === sourcePath));
    return fresh.sort((a, b) => b.at - a.at)[0] || null;
  }
  async canvasView(project, sourcePath = "", { wait = VIEW_WAIT_MS } = {}) {
    const open = this.openCanvas(project, sourcePath), saved = project && sourcePath && this.store.exists(project, pictureOf(sourcePath)) ? path.join(project.docsPath, pictureOf(sourcePath)) : "";
    if (!open) return { png:"", why:"No PenEcho page has this Canvas open in front right now.", ...(saved ? { saved } : {}) };
    const id = randomUUID(), key = `${open.project.id}:${open.path}`;
    this.viewWants ||= new Map();
    const got = await new Promise(resolve => {
      const timer = setTimeout(() => { this.viewWants.delete(id); resolve(null); }, wait);
      this.viewWants.set(id, { key, resolve:value => { clearTimeout(timer); this.viewWants.delete(id); resolve(value); } });
    });
    const where = { project:open.project.id, canvas:open.path.replace(/^files\//, "").replace(/\.penecho\.json$/, "").replace(/\/canvas$/, ""), file:path.join(open.project.docsPath, open.path) };
    const savedHere = this.store.exists(open.project, pictureOf(open.path)) ? path.join(open.project.docsPath, pictureOf(open.path)) : "";
    if (!got?.png) return { png:"", why:got?.error || "The open Canvas did not answer in time.", ...where, ...(open.box ? { box:open.box } : {}), ...(savedHere ? { saved:savedHere } : {}) };
    return { png:got.png, box:got.box, ...where };
  }
  // The open page's answer: its view as a PNG with Canvas coordinates on a grid, kept where the agent can read it.
  takeView(project, body = {}) {
    const sourcePath = this.checkSource(body.path), want = this.viewWants?.get(String(body.id || ""));
    if (!want || want.key !== `${project.id}:${sourcePath}`) return { taken:false };
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.png || ""));
    if (!m) { want.resolve({ error:String(body.error || "The open Canvas could not make a picture of its view.").slice(0, 300) }); return { taken:true }; }
    const file = path.join(this.directory, "views", project.id, `${sourcePath.replace(/^files\//, "").replace(/\.penecho\.json$/, "").replace(/[^\p{L}\p{N}._-]+/gu, "_")}.png`);
    fs.mkdirSync(path.dirname(file), { recursive:true });
    fs.writeFileSync(file, Buffer.from(m[1], "base64"));
    const r = body.region || {}, box = Object.fromEntries([["x", r.x], ["y", r.y], ["w", r.width], ["h", r.height]].map(([k, v]) => [k, Math.round(Number(v) || 0)]));
    want.resolve({ png:file, box });
    return { taken:true };
  }
  markSeenIfTopic(project, doc) {
    const m = String(doc).match(/^(?:lines|topics)\/([^/]+)\.md$/);
    if (m && this.seen[project.id]?.[m[1]] && this.isLine(project, m[1])) this.markSeen(project, m[1]);
  }
  // A Topic that asked for a picture is finished once the picture exists.
  async finishSketch(project, doc) {
    const m = String(doc).match(/^(?:lines|topics)\/([^/]+)\.md$/);
    if (!m || !this.isLine(project, m[1])) return;
    const md = this.readDoc(project, m[1]), parsed = F.parseLine(md), step = parsed.steps.find(s => !s.done && s.kind !== "orch-review");
    if (step?.kind !== "sketch") return;
    this.writeDoc(project, m[1], F.setFront(F.updateSteps(md, steps => { F.closeStep(steps[step.index], { slug:m[1], took:F.nowLabel(), summary:"Drawn on the Canvas", hasDetail:false }); }), { status:"working", why:null }));
    await this.next(project, m[1]);
  }
};
