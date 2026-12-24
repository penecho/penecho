"use strict";
// The folders Workflows are kept in.
const fs = require("node:fs");
const path = require("node:path");
const { BUNDLE_PATH_RE, CHALLENGER_FOLDERS, HELPER_ID_RE } = require("./rules.js");
const { parseHelperFile } = require("./read.js");

const SHIPPED_DIR = path.join(__dirname, "../library");
const SHARED_DIR = path.join(SHIPPED_DIR, "_shared");
// ---------- Filesystem helpers ----------

function readDirSafe(dir) {
  try { return fs.readdirSync(dir, { withFileTypes:true }); } catch { return []; }
}
function readFileSafe(file) {
  try { return fs.readFileSync(file, "utf8"); } catch { return null; }
}
function readJsonSafe(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive:true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text, "utf8");
  fs.renameSync(tmp, file);
}
function listWorkflowFiles(wfDir) {
  const out = [];
  const top = readDirSafe(wfDir);
  for (const ent of top) {
    if (ent.name.startsWith(".")) continue;
    if (ent.isFile() && (ent.name === "workflow.md" || ent.name === "README.md" || ent.name === "NOTICE.md")) {
      const text = readFileSafe(path.join(wfDir, ent.name));
      if (text !== null) out.push({ path:ent.name, text });
    } else if (ent.isDirectory() && (ent.name === "skills" || CHALLENGER_FOLDERS.includes(ent.name) || ent.name === "licenses")) {
      const subDir = path.join(wfDir, ent.name);
      for (const sub of readDirSafe(subDir)) {
        if (!sub.isFile() || sub.name.startsWith(".")) continue;
        const rel = `${ent.name}/${sub.name}`;
        if (!BUNDLE_PATH_RE.test(rel)) continue;
        const text = readFileSafe(path.join(subDir, sub.name));
        if (text !== null) out.push({ path:rel, text });
      }
    }
  }
  out.sort((a, b) => (a.path === "workflow.md" ? -1 : b.path === "workflow.md" ? 1 : a.path.localeCompare(b.path)));
  return out;
}
function readHelperFolder(dir, kind) {
  const map = new Map();
  for (const ent of readDirSafe(dir)) {
    if (!ent.isFile() || !ent.name.endsWith(".md") || ent.name.startsWith(".") || ent.name.startsWith("_")) continue;
    const id = ent.name.slice(0, -3);
    if (!HELPER_ID_RE.test(id)) continue;
    const text = readFileSafe(path.join(dir, ent.name));
    if (text === null) continue;
    const parsed = parseHelperFile(text, { kind, expectedId:id });
    map.set(id, { ...parsed, id, raw:text, filePath:path.join(dir, ent.name) });
  }
  return map;
}
// Prefer the new spelling when both folders contain the same id.
function bundledChallengerFiles(files) {
  const result = new Map();
  for (const file of files) {
    if (typeof file?.path !== "string" || typeof file.text !== "string") continue;
    const match = file.path.match(/^(challengers|second-opinions)\/([a-z0-9-]{1,64})\.md$/);
    if (match && (match[1] === "challengers" || !result.has(match[2]))) result.set(match[2], file.text);
  }
  return result;
}
function loadSharedHelpers() {
  return {
    skills:readHelperFolder(path.join(SHARED_DIR, "skills"), "skill"),
    secondOpinions:new Map(CHALLENGER_FOLDERS.slice().reverse().flatMap(folder => [...readHelperFolder(path.join(SHARED_DIR, folder), "second-opinion")])),
  };
}
// ---------- Store ----------

const PLAYBOOK_TO_WORKFLOWS = {
  feature:["large-feature", "coding"],
  fix:["small-bug-fix", "quick-bug-fix"],
  design:["ui-design", "quick-design"],
  learning:["study"],
  slides:["slides"],
  research:["research"],
  data:["data"],
  document:["document"],
};

module.exports = { SHIPPED_DIR, SHARED_DIR, readDirSafe, readFileSafe, readJsonSafe, writeAtomic, listWorkflowFiles, bundledChallengerFiles, loadSharedHelpers, PLAYBOOK_TO_WORKFLOWS };
