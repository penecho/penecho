"use strict";
// The file of one Work: what was asked, the result, how, and what changed.
const L = require("../layout.js");
const { formatFrontLine, splitFront } = require("./front.js");
const { FENCE_OPEN, PENECHO_WRAPPER_LINE, RESULT_OPEN, fenceCloserAfter, findSection, resultCloserAfter, sectionText, setSection } = require("./sections.js");
const { AGENT_LIKE, linksIn } = require("./steps.js");
const { splitSteps, withoutLinkLines } = require("./step-list.js");
const { parseTasks, renderTasks, withoutTasks } = require("./tasks.js");
const { updateSteps } = require("./line.js");

function parseDetailTasks(md) {
  const raw = sectionText(md, "Result");
  return raw == null ? [] : parseTasks(resultOf(raw).text);
}
// For writing a Work's result from a parsed list (parse -> change -> render); the service only rewrites one line.
function setDetailTasks(md, list) {
  const source = String(md ?? ""), current = sectionText(source, "Result");
  if (current == null) return list && list.length ? `${source.trimEnd()}\n\n${renderTasks(list)}\n` : source;
  const raw = resultOf(current).text, rest = withoutTasks(raw), rendered = list && list.length ? renderTasks(list) : "";
  if (!rest && !rendered && !parseTasks(raw).length) return source;
  const content = [rest, rendered].filter(Boolean).join("\n\n");
  const block = content ? `<!-- result: the agent's last message -->\n${content}\n<!-- /result -->` : "";
  return setSection(source, "Result", replaceResultBlock(current, block));
}
function addPicture(md, block, stepId = "") {
  const { front, body } = splitFront(md);
  if (!("status" in front) || !splitSteps(body).steps.length) {
    if (findSection(md, "Pictures")) { const current = sectionText(md, "Pictures"); return setSection(md, "Pictures", current ? `${current}\n\n${block}` : block); }
    return setSection(md, "Pictures", block);
  }
  return updateSteps(md, steps => {
    const target = steps.find(s => s.id === stepId && AGENT_LIKE(s)) || [...steps].reverse().find(AGENT_LIKE) || steps[steps.length - 1], at = target.body.search(/\n*\[details\]\(/i);
    target.body = at < 0 ? [target.body, block].filter(Boolean).join("\n\n") : `${target.body.slice(0, at).trimEnd()}\n\n${block}\n\n${target.body.slice(at).trim()}`;
  });
}
// ---------- A piece of work's detail file ----------
function initialDetail({ slug, title, label, who, started, asks = [], now = "Starting" }) {
  const asked = asks.map(a => withoutLinkLines(a.body)).filter(Boolean).map(text => text.slice(0, 4000).split("\n").map(line => `> ${line}`).join("\n")).join("\n>\n");
  const meta = [
    formatFrontLine("line", L.lineFromDetail(slug)),
    formatFrontLine("step", label),
    formatFrontLine("who", `@${who}`),
    formatFrontLine("started", started),
  ].join("\n");
  return `---\n${meta}\n---\n\n# ${label}: ${title}\n\n[Back to ${slug}.md](${L.lineFromDetail(slug)})\n\n${asked ? `## Asked\n\n${asked}\n\n` : ""}## Now\n\n${now}\n`;
}
const setNow = (md, text) => setSection(md, "Now", text, ["Result", "Changes", "How it was done"]);
// Words that joined a Work while it ran are asked too.
function addAsked(md, ask) {
  const text = withoutLinkLines(ask.body).slice(0, 4000);
  if (!text) return md;
  const quoted = text.split("\n").map(line => `> ${line}`).join("\n"), current = sectionText(md, "Asked");
  return setSection(md, "Asked", current ? `${current}\n>\n${quoted}` : quoted, ["Now", "Stopped", "Result", "Pictures", "Changes", "How it was done"]);
}
function replaceResultBlock(current, block) {
  const raw = String(current || "");
  if (!raw) return block;
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (RESULT_OPEN.test(lines[i])) {
      const close = resultCloserAfter(lines, i);
      if (close > i) return [...lines.slice(0, i), ...String(block).split(/\r?\n/), ...lines.slice(close + 1)].join("\n").trim();
    }
    const fm = FENCE_OPEN.exec(lines[i]);
    if (fm) { const close = fenceCloserAfter(lines, i, fm[1][0], fm[1].length); if (close > i) i = close; }
  }
  return [raw, block].filter(Boolean).join("\n\n");
}
// An Ask deleted from its Line leaves the Works that answered it too.
function removeAsked(md, ask) {
  const text = withoutLinkLines(ask.body).slice(0, 4000), current = sectionText(md, "Asked");
  if (!text || current == null) return md;
  const rows = value => String(value).trim().split(/\r?\n/).map(line => line.trimEnd()), all = rows(current), gone = rows(text.split("\n").map(line => `> ${line}`).join("\n"));
  const at = all.findIndex((_, i) => gone.every((line, j) => all[i + j] === line));
  if (at < 0) return md;
  all.splice(at, gone.length);
  if (all[at] === ">") all.splice(at, 1); else if (at === all.length && all[at - 1] === ">") all.pop();
  return setSection(md, "Asked", all.length ? all.join("\n") : null);
}
// The agent's last message, whole. Links an agent put under Result stay.
function setResult(md, text) {
  const block = `<!-- result: the agent's last message -->\n${String(text).trim().slice(0, 40000)}\n<!-- /result -->`;
  const current = sectionText(md, "Result");
  if (current == null) return setSection(md, "Result", block, ["Changes", "How it was done"]);
  return setSection(md, "Result", replaceResultBlock(current, block), ["Changes", "How it was done"]);
}
// What the result section says, without its markers, and what it links to.
function resultOf(raw) {
  const lines = String(raw || "").split(/\r?\n/), out = [];
  const skip = new Set();
  for (let i = 0; i < lines.length; i++) {
    if (RESULT_OPEN.test(lines[i])) {
      skip.add(i);
      const close = resultCloserAfter(lines, i);
      if (close > i) skip.add(close);
      continue;
    }
    if (PENECHO_WRAPPER_LINE.test(lines[i])) skip.add(i);
    const fm = FENCE_OPEN.exec(lines[i]);
    if (fm) { const close = fenceCloserAfter(lines, i, fm[1][0], fm[1].length); if (close > i) i = close; }
  }
  for (let i = 0; i < lines.length; i++) if (!skip.has(i)) out.push(lines[i]);
  const text = out.join("\n").trim();
  return { text, links:linksIn(text) };
}
const HOW_MAX = 300;
// What was done, one line each. Enough for the next agent, without any tool's output.
function howBlock(rows) {
  const lines = [];
  for (const row of rows) {
    if (row.kind === "tool") { const target = String(row.target || "").split("\n")[0].replace(/`/g, "'").slice(0, 180); lines.push(`- ${row.verb}${target ? ` \`${target}\`` : ""}${row.state === "failed" ? " (failed)" : ""}`); }
    else if (row.kind === "error" || row.kind === "note") { const text = String(row.text).trim(), first = text.split("\n")[0].slice(0, 240); lines.push(`- ${first}${first.length < text.length ? "…" : ""}`); }
  }
  if (!lines.length) return null;
  return lines.length > HOW_MAX ? `${lines.slice(-HOW_MAX).join("\n")}\n\n${lines.length - HOW_MAX} earlier steps are left out.` : lines.join("\n");
}
function changesBlock({ files = [], branch = "" }) {
  if (!files.length) return null;
  const add = files.reduce((n, f) => n + f.add, 0), del = files.reduce((n, f) => n + f.del, 0);
  return `${branch ? `On branch \`${branch}\`: ` : ""}+${add} −${del} in ${files.length} ${files.length === 1 ? "file" : "files"}.\n\n${files.slice(0, 60).map(f => `- \`${f.path}\` +${f.add} −${f.del}`).join("\n")}${files.length > 60 ? `\n\n${files.length - 60} more files.` : ""}`;
}

module.exports = { addPicture, initialDetail, setNow, addAsked, replaceResultBlock, removeAsked, setResult, resultOf, howBlock, changesBlock, parseDetailTasks, setDetailTasks };
