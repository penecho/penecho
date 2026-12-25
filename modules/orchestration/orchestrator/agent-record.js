"use strict";
// The record of agents as the page shows it.
const AgentIndex = require("../../ratings/agent-index.js");
const ExperienceSignal = require("../../ratings/experience-signal.js");
const ExperienceRating = require("../../../packages/shared/experience-rating.cjs");
const { addFindingCounts, addSourceScore, effectiveScore, explicitSourceOf, reviewFindingsOf, summarizeFindings, summarizeSources } = require("./scores.js");

function addAgentRecord(orch) {
  // The Orchestrator page's Agents list (PE-706): each agent, the model it ran and its effort, over every kind of job, with its
  // combined rating, average tokens and cost per Work, and its rating by kind of job for the detail it opens.
  function agentRecord(project) {
    const state = orch.stateOf(project), rev = state?.rev || "";
    const { key:pricesKey } = orch.pricesKept();
    const labelVer = orch.feedbackLabelsVer(project?.id);
    const cacheKey = rev && labelVer !== "" ? `${project.id}\0${rev}\0${orch.recordsVersion}\0${labelVer}\0${pricesKey}\0${orch.localTodayKey()}\0${orch.presetsMemoKey()}` : "";
    const cached = orch.memoGet(orch.agentRecordMemo, cacheKey);
    if (cached) return cached;
    const groups = new Map();
    for (const w of orch.history(project)) {
      const { s, r, model } = w, runner = s.agent || r?.agent || "";
      const id = JSON.stringify(model ? [runner, model.toLowerCase(), w.effort] : [runner, "", w.effort, w.preset || w.name]);
      const g = groups.get(id) || { id, agent:model ? orch.recordName(runner, model, w.effort) : w.name, runner, model, effort:w.effort, names:new Set(), kinds:new Map(),
        works:0, finished:0, failed:0, good:0, bad:0, rated:0, ratingSum:0, scored:0, scoreSum:0, tokens:0, tokenSum:0, costs:0, costSum:0, sources:{}, findings:{},
        exp:{}, expTotals:ExperienceSignal.emptyExpTotals() };
      if (s.savedAgent || r?.presetName) g.names.add(s.savedAgent || r.presetName);
      if (w.exp?.y != null && !w.isReview && !w.trivial && ExperienceRating.STRATUM_KEYS.includes(w.exp.stratum)) ExperienceSignal.addSignalToExp(g.exp, g.expTotals, w.exp);
      const tokens = w.tokens ? (w.tokens.inputTokens || 0) + (w.tokens.outputTokens || 0) : null, score = w.isReview || w.trivial ? null : effectiveScore(r);
      const source = score != null ? explicitSourceOf(r) : "";
      const findings = w.isReview || w.trivial ? [] : reviewFindingsOf(r);
      const own = !w.isReview && !w.trivial && (s.rating === "good" || s.rating === "bad") ? s.rating : "", rating = orch.workRating(score, own);
      const done = s.state === "done", failed = s.state === "off" || s.state === "error";
      g.works++;
      if (done) g.finished++; else if (failed) g.failed++;
      if (tokens != null) { g.tokens++; g.tokenSum += tokens; }
      if (w.cost != null) { g.costs++; g.costSum += w.cost; }
      if (score) { g.scored++; g.scoreSum += score; addSourceScore(g.sources, source, score); }
      addFindingCounts(g.findings, findings);
      if (own === "good") g.good++; else if (own === "bad") g.bad++;
      if (rating != null) { g.rated++; g.ratingSum += rating; }
      if (w.kind) {
        const k = g.kinds.get(w.kind) || { kind:w.kind, works:0, finished:0, failed:0, good:0, bad:0, rated:0, ratingSum:0, scored:0, scoreSum:0, sources:{}, findings:{} };
        k.works++;
        if (done) k.finished++; else if (failed) k.failed++;
        if (score) { k.scored++; k.scoreSum += score; addSourceScore(k.sources, source, score); }
        addFindingCounts(k.findings, findings);
        if (own === "good") k.good++; else if (own === "bad") k.bad++;
        if (rating != null) { k.rated++; k.ratingSum += rating; }
        g.kinds.set(w.kind, k);
      }
      groups.set(id, g);
    }
    // Your Experience Rate (M15) of each model × effort in this project: pooled across agent apps (Section 5).
    const settingKeyOf = g => {
      if (AgentIndex.isExcludedRunner(g.runner)) return "";
      const mk = ExperienceSignal.modelKey(g.model), ek = ExperienceSignal.effortKey(g.effort);
      return mk && ek ? ExperienceRating.settingKey(mk, ek) : "";
    };
    const rowExpN = g => Object.values(g.exp).reduce((n, t) => n + t[0] + t[1] + t[2], 0);
    const expRows = ExperienceRating.scoreExperience([...groups.values()]
      .map(g => ({ g, key:settingKeyOf(g) }))
      .filter(({ g, key }) => key && Object.keys(g.exp).length)
      .map(({ g, key }) => ({ key, model:ExperienceSignal.modelKey(g.model), effort:ExperienceSignal.effortKey(g.effort), strata:g.exp, fellShort:g.expTotals.expShort, kept:g.expTotals.expKept, moved:g.expTotals.expMoved })), AgentIndex.LOCAL_THRESHOLDS).byKey;
    const experienceOfGroup = g => {
      const rowN = rowExpN(g), key = settingKeyOf(g), row = key ? expRows.get(key) : null;
      if (!row) return { method:ExperienceRating.METHOD_VERSION, n:0, settingN:0, rowN, score:null, low:null, high:null, status:"insufficient", rank:null, topGroup:false, fellShort:0, kept:0, moved:0 };
      const pooledN = Math.round(row.n);
      return { method:ExperienceRating.METHOD_VERSION, n:pooledN, settingN:pooledN, rowN, score:orch.round(row.score, 1), low:orch.round(row.low, 1), high:orch.round(row.high, 1), status:row.status,
        rank:row.rank ?? null, topGroup:Boolean(row.topGroup), fellShort:row.fellShort, kept:row.kept, moved:row.moved };
    };
    const agents = [...groups.values()].map(g => {
      const byKind = [...g.kinds.values()].sort((a, b) => b.works - a.works || a.kind.localeCompare(b.kind)).map(k => {
        const kSources = summarizeSources(k.sources), kFindings = summarizeFindings(k.findings);
        return {
          kind:k.kind, works:k.works, running:k.works - k.finished - k.failed,
          rating:orch.round(k.rated ? k.ratingSum / k.rated : null, 1), rated:k.rated,
          score:orch.round(k.scored ? k.scoreSum / k.scored : null, 1), scored:k.scored, good:k.good, bad:k.bad,
          ...(kSources ? { bySource:kSources } : {}), ...(kFindings ? { findings:kFindings } : {}),
        };
      });
      const gSources = summarizeSources(g.sources), gFindings = summarizeFindings(g.findings);
      return { id:g.id, agent:g.agent, runner:g.runner, model:g.model, effort:g.effort, savedAgents:[...g.names].filter(n => n !== g.agent).sort(), byKind,
        works:g.works, running:g.works - g.finished - g.failed, experience:experienceOfGroup(g),
        rating:orch.round(g.rated ? g.ratingSum / g.rated : null, 1), rated:g.rated,
        score:orch.round(g.scored ? g.scoreSum / g.scored : null, 1), scored:g.scored, good:g.good, bad:g.bad,
        ...(gSources ? { bySource:gSources } : {}), ...(gFindings ? { findings:gFindings } : {}),
        tokensPerWork:g.tokens ? Math.round(g.tokenSum / g.tokens) : null, tokensKnown:g.tokens,
        costPerWork:g.costs ? orch.round(g.costSum / g.costs, 4) : null, costKnown:g.costs, cost:g.costs ? orch.round(g.costSum, 4) : null };
    });
    agents.sort((a, b) => b.works - a.works || a.agent.localeCompare(b.agent));
    return orch.memoSet(orch.agentRecordMemo, cacheKey, { agents });
  }

  // ---------- Routing: quality and completion time ----------
  const ROUTE_DAYS = 60, ROUTES = ["self", "delegate", "split"];
  const HANDOFF_MINUTES = 2;
  const DEFAULT_MINUTES = { light:3, guided:10, standard:15, heavy:30 };
  Object.assign(orch, { agentRecord, ROUTE_DAYS, ROUTES, HANDOFF_MINUTES, DEFAULT_MINUTES });
}

module.exports = { addAgentRecord };
