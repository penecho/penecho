"use strict";
// The model connections in Settings: reading, checking, saving and choosing one for a request.
const { readConnectionStore, writeConnectionStore, isUsableConnection, connectionEnvironment, withConnectionOverride } = require("../../modules/models/connection-store.js");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");
const { URL } = require("url");
const { MIN_MAX_TOKENS, configuredMaxTokens, normalizedApiEffort, resolveApiConfig } = require("../../modules/models/api-config.js");
const { DEFAULT_REASONING_EFFORT } = require("../../packages/providers/reasoning-effort.js");
const { MIN_CANVAS_AGENT_TURN_LIMIT, validCanvasAgentTurnLimit } = require("../../modules/canvas-agent/turn-limit.js");
const { imageEncoder } = require("./sharp.js");
const additionalApiPresets = require("../../packages/providers/api-presets.js");
const { CLOUD_STATE_DIRECTORY, CONFIG_FILE, CONNECTIONS_FILE, STATE_DIRECTORY } = require("../../packages/platform/places.js");
const { MAX_AI_CONNECTIONS } = require("./limits.js");
const { AI_IMAGE_FORMAT, API_PRESETS, API_PRESET_IDS, AUTO_AI_DELAY_MS, CANVAS_AGENT_TURN_LIMIT, MODEL_MAX_TOKENS, REQUEST_TRACE_ENABLED, REQUEST_TRACE_LIMIT, canvasAgentAutoOpenValue, canvasAgentTurnLimitValid, debugArtifactsValue, maxTokensValid, normalizeAiProvider, normalizeDeepSeekSearchProvider, requestTraceLimitValid, requestTraceValue } = require("./options.js");
const { app } = require("./app.js");
const { applyHotProviderConfiguration, current, timeoutValid } = require("./current.js");
const { browserRequestError } = require("./access.js");

function parseConfigFile(file) {
  if (!file) return {};
  try {
    const values = {};
    for (const rawLine of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const separator = line.indexOf("=");
      if (separator < 1) continue;
      const name = line.slice(0, separator).trim(), raw = line.slice(separator + 1).trim();
      if (!/^[A-Z][A-Z0-9_]*$/.test(name)) continue;
      try { values[name] = raw.startsWith('"') ? JSON.parse(raw) : raw; }
      catch { values[name] = raw; }
    }
    return values;
  } catch (error) {
    if (error?.code === "ENOENT") return {};
    throw error;
  }
}
function serializeConfigValue(value) {
  const text = String(value ?? "");
  return /^[A-Za-z0-9_./:@+\-=]+$/.test(text) ? text : JSON.stringify(text);
}
function readConnectionsFile() {
  return readConnectionStore(CONNECTIONS_FILE, { legacyConnection:LEGACY_CONNECTION });
}
function writeConnectionsFile(store) {
  writeConnectionStore(CONNECTIONS_FILE, store);
  refreshPrimaryConnection(store);
}
function inferredApiPreset(format, url) {
  const normalizedFormat = String(format || "").trim().toLowerCase(), normalizedUrl = String(url || "").trim().replace(/\/+$/, "");
  return Object.entries(API_PRESETS).find(([id, preset]) => !additionalApiPresets.get(id) && preset.format === normalizedFormat && preset.url === normalizedUrl)?.[0] || "";
}
function connectionTitle(connection) {
  if (connection.provider === "api") return connection.apiModel || "API";
  return connection.cliModel || { "kimi-cli":"Kimi CLI", "codex-cli":"Codex CLI", "claude-cli":"Claude CLI" }[connection.provider] || "CLI";
}
function connectionFromEnvironment(id = "default") {
  const provider = current.AI_PROVIDER || "api";
  const connection = {
    id, provider, effort:current.AI_EFFORT || DEFAULT_REASONING_EFFORT,
    ...(provider === "api" ? { apiFormat:current.API?.format || current.API_FORMAT || "openai", apiUrl:current.API_BASE_URL || "", apiModel:current.MODEL || "", apiKey:current.API_KEY || "" } : {}),
    ...(provider === "kimi-cli" ? { cliModel:current.KIMI_CLI.model || "", cliPath:current.KIMI_CLI.executable || "kimi" } : {}),
    ...(provider === "codex-cli" ? { cliModel:current.CODEX_CLI.model || "", cliPath:current.CODEX_CLI.executable || "codex" } : {}),
    ...(provider === "claude-cli" ? { cliModel:current.CLAUDE_CLI.model || "", cliPath:current.CLAUDE_CLI.executable || "claude" } : {}),
  };
  if (provider === "api") connection.apiPreset = current.API_PRESET || inferredApiPreset(connection.apiFormat, connection.apiUrl);
  connection.name = connectionTitle(connection);
  return connection;
}
function connectionPublicValue(connection) {
  const api = connection.provider === "api";
  return {
    id:connection.id,
    name:connectionTitle(connection),
    provider:connection.provider,
    removable:connection.id !== "cli-override",
    effort:connection.effort || DEFAULT_REASONING_EFFORT,
    ...(api ? { apiFormat:connection.apiFormat, apiPreset:connection.apiPreset || inferredApiPreset(connection.apiFormat, connection.apiUrl), apiUrl:connection.apiUrl, apiModel:connection.apiModel, hasApiKey:Boolean(connection.apiKey) } : { cliModel:connection.cliModel || "", cliPath:connection.cliPath || connection.provider.replace("-cli", "") }),
  };
}
function connectionUpdates(connection) {
  const provider = connection.provider;
  return {
    AI_PROVIDER:provider,
    AI_EFFORT:connection.effort || DEFAULT_REASONING_EFFORT,
    ...(provider === "api" ? { AI_API_FORMAT:connection.apiFormat, AI_API_URL:connection.apiUrl, AI_API_MODEL:connection.apiModel, AI_API_KEY:connection.apiKey, PENECHO_API_PRESET:connection.apiPreset || "" } : {}),
    ...(provider === "kimi-cli" ? { KIMI_CLI_MODEL:connection.cliModel || "", KIMI_CLI_PATH:connection.cliPath || "kimi" } : {}),
    ...(provider === "codex-cli" ? { CODEX_CLI_MODEL:connection.cliModel || "", CODEX_CLI_PATH:connection.cliPath || "codex" } : {}),
    ...(provider === "claude-cli" ? { CLAUDE_CLI_MODEL:connection.cliModel || "", CLAUDE_CLI_PATH:connection.cliPath || "claude" } : {}),
  };
}
function connectionEffort(value) {
  const effort = String(value || "").trim() || DEFAULT_REASONING_EFFORT;
  if (effort.length > 128 || /[\r\n\0]/.test(effort)) throw new Error("Enter a valid reasoning value.");
  return effort;
}
function normalizeConnection(input, existing = null) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Connection is invalid.");
  input = additionalApiPresets.route(input);
  const provider = normalizeAiProvider(input.provider), effort = connectionEffort(input.effort);
  if (!provider) throw new Error("Choose an AI provider.");
  const id = existing?.id || crypto.randomUUID(), connection = { id, provider, effort };
  if (provider === "api") {
    const apiFormat = String(input.apiFormat || "").trim().toLowerCase(), apiUrl = String(input.apiUrl || "").trim().replace(/\/+$/, ""), apiModel = String(input.apiModel || "").trim(), enteredKey = String(input.apiKey || "").trim(), apiKey = enteredKey || existing?.apiKey, requestedPreset = String(input.apiPreset || "").trim();
    if (!new Set(["openai", "anthropic"]).has(apiFormat)) throw new Error("Choose an API format.");
    if (requestedPreset && !API_PRESET_IDS.has(requestedPreset)) throw new Error("Choose a supported API preset.");
    let url;
    try { url = new URL(apiUrl); } catch { throw new Error("Enter a valid API base URL."); }
    if (!new Set(["http:", "https:"]).has(url.protocol) || !url.hostname || url.username || url.password) throw new Error("Enter an HTTP(S) API URL without embedded credentials.");
    if (!apiModel || apiModel.length > 200 || /[\r\n\0]/.test(apiModel)) throw new Error("Enter a valid model name.");
    if (!apiKey || apiKey.length > 8192 || /[\r\n\0]/.test(apiKey)) throw new Error("Enter a valid API key.");
    if (additionalApiPresets.get(requestedPreset) && !enteredKey && existing &&
        (existing.apiPreset !== requestedPreset || additionalApiPresets.editorUrl(existing) !== additionalApiPresets.editorUrl({ apiPreset:requestedPreset, apiUrl }))) {
      throw new Error("Enter the API key for the newly selected service or endpoint.");
    }
    Object.assign(connection, { apiFormat, apiPreset:requestedPreset || inferredApiPreset(apiFormat, apiUrl), apiUrl, apiModel, apiKey });
  } else {
    const cliModel = String(input.cliModel || "").trim(), cliPath = String(input.cliPath || provider.replace("-cli", "")).trim();
    if ([cliModel, cliPath].some(value => value.length > 1024 || /[\r\n\0]/.test(value)) || !cliPath) throw new Error("Enter a valid CLI command or path.");
    Object.assign(connection, { cliModel, cliPath });
  }
  connection.name = connectionTitle(connection);
  return connection;
}
// Capture the legacy configuration exactly once, before applying the unified store.
const LEGACY_CONNECTION = current.AI_PROVIDER || current.API_BASE_URL || current.MODEL || current.API_KEY ? connectionFromEnvironment() : null;
const CONNECTION_OVERRIDE = (() => { try { return JSON.parse(process.env.PENECHO_CONNECTION_OVERRIDE || "{}"); } catch { return {}; } })();
function connectionStore() { return withConnectionOverride(readConnectionsFile(), CONNECTION_OVERRIDE); }
function refreshPrimaryConnection(store) {
  const first = withConnectionOverride(store, CONNECTION_OVERRIDE).connections[0];
  current.primaryConnectionId = first?.id || "";
  Object.assign(process.env, connectionEnvironment(first));
  current.API_FORMAT = "openai"; current.API_BASE_URL = ""; current.API_KEY = ""; current.MODEL = ""; current.API_PRESET = ""; current.AI_EFFORT = null;
  current.KIMI_CLI = { ...current.KIMI_CLI, model:null, executable:"kimi" };
  current.CODEX_CLI = { ...current.CODEX_CLI, model:null, executable:"codex" };
  current.CLAUDE_CLI = { ...current.CLAUDE_CLI, model:null, executable:"claude" };
  applyHotProviderConfiguration(first ? connectionUpdates(first) : { AI_PROVIDER:"" });
}
try { refreshPrimaryConnection(connectionStore()); } catch {
  refreshPrimaryConnection({ connections:[] });
  console.warn("PenEcho: AI connection storage could not be read. Repair connections.json to configure AI connections.");
}
function writeCanvasConfiguration(updates) {
  if (!CONFIG_FILE) throw new Error("This PenEcho process does not have a writable configuration file.");
  const values = parseConfigFile(CONFIG_FILE);
  for (const [name, value] of Object.entries(updates)) values[name] = String(value);
  const temporary = `${CONFIG_FILE}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive:true, mode:0o700 });
  fs.writeFileSync(temporary, `${Object.keys(values).sort().map(name => `${name}=${serializeConfigValue(values[name])}`).join("\n")}\n`, { encoding:"utf8", mode:0o600 });
  fs.renameSync(temporary, CONFIG_FILE);
  try { fs.chmodSync(CONFIG_FILE, 0o600); } catch (error) { if (process.platform !== "win32") throw error; }
}
function canvasSettings() {
  const store = connectionStore(), connections = store.connections;
  return {
    connections:connections.map(connectionPublicValue),
    hasUsableConnection:connections.some(isUsableConnection),
    openConnections:process.env.PENECHO_OPEN_CONNECTIONS === "true",
    connectionLimit:MAX_AI_CONNECTIONS,
    provider:current.AI_PROVIDER || "api",
    apiFormat:current.API?.format || current.API_FORMAT || "openai",
    apiPreset:current.API_PRESET || "",
    apiUrl:current.API_BASE_URL || "https://api.openai.com/v1",
    apiModel:current.MODEL || "",
    hasApiKey:Boolean(current.API_KEY),
    hasTavilyApiKey:Boolean(current.TAVILY_API_KEY),
    hasDeepSeekSearchApiKey:Boolean(current.DEEPSEEK_SEARCH_API_KEY),
    deepSeekSearchProvider:current.DEEPSEEK_SEARCH_PROVIDER,
    webSearchAvailable:true,
    kimiCliModel:current.KIMI_CLI.model || "", kimiCliPath:current.KIMI_CLI.executable || "kimi",
    codexModel:current.CODEX_CLI.model || "", codexPath:current.CODEX_CLI.executable || "codex",
    claudeModel:current.CLAUDE_CLI.model || "", claudePath:current.CLAUDE_CLI.executable || "claude",
    effort:current.AI_EFFORT || DEFAULT_REASONING_EFFORT,
    timeoutSeconds:current.MODEL_TIMEOUT_MS / 1000,
    maxTokens:MODEL_MAX_TOKENS,
    canvasAgentTurnLimit:CANVAS_AGENT_TURN_LIMIT,
    autoDelaySeconds:AUTO_AI_DELAY_MS / 1000,
    imageFormat:AI_IMAGE_FORMAT || "webp",
    requestTrace:REQUEST_TRACE_ENABLED,
    requestTraceLimit:REQUEST_TRACE_LIMIT,
  };
}
function findConnection(store, id) {
  if (String(id).startsWith("hosted:")) return app.cloudConnector?.hostedConnection(id) || null;
  return store.connections.find(connection => connection.id === id) || null;
}
function updateConnectionStore(input) {
  const action = String(input?.action || "").trim(), store = readConnectionsFile();
  if (action === "activate") {
    // Older clients used a server-wide activation action. Selection is now
    // device-local, so keep this endpoint compatible without changing state.
    if (!findConnection(store, String(input.id || ""))) throw new Error("Connection was not found.");
    return canvasSettings();
  }
  if (action === "delete") {
    const id = String(input.id || "");
    if (!id) throw new Error("Connection was not found.");
    if (!store.connections.some(connection => connection.id === id)) throw new Error("Connection was not found.");
    const connections = store.connections.filter(connection => connection.id !== id);
    writeConnectionsFile({ ...store, connections });
    return canvasSettings();
  }
  if (action === "save") {
    const requestedId = String(input.id || "").trim(), existing = requestedId ? findConnection(store, requestedId) : null;
    if (requestedId && !existing && !(requestedId === "cli-override" && connectionStore().connections[0]?.id === "cli-override")) throw new Error("Connection was not found.");
    if (!existing && store.connections.length >= MAX_AI_CONNECTIONS) throw new Error(`You can save up to ${MAX_AI_CONNECTIONS} connections.`);
    const connection = normalizeConnection(input.connection, existing);
    if (existing) {
      const index = store.connections.findIndex(item => item.id === existing.id);
      store.connections[index] = connection;
    } else store.connections.push(connection);
    writeConnectionsFile(store);
    return { ...canvasSettings(), savedId:connection.id };
  }
  throw new Error("Choose a connection action.");
}
function normalizeCanvasSettings(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Settings are invalid.");
  const scope = String(input.scope || "").trim();
  if (!new Set(["api", "system", "search"]).has(scope)) throw new Error("Choose which settings to save.");
  if (scope === "search") {
    const tavilyApiKey = String(input.tavilyApiKey || "").trim(), deepseekSearchApiKey=String(input.deepseekSearchApiKey||"").trim(), requestedDeepSeekSearchProvider=String(input.deepSeekSearchProvider||"").trim(), deepSeekSearchProvider=requestedDeepSeekSearchProvider?normalizeDeepSeekSearchProvider(requestedDeepSeekSearchProvider):current.DEEPSEEK_SEARCH_PROVIDER;
    if (tavilyApiKey.length > 4096 || /[\r\n\0]/.test(tavilyApiKey)) throw new Error("The Tavily API key is invalid.");
    if (deepseekSearchApiKey.length > 8192 || /[\r\n\0]/.test(deepseekSearchApiKey)) throw new Error("The DeepSeek search API key is invalid.");
    if (!deepSeekSearchProvider) throw new Error("Choose where the DeepSeek Flash search key comes from.");
    return { PENECHO_SETTINGS_SCOPE:scope, DEEPSEEK_SEARCH_PROVIDER:deepSeekSearchProvider, ...(deepseekSearchApiKey ? { DEEPSEEK_SEARCH_API_KEY:deepseekSearchApiKey } : {}), ...(tavilyApiKey ? { TAVILY_API_KEY:tavilyApiKey } : {}) };
  }
  const provider = normalizeAiProvider(input.provider), format = String(input.apiFormat || "").trim().toLowerCase(), preset = String(input.apiPreset || "").trim(), urlText = String(input.apiUrl || "").trim(), model = String(input.apiModel || "").trim(), key = String(input.apiKey || "").trim(), effort = connectionEffort(input.effort), imageFormat = String(input.imageFormat || "").trim().toLowerCase(), timeout = Number(input.timeoutSeconds), maxTokens = configuredMaxTokens(input.maxTokens), agentTurnLimit = input.canvasAgentTurnLimit === undefined ? CANVAS_AGENT_TURN_LIMIT : Number(input.canvasAgentTurnLimit), autoDelay = Number(input.autoDelaySeconds), traceLimit = Number(input.requestTraceLimit);
  if (scope === "api" && !provider) throw new Error("Choose an AI provider.");
  let url;
  if (scope === "api" && provider === "api") {
    if (!new Set(["openai", "anthropic"]).has(format)) throw new Error("Choose an API format.");
    if (preset && !API_PRESET_IDS.has(preset)) throw new Error("Choose a supported API preset.");
    try { url = new URL(urlText); } catch { throw new Error("Enter a valid API base URL."); }
    if (!new Set(["http:", "https:"]).has(url.protocol) || !url.hostname || url.username || url.password) throw new Error("Enter an HTTP(S) API URL without embedded credentials.");
    if (!model || model.length > 200 || /[\r\n\0]/.test(model)) throw new Error("Enter a valid model name.");
    if (!key && !current.API_KEY) throw new Error("Enter an API key.");
    if (key.length > 8192 || /[\r\n\0]/.test(key)) throw new Error("The API key is invalid.");
  }
  if (!Number.isInteger(timeout) || timeout < 10 || timeout > 600) throw new Error("Timeout must be between 10 and 600 seconds.");
  if (maxTokens === null) throw new Error(`MAX_TOKENS must be an integer larger than ${MIN_MAX_TOKENS}.`);
  if (!validCanvasAgentTurnLimit(agentTurnLimit)) throw new Error(`PenEcho Agent rounds per request must be an integer of at least ${MIN_CANVAS_AGENT_TURN_LIMIT}.`);
  if (!Number.isFinite(autoDelay) || autoDelay < 0 || autoDelay > 60 || !Number.isInteger(autoDelay * 10)) throw new Error("Auto AI delay must be between 0 and 60 seconds with at most one decimal place.");
  if (!new Set(["webp", "png"]).has(imageFormat)) throw new Error("Choose a supported canvas image format.");
  if (!Number.isInteger(traceLimit) || traceLimit < 1 || traceLimit > 1000) throw new Error("Request trace limit must be between 1 and 1000.");
  const cliFields = provider === "kimi-cli" ? ["KIMI_CLI_MODEL", "KIMI_CLI_PATH", input.kimiCliModel, input.kimiCliPath, "kimi"] : provider === "codex-cli" ? ["CODEX_CLI_MODEL", "CODEX_CLI_PATH", input.codexModel, input.codexPath, "codex"] : provider === "claude-cli" ? ["CLAUDE_CLI_MODEL", "CLAUDE_CLI_PATH", input.claudeModel, input.claudePath, "claude"] : null;
  if (cliFields && [cliFields[2], cliFields[3]].some(value => /[\r\n\0]/.test(String(value || "")))) throw new Error("CLI settings contain invalid characters.");
  return {
    PENECHO_SETTINGS_SCOPE:scope,
    AI_PROVIDER:provider, ...(provider === "api" ? { AI_API_FORMAT:format, AI_API_URL:urlText.replace(/\/+$/, ""), AI_API_MODEL:model, PENECHO_API_PRESET:preset || inferredApiPreset(format, urlText), ...(key ? { AI_API_KEY:key } : {}) } : {}),
    ...(cliFields ? { [cliFields[0]]:String(cliFields[2] || "").trim(), [cliFields[1]]:String(cliFields[3] || cliFields[4]).trim() } : {}),
    AI_EFFORT:effort, AI_TIMEOUT_SECONDS:String(timeout), MAX_TOKENS:String(maxTokens), PENECHO_CANVAS_AGENT_TURN_LIMIT:String(agentTurnLimit),
    AUTO_AI_DELAY_SECONDS:String(autoDelay), PENECHO_AI_IMAGE_FORMAT:imageFormat,
    PENECHO_REQUEST_TRACE:String(input.requestTrace === true), PENECHO_REQUEST_TRACE_LIMIT:String(traceLimit),
  };
}
function normalizeSearchTestRequest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Search test settings are invalid.");
  const requestedProvider=String(input.deepSeekSearchProvider||"").trim(), deepSeekSearchProvider=normalizeDeepSeekSearchProvider(requestedProvider)||current.DEEPSEEK_SEARCH_PROVIDER,
    submittedDeepSeekKey=String(input.deepseekSearchApiKey||"").trim(), submittedTavilyKey=String(input.tavilyApiKey||"").trim();
  if (!deepSeekSearchProvider) throw new Error("Choose where the DeepSeek Flash search key comes from.");
  if (submittedDeepSeekKey.length > 8192 || /[\r\n\0]/.test(submittedDeepSeekKey)) throw new Error("The DeepSeek search API key is invalid.");
  if (submittedTavilyKey.length > 4096 || /[\r\n\0]/.test(submittedTavilyKey)) throw new Error("The Tavily API key is invalid.");
  return {
    deepseekProvider:deepSeekSearchProvider,
    deepseekApiKey:submittedDeepSeekKey||current.DEEPSEEK_SEARCH_API_KEY||"",
    tavilyApiKey:submittedTavilyKey||current.TAVILY_API_KEY||"",
  };
}
function providerConfigurationError(provider = activeProviderSnapshot()) {
  if (!provider.provider) return "AI_PROVIDER must be api, kimi-cli, codex-cli, or claude-cli.";
  if (provider.provider === "api" && (!provider.api || !provider.model)) return "Server must configure a valid AI_API_URL base URL and AI_API_MODEL. AI_API_FORMAT, when set, must be openai or anthropic.";
  if (provider.provider === "api" && !provider.apiKey) return "Server is missing AI_API_KEY.";
  if (!AI_IMAGE_FORMAT) return "PENECHO_AI_IMAGE_FORMAT must be webp or png when set.";
  if (canvasAgentAutoOpenValue === null) return "PENECHO_CANVAS_AGENT_AUTO_OPEN must be true or false when set.";
  if (AI_IMAGE_FORMAT === "webp" && !imageEncoder()) return "WebP image encoding is unavailable. Reinstall PenEcho so its Sharp dependency is present, or select PNG in Settings.";
  if (debugArtifactsValue === null) return "PENECHO_DEBUG_ARTIFACTS must be true or false when set.";
  if (requestTraceValue === null) return "PENECHO_REQUEST_TRACE must be true or false when set.";
  if (!requestTraceLimitValid) return "PENECHO_REQUEST_TRACE_LIMIT must be an integer between 1 and 1000.";
  if (!canvasAgentTurnLimitValid) return `PENECHO_CANVAS_AGENT_TURN_LIMIT must be an integer of at least ${MIN_CANVAS_AGENT_TURN_LIMIT}.`;
  if (!timeoutValid) return "AI_TIMEOUT_SECONDS must be an integer from 10 to 600.";
  if (!maxTokensValid) return `MAX_TOKENS must be an integer larger than ${MIN_MAX_TOKENS}.`;
  return null;
}
function activeProviderSnapshot() {
  return {
    connectionId:current.primaryConnectionId,
    connectionName:current.AI_PROVIDER === "api" ? current.MODEL : current.AI_PROVIDER,
    provider:current.AI_PROVIDER,
    aiEffort:current.AI_EFFORT,
    apiEffort:current.API_EFFORT,
    api:current.API ? { ...current.API } : null,
    apiPreset:current.API_PRESET,
    apiUrl:current.API_BASE_URL || "",
    apiKey:current.API_KEY,
    model:current.MODEL,
    kimi:{ ...current.KIMI_CLI },
    codex:{ ...current.CODEX_CLI },
    claude:{ ...current.CLAUDE_CLI },
    local:current.LOCAL_CLI ? { ...current.LOCAL_CLI } : null,
    timeoutMs:current.MODEL_TIMEOUT_MS,
  };
}
function connectionProviderSnapshot(connection) {
  const provider = connection.provider, effort = connection.effort || DEFAULT_REASONING_EFFORT,
    api = provider === "api" ? resolveApiConfig(connection.apiUrl, connection.apiFormat) : null,
    cli = provider === "api" ? null : {
      executable:connection.cliPath || provider.replace("-cli", ""),
      model:connection.cliModel || null,
      effort,
      timeoutMs:current.MODEL_TIMEOUT_MS,
    },
    local = provider === "kimi-cli" ? { ...cli, label:"Kimi CLI", doctor:"kimi" }
      : provider === "codex-cli" ? { ...cli, label:"Codex CLI", doctor:"codex" }
        : provider === "claude-cli" ? { ...cli, label:"Claude CLI", doctor:"claude" } : null;
  return {
    connectionId:connection.id || "default",
    hosted:connection.hosted === true,
    connectionName:connection.name || connection.apiModel || connection.cliModel || connection.provider,
    provider,
    aiEffort:effort,
    apiEffort:provider === "api" ? normalizedApiEffort(api?.format, effort) : null,
    apiPreset:provider === "api" ? connection.apiPreset || inferredApiPreset(connection.apiFormat, connection.apiUrl) : "",
    apiUrl:provider === "api" ? connection.apiUrl : "",
    api,
    apiKey:provider === "api" ? connection.apiKey : null,
    model:provider === "api" ? connection.apiModel : null,
    kimi:provider === "kimi-cli" ? { ...cli } : { ...current.KIMI_CLI },
    codex:provider === "codex-cli" ? { ...cli } : { ...current.CODEX_CLI },
    claude:provider === "claude-cli" ? { ...cli } : { ...current.CLAUDE_CLI },
    local,
    timeoutMs:current.MODEL_TIMEOUT_MS,
  };
}
function connectionTestConfiguration(connection) {
  const provider = connection.provider, env = {
    ...process.env,
    AI_PROVIDER:provider,
    AI_EFFORT:connection.effort,
    AI_TIMEOUT_SECONDS:String(Math.min(30, current.MODEL_TIMEOUT_MS / 1000)),
    PENECHO_AI_IMAGE_FORMAT:AI_IMAGE_FORMAT || "webp",
    ...(provider === "api" ? { AI_API_FORMAT:connection.apiFormat, AI_API_URL:connection.apiUrl, AI_API_MODEL:connection.apiModel, AI_API_KEY:connection.apiKey, PENECHO_API_PRESET:connection.apiPreset || inferredApiPreset(connection.apiFormat, connection.apiUrl) } : {}),
    ...(provider === "kimi-cli" ? { KIMI_CLI_MODEL:connection.cliModel || "", KIMI_CLI_PATH:connection.cliPath || "kimi" } : {}),
    ...(provider === "codex-cli" ? { CODEX_CLI_MODEL:connection.cliModel || "", CODEX_CLI_PATH:connection.cliPath || "codex" } : {}),
    ...(provider === "claude-cli" ? { CLAUDE_CLI_MODEL:connection.cliModel || "", CLAUDE_CLI_PATH:connection.cliPath || "claude" } : {}),
  };
  return { provider, env, cwd:process.cwd(), home:process.env.HOME || process.env.USERPROFILE || os.homedir(), stateDir:STATE_DIRECTORY || CLOUD_STATE_DIRECTORY };
}
function connectionTestErrorMessage(error, provider) {
  const message = String(error?.message || "Connection test failed.").trim();
  if (provider !== "kimi-cli") return message;
  return message.split("Kimi Code CLI is not available.", 1)[0].trim() || "Kimi Code CLI connection test failed.";
}
async function requestProviderSnapshot(req) {
  const requestedId = String(req.headers["x-penecho-connection"] || "default").trim();
  if (requestedId.startsWith("hosted:")) {
    const authorizationError = browserRequestError(req);
    if (authorizationError) throw Object.assign(new Error(authorizationError), { status:403 });
    await app.cloudConnector.prepareHostedConnection(requestedId);
  }
  const store = connectionStore(),
    connection = findConnection(store, requestedId) || (requestedId === "default" ? store.connections[0] : null);
  if (!connection) throw Object.assign(new Error("The selected PenEcho model is unavailable. Refresh AI connections."), { status:409, code:"CONNECTION_STALE" });
  return connectionProviderSnapshot(connection);
}

module.exports = { parseConfigFile, readConnectionsFile, writeConnectionsFile, inferredApiPreset, connectionTitle, connectionEffort, normalizeConnection, connectionStore, writeCanvasConfiguration, canvasSettings, findConnection, updateConnectionStore, normalizeCanvasSettings, normalizeSearchTestRequest, providerConfigurationError, activeProviderSnapshot, connectionProviderSnapshot, connectionTestConfiguration, connectionTestErrorMessage, requestProviderSnapshot };
