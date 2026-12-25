"use strict";
// Project docs (PE-1619): what the person knows about a project, as plain Markdown in the docs folder's docs/ (and runbooks/,
// which some projects already keep). Agents are told the folder and its file names in one line and read a doc when their task
// touches it; a doc the person pins goes into every prompt whole, up to a budget.
//
// Two small files in the docs folder's .penecho, which is never watched, listed or synced:
//   docs.json      what the person chose  { "v":1, "prompt":["docs/ui-rules.md"], "keep":["<memory line key>"] }
//   doc-refs.json  what agents read, by day, kept 30 days
//                  { "v":1, "since":"2026-12-04", "days":{ "2026-12-04":{ "MEMORY.md":2, "docs/deploy.md":1 } },
//                    "lines":{ "2026-12-04":{ "<key>":1 } }, "seen":{ "<key>":"2026-12-04" }, "works":{ "<line>/<work>":"2026-12-04" } }
// Counting costs no tokens: reads come from the Work's own activity (Read rows, and commands that name a doc in the docs
// folder), and the MEMORY.md lines a Work used from the one comment its reply may end with (memory.js citedLines).
const fs = require("node:fs");
const path = require("node:path");
const Memory = require("./memory.js");
const TS = require("../../packages/language/text-search.js");
const { writeAtomic } = require("./store.js");

const FOLDER = "docs", DOC_DIRS = [["docs", 2], ["runbooks", 1]], MOST = 200, TITLE_BYTES = 2048, HEADING_BYTES = 4096;
const headingCache = new Map();
const KEEP_DAYS = 30, DAY_MS = 86400000, WORKS_MOST = 4000;
// About 3,000 tokens of pinned docs at most in a prompt; a doc that does not fit is named for the agent to read instead.
const PROMPT_CHARS = 12000, PROMPT_TOKENS = 3000, NAMES_SHOWN = 10;
// Claude Code reads CLAUDE.md; Codex, OpenCode, Pi and omp read AGENTS.md; Antigravity reads GEMINI.md, each by itself.
const RULE_READERS = { "AGENTS.md":["codex", "opencode", "pi", "omp"], "CLAUDE.md":["claude"], "GEMINI.md":["antigravity"] };

const tokensOf = chars => Math.ceil((Number(chars) || 0) / 4);
const dayOf = at => new Date(at).toISOString().slice(0, 10);
const toolFile = (docs, name) => path.join(docs, Memory.TOOL_DIR, name);
const readJson = file => { try { const data = JSON.parse(fs.readFileSync(file, "utf8")); return data && typeof data === "object" && !Array.isArray(data) ? data : {}; } catch { return {}; } };
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive:true });
  writeAtomic(file, `${JSON.stringify(data)}\n`);
}
// Only Markdown under docs/ or runbooks/, never above the docs folder or inside a hidden folder.
const isDocPath = rel => {
  const p = String(rel || "").replace(/\\/g, "/");
  return /\.md$/i.test(p) && !p.split("/").some(part => !part || part === "." || part === ".." || part.startsWith(".")) && DOC_DIRS.some(([dir, depth]) => p.startsWith(`${dir}/`) && p.split("/").length <= depth + 1);
};

function titleOf(file, name) {
  try {
    const fd = fs.openSync(file, "r"), buf = Buffer.alloc(TITLE_BYTES);
    try { const n = fs.readSync(fd, buf, 0, TITLE_BYTES, 0); return (buf.toString("utf8", 0, n).match(/^#\s+(.+?)\s*#*\s*$/m) || [])[1] || name.replace(/\.md$/i, ""); } finally { fs.closeSync(fd); }
  } catch { return name.replace(/\.md$/i, ""); }
}
// Every project doc, newest first within its folder: { path, name, title, size, mtime }.
function listDocs(docs, { titles = false } = {}) {
  const out = [];
  const walk = (rel, depth) => {
    let entries;
    try { entries = fs.readdirSync(path.join(docs, rel), { withFileTypes:true }); } catch { return; }
    for (const e of entries) {
      if (out.length >= MOST || e.name.startsWith(".")) continue;
      const child = `${rel}/${e.name}`;
      if (e.isDirectory() && depth > 1) walk(child, depth - 1);
      else if (e.isFile() && /\.md$/i.test(e.name)) {
        try {
          const stat = fs.statSync(path.join(docs, child));
          out.push({ path:child, name:e.name, size:stat.size, mtime:stat.mtimeMs, ...(titles ? { title:titleOf(path.join(docs, child), e.name) } : {}) });
        } catch { /* Gone while listed. */ }
      }
    }
  };
  if (docs) for (const [dir, depth] of DOC_DIRS) walk(dir, depth);
  return out.sort((a, b) => a.path.split("/")[0].localeCompare(b.path.split("/")[0]) || b.mtime - a.mtime);
}

// ---------- What the person chose ----------
function settings(docs) {
  const data = docs ? readJson(toolFile(docs, Memory.DOCS_FILE)) : {};
  const list = (value, ok) => [...new Set((Array.isArray(value) ? value : []).filter(v => typeof v === "string" && ok(v)))];
  return { prompt:list(data.prompt, isDocPath).slice(0, 50), keep:list(data.keep, v => /^[a-f0-9]{12}$/.test(v)).slice(0, 200) };
}
function saveSettings(docs, next) { writeJson(toolFile(docs, Memory.DOCS_FILE), { v:1, prompt:next.prompt, keep:next.keep }); }
function setPrompt(docs, rel, on) {
  const p = String(rel || "").replace(/\\/g, "/");
  if (!isDocPath(p)) throw Object.assign(new Error("Only a doc in docs/ or runbooks/ can go in every prompt."), { code:"BAD_PATH", status:400 });
  if (on && !fs.existsSync(path.join(docs, p))) throw Object.assign(new Error("That doc is not there any more."), { code:"NOT_FOUND", status:404 });
  const now = settings(docs), prompt = now.prompt.filter(x => x !== p);
  if (on) prompt.push(p);
  saveSettings(docs, { ...now, prompt });
  return prompt;
}
function setKeep(docs, key, on) {
  if (!/^[a-f0-9]{12}$/.test(String(key || ""))) throw Object.assign(new Error("That is not a line of MEMORY.md."), { code:"BAD_KEY", status:400 });
  const now = settings(docs), keep = now.keep.filter(x => x !== key);
  if (on) keep.push(key);
  saveSettings(docs, { ...now, keep });
  return keep;
}
// A new doc's file name from its title: docs/deploy-to-cloud.md, then -2, -3 while one is there.
function newDocPath(docs, title) {
  const base = String(title || "").normalize("NFKC").toLowerCase().replace(/\.md$/i, "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "doc";
  for (let n = 1; n < 100; n++) {
    const rel = `${FOLDER}/${base}${n > 1 ? `-${n}` : ""}.md`;
    if (!fs.existsSync(path.join(docs, rel))) return rel;
  }
  return `${FOLDER}/${base}-${Date.now()}.md`;
}

// ---------- What goes in the prompt ----------
// The pinned docs that still exist, whole, until the budget is used; the rest are named for the agent to read first.
function promptDocs(docs, chosen = settings(docs).prompt) {
  const whole = [], named = [];
  let chars = 0;
  for (const rel of chosen) {
    let text;
    try { text = fs.readFileSync(path.join(docs, rel), "utf8").replace(/^﻿/, "").trim(); } catch { continue; }
    if (chars + text.length <= PROMPT_CHARS) { whole.push({ path:rel, text, tokens:tokensOf(text.length) }); chars += text.length; }
    else named.push({ path:rel, tokens:tokensOf(text.length) });
  }
  return { docs:whole, named, tokens:tokensOf(chars) };
}
function promptBlock(docs, pinned = promptDocs(docs)) {
  if (!pinned.docs.length && !pinned.named.length) return "";
  return [
    `Project docs the person keeps in every prompt (in ${docs}):`,
    ...pinned.docs.map(d => `<doc path="${d.path}">\n${d.text}\n</doc>`),
    ...(pinned.named.length ? [`Also read before you start: ${pinned.named.map(d => d.path).join(", ")}.`] : []),
  ].join("\n\n");
}
function docHeadingsFolded(docs, entry) {
  const full = path.join(docs, entry.path);
  const key = full;
  const cached = headingCache.get(key);
  if (cached && cached.mtime === entry.mtime && cached.size === entry.size) return cached.value;
  let text = "";
  try {
    const fd = fs.openSync(full, "r");
    const buf = Buffer.alloc(HEADING_BYTES);
    try {
      const n = fs.readSync(fd, buf, 0, HEADING_BYTES, 0);
      text = buf.toString("utf8", 0, n);
    } finally { fs.closeSync(fd); }
  } catch { text = ""; }
  const headings = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^#{1,3}\s+(.+?)\s*#*\s*$/);
    if (m) headings.push(m[1]);
    if (headings.length >= 12) break;
  }
  const stem = entry.path.replace(/\.md$/i, "").replace(/[/._-]+/g, " ");
  const value = {
    nameFolded:TS.foldSearchText(stem),
    headingsFolded:TS.foldSearchText(headings.join(" ")),
  };
  if (headingCache.size > 600) headingCache.clear();
  headingCache.set(key, { mtime:entry.mtime, size:entry.size, value });
  return value;
}

// Score unpinned project docs against an Ask using lazy mtime-cached headings + filename stems.
function rankRelevantDocs(docs, unpinned, ask) {
  const terms = TS.extractRetrievalTerms(ask, { maxTerms:20, expand:true });
  if (!terms.length || !unpinned.length) return { scores:new Map(), top:[] };
  const tests = terms.map(TS.termMatcher);
  const meta = unpinned.map(d => ({ d, ...docHeadingsFolded(docs, d) }));
  const n = meta.length;
  const df = tests.map(test => meta.filter(m => test(m.nameFolded) || test(m.headingsFolded)).length);
  const scores = new Map();
  const strong = [];
  for (const m of meta) {
    let score = 0;
    let distinctHits = 0;
    let rareHits = 0;
    for (let i = 0; i < tests.length; i++) {
      if (!df[i]) continue;
      const inName = tests[i](m.nameFolded);
      const inHead = !inName && tests[i](m.headingsFolded);
      if (!inName && !inHead) continue;
      distinctHits++;
      const isRare = n <= 3 ? true : (df[i] / n <= 0.40);
      if (isRare) rareHits++;
      const idf = Math.log(1 + n / df[i]);
      score += idf * (inName ? 2.5 : 1.2);
    }
    scores.set(m.d.path, score);
    if (distinctHits >= 2 && rareHits >= 1 && score >= 1.5) {
      strong.push({ path:m.d.path, score, distinctHits });
    }
  }
  strong.sort((a, b) => b.score - a.score || b.distinctHits - a.distinctHits);
  return { scores, top:strong.slice(0, 2) };
}

// One line in every prompt: where project docs are and what they are called, so an agent reads one when its task touches it
// and saves a doc the person asks for there. Paths are the docs folder's, which the prompt names just before (whereThingsAre).
// Pinned docs are in the prompt already, so they are not named again.
// When `ask` is supplied and `relevantDocs !== false`, unpinned names are ordered by relevance so matches survive the 10-name cap,
// and a separate "Likely relevant" sentence is appended AFTER the stable base line so prompt caching holds.
function docsLine(docs, list = listDocs(docs), pinned = settings(docs).prompt, { ask = "", relevantDocs = true } = {}) {
  const shown = new Set(pinned), groups = [];
  const unpinned = list.filter(d => !shown.has(d.path));
  const useRel = Boolean(relevantDocs !== false && ask && String(ask).trim() && docs && unpinned.length);
  const rel = useRel ? rankRelevantDocs(docs, unpinned, ask) : { scores:new Map(), top:[] };

  for (const [folder] of DOC_DIRS) {
    const items = unpinned.filter(d => d.path.startsWith(`${folder}/`));
    if (!items.length) continue;
    const ordered = useRel
      ? items
          .map((d, idx) => ({ d, idx, s:rel.scores.get(d.path) || 0 }))
          .sort((a, b) => b.s - a.s || a.idx - b.idx)
          .map(x => x.d)
      : items;
    const names = ordered.map(d => d.path.slice(folder.length + 1));
    const more = names.length - NAMES_SHOWN;
    groups.push(`${folder}/ (${names.slice(0, NAMES_SHOWN).join(", ")}${more > 0 ? ` and ${more} more` : ""})`);
  }
  if (!groups.length) return `A project doc the person asks for (a runbook, guide or notes) goes in the docs folder's ${FOLDER}/ as <name>.md, where agents look for project knowledge.`;
  const base = `Project docs, the person's notes on this project, are in the docs folder's ${groups.join(" and ")}: read one when your task touches its subject. A doc the person asks for goes in ${FOLDER}/ there as <name>.md.`;
  if (!rel.top.length) return base;
  return `${base} Likely relevant for this task: ${rel.top.map(x => x.path).join(", ")}.`;
}

// ---------- What agents read ----------
const escapeRe = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function normSlashPath(p) {
  const s = String(p || "").replace(/\\/g, "/");
  const drive = s.match(/^([a-zA-Z]:)(\/.*)?$/);
  if (drive) {
    const rest = path.posix.normalize(drive[2] || "/");
    return drive[1] + (rest.length > 1 ? rest.replace(/\/+$/, "") : rest);
  }
  if (s.startsWith("/")) {
    const norm = path.posix.normalize(s);
    return norm.length > 1 ? norm.replace(/\/+$/, "") : norm;
  }
  return path.posix.normalize(s);
}
const isAbsSlash = p => /^(?:\/|[a-zA-Z]:\/)/.test(p);
function resolveDir(base, arg) {
  const s = String(arg || "").replace(/\\/g, "/");
  if (!s) return "";
  if (isAbsSlash(s)) return normSlashPath(s);
  if (!base) return "";
  return normSlashPath(`${base}/${s}`);
}
function parseShellSegments(cmd) {
  const out = [];
  let cur = "", quote = "";
  const flush = (pipedOut = false) => {
    const text = cur.trim();
    cur = "";
    if (text) out.push({ type:"cmd", text, pipedOut });
  };
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote === "'") {
      if (ch === "'") quote = "";
      cur += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && cmd[i + 1] === '"') { cur += '\\"'; i++; continue; }
      if (ch === '"') quote = "";
      cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; cur += ch; continue; }
    if (ch === "\\" && i + 1 < cmd.length && /[\s"'();&|<>]/.test(cmd[i + 1])) {
      cur += ch + cmd[i + 1];
      i++;
      continue;
    }
    if ((ch === "&" && cmd[i + 1] === "&") || (ch === "|" && cmd[i + 1] === "|")) {
      flush(false);
      i++;
      continue;
    }
    if (ch === ";" || ch === "\n") { flush(false); continue; }
    if (ch === "|") { flush(true); continue; }
    if (ch === "(") { flush(false); out.push({ type:"push-sub" }); continue; }
    if (ch === ")") { flush(false); out.push({ type:"pop-sub" }); continue; }
    cur += ch;
  }
  flush(false);
  return out;
}
function tokenizeShellWords(seg) {
  const words = [];
  let cur = "", inWord = false, quote = "", hadSingle = false, hadOther = false;
  const push = () => {
    if (!inWord) return;
    words.push({ value:cur, singleQuoted:hadSingle && !hadOther });
    cur = ""; inWord = false; hadSingle = false; hadOther = false;
  };
  for (let i = 0; i < seg.length; i++) {
    const ch = seg[i];
    if (quote === "'") {
      if (ch === "'") { quote = ""; continue; }
      cur += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && seg[i + 1] === '"') { cur += '"'; i++; continue; }
      if (ch === '"') { quote = ""; continue; }
      cur += ch;
      continue;
    }
    if (/\s/.test(ch)) { push(); continue; }
    inWord = true;
    if (ch === "'") { quote = "'"; hadSingle = true; continue; }
    if (ch === '"') { quote = '"'; hadOther = true; continue; }
    if (ch === "\\" && i + 1 < seg.length && /[\s"'();&|<>]/.test(seg[i + 1])) {
      hadOther = true;
      cur += seg[i + 1];
      i++;
      continue;
    }
    hadOther = true;
    cur += ch;
  }
  push();
  return words;
}
function applyDirChange(words, state) {
  let idx = 0;
  while (idx < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[idx].value)) idx++;
  const cmd = words[idx]?.value?.toLowerCase() || "";
  if (!["cd", "chdir", "pushd", "popd", "set-location", "sl"].includes(cmd)) return false;
  if (cmd === "popd") {
    if (state.dirStack.length) {
      state.prevCwd = state.cwd;
      state.cwd = state.dirStack.pop();
    } else {
      state.prevCwd = state.cwd;
      state.cwd = "";
    }
    return true;
  }
  let target = null;
  for (let i = idx + 1; i < words.length; i++) {
    const w = words[i].value;
    if (w === "--") { target = words[i + 1] || null; break; }
    if (/^(?:-[LPe@]+|\/[dD]|-(?:Path|LiteralPath))$/i.test(w)) continue;
    target = words[i];
    break;
  }
  if (cmd === "pushd") state.dirStack.push(state.cwd);
  if (!target || !target.value || target.value.startsWith("~") || (!target.singleQuoted && /[$`*]/.test(target.value))) {
    state.prevCwd = state.cwd;
    state.cwd = "";
  } else if (target.value === "-") {
    const prev = state.prevCwd;
    state.prevCwd = state.cwd;
    state.cwd = prev;
  } else {
    state.prevCwd = state.cwd;
    state.cwd = resolveDir(state.cwd, target.value);
  }
  return true;
}
// The docs a Work's activity shows it read: a Read of the file, or a command naming it, by its full path or, in a command
// run in the docs folder (or after an explicit cd into it), by its relative path there. A file elsewhere with the same
// name (another MEMORY.md or docs/other.md in another working directory) is not this one.
function readsOf(rows, docs, known, { workdir = "", writes = null } = {}) {
  const found = new Set(), root = path.resolve(docs), rootSlash = normSlashPath(root);
  const initialCwd = workdir ? normSlashPath(path.resolve(workdir)) : "";
  const rel = file => { const r = path.relative(root, path.resolve(workdir || root, file)).replace(/\\/g, "/"); return r && !r.startsWith("..") && !path.isAbsolute(r) ? r : ""; };
  const relFromFull = full => {
    if (!full) return "";
    if (rootSlash === "/") return full.startsWith("/") ? full.slice(1) : "";
    return full.startsWith(`${rootSlash}/`) ? full.slice(rootSlash.length + 1) : "";
  };
  const absMemShowRe = new RegExp(`(?:^|[\\s"'=(&])${escapeRe(rootSlash)}/\\.penecho/memory(?:\\.cmd)?['"]?\\s+show\\b`);
  const relMemShowRe = /(?:^|[\s"'=(&])(?:\.\/)?\.penecho\/memory(?:\.cmd)?['"]?\s+show\b/;
  const docMatchers = new Map();
  for (const doc of known) {
    const fullSlash = normSlashPath(path.join(root, doc));
    docMatchers.set(doc, {
      abs:new RegExp(`(?:^|[\\s"'=(<])${escapeRe(fullSlash)}(?=$|[\\s"'):;|&>])`),
      rel:new RegExp(`(?:^|[\\s"'=(<])(?:\\./)?${escapeRe(doc)}(?=$|[\\s"'):;|&>])`),
    });
  }
  let writer = false;
  const scanCommand = (commandText, state) => {
    const subStack = [];
    for (const seg of parseShellSegments(commandText)) {
      if (seg.type === "push-sub") {
        subStack.push({ cwd:state.cwd, prevCwd:state.prevCwd, dirStack:[...state.dirStack] });
        continue;
      }
      if (seg.type === "pop-sub") {
        const saved = subStack.pop();
        if (saved) { state.cwd = saved.cwd; state.prevCwd = saved.prevCwd; state.dirStack = saved.dirStack; }
        continue;
      }
      const words = tokenizeShellWords(seg.text);
      if (!words.length) continue;
      // Unwrap inline shell invocations such as `sh -c 'cd /project && cat docs/guide.md'` or `bash -l -c '...'`.
      if (/^(?:(?:\/\S+\/)?(?:ba|z|da|a)?sh)$/i.test(words[0].value)) {
        let cIdx = -1;
        for (let i = 1; i < words.length; i++) {
          if (!words[i].value.startsWith("-")) break;
          if (/^-[a-z]*c$/i.test(words[i].value)) { cIdx = i; break; }
        }
        if (cIdx > 0 && words[cIdx + 1]) {
          scanCommand(words[cIdx + 1].value, { cwd:state.cwd, prevCwd:state.prevCwd, dirStack:[...state.dirStack] });
          continue;
        }
      }
      if (!seg.pipedOut && applyDirChange(words, state)) continue;
      if (seg.pipedOut && applyDirChange(words, { cwd:state.cwd, prevCwd:state.prevCwd, dirStack:[...state.dirStack] })) continue;
      const segSlash = seg.text.replace(/\\/g, "/");
      const inRoot = Boolean(state.cwd && state.cwd === rootSlash);
      const subDir = !inRoot && state.cwd ? relFromFull(state.cwd) : "";
      if (writes) {
        const i = /^(?:(?:.*\/)?(?:ba|z|da|a)?sh|&)$/i.test(words[0].value) ? 1 : 0;
        const helper = resolveDir(state.cwd, words[i]?.value);
        if ((helper === `${rootSlash}/.penecho/memory` || helper === `${rootSlash}/.penecho/memory.cmd`)
            && /^(add|replace|apply)$/i.test(words[i + 1]?.value)) writer = true;
      }
      // The memory command's show lists every line: a read of MEMORY.md all the same.
      if (known.has("MEMORY.md") && (absMemShowRe.test(segSlash) || (inRoot && relMemShowRe.test(segSlash)))) {
        found.add("MEMORY.md");
      }
      for (const [doc, match] of docMatchers) {
        if (found.has(doc)) continue;
        if (match.abs.test(segSlash)) { found.add(doc); continue; }
        if (inRoot && match.rel.test(segSlash)) { found.add(doc); continue; }
        if (subDir && doc.startsWith(`${subDir}/`)) {
          const subDoc = doc.slice(subDir.length + 1);
          if (new RegExp(`(?:^|[\\s"'=(<])(?:\\./)?${escapeRe(subDoc)}(?=$|[\\s"'):;|&>])`).test(segSlash)) found.add(doc);
        }
      }
      if (segSlash.includes("..")) {
        for (const w of words) {
          const val = w.value.replace(/\\/g, "/");
          if (!val.includes("..")) continue;
          const r = relFromFull(resolveDir(state.cwd, val));
          if (r && known.has(r)) found.add(r);
        }
      }
    }
  };
  for (const row of Array.isArray(rows) ? rows : []) {
    const target = String(row?.target || "");
    if (!target) continue;
    if (row.verb === "Read") {
      const r = rel(target);
      if (known.has(r)) found.add(r);
      continue;
    }
    if (row.verb !== "Ran") continue;
    writer = false;
    scanCommand(target, { cwd:initialCwd, prevCwd:"", dirStack:[] });
    if (writer && row.state === "done" && !row.truncated) {
      const output = String(row.output || "").replace(/\r\n?/g, "\n");
      if (!/^MEMORY\.md has \d+ of \d+ lines\.$/m.test(output)) continue;
      for (const [, added, old, updated] of output.matchAll(/^Added to (?:Decisions|Facts): (.+)$|^Replaced: (.+)\n +with: (.+)$/gm)) {
        if (added || updated !== old) writes.set(added || updated, added ? "added" : "updated");
      }
    }
  }
  return [...found];
}
const prune = (book, from) => { for (const day of Object.keys(book)) if (day < from) delete book[day]; };
// Counts one Work once, however often its end is saved again. Returns what it counted plus per-Run recall records.
function recordWork(docs, { work, rows = [], used = "", workdir = "", now = Date.now() } = {}) {
  if (!docs || !work) return { read:[], cited:[], memoryUsed:[], docRecords:[] };
  const listed = listDocs(docs, { titles:true }), titleByPath = new Map(listed.map(d => [d.path, d.title]));
  const writes = new Map();
  const known = new Set(["MEMORY.md", ...listed.map(d => d.path)]), read = readsOf(rows, docs, known, { workdir, writes });
  let memory = null, cited = [];
  if (writes.size || used || read.includes("MEMORY.md")) {
    try { memory = Memory.parse(fs.readFileSync(path.join(docs, "MEMORY.md"), "utf8")); } catch { memory = null; }
  }
  // Only attach confirmed writes still present at completion. Saving is not a read or citation.
  const memorySaved = [];
  if (memory?.found && writes.size) for (const section of Memory.SECTIONS) {
    memory.sections[section].forEach((text, i) => {
      if (!writes.has(text) || memorySaved.length >= 12) return;
      memorySaved.push({ action:writes.get(text), key:Memory.lineKey(text), text, section, line:memory.lineNumbers[section][i], ...Memory.parseEntryMeta(text) });
      writes.delete(text);
    });
  }
  if (memory?.found && used) cited = Memory.citedLines(memory, used);
  // A Work that names lines it used read the file, even where its app does not report how.
  if (cited.length && !read.includes("MEMORY.md")) read.push("MEMORY.md");
  const memoryUsed = cited.map(c => ({
    key:c.key,
    ...(c.id ? { id:c.id } : {}),
    ...(c.date ? { date:c.date } : {}),
    ...(c.line ? { line:c.line } : {}),
    section:c.section,
    tag:c.tag,
    text:c.text,
  }));
  const docRecords = read
    .filter(rel => isDocPath(rel))
    .map(rel => ({ path:rel, title:titleByPath.get(rel) || titleOf(path.join(docs, rel), path.basename(rel)) }));
  if (!read.length) return { read, cited:[], memoryUsed:[], memorySaved, docRecords:[] };
  const file = toolFile(docs, Memory.REFS_FILE), refs = readJson(file), today = dayOf(now), from = dayOf(now - (KEEP_DAYS - 1) * DAY_MS);
  const book = name => (refs[name] && typeof refs[name] === "object" && !Array.isArray(refs[name]) ? refs[name] : (refs[name] = {}));
  const works = book("works");
  if (works[work]) return { read, cited:cited.map(c => c.key), memoryUsed, memorySaved, docRecords, again:true };
  works[work] = today;
  const days = book("days"), lines = book("lines"), seen = book("seen");
  for (const doc of read) (days[today] ||= {})[doc] = (Number(days[today][doc]) || 0) + 1;
  for (const c of cited) (lines[today] ||= {})[c.key] = (Number(lines[today][c.key]) || 0) + 1;
  if (memory?.found && read.includes("MEMORY.md")) {
    const present = new Set(Memory.SECTIONS.flatMap(s => memory.sections[s].map(Memory.lineKey)));
    for (const key of present) seen[key] ||= today;
    for (const key of Object.keys(seen)) if (!present.has(key)) delete seen[key];
  }
  prune(days, from); prune(lines, from);
  for (const [key, day] of Object.entries(works)) if (day < from) delete works[key];
  const left = Object.keys(works);
  for (const key of left.slice(0, Math.max(0, left.length - WORKS_MOST))) delete works[key];
  refs.v = 1;
  refs.since ||= today;
  try { writeJson(file, refs); } catch { return { read, cited:cited.map(c => c.key), memoryUsed, memorySaved, docRecords }; }
  return { read, cited:cited.map(c => c.key), memoryUsed, memorySaved, docRecords };
}
function counts(refs, now = Date.now()) {
  const from7 = dayOf(now - 6 * DAY_MS), from30 = dayOf(now - (KEEP_DAYS - 1) * DAY_MS), days = refs.days && typeof refs.days === "object" ? refs.days : {};
  return rel => Object.entries(days).reduce((n, [day, c]) => {
    const k = Number(c?.[rel]) || 0;
    return { d7:n.d7 + (day >= from7 ? k : 0), d30:n.d30 + (day >= from30 ? k : 0) };
  }, { d7:0, d30:0 });
}

// ---------- The Docs page ----------
// What the page shows: MEMORY.md's lines with their counts, every project doc with its count and whether it is in every prompt,
// and what the prompt holds. Rule files in the code folder come from the service, which knows the folder.
function overview(docs, { memory = true, rules = [], instructions = "", now = Date.now() } = {}) {
  const chosen = settings(docs), refs = readJson(toolFile(docs, Memory.REFS_FILE)), count = counts(refs, now), list = listDocs(docs, { titles:true });
  let mem = null;
  if (memory) {
    let text = null;
    try { text = fs.readFileSync(path.join(docs, "MEMORY.md"), "utf8"); } catch { /* No file yet. */ }
    const m = text == null ? null : Memory.parse(text);
    if (m?.found) {
      const use = Memory.lineUse(m, refs, chosen.keep, now);
      mem = {
        path:"MEMORY.md", max:Memory.MAX_LINES, ...count("MEMORY.md"),
        lines:Memory.SECTIONS.flatMap(s => m.sections[s].map((line, i) => ({ section:s, tag:`${s[0]}${i + 1}`, text:line, ...use.get(Memory.lineKey(line)) }))),
      };
    } else if (text != null) mem = { path:"MEMORY.md", max:Memory.MAX_LINES, ...count("MEMORY.md"), lines:[] };
  }
  const pinned = promptDocs(docs, chosen.prompt), own = String(instructions || "").trim();
  return {
    folder:FOLDER,
    since:typeof refs.since === "string" ? refs.since : "",
    memory:mem,
    docs:list.map(d => ({ ...d, tokens:tokensOf(d.size), inPrompt:chosen.prompt.includes(d.path), ...count(d.path) })),
    rules:rules.map(r => ({ ...r, agents:RULE_READERS[r.name] || [] })),
    prompt:{
      docs:pinned.docs.map(({ path:p, tokens }) => ({ path:p, tokens })), named:pinned.named, tokens:pinned.tokens, most:PROMPT_TOKENS,
      ...(own ? { instructions:tokensOf(own.length) } : {}),
    },
  };
}

module.exports = {
  FOLDER, DOC_DIRS, PROMPT_CHARS, PROMPT_TOKENS, RULE_READERS,
  isDocPath, titleOf, listDocs, settings, setPrompt, setKeep, newDocPath, promptDocs, promptBlock, docsLine, readsOf, recordWork, overview,
};
