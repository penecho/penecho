require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {EventEmitter} = require("node:events");
const {DOMParser} = require("@xmldom/xmldom");

const layers = require("../../modules/code-map/layers.js");
const {renderBoard,renderSwimlane} = require("../../modules/code-map/board.js");
const contract = require("../../modules/code-map/contract.js");
const {store} = require("../../modules/code-map/core.js");

// A stored page in the shape validate.js writes: entities plus a Structure
// (architecture) diagram whose edges are the page's links.
function page(modules,links,{regions=[{id:"a",label:"Area A",color:"blue"},{id:"b",label:"Area B",color:"teal"}]}={}) {
  const entities = modules.map(([id,kind,extra={}],i)=>({id,displayName:extra.name || "Module "+id,regionId:extra.region || regions[i%regions.length].id,
    kind,responsibility:extra.role || "Does the "+id+" part of the work for the rest of the code.",subtitle:"",childPageId:extra.child || null,
    formerIds:[],evidenceIds:["ev_"+id],...(extra.layer && {layer:extra.layer})}));
  const nodes = entities.map(e=>({id:"n_"+e.id,label:e.displayName,type:"backend"}));
  const edges = links.map(([from,to],i)=>({id:"link-"+(i+1),from:"n_"+from,to:"n_"+to}));
  const evidence = entities.map(e=>({id:"ev_"+e.id,rootId:"r",path:"src/"+e.id+"/index.js",tier:"direct_def",entityIds:[e.id],isEntry:true,role:"entry",symbols:[]}));
  return {schemaVersion:2,pageId:"root",title:"Map",regions,entities,childStubs:[],evidence,
    diagrams:[{id:"structure",type:"architecture",name:"Structure",semantic:{version:1,title:"Map",nodes,edges},
      elementMap:{nodes:Object.fromEntries(entities.map(e=>["n_"+e.id,{entityId:e.id,regionId:e.regionId,evidenceIds:e.evidenceIds,
        ...(e.childPageId && {drillPageId:e.childPageId})}]))}}]};
}
const parse = svg=>{
  const errors = [];
  const doc = new DOMParser({errorHandler:(level,msg)=>errors.push(msg)}).parseFromString(svg,"image/svg+xml");
  assert.deepEqual(errors,[]);
  return doc;
};
const list = nodes=>Array.from({length:nodes.length},(_,i)=>nodes.item(i));
const byClass = (doc,name)=>list(doc.getElementsByTagName("*")).filter(el=>(el.getAttribute("class") || "").split(/\s+/).includes(name));
const textOf = el=>list(el.childNodes).map(n=>n.nodeType===3 ? n.data : textOf(n)).join("");
const PADX_MAX = 48;
const overlap = (a,b)=>a.x<b.x+b.width && b.x<a.x+a.width && a.y<b.y+b.height && b.y<a.y+a.height;

// Points of an orthogonal path "M x y L x y …" (each M starts a new run).
function segments(d) {
  const out = [];
  let at = null;
  for (const [,cmd,x,y] of d.matchAll(/([ML])\s*(-?[\d.]+)[ ,]+(-?[\d.]+)/g)) {
    const p = {x:+x,y:+y};
    if (cmd==="L" && at) out.push([at,p]);
    at = p;
  }
  return out;
}
// A segment crosses a box when it passes through its inside (touching the edge is a port).
function crosses([a,b],box) {
  const e = 0.5;
  const x1 = Math.min(a.x,b.x), x2 = Math.max(a.x,b.x), y1 = Math.min(a.y,b.y), y2 = Math.max(a.y,b.y);
  return x2>box.x+e && x1<box.x+box.width-e && y2>box.y+e && y1<box.y+box.height-e;
}

// The project's root page, reduced: 3 screens, 3 entries, 9 logic, 2 workers, 1 data.
function rootLike() {
  const mods = [["web","ui"],["mobile","ui"],["sketch","ui"],["cli","cli"],["api","service"],["cloud","service"],
    ["l1","service"],["l2","service"],["l3","service"],["l4","library"],["l5","service"],["l6","service"],["l7","service"],["l8","service"],["l9","config"],
    ["run","worker"],["queue","worker"],["db","store"]];
  const links = [["web","api"],["mobile","cloud"],["sketch","l9"],["cli","api"],["api","l1"],["api","l2"],["cloud","l3"],["cloud","l4"],
    ["l1","l5"],["l2","l6"],["l3","l7"],["l5","run"],["l6","queue"],["l7","db"],["l4","db"],["l8","db"],["run","db"],["queue","db"],
    ["l1","l2"],["l3","l4"],["api","db"],["cli","run"],["web","l8"],["l5","l6"],["l6","l7"],["mobile","l1"]];
  return page(mods,links);
}

test("1. a v2 page without stored layers gets layers from kind and links (3.1)",()=>{
  assert.deepEqual(layers.LAYERS,["surface","entry","logic","workers","data","outside"]);
  const p = page([["ui","ui"],["server","service"],["rules","service"],["helper","library"],["job","worker"],["db","store"],["pay","external"],["conf","config"]],
    [["ui","server"],["server","rules"],["rules","helper"],["rules","job"],["job","db"],["rules","pay"],["rules","conf"]]);
  const map = layers.layerOf(p);
  assert.equal(map.get("ui"),"surface");
  assert.equal(map.get("server"),"entry");          // no inbound from a non-surface module, one outbound
  assert.equal(map.get("rules"),"logic");           // called by the server
  assert.equal(map.get("helper"),"logic");
  assert.equal(map.get("conf"),"logic");
  assert.equal(map.get("job"),"workers");
  assert.equal(map.get("db"),"data");
  assert.equal(map.get("pay"),"outside");
  const rows = layers.rowsOf(p);
  assert.ok(rows.length>=2);
  assert.deepEqual(rows.map(r=>r.layer),["surface","entry","logic","workers","data","outside"]);
  // A cli with no outbound link stays on the surface.
  assert.equal(layers.layerOf(page([["tool","cli"]],[])).get("tool"),"surface");
});

test("2. a stored layer wins over the derived one",()=>{
  const p = page([["ui","ui"],["db","service",{layer:"data"}]],[["ui","db"]]);
  assert.equal(layers.layerOf(p).get("db"),"data");
  const bad = page([["x","service",{layer:"nowhere"}]],[]);
  assert.equal(layers.layerOf(bad).get("x"),"logic");
});

test("3. a 9-module layer becomes rows of at most 6, callers above what they call",()=>{
  const ids = Array.from({length:9},(_,i)=>"m"+i);
  const links = [["m0","m3"],["m3","m6"],["m1","m4"],["m4","m7"],["m2","m5"],["m5","m8"],["m0","m1"]];
  const p = page(ids.map(id=>[id,"library"]),links);
  const [logic] = layers.rowsOf(p).filter(r=>r.layer==="logic");
  assert.ok(logic.rows.length>=2 && logic.rows.length<=3);
  assert.ok(logic.rows.every(r=>r.length<=6));
  assert.equal(logic.rows.flat().length,9);
  const row = id=>logic.rows.findIndex(r=>r.includes(id));
  for (const [from,to] of links) assert.ok(row(from)<=row(to),from+" above "+to);
  assert.ok(row("m0")<row("m6"));
});

test("4. 13+ modules in one layer fold the smallest into one +N card",async()=>{
  const ids = Array.from({length:14},(_,i)=>"m"+i);
  const p = page(ids.map(id=>[id,"library"]),[["m0","m1"],["m0","m2"],["m1","m2"]]);
  const [logic] = layers.rowsOf(p);
  assert.equal(logic.rows.flat().length,11);
  assert.equal(logic.folded.length,3);
  assert.ok(!logic.folded.includes("m0"));
  const out = renderBoard(p,{});
  const doc = parse(out.svg);
  const fold = byClass(doc,"cmb-fold");
  assert.equal(fold.length,1);
  assert.match(fold[0].textContent,/\+3/);
  assert.deepEqual(out.layers.find(l=>l.key==="logic").entityIds.length,14);
});

test("5. the board: cards never overlap, wires never cross a card they do not belong to, hooks and boxes",()=>{
  const p = page([["ui","ui"],["server","service"],["a","service"],["b","service"],["c","library"],["job","worker"],["db","store"],["pay","external"]],
    [["ui","server"],["server","a"],["server","b"],["a","c"],["b","c"],["a","job"],["job","db"],["c","db"],["ui","db"],["server","pay"],["a","b"]]);
  for (const width of [1080,760,420]) for (const level of ["modules","files"]) {
    const out = renderBoard(p,{width,level});
    assert.equal(out.id,"board");
    assert.equal(out.mode,"board");
    assert.equal(out.level,level);
    assert.equal(out.width,width);
    assert.ok(!/NaN|undefined|Infinity/.test(out.svg));
    const doc = parse(out.svg);
    const cards = byClass(doc,"cmb-card");
    assert.equal(cards.length,8);
    for (const card of cards) {
      const id = card.getAttribute("data-entity");
      assert.ok(out.boxes[id],id);
      assert.equal(out.boxes[id].entityId,id);
      assert.ok(card.getAttribute("data-layer"));
      assert.equal(out.elementMap.nodes[id].entityId,id);
    }
    const boxes = Object.values(out.boxes);
    for (let i=0;i<boxes.length;i++) for (let j=i+1;j<boxes.length;j++) assert.ok(!overlap(boxes[i],boxes[j]),"overlap at "+width);
    for (const b of boxes) assert.ok(b.x>=0 && b.x+b.width<=width && b.y>=0 && b.y+b.height<=out.height);
    const wires = byClass(doc,"cmb-wire");
    assert.equal(wires.length,11,"11 links are all drawn at "+width);
    assert.equal(out.wires.length,11);
    for (const wire of wires) {
      const from = wire.getAttribute("data-from"), to = wire.getAttribute("data-to");
      assert.equal(wire.getAttribute("data-bundle"),"0");
      for (const seg of segments(wire.getAttribute("d"))) for (const [id,box] of Object.entries(out.boxes)) {
        if (id===from || id===to) continue;
        assert.ok(!crosses(seg,box),from+"→"+to+" crosses "+id+" at "+width+" "+level);
      }
    }
    assert.equal(byClass(doc,"cmb-layer").length,out.layers.length);
    assert.deepEqual(out.layers.map(l=>l.key),["surface","entry","logic","workers","data","outside"]);
    // Colours only through CSS variables.
    const painted = out.svg.match(/\b(?:fill|stroke)="(#|rgb)/g);
    assert.equal(painted,null);
  }
});

// rootLike plus extra links: 33+ module pairs.
function denseLike() {
  const p = rootLike();
  const more = [["web","cloud"],["sketch","api"],["cli","cloud"],["api","l3"],["cloud","l1"],["l1","l7"],["l2","l8"],["l9","l4"],
    ["l5","queue"],["l6","run"],["l8","queue"],["mobile","api"]];
  const node = id=>"n_"+id;
  const edges = p.diagrams[0].semantic.edges;
  more.forEach(([from,to],i)=>edges.push({id:"more-"+i,from:node(from),to:node(to)}));
  return p;
}

test("6. 33+ links are drawn as layer-to-layer bundles, never as module wires",()=>{
  const p = denseLike();
  assert.ok(layers.linksOf(p).length>32);
  const out = renderBoard(p,{width:1080});
  const doc = parse(out.svg);
  const shown = byClass(doc,"cmb-wire").filter(w=>!(w.getAttribute("class") || "").includes("cmb-detail"));
  assert.ok(shown.length>0);
  assert.ok(shown.every(w=>w.getAttribute("data-bundle")==="1"));
  // Bundles carry a marker arrowhead; no drawn wing shards.
  assert.ok(shown.every(w=>/^url\(#cmb-arr-(ask|run|indigo|done|gate)\)$/.test(w.getAttribute("marker-end"))));
  assert.ok(shown.every(w=>(w.getAttribute("d").match(/M/g) || []).length===1));
  assert.ok(out.wires.every(w=>w.bundle && w.count>=1));
  assert.ok(out.wires.length<=10,"wires "+out.wires.length);
  assert.equal(out.wires.reduce((n,w)=>n+w.count,0)<=layers.linksOf(p).length,true);
  for (const wire of shown) for (const seg of segments(wire.getAttribute("d"))) for (const [id,box] of Object.entries(out.boxes)) {
    assert.ok(!crosses(seg,box),"bundle crosses "+id);
  }
  // A card's exact wires are there for selection, hidden until the browser lights them.
  const details = byClass(doc,"cmb-detail");
  assert.ok(details.length>0 && details.every(w=>w.getAttribute("data-bundle")==="0"));
  assert.ok(out.height<=950,"height "+out.height);
});

test("6b. a normal root page (26 links) draws every link card to card, through alleys, never across a card or a band header",()=>{
  const p = rootLike();
  for (const width of [1080,760,420]) {
    const out = renderBoard(p,{width});
    const doc = parse(out.svg);
    assert.ok(!/NaN|undefined|Infinity/.test(out.svg));
    const wires = byClass(doc,"cmb-wire");
    assert.equal(wires.length,26,"every link drawn at "+width);
    assert.equal(byClass(doc,"cmb-detail").length,0);
    assert.ok(out.wires.every(w=>!w.bundle && w.count===1));
    const pills = byClass(doc,"cmb-layer-pill").map(r=>({x:+r.getAttribute("x"),y:+r.getAttribute("y"),width:+r.getAttribute("width"),height:+r.getAttribute("height")}));
    assert.equal(pills.length,out.layers.length);
    for (const wire of wires) {
      const from = wire.getAttribute("data-from"), to = wire.getAttribute("data-to");
      assert.equal(wire.getAttribute("data-bundle"),"0");
      assert.match(wire.getAttribute("class"),/^cmb-wire cmb-w-(ask|run|indigo|done|gate)$/);
      // Module bus wires: one run, no arrow wings, no marker.
      assert.equal((wire.getAttribute("d").match(/M/g) || []).length,1);
      assert.equal(wire.getAttribute("marker-end"),"");
      for (const seg of segments(wire.getAttribute("d"))) {
        for (const [id,box] of Object.entries(out.boxes)) {
          if (id===from || id===to) continue;
          assert.ok(!crosses(seg,box),from+"→"+to+" crosses "+id+" at "+width);
        }
        for (const pill of pills) assert.ok(!crosses(seg,pill),from+"→"+to+" crosses a band header at "+width);
        for (const [a,b] of [seg]) assert.ok(a.x>=0 && a.x<=width && b.x>=0 && b.x<=width);
      }
    }
    const boxes = Object.values(out.boxes);
    for (let i=0;i<boxes.length;i++) for (let j=i+1;j<boxes.length;j++) assert.ok(!overlap(boxes[i],boxes[j]),"overlap at "+width);
    if (width===1080) assert.ok(out.height<=950,"height "+out.height);
  }
});

test("6c. blueprint cards: no left stripe, full tinted border, area badge; layer bands are tinted with a header pill and no label gutter",()=>{
  const p = rootLike();
  const out = renderBoard(p,{width:1080});
  const doc = parse(out.svg);
  assert.ok(!/cmb-stripe/.test(out.svg));
  for (const card of byClass(doc,"cmb-card").filter(c=>c.getAttribute("data-entity"))) {
    const box = byClass(card,"cmb-box")[0];
    assert.match(box.getAttribute("class"),/cmb-box cmb-tone-(blue|teal|orange|purple|green|slate)/);
    assert.equal(box.getAttribute("rx"),"10");
    const kind = byClass(card,"cmb-kind");
    assert.equal(kind.length,1);
    assert.ok(["Area A","Area B"].includes(textOf(kind[0])));
  }
  // One area only: the badge names the kind.
  const single = renderBoard(page([["ui","ui"],["srv","service"]],[["ui","srv"]],{regions:[{id:"a",label:"A",color:"blue"}]}),{});
  assert.deepEqual(byClass(parse(single.svg),"cmb-kind").map(textOf),["UI","SERVICE"]);
  // Bands span the board; the first card column starts at the band's inner edge.
  for (const band of byClass(doc,"cmb-layer")) {
    assert.equal(byClass(band,"cmb-layer-pill").length,1);
    assert.equal(byClass(band,"cmb-layer-name").length,1);
    assert.equal(byClass(band,"cmb-layer-count").length,1);
  }
  const rects = byClass(doc,"cmb-band").map(r=>+r.getAttribute("x"));
  const left = Math.min(...Object.values(out.boxes).map(b=>b.x));
  // No label gutter: the widest row starts within a small pad of the band's edge.
  assert.ok(left-Math.min(...rects)<=PADX_MAX,"cards use the band's full width: "+left);
  assert.match(out.svg,/\.cmb-layer\[data-layer="surface"\] \.cmb-band\{fill:var\(--[\w-]+,#eff6ff\)/);
  // The wire says how fast it flows; the page draws the flow (code-map-board.js).
  assert.match(out.svg,/\.cmb-wire\{[^}]*--cmb-flow:1\.2s/);
  assert.match(out.svg,/prefers-reduced-motion/);
  // Screens with a command line and pages: the shell keeps left in a dashed frame.
  const shell = page([["web","ui"],["tool","cli"],["desk","ui"],["srv","service"]],[["web","srv"],["desk","srv"]]);
  const s = renderBoard(shell,{});
  assert.equal(layers.layerOf(shell).get("tool"),"surface");
  const sdoc = parse(s.svg);
  assert.equal(byClass(sdoc,"cmb-subzone").length,1);
  assert.ok(s.boxes.tool.x<s.boxes.web.x && s.boxes.tool.x<s.boxes.desk.x);
});

test("7. the Layers stop shows names only on its cards, and one bundle per pair of layers",()=>{
  const p = rootLike();
  const out = renderBoard(p,{level:"layers"});
  const doc = parse(out.svg);
  const cards = byClass(doc,"cmb-card");
  assert.equal(cards.length,18);
  for (const card of cards) {
    const name = p.entities.find(e=>e.id===card.getAttribute("data-entity")).displayName;
    const texts = list(card.getElementsByTagName("text")).map(t=>t.textContent).join("");
    assert.equal(texts,name);
  }
  const pairs = out.wires.map(w=>[w.from,w.to].sort().join(">"));
  assert.equal(new Set(pairs).size,pairs.length);
  assert.ok(out.wires.every(w=>w.bundle));
  assert.ok(out.height<renderBoard(p,{}).height);
});

test("8. the same input gives byte-identical SVG",()=>{
  const p = rootLike();
  for (const level of ["layers","modules","files"]) assert.equal(renderBoard(p,{level}).svg,renderBoard(structuredClone(p),{level}).svg);
});

test("9. view and live overlays: numbered steps, dimmed others, view wires only; live marks and layer counts",()=>{
  const p = rootLike();
  const view = {steps:[{n:1,entityId:"web",inside:0},{n:2,entityId:"api",inside:0},{n:3,entityId:"l1",inside:2}],links:[["web","api"],["api","l1"]]};
  const out = renderBoard(p,{view});
  const doc = parse(out.svg);
  const steps = byClass(doc,"cmb-step");
  assert.deepEqual(steps.map(s=>s.textContent.trim().split(/\s/)[0]),["1","2","3"]);
  assert.match(out.svg,/2 inside/);
  const shown = byClass(doc,"cmb-wire").filter(w=>!(w.getAttribute("class") || "").includes("cmb-detail"));
  assert.deepEqual(shown.map(w=>w.getAttribute("data-from")+">"+w.getAttribute("data-to")),["web>api","api>l1"]);
  assert.ok(byClass(doc,"is-dim").length>=15);
  const live = {entities:{l5:{state:"editing",tasks:["Fix login"],inside:0,isNew:false},db:{state:"changed",tasks:["Old run"],inside:1,isNew:false},
    cli:{state:"editing",tasks:["Add flag"],inside:0,isNew:true}}};
  const lit = renderBoard(p,{live});
  const ldoc = parse(lit.svg);
  assert.equal(byClass(ldoc,"is-editing").length,2);
  assert.equal(byClass(ldoc,"is-changed").length,1);
  assert.equal(byClass(ldoc,"is-new").length,1);
  assert.match(lit.svg,/Fix login/);
  assert.match(lit.svg,/1 editing/);
  const zh = renderBoard(p,{live,language:"zh"});
  assert.match(zh.svg,/1 个正在编辑/);
});

test("10. contract v3: a module may state its layer; it is stored; v2 answers stay valid",t=>{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),"map-board-"));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const root = path.join(tmp,"repo");
  fs.mkdirSync(path.join(root,"src"),{recursive:true});
  for (const f of ["a.js","b.js"]) fs.writeFileSync(path.join(root,"src",f),"//\n");
  const project = {id:"p",docsPath:path.join(tmp,"docs"),codePaths:[root]};
  const sourceRoots = [{rootId:"r_main",absPath:fs.realpathSync(root),label:"repo"}];
  const answer = (version,layer)=>"<!-- code-map-json -->"+JSON.stringify({version,title:"T",purpose:"P",groups:[{key:"g",label:"G"}],
    modules:[{key:"a",name:"A",group:"g",role:"Starts it.",kind:"service",...(layer && {layer}),files:[{path:"src/a.js",why:"x",role:"entry"}]},
      {key:"b",name:"B",group:"g",role:"Keeps it.",kind:"service",files:[{path:"src/b.js",why:"y",role:"core"}]}],
    links:[{from:"a",to:"b",label:"saves"}],uncertainties:["No flow."]})+"<!-- /code-map-json -->";
  const check = raw=>contract.validateAgentPage(raw,{project,sourceRoots,scope:{pageId:"root"}});
  const v3 = check(answer(3,"workers"));
  assert.ok(v3.ok,v3.errors.join("\n"));
  assert.equal(v3.page.entities[0].layer,"workers");
  assert.equal(v3.page.entities[1].layer,undefined);
  assert.equal(layers.layerOf(v3.page).get(v3.page.entities[0].id),"workers");
  assert.ok(check(answer(2)).ok);
  const bad = check(answer(3,"middle"));
  assert.ok(!bad.ok);
  assert.match(bad.errors.join("\n"),/layer.*surface, entry, logic, workers, data, outside/);
  assert.match(contract.MAP_DIRECTIVE,/"version":3/);
  assert.match(contract.MAP_DIRECTIVE,/layer\?/);
  assert.match(contract.MAP_DIRECTIVE,/surface.*entry.*logic.*workers.*data.*outside/s);
});

test("11. routes: board is listed first and drawn by default; levels; stored Structure is no longer listed",async t=>{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),"map-board-http-"));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const root = path.join(tmp,"repo");
  fs.mkdirSync(path.join(root,"src"),{recursive:true});
  for (const f of ["a.js","b.js","c.js"]) fs.writeFileSync(path.join(root,"src",f),"//\n");
  const project = {id:"p",docsPath:path.join(tmp,"docs"),codePaths:[root]};
  const sourceRoots = [{rootId:"r_main",absPath:fs.realpathSync(root),label:"repo"}];
  const raw = "<!-- code-map-json -->"+JSON.stringify({version:3,title:"T",purpose:"P",groups:[{key:"g",label:"G"}],
    modules:[{key:"ui",name:"Pages",group:"g",role:"Shows it.",kind:"ui",files:[{path:"src/a.js",why:"x",role:"entry"}]},
      {key:"api",name:"API",group:"g",role:"Serves it.",kind:"service",files:[{path:"src/b.js",why:"y",role:"core"}]},
      {key:"db",name:"Store",group:"g",role:"Keeps it.",kind:"store",files:[{path:"src/c.js",why:"z",role:"core"}]}],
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
  const {data} = await call("pages/root");
  assert.deepEqual(data.page.diagrams[0],{id:"board",type:"board",name:"Layers"});
  assert.ok(!data.page.diagrams.some(d=>d.type==="architecture"));
  assert.ok(data.page.diagrams.some(d=>d.id==="flow"));
  assert.equal(data.activeDiagram.id,"board");
  assert.equal(data.activeDiagram.mode,"board");
  assert.equal(data.activeDiagram.level,"modules");
  assert.match(data.activeDiagram.svg,/class="cmb-card/);
  assert.ok(data.activeDiagram.layers.length>=2);
  assert.ok(data.files.length>=3);
  const layersStop = (await call("pages/root?diagram=board&level=layers&view=nope&live=1")).data.activeDiagram;
  assert.equal(layersStop.level,"layers");
  const rendered = (await call("render?pageId=root&diagramId=board&level=files")).data;
  assert.equal(rendered.id,"board");
  assert.equal(rendered.level,"files");
  assert.ok(rendered.boxes && rendered.elementMap.nodes);
  const flow = (await call("pages/root?diagram=flow")).data.activeDiagram;
  assert.equal(flow.id,"flow");
  // A built-in view id (flow.<page>) passes the route's id check and draws the page's workflow as steps.
  const viewed = (await call("pages/root?diagram=board&view=flow.root")).data.activeDiagram;
  assert.equal(viewed.viewId,"flow.root");
  assert.deepEqual(viewed.steps.map(s=>[s.n,s.entityId]),[[1,"ui"],[2,"api"]].map(([n,k])=>[n,checked.page.entities.find(e=>e.displayName===(k==="ui"?"Pages":"API")).id]));
  assert.equal((viewed.svg.match(/class="cmb-step"/g) || []).length,2);
  assert.match(viewed.svg,/class="cmb-wire is-view"/);
  const unknown = (await call("pages/root?diagram=board&view=flow.nope")).data.activeDiagram;
  assert.equal(unknown.viewId,undefined);
  assert.equal(unknown.steps,undefined);
  await assert.rejects(call("pages/root?diagram=board&level=huge"),e=>e.status===400 || /Invalid/.test(e.message));
  // The swimlane chart: the same board id, drawn as stage columns.
  assert.equal(data.activeDiagram.chart,"board");
  const swim = (await call("pages/root?diagram=board&chart=swimlane&view=flow.root")).data.activeDiagram;
  assert.equal(swim.id,"board");
  assert.equal(swim.chart,"swimlane");
  assert.equal(swim.viewId,"flow.root");
  assert.ok(Array.isArray(swim.stages) && swim.stages.length>=1);
  assert.deepEqual(swim.stages.flatMap(s=>s.modules),viewed.steps.map(s=>s.entityId));
  assert.match(swim.svg,/class="cmb-card cmb-swim-node is-lit"/);
  const tour = (await call("render?pageId=root&diagramId=board&chart=swimlane")).data;
  assert.equal(tour.chart,"swimlane");
  assert.ok(tour.stages.length>=1 && tour.boxes && tour.elementMap.nodes);
  await assert.rejects(call("pages/root?diagram=board&chart=pie"),e=>e.status===400 || /Invalid/.test(e.message));
  // The grouped picture: the stored Structure diagram, named by the page and asked for as "structure".
  const stored = checked.page.diagrams.find(d=>d.type==="architecture");
  assert.equal(data.page.structureId,stored.id);
  const grouped = (await call("pages/root?diagram=structure&width=1080")).data.activeDiagram;
  assert.equal(grouped.id,stored.id);
  assert.equal(grouped.type,"architecture");
  assert.notEqual(grouped.mode,"board");
  // Every link is an arrow with its own words, every module a box with its short role.
  for (const label of ["calls","saves"]) assert.match(grouped.svg,new RegExp(">"+label+"<"));
  for (const role of ["Shows it.","Serves it.","Keeps it."]) assert.match(grouped.svg,new RegExp(">"+role.replace(".","\\.")+"<"));
  for (const e of checked.page.entities) assert.ok(grouped.svg.includes('data-entity-id="'+e.id+'"'));
  // A narrow picture area keeps the names and the arrows' words, without the roles.
  const narrow = (await call("pages/root?diagram=structure&width=700")).data.activeDiagram;
  assert.match(narrow.svg,/>calls</);
  assert.doesNotMatch(narrow.svg,/>Shows it\.</);
  assert.equal(grouped.issues.length,0);
  assert.equal((await call("render?pageId=root&diagramId=structure")).data.id,stored.id);
  // The page asks for it first only from a server that says it draws it.
  assert.equal((await call("")).data.structure,true);
});

test("11b. a module's short role is its first sentence, cut at a comma or an 'and' only when long",()=>{
  const {shortRole} = require("../../modules/code-map/routes.js");
  assert.equal(shortRole({responsibility:"Starts PenEcho from the command line. The desktop app runs the server."}),"Starts PenEcho from the command line.");
  assert.equal(shortRole({responsibility:"Stores Topics and Asks in project folders, manages Git branches, starts Runs and records their Work."}),
    "Stores Topics and Asks in project folders");
  // A first clause too short to say anything keeps the next one.
  assert.equal(shortRole({responsibility:"Reserves credits, picks providers, runs model calls with retry controls and settles usage."}),
    "Reserves credits, picks providers");
  assert.equal(shortRole({responsibility:"Trains a model that judges answer choices and serves inference through an authenticated gateway."}),
    "Trains a model that judges answer choices");
  assert.equal(shortRole({subtitle:"Own words",responsibility:"Long text."}),"Own words");
  assert.equal(shortRole({responsibility:""}),"");
  assert.ok(shortRole({responsibility:"x".repeat(400)}).length<=160);
});

// Plan: no cut labels. Names wrap at spaces only and are always whole; a role
// may stop at a whole word when its full text is in the card's <title>; file
// paths are always whole (wrapped at "/").
const norm = s=>String(s).replace(/\s+/g," ").trim();
function longNames() {
  const names = {web:"Local server and Canvas AI",mobile:"iOS app (Vue pages in a native shell)",sketch:"Orchestrator",cli:"Command line PenEchoCLI",
    api:"Cloud API and website server",cloud:"FastAPI backend",l1:"Orchestrator",l2:"Project Lines service and git watcher",l3:"Widget host",
    l4:"Shared library",l5:"Agent runners",l6:"Code map generator and validator",l7:"Sync",l8:"Electron desktop shell",l9:"Settings",
    run:"Background agent workers",queue:"Queue",db:"Docs folder and SQLite index"};
  const p = rootLike();
  for (const e of p.entities) {
    e.displayName = names[e.id];
    e.responsibility = "Serves the "+names[e.id]+" pages, keeps their state in step with the docs folder and answers every request the screens send.";
  }
  return p;
}
for (const width of [760,420]) for (const level of ["modules","files","layers"]) {
  test(`12. ${level} at ${width}: every module name is whole, roles end at a word with a full <title>, file paths whole`,()=>{
    const p = longNames();
    const files = p.entities.map(e=>({path:"modules/code-map/"+e.id+"-cloud-connector.js",entityIds:[e.id],role:"core"}));
    const out = renderBoard(p,{width,level,files});
    const doc = parse(out.svg);
    const cards = byClass(doc,"cmb-card").filter(c=>c.getAttribute("data-entity"));
    assert.equal(cards.length,p.entities.length);
    for (const card of cards) {
      const e = p.entities.find(x=>x.id===card.getAttribute("data-entity"));
      const names = byClass(card,"cmb-name").map(textOf);
      assert.equal(norm(names.join(" ")),e.displayName,`${e.id} name at ${width}: ${JSON.stringify(names)}`);
      const box = out.boxes[e.id];
      if (level==="layers") continue;
      const role = norm(byClass(card,"cmb-role").map(textOf).join(" "));
      assert.ok(role.length>0,`${e.id} has a role`);
      assert.ok(e.responsibility===role || e.responsibility.startsWith(role+" "),`${e.id} role ends at a whole word: "${role}"`);
      if (role!==e.responsibility) assert.match(textOf(card.getElementsByTagName("title").item(0)),new RegExp(e.responsibility.replace(/[()]/g,"\\$&")));
      // Every line sits inside the card.
      for (const t of [...byClass(card,"cmb-name"),...byClass(card,"cmb-role"),...byClass(card,"cmb-file")]) {
        const ys = [t,...list(t.getElementsByTagName("tspan"))].map(n=>n.getAttribute("y")).filter(Boolean).map(Number);
        for (const y of ys) assert.ok(y>box.y && y<box.y+box.height,`${e.id} text at y=${y} inside ${box.y}..${box.y+box.height}`);
      }
      if (level==="files") {
        const shown = byClass(card,"cmb-file").map(textOf);
        assert.deepEqual(shown,[files.find(f=>f.entityIds[0]===e.id).path],`${e.id} file path whole`);
        const parts = list(byClass(card,"cmb-file")[0].getElementsByTagName("tspan")).map(textOf);
        parts.slice(0,-1).forEach(l=>assert.match(l,/\/$/,`${e.id} path lines break after a "/": ${JSON.stringify(parts)}`));
      }
    }
    const boxes = Object.values(out.boxes);
    for (let i=0;i<boxes.length;i++) for (let j=i+1;j<boxes.length;j++) assert.ok(!overlap(boxes[i],boxes[j]),"cards overlap");
  });
}

test("13. a folded layer keeps view steps and edited modules out of the fold, at every stop",()=>{
  const ids = Array.from({length:14},(_,i)=>"m"+i);
  const p = page(ids.map(id=>[id,"library"]),[["m0","m1"],["m0","m2"],["m1","m2"]]);
  assert.deepEqual(layers.rowsOf(p)[0].folded,["m11","m12","m13"]);
  const view = {steps:[{n:1,entityId:"m12",inside:0},{n:2,entityId:"m13",inside:0}],links:[["m12","m13"]]};
  const live = {entities:{m11:{state:"editing",tasks:["Fix login"],inside:0,isNew:false}}};
  for (const level of ["modules","files","layers"]) {
    const v = renderBoard(p,{view,level});
    const vdoc = parse(v.svg);
    const steps = byClass(vdoc,"cmb-step").map(s=>s.parentNode.getAttribute("data-entity")+":"+s.textContent.trim());
    assert.deepEqual(steps.sort(),["m12:1","m13:2"],level);
    const wires = byClass(vdoc,"is-view").filter(w=>w.tagName==="path").map(w=>w.getAttribute("data-from")+">"+w.getAttribute("data-to"));
    assert.deepEqual(wires,["m12>m13"],level);
    const fold = byClass(vdoc,"cmb-fold");
    assert.equal(fold.length,1,level);
    assert.equal(fold[0].getAttribute("data-entities"),"m11",level);
    assert.ok(v.boxes.m12 && v.boxes.m13,level);
    const l = renderBoard(p,{live,level});
    const ldoc = parse(l.svg);
    assert.deepEqual(byClass(ldoc,"is-editing").filter(c=>c.tagName==="g").map(c=>c.getAttribute("data-entity")),["m11"],level);
    assert.equal(byClass(ldoc,"cmb-fold")[0].getAttribute("data-entities"),"m12 m13",level);
    const boxes = [...Object.values(v.boxes),...Object.values(l.boxes)];
    for (const out of [v,l]) {
      const b = Object.values(out.boxes);
      for (let i=0;i<b.length;i++) for (let j=i+1;j<b.length;j++) assert.ok(!overlap(b[i],b[j]),level+" cards overlap");
      assert.ok(b.every(x=>x.x+x.width<=out.width),level+" inside width");
    }
    assert.ok(boxes.length);
  }
  // Nothing pinned: the plain fold stays as it was.
  assert.equal(byClass(parse(renderBoard(p,{}).svg),"cmb-fold")[0].getAttribute("data-entities"),"m11 m12 m13");
});

// ---------- swimlane ----------
const traceOf = rows=>rows.map(([entityId,label],i)=>({n:i+1,entityId,inside:0,label,files:["src/"+entityId+"/index.js"]}));
const saveTrace = traceOf([["web","Click Save"],["api","Receive the request"],["l1","Check the rules"],["l5","Plan the job"],
  ["run","Run the job"],["db","Write the record"],["api","Answer the page"],["web","Show saved"]]);
function swimChecks(out,width) {
  assert.equal(out.chart,"swimlane");
  assert.equal(out.id,"board");
  assert.equal(out.mode,"board");
  assert.ok(out.width>=width);
  assert.ok(!/NaN|undefined|Infinity/.test(out.svg));
  assert.equal(out.svg.match(/\b(?:fill|stroke)="(#|rgb)/g),null);
  const doc = parse(out.svg);
  const nodes = byClass(doc,"cmb-swim-node");
  const rects = nodes.map(n=>{
    const r = byClass(n,"cmb-box")[0];
    return {entity:n.getAttribute("data-entity"),stage:+n.getAttribute("data-node-stage"),x:+r.getAttribute("x"),y:+r.getAttribute("y"),width:+r.getAttribute("width"),height:+r.getAttribute("height")};
  });
  for (let i=0;i<rects.length;i++) for (let j=i+1;j<rects.length;j++) assert.ok(!overlap(rects[i],rects[j]),"nodes overlap at "+width);
  for (const r of rects) assert.ok(r.x>=0 && r.x+r.width<=out.width && r.y>=0 && r.y+r.height<=out.height);
  for (const n of nodes) {
    assert.ok(n.getAttribute("class").startsWith("cmb-card cmb-swim-node"));
    assert.ok(out.boxes[n.getAttribute("data-entity")]);
    assert.equal(out.elementMap.nodes[n.getAttribute("data-entity")].entityId,n.getAttribute("data-entity"));
  }
  const wires = byClass(doc,"cmb-swim-wire");
  assert.equal(wires.length,out.wires.length);
  for (const w of wires) {
    assert.match(w.getAttribute("class"),/^cmb-wire cmb-swim-wire cmb-w-(ask|run|indigo|done|gate)( is-active)?$/);
    assert.match(w.getAttribute("marker-end"),/^url\(#cmb-arr-(ask|run|indigo|done|gate)\)$/);
    assert.equal(w.getAttribute("data-bundle"),"0");
    const stage = +w.getAttribute("data-wire-stage");
    assert.equal(w.getAttribute("class").includes("is-active"),stage===0);
    const from = w.getAttribute("data-from"), to = w.getAttribute("data-to");
    // A wire only touches its own two nodes.
    for (const seg of segments(w.getAttribute("d"))) for (const r of rects) {
      if (r.entity===from || r.entity===to) continue;
      assert.ok(!crosses(seg,r),from+"→"+to+" crosses "+r.entity+" at "+width);
    }
  }
  for (const n of nodes) assert.equal(n.getAttribute("class").includes("is-lit"),n.getAttribute("data-node-stage")==="0");
  return {doc,nodes,rects,wires};
}

test("13b. focus: only the layers of the given modules, the rest of each layer in one +N, and only the links between them",()=>{
  const p = page([["ui","ui"],["ui2","ui"],["api","service"],["api2","service"],["lib","library"],["db","store"],["db2","store"]],
    [["ui","api"],["ui2","api"],["api","db"],["api2","db"],["api","lib"],["ui","db2"],["lib","db"]]);
  const live = {entities:{ui:{state:"changed",tasks:[],inside:3,isNew:false},db:{state:"editing",tasks:[],inside:0,isNew:false}}};
  const whole = renderBoard(p,{width:360,level:"layers",live});
  for (const level of ["layers","modules"]) {
    const out = renderBoard(p,{width:level==="layers" ? 360 : 760,level,live,focus:["ui","db","gone"]});
    const doc = parse(out.svg);
    assert.deepEqual(out.layers.map(l=>l.layer),["surface","data"],level);
    assert.deepEqual(byClass(doc,"cmb-card").map(c=>c.getAttribute("data-entity") || "+"+c.getAttribute("data-entities")),["ui","+ui2","db","+db2"],level);
    // ui → db has no direct link: nothing is drawn through the hidden api.
    assert.deepEqual(out.wires,[],level);
    assert.equal(byClass(doc,"cmb-count").length,0,level);
    assert.deepEqual(out.layers.map(l=>l.entityIds.length),[2,2],level);
    for (const [a,b] of [["ui","fold-surface"],["db","fold-data"]]) assert.ok(!overlap(out.boxes[a],out.boxes[b]),level);
    assert.ok(Object.values(out.boxes).every(b=>b.x>=0 && b.x+b.width<=out.width),level);
  }
  assert.ok(renderBoard(p,{width:360,level:"layers",live,focus:["ui","db"]}).height<whole.height);
  // Linked modules keep their link as one solid arrow, without a count; pills carry no tag over their name.
  const linked = renderBoard(p,{width:360,level:"layers",live,focus:["ui","api","db"]});
  assert.deepEqual(linked.wires.map(w=>w.from+">"+w.to).sort(),["api>db","ui>api"]);
  const ldoc = parse(linked.svg);
  for (const w of byClass(ldoc,"cmb-focus-wire")) assert.match(w.getAttribute("marker-end") || "",/cmb-arr-/);
  assert.equal(byClass(ldoc,"cmb-tag").length,0);
  assert.equal(byClass(ldoc,"cmb-layer-head").length,3);
  // Nothing to focus on: the whole board, as before.
  assert.equal(renderBoard(p,{width:360,level:"layers",live,focus:[]}).svg,whole.svg);
  assert.equal(renderBoard(p,{width:360,level:"layers",live,focus:["gone"]}).svg,whole.svg);
});

test("14. swimlane: a view's trace becomes 2–6 stage columns across layer lanes",()=>{
  const p = rootLike();
  const view = {name:"Save",question:"How does Save work?",steps:[],links:[],trace:saveTrace};
  for (const width of [1080,760,420]) {
    const out = renderBoard(p,{chart:"swimlane",view,width});
    const {nodes,doc} = swimChecks(out,width);
    assert.equal(nodes.length,saveTrace.length);
    assert.ok(out.stages.length>=2 && out.stages.length<=6,"stages "+out.stages.length);
    // A stage holds at most three steps, each in a different layer, in trace order.
    for (const st of out.stages) {
      assert.deepEqual(Object.keys(st).sort(),["files","index","label","layers","modules","num","summary"]);
      assert.equal(st.num,st.index+1);
      const mine = nodes.filter(n=>+n.getAttribute("data-node-stage")===st.index).map(n=>n.getAttribute("data-layer"));
      assert.ok(mine.length>=1 && mine.length<=3);
      assert.equal(new Set(mine).size,mine.length);
      assert.ok(st.files.every(f=>/^src\//.test(f)));
    }
    assert.deepEqual(nodes.map(n=>n.getAttribute("data-entity")),saveTrace.map(s=>s.entityId));
    assert.equal(out.stages[0].label,"Click Save");
    // Lanes are the layers the path visits, top to bottom, headed "1 · SCREENS".
    assert.deepEqual(out.layers.map(l=>l.key),["surface","entry","logic","workers","data"]);
    assert.equal(textOf(byClass(doc,"cmb-lane-name")[0]),"1 · SCREENS");
    assert.equal(byClass(doc,"cmb-stage-head").length,out.stages.length);
    // Each step after the first is joined to the one before it.
    assert.equal(out.wires.length,saveTrace.length-1);
    assert.deepEqual(out.wires.map(w=>w.from+">"+w.to),saveTrace.slice(1).map((s,i)=>saveTrace[i].entityId+">"+s.entityId));
  }
  // Byte-identical, and the export.
  assert.equal(renderBoard(p,{chart:"swimlane",view}).svg,renderSwimlane(structuredClone(p),{view:structuredClone(view)}).svg);
  // A view with steps only (no trace) still draws.
  const steps = renderBoard(p,{chart:"swimlane",view:{steps:[{n:1,entityId:"web",inside:0},{n:2,entityId:"api",inside:0},{n:3,entityId:"db",inside:0}],links:[]}});
  assert.equal(byClass(parse(steps.svg),"cmb-swim-node").length,3);
  // zh lane names keep their words.
  assert.match(renderBoard(p,{chart:"swimlane",view,language:"zh"}).svg,/1 · 界面/);
});

test("15. swimlane without a view: the page's Main flow, else a short tour down the layers",()=>{
  const p = rootLike();
  const tour = renderBoard(p,{chart:"swimlane"});
  swimChecks(tour,1080);
  const modules = tour.stages.flatMap(s=>s.modules);
  assert.ok(modules.length>=3 && modules.length<=6,"tour "+modules.join(","));
  assert.ok(tour.stages.length>=2 && tour.stages.length<=6);
  const map = layers.layerOf(p);
  const order = modules.map(id=>layers.LAYERS.indexOf(map.get(id)));
  assert.deepEqual(order,[...order].sort((a,b)=>a-b),"top to bottom");
  assert.ok(tour.layers.length>=2);
  // A Main flow wins over the tour.
  const flowed = rootLike();
  flowed.diagrams.push({id:"flow",type:"workflow",name:"Main flow",semantic:{nodes:[{id:"s1",label:"Open"},{id:"s2",label:"Send"},{id:"s3",label:"Store"}],edges:[]},
    elementMap:{nodes:{s1:{entityId:"mobile"},s2:{entityId:"cloud"},s3:{entityId:"db"}}}});
  const flow = renderBoard(flowed,{chart:"swimlane"});
  swimChecks(flow,1080);
  assert.deepEqual(flow.stages.flatMap(s=>s.modules),["mobile","cloud","db"]);
  assert.equal(flow.stages[0].label,"Open");
  // One layer only: still two lanes when the page has two.
  const small = page([["a","service"],["b","service"],["ui","ui"]],[["a","b"]]);
  const one = renderBoard(small,{chart:"swimlane",view:{steps:[{n:1,entityId:"a",inside:0},{n:2,entityId:"b",inside:0}],links:[]}});
  swimChecks(one,1080);
  assert.equal(one.layers.length,2);
  // An empty page draws an empty chart.
  const empty = renderBoard({entities:[],diagrams:[]},{chart:"swimlane"});
  assert.equal(empty.stages.length,0);
  parse(empty.svg);
});

