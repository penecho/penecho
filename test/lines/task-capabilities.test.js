"use strict";
require("../helpers/safety.js");
// Projects and Tasks for everybody who is not a page (modules/lines/module.mjs), with a stand-in agent at work.
const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { after, test } = require("node:test");
const { createAgents } = require("../../modules/agents/agents.js"), { createProjectLines } = require("../../modules/lines/http.js");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-task-capabilities-")), script = path.join(temp, "agent.js");
after(() => fs.rmSync(temp, { recursive:true, force:true }));
// Answers with what the Ask says after "say:", or fails when it says "break".
fs.writeFileSync(script, `let prompt = ""; const say = one => console.log(JSON.stringify(one));
process.stdin.on("data", chunk => { prompt += chunk; }).on("end", () => {
  if (/please break/.test(prompt)) { process.stderr.write("It broke"); process.exit(1); }
  const text = (/say:(.*)/.exec(prompt) || [])[1]?.trim() || "Done.";
  say({ type:"system", subtype:"init", session_id:"s-1" }); say({ type:"assistant", message:{ content:[{ type:"text", text }] } }); say({ type:"result", subtype:"success", is_error:false, result:text });
});`);

async function world(t) {
  const directory = fs.mkdtempSync(path.join(temp, "state-")), fake = { name:"Fake", mono:"Fk", color:"#000", role:"Build", resolve:() => ({ command:process.execPath, prefixArgs:[script] }), command:launch => ({ command:launch.command, args:[...launch.prefixArgs] }) };
  const agents = createAgents({ env:{ PATH:"" }, adapters:[{ id:"fake", version:1, load:() => fake }] });
  const lines = createProjectLines({ directory, agents, serviceOptions:{ autoWatch:false }, authorizeRead:() => null, authorizeWrite:() => null, isThisComputer:() => true, readJson:async () => ({}), send() {} });
  const { createKernel } = await import("../../packages/kernel/index.mjs"), { default:tasks } = await import("../../modules/lines/module.mjs");
  const kernel = createKernel({ strict:true, log:{ error() {}, warn() {} } }), told = [];
  const { createTaskPorts } = await import("../../modules/lines/task-ports.mjs");
  const ports = createTaskPorts({ service:lines.service, open:lines.openFolders });
  const queries = await import("../../modules/projects/module.mjs"), runs = await import("../../modules/agents/module.mjs");
  kernel.use({ id:"server", provides:Object.keys(ports), setup:() => ({ services:ports }) }, queries.default, tasks, runs.default);
  await kernel.start();
  kernel.events.on("task.*", (payload, event) => { told.push({ name:event.name, ...payload }); });
  t.after(async () => { await kernel.stop(); await lines.close(); });
  const docsPath = path.join(directory, "docs", "Shop"); fs.mkdirSync(docsPath, { recursive:true });
  const project = lines.service.store.create({ name:"Shop", docsPath, defaultAgent:"fake" }), call = (id, input, scopes = ["*"]) => kernel.call(id, input, { kind:"plugin", id:"test", scopes }, { door:"plugin" });
  const until = async check => { const end = Date.now() + 15_000; for (;;) { const value = await check(); if (value) return value; if (Date.now() > end) throw new Error(`Not in time. Told so far: ${JSON.stringify(told)}`); await new Promise(done => setTimeout(done, 25)); } };
  return { project:project.id, service:lines.service, docsPath, call, told, until };
}

test("tasks.get reads one Task by slug, sees outside edits immediately and preserves code aliases", async t => {
  const { project, service, docsPath, call } = await world(t);
  const { task } = await call("tasks.add", { project, title:"项目任务", text:"Read the file" });
  const states = t.mock.method(service,"cachedStateAsync");
  const first = await call("tasks.get",{ project, task });
  assert.equal(first.title,"项目任务");
  const file = path.join(docsPath,"lines",task+".md");
  fs.writeFileSync(file,fs.readFileSync(file,"utf8").replaceAll("项目任务","任务改名"));
  assert.equal((await call("tasks.get",{ project, task })).title,"任务改名");
  assert.equal(states.mock.callCount(),0);
  assert.notEqual(first.code,task);
  assert.equal((await call("tasks.get",{ project, task:first.code })).task,task);
  await assert.rejects(call("tasks.get",{project,task:"../"+task}),{code:"no_task"});
});

test("the query module and run controller can be replaced independently without a Lines service", async t => {
  const { createKernel } = await import("../../packages/kernel/index.mjs");
  const { default:queries } = await import("../../modules/projects/module.mjs");
  const { default:runs } = await import("../../modules/agents/module.mjs");
  const calls = [];
  const projectQueries = { task:async (id, task) => ({ id, line:{ id:task, title:"From a fixture", status:"done", stations:[] } }) };
  const runControl = { start:input => calls.push(input), stop:input => calls.push(input) };
  const kernel = createKernel({ strict:true }).use(queries, runs, {
    id:"fixture", provides:["projectQueries","runControl"], setup:() => ({ services:{ projectQueries, runControl } }),
  });
  await kernel.start();
  t.after(()=>kernel.stop());
  const input = { project:"p", task:"t" };
  const read = await kernel.call("tasks.get",input,{scopes:["projects:read"]});
  assert.equal(read.title,"From a fixture");
  assert.deepEqual(calls,[]);
  await kernel.call("tasks.run",input,{scopes:["agents:run"]});
  assert.deepEqual(calls,[input]);
  assert.equal(kernel.peek("lines"),undefined);
  assert.equal(kernel.capabilities.has("tasks.add"),false);
});

test("an Ask is written, sent to an agent and read back, and each step is told", async t => {
  const { project, call, told, until } = await world(t);
  const { task, ask, added } = await call("tasks.add", { project, title:"Say hello", text:"say:Hello from the agent" });
  assert.equal(added, "task");
  assert.deepEqual((await call("tasks.list", { project })).tasks.map(one => [one.task, one.title, one.state]), [[task, "Say hello", "not-started"]]);
  assert.deepEqual((await call("projects.list")).projects.find(one => one.project === project).tasks, { "not-started":1 });
  assert.deepEqual(await call("tasks.run", { project, task, agent:"fake" }), { project, task, ask, started:true });
  const finished = await until(() => told.find(one => one.name === "task.finished"));
  assert.deepEqual(told.map(one => one.name), ["task.added", "task.started", "task.finished"]);
  assert.deepEqual([finished.projectName, finished.title, finished.agent, finished.result, finished.minutes], ["Shop", "Say hello", "fake", "done", 1]);
  assert.match(finished.summary, /Hello from the agent/);
  const read = await call("tasks.get", { project, task });
  assert.match(read.result, /Hello from the agent/);
  assert.equal(read.state, "to-review");
  await assert.rejects(call("tasks.run", { project, task }), { code:"nothing_to_send" });
  await assert.rejects(call("tasks.get", { project, task:"nope" }), { code:"no_task", status:404 });
});

test("a Work that fails is told as stopped, with why", async t => {
  const { project, call, told, until } = await world(t), { task } = await call("tasks.add", { project, text:"please break" });
  await call("tasks.run", { project, task, agent:"fake" });
  const finished = await until(() => told.find(one => one.name === "task.finished"));
  assert.equal(finished.result, "stopped");
  assert.match(finished.why, /It broke/);
});

test("each call needs its own permission", async t => {
  const { project, call } = await world(t);
  await assert.rejects(call("tasks.add", { project, text:"x" }, ["projects:read"]), { code:"not_allowed" });
  const { task } = await call("tasks.add", { project, text:"x" }, ["projects:read", "projects:write"]);
  await assert.rejects(call("tasks.run", { project, task }, ["projects:*"]), { code:"not_allowed" }, "running an agent costs the person something, so writing is not enough");
});
