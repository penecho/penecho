"use strict";
require("../helpers/safety.js");
// The app-wide Dashboard answer (modules/insights/dashboard.js): totals, daily zero-fill, per-project Line
// counts, what is running or needs the person, To review, recent Works, the days filter and the held answer.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const F = require("../../modules/projects/format.js");
const { Service } = require("../../modules/lines/service.js");
const { Store } = require("../../modules/projects/store.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { createProjectLines } = require("../../modules/lines/http.js");
const { createDashboard } = require("../../modules/insights/dashboard.js");

const agents = { available:() => [], desktop:() => null, terminal:() => "" };
const NOW = new Date(2026, 11, 5, 12, 0, 0).getTime(), DAY = 86400e3, HOUR = 3600e3;
const key = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const at = h => NOW - h * HOUR, workAt = w => Number(w.s?.startedAt) || 0;

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lines-dashboard-")), directory = path.join(root, "state");
  fs.mkdirSync(directory);
  const service = new Service({ directory, agents, autoWatch:false });
  const make = (name, lines) => {
    const project = service.store.create({ name, docsPath:path.join(root, name.toLowerCase().replace(/\W+/g, "-")) });
    project.follow = false;
    for (const [slug, doc] of lines) service.writeDoc(project, slug, doc);
    service.store.save();
    service.sync(project);
    return project;
  };
  const line = (title, status, who = "claude", wait = false) => F.initialLine({ title, status, steps:[
    F.askStep({ words:`Do ${title}` }), F.workStep({ who, wait, done:!wait, took:wait ? "" : "2 min", body:"Done." }),
  ] });
  const alpha = make("Alpha", [
    ["build", line("Build it", "working", "claude")],
    ["review-me", line("Review me", "ready", "codex")],
    ["done-line", line("Closed one", "closed", "claude")],
  ]);
  const beta = make("Beta", [
    ["wait", line("Waiting one", "waiting", "codex", true)],
    ["review-beta", line("Beta review", "ready", "claude")],
  ]);
  const old = make("Old", [["old-line", line("Old work", "ready", "codex")]]);
  old.archived = true;
  const canvases = service.store.create({ name:"My Canvases", docsPath:path.join(root, "canvases") });
  canvases.myCanvases = true; canvases.follow = false;
  const example = service.store.create({ name:"Demo", docsPath:path.join(root, "demo") });
  example.example = "app"; example.follow = false;
  service.store.save();

  const state = p => service.stateOf(p), lineOf = (p, slug) => state(p).lines.find(l => l.id === slug) || [...state(p).landed, ...state(p).backlog].find(l => l.id === slug);
  const work = (project, slug, extra) => ({ project, l:lineOf(project, slug), r:null, isReview:false, kind:"code", ...extra });
  const works = [
    work(alpha, "build", { s:{ id:"w-1", label:"Work 1", agent:"claude", state:"done", startedAt:at(2), endedAt:at(2) + 45 * 60e3, took:"45 min" }, model:"opus", tokens:{ inputTokens:1000, outputTokens:100 }, cost:0.5 }),
    // No `project` on a review of an archived/example project below: those never come from history of a counted project.
    work(alpha, "build", { s:{ id:"w-2", label:"Work 2", agent:"codex", state:"error", startedAt:at(48), endedAt:at(48) + 10 * 60e3, took:"10 min" }, model:"gpt", tokens:{ inputTokens:200, outputTokens:20 }, cost:null }),
    work(beta, "review-beta", { s:{ id:"w-3", label:"Work 1", agent:"claude", state:"done", startedAt:at(240), endedAt:at(240) + 2 * 60e3, took:"2 min" }, model:"opus", tokens:{ inputTokens:10, outputTokens:5 }, cost:0.05 }),
    work(beta, "wait", { s:{ id:"w-4", label:"Work 1", agent:"codex", state:"active", startedAt:at(0.5), endedAt:0, took:"" }, model:"gpt", tokens:null, cost:null }),
    work(beta, "review-beta", { s:{ id:"w-5", label:"Review 1", agent:"codex", state:"done", startedAt:at(3), endedAt:at(3) + 2 * 60e3, took:"2 min" }, model:"gpt", tokens:{ inputTokens:50, outputTokens:5 }, cost:0.01, isReview:true, kind:"review" }),
    work(alpha, "build", { s:{ id:"w-6", label:"Work 3", agent:"claude", state:"off", off:"stopped", startedAt:at(24), endedAt:at(24) + 5 * 60e3, took:"5 min" }, model:"opus", tokens:{ inputTokens:7, outputTokens:3 }, cost:null }),
    work(old, "old-line", { s:{ id:"w-old", label:"Old", agent:"codex", state:"done", startedAt:at(1), endedAt:at(1) + 60e3 }, model:"gpt", tokens:{ inputTokens:999, outputTokens:99 }, cost:9 }),
  ];
  const orchestrator = { history:(project, { since = 0 } = {}) => works.filter(w => w.project.id === project.id && (!since || workAt(w) >= since)) };
  const dashboard = createDashboard({ service, orchestrator, now:() => NOW });
  t.after(() => { service.close(); fs.rmSync(root, { recursive:true, force:true }); });
  return { dashboard, service, alpha, beta, old, works };
}

test("Dashboard totals, Line counts and usage follow the range and leave archived, example and My Canvases projects out", t => {
  const { dashboard } = setup(t);
  const week = dashboard.answer({ days:7 });
  assert.equal(week.days, 7);
  assert.equal(week.held, undefined);
  assert.equal(week.totals.projects, 2);
  assert.equal(week.totals.archivedProjects, 1);
  assert.deepEqual([week.totals.lines, week.totals.open, week.totals.working, week.totals.waiting, week.totals.toReview, week.totals.done], [5, 4, 1, 1, 2, 1]);
  // W1, W2, W4, W5 and W6 are inside 7 days; W3 is 10 days old. Reviews count as usage and as a Work.
  assert.deepEqual([week.totals.works, week.totals.finished, week.totals.failed, week.totals.running], [5, 2, 2, 1]);
  assert.equal(week.totals.tokens, 1385);
  assert.equal(week.totals.costUsd, 0.51);
  assert.deepEqual([week.totals.pricedWorks, week.totals.unpricedWorks], [2, 3]);
  assert.equal(week.totals.minutes, 62);

  const alpha = week.projects.find(p => p.name === "Alpha"), beta = week.projects.find(p => p.name === "Beta");
  assert.deepEqual(alpha.lines, { total:3, open:2, working:1, waiting:0, toReview:1, done:1 });
  assert.deepEqual(beta.lines, { total:2, open:2, working:0, waiting:1, toReview:1, done:0 });
  assert.deepEqual([alpha.quick, beta.quick], [false, false]);
  assert.deepEqual([alpha.works, alpha.tokens, alpha.costUsd], [3, 1330, 0.5]);
  assert.deepEqual([beta.works, beta.tokens, beta.costUsd], [2, 55, 0.01]);
  assert.ok(week.projects.every((p, i) => i === 0 || week.projects[i - 1].lastAt >= p.lastAt), "newest lastAt first");
  assert.ok(!week.projects.some(p => ["Old", "Demo", "My Canvases"].includes(p.name)));

  assert.deepEqual(week.agents.map(a => [a.runner, a.works, a.tokens, a.costUsd]), [["codex", 3, 275, 0.01], ["claude", 2, 1110, 0.5]]);
  assert.equal(week.agents[0].name, "Codex");
  assert.deepEqual(week.models.map(m => [m.model, m.runner, m.works, m.tokens, m.costUsd]), [["gpt", "codex", 3, 275, 0.01], ["opus", "claude", 2, 1110, 0.5]]);

  const month = dashboard.answer({ days:30 });
  assert.deepEqual([month.totals.works, month.totals.tokens, month.totals.costUsd, month.totals.pricedWorks], [6, 1400, 0.56, 3]);
  assert.equal(month.daily.length, 30);
  const all = dashboard.answer({ days:0 });
  assert.equal(all.since, 0);
  assert.equal(all.totals.works, 6);
  assert.equal(all.daily.length, 90, "all time still draws the last 90 days");
  assert.equal(all.daily.at(-1).day, key(NOW));
});

test("Dashboard zero-fills every local day, with agents per day, and only counts Works in range", t => {
  const { dashboard } = setup(t);
  const week = dashboard.answer({ days:7 });
  assert.equal(week.daily.length, 7);
  assert.deepEqual(week.daily.map(d => d.day), Array.from({ length:7 }, (_, i) => key(NOW - (6 - i) * DAY)));
  const today = week.daily.at(-1), twoAgo = week.daily.find(d => d.day === key(NOW - 2 * DAY)), dayAgo = week.daily.find(d => d.day === key(NOW - DAY));
  assert.deepEqual([today.works, today.tokens, today.costUsd, today.agents], [3, 1155, 0.51, { claude:1, codex:2 }]);
  assert.deepEqual([twoAgo.works, twoAgo.tokens, twoAgo.costUsd, twoAgo.agents], [1, 220, null, { codex:1 }]);
  assert.deepEqual([dayAgo.works, dayAgo.tokens, dayAgo.costUsd], [1, 10, null]);
  const empty = week.daily.find(d => d.works === 0);
  assert.deepEqual([empty.tokens, empty.costUsd, empty.agents], [0, 0, {}]);
  assert.ok(!week.daily.some(d => d.day === key(NOW - 10 * DAY)), "the 10-day-old Work is outside 7 days");
  assert.ok(dashboard.answer({ days:30 }).daily.some(d => d.day === key(NOW - 10 * DAY)));
});

test("Dashboard lists what is running or needs the person, and Lines with Works To review", t => {
  const { dashboard } = setup(t);
  const week = dashboard.answer({ days:7 });
  const now = week.now.map(x => [x.projectName, x.line, x.state]).sort();
  assert.deepEqual(now, [["Alpha", "build", "working"], ["Beta", "wait", "waiting"]]);
  assert.equal(week.now.filter(x => x.state === "working").length, week.totals.working, "the Working now number matches its list");
  assert.equal(week.now.filter(x => x.state === "waiting").length, week.totals.waiting, "the waiting number matches its list");
  assert.ok(week.now.every(x => x.title && x.ref === "" && x.color && x.since > 0 && x.agent), JSON.stringify(week.now));
  const review = week.review.map(x => [x.projectName, x.line, x.count]).sort();
  assert.deepEqual(review, [["Alpha", "review-me", 1], ["Beta", "review-beta", 1]]);
  assert.equal(week.review.length, week.totals.toReview, "the list holds every Line the totals count");
  assert.ok(week.review.every(x => x.at > 0 && x.title));
  assert.deepEqual(week.recent.map(x => x.work), ["w-1", "w-5", "w-6", "w-2"]);
  assert.equal(week.recent[0].tokens, 1100);
  assert.equal(week.recent[0].costUsd, 0.5);
  assert.equal(week.recent[0].state, "done");
  assert.equal(week.recent.some(x => x.work === "w-4"), false, "a running Work is not a recent finished one");
});

test("Dashboard returns the held answer before any project folder is read", t => {
  const { dashboard, service } = setup(t);
  service.foldersHeld = true;
  const held = dashboard.answer({ days:7, port:4321 });
  assert.equal(held.held, true);
  assert.equal(held.days, 7);
  assert.equal(held.totals.projects, 0);
  assert.deepEqual([held.projects, held.agents, held.models, held.now, held.review, held.recent, held.daily], [[], [], [], [], [], [], []]);
  assert.equal(held.runtime.app, process.env.PENECHO_DESKTOP_APP === "true" ? "desktop" : "cli");
  assert.equal(held.runtime.port, 4321);
  assert.equal(held.runtime.version, require("../../package.json").version);
});

// ---- The HTTP route, through the same server the CLI and Desktop serve ----
function computer(name, holdFolders) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `lines-dashboard-${name}-`)), directory = path.join(root, "state"), docsBase = path.join(root, "Documents", "PenEcho");
  fs.mkdirSync(directory, { recursive:true });
  const made = new Store({ directory, docsBase }).create({ name:"Garden", docsPath:path.join(docsBase, "Garden") });
  const lines = createProjectLines({ directory, holdFolders, agents:createAgents({ env:{ PATH:"" } }), serviceOptions:{ autoWatch:false, docsBase },
    authorizeRead:() => null, authorizeWrite:() => null, isThisComputer:() => true,
    readJson:req => new Promise((resolve, reject) => { let s = ""; req.on("data", d => { s += d; }).on("end", () => { try { resolve(s ? JSON.parse(s) : {}); } catch (error) { reject(error); } }); }),
    send:(res, code, data) => { res.writeHead(code, { "content-type":"application/json" }); res.end(JSON.stringify(data)); } });
  const server = http.createServer(async (req, res) => { if (!await lines.handle(req, res, new URL(req.url, "http://x"))) { res.writeHead(404); res.end(); } });
  const closing = () => new Promise(resolve => { server.close(resolve); lines.close(); fs.rmSync(root, { recursive:true, force:true }); });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => {
    const base = `http://127.0.0.1:${server.address().port}/api/lines`;
    const call = async (route, options) => { const response = await fetch(`${base}${route}`, options); return { status:response.status, body:await response.json() }; };
    resolve({ made, base, port:server.address().port, get:route => call(route), closing });
  }));
}

// The Dashboard is hidden for now: the server neither loads dashboard.js nor answers its route, and the page's code is not in the bundle.
test("the hidden Dashboard is not served and not bundled", async t => {
  const plain = await computer("plain", false);
  t.after(plain.closing);
  const response = await fetch(`${plain.base}/dashboard?days=7`);
  assert.equal(response.status, 404);
  const read = name => require("../helpers/source.js").source(name);
  assert.doesNotMatch(read("modules/lines/http.js"), /dashboard\.js|createDashboard/);
  const { OUTPUTS } = require("../../tooling/build/web.cjs");
  assert.deepEqual(Object.values(OUTPUTS).flatMap(output => output.files).filter(file => /lines\/dashboard\./.test(file)), []);
});
