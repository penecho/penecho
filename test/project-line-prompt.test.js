"use strict";
require("./helpers/safety.js");
// A project's custom prompt: standing instructions from the person, sent with every agent run in that project.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const { createAgents } = require("../src/server/project-lines/agents.js");
const { createProjectLines } = require("../src/server/project-lines/http.js");
const { buildInstructions } = require("../src/server/project-lines/service.js");
const { reviewInstructions } = require("../src/server/project-lines/orch-review.js");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-project-prompt-"));
const servers = [];
after(() => {
  for (const { server, lines } of servers) { server.close(); lines.close(); }
  fs.rmSync(temp, { recursive:true, force:true });
});

const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check, label = "condition", ms = 15000) {
  const start = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${label}`);
    await wait(25);
  }
}

const capturedFile = path.join(temp, "captured.json");
const agentScript = path.join(temp, "prompt-agent.js");
fs.writeFileSync(agentScript, `
const fs = require("fs");
let prompt = "";
process.stdin.on("data", d => prompt += d).on("end", () => {
  fs.writeFileSync(${JSON.stringify(capturedFile)}, JSON.stringify({ prompt, instructions:process.env.TEST_INSTRUCTIONS || "" }));
  const say = o => console.log(JSON.stringify(o));
  say({ type:"system", subtype:"init", session_id:"sess-prompt-1" });
  say({ type:"assistant", message:{ content:[{ type:"text", text:"Done.\\n<!-- penecho: title=\\"Prompt check\\" -->" }] } });
  say({ type:"result", subtype:"success", is_error:false, result:"Done.\\n<!-- penecho: title=\\"Prompt check\\" -->", session_id:"sess-prompt-1" });
});
`);

const makeAgents = () => createAgents({
  env:{ PATH:"" },
  extra:{
    fake:{
      name:"Fake", mono:"Fk", color:"#2563eb", role:"Build",
      resolve:() => ({ command:process.execPath, prefixArgs:[agentScript] }),
      command:(launch, { workdir, instructions }) => ({
        command:launch.command,
        args:launch.prefixArgs,
        cwd:workdir,
        stdin:true,
        env:{ ...process.env, TEST_INSTRUCTIONS:instructions || "" },
      }),
    },
  },
});

let counter = 0;
async function setup() {
  const stateDir = path.join(temp, `state-${++counter}`);
  const directory = path.join(stateDir, "project-lines");
  const docsBase = path.join(temp, `docs-${counter}`);
  fs.mkdirSync(directory, { recursive:true });
  const lines = createProjectLines({
    directory,
    agents:makeAgents(),
    serviceOptions:{ autoWatch:false, docsBase },
    authorizeRead:() => null,
    authorizeWrite:() => null,
    isThisComputer:() => true,
    readJson:req => new Promise((resolve, reject) => {
      let text = "", size = 0;
      req.on("data", d => {
        size += d.length;
        if (size > 64 * 1024) { reject(new Error("Request too large")); req.destroy(); return; }
        text += d;
      }).on("end", () => {
        try { resolve(text ? JSON.parse(text) : {}); } catch (error) { reject(error); }
      });
    }),
    send:(res, code, data) => {
      res.writeHead(code, { "content-type":"application/json" });
      res.end(JSON.stringify(data));
    },
  });
  const server = http.createServer(async (req, res) => {
    if (!await lines.handle(req, res, new URL(req.url, "http://x"))) { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  servers.push({ server, lines });
  const base = `http://127.0.0.1:${server.address().port}/api/lines`;
  const call = async (method, route, body) => {
    const res = await fetch(`${base}${route}`, {
      method,
      ...(body !== undefined ? { headers:{ "content-type":"application/json" }, body:JSON.stringify(body) } : {}),
    });
    return { status:res.status, ...await res.json() };
  };
  return {
    service:lines.service,
    get:route => call("GET", route),
    post:(route, body = {}) => call("POST", route, body),
    patch:(route, body = {}) => call("PATCH", route, body),
  };
}

test("a project's custom prompt is saved, shown in its state and added to what every agent is told", async () => {
  const { service, get, post, patch } = await setup();
  const project = service.store.create({ name:"Prompted", docsPath:path.join(temp, "Prompted") });
  project.defaultAgent = "fake";
  const text = "Write in British English.\nAlways add a test for a fix.";

  const saved = await patch(`/projects/${project.id}`, { prompt:text });
  assert.equal(saved.status, 200);
  assert.equal(service.store.get(project.id).prompt, text);
  const state = await get(`/projects/${project.id}/state`);
  assert.equal(state.project.prompt, text, "settings can show what was saved");

  const unsent = await post(`/projects/${project.id}/unsent`, { text:"Fix the export." });
  assert.equal(unsent.status, 200);
  const run = await post(`/projects/${project.id}/topics/${encodeURIComponent(unsent.slug)}/run-unsent`, { step:unsent.step, agent:"fake" });
  assert.equal(run.status, 200);
  await until(async () => {
    const now = await get(`/projects/${project.id}/state`);
    const line = now.lines?.find(l => l.slug === unsent.slug);
    return line && !line.running && line.stations?.some(s => s.kind === "work" && s.state === "done");
  }, "the Work to finish");

  const captured = JSON.parse(fs.readFileSync(capturedFile, "utf8"));
  assert.match(captured.instructions, /The person's standing instructions for this project \(follow them\):/);
  assert.ok(captured.instructions.includes(text), "the whole prompt reaches the agent");
  assert.ok(captured.prompt.includes(text), "and the run's own message carries it too");

  const cleared = await patch(`/projects/${project.id}`, { prompt:"" });
  assert.equal(cleared.status, 200);
  assert.equal(service.store.get(project.id).prompt, "");
});

test("a long custom prompt is kept within the limit, Chinese included", async () => {
  const { service, patch } = await setup();
  const project = service.store.create({ name:"Long", docsPath:path.join(temp, "Long") });
  const long = "请始终使用简体中文回答。".repeat(1100);
  const saved = await patch(`/projects/${project.id}`, { prompt:long });
  assert.equal(saved.status, 200);
  const kept = service.store.get(project.id).prompt;
  assert.equal(kept.length, 12000);
  assert.ok(long.startsWith(kept));
});

test("buildInstructions leaves no prompt section when the project has none", () => {
  const ctx = { project:"Demo", docs:"/docs", code:false, slug:"a", base:"main", topicPath:"lines/a.md", detailPath:"works/a/work-1.md", words:"Hi", files:[], said:[], note:"", moved:false, continuing:false };
  const empty = buildInstructions({ ...ctx, compact:true, prompt:"" }, { kind:"work" });
  assert.doesNotMatch(empty, /standing instructions/);
  const full = buildInstructions({ ...ctx, prompt:"Use tabs." }, { kind:"work" });
  assert.match(full, /The person's standing instructions for this project \(follow them\):\n\nUse tabs\./);
  const compact = buildInstructions({ ...ctx, compact:true, prompt:"Use tabs." }, { kind:"work" });
  assert.match(compact, /The person's standing instructions for this project \(follow them\):\n\nUse tabs\./);
});

test("a reviewer in the project is told the same standing instructions", () => {
  const ctx = { project:"Demo", docs:"/docs", slug:"a", code:false, prompt:"Use tabs." };
  const told = reviewInstructions(ctx);
  assert.match(told, /The person's standing instructions for this project \(follow them\):\n\nUse tabs\./);
  assert.doesNotMatch(reviewInstructions({ ...ctx, prompt:"" }), /standing instructions/);
});
