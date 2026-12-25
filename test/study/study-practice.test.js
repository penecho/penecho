"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Store } = require("../../modules/projects/store.js");
const { nextReview } = require("../../packages/shared/note-card.js");
const Study = require("../../modules/study/study-practice.js");

const MIN = 60000, NOW = Date.parse("2026-12-14T09:00:00.000Z");
const SLUG = "learn-biology";

function setup(t, slug = SLUG) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "study-practice-"));
  const directory = path.join(root, "state"); fs.mkdirSync(directory);
  const store = new Store({ directory });
  const project = store.create({ name:"Study", docsPath:path.join(root, "Docs") });
  const docs = project.docsPath;
  const put = (rel, text) => { const file = path.join(docs, rel); fs.mkdirSync(path.dirname(file), { recursive:true }); fs.writeFileSync(file, text); return file; };
  put(`lines/${slug}.md`, `---\ntitle: Learn biology\nstatus: done\n---\n\n# Learn biology\n`);
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  return { root, directory, service:{ store }, project, docs, put, restart:() => ({ store:new Store({ directory }) }) };
}
const workFile = (mistakes, extra = "") => `---\nline: ../../lines/${SLUG}.md\nstep: Work 1\nended at: 2026-12-13T10:00:00.000Z\n${mistakes === undefined ? "" : `mistakes: ${JSON.stringify(JSON.stringify(mistakes))}\n`}${extra}---\n\n# Work 1\n`;
const sha12 = text => crypto.createHash("sha1").update(text).digest("hex").slice(0, 12);

test("parses RFC 4180 CSV with quotes, commas, doubled quotes and line breaks", () => {
  const rows = Study.parseCsv('front,back\r\n"a, b","say ""hi"""\n"two\nlines",plain\nlast,row');
  assert.deepEqual(rows, [["front", "back"], ["a, b", 'say "hi"'], ["two\nlines", "plain"], ["last", "row"]]);
  assert.deepEqual(Study.parseCsv("﻿q,a\n"), [["q", "a"]]);
});

test("decks skip a front,back or question,answer header and need a header or a flashcard name", async t => {
  const f = setup(t);
  f.put(`files/${SLUG}/cells.csv`, 'Front,Back\n"What holds DNA, mostly?",The nucleus\nATP,"Energy ""currency"""\n');
  f.put(`files/${SLUG}/unit-2/quiz.csv`, "question,answer\nOsmosis,Water moving across a membrane\n");
  f.put(`files/${SLUG}/flashcards-unit-3.csv`, "Mitosis,Cell division\n");
  f.put(`files/${SLUG}/budget.csv`, "month,cost\nJan,10\n");
  f.put(`files/${SLUG}/a/b/c/d/deep.csv`, "front,back\nToo,deep\n");
  f.put(`works/${SLUG}/made.csv`, "front,back\nFrom a Work,Yes\n");
  const view = await Study.read(f.service, f.project, SLUG, { now:NOW });
  assert.deepEqual(view.decks.map(d => [d.path, d.count]).sort(), [
    [`files/${SLUG}/cells.csv`, 2], [`files/${SLUG}/flashcards-unit-3.csv`, 1], [`files/${SLUG}/unit-2/quiz.csv`, 1], [`works/${SLUG}/made.csv`, 1],
  ]);
  assert.equal(view.decks.find(d => d.path.endsWith("cells.csv")).title, "cells");
  const fronts = view.due.map(c => c.front).sort();
  assert.deepEqual(fronts, ["ATP", "From a Work", "Mitosis", "Osmosis", "What holds DNA, mostly?"]);
  assert.equal(view.due.find(c => c.front === "ATP").back, 'Energy "currency"');
  assert.equal(view.cardCount, 5);
  for (const card of view.due) assert.match(card.id, /^[0-9a-f]{12}$/);
  // Ids are stable across reads and restarts.
  const again = await Study.read(f.restart(), f.project, SLUG, { now:NOW });
  assert.deepEqual(again.due.map(c => c.id), view.due.map(c => c.id));
});

test("a repeated card gets its own stable id", async t => {
  const f = setup(t);
  f.put(`files/${SLUG}/cards.csv`, "front,back\nSame,Card\nSame,Card\n");
  const view = await Study.read(f.service, f.project, SLUG, { now:NOW });
  assert.equal(view.cardCount, 2);
  assert.notEqual(view.due[0].id, view.due[1].id);
});

test("new cards are due; again comes back in 10 minutes; good and easy move up the Leitner boxes", async t => {
  const f = setup(t);
  f.put(`files/${SLUG}/cards.csv`, "front,back\nA,1\nB,2\nC,3\n");
  let view = await Study.read(f.service, f.project, SLUG, { now:NOW });
  assert.equal(view.dueCount, 3);
  assert.ok(view.due.every(c => c.box === 0));
  const id = front => view.due.find(c => c.front === front).id;
  const [a, b, c] = ["A", "B", "C"].map(id);
  view = await Study.act(f.service, f.project, SLUG, { grade:{ card:a, grade:"again" } }, { now:NOW });
  view = await Study.act(f.service, f.project, SLUG, { grade:{ card:b, grade:"good" } }, { now:NOW });
  view = await Study.act(f.service, f.project, SLUG, { grade:{ card:c, grade:"easy" } }, { now:NOW });
  const state = JSON.parse(fs.readFileSync(path.join(f.docs, ".penecho", "study", `${SLUG}.json`), "utf8"));
  assert.equal(state.cards[a].due, NOW + 10 * MIN);
  assert.equal(state.cards[a].box, 0);
  assert.deepEqual(state.cards[b], nextReview({}, "good", NOW));
  assert.deepEqual(state.cards[c], nextReview({}, "easy", NOW));
  assert.ok(state.cards[b].box === 1 && state.cards[c].box === 2);
  // Right after grading nothing is due; ten minutes later the missed card is.
  assert.equal(view.dueCount, 0);
  view = await Study.read(f.service, f.project, SLUG, { now:NOW + 10 * MIN });
  assert.deepEqual(view.due.map(x => x.id), [a]);
  // A second good on b moves it up again from its own box.
  view = await Study.act(f.service, f.project, SLUG, { grade:{ card:b, grade:"good" } }, { now:NOW + 2 * 86400000 });
  const after = JSON.parse(fs.readFileSync(path.join(f.docs, ".penecho", "study", `${SLUG}.json`), "utf8"));
  assert.equal(after.cards[b].box, 2);
  assert.equal(after.history.length, 4);
  assert.deepEqual(Object.keys(after.history[0]).sort(), ["at", "box", "card", "due", "grade"].sort());
});

test("due lists missed cards first, then due ones, then new ones, at most 40", async t => {
  const f = setup(t);
  const rows = Array.from({ length:60 }, (_, i) => `Q${i},A${i}`).join("\n");
  f.put(`files/${SLUG}/cards.csv`, `front,back\n${rows}\n`);
  let view = await Study.read(f.service, f.project, SLUG, { now:NOW });
  const byFront = Object.fromEntries(view.due.map(c => [c.front, c.id]));
  assert.equal(view.due.length, 40);
  assert.equal(view.dueCount, 60);
  await Study.act(f.service, f.project, SLUG, { grade:{ card:byFront.Q5, grade:"good" } }, { now:NOW - 3 * 86400000 });
  await Study.act(f.service, f.project, SLUG, { grade:{ card:byFront.Q9, grade:"again" } }, { now:NOW - 20 * MIN });
  view = await Study.read(f.service, f.project, SLUG, { now:NOW });
  assert.deepEqual(view.due.slice(0, 3).map(c => c.front), ["Q9", "Q5", "Q0"]);
  assert.equal(view.due[1].box, 1);
});

test("again counts as a mistake that can be practised again; a later right answer resolves it and keeps the history", async t => {
  const f = setup(t);
  f.put(`files/${SLUG}/cards.csv`, "front,back\nKrebs cycle,In the mitochondria\n");
  let view = await Study.read(f.service, f.project, SLUG, { now:NOW });
  const card = view.due[0].id;
  view = await Study.act(f.service, f.project, SLUG, { grade:{ card, grade:"again" } }, { now:NOW });
  const missed = view.mistakes.find(m => m.card === card);
  assert.ok(missed, "the missed card is listed as a mistake");
  assert.equal(missed.text, "Krebs cycle");
  assert.equal(missed.fix, "In the mitochondria");
  // Practised straight from the mistakes list, before it is due again.
  view = await Study.act(f.service, f.project, SLUG, { grade:{ card, grade:"good" } }, { now:NOW + MIN });
  assert.equal(view.mistakes.some(m => m.card === card), false);
  assert.ok(view.resolved.some(m => m.card === card));
  const state = JSON.parse(fs.readFileSync(path.join(f.docs, ".penecho", "study", `${SLUG}.json`), "utf8"));
  assert.deepEqual(state.history.map(h => h.grade), ["again", "good"]);
});

test("mistakes come from Work fronts; fixed ones move to resolved and stay there after a restart", async t => {
  const f = setup(t);
  f.put(`works/${SLUG}/work-1.md`, workFile([{ text:"Mixed up mitosis and meiosis", fix:"Meiosis halves the chromosomes" }, { text:"Sign error in step 2", fix:"Keep the minus" }]));
  f.put(`works/${SLUG}/work-2.md`, workFile(undefined));
  f.put(`works/${SLUG}/work-3.md`, workFile(null, "mistakes: not json\n"));
  let view = await Study.read(f.service, f.project, SLUG, { now:NOW });
  assert.equal(view.mistakes.length, 2);
  const first = view.mistakes.find(m => m.text === "Mixed up mitosis and meiosis");
  assert.equal(first.id, sha12("work-1" + "Mixed up mitosis and meiosis"));
  assert.deepEqual({ fix:first.fix, work:first.work, at:first.at }, { fix:"Meiosis halves the chromosomes", work:"work-1", at:"2026-12-13T10:00:00.000Z" });
  view = await Study.act(f.service, f.project, SLUG, { mistake:{ id:first.id, fixed:true } }, { now:NOW });
  assert.deepEqual(view.mistakes.map(m => m.text), ["Sign error in step 2"]);
  assert.deepEqual(view.resolved.map(m => m.id), [first.id]);
  const restarted = await Study.read(f.restart(), f.project, SLUG, { now:NOW });
  assert.deepEqual(restarted.resolved.map(m => m.id), [first.id]);
  assert.equal(restarted.mistakes.length, 1);
  view = await Study.act(f.restart(), f.project, SLUG, { mistake:{ id:first.id, fixed:false } }, { now:NOW });
  assert.equal(view.mistakes.length, 2);
  assert.equal(view.resolved.length, 0);
});

test("a repeated request is counted once, and grades sent together are all kept", async t => {
  const f = setup(t);
  f.put(`files/${SLUG}/cards.csv`, "front,back\nA,1\nB,2\n");
  const view = await Study.read(f.service, f.project, SLUG, { now:NOW });
  const [a, b] = view.due.map(c => c.id);
  await Study.act(f.service, f.project, SLUG, { grade:{ card:a, grade:"good", requestId:"r-1" } }, { now:NOW });
  await Study.act(f.restart(), f.project, SLUG, { grade:{ card:a, grade:"good", requestId:"r-1" } }, { now:NOW + MIN });
  let state = JSON.parse(fs.readFileSync(path.join(f.docs, ".penecho", "study", `${SLUG}.json`), "utf8"));
  assert.equal(state.history.length, 1);
  assert.equal(state.cards[a].count, 1);
  await Promise.all(Array.from({ length:6 }, (_, i) => Study.act(f.service, f.project, SLUG, { grade:{ card:i % 2 ? a : b, grade:"good", requestId:`p-${i}` } }, { now:NOW + i })));
  state = JSON.parse(fs.readFileSync(path.join(f.docs, ".penecho", "study", `${SLUG}.json`), "utf8"));
  assert.equal(state.history.length, 7);
  assert.equal(state.cards[a].count, 4);
  assert.equal(state.cards[b].count, 3);
});

test("bad grades, unknown cards and mistakes, and other Tasks are refused", async t => {
  const f = setup(t);
  f.put(`files/${SLUG}/cards.csv`, "front,back\nA,1\n");
  const view = await Study.read(f.service, f.project, SLUG, { now:NOW });
  const card = view.due[0].id;
  await assert.rejects(Study.act(f.service, f.project, SLUG, { grade:{ card, grade:"hard" } }), { code:"BAD_GRADE" });
  await assert.rejects(Study.act(f.service, f.project, SLUG, { grade:{ card:"000000000000", grade:"good" } }), { code:"STALE_CARD" });
  await assert.rejects(Study.act(f.service, f.project, SLUG, { mistake:{ id:"000000000000", fixed:true } }), { code:"STALE_MISTAKE" });
  await assert.rejects(Study.act(f.service, f.project, SLUG, { mistake:{ id:"x", fixed:"yes" } }), { code:"BAD_REQUEST" });
  await assert.rejects(Study.act(f.service, f.project, SLUG, {}), { code:"BAD_REQUEST" });
  for (const slug of ["../lines", "a/b", "", ".penecho", "no-such-task"]) {
    await assert.rejects(Study.read(f.service, f.project, slug), { status:slug === "no-such-task" ? 404 : 400 });
  }
  assert.equal(fs.existsSync(path.join(f.docs, ".penecho", "study")), false, "nothing was written");
});

test("a deck outside the Task's folder is refused, even through a link", async t => {
  const f = setup(t);
  f.put(`files/other-task/secret.csv`, "front,back\nSecret,Card\n");
  f.put(`files/${SLUG}/cards.csv`, "front,back\nMine,Card\n");
  fs.symlinkSync(path.join(f.docs, "files", "other-task", "secret.csv"), path.join(f.docs, "files", SLUG, "linked.csv"));
  fs.symlinkSync(path.join(f.docs, "files", "other-task"), path.join(f.docs, "files", SLUG, "linked-folder"));
  const outside = path.join(f.root, "outside.csv"); fs.writeFileSync(outside, "front,back\nOutside,Card\n");
  fs.symlinkSync(outside, path.join(f.docs, "files", SLUG, "outside.csv"));
  const view = await Study.read(f.service, f.project, SLUG, { now:NOW });
  assert.deepEqual(view.due.map(c => c.front), ["Mine"]);
  assert.deepEqual(view.decks.map(d => d.path), [`files/${SLUG}/cards.csv`]);
  // The Task's whole files folder as a link to somewhere else is refused too.
  const g = setup(t, "linked-task");
  const away = fs.mkdtempSync(path.join(os.tmpdir(), "study-away-"));
  t.after(() => fs.rmSync(away, { recursive:true, force:true }));
  fs.writeFileSync(path.join(away, "cards.csv"), "front,back\nAway,Card\n");
  fs.mkdirSync(path.join(g.docs, "files"), { recursive:true });
  fs.symlinkSync(away, path.join(g.docs, "files", "linked-task"));
  const linked = await Study.read(g.service, g.project, "linked-task", { now:NOW });
  assert.deepEqual(linked.decks, []);
});

test("a deck over 1 MB or 2000 cards is cut at the limit", async t => {
  const f = setup(t);
  const many = Array.from({ length:2600 }, (_, i) => `Q${i},A${i}`).join("\n");
  f.put(`files/${SLUG}/many.csv`, `front,back\n${many}\n`);
  const long = "x".repeat(900);
  const big = Array.from({ length:1500 }, (_, i) => `B${i},${long}`).join("\n");
  f.put(`files/${SLUG}/big.csv`, `front,back\n${big}\n`);
  assert.ok(fs.statSync(path.join(f.docs, "files", SLUG, "big.csv")).size > 1024 * 1024);
  const view = await Study.read(f.service, f.project, SLUG, { now:NOW });
  const many2 = view.decks.find(d => d.path.endsWith("many.csv")), big2 = view.decks.find(d => d.path.endsWith("big.csv"));
  assert.equal(many2.count, 2000);
  assert.equal(many2.truncated, true);
  assert.ok(big2.count > 1000 && big2.count < 1500, `big deck kept ${big2.count}`);
  assert.equal(big2.truncated, true);
  assert.equal(view.cardCount, 2000 + big2.count);
});

test("a Task with no decks, no Works and no saved state gives empty lists", async t => {
  const f = setup(t);
  const view = await Study.read(f.service, f.project, SLUG, { now:NOW });
  assert.deepEqual(view, { dueCount:0, cardCount:0, due:[], decks:[], mistakes:[], resolved:[] });
});

test("a state file that cannot be read or parsed is never treated as empty or overwritten", async t => {
  const f = setup(t);
  f.put(`files/${SLUG}/cards.csv`, "front,back\nA,1\nB,2\n");
  const view = await Study.read(f.service, f.project, SLUG, { now:NOW });
  const [a, b] = view.due.map(c => c.id);
  await Study.act(f.service, f.project, SLUG, { grade:{ card:a, grade:"good" } }, { now:NOW });
  const file = path.join(f.docs, ".penecho", "study", `${SLUG}.json`);
  const saved = fs.readFileSync(file, "utf8");
  // A disk read error while grading B: the grade fails and A's history stays.
  const realRead = fs.readFileSync;
  fs.readFileSync = function (target, ...rest) {
    if (typeof target === "string" && path.basename(target) === `${SLUG}.json` && fs.realpathSync(target) === fs.realpathSync(file)) throw Object.assign(new Error("EIO: i/o error, read"), { code:"EIO" });
    return realRead.call(this, target, ...rest);
  };
  try {
    await assert.rejects(Study.act(f.service, f.project, SLUG, { grade:{ card:b, grade:"good" } }, { now:NOW + MIN }), { code:"STATE_UNREADABLE" });
    await assert.rejects(Study.read(f.service, f.project, SLUG, { now:NOW }), { code:"STATE_UNREADABLE" });
  } finally { fs.readFileSync = realRead; }
  assert.equal(fs.readFileSync(file, "utf8"), saved);
  await Study.act(f.service, f.project, SLUG, { grade:{ card:b, grade:"good" } }, { now:NOW + MIN });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).history.map(h => h.card), [a, b]);
  // A file that exists but does not parse, or has the wrong shape, is left exactly as it is.
  for (const broken of ["{not json", "", "[]", "null", '{"v":1,"history":"x"}']) {
    fs.writeFileSync(file, broken);
    await assert.rejects(Study.read(f.service, f.project, SLUG, { now:NOW }), { code:"STATE_BROKEN" });
    await assert.rejects(Study.act(f.service, f.project, SLUG, { grade:{ card:a, grade:"again" } }, { now:NOW }), { code:"STATE_BROKEN" });
    await assert.rejects(Study.act(f.service, f.project, SLUG, { mistake:{ id:a, fixed:true } }, { now:NOW }), { code:"STATE_BROKEN" });
    assert.equal(fs.readFileSync(file, "utf8"), broken);
  }
});
