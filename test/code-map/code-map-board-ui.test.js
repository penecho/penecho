require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const {parseHTML} = require("../helpers/dom.js");
const fs = require("node:fs");
const vm = require("node:vm");
const source = require("../helpers/source.js").page;
const tick = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise(resolve => setImmediate(resolve)); };

// Board SVG with the hooks Part 1 draws: bands, cards, wires.
const BOARD_SVG = `<svg width="800" height="420" viewBox="0 0 800 420">
  <g class="cmb-layer" data-layer="surface"><text class="cmb-layer-title">Screens</text></g>
  <g class="cmb-layer" data-layer="logic"><text class="cmb-layer-title">Logic</text></g>
  <g class="cmb-layer" data-layer="data"><text class="cmb-layer-title">Data</text></g>
  <path class="cmb-wire" data-from="a" data-to="b" data-bundle="false"/>
  <path class="cmb-wire" data-from="b" data-to="d" data-bundle="false"/>
  <g class="cmb-card" data-entity="a" data-layer="surface"><rect/><text>Home</text></g>
  <g class="cmb-card" data-entity="b" data-layer="logic" data-drill="child"><rect/><text>Store</text></g>
  <g class="cmb-card" data-entity="c" data-layer="logic"><rect/><text>Stock</text></g>
  <g class="cmb-card" data-entity="d" data-layer="data"><rect/><text>Disk</text></g>
</svg>`;
// The grouped picture: the stored Structure diagram as the diagram engine draws it.
const GROUPED_SVG = `<svg width="600" height="300" viewBox="0 0 600 300">
  <g data-node-id="n_a" data-entity-id="a"><rect data-node-box="" width="160" height="76"/><text>Home</text></g>
  <g data-node-id="n_b" data-entity-id="b"><rect data-node-box="" width="160" height="76"/><text>Store</text></g>
  <g data-edge-id="e1" data-from="n_a" data-to="n_b"><path d="M0 0L10 10"/></g><g data-edge-label="e1"><text>saves</text></g></svg>`;
const BOXES = {a:{x:10,y:10,width:160,height:60,entityId:"a"},b:{x:10,y:150,width:160,height:60,entityId:"b"},
  c:{x:220,y:150,width:160,height:60,entityId:"c"},d:{x:10,y:290,width:160,height:60,entityId:"d"}};
const ENTITIES = [{id:"a",displayName:"Home",responsibility:"Entry",layer:"surface"},{id:"b",displayName:"Store",childPageId:"child",layer:"logic"},
  {id:"c",displayName:"Stock",layer:"logic"},{id:"d",displayName:"Disk",layer:"data"}];

// A logic band with two cards folded into "+2", as Part 1 draws it (plan 3.2).
const FOLD_SVG = BOARD_SVG.replace("</svg>",`<path class="cmb-wire" data-from="a" data-to="fold-logic" data-bundle="false"/>
  <g class="cmb-card cmb-fold" data-entity="" data-layer="logic" data-key="fold-logic" data-entities="e f"><title>Queue, Timer</title><rect/><text class="cmb-name">+2</text></g>
</svg>`);
const FOLD_BOXES = {...BOXES,"fold-logic":{x:430,y:150,width:160,height:60,entityId:null,foldedIds:["e","f"]}};
const FOLD_ENTITIES = [...ENTITIES,{id:"e",displayName:"Queue",layer:"logic",childPageId:"queue"},{id:"f",displayName:"Timer",layer:"logic"}];

// The process swimlane the server draws for chart=swimlane: nodes and wires name their stages.
const SWIM_SVG = `<svg class="cmb-board" width="800" height="420" viewBox="0 0 800 420">
  <path class="cmb-wire" data-from="a" data-to="b" data-bundle="false" data-wire-stage="0"/>
  <path class="cmb-wire" data-from="b" data-to="d" data-bundle="false" data-wire-stage="1"/>
  <g class="cmb-card" data-entity="a" data-layer="surface" data-node-stage="0"><rect/><text>Home</text></g>
  <g class="cmb-card" data-entity="b" data-layer="logic" data-node-stage="0 1"><rect/><text>Store</text></g>
  <g class="cmb-card" data-entity="c" data-layer="logic" data-node-stage="2"><rect/><text>Stock</text></g>
  <g class="cmb-card" data-entity="d" data-layer="data" data-node-stage="1"><rect/><text>Disk</text></g>
</svg>`;
const STAGES = [{label:"Ask",summary:"The person asks on Home",modules:["a","b"],files:["src/home.js","src/store.js"]},
  {label:"Save",summary:"The store writes to disk",modules:["b","d"],files:[],layers:["logic","data"]},
  {label:"Count",modules:["c"],files:["src/stock.js"]}];
const REGIONS = [{id:"front",label:"Front",color:"blue"},{id:"core",label:"Core",color:"teal"},{id:"data",label:"Data",color:"orange"}];
const REGION_OF = {a:"front",b:"core",c:"core",d:"data"};

function board({zh=false,stub=true,fold=false,regions=false,moduleDiagrams=null,grouped=false,notes=null,userAgent=""}={}) {
  const SVG = fold ? FOLD_SVG : BOARD_SVG, BOX = fold ? FOLD_BOXES : BOXES;
  const ENTITIES_ = (fold ? FOLD_ENTITIES : ENTITIES).map(e => regions ? {...e,regionId:REGION_OF[e.id] || null} : e);
  const {document,window} = parseHTML("<html><body></body></html>");
  const p = {id:"p",name:"Repo",codePaths:["/src"],lines:[{}]};
  const S = {thisComputer:true,cur:p.id,projects:[p],route:{view:"home"}};
  const requests = [], routes = [], timers = [], intervals = [];
  const views = [{id:"main",name:"Main flow",builtin:true,pageIds:["root"],stepCount:3,needsUpdate:false},
    {id:"flow.child",name:"Main flow",builtin:true,pageIds:["child"],stepCount:2,needsUpdate:false},
    {id:"v1",name:"Ask path",question:"How does an Ask reach an agent?",builtin:false,pageIds:["root"],stepCount:4,needsUpdate:false}];
  const fx = {views,viewJob:{phase:"running"},live:{versionId:"v1",at:"2026-12-15T10:00:00.000Z",
    tasks:[{slug:"fix-login",title:"Fix the login",agent:"codex",running:true,entityIds:["b"],fileCount:2}],
    entities:{b:{state:"editing",tasks:["Fix the login"],files:2,inside:0,isNew:false}},
    layers:{logic:{editing:1,changed:0}},unmapped:[]},stages:STAGES};
  const nodes = [{pageId:"root",title:"Repo",entities:ENTITIES},{pageId:"child",parentPageId:"root",parentEntityId:"b",title:"Store",state:stub?"stub":"ready",entities:[]}];
  const ctx = vm.createContext({window,document,navigator:{userAgent},S,HOSTED:false,EMBED:false,URLSearchParams,console,
    setInterval:(fn,ms)=>{ intervals.push({fn,ms,live:true}); return intervals.length; },
    clearInterval:id=>{ if (intervals[id-1]) intervals[id-1].live = false; },
    setTimeout:(fn,ms)=>{ timers.push({fn,ms}); return timers.length; },clearTimeout(){},
    localStorage:{getItem:key=>zh && key==="penecho-language"?"zh":null,setItem(){}},project:()=>p,
    go:r=>routes.push(r),syncHash(){ routes.push({hash:ctx.routeToHash(S.route)}); },pathFor:id=>"/projects/"+id,
    homeShape:()=>"full",requestAnimationFrame(){},can:()=>true,SYNC_WHY:"",
    api:async (url,opts)=>{
      requests.push({url,opts});
      const [path,query] = url.split("?"), q = new URLSearchParams(query);
      assert.ok(path.startsWith("/projects/p/code-map"),path);
      if (path.endsWith("/code-map")) return {eligible:true,state:"ready",rootPageId:"root",currentVersionId:"v1",
        sourceRoots:[{rootId:"r",label:"repo-src",isGit:true,branch:"main"}],stalePages:{},activeJobs:[],...(grouped ? {structure:true} : {})};
      if (path.endsWith("/tree")) return {nodes:nodes.map(n=>({...n}))};
      if (path.endsWith("/code-map/views") && opts?.method === "POST") return {job:{jobId:"vj",phase:"running",question:opts.body.question}};
      if (path.endsWith("/code-map/views")) return {views:fx.views};
      if (path.includes("/code-map/views/jobs/")) return {jobId:"vj",...fx.viewJob};
      if (path.endsWith("/code-map/live")) return fx.live;
      if (path.endsWith("/render")) return {id:"board",mode:"board",level:q.get("level"),svg:BOARD_SVG,boxes:BOXES,width:800,height:420};
      if (path.endsWith("/check-stale")) return {checkedAt:"2026-12-14T10:45:00.000Z",stalePages:{}};
      assert.match(path,/\/pages\//);
      const pageId = path.split("/").pop();
      const diagram = q.get("diagram");
      if (diagram === "board" && q.get("chart") === "swimlane") return {versionId:"v1",stale:false,
        page:{pageId,title:"Repo",schemaVersion:2,entities:ENTITIES_,...(regions ? {regions:REGIONS} : {}),diagrams:[{id:"board",type:"board",name:"Layers"}]},
        activeDiagram:{id:"board",mode:"board",chart:"swimlane",level:q.get("level") || "modules",svg:SWIM_SVG,boxes:BOXES,width:800,height:420,
          stages:fx.stages},
        files:[{rootId:"r",path:"src/home.js",entityIds:["a"],tier:"direct_def"}]};
      return {versionId:"v1",stale:false,page:{pageId,title:"Repo",schemaVersion:2,entities:ENTITIES_,...(regions ? {regions:REGIONS} : {}),
          ...(moduleDiagrams ? {moduleDiagrams} : {}),...(grouped ? {structureId:"structure"} : {}),...(notes ? {uncertainties:notes} : {}),
          diagrams:[{id:"board",type:"board",name:"Layers"},{id:"flow",type:"workflow",name:"Place an order"},{id:"structure",type:"architecture",name:"Structure"}]},
        activeDiagram:moduleDiagrams?.some(d => d.id === diagram) ? {...moduleDiagrams.find(d => d.id === diagram),
            svg:`<svg width="300" height="200"><g data-node-id="x" data-entity-id="${moduleDiagrams.find(d => d.id === diagram).entityId}"/></svg>`}
          : diagram==="flow" ? {id:"flow",svg:'<svg width="300" height="200"><g data-node-id="x" data-entity-id="a"/></svg>'}
          : grouped && diagram==="structure" ? {id:"structure",type:"architecture",name:"Structure",mode:"right",width:600,height:300,svg:GROUPED_SVG}
          : {id:"board",mode:"board",level:q.get("level") || "modules",svg:SVG,boxes:BOX,width:800,height:420,
            layers:[{key:"surface",entityIds:["a"]},{key:"logic",entityIds:["b","c"]},{key:"data",entityIds:["d"]}],
            wires:[{from:"a",to:"b",bundle:false,count:1},{from:"b",to:"d",bundle:false,count:1}]},
        files:[{rootId:"r",path:"src/home.js",entityIds:["a"],tier:"direct_def"}]};
    }});
  S.presets = {presets:[{id:"one",agent:"codex",name:"Codex",available:true,answers:true}]};
  const create = document.createElement.bind(document);
  document.createElement = (tag,...args) => {
    const el = create(tag,...args);
    if (tag === "dialog") { el.showModal = () => el.setAttribute("open",""); el.close = () => el.dispatchEvent(new window.Event("close")); }
    return el;
  };
  for (const name of "homeHTML ic av".split(" ")) ctx[name] = () => "";
  const find = source("find");
  vm.runInContext(find.slice(find.indexOf("const askPresets ="),find.indexOf("const findAgentHTML =")),ctx);
  const main = source("main");
  const core = source("core");
  vm.runInContext(core.split("\n").find(l=>l.startsWith("const esc ="))+"\n"+core.slice(core.indexOf("const MOVES_BOXES"),core.indexOf("function ic("))+source("i18n")+"\n"+source("code-map-board")+"\n"+source("code-map")+"\n"+
    main.slice(main.indexOf("function routeToHash("),main.indexOf("\n}",main.indexOf("function hashToRoute("))+2),ctx);
  const ui = window.CodeMapUI, $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
  async function mount(route = {}) {
    S.route = {view:"code-map",...route};
    document.body.innerHTML = ctx.codeMapPageHTML(p);
    await ui.mount(p,S.route);
    await tick();
  }
  const click = el => { assert.ok(el,"element to click"); el.dispatchEvent(new window.Event("click",{bubbles:true})); };
  const key = (el,k) => { const e = new window.Event("keydown",{bubbles:true,cancelable:true}); Object.defineProperty(e,"key",{value:k}); el.dispatchEvent(e); };
  const pages = () => requests.filter(r => r.url.includes("/pages/")).map(r => new URLSearchParams(r.url.split("?")[1]));
  // Auto-tour intervals still running.
  const tours = () => intervals.filter(i => i.live && i.ms === 3200);
  return {ctx,ui,S,$,$$,mount,click,key,requests,routes,timers,intervals,tours,fx,pages,document,window};
}

test("without the grouped picture the page opens on the board at Modules with one toolbar and none of the cut controls", async t => {
  const b = board();
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  const q = b.pages().at(-1);
  assert.equal(q.get("diagram"),"board");
  assert.equal(q.get("level"),"modules");
  assert.equal(q.has("direction"),false);
  assert.equal(q.has("chart"),false);
  assert.ok(b.$(".cm-viewport .cmb-card"));
  for (const sel of ['[data-cm="direction"]','[data-value="structure"]',".cm-charts",".cm-chips",".cm-stops",'[data-cm="level"]','[data-cm="step"]',
    '[data-cm="chart"]','[data-cm="view"]','[data-cm="new-view"]','[data-cm="live"]',".cm-working",".cm-stage-bar",".cm-swim-strip",
    '[data-cm="tour"]',".cm-unplaced",".cm-areas",".cm-files",".cm-question",'[data-cm="back-architecture"]'])
    assert.equal(b.$(sel),null,sel);
  assert.equal(b.$$(".cm-work > .cm-toolbar").length,1,"one toolbar row");
  assert.doesNotMatch(b.$(".cm-toolbar").textContent,/Structure|Left to right|Top to bottom|Layers|Swimlane|Flowchart|Live|By layer/);
  assert.equal(b.requests.some(r => /\/code-map\/(views|live)/.test(r.url)),false,"no views or live requests");
  assert.equal(b.tours().length,0);
});






test("a legacy live route opens the Architecture picture without Live, and live events still reach the board module", async t => {
  const b = board();
  t.after(() => b.ui.unmount());
  const route = b.ctx.hashToRoute("#p/code-map/root/live/fix-login").route;
  await b.mount(route);
  const q = b.pages().at(-1);
  assert.equal(q.get("diagram"),"board");
  assert.equal(q.has("live"),false);
  assert.ok(b.$(".cm-viewport .cmb-card"));
  assert.equal(b.$(".cm-working"),null);
  assert.equal(b.$('[data-cm="live"]'),null);
  assert.equal(b.$(".cmb-card.is-dim"),null);
  assert.doesNotMatch(b.routes.filter(r => r.hash).at(-1)?.hash || "",/live/);
  assert.equal(b.requests.some(r => r.url.includes("/code-map/live")),false);
  const before = b.pages().length;
  const seen = [];
  const forward = b.window.CodeMapBoard.onEvent;
  b.window.CodeMapBoard.onEvent = (type,data) => seen.push([type,data.slug]);
  t.after(() => { b.window.CodeMapBoard.onEvent = forward; });
  b.ui.onEvent("code-map-live",JSON.stringify({projectId:"p",slug:"fix-login",entityIds:["b"],at:"x"}));
  await tick();
  assert.deepEqual(seen,[["code-map-live","fix-login"]],"forwarded to CodeMapBoard");
  assert.equal(b.pages().length,before,"the reader does not redraw");
});


test("selecting a card keeps its wires and neighbours and dims the rest; Escape clears", async t => {
  const b = board();
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  b.click(b.$('.cmb-card[data-entity="a"]')); await tick();
  const card = id => b.$(`.cmb-card[data-entity="${id}"]`);
  assert.ok(card("a").classList.contains("is-selected"));
  assert.equal(card("b").classList.contains("is-dim"),false);
  assert.ok(card("c").classList.contains("is-dim"));
  assert.ok(card("d").classList.contains("is-dim"));
  assert.ok(b.$('.cmb-wire[data-from="a"]').classList.contains("is-linked"));
  assert.ok(b.$('.cmb-wire[data-from="b"]').classList.contains("is-dim"));
  b.key(b.$(".cm-viewport"),"Escape"); await tick();
  assert.equal(b.$(".cmb-card.is-dim"),null);
  assert.equal(b.$(".cm-inspector"),null);
});

test("a click on empty board space clears the selection", async t => {
  const b = board();
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  b.click(b.$('.cmb-card[data-entity="c"]')); await tick();
  assert.ok(b.$(".cmb-card.is-dim"));
  b.click(b.$(".cm-viewport svg")); await tick();
  assert.equal(b.$(".cmb-card.is-dim"),null);
});

test("a stub card offers Map this part and a mapped one Open its map", async t => {
  const b = board();
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  b.click(b.$('.cmb-card[data-entity="b"]')); await tick();
  assert.match(b.$(".cm-inspector .cm-insp-actions").textContent,/Map this part/);
  const ready = board({stub:false});
  t.after(() => ready.ui.unmount());
  await ready.mount({pageId:"root"});
  ready.click(ready.$('.cmb-card[data-entity="b"]')); await tick();
  assert.match(ready.$(".cm-inspector .cm-insp-actions").textContent,/Open its map/);
});

test("arrow keys move between cards inside and across layers; Enter opens a card's map", async t => {
  const b = board({stub:false});
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  const card = id => b.$(`.cmb-card[data-entity="${id}"]`);
  let focused = null;
  for (const el of b.$$(".cmb-card")) el.focus = () => { focused = el.dataset.entity; };
  b.key(card("a"),"ArrowDown"); assert.equal(focused,"b");
  b.key(card("b"),"ArrowRight"); assert.equal(focused,"c");
  b.key(card("c"),"ArrowLeft"); assert.equal(focused,"b");
  b.key(card("b"),"ArrowDown"); assert.equal(focused,"d");
  b.key(card("d"),"ArrowUp"); assert.equal(focused,"b");
  b.key(card("b"),"Enter"); await tick();
  assert.match(b.requests.filter(r => r.url.includes("/pages/")).at(-1).url,/\/pages\/child\?/);
});

test("CodeMapBoard.mount draws a board on its own, reports clicks and drills, updates and goes away", async t => {
  const b = board();
  const host = b.document.createElement("div");
  b.document.body.append(host);
  const opened = [], drilled = [];
  const handle = b.window.CodeMapBoard.mount(host,{projectId:"p",pageId:"root",level:"layers",compact:true,live:true,
    onOpen:id => opened.push(id),onDrill:id => drilled.push(id)});
  assert.equal(typeof handle.update,"function");
  assert.equal(typeof handle.destroy,"function");
  await tick();
  const q = b.pages().at(-1);
  assert.equal(q.get("diagram"),"board");
  assert.equal(q.get("level"),"layers");
  assert.equal(q.get("live"),"1");
  assert.ok(host.querySelector(".cmb-card"));
  assert.equal(host.querySelector('[data-cm="level"]'),null,"compact has no controls");
  b.click(host.querySelector('.cmb-card[data-entity="a"]'));
  assert.deepEqual(opened,["a"]);
  b.key(host.querySelector('.cmb-card[data-entity="b"]'),"Enter");
  assert.deepEqual(drilled,["child"]);
  const n = b.pages().length;
  b.window.CodeMapBoard.onEvent("code-map-live",{projectId:"p"});
  await tick();
  assert.equal(b.pages().length,n+1,"a live board re-fetches on the event");
  handle.update({level:"modules",viewId:"v1"}); await tick();
  assert.equal(b.pages().at(-1).get("level"),"modules");
  assert.equal(b.pages().at(-1).get("view"),"v1");
  handle.destroy();
  assert.equal(host.innerHTML,"");
  b.window.CodeMapBoard.onEvent("code-map-live",{projectId:"p"});
  await tick();
  assert.equal(b.pages().length,n+2,"a destroyed board stays quiet");
});

test("renderMiniMap keeps its signature and draws the board at the Layers stop with highlights", async () => {
  const b = board();
  const host = b.document.createElement("div");
  let picked;
  await b.ui.renderMiniMap(host,{projectId:"p",versionId:"old",pageId:"root",diagramId:"arch",width:400,highlights:{targetIds:["a"],liveIds:["b"]},onEntityClick:id => picked = id});
  const q = new URLSearchParams(b.requests.at(-1).url.split("?")[1]);
  assert.equal(q.get("diagramId"),"board");
  assert.equal(q.get("level"),"layers");
  assert.equal(q.get("version"),"old");
  assert.ok(host.querySelector('.cmb-card[data-entity="a"]').classList.contains("cm-target"));
  assert.ok(host.querySelector('.cmb-card[data-entity="b"]').classList.contains("cm-live"));
  b.click(host.querySelector('.cmb-card[data-entity="a"]'));
  assert.equal(picked,"a");
});

test("new words have Chinese", async t => {
  const b = board({zh:true});
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  for (const word of ["Layers","Modules","Files","Live","All","+ View","Flowchart","Working now","Ask about the code","Make view","Not placed","Update view","Nothing is being edited"]) {
    assert.notEqual(b.ctx.linesT(word),word,word);
  }
  assert.doesNotMatch(b.$(".cm-toolbar").textContent,/分层|泳道图|实时|流程图/);
});







test("the folded +N card opens its cards in place; one of them selects like a card; Fold closes it", async t => {
  const b = board({fold:true});
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  const fold = () => b.$('.cmb-card[data-key="fold-logic"]');
  assert.equal(fold().getAttribute("aria-expanded"),"false");
  b.click(fold()); await tick();
  const open = () => b.$('.cm-viewport svg .cmb-fold-open[data-fold="fold-logic"]');
  assert.ok(open(),"the folded cards open inside the board");
  assert.equal(fold().getAttribute("aria-expanded"),"true");
  const items = () => [...open().querySelectorAll(".cmb-fold-item")];
  assert.deepEqual(items().map(el => [el.dataset.entity,el.textContent.trim()]),[["e","Queue"],["f","Timer"]]);
  assert.equal(items()[0].dataset.drill,"queue");
  // No page is requested just to open the fold, and nothing is selected yet.
  assert.equal(b.$(".cm-inspector"),null);
  b.click(items()[1]); await tick();
  assert.match(b.$(".cm-inspector").textContent,/Timer/);
  assert.ok(open(),"it stays open after the page re-renders");
  assert.equal(items()[1].getAttribute("aria-pressed"),"true");
  assert.ok(fold().classList.contains("is-selected"));
  assert.ok(b.$('.cmb-wire[data-to="fold-logic"]').classList.contains("is-linked"));
  assert.ok(b.$('.cmb-card[data-entity="a"]').classList.contains("is-dim") === false);
  assert.ok(b.$('.cmb-card[data-entity="d"]').classList.contains("is-dim"));
  // Enter on a folded card with a map opens that map.
  b.key(items()[0],"Enter"); await tick();
  assert.match(b.requests.filter(r => r.url.includes("/pages/")).at(-1).url,/\/pages\/queue\?/);
});

test("the opened fold closes with its Fold button, a second click on +N, or Escape inside it", async t => {
  const b = board({fold:true});
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  const fold = () => b.$('.cmb-card[data-key="fold-logic"]'), open = () => b.$(".cmb-fold-open");
  b.click(fold()); await tick();
  b.click(open().querySelector(".cmb-fold-close")); await tick();
  assert.equal(open(),null);
  b.key(fold(),"Enter"); await tick();
  assert.ok(open());
  b.click(fold()); await tick();
  assert.equal(open(),null);
  b.click(fold()); await tick();
  b.key(open().querySelector(".cmb-fold-item"),"Escape"); await tick();
  assert.equal(open(),null);
});

test("CodeMapBoard.mount opens a fold too and reports a folded card like any other", async t => {
  const b = board({fold:true});
  const host = b.document.createElement("div");
  b.document.body.append(host);
  const opened = [];
  const handle = b.window.CodeMapBoard.mount(host,{projectId:"p",pageId:"root",compact:true,onOpen:id => opened.push(id)});
  t.after(() => handle.destroy());
  await tick();
  b.click(host.querySelector('.cmb-card[data-key="fold-logic"]')); await tick();
  b.click(host.querySelector('.cmb-fold-item[data-entity="e"]')); await tick();
  assert.deepEqual(opened,["e"]);
});

// ---------- One picture: the Architecture, its subsystems and the selected module ----------

const pressed = el => el.getAttribute("aria-pressed");






test("the Subsystems pills say they take several: each one toggles with a check mark and the board lights every chosen subsystem", async t => {
  const b = board({regions:true});
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  const group = b.$(".cm-toolbar .cm-area-pills");
  assert.ok(group,"the pills sit in the one toolbar");
  assert.equal(group.getAttribute("role"),"group");
  const label = () => b.$(".cm-area-pills .cm-area-label").textContent.trim();
  const pill = v => b.$(`.cm-area-pills [data-cm="area"][data-value="${v}"]`);
  assert.equal(label(),"Subsystems · Select multiple");
  assert.deepEqual(b.$$('.cm-area-pills [data-cm="area"]').map(el => el.textContent.trim()),["All subsystems","Front","Core","Data"]);
  assert.equal(pressed(pill("")),"true");
  assert.equal(pill("").querySelector(".cm-area-check"),null);
  for (const v of ["front","core","data"]) {
    assert.ok(pill(v).querySelector('.cm-area-check[aria-hidden="true"] svg'),"a check box with its mark: "+v);
    assert.equal(pill(v).getAttribute("title"),"Click to toggle; select multiple subsystems");
    assert.equal(pressed(pill(v)),"false");
  }
  const requests = b.pages().length;
  const card = id => b.$(`.cmb-card[data-entity="${id}"]`), dim = id => card(id).classList.contains("is-dim");
  b.click(pill("core")); await tick();
  assert.deepEqual(["","front","core","data"].map(v => pressed(pill(v))),["false","false","true","false"]);
  assert.equal(label(),"Subsystems · 1 selected");
  assert.deepEqual(["a","b","c","d"].map(dim),[true,false,false,true]);
  // A second subsystem adds to the first.
  b.click(pill("front")); await tick();
  assert.deepEqual(["","front","core","data"].map(v => pressed(pill(v))),["false","true","true","false"]);
  assert.equal(label(),"Subsystems · 2 selected");
  assert.deepEqual(["a","b","c","d"].map(dim),[false,false,false,true]);
  assert.ok(b.$('.cmb-wire[data-from="a"]').classList.contains("is-active"),"the link across the two chosen subsystems flows");
  assert.ok(b.$('.cmb-wire[data-from="b"]').classList.contains("is-dim"),"the link into the other one stops");
  assert.deepEqual([...b.ui.getState("p").areas],["core","front"]);
  // A second click takes one off again.
  b.click(pill("core")); await tick();
  assert.deepEqual([...b.ui.getState("p").areas],["front"]);
  // Every subsystem chosen is the same as All.
  b.click(pill("core")); b.click(pill("data")); await tick();
  assert.equal(pressed(pill("")),"true");
  assert.equal(label(),"Subsystems · Select multiple");
  assert.deepEqual([...b.ui.getState("p").areas],[]);
  assert.equal(b.$(".cmb-card.is-dim"),null);
  b.click(pill("data")); await tick();
  b.click(pill("")); await tick();
  assert.equal(pressed(pill("")),"true");
  assert.equal(b.$(".cmb-card.is-dim"),null);
  assert.equal(b.$(".cmb-wire.is-active"),null);
  assert.equal(b.pages().length,requests,"the board only lights its cards");
  const css = require("../helpers/source.js").source("apps/web/lines/code-map.css");
  assert.match(css,/\.cm-area-pills \[data-cm=area\]\[aria-pressed="true"\]\s*\{[^}]*background:\s*var\(--ink\);[^}]*color:\s*var\(--paper\)/);
  assert.match(css,/\.cm-area-check\s*\{[^}]*width:\s*14px;[^}]*height:\s*14px/);
  assert.match(css,/\[aria-pressed="true"\] \.cm-area-check svg\s*\{[^}]*opacity:\s*1/);
  assert.doesNotMatch(css,/::after/);
});

test("a selected module's wires flow brightly, the rest stop; clearing lets every wire flow again", async t => {
  const b = board();
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  const svg = () => b.$(".cm-viewport svg"), wire = from => b.$(`.cmb-wire[data-from="${from}"]`);
  b.click(b.$('.cmb-card[data-entity="a"]')); await tick();
  assert.ok(svg().classList.contains("cmb-focused"));
  assert.ok(wire("a").classList.contains("is-active"));
  assert.equal(wire("b").classList.contains("is-active"),false);
  assert.ok(wire("b").classList.contains("is-dim"));
  b.key(b.$(".cm-viewport"),"Escape"); await tick();
  assert.equal(svg().classList.contains("cmb-focused"),false);
  assert.equal(b.$(".cmb-wire.is-active,.cmb-wire.is-dim"),null);
  const css = require("../helpers/source.js").source("apps/web/lines/code-map.css");
  assert.match(css,/\.cmb-board\.cmb-focused \.cmb-wire:not\(\.is-active\)\s*\{[^}]*--cmb-flow:\s*0s/);
  assert.match(css,/\.cmb-wire\.is-active\s*\{[^}]*--cmb-flow:\s*\.9s/);
});

// Moving a wire's dash offset made the browser redraw the page 60 times a second.
for (const [browser,userAgent,tag] of [["Chrome and the desktop app","Mozilla/5.0 AppleWebKit/537.36 Chrome/150.0.0.0 Safari/537.36","div"],["Safari","Mozilla/5.0 AppleWebKit/605.1.15 Version/27.0 Safari/605.1.15","g"]])
test(`the dashes of flowing wires slide in one group for each way, in step with the wire's own dashes (${browser})`, () => {
  const b = board({userAgent}), host = b.document.createElement("div");
  const speed = {};
  b.ctx.performance = performance;
  b.ctx.getComputedStyle = wire => ({strokeDasharray:"7px, 5px",strokeWidth:"1.4px",display:"inline",getPropertyValue:() => speed[wire.dataset.from] ?? "2.4s"});
  host.innerHTML = `<svg class="cmb-board"><g class="cmb-wires">
    <path class="cmb-wire cmb-w-run" data-from="a" d="M10 20 L10 50 L90 50 L90 80"/><path class="cmb-wire cmb-w-ask is-active" data-from="b" d="M40 20 L40 60 L5 60 L5 80"/>
    <path class="cmb-wire" data-from="c" d="M0 0 L9 9"/><path class="cmb-wire" data-from="d" d="M60 0 L60 90"/></g></svg>`;
  const svg = host.querySelector("svg"), Board = b.window.CodeMapBoard, all = s => [...svg.querySelectorAll(s)];
  speed.d = "0s";
  Board.flow(svg);
  assert.equal(all(".cmb-flow-group").length,3,"down, right and left, however many wires");
  // A page box slides without the page at any size, also on a Retina screen and an enlarged page; Safari would draw it in the wrong place.
  assert.deepEqual([...new Set(all(".cmb-flow-group").map(g => g.tagName.toLowerCase()))],[tag]);
  assert.deepEqual(all(".is-flowing").map(w => w.dataset.from),["a","b"],"a wire that is still or slanted keeps its own dashes");
  const down = all(".cmb-flow-group").find(g => /--cmb-y:12px/.test(g.getAttribute("style")));
  assert.match(down.getAttribute("style"),/--cmb-x:0px/);
  assert.match(down.getAttribute("style"),/animation-duration:1028\.57/,"28 units in 2.4 seconds, so 12 in 1.03");
  const runs = [...down.querySelectorAll(".cmb-run")];
  assert.deepEqual(runs.map(r => r.getAttribute("d")),["M10 8L10 50","M90 38L90 80","M40 8L40 60","M5 48L5 80"],"each starts one dash early");
  assert.deepEqual(runs.map(r => Number(r.getAttribute("stroke-dashoffset"))),[0,110%12,0,75%12],"and carries on where the run before it stopped");
  assert.deepEqual(runs.map(r => [r.getAttribute("class").trim(),r.getAttribute("data-mark")].join(" ").trim()),["cmb-run cmb-w-run","cmb-run cmb-w-run","cmb-run cmb-w-ask is-active","cmb-run cmb-w-ask is-active"]);
  const drawn = svg.querySelector(".cmb-flow");
  Board.flow(svg);
  assert.equal(svg.querySelector(".cmb-flow"),drawn,"nothing changed: nothing is drawn again");
  // Zoomed past its window: the browser would draw a larger picture at a lower size, so each way is cut into bands.
  Object.assign(b.ctx,{innerWidth:800,innerHeight:600,devicePixelRatio:2});
  svg.setAttribute("viewBox","0 0 100 100");
  svg.getBoundingClientRect = () => ({width:1590,height:1590});
  Board.flow(svg);
  assert.equal(all(".cmb-run").length,6,"the same runs");
  assert.equal(all(".cmb-flow-group").length,5,"down in three bands of the board, right and left in one each");
  for (const dot of all(".cmb-flow-group rect")) for (const side of ["x","y"]) {
    const at = Number(dot.getAttribute(side)), pixel = at*31.8;
    assert.ok(Number.isInteger(at) && at >= 0 && Math.abs(pixel-Math.round(pixel)) < .051,`a group begins on a whole pixel: ${at}`);
  }
  speed.a = speed.b = "0s";
  Board.flow(svg);
  assert.equal(all(".cmb-flow,.is-flowing").length,0,"all still: the wires show their own dashes again");
});

test("CodeMapBoard.setStage lights a stage's nodes and wires and clear takes it off", () => {
  const b = board();
  const host = b.document.createElement("div");
  host.innerHTML = SWIM_SVG;
  const svg = host.querySelector("svg"), Board = b.window.CodeMapBoard;
  const card = id => svg.querySelector(`[data-entity="${id}"]`);
  // Server swimlane SVGs arrive with non-zero stages already carrying is-dim (without data-ui-dim).
  card("d").classList.add("is-dim");
  Board.setStage(svg,1);
  assert.deepEqual(["a","b","c","d"].map(id => card(id).classList.contains("is-lit")),[false,true,false,true]);
  assert.equal(card("d").classList.contains("is-dim"),false,"server-baked is-dim is cleared on the lit stage");
  assert.ok(card("a").classList.contains("is-dim"));
  assert.ok(svg.querySelector('[data-wire-stage="1"]').classList.contains("is-active"));
  assert.ok(svg.querySelector('[data-wire-stage="0"]').classList.contains("is-dim"));
  Board.clear(svg);
  assert.equal(svg.querySelector(".is-lit,.is-dim,.is-active"),null);
  assert.equal(svg.classList.contains("cmb-focused"),false);
  assert.equal(Board.query({chart:"board"}).has("chart"),false);
  assert.equal(Board.query({chart:"swimlane"}).get("chart"),"swimlane");
});

test("the selected module shows a three-cell bar with its actions right under the picture; its files open only when asked", async t => {
  const b = board();
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  assert.equal(b.$(".cm-inspector"),null);
  b.click(b.$('.cmb-card[data-entity="a"]')); await tick();
  const bar = b.$(".cm-inspector");
  assert.ok(bar);
  assert.equal(bar.parentElement.lastElementChild,bar);
  assert.ok(b.$(".cm-stage .cm-viewport + .cm-inspector"),"directly under the picture");
  const cells = [...bar.querySelectorAll(".cm-insp-cell")];
  assert.deepEqual(cells.map(c => c.querySelector(".cm-insp-label").textContent.trim()),["Selected module","Role","Key files"]);
  assert.equal(b.$(".cm-float"),null,"nothing floats over the map");
  const acts = bar.querySelector(".cm-insp-actions");
  assert.ok(acts,"actions sit in the bar under the picture");
  assert.equal(b.$(".cm-tree-actions"),null,"never repeated in the tree");
  assert.match(cells[0].textContent,/surface/);
  assert.equal(cells[0].querySelector("strong").textContent.trim(),"Home");
  assert.match(cells[1].textContent,/Entry/);
  assert.equal(cells[2].querySelector("code").textContent,"src/home.js");
  assert.match(cells[2].querySelector('[data-cm="to-files"]').textContent,/All files.*\(1\)/);
  for (const type of ["sequence","workflow"]) assert.ok(acts.querySelector(`[data-cm="generate-diagram"][data-value="${type}"]`),type);
  assert.ok(acts.querySelector('[data-cm="task"]'));
  // The files list stays hidden until All files, and Hide files puts it away.
  assert.equal(b.$(".cm-files"),null);
  b.click(cells[2].querySelector('[data-cm="to-files"]')); await tick();
  assert.match(b.$(".cm-files").textContent,/src\/home\.js/);
  b.click(b.$('.cm-files-head [data-cm="hide-files"]')); await tick();
  assert.equal(b.$(".cm-files"),null);
  b.click(b.$('[data-cm="to-files"]')); await tick();
  assert.ok(b.$(".cm-files"));
  b.click(b.$(".cm-viewport svg")); await tick();
  assert.equal(b.$(".cm-inspector"),null);
  assert.equal(b.$(".cm-insp-actions"),null);
  assert.equal(b.$(".cm-files"),null,"clearing the module puts its files away");
  // A stub module offers Map this part with its note.
  b.click(b.$('.cmb-card[data-entity="b"]')); await tick();
  assert.match(b.$(".cm-inspector").textContent,/Not mapped yet/);
  assert.ok(b.$('.cm-inspector .cm-insp-actions [data-cm="page"][data-value="child"]'));
});

test("the reader's styles: dotted blueprint, a bottom bar, no accent bars or underlines", () => {
  const css = require("../helpers/source.js").source("apps/web/lines/code-map.css");
  assert.doesNotMatch(css,/inset\s+3px\s+0\s+0/);
  assert.doesNotMatch(css,/::after/);
  assert.match(css,/\.cm-viewport:has\(\.cmb-board\)\s*\{[^}]*background-color:\s*var\(--bg2, #fafbfd\);[^}]*radial-gradient\(rgba\(15,23,42,\.07\) 1px, transparent 1px\)[^}]*background-size:\s*18px 18px/);
  assert.match(css,/\.cm-inspector\s*\{[^}]*display:\s*grid/);
  assert.doesNotMatch(css.match(/\.cm-inspector\s*\{[^}]*\}/)[0],/position:\s*absolute/);
  assert.match(css,/\.cmb-board \.cmb-box\s*\{[^}]*fill:\s*var\(--paper\)/);
});

test("the simplified page's words have Chinese", async t => {
  const b = board({zh:true,regions:true,moduleDiagrams:[{id:"wf-c",entityId:"c",type:"workflow"}]});
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  for (const word of ["Selected module","Role","All subsystems","Key files","New task with this module","More","More actions","Back to Architecture","Hide files",
    "Click to toggle; select multiple subsystems","Subsystems · Select multiple","Subsystems · {n} selected","Notes from the agent","Update map","Download picture","Download PDF"]) {
    assert.notEqual(b.ctx.linesT(word),word,word);
  }
  assert.match(b.$(".cm-area-pills").textContent,/子系统 · 可多选/);
  b.click(b.$('.cm-area-pills [data-cm="area"][data-value="core"]')); await tick();
  assert.match(b.$(".cm-area-pills").textContent,/子系统 · 已选 1 项/);
  assert.equal(b.$('.cm-area-pills [data-cm="area"][data-value="core"]').getAttribute("title"),"点击可多选子系统");
  assert.match(b.$(".cm-more-menu summary").textContent,/更多/);
  b.click(b.$('.cm-tree [data-cm="diagram"][data-value="wf-c"]')); await tick();
  assert.match(b.$('[data-cm="back-architecture"]').textContent,/返回架构图/);
  assert.equal(b.$(".cm-diagram-label").textContent,"Stock · "+b.ctx.linesT("Workflow"));
});

test("a jump to a module, another page or a tree module outside the chosen subsystems clears the choice", async t => {
  const b = board({regions:true,stub:false});
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  const pill = v => b.$(`.cm-area-pills [data-cm="area"][data-value="${v}"]`);
  b.click(pill("core")); await tick();
  assert.deepEqual([...b.ui.getState("p").areas],["core"]);
  // Home lives in Front: choosing it in the tree shows it, so the filter goes.
  b.click(b.$('.cm-tree [data-cm="entity"][data-value="a"]')); await tick();
  assert.deepEqual([...b.ui.getState("p").areas],[]);
  assert.equal(b.$(".cm-inspector strong").textContent.trim(),"Home");
  assert.ok(b.$('.cmb-card[data-entity="a"]').classList.contains("is-selected"),"the selection, not the filter, lights the picture");
  // A module inside the chosen subsystems keeps the choice.
  b.click(pill("core")); await tick();
  b.click(b.$('.cm-tree [data-cm="entity"][data-value="c"]')); await tick();
  assert.deepEqual([...b.ui.getState("p").areas],["core"]);
  // Navigating to a module from Impact map opens it on Architecture with its details, and no filter.
  b.ui.navigateTo("p",{pageId:"root",entityId:"d"});
  await b.mount({pageId:"root"});
  assert.deepEqual([...b.ui.getState("p").areas],[]);
  assert.equal(b.$(".cm-inspector strong")?.textContent.trim(),"Disk");
  // Another page starts with every subsystem.
  b.click(pill("data")); await tick();
  b.click(b.$('.cm-tree [data-cm="page"][data-value="child"]')); await tick();
  assert.equal(b.ui.getState("p").pageId,"child");
  assert.deepEqual([...b.ui.getState("p").areas],[]);
});

test("navigating from Impact map displays an origin bar with back button, labels the selected card directly on the SVG, and badges the inspector", async t => {
  const b = board({regions:true});
  t.after(() => b.ui.unmount());
  b.ui.setImpactOrigin("p",{
    lineId:"files-if-you-want-to",
    lineTitle:"Code map as layers",
    stepId:"work-9",
    stepLabel:"Run 9",
    source:"run",
    entityId:"c",
    entityName:"Stock",
    status:"changed"
  });
  b.ui.navigateTo("p",{pageId:"root",entityId:"c"});
  await b.mount({pageId:"root",view:"code-map"});

  // 1. Origin banner above diagram names where we came from, which module, and status
  const bar = b.$(".cm-origin-bar");
  assert.ok(bar,"origin bar rendered above diagram");
  assert.match(bar.textContent,/From Impact map/);
  assert.match(bar.textContent,/Code map as layers/);
  assert.match(bar.textContent,/Run 9/);
  assert.match(bar.textContent,/Stock/);
  assert.match(bar.textContent,/Modified/);

  // 2. Selected card on the SVG has a visible pill badge naming it from Impact map
  const cardC = b.$('.cmb-card[data-entity="c"]');
  assert.ok(cardC.classList.contains("is-selected"));
  const svgBadge = b.$(".cm-viewport svg .cmb-sel-badge");
  assert.ok(svgBadge,"draws a visible label pill directly on the selected card in the diagram");
  assert.match(svgBadge.textContent,/From Impact map/);

  // 3. Inspector also highlights that this module came from Impact map
  assert.match(b.$(".cm-inspector").textContent,/From Impact map/);

  // 4. Selecting another card updates the SVG selection pill to Selected while preserving the origin bar's jump target
  b.click(b.$('.cmb-card[data-entity="a"]')); await tick();
  assert.match(b.$(".cm-viewport svg .cmb-sel-badge")?.textContent || "",/Selected/);
  assert.ok(b.$(".cm-origin-bar"),"origin bar remains available so user can jump back or re-focus");

  // 5. Back button returns to the originating Run
  b.routes.length = 0;
  b.click(b.$('.cm-origin-bar [data-cm="back-origin"]'));
  assert.deepEqual({...b.routes.at(-1)},{view:"line",line:"files-if-you-want-to",step:"work-9"});
});

test("All Runs (cumulative) origin shows Modified across Runs and reserves the Run number strictly for back navigation", async t => {
  const b = board({regions:true});
  t.after(() => b.ui.unmount());
  b.ui.setImpactOrigin("p",{
    lineId:"files-if-you-want-to",
    lineTitle:"Code map as layers",
    stepId:"work-9",
    stepLabel:"Run 9",
    source:"run",
    scope:"cumulative",
    entityId:"c",
    entityName:"Stock",
    status:"changed"
  });
  b.ui.navigateTo("p",{pageId:"root",entityId:"c"});
  await b.mount({pageId:"root",view:"code-map"});

  const bar = b.$(".cm-origin-bar");
  assert.ok(bar,"origin bar rendered");
  assert.equal(bar.querySelector('[data-cm="back-origin"]')?.textContent.trim(),"← Run 9","Run number is kept on the back button");
  assert.doesNotMatch(bar.querySelector(".cm-origin-where")?.textContent || "",/Run 9/,"origin context does not attribute All Runs changes to Run 9");
  assert.match(bar.querySelector(".cm-origin-where")?.textContent || "",/All Runs/);
  assert.match(bar.querySelector(".cm-origin-status")?.textContent || "",/Modified across Runs/);

  const svgBadge = b.$(".cm-viewport svg .cmb-sel-badge");
  assert.match(svgBadge?.textContent || "",/Modified across Runs/);

  const pillText = b.$(".cm-inspector .cm-origin-pill")?.textContent || "";
  assert.doesNotMatch(pillText,/Run 9/,"inspector pill does not display Run 9 for cumulative scope");
  assert.match(pillText,/From Impact map.*Modified across Runs/);

  b.routes.length = 0;
  b.click(bar.querySelector('[data-cm="back-origin"]'));
  assert.deepEqual({...b.routes.at(-1)},{view:"line",line:"files-if-you-want-to",step:"work-9"});
});

test("modules whose code changed show on-card Code changed badges, Update module map / Update this map actions, and Update all modules sync button", async t => {
  const b = board({stub:false,regions:true});
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root",view:"code-map"});
  assert.equal(b.$('[data-cm="sync-all"]'),null,"nothing to update: no button");

  // Simulate check-stale / SSE reporting that module "b" (which owns ready sub-map "child") had code changes
  b.ui.onEvent("code-map-updated",{
    projectId:"p",
    versionId:"v1",
    staleOnly:true,
    stalePages:{root:{reason:"workspace_modified",changedFiles:["src/store.js"]}},
    freshnessByPage:{root:{state:"changed"}},
    moduleChanges:{
      b:{codeChanged:true,subMapChanged:true,changedFiles:["src/store.js"],subMapId:"child"}
    }
  });
  await tick();

  // 1. Top bar shows Update all modules with count 1
  const syncBtn = b.$('[data-cm="sync-all"]');
  assert.ok(syncBtn,"renders Update all modules button on full Code map page");
  assert.match(syncBtn.textContent,/Update all modules.*1/);
  assert.equal(b.$('.cm-top [data-cm="refresh"]').hidden,true,"Update all modules stands in for Update map");
  assert.equal(b.$(".cm-status").hidden,false);

  // 2. Module card "b" is visually marked on the SVG with .is-stale-code and .cmb-stale-badge
  const cardB = b.$('.cmb-card[data-entity="b"]');
  assert.ok(cardB.classList.contains("is-stale-code"),"changed module card gets is-stale-code class");
  const staleBadge = b.$('.cm-viewport svg .cmb-stale-badge[data-for="b"]');
  assert.ok(staleBadge,"draws Code changed badge on the module card");
  assert.match(staleBadge.textContent,/Code changed/);

  // 3. Selecting module "b" lets user choose to update module's sub-map OR current map
  b.click(cardB); await tick();
  const insp = b.$(".cm-inspector");
  assert.match(insp.textContent,/Code changed/);
  assert.match(insp.textContent,/Changed since mapped.*src\/store\.js/);
  const acts = b.$(".cm-inspector .cm-insp-actions");
  assert.ok(acts.querySelector('[data-cm="page"][data-value="child"]'),"still offers Open its map for preserved sub-map");
  assert.ok(acts.querySelector('[data-cm="refresh-page"][data-value="child"]'),"offers Update module map");
  assert.ok(acts.querySelector('[data-cm="refresh"]'),"offers Update this map");

  // 4. Clicking Update all modules posts mode: "sync"
  b.click(b.$('[data-cm="sync-all"]')); await tick();
  const dialog = b.document.querySelector("dialog.cm-agent-dialog");
  assert.ok(dialog,"opens agent confirmation dialog for Update all modules");
  assert.match(dialog.textContent,/Update all modules\?/);
  dialog.querySelector("form").dispatchEvent(new b.window.Event("submit",{bubbles:true,cancelable:true}));
  await tick();
  const genPost = b.requests.find(r => r.url.endsWith("/generate") && r.opts?.method === "POST");
  assert.equal(genPost?.opts?.body?.mode,"sync");
});

test("a module with saved diagrams shows a chip on its card that opens them", async t => {
  const b = board({moduleDiagrams:[{id:"wf-c",entityId:"c",type:"workflow"},{id:"seq-a",entityId:"a",type:"sequence"},{id:"wf-a",entityId:"a",type:"workflow"}]});
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  const one = b.$('.cmb-diagram-chip[data-for="c"]');
  assert.ok(one,"chip on the card with one diagram");
  assert.equal(one.getAttribute("data-cm"),"diagram");
  assert.equal(one.getAttribute("data-value"),"wf-c");
  assert.match(one.textContent,/Workflow/);
  const two = b.$('.cmb-diagram-chip[data-for="a"]');
  assert.match(two.textContent,/Diagrams 2/);
  assert.equal(b.$('.cmb-diagram-chip[data-for="b"]'),null);
  // Several diagrams: the chip selects the card, whose actions bar lists Open buttons; its own chip goes away.
  b.click(two.querySelector("text")); await tick();
  assert.equal(b.ui.getState("p").selectedEntityId,"a");
  assert.equal(b.$('.cmb-diagram-chip[data-for="a"]'),null);
  assert.equal(b.$(".cm-float"),null);
  for (const id of ["seq-a","wf-a"]) assert.ok(b.$(`[data-cm="diagram"][data-value="${id}"]:is(.cm-tree *, .cm-insp-actions *)`),id);
  // One diagram: the chip opens it.
  b.click(b.$('.cmb-diagram-chip[data-for="c"] text')); await tick();
  assert.match(b.requests.filter(r => r.url.includes("/pages/")).at(-1).url,/diagram=wf-c/);
});

test("a server with the grouped picture opens on it with no chart switch; chosen subsystems are drawn alone from one sorted area list", async t => {
  const b = board({grouped:true,regions:true});
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  let q = b.pages().at(-1);
  assert.equal(q.get("diagram"),"structure");
  assert.equal(q.has("level"),false);
  assert.equal(q.has("area"),false);
  assert.ok(b.$('.cm-viewport [data-node-id="n_a"]'));
  assert.equal(b.$(".cm-viewport .cmb-card"),null);
  assert.match(b.$(".cm-viewport").textContent,/saves/);
  assert.equal(b.$(".cm-charts"),null);
  assert.equal(b.$('[data-cm="chart"]'),null);
  assert.equal(b.$('[data-cm="back-architecture"]'),null,"Architecture needs no way back");
  const pill = v => b.$(`.cm-area-pills [data-cm="area"][data-value="${v}"]`);
  b.click(pill("data")); await tick();
  assert.equal(b.pages().at(-1).get("area"),"data");
  b.click(pill("core")); await tick();
  q = b.pages().at(-1);
  assert.equal(q.get("diagram"),"structure");
  assert.equal(q.get("area"),"core,data","one canonical, sorted list");
  assert.deepEqual(["front","core","data"].map(v => pressed(pill(v))),["false","true","true"]);
  assert.match(b.$(".cm-area-label").textContent,/2 selected/);
  const count = b.pages().length;
  b.click(pill("data")); await tick();
  assert.equal(b.pages().at(-1).get("area"),"core");
  b.click(pill("data")); await tick();
  assert.equal(b.pages().length,count+1,"the same choice again comes from the cache");
  b.click(pill("")); await tick();
  assert.equal(b.pages().length,count+1,"so does the whole picture");
  assert.equal(pressed(pill("")),"true");
  b.click(pill("front")); await tick(); b.click(pill("core")); await tick(); b.click(pill("data")); await tick();
  assert.equal(pressed(pill("")),"true","every subsystem is All");
  assert.deepEqual([...b.ui.getState("p").areas],[]);
});

test("on the grouped picture a changed module's box is marked; a module's saved diagram has one clear way back to Architecture", async t => {
  const b = board({grouped:true,stub:false,regions:true,moduleDiagrams:[{id:"wf-b",entityId:"b",type:"workflow",name:"Store flow"}]});
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  b.ui.onEvent("code-map-updated",{projectId:"p",versionId:"v1",staleOnly:true,stalePages:{},freshnessByPage:{root:{state:"changed"}},
    moduleChanges:{b:{codeChanged:true,subMapChanged:false,changedFiles:["src/store.js"]}}});
  await tick();
  assert.ok(b.$('.cm-viewport [data-node-id="n_b"]').classList.contains("cm-stale"));
  assert.ok(!b.$('.cm-viewport [data-node-id="n_a"]').classList.contains("cm-stale"));
  b.click(b.$('.cm-area-pills [data-cm="area"][data-value="core"]')); await tick();
  b.click(b.$('.cm-tree [data-cm="diagram"][data-value="wf-b"]')); await tick();
  assert.equal(b.pages().at(-1).get("diagram"),"wf-b");
  const back = () => b.$('.cm-toolbar [data-cm="back-architecture"]');
  assert.ok(back());
  assert.match(back().textContent,/← Back to Architecture/);
  assert.match(b.$(".cm-toolbar .cm-diagram-label").textContent,/Store · Workflow/);
  assert.equal(b.$(".cm-area-pills"),null,"no subsystem filter on a module's own diagram");
  assert.equal(b.$(".cm-question"),null,"the label replaces the question row");
  assert.equal(b.ui.getState("p").selectedEntityId,"b");
  b.click(back()); await tick();
  assert.equal(b.ui.getState("p").diagramId,"structure");
  assert.equal(b.ui.getState("p").selectedEntityId,"b","the module stays selected");
  assert.deepEqual([...b.ui.getState("p").areas],["core"],"and the chosen subsystems stay");
  assert.equal(b.pages().at(-1).get("area"),"core");
  assert.ok(b.$('.cm-viewport [data-node-id="n_b"]'));
  // Escape first clears the module, then leaves the saved diagram.
  b.click(b.$('.cm-tree [data-cm="diagram"][data-value="wf-b"]')); await tick();
  b.key(b.$(".cm-viewport"),"Escape"); await tick();
  assert.equal(b.ui.getState("p").selectedEntityId,null);
  assert.equal(b.ui.getState("p").diagramId,"wf-b");
  b.key(b.$(".cm-viewport"),"Escape"); await tick();
  assert.equal(b.ui.getState("p").diagramId,"structure");
});

test("secondary actions wait in one More menu that closes after a choice or an outside click; agent notes open from it", async t => {
  const b = board({notes:[{message:"Two stores look alike."}]});
  const off = b.ui.registerToolbarHook("test",el => { el.innerHTML = '<button type="button" data-cm="markup-open">Markup on Canvas</button>'; });
  t.after(() => { off(); b.ui.unmount(); });
  await b.mount({pageId:"root"});
  const more = () => b.$(".cm-toolbar details.cm-more-menu");
  assert.ok(more());
  const summary = more().querySelector("summary");
  assert.equal(summary.textContent.trim(),"More");
  assert.equal(summary.getAttribute("aria-label"),"More actions");
  assert.equal(more().hasAttribute("open"),false);
  for (const sel of ['[data-cm="refresh"]','[data-cm="save"][data-value="png"]','[data-cm="save"][data-value="pdf"]','.cm-toolbar-hooks [data-cm-slot="test"]'])
    assert.ok(more().querySelector(sel),sel);
  assert.match(more().textContent,/Update map.*Download picture.*Download PDF/s);
  assert.equal(b.$('.cm-top [data-cm="refresh"]').hidden,true,"an up-to-date map keeps Update map in the menu");
  assert.equal(b.$('[data-cm="sync-all"]'),null);
  assert.equal(b.$(".cm-status").hidden,true);
  assert.equal(b.$('[data-cm="open"]'),null,"Open Code map is for Home");
  more().setAttribute("open","");
  b.click(more().querySelector('[data-cm="markup-open"]'));
  assert.equal(more().hasAttribute("open"),false,"a choice closes it");
  more().setAttribute("open","");
  b.click(b.$(".cm-heading h2"));
  assert.equal(more().hasAttribute("open"),false,"an outside click closes it");
  // Notes from the agent: hidden until chosen.
  assert.equal(b.$(".cm-notes"),null);
  const toggle = () => more().querySelector('[data-cm="toggle-notes"]');
  assert.match(toggle().textContent,/Notes from the agent.*\(1\)/);
  b.click(toggle()); await tick();
  assert.match(b.$(".cm-notes").textContent,/Two stores look alike/);
  b.click(toggle()); await tick();
  assert.equal(b.$(".cm-notes"),null);
  const plain = board();
  t.after(() => plain.ui.unmount());
  await plain.mount({pageId:"root"});
  assert.equal(plain.$('[data-cm="toggle-notes"]'),null,"no notes, no toggle");
});



test("left tree nests leaves and child pages inside .cm-children, lists saved diagrams directly, and leaves actions to the bar under the picture", async t => {
  const b = board({moduleDiagrams:[{id:"wf-c",entityId:"c",type:"workflow"},{id:"seq-b",entityId:"b",type:"sequence"}]});
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  // 1. Leaves and child pages share the same .cm-children container under their parent branch.
  const kids = b.$(".cm-tree .cm-branch > .cm-children");
  assert.ok(kids,"open branch wraps children in .cm-children");
  assert.ok(kids.querySelector(':scope > .cm-leaf > [data-cm="entity"][data-value="a"]'),"leaf entity is direct child of .cm-children");
  assert.ok(kids.querySelector(':scope > .cm-branch > .cm-pair > [data-cm="page"][data-value="child"]'),"child page is sibling of leaves in .cm-children");

  // 2. Saved diagrams appear directly under their owning module before selecting anything, and clicking opens them.
  const leafC = b.$('.cm-tree .cm-leaf:has([data-cm="entity"][data-value="c"])');
  const diagC = leafC.querySelector('.cm-tree-diag[data-cm="diagram"][data-value="wf-c"]');
  assert.ok(diagC,"saved workflow entry shown under leaf module C in left tree");
  assert.match(diagC.textContent,/Workflow/);
  const branchChild = b.$('.cm-tree .cm-branch:has(> .cm-pair [data-cm="page"][data-value="child"])');
  const diagB = branchChild.querySelector(':scope > .cm-tree-diags .cm-tree-diag[data-cm="diagram"][data-value="seq-b"]');
  assert.ok(diagB,"saved sequence entry shown under child page module B in left tree");
  assert.equal(b.$(".cm-tree .cm-tree-actions"),null,"no tree action buttons");

  // Clicking the diagram entry directly opens it.
  b.click(diagC); await tick();
  assert.match(b.requests.filter(r => r.url.includes("/pages/")).at(-1).url,/diagram=wf-c/);

  // 3. Selecting a leaf module highlights it in the tree; its actions sit under the picture, never in the tree.
  b.click(b.$('.cm-tree [data-cm="entity"][data-value="a"]')); await tick();
  const leafA = b.$('.cm-tree .cm-leaf.is-selected');
  assert.ok(leafA.querySelector('[data-cm="entity"][data-value="a"]'));
  assert.equal(b.$(".cm-tree-actions"),null);
  const actsA = b.$(".cm-stage .cm-inspector .cm-insp-actions");
  assert.ok(actsA,"the selected module's actions sit right under the picture");
  assert.ok(actsA.querySelector('[data-cm="generate-diagram"][data-value="sequence"]'));
  assert.ok(actsA.querySelector('[data-cm="generate-diagram"][data-value="workflow"]'));
  assert.ok(actsA.querySelector('[data-cm="task"]'));

  // 4. Selecting a child-page module (B) on the map highlights its tree row; its actions are under the picture.
  b.click(b.$('.cmb-card[data-entity="b"]')); await tick();
  const selBranch = b.$('.cm-tree .cm-branch:has(> .cm-pair.is-selected [data-cm="page"][data-value="child"])');
  assert.ok(selBranch,"child page pair highlighted when its module is selected");
  assert.equal(b.$(".cm-tree-actions"),null);
  const actsB = b.$(".cm-inspector .cm-insp-actions");
  assert.ok(actsB.querySelector('[data-cm="page"][data-value="child"]'),"offers Map this part / Open its map");
  assert.ok(actsB.querySelector('[data-cm="task"]'),"offers New task with this module");
});

test("Markup on Canvas sits in the More menu on the Code map page; its hook draws nothing on Home", async t => {
  const b = board();
  vm.runInContext(source("code-map-markup"),b.ctx);
  t.after(() => b.ui.unmount());
  await b.mount({pageId:"root"});
  assert.ok(b.$('.cm-toolbar .cm-more-menu .cm-toolbar-hooks [data-cm="markup-open"]'));
  let hook;
  const real = b.window.CodeMapUI;
  b.window.CodeMapUI = {registerToolbarHook:(_,fn) => { hook = fn; },registerSheetSlot(){}};
  vm.runInContext(source("code-map-markup"),b.ctx);
  b.window.CodeMapUI = real;
  const host = b.document.createElement("div");
  hook(host,{view:"home",projectId:"p"});
  assert.equal(host.innerHTML,"");
  hook(host,{view:"code-map",projectId:"p"});
  assert.match(host.textContent,/Markup on Canvas/);
});

test("excluding a selected module's subsystem clears its selection, actions bar and open file panel", async t => {
  for (const grouped of [true,false]) {
    const b = board({grouped,regions:true,moduleDiagrams:[{id:"wf-a",entityId:"a",type:"workflow",name:"Home flow"}]});
    t.after(() => b.ui.unmount());
    await b.mount({pageId:"root"});
    const pill = v => b.$(`.cm-area-pills [data-cm="area"][data-value="${v}"]`);
    b.click(grouped ? b.$('[data-node-id="n_a"]') : b.$('.cmb-card[data-entity="a"]')); await tick();
    assert.equal(b.ui.getState("p").selectedEntityId,"a");
    assert.ok(b.$('.cm-inspector [data-cm="generate-diagram"][data-value="sequence"]'));
    b.click(b.$('[data-cm="to-files"]')); await tick();
    assert.ok(b.$(".cm-files"),"files panel opened for Home");
    // Including Front keeps Home selected and its files open.
    b.click(pill("front")); await tick();
    b.click(pill("core")); await tick();
    assert.equal(b.ui.getState("p").selectedEntityId,"a");
    assert.ok(b.$(".cm-inspector"));
    assert.ok(b.$(".cm-files"));
    // Unchecking Front leaves only Core, so Home and its file panel clear immediately.
    b.click(pill("front")); await tick();
    assert.equal(b.ui.getState("p").selectedEntityId,null);
    assert.equal(b.$(".cm-inspector"),null);
    assert.equal(b.$(".cm-files"),null);
    assert.equal(b.$('.cm-tree .cm-leaf.is-selected'),null);
    // Direct single-subsystem filter from All subsystems also clears an excluded module and its files.
    b.click(pill("")); await tick();
    b.click(grouped ? b.$('[data-node-id="n_a"]') : b.$('.cmb-card[data-entity="a"]')); await tick();
    b.click(b.$('[data-cm="to-files"]')); await tick();
    b.click(pill("core")); await tick();
    assert.equal(b.ui.getState("p").selectedEntityId,null);
    assert.equal(b.$(".cm-inspector"),null);
    assert.equal(b.$(".cm-files"),null);
    // Returning to Architecture from an excluded module's saved diagram clears that module too.
    b.click(b.$('.cm-tree [data-cm="diagram"][data-value="wf-a"]')); await tick();
    assert.equal(b.ui.getState("p").selectedEntityId,"a");
    b.click(b.$('.cm-toolbar [data-cm="back-architecture"]')); await tick();
    assert.deepEqual([...b.ui.getState("p").areas],["core"]);
    assert.equal(b.ui.getState("p").selectedEntityId,null);
    assert.equal(b.$(".cm-inspector"),null);
    b.ui.unmount();
  }
});

test("a missing Architecture diagram attempts at most one fallback before showing an actionable error", async t => {
  // 1. Only the grouped Structure diagram is 404: one fallback to the board succeeds.
  const partial = board({grouped:true});
  t.after(() => partial.ui.unmount());
  const partialApi = partial.ctx.api;
  partial.ctx.api = async (url,opts) => {
    if (url.includes("/pages/") && new URLSearchParams(url.split("?")[1]).get("diagram") === "structure") {
      partial.requests.push({url,opts});
      throw Object.assign(new Error("Structure diagram missing"),{status:404});
    }
    return partialApi(url,opts);
  };
  await partial.mount({pageId:"root"});
  assert.deepEqual(partial.pages().map(q => q.get("diagram")),["structure","board"]);
  assert.ok(partial.$(".cm-viewport .cmb-card"),"board fallback rendered");
  assert.equal(partial.$(".cm-alert"),null);

  // 2. Every /pages/ request returns 404: stops after one fallback (2 total requests) and shows Retry + Update map.
  const b = board({grouped:true});
  t.after(() => b.ui.unmount());
  const realApi = b.ctx.api;
  let failing = true;
  b.ctx.api = async (url,opts) => {
    if (failing && url.includes("/pages/")) {
      b.requests.push({url,opts});
      throw Object.assign(new Error("Code map page or diagram not found."),{status:404});
    }
    return realApi(url,opts);
  };
  await b.mount({pageId:"root"});
  await tick(10);
  assert.deepEqual(b.pages().map(q => q.get("diagram")),["structure","board"],"at most one fallback attempt, never identical endless retries");
  assert.equal(b.$(".cm-alert .cm-notice-title")?.textContent,"Could not load code map");
  assert.equal(b.$(".cm-alert .cm-notice-detail")?.textContent,"Code map page or diagram not found.");
  assert.ok(b.$('.cm-alert [data-cm="reload"]'),"alert offers Retry");
  assert.ok(b.$('.cm-fallback [data-cm="reload"]'),"fallback offers Retry");
  assert.ok(b.$('.cm-fallback [data-cm="refresh"]'),"fallback offers Update map");
  assert.equal(b.$('[data-cm="back-architecture"]'),null,"does not strand on Back to Architecture");
  // Retry recovers cleanly once the diagram is available again.
  failing = false;
  b.click(b.$('.cm-alert [data-cm="reload"]')); await tick();
  assert.equal(b.pages().at(-1).get("diagram"),"structure");
  assert.ok(b.$('.cm-viewport [data-node-id="n_a"]'));
  assert.equal(b.$(".cm-alert"),null);

  // 3. After viewing a diagram, a 404 fallback that shifts viewport width does not clobber the error via ResizeObserver.
  let roCallback;
  b.ctx.ResizeObserver = class { constructor(fn) { roCallback = fn; } observe() {} disconnect() {} };
  await b.mount({pageId:"root"});
  failing = true;
  await b.ui.refresh("p",{force:true});
  await tick(6);
  const callsAfterFail = b.pages().length;
  b.ctx.window.innerWidth = 920;
  roCallback?.();
  for (const timer of b.timers.splice(0)) timer.fn();
  await tick(4);
  assert.equal(b.pages().length,callsAfterFail,"resize while in error state does not trigger extra requests");
  assert.equal(b.$(".cm-alert .cm-notice-title")?.textContent,"Could not load code map");
});
