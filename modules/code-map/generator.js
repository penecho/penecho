"use strict";
// One map page per job. No pre-scan: the read-only agent explores the source
// roots itself; PenEcho only checks the answer, hashes the files it cites and
// publishes. Progress shows what the agent is reading while it works.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {randomUUID} = require("node:crypto");
const {answeringPreset,runAgent} = require("../agents/ask.js");
const {parseLine,parseDialect} = require("../agents/activity.js");
const {failure} = require("../projects/store.js");
const {store} = require("./core.js");
const {layerOf} = require("./layers.js");
const details = require("./module-diagrams.js");
const contract = require("./contract.js");
const roots = require("./roots.js");
const stale = require("./stale.js");
const graphDb = require("./graph-db.js");

const SILENCE_MS = 10*60*1000;
// runAgent always arms a timer; Infinity would become 1 ms. Silence decides instead.
const WAIT_MS = 2147000000;
const PUSH_MS = 500, RECENT = 5, TARGET_MAX = 200, REBASES = 3;
const steps = [["explore","Explore the code"],["check","Check the map"],["publish","Publish"]];
const LANGUAGES = ["en","zh"];

const conflict = message=>Object.assign(failure("STALE_CONFLICT",message,409),{state:"stale_conflict"});
function language(value) {
  if (value===undefined || value===null || value==="") return "en";
  if (typeof value!=="string") return null;
  const lang = value.toLowerCase().split(/[-_]/)[0];
  return LANGUAGES.includes(lang) ? lang : "en";
}
// Absolute paths the agent prints become root-relative; anything else outside the roots keeps its last name only.
function relativeTarget(target,places) {
  let text = typeof target==="string" ? target : target==null ? "" : String(target);
  for (const {prefix,label} of places) {
    if (text===prefix) text = label || ".";
    else text = text.split(prefix+path.sep).join(label ? label+"/" : "");
  }
  if (path.isAbsolute(text) && !/\s/.test(text)) text = path.basename(text);
  text = text.replace(/[\x00-\x1f\x7f]/g," ").trim();
  return [...text].length>TARGET_MAX ? [...text].slice(0,TARGET_MAX-1).join("")+"…" : text;
}
function placesOf(project,list) {
  const places = [];
  for (const root of list) {
    const label = list.length>1 ? root.label : "";
    places.push({prefix:root.absPath,label});
    for (const given of project.codePaths) {
      try { if (fs.realpathSync(given)===root.absPath && path.resolve(given)!==root.absPath) places.push({prefix:path.resolve(given),label}); }
      catch { /* An unreadable path is not a root. */ }
    }
  }
  return places.sort((a,b)=>b.prefix.length-a.prefix.length);
}

async function answer(service,project,chosen,prompt,{signal,spawnFn,onLine}) {
  const dirs = [...new Set([project.docsPath,...project.codePaths])];
  const command = service.agents.answerer(chosen.agent,chosen.auto?{dirs}:{dirs,model:chosen.model || "",effort:chosen.effort || ""});
  if (!command) throw failure("NO_AGENT","This agent is unavailable.",409);
  // askFolder is private to ask.js. Keep persisted sessions under the same isolated folder.
  const cwd = command.keeps ? path.join(os.tmpdir(),"penecho-ask") : project.docsPath;
  if (command.keeps) fs.mkdirSync(cwd,{recursive:true});
  const state = {};
  signal.throwIfAborted();
  return runAgent(command,prompt,{cwd,env:service.agents.env,signal,spawnFn,waitMs:WAIT_MS,onLine:line=>{
    const changes = command.json || command.dialect ? command.dialect ? parseDialect(command.dialect,line,state) : parseLine(line) : [];
    for (const change of changes) {
      if (change.session) service.conversations?.ignoreSession?.(chosen.agent,change.session);
    }
    onLine(changes);
  }});
}

// The read-only answering agent: the chosen preset, else the default one. A named preset that is gone is refused.
function chooseAgent(service,preset) {
  const chosen = service.presets ? answeringPreset(service.presets,preset) : null;
  if (preset !== undefined && (!chosen || chosen.id !== preset)) {
    throw failure("NO_AGENT","The selected agent is unavailable. Choose another agent.",409);
  }
  return chosen;
}

// Prompt input for one page, built from the base manifest + SQLite reference graph.
function promptInput(project,base,job,list,lang,delta=null) {
  const pageId = job.targetPageId || job.pageId;
  const refs = base?.pageRefs || {}, ref = refs[pageId];
  const scope = pageId==="root" ? (ref?.scope || {rootId:null,paths:["."]}) : ref.scope;
  const breadcrumb = [];
  for (let id=pageId;id && refs[id];id=refs[id].parentPageId) {
    const r = refs[id];
    breadcrumb.unshift(r.title || (id==="root" ? project.name || "" : id));
  }
  // The root page of one source root covers it all: say so rather than naming the root.
  const focus = pageId==="root" ? {rootId:list.length>1 ? scope.rootId || null : null,paths:scope.paths || ["."]}
    : {rootId:scope.rootId ?? null,paths:scope.paths};
  const input = {projectName:project.name || "",language:lang,mode:job.mode==="sync"?"refresh":job.mode,
    roots:list.map(({rootId,label,absPath})=>({rootId,label,absPath})),
    page:{pageId,depth:ref?.depth || 0,breadcrumb,focus}};
  if (ref?.parentPageId) {
    const parent = store.readPage(project,base.versionId,ref.parentPageId);
    const entity = parent?.entities.find(e=>e.id===ref.parentEntityId);
    if (parent && entity) {
      const parentLayer = entity.layer || layerOf(parent).get(entity.id) || null;
      input.parent = {name:entity.displayName,role:entity.responsibility || "",title:parent.title,
        ...(parentLayer ? {layer:parentLayer} : {}),
        ...(entity.sublayer ? {sublayer:entity.sublayer} : {}),
        files:parent.evidence.filter(e=>e.entityIds.includes(entity.id)).map(({rootId,path})=>({rootId,path})),
        siblings:parent.entities.filter(e=>e.id!==entity.id).map(e=>e.displayName)};
    }
  }
  if ((job.mode==="refresh" || job.mode==="sync") && ref?.blobHash) {
    let refMods = [];
    try { refMods = graphDb.getReferenceModules(project,pageId,{storeMod:store}); } catch {}
    const current = !refMods.length ? store.readPage(project,base.versionId,pageId) : null;
    const stripRoot = key => list.length>1 ? key : (key.includes(":") ? key.slice(key.indexOf(":")+1) : key);
    const inPageFocus = key => {
      const sep = key.indexOf(":");
      const rid = sep>0 ? key.slice(0,sep) : null;
      const rel = sep>0 ? key.slice(sep+1) : key;
      if (scope.rootId && rid && rid!==scope.rootId) return false;
      const dirs = (scope.paths || ["."]).map(p=>String(p).replace(/\/+$/,""));
      return dirs.some(d=>d==="." || rel===d || rel.startsWith(d+"/"));
    };
    const staleChanged = store.readIndex(project)?.stalePages?.[pageId]?.changedFiles || [];
    const scannedChanged = (delta?.changedFiles || []).filter(inPageFocus).map(stripRoot);
    const addedFiles = (delta?.addedByMap?.[pageId] || (delta?.addedFiles || []).filter(inPageFocus).map(stripRoot));
    const deletedFiles = (delta?.deletedFiles || []).filter(inPageFocus).map(stripRoot);
    const changedFiles = [...new Set([...staleChanged,...scannedChanged,...deletedFiles])];
    input.previous = refMods.length ? {
      fromReferenceDb:true,
      modules:refMods.map(m=>({
        id:m.id,
        name:m.name,
        role:m.role || "",
        layer:m.layer,
        ...(m.sublayer ? {sublayer:m.sublayer} : {}),
        ...(m.subMapId ? {hasSubMap:true} : {}),
        ...(m.expandPaths?.length ? {expandPaths:m.expandPaths} : {}),
        codeChanged:Boolean(m.codeChanged || m.subMapChanged)
      })),
      changedFiles,
      addedFiles,
      deletedFiles
    } : {
      modules:(current?.entities || []).map(e=>({id:e.id,name:e.displayName,role:e.responsibility || "",...(e.layer ? {layer:e.layer} : {}),...(e.sublayer ? {sublayer:e.sublayer} : {})})),
      changedFiles
    };
  }
  return input;
}
// The page, its ancestors' content, scope and identity a rebase must find unchanged.
// A publish only rewrites its own ref and its child stubs, so a sibling leaves all of these alone.
function lineage(refs,pageId) {
  const out = [];
  for (let id=pageId;id && refs[id];id=refs[id].parentPageId) {
    const {parentPageId,parentEntityId,scope,blobHash} = refs[id];
    out.push([id,parentPageId,parentEntityId,JSON.stringify(scope),blobHash ?? null]);
  }
  return JSON.stringify(out);
}

function createGenerator({service,spawnFn,watch,silenceMs=SILENCE_MS}) {
  const jobs = new Map();
  const emit = (project,type,data)=>service.eventBus?.emitCodeMapEvent(project.id,type,data);
  const visible = entry=>structuredClone(entry.job);
  const own = (project,id)=>{
    const entry = jobs.get(id);
    if (!entry || entry.projectId!==project.id) throw failure("NO_JOB","Unknown code map job.",404);
    return entry;
  };
  const active = project=>[...jobs.values()].filter(e=>e.projectId===project.id && !e.job.finishedAt).map(visible);
  // Job pushes: phase changes go at once; activity at most twice a second, with the latest state.
  function push(entry,now=false) {
    clearTimeout(entry.pushTimer);
    entry.pushTimer = null;
    const wait = entry.pushedAt+PUSH_MS-Date.now();
    if (!now && wait>0) {
      entry.pushTimer = setTimeout(()=>push(entry,true),wait);
      entry.pushTimer.unref?.();
      return;
    }
    entry.pushedAt = Date.now();
    emit(entry.project,"code-map-job",visible(entry));
  }
  function phase(entry,name,error) {
    const {job} = entry;
    if (job.finishedAt) return;
    const index = steps.findIndex(([id])=>id===name);
    for (const [i,step] of job.steps.entries()) {
      if (index>=0) step.status = i<index?"done":i===index?"active":"pending";
      else if (name==="done") step.status = "done";
      else if (step.status==="active") step.status = "failed";
    }
    job.phase = name;
    if (error) {
      job.error = error.message;
      job.errorCode = error.code || "FAILED";
      job.status = error.status || 500;
    }
    if (index<0) {
      job.finishedAt = new Date().toISOString();
      clearTimeout(entry.silence);
    }
    push(entry,true);
  }
  function heard(entry,changes) {
    const {job} = entry;
    if (job.finishedAt) return;
    armSilence(entry);
    let changed = false;
    for (const change of changes) {
      const row = change.add?.kind==="tool" ? change.add : change.upsert?.verb ? change.upsert : null;
      if (row) {
        const item = {verb:String(row.verb || "").slice(0,60),target:relativeTarget(row.target,entry.places)};
        const last = job.activity.recent.at(-1);
        if (!last || last.verb!==item.verb || last.target!==item.target) job.activity.recent = [...job.activity.recent,item].slice(-RECENT);
        job.activity.now = (item.verb+" "+item.target).trim();
        changed = true;
      } else if (typeof change.now==="string" && change.now) {
        job.activity.now = relativeTarget(change.now,entry.places);
        changed = true;
      }
    }
    if (changed) push(entry);
  }
  function armSilence(entry) {
    clearTimeout(entry.silence);
    if (!entry.listening) return;
    entry.silence = setTimeout(()=>entry.controller.abort(failure("TIMEOUT","The agent stopped responding.",504)),silenceMs);
    entry.silence.unref?.();
  }
  async function explore(entry,chosen,prompt) {
    const {project,controller:{signal}} = entry;
    phase(entry,"explore");
    entry.listening = true;
    armSilence(entry);
    try {
      return await answer(service,project,chosen,prompt,{signal,spawnFn,onLine:changes=>heard(entry,changes)});
    } catch (error) {
      // An abort (cancel or silence) reports its own reason.
      if (signal.aborted) throw signal.reason;
      throw error;
    } finally {
      entry.listening = false;
      clearTimeout(entry.silence);
    }
  }

  async function execute(entry,base,chosen) {
    const {project,job,controller:{signal}} = entry;
    signal.throwIfAborted();
    const list = await roots.listRoots(project);
    signal.throwIfAborted();
    if (!list.length) throw failure("NO_CODE","Link a readable source code folder first.",409);
    const linked = JSON.stringify(list.map(r=>[r.rootId,r.absPath]));
    // Synchronous: the project record still links the same docs and code folders.
    const sameLinks = ()=>{
      const current = service.store?.get?.(project.id) || project;
      return current.docsPath===project.docsPath && JSON.stringify(current.codePaths)===entry.paths;
    };
    const stillLinked = async ()=>sameLinks() &&
      JSON.stringify((await roots.listRoots(project)).map(r=>[r.rootId,r.absPath]))===linked;
    if (!await stillLinked()) throw conflict("Source folders changed. Retry to refresh.");
    entry.places = placesOf(project,list);
    // The same folders the routes watch: the readable real paths.
    entry.watched = {...project,codePaths:list.map(r=>r.absPath)};
    watch?.(entry.watched);

    if (entry.detail) {
      const {files} = entry.detail;
      if ((await roots.ignoredCited(list,files)).length) throw conflict("A module file is now ignored. Update this map.");
      const basis = await roots.basisOf(list,files);
      const original = details.prompt(entry.detail,list,entry.language,entry.instructions);
      let prompt = original, diagram;
      for (let attempt=0;attempt<2;attempt++) {
        const raw = await explore(entry,chosen,prompt);
        signal.throwIfAborted();
        phase(entry,"check");
        try {
          diagram = details.compile(raw,entry.detail,job.pageId);
          await require("./render.js").renderDiagram(diagram,{width:1080,language:entry.language});
          break;
        } catch (error) {
          if (error.code==="NO_FLOW") throw error;
          if (attempt) throw failure("INVALID_DIAGRAM",error.message,422);
          prompt = original+"\nCorrect this validation error and return a complete replacement: "+JSON.stringify(error.message);
        }
      }
      if (!await stillLinked() || (await roots.changedCited(list,basis)).length) throw conflict("Source files changed. Retry generation.");
      signal.throwIfAborted();
      if (!sameLinks() || store.readIndex(project)?.currentVersionId!==base.versionId) throw conflict("Map changed. Retry generation.");
      phase(entry,"publish");
      store.saveDetail(project,job.pageId,{...diagram,basis,versionId:base.versionId});
      job.diagramId = diagram.id;
      phase(entry,"done");
      return;
    }

    const runOnePage = async (targetPageId,currentBase,delta,{finalize=true}={})=>{
      const subJob = {...job,targetPageId,pageId:targetPageId};
      const original = contract.buildPrompt({...promptInput(project,currentBase,subJob,list,entry.language,delta),instructions:entry.instructions});
      const scope = {pageId:targetPageId};
      let prompt = original;
      for (let attempt=0;attempt<2;attempt++) {
        const raw = await explore(entry,chosen,prompt);
        signal.throwIfAborted();
        phase(entry,"check");
        let diagnostics;
        const latestBase = job.mode==="sync" ? (store.readManifest(project) || currentBase) : currentBase;
        const result = contract.validateAgentPage(raw,{project,baseManifest:latestBase,scope,sourceRoots:list});
        if (!result.ok) diagnostics = result.errors;
        else {
          const cited = [...result.page.evidence,...(result.page.inputs || [])];
          const ignored = await roots.ignoredCited(list,cited);
          signal.throwIfAborted();
          if (ignored.length) diagnostics = ignored.map(file=>"Git ignores this file: "+file+". Cite only files Git keeps.");
          else {
            const basis = await roots.basisOf(list,cited);
            signal.throwIfAborted();
            // A read-time hash that differs from the bytes here now: the file changed after the agent read it.
            for (const item of cited) {
              if (item.observedSha256 && basis.files[item.rootId+":"+item.path]!=="sha256:"+item.observedSha256) {
                throw conflict("Source files changed while generating. Retry to refresh.");
              }
            }
            try {
              return await publish(entry,{base:latestBase,raw,scope,list,basis,page:result.page,stillLinked,sameLinks,targetPageId,finalize});
            } catch (error) {
              if (error.code!=="LAYOUT_FAILED") throw error;
              const {diagramId,width,issues,sharedSegments} = error;
              diagnostics = [{diagramId,width,issues,sharedSegments}];
            }
          }
        }
        if (attempt) throw failure("INVALID_MAP","Map validation failed. "+JSON.stringify(diagnostics).slice(0,6000),422);
        prompt = contract.repairPrompt(original,raw,diagnostics);
      }
    };

    if (job.mode==="sync") {
      job.activity.now = "Scanning changed files…";
      push(entry,true);
      let delta = null;
      try { delta = await graphDb.scanWorkspaceChanges(project,{storeMod:store,roots:list,includeNewFiles:true}); } catch {}
      signal.throwIfAborted();
      const idx = store.readIndex(project);
      let currentBase = store.readManifest(project) || base;
      const staleIds = Object.keys(idx?.stalePages || {});
      const readyIds = Object.entries(currentBase?.pageRefs || {})
        .filter(([,r])=>r?.state==="ready" && r.blobHash)
        .sort(([,a],[,b])=>(a.depth ?? 0)-(b.depth ?? 0))
        .map(([id])=>id);
      const dirtySet = new Set([...(delta?.affectedMapIds || []),...staleIds].filter(id=>readyIds.includes(id)));
      // Always include root if any files changed or if no specific dirty page was detected yet (explicit full sync).
      const targets = dirtySet.size ? readyIds.filter(id=>dirtySet.has(id)) : (readyIds.includes("root") ? ["root"] : readyIds.slice(0,1));
      job.detectedChanges = {
        changed:delta?.changedFiles?.length || 0,
        added:delta?.addedFiles?.length || 0,
        deleted:delta?.deletedFiles?.length || 0,
        targetPages:targets
      };
      const syncedPages = [];
      for (let i=0;i<targets.length;i++) {
        const targetId = targets[i];
        currentBase = store.readManifest(project) || currentBase;
        if (!currentBase?.pageRefs?.[targetId]?.blobHash) continue;
        const title = currentBase.pageRefs[targetId]?.title || targetId;
        job.activity.now = `Updating ${title} (${i+1}/${targets.length})`;
        push(entry,true);
        const isLast = i===targets.length-1;
        await runOnePage(targetId,currentBase,delta,{finalize:isLast});
        syncedPages.push(targetId);
      }
      job.syncedPages = syncedPages;
      if (!job.finishedAt) phase(entry,"done");
      return;
    }

    let delta = null;
    if (job.mode==="refresh") {
      try { delta = await graphDb.scanWorkspaceChanges(project,{storeMod:store,roots:list,pageIds:[job.pageId],includeNewFiles:true}); } catch {}
      signal.throwIfAborted();
    }
    await runOnePage(job.pageId,base,delta,{finalize:true});
  }
  // Publish behind the store's version fence. When only a sibling page moved the
  // version on, validate the same answer against the new base and try again.
  async function publish(entry,{base,raw,scope,list,basis,page,stillLinked,sameLinks,targetPageId,finalize=true}) {
    const {project,job,controller:{signal}} = entry;
    const pageId = targetPageId || job.pageId;
    phase(entry,"publish");
    const startRef = base?.pageRefs?.[pageId] || null;
    const startLineage = base ? lineage(base.pageRefs,pageId) : null;
    let current = base, candidate = page;
    for (let attempt=0;;attempt++) {
      let basisFailed = null;
      candidate.sourceBasis = basis;
      const unlinked = "Source folders changed while generating. Retry to refresh.";
      const verifyBasis = async (_page,{signal:check}={})=>{
        (check || signal).throwIfAborted();
        if (!await stillLinked()) { basisFailed = unlinked; return false; }
        const changed = await roots.changedCited(list,basis);
        (check || signal).throwIfAborted();
        if (changed.length) { basisFailed = "Source files changed while generating. Retry to refresh."; return false; }
        // Last, with no await before the store's own fence and write: the links may have changed during the reads.
        if (!sameLinks()) { basisFailed = unlinked; return false; }
        return true;
      };
      try {
        const published = await store.publishVersion(project,{baseVersionId:current?.versionId ?? null,page:candidate,
          sourceRoots:list,signal,verifyBasis});
        const ref = published.manifest.pageRefs[pageId];
        stale.recordBasis(project,pageId,ref.blobHash,basis);
        job.resultVersionId = published.versionId;
        if (finalize) phase(entry,"done");
        let moduleChanges = {};
        try { moduleChanges = graphDb.getModuleChanges(project,{storeMod:store}); } catch {}
        emit(project,"code-map-updated",{versionId:published.versionId,stalePages:published.index.stalePages,
          changedPageIds:[pageId,...published.page.childStubs.map(s=>s.pageId)],freshnessByPage:stale.freshness(project),
          moduleChanges});
        watch?.(entry.watched);
        return published;
      } catch (error) {
        if (error.code!=="STALE_CONFLICT") throw error;
        if (basisFailed) throw conflict(basisFailed);
        signal.throwIfAborted();
        const next = store.readManifest(project);
        const ref = next?.pageRefs?.[pageId];
        if (!next || next.versionId===current?.versionId) throw error;
        if (!startRef || !ref || !["stub","ready"].includes(ref.state) || ref.blobHash!==startRef.blobHash ||
          lineage(next.pageRefs,pageId)!==startLineage) throw conflict("This module's page was replaced.");
        if (attempt>=REBASES) throw error;
        const again = contract.validateAgentPage(raw,{project,baseManifest:next,scope,sourceRoots:list});
        if (!again.ok) throw conflict("This module's page was replaced.");
        current = next;
        candidate = again.page;
      }
    }
  }
  async function start(project,{pageId="root",mode,preset,baseVersionId,entityId,diagramType,language:lang,instructions=""}={}) {
    if (typeof instructions!=="string" || instructions.length>2000) {
      throw failure("INVALID_INSTRUCTIONS","Map instructions must be text up to 2,000 characters.",400);
    }
    instructions = instructions.trim();
    project = {...project,codePaths:[...project.codePaths]};
    const base = store.readManifest(project);
    if (baseVersionId!==undefined && baseVersionId!==(base?.versionId ?? null)) throw failure("STALE_CONFLICT","Map version changed. Retry to refresh.",409);
    const ref = base && typeof pageId==="string" && Object.hasOwn(base.pageRefs,pageId) && base.pageRefs[pageId];
    const chosenLanguage = language(lang);
    if (typeof pageId!=="string" || !["init","drill","refresh","sync","diagram"].includes(mode) || !chosenLanguage ||
      (mode==="init" ? (base || pageId!=="root") : mode==="sync" ? !base : (!ref || (mode==="drill")!==(ref.state==="stub")))) {
      throw failure("INVALID_PAGE","Invalid page or generation mode.",400);
    }
    const detail = mode==="diagram" ? details.target(store.readPage(project,base.versionId,pageId),entityId,diagramType) : null;
    const chosen = chooseAgent(service,preset);
    // Share the active request. Never reuse a job across a relink or base change.
    const paths = JSON.stringify(project.codePaths);
    const key = JSON.stringify([project.id,pageId,project.docsPath,paths,base?.versionId,...(detail ? [entityId,diagramType] : [])]);
    for (const entry of jobs.values()) {
      if (entry.key===key && !entry.job.finishedAt && !entry.controller.signal.aborted) {
        if (preset !== undefined && entry.preset !== preset) {
          throw failure("STALE_CONFLICT","Another agent is already generating this page.",409);
        }
        if (entry.instructions !== instructions) {
          throw failure("STALE_CONFLICT","This page is already being mapped with different instructions. Try again when it finishes.",409);
        }
        return {...visible(entry),deduped:true};
      }
    }
    const controller = new AbortController();
    const job = {jobId:randomUUID(),pageId,mode,...(detail ? {entityId,diagramType,entityName:detail.entity.displayName} : {}),phase:"explore",startedAt:new Date().toISOString(),
      steps:steps.map(([id,label])=>({id,label,status:"pending"})),agentName:chosen?.name || chosen?.agent || "",
      activity:{now:"",recent:[]}};
    const entry = {project,paths,detail,instructions,preset:chosen?.id,projectId:project.id,job,controller,key,language:chosenLanguage,places:[],pushedAt:0,listening:false};
    jobs.set(job.jobId,entry);
    controller.signal.addEventListener("abort",()=>{
      clearTimeout(entry.silence);
      const reason = controller.signal.reason;
      phase(entry,reason?.code==="STOPPED"?"cancelled":"failed",reason);
    },{once:true});
    phase(entry,"explore");
    const response = {...visible(entry),deduped:false};
    // Let HTTP return the job before any workspace I/O.
    new Promise(resolve=>setImmediate(resolve)).then(()=>{
      if (!chosen) throw failure("NO_AGENT","Choose an available read-only agent.",409);
      return execute(entry,base,chosen);
    }).catch(error=>{
      phase(entry,error.code==="STALE_CONFLICT"?"stale_conflict":"failed",error);
    }).finally(()=>{
      clearTimeout(entry.silence);
      entry.instructions = "";
      clearTimeout(entry.pushTimer);
      for (const [id,item] of jobs) if (jobs.size>100 && item.job.finishedAt) jobs.delete(id);
    });
    return response;
  }
  function stop(entry) {
    if (!entry.job.finishedAt) entry.controller.abort(failure("STOPPED","Cancelled.",499));
  }
  return {start,active,get:(project,id)=>visible(own(project,id)),
    cancel(project,jobId){
      const entry = own(project,jobId);
      if (entry.job.finishedAt) throw failure("JOB_FINISHED","Job already finished.",409);
      stop(entry);
      return {jobId,cancelled:true};
    },
    latest:project=>[...jobs.values()].reverse().find(e=>e.projectId===project.id)?.job.phase,
    close(){
      for (const entry of jobs.values()) stop(entry);
    }};
}
module.exports = {createGenerator,answer,chooseAgent,SILENCE_MS,WAIT_MS};
