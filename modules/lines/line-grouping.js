"use strict";
// Silent Line auto-formation, task-to-Line routing, move/undo learning, compact Brief builder,
// and Line lifecycle + autonomous helper relay projection (PenEcho 1.5.2).
// Pure rule-based + file-overlap heuristics: zero model calls, zero popups, reversible with 1-click Undo.
const fs = require("node:fs");
const path = require("node:path");
const { classifyPlaybook, BUILT_IN_PLAYBOOKS, PLAYBOOK_NEXT_STEPS, decisionRuleFor } = require("../skills/playbooks.js");
const T = require("../../packages/language/helper-text.js");
const L = require("../../packages/language/helper-lexicon.js");
const LINE_STATUS = require("../../packages/shared/line-status.js");

const ACTIVE_WINDOW_MS = 30 * 86400000;
const CLUSTER_WINDOW_MS = 14 * 86400000;
const CLUSTER_MIN_TASKS = 3;
const BRIEF_MAX_TOKENS = 600;
const BRIEF_TARGET_TOKENS = 400;

const STOP = new Set([
  "the", "and", "for", "with", "that", "this", "from", "your", "when", "into", "have", "will", "what", "how",
  "make", "work", "check", "write", "add", "fix", "update", "change", "page", "site", "app", "line", "task",
  "please", "pls", "can", "could", "would", "need", "want", "our", "new", "old", "also", "just", "should",
  "我们", "可以", "需要", "一下", "一个", "这个", "那个", "帮我", "请", "修改", "更新",
]);

function tokenize(text) {
  const s = String(text || "").toLowerCase();
  const out = new Set();
  for (const m of s.matchAll(/[a-z0-9][a-z0-9._-]{2,}/g)) {
    if (!STOP.has(m[0])) out.add(m[0]);
  }
  for (const m of s.matchAll(/[\u4e00-\u9fff]{2,4}/g)) {
    if (!STOP.has(m[0])) out.add(m[0]);
  }
  return out;
}

const CJK_RUN_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]{2,}/g;
const UNICODE_WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}._-]{2,}/gu;
const GENERIC_JOIN_TERMS = new Set([
  ...STOP,
  ...(L.EXEMPLAR_GENERIC_TERMS || []),
  ...(L.STOP_WORDS || []),
  "bug", "bugs", "error", "errors", "problem", "problems", "feature", "features", "design", "button",
  "screen", "view", "list", "item", "data", "text", "name", "user", "users", "project", "projects",
]);

const JOIN_UNITS_CACHE = new Map();
const JOIN_UNITS_CACHE_MAX = 2000;

function extractJoinUnits(text) {
  const raw = String(text || "");
  const cached = JOIN_UNITS_CACHE.get(raw);
  if (cached) return cached;
  const folded = T.normalizeForMatch(raw);
  const words = new Set();
  const cjkRuns = [];
  const cjkUnits = new Set();
  if (!folded) {
    const empty = { folded, words, cjkRuns, cjkUnits, allUnits:new Set() };
    return empty;
  }

  for (const m of folded.matchAll(CJK_RUN_RE)) {
    const run = m[0];
    cjkRuns.push(run);
    for (let i = 0; i + 1 < run.length; i++) {
      const bg = run.slice(i, i + 2);
      if (!GENERIC_JOIN_TERMS.has(bg)) cjkUnits.add(bg);
    }
  }

  const stripped = cjkRuns.length ? folded.replace(CJK_RUN_RE, " ") : folded;
  for (const m of stripped.matchAll(UNICODE_WORD_RE)) {
    const w = m[0].replace(/^[._-]+|[._-]+$/g, "");
    if (w.length < 3 || /^\d+$/.test(w)) continue;
    if (!GENERIC_JOIN_TERMS.has(w)) words.add(w);
  }

  const allUnits = cjkUnits.size ? new Set([...words, ...cjkUnits]) : words;
  const result = { folded, words, cjkRuns, cjkUnits, allUnits };
  if (JOIN_UNITS_CACHE.size >= JOIN_UNITS_CACHE_MAX) JOIN_UNITS_CACHE.clear();
  JOIN_UNITS_CACHE.set(raw, result);
  return result;
}

function nonOverlappingUnitScore(data, targetUnits, idfOf) {
  const matched = [];
  let idfSum = 0;
  for (const w of data.words) {
    if (targetUnits.has(w)) {
      matched.push(w);
      idfSum += idfOf(w);
    }
  }
  const seenCjk = new Set();
  for (const run of data.cjkRuns) {
    let i = 0;
    while (i + 1 < run.length) {
      const bg = run.slice(i, i + 2);
      if (!GENERIC_JOIN_TERMS.has(bg) && targetUnits.has(bg) && !seenCjk.has(bg)) {
        seenCjk.add(bg);
        matched.push(bg);
        idfSum += idfOf(bg);
        i += 2;
      } else {
        i += 1;
      }
    }
  }
  return { matched, count:matched.length, idfSum };
}

function totalNonOverlappingIdf(data, idfOf) {
  let sum = 0;
  for (const w of data.words) sum += idfOf(w);
  const seenCjk = new Set();
  for (const run of data.cjkRuns) {
    let i = 0;
    while (i + 1 < run.length) {
      const bg = run.slice(i, i + 2);
      if (!GENERIC_JOIN_TERMS.has(bg) && !seenCjk.has(bg)) {
        seenCjk.add(bg);
        sum += idfOf(bg);
        i += 2;
      } else {
        i += 1;
      }
    }
  }
  return sum;
}

function dotUnit(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function extractMentionedFiles(text) {
  const s = String(text || "")
    .replace(/\b(?:https?|file):\/\/\S+/gi, " ")
    .replace(/\b(?:localhost|127\.0\.0\.1|0\.0\.0\.0):\d+\S*/gi, " ");
  const out = new Set();
  for (const m of s.matchAll(/\b[\w./-]+\.(?:html|htm|css|scss|js|mjs|cjs|ts|tsx|jsx|py|go|rs|json|md|xlsx|csv|pptx|pdf|svg|png)\b/gi)) {
    out.add(m[0].toLowerCase().replace(/^\.\//, ""));
  }
  return [...out];
}

function filePathOf(entry) {
  if (!entry) return "";
  const raw = typeof entry === "string"
    ? entry
    : (typeof entry === "object" ? (entry.path || entry.file || entry.name || "") : "");
  const clean = String(raw || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^(?:\.\.?\/)+/, "")
    .replace(/^\/+/, "")
    .toLowerCase();
  if (!clean || clean === "[object object]" || clean.includes("[object ")) return "";
  // Ignore internal PenEcho metadata paths/docs and generic attachment/drawing/paste filenames when clustering.
  if (/^(?:lines|works|topics|archive|\.history)\//.test(clean)) return "";
  const base = path.basename(clean);
  if (/^(?:understanding|memory|readme|agents|claude|gemini)\.md$/i.test(base)) return "";
  if (/^(?:image|screenshot|clipboard|paste|pasted[-_ ]?text|drawing|sketch|canvas|attachment)(?:[-_ ]?\d+)*\.(?:png|jpe?g|webp|gif|txt|md)$/i.test(base)) return "";
  return clean;
}

function lineFiles(l) {
  const out = new Set();
  for (const f of l.files || []) { const p = filePathOf(f); if (p) out.add(p); }
  for (const s of l.stations || []) {
    for (const f of s.files || []) { const p = filePathOf(f); if (p) out.add(p); }
    for (const o of s.outputs || []) { const p = filePathOf(o); if (p) out.add(p); }
    if (s.text) for (const f of extractMentionedFiles(s.text)) { const p = filePathOf(f); if (p) out.add(p); }
    if (s.out) for (const f of extractMentionedFiles(s.out)) { const p = filePathOf(f); if (p) out.add(p); }
  }
  return out;
}

function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  const mod10 = n % 10;
  return `${n}${mod10 === 1 ? "st" : mod10 === 2 ? "nd" : mod10 === 3 ? "rd" : "th"}`;
}

function estimateTokens(text) {
  const clean = String(text || "").trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(Buffer.byteLength(clean, "utf8") / 4));
}

function createLineGrouping({ directory, classify = null, semanticEncoder = null } = {}) {
  const file = directory ? path.join(directory, "line-grouping.json") : "";
  let data = null;
  const resolveClassify = (text, opts = {}) => (typeof classify === "function" ? classify(text, opts) : classifyPlaybook(text, opts));

  const load = () => {
    if (data) return data;
    let read = null;
    if (file) { try { read = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* Fresh. */ } }
    data = {
      // Learned routing rules per project: { [projectId]: [{ token, lineId, lineTitle, at }] }
      rules:read?.rules && typeof read.rules === "object" ? read.rules : {},
      // User-undone auto-formations to keep apart: { [projectId]: [{ key, ids, at }] }
      keptApart:read?.keptApart && typeof read.keptApart === "object" ? read.keptApart : {},
      // Auto-formed clusters metadata: { [projectId]: { [lineId]: { formedAt, sharedKey, tasks:[{ id, title, file }], undone } } }
      formed:read?.formed && typeof read.formed === "object" ? read.formed : {},
      // Per-task manual placements / why metadata: { [projectId]: { [taskId]: { lineId, lineTitle, whyBadge, whyDetail, manual, at } } }
      placements:read?.placements && typeof read.placements === "object" ? read.placements : {},
    };
    return data;
  };
  const save = () => {
    if (!file) return;
    try {
      fs.mkdirSync(directory, { recursive:true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(load(), null, 2));
      fs.renameSync(tmp, file);
    } catch { /* Kept in memory. */ }
  };

  function recordPlacement(projectId, taskId, info) {
    const d = load();
    (d.placements[projectId] ||= {})[taskId] = { ...info, at:Date.now() };
    save();
  }

  function learnMove(projectId, { taskId, taskTitle = "", files = [], lineId = "", lineTitle = "" } = {}) {
    const d = load();
    const rules = (d.rules[projectId] ||= []);
    const tokens = [...extractMentionedFiles(taskTitle), ...files.map(f => String(f).toLowerCase()), ...tokenize(taskTitle)].slice(0, 6);
    if (lineId) {
      for (const token of tokens) {
        const idx = rules.findIndex(r => r.token === token);
        const entry = { token, lineId, lineTitle, at:Date.now() };
        if (idx >= 0) rules[idx] = entry; else rules.push(entry);
      }
      if (rules.length > 120) rules.splice(0, rules.length - 120);
    }
    if (taskId) {
      recordPlacement(projectId, taskId, {
        lineId:lineId || null,
        lineTitle:lineTitle || "",
        whyBadge:lineId ? "you moved" : "loose",
        whyDetail:lineId
          ? `Moved by you into ${lineTitle || lineId} — PenEcho learned this rule for similar tasks.`
          : "Kept loose at your request — PenEcho will not auto-file this task.",
        manual:true,
      });
    }
    save();
    return { ok:true, learned:lineId ? tokens.length : 0 };
  }

  function undoAutoForm(projectId, lineId) {
    const d = load();
    const entry = d.formed[projectId]?.[lineId];
    if (entry) {
      entry.undone = true;
      const apart = (d.keptApart[projectId] ||= []);
      apart.push({ key:entry.sharedKey || lineId, ids:(entry.tasks || []).map(t => t.id), at:Date.now() });
      if (apart.length > 60) apart.splice(0, apart.length - 60);
      save();
      return { ok:true, undone:true, entry };
    }
    return { ok:true, undone:false };
  }

  function restoreAutoForm(projectId, lineId) {
    const d = load();
    const entry = d.formed[projectId]?.[lineId];
    if (entry) {
      entry.undone = false;
      if (Array.isArray(d.keptApart[projectId])) {
        d.keptApart[projectId] = d.keptApart[projectId].filter(k => k.key !== (entry.sharedKey || lineId));
      }
      save();
      return { ok:true, entry };
    }
    return { ok:false };
  }

  // Live zero-LLM routing prediction for a new task in a project.
  // noJoin: the person turned off joining matching Lines, so the task never lands in an existing one by itself.
  function previewRoute(projectId, text, { lines = [], make = null, files = [], usual = "", now = Date.now(), noJoin = false, classified: classifiedOverride = null } = {}) {
    const classified = classifiedOverride || resolveClassify(text, { make, files, usual, semantic:true });
    const raw = String(text || "").trim();
    if (!raw) {
      return { mode:"new", label:`Forms new Task · ${classified.name}`, whyBadge:"new", whyDetail:"Describe what you want and PenEcho will route it automatically.", playbook:classified };
    }
    const active = noJoin ? [] : (lines || []).filter(l => {
      if (!l || l.archived) return false;
      const t = Number(l.updatedAt) || Number(l.statusAt) || Number(l.lastActivityAt) || 0;
      return l.status === "working" || !t || (now - t) <= ACTIVE_WINDOW_MS;
    });

    const d = load();
    const askTokens = tokenize(raw);
    const askUnits = extractJoinUnits(raw);
    const askFiles = [...extractMentionedFiles(raw), ...(files || []).map(f => String(f?.name || f?.path || f || "").toLowerCase()).filter(Boolean)];
    const learned = d.rules[projectId] || [];

    // 1. Check user-learned rules first (keeps original tokenizer + folded token support).
    for (const rule of [...learned].reverse()) {
      const target = active.find(l => l.id === rule.lineId || l.slug === rule.lineId);
      if (!target) continue;
      const foldedTok = T.normalizeForMatch(rule.token);
      if (askFiles.includes(rule.token) || askTokens.has(rule.token) || (foldedTok && askUnits.allUnits.has(foldedTok))) {
        return {
          mode:"join",
          lineId:target.id,
          lineTitle:target.title || target.id,
          label:`Joins ${target.title || target.id} · learned rule`,
          whyBadge:"learned rule",
          whyDetail:`Matched "${rule.token}" from a previous move you made to ${target.title || target.id}.`,
          playbook:classified,
        };
      }
    }

    // 2. Score active Lines by exact file overlap first (deterministic & authoritative).
    let bestFile = null;
    if (askFiles.length && active.length) {
      for (const l of active) {
        const lFiles = lineFiles(l);
        const fileHits = askFiles.filter(f => lFiles.has(f) || [...lFiles].some(lf => lf.endsWith(`/${f}`) || f.endsWith(`/${lf}`)));
        if (!fileHits.length) continue;
        const fileScore = (fileHits.length / askFiles.length) * 4 + fileHits.length * 2;
        if (fileScore >= 2.2 && (!bestFile || fileScore > bestFile.total)) {
          bestFile = { line:l, total:fileScore, matched:fileHits };
        }
      }
    }
    if (bestFile) {
      const title = bestFile.line.title || bestFile.line.id;
      return {
        mode:"join",
        lineId:bestFile.line.id,
        lineTitle:title,
        label:`Joins ${title} · matched files`,
        whyBadge:"by files",
        whyDetail:`Touches ${bestFile.matched.slice(0, 2).join(", ")}, which belongs to ${title}.`,
        playbook:classified,
      };
    }

    // 3. Strict IDF-weighted multilingual word-overlap join (never joins on 1 word; requires rarity, coverage & margin).
    let alt = null;
    if (active.length && askUnits.allUnits.size > 0) {
      const lineEntries = active.map(l => ({
        line:l,
        titleUnits:extractJoinUnits(l.title || ""),
        units:extractJoinUnits(`${l.title || ""} ${l.summary || ""}`),
      }));
      const df = new Map();
      for (const entry of lineEntries) {
        for (const u of entry.units.allUnits) df.set(u, (df.get(u) || 0) + 1);
      }
      const nActive = active.length;
      const idfOf = u => Math.log(1 + nActive / ((df.get(u) || 0) + 0.5));
      const askIdfTotal = totalNonOverlappingIdf(askUnits, idfOf);

      const candidates = [];
      for (const entry of lineEntries) {
        if (!entry.units.allUnits.size) continue;
        const hit = nonOverlappingUnitScore(askUnits, entry.units.allUnits, idfOf);
        if (!hit.count) continue;
        const titleHit = entry.titleUnits.allUnits.size ? nonOverlappingUnitScore(askUnits, entry.titleUnits.allUnits, idfOf) : { idfSum:0 };
        const titleIdfTotal = entry.titleUnits.allUnits.size ? totalNonOverlappingIdf(entry.titleUnits, idfOf) : 0;
        const lineIdfTotal = totalNonOverlappingIdf(entry.units, idfOf);
        const askCov = askIdfTotal > 0 ? hit.idfSum / askIdfTotal : 0;
        const titleCov = titleIdfTotal > 0 ? titleHit.idfSum / titleIdfTotal : 0;
        const fullLineCov = lineIdfTotal > 0 ? hit.idfSum / lineIdfTotal : 0;
        // Coverage against the Line uses max(titleCov, fullLineCov) so a long summary never dilutes a full title match.
        const lineCov = Math.max(titleCov, fullLineCov);
        const rareHit = nActive < 5 || hit.matched.some(u => (df.get(u) || 0) / nActive <= 0.20);
        const wordScore = hit.idfSum * (0.6 + 0.4 * Math.max(askCov, lineCov));
        candidates.push({
          line:entry.line,
          matched:hit.matched,
          unitHits:hit.count,
          askCov,
          lineCov,
          rareHit,
          wordScore,
        });
      }
      candidates.sort((a, b) => b.wordScore - a.wordScore || b.unitHits - a.unitHits);

      const minUnits = nActive === 1 ? 3 : 2;
      const passesBase = c => Boolean(
        c
        && c.unitHits >= minUnits
        && c.rareHit
        && Math.max(c.askCov, c.lineCov) >= 0.60
        && Math.min(c.askCov, c.lineCov) >= 0.25
      );

      const top = candidates[0] || null;
      const runner = candidates[1] || null;
      const marginOk = !runner || runner.wordScore <= 0 || top.wordScore >= runner.wordScore * 1.35;

      let chosen = null;
      if (top && passesBase(top)) {
        if (marginOk) {
          chosen = top;
        } else {
          // Optional semantic tie-break ONLY when a qualified lexical candidate missed only the 1.35x margin.
          const enc = semanticEncoder;
          const st = enc && typeof enc.status === "function" ? enc.status() : null;
          if (enc && typeof enc.encode === "function" && (!st || (st.available && st.enabled && st.state === "ready"))) {
            try {
              const qVec = enc.encode(askUnits.folded);
              if (qVec) {
                const topN = candidates.slice(0, 3).map(c => {
                  const lVec = enc.encode(`${c.line.title || ""} ${c.line.summary || ""}`);
                  return { c, cos:lVec ? dotUnit(qVec, lVec) : 0 };
                }).sort((a, b) => b.cos - a.cos);
                if (topN[0] && passesBase(topN[0].c) && topN[0].cos >= 0.62 && (!topN[1] || (topN[0].cos - topN[1].cos) >= 0.08)) {
                  chosen = topN[0].c;
                }
              }
            } catch { /* Tie-break is best-effort. */ }
          }
          if (!chosen) {
            alt = { lineId:top.line.id, lineTitle:top.line.title || top.line.id };
          }
        }
      } else if (top && top.unitHits >= 2 && Math.max(top.askCov, top.lineCov) >= 0.50) {
        alt = { lineId:top.line.id, lineTitle:top.line.title || top.line.id };
      }

      if (chosen) {
        const title = chosen.line.title || chosen.line.id;
        return {
          mode:"join",
          lineId:chosen.line.id,
          lineTitle:title,
          label:`Joins ${title} · matched context`,
          whyBadge:"by words",
          whyDetail:`Matches "${title}" (${chosen.matched.slice(0, 3).join(", ")}) so the AI reads its compact Brief automatically.`,
          playbook:classified,
        };
      }
    }

    // 4. No active Task match: Small fix stays loose; larger goal forms a new Task.
    if (!classified.formsLine) {
      return {
        mode:"loose",
        label:"Quick request · Standalone",
        whyBadge:"loose",
        whyDetail:"Small one-off fix stays fast with no extra ceremony. If 3 related quick requests pile up on the same file, PenEcho quietly gathers them into one Task.",
        playbook:classified,
        ...(alt ? { alt } : {}),
      };
    }

    return {
      mode:"new",
      label:`Forms new Task · ${classified.name}`,
      whyBadge:"new Task",
      whyDetail:`Recognized as ${classified.name} — starts a self-driving Task so every step, Brief, and later tweak stays together.`,
      playbook:classified,
      ...(alt ? { alt } : {}),
    };
  }

  // Detect silent Line auto-formation opportunities from 3+ recent loose quick tasks touching the same file/folder.
  function detectAutoFormedClusters(projectId, lines = [], { now = Date.now() } = {}) {
    const d = load();
    const apart = new Set((d.keptApart[projectId] || []).map(x => x.key));
    const placements = d.placements[projectId] || {};
    const formedMap = d.formed[projectId] || {};

    // Loose quick tasks: single-ask lines (<=2 work steps) not explicitly part of a big multi-step Line, recent (14 days).
    const loose = (lines || []).filter(l => {
      if (!l || l.archived || l.orchestratedBy) return false;
      if (placements[l.id]?.manual) return false;
      const t = Number(l.updatedAt) || Number(l.statusAt) || Number(l.lastActivityAt) || 0;
      if (t && (now - t) > CLUSTER_WINDOW_MS) return false;
      const asks = (l.stations || []).filter(s => s.kind === "ask" && !s.challenge).length;
      const works = (l.stations || []).filter(s => s.kind === "work").length;
      return asks <= 1 && works <= 2;
    });

    // Group loose tasks by shared normalized full file path (never bare basename, so distinct per-line folders never collide).
    const byKey = new Map();
    for (const l of loose) {
      const files = [...lineFiles(l)];
      if (!files.length) continue;
      const primary = files[0];
      const key = primary;
      if (!key || key.includes("[object ") || apart.has(key)) continue;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push({ id:l.id, title:l.title || l.id, file:primary, line:l });
    }

    const clusters = [];
    for (const [sharedKey, items] of byKey.entries()) {
      if (items.length < CLUSTER_MIN_TASKS) continue;
      const clusterId = `auto-${sharedKey.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase()}`;
      const existing = formedMap[clusterId];
      if (existing?.undone) continue;
      const stem = path.basename(sharedKey).replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim();
      if (!stem || /^object\b/i.test(stem)) continue;
      const prettyName = stem.replace(/\b\w/g, ch => ch.toUpperCase());
      const briefText = `${prettyName}: gathered from ${items.slice(0, 6).map(x => x.title).join("; ")} touching ${sharedKey}.`;
      const cluster = {
        id:clusterId,
        title:prettyName,
        sharedKey,
        formedAt:existing?.formedAt || now,
        tasks:items.slice(0, 6).map(x => ({ id:x.id, title:x.title, file:x.file })),
        briefTokens:Math.min(BRIEF_MAX_TOKENS, estimateTokens(briefText)),
        reason:`When a ${ordinal(items.length)} standalone request touched ${sharedKey}, PenEcho quietly gathered them into one Task so future edits remember every change automatically.`,
      };
      (d.formed[projectId] ||= {})[clusterId] = { ...cluster, undone:false };
      clusters.push(cluster);
    }
    if (clusters.length) save();
    return clusters;
  }

  const VERIFY_FENCE_RE = /^\s*(```+|~~~+)/;
  const NOT_CHECKED_LINE_RE = /^\s*(?:(?:[-*•+]|\d+[.)])\s+|>\s*)*(?:[*_]{1,2})?\s*not checked(?:\s+(?:live|here|yet|by the agent))?\s*(?:[*_]{1,2})?\s*:\s*(?:[*_]{1,2})?\s*(.*)$/i;
  const NOT_CHECKED_HEAD_RE = /^\s*#{1,6}\s*(?:[*_]{1,2})?\s*not checked(?:\s+(?:live|here|yet|by the agent))?\s*(?:[*_]{1,2})?\s*:?\s*$/i;
  const VERIFY_BULLET_RE = /^\s*(?:[-*•+]|\d+[.)])\s+(.+)$/;
  const BRIEF_STOP_HEADING_RE = /^\s*#{1,6}\s+(?:verification|checks?|brief|assumed|how it was done|files?|left|not checked)\b/i;
  const BRIEF_SKIP_LINE_RE = /^\s*(?:(?:[-*•+]\s+)?(?:[✓✔✗✘]|\[[x ]\])|(?:[-*•+]\s+)?(?:[*_]{1,2})?(?:not checked|done when|assumed|where|challenge|verdict)\b)/i;
  const TEST_ONLY_SENTENCE_RE = /^(?:all\s+)?\d+(?:\s*(?:\/|of)\s*\d+)?\s+(?:existing\s+|new\s+|targeted\s+|unit\s+|automated\s+)?tests?\s+(?:pass(?:ed|ing)?|added|run|verified)\b.*$/i;
  const EXPLICIT_NOW_LINE_RE = /^\s*(?:(?:[-*•+]\s+)|>\s*)?(?:[*_]{1,2})?now(?:[*_]{1,2})?\s*:\s*(?:[*_]{1,2})?(.+)$/i;
  const BUILD_ASK_RE = /\b(?:implement|implementation|build|code|coding|create|feature|system|workflow)\b|实现|构建/i;
  const PLAN_DESIGN_ASK_RE = /\b(?:plan|plans|planning|spec|roadmap|design|mock-?up|wireframe|prototype)\b|方案|计划|设计|原型/i;

  const BRIEF_STOP_WORDS = new Set([
    "the", "and", "for", "are", "but", "not", "you", "all", "can", "had", "her", "was", "one", "our", "out",
    "has", "have", "been", "that", "this", "with", "from", "your", "into", "onto", "also", "then", "than",
    "now", "still", "just", "only", "both", "each", "some", "more", "most", "very", "here", "there", "when",
  ]);

  function clipClean(text, max = 240) {
    const s = String(text || "").replace(/\s+/g, " ").trim();
    if (!s || s.length <= max) return s;
    const cut = s.slice(0, max);
    const sp = cut.lastIndexOf(" ");
    let out = "";
    if (sp > 0) {
      out = cut.slice(0, sp);
    } else if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(cut) && !/[\/\\]/.test(cut)) {
      out = cut;
    } else {
      return "";
    }
    const openParen = out.lastIndexOf("(");
    if (openParen >= 0 && out.indexOf(")", openParen) === -1) out = out.slice(0, openParen);
    const openBrack = out.lastIndexOf("[");
    if (openBrack >= 0 && out.indexOf("]", openBrack) === -1) out = out.slice(0, openBrack);
    return out.replace(/[,;:—–(\[-]+$/, "").trim();
  }

  function briefSentenceTokens(s) {
    return String(s || "")
      .toLowerCase()
      .split(/\s+/)
      .map(w => w.replace(/^[^a-z0-9/\u4e00-\u9fff]+|[^a-z0-9\u4e00-\u9fff]+$/gi, ""))
      .filter(w => w.length >= 3 && !BRIEF_STOP_WORDS.has(w));
  }

  function isSimilarSentence(a, b) {
    const la = String(a || "").toLowerCase().replace(/\s+/g, " ").trim();
    const lb = String(b || "").toLowerCase().replace(/\s+/g, " ").trim();
    if (!la || !lb) return false;
    if (la === lb || la.includes(lb) || lb.includes(la)) return true;
    const ta = new Set(briefSentenceTokens(la));
    const tb = new Set(briefSentenceTokens(lb));
    const minSize = Math.min(ta.size, tb.size);
    if (minSize < 3) return false;
    let shared = 0;
    for (const w of ta) if (tb.has(w)) shared++;
    return shared >= 3 && (shared / minSize) >= 0.55;
  }

  function stripInlineMd(raw) {
    return String(raw || "")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[`*]+/g, "")
      .replace(/(^|[^\w])(_+)([^\s_\n](?:[^\n]*?[^\s_\n])?)\2(?=$|[^\w])/g, "$1$3");
  }

  function cleanVerificationText(raw) {
    return stripInlineMd(raw)
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^\s*[-*•:]\s*/, "")
      .replace(/[.;:]+$/, "")
      .trim();
  }

  function trimNonVerificationTail(text) {
    return String(text || "").replace(/\.\s+(?:Note(?:\s+also|\s+that)?\b|Please\b|Remember\b|When committing\b)[\s\S]*$/i, "");
  }

  function extractNotCheckedEntries(text) {
    const out = [], seen = new Set();
    const pushValue = raw => {
      const trimmed = trimNonVerificationTail(cleanVerificationText(raw));
      if (!trimmed) return;
      for (const part of trimmed.split(/\s*(?:;|\|)\s*/)) {
        const clean = clipClean(cleanVerificationText(part).replace(/^(?:and|or)\s+/i, ""), 260);
        if (!clean || clean.length < 4 || /^(?:none|nothing|n\/a|no gaps?)\b/i.test(clean)) continue;
        const k = clean.toLowerCase();
        if (seen.has(k) || out.some(prev => isSimilarSentence(prev, clean))) continue;
        seen.add(k);
        out.push(clean);
      }
    };
    const lines = String(text || "").split(/\r?\n/);
    let fence = null, inComment = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (inComment) { if (line.includes("-->")) inComment = false; continue; }
      if (/^\s*<!--/.test(line)) { if (!line.includes("-->")) inComment = true; continue; }
      const fm = VERIFY_FENCE_RE.exec(line);
      if (fm) {
        if (!fence) fence = { ch:fm[1][0], len:fm[1].length };
        else if (fm[1][0] === fence.ch && fm[1].length >= fence.len) fence = null;
        continue;
      }
      if (fence) continue;

      const lm = NOT_CHECKED_LINE_RE.exec(line);
      if (lm) {
        const rest = lm[1].trim();
        if (rest) { pushValue(rest); continue; }
        let started = false;
        for (let j = i + 1; j < lines.length; j++) {
          if (!lines[j].trim()) { if (started) break; continue; }
          const bm = VERIFY_BULLET_RE.exec(lines[j]);
          if (!bm) break;
          started = true;
          pushValue(bm[1]);
          i = j;
        }
        continue;
      }
      if (NOT_CHECKED_HEAD_RE.test(line)) {
        let started = false;
        for (let j = i + 1; j < lines.length; j++) {
          if (!lines[j].trim()) { if (started) break; continue; }
          if (/^\s*#/.test(lines[j])) break;
          const bm = VERIFY_BULLET_RE.exec(lines[j]);
          if (bm) { started = true; pushValue(bm[1]); i = j; continue; }
          if (!started) { pushValue(lines[j]); i = j; }
          break;
        }
      }
    }
    return out;
  }

  function extractExplicitNow(text) {
    const lines = String(text || "").split(/\r?\n/);
    let fence = null, inComment = false;
    for (const line of lines) {
      if (inComment) { if (line.includes("-->")) inComment = false; continue; }
      if (/^\s*<!--/.test(line)) { if (!line.includes("-->")) inComment = true; continue; }
      const fm = VERIFY_FENCE_RE.exec(line);
      if (fm) {
        if (!fence) fence = { ch:fm[1][0], len:fm[1].length };
        else if (fm[1][0] === fence.ch && fm[1].length >= fence.len) fence = null;
        continue;
      }
      if (fence) continue;
      const m = EXPLICIT_NOW_LINE_RE.exec(line);
      if (m) {
        const cleaned = clipClean(cleanVerificationText(m[1]), 340);
        if (cleaned) return cleaned;
      }
    }
    return "";
  }

  function extractBriefSentences(text) {
    const lines = String(text || "").split(/\r?\n/);
    const kept = [];
    let fence = null, inComment = false;
    for (const line of lines) {
      if (inComment) { if (line.includes("-->")) inComment = false; continue; }
      if (/^\s*<!--/.test(line)) { if (!line.includes("-->")) inComment = true; continue; }
      const fm = VERIFY_FENCE_RE.exec(line);
      if (fm) {
        if (!fence) fence = { ch:fm[1][0], len:fm[1].length };
        else if (fm[1][0] === fence.ch && fm[1].length >= fence.len) fence = null;
        continue;
      }
      if (fence) continue;
      if (BRIEF_STOP_HEADING_RE.test(line)) break;
      if (/^\s*#{1,6}\s+/.test(line)) continue;
      if (BRIEF_SKIP_LINE_RE.test(line)) continue;
      const t = stripInlineMd(line.replace(/^\s*(?:[-*•+>]|\d+[.)])\s+/, ""))
        .replace(/\s+/g, " ")
        .trim();
      if (t) kept.push(t);
    }
    const joined = kept.join(" ").replace(/\s+/g, " ").trim();
    if (!joined) return [];
    const rawSentences = joined.split(/(?<=[.!?。！？])\s+/).map(s => s.trim()).filter(Boolean);
    const informative = rawSentences.filter(s => !TEST_ONLY_SENTENCE_RE.test(s));
    return informative.length ? informative : rawSentences;
  }

  function briefExcerpt(text, max = 220) {
    const sentences = extractBriefSentences(text);
    if (!sentences.length) return "";
    let out = "";
    for (const s of sentences) {
      const next = out ? `${out} ${s}` : s;
      if (next.length <= max) { out = next; continue; }
      if (!out) out = clipClean(s, max);
      break;
    }
    return out;
  }

  function endSentence(s) {
    const t = String(s || "").trim();
    if (!t) return "";
    return /[.!?。！？…]$/.test(t) ? t : `${t}.`;
  }

  function buildBriefNow(l, stations, works, { isWorking = false, asksCount = 0 } = {}) {
    const doneWorks = works.filter(w => w.state === "done" && !w.off && w.challenge?.role !== "brief" && (w.summary || w.fullOut || w.out));
    const textOf = w => String(w?.summary || w?.fullOut || w?.out || "");
    const latest = doneWorks.at(-1);
    if (latest) {
      const explicit = extractExplicitNow(latest.fullOut || latest.out || "");
      if (explicit) return endSentence(explicit);
    }
    if (!doneWorks.length) {
      const fallback = String(l.summary || (isWorking ? "Running on Autopilot…" : (works.length || asksCount ? "Ready for your review." : "Ready to start."))).replace(/\s+/g, " ").trim();
      return clipClean(fallback, 240);
    }
    const askTextBefore = w => {
      const idx = stations.indexOf(w);
      for (let i = idx - 1; i >= 0; i--) {
        if (stations[i].kind === "ask" && !stations[i].challenge) return String(stations[i].text || "");
      }
      return "";
    };
    const nonChallenge = doneWorks.filter(w => !w.challenge);
    const latestFix = latest?.challenge?.role === "feedback" ? latest : null;
    const latestMain = latestFix
      ? (doneWorks.find(w => w.id && w.id === latestFix.challenge?.work) || nonChallenge.at(-1) || null)
      : latest;
    const baseWork = nonChallenge.find(w => w.diff && (w.diff.add || w.diff.del || w.diff.files))
      || nonChallenge.find(w => {
        const ask = askTextBefore(w);
        return BUILD_ASK_RE.test(ask) && !PLAN_DESIGN_ASK_RE.test(ask);
      })
      || (latestMain && nonChallenge.length >= 2 && briefExcerpt(textOf(latestMain), 140).length < 110
        ? nonChallenge[nonChallenge.indexOf(latestMain) - 1] || null
        : null);

    const chosen = [];
    for (const w of [baseWork, latestMain, latestFix]) {
      if (w && !chosen.includes(w)) chosen.push(w);
    }
    const MAX_NOW = 380;
    const parts = [];
    let usedLen = 0;
    for (let i = 0; i < chosen.length; i++) {
      const sentences = extractBriefSentences(textOf(chosen[i]));
      if (!sentences.length) continue;
      const leftAfter = chosen.length - 1 - i;
      const fairCap = leftAfter > 0
        ? Math.max(120, Math.min(200, MAX_NOW - usedLen - leftAfter * 95))
        : (MAX_NOW - usedLen);
      let addedForWork = 0;
      let workLen = 0;
      for (const rawS of sentences) {
        const s = endSentence(rawS);
        if (!s) continue;
        if (parts.some(prev => isSimilarSentence(prev, s))) continue;
        const sep = parts.length ? 1 : 0;
        const fitsTotal = usedLen + sep + s.length <= MAX_NOW;
        const fitsFair = addedForWork === 0
          ? (usedLen + sep + s.length <= MAX_NOW - leftAfter * 60)
          : (workLen + 1 + s.length <= fairCap && fitsTotal);
        if (fitsTotal && fitsFair) {
          parts.push(s);
          usedLen += sep + s.length;
          workLen += (addedForWork ? 1 : 0) + s.length;
          addedForWork++;
          continue;
        }
        if (!parts.length) {
          const clipped = clipClean(rawS, MAX_NOW);
          if (clipped) {
            const ended = endSentence(clipped);
            parts.push(ended);
            usedLen += ended.length;
            addedForWork++;
          }
          break;
        }
        break;
      }
    }
    return parts.join(" ") || clipClean(String(l.summary || "Ready for your review."), 240);
  }

  // Project a real Line into the 1.5.2 Lifecycle Strip + Autonomous Helper Relay + Compact Brief (~<=600 tokens).
  // The Line page counts its steps and helper handoffs itself from the Works (lineStepsModel in apps/web/lines/line/), so they agree
  // with its To review count; it reads only brief and autoFormed from here.
  function projectLineLifecycle(l, { challengers = [], skills = [] } = {}) {
    if (!l) return null;
    const stations = Array.isArray(l.stations) ? l.stations : [];
    const firstAsk = stations.find(s => s.kind === "ask" && !s.challenge);
    const askText = firstAsk?.text || l.title || "";
    const classified = resolveClassify(askText, { make:firstAsk?.make, semantic:false });
    const isWorking = l.status === "working";
    const isWaiting = l.status === "waiting";
    const isDone = l.status === "done" || l.status === "ready";

    const asks = stations.filter(s => s.kind === "ask" && !s.challenge);
    const challengeAsks = stations.filter(s => s.kind === "ask" && s.challenge?.role === "brief");
    const works = stations.filter(s => s.kind === "work" || s.kind === "review");

    // Derive stages directly from the classified built-in playbook across all 9 playbooks.
    const pbDef = BUILT_IN_PLAYBOOKS.find(p => p.id === classified.id);
    const pbStages = pbDef
      ? pbDef.stages
          .filter(st => !(classified.id === "feature" && st.id === "design" && !classified.touchesUi))
          .map(st => ({ id:st.id, name:st.name, ...(st.optional ? { optional:true } : {}) }))
      : [{ id:"do", name:"Work" }, { id:"check", name:"Ready" }];

    const doneWorks = works.filter(w => w.state === "done").length;
    const activeWork = works.find(w => w.state === "active");
    const stages = pbStages.map((st, idx) => {
      if (st.id === "left") return { ...st, state:"left", sub:"Optional" };
      if (isDone) return { ...st, state:"done", sub:idx === pbStages.length - 1 || (pbStages[pbStages.length - 1]?.id === "left" && idx === pbStages.length - 2) ? (challengeAsks.length ? "Verified" : "Done") : "Done" };
      if (isWorking) {
        const activeIdx = Math.min(pbStages.filter(x => !x.optional).length - 1, Math.max(0, doneWorks));
        if (idx < activeIdx) return { ...st, state:"done", sub:"Done" };
        if (idx === activeIdx) return { ...st, state:"run", sub:activeWork?.challenge?.role === "brief" ? "Checking" : "Running" };
        return { ...st, state:"left", sub:"Next" };
      }
      if (isWaiting && idx === Math.min(pbStages.length - 1, doneWorks)) return { ...st, state:"ask", sub:"1 question" };
      return { ...st, state:idx < doneWorks ? "done" : "left", sub:idx < doneWorks ? "Done" : "Queued" };
    });

    // Build Autonomous Helper Relay from real steps (Skills + Challengers + Self-fix feedback works).
    const relay = [];
    for (let i = 0; i < stations.length; i++) {
      const s = stations[i];
      if (s.kind === "ask" && !s.challenge && (s.skills?.length || s.challengers?.length)) {
        const nextWork = stations.slice(i + 1).find(x => x.kind === "work" && !x.challenge);
        const briefChl = stations.slice(i + 1).find(x => x.kind === "work" && x.challenge?.role === "brief" && (!nextWork?.id || !x.challenge.work || x.challenge.work === nextWork.id));
        const fixWork = stations.slice(i + 1).find(x => x.kind === "work" && x.challenge?.role === "feedback" && (!nextWork?.id || !x.challenge.work || x.challenge.work === nextWork.id));
        const verdict = briefChl?.challenge?.verdict || "";
        const foundFix = Boolean(fixWork || (verdict && !/^nothing|^not applicable/i.test(verdict)));
        const chips = [
          ...(s.skills || []).map(t => ({ t, c:"is-skill" })),
          ...(s.challengers || []).map(t => ({ t:foundFix ? `${t} · Caught` : `${t} · Clear`, c:foundFix ? "is-second" : "is-fixed" })),
          ...(fixWork ? [{ t:"Self-fixed", c:"is-fixed" }] : []),
        ];
        const summaryLine = String(fixWork?.summary || briefChl?.summary || nextWork?.summary || nextWork?.out || "").replace(/\s+/g, " ").trim().slice(0, 220);
        const relayNotChecked = [
          ...extractNotCheckedEntries(fixWork?.fullOut || fixWork?.out || ""),
          ...extractNotCheckedEntries(briefChl?.fullOut || briefChl?.out || ""),
          ...extractNotCheckedEntries(nextWork?.fullOut || nextWork?.out || ""),
        ];
        relay.push({
          id:briefChl?.id || nextWork?.id || s.id,
          stepId:stages[Math.min(relay.length, stages.length - 1)]?.id || "build",
          step:relay.length === 0 ? (classified.id === "slides" ? "Outline" : "Build & Check") : "Changes",
          time:nextWork?.when || s.when || "",
          who:briefChl?.agent || nextWork?.agent || l.agent || "claude",
          title:fixWork
            ? `${(s.challengers || ["Challenger"]).join(", ")} caught issues & builder self-fixed`
            : briefChl
              ? `${(s.challengers || ["Challenger"]).join(", ")} verified ${String(nextWork?.label || "the Run").replace(/^Work(?=$|\s+\d+$)/, "Run")} (${verdict || "checked"})`
              : `Guided by ${(s.skills || []).join(", ")}`,
          desc:summaryLine || "Ran automatically with configured helpers.",
          chips,
          proof:{
            guidedBy:(s.skills || []).length ? s.skills.join(" + ") : "Task Brief & project conventions",
            checkedBy:(s.challengers || []).length ? `${s.challengers.join(", ")}${briefChl?.savedAgent ? ` (${briefChl.savedAgent})` : ""}` : "No Challenger ran on this step",
            caught:foundFix ? String(briefChl?.summary || briefChl?.fullOut || briefChl?.out || verdict || "Issue flagged for self-fix.").slice(0, 320) : "Nothing blocking found.",
            fixed:fixWork ? String(fixWork.summary || fixWork.fullOut || fixWork.out || "Applied fix and verified.").slice(0, 320) : (foundFix ? "Self-fixing in progress." : "Passed cleanly."),
            notChecked:relayNotChecked[0] || "External live devices beyond automated checks.",
          },
        });
      }
    }

    // Build compact structured Brief (target <=400 tokens, hard cap <=600 tokens).
    const files = [...lineFiles(l)].slice(0, 6);
    const docPath = files.find(f => /\.md$/i.test(f)) || l.topicPath || "";
    const askWhenBefore = workStation => {
      const idx = stations.indexOf(workStation);
      for (let i = idx - 1; i >= 0; i--) {
        if (stations[i].kind === "ask" && !stations[i].challenge && stations[i].when) return stations[i].when;
      }
      return workStation.when || workStation.label || "Done";
    };
    // Recorded user decisions only (accepted deliverable choices & declines), never generic Work summaries.
    const decisions = [];
    for (const w of works) {
      if (w.state !== "done" || w.off || w.challenge?.role === "brief") continue;
      if (w.chosenOutput || (Array.isArray(w.chosenOutputs) && w.chosenOutputs.length)) {
        const title = w.chosenOutputTitle || path.basename(String(w.chosenOutput || w.chosenOutputs[0] || ""));
        const extraCount = Array.isArray(w.chosenOutputs) && w.chosenOutputs.length > 1 ? ` (+${w.chosenOutputs.length - 1})` : "";
        decisions.push({
          kind:"chosen",
          when:w.ratedAt || askWhenBefore(w),
          what:`Chose “${title}”${extraCount}`,
          workId:w.id || "",
          path:w.chosenOutput || w.chosenOutputs?.[0] || "",
        });
      } else if (w.declined) {
        const n = Array.isArray(w.declinedOutputs) ? w.declinedOutputs.length : 0;
        const note = w.declinedNote ? ` — ${w.declinedNote}` : "";
        decisions.push({
          kind:"declined",
          when:w.declinedAt || askWhenBefore(w),
          what:`${n > 1 ? `Declined all ${n} options` : "None chosen"}${note}`,
          workId:w.id || "",
        });
      }
    }
    const recentDecisions = decisions.slice(-6);

    // Keep "Not checked:" caveats and open checklist tasks as quiet footnotes — never as LEFT "Start" to-dos.
    const leftItems = [];
    if (isWaiting) leftItems.push({ title:"Waiting for your answer", sub:"One question only you can decide", kind:"answer" });
    const notCheckedFootnotes = [];
    const openTaskFootnotes = [];
    const seenOpenTask = new Set();
    for (const w of [...works].reverse()) {
      if (w.state !== "done" || w.off) continue;
      const raw = String(w.fullOut || w.out || w.summary || "");
      for (const entry of extractNotCheckedEntries(raw)) {
        const clean = clipClean(cleanVerificationText(entry).replace(/^(?:and|or)\s+/i, ""), 260);
        if (!clean || clean.length < 4) continue;
        if (notCheckedFootnotes.some(prev => prev.text.toLowerCase() === clean.toLowerCase() || isSimilarSentence(prev.text, clean))) continue;
        if (notCheckedFootnotes.length < 12) {
          notCheckedFootnotes.push({ text:clean, workId:w.id || "", workLabel:String(w.label || "Run").replace(/^Work(?=$|\s+\d+$)/, "Run") });
        }
      }
      for (const task of Array.isArray(w.tasks) ? w.tasks : []) {
        if (!task || task.state !== "open" || !task.text) continue;
        const clean = clipClean(cleanVerificationText(task.text), 260);
        if (!clean || clean.length < 4) continue;
        const k = clean.toLowerCase();
        if (seenOpenTask.has(k) || openTaskFootnotes.length >= 12) continue;
        seenOpenTask.add(k);
        openTaskFootnotes.push({ text:clean, workId:w.id || "", workLabel:String(w.label || "Run").replace(/^Work(?=$|\s+\d+$)/, "Run") });
      }
    }
    const skillNameById = new Map((skills || []).map(x => [x.id, x.name]));
    const chlNameById = new Map((challengers || []).map(x => [x.id, x.name]));
    const stageHelpers = {
      idea:{ line:"Pick a direction before anything is made.", skills:["Ask only what only you know", "Follow what is there", "Pick a direction"], opinions:["Devil's advocate"] },
      plan:{ line:"Agree what \"done\" means, then the steps.", skills:["Done-when list", "Plan an implementation", "Outline first"], opinions:["Plan review", "Simpler way"] },
      design:{ line:"Design screens and every state before building.", skills:["Design a web page", "Design every state"], opinions:["Screen walkthrough", "UI design", "Accessibility check"] },
      build:{ line:"Build with tests and clear verification.", skills:["Tests with every change", "Follow what is there", "Prove it before done"], opinions:["Code correctness", "Security check", "Acceptance review"] },
      changes:{ line:"Small, safe changes later, without breaking what works.", skills:["Debug a problem", "Small safe change"], opinions:["Upgrade compatibility", "Regression review"] },
      check:{ line:"Try the real thing before you are asked to look.", skills:["Test a web app", "Prove it before done"], opinions:["Acceptance review", "Screen walkthrough"] },
      left:{ line:"Only genuine decisions stay in sight.", skills:["Ask only what only you know", "Write the brief"], opinions:["Acceptance review"] },
    };
    const byStage = new Map();
    for (const st of Array.isArray(classified.stages) ? classified.stages : []) {
      const sk = (st.skills || []).map(id => skillNameById.get(id)).filter(Boolean);
      const op = (st.challengers || []).map(id => chlNameById.get(id)).filter(Boolean);
      if (sk.length || op.length) byStage.set(st.id, { skills:sk, opinions:op });
    }
    for (const [id, entry] of byStage.entries()) {
      stageHelpers[id] = {
        line:stageHelpers[id]?.line || "Helpers that step in automatically for this step.",
        skills:entry.skills.length ? entry.skills.slice(0, 3) : (stageHelpers[id]?.skills || []),
        opinions:entry.opinions.length ? entry.opinions.slice(0, 3) : (stageHelpers[id]?.opinions || []),
      };
    }
    const briefObj = {
      docPath,
      asked:`“${String(askText).replace(/\s+/g, " ").trim().slice(0, 200)}”`,
      now:buildBriefNow(l, stations, works, { isWorking, asksCount:asks.length }),
      decisions:recentDecisions,
      where:files.map(f => ({ k:path.extname(f).replace(/^\./, "").toUpperCase() || "File", v:f })),
      left:leftItems,
      footnotes:{ notChecked:notCheckedFootnotes, openTasks:openTaskFootnotes },
      stageHelpers,
      helpersSummary:relay.length ? `${relay.length} helper handoff${relay.length === 1 ? "" : "s"} · ${relay.filter(r => r.chips.some(c => c.c === "is-second")).length} self-fixed` : "Ready for Autopilot helpers",
    };
    // Keep UI chrome (left, footnotes, needs/next) out of briefSerialized so the AI Brief token count stays unchanged.
    let briefSerialized = [briefObj.asked, briefObj.now, ...briefObj.decisions.map(x => x.what), ...briefObj.where.map(x => x.v)].join("\n");
    while (estimateTokens(briefSerialized) > BRIEF_MAX_TOKENS && briefObj.decisions.length > 1) {
      briefObj.decisions.shift();
      briefSerialized = [briefObj.asked, briefObj.now, ...briefObj.decisions.map(x => x.what), ...briefObj.where.map(x => x.v)].join("\n");
    }
    briefObj.tokens = Math.min(BRIEF_MAX_TOKENS, estimateTokens(briefSerialized));

    return {
      playbook:classified,
      stages,
      nextSteps:PLAYBOOK_NEXT_STEPS[classified.id] || PLAYBOOK_NEXT_STEPS.general,
      decisionRules:decisionRuleFor(classified.id),
      relay,
      brief:briefObj,
      autoFormed:Boolean(load().formed[l.projectId]?.[l.id] && !load().formed[l.projectId][l.id].undone),
    };
  }

  // Calm Home overview summary: Ready for you, Running on Autopilot, weekly tally, auto-formed clusters, and recent tasks with placement reasons.
  function projectAutopilotSummary(projectId, lines = [], { now = Date.now() } = {}) {
    const active = (lines || []).filter(l => l && !l.archived);
    const weekAgo = now - 7 * 86400000;
    const placements = load().placements[projectId] || {};

    const ready = [];
    const running = [];
    const waiting = [];
    let finishedWeek = 0, autoFixedWeek = 0, askedWeek = 0;

    for (const l of active) {
      const stations = l.stations || [];
      const works = stations.filter(s => s.kind === "work");
      const chlFeedbacks = works.filter(w => w.challenge?.role === "feedback");
      const updated = Number(l.updatedAt) || Number(l.statusAt) || Number(l.lastActivityAt) || 0;
      const inWeek = !updated || updated >= weekAgo;

      // A sub-Line the Orchestrator runs is its to answer and review: under way, never Ready for you, and its questions
      // always go through the parent Orchestrator rather than asking the user directly on the sub-Line (PE-1779, PE-1829).
      const orch = LINE_STATUS.orchOwned(l), orchAnswers = LINE_STATUS.orchAnswers(l);
      if (l.status === "working" || orchAnswers) {
        const cur = works.findLast(w => w.state === "active") || works.at(-1);
        running.push({
          id:l.id, title:l.title || l.id, agent:cur?.agent || l.agent || "claude",
          sub:orchAnswers ? "Waiting on parent Task" : cur?.challenge?.role === "brief" ? "Challenger checking…" : cur?.challenge?.role === "feedback" ? "Self-fixing Challenger findings…" : (cur?.summary || "Running on Autopilot"),
        });
      } else if (orch) {
        if ((l.status === "done" || l.status === "ready") && inWeek) { finishedWeek++; autoFixedWeek += chlFeedbacks.length; }
      } else if (l.status === "waiting" || l.questions > 0) {
        if (inWeek) askedWeek++;
        waiting.push({
          id:l.id, title:l.title || l.id,
          question:l.questionText || l.summary || "Needs your decision to finish.",
        });
      } else if (l.status === "done" || l.status === "ready") {
        if (inWeek) {
          finishedWeek++;
          autoFixedWeek += chlFeedbacks.length;
        }
        ready.push({
          id:l.id, title:l.title || l.id,
          sub:chlFeedbacks.length
            ? `${chlFeedbacks.length} issue${chlFeedbacks.length === 1 ? "" : "s"} caught & self-fixed · 0 stops`
            : (l.summary || "Verified and ready"),
          updatedAt:updated,
        });
      }
    }

    ready.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const clusters = detectAutoFormedClusters(projectId, active, { now });

    const recentTasks = active
      .slice()
      .sort((a, b) => (Number(b.updatedAt || b.statusAt || 0)) - (Number(a.updatedAt || a.statusAt || 0)))
      .slice(0, 8)
      .map(l => {
        const placed = placements[l.id];
        const firstAsk = (l.stations || []).find(s => s.kind === "ask" && !s.challenge);
        const cls = resolveClassify(firstAsk?.text || l.title || "", { make:firstAsk?.make, semantic:false });
        const isLoose = placed ? !placed.lineId : (!cls.formsLine && (l.stations || []).filter(s => s.kind === "ask" && !s.challenge).length <= 1);
        return {
          id:l.id,
          title:l.title || l.id,
          sub:l.summary || (l.status === "working" ? "Running on Autopilot" : l.status === "waiting" ? (LINE_STATUS.orchOwned(l) ? "Waiting on parent Task" : "Waiting for your answer") : "Finished"),
          who:l.agent || "claude",
          updatedAt:Number(l.updatedAt) || Number(l.statusAt) || Number(l.lastActivityAt) || 0,
          lineId:placed ? placed.lineId : (isLoose ? null : l.id),
          lineTitle:placed ? placed.lineTitle : (isLoose ? "" : (l.title || l.id)),
          whyBadge:placed?.whyBadge || (isLoose ? "loose" : "in Task"),
          whyDetail:placed?.whyDetail || (isLoose
            ? "Small standalone fix with no extra ceremony yet. Click to file into an existing Task."
            : `Grouped in "${l.title || l.id}" (${cls.name}). Future related edits will follow here.`),
          state:l.status === "waiting" ? "ask" : l.status === "working" ? "run" : "done",
          stateLabel:l.status === "waiting" ? "1 question" : l.status === "working" ? "Running" : "Ready",
        };
      });

    return {
      ready:ready.slice(0, 5),
      running:running.slice(0, 5),
      waiting:waiting.slice(0, 3),
      weekly:{ finishedAutonomously:finishedWeek, autoFixed:autoFixedWeek, askedYou:askedWeek },
      clusters,
      recentTasks,
    };
  }

  return {
    previewRoute,
    detectAutoFormedClusters,
    projectLineLifecycle,
    projectAutopilotSummary,
    learnMove,
    recordPlacement,
    undoAutoForm,
    restoreAutoForm,
    estimateTokens,
    BRIEF_TARGET_TOKENS,
    BRIEF_MAX_TOKENS,
  };
}

module.exports = { createLineGrouping, estimateTokens, tokenize, extractMentionedFiles, BRIEF_TARGET_TOKENS, BRIEF_MAX_TOKENS };
