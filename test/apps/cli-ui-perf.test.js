require("../helpers/safety.js");
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const { parseHTML } = require("../helpers/dom.js");
const source = require("../helpers/source.js").page;
const noop = () => {};
function harness() {
  const { document, window } = parseHTML('<html><body><div id="projbar"></div><div id="view"><div id="flBody"></div></div><div id="planTray"></div></body></html>');
  const $ = (sel, root = document) => root.querySelector(sel);
  const storage = { getItem:()=>null, setItem:noop, removeItem:noop };
  const calls = [], errors = [], requests = [];
  const ctx = vm.createContext({
    window, document, $, $$:(sel, root = document) => [...root.querySelectorAll(sel)],
    navigator:{platform:"MacIntel"}, location:{hash:""}, localStorage:storage, sessionStorage:storage,
    setTimeout, clearTimeout, AbortController, performance, addEventListener:noop, requestAnimationFrame:fn=>fn(),
    matchMedia:()=>({matches:false}), innerWidth:1280, innerHeight:800, CSS:{escape:String},
    ACT:{}, SEND:{}, ICONS:{}, HOSTED:null, EMBED:null, LINE_STATUS:require("../../packages/shared/line-status.js"),
    navigationTransition:0, zoomEnds:0, saveOpenEdit:()=>true, captureProjectPosition:noop,
    rememberProjectRoute:noop, lastProjectRoute:()=>({view:"home"}), projectPosition:noop,
    projectLineFilter:noop, restoreProjectPosition:noop, boxUrls:noop, poll:noop, holdFor:()=>new Promise(noop),
    toast:e=>errors.push(e), ic:()=>"", esc:String, projectsToggleHTML:()=>"", isFilesView:v=>["files","canvases"].includes(v),
  });
  const run = code => vm.runInContext(code, ctx);
  run(source("state"));
  run(source("pages"));
  const S = run("S");
  S.projects = ["A","B","C"].map(id=>({id,name:id,lines:[{id:"l"}],landed:[],backlog:[]}));
  S.cur = "A";
  S.data.A = S.projects[0];
  ctx.railGoing = noop;
  ctx.go = route => { S.route = route; calls.push(S.cur); };
  ctx.render = () => calls.push(S.cur);
  ctx.refreshAfterChange = ctx.render;
  ctx.api = (url, opts={}) => opts.method ? Promise.resolve() : new Promise((resolve,reject)=>requests.push({url, ...opts, resolve, reject}));
  return {run,ctx,S,$,calls,errors,requests};
}
test("visited-project-switch-no-hold", async () => {
  const {ctx,S,calls,requests} = harness();
  S.data.B = S.projects[1];
  const start = performance.now();
  const done = ctx.switchProject("B");
  const elapsed = performance.now()-start;
  assert.deepEqual(calls,["B"]);
  assert.ok(elapsed < 10, elapsed+" ms");
  assert.equal(requests.length,1);
  requests[0].resolve({same:true});
  await done;
});
test("rapid-project-switch-aborts-stale", async () => {
  const {ctx,S,calls,requests,errors} = harness();
  S.cur = null;
  S.data = {};
  ctx.adoptState = p => { S.data[p.id] = p; };
  const pending = ["A","B","C"].map(id=>ctx.switchProject(id));
  assert.equal(S.cur,"C");
  assert.deepEqual(requests.map(r=>r.signal.aborted),[true,true,false]);
  calls.length = 0;
  requests[0].reject(Object.assign(new Error("stopped"),{name:"AbortError"}));
  requests[1].resolve({id:"B"});
  requests[2].resolve({id:"C"});
  await Promise.all(pending);
  assert.deepEqual(Object.keys(S.data),["C"]);
  assert.deepEqual(calls,["C"]);
  assert.deepEqual(errors,[]);
  assert.equal(S.error,undefined);
});
function shelf() {
  const h = harness();
  h.run(source("files"));
  Object.assign(h.ctx, { can:()=>true, flPreviewMount:noop, flPreviewSchedule:noop, flFilesMount:noop });
  h.run("flSignedCardHTML = (model, item) => '<div class=fl-card>'+item.key+'</div>'");
  h.$("#view").scrollTop = 372;
  h.run("flSelected().add('kept')");
  return h;
}
test("shelf-coalescing-no-duplicates", async () => {
  const {run,requests,$,S,ctx} = shelf(), p = S.data.A;
  const first = ctx.flLoadShelf(p);
  for (const rev of ["1","2","3"]) ctx.flOnShelfRevChange(p,p.shelfRev=rev);
  assert.equal(requests.length,1);
  assert.ok(run("FL_SHELF.inflight.get('A\\0'+flShelfQueryKey(flShelfQuery(project()))).pendingRefresh"));
  requests[0].resolve({items:[]});
  await first;
  assert.equal(requests.length,1);
  await new Promise(resolve=>setTimeout(resolve,280));
  assert.equal(requests.length,2);
  requests[1].resolve({items:[{key:"kept"}]});
  await run("[...FL_SHELF.inflight.values()][0].promise");
  assert.equal(run("flSelected().has('kept')"),true);
  assert.equal($("#view").scrollTop,372);
  assert.equal(run("FL_SHELF.inflight.size"),0);
  assert.match($("#flBody").textContent,/1 selected/);
});
test("warming-shelf-reloads-cleanup", async () => {
  const {run,ctx,S,requests} = shelf(), p=S.data.A;
  const first = ctx.flLoadShelf(p);
  requests[0].resolve({items:[{key:"pending"}],warming:true});
  await first;
  run("flState().filter='unused'");
  const next = ctx.flLoadShelf(p);
  assert.match(requests[1].url,/filter=unused/);
  assert.equal(ctx.flShelfDisplay(p),null);
  requests[1].resolve({items:[]});
  await next;
  run("flState().filter=''; flState().usage='review'");
  const review = ctx.flLoadShelf(p);
  assert.doesNotMatch(requests[2].url,/filter=unused/);
  requests[2].resolve({items:[{key:"archived",usage:"archived"}]});
  await review;
  assert.equal(ctx.flShelfDisplay(p).items[0].usage,"archived");
});
test("railSignature-memoized", () => {
  const {ctx,S} = harness(), p=S.data.A;
  let reads=0;
  p.lines = Array.from({length:1500},(_,id)=>({id,get title(){reads++;return "L";}}));
  const first = ctx.railSignature(), count=reads;
  assert.ok(count>=1500);
  assert.equal(ctx.railSignature(),first);
  assert.equal(reads,count);
  S.route={view:"stats"};
  assert.equal(ctx.railSignature(),first);
  ctx.bumpRailMeta();
  const second=ctx.railSignature();
  assert.notEqual(second,first);
  p.lines = [...p.lines,{id:"new"}];
  assert.notEqual(ctx.railSignature(),second);
});
test("projbar-inplace-tab-toggle", () => {
  const {ctx,S,$} = harness();
  let translations=0, layouts=0;
  ctx.linesIsZh=()=>true;
  ctx.linesTranslateTree=()=>translations++;
  ctx.renderProjbar();
  const nav=$(".subnav");
  Object.defineProperty(nav,"scrollWidth",{get(){layouts++;return 1;}});
  for (const view of ["topics","stats"]) {
    S.route={view};
    ctx.renderProjbar();
    assert.equal($(".subnav")===nav,true);
    assert.equal($(".subnav .on").dataset.view,view);
    assert.equal($(".subnav [aria-current=page]").dataset.view,view);
  }
  assert.equal(translations,1);
  assert.equal(layouts,0);
  S.route={view:"vault"};
  ctx.renderProjbar();
  assert.ok($(".subnav-more.on"));
  S.data.A.projectTopics=false;
  S.route={view:"home"};
  ctx.renderProjbar();
  assert.equal($('[data-view="topics"]'),null);
});
test("the open Task's browser button is the last thing in the top bar, right of Share", () => {
  const {ctx,S,$} = harness(), p=S.data.A;
  p.lines=[{id:"one"},{id:"two"}];
  ctx.lineById=(project,id)=>project.lines.find(l=>l.id===id)||null;
  ctx.lineBrowserHeadHTML=(project,l)=>S.route.view==="line"?`<button data-act="browser-open" data-conv="${l.id}"></button>`:"";
  S.route={view:"home"};
  ctx.renderProjbar();
  const nav=$(".subnav"), right=$(".bar-right");
  assert.equal(right.lastElementChild.id,"barBrowser");
  assert.ok(right.lastElementChild.previousElementSibling.classList.contains("bar-share"));
  assert.equal($("#barBrowser").innerHTML,"","no button away from a Task");
  for (const id of ["one","two"]) {
    S.route={view:"line",line:id};
    ctx.renderProjbar();
    assert.equal($("#barBrowser button").dataset.conv,id,"the button belongs to the Task on screen");
  }
  assert.equal($(".subnav")===nav,true,"the bar itself is not redrawn for it");
  S.route={view:"home"};
  ctx.renderProjbar();
  assert.equal($("#barBrowser").innerHTML,"");
  // Pages without the project's tabs have no slot.
  S.newPage=true;
  ctx.renderProjbar();
  assert.equal(ctx.paintBarBrowser(),false);
  assert.equal($("#barBrowser"),null);
});
test("tabs that no longer fit beside the browser button go under More", () => {
  const {ctx,S,$} = harness();
  S.data.A.lines=[{id:"one"}];
  ctx.lineById=(project,id)=>project.lines.find(l=>l.id===id)||null;
  ctx.lineBrowserHeadHTML=()=>S.route.view==="line"?'<button data-act="browser-open"></button>':"";
  S.route={view:"home"};
  ctx.renderProjbar();
  const nav=$(".subnav");
  Object.defineProperty(nav,"scrollWidth",{get:()=>2});
  Object.defineProperty(nav,"clientWidth",{get:()=>0});
  S.route={view:"line",line:"one"};
  ctx.renderProjbar();
  assert.equal($(".subnav")===nav,false,"the bar is fitted again");
  assert.ok($("#barBrowser button"));
});
test("zh-render-scoped-to-view", () => {
  const {run,ctx} = harness(), seen=[];
  const main=source("main");
  Object.assign(ctx,{embedRailOnly:()=>false,settingsUp:()=>false,dropSettingsModal:noop,
    renderPage:noop,routeToHash:()=>"",linesIsZh:()=>true,linesTranslatePage:()=>seen.push("app"),
    linesTranslateTree:el=>seen.push(el.id),linesTranslateTitle:()=>"项目"});
  run(main.slice(main.indexOf("let viewShows"),main.indexOf("function renderPage(")));
  ctx.render();
  assert.deepEqual(seen,["view","planTray"]);
  assert.equal(ctx.document.title,"项目");
});
test("statistics-coalesces-across-revisions-and-rejects-stale-data", async () => {
  const {ctx,run,S,requests} = harness();
  ctx.WORK_PRICING = require("../../packages/shared/work-pricing.js");
  ctx.WORK_TIMES = require("../../packages/shared/work-times.js");
  run(source("stats"));
  const {loadServerStats, SERVER_STATS, statsExperienceLookup} = ctx.window;
  const p = S.data.A;
  p.rev = "one";
  const first = loadServerStats(p);
  p.rev = "two";
  const second = loadServerStats(p);
  assert.equal(requests.length,1);
  requests[0].resolve({totals:{works:1}});
  await first;
  assert.equal(SERVER_STATS.last.has("A"),false);
  assert.equal(requests.length,2);
  requests[1].resolve({totals:{works:2},agentModels:[{model:"m",effort:"high",experience:{n:5}}]});
  await second;
  assert.equal(SERVER_STATS.last.get("A").totals.works,2);
  assert.equal(statsExperienceLookup(p)("m","high").n,5);
  assert.equal(requests.length,2);
});
test("home-markup-and-token-caches-follow-ui-and-day", () => {
  const {ctx,run,S} = harness(), desk=source("desk");
  ctx.homeChoice=()=>({});
  let painted=0;
  run(desk.slice(desk.indexOf("const HOME_STAT_PERIODS"),desk.indexOf("function paintHomeStatistics(")));
  ctx.homeWorkflowHelpHTML=()=>"";
  ctx.homeModelsHTML=()=>String(++painted);
  const data={periods:{7:{}}}, p=S.data.A;
  const paint=()=>ctx.homeStatisticsHTML(p,{data,now:1000});
  assert.equal(paint(),paint());
  run("homeUiState(project()).openJobs.add('changed')");
  paint();
  assert.equal(painted,2);
  run(desk.slice(desk.indexOf("const periodSince ="),desk.indexOf("\n",desk.indexOf("const periodSince ="))));
  run(desk.slice(desk.indexOf("function tokenCostTotals("),desk.indexOf("const TOKEN_BARS")));
  p.tokens={starts:[{at:100}]};
  const tokens=ctx.tokenPeriodData(p,"today",1000);
  assert.ok(ctx.tokenPeriodData(p,"today",1001)===tokens);
  assert.equal(ctx.tokenPeriodData(p,"today",86400001).tasks,0);
});
test("panorama-counts-reuse-and-invalidate", () => {
  const {ctx,run,S,$}=harness(), pano=source("panorama");
  $("#view").innerHTML='<div id="panoSum"></div><div id="panoStart"></div>';
  const p=S.data.A;
  let reads=0;
  p.lines=[{id:"l",stations:[]}];
  Object.assign(ctx,{mapFilter:()=>"", MAP_FILTERS:{done:()=>{reads++;return false;}},newLineOn:noop,drawLineOn:noop,syncOn:noop,trackHTML:noop});
  run(pano.slice(pano.indexOf("const Pano ="),pano.indexOf("  tabs(p, folders, tab)"))+"};");
  const paint=()=>run("Pano.el=$('#view'); Pano.summary(project()); Pano.start(project(),false);");
  paint();
  const count=reads;
  assert.ok(count>0);
  paint();
  assert.equal(reads,count);
  ctx.bumpRailMeta();
  paint();
  assert.ok(reads>count);
});
function navigationHarness() {
  const h=harness(), {ctx,run,S}=h, main=source("main");
  Object.assign(ctx,{embedKeeps:()=>true,embedRailOnly:()=>false,settingsUp:()=>false,
    dropSettingsModal:noop,unmountLine:noop,SHEET:null,Pano:{},endFlight:noop,closeMenu:noop,
    syncHash:noop,routeToHash:r=>r.view,embedShown:noop,hideStopCard:noop,homeShape:()=>"map",
    afterRender:noop,refreshChrome:noop,FULLSCREEN:new Set(),homeTop:{},outsideShown:{},
    readLineFiles:noop, VIEWS:{home:p=>p.name,line:(p,r)=>"Line "+r.line,topics:()=>"Cached topics"}});
  run(main.slice(main.indexOf("let lastFrom"),main.indexOf("ACT['doc-back']")));
  run(main.slice(main.indexOf("let viewShows"),main.indexOf("let filesSoon")));
  run(main.slice(main.indexOf("function outlineHTML("),main.indexOf("function afterRender(")));
  ctx.adoptState = p => { S.data[p.id]=p; };
  return h;
}
test("R1: cold project state renders the line selected while loading", async () => {
  const {ctx,S,requests,$}=navigationHarness();
  const done=ctx.switchProject("B");
  assert.ok($("#view .is-outline"));
  ctx.go({view:"line",line:"l"});
  requests[0].resolve({...S.projects[1],partial:"light",openLines:["l"],parts:[],everyLine:true});
  await done;
  assert.equal(S.route.line,"l");
  assert.equal($("#view .is-outline"),null);
  assert.equal($("#view").textContent,"Line l");
});
test("R5: changed warm state refreshes the newly selected tab", async () => {
  const {ctx,S,requests,$,calls}=navigationHarness();
  S.data.B={...S.projects[1],name:"Old",partial:"light",openLines:[],parts:["files"]};
  ctx.refreshAfterChange=()=>calls.push([S.route.view,S.data.B.name]);
  await ctx.switchProject("B");
  assert.equal($("#view").textContent,"Old");
  ctx.go({view:"topics"});
  assert.equal($("#view").textContent,"Cached topics");
  requests[0].resolve({...S.data.B,name:"New"});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,[["topics","New"]]);
});
test("R6: failed cold load after Back releases the loading guard for Forward", async () => {
  const {ctx,S,requests,$,errors}=navigationHarness();
  const done=ctx.switchProject("B");
  // History changes the current project without starting another switchProject.
  S.cur="A";
  ctx.render();
  requests[0].reject(new Error("Offline"));
  await done;
  assert.deepEqual(errors,[]);
  assert.equal($("#view").textContent,"A");
  assert.equal(S.loadingProject,null);
  S.data.B={...S.projects[1],partial:"light",openLines:[],parts:[]};
  S.cur="B";
  ctx.render();
  assert.equal($("#view").textContent,"B");
});
test("stale switch cleanup cannot clear a newer load of the same project", async () => {
  const {ctx,S,requests,$}=navigationHarness();
  const first=ctx.switchProject("B"), next=ctx.switchProject("B");
  assert.ok(requests[0].signal.aborted);
  requests[0].reject(new Error("Stale"));
  await first;
  assert.equal(S.loadingProject,"B");
  assert.ok($("#view .is-outline"));
  requests[1].resolve({...S.projects[1],partial:"light",openLines:[],parts:[]});
  await next;
  assert.equal($("#view").textContent,"B");
});
test("project-shell-and-cached-tab-render-before-state", async () => {
  const {ctx,S,requests,$}=navigationHarness();
  const done=ctx.switchProject("B");
  assert.ok($("#view .is-outline"));
  requests[0].resolve({...S.projects[1],partial:"light",openLines:[],parts:[]});
  await done;
  assert.equal($("#view").textContent,"B");
  ctx.go({view:"topics"});
  assert.equal($("#view").textContent,"Cached topics");
  assert.equal(requests.length,2);
  $("#view").scrollTop=153;
  requests[1].resolve({...S.data.B,parts:["files"]});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal($("#view").scrollTop,153);
});
test("slow-shelf-request-gets-one-trailing-read-and-404-fallback", async () => {
  const {ctx,S,requests,run}=shelf(), p=S.data.A;
  const first=ctx.flLoadShelf(p);
  ctx.flOnShelfRevChange(p,"new");
  await new Promise(resolve=>setTimeout(resolve,275));
  assert.equal(requests.length,1);
  requests[0].resolve({items:[]});
  await first;
  assert.equal(requests.length,2);
  const pending=run("[...FL_SHELF.inflight.values()][0].promise");
  const parts=[];
  ctx.readNeeds=async (_,needs)=>{parts.push(...needs.parts);};
  requests[1].reject(Object.assign(new Error("missing"),{status:404}));
  await pending;
  assert.deepEqual(parts,["files"]);
  assert.equal(S.noShelfApi,true);
  assert.equal(ctx.flLoadShelf(p),null);
});
test("projbar-folds-on-resize-and-keeps-hidden-topics-out-of-more", () => {
  const {ctx,S,$}=harness();
  S.data.A.projectTopics=false;
  const select=ctx.$;
  let narrow=true;
  ctx.$=(selector,root)=>{
    const el=select(selector,root);
    if (el && selector===".subnav") {
      Object.defineProperty(el,"scrollWidth",{configurable:true,value:narrow?500:0});
      Object.defineProperty(el,"clientWidth",{configurable:true,value:250});
    }
    return el;
  };
  ctx.renderProjbar();
  assert.ok(S.statsInMore && S.docsInMore && S.orchInMore && S.navFold===2);
  assert.equal(ctx.moreViewGroups().flat().some(([k])=>k==="topics"),false);
  narrow=false;
  const main=source("main"), start=main.indexOf("      const bar = $('#projbar');",main.indexOf("let projbarResizeTimer"));
  vm.runInContext(main.slice(start,main.indexOf("    }, 150);",start)),ctx);
  assert.ok($('.subnav [data-view="stats"]'));
  assert.equal($('.subnav [data-view="topics"]'),null);
});

test("Chinese tab revisits reuse pattern matching but keep whitespace and language changes", () => {
  const { document, window } = parseHTML("<html><body></body></html>");
  let lang = "zh";
  const ctx = vm.createContext({ document, window, localStorage:{ getItem:()=>lang, setItem:(_,v)=>{lang=v;} } });
  vm.runInContext(source("i18n"), ctx);
  vm.runInContext("var scans=0, testPattern=RegExp.prototype.test; RegExp.prototype.test=function(s){scans++; return testPattern.call(this,s)}", ctx);
  const text = "A project's report 2056.txt";
  assert.equal(ctx.linesT(text), text);
  const first = ctx.scans;
  assert.equal(ctx.linesT("  "+text+" "), "  "+text+" ");
  assert.ok(first > 10 && ctx.scans - first < 5);
  assert.notEqual(ctx.linesT("Home"), "Home");
  ctx.linesSetLang("en");
  assert.equal(ctx.linesT("Home"), "Home");
});

test("returning to Files rechecks once when a watcher reports after the immediate poll", async () => {
  const { ctx, S, run, requests, $ } = shelf(), p = S.data.A;
  const first = ctx.flLoadShelf(p);
  requests[0].resolve({ items:[{ key:"kept" }] });
  await first;
  ctx.flResumeShelf();
  ctx.flResumeShelf();
  await new Promise(resolve => setTimeout(resolve, 290));
  assert.equal(requests.length, 2);
  requests[1].resolve({ shelfRev:"updated", items:[{ key:"kept" }, { key:"new" }] });
  await run("[...FL_SHELF.inflight.values()][0].promise");
  assert.equal(run("flShelfExact(project()).items.length"), 2);
  assert.equal(run("flSelected().has('kept')"), true);
  assert.equal($("#view").scrollTop, 372);
});

test("a scoped Chinese render drains its own mutations and preserves translations elsewhere", async () => {
  const { window, document } = parseHTML('<html><body><div id="view"></div><aside></aside></body></html>');
  const ctx = vm.createContext({ document, window, MutationObserver:window.MutationObserver, queueMicrotask,
    localStorage:{ getItem:()=>"zh", setItem(){} } });
  vm.runInContext(source("i18n"), ctx);
  const view = document.querySelector("#view"), aside = document.querySelector("aside");
  const button = document.createElement("button");
  button.textContent = "Home";
  let reads = 0;
  const get = button.getAttribute.bind(button);
  button.getAttribute = key => { reads++; return get(key); };
  view.append(button);
  aside.innerHTML = "<button>Home</button>";
  ctx.linesTranslateTree(view);
  const once = reads;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(aside.textContent, ctx.linesT("Home"));
  assert.equal(button.textContent, ctx.linesT("Home"));
  assert.equal(reads, once);
  button.textContent = "Statistics";
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(button.textContent, ctx.linesT("Statistics"));
});

test("Chinese translation checks language once per synchronous tree walk", () => {
  const { window, document } = parseHTML("<html><body><main></main></body></html>");
  let reads = 0, lang = "zh";
  const ctx = vm.createContext({ document, window, localStorage:{ getItem:()=>{ reads++; return lang; } } });
  vm.runInContext(source("i18n"), ctx);
  const root = document.querySelector("main");
  root.innerHTML = "<button>Home</button>".repeat(300);
  reads = 0;
  ctx.linesTranslateTree(root);
  assert.equal(reads, 1);
  assert.equal(root.lastElementChild.textContent, ctx.linesT("Home"));
  lang = "en";
  assert.equal(ctx.linesT("Home"), "Home");
});
