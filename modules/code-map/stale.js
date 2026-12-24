"use strict";
// Freshness of map pages (plan §6). A v2 page records the files it cites
// (page.sourceBasis); checking it re-reads only those files. Git, file events,
// Runs and markup are hints. Nothing here lists or walks a source folder.
const fs = require("node:fs");
const path = require("node:path");
const {createFolderWatch,WATCHES} = require("../projects/folder-watch.js");
const {writeAtomic} = require("../projects/store.js");
const {store} = require("./core.js");
const {inScope,ignored} = require("./scanner.js");
const roots = require("./roots.js");
const graphDb = require("./graph-db.js");

const GIT_META = /^\.git\/(HEAD|refs\/|packed-refs)/;
// Per project: when its watcher started, and whether it still runs. A check
// older than the watcher, or a watcher that stopped, cannot vouch for today.
const watchState = new Map();

function location(project,file) {
  let dir = project.docsPath;
  for (const part of [".penecho","code-map",file]) {
    dir = path.join(dir,part);
    if (fs.lstatSync(dir,{throwIfNoEntry:false})?.isSymbolicLink()) throw new Error("Map symlink refused");
  }
  return dir;
}
const saveIndex = (project,index)=>writeAtomic(location(project,"index.json"),JSON.stringify(index));
const isBasis = ref=>ref?.state==="ready" && ref.freshness==="basis" && !!ref.blobHash;
const shown = (index,key)=>(index.sourceRoots || []).length>1 ? key : key.slice(key.indexOf(":")+1);
// Page blobs are content-addressed, so a read basis never goes out of date.
const bases = new Map();
function basisOf(project,versionId,pageId,ref) {
  const key = project.docsPath+"\0"+ref.blobHash;
  if (!bases.has(key)) {
    if (bases.size>=256) bases.clear();
    bases.set(key,store.readPage(project,versionId,pageId)?.sourceBasis || null);
  }
  return bases.get(key);
}

// freshnessByPage[pageId] = {state:"verified"|"unknown"|"changed", checkedAt?, reason?}, from map metadata only.
function freshness(project,{index=store.readIndex(project),manifest}={}) {
  if (!index) return {};
  manifest ||= store.readManifest(project,index.currentVersionId);
  if (!manifest) return {};
  const watched = watchState.get(project.id);
  const out = {};
  for (const [id,ref] of Object.entries(manifest.pageRefs)) {
    if (ref.state!=="ready") continue;
    const stale = index.stalePages?.[id];
    if (stale) { out[id] = {state:"changed",checkedAt:stale.detectedAt,reason:stale.reason}; continue; }
    // Pages from the tree-hash era have no file basis: not verified until regenerated.
    if (ref.freshness!=="basis") { out[id] = {state:"unknown",reason:"not_verified"}; continue; }
    const check = index.basisChecks?.[id];
    if (!check || check.blobHash!==ref.blobHash) { out[id] = {state:"unknown",reason:"not_checked"}; continue; }
    if (check.state==="verified" && watched && (watched.interrupted?.() || Date.parse(check.checkedAt)<watched.since)) {
      out[id] = {state:"unknown",checkedAt:check.checkedAt,reason:watched.interrupted?.() ? "watch_interrupted" : "not_checked"};
      continue;
    }
    out[id] = {state:check.state,checkedAt:check.checkedAt,...(check.reason && {reason:check.reason})};
  }
  return out;
}
function announce(project,index,changedPageIds,eventBus) {
  if (!changedPageIds.length) return;
  const {stalePages,currentVersionId:versionId} = index;
  let moduleChanges = {};
  try { moduleChanges = graphDb.getModuleChanges(project,{storeMod:store}); } catch {}
  eventBus?.emitCodeMapEvent(project.id,"code-map-updated",{versionId,stalePages,changedPageIds,staleOnly:true,
    freshnessByPage:freshness(project,{index}),moduleChanges});
}
// Called by the generator right after a page is published: the basis was checked just before the write.
function recordBasis(project,pageId,blobHash,basis) {
  const index = store.readIndex(project);
  if (!index) return;
  index.basisChecks ||= {};
  index.basisChecks[pageId] = {blobHash,checkedAt:new Date().toISOString(),state:basis.verification==="verified"?"verified":"unknown",
    ...(basis.verification!=="verified" && {reason:"not_verified_at_generation"})};
  const refs = store.readManifest(project,index.currentVersionId)?.pageRefs || {};
  for (const id of Object.keys(index.basisChecks)) if (id!==pageId && !refs[id]) delete index.basisChecks[id];
  saveIndex(project,index);
}
// Apply results computed earlier. Re-read the index so concurrent publishes and pins are kept,
// and drop results for pages that were republished meanwhile.
function apply(project,results,{eventBus,checkedAt=new Date().toISOString(),write=true}={}) {
  const index = store.readIndex(project);
  if (!index) return null;
  const manifest = store.readManifest(project,index.currentVersionId), changedPageIds = [];
  index.basisChecks ||= {};
  for (const [id,result] of results) {
    const ref = manifest.pageRefs[id];
    if (!ref || ref.blobHash!==result.blobHash) continue;
    const before = JSON.stringify([index.stalePages[id] || null,index.basisChecks[id] || null]);
    if (result.changed?.length) {
      const prior = result.merge ? index.stalePages[id]?.changedFiles || [] : [];
      const changedFiles = [...new Set([...prior,...result.changed.map(key=>shown(index,key))])].sort();
      const same = index.stalePages[id]?.reason===result.reason && JSON.stringify(index.stalePages[id].changedFiles)===JSON.stringify(changedFiles);
      if (!same) index.stalePages[id] = {reason:result.reason || "workspace_modified",changedFiles,detectedAt:checkedAt};
      delete index.basisChecks[id];
    } else if (result.state) {
      if (result.clearStale) delete index.stalePages[id];
      else if (index.stalePages[id]) continue;
      index.basisChecks[id] = {blobHash:ref.blobHash,checkedAt,state:result.state,...(result.reason && {reason:result.reason})};
    }
    if (JSON.stringify([index.stalePages[id] || null,index.basisChecks[id] || null])!==before) changedPageIds.push(id);
  }
  index.lastCheckedAt = checkedAt;
  if (write || changedPageIds.length) saveIndex(project,index);
  try { graphDb.applyPageCheckResults(project,results,{index,storeMod:store}); } catch {}
  announce(project,index,changedPageIds,eventBus);
  return index;
}

// check-stale: re-read only the files each page recorded. Old pages stay "not verified".
async function checkPages(project,{pageIds,eventBus,roots:list}={}) {
  const checkedAt = new Date().toISOString();
  const index = store.readIndex(project);
  if (!index) return {checkedAt,stalePages:{},changedFiles:[],freshnessByPage:{}};
  const manifest = store.readManifest(project,index.currentVersionId);
  list ||= await roots.listRoots(project);
  const linked = new Set(list.map(r=>r.rootId)), results = new Map(), changedFiles = new Set();
  for (const [id,ref] of Object.entries(manifest.pageRefs)) {
    if ((pageIds && !pageIds.includes(id)) || !isBasis(ref)) continue;
    const basis = basisOf(project,manifest.versionId,id,ref);
    if (!basis) continue;
    const keys = Object.keys(basis.files);
    const unlinked = keys.some(key=>!linked.has(key.slice(0,key.indexOf(":"))));
    const changed = await roots.changedCited(list,basis);
    for (const key of changed) changedFiles.add(key);
    results.set(id,changed.length ? {blobHash:ref.blobHash,changed,reason:unlinked?"workspace_switched":"workspace_modified"}
      : {blobHash:ref.blobHash,clearStale:true,state:basis.verification==="verified"?"verified":"unknown",
        ...(basis.verification!=="verified" && {reason:"not_verified_at_generation"})});
  }
  const after = apply(project,results,{eventBus,checkedAt}) || index;
  let moduleChanges = {};
  try { moduleChanges = graphDb.getModuleChanges(project,{storeMod:store}); } catch {}
  return {checkedAt,stalePages:after.stalePages,changedFiles:[...changedFiles].sort(),freshnessByPage:freshness(project,{index:after}),moduleChanges};
}

// Runs and markup report files they wrote. A v2 page that cites one is changed; one whose scope
// holds it without citing it is uncertain. Old pages keep their scope rule.
function markChangedFiles(project,relPaths,{eventBus}={}) {
  const checkedAt = new Date().toISOString();
  const index = store.readIndex(project);
  if (!index) return {checkedAt,stalePages:{},changedFiles:[]};
  const manifest = store.readManifest(project,index.currentVersionId), results = new Map(), all = new Set();
  const add = (id,ref,result)=>{
    const prev = results.get(id);
    if (prev?.changed && !result.changed) return;
    if (prev?.changed && result.changed) prev.changed.push(...result.changed);
    else results.set(id,{blobHash:ref.blobHash,...result});
  };
  for (const item of relPaths) {
    const key = typeof item==="string"?item:item.path;
    const qualified = /^([^:]+):(.*)$/.exec(key);
    const file = qualified?qualified[2]:key, rootId = qualified?.[1] || item.rootId;
    if (ignored(file)) continue;
    for (const root of index.sourceRoots) {
      if (rootId && rootId!==root.rootId) continue;
      const full = root.rootId+":"+file;
      const ids = manifest.fileIndex[full]?.pageIds || [];
      for (const [id,ref] of Object.entries(manifest.pageRefs)) {
        if (!ref.blobHash) continue;
        if (isBasis(ref)) {
          const basis = basisOf(project,manifest.versionId,id,ref);
          if (basis && Object.hasOwn(basis.files,full)) { add(id,ref,{changed:[full],merge:true,reason:"workspace_modified"}); all.add(full); }
          else if (inScope(ref.scope,root.rootId,file)) add(id,ref,{state:"unknown",reason:"files_changed_in_scope"});
        } else if (ids.includes(id) || inScope(ref.scope,root.rootId,file)) {
          add(id,ref,{changed:[full],merge:true,reason:"workspace_modified"});
          all.add(full);
        }
      }
    }
  }
  const after = apply(project,results,{eventBus,checkedAt,write:false}) || index;
  try { graphDb.markFilesChangedInDb(project,relPaths,{storeMod:store}); } catch {}
  return {checkedAt,stalePages:after.stalePages,changedFiles:[...all].map(key=>shown(index,key)).sort()};
}

// Hints from the folder watcher: re-hash only cited files that were named; other
// files in a page's scope, Git branch moves and lost watchers make it uncertain.
async function hint(project,changes,{eventBus}={}) {
  const index = store.readIndex(project);
  if (!index) return;
  const manifest = store.readManifest(project,index.currentVersionId);
  const list = await roots.listRoots(project), byFolder = new Map();
  for (const [folder] of changes) {
    if (byFolder.has(folder)) continue;
    let real = null;
    try { real = await fs.promises.realpath(folder); } catch { /* An unlinked folder matches nothing. */ }
    byFolder.set(folder,list.find(r=>r.absPath===real) || null);
  }
  const results = new Map();
  for (const [id,ref] of Object.entries(manifest.pageRefs)) {
    if (!isBasis(ref)) continue;
    const basis = basisOf(project,manifest.versionId,id,ref);
    if (!basis) continue;
    const named = new Set();
    let reason = null;
    for (const [folder,name] of changes) {
      const root = byFolder.get(folder);
      if (!root) continue;
      if (!name) { reason ||= "watch_interrupted"; continue; }
      if (GIT_META.test(name)) {
        const was = basis.roots?.[root.rootId];
        if (was && root.branch!==was.branch) reason ||= "branch_changed";
        continue;
      }
      if (ignored(name)) continue;
      const key = root.rootId+":"+name;
      if (Object.hasOwn(basis.files,key)) named.add(key);
      else if (inScope(ref.scope,root.rootId,name)) reason ||= "files_changed_in_scope";
    }
    // Recheck the named cited files and the ones already found changed (a revert clears them).
    const previous = (index.stalePages[id]?.changedFiles || []).map(file=>(index.sourceRoots || []).length>1 ? file : list[0]?.rootId+":"+file);
    const recheck = [...new Set([...named,...previous])].filter(key=>Object.hasOwn(basis.files,key));
    if (!recheck.length && !reason) continue;
    const changed = recheck.length ? await roots.changedCited(list,{files:Object.fromEntries(recheck.map(key=>[key,basis.files[key]]))}) : [];
    if (changed.length) results.set(id,{blobHash:ref.blobHash,changed,reason:"workspace_modified"});
    else if (previous.length || reason) results.set(id,{blobHash:ref.blobHash,clearStale:previous.length>0,state:"unknown",reason:reason || "files_changed_in_scope"});
  }
  apply(project,results,{eventBus,write:false});
}

function createTracker(eventBus) {
  const watches = new Map();
  function entryFor(project) {
    const key = JSON.stringify([project.docsPath,project.codePaths]);
    const existing = watches.get(project.id);
    if (existing?.key===key) return existing;
    existing?.close();
    if (watches.size>=16) watches.values().next().value.close();
    let timer,closed = false,running = null;
    const pending = new Map(), folders = [...project.codePaths];
    const watcher = createFolderWatch({
      ignore:name=>ignored(name) && !GIT_META.test(name),
      onChange(folder,name) {
        pending.set(folder+"\0"+name,[folder,name]);
        schedule();
      }
    });
    // key() with an empty list starts the watcher and resets its named changes. It never walks.
    const consume = ()=>{ for (const folder of folders) watcher.key(folder,()=>[],0); };
    consume();
    const since = Date.now();
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(run,500);
      timer.unref?.();
    }
    function run() {
      if (closed || running) { if (!closed) schedule(); return; }
      const changes = [...pending.values()];
      pending.clear();
      consume();
      if (!changes.length) return;
      running = hint(project,changes,{eventBus}).catch(()=>{}).finally(()=>{ running = null; });
    }
    const state = {since,interrupted:()=>WATCHES && !folders.every(folder=>watcher.watching(folder))};
    watchState.set(project.id,state);
    const entry = {key,since,state,close(){
      closed = true;
      clearTimeout(timer);
      watcher.close();
      watches.delete(project.id);
      if (watchState.get(project.id)===state) watchState.delete(project.id);
    },settled:()=>running || Promise.resolve()};
    watches.set(project.id,entry);
    return entry;
  }
  return {
    watch(project){ return entryFor(project); },
    forget(project){ watches.get(project.id)?.close(); },
    settled(project){ return watches.get(project.id)?.settled() || Promise.resolve(); },
    close(){ for (const entry of [...watches.values()]) entry.close(); }
  };
}
module.exports = {freshness,recordBasis,checkPages,markChangedFiles,hint,createTracker};
