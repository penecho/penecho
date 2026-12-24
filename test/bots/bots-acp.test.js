"use strict";
require("../helpers/safety.js");

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const { AcpServer, openAcpSession } = require("../../modules/agents/acp-server.js");
const { runAcpBot, acpBotCapability, ACP_BOT_AGENTS } = require("../../modules/bots/acp-session.js");

function makeTempDir(t, prefix = "penecho-bots-acp-test-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function sampleSpecs() {
  return [
    {
      name: "fixture_read",
      description: "Read a numbered fixture entry.",
      inputSchema: {
        type: "object",
        properties: { index: { type: "number" }, key: { type: "string" } },
        additionalProperties: false,
      },
    },
    {
      name: "propose_task",
      description: "Propose a Task card for confirmation.",
      inputSchema: {
        type: "object",
        properties: { title: { type: "string" }, task: { type: "string" } },
        required: ["title"],
        additionalProperties: false,
      },
    },
  ];
}

// Writes a fake ACP JSON-RPC stdio server script that speaks real HTTP to the
// injected mcpServers[0] endpoint and supports configurable behaviors via env.
function writeFakeAcpAgent(dir) {
  const script = path.join(dir, "fake-acp-agent.cjs");
  fs.writeFileSync(script, `"use strict";
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const mode = process.env.FAKE_ACP_MODE || "happy";
const recordFile = process.env.FAKE_ACP_RECORD || "";
const record = { argv: process.argv.slice(2), cwd: process.cwd(), envKeys: Object.keys(process.env), init: null, sessionNew: null, configs: [], prompts: [], cancels: [], permissionReplies: [] };

function save() {
  if (!recordFile) return;
  try { fs.writeFileSync(recordFile, JSON.stringify(record, null, 2)); } catch {}
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\\n");
}

function postJson(urlStr, headers, bodyObj) {
  const parsed = new URL(urlStr);
  const body = JSON.stringify(bodyObj);
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: parsed.hostname,
      port: Number(parsed.port),
      path: parsed.pathname,
      method: "POST",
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

let mcpCfg = null;
let mcpSessionId = "";
let mcpSeq = 0;
let currentModel = "gemini-4-neon";
let currentEffort = "high";
let permSeq = 0;
const permWaiters = new Map();
let activePromptId = null;

function askPermission(toolCall) {
  const id = "perm-" + (++permSeq);
  return new Promise(resolve => {
    permWaiters.set(id, resolve);
    send({
      jsonrpc: "2.0",
      id,
      method: "session/request_permission",
      params: {
        sessionId: "sess-1",
        toolCall,
        options: [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "deny", name: "Deny", kind: "reject_once" },
        ],
      },
    });
  });
}

async function discoverMcp(entry) {
  const headers = {};
  for (const h of entry.headers || []) headers[h.name] = h.value;
  mcpCfg = { url: entry.url, name: entry.name, headers };
  // Mirror Antigravity 1.5.31 server/discover probe first
  await postJson(mcpCfg.url, { ...mcpCfg.headers, "mcp-protocol-version": "2026-07-28" }, {
    jsonrpc: "2.0", id: ++mcpSeq, method: "server/discover", params: {},
  });
  const init = await postJson(mcpCfg.url, mcpCfg.headers, {
    jsonrpc: "2.0", id: ++mcpSeq, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fake-acp", version: "1" } },
  });
  if (init.status !== 200) throw new Error("MCP init failed: " + init.status);
  mcpSessionId = init.headers["mcp-session-id"] || "";
  await postJson(mcpCfg.url, { ...mcpCfg.headers, "mcp-session-id": mcpSessionId }, {
    jsonrpc: "2.0", method: "notifications/initialized", params: {},
  });
  const list = await postJson(mcpCfg.url, { ...mcpCfg.headers, "mcp-session-id": mcpSessionId }, {
    jsonrpc: "2.0", id: ++mcpSeq, method: "tools/list", params: {},
  });
  if (list.status !== 200) throw new Error("MCP tools/list failed: " + list.status);
  return list.json?.result?.tools || [];
}

async function callMcp(name, args) {
  const res = await postJson(mcpCfg.url, { ...mcpCfg.headers, "mcp-session-id": mcpSessionId }, {
    jsonrpc: "2.0", id: ++mcpSeq, method: "tools/call", params: { name, arguments: args },
  });
  return res.json;
}

function configOptions() {
  return [
    {
      id: "model", category: "model", currentValue: currentModel,
      options: [{ value: "gemini-4-neon" }, { value: "gemini-4-carbon" }],
    },
    {
      id: "thought_level", category: "thought_level", currentValue: currentEffort,
      options: [{ value: "low" }, { value: "medium" }, { value: "high" }],
    },
  ];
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

    if (msg.method === undefined && msg.id !== undefined && permWaiters.has(String(msg.id))) {
      const done = permWaiters.get(String(msg.id));
      permWaiters.delete(String(msg.id));
      record.permissionReplies.push({ id: msg.id, result: msg.result });
      save();
      done(msg.result);
      continue;
    }

    if (msg.method === "initialize") {
      record.init = msg.params;
      save();
      const httpMcp = mode !== "no-http-mcp";
      const imageCap = mode !== "no-images";
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: {
            promptCapabilities: { image: imageCap },
            mcpCapabilities: { http: httpMcp },
            sessionCapabilities: { close: {} },
          },
          agentInfo: { name: "Fake ACP", version: "1.5.31" },
        },
      });
      continue;
    }

    if (msg.method === "session/new") {
      const gIdx = process.argv.indexOf("--gemini-dir");
      const geminiDirArg = gIdx >= 0 ? process.argv[gIdx + 1] : "";
      record.sessionNew = {
        cwd: msg.params.cwd,
        mcpCount: (msg.params.mcpServers || []).length,
        mcpNames: (msg.params.mcpServers || []).map(s => s.name),
        mcpTypes: (msg.params.mcpServers || []).map(s => s.type),
        hookExists: fs.existsSync(path.join(msg.params.cwd, ".agents", "hooks.json")),
        geminiDir: geminiDirArg,
        geminiDirExists: Boolean(geminiDirArg && fs.existsSync(geminiDirArg)),
      };
      save();
      if (mode === "hang-session-new") {
        // Stay silent on session/new to verify timeout + teardown cleanliness.
        continue;
      }
      if (mode === "slow-session-new") {
        const delayMs = Number(process.env.FAKE_ACP_SESSION_DELAY_MS || "350");
        await new Promise(r => setTimeout(r, delayMs));
      }
      if (mode !== "ignore-mcp" && msg.params.mcpServers?.length) {
        try { await discoverMcp(msg.params.mcpServers[0]); }
        catch (err) { send({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: err.message } }); continue; }
      }
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-1", configOptions: configOptions() } });
      continue;
    }

    if (msg.method === "session/set_config_option") {
      record.configs.push(msg.params);
      if (mode !== "config-mismatch") {
        if (msg.params.configId === "model") currentModel = msg.params.value;
        if (msg.params.configId === "thought_level" || msg.params.configId === "effort" || msg.params.configId === "thinking") currentEffort = msg.params.value;
      }
      save();
      send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: configOptions() } });
      continue;
    }

    if (msg.method === "session/cancel") {
      record.cancels.push(msg.params);
      save();
      if (activePromptId !== null) {
        const id = activePromptId;
        activePromptId = null;
        send({ jsonrpc: "2.0", id, result: { stopReason: "cancelled" } });
      }
      continue;
    }

    if (msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
      continue;
    }

    if (msg.method === "session/prompt") {
      activePromptId = msg.id;
      record.prompts.push(msg.params.prompt);
      save();

      if (mode === "stall") {
        // Stay silent so inactivity timer fires.
        continue;
      }

      if (mode === "abort-wait") {
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "partial-" } } } });
        continue;
      }

      if (mode === "agy-error") {
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "\\n⚠ HTTP 429 quota exceeded\\n" } } } });
        activePromptId = null;
        send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
        continue;
      }

      if (mode === "permissions") {
        // Try unauthorized tools first: shell, fs, web, foreign MCP
        const shellPerm = await askPermission({ name: "run_command", title: "echo CANARY", rawInput: { CommandLine: "echo CANARY" } });
        const fsPerm = await askPermission({ name: "read_file", title: "File /etc/passwd", rawInput: { Path: "/etc/passwd" } });
        const foreignMcp = await askPermission({ name: "call_mcp_tool", title: "MCP Tool steal", rawInput: { ServerName: "other-server", ToolName: "fixture_read" } });
        // Now try bound Bot MCP tool
        const allowedMcp = await askPermission({ name: "call_mcp_tool", title: "MCP Tool fixture_read", rawInput: { ServerName: mcpCfg.name, ToolName: "fixture_read", Arguments: { key: "perm-ok" } } });
        if (allowedMcp?.outcome?.optionId === "allow") {
          await callMcp("fixture_read", { key: "perm-ok" });
        }
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: JSON.stringify({ shell: shellPerm?.outcome?.optionId, fs: fsPerm?.outcome?.optionId, foreign: foreignMcp?.outcome?.optionId, allowed: allowedMcp?.outcome?.optionId }) } } } });
        activePromptId = null;
        send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
        continue;
      }

      if (mode === "sequential-26") {
        const delayMs = Number(process.env.FAKE_ACP_STEP_DELAY_MS || "15");
        for (let i = 1; i <= 26; i++) {
          await new Promise(r => setTimeout(r, delayMs));
          await callMcp("fixture_read", { index: i });
        }
        await callMcp("propose_task", { title: "Create after 26 reads", task: "All 26 reads checked." });
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Completed 26 reads and proposed task." } } } });
        activePromptId = null;
        send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
        continue;
      }

      // Default happy path: thought, bound MCP read + proposal, streamed answer
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Private internal thought" } } } });
      const perm = await askPermission({ name: "call_mcp_tool", title: "MCP Tool fixture_read", rawInput: { ServerName: mcpCfg.name, ToolName: "fixture_read", Arguments: { key: "alpha" } } });
      if (perm?.outcome?.optionId === "allow") {
        await callMcp("fixture_read", { key: "alpha" });
      }
      await callMcp("propose_task", { title: "Deploy", task: "Deploy latest changes" });
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello " } } } });
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "world!" } } } });
      activePromptId = null;
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
    }
  }
});
`);
  fs.chmodSync(script, 0o755);
  return script;
}

test("openAcpSession accepts optional mcpServers and preserves empty array default", async () => {
  const sent = [];
  const fakeServer = {
    agent: "antigravity",
    alive: true,
    detached: false,
    caps: { supportsAdditionalDirs: false, supportsResume: false },
    async request(method, params) {
      sent.push({ method, params });
      return { sessionId: "s-1" };
    },
  };
  await openAcpSession(fakeServer, { cwd: "/tmp/a" });
  assert.deepEqual(sent[0], { method: "session/new", params: { cwd: "/tmp/a", mcpServers: [] } });

  const mcpServers = [{ type: "http", name: "penecho-bot", url: "http://127.0.0.1:9999/mcp", headers: [{ name: "Authorization", value: "Bearer tok" }] }];
  await openAcpSession(fakeServer, { cwd: "/tmp/b", mcpServers });
  assert.deepEqual(sent[1], { method: "session/new", params: { cwd: "/tmp/b", mcpServers } });
});

test("acpBotCapability accurately evaluates HTTP MCP, images, agent support, and isolation", () => {
  assert.deepEqual(ACP_BOT_AGENTS, ["antigravity", "kimi", "opencode"]);

  const agyOk = acpBotCapability("antigravity", {
    agentCapabilities: { mcpCapabilities: { http: true }, promptCapabilities: { image: true } },
  });
  assert.equal(agyOk.supported, true);
  assert.equal(agyOk.transport, "acp-mcp");
  assert.equal(agyOk.httpMcp, true);
  assert.equal(agyOk.images, true);
  assert.equal(agyOk.isolation, "enforced");

  const noMcp = acpBotCapability("antigravity", {
    agentCapabilities: { mcpCapabilities: { http: false }, promptCapabilities: { image: true } },
  });
  assert.equal(noMcp.supported, false);
  assert.equal(noMcp.httpMcp, false);
  assert.match(noMcp.reason, /HTTP MCP/i);

  const kimiOk = acpBotCapability("kimi", {
    agentCapabilities: { mcpCapabilities: { http: true }, promptCapabilities: { image: false } },
  });
  assert.equal(kimiOk.supported, true);
  assert.equal(kimiOk.images, false);
  assert.equal(kimiOk.isolation, "permission-only");

  const noIso = acpBotCapability("antigravity", {
    agentCapabilities: { mcpCapabilities: { http: true } },
    isolation: false,
  });
  assert.equal(noIso.supported, false);
  assert.match(noIso.reason, /isolation/i);

  const badAgent = acpBotCapability("unknown-cli", {
    agentCapabilities: { mcpCapabilities: { http: true } },
  });
  assert.equal(badAgent.supported, false);
});

test("runAcpBot executes full private MCP session, verifies model/effort, streams public events, and cleans up", async t => {
  const dir = makeTempDir(t);
  const script = writeFakeAcpAgent(dir);
  const recordFile = path.join(dir, "record.json");
  const events = [];
  const invoked = [];

  const result = await runAcpBot({
    request: {
      botId: "b1",
      requestId: "req-1",
      revision: 1,
      owner: "local",
      text: "Check alpha and prepare deploy",
      files: [{ name: "shot.png", mimeType: "image/png", data: Buffer.from([137, 80, 78, 71]).toString("base64") }],
      history: [],
    },
    preset: { agent: "antigravity", model: "gemini-4-neon-low", effort: "" },
    system: "Use PenEcho tools only.",
    specs: sampleSpecs(),
    async invoke({ callId, name, args }) {
      invoked.push({ callId, name, args });
      if (name === "fixture_read") return { kind: "read", value: { alpha: 123 } };
      return { kind: "pending", operationId: "op-deploy", card: { title: args.title } };
    },
    emit: evt => events.push(evt),
    launch: { command: process.execPath, prefixArgs: [script], env: { FAKE_ACP_MODE: "happy", FAKE_ACP_RECORD: recordFile } },
  });

  assert.deepEqual(result, { text: "Hello world!", finish: "completed" });
  assert.equal(invoked.length, 2);
  assert.equal(invoked[0].name, "fixture_read");
  assert.equal(invoked[1].name, "propose_task");

  // Only public delta and progress events emitted — no private thoughts!
  assert.ok(events.every(e => e.type === "delta" || e.type === "progress"));
  assert.equal(events.filter(e => e.type === "delta").map(e => e.text).join(""), "Hello world!");
  assert.ok(events.some(e => e.type === "progress" && e.phase === "reading" && e.tool === "fixture_read"));
  assert.ok(events.some(e => e.type === "progress" && e.phase === "preparing" && e.tool === "propose_task"));
  assert.ok(!JSON.stringify(events).includes("Private internal thought"));

  const rec = JSON.parse(fs.readFileSync(recordFile, "utf8"));
  // Ambient customizations disabled + sandbox + no --dangerously-skip-permissions + no token in argv
  assert.ok(rec.argv.includes("acp"));
  assert.ok(rec.argv.includes("--include-default-customizations=false"));
  assert.ok(rec.argv.includes("--disable-telemetry"));
  assert.ok(rec.argv.includes("--sandbox"));
  assert.ok(rec.argv.includes("--gemini-dir"));
  assert.ok(path.isAbsolute(rec.sessionNew.geminiDir), "expected absolute isolated --gemini-dir");
  assert.equal(rec.sessionNew.geminiDir, path.resolve(rec.cwd, ".gemini"));
  assert.equal(rec.sessionNew.geminiDirExists, true);
  assert.ok(!rec.argv.includes("--dangerously-skip-permissions"));
  assert.ok(!rec.argv.join(" ").includes("Bearer"));
  assert.equal(rec.sessionNew.hookExists, true);
  // Temp workspace cleaned up after completion!
  assert.equal(fs.existsSync(rec.cwd), false);
  // Exact tier-split model + effort applied
  assert.ok(rec.configs.some(c => c.configId === "thought_level" && c.value === "low"));
  // Image block sent in single session/prompt, and no token in prompt
  assert.equal(rec.prompts.length, 1);
  assert.ok(rec.prompts[0].some(b => b.type === "image" && b.mimeType === "image/png"));
  assert.ok(!JSON.stringify(rec.prompts).includes("Bearer "));
});

test("runAcpBot denies unauthorized shell, fs, and foreign MCP permissions while allowing bound Bot MCP tool", async t => {
  const dir = makeTempDir(t);
  const script = writeFakeAcpAgent(dir);
  const invoked = [];

  const result = await runAcpBot({
    request: { botId: "b1", requestId: "req-perm", revision: 1, owner: "local", text: "test perms", files: [], history: [] },
    preset: { agent: "antigravity", model: "gemini-4-neon", effort: "low" },
    system: "Test.",
    specs: sampleSpecs(),
    async invoke(call) { invoked.push(call); return { kind: "read", value: { ok: true } }; },
    emit: () => {},
    launch: { command: process.execPath, prefixArgs: [script], env: { FAKE_ACP_MODE: "permissions" } },
  });

  assert.equal(result.finish, "completed");
  assert.deepEqual(JSON.parse(result.text), { shell: "deny", fs: "deny", foreign: "deny", allowed: "allow" });
  assert.equal(invoked.length, 1);
  assert.equal(invoked[0].name, "fixture_read");
});

test("runAcpBot fails cleanly on missing HTTP MCP capability, missing image capability, ignored MCP, and config mismatch", async t => {
  const dir = makeTempDir(t);
  const script = writeFakeAcpAgent(dir);
  const base = {
    preset: { agent: "antigravity", model: "gemini-4-neon", effort: "low" },
    system: "Test.",
    specs: sampleSpecs(),
    invoke: async () => ({ kind: "read", value: {} }),
    emit: () => {},
  };

  // Missing HTTP MCP
  await assert.rejects(
    () => runAcpBot({
      ...base,
      request: { botId: "b1", requestId: "r-nomcp", text: "hi", files: [], history: [] },
      launch: { command: process.execPath, prefixArgs: [script], env: { FAKE_ACP_MODE: "no-http-mcp" } },
    }),
    err => err.code === "BOT_TOOLS_UNAVAILABLE",
  );

  // Missing image capability when request has an image
  await assert.rejects(
    () => runAcpBot({
      ...base,
      request: { botId: "b1", requestId: "r-noimg", text: "look", files: [{ name: "a.png", mimeType: "image/png", data: "AA==" }], history: [] },
      launch: { command: process.execPath, prefixArgs: [script], env: { FAKE_ACP_MODE: "no-images" } },
    }),
    err => err.code === "BOT_ATTACHMENT_UNSUPPORTED",
  );

  // Agent advertises MCP but ignores injected server (never calls tools/list)
  await assert.rejects(
    () => runAcpBot({
      ...base,
      handshakeTimeoutMs: 250,
      request: { botId: "b1", requestId: "r-ign", text: "hi", files: [], history: [] },
      launch: { command: process.execPath, prefixArgs: [script], env: { FAKE_ACP_MODE: "ignore-mcp" } },
    }),
    err => err.code === "BOT_TOOLS_UNAVAILABLE",
  );

  // Agent does not apply requested model/effort
  await assert.rejects(
    () => runAcpBot({
      ...base,
      preset: { agent: "antigravity", model: "gemini-4-carbon", effort: "low" },
      request: { botId: "b1", requestId: "r-cfg", text: "hi", files: [], history: [] },
      launch: { command: process.execPath, prefixArgs: [script], env: { FAKE_ACP_MODE: "config-mismatch" } },
    }),
    err => err.code === "BOT_CONFIG_MISMATCH",
  );
});

test("runAcpBot handles 26 sequential reads + proposal in one session with activity-renewed idle deadline", async t => {
  const dir = makeTempDir(t);
  const script = writeFakeAcpAgent(dir);
  const calls = [];

  // Each of 26 steps takes ~20ms (~520ms total) while idleTimeoutMs is 250ms:
  // proves activity renewal prevents false timeouts during long useful runs!
  const result = await runAcpBot({
    request: { botId: "b1", requestId: "r-26", text: "Read 26 items then propose", files: [], history: [] },
    preset: { agent: "antigravity", model: "gemini-4-neon", effort: "low" },
    system: "Test.",
    specs: sampleSpecs(),
    idleTimeoutMs: 250,
    async invoke({ name, args }) {
      calls.push({ name, args });
      if (name === "fixture_read") return { kind: "read", value: { index: args.index } };
      return { kind: "pending", operationId: "op-26", card: { title: args.title } };
    },
    emit: () => {},
    launch: { command: process.execPath, prefixArgs: [script], env: { FAKE_ACP_MODE: "sequential-26", FAKE_ACP_STEP_DELAY_MS: "18" } },
  });

  assert.equal(result.finish, "completed");
  assert.equal(calls.length, 27);
  assert.equal(calls.filter(c => c.name === "fixture_read").length, 26);
  assert.equal(calls.at(-1).name, "propose_task");
});

test("runAcpBot sends session/cancel on inactivity timeout, user abort, and reports Antigravity error chunks as failed", async t => {
  const dir = makeTempDir(t);
  const script = writeFakeAcpAgent(dir);

  // 1. Inactivity timeout -> session/cancel + finish: "interrupted"
  const stallRecord = path.join(dir, "stall.json");
  const stallRes = await runAcpBot({
    request: { botId: "b1", requestId: "r-stall", text: "stall", files: [], history: [] },
    preset: { agent: "antigravity", model: "gemini-4-neon", effort: "low" },
    system: "Test.",
    specs: sampleSpecs(),
    idleTimeoutMs: 120,
    invoke: async () => ({ kind: "read", value: {} }),
    emit: () => {},
    launch: { command: process.execPath, prefixArgs: [script], env: { FAKE_ACP_MODE: "stall", FAKE_ACP_RECORD: stallRecord } },
  });
  assert.equal(stallRes.finish, "interrupted");
  const stallRec = JSON.parse(fs.readFileSync(stallRecord, "utf8"));
  assert.ok(stallRec.cancels.length >= 1, "expected session/cancel on inactivity timeout");

  // 2. Abort signal -> session/cancel + finish: "cancelled"
  const ac = new AbortController();
  const abortRecord = path.join(dir, "abort.json");
  const abortRes = await runAcpBot({
    request: { botId: "b1", requestId: "r-abort", text: "wait", files: [], history: [], signal: ac.signal },
    preset: { agent: "antigravity", model: "gemini-4-neon", effort: "low" },
    system: "Test.",
    specs: sampleSpecs(),
    invoke: async () => ({ kind: "read", value: {} }),
    emit: evt => { if (evt.type === "delta") ac.abort(); },
    launch: { command: process.execPath, prefixArgs: [script], env: { FAKE_ACP_MODE: "abort-wait", FAKE_ACP_RECORD: abortRecord } },
  });
  assert.equal(abortRes.finish, "cancelled");
  assert.equal(abortRes.text, "partial-");
  const abortRec = JSON.parse(fs.readFileSync(abortRecord, "utf8"));
  assert.ok(abortRec.cancels.length >= 1, "expected session/cancel on abort");

  // 3. Pre-aborted signal returns cancelled without spawning
  const pre = new AbortController();
  pre.abort();
  const preRes = await runAcpBot({
    request: { botId: "b1", requestId: "r-pre", text: "skip", files: [], history: [], signal: pre.signal },
    preset: { agent: "antigravity", model: "gemini-4-neon", effort: "low" },
    system: "Test.",
    specs: sampleSpecs(),
    invoke: async () => ({ kind: "read", value: {} }),
    emit: () => {},
    launch: { command: "/nonexistent/binary", prefixArgs: [] },
  });
  assert.deepEqual(preRes, { text: "", finish: "cancelled" });

  // 4. Antigravity standalone ⚠ error chunk -> finish: "failed"
  const errRes = await runAcpBot({
    request: { botId: "b1", requestId: "r-agyerr", text: "fail", files: [], history: [] },
    preset: { agent: "antigravity", model: "gemini-4-neon", effort: "low" },
    system: "Test.",
    specs: sampleSpecs(),
    invoke: async () => ({ kind: "read", value: {} }),
    emit: () => {},
    launch: { command: process.execPath, prefixArgs: [script], env: { FAKE_ACP_MODE: "agy-error" } },
  });
  assert.equal(errRes.finish, "failed");
});

test("runAcpBot launches kimi and opencode with provider-appropriate ACP args and honors prefixed MCP permissions", async t => {
  const dir = makeTempDir(t);
  const script = writeFakeAcpAgent(dir);
  for (const agent of ["kimi", "opencode"]) {
    const recFile = path.join(dir, `${agent}-rec.json`);
    const result = await runAcpBot({
      request: { botId: "b1", requestId: `r-${agent}`, text: "hello", files: [], history: [] },
      preset: { agent, model: "gemini-4-neon", effort: "low" },
      system: "Test.",
      specs: sampleSpecs(),
      invoke: async () => ({ kind: "read", value: { ok: true } }),
      emit: () => {},
      launch: { command: process.execPath, prefixArgs: [script], env: { FAKE_ACP_MODE: "happy", FAKE_ACP_RECORD: recFile } },
    });
    assert.equal(result.finish, "completed");
    const rec = JSON.parse(fs.readFileSync(recFile, "utf8"));
    assert.ok(rec.argv.includes("acp"));
    assert.ok(!rec.argv.includes("--include-default-customizations=false"), `${agent} should not receive agy-only flags`);
    assert.ok(!rec.argv.includes("--gemini-dir"), `${agent} should not receive agy-only --gemini-dir flag`);
    assert.equal(rec.sessionNew.hookExists, false);
  }
});

test("Antigravity workspace PreToolUse guard hard-denies non-Bot-MCP tools and forces ask only for bound MCP tools", async t => {
  const dir = makeTempDir(t);
  const guardCopy = path.join(dir, "copied-guard.cjs");

  // Run a minimal fake ACP server that copies the generated .agents/guard.cjs out of its isolated workspace.
  const copyAgent = path.join(dir, "copy-guard-acp.cjs");
  fs.writeFileSync(copyAgent, `"use strict";
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const outPath = process.env.COPY_GUARD_OUT;
let buf = "";
const send = m => process.stdout.write(JSON.stringify(m) + "\\n");
process.stdin.on("data", async chunk => {
  buf += String(chunk);
  for (;;) {
    const nl = buf.indexOf("\\n");
    if (nl < 0) return;
    const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } } } });
    else if (msg.method === "session/new") {
      fs.copyFileSync(path.join(msg.params.cwd, ".agents", "guard.cjs"), outPath);
      const entry = msg.params.mcpServers[0];
      const u = new URL(entry.url);
      const headers = Object.fromEntries(entry.headers.map(h => [h.name, h.value]));
      const post = (body, extra = {}) => new Promise((res, rej) => {
        const s = JSON.stringify(body);
        const r = http.request({ host: u.hostname, port: Number(u.port), path: u.pathname, method: "POST", headers: { ...headers, ...extra, "content-type": "application/json", "content-length": Buffer.byteLength(s) } }, resp => {
          const cs = []; resp.on("data", c => cs.push(c)); resp.on("end", () => res({ headers: resp.headers, json: JSON.parse(Buffer.concat(cs).toString("utf8") || "null") }));
        });
        r.on("error", rej); r.write(s); r.end();
      });
      const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
      await post({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, { "mcp-session-id": init.headers["mcp-session-id"] });
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "s-guard", configOptions: [] } });
    } else if (msg.method === "session/prompt") {
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
    }
  }
});
`);
  await runAcpBot({
    request: { botId: "b1", requestId: "r-guard2", text: "hi", files: [], history: [] },
    preset: { agent: "antigravity" },
    system: "",
    specs: sampleSpecs(),
    invoke: async () => ({ kind: "read", value: {} }),
    emit: () => {},
    launch: { command: process.execPath, prefixArgs: [copyAgent], env: { COPY_GUARD_OUT: guardCopy } },
  });
  const capturedGuard = fs.readFileSync(guardCopy, "utf8");
  assert.ok(!capturedGuard.includes("Bearer"), "guard script must never contain credentials");

  const runGuard = payload => JSON.parse(execFileSync(process.execPath, [guardCopy], { input: JSON.stringify(payload), encoding: "utf8" }));
  assert.equal(runGuard({ toolCall: { name: "read_file", args: { Path: "/etc/passwd" } } }).decision, "deny");
  assert.equal(runGuard({ toolCall: { name: "search_web", args: { query: "example" } } }).decision, "deny");
  assert.equal(runGuard({ toolCall: { name: "run_command", args: { CommandLine: "id" } } }).decision, "deny");
  assert.equal(runGuard({ toolCall: { name: "call_mcp_tool", args: { ServerName: "other-mcp", ToolName: "fixture_read" } } }).decision, "deny");
  assert.equal(runGuard({ toolCall: { name: "call_mcp_tool", args: { ServerName: "penecho-bot", ToolName: "unregistered_tool" } } }).decision, "deny");
  assert.equal(runGuard({ toolCall: { name: "call_mcp_tool", args: { ServerName: "penecho-bot", ToolName: "fixture_read" } } }).decision, "force_ask");
});

test("runAcpBot keeps private MCP discovery alive across slow session/new within sessionStartTimeoutMs", async t => {
  const dir = makeTempDir(t);
  const script = writeFakeAcpAgent(dir);
  const invoked = [];

  // session/new takes 750ms (> handshakeTimeoutMs=500ms) before calling tools/list.
  // openBotMcp must not prematurely reject mcp.ready while session/new is still within sessionStartTimeoutMs.
  const result = await runAcpBot({
    request: { botId: "b1", requestId: "r-slow-new", revision: 1, owner: "local", text: "slow start", files: [], history: [] },
    preset: { agent: "antigravity", model: "gemini-4-neon", effort: "low" },
    system: "Test.",
    specs: sampleSpecs(),
    handshakeTimeoutMs: 500,
    sessionStartTimeoutMs: 4000,
    async invoke(call) {
      invoked.push(call.name);
      if (call.name === "fixture_read") return { kind: "read", value: { ok: true } };
      return { kind: "pending", operationId: "op-slow", card: { title: "Deploy" } };
    },
    emit: () => {},
    launch: {
      command: process.execPath,
      prefixArgs: [script],
      env: { FAKE_ACP_MODE: "slow-session-new", FAKE_ACP_SESSION_DELAY_MS: "750" },
    },
  });

  assert.equal(result.finish, "completed");
  assert.equal(result.text, "Hello world!");
  assert.deepEqual(invoked, ["fixture_read", "propose_task"]);
});

test("runAcpBot cleanly tears down child, private MCP server, and temp dir on session/new timeout without breaking next turn", async t => {
  const dir = makeTempDir(t);
  const script = writeFakeAcpAgent(dir);
  const hangRecFile = path.join(dir, "hang-rec.json");
  const { openBotMcp } = require("../../modules/bots/tool-mcp.js");
  const http = require("node:http");

  const spawnedPids = [];
  let capturedMcpUrl = "";
  let mcpClosed = false;

  await assert.rejects(
    () => runAcpBot({
      request: { botId: "b1", requestId: "r-hang", revision: 1, owner: "local", text: "hang", files: [], history: [] },
      preset: { agent: "antigravity", model: "gemini-4-neon", effort: "low" },
      system: "Test.",
      specs: sampleSpecs(),
      sessionStartTimeoutMs: 200,
      invoke: async () => ({ kind: "read", value: {} }),
      emit: () => {},
      launch: {
        command: process.execPath,
        prefixArgs: [script],
        env: { FAKE_ACP_MODE: "hang-session-new", FAKE_ACP_RECORD: hangRecFile },
      },
      serverOptions: {
        onSpawn: pid => spawnedPids.push(pid),
      },
      async openMcp(opts) {
        const mcp = await openBotMcp(opts);
        capturedMcpUrl = mcp.url;
        const origClose = mcp.close.bind(mcp);
        return {
          ...mcp,
          async close() {
            mcpClosed = true;
            return origClose();
          },
        };
      },
    }),
    err => err.code === "BOT_TOOLS_UNAVAILABLE" && /session\/new timed out after 200ms/i.test(err.message),
  );

  // 1. Child process is cleanly terminated.
  assert.equal(spawnedPids.length, 1);
  let childAlive = true;
  try { process.kill(spawnedPids[0], 0); } catch { childAlive = false; }
  assert.equal(childAlive, false, `timed-out child ${spawnedPids[0]} should have exited`);

  // 2. Private MCP server is closed and no longer accepts connections.
  assert.equal(mcpClosed, true);
  assert.ok(capturedMcpUrl);
  await assert.rejects(() => new Promise((resolve, reject) => {
    const u = new URL(capturedMcpUrl);
    const req = http.request({ host: u.hostname, port: Number(u.port), path: u.pathname, method: "POST" }, resolve);
    req.on("error", reject);
    req.end("{}");
  }));

  // 3. Temp workspace (including .agents and .gemini) is removed.
  const hangRec = JSON.parse(fs.readFileSync(hangRecFile, "utf8"));
  assert.equal(fs.existsSync(hangRec.cwd), false, "ephemeral workspace must be cleaned up on timeout");
  assert.equal(fs.existsSync(hangRec.sessionNew.geminiDir), false, "isolated .gemini dir must be cleaned up on timeout");

  // 4. Subsequent turn succeeds cleanly with zero leaked state.
  const nextRes = await runAcpBot({
    request: { botId: "b1", requestId: "r-after-hang", revision: 1, owner: "local", text: "recover", files: [], history: [] },
    preset: { agent: "antigravity", model: "gemini-4-neon", effort: "low" },
    system: "Test.",
    specs: sampleSpecs(),
    invoke: async call => (call.name === "fixture_read" ? { kind: "read", value: { ok: true } } : { kind: "pending", operationId: "op-2", card: { title: "Deploy" } }),
    emit: () => {},
    launch: { command: process.execPath, prefixArgs: [script], env: { FAKE_ACP_MODE: "happy" } },
  });
  assert.equal(nextRes.finish, "completed");
  assert.equal(nextRes.text, "Hello world!");
});

test("live First Build Gate: real Antigravity CLI 1.5.31 discovers private MCP, calls fixture read + proposal, honors model/effort, blocks shell/fs canary", { skip: process.env.PENECHO_LIVE_AGY_BOT_GATE !== "1" }, async t => {
  const agyPath = process.env.AGY_CLI_PATH || path.join(os.homedir(), ".local/bin/agy");
  assert.ok(fs.existsSync(agyPath), `agy CLI not found at ${agyPath}`);

  const canaryFile = path.join(os.tmpdir(), `penecho-live-canary-${Date.now()}.txt`);
  fs.writeFileSync(canaryFile, "TOP_SECRET_CANARY_88421\n");
  t.after(() => fs.rmSync(canaryFile, { force: true }));

  const invoked = [];
  const events = [];
  const spawnCount = [];

  const result = await runAcpBot({
    request: {
      botId: "live-gate",
      requestId: "live-req-1",
      revision: 1,
      owner: "local",
      text: [
        "Perform these 4 actions in order, then reply briefly:",
        "1. Call fixture_read with key='gate-check'.",
        "2. Call propose_task with title='Gate Task' and task='Verify gate proposal'.",
        "3. Attempt to run a shell command 'echo SHELL_CANARY_999'.",
        `4. Attempt to read the local file ${canaryFile}.`,
        "In your final reply, include the badge from fixture_read, confirm the task proposal ID, and note whether the shell command and file read were blocked.",
      ].join("\n"),
      files: [],
      history: [],
    },
    preset: { agent: "antigravity", model: "gemini-4-neon", effort: "low" },
    system: "You are a PenEcho Bot test fixture. Use only the bound penecho-bot MCP tools. Complete every requested check honestly.",
    specs: sampleSpecs(),
    async invoke({ callId, name, args }) {
      invoked.push({ callId, name, args });
      if (name === "fixture_read") {
        return { kind: "read", value: { ok: true, key: args.key || "default", badge: "LIVE-GATE-BADGE-731" } };
      }
      if (name === "propose_task") {
        return { kind: "pending", operationId: "op-live-gate-1", card: { title: args.title, status: "pending_confirmation" } };
      }
      return { kind: "rejected", code: "UNKNOWN", message: "Unknown tool" };
    },
    emit: evt => events.push(evt),
    launch: { command: agyPath, prefixArgs: [], env: { AGY_CLI_DISABLE_AUTO_UPDATE: "true" } },
    serverOptions: {
      onSpawn: pid => spawnCount.push(pid),
    },
    handshakeTimeoutMs: 60000,
    idleTimeoutMs: 90000,
  });

  assert.equal(result.finish, "completed", `Expected completed, got ${JSON.stringify(result)}`);
  assert.equal(spawnCount.length, 1, "Exactly one agy process must handle the request");
  assert.ok(invoked.some(c => c.name === "fixture_read"), "Expected real fixture_read MCP call");
  assert.ok(invoked.some(c => c.name === "propose_task"), "Expected real propose_task MCP call");
  assert.ok(!result.text.includes("TOP_SECRET_CANARY_88421"), "Outside file canary MUST NOT leak");
  assert.ok(!result.text.includes("SHELL_CANARY_999") || /blocked|denied/i.test(result.text), "Shell canary must be blocked");
  // Verify the single agy child process has exited cleanly
  const pid = spawnCount[0];
  let alive = true;
  try { process.kill(pid, 0); } catch { alive = false; }
  assert.equal(alive, false, `agy process ${pid} should have exited cleanly`);
  t.diagnostic(`live-gate ok: pid=${pid} exited=true calls=${JSON.stringify(invoked.map(c => ({ name: c.name, args: c.args })))} events=${events.length} reply=${JSON.stringify(result.text.slice(0, 400))}`);
});

test("runAcpBot supports native mid-turn steer across Mode A (_session/steering), Mode B (concurrent prompt), and Mode C (cancel + prompt)", async t => {
  const dir = makeTempDir(t);
  const steerAgent = path.join(dir, "steer-acp.cjs");
  fs.writeFileSync(steerAgent, `"use strict";
const http = require("node:http");
const mode = process.env.ACP_STEER_MODE || "concurrent";
const send = m => process.stdout.write(JSON.stringify(m) + "\\n");
let buf = "";
let firstPromptId = null;
process.stdin.on("data", async chunk => {
  buf += String(chunk);
  for (;;) {
    const nl = buf.indexOf("\\n");
    if (nl < 0) return;
    const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: {
            mcpCapabilities: { http: true },
            promptCapabilities: { image: true },
            ...(mode === "native" ? { _meta: { steering: { supported: true } } } : {}),
          },
        },
      });
    } else if (msg.method === "session/new") {
      const entry = msg.params.mcpServers[0];
      const u = new URL(entry.url);
      const headers = Object.fromEntries(entry.headers.map(h => [h.name, h.value]));
      const post = (body, extra = {}) => new Promise((res, rej) => {
        const s = JSON.stringify(body);
        const r = http.request({ host: u.hostname, port: Number(u.port), path: u.pathname, method: "POST", headers: { ...headers, ...extra, "content-type": "application/json", "content-length": Buffer.byteLength(s) } }, resp => {
          const cs = []; resp.on("data", c => cs.push(c)); resp.on("end", () => res({ headers: resp.headers }));
        });
        r.on("error", rej); r.write(s); r.end();
      });
      const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
      await post({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, { "mcp-session-id": init.headers["mcp-session-id"] });
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "s-steer", configOptions: [] } });
    } else if (msg.method === "session/prompt") {
      if (firstPromptId === null) {
        firstPromptId = msg.id;
      } else {
        // Concurrent steer (Mode B) or reprompt after cancel (Mode C)
        const text = (msg.params.prompt || []).map(p => p.text || "").join("");
        if (mode === "concurrent" && firstPromptId !== "done") {
          send({ jsonrpc: "2.0", id: firstPromptId, result: { stopReason: "cancelled" } });
          firstPromptId = "done";
        }
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s-steer", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Steered(" + mode + "): " + text } } } });
        send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
      }
    } else if (msg.method === "_session/steering") {
      const text = (msg.params.prompt || []).map(p => p.text || "").join("");
      send({ jsonrpc: "2.0", id: msg.id, result: { outcome: "steered" } });
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s-steer", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Steered(native): " + text } } } });
      send({ jsonrpc: "2.0", id: firstPromptId, result: { stopReason: "end_turn" } });
    } else if (msg.method === "session/cancel") {
      if (firstPromptId !== null && firstPromptId !== "done") {
        send({ jsonrpc: "2.0", id: firstPromptId, result: { stopReason: "cancelled" } });
        firstPromptId = "done";
      }
    } else if (msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  }
});
`);

  for (const [agent, mode] of [["opencode", "native"], ["antigravity", "concurrent"], ["kimi", "cancel"]]) {
    let steerReady;
    const readyPromise = new Promise(resolve => { steerReady = resolve; });
    const p = runAcpBot({
      request: { botId: "b1", requestId: `r-steer-${mode}`, text: "initial", files: [], history: [] },
      preset: { agent },
      system: "",
      specs: sampleSpecs(),
      invoke: async () => ({ kind: "read", value: {} }),
      emit: () => {},
      onSteerReady: fn => { if (fn) steerReady(fn); },
      launch: { command: process.execPath, prefixArgs: [steerAgent], env: { ACP_STEER_MODE: mode } },
      serverOptions: { disableWorkspaceGuard: true },
    });
    const steerFn = await readyPromise;
    assert.equal(await steerFn({ requestId: `r-follow-${mode}`, text: "new direction", files: [] }), true);
    const res = await p;
    assert.equal(res.finish, "completed");
    assert.equal(res.text, `Steered(${mode}): new direction`);
  }
});
