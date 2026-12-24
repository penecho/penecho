"use strict";
// A classified file array belongs to one immutable state. Index it once and
// keep the order in which the original view would have shown matching files.
const { fileOwner, referencedPathsOf } = require("../../projects/light-state.js");
const { LINKED } = require("./state-inputs.js");
const indexes = new WeakMap();

function indexOf(files) {
  let index = indexes.get(files);
  if (index) return index;
  const paths = new Map(), owners = new Map();
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (!file?.path || paths.has(file.path)) continue;
    paths.set(file.path, i);
    const owner = fileOwner(file);
    if (!owner) continue;
    const positions = owners.get(owner);
    if (positions) positions.push(i);
    else owners.set(owner, [i]);
  }
  indexes.set(files, index = { paths, owners });
  return index;
}

function findFile(files, path) {
  if (!files?.length) return null;
  return files[indexOf(files).paths.get(path)] || null;
}

function filesForLine(files, line) {
  const linked = LINKED.get(line) || [];
  if (!files?.length) return [...linked];
  const { paths, owners } = indexOf(files);
  const positions = new Set(owners.get(line.slug || line.id));
  const refs = referencedPathsOf([line]);
  for (const file of linked) if (file?.path) refs.add(file.path);
  for (const path of refs) if (paths.has(path)) positions.add(paths.get(path));
  const found = [...positions].sort((a, b) => a - b).map(i => files[i]);
  for (const file of linked) if (!paths.has(file.path)) found.push(file);
  return found;
}

module.exports = { filesForLine, findFile };
