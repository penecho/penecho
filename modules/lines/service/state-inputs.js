"use strict";
// What a project's state is made from, and how long an answer made from it stays good.
const { createHash } = require("node:crypto");
const F = require("../../projects/format.js");
const { appendedTo } = require("../../projects/task-changes.js");
const { createShelfIndex } = require("../../projects/shelf-index.js");

// A project's state is made again when something it is made from changes (S1). A folder's list of files is taken again after a
// second for a page (what a page could be given before: an answer a second old), four for the list of projects; idle projects
// keep their cached state until an input changes or a pending disk review reaches STALE_REVIEW_MS.
const STATE_FRESH_MS = 1000, LIST_FRESH_MS = 4000, KEEP_STATE_MS = 2 * 60000, WARM_STATE_LRU = 6;
// Below this size the ordinary light response often includes the whole project.
const STARTUP_MIN_LINES = 250;
// An active line kept from an earlier state is made again after 15 to 30 minutes as a safety net for rare external changes
// (installed desktop apps, files inside codePaths, links to another line's folder). Archived lines never expire on a timer (keptLines).
const LINE_MOST_MS = 15 * 60000;
// A disk-stored review that has been "reviewing" longer than this without an in-memory runner is shown as stopped.
const STALE_REVIEW_MS = 16 * 60 * 1000;
// What of a project's own record its state, and its lines, are not made from: when it was opened and which id comes next change all day
// long, and made every line of it again each time (PE-1132).
const STATE_BLIND = new Set(["lastOpenedAt", "seq"]);
// The first watch records skill migration on the project. That changes project
// settings but none of the Lines, including rows saved before the watch ran.
const LINE_BLIND = new Set([...STATE_BLIND, "pinned", "color", "archived", "archivedAt", "favoriteFiles", "lineOrder", "lineSort",
  "skillsMigrated", "canvasSkillFolders", "memorySkillFolders"]);
const recordOf = (project, blind) => JSON.stringify(project, (key, value) => (blind.has(key) ? undefined : value));
// The id of a folder's list of files: which files there are, not when they changed (filesSince).
const filesKeys = new WeakMap();
// The files each line links to, with their size and time (lineFrom), for the ones the folder's list did not reach.
const LINKED = new WeakMap();
// The lines a line's Works name in their results, and whether each was a line when this line was made (lineFrom). The only way a
// line depends on the other lines: a new line changes one line's outputs only when that one named it, so only that one is made again.
const LINE_DEPS = new WeakMap();
// The earliest timestamp at which a disk-stored "reviewing" entry on a line will cross STALE_REVIEW_MS (lineFrom).
const REVIEW_DEADLINE = new WeakMap();
// An object's own number, for a key made of what something is made from.
const objectIds = new WeakMap();
let objectCount = 0;
const objectId = value => { if (!value || typeof value !== "object") return 0; let id = objectIds.get(value); if (!id) objectIds.set(value, id = ++objectCount); return id; };
// A list of files as one text: which files, and each one's time and size.
const listSigs = new WeakMap();
function listSig(files) {
  const hit = listSigs.get(files);
  if (hit) return hit.sig;
  // A named addition extends the exact bytes of the previous inventory.
  // Copy the running hash so divergent readers cannot alter that prefix.
  const previous = appendedTo(files), prefix = previous && listSigs.get(previous);
  const hash = prefix ? prefix.hash.copy() : createHash("sha1");
  for (let i = prefix ? previous.length : 0; i < files.length; i++) {
    const f = files[i];
    hash.update(`${f.path}\0${f.mtime}\0${f.size}\0${f.gen || ""}\n`);
  }
  const sig = hash.copy().digest("base64");
  listSigs.set(files, { hash, sig });
  return sig;
}
// Avoid writing every card twice on first open. The same shelf projection
// serves a provisional page in memory until its complete transaction commits.
// A crash leaves the previous durable revision intact, never half a shelf.
function stagedShelfIndex(options) {
  const durable = createShelfIndex(options), pending = createShelfIndex({ cloudOnly:true });
  const staged = new Set();
  const current = id => staged.has(id) ? pending : durable;
  return {
    ...durable,
    getMeta:id => current(id).getMeta(id),
    queryShelf:(id, query, opts) => current(id).queryShelf(id, query, opts),
    patchItems:(id, patch) => current(id).patchItems(id, patch),
    replaceProject(id, snapshot) {
      if (!snapshot.meta.complete) {
        pending.replaceProject(id, snapshot);
        staged.add(id);
        return;
      }
      durable.replaceProject(id, snapshot);
      if (staged.delete(id)) pending.deleteProject(id);
    },
    deleteProject(id) {
      if (staged.delete(id)) pending.deleteProject(id);
      durable.deleteProject(id);
    },
    close() {
      for (const id of staged) pending.deleteProject(id);
      staged.clear();
      pending.close();
      durable.close();
    },
  };
}
function singleFlight(map, id, build) {
  if (!map.has(id)) {
    const job = Promise.resolve().then(build).finally(() => map.delete(id));
    map.set(id, job);
  }
  return map.get(id);
}
const SHELF_FILE_PATH = /^(?:archive\/)?(?:files|docs)\//;
function shelfFacetsOf(key, references, pictures) {
  // The first two key fields are inventory and process-local object identity.
  // Only semantic inputs belong in a revision shared with a persisted shelf.
  return F.hashText(JSON.stringify([key.split("\u0001").slice(2), references, pictures]));
}
const shelfFilesSigs = new WeakMap();
const shelfFilesSig = files => {
  if (!Array.isArray(files)) return "";
  let sig = shelfFilesSigs.get(files);
  if (sig === undefined) {
    const hash = createHash("sha1");
    for (const f of files) if (f?.path && SHELF_FILE_PATH.test(f.path)) hash.update(`${f.path}\0${f.mtime}\0${f.size}\0${f.gen || ""}\n`);
    shelfFilesSigs.set(files, sig = hash.digest("hex").slice(0, 16));
  }
  return sig;
};
const filesKeyOf = files => { let key = filesKeys.get(files); if (!key) { key = createHash("sha1").update(files.map(f => f.path).join("\n")).digest("hex").slice(0, 16); filesKeys.set(files, key); } return key; };

module.exports = { STATE_FRESH_MS, LIST_FRESH_MS, KEEP_STATE_MS, WARM_STATE_LRU, STARTUP_MIN_LINES, LINE_MOST_MS, STALE_REVIEW_MS, STATE_BLIND, LINE_BLIND, recordOf, LINKED, LINE_DEPS, REVIEW_DEADLINE, objectId, listSig, stagedShelfIndex, singleFlight, SHELF_FILE_PATH, shelfFacetsOf, shelfFilesSig, filesKeyOf };
