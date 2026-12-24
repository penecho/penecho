"use strict";
// How well an agent fits a kind of work, from its results, time and cost.
const AgentIndex = require("../../ratings/agent-index.js");
const ExperienceSignal = require("../../ratings/experience-signal.js");
const ExperienceRating = require("../../../packages/shared/experience-rating.cjs");
const { labelMs } = require("../../../packages/shared/work-times.js");
const { concreteModel, priceModelOf } = require("../../../packages/shared/work-pricing.js");
const { SCOPES, normalizeScope } = require("../../../packages/language/job-scope.js");
const { isWork } = require("./words.js");
const { optionalScope, storedKind } = require("./kinds.js");
const { median } = require("./scores.js");

function addJudging(orch) {
  // A Work's routing evidence is the person's own M15 signal y (0, 0.5, 1), or none.
  const ratingOf = w => w.isReview || w.trivial || cutOff(w) || w.exp?.y == null ? null : w.exp.y;
  const atTier = (w, scope) => scope === "guided" ? w.scope === "guided" : SCOPES.indexOf(w.scope) >= SCOPES.indexOf(scope);
  const assignmentScope = w => {
    const scope = normalizeScope(w.r?.scope || w.s.scope);
    return SCOPES.includes(scope) ? scope : "standard";
  };
  const setupEffort = value => String(value || "").trim().toLowerCase();
  const exactModel = (a, b) => AgentIndex.modelKey(a) === AgentIndex.modelKey(b);

  function elapsedMinutes(s) {
    const isoSeconds = value => typeof value === "string" && /T\d\d:\d\d:\d\d/.test(value);
    const timestamp = value => typeof value === "number" ? value : isoSeconds(value) ? Date.parse(value) : NaN;
    const start = timestamp(s.startedAt), end = timestamp(s.endedAt);
    const took = String(s.took ?? "").trim();
    // The station may synthesize endedAt from the leading whole minutes or round it to a minute.
    const precise = isoSeconds(s.startedAt) && isoSeconds(s.endedAt) ||
      (start % 60000 && end % 60000 && (end - start) % 60000);
    if (precise && start > 0 && end > start && Number.isFinite(end)) return (end - start) / 60000;
    const parts = /^(?:(\d+(?:\.\d+)?)\s*(?:min(?:utes?)?|m))?\s*(?:(\d+(?:\.\d+)?)\s*(?:sec(?:onds?)?|s))?$/i.exec(took);
    const minutes = parts ? Number(parts[1] || 0) + Number(parts[2] || 0) / 60 : /^\d+(?:\.\d+)?$/.test(took) ? Number(took) : 0;
    return Number.isFinite(minutes) && minutes > 0 ? minutes : null;
  }

  function timeEstimate(context, preset, model, effort, kind, scope, worker) {
    const sameSetup = w => Boolean(model) && w.s.agent === preset.runner && exactModel(w.model, model) && setupEffort(w.effort) === setupEffort(effort);
    const size = scope === "guided" ? "standard" : scope;
    const timingScopes = worker
      ? [w => w.scope === "guided" && assignmentScope(w) === size, w => w.scope === size]
      : [w => w.scope === scope];
    let exact = [], picked = null;
    for (const matches of timingScopes) {
      const project = context.timed.filter(matches), setup = project.filter(sameSetup);
      const ofKind = rows => rows.filter(w => w.kind === kind);
      const specific = kind ? ofKind(setup) : setup;
      if (!exact.length) exact = specific;
      const pools = kind ? [
        ["exact", 3, specific],
        ["setup_scope", 5, setup],
        ["project_kind_scope", 5, ofKind(project)],
        ["project_scope", 5, project],
      ] : [["setup_scope", 3, setup], ["project_scope", 5, project]];
      picked ||= pools.find(([, min, rows]) => rows.length >= min);
    }
    return {
      medianMinutes:exact.length ? median(exact.map(w => w.minutes)) : null,
      exactTimingSamples:exact.length,
      timingBasis:picked?.[0] || "default",
      timingSamples:picked?.[2].length || 0,
      effectiveMinutes:picked ? median(picked[2].map(w => w.minutes)) : orch.DEFAULT_MINUTES[scope],
    };
  }
  // "opus" names the same model as "claude-opus-5-5"; "gpt-6-astra" is not "gpt-6.2-astra".
  function sameModel(a, b) {
    a = String(a || "").trim().toLowerCase(); b = String(b || "").trim().toLowerCase();
    if (!a || !b) return false;
    if (a === b) return true;
    const [short, long] = a.length < b.length ? [a, b] : [b, a];
    return /^[a-z]+$/.test(short) && long.split(/[-/_.\s]+/).includes(short);
  }
  const presetRow = p => p && { id:p.id, name:p.name || p.id, runner:p.agent || p.runner || "", model:p.model || "", effort:p.effort || "" };
  // A later Ask on the same job can run with another agent: the coordinator is the one running now, with the model and effort it runs with.
  function selfWork(project, session, stepId = "") {
    const works = orch.lineOf(project, session).stations.filter(isWork);
    return (stepId && works.find(s => s.id === stepId)) || works.findLast(s => s.state === "active") || works.at(-1) || null;
  }
  function selfPreset(project, session, stepId = "") {
    if (!session) return null;
    try {
      const now = selfWork(project, session, stepId);
      const preset = now?.savedAgentId ? presetRow(orch.service.presets?.get(now.savedAgentId)) : null;
      return preset && { ...preset, model:priceModelOf(now) || preset.model, effort:orch.effortOf(now, preset.effort) };
    } catch { return null; }
  }
  const round = (n, places = 2) => n == null ? null : Math.round(n * 10 ** places) / 10 ** places;
  const SETTLED = new Set(["done", "off", "error"]);
  // A Work's stop why comes from its detail file (stop-why.js); a Line PenEcho left stopped when it closed says so in its why.
  const cutOff = w => w.s.state !== "done" && (w.s.stopWhy === "limit" || /^PenEcho closed while this was running/.test(w.s.why || ""));
  // Use the runner’s own setup first. Delegation shares quality across runners on the same resolved model and effort.
  function judge(preset, context, kind, targetScope, { handoff = 0, share = false, worker = false } = {}) {
    const { byRunner, configured, configuredEffort } = context;
    const mine = byRunner.get(preset.runner) || [];
    const selected = concreteModel(preset.model), defaultModel = concreteModel(configured(preset));
    const effectiveEffort = String(preset.effort || configuredEffort(preset) || "").trim();
    const sameEffVal = (a, b) => setupEffort(a) === setupEffort(b);
    const usesDefault = w => !concreteModel(w.s.selected ? w.s.selected.model : (w.r?.selectedModel ?? w.r?.model));
    // Match the effective effort when known (preset or CLI configured default); otherwise distinguish default-effort runs from explicit-effort runs.
    const sameEffort = effectiveEffort
      ? w => Boolean(w.effort) && sameEffVal(w.effort, effectiveEffort)
      : w => ((w.s.selected ? w.s.selected.effort : w.r ? w.r.effort : w.effort) || "") === "";
    const effortFits = w => !effectiveEffort || !w.effort || sameEffVal(w.effort, effectiveEffort);
    const chose = w => Boolean((w.s.selected ? w.s.selected.effort : w.r?.effort) || "");
    const ownEffort = effectiveEffort ? effortFits : w => !chose(w);
    const observed = w => w.model && (!concreteModel(w.s.resolvedModel) || concreteModel(w.s.picked?.model) || concreteModel(w.s.tokens?.requestModel) || concreteModel(w.s.tokens?.lastRequest?.model));
    const latestDefault = !selected && !defaultModel ? mine.filter(w => observed(w) && usesDefault(w) && (w.preset === preset.id ? ownEffort(w) : sameEffort(w)))
      .reduce((a, w) => w.at > (a?.at || 0) ? w : a, null) : null;
    const target = selected || defaultModel || latestDefault?.model || "";
    // Resolve shorthand to a single version before counting evidence or sharing it across runners.
    const latestAlias = target && !latestDefault && /^[a-z]+$/i.test(target)
      ? mine.filter(w => !exactModel(w.model, target) && sameModel(w.model, target) && sameEffort(w))
        .reduce((a, w) => w.at > (a?.at || 0) ? w : a, null)
      : null;
    const resolved = latestAlias?.model || target;
    const fits = resolved ? w => exactModel(w.model, resolved) : usesDefault;
    const sameSetup = w => (fits(w) && (!latestDefault || usesDefault(w))) && (w.preset === preset.id ? ownEffort(w) : sameEffort(w));
    let matched = mine.filter(sameSetup);
    if (!matched.length && resolved) matched = mine.filter(w => fits(w) && (effectiveEffort ? effortFits(w) : !chose(w)));
    if (share && resolved) {
      matched = matched.concat((context.byModel.get(AgentIndex.modelKey(resolved)) || []).filter(w =>
        w.s.agent !== preset.runner && setupEffort(w.effort) === setupEffort(effectiveEffort)));
    }
    // Your Experience Rate (M15): only Works the person reacted to (mark, next Ask, kept or moved) count as evidence here.
    // Reviewer and coordinator scores, review verdicts and defects are never read.
    const ratings = matched.map(w => ({ w, score:ratingOf(w) })).filter(r => r.score != null);
    const qualifying = (rs, scope) => rs.filter(({ w }) => atTier(w, scope)).length;
    const guided = ratings.filter(({ w }) => w.scope === "guided" && assignmentScope(w) === "standard");
    const supervised = worker && targetScope === "standard" && qualifying(ratings, "standard") < 3 && guided.length >= 3;
    const evidence = supervised || (worker && targetScope === "guided") ? guided : ratings;
    const evalScope = supervised ? "guided" : targetScope;
    const kindRatings = evidence.filter(({ w }) => w.kind === kind);
    const provenKind = qualifying(kind ? kindRatings : evidence, evalScope) >= 3;
    const kindMatch = Boolean(kind && provenKind);
    const rated = kindMatch ? kindRatings : evidence;
    // The rating is the model × effort's M15 Experience Rate over every project (agent apps pooled), started from its penecho.ai
    // rating while it has fewer than 5 of the person's reactions here (AgentIndex.MIN_PRELIMINARY).
    const exp = experienceOf(context, resolved, effectiveEffort, preset.runner, kind);
    const quality = Math.max(0.05, exp.score / 100);
    const timing = timeEstimate(context, preset, resolved, effectiveEffort, kind, targetScope, worker);
    const provenScope = ["heavy", "standard", "guided", "light"].find(scope => rated.some(({ w }) => w.scope === scope)) || "";
    const light = ratings.filter(({ w }) => w.scope === "light");
    const comparable = matched.filter(w => !w.isReview && w.s.state === "done" &&
      (atTier(w, targetScope) || (worker && targetScope === "standard" && w.scope === "guided" && assignmentScope(w) === "standard")));
    return { agent:preset.id, name:preset.name, runner:preset.runner, model:resolved, effort:effectiveEffort,
      kindBasis:kindMatch ? kind : "all kinds", provenScope:provenScope || null, lightOnly:provenScope === "light",
      works:matched.filter(w => w.s.state === "done" && (!kindMatch || w.kind === kind) && (!supervised || (w.scope === "guided" && assignmentScope(w) === "standard"))).length,
      score:rated.length ? 100 * orch.mean(rated.map(r => r.score)) : null, tierScore:exp.score / 20, scored:rated.length, quality, qualityPoints:exp.score,
      method:ExperienceRating.METHOD_VERSION, low:exp.low, high:exp.high, expN:exp.n, expStatus:exp.status, topGroup:exp.topGroup, average:exp.average, cloudStart:exp.cloudStart,
      provenKind, qualified:qualifying(evidence, evalScope) >= 3, ...timing, handoffMinutes:handoff,
      qualityAdjustedMinutes:timing.effectiveMinutes / quality + handoff,
      poor:ratings.filter(r => r.score === 0).length, comparable:comparable.length,
      lightRated:light.length, lightAvg:light.length ? 5 * orch.mean(light.map(r => r.score)) : null };
  }

  // ---------- Your Experience Rate (M15) for routing ----------
  // Per model × effort, from each Work's y (experience-signal.js), never reviewer scores. Excluded: PenEcho's own agent, review
  // Works, trivial asks, default effort.
  function experienceEntries(items) {
    const groups = new Map();
    for (const w of items) {
      const sig = w.exp;
      if (!sig || sig.y == null || w.isReview || w.trivial || !ExperienceRating.STRATUM_KEYS.includes(sig.stratum)) continue;
      if (AgentIndex.isExcludedRunner(w.s.agent || w.r?.agent || "")) continue;
      const model = AgentIndex.modelKey(w.model), effort = setupEffort(w.effort);
      if (!model || AgentIndex.isDefaultEffort(effort)) continue;
      const key = ExperienceRating.settingKey(model, effort);
      const g = groups.get(key) || { key, model, effort, strata:{}, fellShort:0, kept:0, moved:0 };
      const counts = { expShort:0, expKept:0, expMoved:0 };
      ExperienceSignal.addSignalToExp(g.strata, counts, sig);
      g.fellShort += counts.expShort; g.kept += counts.expKept; g.moved += counts.expMoved;
      groups.set(key, g);
    }
    return [...groups.values()];
  }
  // shown: the Section 5 table (status, top group); routing: the same rule with a number for every setting, for ordering only.
  const experienceTables = entries => ({
    shown:ExperienceRating.scoreExperience(entries, AgentIndex.LOCAL_THRESHOLDS),
    routing:ExperienceRating.scoreExperience(entries, { minPreliminary:0, minRated:AgentIndex.MIN_RATED }),
  });
  // Every non-demo project: this one as it is now, the others only as already loaded, so routing never reads a folder (PE-940).
  orch.expMemo = null;
  function experienceTable(project) {
    const states = [];
    try { states.push([project, orch.stateOf(project)]); } catch { /* No state yet: other projects still count. */ }
    for (const p of orch.service.store?.projects || []) {
      if (!p || p.id === project?.id || p.myCanvases || p.example) continue;
      const cached = orch.service.states?.get?.(p.id)?.state;
      if (cached) states.push([p, cached]);
    }
    const revs = states.map(([p, st]) => `${p.id}:${st?.rev || ""}`);
    const labelVer = orch.feedbackLabelsVer();
    const key = labelVer !== "" ? `${revs.join("|")}\0${orch.recordsVersion}\0${labelVer}` : "";
    if (key && orch.expMemo?.key === key && Date.now() - orch.expMemo.at < 60000) return orch.expMemo.value;
    const items = [];
    for (const [p, st] of states) {
      try { for (const w of orch.history(p, { state:st })) if (SETTLED.has(w.s.state)) items.push(w); } catch { /* Skip an unreadable project. */ }
    }
    const value = experienceTables(experienceEntries(items));
    if (key && states.length && states.every(([, st]) => st?.rev)) orch.expMemo = { key, at:Date.now(), value };
    return value;
  }
  // One setting's routing rating: { score, low, high, n, status, topGroup, average, cloudStart } on 0-100. With fewer than 5 of
  // the person's reactions the penecho.ai start replaces the overall average P as the anchor the local evidence pulls away from.
  function experienceOf(context, model, effort, runner, kind, tables = context?.exp || experienceTables([])) {
    const key = model ? ExperienceRating.settingKey(AgentIndex.modelKey(model), setupEffort(effort)) : "";
    const row = key ? tables.routing.byKey.get(key) : null, shownRow = key ? tables.shown.byKey.get(key) : null;
    const n = row?.n || 0, average = 100 * tables.routing.P;
    const local = row?.score ?? average;
    let cloud = null;
    if (n < AgentIndex.MIN_PRELIMINARY && model) { try { cloud = orch.reviews.cloudStart(runner, model, effort, kind); } catch { cloud = null; } }
    const score = Math.min(100, Math.max(0, cloud ? cloud.score + (local - average) : local));
    const half = row?.halfWidth ?? 100 * ExperienceRating.Z_95 * tables.routing.sd / Math.sqrt(n + ExperienceRating.PRIOR_STRENGTH);
    return { score, low:Math.max(0, score - half), high:Math.min(100, score + half), n, status:shownRow?.status || "insufficient",
      topGroup:Boolean(shownRow?.topGroup), average, cloudStart:cloud ? cloud.score : null };
  }

  function routingContext(items) {
    const byRunner = new Map(), byModel = new Map(), timed = [];
    const add = (map, key, row) => {
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(row);
    };
    for (const w of items) {
      if (w.trivial) continue;
      w.at = w.s.startedAt || labelMs(w.s.when) || 0;
      add(byRunner, w.s.agent, w);
      if (w.model) add(byModel, AgentIndex.modelKey(w.model), w);
      if (w.s.state !== "done" || w.isReview || w.workChildCount || ["split", "delegate"].includes(w.workRoute)) continue;
      const minutes = elapsedMinutes(w.s);
      if (minutes != null) timed.push({ ...w, minutes });
    }
    const defaults = new Map(), defaultEfforts = new Map();
    const configured = preset => {
      if (concreteModel(preset.model)) return "";
      if (!defaults.has(preset.runner)) defaults.set(preset.runner, orch.service.agents?.configuredModel?.(preset.runner) || "");
      return defaults.get(preset.runner);
    };
    const configuredEffort = preset => {
      if (preset.effort) return "";
      const key = `${preset.runner}\0${preset.model}`;
      if (!defaultEfforts.has(key)) defaultEfforts.set(key, orch.service.agents?.configuredEffort?.(preset.runner, preset.model) || "");
      return defaultEfforts.get(key);
    };
    return { byRunner, byModel, timed, configured, configuredEffort };
  }
  // The person's own signals count from the first Work (M15): no reviewer-rubric floor on the routing window.
  const routingSince = () => Date.now() - orch.ROUTE_DAYS * 86400000;
  function planContext(project) {
    const context = routingContext(orch.history(project, { since:routingSince() }).filter(w => SETTLED.has(w.s.state)));
    context.exp = experienceTable(project);
    return context;
  }
  function rankFor(project, { kind = "", scope = "", presets = orch.agents().agents } = {}) {
    const context = planContext(project);
    return new Map(presets.map(p => [p.id, judge(presetRow(p), context, storedKind(kind), optionalScope(scope) || "standard")]));
  }
  // Coding-first ranking for the Orchestrator auto-reviewer across all local projects (last 60 days,
  // falling back to all-time if no recent coding ratings exist) plus synced penecho.ai coding ratings.
  // Matches each saved agent's exact runner, model, and effort so untested or chat-only presets never
  // borrow another effort's coding record or outrank a proven coding agent.
  function rankReviewers(project, presets) {
    const projects = [project, ...(orch.service.store?.projects || []).filter(p => p && p.id !== project?.id && !p.myCanvases)].filter(Boolean);
    const collect = since => {
      const items = [];
      for (const proj of projects) {
        try {
          for (const w of orch.history(proj, { since })) if (SETTLED.has(w.s.state)) items.push(w);
        } catch { /* Skip unreadable sibling project. */ }
      }
      return items;
    };
    // Your Experience Rate (M15) of each model × effort, overall and on coding (check/build) Works: never reviewer scores.
    const ratedOf = xs => xs.map(ratingOf).filter(n => n != null);
    const isCheckOrBuild = w => w.kind === "check" || w.kind === "build";
    let items = collect(Date.now() - orch.ROUTE_DAYS * 86400000);
    if (!ratedOf(items.filter(isCheckOrBuild)).length) {
      const allTime = collect(0);
      if (ratedOf(allTime.filter(isCheckOrBuild)).length || !ratedOf(items).length) items = allTime;
    }
    const allTables = experienceTables(experienceEntries(items));
    const codeTables = experienceTables(experienceEntries(items.filter(isCheckOrBuild)));
    const { byRunner, configured, configuredEffort } = routingContext(items);
    const timeContext = planContext(project);
    const exact = (a, b) => a.toLowerCase() === b.toLowerCase();
    const usesDefault = w => !concreteModel(w.s.selected ? w.s.selected.model : (w.r?.selectedModel ?? w.r?.model));
    const observed = w => w.model && (!concreteModel(w.s.resolvedModel) || concreteModel(w.s.picked?.model) || concreteModel(w.s.tokens?.requestModel) || concreteModel(w.s.tokens?.lastRequest?.model));
    const workEffortOf = w => String(w.effort || (w.s.selected ? w.s.selected.effort : w.r?.effort) || "").trim().toLowerCase();
    const chosenEffortOf = w => String((w.s.selected ? w.s.selected.effort : (w.r?.effort || w.effort)) || "").trim().toLowerCase();
    return new Map(presets.map(p => {
      const preset = presetRow(p);
      const mine = byRunner.get(preset.runner) || [];
      const selected = concreteModel(preset.model), defaultModel = concreteModel(configured(preset));
      const defaultEffort = configuredEffort(preset);
      const wantEffort = String(preset.effort || defaultEffort || "").trim().toLowerCase();
      const sameEffort = wantEffort ? w => workEffortOf(w) === wantEffort : w => chosenEffortOf(w) === "";
      const latestDefault = !selected && !defaultModel ? mine.filter(w => observed(w) && usesDefault(w) && sameEffort(w))
        .reduce((a, w) => w.at > (a?.at || 0) ? w : a, null) : null;
      let target = selected || defaultModel || latestDefault?.model || "";
      const compareModel = latestDefault ? exact : sameModel;
      let fits = target ? w => compareModel(w.model, target) : usesDefault;
      if (target && !latestDefault && !mine.some(w => exact(w.model, target))) {
        const latest = mine.filter(fits).reduce((a, w) => (w.at > (a?.at || 0) ? w : a), null);
        if (latest) { target = latest.model; fits = w => exact(w.model, latest.model); }
      }
      const sameSetup = w => fits(w) && (!latestDefault || usesDefault(w)) && sameEffort(w);
      const matched = mine.filter(sameSetup);
      const checkMatched = matched.filter(w => w.kind === "check");
      const codeMatched = checkMatched.length >= 3 ? checkMatched : matched.filter(isCheckOrBuild);
      const codeWorks = codeMatched.filter(w => w.s.state === "done").length;
      const codeScores = ratedOf(codeMatched);
      const cloudCode = orch.reviews.cloudCodeRating?.(preset.runner, target, wantEffort) || null;
      const code = experienceOf(null, target, wantEffort, preset.runner, "check", codeTables);
      // Coding quality only from coding evidence: the person's reactions to coding Works here, or penecho.ai's coding rating.
      const codeQuality = code.n || cloudCode
        ? (code.n >= AgentIndex.MIN_PRELIMINARY || !cloudCode ? code.score : Math.min(100, Math.max(0, cloudCode.score + (code.score - code.average)))) / 100
        : null;
      const allQuality = experienceOf(null, target, wantEffort, preset.runner, "", allTables).score / 100;
      const time = timeEstimate(timeContext, preset, target, wantEffort, checkMatched.length >= 3 ? "check" : "build", "standard", false);
      return [p.id, {
        codeQuality,
        codeWorks,
        codeRated:codeScores.length + (cloudCode ? cloudCode.n : 0),
        quality:allQuality,
        qualityAdjustedMinutes:time.effectiveMinutes / Math.max(0.05, codeQuality ?? allQuality),
        works:matched.filter(w => w.s.state === "done").length,
      }];
    }));
  }
  // ---------- PenEcho Auto (PE-1085, PE-1190): the saved agent that starts a job given to "PenEcho Auto" ----------
  const AUTO = { unproven:8, hours:3, most:5, near:5 };
  Object.assign(orch, { setupEffort, exactModel, elapsedMinutes, sameModel, presetRow, selfWork, selfPreset, round, judge, routingSince, planContext, rankFor, rankReviewers, AUTO });
}

module.exports = { addJudging };
