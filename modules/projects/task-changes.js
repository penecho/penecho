"use strict";

// Only relisted() can certify that an inventory changed in place or grew
// at the end. Its extra discoveries (e.g. Works written with a Task) are
// changes too. Never keep a chain of previous inventories alive.
const relists = new WeakMap();
const LIMIT = 32;
// Negative evidence belongs to one immutable inventory. A removal,
// incomplete walk or lost baseline can never transfer it.
const noLegacy = new WeakSet();
function hasNoLegacyTasks(files) {
  if (!noLegacy.has(files)) {
    if (files.some(f => /^lines\/[^/]+\.tasks\.md$/.test(f.path))) return false;
    noLegacy.add(files);
  }
  return true;
}

function rememberRelist(previous, files, positions) {
  if (positions.length > LIMIT) return;
  relists.set(files, { previous:new WeakRef(previous), positions });
  if (noLegacy.has(previous) && !positions.some(i => files[i].path.endsWith(".tasks.md"))) noLegacy.add(files);
}

// A digest can extend a prefix only if no existing slot was replaced.
function appendedTo(files) {
  const edit = relists.get(files), previous = edit?.previous.deref();
  return previous && edit.positions.every((i, n) => i === previous.length + n) ? previous : null;
}

function taskChanges(previous, files, names) {
  if (!previous || !names || names.length > LIMIT) return null;
  const paths = new Set(names);
  let positions = [];
  if (previous !== files) {
    const edit = relists.get(files);
    if (!edit || edit.previous.deref() !== previous) return null;
    positions = edit.positions;
    for (const i of positions) paths.add(files[i].path);
  }
  if (paths.size > LIMIT) return null;
  for (const path of paths) {
    if (!/^(?:lines\/[^/]+\.md|(?:works|files)\/[^/]+\/.+)$/.test(path)) return null;
  }
  return { previous, positions, paths };
}

module.exports = { rememberRelist, taskChanges, appendedTo, hasNoLegacyTasks };
