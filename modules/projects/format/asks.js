"use strict";
// Adding to a Line: Asks, answers, notes, and what was asked so far.
const L = require("../layout.js");
const { YOURS, safeWords } = require("./words.js");
const { formatFrontLine, setFront, splitFront } = require("./front.js");
const { AGENT_LIKE } = require("./steps.js");
const { firstPara, isSentAsk, isUnsent, renderSteps, withoutLinkLines } = require("./step-list.js");
const { withoutTasks } = require("./tasks.js");
const { updateSteps, workStep } = require("./line.js");
const { takeMeta } = require("./meta.js");

function initialLine({ title, id, status = "not-started", who, branch, base, newBranchFrom, git, area, labels, priority, created, source, code, steps, parent, titleBy }) {
  const meta = [
    formatFrontLine("id", id),
    formatFrontLine("status", status),
    who ? formatFrontLine("who", `@${who}`) : "",
    parent ? formatFrontLine("parent", parent) : "",
    titleBy ? formatFrontLine("title by", titleBy) : "",
    branch ? formatFrontLine("branch", branch) : "",
    base ? formatFrontLine("base", base) : "",
    newBranchFrom ? formatFrontLine("new branch from", newBranchFrom) : "",
    git ? formatFrontLine("git", git) : "",
    area ? formatFrontLine("area", area) : "",
    labels?.length ? formatFrontLine("labels", labels.join(", ")) : "",
    priority ? formatFrontLine("priority", priority) : "",
    created ? formatFrontLine("created", created) : "",
    source ? formatFrontLine("source", source) : "",
    code ? formatFrontLine("code", code) : "",
  ].filter(Boolean).join("\n");
  return `---\n${meta}\n---\n\n# ${title}\n\n${renderSteps(steps)}`;
}
// A note someone handed over keeps all its words, with the request added below them.
function noteToLine(md, { id, status = "not-started", who, branch, base, area, labels, priority, created, source, code, steps, title }) {
  const front = { id, status, who:who ? `@${who}` : null, branch, base, area, labels:labels?.join(", "), priority, created, source, code };
  const body = /^# /m.test(splitFront(md).body) ? md : `# ${title}\n\n${md}`;
  return `${setFront(body, front).trimEnd()}\n\n${renderSteps(steps)}`;
}
// Words said while the agent is busy wait right after its work. Otherwise they go before the work that is about to start, so that work answers them too.
// Background Orchestrator review nodes are not the Line's own open work, so new Asks never splice above an unfinished review.
function insertAsk(md, ask, { running = false } = {}) {
  return updateSteps(md, steps => {
    const open = steps.findIndex(s => !s.done && s.kind !== "merge" && s.kind !== "orch-review");
    if (open < 0) { const merge = steps.findIndex(s => !s.done && s.kind === "merge"); steps.splice(merge < 0 ? steps.length : merge, 0, ask); return; }
    if (running || steps[open].took) { let at = open + 1; while (steps[at]?.kind === "ask") at++; steps.splice(at, 0, ask); return; }
    steps.splice(open, 0, ask);
  });
}
// A step that stopped to wait for you has been answered. It is done, and the same kind of step carries on after your words.
function answerWait(md, who = "") {
  return updateSteps(md, steps => {
    const open = steps.findIndex(s => !s.done && s.kind !== "merge" && s.kind !== "orch-review"), step = steps[open];
    if (!step?.wait || !step.took || steps[open + 1]?.kind !== "ask") return;
    step.done = true;
    let at = open + 1; while (steps[at]?.kind === "ask") at++;
    steps.splice(at, 0, workStep({ kind:step.kind, who:who || step.who, wait:true }));
  });
}
// An agent that stopped on a question of its own has its answer. That work is done, and the same kind of work carries on after your words,
// by the agent the line was just handed to, if any. The stopped Work keeps its own agent.
// Never steal Asks that belong to an already-queued following Work (nor cross unsent draft Asks).
function carryOn(md, who = "", { afterAsks = true, reply = null, stepId = "" } = {}) {
  return updateSteps(md, steps => {
    const open = stepId ? steps.findIndex(s => s.id === stepId) : steps.findIndex(s => !s.done && s.kind !== "merge" && s.kind !== "orch-review");
    const step = steps[open];
    if (!step) return;
    if (step.done) {
      let at = steps.findIndex(s => isUnsent(s) || (!s.done && s.kind === "merge"));
      if (at < 0) at = steps.length;
      steps.splice(at, 0, ...(reply ? [reply] : []), workStep({ kind:step.kind, who:who || step.who, wait:step.wait, replaces:step.id }));
      return;
    }
    step.done = true;
    let at = open + 1;
    if (afterAsks) {
      while (steps[at]?.kind === "ask" && isSentAsk(steps[at])) at++;
      // If those sent Asks are immediately followed by a queued agent Work, they belong to that queued Work, not this continuation.
      if (at < steps.length && AGENT_LIKE(steps[at])) at = open + 1;
    }
    steps.splice(at, 0, ...(reply ? [reply] : []), workStep({ kind:step.kind, who:who || step.who, wait:step.wait, replaces:step.id }));
  });
}
// The asks a step answers: for a replacement Work (`replaces`), resolve the source Work's asks first
// and append any direct/trailing feedback asks owned by this step (deduplicated, never stealing asks owned by a following Work).
function asksFor(steps, step, seen = new Set()) {
  let at = steps.indexOf(step);
  if (at < 0 && step?.id) at = steps.findIndex(s => s.id === step.id);
  if (at < 0) return [];
  const own = [];
  for (let i = at - 1; i >= 0 && steps[i].kind === "ask"; i--) own.unshift(steps[i]);
  const trailing = [];
  let after = at + 1;
  while (after < steps.length && steps[after].kind === "ask") { trailing.push(steps[after]); after++; }
  if (trailing.length && !(after < steps.length && AGENT_LIKE(steps[after]))) own.push(...trailing);
  const direct = own.filter(a => isSentAsk(a) && !a.answered);
  if (step.replaces && !seen.has(step.id)) {
    seen.add(step.id);
    const source = steps.find(s => s.id === step.replaces && AGENT_LIKE(s));
    if (source) {
      const inherited = asksFor(steps, source, seen);
      const inheritedIds = new Set(inherited.map(a => a.id));
      return [...inherited, ...direct.filter(a => !inheritedIds.has(a.id))];
    }
  }
  return direct;
}
const SUMMARY_MAX = 600;
function summaryOf(text) {
  // A task section is shown as cards, so it is not the summary of the Work too.
  const para = firstPara(withoutLinkLines(withoutTasks(takeMeta(text).text))), short = para.length > SUMMARY_MAX ? `${para.slice(0, SUMMARY_MAX - 1).replace(/\s+\S*$/, "")}…` : para;
  return safeWords(short);
}
const detailPath = L.detailPath;
// What came of a step, as it reads in the Topic: a few words, its pictures, and a link to the whole of it.
function closeStep(step, { slug, took, summary, hasDetail = true, done = true }) {
  const paras = String(step.body || "").split(/\n\s*\n/).map(x => x.trim()).filter(Boolean).filter(x => !/^\[details\]\(/i.test(x) && x !== summary), link = hasDetail ? `[Details](${L.detailHref(slug, step.id)})` : "";
  step.done = done;
  if (took) step.took = took;
  step.body = [summary, ...paras, link].filter(Boolean).join("\n\n");
  return step;
}
// What a Work is to a challenge, from the Ask PenEcho wrote for it: { role:"brief" } is the Challenger's own Work, { role:"feedback" } the
// Work that takes its findings; `work` is the Work that was challenged and `names` the Challengers. null for any other Work.
function challengeOf(steps, step) {
  if (!step || !AGENT_LIKE(step)) return null;
  const ask = asksFor(steps, step).filter(a => a.challenge).at(-1);
  return ask ? { ...ask.challenge, names:ask.challengers || [], ask:ask.id } : null;
}
function workflowOf(steps, step) {
  if (!step || !AGENT_LIKE(step)) return null;
  const ask = asksFor(steps, step).filter(a => a.workflow).at(-1);
  return ask ? { ...ask.workflow, ask:ask.id } : null;
}
// Finished agent Works whose open Markdown questions have been superseded by a newer turn on the Line:
// - A later sent person Ask (not a workflow step or Challenger relay, and not unsent) followed by a
//   completed non-replaces Work (`done && !off && !replaces`) supersedes every earlier finished Work
//   (`index < askIndex`).
// - A later completed replacement Work (`done && !off && replaces`) supersedes only the Work it replaced.
// Active (`!done`) Works, sibling Works under the same Ask, and sibling Works alongside another
// sibling's targeted `replaces` answer are never marked superseded.
function supersededQuestionWorks(steps = []) {
  const list = Array.isArray(steps) ? steps : [];
  const superseded = new Set();
  let lastSupersedingAsk = -1;
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    if (!AGENT_LIKE(s) || !s.done || s.off) continue;
    if (s.replaces) {
      const orig = list.find(w => w.id === s.replaces && AGENT_LIKE(w) && w.done);
      if (orig) superseded.add(orig.id);
      continue;
    }
    let askAt = -1;
    for (let j = i - 1; j >= 0; j--) {
      const prev = list[j];
      if (prev.kind === "ask") {
        if (isSentAsk(prev) && !prev.workflow && !prev.challenge) askAt = j;
        continue;
      }
      if (YOURS.has(prev.kind) || prev.kind === "orch-review") continue;
      break;
    }
    if (askAt > lastSupersedingAsk) lastSupersedingAsk = askAt;
  }
  if (lastSupersedingAsk >= 0) {
    for (let i = 0; i < lastSupersedingAsk; i++) {
      const s = list[i];
      if (AGENT_LIKE(s) && s.done) superseded.add(s.id);
    }
  }
  return superseded;
}
// Resolve which agent Work owns a Line-level `## Questions for you` entry.
function questionOwnerId(q, agentWorks = []) {
  const works = Array.isArray(agentWorks) ? agentWorks : [];
  const byId = new Map(works.map(s => [s.id, s]));
  if (q.workId) return byId.has(q.workId) ? q.workId : "";
  if (q.inlineWorkId && byId.has(q.inlineWorkId) && (!q.explicitAuthor || byId.get(q.inlineWorkId)?.who === q.explicitAuthor)) return q.inlineWorkId;
  if (q.explicitAuthor) {
    const byAgent = works.filter(w => w.who === q.explicitAuthor);
    const active = byAgent.filter(w => !w.done && !w.off);
    const picked = active.length > 1 ? null : active[0] || [...byAgent].reverse().find(w => !w.off) || byAgent.at(-1);
    return picked?.id || "";
  }
  const active = works.filter(w => !w.done && !w.off);
  const picked = active.length > 1 ? null : active[0] || [...works].reverse().find(w => !w.off) || works.at(-1);
  return picked?.id || "";
}

module.exports = { initialLine, noteToLine, insertAsk, answerWait, carryOn, asksFor, summaryOf, detailPath, closeStep, challengeOf, workflowOf, supersededQuestionWorks, questionOwnerId };
