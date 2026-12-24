"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

// Skills on the page: the + menu row and the chip in a box, what a send carries, the mark on a Line, the Skills page,
// and the two places Challengers and Skills are both found: the rail's one row beside Schedules, and their tabs in
// the New line page's + panel.
const read = name => require("../helpers/source.js").page(name);
const skill = (extra = {}) => ({ id:"s1", name:"Plain words", text:"Write in plain words.", always:false, uses:0, ...extra });
const challenger = (extra = {}) => ({ id:"c1", name:"Code correctness", brief:"Look for bugs.", runBy:"", ...extra });

function load({ skills = [skill(), skill({ id:"s2", name:"Tests", text:"Add a test.", always:true, uses:3 })], challengers = [challenger()], hosted = false, route = { view:"skills" }, answer = null } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="qsRoot"><form class="composer" data-comp="quick-start"><textarea class="qs-input cmp-input"></textarea></form></div></body></html>');
  const calls = [], toasts = [], navigations = [], menus = [], boxes = {}, quickStarts = [], panel = [];
  const ACT = {};
  const S = { route, quickStart:false, newPage:false, shelfPage:"", railSchedules:null };
  const api = async (url, opts = {}) => {
    calls.push(plain({ url, method:opts.method || "GET", body:opts.body }));
    if (answer) { const got = answer(url, opts); if (got !== undefined) return got; }
    if (url === "/skills") return { skills, missing:0, canRun:true };
    if (url === "/challengers") return { challengers, missing:0, canRun:true };
    return { skills, missing:0, canRun:true };
  };
  const context = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp,
    setTimeout, clearTimeout, S, ACT,
    comp:key => (boxes[key] ||= { text:"", files:[], refers:[], flags:{} }),
    openQuickStart:options => { quickStarts.push(options || {}); },
    rememberBoxes:() => {}, syncComposer:() => {}, closeMenu:() => {},
    qsRefreshAddPanel:(...args) => panel.push(["refresh", ...args]),
    qsSetAddOpen:(open, options) => panel.push(["open", open, options]),
    openMenu:(anchor, items, options) => menus.push({ items, options }),
    $:(sel, root = document) => root.querySelector(sel),
    $$:(sel, root = document) => [...root.querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    api, toast:m => toasts.push(m),
    go:route => navigations.push(route),
    syncHash:() => {}, render:() => { context.rendered = (context.rendered || 0) + 1; },
    HOSTED:hosted, EMBED:false, QS_KEY:"quick-start",
    scheduleBadge:() => ({ running:0, needs:0 }),
    renderRail:() => { context.railDrawn = (context.railDrawn || 0) + 1; },
    matchMedia:() => ({ matches:Boolean(context.iconRail) }),
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read("challengers.js"), context);
  vm.runInContext(read("skills.js"), context);
  vm.runInContext(`takeSkills(${JSON.stringify({ skills, missing:0, canRun:true })}); takeChallengers(${JSON.stringify({ challengers, missing:0, canRun:true })});`, context);
  const form = document.querySelector(".composer");
  // linkedom's <textarea> has no caret.
  document.querySelector(".qs-input").setSelectionRange = () => {};
  // The page's own consts are not on the context: they are read by name.
  context.kitTabs = f => plain(vm.runInContext("kitTabs", context)(f));
  context.skillById = id => vm.runInContext("skillById", context)(id);
  context.skillsBody = list => vm.runInContext("skillsBody", context)(list);
  return { window, document, S, context, calls, toasts, navigations, menus, ACT, boxes, quickStarts, panel, form };
}
const plain = value => JSON.parse(JSON.stringify(value));
const labels = menu => plain(menu.items.filter(i => i.label).map(i => i.label));

test("the rail shows Workflows, then Helpers with Schedules, Challengers and Skills folded under it", () => {
  const ui = load({ route:{ view:"workflows" } });
  const live = '<i class="calm-dot rail-sch-live" aria-hidden="true"></i>';
  const rail = (schedulesOn = false, mark = "") => ui.context.railKitHTML({ schedulesOn, mark });
  const opened = [];
  ui.context.openSchedules = id => opened.push(id);
  // Workflows is a row of its own; Helpers starts folded and Schedules is not on the rail's top level any more.
  let html = rail();
  assert.equal((html.match(/class="rail-item /g) || []).length, 2, "Workflows and Helpers, nothing else");
  assert.match(html, /^<div class="rail-item rail-workflows"><button type="button" class="rail-row on" data-act="open-workflows" aria-current="page"/, "Workflows first, lit on its own page");
  assert.match(html, /data-act="rail-tools" aria-expanded="false"/, "Helpers starts folded");
  assert.doesNotMatch(html, /open-schedules|rail-schedules|open-challengers|open-skills|new-schedule/);
  assert.doesNotMatch(html, /rail-tools-btn is-here/, "the Workflows page does not light Helpers");
  // Clicking Helpers opens Schedules, Challengers and Skills under it, in that order, and draws the rail again.
  ui.ACT["rail-tools"](ui.document.body);
  assert.equal(ui.context.railDrawn, 1);
  html = rail();
  assert.match(html, /aria-expanded="true"/);
  assert.match(html, /class="rail-tools-list"[^>]*>.*data-act="open-schedules".*data-act="open-challengers".*data-act="open-skills"/);
  assert.doesNotMatch(html.slice(html.indexOf("rail-tools-list")), /open-workflows|Workflows/, "Workflows is not under Helpers");
  ui.ACT["rail-tools"](ui.document.body);
  assert.doesNotMatch(rail(), /rail-tools-list/);
  // The Schedules page opens Helpers by itself and lights its row; the mark sits on that row.
  ui.S.route = { view:"schedules" };
  html = rail(true, live);
  assert.match(html, /rail-tools-btn is-here" data-act="rail-tools" aria-expanded="true"/);
  assert.match(html, /class="rail-row on" data-act="open-schedules" aria-current="page"[^>]*>.*<\/span>[^<]*<i class="calm-dot rail-sch-live"/);
  assert.doesNotMatch(html, /rail-tools-marks/, "no mark on the Helpers row while it is open");
  assert.doesNotMatch(html, /class="rail-row on" data-act="open-workflows"/);
  // Folded by hand, Helpers stays lit on that page and carries the mark.
  ui.ACT["rail-tools"](ui.document.body);
  html = rail(true, live);
  assert.match(html, /rail-tools-btn is-here" data-act="rail-tools" aria-expanded="false"/, "folded by hand, it stays folded on the same page");
  assert.match(html, /<span class="rail-tools-marks"><i class="calm-dot rail-sch-live"/);
  assert.doesNotMatch(html, /rail-tools-list/);
  // Away from the Schedules page, a mark still shows on the folded row, and Helpers is not lit.
  ui.S.route = { view:"workflows" };
  html = rail(false, live);
  assert.match(html, /rail-tools-btn" data-act="rail-tools" aria-expanded="false"[^>]*>.*<span class="rail-tools-marks"><i class="calm-dot rail-sch-live"/);
  // On Skills, Helpers opens by itself and lights Skills; a new page of those opens it again after a fold.
  ui.S.route = { view:"skills" };
  html = rail();
  assert.match(html, /rail-tools-btn is-here" data-act="rail-tools" aria-expanded="true"/);
  assert.match(html, /class="rail-row on" data-act="open-skills" aria-current="page"/);
  assert.doesNotMatch(html, /class="rail-row on" data-act="open-(schedules|challengers|workflows)"/);
  ui.ACT["rail-tools"](ui.document.body);
  ui.S.route = { view:"challengers" };
  assert.match(rail(), /aria-expanded="true"/, "a new page of those opens it again");
  // The rail of icons: Helpers opens the same members as a menu instead, Schedules among them.
  ui.context.iconRail = true;
  ui.S.route = { view:"schedules" };
  const drawn = ui.context.railDrawn;
  ui.ACT["rail-tools"](ui.document.body);
  assert.equal(ui.context.railDrawn, drawn);
  assert.deepEqual(labels(ui.menus.at(-1)), ["Routines", "Challengers", "Skills", "UI Designs", "Slides"]);
  assert.equal(ui.menus.at(-1).items.find(i => i.label === "Routines").on, true);
  assert.equal(ui.menus.at(-1).items.find(i => i.label === "Skills").on, false);
  ui.menus.at(-1).items.find(i => i.label === "Routines").fn();
  assert.equal(opened.length, 1, "Routines opens from the menu");
  ui.context.iconRail = false;
  // While New line or a Canvas is open, nothing stays lit and clicking still navigates via go().
  ui.S.route = { view:"skills" };
  ui.S.quickStart = true;
  assert.doesNotMatch(rail(), /rail-row on|is-here/);
  ui.S.quickStart = false;
  ui.window.PenEchoCanvasShell = { active:true };
  assert.doesNotMatch(rail(true), /rail-row on|is-here/);
  ui.ACT["open-skills"]();
  assert.deepEqual(plain(ui.navigations.at(-1)), { view:"skills" }, "clicking Skills over an open Canvas navigates through go()");
  ui.ACT["open-workflows"]();
  assert.deepEqual(plain(ui.navigations.at(-1)), { view:"workflows" });
  ui.window.PenEchoCanvasShell = { active:false };
  // The tabs along the top of those pages include Routines, Challengers, Skills, UI Designs, Slides, Workflows.
  ui.S.route = { view:"skills" };
  const nav = ui.context.kitProjbarNavHTML();
  assert.match(nav, /class="subnav kit-subnav"/);
  assert.match(nav, /data-act="open-skills" class="on" aria-current="page"/);
  assert.deepEqual([...nav.matchAll(/data-act="(open-[a-z-]+)"/g)].map(m => m[1]), ["open-schedules", "open-challengers", "open-skills", "open-ui-designs", "open-slides", "open-workflows"]);
  // schedules.js draws its row through it and checks quickStart/newPage/shelfPage/Canvas.
  const schJs = read("schedules.js");
  assert.match(schJs, /typeof railKitHTML === 'function'\) return railKitHTML\(/);
  assert.match(schJs, /!S\.quickStart && !S\.newPage && !S\.shelfPage && !canvasOn/);
  // On penecho.ai no agent runs and Slides is hidden: Helpers folds Routines and UI Designs only (no Challengers, Skills, Slides, or Workflows).
  const hostedUi = load({ hosted:true, route:{ view:"schedules" } });
  const hosted = hostedUi.context.railKitHTML({ schedulesOn:true });
  assert.doesNotMatch(hosted, /open-challengers|open-skills|open-slides|open-workflows/);
  assert.match(hosted, /data-act="rail-tools"/);
  assert.match(hosted, /class="rail-row on" data-act="open-schedules"/);
  assert.match(hosted, /data-act="open-ui-designs"/);
  const hostedNav = hostedUi.context.kitProjbarNavHTML();
  assert.deepEqual([...hostedNav.matchAll(/data-act="(open-[a-z-]+)"/g)].map(m => m[1]), ["open-schedules", "open-ui-designs"]);
});

test("the Personal agent's row and dot follow Helpers, and Schedules' mark shares the folded row with it", () => {
  const ui = load({ route:{ view:"workflows" } });
  ui.context.paShown = () => true;
  ui.context.PA = { prof:{ pending:[1] } };
  ui.context.paRailRowHTML = (row, here) => row("open-personal", "personal", "Personal agent", here === "personal").replace("</button>", '<i class="pa-dot"></i></button>');
  const live = '<i class="calm-dot rail-sch-live"></i>';
  let html = ui.context.railKitHTML({ schedulesOn:false, mark:live });
  assert.match(html, /<span class="rail-tools-marks"><i class="calm-dot rail-sch-live"><\/i><i class="pa-dot" aria-label="Learned something"><\/i><\/span>/);
  ui.ACT["rail-tools"](ui.document.body);
  html = ui.context.railKitHTML({ schedulesOn:false, mark:live });
  assert.match(html, /class="rail-tools-list"[^>]*>.*data-act="open-schedules".*rail-sch-live.*data-act="open-personal".*pa-dot/);
  assert.doesNotMatch(html, /rail-tools-marks/);
  ui.ACT["rail-tools"](ui.document.body);
  // Nothing to fold but the Personal agent: Helpers still holds Schedules and it.
  const lone = load({ skills:[], challengers:[], route:{ view:"schedules" } });
  lone.context.paShown = () => true;
  lone.context.PA = { prof:{ pending:[] } };
  assert.match(lone.context.railKitHTML({ schedulesOn:true }), /rail-tools-btn is-here"/);
});

test("the + of a box has a Skill row, and the picked Skills show as a chip and go with the send", async () => {
  const ui = load();
  const rows = ui.context.skillPlusItems(ui.form, ui.form);
  assert.deepEqual(plain(rows.map(r => r.label)), ["Skill"], "under Challenger, with no line of its own between");
  assert.equal(rows[0].on, false);
  await ui.context.openSkillMenu(ui.form, ui.form);
  const menu = ui.menus.at(-1);
  assert.deepEqual(labels(menu), ["Plain words", "Tests", "Manage skills"]);
  const always = menu.items.find(i => i.label === "Tests");
  assert.equal(always.disabled, true, "an always-on Skill goes with every Ask: nothing to pick");
  assert.equal(always.badge, "Always on");
  menu.items.find(i => i.label === "Plain words").fn();
  const box = ui.context.comp("quick-start");
  assert.deepEqual(plain(box.flags.skills), [{ id:"s1", name:"Plain words" }]);
  assert.match(ui.context.skillChipHTML(box), /data-act="skl-pick"[\s\S]*<strong>Skill<\/strong><span>Plain words<\/span>[\s\S]*data-act="skl-clear"/);
  assert.deepEqual(plain(ui.context.skillsBody(box.flags.skills)), { skills:["s1"] });
  assert.deepEqual(plain(ui.context.skillsBody([])), {});
  ui.ACT["skl-clear"](ui.form);
  assert.equal(box.flags.skills, undefined);
  assert.equal(ui.context.skillChipHTML(box), "");
  // Every send carries them: the box of a Line, the New line page and the Orchestrator's.
  assert.match(read("composer.js"), /skillsBody\(took\?\.skills\)/);
  assert.match(read("quick-line.js"), /skillsBody\(eff\.skills\)/);
  assert.match(read("orchestrator.js"), /skillsBody\(job\.skills\)/);
});

test("an Ask sent with Skills says so under its words", () => {
  const ui = load();
  const tag = ui.context.skillTagHTML({ kind:"ask", skills:["Plain words", "Tests"] });
  assert.match(tag, /data-act="open-skill" data-skl-name="Plain words"/);
  assert.match(tag, /Skill · Plain words, Tests/);
  assert.equal(ui.context.skillTagHTML({ kind:"ask", skills:[] }), "");
  assert.equal(ui.context.skillTagHTML({ kind:"work", skills:["Plain words"] }), "");
  assert.match(read("line.js"), /skillTagHTML\(s\)/);
});

test("the Skills page shows the list, what one tells the agent, Always on, and how it works", () => {
  const ui = load();
  const html = ui.context.skillsPageHTML({}, { view:"skills", skill:"s2" });
  assert.match(html, /class="sch-wrap chl-wrap skl-wrap"/);
  assert.match(html, /data-act="skl-select" data-skl="s1"/);
  assert.match(html, /<span class="skl-row-on">Always on<\/span>/);
  assert.match(html, /Used 3 times/);
  assert.match(html, /id="sklName"[^>]*value="Tests"/);
  assert.match(html, /What the agent is told/);
  assert.match(html, /id="sklText"[^>]*>Add a test\.<\/textarea>/);
  assert.match(html, /id="sklAlways" role="switch" aria-checked="true"/);
  assert.match(html, /data-act="kit-ask" data-kit="skills" data-id="s2"/);
  assert.match(html, /data-act="skl-remove" data-skl="s2"/);
  // A new one: nothing to remove yet.
  const making = ui.context.skillsPageHTML({}, { view:"skills", skill:"new" });
  assert.match(making, />Create<\/button>/);
  assert.doesNotMatch(making, /skl-remove/);
  // On penecho.ai it says where Skills work.
  assert.match(load({ hosted:true }).context.skillsPageHTML({}, { view:"skills" }), /Skills work in PenEcho on a computer\./);
  // The Challengers page is explained the same way.
  assert.match(read("challengers.js"), /kitHowHTML\('challengers'\)/);
});

test("the + panel has Workflows first with neutral styling, followed by compact, responsive Challengers and Skills selectors with counts", () => {
  const ui = load();
  const box = ui.context.comp("quick-start");
  assert.deepEqual(ui.context.kitTabs(ui.form), ["workflows", "challengers", "skills"]);
  const tabs = ui.context.kitTabsHTML(ui.form, box, "skills");
  const { document:tabDocument } = parseHTML(`<div>${tabs}</div>`);
  const buttons = [...tabDocument.querySelectorAll(".qs-kit-tab")];
  assert.deepEqual(buttons.map(button => button.dataset.tab), ["workflows", "challengers", "skills"]);
  assert.ok(buttons.every(button => button.getAttribute("role") === "tab" && button.dataset.act === "qs-add-tab"));
  assert.equal(tabDocument.querySelector('[role="tablist"]').getAttribute("aria-label"), "Workflows, Challengers and Skills");
  const byId = Object.fromEntries(buttons.map(button => [button.dataset.tab, button]));
  assert.equal(byId.challengers.querySelector(".qs-kit-label").textContent, "Challengers");
  assert.equal(byId.challengers.querySelector(".qs-tab-cnt").textContent, "1");
  assert.equal(byId.skills.querySelector(".qs-kit-label").textContent, "Skills");
  assert.equal(byId.skills.querySelector(".qs-tab-cnt").textContent, "2");
  assert.equal(byId.workflows.querySelector(".qs-kit-label").textContent, "Workflows");
  assert.equal(byId.workflows.querySelector(".qs-tab-cnt").textContent, "0", "an empty selector still shows its count");
  assert.equal(byId.skills.getAttribute("aria-selected"), "true");
  assert.equal(byId.challengers.title, "Independent AI checks before you see it");
  assert.equal(byId.skills.title, "Craft rules the agent follows");
  assert.doesNotMatch(tabs, /qs-kit-say/, "long descriptions stay out of the selector row");
  const css = read("skills.css");
  const darkCss = read("dark.css");
  assert.match(css, /\.qs-tabs-wrap\.qs-kit-tabs\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\);[^}]*overflow:\s*visible;/);
  assert.match(css, /\.qs-tabs-wrap \.qs-kit-tab\s*\{[^}]*min-width:\s*0;[^}]*width:\s*100%;/);
  assert.doesNotMatch(css, /\.qs-kit-tab\[data-tab="workflows"\]/, "Workflows tab uses standard neutral .qs-kit-tab styling without custom tint");
  assert.doesNotMatch(css, /\.qs-kit-tab\[data-tab="workflows"\][^{]*\{[^}]*border-left\s*:/i, "PE-1984: no decorative left accent bar on Workflows tab");
  assert.doesNotMatch(css, /\.qs-kit-tab\[data-tab="workflows"\][^{]*\{[^}]*text-decoration\s*:\s*underline/i, "PE-1984: no underline on Workflows tab");
  assert.doesNotMatch(darkCss, /\.qs-kit-tab\[data-tab="workflows"\]/, "Dark mode keeps Workflows tab on standard neutral .qs-kit-tab styling without custom tint");
  assert.match(css, /@media \(max-width:\s*600px\)\s*\{[^}]*\.qs-tabs-wrap\.qs-kit-tabs\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/);
  const quickCss = read("quick-line.css"), quickJs = read("quick-line.js");
  assert.match(quickJs, /addTab:'ui'/, "QS.addTab defaults to ui templates");
  assert.match(quickJs, /function qsResetAfterSubmit[\s\S]*?QS\.addTab = 'ui'/, "qsResetAfterSubmit resets QS.addTab to ui");
  assert.match(quickJs, /const def = \(typeof QS_MAKE_ORDER !== 'undefined' && QS_MAKE_ORDER\[0\]\) \|\| 'ui';/, "qsSetAddOpen defaults to ui templates when no make.kind is active");
  assert.doesNotMatch(quickCss, /\.qs-panel-shell\[data-open\][^{]*\{[^}]*display:\s*none/, "the phone does not hide the open helper panel");
  assert.doesNotMatch(quickCss, /\.qs-composer \.qs-plus-btn[^{]*\{[^}]*display:\s*none/, "the phone keeps the + entry point");
  assert.match(quickCss, /\.qs-panel-shell\s*\{\s*margin-right:\s*0;\s*margin-left:\s*0;\s*\}/, "the phone panel stays inside the composer width");
  assert.match(quickCss, /\.qs-add:has\(> \.qs-kit-tabs\) > \.qs-attach-bar/, "the helper-only phone panel leaves Attach hidden");
  assert.match(quickJs, /const phoneTab =[\s\S]*kitTabs\(form\)\[0\][\s\S]*qsSetAddOpen\(!QS\.addOpen, \{ tab:phoneTab, focus:false \}\)/, "phone + opens the first available helper instead of the hidden template gallery");
  const body = ui.context.kitBodyHTML(ui.form, box, "skills");
  assert.match(body, /class="kit-how"/);
  assert.match(body, /data-act="kit-use" data-kit="skills" data-id="s1" aria-pressed="false"/);
  assert.match(body, /class="kit-card-on"[^>]*>[\s\S]*<span>On<\/span><\/span>/, "an always-on Skill shows a calm non-button On badge");
  assert.doesNotMatch(body, /qs-card-use is-always/, "no fake-clickable blue button on an always-on card");
  assert.match(body, /data-act="kit-always" data-id="s1"/);
  assert.match(body, /data-act="kit-edit" data-kit="skills" data-id="new"[\s\S]*Write it[\s\S]*data-act="kit-ask" data-kit="skills"[\s\S]*Ask AI/);
  // Use puts it in the box.
  ui.ACT["kit-use"]({ dataset:{ kit:"skills", id:"s1" }, closest:() => ui.form });
  assert.deepEqual(plain(box.flags.skills), [{ id:"s1", name:"Plain words" }]);
  assert.match(ui.context.kitBodyHTML(ui.form, box, "skills"), /data-id="s1" aria-pressed="true"/);
  assert.match(ui.context.kitTabsHTML(ui.form, box, "skills"), /data-tab="skills"[\s\S]*qs-tab-dot/);
  // Challengers the same way, without Always on.
  const chl = ui.context.kitBodyHTML(ui.form, box, "challengers");
  assert.match(chl, /data-act="kit-use" data-kit="challengers" data-id="c1"/);
  assert.doesNotMatch(chl, /kit-always/);
  // The panel renders kitTabsHTML BEFORE template tabs, and Attach no longer has a Challenger button of its own.
  const make = read("make.js");
  assert.match(make, /kitTabsHTML\(form, c, tab\)/);
  assert.match(make, /kitTabsHTML\(form, c, tab\}?[\s\S]*role="tablist" aria-label="\$\{esc\(tr\('Create with template'\)\)\}"/);
  assert.match(make, /QS_MAKE_ORDER\[0\] \|\| \(kit\.includes\('workflows'\) \? 'workflows' : 'ui'\)/);
  assert.match(make, /kitBodyHTML\(form, c, catId\)/);
  assert.doesNotMatch(make, /qs-add-challenger/);
  // Manual-only workflow cards render /goal or Manual badge.
  vm.runInContext(`takeWorkflows(${JSON.stringify({
    canRun:true,
    rules:{ enabled:true },
    roles:{},
    customRoles:[],
    workflows:[
      { id:"goal-loop", name:"Goal Loop", description:"Loop until verified", source:"shipped", enabled:true, valid:true, auto:false, chain:[] },
      { id:"custom-manual", name:"Custom Manual", description:"Manual custom flow", source:"mine", enabled:true, valid:true, auto:false, chain:[] },
      { id:"coding", name:"Coding", description:"Standard coding", source:"shipped", enabled:true, valid:true, auto:true, chain:[] },
    ],
    shownToAgent:1,
    limits:{ most:24, chars:4000 },
  })});`, ui.context);
  const wfBody = ui.context.kitBodyHTML(ui.form, box, "workflows");
  assert.match(wfBody, /Goal Loop[\s\S]*?<span class="kit-card-manual"[^>]*>\/goal<\/span>/, "goal-loop card shows /goal hint");
  assert.match(wfBody, /Custom Manual[\s\S]*?<span class="kit-card-manual"[^>]*>Manual<\/span>/, "other manual-only workflow shows Manual hint");
  assert.doesNotMatch(wfBody, /Coding[\s\S]*?kit-card-manual/, "auto-selectable workflow does not show manual hint");
  // None in a shared note or on penecho.ai.
  ui.form.dataset.sharedNote = "1";
  assert.deepEqual(ui.context.kitTabs(ui.form), []);
  assert.deepEqual(load({ hosted:true }).context.kitTabs(ui.form), []);
});

test("the Challengers page distinguishes reusable checks from the manual Review agent", () => {
  const ui = load({ route:{ view:"challengers", challenger:"c1" } });
  const html = ui.context.challengersPageHTML({}, { view:"challengers", challenger:"c1" });
  const { document } = parseHTML(`<div>${html}</div>`);
  const note = document.querySelector(".chl-review-distinction");
  assert.ok(note, "the distinction is visible on the Challengers page");
  assert.equal(note.textContent, "Challengers are reusable independent checks attached to a request or workflow step. Reviewer is the agent used by the manual Review action on a finished Run, not an auto-review setting.");
  assert.ok(document.querySelector("#chlAuto"), "Challenger auto-stepping remains available");
  assert.ok(document.querySelector("#chlRunBy"), "the Challenger's own agent remains selectable");
});

test("Always on is saved at once from a card, and takes the Skill out of the box's own picks", async () => {
  const after = [skill({ always:true }), skill({ id:"s2", name:"Tests", text:"Add a test.", always:true })];
  const ui = load({ answer:(url, opts) => (opts.method === "PATCH" ? { skills:after, missing:0, canRun:true } : undefined) });
  const box = ui.context.comp("quick-start");
  box.flags.skills = [{ id:"s1", name:"Plain words" }];
  const sw = ui.document.createElement("button");
  sw.dataset.id = "s1";
  ui.form.appendChild(sw);
  await ui.ACT["kit-always"](sw);
  assert.deepEqual(ui.calls.at(-1), { url:"/skills/s1", method:"PATCH", body:{ always:true } });
  assert.equal(sw.getAttribute("aria-checked"), "true");
  assert.equal(box.flags.skills, undefined);
  assert.equal(ui.context.skillById("s1").always, true);
});

test("Ask AI opens the New line page with the first words written, for a new one or for one to change", () => {
  const ui = load();
  assert.equal(ui.context.kitAskWords("skills", null), "Add a PenEcho Skill: ");
  assert.equal(ui.context.kitAskWords("challengers", { name:"Code correctness" }), "Change the PenEcho Challenger “Code correctness”: ");
  ui.ACT["kit-ask"]({ dataset:{ kit:"skills" } });
  assert.equal(ui.context.comp("quick-start").text, "Add a PenEcho Skill: ");
  assert.equal(ui.quickStarts.length, 1);
  // What was typed already is kept under them.
  const typed = load();
  typed.context.comp("quick-start").text = "Dark mode for the settings page";
  typed.ACT["kit-ask"]({ dataset:{ kit:"challengers", id:"c1" } });
  assert.equal(typed.context.comp("quick-start").text, "Change the PenEcho Challenger “Code correctness”: \n\nDark mode for the settings page");
  // On the New line page itself the words go into the box that is open.
  const open = load();
  open.S.quickStart = true;
  open.ACT["kit-ask"]({ dataset:{ kit:"skills", id:"s1" } });
  assert.equal(open.document.querySelector(".qs-input").value, "Change the PenEcho Skill “Plain words”: ");
  assert.deepEqual(open.panel.at(-1).slice(0, 2), ["open", false]);
  assert.equal(open.quickStarts.length, 0);
});

test("workflow Ask AI fills the open composer, selects the first blank and closes Add", () => {
  const ui = load();
  ui.S.quickStart = true;
  ui.context.QS = { wfOverride:null, addOpen:true };
  const box = ui.context.comp("quick-start");
  box.text = "My existing draft";
  box.flags.make = { kind:"slides" };
  box.flags.skills = [{ id:"s1", name:"Plain words" }];
  const input = ui.document.querySelector(".qs-input");
  let selection;
  input.setSelectionRange = (start, end) => { selection = [start, end]; };
  ui.ACT["kit-ask"]({ dataset:{ kit:"workflows" } });
  assert.equal(input.value, box.text);
  assert.equal(input.value.slice(...selection), "[What should the workflow do?]");
  assert.match(input.value, /\n\nMy existing draft$/);
  assert.equal(box.flags.workflow, "create-workflow");
  assert.equal(box.flags.make.kind, "slides");
  assert.equal(box.flags.skills[0].id, "s1");
  assert.equal(ui.context.QS.wfOverride, true);
  assert.deepEqual(ui.panel.at(-1).slice(0, 2), ["open", false]);
  assert.equal(ui.calls.length, 0);
  assert.equal(ui.quickStarts.length, 0);
});

test("workflow Ask AI respects disabled Workflows and shows an actionable warning instead of selecting Create workflow", () => {
  const ui = load();
  const openedSettings = [];
  const toastCalls = [];
  ui.S.quickStart = true;
  ui.context.QS = { wfOverride:true, addOpen:true };
  ui.context.openSettings = tab => openedSettings.push(tab);
  ui.context.toast = (msg, action) => toastCalls.push({ msg, action });
  const box = ui.context.comp("quick-start");
  box.flags.workflow = "study";
  box.flags.workflows = true;

  // Global Workflows disabled -> keep prompt with blanks, clear workflow pick, warn with Open Settings.
  vm.runInContext('takeWorkflows({ canRun:true, rules:{ enabled:false }, workflows:[{ id:"create-workflow", name:"Create workflow", enabled:true }] })', ui.context);
  ui.ACT["kit-ask"]({ dataset:{ kit:"workflows" } });
  assert.match(box.text, /Create a new PenEcho workflow:/);
  assert.equal(box.flags.workflow, undefined);
  assert.equal(box.flags.workflows, undefined);
  assert.equal(ui.context.QS.wfOverride, null);
  assert.equal(toastCalls.length, 1);
  assert.match(toastCalls[0].msg, /Workflows are turned off/i);
  assert.equal(toastCalls[0].action?.label, "Open Settings");
  toastCalls[0].action.fn();
  assert.deepEqual(openedSettings, ["workflows"]);

  // Global Workflows enabled, but Create workflow itself disabled -> clear pick and warn with Open Workflows.
  toastCalls.length = 0;
  vm.runInContext('takeWorkflows({ canRun:true, rules:{ enabled:true }, workflows:[{ id:"create-workflow", name:"Create workflow", enabled:false }] })', ui.context);
  ui.ACT["kit-ask"]({ dataset:{ kit:"workflows" } });
  assert.equal(box.flags.workflow, undefined);
  assert.equal(box.flags.workflows, undefined);
  assert.equal(toastCalls.length, 1);
  assert.match(toastCalls[0].msg, /Create workflow is turned off/i);
  assert.equal(toastCalls[0].action?.label, "Open Workflows");
});

test("Task Ask bubbles keep helper tags and quotes visible on drafts and folded sent asks", () => {
  const { context, document } = load();
  Object.assign(context, {
    ICONS:{}, addEventListener:() => {},
    LINE_LIFE:{ askExpanded:new Set() },
    cleanAskBody:text => text,
    lnSaidHTML:context.esc,
    lnAskLong:text => text.length > 100,
    stationById:(line, id) => line.stations.find(s => s.id === id),
    quoteInner:(label, words) => `<strong>${context.esc(label)}</strong><span>${context.esc(words)}</span>`,
  });
  vm.runInContext(read("make.js"), context, { filename:"make.js" });
  vm.runInContext('takeWorkflows({ workflows:[{ id:"study", name:"Study" }] })', context);
  const lineSrc = read("line.js");
  const source = (start, end) => lineSrc.slice(lineSrc.indexOf(start), lineSrc.indexOf(end, lineSrc.indexOf(start)));
  vm.runInContext(source("function isOrchLine(", "function askItem("), context);
  vm.runInContext(source("function lnAskToolsHTML(", "// The Work a person stopped"), context);

  const line = { id:"task-1", workflows:true, stations:[{ id:"note-1", kind:"note" }] };
  const ask = {
    id:"ask-1", kind:"ask", workflowPick:"study", orchestrate:true,
    make:{ kind:"slides", sub:"auto" }, challengers:["Code correctness"], skills:["Plain words"],
    refers:[{ step:"note-1", label:"Background", words:"Prior decision" }],
    text:`${"Long Ask. ".repeat(30)}\n> Schedule to change: “Weekly update” · id sch_weekly`,
  };
  const render = (station, open) => {
    document.body.innerHTML = context.lnAskHTML({}, line, { id:station.id, ask:station, unsent:station.unsent }, open, {
      unsent:station.unsent ? '<div class="unsent-box">Run</div>' : "",
    });
    return document.querySelector(".ln-said");
  };
  for (const unsent of [true, false]) {
    const bubble = render({ ...ask, unsent }, unsent);
    const tags = bubble.querySelector(":scope > .ln-ask-tags");
    assert.ok(tags, "tags belong to the bubble and sit outside the clamped text");
    assert.equal(tags.querySelector(".lp-orch-tag"), null, "Orchestrator pill is never shown in Ask bubbles");
    assert.doesNotMatch(tags.textContent, /Orchestrator/);
    assert.match(tags.textContent, /Slides.*Challenger · Code correctness.*Skill · Plain words.*Workflow · Study/);
    assert.equal(tags.querySelectorAll("button").length, 3, "template, Skill and Challenger can be opened directly");
    assert.equal(bubble.querySelector(".ln-ask-quotes [data-act='line-stop']").dataset.step, "note-1");
    assert.equal(bubble.querySelector(".ln-ask-quotes [data-act='sch-open']").dataset.sch, "sch_weekly");
    assert.doesNotMatch(bubble.querySelector(".ln-ask").textContent, /Weekly update/);
    if (unsent) assert.equal(tags.nextElementSibling.className, "unsent-box");
  }

  // An Orchestrator Line's first Ask also omits the Orchestrator pill, while UI templates (built-in and custom) still render.
  const orchLine = { id:"task-orch", workflows:true, orchestratorRef:"orch-1", stations:[{ id:"ask-ui", kind:"ask" }] };
  const uiAsk = { id:"ask-ui", kind:"ask", orchestrate:true, make:{ kind:"ui", sub:"quiet-product" }, text:"Design settings" };
  document.body.innerHTML = context.lnAskHTML({}, orchLine, { id:uiAsk.id, ask:uiAsk, unsent:false }, true);
  const uiTags = document.querySelector(".ln-said > .ln-ask-tags");
  assert.ok(uiTags);
  assert.equal(uiTags.querySelector(".lp-orch-tag"), null);
  assert.doesNotMatch(uiTags.textContent, /Orchestrator/);
  assert.match(uiTags.textContent, /UI Design/);

  const customUiAsk = { id:"ask-custom-ui", kind:"ask", make:{ kind:"ui", sub:"custom-brand", subLabel:"Brand System" }, text:"Custom UI" };
  document.body.innerHTML = context.lnAskHTML({}, line, { id:customUiAsk.id, ask:customUiAsk, unsent:false }, true);
  assert.match(document.querySelector(".ln-said > .ln-ask-tags").textContent, /UI Design · Brand System/);

  const empty = render({ ...ask, text:"", workflowPick:"create-workflow", refers:[], unsent:false }, true);
  assert.equal(empty.querySelector(".ln-ask"), null);
  assert.match(empty.querySelector(".ln-ask-tags").textContent, /Slides.*Workflow · Create workflow/);

  // Steered Asks (.lt-added) inside a user's Task bubble also keep their picked template, helpers, and workflow tags,
  // while a plain steer without selections stays clean (no Auto pill).
  context.lineShortDate = when => when;
  context.lnSay = context.esc;
  const steeredTask = {
    id:"ask-1",
    ask:{ id:"ask-1", kind:"ask", text:"Initial request", unsent:false },
    unsent:false,
    steers:[
      { id:"ask-2", kind:"ask", when:"15:49", text:"Switch to study notes", orchestrate:true, make:{ kind:"slides", sub:"auto" }, challengers:["Code correctness"], skills:["Plain words"], workflowPick:"study" },
      { id:"ask-3", kind:"ask", when:"15:52", text:"Plain follow-up", orchestrate:true, workflowPick:"auto" },
    ],
  };
  document.body.innerHTML = context.lnAskHTML({}, line, steeredTask, true);
  const steerRows = [...document.querySelectorAll(".lt-added")];
  assert.equal(steerRows.length, 2);
  const steerTags = steerRows[0].querySelector(".ln-ask-tags");
  assert.ok(steerTags, "steered Ask with selected template/helpers/workflow renders its tags");
  assert.doesNotMatch(steerTags.textContent, /Orchestrator/);
  assert.match(steerTags.textContent, /Slides.*Challenger · Code correctness.*Skill · Plain words.*Workflow · Study/);
  assert.equal(steerRows[1].querySelector(".ln-ask-tags"), null, "plain steer does not render Orchestrator or Auto workflow tags");

  const draft = { kind:"ask", unsent:true };
  assert.equal(context.workflowTagHTML(draft, {}, line), "", "unsent draft does not show Auto workflow pill");
  assert.equal(context.workflowTagHTML(draft, {}, { ...line, workflows:false }), "", "unsent draft does not show Off workflow pill");
  assert.equal(context.workflowTagHTML({ ...draft, workflowPick:"none" }, {}, line), "", "none workflowPick does not show Off pill");
  assert.equal(context.workflowTagHTML({ ...draft, workflowPick:"auto" }, {}, line), "", "auto workflowPick does not show Auto pill");
  assert.equal(context.workflowTagHTML({ ...draft, workflowPick:"off" }, {}, line), "", "off workflowPick does not show Off pill");
  assert.equal(context.workflowTagHTML({ ...draft, canvas:"files/c.penecho.json" }, {}, line), "");
  assert.equal(context.workflowTagHTML({ ...draft, unsent:false }, {}, line), "");
  assert.equal(context.workflowTagHTML({ ...draft, unsent:false, workflowPick:"none" }, {}, line), "");
  assert.equal(context.workflowTagHTML({ ...draft, unsent:false, workflowPick:"auto" }, {}, line), "");
  assert.match(context.workflowTagHTML({ ...draft, workflowPick:"study" }, {}, line), /Workflow · <b[^>]*>Study/);
  assert.match(context.workflowTagHTML({ ...draft, unsent:false, workflowPick:"study" }, {}, line), /Workflow · <b[^>]*>Study/);
  const plainDraftBubble = render({ id:"ask-draft", kind:"ask", text:"Draft only", orchestrate:true, unsent:true }, true);
  assert.equal(plainDraftBubble.querySelector(".ln-ask-tags"), null, "plain unsent draft renders no Orchestrator/Auto/Off pills");
  const pagesSrc = read("pages.js");
  assert.match(pagesSrc, /SEND\.home = async[\s\S]*?challengersBody\(challengers\)[\s\S]*?skillsBody\(skills\)[\s\S]*?workflow:wfPicked/);
});

test("Skills has its page, its address, its title and its place in the bundle", () => {
  const main = read("main.js"), pages = read("pages.js"), { wholeFiles } = require("../../apps/web/outputs.cjs"), files = wholeFiles("lines.js");
  assert.match(main, /skills/);
  assert.match(main, /Skills · PenEcho/);
  assert.match(pages, /data-act="new-skill"/);
  assert.equal(files.indexOf("apps/web/lines/skills.js"), files.indexOf("apps/web/lines/challengers.js") + 1);
  const styles = wholeFiles("lines.css");
  assert.ok(styles.indexOf("apps/web/lines/challengers.css") > 0 && styles.indexOf("apps/web/lines/challengers.css") < styles.indexOf("apps/web/lines/skills.css"));
  assert.match(read("navigation.js"), /'open-challengers', 'open-skills'/);
  // Chinese has every word a person reads here.
  const zh = read("i18n.js");
  for (const words of ["Skill", "Skills", "New skill", "Manage skills", "Always on", "What the agent is told", "Rules the agent follows", "A second agent checks the result", "Write it once", "Pick it, or keep it always on", "The agent follows it", "Write it"]) assert.ok(zh.includes(`'${words}': '`), words);
  assert.ok(
    zh.includes("'Challengers are reusable independent checks attached to a request or workflow step. Reviewer is the agent used by the manual Review action on a finished Run, not an auto-review setting.': '")
    || zh.includes("'Challengers are reusable independent checks attached to a request or workflow step. Reviewer is the agent used by the manual Review action on a finished Work, not an auto-review setting.': '"),
    "Challengers distinction phrase in i18n.js"
  );
});

test("untouched Skill and Challenger drafts adopt fresh server updates (e.g. after Ask AI), while keeping unsaved edits", () => {
  const ui = load();
  // Open s1 without editing it.
  ui.context.skillsPageHTML({}, { view:"skills", skill:"s1" });
  // An agent updates s1 on the server and the list reloads.
  ui.context.takeSkills({ skills:[skill({ text:"Updated by AI." }), skill({ id:"s2", name:"Tests", text:"Add a test.", always:true })], missing:0, canRun:true });
  const fresh = ui.context.skillsPageHTML({}, { view:"skills", skill:"s1" });
  assert.match(fresh, /Updated by AI\./, "untouched draft picks up the agent's update");
  assert.match(fresh, /id="sklSave" disabled/, "Save stays disabled when the user made no edits");
  // Now the user edits the draft; a later refresh must NOT clobber their typing.
  vm.runInContext(`SKL.draft.text = "My unsaved edit";`, ui.context);
  ui.context.takeSkills({ skills:[skill({ text:"Another server update." })], missing:0, canRun:true });
  const kept = ui.context.skillsPageHTML({}, { view:"skills", skill:"s1" });
  assert.match(kept, /My unsaved edit/);
  assert.doesNotMatch(kept, /id="sklSave" disabled/, "Save is enabled for real user edits");

  // Same for Challengers.
  ui.context.challengersPageHTML({}, { view:"challengers", challenger:"c1" });
  ui.context.takeChallengers({ challengers:[challenger({ brief:"Updated Challenger brief." })], missing:0, canRun:true });
  const chlFresh = ui.context.challengersPageHTML({}, { view:"challengers", challenger:"c1" });
  assert.match(chlFresh, /Updated Challenger brief\./);
  assert.match(chlFresh, /id="chlSave" disabled/);
});

test("takeSkills prunes deleted or newly always-on Skills from open composer boxes, and kitLoad refreshes stale data", async () => {
  let serverSkills = [skill(), skill({ id:"s2", name:"Tests", text:"Add a test.", always:false })];
  const ui = load({ skills:serverSkills, answer:url => (url === "/skills" ? { skills:serverSkills, missing:0, canRun:true } : undefined) });
  ui.S.comp = ui.boxes;
  const box = ui.context.comp("quick-start");
  box.flags.skills = [{ id:"s1", name:"Plain words" }, { id:"s2", name:"Tests" }];
  // s1 becomes Always on and s2 is deleted on the server.
  ui.context.takeSkills({ skills:[skill({ always:true })], missing:0, canRun:true });
  assert.equal(box.flags.skills, undefined, "always-on and deleted skills are removed from box chips");
  // kitLoad refreshes once data is stale (>5s old), so agent-added skills appear in the + panel.
  serverSkills = [skill(), skill({ id:"s3", name:"Agent made", text:"Added by AI.", always:false })];
  vm.runInContext(`SKL.at = Date.now() - 10000; CHL.at = Date.now() - 10000;`, ui.context);
  ui.context.kitLoad();
  await new Promise(r => setTimeout(r, 15));
  assert.equal(ui.context.skillById("s3")?.name, "Agent made");
});

test("Challenger brief Ask renders clear wording and clickable Challenger links (including older Lines)", async () => {
  const ui = load({ challengers:[
    challenger({ id:"c1", name:"UI pad/phone design" }),
    challenger({ id:"c2", name:"Acceptance review" }),
  ] });
  const line = { stations:[{ id:"work-7", label:"Work 7" }] };
  ui.context.stationById = (l, id) => (l?.stations || []).find(x => x.id === id) || null;
  const briefStep = {
    id:"ask-8", kind:"ask", via:"Challenger",
    text:"Challenge Work 7: UI pad/phone design.",
    challengers:["UI pad/phone design"],
    challenge:{ role:"brief", work:"work-7" },
  };
  const html = ui.context.challengeAskHTML(line, briefStep);
  assert.match(html, /Sent Work 7 to Challenger /);
  assert.match(html, /to check for issues\./);
  assert.match(html, /<button type="button" class="lp-chl-link" data-act="open-challenger" data-chl-name="UI pad\/phone design"/);
  assert.equal(ui.context.challengerTagHTML(briefStep), "", "brief Ask links inline, so no duplicate tag underneath");
  assert.equal(ui.context.challengeAskPlainText(line, briefStep), 'Sent Work 7 to Challenger "UI pad/phone design" to check for issues.');
  // Clicking the inline link navigates straight to that Challenger.
  await ui.ACT["open-challenger"]({ dataset:{ chlName:"UI pad/phone design" } });
  assert.deepEqual(plain(ui.navigations.at(-1)), { view:"challengers", challenger:"c1" });

  // Multiple Challengers render one clickable link each.
  const multiStep = { ...briefStep, challengers:["UI pad/phone design", "Acceptance review"] };
  const multiHtml = ui.context.challengeAskHTML(line, multiStep);
  assert.match(multiHtml, /Sent Work 7 to Challengers /);
  assert.match(multiHtml, /data-chl-name="UI pad\/phone design".*<span class="lp-chl-sep"> and <\/span>.*data-chl-name="Acceptance review"/);
  await ui.ACT["open-challenger"]({ dataset:{ chlName:"Acceptance review" } });
  assert.deepEqual(plain(ui.navigations.at(-1)), { view:"challengers", challenger:"c2" });

  // Feedback Ask keeps a clickable Challenger tag underneath.
  const feedbackStep = { id:"ask-9", kind:"ask", via:"Challenger", text:"Work 8 checked Work 7.", challengers:["UI pad/phone design"], challenge:{ role:"feedback", work:"work-7" } };
  assert.equal(ui.context.challengeAskHTML(line, feedbackStep), "");
  assert.match(ui.context.challengerTagHTML(feedbackStep), /data-act="open-challenger" data-chl-name="UI pad\/phone design"/);

  // Hosted mode renders static non-clickable spans instead of buttons.
  const hosted = load({ hosted:true });
  const hostedHtml = hosted.context.challengeAskHTML(line, briefStep);
  assert.doesNotMatch(hostedHtml, /<button/);
  assert.match(hostedHtml, /class="lp-chl-link is-still"/);
});
