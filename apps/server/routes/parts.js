"use strict";
// What the parts of PenEcho answer themselves.
const { app } = require("../app.js");
const { current } = require("../current.js");
const { readJson, send } = require("../reply.js");
const { browserRequestError, canonicalRequestOrigin, cloudBrowserRequestError, thisComputerPageError } = require("../access.js");
const { NEXT } = require("./next.js");

// What the parts of PenEcho answer themselves, and how much of it is used.
async function partRoutes(req, res, url) {
  if (await app.mcpService.handleHttp(req, res, url)) return;
  if (await app.instanceControl.handle(req, res, url)) return;
  if (url.pathname === "/api/draw") await app.projectLines.openFolders();
  if (await app.drawRoutes.handle(req, res, url)) return;
  if (await app.browserRoutes.handle(req, res, url)) return;
  if (current.LOCAL_CLI && !canonicalRequestOrigin(req)) return send(res, 421, { error:"Request Host does not match the configured PenEcho origin." });
  if (url.pathname === "/api/usage-stats" && (req.method === "GET" || req.method === "POST")) {
    const error = thisComputerPageError(req) || (req.method === "GET" ? cloudBrowserRequestError(req) : browserRequestError(req));
    if (error) return send(res, 403, { error });
    if (req.method === "GET") return send(res, 200, app.usageStats.status());
    let body;
    try { body = await readJson(req, 256); } catch { return send(res, 400, { error:"Invalid request." }); }
    if (Number.isInteger(body?.sendRecentDays)) return send(res, 200, { ...(await app.usageStats.sendRecent(body.sendRecentDays)), status:app.usageStats.status() });
    const hasEnabled = body?.enabled !== undefined, hasRatings = body?.ratingsEnabled !== undefined;
    if (!hasEnabled && !hasRatings) return send(res, 400, { error:"enabled or ratingsEnabled must be true or false." });
    if ((hasEnabled && typeof body.enabled !== "boolean") || (hasRatings && typeof body.ratingsEnabled !== "boolean")) return send(res, 400, { error:"enabled and ratingsEnabled must be true or false." });
    try { return send(res, 200, app.usageStats.setPreferences({ enabled:body.enabled, ratingsEnabled:body.ratingsEnabled })); }
    catch { return send(res, 500, { error:"Could not save the privacy preferences." }); }
  }
  if (await app.projectLines.handle(req, res, url)) return;
  return NEXT;
}

module.exports = { partRoutes };
