"use strict";
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const MCP_PROTOCOL_VERSION = "2025-11-25";

function resolveBotExtensionPath(file = path.resolve(__filename), exists = fs.existsSync) {
  const value = String(file || path.resolve(__filename));
  const unpacked = value.replace(/([\\/])app\.asar\1/, "$1app.asar.unpacked$1");
  return unpacked !== value && exists(unpacked) ? unpacked : value;
}

function loadBotExtensionConfig(env = process.env) {
  const configPath = String(env.PENECHO_BOT_EXT_CONFIG || "").trim();
  if (!configPath) {
    throw new Error("PenEcho Bot extension requires PENECHO_BOT_EXT_CONFIG.");
  }
  const raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const url = String(raw?.url || "").trim();
  const token = String(env.PENECHO_BOT_MCP_TOKEN || raw?.token || "").trim();
  const serverName = String(raw?.serverName || "penecho-bot").trim() || "penecho-bot";
  const specs = Array.isArray(raw?.specs) ? raw.specs : [];
  if (!url) throw new Error("PenEcho Bot extension config is missing endpoint URL.");
  if (!token) throw new Error("PenEcho Bot extension config is missing authorization token.");
  return { url, token, serverName, specs };
}

function postLoopbackJson(urlStr, headers, bodyObj, { method = "POST", signal = null, timeoutMs = 60000 } = {}) {
  const parsed = new URL(urlStr);
  if (parsed.protocol !== "http:" || (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost" && parsed.hostname !== "::1")) {
    return Promise.reject(new Error("PenEcho Bot extension refuses non-loopback endpoint URLs."));
  }
  const body = bodyObj === undefined ? "" : JSON.stringify(bodyObj);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener?.("abort", onAbort);
      if (err) reject(err);
      else resolve(value);
    };
    const reqHeaders = {
      ...headers,
      ...(body ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {}),
    };
    const req = http.request({
      host: parsed.hostname,
      port: Number(parsed.port),
      path: parsed.pathname + parsed.search,
      method,
      headers: reqHeaders,
      timeout: timeoutMs,
    }, res => {
      const chunks = [];
      res.on("data", c => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        if (text) {
          try { json = JSON.parse(text); } catch {}
        }
        finish(null, { status: res.statusCode, headers: res.headers, json, text });
      });
    });
    const onAbort = () => {
      try { req.destroy(); } catch {}
      finish(Object.assign(new Error("PenEcho Bot tool request aborted."), { name: "AbortError", code: "ABORT_ERR" }));
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener?.("abort", onAbort, { once: true });
    req.on("timeout", () => {
      try { req.destroy(); } catch {}
      finish(new Error("PenEcho Bot tool request timed out."));
    });
    req.on("error", err => finish(err));
    if (body) req.write(body);
    req.end();
  });
}

function createMcpClient({ url, token, serverName = "penecho-bot" }) {
  const authHeaders = { Authorization: `Bearer ${token}` };
  let sessionId = "";
  let rpcSeq = 0;
  let initPromise = null;

  async function ensureSession(signal = null) {
    if (sessionId) return sessionId;
    if (!initPromise) {
      initPromise = (async () => {
        const initRes = await postLoopbackJson(url, authHeaders, {
          jsonrpc: "2.0",
          id: ++rpcSeq,
          method: "initialize",
          params: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: { name: `${serverName}-extension`, version: "1" },
          },
        }, { signal });
        if (initRes.status !== 200 || initRes.json?.error) {
          throw new Error(initRes.json?.error?.message || `MCP initialize failed (HTTP ${initRes.status}).`);
        }
        const sid = String(initRes.headers["mcp-session-id"] || "");
        if (!sid) throw new Error("MCP server did not return a session ID.");

        await postLoopbackJson(url, { ...authHeaders, "mcp-session-id": sid }, {
          jsonrpc: "2.0",
          method: "notifications/initialized",
          params: {},
        }, { signal });

        const listRes = await postLoopbackJson(url, { ...authHeaders, "mcp-session-id": sid }, {
          jsonrpc: "2.0",
          id: ++rpcSeq,
          method: "tools/list",
          params: {},
        }, { signal });
        if (listRes.status !== 200 || listRes.json?.error) {
          throw new Error(listRes.json?.error?.message || `MCP tools/list failed (HTTP ${listRes.status}).`);
        }
        sessionId = sid;
        return sid;
      })().catch(err => {
        initPromise = null;
        throw err;
      });
    }
    return initPromise;
  }

  async function callTool(name, args = {}, { callId = "", signal = null } = {}) {
    const sid = await ensureSession(signal);
    const id = callId ? `${callId}-${++rpcSeq}` : ++rpcSeq;
    const onAbort = () => {
      postLoopbackJson(url, { ...authHeaders, "mcp-session-id": sid }, {
        jsonrpc: "2.0",
        method: "notifications/cancelled",
        params: { requestId: id },
      }).catch(() => {});
    };
    signal?.addEventListener?.("abort", onAbort, { once: true });
    try {
      const res = await postLoopbackJson(url, { ...authHeaders, "mcp-session-id": sid }, {
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args && typeof args === "object" && !Array.isArray(args) ? args : {} },
      }, { signal });
      if (res.status !== 200) {
        const msg = res.json?.error || `Tool endpoint returned HTTP ${res.status}.`;
        return {
          content: [{ type: "text", text: JSON.stringify({ kind: "rejected", code: "BOT_MCP_HTTP_ERROR", message: String(msg) }) }],
          details: { isError: true },
        };
      }
      if (res.json?.error) {
        return {
          content: [{ type: "text", text: JSON.stringify({ kind: "rejected", code: "BOT_MCP_RPC_ERROR", message: String(res.json.error.message || "Tool error") }) }],
          details: { isError: true },
        };
      }
      const result = res.json?.result || {};
      const content = Array.isArray(result.content) && result.content.length
        ? result.content
        : [{ type: "text", text: JSON.stringify({ kind: "read", value: null }) }];
      return {
        content,
        details: { isError: Boolean(result.isError) },
      };
    } finally {
      signal?.removeEventListener?.("abort", onAbort);
    }
  }

  async function close() {
    if (!sessionId) return;
    const sid = sessionId;
    sessionId = "";
    initPromise = null;
    await postLoopbackJson(url, { ...authHeaders, "mcp-session-id": sid }, undefined, { method: "DELETE", timeoutMs: 2000 }).catch(() => {});
  }

  return { ensureSession, callTool, close };
}

function createBotExtension(configOverride = null) {
  return async function penechoBotExtension(pi) {
    const config = configOverride || loadBotExtensionConfig(process.env);
    const client = createMcpClient(config);

    const allowedTools = new Set();

    for (const spec of config.specs) {
      if (!spec || typeof spec.name !== "string" || !spec.name.trim()) continue;
      const toolName = spec.name.trim();
      allowedTools.add(toolName);
      const inputSchema = spec.inputSchema && typeof spec.inputSchema === "object"
        ? spec.inputSchema
        : { type: "object", properties: {}, additionalProperties: false };

      pi.registerTool({
        name: toolName,
        label: toolName,
        description: typeof spec.description === "string" ? spec.description : "",
        parameters: inputSchema,
        async execute(toolCallId, params, signal) {
          let callId = "";
          let args = {};
          let abortSignal = null;
          if (typeof toolCallId === "string") {
            callId = toolCallId;
            args = params && typeof params === "object" ? params : {};
            abortSignal = signal || null;
          } else if (toolCallId && typeof toolCallId === "object") {
            args = toolCallId;
            abortSignal = params || null;
          }
          return client.callTool(toolName, args, { callId, signal: abortSignal });
        },
      });
    }

    // Enforce hard host isolation inside Pi/omp: restrict active tools and hard-block any non-Bot tool call.
    pi.on?.("session_start", () => {
      try { pi.setActiveTools?.([...allowedTools]); } catch {}
    });
    pi.on?.("tool_call", event => {
      const name = String(event?.toolName || event?.name || "").trim();
      if (!allowedTools.has(name)) {
        return {
          block: true,
          reason: "Blocked by PenEcho Bot host isolation: only bound Bot tools are permitted.",
        };
      }
    });
    pi.on?.("session_shutdown", () => client.close());
    // Eagerly discover tools so openBotMcp.ready resolves and any handshake/tools/list failure surfaces visibly.
    await client.ensureSession();
  };
}

const defaultExtension = createBotExtension();
defaultExtension.default = defaultExtension;
defaultExtension.createBotExtension = createBotExtension;
defaultExtension.loadBotExtensionConfig = loadBotExtensionConfig;
defaultExtension.resolveBotExtensionPath = resolveBotExtensionPath;
defaultExtension.createMcpClient = createMcpClient;

module.exports = defaultExtension;
