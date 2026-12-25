"use strict";
// What a review found, read out of its words: each finding, where it is, and the verdict.
const { helperKey } = require("./helpers-used.js");

const FINDING_TAG = /\[(P[0-3])\]/i;
const FINDING_BACKTICK_WHERE_RE = /`([^`\n]{2,140}\.[a-z0-9]{1,8}(?::\d+(?:-\d+)?)?)`/i;
const FINDING_FILE_HREF_RE = /^file:\/\/\/?[^\s]+$/i;
const FINDING_LOCAL_HREF_RE = /^(?![a-z]+:\/\/|mailto:|#)[^\s]+\.[a-z0-9]{1,8}(?::\d+(?:-\d+)?)?(?:[?#][^\s]*)?$/i;
const FINDING_BARE_WHERE_RE = /\b((?:[\w.-]+\/)*[\w.-]+\.(?:[cm]?[jt]sx?|css|html|json|md|py|rb|go|rs|swift|kt|java|sql|sh|ya?ml|toml|svg|png)(?::\d+(?:-\d+)?)?)\b/i;
function parseFindingMdLinks(raw) {
  const s = String(raw || "");
  if (!s.includes("](")) return { unwrapped:s, hrefs:[] };
  const n = s.length;
  // Match balanced '(' -> ')' per line in O(n) to avoid regex catastrophic backtracking.
  const closeParenOf = new Map();
  const stack = [];
  for (let k = 0; k < n; k++) {
    const ch = s[k];
    if (ch === "\n") stack.length = 0;
    else if (ch === "(") stack.push(k);
    else if (ch === ")" && stack.length) closeParenOf.set(stack.pop(), k);
  }
  let tailStart = n;
  while (tailStart > 0 && !/[\s)]/.test(s[tailStart - 1])) tailStart--;

  let out = "";
  const hrefs = [];
  let i = 0;
  while (i < n) {
    const isImg = s[i] === "!" && s[i + 1] === "[";
    if (!isImg && s[i] !== "[") {
      const nextBang = s.indexOf("![", i + 1);
      const nextBr = s.indexOf("[", i + 1);
      let next = n;
      if (nextBang !== -1 && nextBang < next) next = nextBang;
      if (nextBr !== -1 && nextBr < next) next = nextBr;
      out += s.slice(i, next);
      i = next;
      continue;
    }
    const bracketStart = isImg ? i + 1 : i;
    const closeBracket = s.indexOf("]", bracketStart + 1);
    const nl = s.indexOf("\n", bracketStart + 1);
    if (closeBracket === -1 || (nl !== -1 && nl < closeBracket)) {
      const stop = nl !== -1 ? nl + 1 : n;
      out += s.slice(i, stop);
      i = stop;
      continue;
    }
    if (s[closeBracket + 1] !== "(") {
      out += s.slice(i, closeBracket + 1);
      i = closeBracket + 1;
      continue;
    }
    const label = s.slice(bracketStart + 1, closeBracket);
    if (!isImg && !label.length) {
      out += s.slice(i, closeBracket + 1);
      i = closeBracket + 1;
      continue;
    }
    const openParen = closeBracket + 1;
    const closeParen = closeParenOf.get(openParen);
    if (closeParen !== undefined && closeParen > openParen + 1) {
      if (!isImg) hrefs.push(s.slice(openParen + 1, closeParen));
      out += label;
      i = closeParen + 1;
      continue;
    }
    if (!isImg && openParen + 1 >= tailStart && /^(?:file:\/\/|https?:\/\/)/i.test(s.slice(openParen + 1, openParen + 10))) {
      out += label;
      break;
    }
    out += s.slice(i, openParen + 1);
    i = openParen + 1;
  }
  return { unwrapped:out, hrefs };
}
function unwrapFindingMdLinks(raw) {
  return parseFindingMdLinks(raw).unwrapped;
}
function parseLinkWhere(rawHref) {
  let href = String(rawHref || "").trim().replace(/^file:\/\//i, "");
  if (/^\/[A-Za-z]:/.test(href)) href = href.slice(1);
  const hashM = /#L(\d+)(?:-L?(\d+))?/i.exec(href);
  const base = href.split(/[?#]/)[0];
  let cleanBase = base;
  try { cleanBase = decodeURI(base); } catch { /* Keep as written. */ }
  const linePart = hashM ? `:${hashM[1]}${hashM[2] ? `-${hashM[2]}` : ""}` : "";
  return cleanBase ? `${cleanBase}${linePart}` : "";
}
function extractFindingWhere(raw, parsed = null) {
  const s = String(raw || "");
  const bt = FINDING_BACKTICK_WHERE_RE.exec(s);
  if (bt) return bt[1].trim();
  const links = parsed && typeof parsed === "object" ? parsed : parseFindingMdLinks(s);
  for (const href of links.hrefs) {
    if (FINDING_FILE_HREF_RE.test(href)) {
      const where = parseLinkWhere(href);
      if (where) return where;
    }
  }
  for (const href of links.hrefs) {
    if (FINDING_LOCAL_HREF_RE.test(href)) {
      const where = parseLinkWhere(href);
      if (where) return where;
    }
  }
  const bare = FINDING_BARE_WHERE_RE.exec(links.unwrapped);
  return bare ? bare[1].trim() : "";
}
function clipFindingText(text, max = 240) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  if (!s || s.length <= max) return s;
  const cut = s.slice(0, max);
  const sp = cut.lastIndexOf(" ");
  return (sp > Math.floor(max * 0.45) ? cut.slice(0, sp) : cut).replace(/[,;:—–\-]+$/, "").trim();
}
function splitFindingHeadlineAndDetail(rawText, existingDetail = "") {
  let work = unwrapFindingMdLinks(rawText).replace(/`/g, "").replace(/\s+/g, " ").trim();
  work = work.replace(/\*\*\s*\*\*/g, "").replace(/^\*\*\s+/, "**").trim();
  let headline = "";
  let inlineDetail = "";
  const boldM = /^(?:((?:[\w.-]+\/)*[\w.-]+\.[a-z0-9]{1,8}(?::\d+(?:-\d+)?)?)\s+)?\*\*([^*]{3,160}?)\*\*(.*)$/i.exec(work);
  if (boldM) {
    const wherePrefix = boldM[1] ? `${boldM[1]} ` : "";
    let lead = `${wherePrefix}${boldM[2].replace(/\s+/g, " ").trim()}`.replace(/[:—–\-]+$/, "").trim();
    let afterRaw = boldM[3] || "";
    if (/^\s*\.(?:\s|$)/.test(afterRaw) && !/[.!?。！？]$/.test(lead)) {
      lead = `${lead}.`;
      afterRaw = afterRaw.replace(/^\s*\./, "");
    }
    const after = afterRaw.replace(/^[\s:：—–\-]+/, "").trim();
    if (after) {
      headline = lead;
      inlineDetail = after.replace(/\*\*/g, "").trim();
    } else {
      work = lead;
    }
  }
  if (!headline) {
    const plain = work.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
    const sentRe = /([.!?]['"”’)\]]*|[。！？])(?=\s+\S)/g;
    let splitAt = -1;
    let m;
    while ((m = sentRe.exec(plain)) !== null) {
      const end = m.index + m[0].length;
      const head = plain.slice(0, end).trim();
      if (end < 6) continue;
      if (/^\d+\.$/.test(head)) continue;
      if (/\b(?:e\.g|i\.e|vs|etc|Dr|Mr|Mrs|Ms|Prof|Jr|Sr|St|No|Fig|Ref|approx|cf|viz)\.$/i.test(head)) continue;
      splitAt = end;
      break;
    }
    if (splitAt > 0) {
      headline = plain.slice(0, splitAt).trim();
      inlineDetail = plain.slice(splitAt).trim();
    } else {
      headline = plain;
    }
  }
  const cleanExtra = unwrapFindingMdLinks(existingDetail).replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
  let detail = "";
  if (inlineDetail && cleanExtra) {
    detail = cleanExtra.toLowerCase().startsWith(inlineDetail.toLowerCase())
      ? cleanExtra
      : inlineDetail.toLowerCase().startsWith(cleanExtra.toLowerCase())
        ? inlineDetail
        : `${inlineDetail} ${cleanExtra}`;
  } else {
    detail = inlineDetail || cleanExtra;
  }
  return { headline, detail };
}
function matchChallengerName(text, challengers = []) {
  const k = helperKey(text);
  if (!k || !challengers.length) return "";
  const hit = challengers.find(c => {
    const ck = helperKey(c.name), ik = helperKey(c.id);
    return (ck && (k === ck || k.includes(ck))) || (ik && (k === ik || k.includes(ik)));
  });
  return hit ? (hit.id || hit.name) : "";
}
function findingsOf(text, challengers = []) {
  const out = [];
  const lines = String(text || "").split("\n");
  let fence = false;
  let activeChl = "";
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (/^\s*(?:```|~~~)/.test(raw)) { fence = !fence; continue; }
    if (fence || out.length >= 8) continue;
    const headM = /^(?:#{2,5}\s+(.+?)|\*\*([^*]{2,80})\*\*)\s*$/.exec(raw.trim());
    if (headM && !FINDING_TAG.test(raw)) {
      const matched = matchChallengerName(headM[1] || headM[2], challengers);
      if (matched) activeChl = matched;
      continue;
    }
    const tag = FINDING_TAG.exec(raw);
    if (!tag) continue;
    const parsedLine = parseFindingMdLinks(raw);
    const unwrapped = parsedLine.unwrapped;
    let where = extractFindingWhere(raw, parsedLine);
    let challenger = activeChl;
    if (!challenger && challengers.length > 1) {
      const parenM = /\(([^()]{2,60})\)\s*$/.exec(unwrapped.replace(/[_*]/g, "").trim());
      if (parenM) challenger = matchChallengerName(parenM[1], challengers);
    }
    const stripped = unwrapped
      .replace(/^[\s>*•\-\d.)]+/, "")
      .replace(/\[(P[0-3])\]/gi, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[:—–\-]+\s*/, "");
    const contLines = [];
    for (let j = i + 1; j < lines.length; j++) {
      const nextRaw = lines[j];
      if (!nextRaw || !/^\s{2,}(?:[-*•]\s+)?\S/.test(nextRaw) || FINDING_TAG.test(nextRaw) || /^\s*(?:```|~~~|Review:)/i.test(nextRaw)) break;
      const parsedCont = parseFindingMdLinks(nextRaw);
      if (!where) where = extractFindingWhere(nextRaw, parsedCont);
      const cleanedCont = parsedCont.unwrapped.replace(/^[\s>*•\-]+/, "").replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
      if (cleanedCont) contLines.push(cleanedCont);
    }
    const plainBody = stripped.replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
    const combinedPlain = [plainBody, ...contLines].filter(Boolean).join(" ").trim();
    if (combinedPlain.length < 4) continue;
    const { headline:rawHeadline, detail:rawDetail } = plainBody
      ? splitFindingHeadlineAndDetail(stripped, contLines.join(" "))
      : splitFindingHeadlineAndDetail(contLines.join(" "), "");
    if (!rawHeadline) continue;
    let headline = rawHeadline;
    let detail = rawDetail;
    if (headline.length > 240) {
      if (!detail) detail = headline;
      headline = clipFindingText(headline, 240);
    }
    if (detail.length > 600) detail = clipFindingText(detail, 600);
    out.push({
      sev:tag[1].toUpperCase(),
      text:headline,
      ...(where ? { where } : {}),
      ...(challenger ? { challenger } : {}),
      ...(detail ? { detail } : {}),
    });
  }
  return out;
}
const CHECKLIST_ISSUE_TAG = /^\s*(?:[-*•]|\d+[.)])\s+(?:\*\*|__)?\[(FAIL|UNVERIFIED|BLOCKED)\](?:\*\*|__)?(?:\s|$|:|\|)/i;
function checklistFindingsOf(text, challengers = [], verdict = null) {
  const out = [];
  const lines = String(text || "").split("\n");
  let fence = false;
  let activeChl = "";
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (/^\s*(?:```|~~~)/.test(raw)) { fence = !fence; continue; }
    if (fence || out.length >= 50) continue;
    const headM = /^(?:#{2,5}\s+(.+?)|\*\*([^*]{2,80})\*\*)\s*$/.exec(raw.trim());
    if (headM && !CHECKLIST_ISSUE_TAG.test(raw)) {
      const matched = matchChallengerName(headM[1] || headM[2], challengers);
      if (matched) activeChl = matched;
      continue;
    }
    const tag = CHECKLIST_ISSUE_TAG.exec(raw);
    if (!tag) continue;
    const sev = tag[1].toUpperCase();
    const parsedLine = parseFindingMdLinks(raw);
    const unwrapped = parsedLine.unwrapped;
    let where = extractFindingWhere(raw, parsedLine);
    let challenger = activeChl;
    if (!challenger && challengers.length > 1) {
      const parenM = /\(([^()]{2,60})\)\s*$/.exec(unwrapped.replace(/[_*]/g, "").trim());
      if (parenM) challenger = matchChallengerName(parenM[1], challengers);
    }
    const stripped = unwrapped
      .replace(/^[\s>*•\-\d.)]+/, "")
      .replace(/(?:\*\*|__)?\[(FAIL|UNVERIFIED|BLOCKED)\](?:\*\*|__)?/gi, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[:—–\-|]+\s*/, "");
    const contLines = [];
    for (let j = i + 1; j < lines.length; j++) {
      const nextRaw = lines[j];
      if (!nextRaw || !/^\s{2,}(?:[-*•]\s+)?\S/.test(nextRaw) || CHECKLIST_ISSUE_TAG.test(nextRaw) || /^\s*(?:```|~~~|Checks:|Blocked:)/i.test(nextRaw)) break;
      const parsedCont = parseFindingMdLinks(nextRaw);
      if (!where) where = extractFindingWhere(nextRaw, parsedCont);
      const cleanedCont = parsedCont.unwrapped.replace(/^[\s>*•\-]+/, "").replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
      if (cleanedCont) contLines.push(cleanedCont);
    }
    const plainBody = stripped.replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
    const combinedPlain = [plainBody, ...contLines].filter(Boolean).join(" ").trim();
    if (!combinedPlain) continue;
    const { headline:rawHeadline, detail:rawDetail } = plainBody
      ? splitFindingHeadlineAndDetail(stripped, contLines.join(" "))
      : splitFindingHeadlineAndDetail(contLines.join(" "), "");
    if (!rawHeadline) continue;
    let headline = rawHeadline;
    let detail = rawDetail;
    if (headline.length > 240) {
      if (!detail) detail = headline;
      headline = clipFindingText(headline, 240);
    }
    if (detail.length > 600) detail = clipFindingText(detail, 600);
    out.push({
      sev,
      text:headline,
      ...(where ? { where } : {}),
      ...(challenger ? { challenger } : {}),
      ...(detail ? { detail } : {}),
    });
  }
  const blockedReason = String(verdict?.blockedReason || "").trim();
  if (blockedReason && !out.some(f => f.sev === "BLOCKED")) {
    out.push({ sev:"BLOCKED", text:clipFindingText(blockedReason, 240) });
  }
  return out;
}
function compactVerdictObj(verdictOf) {
  if (!verdictOf) return null;
  if (verdictOf.kind === "checklist") {
    return {
      kind:"checklist",
      pass:verdictOf.pass || 0,
      fail:verdictOf.fail || 0,
      unverified:verdictOf.unverified || 0,
      blocked:verdictOf.blocked || 0,
      ...(verdictOf.blockedReason ? { blockedReason:verdictOf.blockedReason } : {}),
      ...(verdictOf.unknown ? { unknown:true } : {}),
    };
  }
  return {
    p0:verdictOf.p0 || 0,
    p1:verdictOf.p1 || 0,
    p2:verdictOf.p2 || 0,
    p3:verdictOf.p3 || 0,
    ...(verdictOf.na ? { na:true } : {}),
    ...(verdictOf.unknown ? { unknown:true } : {}),
  };
}
function compactRoundSummary(text, max = 160) {
  const cleaned = String(text || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/```[\s\S]*?```/g, " ");
  let headingFallback = "";
  for (const rawLine of cleaned.split("\n")) {
    if (/^\s*(?:[-*_]\s*){3,}$/.test(rawLine)) continue;
    const isHeading = /^\s*#{1,6}\s+/.test(rawLine);
    const line = rawLine
      .replace(/^\s*#{1,6}\s+/, "")
      .replace(/^[\s>*•\-\d.)]+/, "")
      .replace(/^\[[ xX]\]\s+/, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*_`]+/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!line) continue;
    if (/^(?:Checks:|Review:|Done when:|Checked:|Not checked:)/i.test(line)) continue;
    if (isHeading) {
      if (!headingFallback && !/^(?:Done when|Checked|Not checked)$/i.test(line)) headingFallback = line;
      continue;
    }
    return clipFindingText(line, max);
  }
  return headingFallback ? clipFindingText(headingFallback, max) : "";
}

module.exports = { parseFindingMdLinks, unwrapFindingMdLinks, findingsOf, checklistFindingsOf, compactVerdictObj, compactRoundSummary };
