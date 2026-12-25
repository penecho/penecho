"use strict";
// A project's state, made again only when something it is made from changed.
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../projects/format.js");
const Light = require("../../projects/light-state.js");
const Git = require("../../../packages/platform/git.js");
const { branchTree } = require("../../projects/branches.js");
const { failure } = require("../../projects/store.js");
const { WATCH_MS } = require("./run-output.js");
const { STATE_BLIND, STATE_FRESH_MS, listSig, recordOf, shelfFilesSig, singleFlight } = require("./state-inputs.js");
const { runFields, liveFields } = require("./task-table.js");
const { STATE_VIEWS } = require("./state-views.js");
const { REMOVED } = require("./names.js");

module.exports = class StateCache {
  // How much each line's branch changed against its base. One look at the branch tips says which branches moved since they were
  // measured; only those are measured again, three at a time. With nothing moved this is one Git call, however many lines there are.
  // The Topics, or lines, of one code folder's stand-in.
  topicsIn(g, topics) { const folder = this.codePath(g); return topics.filter(t => this.folderOfDoc(g, t.doc) === folder); }
  refreshGit(project, topics, one = false) {
    const now = Date.now();
    if (!one && (project.codePaths || []).length > 1) {
      // Check the 2-second throttle per code folder before calling folderGits()/folderMatch().
      const codePaths = project.codePaths;
      let anyDue = false;
      for (let i = 0; i < codePaths.length; i++) {
        const f = codePaths[i];
        if (!f || (i > 0 && f === codePaths[0])) continue;
        const round = this.gitRounds.get(i === 0 ? project.id : `${project.id}\0${f}`);
        if (!round || (!round.running && now - round.at >= 2000)) { anyDue = true; break; }
      }
      if (!anyDue) return;
      const due = this.folderGits(project).filter(g => {
        if (!this.codePath(g)) return false;
        const round = this.gitRounds.get(this.gitId(g));
        return !round || (!round.running && now - round.at >= 2000);
      });
      if (!due.length) return;
      const branched = topics.filter(t => t.doc.front.branch && !F.FINISHED.has(t.doc.status));
      for (const g of due) this.refreshGit(g, branched.length ? this.topicsIn(g, branched) : branched, true);
      return;
    }
    const code = this.codePath(project);
    if (!code) return;
    const round = this.gitRounds.get(this.gitId(project)) || { at:0, running:null };
    if (round.running || now - round.at < 2000) return;
    const trunk = this.trunkOf(project);
    const wanted = topics.filter(t => t.doc.front.branch && !F.FINISHED.has(t.doc.status)).map(t => ({ key:this.key(project, t.slug), branch:t.doc.front.branch, base:t.doc.front.base || trunk }));
    round.at = Date.now();
    this.gitRounds.set(this.gitId(project), round);
    if (!wanted.length) return;
    round.running = (async () => {
      const tips = await this.watchedTips(project), moved = [];
      if (!tips.size) return;
      for (const w of wanted) {
        w.sig = `${tips.get(w.base) || w.base}...${tips.get(w.branch) || ""}`;
        if (this.gitCache.get(w.key)?.sig !== w.sig) moved.push(w);
      }
      let next = 0;
      const measure = async () => {
        while (next < moved.length) {
          const w = moved[next++];
          const diff = await Git.diffStat(code, w.base, w.branch).catch(() => null);
          this.gitCache.set(w.key, { at:Date.now(), diff:diff || this.gitCache.get(w.key)?.diff || null, sig:w.sig });
        }
      };
      await Promise.all([measure(), measure(), measure()]);
    })().catch(() => {}).finally(() => { round.running = null; round.at = Date.now(); });
  }
  // How the branches on the map relate. One look at the branch tips says whether anything has moved, so this costs next to nothing when nothing has.
  refreshBranches(project, lines, one = false) {
    if (!one && (project.codePaths || []).length > 1) { for (const g of this.folderGits(project)) { const folder = this.codePath(g); this.refreshBranches(g, lines.filter(l => (l.codeFolder || this.codePath(project)) === folder), true); } return; }
    const code = this.codePath(project), cached = this.branchCache.get(this.gitId(project)), trunk = this.trunkOf(project);
    if (!code || cached?.running) return;
    const known = lines.filter(l => l.branch && l.branch !== trunk).map(l => [l.branch, l.started]);
    if (!known.length && !cached) return;
    // Reordering the Task list cannot change the branch graph.
    const names = JSON.stringify([...known].sort(([a, at], [b, bt]) => a.localeCompare(b) || String(at).localeCompare(String(bt))));
    if (cached && cached.names === names && Date.now() - cached.at < 8000) return;
    const entry = { tree:cached?.tree || {}, sig:cached?.sig || "", at:Date.now(), names, running:null };
    entry.running = (async () => {
      const tips = known.length ? await this.watchedTips(project) : new Map();
      if (known.length && !tips.size) return;
      const sig = JSON.stringify([trunk, tips.get(trunk), names, [...new Set(known.map(([name]) => name))].sort().map(name => tips.get(name))]);
      if (sig === entry.sig) return;
      entry.tree = await branchTree(code, trunk, known.map(([branch, started]) => ({ branch, started })), tips);
      entry.sig = sig;
    })().catch(() => {}).finally(() => { entry.running = null; });
    this.branchCache.set(this.gitId(project), entry);
  }
  // A look at the map waits briefly for this, so a new branch does not appear under main and then move. A slow Git only delays the answer until the next look.
  async branchesSettled(project) {
    const running = (project.folderKey ? [project] : this.folderGits(project)).map(g => this.branchCache.get(this.gitId(g))?.running).filter(Boolean);
    if (!running.length) return false;
    await Promise.race([Promise.all(running), new Promise(resolve => { setTimeout(resolve, 1500).unref?.(); })]);
    return true;
  }
  // ---------- A project's state, made again only when something it is made from changed (S1) ----------
  // One project's change makes that project's state again, not every other's: stateVersion counts all of them, projectVersions each project's own.
  changed(project = null, names = null, { routed = false } = {}) {
    this.changedState(project);
    this.folderWatch.touch(project?.docsPath || null, names, { routed });
  }
  // Invalidate memory only. Omitting the project still invalidates every state.
  changedState(project = null) {
    this.stateVersion++;
    if (project?.id) { this.scopedVersions++; this.projectVersions.set(project.id, (this.projectVersions.get(project.id) || 0) + 1); }
  }
  // Moves whenever the project's own files or work changed, so a reader of the kept state knows it may be an old one. In memory only.
  changeMark(project) { return `${this.folderWatch.version(project.docsPath)}|${this.projectVersions.get(project.id) || 0}`; }
  // What a project's state is made from, besides its folder: what runs, what Git said, sessions, the project's own settings.
  // Cheap to work out: it is all in memory. A change to any of it gives a new key.
  memoryKey(project) {
    const prefix = `${project.id}/`, parts = [this.stateVersion - this.scopedVersions, this.projectVersions.get(project.id) || 0, this.store.deletedVersion || 0, recordOf(project, STATE_BLIND), this.offerSkillFor(project), this.trunkKey(project), this.branchCache.get(this.gitId(project))?.sig || "", this.schedules?.version?.() || 0];
    for (const [key, run] of this.localRunEntries()) if (key.startsWith(prefix)) parts.push(key, ...runFields(run, this.runs.get(key)));
    if (this.leftRunning?.length) {
      for (const entry of this.leftRunning) {
        const k = typeof entry === "string" ? entry : entry?.key;
        if (!k || !k.startsWith(prefix)) continue;
        const pids = this.orphanPidsOf(entry);
        if (entry?.discoveryIncomplete || pids.length) parts.push("orphan", k, entry?.stepId || "", entry?.agent || "", Boolean(entry?.discoveryIncomplete), pids.join(","));
      }
    }
    for (const [key, count] of this.stopActiveCounts) if (count > 0 && key.startsWith(prefix)) parts.push("stop", key, count);
    for (const [key, count] of this.startsNow) if (count > 0 && key.startsWith(prefix)) parts.push("start", key, count);
    if (this.conversations) {
      const appOwners = [];
      for (const rec of this.projectConversations(project)) {
        if (rec?.appStep && rec.projectId === project.id && rec.stepId === rec.appStep) appOwners.push(`${rec.slug}\u0003${rec.appStep}`);
      }
      if (appOwners.length) { appOwners.sort(); parts.push("appOwners", ...appOwners); }
    }
    for (const [key, all] of this.live) if (key.startsWith(prefix)) for (const e of all.values()) parts.push(key, ...liveFields(e));
    for (const [key, git] of this.gitCache) if (key.startsWith(prefix)) parts.push(key, git.sig, JSON.stringify(git.diff));
    parts.push("sess", this.sessionsGlobalVersion || 0, this.projectSessionVersions?.get(project.id) || 0);
    // What was taken off each line lies in .trash/removed, which the folder's list leaves out. A few small files, looked at each time.
    try {
      const dir = path.join(project.docsPath, REMOVED);
      for (const name of fs.readdirSync(dir)) { const stat = fs.statSync(path.join(dir, name), { throwIfNoEntry:false }); parts.push(name, stat?.mtimeMs, stat?.size); }
    } catch { /* Nothing was taken off. */ }
    return parts.join("\u0001");
  }
  // The state is kept with its key. A look whose key is the same is given the same state; nothing is read again.
  //   fresh  how old the folder's list may be when its watcher says nothing changed (1 s for a page; 4 s for the list of projects)
  //   want   "summary" for the list of projects: a project nobody has opened lately keeps only its summary
  cachedState(project, options) {
    if (this.releaseRuntime || this.readLease) return this.readCachedState(project, options);
    // Offline state construction can migrate files. Leave live state to its owner's GET endpoint.
    const { release } = this.claimRuntime(false);
    try { return this.readCachedState(project, options); } finally { release(); }
  }
  // The folder's list, as fresh as its watcher keeps it (folder-watch.js): files PenEcho or the watcher named are looked at again, a walk only when that cannot do.
  // A big folder's is its everyday list (store.js everydayWalk): the Lines, their Works and what is right in each Line's folder.
  folderList(project, fresh = WATCH_MS) {
    return this.folderWatch.key(project.docsPath, () => this.store.everydayWalk(project), fresh, (files, names) => this.store.relisted(project, files, names), "", () => this.store.besideGeneration).listed;
  }
  // The everyday list with the key it stands for ({ key, files, listed }), taken without holding the server (folder-watch.js keyAsync).
  folderKeyAsync(project, fresh = WATCH_MS) {
    return this.folderWatch.keyAsync(project.docsPath, () => this.store.everydayWalkAsync(project), fresh, (files, names) => this.store.relisted(project, files, names), "", () => this.store.besideGeneration);
  }
  async folderListAsync(project, fresh = WATCH_MS) {
    return (await this.folderKeyAsync(project, fresh)).listed;
  }
  // Every file of the folder, for what shows or changes them all (Canvases & files, a file put away). Kept beside the everyday list
  // by the same watcher once something asks for it; a small folder has one list for both.
  wholeList(project, fresh = WATCH_MS) {
    const everyday = this.folderList(project, fresh);
    if (!this.store.isEveryday(everyday)) return everyday;
    return this.folderWatch.key(project.docsPath, () => this.store.walk(project), fresh, (files, names) => this.store.relisted(project, files, names), "whole", () => this.store.besideGeneration).listed;
  }
  async wholeListAsync(project, fresh = WATCH_MS) {
    const everyday = await this.folderListAsync(project, fresh);
    if (!this.store.isEveryday(everyday)) return everyday;
    return (await this.folderWatch.keyAsync(project.docsPath, () => this.store.walkAsync(project), fresh, (files, names) => this.store.relisted(project, files, names), "whole", () => this.store.besideGeneration)).listed;
  }
  // The state with every file of the folder in it: the same Lines as the state kept (`entry`), with the Canvases, the shelf and
  // the list of files made from `files`. Kept with the state it was made from until either changes.
  reuseWhole(entry, sig) {
    const old = entry.whole;
    if (!old || old.sig !== sig || old.facets !== entry.facets) return null;
    if (old.linedRev === entry.state.rev) return old;
    // Reuse only the shelf projection. A status change can replace every Line,
    // and the caller must see the new Line objects and their current order.
    const { pictures, files, artifacts, latestFiles } = old.state;
    return entry.whole = { sig, facets:entry.facets, linedRev:entry.state.rev, views:new Map(),
      state:{ ...entry.state, rev:F.hashText(entry.state.rev + "\u0001" + sig), pictures, files, artifacts, latestFiles } };
  }
  wholeOf(project, entry, files) {
    if (!entry.everyday) return entry;
    const sig = listSig(files);
    return this.reuseWhole(entry, sig) || (entry.whole = { sig, facets:entry.facets, linedRev:entry.state.rev,
      state:this.makeState(project, files, { lined:entry }).state, views:new Map() });
  }
  async wholeOfAsync(project, entry, files, { sliceMs = 5 } = {}) {
    if (!entry.everyday) return entry;
    const sig = listSig(files);
    for (;;) {
      const hit = this.reuseWhole(entry, sig);
      if (hit) return hit;
      const result = await singleFlight(this.inflightWhole, project.id, async () => {
        const made = await this.makeStateAsync(project, files, { lined:entry, sliceMs });
        return entry.whole = { sig, facets:entry.facets, linedRev:entry.state.rev, state:made.state, views:new Map() };
      });
      if (entry.whole === result && result.sig === sig) return result;
    }
  }
  wholeStateOf(project) {
    const read = () => { const entry = this.readCachedState(project); return entry.everyday ? this.wholeOf(project, entry, this.wholeList(project, STATE_FRESH_MS)).state : entry.state; };
    if (this.releaseRuntime || this.readLease) return read();
    const { release } = this.claimRuntime(false);
    try { return read(); } finally { release(); }
  }
  async wholeStateOfAsync(project) {
    const entry = await this.cachedStateAsync(project);
    return entry.everyday ? (await this.wholeOfAsync(project, entry, await this.wholeListAsync(project, STATE_FRESH_MS))).state : entry.state;
  }
  readCachedState(project, { fresh = STATE_FRESH_MS, want = "state" } = {}) {
    const folder = this.folderWatch.key(project.docsPath, () => this.store.everydayWalk(project), fresh, (files, names) => this.store.relisted(project, files, names), "", () => this.store.besideGeneration);
    return this.cachedStateFromFolder(project, folder, { want });
  }
  async readCachedStateAsync(project, { fresh = STATE_FRESH_MS, want = "state" } = {}) {
    for (let attempt = 0; ; attempt++) {
      if (this.foldersHeld && !project.example) throw failure("FOLDERS_HELD", "Project folders are held.", 423);
      if (this.closing) throw failure("CLOSING", "PenEcho is shutting down.", 503);
      const folder = await this.folderKeyAsync(project, fresh);
      const hit = this.currentState(project, folder, want);
      if (hit) return hit;
      const version = this.folderWatch.version(project.docsPath), memory = this.memoryKey(project);
      const initialBuild = !this.states.get(project.id)?.state, startWriteVersion = this.writeVersion;
      const { entry, raced } = await singleFlight(this.inflightState, project.id, async () => {
        const previous = this.states.get(project.id);
        const list = folder.listed;
        if (want !== "summary" || this.store.isEveryday(list)) this.hydrateShelf(project);
        await new Promise(resolve => setImmediate(resolve));
        if (this.closing) throw failure("CLOSING", "PenEcho is shutting down.", 503);
        const made = await this.makeStateAsync(project, list, { reuseScan:true });
        await new Promise(resolve => setImmediate(resolve));
        if (this.closing) throw failure("CLOSING", "PenEcho is shutting down.", 503);
        // A synchronous reader may already have installed a newer snapshot.
        const current = this.states.get(project.id);
        if (current !== previous && current?.state) return { entry:current, raced:true };
        const raced = version !== this.folderWatch.version(project.docsPath) || memory !== this.memoryKey(project);
        // Never use a mixture of owners seen across yields as a baseline.
        if (raced) delete made.taskTable;
        // Keep the starting key even under sustained writes. The next read
        // will revalidate it instead of treating this snapshot as up to date.
        return { entry:this.installState(project, folder, want, made, true, memory), raced };
      });
      if (!attempt && (!initialBuild || this.writeVersion !== startWriteVersion) && (raced || entry.key !== folder.key + "\u0002" + memory)) continue;
      if (want === "state") { entry.wantedAt = Date.now(); entry.wantedOrder = ++this.wantedSeq; }
      return entry;
    }
  }
  async cachedStateAsync(project, options) {
    if (this.releaseRuntime) return this.readCachedStateAsync(project, options);
    // Offline readers share one owner lock until the last cooperative read ends.
    const lease = this.readLease ||= { ...this.claimRuntime(false), readers:0 };
    lease.readers++;
    try { return await this.readCachedStateAsync(project, options); }
    finally { if (!--lease.readers) { lease.release(); this.readLease = null; } }
  }
  cachedStateFromFolder(project, folder, { want = "state" } = {}) {
    return this.currentState(project, folder, want) || this.installState(project, folder, want, this.makeState(project, folder.listed));
  }
  currentState(project, folder, want) {
    const key = `${folder.key}\u0002${this.memoryKey(project)}`;
    const entry = this.states.get(project.id);
    const now = Date.now();
    const resumeOk = !entry?.resumeChecks?.length || entry.resumeChecks.every(([id, had]) => (this.agents.hasResumeSession?.("penecho", id) !== false) === had);
    const current = Boolean(entry && entry.key === key && resumeOk && !(entry.nextReviewDeadline <= now));
    if (want === "state") { if (entry) { entry.wantedAt = now; entry.wantedOrder = ++this.wantedSeq; } }
    if (current && (entry.state || (want === "summary" && entry.summary))) {
      // Git is still asked, as before, whether a branch moved; what it finds changes the key.
      if (entry.topics) { this.refreshGit(project, entry.topics); this.refreshBranches(project, entry.state.lines); }
      return entry;
    }
    return null;
  }
  installState(project, folder, want, made, asyncBuild = false, memory = this.memoryKey(project)) {
    const prevEntry = this.states.get(project.id), now = Date.now(), list = folder.listed;
    const facets = made.facets;
    const entry = { files:list, facets, filesSig:shelfFilesSig(list), key:`${folder.key}\u0002${memory}`, everyday:this.store.isEveryday(list), madeAt:now, wantedAt:want === "state" ? now : prevEntry?.wantedAt || 0, wantedOrder:want === "state" ? ++this.wantedSeq : prevEntry?.wantedOrder || 0, nextReviewDeadline:made.nextReviewDeadline ?? Infinity, resumeChecks:made.resumeChecks || [], state:made.state, topics:made.topics, views:new Map(), summary:null };
    if (made.taskTable) entry.taskTable = made.taskTable;
    if (entry.everyday && prevEntry?.whole) entry.whole = prevEntry.whole;
    this.startupViews.delete(project.id);
    this.states.set(project.id, entry);
    if (asyncBuild && !this.foldersHeld && this.projectIndex?.getProjectMeta(project.id)) {
      setImmediate(() => {
        if (!this.closing && this.states.get(project.id) === entry) this.projection.syncProjectIndexSnapshot(project, made.state, made.topics);
      });
    } else this.projection.syncProjectIndexSnapshot(project, made.state, made.topics);
    return entry;
  }
  stateOf(project) { return this.cachedState(project).state; }
  // Complete, fail-closed scan for whole-day Cloud ratings uploads: any directory, Line or Work detail read error throws
  // instead of producing a partial scan that could look like deleted Works (PE-817).
  strictStateOf(project) {
    const scan = this.store.scan(project, null, { strict:true, ratingOnly:true });
    const ratings = this.orchestrator?.scoresByLine?.(project) || new Map(), assigned = this.orchestrator?.assignedByLine?.(project) || new Map();
    const lines = [], landed = [], backlog = [];
    for (const t of scan.topics) {
      const line = this.lineFrom(project, t, ratings.get(t.slug) || [], { strict:true, assigned:assigned.get(t.slug) || null });
      if (line.archived) landed.push(line); else if (line.queued) backlog.push(line); else lines.push(line);
    }
    return { lines, landed, backlog };
  }
  // Step-level execution provenance kept solely in this install's private state folder (never in shared docsPath), so
  // legacy unstamped Works in a shared folder are uploaded only by the install that actually ran or followed them (PE-817).
  hasWorkProvenance(project, slug, stepId) {
    if (!project?.id || !slug || !stepId) return false;
    const key = this.key(project, slug);
    if (this.stepPresets?.has(`${key}:${stepId}`)) return true;
    try { if (this.activity?.hasStep ? this.activity.hasStep(project, slug, stepId) : this.activity?.load(project, slug).rows.some(r => r.step === stepId)) return true; } catch {}
    for (const rec of this.projectConversations(project)) {
      if (rec?.projectId === project.id && rec?.slug === slug && (rec.stepId === stepId || rec.appStep === stepId)) return true;
    }
    return false;
  }
  get stateViews() { return [...Object.keys(STATE_VIEWS), "light"]; }
  // The same state with less in it, for a page that does not need it all (S1). STATE_VIEWS says what each leaves out.
  // "light" is what a project's pages open with (light-state.js): full and parts are what the page asked for besides.
  shapeStateFor(project, kept, entry, view, wants, name, line) {
    const made = entry.views.get(name);
    if (made) return made;
    let shaped = wants ? Light.lightState(entry.state, wants) : STATE_VIEWS[view](entry.state, { line });
    const open = view === "line" ? [line] : shaped.full;
    // Include any classified LINKED files referenced by open lines (e.g. cross-line Work result links) in lineFiles
    // so opening a Line never needs to download the entire project's file list.
    if (shaped.lineFiles && Array.isArray(open) && open.length) shaped = this.withLinkedLineFiles(entry.state, shaped, open);
    // An open Line shows what is in its folder: the folders inside it are read now, for the Lines that are open.
    if (kept.everyday && entry === kept && (shaped.lineFiles || view === "line")) shaped = this.withLineFolders(project, shaped, open);
    // Include each open Line's Work result text so the Line Detail page paints at its final height on first load without expanding after async /doc fetches.
    if (open === "*" || (Array.isArray(open) && open.length)) shaped = this.withStationResults(project, shaped, open);
    entry.views.set(name, shaped);
    return shaped;
  }
  // Match docResultText for legacy plain Work files. Never turn the log
  // sections of a structured Work into an answer when Result is empty.
  openedResult(project, st) {
    const result = this.stationResult(project, st)?.text;
    if (result || st.state !== "done" || !/^works\/[^/]+\/[^/]+\.md$/.test(st.detail)) return result;
    try {
      const entry = this.store.readText(project, st.detail, { trust:true });
      const body = F.splitFront(entry.text).body.trim();
      const marked = /<!--\s*result\s*-->([\s\S]*?)<!--\s*\/result\s*-->/i.exec(body);
      if (marked) return marked[1].trim();
      if (!/^##\s+(?:Asked|Result|Changes|How it was done|Stopped)\b/m.test(body)) return body;
    } catch { /* The file can disappear between reads. */ }
    return "";
  }
  cachedStateLine(st, slug) {
    if (!st || !slug) return null;
    const cache = (this.stateLineIndex ||= new WeakMap());
    const lines = st.lines || null, backlog = st.backlog || null, landed = st.landed || null;
    const linesLen = lines?.length || 0, backlogLen = backlog?.length || 0, landedLen = landed?.length || 0;
    let memo = cache.get(st);
    if (!memo || memo.lines !== lines || memo.backlog !== backlog || memo.landed !== landed ||
        memo.linesLen !== linesLen || memo.backlogLen !== backlogLen || memo.landedLen !== landedLen) {
      const bySlug = new Map();
      for (const rows of [lines, backlog, landed]) {
        if (!rows) continue;
        for (let i = 0; i < rows.length; i++) {
          const x = rows[i];
          if (!x) continue;
          const id = x.id;
          if (id && !bySlug.has(id)) bySlug.set(id, x);
          const sl = x.slug;
          if (sl && !bySlug.has(sl)) bySlug.set(sl, x);
        }
      }
      memo = { lines, backlog, landed, linesLen, backlogLen, landedLen, bySlug };
      cache.set(st, memo);
    }
    return memo.bySlug.get(slug) || null;
  }
  cachedStatePictures(st) {
    const pics = st?.pictures;
    if (!pics?.length) return null;
    const cache = (this.statePictureIndex ||= new WeakMap());
    let memo = cache.get(st);
    if (!memo || memo.pics !== pics || memo.len !== pics.length) {
      const byPath = new Map();
      for (let i = 0; i < pics.length; i++) {
        const pic = pics[i];
        const p = pic?.path;
        if (p && !byPath.has(p)) byPath.set(p, pic);
      }
      memo = { pics, len: pics.length, byPath };
      cache.set(st, memo);
    }
    return memo.byPath;
  }
};
