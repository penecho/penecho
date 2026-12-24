require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const {parseHTML} = require("../helpers/dom.js");
const fs = require("node:fs");
const vm = require("node:vm");
const source = require("../helpers/source.js").page;
const tick = () => new Promise(resolve => setImmediate(resolve));

// A deep module lives on the drill-down page of "Server". The picker reads /code-map/tree.
const tree = {versionId:"v1",rootPageId:"root",nodes:[
  {pageId:"root",parentPageId:null,title:"Repo",entities:[{id:"ent_srv",displayName:"Server",childPageId:"pg_srv"},{id:"ent_ui",displayName:"Agent runtime"}]},
  {pageId:"pg_srv",parentPageId:"root",parentEntityId:"ent_srv",title:"Server",state:"ready",entities:[{id:"ent_run",displayName:"Agent runtime"}]}
]};

function load({impact,drawn={svg:"<svg></svg>"},zh=false}={}) {
  const {document,window} = parseHTML("<html><body></body></html>");
  const p = {id:"p",name:"Repo",codePaths:["/src"]};
  const S = {cur:"p",projects:[p],route:{view:"home"}};
  const requests = [];
  window.CodeMapUI = {
    registerToolbarHook(){},isEligible:()=>true,getState:()=>({tree,selectedEntityId:null}),
    renderMiniMap:async (...args)=>{ requests.push("mini"); return drawn; },
    setImpactOrigin(...args){ requests.push(["origin",...args]); },
    navigateTo(...args){ requests.push(["navigate",...args]); }
  };
  window.CodeMapBoard = {decorate(svg,opts){ requests.push(["decorate",Object.keys(opts.boxes || {})]); svg.onSelect = opts.onSelect; }};
  const ctx = vm.createContext({window,document,S,HOSTED:false,console,setTimeout,clearTimeout,URLSearchParams,innerWidth:1200,innerHeight:800,
    localStorage:{getItem:()=>zh?"zh":null},SEND:{home(){}},sendMappedHome(){},project:()=>p,pathFor:id=>"/projects/"+id,
    isSaving:()=>false,rememberBoxes(){},comp:()=>null,
    api:async url=>{ requests.push(url); if (url.includes("/impact?")) return typeof impact==="function" ? impact(url) : impact; throw new Error("unexpected "+url); }});
  vm.runInContext(source("core").split("\n").find(l=>l.startsWith("const esc ="))+"\n"+source("i18n")+"\n"+source("code-map-impact"),ctx);
  return {ctx,document,window,p,requests,ui:window.CodeMapImpact};
}

test("the module picker names each chosen module with its page path",async()=>{
  const {ctx,document,ui,p} = load();
  document.body.innerHTML = '<form class="composer" data-on="home"><div class="cmp-bar"></div></form>';
  const c = {flags:{mapTargets:["ent_run","ent_ui","ent_srv"],mapProject:"p"}};
  ctx.S.route = {view:"newline",mapTargets:c.flags.mapTargets};
  ui.mountPicker(document.querySelector("form"),{projectId:"p",view:"home",project:p,composer:c});
  await tick();
  const chips = [...document.querySelectorAll(".cmi-chips button")];
  assert.deepEqual(chips.map(b=>b.textContent.replace(/\s*×$/,"")),["Server › Agent runtime","Agent runtime","Server"]);
  assert.match(chips[0].getAttribute("aria-label"),/Server › Agent runtime$/);
  // Two modules with the same name are told apart in search results too; the plain tree stays nested.
  document.querySelector(".cmi-search input").value = "runtime";
  document.querySelector(".cmi-search input").oninput();
  const labels = [...document.querySelectorAll(".cmi-tree label")].map(l=>l.textContent);
  assert.deepEqual(labels,["Server","Server › Agent runtime","Agent runtime"]);
});

test("Brief names targets with their page path and keeps target, actual, inferred and unattributed apart",async()=>{
  const impact = {eligible:true,mapVersionId:"v1",currentVersionId:"v1",isHistorical:false,levels:[],pageId:"root",activePageRender:null,
    targetEntities:[{id:"ent_run",displayName:"Agent runtime",pageId:"pg_srv",pagePath:["Repo","Server"]}],
    actualEntities:[{id:"ent_ui",displayName:"Agent runtime",pageId:"root",pagePath:["Repo"]}],
    liveEntities:[],outOfScopeEntities:[],revertedEntities:[],
    files:[
      {rootId:"r_1",path:"src/run.js",targeted:true,status:"planned",add:null,del:null},
      {rootId:"r_1",path:"src/ui.js",targeted:false,status:"written",add:null,del:null},
      {rootId:"r_1",path:"src/old.js",targeted:false,status:"changed",inferred:true,add:2,del:1},
      {rootId:"r_1",path:"src/other.js",targeted:false,status:"unattributed",add:null,del:null}
    ]};
  const {document,ui} = load({impact});
  document.body.innerHTML = '<section class="cmi-impact"></section>';
  const host = document.querySelector(".cmi-impact");
  ui.mountImpact(host,{projectId:"p",view:"brief",line:{id:"l1",slug:"l1",currentMapVersionId:"v1"}});
  for (let i=0;i<5 && !host.querySelector("table");i++) await tick();
  assert.match(host.querySelector(".cmi-group.targetEntities").textContent,/Target Server › Agent runtime$/);
  assert.match(host.querySelector(".cmi-group.actualEntities").textContent,/Changed Agent runtime$/);
  const rows = [...host.querySelectorAll("tbody tr")].map(tr=>[...tr.children].map(td=>td.textContent.trim()));
  assert.deepEqual(rows,[
    ["src/run.js","✓","Planned"],
    ["src/ui.js","—","Write observed, diff unknown"],
    ["src/old.js","—","Changed · Inferred +2 −1"],
    ["src/other.js","—","Unattributed"]
  ]);
});

test("the Impact map section stays hidden when there is no map or nothing on it",async()=>{
  const empty = {eligible:true,mapVersionId:"v1",currentVersionId:"v1",isHistorical:false,levels:[],pageId:"root",activePageRender:null,
    targetEntities:[],actualEntities:[],liveEntities:[],outOfScopeEntities:[],revertedEntities:[],files:[]};
  const changed = {...empty,files:[{rootId:"r_1",path:"src/run.js",targeted:false,status:"changed",add:1,del:0}]};
  const cases = [
    [{...changed,pageId:undefined},{},"none"],
    [empty,{},"none"],
    [changed,{drawn:null},"none"],
    [changed,{},""]
  ];
  for (const [impact,opts,display] of cases) {
    const {document,ui} = load({impact,...opts});
    document.body.innerHTML = '<section class="cmi-impact"></section>';
    const host = document.querySelector(".cmi-impact");
    ui.mountImpact(host,{projectId:"p",view:"run",line:{id:"l1",slug:"l1",currentMapVersionId:"v1"},step:"s1"});
    assert.equal(host.style.display,"none","hidden while it loads");
    for (let i=0;i<5;i++) await tick();
    assert.equal(host.style.display,display);
  }
});

test("task composer inputboxes do not auto-mount the Modules picker",()=>{
  assert.doesNotMatch(source("quick-line"),/CodeMapImpact\?\.mountPicker/);
  assert.doesNotMatch(source("composer"),/CodeMapImpact\?\.mountPicker/);
  let hook;
  const {document} = parseHTML('<html><body><form class="composer" data-on="home"><div class="cmp-bar"></div></form><div id="slot"></div></body></html>');
  const p = {id:"p",name:"Repo",codePaths:["/src"]};
  const S = {cur:"p",projects:[p],route:{view:"home"}};
  const window = document.defaultView;
  window.CodeMapUI = { registerToolbarHook(_,fn){ hook = fn; }, isEligible:()=>true, getState:()=>({tree,selectedEntityId:null}), renderMiniMap:async()=>{}, navigateTo(){} };
  const ctx = vm.createContext({window,document,S,HOSTED:false,console,setTimeout,clearTimeout,URLSearchParams,innerWidth:1200,innerHeight:800,
    localStorage:{getItem:()=>null},SEND:{home(){}},sendMappedHome(){},project:()=>p,pathFor:id=>"/projects/"+id,
    isSaving:()=>false,rememberBoxes(){},comp:()=>({flags:{}}),api:async()=>tree});
  vm.runInContext(source("core").split("\n").find(l=>l.startsWith("const esc ="))+"\n"+source("i18n")+"\n"+source("code-map-impact"),ctx);
  const slot = document.getElementById("slot");
  hook(slot,{projectId:"p",view:"home"});
  assert.equal(slot.hidden,true);
  assert.equal(document.querySelector(".cmi-picker"),null);
});

test("a task explicitly started from the map retains its target without mounting a picker",()=>{
  const {ctx,document,ui,p} = load();
  const c = {flags:{}};
  document.body.innerHTML = '<form class="composer qs-composer" data-on="quick-start"><div class="cmp-bar"></div></form>';
  ctx.S.route = {view:"newline",mapTargets:["ent_srv"]};
  Object.assign(ctx,{QS:{},QS_KEY:"quick",comp:()=>c,$:sel=>sel==="#qsRoot"?document.body:document.querySelector(sel),
    qsIsOrch:()=>false,qsPaintRefers(){},qsProjectPickerHTML(){},qsGitMenuHTML(){},qsModeControlHTML(){},
    qsEndHTML(){},qsPlaceholder(){},qsSyncAddShells(){},qsPaintAutoStrip(){}});
  const quick = source("quick-line");
  vm.runInContext(quick.slice(quick.indexOf("function refreshQuickStart()"),quick.indexOf("function qsFocusInput(")),ctx);
  function refresh(project) {
    ctx.qsSelectedProject = ()=>project;
    ctx.refreshQuickStart();
  }
  refresh(p);
  assert.deepEqual([...ui.body(c,p.id).mapTargets],["ent_srv"]);
  assert.equal(document.querySelectorAll(".cmi-picker").length,0);
  refresh({...p,id:"other"});
  assert.equal(c.flags.mapTargets,undefined);
  refresh(p);
  assert.equal(c.flags.mapTargets,undefined);
});

test("abandoning a map task clears its target even when Quick Start keeps the old route",()=>{
  const {ctx,ui,p} = load();
  const c = {flags:{}};
  for (const next of [{view:"home"},{view:"newline"},null]) {
    ctx.S.quickStart = false;
    ctx.S.route = {view:"newline",mapTargets:["ent_a"]};
    ui.syncTaskTargets(c,p);
    assert.deepEqual([...ui.body(c,p.id).mapTargets],["ent_a"]);
    if (next) ctx.S.route = next;
    else ctx.S.quickStart = true;
    ui.syncTaskTargets(c,p);
    assert.equal(c.flags.mapTargets,undefined);
    assert.equal(c.flags.mapProject,undefined);
  }
});

test("a fresh map launch replaces earlier targets and deduplicates its own",()=>{
  const {ctx,ui,p} = load();
  const c = {flags:{}};
  for (const id of ["ent_a","ent_b"]) {
    ctx.S.route = {view:"newline",mapTargets:[id,id]};
    ui.syncTaskTargets(c,p);
    ui.syncTaskTargets(c,p);
    assert.deepEqual([...ui.body(c,p.id).mapTargets],[id]);
  }
});

test("rememberBoxes skips a target-only draft and keeps typed words",()=>{
  const {ctx,ui,p} = load();
  const c = {flags:{},text:"",files:[]};
  ctx.S.comp = {"quick-start":c};
  ctx.S.route = {view:"newline",mapTargets:["ent_a"]};
  ui.syncTaskTargets(c,p);
  let saved;
  Object.assign(ctx,{EMBED:false,saveComposerCarets(){},pendingDrawing:()=>null,storedBox:v=>v,
    BOXES_KEY:"boxes",sessionStorage:{setItem(key,value){saved=JSON.parse(value);}}});
  const composer = source("composer");
  vm.runInContext(composer.slice(composer.indexOf("function rememberBoxes()"),composer.indexOf("async function restoreBoxes()")),ctx);
  assert.equal(ctx.rememberBoxes(),true);
  assert.deepEqual(saved,{});
  c.text = "Keep this draft";
  ctx.rememberBoxes();
  assert.equal(saved["quick-start"].text,c.text);
});

const boardSvg = '<svg xmlns="http://www.w3.org/2000/svg" class="cmb-board" data-level="layers" width="400" height="120" viewBox="0 0 400 120">'+
  '<g class="cmb-card cmb-pill is-changed" data-entity="ent_ui" data-layer="logic"><rect class="cmb-box"/></g>'+
  '<g class="cmb-card cmb-pill" data-entity="ent_srv" data-layer="logic"><rect class="cmb-box"/></g>'+
  '<g class="cmb-card cmb-pill" data-entity="ent_db" data-layer="data"><rect class="cmb-box"/></g></svg>';
const layered = {eligible:true,mapVersionId:"v1",currentVersionId:"v1",isHistorical:false,pageId:"root",
  levels:[{pageId:"root",title:"Repo",targetCount:1,changedCount:2,outOfScopeCount:0}],
  layers:[{key:"logic",label:"Logic",targetCount:0,editingCount:0,changedCount:2,outOfScopeCount:0},{key:"data",label:"Data",targetCount:1,editingCount:1,changedCount:0,outOfScopeCount:0}],
  activePageRender:{id:"board",mode:"board",pageId:"root",width:400,height:120,svg:boardSvg,boxes:{ent_ui:{entityId:"ent_ui"},ent_srv:{entityId:"ent_srv"},ent_db:{entityId:"ent_db"}}},
  targetEntities:[{id:"ent_db",displayName:"Store",pageId:"root",pagePath:["Repo"]}],
  actualEntities:[{id:"ent_ui",displayName:"Agent runtime",pageId:"root",pagePath:["Repo"]},{id:"ent_srv",displayName:"Server",pageId:"root",pagePath:["Repo"]}],
  liveEntities:[{id:"ent_db",displayName:"Store",pageId:"root",pagePath:["Repo"]}],outOfScopeEntities:[],revertedEntities:[],
  files:[{rootId:"r_1",path:"src/ui.js",targeted:false,status:"changed",add:1,del:0}]};

test("the Task impact panel draws the Task's part of the Architecture picture from the impact answer, each module wearing its state",async()=>{
  const svgText = '<svg width="300" height="200"><g data-node-id="ui" data-entity-id="ent_ui"><rect data-node-box=""/></g><g data-node-id="srv" data-entity-id="ent_srv"><rect data-node-box=""/></g></svg>';
  const {document,ui,requests} = load({impact:{...layered,activePageRender:{id:"structure",mode:"structure",pageId:"root",width:300,height:200,svg:svgText,marks:{ent_ui:"changed",ent_srv:"live"}}}});
  const calls = [];
  document.defaultView.CodeMapUI.drawDiagram = (box,data,onClick,marks)=>{ calls.push({data,onClick,marks}); box.innerHTML = data.svg; };
  document.body.innerHTML = '<section class="cmi-impact"></section>';
  const host = document.querySelector(".cmi-impact");
  ui.mountImpact(host,{projectId:"p",view:"brief",line:{id:"l1",slug:"l1",currentMapVersionId:"v1"}});
  for (let i=0;i<5 && !host.querySelector("svg");i++) await tick();
  const box = host.querySelector(".cmi-diagram");
  assert.ok(box.classList.contains("cmi-structure") && box.classList.contains("cm-mini"));
  assert.equal(calls.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].marks)),{targetIds:[],changedIds:["ent_ui"],outOfScopeIds:[],liveIds:["ent_srv"]});
  assert.ok(!requests.includes("mini") && !requests.some(r=>r[0]==="decorate"),"drawn from the answer, not as a board");
  assert.equal(box.querySelector("svg").style.maxWidth,"300px");
  calls[0].onClick("ent_ui");
  assert.equal(JSON.stringify(requests.find(r=>r[0]==="navigate").slice(1)),JSON.stringify(["p",{entityId:"ent_ui",pageId:"root"}]));
});

test("the Task impact panel shows the layered board from the impact answer, with the Task's modules marked and layers listed",async()=>{
  const {document,ui,requests} = load({impact:layered});
  document.body.innerHTML = '<section class="cmi-impact"></section>';
  const host = document.querySelector(".cmi-impact");
  ui.mountImpact(host,{projectId:"p",view:"brief",line:{id:"l1",slug:"l1",currentMapVersionId:"v1"}});
  for (let i=0;i<5 && !host.querySelector("svg");i++) await tick();
  const svg = host.querySelector(".cmi-diagram svg.cmb-board");
  assert.ok(svg,"board drawn");
  assert.ok(host.querySelector(".cmi-diagram").classList.contains("cm-mini"));
  assert.equal(svg.getAttribute("data-level"),"layers");
  assert.ok(!requests.includes("mini"),"no second request: the impact answer carries the board");
  assert.ok(requests.some(r=>r[0]==="decorate"));
  const card = id=>svg.querySelector('.cmb-card[data-entity="'+id+'"]');
  assert.ok(card("ent_ui").classList.contains("cm-changed"));
  assert.ok(card("ent_db").classList.contains("cm-target") && card("ent_db").classList.contains("cm-live"));
  assert.ok(!card("ent_srv").classList.contains("cm-target"));
  const rows = [...host.querySelectorAll(".cmi-layers li")].map(li=>li.textContent.trim());
  assert.deepEqual(rows,["Logic · 2 changed","Data · 1 editing · 1 targeted"]);
  assert.ok(requests.some(u=>typeof u==="string" && u.includes("/impact?") && !u.includes("lang=")));
  svg.onSelect("ent_ui");
  assert.equal(JSON.stringify(requests.find(r=>r[0]==="navigate").slice(1)),JSON.stringify(["p",{entityId:"ent_ui",pageId:"root"}]));
  assert.doesNotMatch(host.innerHTML,/…|\.\.\./);
});

test("the layer list asks for and shows Chinese words",async()=>{
  const {document,ui,requests} = load({impact:{...layered,layers:[{...layered.layers[0],label:"逻辑"}]},zh:true});
  document.body.innerHTML = '<section class="cmi-impact"></section>';
  const host = document.querySelector(".cmi-impact");
  ui.mountImpact(host,{projectId:"p",view:"brief",line:{id:"l1",slug:"l1",currentMapVersionId:"v1"}});
  for (let i=0;i<5 && !host.querySelector("svg");i++) await tick();
  assert.ok(requests.some(u=>typeof u==="string" && u.includes("lang=zh")));
  assert.equal(host.querySelector(".cmi-layers li").textContent.trim(),"逻辑 · 2 个已改动");
});

test("the Task's Live map page shows its part of the Architecture picture beside each module's files, per Run, with one request",async()=>{
  const svgText = '<svg width="300" height="200"><g data-node-id="ui" data-entity-id="ent_ui"><rect data-node-box=""/></g><g data-node-id="srv" data-entity-id="ent_srv"><rect data-node-box=""/></g></svg>';
  const data = {eligible:true,mapVersionId:"v1",currentVersionId:"v1",isHistorical:false,pageId:"root",levels:[{pageId:"root",title:"Repo"}],layers:[],
    targetEntities:[],outOfScopeEntities:[],revertedEntities:[],
    liveEntities:[{id:"ent_srv",displayName:"Server",pageId:"root",pagePath:["Repo"]}],
    actualEntities:[{id:"ent_ui",displayName:"Agent runtime",pageId:"root",pagePath:["Repo"]},{id:"ent_deep",displayName:"Rows",pageId:"pg",pagePath:["Repo","Server"]}],
    files:[{rootId:"r_1",path:"src/ui.js",status:"changed",add:3,del:1,runId:"work-1",entityIds:["ent_ui"]},
      {rootId:"r_1",path:"src/server.js",status:"editing",add:null,del:null,runId:"work-2",entityIds:["ent_srv"]},
      {rootId:"r_1",path:"src/rows.js",status:"changed",add:2,del:0,runId:"work-2",entityIds:["ent_deep"]},
      {rootId:"r_1",path:"README.md",status:"unattributed",add:null,del:null,runId:"work-1",entityIds:[]}],
    activePageRender:{id:"structure",mode:"structure",pageId:"root",width:300,height:200,svg:svgText,marks:{ent_ui:"changed",ent_srv:"live"},held:{ent_srv:["ent_deep"]}}};
  const {document,ui,requests,p} = load({impact:data});
  const pans = [];
  Object.assign(document.defaultView.CodeMapUI,{
    drawDiagram(box,r,onClick){ box.innerHTML = r.svg; box.pickNode = onClick; },
    panFrame(view,svg,natural,opts){ const v = {scale:.5,x:0,y:0}; pans.push({natural,opts}); opts.onChange?.(v); return {view:v,zoom(){},fit(){ pans.push("fit"); },step(f){ pans.push(f); }}; },
    saveHTML:()=>'<div class="cm-save"><button type="button" data-cm="save" data-value="png">Picture</button><button type="button" data-cm="save" data-value="pdf">PDF</button></div>',
    savePicture(svg,name,kind){ requests.push(["save",name,kind]); }
  });
  document.body.innerHTML = ui.taskMapHTML(p,{view:"task-map",line:"l1"});
  const host = document.getElementById("taskMap");
  assert.equal(host.querySelector(".tm-back").getAttribute("href"),"#p/line/l1");
  assert.equal(host.querySelector("h1 small").textContent.trim(),"Task map");
  ui.mountTaskMap(p,{view:"task-map",line:"l1"});
  for (let i=0;i<5 && !host.querySelector(".tm-view svg");i++) await tick();
  const asked = requests.filter(u=>typeof u==="string" && u.includes("/impact?"));
  assert.equal(asked.length,1);
  assert.match(asked[0],/scope=cumulative/);
  assert.match(asked[0],/level=modules/);
  assert.deepEqual([...host.querySelectorAll(".tm-leg")].map(x=>x.textContent.trim()),["Being modified 1","Modified 2"]);
  assert.deepEqual([...host.querySelectorAll(".tm-scopes button")].map(b=>b.textContent.trim()),["All Runs","Run 1","Run 2"]);
  const cards = [...host.querySelectorAll(".tm-mod")];
  assert.deepEqual(cards.map(c=>[c.dataset.node,c.querySelector(".tm-mod-name").textContent.trim(),c.querySelector(".tm-mod-state").textContent.trim()]),
    [["ent_srv","Server","Being modified"],["ent_ui","Agent runtime","Modified"],["ent_srv","Server › Rows","Modified"]]);
  assert.match(cards[1].querySelector(".tm-files").textContent,/src\/ui\.js\+3 −1Run 1/);
  assert.match(host.querySelector(".tm-other").textContent,/README\.md/);
  assert.equal(host.querySelector(".cm-zoom").textContent,"50%");
  assert.equal(pans[0].opts.fill,true,"the Task map viewport fills the page height");
  assert.equal(pans[0].opts.fit,true,"the Task map opens with the whole picture fitted inside");
  assert.ok(pans[0].opts.room>=360);
  // A module picked on the picture keeps its own cards, a deeper module's card with its holder.
  host.querySelector(".tm-view").pickNode("ent_srv");
  assert.deepEqual(cards.map(c=>c.classList.contains("is-dim")),[false,true,false]);
  assert.ok(host.querySelector('.tm-view [data-entity-id="ent_srv"]').classList.contains("cm-hit"));
  host.querySelector('[data-zoom="in"]').click();
  host.querySelector('[data-cm="save"][data-value="pdf"]').click();
  assert.equal(pans.at(-1),1.25);
  assert.deepEqual(requests.find(r=>r[0]==="save").slice(1),["l1","pdf"]);
  cards[1].querySelector(".tm-mod-open").click();
  assert.equal(JSON.stringify(requests.find(r=>r[0]==="navigate").slice(1)),JSON.stringify(["p",{entityId:"ent_ui",pageId:"root"}]));
  // One Run: asked for that Run only.
  host.querySelector('.tm-scopes [data-scope="work-2"]').click();
  await tick(); await tick();
  assert.match(requests.filter(u=>typeof u==="string" && u.includes("/impact?")).at(-1),/scope=run&.*step=work-2/);
  // Coming back within a moment paints from what is known: no new request for a Task that is not running.
  const before = requests.filter(u=>typeof u==="string" && u.includes("/impact?")).length;
  document.body.innerHTML = ui.taskMapHTML(p,{view:"task-map",line:"l1"});
  ui.mountTaskMap(p,{view:"task-map",line:"l1"});
  assert.ok(document.querySelector("#taskMap .tm-mod"));
  assert.equal(requests.filter(u=>typeof u==="string" && u.includes("/impact?")).length,before);
});

test("the Task map's picture is fitted again when its room changes, and stays where a person zoomed it",async()=>{
  const data = {eligible:true,pageId:"root",levels:[],layers:[],targetEntities:[],outOfScopeEntities:[],revertedEntities:[],liveEntities:[],
    actualEntities:[{id:"ent_ui",displayName:"Agent runtime",pageId:"root",pagePath:["Repo"]}],files:[{rootId:"r_1",path:"src/ui.js",status:"changed",add:3,del:1,runId:"work-1",entityIds:["ent_ui"]}],
    activePageRender:{id:"structure",mode:"structure",pageId:"root",width:300,height:200,svg:'<svg width="300" height="200"><g data-node-id="ui" data-entity-id="ent_ui"/></svg>',marks:{ent_ui:"changed"}}};
  const {ctx,document,ui,requests,p} = load({impact:data}), kept = [], observers = [];
  let room = 480, change = null;
  ctx.ResizeObserver = class { constructor(fn) { this.fn = fn; observers.push(this); } observe() { this.on = true; } disconnect() { this.on = false; } };
  Object.assign(document.defaultView.CodeMapUI,{
    drawDiagram(box,r){ box.innerHTML = r.svg; },
    panFrame(view,svg,natural,opts){ const v = {scale:opts.kept ? opts.kept.scale : room/600,x:0,y:0}; kept.push(opts.kept ? opts.kept.scale : "whole"); change = scale => { v.scale = scale; opts.onChange(v); }; return {view:v,fitScale:()=>room/600,zoom(){ opts.onChange(v); },fit(){},step(){}}; },
  });
  document.body.innerHTML = ui.taskMapHTML(p,{view:"task-map",line:"l1"});
  const body = document.querySelector("#taskMap .tm-body");
  Object.defineProperty(body,"clientWidth",{get:()=>room});
  ui.mountTaskMap(p,{view:"task-map",line:"l1"});
  for (let i=0;i<5 && !document.querySelector(".tm-view svg");i++) await tick();
  const resize = async width => { room = width; observers.at(-1).fn(); await new Promise(r=>setTimeout(r,190)); };
  assert.deepEqual(kept,["whole"]);
  await resize(484);
  assert.deepEqual(kept,["whole"],"a scrollbar that comes or goes draws nothing again");
  await resize(720);
  assert.deepEqual(kept,["whole","whole"],"the sidebar is hidden: the whole picture takes the new room");
  change(1.4);
  await resize(480);
  assert.deepEqual(kept,["whole","whole",1.4],"a zoomed picture keeps its size");
  assert.equal(requests.filter(u=>typeof u==="string" && u.includes("/impact?")).length,1,"the server is not asked again");
  ui.mountTaskMap(p,{view:"task-map",line:"l1"});
  assert.deepEqual(observers.map(o=>o.on),[false,true],"one observer per open page");
});

test("an open Task map follows its Task: read again while an agent works, once more at the end, and then left alone",async()=>{
  const empty = {eligible:true,pageId:"root",levels:[],layers:[],targetEntities:[],outOfScopeEntities:[],revertedEntities:[],liveEntities:[],actualEntities:[],files:[],activePageRender:null};
  const {ctx,document,ui,requests,p} = load({impact:empty}), timers = [];
  const asked = () => requests.filter(u=>typeof u==="string" && u.includes("/impact?")).length;
  ctx.setTimeout = (fn,ms) => { timers.push({fn,ms}); return timers.length; };
  ctx.clearTimeout = id => { if (timers[id-1]) timers[id-1].fn = () => {}; };
  // The page opens on a Task that the app does not know yet.
  let line = null;
  ctx.lineById = () => line;
  document.body.innerHTML = ui.taskMapHTML(p,{view:"task-map",line:"keep-the-loaf"});
  ui.mountTaskMap(p,{view:"task-map",line:"keep-the-loaf"});
  await tick(); await tick();
  assert.equal(asked(),1);
  assert.equal(timers.length,0,"nothing is asked again for a Task without an agent at work");
  // The news brings the Task, with its name, at work: the page reads it now and again after four seconds.
  line = {id:"keep-the-loaf",slug:"keep-the-loaf",title:"Keep the loaf",running:true};
  ui.taskMapNews(); await tick(); await tick();
  assert.match(document.querySelector("#taskMap h1").textContent,/^Keep the loaf/);
  assert.equal(asked(),2);
  assert.equal(timers.at(-1).ms,4000);
  ui.taskMapNews(); await tick();
  assert.equal(asked(),2,"more news while a look is due asks nothing extra");
  timers.at(-1).fn(); await tick(); await tick();
  assert.equal(asked(),3);
  // The agent ends: one last look, and no timer after it.
  line = {...line,running:false};
  const before = timers.length;
  ui.taskMapNews(); await tick(); await tick();
  assert.equal(asked(),4);
  ui.taskMapNews(); await tick();
  assert.equal(asked(),4);
  assert.equal(timers.length,before);
  // Another page is open: the news is nothing to it.
  document.body.innerHTML = "";
  ui.taskMapNews();
  assert.equal(asked(),4);
});

test("a mapped Task gets a Task map link to its own Task map page, running or not",()=>{
  const {ui,p} = load();
  const html = ui.liveLink(p,{id:"fix login",slug:"fix login",running:true,currentMapVersionId:"v1"});
  const {document} = parseHTML("<html><body>"+html+"</body></html>");
  const a = document.querySelector("a");
  assert.equal(a.getAttribute("href"),"#p/line/fix%20login/map");
  assert.equal(a.textContent.trim(),"Task map");
  assert.equal(a.getAttribute("title"),"Visual map of this Task's changes");
  assert.match(ui.liveLink(p,{id:"done",slug:"done",running:false,currentMapVersionId:"v1"}),/#p\/line\/done\/map/);
  assert.equal(ui.liveLink(p,{id:"s",slug:"s",running:true,pageType:"study",currentMapVersionId:"v1"}),"");
});

test("line.js keeps Task map in the header and hides Brief inside More",()=>{
  const line = source("line");
  const head = line.slice(line.indexOf("function lineHeadFlatHTML("),line.indexOf("function lineHeadFlatHTML(")+3000);
  assert.doesNotMatch(head,/data-act="life-brief-toggle"/,"Brief button is hidden inside More, not shown in the header");
  assert.match(head,/\$\{window\.CodeMapImpact\?\.liveLink\?\.\(p, l\) \|\| ''\}/,"Task map link remains in the header");
});

test("Run Impact map tab renders 1:1 unscaled width, omits outer boxes, and clearly distinguishes Being modified vs Modified in this Run",async t=>{
  const modulesSvg = '<svg xmlns="http://www.w3.org/2000/svg" class="cmb-board" data-level="modules" width="368" height="420" viewBox="0 0 368 420">'+
    '<g class="cmb-card is-changed" data-entity="ent_srv" data-layer="logic"><rect class="cmb-box"/></g>'+
    '<g class="cmb-card is-editing" data-entity="ent_ui" data-layer="surface"><rect class="cmb-box"/></g></svg>';
  const impactData = {...layered,
    activePageRender:{id:"board",mode:"board",pageId:"root",width:368,height:420,svg:modulesSvg,boxes:{ent_srv:{entityId:"ent_srv"},ent_ui:{entityId:"ent_ui"}}},
    actualEntities:[{id:"ent_srv",displayName:"Server",pageId:"root",pagePath:["Repo"]}],
    liveEntities:[{id:"ent_ui",displayName:"Interface",pageId:"root",pagePath:["Repo"]}]};
  const {document,ui,requests} = load({impact:impactData});
  document.body.innerHTML = '<div class="cmi-tab-wrap"><section class="cmi-impact" data-pane="tab"></section></div>';
  const wrap = document.querySelector(".cmi-tab-wrap"), host = document.querySelector(".cmi-impact");
  t.after(()=>{ clearTimeout(host.cmiTimer); host.remove(); });
  let curW = 368;
  Object.defineProperty(wrap,"clientWidth",{get:()=>curW});
  ui.mountImpact(host,{projectId:"p",view:"run",line:{id:"l1",slug:"l1",currentMapVersionId:"v1",running:true},step:"work-1"});
  for (let i=0;i<5 && !host.querySelector("svg");i++) await tick();
  const firstUrl = requests.find(u=>typeof u==="string" && u.includes("/impact?"));
  assert.ok(firstUrl.includes("level=modules"),"requests full module cards");
  assert.equal(Number(new URL("http://x"+firstUrl).searchParams.get("width")),368,"matches docked container width 1:1 without shrinking 480px down");
  curW = 780;
  ui.mountImpact(host,{projectId:"p",view:"run",line:{id:"l1",slug:"l1",currentMapVersionId:"v1",running:true},step:"work-1"});
  for (let i=0;i<5;i++) await tick();
  const wideUrl = [...requests].reverse().find(u=>typeof u==="string" && u.includes("/impact?"));
  assert.equal(Number(new URL("http://x"+wideUrl).searchParams.get("width")),780,"expands to full modal width when popped out");
  assert.match(host.querySelector(".cmi-group.liveEntities b").textContent,/Being modified/);
  assert.match(host.querySelector(".cmi-group.actualEntities b").textContent,/Modified in this Run/);
  assert.match(host.querySelector(".cmi-legend").textContent,/Being modified \(1\).*Modified in this Run \(1\)/);
  const lineCss = require("../helpers/source.js").source("apps/web/lines/line.css");
  assert.match(lineCss,/\.cmi-legend\s*\{[^}]*border:\s*0;[^}]*background:\s*none;/);
  assert.match(lineCss,/\.cmi-diagram\.cm-mini\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;/);
  const chip = host.querySelector('.cmi-entity-chip[data-entity="ent_ui"]');
  assert.ok(chip,"module names in status groups are clickable");
  chip.click();
  assert.equal(JSON.stringify(requests.filter(r=>Array.isArray(r) && r[0]==="navigate").at(-1).slice(1)),JSON.stringify(["p",{entityId:"ent_ui",pageId:"root"}]));
});

test("Brief Impact map renders unscaled Layers SVG, folds large chip/file lists cleanly, ranks changed files above unattributed, and passes Impact origin on click",async()=>{
  const manyActual = [
    ...Array.from({length:6},(_,i)=>({id:"sub_"+i,displayName:"Submodule "+i,pageId:"pg_srv",pagePath:["Repo","Server"]})),
    {id:"ent_ui",displayName:"Interface",pageId:"root",pagePath:["Repo"]},
    {id:"ent_srv",displayName:"Server",pageId:"root",pagePath:["Repo"]}
  ];
  const manyFiles = [
    {rootId:"r_1",path:"scripts/untracked-a.js",targeted:false,status:"unattributed",add:null,del:null},
    {rootId:"r_1",path:"scripts/untracked-b.js",targeted:false,status:"unattributed",add:null,del:null},
    ...Array.from({length:7},(_,i)=>({rootId:"r_1",path:`public/lines/mod-${i}.js`,targeted:false,status:"changed",add:3,del:1}))
  ];
  const briefData = {...layered,
    levels:[{pageId:"root",title:"Repo",targetCount:0,changedCount:2,outOfScopeCount:0},{pageId:"pg_srv",title:"Server",targetCount:0,changedCount:6,outOfScopeCount:0}],
    targetEntities:[],liveEntities:[],actualEntities:manyActual,files:manyFiles};
  const {document,ui,requests} = load({impact:briefData});
  document.body.innerHTML = '<div class="lb-inner"><section class="cmi-impact"></section></div>';
  const host = document.querySelector(".cmi-impact");
  Object.defineProperty(host,"clientWidth",{get:()=>384});
  ui.mountImpact(host,{projectId:"p",view:"brief",line:{id:"l1",slug:"files-if-you-want-to",title:"Code map as layers",currentMapVersionId:"v1"}});
  for (let i=0;i<5 && !host.querySelector("svg");i++) await tick();

  // 1. Unscaled 100% width SVG in Brief (no 360px height clamp shrinking the SVG to 50% width)
  const svg = host.querySelector(".cmi-diagram svg.cmb-board");
  assert.equal(svg.style.width,"100%");
  const lineCss = require("../helpers/source.js").source("apps/web/lines/line.css");
  assert.doesNotMatch(lineCss,/svg:not\(\[data-level="modules"\]\)\s*\{\s*max-height:\s*360px/);

  // 2. Large module chip list folds behind +N more, showing root modules first
  const initialChips = [...host.querySelectorAll(".cmi-group.actualEntities .cmi-entity-chip")];
  assert.equal(initialChips.length,4,"caps initial chips in Brief so 30 pills do not bury the page");
  assert.deepEqual(initialChips.slice(0,2).map(c=>c.textContent.trim()),["Interface","Server"],"root modules appear ahead of deep child submodules");
  const moreChips = host.querySelector('.cmi-group.actualEntities [data-more="actualEntities"]');
  assert.ok(moreChips,"renders +N more toggle");
  moreChips.click();
  assert.equal(host.querySelectorAll(".cmi-group.actualEntities .cmi-entity-chip").length,8,"expands all chips on click");

  // 3. File table puts changed files ahead of unattributed files and folds excess rows in Brief
  const initialFileRows = [...host.querySelectorAll("tbody tr")];
  assert.equal(initialFileRows.length,6,"caps initial file rows in Brief");
  assert.match(initialFileRows[0].children[0].textContent,/public\/lines\/mod-0\.js/,"changed file ranked ahead of unattributed");
  const moreFiles = host.querySelector("[data-more-files]");
  assert.ok(moreFiles,"renders Show all files toggle");
  moreFiles.click();
  const allFileRows = [...host.querySelectorAll("tbody tr")];
  assert.equal(allFileRows.length,9);
  assert.equal(allFileRows.at(-1).children[2].textContent.trim(),"Unattributed","unattributed files sink to the bottom");

  // 4. Clicking a module passes Impact origin metadata before navigating
  host.querySelector('.cmi-entity-chip[data-entity="ent_ui"]').click();
  const originCall = requests.filter(r=>Array.isArray(r) && r[0]==="origin").at(-1);
  assert.ok(originCall,"calls CodeMapUI.setImpactOrigin");
  assert.equal(originCall[1],"p");
  assert.equal(originCall[2].lineId,"l1");
  assert.equal(originCall[2].lineTitle,"Code map as layers");
  assert.equal(originCall[2].entityId,"ent_ui");
  assert.equal(originCall[2].entityName,"Interface");
  assert.equal(originCall[2].status,"changed");
});

test("onMapUpdated refreshes mounted Impact map right panels when a new Code map version is published",async()=>{
  let version = 1;
  const {document,ui} = load({
    impact:()=>{
      const name = version===1 ? "Old Interface" : "Lines UI";
      return {
        ...layered,
        mapVersionId:"v"+version,
        currentVersionId:"v"+version,
        actualEntities:[{id:"ent_ui",displayName:name,pageId:"root",pagePath:["Repo"]}],
        activePageRender:{
          ...layered.activePageRender,
          svg:`<svg class="cmb-board" data-level="layers" width="360" height="120"><g class="cmb-card is-changed" data-entity="ent_ui"><text class="cmb-name">${name}</text></g></svg>`
        }
      };
    }
  });
  document.body.innerHTML = '<div class="lb-inner"><section class="cmi-impact"></section></div><div hidden><section class="cmi-impact" data-pane="tab"></section></div>';
  const visible = document.querySelector(".lb-inner .cmi-impact");
  const hiddenHost = document.querySelector("[hidden] .cmi-impact");
  Object.defineProperty(visible,"clientWidth",{get:()=>360});
  Object.defineProperty(hiddenHost,"clientWidth",{get:()=>360});
  ui.mountImpact(visible,{projectId:"p",view:"brief",line:{id:"l1",slug:"l1",currentMapVersionId:"v1"}});
  ui.mountImpact(hiddenHost,{projectId:"p",view:"run",line:{id:"l1",slug:"l1",currentMapVersionId:"v1"},step:"work-1"});
  for (let i=0;i<5 && !visible.querySelector("svg");i++) await tick();
  assert.match(visible.textContent,/Old Interface/);

  version = 2;
  ui.onMapUpdated({projectId:"p",versionId:"v2"});
  for (let i=0;i<5 && !visible.textContent.includes("Lines UI");i++) await tick();
  assert.match(visible.textContent,/Lines UI/);
  assert.doesNotMatch(visible.textContent,/Old Interface/);
  assert.equal(hiddenHost.cmiPaused,true,"hidden Impact panel marks itself stale so it refreshes when shown");
});
