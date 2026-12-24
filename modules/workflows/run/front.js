"use strict";
// What a Work's own file says of the workflow step it runs, and the times written there.
const F = require("../../projects/format.js");
const WorkflowVerdict = require("../workflow-verdict.js");

function parseLabelTime(value) {
  const m = String(value || "").match(/^(\d{4})-(\d\d)-(\d\d)\s+(\d\d):(\d\d)$/);
  if (!m) return 0;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime();
}
function parseStepTime(iso, label) {
  const exact = Date.parse(String(iso || "").trim());
  if (Number.isFinite(exact) && exact > 0) return exact;
  const approx = parseLabelTime(label);
  return Number.isFinite(approx) && approx > 0 ? approx : 0;
}
function stepConditionText(step, stepDefs = []) {
  if (!step?.when || step.when.kind === "always" || step.when.kind === "invalid") return "";
  const ref = stepDefs.find(x => x.id === step.when.step);
  const rawName = String(ref?.name || step.when.step || "review").trim();
  // "the review", "the cold read"; a name that is a sentence of its own, like “Walk through it”, stands in quotes.
  const refPhrase = /^the\s+/i.test(rawName) ? rawName.toLowerCase() : rawName.split(/\s+/).length > 2 ? `“${rawName}”` : `the ${rawName.toLowerCase()}`;
  const sev = step.when.kind === "p0" ? "P0" : "P0 or P1";
  return `Only if ${refPhrase} finds ${sev}`;
}
function familyOf(runner, model = "") {
  const m = `${String(model || "").toLowerCase()} ${String(runner || "").toLowerCase()}`;
  if (/\b(?:claude|opus|sonnet|haiku|fable|anthropic)\b/.test(m)) return "claude";
  if (/\b(?:codex|gpt|o1|o3|o4|openai|astra|sol|pico)\b/.test(m)) return "openai";
  if (/\b(?:gemini|antigravity|neon|carbon|hydrogen)\b/.test(m)) return "gemini";
  if (/\b(?:kimi|moonshot)\b/.test(m)) return "kimi";
  if (/\b(?:deepseek|dsh)\b/.test(m)) return "deepseek";
  if (/\b(?:glm|zhipu)\b/.test(m)) return "glm";
  if (/\b(?:qwen)\b/.test(m)) return "qwen";
  return String(runner || "").toLowerCase() || "unknown";
}
function modelIdentity(runner, model = "") {
  return `${String(runner || "").toLowerCase()}:${String(model || "").toLowerCase()}`;
}
function formatClock(ms) {
  const t = Number(ms);
  if (!Number.isFinite(t) || t <= 0) return "";
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function parseRetryAt(raw) {
  const s = String(raw || "").trim();
  if (!s) return 0;
  if (/^\d+$/.test(s)) return Number(s);
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : 0;
}
function presetLabel(preset, fallbackAgent = "") {
  if (!preset) return String(fallbackAgent || "");
  if (preset.name) return String(preset.name);
  return preset.model ? `${preset.agent} · ${preset.model}` : String(preset.agent || fallbackAgent || "");
}
const whenHolds = WorkflowVerdict.whenHolds;
const untilHolds = WorkflowVerdict.untilHolds;
function roundStepKey(stepId, round = 1) {
  return `${String(stepId || "")}@${Number(round) || 1}`;
}
const WORKFLOW_RUN_FRONT_KEYS = [
  "workflow",
  "workflow run",
  "workflow state",
  "workflow skip",
  "workflow retry",
  "workflow wait",
  "workflow stop",
  "workflow loop",
  "workflow round",
  "workflow panel",
  "workflow budget extra",
  "workflow note",
  "workflow gen",
];
function parseWorkflowFront(front = {}) {
  const raw = String(front.workflow || "").trim();
  if (!raw) return null;
  const at = raw.lastIndexOf("@");
  const id = (at > 0 ? raw.slice(0, at) : raw).trim();
  const version = at > 0 ? raw.slice(at + 1).trim() : "";
  if (!id) return null;
  const run = Number(front["workflow run"]) || 1;
  const state = String(front["workflow state"] || "running").trim().toLowerCase();
  const skip = String(front["workflow skip"] || "")
    .split(",")
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
  const retryAt = parseRetryAt(front["workflow retry"]);
  const stopAfterCurrent = String(front["workflow stop"] || "").trim() === "after-current";
  const loop = String(front["workflow loop"] || "").trim();
  const round = Number(front["workflow round"]) || 1;
  const gen = Number(front["workflow gen"]) || 1;
  const budgetExtra = Number(front["workflow budget extra"]) || 0;
  const note = String(front["workflow note"] || "").trim();
  return { id, version, run, state, skip, retryAt, stopAfterCurrent, loop, round, gen, budgetExtra, note };
}
function defaultDetailReader(service, project, slug) {
  return work => {
    const rel = service.stepDetail(project, slug, work);
    if (!rel || !service.store.exists(project, rel)) return null;
    try {
      const det = service.detailOf(project, rel);
      return { rel, front:det.front || {}, resultText:det.result?.text || "" };
    } catch {
      return null;
    }
  };
}
// Kept in the choosing Work's file, so what its agent was told holds after a restart or a changed setting.
const HANDOVER_KEY = "workflow step 1 elsewhere";
const handoverFront = handovers => [...handovers.entries()].map(([id, preset]) => `${id}=${preset.id}`).join(", ");
function handedOver(front, id) {
  return String(front?.[HANDOVER_KEY] || "").split(",").map(x => x.trim()).some(x => x.startsWith(`${id}=`));
}
function writeWorkFront(service, project, rel, patch) {
  const current = service.store.readText(project, rel);
  return service.store.writeText(project, rel, F.setFront(current.text, patch), { baseHash:current.hash });
}

module.exports = { parseStepTime, stepConditionText, formatClock, whenHolds, untilHolds, roundStepKey, WORKFLOW_RUN_FRONT_KEYS, parseWorkflowFront, defaultDetailReader, HANDOVER_KEY, handoverFront, handedOver, writeWorkFront, familyOf, modelIdentity, presetLabel };
