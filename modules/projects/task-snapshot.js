"use strict";
const L = require("./layout.js");
const { taskChanges } = require("./task-changes.js");

// Private evidence for the row reader, never part of a page or a scan's
// enumerable payload. The token names one complete, fenced Markdown read.
const evidence = new WeakMap();
const snapshotOf = scan => evidence.get(scan);

// Only patch Task-to-Task edits and appended Tasks. Changing a note into
// a Task (or vice versa) requires rebuilding both lists in inventory order.
async function patch(read, project, files, last, delta, tick) {
  const indices = delta.positions.filter(i => L.isLinePath(files[i].path));
  const touched = new Set(indices.map(i => files[i].path));
  for (const path of delta.paths) if (L.isLinePath(path) && !touched.has(path)) return null;
  if (!indices.length) return { files, topics:last.topics, notes:last.notes };
  const partial = await read(project, indices.map(i => files[i]), {}, tick);
  if (partial.incomplete || partial.topics.length !== indices.length) return null;
  const topics = last.topics.slice(), positions = [];
  for (let j = 0; j < indices.length; j++) {
    const i = indices[j], row = partial.topics[j];
    if (i < delta.previous.length) {
      const old = last.rows.get(delta.previous[i]), at = last.locations.get(old);
      if (at == null || topics[at] !== old || old.path !== row.path) return null;
      positions.push(at);
      topics[at] = row;
    } else positions.push(topics.push(row) - 1);
  }
  // New file objects are weak keys, unreachable through the old inventory.
  for (let j = 0; j < indices.length; j++) {
    last.rows.set(files[indices[j]], partial.topics[j]);
    last.locations.set(partial.topics[j], positions[j]);
  }
  return { files, topics, notes:last.notes };
}

// Even after the trust deadline we can avoid re-keying unrelated Tasks,
// but only after reading every header and checking the retained positions.
function matches(last, scan, delta) {
  if (scan.topics.length < last.topics.length) return false;
  for (let i = 0; i < scan.topics.length; i++) {
    const row = scan.topics[i], old = last.topics[i];
    if (old && old.path !== row.path) return false;
    if ((!old || old.doc !== row.doc || old.mtime !== row.mtime) && !delta.paths.has(row.path)) return false;
  }
  return true;
}

function createTaskSnapshotReader({ read, stamp, mark, changes, generation, maxAge, now = Date.now }) {
  const snapshots = new WeakMap();
  return async function snapshot(project, files, previous, yieldIfBusy) {
    const before = stamp(project, files), input = generation(project);
    const at = mark(project), current = snapshots.get(files), last = current || snapshots.get(previous);
    const valid = before != null && at != null && last?.project === project && last.input === input;
    const warm = valid && last.until > now();
    if (warm && current && last.stamp === before) {
      const scan = { files, topics:last.topics, notes:last.notes };
      evidence.set(scan, { token:last.token, base:last.token, delta:taskChanges(files, files, []) });
      return scan;
    }
    const names = valid ? changes(project, last.at) : null;
    let delta = taskChanges(current ? files : previous, files, names);
    const incremental = warm && names && names.every(name => name.includes("/") && !name.startsWith("archive/"));
    let scan = warm && delta && await patch(read, project, files, last, delta, yieldIfBusy);
    let rows, locations;
    if (scan) {
      rows = last.rows;
      locations = last.locations;
    } else {
      // A named write can keep its timestamp. Only unchanged, unmentioned
      // file objects qualify. On expiry revalidate even those against disk.
      const changed = incremental ? new Set(names) : null;
      rows = new WeakMap();
      const prior = changed ? file => !changed.has(file.path) && last.rows.get(file) : null;
      scan = await read(project, files, { prior, rows }, yieldIfBusy);
      if (delta && !matches(last, scan, delta)) delta = null;
    }
    if (before != null && at != null && !scan.incomplete && before === stamp(project, files) && input === generation(project)) {
      // Incremental refreshes never slide the deadline. Overflow requires a
      // full scan. Unwatched, interrupted and partial scans cannot seed hits.
      if (!locations) {
        locations = new WeakMap();
        for (let i = 0; i < scan.topics.length; i++) locations.set(scan.topics[i], i);
      }
      const token = {};
      snapshots.set(files, { project, stamp:before, input, at, rows, locations, token, topics:scan.topics, notes:scan.notes,
        until:incremental ? last.until : now() + maxAge });
      evidence.set(scan, { token, base:last?.token, delta });
    } else snapshots.delete(files);
    return scan;
  };
}

module.exports = { createTaskSnapshotReader, snapshotOf };
