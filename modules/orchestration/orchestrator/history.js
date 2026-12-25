"use strict";
// What each agent did before, read a slice at a time so nothing else waits.
const AgentIndex = require("../../ratings/agent-index.js");
const { finishSteps, runSteps } = require("../../insights/stats-view.js");
const ExperienceSignal = require("../../ratings/experience-signal.js");
const ExperienceRating = require("../../../packages/shared/experience-rating.cjs");
const { labelMs } = require("../../../packages/shared/work-times.js");
const { concreteModel, priceFor, estimate } = require("../../../packages/shared/work-pricing.js");
const { normalizeScope, resolveWorkScope, isDelegatedReviewBrief, scoreAggregateDelta } = require("../../../packages/language/job-scope.js");
const { allLines, isWork } = require("./words.js");
const { askForWork, isReviewWork, resolvedWorkKind } = require("./kinds.js");
const { effectiveScore, scoreIn, tookMin } = require("./scores.js");

function addHistory(orch) {
  // Every Work of the project, not only the orchestrator's, so its first plan already has history: what both stats and plan count.
  function history(project, opts) {
    return finishSteps(historySteps(project, opts));
  }
  // The Home and agent-index requests often arrive in the same navigation.
  // Share only their unfiltered, read-only history for the same state and labels.
  const historyReads = new WeakMap();
  function historyAsync(project, opts = {}, cancelled) {
    const state = opts.state;
    if (!state?.rev || opts.since || opts.skipExperience || opts.getPersistedLabel) {
      return runSteps(historySteps(project, opts), 1, cancelled);
    }
    const labels = feedbackLabelsVer(project.id);
    if (!labels) return runSteps(historySteps(project, opts), 1, cancelled);
    const key = JSON.stringify([project.id, state.rev, orch.recordsVersion, orch.pricesKept().key, labels]);
    const prior = historyReads.get(state);
    if (prior?.key === key && prior.until > Date.now()) return prior.promise;
    const slot = { key, until:Infinity };
    slot.promise = runSteps(historySteps(project, opts), 1, () => orch.service.closing || orch.service.foldersHeld)
      .finally(() => {
        slot.until = Date.now() + 5000;
        if (historyReads.get(state) === slot && (orch.service.closing || orch.service.foldersHeld)) historyReads.delete(state);
      }).catch(error => {
        if (historyReads.get(state) === slot) historyReads.delete(state);
        throw error;
      });
    historyReads.set(state, slot);
    return slot.promise;
  }
  // What a Line's Works come to is kept with the Line. A state hands out the same Line until something in it changes (service/state.js),
  // so when one Work starts only its own Line is worked out again, not every Work there ever was.
  const worksOf = new WeakMap();
  function* lineWorks(l, records, childTimes, list) {
    const byWork = new Map(records.map(r => [r.work, r])), items = [], whens = [];
    const workStations = l.stations.filter(s => isWork(s) && s.state !== "todo");
    let firstWorkId = "";
    for (let idx = 0; idx < workStations.length; idx++) {
      yield;
      const s = workStations[idx];
      if (!firstWorkId) firstWorkId = s.id;
      let r = byWork.get(s.id);
      if (s.review && (!r?.review || (s.review.at && (!r.review.at || s.review.at >= r.review.at)))) {
        const storedIgnored = Boolean(s.orchIgnored || s.review.ignored);
        const storedScore = !storedIgnored && s.review.verdict !== "unverified" ? scoreIn(s.orchScore ?? s.review.score) : null;
        r = {
          ...(r || { line:l.id, work:s.id, agent:s.agent || "", preset:s.savedAgentId || "", presetName:s.savedAgent || "" }),
          score:storedScore,
          ignored:storedIgnored,
          source:s.orchSource || s.review.source || "reviewer",
          ...(s.review.verdict ? { verdict:s.review.verdict } : {}),
          ...(s.review.findings ? { findings:s.review.findings } : {}),
          note:s.orchNote || s.review.note || "",
          scoredAt:s.orchScoredAt || s.review.at || r?.scoredAt || "",
          scoredBy:s.orchBy || s.review.by || r?.scoredBy || "",
          review:s.review,
        };
      } else if (s.diskOrchRating) {
        const d = s.diskOrchRating;
        const diskNewer = !r
          || (!r.review && (r.score == null && !r.ignored))
          || (!r.review && d.scoredAt && (!r.scoredAt || String(d.scoredAt) >= String(r.scoredAt)));
        if (diskNewer) {
          const diskIgnored = Boolean(d.ignored);
          const diskScore = !diskIgnored && d.verdict !== "unverified" ? scoreIn(d.score) : null;
          r = {
            ...(r || { line:l.id, work:s.id, agent:s.agent || "", preset:s.savedAgentId || "", presetName:s.savedAgent || "" }),
            ...(diskScore != null || diskIgnored ? { score:diskScore, ignored:diskIgnored } : {}),
            ...(d.source ? { source:d.source } : {}),
            ...(d.verdict ? { verdict:d.verdict } : {}),
            ...(d.outcome != null ? { outcome:d.outcome } : {}),
            ...(d.verification != null ? { verification:d.verification } : {}),
            ...(d.safety != null ? { safety:d.safety } : {}),
            ...(d.note ? { note:d.note } : {}),
            ...(d.scoredAt ? { scoredAt:d.scoredAt } : {}),
            ...(d.by ? { scoredBy:d.by } : {}),
            ...(d.kind && !r?.kind ? { kind:d.kind } : {}),
            ...(d.scope && !r?.scope ? { scope:d.scope, ...(d.scopeSource ? { scopeSource:d.scopeSource } : {}) } : {}),
          };
        } else if (r && !r.kind && d.kind) {
          r = { ...r, kind:d.kind };
        }
      }
      whens.push(s.startedAt || labelMs(s.when) || Date.parse(r?.scoredAt || r?.at));
      const priceModel = orch.workPriceModel(s, r), model = concreteModel(priceModel);
      const delegated = Boolean(l.orchestratedBy || l.orchestratedBySlug);
      const ask = askForWork(l, s);
      const askText = ask?.text || (s.id === firstWorkId ? l.ask?.text || "" : "");
      const isReview = isReviewWork(s, r) || (delegated && isDelegatedReviewBrief(askText, { title:l.title, slug:l.id, diff:s.diff || null }));
      const kind = isReview ? "" : resolvedWorkKind(l, s, r);
      const effScore = isReview ? null : effectiveScore(r);
      const safety = r?.safety ?? r?.review?.safety ?? s.review?.safety ?? null;
      // Method 5.0 per-Work scope attribution: credit split/children only to the parent Work whose run window spawned them.
      const sStart = s.startedAt || labelMs(s.when) || 0;
      const nextStart = idx + 1 < workStations.length ? (workStations[idx + 1].startedAt || labelMs(workStations[idx + 1].when) || Infinity) : Infinity;
      let workChildCount = 0;
      if (workStations.length === 1) workChildCount = childTimes.length;
      else if (childTimes.length > 0 && sStart > 0) workChildCount = childTimes.filter(t => t >= sStart - 60_000 && t < nextStart).length;
      const workRoute = (workStations.length === 1 || idx === 0) ? (r?.route || l.route || "") : (r?.route || (workChildCount >= 2 ? "split" : ""));
      const resolved = isReview
        ? { scope:"standard", trivial:false, source:"review" }
        : resolveWorkScope({
            askText,
            kind,
            route:workRoute,
            childCount:workChildCount,
            diff:s.diff || null,
            hasOutputs:Boolean(s.outputs?.length),
            hasCanvas:Boolean(s.canvas || s.pictures?.length || ask?.canvas),
            hasAttachments:Boolean(ask?.files?.length || (s.id === firstWorkId && l.ask?.files?.length)),
            userScope:s.scope || "",
            recordScope:r?.scope || "",
            recordScopeSource:r?.scopeSource || (delegated ? "orchestrator" : ""),
            delegated,
            safety,
            score:effScore,
          });
      items.push({ l, s, r, model, kind, scope:resolved.scope, scopeSource:resolved.source, delegated, trivial:resolved.trivial, isReview,
        workRoute, workChildCount, name:s.savedAgent || r?.presetName || [s.agent, model].filter(Boolean).join(" · ") || "agent",
        preset:s.savedAgentId || r?.preset || "", effort:orch.effortOf(s, r?.effort || ""),
        tokens:s.tokens?.inputTokens != null && s.tokens?.outputTokens != null ? s.tokens : null, cost:estimate(s.tokens, priceFor(priceModel, list)) });
    }
    return { items, whens };
  }
  function* historySteps(project, { since = 0, state = null, skipExperience = false, getPersistedLabel } = {}) {
    const { key:pricesKey, list } = orch.pricesKept(), records = new Map(), items = [];
    for (const r of orch.recordsOf(project)) { const mine = records.get(r.line); if (mine) mine.push(r); else records.set(r.line, [r]); }
    const labels = skipExperience || getPersistedLabel ? "" : feedbackLabelsVer(project.id);
    let lookup;
    const signalsOf = (l, works) => {
      if (lookup === undefined) lookup = getPersistedLabel ?? feedbackLabelOf(project);
      try { return ExperienceSignal.computeLineExperienceSignals(l, works, { getPersistedLabel:lookup }); } catch { return null; }
    };
    const lines = allLines(state || orch.stateOf(project));
    const childrenByParent = new Map();
    for (const l of lines) {
      yield;
      const cAt = l.createdAt || labelMs(l.created) || 0;
      if (l.orchestratedBySlug) {
        if (!childrenByParent.has(l.orchestratedBySlug)) childrenByParent.set(l.orchestratedBySlug, []);
        childrenByParent.get(l.orchestratedBySlug).push(cAt);
      }
      if (l.orchestratedBy) {
        const k = `ref:${l.orchestratedBy}`;
        if (!childrenByParent.has(k)) childrenByParent.set(k, []);
        childrenByParent.get(k).push(cAt);
      }
    }
    for (const l of lines) {
      yield;
      const bySlug = childrenByParent.get(l.id) || [];
      const byRef = l.orchestratorRef ? (childrenByParent.get(`ref:${l.orchestratorRef}`) || []) : [];
      const childTimes = bySlug.length >= byRef.length ? bySlug : byRef;
      const mine = records.get(l.id) || [], key = `${pricesKey}\0${childTimes.join()}\0${mine.length ? JSON.stringify(mine) : ""}`;
      let made = worksOf.get(l);
      if (made?.key !== key) worksOf.set(l, made = { key, ...(yield* lineWorks(l, mine, childTimes, list)) });
      const works = since ? made.items.filter((_, i) => made.whens[i] >= since) : made.items;
      if (!works.length) continue;
      if (skipExperience) { for (const w of works) items.push({ ...w }); continue; }
      // Your Experience Rate (M15): each Work's signal from the person's mark or next Ask on this Line (experience-signal.js).
      const whole = labels !== "" && works.length === made.items.length;
      if (whole && made.labels !== labels) Object.assign(made, { labels, signals:signalsOf(l, works) });
      const signals = whole ? made.signals : signalsOf(l, works);
      for (const w of works) items.push({ ...w, exp:signals?.get(w.s.id) || null });
    }
    return items;
  }
  // A reader model's label of the Ask after a Work (autopilot.js), kept in home-metrics.sqlite; null when none matches the Ask text.
  const feedbackLabelOf = project => {
    const db = orch.service.homeMetricsDb;
    if (db?.makeBatchLabelLookup && project?.id) return db.makeBatchLabelLookup(project.id);
    if (!db?.getWorkFeedbackLabel || !project?.id) return null;
    return (slug, workId, hash) => db.getWorkFeedbackLabel(project.id, slug, workId, hash);
  };
  const feedbackLabelsVer = (projectId = "") => {
    const db = orch.service.homeMetricsDb;
    if (!db?.getWorkFeedbackLabel && !db?.feedbackLabelsVersion) return "0";
    if (typeof db.feedbackLabelsVersion === "function") return String(db.feedbackLabelsVersion(projectId));
    return "";
  };
  // Anonymous agent results for the usage report (usage-stats.js): per UTC start day, agent app, model, effort, kind
  // and difficulty scope, the same Works, outcomes, scores, time and cost Statistics shows. Never a Line, project, prompt or id.
  // Trivial test/ping messages are excluded (PE-1087). When `ranOn` is given (for a rating upload), only Works owned by this install
  // (matching `ran on`, or pre-upgrade Works with step-level local execution provenance in this install's private state folder)
  // are included so shared/synced projects are never counted twice across installs (PE-817). `strict: true` performs a fail-closed scan.
  function agentDays(project, opts) {
    return finishSteps(agentDaySteps(project, opts));
  }
  function* agentDaySteps(project, { from, to, fromAt = 0, ranOn = "", requireRanOnFrom = "", strict = false }, loaded, historyRows) {
    const state = loaded || (strict && typeof orch.service.strictStateOf === "function" ? orch.service.strictStateOf(project) : orch.stateOf(project));
    const rows = new Map(), items = new Map();
    for (const w of historyRows || (yield* historySteps(project, { state }))) {
      yield;
      items.set(w.l.id + "\0" + w.s.id, w);
    }
    const startMs = w => w.s.startedAt || labelMs(w.s.when) || 0;
    const rowOf = w => {
      if (w.isReview || w.trivial) return null;
      const runner = String(w.s.agent || w.r?.agent || "").toLowerCase(), at = startMs(w), day = at ? new Date(at).toISOString().slice(0, 10) : "";
      // Built-in PenEcho Agent ratings are neither counted in the Agent index nor uploaded (PE-782).
      // Exclude by runner only so third-party agents with custom or UUID-shaped model IDs remain eligible.
      if (!/^[a-z][a-z0-9]{1,23}$/.test(runner) || !day || day < from || day > to || AgentIndex.isExcludedRunner(runner)) return null;
      if (fromAt && at < fromAt) return null;
      if (ranOn) {
        const owner = String(w.s.ranOn || "").trim();
        if (owner) {
          if (owner !== ranOn) return null;
        } else {
          if (requireRanOnFrom && day >= requireRanOnFrom) return null;
          if (!orch.service.hasWorkProvenance?.(project, w.l.id, w.s.id)) return null;
        }
      }
      const model = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,79}$/.test(w.model) ? w.model : "";
      const rawEffort = String(w.effort || "").trim(), effort = orch.EFFORT_RE.test(rawEffort) ? rawEffort.toLowerCase() : "";
      const scope = normalizeScope(w.scope) || "standard";
      const key = JSON.stringify([day, runner, model.toLowerCase(), effort, w.kind, scope]);
      let row = rows.get(key);
      if (!row) rows.set(key, row = { day, runner, model, effort, kind:w.kind, scope, works:0, finished:0, failed:0, stopped:0, followups:0, scoreSum:0, scoreCount:0, passCount:0, passSum:0, negWeight:0, negWeightedSum:0, good:0, bad:0, minutes:0, tokens:0, costUsd:0, tokensIn:0, tokensOut:0, tokensCached:0, exp:{}, expShort:0, expKept:0, expMoved:0 });
      return row;
    };
    for (const w of items.values()) {
      yield;
      const row = rowOf(w);
      if (!row) continue;
      row.works++;
      if (w.s.state === "done") { row.finished++; row.minutes += tookMin(w.s.took); }
      else if (w.s.state === "off") row.stopped++;
      else if (w.s.state === "error") row.failed++;
      // Input, cached input and output apart, so penecho.ai can work out cost at its own prices (PE-742).
      if (w.tokens) { row.tokens += (w.tokens.inputTokens || 0) + (w.tokens.outputTokens || 0); row.tokensIn += w.tokens.inputTokens || 0; row.tokensOut += w.tokens.outputTokens || 0; row.tokensCached += w.tokens.cacheReadInputTokens || 0; }
      if (Number.isFinite(w.cost) && w.cost > 0) row.costUsd += w.cost;
      // Your Experience Rate (M15): [y0, yHalf, y1] per stratum and the fell-short / kept / moved counts. Only counts, never text.
      if (w.exp?.y != null && ExperienceRating.STRATUM_KEYS.includes(w.exp.stratum)) ExperienceSignal.addSignalToExp(row.exp, row, w.exp);
      // Method 5.0 (1 Work = 1 Rating): combine AI review + manual verdict per Work before bucketing so a single Work
      // is never double-counted; keep `good`/`bad` exclusively for unreviewed manual-only Works.
      const score = effectiveScore(w.r);
      const own = w.s.rating === "good" || w.s.rating === "bad" ? w.s.rating : "";
      const ownScore = scoreIn(w.s.userScore);
      if (score != null || ownScore != null) {
        const combined = own || ownScore != null ? Math.round(orch.workRating(score, own, ownScore) * 10) / 10 : score;
        if (combined != null) {
          row.scoreSum += combined;
          row.scoreCount++;
          const delta = scoreAggregateDelta(combined);
          if (delta) {
            row.passCount += delta.passCount;
            row.passSum += delta.passSum;
            row.negWeight += delta.negWeight;
            row.negWeightedSum += delta.negWeightedSum;
          }
        }
      } else if (own === "good") {
        row.good++;
      } else if (own === "bad") {
        row.bad++;
      }
    }
    // A new Ask on a Line after a finished Work: that Work needed a correction or more.
    for (const l of allLines(state)) {
      yield;
      let last = null;
      for (const s of l.stations) {
        if (isWork(s)) last = s.state === "done" ? s : null;
        else if (s.kind === "ask" && !s.unsent && last) { const w = items.get(`${l.id}\0${last.id}`), row = w && rowOf(w); if (row) row.followups++; last = null; }
      }
    }
    return [...rows.values()].map(({ exp, expShort, expKept, expMoved, ...row }) => ({
      ...row,
      // Omitted for a row with no Work the person reacted to (upload contract: missing exp = nothing to add).
      ...(Object.keys(exp).length ? { exp, expShort, expKept, expMoved } : {}),
      scoreSum:Math.round(row.scoreSum * 10) / 10,
      passSum:Math.round(row.passSum * 10) / 10,
      negWeight:Math.round(row.negWeight * 100) / 100,
      negWeightedSum:Math.round(row.negWeightedSum * 100) / 100,
      minutes:Math.round(row.minutes * 10) / 10,
      costUsd:Math.round(row.costUsd * 10000) / 10000,
    }));
  }
  Object.assign(orch, { history, historyAsync, historySteps, feedbackLabelsVer, agentDays, agentDaySteps });
}

module.exports = { addHistory };
