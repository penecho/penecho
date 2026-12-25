require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {EventEmitter} = require("node:events");
const {PassThrough} = require("node:stream");
const {store} = require("../../modules/code-map/core.js");
const {scanScope} = require("../../modules/code-map/scanner.js");
const {createGenerator} = require("../../modules/code-map/generator.js");

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"map-gen-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const docsPath = path.join(dir,"docs"), root = path.join(dir,"repo");
  fs.mkdirSync(path.join(docsPath,"lines"),{recursive:true});
  const write = (file,data="")=>{
    fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});
    fs.writeFileSync(path.join(root,file),data);
  };
  write("src/index.ts","export const service = true;");
  return {project:{id:"abc",name:"Sample",docsPath,codePaths:[root]},root,write};
}

test("large files remain indexed and edits beyond the symbol preview change their hash",async t=>{
  const {project,root,write} = workspace(t);
  write("large.js","export const entry = true;");
  const file = path.join(root,"large.js");
  fs.truncateSync(file,33*1024*1024);
  const scan = await scanScope(project);
  const key = scan.sourceRoots[0].rootId+":large.js";
  assert.equal(scan.fileCount,2);
  assert.deepEqual(scan.files.get(key).exports,["entry"]);
  fs.appendFileSync(file,"// end");
  const updated = await require("../../modules/code-map/scanner.js").refreshHashes(scan,[[scan.sourceRoots[0].absPath,"large.js"]]);
  assert.notEqual(updated.fileHashes[key],scan.fileHashes[key]);
  assert.equal(updated.treeFingerprint,(await scanScope(project)).treeFingerprint);
});

test("nested projects still include source beyond 64 directories",async t=>{
  const {project,write} = workspace(t);
  const file = "d/".repeat(66)+"main.js";
  write(file);
  const scan = await scanScope(project);
  assert.ok(scan.files.has(scan.sourceRoots[0].rootId+":"+file));
});

test("static local references, ignored artifacts, disjoint roots and bounded scope",async t=>{
  const {project,root,write} = workspace(t);
  write("main.js","import {service} from './src'; require('./src/index');");
  write("app.py","from lib import run");
  write("lib.py","def run(): pass");
  write("go.mod","module example.org/app");
  write("main.go",'package main\nimport "example.org/app/net"');
  write("net/net.go","package net\nfunc Start() {}");
  write("main.rs","mod engine; use crate::engine::run;");
  write("engine.rs","pub fn run() {}");
  write("build/junk.js"); write("node_modules/package/index.js");
  fs.symlinkSync(root,path.join(root,"src/loop"));
  const other = path.join(root,"../other");
  fs.mkdirSync(other); fs.writeFileSync(path.join(other,"main.js"),"");
  project.codePaths.push(other);
  const scan = await scanScope(project);
  assert.equal(scan.fileCount,10);
  for (const [file,symbol] of [["src/index.ts","service"],["lib.py","run"],["net/net.go","Start"],["engine.rs","run"]]) {
    const row = scan.hubFiles.find(r=>r.path===file);
    assert.equal(row.inboundRefCount,1,file);
    assert.ok(row.exports.includes(symbol),file);
  }
  assert.equal(Object.keys(scan.fileHashes).filter(k=>k.endsWith(":main.js")).length,2);
  const scope = {rootId:scan.sourceRoots[0].rootId,paths:["src/"]};
  const before = await scanScope(project,scope);
  assert.equal(before.fileCount,1);
  write("app.py","changed");
  assert.equal((await scanScope(project,scope)).treeFingerprint,before.treeFingerprint);
  assert.notEqual((await scanScope(project)).treeFingerprint,scan.treeFingerprint);
});


// ---------- Generator v2: no pre-scan, live activity, silence timeout, one repair, concurrent publish ----------
const {execFileSync} = require("node:child_process");
const {createHash} = require("node:crypto");
const scanner = require("../../modules/code-map/scanner.js");
const {validate} = require("../../modules/code-map/core.js");
const {listRoots} = require("../../modules/code-map/roots.js");
const stale = require("../../modules/code-map/stale.js");

const sleep = ms=>new Promise(resolve=>setTimeout(resolve,ms));
const block = value=>"<!-- code-map-json -->"+JSON.stringify(value)+"<!-- /code-map-json -->";
const sha = text=>createHash("sha256").update(text).digest("hex");
const SOURCES = {"src/api/http.js":"export const http = 1;","src/api/one.js":"1","src/api/two.js":"2",
  "src/billing/charge.js":"export const charge = 1;","src/billing/one.js":"1","src/billing/two.js":"2","lib/unused.js":"0"};
function rootMap({observed={},billingFiles,expandApi=["src/api"],expandBilling=["src/billing"],ids={}}={}) {
  const file = (p,role)=>({path:p,why:"Cited",role,...(observed[p] && {observedSha256:observed[p]})});
  return {version:2,title:"Sample",purpose:"A sample service.",groups:[{key:"core",label:"Core"}],
    modules:[
      {key:"http",name:"HTTP API",group:"core",role:"Receives requests.",...(ids.http && {existingId:ids.http}),
        files:[file("src/api/http.js","entry")],expand:{paths:expandApi,why:"Routes"}},
      {key:"billing",name:"Billing",group:"core",role:"Charges cards.",...(ids.billing && {existingId:ids.billing}),
        files:(billingFiles || ["src/billing/charge.js"]).map(p=>file(p,"core")),expand:{paths:expandBilling,why:"Payments"}}],
    links:[{from:"http",to:"billing",label:"charge",kind:"call"}],
    mainFlow:{name:"Order",trigger:"Request arrives",result:"Card charged",
      steps:[{key:"receive",label:"Receive the order",module:"http"},{key:"charge",label:"Charge the card",module:"billing"}]},
    sequences:[],uncertainties:[]};
}
function childMap(dir) {
  return {version:2,title:"Part "+dir,purpose:"The "+dir+" part.",groups:[{key:"parts",label:"Parts"}],
    modules:[{key:"one",name:dir+" one",group:"parts",role:"First step.",files:[{path:"src/"+dir+"/one.js",why:"First",role:"entry"}]},
      {key:"two",name:dir+" two",group:"parts",role:"Second step.",files:[{path:"src/"+dir+"/two.js",why:"Second",role:"core"}]}],
    links:[{from:"one",to:"two",kind:"call"}],
    mainFlow:{name:"Flow",trigger:"Start",result:"Done",steps:[{key:"first",label:"First",module:"one"},{key:"second",label:"Second",module:"two"}]}};
}
async function harness(t,{json=false,silenceMs,git=false}={}) {
  const {project,root,write} = workspace(t);
  for (const [file,text] of Object.entries(SOURCES)) write(file,text);
  if (git) {
    const run = (...args)=>execFileSync("git",args,{cwd:root,stdio:"ignore"});
    run("init","-q","-b","main");
    write(".gitignore","src/billing/generated.js\n");
    run("add",".");
    run("-c","user.name=Test","-c","user.email=test@example.invalid","-c","commit.gpgsign=false","commit","-qm","initial");
  }
  const calls = [], events = [], spawned = [];
  function spawnFn(cmd,args,{cwd}) {
    assert.notEqual(cwd,project.docsPath);
    let prompt = "";
    const child = Object.assign(new EventEmitter(),{stdout:new PassThrough(),stdin:new PassThrough(),killed:false,
      kill(){ this.killed = true; },
      line(value){ this.stdout.write((typeof value==="string" ? value : JSON.stringify(value))+"\n"); },
      reply(text){
        if (json) {
          this.line({type:"assistant",message:{content:[{type:"text",text}]}});
          this.line({type:"result",subtype:"success",result:text,session_id:"s"});
        } else this.stdout.write(text);
        setImmediate(()=>this.emit("close",0));
      }});
    spawned.push(child);
    child.stdin.on("data",data=>{prompt += data;});
    child.stdin.on("end",()=>calls.push({child,prompt}));
    return child;
  }
  const preset = {id:"agent",agent:"claude",name:"Claude Code",available:true,answers:true};
  const service = {presets:{list:()=>({presets:[preset]}),get:()=>preset},
    agents:{answerer:(_,opts)=>{
      assert.deepEqual(opts.dirs,[project.docsPath,...project.codePaths]);
      return {command:"mock",args:[],keeps:true,json};
    }},
    eventBus:{emitCodeMapEvent:(_,type,data)=>events.push({type,data:structuredClone(data),at:Date.now()})}};
  const gen = createGenerator({service,spawnFn,...(silenceMs && {silenceMs})});
  t.after(()=>gen.close());
  const wait = async (predicate,what="condition")=>{
    for (let i=0;i<600;i++) {
      if (predicate()) return;
      await sleep(10);
    }
    assert.fail("Timed out waiting for "+what+": "+JSON.stringify(gen.active(project)));
  };
  const finish = async jobId=>{
    await wait(()=>gen.get(project,jobId).finishedAt,"job end");
    return gen.get(project,jobId);
  };
  const [{rootId}] = await listRoots(project);
  // Change times of files written above must be older than the first job.
  await sleep(30);
  return {project,root,write,calls,events,spawned,gen,wait,finish,rootId,service};
}
async function initRoot(h,answer=rootMap()) {
  const {jobId} = await h.gen.start(h.project,{pageId:"root",mode:"init"});
  await h.wait(()=>h.calls.length===1,"agent start");
  h.calls[0].child.reply(block(answer));
  const job = await h.finish(jobId);
  assert.equal(job.phase,"done",JSON.stringify(job));
  return store.readManifest(h.project);
}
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
  return walked;
}

test("1. no pre-scan: scanScope throws, generation succeeds and the basis holds only cited files",async t=>{
  const h = await harness(t);
  const scan = t.mock.method(scanner,"scanScope",()=>{ throw new Error("A pre-scan is not allowed"); });
  const walked = watchWalks(t,h.root);
  const {jobId,phase,steps,agentName} = await h.gen.start(h.project,{pageId:"root",mode:"init"});
  assert.equal(phase,"explore");
  assert.deepEqual(steps.map(s=>s.id),["explore","check","publish"]);
  assert.equal(agentName,"Claude Code");
  await h.wait(()=>h.calls.length===1);
  assert.match(h.calls[0].prompt,/You are drawing one page of PenEcho's Code map/);
  assert.match(h.calls[0].prompt,/the top of the map/);
  // Every cited file carries a matching read-time hash, so the page is verified.
  h.calls[0].child.reply(block(rootMap({observed:Object.fromEntries(["src/api/http.js","src/billing/charge.js"].map(p=>[p,sha(SOURCES[p])]))})));
  const job = await h.finish(jobId);
  assert.equal(job.phase,"done",JSON.stringify(job));
  assert.deepEqual(job.steps.map(s=>s.status),["done","done","done"]);
  assert.equal(scan.mock.callCount(),0);
  assert.deepEqual(walked,[]);
  const manifest = store.readManifest(h.project);
  assert.equal(manifest.pageRefs.root.freshness,"basis");
  assert.equal(manifest.pageRefs.root.sourceFingerprint,undefined);
  const page = store.readPage(h.project,"latest","root");
  assert.equal(page.schemaVersion,2);
  assert.deepEqual(Object.keys(page.sourceBasis.files).sort(),[h.rootId+":src/api/http.js",h.rootId+":src/billing/charge.js"]);
  assert.equal(page.sourceBasis.files[h.rootId+":src/api/http.js"],"sha256:"+sha(SOURCES["src/api/http.js"]));
  assert.equal(page.sourceBasis.verification,"verified");
  assert.deepEqual(Object.keys(page.sourceBasis.roots),[h.rootId]);
  assert.equal(store.readIndex(h.project).sourceRoots[0].absPath,fs.realpathSync(h.root));
  assert.ok(h.events.some(e=>e.type==="code-map-updated" && e.data.changedPageIds.includes("root")));
});

test("2. a stream-json Read line shows a root-relative path in activity.now, at most twice a second",async t=>{
  const h = await harness(t,{json:true});
  const {jobId} = await h.gen.start(h.project,{pageId:"root",mode:"init"});
  await h.wait(()=>h.calls.length===1);
  const child = h.calls[0].child, absolute = path.join(h.project.codePaths[0],"src/api/http.js");
  child.line({type:"assistant",message:{content:[{type:"tool_use",id:"t1",name:"Read",input:{file_path:absolute}}]}});
  const activity = ()=>h.events.filter(e=>e.type==="code-map-job" && e.data.activity?.recent?.length);
  await h.wait(()=>activity().length>=1,"activity event");
  const first = activity()[0].data;
  assert.equal(first.jobId,jobId);
  assert.equal(first.agentName,"Claude Code");
  assert.equal(first.activity.now,"Read src/api/http.js");
  assert.deepEqual(first.activity.recent,[{verb:"Read",target:"src/api/http.js"}]);
  await sleep(600);
  const sent = Date.now(), before = activity().length;
  for (let i=0;i<8;i++) child.line({type:"assistant",message:{content:[{type:"tool_use",id:"g"+i,name:"Grep",input:{pattern:"charge"+i}}]}});
  child.line({type:"assistant",message:{content:[{type:"tool_use",id:"t2",name:"Read",input:{file_path:path.join(fs.realpathSync(h.root),"src/billing/charge.js")}}]}});
  await sleep(700);
  assert.ok(activity().slice(before).filter(e=>e.at-sent<1000).length<=2,"no more than two pushes in a second");
  const last = activity().at(-1).data.activity;
  assert.equal(last.now,"Read src/billing/charge.js");
  assert.equal(last.recent.length,5);
  assert.deepEqual(last.recent.at(-1),{verb:"Read",target:"src/billing/charge.js"});
  for (const e of activity()) {
    assert.doesNotMatch(JSON.stringify(e.data.activity),new RegExp(path.dirname(h.root).replace(/[.*+?^${}()|[\]\\]/g,"\\$&")));
    assert.ok(e.data.activity.recent.every(r=>r.target.length<=200));
  }
  assert.equal(h.gen.get(h.project,jobId).activity.now,"Read src/billing/charge.js");
  child.reply(block(rootMap()));
  assert.equal((await h.finish(jobId)).phase,"done");
});

test("3. a silent agent ends with TIMEOUT, output keeps it alive, Cancel kills the child",async t=>{
  const h = await harness(t,{json:true,silenceMs:150});
  const silent = await h.gen.start(h.project,{pageId:"root",mode:"init"});
  await h.wait(()=>h.calls.length===1);
  const timedOut = await h.finish(silent.jobId);
  assert.equal(timedOut.phase,"failed");
  assert.equal(timedOut.error,"The agent stopped responding.");
  assert.equal(timedOut.errorCode,"TIMEOUT");
  assert.ok(h.calls[0].child.killed);
  const busy = await h.gen.start(h.project,{pageId:"root",mode:"init"});
  await h.wait(()=>h.calls.length===2);
  for (let i=0;i<6;i++) {
    await sleep(60);
    h.calls[1].child.line({type:"system",subtype:"thinking_tokens",estimated_tokens:i});
  }
  assert.equal(h.gen.get(h.project,busy.jobId).finishedAt,undefined);
  h.calls[1].child.reply(block(rootMap()));
  assert.equal((await h.finish(busy.jobId)).phase,"done");
  const base = store.readManifest(h.project);
  const cancelled = await h.gen.start(h.project,{pageId:"root",mode:"refresh",baseVersionId:base.versionId});
  await h.wait(()=>h.calls.length===3);
  assert.deepEqual(h.gen.cancel(h.project,cancelled.jobId),{jobId:cancelled.jobId,cancelled:true});
  const job = await h.finish(cancelled.jobId);
  assert.equal(job.phase,"cancelled");
  assert.ok(h.calls[2].child.killed);
  assert.equal(store.readIndex(h.project).currentVersionId,base.versionId);
  assert.throws(()=>h.gen.cancel(h.project,cancelled.jobId),{code:"JOB_FINISHED"});
});

test("4. one repair: bad then good publishes; bad twice is a 422 with diagnostics; layout failures repair too",async t=>{
  const h = await harness(t);
  const good = await h.gen.start(h.project,{pageId:"root",mode:"init"});
  await h.wait(()=>h.calls.length===1);
  h.calls[0].child.reply("no block here");
  await h.wait(()=>h.calls.length===2);
  assert.match(h.calls[1].prompt,/Your previous answer could not be used\. Problems:/);
  assert.match(h.calls[1].prompt,/Expected one code-map-json block/);
  assert.ok(h.calls[1].prompt.startsWith(h.calls[0].prompt));
  h.calls[1].child.reply(block(rootMap()));
  assert.equal((await h.finish(good.jobId)).phase,"done");
  const base = store.readManifest(h.project);
  const bad = await h.gen.start(h.project,{pageId:"root",mode:"refresh"});
  await h.wait(()=>h.calls.length===3);
  h.calls[2].child.reply(block({...rootMap(),modules:[]}));
  await h.wait(()=>h.calls.length===4);
  assert.match(h.calls[3].prompt,/modules/);
  h.calls[3].child.reply(block({...rootMap(),title:""}));
  const failed = await h.finish(bad.jobId);
  assert.equal(failed.phase,"failed");
  assert.equal(failed.errorCode,"INVALID_MAP");
  assert.equal(failed.status,422);
  assert.match(failed.error,/^Map validation failed\./);
  assert.match(failed.error,/title/);
  assert.equal(h.calls.length,4);
  assert.equal(store.readIndex(h.project).currentVersionId,base.versionId);
  const publish = store.publishVersion;
  let attempts = 0;
  t.mock.method(store,"publishVersion",async (project,options)=>{
    assert.equal(options.expectedFingerprint,undefined);
    assert.equal(options.readFingerprint,undefined);
    assert.equal(typeof options.verifyBasis,"function");
    assert.ok(options.signal instanceof AbortSignal);
    if (++attempts===1) throw Object.assign(new Error("Layout"),{code:"LAYOUT_FAILED",diagramId:"flow",width:420,issues:["overlap"],sharedSegments:[]});
    return publish(project,options);
  });
  const layout = await h.gen.start(h.project,{pageId:"root",mode:"refresh"});
  await h.wait(()=>h.calls.length===5);
  h.calls[4].child.reply(block(rootMap()));
  await h.wait(()=>h.calls.length===6);
  assert.match(h.calls[5].prompt,/"diagramId":"flow","width":420,"issues":\["overlap"\]/);
  h.calls[5].child.reply(block(rootMap()));
  assert.equal((await h.finish(layout.jobId)).phase,"done");
});

test("5. two drills from one base both publish with exactly two agent starts",async t=>{
  const h = await harness(t);
  const base = await initRoot(h);
  const stubs = Object.entries(base.pageRefs).filter(([,r])=>r.state==="stub").map(([id])=>id);
  assert.equal(stubs.length,2);
  const publish = store.publishVersion, published = Promise.withResolvers(), attempts = new Map();
  t.mock.method(store,"publishVersion",async (project,options)=>{
    const id = options.page.pageId;
    attempts.set(id,(attempts.get(id) || 0)+1);
    // The second page waits for the first to publish, so it meets the version fence.
    if (id===stubs[1] && attempts.get(id)===1) await published.promise;
    const out = await publish(project,options);
    if (id===stubs[0]) published.resolve();
    return out;
  });
  const before = h.calls.length;
  const jobs = await Promise.all(stubs.map(pageId=>h.gen.start(h.project,{pageId,mode:"drill",baseVersionId:base.versionId})));
  await h.wait(()=>h.calls.length===before+2,"two agent starts");
  for (const call of h.calls.slice(before)) {
    const dir = /Focus \(start here[^[]*\["src\/(api|billing)"\]/.exec(call.prompt)[1];
    call.child.reply(block(childMap(dir)));
  }
  for (const {jobId} of jobs) assert.equal((await h.finish(jobId)).phase,"done");
  assert.equal(h.calls.length,before+2);
  assert.equal(h.spawned.length,before+2);
  assert.equal(attempts.get(stubs[0]),1);
  assert.equal(attempts.get(stubs[1]),2);
  const manifest = store.readManifest(h.project);
  for (const id of stubs) assert.equal(manifest.pageRefs[id].state,"ready",id);
  assert.equal(manifest.pageRefs.root.blobHash,base.pageRefs.root.blobHash);
  assert.equal(Object.keys(manifest.pageRefs).length,3);
});

test("5b. a rebase is refused when the page itself was replaced",async t=>{
  const h = await harness(t);
  const base = await initRoot(h);
  const stub = Object.keys(base.pageRefs).find(id=>base.pageRefs[id].state==="stub");
  const publish = store.publishVersion;
  let replaced = false;
  t.mock.method(store,"publishVersion",async (project,options)=>{
    if (!replaced && options.page.pageId===stub) {
      replaced = true;
      // Someone refreshes the parent with a different scope for this module first: the stub is detached.
      const raw = block(rootMap({expandBilling:["src/billing/one.js"],expandApi:["src/api/one.js"]}));
      const roots = await listRoots(project);
      const result = require("../../modules/code-map/contract.js").validateAgentPage(raw,{project,baseManifest:store.readManifest(project),scope:{pageId:"root"},sourceRoots:roots});
      assert.ok(result.ok,JSON.stringify(result.errors));
      await publish(project,{page:{...result.page,sourceBasis:{at:new Date().toISOString(),roots:{},files:{},verification:"unknown"}},baseVersionId:store.readIndex(project).currentVersionId,sourceRoots:roots});
    }
    return publish(project,options);
  });
  const {jobId} = await h.gen.start(h.project,{pageId:stub,mode:"drill"});
  await h.wait(()=>h.calls.length===2);
  h.calls[1].child.reply(block(childMap(/Focus \(start here[^[]*\["src\/(api|billing)"\]/.exec(h.calls[1].prompt)[1])));
  const job = await h.finish(jobId);
  assert.equal(job.phase,"stale_conflict");
  assert.equal(job.error,"This module's page was replaced.");
  assert.equal(h.calls.length,2);
});

test("5c. a drill is refused when its parent page was regenerated meanwhile; the parent's new version stays",async t=>{
  const h = await harness(t);
  const base = await initRoot(h);
  const rootPage = store.readPage(h.project,base.versionId,"root");
  const ids = Object.fromEntries(rootPage.entities.map(e=>[e.displayName==="HTTP API"?"http":"billing",e.id]));
  const stub = Object.keys(base.pageRefs).find(id=>base.pageRefs[id].state==="stub");
  const drill = await h.gen.start(h.project,{pageId:stub,mode:"drill",baseVersionId:base.versionId});
  await h.wait(()=>h.calls.length===2,"drill start");
  // The parent is refreshed while the child drills: same ids and scopes, a new responsibility.
  const refresh = await h.gen.start(h.project,{pageId:"root",mode:"refresh",baseVersionId:base.versionId});
  await h.wait(()=>h.calls.length===3,"refresh start");
  const changed = rootMap({ids});
  changed.modules[1].role = "Charges cards and issues refunds.";
  h.calls[2].child.reply(block(changed));
  const parentJob = await h.finish(refresh.jobId);
  assert.equal(parentJob.phase,"done",JSON.stringify(parentJob));
  const parentVersion = store.readIndex(h.project).currentVersionId;
  const parentRefs = store.readManifest(h.project).pageRefs;
  assert.notEqual(parentRefs.root.blobHash,base.pageRefs.root.blobHash);
  assert.equal(parentRefs[stub].state,"stub","the refresh keeps the child stub");
  h.calls[1].child.reply(block(childMap(/Focus \(start here[^[]*\["src\/(api|billing)"\]/.exec(h.calls[1].prompt)[1])));
  const childJob = await h.finish(drill.jobId);
  assert.equal(childJob.phase,"stale_conflict",JSON.stringify(childJob));
  assert.equal(childJob.error,"This module's page was replaced.");
  assert.equal(store.readIndex(h.project).currentVersionId,parentVersion);
  assert.equal(store.readManifest(h.project).pageRefs[stub].state,"stub");
  assert.equal(h.calls.length,3);
});

test("6. a cited file changed while generating: a read-time hash rejects, without one it is not verified",async t=>{
  const h = await harness(t);
  const file = path.join(h.root,"src/api/http.js");
  // With the agent's read-time hash of the old bytes: refused, nothing published.
  const rejected = await h.gen.start(h.project,{pageId:"root",mode:"init"});
  await h.wait(()=>h.calls.length===1);
  fs.writeFileSync(file,"export const http = 2;");
  h.calls[0].child.reply(block(rootMap({observed:{"src/api/http.js":sha(SOURCES["src/api/http.js"])}})));
  const conflict = await h.finish(rejected.jobId);
  assert.equal(conflict.phase,"stale_conflict",JSON.stringify(conflict));
  assert.equal(store.readIndex(h.project),null);
  // Without one: published with the server's baseline, but not verified.
  const unknown = await h.gen.start(h.project,{pageId:"root",mode:"init"});
  await h.wait(()=>h.calls.length===2);
  fs.writeFileSync(file,"export const http = 3;");
  h.calls[1].child.reply(block(rootMap()));
  assert.equal((await h.finish(unknown.jobId)).phase,"done");
  const page = store.readPage(h.project,"latest","root");
  assert.equal(page.sourceBasis.verification,"unknown");
  assert.equal(page.sourceBasis.files[h.rootId+":src/api/http.js"],"sha256:"+sha("export const http = 3;"));
  assert.notEqual(stale.freshness(h.project).root.state,"verified");
  // A matching read-time hash verifies even a file changed after the agent started.
  const matching = await h.gen.start(h.project,{pageId:"root",mode:"refresh"});
  await h.wait(()=>h.calls.length===3);
  fs.writeFileSync(file,"export const http = 4;");
  h.calls[2].child.reply(block(rootMap({observed:{"src/api/http.js":sha("export const http = 4;"),
    "src/billing/charge.js":sha(SOURCES["src/billing/charge.js"])}})));
  assert.equal((await h.finish(matching.jobId)).phase,"done");
  assert.equal(store.readPage(h.project,"latest","root").sourceBasis.verification,"verified");
  // A change after layout, right before the write, is caught by verifyBasis: the old version stays.
  const current = store.readIndex(h.project).currentVersionId, publish = store.publishVersion;
  t.mock.method(store,"publishVersion",async (project,options)=>publish(project,{...options,verifyBasis:async (page,extra)=>{
    fs.writeFileSync(file,"export const http = 5;");
    return options.verifyBasis(page,extra);
  }}));
  const late = await h.gen.start(h.project,{pageId:"root",mode:"refresh"});
  await h.wait(()=>h.calls.length===4);
  h.calls[3].child.reply(block(rootMap()));
  const lateJob = await h.finish(late.jobId);
  assert.equal(lateJob.phase,"stale_conflict");
  assert.match(lateJob.error,/changed while generating/);
  assert.equal(store.readIndex(h.project).currentVersionId,current);
});

test("6b. citations without a read-time hash are never verified, even for files untouched since before the job",async t=>{
  const h = await harness(t);
  await initRoot(h);
  const page = store.readPage(h.project,"latest","root");
  assert.ok(page.evidence.every(e=>e.observedSha256==null));
  assert.equal(page.sourceBasis.verification,"unknown");
  assert.equal(stale.freshness(h.project).root.state,"unknown");
  // One matching hash is not enough: every cited file needs one.
  const partial = await h.gen.start(h.project,{pageId:"root",mode:"refresh"});
  await h.wait(()=>h.calls.length===2);
  h.calls[1].child.reply(block(rootMap({observed:{"src/api/http.js":sha(SOURCES["src/api/http.js"])}})));
  assert.equal((await h.finish(partial.jobId)).phase,"done");
  assert.equal(store.readPage(h.project,"latest","root").sourceBasis.verification,"unknown");
});

test("6c. unlinking every folder during the final file check publishes nothing and ends in conflict",async t=>{
  const h = await harness(t);
  let linked = h.project;
  h.service.store = {get:()=>linked};
  const base = await initRoot(h);
  const rootsModule = require("../../modules/code-map/roots.js");
  const original = rootsModule.changedCited;
  let checks = 0;
  t.mock.method(rootsModule,"changedCited",async (...args)=>{
    checks++;
    const out = await original(...args);
    // The person unlinks every source folder while the cited files are re-read.
    linked = {...h.project,codePaths:[]};
    return out;
  });
  const job = await h.gen.start(h.project,{pageId:"root",mode:"refresh"});
  await h.wait(()=>h.calls.length===2);
  h.calls[1].child.reply(block(rootMap()));
  const end = await h.finish(job.jobId);
  assert.equal(checks,1);
  assert.equal(end.phase,"stale_conflict",JSON.stringify(end));
  assert.match(end.error,/Source folders changed/);
  assert.equal(store.readIndex(h.project).currentVersionId,base.versionId);
});

test("7. citing a git-ignored file triggers the one repair",async t=>{
  const h = await harness(t,{git:true});
  h.write("src/billing/generated.js","// built");
  const {jobId} = await h.gen.start(h.project,{pageId:"root",mode:"init"});
  await h.wait(()=>h.calls.length===1);
  h.calls[0].child.reply(block(rootMap({billingFiles:["src/billing/charge.js","src/billing/generated.js"]})));
  await h.wait(()=>h.calls.length===2 || h.gen.get(h.project,jobId).finishedAt,"repair");
  assert.equal(h.calls.length,2,JSON.stringify(h.gen.get(h.project,jobId)));
  assert.match(h.calls[1].prompt,/Your previous answer could not be used/);
  assert.match(h.calls[1].prompt,/Git ignores this file: src\/billing\/generated\.js/);
  h.calls[1].child.reply(block(rootMap()));
  assert.equal((await h.finish(jobId)).phase,"done");
  const page = store.readPage(h.project,"latest","root");
  assert.ok(!Object.keys(page.sourceBasis.files).some(k=>k.endsWith("generated.js")));
  assert.equal(page.sourceBasis.roots[h.rootId].branch,"main");
});

test("8. a v1 stub drill keeps its scope as focus and a v1 refresh keeps entity ids",async t=>{
  const h = await harness(t);
  const roots = await listRoots(h.project), {rootId} = h;
  const entities = [["api","src/api/http.js"],["billing","src/billing/charge.js"]].map(([key,file])=>({draftKey:key,displayName:key,
    regionKey:"r",childScopePaths:["src/"+key+"/"],evidence:[{rootId,path:file,tier:"direct_def"}]}));
  const v1 = validate.validatePageCandidate({title:"Old map",regions:[{key:"r",label:"Modules"}],entities,
    diagrams:[{id:"arch",type:"architecture",name:"Arch",semantic:{version:1,title:"Map",nodes:[{id:"api",label:"api"},{id:"billing",label:"billing"}],edges:[]},
      elementMap:{nodes:{api:{entityKey:"api"},billing:{entityKey:"billing"}}}}]},
    {project:h.project,sourceRoots:roots,scope:{paths:["."],sourceFingerprint:"sha256:"+"0".repeat(64)}});
  assert.ok(v1.ok,JSON.stringify(v1.errors));
  const first = await store.publishVersion(h.project,{page:v1.page,sourceRoots:roots});
  assert.equal(first.manifest.pageRefs.root.freshness,undefined);
  const ids = Object.fromEntries(first.page.entities.map(e=>[e.displayName,e.id]));
  const stub = first.page.childStubs.find(s=>s.entityId===ids.billing).pageId;
  const drill = await h.gen.start(h.project,{pageId:stub,mode:"drill"});
  await h.wait(()=>h.calls.length===1);
  const prompt = h.calls[0].prompt;
  assert.match(prompt,/This page maps the module "billing"/);
  assert.match(prompt,new RegExp('Focus \\(start here; you may read anything in the source roots\\): \\["src/billing/"\\] in root "'+rootId+'"'));
  assert.match(prompt,/Files the parent page cited for it: \["src\/billing\/charge\.js"\]/);
  assert.match(prompt,/should not repeat: \["api"\]/);
  h.calls[0].child.reply(block(childMap("billing")));
  assert.equal((await h.finish(drill.jobId)).phase,"done");
  assert.equal(store.readManifest(h.project).pageRefs[stub].state,"ready");
  // Refresh the v1 root: the prompt lists existing ids and the recorded changed files; ids survive.
  const index = store.readIndex(h.project);
  index.stalePages.root = {reason:"workspace_modified",changedFiles:["src/api/http.js"],detectedAt:new Date().toISOString()};
  fs.writeFileSync(path.join(h.project.docsPath,".penecho/code-map/index.json"),JSON.stringify(index));
  const refresh = await h.gen.start(h.project,{pageId:"root",mode:"refresh"});
  await h.wait(()=>h.calls.length===2);
  assert.match(h.calls[1].prompt,/This page already exists\. Existing modules/);
  assert.ok(h.calls[1].prompt.includes('"existingId":"'+ids.api+'"'));
  assert.match(h.calls[1].prompt,/Files changed since it was made: \["src\/api\/http\.js"\]/);
  h.calls[1].child.reply(block(rootMap({ids:{http:ids.api,billing:ids.billing},expandApi:["src/api/"],expandBilling:["src/billing/"]})));
  assert.equal((await h.finish(refresh.jobId)).phase,"done");
  const manifest = store.readManifest(h.project), page = store.readPage(h.project,"latest","root");
  assert.deepEqual(page.entities.map(e=>e.id).sort(),Object.values(ids).sort());
  assert.equal(page.schemaVersion,2);
  assert.equal(manifest.pageRefs.root.freshness,"basis");
  assert.equal(manifest.pageRefs[stub].state,"ready");
  assert.equal(store.readIndex(h.project).stalePages.root,undefined);
});

test("9. language zh reaches the prompt; start validates its input like before",async t=>{
  const h = await harness(t);
  const {jobId} = await h.gen.start(h.project,{pageId:"root",mode:"init",language:"zh"});
  await h.wait(()=>h.calls.length===1);
  assert.match(h.calls[0].prompt,/in Simplified Chinese\./);
  h.calls[0].child.reply(block(rootMap()));
  await h.finish(jobId);
  const refresh = await h.gen.start(h.project,{pageId:"root",mode:"refresh"});
  await h.wait(()=>h.calls.length===2);
  assert.match(h.calls[1].prompt,/in English\./);
  const duplicate = await h.gen.start(h.project,{pageId:"root",mode:"refresh"});
  assert.equal(duplicate.jobId,refresh.jobId);
  assert.equal(duplicate.deduped,true);
  h.gen.cancel(h.project,refresh.jobId);
  await assert.rejects(h.gen.start(h.project,{pageId:"root",mode:"init"}),{code:"INVALID_PAGE",status:400});
  await assert.rejects(h.gen.start(h.project,{pageId:"root",mode:"refresh",language:7}),{code:"INVALID_PAGE",status:400});
  await assert.rejects(h.gen.start(h.project,{pageId:"root",mode:"refresh",baseVersionId:"v_old"}),{code:"STALE_CONFLICT",status:409});
});

test("no agent available fails the job without spawning anything",async t=>{
  const {project} = workspace(t);
  const gen = createGenerator({service:{}});
  t.after(()=>gen.close());
  const {jobId} = await gen.start(project,{mode:"init"});
  for (let i=0;i<100 && !gen.get(project,jobId).finishedAt;i++) await sleep(10);
  const job = gen.get(project,jobId);
  assert.equal(job.phase,"failed");
  assert.equal(job.errorCode,"NO_AGENT");
  assert.equal(store.readIndex(project),null);
});

test("an explicit map agent cannot fall back or join another agent's job",async t=>{
  const h=await harness(t);
  const start=preset=>h.gen.start(h.project,{mode:"init",preset});
  await assert.rejects(start("gone"),{code:"NO_AGENT"});
  const first=await start("agent");
  assert.equal(first.agentName,"Claude Code");
  assert.equal((await start("agent")).deduped,true);
  const presets=h.service.presets.list().presets;
  presets.push({...presets[0],id:"different",agent:"codex",name:"Codex"});
  h.service.presets.list=()=>({presets});
  h.service.presets.get=id=>presets.find(p=>p.id===id);
  await assert.rejects(start("different"),{code:"STALE_CONFLICT"});
});

test("map instructions reach the agent privately and only identical requests share a job",async t=>{
  const h=await harness(t);
  const start=instructions=>h.gen.start(h.project,{mode:"init",instructions});
  await assert.rejects(start({}),{code:"INVALID_INSTRUCTIONS"});
  await assert.rejects(start("a".repeat(2001)),{code:"INVALID_INSTRUCTIONS"});
  const note='Show retries\n失败时 <retry>';
  const job=await start(" "+note+" ");
  assert.equal(JSON.stringify(job).includes("Show retries"),false);
  assert.equal((await start(note)).deduped,true);
  await assert.rejects(start("Other focus"),{code:"STALE_CONFLICT"});
  await assert.rejects(start(""),{code:"STALE_CONFLICT"});
  await h.wait(()=>h.calls.length===1);
  assert.ok(h.calls[0].prompt.includes(JSON.stringify(note).replace("<","\\u003c")));
});

test("file concepts independently persist both diagrams without changing map structure",async t=>{
  const h = await harness(t), map = rootMap();
  delete map.modules[0].expand;
  const base = await initRoot(h,map);
  const page = store.readPage(h.project,base.versionId), entityId = page.entities[0].id;
  assert.ok(!page.entities[0].childPageId);
  const start = (diagramType,id=entityId)=>h.gen.start(h.project,{mode:"diagram",entityId:id,diagramType,language:"zh"});
  await assert.rejects(start("sequence","missing"),{code:"INVALID_ENTITY"});
  await assert.rejects(start("board"),{code:"INVALID_DIAGRAM"});
  const seq = await start("sequence"), flow = await start("workflow");
  assert.notEqual(seq.jobId,flow.jobId);
  assert.equal((await start("sequence")).jobId,seq.jobId);
  await h.wait(()=>h.calls.length===3);
  const answers = {
    sequence:{title:"调用",participants:[{id:"handler",label:"handle"},{id:"pick",label:"pick"}],messages:[{from:"handler",to:"pick",label:"选择"}]},
    workflow:{title:"判断",nodes:[{id:"a",label:"开始",type:"start"},{id:"b",label:"完成",type:"end"}],edges:[{from:"a",to:"b"}]}
  };
  for (const {child,prompt} of h.calls.slice(1)) {
    assert.match(prompt,/src\/api\/http.js/);
    assert.doesNotMatch(prompt,/billing\/charge/);
    child.reply(block(prompt.includes("participants") ? answers.sequence : answers.workflow));
  }
  const results = await Promise.all([h.finish(seq.jobId),h.finish(flow.jobId)]);
  for (const job of results) assert.equal(job.phase,"done",job.error);
  assert.deepEqual(store.readManifest(h.project),base);
  assert.deepEqual(store.readPage(h.project,base.versionId),page);
  const {createCodeMapRoutes} = require("../../modules/code-map/routes.js");
  const api = createCodeMapRoutes({service:h.service,send:(_,status,data)=>data,readJson:req=>req.body});
  t.after(()=>api.close());
  const get = id=>api.handle({method:"GET"},{},h.project,["pages","root"],new URL("http://localhost/?diagram="+id));
  const board = await get("board");
  assert.equal(board.page.moduleDiagrams.filter(d=>d.entityId===entityId).length,2);
  for (const job of results) {
    const {activeDiagram:d} = await get(job.diagramId);
    assert.equal(d.type,job.diagramType);
    assert.match(d.svg,/<svg/);
    assert.equal(d.entityId,entityId);
    assert.equal(d.stale,false);
  }
  const post = (parts,body)=>api.handle({method:"POST",body},{},h.project,["markup",...parts],new URL("http://localhost"));
  const opened = await post(["open"],{versionId:base.versionId,pageId:"root",diagramId:results[0].diagramId});
  assert.ok(opened.sessionId);
  await post([opened.sessionId,"discard"],{});
  const changed = await start("sequence");
  await h.wait(()=>h.calls.length===4);
  h.write("src/api/http.js","new source");
  h.calls[3].child.reply(block(answers.sequence));
  assert.equal((await h.finish(changed.jobId)).phase,"stale_conflict");
  assert.equal((await get(results[0].diagramId)).activeDiagram.stale,true);
  const refresh = await h.gen.start(h.project,{mode:"refresh"});
  await h.wait(()=>h.calls.length===5);
  map.modules[0].existingId = entityId;
  map.modules[0].name = "API";
  h.calls[4].child.reply(block(map));
  assert.equal((await h.finish(refresh.jobId)).phase,"done");
  assert.equal((await get("board")).page.moduleDiagrams.length,2);
  const next = await start("sequence");
  await h.wait(()=>h.calls.length===6);
  h.calls[5].child.reply(block({...answers.sequence,title:"New sequence"}));
  assert.equal((await h.finish(next.jobId)).diagramId,results[0].diagramId);
  assert.equal((await get(results[0].diagramId)).activeDiagram.stale,false);
  assert.equal((await get(results[1].diagramId)).activeDiagram.stale,true);
  assert.equal((await get("board")).page.moduleDiagrams.length,2);
});

test("one real participant is enough, and unsupported logic never replaces saved details",async t=>{
  const h = await harness(t);
  const base = await initRoot(h);
  const entityId = store.readPage(h.project,base.versionId).entities[0].id;
  const start = ()=>h.gen.start(h.project,{mode:"diagram",entityId,diagramType:"sequence"});
  const job = await start();
  await h.wait(()=>h.calls.length===2);
  const msg = {title:"Recur",participants:[{id:"fn",label:"fn"}],messages:[{from:"fn",to:"fn",label:"again"}]};
  h.calls[1].child.reply(block({...msg,messages:[{from:"fn",to:"absent",label:"bad"}]}));
  await h.wait(()=>h.calls.length===3);
  assert.match(h.calls[2].prompt,/unknown endpoint/);
  h.calls[2].child.reply(block(msg));
  assert.equal((await h.finish(job.jobId)).phase,"done");
  const saved = store.readDetails(h.project,"root");
  const retry = await start();
  await h.wait(()=>h.calls.length===4);
  h.calls[3].child.reply(block({unavailable:"No call found"}));
  assert.equal((await h.finish(retry.jobId)).errorCode,"NO_FLOW");
  assert.deepEqual(store.readDetails(h.project,"root"),saved);
});
