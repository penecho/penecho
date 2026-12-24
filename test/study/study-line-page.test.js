"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

// Study Task, Part 3: the Line page hooks (label, More tile, docked Study column, folds, composer chip).
// study.js (Part 4) defines the hooks; here they are stubs so the page's own side is checked alone.

const read = name => require("../helpers/source.js").page(name);

function loadLineUi({ line, innerWidth = 1440, hooks = true, storage = new Map() } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  if (window.Element?.prototype) {
    window.Element.prototype.scrollTo ||= () => {};
    window.Element.prototype.scrollIntoView ||= () => {};
  }
  const calls = [], toasts = [], painted = [], tails = [], chips = [];
  let menus = null, apiFail = null;
  const ACT = {};
  const LINE_STATUS = require("../../packages/shared/line-status.js");
  const proj = { id:"p1", name:"PenEcho", rev:"r1", lines:[line], files:[], pictures:[] };
  const S = { route:{ view:"line", line:line.id }, lineFolded:true, lineRawThread:false, lineSel:null, thisComputer:true, docs:{} };
  const api = async (url, opts = {}) => {
    calls.push({ url, method:opts.method || "GET", body:opts.body });
    if (apiFail && url.endsWith("/page")) throw new Error(apiFail);
    if (url.endsWith("/lifecycle")) return { lifecycle:null };
    return { ok:true };
  };
  const localStorage = {
    getItem:k => (storage.has(k) ? storage.get(k) : null),
    setItem:(k, v) => { storage.set(k, String(v)); },
    removeItem:k => { storage.delete(k); },
  };
  const context = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(),
    addEventListener:() => {}, removeEventListener:() => {},
    innerWidth, innerHeight:900, localStorage,
    CSS:{ escape:s => String(s) },
    S, ACT, LINE_STATUS, HOSTED:false, EMBED:false,
    KL_MONTHS:["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],
    STATE_COLOR:{ working:"#0284C7", waiting:"#D97706", done:"#047857", error:"#BE123C" },
    KIND:{ ask:"Ask", work:"Run", note:"Note", canvas:"Canvas" },
    SEND:{},
    $:(sel, root = document) => root.querySelector(sel),
    $$:(sel, root = document) => [...root.querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    texInline:s => String(s ?? ""),
    holdMath:s => String(s ?? ""),
    wordsMd:s => String(s ?? ""),
    nodeTools:() => "", deleteTool:() => "", stepMeta:() => "",
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    av:(id, sz = 20) => `<span class="av" data-agent="${id}" style="--s:${sz}px">${String(id || "pe").slice(0, 2).toUpperCase()}</span>`,
    agentInfo:id => ({ id, name:{ antigravity:"Antigravity", claude:"Claude Code", codex:"Codex" }[id] || id || "Agent" }),
    project:() => proj,
    lineById:(p, id) => (p?.lines || []).find(x => x.id === id) || null,
    stationById:(l, id) => (l?.stations || []).find(s => s.id === id) || null,
    fileEntry:(p, rel) => (p?.files || []).find(f => f.path === rel) || null,
    fileUrl:(p, rel) => `/api/lines/${p.id}/file?path=${encodeURIComponent(rel)}`,
    assetUrl:(p, rel) => `/api/lines/${p.id}/file?path=${encodeURIComponent(rel)}`,
    pathFor:id => `/projects/${id}`,
    apiUrl:rel => `/api/lines${rel}`,
    shortPath:p => String(p || ""),
    copyText:() => {},
    api,
    act:async (l, verb, body) => { calls.push({ url:`/topics/${l.slug}/${verb}`, method:"POST", body }); return { ok:true }; },
    toast:m => toasts.push(m),
    renderRail:() => {}, loadState:async () => {}, loadDoc:async () => ({ md:"" }), docById:() => null,
    openQuestions:() => [], isPinned:() => false,
    lineState:l => l.status || "done",
    currentStation:l => l.stations[l.stations.length - 1] || {},
    stateChip:() => "", projectsToggleHTML:() => "", chatButtons:() => "",
    availableAgents:() => [{ id:"antigravity" }, { id:"claude" }],
    can:() => true,
    canRate:s => Boolean(s && s.kind === "work" && s.state === "done"),
    branchChip:() => "",
    canvasByPath:() => null,
    pptDownloadButton:() => "",
    picturePreview:(p, rel, title) => `<img src="${rel}" alt="${title || ""}">`,
    FILE_ICON:() => "doc", nodeIcon:() => "",
    stepLabel:s => String(s?.label || s?.id || "Work 1").replace(/^Work(?=$|\s+\d+$)/, "Run"),
    reducedMotion:() => true,
    flPreviewMount:() => {},
    paLineHTML:() => "",
    subLinesOf:() => [],
    composerHTML:() => '<form class="composer"><textarea class="cmp-input"></textarea></form>',
    syncComposer:() => {}, wireComposers:() => {},
    mountLineBrowser:() => {}, unmountLineBrowser:() => {},
    attachPanelOutsideClose:() => {}, detachPanelOutsideClose:() => {},
    pollActivity:() => {}, syncHash:() => {}, render:() => {},
    nextToReview:l => (l.stations || []).find(s => s.kind === "work" && s.state === "done" && !s.reviewed) || null,
    toReview:l => (l.stations || []).some(s => s.kind === "work" && s.state === "done" && !s.reviewed),
    lineWorking:l => l.status === "working",
    canMarkReviewed:l => LINE_STATUS.canMarkReviewed(l),
    canReview:s => Boolean(s && s.kind === "work" && s.state === "done"),
    replaceMarkdownLinks:s => String(s ?? ""),
    openMenu:(_anchor, items) => { menus = items; },
    closeMenu:() => {}, currentMenuAnchor:() => null,
  };
  if (hooks) {
    context.studyDocked = () => true;
    context.paintStudyPanel = (p, l, host) => { painted.push({ line:l.id, host, mode:host?.dataset?.mode }); host.innerHTML = `<div class="st-test">Study panel ${l.id}</div>`; };
    context.studyTailSummaryHTML = (p, l, m) => { tails.push(m); return `<button type="button" class="st-tail-row" data-act="lt-study-tail" data-line="${l.id}" aria-expanded="false">Next step and review</button>`; };
    context.studyLineBoxChipHTML = (p, l) => { chips.push(l.id); return '<button type="button" class="st-hints">Hints first</button>'; };
  }
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read("line.js"), context, { filename:"line.js" });
  const view = document.querySelector("#view");
  const paint = () => { view.innerHTML = context.lineHTML(proj, S.route); context.paintLineLifecycle(proj, line); };
  return {
    document, view, S, ACT, calls, toasts, painted, tails, chips, proj, context, paint,
    menus:() => menus,
    failApi:msg => { apiFail = msg; },
    eval:code => vm.runInContext(code, context),
  };
}

// A finished workflow Task: three steps (one skipped), a suggested next step and a sign-off waiting.
function wfLine({ pageType = "", status = "done", wfState = "done", errored = false } = {}) {
  const slug = "learn-calc";
  const running = status === "working";
  return {
    id:slug, slug, title:"Learn integrals", status, topicPath:`lines/${slug}.md`, pageType, pageTypeBy:pageType ? "claude" : "", hints:false,
    workflow:{
      id:"study", name:"Study", state:wfState, run:1, step1WorkId:"work-1", resultStepId:running || errored ? "" : "work-2",
      steps:[
        { id:"explain", name:"Explain", state:"done", workId:"work-1", type:"normal", agent:"Claude Code", agentId:"claude", durationMs:65000 },
        { id:"quiz", name:"Quiz", state:running ? "running" : errored ? "error" : "done", workId:"work-2", type:"normal", agent:"Antigravity", agentId:"antigravity", durationMs:125000 },
        { id:"fix", name:"Fix", state:"skipped", why:"Nothing to fix", type:"normal" },
      ],
    },
    stations:[
      { id:"ask-1", index:0, kind:"ask", state:"done", text:"Teach me integration by parts", when:"2026-12-10 10:00", files:[], pictures:[] },
      { id:"work-1", index:1, kind:"work", state:"done", reviewed:false, agent:"claude", took:"1m 05s", out:"Explained integration by parts.", files:[], pictures:[] },
      { id:"work-2", index:2, kind:"work", state:running ? "active" : errored ? "error" : "done", reviewed:false, agent:"antigravity", took:"2m 05s", out:running ? "" : "Wrote ten practice questions.", why:errored ? "The agent stopped." : undefined, files:[], pictures:[],
        next:running || errored ? undefined : [{ label:"Practise ten more", ask:"Give me ten more problems" }] },
    ],
  };
}

const feedChildren = ui => [...ui.document.querySelector("#lpTasks").children];

test("a default Task looks as it did: no Study label, no Study column, steps and the tail open, no hook called", () => {
  const ui = loadLineUi({ line:wfLine() });
  ui.paint();
  const html = ui.view.innerHTML;
  assert.equal(ui.document.querySelector(".lp-meta .lp-study-tag"), null, "no label");
  assert.doesNotMatch(ui.document.querySelector(".lp-meta").textContent, /Study/);
  assert.equal(ui.document.querySelector("#lpStudy"), null, "no Study column");
  assert.equal(ui.document.querySelector("#linePage").classList.contains("has-study"), false);
  assert.ok(ui.document.querySelector("#lt-task-ask-1 .lt-ledger"), "steps open");
  assert.ok(ui.document.querySelector("#lpTasks #lpNext"), "next step shown directly");
  assert.ok(ui.document.querySelector("#lpTasks .lt-rall"), "review shown directly");
  assert.equal(ui.document.querySelector(".lt-study-tail"), null, "no folded tail");
  ui.context.mountLine(ui.proj, ui.S.route);
  assert.equal(ui.painted.length, 0, "paintStudyPanel is not called for a default Task");
  assert.equal(ui.tails.length, 0, "studyTailSummaryHTML is not called for a default Task");

  // The page is the same with or without study.js loaded.
  const bare = loadLineUi({ line:wfLine(), hooks:false });
  bare.paint();
  assert.equal(bare.view.innerHTML, html, "same markup without the hooks");
});

test("a study Task shows Study in the head, in the card view and in the full thread", () => {
  const ui = loadLineUi({ line:wfLine({ pageType:"study" }) });
  ui.paint();
  const tag = ui.document.querySelector("#lpHead .lp-meta .lp-study-tag");
  assert.ok(tag, "label in the flat head");
  assert.equal(tag.textContent.trim(), "Study");
  ui.S.lineRawThread = true;
  ui.paint();
  assert.equal(ui.document.querySelector("#lpHead .lp-meta .lp-study-tag")?.textContent.trim(), "Study", "label in the classic head");
});

test("a finished study Task hides its workflow header, summary, and baton, opens Run details from the result's first line, and folds its tail", () => {
  const ui = loadLineUi({ line:wfLine({ pageType:"study" }) });
  ui.paint();
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .lt-jhead"), null, "workflow header hidden once settled");
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .lt-wf-folded"), null, "folded workflow summary hidden once settled");
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .lt-ledger"), null, "steps ledger hidden once settled");
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .lt-baton"), null, "relay baton hidden once settled");
  const res = ui.document.querySelector("#lt-task-ask-1 .lt-res");
  assert.ok(res, "result still shown");
  assert.equal(res.classList.contains("is-after-wf"), false, "no after-workflow spacing/border");
  assert.equal(res.classList.contains("has-baton"), false, "no baton class");
  const firstLine = res.querySelector("button.lt-res-head[data-act='line-work']");
  assert.ok(firstLine, "result first line is clickable for Run details");
  assert.equal(firstLine.dataset.step, "work-2");
  ui.ACT["line-work"](firstLine);
  assert.equal(ui.S.lineSel?.id, "work-2", "clicking the result's first line opens Run details");
  assert.ok(ui.document.querySelector("#lpPanel .lpp-wf-sel"), "Run details panel has the workflow step switcher");

  // Tail: next step and review fold into one row made by study.js.
  assert.equal(ui.document.querySelector("#lpTasks #lpNext"), null, "next step folded");
  assert.equal(ui.document.querySelector("#lpTasks .lt-rall"), null, "review folded");
  const tail = ui.document.querySelector("#lpTasks .lt-study-tail");
  assert.ok(tail, "one folded tail row");
  assert.equal(feedChildren(ui).at(-1), tail, "the row is the end of the feed");
  assert.ok(tail.querySelector(".st-tail-row"), "the row is study.js's");
  const m = ui.tails.at(-1);
  assert.match(m.next, /id="lpNext"/, "hook gets the next step HTML");
  assert.match(m.review, /lt-rall/, "hook gets the review HTML");
  ui.ACT["lt-study-tail"](tail.querySelector("[data-act='lt-study-tail']"));
  const open = ui.document.querySelector("#lpTasks .lt-study-tail.is-open");
  assert.ok(open, "the tail opens");
  assert.ok(open.querySelector("#lpNext [data-act='lt-next-go']"), "with the next step as it was");
  assert.match(open.querySelector(".lt-rall").textContent, /Mark all reviewed/, "and the review as it was");
  assert.equal(open.querySelector("[data-act='lt-study-tail']").getAttribute("aria-expanded"), "true");
  // It stays open over a repaint (LINE_LIFE), and folds again.
  ui.context.paintLineLifecycle(ui.proj, ui.proj.lines[0]);
  assert.ok(ui.document.querySelector("#lpTasks .lt-study-tail.is-open #lpNext"));
  assert.equal(ui.eval("LINE_LIFE.studyTailOpen.has('learn-calc')"), true);
  ui.ACT["lt-study-tail"](ui.document.querySelector("#lpTasks .lt-study-tail [data-act='lt-study-tail']"));
  assert.equal(ui.document.querySelector("#lpTasks #lpNext"), null, "folds again");

  // Without study.js the page folds with its own row.
  const bare = loadLineUi({ line:wfLine({ pageType:"study" }), hooks:false });
  bare.paint();
  const own = bare.document.querySelector("#lpTasks .lt-study-tail [data-act='lt-study-tail']");
  assert.ok(own, "fallback row");
  assert.equal(own.getAttribute("aria-expanded"), "false");
  bare.ACT["lt-study-tail"](own);
  assert.ok(bare.document.querySelector("#lpTasks .lt-study-tail.is-open #lpNext"));
});

test("a study Task keeps a pending decision visible outside the fold", () => {
  const line = wfLine({ pageType:"study" });
  const ui = loadLineUi({ line });
  ui.paint();
  const m = ui.context.lineStepsModel(ui.proj, line);
  m.needs = { ...(m.needs || {}), next:{ kind:"decline", key:"work-2", why:"You said this missed the point.", title:"Try again", baseAsk:"Try again", chips:[] } };
  ui.view.querySelector("#lpTasks").innerHTML = ui.context.tasksFeedHTML(ui.proj, line, m);
  const next = ui.document.querySelector("#lpTasks #lpNext.is-decline");
  assert.ok(next, "decision stays on the page");
  assert.equal(next.closest(".lt-study-tail"), null, "not inside the fold");
});

test("a running or stopped study Task keeps its steps open", () => {
  const running = loadLineUi({ line:wfLine({ pageType:"study", status:"working", wfState:"running" }) });
  running.paint();
  assert.ok(running.document.querySelector("#lt-task-ask-1 .lt-ledger"), "running: steps open");
  assert.equal(running.document.querySelector("#lpTasks .lt-study-tail"), null, "running: no folded tail");

  const errored = loadLineUi({ line:wfLine({ pageType:"study", status:"error", wfState:"error", errored:true }) });
  errored.paint();
  assert.ok(errored.document.querySelector("#lt-task-ask-1 .lt-ledger"), "error: steps open");
});

test("a direct study Run hides its job header and Helpers row, and opens Run details from the result's first line", () => {
  const line = {
    id:"d", slug:"d", title:"Check my proof", status:"done", topicPath:"lines/d.md", pageType:"study",
    stations:[
      { id:"ask-1", index:0, kind:"ask", state:"done", text:"Check my proof", when:"2026-12-10 10:00", files:[], pictures:[] },
      { id:"work-1", index:1, kind:"work", state:"done", reviewed:true, agent:"claude", out:"Your proof holds.", files:[], pictures:[], skills:[{ id:"s", name:"Prove it before done" }] },
    ],
  };
  const ui = loadLineUi({ line });
  ui.context.wfStepHelpers = () => ({ skills:[{ name:"Prove it before done" }], opinions:[] });
  ui.context.wfHelperRowHTML = () => '<div class="wf-helpers-row">Helpers</div>';
  ui.paint();
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .lt-jhead"), null, "job header hidden for settled direct study Run");
  assert.equal(ui.document.querySelector("#lt-task-ask-1 .wf-helpers-row"), null, "Helpers hidden for settled direct study Run");
  const firstLine = ui.document.querySelector("#lt-task-ask-1 button.lt-res-head[data-act='line-work']");
  assert.ok(firstLine, "result first line is clickable for Run details");
  ui.ACT["line-work"](firstLine);
  assert.equal(ui.S.lineSel?.id, "work-1", "clicking the result's first line opens Run details");

  line.pageType = "";
  const plain = loadLineUi({ line });
  plain.context.wfStepHelpers = ui.context.wfStepHelpers;
  plain.context.wfHelperRowHTML = ui.context.wfHelperRowHTML;
  plain.paint();
  assert.ok(plain.document.querySelector("#lt-task-ask-1 .lt-jhead.is-direct"), "default keeps direct header");
  assert.ok(plain.document.querySelector("#lt-task-ask-1 .wf-helpers-row"), "default keeps Helpers open");
  assert.equal(plain.document.querySelector("#lt-task-ask-1 .lt-jhead-toggle"), null, "and no new toggle");
});

test("More places Study layout as a quiet checkable row in This Task instead of a Quick controls tile, hidden when the Task cannot be changed", () => {
  const line = wfLine();
  const ui = loadLineUi({ line });
  ui.paint();
  const btn = () => ui.document.querySelector(".lp-line-menu[data-act='line-menu']");
  const quickTile = () => (ui.menus() || []).flatMap(g => g.tiles || []).find(t => t.id === "study");
  const item = () => (ui.menus() || []).flatMap(g => g.items || []).find(t => t.id === "study");
  ui.ACT["line-menu"](btn());
  assert.equal(quickTile(), undefined, "not in Quick controls tiles");
  assert.ok(item(), "shown in This Task menu group");
  assert.equal(item().label, "Study layout");
  assert.equal(item().note, "Notes, flashcards & hints");
  assert.equal(item().checked, false);
  assert.equal(item().on, false);
  line.pageType = "study";
  ui.ACT["line-menu"](btn());
  assert.equal(item().checked, true, "checked for a study Task");
  assert.equal(item().on, true, "marked active for a study Task");

  line.archived = true; ui.ACT["line-menu"](btn());
  assert.equal(item(), undefined, "archived: none"); line.archived = false;
  ui.proj.readOnly = true; ui.ACT["line-menu"](btn());
  assert.equal(item(), undefined, "read-only project: none"); ui.proj.readOnly = false;
  ui.context.HOSTED = { read:true }; ui.ACT["line-menu"](btn());
  assert.equal(item(), undefined, "hosted read-only: none"); ui.context.HOSTED = false;
});

test("the Study layout menu row updates the page first, then saves, and puts it back if saving fails, even mid-Run", async () => {
  const line = wfLine({ status:"working", wfState:"running" });
  line.running = true;
  const ui = loadLineUi({ line });
  ui.paint();
  const btn = ui.document.querySelector(".lp-line-menu[data-act='line-menu']");
  ui.ACT["line-menu"](btn);
  const item = ui.menus().flatMap(g => g.items || []).find(t => t.id === "study");
  assert.ok(item, "row offered while a Run is going");
  const done = item.fn();
  assert.equal(line.pageType, "study", "set before the save returns");
  assert.equal(line.pageTypeBy, "you");
  assert.ok(ui.document.querySelector("#lpHead .lp-study-tag"), "page repainted at once");
  await done;
  const post = ui.calls.find(c => c.url === "/projects/p1/topics/learn-calc/page");
  assert.ok(post, "POST page");
  assert.equal(post.method, "POST");
  assert.equal(JSON.stringify(post.body), JSON.stringify({ type:"study" }));

  // Back to default, but the save fails: the page goes back and says why.
  ui.failApi("Could not save");
  ui.ACT["line-menu"](ui.document.querySelector(".lp-line-menu[data-act='line-menu']"));
  const off = ui.menus().flatMap(g => g.items || []).find(t => t.id === "study");
  assert.equal(off.checked, true);
  const undo = off.fn();
  assert.equal(line.pageType, "", "set to default at once");
  assert.equal(ui.document.querySelector("#lpHead .lp-study-tag"), null);
  await undo;
  assert.equal(JSON.stringify(ui.calls.filter(c => c.url.endsWith("/page")).at(-1).body), JSON.stringify({ type:"default" }));
  assert.equal(line.pageType, "study", "reverted");
  assert.equal(line.pageTypeBy, "you", "the earlier saved choice is back");
  assert.ok(ui.document.querySelector("#lpHead .lp-study-tag"), "label back");
  assert.ok(ui.toasts.some(t => /Could not save/.test(String(t))), "toast says why");
});

test("the Study column docks beside a study Task and steps aside for This Run, the Canvas panel, the browser and narrow windows", () => {
  const storage = new Map([["penecho.studyWidth", "500"]]);
  const ui = loadLineUi({ line:wfLine({ pageType:"study" }), storage });
  ui.paint();
  ui.context.mountLine(ui.proj, ui.S.route);
  const page = () => ui.document.querySelector("#linePage");
  const aside = () => ui.document.querySelector("aside.lp-study#lpStudy");
  assert.ok(aside(), "aside in the page");
  assert.ok(page().classList.contains("has-study"), "has-study");
  assert.equal(aside().hidden, false);
  assert.equal(aside().dataset.mode, "dock");
  assert.equal(page().style.getPropertyValue("--lp-study-width"), "500px", "own saved width");
  assert.ok(ui.painted.length > 0, "paintStudyPanel called");
  const last = ui.painted.at(-1);
  assert.ok(aside().contains(last.host), "paints into the aside");
  assert.equal(last.mode, "dock");
  assert.match(aside().textContent, /Study panel learn-calc/);
  assert.ok(aside().querySelector(".lp-study-resize[role='separator']"), "its own drag handle");

  // refreshLine repaints it.
  const before = ui.painted.length;
  ui.context.refreshLine();
  assert.ok(ui.painted.length > before, "refreshLine calls paintStudyPanel");

  // This Run open: the panel wins; closed: Study comes back.
  ui.S.lineSel = { id:"work-2" };
  ui.context.syncStudyColumn(ui.proj, ui.proj.lines[0]);
  assert.equal(page().classList.contains("has-study"), false, "This Run takes the place");
  assert.equal(aside().hidden, true);
  ui.S.lineSel = null;
  ui.context.syncStudyColumn(ui.proj, ui.proj.lines[0]);
  assert.ok(page().classList.contains("has-study"), "back once This Run is closed");

  // Browser pane open.
  page().classList.add("has-browser");
  ui.context.syncStudyColumn(ui.proj, ui.proj.lines[0]);
  assert.equal(page().classList.contains("has-study"), false, "not docked beside the browser");
  assert.equal(aside().hidden, true);
  page().classList.remove("has-browser");

  // Beside a Canvas (EMBED).
  ui.context.EMBED = { rail:false };
  ui.context.syncStudyColumn(ui.proj, ui.proj.lines[0]);
  assert.equal(page().classList.contains("has-study"), false, "not docked in EMBED");
  assert.equal(aside().hidden, true);
  ui.context.EMBED = false;

  // Closed with its x: the Task takes the whole page, and that is remembered until More opens it again.
  const item = () => ui.context.studyPanelMenuItems(ui.proj.lines[0])[0];
  assert.equal(item().on, true);
  ui.context.showStudyPanel(false);
  assert.equal(page().classList.contains("has-study"), false, "closed");
  assert.equal(aside().hidden, true);
  assert.equal(ui.eval("localStorage.getItem('penecho.studyClosed')"), "1");
  assert.equal(item().on, false);
  item().fn();
  assert.ok(page().classList.contains("has-study"), "More opens it again");

  // Narrow window: nothing above the Task; More opens the panel over it.
  ui.context.innerWidth = 1100;
  ui.context.syncStudyColumn(ui.proj, ui.proj.lines[0]);
  assert.equal(page().classList.contains("has-study"), false, "≤1100px is not docked");
  assert.equal(aside().hidden, true, "nothing takes room from the Task");
  item().fn();
  assert.equal(aside().dataset.mode, "drawer");
  assert.equal(ui.painted.at(-1).mode, "drawer");
  ui.context.closeStudyDrawer();
  assert.equal(aside().hidden, true);
  ui.context.innerWidth = 1440;

  // study.js may keep it undocked.
  ui.context.studyDocked = () => false;
  ui.context.syncStudyColumn(ui.proj, ui.proj.lines[0]);
  assert.equal(page().classList.contains("has-study"), false, "studyDocked false keeps it undocked");
  ui.context.studyDocked = () => true;

  // Back to default removes the column.
  ui.proj.lines[0].pageType = "";
  ui.context.syncStudyColumn(ui.proj, ui.proj.lines[0]);
  assert.equal(ui.document.querySelector("#lpStudy"), null, "default: column removed");
  assert.equal(page().classList.contains("has-study"), false);
});

test("the Study width is kept between 340 and 640 under its own key", () => {
  const big = loadLineUi({ line:wfLine({ pageType:"study" }), storage:new Map([["penecho.studyWidth", "900"], ["penecho.briefWidth", "420"]]) });
  big.paint();
  big.context.mountLine(big.proj, big.S.route);
  assert.equal(big.document.querySelector("#linePage").style.getPropertyValue("--lp-study-width"), "", "out of range ignored, Brief's width not used");
  assert.equal(big.eval("STUDY_WIDTH_KEY"), "penecho.studyWidth");
  assert.equal(big.eval("clampStudyWidth(200)"), 340);
  assert.equal(big.eval("clampStudyWidth(900)"), 640);
  assert.equal(big.eval("clampStudyWidth(512.4)"), 512);
});

test("line.css lays out the Study column with its own width and hides it where it must not dock", () => {
  const css = read("line.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(/\.lp-study\s*\{[^}]*grid-area:\s*study/.test(css), String(/\.lp-study\s*\{[^}]*grid-area:\s*study/));
  assert.ok(/\.lp\.has-study:not\(\.has-panel\):not\(\.has-browser\)\s*\{[^}]*--lp-study-width[^}]*"side head study"/.test(css), String(/\.lp\.has-study:not\(\.has-panel\):not\(\.has-browser\)\s*\{[^}]*--lp-study-width[^}]*"side head study"/));
  assert.ok(/\.lp\.has-panel \.lp-study,\s*\.lp\.has-browser \.lp-study/.test(css), String(/\.lp\.has-panel \.lp-study,\s*\.lp\.has-browser \.lp-study/));
  assert.ok(/\.lp-study\.is-drawer\s*\{[^}]*position:\s*fixed/.test(css), "a small window opens it over the page");
  assert.ok(/\.lp-study-tag/.test(css), String(/\.lp-study-tag/));
});

// ---------- The composer chip (composer.js) ----------
function composerUi(line) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div><div id="toast" hidden></div></body></html>');
  const ACT = {};
  const S = { cur:"p1", projects:[{ id:"p1", name:"Alpha" }], data:{ p1:{ id:"p1", name:"Alpha", git:false, lines:[line] } }, comp:{}, route:{ view:"line", line:line.id }, quickStart:false };
  const chips = [];
  const storage = new Map();
  const context = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, WeakMap, Promise, RegExp, Error,
    File, Blob, URL:{ createObjectURL:() => "blob:x", revokeObjectURL:() => {} },
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(),
    addEventListener:() => {}, innerWidth:1280, innerHeight:800,
    localStorage:{ getItem:k => storage.get(k) ?? null, setItem:(k, v) => storage.set(k, String(v)), removeItem:k => storage.delete(k) },
    sessionStorage:{ getItem:() => null, setItem:() => {}, removeItem:() => {} },
    location:{ hash:"" }, history:{ state:null, replaceState:() => {} },
    navigator:{ platform:"MacIntel", userAgent:"Mac" },
    getComputedStyle:() => ({ lineHeight:"22px", paddingTop:"0px", paddingBottom:"0px" }),
    matchMedia:() => ({ matches:false, addEventListener:() => {} }),
    S, ACT, ICONS:{}, HOSTED:false, EMBED:false,
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "") => `<svg data-ic="${name}"></svg>`,
    uid:p => `${p}1`, fmtSize:() => "1 KB", FILE_ICON:() => "file",
    pathFor:id => `/projects/${id}`,
    project:id => S.data[id || S.cur] || null,
    lineById:(p, id) => (p?.lines || []).find(l => l.id === id) || null,
    isOrchLine:() => false, can:() => true,
    api:async () => ({ ok:true }), toast:() => {}, dismissToast:() => {},
    closeMenu:() => {}, closeSwitcher:() => {}, unmountLine:() => {}, refreshChrome:() => {},
    renderRail:() => {}, renderProjbar:() => {}, go:() => {}, syncHash:() => {}, render:() => {},
    renderSlash:() => {}, renderPathPreview:() => {}, detectPath:() => ({ kind:"line" }),
    rememberBoxes:() => {}, loadState:async () => {}, loadProjects:async () => {},
    workflowsHere:() => false,
    studyLineBoxChipHTML:(p, l) => { chips.push(l.id); return '<button type="button" class="st-hints" data-act="study-hints">Hints first</button>'; },
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read("composer.js"), context, { filename:"composer.js" });
  const view = document.querySelector("#view");
  view.innerHTML = vm.runInContext(`composerHTML("conv-p1-${line.id}", { placeholder:"Reply", preview:true, on:"step", topic:"${line.id}" })`, context);
  const form = view.querySelector(".composer");
  const paint = () => { delete form.dataset.optFit; vm.runInContext(`lineBoxPaint(document.querySelector(".composer"))`, context); };
  return { form, chips, paint, key:`conv-p1-${line.id}` };
}

test("the Line box shows study.js's chip on a study Task only", () => {
  const line = { id:"l1", slug:"l1", title:"Learn", pageType:"study", stations:[] };
  const ui = composerUi(line);
  ui.paint();
  const opts = () => ui.form.querySelector(`#lbinline-${ui.key}`).innerHTML + ui.form.querySelector(`#lbauto-${ui.key}`).innerHTML;
  assert.match(opts(), /data-act="study-hints"/, "chip placed with the Task options");
  assert.deepEqual(ui.chips.at(-1), "l1");
  line.pageType = "";
  const n = ui.chips.length;
  ui.paint();
  assert.doesNotMatch(opts(), /study-hints/, "no chip for a default Task");
  assert.equal(ui.chips.length, n, "hook not called for a default Task");
});

// Hints first: a Run that started with hints on (station.hints, from Part 1) shows its full solution folded,
// in the Task card, in This Run's result and in the live activity rows. Other Runs keep the old rendering.
function hintUi() {
  const ui = loadLineUi({ line:wfLine({ pageType:"study" }) });
  vm.runInContext(read("markdown.js"), ui.context, { filename:"markdown.js" });
  return ui;
}
const HINTED = "Hint: try u = x and dv = e^x dx.\n\n<details><summary>Full solution</summary>\n\nThe integral is x e^x - e^x + C.\n\n</details>";

test("a hinted Run folds its full solution in the Task card result and in This Run", () => {
  const { context, document, proj } = hintUi();
  const l = proj.lines[0];
  const s = { ...l.stations[2], hints:true, state:"done" };
  for (const html of [context.lnRenderFullMarkdown(proj, l, s, HINTED, "", new Set()), context.resultHTML(proj, l, { ...s, out:HINTED }, null)]) {
    document.querySelector("#view").innerHTML = html;
    const fold = document.querySelector("#view details");
    assert.ok(fold, "the solution is in a fold");
    assert.equal(fold.hasAttribute("open"), false, "the fold starts closed");
    assert.equal(fold.querySelector("summary").textContent.trim(), "Full solution");
    assert.match(fold.textContent, /x e\^x - e\^x \+ C/);
    assert.match(document.querySelector("#view").textContent, /Hint: try u = x/);
    assert.doesNotMatch(html, /&lt;details/, "the tag is not shown as text");
  }
});

test("a Run without hints keeps the old rendering: no fold, the tag stays escaped", () => {
  const { context, proj } = hintUi();
  const l = proj.lines[0];
  const s = { ...l.stations[2], state:"done" };
  const html = context.lnRenderFullMarkdown(proj, l, s, HINTED + "\n\n<script>alert(1)</script>", "", new Set());
  assert.doesNotMatch(html, /<details/);
  assert.doesNotMatch(html, /<script>/);
});

test("a live hinted reply folds a solution that is still being written", () => {
  const { context, document, proj } = hintUi();
  const l = proj.lines[0];
  const s = { ...l.stations[2], hints:true, state:"active" };
  const html = context.nonToolRowHTML({ kind:"say", i:3, text:"Hint: integrate by parts.\n\n<details><summary>Full solution</summary>\n\nStep one: x e^x" }, false, s);
  document.querySelector("#view").innerHTML = html;
  const fold = document.querySelector("#view details");
  assert.ok(fold && !fold.hasAttribute("open"), "the half-written solution is folded");
  assert.match(fold.textContent, /Step one/);
  assert.equal(context.nonToolRowHTML({ kind:"say", i:4, text:"<details>x</details>" }, false, null).includes("<details"), false, "no Run, no fold");
});

// study.js's own row opens and closes itself (data-act="study-tail"): the page adds no second toggle beside it.
test("a tail row that opens itself is the only fold control in the tail", () => {
  const ui = loadLineUi({ line:wfLine({ pageType:"study" }) });
  ui.context.studyTailSummaryHTML = (p, l, m) => `<div class="st-tail"><button type="button" class="st-tail-row" data-act="study-tail" aria-expanded="false">Show details</button><div class="st-tail-body" hidden>${m.next}${m.review}</div></div>`;
  ui.paint();
  const tail = ui.document.querySelector("#lpTasks .lt-study-tail");
  assert.ok(tail, "the tail is folded");
  assert.equal(tail.querySelectorAll("button[aria-expanded]").length, 1, "one fold control, not two");
  assert.equal(tail.querySelector("[data-act='lt-study-tail']"), null);
});

test("code-mapped Tasks keep the Brief column hidden by default on wide screens until opened via More", () => {
  const line = wfLine();
  const ui = loadLineUi({ line, innerWidth:1400 });
  ui.context.window.CodeMapImpact = { enabled:() => true, slot:() => '', mountImpact:() => {}, liveLink:() => '<a class="lp-brief-btn lp-live-map" href="#p1/line/learn-calc/map">Task map</a>' };
  ui.paint();
  const page = () => ui.document.querySelector("#linePage");
  const brief = () => ui.document.querySelector("#lpBrief");
  const moreBtn = () => ui.document.querySelector(".lp-line-menu[data-act='line-menu']");
  const briefTile = () => { ui.ACT["line-menu"](moreBtn()); return (ui.menus() || []).flatMap(g => g.tiles || []).find(t => t.label === "Brief"); };

  assert.equal(page().classList.contains("has-brief"), false, "Brief column is hidden by default at 1400px");
  assert.equal(brief().hidden, true, "#lpBrief starts hidden");
  assert.equal(briefTile().checked, false, "More -> Brief starts unchecked");

  briefTile().fn();
  assert.equal(page().classList.contains("has-brief"), true, "More -> Brief opens the docked Brief column");
  assert.equal(brief().hidden, false, "#lpBrief is visible after opening");
  assert.equal(briefTile().checked, true, "More -> Brief is checked while open");

  briefTile().fn();
  assert.equal(page().classList.contains("has-brief"), false, "More -> Brief hides the Brief column again");
  assert.equal(brief().hidden, true, "#lpBrief is hidden again");
  assert.equal(briefTile().checked, false, "More -> Brief is unchecked again");
});
