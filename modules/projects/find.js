"use strict";
const fs = require("node:fs");
const F = require("./format.js");
const TS = require("../../packages/language/text-search.js");
const STATUS = require("../../packages/shared/line-status.js");

// Find: the words on every line, as plain text. Your Asks and notes, each Work's result, and what the
// agents said while they worked. Nothing is indexed and no model is asked: a few hundred files are read
// in milliseconds, and the same letters are found in English and Chinese alike.
const HITS_PER_LINE = 12, LINES = 60, SNIPPET = 220, MAX_WORDS = 8;
const YOURS = new Set(["ask", "note", "canvas"]);

// A file is read again only when it has changed.
const files = new Map();
function readIfChanged(file, parse) {
  let stat;
  try { stat = fs.statSync(file); } catch { files.delete(file); return null; }
  const known = files.get(file);
  if (known && known.mtime === stat.mtimeMs && known.size === stat.size) return known.value;
  let value;
  try { value = parse(fs.readFileSync(file, "utf8")); } catch { return null; }
  files.set(file, { mtime:stat.mtimeMs, size:stat.size, value });
  return value;
}

// What apps wrap around a pasted message is not what you wrote, and Markdown marks are not words.
const askWords = STATUS.askOnly;
const plain = text => String(text || "").replace(/<!--[\s\S]*?-->/g, " ").replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|`/g, "").replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, "").replace(/\s+/g, " ").trim();

// What an agent said while it worked, by the Work it said it in.
const saidIn = raw => {
  const byStep = new Map();
  for (const line of raw.split("\n")) {
    if (!line.includes('"kind":"say"')) continue;
    let row; try { row = JSON.parse(line); } catch { continue; }
    if (row.kind !== "say" || !row.step || !row.text) continue;
    if (!byStep.has(row.step)) byStep.set(row.step, []);
    const list = byStep.get(row.step), text = plain(row.text);
    // A row is written again each time it changes. The latest version is enough.
    if (list[list.length - 1]?.i === row.i) list[list.length - 1] = { i:row.i, text }; else list.push({ i:row.i, text });
  }
  return new Map([...byStep].map(([step, list]) => [step, list.map(x => x.text)]));
};

// A step's own words, worked out once: a line's file is read again only when it changes.
const ownWords = new WeakMap();
const ownFolded = new WeakMap();
function wordsIn(s) { let text = ownWords.get(s); if (text === undefined) ownWords.set(s, text = plain(askWords(s.text))); return text; }
function foldedOfStep(s) {
  let folded = ownFolded.get(s);
  if (folded === undefined) ownFolded.set(s, folded = TS.foldSearchText(wordsIn(s)));
  return folded;
}
// One record for each thing on a line that holds words.
function recordsOf(store, activity, project, topics = null) {
  const out = [];
  for (const t of topics || store.scan(project).topics) {
    const said = activity ? readIfChanged(activity.fileOf(project, t.slug), raw => {
      const m = saidIn(raw);
      return new Map([...m].map(([step, list]) => [step, list.map(text => ({ text, low:text.toLowerCase(), folded:TS.foldSearchText(text) }))]));
    }) || new Map() : new Map();
    for (const s of t.doc.steps) {
      if (YOURS.has(s.kind)) {
        const text = wordsIn(s);
        if (text) out.push({ slug:t.slug, title:t.title, kind:s.kind, step:s.id, label:s.label, who:"you", when:s.when || "", text, low:text.toLowerCase(), folded:foldedOfStep(s), said:[], saidMeta:[] });
        continue;
      }
      if (s.kind === "merge" || s.kind === "deliver") continue;
      const detail = F.detailPath(t.slug, s.id), file = store.exists(project, detail) ? store.resolve(project, detail) : null;
      const info = file ? readIfChanged(file, raw => {
        const result = plain(F.resultOf(F.sectionText(raw, "Result")).text);
        return { front:F.splitFront(raw).front, result, low:result.toLowerCase(), folded:TS.foldSearchText(result) };
      }) : null;
      const text = info?.result || plain(s.text);
      const low = info?.result ? info.low : text.toLowerCase();
      const folded = info?.result ? info.folded : TS.foldSearchText(text);
      const saidMeta = said.get(s.id) || [];
      out.push({ slug:t.slug, title:t.title, kind:"work", step:s.id, label:s.label, who:s.who || "", when:info?.front.started || s.when || "", text, low, folded, said:saidMeta.map(x => x.text), saidMeta });
    }
  }
  return out;
}

function lineMetaOf(topics) {
  const map = new Map();
  for (const t of topics) {
    const front = t.doc.front || {};
    const code = String(front.id || "").trim();
    const orchestratedBy = String(front["orchestrated by"] || "").trim();
    const steps = t.doc.steps || [];
    const firstYours = steps.find(s => YOURS.has(s.kind) && wordsIn(s));
    const firstWork = steps.find(s => s.kind !== "merge" && s.kind !== "deliver" && !YOURS.has(s.kind));
    const first = firstYours || firstWork || null;
    const preview = firstYours ? wordsIn(firstYours) : plain(t.title || "");
    const when = first?.when || front.created || "";
    map.set(t.slug, { slug:t.slug, title:t.title, code, orchestratedBy, first, preview, when });
  }
  return map;
}

// In a sentence, words like "what" and "did" find everything, so they are left out.
function wordsOf(query) {
  return TS.findQueryWords(query, { maxWords:MAX_WORDS }).map(w => w.raw);
}
// A few words are found together. A whole sentence finds what holds most of it.
const needed = words => words.length <= 2 ? words.length : Math.ceil(words.length / 2);
function wordMatches(low, folded, entry) {
  return low.includes(entry.raw) || Boolean(entry.folded && folded && folded.includes(entry.folded));
}
function snippet(text, wordEntries) {
  const low = text.toLowerCase();
  const folded = TS.foldSearchText(text);
  let at = Infinity;
  for (const w of wordEntries) {
    const rawW = typeof w === "string" ? w : w.raw;
    const foldW = typeof w === "string" ? TS.foldSearchText(w) : w.folded;
    let i = low.indexOf(rawW);
    if (i < 0 && foldW) i = folded.indexOf(foldW);
    if (i >= 0 && i < at) at = i;
  }
  let start = at === Infinity || at < 60 ? 0 : Math.min(at, Math.max(0, text.length - 1)) - 60;
  if (start > 0) { const space = text.lastIndexOf(" ", start + 20); start = space > start - 30 && space > 0 ? space + 1 : start; }
  const end = start + SNIPPET;
  return `${start > 0 ? "…" : ""}${text.slice(Math.max(0, start), end).trim()}${end < text.length ? "…" : ""}`;
}

function runFindPass(records, metas, bySlug, wordEntries, { tab, status, rawQuery }) {
  const words = wordEntries.map(w => w.raw);
  const statusCounts = { all:0, working:0, stopped:0, you:0, todo:0, review:0, send:0 };
  const need = needed(wordEntries), groups = new Map();
  const idMatchBySlug = new Map();
  for (const [slug, meta] of metas) {
    const codeLow = meta.code.toLowerCase(), byLow = meta.orchestratedBy.toLowerCase();
    const codeFolded = TS.foldSearchText(codeLow), byFolded = TS.foldSearchText(byLow);
    const codeWords = codeLow ? wordEntries.filter(w => wordMatches(codeLow, codeFolded, w)).map(w => w.raw) : [];
    const byWords = byLow ? wordEntries.filter(w => wordMatches(byLow, byFolded, w)).map(w => w.raw) : [];
    const idWords = [...new Set([...codeWords, ...byWords])];
    if (idWords.length) idMatchBySlug.set(slug, { codeLow, byLow, codeWords, byWords, idWords });
  }
  const groupFor = (slug, title) => {
    if (!groups.has(slug)) {
      const meta = metas.get(slug);
      groups.set(slug, { slug, title, ...(meta?.code ? { code:meta.code } : {}), ...(meta?.orchestratedBy ? { orchestratedBy:meta.orchestratedBy } : {}), hits:[] });
    }
    return groups.get(slug);
  };

  // Document frequency across records for IDF rarity-weighted tie-breaking & ordering.
  const df = new Map(words.map(w => [w, 0]));
  const totalDocs = Math.max(1, records.length);
  const perRecord = records.map(r => {
    const ownLow = r.low ?? r.text.toLowerCase();
    const ownFolded = r.folded ?? TS.foldSearchText(r.text);
    const mine = wordEntries.filter(w => wordMatches(ownLow, ownFolded, w)).map(w => w.raw);
    let text = mine.length ? r.text : "", found = mine;
    if (r.kind === "work") {
      const spokenList = r.saidMeta || r.said.map(x => ({ text:x, low:x.toLowerCase(), folded:TS.foldSearchText(x) }));
      const spoken = spokenList.map(x => [x.text, wordEntries.filter(w => wordMatches(x.low, x.folded, w)).map(w => w.raw)]).filter(([, m]) => m.length);
      const all = new Set([...mine, ...spoken.flatMap(([, m]) => m)]);
      if (all.size >= need && (!mine.length || mine.length < need)) {
        const best = spoken.sort((a, b) => b[1].length - a[1].length)[0];
        if (best && best[1].length > mine.length) text = best[0];
      }
      found = [...all];
    }
    for (const w of found) df.set(w, (df.get(w) || 0) + 1);
    return { r, text, found };
  });

  const idfWeight = w => Math.log(1 + totalDocs / ((df.get(w) || 0) + 0.5));

  for (const { r, text, found: rawFound } of perRecord) {
    let found = rawFound;
    const idMatch = idMatchBySlug.get(r.slug);
    if (idMatch && found.length) found = [...new Set([...found, ...idMatch.idWords])];
    if (found.length < need || !text) continue;
    const rarity = found.reduce((s, w) => s + idfWeight(w), 0);
    const score = found.length + 0.15 * Math.min(rarity, found.length * 4);
    groupFor(r.slug, r.title).hits.push({ kind:r.kind, step:r.step, label:r.label, who:r.who, when:r.when, score, snippet:snippet(text, wordEntries), said:text !== r.text });
  }
  for (const [slug, idMatch] of idMatchBySlug) {
    const meta = metas.get(slug), titleLow = String(meta.title || "").toLowerCase(), titleFolded = TS.foldSearchText(titleLow);
    const titleWords = titleLow ? wordEntries.filter(w => wordMatches(titleLow, titleFolded, w)).map(w => w.raw) : [];
    const lineFound = [...new Set([...idMatch.idWords, ...titleWords])];
    if (lineFound.length < need) continue;
    const boost = idMatch.codeLow && words.includes(idMatch.codeLow) ? 2 : (idMatch.codeWords.length || (idMatch.byLow && words.includes(idMatch.byLow))) ? 1 : 0.5;
    const score = lineFound.length + boost;
    const first = meta.first, isMine = !first || YOURS.has(first.kind);
    const kind = first ? (isMine ? first.kind : "work") : "ask", step = first ? first.id : "";
    const g = groupFor(slug, meta.title);
    const existing = step && g.hits.find(h => h.step === step && h.kind === kind);
    if (existing) { existing.score = Math.max(existing.score, score); continue; }
    const prefix = idMatch.byWords.length && !idMatch.codeWords.length ? (meta.code ? `${meta.code} · from ${meta.orchestratedBy}` : `from ${meta.orchestratedBy}`) : meta.code || meta.orchestratedBy;
    const body = meta.preview || meta.title || "";
    g.hits.push({ kind, step, label:first ? first.label : "Line", who:isMine ? "you" : first.who || "", when:meta.when, score, snippet:snippet(`${prefix}${body ? ` · ${body}` : ""}`, wordEntries), said:false });
  }
  const order = (a, b) => b.score - a.score || String(b.when).localeCompare(String(a.when));
  const lines = [];
  let yours = 0, work = 0;
  for (const g of groups.values()) {
    const l = bySlug.get(g.slug), hits = g.hits.filter(h => tab === "all" || (tab === "yours") === YOURS.has(h.kind));
    // Status chips count unique lines for this content tab, across the whole query, before either cap.
    if (hits.length) {
      statusCounts.all++;
      for (const key of Object.keys(STATUS.filters)) if (STATUS.matches(l, key)) statusCounts[key]++;
    }
    if (!STATUS.matches(l, status)) continue;
    for (const h of g.hits) { if (YOURS.has(h.kind)) yours++; else work++; }
    if (hits.length) lines.push({ ...g, count:hits.length, hits:hits.sort(order) });
  }
  lines.sort((a, b) => order(a.hits[0], b.hits[0]));
  return {
    df,
    result:{ q:String(rawQuery), filterVersion:1, tab, status, statusCounts, words, total:yours + work, yours, work, lineCount:lines.length, lines:lines.slice(0, LINES).map(g => ({ ...g, hits:g.hits.slice(0, HITS_PER_LINE) })) },
  };
}

function collectVocab(records, metas, maxTokens = 8000) {
  const vocab = new Set();
  const addFrom = text => {
    for (const m of String(text || "").matchAll(/[a-z0-9_-]{5,}/g)) {
      if (vocab.size >= maxTokens) return;
      if (!/^\d+$/.test(m[0])) vocab.add(m[0]);
    }
  };
  for (const meta of metas.values()) {
    addFrom(TS.foldSearchText(meta.title));
    if (vocab.size >= maxTokens) return vocab;
  }
  for (const r of records) {
    addFrom(r.folded || TS.foldSearchText(r.text));
    if (vocab.size >= maxTokens) return vocab;
  }
  return vocab;
}

function find(store, activity, project, query, options = {}) {
  const tab = ["yours", "work"].includes(options.tab) ? options.tab : "all", status = Object.hasOwn(STATUS.filters, options.status) ? options.status : "all";
  const state = options.state || {}, bySlug = new Map([...(state.lines || []), ...(state.landed || []), ...(state.backlog || [])].map(l => [l.id, l]));
  const statusCounts = { all:0, working:0, stopped:0, you:0, todo:0, review:0, send:0 };
  const wordEntries = TS.findQueryWords(query, { maxWords:MAX_WORDS });
  const words = wordEntries.map(w => w.raw);
  if (!wordEntries.length) return { q:String(query || ""), filterVersion:1, tab, status, statusCounts, words, total:0, yours:0, work:0, lineCount:0, lines:[] };
  // A search as you type looks at the folder as the page's own state does (options.topics), not walking it again for each letter.
  const topics = options.topics || store.scan(project).topics, metas = lineMetaOf(topics);
  const records = recordsOf(store, activity, project, topics);

  const first = runFindPass(records, metas, bySlug, wordEntries, { tab, status, rawQuery:query });
  if (first.result.lineCount > 0 || options.exact) return first.result;

  // Zero-hit typo recovery for 5+ letter Latin words (only when not in exact mode).
  const zeroHitLatin = wordEntries.filter(w => (first.df.get(w.raw) || 0) === 0 && /^[a-z0-9_-]{5,}$/.test(w.folded));
  if (!zeroHitLatin.length) return first.result;

  const vocab = collectVocab(records, metas);
  let fix = null;
  const fixedEntries = wordEntries.map(w => {
    if (fix || !zeroHitLatin.includes(w)) return w;
    const hit = TS.findClosestTypo(w.folded, vocab, { minSim:0.76 });
    if (!hit) return w;
    fix = { from:w.raw, to:hit.to };
    return { raw:hit.to, folded:hit.to };
  });
  if (!fix) return first.result;

  const retry = runFindPass(records, metas, bySlug, fixedEntries, { tab, status, rawQuery:query });
  if (retry.result.lineCount > 0) {
    return { ...retry.result, corrected:{ from:fix.from, to:fix.to } };
  }
  return first.result;
}

module.exports = { find, wordsOf, recordsOf };
