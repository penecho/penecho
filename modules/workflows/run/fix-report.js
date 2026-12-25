"use strict";
// What a fix step says it left as it was. The step is told to check each finding against the real work and to decline an untrue one with a
// line of reason (library/_shared/skills/take-review-findings.md), so a finished fix step does not mean that everything was fixed.
// Read from the report it already wrote: nothing more is asked of the agent.
const { unwrapFindingMdLinks } = require("./findings.js");

const SPEAKS = /declin|not fixed|采纳|驳回|拒绝/i;
const SERIOUS = { p0:["P0"], p0p1:["P0", "P1"], checks:["FAIL", "UNVERIFIED", "BLOCKED"] };
const WHY_MOST = 220;

const ABOUT = "of|the|these|those|my|P[0-3](?:\\/P?[0-3])?|or|and|serious|review|findings?|issues?|problems?|items?|them|was|were|is|are|has|have|been|had|needed|to|be|got|any";
// "None of the P1 findings were declined", "Declined findings: None", "0 declined": the usual ending of a report that fixed all of them.
const NOTHING = [
  new RegExp(`\\b(?:no|none|nothing|neither|zero|0)\\b(?:[\\s,]|\\b(?:${ABOUT})\\b)*\\bdeclined\\b`, "i"),
  new RegExp(`\\bdeclin(?:e|ed|ing)\\b(?:\\s|\\b(?:${ABOUT})\\b)*[)\\]]?\\s*[:：=—–-]*\\s*(?:none|nothing|zero|0|n/a|no (?:P[0-3]|findings?))(?=\\s*(?:[.,;:()\\]|（。，；]|$))`, "i"),
  /(?:\b(?:not|never|without|nor|if|any)\b|n['’]t\b|\bnon-?)\s*(?:been\s+|being\s+|any\s+|you\s+|I\s+)?declin/i,
  /(?:没有|未|无)(?:拒绝|驳回)|没有(?:任何|一(?:个|条|项))[^。；]{0,16}(?:拒绝|驳回|未采纳)|(?:全部|均|都)(?:已)?采纳/,
];
const SAYS = [
  /\b(?:I|we)(?:['’]ve| have)?\s+(?:\w+\s+){0,2}?declined\b/i,
  /(?:^|[:：,;，；—–(|·-])\s*(?:part(?:ly|ially)\s+)?declined\b(?=\s*(?:[:：.,;，；。—–()|·-]|$|(?:because|since|as|for|on|here|in part)\b))/i,
  /\b(?:findings?|issues?|problems?|points?|parts?|one|two|three|four|[1-9]|P[01]s?|first|second|third|fourth|fifth|last|other)\s+(?:(?:was|were|is|are|has been|have been)\s+)?(?:part(?:ly|ially)\s+)?declined\b(?!\s+(?:by|at)\b)/i,
  /(?:没有|未|不)(?:予)?采纳|(?:拒绝|驳回)了?(?:这|该|第|其中|P[01]|一|两|\d)/,
];
const LEFT = /(?:^|[:：|—–(])\s*not fixed\b(?=\s*(?:[:：.,;—–()|]|$))/i;
const HEADING = /^(?:#{1,6}\s+.+|\*\*[^*]{2,80}\*\*:?|[^.。]{2,60}[:：])$/;
const PLACES = { first:0, second:1, third:2, fourth:3, fifth:4, 一:0, 二:1, 三:2, 四:3, 五:4 };

const LITTLE = new Set("the and for with that this from into when then than have has had not was were are but its you your can could would should will only also after before because there their they them same still does did been being which while where what who how all any one two three fixed fix declined finding findings".split(" "));
function wordsOf(text) {
  const out = new Set();
  for (const word of String(text || "").toLowerCase().match(/[\p{Script=Han}]+|[\p{L}\p{N}]+/gu) || []) {
    if (/\p{Script=Han}/u.test(word)) { for (let i = 0; i + 1 < word.length; i++) out.add(word.slice(i, i + 2)); continue; }
    if (word.length < 3 || LITTLE.has(word)) continue;
    out.add(word.length > 4 ? word.replace(/(?:ing|ed|es|s)$/, "") : word);
  }
  return out;
}

// The paragraphs, list items and table rows of a report, each with the heading above it when that heading says "Declined".
function partsOf(text) {
  const parts = [];
  let open = null, fence = false, under = "";
  const lines = String(text).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (/^(?:```|~~~)/.test(line)) { fence = !fence; open = null; continue; }
    // The head of a table names its columns; it says nothing about a finding.
    if (fence || !line || (line[0] === "|" && /^\s*\|?[\s:|-]*-{2,}/.test(lines[i + 1] || ""))) { open = null; continue; }
    const starts = /^(?:[-*•]\s|\d+[.)]\s|#{1,6}\s|\|)/.test(line);
    if (starts || !open) {
      if (HEADING.test(line)) {
        const words = line.replace(/[#*:：]/g, " ").replace(/\([^)]*\)/g, " ").trim();
        under = /^(?:part(?:ly|ially) )?declined(?: (?:P[0-3]|findings?|and|or|\/))*$/i.test(words) || /^(?:未采纳|驳回|拒绝)/.test(words) ? "declined" : /^not fixed$/i.test(words) ? "open" : "";
        open = null;
        if (under) continue;
      }
      const item = /^(?:[-*•]|\d+[.)])\s|^\|/.test(line);
      parts.push(open = { text:line, item, under:item ? under : "" });
      if (/^(?:#{1,6}\s|\|)/.test(line)) open = null;
    } else open.text += ` ${line}`;
  }
  return parts;
}
const plain = text => unwrapFindingMdLinks(text).replace(/^(?:[-*•]|\d+[.)])\s+/, "").replace(/\*\*|__/g, "").replace(/\s+/g, " ").trim();
const sentencesOf = text => text.split(/(?<=[.!?]["'”’)]*)\s+(?=[\p{Lu}\p{N}"'“(`])|(?<=[。！？])/u).filter(Boolean);

function reasonAfter(sentences, n, end) {
  const own = sentences[n].slice(end)
    .replace(/^\s*(?:(?:it|this|that|them|one)\b|the (?:first|second|third|fourth|fifth|last|other)(?: one| finding)?\b)?\s*[)\]|]*\s*[:：.,;，；。—–-]*\s*/i, "")
    .replace(/^(?:because|since|as)\s+/i, "").trim();
  let said = (own.length > 11 ? own : [own, ...sentences.slice(n + 1, n + 3)].filter(x => x && x.length > 3).join(" ")).split(" | ")[0];
  said = said.replace(/`/g, "").replace(/\s*\|\s*$/, "").trim();
  if (said.length > WHY_MOST) {
    // Whole sentences when they fit, else a whole clause.
    const cut = said.slice(0, WHY_MOST), at = [". ", "。", "; ", ", ", " "].map(x => cut.lastIndexOf(x)).find(x => x > 60) || WHY_MOST;
    said = `${cut.slice(0, at).replace(/[\s,.;:—–-]+$/, "")}.`;
  }
  return /^[a-z]+\s/.test(said) ? said[0].toUpperCase() + said.slice(1) : said;
}

// → null, or { declined:[{ at, why, partly, open }], unsure }. `at` counts in `findings`; `unsure` is how many it declined without saying clearly which.
function fixReportOf(text, findings, kind = "p0p1") {
  if (!text || !SPEAKS.test(text) || !findings?.length) return null;
  const serious = findings.map((f, at) => ({ f, at })).filter(x => (SERIOUS[kind] || SERIOUS.p0p1).includes(x.f.sev));
  if (!serious.length) return null;

  const said = [];
  for (const part of partsOf(text)) {
    const clean = plain(part.text), sentences = sentencesOf(clean);
    // Under a heading "Declined" an item is its finding and, after a colon or a dash, the reason.
    let hit = part.under ? { n:0, end:/^.{3,90}?(?:[:：]|\s[—–-](?=\s))/.exec(sentences[0] || "")?.[0].length || 0, open:part.under === "open", sentence:clean } : null;
    for (let n = 0; n < sentences.length && !hit; n++) {
      // Words in quotes and code are the product's, not the agent's.
      const sentence = sentences[n].replace(/`[^`]*`|"[^"]*"|“[^”]*”/g, x => "·".repeat(x.length));
      if (NOTHING.some(re => re.test(sentence))) continue;
      const m = SAYS.map(re => re.exec(sentence)).find(Boolean), left = m ? null : LEFT.exec(sentence);
      if (m || left) hit = { n, end:(m || left).index + (m || left)[0].length, open:Boolean(left), sentence };
    }
    if (hit) said.push({ ...hit, item:part.item, clean, sentences, label:part.item ? wordsOf(sentences.slice(0, hit.n).join(" ") + (sentences[hit.n] || "").slice(0, hit.end)) : new Set() });
  }
  if (!said.length) return null;
  // The list says it finding by finding; a sentence at the top only sums it up.
  said.sort((a, b) => Number(b.item) - Number(a.item));

  // Compared with every finding, so that words about a smaller one are not taken for a serious one.
  const theirs = findings.map(f => wordsOf(`${f.text} ${String(f.where || "").split("/").pop()}`));
  const whole = findings.map(f => wordsOf(`${f.text} ${f.detail || ""}`));
  const seen = new Map(), found = new Map(), mine = new Set(serious.map(x => x.at));
  for (const words of theirs) for (const w of words) seen.set(w, (seen.get(w) || 0) + 1);
  for (const one of said) {
    const words = wordsOf(one.clean);
    const near = findings.map((_, at) => {
      let all = 0, both = 0;
      for (const w of theirs[at]) { const heavy = 1 / seen.get(w); all += heavy; if (words.has(w)) both += heavy; }
      const named = one.label.size > 1 ? [...one.label].filter(w => whole[at].has(w)).length / one.label.size : 0;
      return { at, near:Math.max(all ? both / all : 0, named * .8) };
    }).sort((a, b) => b.near - a.near);
    one.clear = near[0].near >= .3 && !(near[1] && near[0].near < near[1].near * 1.25);
    if (one.clear && mine.has(near[0].at) && !found.has(near[0].at)) found.set(near[0].at, one);
  }
  if (!found.size) {
    const one = said.find(x => !x.open && !x.clear && !(/\bP[23]\b/.test(x.sentence) && !/\bP[01]\b/.test(x.sentence)));
    if (!one) return null;
    const place = /\bthe (first|second|third|fourth|fifth)\b|第\s*([一二三四五])/i.exec(one.sentence);
    const at = serious.length === 1 ? 0 : place ? PLACES[(place[1] || place[2]).toLowerCase()] : -1;
    if (!serious[at]) return { declined:[], unsure:1 };
    found.set(serious[at].at, one);
  }
  const partly = said.some(x => /\bpart(?:ly|ially)?\b|部分/i.test(x.sentence));
  return {
    declined:[...found].sort((a, b) => a[0] - b[0]).map(([at, one]) => ({
      at, why:reasonAfter(one.sentences, one.n, one.end), ...(partly ? { partly:true } : {}), ...(one.open ? { open:true } : {}),
    })),
  };
}

// Such a report's own words, to be kept for later; empty when it declines nothing.
const declineWords = text => typeof text === "string" && SPEAKS.test(text) ? text : "";

module.exports = { fixReportOf, declineWords };
