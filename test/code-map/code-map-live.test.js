require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const {createHash} = require("node:crypto");
const childProcess = require("node:child_process");
const live = require("../../modules/code-map/live.js");
const {createEventBus} = require("../../packages/platform/event-bus.js");

const MIN = 60_000;

// A docs folder with a hand-written map: root page (ui, server, store) and the
// server module's own page (routes). No page blobs: live reads the manifest only.
function fixture(t,{codePaths}={}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(),"cm-live-"));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const root = path.join(base,"src-root"), docs = path.join(base,"docs");
  fs.mkdirSync(root); fs.mkdirSync(docs);
  const rootId = "r_"+createHash("sha256").update(fs.realpathSync(root)).digest("hex").slice(0,8);
  const dir = path.join(docs,".penecho","code-map");
  fs.mkdirSync(path.join(dir,"versions","v1"),{recursive:true});
  fs.writeFileSync(path.join(dir,"index.json"),JSON.stringify({currentVersionId:"v1"}));
  const entity = (id,pageId,kind) => ({id,displayName:id.slice(2),kind,primaryParentPageId:pageId,status:"active"});
  const file = (rel,ids) => [rootId+":"+rel,{rootId,path:rel,entityIds:ids,pageIds:[]}];
  fs.writeFileSync(path.join(dir,"versions","v1","manifest.json"),JSON.stringify({
    versionId:"v1",rootPageId:"root",
    pageRefs:{
      root:{title:"App",parentPageId:null,parentEntityId:null,depth:0,state:"ready",scope:{rootId,paths:["."]}},
      p_server:{title:"Server",parentPageId:"root",parentEntityId:"e_server",depth:1,state:"ready",scope:{rootId,paths:["server"]}},
    },
    entityRegistry:{
      e_ui:entity("e_ui","root","ui"), e_server:entity("e_server","root","service"), e_store:entity("e_store","root","store"),
      e_routes:entity("e_routes","p_server","service"),
    },
    fileIndex:Object.fromEntries([file("ui/app.js",["e_ui"]),file("store/db.js",["e_store"]),file("server/routes.js",["e_routes"])]),
  }));
  const project = {id:"p1",name:"P",docsPath:docs,codePaths:codePaths || [root]};
  return {base,root,rootId,docs,project};
}

function fakeService({study=[]}={}) {
  const running = new Map(), logs = new Map(), events = [];
  const service = {
    running, logs, events,
    key:(project,slug)=>project.id+"/"+slug,
    localRunEntries:()=>[...running.values()],
    heldWorks:(project,slug)=>[...running.values()].filter(([k])=>k===project.id+"/"+slug).map(([,run])=>run),
    parsedDoc:(project,slug)=>({title:"Task "+slug,front:{},steps:[]}),
    studyOf:(project,slug)=>study.includes(slug) ? {hints:false} : null,
    activity:{load:(project,slug)=>({rows:logs.get(project.id+"/"+slug) || []})},
    eventBus:{emitCodeMapEvent:(projectId,type,data)=>{ events.push({projectId,type,data}); return true; }},
  };
  service.start = (project,slug,stepId,extra={}) => running.set(slug+":"+stepId,[project.id+"/"+slug,{stepId,agent:"claude",started:1000,...extra}]);
  service.stop = (slug,stepId) => running.delete(slug+":"+stepId);
  return service;
}

function clock(start=1_800_000_000_000) {
  const timers = [];
  return {
    t:start,
    timers,
    now() { return this.t; },
    setTimer(fn,ms) { const timer = {fn,ms,done:false}; timers.push(timer); return timer; },
    clearTimer(timer) { if (timer) timer.done = true; },
    fire() { for (const timer of timers.splice(0)) if (!timer.done) { timer.done = true; timer.fn(); } },
  };
}
const make = c => live.createLive({now:()=>c.now(),setTimer:(fn,ms)=>c.setTimer(fn,ms),clearTimer:t=>c.clearTimer(t)});
const edit = (target,extra={}) => ({kind:"tool",verb:"Edited",target,state:"done",step:"w1",id:"r"+Math.random(),...extra});

test("an Edited row on a mapped file marks its module editing and its layer count", t=>{
  const {project,root} = fixture(t), service = fakeService(), c = clock(), L = make(c);
  service.start(project,"task-a","w1");
  L.note(service,project,"task-a",edit(path.join(root,"ui","app.js")));
  L.note(service,project,"task-a",{kind:"tool",verb:"Read",target:path.join(root,"store","db.js"),state:"done",step:"w1"});
  const s = L.state(service,project,"root");
  assert.equal(s.versionId,"v1");
  assert.deepEqual(Object.keys(s.entities),["e_ui"]);
  assert.equal(s.entities.e_ui.state,"editing");
  assert.deepEqual(s.entities.e_ui.tasks,["Task task-a"]);
  assert.equal(s.entities.e_ui.files,1);
  assert.equal(s.entities.e_ui.inside,0);
  assert.equal(s.entities.e_ui.isNew,false);
  assert.deepEqual(s.layers.surface,{editing:1,changed:0});
  assert.equal(s.tasks.length,1);
  assert.equal(s.tasks[0].slug,"task-a");
  assert.equal(s.tasks[0].running,true);
  assert.equal(s.tasks[0].agent,"claude");
  assert.deepEqual(s.tasks[0].entityIds,["e_ui"]);
  assert.equal(s.tasks[0].fileCount,1);
});

test("a relative path from the Run's folder and a failed row", t=>{
  const {project,root} = fixture(t), service = fakeService(), c = clock(), L = make(c);
  service.start(project,"task-a","w1",{workdir:root});
  L.note(service,project,"task-a",edit("store/db.js",{verb:"Wrote"}));
  L.note(service,project,"task-a",edit("ui/app.js",{state:"failed"}));
  const s = L.state(service,project,"root");
  assert.deepEqual(Object.keys(s.entities),["e_store"]);
  assert.deepEqual(s.layers.data,{editing:1,changed:0});
});

test("a finished Run turns to changed and drops out after 30 minutes", t=>{
  const {project,root} = fixture(t), service = fakeService(), c = clock(), L = make(c);
  service.start(project,"task-a","w1");
  L.note(service,project,"task-a",edit(path.join(root,"ui","app.js")));
  assert.equal(L.state(service,project,"root").entities.e_ui.state,"editing");
  service.stop("task-a","w1");
  c.t += MIN;
  let s = L.state(service,project,"root");
  assert.equal(s.entities.e_ui.state,"changed");
  assert.equal(s.tasks[0].running,false);
  assert.deepEqual(s.layers.surface,{editing:0,changed:1});
  c.t += 29*MIN;
  assert.equal(L.state(service,project,"root").entities.e_ui.state,"changed");
  c.t += 2*MIN;
  s = L.state(service,project,"root");
  assert.deepEqual(s.entities,{});
  assert.deepEqual(s.tasks,[]);
});

test("a file in a child page lights the ancestor on root with inside:1", t=>{
  const {project,root} = fixture(t), service = fakeService(), c = clock(), L = make(c);
  service.start(project,"task-a","w1");
  L.note(service,project,"task-a",edit(path.join(root,"server","routes.js")));
  const top = L.state(service,project,"root");
  assert.deepEqual(Object.keys(top.entities),["e_server"]);
  assert.equal(top.entities.e_server.inside,1);
  assert.equal(top.entities.e_server.state,"editing");
  assert.deepEqual(top.layers.entry || top.layers.logic,{editing:1,changed:0});
  const inner = L.state(service,project,"p_server");
  assert.deepEqual(Object.keys(inner.entities),["e_routes"]);
  assert.equal(inner.entities.e_routes.inside,0);
});

test("an unmapped file under a mapped folder is isNew; one outside every module is listed", t=>{
  const {project,root,rootId} = fixture(t), service = fakeService(), c = clock(), L = make(c);
  service.start(project,"task-a","w1");
  L.note(service,project,"task-a",edit(path.join(root,"server","fresh.js")));
  L.note(service,project,"task-a",edit(path.join(root,"docs","readme.md")));
  const s = L.state(service,project,"root");
  assert.equal(s.entities.e_server.isNew,true);
  assert.equal(s.entities.e_server.state,"editing");
  assert.deepEqual(s.unmapped,[{rootId,path:"docs/readme.md",slug:"task-a"}]);
  const inner = L.state(service,project,"p_server");
  assert.deepEqual(inner.entities,{},"the new file has no module on the server's own page");
});

test("500 rows in one second emit one coalesced code-map-live event", t=>{
  const {project,root} = fixture(t), service = fakeService(), c = clock(), L = make(c);
  service.start(project,"task-a","w1");
  for (let i=0;i<500;i++) {
    c.t += 1;
    L.note(service,project,"task-a",edit(path.join(root,i%2?"ui/app.js":"store/db.js")));
  }
  assert.equal(service.events.length,0);
  c.t += 1000; c.fire();
  assert.equal(service.events.length,1);
  const [{projectId,type,data}] = service.events;
  assert.equal(projectId,"p1");
  assert.equal(type,"code-map-live");
  assert.equal(data.slug,"task-a");
  assert.deepEqual([...data.entityIds].sort(),["e_store","e_ui"]);
  assert.equal(typeof data.at,"number");
  // Rows that are not edits never wake anything.
  L.note(service,project,"task-a",{kind:"tool",verb:"Ran",target:"npm test",state:"done",step:"w1"});
  c.fire();
  assert.equal(service.events.length,1);
});

test("the event bus accepts code-map-live", ()=>{
  const bus = createEventBus({heartbeatMs:0});
  try {
    assert.equal(bus.emitCodeMapEvent("p1","code-map-live",{slug:"a",entityIds:[],at:1}),true);
    assert.equal(bus.emitCodeMapEvent("p1","code-map-other",{}),false);
  } finally { bus.close(); }
});

test("a Study Task and a project without code are left out", t=>{
  const {project,root} = fixture(t), service = fakeService({study:["learn"]}), c = clock(), L = make(c);
  service.start(project,"learn","w1");
  L.note(service,project,"learn",edit(path.join(root,"ui","app.js")));
  assert.deepEqual(L.state(service,project,"root").entities,{});
  const bare = {...project,id:"p2",codePaths:[]};
  service.start(bare,"task-b","w1");
  L.note(service,bare,"task-b",edit(path.join(root,"ui","app.js")));
  const s = L.state(service,bare,"root");
  assert.deepEqual(s.entities,{});
  assert.deepEqual(s.tasks,[]);
  c.fire();
  assert.equal(service.events.length,0);
});

test("state is rebuilt on first request from the rows of running Runs", t=>{
  const {project,root} = fixture(t), service = fakeService(), c = clock(), L = make(c);
  service.start(project,"task-a","w1");
  service.logs.set("p1/task-a",[
    {kind:"tool",verb:"Edited",target:path.join(root,"ui","app.js"),state:"done",step:"w1",at:c.t-5000},
    {kind:"tool",verb:"Edited",target:path.join(root,"store","db.js"),state:"done",step:"old",at:c.t-40*MIN},
    {kind:"tool",verb:"Wrote",target:path.join(root,"server","routes.js"),state:"done",step:"recent",at:c.t-10*MIN},
  ]);
  const s = L.state(service,project,"root");
  assert.deepEqual(Object.keys(s.entities),["e_server","e_ui"],"the Run that ended 40 minutes ago is left out");
  assert.equal(s.entities.e_ui.state,"editing");
  assert.equal(s.entities.e_server.state,"changed");
});

test("no folder listing, source read or Git call happens", async t=>{
  const {project,root} = fixture(t), service = fakeService(), c = clock(), L = make(c);
  const calls = [];
  const Git = require("../../packages/platform/git.js");
  const spy = (obj,name,guard=()=>true) => {
    const original = obj[name];
    if (typeof original!=="function") return;
    obj[name] = function(...args) { if (guard(args)) calls.push(name+" "+String(args[0])); return original.apply(this,args); };
    t.after(()=>{ obj[name] = original; });
  };
  const inSource = args => String(args[0]).startsWith(root) || String(args[0]).startsWith(fs.realpathSync(root));
  for (const name of ["readdirSync","readdir","opendirSync","opendir"]) spy(fs,name);
  for (const name of ["readdir","opendir"]) spy(fs.promises,name);
  for (const name of ["readFileSync","readFile","openSync","open"]) spy(fs,name,inSource);
  spy(fs.promises,"readFile",inSource);
  for (const name of ["spawn","spawnSync","execFile","execFileSync","exec","execSync"]) spy(childProcess,name);
  for (const name of Object.keys(Git)) spy(Git,name);
  service.start(project,"task-a","w1");
  for (const rel of ["ui/app.js","server/routes.js","server/new.js","other/x.js"]) L.note(service,project,"task-a",edit(path.join(root,rel)));
  c.fire();
  L.state(service,project,"root");
  L.state(service,project,"p_server");
  let sent = null;
  await L.handleHttp({method:"GET"},{},project,[],new URL("http://x/code-map/live?pageId=root"),{service,send:(res,status,data)=>{ sent = {status,data}; }});
  assert.equal(sent.status,200);
  assert.equal(sent.data.entities.e_server.inside,1);
  assert.deepEqual(calls,[]);
});

test("handleHttp checks the page and the method", async t=>{
  const {project} = fixture(t), service = fakeService(), L = make(clock());
  const send = ()=>{};
  const call = (method,query,parts=[]) => L.handleHttp({method},{},project,parts,new URL("http://x/code-map/live"+query),{service,send});
  await assert.rejects(call("GET","?pageId=nope"),e=>e.status===404);
  await assert.rejects(call("GET","?pageId=../x"),e=>e.status===400);
  await assert.rejects(call("POST","?pageId=root"),e=>e.status===404);
  await assert.rejects(call("GET","?pageId=root",["x"]),e=>e.status===404);
  let sent = null;
  await L.handleHttp({method:"GET"},{},project,[],new URL("http://x/code-map/live"),{service,send:(res,status,data)=>{ sent = data; }});
  assert.equal(sent.versionId,"v1");
});

test("the service hands every tool row to live and a live failure never breaks a Run", t=>{
  const original = live.note, seen = [];
  t.after(()=>{ live.note = original; });
  const {Service} = require("../../modules/lines/service.js");
  const base = fs.mkdtempSync(path.join(os.tmpdir(),"cm-live-svc-"));
  const service = new Service({directory:path.join(base,"state"),home:base,autoWatch:false});
  t.after(()=>{ service.close(); fs.rmSync(base,{recursive:true,force:true}); });
  const project = {id:"px",docsPath:base,codePaths:[]};
  const run = {agent:"claude",stepId:"w1",pendingRequests:new Map(),answeredRequestIds:new Set()};
  live.note = (svc,p,slug,row) => { seen.push([svc===service,p.id,slug,row.verb]); throw new Error("boom"); };
  service.applyChanges(project,"task-x",run,[{add:{kind:"tool",id:"t1",verb:"Edited",target:"a.js",state:"done"}}]);
  service.applyChanges(project,"task-x",run,[{add:{kind:"say",text:"hello"}}]);
  assert.deepEqual(seen,[[true,"px","task-x","Edited"]]);
});

test("a stopped Run is recorded at once, the board is told, and an hour later it is gone", t=>{
  const {project,root} = fixture(t), service = fakeService(), c = clock(), L = make(c);
  service.start(project,"task-a","w1");
  L.note(service,project,"task-a",edit(path.join(root,"ui","app.js")));
  c.t += 1000; c.fire();
  service.events.length = 0;
  // Stop: the run is still held while its process is waited out, flagged stopping.
  service.start(project,"task-a","w1",{stopping:true});
  L.runsChanged(service);
  assert.equal(service.events.length,1);
  assert.equal(service.events[0].type,"code-map-live");
  assert.deepEqual(service.events[0].data.entityIds,["e_ui"]);
  service.stop("task-a","w1");
  L.runsChanged(service);
  assert.equal(service.events.length,1, "an end is told once");
  // Nobody asks for an hour: the expiry timer drops it and tells the board.
  const expiry = c.timers.find(timer=>!timer.done);
  assert.equal(expiry.ms,30*MIN);
  c.t += 60*MIN; c.fire();
  assert.equal(service.events.length,2);
  assert.deepEqual(service.events[1].data.entityIds,["e_ui"]);
  const s = L.state(service,project,"root");
  assert.deepEqual(s.entities,{});
  assert.deepEqual(s.tasks,[]);
});

test("a Run that ends is calm from its end, not from the next look", t=>{
  const {project,root} = fixture(t), service = fakeService(), c = clock(), L = make(c);
  service.start(project,"task-a","w1");
  L.note(service,project,"task-a",edit(path.join(root,"ui","app.js")));
  service.stop("task-a","w1");
  L.runsChanged(service);
  c.t += 31*MIN;
  const s = L.state(service,project,"root");
  assert.deepEqual(s.entities,{});
  assert.equal(L.state(service,project,"root").tasks.length,0);
});

test("a Run still going is untouched by runsChanged; idle runsChanged does nothing", t=>{
  const {project,root} = fixture(t), service = fakeService(), c = clock(), L = make(c);
  let looked = 0;
  const entries = service.localRunEntries;
  service.localRunEntries = () => { looked++; return entries(); };
  L.runsChanged(service);
  assert.equal(looked,0);
  service.start(project,"task-a","w1");
  L.note(service,project,"task-a",edit(path.join(root,"ui","app.js")));
  c.fire(); service.events.length = 0;
  L.runsChanged(service);
  assert.equal(service.events.length,0);
  assert.equal(L.state(service,project,"root").entities.e_ui.state,"editing");
});

test("the service tells live whenever its Runs change", t=>{
  const original = live.runsChanged;
  let calls = 0;
  t.after(()=>{ live.runsChanged = original; });
  const {Service} = require("../../modules/lines/service.js");
  const base = fs.mkdtempSync(path.join(os.tmpdir(),"cm-live-svc-"));
  const service = new Service({directory:path.join(base,"state"),home:base,autoWatch:false});
  t.after(()=>{ service.close(); fs.rmSync(base,{recursive:true,force:true}); });
  live.runsChanged = svc => { assert.equal(svc,service); calls++; throw new Error("boom"); };
  service.dropRun("px/task-x",{stepId:"w1"});
  assert.equal(calls,1);
});
