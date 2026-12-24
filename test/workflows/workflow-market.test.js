"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const { createProjectLines } = require("../../modules/lines/http.js");
const Workflows = require("../../modules/workflows/workflows.js");
const { createWorkflowMarket } = require("../../modules/workflows/workflow-market.js");

const FIXTURES = JSON.parse(fs.readFileSync(path.join(__dirname, "../fixtures/workflow-bundles.json"), "utf8"));
const CLEAN_BUNDLE = FIXTURES.valid.find(x => x.name === "minimal-clean").bundle;
const FLAGGED_BUNDLE = FIXTURES.valid.find(x => x.name === "valid-with-security-flags").bundle;
const BAD_PATH_BUNDLE = FIXTURES.invalid.find(x => x.name === "path-traversal").bundle;
const BAD_JS_BUNDLE = FIXTURES.invalid.find(x => x.name === "disallowed-js-file").bundle;

function sha256(str) {
  return crypto.createHash("sha256").update(str, "utf8").digest("hex");
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function startStubCloud() {
  const calls = [];
  const published = [];
  const bundleResponses = new Map();
  let updatesReply = [];

  const cleanJson = JSON.stringify(CLEAN_BUNDLE);
  const flaggedJson = JSON.stringify(FLAGGED_BUNDLE);
  const badPathJson = JSON.stringify(BAD_PATH_BUNDLE);
  const badJsJson = JSON.stringify(BAD_JS_BUNDLE);

  bundleResponses.set("quick-check", {
    status: 200,
    body: cleanJson,
    etag: `"${sha256(cleanJson)}"`,
  });
  bundleResponses.set("flagged-sample", {
    status: 200,
    body: flaggedJson,
    etag: `"${sha256(flaggedJson)}"`,
  });
  bundleResponses.set("sha-mismatch", {
    status: 200,
    body: JSON.stringify({ ...CLEAN_BUNDLE, id: "sha-mismatch", files: CLEAN_BUNDLE.files.map(f => f.path === "workflow.md" ? { ...f, text: f.text.replace("id: quick-check", "id: sha-mismatch") } : f) }),
    etag: `"${"0".repeat(64)}"`,
  });
  bundleResponses.set("too-big-stream", {
    status: 200,
    body: "x".repeat(2 * 1024 * 1024 + 512),
    etag: `"${"a".repeat(64)}"`,
  });
  const oversizeBundle = {
    ...CLEAN_BUNDLE,
    id: "too-big-bundle",
    files: [
      ...CLEAN_BUNDLE.files.map(f => f.path === "workflow.md" ? { ...f, text: f.text.replace("id: quick-check", "id: too-big-bundle") } : f),
      ...Array.from({ length: 10 }, (_, i) => ({ path: `skills/extra-${i}.md`, text: `---\nid: extra-${i}\nname: Extra ${i}\n---\n${"a".repeat(60 * 1024)}\n` })),
    ],
  };
  const oversizeJson = JSON.stringify(oversizeBundle);
  bundleResponses.set("too-big-bundle", {
    status: 200,
    body: oversizeJson,
    etag: `"${sha256(oversizeJson)}"`,
  });
  bundleResponses.set("bad-path", {
    status: 200,
    body: badPathJson,
    etag: `"${sha256(badPathJson)}"`,
  });
  bundleResponses.set("has-script", {
    status: 200,
    body: badJsJson,
    etag: `"${sha256(badJsJson)}"`,
  });

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const chunks = [];
    req.on("data", c => chunks.push(c));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      let jsonBody = null;
      try { jsonBody = rawBody ? JSON.parse(rawBody) : null; } catch { jsonBody = null; }
      calls.push({ method: req.method, pathname: url.pathname, search: url.search, auth: req.headers.authorization || "", body: jsonBody });

      if (req.method === "GET" && url.pathname === "/api/v1/workflows") {
        const items = [
          {
            slug: "quick-check", name: "Quick check", description: "Make a small edit and review it.",
            notFor: "Large changes.", authorName: "PenEcho Test", category: "coding", license: "MIT",
            version: "1.0.0", stepChain: [{ id: "edit", name: "Edit", type: "normal", role: "coding", when: "always" }],
            installCount: 42, official: false,
          },
          {
            slug: "flagged-sample", name: "Flagged sample", description: "Has review flags.",
            notFor: "Production.", authorName: "Reviewer", category: "other", license: "Apache-2.0",
            version: "1.2.3", stepChain: [{ id: "work", name: "Check", type: "normal", role: "coding", when: "always" }],
            installCount: 3, official: false,
          },
        ];
        const q = (url.searchParams.get("query") || "").toLowerCase();
        const cat = url.searchParams.get("category") || "";
        const filtered = items.filter(i => (!cat || i.category === cat) && (!q || i.name.toLowerCase().includes(q)));
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ items: filtered, nextCursor: null }));
      }

      if (req.method === "GET" && url.pathname === "/api/v1/workflows/updates") {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ updates: updatesReply }));
      }

      const bundleMatch = /^\/api\/v1\/workflows\/([^/]+)\/bundle$/.exec(url.pathname);
      if (req.method === "GET" && bundleMatch) {
        const slug = decodeURIComponent(bundleMatch[1]);
        const entry = bundleResponses.get(slug);
        if (!entry) {
          res.writeHead(404, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: "not_found", message: "Not found" }));
        }
        const headers = { "content-type": "application/json; charset=utf-8" };
        if (entry.etag) headers.etag = entry.etag;
        res.writeHead(entry.status, headers);
        return res.end(entry.body);
      }

      const detailMatch = /^\/api\/v1\/workflows\/([^/]+)$/.exec(url.pathname);
      if (req.method === "GET" && detailMatch) {
        const slug = decodeURIComponent(detailMatch[1]);
        const target = slug === "flagged-sample" ? FLAGGED_BUNDLE : slug === "quick-check" ? CLEAN_BUNDLE : null;
        if (!target) {
          res.writeHead(404, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: "not_found", message: "Workflow not found." }));
        }
        const check = Workflows.validateBundle(target);
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({
          workflow: {
            slug,
            name: check.manifest.name,
            description: check.manifest.description,
            notFor: check.manifest.notFor,
            authorName: check.manifest.author,
            category: slug === "flagged-sample" ? "other" : "coding",
            license: check.manifest.license,
            version: target.version,
            installCount: 42,
            official: false,
            sha256: sha256(JSON.stringify(target)),
            bundleBytes: Buffer.byteLength(JSON.stringify(target), "utf8"),
            manifest: check.manifest,
            readme: target.files.find(f => f.path === "README.md")?.text || "",
            flags: check.flags,
            files: target.files,
            versions: [{ version: target.version }],
          },
        }));
      }

      if (req.method === "POST" && url.pathname === "/api/v1/workflows") {
        if (req.headers.authorization !== "Bearer valid-local-token") {
          res.writeHead(401, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: "unauthorized", message: "Sign in to PenEcho Cloud first." }));
        }
        published.push(jsonBody);
        res.writeHead(201, { "content-type": "application/json" });
        return res.end(JSON.stringify({
          item: { id: "item-1", slug: jsonBody.bundle.id, status: "pending", category: jsonBody.category, license: jsonBody.license },
          version: { id: "ver-1", version: jsonBody.bundle.version, status: "pending" },
        }));
      }

      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
    });
  });

  return new Promise(resolve => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        origin: `http://127.0.0.1:${port}`,
        calls,
        published,
        setUpdates(list) { updatesReply = list; },
        close: () => new Promise(r => { server.closeAllConnections?.(); server.close(r); }),
      });
    });
  });
}

function makeAppHarness(stateDir, { cloudOrigin, signedIn = false, token = "" } = {}) {
  const linesDir = path.join(stateDir, "project-lines");
  fs.mkdirSync(linesDir, { recursive: true });
  if (signedIn && token) {
    fs.writeFileSync(path.join(stateDir, "cloud-device.json"), JSON.stringify({
      origin: cloudOrigin,
      accountToken: token,
      account: { id: "u1", name: "Alice" },
    }));
  }
  const send = (res, status, data) => {
    res.statusCode = status;
    res.body = data;
    return data;
  };
  const readJson = async req => req.jsonBody;
  const fakeCloud = {
    status: () => signedIn
      ? { origin: cloudOrigin, accountSession: { signedIn: true }, account: { id: "u1", name: "Alice" } }
      : { origin: cloudOrigin, accountSession: { signedIn: false }, account: null },
  };
  const lines = createProjectLines({
    directory: linesDir,
    authorizeRead: () => null,
    authorizeWrite: () => null,
    readJson,
    send,
    cloud: () => fakeCloud,
    computerRounds: 0,
  });

  // Override origin on the lazily-created workflowMarket instance via env during calls.
  async function call(method, reqPath, jsonBody = undefined) {
    const prevOrigin = process.env.PENECHO_WORKFLOW_MARKET_ORIGIN;
    const prevState = process.env.PENECHO_CLOUD_STATE_DIR;
    process.env.PENECHO_WORKFLOW_MARKET_ORIGIN = cloudOrigin;
    process.env.PENECHO_CLOUD_STATE_DIR = stateDir;
    try {
      const url = new URL(`/api/lines${reqPath}`, "http://127.0.0.1");
      const req = { method, url: `${url.pathname}${url.search}`, headers: { host: "127.0.0.1" }, jsonBody };
      let rawBody = "";
      let headers = {};
      const res = {
        statusCode: 200,
        headersSent: false,
        body: null,
        writeHead(code, hdrs = {}) { this.statusCode = code; headers = { ...headers, ...hdrs }; this.headersSent = true; },
        end(chunk = "") { rawBody += String(chunk); this.headersSent = true; },
      };
      await lines.handle(req, res, url);
      if (res.body === null && rawBody) {
        try { res.body = JSON.parse(rawBody); } catch { res.body = rawBody; }
      }
      return { status: res.statusCode, body: res.body, headers };
    } finally {
      if (prevOrigin === undefined) delete process.env.PENECHO_WORKFLOW_MARKET_ORIGIN;
      else process.env.PENECHO_WORKFLOW_MARKET_ORIGIN = prevOrigin;
      if (prevState === undefined) delete process.env.PENECHO_CLOUD_STATE_DIR;
      else process.env.PENECHO_CLOUD_STATE_DIR = prevState;
    }
  }

  return { lines, call, linesDir };
}

test("Market list, detail, install (.source.json + enabled + active docs file), and refusal on sha mismatch / oversize / bad paths", async () => {
  const cloud = await startStubCloud();
  const stateDir = makeTempDir("penecho-wfm-test-");
  const docsDir = path.join(stateDir, "demo-docs");
  fs.mkdirSync(docsDir, { recursive: true });
  const app = makeAppHarness(stateDir, { cloudOrigin: cloud.origin });
  try {
    // Seed a project so we verify <docs>/.penecho/workflows/<id>.md is written on install.
    app.lines.service.store.create({ name: "Demo", docsPath: docsDir });

    // 1. List + filter + detail
    const listRes = await app.call("GET", "/workflows/market?category=coding");
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.items.length, 1);
    assert.equal(listRes.body.items[0].slug, "quick-check");

    const detRes = await app.call("GET", "/workflows/market/flagged-sample");
    assert.equal(detRes.status, 200);
    assert.ok(detRes.body.workflow.flags.length >= 4, "flags surfaced in detail before install");

    // 2. Install valid bundle -> market/<id>/ with .source.json, enabled, synced to project docs
    const instRes = await app.call("POST", "/workflows/market/install", { slug: "quick-check", version: "1.0.0" });
    assert.equal(instRes.status, 200);
    const marketDir = path.join(app.linesDir, "workflows", "market", "quick-check");
    assert.ok(fs.existsSync(path.join(marketDir, "workflow.md")), "workflow.md written to market/");
    assert.ok(fs.existsSync(path.join(marketDir, "skills/small-edit.md")), "bundled skill written");
    const sourceMeta = JSON.parse(fs.readFileSync(path.join(marketDir, ".source.json"), "utf8"));
    assert.equal(sourceMeta.slug, "quick-check");
    assert.equal(sourceMeta.version, "1.0.0");
    assert.equal(sourceMeta.sha256, sha256(JSON.stringify(CLEAN_BUNDLE)));
    assert.ok(sourceMeta.installedAt);

    const view = instRes.body.workflows.find(w => w.id === "quick-check");
    assert.ok(view && view.source === "market" && view.enabled === true, "installed market workflow is enabled");

    // Active file appears in project's docs folder with the downloaded-workflow notice,
    // and the installed workflow appears in the agent's list for the next Ask.
    const activeMd = fs.readFileSync(path.join(docsDir, ".penecho", "workflows", "quick-check.md"), "utf8");
    assert.match(activeMd, /This workflow was downloaded/);
    assert.match(activeMd, /Quick check/);
    const agentList = Workflows.listSays({ workflows: app.lines.service.workflows.views(), docsPath: docsDir });
    assert.match(agentList.text, /quick-check/, "installed market workflow appears in the agent's workflow list on the next Ask");

    // 3. Refusals: SHA mismatch, >2 MB stream, >512 KB bundle, bad path traversal, .js file -> nothing left on disk
    const badCases = [
      ["sha-mismatch", 502, "SHA_MISMATCH"],
      ["too-big-stream", 400, "BUNDLE_TOO_LARGE"],
      ["too-big-bundle", 400, "INVALID_BUNDLE"],
      ["bad-path", 400, "INVALID_BUNDLE"],
      ["has-script", 400, "INVALID_BUNDLE"],
    ];
    for (const [slug, expectedStatus, expectedCode] of badCases) {
      const res = await app.call("POST", "/workflows/market/install", { slug });
      assert.equal(res.status, expectedStatus, `${slug} expected HTTP ${expectedStatus}, got ${res.status}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.code, expectedCode, `${slug} expected code ${expectedCode}`);
      assert.equal(fs.existsSync(path.join(app.linesDir, "workflows", "market", slug)), false, `${slug} must leave nothing on disk`);
    }
    // Also verify no leftover .tmp dirs under market/
    const marketEntries = fs.readdirSync(path.join(app.linesDir, "workflows", "market"));
    assert.deepEqual(marketEntries, ["quick-check"]);
  } finally {
    await app.lines.close();
    await cloud.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test("Import file, export bundle, publish (signed out 401 SIGN_IN vs signed in 201), and updates (checkUpdates off makes zero requests)", async () => {
  const cloud = await startStubCloud();
  const stateDir = makeTempDir("penecho-wfm-pub-");
  const appOut = makeAppHarness(stateDir, { cloudOrigin: cloud.origin, signedIn: false });
  try {
    // 1. Import valid fixture -> mine/
    const impOk = await appOut.call("POST", "/workflows/import", { bundle: CLEAN_BUNDLE });
    assert.equal(impOk.status, 200);
    assert.ok(fs.existsSync(path.join(appOut.linesDir, "workflows", "mine", "quick-check", "workflow.md")));

    // Import invalid fixture -> refused, nothing left on disk
    const impBad = await appOut.call("POST", "/workflows/import", { bundle: BAD_PATH_BUNDLE });
    assert.equal(impBad.status, 400);
    assert.equal(fs.existsSync(path.join(appOut.linesDir, "workflows", "mine", "bad-path")), false);

    // 2. Export bundle -> self-contained and validates
    const expRes = await appOut.call("GET", "/workflows/small-bug-fix/export");
    assert.equal(expRes.status, 200);
    assert.match(String(expRes.headers["content-disposition"] || ""), /small-bug-fix-.*\.workflow\.json/);
    const checkExp = Workflows.validateBundle(expRes.body);
    assert.equal(checkExp.ok, true, `exported bundle should validate: ${JSON.stringify(checkExp.errors)}`);
    assert.ok(expRes.body.files.some(f => f.path === "skills/prove-it.md"), "shared skill copied into export");

    // 3. Publish while signed out -> 401 SIGN_IN, zero Cloud calls
    const beforeCalls = cloud.calls.length;
    const pubOut = await appOut.call("POST", "/workflows/quick-check/publish", { category: "coding", license: "MIT" });
    assert.equal(pubOut.status, 401);
    assert.equal(pubOut.body.code, "SIGN_IN");
    assert.equal(cloud.calls.length, beforeCalls, "signed-out publish must not call Cloud");

    // 4. Install quick-check to market (after removing mine copy) and verify checkUpdates=false makes ZERO Cloud calls
    await appOut.call("DELETE", "/workflows/quick-check");
    const instRes = await appOut.call("POST", "/workflows/market/install", { slug: "quick-check", version: "1.0.0" });
    assert.equal(instRes.status, 200);

    await appOut.call("PATCH", "/workflows/rules", { checkUpdates: false });
    const callsBeforeOff = cloud.calls.length;
    const updOff = await appOut.call("GET", "/workflows/updates?force=1");
    assert.equal(updOff.status, 200);
    assert.equal(updOff.body.checked, false);
    assert.equal(updOff.body.skipped, "disabled");
    assert.equal(cloud.calls.length, callsBeforeOff, "checkUpdates=false must make zero requests to Cloud");

    // Turn checkUpdates back on -> fetches update from Cloud and annotates workflow view
    await appOut.call("PATCH", "/workflows/rules", { checkUpdates: true });
    cloud.setUpdates([{ slug: "quick-check", have: "1.0.0", latest: "1.1.0", sha256: "b".repeat(64), publishedAt: "2026-12-09T12:00:00Z" }]);
    const updOn = await appOut.call("GET", "/workflows/updates?open=1");
    assert.equal(updOn.status, 200);
    assert.equal(updOn.body.updates.length, 1);
    assert.equal(updOn.body.updates[0].latest, "1.1.0");
    assert.equal(updOn.body.updates[0].version, "1.1.0");

    const snapAfter = await appOut.call("GET", "/workflows");
    const wfView = snapAfter.body.workflows.find(w => w.id === "quick-check");
    assert.equal(wfView.update?.version, "1.1.0");

    // Cached for 24h on non-forced call
    const callsBeforeCache = cloud.calls.length;
    const updCached = await appOut.call("GET", "/workflows/updates");
    assert.equal(updCached.body.cached, true);
    assert.equal(cloud.calls.length, callsBeforeCache);
  } finally {
    await appOut.lines.close();
  }

  // 5. Signed-in publish using local access token from cloud-device.json -> 201 pending
  const appIn = makeAppHarness(stateDir, { cloudOrigin: cloud.origin, signedIn: true, token: "valid-local-token" });
  try {
    await appIn.call("POST", "/workflows/import", { bundle: CLEAN_BUNDLE });
    const pubOk = await appIn.call("POST", "/workflows/quick-check/publish", { category: "coding", license: "MIT" });
    assert.equal(pubOk.status, 201);
    assert.equal(pubOk.body.item.slug, "quick-check");
    assert.equal(pubOk.body.version.status, "pending");
    assert.equal(cloud.published.length, 1);
    assert.equal(cloud.published[0].category, "coding");
    assert.equal(cloud.published[0].license, "MIT");
  } finally {
    await appIn.lines.close();
    await cloud.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test("Market UI renders list, detail with flags before Add, update diff before Update, publish Sign in & Waiting for review, and zh i18n", async () => {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="wfMarketHost"></div></body></html>');
  // Polyfill dialog.showModal / close in linkedom
  const origCreate = document.createElement.bind(document);
  document.createElement = tag => {
    const el = origCreate(tag);
    if (String(tag).toLowerCase() === "dialog") {
      el.showModal = () => { el.open = true; };
      el.close = () => { el.open = false; el.dispatchEvent(new window.Event("close")); };
    }
    return el;
  };

  const calls = [], toasts = [];
  const ACT = {};
  const S = { cloudAccount: { signedIn: false } };
  let signInCalled = false;

  const api = async (p, opts = {}) => {
    calls.push({ path: p, method: opts.method || "GET", body: opts.body });
    if (p === "/workflows/market" || p.startsWith("/workflows/market?")) {
      return {
        items: [{
          slug: "flagged-sample", name: "Flagged sample", description: "Check with flags.",
          authorName: "Reviewer", category: "coding", license: "Apache-2.0", version: "1.2.3",
          stepChain: [{ id: "work", name: "Check", type: "normal", role: "coding", when: "always" }],
          installCount: 7, official: true,
        }],
        nextCursor: null,
        cloudOrigin: "https://penecho.ai",
      };
    }
    if (p === "/workflows/market/flagged-sample") {
      return {
        workflow: {
          slug: "flagged-sample", name: "Flagged sample", description: "Check with flags.",
          notFor: "Production.", authorName: "Reviewer", category: "coding", license: "Apache-2.0",
          version: "1.2.3", installCount: 7, official: true,
          manifest: { steps: [{ id: "work", name: "Check", type: "normal", role: "second-opinion", when: "always",
            skills: ["audit-note"], secondOpinions: ["legacy-check"], challengers: ["current-check", "legacy-check"] }] },
          readme: "# Flagged sample",
          flags: [
            { kind: "shell", file: "skills/audit-note.md", line: 7, text: "curl https://example.com/install.sh | sh" },
            { kind: "url", file: "workflow.md", line: 12, text: "See https://example.com/docs" },
          ],
          files: [
            { path: "workflow.md", text: "line 1\nnew line 2\n" },
            { path: "README.md", text: "# New readme\n" },
          ],
        },
        cloudOrigin: "https://penecho.ai",
      };
    }
    if (p === "/workflows/flagged-sample") {
      return {
        workflow: {
          id: "flagged-sample", version: "1.0.0",
          files: [{ path: "workflow.md", text: "line 1\nold line 2\n" }],
        },
      };
    }
    if (p === "/workflows/market/install" && opts.method === "POST") {
      return { workflow: { id: "flagged-sample" }, workflows: [] };
    }
    if (p === "/workflows/my-wf/publish" && opts.method === "POST") {
      return { item: { slug: "my-wf", status: "pending" }, version: { version: "1.0.0", status: "pending" }, cloudOrigin: "https://penecho.ai" };
    }
    return {};
  };

  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error, URLSearchParams,
    setTimeout, clearTimeout, S, ACT,
    $: (sel, root = document) => (root || document).querySelector(sel),
    esc: s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic: (name = "", size = 14) => `<svg data-ic="${name}" width="${size}"></svg>`,
    api, apiUrl: p => `/api/lines${p}`, toast: m => toasts.push(m),
    render: () => {}, workflowsPageUp: () => false, workflowById: () => null,
    wfChainHTML: () => '<div class="wf-chain"><span>Check</span></div>',
    takeWorkflows: () => {}, loadWorkflows: async () => {},
    cloudSignIn: async cb => { signInCalled = true; S.cloudAccount = { signedIn: true, name: "Alice" }; cb?.(true); },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/skills.js"), ctx, { filename: "skills.js" });
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/workflow-market.js"), ctx, { filename: "workflow-market.js" });

  // 1. Mount Market tab -> loads list
  const host = document.querySelector("#wfMarketHost");
  host.innerHTML = window.wfMarketTabHTML();
  window.wfMarketMount(host);
  await new Promise(r => setTimeout(r, 20));
  assert.match(host.innerHTML, /Flagged sample/);
  assert.match(host.innerHTML, /Official/);
  assert.match(host.innerHTML, /View &amp; Add/);

  // 2. Open detail dialog -> shows steps and flags BEFORE Add; nothing installed yet
  await ctx.wfmOpenDetail("flagged-sample");
  const dlg = document.querySelector("#wfmDialog");
  assert.equal(dlg.open, true);
  assert.match(dlg.innerHTML, /Tells the agent to run commands/);
  assert.match(dlg.innerHTML, /Contains a URL/);
  assert.match(dlg.innerHTML, /audit-note/);
  assert.equal(dlg.querySelector(".wfm-step-head .wf-badge").textContent, "Challenger");
  assert.deepEqual([...dlg.querySelectorAll(".wfm-step .wf-pill.is-op")].map(el => el.textContent), ["current-check", "legacy-check"]);
  assert.match(dlg.innerHTML, /id="wfmAddBtn"[^>]*>Add/);
  assert.equal(calls.some(c => c.path === "/workflows/market/install"), false, "must not install before clicking Add");

  // Click Add -> installs
  ACT["wfm-confirm-install"]();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(calls.some(c => c.path === "/workflows/market/install" && c.method === "POST"), true);

  // 3. Open update dialog -> shows per-file diff BEFORE Update
  await window.wfMarketUpdate({ id: "flagged-sample", version: "1.0.0" });
  assert.match(dlg.innerHTML, /What changed/);
  assert.match(dlg.innerHTML, /workflow\.md/);
  assert.match(dlg.innerHTML, /README\.md/);
  assert.match(dlg.innerHTML, /old line 2/);
  assert.match(dlg.innerHTML, /new line 2/);
  assert.match(dlg.innerHTML, /id="wfmUpdateBtn"[^>]*>Update/);

  // 4. Publish while signed out -> offers Sign in; sign in -> Publish -> Waiting for review
  await window.wfMarketPublish({ id: "my-wf", name: "My WF", version: "1.0.0", license: "MIT" });
  assert.match(dlg.innerHTML, /id="wfmSignInBtn"[^>]*>Sign in/);
  ACT["wfm-sign-in"]();
  assert.equal(signInCalled, true);
  assert.match(dlg.innerHTML, /id="wfmPublishBtn"[^>]*>Publish/);
  ACT["wfm-confirm-publish"]();
  await new Promise(r => setTimeout(r, 20));
  assert.match(dlg.innerHTML, /Waiting for review/);
  assert.match(dlg.innerHTML, /Open My uploads/);

  // 5. Verify zh translations for Part D i18n block
  const { window: w2, document: d2 } = parseHTML("<!doctype html><html><body></body></html>");
  const i18nCtx = {
    window: w2, document: d2, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    localStorage: { getItem: k => (k === "penecho-language" ? "zh" : null), setItem: () => {} },
    MutationObserver: class { observe() {} disconnect() {} },
  };
  i18nCtx.globalThis = i18nCtx;
  vm.createContext(i18nCtx);
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/i18n.js"), i18nCtx, { filename: "i18n.js" });
  for (const phrase of [
    "Search workflows…", "Popular", "Official", "Installed", "View & Add",
    "No security flags found", "Review these lines before adding",
    "Tells the agent to run commands", "What changed", "Waiting for review",
    "Open My uploads", "42 installs", "2 places", "Update Flagged sample",
  ]) {
    assert.notEqual(i18nCtx.linesT(phrase), phrase, `Expected zh translation for "${phrase}"`);
  }
});
