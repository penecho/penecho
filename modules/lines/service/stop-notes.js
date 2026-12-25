"use strict";
// The words for a Work that stopped, and which stops PenEcho carries on from by itself.
const { failure } = require("../../projects/store.js");

const PENDING_TASK_STOPPED = "Stopped while waiting on a background task that never completed.";
const AGY_UNVERIFIED_STOPPED = "Stopped before Antigravity recorded a final answer.";
const PENECHO_DIED = "PenEcho's agent stopped before it finished. Retry carries on from where it got to.";
// What a Work says when Codex's Windows sandbox could not start (activity.js isCodexSandboxBroken); its page offers Settings beside it.
const CODEX_SANDBOX_NOTE = "Codex could not start its sandbox in this folder, so its commands did not run. Set this agent's Access to Full access in Settings, then send again.";
// Another PenEcho runs these Lines. owner says where it can be opened when it could answer ({ pid, port }).
function runtimeBusy(owner = {}) {
  const port = Number(owner.port) || 0, pid = Number(owner.pid) || 0;
  const where = port ? `PenEcho on port ${port}` : pid ? `Another PenEcho (process ${pid})` : "Another PenEcho";
  return Object.assign(failure("RUNTIME_BUSY", `${where} is running these Tasks. Open them there; this PenEcho takes over when that one closes.`, 409), { owner:{ ...(pid ? { pid } : {}), ...(port ? { port } : {}) } });
}
const INTERRUPTED = "PenEcho closed while this was running. Retry to continue from the saved conversation and files.";
const TRANSIENT_STOP_REASONS = new Set([INTERRUPTED, PENDING_TASK_STOPPED, AGY_UNVERIFIED_STOPPED]);
// After a restart, work whose agent went with PenEcho carries on by itself, in the same conversation. A run that keeps dying within minutes of a restart is left stopped after a few goes.
const CARRIED_ON = "PenEcho restarted while this was running, and carried on in the same conversation.";
const RESTART_NOTE = "PenEcho restarted while you were working on this, so your last step may not have finished. Check the files for what you already did, then carry on where you stopped.";
const CARRY_ON_MAX = 3, QUICK_RESTART_MS = 2 * 60000;
// A run that sat still for half an hour on a command that never ended (run-watch.js) carries on once by itself, in the same conversation. A second time it stops, with Retry.
const UNSTUCK_NOTE = "A command you started never ended and sat still for half an hour, so PenEcho stopped it. Check the files for what you already did, then carry on where you stopped. Commands you run must end by themselves.";
const UNSTUCK_TOKEN_LIMIT_NOTE = "Your previous response exceeded the output token limit and stalled. Keep your response and file writes concise—or use a small script for large files—and carry on where you stopped.";
const STUCK_STOPPED = "The agent sat still for half an hour twice, waiting on something that never came. PenEcho stopped it. Retry carries on from where it got to.";
// Work found by syncing, never asked of PenEcho: it waits for you (PE-497).
const NOT_STARTED = "Not started. Start to give it to an agent.";
// dsh also refuses a conversation started under one of its agent presets, in another folder, or open in its web app right now. The files carry those on just as well.
// So does Codex, for a thread another process is writing to: its own app with the thread open, or an app-server left over from before.
const SESSION_GONE = /no conversation found|no (?:session|rollout|thread)[^\n]*found|(?:session|thread|rollout)[^\n]*not found|session "[^"\n]*" (?:runs under agent preset|was recorded in|does not exist|is already owned)|thread \S+ already has an active writer|unknown session/i;
const RESUME_MISSING = /no conversation found|no (?:session|rollout|thread)[^\n]*found|(?:session|thread|rollout)[^\n]*not found|unknown session/i;
// Antigravity's Google OAuth 2 access token expires after 1 hour; a turn that crosses the boundary can fail with HTTP 401 UNAUTHENTICATED and refresh automatically when resumed.
const AGY_OAUTH_RETRY_MAX = 3, AGY_OAUTH_RETRY_COOLDOWN_MS = 5 * 60000;
const AGY_OAUTH_NOTE = "Your Google OAuth access token expired mid-run and has been refreshed. Check what you already did and carry on where you stopped.";
// Google's Cloud Code Assist backend can return a transient HTTP 404 (`NOT_FOUND: Requested entity was not found`) mid-session;
// `agy` does not retry HTTP 404 internally, so PenEcho retries 4 times within 5 minutes (at 10s, 1m, 3m, and 5m from the first 404)
// on the same conversation, then stops retrying.
const AGY_NOT_FOUND_RETRY_SCHEDULE_MS = [10 * 1000, 60 * 1000, 3 * 60 * 1000, 5 * 60 * 1000];
const AGY_NOT_FOUND_NOTE = "Antigravity hit a transient HTTP 404 (NOT_FOUND) from Google's backend mid-run. Check what you already did and carry on where you stopped.";
function nextAntigravityNotFoundRetry(prev, now = Date.now(), schedule = AGY_NOT_FOUND_RETRY_SCHEDULE_MS) {
  const marks = Array.isArray(schedule) && schedule.length ? schedule : AGY_NOT_FOUND_RETRY_SCHEDULE_MS;
  const count = Number.isInteger(prev?.count) && prev.count > 0 ? prev.count : 0;
  if (count >= marks.length) return null;
  const firstAt = Number.isFinite(prev?.firstAt) ? prev.firstAt : (count > 0 && Number.isFinite(prev?.at) ? prev.at : now);
  const targetOffsetMs = Math.max(0, Number(marks[count]) || 0);
  const prevOffsetMs = count > 0 ? Math.max(0, Number(marks[count - 1]) || 0) : 0;
  const stepGapMs = Math.max(0, targetOffsetMs - prevOffsetMs);
  const targetAt = firstAt + targetOffsetMs;
  const remainingMs = targetAt - now;
  const waitMs = remainingMs > 0 ? remainingMs : (targetOffsetMs > 0 ? stepGapMs : 0);
  return {
    nextRetry: { count: count + 1, firstAt, at: now, targetAt },
    attempt: count + 1,
    of: marks.length,
    waitMs,
    targetOffsetMs,
  };
}

module.exports = { PENDING_TASK_STOPPED, AGY_UNVERIFIED_STOPPED, PENECHO_DIED, CODEX_SANDBOX_NOTE, runtimeBusy, INTERRUPTED, TRANSIENT_STOP_REASONS, CARRIED_ON, RESTART_NOTE, CARRY_ON_MAX, QUICK_RESTART_MS, UNSTUCK_NOTE, UNSTUCK_TOKEN_LIMIT_NOTE, STUCK_STOPPED, NOT_STARTED, SESSION_GONE, RESUME_MISSING, AGY_OAUTH_RETRY_MAX, AGY_OAUTH_RETRY_COOLDOWN_MS, AGY_OAUTH_NOTE, AGY_NOT_FOUND_RETRY_SCHEDULE_MS, AGY_NOT_FOUND_NOTE, nextAntigravityNotFoundRetry };
