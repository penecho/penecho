require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {DOMParser} = require("@xmldom/xmldom");

const layers = require("../../modules/code-map/layers.js");
const {renderBoard,renderSwimlane} = require("../../modules/code-map/board.js");
const contract = require("../../modules/code-map/contract.js");
const graphDb = require("../../modules/code-map/graph-db.js");
const {store} = require("../../modules/code-map/core.js");
const {loadSqlite} = require("../../packages/platform/sqlite.js");

function page(modules,links,{regions=[{id:"a",label:"Area A",color:"blue"}]}={}) {
  const entities = modules.map(([id,kind,extra={}],i)=>({
    id,
    displayName:extra.name || "Module "+id,
    regionId:extra.region || regions[i%regions.length].id,
    kind,
    responsibility:extra.role || "Does "+id+" work.",
    subtitle:"",
    childPageId:extra.child || null,
    formerIds:[],
    evidenceIds:["ev_"+id],
    ...(extra.layer && {layer:extra.layer}),
    ...(extra.sublayer && {sublayer:extra.sublayer})
  }));
  const nodes = entities.map(e=>({id:"n_"+e.id,label:e.displayName,type:"backend"}));
  const edges = links.map(([from,to],i)=>({id:"link-"+(i+1),from:"n_"+from,to:"n_"+to}));
  const evidence = entities.map(e=>({
    id:"ev_"+e.id,rootId:"r",path:"src/"+e.id+"/index.js",tier:"direct_def",
    entityIds:[e.id],isEntry:true,role:"entry",symbols:[]
  }));
  return {
    schemaVersion:2,pageId:"root",title:"Map",regions,entities,childStubs:[],evidence,
    diagrams:[{
      id:"structure",type:"architecture",name:"Structure",
      semantic:{version:1,title:"Map",nodes,edges},
      elementMap:{nodes:Object.fromEntries(entities.map(e=>["n_"+e.id,{entityId:e.id,regionId:e.regionId,evidenceIds:e.evidenceIds}]))}
    }]
  };
}

const parse = svg=>{
  const errors = [];
  const doc = new DOMParser({errorHandler:(_level,msg)=>errors.push(msg)}).parseFromString(svg,"image/svg+xml");
  assert.deepEqual(errors,[]);
  return doc;
};
const list = nodes=>Array.from({length:nodes.length},(_,i)=>nodes.item(i));
const byClass = (doc,name)=>list(doc.getElementsByTagName("*")).filter(el=>(el.getAttribute("class") || "").split(/\s+/).includes(name));

test("1. layers.js defines preset sublayers for all 6 layers with en/zh labels",()=>{
  assert.ok(Array.isArray(layers.SUBLAYERS) && layers.SUBLAYERS.length>=16);
  assert.ok(layers.SUBLAYERS_BY_LAYER && typeof layers.SUBLAYERS_BY_LAYER==="object");
  for (const layer of layers.LAYERS) {
    const subs = layers.SUBLAYERS_BY_LAYER[layer];
    assert.ok(Array.isArray(subs) && subs.length>=2,`${layer} should have at least 2 preset sublayers`);
    for (const sub of subs) {
      assert.equal(layers.sublayerParent(sub),layer);
      assert.ok(layers.sublayerLabel(sub,"en").length>0);
      assert.ok(layers.sublayerLabel(sub,"zh").length>0);
    }
  }
  assert.equal(layers.sublayerParent("invalid.key"),null);
});

test("2. a sub-map inside logic expands into preset logic sublayer bands on board and swimlane",()=>{
  const p = page([
    ["flow","service",{name:"Run Coordinator",layer:"logic",sublayer:"logic.orchestration"}],
    ["rules","service",{name:"Policy Rules",layer:"logic",sublayer:"logic.domain"}],
    ["planner","library",{name:"Layout Engine",layer:"logic",sublayer:"logic.engines"}],
    ["utils","library",{name:"Shared Helpers",layer:"logic",sublayer:"logic.shared"}]
  ],[["flow","rules"],["rules","planner"],["planner","utils"]]);

  const bands = layers.rowsOf(p);
  assert.deepEqual(bands.map(b=>b.sublayer),["logic.orchestration","logic.domain","logic.engines","logic.shared"]);
  assert.ok(bands.every(b=>b.layer==="logic"));

  // Even at zoomed-out "layers" stop, a single-layer sub-map keeps its sublayer bands so it doesn't collapse into 1 box.
  const zoomedOut = renderBoard(p,{level:"layers",width:900});
  const zoomedDoc = parse(zoomedOut.svg);
  const zoomedLayers = byClass(zoomedDoc,"cmb-layer");
  assert.equal(zoomedLayers.length,4);
  assert.deepEqual(zoomedLayers.map(el=>el.getAttribute("data-sublayer")),
    ["logic.orchestration","logic.domain","logic.engines","logic.shared"]);

  const board = renderBoard(p,{level:"modules",width:900});
  const doc = parse(board.svg);
  const layerEls = byClass(doc,"cmb-layer");
  assert.equal(layerEls.length,4);
  assert.ok(layerEls.every(el=>el.getAttribute("data-layer")==="logic"));
  assert.deepEqual(layerEls.map(el=>el.getAttribute("data-sublayer")),
    ["logic.orchestration","logic.domain","logic.engines","logic.shared"]);

  const swim = renderSwimlane(p,{width:900});
  const swimDoc = parse(swim.svg);
  const swimLanes = byClass(swimDoc,"cmb-layer");
  assert.ok(swimLanes.length>=3);
  assert.ok(swimLanes.every(el=>el.getAttribute("data-sublayer")));
});

test("3. frontend-only project expands surface into preset UI sublayers",()=>{
  const p = page([
    ["home","ui",{name:"Home Page",layer:"surface",sublayer:"surface.pages"}],
    ["board","ui",{name:"Canvas Widget",layer:"surface",sublayer:"surface.components"}],
    ["store","ui",{name:"App Store",layer:"surface",sublayer:"surface.state"}],
    ["api","ui",{name:"REST Client",layer:"surface",sublayer:"surface.client"}],
    ["ext","external",{name:"Auth0",layer:"outside",sublayer:"outside.apis"}]
  ],[["home","board"],["home","store"],["store","api"],["api","ext"]]);

  const bands = layers.rowsOf(p);
  assert.deepEqual(bands.map(b=>b.sublayer || b.layer),
    ["surface.pages","surface.components","surface.state","surface.client","outside"]);
});

test("4. backend-only project splits crowded/concentrated logic while leaving sparse entry and data unsplit",()=>{
  const p = page([
    ["http","service",{name:"HTTP Server",layer:"entry",sublayer:"entry.server"}],
    ["routes","service",{name:"Order Routes",layer:"entry",sublayer:"entry.routes"}],
    ["orch","service",{name:"Order Workflow",layer:"logic",sublayer:"logic.orchestration"}],
    ["pricing","service",{name:"Pricing Rules",layer:"logic",sublayer:"logic.domain"}],
    ["billing","service",{name:"Billing Rules",layer:"logic",sublayer:"logic.domain"}],
    ["tax","library",{name:"Tax Calculator",layer:"logic",sublayer:"logic.engines"}],
    ["fmt","library",{name:"Money Utils",layer:"logic",sublayer:"logic.shared"}],
    ["db","store",{name:"Orders DB",layer:"data",sublayer:"data.storage"}]
  ],[["http","routes"],["routes","orch"],["orch","pricing"],["orch","billing"],["pricing","tax"],["tax","fmt"],["billing","db"]]);

  const bands = layers.rowsOf(p);
  assert.deepEqual(bands.map(b=>b.sublayer || b.layer),
    ["entry","logic.orchestration","logic.domain","logic.engines","logic.shared","data"]);
});

test("5. balanced full-stack project with sparse layers stays on the 6 top-level layers",()=>{
  const p = page([
    ["web","ui",{layer:"surface",sublayer:"surface.pages"}],
    ["comp","ui",{layer:"surface",sublayer:"surface.components"}],
    ["api","service",{layer:"entry",sublayer:"entry.routes"}],
    ["orch","service",{layer:"logic",sublayer:"logic.orchestration"}],
    ["dom","service",{layer:"logic",sublayer:"logic.domain"}],
    ["job","worker",{layer:"workers",sublayer:"workers.runners"}],
    ["db","store",{layer:"data",sublayer:"data.storage"}]
  ],[["web","comp"],["web","api"],["api","orch"],["orch","dom"],["dom","job"],["job","db"]]);

  const bands = layers.rowsOf(p);
  assert.deepEqual(bands.map(b=>b.sublayer || b.layer),["surface","entry","logic","workers","data"]);
});

test("6. contract validates sublayer, derives layer when omitted, rejects mismatch, and guides prompt",t=>{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),"cm-sublayer-"));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const root = path.join(tmp,"repo");
  for (const f of ["src/orch.js","src/engine.js"]) {
    fs.mkdirSync(path.dirname(path.join(root,f)),{recursive:true});
    fs.writeFileSync(path.join(root,f),"// "+f+"\n");
  }
  const project = {id:"p",name:"Core",docsPath:path.join(tmp,"docs"),codePaths:[root]};
  const sourceRoots = [{rootId:"r_main",absPath:fs.realpathSync(root),label:"repo"}];
  const block = obj=>"<!-- code-map-json -->\n"+JSON.stringify(obj)+"\n<!-- /code-map-json -->";

  const okPayload = {
    version:3,title:"Core Logic",purpose:"Orchestrates domain engines.",
    groups:[{key:"core",label:"Core"}],
    modules:[
      {key:"orch",name:"Orchestrator",group:"core",role:"Coordinates steps.",sublayer:"logic.orchestration",
        files:[{path:"src/orch.js",why:"Entry coordinator",role:"entry"}]},
      {key:"eng",name:"Engine",group:"core",role:"Computes results.",layer:"logic",sublayer:"logic.engines",
        files:[{path:"src/engine.js",why:"Core engine",role:"core"}]}
    ],
    links:[{from:"orch",to:"eng",label:"run",kind:"call"}],
    mainFlow:{name:"Run",trigger:"Call",result:"Done",steps:[{key:"s1",label:"Start",module:"orch"},{key:"s2",label:"Compute",module:"eng"}]},
    uncertainties:[]
  };
  const ok = contract.validateAgentPage(block(okPayload),{project,sourceRoots,scope:{pageId:"root"}});
  assert.ok(ok.ok,ok.errors.join("\n"));
  const orch = ok.page.entities.find(e=>e.displayName==="Orchestrator");
  assert.equal(orch.layer,"logic");
  assert.equal(orch.sublayer,"logic.orchestration");

  // Mismatched layer and sublayer is rejected.
  const badPayload = structuredClone(okPayload);
  badPayload.modules[0].layer = "data";
  const bad = contract.validateAgentPage(block(badPayload),{project,sourceRoots,scope:{pageId:"root"}});
  assert.equal(bad.ok,false);
  assert.ok(bad.errors.some(e=>/sublayer/i.test(e)));

  // Prompt includes preset sublayers and parent-layer guidance for a sub-map inside logic.
  const prompt = contract.buildPrompt({
    projectName:"Core",
    roots:[{rootId:"r_main",label:"repo",absPath:root}],
    page:{pageId:"p_logic",focus:{rootId:"r_main",paths:["src"]}},
    parent:{name:"Core Logic",role:"Domain services",layer:"logic",title:"Top",files:[],siblings:["UI"]}
  });
  assert.match(prompt,/sublayer/i);
  assert.match(prompt,/logic\.orchestration/);
  assert.match(prompt,/frontend-only|backend-only/i);
});

test("7. SQLite persists sublayers table, modules.sublayer_key, and migrates pre-sublayer DBs",async t=>{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),"cm-sublayer-db-"));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const root = path.join(tmp,"repo");
  fs.mkdirSync(path.join(root,"src"),{recursive:true});
  fs.writeFileSync(path.join(root,"src/a.js"),"export const a = 1;\n");
  fs.writeFileSync(path.join(root,"src/b.js"),"export const b = 2;\n");
  const project = {id:"p",name:"Core",docsPath:path.join(tmp,"docs"),codePaths:[root]};
  const sourceRoots = [{rootId:"r_main",absPath:fs.realpathSync(root),label:"repo"}];

  // Create a legacy v1 SQLite database without modules.sublayer_key to prove migration works.
  const dbPath = graphDb.dbLocation(project);
  fs.mkdirSync(path.dirname(dbPath),{recursive:true});
  const sqlite = loadSqlite();
  const legacy = new sqlite.DatabaseSync(dbPath);
  legacy.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE layers (layer_key TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, label_en TEXT NOT NULL, label_zh TEXT NOT NULL, description TEXT NOT NULL);
    CREATE TABLE maps (map_id TEXT PRIMARY KEY, parent_map_id TEXT, owner_module_id TEXT UNIQUE, title TEXT NOT NULL, purpose TEXT NOT NULL DEFAULT '', scope_root_id TEXT, scope_paths_json TEXT NOT NULL DEFAULT '["."]', state TEXT NOT NULL DEFAULT 'ready', depth INTEGER NOT NULL DEFAULT 0, regions_json TEXT NOT NULL DEFAULT '[]', uncertainties_json TEXT NOT NULL DEFAULT '[]', blob_hash TEXT, version_id TEXT, abstracted_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE modules (module_id TEXT PRIMARY KEY, parent_module_id TEXT, map_id TEXT NOT NULL, sub_map_id TEXT, draft_key TEXT, name TEXT NOT NULL, layer_key TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'service', group_key TEXT NOT NULL DEFAULT '', group_label TEXT NOT NULL DEFAULT '', group_color TEXT NOT NULL DEFAULT 'blue', role TEXT NOT NULL DEFAULT '', expand_root_id TEXT, expand_paths_json TEXT, expand_why TEXT, status TEXT NOT NULL DEFAULT 'active', former_ids_json TEXT NOT NULL DEFAULT '[]', merged_into_id TEXT, abstracted_at TEXT NOT NULL, updated_at TEXT NOT NULL, code_changed INTEGER NOT NULL DEFAULT 0, sub_map_changed INTEGER NOT NULL DEFAULT 0, changed_files_json TEXT NOT NULL DEFAULT '[]');
  `);
  legacy.close();

  const block = obj=>"<!-- code-map-json -->\n"+JSON.stringify(obj)+"\n<!-- /code-map-json -->";
  const res = contract.validateAgentPage(block({
    version:3,title:"Core",purpose:"Core logic.",
    groups:[{key:"g",label:"Core"}],
    modules:[
      {key:"a",name:"Flow",group:"g",role:"Runs flow.",layer:"logic",sublayer:"logic.orchestration",files:[{path:"src/a.js",why:"a",role:"entry"}]},
      {key:"b",name:"Engine",group:"g",role:"Runs engine.",layer:"logic",sublayer:"logic.engines",files:[{path:"src/b.js",why:"b",role:"core"}]}
    ],
    links:[{from:"a",to:"b",label:"calls",kind:"call"}],
    mainFlow:{name:"Main",trigger:"Start",result:"Done",steps:[{key:"s1",label:"A",module:"a"},{key:"s2",label:"B",module:"b"}]},
    uncertainties:[]
  }),{project,sourceRoots,scope:{pageId:"root"}});
  assert.ok(res.ok,res.errors.join("\n"));
  await store.publishVersion(project,{page:res.page,baseVersionId:null,sourceRoots});

  const mods = graphDb.getReferenceModules(project,"root",{storeMod:store});
  assert.equal(mods.length,2);
  assert.equal(mods.find(m=>m.name==="Flow").sublayer,"logic.orchestration");
  assert.equal(mods.find(m=>m.name==="Engine").sublayer,"logic.engines");

  const db = new sqlite.DatabaseSync(dbPath);
  const subCount = db.prepare("SELECT COUNT(*) AS n FROM sublayers").get().n;
  db.close();
  assert.equal(subCount,layers.SUBLAYERS.length);
});

test("8. frontend-only swimlane at 900px renders distinguishing sublayer names without truncating them away",()=>{
  const p = page([
    ["home","ui",{name:"Home Page",layer:"surface",sublayer:"surface.pages"}],
    ["board","ui",{name:"Canvas Widget",layer:"surface",sublayer:"surface.components"}],
    ["store","ui",{name:"App Store",layer:"surface",sublayer:"surface.state"}],
    ["api","ui",{name:"REST Client",layer:"surface",sublayer:"surface.client"}],
    ["ext","external",{name:"Auth0",layer:"outside",sublayer:"outside.apis"}]
  ],[["home","board"],["board","store"],["store","api"],["api","ext"]]);

  const swim = renderSwimlane(p,{width:900});
  const doc = parse(swim.svg);
  const laneNames = byClass(doc,"cmb-lane-name").map(el=>{
    // Exclude <title> text when inspecting visible rendered label text.
    return list(el.childNodes).filter(n=>n.nodeName!=="title").map(n=>n.textContent || n.data || "").join(" ");
  });
  assert.equal(laneNames.length,5);
  assert.match(laneNames[0],/PAGES & VIEWS/i);
  assert.match(laneNames[1],/COMPONENTS & WIDGETS/i);
  assert.match(laneNames[2],/CLIENT STATE & HOOKS/i);
  assert.match(laneNames[3],/CLIENT API & TRANSPORT/i);
  assert.match(laneNames[4],/OUTSIDE/i);
});

test("9. unclassified modules stay in a neutral parent-layer band instead of being forced into a wrong sublayer",()=>{
  const p = page([
    ["home","ui",{name:"Home Page",layer:"surface",sublayer:"surface.pages"}],
    ["store","ui",{name:"App Store",layer:"surface",sublayer:"surface.state"}],
    ["loginApi","ui",{name:"Login API Client",layer:"surface"}]
  ],[["home","store"],["store","loginApi"]]);

  const bands = layers.rowsOf(p);
  assert.deepEqual(bands.map(b=>b.sublayer || b.layer),["surface.pages","surface.state","surface"]);
  const neutral = bands.find(b=>b.key==="surface");
  assert.equal(neutral.sublayer,null);
  assert.deepEqual(neutral.rows.flat(),["loginApi"]);
  assert.ok(!bands.some(b=>b.sublayer==="surface.components"));

  const board = renderBoard(p,{width:900});
  const doc = parse(board.svg);
  const layerEls = byClass(doc,"cmb-layer");
  assert.deepEqual(layerEls.map(el=>el.getAttribute("data-sublayer") || el.getAttribute("data-layer")),
    ["surface.pages","surface.state","surface"]);
});
