"use strict";
// Noticing that a Workflow changed on disk, without reading it.
const fs = require("node:fs");
const path = require("node:path");
const { CHALLENGER_FOLDERS } = require("./rules.js");

function addNoticing(flows) {
  function invalidateCache(dir = "") {
    flows.allCache = null;
    if (dir) flows.entryCache.delete(dir);
    else flows.entryCache.clear();
  }

  function isRealDir(dir) {
    try { return fs.lstatSync(dir).isDirectory(); } catch { return false; }
  }

  function statFileSig(file) {
    if (!file) return "";
    try {
      const st = fs.statSync(file);
      return st.isFile() ? `${st.mtimeMs}:${st.size}:${st.ino}` : "";
    } catch { return ""; }
  }

  function statDirSig(dir) {
    if (!dir) return "";
    try {
      const st = fs.statSync(dir);
      return st.isDirectory() ? `${st.mtimeMs}:${st.ino}` : "";
    } catch { return ""; }
  }

  function sharedHelperDirsSig() {
    return [
      statDirSig(path.join(flows.sharedDir, "skills")),
      ...CHALLENGER_FOLDERS.map(folder => statDirSig(path.join(flows.sharedDir, folder))),
      statDirSig(flows.userSkillsDir),
      ...(flows.directory ? CHALLENGER_FOLDERS.map(folder => statDirSig(path.join(flows.directory, folder))) : []),
    ].join("|");
  }

  function entrySig(entry) {
    return [
      statFileSig(path.join(entry.dir, "workflow.md")),
      entry.source === "market" ? statFileSig(path.join(entry.dir, ".source.json")) : "",
      statDirSig(path.join(entry.dir, "skills")),
      ...CHALLENGER_FOLDERS.map(folder => statDirSig(path.join(entry.dir, folder))),
      sharedHelperDirsSig(),
    ].join("|");
  }

  function sourceDirsSig() {
    return [
      statDirSig(flows.shippedDir),
      statDirSig(flows.marketDir),
      statDirSig(flows.mineDir),
      sharedHelperDirsSig(),
    ].join("|");
  }
  Object.assign(flows, { invalidateCache, isRealDir, statFileSig, entrySig, sourceDirsSig });
}

module.exports = { addNoticing };
