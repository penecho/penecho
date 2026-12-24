"use strict";
// When a Line went to the Archive, written in its file.
const F = require("../format.js");
const L = require("../layout.js");

function keepArchiveTime(text, previous) {
  const { front } = F.splitFront(text);
  if (!F.isLineFront(front)) return text;
  if (!L.ARCHIVED.has(front.status.toLowerCase())) {
    return Object.hasOwn(front, "archived at") ? F.setFront(text, { "archived at":null }) : text;
  }
  // An imported Line can already be archived. A new timestamp needs a known transition into the Archive.
  const before = previous && (previous.doc?.front || F.splitFront(previous.text).front);
  if (!before || !F.isLineFront(before)) return text;
  // Preserve the legacy estimate before an edit or a generated status update changes the file's mtime.
  const at = L.ARCHIVED.has(before.status.toLowerCase()) ? F.archiveTime(before, previous.mtime) : Date.now();
  const stamp = at ? new Date(at).toISOString() : "";
  return stamp && stamp !== front["archived at"] ? F.setFront(text, { "archived at":stamp }) : text;
}

module.exports = { keepArchiveTime };
