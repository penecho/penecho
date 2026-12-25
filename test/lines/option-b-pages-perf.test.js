require("../helpers/safety.js");
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { performance } = require("node:perf_hooks");
const { parseHTML } = require("../helpers/dom.js");

const readLineFile = name => require("../helpers/source.js").page(name);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const flush = async (n = 10) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

// ---------- Synthetic 1,500-Line / 6,000-Work dataset + exact legacy reference ----------
function buildLargeDataset(lineCount = 1500, worksPerLine = 4, now = Date.UTC(2026, 11, 11, 12, 0, 0)) {
  const agents = ["claude", "codex", "antigravity", "opencode", "kimi"];
  const models = ["claude-opus-5-5", "gpt-6.2-astra", "gemini-4-neon", "deepseek-v4.1-flash", "kimi-k3.1-pro"];
  const efforts = ["", "low", "medium", "high"];
  const lineStatuses = ["done", "working", "waiting", "ready", "stopped", "landed", "closed"];
  const lines = [], landed = [], backlog = [];
  const prices = [
    { model:"claude-opus-5-5", input:15, output:75, cacheRead:1.5 },
    { model:"gpt-6.2-astra", input:10, output:30, cacheRead:1 },
    { model:"gemini-4-neon", input:3.5, output:10.5, cacheRead:0.35 },
  ];
  for (let i = 0; i < lineCount; i++) {
    const status = lineStatuses[i % lineStatuses.length];
    const archived = status === "closed";
    const stations = [];
    for (let j = 0; j < worksPerLine; j++) {
      const idx = i * worksPerLine + j;
      const agent = agents[idx % agents.length];
      const model = models[(idx + i) % models.length];
      const effort = efforts[idx % efforts.length];
      const ageDays = idx % 45; // spans inside and outside 30d window
      const startedAt = now - ageDays * 86400000 - (j + 1) * 180000;
      const dur = 60000 + (idx % 15) * 30000;
      const isLive = i < 12 && j === worksPerLine - 1 && (status === "working" || status === "waiting");
      let state = "done", off = "", stopWhy = "";
      if (isLive) state = status === "working" ? "active" : "wait";
      else if (idx % 17 === 0) { state = "off"; stopWhy = "error"; }
      else if (idx % 23 === 0) { state = "off"; stopWhy = "limit"; }
      else if (idx % 29 === 0) { state = "off"; off = "discarded"; }
      else if (idx % 31 === 0) { state = "error"; stopWhy = "stopped"; }
      const rating = !isLive && idx % 5 === 0 ? (idx % 10 === 0 ? "bad" : "good") : "";
      const orchScore = !isLive && idx % 3 === 0 ? (2 + (idx % 4)) : null;
      const carriedFrom = idx % 19 === 0 ? { agent:agents[(idx + 1) % agents.length] } : null;
      stations.push({
        id:`work-${j + 1}`,
        kind:"work",
        label:`Work ${j + 1}`,
        agent,
        model,
        picked:{ model, effort },
        state,
        off,
        stopWhy,
        startedAt,
        endedAt:isLive ? 0 : startedAt + dur,
        tokens:{
          inputTokens:20000 + (idx % 50) * 500,
          outputTokens:1500 + (idx % 20) * 100,
          cacheReadInputTokens:5000 + (idx % 10) * 200,
          ...(idx % 11 === 0 ? { startup:{ status:"compared", cost:{ fresh:{ tokensIn:8000, cost:10, usd:0.12 }, resumed:{ tokensIn:14000, cost:18, usd:0.22 } } } } : {}),
        },
        diff:{ add:(idx % 40) + 1, del:idx % 15 },
        rating,
        ratingNote:rating && idx % 15 === 0 ? `Note ${idx}` : "",
        ratedAt:rating ? "2026-12-10 10:00" : "",
        orchScore,
        carriedFrom,
      });
    }
    const line = {
      id:`line-${i}`,
      slug:`line-${i}`,
      title:`Line ${i}`,
      status,
      archived,
      closed:archived,
      agent:agents[i % agents.length],
      updatedAt:now - (i % 40) * 86400000,
      stations,
    };
    if (status === "landed" || archived) landed.push(line);
    else if (i % 13 === 0) backlog.push(line);
    else lines.push(line);
  }
  return { p:{ id:"big", rev:"rev-1", lines, landed, backlog }, prices, now };
}

// Legacy reference implementation of computeProjectStats (pre-Part-4 logic) for exact equivalence checks.
function legacyComputeProjectStats(p, opts = {}) {
  const pricing = require("../../packages/shared/work-pricing.js");
  const statsMod = require("../../apps/web/lines/stats.js");
  const { outcomeOf, tookMs, labelMs, median, FAILS } = require("../../packages/shared/work-times.js");
  const DAY = 86400000, RATED_ENOUGH = 5;
  const PERIODS = [["today", "Today", 1], ["7d", "7 days", 7], ["30d", "30 days", 30], ["all", "All", 0]];
  const LINE_KINDS = [
    ["working", "Working", "var(--c-run)"], ["waiting", "Needs you", "var(--amber-mark)"], ["ready", "Ready", "var(--c-ask)"],
    ["notes", "Notes only", "var(--line2)"], ["queued", "Not started", "var(--ink4, #b8bec8)"],
    ["done", "Finished", "var(--c-end)"], ["stopped", "Stopped", "var(--red)"], ["archived", "Archived", "#64748b"],
  ];
  const LINE_OF_STATUS = { working:"working", waiting:"waiting", ready:"ready", notes:"notes", "not-started":"queued", done:"done", stopped:"stopped", landed:"done", closed:"archived" };
  const OWN_SCORE = { good:4.5, bad:2 };
  const YOURS = new Set(["ask", "note", "canvas", "meeting", "merge", "deliver"]);
  const isWorkStep = s => s && !s.unsent && !YOURS.has(s.kind);
  const needsYou = l => !l.archived && (l.status === "waiting" || Boolean(l.asking));
  const titleOf = l => l.title || l.name || l.slug || "Line";
  const dayStart = ms => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const dayKey = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const round1 = n => n == null ? null : Math.round(n * 10) / 10;
  const orchScoreOf = value => { const n = Number(value); return value != null && value !== "" && n >= 1 && n <= 5 ? n : null; };
  const combinedScore = (o, r) => { const orch = orchScoreOf(o), own = OWN_SCORE[r] ?? null; return orch == null ? own : own == null ? orch : (orch + 2 * own) / 3; };
  const tokensOf = t => { if (!t || t.inputTokens == null) return null; const cache = t.cacheReadInputTokens || 0, newIn = Math.max(0, t.inputTokens - cache), out = t.outputTokens || 0; return { newIn, out, cache, used:newIn + out }; };
  const savingsOf = works => {
    const rows = works.map(w => w.cost).filter(Boolean);
    if (!rows.length) return null;
    const sum = (side, key) => rows.reduce((n, r) => n + (r[side]?.[key] || 0), 0);
    const share = (a, b) => b > 0 ? Math.round(1000 * (b - a) / b) / 10 : null;
    const fresh = sum("fresh", "tokensIn"), resumed = sum("resumed", "tokensIn");
    const priced = rows.every(r => r.fresh?.usd != null && r.resumed?.usd != null);
    return { works:rows.length, fewer:resumed - fresh, tokensPercent:share(fresh, resumed), costPercent:priced ? share(sum("fresh", "usd"), sum("resumed", "usd")) : share(sum("fresh", "cost"), sum("resumed", "cost")) };
  };
  const agentMeta = id => { const name = String(id || "Agent"); return { id, name:name[0].toUpperCase() + name.slice(1), mono:name.slice(0, 2), color:"#5b6472" }; };
  const lineKind = l => {
    if (l.status === "closed" || l.archived || l.closed) return "archived";
    if (l.status === "landed") return LINE_OF_STATUS.landed;
    if (needsYou(l)) return "waiting";
    if (LINE_OF_STATUS[l.status]) return LINE_OF_STATUS[l.status];
    return l.status === "paused" ? "stopped" : "working";
  };
  const sumOf = works => {
    const done = works.filter(w => w.outcome === "done").length, ended = works.filter(w => w.ended).length;
    const good = works.filter(w => w.rating === "good").length, bad = works.filter(w => w.rating === "bad").length;
    const orchScores = works.map(w => orchScoreOf(w.orchScore)).filter(n => n != null);
    const combined = works.map(w => combinedScore(w.orchScore, w.rating)).filter(n => n != null);
    const measured = works.filter(w => w.tokens);
    const priced = works.filter(work => work.estimatedCost != null);
    const used = measured.length ? measured.reduce((n, w) => n + w.tokens.used, 0) : null;
    const totalCost = priced.length ? priced.reduce((sum, work) => sum + work.estimatedCost, 0) : null;
    return {
      works:works.length, done, ended, failed:ended - done, good, bad, rated:good + bad,
      score:orchScores.length ? round1(orchScores.reduce((a, b) => a + b, 0) / orchScores.length) : null,
      scored:orchScores.length,
      rating:combined.length ? round1(combined.reduce((a, b) => a + b, 0) / combined.length) : null,
      combinedRated:combined.length,
      estimatedCost:totalCost, priced:priced.length,
      costPerWork:priced.length ? totalCost / priced.length : null,
      rateable:works.filter(w => w.canRate).length,
      finishedPct:ended ? Math.round(100 * done / ended) : null, goodPct:good + bad ? Math.round(100 * good / (good + bad)) : null,
      tokens:used, cache:measured.length ? measured.reduce((n, w) => n + w.tokens.cache, 0) : null,
      tokensPerWork:measured.length ? Math.round(used / measured.length) : null,
      perGood:used != null && good ? used / good : null,
      typicalMs:median(works.filter(w => w.ended && w.durMs > 0).map(w => w.durMs)),
      add:works.reduce((n, w) => n + (w.diff?.add || 0), 0), del:works.reduce((n, w) => n + (w.diff?.del || 0), 0),
      lines:new Set(works.map(w => w.lineId)).size,
      fails:Object.fromEntries(FAILS.map(k => [k, works.filter(w => w.outcome === k).length])),
    };
  };
  const now = opts.now || Date.now(), period = opts.period || "30d", agent = opts.agent || "all";
  const daysN = PERIODS.find(x => x[0] === period)?.[2] || 0;
  const since = daysN ? dayStart(now) - (daysN - 1) * DAY : 0;
  const all = [...(p.lines || []), ...(p.landed || []), ...(p.backlog || [])];
  const prices = opts.prices || [];
  const everyWork = [], live = [];
  for (const l of all) {
    const kind = lineKind(l);
    for (const s of l.stations || []) {
      if (!isWorkStep(s)) continue;
      const outcome = outcomeOf(s), id = String(s.agent || l.agent || "agent").replace(/^@/, "");
      if (outcome === "todo" && !s.startedAt) continue;
      const time = s.endedAt || s.startedAt || labelMs(s.when);
      const durMs = s.startedAt && s.endedAt > s.startedAt ? s.endedAt - s.startedAt : tookMs(s.took);
      const startup = s.tokens?.startup;
      const model = pricing.modelOf(s), effort = s.picked?.effort || s.selected?.effort || "";
      const isReview = s.kind === "review" || s.isReview;
      const w = {
        lineId:l.id, lineTitle:titleOf(l), lineKind:kind, stepId:s.id, label:String(s.label || "Work").replace(/^Work(?=$|\s+\d+$)/, "Run"),
        agent:id, savedAgent:s.savedAgent || "", model, effort,
        estimatedCost:pricing.estimate(s.tokens, pricing.priceFor(pricing.priceModelOf(s), prices)), outcome, ended:outcome === "done" || FAILS.includes(outcome),
        live:outcome === "active" || outcome === "wait", time, day:time ? dayKey(time) : "", durMs, tokens:tokensOf(s.tokens),
        cost:startup?.status === "compared" && startup.cost ? startup.cost : null, diff:s.diff || null,
        rating:!isReview && (s.rating === "good" || s.rating === "bad") ? s.rating : "", note:isReview ? "" : s.ratingNote || "", ratedAt:isReview ? 0 : labelMs(s.ratedAt),
        orchScore:isReview ? null : s.orchScore, orchNote:isReview ? "" : s.orchNote || "",
        canRate:!isReview && (s.state === "done" || s.state === "off"), carriedFrom:s.carriedFrom?.agent ? String(s.carriedFrom.agent).replace(/^@/, "") : "",
        now:s.now || "", why:s.why || "",
      };
      everyWork.push(w);
      if (w.live || (s.state === "error" && l.status === "stopped")) live.push({ ...w, status:outcome === "active" ? "working" : outcome === "wait" ? "waiting" : "failed" });
    }
    if (kind === "waiting" && !live.some(x => x.lineId === l.id)) {
      const last = [...(l.stations || [])].reverse().find(isWorkStep);
      live.push({ lineId:l.id, lineTitle:titleOf(l), stepId:last?.id || "", agent:String(last?.agent || l.agent || "agent").replace(/^@/, ""), status:"waiting", why:"" });
    }
  }
  const periodWorks = everyWork.filter(w => w.live || (since ? w.time >= since : true));
  const works = agent === "all" ? periodWorks : periodWorks.filter(w => w.agent === agent);
  works.sort((a, b) => b.time - a.time);
  const totals = sumOf(works);
  totals.saved = savingsOf(works);
  const agentIds = [...new Set(works.map(w => w.agent))];
  if (agent !== "all" && !agentIds.includes(agent)) agentIds.push(agent);
  const agents = agentIds.map(id => {
    const mine = works.filter(w => w.agent === id), sum = sumOf(mine);
    const models = [...new Set(mine.map(w => w.model || "Not recorded"))].map(m => ({ model:m, ...sumOf(mine.filter(w => (w.model || "Not recorded") === m)) })).sort((a, b) => b.works - a.works);
    return {
      id, name:agentMeta(id).name, color:agentMeta(id).color, ...sum, models,
      working:live.some(x => x.agent === id && x.status === "working"), waiting:live.some(x => x.agent === id && x.status === "waiting"),
      share:totals.works ? Math.round(100 * sum.works / totals.works) : 0,
      rescued:periodWorks.filter(w => w.agent === id && w.carriedFrom && w.carriedFrom !== id && w.outcome === "done").length,
      handedOff:periodWorks.filter(w => w.carriedFrom === id && w.agent !== id && w.outcome === "done").length,
    };
  });
  const enough = agents.filter(a => a.rated >= RATED_ENOUGH);
  const best = enough.length > 1 ? enough.reduce((a, b) => (b.goodPct > a.goodPct ? b : a)).id : "";
  const enoughGood = enough.filter(a => a.perGood != null);
  const least = enoughGood.length > 1 ? enoughGood.reduce((a, b) => (b.perGood < a.perGood ? b : a)).id : "";
  const groups = new Map();
  for (const w of works) {
    const key = JSON.stringify([w.agent, (w.model || "").toLowerCase(), w.effort || ""]);
    if (!groups.has(key)) groups.set(key, { key, runner:w.agent, name:agentMeta(w.agent).name, model:w.model || "", effort:w.effort || "", items:[] });
    groups.get(key).items.push(w);
  }
  const agentModels = [...groups.values()].map(g => ({ key:g.key, runner:g.runner, name:g.name, model:g.model, effort:g.effort, running:g.items.filter(w => w.live).length, ...sumOf(g.items) })).sort((a, b) => b.works - a.works || a.name.localeCompare(b.name));
  const workLines = new Set(works.map(w => w.lineId));
  const lines = all.filter(l => workLines.has(l.id) || (agent === "all" && (!since || (l.lastActivityAt || l.updatedAt || labelMs(l.started)) >= since))).map(l => {
    const mine = works.filter(w => w.lineId === l.id);
    return { id:l.id, title:titleOf(l), kind:lineKind(l), works:mine.slice().sort((a, b) => a.time - b.time), issues:mine.filter(w => FAILS.includes(w.outcome) || w.rating === "bad").length, tokens:mine.reduce((n, w) => n + (w.tokens?.used || 0), 0) };
  });
  const breakdown = LINE_KINDS.map(([k, label, color]) => ({ kind:k, label, color, count:lines.filter(l => l.kind === k).length })).filter(x => x.count);
  const models = [...new Set(works.map(w => w.model || "Not recorded"))].map(m => {
    const mine = works.filter(w => (w.model || "Not recorded") === m), by = {};
    for (const w of mine) by[w.agent] = (by[w.agent] || 0) + 1;
    return { model:m, agent:Object.entries(by).sort((a, b) => b[1] - a[1])[0][0], ...sumOf(mine) };
  }).sort((a, b) => b.works - a.works);
  const toRate = works.filter(w => w.canRate && !w.rating);
  const openLines = lines.filter(l => ["working", "waiting", "ready"].includes(l.kind)).length;
  return { totals, agents, agentModels, best, least, lines, breakdown, models, toRate, openLines };
}

test("1. computeProjectStats O(W) matches exact legacy counts on 1,500-Line / 6,000-Work dataset, scales linearly, and hits WeakMap cache", () => {
  const { computeProjectStats } = require("../../apps/web/lines/stats.js");
  const { p, prices, now } = buildLargeDataset(1500, 4);
  const cpuMsOf = fn => {
    const u0 = process.cpuUsage();
    const res = fn();
    const du = process.cpuUsage(u0);
    return { res, cpuMs: (du.user + du.system) / 1000 };
  };
  const { res: legacy, cpuMs: legacyCpuMs } = cpuMsOf(() => legacyComputeProjectStats(p, { period:"30d", agent:"all", prices, now }));

  // Warm V8 compilation on a 2-line sample so JIT time isn't conflated with O(W) runtime.
  computeProjectStats({ id:"_warm", rev:"0", lines:p.lines.slice(0, 2) }, { period:"30d", agent:"all", prices, now });

  const { res: fast, cpuMs } = cpuMsOf(() => computeProjectStats(p, { period:"30d", agent:"all", prices, now }));

  assert.ok(cpuMs < 250, `expected computeProjectStats cold <250ms CPU on 1,500 lines / 6,000 works, got ${cpuMs.toFixed(2)}ms (legacy ${legacyCpuMs.toFixed(2)}ms)`);
  // The two ways against each other, on a project large enough that going through every Work for each Line is most of the old
  // way's time, and each at its best of three: one slow moment of the computer says nothing about either.
  // A copy of the project is a new key, so each run is worked out and not taken from the cache.
  const large = buildLargeDataset(6000, 4);
  const bestOf = compute => Math.min(...[1, 2, 3].map(() => { const again = { ...large.p }; return cpuMsOf(() => compute(again, { period:"30d", agent:"all", prices:large.prices, now:large.now })).cpuMs; }));
  const fastBest = bestOf(computeProjectStats), legacyBest = bestOf(legacyComputeProjectStats);
  assert.ok(fastBest < legacyBest * 0.5, `expected O(W) computeProjectStats (${fastBest.toFixed(2)}ms CPU) to be >2x faster than O(L*W) legacy (${legacyBest.toFixed(2)}ms CPU)`);
  assert.deepEqual(fast.totals, legacy.totals);
  assert.deepEqual(fast.agents, legacy.agents);
  assert.deepEqual(fast.agentModels, legacy.agentModels);
  assert.equal(fast.best, legacy.best);
  assert.equal(fast.least, legacy.least);
  assert.deepEqual(fast.lines, legacy.lines);
  assert.deepEqual(fast.breakdown, legacy.breakdown);
  assert.deepEqual(fast.models, legacy.models);
  assert.deepEqual(fast.toRate, legacy.toRate);
  assert.equal(fast.openLines, legacy.openLines);

  // WeakMap memoization: identical object reference on repeat call with same inputs, <10ms warm CPU hit.
  const { res: cached, cpuMs: warmCpuMs } = cpuMsOf(() => computeProjectStats(p, { period:"30d", agent:"all", prices, now }));
  assert.equal(cached, fast, "repeat call with same (p, period, agent, prices, day) must return WeakMap-cached result");
  assert.ok(warmCpuMs < 10, `expected WeakMap cache hit <10ms CPU, got ${warmCpuMs.toFixed(3)}ms`);

  // Different agent or period computes a distinct entry and still matches legacy.
  const claudeOnly = computeProjectStats(p, { period:"30d", agent:"claude", prices, now });
  assert.notEqual(claudeOnly, fast);
  assert.deepEqual(claudeOnly.totals, legacyComputeProjectStats(p, { period:"30d", agent:"claude", prices, now }).totals);
});

// ---------- Harness for Statistics + Orchestrator tests ----------
function statsHarness({ hosted = false, projectState = null } = {}) {
  const { document, window } = parseHTML('<html><body><div id="view"></div></body></html>');
  const requests = [], needsCalls = [], loadStateCalls = [];
  let curProject = projectState || { id:"p1", name:"Demo", rev:"rev-1", partial:"light", parts:[], lines:[], landed:[], backlog:[] };
  const c = vm.createContext({
    document, window, console, ACT:{}, HOSTED:hosted,
    S:{ cur:curProject.id, route:{ view:"stats" }, comp:{}, presets:{ presets:[] }, noStatsApi:false },
    $:(s, r = document) => r.querySelector(s),
    $$:(s, r = document) => [...r.querySelectorAll(s)],
    esc, ic:() => "", av:id => `<span>${id}</span>`,
    agentInfo:id => ({ id, name:id[0].toUpperCase() + id.slice(1), mono:id.slice(0, 2), color:"#336699" }),
    allLines:p => [...(p.lines || []), ...(p.landed || []), ...(p.backlog || [])],
    lineById:(p, id) => [...(p.lines || []), ...(p.landed || []), ...(p.backlog || [])].find(l => l.id === id) || null,
    shownState:() => "done", STATE_TEXT:{ done:"Finished", working:"Working" }, plainOut:String,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    project:() => curProject,
    pathFor:id => `/projects/${id}`,
    can:() => !hosted,
    previewBoxImage() {},
    boxKey:id => id || "default",
    comp:() => ({ text:"", files:[], flags:{} }),
    toast() {},
    go() {},
    openMenu() {},
    queueMicrotask:fn => fn(),
    setTimeout:() => 1,
    clearTimeout() {},
    addEventListener() {},
    localStorage:{ getItem:() => null, setItem() {}, removeItem() {}, length:0, key:() => null },
    sessionStorage:{ getItem:() => null, setItem() {}, removeItem() {} },
    crypto:require("node:crypto").webcrypto,
    readNeeds:(p, needs) => {
      needsCalls.push({ id:p.id, needs });
      return Promise.resolve(true);
    },
    loadState:(id, opts) => {
      loadStateCalls.push({ id, opts });
      return Promise.resolve(true);
    },
    api:(url, opts = {}) => {
      const d = deferred();
      requests.push({ url, opts, ...d });
      return d.promise;
    },
  });
  for (const file of ["work-pricing.js", "work-times.js", "stats.js"]) {
    vm.runInContext(readLineFile(file), c, { filename:file });
  }
  Object.assign(c, {
    WORK_PRICING:window.WORK_PRICING,
    computeProjectStats:window.computeProjectStats,
    statsHTML:window.statsHTML,
    statsInnerHTML:window.statsInnerHTML,
    statsRateSlotHTML:window.statsRateSlotHTML,
    refreshStats:window.refreshStats,
    periodDays:window.periodDays,
    STATS_STATE:window.STATS_STATE,
    SERVER_STATS:window.SERVER_STATS,
    loadServerStats:window.loadServerStats,
    agentShareHTML:window.agentShareHTML,
    projectAgentShareHTML:window.projectAgentShareHTML,
  });
  vm.runInContext(readLineFile("orchestrator.js"), c, { filename:"orchestrator.js" });
  return {
    c, document, window, requests, needsCalls, loadStateCalls,
    run:code => vm.runInContext(code, c),
    setProject(p) { curProject = p; },
    getProject() { return curProject; },
  };
}

test("2. Statistics consumes GET /statistics without parts=stats or parts=tokens, falls back on 404, and orchestrator guards ORCH.stats & loadState", async () => {
  const h = statsHarness();
  const p = h.getProject();

  // Render Statistics page on a partial project lacking 'stats' and 'tokens'.
  h.document.querySelector("#view").innerHTML = h.c.statsHTML(p);
  const statsReqs = h.requests.filter(r => r.url.includes("/statistics"));
  assert.equal(statsReqs.length, 1, "local Statistics must fetch GET /statistics");
  assert.match(statsReqs[0].url, /^\/projects\/p1\/statistics\?period=30d&agent=all/);
  assert.equal(h.needsCalls.length, 0, "must not request parts=stats or parts=tokens on Statistics open");

  // Resolve /statistics with server pre-aggregated payload (no full works/lines arrays).
  const now = Date.UTC(2026, 11, 11, 12, 0, 0);
  statsReqs[0].resolve({
    rev:"rev-1",
    period:"30d",
    agent:"all",
    since:now - 29 * 86400000,
    totals:{ works:42, done:40, ended:42, failed:2, good:12, bad:1, rated:13, score:4.6, scored:20, rating:4.7, combinedRated:25, estimatedCost:null, priced:0, costPerWork:null, rateable:5, finishedPct:95, goodPct:92, tokens:120000, cache:50000, tokensPerWork:2857, perGood:10000, typicalMs:180000, add:100, del:20, lines:14, fails:{ error:2, limit:0, stopped:0, discarded:0 }, saved:null },
    now:[],
    agents:[{ id:"claude", name:"Claude", color:"#9a3412", works:42, share:100, rating:4.7, models:[] }],
    agentModels:[{ key:'["claude","opus",""]', runner:"claude", name:"Claude", model:"opus", effort:"", works:42, running:0, rating:4.7, typicalMs:180000, tokensPerWork:2857 }],
    best:"", least:"",
    breakdown:[{ kind:"done", label:"Finished", color:"var(--c-end)", count:14 }],
    models:[],
    why:[],
    toRate:[{ lineId:"l1", lineTitle:"Alpha", stepId:"work-1", label:"Work 1", agent:"claude", time:now - 1000, canRate:true, rating:"" }],
    toRateTotal:1,
    days:[{ key:"2026-12-11", ms:now, ago:0, byAgent:{ claude:42 } }],
    agentChoices:["claude"],
    openLines:2,
    lineCount:14,
    hasAnyRatings:true,
  });
  await flush();

  const bodyText = h.document.querySelector("#statsBody").textContent;
  assert.match(bodyText, /42/, "totals Works count rendered from /statistics");
  assert.match(bodyText, /14 Tasks/, "lineCount rendered from /statistics without lines array");
  assert.match(h.document.querySelector("#statsRate").textContent, /Alpha · Run 1/, "toRate rendered from /statistics");

  // Repeat refresh with same (p.id, p.rev, period, agent) hits SERVER_STATS cache -> zero extra /statistics fetches.
  const beforeCount = h.requests.filter(r => r.url.includes("/statistics")).length;
  h.c.refreshStats();
  assert.equal(h.requests.filter(r => r.url.includes("/statistics")).length, beforeCount, "SERVER_STATS cache must prevent duplicate /statistics fetch");

  // Orchestrator stats guard: initial load fetches /orchestrator/stats, telemetry tick (unchanged rev/kind/days) does not refetch or redraw #statsRecord.
  h.c.refreshStatsPrices(p, true);
  const orchReqs = () => h.requests.filter(r => r.url.includes("/orchestrator/stats"));
  assert.equal(orchReqs().length, 1);
  orchReqs()[0].resolve({ rows:[{ agent:"Claude", runner:"claude", kind:"build", works:10, score:4.5, rating:4.6 }], ratings:[], models:[] });
  await flush();
  const recordEl = h.document.querySelector("#statsRecord");
  const marker = h.document.createElement("span");
  marker.id = "telemetry-sentinel";
  recordEl.appendChild(marker);
  // Clear throttle timestamp so only the (p.id, p.rev, kind, days) guard prevents refetching.
  h.run("ORCH.last = 0");
  h.c.refreshStatsPrices(p, false);
  await flush();
  assert.equal(orchReqs().length, 1, "telemetry tick with unchanged (id, rev, kind, days) must not re-query /orchestrator/stats");
  assert.ok(recordEl.querySelector("#telemetry-sentinel"), "telemetry tick must not redraw #statsRecord");

  // Changing rev triggers a fresh /orchestrator/stats query.
  const p2 = { ...p, rev:"rev-2" };
  h.setProject(p2);
  h.run("ORCH.last = 0");
  h.c.refreshStatsPrices(p2, false);
  assert.equal(orchReqs().length, 2, "changed rev must re-query /orchestrator/stats");
  orchReqs()[1].resolve({ rows:[], ratings:[], models:[] });
  await flush();

  // ACT['orch-start-saved'] uses non-forced loadState(p.id) (no { force: true }).
  const btn = h.document.createElement("button");
  btn.dataset.line = "demo-line";
  btn.dataset.step = "ask-1";
  btn.dataset.preset = "auto";
  const startPromise = h.c.ACT["orch-start-saved"](btn);
  const runReq = h.requests.find(r => r.url.includes("/run-unsent"));
  assert.ok(runReq);
  runReq.resolve({ ok:true, auto:{ agent:"Claude", kind:"build" } });
  await flush();
  // Resolve the follow-up loadOrchestrator(p, true) call inside orch-start-saved.
  const followOrch = h.requests.at(-1);
  if (followOrch && followOrch !== runReq) followOrch.resolve({ rows:[], ratings:[], models:[] });
  await startPromise;
  assert.equal(h.loadStateCalls.length, 1);
  assert.equal(h.loadStateCalls[0].id, "p1");
  assert.equal(Boolean(h.loadStateCalls[0].opts?.force), false, "orch-start-saved must not pass { force: true } to loadState");

  // 404 fallback on /statistics -> sets S.noStatsApi = true and calls readNeeds(p, { parts: ['stats'] }), never 'tokens'.
  const h404 = statsHarness();
  const p404 = h404.getProject();
  h404.document.querySelector("#view").innerHTML = h404.c.statsHTML(p404);
  const req404 = h404.requests.find(r => r.url.includes("/statistics"));
  assert.ok(req404);
  req404.reject(Object.assign(new Error("Not found"), { status:404 }));
  await flush();
  assert.equal(h404.c.S.noStatsApi, true, "404 must set S.noStatsApi = true");
  assert.equal(h404.needsCalls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(h404.needsCalls[0].needs)), { parts:["stats"] }, "404 fallback must request parts:['stats'] and never 'tokens'");

  // HOSTED must never call /statistics.
  const hCloud = statsHarness({ hosted:true });
  hCloud.document.querySelector("#view").innerHTML = hCloud.c.statsHTML(hCloud.getProject());
  assert.equal(hCloud.requests.filter(r => r.url.includes("/statistics")).length, 0, "HOSTED must not call /statistics");
});

// ---------- Harness for Canvases & Files (/shelf + deferred iframes + flItems.cache) ----------
function filesHarness({ hosted = false, projectState = null, fakeTimers = false, withIO = true } = {}) {
  const { document, window } = parseHTML('<html><body><div id="view"></div><div id="lightbox" hidden></div></body></html>');
  const requests = [], needsCalls = [], timers = [], ioInstances = [];
  let timerId = 0;
  let curProject = projectState || { id:"p1", name:"Demo", rev:"rev-1", partial:"light", parts:[], lines:[], landed:[], backlog:[], files:[], pictures:[], artifacts:[], favoriteFiles:[] };

  class MockIntersectionObserver {
    constructor(cb) {
      this.cb = cb;
      this.observed = new Set();
      ioInstances.push(this);
    }
    observe(el) { this.observed.add(el); }
    unobserve(el) { this.observed.delete(el); }
    disconnect() { this.observed.clear(); }
    takeRecords() { return []; }
    trigger(entries) { this.cb(entries, this); }
  }
  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  const c = vm.createContext({
    document, window, console, ACT:{}, ICONS:{}, HOSTED:hosted,
    S:{ cur:curProject.id, route:{ view:"files" }, noShelfApi:false, cvGroup:"" },
    $:(s, r = document) => r.querySelector(s),
    $$:(s, r = document) => [...r.querySelectorAll(s)],
    esc, ic:name => `<i data-ic="${name}"></i>`,
    FILE_ICON:() => "file",
    agentInfo:id => ({ id, name:id, mono:id.slice(0, 2), color:"#336699" }),
    project:() => curProject,
    pathFor:id => `/projects/${id}`,
    fileUrl:(p, f) => `/api/lines/projects/${p.id}/file?path=${encodeURIComponent(f)}`,
    assetUrl:(p, f) => `/api/lines/projects/${p.id}/file?path=${encodeURIComponent(f)}`,
    shortWhen:() => "Today",
    can:() => !hosted,
    fvBackTo:() => null,
    fvPendingTry() {},
    fvRefresh() {},
    fvShown:() => false,
    fvOpen() {},
    lbFavRefresh() {},
    toast() {},
    go() {},
    openMenu() {},
    CSS:{ escape:s => String(s).replace(/"/g, '\\"') },
    requestAnimationFrame:fn => fn(),
    addEventListener() {},
    ...(withIO ? { IntersectionObserver:MockIntersectionObserver, ResizeObserver:MockResizeObserver } : {}),
    ...(fakeTimers ? {
      setTimeout:(fn, ms) => { const id = ++timerId; timers.push({ id, fn, ms, cleared:false }); return id; },
      clearTimeout:id => { const t = timers.find(x => x.id === id); if (t) t.cleared = true; },
    } : { setTimeout, clearTimeout }),
    readNeeds:(p, needs) => {
      needsCalls.push({ id:p.id, needs });
      return Promise.resolve(true);
    },
    api:(url, opts = {}) => {
      const d = deferred();
      requests.push({ url, opts, ...d });
      return d.promise;
    },
  });
  vm.runInContext(readLineFile("files.js"), c, { filename:"files.js" });
  return {
    c, document, window, requests, needsCalls, timers, ioInstances,
    run:code => vm.runInContext(code, c),
    setProject(p) { curProject = p; },
    getProject() { return curProject; },
    runPendingTimers(minMs = 0) {
      for (const t of [...timers]) {
        if (!t.cleared && t.ms >= minMs) { t.cleared = true; t.fn(); }
      }
    },
  };
}

function makeShelfItems(start, count, extra = {}) {
  return Array.from({ length:count }, (_, i) => {
    const idx = start + i;
    return {
      key:`files/l1/item-${idx}.png`,
      path:`files/l1/item-${idx}.png`,
      kind:"picture",
      title:`Item ${idx}`,
      pic:`files/l1/item-${idx}.png`,
      by:"claude",
      line:"l1",
      lineTitle:"Line One",
      step:"work-1",
      mtime:1700000000000 - idx * 1000,
      size:2048,
      usage:"active",
      ...extra,
    };
  });
}

test("3. Canvases & Files consumes paginated GET /shelf?limit=120, appends on Show more, debounces search, falls back on 404, and queues visible page previews cleanly", async () => {
  const h = filesHarness({ fakeTimers:true });
  const p = h.getProject();

  h.document.querySelector("#view").innerHTML = h.c.canvasesHTML(p);
  assert.equal(h.requests.length, 1, "must fetch GET /shelf on open");
  assert.match(h.requests[0].url, /^\/projects\/p1\/shelf\?/);
  assert.match(h.requests[0].url, /offset=0/);
  assert.match(h.requests[0].url, /limit=120/);

  // Include 3 HTML/page cards plus regular items on page 1.
  const pageCards = [0, 1, 2].map(i => ({
    key:`files/l1/proto-${i}.html`,
    path:`files/l1/proto-${i}.html`,
    kind:"page",
    title:`Proto ${i}`,
    pic:"",
    by:"claude",
    line:"l1",
    lineTitle:"Line One",
    mtime:1700000090000 - i * 1000,
    size:1024,
    usage:"active",
  }));
  const page1 = [...pageCards, ...makeShelfItems(0, 117)];
  h.requests[0].resolve({
    rev:"rev-1",
    total:250,
    shownTotal:250,
    shownBytes:512000,
    counts:{ all:250, page:3, picture:247 },
    hasFavorites:false,
    canvasGroups:[],
    offset:0,
    limit:120,
    hasMore:true,
    items:page1,
  });
  await flush();

  assert.equal(h.run("flCount(project())"), 250, "flCount must reflect server shelf total");
  assert.equal(h.document.querySelectorAll("#flBody .fl-card").length, 120, "page 1 renders 120 cards");
  assert.ok(h.document.querySelector('#flBody [data-act="file-more"]'), "Show more button present when hasMore is true");
  assert.equal(h.run('flByKey("files/l1/proto-0.html")?.title'), "Proto 0", "flByKey resolves loaded shelf items");
  assert.equal(h.run('flItems(project()).find(it => it.key === "files/l1/proto-0.html")?.title'), "Proto 0", "flItems exposes shelf items for files-view.js on partial state");
  assert.equal(h.run("flShown(project()).length"), 120, "flShown exposes current shelf page items for files-view.js navigation");
  assert.match(h.document.querySelector("#flToolbar").textContent, /All 250/);
  assert.match(h.document.querySelector("#flToolbar").textContent, /Pages and prototypes 3/);

  // Visible page cards queue sandboxed iframes cleanly without requiring hover: zero before intersection,
  // throttled to FL_PREVIEW_LOAD_LIMIT = 2 concurrent loads, all visible cards stay mounted once loaded,
  // and offscreen cards tear down their iframes cleanly.
  const previews = [...h.document.querySelectorAll("#flBody .fl-page-preview")];
  assert.equal(previews.length, 3);
  assert.equal(h.document.querySelectorAll("#flBody iframe").length, 0, "must not mount <iframe sandbox> before entering viewport");
  const previewIO = h.ioInstances.find(io => previews.some(el => io.observed.has(el)));
  assert.ok(previewIO, "IntersectionObserver observes page preview placeholders");
  previewIO.trigger(previews.map(target => ({ target, isIntersecting:true })));
  h.runPendingTimers();
  assert.equal(h.document.querySelectorAll("#flBody iframe").length, 2, "concurrent in-flight loads throttled to FL_PREVIEW_LOAD_LIMIT = 2");
  assert.equal(previews[0].querySelector("iframe")?.getAttribute("sandbox"), "allow-scripts");
  assert.equal(previews[1].querySelector("iframe")?.getAttribute("sandbox"), "allow-scripts");

  // Once the first batch finishes loading, the 3rd visible card loads and all 3 stay mounted and ready.
  previews[0].querySelector("iframe").dispatchEvent(new h.window.Event("load"));
  previews[1].querySelector("iframe").dispatchEvent(new h.window.Event("load"));
  h.runPendingTimers();
  assert.equal(h.document.querySelectorAll("#flBody iframe").length, 3, "all visible cards load without evicting earlier previews");
  assert.equal(previews[2].querySelector("iframe")?.getAttribute("sandbox"), "allow-scripts");
  previews[2].querySelector("iframe").dispatchEvent(new h.window.Event("load"));
  for (const el of previews) {
    assert.ok(el.querySelector("iframe")?.classList.contains("is-ready"), "visible preview remains ready");
  }

  // Hovering cards does not evict or hide any loaded preview.
  const cards = previews.map(el => el.closest(".fl-card"));
  cards[0].dispatchEvent(new h.window.Event("pointerenter", { bubbles:false }));
  cards[2].dispatchEvent(new h.window.Event("pointerenter", { bubbles:false }));
  h.runPendingTimers();
  assert.equal(h.document.querySelectorAll("#flBody iframe").length, 3, "hovering does not evict loaded visible previews");

  // Scrolling card 2 out of view tears down its iframe cleanly, and scrolling back remounts it.
  previewIO.trigger([{ target:previews[2], isIntersecting:false }]);
  assert.equal(previews[2].querySelector("iframe"), null, "scrolling out tears down iframe cleanly");
  previewIO.trigger([{ target:previews[2], isIntersecting:true }]);
  h.runPendingTimers();
  assert.equal(previews[2].querySelector("iframe")?.getAttribute("sandbox"), "allow-scripts", "scrolling back in remounts sandboxed iframe");
  previews[2].querySelector("iframe").dispatchEvent(new h.window.Event("load"));
  previewIO.trigger([{ target:previews[2], isIntersecting:false }]);
  assert.equal(previews[2].querySelector("iframe"), null);

  // Clicking Show more fetches offset=120 and appends page 2 while preserving page 1 DOM node identity.
  const firstCardBefore = h.document.querySelector("#flBody .fl-card");
  h.c.ACT["file-more"]();
  assert.equal(h.requests.length, 2);
  assert.match(h.requests[1].url, /offset=120/);
  assert.match(h.requests[1].url, /limit=120/);
  h.requests[1].resolve({
    rev:"rev-1",
    total:250,
    shownTotal:250,
    shownBytes:512000,
    counts:{ all:250, page:3, picture:247 },
    hasFavorites:false,
    canvasGroups:[],
    offset:120,
    limit:120,
    hasMore:false,
    items:makeShelfItems(117, 130),
  });
  await flush();
  assert.equal(h.document.querySelectorAll("#flBody .fl-card").length, 250, "Show more appends page 2 items");
  assert.equal(h.document.querySelector("#flBody .fl-card"), firstCardBefore, "page 1 DOM nodes preserved");
  assert.equal(h.document.querySelector('#flBody [data-act="file-more"]'), null, "Show more removed when hasMore is false");

  // Search debounce (150ms): rapid typing fires only ONE /shelf request after 150ms.
  const searchInput = h.document.querySelector("#flQ");
  const reqCountBeforeSearch = h.requests.length;
  searchInput.value = "pr";
  searchInput.dispatchEvent(new h.window.Event("input", { bubbles:true }));
  searchInput.value = "proto";
  searchInput.dispatchEvent(new h.window.Event("input", { bubbles:true }));
  assert.equal(h.requests.length, reqCountBeforeSearch, "search must be debounced (no immediate request)");
  const searchTimer = h.timers.filter(t => !t.cleared && t.ms === 150);
  assert.equal(searchTimer.length, 1, "exactly one active 150ms debounce timer");
  searchTimer[0].fn();
  assert.equal(h.requests.length, reqCountBeforeSearch + 1);
  assert.match(h.requests.at(-1).url, /q=proto/);

  // by=kind renders server sections cleanly.
  h.c.S.fl.q = "";
  h.c.S.fl.by = "kind";
  const kindLoad = h.c.flLoadShelf(p, { reset:true });
  assert.match(h.requests.at(-1).url, /by=kind/);
  h.requests.at(-1).resolve({
    rev:"rev-1",
    total:5,
    shownTotal:5,
    shownBytes:4096,
    counts:{ all:5, page:2, picture:3 },
    hasFavorites:false,
    canvasGroups:[],
    offset:0,
    limit:120,
    hasMore:false,
    items:[...pageCards.slice(0, 2), ...makeShelfItems(0, 3)],
    sections:[
      { group:"page", label:"Pages and prototypes", totalCount:2, itemCount:2, items:pageCards.slice(0, 2) },
      { group:"picture", label:"Pictures", totalCount:3, itemCount:3, items:makeShelfItems(0, 3) },
    ],
  });
  await kindLoad;
  await flush();
  const secGroups = [...h.document.querySelectorAll("#flBody .fl-sec")].map(el => el.dataset.group);
  assert.deepEqual(secGroups, ["page", "picture"], "by=kind must render server sections");

  // 404 fallback on /shelf -> sets S.noShelfApi = true and calls readNeeds(p, { parts: ['files'] }).
  const h404 = filesHarness();
  const p404 = h404.getProject();
  h404.document.querySelector("#view").innerHTML = h404.c.canvasesHTML(p404);
  assert.equal(h404.requests.length, 1);
  h404.requests[0].reject(Object.assign(new Error("Not found"), { status:404 }));
  await flush();
  assert.equal(h404.c.S.noShelfApi, true, "404 must set S.noShelfApi = true");
  assert.equal(h404.needsCalls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(h404.needsCalls[0].needs)), { parts:["files"] });

  // HOSTED must never call /shelf.
  const hCloud = filesHarness({ hosted:true });
  hCloud.document.querySelector("#view").innerHTML = hCloud.c.canvasesHTML(hCloud.getProject());
  assert.equal(hCloud.requests.length, 0, "HOSTED must not call /shelf");
});

test("4. flRedraw keeps flItems.cache intact when p and p.files reference are unchanged", () => {
  const files = [
    { path:"files/a/one.png", kind:"picture", title:"One", by:"you", line:"a", mtime:200, size:100, usage:"active" },
    { path:"files/a/two.md", kind:"document", title:"Two", by:"claude", line:"a", mtime:100, size:50, usage:"active" },
  ];
  const p = { id:"p1", name:"Demo", rev:"rev-1", lines:[], landed:[], backlog:[], files, pictures:[], artifacts:[], favoriteFiles:[] };
  // Use HOSTED=true so client flItems path is exercised directly.
  const h = filesHarness({ hosted:true, projectState:p });
  h.document.querySelector("#view").innerHTML = h.c.canvasesHTML(p);

  const itemsBefore = h.c.flItems(p);
  const cacheBefore = h.c.flItems.cache;
  assert.ok(cacheBefore && cacheBefore.p === p);

  // Redraw with unchanged p and p.files reference -> flItems.cache must stay intact.
  h.c.flRedraw();
  assert.equal(h.c.flItems.cache, cacheBefore, "flRedraw must preserve flItems.cache when p and p.files are unchanged");
  assert.equal(h.c.flItems(p), itemsBefore, "flItems(p) must return exact cached array");

  // Also works when called as flRedraw(p).
  h.c.flRedraw(p);
  assert.equal(h.c.flItems.cache, cacheBefore, "flRedraw(p) must preserve flItems.cache when p and p.files are unchanged");

  // Replacing p.files invalidates the cache.
  p.files = [...files, { path:"files/a/three.md", kind:"document", title:"Three", by:"you", line:"a", mtime:300, size:60, usage:"active" }];
  h.c.flRedraw();
  assert.equal(h.c.flItems(p).length, 3, "replacing p.files must refresh flItems.cache");
  assert.notEqual(h.c.flItems(p), itemsBefore);
});

// ---------- P1 review fix tests (5–10) ----------
test("5. [P1 #4] Canvases & Files thumbnails and lightbox viewer render valid /file?path=...&v=... URLs when p.files is absent", async () => {
  const { document, window } = parseHTML('<html><body><div id="view"></div><div id="lightbox" hidden></div></body></html>');
  const requests = [], assetCalls = [];
  const p = { id:"bigproj", name:"Big", rev:"rev-1", partial:"light", parts:[], lines:[], landed:[], backlog:[], pictures:[], artifacts:[], favoriteFiles:[] };
  // p.files is intentionally omitted (large >600-file project): legacy assetUrl returns ''.
  const c = vm.createContext({
    document, window, console, ACT:{}, ICONS:{}, HOSTED:false, EMBED:false,
    location:{ hash:"#files" }, navigationTransition:0,
    S:{ cur:p.id, route:{ view:"files" }, noShelfApi:false, cvGroup:"", shelfRev:{} },
    $:(s, r = document) => r.querySelector(s),
    $$:(s, r = document) => [...r.querySelectorAll(s)],
    esc, ic:name => `<i data-ic="${name}"></i>`,
    FILE_ICON:() => "file",
    agentInfo:id => ({ id, name:id, mono:id.slice(0, 2), color:"#336699" }),
    project:() => p,
    pathFor:id => `/projects/${id}`,
    apiUrl:rel => `/api/lines${rel}`,
    fileUrl:(proj, f) => `/api/lines/projects/${proj.id}/file?path=${encodeURIComponent(f)}`,
    assetUrl:(proj, src, mtime) => { assetCalls.push({ src, mtime }); return ""; },
    shortWhen:() => "Today",
    can:() => true,
    closeMenu() {},
    closeLightbox() { document.querySelector("#lightbox").hidden = true; },
    wireImagePreview() {},
    lbFavRefresh() {},
    toast() {},
    go() {},
    openMenu() {},
    CSS:{ escape:s => String(s).replace(/"/g, '\\"') },
    requestAnimationFrame:fn => fn(),
    addEventListener() {},
    setTimeout, clearTimeout,
    sessionStorage:{ getItem:() => null, setItem() {}, removeItem() {} },
    api:url => { const d = deferred(); requests.push({ url, ...d }); return d.promise; },
  });
  vm.runInContext(readLineFile("files.js"), c, { filename:"files.js" });
  vm.runInContext(readLineFile("files-view.js"), c, { filename:"files-view.js" });

  document.querySelector("#view").innerHTML = c.canvasesHTML(p);
  assert.equal(requests.length, 1);
  requests[0].resolve({
    rev:"rev-1",
    total:2,
    shownTotal:2,
    shownBytes:8192,
    counts:{ all:2, picture:2 },
    hasFavorites:false,
    canvasGroups:[],
    offset:0,
    limit:120,
    hasMore:false,
    items:[
      { key:"files/l1/shot.png", path:"files/l1/shot.png", kind:"picture", title:"Shot", pic:"files/l1/shot.png", by:"claude", line:"l1", lineTitle:"L1", mtime:1700001234567, size:4096, usage:"active" },
      { key:"files/l1/canvas.canvas", path:"files/l1/canvas.canvas", kind:"canvas", title:"Board", pic:"files/l1/board.png", picMtime:1700009999000, canvas:{ path:"files/l1/board.png", source:"files/l1/canvas.canvas", hasPicture:true }, by:"you", line:"l1", lineTitle:"L1", mtime:1700001000000, size:4096, usage:"active" },
    ],
  });
  await flush();

  const imgs = [...document.querySelectorAll("#flBody .fl-card img")];
  assert.equal(imgs.length, 2, "both picture and canvas cards must render <img> thumbnails when p.files is absent");
  assert.equal(imgs[0].getAttribute("src"), "/api/lines/projects/bigproj/file?path=files%2Fl1%2Fshot.png&v=1700001234567&w=640");
  assert.equal(imgs[1].getAttribute("src"), "/api/lines/projects/bigproj/file?path=files%2Fl1%2Fboard.png&v=1700009999000&w=640");
  assert.ok(assetCalls.some(call => call.src === "files/l1/shot.png" && call.mtime === 1700001234567), "assetUrl must receive item mtime");
  assert.ok(assetCalls.some(call => call.src === "files/l1/board.png" && call.mtime === 1700009999000), "assetUrl must prefer picMtime");

  // Unsafe paths must never produce a fallback URL.
  assert.equal(c.flPicUrl(p, { pic:"../secret.png", mtime:100 }), "");
  assert.equal(c.flPicUrl(p, { pic:"https://evil.example/a.png", mtime:100 }), "");
  assert.equal(c.flPicUrl(p, { pic:"/etc/passwd", mtime:100 }), "");

  // Lightbox viewer renders full image URL cleanly even when p.files is absent.
  c.fvOpen(p, "files/l1/shot.png");
  const viewerImg = document.querySelector("#lightbox .fv-view img");
  assert.ok(viewerImg, "lightbox viewer must render <img> when p.files is absent");
  assert.equal(viewerImg.getAttribute("src"), "/api/lines/projects/bigproj/file?path=files%2Fl1%2Fshot.png&v=1700001234567");
});

test("6. [P1 #5] Rev/shelfRev refresh preserves list, loaded count & scroll, flOnShelfRevChange revalidates same:true, stale Show more is ignored, and search cache hit repaints", async () => {
  const h = filesHarness({ fakeTimers:true });
  h.c.S.shelfRev = { p1:"s1" };
  const p = h.getProject();
  const view = h.document.querySelector("#view");
  view.innerHTML = h.c.canvasesHTML(p);

  // Build 712 items loaded across pages (simulated initial + Show more up to 712).
  h.requests[0].resolve({
    rev:"rev-1", total:2002, shownTotal:2002, shownBytes:4100096,
    counts:{ all:2002, picture:2002 }, hasFavorites:false, canvasGroups:[],
    offset:0, limit:120, hasMore:true, items:makeShelfItems(0, 120),
  });
  await flush();
  assert.equal(h.document.querySelectorAll("#flBody .fl-card").length, 120);

  // Load more until 712 items are loaded (simulating scrolled-down user).
  h.c.ACT["file-more"]();
  h.requests[1].resolve({
    rev:"rev-1", total:2002, shownTotal:2002, shownBytes:4100096,
    counts:{ all:2002, picture:2002 }, hasFavorites:false, canvasGroups:[],
    offset:120, limit:592, hasMore:true, items:makeShelfItems(120, 592),
  });
  await flush();
  assert.equal(h.document.querySelectorAll("#flBody .fl-card").length, 712);
  view.scrollTop = 4800;

  // Trigger shelfRev change while p.rev stays unchanged (light state returned { same: true, shelfRev: 's2' }).
  h.c.S.shelfRev.p1 = "s2";
  const revPromise = h.c.flOnShelfRevChange(p);
  assert.ok(revPromise, "flOnShelfRevChange must trigger background /shelf revalidation even at same p.rev");

  // While background refresh is in flight, previous 712 cards MUST stay painted (no 'Loading files…', no scroll collapse).
  h.c.flRedraw();
  assert.equal(h.document.querySelectorAll("#flBody .fl-card").length, 712, "previous 712 cards must stay painted while revalidating");
  assert.ok(!h.document.querySelector("#flBody").textContent.includes("Loading files…"), "must not flash Loading files… on rev/shelfRev change");
  assert.equal(view.scrollTop, 4800, "scrollTop must remain preserved while refresh is in flight");

  // First reload page requests limit=500 (server max page size), then second page requests offset=500&limit=212.
  const reloadReq1 = h.requests.at(-1);
  assert.match(reloadReq1.url, /offset=0/);
  assert.match(reloadReq1.url, /limit=500/);
  const updatedFirst = { ...makeShelfItems(0, 1)[0], title:"Item 0 Updated" };
  reloadReq1.resolve({
    rev:"rev-1", total:2003, shownTotal:2003, shownBytes:4102144,
    counts:{ all:2003, picture:2003 }, hasFavorites:false, canvasGroups:[],
    offset:0, limit:500, hasMore:true, items:[updatedFirst, ...makeShelfItems(1, 499)],
  });
  await flush();

  const reloadReq2 = h.requests.at(-1);
  assert.match(reloadReq2.url, /offset=500/);
  assert.match(reloadReq2.url, /limit=212/);
  reloadReq2.resolve({
    rev:"rev-1", total:2003, shownTotal:2003, shownBytes:4102144,
    counts:{ all:2003, picture:2003 }, hasFavorites:false, canvasGroups:[],
    offset:500, limit:212, hasMore:true, items:makeShelfItems(500, 212),
  });
  await revPromise;
  await flush();

  assert.equal(h.document.querySelectorAll("#flBody .fl-card").length, 712, "reloaded shelf must preserve previously loaded 712 cards");
  assert.equal(view.scrollTop, 4800, "scrollTop must be preserved after swapping refreshed items");
  assert.match(h.document.querySelector("#flBody .fl-card").textContent, /Item 0 Updated/);
  assert.equal(h.run("flCount(project())"), 2003, "flCount must update after shelfRev revalidation");

  // Stale Show more guard: start Show more under q="", then change search to q="proto" before Show more resolves.
  const morePromise = h.c.ACT["file-more"]();
  const staleMoreReq = h.requests.at(-1);
  assert.match(staleMoreReq.url, /offset=712/);

  const searchInput = h.document.querySelector("#flQ");
  searchInput.value = "proto";
  searchInput.dispatchEvent(new h.window.Event("input", { bubbles:true }));
  h.timers.filter(t => !t.cleared && t.ms === 150).forEach(t => { t.cleared = true; t.fn(); });
  const searchReq = h.requests.at(-1);
  assert.match(searchReq.url, /q=proto/);
  searchReq.resolve({
    rev:"rev-1", total:2003, shownTotal:2, shownBytes:4096,
    counts:{ all:2003, picture:2003 }, hasFavorites:false, canvasGroups:[],
    offset:0, limit:120, hasMore:false,
    items:[
      { key:"files/l1/proto-a.png", path:"files/l1/proto-a.png", kind:"picture", title:"Proto A", pic:"files/l1/proto-a.png", by:"claude", line:"l1", mtime:1700000005000, size:2048, usage:"active" },
      { key:"files/l1/proto-b.png", path:"files/l1/proto-b.png", kind:"picture", title:"Proto B", pic:"files/l1/proto-b.png", by:"claude", line:"l1", mtime:1700000004000, size:2048, usage:"active" },
    ],
  });
  await flush();
  assert.equal(h.document.querySelectorAll("#flBody .fl-card").length, 2, "search result renders 2 proto cards");

  // Now the stale Show more from q="" resolves — MUST be discarded and NOT appended under active q="proto"!
  staleMoreReq.resolve({
    rev:"rev-1", total:2003, shownTotal:2003, shownBytes:4102144,
    counts:{ all:2003, picture:2003 }, hasFavorites:false, canvasGroups:[],
    offset:712, limit:120, hasMore:true, items:makeShelfItems(712, 120),
  });
  await morePromise;
  await flush();
  assert.equal(h.document.querySelectorAll("#flBody .fl-card").length, 2, "stale Show more must NOT append unrelated items under active search");

  // Search cache hit: clearing search back to previously cached q="" must immediately repaint the cached 712 cards without extra /shelf fetch.
  const reqsBeforeCacheHit = h.requests.length;
  const liveSearchInput = h.document.querySelector("#flQ");
  liveSearchInput.value = "";
  liveSearchInput.dispatchEvent(new h.window.Event("input", { bubbles:true }));
  assert.equal(h.c.S.fl.q, "", "input event must update S.fl.q back to empty string");
  const cacheHitTimers = h.timers.filter(t => !t.cleared && t.ms === 150);
  assert.equal(cacheHitTimers.length, 1, "clearing search must schedule 150ms debounce timer");
  cacheHitTimers[0].cleared = true;
  cacheHitTimers[0].fn();
  await flush();
  assert.equal(h.requests.length, reqsBeforeCacheHit, "returning to cached q='' must hit FL_SHELF cache");
  assert.equal(h.document.querySelectorAll("#flBody .fl-card").length, 712, "search cache hit must repaint DOM with cached cards");
});

test("7. [P1 #6] Select all fetches keysOnly=1 to select all 255/255 keys, guards stale query changes, and bulk delete awaits in-flight keysOnly", async () => {
  const h = filesHarness({ fakeTimers:true });
  const p = h.getProject();
  h.document.querySelector("#view").innerHTML = h.c.canvasesHTML(p);

  const page1 = makeShelfItems(0, 120);
  h.requests[0].resolve({
    rev:"rev-1", total:255, shownTotal:255, shownBytes:522240,
    counts:{ all:255, picture:255 }, hasFavorites:false, canvasGroups:[],
    offset:0, limit:120, hasMore:true, items:page1,
  });
  await flush();

  const all255Keys = Array.from({ length:255 }, (_, i) => `files/l1/item-${i}.png`);

  // Click Select all while only 120/255 are loaded.
  const selPromise = h.c.ACT["file-select-all"]();
  const keysReq = h.requests.at(-1);
  assert.match(keysReq.url, /\/projects\/p1\/shelf\?/);
  assert.match(keysReq.url, /keysOnly=1/);

  // Clicking bulk delete while keysOnly=1 is still in flight must await it before showing the confirmation dialog!
  let dialogTitle = "";
  const origCreate = h.document.createElement.bind(h.document);
  h.document.createElement = tag => {
    const el = origCreate(tag);
    if (String(tag).toLowerCase() === "dialog") {
      el.showModal = () => {
        dialogTitle = el.querySelector("#flDeleteTitle")?.textContent || "";
        el.dispatchEvent(new h.window.Event("close"));
      };
      el.close = () => el.dispatchEvent(new h.window.Event("close"));
    }
    return el;
  };
  const delPromise = h.c.ACT["file-delete-selected"]();
  await flush();
  assert.equal(dialogTitle, "", "bulk delete must wait for in-flight keysOnly before opening confirm dialog");

  // Resolve keysOnly=1 with all 255 matching keys.
  keysReq.resolve({ keys:all255Keys, shownBytes:522240 });
  await selPromise;
  await delPromise;
  await flush();

  assert.equal(h.run("flSelected().size"), 255, "FL.selected must contain all 255/255 matching keys");
  assert.match(h.document.querySelector(".fl-selbar")?.textContent || "", /255 selected/);
  assert.equal(dialogTitle, "Delete 255 selected items?", "confirm dialog must reflect all 255 selected items");

  // Stale query guard while keysOnly=1 is in flight: clearing/changing filter discards late keysOnly response.
  h.c.ACT["file-select-clear"]();
  const selPromise2 = h.c.ACT["file-select-all"]();
  const staleKeysReq = h.requests.at(-1);
  assert.match(staleKeysReq.url, /keysOnly=1/);
  h.c.S.fl.q = "different-query";
  h.run("flClearSelection()");
  staleKeysReq.resolve({ keys:all255Keys });
  await selPromise2;
  await flush();
  assert.equal(h.run("flSelected().size"), 0, "stale keysOnly response after query change must be discarded");
});

test("8. [P1 #7] Statistics Show all in Needs your rating fetches rateLimit=0 and renders all 95/95 unrated Works", async () => {
  const h = statsHarness();
  const p = h.getProject();
  const now = Date.UTC(2026, 11, 11, 12, 0, 0);
  const makeRateItem = i => ({ lineId:`l-${i}`, lineTitle:`Line ${i}`, stepId:`work-${i}`, label:`Work ${i}`, agent:"claude", time:now - i * 1000, canRate:true, rating:"" });
  const all95 = Array.from({ length:95 }, (_, i) => makeRateItem(i + 1));

  h.document.querySelector("#view").innerHTML = h.c.statsHTML(p);
  const req1 = h.requests.find(r => r.url.includes("/statistics"));
  assert.ok(req1);
  req1.resolve({
    rev:"rev-1", period:"30d", agent:"all", since:now - 29 * 86400000,
    totals:{ works:95, done:95, ended:95, failed:0, good:0, bad:0, rated:0, score:4.5, scored:10, rating:4.5, combinedRated:10, lines:95, fails:{ error:0, limit:0, stopped:0, discarded:0 } },
    now:[], agents:[{ id:"claude", name:"Claude", color:"#9a3412", works:95, share:100, rating:4.5, models:[] }],
    agentModels:[], breakdown:[], models:[], why:[],
    toRate:all95.slice(0, 50),
    toRateTotal:95,
    days:[{ key:"2026-12-11", ms:now, ago:0, byAgent:{ claude:95 } }],
    agentChoices:["claude"], openLines:0, lineCount:95, hasAnyRatings:true,
  });
  await flush();

  const showAllBtn = h.document.querySelector('#statsRate [data-act="stats-rate-all"]');
  assert.ok(showAllBtn, "Show all button must render");
  assert.equal(showAllBtn.textContent, "Show all 95", "button label must show full toRateTotal (95), not capped 50");
  assert.equal(h.document.querySelectorAll("#statsRate .sx-rq").length, 7, "collapsed state shows 7 rows");

  // Click Show all -> fetches /statistics?...&rateLimit=0 and renders all 95 rows!
  h.c.ACT["stats-rate-all"]();
  const allReqs = h.requests.filter(r => r.url.includes("/statistics"));
  assert.equal(allReqs.length, 2, "Show all must fetch /statistics with rateLimit=0 when toRate.length < toRateTotal");
  assert.match(allReqs[1].url, /rateLimit=0/);

  allReqs[1].resolve({
    rev:"rev-1", period:"30d", agent:"all", since:now - 29 * 86400000,
    totals:{ works:95, done:95, ended:95, failed:0, good:0, bad:0, rated:0, score:4.5, scored:10, rating:4.5, combinedRated:10, lines:95, fails:{ error:0, limit:0, stopped:0, discarded:0 } },
    now:[], agents:[{ id:"claude", name:"Claude", color:"#9a3412", works:95, share:100, rating:4.5, models:[] }],
    agentModels:[], breakdown:[], models:[], why:[],
    toRate:all95,
    toRateTotal:95,
    days:[{ key:"2026-12-11", ms:now, ago:0, byAgent:{ claude:95 } }],
    agentChoices:["claude"], openLines:0, lineCount:95, hasAnyRatings:true,
  });
  await flush();

  assert.equal(h.document.querySelectorAll("#statsRate .sx-rq").length, 95, "expanded Needs your rating must render all 95/95 unrated Works");
  assert.equal(h.document.querySelector('#statsRate [data-act="stats-rate-all"]')?.textContent, "Show fewer");
});

test("9. [P1 #8] Statistics caches invalidate on midnight rollover, price edits at same rev, and active Work telemetry progress updates", async () => {
  const h = statsHarness();
  const p = h.getProject();
  const day1 = Date.UTC(2026, 11, 11, 12, 0, 0);
  const day2 = day1 + 86400000;
  let fakeNow = day1;
  h.c.__origDateNow = h.run("Date.now");
  h.c.__fakeNow = fakeNow;
  h.run("Date.now = () => __fakeNow");

  const sampleStats = rev => ({
    rev, period:"30d", agent:"all", since:fakeNow - 29 * 86400000,
    totals:{ works:10, done:10, ended:10, failed:0, good:5, bad:0, rated:5, score:4.5, scored:5, rating:4.5, combinedRated:5, lines:2, fails:{ error:0, limit:0, stopped:0, discarded:0 } },
    now:[], agents:[{ id:"claude", name:"Claude", color:"#9a3412", works:10, share:100, rating:4.5, models:[] }],
    agentModels:[], breakdown:[], models:[], why:[], toRate:[], toRateTotal:0,
    days:[{ key:"2026-12-11", ms:fakeNow, ago:0, byAgent:{ claude:10 } }],
    agentChoices:["claude"], openLines:0, lineCount:2, hasAnyRatings:true,
  });

  h.document.querySelector("#view").innerHTML = h.c.statsHTML(p);
  const statsReqs = () => h.requests.filter(r => r.url.includes("/statistics"));
  assert.equal(statsReqs().length, 1);
  statsReqs()[0].resolve(sampleStats("rev-1"));
  await flush();

  // Same day, same prices, same rev -> cache hit.
  h.c.refreshStats();
  assert.equal(statsReqs().length, 1, "unchanged day/prices/rev must hit SERVER_STATS cache");

  // Midnight rollover (new local dayKey at same p.rev) -> cache miss and refetch!
  h.c.__fakeNow = day2;
  h.c.refreshStats();
  assert.equal(statsReqs().length, 2, "midnight dayKey rollover at same rev must invalidate SERVER_STATS and refetch");
  statsReqs()[1].resolve(sampleStats("rev-1"));
  await flush();

  // Price edit at same p.rev and same day -> cache miss and refetch!
  h.c.S.prices = [{ model:"claude-opus-5-5", input:20, output:80, cacheRead:2 }];
  h.c.refreshStats();
  assert.equal(statsReqs().length, 3, "price edit at same rev must invalidate SERVER_STATS and refetch");
  statsReqs()[2].resolve(sampleStats("rev-1"));
  await flush();

  h.run("Date.now = __origDateNow");

  // Active Work live progress text in computeProjectStats WeakMap cache:
  // Mutating active station.now / line.heardAt or S.telemetry[p.id].seq in place on same p & same p.rev MUST refresh result.now!
  const liveStation = { id:"work-1", kind:"work", label:"Work 1", agent:"claude", state:"active", startedAt:day1 - 5000, now:"Reading files…" };
  const liveLine = { id:"l-live", slug:"l-live", title:"Live Line", status:"working", running:true, heardAt:day1 - 1000, stations:[liveStation] };
  const pLive = { id:"p-live", rev:"rev-1", lines:[liveLine], landed:[], backlog:[] };
  h.c.S.telemetry = { "p-live":{ seq:1, runs:[{ slug:"l-live", stepId:"work-1", now:"Reading files…", heardAt:day1 - 1000 }] } };

  const r1 = h.c.computeProjectStats(pLive, { period:"30d", agent:"all", now:day1 });
  assert.equal(r1.now.length, 1);
  assert.equal(r1.now[0].now, "Reading files…");

  // Unchanged telemetry -> WeakMap hit returns exact same object reference.
  const r1Cached = h.c.computeProjectStats(pLive, { period:"30d", agent:"all", now:day1 });
  assert.equal(r1Cached, r1, "unchanged active Work telemetry must keep WeakMap cache hit");

  // Telemetry mutates station.now in place (same p object, same p.rev).
  liveStation.now = "Running unit tests…";
  liveLine.heardAt = day1;
  h.c.S.telemetry["p-live"] = { seq:2, runs:[{ slug:"l-live", stepId:"work-1", now:"Running unit tests…", heardAt:day1 }] };
  const r2 = h.c.computeProjectStats(pLive, { period:"30d", agent:"all", now:day1 });
  assert.notEqual(r2, r1, "active Work telemetry update must invalidate WeakMap cache at same rev");
  assert.equal(r2.now[0].now, "Running unit tests…", "active Work progress text must reflect live update immediately");
});

test("10. [P1 #9] Visible Line output and shelf preview iframes all load and stay mounted without evicting each other", () => {
  const h = filesHarness({ fakeTimers:true });
  // Render 3 visible Line output preview cards inside #linePage.
  h.document.querySelector("#view").innerHTML = `<div id="linePage">
    <span class="fl-page-preview" data-page-url="/api/lines/projects/p1/page/files/l1/a.html?v=1" data-preview-state="loading" inert></span>
    <span class="fl-page-preview" data-page-url="/api/lines/projects/p1/page/files/l1/b.html?v=1" data-preview-state="loading" inert></span>
    <span class="fl-page-preview" data-page-url="/api/lines/projects/p1/page/files/l1/c.html?v=1" data-preview-state="loading" inert></span>
  </div>`;
  h.c.flPreviewMount();
  const linePreviews = [...h.document.querySelectorAll("#linePage .fl-page-preview")];
  assert.equal(linePreviews.length, 3);
  const io = h.ioInstances.find(inst => linePreviews.some(el => inst.observed.has(el)));
  assert.ok(io);

  // All 3 Line output previews enter viewport.
  io.trigger(linePreviews.map(target => ({ target, isIntersecting:true })));
  h.runPendingTimers();
  // First 2 start loading; simulate their load events so the 3rd loads right after.
  assert.equal(h.document.querySelectorAll("#linePage iframe").length, 2);
  linePreviews[0].querySelector("iframe").dispatchEvent(new h.window.Event("load"));
  linePreviews[1].querySelector("iframe").dispatchEvent(new h.window.Event("load"));
  h.runPendingTimers();
  linePreviews[2].querySelector("iframe").dispatchEvent(new h.window.Event("load"));

  // ALL 3 visible Line output preview iframes MUST remain mounted and ready (none evicted!).
  assert.equal(h.document.querySelectorAll("#linePage iframe").length, 3, "all 3 visible Line output preview iframes must stay mounted");
  for (const el of linePreviews) {
    assert.equal(el.dataset.previewState, "ready", "no Line output preview may be evicted back to loading");
  }

  // Meanwhile, 3 visible shelf page cards under #flBody also load 2 concurrently and all 3 stay mounted.
  const shelfContainer = h.document.createElement("div");
  shelfContainer.id = "flBody";
  shelfContainer.innerHTML = `<div class="fl-grid">${[0, 1, 2].map(i => `<div class="fl-card"><div class="fl-page-preview" data-page-url="/api/lines/projects/p1/page/files/l1/s${i}.html?v=1"></div></div>`).join("")}</div>`;
  h.document.querySelector("#view").appendChild(shelfContainer);
  h.c.flPreviewMount();
  const shelfPreviews = [...shelfContainer.querySelectorAll(".fl-page-preview")];
  io.trigger(shelfPreviews.map(target => ({ target, isIntersecting:true })));
  h.runPendingTimers();
  assert.equal(shelfContainer.querySelectorAll("iframe").length, 2, "concurrent shelf loads throttled to 2 at a time");
  shelfPreviews[0].querySelector("iframe").dispatchEvent(new h.window.Event("load"));
  shelfPreviews[1].querySelector("iframe").dispatchEvent(new h.window.Event("load"));
  h.runPendingTimers();
  shelfPreviews[2].querySelector("iframe").dispatchEvent(new h.window.Event("load"));

  assert.equal(shelfContainer.querySelectorAll("iframe").length, 3, "all 3 visible shelf cards stay mounted once loaded");
  assert.equal(h.document.querySelectorAll("#linePage iframe").length, 3, "shelf previews must never evict Line output preview iframes");
});
