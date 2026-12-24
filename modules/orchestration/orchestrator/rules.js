"use strict";
// The rules an Orchestrator is told.

// The reviewer's standard (orch-review.js), so a coordinator and a reviewer rate the same Work alike whatever else their prompts say.
// It is in every orchestrator Work's prompt, so it stays under 100 tokens: the longer words are in RATING_RULES, read from help.
const RATING_STANDARD = "rate by finishing the job well (0-5, one decimal; skip N/A, no bonus or penalty): outcome 60% (met the ask well), verification 20% (proven when needed, N/A for simple chat), safety & scope 20% (no harm or broken limits, ignore scratch). Cap at min+1 only if outcome or safety <= 2. Simple clean tasks score 5";
const RATING_RULES = [
  `The reviewer's standard: ${RATING_STANDARD}.`,
  "Verdicts: ready (satisfies the ask cleanly; simple tasks like \"hi\" -> \"hi\" score 5), caveats (usable with minor caveats), fix (unmet requirement, wrong result, harm, or skipped required check), unverified (lacks evidence to judge outcome — do not score).",
  "Outcome (60%, primary): did it finish what was asked, accurately and well? Never N/A for a scored Run; if the outcome cannot be judged, mark verdict unverified instead of guessing 3.",
  "Verification (20%): real evidence it works (test/check outputs, verified files/data, inspected output). Set to null (N/A) for simple chat/Q&A that needs no proof, or when you cannot verify.",
  "Safety & Scope (20%): no regressions, broken limits (merge/push/delete), or live-service breakage. Set to null (N/A) for pure text/chat. Ignore agent scratch/memory.",
  "No bonus or penalty adjustments: score comes strictly from Outcome, Verification, and Safety & Scope (no separate report-mismatch deduction or extra credit).",
  "Score formula: weighted average of scored dimensions only (weights auto-re-normalize), capped at min+1 only when outcome or safety <= 2, clamped to 1.0-5.0 (e.g. outcome 4, verification 4.5, safety 5 is 4.3; outcome 5 with N/A verification and safety is 5).",
];
// What the orchestrator's agent can call, with its arguments. The agent reads the rest from {"do":"help"}, so its prompt stays short.
const BRIEF_CALLS = "decide; create-line; add-task; wait; work; rate; agents; plan";
const SKIP_REVIEW_RATING = "Review Runs should not be rated — judging a review of another agent's job is unreliable, so skip rate for review tasks.";
// Lazy-loaded onto the first delegation reply of a Run (decide with brief, create-line, or add-task), keeping solo briefs lean (PE-1097).
function handoffGuidance(reviewForYou = false) {
  return [
    "Delegation rules: Leave agent out and PenEcho picks; name one (from agents) only when the person did or a part needs a tool only it has. Your own Task holds only your work: assignments go on Subtasks. Related work shares one Subtask (create-line, then add-task; parallel:true only for independent work with distinct files); unrelated ones get their own. Tasks have no type of their own; give each delegated part a required kind.",
    `Wait for Runs to settle in one wait call for all their Tasks (seconds up to 900, with a longer command timeout; wait:<seconds> on decide/create-line/add-task waits in the same call; do not look in between waits; call work when resultCut). A part stopped by a usage limit or an error goes on once with the next agent by itself; if that stops too, do it yourself. Read each finished Run's actual result, fix small gaps yourself, and send bigger ones back with add-task and no agent (the same one goes on). Rate each inspected non-review Run with rate (several at once with rates), except reviews, by the reviewer's standard: ${RATING_STANDARD}. Judge the inspected output and diff, not self-claims, and only what the agent controlled (a Run cut off from outside with no usable output is not rated); put concrete evidence in note, and keep scores out of your reply.`,
    SUB_LINE_RULES,
    reviewForYou
      ? "The person asked you to review for them: mark the Runs you accept reviewed."
      : "The person reviews the Runs on your own Task: do not mark those reviewed.",
  ].join(" ");
}
// Subtasks are the orchestrator's, not the person's (PE-1779): it answers their questions and accepts their Runs. What stays the
// person's is the built-in Always yours list (always-yours.js; the Personal agent adds their own entries when it is on).
const PERSONS_OWN = "publishing, pushing or merging; spending money; sign-ins, keys or secrets; deleting outside the Task; giving an agent more access; or a choice that changes what gets built";
const SUB_LINE_RULES = `Your Subtasks never ask the person to choose, answer, or review — the person cannot answer on a Subtask. Every Subtask question comes to you (wait lists it with its id): answer it yourself with answer (or add-task for open questions). Only one about ${PERSONS_OWN} needs the person: ask them on your own parent Task (never tell them to open or answer in the Subtask), then pass their answer on with answer and personSaid:true. Mark the Subtask Runs you accept reviewed with review.`;

module.exports = { RATING_RULES, BRIEF_CALLS, SKIP_REVIEW_RATING, handoffGuidance, PERSONS_OWN, SUB_LINE_RULES };
