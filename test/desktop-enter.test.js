"use strict";
const { parseHTML } = require("./helpers/dom.js");
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), vm = require("node:vm");

const openingSource = fs.readFileSync(require.resolve("../public/lines/opening.js"), "utf8");

function storage(items = new Map()) {
  return { getItem:key => items.get(key) ?? null, setItem:(key, value) => items.set(key, value), removeItem:key => items.delete(key) };
}

function film({ launch = "launch-one", self = false, reduced = false, time = 10000, sessionStorage = storage() } = {}) {
  const { document } = parseHTML("<html><body></body></html>");
  document.cookie = "penecho-boot=test";
  document.currentScript = { dataset:{ play:self ? "self" : "" } };
  const timers = new Map(), frames = [], events = {};
  let now = time, nextTimer = 0, show;
  const whenShown = new Promise(resolve => { show = resolve; });
  const window = { penechoDesktop:{ whenStartupVisible:() => whenShown } };
  window.top = window;
  vm.runInNewContext(openingSource, {
    window, document, sessionStorage, localStorage:storage(), URLSearchParams,
    location:{ search:`?desktopLaunch=${launch}` }, navigator:{}, matchMedia:query => ({ matches:reduced && query.includes("reduced-motion") }),
    Date:class extends Date { static now() { return now; } }, innerWidth:1440, innerHeight:900,
    addEventListener:(key, listener) => { events[key] = listener; }, removeEventListener:key => { delete events[key]; },
    setTimeout:(callback, ms) => { const id = ++nextTimer; timers.set(id, { callback, at:now + ms }); return id; },
    clearTimeout:id => timers.delete(id), requestAnimationFrame:callback => frames.push(callback),
  });
  const advance = ms => {
    now += ms;
    for (const [id, timer] of timers) if (timer.at <= now) { timers.delete(id); timer.callback(); }
  };
  return { opening:window.PenEchoOpening, root:() => document.getElementById("peOpening"), sessionStorage, show, advance, frames, events };
}

test("desktop holds the first frame and the route until the native window shows and the film settles", async () => {
  const f = film();
  assert.equal(f.opening.wanted(), true);
  f.opening.play({ waitForWindow:true });
  let settled = false;
  const readyToLeave = f.opening.settled().then(() => { settled = true; });
  f.advance(5000);
  assert.equal(f.root().classList.contains("po-paused"), true);
  assert.equal(settled, false);
  f.show(true);
  await Promise.resolve();
  f.frames.shift()();
  assert.equal(f.root().classList.contains("po-paused"), true);
  f.frames.shift()();
  assert.equal(f.root().classList.contains("po-paused"), false);
  f.advance(1999);
  await Promise.resolve();
  assert.equal(settled, false);
  f.advance(1);
  await readyToLeave;
  assert.equal(f.root().classList.contains("po-out"), false);
  const carried = film({ self:true, time:17000, sessionStorage:f.sessionStorage });
  assert.equal(carried.root().style.getPropertyValue("--at"), "-2000ms", "Projects picks up at the final frame");
  assert.equal(f.opening.wanted(), false);
  assert.equal(film({ sessionStorage:f.sessionStorage }).opening.wanted(), false, "reload within the same native launch");
  assert.equal(film({ launch:"launch-two", sessionStorage:f.sessionStorage }).opening.wanted(), true, "a new window plays a new opening");
});

test("a desktop launch skips the film for reduced motion and dismisses it on input", async () => {
  const reduced = film({ reduced:true });
  assert.equal(reduced.opening.wanted(), false);
  await reduced.opening.settled();
  for (const event of ["pointerdown", "keydown", "wheel"]) {
    const f = film();
    f.opening.play({ waitForWindow:true });
    const settled = f.opening.settled();
    f.events[event]();
    await settled;
    assert.equal(f.root().classList.contains("po-out"), true);
    f.advance(340);
    assert.equal(f.root(), null);
    assert.equal(film({ self:true, sessionStorage:f.sessionStorage }).root(), null, "Projects does not replay a dismissed film");
  }
});

test("fresh user lands on My Canvases new blank canvas in the Projects shell; any saved last-stay, canvas, quick line or own project restores last stay", async () => {
  const main = fs.readFileSync(require.resolve("../public/lines/main.js"), "utf8");
  const navigation = fs.readFileSync(require.resolve("../public/lines/navigation.js"), "utf8");
  const from = main.indexOf("  S.routes = Object.create(null);");
  const route = main.slice(from, main.indexOf("  if (typeof setDocRouteProject", from));

  async function bootLanding({ projects, firstOpen = false, saved = null, hash = "" }) {
    const S = { projects, firstOpen };
    const opened = [];
    const loaded = [];
    const localStorage = storage(saved ? new Map([["penecho-lines", JSON.stringify(saved)]]) : new Map());
    const result = await vm.runInNewContext(`${navigation}\n(async () => {${route}\nreturn { project:S.cur, route:S.route, firstCanvasTarget, newPage:S.newPage }; })()`, {
      S, location:{ hash }, HOSTED:false, EMBED:null, localStorage,
      window:{
        PenEchoOpening:{ desktopLaunch:"launch-one" },
        PenEchoCanvasShell:{ enabled:() => true, parseCanvasHash:() => null, open:(t, o) => opened.push({ t, o }) },
      },
      ACT:{}, VIEWS:{ home:true, line:true, canvases:true }, history:{ state:null, replaceState:() => {} },
      summaryOf:id => projects.find(p => p.id === id), hashToRoute:() => null, parseShelfPage:() => false,
      project:() => ({}), applyRoles:() => {},
      loadState:async id => { loaded.push(id); if (id === "missing") throw Error("Folder not found"); },
    });
    return { ...result, route:{ ...result.route }, loaded, opened };
  }

  // 1. Fresh user (only Demo examples, no saved last-stay): lands on My Canvases new blank canvas, NOT #new.
  const fresh = await bootLanding({
    projects:[{ id:"ex-app", example:"app", lastOpenedAt:3 }, { id:"ex-class", example:"class", lastOpenedAt:2 }],
    firstOpen:true,
  });
  assert.equal(fresh.newPage, false, "never redirects fresh user to #new");
  assert.equal(fresh.project, "my-canvases");
  assert.deepEqual(fresh.route, { view:"canvases" });
  assert.equal(fresh.firstCanvasTarget?.project, "my-canvases");
  assert.equal(fresh.firstCanvasTarget?.fresh, true);
  assert.deepEqual(fresh.loaded, ["my-canvases"]);

  // 2. Fresh user who browsed a Demo line and reopened: restored to that Demo line (not new anymore).
  const visitedDemo = await bootLanding({
    projects:[{ id:"ex-app", example:"app", lastOpenedAt:3 }],
    firstOpen:true,
    saved:{ cur:"ex-app", routes:{ "ex-app":{ view:"line", line:"dark-mode" } } },
  });
  assert.equal(visitedDemo.firstCanvasTarget, null);
  assert.equal(visitedDemo.project, "ex-app");
  assert.deepEqual(visitedDemo.route, { view:"line", line:"dark-mode" });

  // 3. User with a saved canvas in My Canvases (no own project, no localStorage): not new -> opens My Canvases.
  const hasCanvas = await bootLanding({
    projects:[{ id:"ex-app", example:"app", lastOpenedAt:3 }, { id:"my-canvases", myCanvases:true, pictures:1, lastOpenedAt:1 }],
    firstOpen:false,
  });
  assert.equal(hasCanvas.firstCanvasTarget, null);
  assert.equal(hasCanvas.project, "my-canvases");

  // 4. User with a Quick Line (no own project, no localStorage): not new -> opens Quick Lines.
  const hasQuick = await bootLanding({
    projects:[{ id:"ex-app", example:"app", lastOpenedAt:3 }, { id:"quick-lines", quickLines:true, lines:[{ id:"ql-1" }], lastOpenedAt:1 }],
    firstOpen:false,
  });
  assert.equal(hasQuick.firstCanvasTarget, null);
  assert.equal(hasQuick.project, "quick-lines");

  // 5. User with an own project (empty localStorage): not new -> opens own project home.
  const hasOwn = await bootLanding({
    projects:[{ id:"ex-app", example:"app", lastOpenedAt:5 }, { id:"mine", name:"My App", lastOpenedAt:1 }],
    firstOpen:false,
  });
  assert.equal(hasOwn.firstCanvasTarget, null);
  assert.equal(hasOwn.project, "mine");
  assert.deepEqual(hasOwn.route, { view:"home" });
});

test("desktop Projects restores a valid saved route and chooses an available personal project when it is gone", async () => {
  const main = fs.readFileSync(require.resolve("../public/lines/main.js"), "utf8");
  const navigation = fs.readFileSync(require.resolve("../public/lines/navigation.js"), "utf8");
  const from = main.indexOf("  S.routes = Object.create(null);");
  const route = main.slice(from, main.indexOf("  if (typeof setDocRouteProject", from));
  const projects = [
    { id:"personal", lastOpenedAt:1 }, { id:"example", example:true, lastOpenedAt:2 },
    { id:"my-canvases", myCanvases:true, lastOpenedAt:3 }, { id:"archived", archived:true, lastOpenedAt:4 },
    { id:"missing", missing:true, lastOpenedAt:5 },
  ];
  async function restore(saved) {
    const S = { projects }, savedRoute = { view:"line", line:"one", step:"work-2" };
    const localStorage = storage(new Map([["penecho-lines", JSON.stringify({ cur:saved, routes:{ [saved]:savedRoute } })]]));
    await vm.runInNewContext(`${navigation}\n(async () => {${route}})()`, {
      S, location:{ hash:"" }, HOSTED:false, EMBED:null, localStorage, window:{ PenEchoOpening:{ desktopLaunch:"launch-one" } },
      ACT:{}, VIEWS:{ home:true, line:true }, history:{ state:null },
      summaryOf:id => projects.find(p => p.id === id), hashToRoute:() => null, parseShelfPage:() => false,
      project:() => ({}), applyRoles:() => {},
      loadState:async id => { if (id === "missing") throw Error("Folder not found"); },
    });
    return { project:S.cur, route:{ ...S.route } };
  }
  assert.deepEqual(await restore("example"), { project:"example", route:{ view:"line", line:"one", step:"work-2" } });
  for (const missing of ["missing", "removed"]) assert.deepEqual(await restore(missing), { project:"personal", route:{ view:"home" } });
});

test("PenEchoOpening.after and Canvas warmSoon wait until the opening fades out and leaves the DOM", () => {
  const f = film();
  let immediate = false;
  f.opening.after(() => { immediate = true; });
  assert.equal(immediate, true, "runs at once when no opening is playing");

  f.opening.play();
  let afterFired = false;
  f.opening.after(() => { afterFired = true; });
  f.advance(2000);
  assert.equal(afterFired, false, "does not fire while Scene 2 is playing or holding");
  f.advance(260);
  assert.equal(f.root().classList.contains("po-out"), true);
  assert.equal(afterFired, false, "does not fire while fading out");
  f.advance(340);
  assert.equal(f.root(), null);
  assert.equal(afterFired, true, "fires once #peOpening is removed");

  // Canvas warmSoon waits for PenEchoOpening.after when #peOpening is present.
  const { document, window } = parseHTML('<!doctype html><html><body><div id="peOpening"></div><section id="canvasStage" hidden></section></body></html>');
  const timers = [];
  let releaseOpening = null;
  window.top = window;
  window.requestIdleCallback = fn => fn();
  window.PenEchoOpening = { after:fn => { releaseOpening = fn; } };
  const ctx = vm.createContext({
    window, document, location:{ href:"http://127.0.0.1:1/projects.html#p1", origin:"http://127.0.0.1:1", hash:"#p1" },
    URL, URLSearchParams, S:{ cur:"p1", route:{ view:"home" }, projects:[{ id:"p1" }], data:{} },
    EMBED:null, HOSTED:null, lineProjectsHidden:false,
    history:{ pushState() {}, replaceState() {}, back() {} }, addEventListener() {},
    setTimeout:(fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
    navigator:{}, matchMedia:() => ({ matches:false }),
  });
  vm.runInContext(fs.readFileSync(require.resolve("../public/lines/canvas-shell.js"), "utf8"), ctx);
  window.PenEchoCanvasShell.warmSoon();
  assert.equal(document.getElementById("canvasFrame"), null, "does not warm during the opening");
  assert.equal(timers.length, 0, "does not schedule the 1200ms timer while #peOpening is active");
  assert.equal(typeof releaseOpening, "function");
  releaseOpening();
  assert.equal(timers.length, 1);
  timers[0].fn();
  assert.ok(document.getElementById("canvasFrame"), "warms the hidden Canvas once the opening finishes");
});
