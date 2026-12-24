"use strict";
// Your Experience Rate (method 7.0, rule M15): the single source of the rating rule.
// Zero dependencies and no module loading of its own, so it loads from CommonJS
// and, as a .cjs file, from ESM (`import rating from ".../experience-rating.cjs"`, or named imports).
//
// Each Work with a y (0, 0.5 or 1) is counted per model × effort and stratum as [y0, yHalf, y1]. A stratum is the Line
// context (d direct, o orchestrator, s sub-Line) × the length band of the Ask that started the Work (0 <80, 1 80-249,
// 2 250-499, 3 >=500). "u" holds Works whose stratum is unknown: they always use e = P and never enter a stratum or
// context mean. Everything below works on weighted sufficient statistics, so a caller may scale an entry with `weight`.

const METHOD_VERSION = "7.0";
const RULE_ID = "M15";
const STRATUM_CONTEXTS = Object.freeze(["d", "o", "s"]);
const STRATUM_LENGTHS = Object.freeze(["0", "1", "2", "3"]);
const STRATUM_KEYS = Object.freeze(["d0", "d1", "d2", "d3", "o0", "o1", "o2", "o3", "s0", "s1", "s2", "s3"]);
const UNKNOWN_STRATUM = "u";
const PRIOR_STRENGTH = 10;
const STRATUM_MIN_WORKS = 20;
const MIN_PRELIMINARY = 10;
const MIN_RATED = 30;
const DEFAULT_SD = 0.3427;
const Z_95 = 1.96;
const REVIEWER_MIN_WORKS = 40;
const REVIEWER_MIN_AUC = 0.70;
const BASELINE_P = 0.7;

const CONTEXT_NAMES = Object.freeze({ d: "d", direct: "d", o: "o", orchestrator: "o", coord: "o", s: "s", sub: "s", subline: "s" });
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

/** Stratum code for a Line context ("d"/"direct", "o"/"orchestrator", "s"/"sub") and Ask length; "u" when either is unknown. */
function stratumKey(ctx, askLen) {
  const c = typeof ctx === "string" && has(CONTEXT_NAMES, ctx) ? CONTEXT_NAMES[ctx] : null;
  if (!c || typeof askLen !== "number" || !Number.isFinite(askLen) || askLen < 0) return UNKNOWN_STRATUM;
  return c + (askLen < 80 ? "0" : askLen < 250 ? "1" : askLen < 500 ? "2" : "3");
}

/** True for the 12 named strata and "u". */
function isValidStratumKey(key) {
  return key === UNKNOWN_STRATUM || STRATUM_KEYS.includes(key);
}

const isCount = (x) => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isPlainObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x)
  && (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);

/**
 * Copy of `{ stratum: [y0, yHalf, y1] }` counts, or null when anything is wrong: not a plain object, an unknown key,
 * a value that is not an array of exactly three safe non-negative integers.
 */
function normalizeExpCounts(raw) {
  if (!isPlainObject(raw)) return null;
  const out = {};
  for (const key of Reflect.ownKeys(raw)) {
    if (typeof key !== "string" || !isValidStratumKey(key)) return null;
    const t = raw[key];
    if (!Array.isArray(t) || t.length !== 3 || !isCount(t[0]) || !isCount(t[1]) || !isCount(t[2])) return null;
    out[key] = [t[0], t[1], t[2]];
  }
  return out;
}

/** Adds source counts into target (created when missing) and returns target. Throws TypeError on invalid source. */
function mergeExpCounts(target, source) {
  const src = normalizeExpCounts(source);
  if (!src) throw new TypeError("mergeExpCounts: invalid experience counts");
  const out = target || {};
  for (const key of Object.keys(src)) {
    const t = has(out, key) && Array.isArray(out[key]) ? out[key] : (out[key] = [0, 0, 0]);
    for (let i = 0; i < 3; i++) t[i] = (t[i] || 0) + src[key][i];
  }
  return out;
}

/** Unweighted totals over every stratum, "u" included: n Works, Σy and Σy². */
function sumExpCounts(exp) {
  let y0 = 0, yHalf = 0, y1 = 0;
  if (exp && typeof exp === "object") {
    for (const key of Object.keys(exp)) {
      const t = exp[key];
      if (!Array.isArray(t)) continue;
      y0 += Number(t[0]) || 0;
      yHalf += Number(t[1]) || 0;
      y1 += Number(t[2]) || 0;
    }
  }
  return { n: y0 + yHalf + y1, y0, yHalf, y1, ySum: 0.5 * yHalf + y1, y2Sum: 0.25 * yHalf + y1 };
}

function settingKey(model, effort) {
  return `${model}|${effort}`;
}

/** Weighted sufficient statistics of one [y0, yHalf, y1] tuple. */
function countsToStats(counts, weight = 1) {
  const [y0, yHalf, y1] = counts;
  return { w: weight * (y0 + yHalf + y1), wy: weight * (0.5 * yHalf + y1), wy2: weight * (0.25 * yHalf + y1) };
}

const num = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const STAT_KEYS = [...STRATUM_KEYS, UNKNOWN_STRATUM];
const emptyStats = () => ({ w: 0, wy: 0, wy2: 0 });
const addStats = (a, b) => { a.w += b.w; a.wy += b.wy; a.wy2 += b.wy2; };

/**
 * Scores every model × effort setting with the M15 rule. See the plan's Part 1 for the full shape; in short:
 * rating = 100 × (P + Σw(y − e) ÷ (W + 10)), range ± 100 × 1.96 × SD ÷ √(W + 10) clamped to [0, 100];
 * W < 10 insufficient (no number), 10 ≤ W < 30 preliminary (unranked), W ≥ 30 rated; Rated rows whose range reaches
 * the leader's low end form the top group. Entries sharing a key add up (their own weights apply first).
 */
function scoreExperience(entries, opts = {}) {
  const o = opts || {};
  const priorStrength = num(o.priorStrength, PRIOR_STRENGTH);
  const stratumMin = num(o.stratumMin, STRATUM_MIN_WORKS);
  const minPreliminary = num(o.minPreliminary, MIN_PRELIMINARY);
  const minRated = num(o.minRated, MIN_RATED);
  const defaultSd = num(o.defaultSd, DEFAULT_SD);
  const z = num(o.z, Z_95);
  const baselineP = num(o.baselineP, BASELINE_P);
  if (!Array.isArray(entries)) throw new TypeError("scoreExperience: entries must be an array");

  // 1. Weighted statistics per setting × stratum, per stratum and overall.
  const settings = new Map();
  const strata = {};
  for (const k of STAT_KEYS) strata[k] = emptyStats();
  const total = emptyStats();
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") throw new TypeError("scoreExperience: entry must be an object");
    const key = typeof entry.key === "string" && entry.key ? entry.key : settingKey(entry.model, entry.effort);
    const weight = entry.weight == null ? 1 : entry.weight;
    if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0) throw new TypeError(`scoreExperience: invalid weight for ${key}`);
    const counts = normalizeExpCounts(entry.strata == null ? {} : entry.strata);
    if (!counts) throw new TypeError(`scoreExperience: invalid strata for ${key}`);
    let s = settings.get(key);
    if (!s) {
      const cut = key.indexOf("|");
      s = {
        key,
        model: entry.model != null ? entry.model : cut >= 0 ? key.slice(0, cut) : key,
        effort: entry.effort != null ? entry.effort : cut >= 0 ? key.slice(cut + 1) : "",
        stats: {}, rawN: 0, fellShort: 0, kept: 0, moved: 0, meta: undefined,
      };
      settings.set(key, s);
    }
    if (s.meta === undefined && entry.meta !== undefined) s.meta = entry.meta;
    s.fellShort += num(entry.fellShort, 0);
    s.kept += num(entry.kept, 0);
    s.moved += num(entry.moved, 0);
    for (const k of Object.keys(counts)) {
      const st = countsToStats(counts[k], weight);
      s.rawN += counts[k][0] + counts[k][1] + counts[k][2];
      addStats(s.stats[k] || (s.stats[k] = emptyStats()), st);
      addStats(strata[k], st);
      addStats(total, st);
    }
  }

  // 2. P and the expected value e of each stratum.
  const P = total.w > 0 ? total.wy / total.w : baselineP;
  const contexts = {};
  for (const c of STRATUM_CONTEXTS) {
    contexts[c] = emptyStats();
    for (const l of STRATUM_LENGTHS) addStats(contexts[c], strata[c + l]);
  }
  const strataOut = {};
  const eOf = {};
  for (const k of STRATUM_KEYS) {
    const st = strata[k], ctx = contexts[k[0]];
    let e = P, fallback = "overall";
    if (st.w >= stratumMin && st.w > 0) { e = st.wy / st.w; fallback = "stratum"; }
    else if (ctx.w >= stratumMin && ctx.w > 0) { e = ctx.wy / ctx.w; fallback = "context"; }
    eOf[k] = e;
    strataOut[k] = { n: st.w, ySum: st.wy, e, fallback };
  }
  eOf[UNKNOWN_STRATUM] = P;
  strataOut[UNKNOWN_STRATUM] = { n: strata.u.w, ySum: strata.u.wy, e: P, fallback: "overall" };

  // 3. Residual spread SD of y − e over every Work.
  let sumD = 0, sumD2 = 0;
  for (const k of STAT_KEYS) {
    const st = strata[k], e = eOf[k];
    sumD += st.wy - st.w * e;
    sumD2 += st.wy2 - 2 * e * st.wy + st.w * e * e;
  }
  let sd = defaultSd;
  if (total.w > 1) {
    const mean = sumD / total.w;
    const variance = (sumD2 - total.w * mean * mean) / (total.w - 1);
    if (variance > 0 && Number.isFinite(variance)) sd = Math.sqrt(variance);
  }

  // 4. Rows.
  const rated = [], preliminary = [], insufficient = [];
  const byKey = new Map();
  for (const s of settings.values()) {
    let n = 0, deltaSum = 0;
    for (const k of Object.keys(s.stats)) {
      n += s.stats[k].w;
      deltaSum += s.stats[k].wy - s.stats[k].w * eOf[k];
    }
    const row = {
      key: s.key, model: s.model, effort: s.effort, n, rawN: s.rawN,
      fellShort: s.fellShort, kept: s.kept, moved: s.moved,
      deltaSum: null, score: null, low: null, high: null, halfWidth: null,
      status: "insufficient", rank: null, topGroup: false,
    };
    if (s.meta !== undefined) row.meta = s.meta;
    if (n >= minPreliminary) {
      const score = 100 * (P + deltaSum / (n + priorStrength));
      const halfWidth = 100 * z * sd / Math.sqrt(n + priorStrength);
      row.deltaSum = deltaSum;
      row.score = score;
      row.halfWidth = halfWidth;
      row.low = Math.max(0, score - halfWidth);
      row.high = Math.min(100, score + halfWidth);
      row.status = n >= minRated ? "rated" : "preliminary";
    }
    (row.status === "rated" ? rated : row.status === "preliminary" ? preliminary : insufficient).push(row);
    byKey.set(row.key, row);
  }
  const byScore = (a, b) => b.score - a.score || b.n - a.n || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  rated.sort(byScore);
  preliminary.sort(byScore);
  insufficient.sort((a, b) => b.n - a.n || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const leader = rated[0];
  rated.forEach((row, i) => {
    row.rank = i + 1;
    row.topGroup = row.high >= leader.low;
  });

  return { method: METHOD_VERSION, rule: RULE_ID, totalN: total.w, totalY: total.wy, P, sd, strata: strataOut, rated, preliminary, insufficient, byKey };
}

/**
 * Weak-reviewer admission bar (Section 5): a reviewer's scores must separate your y ≥ 0.5 Works from your y < 0.5 Works
 * with ROC AUC (Mann-Whitney, ties count half) ≥ minAuc on ≥ minWorks Works. pairs: Array<{ score, y }> or [score, y].
 * Pairs without a finite score and y are skipped.
 */
function evaluateReviewerBar(pairs, { minWorks = REVIEWER_MIN_WORKS, minAuc = REVIEWER_MIN_AUC } = {}) {
  const items = [];
  for (const p of Array.isArray(pairs) ? pairs : []) {
    if (!p || typeof p !== "object") continue;
    const score = Array.isArray(p) ? p[0] : p.score;
    const y = Array.isArray(p) ? p[1] : p.y;
    if (typeof score !== "number" || !Number.isFinite(score) || typeof y !== "number" || !Number.isFinite(y)) continue;
    items.push({ score, positive: y >= 0.5 });
  }
  items.sort((a, b) => a.score - b.score);
  let pos = 0, rankSum = 0;
  for (let i = 0; i < items.length;) {
    let j = i;
    while (j < items.length && items[j].score === items[i].score) j++;
    const rank = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) if (items[k].positive) { pos++; rankSum += rank; }
    i = j;
  }
  const n = items.length, neg = n - pos;
  const auc = pos > 0 && neg > 0 ? (rankSum - pos * (pos + 1) / 2) / (pos * neg) : null;
  return { n, pos, neg, auc, passesBar: n >= minWorks && auc !== null && auc >= minAuc };
}

module.exports = {
  METHOD_VERSION,
  RULE_ID,
  STRATUM_CONTEXTS,
  STRATUM_LENGTHS,
  STRATUM_KEYS,
  UNKNOWN_STRATUM,
  PRIOR_STRENGTH,
  STRATUM_MIN_WORKS,
  MIN_PRELIMINARY,
  MIN_RATED,
  DEFAULT_SD,
  Z_95,
  REVIEWER_MIN_WORKS,
  REVIEWER_MIN_AUC,
  BASELINE_P,
  stratumKey,
  isValidStratumKey,
  normalizeExpCounts,
  mergeExpCounts,
  sumExpCounts,
  settingKey,
  countsToStats,
  scoreExperience,
  evaluateReviewerBar,
};
