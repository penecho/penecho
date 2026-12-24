"use strict";
// What the box hands to an agent's own app.
const L = require("../layout.js");
const { IMAGE, YOURS, safeWords } = require("./words.js");
const { isLinkOnly, linksIn } = require("./steps.js");
const { isCanvasLine, isReferLine } = require("./marks.js");
const { isMakeLine } = require("./make.js");
const { isChallengerLine, isSkillLine } = require("./helpers.js");
const { firstPara, isUnsent } = require("./step-list.js");

// ---------- What the box hands to an agent's own app ----------
// A quote is told as background, each line marked, so an agent does not take the earlier words for a new request. Quotes pasted before this wording are still read back.
const QUOTE_MOST = 140, REFER_MOST = 1500, REFER_SAYS = "For context only, not a new request: this refers to", REFER_HEAD = /^(?:For context only, not a new request: this refers to|Refers to) (.+?) in (.+?)(?:, which said:|:|\.)$/;
const referLabel = step => YOURS.has(step.kind) ? [step.label, step.when, step.via].filter(Boolean).join(" · ") : step.label;
const stepWords = step => YOURS.has(step.kind) ? step.text : step.out;
// One more quote on an Ask: after its words and any other quote, above its pictures.
function withRefer(body, line) {
  const text = String(body || "");
  if (text.split("\n").includes(line)) return text;
  const paragraphs = text.split("\n\n"), pictures = paragraphs.findIndex(para => para.split("\n").every(isLinkOnly));
  paragraphs.splice(pictures < 0 ? paragraphs.length : pictures, 0, line);
  return paragraphs.join("\n\n");
}
function referLine(slug, step, hasDetail = false) {
  const said = firstPara(stepWords(step)), quote = said.length > QUOTE_MOST ? `${said.slice(0, QUOTE_MOST - 1).replace(/\s+\S*$/, "")}…` : said;
  return `> Refers to [${referLabel(step)}](${hasDetail ? step.detailHref || L.detailHref(slug, step.id) : `${slug}.md`})${quote ? `: ${quote}` : ""}`;
}
// The step a quote came from. Two Asks can share a minute, and then the quote's words tell them apart.
function referTarget(doc, ref) {
  const same = doc.steps.filter(s => !isUnsent(s) && referLabel(s) === ref.label), start = ref.words.replace(/…$/, "");
  return same.find(s => firstPara(stepWords(s)).startsWith(start)) || same[0] || null;
}
// What an agent is told about one: what it says and where the rest is. It stays one paragraph, so it can be recognised when the message comes back.
function referText({ label, file, words = "", pictures = [] }) {
  const said = String(words).replace(/\s*\n\s*\n\s*/g, "\n").trim(), short = said.length > REFER_MOST ? `${said.slice(0, REFER_MOST - 1).trimEnd()}…` : said;
  const quoted = [...(short ? short.split("\n") : []), ...pictures];
  return [`${REFER_SAYS} ${label} in ${file}${quoted.length ? ", which said:" : "."}`, ...quoted.map(line => `> ${line}`)].join("\n");
}
const APP_CARRIED = /\s*\[(?:Attached: [^\]\n]+|\d+ pictures?)\]$/;
const ATTACHED = "Attached:", READ_FIRST = "Read this first for context. It has my asks and a short note on each work; open a work's Details only if you need them: ", READ_FIRST_BEFORE = "Read this first, it has the whole story: ", FOR_PICTURE = "For a picture, follow \"For agents\" in ";
// Where the work goes, for an app that cannot be told a folder. Only an absolute path counts, so someone's own "Work in the kitchen" stays their words.
const workInText = (folder, branch) => `Work in ${folder}, on branch ${branch}.`;
const WORK_IN = /^Work in (?:[\\/]|[A-Za-z]:[\\/]).*, on branch \S+\.$/;
// Every Ask is already a file in the docs folder, so an agent finds what was said before with its own search. Nothing to install.
const SEARCH_ASKS = "Every Ask in this project is kept there as Markdown, one file for each line, under \"## Ask ·\" headings, newest last. To find what was said before, search them with your own tools, for example: ";
const searchHint = topics => `${SEARCH_ASKS}rg -n -i "word" ${topics}`;
// What PenEcho adds for the agent goes in one block after your words, so the agent sees where your words end, and the app's list still names the conversation by them.
// A tag, not a line of = or -, which Markdown would turn the line above into a heading with.
const CONTEXT_OPEN = "<penecho-context>", CONTEXT_CLOSE = "</penecho-context>";
const CONTEXT_BLOCK = /(?:^|\n[ \t]*\n?)[ \t]*<penecho-context>[ \t]*\n([\s\S]*?)\n[ \t]*<\/penecho-context>[ \t]*(?=\n|$)/;
// What it refers to comes first, so your own words are read last, as the request.
function handoffText({ words, files = [], refers = [], where = "", topic = "", readme = "", make = "" }) {
  const context = [where, make, topic ? `${READ_FIRST}${topic}` : "", topic ? searchHint(topic.replace(/[\\/][^\\/]+$/, "")) : "", readme ? `${FOR_PICTURE}${readme}, so it lands on PenEcho's Canvas.` : ""].filter(Boolean);
  return [...refers, String(words || "").trim(), files.length ? [ATTACHED, ...files].join("\n") : "", context.length ? [CONTEXT_OPEN, ...context, CONTEXT_CLOSE].join("\n") : ""].filter(Boolean).join("\n\n");
}
// The same message when it comes back from that app's transcript: your words, the files, and which Topic it names. Anything PenEcho did not write stays in the words.
function parseHandoff(text, docs) {
  const root = String(docs).replace(/[\\/]+$/, ""), inside = p => p.startsWith(`${root}/`) || p.startsWith(`${root}\\`), rel = p => p.slice(root.length + 1).replace(/\\/g, "/");
  const out = { words:String(text || "").trim(), files:[], topic:"" };
  // Codex adds its own note of what it carried after everything you sent. It says no more than PenEcho's list, when there is one.
  const carried = String(text || "").trimEnd().match(APP_CARRIED)?.[0] || "";
  let rest = String(text || "").trimEnd().slice(0, carried ? -carried.length : undefined);
  // PenEcho's block is only for the agent. The Topic it names says which line this is, and anything typed after it is still your words.
  const block = rest.match(CONTEXT_BLOCK);
  if (block) {
    for (const line of block[1].split("\n").map(x => x.trim())) {
      const first = [READ_FIRST, READ_FIRST_BEFORE].find(words => line.startsWith(words));
      if (first && inside(line.slice(first.length))) out.topic = (rel(line.slice(first.length)).match(/^(?:topics|lines)\/([^/]+)\.md$/) || [])[1] || "";
    }
    const after = rest.slice(block.index + block[0].length).trim();
    rest = [rest.slice(0, block.index).trimEnd(), after].filter(Boolean).join("\n\n");
  }
  // Quotes come before your words. Each is one paragraph and also says which line this is about.
  for (;;) {
    const cut = rest.indexOf("\n\n"), para = cut < 0 ? rest : rest.slice(0, cut), refer = para.split("\n")[0].match(REFER_HEAD);
    if (!refer || !inside(refer[2])) break;
    out.topic ||= (rel(refer[2]).match(/^(?:topics|lines|works)\/([^/]+?)(?:\.md$|\/)/) || [])[1] || "";
    rest = cut < 0 ? "" : rest.slice(cut + 2).trimStart();
  }
  while (rest) {
    const cut = rest.lastIndexOf("\n\n"), para = rest.slice(cut < 0 ? 0 : cut + 2).trim();
    // Conversations pasted before this wording changed are still read back.
    const first = [READ_FIRST, READ_FIRST_BEFORE].find(words => para.startsWith(words)), refer = para.split("\n")[0].match(REFER_HEAD);
    if (para.startsWith(FOR_PICTURE) || para.startsWith(SEARCH_ASKS) || WORK_IN.test(para)) { /* Only for the agent. */ }
    // Conversations pasted when quotes came after your words.
    else if (refer && inside(refer[2])) out.topic ||= (rel(refer[2]).match(/^(?:topics|lines|works)\/([^/]+?)(?:\.md$|\/)/) || [])[1] || "";
    else if (first && inside(para.slice(first.length))) out.topic = (rel(para.slice(first.length)).match(/^(?:topics|lines)\/([^/]+)\.md$/) || [])[1] || "";
    else if (para.startsWith(`${ATTACHED}\n`) && para.split("\n").slice(1).every(inside)) out.files = para.split("\n").slice(1).map(rel);
    else break;
    rest = cut < 0 ? "" : rest.slice(0, cut).trimEnd();
  }
  out.words = `${rest}${out.files.length ? "" : carried}`.trim();
  return out;
}
const plainWords = text => String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
const wordList = text => plainWords(text).match(/\p{Script=Han}|[\p{L}\p{N}_-]+/gu) || [];
function unsentSaying(doc, words) {
  const said = plainWords(safeWords(words));
  return doc.steps.filter(isUnsent).reverse().find(s => plainWords(s.text) === said) || null;
}
// Is this message an Ask still marked Not sent? Word for word, or with one of its pictures, or with most of its words: people change a few words before they press Send.
function unsentMatching(doc, words, files = []) {
  const waiting = doc.steps.filter(isUnsent).reverse(), exact = unsentSaying(doc, words);
  if (exact) return exact;
  const samePicture = files.length ? waiting.find(s => linksIn(s.body).some(link => files.includes(decodeURI(link.href).replace(/^(\.\.\/)+/, "")))) : null;
  if (samePicture) return samePicture;
  const theirs = wordList(words), have = new Set(theirs);
  return waiting.find(s => { const mine = wordList(s.text); return mine.length >= 3 && theirs.length <= mine.length * 2 && mine.filter(w => have.has(w)).length / mine.length >= .6; }) || null;
}
const linkLines = text => String(text || "").split("\n").filter(line => isLinkOnly(line) || isReferLine(line) || isCanvasLine(line) || isMakeLine(line) || isChallengerLine(line) || isSkillLine(line));
function linkMd(name, relative, type = "") {
  const label = String(name).replace(/[\\[\]]/g, "\\$&"), href = /[\s()]/.test(relative) && !/[<>\n]/.test(relative) ? `<${relative}>` : String(relative).replace(/[\\()]/g, "\\$&");
  return `${/^image\//.test(type) || IMAGE.test(name) ? "!" : ""}[${label}](${href})`;
}
// Files a message names the way Claude Code and dsh write an attached file: @"/a path with spaces" or @/a/path. Only an absolute path counts. A relative one is someone pointing at their code, which is already in the project.
const MENTION = /(?:^|[\s(（])@(?:"((?:\/|~\/|[A-Za-z]:[\\/])[^"\n]+)"|((?:\/|~\/)[^\s"'`)]+))/g;
const mentionedFiles = text => [...new Set([...String(text || "").matchAll(MENTION)].map(m => m[1] || m[2].replace(/[.,;:!?]+$/, "")))];

module.exports = { stepWords, withRefer, referLine, referTarget, referText, workInText, searchHint, handoffText, parseHandoff, plainWords, unsentSaying, unsentMatching, linkLines, linkMd, mentionedFiles };
