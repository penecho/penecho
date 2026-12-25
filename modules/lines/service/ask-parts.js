"use strict";
// What an Ask brings along: other Lines, files, Canvases and what is on the clipboard.
const { spawn } = require("../../agents/agent-process.js");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const Git = require("../../../packages/platform/git.js");
const { failure } = require("../../projects/store.js");
const { unpackPptxToDir, unpackedDirFor } = require("../../documents/pptx-extract.js");
const { ensureWritableCacheDir, resolveCacheDir, sweepCacheBucket } = require("../../../packages/platform/temp-cache.js");
const NOTE_CARD = require("../../../packages/shared/note-card.js");
const { canvasSlides, pictureBase, sourceWidgetId, namedWidget, widgetFiles, inkBox, canvasLayout, renderBundlePng, widgetsRenderable, previewPng, linesOf, sourcesOf } = require("../../projects/canvas-file.js");
const { ARCHIVED, NOTES, changedNode, isSeen, openSteps, wantsPictureAsk } = require("./steps.js");
const { COPY_FILES_SCRIPT, pictureOf } = require("./names.js");

module.exports = class AskParts {
  // What the box refers to, as lines for the new Ask. Something that has gone since is left out.
  referLines(project, slug, ids = []) {
    const steps = F.parseLine(this.readDoc(project, slug)).steps, wanted = Array.isArray(ids) ? [...new Set(ids)].slice(0, 8) : [];
    return wanted.map(id => steps.find(s => s.id === id && !F.isUnsent(s))).filter(Boolean).map(s => F.referLine(slug, s, s.kind !== "ask" && this.store.exists(project, this.stepDetail(project, slug, s))));
  }
  // What an agent is told about them, whichever way it gets the Ask. A Work's full details stay in their file, a read away.
  refersText(project, doc, ask) {
    const full = href => this.store.full(project, L.fromLine(decodeURI(href)));
    return (ask.refers || []).map(ref => {
      const target = F.referTarget(doc, ref), pictures = (target?.pictures || []).filter(link => !/^[a-z]+:/i.test(link.href)).map(link => full(link.href));
      return F.referText({ label:ref.label, file:full(ref.href), words:target ? F.stepWords(target) : ref.words, pictures });
    });
  }
  addRefers(project, slug, step, ids) {
    const lines = this.referLines(project, slug, ids);
    if (!lines.length) return 0;
    this.unsentStep(project, slug, step);
    this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => {
      const ask = steps.find(s => s.id === step);
      if (ask) ask.body = lines.reduce(F.withRefer, ask.body);
    }));
    this.markSeen(project, slug);
    this.sync(project);
    return lines.length;
  }
  unsentStep(project, slug, step) {
    const doc = F.parseLine(this.readDoc(project, slug)), ask = doc.steps.find(s => s.id === step && F.isUnsent(s));
    if (!ask) throw failure("NOT_FOUND", "This has already gone to an agent.", 404);
    return { doc, ask };
  }
  // Whether this Line's branch has unmerged commits (or a pending merge target), so finishing/dropping drafts keeps it `ready`.
  async branchReadyState(project, doc) {
    if (doc.front["merge into"]) return { ready:true, unknown:false, why:`Not merged into ${doc.front["merge into"]} yet` };
    const g = this.lineGit(project, doc);
    const code = this.codePath(g), branch = doc.front.branch;
    if (!code || !branch) return { ready:false, unknown:false, why:null };
    try {
      const ahead = await Git.aheadCount(code, doc.front.base || this.trunkOf(g), branch);
      if (ahead === null || ahead === undefined) return { ready:false, unknown:true, why:null };
      return ahead > 0 ? { ready:true, unknown:false, why:null } : { ready:false, unknown:false, why:null };
    } catch {
      return { ready:false, unknown:true, why:null };
    }
  }
  // Completion confirmed by the person, including work done by another worker.
  // It certifies this Ask only; it never starts or stops an agent or a merge.
  async finishUnsent(project, slug, { step } = {}) {
    const original = this.readDoc(project, slug), beforeHash = F.hashText(original), doc = F.parseLine(original);
    const md = F.finishUnsentAsk(original, String(step || ""));
    if (md === null) throw failure("NOT_UNSENT", "This Ask is no longer waiting to be sent. Refresh the Task and check its status.", 409);
    if (ARCHIVED.has(doc.status)) throw failure("ARCHIVED", "Reopen this Task before marking the Ask finished and reviewed.", 409);
    const after = F.parseLine(md);
    let next = md;
    if (!this.hasPendingWork(project, slug, after)) {
      const br = await this.branchReadyState(project, after);
      if (this.ownerLost()) return;
      const latestMd = this.readDoc(project, slug);
      if (F.hashText(latestMd) !== beforeHash) throw failure("CONFLICT", "This Task changed while finishing the Ask. Refresh and try again.", 409);
      if (this.hasPendingWork(project, slug, after)) throw failure("CONFLICT", "A new Run arrived while finishing the Ask. Refresh and try again.", 409);
      if (br.ready) next = F.setFront(md, { status:"ready", why:br.why });
      else if (!br.unknown && doc.status !== "ready") next = F.setFront(md, { status:"done", why:null, finished:doc.front.finished || F.nowLabel() });
    }
    this.writeDoc(project, slug, next);
    this.markSeen(project, slug);
    this.sync(project);
  }
  hasPendingWork(project, slug, doc) {
    const key = this.key(project, slug);
    if (doc.steps.some(s => F.isUnsent(s) || (!s.done && s.kind !== "orch-review")) || this.lineQuestionsState(project, slug, doc).allQuestions.some(q => !q.ticked)
      || this.heldWorks(project, slug).length > 0 || this.orphansOf(project, slug).length > 0 || this.startsNow.has(key) || Boolean(this.live.get(key)?.size)) return true;
    for (const r of this.projectConversations(project)) {
      if (r.projectId === project.id && r.slug === slug && (r.active || r.turnOpen) && this.conversations.isActive(r)) return true;
    }
    return false;
  }
  // Copies the words and the paths of the pictures, and with context this Topic's file. It only copies: openForPaste is what goes to the app, once the page has finished with the clipboard, and pressing Send there stays yours.
  async pasteUnsent(project, slug, { step, agent = "", context = false, refers = [] } = {}, { local = true } = {}) {
    const key = this.key(project, slug);
    this.unsentStep(project, slug, step);
    if (!context && this.runs.has(key)) throw failure("BUSY", "An agent is working on this here. Wait for it to finish, or stop it first.", 409);
    // Quotes waiting in the box go on the Ask being pasted, so what is copied says what it is about.
    const referred = this.addRefers(project, slug, step, refers);
    const { doc, ask } = this.unsentStep(project, slug, step);
    const avail = this.agents.available().filter(a => a.available), chosen = this.presets?.defaultPreset()?.agent;
    const usual = (chosen && avail.some(a => a.id === chosen) ? chosen : "") || project.defaultAgent || avail[0]?.id || "";
    const last = this.conversationOf(project, slug, doc), who = context ? "" : agent || last?.agent || usual;
    if (!who && !context) throw failure("NO_AGENT", "No agent is installed here.");
    const session = this.sessions[key]?.[who], full = rel => this.store.full(project, rel), files = this.askFiles(project, ask);
    // Back into this line's own conversation, it is already where it works. Anywhere else, the folder settles the branch, and the words say so, because an app may not start in that exact folder.
    const place = session?.id && !context ? null : await this.placeForLine(project, slug, doc);
    const text = F.handoffText({ words:ask.text, files, refers:this.refersText(project, doc, ask), where:place ? F.workInText(place.folder, place.branch) : "", topic:context ? full(L.linePath(slug)) : "", readme:wantsPictureAsk(ask.text) && this.store.exists(project, "README.md") ? full("README.md") : "", make:ask.make ? F.makeSay(ask.make, full(`files/${slug}`), full(".penecho/ppt-slides.md"), ask.make.kind === "card" ? NOTE_CARD.NOTE_CONTRACT : "", full(".penecho/design-prototype.md"), full(".penecho/ui-templates.md"), { askText:ask.text, suggestTemplates:this.playbooks ? this.playbooks.getRules().suggestTemplates !== false : true, semanticEncoder:this.semanticEncoder, uiTemplates:this.uiTemplates, slideTemplates:this.slideTemplates }) : "" });
    const out = { text, referred, agent:who, app:context ? "" : this.agents.nameOf?.(who) || who, context:Boolean(context), copied:false, terminal:"", attachments:0, branch:place?.branch || "", folder:place?.folder || "" };
    if (!local) return out;
    out.copied = await this.copyToClipboard(text);
    if (this.clipboardFiles || process.platform === "darwin") out.attachments = files.filter(file => fs.existsSync(file)).length;
    // An agent with no app of its own is picked up in a terminal, so what to run comes back for the hint.
    if (session?.id && !this.agents.desktop?.(who, session.id)) out.terminal = this.agents.terminal?.(who, session.id) || "";
    return out;
  }
  askFiles(project, ask) {
    return F.linksIn(ask.body).map(link => L.fromLine(decodeURI(link.href))).filter(rel => rel.startsWith("files/")).map(rel => this.store.full(project, rel));
  }
  // What an agent is told of an Ask: its words with what they refer to, and where its files and pictures are.
  askSaid(project, doc, ask) { return [ask.text, ...this.refersText(project, doc, ask)].filter(Boolean).join("\n"); }
  askFilePaths(project, ask) {
    // Only files and pictures explicitly attached to the Ask are sent up front; a bound Canvas's overview PNG is read on demand.
    return [...ask.files, ...ask.pictures].filter(link => !/^[a-z]+:/i.test(link.href)).map(link => this.store.full(project, L.fromLine(link.href)));
  }
  tempCacheDir({ writable = false } = {}) {
    if (writable && this.verifiedCacheDir) {
      try { fs.mkdirSync(this.verifiedCacheDir, { recursive: true, mode: 0o700 }); return this.verifiedCacheDir; }
      catch { this.verifiedCacheDir = ""; }
    }
    const opts = { cacheDir: this.cacheDirOption || "", stateDir: this.directory || "", home: this.home || os.homedir() };
    if (!writable) return this.verifiedCacheDir || resolveCacheDir(opts);
    this.verifiedCacheDir = ensureWritableCacheDir(opts);
    return this.verifiedCacheDir;
  }
  pptxCacheDir({ writable = false } = {}) {
    const bucket = path.join(this.tempCacheDir({ writable }), "unpacked", "pptx");
    if (writable) fs.mkdirSync(bucket, { recursive: true, mode: 0o700 });
    return bucket;
  }
  sweepUnpackedCache(keepNames = null) {
    if (this.cloudOnly) return null;
    try { return sweepCacheBucket(this.pptxCacheDir(), { keepNames }); }
    catch { return null; }
  }
  // Auto-unpack any attached .pptx files into PenEcho's OS-authorized cache directory (outside user docs/source
  // folders, automatically swept by TTL + LRU cap) so agents read structured JSON, exact chart/Excel numbers,
  // SmartArt, and pre-sized images directly without writing unzip scripts.
  async preparePptxAttachments(project, files = []) {
    if (this.cloudOnly || !Array.isArray(files) || !files.length) return "";
    const seen = new Set();
    const keepNames = new Set();
    const entries = [];
    let cacheDir = "";
    for (const file of files) {
      if (typeof file !== "string" || !/\.pptx$/i.test(file) || seen.has(file)) continue;
      seen.add(file);
      try {
        if (!fs.statSync(file).isFile()) continue;
        cacheDir ||= this.tempCacheDir({ writable: true });
        const outDir = unpackedDirFor(file, { cacheDir });
        const cacheKey = path.basename(outDir);
        const cacheImagePrefix = `penecho-cache://pptx/${cacheKey}/assets/`;
        const res = await unpackPptxToDir(file, outDir, { cacheImagePrefix, sweep: false });
        keepNames.add(cacheKey);
        const slideCount = res?.deck?.totalSlides || 0;
        entries.push(
          `- ${path.basename(file)} (${slideCount} slides):\n`
          + `  All slides (read this first — full text, tables, charts, notes & image paths): ${res.slidesMdPath}\n`
          + `  Summary & media index: ${res.summaryPath}\n`
          + `  Full deck JSON (coordinates & raw chart/Excel data): ${res.deckJsonPath}\n`
          + `  Per-slide JSON: ${res.slidesDir}\n`
          + `  Optimized images: ${path.join(res.outDir, "assets")} (master/layout logos separated in assets/master/)\n`
          + `  Slide <img src> prefix: ${res.cacheImagePrefix}`,
        );
      } catch {
        // Best-effort: never block a Work if a PPTX archive is malformed or unreadable.
      }
    }
    if (keepNames.size) this.sweepUnpackedCache(keepNames);
    if (!entries.length) return "";
    return [
      "Pre-extracted PowerPoint content (read slides.md and summary.md directly — do not write unzip, python-pptx, or JSON-dump scripts):",
      ...entries,
      "When writing PenEcho slides (*.slide-NN.html), reference unpacked images with <img src=\"penecho-cache://pptx/<key>/assets/...\"> (or relative paths for images inside the Line's files folder); PenEcho inlines them automatically so you never paste base64.",
    ].join("\n");
  }
  // The Canvas this line's run draws on, its picture made fresh first: what an agent drew since it was saved, or strokes saved before the 6s browser PNG, is rendered now.
  async runCanvas(project, slug, source = this.lineCanvas(project, slug)) {
    if (!source) return null;
    const picture = pictureOf(source);
    const open = this.openCanvas(project, source);
    let widgets = [], ink = null, layout = null;
    await this.withCanvas(project, source, async () => {
      for (const file of this.sourceFiles(project, source)) await this.pictureFrom(project, file, [], { now:true });
      const bundle = this.readBundle(project, source);
      const hasPicture = this.store.exists(project, picture);
      let needsRender = !hasPicture;
      if (!needsRender && linesOf(bundle)?.behind === true) {
        if (this.cloudOnly) needsRender = true;
        else {
          try {
            const srcStat = fs.statSync(this.store.resolve(project, source));
            const picStat = fs.statSync(this.store.resolve(project, picture));
            needsRender = picStat.mtimeMs <= srcStat.mtimeMs + 50;
          } catch { needsRender = true; }
        }
      }
      if (needsRender && bundle) {
        const widgetPngs = new Map();
        for (const file of this.sourceFiles(project, source)) {
          const pngRel = `${pictureBase(file)}.png`;
          if (this.store.exists(project, pngRel)) {
            try { widgetPngs.set(sourceWidgetId(file), fs.readFileSync(this.store.resolve(project, pngRel))); } catch { /* Outline fallback. */ }
          }
        }
        const rendered = await renderBundlePng(bundle, { widgetPngs }).catch(() => null)
          || (!hasPicture ? await previewPng(bundle) : null);
        if (rendered) {
          this.store.writeBytes(project, picture, rendered);
          if (!this.cloudOnly) {
            try {
              const bump = new Date(Math.max(Date.now(), fs.statSync(this.store.resolve(project, source)).mtimeMs + 100));
              fs.utimesSync(this.store.resolve(project, picture), bump, bump);
            } catch { /* Best-effort mtime stamp. */ }
          }
        }
      }
      widgets = this.widgetSources(project, source);
      layout = await canvasLayout(bundle || this.readBundle(project, source), open?.box || null).catch(() => null);
      ink = layout?.ink ?? await inkBox(bundle || this.readBundle(project, source)).catch(() => null);
    }).catch(() => {});
    const latestOpen = this.openCanvas(project, source) || open;
    const hasPic = this.store.exists(project, picture);
    return {
      live:Boolean(latestOpen), box:latestOpen?.box || null, viewport:layout?.viewport || latestOpen?.box || null,
      occupied:layout?.occupied || [], blankSpots:layout?.blankSpots || [],
      title:this.canvasTitle(project, source) || this.metaOf(project, source).name || "Canvas", file:path.join(project.docsPath, source), project:project.id,
      picture:hasPic ? path.join(project.docsPath, picture) : "", relPicture:hasPic ? picture : "", cloudOnly:Boolean(this.cloudOnly),
      name:source.replace(/^files\//, "").replace(/\.penecho\.json$/, "").replace(/\/canvas$/, ""), widgets, ink,
    };
  }
  // When a Work finishes on a Canvas that is not open in front (`behind: true`), refresh its overview PNG on disk
  // so Canvases / My Canvases shows what was drawn instead of waiting for someone to open the Canvas page again.
  async refreshBackgroundCanvasPicture(project, source) {
    if (!source || this.openCanvas(project, source)) return false;
    const picture = pictureOf(source);
    let updated = false;
    await this.withCanvas(project, source, async () => {
      if (this.openCanvas(project, source)) return;
      const bundle = this.readBundle(project, source);
      if (!bundle || linesOf(bundle)?.behind !== true) return;
      if (canvasSlides(bundle).length > 1) return;
      const hasPicture = this.store.exists(project, picture);
      if (hasPicture && !this.cloudOnly) {
        try {
          const srcStat = fs.statSync(this.store.resolve(project, source));
          const picStat = fs.statSync(this.store.resolve(project, picture));
          if (picStat.mtimeMs > srcStat.mtimeMs + 50) return;
        } catch { /* Fall through to render. */ }
      }
      const widgetPngs = new Map();
      for (const file of this.sourceFiles(project, source)) {
        const pngRel = `${pictureBase(file)}.png`;
        if (this.store.exists(project, pngRel)) {
          try { widgetPngs.set(sourceWidgetId(file), fs.readFileSync(this.store.resolve(project, pngRel))); } catch { /* Outline fallback. */ }
        }
      }
      if (hasPicture && !widgetsRenderable(bundle, widgetPngs)) return;
      const rendered = await renderBundlePng(bundle, { widgetPngs }).catch(() => null)
        || (!hasPicture ? await previewPng(bundle) : null);
      if (!rendered) return;
      this.store.writeBytes(project, picture, rendered);
      if (!this.cloudOnly) {
        try {
          const bump = new Date(Math.max(Date.now(), fs.statSync(this.store.resolve(project, source)).mtimeMs + 100));
          fs.utimesSync(this.store.resolve(project, picture), bump, bump);
          this.changed(project, [this.store.place(project, picture)]);
        } catch { /* Best-effort mtime stamp. */ }
      }
      updated = true;
    }).catch(() => {});
    return updated;
  }
  // Canvases linked to this Task whose overview PNG may be behind after a Work finishes:
  // the Ask's Canvas (if sent from Canvas), any Canvas in files/<slug>/, and any Canvas pictured on the Task.
  lineBackgroundCanvases(project, slug, doc, step) {
    const out = new Set();
    const add = rel => {
      if (rel && rel.endsWith(".penecho.json") && this.store.exists(project, rel)) out.add(rel);
    };
    add(this.stepCanvas(doc, step));
    add(this.lineCanvas(project, slug));
    const prefix = `files/${slug}/`;
    if (this.cloudOnly) {
      for (const f of this.store.walk(project)) if (f.path.startsWith(prefix) && f.path.endsWith(".penecho.json")) out.add(f.path);
    } else {
      try {
        const dir = this.store.resolve(project, `files/${slug}`);
        for (const name of fs.readdirSync(dir)) {
          if (name.endsWith(".penecho.json")) add(`${prefix}${name}`);
        }
      } catch { /* No files folder for this Task yet. */ }
    }
    for (const s of doc?.steps || []) {
      add(s.canvas?.path);
      for (const p of s.pictures || []) {
        const raw = String(p.href || "").trim();
        if (!raw || /^(?:https?:|data:|blob:)/i.test(raw)) continue;
        const resolved = path.posix.normalize(path.posix.join("lines", raw));
        if (/^files\/.+\.png$/i.test(resolved)) add(resolved.replace(/\.png$/i, ".penecho.json"));
      }
    }
    return [...out];
  }
  // Every Widget on a Canvas with the file that changes it in place (R9). One drawn on the Canvas itself (Canvas AI, by hand) has no file,
  // so it is written out as `<canvas>+widget-N.explorer.html` (or .diagram.json), dated before the Canvas so writing it redraws nothing.
  // A file an agent already sent back stays as it sent it. The Canvas file's turn is held by the caller.
  widgetSources(project, source) {
    const bundle = this.readBundle(project, source);
    if (!bundle) return [];
    const sources = sourcesOf(bundle) || {}, files = new Map(this.sourceFiles(project, source).map(rel => [sourceWidgetId(rel), rel]));
    // A file of an agent's own name is always its Widget's; a written-out one, until the agent sends it back, follows the Widget.
    const sent = id => files.has(id) && (!namedWidget(files.get(id)) || typeof sources[id] === "string");
    let canvasTime = Date.now();
    try { canvasTime = fs.statSync(this.store.resolve(project, source)).mtimeMs; } catch { /* Now, then. */ }
    for (const w of widgetFiles(bundle, source.replace(/\.penecho\.json$/, ""), sent)) {
      try {
        const had = files.get(w.id);
        if (had && had !== w.source) this.changed(project, [this.store.place(project, had)]);
        if (had && had !== w.source) fs.rmSync(this.store.resolve(project, had), { force:true });
        let now = null;
        try { now = fs.readFileSync(this.store.resolve(project, w.source), "utf8"); } catch { /* New. */ }
        if (now !== w.text) this.store.writeBytes(project, w.source, Buffer.from(w.text));
        const old = new Date(canvasTime - 2000);
        fs.utimesSync(this.store.resolve(project, w.source), old, old);
        this.changed(project, [this.store.place(project, w.source)]);
        files.set(w.id, w.source);
      } catch { /* That one has no file this time. */ }
    }
    return bundle.assets.filter(a => a?.kind === "widget" && files.has(a.metadata?.widgetId)).map(a => {
      let title = "", box = null;
      try {
        const w = JSON.parse(Buffer.from(a.dataBase64, "base64").toString("utf8"));
        title = String(w.title || "").replace(/\s+/g, " ").trim().slice(0, 120);
        if ([w.x, w.y, w.w, w.h].every(Number.isFinite)) box = { x:Math.round(w.x), y:Math.round(w.y), w:Math.round(w.w), h:Math.round(w.h) };
      } catch { /* Untitled. */ }
      return { id:a.metadata.widgetId, title, file:path.join(project.docsPath, files.get(a.metadata.widgetId)), ...(box ? { box } : {}) };
    });
  }
  // The Canvas a step belongs to: an Ask's own, or for work the latest Ask it answers that came from one.
  stepCanvas(doc, step) {
    if (!step) return "";
    if (step.kind === "ask") return step.canvas?.path || "";
    if (!F.AGENT_LIKE(step)) return "";
    const asks = F.asksFor(doc.steps, step);
    const ask = asks.findLast(a => a.canvas?.path) || (asks.length ? null : doc.steps.slice(0, step.index).reverse().find(F.isSentAsk));
    return ask?.canvas?.path || "";
  }
  // The files get a paste of their own, which puts them in the agent's box as attachments. Words on the clipboard beside files never arrive: Chromium, which these apps run on, hands over only the files.
  async pasteUnsentFiles(project, slug, { step } = {}) {
    const { ask } = this.unsentStep(project, slug, step), files = this.askFiles(project, ask).filter(file => fs.existsSync(file));
    return { count:files.length, copied:files.length > 0 && await this.copyFilesToClipboard(files) };
  }
  // The same paste for whatever Copy took from an Ask or a Work. Only files in the docs folder that are still there go on the clipboard.
  async copyFiles(project, { paths } = {}) {
    const files = (Array.isArray(paths) ? paths : []).flatMap(rel => { try { const file = this.store.resolve(project, rel); return fs.statSync(file).isFile() ? [file] : []; } catch { return []; } });
    return { count:files.length, copied:files.length > 0 && await this.copyFilesToClipboard(files) };
  }
  // For a page whose window may not use the clipboard itself.
  async copyWords({ text } = {}) {
    return { copied:typeof text === "string" && text.length > 0 && await this.copyToClipboard(text) };
  }
  copyFilesToClipboard(files) {
    if (this.clipboardFiles) return Promise.resolve(this.clipboardFiles(files)).then(() => true, () => false);
    if (process.platform !== "darwin") return Promise.resolve(false);
    return new Promise(resolve => {
      let child;
      try { child = spawn("osascript", ["-l", "JavaScript", "-e", COPY_FILES_SCRIPT, ...files], { stdio:"ignore" }); } catch { resolve(false); return; }
      child.on("error", () => resolve(false));
      child.on("close", code => resolve(code === 0));
    });
  }
  copyToClipboard(text) {
    if (this.clipboard) return Promise.resolve(this.clipboard(text)).then(() => true, () => false);
    const name = { darwin:"pbcopy", win32:"clip" }[process.platform];
    if (!name) return Promise.resolve(false);
    return new Promise(resolve => {
      let child;
      try { child = spawn(name, [], { stdio:["pipe", "ignore", "ignore"], windowsHide:true }); } catch { resolve(false); return; }
      child.on("error", () => resolve(false));
      child.on("close", code => resolve(code === 0));
      child.stdin.on("error", () => {});
      child.stdin.end(text);
    });
  }
  // Taken back. A Topic that holds nothing else goes to Deleted with it, unless its branch has unmerged commits (which stay `ready`).
  async dropUnsent(project, slug, { step, seen } = {}) {
    const original = this.readDoc(project, slug), beforeHash = F.hashText(original);
    const { doc, ask } = this.unsentStep(project, slug, step);
    if (!isSeen(doc, ask, seen)) throw changedNode();
    if (doc.steps.length === 1) {
      // A dedicated merge Line shares its source branch. Cancelling its only draft leaves that branch with the source Line. An archived one is merged or given up.
      const br = ARCHIVED.has(doc.status) || (doc.front["merge of"] && doc.front["merge into"])
        ? { ready:false, unknown:false } : await this.branchReadyState(project, doc);
      if (this.ownerLost()) return { ok:true, lineDeleted:false };
      if (F.hashText(this.readDoc(project, slug)) !== beforeHash) throw failure("CONFLICT", "This Task changed before the draft could be removed. Refresh and try again.", 409);
      if (this.hasActiveOwner(project, slug)) throw failure("BUSY", "This Task is still running. Wait for its agent to finish before closing it.", 409);
      if (br.ready || br.unknown) {
        this.unname(project, slug, doc, ask);
        this.cutUnsent(project, slug, doc, step, { ready:br.ready ? br : null });
        this.dropMerge(project, slug, step);
        this.releaseFiles(project, slug, doc, ask);
        this.sync(project);
        return { ok:true, lineDeleted:false };
      }
      this.dropMerge(project, slug, step);
      await this.act(project, slug, "delete", { confirm:slug, baseHash:this.store.readText(project, L.linePath(slug)).hash });
      return { ok:true, lineDeleted:true };
    }
    this.unname(project, slug, doc, ask);
    const needsSettle = this.cutUnsent(project, slug, doc, step);
    if (ARCHIVED.has(doc.status)) this.dropArchived(project, slug);
    this.dropMerge(project, slug, step);
    this.releaseFiles(project, slug, doc, ask);
    if (needsSettle) await this.settle(project, slug);
    else this.sync(project);
    return { ok:true, lineDeleted:false };
  }
  cutUnsent(project, slug, doc, step, { ready = null, keepEmpty = false } = {}) {
    const left = doc.steps.filter(s => s.id !== step);
    let md = F.updateSteps(this.readDoc(project, slug), steps => {
      const idx = steps.findIndex(s => s.id === step && F.isUnsent(s));
      if (idx < 0) throw failure("CONFLICT", "This Ask is no longer waiting to be sent.", 409);
      steps.splice(idx, 1);
    });
    let needsSettle = false;
    if (ready?.ready) {
      md = F.setFront(md, { status:"ready", why:ready.why });
    } else if (!left.some(F.isUnsent) && doc.status === "waiting" && !/^Out of credits/i.test(doc.front.why || "")
      && (doc.front.why === F.NOT_SENT || (!doc.questions.length && !openSteps(left).length))) {
      if (!left.some(s => s.kind === "ask" || F.AGENT_LIKE(s)) && !doc.front["merge into"] && (!doc.front.branch || (keepEmpty && !left.length))) md = F.setFront(md, { status:NOTES, why:null });
      else {
        needsSettle = true;
        md = F.setFront(md, { status:doc.front["merge into"] ? "ready" : "done", why:doc.front["merge into"] ? `Not merged into ${doc.front["merge into"]} yet` : null });
      }
    }
    this.writeDoc(project, slug, md);
    this.markSeen(project, slug);
    return needsSettle;
  }
  // An Ask's attachments wait where any new attachment does once it leaves the line, or they would read as something the line's work made. One that something else on the line also shows stays where it is.
  releaseFiles(project, slug, doc, ask) {
    const elsewhere = doc.steps.filter(s => s.id !== ask.id).flatMap(s => F.linksIn(s.body)).map(link => link.href);
    return [...ask.pictures, ...ask.files].flatMap(link => {
      const rel = L.fromLine(decodeURI(link.href));
      if (!rel.startsWith("files/") || !this.store.exists(project, rel)) return [];
      const moves = rel.startsWith(`files/${slug}/`) && !elsewhere.includes(link.href);
      return [{ name:link.name, image:link.image, path:moves ? this.takeFile(project, "_incoming", { path:rel, name:path.basename(rel) }) : rel }];
    });
  }
  // A Line's own composer can hold the only Ask while it is being edited.
  async takeUnsent(project, slug, { step, keepLine = false } = {}) {
    const beforeEntry = this.store.readText(project, L.linePath(slug)), beforeHash = beforeEntry.hash;
    const { doc, ask } = this.unsentStep(project, slug, step);
    const br = doc.steps.length === 1 ? await this.branchReadyState(project, doc) : { ready:false, unknown:false };
    if (this.ownerLost()) throw failure("CLOSING", "PenEcho is shutting down.", 503);
    if (this.store.readText(project, L.linePath(slug)).hash !== beforeHash) {
      throw failure("CONFLICT", "This Task changed before the draft could be taken back. Refresh and try again.", 409);
    }
    const alone = keepLine !== true && doc.steps.length === 1 && !br.ready && !br.unknown;
    // Its attachments are set aside first: deleting a line takes its files folder with it.
    const files = alone ? this.releaseFiles(project, slug, doc, ask) : null;
    let needsSettle = false;
    if (alone) { this.dropMerge(project, slug, step); await this.act(project, slug, "delete", { confirm:slug, baseHash:beforeHash }); }
    else { needsSettle = this.cutUnsent(project, slug, doc, step, { ready:br.ready ? br : null, keepEmpty:keepLine === true }); this.dropMerge(project, slug, step, { keep:true }); }
    const released = files || this.releaseFiles(project, slug, doc, ask);
    if (needsSettle) await this.settle(project, slug);
    else this.sync(project);
    return { text:ask.text, alone, files:released };
  }
  // You drew on a picture of an Ask that has not gone anywhere yet, so that Ask now holds what you drew, where the picture was.
  swapUnsentPicture(project, slug, { step, from, to } = {}) {
    this.unsentStep(project, slug, step);
    const was = String(from || ""), now = String(to || "");
    if (!/^files\//.test(now) || !this.store.exists(project, now)) throw failure("NOT_FOUND", "That picture is not in the folder.", 404);
    this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => {
      const ask = steps.find(s => s.id === step);
      if (ask) ask.body = ask.body.split("\n").map(line => F.isLinkOnly(line) && F.linksIn(line).some(link => L.fromLine(decodeURI(link.href)) === was) ? F.linkMd(path.basename(now), `../${now}`, "image/png") : line).join("\n");
    }));
    this.markSeen(project, slug);
    this.sync(project);
  }
};
