"use strict";

const DESKTOP_MANAGED_ENV = Object.freeze([
  "AI_PROVIDER", "AI_API_FORMAT", "AI_API_KEY", "AI_API_URL", "AI_API_MODEL", "AI_EFFORT", "AI_TIMEOUT_SECONDS",
  "AUTO_AI_DELAY_SECONDS", "HOST", "PORT", "PENECHO_AI_IMAGE_FORMAT", "PENECHO_CANVAS_AGENT_AUTO_OPEN", "PENECHO_DESKTOP_PROVIDER",
  "PENECHO_CANVAS_AGENT_TURN_LIMIT",
  "PENECHO_KIMI_PRODUCT", "PENECHO_KIMI_REGION", "PENECHO_REQUEST_TRACE", "PENECHO_REQUEST_TRACE_LIMIT",
  "KIMI_CLI_MODEL", "KIMI_CLI_PATH", "KIMI_CLI_TIMEOUT_SECONDS",
  "PENECHO_PRIVATE_PLUGIN_DIR", "PENECHO_CACHE_DIR", "CODEX_CLI_MODEL", "CODEX_CLI_PATH", "CODEX_CLI_TIMEOUT_SECONDS",
  "CLAUDE_CLI_MODEL", "CLAUDE_CLI_PATH", "CLAUDE_CLI_TIMEOUT_SECONDS",
  "OPENAI_API_FORMAT", "OPENAI_API_KEY", "OPENAI_API_URL", "OPENAI_MODEL",
]);

function desktopConfigurationEnvironment(source, stateDir) {
  const env = { ...(source || {}) };
  for (const name of DESKTOP_MANAGED_ENV) delete env[name];
  env.PENECHO_STATE_DIR = stateDir;
  return env;
}

// Settings without a value are taken out, so a value of the shell's or the system's does not stand in for them.
function applyEnvironment(env, target = process.env) {
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || value === null) delete target[key];
    else target[key] = String(value);
  }
  target.HOST ||= "0.0.0.0";
  target.PORT ||= "3888";
}

module.exports = { DESKTOP_MANAGED_ENV, desktopConfigurationEnvironment, applyEnvironment };
