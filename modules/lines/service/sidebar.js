"use strict";
// The sidebar owns a derived row for each immutable Task. The snapshot
// provider controls access, inflight work, eviction and the recovery path.
const fs = require("node:fs");
const path = require("node:path");
const { replaceCache, sidebarChunks } = require("./read-cache.js");
const F = require("../../projects/format.js");
const LINE_STATUS = require("../../../packages/shared/line-status.js");
const { projectReadCancelled } = require("../../projects/store.js");
const { LIST_FRESH_MS, singleFlight } = require("./state-inputs.js");
const { shortParent } = require("./names.js");

function validSummary(value) {
  return ["lines", "backlog", "landed"].every(key => Array.isArray(value?.[key])
    && value[key].every(row => typeof row?.id === "string" && Array.isArray(row.stations)));
}

module.exports = class Sidebar {
  constructor(source) {
    this.source = source;
    this.rows = new WeakMap();
    this.writing = new Map();
  }

  // Sidebar files are disposable. Serialize overlapping writes per project,
  // keeping just the newest pending revision. Readers see a complete file.
  async persist(file, data) {
    const current = this.writing.get(file);
    if (current) {
      current.next = data;
      return current.done;
    }
    const job = { next:data };
    this.writing.set(file, job);
    job.done = (async () => {
      try {
        while (job.next && !this.source.closing()) {
          const snapshot = job.next;
          job.next = null;
          try {
            await replaceCache(file, sidebarChunks(snapshot), () => !job.next);
          } catch (error) {
            if (!job.next) throw error;
          }
        }
      } finally { this.writing.delete(file); }
    })();
    return job.done;
  }

  // A project in the list: kept with its state, and made again only when that is. The state of a project nobody opened in the last
  // two minutes is let go once its summary is made, so the list of projects never holds every project's whole state.
  async summaryOfAsync(project) {
    const propagateCancellation = error => {
      if (this.source.closing() || projectReadCancelled(error)) throw error;
    };
    if (this.source.held()) return { ...this.summaryFrom(project, null), missing:false };
    try {
      const folder = await this.source.folder(project, LIST_FRESH_MS);
      const warm = this.source.current(project, folder, "summary");
      if (warm?.summary) return this.summaryOfEntry(project, warm);
      const key = folder.key + "\u0002" + this.source.memory(project);
      return await singleFlight(this.source.inflight, project.id + "\0" + key, async () => {
        // The line index alone does not include every sidebar field. Persist
        // the compact projection, validated by both the folder and index.
        const file = this.source.directory && path.join(this.source.directory, "sidebar-" + F.hashText(project.id) + ".json");
        const rev = file && this.source.revision(project);
        const version = this.source.version(project);
        if (!warm && rev && !this.source.has(project)) {
          try {
            const saved = JSON.parse(await fs.promises.readFile(file, "utf8"));
            if (validSummary(saved.summary) && saved.key === F.hashText(key) && saved.rev === rev && saved.summary?.id === project.id &&
              rev === this.source.revision(project) && version === this.source.version(project) && key === folder.key + "\u0002" + this.source.memory(project)
              && !this.source.has(project) && !this.source.closing()) {
              const entry = { key, summary:saved.summary, filesSig:saved.filesSig, facets:saved.facets, views:new Map(), wantedAt:0 };
              this.source.install(project, entry);
              return this.summaryOfEntry(project, entry);
            }
          } catch (error) { propagateCancellation(error); /* Rebuild missing or incomplete caches below. */ }
        }
        const view = !warm && await this.source.preview(project);
        if (view) return { ...view.summary, ...this.summaryFacts(project) };
        const entry = warm || await this.source.load(project, { fresh:LIST_FRESH_MS, want:"summary" });
        const stateRev = entry.state?.rev, summary = this.summaryOfEntry(project, entry);
        if (file && stateRev && !this.source.closing() && !entry.resumeChecks?.length && !Number.isFinite(entry.nextReviewDeadline)
          && ![...summary.lines, ...summary.backlog].some(l => l.running || l.asking)) {
          const data = { key:F.hashText(entry.key), rev:stateRev, filesSig:entry.filesSig, facets:entry.facets, summary };
          await this.persist(file, data).catch(propagateCancellation);
        }
        return summary;
      });
    } catch (error) {
      // A single unreadable project must not take down the entire sidebar.
      propagateCancellation(error);
      return this.summaryFrom(project, null);
    }
  }
  summaryOf(project) {
    let entry = null;
    try { entry = this.source.loadSync(project, { fresh:LIST_FRESH_MS, want:"summary" }); } catch { /* A missing folder still lists, so it can be fixed or removed. */ }
    return this.summaryOfEntry(project, entry);
  }
  summaryOfEntry(project, entry) {
    if (!entry) return this.summaryFrom(project, null);
    if (!entry.summary) entry.summary = this.summaryFrom(project, entry.state);
    this.source.releaseIfIdle(project, entry);
    // Its own record can change (a rename, a pin) without the state being made again: those come from the project as it is.
    return { ...entry.summary, ...this.summaryFacts(project) };
  }
  summaryFacts(project) {
    const codePaths = (project.codePaths || []).filter(Boolean);
    return { id:project.id, name:project.name, color:project.color, pinned:project.pinned, archived:Boolean(project.archived), archivedAt:project.archivedAt || 0, docsPath:project.docsPath, docsParent:shortParent(project.docsPath), code:codePaths[0] || "", codePaths, lastOpenedAt:project.lastOpenedAt, example:project.example || "", myCanvases:Boolean(project.myCanvases), quickLines:Boolean(project.quickLines) };
  }
  summaryFrom(project, state) {
    // What the sidebar lists under a project that is not on screen: when a line was created and last busy, where it stands, whether it is pinned, and what the browser needs to tell if it is new.
    const compact = l => {
      const cached = this.rows.get(l);
      if (cached) return cached;
      const row = { id:l.id, code:l.code, ...(l.codeFolder ? { codeFolder:l.codeFolder } : {}), title:l.title, landed:l.landed, status:l.status, stations:l.stations.map(s => ({ kind:s.kind, state:s.state, ...(s.off ? { off:s.off } : {}), ...(s.reviewing ? { reviewing:true } : {}) })), questions:l.questions.length,
      createdAt:l.createdAt, at:l.lastActivityAt || l.statusAt || 0, shown:LINE_STATUS.shownState(l), canReviewLine:LINE_STATUS.canMarkReviewed(l), canUnreviewLine:LINE_STATUS.canUnreviewLine(l), asking:Boolean(l.asking), unsent:l.stations.some(s => s.unsent), running:Boolean(l.running), pinned:Boolean(l.pinned), readRevision:l.readRevision || "", ...(l.readAlso ? { readAlso:l.readAlso } : {}), ...(l.size ? { size:l.size } : {}), ...(l.cost ? { cost:l.cost } : {}),
      ...(l.orchestratorRef ? { orchestratorRef:l.orchestratorRef } : {}), ...(l.orchWorks ? { orchWorks:true } : {}), ...(l.orchestratedBy ? { orchestratedBy:l.orchestratedBy } : {}), ...(l.orchOwned ? { orchOwned:true } : {}),
      ...(l.schedule ? { schedule:{ id:l.schedule.id, name:l.schedule.name, run:l.schedule.run, trigger:l.schedule.trigger, label:l.schedule.label, paused:l.schedule.paused, off:l.schedule.off } } : {}) };
      this.rows.set(l, row);
      return row;
    };
    // Detect duplicate orchestratorRef across ALL lines (including landed beyond the 6-item cap) so background sidebars match full-project ambiguity.
    let ambiguousOrchestratorRefs = null;
    if (state) {
      const seenRefs = new Map(), dupRefs = new Set();
      for (const l of [...state.lines, ...state.backlog, ...state.landed]) {
        if (!l?.orchestratorRef) continue;
        const prior = seenRefs.get(l.orchestratorRef);
        if (prior === undefined) seenRefs.set(l.orchestratorRef, l.id);
        else if (prior !== l.id) dupRefs.add(l.orchestratorRef);
      }
      if (dupRefs.size) ambiguousOrchestratorRefs = [...dupRefs];
    }
    return {
      ...this.summaryFacts(project), missing:!state,
      lines:state ? state.lines.map(compact) : [], landed:state ? state.landed.slice(-6).map(compact) : [], backlog:state ? state.backlog.map(compact) : [], pictures:state ? state.pictures.length : 0, notes:state ? state.notes.length : 0, thumb:state?.pictures.find(p => p.hasPicture)?.path || state?.files.find(f => /^files\/(?!_incoming\/).+\.(png|jpe?g|gif|webp|svg)$/i.test(f.path) && !/merge-arrow\.svg$|my-marks/.test(f.path))?.path || "",
      ...(ambiguousOrchestratorRefs ? { ambiguousOrchestratorRefs } : {}),
    };
  }
};
