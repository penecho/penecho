require("../helpers/safety.js");
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const source = require("../helpers/source.js").source("apps/web/lines/desk.js");
const styles = require("../helpers/source.js").source("apps/web/lines/desk.css");
const darkStyles = require("../helpers/source.js").source("apps/web/lines/dark.css");
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const line = (id, title, status = "done", extra = {}) => ({ id, slug:id, title, status, updatedAt:1000, stations:[], labels:[], ...extra });
const project = (lines = [line("one", "A Line")]) => ({
  id:"proj-home-line", name:"PenEcho", projectTopics:false, quickLines:false, myCanvases:false,
  lines, landed:[], backlog:[], files:[], notes:[], pictures:[], tokens:null,
});

function context(p) {
  const { document, window } = parseHTML('<html><body><div id="hmAutopilot"></div><div id="hmRecent"></div><div id="hmNeeds"></div></body></html>');
  const mark = l => l.archived ? "archived" : l.running || l.status === "working" ? "run" : l.asking || l.status === "wait" ? "you" : l.status === "error" ? "bad" : l.status === "backlog" ? "todo" : "done";
  const ctx = {
    window, document, console, Math, Number, String, Array, Object, Set, Map, JSON, Promise, RegExp, Intl, Error, Date, URL, URLSearchParams, encodeURIComponent,
    CSS:{ escape:s => String(s).replace(/[^a-zA-Z0-9_-]/g, "\\$&") },
    HOSTED:false, EMBED:null, ACT:{}, SEND:{}, S:{ cur:p.id, route:{ view:"home" }, data:{ [p.id]:p }, tokenPeriod:"week", comp:{}, topicsNew:{} },
    localStorage:{ getItem:() => null, setItem() {} }, addEventListener() {}, setTimeout:fn => { fn(); return 1; }, clearTimeout() {}, requestAnimationFrame() {},
    $:(s, r = document) => r.querySelector(s), $$:(s, r = document) => [...r.querySelectorAll(s)],
    esc, ic:(name = "", size = 16) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    stepTime:s => Date.parse(s.when) || 0,
    av:id => `<span class="av">${esc(id)}</span>`, project:() => p, allLines:q => [...q.lines, ...q.landed, ...q.backlog],
    lineState:l => l.status, LINE_STATUS:{ orchOwned:() => false, orchAnswers:() => false }, WORK_PRICING:{}, WORK_TIMES:require("../../packages/shared/work-times.js"),
    homeChoice:() => ({}), setHomeChoice() {}, rowMark:(q, l) => mark(l), rowFacts:l => ({ words:l.summary || "", at:l.updatedAt || 0 }), laneSince:() => "Working · 4 min",
    lnMark:(kind, agent = "") => `<span class="ln-gl is-${kind}" data-agent="${esc(agent)}" role="img" aria-label="${kind}"></span>`,
    plainOut:value => String(value || ""), stopWords:s => s.text || "", shortWhen:() => "10:55",
    unsentSendHTML:() => '<button type="button" class="btn sm" data-act="send-unsent">Send</button>',
    api:async () => ({}), pathFor:id => `/api/lines/projects/${id}`, refreshAfterChange() {}, toast() {},
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  return ctx;
}

function summary(ctx, p, data) {
  vm.runInContext("AP_HOME", ctx).byProj.set(p.id, { data, rev:p.rev || "", at:Date.now(), pending:false });
}
const render = (ctx, name, ...args) => vm.runInContext(name, ctx)(...args);

test("Home uses the Line page's marks on unframed timeline rows, with real questions and results", () => {
  const longTitle = "A long Line title that wraps instead of being cut off <safely>";
  const p = project([
    line("ask", "Choose the next step", "wait", { summary:"Which direction should I take?", asking:{ questions:[{ text:"Which direction?" }] } }),
    line("done", longTitle, "done", { summary:"The finished result, in the Line's own words." }),
    line("run", "Build the page", "working", { agent:"pi", summary:"Checking the phone layout." }),
  ]);
  const ctx = context(p);
  summary(ctx, p, {
    waiting:[{ id:"ask", title:"Choose the next step", question:"Needs your answer to finish.", updatedAt:900 }],
    ready:[{ id:"done", title:longTitle, sub:"Verified and ready", updatedAt:1000 }],
    running:[{ id:"run", title:"Build the page", sub:"Running on Autopilot", agent:"pi" }],
    recentTasks:[], weekly:{ finishedAutonomously:8, autoFixed:2, askedYou:1 }, clusters:[],
  });
  const html = render(ctx, "autopilotHomeHTML", p);
  assert.doesNotMatch(html, /hm-card|hm-ap-row|hm-ap-cnt|Answer →/);
  assert.match(html, /class="hm-n is-ask"/);
  assert.match(html, /class="hm-n is-ok"/);
  assert.match(html, /class="hm-n is-run"/);
  assert.match(html, /class="ln-gl is-ask"/);
  assert.match(html, /class="ln-gl is-ok"/);
  assert.match(html, /class="ln-gl is-run" data-agent="pi"/);
  assert.match(styles, /\.hm-nd \{[^}]*place-content: center;/, "the oversized ring stays centered on the Home timeline");
  assert.match(html, /data-act="need-reply" data-line="ask">Answer</);
  assert.match(html, /Which direction should I take\?/);
  assert.match(html, /The finished result, in the Line&#39;s own words\./);
  assert.match(html, /A long Line title that wraps instead of being cut off &lt;safely&gt;/);
  assert.match(html, /<strong>8<\/strong> finished on their own/);
});

test("Home limits and deduplicates stale summary rows, and omits archived Lines", () => {
  const lines = Array.from({ length:8 }, (_, i) => line(`line-${i}`, `Line ${i}`, i === 0 ? "working" : "done"));
  lines.push(line("archived", "Archived", "done", { archived:true }));
  const p = project(lines), ctx = context(p);
  summary(ctx, p, {
    waiting:[], running:[{ id:"line-0", title:"Line 0", sub:"Running on Autopilot" }],
    ready:[...lines.map(l => ({ id:l.id, title:l.title, sub:"Verified and ready" })), { id:"archived", title:"Archived", sub:"Verified and ready" }],
    recentTasks:[], weekly:{}, clusters:[],
  });
  const rows = render(ctx, "homeNow", p, vm.runInContext("AP_HOME", ctx).byProj.get(p.id).data);
  assert.equal(rows.runs.length, 1);
  assert.equal(rows.done.length, 5);
  assert.equal(new Set([...rows.runs, ...rows.done].map(x => x.id)).size, 6);
  assert.ok(![...rows.runs, ...rows.done].some(x => x.id === "archived"));
});

test("Empty Ready and Running areas explain what belongs there and offer the first action", () => {
  const p = project([line("notes", "Notes only", "notes")]), ctx = context(p);
  summary(ctx, p, { waiting:[], ready:[], running:[], recentTasks:[], weekly:{ finishedAutonomously:0, autoFixed:0, askedYou:0 }, clusters:[] });
  const html = render(ctx, "autopilotHomeHTML", p);
  assert.match(html, /All caught up — finished, self-verified work appears here\./);
  assert.match(html, /Nothing running right now — hand off a goal and let Autopilot handle the steps\./);
  assert.match(html, /class="hm-act" data-act="new-line">New task</);
  assert.doesNotMatch(html, /hm-card|hm-ap-tally/);
});

test("Recent tasks renders up to 20 visit-ordered items, unread-only dot, mobile toggle, and removes #hmAnswers painting", () => {
  const now = new Date(2026, 11, 10, 16).getTime();
  const lines = Array.from({ length:24 }, (_, i) => line(`line-${i}`, `Task ${i}`, i === 0 ? "working" : "done", {
    updatedAt:now - (i + 1) * 60000,
    unread:i === 2,
    stations:[{ kind:"ask", when:`2026-12-10 15:${String(59 - i).padStart(2, "0")}` }],
  }));
  const p = project(lines);
  const ctx = context(p);
  ctx.lineUnread = (_proj, l) => Boolean(l.unread);
  ctx.recentVisitedLines = (_proj, limit = 20) => lines.slice(0, limit).map((l, i) => ({ l, at:now - i * 60000, visited:i < 5 }));
  const { document } = parseHTML(render(ctx, "recentLinesHTML", p, now));
  assert.equal(document.querySelector("section.home-recent").getAttribute("aria-label"), "Recent tasks");
  assert.equal(document.querySelector("h2").textContent, "Recent tasks");
  const items = [...document.querySelectorAll('ol.home-recent-list li button[data-act="open-line"]')];
  assert.equal(items.length, 20);
  assert.equal(items[0].dataset.line, "line-0");
  assert.ok(items[0].querySelector('[aria-label="Working"]'));
  assert.equal(items[0].querySelector("time").textContent, "Just now");
  assert.equal(document.querySelectorAll(".hm-rc-dot").length, 1, "violet dot renders for unread tasks only (PE-1675)");
  assert.ok(items[2].querySelector(".hm-rc-dot"));
  const more = document.querySelector('[data-act="home-recent-more"]');
  assert.ok(more, "mobile expand toggle is rendered when > 6 items");
  assert.equal(more.textContent, "Show all 20");
  assert.equal(more.getAttribute("aria-expanded"), "false");

  // #hmAnswers is no longer painted on Home, homeAnswersHTML is a harmless empty stub, ACT['need-reply'] stays intact
  assert.equal(render(ctx, "homeAnswersHTML", p), "");
  assert.equal(typeof ctx.ACT["need-reply"], "function");
  const answersHost = ctx.document.createElement("div");
  answersHost.id = "hmAnswers";
  ctx.document.body.append(answersHost);
  render(ctx, "paintAutopilotHome", p);
  assert.equal(answersHost.innerHTML, "");
});

test("Not sent keeps the drawn-line structure and direct Ask action", () => {
  const p = project([line("one", "A recently opened Line", "working")]), ctx = context(p);
  const unsent = render(ctx, "unsentRowHTML", p, { l:p.lines[0], s:{ id:"ask-2", text:"Check the whole flow on a phone" }, at:1000 });
  assert.match(unsent, /class="nu-row hm-n is-todo"/);
  assert.match(unsent, /class="hm-nd"><span class="ln-gl is-todo"/);
  assert.match(unsent, /data-act="open-step" data-line="one" data-step="ask-2"/);
  assert.doesNotMatch(unsent, /st k-ask st-todo is-unsent/);
});

test("Option 1 Statistics exposes 3/7/30d controls, normalizes stale saved period 1 -> 7, and renders ledger sections", () => {
  const p = project(), ctx = context(p);
  ctx.homeChoice = () => ({ statPeriod:1 });
  const html = render(ctx, "homeStatisticsHTML", p, {
    data:{
      workflowHelp:{
        checked:12, seriousJobs:4, fixedJobs:3, openJobs:1, inProgressJobs:0, automaticSteps:9,
        p0:1, p1:5, p2:3, p3:2, firstVerdictAt:null,
        categories:[{ id:"code", name:"Code / Bug", jobs:12, serious:4, p0:1, p1:5, p2:3, p3:2, fixed:3 }],
        challengers:[{ id:"code-review", name:"Code review", jobs:12, serious:4, p0:1, p1:5, fixed:3 }],
        workflows:[{ id:"coding", name:"Coding task", jobs:12, serious:4, p0:1, p1:5, fixed:3 }],
        recentJobs:[{
          id:"j1", slug:"one", workId:"w1", title:"Fix race", workflowId:"coding", workflowName:"Coding task",
          challengerIds:["code-review"], challengerName:"Code review", categoryId:"code", categoryName:"Code / Bug",
          reviewer:"claude-sonnet-5-5", p0:1, p1:2, p2:0, p3:0, serious:true, status:"open", fixed:false, open:true,
          findings:[{ sev:"P0", text:"Race condition on save." }], at:Date.now() - 120000,
        }],
      },
      modelsByRole:{
        "All roles":[{ key:"gemini-4-neon", model:"gemini-4-neon", runner:"ag", effort:"high", pinned:true, pinnedRoles:["Coding"], runs:20, scored:10, ranked:true, score:93, rating:4.73, readyRate:80, passRate:100, reviewChecks:0, issuesCaught:0, fixedCatches:0, seriousCatches:0, fixRate:null }],
        Coding:[], Design:[], Research:[], Planning:[], Review:[], Writing:[],
      },
    },
  });
  const { document } = parseHTML(html);
  assert.equal(document.querySelector("section.home-statistics").getAttribute("aria-label"), "Statistics");
  assert.match(document.querySelector('[data-act="home-stat-fold"]').textContent, /Workflows & model performance/);
  assert.deepEqual([...document.querySelectorAll('[data-act="home-stat-period"]')].map(x => x.textContent), ["3 days", "7 days", "30 days"]);
  assert.equal(document.querySelector('[data-period="7"]').getAttribute("aria-pressed"), "true");
  assert.ok(document.querySelector('section[aria-label="How workflows helped"]'));
  assert.ok(document.querySelector('section[aria-label="Model performance by role"]'));
});

test("Option 1 CSS complies with PE-1984, 3-col row-flow Recent grid, 44px mobile controls, and Dark tokens", () => {
  const rule = selector => styles.match(new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}"));
  for (const selector of ['.home-stat-period button[aria-pressed="true"]', '.pano .pf-tab[aria-pressed="true"]']) {
    const block = rule(selector);
    assert.ok(block, `${selector} has a rule`);
    assert.doesNotMatch(block[1], /text-decoration[^;]*underline/, `${selector} does not underline the active tab`);
    assert.match(block[1], /background:/, `${selector} marks the active tab with a background`);
  }
  const overviewCssStart = styles.indexOf(".home-overview {");
  const overviewCss = styles.slice(overviewCssStart);
  assert.doesNotMatch(overviewCss, /text-decoration\s*:\s*[^;]*underline/, "PE-1984: zero text-decoration: underline in Home overview CSS");
  assert.doesNotMatch(overviewCss, /border-left\s*:/, "PE-1984: zero border-left in Home overview CSS");
  const recentRule = rule(".home-recent-list");
  assert.ok(recentRule, ".home-recent-list rule exists");
  assert.match(recentRule[1], /grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(recentRule[1], /grid-auto-flow:\s*row/);
  const findingsRule = rule(".home-tn-findings");
  assert.ok(findingsRule, ".home-tn-findings rule exists");
  assert.doesNotMatch(findingsRule[1], /border-left/, "PE-1984: .home-tn-findings must not use border-left");
  assert.match(findingsRule[1], /background:\s*var\(--raised\)/);
  assert.match(overviewCss, /@media\s*\(max-width:\s*600px\)[\s\S]*\.home-recent-list:not\(\.is-mobile-expanded\)\s+li:nth-child\(n\+7\)\s*\{\s*display:\s*none;\s*\}/);
  assert.match(overviewCss, /@media\s*\(max-width:\s*600px\)[\s\S]*\.home-quiet-link\)[\s\S]*min-height:\s*44px;\s*min-width:\s*44px;/);
  assert.match(overviewCss, /@media\s*\(pointer:\s*coarse\)[\s\S]*\.home-quiet-link\)[\s\S]*min-height:\s*44px;\s*min-width:\s*44px;/);
  assert.match(overviewCss, /@media\s*\(max-width:\s*600px\)[\s\S]*\.home-wf-note[\s\S]*\.home-role-hint[\s\S]*\.home-sort-bar[\s\S]*display:\s*none/);
  // P1 #1: phone CSS specificity — .home-mod-table td.home-mod-desktop (0,2,1) must outrank .home-mod-table td { display: block } (0,1,1)
  const phoneBlock = overviewCss.slice(overviewCss.indexOf("@media (max-width: 600px)"));
  const tdBlockIdx = phoneBlock.indexOf(".home-mod-table, .home-mod-table tbody, .home-mod-table tr, .home-mod-table td { display: block;");
  const desktopHideMatch = phoneBlock.match(/\.home-mod-table\s+td\.home-mod-desktop\s*,\s*\.home-mod-desktop\s*\{\s*display:\s*none;\s*\}/);
  assert.ok(tdBlockIdx >= 0, "phone media query stacks model table cells as blocks");
  assert.ok(desktopHideMatch, "phone media query hides desktop cells with .home-mod-table td.home-mod-desktop specificity");
  assert.ok(desktopHideMatch.index > tdBlockIdx, "desktop cell hide rule appears after the block display rule");
  assert.match(overviewCss, /\.home-recent-more\.home-quiet-link\s*\{\s*display:\s*none;\s*\}/, ".home-recent-more beats .home-quiet-link on desktop so mobile toggle stays hidden on desktop");
  assert.match(overviewCss, /@media\s*\(max-width:\s*600px\)[\s\S]*\.home-recent-more\.home-quiet-link\s*\{\s*display:\s*inline-flex;/, ".home-recent-more re-appears on <=600px phones");
  assert.match(darkStyles, /\.home-tn-findings/);
  assert.match(darkStyles, /\.home-tn-mark\.is-fixed/);
});
