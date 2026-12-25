"use strict";
// Your Experience Rate (method 7.0, rule M15; Section 5 Step 1 of model-rating-rule.md): the person's signal on each Work.
//   v  did it fall short?  The person's mark (good / user score >= 4 -> 1, bad / user score <= 3 -> 0) always wins. Unmarked:
//      the very next Ask on the Line, before any other Work, labelled by next-ask-label.js (C -> 0, R/N -> 1, X -> none).
//   k  did they keep the model?  Only with no mark and a v, when this Work finished cleanly and the next Work (after that Ask)
//      ran on the same model and effort (1) or another (0). Never after an auto-pick, a workflow step, on a sub-Line, or
//      when either Work lacks a concrete model and explicit effort.
//   y  the mean of whichever of v and k exist: 0, 0.5 or 1; none without v (missing feedback is never good or bad).
//   stratum  Line context (d direct, o Orchestrator, s sub-Line) × length of the cleaned Ask that started the Work.
// Reviewer and coordinator scores, review verdicts, defects and finish rate are never read here. One O(stations) pass per Line.

const LINE_STATUS = require("../../packages/shared/line-status.js");
const { concreteModel, priceModelOf } = require("../../packages/shared/work-pricing.js");
const { stratumKey } = require("../../packages/shared/experience-rating.cjs");
const { classifyNextAsk, stationAskHash, cleanAskText } = require("./next-ask-label.js");
const { isTrivialAsk, isDelegatedReviewBrief } = require("../../packages/language/job-scope.js");

const modelKey = model => concreteModel(concreteModel(String(model || "")).toLowerCase().replace(/^(?:(?:us|eu|apac)\.)?anthropic\./, ""));
// "opus" names the same model as "claude-opus-5-5" (an app's short name for its newest version); "gpt-6-astra" is not "gpt-6.2-astra".
function sameModel(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return /^[a-z]+$/.test(short) && long.split(/[-/_.\s]+/).includes(short);
}
const effortKey = effort => {
  const e = String(effort ?? "").trim().toLowerCase();
  return e && e !== "default" ? e : "";
};
// Judging steps of a workflow review someone else's Work: they are not deliverables.
const JUDGE_STEP = /^(?:review|verify|verification|criteria|check|checks|judge|acceptance|challenge|challenger)(?:[-_\s].*)?$/i;
// A station can start several runs. Reuse only the text-dependent test,
// leaving review scope, diff and outcome checks specific to each run.
const startingAsks = new WeakMap();
function startingAskFacts(station) {
  const text = station?.text || "";
  if (!text) return { cleaned:"", trivial:false };
  const prior = startingAsks.get(station);
  if (prior?.text === text) return prior;
  const cleaned = cleanAskText(text);
  const facts = { text, cleaned, trivial:isTrivialAsk(cleaned) };
  startingAsks.set(station, facts);
  return facts;
}

const SETTLED = new Set(["done", "off", "error"]);
const isWorkStation = s => Boolean(s && !s.unsent && LINE_STATUS.isWork(s));
const isAskStation = s => Boolean(s && s.kind === "ask" && !s.unsent);

/** "d" direct, "o" Orchestrator Line, "s" sub-Line. A regular Line that sent Works to the Orchestrator (orchWorks) stays direct. */
function lineContext(line) {
  if (!line) return "d";
  if (line.orchestratedBy || line.orchestratedBySlug) return "s";
  if (line.orchestrator === true || (line.orchestratorRef && !line.orchWorks)) return "o";
  return "d";
}

/** The person's mark as v, or null without one. A user score decides over the good/bad word. */
function markV(s) {
  const score = s.userScore == null || s.userScore === "" ? NaN : Number(s.userScore);
  if (Number.isFinite(score) && score >= 1 && score <= 5) {
    if (score >= 4) return 1;
    if (score <= 3) return 0;
  }
  if (s.rating === "good") return 1;
  if (s.rating === "bad") return 0;
  return null;
}

function itemsById(workItems) {
  const map = new Map();
  if (!workItems) return map;
  const list = workItems instanceof Map ? [...workItems.values()] : Array.isArray(workItems) ? workItems : [];
  for (const w of list) if (w?.s?.id) map.set(w.s.id, w);
  return map;
}

/**
 * Per-Work M15 signals of one Line: Map<stepId, { v, k, y, stratum, labelSource, fellShort, kept }> for every settled
 * deliverable Work (others are left out). workItems: orchestrator.history() items of this Line (array or Map) for the
 * resolved model, effort and review/trivial facts; without them the station's own model and effort are used.
 * getPersistedLabel(slug, workId, hash) -> { label, source } | null: a reader model's label for that exact next-Ask text.
 */
function computeLineExperienceSignals(line, workItems = null, { getPersistedLabel = null } = {}) {
  const out = new Map();
  const stations = Array.isArray(line?.stations) ? line.stations : [];
  if (!stations.length) return out;
  const items = itemsById(workItems);
  const ctx = lineContext(line);
  const slug = String(line.slug || line.id || "");
  const settingOf = s => {
    const w = items.get(s.id);
    const model = modelKey(w ? w.model : priceModelOf(s));
    const effort = effortKey(w ? (w.effort ?? "") : (s.picked?.effort || (s.selected ? s.selected.effort : "") || s.effort || ""));
    return { model, effort };
  };
  let lastAsk = null;
  for (let i = 0; i < stations.length; i++) {
    const s = stations[i];
    if (isAskStation(s)) { lastAsk = s; continue; }
    if (!isWorkStation(s)) continue;
    const startedBy = lastAsk || line.ask || null;
    const w = items.get(s.id);
    const runner = String(s.agent || w?.r?.agent || "").trim().toLowerCase();
    const { model, effort } = settingOf(s);
    if (!SETTLED.has(s.state) || runner === "penecho" || !model || !effort) continue;
    if (w?.isReview || w?.trivial || s.kind === "review" || s.challenge?.role === "brief") continue;
    if (s.workflowStep && JUDGE_STEP.test(String(s.workflowStep))) continue;
    const { cleaned:askText, trivial } = startingAskFacts(startedBy);
    if (askText && (trivial || (ctx === "s" && isDelegatedReviewBrief(askText, { title:line.title, slug, diff:s.diff || null })))) continue;
    const stratum = stratumKey(ctx, startedBy ? askText.length : NaN);

    // The very next Ask, before any other Work; and the Work that Ask started.
    let nextAsk = null, nextWork = null;
    for (let j = i + 1; j < stations.length; j++) {
      const t = stations[j];
      if (isWorkStation(t)) { if (nextAsk) nextWork = t; break; }
      if (isAskStation(t) && !nextAsk) nextAsk = t;
    }

    const marked = markV(s);
    let v = null, k = null, labelSource = "none";
    if (marked != null) {
      v = marked;
      labelSource = "mark";
    } else if (nextAsk) {
      let persistedLabel = null;
      if (typeof getPersistedLabel === "function") {
        const hash = stationAskHash(nextAsk);
        try {
          const found = getPersistedLabel(slug, s.id, hash);
          if (found?.label) persistedLabel = { label:found.label, source:found.source || "model", hash };
        } catch { /* A missing label store leaves the rule to decide. */ }
      }
      const labelled = classifyNextAsk(nextAsk, { persistedLabel });
      if (labelled.label === "C") v = 0;
      else if (labelled.label === "R" || labelled.label === "N") v = 1;
      if (v != null) labelSource = labelled.source === "model" ? "model" : "rule";
      if (v != null && ctx !== "s" && s.state === "done" && !s.stopWhy && !s.workflowStep && !nextAsk.autoPick
        && nextWork && !nextWork.autopilot && !nextWork.workflowStep && nextWork.challenge?.role !== "brief") {
        const next = settingOf(nextWork);
        if (next.model && next.effort) k = sameModel(next.model, model) && next.effort === effort ? 1 : 0;
      }
    }
    const y = v == null ? null : k == null ? v : (v + k) / 2;
    out.set(s.id, { v, k, y, stratum, labelSource, fellShort:v === 0, kept:k === 1 ? true : k === 0 ? false : null });
  }
  return out;
}

const emptyExpTotals = () => ({ expShort:0, expKept:0, expMoved:0 });
/** Adds one signal with a y to `exp` ({ stratum: [y0, yHalf, y1] }) and the upload totals. Signals without y are skipped. */
function addSignalToExp(exp, totals, sig) {
  if (!sig || sig.y == null) return false;
  const t = exp[sig.stratum] || (exp[sig.stratum] = [0, 0, 0]);
  t[sig.y === 0 ? 0 : sig.y === 1 ? 2 : 1]++;
  if (totals) {
    if (sig.v === 0) totals.expShort++;
    if (sig.labelSource !== "mark" && sig.k === 1) totals.expKept++;
    if (sig.labelSource !== "mark" && sig.k === 0) totals.expMoved++;
  }
  return true;
}

module.exports = { computeLineExperienceSignals, lineContext, markV, addSignalToExp, emptyExpTotals, modelKey, effortKey, sameModel };
