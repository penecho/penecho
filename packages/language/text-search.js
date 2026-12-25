"use strict";
// Shared local text retrieval helpers (text-search.js):
// Powers upgraded project Find (find.js), Ask starting-hints (ask.js), and Project Docs relevance (project-docs.js)
// without adding any new SQLite database or startup folder walk.

const T = require("./helper-text.js");
const L = require("./helper-lexicon.js");

const HAN_STOP = new Set(
  "什么 做到 现在 进度 完成 已经 一下 怎么 情况 还有 没有 目前 关于 这个 那个 我们 你们 是否 如何 进展 一些 东西 功能 项目 部分 哪里 怎样 多少 为什 是不 不是 一个 可以 需要 应该 告诉 看看 帮我 剩下 还要 要做".split(" ")
);
const HAN_GLUE = /[的了吗呢吧么啊呀哪些个是在和与或就也都还把被给让]/;
const FIND_STOP = new Set("a about all also an and any are as at be but by can could did do does for from had has have how i if in is it its me my of on or our should so than that the their them then there these they this to us was we were what when where which who why will with would you your".split(" "));
const ASK_STOP = new Set((
  "a about after again all also an and any are as at be been before being but by can could did do does doing done for from get got had has have how i if in into is it its just "
  + "know left let me more my no not now of on or our out progress project same should show so status still tell than that the their them then there these they this those to up us was "
  + "we were what whats when where which while who why will with work would yet you your feature features part thing things"
).split(" "));

const HAN_RE = /\p{Script=Han}+/gu;
const CJK_ANY_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]+/g;
const WORD_RE = /[\p{L}\p{N}]+/gu;

// Fold text consistently (NFKC + Latin diacritic strip + lowercase + Trad/Shinjitai→Simp + Taiwan/HK regional phrases).
function foldSearchText(text) {
  return T.normalizeForMatch(text);
}

// Build cross-lingual concept expansion lookup once from PRODUCT_TERMS + HELPER_ALIASES.
const CONCEPT_GROUPS = [];
const TERM_TO_GROUPS = new Map();
function registerGroup(rawList) {
  const normList = [...new Set(rawList.map(x => foldSearchText(x)).filter(x => x && x.length >= 2))];
  if (normList.length < 2) return;
  const idx = CONCEPT_GROUPS.length;
  // Store concise canonical English + primary terms for expansion (cap per group to avoid noise explosion).
  const canonical = normList.filter(x => /^[a-z0-9][a-z0-9 -]{1,22}$/.test(x)).slice(0, 4);
  const cjkCanonical = normList.filter(x => T.isCjk(x) && x.length <= 4).slice(0, 2);
  CONCEPT_GROUPS.push({ members:normList, expand:[...new Set([...canonical, ...cjkCanonical])] });
  for (const m of normList) {
    let list = TERM_TO_GROUPS.get(m);
    if (!list) { list = []; TERM_TO_GROUPS.set(m, list); }
    if (!list.includes(idx)) list.push(idx);
  }
}

for (const grp of L.PRODUCT_TERMS || []) registerGroup(grp);
// Also derive compact cross-lingual bridges from curated 8-language helper aliases (first English + CJK/EU anchors).
if (L.HELPER_ALIASES && typeof L.HELPER_ALIASES === "object") {
  for (const [key, aliases] of Object.entries(L.HELPER_ALIASES)) {
    const idWords = key.split(":")[1]?.replace(/-/g, " ") || "";
    const list = [idWords, ...(Array.isArray(aliases) ? aliases.slice(0, 12) : [])];
    registerGroup(list);
  }
}

// Extract rich multilingual retrieval terms (for Ask hints & Docs relevance) with cross-lingual expansion.
function extractRetrievalTerms(query, { maxTerms = 28, expand = true } = {}) {
  const folded = foldSearchText(query);
  const out = new Set();
  if (!folded) return [];

  // Preserve Line ID refs like PE-123
  for (const ref of folded.match(/\b[a-z][a-z0-9]*-\d+\b/g) || []) out.add(ref);

  // Extract CJK runs & meaningful bigrams (Han, Kana, Hangul)
  for (const run of folded.match(HAN_RE) || []) {
    if (run.length === 1 && !HAN_GLUE.test(run)) out.add(run);
    else if (run.length <= 4 && !HAN_STOP.has(run)) out.add(run);
    for (let i = 0; i + 1 < run.length; i++) {
      const two = run.slice(i, i + 2);
      if (!HAN_STOP.has(two) && !HAN_GLUE.test(two)) out.add(two);
    }
  }
  for (const run of folded.match(/[\u3040-\u30ff\uac00-\ud7af]{2,}/g) || []) {
    if (run.length <= 6 && !L.EXEMPLAR_GENERIC_TERMS.has(run)) out.add(run);
    for (let i = 0; i + 1 < run.length && i < 12; i++) {
      const two = run.slice(i, i + 2);
      if (!L.EXEMPLAR_GENERIC_TERMS.has(two)) out.add(two);
    }
  }

  // Extract spaced Unicode words
  for (const word of folded.replace(CJK_ANY_RE, " ").match(WORD_RE) || []) {
    if (word.length > 1 && !ASK_STOP.has(word) && !L.STOP_WORDS.has(word)) out.add(word);
  }

  // Cross-lingual concept expansion (8 languages -> canonical EN + CJK anchors)
  if (expand) {
    const expanded = new Set();
    // 1. Direct token/bigram hits in TERM_TO_GROUPS
    for (const term of out) {
      const gids = TERM_TO_GROUPS.get(term);
      if (!gids) continue;
      for (const gid of gids) {
        for (const e of CONCEPT_GROUPS[gid].expand) expanded.add(e);
      }
    }
    // 2. Multi-word or CJK substring hits directly in folded query (handles phrases like "hoja de calculo" or "侧边栏")
    for (const [member, gids] of TERM_TO_GROUPS) {
      if (member.length < 2) continue;
      if (T.isCjk(member) ? folded.includes(member) : (member.includes(" ") && T.findPhrase(folded, member) >= 0)) {
        for (const gid of gids) {
          for (const e of CONCEPT_GROUPS[gid].expand) expanded.add(e);
        }
      }
    }
    for (const e of expanded) {
      if (out.size >= maxTerms) break;
      out.add(e);
    }
  }

  return [...out].slice(0, maxTerms);
}

// Find query tokenization: keeps full backward compatibility with original `find.js` wordsOf(),
// while folding diacritics/Traditional/regional phrases for matching.
function findQueryWords(query, { maxWords = 8 } = {}) {
  const rawParts = String(query || "")
    .toLowerCase()
    .split(/\s+/)
    .map(w => w.replace(/^["'“‘(（]+|[?？!！.,，。;；:："'”’)）]+$/g, ""))
    .filter(Boolean);
  const all = [...new Set(rawParts)];
  const kept = all.length > 2 ? all.filter(w => !FIND_STOP.has(w)) : all;
  const chosen = (kept.length ? kept : all).slice(0, maxWords);
  return chosen.map(raw => ({ raw, folded:foldSearchText(raw) }));
}

// Short Latin terms (<= 3 chars) require word-boundary matching so "ui" never matches "build".
function termMatcher(term) {
  const t = String(term || "");
  if (/^[a-z0-9]{1,3}$/.test(t)) {
    const re = new RegExp(`(?:^|[^a-z0-9])${T.escapeRegExp(t)}(?:[^a-z0-9]|$)`);
    return text => re.test(text);
  }
  return text => text.includes(t);
}

// Typo recovery for a zero-hit Latin query word (>= 5 chars) against a candidate vocabulary Set/Iterable.
function findClosestTypo(term, vocabulary, { minSim = 0.76 } = {}) {
  const target = foldSearchText(term);
  if (!/^[a-z0-9_-]{5,}$/.test(target) || /^\d+$/.test(target)) return null;
  let best = null;
  let bestSim = 0;
  for (const cand of vocabulary) {
    if (!cand || cand === target || cand.length < 5) continue;
    if (Math.abs(cand.length - target.length) > 2) continue;
    const sim = T.fuzzyTokenSimilarity(target, cand);
    if (sim >= minSim && sim > bestSim) {
      bestSim = sim;
      best = cand;
    }
  }
  return best ? { from:target, to:best, sim:bestSim } : null;
}

module.exports = {
  foldSearchText,
  extractRetrievalTerms,
  findQueryWords,
  termMatcher,
  findClosestTypo,
  CONCEPT_GROUPS,
};
