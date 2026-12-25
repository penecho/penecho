require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const { setImmediate:tick, setTimeout:wait } = require("node:timers/promises");
const { createProjectLines } = require("../../modules/lines/http.js");
const { createAgents } = require("../../modules/agents/agents.js");

async function fixture(t, { held = false, count = 1, large = false, folderWatch = { enabled:false } } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cli-http-"));
  const api = createProjectLines({
    directory:path.join(root, "state"), holdFolders:held, agents:createAgents({ env:{ PATH:"" } }),
    serviceOptions:{ autoWatch:false, docsBase:root, folderWatch },
    authorizeRead:() => null, authorizeWrite:() => null,
    send(res, status, data) { res.writeHead(status, { "content-type":"application/json" }); res.end(JSON.stringify(data)); },
  });
  const { service } = api, { store } = service;
  const projects = Array.from({ length:count }, (_, i) => store.create({ name:"Example " + i, docsPath:path.join(root, "project-" + i) }));
  const [p] = projects;
  const server = http.createServer((req, res) => {
    if (req.url === "/") return res.end("<!doctype html>");
    return api.handle(req, res, new URL(req.url, "http://localhost"));
  });
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await api.close();
    fs.rmSync(root, { recursive:true, force:true });
  });
  if (large) {
    const dir = path.join(p.docsPath, "files/example/sub");
    fs.mkdirSync(dir, { recursive:true });
    for (let i = 0; i < 2610; i++) fs.writeFileSync(path.join(dir, i + ".txt"), "data");
    fs.writeFileSync(path.join(dir, "../report.html"), "report");
  }
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  async function get(route, status = 200) {
    const url = route.startsWith("/") ? route : "/api/lines/projects/" + p.id + "/" + route;
    const res = await fetch("http://127.0.0.1:" + server.address().port + url);
    const data = url === "/" ? await res.text() : await res.json();
    assert.equal(res.status, status, data.error);
    return data;
  }
  return { api, service, store, projects, p, get, origin:"http://127.0.0.1:" + server.address().port };
}

test("static-and-state-stay-fast-under-background-stats", async t => {
  // Three servers, each asked for its first statistics: ones that hold the others up do so on every server, a busy computer does not.
  const rounds = [];
  for (let round = 0; round < 3; round++) {
    const { get, projects, service } = await fixture(t, { count:5 });
    for (const p of projects) await service.createTopic(p, { text:"Sample task", start:false });
    await get("state?for=light");
    await Promise.all([get("/"), get("/"), get("/"), get("/")]);
    const background = Promise.all([get("home-statistics"), get("/api/lines/orchestrator/index")]);
    const start = performance.now();
    await Promise.all([get("/"), get("state?for=light")]);
    rounds.push(performance.now() - start);
    await background;
  }
  t.diagnostic("concurrent static and state " + rounds);
  assert.ok(Math.min(...rounds) < 100, rounds + "ms");
});

test("cold-shelf-fast-and-coalesced", async t => {
  const { get, service, store, p } = await fixture(t, { large:true });
  const { shelfRev } = await get("state?for=light");
  // Prevent the 25ms state warmup timer from warming the shelf before we measure the cold click.
  clearTimeout(service.shelfTimers.get(p.id));
  service.shelfTimers.delete(p.id);
  assert.ok(service.states.get(p.id).everyday);
  assert.equal((await get("telemetry")).shelfRev, shelfRev);
  clearTimeout(service.shelfTimers.get(p.id));
  service.shelfTimers.delete(p.id);
  const walk = t.mock.method(store, "walkShelfFilesAsync");
  const refresh = t.mock.method(service.readers.shelf, "refreshShelfAsync");
  const start = performance.now();
  const pages = await Promise.all(Array.from({ length:3 }, () => get("shelf?limit=120")));
  const elapsed = performance.now() - start;
  t.diagnostic("cold " + elapsed);
  assert.ok(elapsed < 300, elapsed + "ms");
  assert.equal(walk.mock.callCount(), 1);
  assert.equal(refresh.mock.callCount(), 1);
  for (const page of pages) {
    assert.ok(page.items.length && page.warming);
    assert.equal(page.shelfRev, shelfRev);
  }
  await service.inflightShelfRefresh.get(p.id);
  assert.equal(service.shelfIndex.getMeta(p.id).complete, 1);
  assert.equal((await get("state?for=light")).shelfRev, shelfRev);
  assert.equal((await get("telemetry")).shelfRev, shelfRev);
  const warm = performance.now();
  assert.equal((await get("shelf")).shelfRev, shelfRev);
  const cached = performance.now() - warm;
  t.diagnostic("cached " + cached);
  assert.ok(cached < 100);
});

test("shelfRev-ignores-other-projects-and-statusAt", async t => {
  const { get, service, store, p, projects } = await fixture(t, { large:true, count:2 });
  const { slug } = await service.createTopic(p, { text:"Initial prose", start:false });
  const before = await get("shelf?usage=review");
  assert.ok(!before.warming);
  store.besideChanged(projects[1], "files/example/sub/b.png");
  store.writeBytes(projects[1], "files/example/sub/b.png", Buffer.from("b"));
  const line = "lines/" + slug + ".md";
  store.writeText(p, line, store.readText(p, line).text.replaceAll("Initial prose", "Changed prose"));
  assert.equal((await get("state?for=light")).shelfRev, before.shelfRev);
  let rev = before.shelfRev;
  for (const name of ["files/example/sub/added-nested.png", "files/example/report.html"]) {
    fs.writeFileSync(path.join(p.docsPath, name), "external edit");
    service.folderWatch.touch(p.docsPath, [name]);
    const page = await get("shelf?stack=0&q=" + path.basename(name));
    assert.notEqual(page.shelfRev, rev);
    assert.ok(page.items.some(it => it.path === name && it.size === 13));
    rev = page.shelfRev;
    assert.equal((await get("telemetry")).shelfRev, rev);
  }
});

test("holdFolders-keeps-shelfIndex-closed", async t => {
  const { api, service, get, store } = await fixture(t, { held:true });
  const walk = t.mock.method(store, "walkAsync");
  assert.equal((await get("/api/lines/projects")).held, true);
  assert.equal((await get("shelf", 423)).code, "FOLDERS_HELD");
  assert.equal(walk.mock.callCount(), 0);
  assert.equal(service.shelfIndex.isOpen(), false);
  await api.openFolders();
  await get("shelf");
  assert.ok(walk.mock.callCount());
});

test("watchTrunk-non-blocking-when-refs-unchanged", async t => {
  const { p, get, service } = await fixture(t);
  p.codePaths = [p.docsPath];
  await get("state?for=light");
  service.trunkLooks.get(service.gitId(p)).at = 0;
  const slow = t.mock.method(service, "refreshTrunk", async () => { await wait(180); return "main"; });
  const start = performance.now();
  await Promise.all([get("state?for=light"), get("state?for=light")]);
  assert.ok(performance.now() - start < 100);
  assert.equal(slow.mock.callCount(), 1);
});

test("projectListAsync-yields", async t => {
  const { projects, get, service } = await fixture(t, { count:12 });
  const missing = projects.at(-1);
  fs.rmSync(missing.docsPath, { recursive:true });
  await get("/");
  let last = performance.now(), lag = 0, done = false;
  const probe = (async () => { while (!done) { await tick(); const now = performance.now(); lag = Math.max(lag, now - last); last = now; } })();
  const list = await get("/api/lines/projects").finally(() => { done = true; });
  await probe;
  t.diagnostic("project list lag " + lag);
  assert.ok(lag < 25, lag + "ms");
  assert.ok(list.projects.find(row => row.id === missing.id)?.missing);
  await assert.rejects(service.cachedStateAsync(missing), { code:"FOLDER_MISSING" });
  await get("/api/lines/projects/" + missing.id + "/shelf", 410);
});

test("a write during refresh wins and usage filters join the trailing build", async t => {
  const { service, p, store, get } = await fixture(t, { large:true });
  const original = service.wholeOfAsync.bind(service);
  const paused = Promise.withResolvers(), resume = Promise.withResolvers();
  let builds = 0;
  t.mock.method(service, "wholeOfAsync", async (...args) => {
    const state = await original(...args);
    if (++builds === 1) { paused.resolve(); await resume.promise; }
    return state;
  });
  const initial = await get("shelf");
  assert.ok(initial.warming);
  await paused.promise;
  const name = "files/example/sub/during.png";
  const patch = t.mock.method(service.shelfIndex, "patchItems");
  try {
    store.writeBytes(p, name, Buffer.from("new"));
    const updated = await get("shelf?q=during.png");
    assert.equal(updated.items[0]?.path, name);
    assert.notEqual(initial.shelfRev, updated.shelfRev);
    assert.equal(patch.mock.callCount(), 1);
  } finally { resume.resolve(); }
  for (const page of await Promise.all(["filter=unused", "usage=review"].map(filter => get("shelf?q=during.png&" + filter)))) {
    assert.ok(!page.warming);
    assert.equal(page.items[0]?.path, name);
    assert.equal(page.shelfRev, service.shelfRevOf(p));
  }
  assert.equal(builds, 2);
  assert.equal(service.shelfIndex.getMeta(p.id).complete, 1);
});

test("cold state readers share a build and never hide a concurrent write", async t => {
  const { service, p, store } = await fixture(t);
  const make = service.makeStateAsync.bind(service);
  let builds = 0;
  t.mock.method(service, "makeStateAsync", async (...args) => {
    const result = await make(...args);
    if (++builds === 1) store.writeBytes(p, "files/example/new.txt", Buffer.from("new"));
    return result;
  });
  const states = await Promise.all(Array.from({ length:3 }, () => service.cachedStateAsync(p)));
  assert.equal(builds, 2);
  assert.ok(states.every(entry => entry === states[0] && entry.state.files.some(f => f.path === "files/example/new.txt")));
});

test("statistics and related project routes use the shared async state", async t => {
  const { get, service, p } = await fixture(t);
  const { slug } = await service.createTopic(p, { text:"Route coverage", start:false });
  const batch = t.mock.method(service.homeMetricsDb, "makeBatchLabelLookup");
  const version = t.mock.method(service.homeMetricsDb, "feedbackLabelsVersion");
  const read = t.mock.method(service, "cachedStateAsync");
  await get("statistics");
  assert.ok(batch.mock.calls.some(call => call.arguments[0] === p.id));
  assert.ok(version.mock.calls.some(call => call.arguments[0] === p.id));
  for (const route of ["orchestrator/stats", "orchestrator/agents", "autopilot-summary", "lines/" + slug + "/lifecycle", "find?q=Route"]) {
    const before = read.mock.callCount();
    await get(route);
    assert.ok(read.mock.callCount() > before, route);
  }
  await get("orchestrator/index");
});

test("state warmup persists a complete shelf and stops on close", async t => {
  const { get, service, store, p, api } = await fixture(t);
  store.writeBytes(p, "files/example/report.html", Buffer.from("first"));
  const { shelfRev } = await get("state?for=light");
  assert.ok(service.shelfTimers.has(p.id));
  await wait(170);
  await service.inflightShelfRefresh.get(p.id);
  assert.equal(service.shelfIndex.getMeta(p.id)?.complete, 1);
  service.shelfIndex.close();
  const page = await get("shelf");
  assert.equal(page.shelfRev, shelfRev);
  assert.equal(page.items[0].path, "files/example/report.html");
  await api.close();
  assert.equal(service.shelfTimers.size, 0);
  assert.equal(service.shelfIndex.isOpen(), false);
});

test("delayed nested watcher echoes preserve poll revision but a later replacement advances it", async t => {
  let notify;
  const { get, store, p } = await fixture(t, { large:true, folderWatch:{ enabled:true,
    watch(folder, opts, cb) { notify = cb; return { close() {} }; } } });
  const initial = await get("state?for=light");
  const rel = "files/example/sub/added.png";
  store.writeBytes(p, rel, Buffer.from("first"));
  const after = await get("state?for=light&base=" + encodeURIComponent(initial.tag));
  assert.notEqual(after.shelfRev, initial.shelfRev);
  notify("rename", rel);
  assert.equal((await get("telemetry")).shelfRev, after.shelfRev);
  fs.writeFileSync(path.join(p.docsPath, rel), "replacement");
  notify("change", rel);
  assert.notEqual((await get("telemetry")).shelfRev, after.shelfRev);
  assert.equal((await get("shelf?q=added.png")).items[0].size, 11);
});

test("complete identical shelf pages share the stack query until a write", async t => {
  const { get, service, p, store } = await fixture(t);
  store.writeBytes(p, "files/example/one.png", Buffer.from("1"));
  await get("shelf?usage=review");
  const sql = t.mock.method(service.shelfIndex, "queryShelf");
  await Promise.all(Array.from({ length:12 }, () => get("shelf")));
  assert.equal(sql.mock.callCount(), 1);
  assert.equal((await get("shelf?q=missing")).items.length, 0);
  store.writeBytes(p, "files/example/missing.txt", Buffer.from("2"));
  assert.equal((await get("shelf?q=missing")).items.length, 1);
});

test("light snapshot bytes are shared across encodings after revalidation", async t => {
  const { origin, service, p, store, get } = await fixture(t);
  const state = await service.stateForAsync(p, "light");
  let serialized = 0;
  state.testPayload = { toJSON() { serialized++; return "z".repeat(4_000_000); } };
  const read = async encoding => {
    const res = await fetch(origin + "/api/lines/projects/" + p.id + "/state?for=light", { headers:{ "Accept-Encoding":encoding } });
    assert.equal(res.headers.get("content-encoding"), encoding === "gzip" ? "gzip" : null);
    return res.json();
  };
  const pages = await Promise.all(["gzip", "identity", "gzip", "gzip;q=0"].map(read));
  assert.equal(pages[0].testPayload?.length, 4_000_000);
  for (const page of pages) assert.deepEqual(page, pages[0]);
  assert.equal(serialized, 1);
  assert.ok((await get("state?for=light&rev=" + encodeURIComponent(pages[0].rev))).same);
  assert.ok((await get("state?for=light&base=" + encodeURIComponent(pages[0].tag))).same);
  store.writeBytes(p, "files/new.png", Buffer.from("changed"));
  const after = await read("identity");
  assert.notEqual(after.shelfRev, pages[0].shelfRev);
  assert.ok(after.files.some(f => f.path === "files/new.png"));
});

test("everyday shelf reuses existing classifications and retains nested, archived and artifact cards", async t => {
  const { get, store, service, p } = await fixture(t);
  const { slug } = await service.createTopic(p, { text:"[Design](https://claude.ai/artifact/abc123456)", start:false });
  for (const dir of ["files/example/sub", "archive/lines", "archive/files/old/sub"]) fs.mkdirSync(path.join(p.docsPath, dir), { recursive:true });
  fs.writeFileSync(path.join(p.docsPath, "archive/lines/old.md"), store.readText(p, "lines/" + slug + ".md").text.replaceAll(slug, "old"));
  for (const rel of ["files/example/sub/nested.txt", "archive/files/old/sub/previous.txt"]) fs.writeFileSync(path.join(p.docsPath, rel), "ok");
  for (let i = 0; i < 2050; i++) fs.writeFileSync(path.join(p.docsPath, "files/example", i + ".txt"), "x");
  service.changed(p);
  await get("state?for=light");
  const build = t.mock.method(service, "makeStateAsync");
  const walk = t.mock.method(store, "walkAsync");
  const first = await get("shelf?stack=0");
  const artifacts = await get("shelf?kind=artifact");
  assert.ok(artifacts.items.some(it => it.path.endsWith("abc123456")));
  assert.equal((await get("shelf?q=previous.txt")).items[0]?.path, "files/old/sub/previous.txt");
  assert.equal((await get("shelf?q=nested.txt")).items.length, 1);
  await service.inflightShelfRefresh.get(p.id);
  assert.equal(first.total, (await get("shelf?stack=0")).total);
  const targeted = walk.mock.calls.find(c => c.arguments[1]?.shelfOnly);
  assert.deepEqual([...targeted.arguments[1].roots].sort(), ["archive/files/old/sub", "files/example/sub"]);
  assert.ok(build.mock.calls.filter(c => c.arguments[2]?.pending).every(c => c.arguments[1].length < 100));
});

test("large-project state warmup prepares a provisional page before full reference enrichment", async t => {
  const { service, p, get } = await fixture(t, { large:true });
  const refresh = service.readers.shelf.refreshShelfAsync.bind(service.readers.shelf);
  let first;
  t.mock.method(service.readers.shelf, "refreshShelfAsync", (...args) => {
    first ??= { complete:service.shelfIndex.getMeta(p.id)?.complete };
    return refresh(...args);
  });
  await get("state?for=light");
  for (let n=0; n<80 && !first; n++) await wait(10);
  assert.equal(first?.complete, 0);
  await service.inflightShelfRefresh.get(p.id);
  assert.equal(service.shelfIndex.getMeta(p.id).complete, 1);
});

test("a default Files tab reuses the warmup projection despite explicit query defaults", async t => {
  const { service, p, store, get } = await fixture(t);
  store.writeBytes(p, "files/example/item.txt", Buffer.from("x"));
  await get("shelf?usage=review");
  const query = t.mock.method(service.shelfIndex, "queryShelf");
  const warmed = await service.shelfView(p, { limit:120 });
  const page = await get("shelf?kind=all&who=all&size=&fav=0&usage=&group=&q=&by=time&stack=1&offset=0&limit=120");
  assert.deepEqual(page, JSON.parse(JSON.stringify(warmed)));
  assert.equal(query.mock.callCount(), 1);
});

test("continuous writes bound state retries and leave the next read fresh", async t => {
  const { service, store, p } = await fixture(t);
  const make = service.makeStateAsync.bind(service);
  let builds = 0;
  t.mock.method(service, "makeStateAsync", async (...args) => {
    const made = await make(...args);
    if (++builds <= 4) store.writeBytes(p, "files/status.txt", Buffer.alloc(builds));
    return made;
  });
  await service.cachedStateAsync(p);
  assert.equal(builds, 2);
  service.makeStateAsync.mock.restore();
  const next = await service.cachedStateAsync(p);
  assert.equal(next.state.files.find(f => f.path === "files/status.txt").size, 2);
});

test("unrelated Work writes do not restart provisional or complete shelf builds", async t => {
  const { service, store, p } = await fixture(t, { large:true });
  await service.cachedStateAsync(p);
  for (const [owner, method] of [[service.readers.shelf, "provisionalShelf"], [service, "wholeOfAsync"]]) {
    const original = owner[method].bind(owner);
    t.mock.method(owner, method, async (...args) => {
      const result = await original(...args);
      const n = owner[method].mock.callCount();
      if (n < 4) store.writeBytes(p, "works/example/progress.md", Buffer.alloc(n + 1));
      return result;
    });
  }
  assert.ok((await service.shelfView(p)).warming);
  const complete = await service.shelfView(p, { filter:"unused" });
  assert.ok(!complete.warming);
  assert.equal(service.readers.shelf.provisionalShelf.mock.callCount(), 1);
  assert.equal(service.wholeOfAsync.mock.callCount(), 1);
});

test("continuous shelf writes return warming after one retry and converge on a trailing refresh", async t => {
  const { service, store, p } = await fixture(t, { large:true });
  const whole = service.wholeOfAsync.bind(service);
  await service.shelfView(p, { usage:"review" });
  store.writeBytes(p, "files/example/sub/latest.txt", Buffer.alloc(0));
  let builds = 0;
  t.mock.method(service, "wholeOfAsync", async (...args) => {
    const value = await whole(...args);
    if (++builds <= 2) {
      store.writeBytes(p, "files/example/sub/latest.txt", Buffer.alloc(builds));
      const patched = await service.shelfView(p, { q:"latest.txt" });
      assert.equal(patched.items[0].size, builds);
    }
    return value;
  });
  const page = await service.shelfView(p, { usage:"review" });
  assert.equal(builds, 2);
  assert.ok(page.warming);
  assert.equal(service.shelfIndex.getMeta(p.id).complete, 0);
  assert.equal(service.shelfIndex.queryShelf(p.id, { q:"latest.txt" }).items[0].size, 2);
  await tick();
  await service.inflightShelfRefresh.get(p.id);
  assert.equal(builds, 3);
  assert.equal(service.shelfIndex.getMeta(p.id).complete, 1);
  assert.equal((await service.shelfView(p, { q:"latest.txt" })).items[0].size, 2);
});

test("an unreadable project leaves the other sidebar rows available and cancellation propagates", async t => {
  const { service, projects, get } = await fixture(t, { count:2 });
  const [bad, good] = projects, folder = service.folderKeyAsync.bind(service);
  let error;
  t.mock.method(service, "folderKeyAsync", async (project, ...args) => {
    if (project === bad) throw error;
    return folder(project, ...args);
  });
  for (const code of ["EACCES", "EPERM", "EIO"]) {
    error = Object.assign(new Error(code), { code });
    const list = await get("/api/lines/projects");
    assert.ok(list.projects.find(row => row.id === bad.id)?.missing);
    assert.equal(list.projects.find(row => row.id === good.id)?.missing, false);
  }
  for (error of [new DOMException("cancel", "AbortError"), ...["ABORT_ERR", "CANCELLED", "CLOSING"].map(code => Object.assign(new Error(code), { code }))]) {
    await assert.rejects(service.summaryOfAsync(bad), e => e === error);
  }
});

test("a persisted everyday shelf revalidates offline nested additions and removals once per restart", async t => {
  const { api, service, p } = await fixture(t, { large:true });
  await service.shelfView(p, { usage:"review" });
  await api.close();
  const dir = path.join(p.docsPath, "files/example/sub");
  fs.renameSync(path.join(dir, "2609.txt"), path.join(dir, "offline.txt"));
  const next = createProjectLines({
    directory:service.directory, agents:createAgents({ env:{ PATH:"" } }),
    serviceOptions:{ autoWatch:false, docsBase:path.dirname(p.docsPath), folderWatch:{ enabled:false } },
    authorizeRead:() => null, authorizeWrite:() => null,
  });
  try {
    const fresh = next.service, project = fresh.store.get(p.id);
    assert.equal(fresh.shelfIndex.getMeta(p.id).complete, 1);
    const refresh = t.mock.method(fresh.readers.shelf, "refreshShelfAsync");
    const pages = await Promise.all([1,2,3].map(() => fresh.shelfView(project, { q:"offline.txt" })));
    assert.ok(pages.every(page => page.warming || page.items.length === 1));
    const review = await fresh.shelfView(project, { q:"offline.txt", usage:"review" });
    assert.ok(!review.warming);
    assert.equal(review.items.length, 1);
    // A page already showing the persisted inventory needs a new revision
    // so the next light poll can invalidate its client-side cache.
    for (const page of pages) if (page.warming && !page.items.length) {
      assert.notEqual(fresh.shelfRevOf(project), page.shelfRev);
      assert.equal(review.shelfRev, fresh.shelfRevOf(project));
    }
    assert.equal((await fresh.shelfView(project, { q:"2609.txt" })).items.length, 0);
    assert.equal((await fresh.shelfView(project, { q:"offline.txt" })).items.length, 1);
    assert.equal(new Set(refresh.mock.calls.map(call => call.result)).size, 1);
  } finally { await next.close(); }
});

test("repeated writes during the first shelf page cannot retry indefinitely or publish after close", async t => {
  const { api, service, store, p } = await fixture(t, { large:true });
  const provisional = service.readers.shelf.provisionalShelf.bind(service.readers.shelf);
  let builds = 0;
  t.mock.method(service.readers.shelf, "provisionalShelf", async (...args) => {
    const value = await provisional(...args);
    if (++builds <= 3) store.writeBytes(p, "files/example/sub/latest.txt", Buffer.alloc(builds));
    return value;
  });
  const publish = t.mock.method(service.readers.shelf, "publishShelf");
  const page = await service.shelfView(p);
  assert.equal(builds, 2);
  assert.ok(page.warming);
  await api.close();
  assert.equal(publish.mock.callCount(), 0);
  assert.equal(service.inflightShelfRefresh.size, 0);
});
