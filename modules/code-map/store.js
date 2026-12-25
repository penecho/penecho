"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {createHash,randomBytes,randomUUID} = require("node:crypto");
const {validateTree,safeContent,verifyPageFiles} = require("./validate.js");
const graphDb = require("./graph-db.js");
const hash = data => createHash("sha256").update(data).digest("hex");
const now = () => new Date().toISOString();

function location(project,...parts) {
  let file = path.resolve(project.docsPath);
  for (const part of [".penecho","code-map",...parts]) {
    if (!/^[\w.-]+$/.test(part) || part==="." || part==="..") throw new Error("Invalid map path");
    file = path.join(file,part);
    if (fs.lstatSync(file,{throwIfNoEntry:false})?.isSymbolicLink()) throw new Error("Map symlink refused");
  }
  return file;
}
function read(file,fallback=null) {
  try { return JSON.parse(fs.readFileSync(file,"utf8")); }
  catch (error) { if (error.code==="ENOENT") return fallback; throw error; }
}
function write(file,data,immutable=false) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const tmp = file+"."+randomUUID();
  try {
    fs.writeFileSync(tmp,data,{flag:"wx"});
    if (immutable) fs.linkSync(tmp,file);
    else fs.renameSync(tmp,file);
  } finally { fs.rmSync(tmp,{force:true}); }
}
function readIndex(project) {
  return read(location(project,"index.json"));
}
function saveIndex(project,index) {
  write(location(project,"index.json"),JSON.stringify(index));
}
function readManifest(project,versionId) {
  const id = !versionId || versionId==="latest" ? readIndex(project)?.currentVersionId : versionId;
  return id ? read(location(project,"versions",id,"manifest.json")) : null;
}
// One atomic update per page. Read and merge synchronously so distinct jobs
// completing together cannot replace each other's diagrams.
function readDetails(project,pageId,page) {
  const diagrams = read(location(project,"details",pageId+".json"),[]);
  return page ? diagrams.filter(d=>page.entities.some(e=>e.id===d.entityId)) : diagrams;
}
function saveDetail(project,pageId,diagram) {
  const others = readDetails(project,pageId).filter(d=>d.id!==diagram.id);
  write(location(project,"details",pageId+".json"),JSON.stringify([...others,diagram]));
}
function readOverrides(project) {
  return read(location(project,"overrides.json"),{schemaVersion:1,entities:{}});
}
function saveOverrides(project,patch) {
  const overrides = readOverrides(project), registry = readManifest(project)?.entityRegistry || {};
  const changes = Array.isArray(patch) ? Object.fromEntries(patch.map(({entityId,to})=>[entityId,to])) : patch.entities || patch;
  for (const [id,value] of Object.entries(changes)) {
    if (!Object.hasOwn(registry,id)) throw new Error("Unknown entity: "+id);
    if (value===null) { delete overrides.entities[id]; continue; }
    const displayName = typeof value==="string" ? value : value.displayName;
    if (typeof displayName!=="string" || !displayName.trim() || displayName.length>100) throw new Error("Invalid display name");
    const note = value.note || "";
    safeContent({displayName,note});
    overrides.entities[id] = {displayName:displayName.trim(),note,updatedAt:now()};
  }
  write(location(project,"overrides.json"),JSON.stringify(overrides));
  return overrides;
}
function blob(project,ref) {
  if (!ref?.blobHash) return null;
  const digest = ref.blobHash.slice(7);
  const data = fs.readFileSync(location(project,"blobs","pages",digest+".json"));
  if (hash(data)!==digest) throw new Error("Corrupt map page");
  return JSON.parse(data);
}
function readPage(project,versionId,pageId="root") {
  const manifest = readManifest(project,versionId);
  const page = blob(project,manifest?.pageRefs[pageId]);
  if (!page) return null;
  const overrides = manifest.versionId===readIndex(project)?.currentVersionId ? readOverrides(project).entities : {};
  const names = new Map();
  for (const e of page.entities) {
    e.displayName = overrides[e.id]?.displayName || manifest.entityRegistry[e.id].displayName;
    names.set(e.id,e.displayName);
  }
  for (const stub of page.childStubs) stub.title = names.get(stub.entityId);
  for (const d of page.diagrams) {
    const bindings = d.elementMap.nodes || d.elementMap.participants;
    for (const n of d.semantic.nodes || d.semantic.participants) {
      const ref = bindings[n.id];
      // v2 flow start/end nodes have no module. Flow steps keep their own label.
      if (!ref) continue;
      const child = manifest.pageRefs[ref.drillPageId];
      if (ref.keepLabel) n.subtitle = names.get(ref.entityId);
      else n.label = names.get(ref.entityId);
      if (child) {
        ref.drillReady = child.state==="ready";
        ref.entityCount = child.entityCount;
      }
    }
  }
  return page;
}

function updateRegistry(registry,page,refs) {
  const successors = new Map();
  for (const e of page.entities) {
    for (const id of e.formerIds) {
      if (!successors.has(id)) successors.set(id,[]);
      successors.get(id).push(e.id);
    }
    registry[e.id] = {...e,primaryParentPageId:page.pageId,status:"active",splitInto:[],mergedInto:null};
  }
  const active = new Set(page.entities.map(e=>e.id));
  for (const item of Object.values(registry)) {
    if (item.status!=="active") continue;
    if (!refs[item.primaryParentPageId] || (item.primaryParentPageId===page.pageId && !active.has(item.id))) {
      const ids = successors.get(item.id) || [];
      item.status = ids.length>1?"split":ids.length?"merged":"retired";
      item.splitInto = ids.length>1?ids:[];
      item.mergedInto = ids.length===1?ids[0]:null;
    }
  }
}

function pageReferences(page,refs,blobHash) {
  const {pageId,parentPageId,parentEntityId,depth,title,scope,sourceFingerprint} = page;
  // A page with sourceBasis is checked against its cited files, not a tree fingerprint.
  refs[pageId] = {blobHash,parentPageId,parentEntityId,depth,title,scope,...(page.sourceBasis ? {freshness:"basis"} : {sourceFingerprint}),state:"ready",
    entityCount:page.entities.length,diagramCount:page.diagrams.length};
  const children = new Set(page.childStubs.map(s=>s.pageId));
  function detach(id) {
    delete refs[id];
    for (const [key,ref] of Object.entries(refs)) if (ref.parentPageId===id) detach(key);
  }
  for (const [id,ref] of Object.entries(refs)) {
    if (ref.parentPageId===pageId && !children.has(id)) detach(id);
  }
  for (const stub of page.childStubs) {
    const previous = refs[stub.pageId];
    if (previous && previous.parentPageId!==pageId) throw new Error("Conflicting child page");
    if (previous && previous.parentEntityId!==stub.entityId) {
      const canReparent = (previous.state==="ready" || Boolean(previous.blobHash)) && page.entities.some(e=>e.id===stub.entityId);
      if (!canReparent) throw new Error("Conflicting child page");
    }
    const scopeChanged = previous && (previous.scope.rootId!==stub.scope.rootId || JSON.stringify(previous.scope.paths)!==JSON.stringify(stub.scope.paths));
    const wasReady = Boolean(previous && (previous.state==="ready" || previous.blobHash));
    if (scopeChanged && !wasReady) detach(stub.pageId);
    const kept = refs[stub.pageId];
    const preserveReady = Boolean(kept && (kept.state==="ready" || kept.blobHash));
    refs[stub.pageId] = {blobHash:null,state:"stub",entityCount:0,diagramCount:0,sourceFingerprint:null,...kept,
      parentPageId:pageId,parentEntityId:stub.entityId,title:stub.title,depth:depth+1,
      scope:preserveReady ? kept.scope : stub.scope,
      fileCountEstimate:stub.fileCountEstimate ?? kept?.fileCountEstimate ?? null};
  }
  validateTree(refs);
  return refs;
}
function indexFiles(project,refs,page) {
  const files = {};
  for (const [id,ref] of Object.entries(refs)) {
    if (!ref.blobHash) continue;
    const source = id===page.pageId ? page : blob(project,ref);
    for (const ev of source.relatedFiles) {
      const {rootId,path} = ev;
      const row = files[rootId+":"+path] ||= {rootId,path,entityIds:[],pageIds:[],symbols:[],inboundRefCount:null,isEntry:false};
      row.pageIds.push(id);
      row.entityIds = [...new Set([...row.entityIds,...ev.entityIds])];
      row.symbols = [...new Set([...row.symbols,...ev.symbols])];
      if (ev.inboundRefCount!=null) row.inboundRefCount = Math.max(row.inboundRefCount || 0,ev.inboundRefCount);
      row.isEntry ||= ev.isEntry;
    }
  }
  return files;
}

// verifyBasis(page,{signal}) is optional and runs after layout, right before the
// final version fence. It may throw, or return false for a stale conflict.
async function publishVersion(project,{baseVersionId=null,sourceRoots=[],page:input,expectedFingerprint,readFingerprint,signal,verifyBasis}) {
  const page = structuredClone(input);
  const conflict = () => {
    throw Object.assign(new Error("Source files changed while generating. Retry to refresh."),{state:"stale_conflict",code:"STALE_CONFLICT",status:409});
  };
  function fence() {
    signal?.throwIfAborted();
    const index = readIndex(project);
    if ((index?.currentVersionId ?? null)!==baseVersionId) conflict();
    return index;
  }
  fence();
  const checkedWidths = [1080,420];
  for (const diagram of page.diagrams) for (const width of checkedWidths) {
    const out = await require("./render.js").renderDiagram(diagram,{width,direction:"auto",regions:page.regions});
    if (out.issues.length || out.sharedSegments.length) {
      throw Object.assign(new Error("Diagram failed layout checks: "+diagram.id),{
        code:"LAYOUT_FAILED",diagramId:diagram.id,width,issues:out.issues,sharedSegments:out.sharedSegments});
    }
  }
  page.validation = {passed:true,layoutIssues:[],sharedEdgeSegments:0,checkedWidths};
  if (page.sourceBasis!=null) {
    const basis = page.sourceBasis;
    if (!basis || typeof basis!=="object" || !basis.files || typeof basis.files!=="object" ||
      (basis.verification!=null && !["verified","unknown"].includes(basis.verification))) throw new Error("Invalid source basis");
    page.sourceFingerprint = null;
  } else {
    // The generator owns workspace scans. A callback can rescan after layout.
    const actual = readFingerprint ? await readFingerprint(project,page.scope)
      : sourceRoots.find(r=>r.rootId===page.scope.rootId)?.treeFingerprint ?? page.sourceFingerprint;
    if (expectedFingerprint!=null && (actual!==expectedFingerprint ||
        (page.sourceFingerprint!=null && page.sourceFingerprint!==expectedFingerprint))) conflict();
    page.sourceFingerprint ||= actual || null;
  }
  if (verifyBasis && await verifyBasis(page,{signal})===false) conflict();
  // No awaits between the final optimistic fence and atomic index replacement.
  const index = fence() || {schemaVersion:1,projectId:project.id,rootPageId:"root",stalePages:{},pinnedVersions:{}};
  verifyPageFiles(project,page,sourceRoots);
  const base = baseVersionId && readManifest(project,baseVersionId);
  if (baseVersionId && !base) throw new Error("Missing base manifest");
  const data = JSON.stringify(page), digest = hash(data);
  const pageRefs = pageReferences(page,base?.pageRefs || {},"sha256:"+digest);
  const entityRegistry = base?.entityRegistry || {};
  updateRegistry(entityRegistry,page,pageRefs);
  const createdAt = now(), versionId = "v_"+createdAt.replace(/[-:.]/g,"")+"_"+randomBytes(4).toString("hex");
  const manifest = {schemaVersion:1,versionId,parentVersionId:baseVersionId,createdAt,
    sourceRoots:sourceRoots.map(({absPath,...root})=>root),rootPageId:"root",pageRefs,entityRegistry,
    fileIndex:indexFiles(project,pageRefs,page)};
  const file = location(project,"blobs","pages",digest+".json");
  if (!fs.existsSync(file)) write(file,data,true);
  else if (hash(fs.readFileSync(file))!==digest) throw new Error("Corrupt map page");
  write(location(project,"versions",versionId,"manifest.json"),JSON.stringify(manifest),true);
  for (const id of Object.keys(index.stalePages)) if (id===page.pageId || !pageRefs[id]) delete index.stalePages[id];
  Object.assign(index,{sourceRoots,currentVersionId:versionId,lastCheckedAt:createdAt});
  saveIndex(project,index);
  try {
    graphDb.syncManifestVersion(project,{index,manifest,updatedPage:page,sourceRoots,readPageFn:readPage});
    graphDb.invalidateSnapshot(project);
  } catch { /* SQLite projection failure must never block immutable page publication. */ }
  return {versionId,index,manifest,page};
}

function pin(project,id,refKey,add) {
  const index = readIndex(project);
  if (!index || !readManifest(project,id) || !id || id==="latest" || typeof refKey!=="string" || !refKey) throw new Error("Invalid version reference");
  const refs = new Set(index.pinnedVersions[id] || []);
  if (add) refs.add(refKey);
  else refs.delete(refKey);
  if (refs.size) index.pinnedVersions[id] = [...refs];
  else delete index.pinnedVersions[id];
  saveIndex(project,index);
  return index;
}
function pruneUnpinned(project,keepLast=10) {
  const index = readIndex(project);
  if (!index) return [];
  if (!Number.isSafeInteger(keepLast) || keepLast<0) throw new Error("Invalid retention");
  const retained = new Set(), removed = [];
  let id = index.currentVersionId;
  for (let i=0;id && i<Math.max(1,keepLast);i++) {
    retained.add(id);
    id = readManifest(project,id)?.parentVersionId;
  }
  const blobs = new Set();
  for (const version of fs.readdirSync(location(project,"versions"))) {
    if (!/^v_[\w-]+$/.test(version)) continue;
    if (!retained.has(version) && !index.pinnedVersions[version]?.length) {
      fs.rmSync(location(project,"versions",version),{recursive:true});
      removed.push(version);
    } else {
      for (const ref of Object.values(readManifest(project,version).pageRefs)) if (ref.blobHash) blobs.add(ref.blobHash.slice(7)+".json");
    }
  }
  for (const file of fs.readdirSync(location(project,"blobs","pages"))) {
    if (/^[a-f0-9]{64}\.json$/.test(file) && !blobs.has(file)) fs.unlinkSync(location(project,"blobs","pages",file));
  }
  return removed;
}
module.exports = {readDetails,saveDetail,readIndex,readManifest,readPage,publishVersion,readOverrides,saveOverrides,pruneUnpinned,
  pinVersion:(project,id,ref)=>pin(project,id,ref,true),unpinVersion:(project,id,ref)=>pin(project,id,ref,false)};
