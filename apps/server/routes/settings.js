"use strict";
// The Settings page.
const { testConfiguredProvider } = require("../../../modules/models/connection-test.js");
const { CLI_LOGIN_COMMANDS } = require("../../../packages/providers/cli-inspection.js");
const APP_PACKAGE = require("../../../package.json");
const { AUTO_AI_DELAY_MS, CANVAS_AGENT_AUTO_OPEN, DEFAULT_CLOUD_ORIGIN, PENECHO_CLOUD_ENV } = require("../options.js");
const { app } = require("../app.js");
const { applyHotSearchConfiguration, configuredUiEffort, current } = require("../current.js");
const { cliConnectionIssue, cliInstallationGuidance, inspectConnectionCli } = require("../cli-agents.js");
const { canvasSettings, connectionStore, connectionTestConfiguration, connectionTestErrorMessage, findConnection, normalizeCanvasSettings, normalizeConnection, normalizeSearchTestRequest, readConnectionsFile, updateConnectionStore, writeCanvasConfiguration, writeConnectionsFile } = require("../connections.js");
const { discoverConnectionModels, normalizeModelDiscoveryRequest } = require("../model-list.js");
const { isJsonRequest, readJson, send } = require("../reply.js");
const { AI_SESSION_TOKEN, browserRequestError, hasAccess, publicFetchRequestError } = require("../access.js");
const { currentJeVisionConfig } = require("../suggest.js");
const { NEXT } = require("./next.js");

// What the pages are told at start, and the Settings page.
async function settingsRoutes(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/config") return send(res, 200, { autoAiDelayMs: AUTO_AI_DELAY_MS, aiRequestTimeoutMs:current.AI_REQUEST_TIMEOUT_MS, aiProvider: current.AI_PROVIDER || "invalid", aiEffort:configuredUiEffort(), canvasAgentAutoOpen:CANVAS_AGENT_AUTO_OPEN, canvasAgentSearchConfigured:true });
  if (url.pathname === "/api/settings/search/test") {
    const settingsError = browserRequestError(req);
    if (settingsError) return send(res, 403, { error:settingsError });
    if (req.method !== "POST") return send(res, 405, { error:"Method Not Allowed" });
    if (!isJsonRequest(req)) return send(res, 415, { error:"Use application/json for this request." });
    try {
      const configuration=normalizeSearchTestRequest(await readJson(req,16*1024)), { testCanvasSearchProviders }=await import("../../../modules/canvas-agent/runtime.mjs");
      return send(res,200,{ ok:true, results:await testCanvasSearchProviders(configuration) });
    } catch(error) { return send(res,400,{ error:error?.message||"Could not test search providers." }); }
  }
  if (url.pathname === "/api/settings") {
    const settingsError = req.method === "GET" ? publicFetchRequestError(req) : browserRequestError(req);
    if (settingsError) return send(res, 403, { error:settingsError });
    if (req.method === "GET") return send(res, 200, canvasSettings());
    if (req.method !== "POST") return send(res, 405, { error:"Method Not Allowed" });
    if (!isJsonRequest(req)) return send(res, 415, { error:"Use application/json for this request." });
    try {
      const updates = normalizeCanvasSettings(await readJson(req, 16 * 1024));
      const scope = updates.PENECHO_SETTINGS_SCOPE;
      delete updates.PENECHO_SETTINGS_SCOPE;
      const providerNames = new Set(["AI_PROVIDER", "AI_API_FORMAT", "AI_API_URL", "AI_API_MODEL", "AI_API_KEY", "AI_EFFORT", "PENECHO_API_PRESET", "KIMI_CLI_MODEL", "KIMI_CLI_PATH", "CODEX_CLI_MODEL", "CODEX_CLI_PATH", "CLAUDE_CLI_MODEL", "CLAUDE_CLI_PATH"]),
        systemNames = new Set(["AI_TIMEOUT_SECONDS", "MAX_TOKENS", "PENECHO_CANVAS_AGENT_TURN_LIMIT", "AUTO_AI_DELAY_SECONDS", "PENECHO_AI_IMAGE_FORMAT", "PENECHO_REQUEST_TRACE", "PENECHO_REQUEST_TRACE_LIMIT"]),
        scopeNames = scope === "api" ? providerNames : scope === "search" ? new Set(["DEEPSEEK_SEARCH_PROVIDER", "DEEPSEEK_SEARCH_API_KEY", "TAVILY_API_KEY"]) : systemNames,
        selected = Object.fromEntries(Object.entries(updates).filter(([name]) => scopeNames.has(name)));
      if (scope === "api") {
        const store = readConnectionsFile(), existing = store.connections[0];
        const prefix = { "kimi-cli":"KIMI_CLI", "codex-cli":"CODEX_CLI", "claude-cli":"CLAUDE_CLI" }[selected.AI_PROVIDER];
        const connection = normalizeConnection({ provider:selected.AI_PROVIDER, effort:selected.AI_EFFORT,
          apiFormat:selected.AI_API_FORMAT, apiUrl:selected.AI_API_URL, apiModel:selected.AI_API_MODEL, apiKey:selected.AI_API_KEY, apiPreset:selected.PENECHO_API_PRESET,
          cliModel:prefix ? selected[`${prefix}_MODEL`] : "", cliPath:prefix ? selected[`${prefix}_PATH`] : "" }, existing);
        if (existing) store.connections[0] = connection; else store.connections.push(connection);
        writeConnectionsFile(store);
      } else writeCanvasConfiguration(selected);
      if (scope === "search") applyHotSearchConfiguration(selected);
      return send(res, 200, { ok:true, providerApplied:scope === "api", searchApplied:scope === "search", restartRequired:scope === "system", deepSeekSearchProvider:current.DEEPSEEK_SEARCH_PROVIDER, hasDeepSeekSearchApiKey:Boolean(current.DEEPSEEK_SEARCH_API_KEY), hasTavilyApiKey:Boolean(current.TAVILY_API_KEY), webSearchAvailable:true });
    } catch (error) { return send(res, 400, { error:error?.message || "Could not save settings." }); }
  }
  if (url.pathname === "/api/settings/connections") {
    const settingsError = req.method === "GET" ? publicFetchRequestError(req) : browserRequestError(req);
    if (settingsError) return send(res, 403, { error:settingsError });
    if (req.method === "GET") return send(res, 200, canvasSettings());
    if (req.method !== "POST") return send(res, 405, { error:"Method Not Allowed" });
    if (!isJsonRequest(req)) return send(res, 415, { error:"Use application/json for this request." });
    try { return send(res, 200, { ok:true, ...updateConnectionStore(await readJson(req, 16 * 1024)) }); }
    catch (error) { return send(res, 400, { error:error?.message || "Could not update connections." }); }
  }
  if (url.pathname === "/api/settings/connections/test") {
    const settingsError = browserRequestError(req);
    if (settingsError) return send(res, 403, { error:settingsError });
    if (req.method !== "POST") return send(res, 405, { error:"Method Not Allowed" });
    if (!isJsonRequest(req)) return send(res, 415, { error:"Use application/json for this request." });
    let provider = "";
    try {
      const input = await readJson(req, 16 * 1024), requestedId = String(input?.id || "").trim(), store = connectionStore(), existing = requestedId ? findConnection(store, requestedId) : null;
      if (requestedId && !existing) throw new Error("Connection was not found.");
      const connection = normalizeConnection(input?.connection, existing);
      provider = connection.provider;
      const message = await testConfiguredProvider(connectionTestConfiguration(connection));
      return send(res, 200, { ok:true, message });
    } catch (error) {
      const guidance = cliInstallationGuidance(provider), cliState = guidance ? cliConnectionIssue(error) : "";
      return send(res, 400, { error:connectionTestErrorMessage(error, provider), ...(guidance ? {
        guidance:cliState === "auth_required" ? `Run \`${CLI_LOGIN_COMMANDS[provider]}\` in a terminal, then test again.` : guidance,
        installable:cliState === "missing", provider, cliState, loginCommand:CLI_LOGIN_COMMANDS[provider],
      } : {}) });
    }
  }
  if (url.pathname === "/api/settings/connections/inspect-cli") {
    const settingsError = browserRequestError(req);
    if (settingsError) return send(res, 403, { error:settingsError });
    if (req.method !== "POST") return send(res, 405, { error:"Method Not Allowed" });
    if (!isJsonRequest(req)) return send(res, 415, { error:"Use application/json for this request." });
    try {
      const input = await readJson(req, 1024), provider = String(input?.provider || "").trim();
      return send(res, 200, { ok:true, status:await inspectConnectionCli(provider) });
    } catch (error) { return send(res, 400, { error:error?.message || "Could not inspect the CLI." }); }
  }
  if (url.pathname === "/api/settings/connections/models") {
    const settingsError = browserRequestError(req);
    if (settingsError) return send(res, 403, { error:settingsError });
    if (req.method !== "POST") return send(res, 405, { error:"Method Not Allowed" });
    if (!isJsonRequest(req)) return send(res, 415, { error:"Use application/json for this request." });
    try {
      const request = normalizeModelDiscoveryRequest(await readJson(req, 16 * 1024));
      return send(res, 200, { ok:true, models:await discoverConnectionModels(request) });
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : error?.message === "Request too large" ? 413 : 400;
      return send(res, status, { error:error?.safeMessage || error?.message || "Could not fetch models." });
    }
  }
  if (req.method === "GET" && url.pathname === "/api/config.js") {
    const desktopApp=process.env.PENECHO_DESKTOP_APP==="true",jevision=currentJeVisionConfig(),config={autoAiDelayMs:AUTO_AI_DELAY_MS,aiRequestTimeoutMs:current.AI_REQUEST_TIMEOUT_MS,aiProvider:current.AI_PROVIDER||"invalid",aiEffort:configuredUiEffort(),cloudEnvironment:PENECHO_CLOUD_ENV,cloudOrigin:DEFAULT_CLOUD_ORIGIN,desktopApp,clientPlatform:process.platform,clientVersion:desktopApp?(APP_PACKAGE.config?.desktopVersion||APP_PACKAGE.version):APP_PACKAGE.version,canvasAgent:true,canvasAgentAutoOpen:CANVAS_AGENT_AUTO_OPEN,canvasAgentSearchConfigured:true,openConnections:process.env.PENECHO_OPEN_CONNECTIONS === "true",smartSuggestions:jevision.configured,smartSuggestionsTimeoutMs:jevision.timeoutMs};
    // Not to another site's page that includes this script (it would run there and read the token): only PenEcho's own pages.
    const site=String(req.headers["sec-fetch-site"]||"").toLowerCase();
    if(hasAccess(req)&&!["cross-site","same-site"].includes(site)) {
      config.accessSessionToken=AI_SESSION_TOKEN;
      const cloudStatus=app.cloudConnector?.status();
      if(cloudStatus) {
        config.cloudAccountOrigin=cloudStatus.origin||DEFAULT_CLOUD_ORIGIN;
        config.cloudAccountSignedIn=cloudStatus.accountSession.signedIn;
        config.connectionAccountId=cloudStatus.account?.id||"";
      }
    }
    return send(res,200,`window.PENECHO_CONFIG=${JSON.stringify(config)};`,"application/javascript; charset=utf-8");
  }
  return NEXT;
}

module.exports = { settingsRoutes };
