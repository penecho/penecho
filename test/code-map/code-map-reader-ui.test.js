require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const {parseHTML} = require("../helpers/dom.js");
const fs = require("node:fs");
const vm = require("node:vm");
const source = require("../helpers/source.js").page;
const tick = () => new Promise(resolve => setImmediate(resolve));

function reader({empty=false,zh=false,broken=false,hosted=false,stub=false,stale=false,v2=false,freshness=null,files=null,svgSize=[400,200]}={}) {
  const {document,window} = parseHTML("<html><body></body></html>");
  const p = {id:"p",name:"Repo",codePaths:["/src"],lines:empty?[]:[{}]};
  const S = {thisComputer:true,cur:p.id,projects:[p],route:{view:"home"}};
  const requests = [], routes = [];
  const entities = [{id:"a",displayName:"Home",responsibility:"Entry"},{id:"b",displayName:"Store",childPageId:"child"}];
  if (v2) entities.push({id:"c",displayName:"Stock",childPageId:"child2"},{id:"d",displayName:"Docs",childPageId:"docs"});
  const diagrams = v2 ? [{id:"flow",type:"workflow",name:"Place an order"},{id:"structure",type:"architecture",name:"Structure"}]
    : [{id:"board",type:"board",name:"Layers"},{id:"flow",type:"workflow",name:"Save flow"}];
  const svg = `<svg width="${svgSize[0]}" height="${svgSize[1]}"><path data-edge-id="e" data-from="x" data-to="y"/><g data-node-id="x" data-entity-id="a"><rect data-node-box=""/></g><g data-node-id="y" data-entity-id="b" data-drill-page="child"/>`+
    (v2 ? '<g data-node-id="z" data-entity-id="c" data-drill-page="child2"/><g data-drill-badge="z" data-entity-id="c" data-drill-page="child2"><text>+</text></g>' : '')+
    '<g data-drill-badge="y" data-entity-id="b" data-drill-page="child"><text>+</text></g></svg>';
  // Mutable server state: tests flip page states and versions as a real server would.
  const fx = {version:"v1",freshness,moduleDiagrams:[],nodes:[{pageId:"root",title:"Repo",entities},{pageId:"child",parentPageId:"root",parentEntityId:"b",title:"Store",state:stub?"stub":"ready",entities:[]}]};
  if (v2) fx.nodes[1].state = "stub", fx.nodes.push(
    {pageId:"child2",parentPageId:"root",parentEntityId:"c",title:"Stock",state:"stub",entities:[]},
    {pageId:"docs",parentPageId:"root",parentEntityId:"d",title:"Docs",state:"ready",entities:[]});
  fx.ready = id => { fx.nodes.find(n=>n.pageId===id).state = "ready"; };
  const ctx = vm.createContext({window,document,S,HOSTED:hosted,EMBED:false,URLSearchParams,console,setInterval,clearInterval,clearTimeout,
    localStorage:{getItem:key=>zh && key==="penecho-language"?"zh":null},project:()=>p,
    go:r=>routes.push(r),syncHash(){},pathFor:id=>"/projects/"+id,
    homeShape:()=>empty?"empty":"full",requestAnimationFrame(){},can:()=>true,SYNC_WHY:"",
    api:async (url,opts)=>{
      requests.push({url,opts});
      const [path,query] = url.split("?"), q = new URLSearchParams(query);
      assert.ok(path.startsWith("/projects/p/code-map"));
      if (path.endsWith("/code-map")) return {eligible:true,state:empty?"empty":"ready",rootPageId:"root",currentVersionId:empty?null:fx.version,
        sourceRoots:[{rootId:"r",label:"repo-src",isGit:true,branch:"main"}],stalePages:{},activeJobs:[],...(fx.freshness ? {freshnessByPage:fx.freshness} : {})};
      if (path.endsWith("/tree")) return {nodes:fx.nodes.map(n=>({...n}))};
      if (path.endsWith("/render")) return {svg};
      if (path.endsWith("/code-map/views")) return {views:[]};
      if (path.endsWith("/code-map/live")) return {tasks:[],entities:{},layers:{}};
      if (path.endsWith("/generate")) return {job:{...opts.body,jobId:v2?"j-"+opts.body.pageId:"j",phase:"running",steps:[],startedAt:new Date().toISOString()}};
      if (path.endsWith("/cancel")) return {cancelled:true};
      if (path.endsWith("/check-stale")) return {checkedAt:"2026-12-14T10:45:00.000Z",stalePages:{},changedFilesCount:0};
      assert.match(path,/\/pages\//);
      const pageId = path.split("/").pop(), node = fx.nodes.find(n=>n.pageId===pageId);
      return {versionId:fx.version,stale,page:{pageId,parentPageId:node?.parentPageId,title:node?.title || "Repo",entities,diagrams,moduleDiagrams:fx.moduleDiagrams,
          ...(v2 ? {schemaVersion:2,purpose:"Takes orders from the web shop and charges the card."} : {})},
        activeDiagram:{...fx.moduleDiagrams.find(d=>d.id===q.get("diagram")),id:q.get("diagram")||diagrams[0].id,svg:broken?null:fx.svg || svg},
        files:files || [{rootId:"r",path:"src/home.js",entityIds:["a"],tier:"direct_def",inboundRefCount:null}]};
    }});
  for (const name of "fvBackTo fvPendingTry recentLinesHTML homeStatisticsHTML skillOfferHTML lineWarningsHTML showsMap belowHTML emptyWhereHTML emptyAgentsHTML composerHTML ic skillPairHTML examplesHTML legendHTML".split(" ")) ctx[name]=()=>"";
  S.presets={presets:[{id:"one",agent:"codex",name:"Codex",available:true,answers:true}]};
  const create=document.createElement.bind(document);
  document.createElement=(tag,...args)=>{
    const el=create(tag,...args);
    if(tag==="dialog") {
      el.showModal=()=>el.setAttribute("open","");
      el.close=()=>el.dispatchEvent(new window.Event("close"));
    }
    return el;
  };
  ctx.av=()=>"";
  const find=source("find");
  vm.runInContext(find.slice(find.indexOf("const askPresets ="),find.indexOf("const findAgentHTML =")),ctx);
  const pages = source("pages"), main = source("main");
  vm.runInContext(source("core").split("\n").find(l=>l.startsWith("const esc ="))+"\n"+source("i18n")+"\n"+source("code-map-board")+"\n"+source("code-map")+"\n"+
    pages.slice(pages.indexOf("function emptyHTML("),pages.indexOf("// A file on its own"))+
    main.slice(main.indexOf("function routeToHash("),main.indexOf("\n}",main.indexOf("function hashToRoute("))+2),ctx);
  const ui=window.CodeMapUI, $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
  async function mount(view="code-map",route={}) {
    S.route={view,...route};
    document.body.innerHTML=view==="home"?ctx.homeHTML(p):ctx.codeMapPageHTML(p);
    await ui.mount(p,S.route);
    await tick();
  }
  const click = el=>el.dispatchEvent(new window.Event("click",{bubbles:true}));
  const confirm = (preset="one")=>{
    const radio = $(`dialog [data-cm-preset="${preset}"]`);
    assert.ok(radio, "expected agent option "+preset);
    for (const r of $$('dialog input[name="agent"]')) { r.checked = r === radio; if (r === radio) r.setAttribute("checked",""); else r.removeAttribute("checked"); }
    $("dialog form").dispatchEvent(new window.Event("submit",{bubbles:true,cancelable:true}));
  };
  const job = (jobId,data)=>ui.onEvent("code-map-job",JSON.stringify({projectId:"p",jobId,...data}));
  return {p,ui,ctx,$,$$,mount,requests,routes,document,fx,click,confirm,job};
}

test("empty Code map page shows source facts, generation and cancellation",async t=>{
  const {mount,$,requests,ui,confirm}=reader({empty:true});
  t.after(()=>ui.unmount());
  await mount();
  assert.match($("#codeMap").textContent,/repo-src/);
  assert.equal($('[data-cm="later"]'),null);
  $('[data-cm="generate"]').click(); confirm("one"); await tick();
  assert.equal(requests.at(-1).opts.body.mode,"init");
  $('[data-cm="cancel"]').click(); await tick();
  assert.ok(requests.some(r=>r.url.endsWith("/jobs/j/cancel")));
});

test("Home has no Code map diagram; a deep-linked flowchart has one way back to Architecture and the page is remembered",async()=>{
  const {p,mount,$,ctx,ui,requests}=reader();
  assert.doesNotMatch(ctx.homeHTML(p),/hmCodeMap|code-map|Loading code map/);
  const empty=reader({empty:true});
  assert.doesNotMatch(empty.ctx.homeHTML(empty.p),/hmCodeMap|code-map|Loading code map/);
  await mount("home");
  assert.equal(requests.length,0);
  assert.equal($("#hmCodeMap"),null);
  assert.equal($("#codeMap"),null);
  const route=ctx.hashToRoute("#p/code-map/child/flow").route;
  assert.equal(ctx.routeToHash(route),"p/code-map/child/flow");
  await mount("code-map",route);
  for(const s of [".cm-tree",".cm-viewport svg"]) assert.ok($(s),s);
  assert.equal($(".cm-files"),null,"files wait until asked for");
  assert.equal($('[data-cm="direction"]'),null);
  assert.equal($('[data-cm="level"]'),null);
  assert.equal($('[data-cm="view"]'),null);
  assert.match(requests.at(-1).url,/diagram=flow/);
  const back=$('.cm-toolbar [data-cm="back-architecture"]');
  assert.ok(back,"a non-architecture picture offers the way back");
  assert.match($(".cm-toolbar .cm-diagram-label").textContent,/Save flow/);
  back.click(); await tick();
  assert.match(requests.at(-1).url,/diagram=board/);
  assert.match(requests.at(-1).url,/level=modules/);
  assert.doesNotMatch(requests.at(-1).url,/direction=/);
  assert.equal($('[data-cm="back-architecture"]'),null);
  await mount("home"); await mount("code-map");
  const state=ui.getState("p");
  assert.deepEqual([state.pageId,state.diagramId,state.level],["child","board","modules"]);
});

test("entity and file selection, task target, hooks and pinned mini-map",async()=>{
  const {mount,$,ui,requests,routes,document,ctx}=reader();
  const click = el=>el.dispatchEvent(new ctx.window.Event("click",{bubbles:true}));
  const offHook=ui.registerToolbarHook("test",(el,s)=>{el.textContent=s.versionId;});
  const offSlot=ui.registerSheetSlot("test",(el,s)=>{el.textContent=s.diagramId;});
  await mount("code-map");
  assert.match($(".cm-toolbar .cm-more-menu .cm-toolbar-hooks").textContent,/v1/);
  assert.match($(".cm-sheet").textContent,/board/);
  click($('[data-node-id="x"]')); await tick();
  assert.match(requests.at(-1).url,/entity=a/);
  assert.ok($("[data-edge-id].cm-linked"));
  $('[data-cm="task"]').click();
  assert.equal(JSON.stringify(routes.at(-1)),JSON.stringify({view:"newline",mapTargets:["a"]}));
  $('[data-cm="to-files"]').click(); await tick();
  $('[data-cm="file"]').click();
  assert.ok($('[data-node-id="x"].cm-hit'));
  offHook(); offSlot();
  const host=document.createElement("div");
  let picked;
  await ui.renderMiniMap(host,{projectId:"p",versionId:"old",pageId:"root",diagramId:"arch",width:400,highlights:{targetIds:["a"]},onEntityClick:id=>picked=id});
  assert.match(requests.at(-1).url,/version=old/);
  click(host.querySelector(".cm-target")); assert.equal(picked,"a");
});

test("local projects only, no map mount or reads on excluded pages",async()=>{
  assert.equal(reader().ui.isEligible({vault:{code:[{path:"/src"}]}}),true);
  assert.equal(reader({hosted:true}).ui.isEligible({codePaths:["a"]}),false);
  for(const flags of [{myCanvases:true},{quickLines:true},{codePaths:[]}]){
    const {p,mount,$,requests}=reader();
    Object.assign(p,flags); await mount();
    assert.equal($("#hmCodeMap"),null); assert.equal($("#codeMap"),null); assert.equal(requests.length,0);
  }
});

test("Chinese fallback keeps entity names and paths intact, supports extra phrases",async()=>{
  const {ctx,mount,$}=reader({zh:true,broken:true});
  await mount("code-map");
  ctx.linesAddPhrases({"Extension action":"扩展操作"});
  assert.equal(ctx.linesT("Extension action"),"扩展操作");
  ctx.linesTranslateTree(ctx.document.body);
  assert.match($(".cm-files").textContent,/关键文件.*src\/home.js/s);
  assert.match($(".cm-viewport").textContent,/Home/);
  assert.ok($(".cm-toolbar").textContent.includes(ctx.linesT("Fit")),"zoom words are translated");
  assert.match($(".cm-more-menu summary").textContent,/更多/);
});

test("stub drill uses the current version and SSE failure leaves the old reader usable for retry",async t=>{
  const {mount,ctx,ui,$,requests,confirm}=reader({stub:true,stale:true});
  t.after(()=>ui.unmount());
  await mount("code-map");
  assert.match($(".cm-status").textContent,/Source changed/);
  $('[data-drill-badge="y"]').dispatchEvent(new ctx.window.Event("click",{bubbles:true})); confirm("one");
  await tick();
  const body=()=>JSON.parse(JSON.stringify(requests.at(-1).opts.body));
  assert.deepEqual(body(),{preset:"one",mode:"drill",pageId:"child",baseVersionId:"v1",language:"en"});
  ui.onEvent("code-map-job",JSON.stringify({projectId:"p",jobId:"j",phase:"validate",steps:[{label:"Validate evidence and diagrams",status:"active"}]}));
  assert.match($(".cm-progress").textContent,/Validate evidence/);
  assert.ok($(".cm-progress time"));
  ui.onEvent("code-map-job",JSON.stringify({projectId:"p",jobId:"j",phase:"failed",error:"No evidence"}));
  assert.match($(".cm-progress").textContent,/No evidence/);
  assert.ok($(".cm-viewport svg"));
  $('[data-cm="retry"]').click(); confirm("one");await tick();
  assert.deepEqual(body(),{preset:"one",mode:"drill",pageId:"child",baseVersionId:"v1",language:"en"});
});

test("sort and refresh use the page contract, old responses cannot replace a later selection",async t=>{
  const {mount,ctx,ui,$,requests,confirm,click}=reader();
  t.after(()=>ui.unmount());
  await mount("code-map");
  const api=ctx.api;
  let release;
  ctx.api=(url,options)=>url.includes("entity=a") ? new Promise(resolve=>{release=()=>resolve(api(url,options));}) : api(url,options);
  click($('[data-node-id="x"]'));
  click($('[data-node-id="y"]'));await tick();
  release();await tick();
  assert.equal(ui.getState("p").selectedEntityId,"b");
  ctx.api=api;
  click($('[data-node-id="x"]'));await tick();
  $('[data-cm="to-files"]').click();await tick();
  const sort=$("[data-cm-sort]");
  sort.querySelector("[selected]").removeAttribute("selected");
  sort.querySelector('[value="links"]').setAttribute("selected","");
  sort.dispatchEvent(new ctx.window.Event("change",{bubbles:true}));await tick();
  assert.match(requests.at(-1).url,/sort=links/);
  $('[data-cm="refresh"]').click(); confirm("one");await tick();
  assert.equal(requests.at(-1).opts.body.mode,"refresh");
});

test("a failed initial diagram request recovers module and file lists from the validated Auto size",async()=>{
  const {mount,ctx,$}=reader();
  const api=ctx.api;
  ctx.api=async (url,options)=>{
    if (url.includes("/pages/") && url.includes("diagram=flow")) throw Object.assign(new Error("Layout failed"),{status:500});
    return api(url,options);
  };
  await mount("code-map",{pageId:"root",diagramId:"flow"});
  assert.match($(".cm-fallback").textContent,/Home/);
  assert.match($(".cm-files").textContent,/src\/home.js/);
  assert.equal($(".cm-viewport svg"),null);
});

async function delayedStart(t) {
  const r=reader({empty:true}), {ctx,ui,mount,$,requests}=r;
  t.after(()=>ui.unmount());
  let release, advance;
  let now=Date.now();
  ctx.Date=class extends Date { static now(){return now;} };
  ctx.setInterval=fn=>{advance=fn;return 1;};
  ctx.clearInterval=()=>{advance=null;};
  const api=ctx.api;
  ctx.api=(url,opts)=>url.endsWith("/generate") ? new Promise(resolve=>{
    release=()=>resolve({job:{...opts.body,jobId:"j",phase:"scan",startedAt:new Date(now).toISOString()}});
  }) : api(url,opts);
  await mount();
  $('[data-cm="generate"]').click(); r.confirm("one");
  return {...r,advance(){now+=2000;advance?.();},release:async()=>{release();await tick();},
    event:(phase,jobId="j")=>ui.onEvent("code-map-job",JSON.stringify({projectId:"p",pageId:"root",jobId,phase,steps:[{label:phase,status:"active"}]})),
    cancels:()=>requests.filter(r=>r.url.endsWith("/cancel")).map(r=>r.url)};
}

test("delayed generation counts startup time and keeps Cancel usable across remounts",async t=>{
  const {advance,$,mount,event,release,cancels}=await delayedStart(t);
  advance();
  assert.equal($(".cm-progress time").textContent,"0:02");
  await mount("code-map");
  $('[data-cm="cancel"]').click();
  assert.match($(".cm-progress").textContent,/Cancelling/);
  event("scan","other");
  event("validate");
  assert.deepEqual(cancels(),[]);
  await release();
  assert.deepEqual(cancels(),["/projects/p/code-map/jobs/j/cancel"]);
  assert.match($(".cm-progress").textContent,/Generation cancelled/);
});

test("delayed cancellation forwards once even after leaving the reader",async t=>{
  const {ui,$,release,cancels}=await delayedStart(t);
  assert.ok($('[data-cm="cancel"]'));
  $('[data-cm="cancel"]').click();
  ui.unmount();
  await release();
  assert.deepEqual(cancels(),["/projects/p/code-map/jobs/j/cancel"]);
});

test("early SSE progress survives the delayed scan response and elapsed time never resets",async t=>{
  const {advance,event,release,$}=await delayedStart(t);
  advance();
  event("validate");
  event("failed","other");
  await release();
  assert.match($(".cm-progress").textContent,/validate/);
  assert.equal($(".cm-progress time").textContent,"0:02");
});

test("early terminal SSE cannot be undone by a delayed generate response",async t=>{
  const {event,release,$,mount}=await delayedStart(t);
  event("failed");
  await mount("code-map");
  await release();
  assert.match($(".cm-progress").textContent,/Generation failed/);
  assert.equal($(".cm-progress time"),null);
});

test("a late cancel acknowledgement cannot overwrite completion in another view",async t=>{
  const {ctx,event,release,$,mount,advance}=await delayedStart(t);
  const api=ctx.api;
  let acknowledge;
  ctx.api=(url,opts)=>url.endsWith("/cancel") ? new Promise(resolve=>{acknowledge=resolve;}) : api(url,opts);
  $('[data-cm="cancel"]').click();
  await release();
  await mount("code-map");
  advance();
  assert.equal($(".cm-progress time").textContent,"0:02");
  assert.equal($('[data-cm="cancel"]').disabled,true);
  event("done");
  acknowledge({cancelled:true});
  await tick();
  assert.equal($(".cm-progress").textContent,"");
});

test("failed startup clears pending cancellation before retry",async t=>{
  const {ctx,mount,$,requests,ui,confirm}=reader({empty:true});
  t.after(()=>ui.unmount());
  await mount();
  const api=ctx.api;
  let rejectStart;
  ctx.api=(url,opts)=>url.endsWith("/generate") ? new Promise((_,reject)=>{rejectStart=reject;}) : api(url,opts);
  $('[data-cm="generate"]').click(); confirm("one");
  $('[data-cm="cancel"]').click();
  rejectStart(new Error("Scan failed"));
  await tick();
  assert.match($(".cm-progress").textContent,/Scan failed/);
  ctx.api=api;
  $('[data-cm="retry"]').click(); confirm("one");
  await tick();
  assert.equal($('[data-cm="cancel"]').disabled,false);
  assert.equal(requests.some(r=>r.url.endsWith("/cancel")),false);
});

test("same-version stale-only SSE updates freshness in place and clears old page flags",async()=>{
  const {ui,mount,$,requests}=reader({stale:true});
  await mount();
  const svg=$(".cm-viewport svg"), status=$(".cm-status"), count=requests.length;
  const update=stalePages=>ui.onEvent("code-map-updated",JSON.stringify({projectId:"p",versionId:"v1",staleOnly:true,stalePages}));
  update({child:{reason:"changed"}});
  await tick();
  assert.equal(requests.length,count);
  assert.equal(status.textContent,"Up to date");
  assert.equal(ui.getState("p").tree.nodes[1].stale,true);
  assert.ok($('.cm-tree [data-value="child"] .cm-stale'));
  update({root:{reason:"changed"}});
  assert.equal(status.textContent,"Source changed");
  assert.ok(status.classList.contains("cm-stale"));
  assert.equal(ui.getState("p").tree.nodes[1].stale,false);
  update({});
  assert.equal(status.textContent,"Up to date");
  assert.equal($(".cm-stale"),null);
  assert.equal($(".cm-status"),status);
  assert.equal($(".cm-viewport svg"),svg);
  assert.equal(requests.length,count);
});

test("same-version label edits and new versions still refresh the reader",async()=>{
  const {ui,mount,requests}=reader();
  await mount();
  for (const event of [{versionId:"v1"},{versionId:"v2",staleOnly:true}]) {
    const count=requests.length;
    ui.onEvent("code-map-updated",JSON.stringify({projectId:"p",stalePages:{},changedPageIds:["root"],...event}));
    await tick();
    assert.equal(requests.length,count+3);
  }
});

test("remote and embedded sessions never offer reader or Modules eligibility",async()=>{
  for(const mode of ["remote","embed","unknown"]) {
    const {ctx,p,ui,mount,$,requests}=reader();
    if (mode==="embed") ctx.EMBED={rail:true};
    else ctx.S.thisComputer=mode==="remote"?false:undefined;
    await mount();
    assert.equal(ui.isEligible(p),false);
    assert.equal($("#hmCodeMap"),null);
    assert.equal(requests.length,0);
  }
  const {ui}=reader();
  for (const p of [{codePaths:[""]},{vault:{code:[null,{}]}},{codePaths:["  "]}]) assert.equal(ui.isEligible(p),false);
});

test("Home never mounts the Code map reader or requests its API",async()=>{
  for (const flags of [{},{myCanvases:true},{quickLines:true},{codePaths:[]}]) {
    const {ctx,p,ui,mount,$,requests}=reader();
    Object.assign(p,flags);
    await mount("home");
    assert.equal($("#hmCodeMap"),null);
    assert.equal($("#codeMap"),null);
    assert.equal(requests.length,0);
    assert.equal(ui.getState(p.id).tree,null);
  }
});

test("Code map load error keeps a compact heading, a wrapping raw detail and a one-click Retry",async()=>{
  const {ctx,p,ui,mount,$,requests}=reader();
  await mount();
  const api=ctx.api;
  const message="Code map scan limit exceeded. Link a smaller source folder.";
  ctx.api=async()=>{throw Object.assign(new Error(message),{code:"SCAN_LIMIT"});};
  await ui.refresh(p.id);
  const box=$("#codeMap .cm-progress");
  const title=box.querySelector(".cm-notice-title"), detail=box.querySelector(".cm-notice-detail");
  assert.equal(title?.textContent,"Could not load code map");
  assert.equal(detail?.textContent,message);
  assert.ok(detail.closest("[data-no-i18n]"),"raw message stays untranslated");
  const retry=box.querySelector('[data-cm="reload"]');
  assert.ok(retry && !detail.contains(retry) && !title.contains(retry),"Retry sits apart from the text");
  assert.equal(box.textContent.split("Could not load code map").length,2,"heading appears once");
  ctx.api=async()=>{throw new Error("");};
  await ui.refresh(p.id);
  const empty=$("#codeMap .cm-progress");
  assert.equal(empty.querySelector(".cm-notice-detail"),null,"no detail repeats the heading");
  assert.equal(empty.textContent.split("Could not load code map").length,2);
  ctx.api=api;
  const before=requests.length;
  $('#codeMap [data-cm="reload"]').click();await tick();
  assert.ok(requests.length>before);
  assert.equal($("#codeMap .cm-notice-title"),null);
  const css=require("../helpers/source.js").source("apps/web/lines/code-map.css");
  assert.match(css,/\.cm-progress:not\(\.cm-running\):not\(:empty\)\s*\{[^}]*display:\s*flex[^}]*flex-wrap:\s*wrap/);
  assert.match(css,/\.cm-notice-title\s*\{[^}]*display:\s*block/);
  assert.match(css,/\.cm-notice-detail\s*\{[^}]*overflow-wrap:\s*anywhere/);
});

// ---------- Code map v2 · Part 3: purpose and main flow first, in-place drill, cached returns ----------

test("a v2 page omits the purpose paragraph and opens on the board with no chips or Flowchart",async()=>{
  const {mount,$,requests,ui}=reader({v2:true});
  await mount();
  const first=new URLSearchParams(requests.find(r=>r.url.includes("/pages/")).url.split("?")[1]);
  assert.equal(first.get("diagram"),"board");
  assert.equal(first.get("level"),"modules");
  assert.equal($(".cm-purpose"),null);
  assert.equal($(".cm-chips"),null);
  assert.equal($('[data-cm="diagram"][data-value="flow"]'),null);
  assert.equal($('[data-value="structure"]'),null);
  assert.equal(ui.getState("p").diagramId,"board");
  const html=$(".cm-work").innerHTML;
  const at=cls=>html.indexOf(cls);
  assert.ok(at("cm-toolbar")>-1 && at("cm-toolbar")<at("cm-viewport"));
  assert.equal(requests.some(r=>/\/code-map\/views/.test(r.url)),false);
  ui.unmount();
});

test("two stub clicks send two POSTs and both runs stay quiet without agent command logs",async t=>{
  const {mount,$,$$,ui,requests,click,confirm,job}=reader({v2:true});
  t.after(()=>ui.unmount());
  await mount("code-map");
  click($('[data-drill-badge="y"]')); confirm("one");
  click($('[data-drill-badge="z"]')); confirm("one");
  await tick();
  click($('[data-drill-badge="y"]'));
  await tick();
  const posts=requests.filter(r=>r.url.endsWith("/generate")).map(r=>r.opts.body.pageId);
  assert.deepEqual(posts,["child","child2"]);
  job("j-child",{pageId:"child",phase:"explore",agentName:"Claude Code",steps:[{label:"Explore the code",status:"active"}],
    activity:{now:"Reading src/billing/charge.js",recent:[{verb:"Read",target:"src/billing/charge.js"}]}});
  job("j-child2",{pageId:"child2",phase:"explore",agentName:"Codex",steps:[{label:"Check the map",status:"active"}],
    activity:{now:"Searching stock",recent:[{verb:"Grep",target:"src/stock/levels.js"}]}});
  const runs=$$(".cm-progress .cm-run");
  assert.equal(runs.length,2);
  const text=$(".cm-progress").textContent;
  for (const part of ["Store","Explore the code","Stock","Check the map"]) assert.ok(text.includes(part),part);
  assert.doesNotMatch(text,/src\/billing\/charge\.js|src\/stock\/levels\.js|Reading /,"working agent logs stay hidden");
  assert.deepEqual(runs.map(r=>r.title),["Claude Code","Codex"]);
  assert.equal($$(".cm-progress [data-cm=cancel]").length,2);
  assert.ok($('.cm-tree [data-value="child"] .cm-dot.cm-running'));
  assert.ok($('.cm-tree [data-value="child2"] .cm-dot.cm-running'));
  assert.ok($(".cm-viewport svg"),"the page stays readable while generating");
  const css=require("../helpers/source.js").source("apps/web/lines/code-map.css");
  const rule=css.match(/\.cm-dot\.cm-running\s*\{([^}]*)\}/);
  assert.ok(rule && /transparent/.test(rule[1]) && /border/.test(rule[1]) && !/animation/.test(rule[1]));
  assert.doesNotMatch(css,/@keyframes/);
});

test("a finished drill opens its page only if the person is still on the page it started from",async t=>{
  const {mount,$,ui,fx,click,confirm,job}=reader({v2:true});
  t.after(()=>ui.unmount());
  await mount("code-map");
  click($('[data-drill-badge="y"]')); confirm("one"); await tick();
  $('.cm-tree [data-cm="page"][data-value="docs"]').click(); await tick();
  assert.equal(ui.getState("p").pageId,"docs");
  fx.ready("child"); fx.version="v2";
  job("j-child",{pageId:"child",mode:"drill",phase:"done",resultVersionId:"v2"});
  await tick(); await tick();
  assert.equal(ui.getState("p").pageId,"docs");
  // Control: staying on the starting page does open the new page.
  $('.cm-top nav [data-value="root"]').click(); await tick();
  click($('[data-drill-badge="z"]')); confirm("one"); await tick();
  fx.ready("child2"); fx.version="v3";
  job("j-child2",{pageId:"child2",mode:"drill",phase:"done",resultVersionId:"v3"});
  await tick(); await tick();
  assert.equal(ui.getState("p").pageId,"child2");
});

test("breadcrumb, tree and Escape returns draw from the cache with zero requests",async t=>{
  const {mount,$,ui,requests,ctx}=reader({v2:true});
  t.after(()=>ui.unmount());
  await mount("code-map");
  $('.cm-tree [data-cm="page"][data-value="docs"]').click(); await tick();
  const count=requests.length;
  $('.cm-top nav [data-value="root"]').click(); await tick();
  assert.equal(ui.getState("p").pageId,"root");
  assert.ok($(".cm-viewport svg"));
  assert.equal($(".cm-purpose"),null);
  assert.match($(".cm-heading h2").textContent,/Repo/);
  $('.cm-tree [data-cm="page"][data-value="docs"]').click(); await tick();
  assert.equal(ui.getState("p").pageId,"docs");
  $(".cm-viewport").dispatchEvent(Object.assign(new ctx.window.Event("keydown",{bubbles:true}),{key:"Escape"}));
  await tick();
  assert.equal(ui.getState("p").pageId,"root");
  assert.equal(requests.length,count);
});

test("an answer that arrives after the person moved on is cached but not shown",async t=>{
  const {mount,$,ui,requests,ctx}=reader({v2:true});
  t.after(()=>ui.unmount());
  await mount("code-map");
  const api=ctx.api;
  let release;
  ctx.api=(url,opts)=>url.includes("/pages/docs") ? new Promise(resolve=>{release=()=>resolve(api(url,opts));}) : api(url,opts);
  $('.cm-tree [data-cm="page"][data-value="docs"]').click(); await tick();
  $('.cm-tree [data-cm="page"][data-value="root"]').click(); await tick();
  release(); await tick();
  assert.equal(ui.getState("p").pageId,"root","the late answer does not take over the screen");
  const count=requests.length;
  $('.cm-tree [data-cm="page"][data-value="docs"]').click(); await tick();
  assert.equal(ui.getState("p").pageId,"docs");
  assert.equal(requests.length,count,"the late answer was kept for the return");
});

test("a new versionId clears the page cache, a stale-only update does not",async t=>{
  const {mount,$,ui,requests,fx}=reader({v2:true});
  t.after(()=>ui.unmount());
  await mount("code-map");
  const openPage=async id=>{$(`.cm-tree [data-cm="page"][data-value="${id}"]`).click(); await tick();};
  await openPage("docs"); await openPage("root");
  let count=requests.length;
  ui.onEvent("code-map-updated",JSON.stringify({projectId:"p",versionId:"v1",staleOnly:true,stalePages:{docs:{reason:"changed"}},changedPageIds:["docs"]}));
  await tick();
  await openPage("docs");
  assert.equal(requests.length,count,"stale-only keeps the cache");
  assert.match($(".cm-status").textContent,/Source changed/,"cached page shows the new freshness");
  await openPage("root");
  fx.version="v2";
  ui.onEvent("code-map-updated",JSON.stringify({projectId:"p",versionId:"v2",stalePages:{},changedPageIds:["child"]}));
  await tick(); await tick();
  count=requests.length;
  await openPage("docs");
  const pageRequests=requests.slice(count).filter(r=>r.url.includes("/pages/"));
  assert.equal(pageRequests.length,1);
  assert.match(pageRequests[0].url,/version=v2/);
});

test("the empty state shows only root names and Generate",async()=>{
  const {mount,$,ctx}=reader({empty:true});
  const api=ctx.api;
  ctx.api=async(url,opts)=>url.endsWith("/code-map") ? {...await api(url,opts),scanSummary:{fileCount:23,languages:["JS"],topDirs:["lib"]}} : api(url,opts);
  await mount();
  const box=$("#codeMap");
  assert.match(box.textContent,/repo-src/);
  assert.ok($('[data-cm="generate"]'));
  assert.equal($('[data-cm="later"]'),null);
  assert.doesNotMatch(box.textContent,/23|Source files|JS|lib/);
  assert.doesNotMatch(box.textContent,/Architecture|Workflow|Sequence/);
  assert.equal($(".cm-kinds"),null);
});

test("the Inbound references sort option is hidden when no file has inbound data",async()=>{
  const open=async r=>{ r.click(r.$('[data-node-id="x"]')); await tick(); r.$('[data-cm="to-files"]').click(); await tick(); };
  const none=reader();
  await none.mount("code-map");
  await open(none);
  assert.equal(none.$('[data-cm-sort] option[value="inbound"]'),null);
  assert.ok(none.$('[data-cm-sort] option[value="links"]'));
  none.ui.unmount();
  const some=reader({files:[{rootId:"r",path:"src/home.js",entityIds:["a"],tier:"direct_def",inboundRefCount:3}]});
  await some.mount("code-map");
  await open(some);
  assert.ok(some.$('[data-cm-sort] option[value="inbound"]'));
  some.ui.unmount();
});

test("generation requests carry the reader language",async()=>{
  for (const zh of [false,true]) {
    const {mount,$,requests,ui,confirm}=reader({empty:true,zh});
    await mount();
    $('[data-cm="generate"]').click(); confirm("one"); await tick();
    const post=requests.find(r=>r.url.endsWith("/generate"));
    assert.equal(post.opts.body.language,zh?"zh":"en");
    ui.unmount();
  }
});

test("freshness is always visible with its check time and checks only the open page once",async t=>{
  const freshness={root:{state:"verified",checkedAt:"2026-12-14T10:42:00.000Z"},docs:{state:"unknown",reason:"Not generated from files yet"}};
  const {mount,$,$$,ui,requests}=reader({v2:true,freshness});
  t.after(()=>ui.unmount());
  await mount("code-map");
  assert.match($(".cm-status").textContent,/Cited files verified/);
  assert.ok($(".cm-status time"));
  assert.equal($(".cm-status").hidden,true,"a checked map stays quiet");
  assert.equal($('.cm-top [data-cm="refresh"]').hidden,true,"Update map waits in More while the map is current");
  assert.ok($('.cm-more-menu [data-cm="refresh"]'));
  const checks=()=>requests.filter(r=>r.url.endsWith("/check-stale")).map(r=>r.opts.body.pageIds);
  assert.deepEqual(JSON.parse(JSON.stringify(checks())),[["root"]]);
  $('.cm-tree [data-cm="page"][data-value="docs"]').click(); await tick();
  assert.match($(".cm-status").textContent,/Not yet verified/);
  $('.cm-top nav [data-value="root"]').click(); await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(checks())),[["root"],["docs"]]);
  ui.onEvent("code-map-updated",JSON.stringify({projectId:"p",versionId:"v1",staleOnly:true,stalePages:{root:{reason:"changed"}}}));
  assert.match($(".cm-status").textContent,/Source changed/);
  assert.equal($(".cm-status").hidden,false);
  assert.equal($('.cm-top [data-cm="refresh"]').hidden,false,"a changed map surfaces Update map beside its state");
  assert.equal($$(".cm-status").length,1);
});

test("failed, cancelled and conflicting generations keep the previous page readable",async()=>{
  for (const update of [{phase:"failed",error:"No evidence"},{phase:"cancelled"},{phase:"stale_conflict",error:"This module's page was replaced."}]) {
    const {mount,$,$$,ui,click,confirm,job}=reader({v2:true});
    await mount("code-map");
    $('[data-cm="refresh"]').click(); confirm("one"); await tick();
    job("j-root",{pageId:"root",...update});
    assert.ok($(".cm-viewport svg"),update.phase);
    assert.match($(".cm-heading h2").textContent,/Repo/);
    assert.ok($('[data-cm="retry"]'),update.phase);
    if (update.error) assert.ok($(".cm-progress").textContent.includes(update.error));
    click($('[data-drill-badge="y"]')); confirm("one"); await tick();
    assert.equal($$(".cm-progress .cm-run").length,1,"another page can still be generated");
    ui.unmount();
  }
});

test("map generation waits for confirmation with Start and cancellation sends nothing",async t=>{
  const {mount,ctx,ui,$,$$,requests,confirm}=reader({empty:true});
  t.after(()=>ui.unmount());
  const list=ctx.S.presets.presets, base=list[0];
  list.push({...base,id:"two",name:"Claude Code",agent:"claude",model:"sonnet",effort:"high"},
    {...base,id:"hidden",showInPicker:false},{...base,id:"offline",available:false},{...base,id:"write",answers:false});
  await mount("code-map");
  const posts=()=>requests.filter(r=>r.url.endsWith("/generate"));
  $('[data-cm="generate"]').click();
  assert.equal(posts().length,0);
  assert.equal($$("dialog [data-cm-preset]").length,2);
  assert.match($("dialog").textContent,/sonnet/);
  $("dialog [data-cancel]").click();
  assert.equal(posts().length,0);
  $('[data-cm="generate"]').click();
  confirm("two");
  assert.deepEqual(posts().map(r=>r.opts.body.preset),["two"]);
  assert.equal($("dialog"),null);
});

test("no answering agents leaves generation blocked with guidance",async t=>{
  const {mount,ctx,ui,$,requests}=reader({empty:true});
  t.after(()=>ui.unmount());
  ctx.S.presets.presets=[];
  await mount();
  $('[data-cm="generate"]').click();
  assert.match($("dialog").textContent,/Settings/);
  assert.equal(requests.some(r=>r.url.endsWith("/generate")),false);
});

test("large diagrams fit viewport width without inner scroll and phone layout keeps Fit visible",async t=>{
  const {mount,ctx,ui,$}=reader({v2:true,svgSize:[1400,900]});
  t.after(()=>ui.unmount());
  ctx.window.innerWidth = 375;
  ctx.window.innerHeight = 812;
  await mount("code-map");
  // A picture that is not the board sits in a fixed frame. On the full Code map page its frame fills the
  // remaining height, so a wide picture opens readable (no narrower than fit) and is dragged sideways.
  const view = $(".cm-viewport"), svg = $(".cm-viewport svg");
  const opened = parseInt(svg.style.width,10);
  assert.ok(opened > 576,`opens wider than the width fit: ${svg.style.width}`);
  assert.ok(view.classList.contains("cm-pan"));
  assert.match(view.style.height,/^\d+px$/);
  assert.match(svg.style.transform,/^translate\(/);
  // The wheel zooms at the pointer, past the opening size; a drag moves the picture and its click selects nothing.
  const at = svg.style.transform;
  view.onwheel({deltaY:-300,clientX:10,clientY:10,preventDefault(){}});
  assert.ok(parseInt(svg.style.width,10) > opened,svg.style.width);
  view.onwheel({deltaY:300,clientX:10,clientY:10,preventDefault(){}});
  assert.equal(parseInt(svg.style.width,10),opened);
  for (let i=0;i<4;i++) view.onwheel({deltaY:-300,clientX:300,clientY:200,preventDefault(){}});
  const before = svg.style.transform;
  view.onpointerdown({button:0,pointerId:1,clientX:300,clientY:200,target:svg});
  view.onpointermove({pointerId:1,clientX:260,clientY:170});
  assert.ok(view.classList.contains("is-dragging"));
  assert.notEqual(svg.style.transform,before);
  view.onpointerup({pointerId:1});
  assert.ok(!view.classList.contains("is-dragging"));
  $('[data-cm="zoom"][data-value="fit"]').click();
  assert.equal($('[data-cm="zoom"][data-value="fit"]').getAttribute("aria-pressed"),"true");
  assert.equal(svg.style.width,"576px","Fit shows the whole picture inside the phone width");
  assert.ok(at);
  assert.equal($(".cm-purpose"),null);
  const css = require("../helpers/source.js").source("apps/web/lines/code-map.css");
  assert.match(css,/\.cm-viewport\s*\{[^}]*overflow:\s*hidden[^}]*height:\s*auto/);
  assert.doesNotMatch(css,/\.cm-narrow\s+\.cm-view\s+\[data-value=fit\]\s*\{[^}]*display:\s*none/);
});

test("generate and update send only the current dialog's optional instructions",async t=>{
  for (const empty of [true,false]) {
    const {mount,ui,$,requests,confirm}=reader({empty});
    t.after(()=>ui.unmount());
    await mount("code-map");
    const open=()=>$('[data-cm="'+(empty?"generate":"refresh")+'"]').click();
    open();
    $("dialog textarea").value="discard me";
    $("dialog [data-cancel]").click();
    open();
    assert.equal($("dialog textarea").value,"");
    $("dialog textarea").value="  Show retries\n保留错误路径  ";
    confirm();
    const {body}=requests.find(r=>r.url.endsWith("/generate")).opts;
    assert.equal(body.mode,empty?"init":"refresh");
    assert.equal(body.instructions,"Show retries\n保留错误路径");
  }
});

test("leaf actions confirm scoped generation and open the generated diagram",async t=>{
  const {mount,$,ui,click,requests,confirm,job}=reader();
  t.after(()=>ui.unmount());
  await mount("code-map");
  click($('[data-node-id="x"]')); await tick();
  assert.ok($('[data-cm="generate-diagram"][data-value="workflow"]'));
  $('[data-cm="generate-diagram"][data-value="sequence"]').click();
  assert.match($("dialog").textContent,/Home/);
  assert.ok(!requests.some(r=>r.url.endsWith("/generate")));
  confirm(); await tick();
  const body=requests.find(r=>r.url.endsWith("/generate")).opts.body;
  assert.deepEqual([body.mode,body.diagramType,body.entityId,body.pageId],["diagram","sequence","a","root"]);
  job("j",{phase:"done",diagramId:"saved-seq"}); await tick();
  assert.equal(ui.getState("p").diagramId,"saved-seq");
});

test("a module's own flow keeps its colours: steps that all belong to the selected module are not marked",async t=>{
  const {mount,$,ui,fx,document}=reader();
  t.after(()=>ui.unmount());
  fx.moduleDiagrams=[{id:"detail-workflow-a",entityId:"a",type:"workflow"}];
  fx.svg='<svg width="400" height="200"><path data-edge-id="e" data-from="x" data-to="y"/><g data-node-id="x" data-entity-id="a"><rect data-node-box=""/></g><g data-node-id="y" data-entity-id="a"><rect data-node-box=""/></g></svg>';
  await mount("code-map",{pageId:"root",diagramId:"detail-workflow-a"});
  assert.equal(ui.getState("p").selectedEntityId,"a");
  assert.equal(document.querySelectorAll(".cm-viewport [data-node-id]").length,2);
  assert.equal($(".cm-viewport .cm-hit"),null);
  assert.equal($(".cm-viewport .cm-linked"),null);
});
test("opening a saved module diagram directly restores its owner and both actions",async t=>{
  const {mount,$,ui,fx}=reader();
  t.after(()=>ui.unmount());
  fx.moduleDiagrams=[{id:"detail-sequence-a",entityId:"a",type:"sequence"},{id:"detail-workflow-a",entityId:"a",type:"workflow"}];
  await mount("code-map",{pageId:"root",diagramId:"detail-workflow-a"});
  assert.equal(ui.getState("p").selectedEntityId,"a");
  assert.equal($(".cm-float"),null);
  assert.equal($(".cm-tree-actions"),null);
  assert.equal($('.cm-inspector .cm-insp-actions [data-cm="generate-diagram"]').textContent,"Regenerate workflow");
  assert.ok($('.cm-inspector .cm-insp-actions [data-cm="diagram"][data-value="detail-sequence-a"]'),"Open sequence");
  assert.match($(".cm-toolbar .cm-diagram-label").textContent,/Home · Workflow/);
  assert.ok($('.cm-tree .cm-tree-diag[data-cm="diagram"][data-value="detail-sequence-a"]'));
  assert.equal($('.cm-tree .cm-tree-diag[data-cm="diagram"][data-value="detail-workflow-a"]').getAttribute("aria-pressed"),"true");
});

test("the Code map's first frame is a full layered skeleton that clears once the map paints",async t=>{
  const {ctx,p,$,ui}=reader();
  t.after(()=>ui.unmount());
  ctx.S.route={view:"code-map"};
  ctx.document.body.innerHTML=ctx.codeMapPageHTML(p);
  const host=$("#codeMap");
  assert.equal(host.getAttribute("aria-busy"),"true");
  assert.match(host.textContent,/Loading code map…/);
  assert.ok(host.querySelector(".cm-loading .cm-sk-stage"));
  assert.deepEqual([...host.querySelectorAll(".cm-sk-band")].map(el=>el.dataset.layer),["surface","entry","logic","workers","data","outside"]);
  assert.equal(host.querySelectorAll("button,a,input,select,[data-cm]").length,0,"the skeleton has no controls to press");
  await ui.mount(p,ctx.S.route); await tick();
  assert.equal(host.getAttribute("aria-busy"),null);
  assert.equal(host.querySelector(".cm-loading"),null);
  assert.ok(host.querySelector(".cm-viewport svg"));
});
