"use strict";
// Shared eligibility rule and safe projection for computer → Cloud sync (active-tasks-v1).
// Uses the exact sidebar rule from packages/shared/line-status.js (shownState + railLineHidden with finishedSub = false)
// so only Tasks shown in the expanded local left panel — excluding finished Tasks (and finished subtasks), archived,
// and deleted Tasks — leave the computer.
const os = require("node:os");
const path = require("node:path");
const L = require("./layout.js");
const F = require("./format.js");
const LINE_STATUS = require("../../packages/shared/line-status.js");

const SYNC_POLICY = "active-tasks-v1";

// Front matter keys allowed on a projected Task file sent to Cloud.
// Local paths, Git refs, code-map metadata, session/thread IDs, token evidence, docs/memory provenance,
// and local agent/routing state are excluded by default.
const FRONT_ALLOW = new Set([
  "id",
  "status",
  "who",
  "why",
  "topic",
  "title by",
  "created",
  "finished",
  "todo",
  "pinned",
  "last work",
  "area",
  "labels",
  "priority",
  "page",
  "page by",
  "hints",
  "meeting",
  "arrow",
  "record_type",
  "orchestrator",
  "orchestrator works",
]);

const ABOVE_ALL = new Set([F.QUESTIONS, F.DECIDED, F.ANSWERED, F.HANDOFFS, "Parts"]);
const ABOVE_KEEP = new Set([F.QUESTIONS, F.DECIDED, F.ANSWERED]);
const OTHER_LABELS = Object.values(F.KIND_LABELS).filter(label => !["Ask", "Note", "Canvas", "Work"].includes(label)).join("|");
const STEP_HEAD = new RegExp(`^## (?:(Ask|Note|Canvas)(?: · (.*?))?|(?:\\[( |x|X)\\] )?(Work)(?: (\\d+))?(?: · (.*?))?|\\[( |x|X)\\] (${OTHER_LABELS})(?: (\\d+))?(?: · (.*?))?)\\s*$`, "i");
const RESULT_OPEN = /^\s*<!--\s*result:[^\n]*-->\s*$/;
const RESULT_CLOSE = /^\s*<!--\s*\/result\s*-->\s*$/;
const FENCE_MARK = /^\s*(`{3,}|~{3,})/;

function fenceCloseIndex(lines, start, ch, len) {
  for (let i = start + 1; i < lines.length; i++) {
    const clean = lines[i].replace(/\r$/, ""), m = FENCE_MARK.exec(clean);
    if (m && m[1][0] === ch && m[1].length >= len && /^\s*$/.test(clean.slice(m[0].length))) return i;
  }
  return -1;
}

function resultCloseIndex(lines, start) {
  for (let i = start + 1; i < lines.length; i++) {
    const clean = lines[i].replace(/\r$/, "");
    if (RESULT_CLOSE.test(clean)) return i;
    const fm = FENCE_MARK.exec(clean);
    if (fm) {
      const close = fenceCloseIndex(lines, i, fm[1][0], fm[1].length);
      if (close > i) i = close;
    }
  }
  return -1;
}

function scanTopHeadings(md) {
  const lines = String(md).split("\n"), heads = [];
  for (let i = 0; i < lines.length; i++) {
    const clean = lines[i].replace(/\r$/, "");
    const fence = FENCE_MARK.exec(clean);
    if (fence || RESULT_OPEN.test(clean)) {
      const close = fence ? fenceCloseIndex(lines, i, fence[1][0], fence[1].length) : resultCloseIndex(lines, i);
      i = close < 0 ? lines.length - 1 : close;
      continue;
    }
    const m = clean.match(STEP_HEAD);
    if (m) heads.push({ kind:"step", at:i, m, name:clean.slice(3).trimEnd() });
    else if (clean.startsWith("## ")) {
      const name = clean.slice(3).trimEnd();
      heads.push({ kind:ABOVE_ALL.has(name) ? "above" : "other", at:i, name });
    }
  }
  return { lines, heads };
}
const QUESTION_META = /^<!--\s*(?:question-id:\s*[a-f0-9]{16}|work:\s*[a-z0-9-]+)\s*-->$/i;
const ASK_META_KEEP = [
  /^<!-- penecho-task: (?:new|continue) -->$/,
  /^<!-- penecho-draft: [A-Za-z0-9-]{1,80} -->$/,
  /^<!-- penecho-answered -->$/,
  /^<!-- penecho-orchestrate -->$/,
  /^<!-- penecho-autopilot -->$/,
  /^<!-- penecho-autopilot-step-1 -->$/,
  /^<!-- penecho-meeting: [A-Za-z0-9-]{1,80} -->$/,
];
const RESULT_WRAPPER = /^\s*<!--\s*(?:result:[^\n]*|\/result)\s*-->\s*$/;
const HTML_COMMENT_LINE = /^\s*<!--[\s\S]*?-->\s*$/;
const HTML_COMMENT_ANY = /<!--[\s\S]*?-->/g;
const ON_CANVAS = /^>\s*On the Canvas \[([^\]]*)\]\(([^)]+)\)\s*$/;
const REFERS = /^>\s*Refers to \[([^\]]+)\]\(([^)]+)\)(?::\s*(.*))?$/;
const FROM_LINE = /^>\s*From \[([^\]]*)\]\(([^)/]+)\.md\)\s*$/;
const HELD = /^>\s*Held · ([a-z]+)((?: · [a-z]+ [^·]+)*)\s*$/;
const MAKE = /^>\s*Make · /;
const STATUS_OPEN = /^\s*<!--\s*status:[^\n]*-->\s*$/;
const STATUS_CLOSE = /^\s*<!--\s*\/status\s*-->\s*$/;
const STATUS_CALLOUT = /^\s*>\s*\[!status\]/i;

const EXTRA_APP_TAG = "(?:transcript|session-transcript|session|token-evidence|code-map|logs|log|command|commands|tool-call|tool-result|run-log)";
const EXTRA_APP_TAG_ALONE = new RegExp(`<${EXTRA_APP_TAG}(?=[\\s/>])[^>]*\\/>`, "gi");
const EXTRA_APP_TAG_BLOCK = new RegExp(`<(${EXTRA_APP_TAG})(?=[\\s/>])[^>]*>[\\s\\S]*?(?:<\\/\\1>|$)`, "gi");
const INTERNAL_SECTION = /^(?:how it was done|logs?|commands?|shell|terminal|changes|diff|git|session(?:\s+transcript|\s+log|\s+info)?|transcripts?|conversations?|token\s*evidence|tokens?|usage|code[\s-]*map(?:\s+metadata)?|tool\s*(?:calls?|results?|logs?)|tools|debug|trace|raw\s*output|original\s*output|stdout|stderr|now|asked|prompts?|context|docs?\s*read|memory(?:\s+used|\s+saved)?|internal|run\s*(?:log|details?|output)|brief|handoffs\s+between\s+agents|parts)$/i;
const INTERNAL_SUMMARY = /\b(?:logs?|commands?|shell|terminal|how it was done|tool\s*calls?|transcripts?|session|token\s*evidence|tokens?|diff|changes|trace|raw\s*output|original\s*output|debug|stdout|stderr|code[\s-]*map|run\s*details?)\b/i;
const DROP_FENCE_LANG = /^(?:bash|sh|zsh|shell|console|terminal|powershell|ps1|cmd|bat|log|logs|stdout|stderr|jsonl|ndjson|diff|patch|transcript|session)$/i;
const HOW_TOOL_ROW = /^\s*[-*]\s+(?:Ran|Read|Edited|Wrote|Searched|Listed|Grepped|Checked|Globbed|Fetched|Executed|Deleted|Created|Moved|Viewed|Opened|Called)\s+`[^`\n]*`(?:\s+\(failed\))?\s*$/;
const SHELL_PROMPT_LINE = /^\s*\$\s+\S/;
const INTERNAL_KV_LINE = /^\s*(?:\*\*)?(?:Command|Cmd|Session(?:\s*ID|\s*transcript)?|Thread(?:\s*ID)?|Transcript|Token\s*evidence|Tokens|Code[\s-]*map(?:\s*(?:version|targets|metadata))?|Workdir|Cwd|Docs?\s*read|Memory\s*(?:used|saved)|Run\s*(?:log|file|details))(?:\*\*)?\s*:\s*/i;
const JSONL_TRANSCRIPT_LINE = /^\s*\{[^\n]*"(?:session_id|sessionId|thread_id|threadId|transcript|tool_use_id|tool_result|input_tokens|output_tokens|cache_read_input_tokens|cache_creation_input_tokens)"\s*:[^\n]*\}\s*$/;
const INTERNAL_PATH_TOKEN = /`[^`\n]*(?:(?:^|\/|\.\.\/)works\/|\.tokens\.json\b|\.jsonl\b|\.penecho\/)[^`\n]*`|(?:^|(?<=[\s(\["'=,;:]))(?:\.\.\/)*works\/[^\s)\]`"'<>]+/g;
const TOKENS_JSON_LINE = /\.tokens\.json\b/i;
const SAFE_EXTERNAL_SCHEME = /^(?:https?|mailto):/i;
const ANY_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

const QUOTED_ABS_PATH = /(["'])((?:file:\/\/\/?|~\/|[A-Za-z]:[\\/]|\\\\[A-Za-z0-9._-]+\\|\/(?:Users|home|private|var|tmp|opt|etc|usr|root|Volumes|mnt|srv|Library|Applications|System|proc|sys|dev|run|workspace|data|nix|bin|sbin|lib|boot|media|cgroup)(?:\/|$))[^\r\n"'<>]*)\1/g;
const FILE_URL = /\bfile:\/\/[^\s)\]`"'<>]+/gi;
const WIN_ABS_PATH = /(?<![A-Za-z0-9_])[A-Za-z]:[\\/][^\s)\]`"'<>]+/g;
const UNC_PATH = /(?<![A-Za-z0-9_\\])\\\\[A-Za-z0-9._-]+\\[^\s)\]`"'<>]+/g;
const HOME_TILDE_PATH = /(?<![A-Za-z0-9_.:/-])~\/[^\s)\]`"'<>]+/g;
const UNIX_ROOT_PATH = /(?<![A-Za-z0-9_.:/-])\/(?:Users|home|private|var|tmp|opt|etc|usr|root|Volumes|mnt|srv|Library|Applications|System|proc|sys|dev|run|workspace|data|nix|bin|sbin|lib|boot|media|cgroup)(?:\/[^\s)\]`"'<>]*)/g;
const UNIX_DEEP_PATH = /(?<![A-Za-z0-9_.:/-])\/(?!api\/)[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/[^\s)\]`"'<>]+/g;
const TRAILING_PUNCT = /[.,;:!?]+$/;
const FENCE_OPEN = /^(\s*)(`{3,}|~{3,})\s*([^\s`]*).*$/;

const EMPTY_TOKENS = Object.freeze({
  tasks:0,
  compared:0,
  difference:null,
  taskEstimate:null,
  baseline:null,
  cost:null,
  inputTokens:null,
  outputTokens:null,
  cacheReadInputTokens:null,
  cacheWriteInputTokens:null,
  works:0,
  measuredWorks:0,
  timezone:"UTC",
  daily:Object.freeze([]),
  starts:Object.freeze([]),
  records:Object.freeze([]),
});

function toSet(value) {
  if (!value) return null;
  if (value instanceof Set) return value;
  if (typeof value !== "string" && typeof value[Symbol.iterator] === "function") return new Set(value);
  return null;
}

function deletedIdsOf(state) {
  const deleted = state?.deleted?.lines;
  if (!Array.isArray(deleted) || !deleted.length) return null;
  const ids = new Set();
  for (const d of deleted) {
    if (d?.id) ids.add(d.id);
    if (d?.slug) ids.add(d.slug);
  }
  return ids.size ? ids : null;
}

// Whether a Task is eligible for computer → Cloud sync.
// Uses the exact shared LINE_STATUS.shownState + LINE_STATUS.railLineHidden rule with finishedSub = false
// (excluding finished Tasks including finished subtasks, archived and deleted Tasks).
function taskForSync(line, deletedIds = null) {
  if (!line || typeof line !== "object") return false;
  return !LINE_STATUS.railLineHidden(line, LINE_STATUS.shownState(line), toSet(deletedIds), false);
}

// Strict relative project path (POSIX, normalized, no traversal, no absolute/drive prefix, no hidden segments, no NUL/backslash).
function isSafeRel(rel) {
  if (typeof rel !== "string" || !rel || rel.includes("\0") || rel.includes("\\")) return false;
  if (rel.startsWith("/") || rel.startsWith("~") || /^[A-Za-z]:/.test(rel)) return false;
  const parts = rel.split("/");
  for (const seg of parts) {
    if (!seg || seg === "." || seg === ".." || seg.startsWith(".")) return false;
  }
  return true;
}

// Non-Task files allowed to leave the computer live strictly under files/ (excluding staging files/_incoming/).
function isAllowedAssetPath(rel) {
  return isSafeRel(rel) && rel.startsWith("files/") && !rel.startsWith("files/_incoming/");
}

function stripHrefTitle(raw) {
  const trimmed = String(raw || "").trim();
  const m = trimmed.match(/^([^\s]+)\s+(?:"[^"]*"|'[^']*')$/);
  return m ? m[1] : trimmed;
}

// Resolve a local relative href written inside `fromRel` without escaping the project root.
// Returns normalized relative POSIX path or "".
function resolveLocalHref(fromRel, rawHref, { allowDocsRoot = false, altFromRel = "", allowFolder = false } = {}) {
  let href = stripHrefTitle(rawHref);
  if (!href || href.startsWith("#") || href.startsWith("//") || href.startsWith("/") || href.startsWith("~") || href.includes("\\")) return "";
  if (ANY_SCHEME.test(href) || /^[A-Za-z]:/.test(href)) return "";
  href = href.split(/[?#]/)[0];
  if (!href) return "";
  let decoded;
  try { decoded = decodeURIComponent(href); } catch { return ""; }
  if (!decoded || decoded.includes("\0") || decoded.includes("\\") || decoded.startsWith("/") || decoded.startsWith("~") || /^[A-Za-z]:/.test(decoded)) return "";
  if (!allowFolder && decoded.endsWith("/")) return "";
  const clean = decoded.replace(/\/+$/, "");
  if (!clean) return "";
  const tryBase = baseRel => {
    const dir = baseRel ? path.posix.dirname(baseRel) : ".";
    const norm = path.posix.normalize(dir === "." ? clean : path.posix.join(dir, clean));
    return isSafeRel(norm) ? norm : "";
  };
  const primary = tryBase(fromRel);
  if (primary && (primary.startsWith("files/") || !allowDocsRoot)) return primary;
  if (altFromRel) {
    const alt = tryBase(altFromRel);
    if (alt && alt.startsWith("files/")) return alt;
  }
  if (allowDocsRoot && /^files\//.test(clean)) {
    const rooted = path.posix.normalize(clean);
    if (isAllowedAssetPath(rooted)) return rooted;
  }
  return primary;
}

function stripMarkdownFences(text) {
  const body = String(text || "");
  if (!body.includes("```") && !body.includes("~~~")) return body;
  const lines = body.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const clean = lines[i].replace(/\r$/, "");
    const fm = FENCE_MARK.exec(clean);
    if (fm) {
      const close = fenceCloseIndex(lines, i, fm[1][0], fm[1].length);
      i = close < 0 ? lines.length - 1 : close;
      continue;
    }
    out.push(lines[i]);
  }
  return out.join("\n");
}

function skipFenceAtOffset(text, pos) {
  const n = text.length;
  let p = pos;
  while (p < n && (text.charCodeAt(p) === 32 || text.charCodeAt(p) === 9)) p++;
  if (p >= n) return -1;
  const ch = text.charCodeAt(p);
  if (ch !== 96 && ch !== 126) return -1;
  let len = 0;
  while (p + len < n && text.charCodeAt(p + len) === ch) len++;
  if (len < 3) return -1;
  const lineEnd = text.indexOf("\n", p + len);
  if (lineEnd < 0) return n;
  let cur = lineEnd + 1;
  while (cur < n) {
    let q = cur;
    while (q < n && (text.charCodeAt(q) === 32 || text.charCodeAt(q) === 9)) q++;
    let cLen = 0;
    while (q + cLen < n && text.charCodeAt(q + cLen) === ch) cLen++;
    let tail = q + cLen;
    while (tail < n && (text.charCodeAt(tail) === 32 || text.charCodeAt(tail) === 9 || text.charCodeAt(tail) === 13)) tail++;
    if (cLen >= len && (tail >= n || text.charCodeAt(tail) === 10)) return tail < n ? tail + 1 : n;
    const nl = text.indexOf("\n", cur);
    if (nl < 0) return n;
    cur = nl + 1;
  }
  return n;
}

// Find CommonMark-style inline backtick code spans in strictly O(n) time.
// Spans never cross blank lines; escaped backticks cannot open a span, while backslashes inside a span are literal.
function findInlineCodeSpans(text, skipFences = false) {
  const n = text.length;
  const runs = [];
  const byKey = new Map();
  let para = 0;
  let lineBlank = true;
  let prevBlank = false;
  for (let i = 0; i < n;) {
    if (skipFences && (i === 0 || text.charCodeAt(i - 1) === 10)) {
      const fenceEnd = skipFenceAtOffset(text, i);
      if (fenceEnd > i) { para++; lineBlank = true; prevBlank = false; i = fenceEnd; continue; }
    }
    const c = text.charCodeAt(i);
    if (c === 10) {
      if (lineBlank) {
        if (!prevBlank) { para++; prevBlank = true; }
      } else {
        prevBlank = false;
      }
      lineBlank = true;
      i++;
      continue;
    }
    if (c !== 32 && c !== 9 && c !== 13) lineBlank = false;
    if (c !== 96) {
      const nextTick = text.indexOf("`", i + 1);
      const nextNl = text.indexOf("\n", i + 1);
      let next = nextTick < 0 ? n : nextTick;
      if (nextNl >= 0 && nextNl < next) next = nextNl;
      if (lineBlank) {
        for (let k = i + 1; k < next; k++) {
          const ch = text.charCodeAt(k);
          if (ch !== 32 && ch !== 9 && ch !== 13) { lineBlank = false; break; }
        }
      }
      i = next;
      continue;
    }
    let bs = 0;
    for (let k = i - 1; k >= 0 && text.charCodeAt(k) === 92; k--) bs++;
    const start = i;
    while (i < n && text.charCodeAt(i) === 96) i++;
    const len = i - start;
    const key = `${para}:${len}`;
    const run = { start, end:i, key, escaped:(bs & 1) === 1 };
    runs.push(run);
    let list = byKey.get(key);
    if (!list) byKey.set(key, list = []);
    list.push(run);
  }
  const cursors = new Map();
  const spans = new Map();
  let cursor = 0;
  for (let r = 0; r < runs.length; r++) {
    const open = runs[r];
    if (open.start < cursor || open.escaped) continue;
    const list = byKey.get(open.key);
    let idx = cursors.get(open.key) || 0;
    while (idx < list.length && list[idx].start <= open.start) idx++;
    cursors.set(open.key, idx);
    if (idx >= list.length) continue;
    const close = list[idx];
    spans.set(open.start, close.end);
    cursor = close.end;
  }
  return spans;
}

function stripMarkdownInlineCode(text) {
  const body = String(text || "");
  if (!body.includes("`")) return body;
  const spans = findInlineCodeSpans(body);
  if (!spans.size) return body;
  const out = [];
  let cursor = 0;
  for (const [start, end] of spans) {
    if (start > cursor) out.push(body.slice(cursor, start));
    out.push(" ");
    cursor = end;
  }
  if (cursor < body.length) out.push(body.slice(cursor));
  return out.join("");
}

// Extract allowed `files/...` asset links referenced by Markdown links/images in `text`.
function assetLinksIn(text, fromRel, { allowDocsRoot = false, altFromRel = "", rootDir = "", skipFences = false, skipInlineCode = skipFences } = {}) {
  const out = new Set();
  const raw = String(text || "");
  if (!raw.includes("](")) return out;
  let body = skipFences ? stripMarkdownFences(raw) : raw;
  if (!body.includes("](")) return out;
  if (skipInlineCode) {
    body = stripMarkdownInlineCode(body);
    if (!body.includes("](")) return out;
  }
  for (const link of LINE_STATUS.markdownLinks(body)) {
    const rel = resolveLocalHref(fromRel, link.href, { allowDocsRoot, altFromRel });
    if (!rel || !isAllowedAssetPath(rel)) continue;
    if (rootDir && !rel.startsWith(`${rootDir}/`)) continue;
    out.add(rel);
  }
  return out;
}

const INLINE_OR_UNSAFE_REF = /^(?:data|blob|javascript|about):/i;
const isHtmlWs = c => c === 32 || c === 9 || c === 10 || c === 12 || c === 13;
const isAsciiAlpha = c => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isCssIdentChar = c => isAsciiAlpha(c) || (c >= 48 && c <= 57) || c === 95 || c === 45;

// Single-pass linear scanner for CSS `url(...)` and `@import "..."` references (cacheable independent of rootDir).
// Skips `/* ... */` comments (including unclosed) and quoted string literals outside `url(` / `@import`.
function rawCssRefs(css) {
  const out = new Set();
  const s = String(css || "");
  const n = s.length;
  const add = raw => {
    const val = raw.trim();
    if (val && !INLINE_OR_UNSAFE_REF.test(val)) out.add(val);
  };
  const skipWsAndComments = pos => {
    while (pos < n) {
      const c = s.charCodeAt(pos);
      if (isHtmlWs(c)) { pos++; continue; }
      if (c === 47 && pos + 1 < n && s.charCodeAt(pos + 1) === 42) {
        const end = s.indexOf("*/", pos + 2);
        return end < 0 ? n : skipWsAndComments(end + 2);
      }
      break;
    }
    return pos;
  };
  const readQuoted = pos => {
    const quote = s.charCodeAt(pos);
    let p = pos + 1;
    let buf = "";
    let seg = p;
    while (p < n) {
      const c = s.charCodeAt(p);
      if (c === 92 && p + 1 < n) {
        buf += s.slice(seg, p) + s[p + 1];
        p += 2;
        seg = p;
        continue;
      }
      if (c === quote) return { value:buf + s.slice(seg, p), next:p + 1, closed:true };
      if (c === 10 || c === 13) return { value:"", next:p + 1, closed:false };
      p++;
    }
    return { value:"", next:n, closed:false };
  };
  for (let i = 0; i < n;) {
    const c = s.charCodeAt(i);
    if (c === 47 && i + 1 < n && s.charCodeAt(i + 1) === 42) {
      const end = s.indexOf("*/", i + 2);
      i = end < 0 ? n : end + 2;
      continue;
    }
    if (c === 34 || c === 39) {
      i = readQuoted(i).next;
      continue;
    }
    if (c === 64 && i + 7 <= n && s.slice(i + 1, i + 7).toLowerCase() === "import") {
      const after = i + 7 < n ? s.charCodeAt(i + 7) : 0;
      if (isHtmlWs(after) || after === 34 || after === 39 || after === 47) {
        const p = skipWsAndComments(i + 7);
        if (p < n && (s.charCodeAt(p) === 34 || s.charCodeAt(p) === 39)) {
          const q = readQuoted(p);
          if (q.closed) add(q.value);
          i = q.next;
          continue;
        }
        i = p;
        continue;
      }
    }
    if ((c === 117 || c === 85) && i + 4 <= n && (i === 0 || !isCssIdentChar(s.charCodeAt(i - 1)))) {
      const c1 = s.charCodeAt(i + 1), c2 = s.charCodeAt(i + 2), c3 = s.charCodeAt(i + 3);
      if ((c1 === 114 || c1 === 82) && (c2 === 108 || c2 === 76) && c3 === 40) {
        let p = skipWsAndComments(i + 4);
        if (p >= n) break;
        const ch = s.charCodeAt(p);
        let val = "";
        let ok = false;
        if (ch === 34 || ch === 39) {
          const q = readQuoted(p);
          p = q.next;
          if (q.closed) { val = q.value; ok = true; }
        } else {
          const segStart = p;
          let buf = "";
          let seg = p;
          while (p < n) {
            const u = s.charCodeAt(p);
            if (isHtmlWs(u) || u === 41 || u === 34 || u === 39 || u === 40) break;
            if (u === 92 && p + 1 < n) {
              buf += s.slice(seg, p) + s[p + 1];
              p += 2;
              seg = p;
              continue;
            }
            p++;
          }
          if (p > segStart) { val = buf + s.slice(seg, p); ok = true; }
        }
        p = skipWsAndComments(p);
        if (ok && p < n && s.charCodeAt(p) === 41) {
          add(val);
          i = p + 1;
          continue;
        }
        i = p > i + 4 ? p : i + 4;
        continue;
      }
    }
    i++;
  }
  return out;
}

const HTML_SRC_TAGS = new Set(["img", "script", "source", "video", "audio"]);
const HTML_SRCSET_TAGS = new Set(["img", "source"]);
const HTML_LINK_REL_ALLOW = new Set(["stylesheet", "icon", "apple-touch-icon", "apple-touch-icon-precomposed", "mask-icon"]);
const HTML_RAWTEXT_TAGS = new Set(["textarea", "title", "xmp", "noembed", "noframes", "iframe", "noscript"]);
const HTML_SCRIPT_TYPE = /^(?:module|(?:text|application)\/(?:javascript|ecmascript|x-javascript|x-ecmascript))(?:\s*;|$)/i;
const HTML_STYLE_TYPE = /^text\/css(?:\s*;|$)/i;
const HTML_ENTITY_RE = /&(amp|quot|apos|#39|#x27);/gi;
const HTML_ENTITIES = { amp:"&", quot:"\"", apos:"'", "#39":"'", "#x27":"'" };
const decodeHtmlAttr = raw => {
  const str = String(raw || "");
  return str.includes("&") ? str.replace(HTML_ENTITY_RE, (_, ent) => HTML_ENTITIES[ent.toLowerCase()]) : str;
};

// Advance past an HTML comment starting at `start` (`<!--`), honoring HTML5 abrupt `<!-->` / `<!--->` and `--!>`.
function skipHtmlComment(s, start) {
  const n = s.length;
  if (start + 4 < n && s.charCodeAt(start + 4) === 62) return start + 5;
  if (start + 5 < n && s.charCodeAt(start + 4) === 45 && s.charCodeAt(start + 5) === 62) return start + 6;
  let p = start + 4;
  while (p < n) {
    const dash = s.indexOf("--", p);
    if (dash < 0) return n;
    const after = dash + 2 < n ? s.charCodeAt(dash + 2) : -1;
    if (after === 62) return dash + 3;
    if (after === 33 && dash + 3 < n && s.charCodeAt(dash + 3) === 62) return dash + 4;
    p = dash + 1;
  }
  return n;
}

// Linear, quoted-attribute-aware HTML tag tail scanner (zero backtracking).
// `start` points immediately after the tag name. Records first-attribute-wins when `wantAttr` returns true.
function scanHtmlTag(s, start, wantAttr) {
  const n = s.length;
  let i = start;
  let closed = false;
  let selfClosing = false;
  let attrs = null;
  while (i < n) {
    while (i < n && isHtmlWs(s.charCodeAt(i))) i++;
    if (i >= n) break;
    const c = s.charCodeAt(i);
    if (c === 62) { i++; closed = true; break; }
    if (c === 47) {
      i++;
      if (i < n && s.charCodeAt(i) === 62) { i++; selfClosing = true; closed = true; break; }
      continue;
    }
    const nameStart = i;
    if (c === 61) i++;
    while (i < n) {
      const ch = s.charCodeAt(i);
      if (isHtmlWs(ch) || ch === 61 || ch === 47 || ch === 62) break;
      i++;
    }
    const nameLen = i - nameStart;
    const name = wantAttr && nameLen >= 3 && nameLen <= 6 ? s.slice(nameStart, i).toLowerCase() : "";
    const keep = Boolean(wantAttr && wantAttr(name) && (!attrs || !attrs.has(name)));
    while (i < n && isHtmlWs(s.charCodeAt(i))) i++;
    let val = "";
    if (i < n && s.charCodeAt(i) === 61) {
      i++;
      while (i < n && isHtmlWs(s.charCodeAt(i))) i++;
      if (i >= n) break;
      const q = s.charCodeAt(i);
      if (q === 34 || q === 39) {
        const vStart = i + 1;
        const vEnd = s.indexOf(q === 34 ? "\"" : "'", vStart);
        if (vEnd < 0) { i = n; break; }
        if (keep) val = s.slice(vStart, vEnd);
        i = vEnd + 1;
      } else if (q === 62) {
        if (keep) (attrs ||= new Map()).set(name, "");
        i++;
        closed = true;
        break;
      } else {
        const vStart = i;
        while (i < n) {
          const ch = s.charCodeAt(i);
          if (isHtmlWs(ch) || ch === 62) break;
          i++;
        }
        if (keep) val = s.slice(vStart, i);
      }
    }
    if (keep) (attrs ||= new Map()).set(name, val);
  }
  return { end:i, closed, selfClosing, attrs };
}

function matchesTagNameAt(s, pos, lowerTag) {
  const len = lowerTag.length;
  if (pos + len >= s.length) return false;
  for (let k = 0; k < len; k++) {
    let c = s.charCodeAt(pos + k);
    if (c >= 65 && c <= 90) c += 32;
    if (c !== lowerTag.charCodeAt(k)) return false;
  }
  const next = s.charCodeAt(pos + len);
  return isHtmlWs(next) || next === 47 || next === 62;
}

function scanRawText(s, start, lowerTag) {
  const n = s.length;
  let p = start;
  while (p < n) {
    const idx = s.indexOf("</", p);
    if (idx < 0) return { bodyEnd:n, next:n };
    if (matchesTagNameAt(s, idx + 2, lowerTag)) {
      const tail = scanHtmlTag(s, idx + 2 + lowerTag.length, null);
      return tail.closed ? { bodyEnd:idx, next:tail.end } : { bodyEnd:idx, next:n };
    }
    p = idx + 2;
  }
  return { bodyEnd:n, next:n };
}

// HTML5 script data tokenizer (normal / escaped `<!--` / double-escaped `<script>`...`</script>`).
function skipScriptBody(s, start) {
  const n = s.length;
  let p = start;
  let state = 0; // 0 = normal, 1 = escaped, 2 = double-escaped
  while (p < n) {
    const lt = s.indexOf("<", p);
    const close = state !== 0 ? s.indexOf("-->", p) : -1;
    if (close >= 0 && (lt < 0 || close < lt)) {
      state = 0;
      p = close + 3;
      continue;
    }
    if (lt < 0) return n;
    if (state === 0 && s.startsWith("<!--", lt)) {
      state = 1;
      p = lt + 4;
      continue;
    }
    if (state === 1 && matchesTagNameAt(s, lt + 1, "script")) {
      state = 2;
      p = lt + 7;
      continue;
    }
    if (lt + 1 < n && s.charCodeAt(lt + 1) === 47 && matchesTagNameAt(s, lt + 2, "script")) {
      if (state === 2) {
        state = 1;
        p = lt + 8;
        continue;
      }
      const tail = scanHtmlTag(s, lt + 8, null);
      return tail.closed ? tail.end : n;
    }
    p = lt + 1;
  }
  return n;
}

function htmlAttrWanted(tag, name) {
  if (name === "style") return true;
  if (tag === "script") return name === "src" || name === "type";
  if (tag === "style") return name === "type";
  if (tag === "img" || tag === "source") return name === "src" || name === "srcset";
  if (tag === "video") return name === "src" || name === "poster";
  if (tag === "audio") return name === "src";
  if (tag === "link") return name === "href" || name === "rel";
  return false;
}

// Single-pass, linear, context-aware HTML tokenizer for raw subresource candidate hrefs/URLs (cacheable independent of rootDir).
// Skips comments, <script>, <style>, <template>, <textarea>, <title>, <xmp>, <noembed>, <noframes>, <iframe>, <noscript>,
// <plaintext>, and foreign CDATA bodies correctly in O(n) time. Strictly allowlists genuine subresources (img src/srcset,
// JS script src, link rel=stylesheet/icon href, source src/srcset, video src/poster, audio src, inline <style> and
// style="" CSS url()/@import); never follows <a href>, <iframe>/<object>/<embed>, non-stylesheet/icon <link>, or arbitrary tags.
function rawHtmlRefs(html) {
  const out = new Set();
  const s = String(html || "");
  const n = s.length;
  const addAttr = raw => {
    const val = decodeHtmlAttr(raw).trim();
    if (val && !INLINE_OR_UNSAFE_REF.test(val)) out.add(val);
  };
  const collectAttrs = (tag, attrs) => {
    if (!attrs) return;
    if (HTML_SRC_TAGS.has(tag) && attrs.has("src")) {
      const scriptType = tag === "script" ? decodeHtmlAttr(attrs.get("type")).trim() : "";
      if (tag !== "script" || !scriptType || HTML_SCRIPT_TYPE.test(scriptType)) {
        addAttr(attrs.get("src"));
      }
    }
    if (tag === "video" && attrs.has("poster")) addAttr(attrs.get("poster"));
    if (HTML_SRCSET_TAGS.has(tag) && attrs.has("srcset")) {
      for (const part of decodeHtmlAttr(attrs.get("srcset")).split(",")) {
        const token = part.trim().split(/\s+/)[0];
        if (token) addAttr(token);
      }
    }
    if (attrs.has("style")) {
      for (const ref of rawCssRefs(decodeHtmlAttr(attrs.get("style")))) out.add(ref);
    }
    if (tag === "link" && attrs.has("href")) {
      const relTokens = decodeHtmlAttr(attrs.get("rel")).toLowerCase().split(/\s+/).filter(Boolean);
      if (relTokens.some(t => HTML_LINK_REL_ALLOW.has(t))) addAttr(attrs.get("href"));
    }
  };

  let templateDepth = 0;
  let foreignDepth = 0;
  let i = 0;
  while (i < n) {
    const lt = s.indexOf("<", i);
    if (lt < 0 || lt + 1 >= n) break;
    i = lt;
    const next = s.charCodeAt(i + 1);
    if (next === 33) { // '!'
      if (s.startsWith("<!--", i)) {
        i = skipHtmlComment(s, i);
      } else if (foreignDepth > 0 && s.startsWith("<![CDATA[", i)) {
        const end = s.indexOf("]]>", i + 9);
        i = end < 0 ? n : end + 3;
      } else {
        const gt = s.indexOf(">", i + 2);
        i = gt < 0 ? n : gt + 1;
      }
      continue;
    }
    if (next === 63) { // '?'
      const gt = s.indexOf(">", i + 2);
      i = gt < 0 ? n : gt + 1;
      continue;
    }
    if (next === 47) { // '/'
      if (i + 2 >= n) break;
      const c2 = s.charCodeAt(i + 2);
      if (isAsciiAlpha(c2)) {
        let p = i + 2;
        while (p < n) {
          const ch = s.charCodeAt(p);
          if (isHtmlWs(ch) || ch === 47 || ch === 62) break;
          p++;
        }
        const tag = s.slice(i + 2, p).toLowerCase();
        const tail = scanHtmlTag(s, p, null);
        i = tail.end;
        if (!tail.closed) break;
        if (tag === "template" && templateDepth > 0) templateDepth--;
        else if ((tag === "svg" || tag === "math") && foreignDepth > 0) foreignDepth--;
      } else if (c2 === 62) {
        i += 3;
      } else {
        const gt = s.indexOf(">", i + 2);
        i = gt < 0 ? n : gt + 1;
      }
      continue;
    }
    if (isAsciiAlpha(next)) {
      let p = i + 1;
      while (p < n) {
        const ch = s.charCodeAt(p);
        if (isHtmlWs(ch) || ch === 47 || ch === 62) break;
        p++;
      }
      const tag = s.slice(i + 1, p).toLowerCase();
      const want = templateDepth === 0 && tag !== "template" ? name => htmlAttrWanted(tag, name) : null;
      const tail = scanHtmlTag(s, p, want);
      i = tail.end;
      if (!tail.closed) break;
      const isForeignSelfClose = foreignDepth > 0 && tail.selfClosing;
      if (tag === "plaintext") break;
      if (tag === "script") {
        if (templateDepth === 0) collectAttrs(tag, tail.attrs);
        if (!isForeignSelfClose) i = skipScriptBody(s, i);
      } else if (tag === "style") {
        if (templateDepth === 0 && tail.attrs?.has("style")) collectAttrs("div", tail.attrs);
        if (!isForeignSelfClose) {
          const body = scanRawText(s, i, "style");
          if (templateDepth === 0) {
            const st = tail.attrs?.has("type") ? decodeHtmlAttr(tail.attrs.get("type")).trim() : "";
            if (!st || HTML_STYLE_TYPE.test(st)) {
              for (const ref of rawCssRefs(s.slice(i, body.bodyEnd))) out.add(ref);
            }
          }
          i = body.next;
        }
      } else if (HTML_RAWTEXT_TAGS.has(tag)) {
        if (templateDepth === 0 && tail.attrs?.has("style")) collectAttrs("div", tail.attrs);
        if (!isForeignSelfClose) i = scanRawText(s, i, tag).next;
      } else if (tag === "template") {
        templateDepth++;
      } else {
        if (templateDepth === 0) collectAttrs(tag, tail.attrs);
        if ((tag === "svg" || tag === "math") && !tail.selfClosing) foreignDepth++;
      }
      continue;
    }
    i++;
  }
  return out;
}

function resolveRefsInRoot(rawRefs, fromRel, rootDir) {
  const out = new Set();
  if (!rootDir || (!isSafeRel(rootDir) && rootDir !== "files")) return out;
  const prefix = `${rootDir}/`;
  for (const raw of rawRefs) {
    const rel = resolveLocalHref(fromRel, raw);
    if (rel && isAllowedAssetPath(rel) && rel.startsWith(prefix)) out.add(rel);
  }
  return out;
}

function cssDepsIn(css, cssRel, rootDir = path.posix.dirname(cssRel)) {
  return resolveRefsInRoot(rawCssRefs(css), cssRel, rootDir);
}

function htmlDepsIn(html, htmlRel, rootDir = path.posix.dirname(htmlRel)) {
  return resolveRefsInRoot(rawHtmlRefs(html), htmlRel, rootDir);
}

function localRootsOf(project, state = null) {
  const candidates = [
    project?.docsPath,
    project?.code,
    ...(project?.codePaths || []),
    ...(project?.vault?.code || []).map(c => c?.path),
    state?.project?.docsPath,
    state?.project?.vault?.path,
    ...(state?.project?.vault?.code || []).map(c => c?.path),
    ...(state?.project?.folders || []).map(f => f?.path),
    os.homedir(),
  ];
  const seen = new Set();
  for (const raw of candidates) {
    if (typeof raw !== "string" || raw.length <= 1) continue;
    const trimmed = raw.replace(/[\\/]+$/, "");
    if (trimmed.length > 1) seen.add(trimmed);
  }
  return [...seen].sort((a, b) => b.length - a.length);
}

function stripTrailingPreservingPunct(match) {
  const punct = TRAILING_PUNCT.exec(match)?.[0] || "";
  return punct;
}

function escapeRe(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Remove internal absolute filesystem paths (including optional explicit local roots) while preserving prose and relative links.
function scrubPaths(text, roots = []) {
  let out = String(text ?? "");
  if (!out) return out;
  if (Array.isArray(roots) && roots.length) {
    for (const root of roots) {
      if (typeof root !== "string" || root.length <= 1 || !out.includes(root)) continue;
      const esc = escapeRe(root);
      out = out.replace(new RegExp(`(["'])${esc}(?:[\\\\/][^\\r\\n"'<>]*)?\\1`, "g"), "");
      out = out.replace(new RegExp(`${esc}(?:[\\\\/][^\\s)\\]\`"'<>]*)?`, "g"), stripTrailingPreservingPunct);
    }
  }
  out = out.replace(QUOTED_ABS_PATH, "");
  out = out.replace(FILE_URL, stripTrailingPreservingPunct);
  out = out.replace(WIN_ABS_PATH, stripTrailingPreservingPunct);
  out = out.replace(UNC_PATH, stripTrailingPreservingPunct);
  out = out.replace(HOME_TILDE_PATH, stripTrailingPreservingPunct);
  out = out.replace(UNIX_ROOT_PATH, stripTrailingPreservingPunct);
  out = out.replace(UNIX_DEEP_PATH, stripTrailingPreservingPunct);
  out = out.replace(/(?<!`)``(?!`)/g, "");
  return out;
}

function filterMarkdownLinks(line, { fromRel, altFromRel = "", allowDocsRoot = false, allowed, roots = [], keepLineLinks = false }) {
  const links = LINE_STATUS.markdownLinks(line);
  if (!links.length) return { text:line, removedAll:false };
  let out = "", cursor = 0, removed = 0;
  for (const link of links) {
    out += line.slice(cursor, link.start);
    cursor = link.end;
    const href = stripHrefTitle(link.href);
    const trimmed = href.trim();
    const isDetails = !link.image && /^details$/i.test(link.name.trim());
    let keep = false;
    if (!isDetails && trimmed) {
      if (trimmed.startsWith("#") || SAFE_EXTERNAL_SCHEME.test(trimmed)) {
        keep = true;
      } else {
        const rel = resolveLocalHref(fromRel, trimmed, { altFromRel, allowDocsRoot });
        if (rel && allowed) {
          if (isAllowedAssetPath(rel) && allowed.has(rel)) keep = true;
          else if (keepLineLinks && L.isLinePath(rel) && allowed.has(rel)) keep = true;
        }
      }
    }
    if (keep) {
      const cleanName = scrubPaths(link.name, roots).replace(/\s+/g, " ").trim();
      if (cleanName !== link.name && !link.href.includes("\n")) {
        const fallback = link.name.trim() ? (path.posix.basename(trimmed.split(/[?#]/)[0]) || "file") : "";
        const label = (cleanName || fallback).replace(/[\\[\]]/g, "\\$&");
        const rawHref = line.slice(link.start, link.end).replace(/^!?\[(?:\\.|[^\]\\\n])*\]/, "");
        out += `${link.image ? "!" : ""}[${label}]${rawHref}`;
      } else {
        out += line.slice(link.start, link.end);
      }
    } else {
      removed++;
    }
  }
  out += line.slice(cursor);
  const removedAll = removed === links.length && !out.replace(/[\s\-*•.,;:()]+/g, "").length;
  return { text:out, removedAll };
}

function tidyLine(line) {
  const lead = /^[ \t]*/.exec(line)?.[0] || "";
  const rest = line.slice(lead.length).replace(/[ \t]{2,}/g, " ").replace(/ ([.,;:!?])/g, "$1").trimEnd();
  return lead + rest;
}

function stripAppTags(text) {
  return LINE_STATUS.askOnly(String(text ?? ""))
    .replace(EXTRA_APP_TAG_ALONE, " ")
    .replace(EXTRA_APP_TAG_BLOCK, " ");
}

function sanitizeInlineText(text, { fromRel = "lines/x.md", altFromRel = "", allowDocsRoot = false, allowed = null, roots = [] } = {}) {
  let out = String(text ?? "").replace(/\r\n?/g, "\n");
  if (!out) return "";
  out = stripAppTags(out);
  out = F.takeMeta(out).text;
  out = out.replace(HTML_COMMENT_ANY, "");
  out = filterMarkdownLinks(out, { fromRel, altFromRel, allowDocsRoot, allowed, roots }).text;
  out = out.replace(INTERNAL_PATH_TOKEN, "");
  out = scrubPaths(out, roots);
  return tidyLine(out).trim();
}

// Drop internal <details> blocks (including nested and unclosed ones) in O(n) time while ignoring
// fenced code blocks, inline code spans, and HTML comments. Non-internal blocks (e.g. Study solutions) stay.
function stripInternalDetails(text) {
  if (!text.includes("<") || !/details/i.test(text)) return text;
  const n = text.length;
  const codeSpans = text.includes("`") ? findInlineCodeSpans(text, true) : null;
  const chunks = [];
  const stack = [];
  let segStart = 0;
  let i = 0;
  const flush = upTo => { if (upTo > segStart) chunks.push(text.slice(segStart, upTo)); };
  const closeSummary = frame => {
    if (!frame || !frame.inSummary) return;
    frame.inSummary = false;
    if (INTERNAL_SUMMARY.test(frame.summary.join(""))) frame.drop = true;
  };
  const anyDropped = () => stack.some(f => f.drop);
  while (i < n) {
    if (i === 0 || text.charCodeAt(i - 1) === 10) {
      const fenceEnd = skipFenceAtOffset(text, i);
      if (fenceEnd > i) { i = fenceEnd; continue; }
    }
    const c = text.charCodeAt(i);
    if (c === 96 && codeSpans) {
      const end = codeSpans.get(i);
      if (end && end > i) {
        const top = stack.length ? stack[stack.length - 1] : null;
        if (top && top.inSummary) top.summary.push(text.slice(i, end));
        i = end;
        continue;
      }
      const top = stack.length ? stack[stack.length - 1] : null;
      if (top && top.inSummary) top.summary.push("`");
      i++;
      continue;
    }
    if (c === 60) { // '<'
      if (text.startsWith("<!--", i)) {
        i = skipHtmlComment(text, i);
        continue;
      }
      if (i + 1 < n && text.charCodeAt(i + 1) === 47) { // '</'
        if (i + 2 < n && isAsciiAlpha(text.charCodeAt(i + 2))) {
          let p = i + 2;
          while (p < n && !isHtmlWs(text.charCodeAt(p)) && text.charCodeAt(p) !== 47 && text.charCodeAt(p) !== 62 && text.charCodeAt(p) !== 60) p++;
          const tag = text.slice(i + 2, p).toLowerCase();
          if ((tag === "details" || tag === "summary") && p < n && text.charCodeAt(p) !== 60) {
            const tail = scanHtmlTag(text, p, null);
            if (!tail.closed) break;
            const top = stack.length ? stack[stack.length - 1] : null;
            if (tag === "summary" && top && top.inSummary) {
              closeSummary(top);
            } else if (tag === "details" && top) {
              closeSummary(top);
              const frame = stack.pop();
              if (frame.drop && !anyDropped()) {
                chunks.length = frame.chunkLen;
                segStart = tail.end;
              }
            }
            i = tail.end;
            continue;
          }
          const top = stack.length ? stack[stack.length - 1] : null;
          if (top && top.inSummary) {
            const gt = text.indexOf(">", p);
            const lt = text.indexOf("<", p);
            if (gt >= 0 && (lt < 0 || gt < lt)) { i = gt + 1; continue; }
          }
        }
      } else if (i + 1 < n && isAsciiAlpha(text.charCodeAt(i + 1))) {
        let p = i + 1;
        while (p < n && !isHtmlWs(text.charCodeAt(p)) && text.charCodeAt(p) !== 47 && text.charCodeAt(p) !== 62 && text.charCodeAt(p) !== 60) p++;
        const tag = text.slice(i + 1, p).toLowerCase();
        if ((tag === "details" || tag === "summary") && p < n && text.charCodeAt(p) !== 60) {
          const tail = scanHtmlTag(text, p, null);
          if (!tail.closed) break;
          const top = stack.length ? stack[stack.length - 1] : null;
          if (tag === "details") {
            closeSummary(top);
            flush(i);
            segStart = i;
            stack.push({ chunkLen:chunks.length, drop:false, seenSummary:false, inSummary:false, summary:[] });
          } else if (tag === "summary" && top && !top.seenSummary) {
            top.seenSummary = true;
            top.inSummary = true;
          }
          i = tail.end;
          continue;
        }
        const top = stack.length ? stack[stack.length - 1] : null;
        if (top && top.inSummary) {
          const gt = text.indexOf(">", p);
          const lt = text.indexOf("<", p);
          if (gt >= 0 && (lt < 0 || gt < lt)) { i = gt + 1; continue; }
        }
      }
      const top = stack.length ? stack[stack.length - 1] : null;
      if (top && top.inSummary) top.summary.push("<");
      i++;
      continue;
    }
    const nextLt = text.indexOf("<", i + 1);
    const nextNl = text.indexOf("\n", i + 1);
    const nextTick = codeSpans ? text.indexOf("`", i + 1) : -1;
    let next = nextLt < 0 ? n : nextLt;
    if (nextNl >= 0 && nextNl + 1 < next) next = nextNl + 1;
    if (nextTick >= 0 && nextTick < next) next = nextTick;
    const top = stack.length ? stack[stack.length - 1] : null;
    if (top && top.inSummary) top.summary.push(text.slice(i, next));
    i = next;
  }
  for (let k = stack.length - 1; k >= 0; k--) closeSummary(stack[k]);
  const firstDrop = stack.find(f => f.drop);
  if (firstDrop) {
    chunks.length = firstDrop.chunkLen;
    return chunks.join("");
  }
  flush(n);
  return chunks.join("");
}

function sanitizeStepBody(rawBody, { fromRel = "lines/x.md", altFromRel = "", allowDocsRoot = false, allowed = new Set(), roots = [], isYours = false } = {}) {
  let text = String(rawBody ?? "").replace(/\r\n?/g, "\n");
  if (!text.trim()) return "";
  // Drop internal <details> blocks (logs, commands, transcripts, diffs, tokens) while keeping Study solutions.
  text = stripInternalDetails(text);
  // Strip app-injected wrappers and transcript/command tags while preserving real Markdown links and blank lines.
  text = LINE_STATUS.askOnly(text
    .replace(EXTRA_APP_TAG_ALONE, "")
    .replace(EXTRA_APP_TAG_BLOCK, ""));
  text = F.takeMeta(text).text;

  const lines = text.split("\n");
  const out = [];
  let skipHeadingLevel = 0;
  let fence = null; // { ch, len, drop, buffer, header }
  let inHtmlComment = false;

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    let trimmed = line.trim();

    if (fence) {
      const closeRe = new RegExp(`^\\s*${fence.ch === "`" ? "`" : "~"}{${fence.len},}\\s*$`);
      if (closeRe.test(line)) {
        if (!fence.drop) {
          // Drop untagged fenced blocks in Work steps that are shell transcripts or JSONL logs.
          const firstNonEmpty = fence.buffer.find(l => l.trim()) || "";
          const looksLikeLog = !isYours && !fence.lang && (SHELL_PROMPT_LINE.test(firstNonEmpty) || JSONL_TRANSCRIPT_LINE.test(firstNonEmpty) || HOW_TOOL_ROW.test(firstNonEmpty));
          if (!looksLikeLog) {
            out.push(fence.header);
            for (const fl of fence.buffer) {
              if (JSONL_TRANSCRIPT_LINE.test(fl) || (!isYours && TOKENS_JSON_LINE.test(fl))) continue;
              out.push(scrubPaths(fl, roots).trimEnd());
            }
            out.push(line.trimEnd());
          }
        }
        fence = null;
        continue;
      }
      if (!fence.drop) fence.buffer.push(line);
      continue;
    }

    if (inHtmlComment) {
      const closeIdx = line.indexOf("-->");
      if (closeIdx < 0) continue;
      inHtmlComment = false;
      line = line.slice(closeIdx + 3);
      trimmed = line.trim();
      if (!trimmed) continue;
    }

    const fm = FENCE_OPEN.exec(line);
    if (fm) {
      const ch = fm[2][0], len = fm[2].length, lang = fm[3] || "";
      const drop = skipHeadingLevel > 0 || (!isYours && DROP_FENCE_LANG.test(lang));
      fence = { ch, len, lang, drop, header:line.trimEnd(), buffer:[] };
      continue;
    }

    if (!isYours) {
      const hm = /^(#{2,6})\s+(.*?)\s*#*\s*$/.exec(trimmed);
      if (hm) {
        const level = hm[1].length, heading = hm[2].trim();
        if (skipHeadingLevel > 0) {
          if (level > skipHeadingLevel) continue;
          skipHeadingLevel = 0;
        }
        if (INTERNAL_SECTION.test(heading)) {
          skipHeadingLevel = level;
          continue;
        }
      }
    }
    if (skipHeadingLevel > 0) continue;

    if (!trimmed) { out.push(""); continue; }
    if (RESULT_WRAPPER.test(line)) continue;
    if (HTML_COMMENT_LINE.test(line)) {
      if (isYours && ASK_META_KEEP.some(re => re.test(trimmed))) out.push(trimmed);
      continue;
    }
    if (trimmed.startsWith("<!--")) {
      if (!line.includes("-->")) inHtmlComment = true;
      continue;
    }

    const canvasMatch = ON_CANVAS.exec(trimmed);
    if (canvasMatch) {
      const rel = resolveLocalHref(fromRel, canvasMatch[2], { altFromRel, allowDocsRoot });
      if (rel && isAllowedAssetPath(rel) && allowed.has(rel)) {
        const title = scrubPaths(canvasMatch[1], roots).replace(/[\[\]]/g, " ").replace(/\s+/g, " ").trim() || "Canvas";
        out.push(`> On the Canvas [${title}](${canvasMatch[2].trim()})`);
      }
      continue;
    }

    const refersMatch = REFERS.exec(trimmed);
    if (refersMatch) {
      const rel = resolveLocalHref(fromRel, refersMatch[2], { altFromRel, allowDocsRoot });
      if (rel && rel === fromRel && allowed.has(rel)) {
        const label = scrubPaths(refersMatch[1], roots).trim();
        const words = refersMatch[3] ? sanitizeInlineText(refersMatch[3], { fromRel, altFromRel, allowDocsRoot, allowed, roots }) : "";
        out.push(`> Refers to [${label}](${refersMatch[2].trim()})${words ? `: ${words}` : ""}`);
      }
      continue;
    }

    const fromMatch = FROM_LINE.exec(trimmed);
    if (fromMatch) {
      const rel = L.linePath(fromMatch[2]);
      if (L.isLinePath(rel) && allowed.has(rel)) {
        out.push(`> From [${scrubPaths(fromMatch[1], roots).trim()}](${fromMatch[2]}.md)`);
      }
      continue;
    }

    if (HELD.test(trimmed) || MAKE.test(trimmed)) {
      out.push(scrubPaths(trimmed, roots).trimEnd());
      continue;
    }

    if (JSONL_TRANSCRIPT_LINE.test(line)) continue;
    if (!isYours && (HOW_TOOL_ROW.test(line) || SHELL_PROMPT_LINE.test(line) || INTERNAL_KV_LINE.test(line) || TOKENS_JSON_LINE.test(line))) continue;

    let clean = line.replace(HTML_COMMENT_ANY, "");
    const openComment = clean.indexOf("<!--");
    if (openComment >= 0) {
      clean = clean.slice(0, openComment);
      inHtmlComment = true;
    }
    const hadLinks = clean.includes("](");
    const filtered = filterMarkdownLinks(clean, { fromRel, altFromRel, allowDocsRoot, allowed, roots });
    if (filtered.removedAll) continue;
    clean = filtered.text;
    clean = clean.replace(INTERNAL_PATH_TOKEN, "");
    clean = scrubPaths(clean, roots);
    clean = tidyLine(clean);
    if (!clean.trim()) {
      if (!hadLinks && openComment < 0) out.push("");
      continue;
    }
    out.push(clean);
  }

  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function sanitizeAboveSection(name, rawText, { fromRel, allowed, roots }) {
  const lines = String(rawText || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let inHtmlComment = false;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    let trimmed = line.trim();
    if (inHtmlComment) {
      const closeIdx = line.indexOf("-->");
      if (closeIdx < 0) continue;
      inHtmlComment = false;
      line = line.slice(closeIdx + 3);
      trimmed = line.trim();
      if (!trimmed) continue;
    }
    if (!trimmed) { out.push(""); continue; }
    if (name === F.QUESTIONS && QUESTION_META.test(trimmed)) { out.push(trimmed); continue; }
    if (HTML_COMMENT_LINE.test(line)) continue;
    if (trimmed.startsWith("<!--")) {
      if (!line.includes("-->")) inHtmlComment = true;
      continue;
    }
    if (JSONL_TRANSCRIPT_LINE.test(line)) continue;
    let clean = line.replace(HTML_COMMENT_ANY, "");
    const openComment = clean.indexOf("<!--");
    if (openComment >= 0) {
      clean = clean.slice(0, openComment);
      inHtmlComment = true;
    }
    const filtered = filterMarkdownLinks(clean, { fromRel, allowed, roots });
    if (filtered.removedAll) continue;
    clean = scrubPaths(filtered.text.replace(INTERNAL_PATH_TOKEN, ""), roots);
    clean = tidyLine(clean);
    if (clean.trim()) out.push(clean);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function projectHead(beforeLines, { fromRel, allowed, roots, fallbackTitle }) {
  const out = [];
  let title = "";
  let inStatus = false;
  const statusLines = [];
  for (const raw of beforeLines) {
    const line = raw.replace(/\r$/, "");
    const trimmed = line.trim();
    if (!title && /^# .+/.test(line)) {
      title = sanitizeInlineText(line.slice(2), { fromRel, allowed, roots });
      continue;
    }
    if (STATUS_OPEN.test(line)) { inStatus = true; statusLines.length = 0; statusLines.push("<!-- status: PenEcho keeps this current -->"); continue; }
    if (STATUS_CLOSE.test(line) && inStatus) {
      statusLines.push("<!-- /status -->");
      inStatus = false;
      continue;
    }
    if (inStatus) {
      if (STATUS_CALLOUT.test(line) || /^>\s*/.test(trimmed)) {
        const inner = sanitizeInlineText(trimmed.replace(/^>\s*/, ""), { fromRel, allowed, roots });
        if (inner) statusLines.push(`> ${inner}`);
      }
    }
  }
  if (!title && fallbackTitle) title = sanitizeInlineText(fallbackTitle, { fromRel, allowed, roots });
  if (title) out.push(`# ${title}`);
  if (statusLines.length >= 3) out.push(statusLines.join("\n"));
  return out.join("\n\n");
}

function projectFront(front, order, allowed, roots) {
  const kept = [];
  const seen = new Set();
  const parentSlug = String(front["orchestrated by slug"] || "").trim();
  const parentSlugKept = Boolean(parentSlug && L.isLinePath(L.linePath(parentSlug)) && allowed.has(L.linePath(parentSlug)));
  const parentField = String(front.parent || "").trim();
  const parentFieldKept = Boolean(parentField && L.isLinePath(L.linePath(parentField)) && allowed.has(L.linePath(parentField)));
  for (const key of order) {
    if (seen.has(key)) continue;
    seen.add(key);
    let ok = FRONT_ALLOW.has(key);
    if (!ok && (key === "orchestrated by" || key === "orchestrated by slug")) ok = parentSlugKept;
    if (!ok && key === "parent") ok = parentFieldKept;
    if (!ok) continue;
    const raw = front[key];
    if (raw === undefined || raw === null) continue;
    const clean = scrubPaths(String(raw), roots).replace(/\s+/g, " ").trim();
    if (!clean) continue;
    kept.push(F.formatFrontLine(key, clean));
  }
  return kept.length ? `---\n${kept.join("\n")}\n---` : "";
}

function projectTaskMarkdown(norm, text, allowed, roots) {
  if (!text) return "";
  const { front, order, body } = F.splitFront(text);
  const source = scanTopHeadings(body);
  const { lines, heads } = source;
  const firstAt = heads.length ? heads[0].at : lines.length;

  const parts = [];
  const frontBlock = projectFront(front, order, allowed, roots);
  if (frontBlock) parts.push(frontBlock);

  const headBlock = projectHead(lines.slice(0, firstAt), { fromRel:norm, allowed, roots, fallbackTitle:front.topic || "" });
  if (headBlock) parts.push(headBlock);

  const aboveBlocks = [];
  const stepBlocks = [];
  for (let i = 0; i < heads.length; i++) {
    const h = heads[i];
    const end = heads[i + 1]?.at ?? lines.length;
    const chunk = lines.slice(h.at + 1, end).join("\n").trim();
    if (h.kind === "above") {
      if (!ABOVE_KEEP.has(h.name)) continue;
      const clean = sanitizeAboveSection(h.name, chunk, { fromRel:norm, allowed, roots });
      if (clean) aboveBlocks.push(`## ${h.name}\n\n${clean}`);
      continue;
    }
    if (h.kind !== "step") continue;
    const rawHead = lines[h.at].replace(/\r$/, "").trimEnd();
    const kind = h.m[1] ? h.m[1].toLowerCase() : h.m[4] ? "work" : F.kindOf(h.m[8]);
    if (kind === "orch-review") continue;
    const isYours = F.YOURS.has(kind);
    const cleanHead = scrubPaths(rawHead, roots).replace(/\s+/g, " ").trimEnd();
    const cleanBody = sanitizeStepBody(chunk, { fromRel:norm, allowed, roots, isYours });
    stepBlocks.push(cleanBody ? `${cleanHead}\n\n${cleanBody}` : cleanHead);
  }

  for (const b of aboveBlocks) parts.push(b);
  for (const b of stepBlocks) parts.push(b);

  const rendered = parts.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
  return rendered ? `${rendered}\n` : "";
}

const makeAllAssetAllow = fromRel => ({ has:rel => rel === fromRel || isAllowedAssetPath(rel) });
const EMPTY_SET = new Set();
const EMPTY_TASK_LINKS = Object.freeze({ links:EMPTY_SET, stripped:EMPTY_SET });
const EMPTY_STEP_LINKS = Object.freeze({ links:EMPTY_SET, stripped:EMPTY_SET });
const CANVAS_EXT = /\.penecho\.json$/i;
const CANVAS_SOURCE_EXT = /\.(?:diagram\.json|explorer\.html|note\.json|slide-\d{1,2}\.html)$/i;
const CANVAS_COMPANION_EXT = /^(?:\.png|(?:\+[^/]+)?\.(?:diagram\.json|explorer\.html|note\.json|slide-\d{1,2}\.(?:html|png|jpe?g)))$/i;
const CANVAS_SLIDE_OR_SRC_RE = /^(.+?)\.(?:diagram\.json|explorer\.html|note\.json|slide-\d{1,2}\.(?:html|png|jpe?g))$/i;
const CANVAS_PNG_EXT = /\.png$/i;
const PLAIN_FILES_RE = /(?:^|[\s`(（"'“*[\]])((?:files\/|files%2f)[^\s()[\]<>"'`|*]+)/gi;
const PLAIN_TRAILING_PUNCT = /[.,;:!?。，、）]+$/;

// Return the shared Canvas stem (without extension or `+widget` suffix) for a Canvas bundle or valid Canvas companion, else "".
function canvasStemOf(rel) {
  if (typeof rel !== "string" || !rel) return "";
  if (CANVAS_EXT.test(rel)) return rel.slice(0, -".penecho.json".length);
  const m = CANVAS_SLIDE_OR_SRC_RE.exec(rel);
  if (m) {
    const base = m[1];
    const slash = base.lastIndexOf("/");
    const plus = base.indexOf("+", slash + 1);
    return plus > slash + 1 ? base.slice(0, plus) : base;
  }
  if (CANVAS_PNG_EXT.test(rel)) return rel.slice(0, -4);
  return "";
}

// WeakMap-backed parse cache keyed by immutable store.readText entry objects (shared by sync-scope.js and summary.js).
const entryParseCache = new WeakMap();
function cachedEntryParse(entry, key, compute) {
  const cacheable = entry !== null && (typeof entry === "object" || typeof entry === "function");
  let byKey = cacheable ? entryParseCache.get(entry) : null;
  if (!byKey) {
    byKey = new Map();
    if (cacheable) entryParseCache.set(entry, byKey);
  }
  let value = byKey.get(key);
  if (!value) byKey.set(key, value = compute(entry?.text, entry));
  return value;
}

function hasFileHint(text) {
  return Boolean(text && (text.includes("files/") || text.includes("files%2F") || text.includes("files%2f")));
}

function plainAssetPathsIn(text) {
  const raw = String(text || "");
  if (!hasFileHint(raw)) return EMPTY_SET;
  const out = new Set();
  for (const m of raw.matchAll(PLAIN_FILES_RE)) {
    let val = m[1].split(/[?#]/)[0];
    try { val = decodeURIComponent(val); } catch { continue; }
    val = val.replace(PLAIN_TRAILING_PUNCT, "").replace(/\/+$/, "");
    if (isAllowedAssetPath(val) && path.posix.normalize(val) === val) out.add(val);
  }
  return out;
}

function recordRawLinksInto(stripped, links, raw, fromRel, { altFromRel = "", allowDocsRoot = false, useFromLine = false } = {}) {
  if (!raw.includes("](")) return;
  const consider = rel => { if (rel && isAllowedAssetPath(rel) && !links.has(rel)) stripped.add(rel); };
  for (const link of LINE_STATUS.markdownLinks(raw)) {
    consider(resolveLocalHref(fromRel, link.href, { altFromRel, allowDocsRoot }));
    if (useFromLine) {
      const bare = stripHrefTitle(link.href).split(/[?#]/)[0];
      if (bare && !ANY_SCHEME.test(bare) && !bare.startsWith("/") && !bare.startsWith("~")) {
        consider(L.fromLine(bare));
        try { consider(L.fromLine(decodeURIComponent(bare))); } catch { /* ignore malformed escape */ }
      }
    }
  }
}

function recordStrippedPlainPaths(stripped, links, raw, projected) {
  if (!hasFileHint(raw)) return;
  const rawPlain = plainAssetPathsIn(raw);
  if (!rawPlain.size) return;
  const projPlain = plainAssetPathsIn(projected);
  for (const rel of rawPlain) {
    if (!links.has(rel) && !projPlain.has(rel)) stripped.add(rel);
  }
}

// Extract allowed asset links surviving projectTaskMarkdown (and those present only in stripped parts / fences /
// inline code / non-canonical hrefs that L.fromLine still maps under files/) using the exact same projection sent to Cloud.
function taskAssetLinksOf(localPath, text) {
  const norm = String(localPath || "").replace(/\\/g, "/");
  const raw = Buffer.isBuffer(text) ? text.toString("utf8") : String(text ?? "");
  if (!L.isLinePath(norm) || !raw || (!raw.includes("](") && !hasFileHint(raw))) return EMPTY_TASK_LINKS;
  const normalized = raw.replace(/\r\n?/g, "\n");
  const projected = projectTaskMarkdown(norm, normalized, makeAllAssetAllow(norm), []);
  const projBody = projected ? F.splitFront(projected).body : "";
  const links = assetLinksIn(projBody, norm, { skipFences:true, skipInlineCode:true });
  const stripped = new Set();
  recordRawLinksInto(stripped, links, normalized, norm, { useFromLine:true });
  recordStrippedPlainPaths(stripped, links, normalized, projBody);
  return links.size || stripped.size ? { links, stripped } : EMPTY_TASK_LINKS;
}

// Extract allowed asset links surviving sanitizeStepBody (and those removed as stripped/fenced/inline-code) for a step/result body.
function stepBodyAssetLinksOf(text, { fromRel = "lines/x.md", altFromRel = "", allowDocsRoot = false, isYours = false } = {}) {
  const raw = String(text ?? "");
  if (!raw || (!raw.includes("](") && !hasFileHint(raw))) return EMPTY_STEP_LINKS;
  const projected = sanitizeStepBody(raw, { fromRel, altFromRel, allowDocsRoot, allowed:makeAllAssetAllow(fromRel), roots:[], isYours });
  const links = assetLinksIn(projected, fromRel, { altFromRel, allowDocsRoot, skipFences:true, skipInlineCode:true });
  const stripped = new Set();
  recordRawLinksInto(stripped, links, raw, fromRel, { altFromRel, allowDocsRoot });
  recordStrippedPlainPaths(stripped, links, raw, projected);
  return links.size || stripped.size ? { links, stripped } : EMPTY_STEP_LINKS;
}

// Extract allowed asset links surviving sanitizeStepBody for a Work detail's `## Result` text only (never `## How it was done`).
function workResultLinksFromText(detailRel, resultText, lineRel = "") {
  const norm = String(detailRel || "").replace(/\\/g, "/");
  const raw = String(resultText ?? "");
  if (!norm || !raw || (!raw.includes("](") && !hasFileHint(raw))) return EMPTY_TASK_LINKS;
  const altFromRel = L.isLinePath(lineRel) ? lineRel : "";
  const info = stepBodyAssetLinksOf(raw, { fromRel:norm, altFromRel, allowDocsRoot:true, isYours:false });
  return info.links.size || info.stripped.size ? info : EMPTY_TASK_LINKS;
}

function workResultAssetLinksOf(detailRel, text, lineRel = "") {
  const norm = String(detailRel || "").replace(/\\/g, "/");
  const raw = Buffer.isBuffer(text) ? text.toString("utf8") : String(text ?? "");
  if (!norm || !raw || (!raw.includes("](") && !hasFileHint(raw))) return EMPTY_TASK_LINKS;
  const section = F.sectionText(raw, "Result");
  if (!section) return EMPTY_TASK_LINKS;
  return workResultLinksFromText(norm, F.resultOf(section).text, lineRel);
}

const lineBaseGuardCache = new WeakMap();
const lineGuardCache = new WeakMap();
const NO_TASK_INFO_KEY = Object.freeze({});

function lineBaseGuardOf(line) {
  if (!line || typeof line !== "object") {
    return { bodyShown:EMPTY_SET, resultLinks:EMPTY_SET, rawStripped:EMPTY_SET, orchSteps:EMPTY_SET };
  }
  const hit = lineBaseGuardCache.get(line);
  if (hit) return hit;
  const bodyShown = new Set();
  const rawStripped = new Set();
  const orchSteps = new Set();
  const fromRel = L.isLinePath(line.topicPath) ? line.topicPath : (line.slug ? L.linePath(line.slug) : "lines/x.md");
  const workBase = line.slug ? `works/${line.slug}/work-1.md` : "works/x/work-1.md";
  const recordBody = (text, opts) => {
    const info = stepBodyAssetLinksOf(text, opts);
    for (const rel of info.links) bodyShown.add(rel);
    for (const rel of info.stripped) rawStripped.add(rel);
  };
  recordBody(line.ask?.text, { fromRel, isYours:true });
  for (const a of line.ask?.later || []) recordBody(a?.text, { fromRel, isYours:true });
  for (const s of line.stations || []) {
    if (!s) continue;
    if (s.kind === "orch-review") {
      if (s.id) orchSteps.add(s.id);
      for (const f of [...(s.files || []), ...(s.pictures || []), ...(s.outputs || [])]) {
        if (f?.path && isAllowedAssetPath(f.path)) rawStripped.add(f.path);
        if (f?.source && isAllowedAssetPath(f.source)) rawStripped.add(f.source);
      }
      for (const rel of assetLinksIn(s.text, fromRel, { altFromRel:workBase, allowDocsRoot:true })) rawStripped.add(rel);
      for (const rel of assetLinksIn(s.out, fromRel, { altFromRel:workBase, allowDocsRoot:true })) rawStripped.add(rel);
      continue;
    }
    const isYours = LINE_STATUS.isYours(s);
    recordBody(s.text, { fromRel, altFromRel:isYours ? "" : workBase, allowDocsRoot:!isYours, isYours });
    recordBody(s.out, { fromRel, altFromRel:workBase, allowDocsRoot:true, isYours:false });
  }
  const rawResultText = typeof line.result?.text === "string" ? line.result.text : "";
  const resultInfo = stepBodyAssetLinksOf(rawResultText, { fromRel, altFromRel:workBase, allowDocsRoot:true, isYours:false });
  for (const rel of resultInfo.stripped) rawStripped.add(rel);
  const base = { bodyShown, resultLinks:resultInfo.links, rawStripped, orchSteps };
  lineBaseGuardCache.set(line, base);
  return base;
}

// Build a per-Task guard recording links surviving projection vs. links appearing only in stripped sections/runs.
// When `taskInfo` is supplied, `strict` is true so only positively verified links (and their allowed Canvas companions) pass.
// Memoized on immutable `(line, taskInfo)` pairs; callers must treat the returned object and its Sets as read-only.
function lineAssetGuardOf(line, taskInfo = null, workInfos = null) {
  const hasWorks = Array.isArray(workInfos) && workInfos.length > 0;
  const cacheable = !hasWorks && line && typeof line === "object" && (taskInfo === null || typeof taskInfo === "object");
  let byTask = cacheable ? lineGuardCache.get(line) : null;
  const taskKey = taskInfo || NO_TASK_INFO_KEY;
  if (byTask && byTask.has(taskKey)) return byTask.get(taskKey);

  const base = lineBaseGuardOf(line);
  const strict = Boolean(taskInfo);
  const shown = new Set();
  const rawStripped = new Set(base.rawStripped);
  if (taskInfo) {
    for (const rel of taskInfo.links || []) shown.add(rel);
    for (const rel of taskInfo.stripped || []) rawStripped.add(rel);
  } else {
    for (const rel of base.bodyShown) shown.add(rel);
  }
  for (const rel of base.resultLinks) shown.add(rel);
  if (hasWorks) {
    for (const w of workInfos) {
      if (!w) continue;
      for (const rel of w.links || []) shown.add(rel);
      for (const rel of w.stripped || []) rawStripped.add(rel);
    }
  }
  const stripped = new Set();
  for (const rel of rawStripped) if (!shown.has(rel)) stripped.add(rel);
  const guard = {
    strict,
    shown,
    stripped,
    orchSteps:base.orchSteps,
    resultLinks:base.resultLinks,
    companions:null,
    unreadable:false,
  };
  if (cacheable) {
    if (!byTask) lineGuardCache.set(line, byTask = new WeakMap());
    byTask.set(taskKey, guard);
  }
  return guard;
}

// Copy-on-write merge of a lazily loaded Work result's links/stripped sets into a guard (never mutates cached guards).
function mergeWorkLinksIntoGuard(guard, workInfo) {
  if (!workInfo || (!workInfo.links?.size && !workInfo.stripped?.size)) return guard;
  let shown = guard.shown;
  let stripped = guard.stripped;
  let changed = false;
  for (const rel of workInfo.links || []) {
    if (!shown.has(rel)) {
      if (!changed) { shown = new Set(shown); stripped = new Set(stripped); changed = true; }
      shown.add(rel);
      stripped.delete(rel);
    }
  }
  for (const rel of workInfo.stripped || []) {
    if (!shown.has(rel) && !stripped.has(rel)) {
      if (!changed) { shown = new Set(shown); stripped = new Set(stripped); changed = true; }
      stripped.add(rel);
    }
  }
  return changed ? { ...guard, shown, stripped } : guard;
}

function isStrippedAsset(rel, guard) {
  if (!rel || !guard) return false;
  if (guard.shown && guard.shown.has(rel)) return false;
  const stripped = guard.stripped;
  if (stripped && stripped.size) {
    if (stripped.has(rel)) return true;
    if (CANVAS_EXT.test(rel)) {
      const stem = rel.slice(0, -".penecho.json".length);
      if (stripped.has(`${stem}.png`)) return true;
    } else {
      const stem = canvasStemOf(rel);
      const canvasSrc = stem ? `${stem}.penecho.json` : "";
      if (canvasSrc && stripped.has(canvasSrc) && !(guard.shown && guard.shown.has(canvasSrc))) return true;
    }
  }
  return false;
}

function isCanvasCompanionOfShown(rel, guard) {
  if (!rel || !guard?.shown?.size || isStrippedAsset(rel, guard)) return false;
  if (CANVAS_EXT.test(rel)) {
    const stem = rel.slice(0, -".penecho.json".length);
    if (guard.shown.has(`${stem}.png`)) return true;
    for (const shownRel of guard.shown) {
      if (CANVAS_SOURCE_EXT.test(shownRel) && canvasStemOf(shownRel) === stem) return true;
    }
    return false;
  }
  const stem = canvasStemOf(rel);
  if (!stem) return false;
  return guard.shown.has(`${stem}.penecho.json`);
}

function isLineAssetAllowed(rel, guard) {
  if (!rel || !isAllowedAssetPath(rel)) return false;
  if (!guard) return true;
  if (guard.unreadable) return false;
  if (guard.shown && guard.shown.has(rel)) return true;
  if (guard.strict) {
    if (isStrippedAsset(rel, guard)) return false;
    return Boolean(guard.companions ? guard.companions.has(rel) : isCanvasCompanionOfShown(rel, guard));
  }
  return !isStrippedAsset(rel, guard);
}

const scopeGuards = new WeakMap();
function setScopeGuards(keep, bySlug) {
  if (keep && typeof keep === "object" && bySlug) scopeGuards.set(keep, bySlug);
}
function getScopeGuards(keep) {
  return keep && typeof keep === "object" ? (scopeGuards.get(keep) || null) : null;
}

// Project a local Task Markdown file into deterministic, Cloud-safe bytes.
// Non-Task files (anything other than lines/<slug>.md) are returned unchanged as a Buffer.
function projectTaskBytes(localPath, bytes, keep = null, options = {}) {
  const buf = Buffer.isBuffer(bytes)
    ? bytes
    : typeof bytes === "string"
      ? Buffer.from(bytes, "utf8")
      : Buffer.from(bytes || "");
  const norm = String(localPath || "").replace(/\\/g, "/");
  if (!L.isLinePath(norm)) return buf;

  const allowed = toSet(keep) || new Set();
  const roots = Array.isArray(options?.roots) ? [...new Set(options.roots.filter(r => typeof r === "string" && r.length > 1))].sort((a, b) => b.length - a.length) : [];
  const text = buf.toString("utf8").replace(/\r\n?/g, "\n");
  if (!text) return Buffer.alloc(0);

  return Buffer.from(projectTaskMarkdown(norm, text, allowed, roots), "utf8");
}

module.exports = {
  SYNC_POLICY,
  FRONT_ALLOW,
  EMPTY_TOKENS,
  EMPTY_TASK_LINKS,
  CANVAS_EXT,
  CANVAS_SOURCE_EXT,
  CANVAS_COMPANION_EXT,
  canvasStemOf,
  cachedEntryParse,
  taskForSync,
  deletedIdsOf,
  isSafeRel,
  isAllowedAssetPath,
  resolveLocalHref,
  assetLinksIn,
  taskAssetLinksOf,
  stepBodyAssetLinksOf,
  workResultLinksFromText,
  workResultAssetLinksOf,
  lineAssetGuardOf,
  mergeWorkLinksIntoGuard,
  isStrippedAsset,
  isLineAssetAllowed,
  setScopeGuards,
  getScopeGuards,
  rawCssRefs,
  rawHtmlRefs,
  resolveRefsInRoot,
  cssDepsIn,
  htmlDepsIn,
  localRootsOf,
  scrubPaths,
  sanitizeInlineText,
  sanitizeStepBody,
  projectTaskBytes,
};
