"use strict";
require("./helpers/safety.js");
// PE-1299 Work 7: a change updates what changed, not the whole project. What used to make the server walk or read the whole folder again,
// counted here so it cannot quietly come back, with a check that the change itself still shows at once:
// 1. a page's or an agent's call (http.js) no longer throws away the list of a folder its watcher watches;
// 2. a folder that comes into the project, or a file made and removed between two looks, no longer needs a walk of the whole folder;
// 3. a pass over the Lines looks at a Line's Work files again only when the watcher names one of them;
// 4. the Lines on one branch stay side by side, found without looking through every line for each line.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const { createAgents } = require("../src/server/project-lines/agents.js");
const { createFolderWatch } = require("../src/server/project-lines/folder-watch.js");
const { createProjectLines } = require("../src/server/project-lines/http.js");
const { Service } = require("../src/server/project-lines/service.js");

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "penecho-rescan-")));
const closing = [];
after(async () => { for (const close of closing.reverse()) await close(); fs.rmSync(temp, { recursive:true, force:true }); });

// A watcher that reports only what the test says, the same on every platform.
function fakeWatch() {
  const listeners = [];
  const watch = (folder, options, listener) => { listeners.push({ folder, listener }); return { close() {}, on() {} }; };
  const say = (folder, name) => { for (const l of listeners) if (l.folder === folder) l.listener("change", name); };
  return { watch, say };
}
const write = (project, rel, text) => { const file = path.join(project.docsPath, rel); fs.mkdirSync(path.dirname(file), { recursive:true }); fs.writeFileSync(file, text); };
const lineText = (title, extra = "", status = "working") => `---\nid: T-1\nstatus: ${status}\nwho: "@claude"\n${extra}---\n\n# ${title}\n\n## Ask · 2026-11-12 09:00\n\nDo it.\n\n## [ ] Work 1 · @claude\n\n[Details](../works/${title}/work-1.md)\n`;
const workText = (slug, questions = "") => `---\nline: ../../lines/${slug}.md\nstep: Work 1\nwho: "@claude"\n---\n\n# Work 1\n\n${questions}## Result\n\nDone.\n`;
let made = 0;
function newService() {
  const n = ++made, watcher = fakeWatch();
  const service = new Service({ directory:path.join(temp, `state-${n}`), agents:createAgents({ env:{ PATH:"" } }), autoWatch:false, docsBase:path.join(temp, `docs-${n}`), folderWatch:{ watch:watcher.watch, enabled:true } });
  closing.push(() => service.close());
  const project = name => service.store.create({ name, docsPath:path.join(temp, `docs-${n}`, name) });
  // Walks of the whole folder, and how often a name the watcher gave could not be dealt with by itself.
  const counts = { walks:0 }, walk = service.store.walk.bind(service.store);
  service.store.walk = (...args) => { counts.walks++; return walk(...args); };
  return { service, watcher, project, counts };
}
async function counted(run) {
  const names = ["statSync", "lstatSync", "readFileSync", "readdirSync"], counts = { all:0, read:{} }, saved = {};
  for (const name of names) {
    saved[name] = fs[name];
    counts[name] = 0;
    fs[name] = function (...args) {
      counts[name]++; counts.all++;
      if (name === "readFileSync" && typeof args[0] === "string") counts.read[path.basename(args[0])] = (counts.read[path.basename(args[0])] || 0) + 1;
      return saved[name].apply(this, args);
    };
  }
  try { await run(); } finally { Object.assign(fs, saved); }
  return counts;
}

test("a call that ran keeps the list of a watched folder, and still takes a folder nobody watches again", () => {
  const folder = path.join(temp, "routed-unit"), w = fakeWatch();
  fs.mkdirSync(folder, { recursive:true });
  let walks = 0;
  const walk = () => { walks++; return [{ path:"a.md", mtime:1, size:1 }]; };
  const watched = createFolderWatch({ watch:w.watch, enabled:true });
  const first = watched.key(folder, walk, 1000);
  assert.equal(walks, 1);
  watched.touch(folder, null, { routed:true });
  watched.touch(null, null, { routed:true });
  const again = watched.key(folder, walk, 1000);
  assert.equal(walks, 1, "a watched folder is not walked again after a call");
  assert.equal(again.key, first.key, "nothing changed, so the key is the same");
  watched.touch(folder);
  watched.key(folder, walk, 1000);
  assert.equal(walks, 2, "a change PenEcho made without naming a file still takes the list again");
  w.say(folder, "a.md");
  assert.notEqual(watched.key(folder, walk, 1000).key, first.key, "what the watcher reports still moves the key");
  const blind = createFolderWatch({ enabled:false });
  walks = 0;
  blind.key(folder, walk, 1000);
  blind.touch(folder, null, { routed:true });
  blind.key(folder, walk, 1000);
  assert.equal(walks, 2, "with no watcher the list is taken again after a call, as it was");
});

test("a new folder, or a file made and removed between two looks, is dealt with without walking the folder", () => {
  const { service, watcher, project, counts } = newService();
  const p = project("Fresh");
  write(p, "lines/one.md", lineText("one"));
  write(p, "works/one/work-1.md", workText("one"));
  write(p, "files/one/old.txt", "old");
  service.folderList(p);
  const walked = counts.walks;
  assert.ok(walked >= 1);
  fs.mkdirSync(path.join(p.docsPath, "files/one/made/inner"), { recursive:true });
  fs.writeFileSync(path.join(p.docsPath, "files/one/made/a.txt"), "a");
  fs.writeFileSync(path.join(p.docsPath, "files/one/made/inner/b.txt"), "b");
  watcher.say(p.docsPath, "files/one/made");
  const listed = service.folderList(p).map(f => f.path);
  assert.ok(listed.includes("files/one/made/a.txt") && listed.includes("files/one/made/inner/b.txt"), "every file of the new folder is listed");
  assert.equal(counts.walks, walked, "a new folder is no reason to walk");
  watcher.say(p.docsPath, "files/one/never-there.txt");
  watcher.say(p.docsPath, "works/one/gone.tmp");
  assert.ok(service.folderList(p).some(f => f.path === "files/one/old.txt"));
  assert.equal(counts.walks, walked, "a name that was never listed and is not there changes nothing");
  fs.rmSync(path.join(p.docsPath, "files/one/made/a.txt"));
  watcher.say(p.docsPath, "files/one/made/a.txt");
  assert.ok(!service.folderList(p).some(f => f.path === "files/one/made/a.txt"), "a file taken away leaves the list");
  assert.equal(counts.walks, walked);
  // A folder the list already has is only reported when it moved, which is a reason to walk.
  watcher.say(p.docsPath, "files/one/made");
  service.folderList(p);
  assert.equal(counts.walks, walked + 1, "a folder already listed that the watcher names is walked, to be sure");
});

test("a pass over the Lines reads a Line's Work files again only when the watcher names one of them", async () => {
  const { service, watcher, project } = newService();
  const p = project("Asks");
  const slugs = ["one", "two", "three"];
  for (const slug of slugs) {
    write(p, `lines/${slug}.md`, lineText(slug));
    write(p, `works/${slug}/work-1.md`, workText(slug));
  }
  const pass = () => service.store.syncGenerated(p, "main", service.folderList(p));
  pass();
  const quiet = await counted(() => pass());
  const quiet2 = await counted(() => pass());
  assert.ok(!quiet2.read["work-1.md"] && !quiet.read["work-1.md"], "no Work file is read while the watcher says nothing");
  // Only each Line's own file is looked at once more (its lstat); the Work files are not.
  assert.ok(quiet2.lstatSync <= slugs.length + 4, `a quiet pass looked at ${quiet2.lstatSync} files`);
  const facts = service.store.detailQuestions(p, service.store.scan(p, service.folderList(p), { trust:true }).topics.find(t => t.slug === "two"));
  assert.equal(facts.open, false);
  // A question ticked or added in a Work file by hand, which the watcher names, shows at once.
  write(p, "works/two/work-1.md", workText("two", "## Questions for you\n\n**Ship it?** (@claude)\n\n- [ ] Yes\n- [ ] No\n\n"));
  watcher.say(p.docsPath, "works/two/work-1.md");
  const scan = pass();
  assert.equal(scan.detailFacts.get("two").open, true, "the question the watcher named is seen by the next pass");
  assert.equal(scan.detailFacts.get("one").open, false);
  assert.match(fs.readFileSync(path.join(p.docsPath, "README.md"), "utf8"), /Needs you/, "the README index says so");
  // The Line's own file named: the Line is looked at again too.
  write(p, "works/two/work-1.md", workText("two"));
  watcher.say(p.docsPath, "works/two/work-1.md");
  assert.equal(pass().detailFacts.get("two").open, false, "the question is gone when the file says so");
  // A folder renamed away takes the Works with it: the Line is read again, whatever file the watcher named.
  watcher.say(p.docsPath, "works/two");
  assert.ok(pass().detailFacts.get("two"));
});

test("without a watcher every pass looks at the Work files, as before", async () => {
  const n = ++made;
  const service = new Service({ directory:path.join(temp, `state-${n}`), agents:createAgents({ env:{ PATH:"" } }), autoWatch:false, docsBase:path.join(temp, `docs-${n}`), folderWatch:{ enabled:false } });
  closing.push(() => service.close());
  const p = service.store.create({ name:"Blind", docsPath:path.join(temp, `docs-${n}`, "Blind") });
  write(p, "lines/one.md", lineText("one"));
  write(p, "works/one/work-1.md", workText("one"));
  service.store.syncGenerated(p, "main", service.folderList(p));
  write(p, "works/one/work-1.md", workText("one", "## Questions for you\n\n**Ship it?** (@claude)\n\n- [ ] Yes\n\n"));
  const scan = service.store.syncGenerated(p, "main", service.folderList(p));
  assert.equal(scan.detailFacts.get("one").open, true, "no watcher said anything and the change is seen");
});

test("lines on one branch stay side by side, in the order the first of them has", () => {
  const { service, project } = newService();
  const p = project("Branches");
  const front = (slug, branch, at) => `---\nid: T-${slug}\nstatus: working\nwho: "@claude"\nbranch: ${branch}\ncreated: ${at}\n---\n\n# ${slug}\n\n## Ask · ${at}\n\nDo it.\n\n## [ ] Work 1 · @claude\n`;
  write(p, "lines/a1.md", front("a1", "feat-a", "2026-11-12 09:00"));
  write(p, "lines/b1.md", front("b1", "feat-b", "2026-11-12 09:01"));
  write(p, "lines/a2.md", front("a2", "feat-a", "2026-11-12 09:02"));
  write(p, "lines/c1.md", `---\nid: T-c1\nstatus: working\nwho: "@claude"\ncreated: 2026-11-12 09:03\n---\n\n# c1\n\n## Ask · 2026-11-12 09:03\n\nDo it.\n\n## [ ] Work 1 · @claude\n`);
  write(p, "lines/b2.md", front("b2", "feat-b", "2026-11-12 09:04"));
  const slugs = service.stateOf(p).lines.map(l => l.slug);
  const branchOf = slug => (slug.startsWith("a") ? "a" : slug.startsWith("b") ? "b" : "c");
  const order = slugs.map(branchOf);
  for (const branch of ["a", "b"]) {
    const at = order.map((b, i) => (b === branch ? i : -1)).filter(i => i >= 0);
    assert.equal(at[at.length - 1] - at[0], at.length - 1, `the lines of branch ${branch} are together in ${slugs.join(", ")}`);
  }
  assert.equal(new Set(slugs).size, 5, "every line appears once");
});

test("a page action on one Line keeps the folder's list, and any other call still makes the next look fresh", async () => {
  const watcher = fakeWatch(), directory = path.join(temp, "http-state"), docsBase = path.join(temp, "http-docs");
  fs.mkdirSync(directory, { recursive:true });
  const lines = createProjectLines({ directory, agents:createAgents({ env:{ PATH:"" } }), serviceOptions:{ autoWatch:false, docsBase, folderWatch:{ watch:watcher.watch, enabled:true } },
    authorizeRead:() => null, authorizeWrite:() => null, isThisComputer:() => true,
    readJson:req => new Promise((resolve, reject) => { let text = ""; req.on("data", d => { text += d; }).on("end", () => { try { resolve(text ? JSON.parse(text) : {}); } catch (error) { reject(error); } }); }),
    send:(res, code, data) => { res.writeHead(code, { "content-type":"application/json" }); res.end(JSON.stringify(data)); } });
  const server = http.createServer(async (req, res) => { if (!await lines.handle(req, res, new URL(req.url, "http://x"))) { res.writeHead(404); res.end(); } });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  closing.push(() => { server.close(); lines.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api/lines`;
  const call = async (method, route, body) => {
    const res = await fetch(`${base}${route}`, { method, headers:body !== undefined ? { "content-type":"application/json" } : {}, ...(body !== undefined ? { body:JSON.stringify(body) } : {}) });
    return { status:res.status, body:await res.json().catch(() => ({})) };
  };
  const { service } = lines;
  let walks = 0;
  const walk = service.store.walk.bind(service.store);
  service.store.walk = (...args) => { walks++; return walk(...args); };
  const p = service.store.create({ name:"Clicks", docsPath:path.join(docsBase, "Clicks") });
  write(p, "lines/one.md", lineText("one"));
  write(p, "works/one/work-1.md", workText("one"));
  assert.equal((await call("GET", `/projects/${p.id}/state`)).status, 200);
  walks = 0;
  const pinned = await call("POST", `/projects/${p.id}/topics/one/pin`, { pinned:true });
  assert.equal(pinned.status, 200, JSON.stringify(pinned.body));
  const state = await call("GET", `/projects/${p.id}/state`);
  assert.equal(walks, 0, "a click on a Line walked no folder");
  assert.equal(state.body.lines.find(l => l.slug === "one").pinned, true, "and its change shows at once");
  assert.match(fs.readFileSync(path.join(p.docsPath, "lines/one.md"), "utf8"), /pinned: yes/);
  // Linking a code folder writes only what the store names: the form's Save walked a big folder three times before.
  const code = path.join(temp, "http-code");
  fs.mkdirSync(code, { recursive:true });
  const linked = await call("PATCH", `/projects/${p.id}`, { addCodePath:code });
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  const withCode = await call("GET", `/projects/${p.id}/state`);
  assert.equal(walks, 0, "saving a code folder walked no folder");
  assert.ok(JSON.stringify(withCode.body.project).includes("http-code"), "and the folder shows at once");
  assert.ok(withCode.body.lines.some(l => l.slug === "one"), "with the lines still there");
  assert.equal((await call("PATCH", `/projects/${p.id}`, { removeCodePath:code })).status, 200);
  await call("GET", `/projects/${p.id}/state`);
  assert.equal(walks, 0, "nor did taking it away");
  assert.equal((await call("PATCH", `/projects/${p.id}`, {})).status, 200);
  await call("GET", `/projects/${p.id}/state`);
  assert.ok(walks >= 1, "a call that may write files without naming them makes the next look fresh");
  // A file such a call wrote straight into the folder is in the next look, as before.
  write(p, "files/made-by-a-call.txt", "x");
  assert.equal((await call("PATCH", `/projects/${p.id}`, {})).status, 200);
  assert.ok(JSON.stringify((await call("GET", `/projects/${p.id}/state`)).body).includes("files/made-by-a-call.txt"));
});
