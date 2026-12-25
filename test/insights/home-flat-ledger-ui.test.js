require("../helpers/safety.js");
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const source = require("../helpers/source.js").source("apps/web/lines/desk.js");
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));

const makeLine = (id, title, status = "done", extra = {}) => ({
  id, slug:id, title, status, updatedAt:1000, stations:[], labels:[], ...extra,
});

function makePeriod(now) {
  return {
    done:24, stopped:2, typicalMs:180000, columns:[], models:[], opinions:[], skills:[], workflows:[], impact:{},
    workflowHelp:{
      checked:18, seriousJobs:6, fixedJobs:4, openJobs:1, inProgressJobs:1, automaticSteps:22,
      p0:2, p1:9, p2:7, p3:3, firstVerdictAt:now - 2 * 86400000,
      categories:[
        { id:"code", name:"Code / Bug", jobs:9, serious:3, p0:2, p1:5, p2:2, p3:1, fixed:2 },
        { id:"ui", name:"UI / UX", jobs:5, serious:2, p0:0, p1:3, p2:3, p3:1, fixed:1 },
        { id:"data", name:"Data", jobs:4, serious:1, p0:0, p1:1, p2:2, p3:1, fixed:1 },
        { id:"acceptance", name:"Acceptance", jobs:0, serious:0, p0:0, p1:0, p2:0, p3:0, fixed:0 },
        { id:"security", name:"Security", jobs:0, serious:0, p0:0, p1:0, p2:0, p3:0, fixed:0 },
      ],
      challengers:[
        { id:"code-review", name:"Code review", jobs:10, serious:4, p0:2, p1:6, fixed:3 },
        { id:"acceptance-review", name:"Acceptance review", jobs:4, serious:2, p0:1, p1:2, fixed:1 },
        { id:"ui-review", name:"UI walk-through", jobs:5, serious:2, p0:0, p1:3, fixed:1 },
        { id:"clean-check", name:"Clean check", jobs:3, serious:0, p0:0, p1:0, fixed:0 },
      ],
      workflows:[
        { id:"coding", name:"Coding task", jobs:10, serious:4, p0:2, p1:6, fixed:3 },
        { id:"ui-design", name:"UI design", jobs:5, serious:2, p0:0, p1:3, fixed:1 },
        { id:"research", name:"Research", jobs:3, serious:0, p0:0, p1:0, fixed:0 },
      ],
      recentJobs:[
        {
          id:"job-clean-1", slug:"task-clean", workId:"w-c1", title:"Clean doc check", workflowId:"research", workflowName:"Research",
          challengerIds:["clean-check"], challengerName:"Clean check", categoryId:"data", categoryName:"Data",
          reviewer:"gpt-6.2-sol", p0:0, p1:0, p2:1, p3:0, serious:false, status:"clean", fixed:false, open:false,
          findings:[], at:now - 5 * 60000,
        },
        {
          id:"job-1", slug:"task-1", workId:"w-1", title:"Fix canvas save race", workflowId:"coding", workflowName:"Coding task",
          challengerIds:["code-review", "acceptance-review"], challengerName:"Code review", categoryId:"code", categoryName:"Code / Bug",
          reviewer:"claude-sonnet-5-5", p0:2, p1:3, p2:1, p3:0, serious:true, status:"open", fixed:false, open:true,
          findings:[
            { sev:"P0", text:"Save drops widgets on close." },
            { sev:"P1", text:"Poll rebuilds state too often." },
          ], at:now - 10 * 60000,
        },
        {
          id:"job-2", slug:"task-2", workId:"w-2", title:"Tighten phone touch targets", workflowId:"ui-design", workflowName:"UI design",
          challengerIds:["ui-review"], challengerName:"UI walk-through", categoryId:"ui", categoryName:"UI / UX",
          reviewer:"gpt-6.2-sol", p0:0, p1:2, p2:2, p3:1, serious:true, status:"fixed", fixed:true, open:false,
          findings:[{ sev:"P1", text:"Sort button was 26px tall on 375px." }], at:now - 20 * 60000,
        },
        {
          id:"job-3", slug:"task-3", workId:"w-3", title:"SQLite corruption rebuild", workflowId:"coding", workflowName:"Coding task",
          challengerIds:["code-review"], challengerName:"Code review", categoryId:"code", categoryName:"Code / Bug",
          reviewer:"kimi-k3.1-pro", p0:0, p1:2, p2:0, p3:0, serious:true, status:"in_progress", fixed:false, open:false,
          findings:[{ sev:"P1", text:"WAL unlink missed shm file." }], at:now - 30 * 60000,
        },
        {
          id:"job-4", slug:"task-4", workId:"w-4", title:"Verify quarterly figures", workflowId:"research", workflowName:"Research",
          challengerIds:["acceptance-review"], challengerName:"Acceptance review", categoryId:"data", categoryName:"Data",
          reviewer:"claude-sonnet-5-5", p0:0, p1:1, p2:1, p3:0, serious:true, status:"fixed", fixed:true, open:false,
          findings:[{ sev:"P1", text:"Denominator included demo rows." }], at:now - 40 * 60000,
        },
        {
          id:"job-5", slug:"task-5", workId:"w-5", title:"Dark mode contrast pass", workflowId:"ui-design", workflowName:"UI design",
          challengerIds:["ui-review"], challengerName:"UI walk-through", categoryId:"ui", categoryName:"UI / UX",
          reviewer:"gpt-6.2-sol", p0:0, p1:1, p2:0, p3:0, serious:true, status:"fixed", fixed:true, open:false,
          findings:[{ sev:"P1", text:"Border contrast too faint." }], at:now - 50 * 60000,
        },
        {
          id:"job-6", slug:"task-6", workId:"w-6", title:"Backfill visit order", workflowId:"coding", workflowName:"Coding task",
          challengerIds:["code-review"], challengerName:"Code review", categoryId:"code", categoryName:"Code / Bug",
          reviewer:"kimi-k3.1-pro", p0:0, p1:1, p2:0, p3:0, serious:true, status:"fixed", fixed:true, open:false,
          findings:[{ sev:"P1", text:"Orch subtasks leaked into backfill." }], at:now - 60 * 60000,
        },
        {
          id:"job-clean-2", slug:"task-clean-2", workId:"w-c2", title:"Extra clean job", workflowId:"coding", workflowName:"Coding task",
          challengerIds:["code-review"], challengerName:"Code review", categoryId:"code", categoryName:"Code / Bug",
          reviewer:"gpt-6.2-sol", p0:0, p1:0, p2:0, p3:0, serious:false, status:"clean", fixed:false, open:false,
          findings:[], at:now - 70 * 60000,
        },
      ],
    },
    modelsByRole:{
      "All roles":[
        { key:"m1", model:"model-alpha", runner:"ag", effort:"high", pinned:true, pinnedRoles:["Coding"], runs:40, scored:15, ranked:true, method:"7.0", status:"rated", score:95, low:89, high:98, expN:30, fellShort:3, kept:7, moved:3, topGroup:true, reviewChecks:0, issuesCaught:0, fixedCatches:0, seriousCatches:0, fixRate:null },
        { key:"m2", model:"model-beta", runner:"ag", effort:"med", pinned:false, pinnedRoles:[], runs:120, scored:30, ranked:true, method:"7.0", status:"rated", score:91, low:85, high:94, expN:30, fellShort:6, kept:15, moved:7, topGroup:true, reviewChecks:0, issuesCaught:0, fixedCatches:0, seriousCatches:0, fixRate:null },
        { key:"m3", model:"model-gamma", runner:"ag", effort:"med", pinned:false, pinnedRoles:[], runs:25, scored:10, ranked:true, method:"7.0", status:"rated", score:88, low:82, high:91, expN:30, fellShort:2, kept:5, moved:2, topGroup:false, reviewChecks:0, issuesCaught:0, fixedCatches:0, seriousCatches:0, fixRate:null },
        { key:"m4", model:"model-delta", runner:"ag", effort:"med", pinned:false, pinnedRoles:[], runs:18, scored:9, ranked:true, method:"7.0", status:"rated", score:86, low:80, high:89, expN:30, fellShort:1, kept:4, moved:2, topGroup:false, reviewChecks:0, issuesCaught:0, fixedCatches:0, seriousCatches:0, fixRate:null },
        { key:"m5", model:"model-eps", runner:"ag", effort:"med", pinned:false, pinnedRoles:[], runs:14, scored:7, ranked:true, method:"7.0", status:"rated", score:84, low:78, high:87, expN:30, fellShort:1, kept:3, moved:1, topGroup:false, reviewChecks:0, issuesCaught:0, fixedCatches:0, seriousCatches:0, fixRate:null },
        { key:"m6", model:"model-zeta", runner:"ag", effort:"med", pinned:false, pinnedRoles:[], runs:12, scored:6, ranked:true, method:"7.0", status:"rated", score:82, low:76, high:85, expN:30, fellShort:1, kept:3, moved:1, topGroup:false, reviewChecks:0, issuesCaught:0, fixedCatches:0, seriousCatches:0, fixRate:null },
        { key:"m7", model:"model-eta", runner:"ag", effort:"med", pinned:false, pinnedRoles:[], runs:11, scored:5, ranked:true, method:"7.0", status:"rated", score:80, low:74, high:83, expN:30, fellShort:1, kept:2, moved:1, topGroup:false, reviewChecks:0, issuesCaught:0, fixedCatches:0, seriousCatches:0, fixRate:null },
        { key:"m8", model:"model-newbie", runner:"ag", effort:"low", pinned:false, pinnedRoles:[], runs:4, scored:2, ranked:false, method:"7.0", status:"insufficient", score:null, low:null, high:null, expN:2, fellShort:0, kept:0, moved:0, reviewChecks:0, issuesCaught:0, fixedCatches:0, seriousCatches:0, fixRate:null },
      ],
      Coding:[
        { key:"m1", model:"model-alpha", runner:"ag", effort:"high", pinned:true, pinnedRoles:["Coding"], runs:40, scored:15, ranked:true, method:"7.0", status:"rated", score:95, low:89, high:98, expN:30, fellShort:3, kept:7, moved:3, topGroup:true, reviewChecks:0, issuesCaught:0, fixedCatches:0, seriousCatches:0, fixRate:null },
        { key:"m2", model:"model-beta", runner:"ag", effort:"med", pinned:false, pinnedRoles:[], runs:90, scored:20, ranked:true, method:"7.0", status:"rated", score:91, low:85, high:94, expN:30, fellShort:4, kept:10, moved:5, topGroup:true, reviewChecks:0, issuesCaught:0, fixedCatches:0, seriousCatches:0, fixRate:null },
      ],
      Design:[],
      Research:[],
      Planning:[],
      Review:[
        { key:"rev-1", model:"claude-sonnet-5-5", runner:"cc", effort:"high", pinned:true, pinnedRoles:["Review"], runs:14, scored:4, ranked:true, method:"7.0", status:"rated", score:89, low:83, high:92, expN:30, fellShort:1, kept:2, moved:1, topGroup:false, reviewChecks:14, issuesCaught:9, fixedCatches:6, seriousCatches:7, fixRate:86 },
        { key:"rev-2", model:"gpt-6.2-sol", runner:"cx", effort:"high", pinned:false, pinnedRoles:[], runs:8, scored:5, ranked:true, method:"7.0", status:"rated", score:94, low:88, high:97, expN:30, fellShort:1, kept:2, moved:1, topGroup:true, reviewChecks:8, issuesCaught:15, fixedCatches:8, seriousCatches:10, fixRate:80 },
        { key:"rev-3", model:"kimi-k3.1-pro", runner:"km", effort:"med", pinned:false, pinnedRoles:[], runs:2, scored:1, ranked:false, method:"7.0", status:"insufficient", score:null, low:null, high:null, expN:1, fellShort:0, kept:0, moved:0, reviewChecks:0, issuesCaught:0, fixedCatches:0, seriousCatches:0, fixRate:null },
      ],
      Writing:[],
    },
  };
}

function makeEnv(p, { apiImpl, hosted = false } = {}) {
  const { document, window } = parseHTML('<html><body><div id="hmRecent"></div><div id="hmStatistics"></div><div id="hmWeek"></div><div id="hmNeeds"></div><div id="lineWarnings"></div></body></html>');
  const choices = {};
  const ctx = {
    window, document, console, Math, Number, String, Array, Object, Set, Map, JSON, Promise, RegExp, Intl, Error, Date, URL, URLSearchParams, encodeURIComponent,
    CSS:{ escape:s => String(s).replace(/[^a-zA-Z0-9_-]/g, "\\$&") },
    HOSTED:hosted, EMBED:null, ACT:{}, SEND:{}, S:{ cur:p.id, route:{ view:"home" }, data:{ [p.id]:p }, tokenPeriod:"week", comp:{}, topicsNew:{} },
    localStorage:{ getItem:() => null, setItem() {} }, addEventListener() {}, setTimeout:fn => { fn(); return 1; }, clearTimeout() {}, requestAnimationFrame() {},
    $:(s, r = document) => r.querySelector(s), $$:(s, r = document) => [...r.querySelectorAll(s)],
    esc, ic:(name = "", size = 16) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    stepTime:s => Date.parse(s.when) || 0,
    av:id => `<span class="av">${esc(id)}</span>`, project:() => p, allLines:q => [...q.lines, ...q.landed, ...q.backlog],
    lineState:l => l.status, LINE_STATUS:{ orchOwned:() => false, orchAnswers:() => false }, WORK_PRICING:{}, WORK_TIMES:require("../../packages/shared/work-times.js"),
    homeChoice:q => choices[q.id] || {},
    setHomeChoice:(q, patch) => { choices[q.id] = { ...(choices[q.id] || {}), ...patch }; },
    rowMark:(_q, l) => l.status === "working" ? "run" : "done",
    rowFacts:l => ({ words:l.summary || "", at:l.updatedAt || 0 }),
    lnMark:(kind) => `<span class="ln-gl is-${kind}"></span>`,
    plainOut:v => String(v || ""), stopWords:s => s.text || "", shortWhen:() => "10:55",
    unsentSendHTML:() => "",
    api:apiImpl || (async () => ({})),
    pathFor:id => `/api/lines/projects/${id}`,
    refreshAfterChange() {}, toast() {},
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  return { ctx, document, window, choices };
}

function seedStats(ctx, p, fullData) {
  vm.runInContext("HOME_STAT", ctx).set(p.id, { data:fullData, pending:false, rev:p.rev || "", at:Date.now(), error:false });
  vm.runInContext("paintHomeStatistics", ctx)(p);
}

test("How workflows helped renders KPIs, omits zero-job categories, filters by category/multi-challenger/workflow, and clears", () => {
  const now = Date.now();
  const p = { id:"p1", rev:"r1", lines:[makeLine("task-1", "Task 1")], landed:[], backlog:[], files:[], notes:[], pictures:[] };
  const { ctx, document } = makeEnv(p);
  const period = makePeriod(now);
  seedStats(ctx, p, { visits:{}, configuredRoles:{ Coding:["model-alpha"], Review:["claude-sonnet-5-5"] }, periods:{ 3:period, 7:period, 30:period } });

  const kpis = [...document.querySelectorAll(".home-wf-kpi")].map(el => [el.querySelector("strong").textContent, el.querySelector("span").textContent]);
  assert.deepEqual(kpis, [
    ["18", "Results checked"],
    ["2", "P0 caught"],
    ["9", "P1 caught"],
    ["67%", "Auto-fixed (4/6)"],
  ]);

  // Zero-job categories (Acceptance, Security) are omitted
  const catButtons = [...document.querySelectorAll('[data-act="home-wf-cat"]')];
  assert.deepEqual(catButtons.map(b => b.dataset.val), ["code", "ui", "data"]);
  assert.match(document.querySelector('section[aria-label="How workflows helped"]').textContent, /7 P2 · 3 P3/);

  // Unfiltered default slice: 6 jobs, serious jobs prioritized first, plus "Show all 8 checked jobs"
  const jobButtons = () => [...document.querySelectorAll('[data-act="home-wf-job"]')];
  assert.equal(jobButtons().length, 6);
  assert.deepEqual(jobButtons().map(b => b.dataset.id), ["job-1", "job-2", "job-3", "job-4", "job-5", "job-6"]);
  const moreJobs = document.querySelector('[data-act="home-wf-more"]');
  assert.ok(moreJobs);
  assert.equal(moreJobs.textContent, "Show all 8 checked jobs");

  // Expand all checked jobs
  ctx.ACT["home-wf-more"](moreJobs);
  assert.equal(jobButtons().length, 8);
  assert.equal(document.querySelector('[data-act="home-wf-more"]').textContent, "Show fewer");

  // Filter by category "ui"
  ctx.ACT["home-wf-cat"](document.querySelector('[data-act="home-wf-cat"][data-val="ui"]'));
  assert.deepEqual(jobButtons().map(b => b.dataset.id), ["job-2", "job-5"]);
  assert.equal(document.querySelector('[data-act="home-wf-cat"][data-val="ui"]').getAttribute("aria-pressed"), "true");
  assert.ok(document.querySelector('[data-act="home-wf-clear"]'));

  // Clear filter
  ctx.ACT["home-wf-clear"]();
  assert.equal(document.querySelector('[data-act="home-wf-clear"]'), null);
  assert.equal(jobButtons().length, 8);

  // Multi-challenger matching: acceptance-review is secondary challenger on job-1 and primary on job-4
  ctx.ACT["home-wf-source"](document.querySelector('[data-act="home-wf-source"][data-val="acceptance-review"]'));
  assert.deepEqual(jobButtons().map(b => b.dataset.id), ["job-1", "job-4"]);

  // Clean challenger shows "3 checked · 0 P0/P1"
  const cleanRow = document.querySelector('[data-act="home-wf-source"][data-val="clean-check"]');
  assert.match(cleanRow.textContent, /3 checked · 0 P0\/P1/);

  // Switch source tab to Workflows (clears source filter) and filter by "research"
  ctx.ACT["home-wf-source-tab"](document.querySelector('[data-act="home-wf-source-tab"][data-val="workflows"]'));
  assert.equal(document.querySelector('[data-act="home-wf-source-tab"][data-val="workflows"]').getAttribute("aria-pressed"), "true");
  assert.equal(document.querySelector('[data-act="home-wf-clear"]'), null);
  ctx.ACT["home-wf-source"](document.querySelector('[data-act="home-wf-source"][data-val="research"]'));
  assert.deepEqual(jobButtons().map(b => b.dataset.id), ["job-clean-1", "job-4"]);
});

test("Checked jobs expand findings with Open Task button, fallback text, and accurate status marks", () => {
  const now = Date.now();
  const p = { id:"p2", rev:"r1", lines:[makeLine("task-1", "Task 1")], landed:[], backlog:[], files:[], notes:[], pictures:[] };
  const { ctx, document } = makeEnv(p);
  const period = makePeriod(now);
  seedStats(ctx, p, { visits:{}, configuredRoles:{}, periods:{ 7:period } });

  // Expand all jobs so clean job is visible too
  ctx.ACT["home-wf-more"](document.querySelector('[data-act="home-wf-more"]'));

  // Status marks and labels
  const articles = [...document.querySelectorAll(".home-tn")];
  const byId = id => articles.find(a => a.querySelector(`[data-act="home-wf-job"][data-id="${id}"]`));
  assert.ok(byId("job-1").querySelector(".home-tn-mark.is-open"));
  assert.match(byId("job-1").textContent, /Needs manual fix/);
  assert.ok(byId("job-2").querySelector(".home-tn-mark.is-fixed"));
  assert.match(byId("job-2").textContent, /Auto-fixed/);
  assert.ok(byId("job-3").querySelector(".home-tn-mark.is-progress"));
  assert.match(byId("job-3").textContent, /Fix in progress/);
  assert.ok(byId("job-clean-1").querySelector(".home-tn-mark.is-clean"));
  assert.match(byId("job-clean-1").textContent, /No P0\/P1/);

  // Expand job-1 findings
  ctx.ACT["home-wf-job"](byId("job-1").querySelector('[data-act="home-wf-job"]'));
  const f1 = document.querySelector(".home-tn-findings");
  assert.ok(f1);
  assert.match(f1.textContent, /\[P0\]Save drops widgets on close\./);
  assert.match(f1.textContent, /\[P1\]Poll rebuilds state too often\./);
  assert.match(f1.textContent, /Checked by claude-sonnet-5-5/);
  const openBtn = f1.querySelector('button.home-quiet-link[data-act="open-line"]');
  assert.ok(openBtn);
  assert.equal(openBtn.dataset.line, "task-1");
  assert.equal(openBtn.textContent, "Open Task");

  // Expand job-clean-1 with empty findings -> fallback message
  ctx.ACT["home-wf-job"](document.querySelector('[data-act="home-wf-job"][data-id="job-clean-1"]'));
  const allFindings = [...document.querySelectorAll(".home-tn-findings")];
  assert.equal(allFindings.length, 2);
  assert.match(allFindings[1].textContent, /Checked with no finding text saved\./);
});

test("Model performance by role supports sorting, top-6 expand, Collecting rows, and Review role columns", () => {
  const now = Date.now();
  const p = { id:"p3", rev:"r1", lines:[makeLine("task-1", "Task 1")], landed:[], backlog:[], files:[], notes:[], pictures:[] };
  const { ctx, document } = makeEnv(p);
  const period = makePeriod(now);
  seedStats(ctx, p, {
    visits:{},
    configuredRoles:{ Coding:["model-alpha"], Review:["claude-sonnet-5-5"] },
    periods:{ 7:period },
  });

  const headers = () => [...document.querySelectorAll(".home-mod-table thead th")].map(th => th.textContent.trim());
  // Your Experience Rate (PE-2219) replaced Score, the 1–5 Rating, Ready rate and Pass rate.
  assert.deepEqual(headers(), ["Model & routing", "Experience Rate", "Fell short", "Kept / moved", "Feedback Runs", "Runs"]);

  // Top 6 ranked; Collecting rows are folded behind toggle by default when ranked.length > 0
  const rankedNames = () => [...document.querySelectorAll(".home-mod-table tbody tr:not(.home-collecting-head):not(.home-mod-muted) .home-mod-model")].map(el => el.textContent);
  assert.equal(rankedNames().length, 6);
  assert.equal(rankedNames()[0], "model-alpha");
  assert.equal(document.querySelector(".home-collecting-head"), null, "collecting rows are hidden while folded");
  assert.equal(document.querySelector(".home-mod-muted"), null);
  const colBtn = document.querySelector('[data-act="home-mod-collecting"]');
  assert.ok(colBtn, "collecting toggle button renders in .home-mod-foot");
  assert.equal(colBtn.getAttribute("aria-expanded"), "false");
  assert.equal(colBtn.textContent, "Show 1 collecting model (< 5 feedback Runs)");

  // Expand collecting rows
  ctx.ACT["home-mod-collecting"](colBtn);
  assert.equal(document.querySelector('[data-act="home-mod-collecting"]').getAttribute("aria-expanded"), "true");
  assert.equal(document.querySelector('[data-act="home-mod-collecting"]').textContent, "Hide collecting models");
  assert.match(document.querySelector(".home-collecting-head").textContent, /Collecting \(< 5 feedback Runs\)/);
  assert.match(document.querySelector(".home-mod-muted").textContent, /Collecting \(2\/5\)/);

  // Collapse collecting rows again
  ctx.ACT["home-mod-collecting"](document.querySelector('[data-act="home-mod-collecting"]'));
  assert.equal(document.querySelector(".home-collecting-head"), null);
  assert.equal(document.querySelector(".home-mod-muted"), null);

  // Expand all 7 ranked models
  const moreMod = document.querySelector('[data-act="home-mod-more"]');
  assert.equal(moreMod.textContent, "Show all 7 ranked models");
  ctx.ACT["home-mod-more"](moreMod);
  assert.equal(rankedNames().length, 7);

  // Ready rate is gone (PE-2219): only Experience Rate and Runs sort the table.
  assert.deepEqual([...document.querySelectorAll('[data-act="home-mod-sort"]')].map(b => b.textContent), ["Experience Rate", "Runs"]);

  // Sort by Runs -> model-beta (120) first
  ctx.ACT["home-mod-sort"](document.querySelector('[data-act="home-mod-sort"][data-val="runs"]'));
  assert.equal(rankedNames()[0], "model-beta");

  // Switch to Coding role -> routing hint names model-alpha
  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="Coding"]'));
  assert.match(document.querySelector(".home-role-hint").textContent, /model-alpha/);

  // Switch to Review role -> reviewer columns & sort controls & hint
  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="Review"]'));
  assert.deepEqual(headers(), ["Model & routing", "Checks", "P0/P1 caught", "Auto-fixed", "Experience Rate", "Runs"]);
  assert.deepEqual([...document.querySelectorAll('[data-act="home-mod-sort"]')].map(b => b.textContent), ["Checks", "P0/P1 caught", "Experience Rate"]);
  assert.match(document.querySelector(".home-role-hint").textContent, /Checks/);
  assert.match(document.querySelector(".home-role-hint").textContent, /P0\/P1 caught/);
  assert.match(document.querySelector(".home-role-hint").textContent, /Auto-fixed/);

  // Default Review sort is Checks -> claude-sonnet-5-5 (14) first
  assert.deepEqual(rankedNames(), ["claude-sonnet-5-5", "gpt-6.2-sol"]);
  // Sort Review by P0/P1 caught -> gpt-6.2-sol (15) first
  ctx.ACT["home-mod-sort"](document.querySelector('[data-act="home-mod-sort"][data-val="caught"]'));
  assert.deepEqual(rankedNames(), ["gpt-6.2-sol", "claude-sonnet-5-5"]);
  // Sort Review by Experience Rate -> gpt-6.2-sol (94) first
  ctx.ACT["home-mod-sort"](document.querySelector('[data-act="home-mod-sort"][data-val="score"]'));
  assert.deepEqual(rankedNames(), ["gpt-6.2-sol", "claude-sonnet-5-5"]);
});

test("Mobile home-recent-more toggles .is-mobile-expanded and loadHomeStatistics syncs visits into #hmRecent", async () => {
  const now = Date.now();
  const lines = Array.from({ length:10 }, (_, i) => makeLine(`t-${i}`, `Task ${i}`, "done", { updatedAt:now - (i + 1) * 60000 }));
  const p = { id:"p4", rev:"r1", lines, landed:[], backlog:[], files:[], notes:[], pictures:[] };
  let synced = null;
  const period = makePeriod(now);
  const { ctx, document } = makeEnv(p, {
    apiImpl:async () => ({ visits:{ "t-9":now }, configuredRoles:{}, periods:{ 3:period, 7:period, 30:period } }),
  });
  ctx.syncLineVisits = (_proj, visits) => { synced = visits; return true; };
  ctx.recentVisitedLines = (_proj, limit = 20) => {
    const ordered = synced?.["t-9"] ? [lines[9], ...lines.slice(0, 9)] : lines;
    return ordered.slice(0, limit).map((l, idx) => ({ l, at:now - idx * 60000, visited:true }));
  };

  document.querySelector("#hmRecent").innerHTML = vm.runInContext("recentLinesHTML", ctx)(p, now);
  assert.equal(document.querySelector(".home-recent-list").classList.contains("is-mobile-expanded"), false);
  ctx.ACT["home-recent-more"]();
  assert.equal(document.querySelector(".home-recent-list").classList.contains("is-mobile-expanded"), true);
  assert.equal(document.querySelector('[data-act="home-recent-more"]').textContent, "Show fewer");

  vm.runInContext("loadHomeStatistics", ctx)(p, true);
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(synced, { "t-9":now });
  assert.equal(document.querySelector('#hmRecent li button[data-act="open-line"]').dataset.line, "t-9");
});

test("PE-670: background paint preserves open findings/filters and skips repaint while text is selected in #hmStatistics", () => {
  const now = Date.now();
  const p = { id:"p5", rev:"r1", lines:[makeLine("task-1", "Task 1")], landed:[], backlog:[], files:[], notes:[], pictures:[] };
  const { ctx, document, window } = makeEnv(p);
  const period = makePeriod(now);
  seedStats(ctx, p, { visits:{}, configuredRoles:{}, periods:{ 7:period } });

  // Open job-1 and switch to Review role
  ctx.ACT["home-wf-job"](document.querySelector('[data-act="home-wf-job"][data-id="job-1"]'));
  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="Review"]'));
  assert.ok(document.querySelector(".home-tn-findings"));

  // Simulate non-empty selection inside #hmStatistics
  const findingNode = document.querySelector(".home-tn-findings p");
  window.getSelection = () => ({ isCollapsed:false, anchorNode:findingNode, focusNode:findingNode, toString:() => "Save drops" });

  // Mutate cached stats and trigger background repaint -> must skip repaint
  const period2 = makePeriod(now);
  period2.workflowHelp.checked = 999;
  vm.runInContext("HOME_STAT", ctx).set(p.id, { data:{ visits:{}, configuredRoles:{}, periods:{ 7:period2 } }, pending:false, rev:"r2", at:Date.now(), error:false });
  vm.runInContext("paintHomeStatistics", ctx)(p, { background:true });
  assert.equal(document.querySelector(".home-wf-kpi strong").textContent, "18", "background repaint skipped during text selection");

  // Clear selection -> background repaint updates data while keeping job-1 open and Review role selected
  window.getSelection = () => ({ isCollapsed:true, anchorNode:null, focusNode:null, toString:() => "" });
  vm.runInContext("paintHomeStatistics", ctx)(p, { background:true });
  assert.equal(document.querySelector(".home-wf-kpi strong").textContent, "999");
  assert.ok(document.querySelector(".home-tn-findings"), "open job preserved across background refresh");
  assert.equal(document.querySelector('[data-act="home-mod-role"][data-val="Review"]').getAttribute("aria-pressed"), "true");
});

test("Handles loading, error with Retry, empty period, folded, and HOSTED states cleanly", () => {
  const p = { id:"p6", rev:"r1", lines:[makeLine("task-1", "Task 1")], landed:[], backlog:[], files:[], notes:[], pictures:[] };

  // Loading state
  const { ctx } = makeEnv(p);
  const loadingHtml = vm.runInContext("homeStatisticsHTML", ctx)(p);
  assert.match(loadingHtml, /Loading statistics/);

  // Error state without data
  const errorHtml = vm.runInContext("homeStatisticsHTML", ctx)(p, { error:true });
  assert.match(errorHtml, /data-act="home-stat-retry"/);
  assert.match(errorHtml, /Statistics could not be loaded/);

  // Error state with cached data shows saved-figures warning + Retry + cached KPIs (and seriousJobs === 0 -> "—")
  const zeroSerious = makePeriod(Date.now());
  zeroSerious.workflowHelp.seriousJobs = 0;
  zeroSerious.workflowHelp.fixedJobs = 0;
  const cachedErrHtml = vm.runInContext("homeStatisticsHTML", ctx)(p, { data:zeroSerious, error:true });
  assert.match(cachedErrHtml, /Showing saved figures/);
  assert.match(cachedErrHtml, /data-act="home-stat-retry"/);
  assert.match(cachedErrHtml, /<strong>—<\/strong><span>Auto-fixed<\/span>/);

  // Fallback recentVisitedLines when global recentVisitedLines is absent: excludes archived/closed & orchOwned subtasks
  const now = Date.now();
  const fbProj = {
    id:"p-fb", rev:"r1",
    lines:[
      makeLine("a", "Active A", "done", { updatedAt:now - 60000 }),
      makeLine("sub", "Orch Subtask", "done", { updatedAt:now - 10000, orch:true }),
      makeLine("arch", "Archived", "done", { updatedAt:now - 5000, archived:true }),
      makeLine("v", "Visited Old", "done", { updatedAt:now - 9999999 }),
    ],
    landed:[], backlog:[], files:[], notes:[], pictures:[],
  };
  const { ctx:fbCtx } = makeEnv(fbProj);
  fbCtx.LINE_STATUS = { orchOwned:l => Boolean(l.orch), orchAnswers:() => false };
  fbCtx.projectLineVisits = () => ({ v:now });
  const fbDoc = parseHTML(vm.runInContext("recentLinesHTML", fbCtx)(fbProj, now)).document;
  assert.deepEqual([...fbDoc.querySelectorAll('[data-act="open-line"]')].map(b => b.dataset.line), ["v", "a"]);

  // Empty period state
  const emptyHtml = vm.runInContext("homeStatisticsHTML", ctx)(p, {
    data:{
      workflowHelp:{ checked:0, seriousJobs:0, fixedJobs:0, openJobs:0, inProgressJobs:0, automaticSteps:0, p0:0, p1:0, p2:0, p3:0, firstVerdictAt:null, categories:[], challengers:[], workflows:[], recentJobs:[] },
      modelsByRole:{ "All roles":[], Coding:[], Design:[], Research:[], Planning:[], Review:[], Writing:[] },
    },
  });
  assert.match(emptyHtml, /No workflow checks/);
  assert.match(emptyHtml, /No model runs/);

  // Folded state
  ctx.setHomeChoice(p, { statFolded:true });
  const foldedHtml = vm.runInContext("homeStatisticsHTML", ctx)(p);
  assert.match(foldedHtml, /id="homeStatBody" hidden/);
  assert.doesNotMatch(foldedHtml, /class="home-stat-period"/);

  // HOSTED returns empty string
  const { ctx:hostedCtx } = makeEnv(p, { hosted:true });
  assert.equal(vm.runInContext("homeStatisticsHTML", hostedCtx)(p), "");
});

test("Collecting rows stay visible when ranked.length === 0, reset on role/period switch, and survive background refresh", () => {
  const now = Date.now();
  const p = { id:"p7", rev:"r1", lines:[makeLine("task-1", "Task 1")], landed:[], backlog:[], files:[], notes:[], pictures:[] };
  const { ctx, document } = makeEnv(p);
  const period = makePeriod(now);
  // Add a second collecting model to All roles (tests plural label) and collecting-only rows to Design
  period.modelsByRole["All roles"].push(
    { key:"m9", model:"model-rookie", runner:"ag", effort:"low", pinned:false, pinnedRoles:[], route:"autopilot", runs:2, scored:1, ranked:false, method:"7.0", status:"insufficient", score:null, low:null, high:null, expN:1, fellShort:0, kept:0, moved:0, reviewChecks:0, issuesCaught:0, fixedCatches:0, seriousCatches:0, fixRate:null },
  );
  period.modelsByRole.Design = [
    { key:"d1", model:"design-only-col", runner:"ag", effort:"high", pinned:false, pinnedRoles:[], route:"manual", runs:2, scored:1, ranked:false, method:"7.0", status:"insufficient", score:null, low:null, high:null, expN:1, fellShort:0, kept:0, moved:0, reviewChecks:0, issuesCaught:0, fixedCatches:0, seriousCatches:0, fixRate:null },
  ];
  seedStats(ctx, p, { visits:{}, configuredRoles:{}, periods:{ 3:period, 7:period, 30:period } });

  // Plural label when 2 collecting models exist alongside ranked models
  const toggle = document.querySelector('[data-act="home-mod-collecting"]');
  assert.equal(toggle.textContent, "Show 2 collecting models (< 5 feedback Runs)");
  assert.equal(document.querySelectorAll(".home-mod-muted").length, 0);

  // Open collecting rows and verify PE-670 background refresh preserves open state
  ctx.ACT["home-mod-collecting"](toggle);
  assert.equal(document.querySelectorAll(".home-mod-muted").length, 2);
  vm.runInContext("paintHomeStatistics", ctx)(p, { background:true });
  assert.equal(document.querySelectorAll(".home-mod-muted").length, 2);
  assert.equal(document.querySelector('[data-act="home-mod-collecting"]').getAttribute("aria-expanded"), "true");

  // Switching period resets showCollecting to false
  ctx.ACT["home-stat-period"](document.querySelector('[data-act="home-stat-period"][data-period="30"]'));
  assert.equal(document.querySelectorAll(".home-mod-muted").length, 0);
  assert.equal(document.querySelector('[data-act="home-mod-collecting"]').getAttribute("aria-expanded"), "false");

  // Re-open, then switching role tab resets showCollecting to false
  ctx.ACT["home-mod-collecting"](document.querySelector('[data-act="home-mod-collecting"]'));
  assert.equal(document.querySelectorAll(".home-mod-muted").length, 2);
  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="Review"]'));
  assert.equal(document.querySelectorAll(".home-mod-muted").length, 0);
  assert.equal(document.querySelector('[data-act="home-mod-collecting"]').getAttribute("aria-expanded"), "false");

  // Role with ranked.length === 0 shows collecting rows immediately with no toggle button
  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="Design"]'));
  assert.equal(document.querySelector('[data-act="home-mod-collecting"]'), null, "no toggle button when ranked.length === 0");
  assert.ok(document.querySelector(".home-collecting-head"), "collecting header shown immediately when ranked.length === 0");
  assert.equal(document.querySelectorAll(".home-mod-muted").length, 1);
  assert.match(document.querySelector(".home-mod-muted .home-mod-model").textContent, /design-only-col/);
});

test("Route badges render from r.route even when r.pinned differs, and roleHint never falsely blames AutoCopilot", () => {
  const now = Date.now();
  const p = { id:"p8", rev:"r1", lines:[makeLine("task-1", "Task 1")], landed:[], backlog:[], files:[], notes:[], pictures:[] };
  const { ctx, document } = makeEnv(p);
  const period = makePeriod(now);
  period.modelsByRole["All roles"] = [
    // route="workflow" even though pinned=false (e.g. older pin changed in Settings)
    { key:"r-wf", model:"m-workflow", pinned:false, route:"workflow", runs:10, scored:6, ranked:true, score:92, rating:4.7, readyRate:88, passRate:95 },
    // route="autopilot" even though pinned=true (now pinned in Settings, historically AutoCopilot)
    { key:"r-ap", model:"m-autopilot", pinned:true, route:"autopilot", runs:12, scored:7, ranked:true, score:90, rating:4.6, readyRate:85, passRate:92 },
    // route="mixed" even though pinned=false
    { key:"r-mx", model:"m-mixed", pinned:false, route:"mixed", runs:15, scored:8, ranked:true, score:88, rating:4.5, readyRate:80, passRate:90 },
    // route="manual" even though pinned=true
    { key:"r-mn", model:"m-manual", pinned:true, route:"manual", runs:9, scored:5, ranked:true, score:85, rating:4.4, readyRate:75, passRate:88 },
    // legacy fixture with no r.route falls back to r.pinned
    { key:"r-fb-pin", model:"m-fallback-pin", pinned:true, runs:8, scored:4, ranked:true, score:83, rating:4.3, readyRate:72, passRate:85 },
    { key:"r-fb-auto", model:"m-fallback-auto", pinned:false, runs:7, scored:4, ranked:true, score:81, rating:4.2, readyRate:70, passRate:84 },
  ];
  period.modelsByRole.Coding = period.modelsByRole["All roles"].slice(0, 2);
  period.modelsByRole.Review = [
    { key:"rev-mn", model:"rev-manual", pinned:true, route:"manual", runs:5, scored:4, ranked:true, score:91, reviewChecks:5, issuesCaught:4, fixRate:80 },
    { key:"rev-mx", model:"rev-mixed", pinned:false, route:"mixed", runs:4, scored:3, ranked:true, score:87, reviewChecks:4, issuesCaught:2, fixRate:50 },
  ];
  seedStats(ctx, p, {
    visits:{},
    configuredRoles:{ Coding:["m-autopilot"], Review:["rev-manual"] },
    periods:{ 7:period },
  });

  const badges = () => Object.fromEntries(
    [...document.querySelectorAll(".home-mod-table tbody tr")].map(tr => [
      tr.querySelector(".home-mod-model").textContent,
      { text:tr.querySelector(".home-mod-route").textContent, cls:tr.querySelector(".home-mod-route").className },
    ])
  );

  assert.deepEqual(badges(), {
    "m-workflow": { text:"Workflow role", cls:"home-mod-route is-pin" },
    "m-autopilot": { text:"AutoCopilot", cls:"home-mod-route" },
    "m-mixed": { text:"Workflow + AutoCopilot", cls:"home-mod-route is-pin" },
    "m-manual": { text:"Manual", cls:"home-mod-route is-manual" },
    "m-fallback-pin": { text:"Workflow role", cls:"home-mod-route is-pin" },
    "m-fallback-auto": { text:"AutoCopilot", cls:"home-mod-route" },
  });

  // Check roleHint copy across All roles, Coding, Review (with pins) and Writing (no pins)
  const hint = () => document.querySelector(".home-role-hint").textContent;
  assert.doesNotMatch(hint(), /other rows were assigned by AutoCopilot/i);
  assert.match(hint(), /Settings currently pin .* to workflow roles; row badges show how each model's runs were actually routed\./);

  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="Coding"]'));
  assert.doesNotMatch(hint(), /other rows were assigned by AutoCopilot/i);
  assert.match(hint(), /Workflow role Coding currently pins m-autopilot; row badges show how each model's runs were actually routed\./);

  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="Review"]'));
  assert.doesNotMatch(hint(), /other reviewers were assigned by AutoCopilot/i);
  assert.match(hint(), /Workflow role Review pins rev-manual\. Badges show each model's actual run routing; columns show Checks, P0\/P1 caught, and Auto-fixed rate\./);
  assert.deepEqual(badges(), {
    "rev-manual": { text:"Manual", cls:"home-mod-route is-manual" },
    "rev-mixed": { text:"Workflow + AutoCopilot", cls:"home-mod-route is-pin" },
  });

  ctx.ACT["home-mod-role"](document.querySelector('[data-act="home-mod-role"][data-val="Writing"]'));
  assert.match(hint(), /No model pinned for Writing; row badges show how each model's runs were actually routed\./);
});
