"use strict";
// Another workflow for a run that already began.
const F = require("../../projects/format.js");
const WorkflowContract = require("../workflow-contract.js");
const { defaultDetailReader } = require("./front.js");
const { freezeWorkflowDefinition, readFrozenWorkflow, removeFrozenWorkflowDefinition } = require("./frozen.js");
const { maxWorkflowRun } = require("./rounds.js");
const { clearRetryTimer } = require("./timer.js");
const { manualStep1 } = require("./picks.js");
const { stateOf } = require("./state.js");
const { step1Preset } = require("./agents.js");

const choiceOf = (id, extra = {}) => ({ id, skip:[], raw:`<!-- penecho: workflow="${id}" -->`, ...extra });
// The agent named a workflow whose Step 1 is another model's: it is stopped there and then, before it does that model's work.
// A run already at its end is left to due(), which hands over the same way.
function startHandover(service, project, slug, run, id) {
  const key = service.key(project, slug), busy = (service.workflowHandovers ||= new Set());
  const running = () => !service.finishing?.has(`${key}:${run.stepId}`) && service.heldWorks(project, slug).some(r => r.stepId === run.stepId);
  if (busy.has(key) || !running()) return;
  busy.add(key);
  setImmediate(async () => {
    let moved = false;
    try {
      if (service.closing || service.closed) return;
      if (running()) { await changeWorkflow(service, project, slug, { workflow:id, handover:true }); moved = true; }
    } catch (error) {
      console.error(`[penecho] Step 1 could not be handed over: ${error?.message || error}`);
    } finally {
      busy.delete(key);
      if (!moved && !service.closing && !service.closed) service.next(project, slug).catch(() => {});
    }
  });
}
// A fresh Step 1 Work that answers the original Ask again (wf), or a plain Work with no workflow (wf null), on `preset`.
function seedStep1(service, project, slug, doc, added, { wf = null, run = 1, gen = 1, preset = null, manual = false, extraFront = null } = {}) {
  if (preset?.agent === added.who) {
    service.stepPresets.set(`${service.key(project, slug)}:${added.id}`, preset.id);
    service.pinSettings(project, slug, added, null, preset);
  }
  const step1 = wf?.steps?.[0] || null;
  const detRel = F.detailPath(slug, added.id);
  const baseText = service.store.exists(project, detRel)
    ? service.store.readText(project, detRel).text
    : F.initialDetail({
        slug,
        title:doc.title || slug,
        label:added.label,
        who:added.who,
        started:F.nowLabel(),
        asks:F.asksFor(doc.steps, added),
      });
  service.store.writeText(project, detRel, F.setFront(baseText, {
    ...(added.who ? { who:`@${added.who}` } : {}),
    ...(wf ? {
      "workflow id":wf.id,
      "workflow pick":wf.id,
      "workflow checked":null,
      ...(preset?.selectionOrigin ? { "agent selection":preset.selectionOrigin } : (manual ? { "agent selection":"manual" } : {})),
      ...(preset?.agentRole ? { "agent role":preset.agentRole } : {}),
      ...(manual ? { "workflow manual":"yes" } : {}),
      ...(step1 ? { "workflow step":step1.id, "workflow run":String(run), ...(gen > 1 ? { "workflow gen":String(gen) } : {}), "workflow step started at":new Date().toISOString() } : {}),
      "workflow marker":`<!-- penecho: workflow="${wf.id}" -->`,
    } : {
      "workflow pick":"none",
      "workflow checked":"yes",
      ...(manual ? { "agent selection":"manual" } : {}),
      "workflow marker":'<!-- penecho: workflow="none" -->',
    }),
    ...(extraFront || {}),
  }));
}
// Line action: Change workflow (or clear to "none") during Step 1. A Step 1 Work that is running carries on and only the later steps
// change; one that is not running is replaced by a fresh Step 1.
async function changeWorkflow(service, project, slug, { workflow = "", handover = false } = {}) {
  if (!service.workflows) {
    const err = new Error("Workflows are not available.");
    err.code = "NO_WORKFLOWS";
    err.status = 409;
    throw err;
  }
  const rules = service.workflows.getRules();
  if (rules.allowChange === false && !handover) {
    const err = new Error("Changing or clearing the workflow during step 1 is turned off in Settings.");
    err.code = "CHANGE_DISABLED";
    err.status = 409;
    throw err;
  }
  const target = String(workflow || "").trim().toLowerCase();
  if (!target) {
    const err = new Error("workflow is required.");
    err.code = "BAD_WORKFLOW";
    err.status = 400;
    throw err;
  }
  let wfRec = null;
  if (target !== "none") {
    wfRec = service.workflows.get(target);
    if (!wfRec || !wfRec.valid || !wfRec.workflow) {
      const err = new Error(`Workflow "${target}" was not found or is invalid.`);
      err.code = "NOT_FOUND";
      err.status = 404;
      throw err;
    }
  }

  clearRetryTimer(service, project, slug);
  const md0 = service.readDoc(project, slug);
  const doc0 = F.parseLine(md0);
  const runState0 = stateOf(doc0, { service, project, slug });
  if (runState0 && runState0.steps.slice(1).some(st => st.workId)) {
    const err = new Error("Workflow can only be changed during step 1.");
    err.code = "PAST_STEP_1";
    err.status = 409;
    throw err;
  }

  const prevWorkflowId = runState0?.id || String(doc0.front["workflow prev"] || "").trim();
  const works0 = doc0.steps.filter(F.AGENT_LIKE);
  const curWork = (runState0?.steps?.[0]?.workId ? works0.find(w => w.id === runState0.steps[0].workId) : null)
    || works0.findLast(w => !w.done)
    || works0.at(-1)
    || null;
  const key = service.key(project, slug);
  const prevDetRel = curWork ? service.stepDetail(project, slug, curWork) : "";
  const prevDetFront = prevDetRel && service.store.exists(project, prevDetRel)
    ? F.splitFront(service.store.readText(project, prevDetRel).text).front
    : {};
  const presetId = (curWork ? service.stepPresets?.get(`${key}:${curWork.id}`) : "") || prevDetFront["saved agent id"] || "";
  let preset = presetId ? service.presets?.get?.(presetId) : null;
  let who = curWork?.who || (doc0.front.who || "").replace(/^@/, "") || service.chooseAgent(project, "work");
  // The model the person set for the new workflow's Step 1, unless this run keeps the person's manual Step 1 choice.
  const keepStep1 = !handover && manualStep1(doc0, curWork, prevDetFront);
  const ownStep1 = wfRec && !keepStep1 ? step1Preset(service, wfRec, { agent:who, preset }, { project }) : null;
  if (ownStep1) { preset = ownStep1; who = ownStep1.agent; }

  // The person changed the workflow while Step 1 is at work: that Work carries on as it is, and only the steps after it change
  // (none: no steps follow). It is never stopped and started again.
  const liveRun = !handover && curWork && !curWork.done
    ? service.heldWorks(project, slug).find(r => r.stepId === curWork.id && !r.reserved && !r.stopping && !service.finishing?.has(`${key}:${curWork.id}`))
    : null;
  if (liveRun && prevDetRel && service.store.exists(project, prevDetRel)) {
    const wf = wfRec?.workflow || null;
    const maxRun = maxWorkflowRun(doc0, defaultDetailReader(service, project, slug));
    const nextRun = wf ? maxRun + 1 : 0;
    const nextGen = (Number(doc0.front["workflow gen"]) || 1) + 1;
    const marker = choiceOf(target, { locked:true });
    const cleared = {
      "workflow skip":null, "workflow retry":null, "workflow wait":null, "workflow stop":null, "workflow loop":null,
      "workflow round":null, "workflow panel":null, "workflow budget extra":null, "workflow note":null,
    };
    if (wf) {
      try { service.workflows.syncActiveForProject(project.docsPath, wf.id); } catch { /* Best effort. */ }
      freezeWorkflowDefinition(service, project, slug, nextRun, wfRec);
    }
    const md = F.setFront(md0, wf ? {
      status:"working", why:null, finished:null,
      workflow:`${wf.id}@${wf.version}`, "workflow run":String(nextRun), "workflow state":"running", ...cleared,
      "workflow gen":String(nextGen), "workflow cleared":null, "workflow prev":null,
    } : {
      status:"working", why:null, finished:null,
      workflow:null, "workflow run":null, "workflow state":null, ...cleared,
      // The dropped run's number stays taken, so a workflow picked later gets a new one.
      "last workflow run":maxRun ? String(maxRun) : null,
      "workflow gen":String(nextGen), "workflow cleared":"user", "workflow prev":prevWorkflowId || null,
    });
    service.writeDoc(project, slug, md);
    const step1 = wf?.steps?.[0] || null;
    const detText = service.store.readText(project, prevDetRel).text;
    service.store.writeText(project, prevDetRel, F.setFront(detText, wf ? {
      "workflow id":wf.id, "workflow pick":wf.id, "workflow checked":null, "workflow marker":marker.raw,
      "workflow step":step1?.id || null, "workflow run":String(nextRun), "workflow gen":String(nextGen),
      "workflow round":null, "workflow loop":null,
      "workflow step started at":prevDetFront["workflow step started at"] || prevDetFront["started at"] || new Date(liveRun.started || Date.now()).toISOString(),
    } : {
      "workflow id":null, "workflow pick":"none", "workflow checked":"yes", "workflow marker":marker.raw,
      "workflow step":null, "workflow run":null, "workflow gen":null, "workflow round":null, "workflow loop":null,
      "workflow step started at":null,
    }));
    // What the agent names in its reply no longer changes the person's choice.
    liveRun.workflowMarker = marker;
    liveRun.workflowRun = nextRun;
    liveRun.workflowChoosing = false;
    liveRun.workflowUnnamed = false;
    if (wf) {
      WorkflowContract.syncContract(service, project, slug, F.parseLine(md), null, {
        workflowId:wf.id, workflowVersion:wf.version, run:nextRun, gen:nextGen, state:"running",
        currentStep:step1?.id || "", activeWorkId:curWork.id, stopIntent:"", stalledReason:"",
      });
    }
    service.sync(project);
    service.emitWorkflowSync?.(project, slug, { stepId:curWork.id, workflow:wf ? wf.id : "none" });
    return { ok:true, workflow:wf ? wf.id : null, workId:curWork.id, continued:true };
  }

  // Stop any active run on this Line before restarting Step 1.
  const hasOpen = doc0.steps.some(s => F.AGENT_LIKE(s) && !s.done);
  if (service.heldWorks(project, slug).length || hasOpen) {
    try { await service.stopWork(project, slug); } catch (err) {
      if (err?.code !== "NOTHING_TO_STOP") throw err;
    }
  }

  // Mark the superseded Step 1 Work discarded so it does not clutter the Task card as an error.
  let md = service.readDoc(project, slug);
  if (curWork) {
    md = F.updateSteps(md, steps => {
      const old = steps.find(x => x.id === curWork.id);
      if (old) { old.done = true; old.off = "discarded"; }
    });
  }

  const curDoc = F.parseLine(md);
  const maxRun = maxWorkflowRun(curDoc, defaultDetailReader(service, project, slug));
  const nextRun = handover ? (Number(curDoc.front["workflow run"]) || maxRun || 1) : maxRun + 1;
  const nextGen = (Number(curDoc.front["workflow gen"]) || 1) + (handover ? 0 : 1);
  const existingFrozen = handover ? readFrozenWorkflow(service, project, slug, nextRun) : null;
  const wf = (handover && existingFrozen && existingFrozen.id === wfRec?.workflow?.id)
    ? existingFrozen
    : (wfRec?.workflow || null);
  if (wf) {
    try { service.workflows.syncActiveForProject(project.docsPath, wf.id); } catch { /* Best effort. */ }
    const overwriteFrozen = Boolean(handover && existingFrozen && existingFrozen.id !== wf.id);
    freezeWorkflowDefinition(service, project, slug, nextRun, wfRec, { overwrite:overwriteFrozen });
  } else if (handover && target === "none") {
    removeFrozenWorkflowDefinition(service, project, slug, nextRun);
  }

  // Insert replacement Work right after the discarded Step 1 Work, inheriting its original Ask via replaces.
  const freshStep = F.workStep({ kind:"work", who, replaces:curWork?.id || "" });
  const beforeIds = new Set(curDoc.steps.map(s => s.id));
  md = F.updateSteps(md, steps => {
    const idx = curWork ? steps.findIndex(x => x.id === curWork.id) : -1;
    if (idx >= 0) steps.splice(idx + 1, 0, freshStep);
    else steps.push(freshStep);
  });

  if (target === "none") {
    md = F.setFront(md, {
      status:"working",
      why:null,
      finished:null,
      workflow:null,
      "workflow run":null,
      "workflow state":null,
      "workflow skip":null,
      "workflow retry":null,
      "workflow wait":null,
      "workflow stop":null,
      "workflow loop":null,
      "workflow round":null,
      "workflow panel":null,
      "workflow budget extra":null,
      "workflow note":null,
      "workflow gen":String(nextGen),
      "workflow cleared":"user",
      "workflow prev":prevWorkflowId || null,
    });
  } else {
    md = F.setFront(md, {
      status:"working",
      why:null,
      finished:null,
      workflow:`${wf.id}@${wf.version}`,
      "workflow run":String(nextRun),
      "workflow state":"running",
      "workflow skip":null,
      "workflow retry":null,
      "workflow wait":null,
      "workflow stop":null,
      "workflow loop":null,
      "workflow round":null,
      "workflow panel":null,
      "workflow budget extra":null,
      "workflow note":null,
      ...(nextGen > 1 ? { "workflow gen":String(nextGen) } : {}),
      "workflow cleared":null,
      "workflow prev":null,
    });
  }
  service.writeDoc(project, slug, md);

  const nowDoc = F.parseLine(service.readDoc(project, slug));
  const added = nowDoc.steps.findLast(s => F.AGENT_LIKE(s) && !beforeIds.has(s.id));
  if (added) {
    seedStep1(service, project, slug, nowDoc, added, { wf, run:nextRun, gen:nextGen, preset, manual:Boolean(wf && !handover) });
  }
  service.sync(project);
  await service.next(project, slug);
  return { ok:true, workflow:target === "none" ? null : wf.id, workId:added?.id || "" };
}

module.exports = { choiceOf, seedStep1, startHandover, changeWorkflow };
