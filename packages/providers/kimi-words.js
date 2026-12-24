"use strict";
// The names Kimi uses for tools and thinking levels, for both ways to reach it (its command line and its ACP server).
const { mapKimiReasoningEffort } = require("./reasoning-effort.js");

function normalizeKimiToolName(value) {
  const name = String(value || "").split(":", 1)[0].trim().replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 80);
  return name || "unknown Kimi tool";
}
function kimiToolRecoveryPrompt(value) {
  const name = normalizeKimiToolName(value);
  return `ERROR: PenEcho rejected your Kimi/CLI built-in tool call (${name}). Never invoke Kimi built-ins such as ReadMediaFile, Read, Bash, MCP, or Agent. Continue the same task using only the content and images already supplied, and return exactly the response required by the original prompt. If it contains HARNESS REQUEST.availableTools, request a PenEcho tool only by returning its specified tool_call JSON with a listed name; do not execute it yourself.`;
}
function mapKimiEffort(effort) {
  const selected = String(effort || "").trim();
  if (!selected || selected === "config") return null;
  return mapKimiReasoningEffort(selected) || selected;
}

module.exports = { normalizeKimiToolName, kimiToolRecoveryPrompt, mapKimiEffort };
