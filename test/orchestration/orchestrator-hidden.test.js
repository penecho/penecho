"use strict";
require("../helpers/safety.js");
// The Orchestrator page (route view 'orchestrator') is hidden in PenEcho on a computer and still there on penecho.ai (apps/web/lines/hosted.js ORCH_PAGE).
// Pattern: test/lines/topics-hidden.test.js. The page code runs from the real files, in a context with just enough around it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const read = name => require("../helpers/source.js").page(name);
const between = (source, from, to) => {
  const start = source.indexOf(from), end = source.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, `${from} … ${to} is in the source`);
  return source.slice(start, end);
};
const flush = async (times = 12) => { for (let i = 0; i < times; i++) await Promise.resolve(); };
const json = value => JSON.parse(JSON.stringify(value));

const HOSTED_SRC = read("hosted.js"), MAIN_SRC = read("main.js"), NAV_SRC = read("navigation.js"), PAGES_SRC = read("pages.js"), LINE_SRC = read("line.js");
const SWITCH = between(HOSTED_SRC, "const viewHere =", "const can = what");
const HOSTED_OFF = { views:["markup", "stats"], needsComputer:{ views:["orchestrator"] } };
// penecho.ai: HOSTED is set, and onComputer says whether the project lives on a computer.
const onComputer = null, hostedOnComputer = { onComputer:true }, hostedInCloud = { onComputer:false };
const switchedOn = SWITCH.replace("hiddenOnComputer:true", "hiddenOnComputer:false");
assert.notEqual(switchedOn, SWITCH, "the switch is one literal that can be flipped");

test("one switch hides the page on a computer only: penecho.ai keeps it for a project that lives on a computer", () => {
  const ask = (HOSTED, source = SWITCH) => {
    const ctx = vm.createContext({ HOSTED, HOSTED_OFF });
    vm.runInContext(`${source}\nthis.out = { hidden:orchPageHidden(), orch:viewHere('orchestrator'), here:orchHere(), stats:viewHere('stats'), markup:viewHere('markup'), home:viewHere('home') };`, ctx);
    return json(ctx.out);
  };
  assert.deepEqual(ask(onComputer), { hidden:true, orch:false, here:false, stats:true, markup:true, home:true }, "a computer: no Orchestrator, everything else as before");
  assert.deepEqual(ask(hostedOnComputer), { hidden:false, orch:true, here:true, stats:false, markup:false, home:true }, "penecho.ai, a project on a computer: the tab is there");
  assert.deepEqual(ask(hostedInCloud), { hidden:false, orch:false, here:false, stats:false, markup:false, home:true }, "penecho.ai, a project only in Cloud: no tab, as before");
  assert.deepEqual(ask(onComputer, switchedOn), { hidden:false, orch:true, here:true, stats:true, markup:true, home:true }, "flipping the switch brings the tab back on a computer");
  // The comment next to the switch says how to bring it back.
  assert.match(SWITCH, /hiddenOnComputer[^\n]*false[^\n]*\n?[^\n]*npm run build:lines|npm run build:lines/);
  assert.match(SWITCH, /bring the tab back/);
});

function routing({ HOSTED = null, source = SWITCH, state = null } = {}) {
  const stubs = Object.fromEntries(["homeHTML", "canvasesHTML", "statsHTML", "memoryHTML", "vaultHTML", "findHTML", "archiveHTML", "deletedHTML", "settingsHTML", "lineHTML", "newLineHTML", "docHTML", "markupHTML"].map(name => [name, () => ""]));
  const ctx = vm.createContext({ ...stubs, HOSTED, HOSTED_OFF, S:{ projects:[{ id:"p1" }] }, history:{ state }, decodeURIComponent });
  vm.runInContext([
    source,
    between(MAIN_SRC, "const VIEWS =", "const FULLSCREEN"),
    between(MAIN_SRC, "function hashToRoute", "// Addresses that belong to no project"),
    between(NAV_SRC, "function projectRoute", "const lastProjectRoute"),
    between(NAV_SRC, "function lineOrchestratorOrigin", "function lineParentOrigin"),
    "this.api = { VIEWS, hashToRoute, projectRoute, lineOrchestratorOrigin };",
  ].join("\n"), ctx);
  return ctx.api;
}

test("on a computer any way to the page opens Home: an old link, a saved last page, Back, a Line's way back", () => {
  const home = { view:"home" };
  const here = routing(), origin = { project:"p1", line:"a-line", top:40 };
  assert.equal(Object.hasOwn(here.VIEWS, "orchestrator"), false, "the page is not one of the views");
  assert.deepEqual(json(here.hashToRoute("#p1/orchestrator")), { cur:"p1", route:home }, "an old #…/orchestrator link, and the browser's Back to one");
  assert.deepEqual(json(here.projectRoute({ view:"orchestrator" })), home, "the page saved as a project's last page");
  assert.deepEqual(json(here.hashToRoute("#p1/stats")), { cur:"p1", route:{ view:"stats" } }, "other pages are as before");
  assert.deepEqual(json(here.hashToRoute("#p1/line/a-line")), { cur:"p1", route:{ view:"line", line:"a-line" } });
  const old = routing({ state:{ orchestratorOrigin:origin } });
  assert.equal(old.lineOrchestratorOrigin("p1", "a-line"), null, "Back from a Line opened on that page in an older history entry lands on Home");
  // penecho.ai, and the switch flipped, keep every one of them.
  for (const there of [routing({ HOSTED:hostedOnComputer }), routing({ source:switchedOn })]) {
    assert.deepEqual(json(there.hashToRoute("#p1/orchestrator")), { cur:"p1", route:{ view:"orchestrator" } });
    assert.deepEqual(json(there.projectRoute({ view:"orchestrator" })), { view:"orchestrator" });
  }
  assert.deepEqual(json(routing({ source:switchedOn, state:{ orchestratorOrigin:origin } }).lineOrchestratorOrigin("p1", "a-line")), origin);
  // go() never writes the page's address: a click, a toast or an old call that names the page lands on Home.
  assert.match(MAIN_SRC, /function go\(route, options = \{\}\) \{[\s\S]*?if \(route\?\.view === 'orchestrator' && typeof orchPageHidden === 'function' && orchPageHidden\(\)\) route = \{ view:'home' \};/);
  assert.match(MAIN_SRC, /origin = !hosted && !\(typeof orchPageHidden === 'function' && orchPageHidden\(\)\) && location\.hash === /, "the history's origin of a Line is not the page");
});

test("no tab, More item, menu row or button leads to the page on a computer", () => {
  const bar = ({ HOSTED = null, source = SWITCH, myCanvasesOnly = false, quickLines = false } = {}) => {
    const p = { id:"p1", name:"Proj", lines:myCanvasesOnly ? [] : [{ id:"a" }], myCanvases:myCanvasesOnly, quickLines };
    const ctx = vm.createContext({ HOSTED, HOSTED_OFF, S:{}, project:() => p, allLines:x => x.lines, foldedOff:() => false, topicsViewAvailable:() => false });
    vm.runInContext([source, between(PAGES_SRC, "const statsOnBar =", "const moreViews = "), "this.api = { p, orchOnBar, moreViewGroups };".replace("{ p,", `{ p:${JSON.stringify(p)},`)].join("\n"), ctx);
    return { onBar:ctx.api.orchOnBar(p), more:json(ctx.api.moreViewGroups().flat().map(([key]) => key)) };
  };
  assert.deepEqual(bar(), { onBar:false, more:bar().more }, "a computer: not on the bar");
  assert.ok(!bar().more.includes("orchestrator"), "and not under More");
  assert.ok(bar().more.includes("vault") && bar().more.includes("archive"), "More keeps the rest");
  assert.equal(bar({ HOSTED:hostedOnComputer }).onBar, true, "penecho.ai, a project on a computer: the tab");
  assert.equal(bar({ HOSTED:hostedInCloud }).onBar, false);
  assert.equal(bar({ source:switchedOn }).onBar, true, "flipped back on a computer: the tab");
  assert.ok(bar({ source:switchedOn, myCanvasesOnly:true }).onBar === false, "unchanged for My Canvases with nothing yet");
  // The two Orchestrator settings rows of the review menus open Settings → Autopilot on a computer; penecho.ai goes to the page as before.
  const menus = ({ HOSTED = null, source = SWITCH } = {}) => {
    const calls = [], ORCHSET = { openAfterLoad:false };
    const ctx = vm.createContext({ HOSTED, HOSTED_OFF, ORCHSET, openSettings:(...args) => calls.push(["settings", ...args]), go:(...args) => calls.push(["go", ...args]) });
    vm.runInContext([source, between(LINE_SRC, "function isOrchLine", "// A New Line opened to change a schedule"), "orchLineLanding; openOrchestratorSettings();"].join("\n"), ctx);
    return { calls:json(calls), after:ORCHSET.openAfterLoad, landing:json(vm.runInContext("[orchLineLanding({ orchestratorRef:'x' }), orchLineLanding({ orchestratorRef:'x', orchWorks:true }), orchLineLanding({})]", ctx)) };
  };
  assert.deepEqual(menus(), { calls:[["settings", "autopilot"]], after:false, landing:["home", "home", "home"] }, "a computer: Settings → Autopilot, and Home after deleting an Orchestrator Line");
  assert.deepEqual(menus({ HOSTED:hostedOnComputer }), { calls:[["go", { view:"orchestrator" }]], after:true, landing:["home", "home", "home"] }, "penecho.ai: the page, with its settings panel to open");
  assert.deepEqual(menus({ source:switchedOn }).landing, ["orchestrator", "home", "home"], "flipped back: an Orchestrator Line returns to its page");
  assert.equal((LINE_SRC.match(/fn:openOrchestratorSettings/g) || []).length, 2, "both 'Orchestrator settings…' rows");
  assert.doesNotMatch(LINE_SRC.replace(between(LINE_SRC, "function openOrchestratorSettings", "// A New Line opened"), "").replace(between(LINE_SRC, "ACT['unsent-edit'] = async", "const dropDraftStation"), ""), /go\(\{ view:'orchestrator' \}/, "no other call goes to the page");
  // Statistics' first-use banner no longer offers the page on a computer: New line starts the same job.
  const stats = read("stats.js");
  assert.match(stats, /typeof orchPageHidden === 'function' && orchPageHidden\(\) \? '<button type="button" class="btn sx-ex-primary" data-act="open-quick-start">New task<\/button>'/);
});

// ---------- What was written for the page goes to New line ----------
function world({ HOSTED = null, source = SWITCH } = {}) {
  const { document, window } = parseHTML('<html><body><div id="view"></div></body></html>');
  const storage = new Map(), session = new Map(), calls = [], toasts = [], requests = [], blobs = new Map();
  const project = { id:"p1", name:"Proj", docsPath:"/tmp/proj", files:[{ path:"files/a.png", size:10 }], lines:[] };
  const ctx = vm.createContext({
    document, window, console, HOSTED, HOSTED_OFF, EMBED:false, ACT:{}, QS_AGENT:"", crypto:require("node:crypto").webcrypto,
    S:{ cur:"p1", comp:{}, route:{ view:"line", line:"orch-line" }, quickStart:false, projects:[project], data:{ p1:project }, presets:{ default:"saved", presets:[{ id:"saved", name:"Saved", agent:"saved", available:true }] } },
    localStorage:{ getItem:key => storage.get(key) ?? null, setItem:(key, value) => storage.set(key, String(value)), removeItem:key => storage.delete(key), get length() { return storage.size; }, key:i => [...storage.keys()][i] ?? null },
    sessionStorage:{ getItem:key => session.get(key) ?? null, setItem:(key, value) => session.set(key, value), removeItem:key => session.delete(key) },
    $:(selector, root = document) => root.querySelector(selector), $$:(selector, root = document) => [...root.querySelectorAll(selector)],
    esc:String, ic:() => "", av:() => "", uid:prefix => `${prefix}${calls.length}`, queueMicrotask:fn => fn(), URL:{ createObjectURL:file => `blob:${file.name}` },
    toast:(message, action) => toasts.push({ message, action }), dismissToast() {}, can:() => true,
    project:id => (!id || id === "p1" ? project : null), pathFor:id => `/projects/${id}`, lineById:() => null, allLines:p => p.lines || [],
    fileEntry:(p, file) => p.files.find(x => x.path === file) || null, canvasByPath:() => null, assetUrl:(p, file) => `/asset/${p.id}/${file}`,
    listsFiles:() => true, syncComposer() {}, EVENTS:{ push:item => calls.push(json(item)) },
    go:(...args) => calls.push(["go", json(args)]), openMenu() {}, settingsUp:() => false,
    api:(url, options = {}) => { requests.push({ url, options }); return Promise.resolve(world.answer(url, options)); },
    LINE_STATUS:require("../../packages/shared/line-status.js"),
  });
  world.answer = () => ({ sessions:[] });
  const run = code => vm.runInContext(code, ctx);
  run(source);
  run("const comp = key => (S.comp[key] ||= { text:'', files:[], refers:[], flags:{}, cmd:null }); const boxKey = name => String(name).replace(/[^A-Za-z0-9_-]/g, c => `_${c.codePointAt(0).toString(36)}`);");
  run(between(read("composer.js"), "const IMAGE_TYPE", "function saveComposerCaret"));
  run(between(read("composer.js"), "function lineBoxHelpers", "function lineBoxRefresh"));
  run(between(read("composer.js"), "function boxSnapshot", "// A save that failed"));
  run(between(read("quick-line.js"), "const QS_KEY", "const QSMore"));
  run(between(read("quick-line.js"), "const qsOrchPresets", "function qsOrchAgentHTML"));
  run(between(read("quick-line.js"), "function qsAbsorb", "function railQuickNewHTML"));
  run("const orchBoxKey = () => `orch-${boxKey('p1')}`; const ORCH_NEW_LINE_MODEL = 'penecho-new-line-autopilot-model-v1'; let orchNewLineModel = ''; const orchPresets = () => S.presets.presets;");
  run(`openQuickStart = async options => { EVENTS.push(['openQuickStart', options]); }; rememberBoxes = () => EVENTS.push(['rememberBoxes']); refreshQuickStart = () => EVENTS.push(['refreshQuickStart']); qsFocusInput = () => EVENTS.push(['qsFocusInput']);`.replace(/^/, "var openQuickStart, rememberBoxes, refreshQuickStart, qsFocusInput;\n"));
  return { ctx, run, calls, toasts, requests, storage, project, document, blobs };
}

const unsentEdit = () => between(LINE_SRC, "ACT['unsent-edit'] = async", "const dropDraftStation");

function editHarness(options = {}) {
  const w = world(options), { run } = w;
  run(between(LINE_SRC, "function isOrchLine", "// A New Line opened to change a schedule"));
  run(`const stationById = (l, id) => l.stations.find(s => s.id === id);
    const TAKES = [];
    const act = async (l, what, body) => { TAKES.push([l.id, what, body.keepLine]); return { text:'Plan the launch.', alone:body.keepLine !== true, files:[{ name:'a.png', path:'files/a.png', image:true }] }; };
    const refreshAfterChange = () => {}, focusBox = () => {};
    const lineById = (p, id) => LINES[id] || null; globalThis.LINES = {};`);
  run(unsentEdit());
  return w;
}
const askEl = { dataset:{ line:"orch-line", step:"ask-1" } };
const orchLine = (extra = {}) => ({ id:"orch-line", orchestratorRef:"orch-line", stations:[{ id:"ask-1", unsent:true, savedAgentId:"saved", ...extra }] });
const comp = (w, key) => json(w.run(`S.comp[${JSON.stringify(key)}] || null`));

test("editing an Ask not sent on an Orchestrator Line opens New line: words, files, agent and project kept, Autopilot on, nothing already there lost", async () => {
  const w = editHarness();
  w.run(`LINES['orch-line'] = ${JSON.stringify(orchLine())}; S.comp['quick-start'] = { project:'p9', text:'Words already in New line', files:[{ id:'old', name:'old.txt', path:'files/old.txt', projectId:'p9' }], refers:[], flags:{ make:{ kind:'slides' } }, cmd:null }; S.comp['orch-p1'] = { project:'p1', text:'Left on the page', files:[], refers:[], flags:{}, cmd:null };`);
  w.run("S.comp['quick-start'].caret = { start:0, end:3 };");
  await w.run("ACT['unsent-edit'](" + JSON.stringify(askEl) + ")");
  await flush();
  const box = comp(w, "quick-start");
  assert.equal(box.text, "Words already in New line\n\nPlan the launch.", "the Ask comes after what New line held");
  assert.deepEqual(box.files.map(f => [f.path, f.projectId]), [["files/old.txt", "p9"], ["files/a.png", "p1"]], "its files come too, owned by their project");
  assert.deepEqual(box.flags.make, { kind:"slides" }, "what New line was set to make stays");
  assert.equal("caret" in box, false, "the caret is for the end of the words: New line focuses its box when it opens");
  assert.deepEqual(w.calls.filter(c => c[0] === "openQuickStart"), [["openQuickStart", { projectId:"p1" }]], "New line opens on the Ask's project");
  assert.equal(w.storage.get("penecho-quick-start-orch-v1"), "1", "with Autopilot on");
  assert.equal(w.storage.get("penecho-new-line-autopilot-model-v1"), "saved", "and the agent it was saved for");
  assert.ok(!w.calls.some(c => c[0] === "go"), "not the page");
  assert.equal(comp(w, "orch-p1").text, "Left on the page", "the box on the hidden page is not touched here");
  assert.ok(w.calls.some(c => c[0] === "rememberBoxes"), "New line's box is kept in this tab");
  // Opened already, New line draws the box and puts the caret there.
  w.calls.length = 0;
  w.run("S.quickStart = true;");
  w.document.body.insertAdjacentHTML("beforeend", '<div id="qsRoot"><form class="composer"><textarea class="cmp-input"></textarea></form></div>');
  w.run("LINES['orch-line'] = " + JSON.stringify({ ...orchLine(), stations:[{ id:"ask-1", unsent:true }] }));
  await w.run("ACT['unsent-edit'](" + JSON.stringify(askEl) + ")");
  await flush();
  assert.equal(w.document.querySelector(".cmp-input").value, comp(w, "quick-start").text, "the open page shows the words");
  assert.deepEqual(w.calls.filter(c => c[0] === "refreshQuickStart" || c[0] === "qsFocusInput").map(c => c[0]), ["refreshQuickStart", "qsFocusInput"]);
  assert.ok(!w.calls.some(c => c[0] === "openQuickStart"), "no second page to open");
});

test("Edit on a Line's own page takes a not-sent Orchestrator Ask back to New line too, not into that Line's box", async () => {
  const take = async (options, line, dock) => {
    const w = editHarness(options);
    w.run(`LINES['orch-line'] = ${JSON.stringify(line)};`);
    if (dock) w.document.body.insertAdjacentHTML("beforeend", '<div class="lp-dock"><form class="composer" data-comp="conv-p1-orch-line" data-on="step"><textarea class="cmp-input"></textarea></form></div>');
    await w.run("ACT['unsent-edit'](" + JSON.stringify(askEl) + ")");
    await flush();
    return { takes:json(w.run("TAKES")), opened:w.calls.filter(c => c[0] === "openQuickStart").length, went:w.calls.filter(c => c[0] === "go").length, box:comp(w, "quick-start")?.text, dockBox:comp(w, "conv-p1-orch-line")?.text };
  };
  const hidden = await take({}, orchLine(), true);
  assert.deepEqual(hidden.takes, [["orch-line", "take-unsent", false]], "the Line goes with it: the draft is whole in New line");
  assert.deepEqual([hidden.opened, hidden.went, hidden.box, hidden.dockBox], [1, 0, "Plan the launch.", undefined], "New line opens with the words; the Line's own box gets none");
  // Everything else is as it was: the flipped switch and an ordinary Line keep the Line and use its box.
  assert.deepEqual((await take({ source:switchedOn }, orchLine(), true)).takes, [["orch-line", "take-unsent", true]]);
  const ordinary = await take({}, { id:"orch-line", stations:[{ id:"ask-1", unsent:true }] }, true);
  assert.deepEqual([ordinary.takes, ordinary.opened, ordinary.dockBox], [[["orch-line", "take-unsent", true]], 0, "Plan the launch."]);
});

test("with the switch flipped, or on penecho.ai, an Ask not sent still goes to the page's box", async () => {
  for (const options of [{ source:switchedOn }]) {
    const w = editHarness(options);
    w.run(`LINES['orch-line'] = ${JSON.stringify(orchLine())};`);
    await w.run("ACT['unsent-edit'](" + JSON.stringify(askEl) + ")");
    await flush();
    assert.equal(comp(w, "orch-p1").text, "Plan the launch.");
    assert.deepEqual(w.calls.filter(c => c[0] === "go"), [["go", [{ view:"orchestrator" }]]]);
    assert.ok(!w.calls.some(c => c[0] === "openQuickStart"));
  }
});

test("a box left on the hidden page, with its files, and a job that was not sent move to New line after what it holds, and are told", async () => {
  const w = world();
  const { run } = w;
  // The page's own pieces: the real outbox and jobs.
  run("var restoreOrchFile = async file => { file.blob = { name:file.name }; }; var forgetOrchFile = () => {}; var releaseOrchPreview = () => {}; var orchDraftFile = async () => {};");
  run(between(read("orchestrator.js"), "const ORCH_OUTBOX", "// A job found unsent later"));
  run(between(read("orchestrator.js"), "const ORCH_JOBS", "// What another window did with a job both show."));
  run("const ORCH = { project:'p1', data:null }; const ORCH_AUTO = { id:'auto' }; var orchPaintJobs = () => {}; var orchReload = async () => {}; var orchStore0 = orchStore;");
  run("var orchSend = () => {};");
  run(`S.comp['quick-start'] = { project:'p1', text:'Already in New line', files:[], refers:[], flags:{}, cmd:null };
       S.comp['orch-p1'] = { project:'p1', text:'Left on the page', files:[{ id:'f1', name:'kept.pdf', path:'files/a.png' }, { id:'f2', name:'draft.png', type:'image/png', draftKey:'k-1' }], refers:[], flags:{ make:{ kind:'doc' }, skills:[{ id:'s1', name:'Skill' }] }, cmd:null };
       S.comp['orch-empty'] = { project:'p2', text:'  ', files:[], refers:[], flags:{}, cmd:null };`);
  // A job that was not sent, in this browser's outbox, with a file already uploaded.
  const job = { id:"job-1", project:"p1", at:1, goal:"Audit the docs", preset:"saved", agent:"saved", save:false, title:"Audit", state:"failed", error:"PenEcho closed before this job was sent.", make:null, challengers:[{ id:"c1", name:"Check" }], skills:[], files:[{ id:"u1", name:"notes.txt", type:"text/plain", size:4, uploaded:{ path:"files/uploads/notes.txt", name:"notes.txt", type:"text/plain" } }] };
  w.storage.set("penecho-orchestrator-outbox-v1:job-1", JSON.stringify(job));
  run("orchResume();");
  assert.deepEqual(json(run("ORCH_JOBS.map(j => [j.id, j.state])")), [["job-1", "failed"]], "the job is waiting where no page shows it");
  const moved = await run("orchHandOver()");
  assert.equal(moved, 1, "one project's words moved");
  const box = comp(w, "quick-start");
  assert.equal(box.text, "Already in New line\n\nLeft on the page\n\nAudit the docs", "after what New line held, the box first, then the job");
  assert.deepEqual(box.files.map(f => f.name), ["kept.pdf", "draft.png", "notes.txt"]);
  assert.equal(box.files[1].draftKey, "k-1", "a file kept in this browser stays kept (its copy is read back at the next start)");
  assert.deepEqual(box.files.map(f => f.projectId || ""), ["p1", "", "p1"], "files already in the project folder belong to it");
  assert.deepEqual(box.flags.make, { kind:"doc" }, "what it makes");
  assert.deepEqual(box.flags.skills, [{ id:"s1", name:"Skill" }]);
  assert.deepEqual(box.flags.challengers, [{ id:"c1", name:"Check" }], "the job's second opinion");
  const left = comp(w, "orch-p1");
  assert.equal(left.text, "", "nothing is left on the page's box");
  assert.deepEqual(left.files, []);
  assert.equal(w.storage.has("penecho-orchestrator-outbox-v1:job-1"), false, "and the job is out of the outbox");
  assert.deepEqual(json(run("ORCH_JOBS")), []);
  assert.equal(w.toasts.length, 1);
  assert.equal(w.toasts[0].message, "Moved to New task");
  w.toasts[0].action.fn();
  assert.deepEqual(w.calls.filter(c => c[0] === "openQuickStart"), [["openQuickStart", { projectId:"p1" }]], "Open goes to New line on that project");
  assert.equal(await run("orchHandOver()"), 0, "run again, there is nothing more to move");
  assert.equal(w.toasts.length, 1);
});

test("a job PenEcho already has is not moved again, and one it cannot be asked about stays kept", async () => {
  const w = world(), { run } = w;
  run("var restoreOrchFile = async () => {}; var forgetOrchFile = () => {}; var releaseOrchPreview = () => {};");
  run(between(read("orchestrator.js"), "const ORCH_OUTBOX", "// A job found unsent later"));
  run(between(read("orchestrator.js"), "const ORCH_JOBS", "// What another window did with a job both show."));
  run("const ORCH = { project:'p1', data:null }; var orchPaintJobs = () => {}; var orchReload = async () => {}; var orchSend = () => {};");
  const job = { id:"job-2", project:"p1", at:1, goal:"Already there", preset:"saved", save:false, title:"T", state:"failed", files:[] };
  w.storage.set("penecho-orchestrator-outbox-v1:job-2", JSON.stringify(job));
  run("orchResume();");
  world.answer = () => ({ sessions:[{ line:"made-line", requestId:"job-2" }] });
  assert.equal(await run("orchHandOver()"), 0, "its Line is there: nothing to move");
  assert.equal(comp(w, "quick-start"), null);
  assert.equal(w.storage.has("penecho-orchestrator-outbox-v1:job-2"), false, "it is settled, as the page would have");
  w.storage.set("penecho-orchestrator-outbox-v1:job-3", JSON.stringify({ ...job, id:"job-3", goal:"Cannot ask now" }));
  run("orchResume();");
  world.answer = () => { throw new Error("offline"); };
  assert.equal(await run("orchHandOver()"), 0);
  assert.equal(w.storage.has("penecho-orchestrator-outbox-v1:job-3"), true, "PenEcho not answering: the job stays kept for the next start");
  assert.equal(comp(w, "quick-start"), null, "and New line is not given a copy that could be sent twice");
});

test("on penecho.ai, or with the switch flipped, nothing is moved", async () => {
  for (const options of [{ HOSTED:hostedOnComputer }, { source:switchedOn }]) {
    const w = world(options), { run } = w;
    run("var orchHandOver = " + "function orchHandOver" + between(read("orchestrator.js"), "function orchHandOver", "async function orchHandOverNow").slice("function orchHandOver".length) + "; let orchHandingOver = null; async function orchHandOverNow() { throw new Error('must not run'); }");
    run("S.comp['orch-p1'] = { project:'p1', text:'Stays on the page', files:[], refers:[], flags:{}, cmd:null };");
    assert.equal(await run("orchHandOver()"), 0);
    assert.equal(comp(w, "orch-p1").text, "Stays on the page");
  }
});

test("handover keeps every source intact when IndexedDB restore or sessionStorage persistence fails (P0)", async () => {
  // 1. Transient IndexedDB failure on an attachment-only draft box and on a failed outbox job.
  const w1 = world();
  w1.run("var failIdb = true; var restoreOrchFile = async file => { if (failIdb) throw new Error('IDB busy'); file.blob = { name:file.name }; }; var forgetOrchFile = () => {}; var releaseOrchPreview = () => {};");
  w1.run(between(read("orchestrator.js"), "const ORCH_OUTBOX", "// A job found unsent later"));
  w1.run(between(read("orchestrator.js"), "const ORCH_JOBS", "// What another window did with a job both show."));
  w1.run("const ORCH = { project:'p1', data:null }; var orchPaintJobs = () => {}; var orchReload = async () => {}; var orchSend = () => {};");
  w1.run("S.comp['orch-p1'] = { project:'p1', text:'', files:[{ id:'f1', name:'shot.png', type:'image/png', draftKey:'k-idb-1' }], refers:[], flags:{}, cmd:null };");
  const idbJob = { id:"job-idb", project:"p1", at:1, goal:"Check attachment", preset:"saved", save:false, title:"Check", state:"failed", files:[{ id:"jf1", name:"doc.pdf", type:"application/pdf", draftKey:"k-idb-2" }] };
  w1.storage.set("penecho-orchestrator-outbox-v1:job-idb", JSON.stringify(idbJob));
  w1.run("orchResume();");
  assert.equal(await w1.run("orchHandOver()"), 0, "transient IDB failure moves nothing");
  assert.equal(comp(w1, "orch-p1").files.length, 1, "attachment-only draft box is kept intact");
  assert.equal(comp(w1, "orch-p1").files[0].draftKey, "k-idb-1");
  assert.equal(w1.storage.has("penecho-orchestrator-outbox-v1:job-idb"), true, "failed job stays in durable outbox");
  assert.equal(comp(w1, "quick-start"), null, "New line is untouched");
  assert.equal(w1.toasts.length, 0, "no false 'Moved to New line' notice");
  // Once IndexedDB recovers, the same drafts hand over cleanly.
  w1.run("failIdb = false;");
  assert.equal(await w1.run("orchHandOver()"), 1);
  assert.deepEqual(comp(w1, "quick-start").files.map(f => f.name), ["shot.png", "doc.pdf"]);
  assert.equal(w1.storage.has("penecho-orchestrator-outbox-v1:job-idb"), false);
  assert.equal(w1.toasts.length, 1);

  // 2. sessionStorage QuotaExceededError using the real rememberBoxes() from composer.js.
  const w2 = world();
  w2.run(between(read("composer.js"), "function saveComposerCaret", "function focusComposerInput"));
  w2.run(between(read("composer.js"), "const BOXES_KEY", "async function restoreBoxes"));
  w2.run("var restoreOrchFile = async file => { file.blob = { name:file.name }; }; var forgetOrchFile = () => {}; var releaseOrchPreview = () => {};");
  w2.run(between(read("orchestrator.js"), "const ORCH_OUTBOX", "// A job found unsent later"));
  w2.run(between(read("orchestrator.js"), "const ORCH_JOBS", "// What another window did with a job both show."));
  w2.run("const ORCH = { project:'p1', data:null }; var orchPaintJobs = () => {}; var orchReload = async () => {}; var orchSend = () => {};");
  w2.ctx.sessionStorage.setItem = () => { throw new Error("QuotaExceededError"); };
  w2.run("S.comp['orch-p1'] = { project:'p1', text:'Keep my box draft', files:[], refers:[], flags:{}, cmd:null };");
  const quotaJob = { id:"job-quota", project:"p1", at:1, goal:"Keep my outbox job", preset:"saved", save:false, title:"Keep", state:"failed", files:[] };
  w2.storage.set("penecho-orchestrator-outbox-v1:job-quota", JSON.stringify(quotaJob));
  w2.run("orchResume();");
  assert.equal(await w2.run("orchHandOver()"), 0, "quota error aborts handover without claiming success");
  assert.equal(comp(w2, "quick-start"), null, "New line draft is rolled back");
  assert.equal(comp(w2, "orch-p1").text, "Keep my box draft", "source box is restored intact");
  assert.equal(w2.storage.has("penecho-orchestrator-outbox-v1:job-quota"), true, "durable outbox entry stays in localStorage");
  assert.deepEqual(json(w2.run("ORCH_JOBS.map(j => j.id)")), ["job-quota"], "in-memory job stays in ORCH_JOBS");
  assert.equal(w2.toasts.length, 0);
});

test("startup handover never merges drafts from different projects and selects the handed-over project/route (P1)", async () => {
  const w = world();
  const replaced = [];
  w.ctx.history = { replaceState:(st, t, url) => replaced.push(url) };
  w.ctx.location = { hash:"#start/p9" };
  w.run("var restoreOrchFile = async file => { file.blob = { name:file.name }; }; var forgetOrchFile = () => {}; var releaseOrchPreview = () => {};");
  w.run(between(read("orchestrator.js"), "const ORCH_OUTBOX", "// A job found unsent later"));
  w.run(between(read("orchestrator.js"), "const ORCH_JOBS", "// What another window did with a job both show."));
  w.run("const ORCH = { project:'p1', data:null }; var orchPaintJobs = () => {}; var orchReload = async () => {}; var orchSend = () => {};");
  w.run(`S.projects.push({ id:'p2', name:'Proj 2', files:[], lines:[] }, { id:'p9', name:'Proj 9', files:[], lines:[] });
         S.quickStart = true; QS.projectId = 'p9';
         S.comp['quick-start'] = { project:'p9', text:'Existing p9 draft', files:[], refers:[], flags:{}, cmd:null };
         S.comp['orch-p1'] = { project:'p1', text:'p1 leftover', files:[], refers:[], flags:{}, cmd:null };
         S.comp['orch-p2'] = { project:'p2', text:'p2 leftover', files:[], refers:[], flags:{}, cmd:null };`);
  assert.equal(await w.run("orchHandOver()"), 0, "p1 and p2 drafts do not merge into p9's existing New line draft");
  assert.equal(comp(w, "quick-start").text, "Existing p9 draft");
  assert.equal(comp(w, "quick-start").project, "p9");
  assert.equal(comp(w, "orch-p1").text, "p1 leftover");
  assert.equal(comp(w, "orch-p2").text, "p2 leftover");
  assert.equal(w.toasts.length, 0);

  // Once New line is cleared, only ONE project (preferring S.cur = p1) moves in, and New line selects p1 + #start/p1.
  w.document.body.insertAdjacentHTML("beforeend", '<div id="qsRoot"><form class="composer"><textarea class="cmp-input"></textarea></form></div>');
  w.run("S.comp['quick-start'] = { project:'p9', text:'', files:[], refers:[], flags:{}, cmd:null };");
  assert.equal(await w.run("orchHandOver()"), 1);
  assert.equal(comp(w, "quick-start").text, "p1 leftover");
  assert.equal(comp(w, "quick-start").project, "p1");
  assert.equal(comp(w, "quick-start").flags.orchProject, "p1");
  assert.equal(w.run("QS.projectId"), "p1", "New line selects p1 so sending targets p1");
  assert.deepEqual(replaced, ["#start/p1"], "New line route hash updates to #start/p1");
  assert.equal(comp(w, "orch-p2").text, "p2 leftover", "p2 stays separate until New line is free");

  // After p1's draft is cleared, p2 hands over next and switches New line to p2 + #start/p2.
  w.run("S.comp['quick-start'] = { project:'p1', text:'', files:[], refers:[], flags:{}, cmd:null };");
  assert.equal(await w.run("orchHandOver()"), 1);
  assert.equal(comp(w, "quick-start").text, "p2 leftover");
  assert.equal(comp(w, "quick-start").project, "p2");
  assert.equal(w.run("QS.projectId"), "p2");
  assert.deepEqual(replaced, ["#start/p1", "#start/p2"]);
});

test("editing an unsent Ask keeps its attachment when New line already holds the same relative path from another project (P1)", async () => {
  const w = editHarness();
  w.run(`LINES['orch-line'] = ${JSON.stringify(orchLine())};
         S.comp['quick-start'] = { project:'p9', text:'In p9', files:[{ id:'p9-a', name:'a.png', path:'files/a.png', projectId:'p9' }], refers:[], flags:{}, cmd:null };`);
  await w.run("ACT['unsent-edit'](" + JSON.stringify(askEl) + ")");
  await flush();
  assert.deepEqual(comp(w, "quick-start").files.map(f => [f.path, f.projectId]), [["files/a.png", "p9"], ["files/a.png", "p1"]], "both projects' files/a.png are preserved");
  // Editing another unsent Ask from the same project (p1) still deduplicates p1's own files/a.png.
  await w.run("ACT['unsent-edit'](" + JSON.stringify(askEl) + ")");
  await flush();
  assert.deepEqual(comp(w, "quick-start").files.map(f => [f.path, f.projectId]), [["files/a.png", "p9"], ["files/a.png", "p1"]], "same-project duplicate is still skipped");
});

test("the old words stay: the Orchestrator code is all still built in, only its page is out of reach", () => {
  const orch = read("orchestrator.js");
  for (const needed of ["function orchestratorHTML", "function loadOrchestrator", "ACT['orch-settings']", "function loadOrchSettings", "ACT['orch-how-models']"]) assert.ok(orch.includes(needed), `${needed} is not removed`);
  assert.match(MAIN_SRC, /orchestrator:\(p, r\) => orchestratorHTML\(p, r\)/, "the view stays in the list, and is taken out for a computer");
  assert.match(HOSTED_SRC, /needsComputer:\{ views:\['orchestrator'\]/, "penecho.ai's own rule for it is as it was");
});
