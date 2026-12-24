"use strict";
// A run taken along to another Work, or kept while the Work it belongs to is deleted, so it can come back.
const F = require("../../projects/format.js");
const { WORKFLOW_RUN_FRONT_KEYS, defaultDetailReader, parseWorkflowFront } = require("./front.js");
const { frozenDefPath, removeFrozenWorkflowDefinition } = require("./frozen.js");
const { maxWorkflowRun, workRunStep } = require("./rounds.js");
const { clearRetryTimer } = require("./timer.js");

// Centralized workflow execution inheritance across Grill answer (carryOn), manual carryOnWith, and auto-failover retries.
function inheritWorkflowExecution(sourceFront, { reason = "answer" } = {}) {
  if (!sourceFront || !sourceFront["workflow step"]) return null;
  if (String(sourceFront["workflow pick"] || "").trim().toLowerCase() === "none") return null;
  const patch = {};
  const copyKeys = [
    "workflow id",
    "workflow step",
    "workflow run",
    "workflow loop",
    "workflow round",
    "workflow gen",
    "workflow step checking",
    "workflow step started at",
    "workflow manual",
    "workflow pick",
    "workflow checked work",
  ];
  for (const k of copyKeys) {
    if (sourceFront[k] !== undefined && sourceFront[k] !== null && String(sourceFront[k]).trim() !== "") {
      patch[k] = String(sourceFront[k]);
    }
  }
  if (reason === "answer") {
    patch["workflow continuation"] = String((Number(sourceFront["workflow continuation"]) || 0) + 1);
  } else {
    patch["workflow attempt"] = String((Number(sourceFront["workflow attempt"]) || 0) + 1);
  }
  // Explicitly clear terminal/verdict fields so replacement/continuation Runs start clean.
  patch.review = null;
  patch["workflow checks"] = null;
  patch["workflow blocked"] = null;
  patch["workflow step ended at"] = null;
  patch["launch id"] = null;
  patch["stop why"] = null;
  patch["resets at"] = null;
  patch["workflow final"] = null;
  return patch;
}
// When deleting a Work leaves the current Line-header workflow run with zero remaining Works,
// snapshot its frontmatter and frozen definition for Undo, clear them so no orphaned card remains, and remember the run number.
function captureOrphanedWorkflow(service, project, slug, doc, removedWork) {
  const header = parseWorkflowFront(doc?.front);
  if (!header || !removedWork || !F.AGENT_LIKE(removedWork)) return null;
  const detailOfWork = service && project && slug ? defaultDetailReader(service, project, slug) : () => null;
  const detailCache = new Map();
  const getDetail = w => {
    if (!detailCache.has(w.id)) detailCache.set(w.id, detailOfWork(w));
    return detailCache.get(w.id);
  };
  const headerGen = header.gen || 1;
  const mineInfo = workRunStep(doc, removedWork, getDetail(removedWork), getDetail);
  if (!mineInfo.stepId || mineInfo.runNum !== header.run) return null;
  if (headerGen > 1 && mineInfo.gen !== headerGen) return null;
  for (const w of doc.steps || []) {
    if (!F.AGENT_LIKE(w) || w.id === removedWork.id || w.off === "discarded") continue;
    const info = workRunStep(doc, w, getDetail(w), getDetail);
    if (!info.stepId || info.runNum !== header.run) continue;
    if (headerGen > 1 && info.gen !== headerGen) continue;
    return null;
  }
  const front = {};
  for (const k of WORKFLOW_RUN_FRONT_KEYS) {
    if (doc.front[k] !== undefined && doc.front[k] !== null && String(doc.front[k]) !== "") {
      front[k] = String(doc.front[k]);
    }
  }
  const frozenRel = frozenDefPath(slug, header.run);
  const frozen = service?.store?.exists(project, frozenRel) ? service.store.readText(project, frozenRel).text : null;
  return { run:header.run, front, ...(frozen === null ? {} : { frozen }) };
}
function clearOrphanedWorkflow(service, project, slug, snapshot) {
  if (!snapshot || !service || !project || !slug) return;
  clearRetryTimer(service, project, slug);
  const md = service.readDoc(project, slug);
  const doc = F.parseLine(md);
  const patch = Object.fromEntries(WORKFLOW_RUN_FRONT_KEYS.map(k => [k, null]));
  patch["last workflow run"] = String(Math.max(Number(snapshot.run) || 0, Number(doc.front["last workflow run"]) || 0));
  service.writeDoc(project, slug, F.setFront(md, patch));
  removeFrozenWorkflowDefinition(service, project, slug, snapshot.run);
}
function restoreOrphanedWorkflow(service, project, slug, snapshot) {
  if (!snapshot || !(Number(snapshot.run) > 0) || !service || !project || !slug) return;
  const frozenRel = frozenDefPath(slug, snapshot.run);
  if (typeof snapshot.frozen === "string" && !service.store.exists(project, frozenRel)) {
    service.store.writeText(project, frozenRel, snapshot.frozen);
  }
  if (!snapshot.front || !Object.keys(snapshot.front).length) return;
  const md = service.readDoc(project, slug);
  const curDoc = F.parseLine(md);
  const maxRun = maxWorkflowRun(curDoc, defaultDetailReader(service, project, slug));
  if (!curDoc.front.workflow && !curDoc.front["workflow cleared"] && maxRun <= Number(snapshot.run)) {
    service.writeDoc(project, slug, F.setFront(md, snapshot.front));
  }
}

module.exports = { inheritWorkflowExecution, captureOrphanedWorkflow, clearOrphanedWorkflow, restoreOrphanedWorkflow };
