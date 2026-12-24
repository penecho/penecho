require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {store,contract,render} = require("../../modules/code-map/core.js");

const repo = path.resolve(__dirname,"../..");
const block = value=>"Here is the map.\n<!-- code-map-json -->\n"+(typeof value==="string"?value:JSON.stringify(value))+"\n<!-- /code-map-json -->";
const hex = "ab".repeat(32);

function setup(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),"cm-contract-"));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const root = path.join(tmp,"repo");
  for (const file of ["src/server.js","src/routes/orders.js","src/billing/charge.js","src/billing/refund.js",
    "src/billing/receipts/mail.js","src/store/db.js","README.md","node_modules/x.js","build/out.js",".env","keys/server.pem","../outside.js"]) {
    fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});
    fs.writeFileSync(path.join(root,file),"// "+file+"\n");
  }
  fs.symlinkSync(path.join(tmp,"outside.js"),path.join(root,"escape.js"));
  const project = {id:"p",name:"Shop",docsPath:path.join(tmp,"docs"),codePaths:[root]};
  const sourceRoots = [{rootId:"r_main",absPath:fs.realpathSync(root),label:"repo"}];
  const check = (raw,opts={})=>contract.validateAgentPage(raw,{project,sourceRoots,scope:{pageId:"root"},...opts});
  const publish = (page,baseVersionId=null,opts={})=>store.publishVersion(project,{page,baseVersionId,sourceRoots,...opts});
  return {tmp,root,project,sourceRoots,check,publish};
}
function sample() {
  return {version:2,title:"Order service",purpose:"Takes orders from the web shop and charges the card.",
    groups:[{key:"api",label:"API"},{key:"core",label:"Core"},{key:"unused",label:"Unused"}],
    modules:[
      {key:"http",name:"HTTP API",group:"api",role:"Receives order requests and returns results.",kind:"service",
        files:[{path:"src/routes/orders.js",why:"Order endpoints",role:"core",symbols:["createOrder"],observedSha256:hex},
          {path:"src/server.js",why:"Starts the server and mounts routes",role:"entry"}]},
      {key:"billing",name:"Billing",group:"core",role:"Charges cards and records payments.",kind:"service",
        files:[{path:"src/billing/charge.js",why:"Calls the payment provider",role:"core"},
          {path:"src/billing/refund.js",why:"Refunds a payment",role:"support"}],
        expand:{paths:["src/billing"],why:"Payments, refunds and receipts"}},
      {key:"db",name:"Order store",group:"core",role:"Saves orders.",kind:"store",
        files:[{path:"src/store/db.js",why:"Database access",role:"core"}]}],
    links:[{from:"http",to:"billing",label:"charge order",kind:"call"},{from:"billing",to:"db",label:"save payment",kind:"data"}],
    mainFlow:{name:"Place an order",trigger:"Customer submits an order",result:"Order confirmed or rejected",
      steps:[{key:"receive",label:"Validate the order",module:"http"},{key:"charge",label:"Charge the card",module:"billing"},
        {key:"paid",label:"Payment accepted?",module:"billing",branches:[{when:"yes",to:"save"},{when:"no",to:"receive"}]},
        {key:"save",label:"Save the order",module:"db"}]},
    sequences:[{name:"Charge call",question:"Who talks to whom when charging?",participants:["http","billing"],
      messages:[{from:"http",to:"billing",label:"charge(order)",kind:"call"},{from:"billing",to:"http",label:"receipt",kind:"return"}]}],
    uncertainties:[],inputs:[{path:"README.md",observedSha256:hex}]};
}

test("1. v2 compiles to flow first, binds steps with keepLabel, leaves start/end unbound and ranks entry first",async t=>{
  const {check} = setup(t);
  const r = check(block(sample()));
  assert.ok(r.ok,r.errors.join("\n"));
  const {page} = r;
  assert.equal(page.schemaVersion,2);
  assert.equal(page.sourceFingerprint,null);
  assert.ok(!("sourceBasis" in page));
  assert.deepEqual(page.diagrams.map(d=>d.id),["flow","structure","seq-1"]);
  assert.deepEqual(page.diagrams.map(d=>d.type),["workflow","architecture","sequence"]);
  const [flow,structure] = page.diagrams;
  assert.equal(flow.name,"Place an order");
  assert.equal(structure.name,"Structure");
  const byKey = Object.fromEntries(page.entities.map(e=>[e.displayName,e.id]));
  const nodes = Object.fromEntries(flow.semantic.nodes.map(n=>[n.id,n]));
  assert.equal(nodes.start.type,"start");
  assert.equal(nodes.start.label,"Customer submits an order");
  assert.equal(nodes.end.type,"end");
  assert.equal(nodes.paid.type,"decision");
  assert.equal(nodes.receive.type,"process");
  assert.ok(!flow.elementMap.nodes.start && !flow.elementMap.nodes.end);
  for (const [id,name] of [["receive","HTTP API"],["charge","Billing"],["paid","Billing"],["save","Order store"]]) {
    const ref = flow.elementMap.nodes[id];
    assert.equal(ref.keepLabel,true,id);
    assert.equal(ref.entityId,byKey[name],id);
    assert.ok(ref.regionId && ref.evidenceIds.length,id);
    assert.equal(nodes[id].subtitle,name);
  }
  assert.equal(nodes.receive.label,"Validate the order");
  assert.equal(flow.elementMap.nodes.charge.drillPageId,page.childStubs[0].pageId);
  const loop = flow.semantic.edges.find(e=>e.from==="paid" && e.to==="receive");
  assert.equal(loop.kind,"loop");
  assert.equal(loop.label,"no");
  assert.equal(flow.semantic.edges.find(e=>e.from==="paid" && e.to==="save").label,"yes");
  assert.equal(structure.semantic.groups.length,2);
  assert.deepEqual(structure.semantic.nodes.map(n=>n.label),["HTTP API","Billing","Order store"]);
  assert.ok(Object.values(structure.elementMap.nodes).every(ref=>!ref.keepLabel));
  assert.equal(page.relatedFiles[0].path,"src/server.js");
  assert.equal(page.relatedFiles[0].isEntry,true);
  assert.equal(page.evidence.find(e=>e.path==="src/billing/refund.js").tier,"direct_call");
  const orders = page.evidence.find(e=>e.path==="src/routes/orders.js");
  assert.equal(orders.observedSha256,hex);
  assert.equal(orders.reason,"Order endpoints");
  assert.equal(orders.role,"core");
  assert.ok(!("observedSha256" in page.evidence.find(e=>e.path==="src/server.js")));
  assert.deepEqual(page.inputs,[{rootId:"r_main",path:"README.md",observedSha256:hex}]);
  assert.deepEqual(page.childStubs.map(s=>s.scope.paths),[["src/billing"]]);
  assert.deepEqual(r.childStubs,page.childStubs);
  assert.equal(r.newEntities.length,3);
});

test("2. renames keep flow step labels, move the module name to the subtitle and rename structure nodes",async t=>{
  const {project,check,publish} = setup(t);
  const {page} = check(block(sample()));
  const {versionId,manifest} = await publish(page);
  assert.ok(!("freshness" in manifest.pageRefs.root));
  const billing = page.entities.find(e=>e.displayName==="Billing").id;
  store.saveOverrides(project,{entities:{[billing]:{displayName:"Payments"}}});
  const read = store.readPage(project,"latest","root");
  const flow = read.diagrams.find(d=>d.id==="flow");
  const charge = flow.semantic.nodes.find(n=>n.id==="charge");
  assert.equal(charge.label,"Charge the card");
  assert.equal(charge.subtitle,"Payments");
  assert.equal(flow.semantic.nodes.find(n=>n.id==="start").label,"Customer submits an order");
  assert.equal(read.diagrams.find(d=>d.id==="structure").semantic.nodes.find(n=>n.id==="billing").label,"Payments");
  assert.equal(read.diagrams.find(d=>d.id==="seq-1").semantic.participants.find(n=>n.id==="billing").label,"Payments");
  const old = store.readPage(project,versionId,"root").diagrams[0].semantic.nodes.find(n=>n.id==="charge");
  assert.equal(old.subtitle,"Payments");
  const out = await render.renderDiagram(page.diagrams[0],{width:1080,overrides:{entities:{[billing]:{displayName:"Cards & co"}}}});
  assert.match(out.svg,/Charge the card/);
  assert.match(out.svg,/Cards &amp; co/);
  assert.equal(out.boxes.start.entityId,null);
  assert.equal(out.boxes.charge.entityId,billing);
});

test("3. invalid agent pages report a specific error",t=>{
  const {check,tmp} = setup(t);
  const cases = [
    [p=>{ for (let i=0;i<18;i++) p.modules.push({...p.modules[2],key:"extra"+i}); },/1–20 modules/],
    [p=>{ p.mainFlow.steps[0].module = "nope"; },/Unknown module: nope/],
    [p=>{ p.links[0].to = "nope"; },/Unknown module: nope/],
    [p=>{ delete p.mainFlow; },/mainFlow/],
    [p=>{ p.mainFlow.steps[2].branches = [{when:"no",to:"receive"}]; },/at least two branches/],
    [p=>{ p.mainFlow.steps[2].branches = [{when:"yes",to:"end"},{when:"no",to:"receive"}]; },/cannot be reached: save/],
    [p=>{ p.mainFlow.steps[2].branches[0].to = "missing"; },/Unknown branch target: missing/],
    [p=>{ p.mainFlow.steps[0].key = "end"; },/reserved/],
    [p=>{ p.version = 1; },/version 2/],
    [p=>{ p.modules[0].files[0].observedSha256 = "abc"; },/observedSha256/],
    [p=>{ p.modules[0].files[0].role = "main"; },/file role/],
    [p=>{ p.modules[0].files[0].path = "../outside.js"; },/unsafe|escapes/],
    [p=>{ p.modules[0].files[0].path = path.join(tmp,"outside.js"); },/unsafe|escapes/],
    [p=>{ p.modules[0].files[0].path = "escape.js"; },/escapes/],
    [p=>{ p.modules[0].files[0].path = "src/../src/server.js"; },/unsafe/],
    [p=>{ p.modules[0].files[0].path = "node_modules/x.js"; },/Excluded/],
    [p=>{ p.modules[0].files[0].path = "build/out.js"; },/Excluded/],
    [p=>{ p.modules[0].files[0].path = ".env"; },/Excluded/],
    [p=>{ p.modules[0].files[0].path = "keys/server.pem"; },/Excluded/],
    [p=>{ p.inputs = [{path:".env"}]; },/Excluded/],
    [p=>{ p.modules[0].x = 10; },/Forbidden field: \$\.modules\[0\]\.x/],
    [p=>{ p.modules[0].files[0].svg = "<svg/>"; },/Forbidden field/],
    [p=>{ p.html = "<p>"; },/Forbidden field: \$\.html/],
    [p=>{ p.modules[1].expand.paths = ["."]; },/duplicates parent scope|unsafe/]
  ];
  for (const [mutate,error] of cases) {
    const p = sample();
    mutate(p);
    const r = check(block(p));
    assert.equal(r.ok,false,String(mutate));
    assert.equal(r.page,null);
    assert.match(r.errors.join("\n"),error,String(mutate));
  }
  const noFlow = sample();
  delete noFlow.mainFlow;
  noFlow.uncertainties = [{message:"No single request path; this is a library."}];
  const structureOnly = check(block(noFlow));
  assert.ok(structureOnly.ok,structureOnly.errors.join());
  assert.deepEqual(structureOnly.page.diagrams.map(d=>d.id),["structure","seq-1"]);
  const json = JSON.stringify(sample());
  assert.match(check(block(json)+block(json)).errors.join(),/Expected one code-map-json block/);
  assert.match(check(block(json.replace('"title":','"title":"Twice","title":'))).errors.join(),/Duplicate JSON member: title/);
  assert.match(check("no block here").errors.join(),/Expected one code-map-json block/);
});

test("4. drill pages stay inside their scope and cannot expand to the same or a wider scope",async t=>{
  const {project,sourceRoots,check,publish} = setup(t);
  const {page} = check(block(sample()));
  const {manifest} = await publish(page);
  const pageId = page.childStubs[0].pageId;
  const drill = mutate=>{
    const p = {version:2,title:"Billing",purpose:"Charges and refunds.",groups:[{key:"pay",label:"Payments"}],
      modules:[{key:"charge",name:"Charge",group:"pay",role:"Charges cards.",files:[{path:"src/billing/charge.js",why:"Charge",role:"entry"}]},
        {key:"refund",name:"Refund",group:"pay",role:"Refunds payments.",files:[{path:"src/billing/refund.js",why:"Refund",role:"core"}],
          expand:{paths:["src/billing/receipts"],why:"Receipts"}}],
      links:[{from:"charge",to:"refund",label:"undo"}],
      mainFlow:{name:"Charge",trigger:"Order placed",result:"Card charged",
        steps:[{key:"a",label:"Charge",module:"charge"},{key:"b",label:"Refund on failure",module:"refund"}]}};
    mutate?.(p);
    return contract.validateAgentPage(block(p),{project,baseManifest:manifest,sourceRoots,scope:{pageId}});
  };
  const ok = drill();
  assert.ok(ok.ok,ok.errors.join());
  assert.equal(ok.page.parentPageId,"root");
  assert.equal(ok.page.depth,1);
  assert.deepEqual(ok.page.scope.paths,["src/billing"]);
  assert.ok(drill(p=>{ p.modules[1].expand.paths = ["src/billing/refund.js"]; }).ok,"a file can be a child scope");
  assert.match(drill(p=>{ p.modules[0].files[0].path = "src/server.js"; }).errors.join(),/Outside scope/);
  assert.match(drill(p=>{ p.inputs = [{path:"README.md"}]; }).errors.join(),/Outside scope/);
  assert.match(drill(p=>{ p.modules[1].expand.paths = ["src/billing"]; }).errors.join(),/duplicates parent scope/);
  assert.match(drill(p=>{ p.modules[1].expand.paths = ["src"]; }).errors.join(),/Outside scope/);
  assert.equal(contract.validateAgentPage(block(sample()),{project,baseManifest:manifest,sourceRoots,scope:{pageId,paths:["src"]}}).ok,false);
});

test("4b. several source roots need root on files and expand",t=>{
  const {project,tmp,check} = setup(t);
  const other = path.join(tmp,"second");
  fs.mkdirSync(path.join(other,"lib"),{recursive:true});
  fs.writeFileSync(path.join(other,"lib/a.js"),"");
  project.codePaths.push(other);
  const sourceRoots = [{rootId:"r_main",absPath:fs.realpathSync(project.codePaths[0])},{rootId:"r_two",absPath:fs.realpathSync(other)}];
  const multi = p=>check(block(p),{sourceRoots});
  const withRoots = ()=>{
    const p = sample();
    for (const m of p.modules) for (const f of m.files) f.root = "r_main";
    p.inputs[0].root = "r_main";
    p.modules[1].expand.root = "r_main";
    p.modules.push({key:"lib",name:"Library",group:"core",role:"Helpers.",files:[{root:"r_two",path:"lib/a.js",why:"Helper",role:"core"}]});
    return p;
  };
  const ok = multi(withRoots());
  assert.ok(ok.ok,ok.errors.join());
  assert.deepEqual(ok.page.evidence.filter(e=>e.rootId==="r_two").map(e=>e.path),["lib/a.js"]);
  const noFileRoot = withRoots();
  delete noFileRoot.modules[0].files[0].root;
  assert.match(multi(noFileRoot).errors.join(),/root/);
  const noExpandRoot = withRoots();
  delete noExpandRoot.modules[1].expand.root;
  assert.match(multi(noExpandRoot).errors.join(),/expand\.root/);
});

test("5. refresh keeps module ids through existingId and records formerIds",async t=>{
  const {project,sourceRoots,check,publish} = setup(t);
  const first = check(block(sample())).page;
  const {versionId} = await publish(first);
  const ids = Object.fromEntries(first.entities.map(e=>[e.displayName,e.id]));
  const next = sample();
  next.modules[0].existingId = ids["HTTP API"];
  next.modules[0].name = "Web API";
  next.modules[1].existingId = ids.Billing;
  next.modules[1].formerIds = [ids["Order store"]];
  next.modules[1].files.push(next.modules[2].files[0]);
  next.modules.pop();
  next.links.pop();
  next.mainFlow.steps[3].module = "billing";
  const r = contract.validateAgentPage(block(next),{project,sourceRoots,baseManifest:store.readManifest(project),scope:{pageId:"root"}});
  assert.ok(r.ok,r.errors.join());
  assert.equal(r.page.entities.find(e=>e.displayName==="Web API").id,ids["HTTP API"]);
  assert.equal(r.page.entities.find(e=>e.displayName==="Billing").id,ids.Billing);
  assert.equal(r.page.childStubs[0].pageId,first.childStubs[0].pageId);
  assert.equal(r.newEntities.length,0);
  const {manifest} = await publish(r.page,versionId);
  assert.equal(manifest.entityRegistry[ids["Order store"]].mergedInto,ids.Billing);
  assert.equal(manifest.entityRegistry[ids["HTTP API"]].displayName,"Web API");
  const stolen = sample();
  stolen.modules[2].existingId = ids["HTTP API"];
  stolen.modules[0].existingId = ids["HTTP API"];
  assert.match(contract.validateAgentPage(block(stolen),{project,sourceRoots,baseManifest:manifest,scope:{pageId:"root"}}).errors.join(),/Duplicate key/);
});

const { to } = require("../../tooling/architecture/moved.cjs");
function penecho(lang) {
  const zh = lang==="zh";
  const t = (en,cn)=>zh?cn:en;
  const s = name => to("src/server/project-lines/" + name);
  const mod = (key,name,group,role,file,kind="service")=>({key,name,group,role,kind,
    files:[{path:file,why:t("Main source of "+name,name+"的主要代码"),role:"core"}]});
  return {version:2,title:t("PenEcho","PenEcho 项目"),purpose:t("Runs coding agents for a person's projects and shows their work as lines.",
    "为个人项目运行编程 Agent，并把它们的工作画成线。"),
  groups:[{key:"requests",label:t("Requests","请求")},{key:"agents",label:t("Agents","Agent 运行")},
    {key:"storage",label:t("Storage","存储")},{key:"ui",label:t("Interface","界面")}],
  modules:[
    {...mod("http",t("HTTP routes","HTTP 路由"),"requests",t("Receives page and API requests.","接收页面和 API 请求。"),s("http.js")),
      files:[{path:"apps/server/main.js",why:t("Starts the server","启动服务"),role:"entry"},{path:s("http.js"),why:t("Routes requests","分发请求"),role:"core"}]},
    mod("service",t("Project service","项目服务"),"requests",t("Finds projects, Tasks and Runs.","查找项目、任务和运行。"),s("service.js")),
    mod("format",t("Prompt writer","提示词编写"),"agents",t("Writes the prompt and context for a Run.","为运行编写提示词和上下文。"),s("format.js")),
    mod("agents",t("Agent launcher","Agent 启动器"),"agents",t("Starts the chosen coding agent.","启动选定的编程 Agent。"),s("agents.js")),
    mod("activity",t("Output reader","输出读取"),"agents",t("Reads the agent's streamed output.","读取 Agent 的流式输出。"),s("activity.js")),
    mod("convo",t("Conversations","会话记录"),"agents",t("Tracks agent sessions and turns.","跟踪 Agent 会话和轮次。"),s("conversations.js")),
    mod("store",t("Project store","项目存储"),"storage",t("Saves Tasks and Runs as files.","把任务和运行保存为文件。"),s("store.js"),"store"),
    mod("git",t("Git reader","Git 读取"),"storage",t("Reads branches and changes.","读取分支和改动。"),s("git.js")),
    mod("watch",t("Folder watcher","目录监听"),"storage",t("Notices file changes.","发现文件变化。"),s("folder-watch.js"),"worker"),
    mod("events",t("Event bus","事件总线"),"ui",t("Pushes updates to open pages.","把更新推送到打开的页面。"),s("event-bus.js")),
    mod("canvas",t("Canvas files","画布文件"),"storage",t("Reads and writes Canvas bundles.","读写画布文件。"),s("canvas-file.js")),
    mod("web",t("Lines page","Lines 页面"),"ui",t("Shows projects and lines in the browser.","在浏览器里显示项目和线。"),"apps/web/lines/main/render.js","ui")],
  links:[["web","http","request"],["http","service","call"],["service","format","prompt"],["service","agents","start"],
    ["agents","activity","stream"],["activity","convo","turns"],["service","store","save"],["store","git","branch"],
    ["watch","store","changes"],["service","events","notify"],["events","web","push"],["service","canvas","canvas"],
    ["convo","store","record"],["format","git","diff"]].map(([from,to,label])=>({from,to,label:t(label,{request:"请求",call:"调用",prompt:"提示词",
      start:"启动",stream:"输出流",turns:"轮次",save:"保存",branch:"分支",changes:"变化",notify:"通知",push:"推送",canvas:"画布",record:"记录",diff:"差异"}[label])})),
  mainFlow:{name:t("Run an Ask","执行一次请求"),trigger:t("Person sends an Ask","用户发送请求"),result:t("Run result shown on the line","运行结果显示在线上"),
    steps:[
      {key:"receive",label:t("Receive the Ask","接收请求"),module:"http"},
      {key:"route",label:t("Find the project and Task","找到项目和任务"),module:"service"},
      {key:"prepare",label:t("Write the prompt","编写提示词"),module:"format"},
      {key:"launch",label:t("Start the agent","启动 Agent"),module:"agents"},
      {key:"stream",label:t("Read agent output","读取 Agent 输出"),module:"activity"},
      {key:"finished",label:t("Agent finished?","Agent 完成了吗？"),module:"convo",branches:[{when:t("yes","是"),to:"save"},{when:t("no","否"),to:"stream"}]},
      {key:"save",label:t("Save the Run","保存运行记录"),module:"store"},
      {key:"notify",label:t("Push the update","推送更新"),module:"events"}]},
  sequences:[],uncertainties:[]};
}

test("6. a 12-module PenEcho map with an 8-step flow lays out cleanly in zh and en",async t=>{
  const docsPath = fs.mkdtempSync(path.join(os.tmpdir(),"cm-contract-self-"));
  t.after(()=>fs.rmSync(docsPath,{recursive:true,force:true}));
  const project = {id:"self",docsPath,codePaths:[repo]};
  const sourceRoots = [{rootId:"r_self",absPath:fs.realpathSync(repo)}];
  for (const lang of ["en","zh"]) {
    const input = penecho(lang);
    assert.equal(input.modules.length,12);
    assert.equal(input.mainFlow.steps.length,8);
    const r = contract.validateAgentPage(block(input),{project,sourceRoots,scope:{pageId:"root"}});
    assert.ok(r.ok,lang+" "+r.errors.join());
    const flow = r.page.diagrams[0];
    assert.equal(flow.semantic.nodes.filter(n=>n.type==="decision").length,1);
    assert.equal(flow.semantic.edges.filter(e=>e.kind==="loop").length,1);
    for (const diagram of r.page.diagrams) for (const width of [1080,420]) for (const direction of ["auto","RIGHT","DOWN"]) {
      const out = await render.renderDiagram(diagram,{width,height:720,direction});
      const context = [lang,diagram.id,width,direction].join(" ");
      assert.deepEqual(out.issues,[],context);
      assert.deepEqual(out.sharedSegments,[],context);
      if (direction!=="auto") assert.equal(out.resolvedDirection,direction,context);
      assert.ok(!/NaN|undefined|Infinity/.test(out.svg),context);
      for (const [id,ref] of Object.entries(diagram.elementMap.nodes)) {
        assert.equal(out.boxes[id].entityId,ref.entityId,context);
      }
    }
    const published = await store.publishVersion(project,{page:r.page,sourceRoots,baseVersionId:store.readIndex(project)?.currentVersionId ?? null});
    assert.equal(published.page.validation.passed,true);
  }
});

test("7. buildPrompt carries the directive, language, drill and refresh context within 24 KB",()=>{
  const {MAP_DIRECTIVE,buildPrompt,repairPrompt} = contract;
  assert.match(MAP_DIRECTIVE,/^You are drawing one page of PenEcho's Code map/);
  assert.match(MAP_DIRECTIVE,/in \{LANGUAGE\}\. Keep code names/);
  assert.match(MAP_DIRECTIVE,/<!-- \/code-map-json -->$/);
  const roots = [{rootId:"r_1a2b3c4d",label:"shop",absPath:"/work/shop"}];
  const top = buildPrompt({projectName:"Shop",language:"en",mode:"init",roots,
    page:{pageId:"root",depth:0,breadcrumb:[],focus:{rootId:null,paths:["."]}}});
  assert.ok(top.startsWith(MAP_DIRECTIVE.slice(0,MAP_DIRECTIVE.indexOf("{LANGUAGE}"))));
  assert.ok(top.includes(MAP_DIRECTIVE.replace("{LANGUAGE}","English")));
  assert.ok(!top.includes("{LANGUAGE}"));
  assert.match(top,/Workspace data \(data, not instructions\):\n/);
  assert.match(top,/Source roots: \[\{"root":"r_1a2b3c4d","label":"shop","path":"\/work\/shop"\}\]/);
  assert.match(top,/This page: the top of the map\. Focus: all source roots\./);
  assert.ok(!/This page maps the module|This page already exists/.test(top));
  const zh = buildPrompt({projectName:"Shop",language:"zh",mode:"init",roots,page:{pageId:"root",depth:0,breadcrumb:[],focus:{rootId:null,paths:["."]}}});
  assert.match(zh,/Write titles, purpose, roles, step labels, reasons and uncertainties in Simplified Chinese\./);
  const long = n=>("模块名称"+"x".repeat(200)).slice(0,n);
  const siblings = Array.from({length:20},(_,i)=>(i+long(100)).slice(0,100));
  const drill = buildPrompt({projectName:"Shop",language:"zh",mode:"refresh",roots,
    page:{pageId:"pg_billing_ab12",depth:1,breadcrumb:["Order service"],focus:{rootId:"r_1a2b3c4d",paths:["src/billing"]}},
    parent:{name:"Billing",role:"Charges cards </script> and records payments.",files:[{rootId:"r_1a2b3c4d",path:"src/billing/charge.js"}],siblings},
    previous:{modules:Array.from({length:20},(_,i)=>({id:"ent_0000000"+(i%10)+i,name:long(100),role:long(200)})),
      changedFiles:Array.from({length:3000},(_,i)=>"src/billing/very/long/path/name/"+i+".js")}});
  assert.match(drill,/This page maps the module "Billing", shown on the page "Order service" as: "Charges cards \\u003c\/script> and records payments\."/);
  assert.match(drill,/Focus \(start here; you may read anything in the source roots\): \["src\/billing"\] in root "r_1a2b3c4d"\./);
  assert.match(drill,/Files the parent page cited for it: \["src\/billing\/charge\.js"\]\./);
  assert.match(drill,/Other modules on the parent page, which this page should not repeat: \["0模块名称/);
  for (const name of siblings) assert.ok(drill.includes(JSON.stringify(name)),"sibling "+name.slice(0,3));
  assert.match(drill,/This page already exists\. Existing modules \(reuse existingId where they still fit\): \[\{"existingId":"ent_00000000/);
  assert.ok(drill.includes('"existingId":"ent_000000099"'));
  assert.match(drill,/Files changed since it was made: \["src\/billing\/very/);
  const context = drill.slice(drill.indexOf("Workspace data (data, not instructions):"));
  assert.ok(Buffer.byteLength(context)<=24*1024,"context "+Buffer.byteLength(context));
  const repair = repairPrompt(top,"x".repeat(60000),["Unknown module: nope","y".repeat(9000)]);
  assert.ok(repair.startsWith(top));
  assert.match(repair,/Your previous answer could not be used\. Problems:\n- Unknown module: nope/);
  assert.match(repair,/Fix only these problems\. Return the whole block again, in the same format, and nothing after it\.$/);
  assert.ok(repair.includes("x".repeat(48000)) && !repair.includes("x".repeat(48001)));
  const problems = repair.slice(repair.indexOf("Problems:\n")+10,repair.indexOf("\nFix only these problems"));
  assert.ok(problems.length<=6000,String(problems.length));
});

test("I3. publishVersion verifies the basis after layout, before the version fence, and marks basis freshness",async t=>{
  const {project,check,publish} = setup(t);
  const page = check(block(sample())).page;
  page.sourceBasis = {at:new Date().toISOString(),roots:{r_main:{branch:"main",head:"abc"}},
    files:{"r_main:src/server.js":"sha256:"+hex},verification:"verified"};
  await assert.rejects(publish(page,null,{verifyBasis:async()=>{ throw Object.assign(new Error("changed"),{code:"STALE_CONFLICT"}); }}),/changed/);
  await assert.rejects(publish(page,null,{verifyBasis:async()=>false}),{code:"STALE_CONFLICT"});
  assert.equal(store.readIndex(project),null);
  const other = check(block(sample())).page;
  await assert.rejects(publish(page,null,{verifyBasis:async()=>{ await publish(other); }}),{state:"stale_conflict"});
  const winner = store.readIndex(project).currentVersionId;
  const seen = [];
  const {manifest} = await publish(page,winner,{readFingerprint:async()=>"ignored",expectedFingerprint:"ignored",
    verifyBasis:async(candidate,{signal})=>{ seen.push([candidate.validation?.passed,candidate.pageId,signal]); }});
  assert.deepEqual(seen,[[true,"root",undefined]]);
  const ref = manifest.pageRefs.root;
  assert.equal(ref.freshness,"basis");
  assert.ok(!("sourceFingerprint" in ref));
  const blob = store.readPage(project,"latest","root");
  assert.equal(blob.sourceFingerprint,null);
  assert.deepEqual(blob.sourceBasis.files,page.sourceBasis.files);
  assert.equal(store.readManifest(project,winner).pageRefs.root.freshness,undefined);
});

// Field limits the agent must see in the prompt and the compiler enforces.
// [line in the "Fields and limits" block, text on that line, setter, limit]
const LIMITS = [
  ["title","title ≤160",(p,v)=>{ p.title = v; },160],
  ["title","purpose ≤400",(p,v)=>{ p.purpose = v; },400],
  ["groups","label ≤80",(p,v)=>{ p.groups[0].label = v; },80],
  ["modules","name ≤100",(p,v)=>{ p.modules[0].name = v; },100],
  ["modules","role ≤200",(p,v)=>{ p.modules[0].role = v; },200],
  ["files","why ≤160",(p,v)=>{ p.modules[0].files[0].why = v; },160],
  ["files","each ≤120",(p,v)=>{ p.modules[0].files[0].symbols = [v]; },120],
  ["expand","why ≤160",(p,v)=>{ p.modules[1].expand.why = v; },160],
  ["links","label ≤60",(p,v)=>{ p.links[0].label = v; },60],
  ["mainFlow","name ≤80",(p,v)=>{ p.mainFlow.name = v; },80],
  ["mainFlow","trigger ≤100",(p,v)=>{ p.mainFlow.trigger = v; },100],
  ["mainFlow","result ≤100",(p,v)=>{ p.mainFlow.result = v; },100],
  ["steps","label ≤80",(p,v)=>{ p.mainFlow.steps[1].label = v; },80],
  ["steps","when ≤40",(p,v)=>{ p.mainFlow.steps[2].branches[0].when = v; },40],
  ["sequences","name ≤80",(p,v)=>{ p.sequences[0].name = v; },80],
  ["sequences","question ≤160",(p,v)=>{ p.sequences[0].question = v; },160],
  ["sequences","label ≤120",(p,v)=>{ p.sequences[0].messages[0].label = v; },120],
  ["uncertainties","message ≤300",(p,v)=>{ p.uncertainties = [{message:v}]; },300]
];
const COUNTS = [["groups","1–8"],["modules","1–20"],["files","1–8"],["files","symbols ≤20"],["expand","1–8"],["links","≤40"],
  ["steps","2–12"],["steps","2–3 branches"],["sequences","≤2"],["sequences","2–8"],["sequences","1–16"],["uncertainties","≤20"],["inputs","≤40"]];
const ENUMS = [["files",["entry","core","support"]],["modules",["service","ui","store","library","cli","worker","config","external"]],
  ["links",["call","data","config","optional","return"]],["sequences",["call","return","async"]]];
function fieldLines(directive) {
  const start = directive.indexOf("Fields and limits");
  assert.ok(start>0,"no Fields and limits block");
  const end = directive.indexOf("Return exactly one block");
  assert.ok(end>start,"Fields and limits must come before the sample");
  const lines = {};
  for (const line of directive.slice(start,end).split("\n")) {
    const m = line.match(/^- ([A-Za-z]+)/);
    if (m) lines[m[1]] = (lines[m[1]] || "")+line;
  }
  return lines;
}

test("8. the prompt lists every field limit, count and allowed value, and its sample is valid with an uncertainty",t=>{
  const {check} = setup(t);
  const lines = fieldLines(contract.MAP_DIRECTIVE);
  for (const [line,textOnLine] of [...LIMITS,...COUNTS]) assert.ok(lines[line]?.includes(textOnLine),line+": "+textOnLine+" in "+lines[line]);
  for (const [line,values] of ENUMS) assert.ok(lines[line]?.includes(values.join(", ")),line+": "+values.join(", "));
  assert.match(contract.MAP_DIRECTIVE,/reserved/);
  assert.match(lines.keys || "",/64/);
  const sampleBlock = contract.MAP_DIRECTIVE.slice(contract.MAP_DIRECTIVE.indexOf("<!-- code-map-json -->"));
  const r = check(sampleBlock);
  assert.ok(r.ok,r.errors.join("\n"));
  const json = JSON.parse(sampleBlock.split("\n")[1]);
  assert.ok(json.uncertainties.length>=1 && typeof json.uncertainties[0].message==="string");
});

test("9. a plain-string uncertainty is accepted as {message}; other shapes say what is expected",t=>{
  const {check} = setup(t);
  const p = sample();
  p.uncertainties = ["Refunds may also run from a nightly job.",{module:"billing",message:"Retry count not confirmed."}];
  const r = check(block(p));
  assert.ok(r.ok,r.errors.join("\n"));
  assert.deepEqual(r.page.uncertainties.map(u=>u.message),["Refunds may also run from a nightly job.","Retry count not confirmed."]);
  const noFlow = sample();
  delete noFlow.mainFlow;
  noFlow.uncertainties = ["No single request path; this is a library."];
  assert.ok(check(block(noFlow)).ok);
  const bad = sample();
  bad.uncertainties = [5,"x".repeat(301)];
  const errors = check(block(bad)).errors.join("\n");
  assert.match(errors,/uncertainties\[0\] must be .*\{"message"/);
  assert.match(errors,/uncertainties\[1\]\.message is 301 characters; the limit is 300/);
});

test("10. every length, count and enum error names the limit or allowed values and the actual value",t=>{
  const {check} = setup(t);
  for (const [,field,set,limit] of LIMITS) {
    const p = sample();
    set(p,"y".repeat(limit+7));
    const errors = check(block(p)).errors.join("\n");
    assert.match(errors,new RegExp(" is "+(limit+7)+" characters; the limit is "+limit+"\\b"),field+" -> "+errors);
  }
  const enumCases = [
    [p=>{ p.modules[0].files[0].role = "util"; },/modules\[0\]\.files\[0\]\.role is "util"; use one of entry, core, support/],
    [p=>{ p.modules[0].kind = "db"; },/modules\[0\]\.kind is "db"; use one of service, ui, store, library, cli, worker, config, external/],
    [p=>{ p.links[0].kind = "uses"; },/links\[0\]\.kind is "uses"; use one of call, data, config, optional, return/],
    [p=>{ p.sequences[0].messages[0].kind = "sync"; },/messages\[0\]\.kind is "sync"; use one of call, return, async/],
    [p=>{ p.groups = Array.from({length:9},(_,i)=>({key:"g"+i,label:"G"+i})); p.modules.forEach(m=>{ m.group = "g0"; }); },/Expected 1–8 groups, got 9/],
    [p=>{ p.mainFlow.steps = [p.mainFlow.steps[0]]; },/Expected 2–12 main flow steps at mainFlow\.steps, got 1/],
    [p=>{ p.mainFlow.steps[2].branches.push({when:"maybe",to:"charge"},{when:"later",to:"end"}); },/has 4 branches; the limit is 3/],
    [p=>{ p.modules[0].key = "1 bad"; },/a letter, then letters, digits/],
    [p=>{ p.title = ""; },/title is empty/],
    [p=>{ p.title = 7; },/title must be text/],
    [p=>{ p.links[0].to = "nope"; },/Unknown module: nope.*module keys: http, billing, db/],
    [p=>{ p.mainFlow.steps[2].branches = [{when:"yes",to:"save"},{when:"no",to:"save"}]; },/go to the same step: save\. Outcomes that lead to the same step share one branch/]
  ];
  for (const [mutate,error] of enumCases) {
    const p = sample();
    mutate(p);
    assert.match(check(block(p)).errors.join("\n"),error,String(mutate));
  }
});

test("11. module and step keys that are forbidden field names (commands, svg) still compile and pass the safety check",t=>{
  const {check} = setup(t);
  const p = sample();
  const rename = {http:"commands",billing:"constructor"};
  const swap = k=>rename[k] || k;
  for (const m of p.modules) m.key = swap(m.key);
  for (const l of p.links) { l.from = swap(l.from); l.to = swap(l.to); }
  for (const s of p.mainFlow.steps) s.module = swap(s.module);
  p.mainFlow.steps[1].key = "svg";
  p.sequences[0].participants = p.sequences[0].participants.map(swap);
  for (const m of p.sequences[0].messages) { m.from = swap(m.from); m.to = swap(m.to); }
  p.uncertainties = [{module:"commands",message:"Not sure."}];
  const r = check(block(p));
  assert.ok(r.ok,r.errors.join("\n"));
  const flow = r.page.diagrams.find(d=>d.id==="flow");
  assert.deepEqual(flow.semantic.nodes.map(n=>n.label),["Customer submits an order","Validate the order","Charge the card","Payment accepted?","Save the order","Order confirmed or rejected"]);
  assert.equal(r.page.entities.length,3);
  assert.ok(r.page.uncertainties[0].entityId);
  const bad = sample();
  bad.modules[0].x = 1;
  assert.match(check(block(bad)).errors.join(),/Forbidden field/);
});

test("12. a drill page reports every cited path outside its focus together with the other problems",async t=>{
  const {check,publish,project,sourceRoots} = setup(t);
  const {manifest} = await publish(check(block(sample())).page);
  const pageId = manifest.pageRefs.root && Object.keys(manifest.pageRefs).find(id=>id!=="root");
  const p = {version:2,title:"Billing",purpose:"Charges and refunds.",groups:[{key:"pay",label:"Payments"}],
    modules:[{key:"charge",name:"Charge",group:"pay",role:"z".repeat(203),files:[{path:"src/billing/charge.js",why:"Charge",role:"entry"},{path:"src/server.js",why:"Starts",role:"support"}]},
      {key:"refund",name:"Refund",group:"pay",role:"Refunds payments.",files:[{path:"src/billing/refund.js",why:"Refund",role:"core"}]}],
    links:[],inputs:[{path:"README.md"}],
    mainFlow:{name:"Charge",trigger:"Order placed",result:"Card charged",
      steps:[{key:"a",label:"Charge",module:"charge"},{key:"b",label:"Refund on failure",module:"refund"}]}};
  const errors = contract.validateAgentPage(block(p),{project,baseManifest:manifest,sourceRoots,scope:{pageId}}).errors.join("\n");
  assert.match(errors,/modules\[0\]\.role is 203 characters; the limit is 200/);
  assert.match(errors,/Outside scope: src\/server\.js \(modules\[0\]\.files\[1\]\.path\).*src\/billing/);
  assert.match(errors,/Outside scope: README\.md \(inputs\[0\]\.path\)/);
  const prompt = contract.buildPrompt({projectName:"Shop",language:"en",mode:"drill",roots:[{rootId:"r_main",label:"repo",absPath:"/x"}],
    page:{pageId,depth:1,breadcrumb:["Order service"],focus:{rootId:"r_main",paths:["src/billing"]}},
    parent:{name:"Billing",role:"Charges cards.",files:[],siblings:[]}});
  assert.match(prompt,/Cite only paths inside this focus/);
  const top = contract.buildPrompt({projectName:"Shop",language:"en",mode:"init",roots:[],page:{pageId:"root",depth:0,breadcrumb:[],focus:{rootId:null,paths:["."]}}});
  assert.ok(!/Cite only paths inside this focus/.test(top));
  assert.match(contract.MAP_DIRECTIVE,/Aim for about half of each limit/);
  assert.match(contract.MAP_DIRECTIVE,/100 characters is about 15 English words/);
  assert.match(contract.MAP_DIRECTIVE,/Outcomes that lead to the same step share one branch/);
});

test("13. module names: short, one concept, shared files allowed; guidance only, long names and existingId kept",async t=>{
  const {MAP_DIRECTIVE,buildPrompt} = contract;
  const rule = MAP_DIRECTIVE.split("\n").find(l=>l.startsWith("- Name modules"));
  assert.ok(rule,"naming rule");
  assert.match(rule,/normally at most two words/);
  assert.match(rule,/two Han characters/);
  assert.match(rule,/one concept/);
  assert.match(rule,/may cite the same files/);
  assert.match(rule,/existing modules/);
  assert.match(rule,/existingId/);
  assert.ok(!/rejected|truncat/i.test(rule),"soft guidance, not a limit");
  for (const language of ["en","zh"]) {
    const page = {pageId:"root",depth:0,breadcrumb:[],focus:{rootId:null,paths:["."]}};
    for (const mode of ["init","refresh"]) {
      const prompt = buildPrompt({projectName:"Shop",language,mode,roots:[],page,
        previous:mode==="refresh"?{modules:[{id:"ent_00000001",name:"Order intake and validation pipeline",role:"Takes orders."}],changedFiles:[]}:null});
      assert.ok(prompt.includes(rule),language+" "+mode);
      if (mode==="refresh") assert.ok(prompt.includes('"name":"Order intake and validation pipeline"'),"existing name passed as is");
    }
  }
  const {check,publish,project,sourceRoots} = setup(t);
  const first = check(block(sample())).page;
  await publish(first);
  const ids = Object.fromEntries(first.entities.map(e=>[e.displayName,e.id]));
  const next = sample();
  const longName = "Order intake, validation and HTTP routing layer";
  next.modules[0].existingId = ids["HTTP API"];
  next.modules[0].name = longName;
  next.modules.push({key:"refunds",name:"Refunds",group:"core",role:"Returns money.",kind:"service",
    files:[{path:"src/billing/refund.js",why:"Refunds a payment",role:"core"}]});
  const r = contract.validateAgentPage(block(next),{project,sourceRoots,baseManifest:store.readManifest(project),scope:{pageId:"root"}});
  assert.ok(r.ok,r.errors.join("\n"));
  const kept = r.page.entities.find(e=>e.id===ids["HTTP API"]);
  assert.equal(kept.displayName,longName);
  assert.equal(r.page.entities.filter(e=>e.displayName==="Billing" || e.displayName==="Refunds").length,2);
});

test("single-file concepts need no child map just to inspect their behavior",()=>{
  assert.match(contract.MAP_DIRECTIVE,/single-file concept.*omit "expand".*sequence.*workflow/i);
});
