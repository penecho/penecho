"use strict";
// The tick lists in a person's own words: which can be seen, and ticking one.
const LINE_STATUS = require("../../../packages/shared/line-status.js");

const TASK_LIST_ITEM = /^(\s*(?:[-*]|\d+\.)\s+\[)( |x|X)(\]\s+)(.*?)(\r?)$/;
const TASK_MATH_BLOCK = /^\s*(\$\$|\\\[|\\begin\{(?:equation|align|gather|multline|eqnarray|displaymath)\*?\})/;
const TASK_OPEN_TAG = /<([a-z]+[-_][\w-]*)\b[^>]*>/gi;
function collectVisibleTasks(lines, startLine, endLine, { stripAskTags = false } = {}) {
  const found = [];
  let fence = false, comment = false, mathClose = "", inList = false, hideTag = "";
  for (let i = startLine; i < endLine; i++) {
    const raw = lines[i], line = raw.replace(/\r$/, "");
    if (hideTag) {
      const closeRe = new RegExp(`</${hideTag}>`, "i");
      if (closeRe.test(line)) hideTag = "";
      continue;
    }
    if (comment) { if (line.includes("-->")) comment = false; continue; }
    if (mathClose) { if (line.includes(mathClose)) mathClose = ""; continue; }
    if (!fence && /^<!--/.test(line)) { if (!line.includes("-->")) comment = true; inList = false; continue; }
    if (/^```/.test(line)) { fence = !fence; inList = false; continue; }
    if (fence) continue;
    if (stripAskTags) {
      // Skip the app blocks LINE_STATUS.askOnly hides (e.g. <system-reminder>...</system-reminder>); other tags are the person's words.
      const selfClosed = line.match(/^\s*<([a-z]+[-_][\w-]*)\b[^>]*\/>\s*$/i);
      if (selfClosed && LINE_STATUS.isAppTag(selfClosed[1])) continue;
      TASK_OPEN_TAG.lastIndex = 0;
      let mTag;
      while ((mTag = TASK_OPEN_TAG.exec(line))) {
        const tag = mTag[1], full = mTag[0];
        if (/\/>$/.test(full) || !LINE_STATUS.isAppTag(tag)) continue;
        const after = line.slice(TASK_OPEN_TAG.lastIndex);
        if (!new RegExp(`</${tag}>`, "i").test(after)) { hideTag = tag; break; }
      }
      if (hideTag) continue;
    }
    if (!line.trim()) { inList = false; continue; }
    if (inList && /^\s{2,}/.test(line) && !/^\s*(?:[-*]|\d+\.)\s+/.test(line)) continue;
    if (!inList && TASK_MATH_BLOCK.test(line)) {
      const open = line.trim(), env = open.match(/^\\begin\{([a-z]+)(\*?)\}/);
      const close = open.startsWith("$$") ? "$$" : open.startsWith("\\[") ? "\\]" : `\\end{${env[1]}${env[2]}}`;
      const rest = env ? open.slice(open.indexOf("}") + 1) : open.slice(2);
      if (!rest.includes(close)) mathClose = close;
      continue;
    }
    if (/^\s*(?:[-*]|\d+\.)\s+/.test(line)) {
      inList = true;
      const m = raw.match(TASK_LIST_ITEM);
      if (m) found.push({ lineIndex: i, match: m, text: m[4].trim() });
      continue;
    }
    inList = false;
  }
  return found;
}
function toggleTaskInRange(md, startLine, endLine, { index, checked, expected = "", stripAskTags = false }) {
  if (!Number.isInteger(index) || index < 0) return { error: "BAD_TASK" };
  const lines = String(md ?? "").split("\n");
  const tasks = collectVisibleTasks(lines, startLine, endLine, { stripAskTags });
  const want = typeof expected === "string" ? expected.trim() : "";
  let hit = tasks[index] || null;
  if (want) {
    if (!hit || hit.text !== want) {
      const matches = tasks.filter(t => t.text === want);
      if (matches.length === 1) hit = matches[0];
      else return { error: "TASK_CHANGED" };
    }
  }
  if (!hit) return { error: "NOT_FOUND" };
  const m = hit.match;
  const mark = checked ? "x" : " ";
  const changed = m[2].toLowerCase() !== (checked ? "x" : " ");
  if (changed) lines[hit.lineIndex] = `${m[1]}${mark}${m[3]}${m[4]}${m[5]}`;
  return { changed, text: lines.join("\n") };
}

module.exports = { toggleTaskInRange };
