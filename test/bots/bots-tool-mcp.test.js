"use strict";
require("../helpers/safety.js");

const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const { test } = require("node:test");

const { PROTOCOL_VERSION } = require("../../modules/mcp/protocol.js");
const { openBotMcp } = require("../../modules/bots/tool-mcp.js");

function sampleSpecs() {
  return [
    {
      name: "fixture_read",
      description: "Read fixture data.",
      inputSchema: {
        type: "object",
        properties: { key: { type: "string" } },
        required: ["key"],
        additionalProperties: false,
      },
    },
    {
      name: "propose_task",
      description: "Propose a task for confirmation.",
      inputSchema: {
        type: "object",
        properties: { title: { type: "string" } },
        required: ["title"],
        additionalProperties: false,
      },
    },
  ];
}

function sendHttp(url, { method = "POST", path: reqPath, headers = {}, body } = {}) {
  const parsed = new URL(url);
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: parsed.hostname,
      port: Number(parsed.port),
      path: reqPath ?? parsed.pathname,
      method,
      headers,
    }, res => {
      const chunks = [];
      res.on("data", c => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function sendRawHttp(port, rawRequest) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: "127.0.0.1", port }, () => {
      socket.write(rawRequest);
    });
    const chunks = [];
    socket.on("data", c => chunks.push(c));
    socket.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    socket.on("error", reject);
  });
}

async function initSession(mcp) {
  const res = await sendHttp(mcp.url, {
    headers: {
      ...mcp.headers,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1" } },
    }),
  });
  assert.equal(res.status, 200);
  const sessionId = res.headers["mcp-session-id"];
  assert.ok(sessionId && sessionId.length >= 32);
  return { res, sessionId };
}

test("openBotMcp binds loopback only with 32-byte Bearer token and completes full MCP lifecycle", async () => {
  const calls = [];
  const mcp = await openBotMcp({
    request: { botId: "b1", requestId: "r1" },
    specs: sampleSpecs(),
    async invoke({ callId, name, args }) {
      calls.push({ callId, name, args });
      if (name === "fixture_read") return { kind: "read", value: { ok: true, key: args.key } };
      if (name === "propose_task") return { kind: "pending", operationId: "op-1", card: { title: args.title } };
      return { kind: "rejected", code: "BAD", message: "no" };
    },
  });
  try {
    const parsed = new URL(mcp.url);
    assert.equal(parsed.protocol, "http:");
    assert.equal(parsed.hostname, "127.0.0.1");
    assert.equal(parsed.pathname, "/mcp");
    assert.ok(Number(parsed.port) > 0);
    assert.equal(mcp.serverName, "penecho-bot");

    const auth = mcp.headers.Authorization || mcp.headers.authorization;
    assert.match(auth, /^Bearer [0-9a-f]{64}$/);
    const token = auth.slice("Bearer ".length);
    assert.equal(mcp.tokenRedactor(`leak ${token} here`), "leak [redacted] here");

    // Antigravity 1.5.31 sends server/discover before initialize without a session ID.
    const disc = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-protocol-version": "2026-07-28" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "server/discover", params: {} }),
    });
    assert.equal(disc.status, 200);
    assert.equal(disc.json?.error?.code, -32601);

    // Initialize
    const { res: initRes, sessionId } = await initSession(mcp);
    assert.deepEqual(initRes.json, {
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "penecho-bot", version: "1" },
      },
    });

    // notifications/initialized & notifications/roots/list_changed -> 202
    const notif = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": sessionId, "mcp-protocol-version": PROTOCOL_VERSION },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }),
    });
    assert.equal(notif.status, 202);

    const roots = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/roots/list_changed" }),
    });
    assert.equal(roots.status, 202);

    // ping -> {}
    const ping = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }),
    });
    assert.equal(ping.status, 200);
    assert.deepEqual(ping.json, { jsonrpc: "2.0", id: 2, result: {} });

    // tools/list -> returns specs and resolves mcp.ready
    let readyResolved = false;
    mcp.ready.then(() => { readyResolved = true; });
    await new Promise(r => setImmediate(r));
    assert.equal(readyResolved, false);

    const list = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list", params: {} }),
    });
    assert.equal(list.status, 200);
    assert.deepEqual(list.json.result.tools, sampleSpecs());
    await mcp.ready;
    assert.equal(readyResolved, true);

    // tools/call -> read outcome (isError: false)
    const callRead = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "fixture_read", arguments: { key: "k1" } } }),
    });
    assert.equal(callRead.status, 200);
    assert.equal(callRead.json.result.isError, false);
    assert.deepEqual(JSON.parse(callRead.json.result.content[0].text), { kind: "read", value: { ok: true, key: "k1" } });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].callId, "4");

    // tools/call -> pending outcome (isError: false)
    const callPending = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: "call-p", method: "tools/call", params: { name: "propose_task", arguments: { title: "Ship" } } }),
    });
    assert.equal(callPending.status, 200);
    assert.equal(callPending.json.result.isError, false);
    assert.deepEqual(JSON.parse(callPending.json.result.content[0].text), { kind: "pending", operationId: "op-1", card: { title: "Ship" } });

    // DELETE tears down session
    const del = await sendHttp(mcp.url, {
      method: "DELETE",
      headers: { ...mcp.headers, "mcp-session-id": sessionId },
    });
    assert.equal(del.status, 200);

    // Subsequent call with deleted session ID -> 404
    const afterDel = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: 5, method: "ping" }),
    });
    assert.equal(afterDel.status, 404);
  } finally {
    await mcp.close();
    // close() is idempotent
    await mcp.close();
  }
});

test("openBotMcp rejects forged Host, Origin, bad/missing/stale token, wrong path/method, duplicate headers, foreign session ID", async () => {
  const mcp = await openBotMcp({
    request: { botId: "b1", requestId: "r2" },
    specs: sampleSpecs(),
    invoke: async () => ({ kind: "read", value: {} }),
  });
  const port = Number(new URL(mcp.url).port);
  try {
    // Bad Host header -> 403
    const badHost = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, host: `evil.example:${port}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    assert.equal(badHost.status, 403);

    // Any Origin header -> 403 (even localhost)
    for (const origin of ["https://evil.example", `http://127.0.0.1:${port}`, `http://localhost:${port}`]) {
      const withOrigin = await sendHttp(mcp.url, {
        headers: { ...mcp.headers, origin, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      });
      assert.equal(withOrigin.status, 403, `Origin ${origin} must be rejected`);
    }

    // Missing token -> 401
    const noAuth = await sendHttp(mcp.url, {
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    assert.equal(noAuth.status, 401);

    // Wrong token -> 401
    const wrongAuth = await sendHttp(mcp.url, {
      headers: { Authorization: "Bearer " + "0".repeat(64), "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    assert.equal(wrongAuth.status, 401);

    // Wrong path -> 404
    const badPath = await sendHttp(mcp.url, {
      path: "/other",
      headers: { ...mcp.headers, "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(badPath.status, 404);

    // Wrong method -> 405
    const badMethod = await sendHttp(mcp.url, {
      method: "GET",
      headers: { ...mcp.headers },
    });
    assert.equal(badMethod.status, 405);
    assert.match(String(badMethod.headers.allow || ""), /POST/);

    // Duplicate critical header -> 400
    const dupRaw = await sendRawHttp(port,
      `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: ${mcp.headers.Authorization}\r\nAuthorization: ${mcp.headers.Authorization}\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}`
    );
    assert.match(dupRaw, /^HTTP\/1\.1 400 /);

    // Non-JSON content type -> 415
    const badType = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "text/plain" },
      body: "hello",
    });
    assert.equal(badType.status, 415);

    // Missing session ID on tools/list -> 400
    const noSid = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(noSid.status, 400);

    // Foreign DELETE -> 404, missing session ID DELETE -> 400
    const delNoSid = await sendHttp(mcp.url, { method: "DELETE", headers: { ...mcp.headers } });
    assert.equal(delNoSid.status, 400);
    const delForeign = await sendHttp(mcp.url, { method: "DELETE", headers: { ...mcp.headers, "mcp-session-id": "foreign-" + "b".repeat(56) } });
    assert.equal(delForeign.status, 404);

    // Initialize legitimately, then test foreign session ID -> 404 and duplicate initialize -> 400
    const { sessionId } = await initSession(mcp);
    const foreignSid = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": "foreign-" + "a".repeat(56) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    assert.equal(foreignSid.status, 404);

    const dupInit = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "initialize" }),
    });
    assert.equal(dupInit.status, 400);
  } finally {
    await mcp.close();
  }

  // After close(), stale credentials cannot connect.
  await assert.rejects(() => sendHttp(mcp.url, {
    headers: { ...mcp.headers, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
  }));
});

test("openBotMcp rejects oversized bodies, malformed JSON-RPC, bad tool calls, and marks rejected/uncertain outcomes as isError", async () => {
  let tokenRef = "";
  const mcp = await openBotMcp({
    request: { botId: "b1", requestId: "r3" },
    specs: sampleSpecs(),
    maxBodyBytes: 512,
    async invoke({ name, args }) {
      if (args.mode === "rejected") return { kind: "rejected", code: "DENIED", message: `bad ${tokenRef}` };
      if (args.mode === "uncertain") return { kind: "uncertain", code: "AMBIGUOUS", message: "check task" };
      if (args.mode === "throw") throw new Error(`exploded with ${tokenRef}`);
      return { kind: "read", value: { ok: true } };
    },
  });
  tokenRef = mcp.headers.Authorization.slice("Bearer ".length);
  try {
    const { sessionId } = await initSession(mcp);

    // Oversized body -> 413
    const huge = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "fixture_read", arguments: { key: "x".repeat(1024) } } }),
    });
    assert.equal(huge.status, 413);

    // Invalid JSON -> 400
    const badJson = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: "{not-json",
    });
    assert.equal(badJson.status, 400);

    // Malformed JSON-RPC envelope (array batch) -> 400 -32600
    const batch = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify([{ jsonrpc: "2.0", id: 2, method: "ping" }]),
    });
    assert.equal(batch.status, 400);
    assert.equal(batch.json?.error?.code, -32600);

    // Unknown tool name -> -32602
    const unknownTool = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "shell_exec", arguments: {} } }),
    });
    assert.equal(unknownTool.status, 200);
    assert.equal(unknownTool.json?.error?.code, -32602);

    // Non-object arguments -> -32602
    const badArgs = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "fixture_read", arguments: ["bad"] } }),
    });
    assert.equal(badArgs.status, 200);
    assert.equal(badArgs.json?.error?.code, -32602);

    // Rejected outcome -> isError: true and token redacted
    const rejected = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "fixture_read", arguments: { mode: "rejected" } } }),
    });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.json.result.isError, true);
    assert.ok(!rejected.text.includes(tokenRef), "token must be redacted from tool results");
    assert.match(rejected.json.result.content[0].text, /\[redacted\]/);

    // Uncertain outcome -> isError: true
    const uncertain = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "fixture_read", arguments: { mode: "uncertain" } } }),
    });
    assert.equal(uncertain.status, 200);
    assert.equal(uncertain.json.result.isError, true);

    // Thrown error -> isError: true and token redacted
    const thrown = await sendHttp(mcp.url, {
      headers: { ...mcp.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "fixture_read", arguments: { mode: "throw" } } }),
    });
    assert.equal(thrown.status, 200);
    assert.equal(thrown.json.result.isError, true);
    assert.ok(!thrown.text.includes(tokenRef), "token must be redacted from thrown errors");
  } finally {
    await mcp.close();
  }
});

test("openBotMcp supports notifications/cancelled, handshake timeout, and request.signal abort", async () => {
  // 1. notifications/cancelled aborts in-flight invoke
  let invokeAborted = false;
  let releaseInvoke;
  const invokeStarted = new Promise(r => { releaseInvoke = r; });
  const mcp1 = await openBotMcp({
    request: { botId: "b1", requestId: "r4" },
    specs: sampleSpecs(),
    invoke({ signal }) {
      releaseInvoke();
      return new Promise((_, reject) => {
        signal.addEventListener("abort", () => {
          invokeAborted = true;
          reject(new Error("aborted"));
        }, { once: true });
      });
    },
  });
  try {
    const { sessionId } = await initSession(mcp1);
    const callPromise = sendHttp(mcp1.url, {
      headers: { ...mcp1.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: 42, method: "tools/call", params: { name: "fixture_read", arguments: { key: "slow" } } }),
    });
    await invokeStarted;
    const cancelRes = await sendHttp(mcp1.url, {
      headers: { ...mcp1.headers, "content-type": "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 42 } }),
    });
    assert.equal(cancelRes.status, 202);
    const callRes = await callPromise;
    assert.equal(callRes.status, 200);
    assert.equal(callRes.json?.error?.code, -32800);
    assert.equal(invokeAborted, true);
  } finally {
    await mcp1.close();
  }

  // 2. Handshake timeout rejects ready
  const mcp2 = await openBotMcp({
    request: { botId: "b1", requestId: "r5" },
    specs: sampleSpecs(),
    handshakeTimeoutMs: 60,
    invoke: async () => ({ kind: "read", value: {} }),
  });
  await assert.rejects(() => mcp2.ready, /timed out|discovery/i);
  await mcp2.close();

  // 3. request.signal abort closes endpoint and rejects ready
  const ac = new AbortController();
  const mcp3 = await openBotMcp({
    request: { botId: "b1", requestId: "r6", signal: ac.signal },
    specs: sampleSpecs(),
    invoke: async () => ({ kind: "read", value: {} }),
  });
  ac.abort();
  await assert.rejects(() => mcp3.ready);
  await mcp3.close();

  // 4. Pre-aborted signal rejects before binding
  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(() => openBotMcp({
    request: { botId: "b1", requestId: "r7", signal: preAborted.signal },
    specs: sampleSpecs(),
    invoke: async () => ({ kind: "read", value: {} }),
  }));
});
