"use strict";
// Reading what a running agent writes: what is kept of it for a later PenEcho, and which lines are only noise.

// What happens to a Topic. A request is one run of a real agent, the same as typing it into that agent yourself.
// One Markdown file for each Topic is the source of truth: this code reads it, keeps it current and starts agents, and anything an agent or a person writes there wins.
const LOG_LIMIT = 5 * 1024 * 1024, WATCH_MS = 3000, NOW_WRITE_MS = 20000;
// What a run under a keeper keeps for a PenEcho started later (keepNote, reattach): plain values only.
const KEPT_FIELDS = ["agent", "proxyRun", "dialect", "step", "stepId", "kind", "session", "sessionId", "bound", "resumed", "exactResume", "resumeError", "started", "carried", "log", "workdir", "head", "written", "tail", "said", "answer", "aside", "notices", "turnClosed", "asideTurn", "steered", "claudeTurnText", "claudeUncheckedSuccess", "asideReply", "failed", "lastFailed", "recoveredTurn", "hadTurnError", "oauthRetry", "notFoundRetry", "agySaid", "agyText", "agyErrorStep", "agyErrorText", "agyToolStep", "agyAnswerStep", "agyUsageOffset", "agyUsageFloorStep", "acpText", "acpThought", "acpTools", "acpAgyError", "now", "plainWords", "setup", "taskId", "config", "promptVersion", "lane", "promptHead", "modelSeen", "openCodeMessageId", "openCodeModelId", "threadId", "rolloutPath", "turnId", "modelActivityAt", "turnOver", "turnOverAt", "background", "inputClosed", "runtimeDone", "rpcStreaming", "permissionMode", "unattended", "orchBrief", "skillsSent", "sandboxBroken", "sandboxRecovered"];
const claudeStream = run => !run.dialect && !run.proxyRun && (!run.keepMode?.protocol || run.keepMode.protocol === "plain") && run.agent !== "codex" && run.agent !== "penecho";
const KEEP_NOTE_MS = 500;
const piNoiseTypes = new Set(["message_update", "message_start", "turn_start", "turn_end", "tool_execution_update"]);
const piNoise = /"type"[ \t\r]*:[ \t\r]*"(?:message_update|message_start|turn_start|turn_end|tool_execution_update)"/;
const jsonToken = /[ \t\r]*("(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\],:])/y;
function skipPiFrame(line) {
  if (!piNoise.test(line)) return false;
  jsonToken.lastIndex = 0;
  let noise = false;
  const next = () => jsonToken.exec(line)?.[1];
  function fields(end, separator, depth) {
    while (separator === ",") {
      const key = end === "}" ? next() : null;
      if (end === "}" && (key?.[0] !== '"' || next() !== ":")) return false;
      const token = next();
      if (!depth && key?.includes("\\")) return false;
      if (!depth && key === '"type"') noise = piNoiseTypes.has(token?.slice(1, -1));
      if (!value(token, depth + 1)) return false;
      separator = next();
    }
    return separator === end;
  }
  function value(token, depth) {
    if (!token || depth > 64) return false;
    if (token !== "{" && token !== "[") return !["}", "]", ",", ":"].includes(token);
    const end = token === "{" ? "}" : "]", start = jsonToken.lastIndex;
    if (next() === end) return true;
    jsonToken.lastIndex = start;
    return fields(end, ",", depth);
  }
  return next() === "{" && fields("}", ",", 0) && noise && /^[ \t\r]*$/.test(line.slice(jsonToken.lastIndex));
}
// How often a running Claude Work reads its transcript for the real output of the requests that have ended.
const OUTPUT_LOOK_MS = 5000, OUTPUT_LOOK_BYTES = 32 * 1024 * 1024;
function trackKeeperFrames(run, child) {
  if (!child?.offsets) return;
  child.stdout.prependListener("data", chunk => {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    const start = typeof child.emittingStart === "number" ? child.emittingStart : child.offsets.out;
    run.chunkOffset = child.offsets.out;
    run.frameOffset = run.partialOffset ?? start;
    run.frameAddSeq = 0;
    const newline = bytes.lastIndexOf(10);
    run.partialOffset = newline === bytes.length - 1 ? null : newline < 0 ? run.frameOffset : start + newline + 1;
  });
}

module.exports = { LOG_LIMIT, WATCH_MS, KEPT_FIELDS, claudeStream, KEEP_NOTE_MS, piNoiseTypes, skipPiFrame, OUTPUT_LOOK_MS, OUTPUT_LOOK_BYTES, trackKeeperFrames };
