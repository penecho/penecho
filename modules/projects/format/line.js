"use strict";
// One Line, one file.
const { DECIDED, FINISHED, HANDOFFS, QUESTIONS, hashText, safeWords } = require("./words.js");
const { nowLabel } = require("./times.js");
const { splitFront } = require("./front.js");
const { allSectionTexts, findSections, scanTopHeadings } = require("./sections.js");
const { AGENT_LIKE, normalizeWho } = require("./steps.js");
const { isHeldLine } = require("./held.js");
const { AUTO_ASK, FINISHED_ASK, MANUAL_STEP_1, NOT_SENT, ORCH_ASK, isSentAsk, isUnsent, renderSteps, setAbove, splitSteps, stepLineRange } = require("./step-list.js");
const { identifyQuestions, parseQuestions, renderQuestions } = require("./questions.js");
const { PARTS, parseParts } = require("./meta.js");

function updateSteps(md, change) {
  const source = scanTopHeadings(md), { before, steps } = splitSteps(md, source);
  const original = renderSteps(steps);
  change(steps);
  // A deleted Work's number is never given to a later one, whose ratings, tokens and sessions are kept under it.
  const lastWork = Number(splitFront(md).front["last work"]) || 0;
  if (lastWork) {
    let high = Math.max(lastWork, ...steps.filter(s => s.kind === "work").map(s => s.num || 0));
    for (const s of steps) if (s.kind === "work" && !s.num) s.num = ++high;
  }
  if (original === renderSteps(steps)) return md;
  const next = `${before.trimEnd()}\n\n${renderSteps(unsentLast(steps))}`;
  const heads = source.heads, first = heads.find(h => h.kind === "step");
  if (!first || !heads.some(h => h.at > first.at && h.kind === "above" && h.name === QUESTIONS)) return next;
  return setAbove(next, QUESTIONS, renderQuestions(parseLine(md).questions));
}
function finishUnsentAsk(md, id) {
  const range = stepLineRange(md, id);
  if (!range || !isUnsent(range.step)) return null;
  const { lines, protectedLines } = scanTopHeadings(md);
  const heading = range.startLine - 1;
  lines[heading] = lines[heading].replace(/ · Not sent(\s*)$/, ` · ${FINISHED_ASK}$1`);
  return lines.filter((line, i) => i <= heading || i >= range.endLine || protectedLines.has(i) || !isHeldLine(line)).join("\n");
}
function unsentLast(steps) {
  const waiting = steps.filter(isUnsent);
  if (!waiting.length) return steps;
  const rest = steps.filter(s => !isUnsent(s)), at = rest.findIndex(s => !s.done && s.kind === "merge");
  rest.splice(at < 0 ? rest.length : at, 0, ...waiting);
  return rest;
}
const AGENT_STEPS = new Set(["work", "grill", "prototype", "review", "discuss", "spec", "build", "check", "read", "outline", "slides", "draft", "deploy"]);
const openSteps = steps => steps.filter(s => !s.done && s.kind !== "merge" && s.kind !== "orch-review");
const wantsWork = steps => {
  const rest = steps.filter(s => (s.kind !== "ask" || (isSentAsk(s) && !s.answered)) && s.kind !== "note" && s.kind !== "canvas" && s.kind !== "orch-review" && (s.done || s.kind === "merge"));
  return !openSteps(steps).length && rest[rest.length - 1]?.kind === "ask";
};
function cleanLegacyWhy(why) {
  const text = String(why || "").trim();
  if (!text) return null;
  if (/^not started\.\s*resume\b/i.test(text)) return text.replace(/^not started\.\s*resume\b/i, "Not started. Start");
  if (/^paused by you$/i.test(text)) return "Stopped by you";
  return text;
}
// Shared normalization rule for legacy `status: paused` (used by parseLine, V1 upgrade, and reopen).
function normalizeLegacyStatus({ status, why = "", front = {}, steps = [], questions = [], started = null } = {}) {
  const raw = String(status || "not-started").toLowerCase();
  const cleanWhy = cleanLegacyWhy(why);
  if (raw !== "paused") return { status:raw, why:why ? String(why) : null };
  const open = openSteps(steps);
  if (open.length) {
    const first = open[0];
    if (!AGENT_STEPS.has(first.kind) || first.who === "you") {
      return { status:"waiting", why:cleanWhy || `${first.label} is yours to do` };
    }
  }
  // Pending decisions always take precedence over legacy "Not started" reasons or awaiting first Work.
  if (questions.length) {
    return { status:"waiting", why:cleanWhy && !/^not started\b/i.test(cleanWhy) ? cleanWhy : "Your answer" };
  }
  if (open.length) {
    if (/^not started/i.test(String(why || "")) || started === false) {
      return { status:"not-started", why:cleanWhy };
    }
    return { status:"stopped", why:cleanWhy };
  }
  if (wantsWork(steps)) return { status:"not-started", why:cleanWhy };
  if (steps.some(isUnsent)) return { status:"waiting", why:cleanWhy || NOT_SENT };
  if (front["merge into"]) return { status:"ready", why:`Not merged into ${front["merge into"]} yet` };
  if (!steps.some(s => s.kind === "ask" || AGENT_LIKE(s))) return { status:"notes", why:null };
  return { status:"done", why:null };
}
// A knowledge Topic or the project's understanding may say where it stands, but it is never a Line.
const isLineFront = front => "status" in front && !/^(?:topic|project-understanding)$/i.test(String(front.record_type || "").trim());
// Everything PenEcho needs from a Line's file. Anything without a status is a note.
function parseLine(md) {
  const { front:rawFront, body } = splitFront(md), source = scanTopHeadings(body), { before, steps } = splitSteps(body, source), asks = steps.filter(s => s.kind === "ask");
  const docMeeting = String(rawFront.meeting || "").trim();
  if (docMeeting) steps.forEach(s => { if (s.kind === "meeting" && !s.meetingId) s.meetingId = docMeeting; });
  const fallbackFrom = normalizeWho(rawFront.who)
    || steps.find(s => !s.done && AGENT_STEPS.has(s.kind) && s.who && s.who !== "you")?.who
    || [...steps].reverse().find(s => AGENT_STEPS.has(s.kind) && s.who && s.who !== "you")?.who
    || "agent";
  const frontLines = String(md).slice(0, String(md).length - body.length).split("\n").length - 1;
  const rawStatus = String(rawFront.status || "not-started").toLowerCase();
  const docFinished = FINISHED.has(rawStatus);
  const stepHeads = [];
  for (let i = 0, si = 0; i < source.heads.length; i++) {
    const h = source.heads[i];
    if (h.kind === "step") stepHeads.push({ h, step:steps[si++] });
  }
  const firstStepAt = stepHeads[0]?.h.at ?? Infinity;
  const rawQuestions = findSections(body, QUESTIONS, source).flatMap(({ lines, at, end, protectedLines }) => {
    const parsed = parseQuestions(lines.slice(at + 1, end).join("\n"), { fallbackText:rawFront.why, fallbackFrom, lineOffset:at + 1, protectedLines });
    if (at <= firstStepAt) return parsed;
    const adjacentWork = stepHeads.filter(x => x.h.at < at && AGENT_LIKE(x.step)).map(x => x.step).at(-1) || null;
    if (!adjacentWork) return parsed;
    const worksAfter = stepHeads.filter(x => x.h.at > at && AGENT_LIKE(x.step)).map(x => x.step);
    return parsed.filter(q => {
      if (q.workId) return true;
      const ownerAgent = q.explicitAuthor || adjacentWork.who || "";
      const superseded = docFinished && worksAfter.some(w => w.done && !w.off && (!ownerAgent || w.who === ownerAgent));
      if (superseded) return false;
      if (!q.explicitAuthor || q.explicitAuthor === adjacentWork.who) q.inlineWorkId = adjacentWork.id;
      return true;
    });
  });
  const questions = identifyQuestions(rawQuestions);
  for (const q of questions) q.optionLines = q.optionLines.map(n => n + frontLines);
  const questionRev = hashText(JSON.stringify([rawFront.why || "", steps.find(s => !s.done && s.kind !== "merge" && s.kind !== "orch-review")?.id || "", questions.map(({ id, workId, inlineWorkId, text, from, explicitAuthor, options, checkedOptions }) => [id, workId || "", inlineWorkId || "", text, from, explicitAuthor, options, checkedOptions])]));
  const normalized = normalizeLegacyStatus({ status:rawFront.status || "not-started", why:rawFront.why || "", front:rawFront, steps, questions });
  const front = { ...rawFront };
  if (String(rawFront.status || "").toLowerCase() === "paused") {
    if (normalized.why) front.why = normalized.why; else delete front.why;
  }
  const status = normalized.status;
  return {
    front,
    isLine:isLineFront(front),
    title:(before.match(/^# (.+)$/m) || [])[1]?.trim() || front.topic || "",
    status,
    steps, asks, questionRev,
    words:asks[0]?.text ?? null,
    pictures:steps.flatMap(s => s.pictures),
    questions,
    decided:String(allSectionTexts(body, DECIDED, source) || "").split("\n").map(line => line.match(/^\s*[-*]\s+(.+?)\s+\*\*(.+?)\*\*\s*$/)).filter(Boolean).map(m => ({ text:m[1], answer:m[2] })),
    handoffs:String(allSectionTexts(body, HANDOFFS, source) || "").split("\n").map(line => line.match(/^>\s*@(\S+)\s+to\s+@(\S+):\s*(.+)$/)).filter(Boolean).map(m => ({ from:normalizeWho(m[1]), to:normalizeWho(m[2]), text:m[3] })),
    parts:parseParts(allSectionTexts(body, PARTS, source)),
    parent:String(front.parent || "").trim(),
    hasStatus:/<!-- status:/.test(body),
  };
}
const topicFingerprint = doc => ({ asks:doc.asks.filter(isSentAsk).map(a => hashText(a.text)) });
function askStep({ words, refs = [], when = "", via = "", taskMode = "", orchestrate = false, autoPick = false, manualStep1 = false }) {
  return { kind:"ask", num:0, done:true, who:"you", took:"", when:when || nowLabel(), via, wait:false, body:[safeWords(String(words ?? "").trim()), ...refs, orchestrate ? ORCH_ASK : "", autoPick ? AUTO_ASK : "", manualStep1 ? MANUAL_STEP_1 : "", ["new", "continue"].includes(taskMode) ? `<!-- penecho-task: ${taskMode} -->` : ""].filter(Boolean).join("\n\n") };
}
// A note is your words on the line, read by nobody unless you ask. A Canvas is a drawing, kept beside its picture so it opens again as you left it.
function noteStep({ words, refs = [], when = "" }) {
  return { kind:"note", num:0, done:true, who:"you", took:"", when:when || nowLabel(), via:"", wait:false, body:[safeWords(String(words ?? "").trim()), ...refs].filter(Boolean).join("\n\n") };
}
// A meeting: its title, when, how long, its gist, its minutes beside the line, and the pictures of MeetCue's diagrams.
function meetingStep({ title, when = "", length = "", gist = "", minutes, meetingId = "", pictures = [] }) {
  const head = [`**${String(title || "Meeting").replace(/\*/g, "").trim()}**`, when, length].filter(Boolean).join(" · ");
  const meta = /^[A-Za-z0-9-]{1,80}$/.test(String(meetingId || "")) ? `<!-- penecho-meeting: ${meetingId} -->` : "";
  const pics = pictures.map(p => `![${String(p.title || "Diagram").replace(/[\[\]\n]/g, " ").trim()}](${p.picture})`).join("\n");
  return { kind:"meeting", num:0, done:true, who:"you", took:"", when:nowLabel(), via:"", wait:false, body:[head, safeWords(String(gist || "").trim()), `[Minutes](${minutes})`, pics, meta].filter(Boolean).join("\n\n") };
}
function canvasStep({ picture, title = "Drawing", words = "", when = "" }) {
  return { kind:"canvas", num:0, done:true, who:"you", took:"", when:when || nowLabel(), via:"", wait:false, body:[`![${String(title).replace(/[\[\]]/g, "")}](${picture})`, safeWords(String(words ?? "").trim())].filter(Boolean).join("\n\n") };
}
// Your own words and drawings go after everything else that is done, before an Ask still waiting to be sent and a merge still to come.
function addYours(md, step) {
  return updateSteps(md, steps => {
    const at = steps.findIndex(s => isUnsent(s) || (!s.done && s.kind === "merge"));
    steps.splice(at < 0 ? steps.length : at, 0, step);
  });
}
const workStep = ({ kind = "work", who = "", wait = false, done = false, took = "", body = "", replaces = "" } = {}) => ({
  kind, num:0, done, who, took, when:"", via:"", wait,
  body:[String(body || "").trim(), replaces && /^[a-z0-9-]+$/.test(replaces) ? `<!-- penecho-replaces: ${replaces} -->` : ""].filter(Boolean).join("\n\n"),
});

module.exports = { AGENT_STEPS, openSteps, wantsWork, cleanLegacyWhy, normalizeLegacyStatus, isLineFront, parseLine, topicFingerprint, askStep, noteStep, meetingStep, canvasStep, addYours, workStep, updateSteps, finishUnsentAsk };
