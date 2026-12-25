require("../helpers/safety.js");
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const { createProjectLines } = require("../../modules/lines/http.js");
const { createAgents } = require("../../modules/agents/agents.js");
const L = require("../../modules/projects/layout.js");
const { fakeCloud, fakeConnector } = require("../helpers/fake-cloud-lines.js");

function mkDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Wrap fakeConnector so GET /api/v1/device-sync/line-projects/:key echoes stored project.summary (like live Cloud).
function hostAwareConnector(cloud) {
  const base = fakeConnector(cloud);
  const origRequest = base.cloudRequest.bind(base);
  base.cloudRequest = async (pathname, opts = {}) => {
    const res = await origRequest(pathname, opts);
    const m = /^\/api\/v1\/device-sync\/line-projects\/([^/?]+)(?:\?.*)?$/.exec(pathname);
    if (m && (!opts.method || opts.method === "GET") && res?.project) {
      const rec = cloud.projects.get(decodeURIComponent(m[1]));
      if (rec && Object.hasOwn(rec, "summary")) {
        res.project = { ...res.project, summary: rec.summary };
      }
    }
    return res;
  };
  return base;
}

function startHttpLines(t, stateDir, opts = {}) {
  const lines = createProjectLines({
    directory: stateDir,
    agents: createAgents({ env: { PATH: "" } }),
    serviceOptions: { autoWatch: false, schedules: false },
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
    ...opts,
  });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      const handled = await lines.handle(req, res, url);
      if (!handled && !res.writableEnded) {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "not found" }));
      }
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
    }
  });
  return new Promise(resolve => {
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      t.after(async () => {
        lines.close();
        await new Promise(done => server.close(() => done()));
      });
      resolve({ lines, server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

test("PE-940: project-index.sqlite stays unopened while foldersHeld=true and GET /api/lines/events streams ready without opening folders", async t => {
  const root = mkDir(t, "penecho-held-sse-");
  const stateDir = path.join(root, "state");
  const docsDir = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive: true });

  // Seed one project first, then restart with holdFolders: true.
  const seed = createProjectLines({
    directory: stateDir,
    agents: createAgents({ env: { PATH: "" } }),
    serviceOptions: { autoWatch: false, schedules: false },
    authorizeRead: () => null,
    authorizeWrite: () => null,
    readJson: async () => ({}),
    send: (res, c, d) => { res.writeHead(c); res.end(JSON.stringify(d)); },
  });
  seed.service.store.create({ name: "HeldProj", docsPath: docsDir });
  seed.close();
  fs.rmSync(path.join(stateDir, "project-index.sqlite"), { force: true });

  const { lines, baseUrl } = await startHttpLines(t, stateDir, { holdFolders: true });
  assert.equal(lines.service.foldersHeld, true);
  assert.equal(lines.service.projectIndex.isOpen(), false);
  assert.equal(fs.existsSync(path.join(stateDir, "project-index.sqlite")), false);

  // Connect to GET /api/lines/events while held: must stream ready event AND keep foldersHeld === true!
  const firstChunk = await new Promise((resolve, reject) => {
    const req = http.get(`${baseUrl}/api/lines/events`, res => {
      assert.equal(res.statusCode, 200);
      assert.match(String(res.headers["content-type"]), /text\/event-stream/);
      res.once("data", buf => {
        const text = buf.toString("utf8");
        req.destroy();
        resolve(text);
      });
    });
    req.on("error", reject);
  });

  assert.match(firstChunk, /event: ready/);
  assert.equal(lines.service.foldersHeld, true, "SSE connect must not break PE-940 foldersHeld gate");
  assert.equal(lines.service.projectIndex.isOpen(), false, "project-index.sqlite must stay unopened while held");
  assert.equal(fs.existsSync(path.join(stateDir, "project-index.sqlite")), false);

  // Opening folders and querying state populates project-index.sqlite cleanly.
  await lines.openFolders();
  assert.equal(lines.service.foldersHeld, false);
  const project = lines.service.store.projects[0];
  lines.service.stateOf(project);
  assert.equal(lines.service.projectIndex.isOpen(), true);
  assert.equal(fs.existsSync(path.join(stateDir, "project-index.sqlite")), true);
});

test("SSE streams coalesced line-updated events on write, serves paginated Archive and workflow HTTP APIs, and recovers from corrupted SQLite", async t => {
  const root = mkDir(t, "penecho-sse-proj-");
  const stateDir = path.join(root, "state");
  const docsDir = path.join(root, "docs");
  const codeDir = path.join(root, "code");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(codeDir, { recursive: true });

  const { lines, baseUrl } = await startHttpLines(t, stateDir);
  const project = lines.service.store.create({ name: "SseProj", docsPath: docsDir, codePath: codeDir });

  // Create 5 archived Lines so we can test paginated Archive API.
  for (let i = 1; i <= 5; i++) {
    const slug = `arch-${i}`;
    lines.service.store.writeText(project, `archive/lines/${slug}.md`, [
      "---",
      `id: PE-${i}`,
      "status: closed",
      `created: 2026-12-13 09:0${i}`,
      `updated: 2026-12-13 09:0${i}`,
      `archived: 2026-12-13 09:0${i}`,
      "---",
      "",
      `# Archived Task ${i}`,
      "",
    ].join("\n"));
  }
  lines.service.stateOf(project);

  // Test paginated Archive endpoint.
  const page1 = await fetch(`${baseUrl}/api/lines/projects/${encodeURIComponent(project.id)}/archive?limit=2&offset=0`).then(r => r.json());
  assert.equal(page1.items.length, 2);
  assert.equal(page1.total, 5);
  assert.equal(page1.hasMore, true);

  // Corrupt project-index.sqlite on disk mid-run and verify transparent recovery + rebuild!
  lines.service.projectIndex.close();
  fs.writeFileSync(path.join(stateDir, "project-index.sqlite"), "CORRUPTED-BYTES-NOT-SQLITE");
  const pageAfterCorrupt = await fetch(`${baseUrl}/api/lines/projects/${encodeURIComponent(project.id)}/archive?limit=3&offset=0`).then(r => r.json());
  assert.equal(pageAfterCorrupt.total, 5);
  assert.equal(pageAfterCorrupt.items.length, 3);

  // Flush any prior queued events before subscribing so we observe the fresh live-sse event cleanly.
  lines.service.eventBus.flush();

  // Test live SSE delivery + cleanup on disconnect.
  const received = [];
  const sseDone = new Promise((resolve, reject) => {
    const req = http.get(`${baseUrl}/api/lines/events?project=${encodeURIComponent(project.id)}`, res => {
      let buf = "";
      res.on("data", chunk => {
        buf += chunk.toString("utf8");
        if (buf.includes("event: ready") && received.length === 0) {
          received.push("ready");
          lines.service.store.writeText(project, L.linePath("live-sse"), "---\nid: PE-99\nstatus: working\n---\n\n# Live SSE\n");
        }
        if (buf.includes("event: line-updated") && buf.includes("live-sse")) {
          received.push("line-updated");
          req.destroy();
          resolve(buf);
        }
      });
    });
    req.on("error", err => { if (!received.includes("line-updated")) reject(err); });
  });

  const streamText = await sseDone;
  assert.match(streamText, /event: line-updated/);
  assert.match(streamText, /live-sse/);

  await new Promise(r => setTimeout(r, 40));
  assert.equal(lines.service.eventBus.clientCount(), 0);

  const workflowUrl = baseUrl + "/api/lines/workflows/coding";
  const patch = async review => {
    const res = await fetch(workflowUrl, { method:"PATCH", headers:{ "Content-Type":"application/json" },
      body:JSON.stringify({ steps:{ review } }) });
    assert.equal(res.status, 200);
    return res.json();
  };
  await patch({ agent:"local" });
  const list = await patch({ disabledChallengers:["memory"] });
  const coding = list.workflows.find(w => w.id === "coding");
  assert.equal(coding.source, "shipped");
  assert.deepEqual(coding.chain.find(s => s.id === "review").disabledChallengers, ["memory"]);
  const detail = (await (await fetch(workflowUrl)).json()).workflow;
  const review = detail.steps.find(s => s.id === "review");
  assert.equal(review.agent, "local");
  assert.deepEqual(review.disabledChallengers, ["memory"]);
  for (const route of ["promises", "evidence", "evidence/recheck"]) {
    const response = await fetch(baseUrl + "/api/lines/projects/" + project.id + "/" + route,
      { method:route.includes("/") ? "POST" : "GET" });
    assert.equal(response.status, 404, route);
  }
});

test("HTTP Cloud takeover forwards takeover flag on BOTH /cloud/projects/:key/copy and /projects/:id/cloud", async t => {
  const root = mkDir(t, "penecho-http-takeover-");
  const cloud = await fakeCloud();
  t.after(() => cloud.close());

  const stateA = path.join(root, "state-a");
  const docsA = path.join(root, "docs-a");
  const stateB = path.join(root, "state-b");
  const copyFolderB = path.join(root, "copy-b");
  fs.mkdirSync(stateA, { recursive: true });
  fs.mkdirSync(stateB, { recursive: true });

  const connA = hostAwareConnector(cloud);
  const connB = hostAwareConnector(cloud);
  const { lines: linesA, baseUrl: urlA } = await startHttpLines(t, stateA, {
    cloud: () => connA,
    computerRounds: 0,
    serviceOptions: { autoWatch: false, schedules: false, cloudView: false, cloudScope: false },
  });
  const { lines: linesB, baseUrl: urlB } = await startHttpLines(t, stateB, {
    cloud: () => connB,
    computerRounds: 0,
    serviceOptions: { autoWatch: false, schedules: false, cloudView: false, cloudScope: false },
  });

  const projA = linesA.service.store.create({ name: "SharedCloudProj", docsPath: docsA });
  linesA.service.store.writeText(projA, "notes/plan.md", "From Computer A\n");
  const syncA = await fetch(`${urlA}/api/lines/projects/${encodeURIComponent(projA.id)}/cloud`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sync: true }),
  });
  const syncAText = await syncA.text();
  assert.equal(syncA.status, 200, syncAText);
  const idA = linesA.computer.id();
  const idB = linesB.computer.id();
  assert.notEqual(idA, idB);
  assert.equal(cloud.projects.get(projA.id).summary?.syncHost?.computerId, idA);

  // 1. POST /api/lines/cloud/projects/:key/copy WITHOUT takeover -> 409 SYNC_BOUND_ELSEWHERE
  const copyDenied = await fetch(`${urlB}/api/lines/cloud/projects/${encodeURIComponent(projA.id)}/copy`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ folder: copyFolderB }),
  });
  const copyDeniedJson = await copyDenied.json();
  assert.equal(copyDenied.status, 409);
  assert.equal(copyDeniedJson.code, "SYNC_BOUND_ELSEWHERE");
  assert.equal(copyDeniedJson.boundTo?.computerId, idA);
  assert.match(String(copyDeniedJson.error || ""), /currently syncing on/i, "409 error field carries human-readable message");

  // 2. POST /api/lines/cloud/projects/:key/copy WITH takeover: true -> 200 OK & transfers syncHost to B!
  const copyAllowed = await fetch(`${urlB}/api/lines/cloud/projects/${encodeURIComponent(projA.id)}/copy`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ folder: copyFolderB, takeover: true }),
  });
  const copyAllowedJson = await copyAllowed.json();
  assert.equal(copyAllowed.status, 200);
  assert.ok(copyAllowedJson.project?.id);
  assert.equal(cloud.projects.get(projA.id).summary?.syncHost?.computerId, idB);

  // Computer A's next sync auto-pauses cleanly with sync_taken_over!
  const staleRes = await linesA.cloudShare.syncNow(projA);
  assert.equal(staleRes.takenOver, true);
  assert.equal(projA.cloud.sync, false);

  // 3. POST /api/lines/projects/:id/cloud WITHOUT takeover on A -> 409 SYNC_BOUND_ELSEWHERE
  const syncDeniedA = await fetch(`${urlA}/api/lines/projects/${encodeURIComponent(projA.id)}/cloud`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sync: true }),
  });
  const syncDeniedAJson = await syncDeniedA.json();
  assert.equal(syncDeniedA.status, 409);
  assert.equal(syncDeniedAJson.code, "SYNC_BOUND_ELSEWHERE");
  assert.equal(syncDeniedAJson.boundTo?.computerId, idB);
  assert.match(String(syncDeniedAJson.error || ""), /currently syncing on/i);

  // 4. POST /api/lines/projects/:id/cloud WITH takeover: true on A -> 200 OK & re-claims syncHost for A!
  const syncAllowedA = await fetch(`${urlA}/api/lines/projects/${encodeURIComponent(projA.id)}/cloud`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sync: true, takeover: true }),
  });
  assert.equal(syncAllowedA.status, 200);
  assert.equal(cloud.projects.get(projA.id).summary?.syncHost?.computerId, idA);
});

test("SSE /api/lines/events streams live activity events on ActivityLog mutation", async t => {
  const root = mkDir(t, "penecho-sse-activity-");
  const stateDir = path.join(root, "state");
  const docsDir = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive: true });
  const { lines, baseUrl } = await startHttpLines(t, stateDir);
  const project = lines.service.store.create({ name: "ActProj", docsPath: docsDir });

  const activityFrame = await new Promise((resolve, reject) => {
    const req = http.get(`${baseUrl}/api/lines/events?project=${encodeURIComponent(project.id)}`, res => {
      let buf = "";
      let triggered = false;
      res.on("data", chunk => {
        buf += chunk.toString("utf8");
        if (!triggered && /event: ready/.test(buf)) {
          triggered = true;
          lines.service.activity.add(project, "live-task", { kind: "note", text: "Running check", step: "work-1" });
        }
        if (/event: activity/.test(buf)) {
          req.destroy();
          resolve(buf);
        }
      });
    });
    req.on("error", reject);
    setTimeout(() => { req.destroy(); reject(new Error("Timed out waiting for SSE activity event")); }, 4000).unref();
  });

  assert.match(activityFrame, /event: activity/);
  assert.match(activityFrame, /"slug":"live-task"/);
});
