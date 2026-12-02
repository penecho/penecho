"use strict";
require("./helpers/safety.js");
// Orchestrator placement: a job starts or is saved on a branch, a new branch, Off main or another code folder; an attached
// Quick Start browser moves to the new Line before its agent starts; and sub-lines run where their parent Orchestrator runs.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const F = require("../src/server/project-lines/format.js");
const { createAgents } = require("../src/server/project-lines/agents.js");
const { createProjectLines } = require("../src/server/project-lines/http.js");

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "penecho-orch-placement-")));
after(() => fs.rmSync(temp, { recursive:true, force:true }));

const gitIn = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
  cwd, encoding:"utf8", stdio:["ignore", "pipe", "pipe"],
}).trim();
const real = dir => { try { return fs.realpathSync(dir); } catch { return dir; } };
const branchAt = cwd => gitIn(cwd, "rev-parse", "--abbrev-ref", "HEAD");
const isAncestor = (repo, ancestor, branch) => {
  try { execFileSync("git", ["merge-base", "--is-ancestor", ancestor, branch], { cwd:repo, stdio:"ignore" }); return true; }
  catch { return false; }
};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, ms = 15000) {
  const start = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${label}`);
    await wait(25);
  }
}

let repoSeq = 0;
function newRepo(name, first = "main") {
  const dir = path.join(temp, `${name}-${++repoSeq}`);
  fs.mkdirSync(dir, { recursive:true });
  gitIn(dir, "init", "-q", "-b", first);
  fs.writeFileSync(path.join(dir, "README.md"), `${name}\n`);
  gitIn(dir, "add", "-A");
  gitIn(dir, "commit", "-q", "-m", "first");
  return dir;
}
const branchIn = (repo, name) => gitIn(repo, "branch", name);
const checkout = (repo, name) => gitIn(repo, "checkout", "-q", name);

function fakeAgents(dir) {
  const log = path.join(dir, "runs.jsonl"), script = path.join(dir, "agent.js");
  fs.writeFileSync(script, `
const fs = require("fs");
const say = o => console.log(JSON.stringify(o));
let prompt = "";
process.stdin.on("data", d => prompt += d).on("end", () => {
  const slow = /slow-(\\d+)/.exec(prompt);
  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cwd:process.cwd(), line:process.env.PENECHO_LINE || "", at:Date.now() }) + "\\n");
  say({ type:"system", subtype:"init", session_id:"s-" + Math.random().toString(36).slice(2) });
  setTimeout(() => {
    const text = "Finished.";
    say({ type:"assistant", message:{ content:[{ type:"text", text }] } });
    say({ type:"result", subtype:"success", is_error:false, result:text });
    process.exit(0);
  }, slow ? Number(slow[1]) : 25);
});
`);
  const one = id => ({
    name:id, mono:"Fk", color:"#000", role:"Build",
    resolve:() => ({ command:process.execPath, prefixArgs:[script] }),
    command:(launch, opts = {}) => ({ command:launch.command, args:launch.prefixArgs, cwd:opts.workdir }),
  });
  return { agents:createAgents({ env:{ PATH:"" }, extra:{ fake:one("Fake"), other:one("Other") } }), log };
}
const runsOf = log => { try { return fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse); } catch { return []; } };
const runFor = (log, line) => until(() => runsOf(log).find(run => run.line === line), `the agent run for ${line}`);

// A stand-in for PenEcho's embedded browser: windows by conversation id, and a transfer that moves one from A to B.
function browserMock() {
  const windows = new Map(), calls = [], order = [];
  return {
    windows, calls, order,
    add(id, win = {}) { windows.set(id, { url:"https://example.test/start", title:"Example", ...win }); },
    async dispatch(payload = {}) {
      calls.push(payload);
      if (payload.action === "windows") return { windows:[...windows].map(([conversationId, win]) => ({ conversationId, ...win })) };
      if (payload.action === "transfer") {
        order.push(`transfer:${payload.fromConversationId}`);
        if (!windows.has(payload.fromConversationId)) return { transferred:false };
        const win = windows.get(payload.fromConversationId);
        windows.delete(payload.fromConversationId);
        windows.set(payload.toConversationId, win);
        return { transferred:true, window:{ conversationId:payload.toConversationId, ...win } };
      }
      return {};
    },
  };
}

let seq = 0;
async function setup({ code, folders = [] } = {}) {
  const dir = path.join(temp, `state-${++seq}`);
  fs.mkdirSync(dir, { recursive:true });
  const docs = path.join(dir, "docs");
  const { agents, log } = fakeAgents(dir), browser = browserMock();
  const lines = createProjectLines({
    directory:dir, agents, serviceOptions:{ autoWatch:false }, browserWorkspace:browser,
    authorizeRead:() => null, authorizeWrite:() => null, isThisComputer:() => true,
    readJson:req => new Promise((resolve, reject) => { let text = ""; req.on("data", d => text += d).on("end", () => { try { resolve(text ? JSON.parse(text) : {}); } catch (error) { reject(error); } }); }),
    send:(res, status, data) => { res.writeHead(status, { "content-type":"application/json" }); res.end(JSON.stringify(data)); },
  });
  const { service, orchestrator } = lines;
  const project = service.store.create({ name:"Placement", docsPath:docs, codePath:code });
  for (const folder of folders) service.store.update(project.id, { addCodePath:folder });
  project.defaultAgent = "fake";
  const fast = service.presets.add({ agent:"fake", name:"Fast fake" }), other = service.presets.add({ agent:"other", name:"Other fake" });
  await service.resetCodeFolder(project);
  return { lines, service, orchestrator, project, fast, other, log, browser, dir, docs };
}
const lineDoc = (service, project, slug) => F.parseLine(service.readDoc(project, slug));

async function serve(t, lines, project) {
  const server = http.createServer((req, res) => lines.handle(req, res, new URL(req.url, "http://127.0.0.1")));
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}/api/lines/projects/${project.id}`;
}
async function postJSON(url, body) {
  const response = await fetch(url, { method:"POST", headers:{ "content-type":"application/json" }, body:JSON.stringify(body) });
  return { status:response.status, data:await response.json() };
}

test("saving an Orchestrator keeps its branch, new branch, Off main and code folder, and replays only the same placement", async t => {
  const code = newRepo("save-main", "main");
  branchIn(code, "feature-x"); branchIn(code, "pr/84");
  const api = newRepo("save-api", "develop");
  const { lines, service, orchestrator, project, fast } = await setup({ code, folders:[api] });
  t.after(() => lines.close());
  const save = (placement, requestId = randomUUID()) => orchestrator.start(project,
    { goal:"Ship the settings page", preset:fast.id, requestId, ...placement }, { deferred:true });

  const branchId = randomUUID();
  const branchSaved = await save({ branch:"pr/84" }, branchId);
  let doc = lineDoc(service, project, branchSaved.line);
  assert.deepEqual([doc.front.branch, doc.front.base, doc.front.code, doc.status], ["pr/84", "main", code, "waiting"]);
  assert.equal((await save({ branch:"pr/84" }, branchId)).line, branchSaved.line, "the same request replays");
  await assert.rejects(save({ branch:"feature-x" }, branchId), error => error.code === "CONFLICT", "another branch is another request");

  // A request with no placement keeps the old fingerprint, so replaying an earlier saved job still works.
  const plainId = randomUUID(), plain = await save({}, plainId);
  assert.equal((await save({}, plainId)).line, plain.line);
  assert.equal(lineDoc(service, project, plain.line).front.branch, undefined);
  await assert.rejects(save({ folder:api }, plainId), error => error.code === "CONFLICT", "a later placement is another request");

  const fromSaved = await save({ newFrom:"feature-x" });
  doc = lineDoc(service, project, fromSaved.line);
  assert.deepEqual([doc.front["new branch from"], doc.front.base, doc.front.branch], ["feature-x", "feature-x", undefined]);
  assert.equal(doc.front.code, code);

  const offMainSaved = await save({ offMain:true });
  doc = lineDoc(service, project, offMainSaved.line);
  assert.deepEqual([doc.front.git, doc.front.branch, doc.front.code], ["no", undefined, code]);

  const folderSaved = await save({ folder:api });
  doc = lineDoc(service, project, folderSaved.line);
  assert.deepEqual([doc.front.code, doc.front.base, doc.front.branch], [api, "develop", undefined]);
});

test("starting an Orchestrator now checks out its branch, new branch, Off main and secondary folder", async t => {
  const code = newRepo("start-main", "main");
  branchIn(code, "feature-x"); branchIn(code, "pr/84");
  const api = newRepo("start-api", "develop");
  branchIn(api, "feature-api");
  const { lines, service, orchestrator, project, fast, log, docs } = await setup({ code, folders:[api] });
  t.after(() => lines.close());
  const base = await serve(t, lines, project);
  const start = body => postJSON(`${base}/orchestrator`, { goal:"Do the job", preset:fast.id, ...body });

  const branchId = randomUUID(), branchRequest = { goal:"Branch job", preset:fast.id, branch:"pr/84", requestId:branchId };
  let res = await start(branchRequest);
  assert.equal(res.status, 200);
  let doc = lineDoc(service, project, res.data.line), run = await runFor(log, res.data.line);
  assert.deepEqual([doc.front.branch, doc.front.code, await branchAt(run.cwd)], ["pr/84", code, "pr/84"]);
  assert.notEqual(real(run.cwd), real(code), "the branch is checked out in its own folder");
  const replay = await start(branchRequest);
  assert.equal(replay.status, 200);
  assert.equal(replay.data.line, res.data.line, "the same request replays");
  const conflict = await start({ ...branchRequest, branch:"feature-x" });
  assert.deepEqual([conflict.status, conflict.data.code], [409, "CONFLICT"], "another placement conflicts");

  res = await start({ goal:"New branch job", preset:fast.id, newFrom:"feature-x" });
  assert.equal(res.status, 200);
  doc = lineDoc(service, project, res.data.line); run = await runFor(log, res.data.line);
  assert.ok(doc.front.branch.startsWith("penecho/"), `an auto-named branch was made (${doc.front.branch})`);
  assert.deepEqual([doc.front.base, Boolean(doc.front["new branch from"]), doc.front.code], ["feature-x", false, code]);
  assert.equal(await branchAt(run.cwd), doc.front.branch);
  assert.ok(isAncestor(code, "feature-x", doc.front.branch), "the new branch starts from feature-x");

  res = await start({ goal:"Off main job", preset:fast.id, offMain:true });
  assert.equal(res.status, 200);
  doc = lineDoc(service, project, res.data.line); run = await runFor(log, res.data.line);
  assert.deepEqual([doc.front.git, doc.front.branch], ["no", undefined]);
  assert.equal(real(run.cwd), real(docs), "Off main work happens in the project's own folder");

  res = await start({ goal:"Second folder job", preset:fast.id, folder:api, branch:"feature-api" });
  assert.equal(res.status, 200);
  doc = lineDoc(service, project, res.data.line); run = await runFor(log, res.data.line);
  assert.deepEqual([doc.front.code, doc.front.branch, doc.front.base, await branchAt(run.cwd)], [api, "feature-api", "develop", "feature-api"]);
  assert.notEqual(real(run.cwd), real(api), "the second folder's branch is checked out in its own folder");
});

test("attaching the Quick Start browser moves it to the new Line before launch and rejects any other source", async t => {
  const code = newRepo("browser-main", "main");
  const { lines, service, orchestrator, project, fast, browser, log } = await setup({ code });
  t.after(() => lines.close());
  const base = await serve(t, lines, project);
  const begin = service.begin.bind(service);
  service.begin = async (...args) => { browser.order.push("begin"); return begin(...args); };

  browser.add("quick-lines/__new-line__", { url:"https://quick.example/start", title:"Quick Start" });
  const started = await postJSON(`${base}/orchestrator`, {
    goal:"Use the Quick Start tab", preset:fast.id, attachBrowser:true, attachBrowserFrom:"quick-lines/__new-line__",
  });
  assert.equal(started.status, 200);
  const line = started.data.line, doc = lineDoc(service, project, line);
  assert.equal(doc.front["attached browser"], "Quick Start (https://quick.example/start)");
  assert.ok(browser.windows.has(`${project.id}/${line}`), "the window belongs to the new Line");
  assert.ok(!browser.windows.has("quick-lines/__new-line__"), "it left Quick Start");
  const transferred = browser.order.indexOf("transfer:quick-lines/__new-line__"), begun = browser.order.indexOf("begin");
  assert.ok(transferred >= 0 && begun > transferred, `the browser moved before the Line started (${browser.order.join(", ")})`);
  const transfer = browser.calls.find(call => call.action === "transfer");
  assert.deepEqual([transfer.fromConversationId, transfer.toConversationId], ["quick-lines/__new-line__", `${project.id}/${line}`]);
  await runFor(log, line);

  const callsBefore = browser.calls.length, topicsBefore = service.store.scan(project).topics.length;
  const bad = await postJSON(`${base}/orchestrator`, {
    goal:"Use an unknown tab", preset:fast.id, attachBrowser:true, attachBrowserFrom:"quick-lines/other",
  });
  assert.deepEqual([bad.status, bad.data.code], [400, "BAD_BROWSER_SOURCE"]);
  assert.equal(browser.calls.length, callsBefore, "the browser is not touched");
  assert.equal(service.store.scan(project).topics.length, topicsBefore, "no Line is made");

  browser.add(`${project.id}/orchestrator`, { url:"https://default.example/", title:"Default tab" });
  const plain = await postJSON(`${base}/orchestrator`, { goal:"Use the default tab", preset:fast.id, attachBrowser:true });
  assert.equal(plain.status, 200);
  assert.ok(browser.windows.has(`${project.id}/${plain.data.line}`), "the default Orchestrator tab moved to the Line");
  assert.ok(!browser.windows.has(`${project.id}/orchestrator`));

  browser.add("quick-lines/__new-line__", { url:"https://quick.example/save", title:"Saved Quick" });
  const saved = await postJSON(`${base}/orchestrator/save`, {
    goal:"Save with the Quick Start tab", preset:fast.id, attachBrowser:true, attachBrowserFrom:"quick-lines/__new-line__",
  });
  assert.equal(saved.status, 200);
  assert.equal(lineDoc(service, project, saved.data.line).front["attached browser"], "Saved Quick (https://quick.example/save)");
  assert.ok(browser.windows.has(`${project.id}/${saved.data.line}`), "saving also moves the browser to the saved Line");
});

test("sub-lines inherit an existing branch and a parent's auto-created new branch, through create-line and decide", async t => {
  const code = newRepo("inherit-branch", "main");
  branchIn(code, "feature-x"); branchIn(code, "pr/84");
  const { lines, service, orchestrator, project, fast, log } = await setup({ code });
  t.after(() => lines.close());
  const parent = (await orchestrator.start(project, { goal:"Parent on a branch", preset:fast.id, branch:"pr/84" }, { deferred:true })).line;
  const create = args => orchestrator.call(project, { do:"create-line", agent:fast.id, kind:"code", ...args }, { session:parent });

  const inherited = await create({ task:"inherit the parent branch" });
  let doc = lineDoc(service, project, inherited.line), run = await runFor(log, inherited.line);
  assert.deepEqual([doc.front.branch, doc.front.code, await branchAt(run.cwd)], ["pr/84", code, "pr/84"]);
  assert.notEqual(real(run.cwd), real(code));

  const own = await create({ task:"branch from the parent branch", branch:"new" });
  doc = lineDoc(service, project, own.line); run = await runFor(log, own.line);
  assert.ok(doc.front.branch.startsWith("penecho/"), `a sub-line's own branch was made (${doc.front.branch})`);
  assert.equal(doc.front.base, "pr/84");
  assert.equal(await branchAt(run.cwd), doc.front.branch);
  assert.ok(isAncestor(code, "pr/84", doc.front.branch), "the sub-line's branch starts from the parent's");

  // decide with a brief starts its parts through the same createLine path, and forwards a part's branch:"new".
  const decided = await orchestrator.call(project, {
    do:"decide", route:"delegate", why:"The fast agent writes this part.",
    parts:[{ task:"decide inherited branch", brief:"Write the notes.", agent:fast.id, kind:"code" }],
  }, { session:parent });
  assert.ok(decided.started[0].line, decided.started[0].error);
  doc = lineDoc(service, project, decided.started[0].line);
  assert.equal(doc.front.branch, "pr/84");
  await runFor(log, decided.started[0].line);

  const decidedNew = await orchestrator.call(project, {
    do:"decide", route:"delegate", why:"The fast agent writes this part.",
    parts:[{ task:"decide new branch", brief:"Write the tests.", agent:fast.id, kind:"code", branch:"new" }],
  }, { session:parent });
  assert.ok(decidedNew.started[0].line, decidedNew.started[0].error);
  doc = lineDoc(service, project, decidedNew.started[0].line);
  assert.ok(doc.front.branch.startsWith("penecho/"));
  assert.equal(doc.front.base, "pr/84");
  assert.ok(isAncestor(code, "pr/84", doc.front.branch));

  // A parent started with New branch keeps its auto-named branch on its file; its sub-lines use that branch too.
  const slowParent = await orchestrator.start(project, { goal:"slow-3000: Parent from a new branch", preset:fast.id, newFrom:"feature-x" });
  await until(() => lineDoc(service, project, slowParent.line).front.branch?.startsWith("penecho/"), "the parent's new branch");
  const parentDoc = lineDoc(service, project, slowParent.line), parentRun = await runFor(log, slowParent.line);
  const child = await orchestrator.call(project, { do:"create-line", task:"inherit the new branch", agent:fast.id, kind:"code" }, { session:slowParent.line });
  doc = lineDoc(service, project, child.line); run = await runFor(log, child.line);
  assert.equal(doc.front.branch, parentDoc.front.branch);
  assert.equal(await branchAt(run.cwd), parentDoc.front.branch);
  assert.equal(real(run.cwd), real(parentRun.cwd), "it works in the parent's branch folder");
  const fromChild = await orchestrator.call(project, { do:"create-line", task:"branch from the new branch", agent:fast.id, kind:"code", branch:"new" }, { session:slowParent.line });
  doc = lineDoc(service, project, fromChild.line);
  assert.equal(doc.front.base, parentDoc.front.branch);
  assert.ok(isAncestor(code, parentDoc.front.branch, doc.front.branch));
  await orchestrator.call(project, { do:"stop", line:slowParent.line });
});

test("a sub-line uses the parent's trunk even when the code folder is checked out on feature-x", async t => {
  const code = newRepo("trunk-main", "main");
  branchIn(code, "feature-x");
  checkout(code, "feature-x");
  const { lines, service, orchestrator, project, fast, log } = await setup({ code });
  t.after(() => lines.close());
  const parent = (await orchestrator.start(project, { goal:"Parent on main", preset:fast.id, branch:"main" }, { deferred:true })).line;
  let doc = lineDoc(service, project, parent);
  assert.deepEqual([doc.front.branch, doc.front.base], [undefined, "main"]);

  const child = await orchestrator.call(project, { do:"create-line", task:"stay on main", agent:fast.id, kind:"code" }, { session:parent });
  doc = lineDoc(service, project, child.line);
  const run = await runFor(log, child.line);
  assert.deepEqual([doc.front.branch, doc.front.base, await branchAt(run.cwd)], [undefined, "main", "main"]);
  assert.notEqual(real(run.cwd), real(code), "main is checked out in its own folder, not the feature-x folder");

  const fromMain = await orchestrator.call(project, { do:"create-line", task:"branch from main", agent:fast.id, kind:"code", branch:"new" }, { session:parent });
  doc = lineDoc(service, project, fromMain.line);
  assert.equal(doc.front.base, "main");
  assert.ok(isAncestor(code, "main", doc.front.branch));
});

test("an Off main Orchestrator keeps its sub-lines Off main and refuses a new branch", async t => {
  const code = newRepo("offmain-main", "main");
  const { lines, service, orchestrator, project, fast, log, docs } = await setup({ code });
  t.after(() => lines.close());
  const parent = (await orchestrator.start(project, { goal:"Parent Off main", preset:fast.id, offMain:true }, { deferred:true })).line;
  assert.equal(lineDoc(service, project, parent).front.git, "no");

  const child = await orchestrator.call(project, { do:"create-line", task:"work without Git", agent:fast.id, kind:"code" }, { session:parent });
  let doc = lineDoc(service, project, child.line), run = await runFor(log, child.line);
  assert.deepEqual([doc.front.git, doc.front.branch], ["no", undefined]);
  assert.equal(real(run.cwd), real(docs));

  await assert.rejects(
    orchestrator.call(project, { do:"create-line", task:"try a branch", agent:fast.id, kind:"code", branch:"new" }, { session:parent }),
    error => error.code === "NO_BRANCH" && /Off main/.test(error.message) && error.status === 409,
  );

  const decided = await orchestrator.call(project, {
    do:"decide", route:"delegate", why:"The fast agent writes this part.",
    parts:[{ task:"decide Off main", brief:"Write the notes.", agent:fast.id, kind:"code" }],
  }, { session:parent });
  assert.ok(decided.started[0].line, decided.started[0].error);
  doc = lineDoc(service, project, decided.started[0].line);
  assert.deepEqual([doc.front.git, doc.front.branch], ["no", undefined]);
  const refused = await orchestrator.call(project, {
    do:"decide", route:"delegate", why:"The fast agent writes this part.",
    parts:[{ task:"decide a branch", brief:"Write the tests.", agent:fast.id, kind:"code", branch:"new" }],
  }, { session:parent });
  assert.match(refused.started[0].error || "", /Off main/);
});

test("a code folder without commits keeps sub-lines in the folder and refuses a new branch", async t => {
  const code = path.join(temp, `plain-${++repoSeq}`);
  fs.mkdirSync(code, { recursive:true });
  // A repository with no commit yet has no trunk or branches, as a folder outside Git does for placement.
  gitIn(code, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(code, "app.txt"), "plain folder\n");
  const { lines, service, orchestrator, project, fast, log } = await setup({ code });
  t.after(() => lines.close());
  const parent = (await orchestrator.start(project, { goal:"Parent without Git", preset:fast.id }, { deferred:true })).line;
  assert.deepEqual([lineDoc(service, project, parent).front.code, lineDoc(service, project, parent).front.branch], [code, undefined]);

  const child = await orchestrator.call(project, { do:"create-line", task:"work in the plain folder", agent:fast.id, kind:"code" }, { session:parent });
  const doc = lineDoc(service, project, child.line), run = await runFor(log, child.line);
  assert.deepEqual([doc.front.code, doc.front.branch], [code, undefined]);
  assert.equal(real(run.cwd), real(code));

  await assert.rejects(
    orchestrator.call(project, { do:"create-line", task:"try a branch", agent:fast.id, kind:"code", branch:"new" }, { session:parent }),
    error => error.code === "NO_BRANCH" && /isn't tracked with Git yet/.test(error.message) && error.status === 409,
  );
});

test("a project with no code folder keeps sub-lines in its own folder and refuses a new branch", async t => {
  const { lines, service, orchestrator, project, fast, log, docs } = await setup({ code:null });
  t.after(() => lines.close());
  const parent = (await orchestrator.start(project, { goal:"Parent without a code folder", preset:fast.id }, { deferred:true })).line;
  assert.deepEqual([lineDoc(service, project, parent).front.code, lineDoc(service, project, parent).front.branch], [undefined, undefined]);

  const child = await orchestrator.call(project, { do:"create-line", task:"work in the project folder", agent:fast.id, kind:"docs" }, { session:parent });
  const doc = lineDoc(service, project, child.line), run = await runFor(log, child.line);
  assert.deepEqual([doc.front.code, doc.front.branch], [undefined, undefined]);
  assert.equal(real(run.cwd), real(docs));

  await assert.rejects(
    orchestrator.call(project, { do:"create-line", task:"try a branch", agent:fast.id, kind:"code", branch:"new" }, { session:parent }),
    error => error.code === "NO_BRANCH" && error.status === 409,
  );
});

test("a sub-line inherits a secondary code folder and branches off the parent's branch there", async t => {
  const app = newRepo("multi-app", "main");
  const api = newRepo("multi-api", "develop");
  branchIn(api, "feature-api");
  const { lines, service, orchestrator, project, fast, log } = await setup({ code:app, folders:[api] });
  t.after(() => lines.close());
  const parent = (await orchestrator.start(project, { goal:"Parent in the API folder", preset:fast.id, folder:api, branch:"feature-api" }, { deferred:true })).line;
  let doc = lineDoc(service, project, parent);
  assert.deepEqual([doc.front.code, doc.front.branch, doc.front.base], [api, "feature-api", "develop"]);

  const child = await orchestrator.call(project, { do:"create-line", task:"inherit the API branch", agent:fast.id, kind:"code" }, { session:parent });
  doc = lineDoc(service, project, child.line);
  let run = await runFor(log, child.line);
  assert.deepEqual([doc.front.code, doc.front.branch, await branchAt(run.cwd)], [api, "feature-api", "feature-api"]);
  assert.notEqual(real(run.cwd), real(api), "the branch is checked out in its own folder");

  const own = await orchestrator.call(project, { do:"create-line", task:"branch from the API branch", agent:fast.id, kind:"code", branch:"new" }, { session:parent });
  doc = lineDoc(service, project, own.line);
  run = await runFor(log, own.line);
  assert.deepEqual([doc.front.code, doc.front.base, await branchAt(run.cwd)], [api, "feature-api", doc.front.branch]);
  assert.ok(isAncestor(api, "feature-api", doc.front.branch), "the new branch starts from the parent's API branch");
  assert.notEqual(real(run.cwd), real(api));
});
