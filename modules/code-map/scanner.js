"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const Git = require("../../packages/platform/git.js");
const {excluded} = require("./rank.js");

const sha = data => createHash("sha256").update(data).digest("hex");
const fingerprint = data => "sha256:"+sha(JSON.stringify(data));
const extensions = {
  js:"JavaScript",jsx:"JavaScript",mjs:"JavaScript",cjs:"JavaScript",ts:"TypeScript",tsx:"TypeScript",
  mts:"TypeScript",cts:"TypeScript",py:"Python",go:"Go",rs:"Rust",html:"HTML",css:"CSS",vue:"Vue",
  java:"Java",swift:"Swift",rb:"Ruby",c:"C",cpp:"C++",php:"PHP",kt:"Kotlin",cs:"C#",sh:"Shell"
};
const ignored = file => excluded(file) || /(^|\/)(?:\.claude|\.codex|\.venv|venv|\.next|\.work|target|\.idea|\.env(?:\..*)?|\.pytest_cache|\.tox)(?:\/|$)|\.(?:pyc|map|pem|key|zip|gz|pdf|png|jpg|jpeg|gif|webp|woff2?|mp[34]|exe|dylib|so|wasm|sqlite)$/i.test(file);
function inScope(scope,rootId,file) {
  return (!scope.rootId || scope.rootId===rootId) && (scope.paths || ["."]).some(dir=>{
    dir = dir.replace(/\/$/,"");
    return dir==="." || file===dir || file.startsWith(dir+"/");
  }) && !(scope.excludeGlobs || []).some(glob=>path.matchesGlob(file,glob));
}
// Never follow links, including directory links. Git supplies the ignore list, not file contents.
async function listFiles(root,scope,signal) {
  const {absPath,rootId,isGit} = root;
  let allowed;
  if (isGit) {
    const result = await Git.git(absPath,["ls-files","-z","--cached","--others","--exclude-standard","--","."],{maxBuffer:Infinity});
    signal?.throwIfAborted();
    if (!result.ok) throw Object.assign(new Error("Could not list the Git workspace."),{status:409,code:"SCAN_FAILED"});
    allowed = new Set();
    for (const file of result.stdout.split("\0")) {
      if (ignored(file) || !inScope(scope,rootId,file)) continue;
      allowed.add(file);
      for (let i=file.indexOf("/");i>=0;i=file.indexOf("/",i+1)) allowed.add(file.slice(0,i));
    }
  }
  const files = [], pending = [""];
  while (pending.length) {
    const dir = pending.pop();
    signal?.throwIfAborted();
    let handle;
    try { handle = await fs.promises.opendir(path.join(absPath,dir)); }
    catch (error) {
      if (!dir && unavailable(error)) return null;
      throw error;
    }
    for await (const entry of handle) {
      signal?.throwIfAborted();
      const file = dir ? dir+"/"+entry.name : entry.name;
      if (ignored(file) || (allowed && !allowed.has(file))) continue;
      if (entry.isDirectory()) pending.push(file);
      else if (entry.isFile() && inScope(scope,rootId,file)) {
        files.push(file);
      }
    }
  }
  return files.sort();
}

function matches(text,regex) {
  const names = new Set();
  for (const [,name] of text.matchAll(regex)) {
    if (name.length<=4096) names.add(name);
    if (names.size===128) break;
  }
  return [...names];
}
function symbols(language,text) {
  switch (language) {
    case "JavaScript": case "TypeScript": {
      const imports = matches(text,/\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)["']([^"'\n]+)["']/g);
      const names = matches(text,/\b(?:export\s+(?:default\s+)?(?:async\s+)?(?:const|let|var|function|class|interface|type|enum)\s+|(?:module\.)?exports\.)([\w$]+)/g);
      for (const [,list] of text.matchAll(/(?:export\s*|module\.exports\s*=\s*)\{([^}]{1,2048})\}/g)) {
        for (const part of list.split(",")) {
          const name = part.trim().split(/\s+as\s+/).pop().split(":")[0];
          if (/^[\w$]+$/.test(name)) names.push(name);
        }
      }
      return {imports,exports:[...new Set(names)].slice(0,128)};
    }
    case "Python": return {
      imports:matches(text,/^\s*(?:from|import)\s+([.\w]+)/gm),
      exports:matches(text,/^(?:async\s+)?(?:class|def)\s+([a-zA-Z]\w*)/gm)};
    case "Go": return {
      imports:matches(matches(text,/^\s*import\s+(\([^)]*\)|[^\n]+)/gm).join("\n"),/["`]([^"`\n]+)["`]/g),
      exports:matches(text,/^(?:func|type|var|const)\s+(?:\([^)]*\)\s*)?([A-Z]\w*)/gm)};
    case "Rust": return {
      imports:matches(text,/\b(?:use|mod)\s+([\w:]+)/g),
      exports:matches(text,/\bpub\s+(?:async\s+)?(?:fn|struct|enum|trait|type|mod|const|static)\s+(\w+)/g)};
    default: return {imports:[],exports:[]};
  }
}

async function readSource(root,file,signal) {
  signal?.throwIfAborted();
  const full = path.join(root.absPath,file);
  if (await fs.promises.realpath(full)!==full) throw new Error("Source path changed during scan");
  const handle = await fs.promises.open(full,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("Source path changed during scan");
    // Keep the symbol preview small while hashing every byte, including edits near EOF.
    const preview = 256*1024;
    const digest = createHash("sha256");
    const buffer = Buffer.allocUnsafe(Math.min(Math.max(stat.size,4096),preview));
    let text = "";
    let size = 0;
    for (;;) {
      signal?.throwIfAborted();
      const offset = size<buffer.length ? size : 0;
      const {bytesRead} = await handle.read(buffer,offset,buffer.length-offset,null);
      if (!bytesRead) {
        if (size<buffer.length) text = buffer.toString("utf8",0,size);
        break;
      }
      digest.update(buffer.subarray(offset,offset+bytesRead));
      size += bytesRead;
      if (size===buffer.length) text = buffer.toString("utf8");
    }
    const ext = path.extname(file).slice(1).toLowerCase();
    const language = Object.hasOwn(extensions,ext)?extensions[ext]:"Other";
    const parsed = symbols(language,text);
    const row = {rootId:root.rootId,path:file,language,...parsed,
      isEntry:/(?:^|\/)(?:bin\/[^/]+|(?:main|index|cli|server|app|router|routes|http|__main__)\.\w+)$/.test(file),
      inboundRefCount:/^(JavaScript|TypeScript|Python|Go|Rust)$/.test(language) && size<=preview?0:null};
    if (path.basename(file)==="package.json") {
      try {
        const {main,bin} = JSON.parse(text);
        row.mains = [main,...(typeof bin==="string"?[bin]:Object.values(bin || {}))].filter(x=>typeof x==="string");
      } catch { /* An incomplete manifest is still fingerprinted. */ }
    }
    if (file==="go.mod") root.module = text.match(/^module\s+(\S+)/m)?.[1];
    return {row,hash:digest.digest("hex")};
  } finally { await handle.close(); }
}

function resolveImports(root,rows) {
  const byPath = new Map(rows.map(row=>[row.path,row])), packages = new Map();
  for (const row of rows) if (row.language==="Go") {
    const dir = path.posix.dirname(row.path);
    if (!packages.has(dir)) packages.set(dir,[]);
    packages.get(dir).push(row);
  }
  for (const row of rows) {
    const dir = path.posix.dirname(row.path), targets = new Set();
    const add = (base,suffixes)=>{
      for (const suffix of suffixes) {
        const hit = byPath.get(base+suffix);
        if (hit) { targets.add(hit); return hit; }
      }
    };
    const js = ["",".ts",".tsx",".js",".jsx",".mjs",".cjs",".mts",".cts","/index.ts","/index.js","/index.tsx","/index.jsx"];
    for (const file of row.mains || []) {
      const entry = add(path.posix.join(dir,file),js);
      if (entry) entry.isEntry = true;
    }
    targets.clear();
    for (const spec of row.imports) {
      if (row.language==="Python") {
        const dots = spec.match(/^\.+/)?.[0].length || 0;
        const file = spec.slice(dots).replaceAll(".","/");
        add(dots?path.posix.join(dir,"../".repeat(dots-1),file):file,[".py","/__init__.py"]);
      } else if (row.language==="Rust") {
        if (spec.length>1024) continue;
        const parts = spec.split("::").slice(0,64), base = parts[0]==="crate" ? (row.path.startsWith("src/")?"src":".") : dir;
        if (["crate","self"].includes(parts[0])) parts.shift();
        while (parts.length && !add(path.posix.join(base,...parts),[".rs","/mod.rs"])) parts.pop();
      } else if (row.language==="Go") {
        const pkg = root.module && spec.startsWith(root.module+"/") ? spec.slice(root.module.length+1) : spec;
        for (const hit of packages.get(pkg) || []) targets.add(hit);
      } else if (spec.startsWith(".")) {
        const file = path.posix.join(dir,spec);
        if (!add(file,js) && file.endsWith(".js")) add(file.slice(0,-3),[".ts",".tsx"]);
      }
    }
    for (const hit of targets) if (hit!==row && hit.inboundRefCount!=null) hit.inboundRefCount++;
  }
}

async function dirtyCount(absPath,signal) {
  const status = await Git.git(absPath,["status","--porcelain=v1","-z","--no-renames","--untracked-files=all","--","."],{maxBuffer:Infinity});
  signal?.throwIfAborted();
  return status.ok ? status.stdout.split("\0").filter(line=>line && !ignored(line.slice(3))).length : null;
}

function unavailable(error) {
  return ["ENOENT","ENOTDIR","EACCES","EPERM","ELOOP"].includes(error.code);
}
function noCode() {
  throw Object.assign(new Error("Link a readable source code folder first."),{status:409,code:"NO_CODE"});
}
async function readableRoots(project) {
  const roots = new Set();
  for (const folder of project.codePaths) {
    try {
      const dir = await fs.promises.realpath(folder);
      if (!(await fs.promises.stat(dir)).isDirectory()) continue;
      await fs.promises.access(dir,fs.constants.R_OK | fs.constants.X_OK);
      roots.add(dir);
    } catch (error) {
      if (!unavailable(error)) throw error;
    }
  }
  return [...roots];
}

async function scanScope(project,scope={}, {signal}={}) {
  const sourceRoots = [], fileHashes = {}, gitHeads = {}, rows = [];
  signal?.throwIfAborted();
  for (const absPath of await readableRoots(project)) {
    signal?.throwIfAborted();
    const rootId = "r_"+sha(absPath).slice(0,8);
    const isGit = await Git.isRepo(absPath);
    signal?.throwIfAborted();
    const [branch,head] = isGit ? await Promise.all([Git.currentBranch(absPath),Git.headOf(absPath)]) : ["",""];
    signal?.throwIfAborted();
    const root = {rootId,absPath,label:path.basename(absPath),isGit,branch,head,dirtyFiles:0};
    if (isGit) root.dirtyFiles = await dirtyCount(absPath,signal);
    const selected = !scope.rootId || scope.rootId===rootId;
    const files = selected ? await listFiles(root,scope,signal) : [];
    if (!files) continue;
    sourceRoots.push(root);
    gitHeads[rootId] = head;
    if (!selected) continue;
    const local = [], hashes = [];
    for (let i=0;i<files.length;i+=12) {
      const batch = await Promise.all(files.slice(i,i+12).map(file=>readSource(root,file,signal)));
      signal?.throwIfAborted();
      for (const {row,hash} of batch) {
        fileHashes[rootId+":"+row.path] = hash;
        hashes.push([row.path,hash]);
        local.push(row);
      }
    }
    resolveImports(root,local);
    delete root.module;
    root.treeFingerprint = fingerprint([rootId,branch,head,hashes]);
    for (const row of local) rows.push(row);
  }
  if (!sourceRoots.length) noCode();
  const selected = sourceRoots.filter(r=>r.treeFingerprint);
  const treeFingerprint = selected.length===1 ? selected[0].treeFingerprint : fingerprint(selected.map(r=>r.treeFingerprint));
  return summarize({treeFingerprint,gitHeads,sourceRoots,fileHashes},rows,scope);
}

// Keep whole-root provenance on the manifest even when only a child is being built.
function scopedFingerprint(scan,scope) {
  if (!scope.rootId) return scan.treeFingerprint;
  const root = scan.sourceRoots.find(r=>r.rootId===scope.rootId);
  if (!root) return null;
  const hashes = [];
  for (const [key,hash] of Object.entries(scan.fileHashes)) {
    const file = key.slice(root.rootId.length+1);
    if (key.startsWith(root.rootId+":") && inScope(scope,root.rootId,file)) hashes.push([file,hash]);
  }
  hashes.sort(([a],[b])=>a<b?-1:a>b?1:0);
  return fingerprint([root.rootId,root.branch,root.head,hashes]);
}
function selectScope(scan,scope) {
  if (!scope.rootId) return scan;
  const treeFingerprint = scopedFingerprint(scan,scope);
  if (!treeFingerprint) throw Object.assign(new Error("Source folder changed. Refresh the overview."),{status:409,code:"STALE_CONFLICT"});
  const rows = [...scan.files.values()].filter(r=>inScope(scope,r.rootId,r.path));
  const fileHashes = {};
  for (const r of rows) {
    const key = r.rootId+":"+r.path;
    fileHashes[key] = scan.fileHashes[key];
  }
  return summarize({treeFingerprint,fileHashes,sourceRoots:scan.sourceRoots,gitHeads:scan.gitHeads},rows,scope);
}
function summarize({treeFingerprint,gitHeads,sourceRoots,fileHashes},rows,scope) {
  const counts = new Map(), dirs = new Map();
  for (const row of rows) {
    counts.set(row.language,(counts.get(row.language)||0)+1);
    const prefix = (scope.paths || []).map(p=>p.replace(/\/$/,"")+"/").find(p=>row.path.startsWith(p)) || "";
    const rest = row.path.slice(prefix.length);
    const dir = prefix+(rest.includes("/")?rest.split("/")[0]+"/":rest);
    const key = row.rootId+":"+dir;
    if (!dirs.has(key)) dirs.set(key,{rootId:row.rootId,path:dir,fileCount:0});
    dirs.get(key).fileCount++;
  }
  const languages = Array.from(counts,([name,count])=>({name,count})).sort((a,b)=>b.count-a.count);
  const topDirs = [...dirs.values()].sort((a,b)=>b.fileCount-a.fileCount).slice(0,160);
  const entries = rows.filter(r=>r.isEntry).slice(0,160).map(({rootId,path})=>({rootId,path}));
  const hubFiles = rows.slice().sort((a,b)=>(b.inboundRefCount??-1)-(a.inboundRefCount??-1)).slice(0,60);
  return {treeFingerprint,gitHeads,sourceRoots,fileCount:rows.length,languages,topDirs,entries,hubFiles,fileHashes,
    files:new Map(rows.map(r=>[r.rootId+":"+r.path,r]))};
}
// Ask Git only about unknown names. Tracked files can match ignore rules,
// and a removed directory may contain files that were in the baseline.
async function allIgnored(root,names) {
  if (!root.isGit) return false;
  for (let i=0;i<names.length;i+=128) {
    const batch = names.slice(i,i+128);
    const result = await Git.git(root.absPath,["check-ignore","-v","--",...batch]);
    if (!result.ok) return false;
    const lines = result.stdout.trimEnd().split("\n");
    if (lines.length!==batch.length || lines.some(line=>!/^.*:\d+:(?!!).*\t/.test(line))) return false;
  }
  return true;
}
async function refreshHashes(scan,changes) {
  const unknown = new Map(), edits = [];
  for (const [folder,file] of changes) {
    if (!file || /^\.git\/(HEAD|refs\/|packed-refs|index$|info\/exclude$)/.test(file)) return null;
    if (ignored(file)) continue;
    const root = scan.sourceRoots.find(r=>r.absPath===folder);
    if (!root) return null;
    const key = root.rootId+":"+file;
    if (scan.fileHashes[key]) {
      if (file.endsWith(".gitignore") || edits.length>=64) return null;
      edits.push({root,file,key});
    } else {
      if (!unknown.has(root)) unknown.set(root,new Set());
      unknown.get(root).add(file);
    }
  }
  for (const [root,names] of unknown) {
    if (!await allIgnored(root,[...names])) return null;
    for (const key in scan.fileHashes) {
      if (!key.startsWith(root.rootId+":")) continue;
      const file = key.slice(root.rootId.length+1);
      for (let i=file.indexOf("/");i>=0;i=file.indexOf("/",i+1)) {
        if (names.has(file.slice(0,i))) return null;
      }
    }
  }
  if (!edits.length) return scan;
  const fileHashes = {...scan.fileHashes};
  for (const {root,file,key} of edits) {
    try { fileHashes[key] = (await readSource(root,file)).hash; }
    catch { return null; }
  }
  const next = {...scan,fileHashes,sourceRoots:[]};
  for (const root of scan.sourceRoots) {
    if (!edits.some(edit=>edit.root===root)) { next.sourceRoots.push(root); continue; }
    const treeFingerprint = scopedFingerprint({...scan,fileHashes},{rootId:root.rootId});
    const dirtyFiles = root.isGit ? await dirtyCount(root.absPath) : 0;
    next.sourceRoots.push({...root,treeFingerprint,dirtyFiles});
  }
  const roots = next.sourceRoots.map(root=>root.treeFingerprint);
  next.treeFingerprint = roots.length===1?roots[0]:fingerprint(roots);
  return next;
}
module.exports = {readableRoots,scanScope,selectScope,scopedFingerprint,refreshHashes,inScope,ignored};
