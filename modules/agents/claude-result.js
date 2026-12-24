"use strict";

function claudeErrorsText(o) {
  if (!Array.isArray(o?.errors)) return "";
  return o.errors.map(value => {
    if (typeof value === "string") return value.trim();
    if (!value || typeof value !== "object") return "";
    for (const key of ["message", "error", "detail", "reason"]) {
      if (typeof value[key] === "string" && value[key].trim()) return value[key].trim();
    }
    return "";
  }).filter(Boolean).join(" ");
}

// Claude Code 2.1.337+ retroactively flips a completed `subtype: "success"` turn to `is_error: true` and exits with code 1
// when an earlier auto-mode call went unchecked (`auto_mode_unchecked`) and was never retried verbatim, even after Claude
// recovered and finished the task normally. Genuine stop-early failures use `subtype: "error_during_execution"`
// (`stopped_by_permission_check: true`), carry `api_error_*` / `stop_reason: "refusal"`, or have other error entries.
function isClaudeAutoModeUncheckedSuccess(o) {
  if (!o || o.type !== "result" || o.subtype !== "success" || !o.is_error) return false;
  if (o.stopped_by_permission_check === true || o.deferred_tool_use !== undefined) return false;
  if (o.api_error_status != null || o.api_error_code || o.api_error_type || o.api_error) return false;
  if (o.stop_reason === "refusal") return false;
  const resultText = typeof o.result === "string" ? o.result.trim() : "";
  if (!resultText || /^(?:Failed to authenticate\.?\s*)?API Error:\s*\d{3}\b/i.test(resultText)) return false;
  if (!Array.isArray(o.errors) || !o.errors.length) return false;
  if (!o.errors.every(e => typeof e === "string" && /\[auto_mode_unchecked\]\s*$/.test(e.trim()))) return false;
  if (Array.isArray(o.permission_denials) && !o.permission_denials.some(d => d && typeof d.auto_mode_unchecked === "string" && d.auto_mode_unchecked)) return false;
  return true;
}

function claudeResultChange(o, textOf) {
  const uncheckedSuccess = isClaudeAutoModeUncheckedSuccess(o);
  return {
    session:o.session_id,
    turnEnd:true,
    clearAsking:true,
    claudeResult:typeof o.result === "string" ? o.result.trim() : "",
    ...(uncheckedSuccess ? { claudeUncheckedSuccess:true } : o.is_error ? { failed:claudeErrorsText(o) || textOf(o.result) || "" } : {}),
  };
}

module.exports = { claudeErrorsText, isClaudeAutoModeUncheckedSuccess, claudeResultChange };
