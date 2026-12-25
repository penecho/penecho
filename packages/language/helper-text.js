"use strict";
// Query preparation, normalization, script folding, CJK bigrams, substance gate,
// 8-language clause-scoped negation detection, and fuzzy typo similarity for local helper matching.

const {
  TRAD_TO_SIMP,
  REGIONAL_PHRASES,
  PURE_GREETINGS,
  POLITENESS_LEAD_RE,
  POLITENESS_CJK_LEAD_RE,
  POLITENESS_TRAIL_RE,
  POLITENESS_CJK_TRAIL_RE,
  STOP_WORDS,
} = require("./helper-lexicon.js");

const SLICE_MAX = 1200;

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
const CJK_NON_HANGUL_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;
const UNSPACED_SEA_RE = /[\u0e00-\u0e7f\u0e80-\u0eff\u1780-\u17ff\u1000-\u109f]/;
const UNSPACED_SEA_BASE_RE = /[\u0e01-\u0e30\u0e32\u0e33\u0e40-\u0e46\u0e81-\u0eb0\u0eb2\u0eb3\u0ec0-\u0ec6\u1780-\u17b3\u1000-\u102a]/g;
const CJK_RUN_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]{2,}/g;
const LATIN_TOKEN_RE = /[a-z0-9][a-z0-9_-]*/g;
const UNICODE_WORD_RE = /[\p{L}\p{M}\p{N}]+(?:[_-][\p{L}\p{M}\p{N}]+)*/gu;
const EMBEDDED_LATIN_RE = /(?<=[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff])[a-z0-9][a-z0-9_-]*|[a-z0-9][a-z0-9_-]*(?=[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff])/g;
const UNICODE_WORD_CHAR_RE = /[\p{L}\p{M}\p{N}]/u;
const FENCED_CODE_RE = /```[\s\S]*?(?:```|$)/g;
const URL_OR_PATH_RE = /\bhttps?:\/\/\S+|(?:~|\b[A-Za-z]:)?(?:\/[\w.@%+~-]+){2,}/g;

const NON_ASCII_RE = /[^\x00-\x7f]/;

function foldTradToSimp(str) {
  const s = String(str || "");
  if (!s || !CJK_CHAR_RE.test(s)) return s;
  let out = "";
  for (const ch of s) out += TRAD_TO_SIMP.get(ch) || ch;
  return out;
}

// One-directional Taiwan/HK technical phrase normalization on already char-folded text.
const REGIONAL_MAP = new Map(REGIONAL_PHRASES);
const REGIONAL_RE = REGIONAL_PHRASES.length
  ? new RegExp(
      REGIONAL_PHRASES
        .map(([src]) => src)
        .sort((a, b) => b.length - a.length)
        .map(s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("|"),
      "g"
    )
  : null;

function foldRegional(str) {
  const s = String(str || "");
  if (!s || !REGIONAL_RE || !CJK_CHAR_RE.test(s)) return s;
  return s.replace(REGIONAL_RE, m => REGIONAL_MAP.get(m) || m);
}

function stripDiacritics(str) {
  const s = String(str || "");
  if (!NON_ASCII_RE.test(s)) return s;
  // Strip combining diacritics only after Latin base letters so ES/FR/DE fold cleanly
  // while Cyrillic (й/ё), Japanese dakuten/handakuten, Hangul, Arabic, and Indic marks stay intact.
  return s
    .normalize("NFD")
    .replace(/([A-Za-z])[\u0300-\u036f]+/g, "$1")
    .normalize("NFC");
}

function normalizeText(str) {
  const s = String(str || "");
  if (!NON_ASCII_RE.test(s)) return s.toLowerCase().replace(/\s+/g, " ").trim();
  return stripDiacritics(s.normalize("NFKC")).toLowerCase().replace(/\s+/g, " ").trim();
}

function normalizeForMatch(str) {
  return foldRegional(foldTradToSimp(normalizeText(str)));
}

function isCjk(str) {
  return CJK_CHAR_RE.test(String(str || ""));
}

// Strip fenced code blocks and full URLs/paths, preserving only basenames for extension signals.
function cleanRawQuery(text) {
  const sliced = String(text || "").slice(0, SLICE_MAX);
  const extractedFiles = [];
  const noCode = sliced.replace(FENCED_CODE_RE, " ");
  const stripped = noCode.replace(URL_OR_PATH_RE, m => {
    const clean = m.replace(/[),.;:!?]+$/, "");
    const base = clean.split("/").pop() || "";
    if (/\.[a-z0-9]{1,6}$/i.test(base)) extractedFiles.push(base.toLowerCase());
    return base ? ` ${base} ` : " ";
  });
  return { text:stripped, extractedFiles };
}

// Generate space-separated bigrams for CJK/Kana/Hangul runs (plus 3-4 char whole tokens for short runs).
function cjkBigrams(str) {
  const folded = normalizeForMatch(str);
  const out = [];
  const seen = new Set();
  for (const m of folded.matchAll(CJK_RUN_RE)) {
    const run = m[0];
    if (run.length <= 4 && !seen.has(run)) {
      seen.add(run);
      out.push(run);
    }
    for (let i = 0; i <= run.length - 2; i++) {
      const bi = run.slice(i, i + 2);
      if (!seen.has(bi)) {
        seen.add(bi);
        out.push(bi);
      }
      if (out.length >= 96) break;
    }
    if (out.length >= 96) break;
  }
  return out;
}

function latinTokens(str, { minLen = 2 } = {}) {
  const norm = normalizeForMatch(str);
  const out = [];
  const seen = new Set();
  for (const m of norm.matchAll(LATIN_TOKEN_RE)) {
    const tok = m[0];
    if (tok.length < minLen || seen.has(tok)) continue;
    seen.add(tok);
    out.push(tok);
  }
  return out;
}

// Extract spaced Unicode words across Latin, Cyrillic, Arabic, Greek, Hebrew, Indic, etc.
// (excluding CJK/Hangul/unspaced SE Asian scripts which are indexed separately) plus Latin words adjacent to CJK.
function unicodeTokens(str, { minLen = 2 } = {}) {
  const norm = normalizeForMatch(str);
  const out = [];
  const seen = new Set();
  for (const m of norm.matchAll(UNICODE_WORD_RE)) {
    const tok = m[0];
    if (CJK_CHAR_RE.test(tok) || UNSPACED_SEA_RE.test(tok)) continue;
    const base = tok.replace(/\p{M}+/gu, "");
    if (base.length < minLen || seen.has(tok)) continue;
    seen.add(tok);
    out.push(tok);
  }
  for (const m of norm.matchAll(EMBEDDED_LATIN_RE)) {
    const tok = m[0];
    if (tok.length < minLen || seen.has(tok)) continue;
    seen.add(tok);
    out.push(tok);
  }
  return out;
}

// Positive exception patterns that look like negations superficially but are affirmative.
const POSITIVE_EXCEPTION_PATTERNS = [
  /\b(?:don'?t|do not|never)\s+forget\b/gi,
  /\bnot\s+only\b/gi,
  /\bwithout\s+breaking\b/gi,
  /\bno[- ]code\s+(?:tool|tools|platform|builder|app|workflow|solution)s?\b/gi,
  /\bno-code\b/gi,
  /别忘了|不要忘记|不要忘了|不只|不仅|不仅如此|忘れずに|忘れないで|잊지\s*마|잊지\s*말고|뿐만\s*아니라/g,
  /\bno\s+olvides\b|\bno\s+solo\b|\bne\s+pas\s+oublier\b|\bnon\s+seulement\b|\bnicht\s+vergessen\b|\bnicht\s+nur\b/gi,
];

function maskPositiveExceptions(folded) {
  let out = folded;
  for (const re of POSITIVE_EXCEPTION_PATTERNS) {
    out = out.replace(re, m => " ".repeat(m.length));
  }
  return out;
}

// 8-language explicit code-change negation cues -> apply -4 to `build` in jobKind() & suppress code-editing helpers.
const CODE_NEGATION_PATTERNS = [
  // EN
  /\b(?:do not|don'?t|no need to|not to|without|never|skip|avoid)\s+(?:\w+\s+){0,2}?(?:implement\w*|cod(?:e|es|ing)|edit\w*|modif(?:y|ying)|chang(?:e|ing)|touch\w*|alter\w*|writ(?:e|ing)|updat(?:e|ing))\b[^.,;!\n]{0,30}/i,
  /\b(?:no code changes?|don'?t change (?:any )?code|do not change (?:any )?code|without changing (?:any )?code|read[- ]only|research only|design only|proposal only|plan only|analysis only)\b/i,
  // ZH (Hans + folded Hant)
  /(?:不要|不用|无需|不必|别|跳过|先不|先不要|毋须|唔使)\s*(?:改|写|动|修改|更改|改动|编辑|实现|开发|动到)(?:任何)?(?:代码|程序|源码|文件)?/,
  /(?:只比较|只对比|只分析|只设计|只看|仅调研|只调研|只给方案|只讨论|仅比较|仅分析|只做方案|不要改代码|不用改代码|先不写代码)/,
  // JA (note: Kanji has passed through foldTradToSimp: 変→变, 触→触, 実→实, 読→读, 調→调, 設→设)
  /(?:コード|プログラム|ソース|ファイル).{0,12}(?:变更せず|変更せず|变えず|変えず|触らず|直さず|编集せず|編集せず|书かず|書かず|修正せず|变更しないで|変更しないで|变えないで|変えないで|触らないで|编集しないで|編集しないで|书かないで|書かないで|修正しないで)/,
  /(?:实装せず|実装せず|实装しないで|実装しないで|コード变更なし|コード変更なし|读取専用|読み取り専用|调查のみ|調査のみ|比较のみ|比較のみ|设计のみ|設計のみ|提案のみ)/,
  // KO
  /(?:코드|소스|파일).{0,12}(?:수정하지\s*마|수정하지\s*말|변경하지\s*마|변경하지\s*말|바꾸지\s*마|바꾸지\s*말|건드리지\s*마|건드리지\s*말|편집하지\s*마|편집하지\s*말|쓰지\s*마|수정\s*없이|변경\s*없이)/,
  /(?:구현하지\s*말|구현하지\s*마|코드\s*수정\s*없이|읽기\s*전용|비교만|분석만|설계만|조사만)/,
  // ES
  /\b(?:no\s+(?:cambies|modifiques|toques|edites|escribas|implementes)|sin\s+(?:cambiar|modificar|tocar|editar|escribir))\b[^.,;!\n]{0,28}\b(?:codigo|codigos|archivo|archivos|fichero|ficheros)\b/i,
  /\b(?:sin cambios de codigo|no cambies el codigo|no modifiques el codigo|solo compara\w*|solo analiza\w*|solo investiga\w*|solo disena\w*|solo lectura)\b/i,
  // FR
  /\b(?:ne\s+(?:modifie|touche|change|edite|ecris|implemente)\w*\s+pas|sans\s+(?:modifier|toucher|changer|editer|ecrire))\b[^.,;!\n]{0,28}\b(?:code|fichier|fichiers|source)\b/i,
  /\b(?:aucune modification de code|ne modifie pas le code|ne touche pas au code|seulement comparer|uniquement comparer|seulement analyser|lecture seule)\b/i,
  // DE
  /\b(?:andere|bearbeite|modifiziere|schreibe|implementiere)\w*\s+(?:keinen?|nicht)\b[^.,;!\n]{0,24}\b(?:code|quellcode|datei|dateien)\b/i,
  /\b(?:keine codeanderung\w*|ohne\s+(?:den\s+)?code\s+zu\s+(?:andern|bearbeiten|modifizieren)|nur vergleichen|nur analysieren|nur lesen|schreibgeschutzt)\b/i,
];

function hasCodeNegation(text) {
  const folded = maskPositiveExceptions(normalizeForMatch(text));
  for (const re of CODE_NEGATION_PATTERNS) {
    if (re.test(folded)) return true;
  }
  return false;
}

// Clause boundary characters & contrast conjunctions that terminate a negation scope.
const CLAUSE_SPLIT_RE = /[,;:.!?\n，。；：！？、]+|\b(?:but|however|instead|just|only|rather|pero|sino|solo|mais|seulement|sondern|aber|nur)\b|(?:而是|只要|只需|只做|只|仅|但是|不过|だが|けど|だけ|のみ|하지만|만)/i;

// Forward negation cues (EN, ZH, ES, FR, DE prefix cues)
const FORWARD_NEG_RE = new RegExp(
  [
    // EN
    "\\b(?:don'?t|do not|no need to|not to|without|never|skip|omit|avoid|exclude|drop)\\b",
    // ZH (folded)
    "(?:不要|不用|无需|不必|别|跳过|先不|先不要|毋须|唔使|排除|省略)",
    // ES
    "\\b(?:no hace falta|no cambies|no modifiques|no uses|omite|omitir|sin|no)\\b",
    // FR
    "\\b(?:pas besoin de|inutile de|ne\\s+\\w+\\s+pas|sans|eviter|omettre)\\b",
    // DE
    "\\b(?:ohne|uberspring\\w*|keinen?|nicht)\\b",
  ].join("|"),
  "gi"
);

// Backward negation cues (JA, KO — includes folded Kanji forms)
const BACKWARD_NEG_RE = new RegExp(
  [
    // JA
    "(?:变更せずに|変更せずに|变更しないで|変更しないで|变えずに|変えずに|变えないで|変えないで|触らずに|触らず|直さずに|直さず|せずに|しないで|なしでいい|なしで|は不要|不要|抜いて|省いて)",
    // KO
    "(?:수정하지\\s*말고|수정하지\\s*마|변경하지\\s*말고|변경하지\\s*마|바꾸지\\s*말고|바꾸지\\s*마|건드리지\\s*말고|건드리지\\s*마|하지\\s*말고|하지\\s*마|하지마|하지\\s*말|없이|말고|빼고|제외하고)",
  ].join("|"),
  "g"
);

const HARD_VETO_CUE_RE = /^(?:skip|omit|without|never|exclude|drop|don'?t|do not|no need to|不要|不用|无需|不必|别|跳过|先不|先不要|毋须|唔使|排除|省略|sin|omite|omitir|sans|omettre|ohne|uberspring\w*|keinen?|なしでいい|なしで|は不要|不要|しないで|せずに|抜いて|省いて|없이|말고|빼고|제외하고|하지\s*말고|하지\s*마|하지마)$/i;

function clipNegationObject(raw, { fromEnd = false } = {}) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (fromEnd) {
    // Take trailing slice up to 6 whitespace words or 12 CJK chars.
    const parts = s.split(/\s+/).filter(Boolean);
    const tail = parts.slice(-6).join(" ");
    if (isCjk(tail) && tail.length > 16) return tail.slice(-14).trim();
    return tail;
  }
  const parts = s.split(/\s+/).filter(Boolean);
  const head = parts.slice(0, 6).join(" ");
  if (isCjk(head) && head.length > 16) return head.slice(0, 14).trim();
  return head;
}

// Detect clause-scoped negations in all 8 languages and return positiveText with negated spans blanked out.
function detectNegations(text) {
  const folded = normalizeForMatch(text);
  const masked = maskPositiveExceptions(folded);
  const negatesCode = CODE_NEGATION_PATTERNS.some(re => re.test(masked));
  const spans = [];
  const blankRanges = [];

  // Split into clauses while keeping character offsets in `masked`.
  const clauses = [];
  let cursor = 0;
  const splitter = new RegExp(CLAUSE_SPLIT_RE.source, "gi");
  for (const m of masked.matchAll(splitter)) {
    if (m.index > cursor) clauses.push({ start:cursor, end:m.index, text:masked.slice(cursor, m.index) });
    cursor = m.index + m[0].length;
  }
  if (cursor < masked.length) clauses.push({ start:cursor, end:masked.length, text:masked.slice(cursor) });

  for (const cl of clauses) {
    // Forward cues within this clause
    for (const m of cl.text.matchAll(FORWARD_NEG_RE)) {
      const cue = m[0].trim();
      // For bare ES "no", require a following verb/noun word (skip standalone "no")
      const afterRaw = cl.text.slice(m.index + m[0].length);
      const after = clipNegationObject(afterRaw, { fromEnd:false });
      if (after) {
        const hardVeto = HARD_VETO_CUE_RE.test(cue) || /^no\b/i.test(cue) || /^ne\b/i.test(cue);
        spans.push({ cue, text:after, folded:after, hardVeto });
        const from = cl.start + m.index;
        const to = Math.min(cl.end, cl.start + m.index + m[0].length + after.length + 2);
        blankRanges.push([from, to]);
      }
      // DE two-way "nicht": also capture object immediately preceding "nicht"
      if (cue === "nicht") {
        const before = clipNegationObject(cl.text.slice(0, m.index), { fromEnd:true });
        if (before) {
          spans.push({ cue, text:before, folded:before, hardVeto:true });
          blankRanges.push([Math.max(cl.start, cl.start + m.index - before.length - 1), cl.start + m.index + m[0].length]);
        }
      }
    }
    // Backward cues (JA, KO) within this clause
    for (const m of cl.text.matchAll(BACKWARD_NEG_RE)) {
      const cue = m[0].trim();
      const before = clipNegationObject(cl.text.slice(0, m.index), { fromEnd:true });
      if (before) {
        spans.push({ cue, text:before, folded:before, hardVeto:true });
        const from = Math.max(cl.start, cl.start + m.index - before.length - 1);
        const to = cl.start + m.index + m[0].length;
        blankRanges.push([from, to]);
      }
    }
  }

  // Blank out negated ranges in `folded` (preserving non-negated exceptions!) to produce `positiveText`.
  let positiveText = folded;
  if (blankRanges.length) {
    const chars = [...folded];
    for (const [s, e] of blankRanges) {
      for (let i = Math.max(0, s); i < Math.min(chars.length, e); i++) chars[i] = " ";
    }
    positiveText = chars.join("").replace(/\s+/g, " ").trim();
  }

  return { negatesCode, spans, positiveText };
}

// Substance gate: suppress empty, slash commands, note mode, greetings, and acknowledgements.
function hasSubstance(text, { files = [], make = null, note = false } = {}) {
  const raw = String(text || "").trim();
  if (note) return { ok:false, reason:"note", contentWords:0, cjkChars:0, scriptChars:0, contentWordCount:0 };
  if (raw.startsWith("/")) return { ok:false, reason:"slash", contentWords:0, cjkChars:0, scriptChars:0, contentWordCount:0 };
  const hasFiles = Array.isArray(files) && files.length > 0;
  const hasMake = Boolean(make && make.kind);
  if (hasFiles || hasMake) return { ok:true, reason:"context", contentWords:0, cjkChars:0, scriptChars:0, contentWordCount:0 };
  if (!raw) return { ok:false, reason:"empty", contentWords:0, cjkChars:0, scriptChars:0, contentWordCount:0 };

  const folded = normalizeForMatch(raw);
  const bare = folded.replace(/[!?.~,;:'"()\[\]{}，。！？、~…—–\-؟،؛¿¡«»]+/g, " ").replace(/\s+/g, " ").trim();
  if (!bare) return { ok:false, reason:"punctuation", contentWords:0, cjkChars:0, scriptChars:0, contentWordCount:0 };
  if (PURE_GREETINGS.has(bare)) return { ok:false, reason:"greeting", contentWords:0, cjkChars:0, scriptChars:0, contentWordCount:0 };

  // Strip leading/trailing greetings and politeness phrases across all 8 languages.
  let stripped = bare;
  for (let pass = 0; pass < 3; pass++) {
    const next = stripped
      .replace(POLITENESS_LEAD_RE, "")
      .replace(POLITENESS_CJK_LEAD_RE, "")
      .replace(POLITENESS_TRAIL_RE, "")
      .replace(POLITENESS_CJK_TRAIL_RE, "")
      .trim();
    if (next === stripped) break;
    stripped = next;
  }
  if (!stripped || PURE_GREETINGS.has(stripped)) {
    return { ok:false, reason:"greeting", contentWords:0, cjkChars:0, scriptChars:0, contentWordCount:0 };
  }

  // Count content words across ALL spaced Unicode scripts (Latin, Cyrillic, Arabic, Greek, Hebrew, Indic, Hangul, etc.)
  // plus embedded Latin next to CJK and character counts for unspaced scripts (CJK Han/Kana, Thai/Lao/Khmer/Myanmar).
  let spacedWords = 0;
  let hangulWords = 0;
  let hangulUnits = 0;
  for (const m of stripped.matchAll(UNICODE_WORD_RE)) {
    const w = m[0];
    if (CJK_NON_HANGUL_RE.test(w) || UNSPACED_SEA_RE.test(w)) continue;
    if (/^[\uac00-\ud7af]+$/.test(w)) {
      if (w.length >= 2) {
        hangulWords++;
        hangulUnits += Math.max(1, Math.floor(w.length / 2));
      }
      continue;
    }
    const base = w.replace(/\p{M}+/gu, "");
    if (base.length >= 2 && /\p{L}/u.test(base) && !STOP_WORDS.has(base)) {
      spacedWords++;
    }
  }
  let embeddedLatin = 0;
  for (const m of stripped.matchAll(EMBEDDED_LATIN_RE)) {
    const w = m[0];
    if (w.length >= 2 && /[a-z]/.test(w) && !STOP_WORDS.has(w)) embeddedLatin++;
  }
  const cjkChars = (stripped.match(/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/g) || []).length;
  const nonHangulCjkChars = (stripped.match(/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  const unspacedSeaChars = (stripped.match(UNSPACED_SEA_BASE_RE) || []).length;
  const nonSpacedChars = nonHangulCjkChars + unspacedSeaChars;
  const scriptChars = cjkChars + unspacedSeaChars;
  const contentWords = spacedWords + hangulWords + embeddedLatin;
  const contentWordCount = spacedWords + embeddedLatin + hangulUnits + Math.floor(nonSpacedChars / 2);

  // Threshold: >= 2 content words (any spaced Unicode script) OR >= 4 CJK/unspaced chars OR mixed 1 word + >= 2 CJK/unspaced chars.
  const ok = contentWords >= 2 || scriptChars >= 4 || (contentWords >= 1 && scriptChars >= 2);
  return { ok, reason:ok ? "substantive" : "too_short", contentWords, cjkChars, scriptChars, contentWordCount };
}

// Check whether a candidate phrase/term occurs inside any negated span.
// Pass `{ normalized: true }` when `term` is already normalized via `normalizeForMatch` (avoids redundant NFD/NFC work on hot loops).
function termInNegatedSpans(term, spans, { normalized = false } = {}) {
  if (!term || !Array.isArray(spans) || !spans.length) return { negated:false, hardVeto:false };
  const t = normalized ? term : normalizeForMatch(term);
  if (!t) return { negated:false, hardVeto:false };
  for (const sp of spans) {
    const hay = sp.folded;
    if (!hay || hay.indexOf(t) < 0) continue;
    const tIsCjk = isCjk(t);
    const hit = tIsCjk ? true : (t.length >= 3 && findPhrase(hay, t) >= 0);
    if (hit) return { negated:true, hardVeto:Boolean(sp.hardVeto) };
  }
  return { negated:false, hardVeto:false };
}

function escapeRegExp(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Find phrase in folded text with word boundary checks for spaced scripts and substring match for CJK.
// Fast indexOf pre-check avoids RegExp compilation on the ~98% of keywords not present in the query.
function findPhrase(haystackFolded, phraseFolded) {
  if (!haystackFolded || !phraseFolded) return -1;
  const rough = haystackFolded.indexOf(phraseFolded);
  if (rough < 0) return -1;
  if (isCjk(phraseFolded) || UNSPACED_SEA_RE.test(phraseFolded)) return rough;
  const isWordCharAt = (str, idx) => {
    const code = str.charCodeAt(idx);
    if (code < 128) return (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
    return UNICODE_WORD_CHAR_RE.test(str[idx]);
  };
  let pos = rough;
  const len = phraseFolded.length;
  while (pos >= 0) {
    const leftOk = pos === 0 || !isWordCharAt(haystackFolded, pos - 1);
    const rightPos = pos + len;
    const rightOk = rightPos >= haystackFolded.length || !isWordCharAt(haystackFolded, rightPos);
    if (leftOk && rightOk) return pos;
    pos = haystackFolded.indexOf(phraseFolded, pos + 1);
  }
  return -1;
}

function hasAnyCue(haystackFolded, cues) {
  if (!haystackFolded || !Array.isArray(cues) || !cues.length) return false;
  for (let i = 0; i < cues.length; i++) {
    if (findPhrase(haystackFolded, cues[i]) >= 0) return true;
  }
  return false;
}

// Reusable scratch matrix for Damerau-Levenshtein (avoids per-call TypedArray allocations on hot paths).
const DL_MAX = 64;
const dlBuf = new Uint16Array((DL_MAX + 1) * (DL_MAX + 1));

// Damerau-Levenshtein distance (optimal string alignment) for typo matching.
function damerauLevenshtein(a, b) {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > 3) return Math.abs(m - n);
  if (m <= DL_MAX && n <= DL_MAX) {
    const stride = n + 1;
    for (let i = 0; i <= m; i++) dlBuf[i * stride] = i;
    for (let j = 0; j <= n; j++) dlBuf[j] = j;
    for (let i = 1; i <= m; i++) {
      const row = i * stride, prev = (i - 1) * stride, prev2 = (i - 2) * stride;
      const ai = a.charCodeAt(i - 1), ai2 = i > 1 ? a.charCodeAt(i - 2) : 0;
      for (let j = 1; j <= n; j++) {
        const bj = b.charCodeAt(j - 1);
        const cost = ai === bj ? 0 : 1;
        let best = dlBuf[prev + j] + 1;
        const ins = dlBuf[row + j - 1] + 1;
        if (ins < best) best = ins;
        const sub = dlBuf[prev + j - 1] + cost;
        if (sub < best) best = sub;
        if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && ai2 === bj) {
          const trans = dlBuf[prev2 + j - 2] + cost;
          if (trans < best) best = trans;
        }
        dlBuf[row + j] = best;
      }
    }
    return dlBuf[m * stride + n];
  }
  const d = Array.from({ length:m + 1 }, () => new Uint16Array(n + 1));
  for (let i = 0; i <= m; i++) d[i][0] = i;
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, d[i - 2][j - 2] + cost);
      }
      d[i][j] = best;
    }
  }
  return d[m][n];
}

function charTrigrams(s) {
  const str = String(s || "");
  if (str.length < 3) return new Set();
  const set = new Set();
  for (let i = 0; i <= str.length - 3; i++) set.add(str.slice(i, i + 3));
  return set;
}

function trigramOverlap(a, b) {
  const ta = charTrigrams(a), tb = charTrigrams(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const g of ta) if (tb.has(g)) inter++;
  return (2 * inter) / (ta.size + tb.size);
}

// High-precision typo similarity for Latin words >= 5 chars (returns [0, 1]).
function fuzzyTokenSimilarity(queryToken, targetToken) {
  const a = String(queryToken || "").toLowerCase();
  const b = String(targetToken || "").toLowerCase();
  const alen = a.length, blen = b.length;
  if (alen < 5 || blen < 5) return 0;
  if (a === b) return 1;
  const maxLen = alen > blen ? alen : blen;
  const maxAllowed = maxLen <= 7 ? 1 : 2;
  if (Math.abs(alen - blen) > maxAllowed) return 0;
  // Require matching first letter (or adjacent transposition of first two letters) to avoid cross-word collisions like precision/decision.
  const a0 = a.charCodeAt(0), b0 = b.charCodeAt(0);
  if (a0 !== b0 && !(a0 === b.charCodeAt(1) && a.charCodeAt(1) === b0)) return 0;
  const dist = damerauLevenshtein(a, b);
  if (dist > maxAllowed) return 0;
  const editSim = 1 - dist / maxLen;
  const triSim = trigramOverlap(a, b);
  if (triSim < 0.35) return 0;
  return 0.72 * editSim + 0.28 * triSim;
}

// Prepare full normalized query descriptor for SQLite matching.
function prepareQuery(text, { files = [], make = null, note = false } = {}) {
  const raw = String(text || "");
  const cleaned = cleanRawQuery(raw);
  const fileNames = [
    ...(Array.isArray(files) ? files.map(f => String(f?.name || f?.path || f || "").toLowerCase()) : []),
    ...cleaned.extractedFiles,
  ].filter(Boolean);
  const substance = hasSubstance(cleaned.text, { files, make, note });
  const folded = normalizeForMatch(cleaned.text);
  const neg = detectNegations(cleaned.text);
  const positiveFolded = neg.positiveText;
  const tokens = unicodeTokens(positiveFolded, { minLen:2 }).filter(t => !STOP_WORDS.has(t));
  const longLatinTokens = tokens.filter(t => /^[a-z0-9_-]+$/.test(t) && t.length >= 5 && !/^\d+$/.test(t));
  const cjk = cjkBigrams(positiveFolded);

  return {
    raw,
    cleanedText:cleaned.text,
    folded,
    positiveFolded,
    substance,
    negatesCode:neg.negatesCode,
    negatedSpans:neg.spans,
    tokens,
    longLatinTokens,
    cjk,
    fileNames,
    make:make || null,
    contentWordCount:substance.contentWordCount,
  };
}

module.exports = {
  SLICE_MAX,
  foldTradToSimp,
  foldRegional,
  stripDiacritics,
  normalizeText,
  normalizeForMatch,
  isCjk,
  cleanRawQuery,
  cjkBigrams,
  latinTokens,
  unicodeTokens,
  hasCodeNegation,
  detectNegations,
  hasSubstance,
  termInNegatedSpans,
  escapeRegExp,
  findPhrase,
  hasAnyCue,
  damerauLevenshtein,
  charTrigrams,
  trigramOverlap,
  fuzzyTokenSimilarity,
  prepareQuery,
};
