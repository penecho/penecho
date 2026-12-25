"use strict";
// Autopilot picks the agent, and that agent checks the workflow catalog (the agent-first drawing in
// files/draw-autopilot-and-workflow-model/workflow-choice+agent-first.png).
//
// A new Auto request is not read by a separate model. PenEcho picks the workflow chooser at once by the one model rule
// (model-rule.js, orchestrator.autoPreset) for the kind PenEcho takes the request to be: the models set for that kind in
// Settings → Models, in order (a busy one is passed for the next free one); with none, the Agent index for that kind (within
// 5 points of the best, the fastest one not running a job); then any ready model. That agent gets the request with the workflow catalog and says whether an enabled workflow fits (workflow-run.js
// takes the marker). A match hands Step 1 to the model set for that workflow's Step 1 (or runs it directly if the same model).
// Explicit settings still win: workflows Off works directly, a workflow the person named skips the catalog and starts on its Step 1 agent.
//
// And a main Work on Autopilot that stops on a usage limit or an error goes on by itself with the next agent (onStopped, moveOn).
const path = require("node:path");
const F = require("../projects/format.js");
const L = require("../projects/layout.js");
const { canonicalKind, onlyAsks } = require("../../packages/language/job-kind.js");
const JobScope = require("../../packages/language/job-scope.js");
const WorkflowRun = require("./workflow-run.js");
const { UNKNOWN_RETRY_MS, appliesTo, clearTimer, diagnosticAsk, enterWait, nowOf, pickAgent, scheduleWake, waitingStepOf, waitsForModel, waking } = require("./autopilot-rules.js");

const MAX_MODELS = 3;       // Models one step may use when they stop with errors, the first included.
const MAX_LIMITS = 10; // Bounded recheck when a usage limit gives no reset time.
const HARD = { hard:"heavy", common:"standard" };
const GREETING = /^(?:hi|hello|hey|yo|thanks?|thank you|ok(?:ay)?|good (?:morning|evening|afternoon)|你好|您好|谢谢|好的|嗨|こんにちは|ありがとう)[\s!.,?。！？]*$/i;
const WORKFLOW_TRIGGERS = /\b(?:work[- ]?flows?|until\s+verified|grill|step\s+by\s+step|spec|architecture|large\s+feature|slides|deck|ppt|refactor)\b|工作流|ワークフロー|워크플로|架构|重构|幻灯片|演示文稿/i;

const clip = (text, n) => { const t = String(text || "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
const list = value => String(value || "").split(",").map(x => x.trim()).filter(Boolean);
const finite = n => Number.isFinite(Number(n)) && n !== null && n !== "";

function workflowChoices(service) {
  return (service.workflows?.listAll?.() || []).filter(r => r && r.enabled && r.valid && r.workflow && r.workflow.auto !== false);
}

// ---------- Choosing ----------

const detailFront = (service, project, slug, step) => {
  const rel = F.detailPath(slug, step.id);
  return service.store.exists(project, rel) ? F.splitFront(service.store.readText(project, rel).text).front : {};
};

// Writes into the Work's own file, which may not exist yet.
function patchDetail(service, project, slug, step, patch) {
  const rel = F.detailPath(slug, step.id);
  let text;
  if (service.store.exists(project, rel)) text = service.store.readText(project, rel).text;
  else {
    const doc = F.parseLine(service.readDoc(project, slug)), at = doc.steps.find(s => s.id === step.id) || step;
    text = F.initialDetail({ slug, title:doc.title || slug, label:at.label, who:step.who, started:F.nowLabel(), asks:F.asksFor(doc.steps, at) });
  }
  service.store.writeText(project, rel, F.setFront(text, patch));
}

// The model PenEcho puts on the Work: for a workflow the person named, what was set for its first step; otherwise PenEcho Auto
// (pickAgent). Never the price.
function modelFor(service, project, slug, { text, make, category, difficulty, wfRec }) {
  const get = id => service.presets?.get?.(id) || null;
  if (wfRec) {
    const set = WorkflowRun.step1Preset(service, wfRec, {}, { project });
    if (set) return { preset:set, why:`the model set for ${wfRec.workflow.name || wfRec.id}'s first step` };
  }
  const pick = pickAgent(service, project, { text, make, category, scope:HARD[difficulty] || "standard" });
  let preset = get(pick.id);
  if (!preset && !pick?.limited) return null;
  if (preset && wfRec?.workflow?.steps?.[0]?.type === "grill") {
    preset = WorkflowRun.capGrillPreset(service, wfRec, wfRec.workflow.steps[0], preset);
  }
  return {
    preset,
    why:pick.why,
    ...(pick.limited ? { limited:true, retryAt:pick.retryAt || 0, name:pick.name || labelOf(service, preset) } : {}),
  };
}

const labelOf = (service, preset) => {
  const name = preset?.name || service.presets?.nameFor?.(preset) || preset?.agent || "";
  return String(name || preset?.id || "").trim();
};

// Called as a Work launches. Returns { step, doc, chosen } with the Work on its agent, or null when this Work is not a new request
// to choose for (nothing changes then), or { aborted:true } when Stop or ownership loss came while it was chosen, or { waiting:true }
// when every agent is out of usage and the Line is waiting for one to come back. No model is called here: the choice is local.
async function choose(service, { project, slug, doc, step, held = null, signal = null, isAlive = null }) {
  const orch = service.orchestrator;
  if (!orch?.autoPreset || step.kind !== "work" || step.replaces || F.workflowOf(doc.steps, step)) return null;
  const key = service.key(project, slug);
  const asks = F.asksFor(doc.steps, step);
  if (!asks.some(a => a.autoPick) || asks.some(a => a.challenge || a.workflow)) return null;
  if (service.scheduledSteps?.has(`${key}:${step.id}`)) return null;
  const alive = () => !signal?.aborted && !held?.stopping && !held?.detaching && !service.closed && !service.closing
    && !(typeof service.ownerLost === "function" && service.ownerLost(held))
    && (typeof isAlive !== "function" || Boolean(isAlive()));
  if (!alive()) return { aborted:true };
  const front = detailFront(service, project, slug, step);
  // Chosen before (a restart, a second launch): the same model again, nobody is asked twice.
  if (front.autopilot) return reapply(service, project, slug, doc, step, front, alive);
  if (front["launch id"] || front["workflow pick"]) return null;

  const text = asks.map(a => a.text).filter(Boolean).join("\n\n").trim();
  const make = asks.findLast(a => a.make)?.make || null;
  const onCanvas = Boolean(service.stepCanvas?.(doc, step));
  const files = []; try { for (const a of asks) for (const f of service.askFilePaths(project, a) || []) files.push(path.basename(String(f))); } catch { /* Names are a nicety. */ }

  // Explicit settings win: a workflow the person named (or none) skips the catalog; Off (isEnabledForLine) works directly.
  // Canvas sidebar requests never search for workflows, but honor one the person explicitly picked.
  const person = String(asks.findLast(a => a.workflowPick)?.workflowPick || "").trim().toLowerCase();
  const manualCanvasWf = onCanvas && Boolean(person && person !== "none");
  const skipCanvasWf = onCanvas && !manualCanvasWf;
  const running = !skipCanvasWf && service.workflows ? WorkflowRun.stateOf(doc, { service, project, slug }) : null;
  const busy = Boolean(running && (running.state === "running" || running.state === "waiting" || running.state === "paused"));
  const on = !skipCanvasWf && Boolean(service.workflows) && WorkflowRun.isEnabledForLine(service, doc);
  const all = on ? workflowChoices(service) : [];
  const catalog = !onCanvas && on && !person && !busy && all.length > 0;

  // Deterministic fast path (Spec 5.1): a greeting, a trivial or narrow light Ask, or a short direct question has no workflow to
  // look for, so the catalog is not sent. Make slides goes straight to the Slides workflow.
  const greeting = Boolean(text) && GREETING.test(text);
  const trivial = Boolean(text) && JobScope.isTrivialAsk(text, { hasCanvas:onCanvas, hasAttachments:files.length > 0 });
  const category = (greeting || trivial) ? "plan" : (make?.kind === "slides" ? "design" : (orch.guessKind(text, { make }) || "plan"));
  const hasWfTriggers = Boolean(text) && WORKFLOW_TRIGGERS.test(text);
  const narrowLight = Boolean(text)
    && !make
    && !hasWfTriggers
    && JobScope.inferLightScope(text, { kind:category, hasCanvas:onCanvas, hasAttachments:files.length > 0 });
  const shortDirectQuestion = Boolean(text)
    && !make
    && (!hasWfTriggers || diagnosticAsk(text))
    && text.length <= 400
    && onlyAsks(text);
  const slidesDirectWf = make?.kind === "slides" && catalog ? (all.find(r => r.id === "slides") || null) : null;
  const small = greeting || trivial || narrowLight || shortDirectQuestion;
  const fastNoWorkflow = catalog && small;
  const difficulty = small ? "common" : (orch.guessScope(text, category, { make }) === "heavy" ? "hard" : "common");
  const wfId = person && person !== "none"
    ? (service.workflows?.get?.(person)?.valid ? person : "")
    : (slidesDirectWf ? slidesDirectWf.id : "");
  const wfRec = wfId ? service.workflows.get(wfId) : null;
  const noWorkflow = person === "none" || fastNoWorkflow;
  // PenEcho settled the workflow (a named one, Slides, or none on the fast path); otherwise the chosen agent checks the catalog.
  const settled = Boolean(wfRec || noWorkflow || !catalog);
  const agentChecks = catalog && !settled;

  let picked = null;
  try { picked = modelFor(service, project, slug, { text, make, category, difficulty, wfRec }); } catch { picked = null; }
  if (!alive()) return { aborted:true };
  const unpicked = () => {
    if (!held) return null;
    held.autopilotChoosing = false;
    held.workflowChoosing = agentChecks;
    held.now = "Starting";
    held.agent = step.who;
    service.sync?.(project, { changedLine:slug });
    if (!agentChecks) service.emitWorkflowSync?.(project, slug, { stepId:step.id, workflow:wfRec ? wfRec.id : noWorkflow ? "none" : "" });
    return null;
  };
  if (!picked) return unpicked();
  // Every candidate is out of usage: wait for the earliest reset instead of launching a quota-blocked model.
  if (picked.limited && switching(service)) {
    if (held) { held.autopilotChoosing = false; held.workflowChoosing = false; held.now = "Starting"; }
    service.emitWorkflowSync?.(project, slug, { stepId:step.id });
    const detail = {
      autopilot:settled ? "chosen" : "agent", "autopilot category":category, "autopilot difficulty":difficulty,
      "autopilot workflow":wfRec ? wfRec.id : noWorkflow ? "none" : "", "autopilot why":clip(picked.why, 400),
    };
    if (!alive()) return { aborted:true };
    service.writeDoc(project, slug, F.updateSteps(service.readDoc(project, slug), steps => { const s = steps.find(x => x.id === step.id); if (s) { s.done = true; s.off = "stopped"; } }));
    if (!alive()) return { aborted:true };
    patchDetail(service, project, slug, step, detail);
    if (!enterWait(service, project, slug, { name:picked.name || labelOf(service, picked.preset), retryAt:picked.retryAt, alive })) return { aborted:true };
    return { waiting:true };
  }
  const preset = picked.preset;
  if (!preset) return unpicked();

  // Start the Work on it. Revalidate ownership immediately before every state write.
  const moved = { ...step, who:preset.agent };
  if (!alive()) return { aborted:true };
  service.stepPresets.set(`${key}:${step.id}`, preset.id);
  service.pinSettings(project, slug, moved, null, preset);
  const detail = {
    autopilot:settled ? "chosen" : "agent", "autopilot model":preset.id, "autopilot category":category, "autopilot difficulty":difficulty,
    "autopilot workflow":wfRec ? wfRec.id : (!skipCanvasWf && noWorkflow ? "none" : ""), "autopilot why":clip(picked.why, 400),
  };
  // PenEcho's own settled choice (Slides, or none on the fast path) is marked the way a picked one is, so the step tracker shows at
  // once. A workflow the person named is left to the usual way; with the catalog the agent's own marker starts it.
  let startedRun = 0;
  if (catalog && !person && settled) {
    if (!alive()) return { aborted:true };
    startedRun = WorkflowRun.startChosen(service, project, slug, moved, wfRec, preset);
  }
  if (!alive()) return { aborted:true };
  patchDetail(service, project, slug, moved, detail);
  const line = describe(service, { preset, category, difficulty, wfRec, why:picked.why, noWorkflow, agentChecks });
  if (!alive()) return { aborted:true };
  if (F.isAutopilotLine(F.parseLine(service.readDoc(project, slug)).front) && F.isAutopilotLine(doc.front)) {
    if (!alive()) return { aborted:true };
    service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { "auto agent":preset.id, "auto kind":category, "auto from":null, "auto why":line }));
  }
  if (!alive()) return { aborted:true };
  try { orch.recordChoice(project, slug, step.id, { kind:category, scope:HARD[difficulty], preset }); } catch { /* Ratings count under the guessed kind then. */ }
  if (!alive()) return { aborted:true };
  if (held) {
    held.autopilotChoosing = false;
    held.workflowChoosing = agentChecks;
    held.agent = preset.agent;
    held.autopilotPicked = true;
    held.now = "Starting";
    if (!agentChecks && !person) {
      if (wfRec) {
        held.workflowMarker = { id:wfRec.id, skip:[], raw:`<!-- penecho: workflow="${wfRec.id}" -->`, soft:true };
        if (startedRun > 0) held.workflowRun = startedRun;
      } else if (noWorkflow) {
        held.workflowMarker = { id:"none", skip:[], raw:'<!-- penecho: workflow="none" -->' };
      }
    }
  }
  service.sync(project, { changedLine:slug });
  service.emitWorkflowSync?.(project, slug, { stepId:step.id, workflow:wfRec ? wfRec.id : noWorkflow ? "none" : "" });
  const next = F.parseLine(service.readDoc(project, slug));
  return { step:{ ...(next.steps.find(s => s.id === step.id) || step), who:preset.agent }, doc:next, chosen:{ preset, category, difficulty, workflow:wfRec?.id || "", agentChecks, why:line } };
}

// One quiet line for the person: what was chosen and why.
function describe(service, { preset, category, difficulty, wfRec, why, noWorkflow, agentChecks = false }) {
  const bits = [wfRec ? `${wfRec.workflow.name || wfRec.id} workflow` : noWorkflow ? "no workflow" : agentChecks ? "it checks the workflows" : "", `${category}, ${difficulty}`, labelOf(service, preset)].filter(Boolean);
  return clip(`${bits.join(" · ")}. ${why || ""}`, 600);
}

// A launch again of a Work that was chosen: its model is put back, nobody is asked.
function reapply(service, project, slug, doc, step, front, alive = () => true) {
  if (!alive()) return { aborted:true };
  const preset = service.presets?.get?.(String(front["autopilot model"] || ""));
  if (!preset || preset.available === false || preset.agent === step.who && service.stepPresets?.get(`${service.key(project, slug)}:${step.id}`) === preset.id) return null;
  if (!alive()) return { aborted:true };
  service.stepPresets.set(`${service.key(project, slug)}:${step.id}`, preset.id);
  const moved = { ...step, who:preset.agent };
  service.pinSettings(project, slug, moved, null, preset);
  return { step:moved, doc, chosen:null };
}

// ---------- Never stop on one model ----------

const isMain = (doc, step) => Boolean(step) && step.kind === "work" && !F.challengeOf(doc.steps, step);
const autopilotLine = (doc, step) => {
  const front = doc?.front || {};
  if (front["orchestrated by"] || front["orchestrated by slug"]) return false;
  return F.isAutopilotLine(front) || F.asksFor(doc.steps, step).some(a => a.orchestrate);
};
const switching = service => service.workflows?.getRules?.().switchOnLimit !== false;

// The models this step has used, the one that just stopped last.
function usedBy(service, project, slug, step, run = null) {
  const key = service.key(project, slug), front = detailFront(service, project, slug, step);
  const now = service.stepPresets?.get(`${key}:${step.id}`) || front["saved agent id"] || (run?.agent ? `auto:${run.agent}` : "");
  return { front, tried:[...new Set([...list(front["autopilot tried"]), now].filter(Boolean))], now };
}

// A main Work stopped by a usage limit or an error goes on with the next model: { retried } or { waiting }, or null to stop as before.
async function onStopped(service, project, slug, run, { why = "error", resetsAt = 0, reason = "" } = {}) {
  if ((why !== "limit" && why !== "error") || run.lane || run.stopping || /^PenEcho closed while this was running/.test(reason || "")) return null;
  if (!switching(service) || !service.orchestrator?.autoPreset) return null;
  const doc = F.parseLine(service.readDoc(project, slug)), step = doc.steps.find(s => s.id === run.stepId);
  if (!isMain(doc, step) || !autopilotLine(doc, step) || service.scheduledSteps?.has(`${service.key(project, slug)}:${step.id}`)) return null;
  const { tried, front } = usedBy(service, project, slug, step, run);
  const max = why === "limit" ? MAX_LIMITS : MAX_MODELS;
  if (tried.length >= max) return null;
  const onCanvas = Boolean(service.stepCanvas?.(doc, step));
  const skipCanvasWf = onCanvas && !WorkflowRun.hasManualCanvasWorkflow(service, project, slug, doc, step);
  const wf = !skipCanvasWf && service.workflows ? WorkflowRun.stateOf(doc, { service, project, slug }) : null;
  const inWorkflow = Boolean(wf?.workflow && wf.state === "running" && (F.workflowOf(doc.steps, step) || front["workflow step"]));
  // A workflow step goes on in its own run (the same step on the next model that fits, or waiting for one); never as a plain Work.
  if (inWorkflow) return WorkflowRun.onStepFailed(service, project, slug, run, { resetsAt, tried, why, max });
  return moveOn(service, project, slug, { doc, step, tried, why, resetsAt, front });
}

function noteFor(service, from, why) {
  const name = service.agents?.nameOf?.(from) || from || "Another agent";
  return `${name} was working on this and stopped (${why === "limit" ? "its usage limit" : "an error"}). The Task file has what was asked and done; carry on from there.`;
}

// The stopped Work stays where it ended; a Work for the next model that fits takes its place, with the Asks it answered.
async function moveOn(service, project, slug, { doc, step, tried, why, resetsAt = 0, front = {}, exclude = tried, expectedRetry = "" }) {
  const orch = service.orchestrator, key = service.key(project, slug);
  const retryActive = () => {
    if (service.closing || service.closed || service.ownerLost?.() || service.isStoppingLine?.(project, slug)) return false;
    if (!expectedRetry) return true;
    const latest = F.parseLine(service.readDoc(project, slug));
    return latest.status === "waiting" && waitsForModel(latest.front) && String(latest.front["autopilot retry"] || "") === expectedRetry;
  };
  if (!retryActive()) return null;
  const asks = F.asksFor(doc.steps, step);
  const text = asks.map(a => a.text).filter(Boolean).join("\n\n");
  const make = asks.findLast(a => a.make)?.make || null;
  const category = canonicalKind(front["autopilot category"]) || orch.guessKind(text, { make }) || "plan";
  const difficulty = front["autopilot difficulty"] === "hard" ? "hard" : front["autopilot difficulty"] === "common" ? "common" : "";
  const scope = HARD[difficulty] || orch.guessScope(text, category, { make });
  const onCanvas = Boolean(service.stepCanvas?.(doc, step));
  const skipCanvasWf = onCanvas && !WorkflowRun.hasManualCanvasWorkflow(service, project, slug, doc, step);
  const pendingWfId = !skipCanvasWf && !tried.length && front["autopilot workflow"] && front["autopilot workflow"] !== "none" ? String(front["autopilot workflow"]) : "";
  const pendingWfRec = pendingWfId && service.workflows?.get?.(pendingWfId)?.valid ? service.workflows.get(pendingWfId) : null;
  const mark = () => service.writeDoc(project, slug, F.updateSteps(service.readDoc(project, slug), steps => { const s = steps.find(x => x.id === step.id); if (s) { s.done = true; s.off = "stopped"; } }));
  let pick = null;
  if (pendingWfRec) {
    const step1 = WorkflowRun.step1Preset(service, pendingWfRec, {}, { project });
    if (step1 && !exclude.includes(step1.id)) pick = { id:step1.id, name:labelOf(service, step1) };
  }
  if (!pick) {
    try { pick = pickAgent(service, project, { text, make, category, scope, exclude }); }
    catch {
      // Nobody else to try: at a usage limit the same models are waited for (with a bounded recheck when no reset time is known).
      if (why !== "limit") return null;
      const lastPreset = service.presets?.get?.(tried.at(-1));
      const knownReset = resetsAt || (lastPreset ? service.agentQuotas?.quotaBlockForPreset?.(lastPreset, nowOf(service))?.resetsAt || 0 : 0);
      pick = { limited:true, retryAt:knownReset, name:labelOf(service, lastPreset || { name:step.who }) };
    }
  }
  if (!retryActive()) return null;
  // Every one left is out of usage: wait for the earliest of them to come back (or a bounded recheck if unknown), then go on.
  if (pick.limited) {
    mark();
    const retryAt = pick.retryAt || resetsAt || 0;
    if (!enterWait(service, project, slug, { name:pick.name, retryAt, alive:retryActive })) return null;
    return { waiting:true };
  }
  const preset = service.presets?.get?.(pick.id);
  if (!preset) return null;
  if (!retryActive()) return null;
  mark();
  const added = insertWork(service, project, slug, step, preset, {
    tried, why, note:tried.length ? noteFor(service, step.who, why) : "", failed:service.presets?.get?.(tried.at(-1)),
    front, wfRec:pendingWfRec, onCanvas:skipCanvasWf,
  });
  return added ? { retried:true, workId:added.id } : null;
}

function insertWork(service, project, slug, from, preset, { tried, why, note, failed = null, front = {}, wfRec = null, onCanvas = false }) {
  const key = service.key(project, slug);
  clearTimer(service, project, slug);
  let at = -1;
  const md = F.updateSteps(service.readDoc(project, slug), steps => {
    const idx = steps.findIndex(x => x.id === from.id);
    const fresh = F.workStep({ kind:"work", who:preset.agent, replaces:from.id });
    if (idx >= 0) { steps.splice(idx + 1, 0, fresh); at = idx + 1; } else steps.push(fresh);
  });
  service.writeDoc(project, slug, F.setFront(md, { status:"working", who:`@${preset.agent}`, why:null, finished:null, "no auto drain":null, "autopilot retry":null }));
  const doc = F.parseLine(service.readDoc(project, slug));
  const added = (at >= 0 && doc.steps[at] && !doc.steps[at].done ? doc.steps[at] : null) || doc.steps.findLast(s => F.AGENT_LIKE(s) && !s.done);
  if (!added) return null;
  service.stepPresets.set(`${key}:${added.id}`, preset.id);
  service.pinSettings(project, slug, added, null, preset);
  if (note) service.notes?.set(key, note);
  if (!onCanvas && wfRec && !doc.front.workflow) WorkflowRun.startChosen(service, project, slug, added, wfRec, preset);
  try { service.orchestrator?.inheritAssignment?.(project, slug, from.id, added.id, { preset, agent:preset.agent }); } catch { /* Ratings follow without it. */ }
  const label = presetLabel(service, preset), was = failed ? presetLabel(service, failed) : labelOf(service, { name:from.who });
  const keepMeta = {
    ...(front["autopilot category"] ? { "autopilot category":front["autopilot category"] } : {}),
    ...(front["autopilot difficulty"] ? { "autopilot difficulty":front["autopilot difficulty"] } : {}),
    ...(!onCanvas && front["autopilot workflow"] ? { "autopilot workflow":front["autopilot workflow"] } : {}),
  };
  patchDetail(service, project, slug, added, {
    ...keepMeta,
    autopilot:"carried", "autopilot model":preset.id, "ran with":label,
    ...(tried.length ? { "autopilot tried":tried.join(", "), "instead of":`${was} (${why === "limit" ? "out of usage" : "stopped with an error"})` } : {}),
  });
  service.sync?.(project);
  return added;
}
const presetLabel = (service, p) => labelOf(service, p) || p?.agent || "";

// ---------- A Work that cannot start ----------

// Missing agent, out of credits, could not be started: the Work has not run, so the next model takes it at once.
function moveBeforeStart(service, project, slug, step, doc, { reason = "" } = {}) {
  if (!switching(service) || !service.orchestrator?.autoPreset) return null;
  if (!isMain(doc, step) || !autopilotLine(doc, step) || service.scheduledSteps?.has(`${service.key(project, slug)}:${step.id}`)) return null;
  const key = service.key(project, slug), used = (service.autopilotStarts ||= new Map());
  const front = detailFront(service, project, slug, step);
  const tried = new Set([...list(front["autopilot tried"]), ...(used.get(`${key}:${step.id}`) || [])]);
  const now = service.stepPresets?.get(`${key}:${step.id}`) || front["saved agent id"] || "";
  if (now) tried.add(now);
  if (!now && step.who) tried.add(`auto:${step.who}`);
  if (tried.size >= MAX_MODELS) return null;
  const asks = F.asksFor(doc.steps, step), text = asks.map(a => a.text).filter(Boolean).join("\n\n"), make = asks.findLast(a => a.make)?.make || null;
  const orch = service.orchestrator;
  const category = canonicalKind(front["autopilot category"]) || orch.guessKind(text, { make }) || "plan";
  let pick;
  // A workflow's step goes to the next model fit for that step: a review never to the model that did the work.
  const onCanvas = Boolean(service.stepCanvas?.(doc, step));
  const skipCanvasWf = onCanvas && !WorkflowRun.hasManualCanvasWorkflow(service, project, slug, doc, step);
  const wfStep = !skipCanvasWf && service.workflows ? F.workflowOf(doc.steps, step)?.step || front["workflow step"] : "";
  const state = wfStep ? WorkflowRun.stateOf(doc, { service, project, slug }) : null, stepDef = state?.workflow?.steps?.find(s => s.id === wfStep);
  if (stepDef) {
    const next = WorkflowRun.agentFor(service, project, slug, stepDef, state, { doc, excludePresets:[...tried] });
    if (next.wait) {
      if (next.waitFor === "an available agent") return null;
      service.writeDoc(project, slug, F.updateSteps(service.readDoc(project, slug), steps => { const s = steps.find(x => x.id === step.id); if (s) { s.done = true; s.off = "stopped"; } }));
      patchDetail(service, project, slug, step, { "autopilot tried":[...tried].join(", ") });
      enterWait(service, project, slug, { name:next.waitFor, retryAt:next.retryAt });
      return { waiting:true };
    }
    if (!next.preset) return null;
    pick = { id:next.preset.id };
  } else try { pick = pickAgent(service, project, { text, make, category, scope:HARD[front["autopilot difficulty"]] || orch.guessScope(text, category, { make }), exclude:[...tried] }); } catch { return null; }
  if (pick.limited) {
    service.writeDoc(project, slug, F.updateSteps(service.readDoc(project, slug), steps => { const s = steps.find(x => x.id === step.id); if (s) { s.done = true; s.off = "stopped"; } }));
    patchDetail(service, project, slug, step, { "autopilot tried":[...tried].join(", ") });
    enterWait(service, project, slug, { name:pick.name, retryAt:pick.retryAt });
    return { waiting:true };
  }
  const preset = service.presets?.get?.(pick.id);
  if (!preset || !service.agents?.available?.().some(a => a.id === preset.agent && a.available && a.runs !== false)) return null;
  used.set(`${key}:${step.id}`, [...tried]);
  const moved = { ...step, who:preset.agent };
  service.stepPresets.set(`${key}:${step.id}`, preset.id);
  service.pinSettings(project, slug, moved, null, preset);
  service.writeDoc(project, slug, F.updateSteps(service.readDoc(project, slug), steps => { const s = steps.find(x => x.id === step.id); if (s) s.who = preset.agent; }));
  patchDetail(service, project, slug, moved, { autopilot:"carried", "autopilot model":preset.id, "autopilot tried":[...tried].join(", "), "ran with":presetLabel(service, preset), "instead of":`${step.who || "the first model"} (${clip(reason, 80) || "could not start"})` });
  return { step:moved, doc:F.parseLine(service.readDoc(project, slug)), preset };
}

// A new request ends the wait: its Work carries on what the stopped one left.
function endWait(service, project, slug, doc) {
  const key = service.key(project, slug), step = doc.steps.findLast(s => F.AGENT_LIKE(s));
  clearTimer(service, project, slug);
  service.writeDoc(project, slug, F.setFront(service.readDoc(project, slug), { status:"stopped", why:null, "autopilot retry":null }));
  if (step?.off === "stopped") service.notes?.set(key, noteFor(service, step.who, "limit"));
}

// A Line waiting for its models: when the time comes, the stopped Work goes on with whichever is back.
async function wake(service, project, slug, { force = false, retryIso = "" } = {}) {
  if (service.closing || service.closed || service.ownerLost?.() || service.isStoppingLine?.(project, slug) || !service.store.exists(project, L.linePath(slug))) return false;
  const doc = F.parseLine(service.readDoc(project, slug)), rawRetry = String(doc.front["autopilot retry"] || ""), at = Date.parse(rawRetry);
  if (!at || doc.status !== "waiting" || !waitsForModel(doc.front)) return false;
  if (retryIso && rawRetry !== retryIso) return false;
  const now = nowOf(service);
  if (!force && now < at) { scheduleWake(service, project, slug, at, { retryIso:rawRetry }); return false; }
  if (service.heldWorks(project, slug).length || service.orphansOf?.(project, slug)?.length) return false;
  const step = waitingStepOf(doc);
  if (!step) return false;
  // The models that were out of usage may be back: only the count of models this step used is kept.
  const { tried, front } = usedBy(service, project, slug, step);
  const outcome = await moveOn(service, project, slug, { doc, step, tried, why:"limit", front, exclude:[], expectedRetry:rawRetry });
  if (outcome?.retried) await service.next(project, slug);
  return Boolean(outcome?.retried);
}

waking.wake = wake;

module.exports = {
  MAX_MODELS, MAX_LIMITS, UNKNOWN_RETRY_MS,
  appliesTo, diagnosticAsk, workflowChoices, pickAgent, choose, modelFor, enterWait,
  onStopped, moveOn, moveBeforeStart, wake, scheduleWake, clearTimer, waitsForModel, waitingStepOf, endWait,
};
