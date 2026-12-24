"use strict";
// Source roots and the files a map page cites (plan §4 I4). Nothing here lists
// a folder: roots come from the linked paths, and only cited files are read.
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const Git = require("../../packages/platform/git.js");
const {readableRoots} = require("./scanner.js");

const sha = data => createHash("sha256").update(data).digest("hex");
const keyOf = (rootId,file) => rootId+":"+file;
const conflict = message => Object.assign(new Error(message),{code:"STALE_CONFLICT",status:409,state:"stale_conflict"});

// rootId = "r_"+sha256(realpath).slice(0,8), the same id the scanner gave v1 pages.
async function listRoots(project) {
  const roots = [];
  for (const absPath of await readableRoots(project)) {
    const isGit = await Git.isRepo(absPath);
    const [branch,head] = isGit ? await Promise.all([Git.currentBranch(absPath),Git.headOf(absPath)]) : ["",""];
    roots.push({rootId:"r_"+sha(absPath).slice(0,8),absPath,label:path.basename(absPath),isGit,branch:branch || "",head:head || ""});
  }
  return roots;
}

// Hash one cited file without following a link at its end, and only inside its root.
// ctimeMs is the latest change time seen around the read; it cannot be set back by a program.
async function readCited(root,file) {
  const full = path.join(root.absPath,file);
  const real = await fs.promises.realpath(full);
  const rel = path.relative(root.absPath,real);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw Object.assign(new Error("Path escapes its source root: "+file),{code:"ESCAPE"});
  const handle = await fs.promises.open(real,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const before = await handle.stat();
    if (!before.isFile()) throw Object.assign(new Error("Not a file: "+file),{code:"ENOTFILE"});
    const digest = createHash("sha256"), buffer = Buffer.allocUnsafe(256*1024);
    for (;;) {
      const {bytesRead} = await handle.read(buffer,0,buffer.length,null);
      if (!bytesRead) break;
      digest.update(buffer.subarray(0,bytesRead));
    }
    const after = await handle.stat();
    return {hash:"sha256:"+digest.digest("hex"),ctimeMs:Math.max(before.ctimeMs,after.ctimeMs)};
  } finally { await handle.close(); }
}
const gone = error => ["ENOENT","ENOTDIR","ELOOP","EACCES","EPERM","ESCAPE","ENOTFILE"].includes(error.code);

// evidence: [{rootId,path,observedSha256?}] (page.evidence and page.inputs).
// "verified" only when every cited file has the agent's read-time SHA-256 and it
// matches the bytes here. Otherwise the basis only records what the server saw:
// verification "unknown" (plan §6).
async function basisOf(roots,evidence) {
  const files = {}, byRoot = new Map(roots.map(r=>[r.rootId,r]));
  let verified = evidence.length>0;
  for (const item of evidence) {
    const key = keyOf(item.rootId,item.path);
    const root = byRoot.get(item.rootId);
    if (!root) throw conflict("A source folder was unlinked while generating. Retry to refresh.");
    let read;
    try { read = await readCited(root,item.path); }
    catch (error) {
      if (gone(error)) throw conflict("A cited file disappeared while generating. Retry to refresh.");
      throw error;
    }
    if (Object.hasOwn(files,key) && files[key]!==read.hash) throw conflict("Source files changed while generating. Retry to refresh.");
    files[key] = read.hash;
    if (!item.observedSha256 || "sha256:"+item.observedSha256!==read.hash) verified = false;
  }
  return {at:new Date().toISOString(),roots:Object.fromEntries(roots.map(r=>[r.rootId,{branch:r.branch || "",head:r.head || ""}])),
    files,verification:verified?"verified":"unknown"};
}

// Keys ("rootId:path") whose current bytes differ from the basis, are gone, or whose root is no longer linked.
async function changedCited(roots,basis) {
  const changed = [], byRoot = new Map(roots.map(r=>[r.rootId,r]));
  for (const [key,hash] of Object.entries(basis?.files || {})) {
    const sep = key.indexOf(":"), root = byRoot.get(key.slice(0,sep));
    if (!root) { changed.push(key); continue; }
    try { if ((await readCited(root,key.slice(sep+1))).hash!==hash) changed.push(key); }
    catch (error) { if (!gone(error)) throw error; changed.push(key); }
  }
  return changed;
}

// Paths Git ignores, one `git check-ignore` per Git root (batched for long lists).
// Tracked files are never reported, as Git itself treats them.
async function ignoredCited(roots,evidence) {
  const out = [];
  for (const root of roots) {
    if (!root.isGit) continue;
    const names = [...new Set(evidence.filter(e=>e.rootId===root.rootId).map(e=>e.path))];
    for (let i=0;i<names.length;i+=256) {
      const batch = names.slice(i,i+256);
      const result = await Git.git(root.absPath,["-c","core.quotePath=false","check-ignore","--",...batch]);
      // Exit 1: nothing ignored. Anything other than 0 or 1 is a Git failure, not a finding.
      if (!result.ok && result.code!==1) throw Object.assign(new Error("Git could not check ignored files."),{code:"GIT_FAILED",status:502});
      const hits = new Set(result.stdout.split("\n").filter(Boolean));
      for (const name of batch) if (hits.has(name)) out.push(roots.length>1 ? keyOf(root.rootId,name) : name);
    }
  }
  return out;
}

module.exports = {listRoots,basisOf,changedCited,ignoredCited,readCited};
