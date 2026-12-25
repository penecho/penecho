"use strict";
// Every Line of a project, and the files PenEcho writes from them.
const fs = require("node:fs");
const path = require("node:path");
const F = require("../format.js");
const Memory = require("../memory.js");
const L = require("../layout.js");
const { TRUST_MS, clip } = require("./names.js");
const { lstatOf } = require("./write-whole.js");
const { installToolDocs } = require("./tool-docs.js");

module.exports = class Generated {
  // Request replay needs current Line headers, including archived Lines, even before the watcher sees a write.
  async scanLinesAsync(project) {
    const files = await this.walkAsync(project, { ratingOnly:true, limit:Infinity });
    const topics = [];
    for (let i = 0; i < files.length; i += 32) {
      if (i) await new Promise(resolve => setImmediate(resolve));
      topics.push(...this.scan(project, files.slice(i, i + 32), { trust:true }).topics);
    }
    return topics;
  }
  // Reads the whole project from its files. Agents and editors change these directly, so this runs often and leans on the cache.
  // `files`: the folder's list when the caller has just taken it.
  scan(project, files = null, { strict = false, ratingOnly = false, trust = false } = {}) {
    files = files || this.walk(project, { strict, ratingOnly });
    const topics = [], notes = [];
    for (const file of files) {
      // Knowledge Topics (topics/) are never Lines, whatever their front matter says; they are listed with the notes.
      const knowledge = L.isTopicPath(file.path);
      if (!(L.isLinePath(file.path) || knowledge) || file.path.endsWith(".tasks.md")) continue;
      const slug = file.path.slice(file.path.indexOf("/") + 1, -3);
      if (!knowledge && this.isDeleted(project, slug)) continue;
      let entry;
      try { entry = this.readText(project, file.path, { trust:trust && !strict }); } catch (error) { if (strict) throw error; continue; }
      // A line file is parsed once for each time it changes: readText gives the same entry until its time or size moves. Nothing changes a parsed line.
      const text = entry.text, doc = entry.doc || (entry.doc = F.parseLine(text));
      if (doc.isLine && !knowledge) topics.push({ slug, title:doc.title || slug, doc, text, hash:entry.hash, path:file.path, mtime:file.mtime });
      else notes.push({ path:file.path, title:doc.title || slug, mtime:file.mtime, slug, excerpt:clip(text.replace(/^---[\s\S]*?---\n/, "").replace(/^#.*$/gm, "").replace(/[*_`>#-]/g, "").replace(/\s+/g, " ").trim(), 180) });
    }
    return { files, topics, notes };
  }
  async scanAsync(project, files = null, { strict = false, ratingOnly = false, trust = false, prior = null, rows = null } = {}, maybeYield = null) {
    files = files || await this.walkAsync(project, { strict, ratingOnly });
    const topics = [], notes = [];
    let incomplete = false;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (maybeYield && !(i % 64)) await maybeYield();
      const knowledge = L.isTopicPath(file.path);
      if (!(L.isLinePath(file.path) || knowledge) || file.path.endsWith(".tasks.md")) continue;
      const slug = file.path.slice(file.path.indexOf("/") + 1, -3);
      if (!knowledge && this.isDeleted(project, slug)) continue;
      const kept = !strict && prior?.(file);
      if (kept) {
        (kept.doc ? topics : notes).push(kept);
        rows?.set(file, kept);
        continue;
      }
      if (maybeYield) await maybeYield();
      let entry;
      try { entry = this.readText(project, file.path, { trust:trust && !strict }); } catch (error) { if (strict) throw error; incomplete = true; continue; }
      const text = entry.text, doc = entry.doc || (entry.doc = F.parseLine(text));
      if (doc.isLine && !knowledge) topics.push({ slug, title:doc.title || slug, doc, text, hash:entry.hash, path:file.path, mtime:file.mtime });
      else notes.push({ path:file.path, title:doc.title || slug, mtime:file.mtime, slug, excerpt:clip(text.replace(/^---[\s\S]*?---\n/, "").replace(/^#.*$/gm, "").replace(/[*_`>#-]/g, "").replace(/\s+/g, " ").trim(), 180) });
      rows?.set(file, doc.isLine && !knowledge ? topics.at(-1) : notes.at(-1));
    }
    return { files, topics, notes, ...(incomplete ? { incomplete:true } : {}) };
  }
  ensureMemory(project) {
    if (!this.exists(project, "MEMORY.md")) this.writeText(project, "MEMORY.md", Memory.initialMemory(project.name, project.prefix, this.layoutOf(project)));
    installToolDocs(project.docsPath, { uiTemplates:this.uiTemplates, slideTemplates:this.slideTemplates });
  }
  // What a Line's Work files say about questions: whether any is open, whether any is ticked, and each Work's file as it was read.
  // Kept for as long as the watcher names none of the files it was made from (the Line's file, each Work's file, wherever it is, and the
  // folders they are in): TRUST_MS is the backstop, as for every trusted read. A pass over a thousand Lines looked each Work's file up
  // again for every change anywhere in the project, about 3,500 file checks a pass (PE-1299). Where nothing watches the folder it is
  // worked out each time, as before.
  detailQuestions(project, t) {
    const docs = project.docsPath, key = `${docs}\0questions\0${t.slug}`, known = this.cache.known.get(key);
    if (known && known.doc === t.doc && this.watch && Date.now() - known.at < TRUST_MS && this.watch.still(docs, known.names, known.mark)) return known;
    const mark = this.watch?.mark(docs) ?? null, at = Date.now();
    const names = [L.linePath(t.slug), `${L.ARCHIVE}/${L.linePath(t.slug)}`], entries = new Map();
    const superseded = F.supersededQuestionWorks(t.doc.steps);
    const checkStaleWait = t.doc.status === "waiting" && superseded.size > 0
      && !t.doc.steps.some(s => !s.done && F.AGENT_LIKE(s))
      && !t.doc.asks.some(s => F.isUnsent(s) && s.held?.reason === "credits")
      && String(t.doc.front["workflow state"] || "").trim().toLowerCase() !== "waiting";
    let open = false, ticked = false, supersededMatchedWhy = false;
    const why = String(t.doc.front.why || "").trim();
    for (const s of t.doc.steps) {
      if (!F.AGENT_LIKE(s)) continue;
      const isSup = superseded.has(s.id);
      if (isSup && !checkStaleWait) continue;
      const detail = this.stepDetail(project, t.slug, s, { trust:true });
      // Where the Work's file is can change with the file it links (stepDetail) and with whether its Line is in archive/.
      for (const name of new Set([F.detailPath(t.slug, s.id), detail, ...(s.detailHref ? [L.fromLine(s.detailHref)] : [])])) {
        names.push(name, `${L.ARCHIVE}/${name}`);
        const owner = L.ownerOf(name);
        if (owner && owner !== t.slug) names.push(L.linePath(owner), `${L.ARCHIVE}/${L.linePath(owner)}`);
      }
      const entry = this.readIfThere(project, detail, { trust:true });
      if (!isSup) entries.set(`${t.slug}\0${s.id}`, entry);
      if (!entry) continue;
      // Looked for once for each time the Work file changes (readText gives the same entry until then), not at every look at the project.
      const opened = entry.openQuestions || (entry.openQuestions = new Map()), ticks = entry.tickedQuestions || (entry.tickedQuestions = new Map()), texts = entry.questionTexts || (entry.questionTexts = new Map());
      if (!opened.has(s.id) || !ticks.has(s.id) || !texts.has(s.id)) {
        const questions = F.parseDetailQuestions(entry.text, { workId:s.id });
        if (!opened.has(s.id)) opened.set(s.id, questions.some(q => !q.ticked));
        if (!ticks.has(s.id)) ticks.set(s.id, questions.some(q => q.ticked));
        if (!texts.has(s.id)) texts.set(s.id, questions.map(q => q.text));
      }
      if (isSup) {
        const list = texts.get(s.id) || [];
        if (list.length && (!why || why === "Your answer" || list.includes(why))) supersededMatchedWhy = true;
      } else {
        if (opened.get(s.id)) open = true;
        if (ticks.get(s.id)) ticked = true;
      }
    }
    const facts = { doc:t.doc, open, ticked, staleWaiting:checkStaleWait && !open && supersededMatchedWhy, entries, names, mark, at };
    if (mark !== null) this.remember(key, facts);
    return facts;
  }
  // Keeps the parts PenEcho owns in step with the files: the README index and each Topic's status block.
  // Its reads are trusted (TRUST_MS): each status it writes is checked against the file on disk (baseHash), and a CONFLICT reads it again.
  syncGenerated(project, trunk, files = null, { statusOnly = false } = {}) {
    const scan = this.scan(project, files, { trust:true });
    const statusOk = (this.statusOk ||= new WeakMap());
    for (const t of scan.topics) {
      let wrote = false;
      if (statusOk.get(t.doc) !== trunk) {
        for (let attempt = 0; attempt < 3; attempt++) {
          const next = F.replaceStatus(t.text, F.statusBlock(t.doc, trunk));
          if (next === t.text) { if (attempt === 0) statusOk.set(t.doc, trunk); break; }
          try {
            const saved = this.writeText(project, t.path, next, { baseHash:t.hash, generatedStatus:true });
            t.text = saved.text; t.hash = saved.hash;
            t.doc = saved.doc || (saved.doc = F.parseLine(saved.text)); t.title = t.doc.title || t.slug;
            statusOk.set(t.doc, trunk);
            wrote = true;
            break;
          } catch (error) {
            if (error.code !== "CONFLICT" || error.conflict?.recoveryPath || attempt === 2) throw error;
            const fresh = this.readText(project, t.path);
            t.text = fresh.text; t.hash = fresh.hash;
            t.doc = fresh.doc || (fresh.doc = F.parseLine(fresh.text)); t.title = t.doc.title || t.slug;
          }
        }
      }
      // A status changed by hand, by an agent or an app, puts the line where its status says too.
      if (!wrote) this.placeLine(project, t.slug, L.ARCHIVED.has(t.doc.status), { trust:true });
    }
    // A send supplies only the changed Task. A partial scan must never replace the project index.
    if (statusOnly) return scan;
    const whole = scan.files.find(f => /^files\/whole-picture\.(png|jpe?g|svg|webp)$/.test(f.path));
    const detailEntries = new Map(), detailFacts = new Map();
    const hasDetailQuestions = t => {
      if (L.ARCHIVED.has(t.doc.status)) return false;
      const facts = this.detailQuestions(project, t);
      for (const [key, entry] of facts.entries) detailEntries.set(key, entry);
      detailFacts.set(t.slug, facts);
      return facts.open;
    };
    // Checked at most once per Line per pass (readmeIndex checks hasQuestions both for grouping and for stateText).
    const qMemo = new Map(), placeMemo = new Map();
    const hasQuestions = t => {
      let q = qMemo.get(t.slug);
      if (q === undefined) {
        const superseded = F.supersededQuestionWorks(t.doc.steps);
        const agentWorks = t.doc.steps.filter(F.AGENT_LIKE);
        const hasLineQ = t.doc.questions.some(x => {
          if (x.ticked) return false;
          const ownerId = F.questionOwnerId(x, agentWorks);
          return !(ownerId && superseded.has(ownerId));
        });
        q = hasLineQ || hasDetailQuestions(t);
        qMemo.set(t.slug, q);
      }
      return q;
    };
    const statusOf = t => {
      if (t.doc.status !== "waiting" || hasQuestions(t)) return t.doc.status;
      const facts = detailFacts.get(t.slug);
      if (facts?.staleWaiting) return t.doc.front["merge into"] ? "ready" : "done";
      const superseded = F.supersededQuestionWorks(t.doc.steps);
      if (!superseded.size || t.doc.steps.some(s => !s.done && F.AGENT_LIKE(s))) return t.doc.status;
      const agentWorks = t.doc.steps.filter(F.AGENT_LIKE);
      const why = String(t.doc.front.why || "").trim();
      const supLine = t.doc.questions.filter(x => { const oid = F.questionOwnerId(x, agentWorks); return oid && superseded.has(oid); });
      if (supLine.length && (!why || why === "Your answer" || supLine.some(x => x.text === why))) return t.doc.front["merge into"] ? "ready" : "done";
      return t.doc.status;
    };
    const placedOf = rel => {
      let p = placeMemo.get(rel);
      if (p === undefined) { p = this.place(project, rel, { trust:true }); placeMemo.set(rel, p); }
      return p;
    };
    const stateText = t => {
      const s = statusOf(t), cur = t.doc.steps.find(x => !x.done && x.kind !== "orch-review");
      const names = { working:"Working", waiting:"Needs you", ready:"Finished, not merged", stopped:"Stopped", landed:"Landed", done:"Done", closed:"Closed", "not-started":"Not started" };
      if (F.isOutdated(t.doc)) return "Outdated";
      if (s !== "waiting" && !["working", "stopped"].includes(s) && hasQuestions(t)) return "Needs you";
      return `${names[s] || s}${cur && !F.FINISHED.has(s) && s !== "not-started" ? `: ${cur.label}` : ""}`;
    };
    // Skip rebuilding README.md when its inputs are unchanged and the README.md on disk still matches its last verified stat.
    const readmeKey = `${project.name}\0${project.codePaths[0] || ""}\0${trunk || ""}\0${whole?.path || ""}\0`
      + scan.notes.map(n => `${n.path}\x01${n.title}\x01${placedOf(n.path)}`).join("\x02") + "\0"
      + scan.topics.map(t => `${t.slug}\x01${t.hash}\x01${placedOf(t.path)}\x01${hasQuestions(t) ? 1 : 0}\x01${statusOf(t)}`).join("\x02");
    const readmeFile = path.join(project.docsPath, "README.md");
    const readmeStat = lstatOf(readmeFile), readmeVer = readmeStat?.isFile() ? `${readmeStat.dev}:${readmeStat.ino}:${readmeStat.ctimeMs}:${readmeStat.mtimeMs}:${readmeStat.size}` : "";
    const readmeMemo = (this.readmeMemo ||= new Map()), lastReadme = readmeMemo.get(project.docsPath);
    if (!readmeVer || !lastReadme || lastReadme.key !== readmeKey || lastReadme.ver !== readmeVer) {
      const readme = F.readmeIndex({ name:project.name, code:project.codePaths[0], topics:scan.topics, notes:scan.notes.map(n => ({ ...n, path:placedOf(n.path) })), whole:whole?.path, stateText, hrefOf:t => placedOf(t.path), hasQuestions, statusOf });
      const saved = this.writeText(project, "README.md", readme);
      const savedVer = saved ? `${saved.dev}:${saved.ino}:${saved.ctime}:${saved.mtime}:${saved.size}` : "";
      const after = lstatOf(readmeFile);
      const afterVer = after?.isFile() ? `${after.dev}:${after.ino}:${after.ctimeMs}:${after.mtimeMs}:${after.size}` : "";
      if (afterVer && afterVer === savedVer) {
        if (readmeMemo.size > 200) readmeMemo.clear();
        readmeMemo.set(project.docsPath, { key:readmeKey, ver:afterVer });
      } else readmeMemo.delete(project.docsPath);
    }
    this.refreshMemory(project, { trust:true });
    scan.detailEntries = detailEntries;
    scan.detailFacts = detailFacts;
    return scan;
  }
  // Cooperative yielding variant of syncGenerated() for background project polling (watchProject), so syncing status blocks,
  // detailQuestions, and README.md on a 35,000-file project never stalls HTTP requests on the main event loop.
  async syncGeneratedAsync(project, trunk, files = null, { sliceMs = 8 } = {}) {
    let sliceStart = performance.now();
    const maybeYield = async () => {
      if (performance.now() - sliceStart >= sliceMs) {
        await new Promise(resolve => setImmediate(resolve));
        sliceStart = performance.now();
      }
    };
    const scan = await this.scanAsync(project, files, { trust:true }, maybeYield);
    const statusOk = (this.statusOk ||= new WeakMap());
    for (let i = 0; i < scan.topics.length; i++) {
      const t = scan.topics[i];
      let wrote = false;
      if (statusOk.get(t.doc) !== trunk) {
        for (let attempt = 0; attempt < 3; attempt++) {
          const next = F.replaceStatus(t.text, F.statusBlock(t.doc, trunk));
          if (next === t.text) { if (attempt === 0) statusOk.set(t.doc, trunk); break; }
          try {
            const saved = this.writeText(project, t.path, next, { baseHash:t.hash, generatedStatus:true });
            t.text = saved.text; t.hash = saved.hash;
            t.doc = saved.doc || (saved.doc = F.parseLine(saved.text)); t.title = t.doc.title || t.slug;
            statusOk.set(t.doc, trunk);
            wrote = true;
            break;
          } catch (error) {
            if (error.code !== "CONFLICT" || error.conflict?.recoveryPath || attempt === 2) throw error;
            const fresh = this.readText(project, t.path);
            t.text = fresh.text; t.hash = fresh.hash;
            t.doc = fresh.doc || (fresh.doc = F.parseLine(fresh.text)); t.title = t.doc.title || t.slug;
          }
        }
      }
      if (!wrote) this.placeLine(project, t.slug, L.ARCHIVED.has(t.doc.status), { trust:true });
      if ((i & 15) === 15) await maybeYield();
    }
    await maybeYield();
    const whole = scan.files.find(f => /^files\/whole-picture\.(png|jpe?g|svg|webp)$/.test(f.path));
    const detailEntries = new Map(), detailFacts = new Map();
    const hasDetailQuestions = t => {
      if (L.ARCHIVED.has(t.doc.status)) return false;
      const facts = this.detailQuestions(project, t);
      for (const [key, entry] of facts.entries) detailEntries.set(key, entry);
      detailFacts.set(t.slug, facts);
      return facts.open;
    };
    const qMemo = new Map(), placeMemo = new Map();
    const hasQuestions = t => {
      let q = qMemo.get(t.slug);
      if (q === undefined) {
        const superseded = F.supersededQuestionWorks(t.doc.steps);
        const agentWorks = t.doc.steps.filter(F.AGENT_LIKE);
        const hasLineQ = t.doc.questions.some(x => {
          if (x.ticked) return false;
          const ownerId = F.questionOwnerId(x, agentWorks);
          return !(ownerId && superseded.has(ownerId));
        });
        q = hasLineQ || hasDetailQuestions(t);
        qMemo.set(t.slug, q);
      }
      return q;
    };
    const statusOf = t => {
      if (t.doc.status !== "waiting" || hasQuestions(t)) return t.doc.status;
      const facts = detailFacts.get(t.slug);
      if (facts?.staleWaiting) return t.doc.front["merge into"] ? "ready" : "done";
      const superseded = F.supersededQuestionWorks(t.doc.steps);
      if (!superseded.size || t.doc.steps.some(s => !s.done && F.AGENT_LIKE(s))) return t.doc.status;
      const agentWorks = t.doc.steps.filter(F.AGENT_LIKE);
      const why = String(t.doc.front.why || "").trim();
      const supLine = t.doc.questions.filter(x => { const oid = F.questionOwnerId(x, agentWorks); return oid && superseded.has(oid); });
      if (supLine.length && (!why || why === "Your answer" || supLine.some(x => x.text === why))) return t.doc.front["merge into"] ? "ready" : "done";
      return t.doc.status;
    };
    const placedOf = rel => {
      let p = placeMemo.get(rel);
      if (p === undefined) { p = this.place(project, rel, { trust:true }); placeMemo.set(rel, p); }
      return p;
    };
    const stateText = t => {
      const s = statusOf(t), cur = t.doc.steps.find(x => !x.done && x.kind !== "orch-review");
      const names = { working:"Working", waiting:"Needs you", ready:"Finished, not merged", stopped:"Stopped", landed:"Landed", done:"Done", closed:"Closed", "not-started":"Not started" };
      if (F.isOutdated(t.doc)) return "Outdated";
      if (s !== "waiting" && !["working", "stopped"].includes(s) && hasQuestions(t)) return "Needs you";
      return `${names[s] || s}${cur && !F.FINISHED.has(s) && s !== "not-started" ? `: ${cur.label}` : ""}`;
    };
    for (let i = 0; i < scan.notes.length; i++) {
      placedOf(scan.notes[i].path);
      if ((i & 31) === 31) await maybeYield();
    }
    for (let i = 0; i < scan.topics.length; i++) {
      const t = scan.topics[i];
      placedOf(t.path);
      hasQuestions(t);
      statusOf(t);
      if ((i & 15) === 15) await maybeYield();
    }
    await maybeYield();
    const readmeKey = `${project.name}\0${project.codePaths[0] || ""}\0${trunk || ""}\0${whole?.path || ""}\0`
      + scan.notes.map(n => `${n.path}\x01${n.title}\x01${placedOf(n.path)}`).join("\x02") + "\0"
      + scan.topics.map(t => `${t.slug}\x01${t.hash}\x01${placedOf(t.path)}\x01${hasQuestions(t) ? 1 : 0}\x01${statusOf(t)}`).join("\x02");
    const readmeFile = path.join(project.docsPath, "README.md");
    const readmeStat = lstatOf(readmeFile), readmeVer = readmeStat?.isFile() ? `${readmeStat.dev}:${readmeStat.ino}:${readmeStat.ctimeMs}:${readmeStat.mtimeMs}:${readmeStat.size}` : "";
    const readmeMemo = (this.readmeMemo ||= new Map()), lastReadme = readmeMemo.get(project.docsPath);
    if (!readmeVer || !lastReadme || lastReadme.key !== readmeKey || lastReadme.ver !== readmeVer) {
      const readme = F.readmeIndex({ name:project.name, code:project.codePaths[0], topics:scan.topics, notes:scan.notes.map(n => ({ ...n, path:placedOf(n.path) })), whole:whole?.path, stateText, hrefOf:t => placedOf(t.path), hasQuestions, statusOf });
      const saved = this.writeText(project, "README.md", readme);
      const savedVer = saved ? `${saved.dev}:${saved.ino}:${saved.ctime}:${saved.mtime}:${saved.size}` : "";
      const after = lstatOf(readmeFile);
      const afterVer = after?.isFile() ? `${after.dev}:${after.ino}:${after.ctimeMs}:${after.mtimeMs}:${after.size}` : "";
      if (afterVer && afterVer === savedVer) {
        if (readmeMemo.size > 200) readmeMemo.clear();
        readmeMemo.set(project.docsPath, { key:readmeKey, ver:afterVer });
      } else readmeMemo.delete(project.docsPath);
    }
    await maybeYield();
    this.refreshMemory(project, { trust:true });
    scan.detailEntries = detailEntries;
    scan.detailFacts = detailFacts;
    return scan;
  }
  // An older MEMORY.md, or one whose rules were lost, gets them back. What people wrote in it stays.
  refreshMemory(project, { trust = false } = {}) {
    const docs = project?.docsPath;
    if (trust && docs && this.watch) {
      const layout = this.layoutOf(project);
      const key = `${docs}\0${project.name || ""}\0${project.prefix || ""}\0${layout}`;
      const memo = (this.memoryRefreshMemo ||= new Map()), prev = memo.get(key);
      if (prev && Date.now() - prev.at < 60_000 && this.watch.still(docs, ["MEMORY.md"], prev.mark)) return;
      const mark = this.watch.mark(docs) ?? null;
      this.refreshMemory(project, { trust:false });
      if (mark !== null) { if (memo.size > 200) memo.clear(); memo.set(key, { mark, at:Date.now() }); }
      return;
    }
    if (this.exists(project, "MEMORY.md")) {
      const memory = this.readText(project, "MEMORY.md").text, checked = Memory.checkedMemory(memory, project.name, project.prefix, { layout:this.layoutOf(project) });
      if (checked !== memory) this.writeText(project, "MEMORY.md", checked, { history:true });
      // The command agents change it with sits beside it, and stays current with this copy of PenEcho.
      try { Memory.installTool(project.docsPath); } catch { /* A folder it cannot write to is left alone. */ }
    }
    if (project?.docsPath && fs.existsSync(project.docsPath)) {
      installToolDocs(project.docsPath, { skipMemory:true, uiTemplates:this.uiTemplates, slideTemplates:this.slideTemplates });
    }
  }
};
