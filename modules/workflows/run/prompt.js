"use strict";
// What a step's agent is told.
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const Workflows = require("../workflows.js");
const WorkflowContext = require("../workflow-context.js");
const { workflowOwnsPart } = require("../../../packages/shared/line-status.js");
const { defaultDetailReader, presetLabel, roundStepKey } = require("./front.js");
const { latestCompletedWorkForStep } = require("./rounds.js");
const { stateOf } = require("./state.js");
const { isSubstantiveResultStep } = require("./result.js");

// Spec 3.6: one line per configured role for an auto step's coordinator brief.
function rolesSummaryLine(service) {
  const roles = service.workflows?.getRoles?.() || {};
  const presets = service.presets?.list?.()?.presets || [];
  const byId = new Map(presets.map(p => [p.id, p]));
  const items = [];
  for (const [role, ids] of Object.entries(roles)) {
    if (!Array.isArray(ids) || !ids.length) continue;
    const first = byId.get(ids[0]);
    if (first) items.push(`${role} → ${presetLabel(first)}`);
  }
  if (!items.length) return "";
  return `The person's models by role: ${items.join("; ")}. Give building parts to the coding model and reviews to the review model, never a review to the model that built that part.`;
}
function completedPartsOf(service, project, slug, doc, checked, fullPath) {
  if (!checked.length || !F.orchestratorHost(doc.front)) return [];
  return service.childLinesOf(project, slug, doc).filter(child => {
    if (child.doc.status !== "done" && child.doc.status !== "ready") return false;
    const works = child.doc.steps.filter(F.AGENT_LIKE);
    const last = works.at(-1);
    if (!last?.done || last.off) return false;
    const part = {
      orchestratorWork:child.doc.front["orchestrator work"],
      orchestratedCreatedAt:F.labelTime(child.doc.front.created),
    };
    const firstStartedAt = () => Date.parse(defaultDetailReader(service, project, child.slug)(works[0])?.front?.["started at"] || "");
    return checked.some(step => workflowOwnsPart(step, part, firstStartedAt));
  }).slice(0, 30).map(child => fullPath(L.linePath(child.slug)));
}
function runOriginAsk(doc, runState, beforeIndex = Infinity) {
  const personAsks = (doc?.steps || []).filter(s => s.kind === "ask" && F.isSentAsk(s) && !s.workflow && !s.challenge && s.index < beforeIndex);
  if (!personAsks.length) return { text:String(doc?.words || "").trim(), index:-1, followUpAsks:[] };
  const wfId = String(runState?.id || "").trim().toLowerCase();
  let originIdx = -1;
  if (wfId) {
    for (let i = personAsks.length - 1; i >= 0; i--) {
      if (String(personAsks[i].workflowPick || "").trim().toLowerCase() === wfId) {
        originIdx = i;
        break;
      }
    }
  }
  if (originIdx < 0 && runState?.step1WorkId) {
    const w1 = (doc.steps || []).find(s => s.id === runState.step1WorkId);
    if (w1) {
      const w1Asks = F.asksFor(doc.steps, w1).filter(a => a.kind === "ask" && F.isSentAsk(a) && !a.workflow && !a.challenge);
      if (w1Asks.length) {
        originIdx = personAsks.findIndex(a => a.id === w1Asks[0].id);
      }
    }
  }
  if (originIdx < 0) {
    originIdx = runState?.workflow?.format >= 2 ? 0 : personAsks.length - 1;
  }
  const origin = personAsks[originIdx];
  return {
    text:String(origin?.text || doc?.words || "").trim(),
    index:origin?.index ?? -1,
    followUpAsks:personAsks.slice(originIdx + 1),
  };
}
function resolvePinnedCriteria(service, project, slug, doc, runState, stepIndex, fullPath, originText = "") {
  const wf = runState?.workflow;
  if (!wf) return "";
  let grillText = "", grillFile = "", fastPassed = false;
  const skipSet = new Set(runState?.skip || []);
  for (let i = stepIndex - 1; i >= 0; i--) {
    const s = wf.steps[i];
    if (s.type !== "grill") continue;
    const w = runState.worksByStep.get(s.id);
    if (w && w.done && !w.off) {
      const rel = service.stepDetail(project, slug, w);
      if (rel && service.store.exists(project, rel)) {
        grillFile = fullPath(rel);
        const det = service.detailOf(project, rel);
        grillText = det?.result?.text || w.out || "";
        break;
      }
    } else if (skipSet.has(s.id)) {
      grillText = String(originText || runOriginAsk(doc, runState).text || "").trim();
      grillFile = fullPath(L.linePath(slug));
      fastPassed = true;
      break;
    }
  }
  return WorkflowContext.buildPinnedCriteria({
    grillText,
    grillFile,
    decided:doc.decided || [],
    fastPassed,
  });
}
function resolveUpstreamInputs(service, project, slug, doc, runState, stepDef, fullPath) {
  const inputs = [];
  if (!Array.isArray(stepDef.inputs) || !stepDef.inputs.length) return inputs;
  const wf = runState.workflow;
  for (const inpId of stepDef.inputs) {
    const refDef = wf.steps.find(s => s.id === inpId);
    if (!refDef) continue;
    const pw = runState.worksByStep.get(inpId);
    if (!pw || !pw.done || pw.off) continue;
    const rel = service.stepDetail(project, slug, pw);
    if (!rel || !service.store.exists(project, rel)) continue;
    const det = service.detailOf(project, rel);
    inputs.push({
      id:refDef.id,
      name:refDef.name,
      file:fullPath(rel),
      text:det?.result?.text || pw.out || "",
      budget:WorkflowContext.INPUT_BYTES,
    });
  }
  return inputs;
}
function buildStepContextData(service, project, slug, doc, stepDef, runState, { fullPath = rel => service.store.place(project, rel), stepIndex = -1 } = {}) {
  const wf = runState.workflow;
  const idx = stepIndex >= 0 ? stepIndex : wf.steps.findIndex(s => s.id === stepDef.id);
  const origin = runOriginAsk(doc, runState);
  const request = origin.text || doc.words || "";
  const lineFile = fullPath(L.linePath(slug));
  const criteriaBlock = resolvePinnedCriteria(service, project, slug, doc, runState, idx, fullPath, request);
  const inputs = resolveUpstreamInputs(service, project, slug, doc, runState, stepDef, fullPath);
  const wfRec = runState.workflowRecord;
  const helpers = wfRec && service.workflows ? service.workflows.resolveStepHelpers(wfRec, stepDef, { project, store:service.store }) : { skills:[], secondOpinions:[] };
  return { request, origin, lineFile, criteriaBlock, inputs, skills:helpers.skills || [], secondOpinions:helpers.secondOpinions || [] };
}
// Build the prompt block for a workflow step Work (steps 2+, or a re-dispatched Step 1).
function stepPrompt(service, project, slug, doc, step, { fullPath = rel => service.store.place(project, rel), resumedSession = false } = {}) {
  const wfAsk = F.workflowOf(doc.steps, step);
  if (!wfAsk || !service.workflows) return "";
  const runState = stateOf(doc, { service, project, slug });
  if (!runState || !runState.workflow || runState.run !== wfAsk.run) return "";
  const wf = runState.workflow;
  const stepIndex = wf.steps.findIndex(s => s.id === wfAsk.step);
  if (stepIndex < 0) return "";
  const stepDef = wf.steps[stepIndex];
  const wfRec = runState.workflowRecord;
  const helpers = wfRec
    ? service.workflows.resolveStepHelpers(wfRec, stepDef, { project, store:service.store })
    : { skills:[], secondOpinions:[] };
  const market = wfRec?.source === "market";
  const detailRel = service.stepDetail(project, slug, step);
  const detailFront = detailRel && service.store.exists(project, detailRel)
    ? F.splitFront(service.store.readText(project, detailRel).text).front
    : {};

  // Original person's request for this run (matching workflow pick or first person Ask of this run).
  const origin = runOriginAsk(doc, runState, step.index);
  const request = origin.text || doc.words || "";
  const lineFile = fullPath(L.linePath(slug));

  // If this Work retries a stopped attempt (mid-run limit, error, or person Stop), point to the stopped Work file.
  let limitRetryFile = "";
  const retryFromId = detailFront["workflow limit from"] || detailFront["workflow retry from"] || "";
  if (retryFromId) {
    const failedWork = doc.steps.find(s => s.id === retryFromId);
    const rel = failedWork ? service.stepDetail(project, slug, failedWork) : F.detailPath(slug, retryFromId);
    if (rel && service.store.exists(project, rel)) limitRetryFile = fullPath(rel);
  }

  const roleLine = stepDef.type === "auto" ? rolesSummaryLine(service) : "";
  const hasPriorSubstantive = wf.steps.slice(0, stepIndex).some(prevDef =>
    isSubstantiveResultStep(prevDef) && Boolean(latestCompletedWorkForStep(runState, prevDef.id))
  );

  const checkedSteps = checking => {
    const earlier = runState.steps.slice(0, wf.steps.indexOf(checking));
    return earlier.filter(s => s.state === "done" && (!checking.checks?.length || checking.checks.includes(s.id)));
  };

  // ---------- Format 2 rich verbatim context packets ----------
  if (wf.format >= 2) {
    const loopRound = wfAsk.round || Number(detailFront["workflow round"]) || 1;
    const loopBlk = stepDef.loopId ? (wf.blocks || []).find(b => b.kind === "loop" && b.id === stepDef.loopId) : null;
    const loopInfo = loopBlk
      ? { ...loopBlk, maxRounds:(loopBlk.maxRounds || 3) + (runState.loop === loopBlk.id ? runState.budgetExtra : 0) }
      : null;
    const criteriaBlock = resolvePinnedCriteria(service, project, slug, doc, runState, stepIndex, fullPath, request);

    if (stepDef.isChecking) {
      const checkedWorkFiles = [];
      const artifacts = [];
      const checkedStepMeta = [];
      for (const targetId of stepDef.checks || []) {
        const tw = (loopInfo ? runState.worksByRoundStep.get(roundStepKey(targetId, loopRound)) : null)
          || runState.worksByStep.get(targetId);
        if (!tw) continue;
        const tStep = runState.steps.find(s => s.id === targetId);
        if (tStep) checkedStepMeta.push(tStep);
        const rel = service.stepDetail(project, slug, tw);
        if (rel && service.store.exists(project, rel)) {
          checkedWorkFiles.push(fullPath(rel));
          const tFront = F.splitFront(service.store.readText(project, rel).text).front;
          for (const a of String(tFront["workflow artifacts"] || "").split(",").map(x => x.trim()).filter(Boolean)) {
            if (!artifacts.includes(a)) artifacts.push(a);
          }
        }
      }
      const subLines = completedPartsOf(service, project, slug, doc, checkedStepMeta, fullPath);
      const malformedRetryNote = detailFront["workflow malformed retry"] === "yes"
        ? "IMPORTANT RETRY: Your previous review reply could not be parsed (missing required tags/summary line, zero checks, or summary contradicted body tags). Output explicit line-start `- [PASS]` / `- [FAIL]` / `- [UNVERIFIED]` / `- [BLOCKED]` bullets outside code blocks and a matching final summary line."
        : "";
      return WorkflowContext.reviewSaysV2({
        workflow:wf,
        step:stepDef,
        stepIndex,
        totalSteps:wf.steps.length,
        loop:loopInfo,
        loopRound,
        verdictMode:stepDef.verdict || "severity",
        request,
        criteriaBlock,
        workFiles:checkedWorkFiles,
        artifacts,
        subLines,
        lineFile,
        skills:helpers.skills,
        challengers:helpers.secondOpinions,
        roleLine,
        market,
        limitRetryFile,
        malformedRetryNote,
        severityRulesText:Workflows.REVIEW_RULES_TEXT,
      });
    }

    const inputs = resolveUpstreamInputs(service, project, slug, doc, runState, stepDef, fullPath);
    const priorWorkFiles = [];
    for (let i = 0; i < stepIndex; i++) {
      const prevDef = wf.steps[i];
      if (Array.isArray(stepDef.inputs) && stepDef.inputs.includes(prevDef.id)) continue;
      if (prevDef.type === "grill") continue; // Already pinned in <criteria>.
      const pw = runState.worksByStep.get(prevDef.id);
      if (!pw?.done || pw.off) continue;
      const rel = service.stepDetail(project, slug, pw);
      if (rel && service.store.exists(project, rel)) priorWorkFiles.push(fullPath(rel));
    }

    let findings = "", findingsFile = "", subLines = [];
    let prevRoundWorkFile = "", prevArtifacts = [], ledger = "";
    if (loopInfo && loopRound >= 2) {
      // Pull verbatim Round r-1 findings from the loop's review step.
      const revStepId = loopInfo.until?.step || "";
      const revWork = revStepId ? runState.worksByRoundStep.get(roundStepKey(revStepId, loopRound - 1)) : null;
      if (revWork) {
        const rel = service.stepDetail(project, slug, revWork);
        if (rel && service.store.exists(project, rel)) {
          findingsFile = fullPath(rel);
          const det = service.detailOf(project, rel);
          findings = det.result?.text || revWork.out || "";
        }
      }
      // Pull Round r-1 Work file & artifacts for this step.
      const prevSelf = runState.worksByRoundStep.get(roundStepKey(stepDef.id, loopRound - 1));
      if (prevSelf) {
        const rel = service.stepDetail(project, slug, prevSelf);
        if (rel && service.store.exists(project, rel)) {
          prevRoundWorkFile = fullPath(rel);
          const pFront = F.splitFront(service.store.readText(project, rel).text).front;
          prevArtifacts = String(pFront["workflow artifacts"] || "").split(",").map(x => x.trim()).filter(Boolean);
        }
      }
      // Build 1-line-per-round Loop Ledger for rounds 1..loopRound-1.
      const ledgerEntries = [];
      for (let r = 1; r < loopRound; r++) {
        const ww = runState.worksByRoundStep.get(roundStepKey(stepDef.id, r));
        const rw = revStepId ? runState.worksByRoundStep.get(roundStepKey(revStepId, r)) : null;
        const rv = revStepId ? runState.verdictsByRoundStep.get(roundStepKey(revStepId, r)) : null;
        const rRel = rw ? service.stepDetail(project, slug, rw) : "";
        const wRel = ww ? service.stepDetail(project, slug, ww) : "";
        const verdictText = rv
          ? (rv.kind === "checklist"
              ? `pass=${rv.pass || 0} fail=${rv.fail || 0} unverified=${rv.unverified || 0}${rv.blocked ? ` blocked=${rv.blocked}` : ""}`
              : Workflows.formatVerdictFront(rv))
          : "";
        ledgerEntries.push({
          round:r,
          workId:ww?.id || "",
          reviewWorkId:rw?.id || "",
          verdictText,
          workFile:wRel && service.store.exists(project, wRel) ? fullPath(wRel) : "",
          reviewFile:rRel && service.store.exists(project, rRel) ? fullPath(rRel) : "",
        });
      }
      ledger = WorkflowContext.buildLoopLedger(ledgerEntries);
    } else if (stepDef.when?.kind !== "always" && stepDef.when?.step) {
      const checking = wf.steps.find(s => s.id === stepDef.when.step && s.isChecking);
      if (checking) subLines = completedPartsOf(service, project, slug, doc, checkedSteps(checking), fullPath);
      const checkWork = runState.worksByStep.get(stepDef.when.step);
      if (checkWork) {
        const rel = service.stepDetail(project, slug, checkWork);
        if (rel && service.store.exists(project, rel)) {
          findingsFile = fullPath(rel);
          const det = service.detailOf(project, rel);
          findings = det.result?.text || checkWork.out || "";
        }
      }
    }

    let continuedFile = "";
    if (stepDef.continues && stepDef.continues !== "self" && !detailFront["continued from work"]) {
      const targetWork = runState.worksByStep.get(stepDef.continues);
      if (targetWork) {
        const rel = service.stepDetail(project, slug, targetWork);
        if (rel && service.store.exists(project, rel)) continuedFile = fullPath(rel);
      }
    }

    return WorkflowContext.stepSaysV2({
      workflow:wf,
      step:stepDef,
      stepIndex,
      totalSteps:wf.steps.length,
      loop:loopInfo,
      loopRound,
      resumedSession:Boolean(resumedSession),
      request,
      lineFile,
      criteriaBlock,
      inputs,
      priorWorkFiles,
      prevRoundWorkFile,
      prevArtifacts,
      subLines,
      findings,
      findingsFile,
      ledger,
      continuedFile,
      roleLine,
      market,
      limitRetryFile,
      skills:helpers.skills,
      hasPriorSubstantive,
      isLoopReplacement:Boolean(loopInfo && loopRound >= 2),
    });
  }

  // ---------- Format 1 path (100% preserved) ----------
  // Prior steps' Work files (all finished steps before this one in this run).
  const priorWorkFiles = [];
  for (let i = 0; i < stepIndex; i++) {
    const prevDef = wf.steps[i];
    const pw = runState.worksByStep.get(prevDef.id);
    if (!pw?.done || pw.off) continue;
    const rel = service.stepDetail(project, slug, pw);
    if (rel && service.store.exists(project, rel)) priorWorkFiles.push(fullPath(rel));
  }

  if (stepDef.isChecking) {
    const checked = checkedSteps(stepDef);
    const checkedWorkFiles = [];
    for (const target of checked) {
      const rel = service.stepDetail(project, slug, runState.worksByStep.get(target.id));
      if (rel && service.store.exists(project, rel)) checkedWorkFiles.push(fullPath(rel));
    }
    const subLines = completedPartsOf(service, project, slug, doc, checked, fullPath);
    return Workflows.reviewSays({
      workflow:wf,
      step:stepDef,
      stepIndex,
      totalSteps:wf.steps.length,
      request,
      workFiles:checkedWorkFiles,
      subLines,
      lineFile,
      skills:helpers.skills,
      secondOpinions:helpers.secondOpinions,
      roleLine,
      market,
      limitRetryFile,
    });
  }

  // Check if this is a fix step whose `when` names a checking step.
  let findings = "", findingsFile = "", subLines = [];
  if (stepDef.when?.kind !== "always" && stepDef.when?.step) {
    const checking = wf.steps.find(s => s.id === stepDef.when.step && s.isChecking);
    if (checking) subLines = completedPartsOf(service, project, slug, doc, checkedSteps(checking), fullPath);
    const checkWork = runState.worksByStep.get(stepDef.when.step);
    if (checkWork) {
      const rel = service.stepDetail(project, slug, checkWork);
      if (rel && service.store.exists(project, rel)) {
        findingsFile = fullPath(rel);
        const det = service.detailOf(project, rel);
        findings = det.result?.text || checkWork.out || "";
      }
    }
  }

  // If `continues: X` fell back to a different agent (started cold), point to X's Work file.
  let continuedFile = "";
  if (stepDef.continues && !detailFront["continued from work"]) {
    const targetWork = runState.worksByStep.get(stepDef.continues);
    if (targetWork) {
      const rel = service.stepDetail(project, slug, targetWork);
      if (rel && service.store.exists(project, rel)) continuedFile = fullPath(rel);
    }
  }

  return Workflows.stepSays({
    request:stepIndex === 0 ? request : "",
    lineFile,
    workflow:wf,
    step:stepDef,
    stepIndex,
    totalSteps:wf.steps.length,
    priorWorkFiles,
    subLines,
    skills:helpers.skills,
    findings,
    findingsFile,
    continuedFile,
    roleLine,
    market,
    limitRetryFile,
    hasPriorSubstantive,
  });
}

module.exports = { rolesSummaryLine, stepPrompt };
