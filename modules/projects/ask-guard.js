"use strict";
// The person's Asks are their own words (PE-1851). An agent may name the Line, but what was typed in the box stays as it was typed.
// While a Work runs, agents can write the Line's file themselves; PenEcho remembers each sent Ask as it last wrote it and puts back
// any an agent rewrote or removed. PenEcho's own changes (a deleted node, a new Ask, its markers) pass: only a change already on disk
// before PenEcho writes, or found when the Work ends, came from outside.
const F = require("./format.js");

const MARKER = /^\s*<!--[\s\S]*-->\s*$/;
const lineList = body => String(body || "").replace(/\r\n/g, "\n").split("\n");
// What the person said: the body without PenEcho's own markers, which it adds to an Ask as Works answer it.
const wordsOf = body => lineList(body).filter(line => !MARKER.test(line)).join("\n").replace(/\s+/g, " ").trim();
const markersOf = body => lineList(body).filter(line => MARKER.test(line)).map(line => line.trim());

function stepsOf(md) {
  try { return F.parseLine(String(md || "")).steps; } catch { return []; }
}
// Each sent Ask (not one still waiting to be sent, which the person may edit), with the step after it to find its place again.
function snapshot(md) {
  const steps = stepsOf(md), out = [];
  steps.forEach((s, i) => {
    if (!F.isSentAsk(s)) return;
    const next = steps.slice(i + 1).find(x => x.kind !== "ask");
    out.push({ when:s.when || "", via:s.via || "", body:String(s.body || "").trim(), words:wordsOf(s.body), anchor:next?.id || "" });
  });
  return out;
}
// The Ask in steps that is this kept one: the same words first, then the same heading in order.
function finder(steps) {
  const used = new Set();
  const asks = steps.filter(F.isSentAsk);
  return kept => {
    const same = asks.find(s => !used.has(s) && s.when === kept.when && s.via === kept.via && wordsOf(s.body) === kept.words)
      || asks.find(s => !used.has(s) && s.when === kept.when && s.via === kept.via);
    if (same) used.add(same);
    return same || null;
  };
}
function restoredBody(kept, current) {
  const marks = [...markersOf(kept.body)];
  for (const m of markersOf(current?.body)) if (!marks.includes(m)) marks.push(m);
  const words = lineList(kept.body).filter(line => !MARKER.test(line)).join("\n").trim();
  return [words, ...marks].filter(Boolean).join("\n\n");
}
// md with every kept Ask that changed outside PenEcho put back. disk is the file as it is now: an Ask PenEcho itself changed or removed
// since (still the same on disk) is left as md has it. Returns { md, restored } (restored counts the Asks put back).
function keep(md, kept, disk = md) {
  if (!kept?.length) return { md, restored:0 };
  const onDisk = finder(stepsOf(disk));
  const outside = kept.filter(k => { const there = onDisk(k); return !there || wordsOf(there.body) !== k.words; });
  if (!outside.length) return { md, restored:0 };
  let restored = 0;
  const next = F.updateSteps(md, steps => {
    const find = finder(steps);
    for (const k of outside) {
      const now = find(k);
      if (now) {
        if (wordsOf(now.body) === k.words) continue;
        now.body = restoredBody(k, now);
        restored++;
        continue;
      }
      const step = { kind:"ask", num:0, done:true, who:"you", took:"", when:k.when, via:k.via, wait:false, body:k.body };
      const at = k.anchor ? steps.findIndex(s => s.id === k.anchor) : -1;
      steps.splice(at < 0 ? steps.length : at, 0, step);
      restored++;
    }
  });
  return { md:restored ? next : md, restored };
}

module.exports = { snapshot, keep, wordsOf };
