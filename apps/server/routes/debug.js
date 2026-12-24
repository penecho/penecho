"use strict";
// The last request, for debugging.
const fs = require("fs");
const path = require("path");
const { LOG_DIR, LOG_FILE } = require("../../../packages/platform/places.js");
const { MAX_LOG } = require("../limits.js");
const { DEBUG_ARTIFACTS } = require("../options.js");
const { send } = require("../reply.js");
const { hasAiSession, isLoopback, isLoopbackHostname, isThisComputer, requestHost } = require("../access.js");
const { NEXT } = require("./next.js");

// What the last request to a model was, when debugging is on.
async function debugRoutes(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/debug/log") {
    if (!DEBUG_ARTIFACTS || !isLoopback(req.socket.remoteAddress) || !isLoopbackHostname(requestHost(req)?.hostname) || !isThisComputer(req) && !hasAiSession(req)) return send(res, 404, "Not found", "text/plain; charset=utf-8");
    if (!fs.existsSync(LOG_FILE)) return send(res, 200, "No debug log yet.\n", "text/plain; charset=utf-8");
    const text = fs.readFileSync(LOG_FILE, "utf8");
    return send(res, 200, text.slice(-MAX_LOG), "text/plain; charset=utf-8");
  }
  if (req.method === "GET" && url.pathname === "/api/debug/atlas") {
    if (!DEBUG_ARTIFACTS || !isLoopback(req.socket.remoteAddress) || !isLoopbackHostname(requestHost(req)?.hostname) || !isThisComputer(req) && !hasAiSession(req)) return send(res, 404, "Not found", "text/plain; charset=utf-8");
    const file = path.join(LOG_DIR, "latest-atlas.png");
    if (!fs.existsSync(file)) return send(res, 404, "No debug atlas yet.\n", "text/plain; charset=utf-8");
    res.writeHead(200, { "Content-Type":"image/png", "Cache-Control":"no-store" });
    return fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
  }
  if (req.method === "GET" && url.pathname === "/api/debug/model") {
    if (!DEBUG_ARTIFACTS || !isLoopback(req.socket.remoteAddress) || !isLoopbackHostname(requestHost(req)?.hostname) || !isThisComputer(req) && !hasAiSession(req)) return send(res, 404, "Not found", "text/plain; charset=utf-8");
    const file = path.join(LOG_DIR, "latest-model.json");
    if (!fs.existsSync(file)) return send(res, 404, "No debug model exchange yet.\n", "text/plain; charset=utf-8");
    return send(res, 200, fs.readFileSync(file,"utf8"), "application/json; charset=utf-8");
  }
  return NEXT;
}

module.exports = { debugRoutes };
