require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {EventEmitter} = require("node:events");
const {createEventBus} = require("../../packages/platform/event-bus.js");
const {git} = require("../../packages/platform/git.js");
const {store,validate} = require("../../modules/code-map/core.js");
const {scanScope} = require("../../modules/code-map/scanner.js");
const stale = require("../../modules/code-map/stale.js");
const {createCodeMapRoutes} = require("../../modules/code-map/routes.js");

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"map-http-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const root = path.join(dir,"repo"), project = {id:"p",docsPath:path.join(dir,"docs"),codePaths:[root]};
  for (const sub of ["a","b","c"]) {
    fs.mkdirSync(path.join(root,sub),{recursive:true});
    fs.writeFileSync(path.join(root,sub,"main.js"),"");
  }
  const eventBus = createEventBus(), frames = [];
  eventBus.attach(new EventEmitter(),Object.assign(new EventEmitter(),{write(frame){frames.push(frame); return true;},end(){}}),{projectId:"p"});
  // A read-only agent that never answers: jobs stay open until cancelled.
  const preset = {id:"agent",agent:"claude",name:"Claude Code",available:true,answers:true};
  const service = {eventBus,presets:{list:()=>({presets:[preset]}),get:()=>preset},agents:{answerer:()=>({command:"mock",args:[],keeps:true})}};
  const spawnFn = ()=>Object.assign(new EventEmitter(),{stdout:new (require("node:stream").PassThrough)(),stdin:new (require("node:stream").PassThrough)(),kill(){}});
  const api = createCodeMapRoutes({service,send:(_,status,data)=>({status,data}),readJson:req=>req.body,spawnFn});
  t.after(()=>{api.close(); eventBus.close();});
  function call(route="",body,p=project) {
    const url = new URL("http://localhost/"+route);
    return api.handle({method:body?"POST":"GET",body},{},p,url.pathname.split("/").filter(Boolean),url);
  }
  return {project,root,call,frames,eventBus};
}

const {createHash} = require("node:crypto");
const scanner = require("../../modules/code-map/scanner.js");
const contract = require("../../modules/code-map/contract.js");
const roots = require("../../modules/code-map/roots.js");
const {WATCHES} = require("../../modules/projects/folder-watch.js");
const sleep = ms=>new Promise(resolve=>setTimeout(resolve,ms));
const sha = text=>createHash("sha256").update(text).digest("hex");
const block = value=>"<!-- code-map-json -->"+JSON.stringify(value)+"<!-- /code-map-json -->";

// Every way of listing a folder, for paths inside the source root.
function watchWalks(t,root) {
  const real = fs.realpathSync(root), walked = [];
  for (const [owner,name] of [[fs.promises,"opendir"],[fs.promises,"readdir"],[fs,"readdirSync"],[fs,"opendirSync"],[fs,"readdir"]]) {
    const original = owner[name];
    t.mock.method(owner,name,function(dir,...rest) {
      const full = String(dir);
      if (full.startsWith(root) || full.startsWith(real)) walked.push(full);
      return original.call(this,dir,...rest);
    });
  }
  t.mock.method(scanner,"scanScope",()=>{ throw new Error("No scans"); });
  return walked;
}
// Files opened for reading inside the source root.
function watchOpens(t,root) {
  const real = fs.realpathSync(root), opened = [];
  const original = fs.promises.open;
  t.mock.method(fs.promises,"open",function(file,...rest) {
    const full = String(file);
    if (full.startsWith(real+path.sep)) opened.push(path.relative(real,full).split(path.sep).join("/"));
    return original.call(this,file,...rest);
  });
  return opened;
}
// A v2 page published the way the generator does: cited files hashed, basis recorded.
async function publishV2(project,pageId,dirs,{expand=pageId==="root"}={}) {
  const list = await roots.listRoots(project), baseManifest = store.readManifest(project);
  const raw = {version:2,title:"Page "+pageId,purpose:"Sample.",groups:[{key:"g",label:"Modules"}],
    modules:dirs.map(d=>({key:"m"+d,name:"Module "+d,group:"g",role:"Holds "+d+".",files:[{path:d+"/main.js",why:"Main",role:"entry",observedSha256:sha("")}],
      ...(expand && {expand:{paths:[d],why:"Part"}})})),
    links:dirs.slice(1).map(d=>({from:"m"+dirs[0],to:"m"+d,kind:"call"})),
    ...(dirs.length>1 ? {mainFlow:{name:"Flow",trigger:"Start",result:"Done",steps:dirs.map(d=>({key:"s"+d,label:"Step "+d,module:"m"+d}))}}
      : {uncertainties:[{message:"One module only."}]})};
  const result = contract.validateAgentPage(block(raw),{project,baseManifest,scope:{pageId},sourceRoots:list});
  assert.ok(result.ok,JSON.stringify(result.errors));
  const basis = await roots.basisOf(list,result.page.evidence);
  assert.equal(basis.verification,"verified");
  const published = await store.publishVersion(project,{page:{...result.page,sourceBasis:basis},baseVersionId:baseManifest?.versionId ?? null,sourceRoots:list});
  stale.recordBasis(project,pageId,published.manifest.pageRefs[pageId].blobHash,basis);
  return published;
}

test("eligibility, a summary with no scan and no walk, scoped events and jobs",async t=>{
  const {call,project,root,frames,eventBus} = setup(t);
  for (const patch of [{myCanvases:true},{quickLines:true},{codePaths:[]}]) {
    await assert.rejects(call("",null,{...project,...patch}),{status:409,code:"NO_CODE"});
  }
  await assert.rejects(call("",null,{...project,readOnly:true}),{status:403,code:"LOCAL_ONLY"});
  const walked = watchWalks(t,root);
  const {status,data} = await call();
  assert.equal(status,200);
  assert.equal(data.scanSummary,undefined);
  assert.deepEqual(Object.keys(data).sort(),["activeJobs","currentVersionId","eligible","freshnessByPage","rootPageId","sourceRoots","stalePages","state","structure"]);
  // structure: a fixed flag that this server draws the grouped picture. It reads nothing.
  assert.equal(data.structure,true);
  assert.deepEqual(data.sourceRoots,[{rootId:"r_"+sha(fs.realpathSync(root)).slice(0,8),label:"repo",isGit:false,branch:""}]);
  assert.equal(data.state,"empty");
  assert.deepEqual(data.freshnessByPage,{});
  const checked = (await call("check-stale",{})).data;
  assert.equal(checked.changedFilesCount,0);
  assert.deepEqual(checked.freshnessByPage,{});
  assert.equal(store.readIndex(project),null);
  eventBus.emitCodeMapEvent("other","code-map-job",{jobId:"hidden"});
  const job = await call("generate",{pageId:"root",mode:"init",language:"zh"});
  assert.equal(job.status,202);
  const jobPath = "jobs/"+job.data.job.jobId;
  assert.equal(job.data.job.phase,"explore");
  assert.equal((await call(jobPath)).data.steps[0].status,"active");
  const duplicate = await call("generate",{pageId:"root",mode:"init"});
  assert.equal(duplicate.data.job.jobId,job.data.job.jobId);
  assert.equal(duplicate.data.job.deduped,true);
  assert.equal((await call()).data.state,"generating");
  assert.equal((await call(jobPath+"/cancel",{})).data.cancelled,true);
  assert.equal((await call(jobPath)).data.phase,"cancelled");
  assert.match(frames.join(""),/event: code-map-job/);
  assert.doesNotMatch(frames.join(""),/hidden/);
  assert.deepEqual(walked,[]);
});

test("check-stale re-reads only the recorded files of the chosen page; old pages stay not verified",async t=>{
  const {project,root,call,frames} = setup(t);
  const first = await publishV2(project,"root",["a","b","c"]);
  const [a,b] = first.page.childStubs.map(stub=>stub.pageId);
  await publishV2(project,a,["a"]);
  const walked = watchWalks(t,root), opened = watchOpens(t,root);
  let data = (await call()).data;
  // The stored check predates this server's watcher, so it cannot vouch for now.
  assert.deepEqual(Object.keys(data.freshnessByPage).sort(),["root",a].sort());
  assert.equal(data.freshnessByPage.root.state,"unknown");
  assert.equal(data.freshnessByPage.root.reason,"not_checked");
  assert.deepEqual(opened,[]);
  let checked = (await call("check-stale",{pageIds:[a]})).data;
  assert.deepEqual(opened,["a/main.js"]);
  assert.equal(checked.freshnessByPage[a].state,"verified");
  assert.ok(Date.parse(checked.freshnessByPage[a].checkedAt));
  opened.length = 0;
  fs.writeFileSync(path.join(root,"b/other.js"),"not cited");
  fs.writeFileSync(path.join(root,"c/main.js"),"cited by root");
  checked = (await call("check-stale",{pageIds:["root"]})).data;
  assert.deepEqual(opened.sort(),["a/main.js","b/main.js","c/main.js"]);
  assert.equal(checked.changedFilesCount,1);
  assert.deepEqual(checked.stalePages.root.changedFiles,["c/main.js"]);
  assert.equal(checked.freshnessByPage.root.state,"changed");
  assert.equal(checked.freshnessByPage[a].state,"verified");
  assert.match(frames.join(""),/"staleOnly":true/);
  assert.match(frames.join(""),/"freshnessByPage":\{[^}]*"root":\{"state":"changed"/);
  data = (await call()).data;
  assert.equal(data.freshnessByPage.root.state,"changed");
  assert.equal(data.stalePages.root.reason,"workspace_modified");
  fs.writeFileSync(path.join(root,"c/main.js"),"");
  checked = (await call("check-stale",{pageIds:["root"]})).data;
  assert.equal(checked.stalePages.root,undefined);
  assert.equal(checked.freshnessByPage.root.state,"verified");
  // A page whose cited file vanished is changed.
  fs.unlinkSync(path.join(root,"a/main.js"));
  assert.deepEqual((await call("check-stale",{pageIds:[a]})).data.stalePages[a].changedFiles,["a/main.js"]);
  fs.writeFileSync(path.join(root,"a/main.js"),"");
  // Old tree-hash pages: not verified until regenerated, and never walked.
  const list = await roots.listRoots(project);
  const old = validate.validatePageCandidate({title:"Old",regions:[{key:"r",label:"R"}],
    entities:[{draftKey:"b",displayName:"b",regionKey:"r",evidence:[{rootId:list[0].rootId,path:"b/main.js",tier:"direct_def"}]}],
    diagrams:[{id:"arch",type:"architecture",name:"Arch",semantic:{version:1,title:"Map",nodes:[{id:"b",label:"b"}],edges:[]},elementMap:{nodes:{b:{entityKey:"b"}}}}]},
    {project,baseManifest:store.readManifest(project),sourceRoots:list,scope:{pageId:b,sourceFingerprint:"sha256:"+"1".repeat(64)}});
  assert.ok(old.ok,JSON.stringify(old.errors));
  await store.publishVersion(project,{page:old.page,baseVersionId:store.readIndex(project).currentVersionId,sourceRoots:list});
  opened.length = 0;
  checked = (await call("check-stale",{pageIds:[b]})).data;
  assert.deepEqual(opened,[]);
  assert.deepEqual(checked.freshnessByPage[b],{state:"unknown",reason:"not_verified"});
  assert.equal((await call()).data.freshnessByPage[b].state,"unknown");
  assert.deepEqual(walked,[]);
});

test("generator output is verified on publish and its basis drives freshness end to end",async t=>{
  const {project,root,frames} = setup(t);
  const preset = {id:"agent",agent:"claude",name:"Claude Code",available:true,answers:true};
  const children = [];
  const {EventEmitter:Emitter} = require("node:events"), {PassThrough} = require("node:stream");
  const service = {eventBus:require("../../packages/platform/event-bus.js").createEventBus(),presets:{list:()=>({presets:[preset]}),get:()=>preset},
    agents:{answerer:()=>({command:"mock",args:[],keeps:true})}};
  const api = createCodeMapRoutes({service,send:(_,status,data)=>({status,data}),readJson:req=>req.body,spawnFn(){
    const child = Object.assign(new Emitter(),{stdout:new PassThrough(),stdin:new PassThrough(),kill(){}});
    children.push(child);
    return child;
  }});
  t.after(()=>{api.close(); service.eventBus.close();});
  const call = (route="",body)=>{
    const url = new URL("http://localhost/"+route);
    return api.handle({method:body?"POST":"GET",body},{},project,url.pathname.split("/").filter(Boolean),url);
  };
  await sleep(30);
  const walked = watchWalks(t,root);
  const {data:{job}} = await call("generate",{pageId:"root",mode:"init"});
  for (let i=0;i<300 && !children.length;i++) await sleep(10);
  const raw = {version:2,title:"Repo",purpose:"Sample.",groups:[{key:"g",label:"G"}],
    modules:["a","b"].map(d=>({key:d,name:"Module "+d,group:"g",role:"Holds "+d,files:[{path:d+"/main.js",why:"Main",role:"entry",observedSha256:sha("")}]})),
    links:[{from:"a",to:"b",kind:"call"}],mainFlow:{name:"Flow",trigger:"Start",result:"Done",steps:[{key:"one",label:"One",module:"a"},{key:"two",label:"Two",module:"b"}]}};
  children[0].stdout.write(block(raw));
  children[0].emit("close",0);
  for (let i=0;i<300 && !(await call("jobs/"+job.jobId)).data.finishedAt;i++) await sleep(10);
  assert.equal((await call("jobs/"+job.jobId)).data.phase,"done");
  const data = (await call()).data;
  assert.equal(data.state,"ready");
  assert.equal(data.freshnessByPage.root.state,"verified");
  assert.deepEqual(walked,[]);
});

test("hints: Runs and markup on cited files change a page, other files in scope make it uncertain, old pages keep their rule",async t=>{
  const {project,root} = setup(t);
  const first = await publishV2(project,"root",["a","b"]);
  const [a] = first.page.childStubs.map(stub=>stub.pageId);
  await stale.checkPages(project,{});
  assert.equal(stale.freshness(project).root.state,"verified");
  let marked = stale.markChangedFiles(project,["c/main.js"]);
  assert.equal(marked.stalePages.root,undefined);
  assert.deepEqual(stale.freshness(project).root,{state:"unknown",checkedAt:stale.freshness(project).root.checkedAt,reason:"files_changed_in_scope"});
  marked = stale.markChangedFiles(project,[{rootId:store.readIndex(project).sourceRoots[0].rootId,path:"a/main.js"}]);
  assert.deepEqual(marked.stalePages.root.changedFiles,["a/main.js"]);
  assert.equal(stale.freshness(project).root.state,"changed");
  assert.equal(stale.freshness(project)[a],undefined,"stubs have no freshness");
  // A page without a basis keeps the scope rule for Run and markup writes.
  const list = await roots.listRoots(project);
  const old = validate.validatePageCandidate({title:"Old",regions:[{key:"r",label:"R"}],
    entities:[{draftKey:"a",displayName:"a",regionKey:"r",evidence:[{rootId:list[0].rootId,path:"a/main.js",tier:"direct_def"}]}],
    diagrams:[{id:"arch",type:"architecture",name:"Arch",semantic:{version:1,title:"Map",nodes:[{id:"a",label:"a"}],edges:[]},elementMap:{nodes:{a:{entityKey:"a"}}}}]},
    {project,baseManifest:store.readManifest(project),sourceRoots:list,scope:{pageId:a}});
  assert.ok(old.ok,JSON.stringify(old.errors));
  await store.publishVersion(project,{page:old.page,baseVersionId:store.readIndex(project).currentVersionId,sourceRoots:list});
  assert.ok(stale.markChangedFiles(project,["a/new.js"]).stalePages[a]);
  assert.equal(stale.freshness(project)[a].state,"changed");
});

test("watcher hints re-hash only named cited files, mark branch moves and other files uncertain, and never walk",{skip:!WATCHES},async t=>{
  const {project,root,call} = setup(t);
  const run = async args=>{const out = await git(root,args); assert.ok(out.ok,out.stderr);};
  await run(["init","-b","main"]);
  await run(["add","."]);
  await run(["-c","user.name=Test","-c","user.email=test@example.invalid","-c","commit.gpgsign=false","commit","-m","initial"]);
  await publishV2(project,"root",["a","b"]);
  let notify;
  t.mock.method(fs,"watch",(_dir,_opts,callback)=>{
    notify = name=>callback("change",name);
    return {close(){},on(){}};
  });
  const walked = watchWalks(t,root), opened = watchOpens(t,root);
  await call();
  await call("check-stale",{pageIds:["root"]});
  assert.equal((await call()).data.freshnessByPage.root.state,"verified");
  opened.length = 0;
  const settle = async ()=>{ await sleep(650); };
  // A touched cited file whose bytes did not change: still verified.
  notify("a/main.js");
  await settle();
  assert.deepEqual(opened,["a/main.js"]);
  assert.equal((await call()).data.freshnessByPage.root.state,"verified");
  fs.writeFileSync(path.join(root,"a/main.js"),"edited");
  notify("a/main.js");
  await settle();
  let data = (await call()).data;
  assert.equal(data.freshnessByPage.root.state,"changed");
  assert.deepEqual(data.stalePages.root.changedFiles,["a/main.js"]);
  // Reverted: no longer changed, but other edits may have been missed meanwhile.
  fs.writeFileSync(path.join(root,"a/main.js"),"");
  notify("a/main.js");
  await settle();
  data = (await call()).data;
  assert.equal(data.stalePages.root,undefined);
  assert.equal(data.freshnessByPage.root.state,"unknown");
  await call("check-stale",{pageIds:["root"]});
  opened.length = 0;
  notify("c/new.js");
  await settle();
  assert.deepEqual(opened,[]);
  assert.equal((await call()).data.freshnessByPage.root.reason,"files_changed_in_scope");
  await call("check-stale",{pageIds:["root"]});
  await run(["switch","-q","-c","other"]);
  notify(".git/HEAD");
  await settle();
  assert.equal((await call()).data.freshnessByPage.root.reason,"branch_changed");
  assert.deepEqual(walked,[]);
});

test("missing and unreadable roots are skipped individually and none yields NO_CODE",async t=>{
  const {project,root,call} = setup(t);
  const missing = path.join(root,"../missing"), denied = path.join(root,"../denied");
  fs.mkdirSync(denied);
  fs.chmodSync(denied,0);
  try {
    project.codePaths = [missing,denied,root];
    const result = (await call()).data;
    assert.deepEqual(result.sourceRoots.map(r=>r.label),["repo"]);
    project.codePaths = [missing,denied];
    await assert.rejects(call(),{status:409,code:"NO_CODE"});
    project.codePaths = [missing];
    await assert.rejects(call("check-stale",{}),{status:409,code:"NO_CODE"});
  } finally { fs.chmodSync(denied,0o755); }
});
