"use strict";
// The model connection in use now. Settings can change it while PenEcho runs, so it is always read from here.
const { normalizedApiEffort, resolveApiConfig } = require("../../modules/models/api-config.js");
const { DEFAULT_REASONING_EFFORT } = require("../../packages/providers/reasoning-effort.js");
const { normalizeUiEffort } = require("../../modules/canvas/command/limits.js");
const { API_PRESET_IDS, DEFAULT_MODEL_TIMEOUT_MS, firstNonEmpty, normalizeAiProvider, normalizeDeepSeekSearchProvider } = require("./options.js");

const current = {};
current.AI_PROVIDER = normalizeAiProvider(process.env.AI_PROVIDER);
current.API_BASE_URL = firstNonEmpty(process.env.AI_API_URL, process.env.OPENAI_API_URL);
current.API_FORMAT = firstNonEmpty(process.env.AI_API_FORMAT, process.env.OPENAI_API_FORMAT)?.toLowerCase();
current.API_KEY = firstNonEmpty(process.env.AI_API_KEY, process.env.OPENAI_API_KEY);
current.TAVILY_API_KEY = firstNonEmpty(process.env.TAVILY_API_KEY);
current.DEEPSEEK_SEARCH_API_KEY = firstNonEmpty(process.env.DEEPSEEK_SEARCH_API_KEY, process.env.DEEPSEEK_API_KEY);
current.DEEPSEEK_SEARCH_PROVIDER = normalizeDeepSeekSearchProvider(process.env.DEEPSEEK_SEARCH_PROVIDER) || "deepseek-official";
current.API_PRESET = API_PRESET_IDS.has(String(process.env.PENECHO_API_PRESET || "")) ? String(process.env.PENECHO_API_PRESET) : "";
current.MODEL = firstNonEmpty(process.env.AI_API_MODEL, process.env.OPENAI_MODEL);
current.API = resolveApiConfig(current.API_BASE_URL, current.API_FORMAT);
current.AI_EFFORT = String(process.env.AI_EFFORT || "").trim() || null;
  current.API_EFFORT = current.AI_PROVIDER === "api" ? normalizedApiEffort(current.API?.format, current.AI_EFFORT) : null;
const timeoutText = firstNonEmpty(
    process.env.AI_TIMEOUT_SECONDS,
    current.AI_PROVIDER === "kimi-cli" ? process.env.KIMI_CLI_TIMEOUT_SECONDS : "",
    current.AI_PROVIDER === "codex-cli" ? process.env.CODEX_CLI_TIMEOUT_SECONDS : "",
    current.AI_PROVIDER === "claude-cli" ? process.env.CLAUDE_CLI_TIMEOUT_SECONDS : "",
  ),
  timeoutValue = timeoutText ? Number(timeoutText) : DEFAULT_MODEL_TIMEOUT_MS / 1000,
  timeoutValid = Number.isInteger(timeoutValue) && timeoutValue >= 10 && timeoutValue <= 600,
  initialModelTimeoutMs = timeoutValid ? timeoutValue * 1000 : DEFAULT_MODEL_TIMEOUT_MS;
current.MODEL_TIMEOUT_MS = initialModelTimeoutMs;
current.CODEX_CLI = {
  executable: process.env.CODEX_CLI_PATH?.trim() || "codex",
  model: process.env.CODEX_CLI_MODEL?.trim() || null,
  effort: current.AI_EFFORT,
  timeoutMs:current.MODEL_TIMEOUT_MS,
};
current.CLAUDE_CLI = {
  executable: process.env.CLAUDE_CLI_PATH?.trim() || "claude",
  model: process.env.CLAUDE_CLI_MODEL?.trim() || null,
  effort: current.AI_EFFORT,
  timeoutMs:current.MODEL_TIMEOUT_MS,
};
current.KIMI_CLI = {
  executable:process.env.KIMI_CLI_PATH?.trim() || "kimi",
  model:process.env.KIMI_CLI_MODEL?.trim() || null,
  effort:current.AI_EFFORT,
  timeoutMs:current.MODEL_TIMEOUT_MS,
};
current.LOCAL_CLI = current.AI_PROVIDER === "kimi-cli"
  ? { ...current.KIMI_CLI, label:"Kimi CLI", doctor:"kimi" }
  : current.AI_PROVIDER === "codex-cli"
    ? { ...current.CODEX_CLI, label:"Codex CLI", doctor:"codex" }
    : current.AI_PROVIDER === "claude-cli"
      ? { ...current.CLAUDE_CLI, label:"Claude CLI", doctor:"claude" }
      : null;
current.AI_REQUEST_TIMEOUT_MS = current.MODEL_TIMEOUT_MS * 2 + 20000;
function applyHotProviderConfiguration(updates) {
  current.AI_PROVIDER = normalizeAiProvider(updates.AI_PROVIDER);
  current.API_FORMAT = String(updates.AI_API_FORMAT || current.API_FORMAT || "openai").trim().toLowerCase();
  current.API_BASE_URL = firstNonEmpty(updates.AI_API_URL, current.API_BASE_URL);
  current.API_KEY = firstNonEmpty(updates.AI_API_KEY, current.API_KEY);
  if (Object.hasOwn(updates, "PENECHO_API_PRESET")) current.API_PRESET = API_PRESET_IDS.has(String(updates.PENECHO_API_PRESET || "")) ? String(updates.PENECHO_API_PRESET) : "";
  current.MODEL = firstNonEmpty(updates.AI_API_MODEL, current.MODEL);
  current.AI_EFFORT = String(updates.AI_EFFORT ?? current.AI_EFFORT ?? "").trim() || null;
  current.API = resolveApiConfig(current.API_BASE_URL, current.API_FORMAT);
  current.API_EFFORT = current.AI_PROVIDER === "api" ? normalizedApiEffort(current.API?.format, current.AI_EFFORT) : null;
  current.KIMI_CLI = { executable:String(updates.KIMI_CLI_PATH || current.KIMI_CLI.executable || "kimi").trim() || "kimi", model:String(updates.KIMI_CLI_MODEL ?? current.KIMI_CLI.model ?? "").trim() || null, effort:current.AI_EFFORT, timeoutMs:current.MODEL_TIMEOUT_MS };
  current.CODEX_CLI = { executable:String(updates.CODEX_CLI_PATH || current.CODEX_CLI.executable || "codex").trim() || "codex", model:String(updates.CODEX_CLI_MODEL ?? current.CODEX_CLI.model ?? "").trim() || null, effort:current.AI_EFFORT, timeoutMs:current.MODEL_TIMEOUT_MS };
  current.CLAUDE_CLI = { executable:String(updates.CLAUDE_CLI_PATH || current.CLAUDE_CLI.executable || "claude").trim() || "claude", model:String(updates.CLAUDE_CLI_MODEL ?? current.CLAUDE_CLI.model ?? "").trim() || null, effort:current.AI_EFFORT, timeoutMs:current.MODEL_TIMEOUT_MS };
  current.LOCAL_CLI = current.AI_PROVIDER === "kimi-cli" ? { ...current.KIMI_CLI, label:"Kimi CLI", doctor:"kimi" } : current.AI_PROVIDER === "codex-cli" ? { ...current.CODEX_CLI, label:"Codex CLI", doctor:"codex" } : current.AI_PROVIDER === "claude-cli" ? { ...current.CLAUDE_CLI, label:"Claude CLI", doctor:"claude" } : null;
}
function applyCliResolution(provider, executable) {
  const selected = String(executable || "").trim();
  if (!selected) return;
  if (provider === "kimi-cli") current.KIMI_CLI = { ...current.KIMI_CLI, executable:selected };
  else if (provider === "codex-cli") current.CODEX_CLI = { ...current.CODEX_CLI, executable:selected };
  else if (provider === "claude-cli") current.CLAUDE_CLI = { ...current.CLAUDE_CLI, executable:selected };
  else return;
  if (current.AI_PROVIDER === provider) {
    const cli = provider === "kimi-cli" ? current.KIMI_CLI : provider === "codex-cli" ? current.CODEX_CLI : current.CLAUDE_CLI;
    current.LOCAL_CLI = { ...cli, label:provider === "kimi-cli" ? "Kimi CLI" : provider === "codex-cli" ? "Codex CLI" : "Claude CLI", doctor:provider.replace("-cli", "") };
  }
}
function applyHotSearchConfiguration(updates) {
  if (Object.hasOwn(updates, "TAVILY_API_KEY")) current.TAVILY_API_KEY = firstNonEmpty(updates.TAVILY_API_KEY);
  if (Object.hasOwn(updates, "DEEPSEEK_SEARCH_API_KEY")) current.DEEPSEEK_SEARCH_API_KEY = firstNonEmpty(updates.DEEPSEEK_SEARCH_API_KEY);
  if (Object.hasOwn(updates, "DEEPSEEK_SEARCH_PROVIDER")) current.DEEPSEEK_SEARCH_PROVIDER = normalizeDeepSeekSearchProvider(updates.DEEPSEEK_SEARCH_PROVIDER) || "deepseek-official";
}
function configuredUiEffort() {
  const configured = current.AI_PROVIDER === "api" ? current.API_EFFORT : current.AI_EFFORT,
    normalized = normalizeUiEffort(configured);
  return normalized && normalized !== "config" ? normalized : "config";
}
function providerEffort(uiEffort, provider = null) {
  const selected = normalizeUiEffort(uiEffort),
    activeProvider = provider?.provider || current.AI_PROVIDER,
    configured = provider ? activeProvider === "api" ? provider.apiEffort : provider.aiEffort : activeProvider === "api" ? current.API_EFFORT : current.AI_EFFORT,
    effort = !selected || selected === "config" ? configured : selected;
  if (!selected || selected === "config") return String(effort || DEFAULT_REASONING_EFFORT).trim();
  return selected;
}
current.primaryConnectionId = "";

module.exports = { current, timeoutValid, applyHotProviderConfiguration, applyCliResolution, applyHotSearchConfiguration, configuredUiEffort, providerEffort };
