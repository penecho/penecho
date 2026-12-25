"use strict";
// Questions an agent asks, and their answers.
const { QUESTIONS, hashText } = require("./words.js");
const { splitFront } = require("./front.js");
const { findSections, removeAllSections, scanTopHeadings, setSection } = require("./sections.js");
const { normalizeWho } = require("./steps.js");

const QUESTION_BOILERPLATE = "Tick one here, in any Markdown editor, or in PenEcho.";
function stripWhoAndBold(s) {
  let out = String(s || "").trim(), who = "";
  const wm = out.match(/^(.*?)\s*\(@([^)]+)\)\s*$/);
  if (wm) { out = wm[1].trim(); who = normalizeWho(wm[2]) || ""; }
  const bm = out.match(/^\*\*(.+?)\*\*\s*$/);
  if (bm) out = bm[1].trim();
  return { text:out, who };
}
function parseQuestions(text, { fallbackText = "", fallbackFrom = "agent", lineOffset = 0, protectedLines = null, defaultWorkId = "" } = {}) {
  const out = [];
  const defaultFrom = normalizeWho(fallbackFrom) || "agent";
  const defaultPrompt = String(fallbackText || "").trim() || "Choose an option";
  let current = null, promptLines = [], promptFrom = "", sawBlank = false, inComment = false, sectionWorkId = "", nextWorkId = "";
  const pushQ = (rawIdKey, qText, from) => {
    const wid = nextWorkId || sectionWorkId || defaultWorkId || "";
    current = { id:hashText(rawIdKey), text:qText.trim(), from:from || defaultFrom, explicitAuthor:from || "", ...(wid ? { workId:wid } : {}), options:[], ticked:null };
    out.push(current);
    promptLines = [];
    promptFrom = "";
    nextWorkId = "";
    sawBlank = false;
  };
  const lines = String(text || "").split("\n");
  const excluded = protectedLines || scanTopHeadings(text || "").protectedLines;
  for (const [index, rawLine] of lines.entries()) {
    if (excluded.has(index + lineOffset)) continue;
    const clean = rawLine.replace(/\r$/, ""), trimmed = clean.trim();
    const identity = trimmed.match(/^<!-- question-id: ([a-f0-9]{16}) -->$/);
    if (identity && current) { current.id = identity[1]; continue; }
    const workTag = trimmed.match(/^<!--\s*work:\s*([a-z0-9-]+)\s*-->$/i);
    if (workTag) {
      const wid = workTag[1].toLowerCase();
      if (current && current.options.length === 0) current.workId = wid;
      else if (!out.length && !current) sectionWorkId = wid;
      else nextWorkId = wid;
      continue;
    }
    if (inComment) { if (clean.includes("-->")) inComment = false; continue; }
    if (/^<!--/.test(trimmed)) { if (!clean.includes("-->")) inComment = true; continue; }
    if (!trimmed) { sawBlank = true; continue; }
    if (trimmed === QUESTION_BOILERPLATE) { sawBlank = true; continue; }

    const opt = trimmed.match(/^(?:[-*]|\d{1,3}[.)])\s+\[( |x|X)\]\s+(.+?)\s*$/);
    if (opt) {
      if (!current || promptLines.length) {
        const joined = promptLines.join(" ").trim();
        const qText = joined || defaultPrompt;
        pushQ(qText, qText, promptFrom);
      }
      current.options.push(opt[2]);
      (current.optionLines ||= []).push(index + lineOffset);
      if (opt[1] !== " ") {
        current.ticked = opt[2];
        (current.checkedOptions ||= []).push(current.options.length - 1);
      }
      sawBlank = false;
      continue;
    }

    const boldQ = trimmed.match(/^\*\*(.+?)\*\*(?:\s*\(@([^)]+)\))?\s*$/);
    if (boldQ) {
      pushQ(boldQ[1], boldQ[1], normalizeWho(boldQ[2]));
      continue;
    }

    const headQ = trimmed.match(/^#{2,6}\s+(.+?)\s*$/);
    if (headQ) {
      const parsed = stripWhoAndBold(headQ[1]);
      if (parsed.text) pushQ(parsed.text, parsed.text, parsed.who);
      continue;
    }

    const numQ = trimmed.match(/^\d{1,3}[.)]\s+(.+?)\s*$/);
    if (numQ) {
      const parsed = stripWhoAndBold(numQ[1]);
      if (parsed.text) pushQ(parsed.text, parsed.text, parsed.who);
      continue;
    }

    if (/^[-*_]{3,}$/.test(trimmed) || /^[-*]\s+/.test(trimmed) || /^>/.test(trimmed)) continue;
    if (current && current.options.length === 0) { sawBlank = false; continue; }
    if (sawBlank && promptLines.length) { promptLines = []; promptFrom = ""; }
    const parsed = stripWhoAndBold(trimmed);
    if (parsed.who) promptFrom = parsed.who;
    if (parsed.text) promptLines.push(parsed.text);
    sawBlank = false;
  }
  return identifyQuestions(out.filter(item => item.options.length));
}
function identifyQuestions(list) {
  const used = new Set();
  for (const q of list) {
    const original = q.id;
    for (let n = 2; used.has(q.id); n++) q.id = hashText(`${original}#${n}`);
    used.add(q.id);
  }
  return list;
}
function renderQuestions(list) {
  if (!list.length) return null;
  return `Tick one here, in any Markdown editor, or in PenEcho.\n\n${list.map(q => {
    const author = q.explicitAuthor ?? q.from;
    const head = `**${q.text}**${author ? ` (@${author})` : ""}`;
    const meta = [
      (q.rawId || q.id) && (q.rawId || q.id) !== hashText(q.text) ? `<!-- question-id: ${q.rawId || q.id} -->` : "",
      (q.workId || q.inlineWorkId) ? `<!-- work: ${q.workId || q.inlineWorkId} -->` : "",
    ].filter(Boolean);
    return `${[head, ...meta].join("\n")}\n\n${q.options.map((o, i) => `- [${(q.checkedOptions ? q.checkedOptions.includes(i) : o === q.ticked) ? "x" : " "}] ${o}`).join("\n")}`;
  }).join("\n\n")}`;
}
function parseDetailQuestions(md, { workId = "", fallbackText = "", fallbackFrom = "agent" } = {}) {
  const { front, body } = splitFront(md);
  const defaultFrom = normalizeWho(front.who) || normalizeWho(fallbackFrom) || "agent";
  const fallbackWhy = String(fallbackText || front.why || "").trim();
  const frontLines = String(md).slice(0, String(md).length - body.length).split("\n").length - 1;
  const source = scanTopHeadings(body);
  const qs = identifyQuestions(findSections(body, QUESTIONS, source).flatMap(({ lines, at, end, protectedLines }) =>
    parseQuestions(lines.slice(at + 1, end).join("\n"), { fallbackText:fallbackWhy, fallbackFrom:defaultFrom, lineOffset:at + 1, protectedLines, defaultWorkId:workId })));
  for (const q of qs) {
    q.optionLines = (q.optionLines || []).map(n => n + frontLines);
    if (workId) q.workId = workId;
    q.source = "work";
  }
  return qs;
}
function setDetailQuestions(md, list) {
  const clean = removeAllSections(md, QUESTIONS).replace(/\n{3,}$/g, "\n");
  if (!list || !list.length) return clean;
  const rendered = renderQuestions(list.map(q => ({ ...q, workId:"" })));
  return rendered ? setSection(clean, QUESTIONS, rendered) : clean;
}

module.exports = { parseQuestions, identifyQuestions, renderQuestions, parseDetailQuestions, setDetailQuestions };
