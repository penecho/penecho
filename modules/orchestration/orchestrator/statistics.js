"use strict";
// Agents compared over that history.
const AgentIndex = require("../../ratings/agent-index.js");
const { runSteps } = require("../../insights/stats-view.js");
const { labelMs } = require("../../../packages/shared/work-times.js");
const { readProjectForStats } = require("../../projects/store.js");
const { KINDS } = require("../../../packages/language/job-kind.js");
const { allLines } = require("./words.js");
const { kindKey, storedKind } = require("./kinds.js");
const { addFindingCounts, addSourceScore, effectiveScore, median, ratingSourceOf, reviewFindingsOf, scoreIn, summarizeFindings, summarizeSources, tookMin } = require("./scores.js");

function addStatistics(orch) {
  // One rating per Work from the coordinator's 1-5 and the person's own good or not (PE-706). The person lives with the result,
  // so theirs counts twice: 4/5 and good make 4.3, 4/5 and not good make 2.7. Either alone is the rating.
  // Not good means it fell short, not that it was worthless: 2/5, so one thumbs-down does not outweigh a record (PE-660).
  // Good is 4.5, not 5: the rubric keeps 5 for complete, verified work, so a casual thumbs-up does not outrank a strict 4.
  const OWN = { good:4.5, bad:2 };
  function workRating(score, rating, userScore = null) {
    const orch = scoreIn(score), own = scoreIn(userScore) ?? OWN[rating] ?? null;
    return orch == null ? own : own == null ? orch : (orch + 2 * own) / 3;
  }
  const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  // Per agent, the model it actually ran, effort and kind of job (PE-701): a saved agent recreated or renamed, here or on another
  // computer, keeps its record. Without a recorded model the Works stay with their saved agent, so unknowns are not lumped together.
  const recordName = (runner, model, effort) => orch.service.presets?.nameFor?.({ agent:runner, model, effort }) || [runner, model, effort ? `${effort} effort` : ""].filter(Boolean).join(" · ");
  const presetsMemoKey = () => {
    try {
      const list = orch.service.presets?.list?.()?.presets;
      return Array.isArray(list) ? list.map(p => `${p.id}:${p.name || ""}`).join(",") : "";
    } catch { return ""; }
  };
  function stats(project, { kind = "", days = 0 } = {}) {
    const filterKind = storedKind(kind) || kindKey(kind), daysNum = Number(days) || 0;
    const state = orch.stateOf(project), rev = state?.rev || "";
    const { key:pricesKey, list } = orch.pricesKept();
    const hourKey = daysNum > 0 ? Math.floor(Date.now() / 3600000) : 0;
    const labelVer = orch.feedbackLabelsVer(project?.id);
    const cacheKey = rev && labelVer !== "" ? `${project.id}\0${rev}\0${orch.recordsVersion}\0${labelVer}\0${pricesKey}\0${orch.localTodayKey()}\0${hourKey}\0${presetsMemoKey()}\0${filterKind}\0${daysNum}\0${orch.priceStarts.has(project.id) ? 1 : 0}` : "";
    const cached = orch.memoGet(orch.statsMemo, cacheKey);
    if (cached) return cached;
    const mine = orch.recordsOf(project), since = daysNum > 0 ? Date.now() - daysNum * 86400000 : 0, groups = new Map(), ratings = [], daily = new Map();
    for (const w of orch.history(project, { since })) {
      const workKind = w.isReview ? "" : w.kind;
      if (filterKind && workKind !== filterKind) continue;
      const { l, s, r, model } = w, runner = s.agent || r?.agent || "";
      // Works per local day, kind of job and agent app, for the Statistics page's by-day chart.
      const startedAt = s.startedAt || labelMs(s.when) || 0;
      if (startedAt && workKind) {
        const d = new Date(startedAt), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const dayKey = `${day}\0${workKind}\0${runner}`, row = daily.get(dayKey) || { day, kind:workKind, runner, works:0 };
        row.works++; daily.set(dayKey, row);
      }
      const key = JSON.stringify(model ? [runner, model.toLowerCase(), w.effort, workKind] : [runner, "", w.effort, workKind, w.preset || w.name]);
      const g = groups.get(key) || { preset:w.preset, agent:model ? recordName(runner, model, w.effort) : w.name, runner, model, effort:w.effort, kind:workKind, names:new Set(), at:0, works:0, finished:0, failed:0, running:0, minutes:[], tokens:0, tokensKnown:0, cost:0, costKnown:0, scores:[], rated:[], good:0, bad:0, sources:{}, findings:{} };
      const at = s.startedAt || labelMs(s.when) || 0;
      if (at >= g.at && w.preset) { g.at = at; g.preset = w.preset; }
      if (s.savedAgent || r?.presetName) g.names.add(s.savedAgent || r.presetName);
      g.works++;
      if (s.state === "done") g.finished++; else if (s.state === "off" || s.state === "error") g.failed++; else g.running++;
      if (tookMin(s.took)) g.minutes.push(tookMin(s.took));
      if (w.tokens) { g.tokens += (w.tokens.inputTokens || 0) + (w.tokens.outputTokens || 0); g.tokensKnown++; }
      if (w.cost != null) { g.cost += w.cost; g.costKnown++; }
      if (!w.isReview && !w.trivial) {
        const eff = effectiveScore(r);
        if (eff != null) {
          const source = ratingSourceOf(r);
          g.scores.push(eff);
          addSourceScore(g.sources, source, eff);
          const verdict = r?.review?.verdict || r?.verdict || "";
          ratings.push({ line:l.id, ref:l.code || "", title:l.title, work:s.id, label:s.label, agent:w.name, runner:s.agent, model, kind:workKind, scope:w.scope,
            score:eff, source, ...(verdict ? { verdict } : {}), note:r.note || "", scoredAt:r.scoredAt || r.at || "", by:r.scoredBy || r.by || "" });
        }
        addFindingCounts(g.findings, reviewFindingsOf(r));
        if (s.rating === "good") g.good++; else if (s.rating === "bad") g.bad++;
        const rated = workRating(eff, s.rating, s.userScore);
        if (rated != null) g.rated.push(rated);
      }
      groups.set(key, g);
    }
    const rows = [...groups.values()].map(g => {
      const bySource = summarizeSources(g.sources), findings = summarizeFindings(g.findings);
      return { preset:g.preset, agent:g.agent, savedAgents:[...g.names].filter(n => n !== g.agent).sort(), runner:g.runner, model:g.model, effort:g.effort, kind:g.kind, works:g.works, running:g.running, medianMinutes:median(g.minutes), tokensPerWork:g.tokensKnown ? Math.round(g.tokens / g.tokensKnown) : null, tokensKnown:g.tokensKnown, costPerWork:g.costKnown ? Math.round(10000 * g.cost / g.costKnown) / 10000 : null, costKnown:g.costKnown, totalCost:g.costKnown ? orch.round(g.cost, 4) : null, score:orch.round(mean(g.scores), 1), scored:g.scores.length, rating:orch.round(mean(g.rated), 1), rated:g.rated.length, good:g.good, bad:g.bad, ...(bySource ? { bySource } : {}), ...(findings ? { findings } : {}) };
    });
    rows.sort((a, b) => b.works - a.works || a.agent.localeCompare(b.agent));
    ratings.sort((a, b) => b.scoredAt.localeCompare(a.scoredAt));
    const lookup = orch.activePriceLookup(project, allLines(state)) || (orch.priceStarts.has(project.id) ? { status:"starting" } : null);
    return orch.memoSet(orch.statsMemo, cacheKey, { kinds:KINDS, rows, ratings:ratings.slice(0, 50), daily:[...daily.values()].sort((a, b) => a.day.localeCompare(b.day)), priced:list.length, recorded:mine.length, activePriceLookup:lookup });
  }

  // The Statistics page's Agent index (PE-742): Your Experience Rate (method 7.0, M15) over every non-demo project on this computer,
  // all time (the person's own marks and next Asks count from the first Work: no reviewer-rubric floor), cached for a minute.
  orch.indexCache = null;
  function index({ days = 0 } = {}) {
    const n = Number(days) > 0 ? Math.min(3650, Math.round(Number(days))) : 0;
    const labelVer = orch.feedbackLabelsVer();
    const key = labelVer !== "" ? `${n}\0${labelVer}` : "";
    if (key && orch.indexCache?.key === key && Date.now() - orch.indexCache.at < 60000) return orch.indexCache.value;
    const today = new Date().toISOString().slice(0, 10);
    const from = n ? new Date(Date.now() - (n - 1) * 86400000).toISOString().slice(0, 10) : "2000-01-01";
    const projects = orch.service.store.projects.filter(p => !p.myCanvases && !p.example);
    const rows = projects.flatMap(project => { try { return orch.agentDays(project, { from, to:today }); } catch { return []; } });
    const value = AgentIndex.agentIndex(rows, { from, to:today, projects:projects.length });
    orch.indexCache = key ? { key, at:Date.now(), value } : null;
    return value;
  }

  const indexFlights = new Map();
  let asyncIndexCache = null;
  const loadedRevs = projects => projects.map(p => [p.id, orch.service.states?.get?.(p.id)?.state?.rev || ""]);
  async function indexAsync({ days = 0, yieldEveryMs = 5 } = {}) {
    const n = Number(days) > 0 ? Math.min(3650, Math.round(Number(days))) : 0;
    const today = new Date().toISOString().slice(0, 10);
    const from = n ? new Date(Date.now() - (n - 1) * 86400000).toISOString().slice(0, 10) : "2000-01-01";
    const projects = orch.service.store.projects.filter(p => !p.myCanvases && !p.example);
    const paused = () => orch.service.closing || orch.service.foldersHeld;
    const empty = () => AgentIndex.agentIndex([], { from, to:today, projects:projects.length });
    if (paused()) return empty();
    const labels = orch.feedbackLabelsVer();
    const versions = [from, today, labels, orch.recordsVersion, orch.pricesKept().key];
    const revisions = loadedRevs(projects);
    const key = JSON.stringify([...versions, revisions]);
    if (labels !== "" && asyncIndexCache?.key === key && Date.now() - asyncIndexCache.at < 60000) return asyncIndexCache.value;
    if (indexFlights.has(key)) return indexFlights.get(key);
    const pending = (async () => {
      const rows = [];
      for (const [i, p] of projects.entries()) {
        await new Promise(resolve => setImmediate(resolve));
        if (paused()) return empty();
        try {
          const entry = orch.service.states?.get?.(p.id)?.state || await readProjectForStats(orch.service, p);
          if (paused()) return empty();
          const state = entry?.state || entry;
          if (!state) continue;
          // Include revisions populated by our own cold reads, but never tag earlier
          // results with later revisions that arrived while yielding.
          if (orch.service.states?.get?.(p.id)?.state === state) revisions[i][1] = state.rev || "";
          const historyRows = await orch.historyAsync(p, { state }, paused);
          if (!historyRows || paused()) return empty();
          const batch = await runSteps(orch.agentDaySteps(p, { from, to:today }, state, historyRows), Math.min(1, yieldEveryMs), paused);
          if (!batch) return empty();
          for (const row of batch) rows.push(row);
        } catch (err) {
          if (!["ENOENT", "FOLDER_MISSING", "EACCES", "EPERM"].includes(err.code)) throw err;
        }
      }
      const value = AgentIndex.agentIndex(rows, { from, to:today, projects:projects.length });
      if (labels !== "") asyncIndexCache = { key:JSON.stringify([...versions, revisions]), at:Date.now(), value };
      return value;
    })().finally(() => indexFlights.delete(key));
    indexFlights.set(key, pending);
    return pending;
  }
  Object.assign(orch, { workRating, mean, recordName, presetsMemoKey, stats, index, loadedRevs, indexAsync });
}

module.exports = { addStatistics };
