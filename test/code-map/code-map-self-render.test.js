require("../helpers/safety.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DOMParser } = require("@xmldom/xmldom");
const { store, validate, render:CodeMapRender } = require("../../modules/code-map/core.js");

const { to } = require("../../tooling/architecture/moved.cjs");
const server = "modules/", client = "apps/web/lines/";
const repo = path.resolve(__dirname, "../..");
const rootId = "r_self";
const moduleList = (folder, names) => names.split(" ").map(name => folder === client ? `${client}${name}.js` : to(`src/server/project-lines/${name}.js`));
const pages = [
  {
    title:"PenEcho", regions:["Views","Runtime","Storage","Diagrams"],
    files:[...moduleList(client, "main/render pages/home line/page files/page"), "apps/server/main.js",
      ...moduleList(server, "http service agents store format memory git canvas-file"),
      ...["architecture","workflow","sequence"].map(type => "packages/diagrams/" + type + "/schema.js")],
    links:[[0,1],[0,2],[0,3],[0,5],[4,5],[5,6],[6,7],[6,8],[6,9],[6,10],[6,11],[6,12],[8,9],[8,10],[12,13],[12,14],[12,15],[14,13],[15,13]],
    children:{0:client,5:server}, flow:[4,5,6,8],
    steps:["Load HTTP module","Create service","Initialize store"]
  },
  {
    title:"Project Lines server", folder:server, regions:["Requests","Storage","Agents","Artifacts"],
    files:moduleList(server,"http service branches folder-watch store format memory layout agents agent-memory conversations activity canvas-file page-picture project-files shelf-view"),
    links:[[0,1],[0,2],[0,4],[0,5],[0,7],[0,8],[10,4],[10,5],[10,7],[10,11],...[2,3,4,5,6,7,8,9,10,11,12,14].map(i => [1,i]),[4,5],[4,6],[4,7],[9,5],[9,10],[12,13],[14,15]],
    flow:[0,1,4,5], steps:["Create service","Load store","Load document formatter"]
  },
  {
    title:"Lines web UI", folder:client, regions:["Navigation","Project tools","Planning","Task details"],
    files:moduleList(client,"main/render pages/home topics-page files/page stats orchestrator/page find personal schedules challengers skills/page workflow-market line/page composer/box markdown state/state"),
    links:[...[1,2,3,4,5,6,7,8,9,10,12,15].map(i => [0,i]),[12,13],[12,14],[12,15],[1,15],[1,13],[13,15]],
    flow:[0,12,13,15], steps:["Render task view","Build composer","Read composer state"]
  }
];

function candidate(spec, pageId) {
  const {files,links,regions,title,flow,steps} = spec;
  const key = i => "n" + i;
  const entities = files.map((file,i) => ({
    draftKey:key(i), displayName:file.endsWith("/schema.js") ? path.basename(path.dirname(file)) : path.basename(file,".js") + (i===4 && !spec.folder ? " server" : ""),
    regionKey:"r"+Math.floor(i/4), kind:file.startsWith(client)?"frontend":"service", responsibility:"Owns " + file,
    expandable:!!spec.children?.[i], childScopePaths:spec.children?.[i] ? [spec.children[i]] : [],
    evidence:[{rootId,path:file,tier:"direct_def",reason:"Module source"}]
  }));
  const nodes = entities.map((e,i) => ({id:key(i),label:e.displayName,group:"g"+Math.floor(i/4),type:e.kind==="frontend"?"frontend":"backend"}));
  const groups = regions.map((label,i) => ({id:"g"+i,label,domain:"r"+i}));
  const domains = regions.map((label,i) => ({id:"r"+i,label,color:["blue","teal","orange","purple"][i]}));
  const bindings = items => Object.fromEntries(items.map(n => [n.id,{entityKey:n.id}]));
  const participants = flow.map(i => ({id:key(i),label:entities[i].displayName}));
  const edges = links.map(([a,b],i) => ({id:"link"+i,from:key(a),to:key(b)}));
  const messages = steps.map((label,i) => ({id:"m"+i,from:key(flow[i]),to:key(flow[i+1]),label}));
  return {pageId,title,purpose:"Trace " + title,regions:domains,entities,diagrams:[
    {id:"arch",type:"architecture",name:"Dependencies",semantic:{version:1,title,domains,groups,nodes,edges},
      elementMap:{nodes:bindings(nodes),groups:Object.fromEntries(groups.map(g=>[g.id,{regionKey:g.domain}])),
        edges:Object.fromEntries(edges.map(e=>[e.id,{observed:true}]))}},
    {id:"flow",type:"workflow",name:"Module flow",semantic:{version:1,title,
      nodes:participants.map((p,i)=>({...p,type:["start","process","process","end"][i]})),edges:messages},
      elementMap:{nodes:bindings(participants)}},
    {id:"seq",type:"sequence",name:"Call order",semantic:{version:1,title,participants,messages:[
      ...messages,{id:"reply",from:key(flow[3]),to:key(flow[2]),kind:"return",label:"Return result"}],
      fragments:[{kind:"opt",label:"First load",from:"m1",to:"m2"}]},elementMap:{participants:bindings(participants)}}
  ]};
}

async function verifySelfMap(render = CodeMapRender.renderDiagram, inspect = () => {}) {
  const docsPath = fs.mkdtempSync(path.join(os.tmpdir(),"map-self-"));
  const project = {id:"self",docsPath,codePaths:[repo]};
  const sourceRoots = [{rootId,absPath:repo}];
  let baseManifest = null, count = 0;
  try {
    for (const spec of pages) {
      const pageId = spec.folder ? Object.keys(baseManifest.pageRefs).find(id => baseManifest.pageRefs[id].scope?.paths[0]===spec.folder) : "root";
      assert.ok(pageId);
      const scope = {pageId,rootId,paths:[spec.folder || "."]};
      const result = await validate.validatePageCandidate(candidate(spec,pageId), {project,scope,baseManifest});
      assert.ok(result.ok,JSON.stringify(result.errors));
      assert.equal(result.page.entities.length,16);
      for (const diagram of result.page.diagrams) {
        for (const width of [1080,760,420]) for (const direction of ["auto","RIGHT","DOWN"]) {
          const out = await render(diagram,{width,height:720,direction});
          const context = [spec.title,diagram.type,width,direction].join(" ");
          assert.equal(out.issues.length,0,context+JSON.stringify(out.issues));
          assert.equal(out.sharedSegments.length,0,context+JSON.stringify(out.sharedSegments));
          if (direction!=="auto") assert.equal(out.resolvedDirection,direction);
          if (diagram.type==="sequence" && direction==="auto") assert.equal(out.resolvedDirection,width===420?"DOWN":"RIGHT");
          const errors = [];
          const doc = new DOMParser({errorHandler:(level,msg)=>errors.push(msg)}).parseFromString(out.svg,"image/svg+xml");
          assert.deepEqual(errors,[],context);
          assert.equal(doc.documentElement.localName,"svg");
          assert.equal(doc.getElementsByTagName("svg").length,1);
          assert.ok(!/NaN|undefined|Infinity/.test(out.svg));
          for (const [id,ref] of Object.entries(diagram.elementMap.nodes || diagram.elementMap.participants)) {
            assert.ok(out.svg.includes('data-entity-id="'+ref.entityId+'"'),context);
            assert.equal(out.boxes[id].entityId,ref.entityId);
          }
          inspect(out,context);
          count++;
        }
      }
      const published = await store.publishVersion(project,{sourceRoots,baseVersionId:baseManifest?.versionId || null,page:result.page});
      baseManifest = store.readManifest(project,published.versionId);
    }
    assert.equal(Object.values(baseManifest.pageRefs).filter(p=>p.state==="ready").length,3);
    return count;
  } finally { fs.rmSync(docsPath,{recursive:true,force:true}); }
}
module.exports = { verifySelfMap };
if (require.main===module) require("node:test")("real three-page PenEcho map passes all 81 geometry and XML checks",async()=>{
  assert.equal(await verifySelfMap(),81);
});
