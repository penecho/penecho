require("../helpers/safety.js");
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const readLines = name => require("../helpers/source.js").page(`${name}.js`);
const plain = v => JSON.parse(JSON.stringify(v));

function makeStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    getItem(key) { return store.has(key) ? store.get(key) : null; },
    setItem(key, value) { store.set(String(key), String(value)); },
    removeItem(key) { store.delete(String(key)); },
  };
}

function makeStateContext({ storage = makeStorage(), hosted = false, projectObj = null, apiImpl = null, domHtml = '<html><body><div id="view"><div id="hmRecent"></div></div></body></html>' } = {}) {
  const { document, window } = parseHTML(domHtml);
  const listeners = new Map();
  const ctx = {
    window, document, console, Math, Number, String, Array, Object, Set, Map, WeakMap, JSON, Promise, RegExp, Intl, Error, Date, URL, URLSearchParams, encodeURIComponent, decodeURIComponent,
    CSS:{ escape:s => String(s).replace(/[^a-zA-Z0-9_-]/g, "\\$&") },
    HOSTED:hosted, EMBED:null, ACT:{}, SEND:{}, Pano:{ mount() {}, update() {} }, AGENTS:{},
    localStorage:storage,
    sessionStorage:makeStorage(),
    location:{ hash:"", assign() {} },
    history:{ state:null, replaceState() {} },
    navigator:{ platform:"MacIntel", userAgent:"" },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    setTimeout:(fn) => { return 1; }, clearTimeout() {}, setInterval:() => 1, clearInterval() {}, requestAnimationFrame() {},
    $:(s, r = document) => r.querySelector(s),
    $$:(s, r = document) => [...r.querySelectorAll(s)],
    esc:v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c])),
    ic:(name = "", size = 16) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    renderRail() {},
    refreshAfterChange() {},
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(readLines("state"), ctx);
  const S = vm.runInContext("S", ctx);
  if (apiImpl) ctx.api = apiImpl;
  if (projectObj) {
    S.cur = projectObj.id;
    S.data[projectObj.id] = projectObj;
  }
  return { ctx, S, storage, document, listeners };
}

function makeLine(id, extra = {}) {
  return {
    id,
    slug:id,
    title:extra.title || `Task ${id}`,
    status:extra.status || "done",
    updatedAt:extra.updatedAt ?? 0,
    lastActivityAt:extra.lastActivityAt ?? 0,
    statusAt:extra.statusAt ?? 0,
    archived:Boolean(extra.archived),
    closed:Boolean(extra.closed),
    orchOwned:Boolean(extra.orchOwned),
    stations:extra.stations || [],
    ask:{ text:"", files:[], later:[] },
    result:{ text:"", files:[] },
    ...extra,
  };
}

function makeProject(lines, extra = {}) {
  return {
    id:"proj-1",
    name:"Test Project",
    lines,
    landed:extra.landed || [],
    backlog:extra.backlog || [],
    files:[],
    notes:[],
    pictures:[],
    vault:{ path:"/tmp/proj-1" },
    ...extra,
  };
}

test("recentVisitedLines returns up to 20 items with Tier-1 explicit visits first and Tier-2 backfill after", () => {
  const base = 1_700_000_000_000;
  const lines = Array.from({ length:26 }, (_, i) =>
    makeLine(`task-${String(i + 1).padStart(2, "0")}`, { updatedAt:base + (i + 1) * 1000 })
  );
  const p = makeProject(lines);
  const { ctx } = makeStateContext({ projectObj:p, hosted:true });

  ctx.recordLineVisit(p.id, "task-02", base + 500_000);
  ctx.recordLineVisit(p.id, "task-05", base + 900_000);
  ctx.recordLineVisit(p.id, "task-01", base + 700_000);

  const items = ctx.recentVisitedLines(p);
  assert.equal(items.length, 20);
  assert.deepEqual(plain(items.slice(0, 3).map(x => ({ id:x.l.id, at:x.at, visited:x.visited }))), [
    { id:"task-05", at:base + 900_000, visited:true },
    { id:"task-01", at:base + 700_000, visited:true },
    { id:"task-02", at:base + 500_000, visited:true },
  ]);
  // Remaining 17 items are Tier-2 backfill sorted by activity DESC (task-26 down to task-10)
  const rest = items.slice(3);
  assert.equal(rest.length, 17);
  assert.ok(rest.every(x => x.visited === false));
  assert.equal(rest[0].l.id, "task-26");
  assert.equal(rest[rest.length - 1].l.id, "task-10");
  // Respects explicit limit
  assert.equal(ctx.recentVisitedLines(p, 5).length, 5);
});

test("visiting a 30-day-old finished Task immediately promotes it to index 0 with visited:true", () => {
  const now = 1_750_000_000_000;
  const thirtyDaysAgo = now - 30 * 86400_000;
  const freshLines = Array.from({ length:22 }, (_, i) =>
    makeLine(`fresh-${i + 1}`, { updatedAt:now - (i + 1) * 60_000, status:"working" })
  );
  const oldFinished = makeLine("old-finished", {
    title:"30-day-old finished task",
    status:"done",
    landed:true,
    updatedAt:thirtyDaysAgo,
    lastActivityAt:thirtyDaysAgo,
  });
  const p = makeProject([...freshLines, oldFinished]);
  const { ctx } = makeStateContext({ projectObj:p, hosted:true });

  const before = ctx.recentVisitedLines(p, 20);
  assert.equal(before.length, 20);
  assert.ok(!before.some(x => x.l.id === "old-finished"), "30-day-old task is outside top 20 before visit");

  ctx.recordLineVisit(p.id, "old-finished", now);
  const after = ctx.recentVisitedLines(p, 20);
  assert.equal(after.length, 20);
  assert.equal(after[0].l.id, "old-finished");
  assert.equal(after[0].at, now);
  assert.equal(after[0].visited, true);
});

test("Tier-2 backfill prioritizes already-read Tasks, uses latest ask/activity timestamp, and excludes orchOwned Subtasks", () => {
  const base = 1_750_000_000_000;
  const orchSubtask = makeLine("orch-sub", {
    orchOwned:true,
    updatedAt:base + 999_000,
    lastActivityAt:base + 999_000,
  });
  const readOlder = makeLine("read-older", { updatedAt:base + 10_000 });
  const readNewerAsk = makeLine("read-newer-ask", {
    updatedAt:base + 5_000,
    stations:[
      { kind:"ask", startedAt:base + 20_000, unsent:false },
      { kind:"ask", startedAt:base + 900_000, unsent:true },
      { kind:"ask", startedAt:base + 800_000, finishedAsk:true },
    ],
  });
  const markedUnread = makeLine("marked-unread", { updatedAt:base + 500_000 });
  const unreadNewer = makeLine("unread-newer", {
    updatedAt:base + 1_000,
    stations:[{ kind:"ask", when:"2026-12-10 12:30" }],
  });
  const unreadFallback = makeLine("unread-fallback", { statusAt:base + 50_000 });

  const storage = makeStorage({
    "penecho-line-reads-v1":JSON.stringify({
      "proj-1:read-older":"rev-1",
      "proj-1:read-newer-ask":"rev-2",
      "proj-1:orch-sub":"rev-3",
      "proj-1:marked-unread":"__unread__",
    }),
  });
  const p = makeProject([orchSubtask, readOlder, readNewerAsk, markedUnread, unreadNewer, unreadFallback]);
  const { ctx } = makeStateContext({ storage, projectObj:p, hosted:true });

  const items = ctx.recentVisitedLines(p, 20);
  const ids = plain(items.map(x => x.l.id));
  assert.ok(!ids.includes("orch-sub"), "background Orchestrator Subtask must not pollute Tier-2 backfill");
  // Read tasks first (read-newer-ask @ base+20_000 before read-older @ base+10_000)
  assert.deepEqual(ids.slice(0, 2), ["read-newer-ask", "read-older"]);
  assert.equal(items[0].at, base + 20_000);
  // Marked-unread is NOT prioritized as read; unread tasks follow by activity DESC
  assert.ok(ids.indexOf("marked-unread") >= 2);
  assert.ok(ids.includes("unread-newer"));
  assert.ok(ids.includes("unread-fallback"));
  assert.ok(items.every(x => x.visited === false));

  // Explicitly visiting an orchOwned Subtask promotes it via Tier 1
  ctx.recordLineVisit(p.id, "orch-sub", base + 2_000_000);
  const afterVisit = ctx.recentVisitedLines(p, 20);
  assert.equal(afterVisit[0].l.id, "orch-sub");
  assert.equal(afterVisit[0].visited, true);
});

test("recentVisitedLines excludes archived and closed tasks even when explicitly visited", () => {
  const now = 1_750_000_000_000;
  const active = makeLine("active-1", { updatedAt:now - 10_000 });
  const archived = makeLine("arch-1", { archived:true, updatedAt:now });
  const closed = makeLine("closed-1", { closed:true, updatedAt:now });
  const p = makeProject([active, closed], { landed:[archived] });
  const { ctx } = makeStateContext({ projectObj:p, hosted:true });

  ctx.recordLineVisit(p.id, "arch-1", now + 5000);
  ctx.recordLineVisit(p.id, "closed-1", now + 4000);
  ctx.recordLineVisit(p.id, "active-1", now + 1000);

  const items = ctx.recentVisitedLines(p, 20);
  assert.deepEqual(plain(items.map(x => x.l.id)), ["active-1"]);
});

test("renameLineVisit migrates visit timestamp keeping Math.max and persists to localStorage", () => {
  const storage = makeStorage();
  const p = makeProject([makeLine("temp-1"), makeLine("real-slug")]);
  const { ctx } = makeStateContext({ storage, projectObj:p, hosted:true });

  ctx.recordLineVisit(p.id, "temp-1", 5000);
  ctx.recordLineVisit(p.id, "real-slug", 3000);
  ctx.renameLineVisit(p.id, "temp-1", "real-slug");

  const visits = ctx.projectLineVisits(p);
  assert.equal("temp-1" in visits, false);
  assert.equal(visits["real-slug"], 5000);
  const persisted = JSON.parse(storage.getItem("penecho-line-visits-v1"));
  assert.equal(persisted[p.id]["real-slug"], 5000);
  assert.equal("temp-1" in persisted[p.id], false);
});

test("syncLineVisits merges with Math.max, trims to LINE_VISITS_MAX, accepts object or id, and reports changed accurately", () => {
  const storage = makeStorage();
  const p = makeProject([]);
  const { ctx } = makeStateContext({ storage, projectObj:p, hosted:true });

  ctx.recordLineVisit(p.id, "a", 2000);
  ctx.recordLineVisit(p.id, "b", 1000);

  // Older or equal timestamps produce no change
  assert.equal(ctx.syncLineVisits(p, { a:1500, b:1000 }), false);
  assert.equal(ctx.syncLineVisits(p.id, { a:2000 }), false);
  assert.equal(ctx.syncLineVisits(p, {}), false);
  assert.equal(ctx.syncLineVisits(null, { a:9000 }), false);

  // Newer timestamp and new slug merge via Math.max (accepting projectId string)
  assert.equal(ctx.syncLineVisits(p.id, { a:1500, b:3000, c:2500 }), true);
  assert.deepEqual(plain(ctx.projectLineVisits(p)), { b:3000, c:2500, a:2000 });
  const stored = JSON.parse(storage.getItem("penecho-line-visits-v1"));
  assert.deepEqual(stored[p.id], { b:3000, c:2500, a:2000 });

  // Trims to LINE_VISITS_MAX (40)
  const many = {};
  for (let i = 1; i <= 50; i++) many[`l-${i}`] = 10_000 + i;
  assert.equal(ctx.syncLineVisits(p, many), true);
  const trimmed = ctx.projectLineVisits(p);
  assert.equal(Object.keys(trimmed).length, 40);
  assert.equal(trimmed["l-50"], 10_050);
  assert.equal(trimmed["l-11"], 10_011);
  assert.equal("l-10" in trimmed, false);

  // Server entry older than all 40 kept entries causes no change
  assert.equal(ctx.syncLineVisits(p, { "too-old":1 }), false);
});

test("sendLineVisit sends seed once on first handover, merges server visits, refreshes #hmRecent on home, and swallows errors", async () => {
  const storage = makeStorage({
    "penecho-line-visits-v1":JSON.stringify({ "proj-1":{ "prior-task":1000 } }),
  });
  const p = makeProject([
    makeLine("prior-task", { title:"Prior Task", updatedAt:100 }),
    makeLine("clicked-task", { title:"Clicked Task", updatedAt:200 }),
    makeLine("other-win-task", { title:"Other Window Task", updatedAt:300 }),
  ]);
  const calls = [];
  let responseImpl = async (url, opts) => {
    calls.push({ url, opts });
    return { ok:true, visits:{ "other-win-task":9000, "clicked-task":5000, "prior-task":1000 } };
  };
  const { ctx, S, document } = makeStateContext({
    storage,
    projectObj:p,
    hosted:false,
    apiImpl:(url, opts) => responseImpl(url, opts),
  });
  let recentRenders = 0;
  ctx.recentLinesHTML = proj => {
    recentRenders++;
    const list = ctx.recentVisitedLines(proj, 20);
    return `<ul>${list.map(x => `<li data-id="${x.l.id}">${x.l.title}</li>`).join("")}</ul>`;
  };
  S.route = { view:"home" };

  // First call: sends visits + seed, marks LINE_VISITS_GIVEN_KEY, merges other-win-task, refreshes #hmRecent
  ctx.recordLineVisit(p.id, "clicked-task", 5000);
  await new Promise(r => setImmediate(r));

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/projects/proj-1/visits");
  assert.equal(calls[0].opts.method, "POST");
  assert.deepEqual(plain(calls[0].opts.body.visits), { "clicked-task":5000 });
  assert.deepEqual(plain(calls[0].opts.body.seed), { "clicked-task":5000, "prior-task":1000 });
  assert.deepEqual(JSON.parse(storage.getItem("penecho-line-visits-given-v1")), ["proj-1"]);
  assert.equal(ctx.projectLineVisits(p)["other-win-task"], 9000);
  assert.equal(recentRenders, 1);
  assert.match(document.querySelector("#hmRecent").innerHTML, /^<ul><li data-id="other-win-task">/);

  // Second call: already handed over, so no seed is sent
  const ok2 = await ctx.sendLineVisit(p.id, "clicked-task", 10_000);
  assert.equal(ok2, true);
  assert.equal(calls.length, 2);
  assert.deepEqual(plain(calls[1].opts.body), { visits:{ "clicked-task":10_000 } });

  // Graceful failure on 404 / network error on a new project: does not throw and does not mark handed over
  responseImpl = async () => { throw Object.assign(new Error("Not found"), { status:404 }); };
  const okFail = await ctx.sendLineVisit("proj-old-server", "line-x", 4000);
  assert.equal(okFail, false);
  assert.ok(!JSON.parse(storage.getItem("penecho-line-visits-given-v1")).includes("proj-old-server"));

  // HOSTED skips POST entirely
  const hostedCalls = [];
  const { ctx:hostedCtx } = makeStateContext({
    hosted:{ base:"/cloud" },
    projectObj:p,
    apiImpl:async (...args) => { hostedCalls.push(args); return { ok:true }; },
  });
  hostedCtx.recordLineVisit(p.id, "clicked-task", 7000);
  await new Promise(r => setImmediate(r));
  assert.equal(hostedCalls.length, 0);
  assert.equal(hostedCtx.projectLineVisits(p)["clicked-task"], 7000);
});

test("navigating to a Task route records visit and returning to Home updates #hmRecent immediately without waiting for server POST", async () => {
  let clock = 1_750_000_000_000;
  const FakeDate = class extends Date {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  };
  const oldTask = makeLine("old-task", { title:"Old Finished Task", status:"done", updatedAt:clock - 30 * 86400_000 });
  const newTask = makeLine("new-task", { title:"Brand New Task", status:"working", updatedAt:clock - 1000 });
  const p = makeProject([oldTask, newTask]);
  const storage = makeStorage();
  const { document, window } = parseHTML('<html><body><div id="view"></div><div id="switcher" hidden><div id="swList"></div><div id="swPreview"></div></div><div id="lightbox" hidden></div><div id="projbar"></div><div id="rail"></div></body></html>');

  let resolvePost;
  const pendingPost = new Promise(r => { resolvePost = r; });
  const postCalls = [];

  const ctx = {
    window, document, console, Math, Number, String, Array, Object, Set, Map, WeakMap, JSON, Promise, RegExp, Intl, Error, Date:FakeDate, URL, URLSearchParams, encodeURIComponent, decodeURIComponent,
    CSS:{ escape:s => String(s).replace(/[^a-zA-Z0-9_-]/g, "\\$&") },
    HOSTED:false, EMBED:null, ACT:{}, SEND:{}, AGENTS:{},
    Pano:{ mount() {}, update() {} },
    SHEET:null,
    navigationTransition:0,
    localStorage:storage,
    sessionStorage:makeStorage(),
    location:{ hash:"", assign() {} },
    history:{ state:null, replaceState() {} },
    navigator:{ platform:"MacIntel", userAgent:"" },
    addEventListener() {},
    setTimeout:() => 1, clearTimeout() {}, setInterval:() => 1, clearInterval() {}, requestAnimationFrame() {},
    $:(s, r = document) => r.querySelector(s),
    $$:(s, r = document) => [...r.querySelectorAll(s)],
    esc:v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c])),
    ic:(name = "", size = 16) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    // Minimal stubs required by main.js go()/render()
    embedKeeps:() => true, embedRailOnly:() => false, embedShown() {},
    settingsUp:() => false, dropSettingsModal() {}, renderSettingsModal() {},
    renderRail() {}, renderProjbar() {}, refreshChrome() {}, refreshTray() {}, renderTray() {},
    wireComposers() {}, unmountLine() {}, mountLine() {}, closeMenu() {}, hideStopCard() {},
    endFlight() {}, showRow() {}, rememberProjectRoute() {}, hostedAddress() {},
    lineOrchestratorOrigin:() => null,
    homeShape:() => "lines", showsMap:() => false,
    lineHTML:(_p, r) => `<div id="linePage" data-line="${r.line}"></div>`,
    homeHTML:proj => `<div class="page home"><div id="hmRecent">${ctx.recentLinesHTML(proj)}</div><div id="hmWeek"></div></div>`,
    recentLinesHTML:proj => `<ol>${ctx.recentVisitedLines(proj, 20).map(x => `<li data-line="${x.l.id}">${x.l.title}</li>`).join("")}</ol>`,
    refreshDesk() {
      const host = document.querySelector("#hmRecent");
      const cur = vm.runInContext("project()", ctx);
      if (host && cur) host.innerHTML = ctx.recentLinesHTML(cur);
    },
    topicsPageHTML:() => "", canvasesHTML:() => "", statsHTML:() => "", orchestratorHTML:() => "",
    memoryHTML:() => "", vaultHTML:() => "", findHTML:() => "", archiveHTML:() => "",
    deletedHTML:() => "", settingsHTML:() => "", newLineHTML:() => "", docHTML:() => "",
    markupHTML:() => "", schedulesPageHTML:() => "", challengersPageHTML:() => "", skillsPageHTML:() => "",
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(readLines("state"), ctx);
  // Override api so POST /visits stays pending to prove zero round-trip wait
  ctx.api = (url, opts) => {
    if (url.endsWith("/visits")) {
      postCalls.push({ url, opts });
      return pendingPost;
    }
    return Promise.resolve({});
  };
  const mainSource = readLines("main").replace(/\bboot\(\);\s*$/, "");
  vm.runInContext(mainSource, ctx);

  const S = vm.runInContext("S", ctx);
  S.cur = p.id;
  S.data[p.id] = p;
  S.projects = [{ id:p.id, name:p.name }];

  // Open the 30-day-old Task via go()
  clock += 1000;
  ctx.go({ view:"line", line:"old-task" }, { read:true });
  assert.equal(postCalls.length, 1, "POST /visits fired immediately on entering Task route");

  // Immediately navigate back to Home while POST /visits is still unresolved
  ctx.go({ view:"home" }, { read:true });
  const firstLi = document.querySelector("#hmRecent li");
  assert.ok(firstLi, "#hmRecent rendered on Home");
  assert.equal(firstLi.getAttribute("data-line"), "old-task", "visited Task is immediately #1 on Home before server POST finishes");

  // Switch to new-task at a later timestamp and navigate back to Home
  clock += 5000;
  ctx.go({ view:"line", line:"new-task" }, { read:true });
  assert.equal(postCalls.length, 2);
  ctx.go({ view:"home" }, { read:true });
  const orderedIds = [...document.querySelectorAll("#hmRecent li")].map(li => li.getAttribute("data-line"));
  assert.deepEqual(orderedIds, ["new-task", "old-task"]);

  // recordOpenedLine ignores non-project overlays (newPage / quickStart / shelfPage)
  S.route = { view:"line", line:"old-task" };
  S.shelfPage = "settings";
  clock += 5000;
  ctx.recordOpenedLine(p);
  assert.equal(postCalls.length, 2, "overlay route does not record a false visit");
  S.shelfPage = false;

  resolvePost({ ok:true, visits:{ "old-task":clock - 10_000 } });
  await new Promise(r => setImmediate(r));
});
