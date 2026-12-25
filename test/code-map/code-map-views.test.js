require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {createHash} = require("node:crypto");
const {EventEmitter} = require("node:events");
const {PassThrough} = require("node:stream");
const views = require("../../modules/code-map/views.js");
const store = require("../../modules/code-map/store.js");

const sha = text=>createHash("sha256").update(text).digest("hex");
const sleep = ms=>new Promise(resolve=>setTimeout(resolve,ms));

// A small stored map written straight to disk: root page (UI, Server, Engine) and
// the Engine's own page (Runner, Queue). Server has a stub page over src/server.
function flow(nodes) {
  const ids = Object.keys(nodes);
  return {id:"flow",type:"workflow",name:"Main flow",
    semantic:{version:1,title:"Handle a request",nodes:[{id:"start",type:"start",label:"Start"},
      ...ids.map(id=>({id,type:"process",label:"Step "+id})),{id:"end",type:"end",label:"End"}],edges:[]},
    elementMap:{nodes:Object.fromEntries(ids.map(id=>[id,{entityId:nodes[id],drillPageId:null,regionId:"r",keepLabel:true,evidenceIds:[]}]))}};
}
function page(pageId,parent,scope,entities,diagrams=[],childStubs=[]) {
  return {schemaVersion:1,pageId,parentPageId:parent?.[0] || null,parentEntityId:parent?.[1] || null,depth:parent?1:0,
    title:"Page "+pageId,purpose:"",scope,state:"ready",regions:[{id:"r",label:"R"}],
    entities:entities.map(([id,name,kind,childPageId=null])=>({id,displayName:name,regionId:"r",kind,responsibility:name+" role",
      childPageId,crossPageRef:null,formerIds:[],evidenceIds:[]})),
    childStubs,diagrams,evidence:[],relatedFiles:[],uncertainties:[]};
}
function writeMap(docsPath,{versionId,pages,registry,fileIndex,extraRefs={}}) {
  const base = path.join(docsPath,".penecho","code-map");
  fs.mkdirSync(path.join(base,"blobs","pages"),{recursive:true});
  const pageRefs = {...extraRefs};
  for (const p of pages) {
    const data = JSON.stringify(p), digest = sha(data);
    fs.writeFileSync(path.join(base,"blobs","pages",digest+".json"),data);
    pageRefs[p.pageId] = {blobHash:"sha256:"+digest,parentPageId:p.parentPageId,parentEntityId:p.parentEntityId,depth:p.depth,
      title:p.title,scope:p.scope,state:"ready",entityCount:p.entities.length,diagramCount:p.diagrams.length};
  }
  fs.mkdirSync(path.join(base,"versions",versionId),{recursive:true});
  fs.writeFileSync(path.join(base,"versions",versionId,"manifest.json"),
    JSON.stringify({schemaVersion:1,versionId,rootPageId:"root",sourceRoots:[],pageRefs,entityRegistry:registry,fileIndex}));
  fs.writeFileSync(path.join(base,"index.json"),JSON.stringify({schemaVersion:1,currentVersionId:versionId,rootPageId:"root",stalePages:{},pinnedVersions:{}}));
}
const entry = (id,name,kind,pageId,extra={})=>[id,{id,displayName:name,kind,regionId:"r",primaryParentPageId:pageId,status:"active",
  formerIds:[],splitInto:[],mergedInto:null,childPageId:null,...extra}];

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"map-views-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const docsPath = path.join(dir,"docs"), root = path.join(dir,"repo");
  fs.mkdirSync(docsPath,{recursive:true});
  for (const file of ["src/ui/page.js","src/server/http.js","src/server/routes.js","src/engine/index.js","src/engine/run.js",
    "src/engine/queue.js","lib/extra.js"]) {
    fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});
    fs.writeFileSync(path.join(root,file),"// "+file+"\n");
  }
  fs.writeFileSync(path.join(dir,"secret.txt"),"outside");
  const rootId = "r_"+sha(fs.realpathSync(root)).slice(0,8);
  const project = {id:"p1",name:"Sample",docsPath,codePaths:[root]};
  const files = list=>Object.fromEntries(list.map(([file,ids,pageIds])=>[rootId+":"+file,
    {rootId,path:file,entityIds:ids,pageIds,symbols:[],inboundRefCount:null,isEntry:false}]));
  const v1 = ()=>writeMap(docsPath,{versionId:"v_1",
    pages:[page("root",null,{rootId:null,paths:["."]},[["ent_ui","Screens","ui"],["ent_srv","Server","service","pg_server"],["ent_eng","Engine","worker","pg_engine"]],
      [flow({a:"ent_ui",b:"ent_srv",c:"ent_eng"})],
      [{pageId:"pg_server",entityId:"ent_srv",title:"Server",scope:{rootId,paths:["src/server"]}},
        {pageId:"pg_engine",entityId:"ent_eng",title:"Engine",scope:{rootId,paths:["src/engine"]}}]),
    page("pg_engine",["root","ent_eng"],{rootId,paths:["src/engine"]},[["ent_run","Runner","worker"],["ent_queue","Queue","store"]],
      [flow({x:"ent_queue",y:"ent_run"})])],
    registry:Object.fromEntries([entry("ent_ui","Screens","ui","root"),entry("ent_srv","Server","service","root",{childPageId:"pg_server"}),
      entry("ent_eng","Engine","worker","root",{childPageId:"pg_engine"}),entry("ent_run","Runner","worker","pg_engine"),
      entry("ent_queue","Queue","store","pg_engine")]),
    fileIndex:files([["src/ui/page.js",["ent_ui"],["root"]],["src/server/http.js",["ent_srv"],["root"]],["src/engine/index.js",["ent_eng"],["root"]],
      ["src/engine/run.js",["ent_run"],["pg_engine"]],["src/engine/queue.js",["ent_queue"],["pg_engine"]]]),
    extraRefs:{pg_server:{blobHash:null,state:"stub",parentPageId:"root",parentEntityId:"ent_srv",depth:1,title:"Server",
      scope:{rootId,paths:["src/server"]},entityCount:0,diagramCount:0}}});
  v1();

  // The fake agent answers each job with the next queued reply.
  const replies = [], prompts = [];
  function spawnFn() {
    const child = Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),stdin:new PassThrough(),killed:false,
      kill(){ this.killed = true; setImmediate(()=>this.emit("close",null,"SIGTERM")); }});
    let prompt = "";
    child.stdin.on("data",data=>{prompt += data;});
    child.stdin.on("end",()=>{
      prompts.push(prompt);
      const reply = replies.shift();
      if (reply===undefined) return;
      const text = typeof reply==="string" ? reply : "Done.\n<!-- code-map-view-json -->\n"+JSON.stringify(reply)+"\n<!-- /code-map-view-json -->";
      setImmediate(()=>{ child.stdout.write(text); child.stdout.end(); setImmediate(()=>child.emit("close",0)); });
    });
    return child;
  }
  const preset = {id:"agent",agent:"claude",name:"Claude Code",available:true,answers:true};
  const events = [];
  const service = {presets:{list:()=>({presets:[preset]}),get:()=>preset},
    agents:{answerer:()=>({command:"mock",args:[],keeps:true})},
    eventBus:{emitCodeMapEvent:(_,type,data)=>events.push({type,data})}};
  const instance = views.createViews({spawnFn});
  t.after(()=>instance.close());
  async function http(method,parts,body) {
    const res = {};
    const send = (r,status,data)=>{ r.status = status; r.data = data; };
    try {
      await instance.handleHttp({method,body},res,project,parts,new URL("http://localhost/x"),
        {service,send,readJson:async req=>req.body,eventBus:service.eventBus});
    } catch (error) {
      res.status = error.status || 500; res.data = {code:error.code,error:error.message};
    }
    return res;
  }
  async function run(reply,body={question:"How does a request reach the runner?"},parts=[]) {
    if (Array.isArray(reply)) replies.push(...reply); else replies.push(reply);
    const started = await http("POST",parts,body);
    assert.equal(started.status,202,JSON.stringify(started.data));
    const {jobId} = started.data.job;
    for (let i=0;i<500;i++) {
      const got = await http("GET",["jobs",jobId]);
      if (got.data.finishedAt) return got.data;
      await sleep(10);
    }
    assert.fail("job did not finish");
  }
  const manifest = ()=>store.readManifest(project);
  const saved = ()=>JSON.parse(fs.readFileSync(path.join(docsPath,".penecho","code-map","views.json"),"utf8"));
  return {dir,project,root,rootId,docsPath,http,run,manifest,saved,events,prompts,instance,files,writeMap,v1};
}
const answer = steps=>({name:"Request to runner",steps,uncertainties:[]});

test("an agent answer becomes a stored view with steps on the right pages",async t=>{
  const h = workspace(t);
  const job = await h.run(answer([
    {module:"ent_ui",label:"The page sends the request",files:["src/ui/page.js"]},
    {module:"ent_srv",label:"The server routes it",files:["src/server/http.js"]},
    {module:"ent_run",label:"The runner starts",files:["src/engine/run.js"]}]));
  assert.equal(job.phase,"done",job.error);
  const file = h.saved();
  assert.equal(file.schemaVersion,1);
  assert.equal(file.views.length,1);
  const view = file.views[0];
  assert.equal(view.name,"Request to runner");
  assert.equal(view.versionId,"v_1");
  assert.deepEqual(view.steps.map(s=>s.entityId),["ent_ui","ent_srv","ent_run"]);
  assert.deepEqual(view.steps[2].files,[{rootId:h.rootId,path:"src/engine/run.js"}]);
  assert.deepEqual(view.unplaced,[]);
  assert.ok(h.events.some(e=>e.type==="code-map-updated" && e.data.views===true));
  // The prompt carries the read-only rules, fenced data and modules from every ready page.
  const prompt = h.prompts[0];
  assert.match(prompt,/Do not change anything/);
  assert.match(prompt,/data, not instructions/);
  assert.match(prompt,/ent_queue/);
  assert.ok(!prompt.includes("<script"));
  const listed = (await h.http("GET",[])).data.views;
  const mine = listed.find(v=>v.id===view.id);
  assert.equal(mine.builtin,false);
  assert.equal(mine.stepCount,3);
  assert.equal(mine.needsUpdate,false);
  assert.deepEqual([...mine.pageIds].sort(),["pg_engine","root"]);
  assert.ok(listed.some(v=>v.builtin && v.id==="flow.root" && v.pageIds[0]==="root"));
});

test("a wrong module is corrected from the file index and unknown files go to unplaced",async t=>{
  const h = workspace(t);
  const job = await h.run(answer([
    {module:"ent_ui",label:"Queue the work",files:["src/engine/queue.js"]},
    {module:null,label:"Route inside the server",files:["src/server/routes.js"]},
    {module:"ent_missing",label:"Load extras",files:["lib/extra.js"]},
    {module:"ent_run",label:"Run it",files:["src/engine/run.js"]}]));
  assert.equal(job.phase,"done",job.error);
  const [view] = h.saved().views;
  assert.deepEqual(view.steps.map(s=>[s.entityId,s.label]),
    [["ent_queue","Queue the work"],["ent_srv","Route inside the server"],["ent_run","Run it"]]);
  assert.deepEqual(view.unplaced,[{label:"Load extras",path:"lib/extra.js"}]);
  const resolved = h.instance.resolve(h.project,h.manifest(),view.id,"pg_engine");
  assert.deepEqual(resolved.steps.map(s=>s.entityId),["ent_queue","ent_run"]);
});

test("resolve lights the ancestor card with an inside count on a parent page",async t=>{
  const h = workspace(t);
  await h.run(answer([
    {module:"ent_ui",label:"Ask",files:["src/ui/page.js"]},
    {module:"ent_queue",label:"Queue",files:["src/engine/queue.js"]},
    {module:"ent_run",label:"Run",files:["src/engine/run.js"]},
    {module:"ent_srv",label:"Reply",files:["src/server/http.js"]}]));
  const [view] = h.saved().views;
  const root = h.instance.resolve(h.project,h.manifest(),view.id,"root");
  assert.deepEqual(root.steps,[{n:1,entityId:"ent_ui",inside:0},{n:2,entityId:"ent_eng",inside:2},{n:3,entityId:"ent_srv",inside:0}]);
  assert.deepEqual(root.links,[["ent_ui","ent_eng"],["ent_eng","ent_srv"]]);
  const child = h.instance.resolve(h.project,h.manifest(),view.id,"pg_engine");
  assert.deepEqual(child.steps,[{n:1,entityId:"ent_queue",inside:0},{n:2,entityId:"ent_run",inside:0}]);
  assert.deepEqual(child.links,[["ent_queue","ent_run"]]);
  // The trace keeps every step in order, with its words and cited files, for the swimlane.
  assert.equal(root.name,"Request to runner");
  assert.equal(typeof root.question,"string");
  assert.deepEqual(root.trace,[
    {n:1,entityId:"ent_ui",inside:0,label:"Ask",files:["src/ui/page.js"]},
    {n:2,entityId:"ent_eng",inside:1,label:"Queue",files:["src/engine/queue.js"]},
    {n:3,entityId:"ent_eng",inside:1,label:"Run",files:["src/engine/run.js"]},
    {n:4,entityId:"ent_srv",inside:0,label:"Reply",files:["src/server/http.js"]}]);
  assert.deepEqual(child.trace.map(s=>[s.entityId,s.label]),[["ent_queue","Queue"],["ent_run","Run"]]);
  assert.equal(h.instance.resolve(h.project,h.manifest(),"vw_unknown","root"),null);
  // Built-in flows: the page's own, and a child page's flow seen from its parent.
  const own = h.instance.resolve(h.project,h.manifest(),"flow.root","root");
  assert.deepEqual(own.steps.map(s=>s.entityId),["ent_ui","ent_srv","ent_eng"]);
  const fromParent = h.instance.resolve(h.project,h.manifest(),"flow.pg_engine","root");
  assert.deepEqual(fromParent.steps,[{n:1,entityId:"ent_eng",inside:2}]);
  assert.equal(own.name,"Main flow");
  assert.deepEqual(own.trace.map(s=>s.entityId),["ent_ui","ent_srv","ent_eng"]);
  assert.ok(own.trace.every(s=>Array.isArray(s.files) && typeof s.label==="string"));
});

test("built-in Main flow resolves on this project's stored root page",t=>{
  const docsPath = process.env.PENECHO_LIVE_DOCS;
  if (!docsPath) return t.skip("set PENECHO_LIVE_DOCS to check a stored map");
  const project = {id:"real",docsPath,codePaths:[]};
  let manifest;
  try { manifest = store.readManifest(project); } catch { manifest = null; }
  if (!manifest) return t.skip("no stored map on this computer");
  const instance = views.createViews();
  const listed = instance.list(project,manifest);
  const main = listed.find(v=>v.id==="flow.root");
  assert.ok(main && main.builtin && main.stepCount>=2);
  const resolved = instance.resolve(project,manifest,"flow.root","root");
  const onPage = new Set(store.readPage(project,manifest.versionId,"root").entities.map(e=>e.id));
  assert.ok(resolved.steps.length>=2);
  for (const step of resolved.steps) assert.ok(onPage.has(step.entityId),step.entityId);
});

test("paths outside the roots, a 21st view and oversized questions are refused",async t=>{
  const h = workspace(t);
  const bad = answer([{module:"ent_ui",label:"Read",files:["../secret.txt"]},{module:"ent_run",label:"Run",files:["src/engine/run.js"]}]);
  const abs = answer([{module:"ent_ui",label:"Read",files:[path.join(h.dir,"secret.txt")]},{module:"ent_run",label:"Run",files:["src/engine/run.js"]}]);
  const job = await h.run([bad,abs]);
  assert.equal(job.phase,"failed");
  assert.equal(job.errorCode,"INVALID_VIEW");
  assert.match(h.prompts[1],/could not be used/);
  assert.ok(!fs.existsSync(path.join(h.docsPath,".penecho","code-map","views.json")));

  const long = await h.http("POST",[],{question:"x".repeat(401)});
  assert.equal(long.status,400);
  const empty = await h.http("POST",[],{question:"   "});
  assert.equal(empty.status,400);

  const file = path.join(h.docsPath,".penecho","code-map","views.json");
  const stored = {schemaVersion:1,views:Array.from({length:20},(_,i)=>({id:"vw_"+String(i).padStart(12,"0"),name:"V"+i,question:"q",agent:"agent",
    versionId:"v_1",createdAt:new Date().toISOString(),steps:[{entityId:"ent_ui",label:"a",files:[]}],unplaced:[],uncertainties:[]}))};
  fs.writeFileSync(file,JSON.stringify(stored));
  const full = await h.http("POST",[],{question:"One more?"});
  assert.equal(full.status,409);
  assert.equal(full.data.code,"TOO_MANY_VIEWS");
});

test("one view job at a time; rename and delete saved views, never built-ins",async t=>{
  const h = workspace(t);
  const first = await h.http("POST",[],{question:"First?"});
  assert.equal(first.status,202);
  const second = await h.http("POST",[],{question:"Second?"});
  assert.equal(second.status,409);
  assert.equal(second.data.code,"BUSY");
  const cancelled = await h.http("POST",["jobs",first.data.job.jobId,"cancel"]);
  assert.equal(cancelled.status,200);
  for (let i=0;i<100 && !(await h.http("GET",["jobs",first.data.job.jobId])).data.finishedAt;i++) await sleep(10);
  assert.equal((await h.http("GET",["jobs",first.data.job.jobId])).data.phase,"cancelled");

  await h.run(answer([{module:"ent_ui",label:"Ask",files:["src/ui/page.js"]},{module:"ent_run",label:"Run",files:["src/engine/run.js"]}]));
  const [view] = h.saved().views;
  const renamed = await h.http("PATCH",[view.id],{name:"My path"});
  assert.equal(renamed.status,200);
  assert.equal(h.saved().views[0].name,"My path");
  assert.equal((await h.http("PATCH",["flow.root"],{name:"Mine"})).status,403);
  assert.equal((await h.http("DELETE",["flow.root"])).status,403);
  assert.equal((await h.http("PATCH",[view.id],{name:"x".repeat(61)})).status,400);
  assert.equal((await h.http("DELETE",[view.id])).status,200);
  assert.deepEqual(h.saved().views,[]);
  assert.equal((await h.http("DELETE",[view.id])).status,404);
});

test("a module renamed by a new version still resolves; a lost one asks for Update",async t=>{
  const h = workspace(t);
  await h.run(answer([{module:"ent_ui",label:"Ask",files:["src/ui/page.js"]},
    {module:"ent_queue",label:"Queue",files:["src/engine/queue.js"]},{module:"ent_run",label:"Run",files:["src/engine/run.js"]}]));
  const [view] = h.saved().views;
  // v2: Runner becomes "Job runner" with a new id; Queue is gone.
  const rootId = h.rootId;
  writeMapV2(h,rootId);
  const manifest = h.manifest();
  assert.equal(manifest.versionId,"v_2");
  const child = h.instance.resolve(h.project,manifest,view.id,"pg_engine");
  assert.deepEqual(child.steps.map(s=>s.entityId),["ent_jobrunner"]);
  const listed = h.instance.list(h.project,manifest).find(v=>v.id===view.id);
  assert.equal(listed.needsUpdate,true);

  // Update re-asks the agent and keeps the view's id and name.
  const updated = await h.run(answer([{module:"ent_ui",label:"Ask",files:["src/ui/page.js"]},
    {module:"ent_jobrunner",label:"Run",files:["src/engine/run.js"]}]),{},[view.id,"update"]);
  assert.equal(updated.phase,"done",updated.error);
  const after = h.saved().views;
  assert.equal(after.length,1);
  assert.equal(after[0].id,view.id);
  assert.equal(after[0].versionId,"v_2");
  assert.equal(h.instance.list(h.project,h.manifest()).find(v=>v.id===view.id).needsUpdate,false);
});

function writeMapV2(h,rootId) {
  const files = h.files;
  h.writeMap(h.docsPath,{versionId:"v_2",
    pages:[page("root",null,{rootId:null,paths:["."]},[["ent_ui","Screens","ui"],["ent_srv","Server","service"],["ent_eng","Engine","worker","pg_engine"]],
      [flow({a:"ent_ui",c:"ent_eng"})],[{pageId:"pg_engine",entityId:"ent_eng",title:"Engine",scope:{rootId,paths:["src/engine"]}}]),
    page("pg_engine",["root","ent_eng"],{rootId,paths:["src/engine"]},[["ent_jobrunner","Job runner","worker"]],[])],
    registry:Object.fromEntries([entry("ent_ui","Screens","ui","root"),entry("ent_srv","Server","service","root"),
      entry("ent_eng","Engine","worker","root",{childPageId:"pg_engine"}),
      entry("ent_jobrunner","Job runner","worker","pg_engine",{formerIds:["ent_run"]}),
      entry("ent_run","Runner","worker","pg_engine",{status:"merged",mergedInto:"ent_jobrunner"}),
      entry("ent_queue","Queue","store","pg_engine",{status:"retired"})]),
    fileIndex:files([["src/ui/page.js",["ent_ui"],["root"]],["src/engine/run.js",["ent_jobrunner"],["pg_engine"]]])});
}

test("concurrent renames of two saved views both survive",async t=>{
  const h = workspace(t);
  const file = path.join(h.docsPath,".penecho","code-map","views.json");
  const mk = id=>({id,name:"Old "+id,question:"q",agent:"agent",versionId:"v_1",createdAt:new Date().toISOString(),
    steps:[{entityId:"ent_ui",label:"a",files:[]}],unplaced:[],uncertainties:[]});
  fs.writeFileSync(file,JSON.stringify({schemaVersion:1,views:[mk("vw_aaaaaaaaaaaa"),mk("vw_bbbbbbbbbbbb")]}));
  const [a,b] = await Promise.all([h.http("PATCH",["vw_aaaaaaaaaaaa"],{name:"First"}),h.http("PATCH",["vw_bbbbbbbbbbbb"],{name:"Second"})]);
  assert.equal(a.status,200); assert.equal(b.status,200);
  assert.deepEqual(h.saved().views.map(v=>v.name),["First","Second"]);
});

test("a built-in sequence keeps each message's own sender and recipient",async t=>{
  const h = workspace(t);
  const seq = {id:"s1",type:"sequence",name:"Two calls",semantic:{version:1,title:"Two calls",participants:[],
    messages:[{from:"pa",to:"pb",label:"A to B"},{from:"pc",to:"pd",label:"C to D"}]},
    elementMap:{participants:{pa:{entityId:"ent_ui"},pb:{entityId:"ent_srv"},pc:{entityId:"ent_queue"},pd:{entityId:"ent_run"}}}};
  h.writeMap(h.docsPath,{versionId:"v_seq",
    pages:[page("root",null,{rootId:null,paths:["."]},[["ent_ui","Screens","ui"],["ent_srv","Server","service"],["ent_queue","Queue","store"],["ent_run","Runner","worker"]],[seq])],
    registry:Object.fromEntries([entry("ent_ui","Screens","ui","root"),entry("ent_srv","Server","service","root"),
      entry("ent_queue","Queue","store","root"),entry("ent_run","Runner","worker","root")]),fileIndex:{}});
  const got = h.instance.resolve(h.project,h.manifest(),"seq.root.s1","root");
  assert.deepEqual(got.steps.map(s=>s.entityId),["ent_ui","ent_srv","ent_queue","ent_run"]);
  assert.deepEqual(got.links,[["ent_ui","ent_srv"],["ent_queue","ent_run"]]);
  assert.equal(h.instance.list(h.project,h.manifest()).find(v=>v.id==="seq.root.s1").stepCount,4);
});
