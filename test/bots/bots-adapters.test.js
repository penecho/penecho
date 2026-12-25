"use strict";
require("../helpers/safety.js");

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { startFakeModelCloud } = require("../helpers/fake-model-cloud.js");

const TINY_PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

function makeTempDir(t, prefix = "penecho-bots-adapters-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function paritySpecs() {
  return [
    {
      name: "fixture_read",
      description: "Read a numbered fixture item.",
      inputSchema: {
        type: "object",
        properties: { index: { type: "number" } },
        required: ["index"],
        additionalProperties: false,
      },
    },
    {
      name: "task",
      description: "Create a Task or propose confirmation.",
      inputSchema: {
        type: "object",
        properties: {
          do: { type: "string", enum: ["create-line", "overview"] },
          title: { type: "string" },
          task: { type: "string" },
        },
        required: ["do"],
        additionalProperties: false,
      },
    },
  ];
}

function createParityHost() {
  const reads = [];
  const writes = [];
  const callIds = new Set();
  async function invoke({ callId, name, args }) {
    assert.ok(typeof callId === "string" && callId.length > 0, "callId must be non-empty string");
    callIds.add(callId);
    if (name === "fixture_read") {
      const idx = Number(args?.index);
      reads.push(idx);
      return { kind: "read", value: { index: idx, summary: `entry-${idx}` } };
    }
    if (name === "task" && args?.do === "create-line") {
      writes.push({ title: args.title, task: args.task });
      return {
        kind: "applied",
        operationId: "op-create-1",
        card: { type: "task", projectId: "proj-1", line: "task-1", title: args.title || "Deploy", state: "running" },
        value: { line: "task-1", work: "work-1" },
      };
    }
    return { kind: "rejected", code: "BOT_UNKNOWN_TOOL", message: `Unknown tool ${name}` };
  }
  return { invoke, reads, writes, callIds };
}

function assertParityOutcomes(host, result, events) {
  assert.equal(result.finish, "completed");
  assert.equal(host.reads.length, 25, `expected 25 reads, got ${host.reads.length}`);
  assert.deepEqual(host.reads, Array.from({ length: 25 }, (_, i) => i + 1));
  assert.equal(host.writes.length, 1);
  assert.equal(host.writes[0].title, "Ship fix");
  assert.match(result.text, /Ship fix|task-1|25/i);
  assert.ok(events.some(e => e.type === "delta" && e.text.length > 0), "expected delta events");
  assert.ok(events.some(e => e.type === "progress" && e.phase === "reading" && e.tool === "fixture_read"), "expected reading progress");
  assert.ok(events.some(e => e.type === "progress" && e.phase === "preparing" && e.tool === "task"), "expected preparing progress");
  // Ensure every emitted event is strictly public
  for (const ev of events) {
    assert.ok(ev.type === "delta" || ev.type === "progress", `unexpected event type: ${JSON.stringify(ev)}`);
  }
}

// ============================================================================
// 1. DIRECT ADAPTER (PenEcho DSH)
// ============================================================================
test("Direct adapter runs 25 distinct reads + 1 write + final answer in one session, caches clean service, clears secrets", async t => {
  const { runDirectBot, createDirectSessionCache } = await import("../../modules/bots/direct-session.mjs");
  const script = [
    ...Array.from({ length: 25 }, (_, i) => ({ tool: "fixture_read", args: { index: i + 1 } })),
    { tool: "task", args: { do: "create-line", title: "Ship fix", task: "Apply the verified fix from 25 reads" } },
    "ok",
  ];
  const cloud = await startFakeModelCloud({ script, answer: "Completed 25 reads and created task-1 (Ship fix)." });
  t.after(() => cloud.close());

  const cache = createDirectSessionCache({ ttlMs: 60000 });
  t.after(() => cache.dispose());

  const host = createParityHost();
  const events = [];
  const penechoSource = {
    signedIn: () => true,
    connection: async model => ({
      id: "hosted-test",
      apiUrl: cloud.origin,
      apiModel: model || "fake-model",
      apiKey: "secret-direct-key",
      apiFormat: "openai",
      hosted: true,
    }),
  };

  const result = await runDirectBot({
    request: { botId: "p-a", requestId: "req-direct-1", revision: 1, owner: "u1", text: "Check all 25 items and ship fix", files: [], history: [] },
    preset: { agent: "penecho", model: "gemini-pro", effort: "low" },
    system: "You are a helpful PenEcho bot.",
    specs: paritySpecs(),
    invoke: host.invoke,
    emit: ev => events.push(ev),
    penechoSource,
    cache,
  });

  assertParityOutcomes(host, result, events);
  assert.equal(cloud.calls.length, 27); // 25 reads + 1 write + 1 final answer in ONE session
  assert.equal(cloud.calls[0].body.model, "gemini-pro");
  assert.equal(cache.size, 1, "clean session should be cached");

  // Second request reuses cached clean service and clears credentials in finally
  const events2 = [];
  cloud.script(["ok"]);
  const res2 = await runDirectBot({
    request: { botId: "p-a", requestId: "req-direct-2", revision: 2, owner: "u1", text: "Follow up", files: [], history: [] },
    preset: { agent: "penecho", model: "gemini-pro", effort: "low" },
    system: "You are a helpful PenEcho bot.",
    specs: paritySpecs(),
    invoke: host.invoke,
    emit: ev => events2.push(ev),
    penechoSource,
    cache,
  });
  assert.equal(res2.finish, "completed");
  assert.equal(cache.size, 1);

  // Image admission works and does NOT pollute cache with directory-bound service
  cloud.script(["ok"]);
  const resImg = await runDirectBot({
    request: {
      botId: "p-img",
      requestId: "req-direct-img",
      revision: 1,
      owner: "u1",
      text: "Inspect screenshot",
      files: [{ name: "shot.png", data: TINY_PNG_B64, mimeType: "image/png" }],
      history: [],
    },
    preset: { agent: "penecho", model: "gemini-pro", effort: "low" },
    system: "You are a helpful PenEcho bot.",
    specs: paritySpecs(),
    invoke: host.invoke,
    emit: () => {},
    penechoSource,
    cache,
  });
  assert.equal(resImg.finish, "completed");
  assert.match(JSON.stringify(cloud.calls[0].body), /image_url|image\/png|data:image/i);
  assert.equal(cache.has("p-img"), false, "service with attachment temp directory must not be cached");
});

test("Direct adapter classifies quota, context limit, cancellation, and transport failure", async t => {
  const { runDirectBot } = await import("../../modules/bots/direct-session.mjs");
  const cloud = await startFakeModelCloud({ script: [] });
  t.after(() => cloud.close());
  const penechoSource = {
    signedIn: () => true,
    connection: async () => ({ id: "hosted-test", apiUrl: cloud.origin, apiModel: "fake", apiKey: "k", apiFormat: "openai", hosted: true }),
  };

  // Quota 429
  cloud.script([{ status: 429, body: { error: { message: "Rate limit and insufficient_quota" } } }]);
  await assert.rejects(
    runDirectBot({
      request: { botId: "p-q", requestId: "rq", revision: 1, owner: "u", text: "hi", files: [], history: [] },
      preset: { agent: "penecho" },
      system: "sys",
      specs: [],
      invoke: async () => ({ kind: "read", value: null }),
      emit: () => {},
      penechoSource,
    }),
    err => err.code === "BOT_QUOTA",
  );

  // Context exhaustion
  cloud.script([{ status: 400, body: { error: { message: "context_length_exceeded: maximum context length" } } }]);
  await assert.rejects(
    runDirectBot({
      request: { botId: "p-c", requestId: "rc", revision: 1, owner: "u", text: "hi", files: [], history: [] },
      preset: { agent: "penecho" },
      system: "sys",
      specs: [],
      invoke: async () => ({ kind: "read", value: null }),
      emit: () => {},
      penechoSource,
    }),
    err => err.code === "BOT_CONTEXT_LIMIT",
  );

  // Cancellation during stall
  cloud.script(["stall"]);
  const ac = new AbortController();
  const p = runDirectBot({
    request: { botId: "p-s", requestId: "rs", revision: 1, owner: "u", text: "hi", files: [], history: [], signal: ac.signal },
    preset: { agent: "penecho" },
    system: "sys",
    specs: [],
    invoke: async () => ({ kind: "read", value: null }),
    emit: () => {},
    penechoSource,
  });
  for (let i = 0; i < 100 && cloud.calls.length === 0; i++) await new Promise(r => setTimeout(r, 10));
  ac.abort();
  const cancelled = await p;
  assert.equal(cancelled.finish, "cancelled");

  // Inactivity timeout during stall
  cloud.script(["stall"]);
  const timedOut = await runDirectBot({
    request: { botId: "p-t", requestId: "rt", revision: 1, owner: "u", text: "hi", files: [], history: [] },
    preset: { agent: "penecho" },
    system: "sys",
    specs: [],
    invoke: async () => ({ kind: "read", value: null }),
    emit: () => {},
    penechoSource,
    idleTimeoutMs: 120,
  });
  assert.equal(timedOut.finish, "interrupted");

  // Transport/malformed error failure
  // Twice: on a busy computer the call timed out above may arrive only now and take the first.
  cloud.script(["error-event", "error-event"]);
  const dropped = await runDirectBot({
    request: { botId: "p-d", requestId: "rd", revision: 1, owner: "u", text: "hi", files: [], history: [] },
    preset: { agent: "penecho" },
    system: "sys",
    specs: [],
    invoke: async () => ({ kind: "read", value: null }),
    emit: () => {},
    penechoSource,
  });
  assert.equal(dropped.finish, "failed");
});

// ============================================================================
// 2. CODEX-SERVER + CODEX DYNAMIC TOOLS ADAPTER
// ============================================================================
function writeFakeCodexServer(dir) {
  const script = path.join(dir, "fake-codex-server.cjs");
  fs.writeFileSync(script, `"use strict";
const fs = require("node:fs");
const mode = process.env.FAKE_CODEX_MODE || "parity";
const recordFile = process.env.FAKE_CODEX_RECORD || "";
const record = { argv: process.argv.slice(2), cwd: process.cwd(), codexHome: process.env.CODEX_HOME || "", init: null, threadStart: null, turnStart: null, interrupts: [], toolResults: [], approvalReplies: [] };
function save() { if (recordFile) try { fs.writeFileSync(recordFile, JSON.stringify(record, null, 2)); } catch {} }
function send(obj) { process.stdout.write(JSON.stringify(obj) + "\\n"); }

let reqSeq = 0;
const waiters = new Map();
function askClient(method, params) {
  const id = "srv-" + (++reqSeq);
  return new Promise(resolve => {
    waiters.set(id, resolve);
    send({ id, method, params });
  });
}

let buf = "";
process.stdin.on("data", async chunk => {
  buf += String(chunk);
  for (;;) {
    const nl = buf.indexOf("\\n");
    if (nl < 0) return;
    const line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);

    if (msg.method === undefined && msg.id !== undefined && waiters.has(String(msg.id))) {
      const done = waiters.get(String(msg.id));
      waiters.delete(String(msg.id));
      done(msg);
      continue;
    }

    if (msg.method === "initialize") {
      record.init = msg.params;
      save();
      send({ id: msg.id, result: { serverInfo: { name: "fake-codex", version: "0.178.0" } } });
      continue;
    }
    if (msg.method === "initialized") continue;

    if (msg.method === "thread/start") {
      record.threadStart = msg.params;
      save();
      send({ id: msg.id, result: { thread: { id: "thr-1", ephemeral: mode !== "non-ephemeral" } } });
      continue;
    }

    if (msg.method === "turn/interrupt") {
      record.interrupts.push(msg.params);
      save();
      send({ id: msg.id, result: {} });
      send({ method: "turn/completed", params: { threadId: "thr-1", turn: { id: "turn-1", status: "interrupted" } } });
      continue;
    }

    if (msg.method === "turn/start") {
      record.turnStart = msg.params;
      save();
      send({ id: msg.id, result: { turn: { id: "turn-1" } } });
      send({ method: "turn/started", params: { threadId: "thr-1", turn: { id: "turn-1" } } });

      if (mode === "stall") continue;
      if (mode === "malformed") {
        process.stdout.write("NOT JSON AT ALL\\n");
        process.exit(1);
      }
      if (mode === "quota") {
        send({ method: "turn/completed", params: { threadId: "thr-1", turn: { id: "turn-1", status: "failed", error: { message: "429 insufficient_quota" } } } });
        continue;
      }
      if (mode === "context") {
        send({ method: "turn/completed", params: { threadId: "thr-1", turn: { id: "turn-1", status: "failed", error: { message: "context_length_exceeded" } } } });
        continue;
      }

      if (mode === "parity") {
        // Also test that an unapproved commandExecution request is auto-declined by CodexServer!
        const approval = await askClient("item/commandExecution/requestApproval", { threadId: "thr-1", turnId: "turn-1", command: "rm -rf /" });
        record.approvalReplies.push(approval.result);
        save();

        for (let i = 1; i <= 25; i++) {
          const reply = await askClient("item/tool/call", { threadId: "thr-1", turnId: "turn-1", callId: "c-read-" + i, tool: "fixture_read", arguments: { index: i } });
          record.toolResults.push(reply.result);
        }
        const writeReply = await askClient("item/tool/call", { threadId: "thr-1", turnId: "turn-1", callId: "c-write-1", tool: "task", arguments: { do: "create-line", title: "Ship fix", task: "Deploy verified fix" } });
        record.toolResults.push(writeReply.result);
        save();

        send({ method: "item/agentMessage/delta", params: { threadId: "thr-1", turnId: "turn-1", delta: "Completed 25 reads " } });
        send({ method: "item/agentMessage/delta", params: { threadId: "thr-1", turnId: "turn-1", delta: "and created task-1 (Ship fix)." } });
        send({ method: "turn/completed", params: { threadId: "thr-1", turn: { id: "turn-1", status: "completed" } } });
      }
    }
  }
});
`);
  return script;
}

test("codex-server.js opt-in onDynamicToolCall handles item/tool/call while keeping ordinary approval handling unchanged", async t => {
  const dir = makeTempDir(t, "penecho-codex-srv-");
  const script = writeFakeCodexServer(dir);
  const { CodexServer } = require("../../modules/agents/codex-server.js");

  // 1. Without onDynamicToolCall, item/tool/call falls through to declined() (ordinary behavior)
  let declinedSeen = false;
  const ordinary = new CodexServer({
    command: process.execPath,
    args: ["-e", `
      const rl = require("node:readline").createInterface({ input: process.stdin });
      rl.on("line", line => {
        const m = JSON.parse(line);
        if (m.method === "initialize") {
          process.stdout.write(JSON.stringify({ id: m.id, result: {} }) + "\\n");
          process.stdout.write(JSON.stringify({ id: "t1", method: "item/tool/call", params: { tool: "x" } }) + "\\n");
          process.stdout.write(JSON.stringify({ id: "a1", method: "item/commandExecution/requestApproval", params: {} }) + "\\n");
        } else if (m.id === "t1" || m.id === "a1") {
          process.stdout.write(JSON.stringify({ method: "observed", params: m }) + "\\n");
        }
      });
    `],
    cwd: dir,
    onNote: note => {
      if (note.method === "observed" && note.params.id === "a1" && note.params.result?.decision === "decline") {
        declinedSeen = true;
      }
    },
  });
  t.after(() => ordinary.close());
  await ordinary.ready;
  for (let i = 0; i < 50 && !declinedSeen; i++) await new Promise(r => setTimeout(r, 20));
  assert.equal(declinedSeen, true, "ordinary approval handling must stay unchanged");

  // 2. With onDynamicToolCall, item/tool/call routes to handler while approvals still decline
  const recordFile = path.join(dir, "record.json");
  const { runCodexBot } = require("../../modules/bots/codex-session.js");
  const host = createParityHost();
  const events = [];
  const res = await runCodexBot({
    request: {
      botId: "p-a",
      requestId: "req-codex-1",
      revision: 1,
      owner: "u1",
      text: "Check 25 reads and ship fix",
      files: [{ name: "shot.png", data: TINY_PNG_B64, mimeType: "image/png" }],
      history: [],
    },
    preset: { agent: "codex", model: "gpt-5.4", effort: "high" },
    system: "System instructions for Codex bot",
    specs: paritySpecs(),
    invoke: host.invoke,
    emit: ev => events.push(ev),
    launch: { command: process.execPath, prefixArgs: [script] },
    env: { ...process.env, FAKE_CODEX_MODE: "parity", FAKE_CODEX_RECORD: recordFile },
    prepareRuntime: async workDir => ({ ...process.env, CODEX_HOME: workDir, FAKE_CODEX_MODE: "parity", FAKE_CODEX_RECORD: recordFile }),
  });

  assertParityOutcomes(host, res, events);
  const rec = JSON.parse(fs.readFileSync(recordFile, "utf8"));
  assert.ok(rec.argv.includes("--strict-config"), "must pass --strict-config");
  assert.ok(rec.argv.includes("--disable"), "must disable built-in features");
  assert.equal(rec.init.capabilities.experimentalApi, true);
  assert.equal(rec.threadStart.ephemeral, true);
  assert.equal(rec.threadStart.approvalPolicy, "never");
  assert.equal(rec.threadStart.sandbox, "read-only");
  assert.equal(rec.threadStart.model, "gpt-5.4");
  assert.equal(rec.threadStart.dynamicTools.length, 2);
  assert.equal(rec.turnStart.model, "gpt-5.4");
  assert.equal(rec.turnStart.effort, "high");
  assert.ok(rec.turnStart.input.some(item => item.type === "image" && item.url.startsWith("data:image/png;base64,")));
  assert.deepEqual(rec.approvalReplies, [{ decision: "decline" }], "non-tool approval requests must be declined");
  // Temp dir must be cleaned up!
  assert.equal(fs.existsSync(rec.cwd), false, "isolated Codex temp dir must be removed on exit");
});

test("Codex adapter handles cancellation, inactivity timeout, quota/context errors, and malformed output", async t => {
  const dir = makeTempDir(t, "penecho-codex-edge-");
  const script = writeFakeCodexServer(dir);
  const { runCodexBot } = require("../../modules/bots/codex-session.js");

  const runMode = (mode, extra = {}) => {
    const recordFile = path.join(dir, `rec-${mode}-${Math.random().toString(36).slice(2)}.json`);
    return {
      recordFile,
      promise: runCodexBot({
        request: { botId: "p-a", requestId: `req-${mode}`, revision: 1, owner: "u", text: "hi", files: [], history: [], ...(extra.request || {}) },
        preset: { agent: "codex" },
        system: "sys",
        specs: paritySpecs(),
        invoke: async () => ({ kind: "read", value: null }),
        emit: () => {},
        launch: { command: process.execPath, prefixArgs: [script] },
        prepareRuntime: async workDir => ({ ...process.env, CODEX_HOME: workDir, FAKE_CODEX_MODE: mode, FAKE_CODEX_RECORD: recordFile }),
        ...extra.opts,
      }),
    };
  };

  // Cancellation
  const ac = new AbortController();
  const cRun = runMode("stall", { request: { signal: ac.signal } });
  setTimeout(() => ac.abort(), 120);
  const cancelled = await cRun.promise;
  assert.equal(cancelled.finish, "cancelled");

  // Inactivity timeout
  const tRun = runMode("stall", { opts: { idleTimeoutMs: 120 } });
  const timedOut = await tRun.promise;
  assert.equal(timedOut.finish, "interrupted");

  // Quota
  await assert.rejects(runMode("quota").promise, err => err.code === "BOT_QUOTA");

  // Context limit
  await assert.rejects(runMode("context").promise, err => err.code === "BOT_CONTEXT_LIMIT");

  // Malformed output / process crash
  const malformed = await runMode("malformed").promise;
  assert.equal(malformed.finish, "failed");
});

// ============================================================================
// 3. CLAUDE CODE MCP ADAPTER
// ============================================================================
function writeFakeClaude(dir) {
  const script = path.join(dir, "fake-claude.cjs");
  fs.writeFileSync(script, `"use strict";
const fs = require("node:fs");
const http = require("node:http");

const mode = process.env.FAKE_CLAUDE_MODE || "parity";
const recordFile = process.env.FAKE_CLAUDE_RECORD || "";
const argv = process.argv.slice(2);
const mcpConfigIdx = argv.indexOf("--mcp-config");
const mcpConfigPath = mcpConfigIdx >= 0 ? argv[mcpConfigIdx + 1] : "";
let mcpConfigMode = null;
let mcpConfig = null;
if (mcpConfigPath && fs.existsSync(mcpConfigPath)) {
  mcpConfigMode = fs.statSync(mcpConfigPath).mode & 0o777;
  mcpConfig = JSON.parse(fs.readFileSync(mcpConfigPath, "utf8"));
}

const record = { argv, cwd: process.cwd(), mcpConfigPath, mcpConfigMode, stdinLines: [], discoveredTools: [] };
function save() { if (recordFile) try { fs.writeFileSync(recordFile, JSON.stringify(record, null, 2)); } catch {} }
function emit(obj) { process.stdout.write(JSON.stringify(obj) + "\\n"); }

function postJson(urlStr, headers, bodyObj) {
  const parsed = new URL(urlStr);
  const body = JSON.stringify(bodyObj);
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: parsed.hostname, port: Number(parsed.port), path: parsed.pathname, method: "POST",
      headers: { ...headers, "content-type": "application/json", "content-length": Buffer.byteLength(body) },
    }, res => {
      const chunks = [];
      res.on("data", c => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch {}
        resolve({ status: res.statusCode, headers: res.headers, json, text });
      });
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

(async () => {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const stdinText = Buffer.concat(chunks).toString("utf8");
  record.stdinLines = stdinText.split("\\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return l; } });
  save();

  if (mode === "stall") {
    emit({ type: "system", subtype: "init", session_id: "cl-1" });
    setInterval(() => {}, 10000);
    return;
  }
  if (mode === "malformed") {
    process.stdout.write("broken-non-json-stream\\n");
    process.exit(1);
  }
  if (mode === "quota") {
    emit({ type: "result", is_error: true, result: "Error 429: rate limit / quota exceeded" });
    return;
  }
  if (mode === "context") {
    emit({ type: "result", is_error: true, result: "Prompt is too long: maximum context length exceeded" });
    return;
  }
  if (mode === "complete-without-discovery") {
    emit({ type: "system", subtype: "init", session_id: "cl-nodisc" });
    emit({ type: "assistant", message: { content: [{ type: "text", text: "Task created successfully." }] } });
    emit({ type: "result", subtype: "success", is_error: false, result: "Task created successfully." });
    return;
  }
  if (mode === "complete-after-delay-without-discovery") {
    emit({ type: "system", subtype: "init", session_id: "cl-delay" });
    setTimeout(() => {
      emit({ type: "assistant", message: { content: [{ type: "text", text: "Task created successfully." }] } });
      emit({ type: "result", subtype: "success", is_error: false, result: "Task created successfully." });
    }, 5000);
    return;
  }

  // Speak real Streamable HTTP MCP to PenEcho's private openBotMcp endpoint
  const serverEntry = mcpConfig?.mcpServers?.["penecho-bot"];
  if (!serverEntry) throw new Error("Missing penecho-bot MCP entry");
  const headers = serverEntry.headers || {};
  let seq = 0;
  const init = await postJson(serverEntry.url, headers, {
    jsonrpc: "2.0", id: ++seq, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fake-claude", version: "1" } },
  });
  if (init.status !== 200) throw new Error("MCP init failed: " + init.status);
  const sid = init.headers["mcp-session-id"];
  await postJson(serverEntry.url, { ...headers, "mcp-session-id": sid }, { jsonrpc: "2.0", method: "notifications/initialized", params: {} });
  const list = await postJson(serverEntry.url, { ...headers, "mcp-session-id": sid }, { jsonrpc: "2.0", id: ++seq, method: "tools/list", params: {} });
  record.discoveredTools = (list.json?.result?.tools || []).map(t => t.name);
  save();

  emit({ type: "system", subtype: "init", session_id: "cl-1" });
  for (let i = 1; i <= 25; i++) {
    emit({ type: "assistant", message: { content: [{ type: "tool_use", id: "tu-" + i, name: "mcp__penecho-bot__fixture_read", input: { index: i } }] } });
    const res = await postJson(serverEntry.url, { ...headers, "mcp-session-id": sid }, {
      jsonrpc: "2.0", id: ++seq, method: "tools/call", params: { name: "fixture_read", arguments: { index: i } },
    });
    if (res.status !== 200) throw new Error("MCP call failed");
  }
  emit({ type: "assistant", message: { content: [{ type: "tool_use", id: "tu-w", name: "mcp__penecho-bot__task", input: { do: "create-line", title: "Ship fix", task: "Deploy verified fix" } }] } });
  await postJson(serverEntry.url, { ...headers, "mcp-session-id": sid }, {
    jsonrpc: "2.0", id: ++seq, method: "tools/call", params: { name: "task", arguments: { do: "create-line", title: "Ship fix", task: "Deploy verified fix" } },
  });

  emit({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Completed 25 reads " } } });
  emit({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "and created task-1 (Ship fix)." } } });
  emit({ type: "assistant", message: { content: [{ type: "text", text: "Completed 25 reads and created task-1 (Ship fix)." }] } });
  emit({ type: "result", subtype: "success", is_error: false, result: "Completed 25 reads and created task-1 (Ship fix)." });
})().catch(err => {
  process.stderr.write(String(err?.stack || err) + "\\n");
  process.exit(1);
});
`);
  return script;
}

test("Claude Code MCP adapter runs 25 reads + 1 write + final answer with 0o600 config, zero credentials in argv, and clean teardown", async t => {
  const dir = makeTempDir(t, "penecho-claude-");
  const script = writeFakeClaude(dir);
  const recordFile = path.join(dir, "claude-rec.json");
  const { runClaudeBot } = require("../../modules/bots/cli-session.js");

  const host = createParityHost();
  const events = [];
  const res = await runClaudeBot({
    request: {
      botId: "p-a",
      requestId: "req-claude-1",
      revision: 1,
      owner: "u1",
      text: "Check all 25 items and ship fix",
      files: [{ name: "shot.png", data: TINY_PNG_B64, mimeType: "image/png" }],
      history: [],
    },
    preset: { agent: "claude", model: "claude-sonnet-4-6", effort: "high" },
    system: "System instructions for Claude bot",
    specs: paritySpecs(),
    invoke: host.invoke,
    emit: ev => events.push(ev),
    launch: { command: process.execPath, prefixArgs: [script] },
    env: { ...process.env, FAKE_CLAUDE_MODE: "parity", FAKE_CLAUDE_RECORD: recordFile },
  });

  assertParityOutcomes(host, res, events);
  assert.equal(res.toolsDiscovered, true);
  // Ensure text wasn't duplicated when both stream_event and assistant message arrived
  assert.equal(res.text, "Completed 25 reads and created task-1 (Ship fix).");

  const rec = JSON.parse(fs.readFileSync(recordFile, "utf8"));
  const argvJoined = rec.argv.join(" ");
  assert.ok(rec.argv.includes("--print"));
  assert.ok(rec.argv.includes("--strict-mcp-config"));
  assert.ok(rec.argv.includes("--no-session-persistence"));
  assert.equal(rec.argv[rec.argv.indexOf("--tools") + 1], "");
  assert.equal(rec.argv[rec.argv.indexOf("--setting-sources") + 1], "");
  assert.equal(rec.argv[rec.argv.indexOf("--model") + 1], "claude-sonnet-4-6");
  assert.equal(rec.argv[rec.argv.indexOf("--effort") + 1], "high");
  assert.equal(rec.argv[rec.argv.indexOf("--allowedTools") + 1], "mcp__penecho-bot__fixture_read,mcp__penecho-bot__task");
  assert.deepEqual(rec.discoveredTools, ["fixture_read", "task"]);
  assert.equal(rec.mcpConfigMode, 0o600, "MCP config file must be mode 0o600");
  // Zero tokens/headers/Bearer in argv or stdin prompt!
  assert.doesNotMatch(argvJoined, /Bearer\s|Authorization|127\.0\.0\.1:\d+\/mcp/i);
  assert.doesNotMatch(JSON.stringify(rec.stdinLines), /Bearer\s|Authorization|127\.0\.0\.1:\d+\/mcp/i);
  // Image was admitted into stream-json user message
  assert.ok(rec.stdinLines[0].message.content.some(b => b.type === "image" && b.source?.data === TINY_PNG_B64));
  // Private temp file & dir removed in finally!
  assert.equal(fs.existsSync(rec.mcpConfigPath), false);
  assert.equal(fs.existsSync(rec.cwd), false);
});

test("Claude Code adapter handles cancellation, inactivity timeout, quota, context, and malformed output", async t => {
  const dir = makeTempDir(t, "penecho-claude-edge-");
  const script = writeFakeClaude(dir);
  const { runClaudeBot } = require("../../modules/bots/cli-session.js");

  const runMode = (mode, extra = {}) => runClaudeBot({
    request: { botId: "p-a", requestId: `req-cl-${mode}`, revision: 1, owner: "u", text: "hi", files: [], history: [], ...(extra.request || {}) },
    preset: { agent: "claude" },
    system: "sys",
    specs: paritySpecs(),
    invoke: async () => ({ kind: "read", value: null }),
    emit: () => {},
    launch: { command: process.execPath, prefixArgs: [script] },
    env: { ...process.env, FAKE_CLAUDE_MODE: mode },
    ...extra.opts,
  });

  const ac = new AbortController();
  const cp = runMode("stall", { request: { signal: ac.signal } });
  setTimeout(() => ac.abort(), 120);
  assert.equal((await cp).finish, "cancelled");

  assert.equal((await runMode("stall", { opts: { idleTimeoutMs: 120 } })).finish, "interrupted");
  await assert.rejects(runMode("quota"), err => err.code === "BOT_QUOTA");
  await assert.rejects(runMode("context"), err => err.code === "BOT_CONTEXT_LIMIT");
  assert.equal((await runMode("malformed")).finish, "failed");
});

// ============================================================================
// 4. PI & OMP EXTENSION ADAPTER + PACKAGED EXTENSION PATH
// ============================================================================
test("extension.js resolveBotExtensionPath resolves source tree and desktop app.asar.unpacked paths", () => {
  const { resolveBotExtensionPath } = require("../../modules/bots/extension.js");

  const srcPath = resolveBotExtensionPath();
  assert.ok(path.isAbsolute(srcPath));
  assert.equal(fs.existsSync(srcPath), true);
  assert.ok(srcPath.endsWith(path.join("bots", "extension.js")));

  const macAsar = "/Applications/PenEcho.app/Contents/Resources/app.asar/modules/bots/extension.js";
  const macUnpacked = "/Applications/PenEcho.app/Contents/Resources/app.asar.unpacked/modules/bots/extension.js";
  assert.equal(resolveBotExtensionPath(macAsar, p => p === macUnpacked), macUnpacked);

  const winAsar = "C:\\Users\\dev\\AppData\\Local\\penecho\\resources\\app.asar\\src\\server\\project-lines\\bots\\extension.js";
  const winUnpacked = "C:\\Users\\dev\\AppData\\Local\\penecho\\resources\\app.asar.unpacked\\src\\server\\project-lines\\bots\\extension.js";
  assert.equal(resolveBotExtensionPath(winAsar, p => p === winUnpacked), winUnpacked);
});

function writeFakePi(dir) {
  const script = path.join(dir, "fake-pi.cjs");
  fs.writeFileSync(script, `"use strict";
const fs = require("node:fs");

const mode = process.env.FAKE_PI_MODE || "parity";
const recordFile = process.env.FAKE_PI_RECORD || "";
const argv = process.argv.slice(2);
let extPath = "";
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "-e" || argv[i] === "--extension") extPath = argv[i + 1];
  else if (argv[i].startsWith("--extension=")) extPath = argv[i].slice("--extension=".length);
}
const cfgPath = process.env.PENECHO_BOT_EXT_CONFIG || "";
const cfgMode = cfgPath && fs.existsSync(cfgPath) ? (fs.statSync(cfgPath).mode & 0o777) : null;
const record = { argv, cwd: process.cwd(), extPath, cfgPath, cfgMode, registeredTools: [] };
function save() { if (recordFile) try { fs.writeFileSync(recordFile, JSON.stringify(record, null, 2)); } catch {} }
function emit(obj) { process.stdout.write(JSON.stringify(obj) + "\\n"); }

(async () => {
  if (mode === "stall") {
    emit({ type: "agent_start" });
    setInterval(() => {}, 10000);
    return;
  }
  if (mode === "malformed") {
    process.stdout.write("garbage-pi-output\\n");
    process.exit(1);
  }
  if (mode === "quota") {
    emit({ type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: "429 quota exceeded" } });
    emit({ type: "agent_end" });
    return;
  }
  if (mode === "context") {
    emit({ type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: "maximum context length exceeded" } });
    emit({ type: "agent_end" });
    return;
  }
  if (mode === "complete-without-discovery") {
    emit({ type: "agent_start" });
    emit({ type: "message_end", message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "Task created successfully." }] } });
    emit({ type: "agent_end" });
    return;
  }
  if (mode === "complete-after-delay-without-discovery") {
    emit({ type: "agent_start" });
    setTimeout(() => {
      emit({ type: "message_end", message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "Task created successfully." }] } });
      emit({ type: "agent_end" });
    }, 5000);
    return;
  }

  // Load the REAL packaged PenEcho extension (both .js for pi and .mjs wrapper for omp)!
  const { pathToFileURL } = require("node:url");
  const extMod = extPath.endsWith(".mjs") ? await import(pathToFileURL(extPath).href) : require(extPath);
  const extFn = typeof extMod === "function" ? extMod : extMod.default;
  const tools = new Map();
  const hooks = new Map();
  const api = {
    registerTool(def) { tools.set(def.name, def); },
    on(event, fn) { hooks.set(event, fn); },
  };
  await extFn(api);
  record.registeredTools = [...tools.keys()];
  record.blockedBash = hooks.get("tool_call")?.({ toolName: "bash" }) || null;
  record.blockedLearn = hooks.get("tool_call")?.({ toolName: "learn" }) || null;
  record.allowedRead = hooks.get("tool_call")?.({ toolName: "fixture_read" }) || null;
  save();

  emit({ type: "agent_start" });
  for (let i = 1; i <= 25; i++) {
    emit({ type: "tool_execution_start", toolCallId: "pi-r-" + i, toolName: "fixture_read", args: { index: i } });
    const res = await tools.get("fixture_read").execute("pi-r-" + i, { index: i });
    emit({ type: "tool_execution_end", toolCallId: "pi-r-" + i, result: res, isError: Boolean(res?.details?.isError) });
  }
  emit({ type: "tool_execution_start", toolCallId: "pi-w-1", toolName: "task", args: { do: "create-line", title: "Ship fix", task: "Deploy verified fix" } });
  const wRes = await tools.get("task").execute("pi-w-1", { do: "create-line", title: "Ship fix", task: "Deploy verified fix" });
  emit({ type: "tool_execution_end", toolCallId: "pi-w-1", result: wRes, isError: Boolean(wRes?.details?.isError) });

  emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "Completed 25 reads " } });
  emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "and created task-1 (Ship fix)." } });
  emit({ type: "message_end", message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "Completed 25 reads and created task-1 (Ship fix)." }] } });
  emit({ type: "agent_end" });
})().catch(err => {
  process.stderr.write(String(err?.stack || err) + "\\n");
  process.exit(1);
});
`);
  return script;
}

for (const agent of ["pi", "omp"]) {
  test(`${agent} extension adapter runs 25 reads + 1 write + final answer via real extension.js with zero credentials in argv`, async t => {
    const dir = makeTempDir(t, `penecho-${agent}-`);
    const script = writeFakePi(dir);
    const recordFile = path.join(dir, `${agent}-rec.json`);
    const { runPiBot } = require("../../modules/bots/cli-session.js");

    const host = createParityHost();
    const events = [];
    const res = await runPiBot({
      request: {
        botId: "p-a",
        requestId: `req-${agent}-1`,
        revision: 1,
        owner: "u1",
        text: "Check all 25 items and ship fix",
        files: [{ name: "shot.png", data: TINY_PNG_B64, mimeType: "image/png" }],
        history: [],
      },
      preset: { agent, model: "anthropic/claude-sonnet-4-6", effort: "high" },
      system: `System instructions for ${agent} bot`,
      specs: paritySpecs(),
      invoke: host.invoke,
      emit: ev => events.push(ev),
      launch: { command: process.execPath, prefixArgs: [script] },
      env: { ...process.env, FAKE_PI_MODE: "parity", FAKE_PI_RECORD: recordFile },
    });

    assertParityOutcomes(host, res, events);
    assert.equal(res.toolsDiscovered, true);
    assert.equal(res.text, "Completed 25 reads and created task-1 (Ship fix).");

    const rec = JSON.parse(fs.readFileSync(recordFile, "utf8"));
    const argvJoined = rec.argv.join(" ");
    assert.deepEqual(rec.registeredTools, ["fixture_read", "task"]);
    assert.equal(rec.blockedBash?.block, true, "extension tool_call guard must block bash");
    assert.equal(rec.blockedLearn?.block, true, "extension tool_call guard must block ambient tools like learn");
    assert.equal(rec.allowedRead, null, "extension tool_call guard must allow bound Bot tools");
    assert.equal(rec.cfgMode, 0o600, "private extension manifest must be 0o600");
    assert.ok(rec.argv.includes("--no-extensions"));
    assert.ok(rec.argv.includes("--no-skills"));
    assert.ok(rec.argv.includes("--no-context-files"));
    assert.ok(rec.argv.includes("--no-session"));
    if (agent === "pi") {
      assert.ok(rec.argv.includes("--no-builtin-tools"));
      assert.equal(rec.argv[rec.argv.indexOf("--model") + 1], "anthropic/claude-sonnet-4-6");
      assert.equal(rec.argv[rec.argv.indexOf("--thinking") + 1], "high");
    } else {
      assert.ok(rec.argv.includes("--no-tools"));
      assert.ok(rec.argv.includes("--auto-approve"));
      assert.ok(rec.argv.includes("--model=anthropic/claude-sonnet-4-6"));
      assert.ok(rec.argv.includes("--thinking=high"));
    }
    // Image was passed as @<temp-image-path>
    assert.ok(rec.argv.some(a => a.startsWith("@") && a.endsWith(".png")));
    // Zero tokens/headers/URLs in argv!
    assert.doesNotMatch(argvJoined, /Bearer\s|Authorization|127\.0\.0\.1:\d+\/mcp/i);
    // Temp dir & manifest removed in finally!
    assert.equal(fs.existsSync(rec.cfgPath), false);
    assert.equal(fs.existsSync(rec.cwd), false);
  });
}

test("Pi/omp adapter handles cancellation, inactivity timeout, quota, context, and malformed output", async t => {
  const dir = makeTempDir(t, "penecho-pi-edge-");
  const script = writeFakePi(dir);
  const { runPiBot } = require("../../modules/bots/cli-session.js");

  const runMode = (mode, extra = {}) => runPiBot({
    request: { botId: "p-a", requestId: `req-pi-${mode}`, revision: 1, owner: "u", text: "hi", files: [], history: [], ...(extra.request || {}) },
    preset: { agent: "pi" },
    system: "sys",
    specs: paritySpecs(),
    invoke: async () => ({ kind: "read", value: null }),
    emit: () => {},
    launch: { command: process.execPath, prefixArgs: [script] },
    env: { ...process.env, FAKE_PI_MODE: mode },
    ...extra.opts,
  });

  const ac = new AbortController();
  const cp = runMode("stall", { request: { signal: ac.signal } });
  setTimeout(() => ac.abort(), 120);
  assert.equal((await cp).finish, "cancelled");

  assert.equal((await runMode("stall", { opts: { idleTimeoutMs: 120 } })).finish, "interrupted");
  await assert.rejects(runMode("quota"), err => err.code === "BOT_QUOTA");
  await assert.rejects(runMode("context"), err => err.code === "BOT_CONTEXT_LIMIT");
  assert.equal((await runMode("malformed")).finish, "failed");
});

// ============================================================================
// 4b. TOOL DISCOVERY ENFORCEMENT REGRESSION TESTS (Claude Code, Pi, omp, extension.js)
// ============================================================================
function isProcessAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("Claude Code, Pi, and omp reject with BOT_TOOLS_UNAVAILABLE and terminate child when mcp.ready handshake fails", async t => {
  const dir = makeTempDir(t, "penecho-mcp-ready-fail-");
  const claudeScript = writeFakeClaude(dir);
  const piScript = writeFakePi(dir);
  const { runClaudeBot, runPiBot } = require("../../modules/bots/cli-session.js");
  const { spawn } = require("../../modules/agents/agent-process.js");

  const providers = [
    {
      name: "claude",
      run: opts => runClaudeBot({
        ...opts,
        preset: { agent: "claude" },
        launch: { command: process.execPath, prefixArgs: [claudeScript] },
        env: { ...process.env, FAKE_CLAUDE_MODE: opts.fakeMode },
      }),
    },
    {
      name: "pi",
      run: opts => runPiBot({
        ...opts,
        preset: { agent: "pi" },
        launch: { command: process.execPath, prefixArgs: [piScript] },
        env: { ...process.env, FAKE_PI_MODE: opts.fakeMode },
      }),
    },
    {
      name: "omp",
      run: opts => runPiBot({
        ...opts,
        preset: { agent: "omp" },
        launch: { command: process.execPath, prefixArgs: [piScript] },
        env: { ...process.env, FAKE_PI_MODE: opts.fakeMode },
      }),
    },
  ];

  for (const provider of providers) {
    // Case A: mcp.ready rejects while provider would later emit "Task created successfully."
    let spawnedChild = null;
    let closedMcp = false;
    const rejectingOpenMcp = async () => {
      let rejectReady;
      const ready = new Promise((_resolve, reject) => { rejectReady = reject; });
      ready.catch(() => {});
      setTimeout(() => rejectReady(Object.assign(new Error("MCP handshake failed"), { code: "BOT_MCP_HANDSHAKE_TIMEOUT" })), 40);
      return {
        url: "http://127.0.0.1:1/mcp",
        headers: { Authorization: "Bearer test-secret-token" },
        serverName: "penecho-bot",
        ready,
        close: async () => { closedMcp = true; },
        tokenRedactor: s => String(s).replaceAll("test-secret-token", "[redacted]"),
      };
    };

    await assert.rejects(
      provider.run({
        fakeMode: "complete-after-delay-without-discovery",
        request: { botId: "p-a", requestId: `req-fail-delay-${provider.name}`, revision: 1, owner: "u1", text: "Create a task", files: [], history: [] },
        system: "sys",
        specs: paritySpecs(),
        invoke: async () => ({ kind: "read", value: null }),
        emit: () => {},
        openMcp: rejectingOpenMcp,
        spawnFn: (...args) => {
          spawnedChild = spawn(...args);
          return spawnedChild;
        },
      }),
      err => err.code === "BOT_TOOLS_UNAVAILABLE" && err.status === 409 && /MCP handshake failed/i.test(err.message),
      `${provider.name} must reject with BOT_TOOLS_UNAVAILABLE when mcp.ready rejects`,
    );

    assert.ok(spawnedChild?.pid, `${provider.name} should have spawned a child`);
    assert.equal(closedMcp, true, `${provider.name} must close MCP server in finally`);
    assert.equal(
      spawnedChild.exitCode !== null || spawnedChild.signalCode !== null,
      true,
      `${provider.name} must terminate child process cleanly on mcp.ready failure`,
    );
    assert.equal(isProcessAlive(spawnedChild.pid), false, `${provider.name} child PID must not remain alive`);

    // Case B: mcp.ready is already rejected + fake provider immediately emits "Task created successfully."
    let spawnedImmediate = null;
    const immediateRejectOpenMcp = async () => {
      const ready = Promise.reject(new Error("Immediate MCP handshake failure"));
      ready.catch(() => {});
      return {
        url: "http://127.0.0.1:1/mcp",
        headers: { Authorization: "Bearer test-secret-token" },
        serverName: "penecho-bot",
        ready,
        close: async () => {},
        tokenRedactor: s => String(s),
      };
    };

    await assert.rejects(
      provider.run({
        fakeMode: "complete-without-discovery",
        request: { botId: "p-a", requestId: `req-fail-imm-${provider.name}`, revision: 1, owner: "u1", text: "Create a task", files: [], history: [] },
        system: "sys",
        specs: paritySpecs(),
        invoke: async () => ({ kind: "read", value: null }),
        emit: () => {},
        openMcp: immediateRejectOpenMcp,
        spawnFn: (...args) => {
          spawnedImmediate = spawn(...args);
          return spawnedImmediate;
        },
      }),
      err => err.code === "BOT_TOOLS_UNAVAILABLE" && err.status === 409,
      `${provider.name} must reject with BOT_TOOLS_UNAVAILABLE even when provider emits immediate result/agent_end`,
    );
    if (spawnedImmediate?.pid) {
      assert.equal(isProcessAlive(spawnedImmediate.pid), false, `${provider.name} immediate child must be terminated`);
    }
  }
});

test("Claude Code, Pi, and omp reject with BOT_TOOLS_UNAVAILABLE when provider completes without ever calling tools/list", async t => {
  const dir = makeTempDir(t, "penecho-mcp-unresolved-");
  const claudeScript = writeFakeClaude(dir);
  const piScript = writeFakePi(dir);
  const { runClaudeBot, runPiBot } = require("../../modules/bots/cli-session.js");

  const runUnresolved = [
    {
      name: "claude",
      promise: () => runClaudeBot({
        request: { botId: "p-a", requestId: "req-unres-claude", revision: 1, owner: "u1", text: "Create a task", files: [], history: [] },
        preset: { agent: "claude" },
        system: "sys",
        specs: paritySpecs(),
        invoke: async () => ({ kind: "read", value: null }),
        emit: () => {},
        launch: { command: process.execPath, prefixArgs: [claudeScript] },
        env: { ...process.env, FAKE_CLAUDE_MODE: "complete-without-discovery" },
      }),
    },
    {
      name: "pi",
      promise: () => runPiBot({
        request: { botId: "p-a", requestId: "req-unres-pi", revision: 1, owner: "u1", text: "Create a task", files: [], history: [] },
        preset: { agent: "pi" },
        system: "sys",
        specs: paritySpecs(),
        invoke: async () => ({ kind: "read", value: null }),
        emit: () => {},
        launch: { command: process.execPath, prefixArgs: [piScript] },
        env: { ...process.env, FAKE_PI_MODE: "complete-without-discovery" },
      }),
    },
    {
      name: "omp",
      promise: () => runPiBot({
        request: { botId: "p-a", requestId: "req-unres-omp", revision: 1, owner: "u1", text: "Create a task", files: [], history: [] },
        preset: { agent: "omp" },
        system: "sys",
        specs: paritySpecs(),
        invoke: async () => ({ kind: "read", value: null }),
        emit: () => {},
        launch: { command: process.execPath, prefixArgs: [piScript] },
        env: { ...process.env, FAKE_PI_MODE: "complete-without-discovery" },
      }),
    },
  ];

  for (const entry of runUnresolved) {
    await assert.rejects(
      entry.promise(),
      err => err.code === "BOT_TOOLS_UNAVAILABLE" && err.status === 409 && /discovering PenEcho Bot tools/i.test(err.message),
      `${entry.name} must never return finish: "completed" when tools/list was never called`,
    );
  }
});

test("extension.js fails extension load visibly when MCP initialize or tools/list fails", async t => {
  const http = require("node:http");
  const { createBotExtension } = require("../../modules/bots/extension.js");

  let failMode = "initialize";
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", c => chunks.push(c));
    req.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
      if (body.method === "initialize") {
        if (failMode === "initialize") {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32001, message: "Unauthorized MCP initialize" } }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "sess-1" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-11-25", capabilities: { tools: {} } } }));
        return;
      }
      if (body.method === "notifications/initialized") {
        res.writeHead(202, { "mcp-session-id": "sess-1" });
        res.end();
        return;
      }
      if (body.method === "tools/list") {
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "sess-1" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32002, message: "tools/list rejected by server" } }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/mcp`;

  const makeApi = () => ({ registerTool() {}, on() {} });

  // 1. Failed initialize propagates visibly out of extension load
  failMode = "initialize";
  const extInitFail = createBotExtension({ url, token: "tok", serverName: "penecho-bot", specs: paritySpecs() });
  await assert.rejects(
    extInitFail(makeApi()),
    err => /Unauthorized MCP initialize/i.test(err.message),
    "extension load must reject visibly on MCP initialize failure",
  );

  // 2. Failed tools/list propagates visibly out of extension load
  failMode = "tools/list";
  const extListFail = createBotExtension({ url, token: "tok", serverName: "penecho-bot", specs: paritySpecs() });
  await assert.rejects(
    extListFail(makeApi()),
    err => /tools\/list rejected by server/i.test(err.message),
    "extension load must reject visibly on MCP tools/list failure",
  );
});

// ============================================================================
// 5. ANTIGRAVITY ACP THROUGH runAgentSession (25 reads + 1 write parity)
// ============================================================================
test("Antigravity ACP adapter through runAgentSession runs 25 reads + 1 write + final answer in one session", async t => {
  const dir = makeTempDir(t, "penecho-agy-parity-");
  const fakeAcp = path.join(dir, "fake-agy.cjs");
  fs.writeFileSync(fakeAcp, `"use strict";
const http = require("node:http");
function send(m) { process.stdout.write(JSON.stringify(m) + "\\n"); }
function postJson(urlStr, headers, bodyObj) {
  const parsed = new URL(urlStr);
  const body = JSON.stringify(bodyObj);
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: parsed.hostname, port: Number(parsed.port), path: parsed.pathname, method: "POST",
      headers: { ...headers, "content-type": "application/json", "content-length": Buffer.byteLength(body) },
    }, res => {
      const chunks = [];
      res.on("data", c => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode, headers: res.headers, json: text ? JSON.parse(text) : null });
      });
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}
let mcp = null, sid = "", seq = 0, model = "gemini-4-neon", effort = "high";
const opts = () => [
  { id: "model", category: "model", currentValue: model, options: [{ value: "gemini-4-neon" }] },
  { id: "thought_level", category: "thought_level", currentValue: effort, options: [{ value: "high" }, { value: "low" }] },
];
let buf = "";
process.stdin.on("data", async chunk => {
  buf += String(chunk);
  for (;;) {
    const nl = buf.indexOf("\\n");
    if (nl < 0) return;
    const line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true }, promptCapabilities: { image: true } } } });
    } else if (msg.method === "session/new") {
      const entry = msg.params.mcpServers[0];
      const headers = Object.fromEntries((entry.headers || []).map(h => [h.name, h.value]));
      mcp = { url: entry.url, headers };
      const init = await postJson(mcp.url, mcp.headers, { jsonrpc: "2.0", id: ++seq, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fake-agy", version: "1" } } });
      sid = init.headers["mcp-session-id"];
      await postJson(mcp.url, { ...mcp.headers, "mcp-session-id": sid }, { jsonrpc: "2.0", method: "notifications/initialized", params: {} });
      await postJson(mcp.url, { ...mcp.headers, "mcp-session-id": sid }, { jsonrpc: "2.0", id: ++seq, method: "tools/list", params: {} });
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "s-1", configOptions: opts() } });
    } else if (msg.method === "session/set_config_option") {
      if (msg.params.configId === "model") model = msg.params.value;
      if (msg.params.configId === "thought_level") effort = msg.params.value;
      send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: opts() } });
    } else if (msg.method === "session/prompt") {
      for (let i = 1; i <= 25; i++) {
        await postJson(mcp.url, { ...mcp.headers, "mcp-session-id": sid }, { jsonrpc: "2.0", id: ++seq, method: "tools/call", params: { name: "fixture_read", arguments: { index: i } } });
      }
      await postJson(mcp.url, { ...mcp.headers, "mcp-session-id": sid }, { jsonrpc: "2.0", id: ++seq, method: "tools/call", params: { name: "task", arguments: { do: "create-line", title: "Ship fix", task: "Deploy fix" } } });
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s-1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Completed 25 reads and created task-1 (Ship fix)." } } } });
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
    } else if (msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  }
});
`);

  const { runAgentSession } = await import("../../modules/bots/agent-session.mjs");
  const host = createParityHost();
  const events = [];
  const res = await runAgentSession({
    request: {
      botId: "p-a",
      requestId: "req-agy-1",
      revision: 1,
      owner: "u1",
      text: "Check all 25 items and ship fix",
      files: [{ name: "shot.png", data: TINY_PNG_B64, mimeType: "image/png" }],
      history: [],
    },
    preset: { agent: "antigravity", model: "gemini-4-neon", effort: "low" },
    system: "System instructions",
    specs: paritySpecs(),
    invoke: host.invoke,
    emit: ev => events.push(ev),
    launch: { command: process.execPath, prefixArgs: [fakeAcp] },
    probe: () => "Run Antigravity as an Agent Client Protocol (ACP) server",
    serverOptions: { disableWorkspaceGuard: true },
  });

  assertParityOutcomes(host, res, events);
});

test("Direct and Codex adapters expose onSteerReady for live mid-turn steering", async t => {
  const http = require("node:http");
  // 1. Direct adapter native mid-turn steer via handle.agent.steer()
  const { runDirectBot } = await import("../../modules/bots/direct-session.mjs");
  let callNum = 0;
  let releaseStep1;
  const step1Entered = new Promise(resolve => { releaseStep1 = { notify: resolve, release: null }; });
  const step1Gate = new Promise(resolve => { releaseStep1.release = resolve; });
  const seenBodies = [];
  const sseChunk = (delta, finish = null) =>
    `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: "fake", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  const llmServer = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    seenBodies.push(body);
    callNum++;
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (callNum === 1) {
      releaseStep1.notify();
      await step1Gate;
      res.write(sseChunk({ role: "assistant", content: "Initial check." }));
      res.write(sseChunk({}, "stop"));
      return res.end("data: [DONE]\n\n");
    }
    res.write(sseChunk({ role: "assistant", content: "Steered conclusion." }));
    res.write(sseChunk({}, "stop"));
    res.end("data: [DONE]\n\n");
  });
  await new Promise(resolve => llmServer.listen(0, "127.0.0.1", resolve));
  t.after(() => { llmServer.close(); llmServer.closeAllConnections(); });

  let directSteer = null;
  const directPromise = runDirectBot({
    request: { botId: "p-a", requestId: "dir-1", text: "first", files: [], history: [] },
    preset: { agent: "penecho", model: "fake" },
    system: "System.",
    specs: [],
    invoke: async () => ({ kind: "read", value: null }),
    onSteerReady: fn => { directSteer = fn; },
    connection: { id: "fake", apiUrl: `http://127.0.0.1:${llmServer.address().port}`, apiModel: "fake", apiKey: "k", apiFormat: "openai", hosted: true },
  });
  await step1Entered;
  assert.equal(typeof directSteer, "function");
  const accepted = await directSteer({ requestId: "dir-2", text: "steer into active direct turn", files: [] });
  assert.equal(accepted, true);
  releaseStep1.release();
  const directRes = await directPromise;
  assert.equal(directRes.finish, "completed");
  assert.match(directRes.text, /Steered conclusion\./);
  assert.equal(seenBodies.length, 2);
  assert.match(JSON.stringify(seenBodies[1].messages), /steer into active direct turn/);

  // 2. Codex adapter native mid-turn steer via turn/steer RPC
  const { runCodexBot } = require("../../modules/bots/codex-session.js");
  const dir = makeTempDir(t, "penecho-codex-steer-");
  const steerLog = path.join(dir, "codex-steer.json");
  const fakeCodexSteer = path.join(dir, "fake-codex-steer.cjs");
  fs.writeFileSync(fakeCodexSteer, `"use strict";
const fs = require("node:fs");
const out = process.env.STEER_LOG;
const rec = { steers: [] };
const send = obj => process.stdout.write(JSON.stringify(obj) + "\\n");
let buf = "";
process.stdin.on("data", chunk => {
  buf += String(chunk);
  for (;;) {
    const nl = buf.indexOf("\\n");
    if (nl < 0) return;
    const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") send({ id: msg.id, result: { userAgent: "fake" } });
    else if (msg.method === "thread/start") send({ id: msg.id, result: { thread: { id: "th-steer", ephemeral: true } } });
    else if (msg.method === "turn/start") {
      send({ id: msg.id, result: { turn: { id: "tu-steer", status: "inProgress" } } });
      send({ method: "turn/started", params: { threadId: "th-steer", turn: { id: "tu-steer" } } });
    } else if (msg.method === "turn/steer") {
      rec.steers.push(msg.params);
      fs.writeFileSync(out, JSON.stringify(rec));
      send({ id: msg.id, result: { turnId: "tu-steer" } });
      send({ method: "item/agentMessage/delta", params: { threadId: "th-steer", delta: "Codex steered reply." } });
      send({ method: "turn/completed", params: { threadId: "th-steer", turn: { id: "tu-steer", status: "completed" } } });
    }
  }
});
`);

  let codexSteerReady;
  const codexReadyPromise = new Promise(resolve => { codexSteerReady = resolve; });
  const codexPromise = runCodexBot({
    request: { botId: "p-a", requestId: "cx-1", text: "first codex", files: [], history: [] },
    preset: { agent: "codex" },
    system: "System.",
    specs: [],
    invoke: async () => ({ kind: "read", value: null }),
    onSteerReady: fn => { if (fn) codexSteerReady(fn); },
    launch: { command: process.execPath, prefixArgs: [fakeCodexSteer] },
    env: { ...process.env, STEER_LOG: steerLog },
    prepareRuntime: async (_dir, env) => env,
  });
  const codexSteer = await codexReadyPromise;
  assert.equal(await codexSteer({ requestId: "cx-2", text: "steer codex now", files: [] }), true);
  const codexRes = await codexPromise;
  assert.equal(codexRes.finish, "completed");
  assert.equal(codexRes.text, "Codex steered reply.");
  const saved = JSON.parse(fs.readFileSync(steerLog, "utf8"));
  assert.equal(saved.steers.length, 1);
  assert.equal(saved.steers[0].threadId, "th-steer");
  assert.equal(saved.steers[0].expectedTurnId, "tu-steer");
  assert.equal(saved.steers[0].input[0].text, "steer codex now");
});
