"use strict";
// The compatibility surface lives on Service. Only this composition code
// knows the owner. Each reader receives just the operations it uses.
const L = require("../../projects/layout.js");
const { failure } = require("../../projects/store.js");
const { KEEP_STATE_MS, WARM_STATE_LRU } = require("./state-inputs.js");
const RunUpdates = require("./run-updates.js");
const TaskDetails = require("./task-details.js");
const Sidebar = require("./sidebar.js");
const FileSources = require("./summaries.js");
const Shelf = require("./shelf.js");
const LineView = require("./line-view.js");

function connectReaders(owner) {
  const current = p => owner.states.get(p.id);
  const load = (...args) => owner.cachedStateAsync(...args);
  const loadSync = (...args) => owner.cachedState(...args);
  const folder = (...args) => owner.folderKeyAsync(...args);
  const closing = () => owner.closing;
  const version = p => owner.folderWatch.version(p.docsPath);
  const memory = p => owner.memoryKey(p);
  const pages = new LineView({
    current, load, loadSync, folder, version, memory, closing,
    directory:owner.directory, inflight:owner.inflightStartup, previews:owner.startupViews,
    canPreview:() => owner.releaseRuntime && !owner.cloudOnly && !owner.foldersHeld,
    hydrating:p => owner.inflightState.has(p.id),
    changed:p => owner.eventBus?.emitProjectChange?.(p.id, { rev:owner.stateVersion }),
    maxEntries:() => owner.store.maxEntries, writes:() => owner.lineWriteVersion,
    branch:p => owner.watchTrunk(p),
    build:(...args) => owner.makeStateAsync(...args),
    refresh:p => owner.summaryOfAsync(p),
    summary:(...args) => owner.summaryFrom(...args),
    whole:(p, entry, fresh) => owner.wholeOf(p, entry, owner.wholeList(p, fresh)),
    wholeAsync:async (p, entry, fresh) => owner.wholeOfAsync(p, entry, await owner.wholeListAsync(p, fresh)),
    shape:(...args) => owner.shapeStateFor(...args),
    shelfRevision:p => owner.shelfRevOf(p),
  });
  const sidebar = new Sidebar({
    closing, folder, version, memory, load, loadSync,
    directory:!owner.cloudOnly && owner.directory, inflight:owner.inflightSummaries,
    held:() => owner.foldersHeld,
    current:(...args) => owner.currentState(...args),
    revision:p => owner.projectIndex?.getProjectMeta(p.id)?.rev,
    has:p => owner.states.has(p.id),
    install:(p, entry) => owner.states.set(p.id, entry),
    preview:p => owner.startupView(p, { summaryOnly:true }),
    releaseIfIdle:(project, entry) => {
      if (!entry.state || current(project) !== entry || owner.inflightState.has(project.id)
        || Date.now() - entry.wantedAt <= KEEP_STATE_MS) return;
      const warm = [...owner.states.entries()]
        .filter(([, e]) => e?.state && (e.wantedAt || 0) > 0)
        .sort((a, b) => (b[1].wantedAt - a[1].wantedAt) || ((b[1].wantedOrder || 0) - (a[1].wantedOrder || 0)))
        .slice(0, WARM_STATE_LRU);
      if (warm.some(([id]) => id === project.id)) return;
      owner.states.set(project.id, { ...entry, state:null, topics:null, whole:null, views:new Map() });
      pages.forget(project.id);
    },
  });
  const files = new FileSources({
    memo:new Map(),
    read:(...args) => owner.store.readText(...args),
    stationResult:(...args) => owner.stationResult(...args),
  });
  const shelf = new Shelf({
    current, load, closing, held:() => owner.foldersHeld,
    index:owner.shelfIndex, timers:owner.shelfTimers,
    refreshes:owner.inflightShelfRefresh, pages:owner.inflightShelfPage,
    references:files.referenceMemo, stationResult:files.stationResult,
    canvasMetas:owner.canvasMetas, canvasKey:(...args) => owner.canvasKey(...args),
    generation:p => owner.store.besideFilesGeneration(p), walks:p => owner.store.besideWalks(p),
    resolve:(...args) => owner.store.resolve(...args),
    listed:(...args) => owner.folderWatch.currentList(...args),
    list:(...args) => owner.store.walkShelfFilesAsync(...args),
    build:(...args) => owner.makeStateAsync(...args),
    whole:async (p, entry, fresh) => owner.wholeOfAsync(p, entry, entry.everyday ? await owner.wholeListAsync(p, fresh) : entry.files),
  });
  const details = new TaskDetails({
    check:p => {
      if (owner.foldersHeld && !p.example) throw failure("FOLDERS_HELD", "Project folders are held.", 423);
      if (owner.closing) throw failure("CLOSING", "PenEcho is shutting down.", 503);
    },
    deleted:(p, slug) => owner.store.isDeleted(p, slug),
    read:(p, rel) => owner.store.readIfThere(p, rel),
    stat:(p, rel) => owner.store.statIfThere(p, rel)?.stat,
    cached:p => owner.states.get(p.id),
    clean:(p, entry) => owner.folderWatch.cleanStamp(p.docsPath, entry.files) != null,
    current:p => owner.cachedStateAsync(p),
    row:(state, slug) => owner.cachedStateLine(state, slug),
    pictures:state => owner.cachedStatePictures(state),
    build:(p, topic, cached) => {
      const fileMap = cached?.files && owner.folderWatch.cleanStamp(p.docsPath, cached.files) != null
        ? owner.scanIndexMemo?.get(cached.files)?.fileMap : null;
      const scores = owner.orchestrator?.scoresForLine?.(p, topic.slug) || [];
      const assigned = owner.orchestrator?.assignedByLine?.(p)?.get(topic.slug) || null;
      return owner.lineFrom(p, topic, scores, { fileMap, assigned });
    },
    result:(p, station) => owner.openedResult(p, station),
    folderVersion:(p, slug) => owner.folderWatch.cleanStamp(p.docsPath) == null ? null
      : `${owner.store.besideWalks(p)}:${owner.store.besideCount(p, slug)}`,
    nested:(p, slug) => owner.store.besideFilesOf(p, slug),
    owned:(p, slug) => owner.store.besideFilesOf(p, slug, undefined, { includeDirect:true }),
    lifecycle:(p, line) => owner.lineGrouping?.projectLineLifecycle({ ...line, projectId:p.id },
      { challengers:owner.challengers?.views() || [], skills:owner.skills?.views() || [] }) || null,
  });
  const updates = new RunUpdates({
    notify:(id, event) => owner.eventBus?.emitActivity?.(id, event),
    localEntries:() => owner.localRunEntries(), remoteEntries:() => owner.live.entries(),
    primary:key => owner.runs.get(key), remote:key => owner.live.get(key)?.values(),
    held:(p, slug) => owner.heldWorks(p, slug), orphans:(p, slug) => owner.orphansOf(p, slug),
    interrupted:() => owner.leftRunning, orphanPids:entry => owner.orphanPidsOf(entry),
    tokens:evidence => owner.tokenSummary({ evidence }, false),
    activitySeq:key => owner.activity.logs.get(key)?.seq ?? owner.activity.seqs.get(key),
    tailSeq:(p, slug) => owner.activity.tailMeta(p, slug).seq,
    since:(...args) => owner.activity.since(...args),
    reviewing:p => owner.orchestrator?.reviews?.reviewingIn?.(p),
    reviewNows:(p, slug) => owner.orchestrator?.reviews?.reviewNows?.(p, slug),
    revisions:p => ({ rev:owner.states.get(p.id)?.state?.rev || "", shelfRev:owner.shelfRevOf(p) }),
    known:(p, slug) => owner.cachedStateLine(owner.states.get(p.id)?.state, slug) || owner.store.exists(p, L.linePath(slug), { trust:true }),
  });
  return { pages, sidebar, files, shelf, details, updates };
}

module.exports = { connectReaders };
