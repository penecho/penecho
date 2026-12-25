"use strict";

// A complete inventory plus one small overlay, never a chain. Readers of
// the previous snapshot may still be between awaits. Only the joined text
// for an unchanged folder can be shared with them.
const MAX_OVERLAY = 128;
const folderOf = file => /^(?:works|files)\/([^/]+)\//.exec(file.path)?.[1];
const partOf = f => `${f.path}\u0003${f.mtime}\u0003${f.size}\u0003${f.gen || ""}`;

function startIndex() {
  return { fileMap:new Map(), folders:new Map(), joined:new Map() };
}

function addFile(index, file) {
  index.fileMap.set(file.path, file);
  const owner = folderOf(file);
  if (!owner) return;
  const parts = index.folders.get(owner);
  if (parts) parts.push(partOf(file));
  else index.folders.set(owner, [partOf(file)]);
}

function folderParts(index, slug) {
  return index.folders.get(slug) || index.base?.folders.get(slug);
}

function folderText(index, slug) {
  if (index.base && !index.folders.has(slug)) index = index.base;
  let text = index.joined.get(slug);
  if (text === undefined) {
    const parts = index.folders.get(slug);
    text = parts?.length > 1 ? parts.slice().sort().join("\u0004") : parts?.[0] || "";
    index.joined.set(slug, text);
  }
  return text;
}

function patchIndex(last, files, { previous, positions }) {
  if (previous === files) return last;
  const base = last.base || last, edits = new Map(last.edits);
  if (edits.size + positions.length > MAX_OVERLAY) return null;
  const folders = new Map(last.base ? last.folders : []), changed = new Set();
  for (const i of positions) {
    const file = files[i], old = previous[i], owner = folderOf(file);
    edits.set(file.path, file);
    if (!owner) continue;
    if (!changed.has(owner)) {
      folders.set(owner, (folderParts(last, owner) || []).slice());
      changed.add(owner);
    }
    const parts = folders.get(owner);
    if (old) {
      const at = parts.indexOf(partOf(old));
      if (at < 0) return null;
      parts[at] = partOf(file);
    } else parts.push(partOf(file));
  }
  const fileMap = {
    get:name => edits.get(name) || base.fileMap.get(name),
    has:name => edits.has(name) || base.fileMap.has(name),
  };
  return { base, edits, fileMap, folders, joined:new Map() };
}

async function prepareIndex(memo, files, delta, tick) {
  if (memo.has(files)) return;
  const last = delta && memo.get(delta.previous);
  let index = last && patchIndex(last, files, delta);
  if (!index) {
    index = startIndex();
    for (let i = 0; i < files.length; i++) {
      addFile(index, files[i]);
      if ((i & 511) === 511) await tick();
    }
  }
  memo.set(files, index);
}

module.exports = { startIndex, addFile, folderText, prepareIndex };
