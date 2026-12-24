"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "../..");
const F = require("../../modules/projects/format.js");
const { createProjectLines } = require("../../modules/lines/http.js");
const { cloudView, viewFor, tokensMismatch } = require("../../modules/cloud/cloud-view.js");
const { syncScope, syncScopeAsync } = require("../../modules/cloud/sync-scope.js");
const { ActivityLog } = require("../../modules/agents/activity.js");
const LINE_STATUS = require("../../packages/shared/line-status.js");

function makeTempRoot(t, prefix = "penecho-line-open-perf-") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

async function createTestServer(t) {
  const root = makeTempRoot(t);
  const stateDir = path.join(root, "state");
  const docsDir = path.join(root, "docs");
  const browserFile = path.join(root, "browser.json");
  const prevBrowser = process.env.PENECHO_BROWSER_FILE;
  process.env.PENECHO_BROWSER_FILE = browserFile;
  t.after(() => {
    if (prevBrowser === undefined) delete process.env.PENECHO_BROWSER_FILE;
    else process.env.PENECHO_BROWSER_FILE = prevBrowser;
  });
  const lines = createProjectLines({
    directory: stateDir,
    docsBase: path.join(root, "docs-base"),
    agents: { available: () => [], describe: () => [], nameOf: id => id, desktop: () => null, terminal: () => "" },
    serviceOptions: { autoWatch: false, memory: { home: path.join(root, "home"), env: {} } },
    authorizeRead: () => null,
    authorizeWrite: () => null,
    isThisComputer: () => true,
    readJson: req => new Promise((resolve, reject) => {
      let s = "";
      req.on("data", d => { s += d; }).on("end", () => {
        try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); }
      });
    }),
    send: (res, code, data) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    },
  });
  const { service } = lines;
  const project = service.store.create({ name: "LineOpenPerf", docsPath: docsDir });
  const server = http.createServer((req, res) => lines.handle(req, res, new URL(req.url, "http://127.0.0.1")));
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.closeAllConnections?.(); server.close(); lines.close(); });
  const json = async (urlPath, opts = {}) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      ...opts,
      headers: { "content-type": "application/json", ...(opts.headers || {}) },
    });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch {}
    return { status: res.status, text, body, bytes: Buffer.byteLength(text, "utf8") };
  };
  return { root, stateDir, docsDir, lines, service, project, baseUrl, json };
}

function makeStateContext({ hosted = false, fetchImpl } = {}) {
  const requests = [];
  const seededLifecycles = [];
  const storage = new Map();
  const response = (data, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  });
  const fetch = async (url, init = {}) => {
    requests.push({ url, method: init.method || "GET", body: init.body });
    if (fetchImpl) return fetchImpl(url, init, response);
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const context = vm.createContext({
    console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, WeakMap, Promise, RegExp, Error,
    encodeURIComponent, decodeURIComponent, setTimeout, clearTimeout,
    LINE_STATUS,
    ACT: {},
    HOSTED: hosted ? { base: "/cloud" } : null,
    EMBED: null,
    SAVING: [],
    STARTING: new Map(),
    lineMarks: new Map(),
    treeMarks: new Map(),
    AGENTS: {},
    window: {},
    location: { hash: "#p1" },
    document: { hidden: false, getElementById: () => null, addEventListener() {}, documentElement: { addEventListener() {} } },
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    },
    addEventListener() {},
    fetch,
    hostedFetch: (url, init) => fetch(`/cloud${url}`, init),
    $: () => null,
    $$: () => [],
    isWork: LINE_STATUS.isWork,
    isEnd: LINE_STATUS.isEnd,
    isYours: LINE_STATUS.isYours,
    canReview: LINE_STATUS.canReview,
    renderRail() {},
    refreshAfterChange() {},
    seedLineLifecycle(p, l, life, rev) { seededLifecycles.push({ pid: p?.id, lineId: l?.id, life, rev }); },
  });
  context.globalThis = context;
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/state.js"), context, { filename: "state.js" });
  return { context, requests, seededLifecycles, eval: code => vm.runInContext(code, context) };
}

test("1. GET /projects/:id/lines/:slug/open returns { rev, line, lineFiles, lifecycle } with fullOut directly from cached state without watchTrunk or makeState", async t => {
  const { service, project, docsDir, json } = await createTestServer(t);
  const slug = "fast-open-line";
  const fullResult = "First line.\n\nDetailed paragraph from Work 1.\n\nSee [other](../../files/other-line/spec.md).";
  const work = F.closeStep({ ...F.workStep({ who: "claude" }), id: "work-1" }, { slug, took: "1 min", summary: "Done." });
  service.writeDoc(project, slug, F.initialLine({ title: "Fast Open", status: "done", who: "@claude", steps: [F.askStep({ words: "Open fast" }), work] }));
  service.store.writeText(project, F.detailPath(slug, "work-1"), F.setResult(F.initialDetail({ slug, title: "Fast Open", label: "Work 1", who: "claude", started: "", now: "" }), fullResult));
  service.store.writeText(project, `files/${slug}/notes.md`, "own file\n");
  service.store.writeText(project, "files/other-line/spec.md", "linked spec\n");

  // Warm the project state cache.
  const warmState = service.stateOf(project);
  assert.ok(warmState.rev, "warm state cached");

  let watchTrunkCalls = 0;
  let makeStateCalls = 0;
  const origWatchTrunk = service.watchTrunk.bind(service);
  const origMakeState = service.makeState.bind(service);
  service.watchTrunk = async (...args) => { watchTrunkCalls++; return origWatchTrunk(...args); };
  service.makeState = (...args) => { makeStateCalls++; return origMakeState(...args); };
  t.after(() => {
    service.watchTrunk = origWatchTrunk;
    service.makeState = origMakeState;
  });

  const res = await json(`/api/lines/projects/${project.id}/lines/${slug}/open`);
  assert.equal(res.status, 200, `expected 200 from /lines/${slug}/open, got ${res.status}: ${res.text}`);
  assert.equal(watchTrunkCalls, 0, "/lines/:slug/open must not call watchTrunk");
  assert.equal(makeStateCalls, 0, "/lines/:slug/open must not rebuild makeState when cached");
  assert.equal(res.body.rev, warmState.rev);
  assert.equal(res.body.line.slug, slug);
  assert.equal(res.body.line.stations.find(s => s.id === "work-1").fullOut, fullResult, "attaches fullOut");
  assert.ok(Array.isArray(res.body.lineFiles) && res.body.lineFiles.some(f => f.path === `files/${slug}/notes.md`), "includes line's own files");
  assert.ok("lifecycle" in res.body, "bundles lifecycle payload");

  // Unknown line returns 404 NOT_FOUND.
  const missing = await json(`/api/lines/projects/${project.id}/lines/no-such-slug/open`);
  assert.equal(missing.status, 404);
});

test("2. Client readNeeds uses thin /lines/:slug/open, seeds lifecycle, preserves openLine across in-flight polls, and falls back on 404", async () => {
  const h = makeStateContext({
    fetchImpl: async (url, _init, response) => {
      if (url.endsWith("/projects/p1/lines/alpha/open")) {
        return response({
          rev: "r1",
          line: {
            id: "alpha", slug: "alpha", title: "Alpha", status: "done", landed: true,
            stations: [{ id: "work-1", kind: "work", state: "done", detail: "works/alpha/work-1.md", out: "short", fullOut: "full alpha result" }],
          },
          lineFiles: [{ path: "files/alpha/plan.md", size: 120, mtime: 1000 }],
          lifecycle: { lineId: "alpha", stages: [] },
        });
      }
      if (url.endsWith("/projects/p1/lines/beta/open")) {
        return response({ error: "Not implemented" }, 404);
      }
      if (url.includes("/projects/p1/state")) {
        return response({
          format: 2, rev: "r1", tag: "t2", view: "light", full: ["alpha", "beta"], parts: [],
          project: { id: "p1", name: "P1", vault: { path: "/tmp/p1", code: [] } },
          lines: [
            { id: "alpha", slug: "alpha", title: "Alpha", status: "done", landed: true, stations: [{ id: "work-1", kind: "work", state: "done", fullOut: "full alpha result" }] },
            { id: "beta", slug: "beta", title: "Beta", status: "done", landed: true, stations: [{ id: "work-1", kind: "work", state: "done", fullOut: "full beta result" }] },
          ],
          landed: [], backlog: [], files: [], lineFiles: [], pictures: [], notes: [], artifacts: [],
        });
      }
      return response({ error: "unexpected" }, 500);
    },
  });

  h.eval(`
    S.cur = 'p1';
    S.data.p1 = {
      id: 'p1', rev: 'r1', partial: 'light', everyLine: false, openLines: [], parts: [],
      lines: [
        { id: 'alpha', slug: 'alpha', title: 'Alpha', light: true, stations: [] },
        { id: 'beta', slug: 'beta', title: 'Beta', light: true, stations: [] },
      ],
      landed: [], backlog: [], files: [], pictures: [], knowledge: [],
    };
  `);

  const ok = await h.eval(`readNeeds(S.data.p1, { lines: ['alpha'] })`);
  assert.equal(ok, true);
  assert.equal(h.requests.length, 1, "only called thin /lines/alpha/open");
  assert.match(h.requests[0].url, /\/projects\/p1\/lines\/alpha\/open$/);
  assert.equal(h.eval(`lineById(S.data.p1, 'alpha').stations.find(s => s.id === 'work-1').fullOut`), "full alpha result");
  assert.equal(h.eval(`S.data.p1.openLines.includes('alpha')`), true);
  assert.equal(h.eval(`fileEntry(S.data.p1, 'files/alpha/plan.md')?.size`), 120);
  assert.equal(h.seededLifecycles.length, 1, "seeded lifecycle cache");
  assert.equal(h.seededLifecycles[0].lineId, "alpha");

  // Simulate an older in-flight /state poll adopting same rev without 'alpha' in full: alpha must stay hydrated.
  h.eval(`
    adoptState({
      format: 2, rev: 'r1', view: 'light', full: [], parts: [],
      project: { id: 'p1', name: 'P1', vault: { path: '/tmp/p1', code: [] } },
      lines: [
        { id: 'alpha', slug: 'alpha', title: 'Alpha', light: true, stations: [] },
        { id: 'beta', slug: 'beta', title: 'Beta', light: true, stations: [] },
      ],
      landed: [], backlog: [], lineFiles: [], pictures: [], notes: [], artifacts: [],
    });
  `);
  assert.equal(h.eval(`S.data.p1.openLines.includes('alpha')`), true, "in-flight poll at same rev preserves fast-opened line");
  assert.equal(h.eval(`lineById(S.data.p1, 'alpha').light`), undefined, "fast-opened line not downgraded back to light");

  // 404 (without NOT_FOUND code) sets S.noLineOpenApi and falls back to /state.
  const okBeta = await h.eval(`readNeeds(S.data.p1, { lines: ['beta'] })`);
  assert.equal(okBeta, true);
  assert.equal(h.eval(`Boolean(S.noLineOpenApi)`), true, "sets S.noLineOpenApi on unsupported 404");
  assert.ok(h.requests.some(r => r.url.includes("/projects/p1/state")), "falls back to /state");
});

test("3. missedFile ignores code/URI paths and POST /files/lookup resolves genuine relative docs paths without parts=files", async t => {
  const { service, project, json } = await createTestServer(t);
  service.store.writeText(project, "docs/arch.md", "# Arch\n");
  service.store.writeText(project, "files/other-line/report.md", "# Report\n");

  // Server lookup resolves existing relative docs paths and ignores missing/traversal/external paths.
  const res = await json(`/api/lines/projects/${project.id}/files/lookup`, {
    method: "POST",
    body: JSON.stringify({
      paths: [
        "docs/arch.md",
        "files/other-line/report.md",
        "docs/does-not-exist.md",
        "../secret.txt",
        "/etc/passwd",
        "file:///Users/demo/service.js",
        "modules/lines/service.js",
      ],
    }),
  });
  assert.equal(res.status, 200, `expected 200 from /files/lookup, got ${res.status}: ${res.text}`);
  const foundPaths = (res.body.files || []).map(f => f.path).sort();
  assert.deepEqual(foundPaths, ["docs/arch.md", "files/other-line/report.md"]);

  // Client missedFile ignores code/URI/non-docs paths and only records genuine relative docs paths.
  const h = makeStateContext({
    fetchImpl: async (url, init, response) => {
      if (url.endsWith("/projects/p1/files/lookup")) {
        const body = JSON.parse(init.body || "{}");
        return response({
          files: (body.paths || []).filter(p => p === "docs/arch.md").map(p => ({ path: p, size: 7, mtime: 500 })),
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });
  h.eval(`
    S.cur = 'p1';
    S.data.p1 = { id: 'p1', rev: 'r1', partial: 'light', everyLine: false, openLines: ['alpha'], parts: [], lines: [], landed: [], backlog: [], files: [], knowledge: [] };
    missedFile(S.data.p1, 'modules/lines/service.js');
    missedFile(S.data.p1, 'file:///Users/demo/workspace/service.js');
    missedFile(S.data.p1, '/Users/demo/foo/bar.js');
    missedFile(S.data.p1, 'test/option-b.test.js');
    missedFile(S.data.p1, '../outside/file.md');
    missedFile(S.data.p1, 'files/alpha/own.md');
  `);
  assert.equal(h.eval(`missedFiles.has('p1')`), false, "code, URI, absolute, traversal, and own-line paths must not trigger missedFiles");

  // Genuine cross-line / docs path IS recorded and resolved via lookupMissedFiles without parts=files.
  h.eval(`missedFile(S.data.p1, 'docs/arch.md');`);
  assert.equal(h.eval(`missedFiles.has('p1')`), true, "genuine docs/ path recorded in missedFiles");
  const changed = await h.eval(`lookupMissedFiles(S.data.p1)`);
  assert.equal(changed, true);
  assert.equal(h.requests.length, 1);
  assert.match(h.requests[0].url, /\/projects\/p1\/files\/lookup$/);
  assert.equal(h.eval(`fileEntry(S.data.p1, 'docs/arch.md')?.size`), 7);
  assert.equal(h.requests.some(r => r.url.includes("parts=files")), false, "never requests parts=files");
});

test("4. Cloud sync: viewFor never calls makeState({ fresh:true }), syncScope avoids double makeState, and cloudView memoizes files & tokens", async t => {
  const { service, project } = await createTestServer(t);
  const slug = "sync-line";
  const work = F.closeStep({ ...F.workStep({ who: "claude" }), id: "work-1" }, { slug, took: "1 min", summary: "Done." });
  service.writeDoc(project, slug, F.initialLine({ title: "Sync Line", status: "working", who: "@claude", steps: [F.askStep({ words: "Sync me" }), work] }));
  service.store.writeText(project, F.detailPath(slug, "work-1"), F.setResult(F.initialDetail({ slug, title: "Sync Line", label: "Work 1", who: "claude", started: "", now: "" }), "Result."));
  const tokPath = F.detailPath(slug, "work-1").replace(/\.md$/, ".tokens.json");
  service.store.writeText(project, tokPath, JSON.stringify({
    version: 1, workId: `${slug}:work-1`, agent: "claude", coverage: "complete",
    events: [{ id: "e1", at: 1000, model: "claude-sonnet-4", input: 100, output: 50, cacheRead: 0, cacheWrite: 0 }],
  }));

  // Warm cached state with token snapshot v1.
  const warm = service.stateOf(project);
  const walked = await service.store.walkAsync(project, { limit: Infinity });
  const keep = syncScope(service, project, { files: walked });

  // Update .tokens.json on disk AFTER warm state was cached (triggers tokensMismatch on unpinned projectTokens).
  service.store.writeText(project, tokPath, JSON.stringify({
    version: 1, workId: `${slug}:work-1`, agent: "claude", coverage: "complete",
    events: [
      { id: "e1", at: 1000, model: "claude-sonnet-4", input: 100, output: 50, cacheRead: 0, cacheWrite: 0 },
      { id: "e2", at: 2000, model: "claude-sonnet-4", input: 200, output: 75, cacheRead: 0, cacheWrite: 0 },
    ],
  }));

  let freshCalls = 0;
  const origMakeState = service.makeState.bind(service);
  service.makeState = (proj, files, opts = {}) => {
    if (opts?.fresh) freshCalls++;
    return origMakeState(proj, files, opts);
  };
  t.after(() => { service.makeState = origMakeState; });

  const viewRes = await viewFor(service, project, new Map(), "", 1, (p, o) => syncScope(service, p, o), { keep, files: walked });
  assert.equal(freshCalls, 0, "viewFor must never call makeState with { fresh: true }");
  assert.equal(tokensMismatch(viewRes.body.state), false, "resulting view has zero token mismatches");

  // Also verify cloudView omits .tokens.json and detail under active-tasks-v1, so stale token counts never
  // leak or trigger unnecessary lineMemo evictions (or makeState({ fresh:true })).
  const otherSlug = "sibling-line";
  service.writeDoc(project, otherSlug, F.initialLine({ title: "Sibling", status: "working", who: "@claude", steps: [F.askStep({ words: "Stay cached" })] }));
  const warm2 = service.stateOf(project);
  const siblingRefBefore = [...warm2.lines, ...warm2.landed].find(l => l.slug === otherSlug);
  const walkedBoth = await service.store.walkAsync(project, { limit: Infinity });
  const keepBoth = syncScope(service, project, { files: walkedBoth });
  // Create a synthetic state clone where sync-line station lacks STATION_TOKEN_RECORD and carries stale token counts.
  const staleState = {
    ...keepBoth.state,
    lines: keepBoth.state.lines.map(l => l.slug === slug ? {
      ...l,
      stations: l.stations.map(s => s.id === "work-1" ? { ...s, tokens: { ...(s.tokens || {}), inputTokens: 1, outputTokens: 1 } } : s),
    } : l),
  };
  const syntheticKeep = new Set(keepBoth);
  Object.defineProperty(syntheticKeep, "state", { value: staleState });
  Object.defineProperty(syntheticKeep, "baseRev", { value: warm2.rev });
  Object.defineProperty(syntheticKeep, "stateVersion", { value: service.stateVersion });
  let memoDeletes = [];
  const origDelete = service.lineMemo.delete.bind(service.lineMemo);
  service.lineMemo.delete = k => { memoDeletes.push(k); return origDelete(k); };
  t.after(() => { service.lineMemo.delete = origDelete; });
  const viewRes2 = await viewFor(service, project, new Map(), "", 2, (p, o) => (o?.state ? syncScope(service, p, o) : syntheticKeep));
  assert.equal(freshCalls, 0, "viewFor fallback must still never call makeState({ fresh:true })");
  assert.equal(tokensMismatch(viewRes2.body.state), false, "active-tasks-v1 view has zero token mismatches");
  const syncInView = viewRes2.body.state.lines.find(l => l.slug === slug);
  assert.ok(syncInView, "active sync-line is present in view");
  assert.equal(syncInView.stations.find(s => s.id === "work-1").detail, "");
  assert.equal(syncInView.stations.find(s => s.id === "work-1").tokens, null);
  assert.equal(syncInView.stations.find(s => s.id === "work-1").tokenEvidencePath, null);
  assert.deepEqual(viewRes2.body.state.tokens.records, []);
  assert.equal(memoDeletes.some(k => k.endsWith(`/${otherSlug}`)), false, "kept sibling line in lineMemo");
  const siblingRefAfter = [...service.stateOf(project).lines, ...service.stateOf(project).landed].find(l => l.slug === otherSlug);
  assert.equal(siblingRefAfter, siblingRefBefore, "sibling line object identity preserved");

  // cloudView memoizes unchanged files and tokens by object reference across calls.
  const stateNow = service.stateOf(project);
  const keepNow = syncScope(service, project, { files: await service.store.walkAsync(project, { limit: Infinity }) });
  const cv1 = cloudView(stateNow, keepNow, { project, tokensOf: ls => service.projectTokens(project, ls) });
  const cv2 = cloudView(stateNow, keepNow, { project, tokensOf: ls => service.projectTokens(project, ls) });
  assert.ok(cv1.files.length > 0);
  assert.equal(cv1.files[0], cv2.files[0], "unchanged file objects keep reference equality across cloudView calls");
  assert.equal(cv1.tokens, cv2.tokens, "unchanged tokens object keeps reference equality across cloudView calls");

  // syncScope on an everyday-mode stale state calls makeState AT MOST ONCE (never twice).
  const heldEntry = service.states.get(project.id);
  heldEntry.everyday = true;
  const origEverydayOf = service.store.everydayOf?.bind(service.store);
  service.store.everydayOf = list => list;
  t.after(() => { if (origEverydayOf) service.store.everydayOf = origEverydayOf; });
  service.store.writeText(project, `files/${slug}/extra.md`, "fresh\n");
  const walked2 = await service.store.walkAsync(project, { limit: Infinity });
  let makeCount = 0;
  service.makeState = (proj, files, opts = {}) => {
    makeCount++;
    return origMakeState(proj, files, opts);
  };
  assert.equal(typeof syncScopeAsync, "function", "syncScopeAsync is exported");
  await syncScopeAsync(service, project, { files: walked2 });
  assert.equal(makeCount, 1, "stale everyday syncScopeAsync calls makeState once, not twice");
});

test("5. LIGHT_KEPT >= 32, AHEAD_MS >= 180, activity tail is byte-bounded (~96KB), and projects.html loads page-scale.js with its first script", async t => {
  // Hold a page across 31 other revisions. The next update must still be a delta.
  const { stateSince } = require("../../modules/projects/state-delta.js");
  const history = new Map();
  const send = (n, base = "") => stateSince(history, "p", {
    rev:String(n), view:"light", lines:[{ id:"one", title:String(n) }],
  }, base);
  const first = send(0);
  for (let i = 1; i < 32; i++) send(i);
  assert.equal(send(32, first.tag).delta, true);

  const mainSrc = require("../helpers/source.js").source("apps/web/lines/main.js");
  const aheadMatch = /\bAHEAD_MS\s*=\s*(\d+)/.exec(mainSrc);
  assert.ok(aheadMatch && Number(aheadMatch[1]) >= 180, `expected AHEAD_MS >= 180, got ${aheadMatch?.[1]}`);

  // Check byte-bounded activity tail on large rows while keeping full ?after=0 uncapped.
  const tmpDir = makeTempRoot(t, "penecho-act-bytes-");
  const act = new ActivityLog(tmpDir);
  const fakeProj = { id: "p1" };
  const bigOut = "x".repeat(4500);
  for (let i = 1; i <= 150; i++) {
    act.add(fakeProj, "big-line", { kind: "tool", verb: "Ran", target: `cmd-${i}`, output: bigOut, step: "work-1" });
  }
  const tailSlice = act.since(fakeProj, "big-line", 0, { tail: 200 });
  const tailBytes = Buffer.byteLength(JSON.stringify(tailSlice), "utf8");
  assert.ok(tailBytes <= 110 * 1024, `expected byte-bounded tail <= 110 KB, got ${Math.round(tailBytes / 1024)} KB`);
  assert.ok(tailSlice.rows.length > 0 && tailSlice.rows.length < 150, `expected trimmed tail rows, got ${tailSlice.rows.length}`);
  assert.equal(tailSlice.truncated, true, "trimmed byte-bounded tail sets truncated: true");
  assert.equal(tailSlice.total, 150);
  const fullSlice = act.since(fakeProj, "big-line", 0, { tail: 0 });
  assert.equal(fullSlice.rows.length, 150, "full ?after=0 stays uncapped");
  assert.equal(fullSlice.truncated, false);

  // page-scale.js is the start of the page's first script, not a request of its own.
  const web = require("../../tooling/build/web.cjs"), html = fs.readFileSync(path.join(ROOT, "public/projects.html"), "utf8");
  assert.equal(web.OUTPUTS["lines-first.js"].files[0], "packages/shared/page-scale.js");
  assert.deepEqual([...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(match => match[1]), ["build/lines-first.js", "build/lines.js"]);
  assert.match(web.readable("lines-first.js"), /PenEchoPageScale/);
});

test("6. P1 #2: /lines/:slug/open reflects title edits immediately and client rejects superseded late /open responses", async t => {
  const { service, project, json } = await createTestServer(t);
  const slug = "fresh-open-line";
  const work = F.closeStep({ ...F.workStep({ who: "claude" }), id: "work-1" }, { slug, took: "1 min", summary: "Done." });
  service.writeDoc(project, slug, F.initialLine({ title: "Original Title", status: "done", who: "@claude", steps: [F.askStep({ words: "Check freshness" }), work] }));
  service.store.writeText(project, F.detailPath(slug, "work-1"), F.setResult(F.initialDetail({ slug, title: "Original Title", label: "Work 1", who: "claude", started: "", now: "" }), "Result."));

  // Warm cache & open once.
  const warm = await json(`/api/lines/projects/${project.id}/lines/${slug}/open`);
  assert.equal(warm.status, 200);
  assert.equal(warm.body.line.title, "Original Title");

  // Save a title change via the real HTTP rename route.
  const renamed = await json(`/api/lines/projects/${project.id}/topics/${slug}/rename`, {
    method: "POST",
    body: JSON.stringify({ title: "Updated Title", baseHash: warm.body.line.topicHash }),
  });
  assert.equal(renamed.status, 200, `rename failed: ${renamed.text}`);

  // Immediately call /open without calling /state first: /open must return the new title.
  const afterOpen = await json(`/api/lines/projects/${project.id}/lines/${slug}/open`);
  assert.equal(afterOpen.status, 200);
  assert.equal(afterOpen.body.line.title, "Updated Title", "/open must check cache freshness and return updated title");

  // Client: a late /open response with an older title must NEVER overwrite a newer title from /state or a write.
  let resolveSlowOpen;
  let openCalls = 0;
  const h = makeStateContext({
    fetchImpl: async (url, _init, response) => {
      if (url.endsWith("/projects/p1/lines/alpha/open")) {
        openCalls++;
        if (openCalls === 1) {
          return new Promise(resolve => {
            resolveSlowOpen = () => resolve(response({
              rev: "r1",
              line: { id: "alpha", slug: "alpha", title: "Old Title", status: "done", landed: true, stations: [{ id: "work-1", kind: "work", state: "done", fullOut: "old result" }] },
              lineFiles: [],
              lifecycle: null,
            }));
          });
        }
        return response({
          rev: "r2",
          line: { id: "alpha", slug: "alpha", title: "New Title", status: "done", landed: true, stations: [{ id: "work-1", kind: "work", state: "done", fullOut: "new result" }] },
          lineFiles: [],
          lifecycle: null,
        });
      }
      if (url.includes("/projects/p1/state")) {
        return response({
          format: 2, rev: "r2", tag: "t2", view: "light", full: [], parts: [],
          project: { id: "p1", name: "P1", vault: { path: "/tmp/p1", code: [] } },
          lines: [{ id: "alpha", slug: "alpha", title: "New Title", light: true, status: "done", landed: true, stations: [] }],
          landed: [], backlog: [], lineFiles: [], pictures: [], notes: [], artifacts: [],
        });
      }
      return response({ error: "unexpected" }, 500);
    },
  });

  h.eval(`
    S.cur = 'p1';
    S.data.p1 = {
      id: 'p1', rev: 'r1', partial: 'light', everyLine: false, openLines: [], parts: [],
      lines: [{ id: 'alpha', slug: 'alpha', title: 'Old Title', light: true, stations: [] }],
      landed: [], backlog: [], files: [], pictures: [], knowledge: [],
    };
  `);

  // Start slow /open at r1.
  const openPromise = h.eval(`readNeeds(S.data.p1, { lines: ['alpha'] })`);
  // Meanwhile a newer /state arrives with r2 and "New Title".
  await h.eval(`loadState('p1', { force: true })`);
  assert.equal(h.eval(`lineById(S.data.p1, 'alpha').title`), "New Title");

  // Resolve the older slow /open response: it must be rejected and retried so "New Title" wins.
  resolveSlowOpen();
  const ok = await openPromise;
  assert.equal(ok, true);
  assert.equal(h.eval(`lineById(S.data.p1, 'alpha').title`), "New Title", "late /open must not overwrite newer title");
  assert.equal(h.eval(`lineById(S.data.p1, 'alpha').stations.find(s => s.id === 'work-1').fullOut`), "new result", "superseded /open retried with fresh version");
  assert.equal(openCalls, 2);
});

test("7. P1 #3: edit during syncScopeAsync yield is not stamped with post-edit version and viewFor publishes the new title", async t => {
  const { service, project } = await createTestServer(t);
  const slug = "race-line";
  service.writeDoc(project, slug, F.initialLine({ title: "Before Yield Title", status: "working", who: "@claude", steps: [F.askStep({ words: "Race check" })] }));
  service.stateOf(project);

  const versionBefore = service.stateVersion;
  let editedDuringYield = false;
  const origReadText = service.store.readText.bind(service.store);
  service.store.readText = (proj, rel, opts) => {
    const out = origReadText(proj, rel, opts);
    if (!editedDuringYield && rel === `lines/${slug}.md`) {
      editedDuringYield = true;
      // Simulate a concurrent Line edit landing during syncScopeAsync's yield window.
      const nextMd = F.setTitle(service.readDoc(project, slug), "After Yield Title");
      origReadText(proj, rel, opts);
      service.writeDoc(project, slug, nextMd);
      service.changed(project, [F.linePath ? F.linePath(slug) : `lines/${slug}.md`]);
    }
    return out;
  };
  t.after(() => { service.store.readText = origReadText; });

  const keep = await syncScopeAsync(service, project);
  assert.equal(editedDuringYield, true, "hook triggered edit during scope build");
  assert.equal(keep.stateVersion, versionBefore, "scope must stamp the pre-yield stateVersion captured with the snapshot");
  assert.notEqual(keep.stateVersion, service.stateVersion, "captured version differs from post-edit service.stateVersion");

  // Restore readText before viewFor rebuilds so it sees the updated disk state cleanly.
  service.store.readText = origReadText;
  const res = await viewFor(service, project, new Map(), "", 1, (p, o) => syncScopeAsync(service, p, o), { keep });
  const viewState = res.body.state;
  const lineInView = [...(viewState.lines || []), ...(viewState.landed || []), ...(viewState.backlog || [])].find(l => l.slug === slug);
  assert.equal(lineInView?.title, "After Yield Title", "viewFor must reject stale scope and publish the new title");
});

test("8. P1 #1: Cloud sync rebuild via syncScopeAsync yields the event loop instead of stalling concurrent requests", async t => {
  const { service, project, docsDir } = await createTestServer(t);
  const linesDir = path.join(docsDir, "lines");
  const filesDir = path.join(docsDir, "files", "bulk");
  fs.mkdirSync(linesDir, { recursive: true });
  fs.mkdirSync(filesDir, { recursive: true });
  for (let i = 0; i < 200; i++) {
    const s = `bulk-line-${String(i).padStart(3, "0")}`;
    fs.writeFileSync(path.join(linesDir, `${s}.md`), F.initialLine({ title: `Bulk ${i}`, status: "working", who: "@claude", steps: [F.askStep({ words: `Task ${i}` })] }));
  }
  for (let i = 0; i < 1200; i++) {
    fs.writeFileSync(path.join(filesDir, `doc-${String(i).padStart(4, "0")}.txt`), "x\n");
  }
  service.stateOf(project);

  // Edit 1 Line so prepareScopeStateAsync sees stale and triggers makeStateAsync.
  const target = "bulk-line-000";
  service.writeDoc(project, target, F.setTitle(service.readDoc(project, target), "Bulk 0 Edited"));
  service.changed(project, [`lines/${target}.md`]);

  let asyncMakeCalls = 0;
  const origMakeAsync = service.makeStateAsync.bind(service);
  service.makeStateAsync = async (...args) => { asyncMakeCalls++; return origMakeAsync(...args); };
  t.after(() => { service.makeStateAsync = origMakeAsync; });

  let ticks = 0;
  let maxLag = 0;
  let lastTick = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const lag = now - lastTick - 5;
    if (lag > maxLag) maxLag = lag;
    lastTick = now;
    ticks++;
  }, 5);
  t.after(() => clearInterval(timer));

  const keep = await syncScopeAsync(service, project);
  const viewRes = await viewFor(service, project, new Map(), "", 1, (p, o) => syncScopeAsync(service, p, o), { keep });
  clearInterval(timer);

  assert.equal(asyncMakeCalls, 1, "syncScopeAsync uses yielding makeStateAsync");
  assert.ok(ticks >= 1, "event-loop timer fired during async Cloud sync rebuild");
  assert.ok(maxLag < 100, `expected max event-loop lag < 100 ms during rebuild, got ${Math.round(maxLag)} ms`);
  const editedLine = [...(viewRes.body.state.lines || []), ...(viewRes.body.state.landed || [])].find(l => l.slug === target);
  assert.equal(editedLine?.title, "Bulk 0 Edited");
});

test("9. P1 #4: Opening an available Line renders #linePage immediately without outline and hydrates fullOut when /open arrives", async () => {
  const { parseHTML } = require("../helpers/dom.js");
  const { window, document } = parseHTML('<!doctype html><html><body><div id="app"></div><div id="view"></div><div id="rail"></div><div id="railList"></div><div id="switcher" hidden></div><div id="lightbox" hidden></div><div id="toast" hidden></div></body></html>');
  let resolveOpen;
  let refreshCount = 0;
  const renderedLines = [];
  const context = vm.createContext({
    console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, WeakMap, Promise, RegExp, Error,
    encodeURIComponent, decodeURIComponent, setTimeout, clearTimeout, setInterval: () => 1, clearInterval: () => {},
    requestAnimationFrame: fn => setTimeout(fn, 0),
    window, document,
    location: { hash: "#p1", port: "3888", protocol: "http:", hostname: "localhost", pathname: "/projects.html", assign() {}, reload() {} },
    history: { state: null, replaceState() {}, pushState() {} },
    navigator: { platform: "MacIntel", userAgent: "Mac" },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener() {},
    innerWidth: 1280, innerHeight: 800,
    performance: { now: () => Date.now(), getEntriesByType: () => [] },
    CSS: { escape: s => String(s) },
    LINE_STATUS, ACT: {}, HOSTED: null, EMBED: null, AGENTS: {}, SHEET: null, Pano: { sheet: null }, SW: { i: 0, list: [] }, SET: {},
    SETTINGS_PAGES: new Set(["settings", "agents", "archived", "setup"]),
    SAVING: [], STARTING: new Map(), lineMarks: new Map(), treeMarks: new Map(), navigationTransition: 0,
    $: (sel, root = document) => (root || document).querySelector(sel),
    $$: (sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc: s => String(s ?? ""),
    isWork: LINE_STATUS.isWork, isEnd: LINE_STATUS.isEnd, isYours: LINE_STATUS.isYours, canReview: LINE_STATUS.canReview,
    homeHTML: () => '<div id="homePage"></div>',
    lineHTML: (p, r) => {
      const l = vm.runInContext("lineById", context)(p, r.line);
      renderedLines.push({ id: l?.id, title: l?.title, fullOut: l?.stations?.[0]?.fullOut || "" });
      return `<div id="linePage" data-line="${l?.id}"><h1>${l?.title || ""}</h1></div>`;
    },
    topicsPageHTML: () => "", canvasesHTML: () => "", statsHTML: () => "", orchestratorHTML: () => "",
    memoryHTML: () => "", vaultHTML: () => "", findHTML: () => "", archiveHTML: () => "", deletedHTML: () => "",
    settingsHTML: () => "", newLineHTML: () => "", docHTML: () => "", markupHTML: () => "",
    schedulesPageHTML: () => "", challengersPageHTML: () => "", skillsPageHTML: () => "",
    chromeHTML: () => "", bindRailResize() {}, showKeptRail: () => false, showKeptPage: () => false,
    hostedBoot() {}, hostedAddress() {}, hostedRetry() {}, wireDrop() {}, restoreBoxes: async () => {},
    rememberBoxes() {}, keepRail() {}, keepPage() {}, railLive() {}, checkAgents() {}, readOpenedLine() {},
    syncReads: async () => false, renderProjbar() {}, renderRail() {}, renderSwitcher() {}, refreshChrome() {},
    refreshAfterChange: () => { refreshCount++; },
    unmountLine() {}, mountLine() {}, hideStopCard() {}, closeMenu() {}, closeSwitcher() {}, closeLightbox() {},
    closeSettings() {}, settingsUp: () => false, dropSettingsModal() {}, renderSettingsModal() {},
    embedRailOnly: () => false, embedKeeps: () => true, embedShown() {}, embedTell() {},
    rememberProjectRoute() {}, rememberTabs() {}, captureProjectPosition() {}, lastProjectRoute: () => ({ view: "home" }),
    projectRoute: r => r || { view: "home" }, boxUrls() {}, takeDrawing: async () => {}, checkTopics: () => [],
    announceTopics() {}, toast() {}, endFlight() {}, wireComposers() {}, renderTray() {}, refreshDesk() {},
    showRow() {}, homeShape: () => "code", projectPositions: new Map(), summaryOf: () => null, railOrder: () => [],
    loadProjects: async () => [], loadAgents: async () => {}, pollActivity: async () => {},
    fetch: async url => {
      if (String(url).endsWith("/projects/p1/lines/alpha/open")) {
        return new Promise(resolve => {
          resolveOpen = () => resolve({
            ok: true, status: 200,
            json: async () => ({
              rev: "r1",
              line: { id: "alpha", slug: "alpha", title: "Alpha Line", status: "done", landed: true, stations: [{ id: "work-1", kind: "work", state: "done", out: "short", fullOut: "Full hydrated markdown" }] },
              lineFiles: [{ path: "files/alpha/report.md", size: 42, mtime: 2000 }],
              lifecycle: { lineId: "alpha", stages: [] },
            }),
          });
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });
  context.globalThis = context;
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/state.js"), context, { filename: "state.js" });
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/navigation.js"), context, { filename: "navigation.js" });
  const mainSrc = require("../helpers/source.js").source("apps/web/lines/main.js").replace(/\nboot\(\);\s*$/, "\n");
  vm.runInContext(mainSrc, context, { filename: "main.js" });

  vm.runInContext(`
    S.cur = 'p1';
    S.route = { view: 'home' };
    S.data.p1 = {
      id: 'p1', name: 'P1', rev: 'r1', partial: 'light', everyLine: false, openLines: [], parts: [],
      lines: [{ id: 'alpha', slug: 'alpha', title: 'Alpha Line', status: 'done', landed: true, stations: [{ id: 'work-1', kind: 'work', state: 'done', out: 'short' }] }],
      landed: [], backlog: [], files: [], pictures: [], knowledge: [],
    };
  `, context);

  // Navigate to alpha while /open is still pending: #linePage must render synchronously with NO loading outline.
  vm.runInContext(`go({ view: 'line', line: 'alpha' })`, context);
  assert.ok(document.querySelector("#linePage"), "Line page renders immediately before /open finishes");
  assert.equal(document.querySelector(".is-outline"), null, "No loading outline shown for an available Line");
  assert.equal(renderedLines.length, 1);
  assert.equal(renderedLines[0].title, "Alpha Line");

  // Resolve /open later: fullOut and lineFiles hydrate and refreshAfterChange fires.
  resolveOpen();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(vm.runInContext(`lineById(S.data.p1, 'alpha').stations[0].fullOut`, context), "Full hydrated markdown");
  assert.equal(vm.runInContext(`fileEntry(S.data.p1, 'files/alpha/report.md')?.size`, context), 42);
  assert.ok(refreshCount >= 1, "refreshAfterChange hydrates the rendered Line once /open arrives");
});

test("10. P1 #5: Dropped /files/lookup does not permanently mark paths as probed and retries at the same rev", async () => {
  let attempt = 0;
  const h = makeStateContext({
    fetchImpl: async (url, init, response) => {
      if (url.endsWith("/projects/p1/files/lookup")) {
        attempt++;
        if (attempt === 1) throw new Error("network dropped");
        const body = JSON.parse(init.body || "{}");
        return response({
          files: (body.paths || []).map(p => ({ path: p, size: 99, mtime: 1234 })),
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });
  h.eval(`
    S.cur = 'p1';
    S.data.p1 = { id: 'p1', rev: 'r1', partial: 'light', everyLine: false, openLines: ['alpha'], parts: [], lines: [], landed: [], backlog: [], files: [], knowledge: [] };
    missedFile(S.data.p1, 'docs/design.md');
  `);

  // First lookup fails (dropped request).
  const first = await h.eval(`lookupMissedFiles(S.data.p1)`);
  assert.equal(first, false);
  assert.equal(attempt, 1);

  // Reopening the same Line at the SAME rev must record missedFile again and send a second lookup request.
  h.eval(`missedFile(S.data.p1, 'docs/design.md');`);
  assert.equal(h.eval(`missedFiles.has('p1')`), true, "failed lookup must not mark path as probed");
  const second = await h.eval(`lookupMissedFiles(S.data.p1)`);
  assert.equal(second, true, "second lookup resolves the file at the same rev");
  assert.equal(attempt, 2);
  assert.equal(h.eval(`fileEntry(S.data.p1, 'docs/design.md')?.size`), 99);
});

test("11. P1 #6: Single oversized persisted activity row is capped on tail=200 and remains full on after=0 history", async t => {
  const { service, project, json } = await createTestServer(t);
  const slug = "giant-act-line";
  service.writeDoc(project, slug, F.initialLine({ title: "Giant Activity", status: "done", who: "@claude", steps: [F.askStep({ words: "Big output" })] }));

  // Persist a single 256 KiB activity row directly to the activity log.
  const giantOutput = "A".repeat(256 * 1024);
  service.activity.add(project, slug, { kind: "tool", verb: "Ran", target: "dump-logs", output: giantOutput, step: "work-1" });

  const tailRes = await json(`/api/lines/projects/${project.id}/topics/${slug}/activity?after=0&tail=200`);
  assert.equal(tailRes.status, 200);
  assert.ok(tailRes.bytes <= 96 * 1024, `expected tail=200 response <= 96 KiB, got ${Math.round(tailRes.bytes / 1024)} KiB`);
  assert.equal(tailRes.body.rows.length, 1, "still returns a preview for the single oversized row");
  assert.equal(tailRes.body.rows[0].truncated, true, "preview row is marked truncated");
  assert.equal(tailRes.body.truncated, true, "tail response reports truncated: true");

  // Full history (?after=0 without tail) returns the intact unclipped 256 KiB row.
  const fullRes = await json(`/api/lines/projects/${project.id}/topics/${slug}/activity?after=0`);
  assert.equal(fullRes.status, 200);
  assert.equal(fullRes.body.truncated, false);
  assert.equal(fullRes.body.rows.length, 1);
  assert.equal(fullRes.body.rows[0].output.length, 256 * 1024, "full history preserves unclipped 256 KiB row");
});

test("open and full state include plain legacy Work results without leaking front matter or activity logs", async t => {
  const { service, project, json } = await createTestServer(t);
  const slug = "legacy";
  const work = F.closeStep({ ...F.workStep({ who:"claude" }), id:"work-1" }, { slug, took:"1 min", summary:"Short" });
  service.writeDoc(project, slug, F.initialLine({ title:"Legacy", status:"done", steps:[F.askStep({ words:"Read" }), work] }));
  const detail = F.detailPath(slug, "work-1");
  service.store.writeText(project, detail, "---\nagent: claude\n---\n\nPlain old answer.\n");
  const open = async () => (await json(`/api/lines/projects/${project.id}/lines/${slug}/open`)).body.line.stations.find(s => s.id === "work-1");
  assert.equal((await open()).fullOut, "Plain old answer.");
  assert.equal(service.stateFor(project, "light", { full:slug }).lines[0].stations.find(s => s.id === "work-1").fullOut, "Plain old answer.");
  service.store.writeText(project, detail, "## Asked\nDo something\n\n## Stopped\nStop reason");
  service.sync(project);
  assert.equal((await open()).fullOut, undefined);
});
