"use strict";
// The Lines and Works it looks at.
const F = require("../../projects/format.js");
const LINE_STATUS = require("../../../packages/shared/line-status.js");
const { concreteModel, priceModelOf, priceFor } = require("../../../packages/shared/work-pricing.js");
const { failure, clip } = require("../../projects/store.js");
const { normalizeScope } = require("../../../packages/language/job-scope.js");
const { MODEL_PRICES, allLines, isWork, legacyPriceGoal } = require("./words.js");
const { isReviewWork, resolvedWorkKind, storedKind } = require("./kinds.js");
const { effectiveScore, scoreIn } = require("./scores.js");

function addLines(orch) {
  const recordsOf = project => orch.loadRecords().filter(r => r.project === project.id);
  const recordedModelRow = row => "model" in row ? { ...row, model:concreteModel(row.model) } : row;
  const workPriceModel = (station, record) => priceModelOf(station) || (!station.selected ? record?.model : "");

  function scoresByLine(project) {
    const lines = new Map();
    for (const r of recordsOf(project)) {
      const isReview = isReviewWork(null, r);
      const effScore = effectiveScore(r);
      const recScope = normalizeScope(r.scope);
      if (effScore == null && !r.review && !isReview && !recScope) continue;
      if (!lines.has(r.line)) lines.set(r.line, []);
      lines.get(r.line).push(isReview ? { work:r.work, isReview:true }
        : {
          work:r.work,
          ...(effScore != null ? { score:effScore } : {}),
          ...(r.ignored ? { ignored:true } : {}),
          ...(r.source ? { source:r.source } : {}),
          ...(recScope ? { scope:recScope, ...(r.scopeSource ? { scopeSource:r.scopeSource } : {}) } : {}),
          note:r.note || "",
          scoredAt:r.scoredAt || r.at || "",
          by:r.scoredBy || r.by || "",
          ...(r.review ? { review:r.ignored ? { ...r.review, ignored:true } : r.review } : {}),
        });
    }
    // A Work its reviewer is reading now: said on the Line until the review card takes its place.
    for (const item of orch.reviews.reviewingIn(project)) {
      const { line, work, ...meta } = item;
      if (!lines.has(line)) lines.set(line, []);
      const row = lines.get(line).find(x => x.work === work);
      const reviewPending = meta.by ? meta : null;
      if (row) { row.reviewing = true; if (reviewPending) row.reviewPending = reviewPending; }
      else lines.get(line).push({ work, reviewing:true, ...(reviewPending ? { reviewPending } : {}) });
    }
    // A review that was stopped or failed unexpectedly stays visible so the person can continue or resend it.
    for (const item of orch.reviews.stoppedIn(project)) {
      const { line, work, ...meta } = item;
      if (!lines.has(line)) lines.set(line, []);
      const row = lines.get(line).find(x => x.work === work);
      if (row) { if (!row.reviewing) row.reviewStopped = meta; }
      else lines.get(line).push({ work, reviewStopped:meta });
    }
    for (const scores of lines.values()) scores.sort((a, b) => a.work.localeCompare(b.work));
    return lines;
  }
  const scoresForLine = (project, slug) => scoresByLine(project).get(slug) || [];
  // The Works it gave out on each Line (a record with by): the Ask before one is its own, also from before Asks said so (PE-1779).
  function assignedByLine(project) {
    const out = new Map();
    for (const r of recordsOf(project)) {
      if (!r.by || !r.work || !r.line) continue;
      const set = out.get(r.line);
      if (set) set.add(r.work); else out.set(r.line, new Set([r.work]));
    }
    return out;
  }

  // ---------- Reading the project ----------
  const stateOf = project => orch.service.stateOf(project);
  function lineOf(project, slug) {
    const l = orch.service.taskBySlug?.(project, slug) || allLines(stateOf(project)).find(x => x.id === String(slug || "") || x.code === String(slug || ""));
    if (!l) throw failure("NOT_FOUND", `There is no Task "${clip(String(slug || ""), 80)}". Use overview for the Tasks.`, 404);
    return l;
  }
  function orchestratorOf(project, slug) {
    try { return orch.service.parsedDoc(project, slug).front["orchestrated by"] || ""; } catch { return ""; }
  }
  function overview(project, { status = "" } = {}) {
    const lines = allLines(stateOf(project)).filter(l => (status ? l.status === status : !l.archived));
    return { project:project.name, lines:lines.map(l => {
      const works = l.stations.filter(isWork), by = orchestratorOf(project, l.id);
      return { ref:l.code || "", line:l.id, title:l.title, status:l.status, ...(l.todo ? { todo:true } : {}), agent:l.agent || "", running:Boolean(l.running), works:works.length, open:works.filter(s => s.state !== "done" && s.state !== "off").length, toReview:works.filter(LINE_STATUS.needsReview).length, ...(l.questions?.length ? { questions:l.questions.map(q => q.text) } : {}), ...(by ? { by } : {}), ...(l.branch ? { branch:l.branch } : {}) };
    }) };
  }
  function lineView(project, slug) {
    const l = lineOf(project, slug), list = orch.prices(), mine = recordsOf(project).filter(r => r.line === l.id);
    let savedAsks = null;
    if (l.stations.some(s => s.kind === "ask" && s.unsent) && typeof orch.service.parsedDoc === "function") {
      try { savedAsks = new Map(orch.service.parsedDoc(project, l.id).asks.map(a => [a.id, a])); } catch {}
    }
    const asked = orch.openQuestionsOf(l);
    return { ref:l.code || "", line:l.id, title:l.title, status:l.status, running:l.running, revision:l.topicHash, branch:l.branch || "", ...(asked.length ? { questions:asked } : {}),
      steps:l.stations.filter(s => s.kind === "ask" || isWork(s)).map(s => {
        if (s.kind === "ask") {
          const askKind = storedKind(savedAsks?.get(s.id)?.held?.kind || s.held?.kind);
          return { ask:clip(String(s.text || ""), 600), step:s.id, unsent:s.unsent, ...(s.savedAgentId ? { savedAgentId:s.savedAgentId } : {}), ...(askKind ? { kind:askKind } : {}) };
        }
        const r = mine.find(x => x.work === s.id), priceModel = workPriceModel(s, r), isReview = isReviewWork(s, r);
        const kind = resolvedWorkKind(l, s, r);
        const effScore = effectiveScore(r) ?? (!s.orchIgnored && s.review?.verdict !== "unverified" ? scoreIn(s.orchScore) : null);
        const noteText = r?.note || s.orchNote || "";
        return { work:s.id, label:s.label, ...(kind ? { kind } : {}), agent:s.agent, savedAgent:s.savedAgent || r?.presetName || "", model:concreteModel(priceModel), state:s.state, took:s.took || "", tokens:s.tokens ? { input:s.tokens.inputTokens, output:s.tokens.outputTokens } : null, cost:orch.costOf(s.tokens, priceFor(priceModel, list)), summary:clip(String(s.out || ""), 600), reviewed:Boolean(s.reviewed), ...(!isReview && s.rating ? { personRating:s.rating } : {}), ...(!isReview && effScore != null ? { score:effScore, note:noteText } : {}), ...(s.diff ? { diff:s.diff } : {}) };
      }) };
  }
  function workView(project, { line, work }) {
    const l = lineOf(project, line), s = l.stations.find(x => x.id === String(work || ""));
    if (!s || !isWork(s)) throw failure("NOT_FOUND", "That Run is not on this Task. Use line for its Runs.", 404);
    const r = recordsOf(project).find(x => x.line === l.id && x.work === s.id);
    const kind = resolvedWorkKind(l, s, r);
    // Keep the original Markdown, including link-only evidence and the end of long answers.
    const result = s.detail && orch.service.store.exists(project, s.detail) ? F.sectionText(orch.service.store.readText(project, s.detail).text, "Result") : s.out || "";
    return { line:l.id, work:s.id, ...(kind ? { kind } : {}), agent:s.agent, state:s.state, took:s.took || "", result, diff:s.diff || null, detail:s.detail ? orch.service.store.full(project, s.detail) : "" };
  }
  function agents() {
    const list = orch.service.presets?.list() || { presets:[] };
    const eligible = list.presets.filter(p => !p.auto && p.allowDelegation !== false && p.available);
    return { default:eligible.some(p => p.id === list.default) ? list.default : "",
      agents:eligible.map(p => ({ id:p.id, name:p.name, runner:p.agent, model:p.model || "", effort:p.effort || "", canRun:true })) };
  }
  function assignmentPreset(id) {
    const offered = agents().agents;
    const preset = offered.find(p => p.id === id);
    if (!preset) throw failure("BAD_AGENT", offered.length
      ? "Choose a preset returned by agents. It must have Auto-assign on and be runnable."
      : "No saved preset can take an assignment. In Settings → Agents, turn on Auto-assign for a runnable preset.");
    return orch.service.presets.get(preset.id);
  }

  // ---------- Statistics ----------
  function activePriceLookup(project, lines) {
    for (const l of lines) {
      if (!l.running && (l.archived || !["working", "waiting"].includes(l.status))) continue;
      if (l.job === MODEL_PRICES || (legacyPriceGoal(l.ask?.text) && orch.isOrchestrator(project, l.id))) {
        return { line:l.id, status:l.status === "waiting" ? "waiting" : "working" };
      }
    }
    return null;
  }
  // Runtime effort from the runner takes precedence; otherwise honor a recorded preset selection (including Default "")
  // before falling back to an assignment record for older Works that predate `selected`.
  const EFFORT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
  const effortOf = (station, fallback = "") => station?.picked?.effort || (station?.selected ? station.selected.effort || "" : fallback || "");
  Object.assign(orch, { recordsOf, recordedModelRow, workPriceModel, scoresByLine, scoresForLine, assignedByLine, stateOf, lineOf, overview, lineView, workView, agents, assignmentPreset, activePriceLookup, EFFORT_RE, effortOf });
}

module.exports = { addLines };
