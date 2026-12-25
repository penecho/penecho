"use strict";
// Disposable local read caches. A writer only runs while a snapshot is
// pending. No timer or work survives the last write. Keep the previous file
// intact until its complete replacement is ready.
const fs = require("node:fs/promises");
const { randomUUID } = require("node:crypto");

async function replaceCache(file, chunks, wanted = () => true) {
  const temp = file + "." + randomUUID() + ".tmp";
  let published = false;
  try {
    await fs.writeFile(temp, chunks, { mode:0o600, flag:"wx" });
    if (wanted()) {
      await fs.rename(temp, file);
      published = true;
    }
  } finally {
    if (!published) await fs.unlink(temp).catch(() => {});
  }
}

// Yield bounded chunks to writeFile instead of stringifying a large history
// in a single turn. Both caches retain the format used by earlier releases.
function* arrayChunks(rows, encode = JSON.stringify) {
  let chunk = "[", first = true;
  for (const row of rows) {
    if (!first) chunk += ",";
    first = false;
    chunk += encode(row);
    if (chunk.length >= 65536) { yield chunk; chunk = ""; }
  }
  yield chunk + "]";
}

function* startupChunks(id, rows) {
  yield '{"version":1,"id":' + JSON.stringify(id) + ',"rows":';
  yield* arrayChunks(rows);
  yield "}";
}

const encoded = new WeakMap();
function compactRow(row) {
  let text = encoded.get(row);
  if (!text) encoded.set(row, text = JSON.stringify(row));
  return text;
}
function* sidebarChunks({ summary, ...meta }) {
  const { lines, landed, backlog, ...facts } = summary;
  yield JSON.stringify(meta).slice(0, -1) + ',"summary":' + JSON.stringify(facts).slice(0, -1);
  for (const [name, rows] of Object.entries({ lines, landed, backlog })) {
    yield ',"' + name + '":';
    yield* arrayChunks(rows, compactRow);
  }
  yield "}}";
}
module.exports = { replaceCache, sidebarChunks, startupChunks };
