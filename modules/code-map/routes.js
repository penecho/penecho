"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {failure} = require("../projects/store.js");
const {store,rank} = require("./core.js");
const {createGenerator} = require("./generator.js");
const {readableRoots} = require("./scanner.js");
const {listRoots,changedCited} = require("./roots.js");
const stale = require("./stale.js");
const {renderBoard,LEVELS,CHARTS} = require("./board.js");
const graphDb = require("./graph-db.js");
const {structureArea} = require("./structure-part.js");

const missing = ()=>failure("NOT_FOUND","Code map resource not found.",404);
const invalid = ()=>failure("INVALID_REQUEST","Invalid code map request.",400);
const metadata = ({id,type,name,question,entityId,stale})=>({id,type,name,question,...(entityId && {entityId,stale})});
const BOARD = {id:"board",type:"board",name:"Layers"};
// The grouped picture: the page's stored Structure diagram, each area a frame and
// each link an arrow with its own words.
const structureOf = page=>page?.diagrams.find(d=>d.type==="architecture") || null;
// What a module does, short enough for its box: its own subtitle, else the first
// sentence of its role, kept to its opening clause (up to a comma or an 'and') when that sentence is long.
// Whole words only; the full role stays one click away.
const ROLE_SHORT = 64, ROLE_CLAUSE_MIN = 20, ROLE_MAX = 160;
// Roles widen the boxes. A narrower picture area would shrink them past reading, so it shows names only.
const ROLES_FROM_WIDTH = 1000;
function shortRole(entity) {
  const own = String(entity?.subtitle || "").trim();
  if (own) return own.length<=ROLE_MAX ? own : "";
  const role = String(entity?.responsibility || "").trim();
  const first = (role.match(/^.*?[.!?。！？](?=\s|$)/) || [role])[0];
  if (first.length<=ROLE_SHORT) return first;
  for (const m of first.matchAll(/,| and /g)) {
    if (m.index>ROLE_SHORT) break;
    if (m.index>=ROLE_CLAUSE_MIN) return first.slice(0,m.index);
  }
  return first.length<=ROLE_MAX ? first : "";
}
function withRoles(diagram,page) {
  const roles = new Map(page.entities.map(e=>[e.id,shortRole(e)]));
  const nodes = diagram.elementMap?.nodes || {};
  return {...diagram,semantic:{...diagram.semantic,nodes:diagram.semantic.nodes.map(n=>{
    const role = !n.subtitle && roles.get(nodes[n.id]?.entityId);
    return role ? {...n,subtitle:role} : n;
  })}};
}
// Modules other parts write in parallel (views, live). A missing one answers 404
// over HTTP and is simply left out of the board.
function optional(name) {
  let file;
  try { file = require.resolve(name); }
  catch (error) { if (error.code==="MODULE_NOT_FOUND") return null; throw error; }
  return require(file);
}
function snapshot(project,query) {
  const version = query.get("version") || "latest";
  if (!/^[\w-]+$/.test(version)) throw invalid();
  const index = store.readIndex(project), manifest = store.readManifest(project,version);
  if (!manifest || !index) throw missing();
  const {versionId,rootPageId} = manifest, {currentVersionId} = index;
  const isHistorical = currentVersionId!==versionId;
  const overrides = isHistorical?{}:store.readOverrides(project).entities;
  const name = id=>overrides[id]?.displayName || manifest.entityRegistry[id]?.displayName;
  const title = ref=>name(ref.parentEntityId) || ref.title;
  const isStale = id=>!isHistorical && !!index.stalePages[id];
  return {manifest,rootPageId,isStale,name,title,version:{versionId,currentVersionId,isHistorical}};
}
function tree(project,state) {
  const {manifest,rootPageId,isStale,name,title,version} = state;
  let moduleChanges = {};
  if (!version.isHistorical) {
    try { moduleChanges = graphDb.getModuleChanges(project,{storeMod:store}); } catch {}
  }
  const entities = new Map();
  for (const e of Object.values(manifest.entityRegistry)) {
    if (e.status!=="active") continue;
    if (!entities.has(e.primaryParentPageId)) entities.set(e.primaryParentPageId,[]);
    const mc = moduleChanges[e.id];
    entities.get(e.primaryParentPageId).push({
      id:e.id,
      displayName:name(e.id),
      childPageId:e.childPageId,
      ...(mc?.codeChanged ? {codeChanged:true} : {}),
      ...(mc?.subMapChanged ? {subMapChanged:true} : {}),
      ...(mc?.changedFiles?.length ? {changedFiles:mc.changedFiles} : {})
    });
  }
  const nodes = Object.entries(manifest.pageRefs).map(([pageId,r])=>({
    pageId,parentPageId:r.parentPageId,parentEntityId:r.parentEntityId,depth:r.depth,title:title(r),state:r.state,
    entityCount:r.entityCount,diagramCount:r.diagramCount,stale:isStale(pageId),fileCountEstimate:r.fileCountEstimate ?? null,
    entities:entities.get(pageId) || []
  }));
  return {...version,rootPageId,nodes,moduleChanges};
}
function renderCacheDir(project) {
  // Map reads already check the store ancestors. Never follow cache links
  // into another project or a source directory.
  const cache = path.join(project.docsPath,".penecho","code-map","cache");
  const dir = path.join(cache,"render");
  for (const folder of [cache,dir]) {
    const stat = fs.lstatSync(folder,{throwIfNoEntry:false});
    if (stat && !stat.isDirectory()) return undefined;
  }
  return dir;
}
// The board's view and live overlays. Both are optional: a missing module or an
// unknown view leaves the board plain.
function overlays(project,state,pageId,query,service) {
  const viewId = query.get("view"), live = query.get("live")==="1";
  let view = null, liveState = null;
  if (viewId) {
    if (!/^[\w.-]{1,160}$/.test(viewId)) throw invalid();
    view = optional("./views.js")?.resolve?.(project,state.manifest,viewId,pageId) || null;
  }
  if (live && !state.version.isHistorical) liveState = optional("./live.js")?.state?.(service,project,pageId) || null;
  return {view,live:liveState};
}
async function readPage(project,state,pageId,query,renderOnly,jobs,service) {
  const {manifest,version,title,isStale} = state;
  const refs = manifest.pageRefs;
  if (!Object.hasOwn(refs,pageId)) throw missing();
  const ref = refs[pageId], breadcrumb = [];
  for (let id=pageId;id;id=refs[id].parentPageId) breadcrumb.unshift({pageId:id,title:title(refs[id])});
  const activeJob = version.isHistorical?null:jobs.active(project).find(j=>j.pageId===pageId || j.mode==="sync") || null;
  const page = store.readPage(project,version.versionId,pageId);
  let moduleChanges = {};
  if (!version.isHistorical) {
    try { moduleChanges = graphDb.getModuleChanges(project,{storeMod:store}); } catch {}
  }
  const details = page && !version.isHistorical ? store.readDetails(project,pageId,page) : [];
  const enrichedEntities = (page?.entities || []).map(e=>{
    const mc = moduleChanges[e.id];
    return mc ? {...e,codeChanged:Boolean(mc.codeChanged),subMapChanged:Boolean(mc.subMapChanged),changedFiles:mc.changedFiles || []} : e;
  });
  const info = {pageId,parentPageId:ref.parentPageId,breadcrumb,title:ref.state==="stub"?title(ref):page.title,
    purpose:page?.purpose || "",depth:ref.depth,state:ref.state,regions:page?.regions || [],entities:enrichedEntities,
    moduleDiagrams:details.map(metadata),structureId:structureOf(page)?.id || null,
    childStubs:page?.childStubs || [],uncertainties:page?.uncertainties || [],
    // The board is the page's structure picture; the stored Structure diagram is no longer offered.
    diagrams:page ? [BOARD,...page.diagrams.filter(d=>d.type!=="architecture").map(metadata)] : []};
  const result = {...version,stale:isStale(pageId),moduleChanges,page:info,activeDiagram:null,files:[],activeJob};
  if (!page && !renderOnly) return result;
  let id = query.get(renderOnly?"diagramId":"diagram") || (page ? "board" : null);
  // "structure" asks for the grouped picture; a page without one shows its board.
  if (id==="structure" && page && !page.diagrams.some(d=>d.id===id)) id = structureOf(page)?.id || "board";
  if (id==="board" && page) {
    const level = query.get("level") || "modules";
    const width = Number(query.get("width") || 1080);
    // "board" (stacked layers) or "swimlane" (one path as stage columns across layer lanes).
    const chart = query.get("chart") || "board";
    if (!LEVELS.includes(level) || !CHARTS.includes(chart) || !Number.isFinite(width) || width<=0 || width>32768) throw invalid();
    const {view,live} = overlays(project,state,pageId,query,service);
    // Renamed modules show their new names, as the stored diagrams do.
    const named = {...page,entities:page.entities.map(e=>({...e,displayName:state.name(e.id) || e.displayName}))};
    const files = rank.rankPageFiles(page,{entityId:query.get("entity"),sort:query.get("sort") || "rank"});
    const board = renderBoard(named,{width,level,chart,language:query.get("lang")==="zh"?"zh":"en",
      files:level==="files" || chart==="swimlane" ? rank.rankPageFiles(page) : undefined,view,live,pageBlobHash:ref.blobHash,cacheDir:renderCacheDir(project)});
    if (renderOnly) return {...board,cacheHit:false};
    result.activeDiagram = {...BOARD,question:"",...board,chart:board.chart || chart,...(board.stages && {stages:board.stages}),
      ...(view && {viewId:query.get("view"),steps:view.steps}),...(live && {live:true}),
      requestedDirection:"auto",resolvedDirection:"DOWN",issues:[],sharedSegments:[]};
    result.files = files;
    return result;
  }
  let diagram = id ? page?.diagrams.find(d=>d.id===id) || details.find(d=>d.id===id) : page?.diagrams[0];
  if (diagram?.entityId) {
    const files = page.evidence.filter(f=>f.entityIds.includes(diagram.entityId));
    const keys = new Set(files.map(f=>f.rootId+":"+f.path));
    const hashes = diagram.basis.files;
    diagram.stale = keys.size!==Object.keys(hashes).length || [...keys].some(k=>!Object.hasOwn(hashes,k)) ||
      (await changedCited(await listRoots(project),diagram.basis)).length>0;
    diagram.question = page.entities.find(e=>e.id===diagram.entityId).displayName+" · "+diagram.name;
  }
  if (!diagram) throw missing();
  const direction = query.get("direction") || "auto", sort = query.get("sort") || "rank";
  const width = Number(query.get("width") || 1080), height = Number(query.get("height") || 720);
  if (!["auto","RIGHT","DOWN"].includes(direction) || !["rank","inbound","links"].includes(sort) ||
    ![width,height].every(n=>Number.isFinite(n) && n>0 && n<=32768)) throw invalid();
  // Subsystems chosen: only their modules, the links among them and across them are drawn.
  const areas = [...new Set(query.getAll("area").flatMap(v=>String(v).split(",")).map(v=>v.trim()).filter(Boolean))];
  if (areas.length>64 || areas.some(id=>!/^[\w.-]{1,120}$/.test(id))) throw invalid();
  if (areas.length && diagram.type==="architecture" && !diagram.entityId) diagram = structureArea(diagram,areas) || diagram;
  if (diagram.type==="architecture" && !diagram.entityId && width>=ROLES_FROM_WIDTH) diagram = withRoles(diagram,page);
  const out = await require("./render.js").renderDiagram(diagram,{width,height,direction,pageBlobHash:ref.blobHash,cacheDir:renderCacheDir(project),
    regions:page?.regions,language:query.get("lang")==="zh"?"zh":"en"});
  const {resolvedDirection,mode,svg,boxes,elementMap,cacheHit,issues,sharedSegments} = out;
  const rendered = {id:diagram.id,resolvedDirection,mode,width:out.width,height:out.height,svg,boxes,elementMap};
  if (renderOnly) return {...rendered,cacheHit};
  result.activeDiagram = {...metadata(diagram),...rendered,requestedDirection:direction,issues,sharedSegments};
  result.files = rank.rankPageFiles(page,{entityId:query.get("entity") || diagram.entityId,sort});
  return result;
}

function createCodeMapRoutes({service,send,readJson,isThisComputer=()=>true,spawnFn}) {
  const {eventBus} = service;
  const tracker = stale.createTracker(eventBus);
  const jobs = createGenerator({service,spawnFn,watch:project=>tracker.watch(project)});
  async function handle(req,res,project,parts,url) {
    if (!isThisComputer(req) || project.readOnly || project.hosted || req.readOnly || service.hosted ||
      (service.runtimeBusy && !service.releaseRuntime)) throw failure("LOCAL_ONLY","Code maps require local write access.",403);
    const codePaths = project.myCanvases || project.quickLines || !project.codePaths?.length ? [] : await readableRoots(project);
    if (!codePaths.length) {
      tracker.forget(project);
      throw failure("NO_CODE","Link a readable source code folder first.",409);
    }
    const [action,id,verb] = parts, {method} = req, query = url.searchParams;
    const ok = data=>send(res,200,data);
    if ((action==="impact" && method==="GET" && parts.length===1) || ["markup","views","live"].includes(action)) {
      let file;
      try { file = require.resolve("./"+action+".js"); }
      catch (error) { if (error.code==="MODULE_NOT_FOUND") throw missing(); throw error; }
      return require(file).handleHttp(req,res,project,parts.slice(1),url,{service,send,readJson,eventBus});
    }
    if (method==="GET" && !parts.length) {
      // Metadata only: the roots' names and Git state, the map index and its recorded checks. No folder is listed.
      const linked = {...project,codePaths};
      const roots = await listRoots(linked);
      tracker.watch(linked);
      const index = store.readIndex(project);
      const stalePages = index?.stalePages || {};
      const activeJobs = jobs.active(project);
      const state = activeJobs.length?"generating":index?"ready":["failed","stale_conflict"].includes(jobs.latest(project))?"error":"empty";
      // structure: this server draws a page's grouped picture when asked for diagram=structure.
      return ok({eligible:true,state,currentVersionId:index?.currentVersionId || null,rootPageId:"root",structure:true,
        sourceRoots:roots.map(({rootId,label,isGit,branch})=>({rootId,label,isGit,branch})),stalePages,activeJobs,
        freshnessByPage:stale.freshness(project,{index})});
    }
    if (method==="GET" && action==="tree" && parts.length===1) return ok(tree(project,snapshot(project,query)));
    if (method==="GET" && action==="graph" && parts.length===1) {
      return ok(graphDb.readGraphSummary(project,{mapId:query.get("pageId") || null,storeMod:store}) || {layers:[],maps:[],modules:[],files:[],relations:[],flows:[],flowSteps:[]});
    }
    if (method==="GET" && ((action==="pages" && parts.length===2) || (action==="render" && parts.length===1))) {
      return ok(await readPage(project,snapshot(project,query),id || query.get("pageId"),query,action==="render",jobs,service));
    }
    if (action==="jobs" && id) {
      if (method==="GET" && parts.length===2) return ok(jobs.get(project,id));
      if (method==="POST" && verb==="cancel" && parts.length===3) return ok(jobs.cancel(project,id));
    }
    if (method==="POST" && parts.length===1 && ["generate","check-stale"].includes(action)) {
      const body = await readJson(req,16384) || {};
      if (action==="generate") return send(res,202,{job:await jobs.start(project,body)});
      const {pageIds} = body;
      if (pageIds!==undefined && (!Array.isArray(pageIds) || pageIds.length>200 || pageIds.some(id=>typeof id!=="string"))) throw invalid();
      // Re-read only the files the chosen pages recorded.
      const linked = {...project,codePaths};
      tracker.watch(linked);
      const {checkedAt,stalePages,changedFiles,freshnessByPage,moduleChanges} = await stale.checkPages(linked,{pageIds,eventBus});
      return ok({checkedAt,stalePages,changedFilesCount:changedFiles.length,freshnessByPage,moduleChanges:moduleChanges || {}});
    }
    throw missing();
  }
  return {handle,close(){tracker.close(); jobs.close();}};
}
module.exports = {createCodeMapRoutes,shortRole,withRoles};
