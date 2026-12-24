"use strict";
require("../helpers/safety.js");
// The kernel in the running server: who may ask for what under /api/v2, and the command line and the agents' bridge that use it.
const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawn } = require("node:child_process"), { after, before, test } = require("node:test");

const ROOT = path.join(__dirname, "../.."), temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-kernel-server-")), state = path.join(temp, "state");
const env = { PATH:process.env.PATH, HOME:temp, USERPROFILE:temp, TMPDIR:os.tmpdir(), PORT:"0", HOST:"127.0.0.1", NODE_ENV:"test", PENECHO_LINES_EXAMPLES:"1", PENECHO_STATE_DIR:state, PENECHO_BROWSER_FILE:path.join(temp, "browser.json"), PENECHO_CLOUD_ORIGIN:"http://127.0.0.1:9" };
let server, origin;
before(async () => {
  fs.mkdirSync(state, { recursive:true });
  server = spawn(process.execPath, [path.join(ROOT, "server.js")], { cwd:ROOT, env, stdio:["ignore", "pipe", "pipe"], windowsHide:true });
  origin = await new Promise((resolve, reject) => {
    let said = "";
    const late = setTimeout(() => reject(new Error(`The server did not start.\n${said}`)), 20_000), hear = chunk => { said += chunk; const port = /PenEcho: http:\/\/[^:]+:(\d+)/.exec(said)?.[1]; if (port) { clearTimeout(late); resolve(`http://127.0.0.1:${port}`); } };
    server.stdout.on("data", hear); server.stderr.on("data", hear); server.once("exit", code => reject(new Error(`The server ended (${code}).\n${said}`)));
  });
});
after(async () => { const ended = new Promise(done => server.once("exit", done)); server.kill("SIGKILL"); await ended; fs.rmSync(temp, { recursive:true, force:true }); });

function penecho(args, { input = "" } = {}) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(ROOT, "cli.js"), ...args], { cwd:temp, env, windowsHide:true });
    let out = "", err = "";
    child.stdout.on("data", chunk => { out += chunk; }); child.stderr.on("data", chunk => { err += chunk; });
    child.on("close", code => resolve({ code, out, err }));
    child.stdin.end(input);
  });
}

test("a page of PenEcho may ask, and nobody else", async () => {
  const page = await fetch(`${origin}/`), cookie = page.headers.getSetCookie().map(one => one.split(";")[0]).join("; "), ask = (headers, body = {}) => fetch(`${origin}/api/v2/capabilities/projects.list`, { method:"POST", headers:{ "content-type":"application/json", ...headers }, body:JSON.stringify(body) });
  const answer = await ask({ origin, cookie });
  assert.equal(answer.status, 200, await answer.clone().text());
  assert.equal((await answer.json()).result.projects.length >= 1, true);
  for (const headers of [{}, { cookie }, { cookie, origin:"https://evil.example" }, { "x-penecho-control-token":"0".repeat(48) }]) assert.ok([401, 403].includes((await ask(headers)).status), JSON.stringify(headers));
  assert.equal((await fetch(`${origin}/api/v2/nothing`, { headers:{ cookie } })).status, 404);
  const events = await fetch(`${origin}/api/v2/events`, { headers:{ cookie } });
  assert.equal(events.headers.get("content-type").startsWith("text/event-stream"), true);
  await events.body.cancel();
});

test("penecho call finds the running PenEcho and answers in JSON", async () => {
  const list = await penecho(["call"]);
  assert.equal(list.code, 0, list.err);
  for (const id of ["projects.list", "tasks.add", "canvas.draw", "plugins.switch"]) assert.match(list.out, new RegExp(`^${id.replace(".", "\\.")} `, "m"));
  const { projects } = JSON.parse((await penecho(["call", "projects.list"])).out), added = await penecho(["call", "tasks.add", `project=${projects[0].project}`, "text=Write a haiku", "title=Haiku"]);
  assert.equal(JSON.parse(added.out).added, "task");
  const wrong = await penecho(["call", "tasks.list"]);
  assert.equal(wrong.code, 1);
  assert.match(wrong.err, /project is required[\s\S]*project {2}string/);
  assert.match((await penecho(["call", "tasks.fly"])).err, /cannot "tasks\.fly"/);
});

test("a plugin made on the command line works at once, and agents get its function as a tool", async () => {
  assert.equal((await penecho(["plugin", "new", "my-count"])).code, 0);
  assert.match((await penecho(["plugin", "check", "my-count"])).out, /is fine/);
  assert.match((await penecho(["plugin", "add", "my-count"])).out, /is here, off/);
  const asked = await penecho(["plugin", "on", "my-count"], { input:"n\n" });
  assert.match(asked.out, /See your projects, tasks and their results/);
  assert.equal(asked.code, 1);
  assert.equal((await penecho(["plugin", "on", "my-count", "--yes"])).code, 0);
  assert.match(JSON.parse((await penecho(["call", "my-count.count"])).out).text, /: \d/);
  const said = await penecho(["mcp", "tasks"], { input:[{ jsonrpc:"2.0", id:1, method:"initialize", params:{ protocolVersion:"2025-06-18" } }, { jsonrpc:"2.0", method:"notifications/initialized" }, { jsonrpc:"2.0", id:2, method:"tools/list" }, { jsonrpc:"2.0", id:3, method:"tools/call", params:{ name:"penecho_my_count_count", arguments:{} } }, { jsonrpc:"2.0", id:4, method:"tools/call", params:{ name:"penecho_plugins_switch", arguments:{} } }].map(one => JSON.stringify(one)).join("\n") });
  const answers = new Map(said.out.trim().split("\n").map(line => JSON.parse(line)).map(one => [one.id, one.result]));
  assert.equal(answers.get(1).serverInfo.name, "penecho-tasks");
  const names = answers.get(2).tools.map(one => one.name);
  assert.ok(names.includes("penecho_tasks_list") && names.includes("penecho_my_count_count"));
  assert.equal(names.some(name => name.startsWith("penecho_plugins")), false, "an agent can decide about plugins");
  assert.match(answers.get(3).structuredContent.text, /: \d/);
  assert.equal(answers.get(4).isError, true);
  assert.equal((await penecho(["plugin", "remove", "my-count"])).code, 0);
});
