"use strict";
// Which agent and model does a step.
const Workflows = require("../workflows.js");
const ModelRule = require("../../ratings/model-rule.js");
const { capGrillPreset } = require("./words.js");
const { REACTIVE_DEFAULT_TTL_MS } = require("./limits.js");
const { familyOf, formatClock, modelIdentity, presetLabel, roundStepKey } = require("./front.js");

// Spec 3.5: model selection for a workflow step.
function agentFor(service, project, slug, step, runState, { doc = null, excludePresets = [], now = null, round = 1 } = {}) {
  const clockNow = typeof now === "function" ? now : (typeof service.now === "function" ? service.now : () => Date.now());
  const wfStore = service.workflows;
  const rules = wfStore?.getRules?.() || Workflows.DEFAULT_RULES;
  const roles = wfStore?.getRoles?.() || {};
  const wfRec = runState?.workflowRecord || (runState?.id ? wfStore?.get?.(runState.id) : null);

  const availableList = (service.agents?.available?.() || []).filter(a => a && a.available && a.runs !== false);
  const availableRunners = new Set(availableList.map(a => a.id));
  const presetSnap = service.presets?.list?.() || { presets:[], default:"" };
  const presetsList = Array.isArray(presetSnap.presets) ? presetSnap.presets : [];
  const hasSaved = presetsList.some(p => p && !p.auto && p.available && availableRunners.has(p.agent));

  let eligible = presetsList.filter(p =>
    p && p.available && p.showInPicker !== false && availableRunners.has(p.agent)
    && (!hasSaved || (!p.auto && p.allowDelegation !== false))
  );
  // Fallback when no saved presets are configured (e.g. fresh install or minimal test fixture).
  if (!eligible.length) {
    eligible = presetsList.filter(p => p && p.available && availableRunners.has(p.agent));
  }
  if (!eligible.length) {
    eligible = availableList.map(a => ({
      id:`auto:${a.id}`,
      name:a.name || a.id,
      agent:a.id,
      model:"",
      effort:"",
      auto:true,
      available:true,
      showInPicker:true,
      allowDelegation:true,
    }));
  }

  const byId = new Map(presetsList.map(p => [p.id, p]));
  for (const p of eligible) if (!byId.has(p.id)) byId.set(p.id, p);

  const isRunnable = p => Boolean(p && p.available !== false && availableRunners.has(p.agent));
  // A role list only hands work to models with Auto-assign on (as step1Preset does); the step's own model is kept regardless.
  const isDelegatable = p => p.allowDelegation !== false || (p.auto && !hasSaved);
  const excluded = new Set(excludePresets || []);

  const candidates = [];
  const origins = new Map();
  const pushCandidate = (p, origin) => {
    if (!p || !isRunnable(p) || excluded.has(p.id)) return;
    if (!origins.has(p.id)) { origins.set(p.id, origin); candidates.push(p); }
  };
  const pushPresetId = (id, origin) => {
    if (!id) return;
    const hit = byId.get(id) || service.presets?.get?.(id);
    if (hit) pushCandidate(hit, origin);
  };
  const pushByRunner = (runner, origin) => {
    if (!runner) return;
    const hit = eligible.find(p => p.agent === runner) || presetsList.find(p => p.agent === runner && isRunnable(p));
    if (hit) pushCandidate(hit, origin);
  };

  // Resolve preset for a named earlier step (for `continues: X`).
  const presetOfWork = work => {
    if (!work) return null;
    const key = service.key(project, slug);
    const pid = service.stepPresets?.get(`${key}:${work.id}`) || runState?.detailByWorkId?.get(work.id)?.front?.["saved agent id"] || "";
    if (pid) {
      const p = byId.get(pid) || service.presets?.get?.(pid);
      if (p && isRunnable(p)) return p;
    }
    return eligible.find(p => p.agent === work.who) || presetsList.find(p => p.agent === work.who && isRunnable(p)) || null;
  };

  // 1. Candidate ordering (Spec 3.5 #1). The model the person set for this very step always comes first.
  const stepAgentId = wfRec?.stepAgents?.[step.id]?.agent || "";
  if (stepAgentId) pushPresetId(stepAgentId, "step");
  if (step.continues) {
    const targetWork = step.continues === "self"
      ? (round >= 2 ? runState?.worksByRoundStep?.get(roundStepKey(step.id, round - 1)) : null)
      : runState?.worksByStep?.get(step.continues);
    pushCandidate(presetOfWork(targetWork), "continue");
  }
  if (step.model === "same") {
    if (runState?.firstPresetId) pushPresetId(runState.firstPresetId, "same");
    else if (runState?.firstAgent) pushByRunner(runState.firstAgent, "same");
  }

  // Step's role list (data and second-opinion borrow Research and Check while their own is empty).
  const roleList = ModelRule.roleListFor(roles, step.role);
  const rolePreset = pid => {
    const p = byId.get(pid) || service.presets?.get?.(pid);
    return p && isDelegatable(p) ? p : null;
  };
  for (const pid of roleList) pushCandidate(rolePreset(pid), "role");
  // A list none of whose models can run now (not on this computer, tried already, out of usage) counts as empty (model-rule-plan.md).
  const heedLimits = rules.switchOnLimit !== false && service.agentQuotas?.quotaBlockForPreset;
  const roleUsable = roleList.some(pid => {
    const p = rolePreset(pid);
    return Boolean(p && isRunnable(p) && !excluded.has(p.id) && !(heedLimits && service.agentQuotas.quotaBlockForPreset(p, clockNow())?.blocked));
  });

  // What the checked Works were built with, for the different-reviewer rule (Spec 3.5 #3).
  const builderFamilies = new Set();
  const builderModels = new Set();
  if (step.isChecking) {
    for (const checkedId of step.checks || []) {
      const checkedWork = (step.loopId ? runState?.worksByRoundStep?.get(roundStepKey(checkedId, round)) : null) || runState?.worksByStep?.get(checkedId);
      if (!checkedWork) continue;
      const pr = presetOfWork(checkedWork);
      const runner = checkedWork.who || pr?.agent || "";
      const model = pr?.model || runState?.detailByWorkId?.get(checkedWork.id)?.front?.model || "";
      if (runner || model) {
        builderFamilies.add(familyOf(runner, model));
        builderModels.add(modelIdentity(runner, model));
      }
    }
  }
  const wantsOtherReviewer = Boolean(step.isChecking && rules.differentReviewer !== false && builderFamilies.size);

  // The role list is empty (or none of it can run): the Agent index for the step's kind (model-rule.js, third level).
  // A checking step leaves the builder's family out (or, when every model is of it, the builder's model).
  let indexAnswered = false;
  if (!roleUsable && project) {
    const leaveOut = new Set(excluded);
    if (wantsOtherReviewer && !stepAgentId) {
      const pool = eligible.filter(p => !excluded.has(p.id));
      const sameFamily = pool.filter(p => builderFamilies.has(familyOf(p.agent, p.model)));
      const sameModel = pool.filter(p => builderModels.has(modelIdentity(p.agent, p.model)));
      const drop = sameFamily.length < pool.length ? sameFamily : (sameModel.length < pool.length ? sameModel : []);
      for (const p of drop) leaveOut.add(p.id);
    }
    const hit = indexPickFor(service, project, { kind:ModelRule.ROLE_TO_KIND[step.role] || "", exclude:[...leaveOut] });
    if (hit) pushCandidate(hit.preset?.id ? byId.get(hit.preset.id) || hit.preset : byId.get(hit.id) || service.presets?.get?.(hit.id), "index");
    indexAnswered = candidates.some(p => origins.get(p.id) === "index");
  }

  // A checking step the Agent index had no answer for: reviewerFor's pick (Spec 3.5 #3).
  if (!indexAnswered && step.isChecking && !stepAgentId && !roleUsable && rules.differentReviewer !== false && service.reviewerFor) {
    const checkedWork = (step.checks || []).map(id => (step.loopId ? runState?.worksByRoundStep?.get(roundStepKey(id, round)) : null) || runState?.worksByStep?.get(id)).filter(Boolean).at(-1) || null;
    const picked = service.reviewerFor(project, slug, { doc, target:checkedWork });
    if (picked?.preset) pushCandidate(picked.preset, "review");
  }

  // Line's first Work's agent.
  if (runState?.firstPresetId) pushPresetId(runState.firstPresetId, "first");
  else if (runState?.firstAgent) pushByRunner(runState.firstAgent, "first");

  // Default saved agent.
  if (presetSnap.default) pushPresetId(presetSnap.default, "default");

  // Every other eligible saved agent.
  for (const p of eligible) pushCandidate(p, "available");

  const firstCandidate = candidates[0] || null;
  if (!firstCandidate) {
    return {
      wait:true,
      retryAt:clockNow() + REACTIVE_DEFAULT_TTL_MS,
      waitFor:"an available agent",
      note:"No available agent found",
    };
  }

  // 2. Out of usage (Spec 3.5 #2).
  const blockedInfo = new Map();
  let live = candidates;
  if (rules.switchOnLimit !== false && service.agentQuotas?.quotaBlockForPreset) {
    live = [];
    for (const p of candidates) {
      const q = service.agentQuotas.quotaBlockForPreset(p, clockNow());
      if (q?.blocked) blockedInfo.set(p.id, q);
      else live.push(p);
    }
  }

  // 3. Worker and reviewer differ (Spec 3.5 #3).
  let sameModelNote = "";
  // A model the person set for the review itself is kept, even when it is the one that did the work.
  const chosenReviewer = Boolean(stepAgentId && live[0]?.id === stepAgentId);
  if (wantsOtherReviewer && live.length && !chosenReviewer) {
    const diffFam = live.filter(p => !builderFamilies.has(familyOf(p.agent, p.model)));
    if (diffFam.length) {
      live = diffFam;
    } else {
      const diffMod = live.filter(p => !builderModels.has(modelIdentity(p.agent, p.model)));
      if (diffMod.length) {
        live = diffMod;
      } else {
        sameModelNote = "checked by the same AI: no other model free";
      }
    }
  }

  // 4. Take the first candidate left; inside the step's role list, the first model not running a job (pickInOrder).
  if (live.length) {
    let chosen = live[0];
    const roleSet = new Set(roleList);
    // Pinned only when the pick really came from the step's own model, an earlier Work it continues, or Step 1's model;
    // a loop's round 1 has no earlier round, so its role-list pick still spreads load.
    const pinnedFirst = ["step", "continue", "same"].includes(origins.get(chosen.id));
    if (!pinnedFirst && roleList.length > 1 && roleSet.has(chosen.id)) {
      const liveRole = live.filter(p => roleSet.has(p.id));
      if (liveRole.length > 1) {
        chosen = pickRoleModelForLoad(service, liveRole, {
          excludeKey:project && slug ? service.key(project, slug) : "",
          excludeStepId:step.id || "",
        }) || chosen;
      }
    }
    if (!stepAgentId && step.type === "grill") {
      chosen = capGrillPreset(service, wfRec, step, chosen);
    }
    let ranWith = "";
    let insteadOf = "";
    if (chosen.id !== firstCandidate.id) {
      const firstBlock = blockedInfo.get(firstCandidate.id);
      if (firstBlock) {
        const clock = formatClock(firstBlock.resetsAt);
        ranWith = presetLabel(chosen);
        insteadOf = `${presetLabel(firstCandidate)} (out of usage${clock ? ` until ${clock}` : ""})`;
      } else if (excluded.has(firstCandidate.id)) {
        ranWith = presetLabel(chosen);
        insteadOf = `${presetLabel(firstCandidate)} (hit usage limit)`;
      }
    }
    return {
      preset:chosen,
      selection:chosen.id !== live[0].id ? "load" : origins.get(chosen.id),
      agent:chosen.agent,
      firstCandidate,
      ranWith,
      insteadOf,
      note:sameModelNote,
    };
  }

  // 5. Nobody left: wait until earliest resetsAt or +5h (Spec 3.5 #5).
  const resets = [...blockedInfo.values()]
    .map(b => Number(b.resetsAt) || 0)
    .filter(t => t > 0);
  const retryAt = resets.length ? Math.min(...resets) : clockNow() + REACTIVE_DEFAULT_TTL_MS;
  const waitFor = presetLabel(firstCandidate);
  return {
    wait:true,
    retryAt,
    waitFor,
    note:`Waiting for ${waitFor}`,
  };
}
// The role list's model by the one rule (model-rule.js): the first not running a job; when all are, the least busy, the earlier on a tie.
function busyCounter(service, { excludeKey = "", excludeStepId = "" } = {}) {
  if (typeof service?.orchestrator?.runningPresetCounts === "function") {
    return service.orchestrator.runningPresetCounts({ excludeKey, excludeStepId });
  }
  const byPreset = new Map(), byRunner = new Map();
  for (const [key, run] of (service?.localRunEntries?.() || [])) {
    if (!run || run.stopping || run.autopilotChoosing) continue;
    if (excludeKey && key === excludeKey && (!excludeStepId || run.stepId === excludeStepId)) continue;
    const pid = String(run.presetId || service?.stepPresets?.get?.(`${key}:${run.stepId}`) || "").trim();
    if (pid) byPreset.set(pid, (byPreset.get(pid) || 0) + 1);
    else if (run.agent) byRunner.set(run.agent, (byRunner.get(run.agent) || 0) + 1);
  }
  return p => (p?.id ? (byPreset.get(p.id) || 0) : 0) + (p?.agent ? (byRunner.get(p.agent) || 0) : 0);
}
function pickRoleModelForLoad(service, orderedReady, opts = {}) {
  if (!Array.isArray(orderedReady) || !orderedReady.length) return null;
  if (orderedReady.length === 1) return orderedReady[0];
  return ModelRule.pickInOrder(orderedReady, busyCounter(service, opts));
}
// The Agent index's pick for a kind (orchestrator.indexPick, the rule's third level), or null.
function indexPickFor(service, project, opts) {
  if (!project || typeof service?.orchestrator?.indexPick !== "function") return null;
  try { return service.orchestrator.indexPick(project, opts) || null; } catch { return null; }
}
// The model for a workflow's Step 1 by the one rule: its own; else its role's list in the person's order (the first not running a job);
// else (the list is empty or none of it can run), given a project, the Agent index for the role's kind. Null when there is none, or it is the model `running` already.
// `running` is the agent (and saved agent) that would otherwise do Step 1. `selectionOrigin` is "step", "role" or "index".
function step1Preset(service, wfRec, running = {}, { project = null, excludeKey = "", excludeStepId = "", forHandover = false, indexMemo = null } = {}) {
  const step1 = wfRec?.workflow?.steps?.[0];
  if (!step1) return null;
  const own = String(wfRec.stepAgents?.[step1.id]?.agent || "");
  const same = step1.model === "same";
  const role = same ? [] : ModelRule.roleListFor(service.workflows?.getRoles?.() || {}, step1.role);
  const saved = service.presets?.list?.()?.presets || [];
  const here = new Set((service.agents?.available?.() || []).filter(a => a && a.available && a.runs !== false).map(a => a.id));
  const now = typeof service.now === "function" ? service.now() : Date.now();
  const heedLimits = service.workflows?.getRules?.().switchOnLimit !== false;
  const hasSaved = saved.some(p => p && !p.auto && p.available !== false && here.has(p.agent));
  const isDelegatable = p => p.allowDelegation !== false || (p.auto && !hasSaved);
  const isReady = p => Boolean(p && p.available !== false && here.has(p.agent) && isDelegatable(p) && !(heedLimits && service.agentQuotas?.quotaBlockForPreset?.(p, now)?.blocked));
  const resolvePreset = id => service.presets?.get?.(id) || saved.find(p => p.id === id) || null;
  let preset = null;
  let origin = "";
  if (own) {
    const ownPreset = resolvePreset(own);
    if (isReady(ownPreset)) { preset = ownPreset; origin = "step"; }
  }
  if (!preset && role.length) {
    const readyRole = [...new Set(role)].map(resolvePreset).filter(isReady);
    preset = pickRoleModelForLoad(service, readyRole, { excludeKey, excludeStepId });
    if (preset) origin = "role";
  }
  if (!preset && !same && project) {
    const kind = ModelRule.ROLE_TO_KIND[step1.role] || "";
    let hit;
    if (indexMemo && indexMemo.has(kind)) hit = indexMemo.get(kind);
    else {
      hit = indexPickFor(service, project, { kind, excludeKey, excludeStepId });
      if (indexMemo) indexMemo.set(kind, hit);
    }
    const found = hit ? (hit.preset?.id ? resolvePreset(hit.preset.id) || hit.preset : resolvePreset(hit.id)) : null;
    if (isReady(found)) { preset = found; origin = "index"; }
  }
  if (!preset) return null;
  if (origin !== "step" && !forHandover && step1.type === "grill") {
    preset = capGrillPreset(service, wfRec, step1, preset);
  }
  preset = { ...preset, selectionOrigin:origin, ...(origin !== "step" && step1.role ? { agentRole:step1.role } : {}) };
  if (preset.agent !== running.agent) return preset;
  const sameModel = running.preset && (
    (!preset.effortOverride && running.preset.id === preset.id && String(running.preset.effort || "") === String(preset.effort || ""))
    || (String(running.preset.model || "") === String(preset.model || "") && String(running.preset.effort || "") === String(preset.effort || ""))
  );
  return sameModel ? null : preset;
}
// The listed workflows whose Step 1 goes to another model than the one choosing: id → saved agent.
// The Agent index is read at most once per kind in one call (its scores are costly).
function step1Handovers(service, running = {}, { project = null } = {}) {
  const out = new Map();
  const indexMemo = new Map();
  for (const rec of service.workflows?.listAll?.() || []) {
    if (!rec.enabled || !rec.valid || !rec.workflow) continue;
    const preset = step1Preset(service, rec, running, { project, forHandover:true, indexMemo });
    if (preset) out.set(rec.id, preset);
  }
  return out;
}
// On Autopilot the coordinator keeps Step 1 and hands it on: which agent the person set for it (its own or its role's), of those it may hand work to.
function coordinatorSays(service, running, only = "", { project = null } = {}) {
  const items = [...step1Handovers(service, running, { project })]
    .filter(([id, preset]) => (!only || id === only) && preset.allowDelegation !== false && (preset.selectionOrigin === "step" || preset.selectionOrigin === "role"))
    .map(([id, preset]) => `${id} → ${presetLabel((service.presets?.list?.()?.presets || []).find(p => p.id === preset.id) || preset)}`);
  return items.length ? `The person set the agent for a workflow's Step 1: ${items.join("; ")}. Give that Step 1 to it as a part, even a small one.` : "";
}

module.exports = { agentFor, step1Preset, step1Handovers, coordinatorSays };
