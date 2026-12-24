"use strict";
// What an agent says after its answer: a title, next steps, helpers, parts.
const path = require("node:path");
const { JUNK_TITLE, NEW_TITLE, legacyClipTitle, titleFromText } = require("./words.js");
const { AGENT_LIKE, normalizeWho } = require("./steps.js");
const { firstPara } = require("./step-list.js");

// The question a reply ends on, if it ends on one.
// ---------- A line's title, from the agent ----------
// While a line has no name of its own, the prompt asks the agent to end its reply with one comment PenEcho reads and takes out of the result:
//   <!-- penecho: title="A short line title" -->
// Any comment of this kind is taken out, whatever else it holds (older replies also carried tags). The title goes in the line's file as its
// `# heading`, with `title by: <agent>`. Once an agent or the person named it (`title by: you`, written by Rename), later agent titles are ignored.
const META = /<!--\s*penecho:([\s\S]*?)-->/gi;
// The comment's values, in order: [[name, value], …]. A value may hold its own quotation marks, plain or written \" (`ask="Q? | Show "x" | No"`):
// it closes at the first one with the comment's end or another value after it, not at the first one inside (PE-1850).
const META_NAMES = "title|tags|requirement|waiting|ask|used|next|helper|workflow|skip|page|mistake", META_CLOSE = { '"':'"', "“":"”", "'":"'" };
const META_OPEN = new RegExp(`\\b(${META_NAMES})\\s*=\\s*(["“'])`, "gi");
const META_END = new RegExp(`(?:\\s|[.,;/])*$|(?:\\s+|\\s*[,;]\\s*)(?:${META_NAMES})\\s*=\\s*["“']|(?:\\s+[\\w-]+\\s*=\\s*(?:"[^"]*"|“[^”]*”|'[^']*')){1,4}\\s*$`, "iy");
function metaValues(body) {
  const text = String(body), found = [], unclosed = new Set();
  const ends = at => { META_END.lastIndex = at; return META_END.test(text); };
  let m, at = 0;
  for (;;) {
    META_OPEN.lastIndex = at;
    if (!(m = META_OPEN.exec(text))) return found;
    const from = META_OPEN.lastIndex, close = META_CLOSE[m[2]], first = text.indexOf(close, from);
    let to = unclosed.has(close) ? -1 : first;
    while (to >= 0 && !ends(to + 1)) to = text.indexOf(close, to + 1);
    // Nothing closes it: the first mark does, as it always did, or it is no value at all.
    if (to < 0) { to = first; unclosed.add(close); }
    at = to < 0 ? from : to + 1;
    if (to >= 0) found.push([m[1].toLowerCase(), text.slice(from, to).replace(/\\(["'“”])/g, "$1").replace(/\s+/g, " ").trim()]);
  }
}
// Where a reply shows code: fenced blocks and `inline` spans. A comment written there is an example the agent is showing,
// like the hidden tag a design explains, so it stays in the text and is never read as the agent's own (PE-1619).
function codeRanges(text) {
  const ranges = [], fence = /^( {0,3})(`{3,}|~{3,})[^\n]*$/gm;
  let m, open = null;
  while ((m = fence.exec(text))) {
    if (!open) open = { from:m.index, mark:m[2] };
    else if (m[2][0] === open.mark[0] && m[2].length >= open.mark.length && !text.slice(m.index + m[1].length + m[2].length, m.index + m[0].length).trim()) { ranges.push([open.from, m.index + m[0].length]); open = null; }
  }
  if (open) ranges.push([open.from, text.length]);
  const inFence = at => ranges.some(([a, b]) => at >= a && at < b), ticks = /`+/g, spans = [];
  while ((m = ticks.exec(text))) {
    if (inFence(m.index)) continue;
    const close = text.indexOf(m[0], m.index + m[0].length);
    // A span ends at the next run of as many backticks, on the same paragraph.
    if (close < 0 || /\n[ \t]*\n/.test(text.slice(m.index, close)) || text[close + m[0].length] === "`") continue;
    spans.push([m.index, close + m[0].length]);
    ticks.lastIndex = close + m[0].length;
  }
  return [...ranges, ...spans];
}
// requirement: one the agent says this Work added or changed, for PenEcho to file in the Line's Topic (Knowledge.applyRequirement, PE-916).
// ask / waiting: blocking question(s) for the person, so the agent does not have to edit Work/Line files by hand (PE-1097).
// used: MEMORY.md lines that changed what the agent did, each named by a few of its words (memory.js citedLines, PE-1619).
// next: "Button label | the Ask to send", up to NEXT_MOST of them: what the agent offers as the Line's next step, one click each.
const NEXT_MOST = 3;
function nextSteps(values, into) {
  for (const [name, said] of values) {
    if (name !== "next") continue;
    const bar = said.indexOf("|");
    const label = (bar < 0 ? said : said.slice(0, bar)).trim().slice(0, 80), ask = (bar < 0 ? said : said.slice(bar + 1)).trim().slice(0, 1200);
    if (label && ask && !/^none$/i.test(label) && into.length < NEXT_MOST && !into.some(x => x.ask === ask)) into.push({ label, ask });
  }
}
// helper: "Skill name | what it changed, or that it did not matter": one per Skill a workflow step gave the agent, so the step's Helpers
// tab can say how it helped. The words are the agent's own and short; which Skills were really given is decided where they are shown.
const HELPER_MOST = 8, HELPER_NOTE_MAX = 200;
function helperNotes(values, into) {
  for (const [name, said] of values) {
    if (name !== "helper") continue;
    const bar = said.indexOf("|");
    if (bar < 0) continue;
    const skill = said.slice(0, bar).replace(/\s+/g, " ").trim().slice(0, 80), text = said.slice(bar + 1).replace(/\s+/g, " ").trim().slice(0, HELPER_NOTE_MAX);
    if (skill && text && into.length < HELPER_MOST && !into.some(x => x.name.toLowerCase() === skill.toLowerCase())) into.push({ name:skill, text });
  }
}
// page: "study" or "default", the Task's page type, said by its first main Work (Study Task, PE study plan). Only a comment on a line of its
// own counts, never one in a quote or inside a sentence, and two different or unknown values choose nothing.
const PAGE_TYPES = new Set(["study", "default"]);
const ownLine = (text, at) => !text.slice(text.lastIndexOf("\n", at - 1) + 1, at).trim();
// mistake: "what is wrong | how to fix it", one per real mistake the agent found in the person's own solution, kept on the Work (front `mistakes`).
const MISTAKES_MOST = 8, MISTAKE_MAX = 300;
function mistakeNotes(values, into) {
  for (const [name, said] of values) {
    if (name !== "mistake" || into.length >= MISTAKES_MOST) continue;
    const bar = said.indexOf("|");
    const text = (bar < 0 ? said : said.slice(0, bar)).replace(/\s+/g, " ").trim().slice(0, MISTAKE_MAX), fix = (bar < 0 ? "" : said.slice(bar + 1)).replace(/\s+/g, " ").trim().slice(0, MISTAKE_MAX);
    if (text && !into.some(x => x.text === text)) into.push({ text, fix });
  }
}
function takeMeta(text) {
  const raw = String(text ?? "");
  let title = "", requirement = "", waiting = "", used = "";
  const questions = [], next = [], helpers = [], mistakes = [], pages = new Set();
  const code = raw.includes("`") || raw.includes("~~~") ? codeRanges(raw) : [];
  const rest = raw.replace(META, (all, body, at) => {
    if (code.some(([a, b]) => at >= a && at < b)) return all;
    const values = metaValues(body), metaValue = name => values.find(v => v[0] === name)?.[1] || "";
    if (ownLine(raw, at)) for (const [name, said] of values) if (name === "page") pages.add(said.toLowerCase());
    mistakeNotes(values, mistakes);
    title = metaValue("title").slice(0, 120) || title;
    const cites = metaValue("used").slice(0, 600);
    if (cites) used = used ? `${used}; ${cites}` : cites;
    requirement = metaValue("requirement").slice(0, 800) || requirement;
    waiting = metaValue("waiting").slice(0, 300) || waiting;
    nextSteps(values, next);
    helperNotes(values, helpers);
    const ask = metaValue("ask").slice(0, 1200);
    if (ask) {
      const parts = ask.split(/\s*\|\s*/).map(s => s.trim()).filter(Boolean);
      if (parts.length) questions.push({ text:parts[0].slice(0, 300), options:parts.slice(1, 12).map(o => o.slice(0, 200)) });
    }
    return "";
  });
  return {
    text:rest === raw ? raw : rest.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim(),
    title,
    requirement,
    ...(waiting ? { waiting } : {}),
    ...(questions.length ? { questions } : {}),
    ...(used ? { used } : {}),
    ...(next.length ? { next } : {}),
    ...(helpers.length ? { helpers } : {}),
    ...(mistakes.length ? { mistakes } : {}),
    ...(pages.size === 1 && PAGE_TYPES.has([...pages][0]) ? { page:[...pages][0] } : {}),
  };
}
// Read-only compatibility for Parts sections written before split jobs were removed.
const PARTS = "Parts", PART_KINDS = ["quick", "normal", "hard"], PARTS_MOST = 12;
const oneLineOf = (text, most) => String(text ?? "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim().slice(0, most);
function cleanParts(list, most = PARTS_MOST) {
  if (!Array.isArray(list)) return [];
  return list.filter(p => p && typeof p === "object").map(p => {
    const title = oneLineOf(p.title, 120), words = String(p.words ?? "").replace(/\r/g, "").replace(/^( {0,3})##/gm, "$1###").trim().slice(0, 4000);
    const kind = PART_KINDS.includes(String(p.kind || "").toLowerCase()) ? String(p.kind).toLowerCase() : "normal";
    const agent = /^[a-z0-9][a-z0-9._-]{0,39}$/i.test(String(p.agent || "").replace(/^@/, "")) ? String(p.agent).replace(/^@/, "").toLowerCase() : "";
    const slug = /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,120}$/u.test(String(p.slug || "")) ? String(p.slug) : "";
    return { title:title || oneLineOf(firstPara(words), 60) || "Part", words:words || title, kind, agent, slug };
  }).filter(p => p.words).slice(0, most);
}
const PART_HEAD = /^\d{1,2}\.\s+\*\*(.+?)\*\*(.*)$/;
function parseParts(text) {
  const out = []; let cur = null;
  for (const line of String(text || "").split("\n")) {
    const m = line.match(PART_HEAD);
    if (m) {
      cur = { title:m[1].trim(), words:[], kind:"normal", agent:"", slug:"" };
      for (const bit of m[2].split(" · ").map(x => x.trim()).filter(Boolean)) {
        const link = bit.match(/^\[[^\]]*\]\(([^)]+?)\.md\)$/);
        if (link) cur.slug = path.posix.basename(link[1]);
        else if (bit.startsWith("@")) cur.agent = normalizeWho(bit);
        else if (PART_KINDS.includes(bit.toLowerCase())) cur.kind = bit.toLowerCase();
      }
      out.push(cur); continue;
    }
    if (cur) cur.words.push(line.replace(/^ {1,4}/, ""));
  }
  return cleanParts(out.map(p => ({ ...p, words:p.words.join("\n").trim() })));
}
// The one sentence at the end of a prompt while the line has no name of its own; nothing once it has one.
// `page`: the first main Work of a new Task also says which page it gets (wantsPageType), in a comment of its own after everything else.
const PAGE_ASK = `Also choose this Task's page yourself: if the person is studying a course, doing homework, preparing for an exam or checking their own solutions, end with <!-- penecho: page="study" -->, otherwise with <!-- penecho: page="default" -->. Put it on a line of its own after everything else, never in code or a quote. PenEcho reads and hides it.`;
function metaAsk({ title = false, page = false } = {}) {
  return [title ? `Choose this Task's name yourself; do not ask the person. End with <!-- penecho: title="…" --> (2 to 6 words, like a chat's title, in the request's language). PenEcho reads and hides it.` : "", page ? PAGE_ASK : ""].filter(Boolean).join("\n");
}
// A Task's page type is still open: nobody chose it (`page by`), and no Work but `work` (the one asking) ended well. An older Task, whose
// Works ended before page types, keeps the default page. A first Work that stopped leaves the choice to the next one.
function wantsPageType(doc, { work = "" } = {}) {
  const front = doc?.front || {};
  if (front["page by"] || PAGE_TYPES.has(String(front.page || "").trim().toLowerCase())) return false;
  return !(doc?.steps || []).some(s => s.id !== work && AGENT_LIKE(s) && s.done && !s.off);
}
// What a Study Task's Work is told (Study panel, Practice): mistakes it finds as tags, flashcards as CSV in the Task's files folder,
// and, with Hints first on, a hint before the folded full solution.
function studySay({ slug = "", hints = false } = {}) {
  const files = `files/${slug || "<task>"}/`;
  return [
    "This is a Study Task: the person is learning.",
    `- When you check the person's own solution or answers and find a real mistake in what they wrote, add one comment per mistake: <!-- penecho: mistake="what is wrong | how to fix it" --> (at most 8). Name only mistakes you can point to in their actual work, never invent one. PenEcho reads and hides it, and keeps it for their practice.`,
    `- Flashcards or quiz cards (also for /flashcards) go in a CSV file in ${files} of the docs folder, with the header row front,back and one card per row; put a field holding a comma or quote in double quotes.`,
    hints ? "- Hints first: start with one hint that helps the person take the next step themselves. Put the full worked solution after it inside <details><summary>Full solution</summary> … </details>." : "",
  ].filter(Boolean).join("\n");
}
function isLegacyAutoTitle(title, text) {
  if (!title.endsWith("…")) return false;
  const legacy = titleFromText(text, { clip:legacyClipTitle });
  return legacy === title && titleFromText(text) !== title;
}
// A line has no title of its own while it is still called by the first words of its first Ask, a picture's name, or a number.
function wantsTitle(doc) {
  if (doc.front["title by"]) return false;
  const title = String(doc.title || "").trim();
  if (!title || /^[\d\s#.-]+$/.test(title) || title === NEW_TITLE || /^Picture · /.test(title) || JUNK_TITLE.test(title)) return true;
  const first = doc.asks[0];
  return Boolean(first) && (titleFromText(first.text) === title || isLegacyAutoTitle(title, first.text));
}
// What a line is called on the page: its own title, or, while that is still an app's block, a preamble, a number or a legacy 56-char auto-title, its first real words.
const shownTitle = doc => {
  const title = String(doc.title || "").trim(), first = doc.asks[0] || doc.steps[0];
  return !doc.front["title by"] && first && (JUNK_TITLE.test(title) || /^[\d\s#.-]+$/.test(title) || isLegacyAutoTitle(title, first.text)) ? titleFromText(first.text) : title;
};
function questionIn(text) {
  const last = String(text || "").trim().split(/\n\s*\n/).pop().replace(/[*_`]/g, "");
  const end = last.split(/(?<=[.!?])\s+|(?<=[。！？])|\n/).filter(x => x.trim()).pop()?.replace(/^[\s\-•\d.)]+/, "").trim() || "";
  return /[?？]$/.test(end) ? end : "";
}
const safeFenceFor = text => {
  const runs = String(text || "").match(/`+/g) || [];
  const longest = runs.reduce((m, s) => Math.max(m, s.length), 2);
  return "`".repeat(Math.max(3, longest + 1));
};

module.exports = { META, nextSteps, PAGE_TYPES, ownLine, takeMeta, PARTS, parseParts, PAGE_ASK, metaAsk, wantsPageType, studySay, wantsTitle, shownTitle, questionIn, safeFenceFor };
