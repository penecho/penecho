"use strict";
// Live: which modules running Tasks are editing, from the activity rows PenEcho
// already records for each Run (Edited, Wrote). Fed by note(); nothing polls.
// It never reads source files, lists folders or calls Git: a path is placed through
// the current map's fileIndex, else by the longest child page scope that holds it.
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {failure} = require("../projects/store.js");
const store = require("./store.js");

const WINDOW = 30*60_000;          // an ended Run keeps its calm mark this long
const COALESCE = 1000;             // one code-map-live event per project per second
const MAP_TTL = 2000;              // the map index is looked at again at most this often
const MAX_PROJECTS = 64, MAX_STEPS = 200, MAX_FILES = 2000, MAX_UNMAPPED = 100;
const EDIT = new Set(["Edited","Wrote"]);
const LAYERS = ["surface","entry","logic","workers","data","outside"];
const KIND_LAYER = {ui:"surface",cli:"surface",service:"logic",worker:"workers",store:"data",external:"outside",library:"logic",config:"logic"};
const sha = data => createHash("sha256").update(data).digest("hex");
const eligible = p => !!p?.codePaths?.length && !p.quickLines && !p.myCanvases && !p.readOnly && !p.hosted;

function createLive({now=Date.now,setTimer,clearTimer}={}) {
  const schedule = setTimer || ((fn,ms)=>{ const t = setTimeout(fn,ms); t.unref?.(); return t; });
  const cancel = clearTimer || (t=>clearTimeout(t));
  const projects = new Map();

  function projectState(project) {
    let P = projects.get(project.id);
    if (!P) {
      if (projects.size>=MAX_PROJECTS) {
        const [oldId,old] = projects.entries().next().value;
        if (old.pending?.timer) cancel(old.pending.timer);
        if (old.expiry?.timer) cancel(old.expiry.timer);
        projects.delete(oldId);
      }
      P = {steps:new Map(),seeded:false,map:null,mapCheckedAt:-Infinity,resolved:new Map(),layers:new Map(),
        roots:null,rootsSig:"",study:new Map(),titles:new Map(),pending:null,expiry:null,project};
      projects.set(project.id,P);
    }
    P.project = project;
    return P;
  }
  function isStudy(service,project,P,slug) {
    if (!P.study.has(slug)) {
      let study = false;
      try { study = !!service.studyOf?.(project,slug); } catch {}
      P.study.set(slug,study);
    }
    return P.study.get(slug);
  }
  function titleOf(service,project,P,slug) {
    if (!P.titles.has(slug)) {
      let title = "";
      try { title = String(service.parsedDoc?.(project,slug)?.title || ""); } catch {}
      P.titles.set(slug,title.slice(0,200) || slug);
    }
    return P.titles.get(slug);
  }
  // The current map, looked at no more than once per MAP_TTL. Map files live in the docs folder.
  function mapOf(P,project) {
    const t = now();
    if (t-P.mapCheckedAt<MAP_TTL) return P.map;
    P.mapCheckedAt = t;
    try {
      const id = store.readIndex(project)?.currentVersionId || null;
      if (id!==(P.map?.versionId || null)) {
        P.map = id ? store.readManifest(project,id) : null;
        P.resolved.clear(); P.layers.clear();
      }
    } catch { P.map = null; P.resolved.clear(); P.layers.clear(); }
    return P.map;
  }
  function rootsOf(P,project) {
    const sig = project.codePaths.join("\0");
    if (P.rootsSig!==sig || !P.roots) {
      P.rootsSig = sig;
      P.roots = project.codePaths.map(folder=>{
        const dir = path.resolve(folder);
        let real = dir;
        try { real = fs.realpathSync(dir); } catch {}
        return {dirs:[...new Set([dir,real])],rootId:"r_"+sha(real).slice(0,8)};
      });
    }
    return P.roots;
  }
  function runOf(service,project,slug,stepId) {
    try { return (service.heldWorks?.(project,slug) || []).find(run=>run?.stepId===stepId) || null; } catch { return null; }
  }
  const inside = (dir,file) => { const rel = path.relative(dir,file); return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel.split(path.sep).join("/") : ""; };
  // A tool's path as {rootId, path}. Relative paths are taken from the Run's folder.
  function locate(service,project,P,slug,stepId,target) {
    const roots = rootsOf(P,project);
    let workdir = null, file = null;
    if (path.isAbsolute(target)) file = path.normalize(target);
    else {
      workdir = runOf(service,project,slug,stepId)?.workdir || null;
      if (workdir) file = path.resolve(workdir,target);
      else if (roots.length===1) {
        const rel = path.posix.normalize(target.split(path.sep).join("/"));
        return rel && rel!=="." && !rel.startsWith("../") && rel!==".." ? {rootId:roots[0].rootId,path:rel} : null;
      } else return null;
    }
    for (const root of roots) for (const dir of root.dirs) {
      const rel = inside(dir,file);
      if (rel) return {rootId:root.rootId,path:rel};
    }
    // A worktree outside the linked folders: the same paths, inside its checkout.
    workdir ||= runOf(service,project,slug,stepId)?.workdir || null;
    const rel = workdir && inside(path.resolve(workdir),file);
    if (!rel) return null;
    const fileIndex = P.map?.fileIndex || {};
    const root = roots.find(r=>Object.hasOwn(fileIndex,r.rootId+":"+rel)) || roots[0];
    return {rootId:root.rootId,path:rel};
  }
  // Modules that own a file, or the module whose child page scope holds it (isNew).
  function resolve(P,map,file) {
    if (!map) return {ids:[],isNew:false};
    const key = file.rootId+":"+file.path;
    if (P.resolved.has(key)) return P.resolved.get(key);
    const registry = map.entityRegistry || {};
    const active = id => registry[id]?.status==="active";
    const own = (map.fileIndex?.[key]?.entityIds || []).filter(active);
    let result = {ids:own,isNew:false};
    if (!own.length) {
      let best = null, bestLen = -1, bestDepth = -1;
      for (const ref of Object.values(map.pageRefs || {})) {
        if (!ref?.parentEntityId || ref.scope?.rootId!==file.rootId || !active(ref.parentEntityId)) continue;
        for (const raw of ref.scope.paths || []) {
          const p = String(raw).replace(/\/+$/,"").replace(/^\.\//,"");
          const len = p==="." || p==="" ? 0 : p.length;
          if (len && file.path!==p && !file.path.startsWith(p+"/")) continue;
          const depth = ref.depth ?? 0;
          if (len>bestLen || (len===bestLen && depth>bestDepth)) { best = ref.parentEntityId; bestLen = len; bestDepth = depth; }
        }
      }
      result = best ? {ids:[best],isNew:true} : {ids:[],isNew:false};
    }
    if (P.resolved.size>=20000) P.resolved.clear();
    P.resolved.set(key,result);
    return result;
  }
  // The module on pageId that is the entity itself or holds it deeper down.
  function onPage(map,id,pageId) {
    const seen = new Set();
    while (id && !seen.has(id)) {
      seen.add(id);
      const page = map.entityRegistry?.[id]?.primaryParentPageId;
      if (!page) return null;
      if (page===pageId) return id;
      id = map.pageRefs?.[page]?.parentEntityId;
    }
    return null;
  }
  function layerOf(P,project,map,pageId,id) {
    if (!P.layers.has(pageId)) {
      let layers = null;
      try {
        const page = store.readPage(project,map.versionId,pageId);
        if (page) layers = require("./layers.js").layerOf(page);
      } catch {}
      P.layers.set(pageId,layers instanceof Map ? layers : null);
    }
    const derived = P.layers.get(pageId)?.get(id);
    if (LAYERS.includes(derived)) return derived;
    const entity = map.entityRegistry?.[id];
    return LAYERS.includes(entity?.layer) ? entity.layer : KIND_LAYER[entity?.kind] || "logic";
  }

  function stepOf(P,slug,stepId) {
    const key = slug+"\0"+stepId;
    let step = P.steps.get(key);
    if (!step) {
      if (P.steps.size>=MAX_STEPS) {
        const oldest = [...P.steps.entries()].reduce((a,b)=>a[1].lastAt<=b[1].lastAt?a:b);
        P.steps.delete(oldest[0]);
      }
      step = {slug,stepId,lastAt:0,endedAt:null,agent:"",startedAt:0,files:new Map()};
      P.steps.set(key,step);
    }
    return step;
  }
  function ingest(service,project,P,slug,row,at) {
    const stepId = String(row.step || ""), step = stepOf(P,slug,stepId), ids = [];
    const targets = Array.isArray(row.files) && row.files.length ? row.files : [row.target];
    for (const target of targets) {
      if (typeof target!=="string" || !target || target.length>4096) continue;
      const file = locate(service,project,P,slug,stepId,target);
      if (!file) continue;
      const key = file.rootId+":"+file.path;
      if (!step.files.has(key) && step.files.size>=MAX_FILES) continue;
      step.files.set(key,{...file,at});
      ids.push(...resolve(P,P.map,file).ids);
    }
    step.lastAt = Math.max(step.lastAt,at);
    return {step,ids};
  }
  const emit = (service,project,slug,ids) => {
    try { service.eventBus?.emitCodeMapEvent?.(project.id,"code-map-live",{slug,entityIds:[...ids],at:now()}); } catch {}
  };
  const stepIds = (P,step) => { const ids = new Set(); for (const file of step.files.values()) for (const id of resolve(P,P.map,file).ids) ids.add(id); return ids; };
  // A Run ended: its mark turns calm now, and goes when its 30 minutes are up.
  function markEnded(service,P,step,at) {
    step.endedAt = at;
    armExpiry(service,P);
  }
  function armExpiry(service,P) {
    let due = Infinity;
    for (const step of P.steps.values()) if (step.endedAt!=null) due = Math.min(due,step.endedAt+WINDOW);
    if (due===Infinity) { if (P.expiry?.timer) cancel(P.expiry.timer); P.expiry = null; return; }
    if (P.expiry && P.expiry.due<=due) return;
    if (P.expiry?.timer) cancel(P.expiry.timer);
    P.expiry = {due,timer:schedule(()=>expire(service,P),Math.max(0,due-now()))};
  }
  function expire(service,P) {
    P.expiry = null;
    if (projects.get(P.project.id)!==P) return;
    const t = now(), running = runningSteps(service,P.project), gone = new Map();
    for (const [key,step] of P.steps) {
      if (step.endedAt==null || running.has(key) || t-step.endedAt<WINDOW) continue;
      P.steps.delete(key);
      const ids = gone.get(step.slug) || new Set();
      for (const id of stepIds(P,step)) ids.add(id);
      gone.set(step.slug,ids);
    }
    for (const [slug,ids] of gone) emit(service,P.project,slug,ids);
    armExpiry(service,P);
  }
  // Called by the service whenever its set of Runs changes (saveActive): a Run that has
  // ended or is being stopped is recorded as ended at once and the board is told.
  function runsChanged(service) {
    for (const P of projects.values()) {
      let open = false;
      for (const step of P.steps.values()) if (step.endedAt==null) { open = true; break; }
      if (!open) continue;
      const running = runningSteps(service,P.project), t = now(), ended = new Map();
      for (const [key,step] of P.steps) {
        if (step.endedAt!=null || running.has(key)) continue;
        markEnded(service,P,step,t);
        const ids = ended.get(step.slug) || new Set();
        for (const id of stepIds(P,step)) ids.add(id);
        ended.set(step.slug,ids);
      }
      for (const [slug,ids] of ended) emit(service,P.project,slug,ids);
    }
  }
  function flush(service,project,P) {
    const pending = P.pending;
    P.pending = null;
    if (!pending) return;
    emit(service,project,pending.slug,pending.ids);
  }

  // Called by the service for every tool row it adds or patches. Only edits count.
  function note(service,project,slug,row) {
    if (!row || row.kind!=="tool" || !EDIT.has(row.verb) || row.state==="failed" || !eligible(project) || !slug) return;
    const P = projectState(project);
    if (isStudy(service,project,P,slug)) return;
    mapOf(P,project);
    const {step,ids} = ingest(service,project,P,slug,row,now());
    step.endedAt = null;
    P.pending ||= {ids:new Set(),slug,timer:null};
    P.pending.slug = slug;
    for (const id of ids) P.pending.ids.add(id);
    if (!P.pending.timer) P.pending.timer = schedule(()=>flush(service,project,P),COALESCE);
  }

  // After a restart: the Runs still going, and Lines this server already holds in memory
  // that changed in the last 30 minutes. Nothing is listed on disk.
  function seed(service,project,P) {
    P.seeded = true;
    const prefix = project.id+"/", t = now(), slugs = new Set();
    try { for (const [key] of service.localRunEntries?.() || []) if (key.startsWith(prefix)) slugs.add(key.slice(prefix.length)); } catch {}
    const lastAts = service.activity?.lastAts;
    if (lastAts instanceof Map) for (const [key,at] of lastAts) if (key.startsWith(prefix) && t-at<=WINDOW) slugs.add(key.slice(prefix.length));
    const running = runningSteps(service,project);
    for (const slug of slugs) {
      if (isStudy(service,project,P,slug)) continue;
      let rows = [];
      try { rows = service.activity.load(project,slug,{keepRunning:true}).rows || []; } catch { continue; }
      const lastByStep = new Map();
      for (const row of rows) if (row?.step) lastByStep.set(row.step,Math.max(lastByStep.get(row.step) || 0,row.at || 0));
      for (const row of rows) {
        if (row?.kind!=="tool" || !EDIT.has(row.verb) || row.state==="failed" || !row.step) continue;
        const live = running.has(slug+"\0"+row.step), last = lastByStep.get(row.step) || 0;
        if (!live && t-last>WINDOW) continue;
        const {step} = ingest(service,project,P,slug,row,row.at || last);
        step.endedAt = live ? null : last;
      }
    }
    armExpiry(service,P);
  }
  function runningSteps(service,project) {
    const prefix = project.id+"/", running = new Map();
    try {
      for (const [key,run] of service.localRunEntries?.() || []) {
        // A Run being stopped is over for the board: its process is only being waited out.
        if (key.startsWith(prefix) && run?.stepId && !run.stopping) running.set(key.slice(prefix.length)+"\0"+run.stepId,run);
      }
    } catch {}
    return running;
  }

  function state(service,project,pageId="root") {
    const at = now();
    const out = {versionId:null,at,tasks:[],entities:{},layers:{},unmapped:[]};
    if (!eligible(project)) return out;
    const P = projectState(project);
    const map = mapOf(P,project);
    if (!P.seeded) seed(service,project,P);
    out.versionId = map?.versionId || null;
    const running = runningSteps(service,project), acc = new Map(), unmapped = new Map();
    for (const [key,step] of P.steps) {
      const run = running.get(key);
      if (run) {
        step.endedAt = null;
        step.agent = String(run.agent || step.agent || "");
        step.startedAt = Number(run.started) || step.startedAt;
      } else if (step.endedAt==null) markEnded(service,P,step,at);
      if ((!run && at-step.endedAt>WINDOW) || isStudy(service,project,P,step.slug)) { P.steps.delete(key); continue; }
      const title = titleOf(service,project,P,step.slug), entityIds = new Set();
      for (const [fileKey,file] of step.files) {
        const {ids,isNew} = resolve(P,map,file);
        if (!ids.length) {
          if (!unmapped.has(fileKey) && unmapped.size<MAX_UNMAPPED) unmapped.set(fileKey,{rootId:file.rootId,path:file.path,slug:step.slug});
          continue;
        }
        for (const id of ids) {
          const top = onPage(map,id,pageId);
          if (!top) continue;
          let e = acc.get(top);
          if (!e) acc.set(top,e = {editing:false,tasks:new Set(),files:new Set(),inside:new Set(),isNew:false,lastAt:0});
          e.editing ||= !!run;
          e.tasks.add(title);
          e.files.add(fileKey);
          if (top!==id) e.inside.add(id);
          else if (isNew) e.isNew = true;
          e.lastAt = Math.max(e.lastAt,file.at || 0);
          entityIds.add(top);
        }
      }
      out.tasks.push({slug:step.slug,title,agent:step.agent,stepId:step.stepId,startedAt:step.startedAt,running:!!run,
        entityIds:[...entityIds],fileCount:step.files.size,lastAt:step.lastAt});
    }
    out.tasks.sort((a,b)=>(b.running-a.running) || (b.lastAt-a.lastAt) || (a.slug<b.slug?-1:a.slug>b.slug?1:0));
    for (const task of out.tasks) delete task.lastAt;
    for (const id of [...acc.keys()].sort()) {
      const e = acc.get(id), status = e.editing ? "editing" : "changed";
      out.entities[id] = {state:status,tasks:[...e.tasks],files:e.files.size,inside:e.inside.size,isNew:e.isNew,lastAt:e.lastAt};
      const layer = layerOf(P,project,map,pageId,id);
      const count = out.layers[layer] ||= {editing:0,changed:0};
      count[status]++;
    }
    out.unmapped = [...unmapped.values()];
    return out;
  }

  // GET /code-map/live?pageId=root
  async function handleHttp(req,res,project,parts,url,{service,send}) {
    if (req.method!=="GET" || parts.length) throw failure("NOT_FOUND","Not found.",404);
    const pageId = url.searchParams.get("pageId") || "root";
    if (!/^[\w.-]{1,128}$/.test(pageId) || /^\.+$/.test(pageId)) throw failure("INVALID_REQUEST","Invalid page.",400);
    if (eligible(project)) {
      const map = mapOf(projectState(project),project);
      if (map && !Object.hasOwn(map.pageRefs || {},pageId)) throw failure("NOT_FOUND","Page not found.",404);
    }
    return send(res,200,state(service,project,pageId));
  }

  function close() {
    for (const P of projects.values()) { if (P.pending?.timer) cancel(P.pending.timer); if (P.expiry?.timer) cancel(P.expiry.timer); }
    projects.clear();
  }
  return {note,state,handleHttp,runsChanged,close};
}

const live = createLive();
module.exports = {
  createLive,
  note:(...args)=>live.note(...args),
  state:(...args)=>live.state(...args),
  handleHttp:(...args)=>live.handleHttp(...args),
  runsChanged:(...args)=>live.runsChanged(...args),
};
