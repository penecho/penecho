"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

// The Project Home is the page we designed: Recent work, Works by day, Topics and All lines. A slide deck in the
// folder is work like any other, so its preview, Open slides button and Sources list are never drawn there
// (PE-642 did the same for Cloud's Project Home).
const read = name => require("../helpers/source.js").page(`${name}.js`);

function homeContext(project) {
  const { document, window } = parseHTML('<html><body><div id="view"></div></body></html>');
  const S = { cur:project.id, route:{ view:"home" }, data:{ [project.id]:project }, tokenPeriod:"week", projects:[], docs:{}, comp:{}, topicsNew:{} };
  const ctx = {
    window, document, console, Math, Number, String, Array, Object, Set, Map, JSON, Promise, RegExp, Intl, Error, Date, URL, URLSearchParams, encodeURIComponent,
    CSS:{ escape:s => String(s).replace(/[^a-zA-Z0-9_-]/g, "\\$&") },
    HOSTED:false, EMBED:null, ACT:{}, SEND:{}, Pano:{}, S,
    localStorage:{ getItem:() => null, setItem() {} },
    addEventListener() {}, setTimeout:fn => { fn(); return 1; }, clearTimeout() {}, requestAnimationFrame() {},
    $:(s, r = document) => r.querySelector(s), $$:(s, r = document) => [...r.querySelectorAll(s)],
    esc:v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c])),
    ic:(name = "", size = 16) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    FILE_ICON:name => /\.(png|jpe?g|gif|webp|svg|heic)$/i.test(name) ? "image" : /\.(pptx?|key)$/i.test(name) ? "slides" : /\.(md|txt|docx?|pdf)$/i.test(name) ? "doc" : "file",
    av:id => `<span class="av">${id}</span>`,
    project:() => project,
    allLines:p => [...p.lines, ...p.landed, ...p.backlog],
    lineById:(p, id) => [...p.lines, ...p.landed, ...p.backlog].find(l => l.id === id) || null,
    viewHere:() => true, homeChoice:() => ({}), setHomeChoice() {}, topicsGrew:() => false,
    LINE_STATUS:require("../../packages/shared/line-status.js"),
    WORK_PRICING:require("../../packages/shared/work-pricing.js"), WORK_TIMES:require("../../packages/shared/work-times.js"),
    api:async () => ({ daily:[] }), fvBackTo() {}, fvPendingTry() {}, refreshAfterChange() {}, lnMark:() => "",
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const name of ["state", "stats", "desk", "pages"]) vm.runInContext(read(name), ctx);
  return ctx;
}

const line = (id, title, labels = ["Work"]) => ({ id, slug:id, title, labels, status:"done", updatedAt:1, stations:[], ask:{ text:"", files:[], later:[] }, result:{ text:"", files:[] } });
const project = (extra = {}) => ({
  id:"proj-deck", name:"Quick Lines", quickLines:true, projectTopics:false, code:"", archived:false,
  lines:[], landed:[], backlog:[], files:[], notes:[], pictures:[], vault:{ path:"/tmp/quick-lines" }, tokens:null, ...extra,
});

test("Project Home never draws a slide preview, Open slides or a Sources list, even when the folder holds a deck", () => {
  const p = project({
    lines:[line("ppt-line", "健康通PPT模板改版", ["Slides"]), line("other-line", "A normal line")],
    files:[
      { path:"files/ppt-line/【发送版】For+辉瑞-健康通数据及案例介绍V1-261204.pptx", mtime:2, size:2048 },
      { path:"files/ppt-line/jkt-data.slide-01.html", mtime:1, size:1024 },
    ],
  });
  const ctx = homeContext(p);
  // A deck in a mixed project used to turn the whole Project Home into a deck page. The renderer must not ask for
  // a slide section whatever the folder holds.
  ctx.deckHeroHTML = () => "DECK-PREVIEW-MARKER";
  const html = vm.runInContext("homeHTML", ctx)(p);
  assert.doesNotMatch(html, /DECK-PREVIEW-MARKER|deckHero|deck-hero|dh-slide|Open slides/);
  assert.doesNotMatch(html, /<h3>Sources/);
  assert.doesNotMatch(html, /id="hmAnswers"|class="home-answers"|<h2>Needs you<\/h2>/, "Home overview omits #hmAnswers / Needs you");
  assert.match(html, /id="pano"/, "the designed home shows All lines");
  assert.match(html, /<h2>Recent tasks<\/h2>[\s\S]*aria-label="Statistics"[\s\S]*id="pano"/, "the Home overview sits before All tasks");
});

test("Project Home overview renders Recent tasks and Statistics, omits #hmAnswers / Needs you, and preserves #pano", () => {
  const waitingLine = {
    ...line("wait-line", "Waiting on reply"),
    status:"waiting",
    asking:{ kind:"question", text:"Which option should we pick?" },
    questions:[{ id:"q1", text:"Which option should we pick?", options:["A", "B"] }],
    stations:[{ id:"work-1", kind:"work", state:"wait", out:"Which option should we pick?", questions:[{ id:"q1", text:"Which option should we pick?", options:["A", "B"] }] }],
  };
  const p = project({
    quickLines:false,
    lines:[waitingLine, line("done-line", "Finished task")],
  });
  const ctx = homeContext(p);
  const html = vm.runInContext("homeHTML", ctx)(p);
  assert.match(html, /id="hmRecent"/);
  assert.match(html, /<h2>Recent tasks<\/h2>/);
  assert.doesNotMatch(html, /id="hmAnswers"/, "Home overview removes #hmAnswers");
  assert.doesNotMatch(html, /class="home-answers"|<h2>Needs you<\/h2>/, "Home overview removes Needs you section");
  assert.match(html, /id="hmStatistics"/);
  assert.match(html, /aria-label="Statistics"/);
  assert.match(html, /id="pano"/, "All tasks (#pano) stays intact");

  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  const overview = document.querySelector(".home-overview");
  assert.ok(overview, ".home-overview exists");
  assert.deepEqual([...overview.children].map(el => el.id), ["hmRecent", "hmStatistics"]);
});

test("a project that holds only a deck shows its line in All lines, not a slide section or a folder of files", () => {
  const p = project({
    lines:[line("ppt-line", "Quarterly deck", ["Slides"])],
    files:[
      { path:"files/ppt-line/quarterly.pptx", mtime:2, size:2048 },
      { path:"files/ppt-line/slide-01.html", mtime:1, size:1024 },
    ],
  });
  const ctx = homeContext(p);
  ctx.deckHeroHTML = () => "DECK-PREVIEW-MARKER";
  const html = vm.runInContext("homeHTML", ctx)(p);
  assert.doesNotMatch(html, /DECK-PREVIEW-MARKER|deckHero|deck-hero|Open slides/);
  assert.match(html, /id="pano"/);
  assert.doesNotMatch(html, /id="homeBelow"/);
});

test("a folder of files with no Lines keeps them in Canvases & files, not on the Home", () => {
  const p = project({
    files:[
      { path:"files/old/quarterly.pptx", mtime:3, size:2048 },
      { path:"files/old/data.csv", mtime:2, size:1024 },
      { path:"files/old/picture.png", mtime:1, size:1024 },
    ],
  });
  const ctx = homeContext(p);
  const html = vm.runInContext("homeHTML", ctx)(p);
  assert.doesNotMatch(html, /class="file-card/, "standalone files get no cards");
  assert.doesNotMatch(html, /<img /, "and no image previews");
  assert.doesNotMatch(html, /quarterly\.pptx|data\.csv|picture\.png/, "and are not named on the Home");
});

test("notes and Canvases still fill the Home shelf", () => {
  const p = project({
    notes:[{ path:"topics/note.md", title:"A note", excerpt:"Some words", mtime:2 }],
    pictures:[{ source:"files/draw/canvas.penecho.json", path:"files/draw/canvas.png", title:"A drawing", hasPicture:true, mtime:3 }],
  });
  const ctx = homeContext(p);
  const html = vm.runInContext("homeHTML", ctx)(p);
  assert.equal((html.match(/class="file-card/g) || []).length, 2);
  assert.match(html, /A note/);
  assert.match(html, /A drawing/);
});

test("Project Home omits leftover Autopilot and Token savings secondary details even when PENECHO_SHOW_COST is enabled", () => {
  const now = Date.now();
  const p = project({
    quickLines:false,
    lines:[line("one", "Task one")],
    tokens:{
      measuredWorks:2,
      records:[{ workId:"one/work-1" }],
      starts:[{
        at:now, status:"compared", difference:1200, taskEstimate:1200, baseline:2000,
        cost:{ fresh:{ tokensIn:800, cost:800 }, resumed:{ tokensIn:2000, cost:2000 }, tokensPercent:60, costPercent:60 },
      }],
      daily:[], inputTokens:800, outputTokens:200, cacheReadInputTokens:0,
    },
  });
  const apiCalls = [];
  const ctx = homeContext(p);
  ctx.PENECHO_SHOW_COST = true;
  ctx.api = async url => { apiCalls.push(url); return { daily:[] }; };

  const html = vm.runInContext("homeHTML", ctx)(p);
  assert.doesNotMatch(html, /id="hmAutopilotDetails"|id="hmAutopilot"|id="hmTokenDetails"|id="hmTokens"|class="home-secondary"/);
  assert.doesNotMatch(html, /<summary>(?:Autopilot|Token savings)<\/summary>/);

  ctx.document.querySelector("#view").innerHTML = html;
  vm.runInContext("refreshDesk", ctx)();

  for (const sel of ["#hmAutopilotDetails", "#hmAutopilot", "#hmTokenDetails", "#hmTokens", ".home-secondary"]) {
    assert.equal(ctx.document.querySelector(sel), null, `${sel} must not render on Project Home`);
  }
  assert.equal(apiCalls.some(url => String(url).includes("autopilot-summary")), false, "Home does not fetch /autopilot-summary");

  for (const sel of ["#agentsHint", "#hmPersonal", "#hmRoutines", ".home-overview", "#hmRecent", "#hmStatistics", "#lineWarnings", "#cloudConflicts", "#hmNeeds", "#hmWeek", "#pano", "#planTray"]) {
    assert.ok(ctx.document.querySelector(sel), `${sel} remains intact on Project Home`);
  }
  const deskCss = require("../helpers/source.js").source("apps/web/lines/desk.css");
  assert.doesNotMatch(deskCss, /\.home-secondary\b/, "unused .home-secondary CSS is removed from desk.css");
});
