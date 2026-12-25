"use strict";
// Which version of each Line the person last read, kept in the docs folder (.penecho/reads.json) on this computer (PE-1494).
// Every window, the desktop app and a second PenEcho server on the same folder read and write the same file, so a Line read in one
// is read in all. .penecho is never watched, listed or synced, so writing here starts no rescan and nothing goes to penecho.ai.
//
//   { "v":1, "lines":{ "<slug>":"<readRevision>" | "__unread__" } }
//
// A file is read again only when its size or time changes; looking costs one stat.
const fs = require("node:fs");
const path = require("node:path");
const { writeAtomic } = require("./store.js");

const FILE = path.join(".penecho", "reads.json");
const UNREAD = "__unread__";
const MOST = 5000;
const SLUG = /^[^/\\\0]{1,200}$/;
const MARK = /^[A-Za-z0-9_-]{1,80}$/;

const fileOf = project => (project?.docsPath ? path.join(project.docsPath, FILE) : "");
const stampOf = stat => (stat ? `${Math.round(stat.mtimeMs)}:${stat.size}` : "");

function createLineReads() {
  const kept = new Map();
  const statOf = file => { try { return fs.statSync(file); } catch { return null; } };
  function load(file, stat) {
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      const lines = data && typeof data.lines === "object" && !Array.isArray(data.lines) ? data.lines : {};
      return Object.fromEntries(Object.entries(lines).filter(([slug, mark]) => SLUG.test(slug) && typeof mark === "string" && MARK.test(mark)));
    } catch { return stat ? {} : null; }
  }
  // { stamp, marks, kept }: kept is false while the folder has no file yet, so a window still has its own marks to hand over.
  function read(project) {
    const file = fileOf(project);
    if (!file) return { stamp:"", marks:{}, kept:false };
    const stat = statOf(file), stamp = stampOf(stat), was = kept.get(file);
    if (!stat) { kept.delete(file); return { stamp:"", marks:{}, kept:false }; }
    if (was?.stamp === stamp) return { stamp, marks:was.marks, kept:true };
    const marks = load(file, stat) || {};
    kept.set(file, { stamp, marks });
    return { stamp, marks, kept:true };
  }
  // set: { slug: mark | null } as this window read (or marked) them. seed: what a window kept before the folder kept them, which fills a
  // Line with no mark and makes a Line read that is unread here. current(slug) → [the Line's version, an older one that still reads it].
  // A mark of the version shown now is never put back by an older one sent late from another window.
  function write(project, { set = {}, seed = {} } = {}, current = () => []) {
    const file = fileOf(project);
    if (!file) throw Object.assign(new Error("This project has no folder."), { code:"NO_FOLDER", status:400 });
    const marks = { ...(load(file, statOf(file)) || {}) };
    const isNow = (slug, mark) => Boolean(mark) && mark !== UNREAD && current(slug).includes(mark);
    let changed = false;
    const put = (slug, mark) => {
      if (marks[slug] === mark) return;
      delete marks[slug];
      if (mark) marks[slug] = mark;
      changed = true;
    };
    for (const [slug, mark] of Object.entries(seed || {})) {
      if (!SLUG.test(slug) || typeof mark !== "string" || !MARK.test(mark)) continue;
      if (!marks[slug] || (!isNow(slug, marks[slug]) && isNow(slug, mark))) put(slug, mark);
    }
    for (const [slug, mark] of Object.entries(set || {})) {
      if (!SLUG.test(slug) || (mark !== null && (typeof mark !== "string" || !MARK.test(mark)))) continue;
      if (mark && mark !== UNREAD && isNow(slug, marks[slug]) && !isNow(slug, mark)) continue;
      put(slug, mark);
    }
    if (changed) {
      const keys = Object.keys(marks);
      for (const slug of keys.slice(0, Math.max(0, keys.length - MOST))) delete marks[slug];
      fs.mkdirSync(path.dirname(file), { recursive:true });
      writeAtomic(file, JSON.stringify({ v:1, lines:marks }));
    }
    const stamp = stampOf(statOf(file));
    if (stamp) kept.set(file, { stamp, marks });
    return { stamp, marks, kept:Boolean(stamp) };
  }
  return { read, write, UNREAD };
}

module.exports = { createLineReads, UNREAD, FILE };
