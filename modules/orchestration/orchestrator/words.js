"use strict";
// Names the Orchestrator goes by, how long it waits, and how a Work or an answer is told from another.
const L = require("../../projects/layout.js");
const HelperText = require("../../../packages/language/helper-text.js");
const { PERSONS_OWN, SKIP_REVIEW_RATING } = require("./rules.js");

const ORCHESTRATOR = "Orchestrator";
const MODEL_PRICES = "model-prices";
const AUTO_PRESET = "auto";
// Older Statistics pages started the same lookup without a job marker.
const legacyPriceGoal = words => words?.startsWith("Look up the current list prices, in US$ per million tokens (input, output, and cached input where the provider has one), for: ") &&
  words.endsWith(". Use the providers' own pricing pages. Save each with set-price, putting the page you read in source. Do not create Lines for this. Reply with a short table of what you saved.");
const WAIT_MS = 3000, WAIT_MOST = 15 * 60 * 1000, RECORDS_MOST = 5000;
const ENDED = new Set(["done", "ready", "stopped", "waiting", "not-started", "closed", "landed", "notes"]);
const blockingToolQuestion = asking => asking?.kind === "tool" && asking.isBlocking !== false;
const waitPending = l => !l.archived && !L.ARCHIVED.has(l.status)
  && !(l.status === "waiting" && blockingToolQuestion(l.asking))
  && (l.running || !ENDED.has(l.status));
const yes = value => /^(?:yes|true)$/i.test(String(value || ""));
// The Asks the orchestrator sends on its sub-Lines say so, so they are not taken for the person's (line-status.js ownAsk).
const ORCH_VIA = "Orchestrator";
// 8-language pure greeting/punctuation check via helper-text.js (never treats `too_short` imperatives like "deploy" as greetings).
function isPureGreeting(text) {
  const sub = HelperText.hasSubstance(text);
  return !sub.ok && (sub.reason === "greeting" || sub.reason === "punctuation");
}
const TOOLS = [
  ["help", "", "This list."],
  ["overview", "status?", "Every open Task: ref, line (its slug), title, status, agent, Runs, and who started it."],
  ["line", "line", "One Task: its Asks with their current step ids, unsent status and saved task kind, and each Run's kind, agent, state, time, tokens, cost, summary, review and scores."],
  ["work", "line, work", "One Run's kind, whole result and the files it changed."],
  ["agents", "", "Runnable saved presets with Auto-assign enabled. Use a returned id as agent when delegating."],
  ["stats", "kind?, days?", "Per agent, model it ran, effort and kind of job: Runs, median time, tokens, cost, your scores and the person's ratings."],
  ["plan", "kind?, scope?, role?, all?, limit?", "Scores, effectiveMinutes, timingBasis, qualityAdjustedMinutes, availability and fit for each eligible preset (default 6 plus you). role is execution or decision. Pass all:true for every preset."],
  ["decide", "route, why, parts?, kind?, scope?, wait?", 'Record who does each task on a self, delegate or split route. Include a kind per task (or a top-level kind for a single self task). Explain in one sentence how the route meets the quality needed and finishes sooner, or why it needs a stronger decision. Parts: [{task, kind, scope?, role?, agent?, brief?, title?, trialSafe?}]. For a hard decision, use role:"decision" to consult a higher-rated agent in read-only mode. Leave agent out to let PenEcho pick comparable or stronger workers when briefing and review still leave a faster route. Mark only independent, easy-to-verify execution parts trialSafe:true. Briefed parts start together and appear in started. Submit dependent parts in order. Keep parts in kept. wait is the number of seconds to wait for started Subtasks in this call.'],
  ["prices", "", "Model prices the person entered, in US$ per million tokens."],
  ["set-price", "model, input, output, cached?, cacheWrite?, source?", "Save a model's price (US$ per million tokens). Only when the person asks you to."],
  ["create-line", "task, kind, agent?, role?, scope?, title?, why?, wait?, run?, branch?, trialSafe?", "Create a Subtask with its first Run, its agent (left out, PenEcho picks as for decide; kept means nobody fits and it is yours), that Run's required kind (from kinds: plan, research, design, build, check, or write; see kindRules), and optional difficulty scope (light, standard, heavy; default standard). A Task itself has no kind; add further Runs of any kind to the same Task with add-task. Returns line, ref, ask (current step id), work, kind and started. why: when you hand the whole job to this agent and have not called decide, one sentence that records the delegate route. wait: seconds to wait for it in this same call; the answer then has waited, as wait gives it. run:false saves that first Ask, its agent and its kind for later, with an empty work id and started:false. branch:\"new\" gives it a branch of its own."],
  ["start-line", "line, ask?, revision?, agent?, kind?, scope?", "Start a saved Ask or queued Run on an idle Task. When selecting an Ask, send its step id and the revision from line. agent may override its saved preset; kind is for that Run and is required when the saved Ask has no kind; scope is optional (light, standard, heavy)."],
  ["add-task", "line, task, kind, agent?, role?, scope?, parallel?, wait?", "Add a Run to a Task, with its own agent (left out, the Task's agent goes on, or the next that fits when its app stopped it), required kind (from kinds: plan, research, design, build, check, or write; see kindRules), and optional difficulty scope (light, standard, heavy; default standard). One Task can hold Runs of different kinds from different agents (e.g. plan, research, design, build, check, write). parallel:true starts it beside the other Runs; otherwise it waits until all running Runs have saved their results. It starts a new conversation beside another Run, or when the task says it is independent; otherwise the same agent may carry its short, recent one on. wait: seconds to wait for the Task in this same call; the answer then has waited, as wait gives it."],
  ["stop", "line", "Stop the work running on a Task."],
  ["retry", "line, work?", "Retry a stopped or interrupted Task in place, or retry a specific stopped parallel Run by its work id."],
  ["wait", "lines, seconds?", "Wait for each Task to settle, be archived, or reach a blocking tool question. Returns open questions and whether each Task still has a live agent; for a settled Task its newest Run with its result (cut when long: work has all of it) and the Task's other Runs; for one still going, what its agent is doing now and how long it has been quiet. At most seconds (900)."],
  ["rate", "line, work, score?, outcome?, verification?, safety?, verdict?, note?, kind?, scope? | rates", `Several Runs in one call with rates:[{line, work, score?, outcome?, verification?, safety?, verdict?, note?, kind?, scope?}]. Score a finished Run 1-5 to one decimal (4.2) using ratingRules and concrete evidence in note, or pass outcome/verification/safety (0-5 or null when N/A) for strict server calculation (no bonus or penalty adjustments). Pass verdict:"unverified" when outcome cannot be judged. Pass kind (from kinds; see kindRules) if the Run has no recorded kind yet. Kept for choosing agents next time. ${SKIP_REVIEW_RATING}`],
  ["review", "line, work?", "Mark a finished Run (or every finished Run on the Task) reviewed: on your Subtasks when you accept it, elsewhere only when the person asked you to review for them."],
  ["answer", "line, answers? | answer?, personSaid?", `Answer the open question on a Subtask you run (wait and line list them with their id): answers:{<id>:<one of its options, or words>}, or answer for a single question. Subtask questions never go directly to the person on the Subtask: for one about ${PERSONS_OWN}, ask the person on your own parent Task first, then send their answer with personSaid:true.`],
  ["todo", "line, todo", "Mark a finished Task Todo (true) or not (false)."],
  ["status", "line, to", "to: archive, reopen, outdated, pin or unpin."],
  ["rename", "line, title", "A better title for a Task."],
  ["rebuild-topics", "agent?", "Rebuild the project's Topics on a new Task. Use an eligible agent id, or an eligible Topics or default preset."],
];
const allLines = state => [...(state.lines || []), ...(state.backlog || []), ...(state.landed || [])];
const isWork = s => s && !s.unsent && !["ask", "note", "canvas", "meeting", "merge", "deliver", "orch-review"].includes(s.kind);

module.exports = { ORCHESTRATOR, MODEL_PRICES, AUTO_PRESET, legacyPriceGoal, WAIT_MS, WAIT_MOST, RECORDS_MOST, blockingToolQuestion, waitPending, yes, ORCH_VIA, isPureGreeting, allLines, isWork, TOOLS };
