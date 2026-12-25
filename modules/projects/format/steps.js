"use strict";
// Steps on a Line: Asks, Works, notes and drawings, one line each.
const { markdownLinks } = require("../../../packages/shared/line-status.js");
const { KIND_BY_LABEL, KIND_LABELS, YOURS, slugify } = require("./words.js");

// ---------- One Topic, one file ----------
// A Topic is one Markdown file that reads from top to bottom: what was asked, what was done, what was asked next.
//   ## Ask · 2026-11-06 02:17 · Claude desktop
//   ## [x] Work 1 · @claude · 12 min
//   ## [ ] Work 2 · @claude
// Each piece of work has its own detail file, works/<slug>/work-1.md, so this one stays small enough for any agent to read.
const kindOf = label => KIND_BY_LABEL[String(label).toLowerCase()] || "work";
const normalizeWho = value => String(value || "").replace(/^@/, "").trim().toLowerCase();
// A meeting brought in from MeetCue is a note marked as one, so an app that does not know meetings shows it as a note:
//   ## Note · 2026-11-10 10:00 · Meeting
const MEETING_VIA = "Meeting";
const isYours = step => YOURS.has(step?.kind);
const OTHER_LABELS = Object.values(KIND_LABELS).filter(label => !["Ask", "Note", "Canvas", "Work"].includes(label)).join("|");
// A plain "## Review" in someone's notes is only a heading. Anything but Ask, Note, Canvas and Work has to carry a checkbox to count as a step.
const STEP_HEAD = new RegExp(`^## (?:(Ask|Note|Canvas)(?: · (.*?))?|(?:\\[( |x|X)\\] )?(Work)(?: (\\d+))?(?: · (.*?))?|\\[( |x|X)\\] (${OTHER_LABELS})(?: (\\d+))?(?: · (.*?))?)\\s*$`, "i");
const looksLikeTime = token => /^\d{4}-\d{2}-\d{2}\b/.test(token);
// Work you stopped, a stopped Work you discarded, or one that stopped and was carried on under your next Ask, stays on the line greyed out and counts for nothing:
//   ## [x] Work 6 · @claude · stopped
//   ## [x] Work 3 · @codex · 4 min · discarded
//   ## [x] Work 5 · @claude · ended
const OFF = new Set(["stopped", "discarded", "ended"]);
function stepFromHead(m, body) {
  const kind = m[1] ? m[1].toLowerCase() : m[4] ? "work" : kindOf(m[8]), box = m[3] ?? m[7] ?? "", tokens = String(m[2] ?? m[6] ?? m[10] ?? "").split(" · ").map(x => x.trim()).filter(Boolean);
  const step = { kind, num:Number(m[5] || m[9]) || 0, done:YOURS.has(kind) || box.toLowerCase() === "x", who:YOURS.has(kind) ? "you" : "", took:"", when:"", via:"", wait:false, body };
  for (const token of tokens) {
    if (token.startsWith("@")) step.who = normalizeWho(token);
    else if (token.toLowerCase() === "wait") step.wait = true;
    else if (!YOURS.has(kind) && OFF.has(token.toLowerCase())) step.off = token.toLowerCase();
    else if (YOURS.has(kind)) { if (looksLikeTime(token)) step.when = token; else step.via = token; }
    else if (!step.took) step.took = token;
    else step.via = token;
  }
  if (step.kind === "note" && step.via === MEETING_VIA) { step.kind = "meeting"; step.via = ""; }
  if (step.kind === "orch-review") {
    step.reviewOf = String(body || "").split("\n").map(line => line.match(REVIEW_OF)?.[1]).find(Boolean) || "";
  }
  return step;
}
const NUMBERED = new Set(["work"]);
// Numbers stay with their step, so its detail file keeps its name however the file is edited. A step with no number of its own is the
// first of its kind unless an earlier one is: a merged line (P4) whose own "Review" now comes after another line's "Review 2" keeps it.
function numberSteps(steps) {
  const high = {}, taken = {};
  for (const step of steps) {
    if (!step.num) continue;
    (taken[step.kind] ||= new Set()).add(step.num);
    high[step.kind] = Math.max(high[step.kind] || 0, step.num);
  }
  steps.forEach((step, index) => {
    const used = taken[step.kind] ||= new Set(), name = KIND_LABELS[step.kind] || "Work", n = step.num || (used.has(1) ? (high[step.kind] || 0) + 1 : 1);
    used.add(n);
    high[step.kind] = Math.max(high[step.kind] || 0, n);
    step.num = n; step.index = index;
    if (step.kind === "orch-review") {
      if (!step.reviewOf) step.reviewOf = String(step.body || "").split("\n").map(line => line.match(REVIEW_OF)?.[1]).find(Boolean) || "";
      step.label = name;
      step.id = step.reviewOf ? `${step.reviewOf}--review` : (n > 1 ? `orch-review-${n}` : "orch-review");
      return;
    }
    step.label = YOURS.has(step.kind) ? name : NUMBERED.has(step.kind) || n > 1 ? `${name} ${n}` : name;
    step.id = YOURS.has(step.kind) ? `${step.kind}-${n}` : slugify(step.label, step.kind);
  });
  return steps;
}
function isLinkOnly(line) {
  const text = line.trim();
  if (!text.startsWith("[") && !text.startsWith("![")) return false;
  const [link] = markdownLinks(text);
  return Boolean(link && link.start === 0 && link.end === text.length);
}
function linksIn(text) {
  return markdownLinks(text).map(({ image, name, href }) => ({ image, name, href }));
}
const REVIEW_OF = /^<!-- penecho-review-of: ([a-z0-9-]+) -->$/;
// Pictures go with the work they came from, or with the words if nothing has been done yet. Without word of which work that was, the latest.
const AGENT_LIKE = s => !YOURS.has(s.kind) && s.kind !== "merge" && s.kind !== "deliver" && s.kind !== "orch-review";

module.exports = { kindOf, normalizeWho, MEETING_VIA, isYours, OTHER_LABELS, STEP_HEAD, OFF, stepFromHead, NUMBERED, numberSteps, isLinkOnly, linksIn, REVIEW_OF, AGENT_LIKE };
