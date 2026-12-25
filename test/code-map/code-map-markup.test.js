require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {applyPatch} = require("diff");
const ask = require("../../modules/agents/ask.js");
const {store,validate} = require("../../modules/code-map/core.js");
const {scanScope} = require("../../modules/code-map/scanner.js");
const {createCodeMapRoutes} = require("../../modules/code-map/routes.js");
const original = "const n = 1;\n";

async function fixture(t,{diagramId="arch",level}={}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"cm-markup-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const root = path.join(dir,"repo"), docsPath = path.join(dir,"docs");
  const project = {id:"p",docsPath,codePaths:[root]};
  fs.mkdirSync(root);
  const file = name=>path.join(root,name);
  const git = (...args)=>execFileSync("git",args,{cwd:root,encoding:"utf8"});
  git("init","-q");
  const ids = ["one","two"];
  for (const id of ids) fs.writeFileSync(file(id+".js"),original);
  git("add",".");
  const {sourceRoots} = await scanScope(project), {rootId} = sourceRoots[0];
  const entities = ids.map(id=>({draftKey:id,displayName:id,regionKey:"r",evidence:[{rootId,path:id+".js",tier:"direct_def"}]}));
  const diagram = {id:"arch",type:"architecture",name:"Modules",semantic:{version:1,title:"Map",nodes:ids.map(id=>({id,label:id})),edges:[]},
    elementMap:{nodes:Object.fromEntries(ids.map(id=>[id,{entityKey:id}]))}};
  const checked = validate.validatePageCandidate({title:"Map",regions:[{key:"r",label:"Region"}],entities,diagrams:[diagram]},
    {project,sourceRoots,scope:{paths:["."]}});
  assert.ok(checked.ok,JSON.stringify(checked.errors));
  const {versionId,page} = await store.publishVersion(project,{page:checked.page,sourceRoots});
  const entityId = page.entities[0].id;
  const events = [], preset = {id:"test",agent:"test",available:true,answers:true};
  const service = {eventBus:{emitCodeMapEvent:(...args)=>events.push(args)},presets:{list:()=>({presets:[preset]}),get:()=>preset},
    agents:{answerer:()=>({command:"read-only"})}};
  const mock = {classification:"code_change",impactedEntityIds:[entityId],plannedChecks:[{command:"touch BAD"}],
    files:ids.map(id=>({rootId,path:id+".js",proposedContent:"const n = 2;\n"}))};
  t.mock.method(ask,"runAgent",async(command,prompt)=>{
    assert.equal(command.command,"read-only");
    assert.match(prompt,/read.only/i);
    return JSON.stringify(mock);
  });
  const routes = createCodeMapRoutes({service,send:(_,status,data)=>({status,data}),readJson:req=>req.body});
  t.after(()=>routes.close());
  const post = (parts,body)=>routes.handle({method:"POST",body},{},project,["markup",...parts],new URL("http://localhost"));
  const returnRoute = {view:"code-map",pageId:"root",diagramId,direction:"DOWN"};
  const {data:opened} = await post(["open"],{versionId,...returnRoute,...(level && {level}),returnRoute});
  assert.deepEqual(opened.returnRoute,returnRoute);
  const {sessionId} = opened;
  assert.ok(store.readIndex(project).pinnedVersions[versionId].length);
  const canvas = path.join(docsPath,opened.canvasSource);
  const session = path.join(docsPath,".penecho/code-map/markup-sessions",sessionId+".json");
  const call = (action,body={})=>post([sessionId,action],body);
  const submit = async()=> (await call("submit",{note:"Change one and two"})).data;
  const confirm = ({codeProposal:p})=>call("confirm",{confirmToken:p.confirmToken,expectedHashes:Object.fromEntries(p.files.map(f=>[f.path,f.baseSha256]))});
  const clean = ()=>{
    assert.equal(git("diff"),"");
    assert.equal(git("ls-files","--others"),"");
  };
  return {project,canvas,session,call,submit,confirm,clean,events,file,entityId,mock,versionId,post,page};
}

test("saved widget coordinates map text after resize, label overrides refresh only the map",async t=>{
  const f = await fixture(t);
  const bundle = JSON.parse(fs.readFileSync(f.canvas)), asset = bundle.assets.find(a=>a.kind==="widget");
  assert.ok(bundle.assets.some(a=>a.kind==="preview"));
  const widget = JSON.parse(Buffer.from(asset.dataBase64,"base64"));
  assert.match(widget.html,/<svg/);
  assert.ok(widget.contentW>=300 && widget.contentH>=200);
  widget.x += 400; widget.w *= 2; widget.h *= 2;
  asset.dataBase64 = Buffer.from(JSON.stringify(widget)).toString("base64");
  const box = JSON.parse(fs.readFileSync(f.session)).boxes.one;
  bundle.manifest.textBoxes = [{x:widget.x+(box.x+5)*widget.w/widget.contentW,y:widget.y+(box.y+5)*widget.h/widget.contentH,text:"API"}];
  fs.writeFileSync(f.canvas,JSON.stringify(bundle));
  Object.assign(f.mock,{classification:"label_only",labelChanges:[{entityId:f.entityId,to:"API"}]});
  const result = (await f.call("submit")).data;
  assert.equal(result.anchors[0].entityId,f.entityId);
  assert.equal(result.codeProposal,null);
  await f.call("apply-labels",{labelChanges:result.labelChanges});
  assert.equal(store.readOverrides(f.project).entities[f.entityId].displayName,"API");
  assert.equal(store.readPage(f.project,f.versionId).diagrams[0].semantic.nodes[0].label,"API");
  assert.ok(f.events.some(e=>e[1]==="code-map-updated"));
  assert.ok(!fs.existsSync(f.canvas));
  f.clean();
});

test("ambiguous notes retain draft, discard removes incoming canvas and releases pin",async t=>{
  const f = await fixture(t);
  f.mock.classification = "ambiguous";
  const bundle = JSON.parse(fs.readFileSync(f.canvas));
  bundle.manifest.textBoxes = [{x:1,y:1,text:"Here?"}];
  fs.writeFileSync(f.canvas,JSON.stringify(bundle));
  const draft = await f.submit();
  assert.equal(draft.anchors[0].status,"needs_relocation");
  assert.equal(draft.codeProposal,null);
  assert.ok(fs.existsSync(f.session));
  await f.call("discard");
  assert.ok(!fs.existsSync(f.session) && !fs.existsSync(f.canvas));
  assert.deepEqual(store.readIndex(f.project).pinnedVersions,{});
  assert.deepEqual(store.readOverrides(f.project).entities,{});
  f.clean();
});

test("only the reviewed diff is written, fixed checks report failures separately and stale pages update",async t=>{
  const f = await fixture(t);
  f.mock.files[1].proposedContent = "const broken = ;\n";
  const draft = await f.submit();
  f.clean();
  assert.doesNotMatch(JSON.stringify(draft.codeProposal.plannedChecks),/touch BAD/);
  await assert.rejects(f.call("confirm",{confirmToken:"wrong"}),{status:403});
  f.clean();
  const {data} = await f.confirm(draft);
  assert.equal(data.written.length,2);
  assert.deepEqual(data.failed,[]);
  for (const change of draft.codeProposal.files) {
    assert.equal(applyPatch(original,change.unifiedDiff),fs.readFileSync(f.file(change.path),"utf8"));
  }
  assert.ok(data.checkResults.some(c=>!c.ok) && data.checkResults.some(c=>c.ok));
  assert.ok(data.stalePages.root);
  assert.ok(!fs.existsSync(f.file("BAD")));
});

test("one changed target prevents every write, including replay after reverting",async t=>{
  const f = await fixture(t), draft = await f.submit();
  fs.writeFileSync(f.file("two.js"),"external");
  const {status,data} = await f.confirm(draft);
  assert.equal(status,409);
  assert.equal(data.code,"HASH_MISMATCH");
  assert.equal(data.mismatched[0].path,"two.js");
  assert.equal(fs.readFileSync(f.file("one.js"),"utf8"),original);
  assert.equal(fs.readFileSync(f.file("two.js"),"utf8"),"external");
  fs.writeFileSync(f.file("two.js"),original);
  await assert.rejects(f.confirm(draft),{status:403});
  assert.notEqual((await f.submit()).codeProposal.confirmToken,draft.codeProposal.confirmToken);
});

test("partial failure preserves recovery session, traversal and swapped symlinks are refused",async t=>{
  const f = await fixture(t);
  f.mock.files[1].path = "../escape.js";
  await assert.rejects(f.submit(),{status:403});
  f.mock.files[1].path = "two.js";
  const draft = await f.submit(), second = f.file("two.js");
  fs.unlinkSync(second);
  fs.symlinkSync(f.canvas,second);
  await assert.rejects(f.confirm(draft),{status:403});
  assert.equal(fs.readFileSync(f.file("one.js"),"utf8"),original);
  fs.unlinkSync(second);
  fs.writeFileSync(second,original,{mode:0o444});
  const {data} = await f.confirm(await f.submit());
  assert.deepEqual(data.written.map(x=>x.path),["one.js"]);
  assert.deepEqual(data.failed.map(x=>x.path),["two.js"]);
  assert.equal(fs.readFileSync(second,"utf8"),original);
  assert.ok(fs.existsSync(f.session) && fs.existsSync(f.canvas));
});

test("mixed labels can be accepted first, remove the incoming Canvas and leave source approval pending",async t=>{
  const f = await fixture(t);
  Object.assign(f.mock,{classification:"mixed",labelChanges:[{entityId:f.entityId,to:"Payments"}]});
  const draft = await f.submit();
  await f.call("apply-labels",{labelChanges:draft.labelChanges});
  assert.ok(!fs.existsSync(f.canvas) && fs.existsSync(f.session));
  f.clean();
  const {data} = await f.confirm(draft);
  assert.equal(data.written.length,2);
  assert.ok(!fs.existsSync(f.session));
});

test("confirmation binds the reviewed replacement text and requires each client's base hash",async t=>{
  const f = await fixture(t), draft = await f.submit();
  const {status} = await f.call("confirm",{confirmToken:draft.codeProposal.confirmToken,expectedHashes:{}});
  assert.equal(status,409);
  const next = await f.submit();
  const session = JSON.parse(fs.readFileSync(f.session));
  session.codeProposal.files[0].proposedContent = "unreviewed";
  fs.writeFileSync(f.session,JSON.stringify(session));
  await assert.rejects(f.confirm(next),{status:403});
  f.clean();
});

test("v2 flow diagram opens for markup and a circled step resolves to its module",async t=>{
  const {contract} = require("../../modules/code-map/core.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"cm-markup-v2-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const root = path.join(dir,"repo"), docsPath = path.join(dir,"docs");
  const project = {id:"p",docsPath,codePaths:[root]};
  fs.mkdirSync(root);
  for (const id of ["one","two"]) fs.writeFileSync(path.join(root,id+".js"),original);
  execFileSync("git",["init","-q"],{cwd:root});
  const {sourceRoots} = await scanScope(project);
  const raw = {version:2,title:"Map",purpose:"Two modules.",groups:[{key:"g",label:"Group"}],
    modules:["one","two"].map(key=>({key,name:"Module "+key,group:"g",role:"Does "+key+".",files:[{path:key+".js",why:"Source",role:"core"}]})),
    links:[{from:"one",to:"two",label:"calls"}],
    mainFlow:{name:"Main flow",trigger:"Request arrives",result:"Answer sent",
      steps:[{key:"first",label:"Read the request",module:"one"},{key:"second",label:"Write the answer",module:"two"}]}};
  const checked = contract.validateAgentPage("<!-- code-map-json -->"+JSON.stringify(raw)+"<!-- /code-map-json -->",{project,sourceRoots,scope:{pageId:"root"}});
  assert.ok(checked.ok,JSON.stringify(checked.errors));
  const {versionId,page} = await store.publishVersion(project,{page:checked.page,sourceRoots});
  assert.equal(page.diagrams[0].id,"flow");
  const two = page.entities.find(e=>e.displayName==="Module two").id;
  const preset = {id:"test",agent:"test",available:true,answers:true};
  const service = {eventBus:{emitCodeMapEvent:()=>{}},presets:{list:()=>({presets:[preset]}),get:()=>preset},
    agents:{answerer:()=>({command:"read-only"})}};
  t.mock.method(ask,"runAgent",async()=>JSON.stringify({classification:"ambiguous",clarification:"What should change?"}));
  const routes = createCodeMapRoutes({service,send:(_,status,data)=>({status,data}),readJson:req=>req.body});
  t.after(()=>routes.close());
  const post = (parts,body)=>routes.handle({method:"POST",body},{},project,["markup",...parts],new URL("http://localhost"));
  const {status,data:opened} = await post(["open"],{versionId,pageId:"root",diagramId:"flow",direction:"DOWN"});
  assert.equal(status,200,JSON.stringify(opened));
  const canvas = path.join(docsPath,opened.canvasSource);
  const session = JSON.parse(fs.readFileSync(path.join(docsPath,".penecho/code-map/markup-sessions",opened.sessionId+".json")));
  assert.equal(session.boxes.second.entityId,two);
  assert.equal(session.boxes.start.entityId,null);
  const bundle = JSON.parse(fs.readFileSync(canvas)), asset = bundle.assets.find(a=>a.kind==="widget");
  const widget = JSON.parse(Buffer.from(asset.dataBase64,"base64")), box = session.boxes.second;
  bundle.manifest.textBoxes = [{x:widget.x+(box.x+5)*widget.w/widget.contentW,y:widget.y+(box.y+5)*widget.h/widget.contentH,text:"this step"}];
  fs.writeFileSync(canvas,JSON.stringify(bundle));
  const {data} = await post([opened.sessionId,"submit"],{});
  assert.deepEqual(data.anchors.map(a=>[a.matched,a.entityId,a.label]),[[true,two,"Module two"]]);
});

test("the layered board opens for markup at the requested stop and a note on a card reaches the proposal with its module",async t=>{
  for (const level of ["modules","layers"]) {
    const f = await fixture(t,{diagramId:"board",level});
    const session = JSON.parse(fs.readFileSync(f.session));
    assert.equal(session.diagramId,"board");
    assert.deepEqual(Object.keys(session.boxes).sort(),f.page.entities.map(e=>e.id).sort());
    const bundle = JSON.parse(fs.readFileSync(f.canvas)), asset = bundle.assets.find(a=>a.kind==="widget");
    const widget = JSON.parse(Buffer.from(asset.dataBase64,"base64"));
    assert.match(widget.html,/class="cmb-board"/);
    assert.match(widget.html,new RegExp('data-level="'+level+'"'));
    assert.ok(widget.contentW>=300 && widget.contentH>=200);
    const box = session.boxes[f.entityId];
    assert.equal(box.entityId,f.entityId);
    bundle.manifest.textBoxes = [{x:widget.x+(box.x+3)*widget.w/widget.contentW,y:widget.y+(box.y+3)*widget.h/widget.contentH,text:"split this"}];
    fs.writeFileSync(f.canvas,JSON.stringify(bundle));
    f.mock.impactedEntityIds = [];
    const draft = await f.submit();
    assert.deepEqual(draft.anchors.map(a=>[a.matched,a.entityId]),[[true,f.entityId]]);
    assert.ok(draft.codeProposal.impactedEntityIds.includes(f.entityId));
    f.clean();
  }
  const f = await fixture(t);
  await assert.rejects(f.post(["open"],{versionId:f.versionId,pageId:"root",diagramId:"board",level:"huge"}),{status:404});
});
