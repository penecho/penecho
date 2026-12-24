"use strict";
// How an Ask or an answer names a Workflow, a step or a verdict.
const WorkflowVerdict = require("../workflow-verdict.js");

const REVIEW_RULES_TEXT = [
  "Rules:",
  "- Change nothing: no edits to project files, no commits, no drawing. You read, open, run, and look.",
  "- Report only issues you verified yourself that fall within what was asked. No praise.",
  "- Tag every finding with one severity:",
  "  [P0] the work fails the request, loses or corrupts data, is unsafe, or does not run.",
  "  [P1] something the request asks for is not met, or something that worked before is broken, and you reproduced it.",
  "  [P2] a real defect outside what was asked, or off the main path.",
  "  [P3] polish, style, a suggestion.",
  "- A P0 or P1 needs evidence: where it is, and what you ran or opened that shows it. Without evidence it is P2.",
  "- When unsure between two levels, choose the lower. Finding nothing is a good result.",
  "- Up to 6 findings, the most serious first. For each: where it is, what is wrong, and the concrete fix, in one or two lines.",
  "- Always include one honest `Not checked:` line for anything you could not open or run.",
  "- Do not ask the person anything. Answer in the language of the request.",
  "- Start with one plain sentence summing up what you found.",
  "- End with one last line in English: `Review: P0=<n> P1=<n> P2=<n> P3=<n>`, or `Review: not applicable`.",
].join("\n");
const MARKER_RE = /<!--\s*penecho:\s*workflow="([a-z0-9-]{1,64})"(?:\s+skip="([a-z0-9-]{1,32}(?:\s*,\s*[a-z0-9-]{1,32}){0,7})")?\s*-->/i;
// Compute fenced code block and inline code span ranges so markers in examples are ignored.
function codeRanges(text) {
  const ranges = [], fence = /^( {0,3})(`{3,}|~{3,})[^\n]*$/gm;
  let m, open = null;
  while ((m = fence.exec(text))) {
    if (!open) open = { from:m.index, mark:m[2] };
    else if (m[2][0] === open.mark[0] && m[2].length >= open.mark.length && !text.slice(m.index + m[1].length + m[2].length, m.index + m[0].length).trim()) {
      ranges.push([open.from, m.index + m[0].length]);
      open = null;
    }
  }
  if (open) ranges.push([open.from, text.length]);
  const inFence = at => ranges.some(([a, b]) => at >= a && at < b);
  const ticks = /`+/g, spans = [];
  while ((m = ticks.exec(text))) {
    if (inFence(m.index)) continue;
    const close = text.indexOf(m[0], m.index + m[0].length);
    if (close < 0 || /\n[ \t]*\n/.test(text.slice(m.index, close)) || text[close + m[0].length] === "`") continue;
    spans.push([m.index, close + m[0].length]);
    ticks.lastIndex = close + m[0].length;
  }
  return [...ranges, ...spans];
}
// Commands that pick a workflow by hand: `/goal X` runs Goal Loop with the Ask text X.
const SLASH_WORKFLOWS = [
  { cmd:"goal", workflow:"goal-loop", empty:"Say what Goal Loop should achieve after /goal." },
];
function parseSlashWorkflow(text) {
  const trimmed = String(text ?? "").trim();
  const m = trimmed.match(/^\/(goal)(?:[\s\u00a0]+([\s\S]*))?$/i);
  if (!m) return { matched:false, workflow:"", text:trimmed };
  const slash = SLASH_WORKFLOWS.find(s => s.cmd === m[1].toLowerCase());
  return { matched:true, workflow:slash.workflow, text:String(m[2] || "").trim() };
}
// What an Ask asks for: `/goal X` (text without the command). Plain-language requests go untouched to the agent/orchestrator.
function parseAskWorkflow(text, { workflow = "", workflows = undefined } = {}) {
  void workflow;
  void workflows;
  return parseSlashWorkflow(text);
}
// What to say when a workflow command came with nothing after it.
function slashEmptyHint(workflow) {
  return (SLASH_WORKFLOWS.find(s => s.workflow === workflow) || SLASH_WORKFLOWS[0]).empty;
}
function markerOf(text) {
  const raw = String(text || "");
  if (!raw.includes("penecho:")) return null;
  const code = raw.includes("`") || raw.includes("~~~") ? codeRanges(raw) : [];
  const re = new RegExp(MARKER_RE.source, "gi");
  let m, first = null, last = null;
  while ((m = re.exec(raw))) {
    if (code.some(([a, b]) => m.index >= a && m.index < b)) continue;
    const id = String(m[1] || "").toLowerCase();
    const skip = m[2]
      ? [...new Set(m[2].split(",").map(s => s.trim().toLowerCase()).filter(Boolean))]
      : [];
    const hit = { id, skip, raw:m[0] };
    if (!first) first = hit;
    last = hit;
  }
  return last?.id === "none" ? last : first;
}
const reviewVerdictOf = WorkflowVerdict.reviewVerdictOf;
const formatVerdictFront = WorkflowVerdict.formatVerdictFront;
const parseVerdictFront = WorkflowVerdict.parseVerdictFront;
// Workflows that cost several Works (a coordinator or a loop) start only when an agent writes their marker,
// the reader picks them or the person does: opening the file to look at it is never a choice.
function startsOnlyByMarker(workflow) {
  if (!workflow) return false;
  if (typeof workflow.startsOnlyByMarker === "boolean") return workflow.startsOnlyByMarker;
  if (workflow.workflow) return startsOnlyByMarker(workflow.workflow);
  if ((workflow.steps || []).some(s => s && s.type === "auto")) return true;
  if ((workflow.chain || []).some(s => s && (s.type === "auto" || s.loopId))) return true;
  return (workflow.blocks || []).some(b => b && b.kind === "loop");
}

module.exports = { REVIEW_RULES_TEXT, codeRanges, SLASH_WORKFLOWS, parseSlashWorkflow, parseAskWorkflow, slashEmptyHint, markerOf, reviewVerdictOf, formatVerdictFront, parseVerdictFront, startsOnlyByMarker };
