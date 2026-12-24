"use strict";
// Streamed output cut into whole lines. A line of megabytes (a long Codex thread read back, a big tool result) arrives in 64 KB
// pieces: joining it with the new piece and splitting it again for every piece copied it a hundred times and held the server
// for seconds (8 MB line: 578 MB copied in 90 s). A piece with no line end is only added to what is kept; the line is split
// once, when its end comes.
const NONE = Object.freeze([]);
function takeLines(rest, text) {
  const end = text.lastIndexOf("\n");
  if (end < 0) return { lines:NONE, rest:rest + text };
  return { lines:(rest + text.slice(0, end)).split("\n"), rest:text.slice(end + 1) };
}
module.exports = { takeLines };
