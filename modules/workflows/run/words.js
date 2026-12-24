"use strict";
// Reading what was asked: how much it says, and whether it is clear enough to start without questions.
const F = require("../../projects/format.js");

const CHOOSE_BAD_EFFORT_RE = /UNSUPPORTED_REASONING_EFFORT|does not (?:take|support)[^\n]*(?:effort|thinking|reasoning)|invalid[^\n]*(?:effort|thinking|reasoning)|unsupported[^\n]*(?:effort|thinking|reasoning)/i;
const CHOOSE_GREETING_RE = /^(?:hi|hello|hey|yo|thanks?|thank you|ok(?:ay)?|good (?:morning|evening|afternoon)|你好|您好|谢谢|好的|嗨|こんにちは|ありがとう)[\s!.,?。！？]*$/i;
const HIGH_GRILL_EFFORTS = new Set(["high", "xhigh", "max"]);
const GRILL_BYPASS_RE = /\b(?:no\s+questions?|don'?t\s+ask(?:\s+me)?(?:\s+questions?)?|do\s+not\s+ask(?:\s+me)?(?:\s+questions?)?|skip\s+(?:grill|questions?|clarif(?:ying|ication)|framing)|just\s+(?:run|go|do\s+it|start|execute|proceed)|go\s+ahead\s+(?:directly|immediately|without\s+asking))\b|别问|不要问|不用问|无需提问|跳过提问|直接(?:开始|运行|执行|做|开)/i;
function countEffectiveWords(text) {
  const clean = String(text || "").trim();
  if (!clean) return 0;
  const cjk = clean.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || [];
  const withoutCjk = clean.replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, " ");
  const latin = withoutCjk.match(/[A-Za-z0-9][A-Za-z0-9_'./-]*/g) || [];
  return latin.length + Math.floor(cjk.length / 2);
}
function stripTopicBoilerplate(text) {
  let out = String(text || "");
  out = out.replace(new RegExp(GRILL_BYPASS_RE.source, "gi"), " ");
  out = out.replace(/(?:^|[\s,;:，；：、\-–—]+)(?:with|using|about|on|for|of|and|vs)?(?=[\s,;:，；：、\-–—]+|$)/gi, m => (/\bvs\b/i.test(m) ? m : " "));
  return out.replace(/[\s,;:，；：、\-–—]+/g, " ").trim();
}
function hasExplicitChecklist(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  let inFence = false;
  const items = [];
  for (const line of lines) {
    if (/^\s*(?:```|~~~)/.test(line)) { inFence = !inFence; continue; }
    if (inFence) continue;
    const m = line.match(/^\s*(?:[-*•]\s+|\d{1,2}[.)]\s+|C\d{1,2}\s*[:.)\-|]\s*)(.+)$/);
    if (!m) continue;
    const body = m[1].trim();
    if (body.length >= 6 && countEffectiveWords(body) >= 2) items.push(body);
  }
  if (items.length < 2) return false;
  const totalChars = items.reduce((sum, x) => sum + x.length, 0);
  return totalChars >= 24;
}
function hasSubstantiveTopic(topicText, { hasAttachments = false } = {}) {
  const clean = String(topicText || "").trim();
  const words = countEffectiveWords(clean);
  if (hasAttachments && words >= 3) return true;
  if (words >= 6) return true;
  if (words >= 4 && /[?？]|\b(?:vs\.?|versus|or)\b|还是|对比/i.test(clean)) return true;
  return false;
}
function withEffort(service, preset, effort) {
  const e = String(effort || "").trim().toLowerCase();
  if (!preset || !e || e === String(preset.effort || "").toLowerCase()) return preset;
  const next = { ...preset, effort:e };
  const named = typeof service?.presets?.nameFor === "function"
    ? service.presets.nameFor({ ...next, name:"" })
    : [preset.agent, preset.model, `${e} effort`].filter(Boolean).join(" · ");
  return { ...next, name:named, effortOverride:e };
}
// Cap default Grill intake effort at medium unless the user explicitly pinned a specific agent to that Grill step.
function capGrillPreset(service, wfRec, stepDef, preset) {
  if (!stepDef || stepDef.type !== "grill" || !preset || preset.auto) return preset;
  if (wfRec?.stepAgents?.[stepDef.id]?.agent) return preset;
  const cur = String(preset.effort || "").trim().toLowerCase();
  if (!HIGH_GRILL_EFFORTS.has(cur)) return preset;
  if (typeof service?.agents?.refusal === "function" && service.agents.refusal(preset.agent, preset.model || "", "medium")) {
    return preset;
  }
  return withEffort(service, preset, "medium");
}
// Deterministic <5 ms Grill Fast-Pass decision across all format: 2 workflows.
function shouldSkipGrill(service, wf, step1, requestText, { hasAttachments = false, stepAgentPinned = false } = {}) {
  void service;
  if (!wf || wf.format < 2 || !step1 || step1.type !== "grill" || (wf.steps || []).length < 2) {
    return { skip:false, reason:"not-eligible" };
  }
  if (step1.skipWhen === "never") return { skip:false, reason:"skip-never" };
  if (stepAgentPinned) return { skip:false, reason:"step-agent-pinned" };
  const text = String(requestText || "").trim();
  if (!text) return { skip:false, reason:"empty-request" };

  const topic = stripTopicBoilerplate(text);
  if (GRILL_BYPASS_RE.test(text) && (hasAttachments || countEffectiveWords(topic) >= 3)) {
    return { skip:true, reason:"explicit-bypass" };
  }
  if (step1.skipWhen === "clear") {
    return hasSubstantiveTopic(topic, { hasAttachments })
      ? { skip:true, reason:"clear-framing" }
      : { skip:false, reason:"vague-framing" };
  }
  if (hasExplicitChecklist(text)) {
    return { skip:true, reason:"explicit-checklist" };
  }
  return { skip:false, reason:"needs-criteria" };
}
function hasDirectCanvasAsk(steps, step) {
  if (!step || !F.AGENT_LIKE(step)) return false;
  const direct = step.replaces ? F.asksFor(steps, { ...step, replaces:"" }) : F.asksFor(steps, step);
  return direct.some(a => Boolean(a.canvas?.path));
}
function hasDirectWorkflowPick(steps, step) {
  if (!step || !F.AGENT_LIKE(step)) return false;
  const direct = step.replaces ? F.asksFor(steps, { ...step, replaces:"" }) : F.asksFor(steps, step);
  return direct.some(a => Boolean(a.workflowPick));
}

module.exports = { CHOOSE_BAD_EFFORT_RE, CHOOSE_GREETING_RE, capGrillPreset, shouldSkipGrill, hasDirectCanvasAsk, hasDirectWorkflowPick };
