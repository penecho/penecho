"use strict";
// Reading and changing the steps of a Line.
const { KIND_LABELS, YOURS } = require("./words.js");
const { removeAllSections, scanTopHeadings } = require("./sections.js");
const { MEETING_VIA, NUMBERED, REVIEW_OF, isLinkOnly, linksIn, numberSteps, stepFromHead } = require("./steps.js");
const { isCanvasLine, isReferLine, refersIn } = require("./marks.js");
const { isMakeLine, makeOfBody } = require("./make.js");
const { CHALLENGE, LEGACY_PANEL_MARK, WORKFLOW_MARK, WORKFLOW_PICK, challengeOfBody, challengersOfBody, isChallengerLine, isSkillLine, skillsOfBody, workflowOfBody, workflowPickOfBody } = require("./helpers.js");
const { canvasOfBody, fromOfBody, heldOfBody, isFromLine, isHeldLine } = require("./held.js");
const { withoutTasks } = require("./tasks.js");

const TASK_MODE = /^<!-- penecho-task: (new|continue) -->$/;
const DRAFT_ID = /^<!-- penecho-draft: ([A-Za-z0-9-]{1,80}) -->$/;
const REPLACES = /^<!-- penecho-replaces: ([a-z0-9-]+) -->$/;
const IMPORT_EVENT = /^<!-- penecho-import(?:-through)?: [a-f0-9]{64} -->$/;
const MEETING_META = /^<!-- penecho-meeting: ([A-Za-z0-9-]{1,80}) -->$/;
// An Ask on a regular Line sent to the Orchestrator: the Work that answers it follows the Orchestrator's rules.
const ORCH_ASK = "<!-- penecho-orchestrate -->";
// An Ask sent on Autopilot with no model picked by hand: its Work starts on the workflow and model PenEcho chooses for it (autopilot.js).
const AUTO_ASK = "<!-- penecho-autopilot -->";
// A model chosen for this Autopilot Ask carries out the first workflow step in its own Work.
const MANUAL_STEP_1 = "<!-- penecho-autopilot-step-1 -->";
// An Ask whose Work was deleted (PE-1144): no later Work takes it as its own.
const ANSWERED_MARK = "<!-- penecho-answered -->";
const ORCH_REVIEW_DATA = /^<!-- penecho-orch-review: (\{.*\}) -->$/m;
const withoutRefers = text => String(text || "").split("\n").filter(line => !isReferLine(line) && !isCanvasLine(line) && !isMakeLine(line) && !isChallengerLine(line) && !isSkillLine(line) && !CHALLENGE.test(line) && !WORKFLOW_MARK.test(line) && !WORKFLOW_PICK.test(line) && !LEGACY_PANEL_MARK.test(line) && !isHeldLine(line) && !isFromLine(line) && !TASK_MODE.test(line) && !DRAFT_ID.test(line) && !REPLACES.test(line) && !IMPORT_EVENT.test(line) && !MEETING_META.test(line) && line !== ANSWERED_MARK && line !== ORCH_ASK && line !== AUTO_ASK && line !== MANUAL_STEP_1 && !REVIEW_OF.test(line)).join("\n");
const withoutLinkLines = text => withoutRefers(text).split("\n").filter(line => !isLinkOnly(line)).join("\n").trim();
const firstPara = text => {
  const paras = String(text || "").trim().split(/\n\s*\n/).map(p => p.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (paras.length > 1 && /^waiting\s+(?:for|on)\b[^.!?。！？]{0,120}[.!?。！？]?$/i.test(paras[0])) return paras[1];
  return paras[0] || "";
};
function fill(step) {
  step.taskMode = String(step.body || "").split("\n").map(line => line.match(TASK_MODE)?.[1]).find(Boolean) || "";
  step.draftId = String(step.body || "").split("\n").map(line => line.match(DRAFT_ID)?.[1]).find(Boolean) || "";
  step.replaces = String(step.body || "").split("\n").map(line => line.match(REPLACES)?.[1]).find(Boolean) || "";
  step.meetingId = String(step.body || "").split("\n").map(line => line.match(MEETING_META)?.[1]).find(Boolean) || "";
  step.reviewOf = step.reviewOf || String(step.body || "").split("\n").map(line => line.match(REVIEW_OF)?.[1]).find(Boolean) || "";
  step.answered = step.kind === "ask" && String(step.body || "").split("\n").includes(ANSWERED_MARK);
  step.orchestrate = step.kind === "ask" && String(step.body || "").split("\n").includes(ORCH_ASK);
  step.autoPick = step.kind === "ask" && String(step.body || "").split("\n").includes(AUTO_ASK);
  step.manualStep1 = step.kind === "ask" && String(step.body || "").split("\n").includes(MANUAL_STEP_1);
  step.text = withoutLinkLines(step.body);
  step.out = YOURS.has(step.kind) ? "" : firstPara(withoutTasks(step.text));
  step.refers = step.kind === "ask" || step.kind === "note" ? refersIn(step.body) : [];
  step.canvas = step.kind === "ask" ? canvasOfBody(step.body) : null;
  step.make = step.kind === "ask" ? makeOfBody(step.body) : null;
  step.held = step.kind === "ask" ? heldOfBody(step.body) : null;
  step.challengers = step.kind === "ask" ? challengersOfBody(step.body) : [];
  step.skills = step.kind === "ask" ? skillsOfBody(step.body) : [];
  step.challenge = step.kind === "ask" ? challengeOfBody(step.body) : null;
  step.workflow = step.kind === "ask" ? workflowOfBody(step.body) : null;
  step.workflowPick = step.kind === "ask" ? workflowPickOfBody(step.body) : "";
  step.from = fromOfBody(step.body);
  const links = linksIn(withoutRefers(step.body));
  step.pictures = links.filter(link => link.image);
  step.files = links.filter(link => !link.image && !/^details$/i.test(link.name));
  // Where its detail file is, as its own link says: a step merged in from another line keeps the file it had there.
  step.detailHref = links.find(link => !link.image && /^details$/i.test(link.name) && /^[^:]+\.md$/.test(link.href))?.href || "";
  return step;
}
function splitSteps(md, source = scanTopHeadings(md)) {
  const { lines, heads } = source;
  const firstStepIdx = heads.findIndex(h => h.kind === "step");
  if (firstStepIdx < 0) return { before:lines.join("\n"), steps:[] };
  let before = lines.slice(0, heads[firstStepIdx].at).join("\n");
  const steps = [];
  for (let i = firstStepIdx; i < heads.length; i++) {
    const h = heads[i], end = heads[i + 1]?.at ?? lines.length;
    const chunk = lines.slice(h.at, end).join("\n");
    if (h.kind === "step") steps.push(stepFromHead(h.m, lines.slice(h.at + 1, end).join("\n").trim()));
    else if (h.kind === "above") before += "\n" + chunk;
    else steps.at(-1).body += "\n\n" + chunk;
  }
  return { before, steps:numberSteps(steps).map(fill) };
}
function stepLineRange(md, id) {
  const { lines, heads } = scanTopHeadings(md);
  const stepEntries = [];
  for (let i = 0; i < heads.length; i++) {
    const h = heads[i];
    if (h.kind !== "step") continue;
    const end = heads[i + 1]?.at ?? lines.length;
    stepEntries.push({ step:stepFromHead(h.m, lines.slice(h.at + 1, end).join("\n").trim()), startLine:h.at + 1, endLine:end });
  }
  const numbered = numberSteps(stepEntries.map(x => x.step));
  const idx = numbered.findIndex(s => s.id === id);
  if (idx < 0) return null;
  return { step: numbered[idx], startLine: stepEntries[idx].startLine, endLine: stepEntries[idx].endLine };
}
function stepHead(step) {
  if (step.kind === "meeting") return `## Note${step.when ? ` · ${step.when}` : ""} · ${MEETING_VIA}`;
  const name = KIND_LABELS[step.kind] || "Work", number = step.kind === "orch-review" ? "" : NUMBERED.has(step.kind) || step.num > 1 ? ` ${step.num}` : "";
  if (YOURS.has(step.kind)) return `## ${name}${[step.when, step.via].filter(Boolean).map(x => ` · ${x}`).join("")}`;
  return `## [${step.done ? "x" : " "}] ${name}${number}${[step.who && `@${step.who}`, step.took, step.wait ? "wait" : "", step.via, step.off].filter(Boolean).map(x => ` · ${x}`).join("")}`;
}
const renderStep = step => `${stepHead(step)}\n${step.body ? `\n${step.body.trim()}\n` : ""}`;
const renderSteps = steps => numberSteps(steps).map(renderStep).join("\n");
// An Ask that has reached no agent yet says so in its heading, so it reads the same in any Markdown viewer. It waits at the end of the line.
const NOT_SENT = "Not sent";
const isUnsent = step => step?.kind === "ask" && step.via === NOT_SENT;
// A person can certify work completed elsewhere without inventing an agent run.
const FINISHED_ASK = "Finished & reviewed";
const isFinishedAsk = step => step?.kind === "ask" && step.via === FINISHED_ASK;
const isSentAsk = step => step?.kind === "ask" && !isUnsent(step) && !isFinishedAsk(step);
function setAbove(md, name, text) {
  const clean = removeAllSections(md, name);
  if (text == null) return clean;
  const eol = md.includes("\r\n") ? "\r\n" : "\n";
  const { lines, heads, protectedLines } = scanTopHeadings(clean);
  const step = heads.find(h => h.kind === "step");
  let at = step?.at ?? lines.length;
  // Insert before a protected tail, which may be an unfinished fence or result.
  while (at > 0 && (protectedLines.has(at - 1) || !lines[at - 1].trim())) at--;
  const block = [`## ${name}`, "", ...String(text).trim().split(/\r?\n/), ""].join(eol);
  const prefix = lines.slice(0, at).join("\n");
  while (at < lines.length && !lines[at].trim() && !protectedLines.has(at)) at++;
  const suffix = lines.slice(at).join("\n");
  return (prefix ? prefix + (prefix.endsWith("\r") ? "\n" : eol) + eol : "") + block + (suffix ? eol + suffix : "");
}

module.exports = { ORCH_ASK, AUTO_ASK, MANUAL_STEP_1, ANSWERED_MARK, ORCH_REVIEW_DATA, withoutLinkLines, firstPara, splitSteps, stepLineRange, stepHead, renderStep, renderSteps, NOT_SENT, isUnsent, FINISHED_ASK, isFinishedAsk, isSentAsk, setAbove };
