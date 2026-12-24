"use strict";
// Scores and findings, added up.

// A score as kept: 1 to 5 to one decimal. null when it is not one.
const scoreIn = value => {
  const n = typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
  return n >= 1 && n <= 5 ? Math.round(n * 10) / 10 : null;
};
const effectiveScore = r => (r && !r.ignored && r.verdict !== "unverified" && r.review?.verdict !== "unverified" ? scoreIn(r.score) : null);
const ratingSourceOf = r => r?.source || (r?.review ? "reviewer" : (r?.scoredBy || r?.by) ? "coordinator" : "user");
const explicitSourceOf = r => r?.source || (r?.review ? "reviewer" : "");
const FINDING_KINDS = ["bug", "gap", "risk", "unverified"];
function reviewFindingsOf(r) {
  if (!r || r.ignored) return [];
  const list = Array.isArray(r.review?.findings) ? r.review.findings : Array.isArray(r.findings) ? r.findings : [];
  return list.filter(f => f && FINDING_KINDS.includes(f.kind));
}
function addFindingCounts(target, findings) {
  if (!findings?.length) return;
  for (const f of findings) target[f.kind] = (target[f.kind] || 0) + 1;
}
function addSourceScore(target, source, score) {
  if (score == null || !source) return;
  const slot = target[source] || (target[source] = { sum:0, count:0 });
  slot.sum += score;
  slot.count += 1;
}
function summarizeSources(map) {
  const out = {};
  for (const [k, v] of Object.entries(map || {})) {
    if (v?.count > 0) out[k] = { score:Math.round((v.sum / v.count) * 10) / 10, count:v.count };
  }
  return Object.keys(out).length ? out : null;
}
function summarizeFindings(map) {
  const out = {};
  for (const k of FINDING_KINDS) if (map?.[k] > 0) out[k] = map[k];
  return Object.keys(out).length ? out : null;
}
const median = xs => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b), mid = s.length >> 1; return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2; };
const num = (value, most = 1e6) => { const n = typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN; return Number.isFinite(n) && n >= 0 && n <= most ? n : null; };
// "2026-11-12 09:30", as PenEcho writes times in a line.
const tookMin = took => { const m = /(\d+)\s*min/.exec(String(took || "")); return m ? Number(m[1]) : 0; };

module.exports = { scoreIn, effectiveScore, ratingSourceOf, explicitSourceOf, FINDING_KINDS, reviewFindingsOf, addFindingCounts, addSourceScore, summarizeSources, summarizeFindings, median, num, tookMin };
