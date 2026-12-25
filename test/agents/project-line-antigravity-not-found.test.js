"use strict";
require("../helpers/safety.js");

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PassThrough } = require("node:stream");
const { test } = require("node:test");

const Activity = require("../../modules/agents/activity.js");
const Ask = require("../../modules/agents/ask.js");
const F = require("../../modules/projects/format.js");
const { Service, AGY_NOT_FOUND_RETRY_SCHEDULE_MS, nextAntigravityNotFoundRetry } = require("../../modules/lines/service.js");

function makeFakeChild(pid = 93001) {
  const child = new EventEmitter();
  child.pid = pid;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killed = false;
  child.kill = () => { child.killed = true; return true; };
  return child;
}

async function until(fn, label = "condition", ms = 5000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function makeFakeAcpChild(pid, { onPrompt, sessionId = "agy-acp-sess-1" }) {
  const child = makeFakeChild(pid);
  let buf = "";
  const send = msg => child.stdout.write(`${JSON.stringify(msg)}\n`);
  child.stdin.on("data", chunk => {
    buf += chunk.toString("utf8");
    for (;;) {
      const nl = buf.indexOf("\n");
      if (nl < 0) break;
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.method === "initialize") {
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion: 1,
            agentCapabilities: { sessionCapabilities: { resume: {} } },
          },
        });
      } else if (msg.method === "session/new") {
        send({ jsonrpc: "2.0", id: msg.id, result: { sessionId } });
      } else if (msg.method === "session/resume" || msg.method === "session/load") {
        send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: msg.params?.sessionId || sessionId } });
      } else if (msg.method === "session/prompt") {
        onPrompt(msg, send, child);
      } else if (msg.method === "session/close") {
        send({ jsonrpc: "2.0", id: msg.id, result: {} });
        setImmediate(() => child.emit("close", 0));
      }
    }
  });
  return child;
}

test("Antigravity NOT_FOUND retry schedule retries 4 times in 5 minutes (10s, 1m, 3m, 5m) then stops", () => {
  assert.deepEqual(AGY_NOT_FOUND_RETRY_SCHEDULE_MS, [10_000, 60_000, 180_000, 300_000]);

  const t0 = 1_700_000_000_000;
  // Failure 0 at t=0 -> retry 1 at t=10s (wait 10s)
  const r1 = nextAntigravityNotFoundRetry(null, t0);
  assert.equal(r1.attempt, 1);
  assert.equal(r1.of, 4);
  assert.equal(r1.waitMs, 10_000);
  assert.equal(r1.nextRetry.targetAt, t0 + 10_000);
  assert.equal(
    Activity.retryRow({ attempt: r1.attempt, of: r1.of, why: "Antigravity hit a transient HTTP 404 (NOT_FOUND)", waitMs: r1.waitMs }).text,
    "Antigravity hit a transient HTTP 404 (NOT_FOUND). Trying again in 10s (1 of 4).",
  );

  // Retry 1 fails at t=11s -> retry 2 at t=1m (wait 49s)
  const r2 = nextAntigravityNotFoundRetry(r1.nextRetry, t0 + 11_000);
  assert.equal(r2.attempt, 2);
  assert.equal(r2.of, 4);
  assert.equal(r2.waitMs, 49_000);
  assert.equal(r2.nextRetry.targetAt, t0 + 60_000);

  // Retry 2 fails at t=61s -> retry 3 at t=3m (wait 1m 59s)
  const r3 = nextAntigravityNotFoundRetry(r2.nextRetry, t0 + 61_000);
  assert.equal(r3.attempt, 3);
  assert.equal(r3.of, 4);
  assert.equal(r3.waitMs, 119_000);
  assert.equal(r3.nextRetry.targetAt, t0 + 180_000);
  assert.equal(
    Activity.retryRow({ attempt: r3.attempt, of: r3.of, why: "Antigravity hit a transient HTTP 404 (NOT_FOUND)", waitMs: 120_000 }).text,
    "Antigravity hit a transient HTTP 404 (NOT_FOUND). Trying again in 2m (3 of 4).",
  );

  // Retry 3 fails at t=181s -> retry 4 at t=5m (wait 1m 59s)
  const r4 = nextAntigravityNotFoundRetry(r3.nextRetry, t0 + 181_000);
  assert.equal(r4.attempt, 4);
  assert.equal(r4.of, 4);
  assert.equal(r4.waitMs, 119_000);
  assert.equal(r4.nextRetry.targetAt, t0 + 300_000);

  // Retry 4 fails -> stop retrying
  assert.equal(nextAntigravityNotFoundRetry(r4.nextRetry, t0 + 301_000), null);

  // If a retry ran past the next mark (e.g. 20 minutes later), still back off by the step gap rather than 0ms.
  const late = nextAntigravityNotFoundRetry(r1.nextRetry, t0 + 20 * 60_000);
  assert.equal(late.attempt, 2);
  assert.equal(late.waitMs, 50_000);
});

test("isAntigravityNotFoundError matches transient Google 404 formats and rejects unrelated errors", () => {
  assert.equal(Activity.isAntigravityNotFoundError("NOT_FOUND (code 404): Requested entity was not found."), true);
  assert.equal(
    Activity.isAntigravityNotFoundError("agent executor error: generating and executing: transport error (NotFound, HTTP 404): Requested entity was not found.: NOT_FOUND (code 404): Requested entity was not found."),
    true,
  );
  assert.equal(
    Activity.isAntigravityNotFoundError('{"error":{"code":404,"message":"Requested entity was not found.","status":"NOT_FOUND"}}'),
    true,
  );
  assert.equal(Activity.isAntigravityNotFoundError("HTTP 404: Requested entity was not found"), true);

  // Must not match local missing conversations, unrelated 404s, or quota limits.
  assert.equal(Activity.isAntigravityNotFoundError("conversation 40f668f3 not found"), false);
  assert.equal(Activity.isAntigravityNotFoundError("NOT_FOUND (code 404): file /tmp/missing.txt not found"), false);
  assert.equal(Activity.isAntigravityNotFoundError("You have reached your usage limit. NOT_FOUND (code 404): Requested entity was not found."), false);
  assert.equal(Activity.isAntigravityNotFoundError(""), false);
});

test("Antigravity ACP auto-resumes same session after transient NOT_FOUND (code 404) and finishes cleanly", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-404-acp-"));
  const stateDir = path.join(root, "state"), docsDir = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive: true });

  const calls = [];
  let attempt = 0;
  const agents = {
    available: () => [{ id: "antigravity", available: true, name: "Antigravity" }],
    classifier: () => null,
    command: (_id, opts) => ({
      command: "agy",
      args: ["acp"],
      cwd: opts.workdir,
      protocol: "acp",
      acp: { agent: "antigravity", cwd: opts.workdir, resume: opts.resume || null, additionalDirectories: [], autoApprovePermissions: true },
      dialect: "antigravity",
      steerMode: "live",
    }),
  };

  const service = new Service({
    directory: stateDir,
    agents,
    autoWatch: false,
    spawnFn: () => {
      const idx = ++attempt;
      return makeFakeAcpChild(93100 + idx, {
        sessionId: "agy-sess-404-recover",
        onPrompt(msg, send, child) {
          const text = msg.params?.prompt?.map(p => p.text || "").join("\n") || "";
          calls.push({ idx, sessionId: msg.params?.sessionId, text });
          if (idx === 1) {
            // Simulate an earlier interim reply followed by an ACP `⚠ NOT_FOUND (code 404)` executor error.
            send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: msg.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Working on the implementation..." } } } });
            send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: msg.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "\n⚠ NOT_FOUND (code 404): Requested entity was not found.\n" } } } });
            send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
            setImmediate(() => child.emit("close", 0));
          } else {
            send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: msg.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Finished cleanly after recovering from transient 404." } } } });
            send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
            setImmediate(() => child.emit("close", 0));
          }
        },
      });
    },
  });
  service.agyNotFoundRetryDelayMs = 0;
  service.antigravityRunState = () => (
    attempt >= 2
      ? { done: { answer: "Finished cleanly after recovering from transient 404.", at: Date.now() }, finalPlanner: true, pending: false, pendingTasks: [], unansweredWakeup: false, error: "" }
      : { done: null, finalPlanner: false, pending: false, pendingTasks: [], unansweredWakeup: false, error: "" }
  );
  t.after(() => { service.runs.clear(); service.close(); fs.rmSync(root, { recursive: true, force: true }); });

  const project = service.store.create({ name: "Agy404Acp", docsPath: docsDir });
  project.defaultAgent = "antigravity"; service.store.save();
  const created = await service.createTopic(project, { text: "Implement local matcher expansion", agent: "antigravity", kinds: ["ask", "work"], start: true });

  await until(() => {
    const doc = F.parseLine(service.readDoc(project, created.slug));
    return doc.status === "done" && !service.runs.size && !service.finishing.size;
  }, "ACP transient 404 auto-resumed and finished");

  assert.equal(calls.length, 2, "should retry once and succeed on second attempt");
  assert.equal(calls[0].sessionId, "agy-sess-404-recover");
  assert.equal(calls[1].sessionId, "agy-sess-404-recover", "retry should resume the exact same session");
  assert.match(calls[1].text, /transient HTTP 404 \(NOT_FOUND\)/);
  assert.doesNotMatch(calls[1].text, /Implement local matcher expansion/, "resumed retry must not re-send the original Ask");

  const rows = service.activity.load(project, created.slug)?.rows || [];
  assert.ok(rows.some(r => r.kind === "retry" && r.attempt === 1 && r.of === 4 && /404/.test(r.why)), "should record a retry activity row");
  const detail = service.store.readText(project, F.detailPath(created.slug, "work-1")).text;
  assert.match(detail, /Finished cleanly after recovering from transient 404\./);
});

test("Antigravity stream-json auto-resumes same session after transient NOT_FOUND (code 404)", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-404-sjson-"));
  const stateDir = path.join(root, "state"), docsDir = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive: true });

  const resumedIds = [];
  let attempt = 0;
  const agents = {
    available: () => [{ id: "antigravity", available: true, name: "Antigravity" }],
    classifier: () => null,
    command: (_id, opts) => {
      resumedIds.push(opts.resume || null);
      return { command: "agy", args: [], cwd: opts.workdir, stdin: true, input: "stream-json", dialect: "antigravity", steerMode: "live" };
    },
  };

  const service = new Service({
    directory: stateDir,
    agents,
    autoWatch: false,
    spawnFn: () => {
      const idx = ++attempt;
      const child = makeFakeChild(93200 + idx);
      setImmediate(() => {
        child.stdout.write(`${JSON.stringify({ event: "init", conversation_id: "conv-sjson-404" })}\n`);
        if (idx === 1) {
          child.stdout.write(`${JSON.stringify({ event: "result", result: { conversation_id: "conv-sjson-404", status: "ERROR", error: "transport error (NotFound, HTTP 404): Requested entity was not found." } })}\n`);
          child.emit("close", 1);
        } else {
          child.stdout.write(`${JSON.stringify({ event: "result", result: { conversation_id: "conv-sjson-404", status: "SUCCESS", response: "Recovered via stream-json." } })}\n`);
          child.emit("close", 0);
        }
      });
      return child;
    },
  });
  service.agyNotFoundRetryDelayMs = 0;
  service.antigravityRunState = () => null;
  t.after(() => { service.runs.clear(); service.close(); fs.rmSync(root, { recursive: true, force: true }); });

  const project = service.store.create({ name: "Agy404Sjson", docsPath: docsDir });
  project.defaultAgent = "antigravity"; service.store.save();
  const created = await service.createTopic(project, { text: "Run stream-json check", agent: "antigravity", kinds: ["ask", "work"], start: true });

  await until(() => {
    const doc = F.parseLine(service.readDoc(project, created.slug));
    return doc.status === "done" && !service.runs.size && !service.finishing.size;
  }, "stream-json transient 404 auto-resumed and finished");

  assert.deepEqual(resumedIds, [null, "conv-sjson-404"]);
  const detail = service.store.readText(project, F.detailPath(created.slug, "work-1")).text;
  assert.match(detail, /Recovered via stream-json\./);
});

test("Persistent Antigravity NOT_FOUND (code 404) retries 4 times on schedule then stops cleanly with the original error", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-404-cap-"));
  const stateDir = path.join(root, "state"), docsDir = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive: true });

  let attempt = 0;
  const startedAt = [];
  const agents = {
    available: () => [{ id: "antigravity", available: true, name: "Antigravity" }],
    classifier: () => null,
    command: (_id, opts) => ({
      command: "agy",
      args: ["acp"],
      cwd: opts.workdir,
      protocol: "acp",
      acp: { agent: "antigravity", cwd: opts.workdir, resume: opts.resume || null, additionalDirectories: [], autoApprovePermissions: true },
      dialect: "antigravity",
      steerMode: "live",
    }),
  };

  const service = new Service({
    directory: stateDir,
    agents,
    autoWatch: false,
    spawnFn: () => {
      const idx = ++attempt;
      startedAt.push(Date.now());
      return makeFakeAcpChild(93300 + idx, {
        sessionId: "agy-sess-404-perm",
        onPrompt(msg, send, child) {
          send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: msg.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "\n⚠ NOT_FOUND (code 404): Requested entity was not found.\n" } } } });
          send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
          setImmediate(() => child.emit("close", 0));
        },
      });
    },
  });
  // Scaled-down version of [10s, 1m, 3m, 5m] so the test verifies all 4 scheduled waits quickly.
  service.agyNotFoundRetryScheduleMs = [40, 120, 240, 360];
  service.antigravityRunState = () => ({ done: null, finalPlanner: false, pending: false, pendingTasks: [], unansweredWakeup: false, error: "" });
  t.after(() => { service.runs.clear(); service.close(); fs.rmSync(root, { recursive: true, force: true }); });

  const project = service.store.create({ name: "Agy404Cap", docsPath: docsDir });
  project.defaultAgent = "antigravity"; service.store.save();
  const created = await service.createTopic(project, { text: "Always 404", agent: "antigravity", kinds: ["ask", "work"], start: true });

  await until(() => {
    const doc = F.parseLine(service.readDoc(project, created.slug));
    return doc.status === "stopped" && !service.runs.size && !service.finishing.size;
  }, "persistent 404 stops after 4 retries");

  assert.equal(attempt, 5, "should run initial attempt plus 4 retries then stop");
  const retryRows = (service.activity.load(project, created.slug)?.rows || []).filter(r => r.kind === "retry");
  assert.deepEqual(retryRows.map(r => [r.attempt, r.of]), [[1, 4], [2, 4], [3, 4], [4, 4]]);
  assert.ok(startedAt[4] - startedAt[0] >= 320, `expected total backoff near 360ms, got ${startedAt[4] - startedAt[0]}ms`);
  const finalDoc = F.parseLine(service.readDoc(project, created.slug));
  assert.equal(finalDoc.status, "stopped");
  assert.equal(finalDoc.front.why, "NOT_FOUND (code 404): Requested entity was not found.");
});

test("Stopping a Work during Antigravity NOT_FOUND retry backoff cancels the retry cleanly", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-404-stop-"));
  const stateDir = path.join(root, "state"), docsDir = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive: true });

  let attempt = 0;
  const agents = {
    available: () => [{ id: "antigravity", available: true, name: "Antigravity" }],
    classifier: () => null,
    command: (_id, opts) => ({
      command: "agy",
      args: ["acp"],
      cwd: opts.workdir,
      protocol: "acp",
      acp: { agent: "antigravity", cwd: opts.workdir, resume: opts.resume || null, additionalDirectories: [], autoApprovePermissions: true },
      dialect: "antigravity",
      steerMode: "live",
    }),
  };

  const service = new Service({
    directory: stateDir,
    agents,
    autoWatch: false,
    spawnFn: () => {
      const idx = ++attempt;
      return makeFakeAcpChild(93400 + idx, {
        sessionId: "agy-sess-404-stop",
        onPrompt(msg, send, child) {
          send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: msg.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "\n⚠ NOT_FOUND (code 404): Requested entity was not found.\n" } } } });
          send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
          setImmediate(() => child.emit("close", 0));
        },
      });
    },
  });
  service.agyNotFoundRetryScheduleMs = [10_000, 60_000, 180_000, 300_000];
  service.antigravityRunState = () => ({ done: null, finalPlanner: false, pending: false, pendingTasks: [], unansweredWakeup: false, error: "" });
  t.after(() => { service.runs.clear(); service.close(); fs.rmSync(root, { recursive: true, force: true }); });

  const project = service.store.create({ name: "Agy404Stop", docsPath: docsDir });
  project.defaultAgent = "antigravity"; service.store.save();
  const created = await service.createTopic(project, { text: "Stop while backing off", agent: "antigravity", kinds: ["ask", "work"], start: true });

  await until(() => {
    const rows = service.activity.load(project, created.slug)?.rows || [];
    return rows.some(r => r.kind === "retry");
  }, "entered NOT_FOUND retry backoff");

  const activeRun = service.heldWorks(project, created.slug)[0];
  assert.equal(activeRun?.now, "Retrying in 10s (1 of 4)");

  await service.stopWork(project, created.slug);
  await until(() => !service.runs.size && !service.finishing.size && !service.startingWorks.size, "stopped cleanly");
  await new Promise(resolve => setTimeout(resolve, 150));

  assert.equal(attempt, 1, "must not launch retry attempt after Stop");
  const finalDoc = F.parseLine(service.readDoc(project, created.slug));
  assert.equal(finalDoc.status, "stopped");
});

test("askProject retries once when Antigravity fails with transient NOT_FOUND (code 404)", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-404-ask-"));
  const docsDir = path.join(root, "docs");
  fs.mkdirSync(docsDir, { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  let calls = 0;
  const service = {
    agents: {
      env: process.env,
      available: () => [{ id: "antigravity", available: true, name: "Antigravity" }],
      answerer: () => ({ command: "agy", args: [], cwd: docsDir, dialect: "antigravity", keeps: false }),
    },
    presets: {
      list: () => ({ default: "agy", presets: [{ id: "agy", agent: "antigravity", name: "Antigravity", available: true, answers: true }] }),
      get: () => ({ id: "agy", agent: "antigravity", name: "Antigravity", available: true, answers: true }),
      handOver: () => ({}),
    },
    stateOf: () => ({ lines: [] }),
    trunkOf: () => "",
    codePath: () => "",
    store: {
      listLines: () => [],
      listTopics: () => [],
      readText: () => ({ text: "" }),
      exists: () => false,
    },
  };

  const res = await Ask.askProject(
    service,
    { id: "p1", name: "Test", docsPath: docsDir },
    {
      question: "What is here?",
      preset: "agy",
      spawnFn: () => {
        const idx = ++calls;
        const child = makeFakeChild(93500 + idx);
        setImmediate(() => {
          if (idx === 1) {
            child.stdout.write(`${JSON.stringify({ event: "result", result: { status: "ERROR", error: "NOT_FOUND (code 404): Requested entity was not found." } })}\n`);
            child.emit("close", 1);
          } else {
            child.stdout.write(`${JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "Recovered ask answer." } })}\n`);
            child.emit("close", 0);
          }
        });
        return child;
      },
    },
  );

  assert.equal(calls, 2);
  assert.equal(res.answer, "Recovered ask answer.");
});
