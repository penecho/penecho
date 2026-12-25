"use strict";
// A drawing, a pause or another Line written under an Ask.
const L = require("../layout.js");
const { ON_CANVAS } = require("./marks.js");

const canvasLine = (title, href) => `> On the Canvas [${String(title || "Canvas").replace(/[\[\]\n]/g, " ").trim() || "Canvas"}](${href})`;
function canvasOfBody(body) {
  const m = String(body || "").split("\n").map(line => line.match(ON_CANVAS)).find(Boolean);
  if (!m || /^[a-z]+:/i.test(m[2])) return null;
  const rel = L.fromLine(m[2]);
  return /^files\/.+\.penecho\.json$/.test(rel) ? { title:m[1], href:m[2], path:rel } : null;
}
// An Ask that went to run and was held back, back as Not sent, with why, so the page can say so and it can go again:
//   > Held · credits · balance 0 · required 40
//   > Held · busy · where penecho.ai · since 2026-11-10T19:20:00.000Z
const HELD = /^>\s*Held · ([a-z]+)((?: · [a-z]+ [^·]+)*)\s*$/;
const isHeldLine = line => HELD.test(line);
function heldLine(held) {
  const { reason, ...rest } = held;
  return `> Held · ${reason}${Object.entries(rest).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => ` · ${k} ${String(v).replace(/[·\n]/g, " ").trim()}`).join("")}`;
}
function heldOfBody(body) {
  const m = String(body || "").split("\n").map(line => line.match(HELD)).find(Boolean);
  if (!m) return null;
  const held = { reason:m[1] };
  for (const part of m[2].split(" · ").slice(1)) { const at = part.indexOf(" "), key = part.slice(0, at), value = part.slice(at + 1).trim(); held[key] = /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value; }
  return held;
}
const withoutHeld = body => String(body || "").split("\n").filter(line => !isHeldLine(line)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
// A step that came from another line when the two were merged (P4; merging lines is gone since PE-459, old merged lines still read) says so, on a line of its own at its end:
//   > From [Login page](login-page.md)
const FROM_LINE = /^>\s*From \[([^\]]*)\]\(([^)/]+)\.md\)\s*$/;
const isFromLine = line => FROM_LINE.test(line);
function fromOfBody(body) {
  const m = String(body || "").split("\n").map(line => line.match(FROM_LINE)).find(Boolean);
  return m ? { title:m[1], slug:m[2] } : null;
}

module.exports = { canvasLine, canvasOfBody, isHeldLine, heldLine, heldOfBody, withoutHeld, isFromLine, fromOfBody };
