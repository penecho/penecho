"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {EventEmitter} = require("node:events");
const {PassThrough} = require("node:stream");

const store = require("../../modules/code-map/store.js");
const contract = require("../../modules/code-map/contract.js");
const roots = require("../../modules/code-map/roots.js");
const stale = require("../../modules/code-map/stale.js");
const graphDb = require("../../modules/code-map/graph-db.js");
const {createCodeMapRoutes} = require("../../modules/code-map/routes.js");
const {createEventBus} = require("../../packages/platform/event-bus.js");

const sha = text => createHash("sha256").update(text).digest("hex");
const block = obj => "<!-- code-map-json -->\n" + JSON.stringify(obj) + "\n<!-- /code-map-json -->";
const sleep = ms => new Promise(r => setTimeout(r,ms));

function makeWorkspace(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(),"cm-sqlite-graph-"));
  const docs = path.join(base,"docs");
  const code = path.join(base,"code");
  fs.mkdirSync(docs,{recursive:true});
  for (const rel of [
    "src/shared.js",
    "src/ui/app.js",
    "src/ui/canvas/board.js",
    "src/server/api.js",
    "src/server/db.js"
  ]) {
    const full = path.join(code,rel);
    fs.mkdirSync(path.dirname(full),{recursive:true});
    fs.writeFileSync(full,`// ${rel}\nexport const name = ${JSON.stringify(rel)};\n`);
  }
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  return {base,docs,code,project:{id:"proj_sql",name:"PenEcho",docsPath:docs,codePaths:[code]}};
}

async function publishAgentMap(project,pageId,rawObj) {
  const list = await roots.listRoots(project);
  const baseManifest = store.readManifest(project);
  const res = contract.validateAgentPage(block(rawObj),{project,baseManifest,scope:{pageId},sourceRoots:list});
  assert.ok(res.ok,"validateAgentPage failed: "+JSON.stringify(res.errors));
  const cited = [...res.page.evidence,...(res.page.inputs || [])];
  const basis = await roots.basisOf(list,cited);
  const published = await store.publishVersion(project,{
    baseVersionId:baseManifest?.versionId ?? null,
    page:{...res.page,sourceBasis:basis},
    sourceRoots:list
  });
  stale.recordBasis(project,pageId,published.manifest.pageRefs[pageId].blobHash,basis);
  return published;
}

test("SQLite reference graph stores 6 layers, many-to-many file mappings, many-to-one module hierarchy, rich relations, and flows",async t=>{
  const {project,code} = makeWorkspace(t);
  const sharedHash = sha(fs.readFileSync(path.join(code,"src/shared.js")));

  // Top map: shared.js is cited by BOTH Interface and HTTP Server (many-to-many on same level)
  const rootPublished = await publishAgentMap(project,"root",{
    version:3,
    title:"PenEcho",
    purpose:"Visual workspace and layered Code map.",
    groups:[{key:"front",label:"Frontend"},{key:"back",label:"Backend"}],
    modules:[
      {
        key:"ui",
        name:"Projects and Canvas UI",
        group:"front",
        layer:"surface",
        kind:"ui",
        role:"Renders Tasks, Brief and Canvas.",
        files:[
          {path:"src/ui/app.js",why:"Frontend entry",role:"entry"},
          {path:"src/shared.js",why:"Shared protocol constants",role:"support",observedSha256:sharedHash}
        ],
        expand:{paths:["src/ui"],why:"Pages and Canvas tools"}
      },
      {
        key:"srv",
        name:"HTTP Server",
        group:"back",
        layer:"entry",
        kind:"service",
        role:"Serves HTTP API and WebSocket streams.",
        files:[
          {path:"src/server/api.js",why:"HTTP router",role:"entry",symbols:["handleRequest"]},
          {path:"src/shared.js",why:"Shared protocol constants",role:"support",observedSha256:sharedHash}
        ],
        expand:{paths:["src/server"],why:"Routes and persistence"}
      }
    ],
    links:[{from:"ui",to:"srv",label:"REST & SSE requests",kind:"call"}],
    mainFlow:{
      name:"Open map",
      trigger:"User opens Code map",
      result:"Layered board rendered",
      steps:[
        {key:"ask",label:"Request page SVG",module:"ui"},
        {key:"serve",label:"Query store and render",module:"srv"}
      ]
    },
    sequences:[
      {
        name:"Live push",
        question:"How do live edits reach the browser?",
        participants:["ui","srv"],
        messages:[
          {from:"ui",to:"srv",label:"Subscribe /api/lines/events",kind:"call"},
          {from:"srv",to:"ui",label:"Push code-map-updated event",kind:"async"}
        ]
      }
    ]
  });

  const uiMod = rootPublished.page.entities.find(e=>e.displayName==="Projects and Canvas UI");
  const srvMod = rootPublished.page.entities.find(e=>e.displayName==="HTTP Server");
  assert.ok(uiMod.childPageId && srvMod.childPageId);

  // Drill sub-map under HTTP Server: api.js is ALSO abstracted into a lower-level concept (many-to-many across abstraction levels!)
  await publishAgentMap(project,srvMod.childPageId,{
    version:3,
    title:"HTTP Server internals",
    purpose:"Routes API calls and persists SQLite state.",
    groups:[{key:"core",label:"Server Core"}],
    modules:[
      {
        key:"router",
        name:"Route Dispatcher",
        group:"core",
        layer:"entry",
        kind:"service",
        role:"Parses endpoints and dispatches handlers.",
        files:[{path:"src/server/api.js",why:"Endpoint table",role:"entry"}]
      },
      {
        key:"sqlite_store",
        name:"SQLite Store",
        group:"core",
        layer:"data",
        kind:"store",
        role:"Executes SQLite queries and transactions.",
        files:[{path:"src/server/db.js",why:"SQLite connection & schema",role:"core"}]
      }
    ],
    links:[{from:"router",to:"sqlite_store",label:"SQL queries",kind:"data"}],
    uncertainties:[{message:"Internal library modules."}]
  });

  assert.ok(fs.existsSync(graphDb.dbLocation(project)),"code-map.sqlite exists on disk");
  const summary = graphDb.readGraphSummary(project,{storeMod:store});
  assert.equal(summary.layers.length,6,"seeds all 6 architecture layers");

  // Many-to-one hierarchy: both lower-level modules belong strictly to srvMod
  const childMods = summary.modules.filter(m=>m.map_id===srvMod.childPageId);
  assert.equal(childMods.length,2);
  for (const cm of childMods) {
    assert.equal(cm.parent_module_id,srvMod.id,"lower-level concept belongs to exactly one higher-level concept");
  }
  const srvRow = summary.modules.find(m=>m.module_id===srvMod.id);
  assert.equal(srvRow.sub_map_id,srvMod.childPageId);
  assert.equal(srvRow.layer_key,"entry");

  // Many-to-many files: src/shared.js belongs to 2 sibling root modules; src/server/api.js belongs to both root HTTP Server and sub-map Route Dispatcher
  const sharedOwners = summary.files.filter(f=>f.path==="src/shared.js").map(f=>f.module_id);
  assert.equal(sharedOwners.length,2,"one file maps to multiple sibling modules");
  assert.ok(sharedOwners.includes(uiMod.id) && sharedOwners.includes(srvMod.id));

  const apiOwners = summary.files.filter(f=>f.path==="src/server/api.js").map(f=>f.module_id);
  assert.equal(apiOwners.length,2,"one file maps to both higher-level and lower-level concepts");
  assert.ok(apiOwners.includes(srvMod.id));

  // Rich relations & diagram flows stored in SQLite for architecture, sequence, and workflow diagrams
  const rootRels = summary.relations.filter(r=>r.map_id==="root");
  assert.ok(rootRels.length>=1);
  assert.equal(rootRels[0].protocol,"ws");
  const srvRels = summary.relations.filter(r=>r.map_id===srvMod.childPageId);
  assert.equal(srvRels[0].relation_kind,"data");
  assert.equal(srvRels[0].protocol,"sql");

  const flowTypes = summary.flows.map(f=>f.flow_type).sort();
  assert.deepEqual(flowTypes,["sequence","workflow"]);
  assert.ok(summary.flowSteps.some(s=>s.sync_mode==="async"),"sequence async message mode preserved in SQLite");
});

test("updating the top map preserves all previously generated sub-maps and deeper sub-maps even when expand or existingId is omitted or tweaked",async t=>{
  const {project} = makeWorkspace(t);

  // 1. Initial top map with two expandable modules
  const init = await publishAgentMap(project,"root",{
    version:3,
    title:"PenEcho",
    purpose:"Initial top map.",
    groups:[{key:"all",label:"Core"}],
    modules:[
      {
        key:"ui",
        name:"Projects and Canvas UI",
        group:"all",
        layer:"surface",
        kind:"ui",
        role:"Renders UI.",
        files:[{path:"src/ui/app.js",why:"UI entry",role:"entry"}],
        expand:{paths:["src/ui"],why:"UI sub-map"}
      },
      {
        key:"srv",
        name:"HTTP Server",
        group:"all",
        layer:"entry",
        kind:"service",
        role:"Serves HTTP.",
        files:[{path:"src/server/api.js",why:"Server entry",role:"entry"}],
        expand:{paths:["src/server"],why:"Server sub-map"}
      }
    ],
    links:[{from:"ui",to:"srv",kind:"call"}],
    uncertainties:[{message:"Top overview."}]
  });

  const uiId = init.page.entities.find(e=>e.displayName==="Projects and Canvas UI").id;
  const srvId = init.page.entities.find(e=>e.displayName==="HTTP Server").id;
  const uiSubPageId = init.page.entities.find(e=>e.id===uiId).childPageId;
  const srvSubPageId = init.page.entities.find(e=>e.id===srvId).childPageId;

  // 2. Generate BOTH sub-maps (and a 3rd-level nested sub-map under uiSubPageId!)
  const uiSub = await publishAgentMap(project,uiSubPageId,{
    version:3,
    title:"UI Internals",
    purpose:"Pages and Canvas.",
    groups:[{key:"u",label:"UI"}],
    modules:[
      {
        key:"shell",
        name:"App Shell",
        group:"u",
        layer:"surface",
        kind:"ui",
        role:"App shell.",
        files:[{path:"src/ui/app.js",why:"App shell",role:"entry"}],
        expand:{paths:["src/ui/canvas"],why:"Canvas engine"}
      }
    ],
    links:[],
    uncertainties:[{message:"UI internals."}]
  });
  const deepCanvasPageId = uiSub.page.entities[0].childPageId;
  await publishAgentMap(project,deepCanvasPageId,{
    version:3,
    title:"Canvas Board",
    purpose:"Draws layered SVG board.",
    groups:[{key:"c",label:"Canvas"}],
    modules:[
      {
        key:"board",
        name:"Board Renderer",
        group:"c",
        layer:"surface",
        kind:"ui",
        role:"Board SVG.",
        files:[{path:"src/ui/canvas/board.js",why:"Board renderer",role:"core"}]
      }
    ],
    links:[],
    uncertainties:[{message:"Leaf canvas page."}]
  });
  await publishAgentMap(project,srvSubPageId,{
    version:3,
    title:"Server Internals",
    purpose:"API and DB.",
    groups:[{key:"s",label:"Server"}],
    modules:[
      {
        key:"db",
        name:"Database",
        group:"s",
        layer:"data",
        kind:"store",
        role:"SQLite store.",
        files:[{path:"src/server/db.js",why:"DB store",role:"core"}]
      }
    ],
    links:[],
    uncertainties:[{message:"Server internals."}]
  });

  // 3. Refresh top map ("root"):
  // - LLM OMITS existingId on both modules!
  // - LLM OMITS `expand` completely on "Projects and Canvas UI"!
  // - LLM TWEAKS `expand.paths` on "HTTP Server" from ["src/server"] to ["src/server/api.js"]!
  const refreshed = await publishAgentMap(project,"root",{
    version:3,
    title:"PenEcho (Updated)",
    purpose:"Refreshed top map without losing sub-maps.",
    groups:[{key:"all",label:"Core"}],
    modules:[
      {
        key:"ui_refreshed",
        name:"Projects and Canvas UI",
        group:"all",
        layer:"surface",
        kind:"ui",
        role:"Renders Projects, Tasks, Brief and Canvas.",
        files:[{path:"src/ui/app.js",why:"UI entry",role:"entry"}]
        // NO existingId, NO expand!
      },
      {
        key:"srv_refreshed",
        name:"HTTP Server",
        group:"all",
        layer:"entry",
        kind:"service",
        role:"Serves HTTP routes and SSE.",
        files:[{path:"src/server/api.js",why:"Server entry",role:"entry"}],
        expand:{paths:["src/server/api.js"],why:"Tweaked expand paths"}
        // NO existingId, tweaked expand.paths!
      }
    ],
    links:[{from:"ui_refreshed",to:"srv_refreshed",kind:"call"}],
    uncertainties:[{message:"Updated overview."}]
  });

  // Verify module IDs barely changed (both preserved!)
  const nextUi = refreshed.page.entities.find(e=>e.displayName==="Projects and Canvas UI");
  const nextSrv = refreshed.page.entities.find(e=>e.displayName==="HTTP Server");
  assert.equal(nextUi.id,uiId,"UI module kept its stable entity ID despite omitted existingId");
  assert.equal(nextSrv.id,srvId,"Server module kept its stable entity ID despite omitted existingId");

  // Verify ALL generated sub-maps (and 3rd-level nested sub-map!) survived intact with state === 'ready'!
  assert.equal(nextUi.childPageId,uiSubPageId,"UI module kept its sub-map link despite omitted expand");
  assert.equal(nextSrv.childPageId,srvSubPageId,"Server module kept its sub-map link despite tweaked expand.paths");
  assert.equal(refreshed.manifest.pageRefs[uiSubPageId].state,"ready","UI sub-map is still ready, not wiped to stub");
  assert.equal(refreshed.manifest.pageRefs[deepCanvasPageId].state,"ready","3rd-level nested sub-map is still ready");
  assert.equal(refreshed.manifest.pageRefs[srvSubPageId].state,"ready","Server sub-map is still ready, not wiped to stub");
  assert.ok(store.readPage(project,"latest",uiSubPageId)?.entities.length===1);
  assert.ok(store.readPage(project,"latest",deepCanvasPageId)?.entities.length===1);
  assert.ok(store.readPage(project,"latest",srvSubPageId)?.entities.length===1);
});

test("two-tier (mtime+size + SHA-256) scanner ignores harmless touches, marks changed modules & ancestors, and mode='sync' updates only affected maps",async t=>{
  const {project,code} = makeWorkspace(t);

  const init = await publishAgentMap(project,"root",{
    version:3,
    title:"PenEcho",
    purpose:"Top map.",
    groups:[{key:"all",label:"Core"}],
    modules:[
      {
        key:"ui",
        name:"Frontend UI",
        group:"all",
        layer:"surface",
        kind:"ui",
        role:"Renders UI.",
        files:[{path:"src/ui/app.js",why:"UI entry",role:"entry"}],
        expand:{paths:["src/ui"],why:"UI sub-map"}
      },
      {
        key:"srv",
        name:"Backend Server",
        group:"all",
        layer:"entry",
        kind:"service",
        role:"Serves API.",
        files:[{path:"src/server/api.js",why:"API entry",role:"entry"}],
        expand:{paths:["src/server"],why:"Server sub-map"}
      }
    ],
    links:[{from:"ui",to:"srv",kind:"call"}],
    uncertainties:[{message:"Top."}]
  });

  const uiMod = init.page.entities.find(e=>e.displayName==="Frontend UI");
  const srvMod = init.page.entities.find(e=>e.displayName==="Backend Server");

  await publishAgentMap(project,uiMod.childPageId,{
    version:3,
    title:"Frontend Internals",
    purpose:"UI components.",
    groups:[{key:"u",label:"UI"}],
    modules:[{key:"board",name:"Board UI",group:"u",layer:"surface",kind:"ui",role:"Board.",files:[{path:"src/ui/canvas/board.js",why:"Board",role:"core"}]}],
    links:[],
    uncertainties:[{message:"UI."}]
  });
  const srvSub = await publishAgentMap(project,srvMod.childPageId,{
    version:3,
    title:"Backend Internals",
    purpose:"DB and API.",
    groups:[{key:"s",label:"Server"}],
    modules:[{key:"db",name:"DB Store",group:"s",layer:"data",kind:"store",role:"DB.",files:[{path:"src/server/db.js",why:"DB",role:"core"}]}],
    links:[],
    uncertainties:[{message:"Server."}]
  });
  const dbMod = srvSub.page.entities[0];

  // 1. Touching src/ui/app.js with newer timestamp but IDENTICAL bytes -> SHA-256 matches, 0 changed modules!
  const uiFile = path.join(code,"src/ui/app.js");
  const future = new Date(Date.now()+60_000);
  fs.utimesSync(uiFile,future,future);
  let scan = await graphDb.scanWorkspaceChanges(project,{storeMod:store});
  assert.deepEqual(scan.changedFiles,[],"touch without content change is filtered out by SHA-256");
  assert.deepEqual(scan.moduleChanges,{});

  // 2. Modifying src/server/db.js (inside Backend Server's sub-map) marks dbMod codeChanged AND rolls subMapChanged up to srvMod on root!
  fs.writeFileSync(path.join(code,"src/server/db.js"),"// modified db\nexport const v = 2;\n");
  scan = await graphDb.scanWorkspaceChanges(project,{storeMod:store});
  assert.equal(scan.changedFiles.length,1);
  assert.equal(scan.moduleChanges[dbMod.id]?.codeChanged,true,"child module marked codeChanged");
  assert.deepEqual(scan.moduleChanges[dbMod.id]?.changedFiles,["src/server/db.js"]);
  assert.equal(scan.moduleChanges[srvMod.id]?.subMapChanged,true,"parent module on root marked subMapChanged");
  assert.equal(scan.moduleChanges[uiMod.id],undefined,"untouched Frontend UI module stays clean");

  // 3. Fast SQLite Run Impact lookup resolves direct and directory-scoped files immediately
  const list = await roots.listRoots(project);
  const rootId = list[0].rootId;
  const currentVer = store.readIndex(project).currentVersionId;
  const directHit = graphDb.resolveImpactFile(project,currentVer,{rootId,path:"src/server/db.js",attributed:true},{storeMod:store});
  assert.deepEqual(directHit,{entityIds:[dbMod.id],byScope:false});
  const scopedHit = graphDb.resolveImpactFile(project,currentVer,{rootId,path:"src/server/new-helper.js",attributed:true},{storeMod:store});
  assert.deepEqual(scopedHit,{entityIds:[srvMod.id],byScope:true});

  // 4. Trigger mode='sync' ("Update all modules") over HTTP:
  // Only srvMod.childPageId has changed files, so it updates ONLY srvMod.childPageId (1 agent call),
  // tells the agent about src/server/db.js first, preserves Frontend Internals untouched, and clears moduleChanges!
  const prompts = [];
  const preset = {id:"agent",agent:"claude",name:"Claude Code",available:true,answers:true};
  const eventBus = createEventBus();
  const service = {
    eventBus,
    presets:{list:()=>({presets:[preset]}),get:()=>preset},
    agents:{answerer:()=>({command:"mock",args:[],keeps:true})}
  };
  const api = createCodeMapRoutes({
    service,
    send:(_,status,data)=>({status,data}),
    readJson:req=>req.body,
    spawnFn(){
      let prompt = "";
      const child = Object.assign(new EventEmitter(),{stdout:new PassThrough(),stdin:new PassThrough(),kill(){}});
      child.stdin.on("data",chunk=>{ prompt += chunk; });
      child.stdin.on("end",()=>{
        prompts.push(prompt);
        setImmediate(()=>{
          child.stdout.write(block({
            version:3,
            title:"Backend Internals",
            purpose:"Updated DB and API.",
            groups:[{key:"s",label:"Server"}],
            modules:[{
              key:"db",
              existingId:dbMod.id,
              name:"DB Store",
              group:"s",
              layer:"data",
              kind:"store",
              role:"Updated SQLite store v2.",
              files:[{path:"src/server/db.js",why:"DB v2",role:"core"}]
            }],
            links:[],
            uncertainties:[{message:"Synced."}]
          }));
          child.emit("close",0);
        });
      });
      return child;
    }
  });
  t.after(()=>{ api.close(); eventBus.close(); });
  const call = (route="",body)=>{
    const url = new URL("http://localhost/"+route);
    return api.handle({method:body?"POST":"GET",body},{},project,url.pathname.split("/").filter(Boolean),url);
  };

  const {status,data:{job}} = await call("generate",{pageId:"root",mode:"sync"});
  assert.equal(status,202);
  let finished = null;
  for (let i=0;i<200;i++) {
    finished = (await call("jobs/"+job.jobId)).data;
    if (finished.finishedAt) break;
    await sleep(15);
  }
  assert.equal(finished.phase,"done",JSON.stringify(finished));
  assert.equal(prompts.length,1,"sync ran agent ONLY on the 1 affected map, skipping untouched root & UI sub-map");
  assert.match(prompts[0],/src\/server\/db\.js/,"prompt told agent which file changed first");
  assert.deepEqual(finished.syncedPages,[srvMod.childPageId]);

  const treeAfter = (await call("tree")).data;
  assert.deepEqual(treeAfter.moduleChanges,{},"moduleChanges cleared after sync");
  assert.equal(treeAfter.nodes.find(n=>n.pageId===uiMod.childPageId)?.state,"ready","untouched UI sub-map preserved");
});
