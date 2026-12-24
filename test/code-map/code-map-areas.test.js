require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {EventEmitter} = require("node:events");

const {structureArea} = require("../../modules/code-map/structure-part.js");
const contract = require("../../modules/code-map/contract.js");
const {store} = require("../../modules/code-map/core.js");

// Three subsystems: front (ui), core (api, jobs) and data (db), with links inside and across them.
function structure() {
  const nodes = [{id:"n_ui",label:"UI",group:"g_front",domain:"d_front"},{id:"n_api",label:"API",group:"g_core",domain:"d_core"},
    {id:"n_jobs",label:"Jobs",domain:"d_loose"},{id:"n_db",label:"DB",group:"g_data",domain:"d_data"}];
  const region = {n_ui:"front",n_api:"core",n_jobs:"core",n_db:"data"};
  return {id:"structure",type:"architecture",name:"Structure",
    semantic:{version:1,title:"Map",nodes,
      groups:[{id:"g_front",domain:"d_front"},{id:"g_core",domain:"d_core"},{id:"g_data",domain:"d_data"}],
      domains:[{id:"d_front"},{id:"d_core"},{id:"d_data"},{id:"d_loose"}],
      edges:[{id:"e1",from:"n_ui",to:"n_api"},{id:"e2",from:"n_api",to:"n_jobs"},{id:"e3",from:"n_api",to:"n_db"}]},
    elementMap:{nodes:Object.fromEntries(nodes.map(n=>[n.id,{entityId:n.id.slice(2),regionId:region[n.id]}])),
      groups:{g_front:{},g_core:{},g_data:{}}}};
}
const ids = list=>list.map(x=>x.id).sort();

test("structureArea keeps one subsystem from a single id, as before",()=>{
  const part = structureArea(structure(),"core");
  assert.deepEqual(ids(part.semantic.nodes),["n_api","n_jobs"]);
  assert.deepEqual(ids(part.semantic.edges),["e2"]);
  assert.deepEqual(ids(part.semantic.groups),["g_core"]);
  assert.equal(structureArea(structure(),"nowhere"),null);
});

test("structureArea keeps several subsystems with their frames and the arrows between them",()=>{
  for (const chosen of [["front","core"],new Set(["front","core"]),"front,core"," core , front "]) {
    const part = structureArea(structure(),chosen);
    assert.deepEqual(ids(part.semantic.nodes),["n_api","n_jobs","n_ui"],String(chosen));
    // Inside core, and front → core across subsystems; core → data is dropped with data.
    assert.deepEqual(ids(part.semantic.edges),["e1","e2"]);
    assert.deepEqual(ids(part.semantic.groups),["g_core","g_front"]);
    assert.deepEqual(Object.keys(part.elementMap.groups).sort(),["g_core","g_front"]);
    // An ungrouped node keeps its own domain.
    assert.deepEqual(ids(part.semantic.domains),["d_core","d_front","d_loose"]);
  }
  const all = structureArea(structure(),["front","core","data"]);
  assert.deepEqual(ids(all.semantic.edges),["e1","e2","e3"]);
  assert.equal(structureArea(structure(),[]),null);
});

test("the page route draws several subsystems from area=a,b or repeated area and refuses bad ids",async t=>{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),"map-areas-http-"));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const root = path.join(tmp,"repo");
  fs.mkdirSync(path.join(root,"src"),{recursive:true});
  for (const f of ["a.js","b.js","c.js"]) fs.writeFileSync(path.join(root,"src",f),"//\n");
  const project = {id:"p",docsPath:path.join(tmp,"docs"),codePaths:[root]};
  const sourceRoots = [{rootId:"r_main",absPath:fs.realpathSync(root),label:"repo"}];
  const raw = "<!-- code-map-json -->"+JSON.stringify({version:3,title:"T",purpose:"P",
    groups:[{key:"front",label:"Front"},{key:"core",label:"Core"},{key:"data",label:"Data"}],
    modules:[{key:"ui",name:"Pages",group:"front",role:"Shows it.",kind:"ui",files:[{path:"src/a.js",why:"x",role:"entry"}]},
      {key:"api",name:"API",group:"core",role:"Serves it.",kind:"service",files:[{path:"src/b.js",why:"y",role:"core"}]},
      {key:"db",name:"Store",group:"data",role:"Keeps it.",kind:"store",files:[{path:"src/c.js",why:"z",role:"core"}]}],
    links:[{from:"ui",to:"api",label:"calls"},{from:"api",to:"db",label:"saves"}],
    mainFlow:{name:"Save",trigger:"Click",result:"Saved",steps:[{key:"s1",label:"Show",module:"ui"},{key:"s2",label:"Save",module:"api"}]},
    uncertainties:[]})+"<!-- /code-map-json -->";
  const checked = contract.validateAgentPage(raw,{project,sourceRoots,scope:{pageId:"root"}});
  assert.ok(checked.ok,checked.errors.join());
  await store.publishVersion(project,{page:checked.page,baseVersionId:null,sourceRoots});
  const {createEventBus} = require("../../packages/platform/event-bus.js");
  const {createCodeMapRoutes} = require("../../modules/code-map/routes.js");
  const eventBus = createEventBus();
  const service = {eventBus,presets:{list:()=>({presets:[]}),get:()=>null},agents:{answerer:()=>null}};
  const api = createCodeMapRoutes({service,send:(_,status,data)=>({status,data}),readJson:req=>req.body,spawnFn:()=>new EventEmitter()});
  t.after(()=>{api.close(); eventBus.close();});
  const call = route=>{
    const url = new URL("http://localhost/"+route);
    return api.handle({method:"GET"},{},project,url.pathname.split("/").filter(Boolean),url);
  };
  const region = id=>checked.page.regions.find(r=>r.label===id).id;
  const entity = name=>checked.page.entities.find(e=>e.displayName===name).id;
  const drawn = svg=>checked.page.entities.filter(e=>svg.includes('data-entity-id="'+e.id+'"')).map(e=>e.displayName).sort();
  const front = region("Front"), core = region("Core");
  const whole = (await call("pages/root?diagram=structure&width=1080")).data.activeDiagram;
  assert.deepEqual(drawn(whole.svg),["API","Pages","Store"]);
  const one = (await call("pages/root?diagram=structure&width=1080&area="+encodeURIComponent(core))).data.activeDiagram;
  assert.deepEqual(drawn(one.svg),["API"]);
  for (const query of ["area="+encodeURIComponent(front+","+core),"area="+encodeURIComponent(core)+"&area="+encodeURIComponent(front)]) {
    const two = (await call("pages/root?diagram=structure&width=1080&"+query)).data.activeDiagram;
    assert.deepEqual(drawn(two.svg),["API","Pages"],query);
    // The arrow across the two subsystems stays, with its words; the one into the dropped subsystem goes.
    assert.match(two.svg,/>calls</);
    assert.doesNotMatch(two.svg,/>saves</);
  }
  assert.ok(entity("Pages"));
  await assert.rejects(call("pages/root?diagram=structure&area="+encodeURIComponent("bad id!")),e=>e.status===400 || /Invalid/.test(e.message));
  const many = Array.from({length:65},(_,i)=>"r"+i).join(",");
  await assert.rejects(call("pages/root?diagram=structure&area="+many),e=>e.status===400 || /Invalid/.test(e.message));
});
