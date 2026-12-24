"use strict";
const crypto = require("node:crypto");
const http = require("node:http");
const { PROTOCOL_VERSION } = require("../mcp/protocol.js");

const DEFAULT_SERVER_NAME = "penecho-bot";
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 30000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30000;
const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;
const SUPPORTED_PROTOCOL_VERSIONS = new Set([PROTOCOL_VERSION, "2025-06-18", "2025-03-26"]);
const SINGLE_VALUE_HEADERS = new Set([
  "host",
  "authorization",
  "origin",
  "content-type",
  "content-length",
  "transfer-encoding",
  "content-encoding",
  "mcp-session-id",
  "mcp-protocol-version",
]);

const fault = (status, message) => Object.assign(new Error(message), { status });
const keyOf = id => `${typeof id}:${id}`;
const boundedMs = (value, fallback) => {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : fallback;
};

function timingSafeEqualString(actual, expected) {
  if (typeof actual !== "string" || typeof expected !== "string" || !expected) return false;
  const a = Buffer.from(actual, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sendJson(res, status, value, headers = {}) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...headers,
  });
  res.end(value === undefined ? undefined : JSON.stringify(value));
}

function readRequestBody(req, maxBytes, timeoutMs) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let length = 0;
    let done = false;
    let timer = null;
    const cleanup = () => {
      clearTimeout(timer);
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("aborted", onAborted);
      req.off("error", onError);
    };
    const finish = (err, value) => {
      if (done) return;
      done = true;
      cleanup();
      if (err) reject(err);
      else resolve(value);
    };
    const drain = () => {
      try { req.resume(); } catch {}
    };
    const onData = chunk => {
      length += chunk.length;
      if (length > maxBytes) {
        drain();
        finish(fault(413, "Request too large"));
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => finish(null, Buffer.concat(chunks, length));
    const onAborted = () => finish(fault(408, "Request body was cancelled or timed out"));
    const onError = err => finish(err || fault(400, "Request body could not be read"));
    timer = setTimeout(() => {
      drain();
      finish(fault(408, "Request body timed out"));
    }, boundedMs(timeoutMs, DEFAULT_REQUEST_TIMEOUT_MS));
    timer.unref?.();
    req.on("data", onData);
    req.once("end", onEnd);
    req.once("aborted", onAborted);
    req.once("error", onError);
  });
}

function normalizeSpecs(specs) {
  const list = Array.isArray(specs) ? specs : [];
  const normalized = [];
  const byName = new Map();
  for (const spec of list) {
    if (!spec || typeof spec.name !== "string" || !spec.name.trim()) continue;
    const name = spec.name.trim();
    const entry = {
      name,
      description: typeof spec.description === "string" ? spec.description : "",
      inputSchema: isPlainObject(spec.inputSchema) ? spec.inputSchema : { type: "object", properties: {} },
    };
    normalized.push(entry);
    byName.set(name, entry);
  }
  return { normalized, byName };
}

async function openBotMcp({
  request = null,
  specs = [],
  invoke,
  serverName = DEFAULT_SERVER_NAME,
  handshakeTimeoutMs = DEFAULT_HANDSHAKE_TIMEOUT_MS,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
} = {}) {
  if (typeof invoke !== "function") {
    throw new TypeError("openBotMcp requires an invoke function.");
  }
  const signal = request?.signal || null;
  if (signal?.aborted) {
    throw Object.assign(new Error("Bot MCP request was already aborted."), { name: "AbortError", code: "ABORT_ERR" });
  }

  const effectiveServerName = typeof serverName === "string" && serverName.trim() ? serverName.trim() : DEFAULT_SERVER_NAME;
  const maxBytes = boundedMs(maxBodyBytes, DEFAULT_MAX_BODY_BYTES);
  const reqTimeout = boundedMs(requestTimeoutMs, DEFAULT_REQUEST_TIMEOUT_MS);
  const hsTimeout = boundedMs(handshakeTimeoutMs, DEFAULT_HANDSHAKE_TIMEOUT_MS);
  const { normalized: toolList, byName: specMap } = normalizeSpecs(specs);

  let activeToken = crypto.randomBytes(32).toString("hex");
  const issuedToken = activeToken;
  const tokenRedactor = value => {
    const text = String(value ?? "");
    return issuedToken ? text.split(issuedToken).join("[redacted]") : text;
  };

  let sessionId = null;
  let closed = false;
  let closePromise = null;
  const sockets = new Set();
  const inFlight = new Map();

  let resolveReady, rejectReady;
  let readySettled = false;
  let handshakeTimer = null;
  const ready = new Promise((resolve, reject) => {
    resolveReady = value => {
      if (readySettled) return;
      readySettled = true;
      clearTimeout(handshakeTimer);
      handshakeTimer = null;
      resolve(value);
    };
    rejectReady = err => {
      if (readySettled) return;
      readySettled = true;
      clearTimeout(handshakeTimer);
      handshakeTimer = null;
      reject(err);
    };
  });
  // Prevent unhandledRejection when a caller closes before awaiting ready.
  ready.catch(() => {});

  const server = http.createServer(handleRequest);
  server.requestTimeout = reqTimeout;
  server.headersTimeout = Math.min(reqTimeout, 15000);
  server.keepAliveTimeout = 15000;
  server.maxConnections = 64;
  server.on("connection", socket => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });

  function expectedHosts() {
    const port = server.address()?.port;
    return port ? new Set([`127.0.0.1:${port}`, `localhost:${port}`]) : new Set();
  }

  function hasDuplicateCriticalHeaders(rawHeaders) {
    const seen = new Set();
    for (let i = 0; i < rawHeaders.length; i += 2) {
      const key = String(rawHeaders[i] || "").toLowerCase();
      if (SINGLE_VALUE_HEADERS.has(key)) {
        if (seen.has(key)) return true;
        seen.add(key);
      }
    }
    return false;
  }

  async function handleRpc(body, callSignal) {
    const ok = result => ({ jsonrpc: "2.0", id: body.id, result });
    const rpcErr = (code, message) => ({ jsonrpc: "2.0", id: body.id, error: { code, message } });

    switch (body.method) {
      case "initialize":
        return ok({
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: effectiveServerName, version: "1" },
        });
      case "ping":
        return ok({});
      case "tools/list":
        resolveReady({ serverName: effectiveServerName, tools: toolList.map(t => t.name) });
        return ok({ tools: toolList });
      case "tools/call": {
        if (!isPlainObject(body.params)) {
          return rpcErr(-32602, "Invalid params");
        }
        const name = body.params.name;
        if (typeof name !== "string" || !specMap.has(name)) {
          return rpcErr(-32602, `Unknown tool: ${typeof name === "string" ? name : ""}`);
        }
        const args = body.params.arguments === undefined ? {} : body.params.arguments;
        if (!isPlainObject(args)) {
          return rpcErr(-32602, "Tool arguments must be a plain object.");
        }
        try {
          const outcome = await invoke({ callId: String(body.id), name, args, signal: callSignal });
          const isError = outcome?.kind === "rejected" || outcome?.kind === "uncertain";
          const text = tokenRedactor(JSON.stringify(outcome ?? { kind: "read", value: null }));
          return ok({ content: [{ type: "text", text }], isError });
        } catch (err) {
          const payload = {
            kind: "rejected",
            code: tokenRedactor(err?.code || "TOOL_ERROR").slice(0, 80),
            message: tokenRedactor(err?.message || "Tool execution failed.").slice(0, 1000),
          };
          return ok({ content: [{ type: "text", text: JSON.stringify(payload) }], isError: true });
        }
      }
      default:
        return rpcErr(-32601, "Method not found");
    }
  }

  async function handleRequest(req, res) {
    let pendingKey = null;
    let callController = null;
    let cancelListener = null;
    try {
      if (closed || !activeToken) throw fault(401, "Unauthorized");
      if (hasDuplicateCriticalHeaders(req.rawHeaders || [])) throw fault(400, "Duplicate request header");

      const remote = String(req.socket?.remoteAddress || "").replace(/^::ffff:/, "");
      const host = String(req.headers.host || "").toLowerCase();
      if ((remote !== "127.0.0.1" && remote !== "::1") || !expectedHosts().has(host)) {
        throw fault(403, "Forbidden");
      }
      if (req.headers.origin !== undefined) {
        throw fault(403, "Origin header is forbidden");
      }
      if (!timingSafeEqualString(req.headers.authorization || "", `Bearer ${activeToken}`)) {
        throw fault(401, "Unauthorized");
      }
      if (req.url !== "/mcp") {
        throw fault(404, "Not found");
      }
      if (req.method !== "POST" && req.method !== "DELETE") {
        return sendJson(res, 405, { error: "Method Not Allowed" }, { allow: "POST, DELETE" });
      }

      const suppliedSessionId = req.headers["mcp-session-id"];
      if (req.method === "DELETE") {
        if (suppliedSessionId === undefined) throw fault(400, "Mcp-Session-Id is required");
        if (!sessionId || !timingSafeEqualString(suppliedSessionId, sessionId)) throw fault(404, "Session not found");
        sessionId = null;
        for (const controller of inFlight.values()) controller.abort();
        inFlight.clear();
        return sendJson(res, 200, {});
      }

      if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || "")) {
        throw fault(415, "Use application/json");
      }
      if (req.headers["content-encoding"] && String(req.headers["content-encoding"]).toLowerCase() !== "identity") {
        throw fault(415, "Content encoding is unsupported");
      }
      const declaredLength = Number(req.headers["content-length"]);
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        throw fault(413, "Request too large");
      }

      const bodyBytes = await readRequestBody(req, maxBytes, reqTimeout);
      let body;
      try { body = JSON.parse(bodyBytes.toString("utf8")); } catch { throw fault(400, "Invalid JSON"); }

      const validId = body?.id === undefined || typeof body.id === "string" || (typeof body.id === "number" && Number.isFinite(body.id));
      if (!isPlainObject(body) || body.jsonrpc !== "2.0" || typeof body.method !== "string" || !validId) {
        return sendJson(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } });
      }

      // Antigravity 1.5.31 probes `server/discover` before `initialize` without a session ID.
      // Returning JSON-RPC Method Not Found lets it fall back cleanly to standard MCP initialize.
      if (body.method === "server/discover" && !sessionId && suppliedSessionId === undefined && body.id !== undefined) {
        return sendJson(res, 200, { jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "Method not found" } });
      }

      if (body.method === "initialize") {
        if (suppliedSessionId !== undefined || sessionId || body.id === undefined) {
          throw fault(400, "Invalid initialize");
        }
        sessionId = crypto.randomBytes(32).toString("hex");
      } else {
        if (suppliedSessionId === undefined) throw fault(400, "Mcp-Session-Id is required");
        if (!sessionId || !timingSafeEqualString(suppliedSessionId, sessionId)) throw fault(404, "Session not found");
        const protoHeader = req.headers["mcp-protocol-version"];
        if (protoHeader !== undefined && !SUPPORTED_PROTOCOL_VERSIONS.has(String(protoHeader))) {
          throw fault(400, "Unsupported MCP protocol version");
        }
      }

      if (body.id === undefined) {
        if (body.method === "notifications/cancelled") {
          const targetId = body.params?.requestId;
          if (targetId !== undefined) {
            inFlight.get(keyOf(targetId))?.abort();
          }
        }
        return sendJson(res, 202, undefined, { "mcp-session-id": sessionId });
      }

      pendingKey = keyOf(body.id);
      if (inFlight.has(pendingKey)) {
        pendingKey = null;
        throw fault(409, "Request ID already active");
      }

      callController = new AbortController();
      inFlight.set(pendingKey, callController);

      let resolveCancelled;
      const cancelledPromise = new Promise(resolve => {
        resolveCancelled = resolve;
      });
      cancelListener = () => {
        resolveCancelled({ jsonrpc: "2.0", id: body.id, error: { code: -32800, message: "Request cancelled" } });
      };
      callController.signal.addEventListener("abort", cancelListener, { once: true });
      if (callController.signal.aborted) cancelListener();

      const activeSessionId = sessionId;
      const response = await Promise.race([
        handleRpc(body, callController.signal),
        cancelledPromise,
      ]);
      sendJson(res, 200, response, activeSessionId ? { "mcp-session-id": activeSessionId } : {});
    } catch (err) {
      const status = err?.status || 500;
      const closeConn = status === 408 || status === 413 ? { connection: "close" } : {};
      sendJson(res, status, { error: err?.status ? tokenRedactor(err.message) : "MCP request failed" }, closeConn);
    } finally {
      if (pendingKey) inFlight.delete(pendingKey);
      if (callController && cancelListener) {
        callController.signal.removeEventListener("abort", cancelListener);
      }
    }
  }

  function onAbort() {
    close().catch(() => {});
  }

  function close() {
    if (closePromise) return closePromise;
    closed = true;
    activeToken = "";
    sessionId = null;
    clearTimeout(handshakeTimer);
    handshakeTimer = null;
    signal?.removeEventListener?.("abort", onAbort);
    rejectReady(Object.assign(new Error("Private Bot MCP server closed before discovery completed."), { code: "BOT_MCP_CLOSED" }));
    for (const controller of inFlight.values()) controller.abort();
    inFlight.clear();
    for (const socket of sockets) {
      try { socket.destroy(); } catch {}
    }
    sockets.clear();
    closePromise = new Promise(resolve => {
      if (!server.listening) {
        resolve();
        return;
      }
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(closeTimer);
        resolve();
      };
      const closeTimer = setTimeout(() => {
        try { server.closeAllConnections?.(); server.closeIdleConnections?.(); } catch {}
        done();
      }, 1500);
      closeTimer.unref?.();
      try {
        server.close(done);
        server.closeIdleConnections?.();
      } catch {
        done();
      }
    });
    return closePromise;
  }

  await new Promise((resolve, reject) => {
    const onError = err => {
      server.off("listening", onListening);
      reject(err);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(0, "127.0.0.1");
  });

  if (signal?.aborted) {
    await close();
    throw Object.assign(new Error("Bot MCP request was aborted."), { name: "AbortError", code: "ABORT_ERR" });
  }
  signal?.addEventListener?.("abort", onAbort, { once: true });

  handshakeTimer = setTimeout(() => {
    rejectReady(Object.assign(new Error(`Private Bot MCP discovery (tools/list) timed out after ${hsTimeout}ms.`), { code: "BOT_MCP_HANDSHAKE_TIMEOUT" }));
  }, hsTimeout);
  handshakeTimer.unref?.();

  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    headers: { Authorization: `Bearer ${issuedToken}` },
    serverName: effectiveServerName,
    ready,
    close,
    tokenRedactor,
  };
}

module.exports = { openBotMcp };
