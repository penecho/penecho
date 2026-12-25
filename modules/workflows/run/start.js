"use strict";
// Choosing a workflow for an Ask and starting its first step.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../../projects/format.js");
const Workflows = require("../workflows.js");
const WorkflowContract = require("../workflow-contract.js");
const { CHOOSE_BAD_EFFORT_RE, CHOOSE_GREETING_RE, capGrillPreset, shouldSkipGrill } = require("./words.js");
const { CHOOSE_WAIT_MS, MAX_LIMIT_SWITCHES } = require("./limits.js");
const { defaultDetailReader, parseWorkflowFront } = require("./front.js");
const { freezeWorkflowDefinition } = require("./frozen.js");
const { maxWorkflowRun } = require("./rounds.js");
const { isBlockedCanvasStep, isCanvasStep, isEnabledForLine, isManualWorkflowAllowed, manualStep1 } = require("./picks.js");
const { stateOf } = require("./state.js");
const { step1Preset } = require("./agents.js");
const { choiceOf, seedStep1 } = require("./change.js");
const { due } = require("./advance.js");

// The workflow PenEcho chose for a new request (autopilot.js / runChooseWorkflowStep), or none: this Work is its Step 1, marked as it
// would be once the agent had named it, so the step tracker shows at once. `step.who` is already the model that will do it.
function startChosen(service, project, slug, step, wfRec, preset = null, { skip = [], manual = false, extraFront = null } = {}) {
  const md = service.readDoc(project, slug), doc = F.parseLine(md);
  if (isBlockedCanvasStep(service, project, slug, doc, step)) return 0;
  const wf = wfRec?.workflow || null;
  let run = 0;
  const validSkips = wf && Array.isArray(skip)
    ? [...new Set(skip.map(s => String(s || "").trim().toLowerCase()).filter(sid => wf.steps.slice(1).some(st => st.id === sid && st.optional)))]
    : [];
  if (wf) {
    try { service.workflows.syncActiveForProject(project.docsPath, wf.id); } catch { /* Best effort. */ }
    run = maxWorkflowRun(doc, defaultDetailReader(service, project, slug)) + 1;
    freezeWorkflowDefinition(service, project, slug, run, wfRec);
    service.writeDoc(project, slug, F.setFront(md, {
      workflow:`${wf.id}@${wf.version}`, "workflow run":String(run), "workflow state":"running",
      "workflow skip":validSkips.length ? validSkips.join(", ") : null,
      "workflow retry":null, "workflow wait":null, "workflow stop":null, "workflow cleared":null, "workflow prev":null,
      "workflow loop":null, "workflow round":null, "workflow panel":null, "workflow budget extra":null, "workflow note":null, "workflow gen":null,
    }));
  }
  const now = F.parseLine(service.readDoc(project, slug));
  const current = now.steps.find(s => s.id === step.id);
  const target = current ? { ...current, who:step.who || preset?.agent || current.who } : step;
  seedStep1(service, project, slug, now, target, { wf, run, preset, manual, extraFront });
  if (wf && run > 0) {
    WorkflowContract.syncContract(service, project, slug, now, null, {
      workflowId:wf.id,
      workflowVersion:wf.version,
      run,
      state:"running",
      currentStep:wf.steps?.[0]?.id || "",
      activeWorkId:target?.id || "",
      stopIntent:"",
      stalledReason:"",
    });
  }
  return run;
}
// Dedicated ultra-fast Choose Workflow step: gives the Workflow Chooser ALL workflow & task info in one compact prompt,
// forbids any file reading, directory listing, search, or tool calls, runs in an isolated empty folder with tools disabled
// and low effort, and starts Step 1 (or direct Work on "none") immediately on the right model with zero discarded Works.
async function runChooseWorkflowStep(service, { project, slug, doc, step, held = null, signal = null, isAlive = null } = {}) {
  if (!service?.workflows || typeof service.agents?.chooser !== "function" || !doc || !step || step.kind !== "work") return null;
  if (!isEnabledForLine(service, doc)) return null;
  if (doc.front["orchestrated by"] || doc.front["orchestrated by slug"]) return null;
  const key = service.key(project, slug);
  if (service.scheduledSteps?.has(`${key}:${step.id}`)) return null;
  if (isCanvasStep(service, doc, step) || F.workflowOf(doc.steps, step) || F.challengeOf(doc.steps, step)) return null;

  const clearChoosing = (workflow = "") => {
    if (held?.workflowChoosing) {
      held.workflowChoosing = false;
      service.emitWorkflowSync?.(project, slug, { stepId:step.id, ...(workflow ? { workflow } : {}) });
    }
  };
  const asks = F.asksFor(doc.steps, step);
  if (asks.some(a => a.challenge || a.workflow || a.canvas?.path)) { clearChoosing(); return null; }
  const personPick = String(asks.findLast(a => a.workflowPick)?.workflowPick || "").trim().toLowerCase();
  if (personPick) { clearChoosing(personPick); return null; }

  const existing = stateOf(doc, { service, project, slug });
  if (existing && (existing.state === "running" || existing.state === "waiting" || existing.state === "paused")) { clearChoosing(existing.id || ""); return null; }

  const detRel = F.detailPath(slug, step.id);
  const detFront = service.store.exists(project, detRel) ? F.splitFront(service.store.readText(project, detRel).text).front : {};
  if (detFront["launch id"] || detFront["workflow pick"] || detFront["workflow marker"] || detFront["workflow checked"]) {
    clearChoosing(String(detFront["workflow pick"] || "").trim().toLowerCase());
    return null;
  }

  const eligible = Workflows.eligibleForChooser(
    typeof service.workflows.listAll === "function" ? service.workflows.listAll() : service.workflows.views?.() || []
  );
  if (!eligible.length) { clearChoosing("none"); return null; }

  const alive = () => !signal?.aborted && !held?.stopping && !held?.detaching && !service.closed && !service.closing
    && !(typeof service.ownerLost === "function" && service.ownerLost(held))
    && (typeof isAlive !== "function" || Boolean(isAlive()));
  if (!alive()) return { aborted:true };

  let curAgent = step.who && step.who !== "you" ? step.who : (doc.front.who || "").replace(/^@/, "") || service.chooseAgent?.(project, step.kind) || "";
  if (!curAgent || !service.agents.canChoose?.(curAgent)) return null;
  let curPreset = service.presetFor?.(project, slug, curAgent, step.id) || null;
  const probeCmd = service.agents.chooser(curAgent, curPreset && !curPreset.auto ? { model:curPreset.model || "", effort:curPreset.effort || "" } : {});
  if (!probeCmd) return null;
  if (probeCmd.proxyRun) service.agents.endRun?.(curAgent, probeCmd.proxyRun);

  const Autopilot = require("../autopilot-rules.js");
  const Ask = require("../../agents/ask.js");
  const StopWhy = require("../../projects/stop-why.js");
  const { parseLine, parseDialect, isAntigravityStartFailed, isAntigravityOAuthError, isAntigravityNotFoundError } = require("../../agents/activity.js");

  let manualLock = manualStep1(doc, step, detFront);
  const isAutoRun = Boolean(!manualLock && (detFront.autopilot || Autopilot.appliesTo(service, doc, { orchAsk:asks.some(a => a.orchestrate), explicitAuto:asks.some(a => a.autoPick) })));
  const requestText = asks.map(a => a.text).filter(Boolean).join("\n\n").trim();
  const make = asks.findLast(a => a.make)?.make || null;

  // Deterministic <1 ms skip for greetings and short diagnostic workflow questions even when a model was picked by hand.
  if (requestText && (CHOOSE_GREETING_RE.test(requestText) || Autopilot.diagnosticAsk(requestText))) {
    startChosen(service, project, slug, { ...step, who:curAgent }, null, curPreset, { manual:manualLock });
    if (held) { held.workflowChoosing = false; held.agent = curAgent; held.workflowMarker = choiceOf("none"); }
    service.sync?.(project);
    service.emitWorkflowSync?.(project, slug, { stepId:step.id, workflow:"none" });
    const nextDoc = F.parseLine(service.readDoc(project, slug));
    return { step:{ ...(nextDoc.steps.find(s => s.id === step.id) || step), who:curAgent }, doc:nextDoc, workflow:"none" };
  }

  const attachedFiles = [];
  try {
    for (const a of asks) for (const f of service.askFilePaths?.(project, a) || []) attachedFiles.push(path.basename(String(f)));
  } catch { /* Attachment names are best-effort. */ }

  const rawDocText = service.readDoc(project, slug);
  const prompt = Workflows.choosePrompt({
    workflows:eligible,
    request:requestText,
    project,
    doc,
    rawDocText,
    step,
    make,
    attachedFiles,
  });

  const chooseRoot = path.join(service.directory || os.tmpdir(), "choose-cwd");
  fs.mkdirSync(chooseRoot, { recursive:true });
  const chooseDir = fs.mkdtempSync(path.join(chooseRoot, "run-"));

  const switching = service.workflows.getRules().switchOnLimit !== false;
  const orch = service.orchestrator;
  const guessedKind = orch?.guessKind?.(requestText, { make }) || "plan";
  const guessedScope = orch?.guessScope?.(requestText, guessedKind, { make }) || "standard";
  const tried = new Set();
  let hadFailover = false;
  let replyText = "";
  let chooseSucceeded = false;

  // Never leave a Run stuck on "Choosing a workflow": if the chooser times out or fails for a non-limit reason,
  // clear workflowChoosing immediately, stamp workflow pick: "none", and proceed directly to Work 1.
  const failOpenToDirectWork = () => {
    if (!alive()) return { aborted:true };
    const latestDoc = F.parseLine(service.readDoc(project, slug));
    const latestStep = latestDoc.steps.find(s => s.id === step.id);
    if (!latestStep || latestStep.done) {
      if (held) held.workflowChoosing = false;
      return { aborted:true };
    }
    if (latestDoc.front.workflow || latestDoc.front["workflow cleared"]) {
      if (held) held.workflowChoosing = false;
      service.emitWorkflowSync?.(project, slug, { stepId:step.id, workflow:String(latestDoc.front.workflow || "none") });
      return { step:latestStep, doc:latestDoc, workflow:String(latestDoc.front.workflow || "none") };
    }
    if (curAgent !== latestStep.who) {
      const updatedMd = F.setFront(
        F.updateSteps(service.readDoc(project, slug), steps => {
          const s = steps.find(x => x.id === step.id);
          if (s) s.who = curAgent;
        }),
        { who:`@${curAgent}` }
      );
      service.writeDoc(project, slug, updatedMd);
    }
    const movedStep = { ...latestStep, who:curAgent };
    if (curPreset && curPreset.agent === curAgent) {
      service.stepPresets.set(`${key}:${step.id}`, curPreset.id);
      service.pinSettings(project, slug, movedStep, null, curPreset);
    }
    startChosen(service, project, slug, movedStep, null, curPreset, {
      manual:manualLock,
      extraFront:{
        "workflow chooser":curPreset?.id || curAgent,
        "workflow chooser fallback":"direct",
        ...(hadFailover && tried.size ? { autopilot:"carried", "autopilot tried":[...tried].join(", ") } : {}),
      },
    });
    if (held) {
      held.workflowChoosing = false;
      held.agent = curAgent;
      held.workflowMarker = choiceOf("none");
    }
    service.sync?.(project);
    service.emitWorkflowSync?.(project, slug, { stepId:step.id, workflow:"none" });
    const nextDoc = F.parseLine(service.readDoc(project, slug));
    return {
      step:{ ...(nextDoc.steps.find(s => s.id === step.id) || movedStep), who:curAgent },
      doc:nextDoc,
      workflow:"none",
      fallback:true,
    };
  };

  const totalBudgetMs = Number(service.chooseWorkflowTimeoutMs) > 0 ? Number(service.chooseWorkflowTimeoutMs) : CHOOSE_WAIT_MS;
  const chooseDeadline = Date.now() + totalBudgetMs;
  const remainingWaitMs = () => Math.max(0, chooseDeadline - Date.now());

  try {
    for (let attempt = 0; attempt < MAX_LIMIT_SWITCHES; attempt++) {
      if (!alive()) return { aborted:true };
      const attemptWaitMs = remainingWaitMs();
      if (attemptWaitMs <= 0) return failOpenToDirectWork();
      const presetOpts = curPreset && !curPreset.auto ? { model:curPreset.model || "", effort:curPreset.effort || "" } : {};
      const cmd = service.agents.chooser(curAgent, presetOpts);
      if (!cmd) break;
      if (held) {
        held.workflowChoosing = true;
        held.agent = curAgent;
      }
      const state = {};
      const onLine = (cmd.json || cmd.dialect) && service.conversations?.ignoreSession
        ? line => {
            for (const change of cmd.dialect ? parseDialect(cmd.dialect, line, state) : parseLine(line)) {
              if (change.session) service.conversations.ignoreSession(curAgent, change.session);
            }
          }
        : undefined;
      const earlyExitCheck = text => !StopWhy.isLimitNotice(text) && Boolean(Workflows.parseChooseReply(text, eligible));
      const baseRunOpts = { cwd:chooseDir, env:service.agents.env, signal, earlyExitCheck, ...(onLine ? { onLine } : {}) };

      let errMsg = "";
      let activeCmd = cmd;
      try {
        try {
          replyText = await Ask.runAgent(activeCmd, prompt, { ...baseRunOpts, waitMs:attemptWaitMs });
        } catch (err) {
          if (activeCmd.dialect === "antigravity" && err?.code === "AGENT_FAILED" && !signal?.aborted && (isAntigravityOAuthError(err.message) || isAntigravityStartFailed(err.message) || isAntigravityNotFoundError(err.message))) {
            const retryWaitMs = remainingWaitMs();
            if (retryWaitMs <= 0) throw err;
            replyText = await Ask.runAgent(activeCmd, prompt, { ...baseRunOpts, waitMs:retryWaitMs });
          } else if (err?.code === "AGENT_FAILED" && !signal?.aborted && CHOOSE_BAD_EFFORT_RE.test(String(err?.message || ""))) {
            if (activeCmd.proxyRun) service.agents.endRun?.(curAgent, activeCmd.proxyRun);
            const retryWaitMs = remainingWaitMs();
            if (retryWaitMs <= 0) throw err;
            const retryCmd = service.agents.chooser(curAgent, { ...presetOpts, preserveEffort:true });
            if (!retryCmd) throw err;
            activeCmd = retryCmd;
            replyText = await Ask.runAgent(activeCmd, prompt, { ...baseRunOpts, waitMs:retryWaitMs });
          } else {
            throw err;
          }
        }
      } catch (err) {
        if (!alive() || signal?.aborted || err?.code === "STOPPED") return { aborted:true };
        errMsg = String(err?.message || err || "");
      } finally {
        if (activeCmd?.proxyRun) service.agents.endRun?.(curAgent, activeCmd.proxyRun);
      }

      if (!alive()) return { aborted:true };
      const limitHit = Boolean((errMsg && StopWhy.isLimit(errMsg)) || (!errMsg && StopWhy.isLimitNotice(replyText)));
      if (!errMsg && !limitHit) {
        chooseSucceeded = true;
        break;
      }
      if (!limitHit) {
        return failOpenToDirectWork();
      }

      // Usage limit hit during Choose Workflow: fail over to the next eligible model (dropping manualLock per unified rule §5.0).
      const triedId = curPreset?.id || `auto:${curAgent}`;
      tried.add(triedId);
      const resetsAt = StopWhy.resetsAtOf(errMsg || replyText, Date.now());
      if (curPreset && service.agentQuotas?.recordLimitHit) {
        try { service.agentQuotas.recordLimitHit(curPreset, { resetsAt }); } catch { /* Best effort. */ }
      }
      if (!switching || !orch?.autoPreset) {
        if (held) held.workflowChoosing = false;
        return null;
      }

      manualLock = false;
      hadFailover = true;
      let nextPick = null;
      try {
        nextPick = Autopilot.pickAgent(service, project, {
          text:requestText,
          make,
          category:guessedKind,
          scope:guessedScope,
          exclude:[...tried],
        });
      } catch {
        nextPick = { limited:true, retryAt:resetsAt, name:curPreset?.name || curAgent };
      }
      if (!alive()) return { aborted:true };
      if (nextPick?.limited) {
        if (held) { held.autopilotChoosing = false; held.workflowChoosing = false; held.now = "Starting"; }
        service.writeDoc(project, slug, F.updateSteps(service.readDoc(project, slug), steps => {
          const s = steps.find(x => x.id === step.id);
          if (s) { s.done = true; s.off = "stopped"; }
        }));
        const curDet = service.store.exists(project, detRel)
          ? service.store.readText(project, detRel).text
          : F.initialDetail({ slug, title:doc.title || slug, label:step.label, who:curAgent, started:F.nowLabel(), asks });
        service.store.writeText(project, detRel, F.setFront(curDet, { "autopilot tried":[...tried].join(", ") }));
        if (!Autopilot.enterWait(service, project, slug, { name:nextPick.name || curPreset?.name || curAgent, retryAt:nextPick.retryAt || resetsAt, alive })) {
          return { aborted:true };
        }
        return { waiting:true };
      }
      const nextPreset = nextPick?.id ? service.presets?.get?.(nextPick.id) : null;
      if (!nextPreset || !service.agents.canChoose?.(nextPreset.agent)) return failOpenToDirectWork();
      curPreset = nextPreset;
      curAgent = nextPreset.agent;
      service.stepPresets.set(`${key}:${step.id}`, nextPreset.id);
      service.pinSettings(project, slug, { ...step, who:curAgent }, null, nextPreset);
      service.writeDoc(project, slug, F.updateSteps(service.readDoc(project, slug), steps => {
        const s = steps.find(x => x.id === step.id);
        if (s) s.who = curAgent;
      }));
      if (held) held.agent = curAgent;
      service.sync?.(project);
    }
  } finally {
    try { fs.rmSync(chooseDir, { recursive:true, force:true }); } catch { /* Best effort. */ }
  }

  if (!chooseSucceeded) return failOpenToDirectWork();
  if (!alive()) return { aborted:true };

  // Re-read the Task record in case the person manually changed or cleared the workflow while the chooser was returning.
  const latestDoc = F.parseLine(service.readDoc(project, slug));
  const latestStep = latestDoc.steps.find(s => s.id === step.id);
  if (!latestStep || latestStep.done) return { aborted:true };
  if (latestDoc.front.workflow || latestDoc.front["workflow cleared"]) {
    if (held) held.workflowChoosing = false;
    service.emitWorkflowSync?.(project, slug, { stepId:step.id, workflow:String(latestDoc.front.workflow || "none") });
    return { step:latestStep, doc:latestDoc, workflow:String(latestDoc.front.workflow || "none") };
  }

  const parsed = Workflows.parseChooseReply(replyText, eligible) || { workflow:"none", skip:[], kind:"", scope:"" };
  const wfRec = parsed.workflow && parsed.workflow !== "none" ? service.workflows.get(parsed.workflow) : null;
  const chooserPresetId = curPreset?.id || "";

  let finalPreset = curPreset;
  let finalAgent = curAgent;
  if (wfRec?.valid && wfRec.workflow) {
    if (!manualLock) {
      const s1 = step1Preset(service, wfRec, {}, { project });
      if (s1) {
        finalPreset = s1;
        finalAgent = s1.agent;
      } else if (finalPreset && wfRec.workflow.steps?.[0]?.type === "grill") {
        finalPreset = capGrillPreset(service, wfRec, wfRec.workflow.steps[0], finalPreset);
      }
    }
  } else if (!manualLock && (isAutoRun || hadFailover) && parsed.kind && orch?.autoPreset) {
    try {
      const refinedPick = Autopilot.pickAgent(service, project, {
        text:requestText,
        make,
        category:parsed.kind,
        scope:parsed.scope || guessedScope,
        exclude:[...tried],
      });
      const refinedPreset = refinedPick && !refinedPick.limited && refinedPick.id ? service.presets?.get?.(refinedPick.id) : null;
      if (refinedPreset) {
        finalPreset = refinedPreset;
        finalAgent = refinedPreset.agent;
      }
    } catch { /* Keep current chosen model. */ }
  }

  if (!alive()) return { aborted:true };

  if (finalAgent !== latestStep.who) {
    const updatedMd = F.setFront(
      F.updateSteps(service.readDoc(project, slug), steps => {
        const s = steps.find(x => x.id === step.id);
        if (s) s.who = finalAgent;
      }),
      { who:`@${finalAgent}` }
    );
    service.writeDoc(project, slug, updatedMd);
  }
  const movedStep = { ...latestStep, who:finalAgent };
  if (finalPreset && finalPreset.agent === finalAgent) {
    service.stepPresets.set(`${key}:${step.id}`, finalPreset.id);
    service.pinSettings(project, slug, movedStep, null, finalPreset);
  }

  const effKind = parsed.kind || detFront["autopilot category"] || guessedKind;
  const effDifficulty = parsed.scope === "heavy" ? "hard" : (parsed.scope ? "common" : (detFront["autopilot difficulty"] || "common"));
  const extraFront = {
    "workflow chooser":chooserPresetId || curAgent,
    ...(hadFailover && tried.size ? { autopilot:"carried", "autopilot tried":[...tried].join(", ") } : {}),
    ...((isAutoRun || hadFailover) ? {
      ...(hadFailover ? {} : { autopilot:"chosen" }),
      ...(finalPreset?.id ? { "autopilot model":finalPreset.id } : {}),
      "autopilot category":effKind,
      "autopilot difficulty":effDifficulty,
      "autopilot workflow":wfRec?.valid ? wfRec.id : "none",
    } : {}),
  };

  const startedRun = startChosen(service, project, slug, movedStep, wfRec?.valid ? wfRec : null, finalPreset, {
    skip:parsed.skip,
    manual:manualLock,
    extraFront,
  });

  if ((isAutoRun || hadFailover) && finalPreset && orch?.recordChoice) {
    try {
      orch.recordChoice(project, slug, step.id, {
        kind:effKind,
        scope:effDifficulty === "hard" ? "heavy" : "standard",
        preset:finalPreset,
      });
    } catch { /* Best effort. */ }
  }

  const chosenWorkflowId = wfRec?.valid ? wfRec.id : "none";
  if (held) {
    held.workflowChoosing = false;
    held.agent = finalAgent;
    held.workflowMarker = wfRec?.valid
      ? { id:wfRec.id, skip:parsed.skip || [], raw:`<!-- penecho: workflow="${wfRec.id}" -->`, ...(!manualLock ? { soft:true } : {}) }
      : choiceOf("none");
    if (startedRun > 0) held.workflowRun = startedRun;
  }
  service.sync?.(project);
  service.emitWorkflowSync?.(project, slug, { stepId:step.id, workflow:chosenWorkflowId });

  // If the chosen workflow is format >= 2 and starts with a Grill step whose criteria are already explicit,
  // fast-pass Step 1 Grill immediately in <5 ms with 0 Grill tokens and launch Step 2!
  if (!manualLock && wfRec?.valid && wfRec.workflow?.format >= 2 && wfRec.workflow.steps?.length >= 2 && wfRec.workflow.steps[0]?.type === "grill") {
    const wf = wfRec.workflow;
    const step1 = wf.steps[0];
    const stepAgentPinned = Boolean(wfRec.stepAgents?.[step1.id]?.agent);
    const grillDecision = shouldSkipGrill(service, wf, step1, requestText, {
      hasAttachments:attachedFiles.length > 0,
      stepAgentPinned,
    });
    if (grillDecision.skip && alive()) {
      const mergedSkips = [...new Set([step1.id, ...(parsed.skip || [])])];
      let nextMd = F.updateSteps(service.readDoc(project, slug), steps => {
        const idx = steps.findIndex(x => x.id === step.id);
        if (idx >= 0 && !steps[idx].done) steps.splice(idx, 1);
      });
      nextMd = F.setFront(nextMd, {
        status:"working",
        why:null,
        finished:null,
        "workflow skip":mergedSkips.join(", "),
      });
      service.writeDoc(project, slug, nextMd);
      const afterSkipDoc = F.parseLine(nextMd);
      WorkflowContract.syncContract(service, project, slug, afterSkipDoc, null, {
        workflowId:wf.id,
        workflowVersion:wf.version,
        run:Number(afterSkipDoc.front["workflow run"]) || 1,
        state:"running",
        currentStep:wf.steps?.[1]?.id || "",
        activeWorkId:"",
        stopIntent:"",
        stalledReason:"",
      });
      service.stepPresets?.delete(`${key}:${step.id}`);
      try { service.workSettings?.delete(service.workSettingsKey(project, slug, step.id)); } catch { /* Best effort. */ }
      if (service.store.exists(project, detRel)) {
        try {
          const fullDet = service.store.resolve(project, detRel, { forWrite:true });
          fs.rmSync(fullDet, { force:true });
          service.store.cache?.delete?.(fullDet);
        } catch { /* Best effort. */ }
      }
      service.startingWorks?.delete(`${key}:${step.id}`);
      service.sync?.(project);
      service.emitWorkflowSync?.(project, slug, { stepId:step.id, workflow:wf.id });
      await due(service, project, slug, F.parseLine(service.readDoc(project, slug)));
      service.emitWorkflowSync?.(project, slug, { stepId:step.id, workflow:wf.id });
      return { fastPassed:true, workflow:wf.id };
    }
  }

  const finalDoc = F.parseLine(service.readDoc(project, slug));
  return {
    step:{ ...(finalDoc.steps.find(s => s.id === step.id) || movedStep), who:finalAgent },
    doc:finalDoc,
    workflow:wfRec?.valid ? wfRec.id : "none",
  };
}
// Deterministic <5 ms Grill Fast-Pass: when a known workflow's Step 1 is `type: grill` and the Ask is already clear
// (with all engine-resolved parameters valid), skip Step 1 cleanly with 0 tokens and launch Step 2 immediately.
async function tryFastPassGrill(service, project, slug, doc, step) {
  if (!service?.workflows || !doc || !step || step.kind !== "work" || step.done || step.off) return false;
  if (!isEnabledForLine(service, doc)) return false;
  if (doc.front["orchestrated by"] || doc.front["orchestrated by slug"]) return false;
  if (isBlockedCanvasStep(service, project, slug, doc, step)) return false;
  if (F.workflowOf(doc.steps, step) || F.challengeOf(doc.steps, step)) return false;
  const key = service.key(project, slug);
  if (service.scheduledSteps?.has(`${key}:${step.id}`)) return false;

  const detRel = F.detailPath(slug, step.id);
  const seededFront = service.store.exists(project, detRel)
    ? F.splitFront(service.store.readText(project, detRel).text).front
    : {};
  if (seededFront["launch id"] || seededFront["workflow continuation"]) return false;
  // Never fast-pass a soft Step-1 handover (e.g. choosing agent handed over a candidate workflow that Step 1 may back out of).
  if (step.replaces && seededFront["workflow manual"] !== "yes") return false;

  const asks = F.asksFor(doc.steps, step);
  if (asks.some(a => a.challenge || a.workflow || a.manualStep1)) return false;
  const askPick = String(asks.findLast(a => a.workflowPick)?.workflowPick || "").trim().toLowerCase();
  const seededPick = String(seededFront["workflow pick"] || "").trim().toLowerCase();
  const wfId = (askPick && askPick !== "none") ? askPick : (seededPick && seededPick !== "none" ? seededPick : "");
  if (!wfId) return false;

  const existing = stateOf(doc, { service, project, slug }) || parseWorkflowFront(doc.front);
  const ownSeededRun = Boolean(existing && existing.state === "running" && Number(seededFront["workflow run"]) === existing.run);
  if (existing && (existing.state === "running" || existing.state === "waiting" || existing.state === "paused") && !ownSeededRun) {
    return false;
  }

  const wfRec = service.workflows.get(wfId);
  if (!wfRec?.valid || !wfRec.workflow || !isManualWorkflowAllowed(service, project, slug, doc, step, wfRec)) return false;
  const wf = wfRec.workflow;
  const step1 = wf.steps?.[0];
  if (!step1 || step1.type !== "grill" || wf.format < 2 || wf.steps.length < 2) return false;

  const requestText = asks.map(a => a.text).filter(Boolean).join("\n\n").trim();
  let hasAttachments = false;
  try {
    hasAttachments = asks.some(a => (service.askFilePaths?.(project, a) || []).length > 0);
  } catch { hasAttachments = false; }

  const stepAgentPinned = Boolean(wfRec.stepAgents?.[step1.id]?.agent);
  const decision = shouldSkipGrill(service, wf, step1, requestText, { hasAttachments, stepAgentPinned });
  if (!decision.skip) return false;

  const nextRun = ownSeededRun ? existing.run : (maxWorkflowRun(doc, defaultDetailReader(service, project, slug)) + 1);
  try { service.workflows.syncActiveForProject(project.docsPath, wf.id); } catch { /* Best effort. */ }
  freezeWorkflowDefinition(service, project, slug, nextRun, wfRec);

  // Remove the unstarted placeholder Step 1 Work and any unlaunched placeholder detail file.
  let nextMd = F.updateSteps(service.readDoc(project, slug), steps => {
    const idx = steps.findIndex(x => x.id === step.id);
    if (idx >= 0 && !steps[idx].done) steps.splice(idx, 1);
  });
  nextMd = F.setFront(nextMd, {
    status:"working",
    why:null,
    finished:null,
    workflow:`${wf.id}@${wf.version}`,
    "workflow run":String(nextRun),
    "workflow state":"running",
    "workflow skip":step1.id,
    "workflow retry":null,
    "workflow wait":null,
    "workflow stop":null,
    "workflow cleared":null,
    "workflow prev":null,
    "workflow loop":null,
    "workflow round":null,
    "workflow panel":null,
    "workflow budget extra":null,
    "workflow note":null,
    "workflow gen":null,
  });
  service.writeDoc(project, slug, nextMd);
  WorkflowContract.syncContract(service, project, slug, F.parseLine(nextMd), null, {
    workflowId:wf.id,
    workflowVersion:wf.version,
    run:nextRun,
    state:"running",
    currentStep:wf.steps?.[1]?.id || "",
    activeWorkId:"",
    stopIntent:"",
    stalledReason:"",
  });

  service.stepPresets?.delete(`${key}:${step.id}`);
  try { service.workSettings?.delete(service.workSettingsKey(project, slug, step.id)); } catch { /* Best effort. */ }
  if (service.store.exists(project, detRel)) {
    try {
      const fullDet = service.store.resolve(project, detRel, { forWrite:true });
      fs.rmSync(fullDet, { force:true });
      service.store.cache?.delete?.(fullDet);
    } catch { /* Best effort. */ }
  }

  service.sync(project);
  const freshDoc = F.parseLine(service.readDoc(project, slug));
  const advanced = await due(service, project, slug, freshDoc);
  return Boolean(advanced);
}

module.exports = { startChosen, runChooseWorkflowStep, tryFastPassGrill };
