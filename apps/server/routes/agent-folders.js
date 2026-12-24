"use strict";
// The Canvas agent's folders.
const { consumeNativePickerGrant } = require("../../../modules/canvas-agent/native-picker-grants.js");
const { app } = require("../app.js");
const { isJsonRequest, readJson, send } = require("../reply.js");
const { browserRequestError, sharedCanvasReadError } = require("../access.js");
const { CANVAS_AGENT_PROJECT_STORE, publicCanvasAgentResourceError } = require("../agent-folders.js");
const { NEXT } = require("./next.js");

// The folders the Canvas agent may work in.
async function agentFolderRoutes(req, res, url) {
  const canvasAgentProjectMatch = /^\/api\/canvas-agent\/projects\/((?:local|file)-[0-9a-f]{24})$/.exec(url.pathname),
    canvasAgentProjectHistoryMatch = /^\/api\/canvas-agent\/projects\/((?:local|file)-[0-9a-f]{24})\/history$/.exec(url.pathname),
    canvasAgentRootEntriesMatch = /^\/api\/canvas-agent\/roots\/(root-[0-9a-f]{24})\/entries$/.exec(url.pathname),
    canvasAgentHostRootEntriesMatch = /^\/api\/canvas-agent\/host-roots\/(root-[0-9a-f]{24})\/entries$/.exec(url.pathname),
    canvasAgentResourceRoute = url.pathname === "/api/canvas-agent/projects"
      || url.pathname === "/api/canvas-agent/projects/from-root"
      || url.pathname === "/api/canvas-agent/projects/from-host-root"
      || url.pathname === "/api/canvas-agent/files"
      || url.pathname === "/api/canvas-agent/roots"
      || url.pathname === "/api/canvas-agent/host-roots"
      || canvasAgentProjectMatch || canvasAgentProjectHistoryMatch || canvasAgentRootEntriesMatch || canvasAgentHostRootEntriesMatch;
  if (canvasAgentResourceRoute) {
    try {
      const authorizationError = req.method === "GET" ? sharedCanvasReadError(req) : browserRequestError(req);
      if (authorizationError) return send(res, 403, { error:authorizationError });
      if (req.method === "GET" && url.pathname === "/api/canvas-agent/projects") {
        if (url.search) return send(res, 400, { error:"Project listing does not accept query parameters." });
        return send(res, 200, { projects:await CANVAS_AGENT_PROJECT_STORE.list() });
      }
      if (req.method === "POST" && url.pathname === "/api/canvas-agent/projects") {
        if (!isJsonRequest(req)) return send(res, 415, { error:"Project selection requires application/json." });
        const body = await readJson(req, 16 * 1024);
        if (body?.kind !== "file") return send(res, 403, { error:"Choose folders in the PenEcho project browser.", code:"project_picker_grant_invalid" });
        if (!consumeNativePickerGrant({ token:body?.pickerToken, selectedPath:body?.path, kind:body?.kind })) {
          return send(res, 403, { error:"Choose the local file again in the PenEcho desktop app.", code:"project_picker_grant_invalid" });
        }
        return send(res, 201, { project:await CANVAS_AGENT_PROJECT_STORE.add(body?.path, { kind:body?.kind, origin:"native" }) });
      }
      if (req.method === "POST" && url.pathname === "/api/canvas-agent/projects/from-root") {
        if (!isJsonRequest(req)) return send(res, 415, { error:"Server project selection requires application/json." });
        const body = await readJson(req, 16 * 1024);
        return send(res, 201, { project:await CANVAS_AGENT_PROJECT_STORE.addFromRoot(body?.rootId, body?.path || "", { approved:body?.approved === true }) });
      }
      if (req.method === "POST" && url.pathname === "/api/canvas-agent/projects/from-host-root") {
        if (!isJsonRequest(req)) return send(res, 415, { error:"Host project selection requires application/json." });
        const body = await readJson(req, 16 * 1024);
        return send(res, 201, { project:await CANVAS_AGENT_PROJECT_STORE.addFromHostRoot(body?.rootId, body?.path || "", { approved:body?.approved === true }) });
      }
      if (req.method === "POST" && url.pathname === "/api/canvas-agent/files") {
        if (!isJsonRequest(req)) return send(res, 415, { error:"File upload requires application/json." });
        const body = await readJson(req, 46 * 1024 * 1024);
        const protectedProjectIds = await app.canvasAgent.activeProjectIds();
        return send(res, 201, { project:await CANVAS_AGENT_PROJECT_STORE.upload(body, { protectedProjectIds }) });
      }
      if (req.method === "GET" && url.pathname === "/api/canvas-agent/roots") {
        if (url.search) return send(res, 400, { error:"Server root listing does not accept query parameters." });
        return send(res, 200, { roots:await CANVAS_AGENT_PROJECT_STORE.listRoots() });
      }
      if (req.method === "GET" && url.pathname === "/api/canvas-agent/host-roots") {
        if (url.search) return send(res, 400, { error:"Host root listing does not accept query parameters." });
        return send(res, 200, { roots:await CANVAS_AGENT_PROJECT_STORE.listHostRoots() });
      }
      if (req.method === "GET" && canvasAgentRootEntriesMatch) {
        const keys = [...url.searchParams.keys()];
        if (keys.some(key => !["path", "approved"].includes(key)) || url.searchParams.getAll("path").length > 1
          || url.searchParams.getAll("approved").length > 1 || url.searchParams.has("approved") && url.searchParams.get("approved") !== "1") {
          return send(res, 400, { error:"Server folder browsing accepts one relative path parameter." });
        }
        return send(res, 200, await CANVAS_AGENT_PROJECT_STORE.browseRoot(canvasAgentRootEntriesMatch[1], url.searchParams.get("path") || "", { approved:url.searchParams.get("approved") === "1" }));
      }
      if (req.method === "GET" && canvasAgentHostRootEntriesMatch) {
        const keys = [...url.searchParams.keys()];
        if (keys.some(key => !["path", "approved"].includes(key)) || url.searchParams.getAll("path").length > 1
          || url.searchParams.getAll("approved").length > 1 || url.searchParams.has("approved") && url.searchParams.get("approved") !== "1") {
          return send(res, 400, { error:"Host folder browsing accepts one relative path parameter." });
        }
        return send(res, 200, await CANVAS_AGENT_PROJECT_STORE.browseHostRoot(canvasAgentHostRootEntriesMatch[1], url.searchParams.get("path") || "", { approved:url.searchParams.get("approved") === "1" }));
      }
      if (req.method === "DELETE" && canvasAgentProjectMatch) {
        if (url.search) return send(res, 400, { error:"Project removal does not accept query parameters." });
        await CANVAS_AGENT_PROJECT_STORE.remove(canvasAgentProjectMatch[1]);
        return send(res, 200, { removed:true });
      }
      if (req.method === "GET" && canvasAgentProjectHistoryMatch) {
        if (url.search) return send(res, 400, { error:"Project history does not accept query parameters." });
        return send(res, 200, { conversations:await CANVAS_AGENT_PROJECT_STORE.readHistory(canvasAgentProjectHistoryMatch[1]) });
      }
      if (req.method === "PUT" && canvasAgentProjectHistoryMatch) {
        if (url.search) return send(res, 400, { error:"Project history does not accept query parameters." });
        if (!isJsonRequest(req)) return send(res, 415, { error:"Project history storage requires application/json." });
        const body = await readJson(req, 16 * 1024 * 1024);
        return send(res, 200, { conversations:await CANVAS_AGENT_PROJECT_STORE.writeHistory(canvasAgentProjectHistoryMatch[1], body) });
      }
      return send(res, 405, { error:"Method Not Allowed" });
    } catch (error) {
      const publicError = publicCanvasAgentResourceError(error);
      return send(res, publicError.status, publicError.body);
    }
  }
  return NEXT;
}

module.exports = { agentFolderRoutes };
