"use strict";
require("../helpers/safety.js");

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const TINY_PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

function makeTempDir(t, prefix = "penecho-bots-agent-session-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const CLAUDE_HELP_OK = `
Usage: claude [options] [command] [prompt]
  -p, --print
  --output-format <format>
  --input-format <format>
  --verbose
  --include-partial-messages
  --mcp-config <configs...>
  --strict-mcp-config
  --tools <tools...>
  --allowedTools, --allowed-tools <tools...>
  --setting-sources <sources>
  --disable-slash-commands
  --no-session-persistence
  --permission-mode <mode> (choices: "acceptEdits", "auto", "bypassPermissions", "manual", "dontAsk", "plan")
  --model <model>
  --effort <level>
  --settings <file-or-json>
  --system-prompt <prompt>
`;

const PI_HELP_OK = `
pi - AI coding assistant
  --mode <mode>                  Output mode: text (default), json, or rpc
  --print, -p                    Non-interactive mode
  --no-session                   Don't save session
  --no-builtin-tools, -nbt       Disable built-in tools by default
  --no-extensions, -ne           Disable extension discovery
  --extension, -e <path>         Load an extension file
  --no-mcp                       Disable built-in MCP support
  --no-skills, -ns               Disable skills
  --no-prompt-templates, -np     Disable prompt templates
  --no-themes                    Disable themes
  --no-context-files, -nc        Disable context files
  --model <pattern>
  --thinking <level>
  --system-prompt <text>
`;

const OMP_HELP_OK = `
omp v19.0.1
  --mode=<value>                 Output mode: text (default), json, rpc, or rpc-ui
  -p, --print                    Non-interactive mode
  --no-session                   Don't save session
  --no-tools                     Disable all built-in tools
  --no-extensions                Disable extension discovery
  -e, --extension=<value>        Load an extension file
  --no-skills                    Disable skills
  --no-rules                     Disable rules
  --no-context-files             Disable context files
  --no-lsp                       Disable LSP
  --no-title                     Disable title
  --auto-approve                 Auto-approve all tool calls
  --model=<value>
  --thinking=<value>
  --system-prompt=<value>
`;

const CODEX_HELP_OK = `
Usage: codex app-server [OPTIONS]
  --stdio
  --strict-config
  --disable <FEATURE>
  -c, --config <key=value>
`;

test("botCapability reports transports for supported routes and rejects unverified or outdated CLIs", async () => {
  const { botCapability } = await import("../../modules/bots/agent-session.mjs");

  const directOk = botCapability(
    { agent: "penecho", name: "PenEcho Cloud" },
    null,
    { penechoSource: { signedIn: () => true, connection: async () => ({}) } },
  );
  assert.equal(directOk.supported, true);
  assert.equal(directOk.transport, "direct");
  assert.equal(directOk.images, true);
  assert.equal(directOk.isolation, "enforced");

  const directSignedOut = botCapability(
    { agent: "penecho", name: "PenEcho Cloud" },
    null,
    { penechoSource: { signedIn: () => false } },
  );
  assert.equal(directSignedOut.supported, false);
  assert.equal(directSignedOut.transport, null);
  assert.match(directSignedOut.reason, /sign in/i);

  const agyOk = botCapability(
    { agent: "antigravity", name: "Antigravity" },
    { command: "/fake/agy", prefixArgs: [] },
    { probe: () => "Run Antigravity as an Agent Client Protocol (ACP) server\n--include-default-customizations\n--sandbox" },
  );
  assert.equal(agyOk.supported, true);
  assert.equal(agyOk.transport, "acp-mcp");
  assert.equal(agyOk.isolation, "enforced");

  // kimi and opencode currently have permission-only ACP isolation -> must be rejected unless enforced isolation is verified.
  const kimiUnverified = botCapability(
    { agent: "kimi", name: "Kimi" },
    { command: "/fake/kimi", prefixArgs: [] },
    { probe: () => "Run kimi-code as an Agent Client Protocol (ACP) server" },
  );
  assert.equal(kimiUnverified.supported, false);
  assert.equal(kimiUnverified.transport, null);
  assert.match(kimiUnverified.reason, /isolation/i);

  const opencodeUnverified = botCapability(
    { agent: "opencode", name: "OpenCode" },
    { command: "/fake/opencode", prefixArgs: [] },
    { probe: () => "Start an Agent Client Protocol server" },
  );
  assert.equal(opencodeUnverified.supported, false);
  assert.equal(opencodeUnverified.transport, null);
  assert.match(opencodeUnverified.reason, /isolation/i);

  const codexOk = botCapability(
    { agent: "codex", name: "Codex" },
    { command: "/fake/codex", prefixArgs: [] },
    { probe: () => CODEX_HELP_OK },
  );
  assert.equal(codexOk.supported, true);
  assert.equal(codexOk.transport, "codex-dynamic");
  assert.equal(codexOk.isolation, "enforced");

  const codexOld = botCapability(
    { agent: "codex", name: "Codex" },
    { command: "/fake/codex-old", prefixArgs: [] },
    { probe: () => "Usage: codex app-server" },
  );
  assert.equal(codexOld.supported, false);
  assert.equal(codexOld.transport, null);
  assert.match(codexOld.reason, /strict-config|disable|stdio/i);

  const claudeOk = botCapability(
    { agent: "claude", name: "Claude Code" },
    { command: "/fake/claude", prefixArgs: [] },
    { probe: () => CLAUDE_HELP_OK },
  );
  assert.equal(claudeOk.supported, true);
  assert.equal(claudeOk.transport, "claude-mcp");
  assert.equal(claudeOk.images, true);
  assert.equal(claudeOk.isolation, "enforced");

  const claudeOld = botCapability(
    { agent: "claude", name: "Claude Code" },
    { command: "/fake/claude-old", prefixArgs: [] },
    { probe: () => "Usage: claude -p --output-format text" },
  );
  assert.equal(claudeOld.supported, false);
  assert.equal(claudeOld.transport, null);
  assert.match(claudeOld.reason, /strict-mcp-config|mcp-config|tools/i);

  const piOk = botCapability(
    { agent: "pi", name: "Pi" },
    { command: "/fake/pi", prefixArgs: [] },
    { probe: () => PI_HELP_OK },
  );
  assert.equal(piOk.supported, true);
  assert.equal(piOk.transport, "pi-extension");
  assert.equal(piOk.isolation, "enforced");

  const piOld = botCapability(
    { agent: "pi", name: "Pi" },
    { command: "/fake/pi-old", prefixArgs: [] },
    { probe: () => "pi -p --mode json --no-tools" },
  );
  assert.equal(piOld.supported, false);
  assert.equal(piOld.transport, null);
  assert.match(piOld.reason, /no-builtin-tools|extension/i);

  const ompOk = botCapability(
    { agent: "omp", name: "omp" },
    { command: "/fake/omp", prefixArgs: [] },
    { probe: () => OMP_HELP_OK },
  );
  assert.equal(ompOk.supported, true);
  assert.equal(ompOk.transport, "pi-extension");
  assert.equal(ompOk.isolation, "enforced");

  const unsupported = botCapability(
    { agent: "dsh", name: "dsh" },
    { command: "/fake/dsh", prefixArgs: [] },
  );
  assert.equal(unsupported.supported, false);
  assert.equal(unsupported.transport, null);
  assert.match(unsupported.reason, /dsh|native|isolated/i);
});

test("runAgentSession fails pre-flight with BOT_TOOLS_UNAVAILABLE (409) before accepting message and has zero CALL fallback", async () => {
  const { runAgentSession } = await import("../../modules/bots/agent-session.mjs");
  let invoked = false;
  let adapterCalled = false;

  await assert.rejects(
    runAgentSession({
      request: { botId: "p-a", requestId: "req-1", revision: 1, owner: "u1", text: "deploy", files: [], history: [] },
      preset: { id: "kimi-1", agent: "kimi", name: "Kimi" },
      system: "sys",
      specs: [],
      invoke: async () => { invoked = true; return { kind: "read", value: null }; },
      emit: () => {},
      launch: { command: "/fake/kimi", prefixArgs: [] },
      probe: () => "Run kimi-code as an Agent Client Protocol (ACP) server",
      adapters: {
        acp: async () => { adapterCalled = true; return { text: "bad", finish: "completed" }; },
      },
    }),
    err => err.code === "BOT_TOOLS_UNAVAILABLE" && err.status === 409 && /isolation/i.test(err.message),
  );
  assert.equal(invoked, false);
  assert.equal(adapterCalled, false);
});

test("runAgentSession fails pre-flight with BOT_ATTACHMENT_UNSUPPORTED (400) when route cannot ingest images or binary file", async () => {
  const { runAgentSession } = await import("../../modules/bots/agent-session.mjs");
  let adapterCalled = false;

  // Claude without --input-format stream-json cannot ingest images
  const claudeNoStreamInput = CLAUDE_HELP_OK.replace("--input-format <format>", "");
  await assert.rejects(
    runAgentSession({
      request: {
        botId: "p-a",
        requestId: "req-img",
        revision: 1,
        owner: "u1",
        text: "look at this",
        files: [{ name: "shot.png", data: TINY_PNG_B64, mimeType: "image/png" }],
        history: [],
      },
      preset: { id: "claude-1", agent: "claude", name: "Claude Code" },
      system: "sys",
      specs: [],
      invoke: async () => ({ kind: "read", value: null }),
      emit: () => {},
      launch: { command: "/fake/claude", prefixArgs: [] },
      probe: () => claudeNoStreamInput,
      adapters: {
        claude: async () => { adapterCalled = true; return { text: "bad", finish: "completed" }; },
      },
    }),
    err => err.code === "BOT_ATTACHMENT_UNSUPPORTED" && err.status === 400,
  );
  assert.equal(adapterCalled, false);

  // Binary file with null bytes must fail with BOT_ATTACHMENT_UNSUPPORTED without leaking raw bytes
  const secretBinary = Buffer.from([0x00, 0x01, 0xde, 0xad, 0xbe, 0xef, 0x00]).toString("base64");
  await assert.rejects(
    runAgentSession({
      request: {
        botId: "p-a",
        requestId: "req-bin",
        revision: 1,
        owner: "u1",
        text: "read binary",
        files: [{ name: "payload.bin", data: secretBinary }],
        history: [],
      },
      preset: { id: "claude-1", agent: "claude", name: "Claude Code" },
      system: "sys",
      specs: [],
      invoke: async () => ({ kind: "read", value: null }),
      emit: () => {},
      launch: { command: "/fake/claude", prefixArgs: [] },
      probe: () => CLAUDE_HELP_OK,
      adapters: {
        claude: async () => { adapterCalled = true; return { text: "bad", finish: "completed" }; },
      },
    }),
    err => err.code === "BOT_ATTACHMENT_UNSUPPORTED" && err.status === 400 && !err.message.includes(secretBinary),
  );
  assert.equal(adapterCalled, false);
});

test("runAgentSession emits only public delta/progress events and classifies quota, context, cancel, inactivity, and transport loss", async () => {
  const { runAgentSession } = await import("../../modules/bots/agent-session.mjs");
  const events = [];
  const base = {
    request: { botId: "p-a", requestId: "req-ev", revision: 1, owner: "u1", text: "hi", files: [], history: [] },
    preset: { id: "claude-1", agent: "claude", name: "Claude Code" },
    system: "sys",
    specs: [],
    invoke: async () => ({ kind: "read", value: null }),
    emit: ev => events.push(ev),
    launch: { command: "/fake/claude", prefixArgs: [] },
    probe: () => CLAUDE_HELP_OK,
  };

  const res = await runAgentSession({
    ...base,
    adapters: {
      claude: async ({ emit }) => {
        emit({ type: "progress", phase: "running", secret: "nope" });
        emit({ type: "internal_debug", token: "leak" });
        emit({ type: "progress", phase: "reading", tool: "status" });
        emit({ type: "progress", phase: "invalid_phase", tool: "x" });
        emit({ type: "delta", text: "Hello ", extra: "strip" });
        emit({ type: "delta", text: "" });
        emit({ type: "delta", text: "world" });
        return { text: "Hello world", finish: "completed" };
      },
    },
  });
  assert.deepEqual(res, { text: "Hello world", finish: "completed" });
  assert.deepEqual(events, [
    { type: "progress", phase: "running" },
    { type: "progress", phase: "reading", tool: "status" },
    { type: "delta", text: "Hello " },
    { type: "delta", text: "world" },
  ]);

  // Quota error -> BOT_QUOTA (never loops!)
  let calls = 0;
  await assert.rejects(
    runAgentSession({
      ...base,
      adapters: {
        claude: async () => {
          calls++;
          throw new Error("HTTP 429: insufficient_quota exceeded");
        },
      },
    }),
    err => err.code === "BOT_QUOTA",
  );
  assert.equal(calls, 1);

  // Context exhaustion -> BOT_CONTEXT_LIMIT
  await assert.rejects(
    runAgentSession({
      ...base,
      adapters: {
        claude: async () => {
          throw new Error("context_length_exceeded: maximum context length reached");
        },
      },
    }),
    err => err.code === "BOT_CONTEXT_LIMIT",
  );

  // User cancellation -> finish: "cancelled"
  const ac = new AbortController();
  ac.abort();
  const cancelled = await runAgentSession({
    ...base,
    request: { ...base.request, signal: ac.signal },
    adapters: {
      claude: async () => assert.fail("should not invoke adapter when already aborted"),
    },
  });
  assert.deepEqual(cancelled, { text: "", finish: "cancelled" });

  // Transport loss error -> finish: "failed"
  const dropped = await runAgentSession({
    ...base,
    adapters: {
      claude: async () => { throw new Error("ECONNRESET socket hang up"); },
    },
  });
  assert.deepEqual(dropped, { text: "", finish: "failed" });
});

test("model.js preserves backward-compatible selection/pickModel and adds resolveBotPreset/checkBotEligibility", () => {
  const { selection, pickModel, resolveBotPreset, checkBotEligibility } = require("../../modules/bots/model.js");
  const available = [
    { id: "c", agent: "claude", name: "Claude Code", model: "claude-sonnet-4-6", effort: "high", available: true, answers: true },
    { id: "k", agent: "kimi", name: "Kimi", available: true, answers: true },
  ];
  const deps = {
    presets: { list: () => ({ presets: available, default: "c" }), get: id => available.find(p => p.id === id) },
    penechoSource: { signedIn: () => true, connection: async () => ({}) },
    service: {
      agents: {
        launch: agent => ({ command: `/fake/${agent}`, prefixArgs: [] }),
      },
    },
  };

  // Existing exports untouched
  assert.equal(selection({}, deps).agent, "penecho");
  assert.equal(selection({}, deps).effort, "low");
  assert.equal(pickModel({}, deps).backend, "direct");
  assert.deepEqual(pickModel({ agent: "c" }, deps), { backend: "cli", label: "Claude Code", slow: true });

  // New helpers
  assert.equal(resolveBotPreset({ agent: "c" }, deps).id, "c");
  const eligibleClaude = checkBotEligibility({ agent: "c" }, { ...deps, probe: () => CLAUDE_HELP_OK });
  assert.equal(eligibleClaude.ok, true);
  assert.equal(eligibleClaude.capability.transport, "claude-mcp");

  // Explicit Kimi is NEVER silently switched to another agent!
  const ineligibleKimi = checkBotEligibility({ agent: "k" }, { ...deps, probe: () => "kimi acp" });
  assert.equal(ineligibleKimi.ok, false);
  assert.equal(ineligibleKimi.preset.agent, "kimi");
  assert.equal(ineligibleKimi.capability.supported, false);
  assert.equal(ineligibleKimi.error.code, "BOT_TOOLS_UNAVAILABLE");
  assert.equal(ineligibleKimi.error.status, 409);
});

test("attachments.mjs normalizeBotAttachments validates authorized store files and rejects scope/owner violations", async t => {
  const dir = makeTempDir(t, "penecho-bots-attach-");
  const { createBotStore } = require("../../modules/bots/store.js");
  const { normalizeBotAttachments } = await import("../../modules/bots/attachments.mjs");
  const store = createBotStore({ directory: dir });
  store.list([{ id: "a", name: "Alpha" }]);

  const imgMeta = store.saveAttachment("p-a", { name: "ui.png", data: TINY_PNG_B64, owner: "alice", requestId: "req-1" });
  const txtMeta = store.saveAttachment("p-a", { name: "notes.txt", data: Buffer.from("hello notes", "utf8").toString("base64"), owner: "alice", requestId: "req-1" });

  const ok = await normalizeBotAttachments([imgMeta, txtMeta], { store, botId: "p-a", owner: "alice", requestId: "req-1" });
  assert.equal(ok.hasImages, true);
  assert.equal(ok.images.length, 1);
  assert.equal(ok.images[0].mimeType, "image/png");
  assert.equal(ok.images[0].data, TINY_PNG_B64);
  assert.equal(ok.textBlocks.length, 1);
  assert.match(ok.textBlocks[0], /hello notes/);

  // Wrong owner must fail
  await assert.rejects(
    normalizeBotAttachments([imgMeta], { store, botId: "p-a", owner: "bob", requestId: "req-1" }),
    err => ["BOT_OWNER_MISMATCH", "BOT_ATTACHMENT_MISSING", "BOT_SCOPE"].includes(err.code),
  );

  // Wrong requestId must fail
  await assert.rejects(
    normalizeBotAttachments([imgMeta], { store, botId: "p-a", owner: "alice", requestId: "req-other" }),
    err => ["BOT_ATTACHMENT_MISSING", "BOT_SCOPE"].includes(err.code),
  );

  // Missing file must fail cleanly
  await assert.rejects(
    normalizeBotAttachments([{ id: "00000000-0000-0000-0000-000000000000.png", name: "gone.png" }], { store, botId: "p-a", owner: "alice", requestId: "req-1" }),
    err => err.code === "BOT_ATTACHMENT_MISSING",
  );
});
