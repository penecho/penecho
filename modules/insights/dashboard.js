"use strict";
// The app-wide Dashboard (GET /api/lines/dashboard): every project, Line and Work on this computer in one answer.
// It reads each project's state once and the Orchestrator's history once, then keeps the answer for a few seconds so a
// page that redraws does not walk every folder again. Nothing here writes, runs an agent or reaches the network.
// Hidden for now: http.js does not load it. To show the Dashboard again, put dashboard.js and dashboard.css back in
// tooling/build/web.cjs, and in http.js: require createDashboard, make `const dashboard = createDashboard({ service, orchestrator })`,
// let GET "dashboard" through as a light read, and answer it with
// dashboard.answer({ days:url.searchParams.get("days"), port:req.socket.localPort || <port from the Host header> }).
const os = require("node:os");
const STATUS = require("../../packages/shared/line-status.js");
const { labelMs, tookMs } = require("../../packages/shared/work-times.js");

const DAY = 86400000, CACHE_MS = 20000, DAILY_WHEN_ALL = 90;
const VERSION = (() => { try { return require("../../package.json").version || ""; } catch { return ""; } })();
const STARTED_AT = Math.round(Date.now() - process.uptime() * 1000);
const AGENT_NAMES = { claude:"Claude Code", codex:"Codex", kimi:"Kimi Code", opencode:"OpenCode", pi:"Pi", omp:"omp", antigravity:"Antigravity", dsh:"dsh", penecho:"PenEcho Agent" };

function dayStart(ms) { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); }
function dayKey(ms) { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
// A Work's duration: the run's own start and end, or the "45s" / "3 min" it was written down as.
function durationMs(s) {
  const start = Number(s?.startedAt) || 0, end = Number(s?.endedAt) || 0;
  return start && end > start ? end - start : tookMs(s?.took);
}
function workAt(w) { return Number(w.s?.startedAt) || labelMs(w.s?.when) || Number(w.s?.endedAt) || 0; }
function workEnd(w) { return Number(w.s?.endedAt) || workAt(w); }
// Tokens are input plus output, as the contract says. A Work whose counts were never measured has none.
function tokenCount(tokens) {
  if (!tokens || tokens.inputTokens == null || tokens.outputTokens == null) return null;
  return (Number(tokens.inputTokens) || 0) + (Number(tokens.outputTokens) || 0);
}
function num(value, places = 4) { return Math.round((value + Number.EPSILON) * 10 ** places) / 10 ** places; }
function agentName(runner) {
  const id = String(runner || "").trim();
  if (!id) return "Agent";
  return AGENT_NAMES[id.toLowerCase()] || id[0].toUpperCase() + id.slice(1);
}
function allLines(state) { return [...(state?.lines || []), ...(state?.backlog || []), ...(state?.landed || [])]; }
function lineTitle(l) { return l?.title || l?.name || l?.id || ""; }
function lineRef(l) {
  const ref = l?.code || l?.orchestratorRef || "";
  return /^(?:undefined|null)$/i.test(String(ref).trim()) ? "" : String(ref);
}
function agentOfLine(l) {
  const last = [...(l?.stations || [])].reverse().find(s => STATUS.isWork(s) && s.agent);
  return l?.runAgent || l?.agent || last?.agent || "";
}
function isDoneLine(l) { return STATUS.lineState(l) === "landed" || Boolean(l?.archived || l?.closed); }
// Whether a Line is at work now or waits for the person. The key numbers and the lists both ask this, so they always agree.
function nowState(l) {
  if (l?.archived || l?.closed) return "";
  const shown = STATUS.shownState(l);
  if (shown === "working" || (shown !== "wait" && STATUS.lineWorking(l))) return "working";
  return shown === "wait" || STATUS.lineNeedsYou(l) ? "waiting" : "";
}
function lineBuckets(state) {
  const lines = allLines(state), out = { total:lines.length, open:0, working:0, waiting:0, toReview:0, done:0 };
  for (const l of lines) {
    if (isDoneLine(l)) out.done++;
    const now = nowState(l);
    if (now === "working") out.working++;
    else if (now === "waiting") out.waiting++;
    if (STATUS.toReview(l)) out.toReview++;
  }
  out.open = out.total - out.done;
  return out;
}
function emptyTotals() {
  return { projects:0, archivedProjects:0, lines:0, open:0, working:0, waiting:0, toReview:0, done:0,
    works:0, finished:0, failed:0, running:0, tokens:null, costUsd:null, pricedWorks:0, unpricedWorks:0, minutes:0 };
}
function newUsage() { return { works:0, finished:0, failed:0, running:0, tokens:0, measured:0, cost:0, priced:0, minutesMs:0 }; }
function addUsage(use, w) {
  const s = w.s || {}, tokens = tokenCount(w.tokens), cost = Number.isFinite(w.cost) ? w.cost : null;
  use.works++;
  if (s.state === "done") use.finished++;
  else if (s.state === "off" || s.state === "error") use.failed++;
  else use.running++;
  if (tokens != null) { use.tokens += tokens; use.measured++; }
  if (cost != null) { use.cost += cost; use.priced++; }
  use.minutesMs += durationMs(s);
}
function usageOf(use) {
  return { works:use.works, finished:use.finished, failed:use.failed, running:use.running,
    tokens:use.measured ? use.tokens : null, costUsd:use.priced ? num(use.cost, 4) : null,
    pricedWorks:use.priced, unpricedWorks:use.works - use.priced, minutes:num(use.minutesMs / 60000, 1) };
}

function createDashboard({ service, orchestrator, now = () => Date.now() } = {}) {
  const cache = new Map();
  const history = (project, opts) => {
    const run = orchestrator || service?.orchestrator;
    return run && typeof run.history === "function" ? run.history(project, opts) : [];
  };
  function runtime(port = null) {
    const uptimeSec = Math.round(process.uptime());
    return {
      app:process.env.PENECHO_DESKTOP_APP === "true" ? "desktop" : "cli",
      version:VERSION, platform:os.platform(), pid:process.pid, node:process.version,
      startedAt:STARTED_AT, uptimeSec, memoryMb:num(process.memoryUsage().rss / (1024 * 1024), 1),
      port:Number(port) > 0 ? Number(port) : null,
    };
  }
  function heldAnswer(days, port) {
    return { generatedAt:now(), days, since:days ? dayStart(now()) - (days - 1) * DAY : 0, held:true,
      runtime:runtime(port), totals:emptyTotals(), daily:[], projects:[], agents:[], models:[], now:[], review:[], recent:[] };
  }
  function build(days) {
    const at = now(), since = days ? dayStart(at) - (days - 1) * DAY : 0;
    const every = service.store?.projects || [];
    const counted = every.filter(p => !p.myCanvases && !p.example), live = counted.filter(p => !p.archived);
    const totals = emptyTotals(), usage = newUsage(), daily = new Map();
    const projects = [], nowList = [], reviewList = [], recent = [], agentRows = new Map(), modelRows = new Map();
    totals.projects = live.length;
    totals.archivedProjects = counted.length - live.length;
    const dailyStart = dayStart(at) - ((days || DAILY_WHEN_ALL) - 1) * DAY;
    for (const project of live) {
      let state;
      try { state = service.stateOf(project); }
      catch { state = { lines:[], backlog:[], landed:[] }; }
      let works = [];
      try { works = history(project, { since, state }) || []; }
      catch { works = []; }
      const buckets = lineBuckets(state);
      totals.lines += buckets.total;
      totals.open += buckets.open;
      totals.working += buckets.working;
      totals.waiting += buckets.waiting;
      totals.toReview += buckets.toReview;
      totals.done += buckets.done;
      const projectUsage = newUsage();
      let lastAt = 0;
      for (const l of allLines(state)) lastAt = Math.max(lastAt, Number(l.lastActivityAt) || 0, Number(l.statusAt) || 0, Number(l.updatedAt) || 0);
      for (const w of works) {
        addUsage(usage, w);
        addUsage(projectUsage, w);
        const s = w.s || {}, at0 = workAt(w);
        lastAt = Math.max(lastAt, at0, workEnd(w));
        // Works by local day, zero-filled below. All-time still draws the last 90 days only.
        if (at0 >= dailyStart && at0 <= at) {
          const key = dayKey(at0), row = daily.get(key) || { day:key, works:0, tokens:0, measured:0, costUsd:0, priced:0, agents:{} };
          const tokens = tokenCount(w.tokens), cost = Number.isFinite(w.cost) ? w.cost : null, runner = String(s.agent || w.r?.agent || "agent");
          row.works++;
          if (tokens != null) { row.tokens += tokens; row.measured++; }
          if (cost != null) { row.costUsd += cost; row.priced++; }
          row.agents[runner] = (row.agents[runner] || 0) + 1;
          daily.set(key, row);
        }
        // The agents and models behind the Works, and the last finished or stopped ones.
        const runner = String(s.agent || w.r?.agent || "agent"), tokens = tokenCount(w.tokens), cost = Number.isFinite(w.cost) ? w.cost : null;
        const agent = agentRows.get(runner) || { runner, name:agentName(runner), use:newUsage() };
        addUsage(agent.use, w); agentRows.set(runner, agent);
        if (w.model) {
          const modelKey = `${w.model}\0${runner}`, model = modelRows.get(modelKey) || { model:w.model, runner, works:0, tokens:0, measured:0, costUsd:0, priced:0 };
          model.works++;
          if (tokens != null) { model.tokens += tokens; model.measured++; }
          if (cost != null) { model.costUsd += cost; model.priced++; }
          modelRows.set(modelKey, model);
        }
        if (["done", "off", "error"].includes(s.state)) recent.push({
          project:project.id, projectName:project.name, color:project.color, line:w.l?.id || "", ref:lineRef(w.l), title:lineTitle(w.l),
          work:s.id || "", label:s.label || "", agent:runner, model:w.model || "", state:s.state, endedAt:Math.round(workEnd(w)),
          tokens, costUsd:cost,
        });
      }
      const puse = usageOf(projectUsage);
      projects.push({ id:project.id, name:project.name, color:project.color, quick:Boolean(project.quickLines), lines:buckets,
        works:puse.works, tokens:puse.tokens, costUsd:puse.costUsd, lastAt:Math.round(lastAt) || 0 });
      // What is running now, and what waits for the person. A Line that is running says working even when it also asked.
      for (const l of allLines(state)) {
        const now = nowState(l);
        if (!now) continue;
        const isNowWorking = now === "working";
        nowList.push({ project:project.id, projectName:project.name, color:project.color, line:l.id, ref:lineRef(l), title:lineTitle(l),
          agent:agentOfLine(l), state:isNowWorking ? "working" : "waiting",
          since:Math.round(isNowWorking ? (Number(l.runStarted) || Number(l.statusAt) || Number(l.lastActivityAt) || 0)
            : (Number(l.asking?.since) || Number(l.statusAt) || Number(l.lastActivityAt) || 0)) });
      }
      // Lines whose finished or stopped Works wait to be marked Reviewed (line-status.js toReview), landed ones too, as the totals count them.
      for (const l of allLines(state)) {
        if (!STATUS.toReview(l)) continue;
        const waiting = (l.stations || []).filter(s => STATUS.canReview(s) && !s.reviewed);
        const at0 = Math.max(0, ...waiting.map(s => Number(s.endedAt) || Number(s.startedAt) || labelMs(s.when)));
        reviewList.push({ project:project.id, projectName:project.name, color:project.color, line:l.id, ref:lineRef(l), title:lineTitle(l),
          count:waiting.length, at:Math.round(at0 || Number(l.lastActivityAt) || Number(l.statusAt) || 0) });
      }
    }
    // Every local day in range, oldest first, with nothing left out.
    const daysInRange = days || DAILY_WHEN_ALL, dailyRows = [];
    for (let i = daysInRange - 1; i >= 0; i--) {
      const key = dayKey(dayStart(at) - i * DAY), row = daily.get(key);
      dailyRows.push(row
        ? { day:key, works:row.works, tokens:row.measured ? row.tokens : null, costUsd:row.priced ? num(row.costUsd, 4) : null, agents:row.agents }
        : { day:key, works:0, tokens:0, costUsd:0, agents:{} });
    }
    projects.sort((a, b) => b.lastAt - a.lastAt || a.name.localeCompare(b.name));
    nowList.sort((a, b) => (a.state === b.state ? b.since - a.since : a.state === "working" ? -1 : 1));
    reviewList.sort((a, b) => b.at - a.at);
    recent.sort((a, b) => b.endedAt - a.endedAt);
    const agents = [...agentRows.values()].map(a => ({ runner:a.runner, name:a.name, ...usageOf(a.use) }))
      .sort((a, b) => b.works - a.works || a.name.localeCompare(b.name));
    const models = [...modelRows.values()].map(m => ({ model:m.model, runner:m.runner, works:m.works,
      tokens:m.measured ? m.tokens : null, costUsd:m.priced ? num(m.costUsd, 4) : null }))
      .sort((a, b) => b.works - a.works || (b.tokens || 0) - (a.tokens || 0)).slice(0, 8);
    const total = usageOf(usage);
    Object.assign(totals, total);
    return { generatedAt:at, days, since, runtime:null, totals, daily:dailyRows, projects, agents, models,
      now:nowList, review:reviewList.slice(0, 100), recent:recent.slice(0, 20) };
  }
  function answer({ days = 30, port = null } = {}) {
    const asked = days == null || days === "" ? 30 : Number(days);
    const n = [0, 7, 30, 90].includes(asked) ? asked : 30;
    if (service.foldersHeld) return heldAnswer(n, port);
    const key = String(n), kept = cache.get(key), fresh = kept && now() - kept.at < CACHE_MS;
    const value = fresh ? kept.value : build(n);
    if (!fresh) cache.set(key, { at:now(), value });
    return { ...value, generatedAt:now(), runtime:runtime(port) };
  }
  function clear() { cache.clear(); }
  return { answer, clear };
}

module.exports = { createDashboard };
