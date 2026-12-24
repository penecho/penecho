"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { takeLines } = require("../../packages/platform/line-split.js");

// Feeds pieces through takeLines and returns every whole line plus what is left.
function feed(pieces) {
  let rest = "", out = [];
  for (const piece of pieces) { const split = takeLines(rest, piece); out.push(...split.lines); rest = split.rest; }
  return { out, rest };
}

test("takeLines gives the same lines as joining and splitting every piece", () => {
  const text = '{"a":1}\n{"b":2}\n\n{"c":"x\\ny"}\npartial';
  for (const size of [1, 2, 3, 5, 8, 13, text.length]) {
    const pieces = [];
    for (let i = 0; i < text.length; i += size) pieces.push(text.slice(i, i + size));
    let rest = "", old = [];
    for (const piece of pieces) { const lines = (rest + piece).split("\n"); rest = lines.pop(); old.push(...lines); }
    const got = feed(pieces);
    assert.deepEqual(got.out, old, `piece size ${size}`);
    assert.equal(got.rest, rest, `piece size ${size}`);
  }
});

test("takeLines keeps a piece with no line end and splits once when the end comes", () => {
  let split = takeLines("", "abc");
  assert.deepEqual([...split.lines], []);
  assert.equal(split.rest, "abc");
  split = takeLines(split.rest, "def\nghi");
  assert.deepEqual(split.lines, ["abcdef"]);
  assert.equal(split.rest, "ghi");
  split = takeLines(split.rest, "\n");
  assert.deepEqual(split.lines, ["ghi"]);
  assert.equal(split.rest, "");
});

test("a long line in small pieces is not copied again for every piece", () => {
  const line = JSON.stringify({ id:1, result:{ text:"x".repeat(4 * 1024 * 1024) } });
  const pieces = [];
  for (let i = 0; i < line.length; i += 1024) pieces.push(line.slice(i, i + 1024));
  pieces.push("\n");
  const started = process.hrtime.bigint();
  const got = feed(pieces);
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.equal(got.out.length, 1);
  assert.equal(got.out[0].length, line.length);
  assert.equal(got.rest, "");
  // Joining and splitting every piece took about a second here (4096 pieces); one split takes a few milliseconds.
  assert.ok(ms < 200, `took ${ms.toFixed(0)} ms`);
});
