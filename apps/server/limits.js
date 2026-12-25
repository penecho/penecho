"use strict";
// How large and how many of what the server takes.

const MAX_AI_CONNECTIONS = 10;
const MAX_BODY = 9 * 1024 * 1024;
const MODEL_DISCOVERY_TIMEOUT_MS = 15000;
const MODEL_DISCOVERY_MAX_RESPONSE_BYTES = 512 * 1024;
const MODEL_DISCOVERY_MAX_MODELS = 256;
const MODEL_DISCOVERY_MAX_ID_LENGTH = 200;
const MAX_LOG = 2 * 1024 * 1024;
const MAX_LOCAL_PLUGINS = 64;
const MAX_CANVAS_AGENT_PRIVATE_PLUGIN_TOTAL_BYTES = 400 * 1024;
const PLUGIN_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CLOUD_RESOURCE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// These Markdown contracts ship with PenEcho. Files created through the local
// authoring endpoint are deliberately outside this set and may be removed.
const BUILTIN_PLUGIN_IDS = new Set([
  "earthquakes", "exchange-rates", "flowchart", "general", "github-pulse", "image-search",
  "natural-events", "space-weather", "stocks", "tech-news", "weather",
]);

module.exports = { MAX_AI_CONNECTIONS, MAX_BODY, MODEL_DISCOVERY_TIMEOUT_MS, MODEL_DISCOVERY_MAX_RESPONSE_BYTES, MODEL_DISCOVERY_MAX_MODELS, MODEL_DISCOVERY_MAX_ID_LENGTH, MAX_LOG, MAX_LOCAL_PLUGINS, MAX_CANVAS_AGENT_PRIVATE_PLUGIN_TOTAL_BYTES, PLUGIN_ID_PATTERN, CLOUD_RESOURCE_ID_PATTERN, BUILTIN_PLUGIN_IDS };
