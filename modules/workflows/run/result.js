"use strict";
// What a workflow run made, and what can be done next with it.
const F = require("../../projects/format.js");
const Workflows = require("../workflows.js");
const { latestCompletedWorkForStep, workRoundOf } = require("./rounds.js");

function isSubstantiveResultStep(stepDef) {
  return Boolean(stepDef && !stepDef.isChecking && stepDef.type !== "review" && stepDef.type !== "grill" && stepDef.type !== "panel");
}
function isFixResultStep(stepDef) {
  return Boolean(stepDef?.when?.step && stepDef.when.kind !== "always" && stepDef.when.kind !== "invalid");
}
// Ordered substantive step results for composed workflow display (first = main body, later = appended sections).
// Checking (review) and panel steps are always excluded; each logical step in a loop contributes only its latest completed round.
function resultStepsOf(doc, runState) {
  const stepDefs = runState?.workflow?.steps || runState?.fallbackSteps || [];
  if (!stepDefs.length) return [];
  const entries = [];
  for (const s of stepDefs) {
    if (!isSubstantiveResultStep(s)) continue;
    const w = latestCompletedWorkForStep(runState, s.id);
    if (!w) continue;
    const round = workRoundOf(doc, runState, s.id, w);
    entries.push({
      stepId:s.id,
      name:s.name || s.id,
      workId:w.id,
      ...(round > 1 ? { round } : {}),
    });
  }
  // Pure-Grill fallback: if zero substantive steps completed on a finished/historical run, surface the last completed Grill step.
  if (!entries.length && (runState?.state === "done" || runState?.historical)) {
    let lastGrill = null;
    for (const s of stepDefs) {
      if (s.type !== "grill") continue;
      const w = latestCompletedWorkForStep(runState, s.id);
      if (w) lastGrill = { step:s, work:w };
    }
    if (lastGrill) {
      const round = workRoundOf(doc, runState, lastGrill.step.id, lastGrill.work);
      return [{
        stepId:lastGrill.step.id,
        name:lastGrill.step.name || lastGrill.step.id,
        workId:lastGrill.work.id,
        ...(round > 1 ? { round } : {}),
      }];
    }
  }
  return entries;
}
// Single main result step to display/copy as the workflow Result:
// prefer the last completed non-fix substantive step (so post-review fix steps stay under their own step),
// falling back to the first completed substantive step or pure-Grill fallback.
function mainResultStepOf(doc, runState) {
  const entries = resultStepsOf(doc, runState);
  if (!entries.length) return null;
  const stepDefs = runState?.workflow?.steps || runState?.fallbackSteps || [];
  const byId = new Map(stepDefs.map(s => [s.id, s]));
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (!entry?.isFix && !isFixResultStep(byId.get(entry?.stepId))) return entry;
  }
  return entries[0];
}
function composeResultText(resultSteps, resolveWorkText) {
  if (!Array.isArray(resultSteps) || !resultSteps.length || typeof resolveWorkText !== "function") return "";
  const blocks = [];
  for (const entry of resultSteps) {
    if (!entry?.workId) continue;
    const text = String(resolveWorkText(entry.workId, entry) || "").trim();
    if (!text) continue;
    if (!blocks.length) {
      blocks.push(text);
    } else {
      const heading = String(entry.name || entry.stepId || "Update").trim();
      blocks.push(`### ${heading}\n\n${text}`);
    }
  }
  return blocks.join("\n\n");
}
// Spec 3.7: the final completed result Work (owns next buttons, ratings, and action bar).
function resultStep(doc, runState) {
  const stepDefs = runState?.workflow?.steps || runState?.fallbackSteps || [];
  if (!stepDefs.length) return null;
  const composed = resultStepsOf(doc, runState);
  if (composed.length) {
    const lastEntry = composed[composed.length - 1];
    const direct = runState.worksByStep?.get(lastEntry.stepId);
    if (direct && direct.id === lastEntry.workId) return direct;
    const all = runState.allWorksByStep?.get(lastEntry.stepId) || [];
    const match = all.find(w => w && w.id === lastEntry.workId);
    if (match) return match;
  }
  if (runState?.state === "done" || runState?.historical) return null;
  let chosen = null;
  for (const s of stepDefs) {
    if (s.isChecking || s.type === "review" || s.type === "panel") continue;
    const w = latestCompletedWorkForStep(runState, s.id);
    if (w) chosen = w;
  }
  return chosen;
}
function reviewSummaryOf(runState, { presetsList = [] } = {}) {
  const stepDefs = runState?.workflow?.steps || runState?.fallbackSteps || [];
  if (!stepDefs.length) return null;
  const checkingDefs = stepDefs.filter(s => s.isChecking);
  let lastReview = null;
  for (const s of checkingDefs) {
    const w = runState.worksByStep.get(s.id);
    const v = runState.verdicts.get(s.id);
    if (w && w.done && !w.off && v) lastReview = { step:s, work:w, verdict:v };
  }
  if (!lastReview) return null;
  const { work, verdict } = lastReview;
  const det = runState.detailByWorkId.get(work.id);
  const pid = det?.front?.["saved agent id"];
  const pr = pid ? presetsList.find(p => p.id === pid) : null;
  const agentName = det?.front?.["ran with"] || det?.front?.["saved agent"] || pr?.name || work.who || "Reviewer";
  let detail;
  if (verdict.kind === "checklist") {
    const p = verdict.pass || 0, f = verdict.fail || 0, u = verdict.unverified || 0, b = verdict.blocked || 0;
    if (verdict.unknown) detail = "verdict unclear";
    else if (b > 0) detail = `${b} blocked (${p} passed)`;
    else if (f === 0 && u === 0 && p > 0) detail = `all ${p} ${p === 1 ? "check" : "checks"} passed`;
    else detail = `${p} passed, ${f} failed${u ? `, ${u} unverified` : ""}`;
    return {
      text:`Reviewed by ${agentName}: ${detail}`,
      workId:work.id,
      agent:agentName,
      verdict:{ kind:"checklist", pass:p, fail:f, unverified:u, blocked:b, ...(verdict.blockedReason ? { blockedReason:verdict.blockedReason } : {}), ...(verdict.unknown ? { unknown:true } : {}) },
    };
  }
  const serious = (verdict.p0 || 0) + (verdict.p1 || 0);
  const smaller = (verdict.p2 || 0) + (verdict.p3 || 0);
  if (verdict.na) detail = "not applicable";
  else if (verdict.unknown) detail = "verdict unclear";
  else if (serious === 0 && smaller === 0) detail = "nothing found";
  else if (serious === 0) detail = `nothing serious, ${smaller} smaller ${smaller === 1 ? "finding" : "findings"}`;
  else if (smaller === 0) detail = `${serious} serious ${serious === 1 ? "finding" : "findings"}`;
  else detail = `${serious} serious, ${smaller} smaller ${smaller === 1 ? "finding" : "findings"}`;
  return {
    text:`Reviewed by ${agentName}: ${detail}`,
    workId:work.id,
    agent:agentName,
    verdict:{ p0:verdict.p0 || 0, p1:verdict.p1 || 0, p2:verdict.p2 || 0, p3:verdict.p3 || 0, ...(verdict.na ? { na:true } : {}), ...(verdict.unknown ? { unknown:true } : {}) },
  };
}
// Spec 3.7: up to 3 Next buttons, in exact priority order.
function nextButtons(doc, runState, { rules = Workflows.DEFAULT_RULES, fullPath = rel => rel } = {}) {
  if (!runState?.workflow) return [];
  const wf = runState.workflow;
  const buttons = [];
  const pushBtn = (label, ask) => {
    const cleanLabel = String(label || "").trim().slice(0, 80);
    const cleanAsk = String(ask || "").trim().slice(0, 1200);
    if (!cleanLabel || !cleanAsk || buttons.length >= 3) return;
    if (buttons.some(b => b.ask === cleanAsk || b.label === cleanLabel)) return;
    buttons.push({ label:cleanLabel, ask:cleanAsk });
  };

  // Find latest finished checking step in this run.
  let lastCheckIdx = -1;
  let lastCheck = null;
  wf.steps.forEach((s, idx) => {
    if (!s.isChecking) return;
    const w = runState.worksByStep.get(s.id);
    const v = runState.verdicts.get(s.id);
    if (w && w.done && !w.off && v && !v.na && !v.unknown) {
      lastCheckIdx = idx;
      lastCheck = { step:s, work:w, verdict:v };
    }
  });

  if (lastCheck) {
    const { step:checkStep, work:checkWork, verdict:v } = lastCheck;
    const checkDet = runState.detailByWorkId.get(checkWork.id);
    const checkPath = checkDet?.rel ? fullPath(checkDet.rel) : F.detailPath("", checkWork.id);
    // Did a fix step run after this checking step?
    const fixRan = wf.steps.slice(lastCheckIdx + 1).some(s => {
      if (s.when?.step !== checkStep.id) return false;
      const fw = runState.worksByStep.get(s.id);
      return Boolean(fw && fw.done && !fw.off);
    });
    const serious = (v.p0 || 0) + (v.p1 || 0);
    const smaller = (v.p2 || 0) + (v.p3 || 0);
    // 1. Serious findings that did not get an automatic fix.
    if (serious > 0 && !fixRan) {
      pushBtn(
        `Fix ${serious} serious ${serious === 1 ? "finding" : "findings"}`,
        `Fix the P0 and P1 findings from ${checkWork.label}: ${checkPath}.`
      );
    }
    // 2. Smaller findings (P2 + P3) when nextFromFindings is on.
    if (rules.nextFromFindings !== false && smaller > 0) {
      pushBtn(
        `Fix ${smaller} smaller ${smaller === 1 ? "finding" : "findings"}`,
        `Fix the P2 and P3 findings from ${checkWork.label}: ${checkPath}.`
      );
    }
  }

  // 3. If the last finished step had `then: ask`, offer the following step by name.
  let lastFinishedIdx = -1;
  wf.steps.forEach((s, idx) => {
    const w = runState.worksByStep.get(s.id);
    if (w && w.done && !w.off) lastFinishedIdx = idx;
  });
  if (lastFinishedIdx >= 0 && wf.steps[lastFinishedIdx].then === "ask" && wf.steps[lastFinishedIdx + 1]) {
    const follow = wf.steps[lastFinishedIdx + 1];
    pushBtn(follow.name, follow.brief || `Continue with step "${follow.name}".`);
  }

  // 4. The result Work's own next= markers.
  const resWork = resultStep(doc, runState);
  if (resWork) {
    const resDet = runState.detailByWorkId.get(resWork.id);
    if (resDet?.front?.next) {
      try {
        const ownNext = JSON.parse(resDet.front.next);
        if (Array.isArray(ownNext)) {
          for (const item of ownNext) pushBtn(item?.label, item?.ask);
        }
      } catch { /* Ignore malformed front matter. */ }
    }
  }

  // 5. The workflow's ## Next lines.
  for (const item of wf.next || []) {
    pushBtn(item.label, item.ask);
  }

  return buttons.slice(0, 3);
}

module.exports = { isSubstantiveResultStep, isFixResultStep, resultStepsOf, mainResultStepOf, composeResultText, resultStep, reviewSummaryOf, nextButtons };
