"use strict";
// A step that failed, was stopped, or was left behind, and what happens then.
const F = require("../../projects/format.js");
const WorkflowContract = require("../workflow-contract.js");
const { hasDirectCanvasAsk } = require("./words.js");
const { MAX_ERROR_ATTEMPTS, MAX_LIMIT_SWITCHES } = require("./limits.js");
const { formatClock, parseWorkflowFront, presetLabel, roundStepKey } = require("./front.js");
const { inheritWorkflowExecution } = require("./carried.js");
const { workRunStep } = require("./rounds.js");
const { clearRetryTimer, hasRetryTimer } = require("./timer.js");
const { isBlockedCanvasStep, isEnabledForLine } = require("./picks.js");
const { stateOf } = require("./state.js");
const { agentFor } = require("./agents.js");
const { scheduleRetryTimer } = require("./waiting.js");
const { finalizeRun } = require("./finish.js");

// Unified single recovery owner for BOTH regular and Autopilot workflow steps:
// - Up to 3 error attempts (distinct presets, or 1 clean same-preset retry if only 1 preset exists)
// - Up to 10 quota limit switches (or persist workflow state: waiting + retryAt)
// - Preserves partial edits & activity progress via workflow retry from / workflow limit from (PE-1911)
async function onStepFailed(service, project, slug, run, { resetsAt = 0, tried = null, why = "error", max = null, reason = "" } = {}) {
  if (!service.workflows) return null;
  if (why !== "limit" && why !== "error") return null;
  if (run?.lane || run?.stopping || /^PenEcho closed while this was running/.test(reason || "")) return null;
  const rules = service.workflows.getRules();
  if (why === "limit" && rules.switchOnLimit === false) return null;

  const doc = F.parseLine(service.readDoc(project, slug));
  if (!isEnabledForLine(service, doc)) return null;
  const runState = stateOf(doc, { service, project, slug });
  if (!runState || !runState.workflow || runState.state !== "running") return null;

  const step = doc.steps.find(s => s.id === run.stepId);
  if (!step || isBlockedCanvasStep(service, project, slug, doc, step)) return null;
  const detRel = service.stepDetail(project, slug, step);
  const detFront = detRel && service.store.exists(project, detRel) ? F.splitFront(service.store.readText(project, detRel).text).front : {};
  const info = workRunStep(doc, step, { front:detFront });
  const stepId = info.stepId;
  if (!stepId || info.runNum !== runState.run) return null;
  if ((info.gen || 1) !== (runState.gen || 1)) return null;

  const stepDef = runState.workflow.steps.find(s => s.id === stepId);
  if (!stepDef) return null;

  const round = info.round || 1;
  const loopId = info.loop || stepDef.loopId || "";
  const roundAttempts = runState.allWorksByRoundStep.get(roundStepKey(stepId, round)) || [];
  const cap = Number(max) || (why === "limit" ? MAX_LIMIT_SWITCHES : MAX_ERROR_ATTEMPTS);
  if (roundAttempts.length >= cap) return null;

  const key = service.key(project, slug);
  const failedPresetId = service.stepPresets?.get(`${key}:${step.id}`) || detFront["saved agent id"] || `auto:${run.agent}`;
  const prevTried = String(detFront["workflow tried"] || detFront["autopilot tried"] || "")
    .split(",")
    .map(s => s.trim())
    .filter(Boolean);
  const used = [...new Set([...(Array.isArray(tried) ? tried : []), ...prevTried, failedPresetId].filter(Boolean))];
  if (why === "limit" && used.length >= cap) return null;

  let pick = agentFor(service, project, slug, stepDef, runState, {
    doc,
    excludePresets:used,
    round,
  });

  // For errors when only one preset is configured, allow 1 clean same-preset retry (max 2 total attempts on single preset).
  let samePresetFallback = false;
  if (why === "error" && pick.waitFor === "an available agent") {
    if (roundAttempts.length < 2) {
      const samePick = agentFor(service, project, slug, stepDef, runState, { doc, excludePresets:[], round });
      if (samePick?.preset && !samePick.wait) {
        pick = samePick;
        samePresetFallback = true;
      } else {
        return null;
      }
    } else {
      return null;
    }
  }

  // Close the stopped Work on the Line cleanly so the next candidate can run.
  service.writeDoc(project, slug, F.updateSteps(service.readDoc(project, slug), steps => {
    const s = steps.find(x => x.id === step.id);
    if (s) { s.done = true; s.off = "stopped"; }
  }));

  if (pick.wait) {
    const retryAt = resetsAt > 0 ? Math.min(resetsAt, pick.retryAt || resetsAt) : pick.retryAt;
    const clock = formatClock(retryAt);
    const waitWhy = clock ? `Waiting for ${pick.waitFor}, back about ${clock}` : `Waiting for ${pick.waitFor}`;
    service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), {
      status:"waiting",
      why:waitWhy,
      "workflow state":"waiting",
      "workflow retry":new Date(retryAt).toISOString(),
      "workflow wait":waitWhy,
    }));
    WorkflowContract.syncContract(service, project, slug, F.parseLine(service.readDoc(project, slug)), runState, {
      state:"waiting",
      currentStep:stepDef.id,
      activeWorkId:"",
      nextCheckAt:Number(retryAt) || 0,
    });
    service.sync(project);
    scheduleRetryTimer(service, project, slug, retryAt);
    return { waiting:true };
  }

  const asAuto = stepDef.type === "auto" && rules.autoSteps !== false && Boolean(service.orchestrator);
  if (asAuto && !F.orchestratorHost(doc.front)) {
    service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { [F.ORCH_WORKS]:"yes" }));
  }
  const chosenPreset = pick.preset;
  const who = pick.agent;
  const clock = formatClock(resetsAt);
  const failedPreset = service.presets?.get?.(failedPresetId);
  const insteadOf = samePresetFallback
    ? `${presetLabel(failedPreset, run.agent)} (retrying after error)`
    : why === "limit"
      ? `${presetLabel(failedPreset, run.agent)} (out of usage${clock ? ` until ${clock}` : ""})`
      : `${presetLabel(failedPreset, run.agent)} (stopped with an error)`;
  const ranWith = presetLabel(chosenPreset, who);

  const retryNum = roundAttempts.length;
  const markExtra = (loopId || (runState.gen || 1) > 1)
    ? {
        ...(loopId ? { loop:loopId, round } : {}),
        ...((runState.gen || 1) > 1 ? { gen:runState.gen } : {}),
      }
    : null;

  const ask = F.askStep({
    words:`Workflow "${runState.workflow.name}": ${stepDef.name} (${samePresetFallback ? "retrying" : "continued on another model"}).`,
    refs:[F.workflowMark(runState.run, stepDef.id, retryNum, markExtra)],
    via:F.WORKFLOW_VIA,
    orchestrate:asAuto,
    taskMode:"new",
  });
  const added = service.addStepWork(project, slug, ask, who, step, "work", { ahead:true });
  if (!added) return null;

  if (chosenPreset?.agent === who) {
    service.stepPresets.set(`${key}:${added.id}`, chosenPreset.id);
    service.pinSettings(project, slug, added, null, chosenPreset);
  }
  const seed = F.detailPath(slug, added.id);
  const nowDoc = F.parseLine(service.readDoc(project, slug));
  const inherited = inheritWorkflowExecution(detFront, { reason:"retry" }) || {};
  const detailPatch = {
    ...inherited,
    "workflow id":runState.workflow.id,
    "workflow step":stepDef.id,
    "agent selection":why === "limit" ? "limit" : "retry",
    ...(stepDef.isChecking ? { "workflow step checking":"yes" } : {}),
    "workflow run":String(runState.run),
    ...(loopId ? { "workflow loop":loopId, "workflow round":String(round) } : {}),
    ...((runState.gen || 1) > 1 ? { "workflow gen":String(runState.gen) } : {}),
    "workflow step started at":new Date().toISOString(),
    ...(why === "limit" ? { "workflow limit from":step.id } : { "workflow retry from":step.id }),
    "workflow tried":used.join(", "),
    "autopilot tried":used.join(", "),
    "ran with":ranWith,
    "instead of":insteadOf,
  };
  if (!service.store.exists(project, seed)) {
    const initial = F.initialDetail({
      slug,
      title:nowDoc.title || slug,
      label:added.label,
      who,
      started:F.nowLabel(),
      asks:F.asksFor(nowDoc.steps, added),
    });
    service.store.writeText(project, seed, F.setFront(initial, detailPatch));
  } else {
    service.store.writeText(project, seed, F.setFront(service.store.readText(project, seed).text, detailPatch));
  }
  service.sync(project);
  return { retried:true, workId:added.id };
}
// Legacy alias kept for compatibility with existing callers/tests.
async function onStepLimit(service, project, slug, run, opts = {}) {
  return onStepFailed(service, project, slug, run, { why:"limit", ...opts });
}
// Line action: Resume a paused loop with extra rounds (default +2 rounds).
async function resumePausedLoop(service, project, slug, { extraRounds = 2 } = {}) {
  clearRetryTimer(service, project, slug);
  const md = service.readDoc(project, slug);
  const doc = F.parseLine(md);
  const header = parseWorkflowFront(doc.front);
  if (!header || header.state !== "paused") return { ok:false };
  const add = Math.max(1, Math.min(6, Number(extraRounds) || 2));
  const nextExtra = (header.budgetExtra || 0) + add;
  const runState = stateOf(doc, { service, project, slug });
  // If paused on a malformed review or blocked review in a loop, advance round cleanly so worker/reviewer runs fresh.
  let nextRound = header.round || 1;
  if (header.loop && runState?.workflow) {
    const blk = (runState.workflow.blocks || []).find(b => b.kind === "loop" && b.id === header.loop);
    if (blk) {
      const revStepId = blk.until?.step || "";
      const revW = revStepId ? runState.worksByRoundStep.get(roundStepKey(revStepId, nextRound)) : null;
      if (revW && revW.done && !revW.off) nextRound = nextRound + 1;
    }
  }
  service.writeDoc(project, slug, F.setFront(md, {
    status:"working",
    why:null,
    finished:null,
    "workflow state":"running",
    "workflow note":null,
    "workflow retry":null,
    "workflow wait":null,
    "workflow stop":null,
    "workflow budget extra":String(nextExtra),
    ...(header.loop ? { "workflow round":String(nextRound) } : {}),
  }));
  service.sync(project);
  await service.next(project, slug);
  return { ok:true, extraRounds:add, round:nextRound };
}
// Tracked Active-Run Reconciler (PE-640): operates strictly on indexed active workflow contracts in O(active),
// never scanning all Tasks/Lines on disk, with per-Line locking, durable activeDispatchId fencing, and bounded retries.
async function reconcileTracked(service, opts = {}) {
  return WorkflowContract.reconcileTracked(service, {
    hasRetryTimer,
    stateOfFn:stateOf,
    onStalled:(project, slug) => {
      try { service.sync(project); } catch { /* Best effort. */ }
      try { service.eventBus?.emitLineEvent?.(project.id, slug, { stalled:true }); } catch { /* Best effort. */ }
    },
    ...opts,
  });
}
// Backwards-compatible alias: always delegates to the O(active) tracked active-run reconciler.
async function reconcileActiveWorkflows(service, opts = {}) {
  return reconcileTracked(service, opts);
}
function onStepStopped(service, project, slug, stepId = "", { immediate = false } = {}) {
  if (!service.workflows) return;
  try {
    const md = service.readDoc(project, slug);
    const doc = F.parseLine(md);
    const header = parseWorkflowFront(doc.front);
    if (!header || header.state !== "running") return;
    const preState = stateOf(doc, { service, project, slug });
    if (preState?.superseded) {
      clearRetryTimer(service, project, slug);
      finalizeRun(service, project, slug, doc, preState, { finalState:preState.state || "done", skipNextButtons:true });
      return;
    }
    if (stepId) {
      const step = doc.steps.find(s => s.id === stepId);
      if (step) {
        const detRel = service.stepDetail(project, slug, step);
        const detFront = detRel && service.store.exists(project, detRel)
          ? F.splitFront(service.store.readText(project, detRel).text).front
          : {};
        const wfAsk = !detFront["workflow step"] && hasDirectCanvasAsk(doc.steps, step) ? null : F.workflowOf(doc.steps, step);
        const isWfStep = Boolean(
          (wfAsk && wfAsk.run === header.run)
          || (detFront["workflow step"] && (Number(detFront["workflow run"]) || 1) === header.run)
        );
        if (!isWfStep) return;
      }
    }
    clearRetryTimer(service, project, slug);
    const stoppedMd = F.setFront(md, {
      "workflow state":"stopped",
      "workflow retry":null,
      "workflow wait":null,
      "workflow stop":null,
    });
    service.writeDoc(project, slug, stoppedMd);
    WorkflowContract.syncContract(service, project, slug, F.parseLine(stoppedMd), preState, {
      state:"stopped",
      stopIntent:immediate ? "immediate" : "",
      activeWorkId:"",
      activeDispatchId:"",
      stalledReason:"",
    });
  } catch { /* Best effort. */ }
}
// Continue on the stopped Work of this run's step (service.continueWork): the workflow runs again from that step, as Run again would,
// so its next steps follow when the Work ends. Without it the run stayed stopped and the Line finished after the one Work.
function onStepContinued(service, project, slug, stepId) {
  if (!service.workflows || !stepId) return false;
  try {
    const md = service.readDoc(project, slug);
    const doc = F.parseLine(md);
    const header = parseWorkflowFront(doc.front);
    if (!header || header.state !== "stopped") return false;
    const runState = stateOf(doc, { service, project, slug });
    if (!runState || runState.superseded) return false;
    const step = doc.steps.find(s => s.id === stepId);
    if (!step) return false;
    const detRel = service.stepDetail(project, slug, step);
    const detFront = detRel && service.store.exists(project, detRel)
      ? F.splitFront(service.store.readText(project, detRel).text).front
      : {};
    const wfAsk = !detFront["workflow step"] && hasDirectCanvasAsk(doc.steps, step) ? null : F.workflowOf(doc.steps, step);
    const isWfStep = Boolean(
      (wfAsk && wfAsk.run === header.run)
      || (detFront["workflow step"] && (Number(detFront["workflow run"]) || 1) === header.run)
    );
    if (!isWfStep) return false;
    clearRetryTimer(service, project, slug);
    const runningMd = F.setFront(md, {
      "workflow state":"running",
      "workflow retry":null,
      "workflow wait":null,
      "workflow stop":null,
    });
    service.writeDoc(project, slug, runningMd);
    const runningDoc = F.parseLine(runningMd);
    const runningState = stateOf(runningDoc, { service, project, slug });
    WorkflowContract.syncContract(service, project, slug, runningDoc, runningState, {
      state:"running",
      stopIntent:"",
      activeWorkId:stepId,
      stalledReason:"",
      recoveryNudges:{},
      activeDispatchId:"",
    });
    return true;
  } catch { return false; }
}
// Line action: Stop workflow (ends after current Work if running; stops immediately if waiting).
function stopWorkflow(service, project, slug) {
  clearRetryTimer(service, project, slug);
  const md = service.readDoc(project, slug);
  const doc = F.parseLine(md);
  const header = parseWorkflowFront(doc.front);
  if (!header) return { ok:true };
  const active = service.heldWorks(project, slug).length > 0;
  if (active && header.state === "running") {
    const nextMd = F.setFront(md, { "workflow stop":"after-current" });
    service.writeDoc(project, slug, nextMd);
    WorkflowContract.syncContract(service, project, slug, F.parseLine(nextMd), null, {
      state:"running",
      stopIntent:"after-current",
    });
  } else {
    const runState = stateOf(doc, { service, project, slug });
    finalizeRun(service, project, slug, doc, runState, { finalState:"stopped" });
    if (doc.status === "waiting") {
      service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { status:"done", why:null }));
    }
  }
  service.sync(project);
  return { ok:true };
}
// Line action: Run stopped step again (also clears manual Stalled state).
async function retryStoppedStep(service, project, slug) {
  clearRetryTimer(service, project, slug);
  const md = service.readDoc(project, slug);
  const doc = F.parseLine(md);
  const runState = stateOf(doc, { service, project, slug });
  if (!runState || !runState.workflow) return { ok:false };
  // Find open/stopped workflow work and reset it, or advance to next step.
  const nextMd = F.setFront(md, {
    status:"working",
    why:null,
    finished:null,
    "workflow state":"running",
    "workflow retry":null,
    "workflow wait":null,
    "workflow stop":null,
    "workflow note":null,
  });
  service.writeDoc(project, slug, nextMd);
  WorkflowContract.syncContract(service, project, slug, F.parseLine(nextMd), runState, {
    state:"running",
    stopIntent:"",
    stalledReason:"",
    recoveryNudges:{},
    activeDispatchId:"",
  });
  service.sync(project);
  await service.next(project, slug);
  return { ok:true };
}
// Line action: Finish without the stopped step.
function finishWithoutStep(service, project, slug) {
  clearRetryTimer(service, project, slug);
  const md = service.readDoc(project, slug);
  const doc = F.parseLine(md);
  const runState = stateOf(doc, { service, project, slug });
  if (!runState) return { ok:true };
  // Mark any open workflow step off so Line finishes cleanly.
  const updated = F.updateSteps(md, steps => {
    for (const s of steps) {
      if (F.AGENT_LIKE(s) && !s.done) { s.done = true; s.off = "stopped"; }
    }
  });
  service.writeDoc(project, slug, updated);
  finalizeRun(service, project, slug, F.parseLine(updated), runState, { finalState:"done" });
  service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { status:"done", why:null, finished:F.nowLabel() }));
  service.sync(project);
  return { ok:true };
}

module.exports = { onStepFailed, onStepLimit, resumePausedLoop, reconcileTracked, reconcileActiveWorkflows, onStepStopped, onStepContinued, stopWorkflow, retryStoppedStep, finishWithoutStep };
