"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

// What helped each workflow step, on the Line page: the one-line step row, the quiet helper row under it, and the Result | Helpers tabs in the
// Work panel. The page is run against hand-made step data in the shape the server sends (modules/workflows/workflow-run.js).

function loadLineUi({ line, files = [], wfRules = {}, wfList = [], activityRows = [], subLines = [], realAv = false } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  if (window.Element?.prototype) {
    window.Element.prototype.scrollTo ||= () => {};
    window.Element.prototype.scrollIntoView ||= () => {};
  }
  const calls = [], toasts = [];
  const ACT = {};
  const LINE_STATUS = require("../../packages/shared/line-status.js");
  const proj = { id:"p1", name:"PenEcho", rev:"r1", lines:[line], files, pictures:[] };
  const S = { cur:"p1", route:{ view:"line", line:line.id }, lineFolded:true, lineRawThread:false, lineSel:null, thisComputer:true, docs:{} };
  const WF = {
    loaded:true,
    canRun:true,
    rules:{ enabled:true, showSteps:true, showTrail:true, allowChange:true, ...wfRules },
    list:wfList.length ? wfList : [
      { id:"small-bug-fix", name:"Small bug fix", description:"One clear fault fixed cleanly.", enabled:true, valid:true },
      { id:"coding", name:"Coding task", description:"A contained change built then reviewed.", enabled:true, valid:true },
      { id:"large-feature", name:"Large feature", description:"Plan first, build parts side by side.", enabled:true, valid:true },
    ],
  };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(),
    addEventListener:() => {}, removeEventListener:() => {},
    innerWidth:1440, innerHeight:900,
    CSS:{ escape:s => String(s) },
    S, ACT, WF, LINE_STATUS, HOSTED:false, EMBED:false,
    KL_MONTHS:["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],
    STATE_COLOR:{ working:"#0284C7", waiting:"#D97706", done:"#047857", error:"#BE123C" },
    KIND:{ ask:"Ask", work:"Work", note:"Note", canvas:"Canvas" },
    SEND:{},
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    texInline:s => String(s ?? ""),
    wordsMd:s => String(s ?? ""),
    replaceMarkdownLinks:s => String(s ?? ""),
    holdMath:s => String(s ?? ""),
    nodeTools:() => "", deleteTool:() => "", stepMeta:() => "",
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    av:(id, sz = 20) => `<span class="av" data-agent="${id}" style="--s:${sz}px">${String(id || "pe").slice(0, 2).toUpperCase()}</span>`,
    agentInfo:id => ({ id, name:{ antigravity:"Antigravity", claude:"Claude Code", codex:"Codex" }[id] || id || "Agent", mono:{ antigravity:"Ag", claude:"Cl", codex:"Cx" }[id] || String(id || "Ag").slice(0, 2), color:"#2563eb" }),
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
    api:async (url, opts = {}) => {
      calls.push({ url, method:opts.method || "GET", body:opts.body });
      if (String(url).includes("/activity")) return { rows:[], seq:0, running:false, started:0, now:"", nows:{}, reviews:{} };
      if (String(url).includes("/diff")) return { files:[] };
      return { ok:true };
    },
    act:async (l, verb, body) => { calls.push({ url:`/topics/${l.slug}/${verb}`, method:"POST", body }); return { ok:true }; },
    toast:m => toasts.push(m),
    renderRail:() => {}, loadState:async () => {}, loadDoc:async () => ({ md:"" }),
    openQuestions:() => [], isPinned:() => false, isTodo:() => false, toReview:() => false, lineReviewed:() => false,
    STATE_TEXT:{ ready:"Ready", reviewed:"Reviewed", notes:"Notes" },
    lineState:l => l?.status || line.status || "done",
    latestWork:l => [...(l?.stations || [])].reverse().find(s => s.kind === "work") || null,
    currentStation:l => l.stations[l.stations.length - 1] || null,
    stateChip:() => "", projectsToggleHTML:() => "", chatButtons:() => "",
    availableAgents:() => [{ id:"antigravity" }, { id:"claude" }],
    composerHTML:() => '<div class="composer"></div>',
    syncComposer:() => {}, focusComposer:() => {}, syncHash:() => {},
    reducedMotion:() => true, workPanelDocked:() => true,
    can:() => true, canMerge:() => false, canRate:() => false,
    reviewMark:() => "", ratingBadge:() => "", orchRatingBadge:() => "",
    nodeIcon:() => "", stepLabel:s => s?.label || "Work",
    lineWorking:l => Boolean(l?.running),
    workRunning:LINE_STATUS.workRunning,
    lineNeedsYou:LINE_STATUS.lineNeedsYou, orchAnswers:LINE_STATUS.orchAnswers, orchOwned:LINE_STATUS.orchOwned,
    branchChip:() => "", parentBarHTML:() => "", walkHTML:() => "",
    renderLineHeader:() => {}, subLinesOf:() => subLines,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  if (realAv) {
    const coreCtx = { window, document, esc:ctx.esc, agentInfo:ctx.agentInfo, matchMedia:() => ({ matches:true }) };
    coreCtx.globalThis = coreCtx;
    vm.createContext(coreCtx);
    vm.runInContext(require("../helpers/source.js").source("apps/web/lines/core.js"), coreCtx, { filename:"core.js" });
    const coreAgents = vm.runInContext("AGENTS", coreCtx);
    coreAgents.antigravity = ctx.agentInfo("antigravity");
    coreAgents.claude = ctx.agentInfo("claude");
    coreAgents.codex = ctx.agentInfo("codex");
    ctx.av = (...args) => coreCtx.av(...args);
  }
  vm.runInContext(require("../helpers/source.js").source("packages/shared/work-pricing.js"), ctx, { filename:"work-pricing.js" });
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/line.js"), ctx, { filename:"line.js" });

  // Mount minimal Line page shell with #lpTasks and #lpPanel.
  document.querySelector("#view").innerHTML = `
    <section class="lp is-tasks-view" id="linePage">
      <div id="lpHead"></div>
      <div id="lpScroll"><div id="lpTasks"></div><div id="lpThread" hidden></div><div id="lpLifecycle"></div></div>
      <aside id="lpPanel" hidden></aside>
    </section>`;
  if (activityRows.length) {
    const a = vm.runInContext("activityOf", ctx)(proj, line);
    a.loaded = true;
    a.started = line.stations.find(s => s.state === "active")?.startedAt || Date.now() - 30000;
    for (const r of activityRows) a.rows.set(r.i, r);
  }
  ctx.paintLineLifecycle(proj, line);
  return { ctx, document, window, ACT, S, WF, proj, line, calls, toasts };
}

const T0 = Date.now() - 315_000;
const CLAUDE_FULL = "Claude Code · claude-opus-5-5 · medium effort · full access";
function helperLine(over = {}) {
  const stepsOver = over.steps || {};
  const steps = [
    { id:"fix", name:"Fix", state:"done", why:"", workId:"work-1", agent:CLAUDE_FULL, agentId:"claude", cond:"", startedAt:T0, endedAt:T0 + 192_000, durationMs:192_000,
      helpers:{ skills:[{ id:"find-cause", name:"Find the root cause" }, { id:"prove-it", name:"Prove it before done" }], opinions:[], notes:[{ id:"prove-it", name:"Prove it before done", text:"Re-ran the failing case and the suite." }] }, ...stepsOver.fix },
    { id:"review", name:"Review", state:"done", why:"", workId:"work-2", agent:"Codex · xhigh effort", agentId:"codex", cond:"", isChecking:true, startedAt:T0 + 192_000, endedAt:T0 + 257_000, durationMs:65_000,
      helpers:{ skills:[], opinions:[{ id:"bug-fix-review", name:"Bug fix review" }], verdict:{ p0:0, p1:1, p2:0, p3:1 }, findings:[{ sev:"P1", text:"The menu does not close on Escape." }, { sev:"P3", text:"Rename the helper to say what it does." }] }, ...stepsOver.review },
    { id:"rework", name:"Fix what the review found", state:"done", why:"", workId:"work-3", agent:"My fast Claude", agentId:"claude", cond:"Only if the review finds P0 or P1", fixes:"review", startedAt:T0 + 257_000, endedAt:T0 + 315_000, durationMs:58_000,
      helpers:{ skills:[{ id:"take-findings", name:"Take review findings" }] }, ...stepsOver.rework },
    ...(stepsOver.extra || []),
  ];
  return {
    id:"l1", slug:"fix-menu", title:"Fix the menu", status:"done", pictures:[],
    workflow:{ id:"small-bug-fix", name:"Small bug fix", description:"One clear fault.", run:1, state:"done", canChange:false, step1WorkId:"work-1", resultStepId:"work-3", startedAt:T0, endedAt:T0 + 315_000, totalDurationMs:315_000, steps },
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Fix the menu." },
      { id:"work-1", index:1, kind:"work", label:"Work 1", state:"done", agent:"claude", out:"Fixed the double click.", pictures:[], files:[], startedAt:T0, ...over.work1 },
      { id:"ask-2", index:2, kind:"ask", via:"Workflow", workflow:{ run:1, step:"review" }, text:'Workflow "Small bug fix": Review.' },
      { id:"work-2", index:3, kind:"work", label:"Work 2", state:"done", agent:"codex", out:"Found 2 things. [P1] The menu does not close on Escape.", picked:{ model:"gpt-5.3-codex", effort:"xhigh" }, pictures:[], files:[], startedAt:T0 + 192_000, ...over.work2 },
      { id:"ask-3", index:4, kind:"ask", via:"Workflow", workflow:{ run:1, step:"rework" }, text:'Workflow "Small bug fix": Fix what the review found.' },
      { id:"work-3", index:5, kind:"work", label:"Work 3", state:"done", agent:"claude", out:"Fixed the P1.", pictures:[], files:[], startedAt:T0 + 257_000, ...over.work3 },
    ],
  };
}
const rowsOf = ui => [...ui.document.querySelectorAll("#lpTasks .wf-step-row")];
const words = el => String(el?.textContent || "").replace(/\s+/g, " ").trim();

test("the open review step shows only its own Sub-Lines", () => {
  const line = helperLine({
    work2:{ state:"active" },
    steps:{ review:{ type:"auto", state:"running", endedAt:null } },
  });
  line.workflow.run = 2;
  line.workflow.state = "running";
  line.status = "working";
  const ui = loadLineUi({ line, subLines:[
    { id:"old-workflow-part", title:"Old workflow part", orchestratorWork:"work-0" },
    { id:"current-build-part", title:"Current build part", orchestratorWork:"work-1" },
    { id:"current-review-part", title:"Current review part", orchestratorWork:"work-2" },
    { id:"hidden-review-part", title:"Archived review part", orchestratorWork:"work-2", archived:true },
  ] });
  assert.deepEqual([...ui.document.querySelectorAll(".wf-sub-part")].map(row => row.dataset.line), ["current-review-part"]);
  assert.equal(ui.document.querySelector(".wf-sub-part").dataset.act, "open-line");
});

test("the agent in a step row reads Runner · model · effort, never the access, and keeps a name the person gave", () => {
  const ui = loadLineUi({ line:helperLine() });
  const parts = (label, id, station) => ui.ctx.wfAgentParts(label, id, station);
  assert.deepEqual(JSON.parse(JSON.stringify(parts(CLAUDE_FULL, "claude"))), { name:"Claude Code", model:"claude-opus-5-5", effort:"medium", given:false, full:CLAUDE_FULL });
  const path = parts("Claude Code · magpie/moonshot-cn/kimi-k3.1-pro · high effort · reviewed", "claude");
  assert.equal(path.model, "kimi-k3.1-pro", "the provider's path is dropped");
  assert.equal(path.effort, "high", 'the word "effort" is dropped');
  assert.match(path.full, /magpie\/moonshot-cn\/kimi-k3\.1-pro/, "the tooltip keeps the whole name");
  const bare = parts("Codex · xhigh effort", "codex", { picked:{ model:"gpt-5.3-codex" } });
  assert.equal(bare.model, "gpt-5.3-codex", "a preset with no model says the model its Work recorded");
  assert.equal(bare.effort, "xhigh");
  assert.equal(bare.full, "Codex · xhigh effort · gpt-5.3-codex");
  const given = parts("My fast Claude", "claude", { picked:{ model:"claude-sonnet-4-6" } });
  assert.equal(given.name, "My fast Claude");
  assert.equal(given.model, "");
  assert.equal(given.effort, "");
  for (const access of ["full access", "reviewed", "project folders", "project + docs"]) assert.equal(parts(`Claude Code · claude-opus-5-5 · low effort · ${access}`, "claude").model, "claude-opus-5-5");
  assert.doesNotMatch(Object.values(parts(CLAUDE_FULL, "claude")).filter(v => typeof v === "string").slice(0, 3).join(" "), /access|effort/i);
});

test("a step is one row of the line: its name, one sentence, its time; a click opens Details; the helpers sit in their own row under it", () => {
  const ui = loadLineUi({ line:helperLine() });
  const rows = rowsOf(ui);
  assert.equal(rows.length, 3);
  const pick = rows[0].querySelector(".wf-step-pick");
  assert.equal(words(pick.querySelector(".ln-nm")), "Fix");
  assert.equal(words(pick.querySelector(".ln-say")), "Fixed the double click.");
  assert.equal(words(pick.querySelector(".ln-tm")), "3m 12s", "time in the same row");
  assert.equal(pick.getAttribute("title"), CLAUDE_FULL, "the full name of the agent is the tooltip");
  assert.ok(rows[0].querySelector(".ln-nd .av"), "the agent's face is the mark on the line");
  assert.equal(pick.dataset.act, "line-work");
  assert.equal(pick.dataset.step, "work-1", "the row opens its own Details");
  assert.equal(rows[0].querySelector(".wf-step-pick .wf-helpers"), null, "helpers are not inside the row's button");
  assert.equal(rows[2].querySelector(".wf-step-pick .ln-say"), null, "the step whose answer is the result below does not say it twice");

  const skills = [...rows[0].querySelectorAll(".wf-helpers .wf-h-name")].map(words);
  assert.deepEqual(skills, ["Find the root cause", "Prove it before done"]);
  assert.match(words(rows[0].querySelector(".wf-helpers")), /Skills:\s*Find the root cause\s*·\s*Prove it before done/);
  assert.deepEqual([...rows[1].querySelectorAll(".wf-helpers .wf-h-name")].map(words), ["Bug fix review"]);
  assert.match(words(rows[1].querySelector(".wf-helpers")), /Challengers:\s*Bug fix review/);
  assert.deepEqual([...rows[2].querySelectorAll(".wf-helpers .wf-h-name")].map(words), ["Take review findings"]);
  const name = rows[0].querySelector(".wf-h-name");
  assert.equal(name.dataset.act, "wf-helper");
  assert.equal(name.dataset.step, "work-1");
  assert.ok(name.dataset.helper, "a name knows which helper it opens");
  assert.equal(rows[0].querySelectorAll(".wf-h-dot").length, 1, "a dot only between two names");
});

test("no helper row when a step had none, none while its Work has not started, and a running step says it is in use now", () => {
  const line = helperLine({ steps:{ rework:{ helpers:undefined }, extra:[{ id:"later", name:"Later", state:"next", why:"", workId:"", agent:"Claude Code", agentId:"claude", cond:"", helpers:{ skills:[{ id:"x", name:"Not run yet" }], opinions:[] } }] } });
  const ui = loadLineUi({ line });
  const rows = rowsOf(ui);
  assert.equal(rows[2].querySelector(".wf-helpers"), null, "a step with no helpers has no row");
  assert.equal(rows[3].querySelector(".wf-helpers"), null, "a step whose Work has not begun shows no helpers");

  const live = helperLine({ steps:{ review:{ state:"running", endedAt:null, durationMs:null, helpers:{ skills:[], opinions:[{ id:"bug-fix-review", name:"Bug fix review" }] } } }, work2:{ state:"active", now:"Reading the diff" } });
  const uiLive = loadLineUi({ line:Object.assign(live, { status:"working", running:true }) });
  const row = rowsOf(uiLive)[1];
  assert.match(words(row.querySelector(".wf-helpers")), /in use now/);
});

test("the Settings switch hides the helper rows and leaves the dedicated Details tabs", () => {
  const ui = loadLineUi({ line:helperLine(), wfRules:{ showHelpers:false } });
  assert.equal(ui.document.querySelectorAll(".wf-helpers").length, 0);
  assert.equal(rowsOf(ui).length, 3, "the steps stay");
  const details = rowsOf(ui)[1].querySelector('.wf-step-pick[data-act="line-work"]');
  ui.ACT["line-work"](details);
  assert.ok(ui.document.querySelector("#lppChallengers"), "the Challengers pane is still in Details");
  assert.ok(ui.document.querySelector("#lppHTab-challengers"));
  ui.WF.rules.showHelpers = true;
  ui.ctx.paintLineLifecycle(ui.proj, ui.line);
  assert.equal(ui.document.querySelectorAll(".wf-helpers").length, 3);
});

function openHelpers(ui, stepIndex) {
  const row = rowsOf(ui)[stepIndex], name = row.querySelector(".wf-h-name");
  ui.ACT["wf-helper"](name);
  return { panel:ui.document.querySelector("#lpPanel"), name };
}

test("a Skill name opens that step's Details on the dedicated Skills tab, at that Skill, with what the agent said it changed", () => {
  const ui = loadLineUi({ line:helperLine() });
  const second = rowsOf(ui)[0].querySelectorAll(".wf-h-name")[1];
  ui.ACT["wf-helper"](second);
  const panel = ui.document.querySelector("#lpPanel");
  assert.equal(panel.hidden, false);
  assert.equal(panel.dataset.step, "work-1");
  assert.equal(ui.document.querySelector("#lppHTab-skills").getAttribute("aria-selected"), "true");
  assert.equal(ui.document.querySelector("#lppHTab-result").getAttribute("aria-selected"), "false");
  assert.equal(ui.document.querySelector("#lppScroll").getAttribute("data-htab"), "skills");
  const cards = [...ui.document.querySelectorAll("#lppSkills .hp-card")];
  assert.deepEqual(cards.map(c => words(c.querySelector(".hp-name"))), ["Find the root cause", "Prove it before done"]);
  assert.match(words(cards[0]), /Given\. The agent did not say what it changed\./, "no note, so it says so and does not guess");
  assert.doesNotMatch(words(cards[0]), /Agent says/);
  assert.match(words(cards[1]), /Agent says\s*Re-ran the failing case and the suite\./);
  assert.ok(cards[1].classList.contains("is-focus"), "the card of the Skill that was clicked is the one in focus");
  assert.doesNotMatch(panel.textContent, /score|verdict:|rated/i, "no invented score");
});

test("a Challenger opens the Challengers tab showing its findings with where each went, and a clean check says so", () => {
  const ui = loadLineUi({ line:helperLine() });
  openHelpers(ui, 1);
  assert.equal(ui.document.querySelector("#lppHTab-challengers").getAttribute("aria-selected"), "true");
  const card = ui.document.querySelector("#lppChallengers .hp-card");
  assert.match(words(card), /Found 2 things\./);
  const found = [...card.querySelectorAll(".hp-f")];
  assert.equal(found.length, 2);
  assert.match(words(found[0]), /P1\s*The menu does not close on Escape\.\s*Fixed in step 3/);
  assert.ok(found[0].querySelector(".hp-fo.is-fixed"));
  assert.equal(found[0].querySelector('[data-act="line-work"]').dataset.step, "work-3", "Open step goes to the step that fixed it");
  assert.match(words(found[1]), /P3\s*Rename the helper to say what it does\.\s*Left/, "a P3 is left, as the setting says");
  assert.equal(found[1].querySelector('[data-act="line-work"]'), null);

  const clean = loadLineUi({ line:helperLine({ steps:{ review:{ helpers:{ skills:[], opinions:[{ id:"bug-fix-review", name:"Bug fix review" }], verdict:{ p0:0, p1:0, p2:0, p3:0 }, findings:[] } } } }) });
  openHelpers(clean, 1);
  assert.match(words(clean.document.querySelector("#lppChallengers .hp-card")), /Nothing to fix\./);

  const unread = loadLineUi({ line:helperLine({ steps:{ review:{ helpers:{ skills:[], opinions:[{ id:"bug-fix-review", name:"Bug fix review" }], verdict:{ p0:0, p1:0, p2:0, p3:0, unknown:true }, findings:[] } } } }) });
  openHelpers(unread, 1);
  assert.match(words(unread.document.querySelector("#lppChallengers .hp-card")), /its verdict could not be read/);

  const none = loadLineUi({ line:helperLine({ steps:{ review:{ helpers:{ skills:[], opinions:[{ id:"bug-fix-review", name:"Bug fix review" }] } } } }) });
  openHelpers(none, 1);
  assert.match(words(none.document.querySelector("#lppChallengers .hp-card")), /no verdict was recorded/, "no verdict is never made up");
});

test("a Skill on a failed or running step says plainly what is not known", () => {
  const failed = loadLineUi({ line:helperLine({ steps:{ fix:{ state:"failed" } }, work1:{ state:"error" } }) });
  const failedName = rowsOf(failed)[0].querySelector(".wf-h-name");
  assert.ok(failedName, "a step that stopped still lists the helpers it was given");
  failed.ACT["wf-helper"](failedName);
  assert.match(words(failed.document.querySelector("#lppSkills")), /stopped before it finished/);
  const running = helperLine({ steps:{ fix:{ state:"running", endedAt:null, durationMs:null } }, work1:{ state:"active", now:"Editing" } });
  const live = loadLineUi({ line:Object.assign(running, { status:"working", running:true }) });
  live.ACT["wf-helper"](rowsOf(live)[0].querySelector(".wf-h-name"));
  assert.match(words(live.document.querySelector("#lppSkills")), /not known until the step ends/);
});

test("what the agent said and the helper names are written as text, not as markup", () => {
  const evil = '<img src=x onerror="alert(1)"><script>window.hacked=1</script>';
  const ui = loadLineUi({ line:helperLine({ steps:{ fix:{ helpers:{ skills:[{ id:"evil", name:evil }], opinions:[], notes:[{ id:"evil", name:evil, text:evil }] } } } }) });
  assert.equal(ui.document.querySelector(".wf-helpers img"), null);
  ui.ACT["wf-helper"](rowsOf(ui)[0].querySelector(".wf-h-name"));
  assert.equal(ui.document.querySelector("#lppSkills img"), null);
  assert.equal(ui.document.querySelector("#lppSkills script"), null);
  assert.match(ui.document.querySelector("#lppSkills .hp-says").textContent, /<img src=x/);
});

test("a step with no helpers has no Challenger/Skill tabs, and the Result is what the panel shows", () => {
  const ui = loadLineUi({ line:helperLine({ steps:{ rework:{ helpers:undefined } } }) });
  ui.ACT["line-work"](rowsOf(ui)[2].querySelector('.wf-step-pick[data-act="line-work"]'));
  assert.equal(ui.document.querySelector("#lppHTab-challengers"), null);
  assert.equal(ui.document.querySelector("#lppHTab-skills"), null);
  assert.equal(ui.document.querySelector("#lppScroll").getAttribute("data-htab"), null);
});

test("Details opens a step on its Result first, even after that step's Challengers were open", () => {
  const ui = loadLineUi({ line:helperLine() });
  openHelpers(ui, 1);
  assert.equal(ui.document.querySelector("#lppHTab-challengers").getAttribute("aria-selected"), "true");
  ui.ACT["line-work"](rowsOf(ui)[1].querySelector('.wf-step-pick[data-act="line-work"]'));
  assert.equal(ui.document.querySelector("#lppHTab-result").getAttribute("aria-selected"), "true", "Details shows the Result first");
  assert.equal(ui.document.querySelector("#lppHTab-challengers").getAttribute("aria-selected"), "false");
  assert.equal(ui.document.querySelector("#lppChallengers").innerHTML.trim(), "", "the Challenger cards are not shown until Challengers is chosen");
  assert.equal(ui.document.querySelector("#lppScroll").getAttribute("data-htab"), null);

  // Closed and opened again from Details, the panel still starts on the Result.
  openHelpers(ui, 1);
  ui.ACT["panel-close"]();
  ui.ACT["line-work"](rowsOf(ui)[1].querySelector('.wf-step-pick[data-act="line-work"]'));
  assert.equal(ui.document.querySelector("#lppHTab-result").getAttribute("aria-selected"), "true", "reopened from Details, still the Result");
});

test("See in Result has a Back to Challengers link that returns to the same link and the same place on the page", () => {
  const ui = loadLineUi({ line:helperLine() });
  const focused = [];
  ui.window.Element.prototype.focus = function () { focused.push(this.dataset?.hkey || this.id || this.tagName); };
  openHelpers(ui, 1);
  const scroller = ui.document.querySelector("#lppScroll");
  scroller.scrollTop = 140;
  const see = ui.document.querySelector("#lppChallengers .hp-link[data-from]");
  ui.ACT["panel-htab"](see);
  assert.equal(ui.document.querySelector("#lppHTab-result").getAttribute("aria-selected"), "true");
  const back = ui.document.querySelector("#lppHTabs .hp-back .hp-link");
  assert.ok(back, "a way back is offered");
  assert.match(words(back), /Back to Challengers/);
  assert.equal(focused.at(-1), "back", "the keyboard moves to the way back");
  scroller.scrollTop = 30;
  ui.ACT["panel-htab"](back);
  assert.equal(ui.document.querySelector("#lppHTab-challengers").getAttribute("aria-selected"), "true");
  assert.equal(ui.document.querySelector("#lppHTabs .hp-back"), null, "no way back once back");
  assert.equal(scroller.scrollTop, 140, "Challengers tab is scrolled where it was");
  assert.equal(focused.at(-1), see.dataset.from, "the keyboard is on the link it left");
  ui.ACT["panel-htab"](ui.document.querySelector("#lppHTab-result"));
  assert.equal(scroller.scrollTop, 30, "the Result keeps its own place");
});

test("Design 3 — No Boxes renders inline findings ledger, expandable details, Fix closure, and Relay Baton", () => {
  const ui = loadLineUi({ line:helperLine() });
  const rows = rowsOf(ui);
  // Step 2 (Review) has inline findings summary + boxless expandable finding rows
  const foundToggle = rows[1].querySelector(".lt-found");
  assert.ok(foundToggle, "checking step shows inline severity summary");
  assert.match(words(foundToggle), /1 P1\s*·\s*1 P3/);
  const findingRows = [...rows[1].querySelectorAll(".lt-fl")];
  assert.equal(findingRows.length, 2, "findings list renders inline under the checking step");
  assert.match(words(findingRows[0]), /P1\s*The menu does not close on Escape\.\s*Fixed in step 3/);
  assert.match(words(findingRows[1]), /P3\s*Rename the helper to say what it does\.\s*Left/);

  // Expanding a finding reveals its Challenger link, Closure/Status, and Fix action for left findings
  ui.ACT["lt-finding-toggle"](findingRows[1].querySelector(".lt-fl-h"));
  const expanded = rowsOf(ui)[1].querySelectorAll(".lt-fl")[1].querySelector(".lt-fx");
  assert.ok(expanded, "clicking a finding expands its detail drawer inline");
  assert.ok(expanded.querySelector(".lt-fx-chl"), "detail links directly to the Challenger");
  assert.ok(expanded.querySelector(".lt-btn-fix"), "left finding offers borderless radio-style Fix this finding button");

  // Collapsing the findings summary hides the inline list
  ui.ACT["lt-findings-toggle"](rowsOf(ui)[1].querySelector(".lt-found"));
  assert.equal(rowsOf(ui)[1].querySelector(".lt-flist"), null, "collapsing hides the inline findings list");

  // Step 3 (Fix) shows inline closure summary with Fix it too button for the 1 remaining P3
  const closure = rowsOf(ui)[2].querySelector(".lt-close");
  assert.ok(closure, "fix step renders inline closure summary");
  assert.match(words(closure), /1 of 1 serious problem fixed\s*·\s*1 P3 left, optional\s*Fix it too/);

  // Relay Baton spans the 3 completed workflow steps above the final Result
  const batonSegs = [...ui.document.querySelectorAll(".lt-res.is-after-wf .lt-baton .lt-baton-seg")];
  assert.equal(batonSegs.length, 3, "Relay Baton renders proportional multi-model segments across all 3 executed steps");
  assert.ok(batonSegs[1].classList.contains("is-chl"), "the checking step's segment is marked as the Challenger's");
});

test("Review finding rows strip raw markdown links, show clean 1-line headlines, and reveal detail + location when clicked", () => {
  const line = helperLine({
    steps:{
      review:{
        helpers:{
          skills:[],
          opinions:[{ id:"code-review", name:"Code review" }],
          verdict:{ p0:1, p1:1, p2:0, p3:0 },
          findings:[
            {
              sev:"P0",
              text:'The final step\'s failure warning can disappear. In [line.js](file:///Users/demo/workspace/penecho_071_version/apps/web/lines/line.js#L11652), I rendered a Fix containing ### Verification followed by "Safari logout failed. Do not deploy."',
            },
            {
              sev:"P1",
              text:"Superseded verification remains in the main body. Running the existing [UI fixture](file:///Users/demo/workspace/penecho_071_version/test/workflows/workflow-multi-step-result.test.js#L795) showed both 38/38 and 52/52 tests passed.",
            },
          ],
        },
      },
    },
  });
  const ui = loadLineUi({ line });
  const reviewRow = rowsOf(ui)[1];
  const findingRows = [...reviewRow.querySelectorAll(".lt-fl")];
  assert.equal(findingRows.length, 2);

  // Collapsed rows show only the clean 1-line headline, with zero raw file:/// URLs
  assert.equal(words(findingRows[0].querySelector(".lt-fl-txt")), "The final step's failure warning can disappear.");
  assert.equal(words(findingRows[1].querySelector(".lt-fl-txt")), "Superseded verification remains in the main body.");
  assert.doesNotMatch(reviewRow.textContent, /file:\/\/\//);
  assert.equal(findingRows[0].querySelector(".lt-fx"), null, "detail drawer stays collapsed until clicked");

  // Expanding row 0 shows the unwrapped explanation, Challenger, Where, and Closure inside .lt-fx
  ui.ACT["lt-finding-toggle"](findingRows[0].querySelector(".lt-fl-h"));
  const expanded0 = rowsOf(ui)[1].querySelectorAll(".lt-fl")[0].querySelector(".lt-fx");
  assert.ok(expanded0, "clicking finding row expands .lt-fx");
  assert.match(words(expanded0), /In line\.js, I rendered a Fix containing ### Verification/);
  assert.doesNotMatch(expanded0.textContent, /file:\/\/\//);
  assert.match(expanded0.textContent, /\/Users\/demo\/workspace\/penecho_071_version\/apps\/web\/lines\/line\.js:11652/);

  // A finding is the reason to look at this page: it wraps, and is never cut.
  const css = require("../helpers/source.js").source("apps/web/lines/line.css");
  const rules = css.match(/[^{}]*\.lt-fl-txt[^{}]*\{[^}]*\}/g);
  assert.ok(rules.length && rules.some(rule => /overflow-wrap:\s*anywhere/.test(rule)));
  assert.doesNotMatch(rules.join("\n"), /text-overflow|white-space:\s*nowrap|line-clamp|overflow:\s*hidden/);
});

test("Review findings client parser handles unfinished file links in linear time and preserves continuation-line locations in expanded drawer", () => {
  const { findingsOf } = require("../../modules/workflows/workflow-run.js");
  const parsed = findingsOf([
    `- [P0] Unfinished [file.js](file:///${"a".repeat(2500)}`,
    "- [P1] **API** rejects all saves. Retry fails.",
    "- [P1] Save fails silently.",
    "  See [handler](src/save.js#L23) and retry.",
  ].join("\n"));
  const line = helperLine({
    steps:{
      review:{
        helpers:{
          skills:[],
          opinions:[{ id:"code-review", name:"Code review" }],
          verdict:{ p0:1, p1:2, p2:0, p3:0 },
          findings:parsed,
        },
      },
    },
  });
  const ui = loadLineUi({ line });

  // Client-side unwrapFindingMdLinks must also run in linear time on unfinished file:/// URLs.
  const t0 = Date.now();
  const unwrapped = ui.ctx.unwrapFindingMdLinks(`See [file.js](file:///${"a".repeat(2500)}`);
  const elapsedMs = Date.now() - t0;
  assert.ok(elapsedMs < 500, `expected client linear-time parse (<500ms), got ${elapsedMs}ms`);
  assert.equal(unwrapped, "See file.js");

  const findingRows = [...rowsOf(ui)[1].querySelectorAll(".lt-fl")];
  assert.equal(findingRows.length, 3, "all three parsed findings render, including short bold heading");
  assert.equal(words(findingRows[1].querySelector(".lt-fl-txt")), "API");

  // Expanding row 2 shows the continuation-line file location under Where.
  ui.ACT["lt-finding-toggle"](findingRows[2].querySelector(".lt-fl-h"));
  const expanded2 = rowsOf(ui)[1].querySelectorAll(".lt-fl")[2].querySelector(".lt-fx");
  assert.ok(expanded2, "clicking finding row expands .lt-fx");
  assert.match(words(expanded2), /See handler and retry\./);
  assert.match(expanded2.textContent, /src\/save\.js:23/);
});

test("a shared, read-only view still draws the steps and their helpers", () => {
  const ui = loadLineUi({ line:helperLine() });
  ui.ctx.HOSTED = { read:true };
  ui.ctx.paintLineLifecycle(ui.proj, ui.line);
  assert.equal(rowsOf(ui).length, 3);
  assert.equal(ui.document.querySelectorAll(".wf-helpers").length, 3);
});

test("Chinese has every word the helpers show, and the tab names and a left finding read right in their place", () => {
  const { window, document } = parseHTML("<!doctype html><html><body><div id=\"host\"></div></body></html>");
  const zh = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    localStorage:{ getItem:k => (k === "penecho-language" ? "zh" : null), setItem:() => {} },
    MutationObserver:class { observe() {} disconnect() {} },
  };
  zh.globalThis = zh;
  vm.createContext(zh);
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/i18n.js"), zh, { filename:"i18n.js" });
  for (const phrase of [
    "Show the helpers each step used", "Skills:", "Challengers:", "· in use now", "This step", "Back to Challengers", "Back to Skills", "Back to Subtasks", "Open step", "See in Result", "Agent says",
    "Given. The agent did not say what it changed.", "Given. What it changed is not known until the step ends.", "Given. The step stopped before it finished, so how it helped is not known.", "Given.",
    "Checking now. What it finds is not known yet.", "Stopped before it finished, so there is no verdict.", "Nothing has been checked yet.", "It ran, but no verdict was recorded.",
    "Not applicable: nothing here for it to check.", "It ran, but its verdict could not be read.", "Found 1 thing.", "Found 3 things.", "Found 2 things. The list is in the Result.", "Nothing to fix.",
    "Fixed in step 3", "Fixing in step 3", "To fix in step 3", "Step 3 stopped", "Helpers in Fix", "Details: Fix", "Open Helper proof",
    "Nothing serious", "Fix it too", "Fix both", "Fix all 3", "Fix this finding", "1 of 1 serious problem fixed", "2 of 3 serious problems fixed", "2 P2 left, optional", "Compare in panel", "Open Subtask", "Copy code", "Refer in reply",
    "This Run", "Review with", "Review again with", "Reviewing with", "What was wrong?", "Waiting for your answer",
    "Working. The result shows here when it ends.", "Loading result…", "Not started yet.",
  ]) assert.notEqual(zh.linesT(phrase), phrase, `Expected a Chinese line for "${phrase}"`);
  assert.match(zh.linesT("Fixed in step 3"), /3/);
  const host = document.querySelector("#host");
  host.innerHTML = '<div role="tablist"><button class="lpp-tab">Result</button><button class="lpp-tab">Challengers</button><button class="lpp-tab">Skills</button><button class="lpp-tab">Subtasks</button><button class="lpp-tab">Run</button></div><span class="hp-fo">Left</span><span class="hp-ft" data-no-i18n>Left</span><button class="wf-h-name" data-no-i18n>Skills</button>';
  zh.linesTranslateTree(host);
  const tabs = [...host.querySelectorAll(".lpp-tab")].map(b => b.textContent);
  assert.deepEqual(tabs, ["结果", "挑战者", "技能", "子任务", "运行"], "the dedicated panel tabs read in Chinese");
  assert.equal(host.querySelector(".hp-fo").textContent, "未修复");
  assert.equal(host.querySelector(".hp-ft").textContent, "Left", "a finding's own words are left as written");
  assert.equal(host.querySelector(".wf-h-name").textContent, "Skills", "a helper's name is left as written");
});

test("wfAgentParts tooltip includes recorded model and effort for bare runners, aliases, and custom agent names", () => {
  const ui = loadLineUi({ line:helperLine() });
  const parts = (label, id, station) => ui.ctx.wfAgentParts(label, id, station);

  const bareAg = parts("Antigravity", "antigravity", { picked:{ model:"gemini-4-neon", effort:"high" } });
  assert.equal(bareAg.name, "Antigravity");
  assert.equal(bareAg.model, "gemini-4-neon");
  assert.equal(bareAg.effort, "high");
  assert.equal(bareAg.full, "Antigravity · gemini-4-neon · high effort");

  const bareCodex = parts("Codex", "codex", { resolvedModel:"gpt-6.2-sol", picked:{ effort:"xhigh" } });
  assert.equal(bareCodex.full, "Codex · gpt-6.2-sol · xhigh effort");

  const noEffortLabel = parts("Claude Code · claude-opus-5-5", "claude", { picked:{ model:"claude-opus-5-5", effort:"high" } });
  assert.equal(noEffortLabel.effort, "high");
  assert.equal(noEffortLabel.full, "Claude Code · claude-opus-5-5 · high effort");

  const aliasLabel = parts("Claude Code · opus · high effort", "claude", { picked:{ model:"claude-opus-5-5", effort:"high" } });
  assert.equal(aliasLabel.model, "claude-opus-5-5");
  assert.equal(aliasLabel.full, "Claude Code · claude-opus-5-5 · high effort");

  const resolvedAlias = parts("Claude Code · opus · high effort", "claude", { selected:{ model:"opus", effort:"high" }, resolvedModel:"claude-opus-5-5" });
  assert.equal(resolvedAlias.model, "claude-opus-5-5");
  assert.equal(resolvedAlias.effort, "high");
  assert.equal(resolvedAlias.full, "Claude Code · claude-opus-5-5 · high effort");

  const bareResolvedAlias = parts("Claude Code", "claude", { selected:{ model:"opus", effort:"high" }, resolvedModel:"claude-opus-5-5" });
  assert.equal(bareResolvedAlias.model, "claude-opus-5-5");
  assert.equal(bareResolvedAlias.full, "Claude Code · claude-opus-5-5 · high effort");

  const noDowngrade = parts("Claude Code · claude-opus-5-5 · high effort", "claude", { selected:{ model:"opus", effort:"high" } });
  assert.equal(noDowngrade.model, "claude-opus-5-5");
  assert.equal(noDowngrade.full, "Claude Code · claude-opus-5-5 · high effort");

  const conflictingPreset = parts("Claude Code · claude-sonnet-4-6 · low effort", "claude", { picked:{ model:"claude-opus-5-5", effort:"high" } });
  assert.equal(conflictingPreset.name, "Claude Code");
  assert.equal(conflictingPreset.model, "claude-opus-5-5");
  assert.equal(conflictingPreset.effort, "high");
  assert.equal(conflictingPreset.full, "Claude Code · claude-opus-5-5 · high effort");

  const samePathModel = parts("Claude Code · magpie/moonshot-cn/kimi-k3.1-pro · high effort · reviewed", "claude", { picked:{ model:"kimi-k3.1-pro", effort:"high" } });
  assert.equal(samePathModel.model, "kimi-k3.1-pro");
  assert.equal(samePathModel.full, "Claude Code · magpie/moonshot-cn/kimi-k3.1-pro · high effort · reviewed");

  const customNamed = parts("My fast Claude", "claude", { picked:{ model:"claude-sonnet-4-6", effort:"high" } });
  assert.equal(customNamed.name, "My fast Claude");
  assert.equal(customNamed.model, "");
  assert.equal(customNamed.effort, "");
  assert.equal(customNamed.full, "My fast Claude · claude-sonnet-4-6 · high effort");
});

test("hovering the agent avatar, name, or step row shows full agent detail instead of bare runner name", () => {
  const line = helperLine({
    steps:{
      fix:{ type:"auto", agent:"Antigravity · gemini-4-neon · high effort", agentId:"antigravity" },
      review:{ state:"running", endedAt:null, durationMs:null, agent:"Claude Code · opus · high effort", agentId:"claude" },
      rework:{ agent:"Claude Code · claude-sonnet-4-6 · low effort", agentId:"claude" },
      extra:[{ id:"custom", name:"Custom", state:"done", workId:"work-4", agent:"My fast Claude", agentId:"claude", durationMs:5000 }],
    },
    work1:{ agent:"antigravity", picked:{ model:"gemini-4-neon", effort:"high" } },
    work2:{ state:"active", agent:"claude", picked:undefined, selected:{ model:"opus", effort:"high" }, resolvedModel:"claude-opus-5-5", now:"Reviewing" },
    work3:{ agent:"claude", picked:{ model:"claude-opus-5-5", effort:"high" } },
  });
  line.stations.push({ id:"work-4", index:4, kind:"work", label:"Work 4", state:"done", agent:"claude", picked:{ model:"claude-sonnet-4-6", effort:"medium" }, out:"Done.", pictures:[], files:[], startedAt:T0 + 500000, endedAt:T0 + 505000, took:"5s" });
  const ui = loadLineUi({ line, realAv:true, subLines:[
    {
      id:"sub-1", title:"Subtask one", status:"done", agent:"claude", orchestratorWork:"work-1",
      stations:[{ id:"w-sub", kind:"work", state:"done", agent:"claude", savedAgent:"Claude Code · claude-opus-5-5 · high effort", picked:{ model:"claude-opus-5-5", effort:"high" }, took:"12s" }],
    },
  ] });
  const rows = rowsOf(ui);
  const fixRow = rows[0];
  assert.equal(fixRow.querySelector(".wf-step-pick .av").getAttribute("title"), "Antigravity · gemini-4-neon · high effort", "done step avatar tooltip shows model and effort, not bare Antigravity");
  assert.equal(fixRow.querySelector(".lt-lrow-agent").getAttribute("title"), "Antigravity · gemini-4-neon · high effort");
  assert.equal(fixRow.querySelector(".wf-step-pick").getAttribute("title"), "Antigravity · gemini-4-neon · high effort");

  const runRow = rows[1];
  assert.equal(runRow.querySelector(".wf-step-pick .av").getAttribute("title"), "Claude Code · claude-opus-5-5 · high effort", "running step avatar tooltip expands selected alias using resolvedModel");
  assert.equal(runRow.querySelector(".lt-lrow-agent").getAttribute("title"), "Claude Code · claude-opus-5-5 · high effort");
  assert.equal(runRow.querySelector(".wf-step-pick").getAttribute("title"), "Claude Code · claude-opus-5-5 · high effort");

  const conflictRow = rows[2];
  assert.equal(conflictRow.querySelector(".wf-step-pick .av").getAttribute("title"), "Claude Code · claude-opus-5-5 · high effort", "conflicting preset label uses recorded execution model and effort on avatar");
  assert.equal(conflictRow.querySelector(".lt-lrow-agent").getAttribute("title"), "Claude Code · claude-opus-5-5 · high effort", "conflicting preset label uses recorded execution model and effort on agent name");
  assert.equal(conflictRow.querySelector(".wf-step-pick").getAttribute("title"), "Claude Code · claude-opus-5-5 · high effort", "conflicting preset label uses recorded execution model and effort on row button");

  const customRow = rows[3];
  assert.equal(customRow.querySelector(".wf-step-pick .av").getAttribute("title"), "My fast Claude · claude-sonnet-4-6 · medium effort");

  // Subtask row avatar and name also show full agent detail
  const subRow = ui.document.querySelector(".subl-row[data-sub-line='sub-1']");
  assert.ok(subRow, "subtask row renders");
  assert.equal(subRow.querySelector(".subl-meta .av").getAttribute("title"), "Claude Code · claude-opus-5-5 · high effort");
  assert.equal(subRow.querySelector(".subl-ag-name").getAttribute("title"), "Claude Code · claude-opus-5-5 · high effort");

  // Opening Node Detail panel also shows full agent detail on the header avatar
  ui.ACT["line-work"](fixRow.querySelector(".wf-step-pick"));
  assert.equal(ui.document.querySelector("#lpPanel .lpp-face").getAttribute("title"), "Antigravity · gemini-4-neon · high effort");
  assert.equal(ui.document.querySelector("#lpPanel .lpp-face .av").getAttribute("title"), "Antigravity · gemini-4-neon · high effort");

  // Direct Run header (no workflow) also shows full agent detail on avatar and name
  const directLine = {
    id:"l2", slug:"direct-run", title:"Direct run", status:"done", pictures:[],
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Do it." },
      { id:"work-1", index:1, kind:"work", label:"Work 1", state:"done", agent:"antigravity", savedAgent:"Antigravity · gemini-4-neon · high effort", picked:{ model:"gemini-4-neon", effort:"high" }, out:"Done.", pictures:[], files:[], startedAt:T0, took:"10s" },
    ],
  };
  const directUi = loadLineUi({ line:directLine, realAv:true });
  assert.equal(directUi.document.querySelector(".lt-jhead.is-direct .av").getAttribute("title"), "Antigravity · gemini-4-neon · high effort");
  assert.equal(directUi.document.querySelector(".lt-jhead.is-direct .lt-jhead-name").getAttribute("title"), "Antigravity · gemini-4-neon · high effort");
});

test("a Not started Task with no live run says Not started in Steps, with no Working label and no timer", () => {
  const line = helperLine({
    work1:{ state:"off", out:"" },
    steps:{
      fix:{ state:"stopped", why:"Not started", idle:true, endedAt:null, durationMs:null, startedAt:Date.now() - 55 * 3600_000 },
      review:{ state:"next", workId:"", endedAt:null, durationMs:null, startedAt:null },
      rework:{ state:"next", workId:"", endedAt:null, durationMs:null, startedAt:null },
    },
  });
  line.stations = line.stations.slice(0, 2);
  line.workflow.state = "running";
  line.status = "not-started";
  const ui = loadLineUi({ line });
  const sub = words(ui.document.querySelector("#lpTasks .lt-jhead-sub"));
  assert.match(sub, /Step 1 of 3 · Not started/);
  assert.doesNotMatch(sub, /Working/);
  assert.equal(ui.document.querySelector("#lpTasks .lt-jhead-sub.is-live"), null);
  const row = rowsOf(ui)[0];
  assert.doesNotMatch(words(row), /\d+h \d{2}m|\d+m \d{2}s/, "no running timer on the step");
});

test("an old server's open step on a Not started Task with no live run is not shown as Working", () => {
  const line = helperLine({
    work1:{ state:"off", out:"" },
    steps:{
      fix:{ state:"running", endedAt:null, durationMs:null, startedAt:Date.now() - 55 * 3600_000 },
      review:{ state:"next", workId:"", endedAt:null, durationMs:null, startedAt:null },
      rework:{ state:"next", workId:"", endedAt:null, durationMs:null, startedAt:null },
    },
  });
  line.stations = line.stations.slice(0, 2);
  line.workflow.state = "running";
  line.status = "not-started";
  const ui = loadLineUi({ line });
  assert.match(words(ui.document.querySelector("#lpTasks .lt-jhead-sub")), /Step 1 of 3 · Not started/);
});

test("a finding the fix step declined says so with its reason, and the step is not shown as all fixed", () => {
  const fixReport = { declined:[{ at:0, why:"You asked to keep the menu open while typing." }] };
  const ui = loadLineUi({ line:helperLine({ steps:{ rework:{ fixReport } } }) });
  const row = rowsOf(ui)[1].querySelector(".lt-fl");
  assert.match(words(row), /P1\s*The menu does not close on Escape\.\s*Declined\s*You asked to keep the menu open while typing\./);
  assert.ok(row.querySelector(".lt-fate.is-declined"));
  assert.equal(row.querySelector(".lt-fate.is-fixed"), null);
  assert.equal(row.dataset.echoFix, undefined, "it does not lead to the fix step as a fixed one does");
  const fix = rowsOf(ui)[2];
  assert.match(words(fix.querySelector(".lt-close")), /1 declined\s*·\s*1 P3 left, optional/);
  assert.doesNotMatch(words(fix.querySelector(".lt-close")), /fixed|Nothing left/);
  assert.equal(fix.classList.contains("is-good"), false);
  ui.ACT["lt-finding-toggle"](row.querySelector(".lt-fl-h"));
  assert.match(words(rowsOf(ui)[1].querySelector(".lt-fx")), /Fix it anyway/, "the person can still have it fixed");

  const all = rowsOf(loadLineUi({ line:helperLine() }))[2];
  assert.ok(all.classList.contains("is-good"), "with nothing declined the step stands on green");

  const unsure = loadLineUi({ line:helperLine({ steps:{ rework:{ fixReport:{ declined:[], unsure:1 } } } }) });
  assert.match(words(rowsOf(unsure)[1].querySelector(".lt-fl")), /See step 3/, "it declined one without saying which: neither fixed nor declined is claimed");
  assert.equal(rowsOf(unsure)[2].classList.contains("is-good"), false);
});
