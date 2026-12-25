"use strict";
// Asking a model which Workflow fits an Ask, and reading its answer.
const path = require("node:path");
const F = require("../../projects/format.js");
const { canonicalKind } = require("../../../packages/language/job-kind.js");
const { BLANK_DESCRIPTION, splitCsv } = require("./rules.js");
const { markerOf } = require("./markers.js");

const CHOOSE_INLINE_CLIP = (text, limit) => {
  const clean = String(text || "").replace(/\r\n?/g, "\n").trim();
  if (!clean) return "";
  return clean.length > limit ? `${clean.slice(0, limit - 1).trimEnd()}…` : clean;
};
function eligibleForChooser(workflows) {
  const list = Array.isArray(workflows) ? workflows : [];
  const eligible = list.filter(w => {
    if (!w || w.enabled === false || w.valid === false) return false;
    if (w.auto === false || w.workflow?.auto === false) return false;
    const desc = String(w.description ?? w.workflow?.description ?? "").trim();
    return Boolean(desc) && desc !== BLANK_DESCRIPTION;
  });
  const shipped = w => !w.source || w.source === "shipped" || w.customised;
  const tier = w => (!shipped(w) && w.source === "mine") ? 0 : (w.source === "market" ? 1 : 2);
  return eligible
    .map((w, idx) => ({ w, idx, t:tier(w) }))
    .sort((a, b) => a.t - b.t || a.idx - b.idx)
    .map(x => x.w);
}
function summarizeDocForChooser(doc, rawDocText = "", currentStep = null) {
  if (!doc || typeof doc !== "object") return { title:"", brief:"", decided:[], priorExchange:"" };
  const title = String(doc.title || "").trim();
  const brief = rawDocText ? String(F.sectionText(rawDocText, "Brief") || "").replace(/\r\n?/g, "\n").trim() : "";
  const decided = Array.isArray(doc.decided) ? doc.decided : [];
  let priorExchange = "";
  if (Array.isArray(doc.steps) && doc.steps.length) {
    const cutIdx = currentStep ? doc.steps.findIndex(s => s.id === currentStep.id) : doc.steps.length;
    const earlier = cutIdx >= 0 ? doc.steps.slice(0, cutIdx) : doc.steps;
    const curAskIds = currentStep ? new Set(F.asksFor(doc.steps, currentStep).map(a => a.id)) : new Set();
    const priorAsk = [...earlier].reverse().find(s => s.kind === "ask" && !curAskIds.has(s.id) && String(s.text || "").trim());
    const priorWork = [...earlier].reverse().find(s => F.AGENT_LIKE(s) && s.done && !s.off && String(s.text || s.summary || "").trim());
    const bits = [];
    if (priorAsk) bits.push(`Previous Ask: ${CHOOSE_INLINE_CLIP(priorAsk.text, 600)}`);
    if (priorWork) bits.push(`Previous Result: ${CHOOSE_INLINE_CLIP(priorWork.text || priorWork.summary, 800)}`);
    priorExchange = bits.join("\n");
  }
  return { title, brief, decided, priorExchange };
}
function formatWorkflowForChooser(item) {
  const wf = item.workflow || item;
  const id = String(item.id || wf.id || "").trim();
  const name = String(item.name || wf.name || id).trim();
  const desc = String(item.description ?? wf.description ?? "").replace(/\s+/g, " ").trim();
  const notFor = String(item.notFor ?? wf.notFor ?? "").replace(/\s+/g, " ").trim();
  const steps = Array.isArray(wf.steps) ? wf.steps : (Array.isArray(item.chain) ? item.chain : []);
  const stepSummary = steps.length
    ? steps.map(s => `${s.id}${s.type && s.type !== "normal" ? `(${s.type})` : ""}${s.loopId ? "[loop]" : ""}`).join("→")
    : "";
  const optional = steps.slice(1).filter(s => s && s.optional).map(s => s.id);
  const segs = [`- ${id} ("${name}"): ${desc}`];
  if (notFor) segs.push(`Not for: ${notFor}`);
  if (stepSummary) segs.push(`Steps: ${stepSummary}`);
  if (optional.length) segs.push(`Optional steps: ${optional.join(", ")}`);
  return segs.join(" | ");
}
function choosePrompt({
  workflows = [],
  request = "",
  project = null,
  doc = null,
  rawDocText = "",
  step = null,
  title = "",
  brief = "",
  decided = null,
  priorExchange = "",
  make = null,
  attachedFiles = [],
} = {}) {
  const eligible = eligibleForChooser(workflows);
  const fromDoc = doc ? summarizeDocForChooser(doc, rawDocText, step) : { title:"", brief:"", decided:[], priorExchange:"" };
  const effTitle = String(title || fromDoc.title || "").trim();
  const effBrief = String(brief || fromDoc.brief || "").replace(/\r\n?/g, "\n").trim();
  const effDecided = Array.isArray(decided) ? decided : fromDoc.decided;
  const effPrior = String(priorExchange || fromDoc.priorExchange || "").trim();
  const fullRequest = String(request || "").replace(/\r\n?/g, "\n").trim();
  const hasCode = Boolean(Array.isArray(project?.codePaths) && project.codePaths.filter(Boolean).length > 0);
  const pageType = String(doc?.front?.page || "").trim();

  const ctxLines = [];
  if (project?.name) {
    ctxLines.push(`Project: ${project.name} (code repository: ${hasCode ? "yes" : "no"}${pageType ? `, page: ${pageType}` : ""})`);
  }
  if (effTitle) ctxLines.push(`Task title: ${effTitle}`);
  if (effBrief) ctxLines.push(`Task brief:\n${effBrief}`);
  if (Array.isArray(effDecided) && effDecided.length) {
    ctxLines.push(`Confirmed decisions:\n${effDecided.map(d => `- ${String(d?.text || "").replace(/\s+/g, " ").trim()}: ${String(d?.answer || "").replace(/\s+/g, " ").trim()}`).join("\n")}`);
  }
  if (effPrior) ctxLines.push(effPrior);
  if (make?.kind) ctxLines.push(`Requested deliverable mode: ${make.label || make.kind} (${make.kind})`);
  if (Array.isArray(attachedFiles) && attachedFiles.length) {
    ctxLines.push(`Attached files: ${attachedFiles.map(f => path.basename(String(f))).join(", ")}`);
  }

  return [
    "You are running PenEcho's Choose Workflow step.",
    "PenEcho has already given you ALL information needed below.",
    "STRICT RULES:",
    "- Do NOT read any files, do NOT list folders, do NOT search any codebase or docs, and do NOT call any tools or run any commands.",
    "- Use ONLY the information provided in this prompt.",
    "- Return the decision directly as one single-line JSON object and nothing else.",
    eligible.length
      ? `Available workflows (pick one ONLY when its description clearly fits the request and its "Not for" does not exclude it; otherwise return "none"):\n<available-workflows>\n${eligible.map(formatWorkflowForChooser).join("\n")}\n</available-workflows>`
      : 'Available workflows: none enabled (return "workflow":"none").',
    ctxLines.length ? `Task and project info:\n<task-info>\n${ctxLines.join("\n")}\n</task-info>` : "",
    `Current request:\n<request>\n${fullRequest}\n</request>`,
    [
      'Job kinds (pick one for "kind"): plan (ideas/architecture/specs/decisions), research (investigation/comparisons/root-cause/data), design (UI/UX/pages/prototypes/canvas/slides/art), build (implementing/refactoring/fixing code), check (reviews/tests/verification/audits), write (docs/guides/articles/reports/lessons).',
      'Job scopes (pick one for "scope"): light (quick single-turn question or tiny tweak), standard (normal contained work), heavy (multi-module, complex architecture, or deep multi-step work).',
      'Return ONLY this JSON object immediately: {"workflow":"<workflow-id or none>","skip":["<optional-step-id if unneeded>"],"kind":"<plan|research|design|build|check|write>","scope":"<light|standard|heavy>"}',
    ].join("\n"),
  ].filter(Boolean).join("\n\n");
}
function normalizeChooseKind(raw) {
  const v = String(raw || "").trim().toLowerCase();
  if (!v) return "";
  if (v === "review") return "check";
  return canonicalKind(v);
}
function normalizeChooseScope(raw) {
  const v = String(raw || "").trim().toLowerCase();
  if (v === "light" || v === "small" || v === "trivial" || v === "quick") return "light";
  if (v === "heavy" || v === "hard" || v === "large") return "heavy";
  if (v === "standard" || v === "common" || v === "medium" || v === "normal") return "standard";
  return "";
}
function extractFirstJsonObject(raw) {
  const text = String(raw || "").trim();
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          try {
            const parsed = JSON.parse(text.slice(start, i + 1));
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
          } catch { /* Keep scanning. */ }
          break;
        }
      }
    }
  }
  return null;
}
function parseChooseReply(text, eligibleWorkflows = []) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  const eligible = eligibleForChooser(eligibleWorkflows);
  const byId = new Map(eligible.map(w => [String(w.id || w.workflow?.id || "").trim().toLowerCase(), w]));

  const resolveResult = ({ wfRaw, skipRaw = [], kindRaw = "", scopeRaw = "" }) => {
    const cleanId = String(wfRaw ?? "").trim().toLowerCase();
    const matched = cleanId && cleanId !== "none" && cleanId !== "null" ? byId.get(cleanId) || null : null;
    const wf = matched ? (matched.workflow || matched) : null;
    const allowedOptional = new Set(
      (Array.isArray(wf?.steps) ? wf.steps.slice(1) : [])
        .filter(s => s && s.optional)
        .map(s => String(s.id || "").trim().toLowerCase())
    );
    const skipItems = Array.isArray(skipRaw) ? skipRaw : splitCsv(String(skipRaw || ""));
    const skip = matched
      ? [...new Set(skipItems.map(s => String(s || "").trim().toLowerCase()).filter(s => allowedOptional.has(s)))]
      : [];
    return {
      workflow:matched ? String(matched.id || wf.id) : "none",
      skip,
      kind:normalizeChooseKind(kindRaw),
      scope:normalizeChooseScope(scopeRaw),
    };
  };

  const jsonObj = extractFirstJsonObject(raw);
  if (jsonObj && ("workflow" in jsonObj || "kind" in jsonObj || "category" in jsonObj || "scope" in jsonObj || "difficulty" in jsonObj)) {
    return resolveResult({
      wfRaw:jsonObj.workflow,
      skipRaw:jsonObj.skip || jsonObj.skipSteps || [],
      kindRaw:jsonObj.kind || jsonObj.category || "",
      scopeRaw:jsonObj.scope || jsonObj.difficulty || "",
    });
  }

  const marker = markerOf(raw);
  if (marker) {
    return resolveResult({ wfRaw:marker.id, skipRaw:marker.skip || [] });
  }

  const kvMatch = raw.match(/\bworkflow\s*[:=]\s*["']?([a-z0-9-]{2,64}|none|null)["']?/i);
  if (kvMatch) {
    const kindMatch = raw.match(/\b(?:kind|category)\s*[:=]\s*["']?([a-z]+)["']?/i);
    const scopeMatch = raw.match(/\b(?:scope|difficulty)\s*[:=]\s*["']?([a-z]+)["']?/i);
    return resolveResult({
      wfRaw:kvMatch[1],
      kindRaw:kindMatch?.[1] || "",
      scopeRaw:scopeMatch?.[1] || "",
    });
  }
  return null;
}

module.exports = { eligibleForChooser, choosePrompt, parseChooseReply };
