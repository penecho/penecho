"use strict";

// Single-pass O(W) server aggregator matching apps/web/lines/stats.js computeProjectStats + work-pricing.js.
const LINE_STATUS = require("../../packages/shared/line-status.js");
const pricing = require("../../packages/shared/work-pricing.js");
const { outcomeOf, tookMs, labelMs, median, FAILS } = require("../../packages/shared/work-times.js");
const ExperienceSignal = require("../ratings/experience-signal.js");
const ExperienceRating = require("../../packages/shared/experience-rating.cjs");
const { LOCAL_THRESHOLDS } = require("../ratings/agent-index.js");

const DAY = 86400000;
const RATED_ENOUGH = 5;
const PERIOD_DAYS = { today: 1, "7d": 7, "30d": 30, "90d": 90, all: 0 };
const OWN_SCORE = { good: 4.5, bad: 2 };
const FAILS_SET = new Set(FAILS);
const LINE_KINDS = [
  ["working", "Working", "var(--c-run)"],
  ["waiting", "Needs you", "var(--amber-mark)"],
  ["ready", "Ready", "var(--c-ask)"],
  ["notes", "Notes only", "var(--line2)"],
  ["queued", "Not started", "var(--ink4, #b8bec8)"],
  ["done", "Finished", "var(--c-end)"],
  ["stopped", "Stopped", "var(--red)"],
  ["archived", "Archived", "#64748b"],
];
const LINE_OF_STATUS = {
  working: "working",
  waiting: "waiting",
  ready: "ready",
  notes: "notes",
  "not-started": "queued",
  done: "done",
  stopped: "stopped",
  landed: "done",
  closed: "archived",
};
const LINE_OF_STATE = {
  working: "working",
  wait: "waiting",
  ready: "ready",
  notes: "notes",
  backlog: "queued",
  landed: "done",
  error: "stopped",
};

const round1 = n => (n == null ? null : Math.round(n * 10) / 10);
const isWorkStep = s => Boolean(s && !s.unsent && LINE_STATUS.isWork(s));
const titleOf = l => l.title || l.name || l.slug || "Task";

function dayStart(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function periodStart(period, now) {
  const days = PERIOD_DAYS[period] || 0;
  return days ? dayStart(now) - (days - 1) * DAY : 0;
}
function orchScoreOf(value) {
  const n = Number(value);
  return value != null && value !== "" && n >= 1 && n <= 5 ? n : null;
}
function combinedScore(orchScore, ownRating) {
  const orch = orchScoreOf(orchScore);
  const own = OWN_SCORE[ownRating] ?? null;
  return orch == null ? own : own == null ? orch : (orch + 2 * own) / 3;
}
function tokensOf(t) {
  if (!t || t.inputTokens == null) return null;
  const cache = t.cacheReadInputTokens || 0;
  const newIn = Math.max(0, t.inputTokens - cache);
  const out = t.outputTokens || 0;
  return { newIn, out, cache, used: newIn + out };
}
function lineKind(l) {
  if (l.status === "closed" || l.archived || l.closed) return "archived";
  if (l.status === "landed") return LINE_OF_STATUS.landed;
  if (LINE_STATUS.lineNeedsYou(l)) return "waiting";
  if (LINE_OF_STATUS[l.status]) return LINE_OF_STATUS[l.status];
  const state = LINE_STATUS.lineState(l);
  return LINE_OF_STATE[state] || "working";
}
function defaultAgentMeta(id, agentMap) {
  const found = agentMap?.get(id);
  if (found) return { id, name: found.name || id, color: found.color || "#5b6472" };
  const name = String(id || "Agent");
  return { id, name: name[0].toUpperCase() + name.slice(1), color: "#5b6472" };
}

function* sumOf(works) {
  let done = 0, ended = 0, good = 0, bad = 0, rateable = 0;
  let orchSum = 0, orchCount = 0, combinedSum = 0, combinedCount = 0;
  let measuredCount = 0, usedTotal = 0, cacheTotal = 0;
  let pricedCount = 0, costTotal = 0;
  let add = 0, del = 0;
  const durs = [];
  const lineSet = new Set();
  const fails = Object.fromEntries(FAILS.map(k => [k, 0]));
  const expStrata = {}, expTotals = ExperienceSignal.emptyExpTotals();

  for (const w of works) {
    yield;
    if (w.exp) ExperienceSignal.addSignalToExp(expStrata, expTotals, w.exp);
    if (w.outcome === "done") done++;
    if (w.ended) ended++;
    if (w.rating === "good") good++;
    else if (w.rating === "bad") bad++;
    const orch = orchScoreOf(w.orchScore);
    if (orch != null) { orchSum += orch; orchCount++; }
    const comb = combinedScore(w.orchScore, w.rating);
    if (comb != null) { combinedSum += comb; combinedCount++; }
    if (w.tokens) {
      measuredCount++;
      usedTotal += w.tokens.used;
      cacheTotal += w.tokens.cache;
    }
    if (w.estimatedCost != null) {
      pricedCount++;
      costTotal += w.estimatedCost;
    }
    if (w.canRate) rateable++;
    if (w.ended && w.durMs > 0) durs.push(w.durMs);
    if (w.diff) {
      add += w.diff.add || 0;
      del += w.diff.del || 0;
    }
    lineSet.add(w.lineId);
    if (FAILS_SET.has(w.outcome)) fails[w.outcome]++;
  }

  const used = measuredCount ? usedTotal : null;
  const totalCost = pricedCount ? costTotal : null;
  return {
    works: works.length,
    done,
    ended,
    failed: ended - done,
    good,
    bad,
    rated: good + bad,
    score: orchCount ? round1(orchSum / orchCount) : null,
    scored: orchCount,
    rating: combinedCount ? round1(combinedSum / combinedCount) : null,
    combinedRated: combinedCount,
    estimatedCost: totalCost,
    priced: pricedCount,
    costPerWork: pricedCount ? totalCost / pricedCount : null,
    rateable,
    finishedPct: ended ? Math.round(100 * done / ended) : null,
    goodPct: good + bad ? Math.round(100 * good / (good + bad)) : null,
    tokens: used,
    cache: measuredCount ? cacheTotal : null,
    tokensPerWork: measuredCount ? Math.round(used / measuredCount) : null,
    perGood: used != null && good ? used / good : null,
    typicalMs: median(durs),
    add,
    del,
    lines: lineSet.size,
    fails,
    // Your Experience Rate (M15) evidence in this group: Works the person reacted to. A score is added where the group is one
    // setting (experienceRow); groups of mixed settings keep the counts only.
    experience: {
      method: ExperienceRating.METHOD_VERSION,
      n: Object.values(expStrata).reduce((n, t) => n + t[0] + t[1] + t[2], 0),
      fellShort: expTotals.expShort,
      kept: expTotals.expKept,
      moved: expTotals.expMoved,
    },
  };
}

// The Section 5 row of one setting from a period table, rounded, onto a group's experience counts.
// Settings pool across agent apps (and models across efforts/apps), so `n` / `settingN` and the
// breakdown counts reflect the pooled row that produced the score, while `rowN` preserves this row's own count.
function experienceRow(sum, row) {
  const rowN = sum.experience.n;
  const out = {
    ...sum.experience,
    settingN: rowN,
    rowN,
    score: null,
    low: null,
    high: null,
    status: "insufficient",
    rank: null,
    topGroup: false,
  };
  if (!row) return out;
  const pooledN = Math.round(row.n);
  return {
    ...out,
    n: pooledN,
    settingN: pooledN,
    rowN,
    fellShort: Number(row.fellShort) || 0,
    kept: Number(row.kept) || 0,
    moved: Number(row.moved) || 0,
    score: row.score == null ? null : round1(row.score),
    low: row.low == null ? null : round1(row.low),
    high: row.high == null ? null : round1(row.high),
    status: row.status,
    rank: row.rank ?? null,
    topGroup: Boolean(row.topGroup),
  };
}

// Period tables: per model × effort (agent apps pooled) and per model (efforts pooled, as the Home models table).
function* experienceTables(works) {
  const bySetting = new Map(), byModel = new Map();
  const add = (map, key, model, effort, w) => {
    const e = map.get(key) || { key, model, effort, strata: {}, totals: ExperienceSignal.emptyExpTotals() };
    ExperienceSignal.addSignalToExp(e.strata, e.totals, w.exp);
    map.set(key, e);
  };
  for (const w of works) {
    yield;
    if (!w.exp || !w.expModel) continue;
    add(bySetting, ExperienceRating.settingKey(w.expModel, w.expEffort), w.expModel, w.expEffort, w);
    add(byModel, w.expModel, w.expModel, "", w);
  }
  const score = map => ExperienceRating.scoreExperience([...map.values()].map(e => ({ key: e.key, model: e.model, effort: e.effort,
    strata: e.strata, fellShort: e.totals.expShort, kept: e.totals.expKept, moved: e.totals.expMoved })), LOCAL_THRESHOLDS);
  return { setting: score(bySetting), model: score(byModel) };
}

function* savingsOf(works) {
  let count = 0, freshIn = 0, resumedIn = 0, freshUsd = 0, resumedUsd = 0, freshCost = 0, resumedCost = 0;
  let allPriced = true;
  for (const w of works) {
    yield;
    const r = w.cost;
    if (!r) continue;
    count++;
    freshIn += r.fresh?.tokensIn || 0;
    resumedIn += r.resumed?.tokensIn || 0;
    freshCost += r.fresh?.cost || 0;
    resumedCost += r.resumed?.cost || 0;
    if (r.fresh?.usd != null && r.resumed?.usd != null) {
      freshUsd += r.fresh.usd;
      resumedUsd += r.resumed.usd;
    } else {
      allPriced = false;
    }
  }
  if (!count) return null;
  const share = (a, b) => (b > 0 ? Math.round(1000 * (b - a) / b) / 10 : null);
  return {
    works: count,
    fewer: resumedIn - freshIn,
    tokensPercent: share(freshIn, resumedIn),
    costPercent: allPriced ? share(freshUsd, resumedUsd) : share(freshCost, resumedCost),
  };
}

function dayColumns(period, now, works, dayCountsByAgent) {
  let n = PERIOD_DAYS[period] || 0;
  if (!n) {
    let oldest = now;
    for (const w of works) if (w.time && w.time < oldest) oldest = w.time;
    n = Math.max(14, Math.min(90, Math.round((dayStart(now) - dayStart(oldest)) / DAY) + 1));
  }
  const start = dayStart(now);
  return Array.from({ length: n }, (_, i) => {
    const ms = start - (n - 1 - i) * DAY;
    const key = dayKey(ms);
    const byAgent = dayCountsByAgent.get(key) || {};
    let total = 0;
    for (const c of Object.values(byAgent)) total += c;
    return { key, ms, ago: n - 1 - i, total, byAgent };
  });
}

const STATS_CACHE_MAX = 32;
const statsCache = new Map();

// Both entry points consume the same calculation. Only the async driver yields to I/O.
function finishSteps(steps) {
  let step;
  do { step = steps.next(); } while (!step.done);
  return step.value;
}

async function runSteps(steps, yieldEveryMs = 5, cancelled = null) {
  const budget = Math.min(5, Math.max(1, Number(yieldEveryMs) || 5));
  let deadline = performance.now() + budget;
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    if (performance.now() < deadline) continue;
    await new Promise(resolve => setImmediate(resolve));
    if (cancelled?.()) return;
    deadline = performance.now() + budget;
  }
}

const ratingChecks = new WeakMap();
const viewFlights = new Map();

function* viewSteps(state, { period = "30d", agent = "all", rateLimit = 50, prices = [], pricesKey = "", agents = [], now = Date.now(), getPersistedLabel = null, feedbackLabelsVer = "" } = {}, asyncView = false) {
  const normPeriod = Object.prototype.hasOwnProperty.call(PERIOD_DAYS, period) ? period : "30d";
  const normAgent = String(agent || "all").trim() || "all";
  const rawLimit = rateLimit === undefined || rateLimit === null || rateLimit === "" ? 50 : rateLimit;
  const unlimited = rawLimit === 0 || String(rawLimit).trim().toLowerCase() === "all" || String(rawLimit).trim() === "0";
  const normRateLimit = unlimited ? 0 : Math.max(1, Math.min(10000, Math.floor(Number(rawLimit) || 50)));
  const today = dayKey(now);
  const rev = state?.rev || "";
  const hasLabelLookup = typeof getPersistedLabel === "function";
  const labelVer = feedbackLabelsVer == null ? "" : String(feedbackLabelsVer);
  const cacheKey = rev && (!hasLabelLookup || labelVer !== "")
    ? `${rev}\0${pricesKey}\0${hasLabelLookup ? 1 : 0}\0${labelVer}\0${normPeriod}\0${normAgent}\0${today}\0${normRateLimit}`
    : "";

  yield cacheKey;
  if (cacheKey && statsCache.has(cacheKey)) {
    const hit = statsCache.get(cacheKey);
    statsCache.delete(cacheKey);
    statsCache.set(cacheKey, hit);
    return hit;
  }

  const agentMap = new Map();
  for (const a of agents || []) if (a?.id) agentMap.set(a.id, a);

  const since = periodStart(normPeriod, now);
  const all = [...(state?.lines || []), ...(state?.landed || []), ...(state?.backlog || [])];
  const pricesByModel = new Map();
  const everyWork = [];
  const live = [];
  const liveLineIds = new Set();
  const lineKindById = new Map();
  const prior = state && ratingChecks.get(state);
  const knownRatings = asyncView && rev && prior?.rev === rev ? prior.value : undefined;
  let hasAnyRatings = knownRatings ?? false;

  for (const l of all) {
    yield;
    const kind = lineKind(l);
    lineKindById.set(l.id, kind);
    // Activity metadata can lag a Work. Check actual times and live states before
    // dropping a closed Line, retaining its contribution to the all-time rating flag.
    if (asyncView && since && kind === "archived" && !(l.lastActivityAt >= since || l.updatedAt >= since)) {
      let skip = true;
      for (const s of l.stations || []) {
        yield;
        if (!isWorkStep(s)) continue;
        const outcome = outcomeOf(s);
        if (outcome === "todo" && !s.startedAt) continue;
        if (outcome === "active" || outcome === "wait" || (s.state === "error" && l.status === "stopped")
          || (s.endedAt || s.startedAt || labelMs(s.when)) >= since) { skip = false; break; }
        if (knownRatings === undefined && !hasAnyRatings && s.kind !== "review" && !s.isReview
          && combinedScore(s.orchScore, s.rating) != null) hasAnyRatings = true;
      }
      if (skip) continue;
    }
    let lastWorkStep = null;
    let signals = null;
    const signalOf = s => {
      if (!signals) { try { signals = ExperienceSignal.computeLineExperienceSignals(l, null, { getPersistedLabel }); } catch { signals = new Map(); } }
      const sig = signals.get(s.id);
      return sig && sig.y != null && ExperienceRating.STRATUM_KEYS.includes(sig.stratum) ? sig : null;
    };
    for (const s of l.stations || []) {
      yield;
      if (!isWorkStep(s)) continue;
      lastWorkStep = s;
      const outcome = outcomeOf(s);
      const id = String(s.agent || l.agent || "agent").replace(/^@/, "");
      if (outcome === "todo" && !s.startedAt) continue;
      const time = s.endedAt || s.startedAt || labelMs(s.when);
      const isReview = s.kind === "review" || Boolean(s.isReview);
      const rating = !isReview && (s.rating === "good" || s.rating === "bad") ? s.rating : "";
      const orchScore = isReview ? null : s.orchScore;
      if (knownRatings === undefined && !hasAnyRatings && combinedScore(orchScore, rating) != null) hasAnyRatings = true;

      // Older runs still determine the all-time rating flag and the last
      // step of a waiting line. Only live or stopped runs need detail outside the period.
      if (asyncView && since && !(time >= since) && outcome !== "active" && outcome !== "wait"
        && !(s.state === "error" && l.status === "stopped")) continue;
      const durMs = s.startedAt && s.endedAt > s.startedAt ? s.endedAt - s.startedAt : tookMs(s.took);
      const startup = s.tokens?.startup;
      const priceModel = pricing.priceModelOf(s);
      if (!pricesByModel.has(priceModel)) pricesByModel.set(priceModel, pricing.priceFor(priceModel, prices));
      const model = pricing.modelOf(s);
      const effort = s.picked?.effort || s.selected?.effort || "";
      const w = {
        lineId: l.id,
        lineTitle: titleOf(l),
        lineKind: kind,
        stepId: s.id,
        label: String(s.label || "Work").replace(/^Work(?=$|\s+\d+$)/, "Run"),
        agent: id,
        savedAgent: s.savedAgent || "",
        model,
        effort,
        estimatedCost: pricing.estimate(s.tokens, pricesByModel.get(priceModel)),
        outcome,
        ended: outcome === "done" || FAILS_SET.has(outcome),
        live: outcome === "active" || outcome === "wait",
        time,
        day: time ? dayKey(time) : "",
        durMs,
        tokens: tokensOf(s.tokens),
        cost: startup?.status === "compared" && startup.cost ? startup.cost : null,
        diff: s.diff || null,
        rating,
        note: isReview ? "" : s.ratingNote || "",
        ratedAt: isReview ? 0 : labelMs(s.ratedAt),
        orchScore,
        orchNote: isReview ? "" : s.orchNote || "",
        canRate: !isReview && (s.state === "done" || s.state === "off"),
        carriedFrom: s.carriedFrom?.agent ? String(s.carriedFrom.agent).replace(/^@/, "") : "",
        now: s.now || "",
        why: s.why || "",
        exp: isReview ? null : signalOf(s),
        expModel: ExperienceSignal.modelKey(model),
        expEffort: ExperienceSignal.effortKey(effort || s.effort || ""),
      };
      everyWork.push(w);
      if (w.live || (s.state === "error" && l.status === "stopped")) {
        live.push({ ...w, status: outcome === "active" ? "working" : outcome === "wait" ? "waiting" : "failed" });
        liveLineIds.add(l.id);
      }
    }
    if (kind === "waiting" && !liveLineIds.has(l.id)) {
      live.push({
        lineId: l.id,
        lineTitle: titleOf(l),
        stepId: lastWorkStep?.id || "",
        agent: String(lastWorkStep?.agent || l.agent || "agent").replace(/^@/, ""),
        status: "waiting",
        why: "",
      });
      liveLineIds.add(l.id);
    }
  }

  if (rev) ratingChecks.set(state, { rev, value:hasAnyRatings });
  const periodWorks = [];
  const rescuedByAgent = new Map();
  const handedOffByAgent = new Map();
  const agentChoiceSet = new Set();

  for (const w of everyWork) {
    yield;
    if (!(w.live || (since ? w.time >= since : true))) continue;
    periodWorks.push(w);
    agentChoiceSet.add(w.agent);
    if (w.carriedFrom && w.carriedFrom !== w.agent && w.outcome === "done") {
      rescuedByAgent.set(w.agent, (rescuedByAgent.get(w.agent) || 0) + 1);
      handedOffByAgent.set(w.carriedFrom, (handedOffByAgent.get(w.carriedFrom) || 0) + 1);
    }
  }
  if (normAgent !== "all") agentChoiceSet.add(normAgent);

  const works = normAgent === "all" ? periodWorks.slice() : periodWorks.filter(w => w.agent === normAgent);
  works.sort((a, b) => b.time - a.time);

  // Each group is a subset of works. A full-size group has the same members
  // in the same order. Keep the overall-only fields off its shared summary.
  const fullSum = yield* sumOf(works);
  const totals = { ...fullSum, saved:yield* savingsOf(works) };
  // The person's average over every Work in the period (all agents), so a filtered view keeps the same scale.
  yield;
  const expTables = yield* experienceTables(periodWorks);
  totals.experience = { ...totals.experience, average: round1(100 * expTables.setting.P) };

  const nowList = normAgent === "all" ? live : live.filter(x => x.agent === normAgent);
  const liveWorkingAgents = new Set();
  const liveWaitingAgents = new Set();
  for (const x of live) {
    if (x.status === "working") liveWorkingAgents.add(x.agent);
    else if (x.status === "waiting") liveWaitingAgents.add(x.agent);
  }

  // Single O(W) pass to index works by agent, model, (agent, model, effort), line, day, notes, and toRate.
  const worksByAgent = new Map();
  const worksByModel = new Map();
  const worksByLine = new Map();
  const agentModelGroups = new Map();
  const notesByAgent = new Map();
  const dayCountsByAgent = new Map();
  const toRateAll = [];

  for (const w of works) {
    yield;
    let byA = worksByAgent.get(w.agent);
    if (!byA) worksByAgent.set(w.agent, byA = []);
    byA.push(w);

    const modelName = w.model || "Not recorded";
    let byM = worksByModel.get(modelName);
    if (!byM) worksByModel.set(modelName, byM = []);
    byM.push(w);

    let byL = worksByLine.get(w.lineId);
    if (!byL) worksByLine.set(w.lineId, byL = []);
    byL.push(w);

    const amKey = JSON.stringify([w.agent, (w.model || "").toLowerCase(), w.effort || ""]);
    let grp = agentModelGroups.get(amKey);
    if (!grp) {
      const meta = defaultAgentMeta(w.agent, agentMap);
      agentModelGroups.set(amKey, grp = { key: amKey, runner: w.agent, name: meta.name, model: w.model || "", effort: w.effort || "", items: [], running: 0 });
    }
    grp.items.push(w);
    if (w.live) grp.running++;

    if (w.rating && w.note) {
      let notes = notesByAgent.get(w.agent);
      if (!notes) notesByAgent.set(w.agent, notes = []);
      notes.push(w);
    }

    if (w.canRate && !w.rating) toRateAll.push(w);

    if (w.day && w.outcome !== "todo") {
      let bucket = dayCountsByAgent.get(w.day);
      if (!bucket) dayCountsByAgent.set(w.day, bucket = {});
      bucket[w.agent] = (bucket[w.agent] || 0) + 1;
    }
  }

  if (normAgent !== "all" && !worksByAgent.has(normAgent)) worksByAgent.set(normAgent, []);

  const agentsOut = [];
  for (const [id, mine] of worksByAgent.entries()) {
    yield;
    const sum = mine.length === works.length ? fullSum : yield* sumOf(mine);
    const meta = defaultAgentMeta(id, agentMap);
    const byM = new Map();
    for (const w of mine) {
      yield;
      const m = w.model || "Not recorded";
      let arr = byM.get(m);
      if (!arr) byM.set(m, arr = []);
      arr.push(w);
    }
    const agentSubModels = [];
    for (const [model, list] of byM) {
      const sub = list.length === mine.length ? sum : yield* sumOf(list);
      agentSubModels.push({ model, ...sub });
    }
    agentSubModels.sort((a, b) => b.works - a.works);

    agentsOut.push({
      id,
      name: meta.name,
      color: meta.color,
      ...sum,
      models: agentSubModels,
      working: liveWorkingAgents.has(id),
      waiting: liveWaitingAgents.has(id),
      share: totals.works ? Math.round(100 * sum.works / totals.works) : 0,
      rescued: rescuedByAgent.get(id) || 0,
      handedOff: handedOffByAgent.get(id) || 0,
    });
  }

  const enough = agentsOut.filter(a => a.rated >= RATED_ENOUGH);
  const best = enough.length > 1 ? enough.reduce((a, b) => (b.goodPct > a.goodPct ? b : a)).id : "";
  const enoughGood = enough.filter(a => a.perGood != null);
  const least = enoughGood.length > 1 ? enoughGood.reduce((a, b) => (b.perGood < a.perGood ? b : a)).id : "";

  const agentModels = [];
  for (const g of agentModelGroups.values()) {
    const sum = g.items.length === works.length ? fullSum : yield* sumOf(g.items);
    const mk = ExperienceSignal.modelKey(g.model);
    const ek = ExperienceSignal.effortKey(g.effort);
    const excluded = String(g.runner || "").trim().toLowerCase() === "penecho";
    const row = !excluded && mk && ek ? expTables.setting.byKey.get(ExperienceRating.settingKey(mk, ek)) : null;
    agentModels.push({
      key: g.key,
      runner: g.runner,
      name: g.name,
      model: g.model,
      effort: g.effort,
      running: g.running,
      ...sum,
      experience: experienceRow(sum, row),
    });
  }
  agentModels.sort((a, b) => b.works - a.works || a.name.localeCompare(b.name));

  // Single O(L) pass for breakdown, lineCount, openLines
  const kindCounts = new Map();
  let lineCount = 0;
  let openLines = 0;
  for (const l of all) {
    yield;
    const included = worksByLine.has(l.id)
      || (normAgent === "all" && (!since || (l.lastActivityAt || l.updatedAt || labelMs(l.started)) >= since));
    if (!included) continue;
    lineCount++;
    const k = lineKindById.get(l.id);
    kindCounts.set(k, (kindCounts.get(k) || 0) + 1);
    if (k === "working" || k === "waiting" || k === "ready") openLines++;
  }
  const breakdown = LINE_KINDS
    .map(([kind, label, color]) => ({ kind, label, color, count: kindCounts.get(kind) || 0 }))
    .filter(x => x.count);

  const modelsOut = [];
  for (const [model, mine] of worksByModel) {
    const by = {};
    let allExcluded = true;
    for (const w of mine) {
      yield;
      by[w.agent] = (by[w.agent] || 0) + 1;
      if (String(w.agent || "").trim().toLowerCase() !== "penecho") allExcluded = false;
    }
    const topAgent = Object.entries(by).sort((a, b) => b[1] - a[1])[0][0];
    const sum = mine.length === works.length ? fullSum : yield* sumOf(mine);
    const mk = ExperienceSignal.modelKey(model === "Not recorded" ? "" : model);
    const row = !allExcluded && mk ? expTables.model.byKey.get(mk) : null;
    modelsOut.push({ model, agent:topAgent, ...sum, experience:experienceRow(sum, row) });
  }
  modelsOut.sort((a, b) => b.works - a.works);

  const why = agentsOut
    .map(a => ({
      id: a.id,
      name: a.name,
      fails: a.fails,
      notes: (notesByAgent.get(a.id) || []).slice().sort((x, y) => (y.ratedAt || y.time) - (x.ratedAt || x.time)),
    }))
    .filter(x => x.notes.length || FAILS.some(k => x.fails[k]));

  const days = dayColumns(normPeriod, now, works, dayCountsByAgent);

  const result = {
    rev,
    method: ExperienceRating.METHOD_VERSION,
    period: normPeriod,
    agent: normAgent,
    since,
    totals,
    now: nowList,
    agents: agentsOut,
    agentModels,
    best,
    least,
    breakdown,
    models: modelsOut,
    why,
    toRate: normRateLimit === 0 ? toRateAll : toRateAll.slice(0, normRateLimit),
    toRateTotal: toRateAll.length,
    days,
    agentChoices: [...agentChoiceSet],
    openLines,
    lineCount,
    hasAnyRatings,
  };

  if (cacheKey) {
    statsCache.delete(cacheKey);
    statsCache.set(cacheKey, result);
    while (statsCache.size > STATS_CACHE_MAX) statsCache.delete(statsCache.keys().next().value);
  }
  return result;
}

function statisticsViewFromState(state, opts) {
  return finishSteps(viewSteps(state, opts));
}

function statisticsViewFromStateAsync(state, opts = {}) {
  const steps = viewSteps(state, opts, true);
  const key = steps.next().value;
  if (!key) return runSteps(steps, 2);
  if (viewFlights.has(key)) return viewFlights.get(key);
  const pending = runSteps(steps, 2).finally(() => viewFlights.delete(key));
  viewFlights.set(key, pending);
  return pending;
}

module.exports = { statisticsViewFromState, statisticsViewFromStateAsync, finishSteps, runSteps };
