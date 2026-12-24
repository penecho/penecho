"use strict";
require("../helpers/safety.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const read = name => require("../helpers/source.js").page(name);
const DASHBOARD_ENABLED = require("../../tooling/build/web.cjs").OUTPUTS["lines.js"].files.includes("apps/web/lines/dashboard.js");
const DASHBOARD_OPTS = DASHBOARD_ENABLED ? {} : { skip: "Dashboard is hidden for now (not in the page build or main.js)" };
const at = new Date(2026, 11, 5, 12).getTime();
const runtime = { app:"desktop", version:"1.5.1", platform:"darwin", pid:123, node:"v24.0.0", startedAt:at - 5460000, uptimeSec:5460, memoryMb:184, port:3889 };
const zeros = { projects:0, archivedProjects:0, lines:0, open:0, working:0, waiting:0, toReview:0, done:0,
  works:0, finished:0, failed:0, running:0, tokens:null, costUsd:null, pricedWorks:0, unpricedWorks:0, minutes:null };
const line = { project:"Pen Echo", projectName:"Pen & Echo", color:"#ab34ef", line:"ready/one", ref:"PE-44", title:"Publish <preview>" };
const fixture = {
  generatedAt:at, days:30, since:at - 29 * 86400000, runtime,
  totals:{ ...zeros, projects:1, archivedProjects:1, lines:4, open:4, working:1, waiting:1, toReview:2, works:9, finished:6, failed:1, running:2, tokens:19000, costUsd:.12, pricedWorks:4, unpricedWorks:5, minutes:32 },
  daily:[
    { day:"2026-12-04", works:0, tokens:0, costUsd:0, agents:{} },
    { day:"2026-12-05", works:9, tokens:19000, costUsd:.12, agents:{ codex:6, claude:3 } }
  ],
  projects:[{ id:line.project, name:line.projectName, color:line.color, quick:false, lines:{ total:4, open:4, working:1, waiting:1, toReview:2, done:0 }, works:9, tokens:19000, costUsd:.12, lastAt:at }],
  agents:[{ runner:"codex", name:"Codex", works:6, finished:4, failed:1, tokens:19000, costUsd:.12, minutes:21 },
    { runner:"claude", name:"Claude Code", works:3, finished:2, failed:0, tokens:null, costUsd:null, minutes:11 }],
  models:[{ model:"gpt-6.2-sol", runner:"codex", works:6, tokens:19000, costUsd:.12 }],
  now:[{ ...line, line:"active", title:"Build", agent:"codex", state:"working", since:at },
    { ...line, line:"waiting", title:"Choose a date", agent:"claude", state:"waiting", since:at }],
  review:[{ ...line, count:2, at }],
  recent:[{ ...line, work:"work-1", label:"Build dashboard", agent:"codex", model:"gpt-6.2-sol", state:"done", endedAt:at, tokens:19000, costUsd:.12 }]
};

function load({ answer = () => fixture, stored = null, hosted = false } = {}) {
  const { window, document } = parseHTML('<html><body><aside id="railMine"></aside><header id="projbar" class="projbar"></header><main id="view"></main></body></html>');
  const calls = [], timers = new Map(), events = {};
  const localStorage = { getItem:() => stored, setItem:(key, value) => { assert.equal(key, "penecho-lines-dashboard-days"); stored = value; } };
  let hash = "#dashboard", nextTimer = 0;
  const location = { get hash() { return hash; }, set hash(value) { hash = value.startsWith("#") ? value : "#" + value; } };
  const S = { shelfPage:false, route:{ view:"home" }, projects:[{ id:line.project, lines:[{ shown:"review" }] }] };
  const $ = (selector, root = document) => root.querySelector(selector);
  const view = $("#view");
  const context = {
    window, document, S, location, localStorage, HOSTED:hosted, Pano:{}, SHEET:null, $,
    WORK_PRICING:{}, WORK_TIMES:require("../../packages/shared/work-times.js"), AbortController, shortWhen:() => "12:00",
    myCanvases:() => null, onProject:() => false,
    project:() => null, unmountLine:() => {}, closeSwitcher:() => {},
    embedRailOnly:() => false, settingsUp:() => false, dropSettingsModal:() => {},
    welcomeHTML:() => "Projects", mountWelcome:() => {}, projectsToggleHTML:() => "", underPage:() => !S.shelfPage,
    addEventListener:(name, fn) => { events[name] = fn; },
    setTimeout:(fn, delay) => { const id = ++nextTimer; timers.set(id, { fn, delay }); return id; },
    clearTimeout:id => timers.delete(id),
    api:async (url, opts) => { calls.push({ url, signal:opts.signal }); return answer(url, opts); },
  };
  for (const file of ["home", "canvases", "stats", "memory", "vault", "find", "archive", "deleted", "settings", "line", "newLine", "doc", "markup"]) {
    context[file + "HTML"] ??= () => "";
  }
  const run = code => vm.runInContext(code, context);
  vm.createContext(context);
  run(read("core.js"));
  run(read("stats.js")); context.statsDisplay = window.statsDisplay;
  run(read("dashboard.js"));
  run(read("main.js").replace(/^boot\(\);$/m, ""));
  run(read("canvases.js").match(/function railMineHTML\(\) \{[\s\S]*?^\}/m)[0]);
  const pages = read("pages.js");
  run(pages.slice(pages.indexOf("function renderProjbar()"), pages.indexOf("  const v = S.route.view, hasWork")) + "}");
  context.renderRail = () => { $("#railMine").innerHTML = run("railMineHTML()"); };
  context.refreshChrome = () => { context.renderRail(); context.renderProjbar(); };
  const open = () => { S.shelfPage = run("parseShelfPage(location.hash)"); run("render()"); };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const activate = selector => {
    const el = $(selector);
    assert.ok(el, selector);
    return run("ACT")[el.dataset.act](el);
  };
  return { context, document, $, S, view, calls, timers, events, run, open, settle, activate, storage:() => stored };
}

test("Dashboard is an outside route with a marked rail entry on this PenEcho only", DASHBOARD_OPTS, async () => {
  const ui = load();
  assert.equal(ui.run("parseShelfPage('#dashboard')"), "dashboard");
  assert.equal(ui.run("parseShelfPage('#dashboard/other')"), false);
  assert.equal(ui.run("hashToRoute('#Pen%20Echo/line/ready%2Fone').route.line"), "ready/one");
  ui.context.location.hash = "#Pen%20Echo";
  ui.context.renderRail();
  assert.equal(ui.$("#railMine .rail-item").classList.contains("rail-dashboard"), true);
  assert.ok(ui.$(".rail-dashboard .dash-rail-dot"));
  assert.equal(ui.$(".rail-dashboard [aria-current]"), null);
  assert.equal(ui.calls.length, 0);
  ui.activate('[data-act="open-dashboard"]');
  assert.equal(ui.context.location.hash, "#dashboard");
  ui.S.route = { view:"schedules" };
  ui.context.project = () => ({ id:line.project });
  ui.open();
  await ui.settle();
  assert.ok(ui.$('.rail-dashboard [aria-current="page"]'));
  assert.equal(ui.$("#projbar .dash-title").textContent, "Dashboard");
  const hosted = load({ hosted:true });
  assert.equal(hosted.run("outsidePage('#dashboard')"), false);
  hosted.context.renderRail();
  assert.equal(hosted.$(".rail-dashboard"), null);
  assert.equal(hosted.calls.length, 0);
});

test("Dashboard renders the report and direct links, and switches chart metrics locally", DASHBOARD_OPTS, async () => {
  const ui = load();
  ui.open();
  assert.match(ui.view.textContent, /Loading Dashboard/);
  await ui.settle();
  assert.deepEqual(ui.calls.map(c => c.url), ["/dashboard?days=30"]);
  assert.deepEqual([...ui.view.querySelectorAll(".dash-kpi-value")].map(el => el.textContent), ["3", "1", "9", "19K"]);
  assert.match(ui.$(".dash-say").textContent, /1 waiting for your answer · 1 working now · 2 to review/);
  assert.match(ui.$('[data-kpi="tokens"]').textContent, /Cost \$0.12/);
  assert.equal(ui.$(".dash-row.is-working").getAttribute("href"), "#Pen%20Echo/line/active");
  assert.equal(ui.$(".dash-row.is-answer").getAttribute("href"), "#Pen%20Echo/line/waiting");
  const review = ui.$('.dash-row.is-review[href$="/ready%2Fone"]');
  assert.equal(review.querySelector("strong").textContent, line.title);
  assert.deepEqual([...ui.view.querySelectorAll(".dash-row:not(.dash-recent)")].map(el => el.className.match(/is-(\w+)/)[1]), ["answer", "working", "review"]);
  ui.activate('[data-kpi="working"]');
  assert.deepEqual([...ui.view.querySelectorAll(".dash-row:not(.dash-recent)")].map(el => el.className.match(/is-(\w+)/)[1]), ["working"]);
  ui.activate('.dash-filter [data-filter="needs"]');
  assert.deepEqual([...ui.view.querySelectorAll(".dash-row:not(.dash-recent)")].map(el => el.className.match(/is-(\w+)/)[1]), ["answer", "review"]);
  assert.equal(ui.$('.dash-filter [data-filter="needs"]').getAttribute("aria-pressed"), "true");
  assert.equal(ui.$(".dash-projects a").getAttribute("href"), "#Pen%20Echo");
  assert.equal(ui.$(".dash-recent").getAttribute("href"), "#Pen%20Echo/line/ready%2Fone/work-1");
  assert.equal(ui.$(".dash-recent strong").textContent, line.title);
  assert.match(ui.$(".dash-recent small").textContent, /Pen & Echo·Build dashboard/);
  assert.deepEqual([...ui.view.querySelectorAll(".dash-share i")].map(el => el.getAttribute("style").match(/flex-grow:(\d+)/)[1]), ["6", "3"]);
  assert.match(ui.$(".dash-agents").textContent, /Codex\s*6\s*67%/);
  assert.match(ui.$(".dash-models").textContent, /gpt-6.2-sol/);
  assert.match(ui.$(".dash-runtime").textContent, /PenEcho Desktop\s*Running\s*Version\s*1\.5\.1\s*Uptime\s*1 h 31 min\s*Memory used\s*184 MB\s*Port\s*3889/);
  assert.equal(ui.view.querySelectorAll(".dash-day").length, 2);
  assert.equal(ui.view.querySelectorAll(".dash-day:last-child .dash-bar i").length, 2);
  assert.match(ui.$(".dash-day:last-child").getAttribute("aria-label"), /Codex 6 · Claude Code 3/);
  ui.activate('[data-day="2026-12-04"]');
  assert.equal(ui.$('[data-day="2026-12-04"]').getAttribute("aria-pressed"), "true");
  assert.equal(ui.$("#dashboardTip").hidden, false);
  assert.equal(ui.$("#dashboardTip .dash-tip-value").textContent, "0");
  ui.activate('.dash-chart [data-metric="tokens"]');
  assert.equal(ui.view.querySelectorAll('.dash-bar i[style*="--dash-mark"]').length, 0);
  assert.equal(ui.$(".dash-total").textContent, "19K");
  assert.match(ui.$(".dash-day:last-child").getAttribute("aria-label"), /Tokens 19K/);
  ui.activate('.dash-chart [data-metric="costUsd"]');
  assert.match(ui.$(".dash-day:last-child").getAttribute("aria-label"), /Cost \$0.12/);
  assert.equal(ui.calls.length, 1);
});

test("Dashboard keeps the period and cancels requests when hidden or leaving", DASHBOARD_OPTS, async () => {
  let finish;
  const ui = load({ stored:"0", answer:url => url.endsWith("days=0") ? new Promise(resolve => { finish = resolve; }) : fixture });
  ui.open();
  assert.deepEqual(ui.calls.map(c => c.url), ["/dashboard?days=0"]);
  assert.equal(ui.$('#projbar [aria-pressed="true"]').textContent, "All");
  await ui.activate('[data-days="7"]');
  assert.equal(ui.calls[0].signal.aborted, true);
  assert.equal(ui.storage(), "7");
  assert.equal(ui.$('#projbar [aria-pressed="true"]').textContent, "7D");
  finish({ held:true });
  await ui.settle();
  assert.equal(ui.$(".dash-kpi-value").textContent, "3");
  assert.equal([...ui.timers.values()][0].delay, 15000);
  ui.document.hidden = true;
  ui.document.dispatchEvent(new ui.context.window.Event("visibilitychange"));
  assert.equal(ui.timers.size, 0);
  assert.equal(ui.calls.length, 2);
  ui.document.hidden = false;
  ui.document.dispatchEvent(new ui.context.window.Event("visibilitychange"));
  assert.equal(ui.calls.length, 3);
  ui.context.location.hash = "#Pen%20Echo";
  ui.open();
  assert.equal(ui.calls[2].signal.aborted, true);
  await ui.settle();
  assert.equal(ui.timers.size, 0);
});

test("Dashboard distinguishes empty projects, empty Works, held folders, and a retryable error", DASHBOARD_OPTS, async () => {
  const empty = { ...fixture, totals:zeros, daily:[], projects:[], agents:[], models:[], now:[], review:[], recent:[] };
  const noProjects = load({ answer:() => empty });
  noProjects.open();
  await noProjects.settle();
  assert.match(noProjects.view.textContent, /No projects yet/);
  const noWorks = load({ answer:() => ({ ...empty, projects:fixture.projects }) });
  noWorks.open();
  await noWorks.settle();
  assert.match(noWorks.$(".dash-chart").textContent, /No Works in this period/);
  const held = load({ answer:() => ({ held:true }) });
  held.open();
  await held.settle();
  assert.match(held.view.textContent, /access to its folder/);
  assert.equal(held.$(".dash-kpis"), null);
  let failed = true;
  const problem = load({ answer:() => { if (failed) throw new Error("offline"); return fixture; } });
  problem.open();
  await problem.settle();
  assert.match(problem.view.textContent, /Could not load Dashboard/);
  assert.equal(problem.$(".dash-kpis"), null);
  failed = false;
  await problem.activate('[data-act="dashboard-retry"]');
  assert.equal(problem.$(".dash-error"), null);
  assert.ok(problem.$(".dash-kpis"));
});
