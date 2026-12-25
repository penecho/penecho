"use strict";
const Challengers = require("../skills/challengers.js");

const DEFAULT_RULES = {
  autoFix:"p0p1",
};

// Compute fenced code block and inline code span ranges so markers or examples in code are ignored.
function codeRanges(text) {
  const src = String(text || "");
  const ranges = [], fence = /^( {0,3})(`{3,}|~{3,})[^\n]*$/gm;
  let m, open = null;
  while ((m = fence.exec(src))) {
    if (!open) open = { from:m.index, mark:m[2] };
    else if (m[2][0] === open.mark[0] && m[2].length >= open.mark.length && !src.slice(m.index + m[1].length + m[2].length, m.index + m[0].length).trim()) {
      ranges.push([open.from, m.index + m[0].length]);
      open = null;
    }
  }
  if (open) ranges.push([open.from, src.length]);
  const inFence = at => ranges.some(([a, b]) => at >= a && at < b);
  const ticks = /`+/g, spans = [];
  while ((m = ticks.exec(src))) {
    if (inFence(m.index)) continue;
    const close = src.indexOf(m[0], m.index + m[0].length);
    if (close < 0 || /\n[ \t]*\n/.test(src.slice(m.index, close)) || src[close + m[0].length] === "`") continue;
    spans.push([m.index, close + m[0].length]);
    ticks.lastIndex = close + m[0].length;
  }
  return [...ranges, ...spans];
}

// Replace fenced code blocks with blank lines while preserving non-fenced text verbatim.
function stripFencedBlocks(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let inFence = false, fenceChar = "", fenceLen = 0;
  for (const line of lines) {
    const fm = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fm) {
      if (!inFence) {
        inFence = true;
        fenceChar = fm[1][0];
        fenceLen = fm[1].length;
        out.push("");
        continue;
      }
      if (fm[1][0] === fenceChar && fm[1].length >= fenceLen && !fm[2].trim()) {
        inFence = false;
        out.push("");
        continue;
      }
    }
    out.push(inFence ? "" : line);
  }
  return out.join("\n");
}

function stripInlineCode(text) {
  const src = String(text || "");
  if (!src.includes("`") && !src.includes("~~~")) return src;
  const ranges = codeRanges(src);
  if (!ranges.length) return src;
  let out = "", pos = 0;
  for (const [a, b] of ranges.sort((x, y) => x[0] - y[0])) {
    if (a < pos) continue;
    out += src.slice(pos, a);
    out += src.slice(a, b).replace(/[^\n]/g, " ");
    pos = b;
  }
  return out + src.slice(pos);
}

const CHECK_BULLET_RE = /^\s*(?:[-*•]|\d+[.)])\s+(?:\*\*|__)?\[(PASS|FAIL|UNVERIFIED|BLOCKED)\](?:\*\*|__)?(?:\s|$|:|\|)/i;
const CHECKS_SUMMARY_RE = /^Checks:\s*pass\s*=\s*(\d+)[\s,;]+fail\s*=\s*(\d+)[\s,;]+unverified\s*=\s*(\d+)(?:[\s,;]+blocked\s*=\s*(\d+))?$/i;
const BLOCKED_REASON_RE = /^(?:[-*•]\s+)?(?:\*\*|__)?Blocked(?:\*\*|__)?:\s*(.+)$/i;
const BLOCKED_NONE_RE = /^(?:none|n\/a|na|no|0|-|—|nothing)$/i;
const SEV_BULLET_RE = /^\s*(?:[-*•]|\d+[.)])\s+(?:\*\*|__)?\[(P[0-3])\](?:\*\*|__)?(?:\s|$|:|\|)/i;
const SEVERITY_SUMMARY_RE = /^Review:\s*P0\s*=\s*(\d+)[\s,;]+P1\s*=\s*(\d+)[\s,;]+P2\s*=\s*(\d+)[\s,;]+P3\s*=\s*(\d+)$/i;

function cleanSummaryLine(line) {
  return String(line || "")
    .trim()
    .replace(/^[-*•>\s]+/, "")
    .replace(/^[`*_]+|[`*_]+$/g, "")
    .replace(/[.。!！]+$/, "")
    .replace(/[`*_]+$/g, "")
    .trim();
}

function countChecklistBullets(unFenced) {
  const counts = { pass:0, fail:0, unverified:0, blocked:0 };
  for (const line of String(unFenced || "").split("\n")) {
    const m = line.match(CHECK_BULLET_RE);
    if (!m) continue;
    const tag = m[1].toLowerCase();
    counts[tag] += 1;
  }
  return counts;
}

function countSeverityBullets(unFenced) {
  const counts = { p0:0, p1:0, p2:0, p3:0 };
  for (const line of String(unFenced || "").split("\n")) {
    const m = line.match(SEV_BULLET_RE);
    if (!m) continue;
    counts[m[1].toLowerCase()] += 1;
  }
  return counts;
}

function extractBlockedReason(unFenced) {
  const lines = String(unFenced || "").split("\n");
  let reason = "";
  for (const line of lines) {
    const m = line.trim().match(BLOCKED_REASON_RE);
    if (!m) continue;
    const val = m[1].replace(/[`*_]+/g, "").trim();
    if (val && !BLOCKED_NONE_RE.test(val)) reason = val.slice(0, 300);
  }
  return reason;
}

function checklistVerdictOf(text) {
  const unFenced = stripFencedBlocks(text);
  const nonEmpty = unFenced.split("\n").map(l => l.trim()).filter(Boolean);
  const tailLines = nonEmpty.slice(-16);
  const body = countChecklistBullets(unFenced);
  const blockedReason = extractBlockedReason(unFenced);

  let summary = null;
  for (let i = tailLines.length - 1; i >= 0; i--) {
    const cleaned = cleanSummaryLine(tailLines[i]);
    const m = cleaned.match(CHECKS_SUMMARY_RE);
    if (m) {
      summary = {
        pass:Number(m[1]),
        fail:Number(m[2]),
        unverified:Number(m[3]),
        blocked:m[4] !== undefined ? Number(m[4]) : 0,
        hasExplicitBlocked:m[4] !== undefined,
      };
      break;
    }
  }

  if (summary) {
    // Reject contradictions between summary line and line-start body tags (fail-closed).
    const contradiction =
      (summary.fail === 0 && body.fail > 0)
      || (summary.unverified === 0 && body.unverified > 0)
      || (summary.blocked === 0 && body.blocked > 0)
      || (summary.hasExplicitBlocked && summary.blocked === 0 && Boolean(blockedReason));
    if (contradiction) {
      return {
        kind:"checklist",
        pass:summary.pass,
        fail:Math.max(summary.fail, body.fail),
        unverified:Math.max(summary.unverified, body.unverified),
        blocked:Math.max(summary.blocked, body.blocked, blockedReason ? 1 : 0),
        blockedReason,
        na:false,
        unknown:true,
        malformed:true,
        contradiction:true,
      };
    }
    const effectiveBlocked = summary.blocked || (blockedReason ? 1 : 0);
    const total = summary.pass + summary.fail + summary.unverified + effectiveBlocked;
    if (total === 0) {
      return {
        kind:"checklist",
        pass:0,
        fail:0,
        unverified:0,
        blocked:0,
        blockedReason,
        na:false,
        unknown:true,
        malformed:true,
        contradiction:false,
      };
    }
    return {
      kind:"checklist",
      pass:summary.pass,
      fail:summary.fail,
      unverified:summary.unverified,
      blocked:effectiveBlocked,
      blockedReason,
      na:false,
      unknown:false,
      malformed:false,
      contradiction:false,
    };
  }

  // Summary omitted: fall back to outside-fence line-start tags.
  const bodyTotal = body.pass + body.fail + body.unverified + body.blocked;
  if (bodyTotal > 0) {
    return {
      kind:"checklist",
      pass:body.pass,
      fail:body.fail,
      unverified:body.unverified,
      blocked:Math.max(body.blocked, blockedReason ? 1 : 0),
      blockedReason,
      na:false,
      unknown:false,
      malformed:false,
      contradiction:false,
    };
  }
  if (blockedReason) {
    return {
      kind:"checklist",
      pass:0,
      fail:0,
      unverified:0,
      blocked:1,
      blockedReason,
      na:false,
      unknown:false,
      malformed:false,
      contradiction:false,
    };
  }
  return {
    kind:"checklist",
    pass:0,
    fail:0,
    unverified:0,
    blocked:0,
    blockedReason:"",
    na:false,
    unknown:true,
    malformed:true,
    contradiction:false,
  };
}

// Legacy 6-key severity verdict parser (fence-safe while preserving exact return shape for format: 1 callers).
function reviewVerdictOf(text) {
  const unFenced = stripFencedBlocks(text);
  const tailLines = unFenced.split("\n").map(l => l.trim()).filter(Boolean).slice(-16);
  for (let i = tailLines.length - 1; i >= 0; i--) {
    const cleaned = cleanSummaryLine(tailLines[i]);
    const exact = cleaned.match(SEVERITY_SUMMARY_RE);
    if (exact) {
      return {
        p0:Number(exact[1]),
        p1:Number(exact[2]),
        p2:Number(exact[3]),
        p3:Number(exact[4]),
        na:false,
        unknown:false,
      };
    }
    if (/^Review:\s*not\s+applicable$/i.test(cleaned)) {
      return { p0:0, p1:0, p2:0, p3:0, na:true, unknown:false };
    }
  }
  const safeBody = stripInlineCode(unFenced);
  const p0 = (safeBody.match(/\[P0\]/gi) || []).length;
  const p1 = (safeBody.match(/\[P1\]/gi) || []).length;
  const p2 = (safeBody.match(/\[P2\]/gi) || []).length;
  const p3 = (safeBody.match(/\[P3\]/gi) || []).length;
  if (p0 + p1 + p2 + p3 > 0) {
    return { p0, p1, p2, p3, na:false, unknown:false };
  }
  const tail = tailLines.join("\n");
  if (/^\W*Challenge:/im.test(tail)) {
    const legacy = Challengers.verdictOf(unFenced);
    if (legacy.na) return { p0:0, p1:0, p2:0, p3:0, na:true, unknown:false };
    if (legacy.clear) return { p0:0, p1:0, p2:0, p3:Number(legacy.notes) || 0, na:false, unknown:false };
    const blocking = Number(legacy.blocking) || 0;
    const total = Number(legacy.count) || blocking;
    const rest = Math.max(0, total - blocking);
    return { p0:0, p1:blocking, p2:rest, p3:Number(legacy.notes) || 0, na:false, unknown:false };
  }
  return { p0:0, p1:0, p2:0, p3:0, na:false, unknown:true };
}

// Strict review verdict parser for format: 2 steps (supports both checklist and severity with contradiction detection).
function parseReviewVerdict(text, { mode = "severity" } = {}) {
  if (mode === "checklist") return checklistVerdictOf(text);
  const base = reviewVerdictOf(text);
  const unFenced = stripFencedBlocks(text);
  const bullets = countSeverityBullets(unFenced);
  const contradiction = !base.unknown && !base.na && (
    (base.p0 === 0 && bullets.p0 > 0)
    || (base.p1 === 0 && bullets.p1 > 0)
  );
  if (contradiction) {
    return {
      kind:"severity",
      p0:Math.max(base.p0, bullets.p0),
      p1:Math.max(base.p1, bullets.p1),
      p2:Math.max(base.p2, bullets.p2),
      p3:Math.max(base.p3, bullets.p3),
      na:false,
      unknown:true,
      malformed:true,
      contradiction:true,
    };
  }
  return {
    kind:"severity",
    ...base,
    malformed:Boolean(base.unknown),
    contradiction:false,
  };
}

function formatVerdictFront(v) {
  if (!v || v.unknown) return "unknown";
  if (v.na) return "not applicable";
  return `P0=${v.p0 || 0} P1=${v.p1 || 0} P2=${v.p2 || 0} P3=${v.p3 || 0}`;
}

function parseVerdictFront(value) {
  const s = String(value || "").trim();
  if (!s) return null;
  if (/^not\s+applicable$/i.test(s)) return { p0:0, p1:0, p2:0, p3:0, na:true, unknown:false };
  if (/^unknown$/i.test(s)) return { p0:0, p1:0, p2:0, p3:0, na:false, unknown:true };
  const m = s.match(/^P0\s*=\s*(\d+)\s+P1\s*=\s*(\d+)\s+P2\s*=\s*(\d+)\s+P3\s*=\s*(\d+)$/i);
  if (!m) return null;
  return { p0:Number(m[1]), p1:Number(m[2]), p2:Number(m[3]), p3:Number(m[4]), na:false, unknown:false };
}

function formatChecksFront(v) {
  if (!v || v.unknown) return "unknown";
  return `pass=${v.pass || 0} fail=${v.fail || 0} unverified=${v.unverified || 0} blocked=${v.blocked || 0}`;
}

function parseChecksFront(value, blockedReason = "") {
  const s = String(value || "").trim();
  if (!s) return null;
  const reason = String(blockedReason || "").trim();
  if (/^unknown$/i.test(s)) {
    return { kind:"checklist", pass:0, fail:0, unverified:0, blocked:0, blockedReason:reason, na:false, unknown:true, malformed:true, contradiction:false };
  }
  const m = s.match(/^pass\s*=\s*(\d+)\s+fail\s*=\s*(\d+)\s+unverified\s*=\s*(\d+)(?:\s+blocked\s*=\s*(\d+))?$/i);
  if (!m) return null;
  const pass = Number(m[1]), fail = Number(m[2]), unverified = Number(m[3]), blocked = m[4] !== undefined ? Number(m[4]) : (reason ? 1 : 0);
  const total = pass + fail + unverified + blocked;
  return {
    kind:"checklist",
    pass,
    fail,
    unverified,
    blocked,
    blockedReason:reason,
    na:false,
    unknown:total === 0,
    malformed:total === 0,
    contradiction:false,
  };
}

function whenHolds(step, verdicts, rules = DEFAULT_RULES) {
  const when = typeof step?.when === "string"
    ? (step.when === "always" ? { kind:"always" } : null)
    : step?.when;
  if (!when || when.kind === "always") return true;
  const v = verdicts instanceof Map ? verdicts.get(when.step) : verdicts?.[when.step];
  if (!v || v.unknown || v.na || v.malformed || v.contradiction) return false;
  const mode = rules?.autoFix || "p0p1";
  if (mode === "off") return false;
  if (when.kind === "p0") return (Number(v.p0) || 0) > 0;
  if (when.kind === "p0p1") {
    if (mode === "p0") return (Number(v.p0) || 0) > 0;
    return (Number(v.p0) || 0) + (Number(v.p1) || 0) > 0;
  }
  if (when.kind === "checks") {
    return (Number(v.fail) || 0) > 0 || (Number(v.unverified) || 0) > 0;
  }
  return false;
}

// Strict fail-closed exit-gate evaluation for format: 2 ## Loop containers.
function untilHolds(until, verdicts, { expectedCheckedWork = "", actualCheckedWork = "" } = {}) {
  if (!until || !until.step || !until.kind) return false;
  if (expectedCheckedWork && actualCheckedWork !== expectedCheckedWork) return false;
  const v = verdicts instanceof Map ? verdicts.get(until.step) : verdicts?.[until.step];
  if (!v || v.unknown || v.malformed || v.contradiction || v.na) return false;
  if (until.kind === "checks") {
    return (Number(v.pass) || 0) > 0
      && (Number(v.fail) || 0) === 0
      && (Number(v.unverified) || 0) === 0
      && (Number(v.blocked) || 0) === 0
      && !String(v.blockedReason || "").trim();
  }
  if (until.kind === "p0p1" || until.kind === "clean") {
    return (Number(v.p0) || 0) === 0 && (Number(v.p1) || 0) === 0;
  }
  if (until.kind === "p0") {
    return (Number(v.p0) || 0) === 0;
  }
  return false;
}

function isBlockedVerdict(v) {
  if (!v) return false;
  return (Number(v.blocked) || 0) > 0 || Boolean(String(v.blockedReason || "").trim());
}

module.exports = {
  codeRanges,
  stripFencedBlocks,
  stripInlineCode,
  countChecklistBullets,
  countSeverityBullets,
  checklistVerdictOf,
  reviewVerdictOf,
  parseReviewVerdict,
  formatVerdictFront,
  parseVerdictFront,
  formatChecksFront,
  parseChecksFront,
  whenHolds,
  untilHolds,
  isBlockedVerdict,
};
