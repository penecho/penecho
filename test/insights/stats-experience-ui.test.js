require("../helpers/safety.js");
"use strict";
// Your Experience Rate (method 7.0, rule M15) on the app pages (PE-2219 Part 3): the Agent index on Statistics, the project
// Home models table, the Agent record and the Settings help text. The worked example of model-rating-rule.md Section 5 goes
// through the real agentIndex() and the real page code.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");
const FIXTURE = require("../fixtures/experience-rating-worked-example.json");
const R = require("../../packages/shared/experience-rating.cjs");
const { agentIndex } = require("../../modules/ratings/agent-index.js");

const LINES = path.join(__dirname, "../../apps/web/lines");
const read = name => require("../helpers/source.js").source(`apps/web/lines/${name}`);
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const between = (src, from, to) => {
  const a = src.indexOf(from), b = src.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, `${from} … ${to}`);
  return src.slice(a, b);
};
const text = el => String(el?.textContent || "").replace(/\s+/g, " ").trim();

// One daily agent row per setting, as orchestrator.agentDays() sends them to agentIndex().
const sumN = strata => Object.values(strata).reduce((n, t) => n + t[0] + t[1] + t[2], 0);
function workedIndex() {
  const rows = Object.entries(FIXTURE.settings).map(([key, o]) => {
    const [model, effort] = key.split("|"), n = sumN(o.strata);
    return { day:"2026-12-01", model, effort, runner:"codex", kind:"build", scope:"standard", works:n, finished:n, failed:0, stopped:0, followups:0,
      minutes:5 * n, tokens:0, costUsd:0, exp:o.strata, expShort:o.fellShort, expKept:o.kept, expMoved:o.moved };
  });
  return agentIndex(rows, { from:"2026-11-01", to:"2026-12-12", projects:2 });
}
const stats = require("../../apps/web/lines/stats.js");
const renderIndex = data => parseHTML(`<html><body>${stats.indexCardsHTML(data, { scope:"All 2 projects on this computer", about:"About" })}</body></html>`).document;

// The same worked example under penecho.ai's shared thresholds (10 / 30): Rated and Preliminary side by side, as a Cloud payload.
function sharedIndex() {
  const scored = R.scoreExperience(Object.entries(FIXTURE.settings).map(([key, o]) => {
    const [model, effort] = key.split("|");
    return { key, model, effort, strata:o.strata, fellShort:o.fellShort, kept:o.kept, moved:o.moved };
  }));
  const r1 = x => Math.round(x * 10) / 10;
  const shown = r => ({ agent:"codex", agents:["codex"], agentName:"Codex", provider:"OpenAI", model:r.model, effort:r.effort, n:r.n, works:r.n, minutes:4,
    fellShort:r.fellShort, kept:r.kept, moved:r.moved, status:r.status, rank:r.rank, topGroup:r.topGroup, preliminary:r.status === "preliminary",
    score:r1(r.score), low:r1(r.low), high:r1(r.high) });
  const collecting = scored.insufficient.map(r => ({ agent:"codex", agentName:"Codex", model:r.model, effort:r.effort, n:r.n, works:r.n, status:"insufficient" }));
  return { method:"7.0", rule:"M15", projects:2, thresholds:{ preliminary:10, rated:30 },
    tables:{ all:{ rated:scored.rated.map(shown), ranked:scored.rated.map(shown), preliminary:scored.preliminary.map(shown), collecting } } };
}
const byScore = (a, b) => b.score - a.score || (a.preliminary ? 1 : 0) - (b.preliminary ? 1 : 0);

test("Agent index renders the worked example with the local 5-run threshold: one ranked table, Top group, no Preliminary section", () => {
  const data = workedIndex(), want = R.scoreExperience(Object.entries(FIXTURE.settings).map(([key, o]) => {
    const [model, effort] = key.split("|");
    return { key, model, effort, strata:o.strata, fellShort:o.fellShort, kept:o.kept, moved:o.moved };
  }), { minPreliminary:5, minRated:5 });
  assert.equal(data.method, "7.0");
  assert.deepEqual(data.thresholds, { preliminary:5, rated:5 });
  const doc = renderIndex(data);
  assert.equal(doc.querySelectorAll("table.sx-ix-table").length, 1, "one table");
  assert.equal(doc.querySelector('[data-group="preliminary"], .sx-ix-prelim'), null, "no separate Preliminary section");
  const rows = [...doc.querySelectorAll('[data-group="index"] tr[data-setting]')];
  assert.deepEqual(rows.map(r => r.getAttribute("data-setting")), want.rated.map(r => r.key));
  assert.equal(rows.length, 23);
  rows.forEach((row, i) => {
    assert.equal(text(row.querySelector(".sx-pill")), String(i + 1), `rank of ${row.getAttribute("data-setting")}`);
    assert.equal(Boolean(row.querySelector(".sx-top-group")), want.rated[i].topGroup, `Top group on ${row.getAttribute("data-setting")}`);
    assert.equal(row.querySelector(".sx-prelim-tag"), null);
  });
  assert.equal(text(rows[0].querySelector(".sx-top-group")), "Top group");
  // Neon xhigh is #4 locally: 75.7 with its 95% range, and its counts.
  const neon = rows[3];
  assert.equal(neon.getAttribute("data-setting"), "gemini-4-neon|xhigh");
  assert.equal(text(neon.querySelector(".sx-ix-score > b")), "75.7");
  assert.match(text(neon.querySelector(".sx-ix-score")), /70\.5–80\.8/);
  const o = FIXTURE.settings["gemini-4-neon|xhigh"];
  assert.equal(text(neon.querySelector(".sx-ix-short")), String(o.fellShort));
  assert.equal(text(neon.querySelector(".sx-ix-kept")), `${o.kept} / ${o.moved}`);
  assert.match(text(neon.querySelector(".sx-ix-n")), /^160\b/);
  // 5 feedback Runs is a normal rating now: gpt-6-astra medium (n 5) is ranked.
  assert.ok(rows.some(r => r.getAttribute("data-setting") === "gpt-6-astra|medium"));
  // One caption says what the Top group is.
  assert.equal(doc.querySelectorAll(".sx-top-note").length, 1);
});

test("under 5 feedback Runs sit folded with no number (n / 5)", () => {
  const data = workedIndex(), under5 = data.tables.all.collecting.length;
  assert.equal(under5, 11);
  const doc = renderIndex(data);
  const hidden = doc.querySelector("details.sx-collect");
  assert.ok(hidden, "collapsed list");
  assert.equal(hidden.hasAttribute("open"), false);
  assert.equal(text(hidden.querySelector("summary")), `Not enough of your feedback (${under5})`);
  const items = [...hidden.querySelectorAll("li")];
  assert.equal(items.length, under5);
  for (const li of items) {
    const [name, count] = [...li.children].map(text);
    assert.match(count, /^[0-4] \/ 5 feedback Runs$/, name);
    assert.doesNotMatch(li.innerHTML, /\d+\.\d\s*(?:<|$)|–\d/, `no rating number for ${name}`);
  }
  assert.ok(items.some(li => /gpt-6\.2-astra high/.test(text(li)) && /4 \/ 5/.test(text(li))));
});

test("Experience Rate column chart: 15 local Rated bars in score order with ranks, no split", () => {
  const doc = renderIndex(workedIndex());
  const fig = doc.querySelector("figure.sx-cols");
  assert.ok(fig, "column chart renders");
  assert.equal(fig.classList.contains("has-split"), false);
  assert.equal(fig.querySelectorAll(".sx-col-sep").length, 0);
  const cols = [...fig.querySelectorAll(".sx-cols-plot .sx-col")];
  const labels = [...fig.querySelectorAll(".sx-cols-labels .sx-col-label")];
  assert.equal(cols.length, 15);
  assert.equal(labels.length, 15);
  assert.equal(fig.querySelectorAll(".is-prelim").length, 0);
  labels.forEach((lbl, i) => assert.equal(text(lbl.querySelector(".sx-col-rank")), `#${i + 1}`));
  const scores = cols.map(c => Number(text(c.querySelector(".sx-col-val"))));
  for (let i = 1; i < scores.length; i++) assert.ok(scores[i - 1] >= scores[i], "sorted by score");
  assert.equal(fig.querySelector(".sx-legend-prelim"), null, "no Preliminary legend without Preliminary bars");
  assert.equal(text(fig.querySelector(".sx-legend-ci")), "95% range");
});

test("Rated and Preliminary bars sit together in one score order: a higher Preliminary bar comes before a lower Rated bar", () => {
  const data = sharedIndex(), all = data.tables.all;
  assert.equal(all.rated.length, 8);
  assert.equal(all.preliminary.length, 8);
  const doc = renderIndex(data);
  const fig = doc.querySelector("figure.sx-cols");
  assert.ok(fig);
  assert.equal(fig.classList.contains("has-split"), false, "no split class");
  assert.equal(fig.querySelectorAll(".sx-col-sep").length, 0, "no dashed divider");
  assert.match(fig.getAttribute("aria-label") || "", /Rated and Preliminary/i);
  const want = [...all.rated, ...all.preliminary].sort(byScore).slice(0, 15);
  const cols = [...fig.querySelectorAll(".sx-cols-plot .sx-col")];
  const labels = [...fig.querySelectorAll(".sx-cols-labels .sx-col-label")];
  assert.equal(cols.length, 15);
  assert.deepEqual(cols.map(c => c.getAttribute("data-setting")), want.map(r => `${r.model}|${r.effort}`));
  assert.deepEqual(labels.map(c => c.getAttribute("data-setting")), want.map(r => `${r.model}|${r.effort}`));
  // claude-fable-5-2 medium (Preliminary, 75.6) sits right after neon xhigh (#3, 75.7) and before opus xhigh (Rated #4, 72.3).
  const at = key => cols.findIndex(c => c.getAttribute("data-setting") === key);
  assert.equal(at("claude-fable-5-2|medium"), 3);
  assert.ok(at("claude-fable-5-2|medium") < at("claude-opus-5-5|xhigh"));
  assert.ok(cols[3].classList.contains("is-prelim"));
  assert.equal(cols[4].classList.contains("is-prelim"), false);
  // Rated keep ranks, medals and Top group; Preliminary keep stripes, tag and tooltip, never a rank.
  cols.forEach((col, i) => {
    const r = want[i], lbl = labels[i];
    assert.ok(col.querySelector(".sx-col-ci"), `CI whisker on ${r.model}`);
    if (r.preliminary) {
      assert.ok(col.classList.contains("is-prelim") && lbl.classList.contains("is-prelim"));
      assert.match(col.getAttribute("title") || "", /Preliminary/);
      assert.equal(lbl.querySelector(".sx-col-rank, .sx-top-group, [class*='medal']"), null, `no rank on Preliminary ${r.model}`);
      assert.equal(text(lbl.querySelector(".sx-col-prelim")), "Preliminary");
    } else {
      assert.equal(col.classList.contains("is-prelim"), false);
      assert.doesNotMatch(col.getAttribute("title") || "", /Preliminary/);
      assert.equal(text(lbl.querySelector(".sx-col-rank")), `#${r.rank}`);
      assert.equal(Boolean(lbl.querySelector(".sx-top-group")), r.topGroup);
      assert.equal(lbl.querySelector(".sx-col-prelim"), null);
    }
  });
  assert.equal(text(labels[0].querySelector(".medal-1")), "#1");
  assert.equal(text(fig.querySelector(".sx-legend-prelim")), "Preliminary");
  assert.equal(text(fig.querySelector(".sx-legend-ci")), "95% range");
});

test("Rated and Preliminary rows share one table in the chart's score order: rank pill or an em dash, inline Preliminary badge", () => {
  const data = sharedIndex(), all = data.tables.all;
  const doc = renderIndex(data);
  assert.equal(doc.querySelectorAll("table.sx-ix-table").length, 1, "one table");
  assert.equal(doc.querySelector('[data-group="preliminary"], .sx-ix-prelim, .sx-index h3'), null, "no separate Preliminary section");
  const want = [...all.rated, ...all.preliminary].sort(byScore);
  const rows = [...doc.querySelectorAll('[data-group="index"] tr[data-setting]')];
  assert.deepEqual(rows.map(r => r.getAttribute("data-setting")), want.map(r => `${r.model}|${r.effort}`));
  assert.equal(text(doc.querySelector("table.sx-ix-table th")), "Rank");
  rows.forEach((row, i) => {
    const r = want[i];
    if (r.preliminary) {
      assert.equal(text(row.querySelector(".sx-ix-rank")), "—");
      assert.equal(row.querySelector(".sx-pill, .sx-top-group"), null);
      assert.equal(text(row.querySelector(".sx-ix-name .sx-prelim-tag")), "Preliminary");
    } else {
      assert.equal(text(row.querySelector(".sx-pill")), String(r.rank));
      assert.equal(Boolean(row.querySelector(".sx-top-group")), r.topGroup);
      assert.equal(row.querySelector(".sx-prelim-tag"), null);
    }
  });
  const flash = rows.find(r => r.getAttribute("data-setting") === "deepseek-flash|max");
  assert.equal(text(flash.querySelector(".sx-ix-score > b")), "66.3");
  assert.match(text(flash.querySelector(".sx-ix-score")), /53\.4–79\.2/);
  // Under 10 (the Cloud payload's own threshold) still sit folded below.
  assert.equal(text(doc.querySelector("details.sx-collect summary")), "Not enough of your feedback (18)");
});

test("Experience Rate column chart draws when Rated + Preliminary reach 2, including Preliminary-only", () => {
  const row = (model, effort, score, low, high, n, extra) => ({
    agent:"codex", agentName:"Codex", model, effort, provider:"OpenAI", score, low, high, n, works:n,
    fellShort:1, kept:5, moved:2, minutes:4, ...extra,
  });
  const payload = (rated, preliminary) => ({
    method:"7.0", rule:"M15", projects:1, thresholds:{ preliminary:10, rated:30 },
    tables:{ all:{ rated, preliminary, collecting:[] } },
  });

  // 1 Rated + 1 Preliminary = 2, the Preliminary one higher: drawn first, no split.
  const mixed = renderIndex(payload(
    [row("m-rated", "high", 72, 66, 78, 40, { rank:1, topGroup:true, status:"rated" })],
    [row("m-prelim", "high", 80, 68, 92, 15, { rank:null, topGroup:false, status:"preliminary", preliminary:true })],
  ));
  const mixFig = mixed.querySelector("figure.sx-cols");
  assert.ok(mixFig);
  assert.equal(mixFig.classList.contains("has-split"), false);
  assert.equal(mixFig.querySelectorAll(".sx-col-sep").length, 0);
  assert.deepEqual([...mixFig.querySelectorAll(".sx-col")].map(c => c.getAttribute("data-setting")), ["m-prelim|high", "m-rated|high"]);
  assert.equal(text(mixed.querySelector(".sx-col-label:not(.is-prelim) .sx-col-rank")), "#1");
  assert.equal(mixed.querySelector(".sx-col-label.is-prelim .sx-col-rank"), null);
  assert.deepEqual([...mixed.querySelectorAll('[data-group="index"] tr[data-setting]')].map(r => r.getAttribute("data-setting")), ["m-prelim|high", "m-rated|high"]);

  // 0 Rated + 2 Preliminary = 2 -> draws Preliminary-only chart with no ranks, and the table has no Rank column.
  const preOnly = renderIndex(payload(
    [],
    [
      row("m-p2", "high", 68, 55, 81, 12, { rank:null, topGroup:false, status:"preliminary" }),
      row("m-p1", "high", 75, 63, 87, 18, { rank:null, topGroup:false, status:"preliminary" }),
    ],
  ));
  const preFig = preOnly.querySelector("figure.sx-cols");
  assert.ok(preFig, "Preliminary-only chart renders when 2+ Preliminary rows exist");
  assert.equal(preFig.classList.contains("has-split"), false);
  assert.match(preFig.getAttribute("aria-label") || "", /^Preliminary settings/i);
  assert.equal(preFig.querySelectorAll(".sx-col.is-prelim").length, 2);
  assert.equal(preFig.querySelectorAll(".sx-col-rank").length, 0);
  assert.equal(text(preFig.querySelector(".sx-legend-prelim")), "Preliminary");
  assert.deepEqual([...preFig.querySelectorAll(".sx-col")].map(c => c.getAttribute("data-setting")), ["m-p1|high", "m-p2|high"]);
  assert.equal(preOnly.querySelector("table.sx-ix-table .sx-ix-rank"), null, "no Rank column when only Preliminary rows");
  assert.equal(text(preOnly.querySelector("table.sx-ix-table th")), "Model · Effort");
  assert.equal(preOnly.querySelectorAll("table.sx-ix-table .sx-prelim-tag").length, 2);

  // 0 Rated + 1 Preliminary = 1 -> no column chart.
  const onePre = renderIndex(payload(
    [],
    [row("m-p1", "high", 75, 63, 87, 18, { rank:null, topGroup:false, status:"preliminary" })],
  ));
  assert.equal(onePre.querySelector("figure.sx-cols"), null);
});

test("15 bars fit the 1180px desktop card: no split grid, narrow enough minimum column width", () => {
  const css = read("stats.css");
  assert.doesNotMatch(css, /has-split|sx-col-sep|--n-rated|--n-prelim|\.sx-ix-prelim/);
  const rule = (css.match(/\.sx-cols-plot, \.sx-cols-labels \{[^}]*\}/) || [""])[0];
  const minCol = Number((rule.match(/minmax\((\d+)px/) || [])[1]);
  const minWidth = Number((rule.match(/min-width: calc\(var\(--n\) \* (\d+)px\)/) || [])[1]);
  const gap = Number((rule.match(/gap: (\d+)px/) || [])[1]);
  const left = Number((rule.match(/margin-left: (\d+)px/) || [])[1]);
  assert.ok(minCol && minWidth && gap >= 0 && left, rule);
  // The 1180px page less its padding (24px a side), the card's padding (20px a side) and border holds 15 columns at their minimum.
  const inner = 1180 - 2 * 24 - 2 * 20 - 2;
  assert.ok(15 * minCol + 14 * gap + left <= inner, `${15 * minCol + 14 * gap + left}px of ${inner}px`);
  assert.ok(15 * minWidth + left <= inner, `${15 * minWidth + left}px of ${inner}px`);
});

test("Agent index: no dots as empty values, no truncated labels, no reviewer or finish-rate wording", () => {
  const html = stats.indexCardsHTML(workedIndex(), { scope:"All", about:"About" });
  assert.doesNotMatch(html, />\s*·\s*</, "no '·' cell");
  assert.doesNotMatch(html, /…/, "no cut labels");
  assert.doesNotMatch(html, /\/5\b|counts twice|auto-rates|finish rate|Orchestrator’s scores/i);
  // The heatmap fills a step a setting has no score for with an em dash.
  const doc = parseHTML(`<html><body>${html}</body></html>`).document;
  const heat = doc.querySelector(".sx-heat");
  assert.ok(heat, "heatmap renders");
  const empty = [...heat.querySelectorAll("td.none")];
  assert.ok(empty.length > 0 && empty.every(td => text(td) === "—"));
  // Model and effort labels in rating tables are never cut by CSS.
  const css = read("stats.css");
  for (const sel of [".sx-ix-name", ".sx-heat", ".sx-collect", ".sx-cols-labels"]) {
    const rules = css.split("}").filter(r => r.includes(sel));
    for (const rule of rules) assert.doesNotMatch(rule, /text-overflow:\s*ellipsis/, `${sel} must not truncate`);
  }
  // Active step tab: no underline.
  const onRule = (css.match(/\.sx-heat th\.on\s*\{[^}]*\}/) || [""])[0];
  assert.doesNotMatch(onRule, /inset 0 -2px|underline|border-bottom/);
});

test("Agent index with nothing to rate yet says so without numbers; legacy data does not crash", () => {
  const few = agentIndex([{ day:"2026-12-01", model:"m", effort:"high", runner:"codex", kind:"build", scope:"standard", works:3, finished:3, minutes:9,
    exp:{ o0:[0, 1, 2] }, expShort:0, expKept:1, expMoved:1 }], {});
  const doc = renderIndex(few);
  assert.equal(doc.querySelector('[data-group="index"]'), null);
  assert.equal(doc.querySelector('[data-group="preliminary"]'), null);
  assert.match(text(doc.querySelector(".sx-empty")), /Not enough of your feedback yet/);
  assert.equal(text(doc.querySelector(".sx-empty p")), "A model and effort gets a rating once 5 of its Runs have your feedback.");
  // A payload with two thresholds (penecho.ai's 10 / 30) keeps the two-step copy.
  const shared = stats.indexCardsHTML({ thresholds:{ preliminary:10, rated:30 }, tables:{ all:{ rated:[], preliminary:[], collecting:[] } } }, { scope:"All", about:"" });
  assert.match(shared, /gets a score once 10 of its Runs have your feedback, and a rank at 30\./);
  assert.equal(text(doc.querySelector("details.sx-collect summary")), "Not enough of your feedback (1)");
  // A Method 5.0 payload (no rated / preliminary lists): nothing is shown as an Experience Rate.
  const legacy = { projects:1, thresholds:{ works:3, rated:3 }, tables:{ all:{ ranked:[{ agent:"codex", agentName:"Codex", model:"old", effort:"", provider:"", score:80, low:70, high:90, rating:4.2, works:9, rank:1 }], collecting:[{ agent:"codex", agentName:"Codex", model:"few", effort:"", works:2, rated:1 }] } } };
  const html = stats.indexCardsHTML(legacy, { scope:"All", about:"" });
  assert.doesNotMatch(html, /80\.0|4\.2/);
  assert.match(html, /Not enough of your feedback/);
});

test("the example Agent index (no ratings yet) uses the local 5-run shape: ranks, Top group, none under 5 with a number", () => {
  const catalog = stats.resolveExampleCatalog({ presets:[] });
  const data = stats.exampleIndexData(catalog);
  assert.equal(data.method, "7.0");
  assert.deepEqual(data.thresholds, { preliminary:5, rated:5 });
  const all = data.tables.all;
  assert.ok(all.rated.length >= 2);
  assert.ok(all.rated.every(r => r.n >= 5 && Number.isFinite(r.score) && r.low <= r.score && r.score <= r.high));
  assert.equal(all.preliminary.length, 0);
  assert.ok(all.collecting.every(r => r.n < 5 && !("score" in r)));
  const leader = all.rated[0];
  for (const r of all.rated) assert.equal(r.topGroup, r.high >= leader.low);
  const html = stats.indexCardsHTML(data, { scope:"Example", about:"", example:true });
  assert.doesNotMatch(html, />\s*·\s*</);
  assert.doesNotMatch(html, /\/5\b|counts twice|auto-rates/i);
  assert.doesNotMatch(html, /sx-col-sep|has-split|sx-ix-prelim/);
});

test("Statistics copy no longer says feedback counts twice or that the Orchestrator auto-rates", () => {
  const src = read("stats.js");
  assert.doesNotMatch(src, /counts twice|auto-rates|auto-rate\)|Orchestrator’s auto-ratings/);
});

// ---------- Project Home: Model performance by role ----------
function deskEnv() {
  const { document, window } = parseHTML('<html><body><div id="hmStatistics"></div></body></html>');
  const ctx = {
    window, document, console, Math, Number, String, Array, Object, Set, Map, JSON, Promise, RegExp, Intl, Error, Date, URL, URLSearchParams, encodeURIComponent,
    CSS:{ escape:s => String(s) }, HOSTED:false, EMBED:null, ACT:{}, SEND:{}, S:{ cur:"p1", route:{ view:"home" }, data:{}, comp:{}, topicsNew:{} },
    localStorage:{ getItem:() => null, setItem() {} }, addEventListener() {}, setTimeout:() => 1, clearTimeout() {}, requestAnimationFrame() {},
    $:(s, r = document) => r.querySelector(s), $$:(s, r = document) => [...r.querySelectorAll(s)], esc, ic:() => "", av:() => "",
    LINE_STATUS:{ orchOwned:() => false, orchAnswers:() => false }, WORK_PRICING:{}, WORK_TIMES:require("../../packages/shared/work-times.js"), homeChoice:() => ({}), setHomeChoice() {},
    api:async () => ({}), pathFor:id => `/p/${id}`, refreshAfterChange() {}, toast() {},
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("desk.js"), ctx);
  return { ctx, render:(byRole, ui = {}) => parseHTML(`<html><body>${vm.runInContext("homeModelsHTML", ctx)(byRole, {}, { role:"All roles", sort:"score", reviewSort:"checks", showAllModels:false, showCollecting:false, ...ui }, 30)}</body></html>`).document };
}
const homeRow = (model, extra) => ({ key:model, model, runner:"codex", effort:"high", pinned:false, pinnedRoles:[], route:"manual", workflowRuns:0, autopilotRuns:0, manualRuns:0,
  runs:40, scored:0, ranked:false, method:"7.0", score:null, low:null, high:null, status:"insufficient", rank:null, topGroup:false, expN:0, fellShort:0, kept:0, moved:0,
  readyRate:0, passRate:0, reviewChecks:0, issuesCaught:0, fixedCatches:0, seriousCatches:0, fixRate:null, ...extra });

test("Home models table shows Experience Rate with its range, Rated and Preliminary in one score order, Collecting (n/5) without a number", () => {
  const { render } = deskEnv();
  const rows = [
    homeRow("model-rated", { runs:60, scored:44, expN:44, ranked:true, status:"rated", rank:1, topGroup:true, score:76.8, low:72.7, high:81, fellShort:9, kept:20, moved:6 }),
    homeRow("model-low", { runs:20, scored:8, expN:8, ranked:true, status:"rated", rank:2, topGroup:false, score:61.2, low:50.1, high:72.3, fellShort:3, kept:5, moved:1 }),
    homeRow("model-prelim", { runs:27, scored:26, expN:26, status:"preliminary", score:65.9, low:53.6, high:78.1, fellShort:8, kept:17, moved:5 }),
    homeRow("model-few", { runs:7, scored:3, expN:3, fellShort:1, kept:0, moved:3 }),
  ];
  const doc = render({ "All roles":rows, Coding:[], Design:[], Research:[], Planning:[], Review:[], Writing:[] });
  const heads = [...doc.querySelectorAll(".home-mod-table thead th")].map(text);
  assert.deepEqual(heads, ["Model & routing", "Experience Rate", "Fell short", "Kept / moved", "Feedback Runs", "Runs"]);
  const body = [...doc.querySelectorAll(".home-mod-table tbody tr")];
  // One list by score: the Preliminary 65.9 sits between Rated 76.8 and Rated 61.2, with no divider row.
  assert.deepEqual(body.map(tr => text(tr.querySelector(".home-mod-model"))), ["model-rated", "model-prelim", "model-low"]);
  assert.equal(doc.querySelector(".home-collecting-head"), null, "no Preliminary or Collecting divider while folded");
  const rated = body[0];
  assert.match(text(rated.querySelector(".home-score-cell")), /^76\.8 72\.7–81\.0$/);
  assert.ok(rated.querySelector(".home-top-group"), "Top group mark on the rated leader");
  assert.equal(rated.querySelector(".home-prelim-tag"), null);
  const prelim = body[1];
  assert.match(text(prelim), /65\.9/);
  assert.match(text(prelim), /53\.6–78\.1/);
  assert.equal(text(prelim.querySelector(".home-mod-name .home-prelim-tag")), "Preliminary");
  assert.equal(prelim.querySelector(".home-top-group"), null);
  // 8 feedback Runs is enough for a normal rating (5+).
  assert.match(text(body[2].querySelector(".home-score-cell")), /^61\.2 50\.1–72\.3$/);
  // Collecting rows stay folded until asked, then show n/5 and no number.
  assert.equal(body.some(tr => /model-few/.test(text(tr))), false);
  assert.equal(text(doc.querySelector('[data-act="home-mod-collecting"]')), "Show 1 collecting model (< 5 feedback Runs)");
  const open = render({ "All roles":rows, Coding:[], Design:[], Research:[], Planning:[], Review:[], Writing:[] }, { showCollecting:true });
  const few = [...open.querySelectorAll(".home-mod-table tbody tr")].find(tr => /model-few/.test(text(tr)));
  assert.match(text(few), /Collecting \(3\/5\)/);
  assert.doesNotMatch(few.innerHTML, /\d+\.\d/);
  assert.equal(text(open.querySelector(".home-collecting-head")), "Collecting (< 5 feedback Runs)");
  // Sort by Runs reorders the same single list.
  const byRuns = render({ "All roles":rows, Coding:[], Design:[], Research:[], Planning:[], Review:[], Writing:[] }, { sort:"runs" });
  assert.deepEqual([...byRuns.querySelectorAll(".home-mod-table tbody tr")].map(tr => text(tr.querySelector(".home-mod-model"))), ["model-rated", "model-prelim", "model-low"]);
  // No 1–5 ratings ("4.2/5"); "Collecting (3/5)" is the 5-run count, not a rating.
  const html = (doc.body.innerHTML + open.body.innerHTML).replace(/Collecting \(\d+\/5\)/g, "");
  assert.doesNotMatch(html, /\/5\b|Ready rate|Pass rate|·\s*</);
});

test("Home Review role keeps Checks, P0/P1 caught and Auto-fixed beside the Experience Rate", () => {
  const { render } = deskEnv();
  const review = [homeRow("rev-a", { reviewChecks:14, issuesCaught:9, fixRate:86, ranked:true, runs:14 }), homeRow("rev-b", { reviewChecks:8, issuesCaught:15, fixRate:80, ranked:true, runs:8, status:"preliminary", score:70.2, low:60.1, high:80.3, expN:12 })];
  const doc = render({ "All roles":[], Coding:[], Design:[], Research:[], Planning:[], Review:review, Writing:[] }, { role:"Review" });
  assert.deepEqual([...doc.querySelectorAll(".home-mod-table thead th")].map(text), ["Model & routing", "Checks", "P0/P1 caught", "Auto-fixed", "Experience Rate", "Runs"]);
  const a = [...doc.querySelectorAll(".home-mod-table tbody tr")].find(tr => /rev-a/.test(text(tr)));
  assert.equal(text(a.querySelector("td:nth-child(5)")), "Collecting (0/5)", "rev-a has under 5 feedback Runs: no number");
  const b = [...doc.querySelectorAll(".home-mod-table tbody tr")].find(tr => /rev-b/.test(text(tr)));
  assert.match(text(b.querySelector("td:nth-child(5)")), /^70\.2 60\.1–80\.3$/);
});

// ---------- Agent record (Statistics, this project) ----------
function recordEnv(rows, experience) {
  const src = read("orchestrator.js");
  const ctx = vm.createContext({
    esc, ic:() => "", av:() => "", console, PENECHO_SHOW_COST:false, HOSTED:null,
    STATS_STATE:{ agent:"all", period:"30d" }, periodDays:() => 30, project:() => ({ id:"p1", name:"Proj" }), S:{ route:{ view:"stats" } },
    statsExperienceCellHTML:stats.experienceCellHTML, statsExperienceLookup:() => (model, effort) => experience[`${model}|${effort}`] || null,
  });
  vm.runInContext([
    between(src, "const ORCH = {", "\n"),
    between(src, "const ORCH_KIND =", "const orchMoney"), between(src, "const orchMoney", "\n"), between(src, "const orchTokens", "\n"),
    between(src, "function orchScore(", "function orchWorkLabel("), between(src, "function orchWorkLabel(", "\n}\n") + "\n}\n",
    between(src, "const ORCH_RECORD_SHOWN", "function orchAgentsHTML("),
  ].join("\n").replace("get draft() { return comp(orchBoxKey()); }", ""), ctx);
  vm.runInContext("ORCH.project = 'p1';", ctx);
  ctx.ORCH_STATS_ROWS = rows;
  vm.runInContext("ORCH.stats = { rows:ORCH_STATS_ROWS, ratings:[] };", ctx);
  return parseHTML(`<html><body>${vm.runInContext("orchRecordHTML()", ctx)}</body></html>`).document;
}

test("Agent record shows the Experience Rate of each model and effort, not a 1–5 blend", () => {
  const rows = [
    { agent:"Codex · gpt-6.2-sol · xhigh effort", runner:"codex", model:"gpt-6.2-sol", effort:"xhigh", kind:"build", works:27, running:0, medianMinutes:4, tokensPerWork:1000, score:4.6, scored:5, rating:4.5, rated:5, good:2, bad:0 },
    { agent:"Claude Code · claude-opus-5-5 · high effort", runner:"claude", model:"claude-opus-5-5", effort:"high", kind:"build", works:7, running:0, medianMinutes:4, tokensPerWork:1000, score:4.1, scored:3, rating:4.0, rated:3, good:0, bad:1 },
  ];
  const doc = recordEnv(rows, {
    "gpt-6.2-sol|xhigh":{ method:"7.0", n:26, score:65.9, low:53.6, high:78.1, status:"preliminary", rank:null, topGroup:false, fellShort:8, kept:17, moved:5 },
    "claude-opus-5-5|high":{ method:"7.0", n:3, score:null, low:null, high:null, status:"insufficient", rank:null, topGroup:false, fellShort:1, kept:0, moved:2 },
  });
  const heads = [...doc.querySelectorAll(".orch-table th")].map(text);
  assert.ok(heads.includes("Experience Rate"), heads.join(","));
  assert.equal(heads.includes("Rating"), false);
  const trs = [...doc.querySelectorAll(".orch-table tr")].slice(1);
  const sol = trs.find(tr => /gpt-6\.2-sol/.test(text(tr))), opus = trs.find(tr => /claude-opus/.test(text(tr)));
  assert.match(text(sol), /65\.9/);
  assert.match(text(sol), /53\.6–78\.1/);
  assert.match(text(sol), /Preliminary/);
  assert.doesNotMatch(text(opus.querySelector("td:nth-child(3)")), /\d+\.\d/, "under 5 feedback Runs: no rating number");
  assert.match(text(opus.querySelector("td:nth-child(3)")), /3 \/ 5 feedback Runs/);
  const html = doc.body.innerHTML;
  assert.doesNotMatch(html, /\/5\b|counts twice|combined rating/i);
});

test("Agent record and experienceCellHTML show pooled 12-Run ratings (Rated from 5 locally) when 6 Runs come through each of two agent apps", () => {
  const { statisticsViewFromState } = require("../../modules/insights/stats-view.js");
  const now = Date.UTC(2026, 11, 10, 12);
  const lines = [];
  let t = 0;
  for (const runner of ["codex", "opencode"]) {
    for (let i = 0; i < 6; i++) {
      const at = now - (40 - t++) * 60000;
      lines.push({
        id:`${runner}-ui-${i}`,
        slug:`${runner}-ui-${i}`,
        title:`Task ${runner} ${i}`,
        stations:[
          { id:`a1-${runner}-${i}`, kind:"ask", state:"done", unsent:false, text:`Build ui feature ${runner} ${i}` },
          { id:`w1-${runner}-${i}`, kind:"work", state:"done", agent:runner, picked:{ model:"gpt-6.2-sol", effort:"xhigh" }, startedAt:at, endedAt:at + 30000 },
          { id:`a2-${runner}-${i}`, kind:"ask", state:"done", unsent:false, text:i === 0 ? "still broken, fix it" : `Next add step ${i}` },
        ],
      });
    }
  }
  const view = statisticsViewFromState({ rev:"ui-pooled-2apps", lines }, { period:"30d", now });
  const expByKey = {};
  for (const a of view.agentModels) expByKey[`${a.model}|${a.effort}`] = a.experience;
  const rows = [
    { agent:"Codex · gpt-6.2-sol · xhigh effort", runner:"codex", model:"gpt-6.2-sol", effort:"xhigh", kind:"build", works:6, running:0, medianMinutes:3, tokensPerWork:1000, score:4.5, scored:6, rating:4.5, rated:6, good:5, bad:1 },
    { agent:"OpenCode · gpt-6.2-sol · xhigh effort", runner:"opencode", model:"gpt-6.2-sol", effort:"xhigh", kind:"build", works:6, running:0, medianMinutes:3, tokensPerWork:1000, score:4.5, scored:6, rating:4.5, rated:6, good:5, bad:1 },
  ];
  const doc = recordEnv(rows, expByKey);
  const trs = [...doc.querySelectorAll(".orch-table tr")].slice(1);
  assert.equal(trs.length, 2);
  for (const tr of trs) {
    const cell = text(tr.querySelector("td:nth-child(3)"));
    assert.match(cell, /\d+\.\d/);
    assert.doesNotMatch(cell, /Preliminary/);
    assert.doesNotMatch(cell, /feedback Runs/);
  }
  // Even when a payload carries per-row n=6 alongside pooled settingN=12, experienceCellHTML uses settingN for eligibility.
  const cellFromSettingN = stats.experienceCellHTML({ method:"7.0", n:6, settingN:12, rowN:6, score:83.3, low:62.1, high:100, status:"preliminary", topGroup:false });
  assert.match(cellFromSettingN, /83\.3/);
  assert.match(cellFromSettingN, /Preliminary 62\.1–100\.0/);
  assert.doesNotMatch(cellFromSettingN, /6 \/ 5/);
  // 4 feedback Runs: no number, "4 / 5".
  assert.match(stats.experienceCellHTML({ method:"7.0", n:4, score:null, low:null, high:null, status:"insufficient" }), /4 \/ 5 feedback Runs/);
});

// ---------- Settings: the anonymous experience counts upload by themselves ----------
test("Settings ratings help describes the automatic anonymous experience counts, in EN and ZH, and offers no upload button", () => {
  const src = read("settings.js");
  const block = between(src, "function helpImproveSectionHTML", "async function loadUsageStatus");
  const help = [...block.matchAll(/ratingsHelp:'([^']+)'/g)].map(m => m[1]);
  assert.equal(help.length, 2);
  const [zh, en] = help;
  assert.match(en, /automatic/i);
  assert.match(en, /anonymous/i);
  assert.match(en, /next Ask|follow/i);
  assert.doesNotMatch(en, /finish counts|ratings and performance/i);
  assert.match(zh, /自动/);
  assert.match(zh, /匿名/);
  assert.doesNotMatch(zh, /完成次数/);
  assert.doesNotMatch(src, /upload/i, "no upload button or action in settings.js");
  assert.doesNotMatch(block, /<button/);
});

// ---------- Chinese strings in step ----------
test("every new English string on these pages has its Chinese", () => {
  const storage = new Map([["penecho-language", "zh"]]);
  const ctx = vm.createContext({ localStorage:{ getItem:k => storage.get(k) ?? null, setItem:(k, v) => storage.set(k, v) }, console, document:undefined, window:undefined });
  vm.runInContext(`${read("i18n.js")}\n;globalThis.__t = linesT;`, ctx);
  const t = ctx.__t;
  const strings = [
    "Experience Rate", "Top group", "Preliminary", "Fell short", "Kept / moved", "Feedback Runs", "Time / Run", "Rank", "Model · Effort",
    "Not enough of your feedback (19)", "9 / 10 feedback Runs", "Not enough of your feedback yet", "Top group: settings whose 95% range overlaps the leader’s.",
    "10–29 feedback Runs, no rank yet", "Collecting (7/10)", "Show 1 collecting model (< 10 feedback Runs)", "Show 3 collecting models (< 10 feedback Runs)",
    "Collecting (< 10 feedback Runs)", "7 / 10 feedback Runs", "Experience Rate against time", "Review notes", "Experience Rate 65.9", "Preliminary 53.6–78.1",
    "No feedback yet", "33 feedback Runs",
    "Rated and Preliminary settings by Experience Rate with 95% ranges", "Preliminary settings by Experience Rate with 95% ranges",
    "Rated settings by Experience Rate with 95% ranges",
    "4 / 5 feedback Runs", "Collecting (3/5)", "Collecting (0/5)", "Collecting (< 5 feedback Runs)", "Show 1 collecting model (< 5 feedback Runs)",
    "Show 2 collecting models (< 5 feedback Runs)", "A model and effort gets a rating once 5 of its Runs have your feedback.",
    "A model and effort gets a score once 10 of its Runs have your feedback, and a rank at 30.",
  ];
  for (const s of strings) assert.match(String(t(s)), /[一-鿿]/, `ZH for "${s}"`);
});
