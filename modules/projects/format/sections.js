"use strict";
// Sections of a Markdown file, and a result that may hold headings of its own.
const { ANSWERED, DECIDED, HANDOFFS, QUESTIONS } = require("./words.js");
const { STEP_HEAD } = require("./steps.js");

// ---------- Sections ----------
const RESULT_OPEN = /^\s*<!--\s*result:[^\n]*-->\s*$/;
const RESULT_CLOSE = /^\s*<!--\s*\/result\s*-->\s*$/;
const PENECHO_WRAPPER_LINE = /^\s*<!--\s*(?:result:[^\n]*|\/result|penecho:[^\n]*)\s*-->\s*$/;
const FENCE_OPEN = /^\s*(`{3,}|~{3,})/;
function fenceCloserAfter(lines, start, ch, len) {
  for (let i = start + 1; i < lines.length; i++) {
    const clean = lines[i].replace(/\r$/, ""), m = FENCE_OPEN.exec(clean);
    if (m && m[1][0] === ch && m[1].length >= len && /^\s*$/.test(clean.slice(m[0].length))) return i;
  }
  return -1;
}
function resultCloserAfter(lines, start) {
  let unclosedFallback = -1;
  for (let i = start + 1; i < lines.length; i++) {
    const clean = lines[i].replace(/\r$/, "");
    if (RESULT_CLOSE.test(clean)) return i;
    const fm = FENCE_OPEN.exec(clean);
    if (fm) {
      const close = fenceCloserAfter(lines, i, fm[1][0], fm[1].length);
      if (close > i) {
        if (unclosedFallback < 0) {
          for (let j = i + 1; j < close; j++) {
            if (!RESULT_CLOSE.test(lines[j].replace(/\r$/, ""))) continue;
            let next = j + 1;
            while (next < lines.length && !lines[next].replace(/\r$/, "").trim()) next++;
            if (next >= lines.length || /^## /.test(lines[next].replace(/\r$/, ""))) {
              unclosedFallback = j;
              break;
            }
          }
        }
        i = close;
      }
    }
  }
  return unclosedFallback;
}
const ABOVE_SECTIONS = [QUESTIONS, DECIDED, ANSWERED, HANDOFFS, "Parts"];
function scanTopHeadings(md, { recoverUnclosed = false } = {}) {
  const lines = String(md).split("\n"), heads = [], protectedLines = new Set();
  for (let i = 0; i < lines.length; i++) {
    const clean = lines[i].replace(/\r$/, "");
    const fence = FENCE_OPEN.exec(clean);
    if (fence || RESULT_OPEN.test(clean)) {
      const close = fence ? fenceCloserAfter(lines, i, fence[1][0], fence[1].length) : resultCloserAfter(lines, i);
      // A Work detail viewer can recover later report sections from an interrupted write.
      // Line edits always protect unfinished examples through EOF.
      if (close < 0 && recoverUnclosed) continue;
      const end = close < 0 ? lines.length - 1 : close;
      for (; i <= end; i++) protectedLines.add(i);
      i--;
      continue;
    }
    const m = clean.match(STEP_HEAD);
    if (m) heads.push({ kind:"step", at:i, m, name:clean.slice(3).trimEnd() });
    else if (clean.startsWith("## ")) {
      const name = clean.slice(3).trimEnd();
      heads.push({ kind:ABOVE_SECTIONS.includes(name) ? "above" : "other", at:i, name });
    }
  }
  return { lines, heads, protectedLines };
}
function findSections(md, name, source = scanTopHeadings(md)) {
  const { lines, heads, protectedLines } = source;
  return heads.flatMap((head, i) => {
    if (head.name !== name) return [];
    const at = head.at, end = heads[i + 1]?.at ?? lines.length;
    return [{ lines, at, end, protectedLines, text:lines.slice(at + 1, end).join("\n").replace(/\r\n/g, "\n").trim() }];
  });
}
const findSection = (md, name) => findSections(md, name, scanTopHeadings(md, { recoverUnclosed:!ABOVE_SECTIONS.includes(name) }))[0];
const sectionText = (md, name) => findSection(md, name)?.text ?? null;
const allSectionTexts = (md, name, source) => {
  const texts = findSections(md, name, source).map(s => s.text).filter(Boolean);
  return texts.length ? texts.join("\n\n") : null;
};
function setSection(md, name, text, before = []) {
  const cr = /\r\n/.test(md) ? "\r" : "", eol = cr ? "\r\n" : "\n";
  const found = findSection(md, name);
  const block = text == null ? [] : [`## ${name}${cr}`, cr, ...String(text).trim().split(/\r?\n/).map(l => `${l}${cr}`), cr];
  const spliceClean = (lines, start, del, ins) => {
    lines.splice(start, del, ...ins);
    // Collapse consecutive blank lines only at the splice boundaries so blank lines inside code blocks stay intact.
    const trimBoundary = idx => {
      while (idx > 0 && idx < lines.length && !lines[idx].replace(/\r$/, "") && !lines[idx - 1].replace(/\r$/, "")) lines.splice(idx, 1);
    };
    trimBoundary(start + ins.length);
    trimBoundary(start);
    return lines.join("\n");
  };
  if (found) return spliceClean(found.lines, found.at, found.end - found.at, block);
  if (text == null) return md;
  for (const other of before) {
    const hit = findSection(md, other);
    if (hit) return spliceClean(hit.lines, hit.at, 0, block);
  }
  return `${String(md).trimEnd()}${eol}${eol}${block.map(l => l.replace(/\r$/, "")).join(eol)}`;
}
function removeAllSections(md, name) {
  const hits = findSections(md, name);
  if (!hits.length) return md;
  const { lines, protectedLines } = hits[0];
  for (const { at, end } of hits.reverse()) {
    const kept = lines.slice(at, end).filter((_, i) => protectedLines.has(at + i));
    lines.splice(at, end - at, ...kept);
  }
  return lines.join("\n");
}

module.exports = { RESULT_OPEN, RESULT_CLOSE, PENECHO_WRAPPER_LINE, FENCE_OPEN, fenceCloserAfter, resultCloserAfter, scanTopHeadings, findSections, findSection, sectionText, allSectionTexts, setSection, removeAllSections };
