"use strict";
require("../helpers/safety.js");
// B3, local part: Cloud projects in the local app. Two computers and a stand-in Cloud: the account, the list, the pass-through,
// a copy on a second computer, sync both ways with merge or local first, and lines shown as working in Cloud, never holding back work here.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const F = require("../../modules/projects/format.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { createProjectLines } = require("../../modules/lines/http.js");
const { fakeCloud, fakeConnector, sha } = require("../helpers/fake-cloud-lines.js");
const { mergeCanvas, renumberTheirs } = require("../../modules/cloud/cloud-sync.js");

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "penecho-cloud-sync-")));
const closing = [];
after(async () => { for (const close of closing.reverse()) await close(); fs.rmSync(temp, { recursive:true, force:true }); });
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check, label, ms = 20000) { const start = Date.now(); for (;;) { const v = await check(); if (v) return v; if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${label}`); await wait(40); } }
const agentScript = path.join(temp, "agent.js"), heldFolder = path.join(temp, "held-folder");
// A run in the folder named in heldFolder goes on until that file is gone, however slow the computer the tests run on.
fs.writeFileSync(agentScript, `
const fs = require("node:fs");
const held = () => { try { return process.cwd() === fs.readFileSync(${JSON.stringify(heldFolder)}, "utf8"); } catch { return false; } };
const whenFree = then => held() ? setTimeout(whenFree, 20, then) : then();
const say = o => console.log(JSON.stringify(o));
let prompt = "";
process.stdin.on("data", d => prompt += d).on("end", () => {
  say({ type:"system", subtype:"init", session_id:"s-" + Date.now() });
  setTimeout(whenFree, /slow/.test(prompt) ? 350 : 10, () => say({ type:"result", subtype:"success", is_error:false, result:"Done: " + (prompt.match(/slow|quick|[A-Z][a-z]+ here/) || ["it"])[0], session_id:"s" }));
});
`);
const fakeAgent = name => ({ name, mono:name.slice(0, 2), color:"#000", role:"Build", resolve:() => ({ command:process.execPath, prefixArgs:[agentScript] }), command:(launch, { workdir }) => ({ command:launch.command, args:launch.prefixArgs, cwd:workdir, stdin:true }) });
const agents = () => createAgents({ env:{ PATH:"" }, extra:{ fake:fakeAgent("Fake"), other:fakeAgent("Other") } });
// A folder watcher that works, on every system (PenEcho has none on Linux): it hears only what PenEcho writes itself.
const WATCHED = { enabled:true, watch:() => ({ close() {} }) };
let count = 0;
// cloudScope: false keeps every file in the sync, for the tests of how a round moves files; true is the owner's rule (PE-581).
async function computer(cloud, { lineBeatMs = 0, retryMs = null, cloudScope = false, maxFiles = null, cloudSyncLogger = null, directory = null, docsBase = null, folderWatch = {} } = {}) {
  const n = ++count, connector = fakeConnector(cloud);
  directory ||= path.join(temp, `state-${n}`);
  docsBase ||= path.join(temp, `computer-${n}`);
  fs.mkdirSync(directory, { recursive:true });
  const lines = createProjectLines({ cloud:() => connector, cloudSyncLogger, directory, agents:agents(), serviceOptions:{ autoWatch:false, cloudScope, docsBase, folderWatch, lineBeatMs, ...(retryMs ? { cloudRetryMs:retryMs } : {}), ...(maxFiles ? { cloudMaxFiles:maxFiles } : {}) }, authorizeRead:() => null, authorizeWrite:() => null, isThisComputer:() => true,
    readJson:req => new Promise((resolve, reject) => { let s = ""; req.on("data", d => { s += d; }).on("end", () => { try { resolve(s ? JSON.parse(s) : {}); } catch (error) { reject(error); } }); }),
    send:(res, code, data) => { res.writeHead(code, { "content-type":"application/json" }); res.end(JSON.stringify(data)); } });
  const server = http.createServer(async (req, res) => { if (!await lines.handle(req, res, new URL(req.url, "http://x"))) { res.writeHead(404); res.end(); } });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  let closed = false;
  const close = () => { if (closed) return; closed = true; server.close(); lines.close(); };
  closing.push(close);
  const base = `http://127.0.0.1:${server.address().port}/api/lines`;
  const call = async (method, route, body, headers = {}) => { const res = await fetch(`${base}${route}`, { method, headers:{ ...(body !== undefined ? { "content-type":"application/json" } : {}), ...headers }, ...(body !== undefined ? { body:typeof body === "string" ? body : JSON.stringify(body) } : {}) }); const text = await res.text(); let json = {}; try { json = JSON.parse(text); } catch { json = { text }; } return { status:res.status, ...json }; };
  const project = name => { const p = lines.service.store.create({ name, docsPath:path.join(docsBase, name) }); p.defaultAgent = "fake"; return p; };
  const service = lines.service, share = lines.cloudShare;
  const read = (p, rel) => fs.readFileSync(path.join(p.docsPath, rel), "utf8");
  const write = (p, rel, text) => { fs.mkdirSync(path.dirname(path.join(p.docsPath, rel)), { recursive:true }); fs.writeFileSync(path.join(p.docsPath, rel), text); };
  return { lines, service, share, connector, call, project, read, write, docsBase, directory, close, sync:p => share.syncNow(p) };
}
async function copyOn(machine, key) { const made = await machine.call("POST", `/cloud/projects/${encodeURIComponent(key)}/copy`, {}); assert.equal(made.status, 200, made.error); return machine.service.store.projects.find(x => x.id === made.project.id); }
const topic = (title, asks) => `---\nid: T-1\nstatus: done\n---\n\n# ${title}\n\n${asks.map(([when, words]) => `## Ask · ${when}\n\n${words}\n`).join("\n")}`;
const activeTopic = (title, asks) => topic(title, asks).replace("status: done", "status: working");

test("the account, the Cloud list, the pass-through, and a copy kept on a second computer", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud), b = await computer(cloud), p = a.project("Garden");
  a.write(p, "notes/plan.md", "Plant tomatoes.\n");
  const on = await a.call("POST", `/projects/${p.id}/cloud`, { sync:true });
  assert.equal(on.status, 200, on.error);
  assert.equal(cloud.text(p.id, "notes/plan.md"), "Plant tomatoes.\n");
  const account = await a.call("GET", "/cloud/account");
  assert.deepEqual([account.signedIn, account.plan, account.credits, account.kept], [true, "free", { available:1500 }, { projects:1, limit:3 }]);
  const listed = await b.call("GET", "/cloud/projects");
  assert.deepEqual(listed.projects.map(x => [x.key, x.name, x.here]), [[p.id, "Garden", false]]);
  assert.deepEqual([listed.kept, listed.limit], [1, 3]);
  assert.deepEqual((await a.call("GET", "/cloud/projects")).projects.map(x => [x.here, x.id]), [[true, p.id]]);
  // Through Cloud, as it came and as it goes.
  const got = await b.call("GET", `/cloud/p/${p.id}/state?rev=7`);
  assert.deepEqual(got.echo, { method:"GET", path:`/api/v1/line-projects/${p.id}/state`, search:"?rev=7", body:"", type:"" });
  const posted = await b.call("POST", `/cloud/p/${p.id}/unsent`, { text:"Water them." });
  assert.deepEqual([posted.echo.method, posted.echo.path, JSON.parse(posted.echo.body), posted.echo.type], ["POST", `/api/v1/line-projects/${p.id}/unsent`, { text:"Water them." }, "application/json"]);
  assert.equal((await b.call("GET", `/cloud/p/${p.id}/../../device-sync`)).status, 404, "only that project's paths");
  // Keep a copy on this computer.
  const copied = await b.call("POST", `/cloud/projects/${encodeURIComponent(p.id)}/copy`, {});
  assert.equal(copied.status, 200, copied.error);
  const there = b.service.store.projects.find(x => x.id === copied.project.id);
  assert.equal(b.read(there, "notes/plan.md"), "Plant tomatoes.\n");
  assert.ok(p.cloud.owner);
  assert.deepEqual(there.cloud, { sync:true, key:p.id, owner:p.cloud.owner });
  assert.equal((await b.call("POST", `/cloud/projects/${encodeURIComponent(p.id)}/copy`, {})).existed, true, "asking again gives the same project");
  assert.deepEqual((await b.call("GET", "/cloud/projects")).projects.map(x => x.here), [true]);
  // Signed out: the pages hear it, nothing breaks.
  b.connector.signedIn = false;
  assert.equal((await b.call("GET", "/cloud/projects")).status, 401);
  assert.equal((await b.call("GET", "/cloud/account")).signedIn, false);
});

test("both ways: one-side edits cross, Asks added on each side both stay, a line rewritten two ways keeps this computer's, deletions go to .trash", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud), b = await computer(cloud), p = a.project("Kitchen");
  a.write(p, "lines/menu.md", activeTopic("Menu", [["2026-11-10 09:00", "Plan the menu."]]));
  a.write(p, "files/menu/list.txt", "eggs\n");
  a.write(p, "files/old.txt", "remove me\n");
  await a.call("POST", `/projects/${p.id}/cloud`, { sync:true });
  const q = await copyOn(b, p.id);
  // A file changed on each side.
  a.write(p, "files/menu/list.txt", "eggs\nflour\n");
  b.write(q, "MEMORY.md", `${b.read(q, "MEMORY.md")}\n- Use the big pan. (PE-1, 2026-11-10)\n`);
  await a.sync(p); await b.sync(q); await a.sync(p);
  assert.equal(b.read(q, "files/menu/list.txt"), "eggs\nflour\n", "A's edit is on B");
  assert.match(a.read(p, "MEMORY.md"), /Use the big pan/, "B's edit is on A");
  // An Ask added to the same line on each side: one file with both, in time order.
  a.write(p, "lines/menu.md", activeTopic("Menu", [["2026-11-10 09:00", "Plan the menu."], ["2026-11-10 10:30", "Add a dessert."]]));
  b.write(q, "lines/menu.md", activeTopic("Menu", [["2026-11-10 09:00", "Plan the menu."], ["2026-11-10 10:10", "No nuts, please."]]));
  await a.sync(p); await b.sync(q); await a.sync(p);
  for (const text of [a.read(p, "lines/menu.md"), b.read(q, "lines/menu.md")]) {
    assert.ok(text.indexOf("No nuts, please.") > 0 && text.indexOf("No nuts, please.") < text.indexOf("Add a dessert."), text);
    assert.equal(F.parseLine(text).steps.filter(s => s.kind === "ask").length, 3);
  }
  const menuSummary = cloud.projects.get(p.id).summary?.lines.find(line => line.title === "Menu");
  assert.equal(menuSummary?.steps.filter(step => step.kind === "ask").length, 3, "Cloud receives the summary of the merged Line");
  assert.deepEqual((await b.call("GET", `/projects/${q.id}/state`)).conflicts, []);
  // A line rewritten differently on each side: local first, Cloud's version kept in .history/, nobody asked (PE-578).
  a.write(p, "lines/menu.md", activeTopic("Menu", [["2026-11-10 09:00", "Plan a vegan menu."]]));
  b.write(q, "lines/menu.md", activeTopic("Menu", [["2026-11-10 09:00", "Plan a fish menu."]]));
  await a.sync(p); await b.sync(q);
  assert.deepEqual((await b.call("GET", `/projects/${q.id}/state`)).conflicts, [], "nothing for the person to choose");
  assert.match(b.read(q, "lines/menu.md"), /fish/, "the local file stays in place");
  assert.match(cloud.text(p.id, "topics/menu.md"), /fish/, "and goes to Cloud");
  const history = path.join(q.docsPath, ".history"), keptDir = fs.readdirSync(history).find(d => d.startsWith("cloud-"));
  assert.match(fs.readFileSync(path.join(history, keptDir, "topics/menu.md"), "utf8"), /vegan/, "Cloud's version is kept here");
  await a.sync(p);
  assert.match(a.read(p, "lines/menu.md"), /fish/, "the other computer takes it");
  // Deleted on one side: in .trash on the other.
  fs.rmSync(path.join(p.docsPath, "files/old.txt"));
  await a.sync(p); await b.sync(q);
  assert.equal(fs.existsSync(path.join(q.docsPath, "files/old.txt")), false);
  const trash = fs.readdirSync(path.join(q.docsPath, ".trash"));
  assert.ok(trash.some(d => fs.existsSync(path.join(q.docsPath, ".trash", d, "files/old.txt"))), "moved to .trash, not deleted");
});

test("a Cloud failure in the middle leaves both sides readable and the next round finishes; a fourth free project is refused as Cloud says", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud), p = a.project("Shed");
  a.write(p, "files/a.txt", "one\n");
  await a.call("POST", `/projects/${p.id}/cloud`, { sync:true });
  a.write(p, "files/a.txt", "two\n");
  cloud.edit(p.id, "files/b.txt", "from cloud\n");
  cloud.down = true;
  await assert.rejects(a.sync(p));
  assert.equal(a.read(p, "files/a.txt"), "two\n");
  cloud.down = false;
  await a.sync(p);
  assert.equal(cloud.text(p.id, "files/a.txt"), "two\n");
  assert.equal(a.read(p, "files/b.txt"), "from cloud\n");
  for (const name of ["Two", "Three"]) { const x = a.project(name); assert.equal((await a.call("POST", `/projects/${x.id}/cloud`, { sync:true })).status, 200); }
  const fourth = a.project("Four"), refused = await a.call("POST", `/projects/${fourth.id}/cloud`, { sync:true });
  assert.deepEqual(refused, { status:409, error:"project_limit", message:"A free account keeps 3 projects in Cloud.", details:{ kept:3, limit:3 } });
});

test("PE-574: a big upload cut off part way carries on: a cut batch is sent again, a lost connection keeps the switch on, and the next round sends only what Cloud lacks", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud, { retryMs:[5, 5] });
  const notes = (p, n, from = 0) => { for (let i = from; i < from + n; i++) a.write(p, `files/notes/n${i}.txt`, `note ${i} of ${p.name}\n`); };
  const inCloud = p => cloud.projects.get(p.id).files.filter(f => f.path.startsWith("files/notes/")).length;

  // A batch cut once on the way is sent again, and the first upload finishes.
  const p = a.project("Cut once");
  notes(p, 250);
  cloud.blobFail = n => n === 2 ? 503 : 0;
  const kept = await a.call("POST", `/projects/${p.id}/cloud`, { sync:true });
  assert.equal(kept.status, 200, kept.error); assert.equal(kept.sync, true); assert.equal(kept.error, "");
  assert.equal(inCloud(p), 250);

  // The connection stays down past every retry: the switch stays on, the box says so, and nothing was lost.
  const q = a.project("Dropped");
  notes(q, 450);
  let cutFrom = cloud.batches + 2;
  cloud.blobFail = n => n > cutFrom ? 503 : 0;
  const paused = await a.call("POST", `/projects/${q.id}/cloud`, { sync:true });
  assert.equal(paused.status, 200, paused.error); assert.equal(paused.sync, true);
  assert.match(paused.error, /connection to PenEcho Cloud dropped\. PenEcho carries on by itself/);
  assert.equal(q.cloud.sync, true, "kept on, so the round each minute carries on");
  const held = cloud.blobs.size;

  // The connection is back: the next round asks Cloud first and sends only the files it lacks.
  cloud.blobFail = null;
  const before = cloud.batches, commitsBefore = cloud.requests.filter(r => r.path.endsWith("/commit") || r.method === "PUT").length;
  await a.sync(q);
  assert.equal(inCloud(q), 450);
  const sent = cloud.blobs.size - held;
  assert.ok(sent < 450 && sent > 0, `only what Cloud lacked went up (${sent})`);
  assert.equal(cloud.batches - before, Math.ceil(sent / 100), "in as few batches as that takes");
  assert.ok(cloud.requests.filter(r => r.path.endsWith("/commit") || r.method === "PUT").length > commitsBefore);
  assert.equal((await a.call("GET", `/projects/${q.id}/cloud`)).error, "");

  // Kept in Cloud, many new files at once: Cloud is asked first here too, and a try cut off after two batches is carried on, not sent again.
  notes(p, 400, 1000);
  cutFrom = cloud.batches + 2;
  cloud.blobFail = n => n > cutFrom ? 503 : 0;
  await assert.rejects(a.sync(p));
  const partly = cloud.blobs.size;
  cloud.blobFail = null;
  const again = cloud.batches;
  await a.sync(p);
  assert.equal(inCloud(p), 650);
  assert.equal(cloud.batches - again, Math.ceil((cloud.blobs.size - partly) / 100));
  assert.ok(cloud.blobs.size - partly < 400, "the two batches stored before the cut were not sent again");
});

// PE-1067: Cloudflare ends any request not answered within about 140 s, upload time included, so the owner's 31 MB films never
// arrived in one request. A big file goes in 2 MB parts; a part cut off is sent again without the parts before it.
test("PE-1067: a big file goes up in parts, a cut-off part is sent again alone, and an older Cloud gets it whole", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud, { retryMs:[5, 5] });
  const big = require("node:crypto").randomBytes(2_600_000).toString("hex"), MB2 = 2 * 1024 * 1024;
  const p = a.project("Films");
  a.write(p, "files/film.txt", big);
  a.write(p, "files/note.txt", "small\n");
  cloud.partFail = n => n === 2 ? 524 : 0;
  const kept = await a.call("POST", `/projects/${p.id}/cloud`, { sync:true });
  assert.equal(kept.status, 200, kept.error); assert.equal(kept.error, "");
  const hash = cloud.projects.get(p.id).files.find(f => f.path === "files/film.txt").sha256;
  assert.equal(cloud.blobs.get(hash).toString("utf8"), big);
  assert.deepEqual(cloud.partsSent.map(x => [x.index, x.count]), [[0, 3], [1, 3], [2, 3]], "part 1 was cut once and sent again alone");
  assert.ok(cloud.partsSent.every(x => x.bytes <= MB2));
  assert.equal(cloud.requests.filter(r => r.method === "PUT" && r.path.endsWith(`/blobs/${hash}`)).length, 0, "never sent whole");

  // A Cloud from before parts answers 404: the file goes whole, as before.
  cloud.noParts = true;
  const q = a.project("Old Cloud");
  const other = big.replace(/^./, "x");
  a.write(q, "files/film.txt", other);
  const old = await a.call("POST", `/projects/${q.id}/cloud`, { sync:true });
  assert.equal(old.status, 200, old.error); assert.equal(old.error, "");
  const otherHash = cloud.projects.get(q.id).files.find(f => f.path === "files/film.txt").sha256;
  assert.equal(cloud.blobs.get(otherHash).toString("utf8"), other);
});

test("Cloud never holds back work on a computer: an Ask on a line working elsewhere runs at once; with Cloud away both run and are merged", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud), b = await computer(cloud), p = a.project("Porch");
  const { slug } = await a.call("POST", `/projects/${p.id}/topics`, { text:"quick: paint it" });
  await until(() => !a.service.runs.size && ["done", "ready"].includes(F.parseLine(a.service.readDoc(p, slug)).status), "the first run");
  await a.call("POST", `/projects/${p.id}/cloud`, { sync:true });
  const q = await copyOn(b, p.id);
  q.defaultAgent = "fake";
  // A starts a slow Ask on the line; B asks on the same line while it works, and B's Ask runs at once (PE-583).
  fs.writeFileSync(heldFolder, fs.realpathSync(p.docsPath));
  await a.call("POST", `/projects/${p.id}/topics`, { topic:slug, text:"slow: paint it blue" });
  await until(() => a.service.runs.size === 1, "A's run");
  await until(() => [...cloud.runs.values()].some(r => r.line === slug), "A to hold the line in Cloud");
  const worksBefore = F.parseLine(b.service.readDoc(q, slug)).steps.filter(s => s.kind === "work").length;
  const sent = await b.call("POST", `/projects/${q.id}/topics`, { topic:slug, text:"quick: and the door" });
  assert.equal(sent.status, 200);
  await until(() => !b.service.runs.size, "B's run");
  const there = F.parseLine(b.service.readDoc(q, slug));
  assert.ok(!there.steps.some(s => F.isUnsent(s)), "nothing held back as Not sent");
  assert.equal(there.steps.filter(s => s.kind === "work").length, worksBefore + 1, "B's Ask ran");
  assert.notEqual(there.front.why, `Working on ${a.lines.computer.name()}`);
  assert.deepEqual([...cloud.runs.values()].filter(r => r.line === slug).map(r => r.where), [a.lines.computer.name()], "A keeps the line in Cloud");
  fs.rmSync(heldFolder);
  // A finishes and gives the line back; the next rounds bring both Asks to both sides.
  await until(() => !a.service.runs.size && ![...cloud.runs.values()].length, "A to finish and give the line back");
  for (let i = 0; i < 2; i++) { await a.sync(p); await b.sync(q); }
  for (const md of [a.read(p, `lines/${slug}.md`), b.read(q, `lines/${slug}.md`)]) { assert.match(md, /paint it blue/); assert.match(md, /and the door/); }
  // Cloud away: both sides run, and the next rounds merge what they did.
  cloud.down = true;
  await a.call("POST", `/projects/${p.id}/topics`, { topic:slug, text:"Anna here: sand first" });
  await b.call("POST", `/projects/${q.id}/topics`, { topic:slug, text:"Ben here: two coats" });
  await until(() => !a.service.runs.size && !b.service.runs.size, "both runs");
  cloud.down = false;
  for (let i = 0; i < 3; i++) { await a.sync(p).catch(() => {}); await b.sync(q).catch(() => {}); }
  const merged = a.read(p, `lines/${slug}.md`), conflicts = (await a.call("GET", `/projects/${p.id}/state`)).conflicts;
  assert.deepEqual(conflicts, [], "nothing for the person to choose");
  // Where the two clash, each computer's own part won in its round (local first, PE-578); the part it lost is in its .history/.
  const aside = [p.docsPath, q.docsPath].flatMap(root => { const history = path.join(root, ".history"); return fs.existsSync(history) ? fs.readdirSync(history).map(d => path.join(history, d, `topics/${slug}.md`)).filter(f => fs.existsSync(f)) : []; });
  const kept = [merged, ...aside.map(f => fs.readFileSync(f, "utf8"))].join("\n");
  assert.match(kept, /sand first/); assert.match(kept, /two coats/, "nothing either side asked is lost");
});

test("merging: lines added at one place on both sides both stay; a Canvas merges by its parts", () => {
  // Two Works made on two sides with the same number: Cloud's is renumbered, in its heading and its link.
  { const was = "# L\n\n## Ask · 2026-11-10 09:00\n\nGo.\n";
  const ours = `${was}\n## [x] Work 1 · @a\n\n[Details](l/work-1.md)\n`, cloudLine = `${was}\n## [x] Work 1 · @b\n\n[Details](l/work-1.md)\n`;
  const { text, moves } = renumberTheirs("l", was, ours, cloudLine);
  assert.deepEqual([...moves], [[1, 2]]);
  assert.match(text, /## \[x\] Work 2 · @b\n\n\[Details\]\(l\/work-2\.md\)/); }
  const widget = (id, html) => ({ kind:"widget", metadata:{ widgetId:id }, dataBase64:Buffer.from(JSON.stringify({ id, html })).toString("base64") });
  const tile = key => ({ kind:"tile", metadata:{ tileKey:key }, dataBase64:key });
  const bundle = assets => JSON.stringify({ bundleVersion:2, name:"C", manifest:{ format:"penecho-raster-tiles", extensions:{} }, assets });
  const base = bundle([widget("w1", "one"), tile("0,0")]);
  const mine = bundle([widget("w1", "one"), tile("0,0"), tile("1,1")]), theirs = bundle([widget("w1", "two"), tile("0,0")]);
  const out = JSON.parse(mergeCanvas(base, mine, theirs));
  assert.deepEqual(out.assets.map(a => a.metadata.widgetId || a.metadata.tileKey).sort(), ["0,0", "1,1", "w1"]);
  assert.equal(JSON.parse(Buffer.from(out.assets.find(a => a.kind === "widget").dataBase64, "base64").toString()).html, "two");
  assert.equal(mergeCanvas(base, bundle([widget("w1", "mine")]), bundle([widget("w1", "theirs")])), null, "the same Widget changed two ways cannot be decided");
  // Local first (PE-578): that Widget is this computer's, and Cloud's other parts still come in.
  const first = JSON.parse(mergeCanvas(base, bundle([widget("w1", "mine"), tile("0,0")]), bundle([widget("w1", "theirs"), tile("0,0"), tile("2,2")]), { localFirst:true }));
  assert.deepEqual(first.assets.map(a => a.metadata.widgetId || a.metadata.tileKey).sort(), ["0,0", "2,2", "w1"]);
  assert.equal(JSON.parse(Buffer.from(first.assets.find(a => a.kind === "widget").dataBase64, "base64").toString()).html, "mine");
});

test("a commit Cloud refuses as stale writes nothing there and the next round finishes; a Canvas changed on both sides merges by its parts", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud), b = await computer(cloud), p = a.project("Stale");
  const widget = (id, html) => ({ kind:"widget", contentType:"application/json", metadata:{ widgetId:id }, dataBase64:Buffer.from(JSON.stringify({ id, html })).toString("base64") });
  const canvas = assets => JSON.stringify({ version:2, bundleVersion:2, mode:"snapshot", formatVersion:1, name:"Board", manifest:{ format:"penecho-raster-tiles", formatVersion:1, extensions:{} }, assets });
  a.write(p, "files/board/canvas.penecho.json", canvas([widget("w1", "one")]));
  a.write(p, "notes.md", "first\n");
  await a.call("POST", `/projects/${p.id}/cloud`, { sync:true });
  const q = await copyOn(b, p.id);
  a.write(p, "notes.md", "first\nsecond\n");
  cloud.staleOnce = true;
  const refused = await a.sync(p);
  assert.equal(refused.stale, true);
  assert.equal(cloud.text(p.id, "notes.md"), "first\n", "nothing of ours was written there");
  await a.sync(p);
  assert.equal(cloud.text(p.id, "notes.md"), "first\nsecond\n", "the next round finishes");
  // The Canvas: a Widget added here, another changed there.
  a.write(p, "files/board/canvas.penecho.json", canvas([widget("w1", "one"), widget("w2", "added here")]));
  b.write(q, "files/board/canvas.penecho.json", canvas([widget("w1", "changed there")]));
  await b.sync(q); await a.sync(p); await b.sync(q);
  for (const [side, project] of [[a, p], [b, q]]) {
    const bundle = JSON.parse(side.read(project, "files/board/canvas.penecho.json"));
    const html = bundle.assets.map(x => JSON.parse(Buffer.from(x.dataBase64, "base64").toString()).html).sort();
    assert.deepEqual(html, ["added here", "changed there"]);
  }
});

test("a project removed in Cloud stops syncing and keeps every file here", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud), p = a.project("Removed");
  a.write(p, "notes.md", "keep me\n");
  await a.call("POST", `/projects/${p.id}/cloud`, { sync:true });
  cloud.projects.delete(p.id);
  await a.sync(p);
  assert.equal(a.read(p, "notes.md"), "keep me\n");
  assert.ok(!fs.existsSync(path.join(p.docsPath, ".trash")), "nothing was trashed");
  assert.equal(Boolean(p.cloud?.sync), false, "sync is off");
});

test("the Work that follows another on a line takes over its hold in Cloud, and the hold is given back at the end", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud), p = a.project("Relay");
  const { slug } = await a.call("POST", `/projects/${p.id}/topics`, { text:"quick: start" });
  await until(() => !a.service.runs.size && ["done", "ready"].includes(F.parseLine(a.service.readDoc(p, slug)).status), "the first run");
  await a.call("POST", `/projects/${p.id}/cloud`, { sync:true });
  await a.call("POST", `/projects/${p.id}/topics`, { topic:slug, text:"slow: first coat" });
  await until(() => [...cloud.runs.values()].some(r => r.line === slug), "the hold");
  const first = a.service.runs.values().next().value;
  await until(() => first.lease?.id, "the hold to reach this computer"); // Cloud lists it before its answer arrives here
  const hold = first.lease.id;
  // A second Ask for another agent waits for this Work and runs after it, here.
  await a.call("POST", `/projects/${p.id}/topics`, { topic:slug, text:"slow: second coat", agent:"other" });
  await until(() => a.service.runs.size === 1 && a.service.runs.values().next().value !== first, "the next Work", 8000);
  const next = a.service.runs.values().next().value;
  assert.equal(next.lease?.id, hold, "the same hold, passed on");
  assert.deepEqual([...cloud.runs.keys()], [hold]);
  await until(() => !a.service.runs.size, "the next Work to end", 8000);
  await until(() => !cloud.runs.size, "the hold to be given back");
  const doc = F.parseLine(a.service.readDoc(p, slug));
  assert.equal(doc.steps.filter(s => s.kind === "work" && s.done && !s.off).length, 3);
  assert.ok(!doc.steps.some(s => F.isUnsent(s)));
});

// ---------- PE-303: why Keep in Cloud moved a whole project to its Trash ----------
// penecho.ai on 2026-11-11 had only the sharing routes (PR #78): a project answers { project } with no revision and no list of files,
// and `?since=` is not read. The first round made the project with the whole-list route and took "revision 1" and every file as
// agreed; the next round read the missing list as "Cloud has no files", so every unchanged file here was put aside.
const trashed = p => { try { return fs.readdirSync(path.join(p.docsPath, ".trash")).filter(n => n.startsWith("sync-")); } catch { return []; } };
const filesOf = (machine, p, n) => { for (let i = 0; i < n; i++) machine.write(p, i % 3 ? `notes/n${i}.md` : `lines/t${i}.md`, i % 3 ? `Note ${i}.\n` : topic(`Line ${i}`, [["2026-11-11 07:00", `Ask ${i}.`]])); };
for (const size of [3, 12]) {
  test(`PE-303: a Cloud that cannot sync both ways never puts this computer's files aside (${size} files)`, async () => {
    const cloud = await fakeCloud(); closing.push(() => cloud.close());
    cloud.old = true;
    const a = await computer(cloud), p = a.project(`Meetcue ${size}`);
    filesOf(a, p, size);
    const kept = await a.call("POST", `/projects/${p.id}/cloud`, { sync:true });
    let refused = kept.status >= 400 ? kept : null;
    for (let round = 0; round < 3; round++) { try { await a.sync(p); } catch (error) { refused = refused || { code:error.code, error:error.message }; } }
    assert.deepEqual(trashed(p), [], "nothing was put aside");
    for (let i = 0; i < size; i++) assert.ok(fs.existsSync(path.join(p.docsPath, i % 3 ? `notes/n${i}.md` : `lines/t${i}.md`)), `file ${i} is still here`);
    assert.equal(refused?.code, "cloud_cannot_sync", "the person is told why");
    assert.match(refused.error, /nothing on this computer was changed/i);
  });
}

test("PE-466: a Line deleted on either side goes from the other with its Works and files, however many; restored, it comes back on both", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud), b = await computer(cloud), p = a.project("Deletes");
  const here = ["lines/plan.md", "works/plan/work-1.md", "works/plan/work-2.md", "works/plan/work-3.md", "files/plan/a.txt", "files/plan/b.txt"];
  const there = ["topics/plan.md", "topics/plan/work-1.md", "topics/plan/work-2.md", "topics/plan/work-3.md", "files/plan/a.txt", "files/plan/b.txt"];
  a.write(p, "lines/plan.md", topic("Plan", [["2026-11-15 09:00", "Plan it."]]));
  for (const rel of here.slice(1)) a.write(p, rel, `${rel}\n`);
  a.write(p, "lines/keep.md", topic("Keep", [["2026-11-15 09:00", "Keep it."]]));
  for (let i = 0; i < 3; i++) a.write(p, `notes/n${i}.md`, `Note ${i}.\n`);
  assert.equal((await a.call("POST", `/projects/${p.id}/cloud`, { sync:true, syncDays:"all" })).status, 200);
  const q = await copyOn(b, p.id);
  // Each side's own small edits (the status block it writes) settle first, as the rounds every minute do.
  await b.sync(q); await a.sync(p); await b.sync(q);
  const inCloud = () => there.filter(rel => cloud.text(p.id, rel) !== null);
  const onDisk = project => here.filter(rel => fs.existsSync(path.join(project.docsPath, rel)));
  assert.deepEqual(inCloud(), there);
  assert.ok(here.length * 5 > cloud.projects.get(p.id).files.length, "more than the brakes let go in this project");
  // Deleted on A: all of it leaves Cloud in one round, and nothing comes back to A.
  await a.service.act(p, "plan", "delete", { confirm:"plan", baseHash:a.service.store.readText(p, "lines/plan.md").hash });
  let did = await a.sync(p);
  assert.deepEqual([did.removed, did.restored], [6, 0]);
  assert.deepEqual([inCloud(), onDisk(p)], [[], []]);
  assert.equal(p.cloud?.sync, true, "files removed in Cloud are not the project removed there: sync stays on");
  assert.match(cloud.text(p.id, "topics/keep.md"), /Keep it/);
  // On B it goes to Deleted, as if deleted there, and nothing is sent back.
  did = await b.sync(q);
  assert.deepEqual([did.kept, did.pushed], [0, 0]);
  assert.equal(b.service.store.isDeleted(q, "plan"), true);
  assert.deepEqual([inCloud(), onDisk(q), trashed(q)], [[], [], []]);
  assert.ok(fs.existsSync(path.join(q.docsPath, b.service.store.deleted[`${q.id}:plan`].trash, "works/plan/work-2.md")));
  // Restored on B: back in Cloud, and A takes it back out of its Deleted.
  b.service.store.restoreTopic(q, "plan");
  await b.sync(q);
  assert.deepEqual(inCloud(), there);
  did = await a.sync(p);
  assert.deepEqual(onDisk(p), here);
  assert.equal(a.service.store.isDeleted(p, "plan"), false);
  assert.deepEqual(inCloud(), there, "and Cloud keeps it");
  // Changed in Cloud before A's deletion reached it: Cloud's version goes with the deleted Line on A, so restoring brings the newest.
  b.write(q, "lines/plan.md", topic("Plan", [["2026-11-15 09:00", "Plan it."], ["2026-11-15 10:00", "From the phone."]]));
  await b.sync(q);
  await a.service.act(p, "plan", "delete", { confirm:"plan", baseHash:a.service.store.readText(p, "lines/plan.md").hash });
  did = await a.sync(p);
  assert.deepEqual([did.restored, inCloud(), onDisk(p)], [0, [], []]);
  a.service.store.restoreTopic(p, "plan");
  assert.match(a.read(p, "lines/plan.md"), /From the phone/);
});

// PE-585: a file that cannot fit in Cloud must not stop unrelated project work.
const oversizeFile = (project, rel) => {
  const file = path.join(project.docsPath, rel);
  fs.mkdirSync(path.dirname(file), { recursive:true });
  const fd = fs.openSync(file, "w");
  try { fs.ftruncateSync(fd, 237 * 1048576); } finally { fs.closeSync(fd); }
  return file;
};

test("PE-585: oversized files are never read; first sync and later uploads/downloads continue", async t => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud), p = a.project("Skip large first");
  const large = oversizeFile(p, "files/installer.dmg");
  const read = fs.readFileSync;
  t.mock.method(fs, "readFileSync", function(file, ...args) {
    assert.notEqual(String(file), large, "oversized file content must not be read");
    return read.call(this, file, ...args);
  });
  a.write(p, "notes/local.md", "first local version");
  const on = await a.call("POST", `/projects/${p.id}/cloud`, { sync:true });
  assert.equal(on.status, 200, on.error);
  assert.equal(on.error, "");
  assert.equal(on.skipped.length, 1);
  assert.match(on.notice, /64 MB/);
  assert.equal(cloud.text(p.id, "files/installer.dmg"), null);
  assert.equal(cloud.text(p.id, "notes/local.md"), "first local version");
  cloud.edit(p.id, "notes/remote.md", "from Cloud");
  a.write(p, "notes/local.md", "second local version");
  await a.sync(p);
  assert.equal(a.read(p, "notes/remote.md"), "from Cloud");
  assert.equal(cloud.text(p.id, "notes/local.md"), "second local version");
  assert.equal(fs.statSync(large).size, 237 * 1048576);
  await a.sync(p);
  assert.equal(cloud.text(p.id, "files/installer.dmg"), null);
});

test("PE-1054: a file that cannot be read is held, not treated as deleted", async context => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const mac = await computer(cloud), project = mac.project("Temporary read failure");
  const held = "files/unavailable.txt", healthy = "files/healthy.txt", full = path.join(project.docsPath, held);
  mac.write(project, held, "local draft"); mac.write(project, healthy, "first healthy version");
  const read = fs.readFileSync;
  let denied = true;
  context.mock.method(fs, "readFileSync", (file, ...args) => {
    if (denied && file === full) throw Object.assign(new Error("Read denied"), { code:"EACCES" });
    return read(file, ...args);
  });
  const first = await mac.share.setSync(project, true);
  assert.equal(first.sync, true);
  assert.equal(cloud.text(project.id, healthy), "first healthy version");
  assert.equal(cloud.text(project.id, held), null);
  assert.equal(first.skipped.find(file => file.path === held)?.reason, "unreadable");
  denied = false;
  await mac.sync(project);
  assert.equal(cloud.text(project.id, held), "local draft");

  mac.write(project, held, "new local draft"); mac.write(project, healthy, "second healthy version");
  cloud.edit(project.id, held, "cloud draft");
  denied = true;
  await mac.sync(project);
  assert.equal(cloud.text(project.id, healthy), "second healthy version");
  assert.equal(cloud.text(project.id, held), "cloud draft");
  assert.equal(read(full, "utf8"), "new local draft");
  denied = false;
  await mac.sync(project);
  assert.equal(cloud.text(project.id, held), "new local draft");
  assert.deepEqual(mac.share.activity(project).skipped, []);
});

// PE-581 / PE-2601 (active-tasks-v1): only shown Tasks and the files they show or link go to Cloud;
// MEMORY.md, knowledge topics, Run detail files, finished/archived Tasks, and scratch files stay local.
test("PE-581 / PE-2601: only shown Tasks and the files they show or link go to Cloud", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud, { cloudScope:true }), p = a.project("Scoped");
  a.write(p, "lines/plan.md", `${activeTopic("Plan", [["2026-11-17 09:00", "Make a plan."]])}\n## [x] Work 1 · @fake\n\nSee ![chart](../files/plan/chart.png) and [the report](../files/plan/report.md).\n`);
  a.write(p, "works/plan/work-1.md", "---\nstep: Work 1\n---\n\n## Result\n\nDone.\n");
  a.write(p, "files/plan/chart.png", "png");
  a.write(p, "files/plan/report.md", "# Report\n\n![figure](figure.png)\n");
  a.write(p, "files/plan/figure.png", "figure");
  for (let i = 0; i < 20; i++) a.write(p, `files/plan/runs/run-${i}.json`, "{}");   // scratch output no Task shows
  a.write(p, "lines/finished.md", topic("Finished", [["2026-11-16 09:00", "Already done."]]));
  a.write(p, "lines/old.md", topic("Old", [["2026-11-15 09:00", "Done long ago."]]).replace("status: done", "status: closed"));
  a.write(p, "works/old/work-1.md", "old work\n");
  a.write(p, "files/old/a.txt", "old file\n");
  assert.equal(a.service.store.placeLine(p, "old", true), true);
  a.write(p, "topics/plan-page.md", "# Plan page\n");
  a.write(p, "understanding.md", "# Understanding\n");
  assert.equal((await a.call("POST", `/projects/${p.id}/cloud`, { sync:true, syncDays:"all" })).status, 200);
  await a.sync(p);
  const inCloud = cloud.projects.get(p.id).files.map(f => f.path).sort();
  for (const rel of ["topics/plan.md", "files/plan/chart.png", "files/plan/report.md", "files/plan/figure.png"]) assert.ok(inCloud.includes(rel), `${rel} is in Cloud`);
  for (const rel of ["MEMORY.md", "topics/plan/work-1.md", ".knowledge/topics/plan-page.md", ".knowledge/understanding.md", "topics/finished.md"]) {
    assert.equal(inCloud.includes(rel), false, `${rel} is excluded under active-tasks-v1`);
  }
  assert.deepEqual(inCloud.filter(rel => /runs\/|old|finished/.test(rel)), [], "scratch output, finished, and archived Tasks stay on this computer");
  assert.equal(a.read(p, "files/plan/runs/run-3.json"), "{}", "and stay here as they are");
  assert.equal(a.read(p, "topics/plan-page.md"), "# Plan page\n", "local knowledge stays untouched");
  assert.equal(a.read(p, "works/plan/work-1.md").includes("Done."), true, "local Run detail stays untouched");
  // Another computer gets only the active Task and its displayed/linked files.
  const b = await computer(cloud, { cloudScope:true }), q = await copyOn(b, p.id);
  await b.sync(q);
  assert.match(b.read(q, "lines/plan.md"), /Make a plan/);
  assert.equal(b.read(q, "files/plan/figure.png"), "figure");
  assert.equal(fs.existsSync(path.join(q.docsPath, "topics/plan-page.md")), false, "knowledge stayed local");
  assert.equal(fs.existsSync(path.join(q.docsPath, "understanding.md")), false, "understanding stayed local");
  assert.equal(fs.existsSync(path.join(q.docsPath, "works/plan/work-1.md")), false, "Run detail stayed local");
  assert.equal(fs.existsSync(path.join(q.docsPath, "files/plan/runs/run-3.json")), false, "what stayed on the first computer is not on the second");
});

test("PE-611: a successful sync records when it synced, clears when turned off or removed, and ignores failed or stale rounds", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud, { retryMs:[5] }), p = a.project("Recent");
  const syncedAtOf = async () => (await a.call("GET", "/projects")).projects.find(x => x.id === p.id).cloudSyncedAt || 0;
  a.write(p, "files/notes/first.txt", "first\n");
  assert.equal(await syncedAtOf(), 0);
  const before = Date.now();
  const kept = await a.call("POST", `/projects/${p.id}/cloud`, { sync:true });
  assert.equal(kept.status, 200);
  assert.ok(kept.syncedAt >= before, "cloud status includes syncedAt");
  const first = await syncedAtOf();
  assert.ok(first >= before, "project summary includes cloudSyncedAt after syncing");

  // A failed round or a stale round never moves syncedAt forward.
  await wait(15);
  cloud.down = true;
  await a.share.tick();
  assert.equal(await syncedAtOf(), first);
  cloud.down = false;
  cloud.staleOnce = true;
  a.write(p, "files/notes/second.txt", "second\n");
  await a.share.tick();
  assert.equal(await syncedAtOf(), first);

  // A clean round (including a no-op check) moves syncedAt forward.
  await wait(15);
  await a.share.tick();
  const second = await syncedAtOf();
  assert.ok(second > first);
  await wait(15);
  await a.share.tick();
  const third = await syncedAtOf();
  assert.ok(third > second);

  // Turning sync off clears cloudSyncedAt.
  await a.call("POST", `/projects/${p.id}/cloud`, { sync:false });
  assert.equal(await syncedAtOf(), 0);

  // A project removed in Cloud also drops cloudSyncedAt.
  await a.call("POST", `/projects/${p.id}/cloud`, { sync:true });
  assert.ok((await syncedAtOf()) > 0);
  cloud.projects.delete(p.id);
  await a.sync(p);
  assert.equal(await syncedAtOf(), 0);
});

test("PE-1094: a brand-new Cloud Line colliding with a local archived Line slug is rehomed instead of unshared or overwriting archive", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud, { cloudScope:true }), p = a.project("Collision");
  const archivedMd = "---\nid: T-1\nstatus: closed\narchived at: 2026-01-01T00:00:00.000Z\n---\n\n# Test\n\n<!-- status: PenEcho keeps this current -->\n> [!status] Closed\n<!-- /status -->\n\n## Ask · 2026-11-15 04:34\n\nold archived test\n";
  a.write(p, "lines/test.md", archivedMd);
  assert.equal(a.service.store.placeLine(p, "test", true), true);
  a.write(p, "lines/active.md", activeTopic("Active", [["2026-11-24 09:00", "Keep working."]]));
  assert.equal((await a.call("POST", `/projects/${p.id}/cloud`, { sync:true, syncDays:"all" })).status, 200);
  await a.sync(p);
  assert.ok(!cloud.projects.get(p.id).files.some(f => f.path === "topics/test.md"), "archived Line stayed local");

  // Cloud creates a brand-new Line at topics/test.md with an attachment at files/test/shot.png.
  const cloudNewMd = "---\nid: CO-9\nstatus: waiting\nwhy: Not sent\ncreated: 2026-11-24 14:24\n---\n\n# Test\n\n## Ask · 2026-11-24 14:24 · Not sent\n\ntest\n\n![shot.png](../files/test/shot.png)\n";
  cloud.edit(p.id, "topics/test.md", cloudNewMd);
  cloud.edit(p.id, "files/test/shot.png", "PNGDATA");

  await a.sync(p);

  // Local archive/lines/test.md is untouched, and the new Cloud Line lives at lines/test-2.md + files/test-2/shot.png on both sides.
  assert.equal(fs.readFileSync(path.join(p.docsPath, "archive/lines/test.md"), "utf8"), archivedMd, "archived Line untouched");
  assert.equal(fs.existsSync(path.join(p.docsPath, "lines/test-2.md")), true, "new Cloud Line rehomed to free local slug");
  assert.match(fs.readFileSync(path.join(p.docsPath, "lines/test-2.md"), "utf8"), /\.\.\/files\/test-2\/shot\.png/, "attachment link updated");
  assert.equal(fs.readFileSync(path.join(p.docsPath, "files/test-2/shot.png"), "utf8"), "PNGDATA");

  const inCloud = cloud.projects.get(p.id).files.map(f => f.path).sort();
  assert.ok(inCloud.includes("topics/test-2.md") && inCloud.includes("files/test-2/shot.png"), "rehomed Line synced back to Cloud");
  assert.ok(!inCloud.includes("topics/test.md") && !inCloud.includes("files/test/shot.png"), "colliding Cloud paths cleaned up");
});

test("syncScope: unchanged symlink in current.files does not falsely trigger stale rebuild, while modified or deleted symlink does", async () => {
  const { syncScope } = require("../../modules/cloud/sync-scope.js");
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud, { cloudScope:true }), p = a.project("SymlinkScope");
  a.write(p, "files/source/target.md", "target v1\n");
  fs.mkdirSync(path.join(p.docsPath, "files/linked/debate"), { recursive:true });
  const linkPath = path.join(p.docsPath, "files/linked/debate/r1.md");
  fs.symlinkSync(path.join(p.docsPath, "files/source/target.md"), linkPath);
  a.write(p, "lines/linked.md", `${topic("Linked", [["2026-11-24 09:00", "Check symlink."]])}\n## [x] Work 1 · @fake\n\nSee [r1](../files/linked/debate/r1.md).\n`);
  a.write(p, "works/linked/work-1.md", "---\nstep: Work 1\n---\n\n## Result\n\nSee [r1](../../files/linked/debate/r1.md).\n");

  // Warm the service state cache (makeState appends LINKED symlink to state.files, while store.walk skips symlinks).
  const warm = a.service.stateOf(p);
  assert.ok(warm.files.some(f => f.path === "files/linked/debate/r1.md"), "makeState includes linked symlink in state.files");
  const walked = a.service.store.walk(p, { limit:Infinity });
  assert.ok(!walked.some(f => f.path === "files/linked/debate/r1.md"), "store.walk skips symlinks");

  let makeStateCalls = 0, readTextTrusted = 0;
  const origMakeState = a.service.makeState.bind(a.service);
  const origReadText = a.service.store.readText.bind(a.service.store);
  a.service.makeState = (...args) => { makeStateCalls++; return origMakeState(...args); };
  a.service.store.readText = (proj, rel, opts) => {
    if (opts?.trust === true) readTextTrusted++;
    return origReadText(proj, rel, opts);
  };
  try {
    // Unchanged symlink: must NOT mark state stale or call makeState.
    const keep1 = syncScope(a.service, p, { files:walked });
    assert.equal(makeStateCalls, 0, "unchanged symlink must not trigger makeState rebuild");
    assert.equal(keep1.state, warm, "reuses warm cached state");
    assert.ok(readTextTrusted > 0, "linksOf passes { trust: true } to store.readText");

    // Modify symlink target: must trigger stale rebuild.
    const prevStat = fs.statSync(linkPath);
    a.write(p, "files/source/target.md", "target v2 with different size\n");
    const nextStat = fs.statSync(linkPath);
    assert.notEqual(nextStat.size, prevStat.size);
    const walked2 = a.service.store.walk(p, { limit:Infinity });
    syncScope(a.service, p, { files:walked2 });
    assert.equal(makeStateCalls, 1, "modified symlink target triggers makeState rebuild");

    // Refresh warm cache with new target stat, then delete symlink: must trigger stale rebuild.
    a.service.states.delete(p.id);
    a.service.stateOf(p);
    makeStateCalls = 0;
    fs.unlinkSync(linkPath);
    const walked3 = a.service.store.walk(p, { limit:Infinity });
    syncScope(a.service, p, { files:walked3 });
    assert.equal(makeStateCalls, 1, "deleted symlink triggers makeState rebuild");
  } finally {
    a.service.makeState = origMakeState;
    a.service.store.readText = origReadText;
  }
});

test("pushView uses store.walkAsync when no cached scope is available, and viewFor skips redundant stateOf", async () => {
  const { createCloudShare } = require("../../modules/cloud/cloud-share.js");
  const { viewFor } = require("../../modules/cloud/cloud-view.js");
  const { syncScope } = require("../../modules/cloud/sync-scope.js");
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud, { cloudScope:true }), p = a.project("AsyncWalkView");
  a.write(p, "lines/plan.md", topic("Plan", [["2026-11-24 09:00", "Walk asynchronously."]]));
  p.cloud = { sync:true };

  let walkAsyncCalls = 0, walkSyncCalls = 0, stateOfCalls = 0, receivedFiles = null;
  const origWalkAsync = a.service.store.walkAsync.bind(a.service.store);
  const origWalk = a.service.store.walk.bind(a.service.store);
  const origStateOf = a.service.stateOf.bind(a.service);
  const holders = new Map();
  const protoStore = Object.create(a.service.store);
  protoStore.walkAsync = async (proj, opts) => { walkAsyncCalls++; return origWalkAsync(proj, opts); };
  protoStore.walk = (proj, opts) => { walkSyncCalls++; return origWalk(proj, opts); };
  // Keep `walk` on the prototype (not own property) like the real Store class.
  const storeWithProto = Object.create({
    walk:(proj, opts) => protoStore.walk(proj, opts),
    walkAsync:(proj, opts) => protoStore.walkAsync(proj, opts),
    get:id => a.service.store.get(id),
    get projects() { return a.service.store.projects; },
  });
  assert.equal(Object.hasOwn(storeWithProto, "walk"), false);

  // Warm cache so service.states.get(p.id) is populated.
  a.service.stateOf(p);
  a.service.stateOf = (...args) => { stateOfCalls++; return origStateOf(...args); };

  const share = createCloudShare({
    store:storeWithProto,
    connector:() => a.connector,
    viewEveryMs:0,
    pageView:(project, base, dbRev, opts) => {
      receivedFiles = opts?.files || null;
      return viewFor(a.service, project, holders, base, dbRev, (proj, o) => syncScope(a.service, proj, o), opts);
    },
  });
  try {
    // Push view without cached scope/files: pushView must pre-walk with store.walkAsync and pass { files } into pageView.
    share.pushViewSoon(p, 1);
    await until(() => cloud.requests.some(r => r.method === "PUT" && r.path.endsWith("/view")), "PUT /view", 5000);
    assert.equal(walkAsyncCalls, 1, "pushView used store.walkAsync");
    assert.equal(walkSyncCalls, 0, "pushView did not call synchronous store.walk");
    assert.ok(Array.isArray(receivedFiles) && receivedFiles.length > 0, "pre-walked files passed to pageView");
    assert.equal(stateOfCalls, 0, "viewFor did not call redundant synchronous service.stateOf before scope()");
  } finally {
    a.service.stateOf = origStateOf;
    share.close();
  }
});

test("a stale Cloud view scope refreshes its full inventory cooperatively and includes new Lines", async () => {
  const { viewFor } = require("../../modules/cloud/cloud-view.js");
  const { syncScope } = require("../../modules/cloud/sync-scope.js");
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud, { cloudScope:true }), p = a.project("StaleView");
  const files = await a.service.store.walkAsync(p, { limit:Infinity });
  const keep = syncScope(a.service, p, { files });
  a.write(p, "lines/new-line.md", activeTopic("New Line", [["2026-11-24 09:00", "Added after sync."]]));
  a.service.changedState();
  let refreshes = 0;
  const walk = a.service.store.walkAsync.bind(a.service.store);
  a.service.store.walkAsync = async (project, options) => {
    assert.equal(options.limit, Infinity);
    refreshes++;
    return walk(project, options);
  };
  const scope = (project, options) => {
    assert.ok(options?.files?.some(file => file.path === "lines/new-line.md"), "fresh inventory supplied to scope");
    return syncScope(a.service, project, options);
  };
  const view = await viewFor(a.service, p, new Map(), "", 1, scope, { keep, files });
  assert.equal(refreshes, 1);
  assert.ok(view.body.state.lines.some(line => line.slug === "new-line"));
});

test("cloudView memoizes unchanged lines with reference equality, omits tokens/detail/landed, and produces byte-identical JSON", () => {
  const { cloudView, tokensMismatch } = require("../../modules/cloud/cloud-view.js");
  const { EMPTY_TOKENS } = require("../../modules/projects/task-sync-projection.js");
  const STATION_TOKEN_RECORD = Symbol.for("penecho.stationTokenRecord");
  const project = { docsPath:"/Users/test/docs", code:"/Users/test/code", vault:{ code:[] } };

  const makeStation = (id, state, detail, evidence, tokens, record, extraOut = "files/alpha/out.png") => {
    const s = {
      id, kind:"work", state, detail, tokenEvidencePath:evidence,
      tokens, now:"/Users/test/code/run.sh", diff:{ files:1 },
      outputs:[{ path:"/Users/test/code/secret.js" }, ...(extraOut ? [{ path:extraOut }] : [])],
    };
    Object.defineProperty(s, STATION_TOKEN_RECORD, { value:record });
    return s;
  };
  const tokenRec1 = { workId:"w1", inputTokens:100, outputTokens:50, cacheReadInputTokens:0, cacheWriteInputTokens:0, requests:1, attempts:1, coverage:"full" };
  const line1 = {
    slug:"alpha", id:"alpha", status:"working", topicPath:"lines/alpha.md",
    topicAbsolutePath:"/Users/test/docs/lines/alpha.md", folder:"/Users/test/code", workdir:"/Users/test/code",
    stations:[makeStation("w1", "active", "works/alpha/work-1.md", "works/alpha/work-1.tokens.json", { ...tokenRec1 }, tokenRec1)],
  };
  const line2 = {
    slug:"beta", id:"beta", status:"done", archived:true, topicPath:"lines/beta.md",
    topicAbsolutePath:"/Users/test/docs/lines/beta.md", folder:"/Users/test/code", workdir:"/Users/test/code",
    stations:[makeStation("w2", "done", "works/beta/work-1.md", "works/beta/work-1.tokens.json", { ...tokenRec1, workId:"w2" }, { ...tokenRec1, workId:"w2" }, "")],
  };
  const line3 = {
    slug:"gamma", id:"gamma", status:"waiting", topicPath:"lines/gamma.md",
    topicAbsolutePath:"/Users/test/docs/lines/gamma.md", folder:"/Users/test/code", workdir:"/Users/test/code",
    stations:[makeStation("w3", "done", "works/gamma/work-1.md", "works/gamma/work-1.tokens.json", { ...tokenRec1, workId:"w3" }, { ...tokenRec1, workId:"w3" }, "")],
  };
  const state = {
    rev:"rev-1",
    lines:[line1, line3],
    landed:[line2],
    backlog:[],
    files:[{ path:"lines/alpha.md" }, { path:"files/alpha/out.png" }, { path:"works/alpha/work-1.md" }, { path:"lines/gamma.md" }],
    notes:[{ path:"docs/note.md" }], knowledge:[{ path:"topics/k.md" }], pictures:[], artifacts:[], latestFiles:[],
  };
  const keep = new Set(["lines/alpha.md", "files/alpha/out.png", "lines/gamma.md"]);

  const seenRaw = [];
  const tokensOf = rawLines => { seenRaw.push(rawLines); return { records:[tokenRec1], works:1 }; };

  const view1 = cloudView(state, keep, { project, tokensOf });
  const view2 = cloudView(state, keep, { project, tokensOf });

  // Byte-identical JSON output and memoized reference equality.
  assert.equal(JSON.stringify(view1), JSON.stringify(view2));
  assert.equal(view1.lines[0], view2.lines[0], "unchanged active line keeps object reference");
  assert.equal(view1.lines[1], view2.lines[1], "unchanged sibling line keeps object reference");
  assert.equal(view1.tokens, EMPTY_TOKENS, "tokens are EMPTY_TOKENS under active-tasks-v1");
  assert.equal(seenRaw.length, 0, "tokensOf is no longer invoked by cloudView");
  assert.deepEqual(view1.landed, [], "landed Tasks excluded");
  assert.deepEqual(view1.notes, [], "notes excluded");
  assert.deepEqual(view1.knowledge, [], "knowledge excluded");
  assert.equal(tokensMismatch(view1), false);
  // Scrubbing still applied properly.
  assert.equal(view1.lines[0].stations[0].detail, "");
  assert.equal(view1.lines[0].stations[0].tokenEvidencePath, null);
  assert.equal(view1.lines[0].stations[0].tokens, null);
  assert.equal(view1.lines[0].stations[0].now, "Working");
  assert.equal(view1.lines[1].stations[0].now, "");
  assert.deepEqual(view1.lines[0].stations[0].outputs, [{ kind:"file", path:"files/alpha/out.png", title:"" }]);
  assert.equal(view1.files.some(f => f.path.startsWith("works/")), false);

  // Changing keep mask (removing allowed output asset) invalidates only the affected line's memo.
  const keepWithoutOut = new Set(["lines/alpha.md", "lines/gamma.md"]);
  const view3 = cloudView(state, keepWithoutOut, { project, tokensOf });
  assert.notEqual(view3.lines[0], view1.lines[0], "line with changed asset keep-mask gets new object");
  assert.equal(view3.lines[0].stations[0].outputs, undefined);
  assert.equal(view3.lines[1], view1.lines[1], "unaffected line still reuses memoized reference");
  assert.equal(tokensMismatch(view3), false);

  // Changing roots invalidates memo.
  const view4 = cloudView(state, keep, { project:{ docsPath:"/Users/other/docs", code:"/Users/other/code", vault:{ code:[] } }, tokensOf });
  assert.notEqual(view4.lines[0], view1.lines[0], "different localRoots invalidates memo");
});

// ---------- Part 1: Single-local Cloud sync binding & sync/restore data integrity ----------

function summaryConnector(cloud, { strictTopLevel = false, enforceCommitHost = false, onDownload = null } = {}) {
  const base = fakeConnector(cloud);
  const extractKey = pathname => {
    const m = /^\/api\/v1\/device-sync\/line-projects\/([^/?]+)/.exec(pathname);
    return m ? decodeURIComponent(m[1]) : "";
  };
  return {
    ...base,
    accountFetch:async (pathname, opts = {}) => {
      if (onDownload && /\/blobs\//.test(pathname)) await onDownload(pathname, opts);
      return base.accountFetch(pathname, opts);
    },
    cloudRequest:async (pathname, opts = {}) => {
      const method = opts.method || "GET";
      const key = extractKey(pathname);
      if (strictTopLevel && (method === "POST" || method === "PUT") && opts.body && typeof opts.body === "object") {
        if ("computerId" in opts.body || "takeover" in opts.body) {
          throw Object.assign(new Error("Unknown top-level field."), { status:400, code:"bad_request" });
        }
      }
      if (enforceCommitHost && key && method === "POST" && /\/commit(?:\?|$)/.test(pathname) && opts.body) {
        const stored = cloud.projects.get(key);
        const host = stored?.summary?.syncHost;
        if (host?.computerId && opts.body.computerId && host.computerId !== opts.body.computerId && !opts.body.takeover) {
          throw Object.assign(new Error(`Sync is bound to ${host.computerName || host.computerId}.`), {
            status:409,
            code:"sync_bound_elsewhere",
            details:{ computerId:host.computerId, computerName:host.computerName || "" },
          });
        }
      }
      const res = await base.cloudRequest(pathname, opts);
      // Mirror real PenEcho Cloud: include stored `summary` on full project GET & project list when not testing commit-only enforcement.
      if (!enforceCommitHost && method === "GET") {
        if (key && res?.project) {
          const stored = cloud.projects.get(key);
          if (stored && "summary" in stored) res.project.summary = stored.summary;
        } else if (!key && Array.isArray(res?.projects)) {
          for (const item of res.projects) {
            const stored = cloud.projects.get(item.key);
            if (stored && "summary" in stored) item.summary = stored.summary;
          }
        }
      }
      return res;
    },
  };
}

function makeBoundMachine(cloud, { computerId, computerName, connectorOpts = {} } = {}) {
  const { Store } = require("../../modules/projects/store.js");
  const { createCloudShare } = require("../../modules/cloud/cloud-share.js");
  const n = ++count;
  const directory = path.join(temp, `bound-state-${n}`);
  const docsBase = path.join(temp, `bound-docs-${n}`);
  fs.mkdirSync(directory, { recursive:true });
  fs.mkdirSync(docsBase, { recursive:true });
  const store = new Store({ directory, docsBase });
  const connector = summaryConnector(cloud, connectorOpts);
  const share = createCloudShare({
    store,
    connector:() => connector,
    directory,
    computerId:() => computerId || "",
    where:() => computerName || "",
    summarize:project => ({ lines:[], notes:0, project:project.name }),
  });
  closing.push(() => share.close());
  const project = name => store.create({ name, docsPath:path.join(docsBase, name) });
  const read = (p, rel) => fs.readFileSync(path.join(p.docsPath, rel), "utf8");
  const write = (p, rel, text) => { fs.mkdirSync(path.dirname(path.join(p.docsPath, rel)), { recursive:true }); fs.writeFileSync(path.join(p.docsPath, rel), text); };
  return { store, share, connector, directory, docsBase, project, read, write };
}

test("Part 1.1: same-machine duplicate Cloud key is rejected with 409 SYNC_ALREADY_LOCAL until disconnected", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const mac = makeBoundMachine(cloud, { computerId:"mac-1", computerName:"Mac One" });
  const p1 = mac.project("Primary");
  mac.write(p1, "notes/a.md", "hello\n");
  await mac.share.setSync(p1, true);
  assert.equal(p1.cloud.sync, true);

  // Second local project pointing to the exact same Cloud key on the same computer.
  const p2 = mac.project("Duplicate");
  p2.cloud = { sync:false, key:p1.id, owner:p1.cloud.owner };
  mac.store.save();

  await assert.rejects(
    () => mac.share.setSync(p2, true),
    err => err.status === 409 && err.code === "SYNC_ALREADY_LOCAL",
  );
  // Even with takeover:true, same-machine duplicate must be rejected until disconnected first.
  await assert.rejects(
    () => mac.share.setSync(p2, true, { takeover:true }),
    err => err.status === 409 && err.code === "SYNC_ALREADY_LOCAL",
  );
  await assert.rejects(
    () => mac.share.share(p2),
    err => err.status === 409 && err.code === "SYNC_ALREADY_LOCAL",
  );

  // Keep Cloud copy alive as Cloud-origin key, disconnect p1, then p2 can sync cleanly.
  p1.cloud.key = p1.id;
  mac.store.save();
  await mac.share.setSync(p1, false);
  assert.equal(p1.cloud.sync, false);
  const enabled = await mac.share.setSync(p2, true);
  assert.equal(enabled.sync, true);
  assert.equal(p2.cloud.sync, true);
});

test("Part 1.2: cross-machine exclusive syncHost rejects second computer with 409 SYNC_BOUND_ELSEWHERE, supports takeover, auto-pauses stale host with sync_taken_over, and clears syncHost on disconnect", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const macA = makeBoundMachine(cloud, { computerId:"comp-a", computerName:"Mac A" });
  const macB = makeBoundMachine(cloud, { computerId:"comp-b", computerName:"Mac B" });
  const macC = makeBoundMachine(cloud, { computerId:"comp-c", computerName:"Mac C" });

  // 1. Computer A enables sync -> Cloud records summary.syncHost with comp-a and preserves boundAt on later syncs.
  const pA = macA.project("Studio");
  macA.write(pA, "notes/doc.md", "v1 from A\n");
  await macA.share.setSync(pA, true);
  const host1 = cloud.projects.get(pA.id).summary?.syncHost;
  assert.equal(host1?.computerId, "comp-a");
  assert.equal(host1?.computerName, "Mac A");
  assert.ok(host1?.boundAt, "boundAt recorded on initial bind");

  macA.write(pA, "notes/doc.md", "v2 from A\n");
  await macA.share.syncNow(pA);
  const host2 = cloud.projects.get(pA.id).summary?.syncHost;
  assert.equal(host2?.computerId, "comp-a");
  assert.equal(host2?.boundAt, host1.boundAt, "boundAt preserved across subsequent syncs by the same computer");

  // 2. Computer B tries copyToComputer without takeover -> 409 SYNC_BOUND_ELSEWHERE with boundTo.
  await assert.rejects(
    () => macB.share.copyToComputer(pA.id, { docsBase:macB.docsBase }),
    err => err.status === 409 && err.code === "SYNC_BOUND_ELSEWHERE"
      && err.boundTo?.computerId === "comp-a" && err.boundTo?.computerName === "Mac A",
  );

  // 3. Computer B also has a disconnected local project for the same key -> setSync(true) without takeover rejected.
  const preB = macB.project("PreExisting");
  preB.cloud = { sync:false, key:pA.id, owner:pA.cloud.owner };
  macB.store.save();
  await assert.rejects(
    () => macB.share.setSync(preB, true),
    err => err.status === 409 && err.code === "SYNC_BOUND_ELSEWHERE"
      && err.boundTo?.computerId === "comp-a" && err.boundTo?.computerName === "Mac A",
  );

  // 4. Computer B calls copyToComputer with takeover:true -> succeeds and immediately claims syncHost.
  const copied = await macB.share.copyToComputer(pA.id, { docsBase:macB.docsBase, takeover:true });
  assert.equal(copied.existed, false);
  const pB = copied.project;
  assert.equal(macB.read(pB, "notes/doc.md"), "v2 from A\n");
  const hostAfterTakeover = cloud.projects.get(pA.id).summary?.syncHost;
  assert.equal(hostAfterTakeover?.computerId, "comp-b");
  assert.equal(hostAfterTakeover?.computerName, "Mac B");
  assert.ok(hostAfterTakeover?.boundAt, "new boundAt written on takeover");

  // Asking copyToComputer again on the SAME computer B still returns existed:true.
  const again = await macB.share.copyToComputer(pA.id, { docsBase:macB.docsBase });
  assert.equal(again.existed, true);
  assert.equal(again.project.id, pB.id);

  // 5. Stale Computer A makes a local edit and syncs -> auto-disables cloud.sync, records non-brief sync_taken_over notice, does NOT overwrite Cloud.
  macA.write(pA, "notes/doc.md", "stale edit from A\n");
  const taken = await macA.share.syncNow(pA);
  assert.equal(taken.takenOver, true);
  assert.deepEqual(taken.boundTo, { computerId:"comp-b", computerName:"Mac B" });
  assert.equal(pA.cloud.sync, false, "stale computer auto-disabled cloud.sync");
  assert.equal(cloud.text(pA.id, "notes/doc.md"), "v2 from A\n", "Cloud was NOT overwritten by stale computer A");
  assert.equal(macA.read(pA, "notes/doc.md"), "stale edit from A\n", "local edits on A remain untouched");
  const notice = macA.share.noticeFor(pA);
  assert.ok(notice, "non-brief notice recorded immediately");
  assert.equal(notice.code, "sync_taken_over");
  assert.match(notice.id, /^sync_taken_over:/);
  assert.match(notice.message, /Mac B/);
  assert.deepEqual(notice.boundTo, { computerId:"comp-b", computerName:"Mac B" });

  // Verify persisted to projects.json on disk.
  const savedA = JSON.parse(fs.readFileSync(macA.store.file, "utf8")).projects.find(x => x.id === pA.id);
  assert.equal(savedA.cloud.sync, false);

  // 6. Computer B disconnects (setSync false) -> clears syncHost:null in Cloud without deleting the Cloud project.
  await macB.share.setSync(pB, false);
  assert.equal(pB.cloud.sync, false);
  assert.equal(cloud.projects.get(pA.id).summary?.syncHost, null, "disconnect cleared syncHost");
  assert.equal(cloud.text(pA.id, "notes/doc.md"), "v2 from A\n", "Cloud copy kept intact on Cloud-origin disconnect");

  // 7. Computer C can now adopt cleanly WITHOUT takeover:true!
  const adoptedC = await macC.share.copyToComputer(pA.id, { docsBase:macC.docsBase });
  assert.equal(adoptedC.existed, false);
  assert.equal(cloud.projects.get(pA.id).summary?.syncHost?.computerId, "comp-c");

  // 8. Computer B re-enables sync with setSync(pB, true, { takeover:true }) even with zero file diffs -> claims syncHost for comp-b!
  await macB.share.setSync(pB, true, { takeover:true });
  assert.equal(pB.cloud.sync, true);
  assert.equal(cloud.projects.get(pA.id).summary?.syncHost?.computerId, "comp-b");

  // Computer C's tick() auto-pauses with sync_taken_over notice cleanly.
  await macC.share.tick();
  assert.equal(adoptedC.project.cloud.sync, false);
  assert.equal(macC.share.noticeFor(adoptedC.project)?.code, "sync_taken_over");
});

test("Part 1.2b: native Cloud 409 sync_bound_elsewhere on commit auto-pauses stale host, and strict Cloud rejecting top-level computerId degrades gracefully via summary.syncHost", async () => {
  // Case A: Cloud enforces 409 sync_bound_elsewhere natively on POST /commit (does not echo summary on GET).
  const cloud1 = await fakeCloud(); closing.push(() => cloud1.close());
  const macA = makeBoundMachine(cloud1, { computerId:"comp-a", computerName:"Mac A", connectorOpts:{ enforceCommitHost:true } });
  const pA = macA.project("ServerEnforced");
  macA.write(pA, "notes/a.md", "v1\n");
  await macA.share.setSync(pA, true);
  // Another machine now owns the project in Cloud.
  cloud1.projects.get(pA.id).summary = { ...cloud1.projects.get(pA.id).summary, syncHost:{ computerId:"comp-z", computerName:"Mac Z", boundAt:new Date().toISOString() } };
  macA.write(pA, "notes/a.md", "stale edit\n");
  const res = await macA.share.syncNow(pA);
  assert.equal(res.takenOver, true);
  assert.equal(pA.cloud.sync, false);
  assert.equal(macA.share.noticeFor(pA)?.code, "sync_taken_over");
  assert.deepEqual(macA.share.noticeFor(pA)?.boundTo, { computerId:"comp-z", computerName:"Mac Z" });
  assert.equal(cloud1.text(pA.id, "notes/a.md"), "v1\n", "stale edit never committed");

  // Case B: Strict legacy Cloud rejects unknown top-level computerId/takeover with HTTP 400, while storing summary verbatim.
  const cloud2 = await fakeCloud(); closing.push(() => cloud2.close());
  const strictA = makeBoundMachine(cloud2, { computerId:"strict-a", computerName:"Strict A", connectorOpts:{ strictTopLevel:true } });
  const strictB = makeBoundMachine(cloud2, { computerId:"strict-b", computerName:"Strict B", connectorOpts:{ strictTopLevel:true } });
  const pS = strictA.project("StrictCloud");
  strictA.write(pS, "notes/s.md", "one\n");
  await strictA.share.setSync(pS, true);
  assert.equal(cloud2.projects.get(pS.id).summary?.syncHost?.computerId, "strict-a");
  await assert.rejects(
    () => strictB.share.copyToComputer(pS.id, { docsBase:strictB.docsBase }),
    err => err.status === 409 && err.code === "SYNC_BOUND_ELSEWHERE" && err.boundTo?.computerId === "strict-a",
  );
  const takenB = await strictB.share.copyToComputer(pS.id, { docsBase:strictB.docsBase, takeover:true });
  assert.equal(cloud2.projects.get(pS.id).summary?.syncHost?.computerId, "strict-b");
  await strictB.share.setSync(takenB.project, false);
  assert.equal(cloud2.projects.get(pS.id).summary?.syncHost, null);
});

test("Part 1.3: restoreTopic restores remote attachments and works/<slug>/work-2.md written into .trash/ after deletion, and checks conflicts across all files before moving any", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud), p = a.project("RestoreAll");

  // Case 1: Line had lines/plan.md + works/plan/work-1.md (NO files/plan/ at deletion time).
  a.write(p, "lines/plan.md", topic("Plan", [["2026-11-20 09:00", "Start plan."]]));
  a.write(p, "works/plan/work-1.md", "local work 1\n");
  // Case 2: Line had ONLY lines/solo.md (NEITHER works/solo/ NOR files/solo/ at deletion time).
  a.write(p, "lines/solo.md", topic("Solo", [["2026-11-20 09:00", "Solo ask."]]));
  a.write(p, "lines/keep.md", topic("Keep", [["2026-11-20 09:00", "Keep."]]));
  assert.equal((await a.call("POST", `/projects/${p.id}/cloud`, { sync:true, syncDays:"all" })).status, 200);

  // Delete both lines locally.
  await a.service.act(p, "plan", "delete", { confirm:"plan", baseHash:a.service.store.readText(p, "lines/plan.md").hash });
  const soloBeforeDelete = a.read(p, "lines/solo.md");
  await a.service.act(p, "solo", "delete", { confirm:"solo", baseHash:a.service.store.readText(p, "lines/solo.md").hash });
  const planRec = a.service.store.deleted[`${p.id}:plan`];
  const soloRec = a.service.store.deleted[`${p.id}:solo`];
  assert.ok(!planRec.parts.includes("files/plan"), "files/plan did not exist when deleted");
  assert.deepEqual(soloRec.parts, ["lines/solo.md"], "only lines/solo.md existed when deleted");

  // Before local deletion reaches Cloud, remote adds work-2.md and attachments to both deleted lines!
  cloud.edit(p.id, "topics/plan.md", topic("Plan", [["2026-11-20 09:00", "Start plan."], ["2026-11-20 10:00", "Remote update."]]));
  cloud.edit(p.id, "topics/plan/work-2.md", "remote work 2\n");
  cloud.edit(p.id, "files/plan/remote-shot.png", "PNG-BYTES");
  cloud.edit(p.id, "files/plan/nested/report.txt", "nested report\n");
  cloud.edit(p.id, "topics/solo/work-2.md", "solo remote work 2\n");
  cloud.edit(p.id, "files/solo/attach.txt", "solo attachment\n");

  // Sync pulls remote updates into .trash/ (pull-aside) and removes them from Cloud.
  await a.sync(p);
  assert.equal(fs.existsSync(path.join(p.docsPath, planRec.trash, "works/plan/work-2.md")), true);
  assert.equal(fs.existsSync(path.join(p.docsPath, planRec.trash, "files/plan/remote-shot.png")), true);
  assert.equal(fs.existsSync(path.join(p.docsPath, soloRec.trash, "works/solo/work-2.md")), true);
  assert.equal(fs.existsSync(path.join(p.docsPath, soloRec.trash, "files/solo/attach.txt")), true);

  // Conflict check: placing a colliding file at an extra pulled-aside destination must abort restoreTopic with 409 BEFORE moving anything.
  a.write(p, "files/plan/remote-shot.png", "existing blocker\n");
  assert.throws(
    () => a.service.store.restoreTopic(p, "plan"),
    err => err.status === 409 && err.code === "CONFLICT",
  );
  assert.equal(fs.existsSync(path.join(p.docsPath, "lines/plan.md")), false, "conflict aborted before moving lines/plan.md");
  assert.equal(fs.existsSync(path.join(p.docsPath, planRec.trash, "lines/plan.md")), true, "trash remains intact on conflict");
  assert.equal(a.read(p, "files/plan/remote-shot.png"), "existing blocker\n", "existing destination untouched");
  fs.rmSync(path.join(p.docsPath, "files/plan/remote-shot.png"));

  // Now restore both tasks -> EVERY file is restored, zero files lost, deleted.json not restored into docs root, trash removed.
  a.service.store.restoreTopic(p, "plan");
  a.service.store.restoreTopic(p, "solo");
  assert.match(a.read(p, "lines/plan.md"), /Remote update\./);
  assert.equal(a.read(p, "works/plan/work-1.md"), "local work 1\n");
  assert.equal(a.read(p, "works/plan/work-2.md"), "remote work 2\n");
  assert.equal(a.read(p, "files/plan/remote-shot.png"), "PNG-BYTES");
  assert.equal(a.read(p, "files/plan/nested/report.txt"), "nested report\n");
  assert.equal(a.read(p, "lines/solo.md"), soloBeforeDelete);
  assert.equal(a.read(p, "works/solo/work-2.md"), "solo remote work 2\n");
  assert.equal(a.read(p, "files/solo/attach.txt"), "solo attachment\n");
  assert.equal(fs.existsSync(path.join(p.docsPath, "deleted.json")), false, "trash metadata not leaked into docs root");
  assert.equal(fs.existsSync(path.join(p.docsPath, planRec.trash)), false, "plan trash folder cleaned up");
  assert.equal(fs.existsSync(path.join(p.docsPath, soloRec.trash)), false, "solo trash folder cleaned up");
});

test("Part 1.4: concurrent local write, create, or delete during pull or merge download keeps local file intact and does not advance agreed base", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  let onDownloadHook = null;
  const mac = makeBoundMachine(cloud, {
    computerId:"cas-mac",
    computerName:"CAS Mac",
    connectorOpts:{ onDownload:async (pathname, opts) => { if (onDownloadHook) await onDownloadHook(pathname, opts); } },
  });
  const p = mac.project("CASGuard");
  const readSyncState = () => JSON.parse(fs.readFileSync(path.join(mac.directory, "cloud-sync", `${p.id}.json`), "utf8"));

  // Seed files and sync initial agreed base.
  mac.write(p, "notes/pull-edit.md", "base line\n");
  mac.write(p, "notes/pull-del.md", "delete base\n");
  mac.write(p, "notes/merge-edit.md", "- one\n- two\n");
  mac.write(p, "notes/clash-edit.md", "origin\n");
  await mac.share.setSync(p, true);
  const basePullEdit = sha(Buffer.from("base line\n"));
  const basePullDel = sha(Buffer.from("delete base\n"));
  const baseMerge = sha(Buffer.from("- one\n- two\n"));
  const baseClash = sha(Buffer.from("origin\n"));

  // 1. Concurrent local EDIT during pull download.
  cloud.edit(p.id, "notes/pull-edit.md", "base line\nremote addition\n");
  const remotePullEditHash = sha(Buffer.from("base line\nremote addition\n"));
  onDownloadHook = pathname => {
    if (pathname.endsWith(`/blobs/${remotePullEditHash}`)) {
      mac.write(p, "notes/pull-edit.md", "base line\nlocal concurrent edit\n");
    }
  };
  let did = await mac.share.syncNow(p);
  onDownloadHook = null;
  assert.equal(mac.read(p, "notes/pull-edit.md"), "base line\nlocal concurrent edit\n", "concurrent local edit preserved during pull");
  assert.equal(did.pulled, 0);
  assert.ok(did.deferred.includes("notes/pull-edit.md"));
  assert.equal(readSyncState().base["notes/pull-edit.md"], basePullEdit, "agreed base NOT advanced to stale remote hash");
  // Next sync round merges cleanly without losing either edit.
  did = await mac.share.syncNow(p);
  assert.match(mac.read(p, "notes/pull-edit.md"), /local concurrent edit/);
  assert.match(mac.read(p, "notes/pull-edit.md"), /remote addition/);
  assert.equal(cloud.text(p.id, "notes/pull-edit.md"), mac.read(p, "notes/pull-edit.md"));

  // 2. Concurrent local CREATE during pull of a brand-new Cloud file.
  cloud.edit(p.id, "notes/fresh.md", "brand new from cloud\n");
  const remoteFreshHash = sha(Buffer.from("brand new from cloud\n"));
  onDownloadHook = pathname => {
    if (pathname.endsWith(`/blobs/${remoteFreshHash}`)) {
      mac.write(p, "notes/fresh.md", "created locally mid-download\n");
    }
  };
  did = await mac.share.syncNow(p);
  onDownloadHook = null;
  assert.equal(mac.read(p, "notes/fresh.md"), "created locally mid-download\n", "concurrent local create preserved during pull");
  assert.equal(did.pulled, 0);
  assert.ok(did.deferred.includes("notes/fresh.md"));
  assert.equal(readSyncState().base["notes/fresh.md"], undefined, "agreed base NOT seeded with remote hash on deferred create");
  // Next sync round runs local-first and preserves Cloud copy in .history/.
  await mac.share.syncNow(p);
  assert.equal(mac.read(p, "notes/fresh.md"), "created locally mid-download\n");
  assert.equal(cloud.text(p.id, "notes/fresh.md"), "created locally mid-download\n");

  // 3. Concurrent local DELETE during pull download.
  cloud.edit(p.id, "notes/pull-del.md", "remote update to deleted file\n");
  const remotePullDelHash = sha(Buffer.from("remote update to deleted file\n"));
  onDownloadHook = pathname => {
    if (pathname.endsWith(`/blobs/${remotePullDelHash}`)) {
      fs.rmSync(path.join(p.docsPath, "notes/pull-del.md"));
    }
  };
  did = await mac.share.syncNow(p);
  onDownloadHook = null;
  assert.equal(fs.existsSync(path.join(p.docsPath, "notes/pull-del.md")), false, "concurrent local delete NOT overwritten/resurrected during pull");
  assert.equal(did.pulled, 0);
  assert.ok(did.deferred.includes("notes/pull-del.md"));
  assert.equal(readSyncState().base["notes/pull-del.md"], basePullDel, "agreed base NOT advanced to stale remote hash after concurrent delete");

  // 4. Concurrent local EDIT during merge (op === "both").
  mac.write(p, "notes/merge-edit.md", "- one\n- two\n- mine-1\n");
  cloud.edit(p.id, "notes/merge-edit.md", "- one\n- two\n- theirs\n");
  const remoteMergeHash = sha(Buffer.from("- one\n- two\n- theirs\n"));
  onDownloadHook = pathname => {
    if (pathname.endsWith(`/blobs/${remoteMergeHash}`)) {
      mac.write(p, "notes/merge-edit.md", "- one\n- two\n- mine-1\n- mine-2\n");
    }
  };
  did = await mac.share.syncNow(p);
  onDownloadHook = null;
  assert.equal(mac.read(p, "notes/merge-edit.md"), "- one\n- two\n- mine-1\n- mine-2\n", "concurrent local edit preserved during merge");
  assert.equal(did.merged, 0);
  assert.ok(did.deferred.includes("notes/merge-edit.md"));
  assert.equal(readSyncState().base["notes/merge-edit.md"], baseMerge, "agreed base NOT advanced on deferred merge");
  // Next sync round merges all three additions cleanly.
  did = await mac.share.syncNow(p);
  assert.match(mac.read(p, "notes/merge-edit.md"), /- mine-1/);
  assert.match(mac.read(p, "notes/merge-edit.md"), /- mine-2/);
  assert.match(mac.read(p, "notes/merge-edit.md"), /- theirs/);
  assert.equal(cloud.text(p.id, "notes/merge-edit.md"), mac.read(p, "notes/merge-edit.md"));

  // 5. Concurrent local EDIT during local-first clash (joined === ours).
  mac.write(p, "notes/clash-edit.md", "mine v1\n");
  cloud.edit(p.id, "notes/clash-edit.md", "theirs v1\n");
  const remoteClashHash = sha(Buffer.from("theirs v1\n"));
  onDownloadHook = pathname => {
    if (pathname.endsWith(`/blobs/${remoteClashHash}`)) {
      mac.write(p, "notes/clash-edit.md", "mine v2\n");
    }
  };
  did = await mac.share.syncNow(p);
  onDownloadHook = null;
  assert.equal(mac.read(p, "notes/clash-edit.md"), "mine v2\n", "newer local edit kept intact");
  assert.equal(cloud.text(p.id, "notes/clash-edit.md"), "theirs v1\n", "stale mine v1 was NOT pushed to Cloud");
  assert.equal(readSyncState().base["notes/clash-edit.md"], baseClash, "agreed base NOT advanced on deferred local-first clash");
  await mac.share.syncNow(p);
  assert.equal(cloud.text(p.id, "notes/clash-edit.md"), "mine v2\n", "next round pushes mine v2 cleanly");
});

test("Part 1.5: renumberTheirs updates Layout-2 ../works/<slug>/work-N.md links alongside legacy Layout-1 links", () => {
  const base = "# Plan\n\n## Ask · 2026-11-20 09:00\n\nGo.\n\n## [x] Work 0 · @base\n\n[Details](../works/plan/work-0.md)\n";
  const mine = `${base}\n## [x] Work 1 · @a\n\n[Details](../works/plan/work-1.md)\n\n## [x] Work 2 · @a\n\n[Details](../works/plan/work-2.md)\n`;
  const theirs = `${base}\n## [x] Work 1 · @b\n\n[Details](../works/plan/work-1.md)\nLegacy: [Details](plan/work-1.md)\nOther: [Details](../works/other/work-1.md)\n\n## [x] Work 2 · @b\n\n[Details](../works/plan/work-2.md)\n`;
  const { text, moves } = renumberTheirs("plan", base, mine, theirs);
  assert.deepEqual([...moves], [[1, 3], [2, 4]]);
  assert.match(text, /## \[x\] Work 3 · @b\n\n\[Details\]\(\.\.\/works\/plan\/work-3\.md\)/, "Layout-2 link rewritten for Work 1 -> 3");
  assert.match(text, /Legacy: \[Details\]\(plan\/work-3\.md\)/, "Legacy Layout-1 link rewritten for Work 1 -> 3");
  assert.match(text, /Other: \[Details\]\(\.\.\/works\/other\/work-1\.md\)/, "Other slug link untouched");
  assert.match(text, /## \[x\] Work 4 · @b\n\n\[Details\]\(\.\.\/works\/plan\/work-4\.md\)/, "Layout-2 link rewritten for Work 2 -> 4");
  assert.match(text, /\[Details\]\(\.\.\/works\/plan\/work-0\.md\)/, "Base Work 0 link untouched");
});

// ---------- PE-2601 Part 3 tests ----------
test("PE-2601: empty first publish succeeds when scope selects 0 files and does not re-commit on next tick", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud, { cloudScope:true }), p = a.project("EmptyScoped");
  a.write(p, "docs/guide.md", "local only\n");
  a.write(p, "lines/done.md", topic("Done", [["2026-11-20 09:00", "Finished."]]));
  const res = await a.call("POST", `/projects/${p.id}/cloud`, { sync:true });
  assert.equal(res.status, 200, res.error || res.message);
  assert.equal(res.error || "", "", "empty first publish succeeded without transient-error fallback");
  assert.equal(a.share.activity(p).error || "", "");
  assert.deepEqual(cloud.projects.get(p.id).files, []);
  assert.equal(cloud.projects.get(p.id).summary?.syncPolicy, "active-tasks-v1");
  const commitsAfterFirst = cloud.commits || 0;
  assert.equal(commitsAfterFirst, 1);
  await a.sync(p);
  assert.equal(cloud.commits || 0, 1, "subsequent unchanged round does not re-POST rev:0 commit");
});

test("PE-2601: seeded old broad manifest reconciles exclusions out without local deletions, preserves remote edits, keeps shared pictures, and removes finished/archived/deleted Tasks", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud, { cloudScope:true }), p = a.project("Migrate");
  const shaOf = s => require("node:crypto").createHash("sha256").update(Buffer.from(s)).digest("hex");
  const sharedPic = "PNG-SHARED-BYTES";
  const docBase = "# Guide v1\n";
  const docRemote = "# Guide v2 edited on Cloud\n";
  const finishedMd = topic("Finished", [["2026-11-10 09:00", "Old done."]]);
  const archivedMd = topic("Arch", [["2026-11-09 09:00", "Archived."]]).replace("status: done", "status: closed");
  const activeAMd = `${activeTopic("Alpha", [["2026-11-20 09:00", "Alpha task."]])}\n## [x] Work 1 · @fake\n\n![shared](../files/shared/pic.png)\n`;
  const activeBMd = `${activeTopic("Beta", [["2026-11-20 09:05", "Beta task."]])}\n## [x] Work 1 · @fake\n\n![shared](../files/shared/pic.png)\n`;
  const runDetail = "---\nstep: Work 1\n---\n\n## Result\n\nVisible summary.\n\n## How it was done\n\n- Ran SECRET_RUN_LOG\n";

  a.write(p, "docs/guide.md", docBase);
  a.write(p, "docs/missing-on-disk.md", "gone soon\n");
  a.write(p, "lines/finished.md", finishedMd);
  a.write(p, "lines/arch.md", archivedMd);
  a.service.store.placeLine(p, "arch", true);
  a.write(p, "lines/alpha.md", activeAMd);
  a.write(p, "lines/beta.md", activeBMd);
  a.write(p, "works/alpha/work-1.md", runDetail);
  a.write(p, "files/shared/pic.png", sharedPic);
  a.write(p, "files/canvases/standalone.penecho.json", "{\"manifest\":{},\"assets\":[]}");

  // Seed legacy unmigrated manifest directly in Cloud + matching sync state in 071 (no syncPolicy).
  const seeded = {
    "MEMORY.md":a.read(p, "MEMORY.md"),
    "docs/guide.md":docRemote,
    "docs/missing-on-disk.md":"gone soon\n",
    "topics/finished.md":finishedMd,
    "topics/arch.md":archivedMd,
    "topics/alpha.md":activeAMd,
    "topics/beta.md":activeBMd,
    "topics/alpha/work-1.md":runDetail,
    "files/shared/pic.png":sharedPic,
    "files/canvases/standalone.penecho.json":"{\"manifest\":{},\"assets\":[]}",
  };
  const projFiles = [];
  for (const [rel, text] of Object.entries(seeded)) {
    const buf = Buffer.from(text), h = shaOf(text);
    cloud.blobs.set(h, buf);
    projFiles.push({ path:rel, sha256:h, size:buf.length });
  }
  cloud.projects.set(p.id, { key:p.id, name:p.name, files:projFiles, rev:5, updatedAt:Date.now(), summary:{ lines:[], notes:2 } });
  fs.unlinkSync(path.join(p.docsPath, "docs/missing-on-disk.md"));
  const stateDir = path.join(a.directory, "cloud-sync");
  fs.mkdirSync(stateDir, { recursive:true });
  const baseMap = Object.fromEntries(projFiles.map(f => [f.path, f.path === "docs/guide.md" ? shaOf(docBase) : f.sha256]));
  const remoteMap = Object.fromEntries(projFiles.map(f => [f.path, { sha256:f.sha256, size:f.size }]));
  fs.writeFileSync(path.join(stateDir, `${p.id}.json`), JSON.stringify({ rev:4, base:baseMap, remote:remoteMap, conflicts:[], exists:true }));
  const textDir = path.join(stateDir, p.id);
  fs.mkdirSync(textDir, { recursive:true });
  for (const [rel, h] of Object.entries(baseMap)) {
    const raw = rel === "docs/guide.md" ? docBase : seeded[rel];
    fs.writeFileSync(path.join(textDir, h), raw);
  }
  const owner = JSON.stringify([cloud.origin, "Test User"]);
  p.cloud = { sync:true, shared:false, owner };
  a.service.store.save();

  // Capture gunzipped PUT /view and POST /commit bodies.
  const commits = [], views = [];
  const origReq = a.connector.cloudRequest.bind(a.connector);
  a.connector.cloudRequest = async (pathname, opts = {}) => {
    if (opts.method === "POST" && pathname.endsWith("/commit")) commits.push(opts.body);
    if (opts.method === "PUT" && pathname.endsWith("/view")) {
      const parsed = JSON.parse(require("node:zlib").gunzipSync(opts.bytes).toString("utf8"));
      views.push(parsed);
      return { ok:true, kept:true, tag:parsed.state?.tag || parsed.delta?.tag || parsed.tag || "t" };
    }
    return origReq(pathname, opts);
  };

  // Trigger staleOnce so we also verify 409 retry from new head preserves base for unshare.
  cloud.staleOnce = true;
  const did = await a.sync(p);
  assert.equal(did.stale, false, "stale 409 automatically retried on scoped project");

  const cloudPaths = cloud.projects.get(p.id).files.map(f => f.path).sort();
  assert.deepEqual(cloudPaths, ["files/shared/pic.png", "topics/alpha.md", "topics/beta.md"]);
  assert.equal(cloud.projects.get(p.id).summary?.syncPolicy, "active-tasks-v1");
  // Local files remain completely untouched (never deleted by scope removal).
  assert.equal(a.read(p, "docs/guide.md"), docBase);
  assert.equal(a.read(p, "lines/finished.md"), finishedMd);
  assert.equal(a.read(p, "archive/lines/arch.md"), archivedMd);
  assert.equal(a.read(p, "works/alpha/work-1.md"), runDetail);
  assert.equal(a.read(p, "files/canvases/standalone.penecho.json"), "{\"manifest\":{},\"assets\":[]}");
  // Remote-only edit to docs/guide.md was preserved in .history/ before pruning.
  const histRoot = path.join(p.docsPath, ".history");
  const preservedDir = fs.readdirSync(histRoot).find(d => d.startsWith("cloud-") && fs.existsSync(path.join(histRoot, d, "docs/guide.md")));
  assert.ok(preservedDir, "remote edit to excluded docs/guide.md preserved under .history/");
  assert.equal(fs.readFileSync(path.join(histRoot, preservedDir, "docs/guide.md"), "utf8"), docRemote);
  // Fresh full view sent at policy transition (no delta) with syncPolicy and no excluded strings.
  await wait(30);
  if (!views.length) {
    a.share.pushViewSoon(p, did.rev, { forceFull:true });
    await until(() => views.length, "the full view");
  }
  assert.ok(views.length >= 1 && views[0].state, "fresh full view pushed at policy transition");
  assert.equal(views[0].syncPolicy, "active-tasks-v1");
  assert.ok(!JSON.stringify(views[0]).includes("SECRET_RUN_LOG"));
  assert.ok(!JSON.stringify(views[0]).includes("works/alpha/work-1.md"));
  assert.ok(!JSON.stringify(views[0]).includes("standalone.penecho.json"));

  // Finish Alpha (reviewed): shared picture stays because Beta still references it; Alpha leaves Cloud.
  a.write(p, "lines/alpha.md", topic("Alpha", [["2026-11-20 09:00", "Alpha task."]]));
  a.service.changed(p);
  await a.sync(p);
  assert.deepEqual(cloud.projects.get(p.id).files.map(f => f.path).sort(), ["files/shared/pic.png", "topics/beta.md"]);
  assert.ok(fs.existsSync(path.join(p.docsPath, "lines/alpha.md")), "finished Task stays on disk");

  // Archive Beta: last reference to shared picture goes; both Beta and shared picture leave Cloud.
  a.write(p, "lines/beta.md", topic("Beta", [["2026-11-20 09:05", "Beta task."]]).replace("status: done", "status: closed"));
  a.service.store.placeLine(p, "beta", true);
  a.service.changed(p);
  await a.sync(p);
  assert.deepEqual(cloud.projects.get(p.id).files, []);
  assert.ok(fs.existsSync(path.join(p.docsPath, "files/shared/pic.png")), "shared picture stays on disk");
});

test("PE-2601: projected Task round trip preserves local-only fields/logs on remote Ask edits, uploads 0 bytes on unchanged/local-only edits, and leaks zero sentinels on the wire", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud, { cloudScope:true }), p = a.project("RoundTrip");
  const fullTask = [
    "---",
    "id: RT-1",
    "status: working",
    "code map version: 42",
    "branch: feat/secret-branch",
    "code: /Users/secret/repo",
    "---",
    "",
    "# Round Trip",
    "",
    "## Brief",
    "",
    "SECRET_BRIEF_SENTINEL",
    "",
    "## Ask · 2026-11-20 09:00",
    "",
    "Build the widget.",
    "",
    "## [x] Work 1 · @fake · 1 min",
    "",
    "Widget built cleanly.",
    "",
    "[Details](../works/rt/work-1.md)",
    "",
    "### How it was done",
    "",
    "- Ran SECRET_CMD_SENTINEL",
    "",
    "```bash",
    "echo SECRET_BASH_SENTINEL",
    "```",
    "",
    "## [x] Orchestrator review · @fake",
    "",
    "SECRET_ORCH_SENTINEL",
    "",
  ].join("\n");
  a.write(p, "lines/rt.md", fullTask);
  a.write(p, "works/rt/work-1.md", "SECRET_WORK_FILE_SENTINEL\n");
  a.write(p, "docs/internal.md", "SECRET_DOC_SENTINEL\n");

  const wirePayloads = [];
  let blobUploads = 0;
  const origReq = a.connector.cloudRequest.bind(a.connector);
  a.connector.cloudRequest = async (pathname, opts = {}) => {
    if (opts.bytes) {
      if (pathname.endsWith("/view")) wirePayloads.push(require("node:zlib").gunzipSync(opts.bytes).toString("utf8"));
      else { blobUploads++; wirePayloads.push(opts.bytes.toString("utf8")); }
    } else if (opts.body !== undefined) {
      wirePayloads.push(JSON.stringify(opts.body));
    }
    if (opts.method === "PUT" && pathname.endsWith("/view")) {
      const parsed = JSON.parse(require("node:zlib").gunzipSync(opts.bytes).toString("utf8"));
      return { ok:true, kept:true, tag:parsed.state?.tag || "t1" };
    }
    return origReq(pathname, opts);
  };

  assert.equal((await a.call("POST", `/projects/${p.id}/cloud`, { sync:true, syncDays:"all" })).status, 200);
  const sentAll = wirePayloads.join("\n");
  for (const sentinel of ["SECRET_BRIEF_SENTINEL", "SECRET_CMD_SENTINEL", "SECRET_BASH_SENTINEL", "SECRET_ORCH_SENTINEL", "SECRET_WORK_FILE_SENTINEL", "SECRET_DOC_SENTINEL", "code map version", "feat/secret-branch", "/Users/secret/repo", "docs/internal.md", "works/rt/work-1.md"]) {
    assert.equal(sentAll.includes(sentinel), false, `wire payload must not contain ${sentinel}`);
  }
  const uploadsAfterFirst = blobUploads;
  assert.ok(uploadsAfterFirst >= 1);

  // Second unchanged pass uploads zero file bytes.
  await a.sync(p);
  assert.equal(blobUploads, uploadsAfterFirst, "unchanged second pass uploads 0 blobs");

  // Local-only edit (inside ## Brief) uploads zero file bytes.
  a.write(p, "lines/rt.md", fullTask.replace("SECRET_BRIEF_SENTINEL", "SECRET_BRIEF_V2"));
  await a.sync(p);
  assert.equal(blobUploads, uploadsAfterFirst, "local-only edit uploads 0 blobs");

  // Remote Ask edit + new Ask + attachment made on Cloud, merged back while preserving ALL local-only content.
  const cloudNow = cloud.text(p.id, "topics/rt.md");
  cloud.edit(p.id, "files/rt/shot.png", "PNG-NEW");
  cloud.edit(p.id, "topics/rt.md", cloudNow.replace("Build the widget.", "Build the widget with tests.") + "\n## Ask · 2026-11-20 10:00\n\nSee ![shot](../files/rt/shot.png).\n");
  await a.sync(p);
  const mergedLocal = a.read(p, "lines/rt.md");
  assert.match(mergedLocal, /Build the widget with tests\./);
  assert.match(mergedLocal, /See !\[shot\]\(\.\.\/files\/rt\/shot\.png\)\./);
  assert.match(mergedLocal, /code map version: 42/);
  assert.match(mergedLocal, /SECRET_BRIEF_V2/);
  assert.match(mergedLocal, /\[Details\]\(\.\.\/works\/rt\/work-1\.md\)/);
  assert.match(mergedLocal, /SECRET_CMD_SENTINEL/);
  assert.match(mergedLocal, /SECRET_BASH_SENTINEL/);
  assert.match(mergedLocal, /SECRET_ORCH_SENTINEL/);
  assert.equal(a.read(p, "files/rt/shot.png"), "PNG-NEW");
  // Cloud copy stays projected (no local-only sentinels pushed back) and keeps the new attachment link.
  const cloudAfter = cloud.text(p.id, "topics/rt.md");
  assert.match(cloudAfter, /\.\.\/files\/rt\/shot\.png/);
  assert.ok(!cloudAfter.includes("SECRET_BRIEF_V2") && !cloudAfter.includes("SECRET_CMD_SENTINEL") && !cloudAfter.includes("code map version"));

  // Concurrent two-device Ask edit: local adds Ask 10:30 + local-only log; Cloud adds Ask 10:15.
  a.write(p, "lines/rt.md", mergedLocal + "\n## Ask · 2026-11-20 10:30\n\nLocal follow-up.\n");
  cloud.edit(p.id, "topics/rt.md", cloudAfter + "\n## Ask · 2026-11-20 10:15\n\nRemote follow-up.\n");
  await a.sync(p);
  const bothLocal = a.read(p, "lines/rt.md");
  assert.ok(bothLocal.indexOf("Remote follow-up.") > 0 && bothLocal.indexOf("Remote follow-up.") < bothLocal.indexOf("Local follow-up."));
  assert.match(bothLocal, /SECRET_ORCH_SENTINEL/);
  assert.ok(!cloud.text(p.id, "topics/rt.md").includes("SECRET_ORCH_SENTINEL"));

  // Deleting the Task removes its Cloud copy on the next sync.
  a.service.store.deleteTopic(p, "rt", { baseHash:a.service.store.readText(p, "lines/rt.md").hash });
  a.service.changed(p);
  await a.sync(p);
  assert.deepEqual(cloud.projects.get(p.id).files.filter(f => f.path === "topics/rt.md"), []);
});

test("PE-2601: removals deferred on incomplete inventory, ownership uncertainty, host mismatch, and blob download failure; clean tick skips full walk and recovers after watcher loss", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud, { cloudScope:true, retryMs:[5], folderWatch:WATCHED }), p = a.project("Guards");
  const shaOf = s => require("node:crypto").createHash("sha256").update(Buffer.from(s)).digest("hex");
  a.write(p, "lines/keep.md", activeTopic("Keep", [["2026-11-20 09:00", "Stay."]]));
  a.write(p, "docs/secret.md", "local secret\n");
  assert.equal((await a.call("POST", `/projects/${p.id}/cloud`, { sync:true, syncDays:"all" })).status, 200);

  // Inject an old docs/secret.md entry into Cloud and sync base.
  const secretHash = shaOf("local secret\n");
  cloud.blobs.set(secretHash, Buffer.from("local secret\n"));
  cloud.projects.get(p.id).files.push({ path:"docs/secret.md", sha256:secretHash, size:13 });
  cloud.projects.get(p.id).rev++;
  const statePath = path.join(a.directory, "cloud-sync", `${p.id}.json`);
  const st = JSON.parse(fs.readFileSync(statePath, "utf8"));
  st.base["docs/secret.md"] = secretHash;
  st.remote["docs/secret.md"] = { sha256:secretHash, size:13 };
  fs.writeFileSync(statePath, JSON.stringify(st));

  // 1. Ownership uncertainty (missing project.cloud.owner): defers removal and does not auto-stamp owner.
  const savedOwner = p.cloud.owner;
  delete p.cloud.owner;
  a.service.store.save();
  await a.share.tick();
  assert.ok(cloud.projects.get(p.id).files.some(f => f.path === "docs/secret.md"), "removal deferred when owner missing");
  assert.equal(p.cloud.owner, undefined, "owner not auto-stamped while deferred");
  p.cloud.owner = savedOwner;
  a.service.store.save();

  // 2. Incomplete inventory (unreadable Task file via stat hold): defers removal.
  const origWalkAsync = a.service.store.walkAsync.bind(a.service.store);
  a.service.store.walkAsync = async (proj, opts) => {
    const list = await origWalkAsync(proj, opts);
    return [...list, { path:"lines/unreadable.md", size:10, mtime:Date.now(), skipped:"unreadable" }];
  };
  await a.sync(p);
  a.service.store.walkAsync = origWalkAsync;
  assert.ok(cloud.projects.get(p.id).files.some(f => f.path === "docs/secret.md"), "removal deferred on incomplete inventory");

  // 3. Remote-only edit whose blob is missing (404): defers unshare instead of discarding edit.
  const goneHash = shaOf("remote edited missing blob");
  cloud.projects.get(p.id).files = cloud.projects.get(p.id).files.map(f => f.path === "docs/secret.md" ? { path:"docs/secret.md", sha256:goneHash, size:26 } : f);
  cloud.projects.get(p.id).rev++;
  await a.sync(p);
  assert.ok(cloud.projects.get(p.id).files.some(f => f.path === "docs/secret.md"), "unshare deferred when remote blob cannot be downloaded");

  // Restore blob and complete removal cleanly.
  cloud.blobs.set(goneHash, Buffer.from("remote edited missing blob"));
  await a.sync(p);
  assert.equal(cloud.projects.get(p.id).files.some(f => f.path === "docs/secret.md"), false);

  // 4. Clean background tick performs zero full directory scans while still checking remote revision.
  // Re-sync once to populate inventory cache & watcher registration.
  await a.share.tick();
  // Local backup notifications can arrive between these two ticks. Reproduce
  // that ordering deterministically without depending on the OS event delay.
  a.service.folderWatch.touch(p.docsPath, [".history", ".history/cloud-save", ".history/cloud-save/docs/secret.md"]);
  let walks = 0;
  a.service.store.walkAsync = async (proj, opts) => { walks++; return origWalkAsync(proj, opts); };
  const reqBefore = cloud.requests.length;
  await a.share.tick();
  const reqAfter = cloud.requests.length;
  assert.equal(walks, 0, "clean background tick performs zero full directory scans");
  assert.ok(reqAfter > reqBefore && cloud.requests.slice(reqBefore).some(r => r.method === "GET" && r.path.includes("?since=")), "remote revision check still runs");
  a.service.store.walkAsync = origWalkAsync;

  // 5. Reconnect after Cloud outage & retry on 503 batch upload.
  a.service.store.writeText(p, "lines/keep.md", activeTopic("Keep", [["2026-11-20 09:00", "Stay v2."]]));
  a.service.changed(p, ["lines/keep.md"]);
  cloud.down = true;
  await a.share.tick();
  cloud.down = false;
  cloud.blobFail = n => (n === 1 ? 503 : 0);
  await a.share.tick();
  assert.match(cloud.text(p.id, "topics/keep.md"), /Stay v2\./);

  // 6. Legacy 426 client_upgrade_required surfaces cleanly without mutating local files.
  const origReq = a.connector.cloudRequest.bind(a.connector);
  a.connector.cloudRequest = async (pathname, opts = {}) => {
    if (opts.method === "POST" && pathname.endsWith("/commit")) {
      throw Object.assign(new Error("Upgrade PenEcho."), { status:426, code:"client_upgrade_required" });
    }
    return origReq(pathname, opts);
  };
  a.service.store.writeText(p, "lines/keep.md", activeTopic("Keep", [["2026-11-20 09:00", "Stay v3."]]));
  await assert.rejects(() => a.sync(p), err => err.status === 426 && err.code === "client_upgrade_required");
  a.connector.cloudRequest = origReq;
});

test("PE-2748: with no folder watcher (Linux), every sync lists the folder itself, so a file changed outside PenEcho goes at once and Cloud's change comes in", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud, { cloudScope:true, folderWatch:{ enabled:false } }), p = a.project("No Watcher");
  const words = text => activeTopic("Porch", [["2026-11-20 09:00", text]]);
  a.write(p, "lines/porch.md", words("Sand it."));
  assert.equal((await a.call("POST", `/projects/${p.id}/cloud`, { sync:true, syncDays:"all" })).status, 200);
  assert.equal(a.service.folderWatch.watching(p.docsPath), false);
  a.write(p, "lines/porch.md", words("Sand it twice."));
  await a.sync(p);
  assert.match(cloud.text(p.id, "topics/porch.md"), /Sand it twice\./, "a sync the person asked for");
  let walks = 0;
  const walkAsync = a.service.store.walkAsync.bind(a.service.store);
  a.service.store.walkAsync = (...args) => { walks++; return walkAsync(...args); };
  a.write(p, "lines/porch.md", words("Sand it three times."));
  await a.share.tick();
  assert.match(cloud.text(p.id, "topics/porch.md"), /Sand it three times\./, "and the round of every minute");
  a.service.store.walkAsync = walkAsync;
  assert.equal(walks, 1, "one walk a round");
  cloud.edit(p.id, "topics/porch.md", cloud.text(p.id, "topics/porch.md").replace("Sand it three times.", "Paint it."));
  await a.sync(p);
  assert.match(a.read(p, "lines/porch.md"), /Paint it\./);
});

test("PE-2601: dirty-path incremental refresh, watcher-loss recovery, legacy unprojected base merge, host mismatch takeover, and reopen", async () => {
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud, { cloudScope:true, folderWatch:WATCHED }), p = a.project("Lifecycle");
  const fullMd = [
    "---",
    "id: LC-1",
    "status: working",
    "code map version: 7",
    "---",
    "",
    "# Lifecycle",
    "",
    "## Ask · 2026-11-20 09:00",
    "",
    "Initial ask.",
    "",
    "## [x] Work 1 · @fake",
    "",
    "Done.",
    "",
    "[Details](../works/lc/work-1.md)",
    "",
  ].join("\n");
  a.write(p, "lines/lc.md", fullMd);
  assert.equal((await a.call("POST", `/projects/${p.id}/cloud`, { sync:true, syncDays:"all" })).status, 200);
  // Seed watcher & inventoryCache via one background tick, then let the initial async pushView drain.
  await a.share.tick();
  await wait(50);

  // Dirty-path incremental refresh: writing through store updates folderWatch namesSince -> store.relisted runs with 0 full walkAsync.
  let walks = 0, relists = 0;
  const origWalk = a.service.store.walkAsync.bind(a.service.store);
  const origRelist = a.service.store.relisted.bind(a.service.store);
  a.service.store.walkAsync = async (...args) => { walks++; return origWalk(...args); };
  a.service.store.relisted = (...args) => { relists++; return origRelist(...args); };
  a.service.store.writeText(p, "lines/lc.md", fullMd.replace("Initial ask.", "Updated ask."));
  await a.share.tick();
  assert.equal(walks, 0, "incremental dirty-path tick avoids full walkAsync");
  assert.ok(relists >= 1, "store.relisted handled dirty path");
  assert.match(cloud.text(p.id, "topics/lc.md"), /Updated ask\./);

  // Watcher loss: force folderWatch.watching to false and verify tick recovers via walkAsync and picks up a new external file.
  const origWatching = a.service.folderWatch.watching.bind(a.service.folderWatch);
  a.service.folderWatch.watching = () => false;
  a.write(p, "lines/after-loss.md", activeTopic("After Loss", [["2026-11-20 09:30", "Recovered."]]));
  await a.share.tick();
  assert.ok(walks >= 1, "watcher loss triggers async recovery walk");
  assert.match(cloud.text(p.id, "topics/after-loss.md"), /Recovered\./);
  a.service.folderWatch.watching = origWatching;
  a.service.store.walkAsync = origWalk;
  a.service.store.relisted = origRelist;

  // Legacy unprojected base + concurrent remote edit: merges in full space without losing local-only lines, pushes projected bytes.
  const legacyBase = fullMd.replace("Initial ask.", "Updated ask.");
  const legacyHash = sha(Buffer.from(legacyBase));
  const legacyRemote = legacyBase + "\n## Ask · 2026-11-20 10:00\n\nLegacy remote ask.\n";
  const legacyRemoteHash = sha(Buffer.from(legacyRemote));
  cloud.blobs.set(legacyRemoteHash, Buffer.from(legacyRemote));
  cloud.projects.get(p.id).files = cloud.projects.get(p.id).files.map(f => f.path === "topics/lc.md" ? { path:"topics/lc.md", sha256:legacyRemoteHash, size:Buffer.byteLength(legacyRemote) } : f);
  cloud.projects.get(p.id).rev++;
  const sp = path.join(a.directory, "cloud-sync", `${p.id}.json`);
  const sd = JSON.parse(fs.readFileSync(sp, "utf8"));
  sd.base["topics/lc.md"] = legacyHash;
  delete sd.projected["topics/lc.md"];
  delete sd.syncPolicy;
  fs.writeFileSync(sp, JSON.stringify(sd));
  fs.writeFileSync(path.join(a.directory, "cloud-sync", p.id, legacyHash), legacyBase);
  await a.sync(p);
  assert.match(a.read(p, "lines/lc.md"), /Legacy remote ask\./);
  assert.match(a.read(p, "lines/lc.md"), /\[Details\]\(\.\.\/works\/lc\/work-1\.md\)/, "local-only link kept during legacy upgrade merge");
  assert.match(a.read(p, "lines/lc.md"), /code map version: 7/);
  assert.equal(cloud.text(p.id, "topics/lc.md").includes("../works/lc/work-1.md"), false, "projected bytes pushed to Cloud");

  // Sync any status-block updates written by onChanged -> service.sync before closing, then verify reopen uploads 0 blobs.
  await a.sync(p);
  const dir = a.directory, docs = a.docsBase, pid = p.id;
  a.close();
  const reopened = await computer(cloud, { cloudScope:true, directory:dir, docsBase:docs });
  const rp = reopened.service.store.projects.find(x => x.id === pid);
  let uploads = 0;
  const origReq = reopened.connector.cloudRequest.bind(reopened.connector);
  reopened.connector.cloudRequest = async (pathname, opts = {}) => {
    if (opts.bytes && pathname.includes("/blobs")) uploads++;
    return origReq(pathname, opts);
  };
  await reopened.sync(rp);
  assert.equal(uploads, 0, "reopened project uploads 0 blobs when unchanged");
  cloud.edit(pid, "topics/lc.md", cloud.text(pid, "topics/lc.md") + "\n## Ask · 2026-11-20 11:00\n\nAfter reopen.\n");
  await reopened.sync(rp);
  assert.match(reopened.read(rp, "lines/lc.md"), /After reopen\./);
  assert.match(reopened.read(rp, "lines/lc.md"), /\[Details\]\(\.\.\/works\/lc\/work-1\.md\)/);
  assert.equal(cloud.text(pid, "topics/lc.md").includes("../works/lc/work-1.md"), false);

  // Host mismatch (another computer's syncHost) -> taken over on normal sync (no removal), takeover:true reclaims sync.
  const otherHost = { computerId:"comp-other-999", computerName:"Other Mac", boundAt:new Date().toISOString() };
  cloud.edit(pid, "docs/should-stay-on-mismatch.md", "keep me\n");
  cloud.projects.get(pid).summary = { ...(cloud.projects.get(pid).summary || {}), syncHost:otherHost };
  const origGet = reopened.connector.cloudRequest.bind(reopened.connector);
  reopened.connector.cloudRequest = async (pathname, opts = {}) => {
    const out = await origGet(pathname, opts);
    if ((!opts.method || opts.method === "GET") && (pathname.endsWith(`/${encodeURIComponent(pid)}`) || pathname.includes(`/${encodeURIComponent(pid)}?`))) {
      return { ...out, syncHost:otherHost };
    }
    return out;
  };
  const mismatch = await reopened.sync(rp);
  assert.equal(mismatch.takenOver, true, "host mismatch turns off sync without removing Cloud files");
  assert.ok(cloud.projects.get(pid).files.some(f => f.path === "docs/should-stay-on-mismatch.md"));
  reopened.connector.cloudRequest = origReq;
  const reclaimed = await reopened.call("POST", `/projects/${pid}/cloud`, { sync:true, takeover:true });
  assert.equal(reclaimed.status, 200);
  assert.equal(rp.cloud.sync, true);
});

test("PE-2608: permanent 400 invalid_request does not retry commit twice, backs off tick() and computer.round(), and defers startup freeHeld", async () => {
  const { createComputer } = require("../../modules/cloud/computer.js");
  const { Service } = require("../../modules/lines/service.js");
  const cloud = await fakeCloud(); closing.push(() => cloud.close());
  const a = await computer(cloud, { cloudScope:true, retryMs:[5] });
  const p = a.project("LimitTest");
  a.write(p, "lines/a.md", activeTopic("A", [["2026-12-18 10:00", "Check."]]));
  assert.equal((await a.call("POST", `/projects/${p.id}/cloud`, { sync:true, syncDays:"all" })).status, 200);

  // Trigger a local edit, then force Cloud POST /commit to answer 400 invalid_request (20,000-file limit).
  a.write(p, "lines/a.md", activeTopic("A2", [["2026-12-18 10:01", "Updated."]]));
  const origReq = a.connector.cloudRequest.bind(a.connector);
  let commitPosts = 0;
  a.connector.cloudRequest = async (pathname, opts = {}) => {
    if (opts.method === "POST" && /\/commit(?:\?|$)/.test(pathname)) {
      commitPosts++;
      throw Object.assign(new Error("A project in Cloud holds up to 20000 files."), { status:400, code:"invalid_request" });
    }
    return origReq(pathname, opts);
  };
  await a.share.tick();
  assert.equal(commitPosts, 1, "400 invalid_request file-limit error is not retried a second time without extra");
  await a.share.tick();
  assert.equal(commitPosts, 1, "second tick() backs off after permanent 400 refusal at same rev");
  a.connector.cloudRequest = origReq;

  // computer.round() skips syncNow while inflightStartup is active, backs off on permanent 4xx at same remote rev, and retries when rev advances.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "comp-backoff-"));
  let remoteRev = 10, syncCalls = 0, shouldFail = true;
  const inflightStartup = new Map();
  const comp = createComputer({
    directory:dir, everyMs:0, name:() => "Mac",
    service:{ agents:{ available:() => [] }, runs:new Map(), inflightStartup },
    cloudShare:{
      synced:() => [{ project:{ id:"p1" }, key:"p1", rev:9 }],
      syncNow:async () => {
        syncCalls++;
        if (shouldFail) throw Object.assign(new Error("limit"), { status:400, code:"invalid_request" });
        return { ok:true };
      },
    },
    connector:{
      status:() => ({ accountSession:{ signedIn:true } }),
      cloudRequest:async () => ({ projects:[{ key:"p1", rev:remoteRev, changed:true }] }),
    },
  });
  try {
    inflightStartup.set("p1", Promise.resolve());
    await comp.round();
    assert.equal(syncCalls, 0, "skips syncNow while inflightStartup is active");
    inflightStartup.delete("p1");
    await comp.round();
    assert.equal(syncCalls, 1, "attempts syncNow once startup preview finishes");
    await comp.round();
    assert.equal(syncCalls, 1, "backs off at same remote rev after permanent 400");
    remoteRev = 11;
    shouldFail = false;
    await comp.round();
    assert.equal(syncCalls, 2, "retries immediately when remote rev advances");
  } finally {
    comp.close();
    fs.rmSync(dir, { recursive:true, force:true });
  }

  // Reopening a server with a cloud-linked project defers freeHeld off synchronous createProjectLines().
  const savedDir = a.directory, savedDocs = a.docsBase;
  a.close();
  const origFreeHeld = Service.prototype.freeHeld;
  let syncFreeCalls = 0;
  Service.prototype.freeHeld = function (...args) { syncFreeCalls++; return origFreeHeld.apply(this, args); };
  let reopened;
  try {
    reopened = await computer(cloud, { cloudScope:true, directory:savedDir, docsBase:savedDocs });
    assert.equal(syncFreeCalls, 0, "startup defers freeHeld off synchronous createProjectLines()");
  } finally {
    Service.prototype.freeHeld = origFreeHeld;
    reopened?.close();
  }
});
