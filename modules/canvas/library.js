"use strict";
// The Canvases kept on this computer and the projects they are in.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { SHARED_CANVAS_DIRECTORY, SHARED_CANVAS_PROJECTS_FILE } = require("../../packages/platform/places.js");
const { CANVAS_PROJECT_ID_PATTERN, CANVAS_SNAPSHOT_ID_PATTERN, SHARED_CANVAS_REVISION_PATTERN } = require("./command/limits.js");
const { normalizeCanvasTheme } = require("./command/prompts.js");
const { canonicalSharedCanvasV1, canvasBundleToV1, plainObject, v1ToCanvasBundle, validSnapshotDataUrl } = require("./bundle.js");

const MAX_SHARED_CANVAS_BYTES = 96 * 1024 * 1024;
const DEFAULT_CANVAS_PROJECT_ID = "uncategorized";
function canvasSnapshotPath(id, metadata = false) {
  if (typeof id !== "string" || !CANVAS_SNAPSHOT_ID_PATTERN.test(id)) return null;
  const root=path.resolve(SHARED_CANVAS_DIRECTORY),
    target=path.resolve(root,`${id}${metadata?".meta":""}.json`);
  return target.startsWith(root+path.sep)?target:null;
}
function atomicJsonWrite(file, value) {
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const temporary=`${file}.${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temporary,JSON.stringify(value),{encoding:"utf8",flag:"wx",mode:0o600});
    fs.renameSync(temporary,file);
  } catch(error) {
    try { fs.unlinkSync(temporary); } catch {}
    throw error;
  }
}
function sharedCanvasFiles() {
  try {
    return fs.readdirSync(SHARED_CANVAS_DIRECTORY,{withFileTypes:true})
      .filter(entry=>entry.isFile()&&CANVAS_SNAPSHOT_ID_PATTERN.test(entry.name.replace(/\.meta\.json$/,""))&&entry.name.endsWith(".meta.json"))
      .map(entry=>entry.name.slice(0,-10));
  } catch { return []; }
}
function sharedCanvasMetadata(snapshot, projectId = DEFAULT_CANVAS_PROJECT_ID, identity = snapshot) {
  const logical=sharedCanvasLogicalSnapshot(snapshot,identity);
  return {
    version:snapshot.version??snapshot.bundleVersion??1,
    id:logical.id,
    createdAt:logical.createdAt,
    updatedAt:logical.updatedAt||logical.createdAt,
    name:logical.name,
    theme:logical.theme,
    projectId,
    ...(SHARED_CANVAS_REVISION_PATTERN.test(identity.revisionId||"")?{revisionId:identity.revisionId}:{}),
    ...(snapshot.extensions?.penechoDocument?.version===1&&validCanvasDocumentId(snapshot.extensions.penechoDocument.documentId)?{documentId:snapshot.extensions.penechoDocument.documentId}:{}),
    tileCount:logical.tiles.length,
    animationCount:logical.animations.length,
    widgetCount:logical.widgets.length,
    textBoxCount:logical.textBoxes.length,
    imageCount:logical.images.length,
    preview:logical.preview,
  };
}
function validCanvasDocumentId(value) {
  return typeof value==="string"&&value.length>0&&value.length<=128&&!/[\u0000-\u001f\u007f-\u009f]/.test(value);
}
function sharedCanvasLogicalSnapshot(snapshot, identity = snapshot) {
  return (snapshot?.version??snapshot?.bundleVersion??1)===2?canvasBundleToV1(snapshot,identity):snapshot;
}
function canonicalSharedCanvas(value, identity = value) {
  const version=value?.version??value?.bundleVersion??1;
  if(version===1)return canonicalSharedCanvasV1({...value,version:1});
  if(version!==2)return null;
  const logical=canvasBundleToV1(value,identity),canonical=logical&&canonicalSharedCanvasV1(logical);
  return canonical?v1ToCanvasBundle(canonical,value):null;
}
function sharedCanvasProjects() {
  const fallback={id:DEFAULT_CANVAS_PROJECT_ID,name:"Uncategorized",system:true,createdAt:0};
  try {
    const stored=JSON.parse(fs.readFileSync(SHARED_CANVAS_PROJECTS_FILE,"utf8")),projects=Array.isArray(stored?.projects)?stored.projects:[];
    const valid=projects.filter(project=>plainObject(project)&&CANVAS_PROJECT_ID_PATTERN.test(project.id)&&typeof project.name==="string"&&project.name.trim())
      .slice(0,99).map(project=>({id:project.id,name:project.name.trim().slice(0,48),system:false,createdAt:Number.isSafeInteger(project.createdAt)?project.createdAt:0}));
    return [fallback,...valid];
  } catch{return [fallback]}
}
function saveSharedCanvasProjects(projects) {
  atomicJsonWrite(SHARED_CANVAS_PROJECTS_FILE,{version:1,projects:projects.filter(project=>!project.system).map(project=>({id:project.id,name:project.name,createdAt:project.createdAt}))});
}
function sharedCanvasProject(id) {
  return sharedCanvasProjects().find(project=>project.id===id)||null;
}
function canonicalSharedCanvasMetadata(item,id) {
  if(!plainObject(item)||item.id!==id||!Number.isSafeInteger(item.createdAt)||!validSnapshotDataUrl(item.preview,new Set(["image/png","image/webp"]),2*1024*1024))return null;
  const updatedAt=Number.isSafeInteger(item.updatedAt)?item.updatedAt:item.createdAt,
    count=(key)=>item[key]===undefined?0:item[key];
  if(updatedAt<item.createdAt||["tileCount","animationCount","widgetCount","textBoxCount","imageCount"].some(key=>!Number.isSafeInteger(count(key))||count(key)<0))return null;
  return {
    version:item.version===2?2:1,id,createdAt:item.createdAt,updatedAt,
    name:typeof item.name==="string"?item.name.slice(0,48):"",theme:normalizeCanvasTheme(item.theme),
    projectId:sharedCanvasProject(item.projectId)?item.projectId:DEFAULT_CANVAS_PROJECT_ID,
    ...(SHARED_CANVAS_REVISION_PATTERN.test(item.revisionId||"")?{revisionId:item.revisionId}:{}),
    ...(validCanvasDocumentId(item.documentId)?{documentId:item.documentId}:{}),
    tileCount:count("tileCount"),animationCount:count("animationCount"),widgetCount:count("widgetCount"),textBoxCount:count("textBoxCount"),imageCount:count("imageCount"),preview:item.preview,
  };
}
function listSharedCanvases() {
  const items=[];
  for(const id of sharedCanvasFiles()) {
    const file=canvasSnapshotPath(id,true);
    try {
      const stat=fs.statSync(file);
      if(!stat.isFile()||stat.size>3*1024*1024)continue;
      const item=canonicalSharedCanvasMetadata(JSON.parse(fs.readFileSync(file,"utf8")),id);
      if(item)items.push(item);
    } catch {}
  }
  return items.sort((a,b)=>b.updatedAt-a.updatedAt);
}
function sharedCanvasListMetadata(item) {
  const {preview,...metadata}=item;
  return {...metadata,documentId:item.documentId||null,hasPreview:typeof preview==="string"&&preview.length>0};
}
function sharedCanvasLibraryPage(params) {
  const limit=Number(params.get("limit")||24), offset=Number(params.get("offset")||0),
    query=String(params.get("q")||"").trim().toLocaleLowerCase(), projectId=params.get("projectId"),
    sort=params.get("sort")||"modified";
  if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0||query.length>160||!["modified","created","name"].includes(sort))throw Object.assign(new Error("Invalid library page."),{status:400});
  const all=listSharedCanvases(), projectCounts={};
  for(const item of all)projectCounts[item.projectId]=(projectCounts[item.projectId]||0)+1;
  const items=all.filter(item=>(!projectId||projectId==="all"||item.projectId===projectId)&&(!query||item.name.toLocaleLowerCase().includes(query)));
  items.sort((a,b)=>(sort==="name"?a.name.localeCompare(b.name,params.get("locale")==="zh"?"zh-CN":"en",{numeric:true,sensitivity:"base"}):sort==="created"?b.createdAt-a.createdAt:b.updatedAt-a.updatedAt)||a.id.localeCompare(b.id));
  return {canvases:items.slice(offset,offset+limit).map(sharedCanvasListMetadata),projects:sharedCanvasProjects(),
    page:{total:items.length,totalAll:all.length,projectCounts,nextOffset:offset+limit<items.length?offset+limit:null}};
}
function readSharedCanvasPreview(id) {
  const file=canvasSnapshotPath(id,true);
  if(!file)throw Object.assign(new Error("Invalid canvas id."),{status:400});
  let metadata;
  try {
    const stat=fs.statSync(file);
    if(stat.isFile()&&stat.size<=3*1024*1024)metadata=canonicalSharedCanvasMetadata(JSON.parse(fs.readFileSync(file,"utf8")),id);
  } catch {}
  if(!metadata)throw Object.assign(new Error("Canvas preview was not found."),{status:404});
  return {preview:metadata.preview};
}
function listSharedCanvasProjects() {
  const canvases=listSharedCanvases();
  return sharedCanvasProjects().map(project=>{
    const members=canvases.filter(canvas=>canvas.projectId===project.id);
    return {...project,canvasCount:members.length,updatedAt:members.reduce((latest,canvas)=>Math.max(latest,canvas.updatedAt),project.createdAt||0)};
  }).sort((a,b)=>a.system?-1:b.system?1:b.updatedAt-a.updatedAt||a.name.localeCompare(b.name));
}
function createSharedCanvasProject(value) {
  const projects=sharedCanvasProjects(),name=typeof value?.name==="string"?value.name.trim().slice(0,48):"";
  if(!name)throw Object.assign(new Error("Project name is required."),{status:400});
  if(projects.length>=100)throw Object.assign(new Error("The PenEcho server can retain up to 100 canvas projects."),{status:409});
  const project={id:`project-${crypto.randomUUID()}`,name,system:false,createdAt:Date.now()};
  projects.push(project);
  saveSharedCanvasProjects(projects);
  return project;
}
function moveSharedCanvas(id,projectId) {
  if(!sharedCanvasProject(projectId))throw Object.assign(new Error("Canvas project was not found."),{status:404});
  const metadataFile=canvasSnapshotPath(id,true);
  if(!metadataFile)throw Object.assign(new Error("Invalid canvas id."),{status:400});
  let metadata;
  try{metadata=canonicalSharedCanvasMetadata(JSON.parse(fs.readFileSync(metadataFile,"utf8")),id)}catch{}
  if(!metadata)throw Object.assign(new Error("Canvas was not found."),{status:404});
  metadata.projectId=projectId;
  atomicJsonWrite(metadataFile,metadata);
  return metadata;
}
function renameSharedCanvas(id,value) {
  const name=typeof value==="string"?value.trim().slice(0,48):"";
  if(!name)throw Object.assign(new Error("Canvas name is required."),{status:400});
  const metadataFile=canvasSnapshotPath(id,true);
  if(!metadataFile)throw Object.assign(new Error("Invalid canvas id."),{status:400});
  let metadata;
  try{metadata=canonicalSharedCanvasMetadata(JSON.parse(fs.readFileSync(metadataFile,"utf8")),id)}catch{}
  if(!metadata)throw Object.assign(new Error("Canvas was not found."),{status:404});
  metadata.name=name;
  metadata.updatedAt=Date.now();
  atomicJsonWrite(metadataFile,metadata);
  return metadata;
}
function deleteSharedCanvasProject(id) {
  if(id===DEFAULT_CANVAS_PROJECT_ID)throw Object.assign(new Error("The Uncategorized project cannot be deleted."),{status:409});
  const projects=sharedCanvasProjects(),project=projects.find(item=>item.id===id);
  if(!project)throw Object.assign(new Error("Canvas project was not found."),{status:404});
  let moved=0;
  for(const canvas of listSharedCanvases())if(canvas.projectId===id){moveSharedCanvas(canvas.id,DEFAULT_CANVAS_PROJECT_ID);moved++}
  saveSharedCanvasProjects(projects.filter(item=>item.id!==id));
  return {id,movedTo:DEFAULT_CANVAS_PROJECT_ID,movedCanvasCount:moved};
}
function readSharedCanvas(id) {
  const file=canvasSnapshotPath(id);
  if(!file)throw Object.assign(new Error("Invalid canvas id."),{status:400});
  let stat;
  try{stat=fs.statSync(file)}catch{throw Object.assign(new Error("Canvas was not found."),{status:404})}
  if(!stat.isFile()||stat.size>MAX_SHARED_CANVAS_BYTES)throw Object.assign(new Error("Stored canvas is invalid."),{status:500});
  let metadata=null;
  try{metadata=canonicalSharedCanvasMetadata(JSON.parse(fs.readFileSync(canvasSnapshotPath(id,true),"utf8")),id)}catch{}
  const snapshot=canonicalSharedCanvas(JSON.parse(fs.readFileSync(file,"utf8")),metadata||{});
  if(!snapshot)throw Object.assign(new Error("Stored canvas is invalid."),{status:500});
  const details=metadata||sharedCanvasMetadata(snapshot,DEFAULT_CANVAS_PROJECT_ID);
  return snapshot.bundleVersion===2
    ?{...snapshot,id,createdAt:details.createdAt,updatedAt:details.updatedAt,name:details.name,projectId:details.projectId}
    :{
      ...snapshot,
      ...(metadata?{name:metadata.name,updatedAt:metadata.updatedAt}:{}),
      projectId:metadata?.projectId||DEFAULT_CANVAS_PROJECT_ID,
    };
}
// Each save has a revision. Canvases saved before revisions use one made from
// their last change, so a save that names the revision it starts from never
// replaces a newer one.
function sharedCanvasRevision(metadata) {
  return metadata.revisionId||`r-${metadata.updatedAt}`;
}
function sharedCanvasMetadataOf(id) {
  const file=canvasSnapshotPath(id,true);
  if(!file)return null;
  try{return canonicalSharedCanvasMetadata(JSON.parse(fs.readFileSync(file,"utf8")),id)}catch{return null}
}
function saveSharedCanvas(value, overwriteId = null, { baseRevisionId } = {}) {
  let existingMetadata=null;
  if(overwriteId)try{existingMetadata=canonicalSharedCanvasMetadata(JSON.parse(fs.readFileSync(canvasSnapshotPath(overwriteId,true),"utf8")),overwriteId)}catch{}
  if(baseRevisionId!==undefined&&existingMetadata&&sharedCanvasRevision(existingMetadata)!==baseRevisionId)throw Object.assign(new Error("This Canvas was saved elsewhere since this save started."),{status:409,code:"revision_conflict"});
  const now=Date.now(),suppliedId=value?.id??value?.manifest?.id,
    suppliedCreatedAt=Number(value?.createdAt??value?.manifest?.createdAt),
    suppliedUpdatedAt=Number(value?.updatedAt??value?.manifest?.updatedAt),
    identity={
      id:overwriteId||suppliedId||`${now}-${crypto.randomUUID()}`,
      createdAt:existingMetadata?.createdAt||(Number.isSafeInteger(suppliedCreatedAt)?suppliedCreatedAt:now),
      updatedAt:Number.isSafeInteger(suppliedUpdatedAt)?suppliedUpdatedAt:now,
      name:typeof value?.name==="string"?value.name:existingMetadata?.name||"",
      revisionId:crypto.randomUUID(),
    };
  if(overwriteId&&suppliedId&&suppliedId!==overwriteId)throw Object.assign(new Error("Canvas id does not match the request."),{status:400});
  if(identity.updatedAt<identity.createdAt)identity.updatedAt=now;
  const snapshot=canonicalSharedCanvas(value,identity);
  if(!snapshot)throw Object.assign(new Error("Invalid shared canvas snapshot."),{status:400});
  const logical=sharedCanvasLogicalSnapshot(snapshot,identity);
  if(overwriteId&&overwriteId!==logical.id)throw Object.assign(new Error("Canvas id does not match the request."),{status:400});
  const file=canvasSnapshotPath(logical.id),metadataFile=canvasSnapshotPath(logical.id,true),
    exists=fs.existsSync(file);
  if(overwriteId&&!exists)throw Object.assign(new Error("Canvas was not found."),{status:404});
  if(!overwriteId&&exists)throw Object.assign(new Error("A canvas with this id already exists."),{status:409});
  const serialized=JSON.stringify(snapshot);
  if(Buffer.byteLength(serialized,"utf8")>MAX_SHARED_CANVAS_BYTES)throw Object.assign(new Error("Shared canvas is too large."),{status:413});
  const requestedProjectId=typeof value.projectId==="string"?value.projectId:existingMetadata?.projectId||DEFAULT_CANVAS_PROJECT_ID;
  if(!sharedCanvasProject(requestedProjectId))throw Object.assign(new Error("Canvas project was not found."),{status:404});
  atomicJsonWrite(file,snapshot);
  try{atomicJsonWrite(metadataFile,sharedCanvasMetadata(snapshot,requestedProjectId,identity))}
  catch(error){
    if(!exists)try{fs.unlinkSync(file)}catch{}
    throw error;
  }
  return sharedCanvasMetadata(snapshot,requestedProjectId,identity);
}
function deleteSharedCanvas(id) {
  const file=canvasSnapshotPath(id),metadataFile=canvasSnapshotPath(id,true);
  if(!file)throw Object.assign(new Error("Invalid canvas id."),{status:400});
  if(!fs.existsSync(file)&&!fs.existsSync(metadataFile))throw Object.assign(new Error("Canvas was not found."),{status:404});
  for(const target of [file,metadataFile])try{fs.unlinkSync(target)}catch(error){if(error.code!=="ENOENT")throw error}
  return {id};
}

module.exports = { MAX_SHARED_CANVAS_BYTES, canvasSnapshotPath, atomicJsonWrite, sharedCanvasProjects, sharedCanvasProject, listSharedCanvases, sharedCanvasListMetadata, sharedCanvasLibraryPage, readSharedCanvasPreview, listSharedCanvasProjects, createSharedCanvasProject, moveSharedCanvas, renameSharedCanvas, deleteSharedCanvasProject, readSharedCanvas, sharedCanvasRevision, sharedCanvasMetadataOf, saveSharedCanvas, deleteSharedCanvas };
