"use strict";
// What an agent is told about the Workflow it works in.
const path = require("node:path");
const { createHash } = require("node:crypto");
const WorkflowContext = require("../workflow-context.js");
const { ALL_FILE, BLANK_DESCRIPTION, CHOICE_TOKENS, FINDINGS_BYTES, HINT_CHARS, LIMITS, MARKET_NOTICE, REQUEST_CHARS, SAYS, clipText } = require("./rules.js");
const { REVIEW_RULES_TEXT } = require("./markers.js");

// The workflows an agent may choose from, as short as its prompt can say them: the choice costs under 100 tokens in all.
// A shipped one's id says what it is for; one the person made or downloaded keeps the start of its description while there is room.
// Those that do not fit are left to ALL_FILE (hidden). The person's own are named before the shipped ones: where only the shipped
// "document" is named, an agent asked for a weekly report opens that (measured 2026-12-10).
// One whose description was never written says nothing to choose by, so it waits for a person to pick it.
function selectForAgent(workflows, handovers = null) {
  const eligible = (Array.isArray(workflows) ? workflows : [])
    .filter(w => w && w.enabled && w.valid && w.auto !== false && w.workflow?.auto !== false && w.description !== BLANK_DESCRIPTION);
  const shipped = w => !w.source || w.source === "shipped" || w.customised;
  const tier = w => (!shipped(w) && w.source === "mine") ? 0 : (w.source === "market" ? 1 : 2);
  // Prioritize custom (mine > market > shipped) BEFORE slicing to LIMITS.most so user workflows are never dropped.
  const prioritized = eligible
    .map((w, idx) => ({ w, idx, t:tier(w) }))
    .sort((a, b) => a.t - b.t || a.idx - b.idx)
    .map(x => x.w);
  const chosen = prioritized.slice(0, LIMITS.most);
  const cost = w => shipped(w) ? Math.ceil(w.id.length / 3.5) : tokensAtMost(w.id) + 1;
  const elsewhere = chosen.some(w => handovers?.has?.(w.id)) ? SAYS.elsewhere : 0;
  const total = list => list.reduce((sum, w) => sum + cost(w), 0);
  let named = chosen, room = CHOICE_TOKENS - SAYS.whole - elsewhere - total(chosen);
  if (room < 0) {
    room = CHOICE_TOKENS - SAYS.rest - elsewhere;
    const fits = new Set([...chosen.filter(w => !shipped(w)), ...chosen.filter(shipped)].filter(w => cost(w) <= room && (room -= cost(w), true)));
    named = chosen.filter(w => fits.has(w));
    room = 0;
  }
  const lines = named.map(w => {
    const hint = shipped(w) ? "" : hintOf(w.description), more = hint ? tokensAtMost(` (${hint})`) : 0;
    if (!hint || more > room) return w.id;
    room -= more;
    return `${w.id} (${hint})`;
  });
  return { chosen, named, lines, hidden:chosen.length - named.length, chars:lines.join(" ").length };
}
// The most tokens these words can come to: names people make up, in any language's letters, take far more than plain English.
function tokensAtMost(text) {
  return (String(text || "").match(/[A-Za-z]+|\s+|[^]/gu) || [])
    .reduce((sum, part) => sum + (/^[A-Za-z]/.test(part) ? Math.ceil(part.length / 2) : /^\s/.test(part) ? 0 : part.codePointAt(0) < 128 ? 1 : 2), 0);
}
function hintOf(description) {
  const text = String(description || "").replace(/\s+/g, " ").trim().replace(/\s*[.;:,(].*$/, "");
  return text.length > HINT_CHARS ? text.slice(0, HINT_CHARS + 1).replace(/\s*\S*$/, "") : text;
}
function activeWorkflowPath(docsPath, id) {
  return path.join(docsPath, ".penecho", "workflows", `${id}.md`);
}
function listSays({ workflows = [], docsPath = "", picked = null, alreadySent = false, handovers = null, by = "the person", step1Skills = [], market = false, isCoordinator = false } = {}) {
  if (picked) {
    const text = WorkflowContext.step1InlineSays({
      workflow:picked,
      docsPath,
      by,
      step1Skills,
      market,
      isCoordinator,
    });
    return { text, hash:createHash("sha256").update(text).digest("hex").slice(0, 16), count:1 };
  }
  const { chosen, named, lines, hidden } = selectForAgent(workflows, handovers);
  if (!chosen.length) return { text:"", hash:"", count:0 };
  // Workflows whose Step 1 the person gave to another model than the one reading this: it only names one, and PenEcho hands Step 1 over.
  const away = named.map(w => Boolean(handovers?.has?.(w.id)));
  const ids = [
    lines.filter((_, i) => !away[i]).join(" "),
    away.some(Boolean) ? `marker only, then stop: ${lines.filter((_, i) => away[i]).join(" ")}` : "",
  ].filter(Boolean).join("; ");
  // Only the marker chooses (workflow-run.js takeChoice); reading a workflow file never does. What to do once it is open is said in the file.
  const none = hidden ? `more in ${ALL_FILE}, or "none"` : `or "none"`;
  const text = `PenEcho Workflows: start reply with <!-- penecho: workflow="<id>" --> (${none}), then follow Docs folder's .penecho/workflows/<id>.md: ${ids}`;
  const hash = createHash("sha256").update(text).digest("hex").slice(0, 16);
  return { text:alreadySent ? "PenEcho Workflows: choose again for this request, the same way." : text, hash, count:chosen.length };
}
// Every workflow an agent may choose, for the few people with more of them than its prompt has room to name.
function allFileContent(workflows) {
  const valid = (Array.isArray(workflows) ? workflows : [])
    .filter(w => w && w.enabled && w.valid && w.auto !== false && w.workflow?.auto !== false && w.description !== BLANK_DESCRIPTION);
  const rows = valid.map(w => `- ${w.id}: ${String(w.description || "").replace(/\s+/g, " ").trim().slice(0, 80)}`);
  return rows.length ? `Start your reply with <!-- penecho: workflow="<id>" --> for the one that fits the request, then follow <id>.md beside this file. None fits: workflow="none".\n\n${rows.join("\n")}\n` : "";
}
function activeFileContent(workflow, step1Skills = [], { market = false } = {}) {
  const optional = (workflow?.steps || []).slice(1).filter(x => x.optional).map(x => x.id);
  const resultContract = WorkflowContext.resultContractSays({
    workflow,
    step:workflow?.steps?.[0],
    stepIndex:0,
    hasPriorSubstantive:false,
    isLoopReplacement:false,
  });
  const parts = [
    "Steps after the first are run by PenEcho. Do Step 1 only. End with your next= buttons as usual; PenEcho shows them if your step turns out to be the last.",
    `Opening this file does not choose this workflow. To run it, begin your reply with <!-- penecho: workflow="${workflow?.id}" --> and then do Step 1.`,
    'If you named this workflow and it does not fit this request, do the request directly and end your reply with <!-- penecho: workflow="none" -->.',
    resultContract,
    workflow?.steps?.[0]?.type === "auto" ? "Step 1 is for PenEcho's coordinator (the agent with $PENECHO_ORCH_HELPER). If that is not you, do no work: reply with one sentence." : "",
    workflow?.steps?.[0]?.type === "grill" ? `${WorkflowContext.GRILL_BOUNDARY_RULE} ${WorkflowContext.GRILL_INTAKE_SCOPE_RULE}` : "",
    optional.length ? `To leave out an optional step this request does not need (${optional.join(", ")}), end your reply with <!-- penecho: workflow="${workflow.id}" skip="<step id>" -->.` : "",
    market ? MARKET_NOTICE : "",
    String(workflow?.raw || "").trim(),
  ].filter(Boolean);
  if (step1Skills.length) {
    parts.push([
      "## Skills for Step 1",
      ...step1Skills.map(s => `### ${s.name}\n\n${String(s.text || "").trim()}`),
      HELPER_NOTE_LINE,
    ].join("\n\n"));
  }
  return parts.join("\n\n") + "\n";
}
const requestBlock = (request, lineFile) => `What the person asked for in this job:\n<job-request>\n${clipText(request, REQUEST_CHARS, `the Task record has all of it: ${lineFile}`)}\n</job-request>`;
// One hidden end line per Skill, read and taken out of the result by format.js takeMeta (`helper`): how the Skill helped is the agent's to say,
// since PenEcho only knows it was given. Kept to one short sentence, because it is in every step prompt that gives a Skill.
const HELPER_NOTE_LINE = 'When you finish, end with <!-- penecho: helper="Skill name | in under 20 words, what it changed, or that it did not matter" --> once for each Skill above; PenEcho hides it.';
const skillsBlock = skills => [
  `PenEcho has ${skills.length === 1 ? "a Skill" : "Skills"} for this step: follow ${skills.length === 1 ? "it" : "them"} in everything you do here.`,
  ...skills.map(s => `<skill name="${s.name}">\n${s.text}\n</skill>`),
  HELPER_NOTE_LINE,
].join("\n\n");
function stepSays({
  workflow,
  step,
  stepIndex = 0,
  totalSteps = 1,
  priorWorkFiles = [],
  subLines = [],
  skills = [],
  findings = "",
  findingsFile = "",
  continuedFile = "",
  roleLine = "",
  market = false,
  limitRetryFile = "",
  request = "",
  lineFile = "",
  hasPriorSubstantive = false,
  isLoopReplacement = false,
} = {}) {
  const parts = [];
  if (market) parts.push(MARKET_NOTICE);
  parts.push(`PenEcho continues the workflow "${workflow.name}" on this Task: step ${stepIndex + 1} of ${totalSteps}, ${step.name}.`);
  if (stepIndex > 0) parts.push("Work on this workflow run only. Use its earlier steps and findings to decide what to build or fix. Leave Subtasks from previous runs as history.");
  if (request) parts.push(requestBlock(request, lineFile));
  if (step.brief) parts.push(step.brief);
  if (limitRetryFile) {
    parts.push(`Continue from where this stopped; the files already changed are in the working folder. Earlier attempt: ${limitRetryFile}`);
  }
  if (continuedFile) {
    parts.push(`The earlier step was done in another conversation, so you are starting fresh from its saved Run file: ${continuedFile}`);
  }
  if (priorWorkFiles.length) {
    parts.push(`Earlier steps' Run files:\n${priorWorkFiles.map(f => `- ${f}`).join("\n")}`);
  }
  if (subLines.length) parts.push(`Completed parts from the checked steps in this run:\n${subLines.map(s => `- ${s}`).join("\n")}`);
  if (findings && findings.trim()) {
    parts.push([
      `Findings from the checking step${findingsFile ? ` (${findingsFile})` : ""}:`,
      `<review-findings>\n${clipText(findings, FINDINGS_BYTES, `open ${findingsFile || "the review Run"} for the rest`)}\n</review-findings>`,
    ].join("\n"));
  }
  if (skills.length) parts.push(skillsBlock(skills));
  if (roleLine) parts.push(roleLine);
  const resultContract = WorkflowContext.resultContractSays({
    workflow,
    step,
    stepIndex,
    hasPriorSubstantive,
    isLoopReplacement,
  });
  if (resultContract) parts.push(resultContract);
  return parts.filter(Boolean).join("\n\n");
}
function reviewSays({
  workflow,
  step,
  stepIndex = 0,
  totalSteps = 1,
  request = "",
  workFiles = [],
  subLines = [],
  lineFile = "",
  skills = [],
  secondOpinions = [],
  challengers = secondOpinions,
  roleLine = "",
  market = false,
  limitRetryFile = "",
} = {}) {
  const parts = [];
  if (market) parts.push(MARKET_NOTICE);
  parts.push(`PenEcho continues the workflow "${workflow.name}" on this Task: step ${stepIndex + 1} of ${totalSteps}, ${step.name}.`);
  if (step.brief) parts.push(step.brief);
  if (limitRetryFile) {
    parts.push(`Continue from where this stopped; an earlier attempt did not finish: ${limitRetryFile}`);
  }
  if (request) parts.push(requestBlock(request, lineFile));
  const doneLines = [];
  if (workFiles.length === 1) {
    doneLines.push(`What was done: the Run's result is in ${workFiles[0]}. Look at the real thing (the files, rendered page, slides, or diff), not only at what the result claims.`);
  } else if (workFiles.length > 1) {
    doneLines.push(`What was done (look at the real files, pages, or diffs, not only what each result claims):\n${workFiles.map(f => `- ${f}`).join("\n")}`);
  }
  if (subLines.length) {
    doneLines.push(`Parts of it were done on Subtasks; each one's Task file names its Runs:\n${subLines.map(s => `- ${s}`).join("\n")}`);
  } else {
    doneLines.push("The checked steps have no completed Subtasks to review.");
  }
  if (doneLines.length) parts.push(doneLines.join("\n"));
  parts.push("Review the checked steps of this workflow run and their completed parts only. Leave Subtasks from previous runs and unfinished parts out of the review.");
  // Before the reviewer's rules, so "change nothing" and the severity tags have the last word.
  if (skills.length) parts.push(skillsBlock(skills));
  for (const so of challengers) {
    parts.push(`<second-opinion name="${so.name}">\n${so.brief}\n</second-opinion>`);
  }
  if (roleLine) parts.push(roleLine);
  parts.push(REVIEW_RULES_TEXT);
  return parts.filter(Boolean).join("\n\n");
}

module.exports = { selectForAgent, activeWorkflowPath, listSays, allFileContent, activeFileContent, stepSays, reviewSays };
