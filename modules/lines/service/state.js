"use strict";
// Making the whole state of a project.
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../projects/format.js");
const CodeMapImpact = require("../../code-map/impact.js");
const L = require("../../projects/layout.js");
const Knowledge = require("../../projects/knowledge.js");
const Light = require("../../projects/light-state.js");
const { groupByBranch } = require("../../projects/branches.js");
const { writeAtomic } = require("../../projects/store.js");
const Memory = require("../../projects/memory.js");
const { projectFiles } = require("./file-table.js");
const { snapshotOf } = require("../../projects/task-snapshot.js");
const { taskTable, taskFiles, linksHold, runFields, liveFields } = require("./task-table.js");
const { startIndex, addFile, folderText, prepareIndex } = require("./task-index.js");
const { shelfOf, buildFileDirIndex, latestFilesOf } = require("../../projects/project-files.js");
const { LINE_BLIND, LINE_DEPS, LINE_MOST_MS, LINKED, REVIEW_DEADLINE, listSig, recordOf, shelfFacetsOf, shelfFilesSig } = require("./state-inputs.js");
const { ARCHIVED, labelTime } = require("./steps.js");
const { OWN_CANVAS, niceName, pictureOf } = require("./names.js");

module.exports = class State {
  // Each line as lineFrom makes it, made again only when something it is made from changed (PE-460). While agents run, a project's
  // state is made again every few seconds; making all its lines took up to a second on a big project, though only the running ones changed.
  // A line's key: its file, the files of its Works and its own folder, its run and what that run is doing now, its conversations,
  // what Git said of it, its activity, and the project. An active line kept for LINE_MOST_MS (staggered 15–30 min) is made again
  // anyway for rare external changes (an app installed, codePaths file, link to another line's folder); archived lines never expire on a timer.
  keptLines(project, scan, ratings, { fresh = false, deferPrune = false, startup = null, snapshot = null, removedBySlug = null, buildResults = null } = {}) {
    // All rows in a snapshot share one map version, including a missing map.
    const batch = { mapVersion:CodeMapImpact.current(project), completeWorks:this.store.layoutOf(project) === 2 && scan.files.length < this.store.maxEntries && this.store.isEveryday(scan.files) };
    const memo = (this.lineMemo ||= new Map()), now = Date.now();
    const assigned = this.orchestrator?.assignedByLine?.(project) || new Map();
    // Workflow lookups recheck files and helper directories. Share those checks only within this state build.
    const store = this.workflows, records = new Map();
    let catalog;
    const workflows = store && {
      ...store,
      get(id) {
        if (!records.has(id)) records.set(id, store.get(id));
        return records.get(id);
      },
      listAll:() => catalog ||= store.listAll(),
    };
    // Memoize fileMap and per-Line folder keys by the immutable scan.files array so in-memory updates (e.g. run.now)
    // do not rescan and sort 13,000+ files on every state rebuild.
    const indexMemo = (this.scanIndexMemo ||= new WeakMap());
    let scanIndex = indexMemo.get(scan.files);
    if (!scanIndex) {
      scanIndex = startIndex();
      for (const file of scan.files) addFile(scanIndex, file);
      indexMemo.set(scan.files, scanIndex);
    }
    const { fileMap } = scanIndex;
    const folderKey = slug => `${folderText(scanIndex, slug)}\u0005${this.store.besideCount(project, slug)}`;
    const appOwnersBySlug = new Map();
    for (const rec of this.projectConversations(project)) {
      if (rec.projectId === project.id && rec.appStep && rec.stepId === rec.appStep) {
        const list = appOwnersBySlug.get(rec.slug);
        if (list) list.push(rec.appStep); else appOwnersBySlug.set(rec.slug, [rec.appStep]);
      }
    }
    for (const list of appOwnersBySlug.values()) if (list.length > 1) list.sort();
    // Not how many lines there are: a new line would then make every line again. A line that names other lines keeps which of them
    // were lines (LINE_DEPS) and is made again only when that changes.
    // Git branch state and schedule updates are keyed per-Line below (lineBranch, scheduleKey) so a branch checkout or
    // schedule tick never invalidates all 1,600+ unrelated Lines at once.
    const shared = [recordOf(project, LINE_BLIND), batch.mapVersion, this.store.deletedVersion || 0, this.orchestrator?.pricesKept?.().key || "", this.workflows?.version?.() || 0].join("\u0002"), alive = new Set();
    const schedVer = this.schedules?.version?.() || 0;
    const sessVer = `${this.sessionsGlobalVersion || 0}:${this.projectSessionVersions?.get(project.id) || 0}`;
    let sessCache = (this.sessionKeyMemo ||= new Map()).get(project.id);
    if (!sessCache || sessCache.ver !== sessVer) this.sessionKeyMemo.set(project.id, sessCache = { ver:sessVer, map:new Map() });
    const sessionKeyOf = key => {
      let s = sessCache.map.get(key);
      if (s === undefined) { const raw = this.sessions[key]; s = raw ? JSON.stringify(raw) : ""; sessCache.map.set(key, s); }
      return s;
    };
    let lineSlugs = null;
    const depsHold = deps => {
      if (!deps) return true;
      lineSlugs ||= new Set(scan.topics.map(t => t.slug));
      for (const [slug, was] of deps) if (lineSlugs.has(slug) !== was) return false;
      return true;
    };
    const resumeChecks = new Map();
    const meta = { nextReviewDeadline:Infinity, resumeChecks };
    const linkedKey = t => {
      let out = "";
      for (const s of t.doc.steps || []) {
        if (!s.detailHref) continue;
        const linked = L.fromLine(s.detailHref);
        if (!linked || linked.startsWith(`works/${t.slug}/`)) continue;
        const lf = fileMap.get(linked), tf = fileMap.get(linked.replace(/\.md$/, ".tokens.json"));
        out += `${linked}\u0003${lf ? `${lf.mtime}\u0003${lf.size}\u0003${lf.gen || ""}` : "missing"}\u0003${tf ? `${tf.mtime}\u0003${tf.size}\u0003${tf.gen || ""}` : "missing"}\u0004`;
      }
      return out;
    };
    const stoppedSessionsKey = (t, key) => {
      if (ARCHIVED.has(t.doc.status)) return "";
      const entries = this.sessions[key];
      if (!entries) return "";
      let agents = null;
      for (const s of t.doc.steps || []) {
        if (F.AGENT_LIKE(s) && s.who && s.who !== "you" && this.stoppedWork(t.doc, s)) (agents ||= new Set()).add(s.who);
      }
      if (!agents) return "";
      const parts = [];
      for (const [name, saved] of Object.entries(entries)) {
        if (!saved?.id || saved.dropped || (saved.from && saved.from !== project.id)) continue;
        const entryName = saved.name || name;
        const agent = saved.agent || [...agents].find(a => entryName === a || entryName.startsWith(`${a}:`) || entryName.startsWith(`${a}#`));
        if (!agent || !agents.has(agent)) continue;
        const running = this.isSessionRunning(agent, saved.id) ? 1 : 0;
        let has = 1;
        if (agent === "penecho" && this.agents.hasResumeSession) {
          has = this.agents.hasResumeSession("penecho", saved.id) !== false ? 1 : 0;
          resumeChecks.set(saved.id, has === 1);
        }
        parts.push(`${agent}\u0003${saved.id}\u0003${running}\u0003${has}`);
      }
      if (parts.length > 1) parts.sort();
      return parts.join("\u0004");
    };
    // Index the deduplicated owners once per synchronous slice. Never share a
    // snapshot across a yield: a run may start or stop while another request runs.
    const owners = new Map();
    const refreshOwners = () => {
      owners.clear();
      for (const [key, run] of this.localRunEntries()) {
        const list = owners.get(key);
        if (list) list.push(run); else owners.set(key, [run]);
      }
    };
    refreshOwners();
    const table = snapshot && taskTable(this.states.get(project.id)?.taskTable, snapshot,
      JSON.stringify([shared, batch.completeWorks, schedVer, sessVer, this.trunkKey(project), this.store.besideGeneration]),
      { prefix:`${project.id}/`, owners, primary:this.runs, live:this.live, orphans:this.leftRunning,
        starts:this.startsNow, stops:this.stopActiveCounts, git:this.gitCache, apps:appOwnersBySlug, ratings, assigned, removed:removedBySlug });
    const keyOf = (t, local, stopped) => {
      const key = this.key(project, t.slug), orphans = this.orphansOf(project, t.slug), live = this.live.get(key), git = this.gitCache.get(key);
      const schedKey = t.doc.front.schedule || this.schedules?.madeIn?.(project.id, t.slug)?.length ? String(schedVer) : "";
      return [shared, t.path, t.mtime, t.text.length, t.hash || "", this.lineBranch(project, t.doc), schedKey, folderKey(t.slug), linkedKey(t), JSON.stringify(ratings.get(t.slug)), [...(assigned.get(t.slug) || [])].join(","),
        local.map(run => runFields(run, this.runs.get(key)).join("\u0003")).join("\u0004"),
        orphans.length ? orphans.map(o => [o.stepId || "", o.agent || "", Boolean(o.discoveryIncomplete), o.started || 0].join("\u0003")).join("\u0004") : "",
        this.isStoppingLine(project, t.slug, local) ? "1" : "0",
        this.startsNow.has(key) ? "1" : "0",
        (appOwnersBySlug.get(t.slug) || []).join("\u0003"),
        stopped,
        live ? [...live.values()].map(e => liveFields(e).join("\u0003")).join("\u0004") : "",
        git ? `${git.sig}\u0003${JSON.stringify(git.diff)}` : "", sessionKeyOf(key)].join("\u0001");
    };
    const realCache = new Map();
    const realOf = file => {
      if (realCache.has(file)) return realCache.get(file);
      let real = ""; try { real = (fs.realpathSync.native || fs.realpathSync)(file); } catch { real = ""; }
      realCache.set(file, real);
      return real;
    };
    // What was taken off the line is part of its key, so a line in a state is never changed afterwards: a page sent only the lines
    // that changed (stateChanges) finds the unchanged ones by being the same object.
    const kept = (t, removed = [], index) => {
      const prior = table?.reusable(index, t.slug, memo, now);
      // A different Task can hold the same stopped session. Recheck these
      // owners and collect resume fences even on an otherwise clean row.
      if (prior && (!prior.stopped || prior.stopped === stoppedSessionsKey(t, prior.id)) && depsHold(prior.deps)) {
        if (prior.reviewDeadline < meta.nextReviewDeadline) meta.nextReviewDeadline = prior.reviewDeadline;
        return prior.line;
      }
      const id = this.key(project, t.slug), local = owners.get(id) || [];
      const stopped = stoppedSessionsKey(t, id);
      const taken = `\u0005${JSON.stringify(removed)}`, key = keyOf(t, local, stopped) + taken, had = memo.get(id);
      if (!table?.incremental) alive.add(id);
      if (!fresh && had && had.key === key && now < had.until && depsHold(had.deps) && linksHold(had.external, fileMap)) {
        if (table) table.next.rows[index] = had;
        if (had.reviewDeadline < meta.nextReviewDeadline) meta.nextReviewDeadline = had.reviewDeadline;
        return had.line;
      }
      // A startup row is never installed in lineMemo. Use the same dependency
      // key as a full line and only reuse settled rows with no live owners.
      const isArchived = ARCHIVED.has(t.doc.status);
      const preview = startup && (t.doc.status === "done" || isArchived) && !t.doc.questions.length && !t.doc.front.todo
        && !appOwnersBySlug.has(t.slug) && !local.length && !this.orphansOf(project, t.slug).length
        && !this.live.get(id)?.size && !this.startsNow.has(id) && !this.isStoppingLine(project, t.slug, local);
      // Workflow catalogs may change across launches. Re-evaluate those from
      // their frozen definitions, and never rely on an incomplete Work list.
      const cacheKey = preview && !t.doc.front.schedule && !t.doc.front.workflow
        && (isArchived || t.doc.steps.every(s => !(F.AGENT_LIKE(s) || s.kind === "orch-review") ||
          fileMap.get(F.detailPath(t.slug, s.id))?.gen && (!s.detailHref || L.fromLine(s.detailHref) === F.detailPath(t.slug, s.id))))
        && F.hashText(key);
      const saved = cacheKey && startup.saved.get(t.slug);
      if (saved && saved.key === cacheKey && saved.row?.id === t.slug && saved.row.light && saved.row.status === (isArchived ? t.doc.status : "done")
        && Boolean(saved.row.archived) === isArchived && !(saved.expiresAt <= now)
        && Array.isArray(saved.row.stations) && saved.row.stations.every(s => s && typeof s.kind === "string")
        && saved.row.readRevision === this.updates[id]?.revision) {
        startup.rows.set(t.slug, saved);
        return { ...saved.row, slug:t.slug, questions:[], pictures:[], statusAt:t.mtime, started:saved.started };
      }
      const inputs = taskFiles(t, fileMap);
      const options = { fileMap:inputs, realOf, workflows, assigned:assigned.get(t.slug) || null, batch, local, buildResults };
      let line = this.lineFrom(project, t, ratings.get(t.slug) || [], { ...options, preview });
      if (preview) {
        if (Light.isQuiet(line)) {
          if (cacheKey && !line.schedule && !line.workflow && !line.workflowRuns && !line.canContinue && !REVIEW_DEADLINE.has(line)) {
            const row = Light.lightLine(line);
            const expiresAt = isArchived && row.stations?.length && Number.isFinite(line.lastActivityAt) ? line.lastActivityAt + 32 * 24 * 60 * 60_000 : undefined;
            if (row.light) startup.rows.set(t.slug, { key:cacheKey, row, started:line.started, ...(expiresAt ? { expiresAt } : {}) });
          }
          return line;
        }
        // Work files can contain unanswered questions even on a finished line.
        line = this.lineFrom(project, t, ratings.get(t.slug) || [], options);
      }
      line.removed = removed;
      kept.fresh.add(line);
      const reviewDeadline = REVIEW_DEADLINE.get(line) ?? Infinity;
      if (reviewDeadline < meta.nextReviewDeadline) meta.nextReviewDeadline = reviewDeadline;
      // Archived lines never expire on a timer; active lines stagger over 15–30 min so lines made together are not rebuilt together.
      const baseUntil = ARCHIVED.has(t.doc.status) ? Infinity : now + LINE_MOST_MS + Math.random() * LINE_MOST_MS;
      const row = { id, key:keyOf(t, local, stopped) + taken, line, until:Math.min(baseUntil, reviewDeadline),
        reviewDeadline, deps:LINE_DEPS.get(line) || null, stopped, external:inputs.external };
      memo.set(id, row);
      if (table) table.next.rows[index] = row;
      return line;
    };
    // The lines made in this pass, not yet in any state.
    kept.fresh = new WeakSet();
    kept.refreshOwners = refreshOwners;
    kept.meta = meta;
    kept.table = table?.next;
    kept.fileMap = fileMap;
    kept.flush = () => {
      if (batch.updates && !this.ownerLost()) writeAtomic(this.updatesFile, JSON.stringify(this.updates));
    };
    kept.prune = () => {
      // A verified patch retains every previous Task in scan order.
      if (table?.incremental) return;
      for (const id of memo.keys()) if (id.startsWith(`${project.id}/`) && !alive.has(id)) memo.delete(id);
    };
    // Lines gone from the project (deleted, renamed) are let go after this pass.
    if (!deferPrune) queueMicrotask(kept.prune);
    return kept;
  }
  // `lined`: a state made from the folder's everyday list ({ state, topics }), whose Lines this one takes as they are, with every
  // file of the folder in `files` (wholeOf): only what is made from the files is made here.
  makeState(project, files = null, { fresh = false, lined = null, whole = false } = {}) {
    if (!lined && this.ensureLayout(project)) files = null;
    if (!lined && this.upgradeAll(project, files)) files = null;
    // Making the state only reads: files the watcher has said nothing about are not looked at again (store.js TRUST_MS).
    const scan = lined ? { files, topics:lined.topics, notes:lined.state.notes } : this.store.scan(project, files, { trust:true });
    if (!lined) this.refreshGit(project, scan.topics);
    const lines = lined ? [...lined.state.lines] : [], landed = lined ? [...lined.state.landed] : [], backlog = lined ? [...lined.state.backlog] : [], removed = this.removedByLine(project);
    const ratings = this.orchestrator?.scoresByLine?.(project) || new Map();
    const buildResults = lined ? null : new Map();
    const kept = lined ? Object.assign(() => null, { fresh:new WeakSet(), meta:{ nextReviewDeadline:lined.nextReviewDeadline ?? Infinity, resumeChecks:new Map(lined.resumeChecks || []) } }) : this.keptLines(project, scan, ratings, { fresh, buildResults });
    if (!lined) try {
      for (const t of scan.topics) {
        const line = kept(t, (removed.get(t.slug) || []).slice(0, 12));
        if (line.archived) landed.push(line); else if (line.queued) backlog.push(line); else lines.push(line);
      }
    } finally { kept.flush(); }
    // A big folder's list stops at its count. What a line links to is added from its links, so the line, Canvases & files and
    // "In use" still have it however many files come before it (PE-549).
    const listed = new Set(scan.files.map(f => f.path)), past = [];
    for (const line of [...lines, ...landed, ...backlog]) for (const f of LINKED.get(line) || []) if (!listed.has(f.path)) { listed.add(f.path); past.push(f); }
    if (past.length) {
      // The same list with the same files past it is the list made before, so what is made from it can tell nothing changed.
      const was = (this.pastMemo ||= new Map()).get(project.id), same = was && was.base === scan.files && was.past.length === past.length && past.every((f, i) => f === was.past[i]);
      const joined = same ? was.joined : [...scan.files, ...past];
      if (!same && !lined && !whole) this.pastMemo.set(project.id, { base:scan.files, past, joined });
      scan.files = joined;
    }
    // What is still going stays where it is. What has finished is under it, latest first, until you archive it. Lines on one branch stay side by side.
    if (!lined) lines.sort((a, b) => a.landed - b.landed || (a.landed ? b.statusAt - a.statusAt : a.statusAt - b.statusAt) || a.slug.localeCompare(b.slug));
    if (!lined) groupByBranch(lines);
    if (!lined) this.refreshBranches(project, lines);
    if (!lined) landed.sort((a, b) => (a.archivedAt || 0) - (b.archivedAt || 0) || String(a.landedAt).localeCompare(String(b.landedAt)) || a.id.localeCompare(b.id));
    const names = new Set(scan.files.map(f => f.path)), lineSlugs = new Set(scan.topics.map(t => t.slug));
    const pictures = scan.files.filter(f => f.path.endsWith(".penecho.json") && !f.path.startsWith("files/_incoming/")).map(f => {
      const png = pictureOf(f.path), meta = this.canvasMeta(project, f), own = OWN_CANVAS.exec(f.path), folder = (/^files\/([^/]+)\/[^/]+$/.exec(f.path) || [])[1] || "";
      // A Canvas of its own is called what its file says. Any other goes by its file's name, until someone renames it.
      const title = own ? meta.name || niceName(own[1]) : meta.renamed && meta.name ? meta.name : path.basename(png, ".png").replace(/[-_]+/g, " ");
      return { source:f.path, path:png, hasPicture:names.has(png), title, mtime:f.mtime, ...(meta.from?.startsWith("cloud:") ? { from:meta.from } : {}), ...(meta.group ? { group:meta.group } : {}), ...(meta.slides ? { slides:meta.slides } : {}), ...(folder ? { folder } : {}), ...(own ? { canvas:true } : {}), named:Boolean(own || meta.renamed) };
    });
    // A line made for this state takes its pictures' Canvas files here. One kept from an earlier state may have been sent already, so it is
    // never changed: when a picture's Canvas file is new, this state has a copy of it (stateChanges finds the same object the same line).
    const picturesByPath = new Map();
    for (const x of pictures) if (!picturesByPath.has(x.path)) picturesByPath.set(x.path, x);
    const freshLines = kept.fresh, sourced = line => {
      let pics = null;
      line.pictures.forEach((pic, i) => {
        const hit = picturesByPath.get(pic.path);
        if (!hit) return;
        if (!hit.named) hit.title = pic.title;
        hit.topic = line.slug;
        if (pic.source === hit.source) return;
        if (freshLines.has(line)) pic.source = hit.source; else (pics ||= [...line.pictures])[i] = { ...pic, source:hit.source };
      });
      if (!pics) return line;
      const copy = { ...line, pictures:pics };
      if (LINKED.has(line)) LINKED.set(copy, LINKED.get(line));
      return copy;
    };
    for (const list of [lines, landed, backlog]) for (let i = 0; i < list.length; i++) list[i] = sourced(list[i]);
    for (const pic of pictures) {
      delete pic.named;
      // A Canvas of its own belongs to the line named as its folder is, even while that line shows no picture of it. With no line at all, it is a loose Canvas.
      if (!pic.topic && pic.canvas && lineSlugs.has(pic.folder)) pic.topic = pic.folder;
      if (!pic.topic && !lineSlugs.has(pic.folder || "")) pic.loose = true;
    }
    // Canvases & files (N3): each file's kind, line, step and maker, and the Claude Artifacts the lines link to (project-files.js).
    // It is half the work of making a big project's state, and while an agent works its line is made again every few seconds for
    // what it is doing now, with the same files: the shelf of the state before is kept while nothing it is made from changed (PE-927).
    const everyLine = [...lines, ...landed, ...backlog], references = this.fileReferences(project, scan, lined || whole ? "whole" : "");
    const shelfId = lined || whole ? `${project.id}\u0001whole` : project.id;
    const deletedLines = Object.values(this.store.deleted).filter(r => r.projectId === project.id && r.phase === "completed").map(r => r.slug);
    const timeOf = s => s.endedAt || s.startedAt || labelTime(s.when) || 0;
    const shelfKey = this.shelfKey(project, scan, pictures, everyLine, references, deletedLines, timeOf), hadShelf = fresh ? null : (this.shelfMemo ||= new Map()).get(shelfId);
    let shelf = hadShelf?.key === shelfKey ? hadShelf.shelf : null;
    if (!shelf) {
      const dirIndex = buildFileDirIndex(scan.files);
      const canvasParts = new Map(pictures.map(c => [c.source, [c.source, c.path, ...this.sourceFiles(project, c.source, dirIndex)].filter(file => names.has(file))]));
      shelf = shelfOf({ files:scan.files, pictures, canvasParts, references, deletedLines, lines:everyLine, topics:scan.topics, resultOf:s => (buildResults?.has(s) ? buildResults.get(s) : this.stationResult(project, s)), timeOf });
    }
    buildResults?.clear();
    // The same list of files with the same shelf is the same classified list: the page is then sent no file at all (stateChanges).
    // A file's entry in the folder's list is kept while the file is as it was (relisted), so its item is too: what is sent of the
    // files is then worked out from the few that changed.
    const sameShelf = hadShelf?.shelf === shelf, items = sameShelf ? hadShelf.items : new WeakMap();
    const classifiedFiles = sameShelf && hadShelf.files === scan.files ? hadShelf.classified : scan.files.map(f => {
      let item = items.get(f);
      if (item) return item;
      item = { path:f.path, size:f.size, mtime:f.mtime, ...shelf.files.get(f.path) };
      if (f.gen) Object.defineProperty(item, "gen", { value:f.gen, configurable:true });
      items.set(f, item);
      return item;
    });
    const keyHash = sameShelf && hadShelf?.keyHash ? hadShelf.keyHash : F.hashText(shelfKey).slice(0, 16);
    const filesSig = shelfFilesSig(scan.files);
    const facets = shelfFacetsOf(shelfKey, references, pictures);
    (this.shelfMemo ||= new Map()).set(shelfId, { key:shelfKey, keyHash, facets, filesSig, shelf, files:scan.files, classified:classifiedFiles, items });
    // The Lines' part of the state is the one kept: only the files, and what is made from them, are this state's own.
    if (lined) return { state:{ ...lined.state, rev:F.hashText(`${lined.state.rev}\u0001${listSig(scan.files)}`), lines, landed, backlog, pictures, files:classifiedFiles, artifacts:shelf.artifacts, latestFiles:latestFilesOf(classifiedFiles, pictures) }, topics:scan.topics, nextReviewDeadline:kept.meta.nextReviewDeadline, resumeChecks:lined.resumeChecks || [] };
    const offerSkill = this.offerSkillFor(project);
    const sig = F.hashText(JSON.stringify([[...ratings], listSig(scan.files), this.localRunEntries().map(([key, r]) => [key, r.stepId, Boolean(r.stopping), Boolean(r.reserved)]), [...this.live.values()].flatMap(all => [...all.values()].map(r => [r.stepId, r.agent, r.sessionId, Boolean(r.asking)])), kept.meta.nextReviewDeadline === Infinity ? 0 : kept.meta.nextReviewDeadline, lines.map(l => [l.diff, l.conversations, l.running, Boolean(l.canContinue), l.stations.filter(s => s.state === "active" || s.reviewing || s.reviewStopped || s.canContinue).map(s => [s.id, s.state, Boolean(s.reviewing), s.reviewStopped?.stoppedAt || "", Boolean(s.canContinue)])]), project.name, project.autoWake, project.follow, project.projectMemory, project.projectTopics, project.prompt || "", project.pinned, project.favoriteFiles, project.codePaths, project.docsPath, project.roles, offerSkill, this.trunkKey(project), project.trunkCache?.git, this.branchCache.get(this.gitId(project))?.tree || {}]));
    const state = {
      format:2,
      deleted:this.deletedOf(project, removed, new Map(scan.topics.map(t => [t.slug, t.title]))),
      deletionWarnings:Object.values(this.store.deleted).filter(d => d.projectId === project.id && d.phase === "blocked").map(d => ({ slug:d.slug, message:d.error, original:d.original, recovery:d.trash })),
      rev:sig,
      project:{ id:project.id, name:project.name, color:project.color, pinned:project.pinned, example:project.example || "", trunk:this.trunkOf(project), here:this.hereOf(project), git:project.trunkCache?.git, code:project.codePaths.length > 0, ...this.foldersOf(project), autoWake:project.autoWake !== false, follow:project.follow !== false, defaultAgent:project.defaultAgent, roles:project.roles || {}, archived:Boolean(project.archived), archivedAt:project.archivedAt || 0, myCanvases:Boolean(project.myCanvases), quickLines:Boolean(project.quickLines), createdAt:project.createdAt || 0, lineOrder:project.lineOrder || [], lineSort:project.lineSort || "time", favoriteFiles:project.favoriteFiles || [], canvasSkill:Boolean(project.canvasSkill), offerSkill, synced:Boolean(project.synced), skillFolders:(project.canvasSkillFolders || []).length, projectMemory:project.projectMemory !== false, projectTopics:Knowledge.topicsOn(project), ...(Knowledge.TOPICS.hidden ? { topicsHidden:true } : {}), memorySkill:project.memorySkill !== false, memoryFolders:(project.memorySkillFolders || []).length, memoryCommand:Memory.commandFor(project.docsPath), prompt:project.prompt || "", vault:{ path:project.docsPath, code:project.codePaths.map(p => ({ path:p })) } },
      tokens:this.projectTokens(project, [...lines, ...landed, ...backlog], { pinned:fresh, freshLines:kept.fresh }),
      // The knowledge Topics agents keep (knowledge.js), each with the Lines its Lines table names.
      knowledge:this.store.layoutOf(project) === 2 && Knowledge.topicsOn(project) ? Knowledge.topicsOf(project.docsPath).map(t => ({ path:t.path, id:t.id, area:t.area, title:t.title, goal:t.goal, left:t.left, parent:t.parent, lines:t.lines, status:t.status, by:t.by, sig:t.sig })) : [],
      areas:this.store.layoutOf(project) === 2 ? Knowledge.areasOf(project.docsPath) : [],
      areaDetails:this.store.layoutOf(project) === 2 ? Knowledge.areaDetailsOf(project.docsPath) : {},
      understanding:this.store.layoutOf(project) === 2 && Knowledge.topicsOn(project) && fs.existsSync(path.join(project.docsPath, L.UNDERSTANDING)),
      lines, landed, backlog, branches:this.branchCache.get(this.gitId(project))?.tree || {}, notes:scan.notes, pictures, files:classifiedFiles, artifacts:shelf.artifacts, latestFiles:latestFilesOf(classifiedFiles, pictures),
      // Kept in Cloud: files both sides changed that could not be merged, both kept until the person chooses.
      conflicts:this.cloudConflicts?.(project) || [],
    };
    return { state, facets, topics:scan.topics, nextReviewDeadline:kept.meta.nextReviewDeadline, resumeChecks:[...kept.meta.resumeChecks.entries()] };
  }
  // Cooperative yielding variant of makeState() for background Cloud sync builds on large projects so they never stall HTTP requests.
  async makeStateAsync(project, files = null, { fresh = false, lined = null, whole = false, pending = false, startup = null, sliceMs = 5, reuseScan = false } = {}) {
    sliceMs = Math.min(sliceMs, 5);
    let sliceStart = performance.now();
    const maybeYield = async () => {
      if (performance.now() - sliceStart >= sliceMs) {
        await new Promise(resolve => setImmediate(resolve));
        sliceStart = performance.now();
      }
    };
    if (!lined && this.ensureLayout(project)) files = null;
    if (!lined && this.upgradeAll(project, files)) files = null;
    await maybeYield();
    const scan = lined ? { files, topics:lined.topics, notes:lined.state.notes }
      : reuseScan && files && !fresh && !startup && !pending && !whole ? await this.taskSnapshot(project, files, this.states.get(project.id)?.files, maybeYield)
      : await this.store.scanAsync(project, files, { trust:true }, maybeYield);
    if (!lined && !startup) this.refreshGit(project, scan.topics);
    const lines = lined ? [...lined.state.lines] : [], landed = lined ? [...lined.state.landed] : [], backlog = lined ? [...lined.state.backlog] : [], removed = lined ? null : this.removedByLine(project);
    const ratings = lined ? null : this.orchestrator?.scoresByLine?.(project) || new Map();
    const snapshot = reuseScan && scan.files.length < this.store.maxEntries && this.store.layoutOf(project) === 2 ? snapshotOf(scan) : null;
    if (!lined) await prepareIndex(this.scanIndexMemo ||= new WeakMap(), scan.files, snapshot?.delta, maybeYield);
    const buildResults = lined ? null : new Map();
    const kept = lined ? Object.assign(() => null, { fresh:new WeakSet(), prune:() => {}, meta:{ nextReviewDeadline:lined.nextReviewDeadline ?? Infinity, resumeChecks:new Map(lined.resumeChecks || []) } }) : this.keptLines(project, scan, ratings, { fresh, deferPrune:true, startup, snapshot, removedBySlug:removed, buildResults });
    if (!lined) try {
      for (let i = 0; i < scan.topics.length; i++) {
        const t = scan.topics[i];
        const line = kept(t, removed.get(t.slug)?.slice(0, 12), i);
        if (line.archived) landed.push(line); else if (line.queued) backlog.push(line); else lines.push(line);
        if (performance.now() - sliceStart >= sliceMs) {
          await maybeYield();
          kept.refreshOwners();
        }
      }
      if (!startup) kept.prune();
    } finally { kept.flush(); }
    const listed = new Set(), past = [];
    if (!pending && !kept.fileMap) for (let i = 0; i < scan.files.length; i++) {
      listed.add(scan.files[i].path);
      if ((i & 1023) === 1023) await maybeYield();
    }
    if (!pending) for (const line of [...lines, ...landed, ...backlog]) for (const f of LINKED.get(line) || []) if (!kept.fileMap?.has(f.path) && !listed.has(f.path)) { listed.add(f.path); past.push(f); }
    if (past.length) {
      const was = (this.pastMemo ||= new Map()).get(project.id), same = was && was.base === scan.files && was.past.length === past.length && past.every((f, i) => f === was.past[i]);
      const joined = same ? was.joined : [...scan.files, ...past];
      if (!same && !lined && !whole) this.pastMemo.set(project.id, { base:scan.files, past, joined });
      scan.files = joined;
    }
    await maybeYield();
    if (!lined) lines.sort((a, b) => a.landed - b.landed || (a.landed ? b.statusAt - a.statusAt : a.statusAt - b.statusAt) || a.slug.localeCompare(b.slug));
    if (!lined) groupByBranch(lines);
    if (!lined && !startup) this.refreshBranches(project, lines);
    if (!lined) landed.sort((a, b) => (a.archivedAt || 0) - (b.archivedAt || 0) || String(a.landedAt).localeCompare(String(b.landedAt)) || a.id.localeCompare(b.id));
    await maybeYield();
    const { pictures, classifiedFiles, shelf, facets, everyLine } = await projectFiles({
      deleted:this.store.deleted, shelves:this.shelfMemo ||= new Map(),
      canvasMeta:(...args) => this.canvasMeta(...args), sourceFiles:(...args) => this.sourceFiles(...args),
      stationResult:(p, s) => (buildResults?.has(s) ? buildResults.get(s) : this.stationResult(p, s)), fileReferencesAsync:(...args) => this.fileReferencesAsync(...args),
      shelfKeyAsync:(...args) => this.shelfKeyAsync(...args),
    }, { project, scan, lines, landed, backlog, kept, lined, whole, pending, startup, fresh, maybeYield });
    buildResults?.clear();
    if (pending) return { state:{ pictures, files:classifiedFiles } };
    if (lined) return { state:{ ...lined.state, rev:F.hashText(`${lined.state.rev}\u0001${listSig(scan.files)}`), lines, landed, backlog, pictures, files:classifiedFiles, artifacts:shelf.artifacts, latestFiles:latestFilesOf(classifiedFiles, pictures) }, topics:scan.topics, nextReviewDeadline:kept.meta.nextReviewDeadline, resumeChecks:lined.resumeChecks || [] };
    const offerSkill = this.offerSkillFor(project);
    const sig = F.hashText(JSON.stringify([[...ratings], listSig(scan.files), this.localRunEntries().map(([key, r]) => [key, r.stepId, Boolean(r.stopping), Boolean(r.reserved)]), [...this.live.values()].flatMap(all => [...all.values()].map(r => [r.stepId, r.agent, r.sessionId, Boolean(r.asking)])), kept.meta.nextReviewDeadline === Infinity ? 0 : kept.meta.nextReviewDeadline, lines.map(l => [l.diff, l.conversations, l.running, Boolean(l.canContinue), l.stations.filter(s => s.state === "active" || s.reviewing || s.reviewStopped || s.canContinue).map(s => [s.id, s.state, Boolean(s.reviewing), s.reviewStopped?.stoppedAt || "", Boolean(s.canContinue)])]), project.name, project.autoWake, project.follow, project.projectMemory, project.projectTopics, project.prompt || "", project.pinned, project.favoriteFiles, project.codePaths, project.docsPath, project.roles, offerSkill, this.trunkKey(project), project.trunkCache?.git, this.branchCache.get(this.gitId(project))?.tree || {}]));
    await maybeYield();
    const tokens = startup ? null : await this.projectTokensAsync(project, everyLine, { pinned:fresh, freshLines:kept.fresh }, maybeYield);
    await maybeYield();
    const latestFiles = latestFilesOf(classifiedFiles, pictures);
    const state = {
      format:2,
      deleted:this.deletedOf(project, removed, new Map(scan.topics.map(t => [t.slug, t.title]))),
      deletionWarnings:Object.values(this.store.deleted).filter(d => d.projectId === project.id && d.phase === "blocked").map(d => ({ slug:d.slug, message:d.error, original:d.original, recovery:d.trash })),
      rev:sig,
      project:{ id:project.id, name:project.name, color:project.color, pinned:project.pinned, example:project.example || "", trunk:this.trunkOf(project), here:this.hereOf(project), git:project.trunkCache?.git, code:project.codePaths.length > 0, ...this.foldersOf(project), autoWake:project.autoWake !== false, follow:project.follow !== false, defaultAgent:project.defaultAgent, roles:project.roles || {}, archived:Boolean(project.archived), archivedAt:project.archivedAt || 0, myCanvases:Boolean(project.myCanvases), quickLines:Boolean(project.quickLines), createdAt:project.createdAt || 0, lineOrder:project.lineOrder || [], lineSort:project.lineSort || "time", favoriteFiles:project.favoriteFiles || [], canvasSkill:Boolean(project.canvasSkill), offerSkill, synced:Boolean(project.synced), skillFolders:(project.canvasSkillFolders || []).length, projectMemory:project.projectMemory !== false, projectTopics:Knowledge.topicsOn(project), ...(Knowledge.TOPICS.hidden ? { topicsHidden:true } : {}), memorySkill:project.memorySkill !== false, memoryFolders:(project.memorySkillFolders || []).length, memoryCommand:Memory.commandFor(project.docsPath), prompt:project.prompt || "", vault:{ path:project.docsPath, code:project.codePaths.map(p => ({ path:p })) } },
      tokens,
      knowledge:this.store.layoutOf(project) === 2 && Knowledge.topicsOn(project) ? Knowledge.topicsOf(project.docsPath).map(t => ({ path:t.path, id:t.id, area:t.area, title:t.title, goal:t.goal, left:t.left, parent:t.parent, lines:t.lines, status:t.status, by:t.by, sig:t.sig })) : [],
      areas:this.store.layoutOf(project) === 2 ? Knowledge.areasOf(project.docsPath) : [],
      areaDetails:this.store.layoutOf(project) === 2 ? Knowledge.areaDetailsOf(project.docsPath) : {},
      understanding:this.store.layoutOf(project) === 2 && Knowledge.topicsOn(project) && fs.existsSync(path.join(project.docsPath, L.UNDERSTANDING)),
      lines, landed, backlog, branches:this.branchCache.get(this.gitId(project))?.tree || {}, notes:scan.notes, pictures, files:classifiedFiles, artifacts:shelf.artifacts, latestFiles,
      conflicts:this.cloudConflicts?.(project) || [],
    };
    return { state, facets, taskTable:kept.table, topics:scan.topics, nextReviewDeadline:kept.meta.nextReviewDeadline, resumeChecks:[...kept.meta.resumeChecks.entries()] };
  }
};
