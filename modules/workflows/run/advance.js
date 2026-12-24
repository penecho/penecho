"use strict";
// From one step to the next.
const F = require("../../projects/format.js");
const Workflows = require("../workflows.js");
const WorkflowVerdict = require("../workflow-verdict.js");
const WorkflowContext = require("../workflow-context.js");
const WorkflowContract = require("../workflow-contract.js");
const { hasDirectCanvasAsk } = require("./words.js");
const { defaultDetailReader, formatClock, handedOver, parseWorkflowFront, roundStepKey, untilHolds, whenHolds, writeWorkFront } = require("./front.js");
const { freezeWorkflowDefinition } = require("./frozen.js");
const { maxWorkflowRun } = require("./rounds.js");
const { clearRetryTimer } = require("./timer.js");
const { isBlockedCanvasStep, isBlockedCanvasWorkflowRun, isCanvasStep, isEnabledForLine, isManualWorkflowAllowed, manualStep1, manualWorkflowPick } = require("./picks.js");
const { stateOf } = require("./state.js");
const { agentFor, step1Preset } = require("./agents.js");
const { scheduleRetryTimer } = require("./waiting.js");
const { finalizeRun, pauseRun, settleSuperseded } = require("./finish.js");
const { seedStep1 } = require("./change.js");

// Spec 3.3: called after every Work ends (where challengeDue is called).
// Returns true if workflow took action (started next step, or entered waiting state), false if Line can finish.
async function due(service, project, slug, doc) {
  if (!service.workflows) return false;
  const key = service.key(project, slug);
  if (service.workflowHandovers?.has(key)) return true;
  const rules = service.workflows.getRules();

  // If an earlier workflow run was superseded by a newer standalone Ask + Work, settle it without
  // spuriously launching its abandoned steps, then fall through to inspect the latest Work's marker.
  doc = settleSuperseded(service, project, slug, doc);
  let header = parseWorkflowFront(doc.front);

  // Case A: No active workflow run -> check if the latest finished Work emitted a workflow marker.
  if (!header || header.state === "done" || header.state === "stopped") {
    if (!isEnabledForLine(service, doc)) return false;
    if (doc.front["orchestrated by"] || doc.front["orchestrated by slug"]) return false;

    const works = doc.steps.filter(F.AGENT_LIKE);
    const latest = works.findLast(w => w.done && !w.off && (hasDirectCanvasAsk(doc.steps, w) || !F.workflowOf(doc.steps, w)) && !F.challengeOf(doc.steps, w));
    if (!latest || isBlockedCanvasStep(service, project, slug, doc, latest)) return false;
    if (service.scheduledSteps?.has(`${key}:${latest.id}`)) return false;

    const detRel = service.stepDetail(project, slug, latest);
    if (!detRel || !service.store.exists(project, detRel)) return false;
    const detText = service.store.readText(project, detRel).text;
    const detFront = F.splitFront(detText).front;
    if (detFront["workflow checked"] === "yes" || detFront["workflow step"]) return false;

    const rawMarker = detFront["workflow marker"] || "";
    const marker = rawMarker ? Workflows.markerOf(rawMarker) : null;
    if (!marker) {
      service.store.writeText(project, detRel, F.setFront(detText, { "workflow checked":"yes" }));
      return false;
    }

    if (marker.id === "none") {
      service.store.writeText(project, detRel, F.setFront(detText, { "workflow checked":"yes" }));
      return false;
    }
    if (isCanvasStep(service, doc, latest) && marker.id !== manualWorkflowPick(doc, latest)) {
      service.store.writeText(project, detRel, F.setFront(detText, { "workflow checked":"yes" }));
      return false;
    }

    const wfRec = service.workflows.get(marker.id);
    if (!wfRec) {
      // Spec 3.2: unknown id adds one line to the Work file.
      const marked = F.setFront(detText, { "workflow checked":"yes" });
      const noteLine = `Chose a workflow that is not here: ${marker.id}`;
      const withNote = marked.includes(noteLine) ? marked : `${marked.trimEnd()}\n\n${noteLine}\n`;
      service.store.writeText(project, detRel, withNote);
      return false;
    }
    if (!wfRec.valid || !wfRec.enabled || !wfRec.workflow || !isManualWorkflowAllowed(service, project, slug, doc, latest, wfRec)) {
      service.store.writeText(project, detRel, F.setFront(detText, { "workflow checked":"yes" }));
      return false;
    }

    const wf = wfRec.workflow;
    const nextRun = maxWorkflowRun(doc, defaultDetailReader(service, project, slug)) + 1;
    freezeWorkflowDefinition(service, project, slug, nextRun, wfRec);
    const validSkips = marker.skip.filter(sid => wf.steps.some(s => s.id === sid && s.optional));
    const step1 = wf.steps[0];
    const isCoord = Boolean(F.isAutopilotLine(doc.front) || F.asksFor(doc.steps, latest).some(a => a.orchestrate || a.manualStep1));
    const step1AutoPending = Boolean(step1 && step1.type === "auto" && !isCoord);

    service.store.writeText(project, detRel, F.setFront(detText, {
      "workflow checked":"yes",
      ...(!step1AutoPending && (manualStep1(doc, latest, detFront) || !handedOver(detFront, wf.id)) && step1 ? { "workflow id":wf.id, "workflow step":step1.id, "workflow run":String(nextRun) } : {}),
    }));
    service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), {
      workflow:`${wf.id}@${wf.version}`,
      "workflow run":String(nextRun),
      "workflow state":"running",
      "workflow skip":validSkips.length ? validSkips.join(", ") : null,
      "workflow retry":null,
      "workflow stop":null,
      "workflow loop":null,
      "workflow round":null,
      "workflow panel":null,
      "workflow budget extra":null,
      "workflow note":null,
      "workflow gen":null,
    }));
    doc = F.parseLine(service.readDoc(project, slug));
  }

  // Case B: Active workflow run (running or waiting). Paused stays paused until user clicks Resume / Finish.
  let runState = stateOf(doc, { service, project, slug });
  if (!runState) return false;
  if (runState.state === "paused") {
    if (doc.status !== "waiting") {
      service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), {
        status:"waiting",
        why:runState.note || "Workflow paused",
      }));
      service.sync(project);
    }
    return true;
  }
  if (runState.state !== "running" && runState.state !== "waiting") return false;

  const recordMissingVerdicts = wfDef => {
    if (!wfDef) return;
    const isV2 = wfDef.format >= 2;
    for (const [rk, w] of runState.worksByRoundStep.entries()) {
      if (!w || !w.done || w.off) continue;
      const [sid] = rk.split("@");
      const s = wfDef.steps.find(x => x.id === sid);
      if (!s) continue;
      const rel = service.stepDetail(project, slug, w);
      if (!rel || !service.store.exists(project, rel)) continue;
      const text = service.store.readText(project, rel).text;
      const front = F.splitFront(text).front;
      // Record workflow artifacts for v2 non-checking steps.
      if (isV2 && !s.isChecking && !front["workflow artifacts"]) {
        const det = service.detailOf(project, rel);
        const arts = WorkflowContext.extractArtifacts(text, det.result?.text || w.out || "");
        if (arts.length) {
          writeWorkFront(service, project, rel, { "workflow artifacts":arts.join(", ") });
        }
      }
      if (!s.isChecking) continue;
      const isChecklist = s.verdict === "checklist";
      if (isChecklist) {
        if (!front["workflow checks"]) {
          const det = service.detailOf(project, rel);
          const v = WorkflowVerdict.checklistVerdictOf(det.result?.text || w.out || "");
          service.store.writeText(project, rel, F.setFront(service.store.readText(project, rel).text, {
            "workflow checks":WorkflowVerdict.formatChecksFront(v),
            ...(v.blockedReason ? { "workflow blocked":v.blockedReason } : {}),
          }));
          runState.verdicts.set(s.id, v);
          runState.verdictsByRoundStep.set(rk, v);
        }
      } else if (!front.review) {
        const det = service.detailOf(project, rel);
        const v = isV2
          ? WorkflowVerdict.parseReviewVerdict(det.result?.text || w.out || "", { mode:"severity" })
          : Workflows.reviewVerdictOf(det.result?.text || w.out || "");
        service.store.writeText(project, rel, F.setFront(service.store.readText(project, rel).text, {
          review:Workflows.formatVerdictFront(v),
        }));
        runState.verdicts.set(s.id, v);
        runState.verdictsByRoundStep.set(rk, v);
      }
    }
  };

  // Turning Workflows off mid-run (Settings or Line toggle) stops adding steps.
  if (!isEnabledForLine(service, doc)) {
    recordMissingVerdicts(runState.workflow);
    clearRetryTimer(service, project, slug);
    finalizeRun(service, project, slug, doc, runState, { finalState:"stopped" });
    return false;
  }

  // Unpicked Canvas sidebar requests never advance workflows (including an in-flight run started before this rule or by an older server).
  if (isBlockedCanvasWorkflowRun(service, project, slug, doc, runState)) {
    recordMissingVerdicts(runState.workflow);
    clearRetryTimer(service, project, slug);
    finalizeRun(service, project, slug, doc, runState, { finalState:"done", skipNextButtons:true });
    return false;
  }

  // If waiting on quota retry, check clock.
  if (runState.state === "waiting") {
    const nowFn = typeof service.now === "function" ? service.now : () => Date.now();
    if (runState.retryAt && nowFn() < runState.retryAt) {
      if (doc.status !== "waiting" || !doc.front.why) {
        const clock = formatClock(runState.retryAt);
        const why = doc.front.why
          || doc.front["workflow wait"]
          || (clock ? `Waiting for an available model, back about ${clock}` : "Waiting for an available model");
        service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { status:"waiting", why }));
        service.sync(project);
      }
      scheduleRetryTimer(service, project, slug, runState.retryAt);
      return true;
    }
  }

  // Spec 1.4: workflow removed mid-run -> stop cleanly and keep result so far (v2 runs keep their frozen wf-run-<n>.md).
  if (!runState.workflow || (runState.workflow.format < 2 && !runState.workflowRecord)) {
    finalizeRun(service, project, slug, doc, runState, { finalState:"stopped", reason:"This workflow was removed" });
    return false;
  }

  const wf = runState.workflow;

  // Record review verdicts & artifacts onto finished steps.
  recordMissingVerdicts(wf);

  // User clicked Stop workflow while a step was running.
  if (runState.stopAfterCurrent) {
    finalizeRun(service, project, slug, doc, runState, { finalState:"stopped" });
    return false;
  }

  const isV2Flow = wf.format >= 2 || (wf.blocks || []).some(b => b.kind === "loop" || b.step?.type === "grill");
  const openQuestionsCount = () => {
    try {
      return service.lineQuestionsState(project, slug, doc).allQuestions.filter(q => !q.ticked).length;
    } catch { return 0; }
  };

  let nextStep = null;
  let nextLoop = null;
  let nextRound = 1;
  let stoppedRetryWork = null;
  let malformedRetryFrom = null;
  let lastRunIndex = -1;

  wf.steps.forEach((s, idx) => {
    const w = runState.worksByStep.get(s.id);
    if (w && w.done && !w.off) lastRunIndex = idx;
  });

  if (isV2Flow) {
    const skipSet = new Set(runState.skip);
    const effMaxWorks = wf.maxWorks + (runState.budgetExtra || 0) * 6;
    const roundVerdictsFor = (blk, r) => {
      const m = new Map();
      for (const st of blk.steps) {
        const v = runState.verdictsByRoundStep.get(roundStepKey(st.id, r));
        if (v) m.set(st.id, v);
      }
      return m;
    };
    const expectedCheckedFor = (revStep, r) => {
      const targetId = (revStep.checks || []).at(-1) || "";
      if (!targetId) return "";
      const tw = (revStep.loopId ? runState.worksByRoundStep.get(roundStepKey(targetId, r)) : null)
        || runState.worksByStep.get(targetId);
      return tw && tw.done && !tw.off ? tw.id : "";
    };
    const actualCheckedFor = revWork => {
      if (!revWork) return "";
      const det = runState.detailByWorkId.get(revWork.id);
      return String(det?.front?.["workflow checked work"] || "").trim();
    };
    const malformedRetriesFor = (stepId, r) => {
      const list = runState.allWorksByRoundStep.get(roundStepKey(stepId, r)) || [];
      return list.filter(w => runState.detailByWorkId.get(w.id)?.front?.["workflow malformed retry"] === "yes").length;
    };

    const blocks = Array.isArray(wf.blocks) && wf.blocks.length
      ? wf.blocks
      : wf.steps.map(step => ({ kind:"step", step }));

    outerBlocks:
    for (const blk of blocks) {
      if (blk.kind === "step") {
        const st = blk.step;
        if (!st) continue;
        const w = runState.worksByStep.get(st.id);
        if (w && !w.done && !w.off) return true;
        if (w && w.off === "stopped") {
          nextStep = st;
          stoppedRetryWork = w;
          break;
        }
        if (w && w.done && !w.off) {
          if (st.type === "grill" && openQuestionsCount() > 0) return false;
          if (st.isChecking && wf.format >= 2) {
            const v = runState.verdicts.get(st.id);
            if (v && (v.unknown || v.malformed || v.contradiction)) {
              if (malformedRetriesFor(st.id, 1) < 1) {
                nextStep = st;
                malformedRetryFrom = w;
                break;
              }
              pauseRun(service, project, slug, "Reviewer verdict could not be read");
              return true;
            }
          }
          if (st.then === "ask") {
            finalizeRun(service, project, slug, doc, runState, { finalState:"done" });
            return false;
          }
          continue;
        }
        if ((st.optional || st.type === "grill") && skipSet.has(st.id)) continue;
        if (rules.reviewSteps === false && (st.isChecking || st.when.kind !== "always")) continue;
        if (!whenHolds(st, runState.verdicts, rules)) continue;
        nextStep = st;
        break;
      }

      // Loop container block (`## Loop · <Name>`).
      const effMaxRounds = (blk.maxRounds || 3) + (runState.loop === blk.id ? (runState.budgetExtra || 0) : 0);
      const revStepDef = blk.steps.find(s => s.id === blk.until?.step) || null;
      // Determine highest round touched in this loop.
      let highestRound = runState.loop === blk.id ? (runState.round || 1) : 0;
      for (const st of blk.steps) {
        for (const k of runState.worksByRoundStep.keys()) {
          if (k.startsWith(`${st.id}@`)) {
            const r = Number(k.split("@")[1]) || 1;
            if (r > highestRound) highestRound = r;
          }
        }
      }

      // Check whether this loop already passed its exit gate in an earlier round (using strict checkedWork fence).
      let loopPassed = false;
      for (let r = 1; r <= highestRound; r++) {
        const revW = revStepDef ? runState.worksByRoundStep.get(roundStepKey(revStepDef.id, r)) : null;
        if (!revW || !revW.done || revW.off) continue;
        const exp = expectedCheckedFor(revStepDef, r);
        const act = actualCheckedFor(revW);
        // Check 5 of 6-tuple fence: review checkedWork must match latest non-discarded worker work in round r.
        if (untilHolds(blk.until, roundVerdictsFor(blk, r), { expectedCheckedWork:exp, actualCheckedWork:act || exp })) {
          if (!exp || !act || act === exp) {
            loopPassed = true;
            break;
          }
        }
      }
      if (loopPassed) continue;

      const curRound = Math.max(1, highestRound || 1);
      // Walk steps inside curRound.
      for (const st of blk.steps) {
        const w = runState.worksByRoundStep.get(roundStepKey(st.id, curRound));
        if (w && !w.done && !w.off) return true;
        if (w && w.off === "stopped") {
          nextStep = st;
          nextLoop = blk;
          nextRound = curRound;
          stoppedRetryWork = w;
          break outerBlocks;
        }
        if (w && w.done && !w.off) {
          if (st.type === "grill" && openQuestionsCount() > 0) return false;
          if (st.isChecking) {
            const rv = runState.verdictsByRoundStep.get(roundStepKey(st.id, curRound));
            const exp = expectedCheckedFor(st, curRound);
            const act = actualCheckedFor(w);
            const staleCheckedWork = Boolean(exp && act && act !== exp);
            if (staleCheckedWork || !rv || rv.unknown || rv.malformed || rv.contradiction) {
              if (malformedRetriesFor(st.id, curRound) < 1) {
                nextStep = st;
                nextLoop = blk;
                nextRound = curRound;
                malformedRetryFrom = w;
                break outerBlocks;
              }
              pauseRun(service, project, slug, staleCheckedWork
                ? "Reviewer checked an older worker revision"
                : "Reviewer verdict could not be read", { loopId:blk.id, round:curRound });
              return true;
            }
          }
          continue;
        }
        if ((st.optional || st.type === "grill") && skipSet.has(st.id)) continue;
        if (rules.reviewSteps === false && (st.isChecking || st.when.kind !== "always")) continue;
        if (!whenHolds(st, roundVerdictsFor(blk, curRound), rules)) continue;
        nextStep = st;
        nextLoop = blk;
        nextRound = curRound;
        break outerBlocks;
      }

      // All steps in curRound finished: evaluate loop exit gate / blocked / next round / onLimit!
      const roundVerdicts = roundVerdictsFor(blk, curRound);
      const revW = revStepDef ? runState.worksByRoundStep.get(roundStepKey(revStepDef.id, curRound)) : null;
      const revV = revStepDef ? roundVerdicts.get(revStepDef.id) : null;
      const exp = revStepDef ? expectedCheckedFor(revStepDef, curRound) : "";
      const act = actualCheckedFor(revW);
      if (revW && revW.done && !revW.off && untilHolds(blk.until, roundVerdicts, { expectedCheckedWork:exp, actualCheckedWork:act })) {
        continue; // Loop exited cleanly!
      }
      if (WorkflowVerdict.isBlockedVerdict(revV)) {
        const why = revV?.blockedReason ? `Blocked: ${revV.blockedReason}` : `Loop "${blk.name}" paused: external blocker reported`;
        pauseRun(service, project, slug, why, { loopId:blk.id, round:curRound });
        return true;
      }
      if (curRound < effMaxRounds && runState.worksCount < effMaxWorks) {
        nextStep = blk.steps[0];
        nextLoop = blk;
        nextRound = curRound + 1;
        break outerBlocks;
      }
      // Loop reached max rounds (or run budget) without passing exit gate.
      if (blk.onLimit === "continue") {
        continue;
      }
      if (blk.onLimit === "finish") {
        finalizeRun(service, project, slug, doc, runState, {
          finalState:"done",
          reason:`Loop "${blk.name}" finished at round ${curRound}/${effMaxRounds} with remaining findings`,
        });
        return false;
      }
      pauseRun(
        service,
        project,
        slug,
        `Loop "${blk.name}" paused after ${curRound} of ${effMaxRounds} rounds — run more rounds or finish as-is`,
        { loopId:blk.id, round:curRound }
      );
      return true;
    }

    if (nextStep && !stoppedRetryWork && !malformedRetryFrom && runState.worksCount >= effMaxWorks) {
      if (nextLoop && nextLoop.onLimit === "pause") {
        pauseRun(service, project, slug, `Reached workflow run budget (${effMaxWorks} runs)`, { loopId:nextLoop.id, round:nextRound });
        return true;
      }
      finalizeRun(service, project, slug, doc, runState, { finalState:"done" });
      return false;
    }
  } else {
    // Format 1 linear progression (100% preserved).
    for (const s of wf.steps) {
      const w = runState.worksByStep.get(s.id);
      if (w && w.off === "stopped") {
        nextStep = s;
        stoppedRetryWork = w;
        break;
      }
    }

    if (!stoppedRetryWork && lastRunIndex >= 0 && wf.steps[lastRunIndex].then === "ask") {
      finalizeRun(service, project, slug, doc, runState, { finalState:"done" });
      return false;
    }
    if (runState.worksCount >= wf.maxWorks) {
      finalizeRun(service, project, slug, doc, runState, { finalState:"done" });
      return false;
    }

    if (!nextStep) {
      const skipSet = new Set(runState.skip);
      for (let i = lastRunIndex + 1; i < wf.steps.length; i++) {
        const cand = wf.steps[i];
        if (runState.worksByStep.has(cand.id)) continue; // Never runs twice.
        if (cand.optional && skipSet.has(cand.id)) continue;
        if (rules.reviewSteps === false && (cand.isChecking || cand.when.kind !== "always")) continue;
        if (!whenHolds(cand, runState.verdicts, rules)) continue;
        nextStep = cand;
        break;
      }
    }
  }

  if (!nextStep) {
    finalizeRun(service, project, slug, doc, runState, { finalState:"done" });
    return false;
  }

  // Legacy frozen runs with removed `type: panel` steps stop cleanly without spawning seats.
  if (nextStep.type === "panel") {
    finalizeRun(service, project, slug, doc, runState, { finalState:"stopped", reason:'Step type "panel" is no longer supported' });
    return false;
  }

  // Step 1 on the model the person set for it: the Work that only chose the workflow hands its whole Ask over.
  if (nextStep === wf.steps[0] && !stoppedRetryWork && !malformedRetryFrom) {
    const chooser = doc.steps.filter(F.AGENT_LIKE).findLast(w => w.done && !w.off && !F.workflowOf(doc.steps, w));
    const rel = chooser ? service.stepDetail(project, slug, chooser) : "";
    const front = rel && service.store.exists(project, rel) ? F.splitFront(service.store.readText(project, rel).text).front : null;
    const preset = front && !manualStep1(doc, chooser, front) && handedOver(front, wf.id) ? step1Preset(service, runState.workflowRecord, {}, { project }) : null;
    if (preset) {
      // Read from the file as it is now: the finished Work's answer is already in it.
      const before = F.parseLine(service.readDoc(project, slug)), ids = new Set(before.steps.map(s => s.id));
      service.writeDoc(project, slug, F.setFront(F.updateSteps(service.readDoc(project, slug), steps => {
        const idx = steps.findIndex(x => x.id === chooser.id);
        if (idx < 0) return;
        steps[idx].off = "discarded";
        steps.splice(idx + 1, 0, F.workStep({ kind:"work", who:preset.agent, replaces:chooser.id }));
      }), { status:"working", why:null, finished:null }));
      const nowDoc = F.parseLine(service.readDoc(project, slug));
      const added = nowDoc.steps.findLast(s => F.AGENT_LIKE(s) && !ids.has(s.id));
      if (added) {
        seedStep1(service, project, slug, nowDoc, added, { wf, run:runState.run, gen:runState.gen || 1, preset });
        service.sync(project);
        await service.next(project, slug);
        return true;
      }
    }
  }

  // Pick the agent for nextStep.
  const pick = agentFor(service, project, slug, nextStep, runState, { doc, round:nextRound });
  if (pick.wait) {
    const clock = formatClock(pick.retryAt);
    const why = clock ? `Waiting for ${pick.waitFor}, back about ${clock}` : `Waiting for ${pick.waitFor}`;
    service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), {
      status:"waiting",
      why,
      "workflow state":"waiting",
      "workflow retry":new Date(pick.retryAt).toISOString(),
      "workflow wait":why,
    }));
    WorkflowContract.syncContract(service, project, slug, F.parseLine(service.readDoc(project, slug)), runState, {
      state:"waiting",
      currentStep:nextStep.id,
      currentLoop:nextLoop?.id || "",
      currentRound:nextRound,
      activeWorkId:"",
      nextCheckAt:Number(pick.retryAt) || 0,
    });
    service.sync(project);
    scheduleRetryTimer(service, project, slug, pick.retryAt);
    return true;
  }

  const asAuto = nextStep.type === "auto" && rules.autoSteps !== false && Boolean(service.orchestrator);
  // Pre-stamp orchestrator works: yes before launching an auto step on a regular Task so Subtasks work without 403 NO_PASS.
  if (asAuto && !F.orchestratorHost(doc.front)) {
    service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { [F.ORCH_WORKS]:"yes" }));
  }

  const chosenPreset = pick.preset;
  const who = pick.agent;

  // Determine whether `continues: X` (or `continues: self`) can resume the target conversation on the same agent.
  let continuedWork = null;
  if (!stoppedRetryWork && !malformedRetryFrom && nextStep.continues) {
    const targetWork = nextStep.continues === "self"
      ? (nextRound >= 2 ? runState.worksByRoundStep.get(roundStepKey(nextStep.id, nextRound - 1)) : null)
      : runState.worksByStep.get(nextStep.continues);
    // Another model cannot carry the conversation on, even on the same agent app: the step starts fresh from that Work's file.
    const was = targetWork && service.presets?.get?.(service.stepPresets?.get(`${key}:${targetWork.id}`) || runState.detailByWorkId.get(targetWork.id)?.front?.["saved agent id"] || "");
    const sameModel = !was || !chosenPreset || was.id === chosenPreset.id
      || (String(was.model || "") === String(chosenPreset.model || "") && String(was.effort || "") === String(chosenPreset.effort || ""));
    if (targetWork && targetWork.who === who && sameModel && !pick.insteadOf) {
      continuedWork = targetWork;
    }
  }

  const roundWorks = runState.allWorksByRoundStep.get(roundStepKey(nextStep.id, nextRound)) || [];
  const retryNum = (stoppedRetryWork || malformedRetryFrom) ? (roundWorks.length || 1) : 0;
  const markExtra = (nextLoop || (runState.gen || 1) > 1)
    ? {
        ...(nextLoop ? { loop:nextLoop.id, round:nextRound } : {}),
        ...((runState.gen || 1) > 1 ? { gen:runState.gen } : {}),
      }
    : null;
  const roundLabel = nextLoop ? ` (Round ${nextRound}/${(nextLoop.maxRounds || 3) + (runState.loop === nextLoop.id ? (runState.budgetExtra || 0) : 0)})` : "";
  const ask = F.askStep({
    words:malformedRetryFrom
      ? `Workflow "${wf.name}": ${nextStep.name}${roundLabel} (format retry).`
      : stoppedRetryWork
        ? `Workflow "${wf.name}": ${nextStep.name}${roundLabel} (retry).`
        : `Workflow "${wf.name}": ${nextStep.name}${roundLabel}.`,
    refs:[F.workflowMark(runState.run, nextStep.id, retryNum, markExtra)],
    via:F.WORKFLOW_VIA,
    orchestrate:asAuto,
    taskMode:continuedWork ? "" : "new",
  });

  const likeWork = stoppedRetryWork || malformedRetryFrom || (lastRunIndex >= 0 ? runState.worksByStep.get(wf.steps[lastRunIndex].id) : null);
  const added = service.addStepWork(project, slug, ask, who, likeWork, "work");
  if (!added) return false;

  // Pin preset & seed Work detail front matter.
  if (chosenPreset?.agent === who) {
    service.stepPresets.set(`${key}:${added.id}`, chosenPreset.id);
    service.pinSettings(project, slug, added, null, chosenPreset);
  } else if (continuedWork) {
    service.pinSettings(project, slug, added, continuedWork);
  }

  // For checking steps, record exact checked worker Work ID to enforce the 6-tuple stale-attempt fence.
  let checkedWorkId = "";
  if (nextStep.isChecking && nextStep.checks?.length) {
    const targetId = nextStep.checks.at(-1);
    const tw = (nextLoop ? runState.worksByRoundStep.get(roundStepKey(targetId, nextRound)) : null)
      || runState.worksByStep.get(targetId);
    if (tw && tw.done && !tw.off) checkedWorkId = tw.id;
  }

  const seed = F.detailPath(slug, added.id);
  const nowDoc = F.parseLine(service.readDoc(project, slug));
  const stoppedDet = stoppedRetryWork ? runState.detailByWorkId.get(stoppedRetryWork.id) : null;
  const stoppedWasLimit = Boolean(stoppedRetryWork && stoppedDet?.front?.["stop why"] === "limit");
  const detailFrontPatch = {
    "workflow id":wf.id,
    "workflow step":nextStep.id,
    "agent selection":stoppedRetryWork || malformedRetryFrom ? (stoppedWasLimit ? "limit" : "retry") : pick.selection || "workflow",
    ...(nextStep.role ? { "agent role":nextStep.role } : {}),
    ...(nextStep.isChecking ? { "workflow step checking":"yes" } : {}),
    "workflow run":String(runState.run),
    ...(nextLoop ? { "workflow loop":nextLoop.id, "workflow round":String(nextRound) } : {}),
    ...((runState.gen || 1) > 1 ? { "workflow gen":String(runState.gen) } : {}),
    ...(checkedWorkId ? { "workflow checked work":checkedWorkId } : {}),
    ...(malformedRetryFrom ? { "workflow malformed retry":"yes", "workflow retry from":malformedRetryFrom.id } : {}),
    "workflow step started at":new Date().toISOString(),
    ...(stoppedRetryWork ? (stoppedWasLimit ? { "workflow limit from":stoppedRetryWork.id } : { "workflow retry from":stoppedRetryWork.id }) : {}),
    ...(continuedWork ? { "continued from work":continuedWork.id } : {}),
    ...(pick.ranWith ? { "ran with":pick.ranWith } : {}),
    ...(pick.insteadOf ? { "instead of":pick.insteadOf } : {}),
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
    service.store.writeText(project, seed, F.setFront(initial, detailFrontPatch));
  } else {
    service.store.writeText(project, seed, F.setFront(service.store.readText(project, seed).text, detailFrontPatch));
  }

  service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), {
    "workflow state":"running",
    "workflow retry":null,
    "workflow wait":null,
    ...(nextLoop ? { "workflow loop":nextLoop.id, "workflow round":String(nextRound) } : {}),
  }));
  WorkflowContract.syncContract(service, project, slug, F.parseLine(service.readDoc(project, slug)), runState, {
    state:"running",
    currentStep:nextStep.id,
    currentLoop:nextLoop?.id || "",
    currentRound:nextRound,
    activeWorkId:added.id,
    stalledReason:"",
  });
  await service.next(project, slug);
  return true;
}

module.exports = { due };
