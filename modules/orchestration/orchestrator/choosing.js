"use strict";
// Choosing an agent for a Work or a role.
const { finishSteps, runSteps } = require("../../insights/stats-view.js");
const { labelMs } = require("../../../packages/shared/work-times.js");
const { concreteModel, priceModelOf } = require("../../../packages/shared/work-pricing.js");
const { failure, clip } = require("../../projects/store.js");
const { jobKind } = require("../../../packages/language/job-kind.js");
const ModelRule = require("../../ratings/model-rule.js");
const { normalizeScope, resolveWorkScope } = require("../../../packages/language/job-scope.js");
const { allLines, isWork } = require("./words.js");
const { storedKind } = require("./kinds.js");
const { median } = require("./scores.js");

function addChoosing(orch) {
  // What this project's jobs usually are: one kind in 4 of 10 of its recorded Works, from ten Works on.
  function usualKind(project) {
    const since = Date.now() - orch.ROUTE_DAYS * 86400000, counts = new Map();
    for (const r of orch.recordsOf(project)) {
      const kind = storedKind(r.kind);
      if (kind && !(Date.parse(r.at) < since)) counts.set(kind, (counts.get(kind) || 0) + 1);
    }
    const total = [...counts.values()].reduce((a, b) => a + b, 0), top = [...counts].sort((a, b) => b[1] - a[1])[0];
    return top && total >= 10 && top[1] / total >= 0.4 ? top[0] : "";
  }
  // What happened lately to the agent apps on this computer: this project and the others open here.
  function autoRecent(project, now) {
    const since = now - orch.AUTO.most * 3600000, works = [];
    const others = (orch.service.store?.projects || []).filter(p => p && p.id !== project.id).map(p => orch.service.states?.get(p.id)?.state).filter(Boolean);
    for (const state of [orch.stateOf(project), ...others]) for (const l of allLines(state)) for (const s of l.stations) {
      if (!isWork(s) || s.state === "todo") continue;
      const at = s.endedAt || s.startedAt || 0, resetsAt = s.resetsAt ? (Number(s.resetsAt) || Date.parse(s.resetsAt) || 0) : 0;
      if (!(at >= since)) continue;
      const trouble = s.state === "done" ? "" : s.stopWhy === "limit" ? "limit"
        : (s.stopWhy === "error" || (s.state === "error" && !s.stopWhy)) && !/^PenEcho closed while this was running/.test(s.why || "") ? "error" : "";
      const until = trouble === "limit" && resetsAt ? Math.min(resetsAt, at + orch.AUTO.most * 3600000) : at + orch.AUTO.hours * 3600000;
      works.push({ runner:s.agent || "", model:concreteModel(priceModelOf(s)), state:s.state, trouble:until > now ? trouble : "", resetsAt, until, at });
    }
    const running = (orch.service.localRunEntries?.() || []).map(([, run]) => run).filter(run => run && !run.stopping).map(run => run.agent || "");
    return { works, running };
  }
  function scoredRows(presets, { kind, targetScope, context, recent, handoff = 0, share = false, worker = false }) {
    return presets.map(p => {
      const preset = orch.presetRow(p), row = orch.judge(preset, context, kind, targetScope, { handoff, share, worker });
      // A Work on a model nobody named ran on the app's own choice: counted as this one's.
      const fits = w => !w.model || !row.model || orch.sameModel(w.model, row.model);
      // Limits and errors are its app's, whichever model met them. They are over once it finished a Work of its own after them.
      const mine = recent.works.filter(w => w.runner === preset.runner), fineAt = Math.max(0, ...mine.filter(w => w.state === "done" && fits(w)).map(w => w.at));
      const trouble = mine.filter(w => w.trouble && w.at > fineAt), limits = trouble.filter(w => w.trouble === "limit");
      let out = limits.length ? "limit" : trouble.length ? "error" : null;
      let said = limits.some(w => w.resetsAt), back = Math.max(0, ...limits.map(w => w.resetsAt || w.until)), quotaReason = "";
      const block = orch.service.agentQuotas?.quotaBlockForPreset?.({ ...p, agent:p.agent || preset.runner, model:p.model || p.effectiveModel || row.model || "" });
      if (block?.manualAllow) {
        out = null;
        said = false;
        back = 0;
        quotaReason = "";
      } else if (block?.blocked) {
        if (!out) {
          out = block.kind === "credits" ? "credits" : "limit";
          quotaReason = block.reason || "";
        }
        back = Math.max(back, block.resetsAt || 0);
        said = said || Boolean(block.resetsAt);
      }
      return { p, row, score:row.qualityPoints - (row.provenKind ? 0 : orch.AUTO.unproven),
        busy:recent.running.filter(runner => runner === preset.runner).length, out,
        errors:trouble.length - limits.length, own:trouble.some(fits), said, back, ...(quotaReason ? { quotaReason } : {}) };
    });
  }
  const byId = (a, b) => a.p.id.localeCompare(b.p.id);
  const byTime = (a, b) => a.row.qualityAdjustedMinutes - b.row.qualityAdjustedMinutes;
  const byQuality = (a, b) => b.row.qualityPoints - a.row.qualityPoints;
  const setupTiming = ({ row }) => row.timingBasis === "exact" || row.timingBasis === "setup_scope";
  // Saved agents eligible for PenEcho Auto: available, shown in pickers, and not excluded from orchestrator assignments
  // (falling back to automatic runner entries only when no available saved presets exist on this computer yet).
  function autoCandidates(presets = orch.service.presets?.list()?.presets || []) {
    const hasSaved = presets.some(p => !p.auto && p.available);
    return presets.filter(p => p.available && p.showInPicker !== false && (!hasSaved || (!p.auto && p.allowDelegation !== false)));
  }
  // Unified 8-language jobKind resolution with SQLite playbook exemplar fallback when words alone yield no kind.
  const classifyKind = (text, opts = {}) => (orch.service?.askIntent?.kind ? orch.service.askIntent.kind(text, opts) : jobKind(text, opts));
  const KIND_TO_WORKFLOW_ROLE = ModelRule.KIND_TO_ROLE;
  const ROLE_TO_KIND = ModelRule.ROLE_TO_KIND;
  // Legacy: workflow-run.js split role models at 2 running jobs until it moves to ModelRule.pickInOrder. Auto and Subtasks no longer use it.
  const ROLE_SPLIT_AT = 2;
  const roleIdOf = value => { const k = String(value || "").trim().toLowerCase(); return KIND_TO_WORKFLOW_ROLE[k] || k; };
  // Kinds are shown by their Agent index names (Plan, Research, Design, Build, Check, Write); other roles by their workflow names.
  const kindLabel = kind => kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : "All steps";
  const roleLabel = roleId => {
    const kind = Object.keys(KIND_TO_WORKFLOW_ROLE).find(k => KIND_TO_WORKFLOW_ROLE[k] === roleId);
    if (kind) return kindLabel(kind);
    const named = orch.service.workflows?.roleNames?.()?.[roleId];
    return String(named || (roleId ? roleId.charAt(0).toUpperCase() + roleId.slice(1) : "All steps"));
  };
  // The Settings → Models list that answers for a role (its own, else its fallback role's) and the role it came from.
  function roleListOf(rolesMap, roleId) {
    const roles = rolesMap && typeof rolesMap === "object" ? rolesMap : {};
    const ids = [...new Set(ModelRule.roleListFor(roles, roleId).map(id => String(id || "").trim()).filter(Boolean))];
    const own = Array.isArray(roles[roleId]) && roles[roleId].some(Boolean);
    return { ids, from:own || !ids.length ? roleId : ModelRule.ROLE_FALLBACK[roleId] || roleId };
  }

  // skip(key, run): runs the caller counts another way (Subtasks count their own child Works from the Lines).
  function runningPresetCounts({ excludeKey = "", excludeStepId = "", skip = null } = {}) {
    const byPreset = new Map(), byRunner = new Map();
    for (const [key, run] of (orch.service.localRunEntries?.() || [])) {
      if (!run || run.stopping || run.autopilotChoosing) continue;
      if (excludeKey && key === excludeKey && (!excludeStepId || run.stepId === excludeStepId)) continue;
      if (skip && skip(key, run)) continue;
      const pid = String(run.presetId || orch.service.stepPresets?.get?.(`${key}:${run.stepId}`) || "").trim();
      if (pid) byPreset.set(pid, (byPreset.get(pid) || 0) + 1);
      else if (run.agent) byRunner.set(run.agent, (byRunner.get(run.agent) || 0) + 1);
    }
    const count = preset => {
      if (!preset) return 0;
      const id = typeof preset === "string" ? preset : preset.id;
      const runner = typeof preset === "string" ? "" : (preset.agent || preset.runner || "");
      return (id ? (byPreset.get(id) || 0) : 0) + (runner ? (byRunner.get(runner) || 0) : 0);
    };
    // Several presets that are one model (a Subtask group): each preset's jobs, and a job that names only its runner once.
    count.ofAll = presets => {
      const ids = new Set(), runners = new Set();
      for (const p of presets || []) { if (p?.id) ids.add(p.id); const runner = p?.agent || p?.runner; if (runner) runners.add(runner); }
      return [...ids].reduce((n, id) => n + (byPreset.get(id) || 0), 0) + [...runners].reduce((n, r) => n + (byRunner.get(r) || 0), 0);
    };
    return count;
  }

  function pickRoleCandidate(orderedReady, busyOf, splitAt = ROLE_SPLIT_AT) {
    if (!Array.isArray(orderedReady) || !orderedReady.length) return null;
    const under = orderedReady.find(item => busyOf(item) < splitAt);
    if (under) return under;
    let best = orderedReady[0], bestBusy = busyOf(best);
    for (let i = 1; i < orderedReady.length; i++) {
      const b = busyOf(orderedReady[i]);
      if (b < bestBusy) { best = orderedReady[i]; bestBusy = b; }
    }
    return best;
  }

  // Pure measured finish time (median minutes) per saved preset and workflow role across loaded local projects.
  // Named role lists keep the person's own order (times are only shown); the pooled "" list is ranked fastest first.
  const roleMemo = new Map();
  function orderRoleModels(rolesMap, opts) {
    return finishSteps(roleSteps(rolesMap, opts));
  }
  function orderRoleModelsAsync(rolesMap, opts) {
    return runSteps(roleSteps(rolesMap, opts, true));
  }
  function* roleSteps(rolesMap, { project = null } = {}, cooperative = false) {
    const raw = rolesMap && typeof rolesMap === "object" ? rolesMap : {};
    const entries = Object.entries(raw).filter(([, list]) => Array.isArray(list));
    if (!entries.length) return { roles:{}, roleTimes:{} };

    const projects = [];
    const seenProj = new Set();
    const pushProj = p => {
      if (!p || !p.id || p.myCanvases || seenProj.has(p.id)) return;
      seenProj.add(p.id);
      projects.push(p);
    };
    if (project) pushProj(project);
    for (const p of (orch.service.store?.projects || [])) pushProj(p);

    const presetsList = orch.service.presets?.list?.()?.presets || [];
    const labels = orch.feedbackLabelsVer();
    const key = labels === "" ? "" : JSON.stringify([raw, presetsList, orch.pricesKept().key, orch.recordsVersion,
      labels, orch.loadedRevs(projects), Math.floor(Date.now() / 3600000), !!orch.service.foldersHeld]);
    const hit = orch.memoGet(roleMemo, key);
    if (hit) return hit;
    const anyCached = orch.service.states instanceof Map && orch.service.states.size > 0;
    function* collectTimed(since) {
      const byRunner = new Map();
      for (const proj of projects) {
        const cached = orch.service.states instanceof Map ? orch.service.states.get(proj.id)?.state || null : null;
        if (orch.service.foldersHeld && !cached) continue;
        let state = cached;
        if (!cooperative && !state && (proj === project || !anyCached)) {
          try { state = orch.stateOf(proj); } catch { state = null; }
        }
        if (!state) continue;
        let hist = [];
        const opts = { since, state, skipExperience:true };
        try {
          hist = cooperative ? yield* orch.historySteps(proj, opts) : orch.api.history(proj, opts);
        } catch { hist = []; }
        for (const w of hist) {
          yield;
          if (w.trivial || w.s.state !== "done" || w.workChildCount || ["split", "delegate"].includes(w.workRoute)) continue;
          const minutes = orch.elapsedMinutes(w.s);
          if (!(minutes > 0)) continue;
          const runner = String(w.s.agent || "").trim();
          if (!runner) continue;
          if (!byRunner.has(runner)) byRunner.set(runner, []);
          byRunner.get(runner).push({
            preset:String(w.preset || ""),
            model:w.model || "",
            effort:w.effort || "",
            selectedModel:w.s.selected ? w.s.selected.model : (w.r?.selectedModel ?? w.r?.model),
            selectedEffort:w.s.selected ? w.s.selected.effort : w.r ? w.r.effort : w.effort,
            kind:w.kind || "",
            isReview:Boolean(w.isReview),
            workflowRole:String(w.r?.workflowRole || "").toLowerCase(),
            at:w.s.startedAt || labelMs(w.s.when) || 0,
            minutes,
          });
        }
      }
      return byRunner;
    }

    let byRunner = yield* collectTimed(orch.routingSince());
    if (!byRunner.size) byRunner = yield* collectTimed(0);

    const presetById = new Map(presetsList.map(p => [p.id, p]));
    const configuredModelCache = new Map();
    const configuredEffortCache = new Map();
    const configuredModelFor = runner => {
      if (!configuredModelCache.has(runner)) configuredModelCache.set(runner, orch.service.agents?.configuredModel?.(runner) || "");
      return configuredModelCache.get(runner);
    };
    const configuredEffortFor = (runner, model) => {
      const k = `${runner}\0${model}`;
      if (!configuredEffortCache.has(k)) configuredEffortCache.set(k, orch.service.agents?.configuredEffort?.(runner, model) || "");
      return configuredEffortCache.get(k);
    };

    const matchedWorksCache = new Map();
    const matchedForPreset = id => {
      if (matchedWorksCache.has(id)) return matchedWorksCache.get(id);
      const p = presetById.get(id) || orch.service.presets?.get?.(id) || null;
      if (!p) { matchedWorksCache.set(id, []); return []; }
      const runner = String(p.agent || p.runner || "").trim();
      const mine = byRunner.get(runner) || [];
      if (!mine.length) { matchedWorksCache.set(id, []); return []; }
      const selected = concreteModel(p.model);
      const defaultModel = !selected ? concreteModel(configuredModelFor(runner)) : "";
      const effectiveEffort = String(p.effort || configuredEffortFor(runner, p.model || "") || "").trim();
      const sameEffVal = (a, b) => orch.setupEffort(a) === orch.setupEffort(b);
      const usesDefault = w => !concreteModel(w.selectedModel);
      const sameEffort = effectiveEffort
        ? w => Boolean(w.effort) && sameEffVal(w.effort, effectiveEffort)
        : w => String(w.selectedEffort || "") === "";
      const effortFits = w => !effectiveEffort || !w.effort || sameEffVal(w.effort, effectiveEffort);
      const ownEffort = effectiveEffort ? effortFits : w => !String(w.selectedEffort || "");
      const latestDefault = !selected && !defaultModel
        ? mine.filter(w => w.model && usesDefault(w) && (w.preset === p.id ? ownEffort(w) : sameEffort(w)))
          .reduce((a, w) => (w.at > (a?.at || 0) ? w : a), null)
        : null;
      const target = selected || defaultModel || latestDefault?.model || "";
      const latestAlias = target && !latestDefault && /^[a-z]+$/i.test(target)
        ? mine.filter(w => !orch.exactModel(w.model, target) && orch.sameModel(w.model, target) && sameEffort(w))
          .reduce((a, w) => (w.at > (a?.at || 0) ? w : a), null)
        : null;
      const resolved = latestAlias?.model || target;
      const fits = resolved ? w => orch.exactModel(w.model, resolved) : usesDefault;
      const matched = mine.filter(w =>
        w.preset === p.id
          ? (fits(w) && ownEffort(w))
          : (fits(w) && (!latestDefault || usesDefault(w)) && sameEffort(w))
      );
      matchedWorksCache.set(id, matched);
      return matched;
    };

    const finishMinutesFor = (roleId, presetId) => {
      const matched = matchedForPreset(presetId);
      if (!matched.length) return null;
      const key = String(roleId || "").toLowerCase();
      const isReviewRole = key === "review" || key === "second-opinion";
      const kind = ROLE_TO_KIND[key] || "";
      // Pooled Autopilot uses the general median across roles, including reviews only when no other runs match.
      const rolePool = !key ? [] : isReviewRole
        ? matched.filter(w => w.isReview || w.kind === "check")
        : kind
          ? matched.filter(w => !w.isReview && w.kind === kind)
          : matched.filter(w => !w.isReview && w.workflowRole === key);
      const generalPool = isReviewRole
        ? matched
        : (() => { const nonRev = matched.filter(w => !w.isReview); return nonRev.length ? nonRev : matched; })();
      const pool = rolePool.length >= 2 ? rolePool : (generalPool.length ? generalPool : rolePool);
      if (!pool.length) return null;
      const mins = median(pool.map(w => w.minutes));
      return Number.isFinite(mins) && mins > 0 ? mins : null;
    };

    const orderedRoles = {};
    const roleTimes = {};
    for (const [roleId, list] of entries) {
      const clean = list.map(x => String(x || "").trim()).filter(Boolean);
      const times = {};
      const indexed = clean.map((id, idx) => {
        const mins = finishMinutesFor(roleId, id);
        if (mins != null) times[id] = mins < 1 ? Math.max(0.01, orch.round(mins, 2)) : orch.round(mins, 1);
        return { id, idx, mins };
      });
      // A named role keeps the order the person set; only the pooled list ("", Autopilot) is ranked by finish time.
      if (!roleId) indexed.sort((a, b) => {
        const am = a.mins != null ? a.mins : Infinity;
        const bm = b.mins != null ? b.mins : Infinity;
        return (am - bm) || (a.idx - b.idx);
      });
      orderedRoles[roleId] = indexed.map(x => x.id);
      if (Object.keys(times).length) roleTimes[roleId] = times;
    }
    return orch.memoSet(roleMemo, key, { roles:orderedRoles, roleTimes });
  }

  // A saved agent's name for a reason, with the model and effort it runs on when its name does not say them.
  function presetLabel(p, row) {
    const base = String(p.name || "").trim();
    const autoName = orch.service.presets?.nameFor?.(p);
    if (!p.auto && autoName && base && base !== autoName) return base;
    const low = base.toLowerCase();
    const model = !p.model ? String(row?.model || "").trim() : "";
    const effort = !p.effort ? String(row?.effort || "").trim() : "";
    const escRe = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const extras = [
      model && !low.includes(model.toLowerCase()) ? model : "",
      effort && !new RegExp(`(?:^|[·\\s(])${escRe(effort)}\\s+effort(?:$|[·\\s)])`, "i").test(base) ? `${effort} effort` : "",
    ].filter(Boolean);
    return extras.length ? [base, ...extras].join(" · ") : base;
  }
  // The Agent index level of the model rule (ModelRule.pickFromIndex) over scored rows: within AUTO.near points of the best, the
  // fastest one not running a job. `keep` (the model already on the Line) only breaks an exact tie of points and time.
  function indexChoice(ready, busyOf, { keep = "" } = {}) {
    const ordered = keep ? [...ready.filter(r => r.p.id === keep), ...ready.filter(r => r.p.id !== keep)] : ready;
    const hit = ModelRule.pickFromIndex(ordered.map(r => ({ id:r.p.id, points:r.row.qualityPoints, minutes:r.row.effectiveMinutes, r })),
      { busyOf:x => busyOf(x.r.p), near:orch.AUTO.near });
    return hit ? { r:hit.row.r, band:hit.band.map(x => x.r), why:hit.why } : null;
  }
  const jobCount = n => `${n} ${n === 1 ? "job" : "jobs"}`;
  // → { id, name, kind, scope, from, source, why }: the saved agent to start, what the job was taken to be and from which words, which
  // level of the model rule chose it ("role": Settings → Models; "index": the Agent index; "any": every ready one is out) and why.
  // `kind` and `scope` are given when something has read the request already (autopilot.js: the category and hard → heavy, common →
  // standard); `role` is the workflow role whose list answers (else the kind's); `preferredByRole` defaults to Settings → Models;
  // `exclude` are models tried for this job; `keep` is the model already working on the Line, which wins an exact tie.
  function autoPreset(project, { text = "", make = null, preferredByRole = null, role = "", kind:givenKind = "", scope:givenScope = "", exclude = [], keep = "" } = {}) {
    const saved = orch.service.presets?.list() || {}, skip = new Set(exclude.filter(Boolean)), can = autoCandidates(saved.presets || []).filter(p => !skip.has(p.id));
    if (!can.length) throw failure("BAD_AGENT", skip.size ? "No other agent is left to try." : "PenEcho Auto has no agent to start. Turn on Auto-assign for a visible preset in Settings → Agents.");
    const forced = storedKind(givenKind);
    const guess = forced ? { kind:forced, from:[] } : classifyKind(text, { make, usual:usualKind(project) }), kind = guess.kind;
    const scopeInfo = normalizeScope(givenScope) ? { scope:normalizeScope(givenScope), trivial:false } : resolveWorkScope({ askText:text, kind, hasCanvas:Boolean(make) });
    const targetScope = scopeInfo.trivial ? "light" : scopeInfo.scope;
    const now = Date.now(), rows = scoredRows(can, { kind, targetScope, context:orch.planContext(project), recent:autoRecent(project, now) });
    const count = (n, one = "Work") => `${n} ${n === 1 ? one : `${one}s`}`;
    const isDefault = r => r.p.id === saved.default;
    const byDefault = (a, b) => Number(isDefault(b)) - Number(isDefault(a));
    rows.sort((a, b) => b.score - a.score || byDefault(a, b) || byId(a, b));
    let ready = rows.filter(r => !r.out);
    const allReady = ready;
    if (targetScope !== "light" && ready.some(r => !r.row.lightOnly)) ready = ready.filter(r => !r.row.lightOnly);
    const busyOf = runningPresetCounts();
    // 2. The models set for this kind in Settings → Models, in the person's order: the first not running a job.
    const roles = preferredByRole && typeof preferredByRole === "object" ? preferredByRole : (orch.service.workflows?.getRoles?.() || {});
    const list = roleListOf(roles, roleIdOf(role || kind));
    const listed = list.ids.map(id => allReady.find(r => r.p.id === id)).filter(Boolean);
    const roleHit = ModelRule.pickInOrder(listed, r => busyOf(r.p));
    // 3. Else the Agent index for this kind. 4. Else every ready one is out: an error on another model, then credit-overage over
    // hard limit, then the earliest known limit reset.
    const indexHit = roleHit ? null : indexChoice(ready, busyOf, { keep });
    const outRank = r => r.out === "error" ? 0 : r.out === "credits" ? 1 : r.out === "limit" ? 2 : -1;
    const said = rows.some(r => r.said), backAt = r => r.out === "error" ? Number(r.own) : said ? r.back : Number(!isDefault(r));
    const top = roleHit || indexHit?.r || [...rows].sort((a, b) => outRank(a) - outRank(b) || backAt(a) - backAt(b))[0];
    const source = roleHit ? "role" : indexHit ? "index" : "any";
    const n = Math.round(top.row.expN || 0), shown = Math.round(top.row.qualityPoints);
    const lightNote = targetScope !== "light" && top.row.lightOnly ? " (Light only)" : "";
    const rated = !n ? `no reactions of yours to it yet, so it starts at ${shown}/100${top.row.cloudStart != null ? " from penecho.ai" : ""}`
      : `Experience Rate ${shown}/100 on ${count(n)} you reacted to${lightNote}`;
    const topName = presetLabel(top.p, top.row);
    const against = r => r.out === "credits" ? "its weekly limit was reached and would spend extra credits"
      : r.out === "limit" ? "it reached its usage limit" : r.out ? `${count(r.errors)} of its app stopped with an error in the last ${orch.AUTO.hours} hours`
      : `${jobCount(busyOf(r.p))} running`;
    const overOf = passed => passed.length ? ` Passed over: ${passed.slice(0, 2).join("; ")}${passed.length > 2 ? `; and ${passed.length - 2} more` : ""}.` : "";
    let why;
    if (roleHit) {
      const before = listed.slice(0, listed.indexOf(roleHit)).filter(r => busyOf(r.p) > 0);
      const topBusy = busyOf(roleHit.p);
      const note = topBusy > 0 ? ` (all ${listed.length} set were running a job: the least busy, the earlier on a tie)`
        : before.length ? ` (${before.map(r => `${presetLabel(r.p, r.row)} had ${jobCount(busyOf(r.p))} running`).join("; ")})` : "";
      const outListed = list.ids.map(id => rows.find(r => r.p.id === id)).filter(r => r && r.out).map(r => `${presetLabel(r.p, r.row)} (${against(r)})`);
      why = `${topName}: set for ${roleLabel(list.from)} in Settings → Models${note}; ${rated}.${overOf(outListed)}`;
    } else if (indexHit) {
      const minutesOf = r => Number.isFinite(Number(r.row.effectiveMinutes)) ? Number(r.row.effectiveMinutes) : Infinity;
      const passed = [...new Set([
        // The busy ones in the top band that would have come first; when the band was all busy and a free tier answered, all of them.
        ...indexHit.band.filter(r => r !== top && busyOf(r.p) > busyOf(top.p) && (minutesOf(r) <= minutesOf(top) || !indexHit.band.includes(top))),
        ...rows.filter(r => r.out && r.row.qualityPoints > top.row.qualityPoints),
      ].map(r => `${presetLabel(r.p, r.row)} (${against(r)})`))];
      why = `${topName}: Agent index · ${kindLabel(kind)}: ${indexHit.why}; ${rated}.${overOf(passed)}`;
    } else {
      const rule = rows.length > 1 ? " Every agent reached its usage limit or stopped with an error lately, so this one is tried."
        : ` It ${top.out === "credits" ? "reached its weekly limit and would spend extra credits" : top.out === "limit" ? "reached its usage limit" : "stopped with an error lately"} and is the only agent to start.`;
      why = `${topName}: ${rated}.${rule}`;
    }
    // Every one left is out of usage (not merely errored): when the earliest of them is back.
    const limited = source === "any" && (top.out === "limit" || top.out === "credits");
    const backs = rows.map(r => r.back).filter(t => t > 0);
    return { id:top.p.id, name:topName, kind, scope:targetScope, from:guess.from, source, why:clip(why, 600), ...(limited ? { limited:true, retryAt:backs.length ? Math.min(...backs) : 0 } : {}) };
  }
  // The Agent index level alone, for a workflow step with no model set for its role and the Settings → Models page (Parts 3 and 4):
  // → { preset, id, name, why } or null. With no project (Settings has none) the first project on this computer is the rating context.
  // The ratings are kept a short while per project and kind (they are slow to work out); who is running a job is read on every call.
  const indexMemo = new Map(), INDEX_MEMO_MS = 60000;
  function indexPick(project, { kind = "", exclude = [], excludeKey = "", excludeStepId = "" } = {}) {
    const proj = project || (orch.service.store?.projects || []).find(p => p && p.id && !p.myCanvases) || null;
    if (!proj) return null;
    const k = storedKind(kind);
    const saved = orch.service.presets?.list?.() || {}, presetsList = saved.presets || [];
    const labels = orch.feedbackLabelsVer();
    const key = labels === "" ? "" : JSON.stringify([proj.id, k, saved.default || "", presetsList, orch.pricesKept().key, orch.recordsVersion, labels,
      orch.loadedRevs(orch.service.store?.projects || []), Math.floor(Date.now() / 3600000), !!orch.service.foldersHeld]);
    let hit = orch.memoGet(indexMemo, key);
    if (hit && Date.now() - hit.at > INDEX_MEMO_MS) hit = undefined;
    if (!hit) {
      const can = autoCandidates(presetsList);
      const isDefault = r => r.p.id === saved.default;
      const rows = can.length ? scoredRows(can, { kind:k, targetScope:"standard", context:orch.planContext(proj), recent:autoRecent(proj, Date.now()) })
        .sort((a, b) => b.score - a.score || Number(isDefault(b)) - Number(isDefault(a)) || byId(a, b)) : [];
      hit = orch.memoSet(indexMemo, key, { at:Date.now(), rows });
    }
    const skip = new Set((Array.isArray(exclude) ? exclude : []).filter(Boolean));
    let ready = hit.rows.filter(r => !r.out && !skip.has(r.p.id));
    if (ready.some(r => !r.row.lightOnly)) ready = ready.filter(r => !r.row.lightOnly);
    const pick = indexChoice(ready, runningPresetCounts({ excludeKey, excludeStepId }));
    if (!pick) return null;
    const p = pick.r.p, name = presetLabel(p, pick.r.row);
    return { preset:orch.service.presets?.get?.(p.id) || p, id:p.id, name, why:`${name}: Agent index · ${kindLabel(k)}: ${pick.why}.` };
  }
  // Kept for callers of the old agent-first rule: Auto for the given kind (the Planning/Coding/Research pool is gone); null when no
  // agent is left.
  function autopilotAgent(project, { exclude = [], preferredByRole = null, text = "", make = null, kind = "", scope = "" } = {}) {
    try { return autoPreset(project, { text, make, kind, role:kind, scope, exclude, preferredByRole }); } catch { return null; }
  }
  // The saved agents that can read a request and answer in a line (autopilot.js), with the overall quality points and the average finish
  // time PenEcho has for each, and whether its app is out of usage. Ordered by the caller, who also knows the person's own pick.
  function readerRows(project) {
    const saved = orch.service.presets?.list() || {}, all = saved.presets || [];
    const can = autoCandidates(all).filter(p => p.answers);
    if (!can.length) return [];
    const rows = scoredRows(can, { kind:"", targetScope:"standard", context:orch.planContext(project), recent:autoRecent(project, Date.now()) });
    return rows.map(r => ({ id:r.p.id, name:r.p.name || r.p.id, agent:r.p.agent, points:r.row.qualityPoints, minutes:r.row.effectiveMinutes, out:r.out || "", isDefault:r.p.id === saved.default }));
  }
  // What the reader decided is the Work's kind and size, so its rating counts under them.
  function recordChoice(project, slug, work, { kind = "", scope = "", preset = null } = {}) {
    if (!project?.id || !slug || !work) return;
    const k = storedKind(kind), s = normalizeScope(scope);
    orch.record({ project:project.id, line:slug, work, ...(k ? { kind:k, kindSource:"autopilot" } : {}), ...(s ? { scope:s, scopeSource:"orchestrator" } : {}),
      ...(preset ? { preset:preset.id || "", presetName:preset.name || "", agent:preset.agent || "", model:preset.model || "", selectedModel:preset.model || "", effort:preset.effort || "" } : {}) });
  }
  const guessKind = (text, { make = null } = {}) => classifyKind(text, { make }).kind;
  const guessScope = (text, kind, { make = null } = {}) => { const info = resolveWorkScope({ askText:text, kind, hasCanvas:Boolean(make) }); return info.trivial ? "light" : info.scope; };
  // ---------- Sub-agents: unnamed assignments by model version and effort ----------
  // each: parts one model may hold at once when PenEcho picks from the band (nothing set for the kind in Settings → Models).
  const SUB = { near:5, minimum:75, each:1, few:5, trial:0.25 };
  // A task added to a Line with no agent named goes on with the Line's own agent up to this many parts at once (nextOnLine).
  const ON_LINE_EACH = 2;
  const reservations = new Map();
  const ROLES = ["execution", "decision"];
  Object.assign(orch, { usualKind, autoRecent, scoredRows, byId, byTime, byQuality, autoCandidates, classifyKind, KIND_TO_WORKFLOW_ROLE, ROLE_SPLIT_AT, roleLabel, roleListOf, runningPresetCounts, pickRoleCandidate, orderRoleModels, orderRoleModelsAsync, autoPreset, indexPick, autopilotAgent, readerRows, recordChoice, guessKind, guessScope, SUB, ON_LINE_EACH, reservations, ROLES });
}

module.exports = { addChoosing };
