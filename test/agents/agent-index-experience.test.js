require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const FIXTURE = require("../fixtures/experience-rating-worked-example.json");
const R = require("../../packages/shared/experience-rating.cjs");
const AgentIndex = require("../../modules/ratings/agent-index.js");
const { agentIndex } = AgentIndex;
const LOCAL = { minPreliminary:5, minRated:5 };

const r1 = x => (x == null ? x : Math.round((x + 1e-12) * 10) / 10);
const sumN = strata => Object.values(strata).reduce((n, t) => n + t[0] + t[1] + t[2], 0);
// One daily agent row per setting, as orchestrator.agentDays() sends them; some settings split across two agent apps.
function fixtureRows({ split = new Set(), extra = {} } = {}) {
  const rows = [];
  for (const [key, o] of Object.entries(FIXTURE.settings)) {
    const [model, effort] = key.split("|"), n = sumN(o.strata);
    const base = { day:"2026-12-01", model, effort, kind:"build", scope:"standard", finished:n, failed:0, stopped:0, followups:0, minutes:5 * n, tokens:0, costUsd:0, ...extra };
    if (split.has(key)) {
      // The same counts, split between two agent apps: stratum by stratum, first app gets y0 and yHalf, second gets y1.
      const a = {}, b = {};
      for (const [s, t] of Object.entries(o.strata)) { if (t[0] + t[1]) a[s] = [t[0], t[1], 0]; if (t[2]) b[s] = [0, 0, t[2]]; }
      const nA = sumN(a), nB = sumN(b);
      rows.push({ ...base, runner:"opencode", works:nA, finished:nA, exp:a, expShort:o.fellShort, expKept:0, expMoved:0 });
      if (nB) rows.push({ ...base, runner:"dsh", works:nB, finished:nB, exp:b, expShort:0, expKept:o.kept, expMoved:o.moved });
    } else {
      rows.push({ ...base, runner:"codex", works:n, exp:o.strata, expShort:o.fellShort, expKept:o.kept, expMoved:o.moved });
    }
  }
  return rows;
}
const fixtureEntries = () => Object.entries(FIXTURE.settings).map(([key, o]) => {
  const [model, effort] = key.split("|");
  return { key, model, effort, strata:o.strata, fellShort:o.fellShort, kept:o.kept, moved:o.moved };
});

test("local thresholds: 5 feedback Runs make a setting Rated on this computer, 0-4 stay Collecting; the shared rule keeps 10 / 30", () => {
  assert.equal(AgentIndex.MIN_PRELIMINARY, 5);
  assert.equal(AgentIndex.MIN_RATED, 5);
  assert.equal(AgentIndex.MIN_WORKS, 5);
  assert.deepEqual({ ...AgentIndex.LOCAL_THRESHOLDS }, LOCAL);
  assert.ok(Object.isFrozen(AgentIndex.LOCAL_THRESHOLDS));
  // packages/shared/experience-rating.cjs stays byte-for-byte with penecho.ai: its own defaults are unchanged.
  assert.equal(R.MIN_PRELIMINARY, 10);
  assert.equal(R.MIN_RATED, 30);
  const row = (model, n) => ({ day:"2026-12-01", runner:"codex", model, effort:"high", kind:"build", scope:"standard", works:n, finished:n, minutes:n,
    exp:{ d0:[0, 0, n] }, expShort:0, expKept:n, expMoved:0 });
  const all = agentIndex([row("five", 5), row("six", 6), row("four", 4), row("zero", 0)], {}).tables.all;
  assert.deepEqual(all.rated.map(r => [r.model, r.n, r.status, Number.isInteger(r.rank)]).sort((x, y) => x[1] - y[1]), [["five", 5, "rated", true], ["six", 6, "rated", true]]);
  assert.equal(all.preliminary.length, 0, "with 5 / 5 there is no Preliminary band locally");
  assert.deepEqual(all.collecting.map(r => [r.model, r.n, r.status]), [["four", 4, "insufficient"], ["zero", 0, "insufficient"]]);
  for (const r of all.collecting) for (const key of ["score", "low", "high", "rank"]) assert.equal(key in r, false, `${r.model} ${key}`);
});

test("agentIndex() is the shared M15 rule with local 5 / 5 thresholds: same P, SD, scores, ranges, ranks and top group on the worked example", () => {
  const want = R.scoreExperience(fixtureEntries(), LOCAL);
  const index = agentIndex(fixtureRows(), { from:"2026-11-01", to:"2026-12-12", projects:2 });
  assert.equal(index.method, "7.0");
  assert.equal(index.rule, "M15");
  assert.deepEqual(index.thresholds, { preliminary:5, rated:5 });
  assert.equal(index.experienceWorks, 1088);
  assert.equal(index.P, 0.71875);
  assert.equal(Math.round(index.sd * 10000) / 10000, 0.3427);
  const all = index.tables.all;
  assert.equal(all.ranked, all.rated);
  assert.equal(all.rated.length, 23);
  assert.equal(all.preliminary.length, 0);
  assert.deepEqual(all.rated.map(r => [`${r.model}|${r.effort}`, r.rank, r.topGroup, r.score, r.low, r.high, r.n]),
    want.rated.map(r => [r.key, r.rank, r.topGroup, r1(r.score), r1(r.low), r1(r.high), r.n]));
  // 10-29 used to be Preliminary; locally they are Rated with a rank now.
  const flash = all.rated.find(r => r.model === "deepseek-flash" && r.effort === "max");
  assert.deepEqual([flash.n, flash.status, flash.preliminary, flash.score, flash.low, flash.high], [17, "rated", false, 66.3, 53.4, 79.2]);
  assert.ok(Number.isInteger(flash.rank));
  // 5-9 used to be Collecting; 5 is enough now.
  const five = all.rated.find(r => r.model === "gpt-6-astra" && r.effort === "medium");
  assert.equal(five.n, 5);
  const neon = all.rated.find(r => r.model === "gemini-4-neon" && r.effort === "xhigh");
  assert.deepEqual([neon.rank, neon.topGroup, neon.score, neon.low, neon.high], [4, true, 75.7, 70.5, 80.8]);
  // Under 5 Works: listed without any number.
  assert.equal(all.collecting.length, want.insufficient.length);
  assert.equal(all.collecting.length, 11);
  for (const row of all.collecting) {
    assert.ok(row.n < 5);
    for (const key of ["score", "low", "high", "rank"]) assert.equal(key in row, false, `${row.model} ${key}`);
  }
});

test("agent apps are pooled into model × effort: splitting a setting across two apps does not change its rating", () => {
  const split = new Set(["deepseek-flash|max", "gemini-4-neon|xhigh"]);
  const pooled = agentIndex(fixtureRows({ split }), {}).tables.all;
  const plain = agentIndex(fixtureRows(), {}).tables.all;
  const pick = (t, model, effort) => [...t.rated, ...t.preliminary].find(r => r.model === model && r.effort === effort);
  for (const [model, effort] of [["deepseek-flash", "max"], ["gemini-4-neon", "xhigh"]]) {
    const a = pick(pooled, model, effort), b = pick(plain, model, effort);
    assert.deepEqual([a.score, a.low, a.high, a.n, a.fellShort, a.kept, a.moved], [b.score, b.low, b.high, b.n, b.fellShort, b.kept, b.moved]);
    assert.deepEqual(a.agents, ["dsh", "opencode"]);
    assert.ok(["dsh", "opencode"].includes(a.agent));
  }
  assert.equal(pooled.rated.length + pooled.preliminary.length + pooled.collecting.length, Object.keys(FIXTURE.settings).length);
});

test("reviewer scores, review verdict sums and finish rate never move the Experience Rate", () => {
  const base = agentIndex(fixtureRows(), {}).tables.all;
  const noisy = agentIndex(fixtureRows({ extra:{ scoreSum:0, scoreCount:0, good:0, bad:0 } }).map((row, i) => ({
    ...row,
    scoreSum:i % 2 ? row.works : 5 * row.works, scoreCount:row.works, passCount:0, passSum:0, negWeight:0, negWeightedSum:0,
    finished:i % 3 ? 0 : row.works, failed:i % 3 ? row.works : 0,
  })), {}).tables.all;
  const shape = t => t.rated.map(r => [r.model, r.effort, r.score, r.low, r.high, r.rank, r.topGroup]);
  assert.deepEqual(shape(noisy), shape(base));
});

test("PenEcho's own agent, review Works and default/blank effort stay out; rows without exp count as Works only", () => {
  const exp = { d0:[2, 4, 10] };
  const rows = [
    { day:"2026-12-01", runner:"codex", model:"gpt-6.2-sol", effort:"xhigh", kind:"build", works:16, finished:16, minutes:32, costUsd:1.6, exp, expShort:3, expKept:5, expMoved:2 },
    { day:"2026-12-01", runner:"penecho", model:"gpt-6.2-sol", effort:"xhigh", kind:"build", works:50, finished:50, minutes:50, exp:{ d0:[50, 0, 0] } },
    { day:"2026-12-01", runner:"claude", model:"claude-opus-5-5", effort:"high", kind:"review", works:40, finished:40, minutes:40, exp:{ d0:[0, 0, 40] } },
    { day:"2026-12-01", runner:"claude", model:"claude-opus-5-5", effort:"default", kind:"build", works:40, finished:40, minutes:40, exp:{ d0:[0, 0, 40] } },
    { day:"2026-12-01", runner:"claude", model:"claude-opus-5-5", effort:"", kind:"build", works:40, finished:40, minutes:40, exp:{ d0:[0, 0, 40] } },
    { day:"2026-12-02", runner:"claude", model:"claude-opus-5-5", effort:"high", kind:"plan", works:7, finished:7, minutes:14 },
    // A tampered stratum never reaches the rule.
    { day:"2026-12-02", runner:"kimi", model:"kimi-k3.1-pro", effort:"high", kind:"build", works:3, finished:3, minutes:3, exp:{ zz:[1, 1, 1] } },
  ];
  const index = agentIndex(rows, {});
  const all = index.tables.all;
  const keys = [...all.rated, ...all.preliminary, ...all.collecting].map(r => `${r.agent}|${r.model}|${r.effort}`).sort();
  assert.deepEqual(keys, ["claude|claude-opus-5-5|high", "codex|gpt-6.2-sol|xhigh", "kimi|kimi-k3.1-pro|high"]);
  assert.equal(index.works, 16 + 7 + 3);
  assert.equal(index.experienceWorks, 16);
  const sol = all.rated[0];
  assert.equal(sol.status, "rated");
  assert.deepEqual([sol.n, sol.fellShort, sol.kept, sol.moved, sol.works, sol.minutes, sol.costPerWork, sol.agentName, sol.provider],
    [16, 3, 5, 2, 16, 2, 0.1, "Codex", "OpenAI"]);
  const opus = all.collecting.find(r => r.model === "claude-opus-5-5");
  assert.deepEqual([opus.n, opus.works], [0, 7]);
  // Per-step tables use the same rule on that step's Works only.
  assert.equal(index.tables.plan.collecting.length, 1);
  assert.equal(index.tables.build.rated.length, 1);
  assert.equal(index.tables.build.preliminary.length, 0);
});

test("orchestrator.agentDays() adds per-stratum experience counts and index() reports method 7.0 without the reviewer-rubric floor", () => {
  const { createOrchestrator } = require("../../modules/orchestration/orchestrator.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pe-agent-days-exp-"));
  try {
    const at = Date.UTC(2026, 9, 5, 10); // Before the Nov 23 rubric epoch: M15 counts it.
    const day = new Date(at).toISOString().slice(0, 10);
    const w = (id, model, effort, extra = {}) => ({ id, label:id, kind:"work", state:"done", took:"3 min", agent:"codex", picked:{ model, effort }, startedAt:at, ...extra });
    const a = (id, text, extra = {}) => ({ id, kind:"ask", text, unsent:false, ...extra });
    const stations = [
      a("a1", "Build the panel"), w("w1", "gpt-6.2-sol", "xhigh"),
      a("a2", "still broken, the button does nothing"), w("w2", "gpt-6.2-sol", "xhigh"),
      a("a3", "Great, now add an export button"), w("w3", "gpt-6.2-sol", "xhigh", { rating:"good" }),
      a("a4", "Read-only code review of the diff for bugs; do not edit any file."), w("w4", "gpt-6.2-sol", "xhigh", { orchScore:1 }),
    ];
    const project = { id:"p1" };
    const service = { store:{ projects:[project] }, stateOf:() => ({ lines:[{ id:"l1", title:"Panel", stations }] }), presets:{ list:() => ({ presets:[] }) } };
    const orch = createOrchestrator({ service, directory });
    const rows = orch.agentDays(project, { from:"2026-01-01", to:"2026-12-31" });
    const exp = rows.filter(r => r.exp);
    assert.ok(exp.length >= 1);
    const total = { y:[0, 0, 0], short:0, kept:0, moved:0, works:0 };
    for (const r of rows) {
      total.works += r.works;
      if (!r.exp) continue;
      for (const [s, t] of Object.entries(r.exp)) { assert.ok(R.STRATUM_KEYS.includes(s), s); for (let i = 0; i < 3; i++) total.y[i] += t[i]; }
      total.short += r.expShort; total.kept += r.expKept; total.moved += r.expMoved;
      assert.equal(r.day, day);
    }
    // w1: fell short + kept = 0.5; w2: new request + kept = 1; w3: marked good = 1; w4: no next Ask = no y.
    assert.deepEqual(total.y, [0, 1, 2]);
    assert.deepEqual([total.short, total.kept, total.moved], [1, 2, 0]);
    const index = orch.index({});
    assert.equal(index.method, "7.0");
    assert.equal(index.rule, "M15");
    assert.ok(index.from < "2026-11-23", `local all-time index starts before the rubric epoch (${index.from})`);
    assert.equal(index.experienceWorks, 3);
    // The project's agent record carries the same signal per group; reviewer fields stay beside it untouched.
    const record = orch.agentRecord(project).agents.find(g => g.model === "gpt-6.2-sol");
    assert.deepEqual(Object.keys(record.experience).sort(), ["fellShort", "high", "kept", "low", "method", "moved", "n", "rank", "rowN", "score", "settingN", "status", "topGroup"]);
    assert.deepEqual([record.experience.method, record.experience.n, record.experience.status, record.experience.score, record.experience.fellShort, record.experience.kept],
      ["7.0", 3, "insufficient", null, 1, 2]);
  } finally { fs.rmSync(directory, { recursive:true, force:true }); }
});

test("orch-review sync() reads Cloud Method 7.0 leaderboard rows using score + works/rated without weighted n, ignoring Preliminary", async () => {
  const { createOrchReview } = require("../../modules/orchestration/orch-review.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-orch-cloud-join-"));
  try {
    const board = {
      available: true,
      method: "7.0",
      rule: "M15",
      tables: {
        all: {
          official: [],
          ranked: [
            // Cloud Part 5 public JSON omits `n` to avoid leaking private anti-abuse weights; provides `score`, `rating`, `rated`, `works`.
            { model: "gemini-4-neon", effort: "xhigh", agent: "antigravity", agents: ["antigravity"], score: 75.7, rating: 4.03, rated: 160, works: 160, lane: "official", topGroup: true },
            // Official row with only `score` and `works` (no `n`, no `rated`).
            { model: "gpt-6.2-sol", effort: "xhigh", agent: "codex", agents: ["codex"], score: 65.6, works: 48, lane: "official", topGroup: true },
            // Preliminary row must be ignored for starting ratings.
            { model: "deepseek-flash", effort: "max", agent: "opencode", score: 66.3, works: 17, preliminary: true, lane: "preliminary" },
          ],
          preliminary: [
            { model: "kimi-k3.1-pro", effort: "max", agent: "kimi", score: 66.0, works: 14, preliminary: true, lane: "preliminary" },
          ],
          collecting: [
            { model: "tiny-model", effort: "high", agent: "codex", works: 4 },
          ],
        },
      },
    };
    const reviews = createOrchReview({
      dir: directory,
      origin: () => "https://penecho.ai",
      prices: () => [],
      writePrices: () => {},
      eligibleAgents: () => [],
      writeAtomic: (file, text) => fs.writeFileSync(file, text),
      readJson: (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } },
      fetchFn: async (url) => {
        if (String(url).endsWith("/leaderboard.json")) return { ok: true, status: 200, json: async () => board };
        if (String(url).endsWith("/model-prices.json")) return { ok: true, status: 200, json: async () => ({ models: [] }) };
        return { ok: false, status: 404, json: async () => ({}) };
      },
      service: { store: { list: () => [] }, presets: { list: () => ({ presets: [] }) } },
    });
    const synced = await reviews.sync();
    assert.equal(synced.sync.ratings, 2);
    assert.deepEqual(reviews.cloudStart("antigravity", "gemini-4-neon", "xhigh", "build"), { score: 75.7, n: 160 });
    // Matches across agent apps (model × effort primary unit) and reads `works` when `n` and `rated` are absent.
    assert.deepEqual(reviews.cloudStart("claude", "gpt-6.2-sol", "xhigh", "build"), { score: 65.6, n: 48 });
    assert.equal(reviews.cloudStart("opencode", "deepseek-flash", "max", "build"), null);
    assert.equal(reviews.cloudStart("kimi", "kimi-k3.1-pro", "max", "build"), null);
    assert.equal(reviews.cloudStart("codex", "tiny-model", "high", "build"), null);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
