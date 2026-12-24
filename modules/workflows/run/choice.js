"use strict";
// The workflow a first step chose, heard while it writes.
const F = require("../../projects/format.js");
const Workflows = require("../workflows.js");
const WorkflowContract = require("../workflow-contract.js");
const { hasDirectCanvasAsk } = require("./words.js");
const { STREAM_MARKER_MAX } = require("./limits.js");
const { defaultDetailReader, handedOver, parseWorkflowFront } = require("./front.js");
const { NAME_CALLS } = require("./helpers-used.js");
const { freezeWorkflowDefinition, readFrozenWorkflow, removeFrozenWorkflowDefinition } = require("./frozen.js");
const { maxWorkflowRun } = require("./rounds.js");
const { isBlockedCanvasStep, isCanvasStep, isEnabledForLine, isManualWorkflowAllowed, manualStep1, manualWorkflowPick } = require("./picks.js");
const { stateOf } = require("./state.js");
const { choiceOf, startHandover } = require("./change.js");

// Stream-parse assistant text chunks so line 1's workflow marker is detected immediately while streaming.
function observeStreamText(service, project, slug, run, chunk, { replace = false } = {}) {
  if (!service.workflows || !run || run.onCanvas || !markerOpen(run) || run.workflowMarkerChecked) return null;
  const text = String(chunk || "");
  if (!text) return null;
  if (replace) {
    run.workflowStreamBuf = text.slice(0, STREAM_MARKER_MAX);
  } else {
    const cur = run.workflowStreamBuf || "";
    if (cur.length >= STREAM_MARKER_MAX) return null;
    run.workflowStreamBuf = (cur + text).slice(0, STREAM_MARKER_MAX);
  }
  if (!run.workflowStreamBuf.includes("penecho:") || !run.workflowStreamBuf.includes("-->")) return null;
  return observeMarker(service, project, slug, run, run.workflowStreamBuf);
}
// A later marker can still change the Line's workflow: none was named yet, or PenEcho picked it (soft).
const markerOpen = run => !run?.workflowMarker || Boolean(run.workflowMarker.soft);
// The agent's tool calls choose nothing. An agent that works on without naming a workflow is no longer shown choosing one.
function observeCall(service, project, slug, run, row) {
  if (!run?.workflowChoosing || run.workflowMarker || row?.kind !== "tool") return false;
  const calls = run.workflowCalls || (run.workflowCalls = new Set());
  calls.add(row.i);
  if (calls.size < NAME_CALLS) return false;
  run.workflowChoosing = false;
  run.workflowUnnamed = true;
  service.emitWorkflowSync?.(project, slug, { stepId:run.stepId || "", workflow:"" });
  return true;
}
// A Work that ended without naming a workflow chose none, as if it had said so. A stopped one chose nothing.
function endUnnamed(service, project, slug, run) {
  if (!run || run.stopping || run.workflowMarker || !(run.workflowChoosing || run.workflowUnnamed)) return null;
  return takeChoice(service, project, slug, run, choiceOf("none"));
}
// A workflow the person picked is known before its agent does anything.
function pickedChoice(service, project, slug, run, id) {
  return takeChoice(service, project, slug, run, choiceOf(id, { locked:true }));
}
// Spec 3.2: capture marker as text streams (or on Work end) so step tracker shows immediately during Step 1.
function observeMarker(service, project, slug, run, text) {
  if (!service.workflows || !run || run.onCanvas || !markerOpen(run) || run.workflowMarkerChecked) return null;
  return takeChoice(service, project, slug, run, Workflows.markerOf(text));
}
// The choice goes on the Line. PenEcho's own pick (soft) gives way only to none, or to its own id (with skip=).
function takeChoice(service, project, slug, run, marker) {
  if (!service.workflows || !run || run.onCanvas || !marker || run.workflowMarkerChecked) return null;
  const was = run.workflowMarker;
  if (was && !(was.soft && (marker.id === "none" || marker.id === was.id))) return null;
  if (marker.id !== "none") {
    const candidate = service.workflows.get(marker.id);
    if (candidate?.workflow?.auto === false) {
      try {
        const doc = F.parseLine(service.readDoc(project, slug));
        const step = doc.steps.find(s => s.id === run.stepId);
        if (!isManualWorkflowAllowed(service, project, slug, doc, step, candidate)) return null;
      } catch {
        return null;
      }
    }
  }
  const keepSoft = marker.id !== "none" && !marker.locked && Boolean(was?.soft || (!was && (run.workflowChoosing || run.workflowUnnamed)));
  run.workflowMarker = keepSoft ? { ...marker, soft:true } : marker;
  run.workflowChoosing = false;
  if (was?.id === marker.id && !marker.skip.length) return marker;

  try {
    const md = service.readDoc(project, slug);
    const doc = F.parseLine(md);
    if (!isEnabledForLine(service, doc)) return marker;
    // Do not start a run on a sub-Line owned by an orchestrator, or if a run is already active.
    if (doc.front["orchestrated by"] || doc.front["orchestrated by slug"]) return marker;
    const existing = stateOf(doc, { service, project, slug }) || parseWorkflowFront(doc.front);
    // The run this Work's own earlier choice started, changed here while it is still this Work's Step 1.
    const own = run.workflowRun && existing?.state === "running" && existing.run === run.workflowRun;
    if (run.workflowRun ? !own : existing && (existing.state === "running" || existing.state === "waiting")) return marker;
    const step = doc.steps.find(s => s.id === run.stepId);
    const ownStepWf = step && hasDirectCanvasAsk(doc.steps, step) ? null : F.workflowOf(doc.steps, step);
    if (!step || isBlockedCanvasStep(service, project, slug, doc, step) || (ownStepWf && !own) || F.challengeOf(doc.steps, step)) return marker;
    if (isCanvasStep(service, doc, step)) {
      const picked = manualWorkflowPick(doc, step);
      if (!picked || marker.id !== picked) return marker;
    }
    if (service.scheduledSteps?.has(`${service.key(project, slug)}:${step.id}`)) return marker;

    if (marker.id === "none" || own) {
      const detRel = F.detailPath(slug, step.id);
      if (own && service.store.exists(project, detRel)) {
        service.store.writeText(project, detRel, F.setFront(service.store.readText(project, detRel).text, {
          "workflow id":null, "workflow step":null, "workflow run":null, "workflow step started at":null,
        }));
      }
      if (own && marker.id === "none") {
        removeFrozenWorkflowDefinition(service, project, slug, run.workflowRun);
        service.writeDoc(project, slug, F.setFront(md, {
          workflow:null, "workflow run":run.workflowRun > 1 ? String(run.workflowRun - 1) : null, "workflow state":null, "workflow skip":null,
        }));
        run.workflowRun = 0;
      }
    }
    if (marker.id === "none") {
      const detRel = F.detailPath(slug, step.id);
      if (service.store.exists(project, detRel)) {
        const detText = service.store.readText(project, detRel).text;
        const pick = String(F.splitFront(detText).front["workflow pick"] || "").trim().toLowerCase();
        service.store.writeText(project, detRel, F.setFront(detText, {
          "workflow marker":marker.raw,
          ...(pick && pick !== "none" ? { "workflow pick":"none" } : {}),
        }));
      }
      service.sync(project, { changedLine:slug });
      service.emitWorkflowSync?.(project, slug, { stepId:run.stepId || "", workflow:"none" });
      return marker;
    }
    const wfRec = service.workflows.get(marker.id);
    if (!wfRec || !wfRec.valid || !wfRec.enabled || !wfRec.workflow) return marker;

    const nextRun = own ? run.workflowRun : maxWorkflowRun(doc, defaultDetailReader(service, project, slug)) + 1;
    const nextGen = own ? (Number(doc.front["workflow gen"]) || 1) : 1;
    const existingFrozen = own ? readFrozenWorkflow(service, project, slug, nextRun) : null;
    const sameWorkflow = Boolean(own && existing?.id === wfRec.workflow.id);
    const frozenMatches = Boolean(existingFrozen && existingFrozen.id === wfRec.workflow.id);
    const overwriteFrozen = Boolean(own && (!sameWorkflow || (existingFrozen && !frozenMatches)));
    const wf = (sameWorkflow && frozenMatches) ? existingFrozen : wfRec.workflow;
    run.workflowRun = nextRun;
    freezeWorkflowDefinition(service, project, slug, nextRun, wfRec, { overwrite:overwriteFrozen });
    const validSkips = marker.skip.filter(sid => wf.steps.some(s => s.id === sid && s.optional));
    const updatedMd = F.setFront(md, {
      workflow:`${wf.id}@${wf.version}`,
      "workflow run":String(nextRun),
      "workflow state":"running",
      "workflow skip":validSkips.length ? validSkips.join(", ") : null,
      "workflow retry":null,
      "workflow stop":null,
      "workflow cleared":null,
      "workflow prev":null,
      "workflow loop":null,
      "workflow round":null,
      "workflow panel":null,
      "workflow budget extra":null,
      "workflow note":null,
      "workflow gen":nextGen > 1 ? String(nextGen) : null,
    });
    service.writeDoc(project, slug, updatedMd);
    WorkflowContract.syncContract(service, project, slug, F.parseLine(updatedMd), null, {
      workflowId:wf.id,
      workflowVersion:wf.version,
      run:nextRun,
      gen:nextGen,
      state:"running",
      currentStep:wf.steps?.[0]?.id || "",
      activeWorkId:step.id,
      stopIntent:"",
      stalledReason:"",
    });

    // Tag Step 1's detail file unless Step 1 is `type: auto` and this Work is not the coordinator.
    const step1 = wf.steps[0];
    const isCoord = Boolean(F.isAutopilotLine(doc.front) || F.asksFor(doc.steps, step).some(a => a.orchestrate || a.manualStep1));
    if (step1 && !(step1.type === "auto" && !isCoord)) {
      const detRel = F.detailPath(slug, step.id);
      if (service.store.exists(project, detRel)) {
        const detText = service.store.readText(project, detRel).text;
        const detFront = F.splitFront(detText).front;
        if (!manualStep1(doc, step, detFront) && handedOver(detFront, wf.id)) {
          service.store.writeText(project, detRel, F.setFront(detText, { "workflow marker":marker.raw }));
          service.sync(project);
          service.emitWorkflowSync?.(project, slug, { stepId:run.stepId || "", workflow:wf.id });
          startHandover(service, project, slug, run, wf.id);
          return marker;
        }
        const startedIso = detFront["started at"] || new Date(run.started || Date.now()).toISOString();
        service.store.writeText(project, detRel, F.setFront(detText, {
          "workflow id":wf.id,
          "workflow step":step1.id,
          "workflow run":String(nextRun),
          ...(nextGen > 1 ? { "workflow gen":String(nextGen) } : {}),
          "workflow marker":marker.raw,
          "workflow step started at":startedIso,
        }));
      }
    }
    service.sync(project);
    service.emitWorkflowSync?.(project, slug, { stepId:run.stepId || "", workflow:wf.id });
  } catch { /* Best effort during streaming; due() reconciles on Work end. */ }
  return marker;
}

module.exports = { observeStreamText, markerOpen, observeCall, endUnnamed, pickedChoice, observeMarker, takeChoice };
