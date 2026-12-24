"use strict";
// A code map belonging to a Line.

function codeMapFront(versionId,targets = []) {
  return { "code map version":versionId, ...(targets.length ? { "code map targets":[...new Set(targets)].join(",") } : {}) };
}
function codeMapOf(front) {
  const version = front["code map version"] || "";
  const ids = String(front["code map targets"] || "").split(",").map(id=>id.trim()).filter(id=>/^[\w-]+$/.test(id));
  return { mapVersionId:/^[\w-]+$/.test(version) ? version : null, mapTargets:[...new Set(ids)] };
}

module.exports = { codeMapFront, codeMapOf };
