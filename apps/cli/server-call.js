"use strict";
// Asks the PenEcho that runs on this computer for one of its capabilities. The running server keeps its port and a token in a file
// only this person can read; nothing leaves the computer.
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { listRegisteredServers } = require("../../packages/platform/instance-control.js");

const stateDir = () => process.env.PENECHO_STATE_DIR || path.join(os.homedir(), ".penecho");
function runningServer(port = null, { list = listRegisteredServers, folder = stateDir() } = {}) {
  const servers = list(folder);
  if (!servers.length) throw new Error("PenEcho is not running. Start it with `penecho`, or open the app.");
  const one = port === null ? servers.find(server => Number(server.port) === 3888) || (servers.length === 1 ? servers[0] : null) : servers.find(server => Number(server.port) === Number(port));
  if (!one) throw new Error(port === null ? `More than one PenEcho is running (ports ${servers.map(server => server.port).join(", ")}). Add --port.` : `No PenEcho is running on port ${port}.`);
  return one;
}

function ask(server, method, address, body, { door = "cli" } = {}) {
  const bytes = body === undefined ? null : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname:"127.0.0.1", port:Number(server.port), path:address, method,
      headers:{ "x-penecho-control-token":String(server.token || ""), "x-penecho-door":door, ...(bytes ? { "content-type":"application/json", "content-length":bytes.length } : {}) },
    }, res => {
      let text = "";
      res.setEncoding("utf8").on("data", chunk => { text += chunk; }).on("end", () => {
        let data = null; try { data = text ? JSON.parse(text) : null; } catch { /* Said below. */ }
        if (res.statusCode < 400 && data) return resolve(data);
        reject(Object.assign(new Error(data?.message || (res.statusCode === 404 ? "This PenEcho is older than this command. Restart it to use the new one." : `PenEcho answered ${res.statusCode}.`)), { code:data?.error || "request_failed", status:res.statusCode, details:data?.details }));
      });
    });
    req.on("error", error => reject(error.code === "ECONNREFUSED" ? new Error("PenEcho is not running any more.") : error));
    req.end(bytes || undefined);
  });
}
const listCapabilities = async (server, door) => (await ask(server, "GET", "/api/v2/capabilities", undefined, { door })).capabilities;
const callCapability = async (server, id, input, door) => (await ask(server, "POST", `/api/v2/capabilities/${encodeURIComponent(id)}`, input || {}, { door })).result;

module.exports = { stateDir, runningServer, listCapabilities, callCapability };
