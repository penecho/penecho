"use strict";
// The words a Line's file uses, and names made from what was typed.
const crypto = require("node:crypto");
const { unwrapReplies } = require("../../../packages/shared/line-status.js");
const { labelTime } = require("./times.js");

const KIND_LABELS = {
  ask:"Ask", note:"Note", canvas:"Canvas", meeting:"Meeting", work:"Work", grill:"Grill me", prototype:"Prototype", review:"Review", "orch-review":"Orchestrator review", merge:"Merge", sketch:"Sketch",
  // Files written before a request became one run can still name these.
  discuss:"Discuss", spec:"Spec", build:"Build", check:"Self-review", read:"Read files", outline:"Outline", slides:"Slides", draft:"Draft", deploy:"Deploy", deliver:"Done",
};
const KIND_BY_LABEL = Object.fromEntries(Object.entries(KIND_LABELS).map(([kind, label]) => [label.toLowerCase(), kind]));
const QUESTIONS = "Questions for you", DECIDED = "Decided by you", HANDOFFS = "Handoffs between agents";
// What the Personal agent answered for the person (personal.js): kept apart from Decided by you, which is only ever the person's own.
const ANSWERED = "Answered for you";
const FINISHED = new Set(["landed", "done", "closed"]);
// Outdated (PE-425): no longer valid, or replaced by newer work. Only an archived line is; its status stays closed or landed, so any reader still sees it archived.
const isOutdated = doc => ["closed", "landed"].includes(doc.status) && /^(?:yes|true)$/i.test(String(doc.front.outdated || ""));
const IMAGE =/\.(png|jpe?g|gif|webp|svg)$/i;
const hashText = text => crypto.createHash("sha256").update(String(text)).digest("hex").slice(0, 16);
function slugify(title, fallback = "topic") {
  const words = String(title).toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(/\s+/).filter(Boolean).slice(0, 5);
  return words.join("-").slice(0, 60).replace(/-+$/, "") || fallback;
}
// A title comes from the first line that says something (PE-302). A pasted path or link does not, nor a picture; a list's number or
// bullet is skipped ("0. system settings…" is not called "0"), a table row gives its first cell, and a title always holds a letter.
const PICTURE_REF = /!\[[^\]]*\]\([^)]*\)|\[Attached:[^\]]*\]|<img\b[^>]*>/gi, HAS_PICTURE = new RegExp(PICTURE_REF.source, "i");
const LIST_MARK = /^(?:(?:[-*+•▪◦‣]|\[[ xX]\]|\(?\d{1,3}[.)]|\(\d{1,3}\)|[a-z]\))\s+)+/;
const HAS_LETTER = /\p{L}/u;
function titleLine(line) {
  let words = line.trim().replace(PICTURE_REF, " ").trim();
  if (/^(?:[a-z][a-z0-9+.-]*:\/\/|\/|~\/)\S*$/i.test(words)) return "";
  // A table: its separator says nothing; a row says its first cell that has words.
  if (words.startsWith("|")) words = words.split("|").map(cell => cell.trim()).find(cell => HAS_LETTER.test(cell)) || "";
  words = words.replace(/^#+\s+/, "").replace(/^>\s*/, "").replace(LIST_MARK, "").replace(/^\/\w+\s*/, "").replace(/^(please|can you|could you)\s+/i, "").replace(/\*\*|__|`/g, "").trim();
  return HAS_LETTER.test(words) ? words : "";
}
// An Ask that is only a picture is called after the picture, unless its file name says nothing (image.png, a screenshot's stamp, a
// clipboard's number): then "Picture · Nov 12".
const SAYS_NOTHING = /^(?:image|img|photo|picture|pic|screenshot|screen shot|clipboard|codex clipboard|pasted|paste|untitled|file|download|scan)\b|^[\d\s_.:-]+$|^[0-9a-f-]{16,}$/i;
const TITLE_MAX = 120, LEGACY_TITLE_MAX = 56;
function clipTitle(text, max = TITLE_MAX) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 2), byWord = cut.replace(/\s+\S*$/, "");
  return `${byWord.length >= Math.floor(max / 2) ? byWord : cut.trimEnd()}…`;
}
const legacyClipTitle = text => (text.length > LEGACY_TITLE_MAX ? `${text.slice(0, LEGACY_TITLE_MAX - 2).replace(/\s+\S*$/, "")}…` : text);
function pictureTitle(names = [], { at = new Date(), clip = clipTitle } = {}) {
  const named = names.map(name => String(name || "").split(/[\\/]/).pop().replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim())
    .find(name => HAS_LETTER.test(name) && !SAYS_NOTHING.test(name));
  if (named) { const short = clip(named); return short[0].toUpperCase() + short.slice(1); }
  return `Picture · ${at.toLocaleDateString("en", { month:"short", day:"numeric" })}`;
}
// What apps put before the person's words: an injected block (<artifact-view-context …>…</artifact-view-context>, <cross-session-message …>),
// a JSON object, "Background (from the session that started this one):". A tag with a dash or an underscore is an app's; <b> is a person's.
const INJECTED_SELF = /^<[a-z][\w]*[-_][\w-]*\b[^>]*\/>\s*/i, INJECTED_BLOCK = /^<([a-z][\w]*[-_][\w-]*)\b[^>]*>[\s\S]*?<\/\1\s*>\s*/i, INJECTED_TAG = /^<\/?[a-z][\w]*[-_][\w-]*\b[^>]*>\s*/i;
const PREAMBLE = /^(?:(?:background|context)\s*\(from the session that started this one\)\s*:?|#{1,3}\s*My request(?: for Codex)?\s*:)\s*/i;
function jsonEnd(text) {
  let depth = 0, quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false; continue; }
    if (c === '"') quoted = true;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") { depth--; if (!depth) return i + 1; }
  }
  return -1;
}
function withoutPreamble(text) {
  const source = unwrapReplies(text);
  let t = source.trim(), before;
  do {
    before = t;
    t = t.replace(INJECTED_SELF, "").replace(INJECTED_BLOCK, "").replace(INJECTED_TAG, "").replace(PREAMBLE, "").trim();
    if (t.startsWith("{")) { const end = jsonEnd(t); if (end > 0) t = t.slice(end).trim(); }
  } while (t !== before);
  // Nothing left but the block: its words, without the tags, are all there is.
  return t || source.replace(/<\/?[a-z][\w]*[-_][\w-]*\b[^>]*>/gi, " ").trim();
}
// A title that is still such a block or preamble was never really named.
const JUNK_TITLE = /^(?:<\/?[a-z][\w]*[-_]|\{|(?:background|context)\s*\(from the session|#{1,3}\s*My request(?: for Codex)?\s*:)/i;
const NEW_TITLE = "New Topic";
function titleFromText(text, { at = new Date(), clip = clipTitle } = {}) {
  const lines = withoutPreamble(text).split(/\n/).filter(line => line.trim());
  const first = lines.map(titleLine).find(Boolean) || "";
  // A sentence ends at a stop followed by a space (so "1.5" or "e.g" stays whole), or at a full-width stop.
  const sentence = first.split(/(?<=[.!?])\s+|(?<=[。！？])/)[0].replace(/[.!?。！？]+$/, "");
  const said = HAS_LETTER.test(sentence) ? sentence : first;
  const short = clip(said);
  if (short) return short[0].toUpperCase() + short.slice(1);
  // Nothing but a picture: called what it is, and when.
  if (HAS_PICTURE.test(String(text))) return pictureTitle([...String(text).matchAll(/\]\(([^)]*)\)|\[Attached:\s*([^\]]*)\]/g)].map(m => m[1] || m[2]), { at, clip });
  return NEW_TITLE;
}
// A note in LaTeX is called by what it says, not by its commands.
const withoutLatex = text => String(text || "").replace(/\\(documentclass|usepackage)(\[[^\]]*\])?\{[^}]*\}|\\(begin|end)\{document\}|\\maketitle\b/g, " ").replace(/\\(LaTeX|TeX)\b(\{\})?/g, "$1").trim();
// What a node would call a Line with no name of its own: its first words, a picture's file or a meeting's title. The one it gets today comes first.
function namesOf(step) {
  if (!step || !YOURS.has(step.kind)) return [];
  if (step.kind === "meeting") return [/^\*\*(.+?)\*\*/.exec(String(step.text || "").trim())?.[1]?.trim()].filter(Boolean);
  const text = step.text || "", pictures = [...(step.pictures || []), ...(step.files || [])].map(link => link.name);
  const names = [step.kind === "note" ? titleFromText(withoutLatex(text)) : titleFromText(text), titleFromText(text), titleFromText(text, { clip:legacyClipTitle }), step.kind === "ask" && pictures.length ? pictureTitle(pictures, { at:new Date(labelTime(step.when) || Date.now()) }) : ""];
  return [...new Set(names)].filter(name => name && name !== NEW_TITLE);
}
// What is left names a Line whose name went with a deleted node (PE-1144), as it would have begun.
const nameLeft = steps => ["ask", "note", "meeting"].map(kind => namesOf(steps.find(s => s.kind === kind))[0]).find(Boolean) || NEW_TITLE;
const setTitle = (md, title) => /^# .+$/m.test(md) ? md.replace(/^# .+$/m, () => `# ${title}`) : md.replace(/^(---\r?\n[\s\S]*?\r?\n---\r?\n)/, front => `${front}\n# ${title}\n`);
// Someone's words can hold a heading of their own. It must not end the section they are in, so it drops one level.
const safeWords = text => String(text).replace(/^( {0,3})##(\s)/gm, "$1###$2");
// What you put on a line yourself: an Ask for an agent, a note, a drawing. None of them is work, and none has a checkbox.
const YOURS = new Set(["ask", "note", "canvas", "meeting"]);

module.exports = { KIND_LABELS, KIND_BY_LABEL, QUESTIONS, DECIDED, HANDOFFS, ANSWERED, FINISHED, isOutdated, IMAGE, hashText, slugify, legacyClipTitle, pictureTitle, withoutPreamble, JUNK_TITLE, NEW_TITLE, titleFromText, withoutLatex, namesOf, nameLeft, setTitle, safeWords, YOURS };
