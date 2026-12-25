"use strict";
// Small tasks for the person.
const { fenceCloserAfter } = require("./sections.js");

// ---------- Small tasks for the person ----------
// A Work's result can end with a short list the person acts on by hand. The choice is written on the task's own line, so the
// next run of the Line reads it from plain Markdown:
//   ### Tasks for you
//   - [ ] Post the X thread
//     ```text
//     the text to copy
//     ```
//   - [x] Reply on HN — done · https://news.ycombinator.com/item?id=1
//   - [-] Discord post — skipped
const TASKS = "Tasks for you";
const TASKS_RULE = "When the person must do something by hand (post this, reply to that, upload, confirm), write a `### Tasks for you` section at the end of your result: one `- [ ]` item per task, and under an item a fenced code block marked `text` with the exact words to copy when there are any. Keep item titles short; the person's Done or Skip is written back on that same line, so do not restate it.";
const TASK_ITEM = /^(\s*)[-*]\s+\[([ xX-])\]\s+(.*?)\s*$/;
const TASK_FENCE = /^(\s*)(`{3,}|~{3,})\s*([^\s`]*)\s*$/;
function taskStateAndText(box, tail) {
  const skipped = String(tail).match(/^(.*?)\s+[—–]\s+skipped\s*$/i);
  if (box === "-" || skipped) return { state:"skipped", link:"", text:(skipped ? skipped[1] : String(tail)).trim() };
  const done = String(tail).match(/^(.*?)\s+[—–]\s+done(?:\s*·\s*(.*?))?\s*$/i);
  if (box.toLowerCase() === "x" || done) return { state:"done", link:(done?.[2] || "").trim(), text:(done ? done[1] : String(tail)).trim() };
  return { state:"open", link:"", text:String(tail).trim() };
}
// Where each "### Tasks for you" section sits, so nothing outside it is changed and a fence is never read as Markdown.
function taskSpans(text) {
  const lines = String(text || "").split("\n"), spans = [];
  let open = null, fence = null;
  for (let i = 0; i < lines.length; i++) {
    const clean = lines[i].replace(/\r$/, "");
    if (fence) {
      if (new RegExp(`^\\s*${fence.ch === "`" ? "`" : "~"}{${fence.len},}\\s*$`).test(clean)) fence = null;
      continue;
    }
    const fm = /^\s*(`{3,}|~{3,})/.exec(clean);
    if (fm) { fence = { ch:fm[1][0], len:fm[1].length }; continue; }
    const hm = /^(#{1,6})\s+(.*?)\s*$/.exec(clean);
    if (!hm) continue;
    if (open && hm[1].length <= open.level) { open.end = i; spans.push(open); open = null; }
    if (!open && hm[1].length >= 2 && /^tasks for you$/i.test(hm[2])) open = { start:i, level:hm[1].length, end:lines.length };
  }
  if (open) spans.push(open);
  return { lines, spans };
}
// The fenced block indented under a task is the words to copy. A task without one has no Copy button.
function taskCopyAfter(lines, at, end, indent) {
  let j = at + 1;
  while (j < end && !lines[j].replace(/\r$/, "").trim()) j++;
  if (j >= end) return null;
  const open = TASK_FENCE.exec(lines[j].replace(/\r$/, ""));
  if (!open || open[1].length <= indent) return null;
  const ch = open[2][0], len = open[2].length, close = fenceCloserAfter(lines, j, ch, len);
  if (close < 0 || close >= end) return null;
  const base = open[1].length, body = [];
  for (let k = j + 1; k < close; k++) {
    const clean = lines[k].replace(/\r$/, "");
    body.push(clean.length >= base ? clean.slice(base) : clean.replace(/^\s+/, ""));
  }
  return { text:body.join("\n"), end:close };
}
function scanTasks(text) {
  const { lines, spans } = taskSpans(text), tasks = [];
  for (const span of spans) {
    let i = span.start + 1;
    while (i < span.end) {
      const clean = lines[i].replace(/\r$/, "");
      const fence = /^(\s*)(`{3,}|~{3,})/.exec(clean);
      if (fence) {
        const close = fenceCloserAfter(lines, i, fence[2][0], fence[2].length);
        i = close > i ? close + 1 : span.end;
        continue;
      }
      const m = TASK_ITEM.exec(clean);
      if (!m) { i++; continue; }
      const parsed = taskStateAndText(m[2], m[3]), copy = taskCopyAfter(lines, i, span.end, m[1].length);
      tasks.push({ index:tasks.length, text:parsed.text, copy:copy?.text || "", state:parsed.state, link:parsed.link, line:i });
      i = copy ? copy.end + 1 : i + 1;
    }
  }
  return { lines, tasks };
}
function parseTasks(text) {
  return scanTasks(text).tasks;
}
function taskFenceFor(text) {
  const runs = [...String(text).matchAll(/`+/g)].map(m => m[0].length);
  return "`".repeat(Math.max(3, ...runs.map(n => n + 1)));
}
function renderTasks(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const body = list.map(task => {
    const title = String(task.text || "").trim(), state = task.state === "done" || task.state === "skipped" ? task.state : "open", link = String(task.link || "").replace(/[\r\n]+/g, " ").trim();
    const head = state === "done" ? `- [x] ${title} — done${link ? ` · ${link}` : ""}` : state === "skipped" ? `- [-] ${title} — skipped` : `- [ ] ${title}`;
    const copy = String(task.copy || "").replace(/\r\n/g, "\n").replace(/\n+$/, "");
    if (!copy) return head;
    const fence = taskFenceFor(copy);
    return `${head}\n  ${fence}text\n${copy.split("\n").map(line => line ? `  ${line}` : "").join("\n")}\n  ${fence}`;
  }).join("\n");
  return `### ${TASKS}\n\n${body}`;
}
// Writes the person's choice on the task's own line, leaving its words and fenced block as they are.
function setTaskState(md, { index, text = "", state = "open", link = "" } = {}) {
  const source = String(md ?? ""), { lines, tasks } = scanTasks(source);
  const wanted = state === "done" || state === "skipped" ? state : "open", expected = String(text || "").trim();
  const numbered = Number.isInteger(index) && index >= 0 ? tasks[index] : null;
  const hit = (numbered && (!expected || numbered.text === expected) ? numbered : null) || (expected ? tasks.find(task => task.text === expected) : null);
  if (!hit) return { text:source, changed:false };
  const raw = lines[hit.line], cr = raw.endsWith("\r") ? "\r" : "", original = raw.replace(/\r$/, "");
  const m = /^(\s*)([-*])\s+\[[ xX-]\]\s+/.exec(original);
  if (!m) return { text:source, changed:false };
  const kept = String(hit.text || "").trim(), cleanLink = String(link || "").replace(/[\r\n]+/g, " ").trim();
  const body = wanted === "done" ? `${kept} — done${cleanLink ? ` · ${cleanLink}` : ""}` : wanted === "skipped" ? `${kept} — skipped` : kept;
  const next = `${m[1]}${m[2]} [${wanted === "done" ? "x" : wanted === "skipped" ? "-" : " "}] ${body}`;
  if (next === original) return { text:source, changed:false };
  lines[hit.line] = next + cr;
  return { text:lines.join("\n"), changed:true };
}
// What a result says once its task section is shown as cards instead.
function withoutTasks(text) {
  const source = String(text ?? ""), { lines, spans } = taskSpans(source);
  if (!spans.length) return source;
  const drop = new Set();
  for (const span of spans) for (let i = span.start; i < span.end; i++) drop.add(i);
  return lines.filter((_, i) => !drop.has(i)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

module.exports = { TASKS, TASKS_RULE, parseTasks, renderTasks, setTaskState, withoutTasks };
