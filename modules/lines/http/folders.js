"use strict";
// Folders on this computer: reached once, so the system asks for them in one go, and the example projects' own.
const fs = require("node:fs");
const path = require("node:path");
const { purgeOwnedExampleDirs } = require("../../projects/examples.js");

// A deleted example takes the folders PenEcho made for it. Nothing outside PenEcho's examples folder is touched.
function removeExampleFolders(store, project, root) {
  if (!project?.example) return;
  purgeOwnedExampleDirs(store, project, root);
}
// On a Mac the first look into Documents, Desktop or Downloads waits until the person answers macOS's question about it, and the
// desktop app's window is served by this thread: kept waiting about 15 seconds, the window cannot load at all.
// Each folder is looked into here off that thread, one at a time, so the question holds one of Node's helper threads instead.
// Answered either way, the folder then reads as before, allowed or refused at once. A folder not made yet is asked about by its parent.
async function reachFolders(folders) {
  for (const folder of new Set(folders.filter(f => typeof f === "string" && path.isAbsolute(f)))) {
    for (let at = folder; ; at = path.dirname(at)) {
      try { await (await fs.promises.opendir(at)).close(); break; }
      catch (error) { if (error.code !== "ENOENT" || path.dirname(at) === at) break; }
    }
  }
}

module.exports = { removeExampleFolders, reachFolders };
