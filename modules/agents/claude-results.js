"use strict";
const fs = require("node:fs");
const readline = require("node:readline");
const F = require("../projects/format.js");
const { eventOf, parseLine, isClaudeAutoModeUncheckedSuccess } = require("./activity.js");

// The first reply belongs to the Ask. Claude can wake up for a background command
// afterwards, or take more user input during that turn.
function observe(run, change, { postBoundaryOnly = false } = {}) {
  const result = Object.hasOwn(change, "claudeResult");
  if (change.aside && (!postBoundaryOnly || run.turnClosed)) run.notices = 1;
  if (run.turnClosed && (result || change.said || change.patch || ["say", "tool"].includes(change.add?.kind))) {
    run.turnClosed = false;
    run.asideTurn = Boolean(run.notices && !run.steered);
    run.notices = 0;
  }
  if (change.said) run.claudeTurnText = change.said;
  if (!result) return;

  if (!("failed" in change)) {
    const text = run.claudeTurnText || change.claudeResult;
    if (text) {
      run.said = text;
      if (run.asideTurn && !run.steered && run.answer) {
        run.asideReply = text;
      } else {
        run.answer = text;
        run.asideReply = "";
      }
    }
  }
  run.claudeTurnText = "";
  run.turnClosed = true;
  run.asideTurn = false;
  run.steered = false;
}

function steer(run) {
  run.steered = true;
  run.notices = 0;
  run.asideTurn = false;
  run.claudeTurnText = "";
  run.claudeUncheckedSuccess = false;
}

const join = (answer, later) => later && F.takeMeta(later).text !== F.takeMeta(answer).text ? `${answer}\n\n${later}` : answer;

function resultOf(run) {
  if (!run.answer || (!run.turnClosed && !run.asideTurn)) return run.said;
  // Older keeper snapshots stored the latest autonomous reply only in `said`.
  return join(run.answer, run.asideReply ?? (run.aside && run.said));
}

const LOG_SECTION = /^--- \d{4}-\d\d-\d\d \d\d:\d\d (.+) \(([^()]+)\)$/;
// Historical logs do not record the delivered steering input. The caller rules
// it out using the Work's saved Asks and activity before using this replay.
async function recover(file, size, { label, sessionId, results }, saved) {
  const stream = fs.createReadStream(file, { end:size - 1, encoding:"utf8" });
  const lines = readline.createInterface({ input:stream, crlfDelay:Infinity });
  let run = null, seen = [], match = null, complete = true, matched = false;
  const finish = () => {
    if (!complete || seen.length !== results.length || !seen.every((id, i) => id === results[i])) return true;
    if (matched) return false;
    matched = true;
    const answer = F.takeMeta(run.answer).text.trim(), later = F.takeMeta(run.asideReply).text.trim();
    if (answer && later === saved && answer !== later) match = join(answer, later);
    return true;
  };
  try {
    for await (const line of lines) {
      const header = LOG_SECTION.exec(line);
      if (header) {
        if (run && !finish()) return null;
        run = header[1] === label && header[2] === "claude" ? {} : null;
        seen = [];
        complete = true;
        continue;
      }
      if (!run || !complete || line[0] !== "{" || !/"(?:assistant|result|task_notification|user)"/.test(line)) continue;
      const event = eventOf(line);
      if (!event) { complete = false; continue; }
      if (event.session_id && event.session_id !== sessionId) { complete = false; continue; }
      if (event.type === "result") {
        const autonomous = run.asideTurn || (run.turnClosed && run.notices);
        if (event.session_id !== sessionId || event.subtype !== "success" || (event.is_error && !isClaudeAutoModeUncheckedSuccess(event))
            || event.uuid !== results[seen.length] || (seen.length > 0 && !autonomous)) {
          complete = false;
          continue;
        }
        seen.push(event.uuid);
      } else if (event.type === "user" && event.message?.content?.some?.(part => part.type === "text")) {
        complete = false;
        continue;
      } else if (seen.length === results.length && (event.type === "assistant" || event.subtype === "task_notification")) {
        complete = false;
        continue;
      }
      for (const change of parseLine(event, event)) observe(run, change, { postBoundaryOnly:true });
    }
    return !run || finish() ? match : null;
  } finally {
    lines.close();
    stream.destroy();
  }
}

module.exports = { observe, steer, resultOf, recover };
