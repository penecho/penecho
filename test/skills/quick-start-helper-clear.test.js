"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

// The Personal agent is paused while legacy-flags.js has personalAgent:false: its page code is not in the bundle, so these pages are run without it.
const PERSONAL_ON = require("../../modules/projects/legacy-flags.js").personalAgent === true;
const read = name => require("../helpers/source.js").page(name);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function createNewPageHarness({ wfEnabled = true, withMake = false, session = new Map() } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div><div id="toast" hidden></div></body></html>');
  const calls = [], toasts = [], dismissedToasts = [];
  const ACT = {};
  let uidSeq = 0;
  const projects = [
    { id:"p1", name:"Alpha", code:"/tmp/alpha", lastOpenedAt:200 },
    { id:"p2", name:"Beta", code:"/tmp/beta", lastOpenedAt:100 },
  ];
  const S = {
    cur:"p1",
    projects,
    data:{
      p1:{ id:"p1", name:"Alpha", git:false, lines:[{ id:"l1", slug:"l1", title:"Existing login line", stations:[] }] },
      p2:{ id:"p2", name:"Beta", git:false, lines:[] },
    },
    comp:{},
    route:{ view:"home" },
    quickStart:true,
    newPage:false,
    shelfPage:"",
    noteOnly:false,
  };
  const skills = [
    { id:"done-when", name:"Done-when list", text:"Write done-when checks.", always:false },
    { id:"security-skill", name:"Security checklist", text:"Audit auth and SQL.", always:false },
  ];
  const challengers = [
    { id:"code-correctness", name:"Code correctness", brief:"Review bugs and edge cases." },
  ];
  const workflows = [
    {
      id:"small-bug-fix", name:"Small bug fix", version:"1.0.0",
      description:"One clear fault fixed cleanly.", notFor:"Large features.",
      author:"PenEcho", license:"", source:"shipped", customised:false,
      enabled:true, valid:true, error:"",
      chain:[{ id:"fix", name:"Fix", type:"normal", role:"coding", when:"always" }, { id:"review", name:"Review", type:"review", role:"review", when:"always" }],
      update:null,
    },
  ];
  const storage = new Map();
  const localStorage = {
    getItem:k => (storage.has(k) ? storage.get(k) : null),
    setItem:(k, v) => { storage.set(k, String(v)); },
    removeItem:k => { storage.delete(k); },
  };
  const location = { hash:"#start/p1" };
  const history = { state:null, replaceState:(st, _, url) => { history.state = st; location.hash = String(url || ""); } };

  const api = async (url, opts = {}) => {
    calls.push({ url, method:opts.method || "GET", body:opts.body });
    if (url === "/skills") return { skills, missing:0, canRun:true };
    if (url === "/challengers") return { challengers, missing:0, canRun:true };
    if (url === "/workflows") return { canRun:true, rules:{ enabled:wfEnabled, reviewSteps:true, autoFix:"p0p1", differentReviewer:true, switchOnLimit:true, autoSteps:true, nextFromFindings:true, checkUpdates:true }, roles:{}, customRoles:[], roleNames:{}, workflows, shownToAgent:1, limits:{ most:16, chars:4000 } };
    if (url === "/personal") return { available:true, setUp:true, level:"routine", tasteCheck:true, rules:[{ id:"r1", facet:"habits", text:"Answer in English.", active:true }] };
    return { ok:true };
  };

  let activeToastTag = "";
  const toastEl = document.querySelector("#toast");
  const toast = (msg, action = null) => {
    toasts.push({ msg, action });
    activeToastTag = action?.tag || "";
    toastEl.hidden = false;
    toastEl.innerHTML = `<span>${msg}</span>${action ? `<button type="button" id="toastAct">${action.label}</button>` : ""}`;
    if (action) {
      const btn = toastEl.querySelector("#toastAct");
      btn.onclick = () => { toastEl.hidden = true; activeToastTag = ""; action.fn(); };
    }
  };
  const dismissToast = tag => {
    if (!tag || activeToastTag !== tag) return;
    dismissedToasts.push(tag);
    activeToastTag = "";
    toastEl.hidden = true;
  };

  const context = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, WeakMap, Promise, RegExp, Error,
    File, Blob, URL:{ createObjectURL:f => `blob:${f?.name || "file"}`, revokeObjectURL:() => {} },
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(),
    addEventListener:() => {}, innerWidth:1280, innerHeight:800,
    localStorage, location, history, sessionStorage:{
      getItem:key => session.get(key) ?? null,
      setItem:(key, value) => session.set(key, value),
      removeItem:key => session.delete(key),
    },
    navigator:{ platform:"MacIntel", userAgent:"Mac" },
    getComputedStyle:() => ({ lineHeight:"22px", paddingTop:"0px", paddingBottom:"0px" }),
    matchMedia:() => ({ matches:false, addEventListener:() => {} }),
    S, ACT, ICONS:{}, HOSTED:false, EMBED:false,
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    glyph:p => `<span data-glyph="${p?.id || ""}"></span>`,
    uid:p => `${p}${++uidSeq}`,
    fmtSize:n => `${Math.max(1, Math.round(n / 1024))} KB`,
    FILE_ICON:() => "file",
    pathFor:id => `/projects/${encodeURIComponent(id)}`,
    project:id => S.data[id || S.cur] || null,
    lineById:(p, id) => (p?.lines || []).find(l => l.id === id) || null,
    isOrchLine:() => false,
    can:() => true,
    api,
    toast,
    dismissToast,
    closeMenu:() => {}, closeSwitcher:() => {}, unmountLine:() => {}, refreshChrome:() => {},
    renderRail:() => {}, renderProjbar:() => {}, go:() => {}, syncHash:() => {}, render:() => {},
    renderSlash:() => {}, renderPathPreview:() => {}, detectPath:() => ({ kind:"line" }),
    rememberBoxes:() => {}, loadState:async () => {}, loadProjects:async () => {},
    orchPresets:() => [{ id:"auto", name:"Auto", auto:true }],
    orchChosen:() => ({ id:"auto", name:"Auto", auto:true }),
    orchSettings:() => ({}),
    loadOrchSettings:async () => {},
    SHEET:null,
  };
  context.globalThis = context;
  vm.createContext(context);
  // What the bundle holds: personal.js only while the Personal agent is not paused (tooling/build/web.cjs).
  const files = ["composer.js", ...(withMake ? ["make.js"] : []), "challengers.js", "skills.js", ...(PERSONAL_ON ? ["personal.js"] : []), "quick-line.js"];
  for (const file of files) {
    vm.runInContext(read(file), context, { filename:file });
  }
  vm.runInContext(`
    takeSkills(${JSON.stringify({ skills, missing:0, canRun:true })});
    takeChallengers(${JSON.stringify({ challengers, missing:0, canRun:true })});
    takeWorkflows(${JSON.stringify({ canRun:true, rules:{ enabled:wfEnabled }, roles:{}, customRoles:[], workflows, shownToAgent:1, limits:{ most:16, chars:4000 } })});
    ${PERSONAL_ON ? `paTake(${JSON.stringify({ available:true, setUp:true, level:"routine", tasteCheck:true, rules:[{ id:"r1", facet:"habits", text:"Answer in English.", active:true }] })});` : ""}
  `, context);

  const view = document.querySelector("#view");
  const mount = () => {
    S.quickStart = true;
    vm.runInContext("renderQuickStart(document.querySelector('#view'))", context);
    const ta = document.querySelector("#qsRoot .qs-input");
    if (ta) ta.setSelectionRange = () => {};
    return ta;
  };
  const typeIn = (ta, value) => {
    ta.value = value;
    ta.dispatchEvent(new window.Event("input", { bubbles:true }));
  };
  return {
    window, document, view, S, ACT, calls, toasts, dismissedToasts, toastEl, context, mount, typeIn,
    eval:code => vm.runInContext(code, context),
  };
}

test("Quick Start sends the latest Ask and the drawing after returning from Canvas", async () => {
  const ui = createNewPageHarness();
  const input = ui.mount();
  const picture = "files/_incoming/sketch.png";
  const filesReady = Promise.withResolvers();
  Object.assign(ui.context, {
    loadState:() => filesReady.promise,
    listsFiles:() => true, fileEntry:() => undefined,
    assetUrl:(_project, path) => path, freeSource:() => picture.replace(".png", ".penecho.json"),
    canvasUrl:() => "/canvas", openCanvasPage:() => {},
    switchProject:async () => {}, withFinishedStop:line => line, showAtOnce:() => ({ lineId:"pending" }),
    saveBehind:async (_entry, _key, _draft, send) => { await send(); },
    uploadFiles:async (_project, files) => files,
  });
  ui.eval("QS.projectId = 'p1'");
  await ui.ACT["qs-draw"](input, { attach:true });
  ui.context.fileEntry = (_project, path) => path === picture && { mtime:2, size:100 };
  const returning = ui.context.takeDrawing(ui.S.data.p1);
  ui.typeIn(input, "Look at the circled row");
  filesReady.resolve();
  await returning;
  assert.equal(ui.S.comp["quick-start"].text, "Look at the circled row");
  const latest = "Look at the circled row and explain the change.";
  ui.typeIn(input, latest);
  const posted = [];
  ui.context.api = async (url, { body }) => { posted.push({ url, body }); return { line:"saved" }; };
  await ui.ACT["qs-orch-submit"](input);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].url, "/projects/p1/orchestrator");
  assert.equal(posted[0].body.goal, latest);
  assert.deepEqual(Array.from(posted[0].body.attachments, f => [f.path, f.type]), [[picture, "image/png"]]);
});

test("reloading during a Canvas return recovers the draft and respects an intentional clear", async () => {
  const session = new Map();
  const drawing = { comp:"quick-start", project:"p1", box:{ text:"Before Canvas", files:[], refers:[], flags:{} } };
  session.set("penecho-lines-drawing", JSON.stringify(drawing));
  const first = createNewPageHarness({ session });
  await first.context.restoreBoxes();
  assert.equal(first.S.comp["quick-start"].text, "Before Canvas");
  const input = first.mount();
  for (const text of ["My updated words", ""]) {
    first.typeIn(input, text);
    first.context.rememberBoxes();
    const reopened = createNewPageHarness({ session });
    await reopened.context.restoreBoxes();
    assert.equal(reopened.S.comp["quick-start"].text, text);
  }
});

test("New box shows Workflows toggle inline when few items are selected — never calling retired helper endpoints", async () => {
  const ui = createNewPageHarness();
  const ta = ui.mount();

  const strip = ui.document.querySelector("#qsAutoStrip");
  const inline = ui.document.querySelector("#qsAutoInline");
  assert.equal(strip.hidden, true, "dedicated strip row stays hidden when only Workflows is shown");
  assert.equal(inline.hidden, false, "Workflows chip sits inline in the composer bar");
  assert.match(inline.innerHTML, /data-act="qs-wf-toggle" aria-pressed="true"/);
  if (PERSONAL_ON) assert.match(inline.innerHTML, /Your 1 preference/);
  else assert.doesNotMatch(inline.innerHTML, /preference|pa-new-toggle/, "the Personal agent is paused: no preferences chip, only Workflows");
  assert.doesNotMatch(inline.innerHTML, /qs-auto-clear/, "Clear hidden when no hand-picked chips");
  assert.doesNotMatch(inline.innerHTML, /qs-route-pick|Forms new Line|Joins/);

  ui.typeIn(ta, "fix the login bug");
  await wait(220);

  const forbidden = ui.calls.filter(c => /\/helpers\/(match|feedback|semantic)|\/playbooks\/dismiss/.test(c.url));
  assert.deepEqual(forbidden, [], "typing never calls retired match/feedback/semantic/dismiss routes");
  assert.doesNotMatch(inline.innerHTML, /Done-when list|Code correctness/, "nothing is auto-filled");
});

test("Hand-picked Skills and Challengers move to strip when multiple are selected, and return inline on Clear", () => {
  const ui = createNewPageHarness();
  ui.mount();
  const strip = ui.document.querySelector("#qsAutoStrip");
  const inline = ui.document.querySelector("#qsAutoInline");

  ui.eval(`toggleBoxSkill(QS_KEY, { id:"done-when", name:"Done-when list" }); toggleBoxChallenger(QS_KEY, { id:"code-correctness", name:"Code correctness" });`);
  assert.equal(strip.hidden, false);
  assert.equal(inline.hidden, true);
  assert.match(strip.innerHTML, /Done-when list/);
  assert.match(strip.innerHTML, /Code correctness/);
  assert.match(strip.innerHTML, /data-act="qs-auto-clear"/);

  // Clicking Clear removes hand-picked chips and moves Workflows back inline.
  ui.ACT["qs-auto-clear"]();
  assert.equal(strip.hidden, true);
  assert.equal(inline.hidden, false);
  assert.doesNotMatch(inline.innerHTML, /Done-when list|Code correctness/);
  assert.doesNotMatch(inline.innerHTML, /data-act="qs-auto-clear"/);
  assert.match(inline.innerHTML, /data-act="qs-wf-toggle" aria-pressed="true"/);
  if (PERSONAL_ON) assert.match(inline.innerHTML, /data-act="pa-new-toggle" aria-pressed="true"/);
  else assert.doesNotMatch(inline.innerHTML, /pa-new-toggle/);

  // Undo puts hand-picked chips back on the strip.
  ui.toasts.at(-1).action.fn();
  assert.equal(strip.hidden, false);
  assert.equal(inline.hidden, true);
  assert.match(strip.innerHTML, /Done-when list/);
  assert.match(strip.innerHTML, /Code correctness/);
});

test("Workflows toggle starts from Settings, supports picking a workflow by hand, and controls qsWorkflowBody", () => {
  const offUi = createNewPageHarness({ wfEnabled:false });
  offUi.mount();
  assert.deepEqual(JSON.parse(JSON.stringify(offUi.eval("qsWorkflowBody()"))), { workflows:false, workflow:"" });
  assert.equal(offUi.document.querySelector("#qsAutoStrip").hidden, true);
  assert.match(offUi.document.querySelector("#qsAutoInline").innerHTML, /data-act="qs-wf-toggle" aria-pressed="false"/);
  // Even if QS.wfOverride or flags.workflow was set earlier, global Workflows off still wins and clicking toggle warns instead of enabling.
  const openedSettings = [];
  offUi.context.openSettings = tab => openedSettings.push(tab);
  offUi.eval(`QS.wfOverride = true; comp(QS_KEY).flags.workflow = "create-workflow"; comp(QS_KEY).flags.workflows = true;`);
  assert.deepEqual(JSON.parse(JSON.stringify(offUi.eval("qsWorkflowBody()"))), { workflows:false, workflow:"" });
  offUi.ACT["qs-wf-toggle"]();
  assert.equal(offUi.toasts.at(-1)?.msg, "Workflows are turned off in Settings.");
  assert.equal(offUi.toasts.at(-1)?.action?.label, "Open Settings");
  offUi.toasts.at(-1).action.fn();
  assert.deepEqual(openedSettings, ["workflows"]);

  const ui = createNewPageHarness({ wfEnabled:true });
  ui.mount();
  assert.deepEqual(JSON.parse(JSON.stringify(ui.eval("qsWorkflowBody()"))), { workflows:true, workflow:"" });

  // Pick a workflow by hand -> chip becomes "Small bug fix ×", still inline.
  ui.eval(`setBoxWorkflow(QS_KEY, "small-bug-fix")`);
  const strip = ui.document.querySelector("#qsAutoStrip");
  const inline = ui.document.querySelector("#qsAutoInline");
  assert.equal(strip.hidden, true);
  assert.equal(inline.hidden, false);
  assert.match(inline.innerHTML, /Small bug fix/);
  assert.match(inline.innerHTML, /data-act="qs-wf-clear"/);
  assert.deepEqual(JSON.parse(JSON.stringify(ui.eval("qsWorkflowBody()"))), { workflows:true, workflow:"small-bug-fix" });

  // Clicking × returns to automatic Workflows (agent chooses).
  ui.ACT["qs-wf-clear"]();
  assert.match(inline.innerHTML, /data-act="qs-wf-toggle" aria-pressed="true"/);
  assert.deepEqual(JSON.parse(JSON.stringify(ui.eval("qsWorkflowBody()"))), { workflows:true, workflow:"" });

  // Turning toggle off sends workflows:false.
  ui.ACT["qs-wf-toggle"]();
  assert.deepEqual(JSON.parse(JSON.stringify(ui.eval("qsWorkflowBody()"))), { workflows:false, workflow:"" });
});

test("Line box shows Workflows inline when few items are selected, moves to strip when multiple are selected, and spills on narrow bar", () => {
  const ui = createNewPageHarness({ wfEnabled:true });
  ui.S.quickStart = false;
  ui.S.route = { view:"line", line:"l1" };
  ui.view.innerHTML = ui.eval(`composerHTML("conv-p1-l1", { placeholder:"Reply", preview:true, on:"step", topic:"l1" })`);
  const form = ui.view.querySelector(".composer");
  ui.eval(`wireComposers(document.querySelector("#view"))`);
  const strip = form.querySelector("#lbauto-conv-p1-l1");
  const inline = form.querySelector("#lbinline-conv-p1-l1");
  assert.equal(strip.hidden, true);
  assert.equal(inline.hidden, false);
  assert.match(inline.innerHTML, /data-act="lb-wf-toggle" aria-pressed="true"/);
  assert.doesNotMatch(inline.innerHTML, /lb-auto-clear/);

  // Toggling writes the Line's value and remembers it.
  ui.ACT["lb-wf-toggle"](inline.querySelector('[data-act="lb-wf-toggle"]'));
  assert.match(inline.innerHTML, /data-act="lb-wf-toggle" aria-pressed="false"/);
  assert.equal(ui.S.data.p1.lines[0].workflows, false);

  // Hand-picking 1 skill stays inline with Clear; adding a 2nd helper moves the group to the strip.
  ui.eval(`toggleBoxSkill("conv-p1-l1", { id:"done-when", name:"Done-when list" })`);
  assert.equal(strip.hidden, true);
  assert.equal(inline.hidden, false);
  assert.match(inline.innerHTML, /Done-when list/);
  assert.match(inline.innerHTML, /data-act="lb-auto-clear"/);

  ui.eval(`toggleBoxChallenger("conv-p1-l1", { id:"code-correctness", name:"Code correctness" })`);
  assert.equal(strip.hidden, false);
  assert.equal(inline.hidden, true);
  assert.match(strip.innerHTML, /Done-when list/);
  assert.match(strip.innerHTML, /Code correctness/);

  // Clear removes hand-picked helpers and returns Workflows inline while keeping it off.
  ui.ACT["lb-auto-clear"](strip.querySelector('[data-act="lb-auto-clear"]'));
  assert.equal(strip.hidden, true);
  assert.equal(inline.hidden, false);
  assert.doesNotMatch(inline.innerHTML, /Done-when list|Code correctness/);
  assert.match(inline.innerHTML, /data-act="lb-wf-toggle" aria-pressed="false"/);

  // When the composer bar overflows on a narrow screen, even a single chip spills to the strip.
  const bar = form.querySelector(".cmp-bar");
  Object.defineProperty(bar, "clientWidth", { configurable:true, get:() => 280 });
  Object.defineProperty(bar, "scrollWidth", { configurable:true, get:() => (inline.hidden ? 240 : 340) });
  delete form.dataset.optFit;
  ui.eval(`lineBoxPaint(document.querySelector(".composer"))`);
  assert.equal(strip.hidden, false, "overflowing bar spills task options to strip");
  assert.equal(inline.hidden, true);
  assert.match(strip.innerHTML, /data-act="lb-wf-toggle" aria-pressed="false"/);

  // Widening the bar lets it move back inline.
  Object.defineProperty(bar, "clientWidth", { configurable:true, get:() => 680 });
  Object.defineProperty(bar, "scrollWidth", { configurable:true, get:() => 340 });
  ui.eval(`lineBoxPaint(document.querySelector(".composer"))`);
  assert.equal(strip.hidden, true, "widened bar moves task options back inline");
  assert.equal(inline.hidden, false);
});

test("Task options strip has no dotted/dashed divider line in CSS", () => {
  const css = read("quick-line.css");
  const rule = css.match(/\.qs-auto-strip\s*\{[^}]*\}/);
  assert.ok(rule, "found .qs-auto-strip rule");
  assert.doesNotMatch(rule[0], /border-top|dashed|dotted/);
});

test("core.js dismissToast hides only the matching tagged toast and leaves unrelated toasts alone", () => {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="toast" hidden></div></body></html>');
  const ctx = { window, document, console, setTimeout, clearTimeout, innerWidth:1280, innerHeight:800, matchMedia:() => ({ matches:false }), navigator:{ platform:"MacIntel" }, $:s => document.querySelector(s), $$:s => [...document.querySelectorAll(s)] };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("core.js"), ctx, { filename:"core.js" });

  ctx.toast("Cleared for this task", { label:"Undo", tag:"qs-clear", fn:() => {} });
  const toastEl = document.querySelector("#toast");
  assert.equal(toastEl.hidden, false);
  ctx.dismissToast("other-tag");
  assert.equal(toastEl.hidden, false);
  ctx.dismissToast("qs-clear");
  assert.equal(toastEl.hidden, true);
});

test("Quick Start inline Canvas button starts a new line with the canvas as its first node even with Autopilot on and an existing draft", async () => {
  const session = new Map();
  const ui = createNewPageHarness({ withMake:true, session });
  const input = ui.mount();
  const picture = "files/_incoming/inline-canvas.png";
  const posted = [], switched = [];
  Object.assign(ui.context, {
    listsFiles:() => true,
    fileEntry:() => undefined,
    assetUrl:(_project, p) => p,
    freeSource:() => picture.replace(".png", ".penecho.json"),
    canvasUrl:() => "/canvas",
    openCanvasPage:() => {},
    api:async (url, opts = {}) => {
      posted.push({ url, method:opts.method || "GET", body:opts.body });
      return { slug:"canvas-first-node", step:"canvas-1" };
    },
    switchProject:async (id, opts) => { switched.push({ id, opts }); },
  });

  ui.eval("QS.projectId = 'p1'; QS.orchOn = true;");
  assert.equal(ui.eval("qsIsOrch()"), true, "Autopilot is active on Quick Start");
  ui.typeIn(input, "Existing draft note");
  ui.S.comp["quick-start"].files.push({ id:"existing-1", name:"Existing", type:"image/png", path:"files/_incoming/existing.png" });

  const canvasBtn = ui.document.querySelector('#qsRoot .cmp-canvas-btn[data-act="qs-draw"]');
  assert.ok(canvasBtn, "inline Canvas button renders on Quick Start");
  await ui.ACT["qs-draw"](canvasBtn);

  const handoff = JSON.parse(session.get("penecho-lines-drawing") || "null");
  assert.ok(handoff, "Canvas handoff was saved");
  assert.equal(handoff.asLine, true, "inline Canvas button opens Canvas to start a new line");

  ui.context.fileEntry = (_project, p) => (p === picture ? { mtime:10, size:120 } : p === "files/_incoming/existing.png" ? { mtime:1, size:50 } : null);
  await ui.context.takeDrawing(ui.S.data.p1);

  assert.equal(posted.length, 1, "returning from inline Canvas creates a new line via /yours");
  assert.equal(posted[0].url, "/projects/p1/yours");
  assert.equal(posted[0].body.kind, "canvas");
  assert.equal(posted[0].body.picture, picture);
  assert.equal(posted[0].body.topic, "new");
  assert.deepEqual(JSON.parse(JSON.stringify(switched)), [{ id:"p1", opts:{ route:{ view:"line", line:"canvas-first-node" } } }]);
  assert.equal(ui.S.comp["quick-start"].text, "Existing draft note", "existing draft text is preserved");
  assert.deepEqual(Array.from(ui.S.comp["quick-start"].files, f => f.path), ["files/_incoming/existing.png"], "new canvas is not added as an input attachment");
});

test("Quick Start + -> New canvas and fallback + -> Add new canvas attach the drawing to the input box", async () => {
  const session = new Map();
  const ui = createNewPageHarness({ withMake:true, session });
  ui.mount();
  const picture = "files/_incoming/attached-canvas.png";
  const posted = [];
  Object.assign(ui.context, {
    listsFiles:() => true,
    fileEntry:() => undefined,
    assetUrl:(_project, p) => p,
    freeSource:() => picture.replace(".png", ".penecho.json"),
    canvasUrl:() => "/canvas",
    openCanvasPage:() => {},
    api:async (url, opts = {}) => { posted.push({ url, body:opts.body }); return { slug:"unexpected" }; },
  });

  ui.eval("QS.projectId = 'p1'; QS.orchOn = false;");
  const plusBtn = ui.document.querySelector('#qsRoot [data-act="qs-plus"]');
  ui.ACT["qs-plus"](plusBtn);
  const addCanvasBtn = ui.document.querySelector('#qsAdd [data-act="qs-add-canvas"]');
  assert.ok(addCanvasBtn, "+ panel shows New canvas button");
  ui.ACT["qs-add-canvas"](addCanvasBtn);
  await wait(20);

  const handoff = JSON.parse(session.get("penecho-lines-drawing") || "null");
  assert.ok(handoff, "Canvas handoff was saved from + -> New canvas");
  assert.equal(handoff.asLine, false, "+ -> New canvas attaches instead of starting a new line");

  ui.context.fileEntry = (_project, p) => (p === picture ? { mtime:10, size:120 } : p === "files/_incoming/existing.png" ? { mtime:1, size:50 } : null);
  await ui.context.takeDrawing(ui.S.data.p1);

  assert.equal(posted.length, 0, "+ -> New canvas does not create a line on return");
  assert.deepEqual(Array.from(ui.S.comp["quick-start"].files, f => f.path), [picture], "drawing is attached in the input box");

  // Fallback + menu (when #qsAdd is absent) also offers "Add new canvas" and attaches to the input box.
  const menus = [];
  ui.context.openMenu = (_anchor, items) => { menus.push(items); };
  ui.document.querySelector("#qsAdd").remove();
  ui.ACT["qs-plus"](plusBtn);
  const flatItems = (menus[0] || []).flatMap(x => x.items || [x]);
  const addNewCanvasItem = flatItems.find(item => item.label === "Add new canvas");
  assert.ok(addNewCanvasItem, "fallback + menu includes Add new canvas");
  session.delete("penecho-lines-drawing");
  addNewCanvasItem.fn();
  await wait(20);
  const menuHandoff = JSON.parse(session.get("penecho-lines-drawing") || "null");
  assert.equal(menuHandoff?.asLine, false, "fallback + -> Add new canvas attaches to the input box");
});

test("New Line inline Canvas button starts a new line even with a draft while + -> Add new canvas attaches to the input box", async () => {
  const session = new Map();
  const ui = createNewPageHarness({ withMake:false, session });
  ui.S.quickStart = false;
  ui.S.route = { view:"newline" };
  ui.view.innerHTML = ui.eval(`composerHTML("home-p1", { preview:true, on:"newline" })`);
  const form = ui.view.querySelector(".composer");
  const ta = form.querySelector(".cmp-input");
  const c = ui.S.comp[form.dataset.comp];
  c.text = "Draft text in newline box";
  ta.value = c.text;
  c.files.push({ id:"f1", name:"Note", type:"image/png", path:"files/_incoming/note.png" });

  const firstPicture = "files/_incoming/newline-node.png";
  const secondPicture = "files/_incoming/newline-attach.png";
  let nextPicture = firstPicture;
  const posted = [], navigated = [];
  Object.assign(ui.context, {
    listsFiles:() => true,
    fileEntry:() => undefined,
    assetUrl:(_project, p) => p,
    freeSource:() => nextPicture.replace(".png", ".penecho.json"),
    canvasUrl:() => "/canvas",
    openCanvasPage:() => {},
    api:async (url, opts = {}) => {
      posted.push({ url, body:opts.body });
      return { slug:"newline-canvas", step:"canvas-1" };
    },
    go:route => { navigated.push(route); },
  });

  const canvasBtn = form.querySelector('.cmp-canvas-btn[data-act="draw-line"]');
  assert.ok(canvasBtn, "inline Canvas button renders on New Line composer");
  ui.ACT["draw-line"](canvasBtn);
  await wait(10);

  const lineHandoff = JSON.parse(session.get("penecho-lines-drawing") || "null");
  assert.equal(lineHandoff?.asLine, true, "New Line inline Canvas button starts a new line even when draft exists");

  ui.context.fileEntry = (_project, p) => (p === firstPicture ? { mtime:10, size:120 } : p === "files/_incoming/note.png" ? { mtime:1, size:50 } : null);
  await ui.context.takeDrawing(ui.S.data.p1);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].body.kind, "canvas");
  assert.equal(posted[0].body.topic, "new");
  assert.deepEqual(JSON.parse(JSON.stringify(navigated)), [{ view:"line", line:"newline-canvas" }]);
  assert.deepEqual(Array.from(c.files, f => f.path), ["files/_incoming/note.png"]);

  // + -> Add new canvas (cmp-draw) attaches to the input box.
  nextPicture = secondPicture;
  ui.ACT["cmp-draw"](form.querySelector(".cmp-plus"));
  await wait(10);
  const attachHandoff = JSON.parse(session.get("penecho-lines-drawing") || "null");
  assert.equal(attachHandoff?.asLine, false, "New Line + -> Add new canvas attaches to the input box");

  ui.context.fileEntry = (_project, p) => (p === secondPicture ? { mtime:12, size:140 } : p === "files/_incoming/note.png" ? { mtime:1, size:50 } : null);
  await ui.context.takeDrawing(ui.S.data.p1);
  assert.equal(posted.length, 1, "+ -> Add new canvas does not create a line");
  assert.deepEqual(Array.from(c.files, f => f.path), ["files/_incoming/note.png", secondPicture]);
});

test("Quick Start inline Canvas button creates a new line via Canvas Shell optimistic save and cleans up its temporary chip", async () => {
  const session = new Map();
  const ui = createNewPageHarness({ withMake:true, session });
  const input = ui.mount();
  const source = "files/_incoming/shell-line.penecho.json";
  const picture = "files/_incoming/shell-line.png";
  const posted = [], switched = [];
  const saveDone = Promise.withResolvers();
  ui.window.PenEchoCanvasShell = {
    enabled:() => true,
    active:false,
    awaitSave:() => saveDone.promise,
  };
  Object.assign(ui.context, {
    listsFiles:() => true,
    fileEntry:() => undefined,
    assetUrl:(_project, p) => p,
    freeSource:() => source,
    canvasUrl:() => "/canvas",
    openCanvasPage:() => {},
    api:async (url, opts = {}) => {
      posted.push({ url, method:opts.method || "GET", body:opts.body });
      return { slug:"shell-canvas-line", step:"canvas-1" };
    },
    switchProject:async (id, opts) => { switched.push({ id, opts }); },
  });

  ui.eval("QS.projectId = 'p1'; QS.orchOn = true;");
  ui.typeIn(input, "Keep this draft");
  const canvasBtn = ui.document.querySelector('#qsRoot .cmp-canvas-btn[data-act="qs-draw"]');
  await ui.ACT["qs-draw"](canvasBtn);

  assert.equal(ui.window.applyOptimisticDrawingPreview({
    saveId:"s1",
    project:"p1",
    source,
    picture,
    blob:new Blob(["png"], { type:"image/png" }),
    mtime:20,
  }), true);
  saveDone.resolve({ ok:true, failed:false, picture });
  ui.window.reconcileSavedDrawing({ saveId:"s1", project:"p1", source, picture, pictureMtime:21, pictureSize:120 });
  await wait(20);

  assert.equal(posted.length, 1, "Canvas Shell handoff creates a new line via /yours");
  assert.equal(posted[0].url, "/projects/p1/yours");
  assert.equal(posted[0].body.kind, "canvas");
  assert.equal(posted[0].body.picture, picture);
  assert.equal(posted[0].body.topic, "new");
  assert.deepEqual(JSON.parse(JSON.stringify(switched)), [{ id:"p1", opts:{ route:{ view:"line", line:"shell-canvas-line" } } }]);
  assert.deepEqual(Array.from(ui.S.comp["quick-start"].files, f => f.path), [], "temporary optimistic chip is removed after creating the line");
  assert.equal(ui.S.comp["quick-start"].text, "Keep this draft", "existing draft text stays intact");
});

test("Returning from Canvas to bare #start preserves the selected project and keeps explicit Quick Tasks", async () => {
  const session = new Map();
  const ui = createNewPageHarness({ withMake:true, session });
  ui.mount();
  const pushed = [];
  Object.assign(ui.context.location, {
    href:"http://127.0.0.1:3888/projects.html#start",
    origin:"http://127.0.0.1:3888",
    pathname:"/projects.html",
    hash:"#start",
  });
  ui.context.history.pushState = (st, _, url) => {
    pushed.push({ state:st, url:String(url || "") });
    ui.context.history.state = st;
    ui.context.location.hash = String(url || "");
  };
  ui.context.URL = URL;
  ui.context.URLSearchParams = URLSearchParams;
  ui.context.startHash = hash => ui.context.quickStartHash(hash);
  ui.context.outsidePage = () => false;
  ui.context.parseShelfPage = () => false;
  ui.context.hashToRoute = () => null;
  ui.context.summaryOf = id => ui.S.projects.find(p => p.id === id) || null;
  vm.runInContext(read("canvas-shell.js"), ui.context, { filename:"canvas-shell.js" });

  // Also load canvasUrl from state.js in an isolated helper call check via regex-extracted function or running state.js's canvasUrl.
  const stateSrc = read("state.js");
  const canvasUrlMatch = stateSrc.match(/function canvasUrl\([\s\S]*?\n\}/);
  assert.ok(canvasUrlMatch, "canvasUrl exists in state.js");
  vm.runInContext(canvasUrlMatch[0], ui.context, { filename:"state-canvasUrl.js" });

  // 1. Bare #start with default project p1 selected: canvasUrl encodes start/p1, and returning to bare #start preserves p1 + branchTarget.
  ui.S.quickStart = true;
  ui.eval("QS.projectId = 'p1'; QS.explicitNone = false; QS.branchTarget = { branch:'feat' };");
  const urlWithProject = new URL(ui.context.canvasUrl(ui.S.data.p1, { source:"files/_incoming/a.penecho.json", title:"Drawing", draft:true }), "http://127.0.0.1:3888");
  assert.equal(urlWithProject.searchParams.get("linesBack"), "start/p1", "canvasUrl encodes selected Quick Start project in linesBack");

  await ui.window.PenEchoCanvasShell.navigateToDestination("/projects.html#start");
  assert.equal(ui.eval("QS.projectId"), "p1", "returning to bare #start keeps selected project p1");
  assert.equal(ui.eval("QS.explicitNone"), false, "returning to bare #start does not set explicitNone");
  assert.deepEqual(JSON.parse(JSON.stringify(ui.eval("QS.branchTarget"))), { branch:"feat" }, "returning to same project keeps branchTarget");
  assert.equal(pushed.at(-1)?.state, null, "history state is not marked qsNoProject when a project is selected");
  assert.equal(pushed.at(-1)?.url, "#start/p1", "history hash records the preserved project");

  // Subsequent inline Canvas click targets p1 rather than Quick Tasks.
  const opened = [];
  Object.assign(ui.context, {
    listsFiles:() => true,
    fileEntry:() => undefined,
    assetUrl:(_project, p) => p,
    freeSource:() => "files/_incoming/next.penecho.json",
    openCanvasPage:url => { opened.push(url); },
  });
  await ui.ACT["qs-draw"](ui.document.querySelector('#qsRoot .cmp-canvas-btn[data-act="qs-draw"]'));
  assert.equal(opened.length, 1);
  const nextUrl = new URL(opened[0], "http://127.0.0.1:3888");
  assert.equal(nextUrl.searchParams.get("linesProject"), "p1", "next inline Canvas click targets p1, not Quick Tasks");

  // 2. Explicit Quick Tasks (explicitNone=true) stays Quick Tasks when returning from Canvas to #start.
  ui.S.quickStart = true;
  ui.context.location.hash = "#start";
  ui.eval("QS.projectId = ''; QS.explicitNone = true; QS.branchTarget = null;");
  const urlQuickTask = new URL(ui.context.canvasUrl({ id:"quick-lines" }, { source:"files/_incoming/q.penecho.json", title:"Drawing", draft:true }), "http://127.0.0.1:3888");
  assert.equal(urlQuickTask.searchParams.get("linesBack"), "start", "canvasUrl uses bare start when Quick Tasks is explicitly selected");

  await ui.window.PenEchoCanvasShell.navigateToDestination("/projects.html#start");
  assert.equal(ui.eval("QS.projectId"), "", "explicit Quick Tasks stays selected on return to #start");
  assert.equal(ui.eval("QS.explicitNone"), true, "explicitNone remains true for Quick Tasks");
  assert.deepEqual(JSON.parse(JSON.stringify(pushed.at(-1))), { state:{ qsNoProject:true }, url:"#start" }, "history state keeps qsNoProject for Quick Tasks");
});

test("clicking + in Quick Start opens UI templates by default with Workflows first in kit tabs, and quickStartSubmit handles /goal cleanly", async () => {
  const ui = createNewPageHarness({ withMake:true });
  ui.context.loadWorkflows = async () => {};
  ui.context.switchProject = async () => {};
  ui.context.localStorage.setItem("penecho-quick-start-add-seen-v1", "1");
  const ta = ui.mount();
  assert.equal(ui.eval("QS.addTab"), "ui", "QS.addTab starts on ui templates");

  // Click + when closed -> opens to ui templates, with .qs-kit-tabs (Workflows first) rendered BEFORE template tabs.
  const plusBtn = ui.document.querySelector('[data-act="qs-plus"]');
  ui.ACT["qs-plus"](plusBtn);
  assert.equal(ui.eval("QS.addOpen"), true);
  assert.equal(ui.eval("QS.addTab"), "ui");
  const addPanel = ui.document.querySelector("#qsAdd");
  const tabLists = [...addPanel.querySelectorAll(".qs-tabs-wrap")];
  assert.equal(tabLists.length, 2);
  assert.ok(tabLists[0].classList.contains("qs-kit-tabs"), "Workflows/Challengers/Skills row is rendered BEFORE template tabs");
  const kitBtns = [...tabLists[0].querySelectorAll(".qs-kit-tab")];
  assert.deepEqual(kitBtns.map(b => b.dataset.tab), ["workflows", "challengers", "skills"]);
  assert.equal(kitBtns[0].getAttribute("aria-selected"), "false", "Workflows tab stays unselected while UI templates are active");
  const uiTabBtn = tabLists[1].querySelector('[data-tab="ui"]');
  assert.equal(uiTabBtn?.getAttribute("aria-selected"), "true", "UI Design template tab is selected by default");

  // Switch to another tab, close +, reopen + -> defaults back to ui when no make.kind is active.
  ui.ACT["qs-add-tab"]({ dataset:{ tab:"skills" } });
  assert.equal(ui.eval("QS.addTab"), "skills");
  ui.ACT["qs-plus"](plusBtn);
  assert.equal(ui.eval("QS.addOpen"), false);
  ui.ACT["qs-plus"](plusBtn);
  assert.equal(ui.eval("QS.addTab"), "ui", "reopening + returns to ui templates when no template is selected");

  // Bare /goal in quickStartSubmit toasts and focuses input without sending.
  const form = ui.document.querySelector("#qsRoot .qs-composer");
  ui.typeIn(ta, "/goal   ");
  let focused = false;
  ta.focus = () => { focused = true; };
  ui.calls.length = 0;
  await ui.context.quickStartSubmit(form);
  assert.equal(ui.calls.length, 0, "bare /goal does not submit");
  assert.equal(focused, true, "bare /goal focuses input");
  assert.ok(ui.toasts.at(-1).msg.includes("/goal"));

  // /goal xxxxx in Autopilot mode strips /goal and sends workflows:true, workflow:'goal-loop'.
  ui.calls.length = 0;
  ui.context.api = async (url, opts = {}) => {
    ui.calls.push({ url, method:opts.method || "GET", body:opts.body });
    if (String(url).includes("/orchestrator")) return { line:"goal-line-1" };
    return { slug:"goal-line-1", step:"ask-1" };
  };
  ui.typeIn(ta, "/goal Build end-to-end tests");
  await ui.context.quickStartSubmit(form);
  const orchCall = ui.calls.find(c => c.url === "/projects/p1/orchestrator");
  assert.ok(orchCall, "quickStartSubmit posts to orchestrator");
  assert.equal(orchCall.body.goal, "Build end-to-end tests");
  assert.equal(orchCall.body.workflows, true);
  assert.equal(orchCall.body.workflow, "goal-loop");
  assert.equal(ui.eval("QS.addTab"), "ui", "qsResetAfterSubmit keeps addTab as ui");

  // /goal xxxxx in Note mode (alt=true in Direct mode) stays literal and does NOT send workflow flags.
  ui.calls.length = 0;
  ui.eval("qsWriteOrchSaved(false); QS.orchOn = false; S.quickStart = true;");
  ui.mount();
  const ta2 = ui.document.querySelector("#qsRoot .qs-input");
  const form2 = ui.document.querySelector("#qsRoot .qs-composer");
  ui.typeIn(ta2, "/goal Literal note text");
  await ui.context.quickStartSubmit(form2, { alt:true });
  const noteCall = ui.calls.find(c => c.url === "/projects/p1/yours");
  assert.ok(noteCall, "note submit posts to /yours");
  assert.equal(noteCall.body.text, "/goal Literal note text");
  assert.equal(noteCall.body.workflow, undefined);
});
