"use strict";
// Tries a connection the way the Canvas will use it, and says in plain words what is wrong with it.
const { presetRequestHeaders } = require("../../packages/providers/preset-discovery.js");
const { anthropicEffortParameters, anthropicResponseMaxTokens, normalizedApiEffort, resolveApiConfig } = require("./api-config.js");
const { isEventStreamResponse, readProviderEventStream } = require("./api-stream.js");
const { apiReasoningParameters, reasoningEffortMapping } = require("../../packages/providers/reasoning-effort.js");
const { callCodexCli, resolveCodexLaunch } = require("../../packages/providers/codex-cli.js");
const { callClaudeCli } = require("../../packages/providers/claude-cli.js");
const { callKimiCli } = require("../../packages/providers/kimi-cli.js");
const { cliCandidates } = require("../../packages/providers/cli-discovery.js");
const { codexBundledModels, runClaudePreflight, runCodexPreflight, runKimiPreflight } = require("../../packages/providers/cli-preflight.js");

const DEFAULT_TIMEOUT_SECONDS = 180;
const PROVIDER_OPTIONS = "api, kimi-cli, codex-cli, or claude-cli";
function isPlaceholder(value) {
  return /^(?:your[_ -]|replace[_ -]|changeme|api[_ -]?key|sk-\.{3})/i.test(String(value || "").trim());
}
function apiEnvValue(env, name) {
  const canonical = String(env[`AI_API_${name}`] || "").trim();
  const legacyName = { KEY:"OPENAI_API_KEY", URL:"OPENAI_API_URL", MODEL:"OPENAI_MODEL", FORMAT:"OPENAI_API_FORMAT" }[name];
  return canonical || String(env[legacyName] || "").trim();
}
function normalizedEffort(value) {
  return String(value || "").trim();
}
function configuredTimeoutSeconds(env) {
  const text = String(env.AI_TIMEOUT_SECONDS || env.CODEX_CLI_TIMEOUT_SECONDS || env.CLAUDE_CLI_TIMEOUT_SECONDS || DEFAULT_TIMEOUT_SECONDS).trim(),
    value = Number(text);
  if (!Number.isInteger(value) || value < 10 || value > 600) throw new Error("AI_TIMEOUT_SECONDS must be an integer from 10 to 600.");
  return value;
}
function apiConfigurationIssues(env) {
  const issues = [], key = apiEnvValue(env, "KEY"), model = apiEnvValue(env, "MODEL"), apiUrl = apiEnvValue(env, "URL"), format = apiEnvValue(env, "FORMAT");
  if (!key || isPlaceholder(key)) issues.push("AI_API_KEY");
  if (!model || isPlaceholder(model)) issues.push("AI_API_MODEL");
  if (!apiUrl || isPlaceholder(apiUrl)) issues.push("AI_API_URL");
  else {
    try {
      const parsed = new URL(apiUrl);
      if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) issues.push("AI_API_URL");
    } catch { issues.push("AI_API_URL"); }
  }
  if (format && !["openai", "anthropic"].includes(format.toLowerCase())) issues.push("AI_API_FORMAT");
  if (env.PENECHO_AI_IMAGE_FORMAT && !["webp", "png"].includes(String(env.PENECHO_AI_IMAGE_FORMAT).trim().toLowerCase())) issues.push("PENECHO_AI_IMAGE_FORMAT");
  return [...new Set(issues)];
}
function safeApiDiagnostic(value, key) {
  let text = String(value || "").replace(/[\r\n\t]+/g, " ").trim();
  if (key) text = text.split(key).join("[redacted]");
  return text.slice(0, 500);
}
function connectionTestTimeoutError(message) {
  const error = new Error(message);
  error.code = "PENECHO_CONNECTION_TEST_TIMEOUT";
  return error;
}
async function testApiConnection(env, options = {}) {
  const issues = apiConfigurationIssues(env);
  if (issues.length) throw new Error(`API configuration is incomplete: ${issues.join(", ")}`);
  const apiUrl = apiEnvValue(env, "URL"), format = apiEnvValue(env, "FORMAT").toLowerCase(), model = apiEnvValue(env, "MODEL"), key = apiEnvValue(env, "KEY"),
    api = resolveApiConfig(apiUrl, format || undefined);
  if (!api) throw new Error("AI_API_URL and AI_API_FORMAT do not describe a compatible OpenAI or Anthropic endpoint.");
  const effort = normalizedApiEffort(api.format, env.AI_EFFORT), mapping = reasoningEffortMapping({ provider:"api", apiFormat:api.format, apiPreset:env.PENECHO_API_PRESET, apiUrl, model, effort }), reasoning = apiReasoningParameters({ apiFormat:api.format, apiPreset:env.PENECHO_API_PRESET, apiUrl, model, effort }), testImage = configuredTestImage(env), [imageHeader, imageData] = testImage.split(",", 2), imageType = imageHeader.slice(5).split(";", 1)[0];
  const request = api.format === "anthropic"
    ? {
        headers: { "Content-Type":"application/json", "x-api-key":key, "anthropic-version":"2023-06-01" },
        body: JSON.stringify({ model, max_tokens:anthropicResponseMaxTokens(effort), stream:true, ...(mapping.family === "minimax" ? reasoning : anthropicEffortParameters(effort, false, { apiUrl, model })), messages:[{ role:"user", content:[{ type:"text", text:"Inspect the attached test image and reply with OK only." }, { type:"image", source:{ type:"base64", media_type:imageType, data:imageData } }] }] }),
      }
    : {
        headers: { "Content-Type":"application/json", Authorization:`Bearer ${key}` },
        body: JSON.stringify({ model, stream:true, messages:[{ role:"user", content:[{ type:"text", text:"Inspect the attached test image and reply with OK only." }, { type:"image_url", image_url:{ url:testImage } }] }], ...reasoning }),
      };
  Object.assign(request.headers, presetRequestHeaders({ apiPreset:env.PENECHO_API_PRESET, apiUrl }));
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new Error("This Node.js version does not provide fetch().");
  const timeoutMs = options.timeoutMs || configuredTimeoutSeconds(env) * 1000, controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  let response, phase = "connecting";
  try {
    try {
      response = await fetchImpl(api.endpoint, { method:"POST", redirect:"error", signal:controller.signal, ...request });
    } catch (error) {
      if (controller.signal.aborted) throw error;
      throw new Error(`API connection failed: ${safeApiDiagnostic(error.message, key) || "network error"}`);
    }
    phase = "reading response";
    if (!response.ok) {
      const responseText = await response.text();
      const diagnostic = safeApiDiagnostic(responseText, key);
      throw new Error(`${api.format} API returned HTTP ${response.status}${diagnostic ? `: ${diagnostic}` : ""}`);
    }
    if (isEventStreamResponse(response)) await readProviderEventStream(response,api.format);
    else await response.text();
    return { format:api.format, status:response.status };
  } catch (error) {
    if (controller.signal.aborted) throw connectionTestTimeoutError(`API connection test timed out after ${Math.round(timeoutMs / 1000)} seconds.`);
    if (phase === "connecting") throw new Error(`API connection failed: ${safeApiDiagnostic(error.message, key) || "network error"}`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
const CONFIG_TEST_IMAGE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=";
const CONFIG_TEST_WEBP = "data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA4AAAAvAAAAAAcQEf0PRET/Aw==";
function configuredTestImage(env) {
  return String(env.PENECHO_AI_IMAGE_FORMAT || "webp").trim().toLowerCase() === "png" ? CONFIG_TEST_IMAGE : CONFIG_TEST_WEBP;
}
function cliTestError(error) {
  const message = String(error?.message || "CLI test failed.").replace(/[\r\n\t]+/g, " ").trim(),
    diagnostic = String(error?.diagnostic || "").replace(/[\r\n\t]+/g, " ").trim();
  return diagnostic ? `${message} ${diagnostic}`.slice(0, 800) : message.slice(0, 800);
}
function apiConnectionTestLabel(env, format) {
  const preset = String(env.PENECHO_API_PRESET || "").trim().toLowerCase();
  if (preset.startsWith("kimi-")) return "Kimi";
  if (preset.startsWith("minimax-")) return "MiniMax";
  return format === "openai" ? "OpenAI-compatible" : format;
}
function resolveDefaultCodexConfiguration(configuration, options = {}) {
  if (configuration?.provider !== "codex-cli") return configuration;
  const configured = String(configuration.env?.CODEX_CLI_PATH || "").trim();
  if (configured && configured !== "codex") return configuration;
  try {
    resolveCodexLaunch("codex", configuration.env);
    return configuration;
  } catch {}
  const candidates = cliCandidates("codex-cli", {
    env:configuration.env,
    home:configuration.home,
    stateDir:configuration.stateDir,
    platform:options.platform,
    configuredPath:"",
    appFolders:options.appFolders,
    systemDirs:options.systemDirs,
  });
  if (!candidates.length) return configuration;
  return { ...configuration, env:{ ...configuration.env, CODEX_CLI_PATH:candidates[0].executable } };
}
async function testConfiguredProvider(configuration, options = {}) {
  const provider = configuration.provider;
  if (!["api", "kimi-cli", "codex-cli", "claude-cli"].includes(provider)) throw new Error(`AI_PROVIDER must be ${PROVIDER_OPTIONS}.`);
  const requestedTimeoutMs = Number(options.timeoutMs),
    timeoutMs = Number.isFinite(requestedTimeoutMs) && requestedTimeoutMs > 0 ? requestedTimeoutMs : configuredTimeoutSeconds(configuration.env) * 1000;
  if (provider === "api") {
    const result = await (options.apiTester || testApiConnection)(configuration.env, { fetchImpl:options.fetchImpl, timeoutMs });
    return `${apiConnectionTestLabel(configuration.env, result.format)} API responded with HTTP ${result.status}.`;
  }
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  const atlasImage = configuredTestImage(configuration.env);
  try {
    const activeConfiguration = provider === "codex-cli" ? resolveDefaultCodexConfiguration(configuration, options) : configuration;
    const preflight = provider === "kimi-cli"
      ? await runKimiPreflight(activeConfiguration, { runner:options.runner })
      : provider === "codex-cli"
        ? await runCodexPreflight(activeConfiguration, { runner:options.runner })
        : await runClaudePreflight(activeConfiguration, { runner:options.runner });
    if (controller.signal.aborted) throw connectionTestTimeoutError(`Connection test timed out after ${Math.round(timeoutMs / 1000)} seconds.`);
    if (!preflight.ok) throw new Error(preflight.error);
    if (provider === "codex-cli") {
      const model = normalizedEffort(activeConfiguration.env.CODEX_CLI_MODEL);
      const models = model ? await codexBundledModels(activeConfiguration, { runner:options.runner }) : [];
      if (controller.signal.aborted) throw connectionTestTimeoutError(`Connection test timed out after ${Math.round(timeoutMs / 1000)} seconds.`);
      if (model && !models.some(candidate => candidate.toLowerCase() === model.toLowerCase())) {
        throw new Error(`Codex model "${model}" is not present in ${preflight.version}'s bundled model catalog. The configuration was saved; upgrade Codex or choose another model.`);
      }
    }
    const common = {
      effort:reasoningEffortMapping({ provider, model:activeConfiguration.env[provider === "kimi-cli" ? "KIMI_CLI_MODEL" : provider === "codex-cli" ? "CODEX_CLI_MODEL" : "CLAUDE_CLI_MODEL"], effort:normalizedEffort(activeConfiguration.env.AI_EFFORT) || "medium" }).requested,
      prompt:"Inspect the attached PenEcho connection-test image and reply with OK only. Do not use tools.",
      atlasImage,
      signal:controller.signal,
      env:activeConfiguration.env,
    };
    if (provider === "kimi-cli") await (options.kimiCaller || callKimiCli)({ ...common, executable:activeConfiguration.env.KIMI_CLI_PATH || "kimi", model:normalizedEffort(activeConfiguration.env.KIMI_CLI_MODEL) || null });
    else if (provider === "codex-cli") await (options.codexCaller || callCodexCli)({ ...common, executable:activeConfiguration.env.CODEX_CLI_PATH || "codex", model:normalizedEffort(activeConfiguration.env.CODEX_CLI_MODEL) || null });
    else await (options.claudeCaller || callClaudeCli)({ ...common, executable:activeConfiguration.env.CLAUDE_CLI_PATH || "claude", model:normalizedEffort(activeConfiguration.env.CLAUDE_CLI_MODEL) || null, systemPrompt:"You are running a PenEcho connection test. Do not use tools. Reply with OK only." });
    return `${preflight.version}; the selected ${provider === "kimi-cli" ? "Kimi" : provider === "codex-cli" ? "Codex" : "Claude"} model, image input, and reasoning effort responded successfully.`;
  } catch (error) {
    if (controller.signal.aborted) throw connectionTestTimeoutError(`Connection test timed out after ${Math.round(timeoutMs / 1000)} seconds.`);
    throw new Error(cliTestError(error));
  } finally { clearTimeout(timer); }
}

module.exports = { PROVIDER_OPTIONS, CONFIG_TEST_WEBP, CONFIG_TEST_IMAGE, DEFAULT_TIMEOUT_SECONDS, isPlaceholder, apiEnvValue, normalizedEffort, configuredTimeoutSeconds, apiConfigurationIssues, safeApiDiagnostic, connectionTestTimeoutError, testApiConnection, configuredTestImage, cliTestError, apiConnectionTestLabel, resolveDefaultCodexConfiguration, testConfiguredProvider };
