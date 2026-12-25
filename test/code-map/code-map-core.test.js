require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {store,validate,rank,render} = require("../../modules/code-map/core.js");

function setup(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),"code-map-"));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const root = path.join(tmp,"repo");
  const project = {id:"p",docsPath:path.join(tmp,"docs"),codePaths:[root]};
  for (const file of ["a.js","b.js","src/c.js","node_modules/d.js","public/lines/bundle.js","../other"]) {
    fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});
    fs.writeFileSync(path.join(root,file),"");
  }
  fs.symlinkSync(path.join(tmp,"other"),path.join(root,"link"));
  fs.symlinkSync("node_modules/d.js",path.join(root,"alias"));
  const sourceRoots = [{rootId:"r",absPath:root,treeFingerprint:"before"}];
  const scope = {rootId:"r",paths:["."],sourceFingerprint:"before"};
  const check = (candidate,baseManifest=null) => validate.validatePageCandidate(candidate,{project,baseManifest,scope});
  const publish = (page,baseVersionId=null,opts={}) => store.publishVersion(project,{page,baseVersionId,sourceRoots,expectedFingerprint:"before",...opts});
  return {project,check,publish,tmp};
}
function draft(...rows) {
  const entities = rows.map(([displayName,file,existingId,formerIds],i)=>({
    draftKey:"k"+i,displayName,existingId,formerIds,regionKey:"reg",kind:"service",responsibility:"Test",
    evidence:[{rootId:"r",path:file,tier:"direct_def"}]
  }));
  const nodes = entities.map(e=>({id:e.draftKey,label:"Draft"}));
  const diagrams = ["architecture","workflow"].map(type=>({type,id:type,name:type,
    semantic:{version:1,title:"Example",nodes:nodes.map(n=>type==="workflow"?{...n,type:"process"}:n),edges:[]},
    elementMap:{nodes:Object.fromEntries(nodes.map(n=>[n.id,{entityKey:n.id}]))}}));
  return {title:"Overview",purpose:"Example",regions:[{key:"reg",label:"Runtime"}],entities,diagrams};
}
test("immutable snapshots, rename, explicit lineage, overrides, pin retention and GC",async t=>{
  const {project,check,publish} = setup(t);
  const first = await check(draft(["Old","a.js"]));
  assert.ok(first.ok,JSON.stringify(first.errors));
  const id = first.page.entities[0].id;
  assert.match(id,/^ent_[a-f0-9]{8}$/);
  const v1 = (await publish(first.page)).versionId;
  for (const key of ["run:1","run:1","run:2"]) store.pinVersion(project,v1,key);
  store.unpinVersion(project,v1,"run:2");
  assert.deepEqual(store.readIndex(project).pinnedVersions[v1],["run:1"]);
  const second = await check(draft(["New","b.js",id]),store.readManifest(project));
  const v2 = (await publish(second.page,v1)).versionId;
  const labels = page => page.diagrams.map(d=>d.semantic.nodes[0].label);
  assert.deepEqual(labels(store.readPage(project,v2,"root")),["New","New"]);
  store.saveOverrides(project,{entities:{[id]:{displayName:"Visible"}}});
  assert.deepEqual(labels(store.readPage(project,"latest","root")),["Visible","Visible"]);
  assert.deepEqual(labels(store.readPage(project,v1,"root")),["Old","Old"]);
  assert.equal(store.readPage(project,v1,"root").relatedFiles[0].path,"a.js");
  assert.deepEqual(Object.keys(store.readManifest(project).fileIndex),["r:b.js"]);
  const split = await check(draft(["New","a.js",null,[id]],["Other","b.js",null,[id]]),store.readManifest(project));
  const ids = split.page.entities.map(e=>e.id);
  assert.ok(!ids.includes(id));
  const v3 = (await publish(split.page,v2)).versionId;
  assert.deepEqual(store.readManifest(project).entityRegistry[id].splitInto,ids);
  const merge = await check(draft(["New","a.js",null,ids]),store.readManifest(project));
  const merged = merge.page.entities[0];
  await publish(merge.page,v3);
  const registry = store.readManifest(project).entityRegistry;
  for (const old of ids) assert.equal(registry[old].mergedInto,merged.id);
  assert.deepEqual(registry[merged.id].formerIds,ids);
  assert.ok(![...ids,id].includes(merged.id));
  store.pruneUnpinned(project,1);
  assert.ok(store.readManifest(project,v1));
  assert.equal(store.readManifest(project,v2),null);
  store.unpinVersion(project,v1,"run:1");
  store.pruneUnpinned(project,1);
  assert.equal(store.readManifest(project,v1),null);
});
test("rejects unsafe paths, geometry, invalid references, cycles and oversize graphs",async t=>{
  const {check} = setup(t);
  for (const file of ["../other","link","alias","missing","node_modules/d.js","public/lines/bundle.js","src/../a.js"]) {
    assert.equal((await check(draft(["A",file]))).ok,false,file);
  }
  for (const mutate of [
    p=>p.entities.push(...Array(20).fill(p.entities[0]).map((e,i)=>({...e,draftKey:"more"+i}))),
    p=>p.diagrams.push({type:"sequence",id:"seq",name:"Sequence",semantic:{version:1,title:"Seq",
      participants:Array.from({length:17},(_,i)=>({id:"p"+i,label:"P"})),messages:[{from:"p0",to:"p1",label:"Hi"}]},
      elementMap:{participants:Object.fromEntries(Array.from({length:17},(_,i)=>["p"+i,{entityKey:"k0"}]))}}),
    p=>p.diagrams[0].semantic.nodes[0].x=1,
    p=>p.diagrams[1].semantic.edges.push({from:"k0",to:"k0"}),
    p=>delete p.diagrams[0].elementMap.nodes.k0,
    p=>p.title="<script>alert(1)</script>",
    p=>p.entities[0].childScopePaths=["."],
    p=>p.diagrams[0].semantic.nodes[0].entityId="bad",
    p=>p.diagrams[0].elementMap.nodes.k0.entityKey="unknown"
  ]) {
    const p = draft(["A","a.js"]);
    mutate(p);
    const result = await check(p);
    assert.ok(!result.ok && result.errors.length,String(mutate));
  }
  const json = JSON.stringify({page:draft(["A","a.js"])});
  assert.ok((await check("<!-- code-map-json -->"+json+"<!-- /code-map-json -->")).ok);
  assert.equal((await check("```json\n"+json.replace('"page":','"page":null,"page":')+"\n```")).ok,false);
});
test("technical prose stays inert and SVG labels are escaped",async t=>{
  const {check} = setup(t);
  const page = draft(["Promise<void> & T","a.js"]);
  page.purpose = "Wraps `fetch` calls";
  page.entities[0].responsibility = "Returns Promise<void>";
  page.entities[0].evidence[0].reason = "git diff output is parsed";
  const result = check({page});
  assert.ok(result.ok,result.errors.join());
  assert.equal(result.page.purpose,page.purpose);
  assert.equal(result.page.entities[0].responsibility,page.entities[0].responsibility);
  assert.equal(result.page.evidence[0].reason,page.entities[0].evidence[0].reason);
  for (const diagram of result.page.diagrams) {
    const {svg} = await render.renderDiagram(diagram,{width:1080,height:720,direction:"auto"});
    assert.match(svg,/Promise&lt;void&gt; &amp; T/);
    assert.doesNotMatch(svg,/<void>/);
  }
});
test("marker blocks allow one optional JSON fence and still reject duplicates",t=>{
  const {check} = setup(t);
  const json = JSON.stringify({page:draft(["A","a.js"])});
  const fence = body=>"```json\n"+body+"\n```";
  const block = body=>"<!-- code-map-json -->\n"+body+"\n<!-- /code-map-json -->";
  for (const input of [fence(json),block(json),block(fence(json))]) {
    const result = check(input);
    assert.ok(result.ok,result.errors.join());
  }
  const duplicate = json.replace('"title":','"t\\u0069tle":null,"title":');
  assert.match(check(block(fence(duplicate))).errors.join(),/Duplicate JSON member: title/);
  for (const input of [block(fence(json)+fence(json)),block(json)+block(json),block(fence(json)+" extra")]) {
    assert.equal(check(input).ok,false);
  }
});
test("forbidden fields and control characters report nested paths",t=>{
  const {check} = setup(t);
  for (const field of ["x","html","svg","shell","commands","__proto__","constructor","prototype"]) {
    const page = draft(["A","a.js"]);
    page.entities[0].evidence[0] = {...page.entities[0].evidence[0],[field]:"bad"};
    assert.ok(check({page}).errors.join().includes("page.entities[0].evidence[0]."+field),field);
  }
  const page = draft(["A","a.js"]);
  page.entities[0].responsibility = "bad\u0000text";
  assert.match(check({page}).errors.join(),/page\.entities\[0\]\.responsibility/);
});
test("publish fences leave the last readable version intact",async t=>{
  const {project,check,publish} = setup(t);
  const {page} = await check(draft(["A","a.js"]));
  const {versionId} = await publish(page);
  await assert.rejects(publish(page,null),{state:"stale_conflict"});
  await assert.rejects(publish(page,versionId,{expectedFingerprint:"after"}),{state:"stale_conflict"});
  await assert.rejects(publish(page,versionId,{signal:AbortSignal.abort()}));
  assert.equal(store.readIndex(project).currentVersionId,versionId);
});
test("pinned files, tier, links, known inbound count, entry, path and unknown counts",()=>{
  const evidence = [["z",2,0],["b",1,2],["a",1,2],["entry",1,2,true],["unknown",1,null],["zero",1,0],["call",3,50],["guess",5,80],["node_modules/foo",9,88]]
    .map(([path,n,inboundRefCount,isEntry])=>({rootId:"r",path,entityIds:Array.from({length:n},(_,i)=>"e"+i),
      inboundRefCount,isEntry,tier:path==="call"?"direct_call":path==="guess"?"inferred":"direct_def"}));
  const rows = rank.rankPageFiles({evidence},{liveFiles:["live"],outOfScopeFiles:["outside"]});
  assert.deepEqual(rows.slice(0,2).map(r=>r.path).sort(),["live","outside"]);
  assert.deepEqual(rows.slice(2).map(r=>r.path),["z","entry","a","b","zero","unknown","call","guess"]);
  assert.equal(rows.find(r=>r.path==="unknown").inboundRefCount,null);
  assert.equal(rank.rankPageFiles({evidence},{entityId:"e1",sort:"inbound"})[0].path,"guess");
});
test("detects even reverse, same-source subsegments and ignores point intersections",()=>{
  const edge = (id,points)=>({id,from:"a",to:id,sections:[points],labels:[]});
  const layout = {nodes:[],groups:[],edges:[edge("b",[[0,0],[10,0]]),edge("c",[[12,.5],[6,.5]]),edge("d",[[1,0],[1,9]])]};
  assert.equal(render.inspectCodeMapLayout(layout).sharedSegments.length,1);
  layout.edges[1].sections = [[[9,0],[12,0]]];
  assert.equal(render.inspectCodeMapLayout(layout).sharedSegments.length,0);
});
test("cache buckets isolate labels and manual orientations",async t=>{
  const {check,tmp} = setup(t);
  const diagram = (await check(draft(["Cache","a.js"]))).page.diagrams[0];
  const opts = {cacheDir:tmp,width:410,direction:"RIGHT"};
  const first = await render.renderDiagram(diagram,opts);
  assert.ok(!first.cacheHit);
  assert.ok(fs.readdirSync(tmp).some(f=>f.endsWith(".json")));
  assert.ok((await render.renderDiagram(diagram,{...opts,width:500})).cacheHit);
  const id = diagram.elementMap.nodes.k0.entityId;
  const changed = await render.renderDiagram(diagram,{...opts,overrides:{entities:{[id]:{displayName:"A & B"}}}});
  assert.match(changed.svg,/A &amp; B/);
  assert.ok(!changed.cacheHit);
  assert.equal((await render.renderDiagram(diagram,{...opts,direction:"DOWN"})).resolvedDirection,"DOWN");
});

test("multi-root overview keeps identical file names distinct and scopes drill pages",async t=>{
  const {project,tmp} = setup(t);
  const other = path.join(tmp,"second");
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other,"a.js"),"");
  project.codePaths.push(other);
  const sourceRoots = project.codePaths.map((absPath,i)=>({absPath,rootId:i?"other":"r"}));
  const candidate = draft(["Git repository","a.js"],["Node server","a.js"]);
  candidate.entities[1].evidence[0].rootId = "other";
  const result = validate.validatePageCandidate(candidate,{project,sourceRoots,scope:{paths:["."]}});
  assert.ok(result.ok,JSON.stringify(result.errors));
  assert.equal(result.page.relatedFiles.length,2);
  const {manifest} = await store.publishVersion(project,{page:result.page,sourceRoots});
  assert.deepEqual(Object.keys(manifest.fileIndex).sort(),["other:a.js","r:a.js"]);
  assert.equal(validate.validatePageCandidate(candidate,{project,sourceRoots,scope:{rootId:"r",paths:["."]}}).ok,false);
});
test("only one concurrent publication wins, and final scan can veto publishing",async t=>{
  const {project,check,publish} = setup(t);
  const {page} = check(draft(["A","a.js"]));
  await assert.rejects(publish(page,null,{readFingerprint:async()=>"changed"}),{state:"stale_conflict"});
  assert.equal(store.readIndex(project),null);
  const results = await Promise.allSettled([publish(page),publish(page)]);
  assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(results.find(r=>r.status==="rejected").reason.state,"stale_conflict");
});
test("pinned rows survive filtering without losing their evidence",()=>{
  const evidence = [{rootId:"r",path:"a",tier:"direct_def",entityIds:["old"],inboundRefCount:12}];
  const [row] = rank.rankPageFiles({evidence},{entityId:"new",outOfScopeFiles:["a"]});
  assert.equal(row.tier,"direct_def");
  assert.equal(row.inboundRefCount,12);
  assert.ok(row.outOfScope);
});
test("cache survives a fresh module and manual selection survives auto layout",async t=>{
  const {check,tmp} = setup(t);
  const diagram = check(draft(["A","a.js"],["B","b.js"])).page.diagrams[0];
  diagram.semantic.edges.push({id:"invoke",from:"k0",to:"k1"});
  diagram.elementMap.edges = {invoke:{observed:false}};
  const options = {cacheDir:tmp,width:1080,direction:"RIGHT"};
  const original = await render.renderDiagram(diagram,options);
  assert.match(original.svg,/data-observed="false"/);
  const file = require.resolve("../../modules/code-map/render.js");
  delete require.cache[file];
  const cached = await require(file).renderDiagram(diagram,options);
  assert.ok(cached.cacheHit);
  assert.equal(cached.svg,original.svg);
});

test("drill cannot widen a stub, point back to its parent or cite an ancestor file",async t=>{
  const {project,check,publish} = setup(t);
  const p = draft(["Source","src/c.js"]);
  p.entities[0].childScopePaths = ["src/"];
  const {page} = check(p);
  const {manifest} = await publish(page);
  const pageId = page.childStubs[0].pageId;
  const drill = (candidate,paths) => validate.validatePageCandidate(candidate,{project,baseManifest:manifest,scope:{pageId,rootId:"r",paths}});
  assert.ok(drill(draft(["C","src/c.js"])).ok);
  assert.equal(drill(draft(["A","a.js"]),["."]).ok,false);
  assert.equal(drill(draft(["A","a.js"])).ok,false);
  assert.equal(drill({...draft(["C","src/c.js"]),parentPageId:pageId}).ok,false);
  const broken = structuredClone(manifest);
  broken.pageRefs.root.parentPageId = pageId;
  assert.equal(validate.validatePageCandidate(p,{project,baseManifest:broken,scope:{rootId:"r"}}).ok,false);
  const child = drill(draft(["C","src/c.js"])).page;
  await publish(child,manifest.versionId);
  const current = store.readPage(project,"latest","root");
  assert.equal(current.diagrams[0].elementMap.nodes.k0.drillReady,true);
  assert.match((await render.renderDiagram(current.diagrams[0])).svg,/1 part ›/);
  assert.equal(store.readPage(project,manifest.versionId,"root").diagrams[0].elementMap.nodes.k0.drillReady,false);
});
test("publishing rechecks cited paths after asynchronous layout",async t=>{
  const {project,check,publish} = setup(t);
  const {page} = check(draft(["A","a.js"]));
  fs.unlinkSync(path.join(project.codePaths[0],"a.js"));
  await assert.rejects(publish(page));
  assert.equal(store.readIndex(project),null);
});
test("sequence inspection checks message labels as well as arrow routes",()=>{
  const layout = {participants:[],messages:[0,1].map(i=>({
    id:"m"+i,points:[[0,i*100],[90,i*100]],labelX:10,labelY:30,labelWidth:70,titleLines:["Message"]
  }))};
  assert.ok(render.inspectCodeMapLayout(layout).issues.some(s=>s.includes("Labels overlap")));
});
test("duplicate child scope through a directory alias is rejected",t=>{
  const {project,check} = setup(t);
  fs.symlinkSync(".",path.join(project.codePaths[0],"same"),"dir");
  const p = draft(["Source","a.js"]);
  p.entities[0].childScopePaths = ["same/"];
  assert.equal(check(p).ok,false);
});
test("large branching and looping workflow reflows into compact sections cleanly",async()=>{
  const nodes = [
    {id:"s",label:"Start app",type:"start"},
    {id:"n1",label:"Check lock",type:"decision"},
    {id:"n2",label:"Load settings",type:"process"},
    {id:"n3",label:"Spawn server",type:"process"},
    {id:"n4",label:"Listen on port",type:"process"},
    {id:"n5",label:"Ready in time?",type:"decision"},
    {id:"n6",label:"Open window",type:"process"},
    {id:"n7",label:"Watch child",type:"decision"},
    {id:"n8",label:"Retry or quit?",type:"decision"},
    {id:"e",label:"Finished",type:"end"}
  ];
  const edges = [
    {id:"e0",from:"s",to:"n1"},
    {id:"e1",from:"n1",to:"n2",label:"first"},
    {id:"e2",from:"n1",to:"e",label:"already running"},
    {id:"e3",from:"n2",to:"n3"},
    {id:"e4",from:"n3",to:"n4"},
    {id:"e5",from:"n4",to:"n5"},
    {id:"e6",from:"n5",to:"n6",label:"yes"},
    {id:"e7",from:"n5",to:"e",label:"timeout"},
    {id:"e8",from:"n6",to:"n7"},
    {id:"e9",from:"n7",to:"n3",kind:"loop",label:"crash"},
    {id:"e10",from:"n7",to:"n8",label:"repeated"},
    {id:"e11",from:"n7",to:"e",label:"quit"},
    {id:"e12",from:"n8",to:"n3",kind:"loop",label:"retry"},
    {id:"e13",from:"n8",to:"e",label:"quit"}
  ];
  const diagram = {
    type:"workflow",
    semantic:{version:1,title:"Launcher",nodes,edges},
    elementMap:{nodes:Object.fromEntries(nodes.map(n=>[n.id,{entityId:"ent_"+n.id}]))}
  };
  const auto = await render.renderDiagram(diagram,{width:1000,height:440,direction:"auto"});
  const down = await render.renderDiagram(diagram,{width:1000,height:440,direction:"DOWN"});
  assert.equal(auto.mode,"wrapped");
  assert.deepEqual(auto.issues,[]);
  assert.deepEqual(auto.sharedSegments,[]);
  assert.ok(auto.height < down.height * 0.6,`expected sectioned height ${auto.height} < 60% of DOWN ${down.height}`);
  assert.match(auto.svg,/<g data-edge-label="[^"]+"/);
  assert.doesNotMatch(auto.svg,/<g data-edge-label="[^"]+"[^>]*><rect /);
});
test("a module's flow draws as a flowchart: diamonds for short questions, colour by step kind, routes on the outline",async()=>{
  const nodes = [
    {id:"s",label:"New Ask arrives",type:"start"},
    {id:"q",label:"Model stopped?",type:"decision"},
    {id:"long",label:"Has every candidate model already run out of its usage for today?",type:"decision"},
    {id:"a",label:"Hand to next model",type:"process"},
    {id:"b",label:"Wait for a model",type:"process"},
    {id:"e",label:"Work finishes",type:"end"}
  ];
  const edges = [{from:"s",to:"q"},{from:"q",to:"e",label:"No"},{from:"q",to:"long",label:"Yes"},
    {from:"long",to:"a",label:"No"},{from:"long",to:"b",label:"Yes"},{from:"a",to:"e"},{from:"b",to:"e"}];
  const ref = {entityId:"ent",regionId:"agents",keepLabel:true};
  const diagram = {type:"workflow",semantic:{version:1,title:"Autopilot",nodes,edges},elementMap:{nodes:Object.fromEntries(nodes.map(n=>[n.id,ref]))}};
  for (const direction of ["DOWN","RIGHT","auto"]) {
    const out = await render.renderDiagram(diagram,{width:1000,height:700,direction});
    assert.deepEqual(out.issues,[]);
    const shape = id => out.svg.match(new RegExp(`<g data-node-id="${id}"[^>]*>(?:<title>[^<]*</title>)?<(?:polygon points="([^"]*)"|rect)[^>]*stroke="([^"]+)"`));
    const corners = shape("q")[1].split(" ").map(p=>p.split(",").map(Number));
    assert.equal(corners.length,4,"a short question is a diamond");
    assert.equal(shape("long")[1].split(" ").length,6,"a long question keeps the compact hexagon");
    assert.equal(shape("q")[2],"#c65316");
    assert.equal(shape("a")[2],"#315eea");
    assert.equal(shape("s")[2],"#5d6b80");
    // Each route that starts on the diamond starts on its outline, not on the empty corner of its box.
    const {x,y,width,height} = out.boxes.q, cx = x+width/2, cy = y+height/2;
    const starts = [...out.svg.matchAll(/data-from="q"[^>]* d="M ?([-\d.]+)[ ,]([-\d.]+)/g)].map(m=>[Number(m[1]),Number(m[2])]);
    assert.equal(starts.length,2);
    for (const [px,py] of starts) assert.ok(Math.abs(Math.abs(px-cx)/(width/2)+Math.abs(py-cy)/(height/2)-1)<0.03,`route starts on the outline (${px},${py})`);
  }
  // A flow across several modules keeps its region colours.
  const mixed = structuredClone(diagram);
  mixed.elementMap.nodes.a = {entityId:"other",regionId:"cloud"};
  const out = await render.renderDiagram(mixed,{width:1000,height:700,regions:[{id:"agents",label:"Agents",color:"teal"},{id:"cloud",label:"Cloud",color:"purple"}]});
  assert.match(out.svg,/<g data-node-id="q"[^>]*>(?:<title>[^<]*<\/title>)?<polygon[^>]*stroke="#087f88"/);
});
test("a module's flow is asked for in few plain words and a wordy one is refused",()=>{
  const details = require("../../modules/code-map/module-diagrams.js");
  const target = type => ({entity:{id:"e",regionId:"r",displayName:"Autopilot",responsibility:"Picks the model"},files:[{rootId:"r",path:"a.js"}],type});
  const roots = [{rootId:"r",absPath:"/repo"}];
  const flow = details.prompt(target("workflow"),roots,"en","");
  assert.match(flow,/nodes: 3–10/);
  assert.match(flow,/at most 4 words/);
  assert.match(flow,/no function, file or variable names/);
  assert.match(flow,/Yes \/ No/);
  assert.doesNotMatch(flow,/Preserve symbol names/);
  assert.match(details.prompt(target("workflow"),roots,"zh",""),/10 Chinese characters[\s\S]*是 \/ 否/);
  assert.match(details.prompt(target("sequence"),roots,"en",""),/Preserve symbol names/);
  const block = data => "<!-- code-map-json -->"+JSON.stringify(data)+"<!-- /code-map-json -->";
  const chain = (n,label=i=>"Step "+i) => ({title:"Flow",
    nodes:Array.from({length:n},(_,i)=>({id:"n"+i,label:label(i),type:i===0?"start":i===n-1?"end":"process"})),
    edges:Array.from({length:n-1},(_,i)=>({from:"n"+i,to:"n"+(i+1)}))});
  const compile = data => details.compile(block(data),target("workflow"),"root");
  assert.equal(compile(chain(12)).semantic.nodes.length,12);
  assert.throws(()=>compile(chain(13)),/at most 10/);
  assert.throws(()=>compile(chain(3,i=>i===1?"choose: guess kind and difficulty, pickAgent by model rule":"Step")),/Step label too long/);
  assert.throws(()=>compile(chain(3,i=>i===1?"先猜测任务的种类和难度然后再按照模型规则挑选":"步骤")),/Step label too long/);
  const branchy = {title:"Flow",nodes:[{id:"s",label:"Start",type:"start"},{id:"q",label:"Ready?",type:"decision"},{id:"a",label:"Go",type:"end"},{id:"b",label:"Stop",type:"end"}],
    edges:[{from:"s",to:"q"},{from:"q",to:"a",label:"Yes"},{from:"q",to:"b",label:"no: picked by hand or orchestrated"}]};
  assert.throws(()=>compile(branchy),/Branch label too long/);
});
test("architecture routes collapse unnecessary bends and omit white label backdrops",async()=>{
  const nodes = [
    {id:"ui",label:"Browser UI",group:"app",type:"frontend"},
    {id:"cli",label:"Launcher",group:"app",type:"backend"},
    {id:"srv",label:"Local server",group:"app",type:"backend"},
    {id:"orch",label:"Orchestrator",group:"app",type:"backend"},
    {id:"eng",label:"Tasks engine",group:"app",type:"backend"},
    {id:"mcp",label:"MCP bridge",group:"app",type:"backend"},
    {id:"run",label:"Agent runners",group:"app",type:"backend"}
  ];
  const edges = [
    {id:"e1",from:"cli",to:"srv",label:"starts server"},
    {id:"e2",from:"ui",to:"srv",label:"HTTP API"},
    {id:"e3",from:"srv",to:"ui",label:"serves pages"},
    {id:"e4",from:"srv",to:"eng",label:"handles tasks"},
    {id:"e5",from:"srv",to:"mcp",label:"socket routes"},
    {id:"e6",from:"orch",to:"eng",label:"creates runs"},
    {id:"e7",from:"eng",to:"run",label:"launch agent"},
    {id:"e8",from:"run",to:"eng",label:"activity results"},
    {id:"e9",from:"run",to:"srv",label:"uses token"}
  ];
  const diagram = {
    type:"architecture",
    semantic:{version:1,title:"App",domains:[{id:"app",label:"App",color:"blue"}],groups:[{id:"app",label:"App",domain:"app"}],nodes,edges},
    elementMap:{nodes:Object.fromEntries(nodes.map(n=>[n.id,{entityId:"ent_"+n.id}]))}
  };
  const out = await render.renderDiagram(diagram,{width:1080,height:720,direction:"DOWN"});
  assert.deepEqual(out.issues,[]);
  assert.deepEqual(out.sharedSegments,[]);
  assert.match(out.svg,/<g data-edge-label="e1"/);
  assert.doesNotMatch(out.svg,/<g data-edge-label="[^"]+"[^>]*><rect /);
  const paths = [...out.svg.matchAll(/<path data-edge-id="([^"]+)"[^>]*?\bd="([^"]+)"/g)];
  const byId = Object.fromEntries(paths.map(m=>[m[1],(m[2].match(/Q/g)||[]).length]));
  assert.ok(byId.e6 <= 1,`expected <=1 bend for orchestrator->engine, got ${byId.e6}`);
  assert.ok(byId.e5 <= 1,`expected <=1 bend for server->mcp, got ${byId.e5}`);
  assert.ok(byId.e8 === 0,`expected straight return edge runners->engine, got ${byId.e8}`);
  const totalBends = Object.values(byId).reduce((a,b)=>a+b,0);
  assert.ok(totalBends <= 10,`expected <=10 total bends across 9 edges, got ${totalBends}: ${JSON.stringify(byId)}`);
});
