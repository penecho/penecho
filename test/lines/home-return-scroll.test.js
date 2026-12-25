require("../helpers/safety.js");
"use strict";
// Coming back to a project's Home from a Task keeps the Home where the person left it. Only Back to a Task opened from
// All tasks scrolls to its row (and flies back to it); every other return leaves the Home's own scroll alone.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const readLines = name => require("../helpers/source.js").page(`${name}.js`);

function makeStorage() {
  const store = new Map();
  return { getItem:k => (store.has(k) ? store.get(k) : null), setItem:(k, v) => store.set(String(k), String(v)), removeItem:k => store.delete(k) };
}

const makeLine = id => ({ id, slug:id, title:`Task ${id}`, status:"done", updatedAt:0, stations:[], ask:{ text:"", files:[], later:[] }, result:{ text:"", files:[] } });

function makeApp() {
  const p = { id:"proj-1", name:"Test Project", lines:[makeLine("t1"), makeLine("t2")], landed:[], backlog:[], files:[], notes:[], pictures:[], vault:{ path:"/tmp/proj-1" } };
  const { document, window } = parseHTML('<html><body><div id="view"></div><div id="switcher" hidden><div id="swList"></div><div id="swPreview"></div></div><div id="lightbox" hidden></div><div id="projbar"></div><div id="rail"></div></body></html>');
  const listeners = new Map();
  const shown = [], flights = [];
  const history = { state:null, replaceState(state) { this.state = state; }, pushState(state) { this.state = state; } };
  const ctx = {
    window, document, console, Math, Number, String, Array, Object, Set, Map, WeakMap, JSON, Promise, RegExp, Intl, Error, Date, URL, URLSearchParams, encodeURIComponent, decodeURIComponent,
    CSS:{ escape:s => String(s).replace(/[^a-zA-Z0-9_-]/g, "\\$&") },
    HOSTED:false, EMBED:null, ACT:{}, SEND:{}, AGENTS:{}, SHEET:null, navigationTransition:0,
    Pano:{ mount() {}, update() {} },
    localStorage:makeStorage(), sessionStorage:makeStorage(),
    location:{ hash:"", assign() {} },
    history,
    navigator:{ platform:"MacIntel", userAgent:"" },
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    setTimeout:() => 1, clearTimeout() {}, setInterval:() => 1, clearInterval() {}, requestAnimationFrame() {},
    $:(s, r = document) => r.querySelector(s),
    $$:(s, r = document) => [...r.querySelectorAll(s)],
    esc:v => String(v ?? ""),
    ic:() => "<svg></svg>",
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    embedKeeps:() => true, embedRailOnly:() => false, embedShown() {},
    settingsUp:() => false, dropSettingsModal() {}, renderSettingsModal() {},
    renderRail() {}, renderProjbar() {}, refreshChrome() {}, refreshTray() {}, renderTray() {},
    wireComposers() {}, unmountLine() {}, mountLine() {}, closeMenu() {}, hideStopCard() {},
    rememberBoxes() {}, keepRail() {}, keepPage() {}, disconnectEventBus() {},
    endFlight() {}, rememberProjectRoute() {}, hostedAddress() {}, captureProjectPosition() {}, boxUrls() {}, rememberTabs() {},
    lineOrchestratorOrigin:() => null,
    homeShape:() => "lines", showsMap:() => false,
    lineHTML:(_p, r) => `<div id="linePage" data-line="${r.line}"></div>`,
    homeHTML:() => '<div class="page home"></div>',
    refreshDesk() {},
    topicsPageHTML:() => "", canvasesHTML:() => "", statsHTML:() => "", orchestratorHTML:() => "",
    memoryHTML:() => "", vaultHTML:() => "", findHTML:() => "", archiveHTML:() => "",
    deletedHTML:() => "", settingsHTML:() => "", newLineHTML:() => "", docHTML:() => "",
    markupHTML:() => "", schedulesPageHTML:() => "", challengersPageHTML:() => "", skillsPageHTML:() => "",
    // Spies: where the Home is scrolled to the Task's row, and the flight back to it.
    showRow:id => shown.push(id),
    flightToHome:id => () => flights.push(id),
    flightToLine:() => null,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(readLines("state"), ctx);
  ctx.api = () => Promise.resolve({});
  vm.runInContext(readLines("navigation"), ctx);
  vm.runInContext(readLines("main").replace(/\bboot\(\);\s*$/, ""), ctx);
  // Stubbed after main.js loads so its real versions don't need the whole app.
  Object.assign(ctx, { showRow:id => shown.push(id), flightToHome:id => () => flights.push(id), flightToLine:() => null, endFlight() {} });
  const S = vm.runInContext("S", ctx);
  S.cur = p.id;
  S.data[p.id] = p;
  S.projects = [{ id:p.id, name:p.name }];
  return { ctx, S, p, shown, flights, listeners, history };
}

async function browserGo(app, hash) {
  app.ctx.location.hash = hash;
  for (const fn of app.listeners.get("hashchange") || []) await fn();
}

test("Home button from a Task opened from Recent tasks or the sidebar keeps the Home's scroll", () => {
  const app = makeApp();
  app.ctx.go({ view:"home" }, { read:true });
  app.ctx.go({ view:"line", line:"t1" }, { read:true });   // not from All tasks: no homeLinesOrigin
  app.ctx.go({ view:"home" }, { read:true });
  assert.deepEqual(app.shown, [], "plain Home return does not scroll to the Task's row");
  app.ctx.go({ view:"line", line:"t2" }, { read:true });
  app.ctx.go({ view:"home" }, { back:true, read:true });   // the page's Back, but the Task was not opened from All tasks
  assert.deepEqual(app.shown, [], "Back to a Task not opened from All tasks does not scroll to its row");
  assert.deepEqual(app.flights, []);
});

test("Back to a Task opened from All tasks shows its row at once, with no flight", () => {
  const app = makeApp();
  app.ctx.go({ view:"line", line:"t1" }, { read:true, restoredHomeLinesOrigin:{ project:"proj-1", line:"t1" } });
  app.ctx.go({ view:"home" }, { back:true, read:true });
  assert.deepEqual(app.shown, ["t1"]);
  assert.deepEqual(app.flights, [], "opening or leaving a Task never animates (owner, 2026-12-17)");
});

test("browser Back to Home keeps the scroll unless the Task was opened from All tasks", async () => {
  const app = makeApp();
  app.ctx.bindGlobal();
  assert.ok(app.listeners.get("hashchange")?.length, "hashchange handler bound");
  app.ctx.go({ view:"line", line:"t1" }, { read:true });
  await browserGo(app, "#proj-1");
  assert.equal(app.S.route.view, "home");
  assert.deepEqual(app.shown, [], "browser Back from a Task not opened from All tasks keeps the Home's scroll");

  app.ctx.go({ view:"line", line:"t2" }, { read:true, restoredHomeLinesOrigin:{ project:"proj-1", line:"t2" } });
  await browserGo(app, "#proj-1");
  assert.deepEqual(app.shown, ["t2"], "browser Back to a Task opened from All tasks shows its row");
  assert.deepEqual(app.flights, [], "and does not fly back");
});
