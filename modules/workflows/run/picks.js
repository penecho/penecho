"use strict";
// What the person chose by hand for a workflow or its first step.
const F = require("../../projects/format.js");
const { capGrillPreset } = require("./words.js");
const { allStatesOf, stateOf } = require("./state.js");
const { step1Preset } = require("./agents.js");

// A Work about to start whose Ask names a workflow picked by hand: the same Work, on the model set for that workflow's Step 1.
// Only its first start: one run again later keeps the agent it has, or was given.
const isCanvasStep = (service, doc, step) => Boolean(step && typeof service?.stepCanvas === "function" && service.stepCanvas(doc, step));
function manualWorkflowPick(doc, step) {
  if (!doc || !step || !F.AGENT_LIKE(step)) return "";
  const id = String(F.asksFor(doc.steps, step).findLast(a => a.workflowPick)?.workflowPick || "").trim().toLowerCase();
  return id && id !== "none" ? id : "";
}
function isManualWorkflowAllowed(service, project, slug, doc, step, wfRec) {
  if (!wfRec?.workflow || wfRec.workflow.auto !== false) return true;
  if (manualWorkflowPick(doc, step) === wfRec.id) return true;
  const detRel = service?.stepDetail?.(project, slug, step) || "";
  const detFront = detRel && service?.store?.exists?.(project, detRel)
    ? F.splitFront(service.store.readText(project, detRel).text).front
    : null;
  if (detFront?.["workflow manual"] === "yes") {
    const pick = String(detFront["workflow pick"] || detFront["workflow id"] || "").trim().toLowerCase();
    return !pick || pick === wfRec.id;
  }
  return false;
}
function isManualCanvasWorkflowRun(service, project, slug, doc, runOrState) {
  if (!doc) return false;
  const runNum = typeof runOrState === "number" ? runOrState : Number(runOrState?.run) || 0;
  const state = typeof runOrState === "object" && runOrState
    ? runOrState
    : (runNum && service && project && slug ? allStatesOf(doc, { service, project, slug }).find(r => r.run === runNum) : null);
  const first = (state?.step1WorkId && doc.steps.find(s => s.id === state.step1WorkId))
    || (state?.worksByStep ? [...state.worksByStep.values()][0] : null)
    || null;
  if (!first) return false;
  if (manualWorkflowPick(doc, first)) return true;
  const detRel = service && project && slug ? service.stepDetail?.(project, slug, first) : "";
  const detFront = detRel && service.store?.exists?.(project, detRel)
    ? F.splitFront(service.store.readText(project, detRel).text).front
    : null;
  return detFront?.["workflow manual"] === "yes";
}
function hasManualCanvasWorkflow(service, project, slug, doc, step) {
  if (!doc || !step) return false;
  if (manualWorkflowPick(doc, step)) return true;
  const detRel = service && project && slug ? service.stepDetail?.(project, slug, step) : "";
  const detFront = detRel && service.store?.exists?.(project, detRel)
    ? F.splitFront(service.store.readText(project, detRel).text).front
    : null;
  if (detFront?.["workflow manual"] === "yes") return true;
  const wfAsk = F.workflowOf(doc.steps, step);
  const runNum = wfAsk?.run || Number(detFront?.["workflow run"]) || 0;
  return runNum ? isManualCanvasWorkflowRun(service, project, slug, doc, runNum) : false;
}
function isCanvasWorkflowRun(service, doc, runState) {
  if (!runState || !doc) return false;
  const first = (runState.step1WorkId && doc.steps.find(s => s.id === runState.step1WorkId))
    || [...(runState.worksByStep?.values() || [])][0]
    || null;
  return Boolean(first && isCanvasStep(service, doc, first));
}
const isBlockedCanvasStep = (service, project, slug, doc, step) => isCanvasStep(service, doc, step) && !hasManualCanvasWorkflow(service, project, slug, doc, step);
const isBlockedCanvasWorkflowRun = (service, project, slug, doc, runState) => isCanvasWorkflowRun(service, doc, runState) && !isManualCanvasWorkflowRun(service, project, slug, doc, runState);
function manualStep1(doc, step, front = null) {
  if (!step || !F.asksFor(doc.steps, step).some(a => a.manualStep1)) return false;
  if (front?.autopilot) return false;
  if (front?.["agent selection"] && front["agent selection"] !== "manual") return false;
  return true;
}
function pickedStep1(service, project, slug, doc, step) {
  if (!service.workflows || !isEnabledForLine(service, doc) || step.kind !== "work" || isBlockedCanvasStep(service, project, slug, doc, step)) return step;
  const asks = F.asksFor(doc.steps, step);
  const id = String(asks.findLast(a => a.workflowPick)?.workflowPick || "").trim().toLowerCase();
  if (!id || id === "none" || asks.some(a => a.challenge)) return step;
  if (F.workflowOf(doc.steps, step) || doc.front["orchestrated by"] || doc.front["orchestrated by slug"]) return step;
  const rel = F.detailPath(slug, step.id);
  const front = service.store.exists(project, rel) ? F.splitFront(service.store.readText(project, rel).text).front : {};
  if (manualStep1(doc, step, front)) return step;
  if (front["launch id"] || front["workflow pick"]) return step;
  const rec = service.workflows.get(id);
  if (!rec?.valid) return step;
  const runningPreset = service.presetFor(project, slug, step.who, step.id);
  let preset = step1Preset(service, rec, { agent:step.who, preset:runningPreset }, { project, excludeKey:service.key(project, slug), excludeStepId:step.id });
  if (!preset && rec.workflow?.steps?.[0]?.type === "grill" && runningPreset) {
    const capped = capGrillPreset(service, rec, rec.workflow.steps[0], runningPreset);
    if (capped && capped !== runningPreset) preset = capped;
  }
  if (!preset) return step;
  const moved = { ...step, who:preset.agent };
  service.stepPresets.set(`${service.key(project, slug)}:${step.id}`, preset.id);
  service.pinSettings(project, slug, moved, null, preset);
  return moved;
}
function isWorkflowV2Step(service, project, slug, doc, step) {
  if (!service?.workflows || !doc || !step) return false;
  const wfAsk = F.workflowOf(doc.steps, step);
  if (!wfAsk) return false;
  const runState = stateOf(doc, { service, project, slug });
  return Boolean(runState && runState.workflow && runState.workflow.format >= 2 && runState.run === wfAsk.run);
}
// Helper: is Workflows enabled for this Line?
function isEnabledForLine(service, doc) {
  if (!service.workflows) return false;
  if (service.workflows.getRules().enabled === false) return false;
  const lineVal = String(doc?.front?.workflows || "").trim().toLowerCase();
  if (lineVal === "off" || lineVal === "no" || lineVal === "false") return false;
  return true;
}

module.exports = { isCanvasStep, manualWorkflowPick, isManualWorkflowAllowed, isManualCanvasWorkflowRun, hasManualCanvasWorkflow, isBlockedCanvasStep, isBlockedCanvasWorkflowRun, manualStep1, pickedStep1, isWorkflowV2Step, isEnabledForLine };
