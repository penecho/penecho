require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { computeLineExperienceSignals, lineContext, addSignalToExp, emptyExpTotals } = require("../../modules/ratings/experience-signal.js");
const { askHash, cleanAskText } = require("../../modules/ratings/next-ask-label.js");

const ask = (id, text, extra = {}) => ({ id, kind:"ask", text, unsent:false, ...extra });
const work = (id, model, effort, extra = {}) => ({ id, kind:"work", state:"done", agent:"codex", picked:{ model, effort }, ...extra });
const line = (stations, extra = {}) => ({ id:"l1", stations, ...extra });
const one = (l, id, opts) => computeLineExperienceSignals(l, null, opts).get(id);

test("an unmarked Work takes v from the next typed Ask and k from whether the same model and effort ran next", () => {
  // Fell short, then kept: y = (0 + 1) / 2.
  let sig = one(line([ask("a1", "Build the panel"), work("w1", "gpt-6.2-sol", "xhigh"), ask("a2", "still broken, the button does nothing"), work("w2", "gpt-6.2-sol", "xhigh")]), "w1");
  assert.deepEqual({ v:sig.v, k:sig.k, y:sig.y, labelSource:sig.labelSource, fellShort:sig.fellShort, kept:sig.kept }, { v:0, k:1, y:0.5, labelSource:"rule", fellShort:true, kept:true });
  // A new request, then moved to another effort: y = (1 + 0) / 2.
  sig = one(line([ask("a1", "Build the panel"), work("w1", "gpt-6.2-sol", "xhigh"), ask("a2", "Great, now add an export button"), work("w2", "gpt-6.2-sol", "high")]), "w1");
  assert.deepEqual({ v:sig.v, k:sig.k, y:sig.y, kept:sig.kept }, { v:1, k:0, y:0.5, kept:false });
  // A new request on the same setting: y = 1.
  sig = one(line([ask("a1", "Build the panel"), work("w1", "claude-opus-5-5", "high"), ask("a2", "Great, now add an export button"), work("w2", "opus", "high")]), "w1");
  assert.equal(sig.y, 1);
  // Fell short and moved: y = 0.
  sig = one(line([ask("a1", "Build the panel"), work("w1", "gpt-6.2-sol", "xhigh"), ask("a2", "wrong layout, redo it"), work("w2", "claude-opus-5-5", "xhigh")]), "w1");
  assert.equal(sig.y, 0);
  for (const y of [0, 0.5, 1]) assert.ok([0, 0.5, 1].includes(y));
});

test("the person's own mark wins over the next Ask and switches k off", () => {
  const stations = [ask("a1", "Build the panel"), work("w1", "gpt-6.2-sol", "xhigh", { rating:"bad" }), ask("a2", "Great, now add an export button"), work("w2", "gpt-6.2-sol", "xhigh")];
  let sig = one(line(stations), "w1");
  assert.deepEqual({ v:sig.v, k:sig.k, y:sig.y, labelSource:sig.labelSource, kept:sig.kept }, { v:0, k:null, y:0, labelSource:"mark", kept:null });
  stations[1] = work("w1", "gpt-6.2-sol", "xhigh", { userScore:4.5 });
  stations[2] = ask("a2", "still broken");
  sig = one(line(stations), "w1");
  assert.deepEqual({ v:sig.v, k:sig.k, y:sig.y, labelSource:sig.labelSource }, { v:1, k:null, y:1, labelSource:"mark" });
  // User score 3 is a fell-short mark even with no good/bad word; a score of 4 beats a "bad" word.
  stations[1] = work("w1", "gpt-6.2-sol", "xhigh", { userScore:3 });
  assert.equal(one(line(stations), "w1").y, 0);
  stations[1] = work("w1", "gpt-6.2-sol", "xhigh", { userScore:4, rating:"bad" });
  assert.equal(one(line(stations), "w1").y, 1);
});

test("no v without feedback: a Work followed by another Work, by nothing, or by an Ask that is not feedback", () => {
  let sig = one(line([ask("a1", "Build"), work("w1", "m", "high"), work("w2", "m", "high")]), "w1");
  assert.deepEqual({ v:sig.v, y:sig.y, labelSource:sig.labelSource }, { v:null, y:null, labelSource:"none" });
  sig = one(line([ask("a1", "Build"), work("w1", "m", "high")]), "w1");
  assert.equal(sig.y, null);
  for (const next of [
    ask("a2", "Fix the P2 and P3 findings from Work 7: works/x/work-7.md."),
    ask("a2", "Sent Run 1 to Opus to check for issues.", { via:"Challenger" }),
    ask("a2", "next part please", { byOrch:true }),
    ask("a2", "still broken", { unsent:true }),
  ]) {
    sig = one(line([ask("a1", "Build"), work("w1", "m", "high"), next, work("w2", "m", "high")]), "w1");
    assert.equal(sig.v, null, next.text);
    assert.equal(sig.y, null, next.text);
  }
});

test("k is off when the Work stopped, the next Work was auto-picked, a workflow step, on a sub-Line, or lacks a concrete setting", () => {
  const base = (w1, a2 = ask("a2", "Great, now add an export button"), w2 = work("w2", "m", "high"), extra = {}) => one(line([ask("a1", "Build the panel"), w1, a2, w2], extra), "w1");
  assert.equal(base(work("w1", "m", "high")).k, 1);
  assert.equal(base(work("w1", "m", "high", { state:"off" })).k, null);
  assert.equal(base(work("w1", "m", "high", { stopWhy:"limit" })).k, null);
  assert.equal(base(work("w1", "m", "high", { workflowStep:"build" })).k, null);
  assert.equal(base(work("w1", "m", "high"), ask("a2", "Great, now add an export button", { autoPick:true })).k, null);
  assert.equal(base(work("w1", "m", "high"), undefined, work("w2", "m", "high", { autopilot:"chosen" })).k, null);
  assert.equal(base(work("w1", "m", "high"), undefined, work("w2", "m", "high", { workflowStep:"plan" })).k, null);
  assert.equal(base(work("w1", "m", "high"), undefined, work("w2", "", "high")).k, null);
  assert.equal(base(work("w1", "m", "high"), undefined, work("w2", "m", "")).k, null);
  const sub = base(work("w1", "m", "high"), undefined, undefined, { orchestratedBySlug:"parent" });
  assert.equal(sub.k, null);
  assert.equal(sub.v, 1);
  // v still counts with k off: y is v alone.
  assert.equal(base(work("w1", "m", "high", { state:"off" }), ask("a2", "wrong, redo it")).y, 0);
});

test("stratum = Line context × length of the Ask that started the Work", () => {
  const short = "Build the panel";
  const long = "x".repeat(260);
  const at = (l, id = "w1") => one(l, id).stratum;
  assert.equal(at(line([ask("a1", short), work("w1", "m", "high")])), "d0");
  assert.equal(at(line([ask("a1", "y".repeat(100)), work("w1", "m", "high")])), "d1");
  assert.equal(at(line([ask("a1", long), work("w1", "m", "high")], { orchestrator:true })), "o2");
  assert.equal(at(line([ask("a1", "z".repeat(600)), work("w1", "m", "high")], { orchestratedBy:"PE-1" })), "s3");
  // The second Work takes the Ask right before it, with app wrappers removed before counting.
  const wrapped = `<cross-session-message from="a-b">${"q".repeat(900)}</cross-session-message>ok go`;
  assert.equal(at(line([ask("a1", long), work("w1", "m", "high"), ask("a2", wrapped), work("w2", "m", "high")]), "w2"), "d0");
  // Consecutive Works under the same Ask (e.g. multi-step workflow or continuation) inherit that Ask's stratum rather than "u".
  assert.equal(at(line([ask("a1", long), work("w1", "m", "high"), work("w2", "m", "high", { rating:"good" })]), "w2"), "d2");
  assert.equal(lineContext({ orchestratorRef:"PE-9", orchWorks:true }), "d");
  assert.equal(lineContext({ orchestratorRef:"PE-9" }), "o");
});

test("reviewer scores, review verdicts, defects and finish rate have zero effect on y", () => {
  const clean = [ask("a1", "Build the panel"), work("w1", "m", "high"), ask("a2", "Great, now add an export button"), work("w2", "m", "high")];
  const noisy = structuredClone(clean);
  Object.assign(noisy[1], { orchScore:1, review:{ score:1, verdict:"blocked", findings:[{ kind:"bug" }], p0:3, p1:2 }, diskOrchRating:{ score:1 }, challenge:undefined });
  const a = one(line(clean), "w1"), b = one(line(noisy), "w1");
  assert.deepEqual(a, b);
});

test("excluded Works get no signal: PenEcho runner, review Works, Challenger judges, default effort, unknown model, trivial asks", () => {
  const sigs = computeLineExperienceSignals(line([
    ask("a1", "Build the panel"),
    work("w1", "m", "high", { agent:"penecho" }),
    work("w2", "m", "high", { kind:"review" }),
    work("w3", "m", "high", { challenge:{ role:"brief", work:"w9" } }),
    work("w4", "m", "default"),
    work("w5", "", "high"),
    work("w6", "m", "high", { workflowStep:"verify" }),
    ask("a2", "ping"),
    work("w7", "m", "high"),
    ask("a3", "Build the export"),
    work("w8", "m", "high"),
  ]));
  assert.deepEqual([...sigs.keys()], ["w8"]);
});

test("a stored model label for the same Ask text overrides the rule; history items supply model and effort", () => {
  const stations = [ask("a1", "Build the panel"), work("w1", "", ""), ask("a2", "Great, now add an export button"), work("w2", "", "")];
  const items = [
    { s:stations[1], model:"gpt-6.2-sol", effort:"xhigh" },
    { s:stations[3], model:"gpt-6.2-sol", effort:"xhigh" },
  ];
  const hash = askHash(cleanAskText(stations[2].text));
  const seen = [];
  const sigs = computeLineExperienceSignals(line(stations), items, {
    getPersistedLabel:(slug, workId, h) => { seen.push([slug, workId, h]); return h === hash && workId === "w1" ? { label:"C", source:"model" } : null; },
  });
  assert.deepEqual(seen[0], ["l1", "w1", hash]);
  assert.deepEqual({ v:sigs.get("w1").v, k:sigs.get("w1").k, labelSource:sigs.get("w1").labelSource }, { v:0, k:1, labelSource:"model" });
});

test("addSignalToExp counts [y0, yHalf, y1] per stratum and the short/kept/moved totals", () => {
  const exp = {}, totals = emptyExpTotals();
  addSignalToExp(exp, totals, { y:0, v:0, k:0, stratum:"d0", labelSource:"rule", fellShort:true, kept:false });
  addSignalToExp(exp, totals, { y:0.5, v:0, k:1, stratum:"d0", labelSource:"rule", fellShort:true, kept:true });
  addSignalToExp(exp, totals, { y:1, v:1, k:null, stratum:"o1", labelSource:"mark", fellShort:false, kept:null });
  addSignalToExp(exp, totals, { y:null, v:null, k:null, stratum:"o1", labelSource:"none", fellShort:false, kept:null });
  assert.deepEqual(exp, { d0:[1, 1, 0], o1:[0, 0, 1] });
  assert.deepEqual(totals, { expShort:2, expKept:1, expMoved:1 });
});

test("stats view: per-project summary carries method 7.0 Experience Rate counts, and a Rated score per setting from 5 reactions", () => {
  const { statisticsViewFromState } = require("../../modules/insights/stats-view.js");
  const now = Date.UTC(2026, 11, 10, 12);
  const at = i => now - (40 - i) * 600000;
  const stations = [];
  // 12 Works on gpt-6.2-sol xhigh: each followed by a new request (kept, y 1) except two the person said fell short (y 0.5).
  for (let i = 0; i < 12; i++) {
    stations.push({ id:`a${i}`, kind:"ask", state:"done", unsent:false, text:i === 0 ? "Build the reports panel" : i === 4 || i === 8 ? "still broken, the chart is empty" : `Now add filter number ${i}` });
    stations.push({ id:`w${i}`, kind:"work", state:"done", agent:"codex", picked:{ model:"gpt-6.2-sol", effort:"xhigh" }, startedAt:at(i), endedAt:at(i) + 60000, orchScore:i % 2 ? 1 : 5 });
  }
  const state = { rev:"stats-exp-1", lines:[{ id:"l1", title:"Reports", stations }] };
  const view = statisticsViewFromState(state, { period:"30d", now });
  assert.equal(view.method, "7.0");
  // The last Work has no next Ask: 11 reactions, 2 fell short, all 11 kept the same model and effort.
  assert.deepEqual([view.totals.experience.n, view.totals.experience.fellShort, view.totals.experience.kept, view.totals.experience.moved], [11, 2, 11, 0]);
  const [row] = view.agentModels;
  assert.deepEqual([row.experience.n, row.experience.status, row.experience.rank], [11, "rated", 1]);
  assert.ok(row.experience.low <= row.experience.score && row.experience.score <= row.experience.high);
  // One setting: its rating is the person's own average, whatever the reviewer scores were.
  assert.equal(row.experience.score, view.totals.experience.average);
  assert.equal(view.models[0].experience.n, 11);
});

test("Project Statistics uses saved feedback labels from homeMetricsDb (matching Agent index, not 0) and invalidates caches without changing state.rev", async t => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { createHomeMetricsDb } = require("../../modules/insights/home-metrics-db.js");
  const { createOrchestrator } = require("../../modules/orchestration/orchestrator.js");
  const { Service } = require("../../modules/lines/service.js");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pe-stats-saved-labels-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const db = createHomeMetricsDb({ directory:dir });
  t.after(() => db.close());

  const now = Date.now();
  const project = { id:"proj-saved-labels" };
  const lines = [];
  // 12 Works whose follow-up Ask text triggers the rule as "C" (fell short, score 0 with no k),
  // plus a 13th Work followed by "ok" (rule "X", excluded unless a persisted label overrides it).
  for (let i = 0; i < 12; i++) {
    const at = now - (20 - i) * 60000;
    lines.push({
      id:`line-${i}`,
      slug:`line-${i}`,
      title:`Feature ${i}`,
      stations:[
        { id:`a${i}-1`, kind:"ask", state:"done", unsent:false, text:`Build feature number ${i}` },
        { id:`w${i}`, label:`Work ${i}`, kind:"work", state:"done", took:"3 min", agent:"codex", picked:{ model:"gpt-6.2-sol", effort:"xhigh" }, startedAt:at, endedAt:at + 30000 },
        { id:`a${i}-2`, kind:"ask", state:"done", unsent:false, text:"still broken, redo it" },
      ],
    });
  }
  lines.push({
    id:"line-12",
    slug:"line-12",
    title:"Feature 12",
    stations:[
      { id:"a12-1", kind:"ask", state:"done", unsent:false, text:"Build feature number 12" },
      { id:"w12", label:"Work 12", kind:"work", state:"done", took:"3 min", agent:"codex", picked:{ model:"gpt-6.2-sol", effort:"xhigh" }, startedAt:now - 120000, endedAt:now - 90000 },
      { id:"a12-2", kind:"ask", state:"done", unsent:false, text:"ok" },
    ],
  });

  const fixedState = { rev:"fixed-rev-saved-labels", lines };
  const brokenHash = askHash(cleanAskText("still broken, redo it"));
  const okHash = askHash(cleanAskText("ok"));
  for (let i = 0; i < 12; i++) {
    assert.equal(db.setWorkFeedbackLabel({
      projectId:project.id, slug:`line-${i}`, workId:`w${i}`, askHash:brokenHash,
      label:"N", source:"model", model:"reader-1", labeledAt:now - 1000,
    }), true);
  }

  const fakeService = {
    homeMetricsDb:db,
    store:{ projects:[project] },
    states:new Map([[project.id, { state:fixedState }]]),
    stateOf:() => fixedState,
    cachedStateAsync:async () => ({ state:fixedState }),
    presets:{ list:() => ({ presets:[] }) },
    agents:{ available:() => [] },
  };
  const orch = createOrchestrator({ service:fakeService, directory:dir });
  fakeService.orchestrator = orch;
  const statsView = () => Service.prototype.statisticsView.call(fakeService, project, { period:"30d", agent:"all" });
  const preset = { id:"p-sol", name:"Sol", agent:"codex", model:"gpt-6.2-sol", effort:"xhigh", available:true };

  // 12 positive saved labels must give score 100 matching Agent index (not 0 from rule "C").
  const view1 = await statsView();
  const idx1 = orch.index({});
  const rec1 = orch.agentRecord(project).agents.find(g => g.model === "gpt-6.2-sol");
  const st1 = orch.stats(project);
  const rank1 = orch.rankFor(project, { presets:[preset] }).get(preset.id);
  const idxRow1 = idx1.tables.all.rated.find(r => r.model === "gpt-6.2-sol" && r.effort === "xhigh");
  assert.ok(idxRow1, "Agent index should have a Rated row for 12 saved labels (5+ is enough locally)");
  assert.equal(idxRow1.n, 12);
  assert.equal(idxRow1.score, 100);
  assert.equal(view1.totals.experience.n, 12);
  assert.equal(view1.totals.experience.fellShort, 0);
  assert.equal(view1.totals.experience.average, 100);
  assert.equal(view1.agentModels[0].experience.n, 12);
  assert.equal(view1.agentModels[0].experience.status, "rated");
  assert.equal(view1.agentModels[0].experience.score, idxRow1.score);
  assert.equal(view1.agentModels[0].experience.low, idxRow1.low);
  assert.equal(view1.agentModels[0].experience.high, idxRow1.high);
  assert.equal(rec1.experience.score, 100);
  assert.equal(Math.round(rank1.qualityPoints), 100);

  // Unchanged rev + unchanged labels stays memoized.
  const view1Cached = await statsView();
  assert.equal(view1Cached, view1);
  assert.equal(orch.stats(project), st1);

  // Update 6 saved labels from "N" to "C" WITHOUT changing state.rev: all caches must invalidate immediately.
  for (let i = 0; i < 6; i++) {
    assert.equal(db.setWorkFeedbackLabel({
      projectId:project.id, slug:`line-${i}`, workId:`w${i}`, askHash:brokenHash,
      label:"C", source:"model", model:"reader-1", labeledAt:now - 1000,
    }), true);
  }
  const view2 = await statsView();
  const idx2 = orch.index({});
  const rec2 = orch.agentRecord(project).agents.find(g => g.model === "gpt-6.2-sol");
  const st2 = orch.stats(project);
  const rank2 = orch.rankFor(project, { presets:[preset] }).get(preset.id);
  const idxRow2 = idx2.tables.all.rated.find(r => r.model === "gpt-6.2-sol" && r.effort === "xhigh");
  assert.notEqual(view2, view1);
  assert.notEqual(st2, st1);
  assert.equal(view2.totals.experience.n, 12);
  assert.equal(view2.totals.experience.fellShort, 6);
  assert.equal(view2.agentModels[0].experience.score, 50);
  assert.equal(idxRow2.score, 50);
  assert.equal(idxRow2.fellShort, 6);
  assert.equal(rec2.experience.score, 50);
  assert.equal(rec2.experience.fellShort, 6);
  assert.equal(Math.round(rank2.qualityPoints), 50);

  // Adding a 13th saved label (overriding rule "X" on "ok") without changing state.rev also invalidates caches.
  assert.equal(db.setWorkFeedbackLabel({
    projectId:project.id, slug:"line-12", workId:"w12", askHash:okHash,
    label:"N", source:"model", model:"reader-1", labeledAt:now,
  }), true);
  const view3 = await statsView();
  const idx3 = orch.index({});
  assert.equal(view3.totals.experience.n, 13);
  assert.equal(view3.agentModels[0].experience.n, 13);
  assert.equal(idx3.tables.all.rated.find(r => r.model === "gpt-6.2-sol" && r.effort === "xhigh").n, 13);
});

test("stats view: agentModels and modelsOut expose pooled feedback count (n, settingN) alongside per-row rowN when a model × effort is split across two agent apps", () => {
  const { statisticsViewFromState } = require("../../modules/insights/stats-view.js");
  const now = Date.UTC(2026, 11, 10, 12);
  const lines = [];
  // 6 feedback Runs through codex (1 fell short, 5 positive) + 6 feedback Runs through opencode (2 fell short, 4 positive)
  // on the exact same model × effort -> pooled n = 12 (Rated locally from 5), rowN = 6 on each agent row.
  let t = 0;
  for (const [runner, shortCount] of [["codex", 1], ["opencode", 2]]) {
    for (let i = 0; i < 6; i++) {
      const at = now - (40 - t++) * 60000;
      const fellShort = i < shortCount;
      lines.push({
        id:`${runner}-${i}`,
        slug:`${runner}-${i}`,
        title:`Task ${runner} ${i}`,
        stations:[
          { id:`a1-${runner}-${i}`, kind:"ask", state:"done", unsent:false, text:`Build feature ${runner} ${i}` },
          { id:`w1-${runner}-${i}`, kind:"work", state:"done", agent:runner, picked:{ model:"gpt-6.2-sol", effort:"xhigh" }, startedAt:at, endedAt:at + 30000 },
          { id:`a2-${runner}-${i}`, kind:"ask", state:"done", unsent:false, text:fellShort ? "still broken, redo it" : `Great, now add polish ${i}` },
        ],
      });
    }
  }
  // Built-in PenEcho agent on the same model × effort stays excluded and must not inherit the pooled rating.
  lines.push({
    id:"penecho-0",
    slug:"penecho-0",
    title:"Internal",
    stations:[
      { id:"a1-pe", kind:"ask", state:"done", unsent:false, text:"Build internal helper" },
      { id:"w1-pe", kind:"work", state:"done", agent:"penecho", picked:{ model:"gpt-6.2-sol", effort:"xhigh" }, startedAt:now - 50000, endedAt:now - 20000 },
      { id:"a2-pe", kind:"ask", state:"done", unsent:false, text:"Great, now add polish" },
    ],
  });

  const state = { rev:"stats-pooled-2apps", lines };
  const view = statisticsViewFromState(state, { period:"30d", now });
  const codexRow = view.agentModels.find(r => r.runner === "codex" && r.model === "gpt-6.2-sol" && r.effort === "xhigh");
  const openCodeRow = view.agentModels.find(r => r.runner === "opencode" && r.model === "gpt-6.2-sol" && r.effort === "xhigh");
  const penechoRow = view.agentModels.find(r => r.runner === "penecho");
  assert.ok(codexRow && openCodeRow && penechoRow);

  for (const row of [codexRow, openCodeRow]) {
    assert.equal(row.experience.n, 12);
    assert.equal(row.experience.settingN, 12);
    assert.equal(row.experience.rowN, 6);
    assert.equal(row.experience.status, "rated");
    assert.equal(row.experience.fellShort, 3);
    assert.ok(Number.isFinite(row.experience.score), `score should be finite on ${row.runner}`);
    assert.ok(Number.isFinite(row.experience.low) && Number.isFinite(row.experience.high));
    assert.ok(row.experience.low <= row.experience.score && row.experience.score <= row.experience.high);
  }
  assert.equal(codexRow.experience.score, openCodeRow.experience.score);
  assert.equal(codexRow.experience.low, openCodeRow.experience.low);
  assert.equal(codexRow.experience.high, openCodeRow.experience.high);
  assert.equal(penechoRow.experience.n, 0);
  assert.equal(penechoRow.experience.rowN, 0);
  assert.equal(penechoRow.experience.status, "insufficient");
  assert.equal(penechoRow.experience.score, null);

  // Filtering by one agent keeps pooled n/settingN/score on both agentModels and modelsOut while preserving rowN = 6.
  const filtered = statisticsViewFromState(state, { period:"30d", agent:"codex", now });
  assert.equal(filtered.agentModels.length, 1);
  assert.deepEqual(
    [filtered.agentModels[0].experience.n, filtered.agentModels[0].experience.settingN, filtered.agentModels[0].experience.rowN, filtered.agentModels[0].experience.status, filtered.agentModels[0].experience.score],
    [12, 12, 6, "rated", codexRow.experience.score]
  );
  assert.equal(filtered.models.length, 1);
  assert.deepEqual(
    [filtered.models[0].experience.n, filtered.models[0].experience.settingN, filtered.models[0].experience.rowN, filtered.models[0].experience.status, filtered.models[0].experience.score],
    [12, 12, 6, "rated", codexRow.experience.score]
  );

  // orchestrator.agentRecord() also pools model × effort across agent apps (6 + 6 = 12, Rated locally) and excludes penecho.
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { createOrchestrator } = require("../../modules/orchestration/orchestrator.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pe-record-pooled-"));
  try {
    const project = { id:"proj-pooled" };
    const fakeService = {
      store:{ projects:[project] },
      states:new Map([[project.id, { state }]]),
      stateOf:() => state,
      presets:{ list:() => ({ presets:[] }) },
    };
    const orch = createOrchestrator({ service:fakeService, directory:dir });
    const rec = orch.agentRecord(project).agents;
    const recCodex = rec.find(g => g.runner === "codex" && g.model === "gpt-6.2-sol" && g.effort === "xhigh");
    const recOpen = rec.find(g => g.runner === "opencode" && g.model === "gpt-6.2-sol" && g.effort === "xhigh");
    const recPe = rec.find(g => g.runner === "penecho");
    for (const r of [recCodex, recOpen]) {
      assert.equal(r.experience.n, 12);
      assert.equal(r.experience.settingN, 12);
      assert.equal(r.experience.rowN, 6);
      assert.equal(r.experience.status, "rated");
      assert.equal(r.experience.score, codexRow.experience.score);
    }
    assert.equal(recPe.experience.n, 0);
    assert.equal(recPe.experience.status, "insufficient");
    assert.equal(recPe.experience.score, null);
  } finally {
    fs.rmSync(dir, { recursive:true, force:true });
  }
});

test("stats view: 5 reactions on a setting is a normal (Rated) Experience Rate locally; 4 stay insufficient with no number", () => {
  const { statisticsViewFromState } = require("../../modules/insights/stats-view.js");
  const now = Date.UTC(2026, 11, 10, 12);
  const lineOf = (model, count) => {
    const stations = [];
    for (let i = 0; i <= count; i++) {
      stations.push({ id:`a-${model}-${i}`, kind:"ask", state:"done", unsent:false, text:i === 0 ? `Build ${model}` : `Now add part ${i}` });
      if (i < count) stations.push({ id:`w-${model}-${i}`, kind:"work", state:"done", agent:"codex", picked:{ model, effort:"xhigh" }, startedAt:now - (60 - i) * 60000, endedAt:now - (59 - i) * 60000 });
    }
    return { id:`l-${model}`, title:model, stations };
  };
  const view = statisticsViewFromState({ rev:"five-vs-four", lines:[lineOf("gpt-6.2-sol", 5), lineOf("gpt-6.2-astra", 4)] }, { period:"30d", now });
  const five = view.agentModels.find(r => r.model === "gpt-6.2-sol"), four = view.agentModels.find(r => r.model === "gpt-6.2-astra");
  assert.deepEqual([five.experience.n, five.experience.status, five.experience.rank], [5, "rated", 1]);
  assert.ok(Number.isFinite(five.experience.score));
  assert.deepEqual([four.experience.n, four.experience.status, four.experience.score], [4, "insufficient", null]);
});

test("Home and Statistics reuse cleaned starting Asks and invalidate edited text", t => {
  const clean = t.mock.method(require("../../packages/shared/line-status.js"), "askOnly");
  const a = ask("a", "Build the reports page");
  const l = line([a, work("w", "gpt", "high", { rating:"good" })]);
  assert.equal(one(l, "w").v, 1);
  assert.equal(one(l, "w").v, 1);
  assert.equal(clean.mock.callCount(), 1);
  a.text = "ping";
  assert.equal(one(l, "w"), undefined);
  assert.equal(clean.mock.callCount(), 2);
});
