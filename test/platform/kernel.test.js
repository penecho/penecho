"use strict";
require("../helpers/safety.js");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { test } = require("node:test");
const { pathToFileURL } = require("node:url");

const FOLDER = path.join(__dirname, "../../packages/kernel");
const load = file => import(pathToFileURL(path.join(FOLDER, file)));
const quiet = () => { const lines = []; return { lines, error:(...line) => lines.push(["error", ...line]), warn:(...line) => lines.push(["warn", ...line]), info() {}, debug() {} }; };

test("modules start after what they need, whatever order they are listed in, and stop in reverse", async () => {
  const { createKernel } = await load("index.mjs"), seen = [];
  const part = (id, needs, provides) => ({ id, needs, provides, setup:({ services }) => { seen.push(`+${id}`); for (const one of needs) assert.ok(services[one], `${id} got ${one}`); return { services:Object.fromEntries(provides.map(one => [one, { from:id }])), stop:() => seen.push(`-${id}`) }; } });
  const kernel = createKernel({ log:quiet() }).use(part("pages", ["canvas", "people"], []), part("canvas", ["files"], ["canvas"]), part("people", ["files"], ["people"]), part("files", [], ["files"]));
  await kernel.start();
  assert.equal(seen[0], "+files");
  assert.equal(seen.at(-1), "+pages");
  await kernel.stop();
  assert.deepEqual(seen.slice(4), ["-pages", ...seen.slice(1, 3).reverse().map(one => one.replace("+", "-")), "-files"]);
});

test("modules cannot obtain undeclared services through setup, routes or dynamic capabilities", async () => {
  const { createKernel } = await load("index.mjs"), uses = ["read"];
  let resolve;
  const kernel = createKernel({ log:quiet() }).use(
    { id:"store", provides:["read","write"], setup:()=>({ services:{ read:1, write:2 } }) },
    { id:"reader", uses, setup({ get, capability, route }) {
      resolve = get;
      route({ path:"/read", handle:({ get }) => get("write") });
      capability({ id:"reader.open", title:"Read", run:(_input,{ get }) => get("write") });
    } });
  uses.push("write");
  await kernel.start();
  assert.equal(await resolve("read"),1);
  assert.equal(await kernel.get("write"),2);
  await assert.rejects(resolve("write"),{ code:"undeclared_dependency" });
  await assert.rejects(kernel.call("reader.open"),{ code:"undeclared_dependency" });
  await assert.rejects(kernel.router.match("GET","/read").route.handle({ get:kernel.get }),{ code:"undeclared_dependency" });
  await kernel.stop();
});

test("nested calls inherit their caller's door and cancellation", async () => {
  const { createKernel } = await load("index.mjs");
  let count = 0;
  const kernel = createKernel({ log:quiet() }).use({ id:"host", capabilities:[
    { id:"test.outer", title:"Outer", doors:["plugin"], run:(_,ctx) => ctx.call("test.inner",{}) },
    { id:"test.inner", title:"Inner", doors:["cli"], run:() => ++count },
  ] });
  await kernel.start();
  await assert.rejects(kernel.call("test.outer",{},null,{ door:"plugin" }),{ code:"unknown_capability" });
  await assert.rejects(kernel.call("test.inner",{},null,{ door:"cli", signal:AbortSignal.abort(Error("cancelled")) }),/cancelled/);
  assert.equal(count,0);
  await kernel.stop();
});

test("a circle and a missing service are named before anything starts", async () => {
  const { createKernel } = await load("index.mjs");
  let started = 0;
  const part = (id, needs, provides) => ({ id, needs, provides, setup() { started++; return { services:Object.fromEntries(provides.map(one => [one, {}])) }; } });
  await assert.rejects(createKernel({ log:quiet() }).use(part("a", ["b"], ["a"]), part("b", ["c"], ["b"]), part("c", ["a"], ["c"])).start(), /circle: a → b → c → a/);
  await assert.rejects(createKernel({ log:quiet() }).use(part("a", ["money"], ["a"])).start(), /"a" needs "money", and no module provides it/);
  assert.equal(started, 0);
});

test("a lazy module starts once, on first use; two callers share that start", async () => {
  const { createKernel } = await load("index.mjs");
  let starts = 0;
  const kernel = createKernel({ log:quiet() }).use(
    { id:"heavy", lazy:true, provides:["heavy"], async setup() { starts++; await new Promise(done => setTimeout(done, 5)); return { services:{ heavy:{ value:7 } } }; } },
    { id:"page", uses:["heavy"], capabilities:[{ id:"page.value", title:"Value", run:async (_input, { get }) => (await get("heavy")).value }] });
  const report = await kernel.start();
  assert.equal(starts, 0);
  assert.equal(report.modules.find(one => one.id === "heavy").state, "listed");
  assert.equal(kernel.peek("heavy"), undefined);
  assert.deepEqual(await Promise.all([kernel.call("page.value"), kernel.call("page.value")]), [7, 7]);
  assert.equal(starts, 1);
  await kernel.stop();
});

test("a failed optional module leaves the rest working; a failed needed one stops the start cleanly", async () => {
  const { createKernel } = await load("index.mjs"), log = quiet(), stopped = [];
  const broken = { id:"broken", provides:["extra"], setup() { throw new Error("no disk"); } }, base = { id:"base", provides:["base"], setup:() => ({ services:{ base:1 }, stop:() => stopped.push("base") }) };
  const kernel = createKernel({ log }).use(base, { ...broken, optional:true }, { id:"page", needs:["base", "extra?"], setup:({ services }) => { assert.equal(services.base, 1); assert.equal(services.extra, undefined); } });
  const report = await kernel.start();
  assert.equal(report.modules.find(one => one.id === "broken").error, "no disk");
  assert.equal(report.modules.find(one => one.id === "page").state, "started");
  await assert.rejects(kernel.get("extra"), { code:"module_unavailable", status:503 });
  await kernel.stop();
  stopped.length = 0;
  await assert.rejects(createKernel({ log }).use(base, broken).start(), /no disk/);
  assert.deepEqual(stopped, ["base"]);
});

test("one owner for each service, event, capability and address", async () => {
  const { createKernel, defineModule } = await load("index.mjs"), run = () => 1, handle = run;
  const two = extra => () => createKernel({ log:quiet() }).use({ id:"one", ...extra }, { id:"two", ...extra });
  assert.throws(two({ provides:["x"] }), /both "one" and "two"/);
  assert.throws(two({ events:{ "x.done":{} } }), /already defined by one/);
  assert.throws(two({ capabilities:[{ id:"x.do", title:"X", run }] }), /already defined by one/);
  assert.throws(two({ routes:[{ path:"/x", handle }] }), /already answered by one/);
  assert.throws(() => defineModule({ id:"x", setpu() {} }), /"setpu" is not a module field/);
});

test("events: the emitter never waits, a broken or slow subscriber delays nobody, order is kept", async () => {
  const { createEvents } = await load("events.mjs"), log = quiet(), events = createEvents({ log, strict:true });
  events.define("task.done", { schema:{ type:"object", required:["id"], properties:{ id:{ type:"integer" } } }, owner:"tasks" });
  const slow = [], quick = [];
  events.on("task.*", async ({ id }) => { await new Promise(done => setTimeout(done, 3)); slow.push(id); });
  events.on("task.done", () => { throw new Error("mine"); }, { owner:"broken" });
  events.on("*", ({ id }) => { quick.push(id); });
  for (let id = 1; id <= 4; id++) events.emit("task.done", { id });
  assert.deepEqual([slow, quick], [[], []]);
  await new Promise(done => setImmediate(done));
  assert.deepEqual(quick, [1, 2, 3, 4]);
  await events.settled();
  assert.deepEqual(slow, [1, 2, 3, 4]);
  assert.equal(log.lines.length, 4);
  assert.throws(() => events.emit("task.lost", {}), /not defined/);
  assert.throws(() => events.emit("task.done", { id:"one" }), /id must be integer/);
  assert.deepEqual(events.since(2).map(event => event.payload.id), [3, 4]);
});

test("a module may only emit its own events", async () => {
  const { createKernel } = await load("index.mjs");
  await assert.rejects(createKernel({ log:quiet() }).use({ id:"a", events:{ "a.done":{} } }, { id:"b", setup:({ emit }) => { emit("a.done"); } }).start(), /"b" may only emit its own events/);
});

test("a capability checks permission, then input, fills in defaults, and never changes the caller's object", async () => {
  const { createKernel } = await load("index.mjs"), calls = [];
  const kernel = createKernel({ log:quiet(), onCall:call => calls.push(call) }).use({ id:"canvas", capabilities:[
    { id:"canvas.draw", title:"Draw", effect:"write", scopes:["canvas:write"], doors:["http", "mcp"], input:{ type:"object", additionalProperties:false, required:["text"], properties:{ text:{ type:"string", minLength:1, maxLength:5 }, size:{ type:"number", minimum:1, default:3 } } }, run:input => ({ drawn:input }) },
    { id:"canvas.secret", title:"Secret", run:() => 1 }] });
  await kernel.start();
  const me = { kind:"person", id:"p1", scopes:["canvas:*"] }, input = { text:"hi" };
  assert.deepEqual(await kernel.call("canvas.draw", input, me, { door:"http" }), { drawn:{ text:"hi", size:3 } });
  assert.deepEqual(input, { text:"hi" });
  await assert.rejects(kernel.call("canvas.draw", input, null, { door:"http" }), { code:"not_allowed", status:401 });
  await assert.rejects(kernel.call("canvas.draw", input, { scopes:["canvas:read"] }, { door:"http" }), { code:"not_allowed", status:403 });
  await assert.rejects(kernel.call("canvas.draw", { text:"far too long" }, me), { code:"invalid_input", message:"text must have at most 5 characters." });
  await assert.rejects(kernel.call("canvas.draw", { text:"a", extra:1 }, me), { code:"invalid_input", message:"extra is not known here." });
  await assert.rejects(kernel.call("canvas.secret", {}, me, { door:"http" }), { code:"unknown_capability", status:404 });
  assert.deepEqual(kernel.capabilities.list({ door:"mcp", caller:me }).map(one => one.id), ["canvas.draw"]);
  assert.deepEqual(kernel.capabilities.list({ door:"mcp" }), []);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].ok, true);
});

test("what one capability calls runs with the first caller's rights, not more", async () => {
  const { createKernel } = await load("index.mjs");
  const kernel = createKernel({ log:quiet() }).use({ id:"a", capabilities:[
    { id:"a.outer", title:"Outer", scopes:["a:read"], run:(_input, { call }) => call("a.inner") },
    { id:"a.inner", title:"Inner", effect:"danger", scopes:["a:delete"], run:() => "gone" }] });
  await kernel.start();
  await assert.rejects(kernel.call("a.outer", {}, { scopes:["a:read"] }), { code:"not_allowed" });
  assert.equal(await kernel.call("a.outer", {}, { scopes:["a:read", "a:delete"] }), "gone");
});

test("a call that takes too long, or whose page went away, ends and tells the work to stop", async () => {
  const { createKernel } = await load("index.mjs");
  let told = 0;
  const kernel = createKernel({ log:quiet() }).use({ id:"a", capabilities:[{ id:"a.wait", title:"Wait", timeoutMs:15, run:(_input, { signal }) => new Promise(() => signal.addEventListener("abort", () => told++)) }] });
  await kernel.start();
  await assert.rejects(kernel.call("a.wait"), { code:"timeout", status:504 });
  const stop = new AbortController();
  const waiting = kernel.call("a.wait", {}, null, { signal:stop.signal });
  stop.abort();
  await assert.rejects(waiting);
  assert.equal(told, 2);
});

test("routes: fixed parts win over names, names over the rest; methods and bad escapes are answered properly", async () => {
  const { createRouter } = await load("router.mjs"), router = createRouter(), handle = () => 1;
  for (const [method, where] of [["GET", "/api/tasks"], ["GET", "/api/tasks/:id"], ["DELETE", "/api/tasks/:id"], ["GET", "/api/tasks/recent"], ["GET", "/files/*path"], ["GET", "/api/tasks/:id/files/:name"]]) router.add({ method, path:where, handle });
  const at = (method, where) => { const found = router.match(method, where); return found && (found.allow ? found.allow.join() : [found.route.path, found.params]); };
  assert.deepEqual(at("GET", "/api/tasks"), ["/api/tasks", {}]);
  assert.deepEqual(at("GET", "/api/tasks/recent"), ["/api/tasks/recent", {}]);
  assert.deepEqual(at("GET", "/api/tasks/a%20b"), ["/api/tasks/:id", { id:"a b" }]);
  assert.deepEqual(at("GET", "/api/tasks/7/files/x.md"), ["/api/tasks/:id/files/:name", { id:"7", name:"x.md" }]);
  assert.deepEqual(at("GET", "/files/a/b/c.png"), ["/files/*path", { path:"a/b/c.png" }]);
  assert.equal(at("PUT", "/api/tasks/7"), "GET,DELETE");
  assert.deepEqual(at("HEAD", "/api/tasks"), ["/api/tasks", {}]);
  for (const where of ["/api", "/api/tasks/", "/api/tasks/7/files", "/api/tasks/%E0%A4%A"]) assert.equal(at("GET", where), null, where);
});

test("jobs run one round at a time, wait longer after failures, and say what they cost", async () => {
  const { createJobs } = await load("jobs.mjs");
  let at = 0, timer = null, active = 0, most = 0, broken = true;
  const log = quiet(), jobs = createJobs({ log, now:() => at, setTimer:(run, ms) => (timer = { run, at:at + ms }), clearTimer:() => { timer = null; } });
  const pass = async ms => { at += ms; if (timer && timer.at <= at) { const { run } = timer; timer = null; run(); } await new Promise(done => setImmediate(done)); };
  assert.throws(() => jobs.every({ id:"x", everyMs:100, run() {} }), /idleCost/);
  const job = jobs.every({ id:"x", everyMs:100, idleCost:"nothing", stops:"never", async run() { most = Math.max(most, ++active); await null; active--; if (broken) throw new Error("no"); } });
  await pass(100);
  assert.equal(jobs.list()[0].runs, 1);
  await pass(100);
  assert.equal(jobs.list()[0].runs, 1, "after one failure it waits two rounds");
  broken = false;
  await pass(100);
  assert.equal(jobs.list()[0].runs, 2);
  await pass(100);
  assert.equal(jobs.list()[0].runs, 3);
  assert.equal(most, 1);
  assert.equal(log.lines.length, 1);
  await job.stop();
  assert.deepEqual(jobs.list(), []);
  assert.equal(timer, null);
});

test("a schema says what is wrong and where; an unknown keyword is refused, not ignored", async () => {
  const { compileSchema } = await load("schema.mjs");
  const check = compileSchema({ type:"object", properties:{ list:{ type:"array", maxItems:2, items:{ type:"object", required:["n"], properties:{ n:{ type:["integer", "null"], minimum:0 } } } }, kind:{ enum:["a", "b"] }, either:{ anyOf:[{ type:"string" }, { type:"boolean" }] } }, additionalProperties:{ type:"string" } });
  assert.equal(check({ list:[{ n:0 }, { n:null }], kind:"a", either:true, more:"x" }), null);
  assert.deepEqual(check({ list:[{ n:1 }, {}] }), { path:"list[1].n", message:"is required" });
  assert.deepEqual(check({ list:[{ n:-1 }] }), { path:"list[0].n", message:"must be at least 0" });
  assert.equal(check({ kind:"c" }).message, "must be one of a, b");
  assert.equal(check({ either:3 }).message, "does not match any allowed form");
  assert.deepEqual(check({ more:3 }), { path:"more", message:"must be string" });
  assert.throws(() => compileSchema({ type:"string", pattren:"x" }), /"pattren" is not supported/);
});

test("the HTTP door: JSON in and out, sign-in, limits, private errors, and other addresses left alone", async t => {
  const { createKernel, createHttpDoor, coreRoutes, reply, fail } = await load("index.mjs"), log = quiet();
  const kernel = createKernel({ log }).use({ id:"notes", capabilities:[{ id:"notes.add", title:"Add", effect:"write", scopes:["notes:write"], doors:["http"], input:{ type:"object", required:["text"], properties:{ text:{ type:"string" } } }, run:({ text }) => ({ text }) }], routes:[
    { method:"POST", path:"/api/v2/notes", maxBody:100, handle:async ({ body, call }) => reply(201, await call("notes.add", body), { Location:"/api/v2/notes/1" }) },
    { path:"/api/v2/open", access:"public", handle:() => ({ hello:true }) },
    { path:"/api/v2/broken", access:"public", handle:() => { throw new Error("password=hunter2"); } },
    { path:"/api/v2/gone", access:"public", handle:() => fail("gone", "It was deleted.", { status:410 }) }] }, { id:"core" });
  for (const route of coreRoutes(kernel)) kernel.router.add({ ...route, owner:"core" });
  await kernel.start();
  const door = createHttpDoor(kernel, { identify:req => req.headers.authorization === "me" ? { kind:"person", id:"p", scopes:["notes:write"] } : null });
  const server = http.createServer(async (req, res) => { if (!await door(req, res)) { res.statusCode = 418; res.end("older code"); } });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  t.after(() => { server.closeAllConnections(); server.close(); return kernel.stop(); });
  const ask = async (method, where, body, headers = {}) => { const answer = await fetch(`http://127.0.0.1:${server.address().port}${where}`, { method, headers:{ ...(body === undefined ? {} : { "Content-Type":"application/json" }), ...headers }, body }), text = await answer.text(); return { status:answer.status, headers:answer.headers, body:text.startsWith("{") ? JSON.parse(text) : text }; };
  assert.equal((await ask("GET", "/api/elsewhere")).status, 418);
  assert.deepEqual((await ask("GET", "/api/v2/open")).body, { hello:true });
  assert.equal((await ask("POST", "/api/v2/notes", '{"text":"a"}')).status, 401);
  const made = await ask("POST", "/api/v2/notes", '{"text":"a"}', { authorization:"me" });
  assert.deepEqual([made.status, made.body, made.headers.get("location")], [201, { text:"a" }, "/api/v2/notes/1"]);
  assert.equal((await ask("POST", "/api/v2/notes", `{"text":"${"a".repeat(200)}"}`, { authorization:"me" })).status, 413);
  assert.equal((await ask("POST", "/api/v2/notes", "{", { authorization:"me" })).body.error, "invalid_json");
  assert.equal((await ask("POST", "/api/v2/notes", "x=1", { authorization:"me", "Content-Type":"text/plain" })).status, 415);
  assert.equal((await ask("POST", "/api/v2/notes", "{}", { authorization:"me" })).body.message, "text is required.");
  const broken = await ask("GET", "/api/v2/broken");
  assert.equal(broken.status, 500);
  assert.doesNotMatch(JSON.stringify(broken.body), /hunter2/);
  assert.equal(log.lines.length, 1);
  assert.deepEqual((await ask("GET", "/api/v2/gone")).body, { error:"gone", message:"It was deleted." });
  const refused = await ask("DELETE", "/api/v2/open");
  assert.deepEqual([refused.status, refused.headers.get("allow")], [405, "GET"]);
  assert.deepEqual((await ask("GET", "/api/v2/capabilities")).body, { capabilities:[] });
  assert.deepEqual((await ask("GET", "/api/v2/capabilities", undefined, { authorization:"me" })).body.capabilities.map(one => one.id), ["notes.add"]);
  assert.deepEqual((await ask("POST", "/api/v2/capabilities/notes.add", '{"text":"b"}', { authorization:"me" })).body, { result:{ text:"b" } });
});

test("a page that reconnects gets the public events it missed, and never an internal one", async t => {
  const { createKernel, createHttpDoor, coreRoutes } = await load("index.mjs");
  const kernel = createKernel({ log:quiet() }).use({ id:"tasks", events:{ "task.done":{ visibility:"public" }, "task.internal":{} } }), door = createHttpDoor(kernel, { identify:() => ({ scopes:[] }) });
  for (const route of coreRoutes(kernel)) kernel.router.add({ ...route, owner:"core" });
  await kernel.start();
  const server = http.createServer((req, res) => door(req, res));
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  t.after(() => { server.closeAllConnections(); server.close(); return kernel.stop(); });
  for (const n of [1, 2, 3]) { kernel.events.emit("task.done", { n }); kernel.events.emit("task.internal", { secret:n }); }
  await kernel.events.settled();
  const stop = new AbortController(), answer = await fetch(`http://127.0.0.1:${server.address().port}/api/v2/events`, { headers:{ "Last-Event-ID":"1" }, signal:stop.signal });
  let text = "";
  const reader = answer.body.getReader(), until = async wanted => { while (!text.includes(wanted)) text += new TextDecoder().decode((await reader.read()).value); };
  await until('"n":3');
  kernel.events.emit("task.internal", { secret:4 });
  kernel.events.emit("task.done", { n:4 });
  await until('"n":4');
  stop.abort();
  assert.deepEqual([...text.matchAll(/"n":(\d)/g)].map(match => Number(match[1])), [2, 3, 4]);
  assert.doesNotMatch(text, /secret/);
  await new Promise(done => setTimeout(done, 30));
  assert.equal(kernel.events.subscribers().length, 0, "a closed page leaves no subscriber behind");
});

test("agents see only the tools their permissions allow, and errors come back as words", async () => {
  const { createKernel, createMcpDoor } = await load("index.mjs");
  const kernel = createKernel({ log:quiet() }).use({ id:"canvas", capabilities:[
    { id:"canvas.read-all", title:"Read", scopes:["canvas:read"], doors:["mcp"], run:() => ({ items:2 }) },
    { id:"canvas.clear", title:"Clear", effect:"danger", scopes:["canvas:write"], doors:["mcp"], run:() => { throw new Error("internal path /etc"); } }] });
  await kernel.start();
  const mcp = createMcpDoor(kernel), reader = { scopes:["canvas:read"] }, writer = { scopes:["canvas:*"] };
  assert.deepEqual(mcp.list(reader).map(tool => [tool.name, tool.annotations.readOnlyHint]), [["penecho_canvas_read_all", true]]);
  assert.equal(mcp.list(writer).find(tool => tool.name === "penecho_canvas_clear").annotations.destructiveHint, true);
  assert.deepEqual((await mcp.call("penecho_canvas_read_all", {}, reader)).structuredContent, { items:2 });
  assert.equal((await mcp.call("penecho_canvas_clear", {}, reader)).isError, true);
  assert.doesNotMatch(JSON.stringify(await mcp.call("penecho_canvas_clear", {}, writer)), /etc/);
});

test("the worker pool keeps the main thread free, reports errors, and survives a crashed worker", async t => {
  const { createWorkerPool } = await load("node.mjs");
  const code = `export const spin = ms => { const end = performance.now() + ms; while (performance.now() < end); return ms; };
    export const bad = () => { throw Object.assign(new Error("no such table"), { code:"E_DB" }); };
    export const crash = () => process.exit(3);
    export const add = ({ a, b }, data) => a + b + data;`;
  const pool = createWorkerPool(`data:text/javascript,${encodeURIComponent(code)}`, { size:2, workerData:10 });
  t.after(() => pool.close());
  assert.equal(await pool.run("add", { a:1, b:2 }), 13);
  let ticks = 0;
  const beat = setInterval(() => ticks++, 5);
  assert.deepEqual(await Promise.all([80, 80, 80].map(ms => pool.run("spin", ms))), [80, 80, 80]);
  clearInterval(beat);
  assert.ok(ticks >= 8, `the main thread went on (${ticks} ticks)`);
  assert.equal(pool.size, 2);
  await assert.rejects(pool.run("bad"), { message:"no such table", code:"E_DB" });
  await assert.rejects(pool.run("crash"), { code:"worker_stopped" });
  assert.equal(await pool.run("add", { a:2, b:2 }), 14);
});

test("long work in slices lets others in and can be stopped", async () => {
  const { inSlices } = await load("jobs.mjs");
  let others = 0, going = true;
  (function beat() { if (going) { others++; setImmediate(beat); } })();
  const spin = () => { const end = performance.now() + 1; while (performance.now() < end); };
  await inSlices(Array.from({ length:40 }), spin, { budgetMs:4 });
  assert.ok(others >= 5, `${others} other turns`);
  const stop = new AbortController();
  let done = 0;
  await assert.rejects(inSlices([1, 2, 3], () => { if (++done === 2) stop.abort(new Error("enough")); }, { signal:stop.signal }), /enough/);
  going = false;
  assert.equal(done, 2);
});
