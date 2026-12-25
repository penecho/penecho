require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const MODULE = path.join(__dirname, "../../packages/shared/experience-rating.cjs");
const FIXTURE = require("../fixtures/experience-rating-worked-example.json");
const R = require(MODULE);

const entriesFromFixture = (weight) => Object.entries(FIXTURE.settings).map(([key, o]) => {
  const [model, effort] = key.split("|");
  return { key, model, effort, strata: o.strata, fellShort: o.fellShort, kept: o.kept, moved: o.moved, ...(weight == null ? {} : { weight }) };
});
const r1 = x => (x == null ? x : Number(x.toFixed(1)));

// Section 5 / .work/pe-2219-ratings/results-verify-rule.txt, in order.
const SECTION_5 = [
  ["gemini-4-neon|high", 250, 76.8, 72.7, 81.0, "rated"],
  ["claude-opus-5-5|high", 180, 76.1, 71.3, 81.0, "rated"],
  ["gemini-4-neon|xhigh", 160, 75.7, 70.5, 80.8, "rated"],
  ["claude-fable-5-2|medium", 26, 75.6, 64.4, 86.8, "preliminary"],
  ["claude-opus-5-5|xhigh", 55, 72.3, 64.0, 80.7, "rated"],
  ["gpt-6-astra|xhigh", 27, 72.1, 61.1, 83.2, "preliminary"],
  ["claude-opus-5-5|medium", 112, 71.6, 65.5, 77.7, "rated"],
  ["gemini-4-neon|medium", 39, 71.3, 61.7, 80.9, "rated"],
  ["claude-sonnet-5-5|xhigh", 15, 68.8, 55.4, 82.2, "preliminary"],
  ["deepseek-flash|max", 17, 66.3, 53.4, 79.2, "preliminary"],
  ["kimi-k3.1-pro|max", 14, 66.0, 52.3, 79.7, "preliminary"],
  ["gpt-6.2-sol|xhigh", 48, 65.6, 56.8, 74.5, "rated"],
  ["gpt-6.2-sol|high", 13, 64.6, 50.6, 78.6, "preliminary"],
  ["gemini-4-hydrogen|xhigh", 16, 62.8, 49.6, 76.0, "preliminary"],
  ["gpt-6.2-astra|xhigh", 30, 59.9, 49.3, 70.5, "rated"],
  ["claude-sonnet-5-5|high", 14, 59.7, 46.0, 73.4, "preliminary"],
];

test("module has no require() calls and loads the same from CommonJS and ESM", () => {
  const src = fs.readFileSync(MODULE, "utf8");
  assert.equal(/\brequire\s*\(/.test(src), false);
  assert.equal(/^\s*import\s/m.test(src), false);
  const esm = `import x from ${JSON.stringify("file://" + MODULE)}; import { METHOD_VERSION as v } from ${JSON.stringify("file://" + MODULE)}; console.log(x.METHOD_VERSION + " " + v);`;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", esm], { encoding: "utf8", timeout: 20000 }).trim();
  assert.equal(out, `${R.METHOD_VERSION} ${R.METHOD_VERSION}`);
  assert.equal(R.METHOD_VERSION, "7.0");
  assert.equal(R.RULE_ID, "M15");
});

test("constants match the plan", () => {
  assert.deepEqual([...R.STRATUM_CONTEXTS], ["d", "o", "s"]);
  assert.deepEqual([...R.STRATUM_LENGTHS], ["0", "1", "2", "3"]);
  assert.deepEqual([...R.STRATUM_KEYS], ["d0", "d1", "d2", "d3", "o0", "o1", "o2", "o3", "s0", "s1", "s2", "s3"]);
  assert.equal(R.UNKNOWN_STRATUM, "u");
  assert.equal(R.PRIOR_STRENGTH, 10);
  assert.equal(R.STRATUM_MIN_WORKS, 20);
  assert.equal(R.MIN_PRELIMINARY, 10);
  assert.equal(R.MIN_RATED, 30);
  assert.equal(R.DEFAULT_SD, 0.3427);
  assert.equal(R.Z_95, 1.96);
  assert.equal(R.REVIEWER_MIN_WORKS, 40);
  assert.equal(R.REVIEWER_MIN_AUC, 0.70);
});

test("stratumKey, isValidStratumKey and settingKey", () => {
  assert.equal(R.stratumKey("d", 0), "d0");
  assert.equal(R.stratumKey("direct", 79), "d0");
  assert.equal(R.stratumKey("o", 80), "o1");
  assert.equal(R.stratumKey("orchestrator", 249), "o1");
  assert.equal(R.stratumKey("s", 250), "s2");
  assert.equal(R.stratumKey("sub", 499), "s2");
  assert.equal(R.stratumKey("d", 500), "d3");
  assert.equal(R.stratumKey("x", 10), "u");
  assert.equal(R.stratumKey("d", -1), "u");
  assert.equal(R.stratumKey("d", null), "u");
  assert.equal(R.stratumKey("d", NaN), "u");
  for (const k of R.STRATUM_KEYS) assert.equal(R.isValidStratumKey(k), true);
  assert.equal(R.isValidStratumKey("u"), true);
  for (const k of ["d4", "x0", "", "__proto__", "D0", null, 3]) assert.equal(R.isValidStratumKey(k), false);
  assert.equal(R.settingKey("gemini-4-neon", "xhigh"), "gemini-4-neon|xhigh");
});

test("normalizeExpCounts is a strict ingest gate", () => {
  assert.deepEqual(R.normalizeExpCounts({ o1: [2, 3, 1], u: [0, 0, 4] }), { o1: [2, 3, 1], u: [0, 0, 4] });
  assert.deepEqual(R.normalizeExpCounts({}), {});
  const input = { d0: [1, 2, 3] };
  const out = R.normalizeExpCounts(input);
  assert.notEqual(out.d0, input.d0);
  const bad = [
    null, undefined, 5, "d0", [], [[1, 2, 3]],
    { x9: [1, 2, 3] }, { d0: [1, 2] }, { d0: [1, 2, 3, 4] }, { d0: [1.5, 0, 0] }, { d0: [-1, 0, 0] },
    { d0: [Number.MAX_SAFE_INTEGER + 1, 0, 0] }, { d0: ["1", 0, 0] }, { d0: [NaN, 0, 0] }, { d0: [Infinity, 0, 0] },
    { d0: null }, { d0: { 0: 1, 1: 2, 2: 3, length: 3 } }, JSON.parse('{"__proto__":[1,2,3]}'),
  ];
  for (const raw of bad) assert.equal(R.normalizeExpCounts(raw), null, JSON.stringify(raw));
});

test("mergeExpCounts and sumExpCounts", () => {
  const target = { o1: [1, 0, 0] };
  const back = R.mergeExpCounts(target, { o1: [0, 2, 1], u: [1, 1, 1] });
  assert.equal(back, target);
  assert.deepEqual(target, { o1: [1, 2, 1], u: [1, 1, 1] });
  assert.throws(() => R.mergeExpCounts(target, { o1: [1, 2] }), TypeError);
  assert.deepEqual(R.sumExpCounts(target), { n: 7, y0: 2, yHalf: 3, y1: 2, ySum: 3.5, y2Sum: 2.75 });
  assert.deepEqual(R.sumExpCounts({}), { n: 0, y0: 0, yHalf: 0, y1: 0, ySum: 0, y2Sum: 0 });
});

test("Section 5 worked example: totals, P and SD", () => {
  const out = R.scoreExperience(entriesFromFixture());
  assert.equal(out.method, "7.0");
  assert.equal(out.rule, "M15");
  assert.equal(out.totalN, 1088);
  assert.equal(out.totalY, 782);
  assert.equal(out.P, 0.71875);
  assert.equal(Number(out.sd.toFixed(4)), 0.3427);
  // Section 5 stratum table.
  assert.equal(out.strata.o0.n, 371);
  assert.equal(Number(out.strata.o0.e.toFixed(4)), 0.7062);
  assert.equal(out.strata.o0.fallback, "stratum");
  assert.equal(Number(out.strata.d2.e.toFixed(4)), 0.7407);
  assert.equal(out.strata.d3.n, 13);
  assert.equal(out.strata.d3.fallback, "context");
  assert.equal(Number(out.strata.d3.e.toFixed(4)), 0.7552);
  assert.equal(out.strata.s1.fallback, "overall");
  assert.equal(out.strata.s1.e, 0.71875);
});

test("Section 5 worked example: all 16 rows, ranks and top group", () => {
  const out = R.scoreExperience(entriesFromFixture());
  const shown = [...out.rated, ...out.preliminary].sort((a, b) => b.score - a.score);
  assert.equal(shown.length, 16);
  SECTION_5.forEach(([key, n, score, low, high, status], i) => {
    const row = out.byKey.get(key);
    assert.ok(row, key);
    assert.equal(shown[i].key, key);
    assert.deepEqual([row.n, r1(row.score), r1(row.low), r1(row.high), row.status], [n, score, low, high, status], key);
    assert.equal(row.rawN, n);
  });
  assert.deepEqual(out.rated.map(r => r.key), SECTION_5.filter(r => r[5] === "rated").map(r => r[0]));
  out.rated.forEach((row, i) => {
    assert.equal(row.rank, i + 1);
    assert.equal(row.topGroup, i < 7, row.key);
  });
  const neon = out.byKey.get("gemini-4-neon|xhigh");
  assert.equal(neon.rank, 3);
  assert.equal(neon.topGroup, true);
  assert.equal(Number(neon.deltaSum.toFixed(5)), 6.42829);
  assert.equal(out.byKey.get("gpt-6.2-sol|xhigh").rank, 7);
  const astra = out.byKey.get("gpt-6.2-astra|xhigh");
  assert.equal(astra.rank, 8);
  assert.equal(astra.topGroup, false);
  const flash = out.byKey.get("deepseek-flash|max");
  assert.equal(flash.status, "preliminary");
  assert.equal(flash.rank, null);
  assert.equal(flash.topGroup, false);
  assert.deepEqual([flash.fellShort, flash.kept, flash.moved], [3, 2, 8]);
  assert.equal(Number(flash.deltaSum.toFixed(4)), -1.5005);
  assert.equal(Number(flash.halfWidth.toFixed(1)), 12.9);
  assert.deepEqual(out.preliminary.map(r => r.score), [...out.preliminary.map(r => r.score)].sort((a, b) => b - a));
  for (const row of out.preliminary) assert.equal(row.rank, null);
});

test("a setting with fewer than 10 Works is only in insufficient, with no number", () => {
  const out = R.scoreExperience(entriesFromFixture());
  const row = out.byKey.get("gpt-6.1-sol|max");
  assert.equal(row.n, 9);
  assert.equal(row.status, "insufficient");
  assert.equal(row.score, null);
  assert.equal(row.low, null);
  assert.equal(row.high, null);
  assert.equal(row.rank, null);
  assert.equal(row.topGroup, false);
  assert.ok(out.insufficient.includes(row));
  assert.equal(out.rated.some(r => r.key === row.key) || out.preliminary.some(r => r.key === row.key), false);
  assert.equal(out.rated.length + out.preliminary.length + out.insufficient.length, Object.keys(FIXTURE.settings).length);
  for (const r of out.insufficient) assert.ok(r.n < 10 && r.score === null, r.key);
});

test("the unknown stratum 'u' always uses e = P and leaves named strata alone", () => {
  const base = entriesFromFixture();
  const before = R.scoreExperience(base);
  // 40 legacy Works with no stratum, all good: they change P but never a named stratum's own mean.
  const withU = R.scoreExperience([...base, { key: "legacy|high", model: "legacy", effort: "high", strata: { u: [0, 0, 40] } }]);
  assert.equal(withU.totalN, 1128);
  assert.equal(withU.P, 822 / 1128);
  assert.equal(withU.strata.u.e, withU.P);
  assert.equal(withU.strata.u.fallback, "overall");
  for (const k of R.STRATUM_KEYS) {
    assert.equal(withU.strata[k].n, before.strata[k].n, k);
    if (before.strata[k].fallback === "overall") assert.equal(withU.strata[k].e, withU.P, k);
    else assert.equal(withU.strata[k].e, before.strata[k].e, k);
  }
  const legacy = withU.byKey.get("legacy|high");
  assert.ok(Math.abs(legacy.deltaSum - 40 * (1 - withU.P)) < 1e-9);
  // A setting with only 'u' Works and the same y as everyone else sits exactly at P.
  const only = R.scoreExperience([{ key: "a|b", model: "a", effort: "b", strata: { u: [10, 10, 20] } }]);
  assert.equal(only.P, 0.625);
  assert.equal(only.byKey.get("a|b").score, 62.5);
  // 25 'u' Works must not make a named stratum or context reach the 20-Work bar.
  const small = R.scoreExperience([{ key: "a|b", model: "a", effort: "b", strata: { d0: [0, 0, 5], u: [25, 0, 0] } }]);
  assert.equal(small.strata.d0.fallback, "overall");
  assert.equal(small.strata.d0.e, small.P);
});

test("weight scales the sufficient statistics", () => {
  const half = R.scoreExperience(entriesFromFixture(0.5));
  assert.equal(half.totalN, 544);
  assert.equal(half.totalY, 391);
  assert.equal(half.P, 0.71875);
  const flash = half.byKey.get("deepseek-flash|max");
  assert.equal(flash.n, 8.5);
  assert.equal(flash.rawN, 17);
  assert.equal(flash.status, "insufficient");
  // Halved weights halve stratum sizes too, so d2 (27 Works -> 13.5) now falls back to its context mean.
  assert.equal(half.strata.d2.fallback, "context");
  // With the stratum bar halved as well, every e stays and each setting's Σw(y − e) halves exactly.
  const full = R.scoreExperience(entriesFromFixture());
  const halfSame = R.scoreExperience(entriesFromFixture(0.5), { stratumMin: 10 });
  for (const k of R.STRATUM_KEYS) assert.ok(Math.abs(halfSame.strata[k].e - full.strata[k].e) < 1e-12, k);
  const neon = halfSame.byKey.get("gemini-4-neon|xhigh");
  assert.equal(neon.n, 80);
  assert.ok(Math.abs(neon.deltaSum - full.byKey.get("gemini-4-neon|xhigh").deltaSum / 2) < 1e-9);
  assert.ok(Math.abs(neon.score - 100 * (halfSame.P + neon.deltaSum / 90)) < 1e-9);
  assert.ok(Math.abs(neon.halfWidth - 100 * 1.96 * halfSame.sd / Math.sqrt(90)) < 1e-9);
  // The weighted SD is the frequency-weighted SD: doubling every Work with weight 1 equals weight 2.
  const doubled = R.scoreExperience(entriesFromFixture(2));
  const twice = R.scoreExperience([...entriesFromFixture(), ...entriesFromFixture()]);
  assert.ok(Math.abs(doubled.sd - twice.sd) < 1e-12);
  assert.ok(Math.abs(doubled.byKey.get("gemini-4-neon|xhigh").score - twice.byKey.get("gemini-4-neon|xhigh").score) < 1e-9);
  // Entries sharing a key add up; side counts are raw sums.
  assert.equal(twice.byKey.get("deepseek-flash|max").fellShort, 6);
  // Weight 0 contributes nothing.
  const zero = R.scoreExperience([...entriesFromFixture(), { key: "x|y", model: "x", effort: "y", strata: { o0: [50, 0, 0] }, weight: 0 }]);
  assert.equal(zero.totalN, 1088);
  assert.equal(zero.byKey.get("x|y").status, "insufficient");
  assert.throws(() => R.scoreExperience([{ key: "x|y", strata: { o0: [1, 0, 0] }, weight: -1 }]), TypeError);
  assert.throws(() => R.scoreExperience([{ key: "x|y", strata: { q0: [1, 0, 0] } }]), TypeError);
});

test("empty input and edge cases", () => {
  const empty = R.scoreExperience([]);
  assert.equal(empty.totalN, 0);
  assert.equal(empty.P, 0.7);
  assert.equal(empty.sd, 0.3427);
  assert.equal(empty.rated.length + empty.preliminary.length + empty.insufficient.length, 0);
  assert.equal(R.scoreExperience([], { baselineP: 0.5 }).P, 0.5);
  // Ranges are clamped to [0, 100].
  const top = R.scoreExperience([{ key: "a|b", model: "a", effort: "b", strata: { o0: [0, 0, 40] } }, { key: "c|d", model: "c", effort: "d", strata: { o0: [10, 0, 0] } }]);
  assert.ok(top.byKey.get("a|b").high <= 100);
  assert.ok(top.byKey.get("c|d").low >= 0);
  const meta = { agents: 3 };
  const withMeta = R.scoreExperience([{ key: "a|b", model: "a", effort: "b", strata: { o0: [0, 0, 12] }, meta }]);
  assert.equal(withMeta.byKey.get("a|b").meta, meta);
});

// Pairs with an exact AUC: negatives score 1..neg, each positive beats c_i of them.
function pairsWithAuc(n, auc) {
  const pos = Math.floor(n / 2), neg = n - pos;
  let left = Math.round(auc * pos * neg);
  const pairs = [];
  for (let j = 1; j <= neg; j++) pairs.push({ score: j, y: j % 2 ? 0 : 0.25 });
  for (let i = 0; i < pos; i++) {
    const c = Math.min(neg, Math.round(left / (pos - i)));
    left -= c;
    pairs.push({ score: c + 0.5, y: i % 2 ? 1 : 0.5 });
  }
  return pairs;
}

test("evaluateReviewerBar applies the AUC >= 0.70 on >= 40 Works bar", () => {
  const check = (n, auc) => {
    const out = R.evaluateReviewerBar(pairsWithAuc(n, auc));
    assert.equal(out.n, n);
    assert.ok(Math.abs(out.auc - auc) < 0.01, `${out.auc} vs ${auc}`);
    return out;
  };
  assert.equal(check(76, 0.61).passesBar, false); // Opus 5.5 medium: below the bar
  assert.equal(check(25, 0.76).passesBar, false); // Neon xhigh: too few Works
  assert.equal(check(23, 0.07).passesBar, false); // Sol xhigh: reversed
  const ok = check(45, 0.75);
  assert.equal(ok.passesBar, true);
  assert.equal(ok.pos + ok.neg, 45);
  // Ties count half; [score, y] tuples work too; one-sided sets have no AUC.
  assert.equal(R.evaluateReviewerBar([[1, 1], [1, 0]]).auc, 0.5);
  assert.equal(R.evaluateReviewerBar([{ score: 5, y: 1 }, { score: 1, y: 0 }]).auc, 1);
  const oneSided = R.evaluateReviewerBar(Array.from({ length: 50 }, (_, i) => ({ score: i, y: 1 })));
  assert.equal(oneSided.auc, null);
  assert.equal(oneSided.passesBar, false);
  assert.equal(R.evaluateReviewerBar(pairsWithAuc(45, 0.75), { minAuc: 0.8 }).passesBar, false);
  assert.equal(R.evaluateReviewerBar(pairsWithAuc(30, 0.75), { minWorks: 20 }).passesBar, true);
  // Malformed pairs are skipped.
  assert.equal(R.evaluateReviewerBar([{ score: NaN, y: 1 }, { score: 1, y: null }, null, { score: 2, y: 1 }]).n, 1);
});

test("custom { minPreliminary: 5, minRated: 5 } (the local app's thresholds) rates from 5 Works with no Preliminary band; defaults stay 10 / 30", () => {
  const local = R.scoreExperience(entriesFromFixture(), { minPreliminary: 5, minRated: 5 });
  const shared = R.scoreExperience(entriesFromFixture());
  // Same P, SD and scores: only the status bands move.
  assert.equal(local.P, shared.P);
  assert.equal(local.sd, shared.sd);
  assert.equal(local.preliminary.length, 0);
  assert.equal(local.rated.length, 23);
  assert.equal(local.insufficient.length, 11);
  assert.ok(local.rated.every(r => r.n >= 5 && r.status === "rated" && Number.isInteger(r.rank)));
  assert.ok(local.insufficient.every(r => r.n < 5 && r.score == null));
  assert.deepEqual(local.rated.map(r => r.rank), local.rated.map((_, i) => i + 1));
  const open = R.scoreExperience(entriesFromFixture(), { minPreliminary: 0 });
  for (const row of local.rated) assert.equal(r1(row.score), r1(open.byKey.get(row.key).score), row.key);
  const five = local.byKey.get("gpt-6-astra|medium");
  assert.deepEqual([five.n, five.status], [5, "rated"]);
  const four = local.byKey.get("gpt-6.2-astra|high");
  assert.deepEqual([four.n, four.status], [4, "insufficient"]);
  // The shared defaults still give 8 Rated, 8 Preliminary, 18 under 10 (penecho.ai parity).
  assert.deepEqual([shared.rated.length, shared.preliminary.length, shared.insufficient.length], [8, 8, 18]);
});
