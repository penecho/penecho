"use strict";
// Where a workflow run stands, read from the Line's file.
const F = require("../../projects/format.js");
const Workflows = require("../workflows.js");
const WorkflowVerdict = require("../workflow-verdict.js");
const WorkflowContract = require("../workflow-contract.js");
const { defaultDetailReader, formatClock, parseStepTime, parseWorkflowFront, roundStepKey, stepConditionText, whenHolds } = require("./front.js");
const { stepHelpersView } = require("./helpers-used.js");
const { checklistFindingsOf, compactRoundSummary, compactVerdictObj, findingsOf } = require("./findings.js");
const { fixReportOf } = require("./fix-report.js");
const { readFrozenWorkflow } = require("./frozen.js");
const { isWorkflowSuperseded, workRunStep } = require("./rounds.js");
const { mainResultStepOf, resultStep, resultStepsOf, reviewSummaryOf } = require("./result.js");

function stateForHeader(doc, header, { service = null, project = null, slug = "", workflows = null, readDetail = null, rules = null, detailCache = null, heldByStepId = null, presetsList = null } = {}) {
  if (!header) return null;

  const wfStore = workflows || service?.workflows || null;
  const effRules = rules || wfStore?.getRules?.() || Workflows.DEFAULT_RULES;
  const detailOfWork = readDetail || (service && project && slug ? defaultDetailReader(service, project, slug) : () => null);
  const getDetail = w => {
    if (detailCache) {
      if (!detailCache.has(w.id)) detailCache.set(w.id, detailOfWork(w));
      return detailCache.get(w.id);
    }
    return detailOfWork(w);
  };
  const presets = presetsList || service?.presets?.list?.()?.presets || [];

  const works = (doc.steps || []).filter(F.AGENT_LIKE);
  const worksByStep = new Map();
  const allWorksByStep = new Map();
  const worksByRoundStep = new Map();
  const allWorksByRoundStep = new Map();
  const detailByWorkId = new Map();
  const verdicts = new Map();
  const verdictsByRoundStep = new Map();
  const runEntries = [];
  const runWorkIds = new Set();
  const runAskNames = new Set();
  const headerGen = header.gen || 1;
  let worksCount = 0;

  for (const w of works) {
    const det = getDetail(w);
    if (det) detailByWorkId.set(w.id, det);
    const info = workRunStep(doc, w, det, getDetail);
    const { stepId, runNum, round, gen } = info;
    if (!stepId || runNum !== header.run) continue;
    if (gen !== headerGen && headerGen > 1) continue;
    if (header.historical && w.off === "discarded") continue;

    if (!w.off) worksCount += 1;
    if (!allWorksByStep.has(stepId)) allWorksByStep.set(stepId, []);
    allWorksByStep.get(stepId).push(w);
    if (w.off !== "discarded") worksByStep.set(stepId, w);

    const rk = roundStepKey(stepId, round);
    if (!allWorksByRoundStep.has(rk)) allWorksByRoundStep.set(rk, []);
    allWorksByRoundStep.get(rk).push(w);
    if (w.off !== "discarded") worksByRoundStep.set(rk, w);
    runEntries.push({ w, det, stepId, rk });

    const detWfId = String(det?.front?.["workflow id"] || "").trim().toLowerCase();
    if (detWfId && detWfId !== "none") runWorkIds.add(detWfId);
    for (const a of F.asksFor(doc.steps, w)) {
      const m = /^Workflow "([^"]+)":/.exec(String(a.text || "").trim());
      if (m) runAskNames.add(m[1].trim().toLowerCase());
    }
  }

  let wfRec = wfStore?.get?.(header.id) || null;
  const rawFrozenWf = service && project && slug ? readFrozenWorkflow(service, project, slug, header.run) : null;
  const frozenMatches = Boolean(rawFrozenWf && (!header.id || String(rawFrozenWf.id || "").trim() === String(header.id).trim()));
  // Prefer frozen wf-run-<n>.md for active/historical v2 runs (or when catalog entry exists); fall back to live catalog for legacy runs.
  let wf = (frozenMatches && (rawFrozenWf.format >= 2 || wfRec || header.historical))
    ? rawFrozenWf
    : (wfRec?.workflow || null);
  let effectiveId = header.id;
  // If a prior run already executed steps under a frozen wf-run-<n>.md whose id disagrees with a stale header id
  // (e.g. Step 1 guessed one workflow and Step 2+ ran under the frozen workflow), adopt the frozen workflow ONLY
  // when Works/Asks in this run attest to it AND it matches strictly more recorded steps than the header's workflow.
  if (!frozenMatches && rawFrozenWf && worksByStep.size > 0) {
    const frozenId = String(rawFrozenWf.id || "").trim().toLowerCase();
    const frozenName = String(rawFrozenWf.name || "").trim().toLowerCase();
    const attested = Boolean((frozenId && runWorkIds.has(frozenId)) || (frozenName && runAskNames.has(frozenName)));
    if (attested) {
      const countStepHits = def => {
        if (!def?.steps?.length) return 0;
        const ids = new Set(def.steps.map(s => s.id));
        let hits = 0;
        for (const sid of worksByStep.keys()) if (ids.has(sid)) hits += 1;
        return hits;
      };
      if (countStepHits(rawFrozenWf) > countStepHits(wf)) {
        wf = rawFrozenWf;
        effectiveId = rawFrozenWf.id || header.id;
        wfRec = wfStore?.get?.(effectiveId) || wfRec;
      }
    }
  }

  for (const { w, det, stepId, rk } of runEntries) {
    // Collect verdict if this step has review/checklist front matter or is a checking step that finished.
    const wfStepDef = wf?.steps?.find(s => s.id === stepId);
    const isChecklist = wfStepDef?.verdict === "checklist" || Boolean(det?.front?.["workflow checks"]);
    if (isChecklist) {
      const parsedChecks = WorkflowVerdict.parseChecksFront(det?.front?.["workflow checks"], det?.front?.["workflow blocked"]);
      if (parsedChecks) {
        verdicts.set(stepId, parsedChecks);
        verdictsByRoundStep.set(rk, parsedChecks);
      } else if (wfStepDef?.isChecking && w.done && !w.off && det?.resultText) {
        const v = WorkflowVerdict.checklistVerdictOf(det.resultText);
        verdicts.set(stepId, v);
        verdictsByRoundStep.set(rk, v);
      }
    } else {
      const parsedFrontVerdict = Workflows.parseVerdictFront(det?.front?.review);
      if (parsedFrontVerdict) {
        verdicts.set(stepId, parsedFrontVerdict);
        verdictsByRoundStep.set(rk, parsedFrontVerdict);
      } else if (wfStepDef?.isChecking && w.done && !w.off && det?.resultText) {
        const v = wf?.format >= 2
          ? WorkflowVerdict.parseReviewVerdict(det.resultText, { mode:"severity" })
          : Workflows.reviewVerdictOf(det.resultText);
        verdicts.set(stepId, v);
        verdictsByRoundStep.set(rk, v);
      }
    }
  }

  // First Work on the Line (for `model: same` and candidate fallback).
  const firstRunWork = works.find(w => {
    if (header.historical && w.off === "discarded") return false;
    const det = detailByWorkId.get(w.id);
    return workRunStep(doc, w, det, getDetail).runNum === header.run;
  }) || works[0] || null;
  const firstDet = firstRunWork ? (detailByWorkId.get(firstRunWork.id) || getDetail(firstRunWork)) : null;
  const firstAgent = firstRunWork?.who || (doc.front.who || "").replace(/^@/, "") || "";
  const firstPresetId = String(
    (service && project && slug && firstRunWork ? service.stepPresets?.get(`${service.key(project, slug)}:${firstRunWork.id}`) : "")
    || firstDet?.front?.["saved agent id"]
    || ""
  );

  const superseded = !header.historical && (header.state === "running" || header.state === "waiting" || header.state === "paused") && isWorkflowSuperseded(doc, allWorksByStep);
  const supersededFinal = superseded
    ? ([...worksByStep.values()].some(w => w && w.off) ? "stopped" : "done")
    : header.state;
  const effState = supersededFinal;

  const skipSet = new Set(header.skip);
  // If a historical/completed workflow's definition was later deleted, synthesize step defs from the Works that actually ran
  // so its step ledger and main result stay intact.
  const fallbackSteps = (header.historical || effState === "done" || effState === "stopped") && !wf && worksByStep.size
    ? [...worksByStep.entries()].map(([sid, w]) => {
        const det = detailByWorkId.get(w.id);
        const isChecking = Boolean(verdicts.has(sid) || det?.front?.review || det?.front?.["workflow step checking"] === "yes" || sid === "review");
        const pretty = sid.replace(/[-_]+/g, " ").replace(/^\w/, c => c.toUpperCase());
        return { id:sid, name:pretty, type:isChecking ? "review" : "normal", isChecking, optional:false, when:{ kind:"always" } };
      })
    : null;
  const stepDefs = wf?.steps || fallbackSteps || [];
  let reachedAskStop = false;
  let waitingAssigned = false;
  let heldMap = heldByStepId;
  if (!heldMap) {
    heldMap = new Map();
    if (service && project && slug && typeof service.heldWorks === "function") {
      for (const r of service.heldWorks(project, slug)) {
        if (r?.stepId) heldMap.set(r.stepId, r);
      }
    }
  }

  // A Task marked Not started or Stopped with no live run (e.g. after a crash or restart) is not working,
  // even if its workflow header still says running and its step Work was never closed.
  const runKey = service && project && slug && typeof service.key === "function" ? service.key(project, slug) : "";
  const hasLiveRun = Boolean(heldMap.size || (runKey && (service.runs?.has?.(runKey) || service.live?.get?.(runKey)?.size)));
  const frontStatus = String(doc.front?.status || "").trim().toLowerCase();
  const lineIdle = !header.historical && !hasLiveRun && (frontStatus === "not-started" || frontStatus === "stopped");

  function timingOf(w) {
    const det = detailByWorkId.get(w.id);
    const liveStartedAt = Number(heldMap.get(w.id)?.started);
    const startedAt = parseStepTime(det?.front?.["workflow step started at"] || det?.front?.["started at"], det?.front?.started)
      || (liveStartedAt > 0 ? liveStartedAt : null);
    const ended = w.done || w.off;
    const rawEnd = ended ? parseStepTime(det?.front?.["workflow step ended at"] || det?.front?.["ended at"], det?.front?.ended) : 0;
    const took = ended && startedAt && !rawEnd ? /^(\d+)\s*min/.exec(String(det?.front?.took || w.took || "")) : null;
    const endedAt = rawEnd ? Math.max(startedAt || 0, rawEnd) : took ? startedAt + Number(took[1]) * 60000 : null;
    return { startedAt, endedAt, durationMs:startedAt && endedAt ? endedAt - startedAt : null };
  }

  const foundBy = new Map();
  const steps = stepDefs.map((s, idx) => {
    const w = worksByStep.get(s.id) || null;
    const det = w ? detailByWorkId.get(w.id) : null;
    const cond = stepConditionText(s, stepDefs);
    const metaBase = {
      type:s.type || "normal",
      isChecking:Boolean(s.isChecking),
      optional:Boolean(s.optional),
      cond,
      // The checking step this one fixes, for a helper's findings to say where they went.
      ...(s.when?.step && s.when.kind !== "always" && s.when.kind !== "invalid" ? { fixes:s.when.step, fixesOn:s.when.kind } : {}),
    };
    const helperView = stepHelpersView(wfStore, wfRec, s, det);
    const verdictOf = s.isChecking && w && w.done && !w.off ? verdicts.get(s.id) : null;
    const verdictObj = compactVerdictObj(verdictOf);
    const findingsList = s.isChecking && verdictObj
      ? (verdictObj.kind === "checklist"
          ? checklistFindingsOf(det?.resultText, helperView?.opinions || [], verdictObj)
          : findingsOf(det?.resultText, helperView?.opinions || []))
      : null;
    const reviewPart = verdictObj ? { review:{ verdict:verdictObj, findings:findingsList || [] } } : {};
    if (findingsList) foundBy.set(s.id, findingsList);
    // Which of them the fix step says it declined, and why.
    const fixReport = metaBase.fixes && w?.done && !w.off ? fixReportOf(det?.resultText, foundBy.get(metaBase.fixes), metaBase.fixesOn) : null;
    const helpersPart = helperView
      ? { helpers:{ ...helperView, ...(verdictObj ? { verdict:verdictObj, findings:findingsList || [] } : {}) } }
      : {};
    const loopRound = s.loopId
      ? ((header.loop === s.loopId ? header.round : 0) || Math.max(1, ...[...worksByRoundStep.keys()].filter(k => k.startsWith(`${s.id}@`)).map(k => Number(k.split("@")[1]) || 1), 1))
      : 0;
    const loopMaxRounds = s.loopId
      ? (s.loopMaxRounds || 3) + (header.loop === s.loopId ? header.budgetExtra : 0)
      : 0;
    const loopPart = s.loopId ? {
      loopId:s.loopId,
      loopName:s.loopName || "",
      loopRound,
      loopMaxRounds,
      round:loopRound,
      maxRounds:loopMaxRounds,
    } : {};
    Object.assign(metaBase, reviewPart, helpersPart, loopPart, fixReport ? { fixReport } : {});
    const agentDisplay = w
      ? (det?.front?.["ran with"] || det?.front?.["saved agent"] || (() => {
          const pid = det?.front?.["saved agent id"];
          const pr = pid ? presets.find(p => p.id === pid) : null;
          return pr?.name || w.who || "";
        })())
      : "";
    const agentId = w?.who || "";

    if (w) {
      const timing = timingOf(w);
      const attempts = allWorksByStep.get(s.id);
      if (attempts?.length > 1) {
        metaBase.attempts = attempts.map(attempt => ({
          workId:attempt.id,
          state:attempt.off ? "stopped" : attempt.done ? "done" : "running",
          ...timingOf(attempt),
        }));
      }

      if (w.done && !w.off) {
        if (s.then === "ask") reachedAskStop = true;
        return { id:s.id, name:s.name, state:"done", why:"", workId:w.id, agent:agentDisplay, agentId, ...metaBase, ...timing };
      }
      if (effState === "waiting" && !waitingAssigned && w.off === "stopped") {
        waitingAssigned = true;
        const clock = formatClock(header.retryAt);
        return { id:s.id, name:s.name, state:"waiting", why:clock ? `Waiting until about ${clock}` : "Waiting for an available model", workId:w.id, agent:agentDisplay, agentId, ...metaBase, ...timing };
      }
      if (w.off || effState === "stopped") {
        const why = det?.front?.["stop why"] === "limit"
          ? "Stopped: hit its usage limit"
          : w.off === "stopped" ? "Stopped by you" : "Did not finish";
        return { id:s.id, name:s.name, state:"stopped", why, workId:w.id, agent:agentDisplay, agentId, ...metaBase, ...timing };
      }
      if (lineIdle) {
        return { id:s.id, name:s.name, state:"stopped", why:frontStatus === "not-started" ? "Not started" : "Did not finish", idle:true, workId:w.id, agent:agentDisplay, agentId, ...metaBase, ...timing };
      }
      return { id:s.id, name:s.name, state:"running", why:"", workId:w.id, agent:agentDisplay, agentId, ...metaBase, ...timing };
    }

    const emptyTiming = { startedAt:null, endedAt:null, durationMs:null };

    // No Work yet for this step.
    if ((s.optional || s.type === "grill") && skipSet.has(s.id)) {
      const why = s.type === "grill" && !s.optional ? "Request already clear" : "Skipped";
      return { id:s.id, name:s.name, state:"skipped", why, workId:"", agent:"", agentId:"", ...metaBase, ...emptyTiming };
    }
    if (effRules.reviewSteps === false && (s.isChecking || s.when.kind !== "always")) {
      return { id:s.id, name:s.name, state:"skipped", why:"Reviews are turned off", workId:"", agent:"", agentId:"", ...metaBase, ...emptyTiming };
    }
    if (reachedAskStop) {
      return { id:s.id, name:s.name, state:"skipped", why:"Waiting for you to ask", workId:"", agent:"", agentId:"", ...metaBase, ...emptyTiming };
    }
    if (s.when.kind !== "always") {
      const targetWork = worksByStep.get(s.when.step);
      const targetDone = Boolean(targetWork && targetWork.done && !targetWork.off);
      if (targetDone || verdicts.has(s.when.step) || effState === "done") {
        if (!whenHolds(s, verdicts, effRules)) {
          const v = verdicts.get(s.when.step);
          let why = "Not needed: the review found nothing serious";
          if (effRules.autoFix === "off") why = "Automatic fix is turned off";
          else if (v?.na) why = "Not needed: review was not applicable";
          else if (v?.unknown) why = "Review verdict could not be read";
          else if (effRules.autoFix === "p0" && v && v.p0 === 0 && v.p1 > 0) why = "Not needed: no P0 findings";
          return { id:s.id, name:s.name, state:"skipped", why, workId:"", agent:"", agentId:"", ...metaBase, ...emptyTiming };
        }
      }
    }
    if (effState === "done" || effState === "stopped") {
      return { id:s.id, name:s.name, state:"skipped", why:effState === "stopped" ? "Workflow stopped" : "Not run", workId:"", agent:"", agentId:"", ...metaBase, ...emptyTiming };
    }
    if (effState === "waiting" && !waitingAssigned) {
      waitingAssigned = true;
      const clock = formatClock(header.retryAt);
      return { id:s.id, name:s.name, state:"waiting", why:clock ? `Waiting until about ${clock}` : "Waiting for an available model", workId:"", agent:"", agentId:"", ...metaBase, ...emptyTiming };
    }
    return { id:s.id, name:s.name, state:"next", why:"", workId:"", agent:"", agentId:"", ...metaBase, ...emptyTiming };
  });

  const startedTimes = steps.map(st => st.startedAt).filter(t => Number.isFinite(t) && t > 0);
  const endedTimes = steps.map(st => st.endedAt).filter(t => Number.isFinite(t) && t > 0);
  const runStartedAt = startedTimes.length ? Math.min(...startedTimes) : null;
  const runEndedAt = (effState === "done" || effState === "stopped") && endedTimes.length ? Math.max(...endedTimes) : null;
  const summedDur = steps.reduce((acc, st) => acc + (Number.isFinite(st.durationMs) && st.durationMs >= 0 ? st.durationMs : 0), 0);
  const hasAnyDur = steps.some(st => Number.isFinite(st.durationMs) && st.durationMs >= 0);
  const totalDurationMs = (effState === "done" || effState === "stopped")
    ? (hasAnyDur ? summedDur : (runStartedAt && runEndedAt && runEndedAt >= runStartedAt ? runEndedAt - runStartedAt : null))
    : null;
  const canChange = Boolean(
    !header.historical
    && effState === "running"
    && effRules.allowChange !== false
    && steps.length > 0
    && (steps[0].state === "running" || steps[0].idle)
    && !steps.slice(1).some(st => st.workId)
  );

  // Derive loopState and structured blocks for UI rendering.
  const loopBlocks = (wf?.blocks || []).filter(b => b.kind === "loop");
  let loopState = null;
  if (loopBlocks.length) {
    const activeBlk = (header.loop ? loopBlocks.find(b => b.id === header.loop) : null)
      || loopBlocks.find(b => b.steps.some(st => worksByStep.has(st.id)))
      || null;
    if (activeBlk) {
      let maxSeenRound = header.loop === activeBlk.id ? header.round : 0;
      for (const st of activeBlk.steps) {
        for (const k of worksByRoundStep.keys()) {
          if (k.startsWith(`${st.id}@`)) {
            const r = Number(k.split("@")[1]) || 1;
            if (r > maxSeenRound) maxSeenRound = r;
          }
        }
      }
      const rounds = [];
      for (let r = 1; r <= Math.max(1, maxSeenRound || 1); r++) {
        const rSteps = activeBlk.steps.map(st => {
          const rk = roundStepKey(st.id, r);
          const rw = worksByRoundStep.get(rk) || null;
          const rdet = rw ? detailByWorkId.get(rw.id) : null;
          const rv = verdictsByRoundStep.get(rk) || null;
          const rVerdict = rw && rw.done && !rw.off ? compactVerdictObj(rv) : null;
          const rFindings = st.isChecking && rVerdict
            ? (rVerdict.kind === "checklist"
                ? checklistFindingsOf(rdet?.resultText, [], rVerdict)
                : findingsOf(rdet?.resultText, []))
            : [];
          const summary = !st.isChecking && rw && rw.done && !rw.off
            ? compactRoundSummary(rdet?.resultText || rw.out || "")
            : "";
          const state = !rw ? "next" : rw.off ? "stopped" : rw.done ? "done" : "running";
          return {
            id:st.id,
            name:st.name || st.id,
            workId:rw?.id || "",
            state,
            isChecking:Boolean(st.isChecking),
            ...(summary ? { summary } : {}),
            ...(rVerdict ? { verdict:rVerdict } : {}),
            ...(rFindings.length ? { findings:rFindings } : {}),
          };
        }).filter(x => x.workId || x.verdict);
        if (rSteps.length) rounds.push({ round:r, steps:rSteps });
      }
      loopState = {
        id:activeBlk.id,
        name:activeBlk.name,
        round:Math.max(1, maxSeenRound || 1),
        maxRounds:(activeBlk.maxRounds || 3) + (header.loop === activeBlk.id ? header.budgetExtra : 0),
        until:activeBlk.until?.raw || "",
        onLimit:activeBlk.onLimit || "pause",
        paused:effState === "paused",
        pauseReason:effState === "paused" ? (header.note || doc.front.why || "Paused") : "",
        ...(rounds.length ? { rounds } : {}),
      };
    }
  }
  // An orphaned terminal workflow header with zero remaining Works (e.g. after all its Works were deleted)
  // has nothing left to display or act on; drop it so it never leaves an undeletable all-Skipped card.
  if (worksByStep.size === 0 && (effState === "stopped" || effState === "done")) {
    return null;
  }
  const blocksView = (wf?.blocks || []).map(blk => {
    if (blk.kind === "loop") {
      const blkSteps = blk.steps.map(st => steps.find(x => x.id === st.id)).filter(Boolean);
      const maxSeen = Math.max(
        header.loop === blk.id ? header.round : 0,
        ...blkSteps.map(x => x.loopRound || 0),
        1
      );
      return {
        kind:"loop",
        id:blk.id,
        name:blk.name,
        round:maxSeen,
        maxRounds:(blk.maxRounds || 3) + (header.loop === blk.id ? header.budgetExtra : 0),
        until:blk.until?.raw || "",
        onLimit:blk.onLimit || "pause",
        stepIds:blk.steps.map(s => s.id),
      };
    }
    return { kind:"step", stepId:blk.step?.id || "" };
  });

  const stalledReason = (!header.historical && effState === "running" && service && project && slug)
    ? String(
        service.projectIndex?.getContract?.(project.id, slug, header.run)?.stalledReason
        || WorkflowContract.readContractFromDisk(service, project, slug, header.run)?.stalledReason
        || ""
      ).trim()
    : "";

  const runState = {
    id:effectiveId,
    format:wf?.format || 1,
    version:header.version || wf?.version || "",
    name:wf?.name || header.fallbackName || effectiveId,
    description:wf?.description || "",
    run:header.run,
    gen:headerGen,
    state:effState,
    superseded:Boolean(superseded),
    ...(header.historical ? { historical:true } : {}),
    ...(stalledReason ? { stalledReason } : {}),
    retryAt:header.retryAt || 0,
    skip:header.skip,
    stopAfterCurrent:header.stopAfterCurrent,
    loop:header.loop || "",
    round:header.round || 1,
    budgetExtra:header.budgetExtra || 0,
    note:header.note || "",
    loopState,
    blocks:blocksView,
    startedAt:runStartedAt,
    endedAt:runEndedAt,
    totalDurationMs,
    canChange,
    step1WorkId:steps[0]?.workId || "",
    workflow:wf,
    workflowRecord:wfRec,
    ...(fallbackSteps ? { fallbackSteps } : {}),
    worksByStep,
    allWorksByStep,
    worksByRoundStep,
    allWorksByRoundStep,
    detailByWorkId,
    verdicts,
    verdictsByRoundStep,
    steps,
    worksCount,
    firstAgent,
    firstPresetId,
  };

  runState.resultSteps = resultStepsOf(doc, runState);
  const mainStep = mainResultStepOf(doc, runState);
  runState.mainResultStepId = mainStep?.workId || "";
  const resStep = resultStep(doc, runState);
  runState.resultStepId = resStep?.id || "";
  runState.reviewSummary = reviewSummaryOf(runState, { presetsList:presets });
  return runState;
}
// Spec 3.2: rebuild workflow run state solely from Line Markdown & Work detail files.
function stateOf(doc, opts = {}) {
  const header = parseWorkflowFront(doc?.front);
  if (!header) return null;
  return stateForHeader(doc, header, opts);
}
// Rebuild every workflow run on a Line (past and current) so later workflows or clearing to "none" never alter earlier workflow outputs.
function allStatesOf(doc, opts = {}) {
  if (!doc) return [];
  const { service = null, project = null, slug = "", workflows = null, readDetail = null, rules = null } = opts;
  const wfStore = workflows || service?.workflows || null;
  const detailOfWork = readDetail || (service && project && slug ? defaultDetailReader(service, project, slug) : () => null);
  const detailCache = new Map();
  const getDetail = w => {
    if (!detailCache.has(w.id)) detailCache.set(w.id, detailOfWork(w));
    return detailCache.get(w.id);
  };
  const header = parseWorkflowFront(doc?.front);
  const works = (doc.steps || []).filter(F.AGENT_LIKE);
  const runMap = new Map();
  for (const w of works) {
    const det = getDetail(w);
    const { stepId, runNum } = workRunStep(doc, w, det, getDetail);
    if (!stepId || !runNum) continue;
    let entry = runMap.get(runNum);
    if (!entry) {
      entry = { steps:new Map(), ids:new Set(), skips:new Set(), askNames:new Set() };
      runMap.set(runNum, entry);
    }
    if (w.off !== "discarded") entry.steps.set(stepId, { w, det });
    const rawId = String(det?.front?.["workflow id"] || "").trim().toLowerCase();
    if (rawId && rawId !== "none") entry.ids.add(rawId);
    const marker = det?.front?.["workflow marker"] ? Workflows.markerOf(det.front["workflow marker"]) : null;
    if (marker?.id && marker.id !== "none") entry.ids.add(marker.id);
    if (marker?.skip?.length) for (const sk of marker.skip) entry.skips.add(sk);
    const pick = String(det?.front?.["workflow pick"] || "").trim().toLowerCase();
    if (pick && pick !== "none") entry.ids.add(pick);
    const apWf = String(det?.front?.["autopilot workflow"] || "").trim().toLowerCase();
    if (apWf && apWf !== "none") entry.ids.add(apWf);
    for (const a of F.asksFor(doc.steps, w)) {
      if (a.workflowPick && a.workflowPick !== "none") entry.ids.add(a.workflowPick);
      const m = /^Workflow "([^"]+)":/.exec(String(a.text || "").trim());
      if (m) entry.askNames.add(m[1]);
    }
  }

  const runNums = new Set(runMap.keys());
  if (header?.run) runNums.add(header.run);
  if (!runNums.size) return [];

  const heldByStepId = new Map();
  if (service && project && slug && typeof service.heldWorks === "function") {
    for (const r of service.heldWorks(project, slug)) {
      if (r?.stepId) heldByStepId.set(r.stepId, r);
    }
  }
  const presetsList = service?.presets?.list?.()?.presets || [];
  let allWfRecs;
  const shared = { service, project, slug, workflows:wfStore, readDetail:detailOfWork, rules, detailCache, heldByStepId, presetsList };
  const out = [];

  for (const runNum of [...runNums].sort((a, b) => a - b)) {
    if (header && runNum === header.run) {
      const cur = stateForHeader(doc, header, shared);
      if (cur) out.push(cur);
      continue;
    }
    const entry = runMap.get(runNum);
    if (!entry || !entry.steps.size) continue;
    const askNames = [...entry.askNames];
    const loweredAsks = new Set(askNames.map(n => n.toLowerCase()));
    const rawFrozen = service && project && slug ? readFrozenWorkflow(service, project, slug, runNum) : null;
    const frozenId = String(rawFrozen?.id || "").trim().toLowerCase();
    const frozenName = String(rawFrozen?.name || "").trim().toLowerCase();
    const candidates = [...entry.ids];
    // Only historical runs identified by an Ask's workflow name need the catalog.
    if (loweredAsks.size) allWfRecs ||= wfStore?.listAll?.() || [];
    for (const r of allWfRecs || []) {
      if (r?.workflow?.name && loweredAsks.has(String(r.workflow.name).trim().toLowerCase()) && !candidates.includes(r.id)) {
        candidates.push(r.id);
      }
    }
    let wfId = candidates[0] || "";
    if (candidates.length > 1 || (rawFrozen && frozenId && (candidates.includes(frozenId) || loweredAsks.has(frozenName)))) {
      const stepIds = [...entry.steps.keys()];
      const scoreCandidate = (cid, orderIdx) => {
        const def = (rawFrozen && frozenId === cid) ? rawFrozen : wfStore?.get?.(cid)?.workflow;
        const defIds = new Set((def?.steps || []).map(s => s.id));
        const hits = stepIds.filter(sid => defIds.has(sid)).length;
        const isFrozen = rawFrozen && frozenId === cid ? 1 : 0;
        const matchesAsk = def?.name && loweredAsks.has(String(def.name).trim().toLowerCase()) ? 1 : 0;
        return [hits, isFrozen, matchesAsk, orderIdx];
      };
      let best = null;
      candidates.forEach((cid, idx) => {
        const sc = scoreCandidate(cid, idx);
        if (!best || sc[0] > best.sc[0] || (sc[0] === best.sc[0] && (sc[1] > best.sc[1] || (sc[1] === best.sc[1] && (sc[2] > best.sc[2] || (sc[2] === best.sc[2] && sc[3] > best.sc[3])))))) {
          best = { cid, sc };
        }
      });
      if (best) wfId = best.cid;
    }
    if (!wfId) wfId = "workflow";

    const latestByStep = [...entry.steps.values()].sort((a, b) => (a.w.index || 0) - (b.w.index || 0));
    let recordedFinal = "";
    for (const item of latestByStep) {
      const f = String(item.det?.front?.["workflow final"] || "").trim().toLowerCase();
      if (f === "done" || f === "stopped") recordedFinal = f;
    }
    const histState = recordedFinal || (latestByStep.some(item => item.w.off || !item.w.done) ? "stopped" : "done");
    const histHeader = {
      id:wfId,
      version:"",
      run:runNum,
      state:histState,
      skip:[...entry.skips],
      retryAt:0,
      stopAfterCurrent:false,
      historical:true,
      fallbackName:askNames[0] || "",
    };
    const past = stateForHeader(doc, histHeader, shared);
    if (past) out.push(past);
  }
  return out;
}
// Compact UI payload pushed on Line view (Spec 8 & v2).
function linePayload(runState) {
  if (!runState) return null;
  return {
    id:runState.id,
    format:runState.format || 1,
    name:runState.name,
    description:runState.description || "",
    run:runState.run,
    state:runState.state,
    retryAt:runState.retryAt || null,
    stopAfterCurrent:Boolean(runState.stopAfterCurrent),
    canChange:Boolean(runState.canChange),
    step1WorkId:runState.step1WorkId || "",
    startedAt:runState.startedAt || null,
    endedAt:runState.endedAt || null,
    totalDurationMs:runState.totalDurationMs != null ? runState.totalDurationMs : null,
    resultStepId:runState.resultStepId || "",
    mainResultStepId:runState.mainResultStepId || "",
    resultSteps:runState.resultSteps || [],
    reviewSummary:runState.reviewSummary || null,
    ...(runState.note ? { note:runState.note } : {}),
    ...(runState.stalledReason ? { stalledReason:runState.stalledReason } : {}),
    ...(runState.loopState ? { loopState:runState.loopState } : {}),
    ...(runState.blocks?.length ? { blocks:runState.blocks } : {}),
    steps:runState.steps,
  };
}

module.exports = { stateForHeader, stateOf, allStatesOf, linePayload };
