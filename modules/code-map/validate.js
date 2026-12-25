"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {randomBytes} = require("node:crypto");
const {rankPageFiles,excluded,tiers} = require("./rank.js");
const {ignored} = require("./scanner.js");
const {validateArchitecture,COLORS} = require("../../packages/diagrams/architecture/schema.js");
const {validateWorkflow} = require("../../packages/diagrams/workflow/schema.js");
const {validateSequence} = require("../../packages/diagrams/sequence/schema.js");
const {LAYERS,SUBLAYERS,sublayerParent} = require("./layers.js");
const schemas = {architecture:validateArchitecture,workflow:validateWorkflow,sequence:validateSequence};

function check(ok,message) {
  if (!ok) throw new Error(message);
}
function text(value,name,max=1000) {
  check(typeof value==="string" && value.trim() && value.length<=max,"Invalid "+name);
  return value.trim();
}
function key(value) {
  check(typeof value==="string" && /^[a-zA-Z][\w-]{0,127}$/.test(value) && !Object.hasOwn(Object.prototype,value),"Invalid key: "+value);
  return value;
}
function unique(set,id) {
  key(id);
  check(!set.has(id),"Duplicate key: "+id);
  set.add(id);
  return id;
}
function safeContent(value,field="$") {
  if (typeof value==="string") {
    // Keep technical prose verbatim. Escape it at the rendering boundary.
    check(!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value),"Control character at "+field);
    check(!/<\/?script\b[^>]*>/i.test(value),"Script tag at "+field);
  } else if (value && typeof value==="object") {
    for (const [k,v] of Object.entries(value)) {
      const child = Array.isArray(value) ? field+"["+k+"]" : field+"."+k;
      check(!/^(x|y|width|height|points|svg|html|shell|commands?|__proto__|constructor|prototype)$/i.test(k),"Forbidden field: "+child);
      safeContent(v,child);
    }
  }
}

function extract(input) {
  if (typeof input!=="string") return structuredClone(input);
  const blocks = [...input.matchAll(/<!--\s*code-map-json\s*-->([\s\S]*?)<!--\s*\/code-map-json\s*-->|```json\s+([\s\S]*?)```/gi)];
  check(blocks.length===1,"Expected one code-map-json block");
  const [,marked,fenced] = blocks[0];
  const inner = marked?.trim().match(/^```json\s+([\s\S]*?)```$/i);
  const raw = inner?.[1] ?? marked ?? fenced;
  const value = JSON.parse(raw);
  // JSON.parse validates grammar but silently collapses duplicate members.
  const stack = [];
  for (const [token] of raw.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/g)) {
    if (token==="{") stack.push(new Set());
    else if (token==="}") stack.pop();
    else if (token.endsWith(":")) {
      const name = JSON.parse(token.slice(0,-1));
      check(!stack.at(-1).has(name),"Duplicate JSON member: "+name);
      stack.at(-1).add(name);
    }
  }
  return value;
}
const under = (file,dir) => dir==="." || file===dir || file.startsWith(dir+"/");
// version 2 (agent contract pages): scope paths may be files or folders, and
// scanner.ignored also refuses secrets, binaries and tool folders.
function fileChecker(project,scope,sources,version=1) {
  const v2 = version===2;
  const unsafe = file => excluded(file) || (v2 && ignored(file));
  const roots = project.codePaths.map(p=>fs.realpathSync(p));
  const allowed = new Map();
  for (const [i,source] of sources.entries()) {
    const root = fs.realpathSync(source.absPath || project.codePaths[i]);
    check(roots.includes(root),"Unknown source root");
    check(!allowed.has(source.rootId),"Duplicate rootId");
    allowed.set(key(source.rootId),root);
  }
  if (!allowed.size && roots.length===1) allowed.set(key(scope.rootId),roots[0]);
  return (rootId,raw,folder=false,parents=null)=>{
    const root = allowed.get(rootId);
    check(root && (!scope.rootId || scope.rootId===rootId),"Unknown rootId: "+rootId);
    const file = text(raw,"path",4096).replace(/\/$/,"");
    check((folder && file===".") || (!unsafe(file) && path.posix.normalize(file)===file),"Excluded or unsafe path: "+file);
    let full;
    try { full = fs.realpathSync(path.join(root,file)); }
    catch (error) { if (v2 && error.code==="ENOENT") throw new Error("No such file: "+file); throw error; }
    const real = path.relative(root,full).split(path.sep).join("/") || ".";
    check((folder && real===".") || !unsafe(real),"Path escapes source or is excluded: "+file);
    const stat = fs.statSync(full);
    check(folder ? stat.isDirectory() || (v2 && stat.isFile()) : stat.isFile(),"Invalid source type: "+file);
    if (parents) check(parents.some(dir=>under(file,dir) && under(real,dir)),"Outside scope: "+file);
    for (const glob of scope.excludeGlobs || []) {
      check(!path.matchesGlob(file,glob) && !path.matchesGlob(real,glob),"Excluded by scope: "+file);
    }
    return folder ? real : file;
  };
}
function verifyPageFiles(project,page,sourceRoots) {
  const verify = fileChecker(project,page.scope,sourceRoots,page.schemaVersion===2 ? 2 : 1);
  const parents = page.scope.paths.map(file=>file.replace(/\/$/,""));
  for (const ev of page.evidence) verify(ev.rootId,ev.path,false,parents);
  for (const input of page.inputs || []) verify(input.rootId,input.path,false,parents);
  for (const stub of page.childStubs) {
    for (const dir of stub.scope.paths) verify(stub.scope.rootId,dir,true,parents);
  }
}
function validateTree(refs) {
  for (const id of Object.keys(refs)) {
    const seen = new Set();
    for (let at=id;at;at=refs[at].parentPageId) {
      check(Object.hasOwn(refs,at) && !seen.has(at),"Missing or cyclic page parent: "+at);
      seen.add(at);
    }
  }
}

function bindDiagram(d,entities,regions,evidence,version=1) {
  check(Object.hasOwn(schemas,d.type),"Unknown diagram type");
  const semantic = schemas[d.type](d.semantic);
  const kind = semantic.nodes ? "nodes" : "participants";
  const elementMap = {};
  const byId = new Map([...entities.values()].map(e=>[e.id,e]));
  for (const category of Object.keys(d.elementMap || {})) {
    check([kind,"groups","edges","messages"].includes(category),"Invalid elementMap category");
    const items = semantic[category] || [];
    const ids = new Set(items.map((item,i)=>item.id || (category==="messages"?"message-":"e_")+i));
    const bindings = elementMap[category] = {};
    for (const [id,ref] of Object.entries(d.elementMap[category])) {
      check(ids.has(key(id)),"Unknown diagram element: "+id);
      const entity = ref.entityKey ? entities.get(ref.entityKey) : byId.get(ref.entityId);
      const regionId = ref.regionKey || ref.regionId || entity?.regionId;
      if (regionId) check(regions.has(regionId),"Unknown region: "+regionId);
      if (category===kind || ref.entityKey || ref.entityId) check(entity,"Unknown entity for "+id);
      const evidenceIds = new Set(ref.evidenceIds || entity?.evidenceIds || []);
      for (const file of ref.evidencePaths || []) {
        const matches = evidence.filter(ev=>ev.path===file && (!ref.rootId || ev.rootId===ref.rootId));
        check(matches.length,"Unknown evidence path: "+file);
        for (const ev of matches) evidenceIds.add(ev.id);
      }
      for (const ev of evidenceIds) check(evidence.some(e=>e.id===ev),"Unknown evidence: "+ev);
      if (ref.observed!=null) check(typeof ref.observed==="boolean","Invalid observed flag");
      // A flow step keeps its own label; the module name becomes its subtitle.
      const keepLabel = version===2 && ref.keepLabel!=null;
      if (keepLabel) check(ref.keepLabel===true && d.type==="workflow" && category==="nodes" && entity,"keepLabel is only allowed on bound workflow nodes");
      bindings[id] = {...(entity && {entityId:entity.id,drillPageId:entity.childPageId}),
        ...(regionId && {regionId}),...(ref.observed!=null && {observed:ref.observed}),...(keepLabel && {keepLabel:true}),evidenceIds:[...evidenceIds]};
    }
  }
  for (const node of semantic[kind]) {
    const ref = elementMap[kind]?.[node.id];
    if (version===2 && d.type==="workflow" && !ref && ["start","end"].includes(node.type)) continue;
    check(ref?.entityId,"Missing binding for "+node.id);
    if (ref.keepLabel) node.subtitle = byId.get(ref.entityId).displayName;
    else node.label = byId.get(ref.entityId).displayName;
  }
  return {id:d.id,type:d.type,name:text(d.name,"diagram name",160),question:d.question || "",semantic,elementMap};
}

// version:2 is used only by contract.validateAgentPage for compiled agent pages.
function validatePageCandidate(candidate,{project,baseManifest,scope={},idFactory,sourceRoots,version=1}={}) {
  const v2 = version===2;
  try {
    const input = extract(candidate);
    safeContent(input);
    const p = input.page || input;
    const refs = baseManifest?.pageRefs || {}, registry = baseManifest?.entityRegistry || {};
    validateTree(refs);
    const pageId = key(scope.pageId || p.pageId || "root");
    check(!p.pageId || p.pageId===pageId,"Wrong page");
    const previous = refs[pageId];
    const parentPageId = previous?.parentPageId || scope.parentPageId || null;
    check(pageId==="root" ? !parentPageId : !!refs[parentPageId],"Invalid page parent");
    check(!p.parentPageId || p.parentPageId===parentPageId,"Invalid parent reference");
    const roots = sourceRoots || scope.sourceRoots || project.sourceRoots || baseManifest?.sourceRoots || [];
    const rootId = scope.rootId || previous?.scope?.rootId || (roots.length===1 ? roots[0].rootId : null);
    const pageScope = {rootId,paths:scope.paths || previous?.scope?.paths || ["."],excludeGlobs:scope.excludeGlobs || []};
    const verify = fileChecker(project,pageScope,roots,version);
    if (parentPageId) {
      const boundary = previous?.scope;
      check(boundary && rootId===boundary.rootId,"Unknown child scope");
      const allowed = boundary.paths.map(dir=>dir.replace(/\/$/,""));
      check(pageScope.paths.every(file=>allowed.some(dir=>under(file.replace(/\/$/,""),dir))),"Cannot widen child scope");
      pageScope.excludeGlobs = [...new Set([...(boundary.excludeGlobs || []),...pageScope.excludeGlobs])];
    }
    const parentsByRoot = new Map();
    for (const id of rootId ? [rootId] : roots.map(r=>r.rootId)) {
      parentsByRoot.set(id,pageScope.paths.map(file=>verify(id,file,true)));
    }
    check(parentsByRoot.size && pageScope.paths.length,"Empty scope");
    check(Array.isArray(p.entities) && p.entities.length>=1 && p.entities.length<=20,"Expected 1–20 entities");
    check(Array.isArray(p.regions) && p.regions.length>=1 && p.regions.length<=8,"Expected 1–8 regions");
    check(Array.isArray(p.diagrams) && p.diagrams.length<=4 && p.diagrams.some(d=>d.type==="architecture"),"Expected architecture and at most four diagrams");
    const regionIds = new Set(), diagramIds = new Set(), draftKeys = new Set();
    const regions = p.regions.map(r=>{
      check(!r.color || COLORS.includes(r.color),"Unknown region color");
      return {id:unique(regionIds,r.key || r.id),label:text(r.label,"region label",80),color:r.color || "blue"};
    });
    const used = new Set([...Object.keys(registry),...Object.keys(refs),pageId]);
    function mint(prefix,bytes) {
      for (let i=0;i<64;i++) {
        const id = idFactory ? idFactory(prefix,bytes) : prefix+"_"+randomBytes(bytes).toString("hex");
        if (!used.has(id)) return unique(used,id);
      }
      throw new Error("ID allocation exhausted");
    }
    const evidence = [], childStubs = [], entities = new Map(), claimed = new Set(), former = new Set();
    const priorOnPage = Object.values(registry).filter(r=>r && (!r.status || r.status==="active") && r.primaryParentPageId===pageId);
    const explicitExisting = new Set(p.entities.map(e=>e.existingId).filter(Boolean));
    const explicitFormer = new Set(p.entities.flatMap(e=>e.formerIds || []));
    const priorFiles = new Map();
    for (const row of Object.values(baseManifest?.fileIndex || {})) {
      const fk = `${row.rootId}:${row.path}`;
      for (const eid of row.entityIds || []) {
        let s = priorFiles.get(eid);
        if (!s) { s = new Set(); priorFiles.set(eid,s); }
        s.add(fk);
      }
    }
    const normName = s=>String(s || "").trim().toLowerCase().replace(/\s+/g," ");
    const tryPreserveReadySubMap = (subPageId,entityId,displayName)=>{
      const subRef = subPageId && refs[subPageId];
      if (!subRef || subRef.parentPageId!==pageId || (subRef.state!=="ready" && !subRef.blobHash)) return null;
      const subRoot = subRef.scope?.rootId || rootId;
      const parents = parentsByRoot.get(subRoot);
      if (!parents || !Array.isArray(subRef.scope?.paths) || !subRef.scope.paths.length) return null;
      try {
        for (const dir of subRef.scope.paths) verify(subRoot,dir,true,parents);
      } catch { return null; }
      childStubs.push({
        pageId:subPageId,
        entityId,
        title:displayName,
        scope:subRef.scope,
        fileCountEstimate:subRef.fileCountEstimate ?? null
      });
      return subPageId;
    };
    for (const e of p.entities) {
      const draftKey = unique(draftKeys,e.draftKey || e.key);
      const regionId = e.regionKey || e.regionId;
      check(regionIds.has(regionId),"Unknown region: "+regionId);
      const displayName = text(e.displayName,"displayName",100);
      let old = e.existingId && Object.hasOwn(registry,e.existingId) ? registry[e.existingId] : null;
      check(!old || ((!old.status || old.status==="active") && (!old.primaryParentPageId || old.primaryParentPageId===pageId)),"Invalid existing entity");
      // When refreshing an agent page without explicit existingId, match stable reference modules by name/scope/files.
      if (!old && !e.existingId && v2 && priorOnPage.length) {
        const wantName = normName(displayName);
        const wantFiles = new Set((e.evidence || []).map(ev=>`${ev.rootId}:${ev.path}`));
        const wantScope = new Set((e.childScopePaths || []).map(x=>String(x).replace(/\/+$/,"")));
        let best = null, bestScore = 0;
        for (const cand of priorOnPage) {
          if (claimed.has(cand.id) || explicitExisting.has(cand.id) || explicitFormer.has(cand.id)) continue;
          let score = 0;
          if (normName(cand.displayName)===wantName) score += 100;
          const candScope = refs[cand.childPageId]?.scope?.paths || [];
          if (wantScope.size && candScope.some(cp=>wantScope.has(String(cp).replace(/\/+$/,"")))) score += 60;
          const cFiles = priorFiles.get(cand.id);
          if (cFiles?.size && wantFiles.size) {
            let shared = 0;
            for (const fk of wantFiles) if (cFiles.has(fk)) shared++;
            if (shared && shared/Math.max(1,Math.min(cFiles.size,wantFiles.size))>=0.5) score += shared*25;
          }
          if (score>bestScore) { best = cand; bestScore = score; }
        }
        if (best && bestScore>=25) old = best;
      }
      const id = unique(claimed,old?.id || mint("ent",4));
      const formerIds = new Set(old?.formerIds || []);
      for (const prior of e.formerIds || []) {
        if (formerIds.has(prior)) continue;
        const entry = registry[key(prior)];
        check(entry && entry.status==="active" && entry.primaryParentPageId===pageId,"Unknown former entity: "+prior);
        former.add(prior);
        formerIds.add(prior);
      }
      const evidenceIds = [];
      for (const ev of e.evidence || []) {
        const file = verify(ev.rootId,ev.path,false,parentsByRoot.get(ev.rootId));
        check(Object.hasOwn(tiers,ev.tier),"Invalid evidence tier");
        check(ev.inboundRefCount==null || (Number.isSafeInteger(ev.inboundRefCount) && ev.inboundRefCount>=0),"Invalid inbound count");
        check(!ev.symbols || (Array.isArray(ev.symbols) && ev.symbols.every(s=>typeof s==="string")),"Invalid symbols");
        const evId = "ev_"+String(evidence.length+1).padStart(2,"0");
        evidenceIds.push(evId);
        evidence.push({id:evId,rootId:ev.rootId,path:file,tier:ev.inferred?"inferred":ev.tier,symbols:ev.symbols || [],
          entityIds:[id],inboundRefCount:ev.inboundRefCount ?? null,isEntry:!!ev.isEntry,
          inferred:!!ev.inferred || ev.tier==="inferred",reason:ev.reason || "",...(v2 && extras(ev,file))});
      }
      let childPageId = null;
      if (e.expandable || e.childScopePaths?.length) {
        check(Array.isArray(e.childScopePaths) && e.childScopePaths.length,"Missing child scope");
        if (v2) check(e.childRootId || rootId,"expand.root is required when there is more than one source root: "+draftKey);
        const childRoot = e.childRootId || rootId || e.evidence?.[0]?.rootId;
        const parents = parentsByRoot.get(childRoot);
        check(parents,"Unknown child root");
        const paths = e.childScopePaths.map(file=>verify(childRoot,file,true,parents));
        check(parentsByRoot.size>1 || parents.some(parent=>!paths.some(dir=>under(parent,dir))),"Child duplicates parent scope");
        const slug = draftKey.toLowerCase().replace(/[^a-z0-9]+/g,"_").slice(0,48);
        const inheritedReadyChild = !old?.childPageId
          ? [...formerIds].map(fid=>registry[fid]?.childPageId).find(cid=>cid && refs[cid]?.parentPageId===pageId && (refs[cid]?.state==="ready" || refs[cid]?.blobHash))
          : null;
        childPageId = old?.childPageId || inheritedReadyChild || mint("pg_"+slug,2);
        check(!refs[childPageId] || (refs[childPageId].parentPageId===pageId && (refs[childPageId].parentEntityId===id || refs[childPageId].state==="ready" || Boolean(refs[childPageId].blobHash))),"Cyclic or conflicting child");
        const existingReady = refs[childPageId] && (refs[childPageId].state==="ready" || Boolean(refs[childPageId].blobHash));
        childStubs.push({pageId:childPageId,entityId:id,title:displayName,
          scope:existingReady ? refs[childPageId].scope : {rootId:childRoot,paths:e.childScopePaths,excludeGlobs:pageScope.excludeGlobs},
          fileCountEstimate:e.fileCountEstimate ?? refs[childPageId]?.fileCountEstimate ?? null,
          ...(v2 && e.expandWhy && {why:text(e.expandWhy,"expand.why",160)})});
      } else if (v2) {
        // Never lose an already-generated sub-map if an agent refresh omitted `expand` on a surviving/merged module.
        const candidateSubIds = [old?.childPageId,...[...formerIds].map(fid=>registry[fid]?.childPageId)].filter(Boolean);
        for (const subId of candidateSubIds) {
          if (childStubs.some(s=>s.pageId===subId)) continue;
          const kept = tryPreserveReadySubMap(subId,id,displayName);
          if (kept) { childPageId = kept; break; }
        }
      }
      check(e.layer==null || LAYERS.includes(e.layer),"Invalid layer: "+e.layer);
      check(e.sublayer==null || SUBLAYERS.includes(e.sublayer),"Invalid sublayer: "+e.sublayer);
      const resolvedLayer = e.layer ?? sublayerParent(e.sublayer);
      if (e.sublayer!=null && resolvedLayer!=null) {
        check(sublayerParent(e.sublayer)===resolvedLayer,"Sublayer "+e.sublayer+" does not belong to layer "+resolvedLayer);
      }
      entities.set(draftKey,{id,displayName,regionId,subtitle:e.subtitle || "",kind:e.kind || "module",...(resolvedLayer!=null && {layer:resolvedLayer}),...(e.sublayer!=null && {sublayer:e.sublayer}),responsibility:e.responsibility || "",
        childPageId,crossPageRef:null,formerIds:[...formerIds],evidenceIds});
    }
    // Re-attach any remaining ready sub-map on this page to the module now owning files inside its scope.
    if (v2) {
      for (const [subPageId,subRef] of Object.entries(refs)) {
        if (subRef.parentPageId!==pageId || (subRef.state!=="ready" && !subRef.blobHash)) continue;
        if (childStubs.some(s=>s.pageId===subPageId)) continue;
        const subPaths = (subRef.scope?.paths || []).map(dir=>String(dir).replace(/\/+$/,""));
        let bestEnt = null, bestHits = 0;
        for (const ent of entities.values()) {
          if (ent.childPageId) continue;
          const myEv = evidence.filter(ev=>ev.entityIds.includes(ent.id));
          const hits = myEv.filter(ev=>(!subRef.scope?.rootId || ev.rootId===subRef.scope.rootId) && subPaths.some(dir=>under(ev.path,dir))).length;
          if (hits>bestHits) { bestEnt = ent; bestHits = hits; }
        }
        if (bestEnt && tryPreserveReadySubMap(subPageId,bestEnt.id,bestEnt.displayName)) {
          bestEnt.childPageId = subPageId;
        }
      }
    }
    for (const id of former) check(!claimed.has(id),"Former entity is still claimed: "+id);
    const diagrams = p.diagrams.map(d=>{
      unique(diagramIds,d.id);
      try { return bindDiagram(d,entities,regionIds,evidence,version); }
      catch (error) { throw new Error(d.id+": "+error.message); }
    });
    const uncertainties = (p.uncertainties || []).map(u=>{
      check(!u.entityKey || entities.has(u.entityKey),"Unknown uncertainty entity");
      return {kind:u.kind,entityId:entities.get(u.entityKey)?.id || null,message:text(u.message,"uncertainty")};
    });
    // Other material inputs (configuration and the like) follow the same file rules as citations.
    const inputs = v2 ? (p.inputs || []).map(item=>{
      const file = verify(item.rootId,item.path,false,parentsByRoot.get(item.rootId));
      return {rootId:item.rootId,path:file,...extras(item,file)};
    }) : null;
    const page = {schemaVersion:v2?2:1,pageId,parentPageId,parentEntityId:previous?.parentEntityId || scope.parentEntityId || null,
      depth:parentPageId ? refs[parentPageId].depth+1 : 0,title:text(p.title,"title",160),purpose:p.purpose || "",
      scope:pageScope,state:"ready",sourceFingerprint:v2 ? null : scope.sourceFingerprint || scope.treeFingerprint || null,
      generatedAt:new Date().toISOString(),regions,entities:[...entities.values()],childStubs,diagrams,evidence,uncertainties,
      ...(v2 && {inputs})};
    page.relatedFiles = rankPageFiles(page);
    return {ok:true,page,newEntities:page.entities.filter(e=>!registry[e.id]),childStubs,errors:[]};
  } catch (error) {
    return {ok:false,page:null,newEntities:[],childStubs:[],errors:[error.message]};
  }
}
// Optional v2 evidence fields: the file role and a digest the agent's read tool reported.
function extras(item,file) {
  if (item.observedSha256!=null) check(typeof item.observedSha256==="string" && /^[a-f0-9]{64}$/.test(item.observedSha256),"Invalid observedSha256: "+file);
  if (item.role!=null) check(["entry","core","support"].includes(item.role),"Invalid file role: "+file);
  return {...(item.role!=null && {role:item.role}),...(item.observedSha256!=null && {observedSha256:item.observedSha256})};
}
module.exports = {validatePageCandidate,validateTree,safeContent,verifyPageFiles,extract};
