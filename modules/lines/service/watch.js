"use strict";
// Watching the folders of open projects.
const fs = require("node:fs");
const path = require("node:path");
const RuntimeOwner = require("../../agents/runtime-owner.js");
const { writeAtomic } = require("../../projects/store.js");
const { SOURCE:PICTURE_SOURCE } = require("../../projects/canvas-file.js");
const { TRANSIENT_STOP_REASONS } = require("./stop-notes.js");
const { ARCHIVED } = require("./steps.js");

module.exports = class Watch {
  // Watches every project's files: a Topic edited in any editor, or an answer ticked in it.
  async watchAll() {
    for (const project of this.store.projects) {
      if (this.ownerLost()) return;
      // One project's folder gone or broken (or a single Topic in it) never stops the others being watched.
      // Let the first page finish its scan before regenerating Markdown. Other
      // projects and the separate agent/keeper checks still get their turn.
      const opening = this.startupViews.get(project.id);
      if (this.inflightStartup.has(project.id) || (opening && !opening.hydrating && opening.watchAfter > Date.now())
        || (!this.states.get(project.id)?.state && this.inflightState.has(project.id))) continue;
      try { if (await this.watchProject(project) === false) return; } catch { continue; }
    }
  }
  claimProjectWatch(project) {
    if (!project?.docsPath) return true;
    const key = (() => { try { return fs.realpathSync(project.docsPath); } catch { return path.resolve(project.docsPath); } })();
    const leases = (this.projectWatchLeases ||= new Map());
    if (leases.has(key)) return true;
    const retryAt = (this.projectWatchRetry ||= new Map()).get(key) || 0;
    if (Date.now() < retryAt) return false;
    const taken = RuntimeOwner.acquireFolder(project.docsPath, () => this.runtimeInfo || {});
    if (taken.release) {
      leases.set(key, taken.release);
      this.projectWatchRetry.delete(key);
      return true;
    }
    this.projectWatchRetry.set(key, Date.now() + 5000);
    return false;
  }
  // Asks without blocking whether another PenEcho watches the folder, so the locked claim (which may start a probe process) runs
  // only when the folder looks free.
  async projectWatchFree(project) {
    if (!project?.docsPath) return true;
    const key = (() => { try { return fs.realpathSync(project.docsPath); } catch { return path.resolve(project.docsPath); } })();
    if (this.projectWatchLeases?.has(key)) return true;
    if (Date.now() < ((this.projectWatchRetry ||= new Map()).get(key) || 0)) return false;
    if (!(await RuntimeOwner.folderHeldElsewhere(project.docsPath))) return true;
    this.projectWatchRetry.set(key, Date.now() + 5000);
    return false;
  }
  releaseProjectWatches() {
    this.watchScans = null;
    if (this.projectWatchLeases) {
      for (const release of this.projectWatchLeases.values()) { try { release(); } catch {} }
      this.projectWatchLeases.clear();
    }
    this.projectWatchRetry?.clear();
  }
  // False once this server no longer owns the runtime.
  async watchProject(project) {
    if (!(await this.projectWatchFree(project)) || !this.claimProjectWatch(project)) return true;
    // One list of the folder for the whole look, kept up to date by its watcher: an idle project of 10,000 files was walked twice
    // every three seconds (PE-692). Where nothing watches the folder it is still walked once for each look.
    this.ensureLayout(project);
    this.upgradeAll(project, this.folderWatch.currentList(project.docsPath, "", 0));
    await this.watchTrunk(project);
    if (this.ownerLost()) return false;
    const startStamp = this.folderWatch.cleanStamp(project.docsPath);
    const initialFiles = await this.folderListAsync(project);
    if (this.ownerLost()) return false;
    const useAsyncSync = typeof this.store.syncGeneratedAsync === "function" && !Object.hasOwn(this.store, "syncGenerated");
    // Reuse only the generated Markdown pass, never ownership, Git, recovery
    // or answer checks. An unwatched, dirty or replaced list always rescans.
    const scans = this.watchScans ||= new WeakMap();
    const stamp = () => useAsyncSync ? this.folderWatch.cleanStamp(project.docsPath, initialFiles) : null;
    const inputs = () => JSON.stringify([project.docsPath, project.name, project.prefix, project.codePaths,
      this.trunkOf(project), this.store.deletedVersion, this.stateVersion - this.scopedVersions, this.projectVersions.get(project.id)]);
    const before = stamp(), key = inputs(), prior = scans.get(project);
    let scan = before != null && startStamp === before && prior?.stamp === before && prior.key === key && prior.until > Date.now()
      && prior.files.deref() === initialFiles && prior.scan.deref();
    if (scan) this.store.refreshMemory(project, { trust:true });
    else {
      scan = useAsyncSync
        ? await this.store.syncGeneratedAsync(project, this.trunkOf(project), initialFiles)
        : this.store.syncGenerated(project, this.trunkOf(project), initialFiles);
      if (before != null && startStamp === before && stamp() === before && inputs() === key) {
        scans.set(project, { stamp:before, key, until:Date.now() + 30_000, files:new WeakRef(initialFiles), scan:new WeakRef(scan) });
      } else scans.delete(project);
    }
    if (this.ownerLost()) return false;
    const scanState = this.stateVersion, scanMark = this.store.watch?.mark(project.docsPath) ?? null;
    await this.migrateLegacySkills(project).catch(() => {});
    await this.keepSkill(project).catch(() => {});
    await this.keepMemorySkill(project).catch(() => {});
    // A Canvas in a folder of a Line's folder is beside a big folder's list: the ones the watcher named get their picture too.
    const listed = await this.folderListAsync(project), deep = (this.store.besideNamedTaken?.(project) || []).filter(rel => PICTURE_SOURCE.test(rel) && this.store.exists(project, rel));
    await this.makePictures(project, deep.length ? [...listed, ...deep.map(rel => ({ path:rel }))] : listed).catch(() => {});
    if (this.ownerLost()) return false;
    let freshScan = before == null || (stamp() === before && inputs() === key);
    if (await this.landMergedBranches(project, scan.topics).catch(() => false)) {
      if (this.ownerLost()) return false;
      const useAsyncScan = typeof this.store.scanAsync === "function" && !Object.hasOwn(this.store, "scan");
      scan = useAsyncScan ? await this.store.scanAsync(project) : this.store.scan(project);
      freshScan = false;
    }
    const batch = {};
    const unchanged = () => freshScan && this.stateVersion === scanState && (this.store.watch?.mark(project.docsPath) ?? null) === scanMark;
    try {
      return await this.watchTopics(project, scan, batch, unchanged);
    } finally {
      if (batch.seen && !this.ownerLost()) writeAtomic(this.seenFile, JSON.stringify(this.seen));
    }
  }
  async watchTopics(project, scan, batch, unchanged) {
    for (const t of scan.topics) {
      if (this.ownerLost()) return false;
      if (ARCHIVED.has(t.doc.status)) continue;
      try {
        let touched = false;
        if (t.doc.status === "stopped" && TRANSIENT_STOP_REASONS.has(t.doc.front.why)) {
          this.reconcileOwnedLine(project, t.slug);
          await this.healFinishedInterrupted(project, t).catch(() => {});
          touched = true;
        }
        if (this.leftWorking(project, t)) { await this.healLeftWorking(project, t).catch(() => {}); touched = true; }
        // A merge asked for here and done anywhere, even by hand, is seen.
        if (t.doc.front["merge into"] && !["working", "landed"].includes(t.doc.status) && !this.runs.has(this.key(project, t.slug))) { await this.checkMerged(project, t.slug).catch(() => {}); touched = true; }
        const reuse = !touched && unchanged();
        if (this.hasTickedQuestions(project, t.slug, t.doc, { trust:true, detailEntries:reuse ? scan.detailEntries : null, facts:reuse ? scan.detailFacts?.get(t.slug) : null })) {
          const qsState = this.lineQuestionsState(project, t.slug, t.doc, { trust:true });
          const ticked = qsState.allQuestions.find(q => q.ticked);
          if (ticked) {
            const qRev = ticked.workId ? qsState.revByStep.get(ticked.workId) : qsState.combinedRev;
            await this.answer(project, t.slug, ticked.id, ticked.ticked, { questionRev:qRev, ...(ticked.workId ? { stepId:ticked.workId } : {}), fromWatch:true }).catch(() => {});
            continue;
          }
        }
        await this.pickUp(project, t.slug, { prefetched:reuse ? t : null, batch }).catch(() => {});
      } catch { /* This Topic is tried again at the next look. */ }
    }
    return true;
  }
};
