"use strict";
// Asking a provider which models it has.
const { URL } = require("url");
const { resolveApiConfig } = require("../../modules/models/api-config.js");
const additionalApiPresets = require("../../packages/providers/api-presets.js");
const { discoverPresetModels } = require("../../packages/providers/preset-discovery.js");
const { MODEL_DISCOVERY_MAX_ID_LENGTH, MODEL_DISCOVERY_MAX_MODELS, MODEL_DISCOVERY_MAX_RESPONSE_BYTES, MODEL_DISCOVERY_TIMEOUT_MS } = require("./limits.js");
const { API_PRESET_IDS, normalizeAiProvider } = require("./options.js");
const { connectionStore, findConnection } = require("./connections.js");

function normalizeModelDiscoveryRequest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Connection is invalid.");
  const requestedId = String(input.id || "").trim();
  if (requestedId.length > 128 || /[\r\n\0]/.test(requestedId)) throw new Error("Connection was not found.");
  const store = connectionStore(), existing = requestedId ? findConnection(store, requestedId) : null;
  if (requestedId && !existing) throw new Error("Connection was not found.");
  const connection = input.connection;
  if (!connection || typeof connection !== "object" || Array.isArray(connection) || normalizeAiProvider(connection.provider) !== "api") throw new Error("Choose an API connection.");
  const apiFormat = String(connection.apiFormat || "").trim().toLowerCase();
  if (!new Set(["openai", "anthropic"]).has(apiFormat)) throw new Error("Choose an API format.");
  if (typeof connection.apiUrl !== "string" || connection.apiUrl.length > 2048 || /[\r\n\0]/.test(connection.apiUrl)) throw new Error("Enter a valid API base URL.");
  const apiUrl = connection.apiUrl.trim().replace(/\/+$/, "");
  let url;
  try { url = new URL(apiUrl); } catch { throw new Error("Enter a valid API base URL."); }
  if (!new Set(["http:", "https:"]).has(url.protocol) || !url.hostname || url.username || url.password || url.search || url.hash) throw new Error("Enter an HTTP(S) API base URL without a query, fragment, or embedded credentials.");
  if (typeof connection.apiKey !== "string" || connection.apiKey.length > 8192 || /[\r\n\0]/.test(connection.apiKey)) throw new Error("Enter a valid API key.");
  const enteredKey = connection.apiKey.trim();
  const savedKey = !enteredKey && existing?.provider === "api" && typeof existing.apiKey === "string" ? existing.apiKey : "";
  const apiKey = enteredKey || savedKey;
  if (!apiKey || apiKey.length > 8192 || /[\r\n\0]/.test(apiKey)) throw new Error("Enter an API key, or edit a connection with a saved key.");
  if (!resolveApiConfig(apiUrl, apiFormat)) throw new Error("Enter a valid API base URL for the selected format.");
  const apiPreset = String(connection.apiPreset || "");
  if (apiPreset && !API_PRESET_IDS.has(apiPreset)) throw new Error("Choose a supported API preset.");
  if (additionalApiPresets.get(apiPreset) && !enteredKey && existing &&
      (existing.apiPreset !== apiPreset || additionalApiPresets.editorUrl(existing) !== additionalApiPresets.editorUrl({ apiPreset, apiUrl }))) {
    throw new Error("Enter the API key for the newly selected service or endpoint.");
  }
  return { apiFormat, apiUrl, apiKey, apiPreset };
}
function modelDiscoveryEndpoint(apiUrl, apiFormat) {
  const url = new URL(apiUrl);
  url.search = "";
  url.hash = "";
  const basePath = url.pathname.replace(/\/+$/, "");
  if (apiFormat === "openai") {
    const explicit = /\/chat\/completions$/i.test(basePath), modelBase = explicit ? basePath.replace(/\/chat\/completions$/i, "") : basePath;
    url.pathname = `${modelBase}/models`;
  } else {
    const explicit = /\/v1\/messages$/i.test(basePath), versioned = !explicit && /\/v1$/i.test(basePath), suffix = explicit || versioned ? "/models" : "/v1/models";
    const modelBase = explicit ? basePath.replace(/\/messages$/i, "") : basePath;
    url.pathname = `${modelBase}${suffix}`;
  }
  return url;
}
function modelDiscoveryError(message, status = 502) {
  const error = new Error(message);
  error.status = status;
  error.safeMessage = message;
  return error;
}
function discoveredModelValues(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    if (Array.isArray(payload.data)) return payload.data;
    if (Array.isArray(payload.models)) return payload.models;
    if (payload.data && typeof payload.data === "object" && !Array.isArray(payload.data) && Array.isArray(payload.data.models)) return payload.data.models;
  }
  throw modelDiscoveryError("Provider returned an invalid model list.");
}
function normalizeDiscoveredModels(payload) {
  const values = discoveredModelValues(payload);
  if (values.length > MODEL_DISCOVERY_MAX_MODELS) throw modelDiscoveryError("Provider returned too many models.");
  const models = new Set();
  for (const value of values) {
    const model = typeof value === "string" ? value : value && typeof value === "object" && !Array.isArray(value) && typeof (value.id ?? value.model ?? value.name) === "string" ? value.id ?? value.model ?? value.name : "";
    const normalized = model.trim();
    if (!normalized || normalized.length > MODEL_DISCOVERY_MAX_ID_LENGTH || /[\u0000-\u001f\u007f-\u009f]/.test(normalized)) throw modelDiscoveryError("Provider returned an invalid model identifier.");
    models.add(normalized);
  }
  if (!models.size) throw modelDiscoveryError("Provider returned no usable models.");
  return [...models].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
}
async function readModelDiscoveryResponse(response) {
  const contentType = String(response.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json" && !contentType.endsWith("+json")) throw modelDiscoveryError("Provider returned a non-JSON model list.");
  if (!response.body?.getReader) throw modelDiscoveryError("Provider returned an unreadable model list.");
  const reader = response.body.getReader(), chunks = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MODEL_DISCOVERY_MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => {});
      throw modelDiscoveryError("Provider returned an oversized model list.");
    }
    chunks.push(Buffer.from(value));
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal:true }).decode(Buffer.concat(chunks)));
  } catch {
    throw modelDiscoveryError("Provider returned malformed JSON.");
  }
}
async function discoverConnectionModels(request) {
  if (additionalApiPresets.get(request.apiPreset)) return discoverPresetModels(request);
  const endpoint = modelDiscoveryEndpoint(request.apiUrl, request.apiFormat), controller = new AbortController(), timeout = setTimeout(() => controller.abort(), MODEL_DISCOVERY_TIMEOUT_MS);
  try {
    const response = await fetch(endpoint, {
      method:"GET",
      redirect:"error",
      credentials:"omit",
      cache:"no-store",
      signal:controller.signal,
      headers:{
        Accept:"application/json",
        ...(request.apiFormat === "anthropic" ? { "x-api-key":request.apiKey, "anthropic-version":"2023-06-01" } : { Authorization:`Bearer ${request.apiKey}` }),
      },
    });
    if (!response.ok) throw modelDiscoveryError(`Provider returned HTTP ${response.status} while listing models.`);
    return normalizeDiscoveredModels(await readModelDiscoveryResponse(response));
  } catch (error) {
    if (error?.safeMessage) throw error;
    if (controller.signal.aborted) throw modelDiscoveryError("Provider model discovery timed out.", 504);
    throw modelDiscoveryError("Unable to fetch models from the provider.");
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { normalizeModelDiscoveryRequest, discoverConnectionModels };
