"use strict";
// Practice for a Study Task: flashcard decks from the Task's CSV files, Leitner review of each card, and the mistakes the agent
// found in the person's own work (front.mistakes of each Work file). What was graded and fixed is kept in the docs folder at
// .penecho/study/<slug>.json, so it is the same in every window and after a restart. .penecho is never watched, listed or
// synced, so a grade starts no rescan and nothing goes to penecho.ai.
//
//   { "v":1, "cards":{ "<card id>":{ box, due, count, last, grade } },
//     "history":[{ card, grade, at, due, box, requestId? }],      every grade, oldest first
//     "missed":{ "<card id>":{ at, misses, fixedAt? } },          cards answered "again": mistakes until answered right
//     "fixed":{ "<mistake id>":"<iso time>" },                    Work mistakes the person marked fixed
//     "requests":["<request id>"] }                               grades already taken, so a resend is not counted twice
//
// A card's id is the first 12 hex of sha1(path, front, back, which repeat of that card in its file): it stays while the file
// does. A Work mistake's id is the first 12 hex of sha1(workId + text).
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../projects/format.js");
const L = require("../projects/layout.js");
const { failure, writeAtomic } = require("../projects/store.js");
const { nextReview } = require("../../packages/shared/note-card.js");

const STATE_DIR = ".penecho/study";
const DECK_BYTES = 1024 * 1024, DECK_CARDS = 2000, DECK_DEPTH = 3, MOST_DECKS = 60, MOST_CARDS = 20000;
const DUE_SHOWN = 40, HISTORY_KEPT = 20000, REQUESTS_KEPT = 2000, WORK_FRONT_BYTES = 256 * 1024, WORK_MISTAKES = 20;
const GRADES = new Set(["again", "good", "easy"]);
const SLUG = /^[^/\\\0.:][^/\\\0:]{0,199}$/;
const ID = /^[0-9a-f]{12}$/;
const REQUEST = /^[\w.:-]{1,120}$/;
const HEADERS = [["front", "back"], ["question", "answer"]];
// A CSV without a front,back header is a deck only when its name says so.
const DECK_NAME = /flash-?cards?|(?:^|[-_. ])(?:cards?|deck)(?:[-_. ]|$)/i;

const sha12 = text => crypto.createHash("sha1").update(text).digest("hex").slice(0, 12);
const iso = ms => new Date(ms).toISOString();
const lstat = file => { try { return fs.lstatSync(file); } catch { return null; } };
const realOf = file => { try { return fs.realpathSync.native(file); } catch { return ""; } };
const inside = (child, root) => Boolean(child) && Boolean(root) && child.startsWith(root + path.sep);

// RFC 4180: fields split by commas, records by CRLF or LF; a quoted field may hold commas, line breaks and doubled quotes.
function parseCsv(text) {
  const s = String(text || "").replace(/^﻿/, ""), rows = [];
  let row = [], field = "", quoted = false, i = 0, any = false;
  while (i < s.length) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"' && !field) { quoted = true; any = true; i++; continue; }
    if (c === ",") { row.push(field); field = ""; any = true; i++; continue; }
    if (c === "\r" || c === "\n") {
      row.push(field); rows.push(row); row = []; field = ""; any = false;
      i += c === "\r" && s[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += c; any = true; i++;
  }
  if (any || field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const fail404 = () => failure("NOT_FOUND", "That Task is not in this project.", 404);
function checkSlug(service, project, slug) {
  const name = String(slug ?? "");
  if (!SLUG.test(name) || name.includes("..")) throw failure("BAD_SLUG", "That is not a Task.", 400);
  if (!service?.store?.exists(project, L.linePath(name))) throw fail404();
  return name;
}

// The Task's own folder (files/<slug> or works/<slug>), as its real path, or "" when it is not there or not its own folder:
// a link standing in for the whole folder is refused, wherever it points.
function ownFolder(service, project, rel) {
  let full;
  try { full = service.store.resolve(project, rel); } catch { return ""; }
  const stat = lstat(full);
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) return "";
  const real = realOf(full), docs = realOf(project.docsPath);
  return inside(real, docs) ? real : "";
}

function readHead(file, most) {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size, want = Math.min(size, most), buf = Buffer.alloc(want);
    let got = 0;
    while (got < want) { const n = fs.readSync(fd, buf, got, want - got, got); if (!n) break; got += n; }
    return { text:buf.subarray(0, got).toString("utf8"), truncated:size > most };
  } finally { fs.closeSync(fd); }
}

function deckOf(rel, file) {
  let read;
  try { read = readHead(file, DECK_BYTES); } catch { return null; }
  const rows = parseCsv(read.text);
  // A file cut at the limit ends in a record cut in two: it is left out.
  if (read.truncated) rows.pop();
  const head = (rows[0] || []).slice(0, 2).map(x => String(x).trim().toLowerCase());
  const headed = HEADERS.some(([a, b]) => head[0] === a && head[1] === b);
  const base = path.posix.basename(rel).replace(/\.csv$/i, "");
  if (!headed && !DECK_NAME.test(base)) return null;
  const cards = [], seen = new Map();
  let truncated = read.truncated;
  for (const row of headed ? rows.slice(1) : rows) {
    const front = String(row[0] ?? "").trim(), back = String(row[1] ?? "").trim();
    if (!front || !back) continue;
    if (cards.length >= DECK_CARDS) { truncated = true; break; }
    const key = `${front}\u0000${back}`, n = seen.get(key) || 0;
    seen.set(key, n + 1);
    cards.push({ id:sha12(`${rel}\u0000${front}\u0000${back}\u0000${n}`), front, back, deck:rel });
  }
  return { path:rel, title:base, count:cards.length, ...(truncated ? { truncated:true } : {}), cards };
}

// *.csv up to three folders down in the Task's files/ and works/ folders. A linked file counts only when it points inside the
// same folder; linked folders and hidden names are passed over.
function decksOf(service, project, slug) {
  const decks = [];
  for (const top of [L.filesDir(slug), L.worksDir(slug)]) {
    const root = ownFolder(service, project, top);
    if (!root) continue;
    const visit = (dir, rel, depth) => {
      let items;
      try { items = fs.readdirSync(dir, { withFileTypes:true }); } catch { return; }
      items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const item of items) {
        if (decks.length >= MOST_DECKS || item.name.startsWith(".")) continue;
        const full = path.join(dir, item.name), name = `${rel}/${item.name}`;
        if (item.isDirectory()) { if (depth < DECK_DEPTH) visit(full, name, depth + 1); continue; }
        if (!/\.csv$/i.test(item.name)) continue;
        if (item.isSymbolicLink()) {
          const real = realOf(full);
          if (!inside(real, root) || !lstat(real)?.isFile()) continue;
        } else if (!item.isFile() || !inside(realOf(full), root)) continue;
        const deck = deckOf(name, full);
        if (deck && deck.count) decks.push(deck);
      }
    };
    visit(root, top, 0);
  }
  let left = MOST_CARDS;
  for (const deck of decks) {
    if (deck.cards.length > left) { deck.cards = deck.cards.slice(0, Math.max(0, left)); deck.count = deck.cards.length; deck.truncated = true; }
    left -= deck.cards.length;
  }
  return decks.filter(d => d.count);
}

function listOf(value) {
  let v = value;
  for (let i = 0; i < 2 && typeof v === "string"; i++) { try { v = JSON.parse(v); } catch { return []; } }
  return Array.isArray(v) ? v : [];
}

// The mistakes each Work file's front names, oldest Work first.
function workMistakesOf(service, project, slug) {
  const root = ownFolder(service, project, L.worksDir(slug));
  if (!root) return [];
  let names;
  try { names = fs.readdirSync(root, { withFileTypes:true }).filter(d => d.isFile() && /^[^.].*\.md$/.test(d.name)).map(d => d.name); } catch { return []; }
  const num = name => Number(name.match(/(\d+)\.md$/)?.[1] ?? Infinity);
  names.sort((a, b) => num(a) - num(b) || (a < b ? -1 : 1));
  const found = [], ids = new Set();
  for (const name of names) {
    let front;
    try { front = F.splitFront(readHead(path.join(root, name), WORK_FRONT_BYTES).text).front; } catch { continue; }
    const list = listOf(front.mistakes);
    if (!list.length) continue;
    const work = name.replace(/\.md$/, ""), at = String(front["ended at"] || front["started at"] || "");
    for (const item of list.slice(0, WORK_MISTAKES)) {
      const text = typeof item?.text === "string" ? item.text.trim() : "";
      if (!text) continue;
      const id = sha12(work + text);
      if (ids.has(id)) continue;
      ids.add(id);
      found.push({ id, text, fix:typeof item.fix === "string" ? item.fix.trim() : "", work, at });
    }
  }
  return found;
}

const stateRel = slug => `${STATE_DIR}/${slug}.json`;
const emptyState = () => ({ v:1, cards:{}, history:[], missed:{}, fixed:{}, requests:[] });
const isMap = v => v && typeof v === "object" && !Array.isArray(v);
function stateFile(service, project, slug) { return service.store.resolve(project, stateRel(slug), { forWrite:true }); }
// Only a missing file starts empty. Any other read error, or a file that does not parse, throws:
// treating it as empty would let the next grade overwrite the whole Practice history.
function loadState(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (err) {
    if (err && err.code === "ENOENT") return emptyState();
    throw failure("STATE_UNREADABLE", "The Practice history could not be read. Nothing was changed; try again.", 503);
  }
  let data;
  try { data = JSON.parse(text); } catch { data = undefined; }
  const field = (key, ok) => data[key] === undefined || ok(data[key]);
  if (!isMap(data) || !field("cards", isMap) || !field("missed", isMap) || !field("fixed", isMap)
    || !field("history", Array.isArray) || !field("requests", Array.isArray)) {
    throw failure("STATE_BROKEN", `The Practice history file .penecho/study/${path.basename(file)} is damaged. It was left as it is; fix or remove it to go on.`, 500);
  }
  return {
    v:1,
    cards:data.cards || {},
    history:data.history || [],
    missed:data.missed || {},
    fixed:data.fixed || {},
    requests:(data.requests || []).filter(x => typeof x === "string"),
  };
}
function saveState(service, project, slug, state) {
  const file = stateFile(service, project, slug);
  // The folder is made inside the docs folder first, and the place checked again, so a link put there cannot move the write out.
  fs.mkdirSync(path.dirname(file), { recursive:true });
  const again = stateFile(service, project, slug);
  if (again !== file || !inside(realOf(path.dirname(file)), realOf(project.docsPath))) throw failure("BAD_PATH", "The study file is not inside the docs folder.");
  if (state.history.length > HISTORY_KEPT) state.history = state.history.slice(-HISTORY_KEPT);
  if (state.requests.length > REQUESTS_KEPT) state.requests = state.requests.slice(-REQUESTS_KEPT);
  writeAtomic(file, `${JSON.stringify(state, null, 1)}\n`);
}

function viewOf(decks, works, state, now) {
  const cards = decks.flatMap(d => d.cards), byId = new Map(cards.map(c => [c.id, c]));
  const open = id => { const m = state.missed[id]; return Boolean(m && !m.fixedAt); };
  const missed = [], due = [], fresh = [];
  for (const card of cards) {
    const review = isMap(state.cards[card.id]) ? state.cards[card.id] : null;
    if (!review) { fresh.push(card); continue; }
    if (!(Number(review.due) <= now)) continue;
    (open(card.id) ? missed : due).push(card);
  }
  const dueAt = c => Number(state.cards[c.id].due) || 0;
  missed.sort((a, b) => dueAt(a) - dueAt(b));
  due.sort((a, b) => dueAt(a) - dueAt(b));
  const all = [...missed, ...due, ...fresh];
  const mistakes = [], resolved = [];
  for (const m of works) {
    const fixedAt = typeof state.fixed[m.id] === "string" ? state.fixed[m.id] : "";
    if (fixedAt) resolved.push({ ...m, fixedAt }); else mistakes.push(m);
  }
  for (const [id, m] of Object.entries(state.missed)) {
    const card = byId.get(id);
    if (!card || !isMap(m)) continue;
    const item = { id, text:card.front, fix:card.back, work:"", at:String(m.at || ""), card:id, deck:card.deck };
    if (m.fixedAt) resolved.push({ ...item, fixedAt:String(m.fixedAt) }); else mistakes.push(item);
  }
  const newest = (a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0);
  mistakes.sort(newest);
  resolved.sort((a, b) => (a.fixedAt < b.fixedAt ? 1 : a.fixedAt > b.fixedAt ? -1 : 0));
  return {
    dueCount:all.length,
    cardCount:cards.length,
    due:all.slice(0, DUE_SHOWN).map(c => ({ id:c.id, front:c.front, back:c.back, deck:c.deck, box:Number(state.cards[c.id]?.box) || 0 })),
    decks:decks.map(({ cards:_, ...deck }) => deck),
    mistakes,
    resolved,
  };
}

function look(service, project, slug) {
  const file = stateFile(service, project, slug);
  return { decks:decksOf(service, project, slug), works:workMistakesOf(service, project, slug), state:loadState(file) };
}

// One change at a time for each study file: each reads the file again, so two windows grading at once both count.
const queues = new Map();
function serial(key, job) {
  const before = queues.get(key) || Promise.resolve();
  const run = before.then(job, job);
  const tail = run.then(() => {}, () => {});
  queues.set(key, tail);
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return run;
}

async function read(service, project, slug, { now = Date.now() } = {}) {
  const name = checkSlug(service, project, slug);
  const { decks, works, state } = look(service, project, name);
  return viewOf(decks, works, state, now);
}

function checkBody(body) {
  const grade = body?.grade, mistake = body?.mistake;
  if (isMap(grade) && !mistake) {
    if (typeof grade.card !== "string" || !grade.card) throw failure("BAD_REQUEST", "Say which card was graded.");
    if (!GRADES.has(grade.grade)) throw failure("BAD_GRADE", "A grade is again, good or easy.");
    if (grade.requestId !== undefined && grade.requestId !== null && !(typeof grade.requestId === "string" && REQUEST.test(grade.requestId))) throw failure("BAD_REQUEST", "That request id cannot be used.");
    return { grade:{ card:grade.card, grade:grade.grade, requestId:grade.requestId || "" } };
  }
  if (isMap(mistake) && !grade) {
    if (typeof mistake.id !== "string" || !mistake.id || typeof mistake.fixed !== "boolean") throw failure("BAD_REQUEST", "Say which mistake, and whether it is fixed.");
    return { mistake:{ id:mistake.id, fixed:mistake.fixed } };
  }
  throw failure("BAD_REQUEST", "Send a grade or a mistake.");
}

async function act(service, project, slug, body, { now = Date.now() } = {}) {
  const name = checkSlug(service, project, slug), want = checkBody(body);
  const key = `${project.docsPath}\u0000${name}`;
  return serial(key, () => {
    checkSlug(service, project, name);
    const { decks, works, state } = look(service, project, name);
    if (want.grade) {
      const { card, grade, requestId } = want.grade;
      if (!ID.test(card) || !decks.some(d => d.cards.some(c => c.id === card))) throw failure("STALE_CARD", "That card is no longer in this Task's decks.", 409);
      if (requestId && state.requests.includes(requestId)) return viewOf(decks, works, state, now);
      const review = nextReview(isMap(state.cards[card]) ? state.cards[card] : {}, grade, now);
      state.cards[card] = review;
      state.history.push({ card, grade, at:now, due:review.due, box:review.box, ...(requestId ? { requestId } : {}) });
      if (requestId) state.requests.push(requestId);
      const was = isMap(state.missed[card]) ? state.missed[card] : null;
      if (grade === "again") state.missed[card] = { at:iso(now), misses:(Number(was?.misses) || 0) + 1 };
      else if (was && !was.fixedAt) state.missed[card] = { ...was, fixedAt:iso(now) };
    } else {
      const { id, fixed } = want.mistake;
      if (works.some(m => m.id === id)) {
        if (fixed) state.fixed[id] = typeof state.fixed[id] === "string" ? state.fixed[id] : iso(now);
        else delete state.fixed[id];
      } else if (isMap(state.missed[id]) && decks.some(d => d.cards.some(c => c.id === id))) {
        const { fixedAt:_, ...was } = state.missed[id];
        state.missed[id] = fixed ? { ...was, fixedAt:state.missed[id].fixedAt || iso(now) } : was;
      } else throw failure("STALE_MISTAKE", "That mistake is no longer in this Task.", 409);
    }
    saveState(service, project, name, state);
    return viewOf(decks, works, state, now);
  });
}

module.exports = { read, act, parseCsv, STATE_DIR, DUE_SHOWN, DECK_BYTES, DECK_CARDS };
