"use strict";
// What the Cloud view draws as a project's home, uploaded with each sync: only eligible Tasks (active-tasks-v1),
// where each stands, and its steps. Never includes archived, finished, or deleted Tasks, notes/Docs, or unkept files.
// Cloud keeps these fields as they are (penecho_cloud src/services/line-projects.mjs cleanSummary); keep the two in step.
const F = require("../projects/format.js");
const L = require("../projects/layout.js");
const { heldOfLine } = require("../projects/computer-asks.js");
const STATUS = require("../../packages/shared/line-status.js");
const {
  EMPTY_TASK_LINKS,
  cachedEntryParse,
  taskForSync,
  deletedIdsOf,
  isSafeRel,
  isAllowedAssetPath,
  taskAssetLinksOf,
  workResultLinksFromText,
  workResultAssetLinksOf,
  lineAssetGuardOf,
  mergeWorkLinksIntoGuard,
  isLineAssetAllowed,
  getScopeGuards,
  localRootsOf,
  scrubPaths,
} = require("../projects/task-sync-projection.js");

const isWork = s => F.AGENT_LIKE({ kind:s.kind });
const CANVAS = /\.penecho\.json$/i;
const WORK_MD = /^works\/.+\.md$/i;
const hasAssetOf = keep => {
  const allowed = keep instanceof Set ? keep : (keep ? new Set(keep) : null);
  return rel => typeof rel === "string" && isAllowedAssetPath(rel) && (!allowed || allowed.has(rel));
};

// The last Work that finished on the line, and what allowed, non-stripped files it made.
function lastWorkOf(line, keep = null, roots = [], guard = null) {
  const s = [...(line?.stations || [])].reverse().find(x => x && isWork(x) && x.state === "done" && !x.off);
  if (!s) return null;
  const g = guard || (line?.slug && getScopeGuards(keep)?.get(line.slug)) || lineAssetGuardOf(line);
  const baseHasAsset = hasAssetOf(keep);
  const hasAsset = rel => baseHasAsset(rel) && isLineAssetAllowed(rel, g);
  const files = (s.files || []).filter(f => f && !f.image && hasAsset(f.path));
  const canvases = new Set(files.filter(f => CANVAS.test(f.path)).map(f => f.path));
  const picture = (s.pictures || []).find(p => p && hasAsset(p.path))?.path
    || (s.files || []).find(f => f && f.image && hasAsset(f.path))?.path
    || null;
  return {
    agent:scrubPaths(s.agent || "", roots),
    startedAt:s.startedAt || null,
    endedAt:s.endedAt || null,
    canvases:canvases.size,
    files:files.filter(f => !CANVAS.test(f.path)).length,
    picture,
  };
}

// The page's To review (packages/shared/line-status.js toReview): how many finished Works wait to be marked Reviewed.
const toReviewCount = l => STATUS.toReview(l) ? (l.stations || []).filter(STATUS.needsReview).length : 0;

function lineSummary(l, keep = null, roots = [], guard = null) {
  const held = heldOfLine(l);
  const last = lastWorkOf(l, keep, roots, guard);
  const updatedAt = Math.round(Number(l.updatedAt) || Number(l.statusAt) || 0);
  const agent = scrubPaths((l.running && l.runAgent) || l.agent || "", roots);
  const path = L.isLinePath(l.topicPath) ? l.topicPath : (l.slug ? L.linePath(l.slug) : "");
  const stations = (l.stations || []).filter(s => s && s.kind !== "orch-review");
  return {
    title:scrubPaths(l.title || "", roots),
    code:scrubPaths(l.code || "", roots),
    status:l.status,
    landed:Boolean(l.landed),
    path,
    questions:l.questions?.length || 0,
    ...(updatedAt ? { updatedAt } : {}),
    ...(Number(l.createdAt) > 0 ? { createdAt:Math.round(Number(l.createdAt)) } : {}),
    ...(agent ? { agent } : {}),
    ...(l.running && l.runStarted ? { runStarted:l.runStarted } : {}),
    ...(last ? { lastWork:last } : {}),
    ...(held ? { held } : {}),
    review:toReviewCount(l),
    unsent:stations.filter(s => s.unsent).length,
    steps:stations.map(s => ({ kind:s.kind, state:s.state, label:scrubPaths(s.label || "", roots) })),
  };
}

function summaryOf(service, project, { state = null, files = null, keep = null } = {}) {
  const current = state || (files && typeof service.makeState === "function" ? service.makeState(project, files).state : service.stateOf(project));
  const deletedIds = deletedIdsOf(current);
  const allowed = keep instanceof Set ? keep : (keep ? new Set(keep) : null);
  const guards = getScopeGuards(keep);
  const canRead = Boolean(project && typeof service?.store?.readText === "function");
  const roots = localRootsOf(project, current);
  const lines = [...(current?.lines || []), ...(current?.backlog || [])]
    .filter(l => taskForSync(l, deletedIds) && (!allowed || (L.isLinePath(l?.topicPath) && allowed.has(l.topicPath))));
  const guardFor = l => {
    if (l?.slug && guards?.has(l.slug)) return guards.get(l.slug);
    if (!canRead || !L.isLinePath(l?.topicPath)) return null;
    const last = [...(l.stations || [])].reverse().find(x => x && isWork(x) && x.state === "done" && !x.off);
    if (!last || (!last.files?.length && !last.pictures?.length)) return null;
    const candidates = [...(last.files || []), ...(last.pictures || [])]
      .map(x => x?.path)
      .filter(p => p && isAllowedAssetPath(p) && (!allowed || allowed.has(p)));
    if (!candidates.length) return null;
    try {
      const entry = service.store.readText(project, l.topicPath, { trust:true });
      const taskInfo = cachedEntryParse(entry, `task-md\0${l.topicPath}\0`, text => taskAssetLinksOf(l.topicPath, text));
      let guard = lineAssetGuardOf(l, taskInfo);
      if (last.detail && isSafeRel(last.detail) && WORK_MD.test(last.detail) && candidates.some(p => !isLineAssetAllowed(p, guard))) {
        try {
          const dEntry = service.store.readText(project, last.detail, { trust:true });
          const workInfo = cachedEntryParse(dEntry, `work-res\0${last.detail}\0${l.topicPath}`, (text, ent) => {
            const cachedResult = ent?.detail?.result?.text;
            return typeof cachedResult === "string"
              ? workResultLinksFromText(last.detail, cachedResult, l.topicPath)
              : workResultAssetLinksOf(last.detail, text, l.topicPath);
          });
          guard = mergeWorkLinksIntoGuard(guard, workInfo);
        } catch { /* Fail closed on unreadable Work detail under strict guard. */ }
      }
      return guard;
    } catch {
      return { ...lineAssetGuardOf(l, EMPTY_TASK_LINKS), strict:true, unreadable:true, companions:null };
    }
  };
  return { lines:lines.map(l => lineSummary(l, allowed, roots, guardFor(l))), notes:0 };
}

module.exports = { summaryOf, lineSummary, lastWorkOf };
