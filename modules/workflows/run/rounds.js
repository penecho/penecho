"use strict";
// Which run, step and round a Work belongs to.
const F = require("../../projects/format.js");
const { hasDirectCanvasAsk, hasDirectWorkflowPick } = require("./words.js");

// True when a workflow run's steps are all closed and a later standalone person Ask + non-workflow Work
// has already moved the Line onto a new turn (e.g. replying to Step 1 in plain text with a different agent,
// or replying from the Canvas sidebar, which is always standalone work).
// Grill answer turns (carryOn / replaces chains) and paused loop resumptions (which use workflow Asks/Works)
// never mark a run superseded; a later standalone person Ask + non-workflow Work DOES supersede a paused run.
function isWorkflowSuperseded(doc, allWorksByStep) {
  const steps = Array.isArray(doc?.steps) ? doc.steps : [];
  const wfWorks = [];
  for (const list of allWorksByStep.values()) for (const w of list) if (w) wfWorks.push(w);
  if (!wfWorks.length || wfWorks.some(w => !w.done)) return false;
  const wfIds = new Set(wfWorks.map(w => w.id));
  const replacesWf = step => {
    const seen = new Set();
    let cur = step?.replaces || "";
    while (cur && !seen.has(cur)) {
      if (wfIds.has(cur)) return true;
      seen.add(cur);
      const prev = steps.find(x => x.id === cur);
      cur = prev?.replaces || "";
    }
    return false;
  };
  let lastWfIdx = -1;
  for (let i = 0; i < steps.length; i++) if (wfIds.has(steps[i].id)) lastWfIdx = i;
  if (lastWfIdx < 0) return false;
  let sawLaterPersonAsk = false;
  for (let i = lastWfIdx + 1; i < steps.length; i++) {
    const s = steps[i];
    if (s.kind === "ask") {
      if (F.isSentAsk(s) && !s.workflow && !s.challenge) sawLaterPersonAsk = true;
      continue;
    }
    if (F.AGENT_LIKE(s) && sawLaterPersonAsk && !wfIds.has(s.id) && !F.challengeOf(steps, s) && (hasDirectCanvasAsk(steps, s) || hasDirectWorkflowPick(steps, s) || (!F.workflowOf(steps, s) && !replacesWf(s)))) {
      return true;
    }
  }
  return false;
}
function maxWorkflowRun(doc, detailOfWork = () => null) {
  let max = Math.max(Number(doc?.front?.["workflow run"]) || 0, Number(doc?.front?.["last workflow run"]) || 0);
  for (const s of doc?.steps || []) {
    if (s.kind === "ask" && s.workflow?.run) {
      const r = Number(s.workflow.run) || 0;
      if (r > max) max = r;
    } else if (F.AGENT_LIKE(s)) {
      const det = detailOfWork(s);
      const r = Number(det?.front?.["workflow run"]) || 0;
      if (r > max) max = r;
    }
  }
  return max;
}
function workRunStep(doc, w, det, getDetail = null) {
  if (String(det?.front?.["workflow pick"] || "").trim().toLowerCase() === "none") {
    return { stepId:"", runNum:0, round:1, loop:"", gen:1 };
  }
  const detRun = Number(det?.front?.["workflow run"]) || 0;
  const detStep = String(det?.front?.["workflow step"] || "").trim();
  const detRound = Number(det?.front?.["workflow round"]) || 0;
  const detLoop = String(det?.front?.["workflow loop"] || "").trim();
  const detGen = Number(det?.front?.["workflow gen"]) || 0;
  const directCanvas = hasDirectCanvasAsk(doc.steps, w);
  const directPick = hasDirectWorkflowPick(doc.steps, w);
  const wfAsk = directCanvas ? null : F.workflowOf(doc.steps, w);
  if (wfAsk?.run) {
    return {
      stepId:wfAsk.step,
      runNum:wfAsk.run,
      round:wfAsk.round || detRound || 1,
      loop:wfAsk.loop || detLoop || "",
      gen:wfAsk.gen || detGen || 1,
    };
  }
  if (detStep && detRun) {
    return { stepId:detStep, runNum:detRun, round:detRound || 1, loop:detLoop, gen:detGen || 1 };
  }
  if (detStep && !detRun) {
    return { stepId:detStep, runNum:1, round:detRound || 1, loop:detLoop, gen:detGen || 1 };
  }
  // Read-time replaces-chain fallback with cycle guard for Grill / carryOn continuations.
  // Never inherit across canvas sidebar replies, explicit new workflow picks, or discarded Works.
  if (w?.replaces && !directCanvas && !directPick && Array.isArray(doc?.steps)) {
    const visited = new Set([w.id]);
    let curId = w.replaces;
    while (curId && !visited.has(curId)) {
      visited.add(curId);
      const prev = doc.steps.find(s => s.id === curId && F.AGENT_LIKE(s));
      if (!prev || prev.off === "discarded") break;
      const prevDet = typeof getDetail === "function" ? getDetail(prev) : null;
      if (String(prevDet?.front?.["workflow pick"] || "").trim().toLowerCase() === "none") break;
      const prevAsk = hasDirectCanvasAsk(doc.steps, prev) ? null : F.workflowOf(doc.steps, prev);
      if (prevAsk?.run) {
        return {
          stepId:prevAsk.step,
          runNum:prevAsk.run,
          round:prevAsk.round || Number(prevDet?.front?.["workflow round"]) || 1,
          loop:prevAsk.loop || String(prevDet?.front?.["workflow loop"] || "").trim(),
          gen:prevAsk.gen || Number(prevDet?.front?.["workflow gen"]) || 1,
        };
      }
      const pStep = String(prevDet?.front?.["workflow step"] || "").trim();
      const pRun = Number(prevDet?.front?.["workflow run"]) || 0;
      if (pStep) {
        return {
          stepId:pStep,
          runNum:pRun || 1,
          round:Number(prevDet?.front?.["workflow round"]) || 1,
          loop:String(prevDet?.front?.["workflow loop"] || "").trim(),
          gen:Number(prevDet?.front?.["workflow gen"]) || 1,
        };
      }
      curId = prev.replaces || "";
    }
  }
  return { stepId:"", runNum:0, round:1, loop:"", gen:1 };
}
function latestCompletedWorkForStep(runState, stepId) {
  const direct = runState?.worksByStep?.get(stepId);
  if (direct && direct.done && !direct.off) return direct;
  const all = runState?.allWorksByStep?.get(stepId) || [];
  for (let i = all.length - 1; i >= 0; i--) {
    const x = all[i];
    if (x && x.done && !x.off && x.off !== "discarded") return x;
  }
  return null;
}
function workRoundOf(doc, runState, stepId, w) {
  if (!w) return 1;
  const wfAsk = doc?.steps ? F.workflowOf(doc.steps, w) : null;
  if (wfAsk?.round) return Number(wfAsk.round) || 1;
  const det = runState?.detailByWorkId?.get(w.id);
  const detRound = Number(det?.front?.["workflow round"]) || 0;
  if (detRound > 0) return detRound;
  if (runState?.worksByRoundStep) {
    let best = 0;
    for (const [k, rw] of runState.worksByRoundStep.entries()) {
      if (rw && rw.id === w.id && k.startsWith(`${stepId}@`)) {
        const r = Number(k.slice(stepId.length + 1)) || 1;
        if (r > best) best = r;
      }
    }
    if (best > 0) return best;
  }
  return 1;
}

module.exports = { maxWorkflowRun, workRunStep, latestCompletedWorkForStep, workRoundOf, isWorkflowSuperseded };
