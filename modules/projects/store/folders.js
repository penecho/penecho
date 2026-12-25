"use strict";
// Which folder a path really is, and which folders may hold a project.
const fs = require("node:fs");
const path = require("node:path");
const L = require("../layout.js");
const { failure } = require("../../../packages/platform/failure.js");

// One system call, where fs.realpathSync looks at every folder on the way. Read for every file PenEcho opens, so it counts.
const realpath = fs.realpathSync.native || fs.realpathSync;
// New destinations may not exist yet. Resolve their nearest existing parent without caching;
// a dangling link or an unreadable parent is an error, never an empty destination.
function projectFolder(folder) {
  const tail = [];
  try {
    let at = folder;
    while (!fs.lstatSync(at, { throwIfNoEntry:false })) {
      tail.unshift(path.basename(at));
      const parent = path.dirname(at);
      if (parent === at) throw new Error("No existing parent");
      at = parent;
    }
    const real = realpath(at);
    if (!fs.statSync(real).isDirectory()) throw new Error("Not a directory");
    return path.join(real, ...tail);
  } catch { throw failure("BAD_FOLDER", "PenEcho cannot use this folder. Choose a folder with an accessible parent, not a file or a broken link."); }
}
const insideFolder = (root, folder) => {
  const rel = path.relative(root, folder);
  return !rel || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};
function sameFolder(a, b) {
  if (a === b) return true;
  const one = fs.statSync(a, { throwIfNoEntry:false }), two = fs.statSync(b, { throwIfNoEntry:false });
  return Boolean(one && two && one.dev === two.dev && one.ino === two.ino);
}
function containsFolder(root, folder) {
  if (insideFolder(root, folder)) return true;
  // On a case-insensitive filesystem native realpath may retain the typed case.
  for (let at = folder; ; at = path.dirname(at)) {
    if (sameFolder(root, at)) return true;
    if (path.dirname(at) === at) return false;
  }
}
function isProjectFolder(folder) {
  const layout = L.readState(folder);
  if (layout && [1, 2].includes(layout.version)) return true;
  let memory;
  try { memory = fs.readFileSync(path.join(folder, "MEMORY.md"), "utf8"); }
  catch (error) { if (error.code === "ENOENT" || error.code === "ENOTDIR") return false; throw failure("BAD_FOLDER", "PenEcho cannot check this folder. Choose a folder you can read."); }
  return /^---\r?\n[\s\S]*?\bproject:[^\r\n]+[\s\S]*?\r?\n---/.test(memory) &&
    /^# Project memory\s*$/m.test(memory) && (memory.includes(".penecho/memory") ||
      [L.LINES, L.TOPICS].some(name => fs.statSync(path.join(folder, name), { throwIfNoEntry:false })?.isDirectory()));
}
// Even so it costs about 25 µs on macOS, and a project's state opens a thousand files: a folder's real path is kept for a second.
const FOLDER_MS = 1000, folders = new Map();
function realFolder(folder) {
  const hit = folders.get(folder), now = Date.now();
  if (hit && now - hit.at < FOLDER_MS) return hit.real;
  if (folders.size > 20000) folders.clear();
  const real = realpath(folder);
  folders.set(folder, { real, at:now });
  return real;
}
// The folder a project of the list is in, also while that folder cannot be reached.
function registeredFolder(folder) {
  try { return { root:projectFolder(folder), resolved:true }; }
  catch {
    try { return { root:path.resolve(folder), resolved:false }; }
    catch { return null; }
  }
}

module.exports = { realpath, projectFolder, insideFolder, sameFolder, containsFolder, isProjectFolder, FOLDER_MS, realFolder, registeredFolder, folders };
