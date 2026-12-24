"use strict";
// What was asked for in the environment and on the command line, read once at start.
const { URL } = require("url");
const { DEFAULT_MAX_TOKENS, configuredMaxTokens } = require("../../modules/models/api-config.js");
const { DEFAULT_CANVAS_AGENT_TURN_LIMIT, validCanvasAgentTurnLimit, configuredCanvasAgentTurnLimit } = require("../../modules/canvas-agent/turn-limit.js");
const additionalApiPresets = require("../../packages/providers/api-presets.js");

const PENECHO_CLOUD_ENV = String(process.env.PENECHO_CLOUD_ENV || "prod").trim().toLowerCase() === "uat" ? "uat" : "prod";
const DEFAULT_CLOUD_ORIGIN = String(process.env.PENECHO_CLOUD_ORIGIN || (PENECHO_CLOUD_ENV === "uat" ? "https://internaltest.penecho.ai" : "https://penecho.ai")).replace(/\/$/, "");
const CLOUD_ACTIVITY_IMAGE_SOURCE = new URL(DEFAULT_CLOUD_ORIGIN).origin;
const API_PRESETS = Object.freeze({
  ...additionalApiPresets.presets,
  "kimi-global-api":Object.freeze({ family:"kimi", format:"openai", url:"https://api.moonshot.ai/v1" }),
  "kimi-china-api":Object.freeze({ family:"kimi", format:"openai", url:"https://api.moonshot.cn/v1" }),
  "kimi-global-coding":Object.freeze({ family:"kimi", format:"openai", url:"https://api.kimi.com/coding/v1" }),
  "kimi-china-coding":Object.freeze({ family:"kimi", format:"openai", url:"https://api.kimi.com/coding/v1" }),
  "minimax-global-api":Object.freeze({ family:"minimax", format:"openai", url:"https://api.minimax.io/v1" }),
  "minimax-china-api":Object.freeze({ family:"minimax", format:"openai", url:"https://api.minimaxi.com/v1" }),
  "minimax-global-coding":Object.freeze({ family:"minimax", format:"anthropic", url:"https://api.minimax.io/anthropic" }),
  "minimax-china-coding":Object.freeze({ family:"minimax", format:"anthropic", url:"https://api.minimaxi.com/anthropic" }),
});
const API_PRESET_IDS = new Set(Object.keys(API_PRESETS));
const DEEPSEEK_SEARCH_PROVIDER_IDS = new Set(["deepseek-official", "opencode-go"]);
const DEFAULT_MODEL_TIMEOUT_MS = 180000;
const AI_PROGRESS_HEARTBEAT_MS = process.env.NODE_ENV === "test" && /^\d+$/.test(process.env.PENECHO_TEST_AI_PROGRESS_HEARTBEAT_MS || "")
  ? Math.max(10, Math.min(1000, Number(process.env.PENECHO_TEST_AI_PROGRESS_HEARTBEAT_MS)))
  : 10000;
const AI_IMAGE_FORMAT = normalizeAiImageFormat(process.env.PENECHO_AI_IMAGE_FORMAT);
const autoDelayValue = process.env.AUTO_AI_DELAY_SECONDS?.trim();
const configuredAutoDelay = autoDelayValue ? Number(autoDelayValue) : NaN;
const AUTO_AI_DELAY_MS = Number.isFinite(configuredAutoDelay) && configuredAutoDelay >= 0 && configuredAutoDelay <= 60 ? Math.round(configuredAutoDelay * 1000) : 5000;
const canvasAgentAutoOpenText = process.env.PENECHO_CANVAS_AGENT_AUTO_OPEN?.trim();
const canvasAgentAutoOpenValue = canvasAgentAutoOpenText ? optionalBoolean(canvasAgentAutoOpenText) : false;
const CANVAS_AGENT_AUTO_OPEN = canvasAgentAutoOpenValue === true;
const debugArtifactsValue = optionalBoolean(process.env.PENECHO_DEBUG_ARTIFACTS);
const DEBUG_ARTIFACTS = debugArtifactsValue === true;
const requestTraceValue = optionalBoolean(process.env.PENECHO_REQUEST_TRACE),
  REQUEST_TRACE_ENABLED = requestTraceValue === true,
  requestTraceLimitText = process.env.PENECHO_REQUEST_TRACE_LIMIT?.trim(),
  requestTraceLimitValue = requestTraceLimitText ? Number(requestTraceLimitText) : 100,
  requestTraceLimitValid = Number.isInteger(requestTraceLimitValue) && requestTraceLimitValue >= 1 && requestTraceLimitValue <= 1000,
  REQUEST_TRACE_LIMIT = requestTraceLimitValid ? requestTraceLimitValue : 100;
const canvasAgentTurnLimitText = process.env.PENECHO_CANVAS_AGENT_TURN_LIMIT?.trim(),
  canvasAgentTurnLimitValid = !canvasAgentTurnLimitText || validCanvasAgentTurnLimit(canvasAgentTurnLimitText),
  CANVAS_AGENT_TURN_LIMIT = configuredCanvasAgentTurnLimit(canvasAgentTurnLimitText || DEFAULT_CANVAS_AGENT_TURN_LIMIT);
const maxTokensText = process.env.MAX_TOKENS?.trim(),
  configuredMaxTokenValue = configuredMaxTokens(maxTokensText),
  maxTokensValid = configuredMaxTokenValue !== null,
  MODEL_MAX_TOKENS = configuredMaxTokenValue || DEFAULT_MAX_TOKENS;
function firstNonEmpty(...values) {
  return values.map(value=>String(value || "").trim()).find(Boolean) || undefined;
}
function normalizeAiProvider(value) {
  const provider = String(value || "").trim().toLowerCase();
  if (!provider) return null;
  if (provider === "api") return "api";
  if (["kimi", "kimi-cli"].includes(provider)) return "kimi-cli";
  if (["codex", "codex-cli"].includes(provider)) return "codex-cli";
  if (["claude", "claude-cli"].includes(provider)) return "claude-cli";
  return null;
}
function normalizeDeepSeekSearchProvider(value) {
  const provider = String(value || "").trim().toLowerCase();
  if (provider === "deepseek") return "deepseek-official";
  return DEEPSEEK_SEARCH_PROVIDER_IDS.has(provider) ? provider : "";
}
function normalizeAiImageFormat(value) {
  const format=String(value||"webp").trim().toLowerCase();
  return["webp","png"].includes(format)?format:null;
}
function optionalBoolean(value) {
  if (value === undefined || String(value).trim() === "") return false;
  const normalized = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return null;
}
const parsedCliArgv = (() => {
  try {
    const parsed = JSON.parse(process.env.PENECHO_CLI_ARGV || "null");
    return Array.isArray(parsed) ? parsed.map(String) : null;
  } catch {
    return null;
  }
})();
const configuredPort = Number(process.env.PORT), PORT = Number.isInteger(configuredPort) && configuredPort >= 0 && configuredPort <= 65535 ? configuredPort : 3888;
const HOST = process.env.HOST || "0.0.0.0";

module.exports = { PENECHO_CLOUD_ENV, DEFAULT_CLOUD_ORIGIN, CLOUD_ACTIVITY_IMAGE_SOURCE, API_PRESETS, API_PRESET_IDS, DEEPSEEK_SEARCH_PROVIDER_IDS, DEFAULT_MODEL_TIMEOUT_MS, AI_PROGRESS_HEARTBEAT_MS, firstNonEmpty, normalizeAiProvider, normalizeDeepSeekSearchProvider, AI_IMAGE_FORMAT, autoDelayValue, configuredAutoDelay, AUTO_AI_DELAY_MS, canvasAgentAutoOpenValue, CANVAS_AGENT_AUTO_OPEN, debugArtifactsValue, DEBUG_ARTIFACTS, requestTraceValue, REQUEST_TRACE_ENABLED, requestTraceLimitValid, REQUEST_TRACE_LIMIT, canvasAgentTurnLimitValid, CANVAS_AGENT_TURN_LIMIT, maxTokensValid, MODEL_MAX_TOKENS, parsedCliArgv, PORT, HOST };
