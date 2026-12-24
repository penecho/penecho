"use strict";
require("./safety.js");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { createProjectLines } = require("../../modules/lines/http.js");

// A PenEcho Lines server on a free port with its own state folder, one project and one Line with a Work that has not started.
// `call(kind, body, token)` asks an agent function; `pass(kind)` is the pass its run would be given.
async function agentCallServer(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "line-agent-call-"));
  const directory = path.join(root, "project-lines"), docsBase = path.join(root, "docs");
  fs.mkdirSync(directory, { recursive:true });
  const agents = { available:() => [{ id:"fake", name:"Fake", available:true }], command:() => null };
  const lines = createProjectLines({
    directory,
    agents,
    serviceOptions:{ autoWatch:false, docsBase },
    authorizeRead:() => null,
    authorizeWrite:() => null,
    isThisComputer:() => true,
    readJson:req => new Promise((resolve, reject) => {
      let text = "", size = 0;
      req.on("data", d => { size += d.length; if (size > 64 * 1024) { reject(new Error("Request too large")); req.destroy(); return; } text += d; })
        .on("end", () => { try { resolve(text ? JSON.parse(text) : {}); } catch (error) { reject(error); } });
    }),
    send:(res, code, data) => { res.writeHead(code, { "content-type":"application/json" }); res.end(JSON.stringify(data)); },
  });
  const server = http.createServer(async (req, res) => {
    if (!await lines.handle(req, res, new URL(req.url, "http://x"))) { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); lines.close(); fs.rmSync(root, { recursive:true, force:true }); });
  const service = lines.service;
  const project = service.store.create({ name:"Agent calls", docsPath:path.join(root, "Calls") });
  const made = await service.createTopic(project, { text:"Look at this Line.", agent:"fake", start:false });
  const slug = made.slug;
  const base = `http://127.0.0.1:${server.address().port}/api/lines`;
  const pass = kind => kind === "challenger" ? service.challengerPass(project.id, slug) : service.skillPass(project.id, slug);
  const call = async (kind, body, token = pass(kind)) => {
    const route = kind === "challenger" ? "challenger-call" : "skill-call";
    const res = await fetch(`${base}/${route}?project=${encodeURIComponent(project.id)}&line=${encodeURIComponent(slug)}`, {
      method:"POST",
      headers:{ "content-type":"application/json", ...(token ? { "x-penecho-token":token } : {}) },
      body:JSON.stringify(body),
    });
    return { status:res.status, ...await res.json() };
  };
  const api = async (method, route, body) => {
    const res = await fetch(`${base}${route}`, {
      method,
      ...(body === undefined ? {} : { headers:{ "content-type":"application/json" }, body:JSON.stringify(body) }),
    });
    return { status:res.status, ...await res.json() };
  };
  return { service, project, slug, call, pass, api, root };
}

module.exports = { agentCallServer };
