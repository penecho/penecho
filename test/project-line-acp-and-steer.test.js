"use strict";
require("./helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { parseHTML } = require("./helpers/dom.js");

const { createAgents } = require("../src/server/project-lines/agents.js");
const { parseAcpUpdate, flushAcpState, parseAntigravityRetry } = require("../src/server/project-lines/activity.js");
const { parseAntigravityStep } = require("../src/server/project-lines/antigravity-sessions.js");
const { AcpServer, runAcpTurn, steerAcpTurn, acpPromptOutcome } = require("../src/server/project-lines/acp-server.js");
const { createAgentCheck } = require("../src/server/project-lines/agent-check.js");
const { Service } = require("../src/server/project-lines/service.js");
const F = require("../src/server/project-lines/format.js");
const Tokens = require("../src/server/project-lines/token-evidence.js");

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label = "condition", timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return;
    await wait(15);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function makeFakeChild(pid = 98001) {
  const child = new EventEmitter();
  child.pid = pid;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdin = new PassThrough();
  child.stdinLines = [];
  let buf = "";
  const origWrite = child.stdin.write.bind(child.stdin);
  child.stdin.write = (chunk, ...rest) => {
    buf += String(chunk);
    const parts = buf.split("\n");
    buf = parts.pop();
    for (const line of parts) {
      if (!line.trim()) continue;
      try { child.stdinLines.push(JSON.parse(line)); } catch { child.stdinLines.push(line); }
      child.emit("rpc-in", child.stdinLines.at(-1));
    }
    return origWrite(chunk, ...rest);
  };
  child.kill = () => { child.killed = true; setImmediate(() => child.emit("close", 0)); };
  return child;
}

// =========================================================================
// 1. ACP capability probing & backward compatibility in agents.js
// =========================================================================
test("agents.js probes ACP support when enabled, upgrades on binary change, and preserves legacy fallbacks", { skip:process.platform === "win32" }, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-acp-probe-"));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin, { recursive:true });

  const agy = path.join(bin, "agy");
  const oc = path.join(bin, "opencode");
  const kimi = path.join(bin, "kimi");

  // Older CLIs without ACP
  fs.writeFileSync(agy, "#!/bin/sh\nexit 1\n", { mode:0o755 });
  fs.writeFileSync(oc, "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo 1.19.5; exit 0; fi\nexit 1\n", { mode:0o755 });
  fs.writeFileSync(kimi, "#!/bin/sh\nexit 1\n", { mode:0o755 });

  const env = { HOME:root, PATH:bin, AGY_CLI_PATH:agy, OPENCODE_CLI_PATH:oc, KIMI_CLI_PATH:kimi };
  const agents = createAgents({ env, appFolders:[], probeAcp:true });
  const opts = { workdir:root, docs:"/docs", gitDir:"/repo/.git", also:[] };

  assert.equal(agents.command("antigravity", opts).protocol, undefined, "older agy stays on stream-json");
  assert.equal(agents.command("opencode", opts).protocol, undefined, "older opencode stays on opencode run");
  assert.equal(agents.command("kimi", opts).protocol, undefined, "older kimi stays on --prompt");

  // Upgrade binaries in place to ACP-capable builds (different size -> cache invalidates automatically).
  // Real `agy acp --help` and `opencode 1.19 acp --help` write help text to stderr, while `kimi acp --help` writes to stdout.
  fs.writeFileSync(agy, "#!/bin/sh\nif [ \"$1\" = \"acp\" ]; then echo 'Start the Agent Client Protocol (ACP) stdio server' >&2; exit 0; fi\nexit 0\n", { mode:0o755 });
  fs.writeFileSync(oc, "#!/bin/sh\nif [ \"$1\" = \"acp\" ]; then echo 'start ACP (Agent Client Protocol) server' >&2; exit 0; fi\necho 2.3.2\n", { mode:0o755 });
  fs.writeFileSync(kimi, "#!/bin/sh\nif [ \"$1\" = \"acp\" ]; then echo 'Run kimi-code as an Agent Client Protocol (ACP) server'; exit 0; fi\nexit 0\n", { mode:0o755 });

  const agyAcp = agents.command("antigravity", { ...opts, model:"gemini-4-neon-xhigh", effort:"high", resume:"conv-1" });
  assert.equal(agyAcp.protocol, "acp");
  assert.equal(agyAcp.steerMode, "live");
  assert.deepEqual(agyAcp.args, ["acp", "--dangerously-skip-permissions", "--add-dir", "/docs", "--add-dir", "/repo/.git"]);
  assert.deepEqual(agyAcp.acp, { agent:"antigravity", cwd:root, resume:"conv-1", additionalDirectories:["/docs", "/repo/.git"], model:"gemini-4-neon", effort:"high", mode:"", autoApprovePermissions:true });

  const ocAcp = agents.command("opencode", { ...opts, model:"deepseek/deepseek-v4-pro", effort:"max", resume:"ses_1" });
  assert.equal(ocAcp.protocol, "acp");
  assert.equal(ocAcp.steerMode, "live");
  assert.deepEqual(ocAcp.args, ["acp"]);
  assert.equal(ocAcp.acp.model, "deepseek/deepseek-v4-pro");
  assert.equal(ocAcp.acp.effort, "max");
  assert.equal(ocAcp.acp.resume, "ses_1");

  const kimiAcp = agents.command("kimi", { ...opts, model:"kimi-code/k3", effort:"high", resume:"session_9" });
  assert.equal(kimiAcp.protocol, "acp");
  assert.equal(kimiAcp.steerMode, "live");
  assert.deepEqual(kimiAcp.args, ["acp"]);
  assert.equal(kimiAcp.acp.mode, "yolo");
  assert.equal(kimiAcp.acp.model, "kimi-code/k3");
  assert.equal(kimiAcp.acp.effort, "high");
  assert.deepEqual(kimiAcp.acp.additionalDirectories, ["/docs", "/repo/.git"]);

  // plain:true always forces legacy command
  assert.equal(agents.command("antigravity", { ...opts, plain:true }).protocol, undefined);
  assert.equal(agents.command("opencode", { ...opts, plain:true }).protocol, undefined);
  assert.equal(agents.command("kimi", { ...opts, plain:true }).protocol, undefined);

  // PENECHO_ACP=0 disables ACP globally
  const legacyOnly = createAgents({ env:{ ...env, PENECHO_ACP:"0" }, appFolders:[], probeAcp:true });
  assert.equal(legacyOnly.command("antigravity", opts).protocol, undefined);
  assert.equal(legacyOnly.command("opencode", opts).protocol, undefined);
  assert.equal(legacyOnly.command("kimi", opts).protocol, undefined);
});

// =========================================================================
// 2. Antigravity ACP real mid-turn steer (Lease.Steer concurrent session/prompt)
// =========================================================================
test("Antigravity ACP steers mid-turn via concurrent session/prompt without closing the Work on superseded Turn 1, and records tokens + activity", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-agy-acp-steer-"));
  const stateDir = path.join(root, "state"), docsDir = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive:true });
  let child = null;
  let promptIds = [];
  const fakeAgents = {
    available:() => [{ id:"antigravity", available:true, runs:true, name:"Antigravity" }],
    nameOf:() => "Antigravity",
    classifier:() => null,
    command:(_id, opts) => ({
      command:"agy",
      args:["acp", "--dangerously-skip-permissions"],
      cwd:opts.workdir,
      protocol:"acp",
      acp:{ agent:"antigravity", cwd:opts.workdir, resume:opts.resume || null, additionalDirectories:[opts.docs], model:"gemini-3.8-flash", effort:"low", mode:"", autoApprovePermissions:true },
      dialect:"antigravity",
      steerMode:"live",
    }),
  };
  const service = new Service({
    directory:stateDir,
    agents:fakeAgents,
    autoWatch:false,
    spawnFn:() => {
      child = makeFakeChild(98101);
      child.on("rpc-in", msg => {
        if (msg.method === "initialize") {
          child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ protocolVersion:1, agentCapabilities:{ sessionCapabilities:{ resume:{}, close:{}, additionalDirectories:{} } }, agentInfo:{ name:"Antigravity ACP Server", version:"1.5.17" } } })}\n`);
        } else if (msg.method === "session/new") {
          child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ sessionId:"agy-acp-conv-1", configOptions:[{ id:"model", category:"model", currentValue:"gemini-4-neon" }, { id:"thought_level", category:"thought_level", currentValue:"high" }] } })}\n`);
        } else if (msg.method === "session/set_config_option") {
          child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ configOptions:[{ id:"model", category:"model", currentValue:"gemini-3.8-flash" }, { id:"thought_level", category:"thought_level", currentValue:"low" }] } })}\n`);
        } else if (msg.method === "session/prompt") {
          promptIds.push(msg.id);
          if (promptIds.length === 1) {
            child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:"agy-acp-conv-1", update:{ sessionUpdate:"tool_call", toolCallId:"call_1", name:"run_command", args:{ CommandLine:"sleep 4", toolSummary:"Run sleep" }, status:"in_progress", kind:"execute", title:"sleep 4" } } })}\n`);
          } else if (promptIds.length === 2) {
            // Supersede Prompt #1 immediately, just like real agy 1.5.17 Lease.Steer!
            child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:promptIds[0], result:{ stopReason:"end_turn", usage:{ inputTokens:1000, outputTokens:40, cachedReadTokens:0, cachedWriteTokens:0, thoughtTokens:0, totalTokens:1040 } } })}\n`);
            child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:"agy-acp-conv-1", update:{ sessionUpdate:"tool_call_update", toolCallId:"call_1", name:"run_command", status:"completed", content:[{ type:"content", content:{ type:"text", text:"done" } }] } } })}\n`);
            child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:"agy-acp-conv-1", update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"STEER" } } } })}\n`);
            child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:"agy-acp-conv-1", update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"ED_OK" } } } })}\n`);
            setTimeout(() => {
              child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:promptIds[1], result:{ stopReason:"end_turn", usage:{ inputTokens:200, outputTokens:10, cachedReadTokens:800, cachedWriteTokens:0, thoughtTokens:0, totalTokens:1010 } } })}\n`);
            }, 40);
          }
        }
      });
      return child;
    },
  });
  t.after(() => { service.runs.clear(); service.close(); fs.rmSync(root, { recursive:true, force:true }); });

  const project = service.store.create({ name:"AgyAcp", docsPath:docsDir });
  project.defaultAgent = "antigravity"; service.store.save();
  const created = await service.createTopic(project, { text:"Start slow task", agent:"antigravity", kinds:["ask", "work"], start:true });
  await until(() => promptIds.length === 1 && service.activityOf(project, created.slug, 0).rows.some(r => r.kind === "tool" && r.state === "running"), "initial agy acp tool running");

  const midState = service.stateOf(project).lines.find(l => l.slug === created.slug);
  assert.equal(midState.runSteers, true);
  assert.equal(midState.runSteerMode, "live");

  // Save an unsent Ask and click Steer into Antigravity (run-unsent with expectedMode: "steer")
  const savedAsk = await service.saveUnsent(project, { topic:created.slug, text:"Switch to STEERED_OK" });
  const steerRes = await service.runUnsent(project, created.slug, { step:savedAsk.step, agent:"antigravity", expectedMode:"steer", expectedAgent:"antigravity", expectedStep:midState.runStep, expectedLaunch:midState.runLaunch });
  assert.equal(steerRes.steered, "antigravity");

  // Verify Activity immediately logged "You steered: ..."
  const actMid = service.activityOf(project, created.slug, 0).rows;
  assert.ok(actMid.some(r => r.kind === "note" && r.text.includes("You steered: Switch to STEERED_OK")));

  await until(() => !service.runs.size && !service.finishing.size && F.parseLine(service.readDoc(project, created.slug)).status === "done", "agy acp steered run settled");

  const finalDoc = F.parseLine(service.readDoc(project, created.slug));
  assert.deepEqual(finalDoc.steps.map(s => s.label), ["Ask", "Ask", "Work 1"], "steered Ask joined Work 1 without creating Work 2");
  const detail = service.store.readText(project, F.detailPath(created.slug, "work-1")).text;
  assert.match(detail, /STEERED_OK/, "combined streamed chunks became Work 1 result");
  const ev = service.tokensOfDetail(project, F.detailPath(created.slug, "work-1"));
  const summary = Tokens.summary(ev);
  assert.equal(summary.inputTokens, 2000, "both superseded and final prompt input tokens accounted (1000 + 200 + 800)");
  assert.equal(summary.outputTokens, 50, "both prompt output tokens accounted (40 + 10)");
  assert.equal(summary.cacheReadInputTokens, 800);
});

// =========================================================================
// 3. OpenCode 2.x ACP native `_session/steering` + auto-approved permissions
// =========================================================================
test("OpenCode 2 ACP steers mid-turn natively via _session/steering and auto-approves tool permissions", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-oc2-acp-steer-"));
  const stateDir = path.join(root, "state"), docsDir = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive:true });
  let child = null;
  let promptReqId = null;
  let steerSeen = null;
  let permReply = null;
  const fakeAgents = {
    available:() => [{ id:"opencode", available:true, runs:true, name:"OpenCode" }],
    nameOf:() => "OpenCode",
    classifier:() => null,
    command:(_id, opts) => ({
      command:"opencode",
      args:["acp"],
      cwd:opts.workdir,
      protocol:"acp",
      acp:{ agent:"opencode", cwd:opts.workdir, resume:opts.resume || null, additionalDirectories:[opts.docs], model:"deepseek/deepseek-v4-pro", effort:"high", mode:"", autoApprovePermissions:true },
      dialect:"opencode",
      steerMode:"live",
    }),
  };
  const service = new Service({
    directory:stateDir,
    agents:fakeAgents,
    autoWatch:false,
    spawnFn:() => {
      child = makeFakeChild(98201);
      child.on("rpc-in", msg => {
        if (msg.id && !msg.method) {
          permReply = msg;
          return;
        }
        if (msg.method === "initialize") {
          child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ protocolVersion:1, _meta:{ steering:{ supported:true } }, agentCapabilities:{ sessionCapabilities:{ resume:{}, close:{}, additionalDirectories:{} } }, agentInfo:{ name:"OpenCode", version:"2.3.2" } } })}\n`);
        } else if (msg.method === "session/new") {
          child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ sessionId:"ses_oc2_live", configOptions:[{ id:"model", category:"model", currentValue:"deepseek/deepseek-flash" }, { id:"effort", category:"thought_level", currentValue:"default" }] } })}\n`);
        } else if (msg.method === "session/set_config_option") {
          child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ configOptions:[{ id:"model", category:"model", currentValue:"deepseek/deepseek-v4-pro" }, { id:"effort", category:"thought_level", currentValue:"high" }] } })}\n`);
        } else if (msg.method === "session/prompt") {
          promptReqId = msg.id;
          // Emit permission request (matching --auto) + tool call
          child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:500, method:"session/request_permission", params:{ sessionId:"ses_oc2_live", toolCall:{ toolCallId:"tc-1", title:"shell" }, options:[{ optionId:"once", kind:"allow_once", name:"Allow once" }, { optionId:"always", kind:"allow_always", name:"Always allow" }, { optionId:"reject", kind:"reject_once", name:"Reject" }] } })}\n`);
        } else if (msg.method === "_session/steering") {
          steerSeen = msg.params;
          child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ outcome:"injected" } })}\n`);
          child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:"ses_oc2_live", update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"Injected mid-turn steer in OpenCode 2." } } } })}\n`);
          child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:promptReqId, result:{ stopReason:"end_turn", usage:{ inputTokens:500, outputTokens:25, thoughtTokens:5, cachedReadTokens:100, totalTokens:630 } } })}\n`);
        }
      });
      return child;
    },
  });
  t.after(() => { service.runs.clear(); service.close(); fs.rmSync(root, { recursive:true, force:true }); });

  const project = service.store.create({ name:"Oc2Acp", docsPath:docsDir });
  project.defaultAgent = "opencode"; service.store.save();
  const created = await service.createTopic(project, { text:"Refactor module", agent:"opencode", kinds:["ask", "work"], start:true });
  await until(() => Boolean(promptReqId && permReply), "opencode prompt active and permission auto-approved");
  assert.deepEqual(permReply.result, { outcome:{ outcome:"selected", optionId:"always" } });

  const savedAsk = await service.saveUnsent(project, { topic:created.slug, text:"Keep exports backward compatible" });
  const lineMid = service.stateOf(project).lines.find(l => l.slug === created.slug);
  assert.equal(lineMid.runSteers, true);
  const steerRes = await service.runUnsent(project, created.slug, { step:savedAsk.step, agent:"opencode", expectedMode:"steer" });
  assert.equal(steerRes.steered, "opencode");
  assert.equal(steerSeen.sessionId, "ses_oc2_live");
  assert.match(steerSeen.prompt[0].text, /Keep exports backward compatible/);

  await until(() => !service.runs.size && F.parseLine(service.readDoc(project, created.slug)).status === "done", "opencode steered run finished");
  assert.deepEqual(F.parseLine(service.readDoc(project, created.slug)).steps.map(s => s.label), ["Ask", "Ask", "Work 1"]);
  assert.match(service.store.readText(project, F.detailPath(created.slug, "work-1")).text, /Injected mid-turn steer in OpenCode 2/);
});

// =========================================================================
// 4. Kimi ACP same-process `session/cancel` + immediate `session/prompt` steer
// =========================================================================
test("Kimi ACP configures mode:yolo and steers mid-turn via same-process session/cancel + session/prompt", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-kimi-acp-steer-"));
  const stateDir = path.join(root, "state"), docsDir = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive:true });
  let child = null;
  let activePromptId = null;
  let prompts = [];
  let configCalls = [];
  const fakeAgents = {
    available:() => [{ id:"kimi", available:true, runs:true, name:"Kimi" }],
    nameOf:() => "Kimi",
    classifier:() => null,
    command:(_id, opts) => ({
      command:"kimi",
      args:["acp"],
      cwd:opts.workdir,
      protocol:"acp",
      acp:{ agent:"kimi", cwd:opts.workdir, resume:opts.resume || null, additionalDirectories:[opts.docs], model:"kimi-code/k3", effort:"high", mode:"yolo", autoApprovePermissions:true },
      dialect:"kimi",
      steerMode:"live",
    }),
  };
  const kimiCfg = { mode:"default", model:"kimi-code/k3", thinking:"low" };
  const kimiOptions = () => [
    { id:"mode", category:"mode", currentValue:kimiCfg.mode, options:[{ value:"default" }, { value:"yolo" }] },
    { id:"model", category:"model", currentValue:kimiCfg.model },
    { id:"thinking", category:"thought_level", currentValue:kimiCfg.thinking },
  ];
  const service = new Service({
    directory:stateDir,
    agents:fakeAgents,
    autoWatch:false,
    spawnFn:() => {
      child = makeFakeChild(98301);
      child.on("rpc-in", msg => {
        if (msg.method === "initialize") {
          child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ protocolVersion:1, agentCapabilities:{ sessionCapabilities:{ resume:{}, close:{}, additionalDirectories:{} } }, agentInfo:{ name:"Kimi Code CLI", version:"0.35.0" } } })}\n`);
        } else if (msg.method === "session/new") {
          child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ sessionId:"session_kimi_1", configOptions:kimiOptions() } })}\n`);
        } else if (msg.method === "session/set_config_option") {
          configCalls.push(msg.params);
          if (msg.params?.configId in kimiCfg) kimiCfg[msg.params.configId] = msg.params.value;
          child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ configOptions:kimiOptions() } })}\n`);
        } else if (msg.method === "session/prompt") {
          activePromptId = msg.id;
          prompts.push(msg.params.prompt[0].text);
          if (prompts.length === 2) {
            child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:"session_kimi_1", update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"Kimi redirected cleanly in same process." } } } })}\n`);
            child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ stopReason:"end_turn" } })}\n`);
          }
        } else if (msg.method === "session/cancel") {
          const cancelled = activePromptId;
          activePromptId = null;
          child.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:cancelled, result:{ stopReason:"cancelled" } })}\n`);
        }
      });
      return child;
    },
  });
  t.after(() => { service.runs.clear(); service.close(); fs.rmSync(root, { recursive:true, force:true }); });

  const project = service.store.create({ name:"KimiAcp", docsPath:docsDir });
  project.defaultAgent = "kimi"; service.store.save();
  const created = await service.createTopic(project, { text:"Long Kimi search", agent:"kimi", kinds:["ask", "work"], start:true });
  await until(() => prompts.length === 1, "kimi prompt 1 started");
  assert.ok(configCalls.some(c => c.configId === "mode" && c.value === "yolo"), "configured Kimi ACP mode: yolo");
  assert.ok(configCalls.some(c => c.configId === "thinking" && c.value === "high"), "configured Kimi ACP thinking: high");

  const savedAsk = await service.saveUnsent(project, { topic:created.slug, text:"Actually write the summary now" });
  const res = await service.runUnsent(project, created.slug, { step:savedAsk.step, agent:"kimi", expectedMode:"steer" });
  assert.equal(res.steered, "kimi");

  await until(() => !service.runs.size && F.parseLine(service.readDoc(project, created.slug)).status === "done", "kimi steered work completed");
  assert.equal(prompts.length, 2, "same Kimi ACP process received Prompt 2 immediately after cancel");
  assert.match(prompts[1], /Actually write the summary now/);
  assert.deepEqual(F.parseLine(service.readDoc(project, created.slug)).steps.map(s => s.label), ["Ask", "Ask", "Work 1"]);
  assert.match(service.store.readText(project, F.detailPath(created.slug, "work-1")).text, /Kimi redirected cleanly in same process/);
});

// =========================================================================
// 5. ACP handshake failure -> automatic backward-compatible plain fallback
// =========================================================================
test("ACP handshake failure falls back transparently to plain legacy CLI without breaking the Work", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-acp-fallback-"));
  const stateDir = path.join(root, "state"), docsDir = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive:true });
  const modesSeen = [];
  const fakeAgents = {
    available:() => [{ id:"antigravity", available:true, runs:true, name:"Antigravity" }],
    nameOf:() => "Antigravity",
    classifier:() => null,
    command:(_id, opts) => {
      modesSeen.push(opts.plain ? "plain" : "acp");
      if (opts.plain) {
        return { command:"agy", args:["--input-format", "stream-json"], cwd:opts.workdir, stdin:true, input:"stream-json", dialect:"antigravity", steerMode:"live" };
      }
      return { command:"agy", args:["acp"], cwd:opts.workdir, protocol:"acp", acp:{ agent:"antigravity", cwd:opts.workdir }, dialect:"antigravity", steerMode:"live" };
    },
  };
  const service = new Service({
    directory:stateDir,
    agents:fakeAgents,
    autoWatch:false,
    spawnFn:(_cmd, args) => {
      const c = makeFakeChild(98400 + modesSeen.length);
      if (args[0] === "acp") {
        // Simulate older CLI failing during initialize
        setTimeout(() => { c.stderr.write("unknown command \"acp\"\n"); c.emit("close", 2); }, 15);
      } else {
        c.on("rpc-in", () => {
          c.stdout.write(`${JSON.stringify({ event:"init", conversation_id:"fallback-conv-1" })}\n`);
          c.stdout.write(`${JSON.stringify({ event:"step_update", step_update:{ conversation_id:"fallback-conv-1", step_index:1, state:"DONE", step_type:"agent_response", text_delta:"Completed via plain stream-json fallback." } })}\n`);
          c.stdout.write(`${JSON.stringify({ event:"result", result:{ conversation_id:"fallback-conv-1", status:"SUCCESS", response:"Completed via plain stream-json fallback." } })}\n`);
          setTimeout(() => c.emit("close", 0), 20);
        });
      }
      return c;
    },
  });
  t.after(() => { service.runs.clear(); service.close(); fs.rmSync(root, { recursive:true, force:true }); });

  const project = service.store.create({ name:"AcpFallback", docsPath:docsDir });
  project.defaultAgent = "antigravity"; service.store.save();
  const created = await service.createTopic(project, { text:"Do fallback test", agent:"antigravity", kinds:["ask", "work"], start:true });
  await until(() => !service.runs.size && F.parseLine(service.readDoc(project, created.slug)).status === "done", "plain fallback completed");
  assert.deepEqual(modesSeen, ["acp", "plain"]);
  assert.match(service.store.readText(project, F.detailPath(created.slug, "work-1")).text, /Completed via plain stream-json fallback/);
});

// =========================================================================
// 6. Kept ACP process survives PenEcho restart and can still be steered after reattach
// =========================================================================
test("kept ACP process survives PenEcho restart via followAcpTurn and accepts mid-turn steering after reattach", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-acp-restart-"));
  const stateDir = path.join(root, "state"), docsDir = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive:true });
  const script = path.join(root, "fake-acp.cjs");
  fs.writeFileSync(script, `
    const readline = require("node:readline");
    const rl = readline.createInterface({ input: process.stdin });
    const send = o => process.stdout.write(JSON.stringify(o) + "\\n");
    let firstPromptId = null;
    rl.on("line", line => {
      if (!line.trim()) return;
      const msg = JSON.parse(line);
      if (msg.method === "initialize") {
        send({ jsonrpc:"2.0", id:msg.id, result:{ protocolVersion:1, _meta:{ steering:{ supported:true } }, agentCapabilities:{ sessionCapabilities:{ resume:{}, close:{} } } } });
      } else if (msg.method === "session/new") {
        send({ jsonrpc:"2.0", id:msg.id, result:{ sessionId:"ses_kept_1" } });
      } else if (msg.method === "session/prompt") {
        firstPromptId = msg.id;
        send({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:"ses_kept_1", update:{ sessionUpdate:"tool_call", toolCallId:"k1", title:"working", kind:"execute", status:"in_progress" } } });
      } else if (msg.method === "_session/steering") {
        send({ jsonrpc:"2.0", id:msg.id, result:{ outcome:"injected" } });
        send({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:"ses_kept_1", update:{ sessionUpdate:"tool_call_update", toolCallId:"k1", status:"completed", content:[{ type:"content", content:{ type:"text", text:"ok" } }] } } });
        send({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:"ses_kept_1", update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"Survived restart and took steer!" } } } });
        send({ jsonrpc:"2.0", id:firstPromptId, result:{ stopReason:"end_turn" } });
      } else if (msg.method === "session/close") {
        send({ jsonrpc:"2.0", id:msg.id, result:{} });
        setTimeout(() => process.exit(0), 20);
      }
    });
  `);

  const fakeAgents = {
    available:() => [{ id:"opencode", available:true, runs:true, name:"OpenCode" }],
    nameOf:() => "OpenCode",
    classifier:() => null,
    command:(_id, opts) => ({
      command:process.execPath,
      args:[script],
      cwd:opts.workdir,
      protocol:"acp",
      acp:{ agent:"opencode", cwd:opts.workdir, resume:opts.resume || null, additionalDirectories:[], model:"", effort:"", mode:"", autoApprovePermissions:true },
      dialect:"opencode",
      steerMode:"live",
    }),
  };

  const svc1 = new Service({ directory:stateDir, agents:fakeAgents, autoWatch:false, recoverOnStart:true });
  let svc2 = null;
  t.after(() => { try { svc1.close(); } catch {} try { svc2?.close(); } catch {} fs.rmSync(root, { recursive:true, force:true }); });

  const project = svc1.store.create({ name:"AcpRestart", docsPath:docsDir });
  project.defaultAgent = "opencode"; svc1.store.save();
  const created = await svc1.createTopic(project, { text:"Keep working across restart", agent:"opencode", kinds:["ask", "work"], start:true });
  await until(() => svc1.activityOf(project, created.slug, 0).rows.some(r => r.kind === "tool" && r.state === "running"), "first service observed ACP tool");

  // Detach (simulate PenEcho server restart without killing the kept ACP agent)
  svc1.close({ keepAgents:true });

  svc2 = new Service({ directory:stateDir, agents:fakeAgents, autoWatch:false, recoverOnStart:true });
  const proj2 = svc2.store.get(project.id);
  await until(() => svc2.runs.has(svc2.key(proj2, created.slug)), "restarted service reattached to kept ACP agent");

  const reattachedLine = svc2.stateOf(proj2).lines.find(l => l.slug === created.slug);
  assert.equal(reattachedLine.runSteers, true, "reattached ACP run still advertises live steer");

  // Steer after restart!
  const ask2 = await svc2.saveUnsent(proj2, { topic:created.slug, text:"Finish now after restart" });
  const steerRes = await svc2.runUnsent(proj2, created.slug, { step:ask2.step, agent:"opencode", expectedMode:"steer" });
  assert.equal(steerRes.steered, "opencode");

  await until(() => !svc2.runs.size && F.parseLine(svc2.readDoc(proj2, created.slug)).status === "done", "reattached ACP work settled cleanly");
  assert.match(svc2.store.readText(proj2, F.detailPath(created.slug, "work-1")).text, /Survived restart and took steer!/);
});

// =========================================================================
// 7. dsh unsent Ask button steers via interrupt-and-resume (backend + UI)
// =========================================================================
test("dsh unsent Ask button advertises Steer in UI and steers via interruptAndResumeSteer in sendUnsent without duplicating drafts", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-dsh-ask-steer-"));
  const stateDir = path.join(root, "state"), docsDir = path.join(root, "docs");
  fs.mkdirSync(stateDir, { recursive:true });
  const spawned = [];
  const resumes = [];
  const fakeAgents = {
    available:() => [{ id:"dsh", available:true, runs:true, name:"dsh" }],
    nameOf:() => "dsh",
    classifier:() => null,
    command:(_id, opts) => {
      resumes.push(opts.resume || null);
      return { command:"dsh", args:["--profile", "headless", "--json", ...(opts.resume ? ["--session-id", opts.resume] : [])], cwd:opts.workdir, stdin:true, dialect:"dsh", steerMode:"interrupt-resume" };
    },
  };
  const service = new Service({
    directory:stateDir,
    agents:fakeAgents,
    autoWatch:false,
    spawnFn:() => { const c = makeFakeChild(98500 + spawned.length); spawned.push(c); return c; },
  });
  service.stopTree = async child => { child.kill(); };
  t.after(() => { service.runs.clear(); service.close(); fs.rmSync(root, { recursive:true, force:true }); });

  const project = service.store.create({ name:"DshAskSteer", docsPath:docsDir });
  project.defaultAgent = "dsh"; service.store.save();
  const created = await service.createTopic(project, { text:"Start dsh job", agent:"dsh", kinds:["ask", "work"], start:true });
  await until(() => spawned.length === 1, "first dsh process spawned");
  spawned[0].stdout.write(`${JSON.stringify({ type:"session", sessionId:"dsh-sess-99" })}\n`);
  await wait(25);

  const stateBefore = service.stateOf(project).lines.find(l => l.slug === created.slug);
  assert.equal(stateBefore.runSteers, false);
  assert.equal(stateBefore.runSteerMode, "interrupt-resume");

  // Save an unsent Ask and click Steer into dsh (run-unsent with expectedMode: "steer")
  const savedAsk = await service.saveUnsent(project, { topic:created.slug, text:"Focus only on tests" });
  const res = await service.runUnsent(project, created.slug, { step:savedAsk.step, agent:"dsh", expectedMode:"steer", expectedAgent:"dsh", expectedStep:stateBefore.runStep, expectedLaunch:stateBefore.runLaunch });
  assert.equal(res.steered, "dsh");
  assert.equal(res.mode, "continued");

  await until(() => spawned.length === 2, "resumed dsh process spawned");
  assert.equal(resumes[1], "dsh-sess-99", "resumed dsh session via --session-id");

  spawned[1].stdout.write(`${JSON.stringify({ type:"text", text:"Focused on tests." })}\n`);
  spawned[1].emit("close", 0);
  await until(() => !service.runs.size && !service.finishing.size, "dsh resumed work finished");

  const finalDoc = F.parseLine(service.readDoc(project, created.slug));
  assert.equal(finalDoc.status, "done");
  assert.equal(finalDoc.steps.filter(F.isUnsent).length, 0, "unsent Ask draft was cleanly consumed");
  assert.equal(finalDoc.steps.filter(s => s.kind === "ask").length, 2, "no duplicate Ask steps");

  // UI check: line.js runMode renders "Steer into dsh" for runSteerMode === "interrupt-resume"
  const { document, window } = parseHTML('<html><body><div id="view"></div></body></html>');
  const read = name => fs.readFileSync(path.join(__dirname, "../public/lines", name + ".js"), "utf8");
  const c = vm.createContext({
    document, window, console, navigator:{ platform:"Mac" }, location:{ hash:"#p/line/one" },
    ACT:{}, SEND:{}, HOSTED:false, EMBED:null, STATE_COLOR:{}, LINE_STATUS:require("../public/lines/line-status.js"),
    localStorage:{ getItem:() => null }, sessionStorage:{ getItem:() => null, setItem() {}, removeItem() {} },
    addEventListener() {}, requestAnimationFrame:fn => fn(),
    $: (sel, r = document) => r.querySelector(sel), $$: (sel, r = document) => [...r.querySelectorAll(sel)],
    esc:s => String(s ?? ""), ic:() => "", av:() => "", reducedMotion:() => true, toast:() => {}, nowWhen:() => "",
    can:() => true, availableAgents:() => [{ id:"dsh", name:"dsh", available:true, runs:true }],
    agentInfo:id => ({ id, name:id, color:"#333", mono:"Ds" }), openQuestions:() => [], canStop:() => true,
  });
  vm.runInContext(read("state"), c);
  vm.runInContext(read("composer"), c);
  vm.runInContext(read("line"), c);
  const dshLine = { id:"one", slug:"one", running:true, runAgent:"dsh", runSteers:false, runSteerMode:"interrupt-resume", runSetup:"|", elsewhere:false, stations:[] };
  c.dshLine = dshLine;
  assert.equal(c.runMode(dshLine, "dsh", null), "steer");
  assert.match(vm.runInContext('runWhy("steer", dshLine)', c), /Interrupts and continues dsh/);
  assert.equal(c.runMode({ ...dshLine, runSteerMode:"none" }, "dsh", null), "next");
});

// =========================================================================
// 8. Antigravity ACP records live & settled per-step usage from transcript.jsonl
//    (never feeding turn-aggregate totals to compareCost or autoMode) and
//    isolates resumed sessions via agyUsageFloorStep / agyUsageOffset.
// =========================================================================
test("Antigravity ACP records per-step transcript usage live and on finish, compares Work 2 accurately, and isolates resumed sessions", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-agy-acp-tokens-"));
  const stateDir = path.join(root, "state"), docsDir = path.join(root, "docs"), agyHome = path.join(root, "agy-cli");
  fs.mkdirSync(stateDir, { recursive:true });
  const writeTranscript = (sid, rows, fullRows = rows) => {
    const dir = path.join(agyHome, "brain", sid, ".system_generated", "logs");
    fs.mkdirSync(dir, { recursive:true });
    fs.writeFileSync(path.join(dir, "transcript.jsonl"), rows.map(r => JSON.stringify(r)).join("\n") + "\n");
    fs.writeFileSync(path.join(dir, "transcript_full.jsonl"), fullRows.map(r => JSON.stringify(r)).join("\n") + "\n");
  };
  let runNo = 0;
  const resumedIds = [];
  const fakeAgents = {
    available:() => [{ id:"antigravity", available:true, runs:true, name:"Antigravity" }],
    nameOf:() => "Antigravity",
    classifier:() => null,
    command:(_id, opts) => {
      resumedIds.push(opts.resume || null);
      return {
        command:"agy",
        args:["acp", "--dangerously-skip-permissions"],
        cwd:opts.workdir,
        protocol:"acp",
        acp:{ agent:"antigravity", cwd:opts.workdir, resume:opts.resume || null, additionalDirectories:[opts.docs], model:"gemini-4-neon", effort:"high", mode:"", autoApprovePermissions:true },
        dialect:"antigravity",
        steerMode:"live",
      };
    },
  };
  const service = new Service({
    directory:stateDir,
    agents:fakeAgents,
    autoWatch:false,
    conversations:{ env:{ ...process.env, HOME:root, ANTIGRAVITY_CLI_HOME:agyHome }, home:root },
    spawnFn:() => {
      runNo++;
      const which = runNo;
      const c = makeFakeChild(98600 + which);
      let sid = which === 1 ? "agy-sess-1" : which === 2 ? "agy-sess-2" : "agy-sess-2";
      c.on("rpc-in", msg => {
        if (msg.method === "initialize") {
          c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ protocolVersion:1, agentCapabilities:{ sessionCapabilities:{ resume:{}, close:{} } } } })}\n`);
        } else if (msg.method === "session/new" || msg.method === "session/resume") {
          if (msg.params?.sessionId) sid = msg.params.sessionId;
          c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ sessionId:sid, configOptions:[{ id:"model", category:"model", currentValue:"gemini-4-neon" }] } })}\n`);
        } else if (msg.method === "session/set_config_option") {
          c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ configOptions:[{ id:"model", category:"model", currentValue:"gemini-4-neon" }] } })}\n`);
        } else if (msg.method === "session/prompt") {
          const now = new Date().toISOString();
          if (which === 1) {
            // Work 1: 2 steps growing to 150k context (sum 170k, last step 150k -> over Gemini 140k limit so Work 2 starts fresh)
            const rows = [
              { step_index:1, type:"PLANNER_RESPONSE", status:"DONE", created_at:now, model:"gemini-4-neon-xhigh", input_tokens:20000, cache_read_tokens:0, output_tokens:500, tool_calls:[{ name:"read_file", args:{ Path:'"/repo/main.js"' } }] },
              { step_index:2, type:"GENERIC", status:"DONE", created_at:now, content:"x".repeat(400) },
              { step_index:3, type:"PLANNER_RESPONSE", status:"DONE", created_at:now, model:"gemini-4-neon-xhigh", input_tokens:130000, cache_read_tokens:20000, output_tokens:700 },
            ];
            const fullRows = [rows[0], { ...rows[1], content:"x".repeat(4400) }, rows[2]];
            writeTranscript(sid, rows, fullRows);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"usage_update", used:20500, size:1048576 } } })}\n`);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"Work 1 done." } } } })}\n`);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ stopReason:"end_turn", usage:{ inputTokens:150000, cachedReadTokens:20000, cachedWriteTokens:0, outputTokens:1200, thoughtTokens:800, totalTokens:171200 } } })}\n`);
          } else if (which === 2) {
            // Work 2: fresh start with 3 steps (15k -> 50k -> 85k, last step 85k < 140k even though sum is 150k >= 140k, so Work 3 continues!)
            const rows = [
              { step_index:1, type:"PLANNER_RESPONSE", status:"DONE", created_at:now, model:"gemini-4-neon-xhigh", input_tokens:15000, cache_read_tokens:0, output_tokens:400, tool_calls:[{ name:"read_file", args:{ Path:'"/repo/main.js"' } }] },
              { step_index:2, type:"GENERIC", status:"DONE", created_at:now, content:"x".repeat(400) },
              { step_index:3, type:"PLANNER_RESPONSE", status:"DONE", created_at:now, model:"gemini-4-neon-xhigh", input_tokens:35000, cache_read_tokens:15000, output_tokens:300 },
              { step_index:4, type:"PLANNER_RESPONSE", status:"DONE", created_at:now, model:"gemini-4-neon-xhigh", input_tokens:35000, cache_read_tokens:50000, output_tokens:300 },
            ];
            const fullRows = [rows[0], { ...rows[1], content:"x".repeat(2200) }, rows[2], rows[3]];
            writeTranscript(sid, rows, fullRows);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"usage_update", used:15400, size:1048576 } } })}\n`);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"Work 2 done." } } } })}\n`);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ stopReason:"end_turn", usage:{ inputTokens:85000, cachedReadTokens:65000, cachedWriteTokens:0, outputTokens:1000, thoughtTokens:500, totalTokens:151000 } } })}\n`);
          } else if (which === 3) {
            // Work 3: resumes agy-sess-2 (because Work 2's real last request was 85k < 140k, even though Work 2's sum was 150k!)
            const dir = path.join(agyHome, "brain", sid, ".system_generated", "logs");
            const appended = JSON.stringify({ step_index:6, type:"PLANNER_RESPONSE", status:"DONE", created_at:now, model:"gemini-4-neon-xhigh", input_tokens:3000, cache_read_tokens:85000, output_tokens:200 }) + "\n";
            fs.appendFileSync(path.join(dir, "transcript.jsonl"), appended);
            fs.appendFileSync(path.join(dir, "transcript_full.jsonl"), appended);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"usage_update", used:88200, size:1048576 } } })}\n`);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"Work 3 resumed cleanly." } } } })}\n`);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ stopReason:"end_turn", usage:{ inputTokens:3000, cachedReadTokens:85000, cachedWriteTokens:0, outputTokens:200, thoughtTokens:50, totalTokens:88200 } } })}\n`);
          }
        }
      });
      return c;
    },
  });
  t.after(() => { service.runs.clear(); service.close(); fs.rmSync(root, { recursive:true, force:true }); });

  const project = service.store.create({ name:"AgyAcpTokens", docsPath:docsDir });
  project.defaultAgent = "antigravity"; service.store.save();
  const created = await service.createTopic(project, { text:"First task", agent:"antigravity", kinds:["ask", "work"], start:true });
  await until(() => !service.runs.size && !service.finishing.size && F.parseLine(service.readDoc(project, created.slug)).status === "done", "Work 1 finished");

  const ev1 = service.tokensOfDetail(project, F.detailPath(created.slug, "work-1"));
  const s1 = Tokens.summary(ev1);
  assert.equal(ev1.attempts[0].sessionId, "agy-sess-1");
  assert.equal(s1.requests, 2);
  assert.equal(s1.inputTokens, 170000);
  assert.equal(s1.outputTokens, 1200, "thoughtTokens not double-counted");
  assert.equal(s1.lastRequest.input, 150000, "lastRequest is step 3 context, not whole-Work sum");
  assert.equal(ev1.attempts[0].reads[0].c, 4400, "settled reads come from transcript_full.jsonl");

  // Ask 2 -> autoMode sees 150k >= 140k, starts fresh Work 2
  const ask2 = await service.saveUnsent(project, { topic:created.slug, text:"Second task" });
  await service.runUnsent(project, created.slug, { step:ask2.step, agent:"antigravity" });
  await until(() => !service.runs.size && !service.finishing.size && F.parseLine(service.readDoc(project, created.slug)).steps.filter(s => s.kind === "work").length === 2 && F.parseLine(service.readDoc(project, created.slug)).status === "done", "Work 2 finished");

  assert.equal(resumedIds[1], null, "Work 2 started fresh because Work 1 last context was 150k >= 140k");
  const lineAfter2 = service.stateOf(project).lines.find(l => l.slug === created.slug);
  const w2Station = lineAfter2.stations.find(s => s.id === "work-2");
  assert.equal(w2Station.tokens.requests, 3);
  assert.equal(w2Station.tokens.startup.status, "compared");
  assert.equal(w2Station.tokens.startup.baseline.input, 150000);
  assert.equal(w2Station.tokens.startup.first.input, 15000);
  assert.equal(w2Station.tokens.startup.cost.rereadTokens, 1000, "re-read of /repo/main.js counted accurately from transcript_full.jsonl");
  assert.ok(w2Station.tokens.startup.cost.costPercent > 0, "Work 2 reports positive savings instead of distorted aggregate cost");

  // Ask 3 -> Work 2's real last request was 85k (< 140k), even though Work 2's total input was 150k!
  // So autoMode continues Work 2's session, and Work 3 only counts its own step 6 (never Work 2's steps 1..4).
  const ask3 = await service.saveUnsent(project, { topic:created.slug, text:"Quick follow-up" });
  await service.runUnsent(project, created.slug, { step:ask3.step, agent:"antigravity" });
  await until(() => !service.runs.size && !service.finishing.size && F.parseLine(service.readDoc(project, created.slug)).steps.filter(s => s.kind === "work").length === 3 && F.parseLine(service.readDoc(project, created.slug)).status === "done", "Work 3 finished");

  assert.equal(resumedIds[2], "agy-sess-2", "autoMode continued because real last context (85k) < 140k even though sum was 150k");
  const ev3 = service.tokensOfDetail(project, F.detailPath(created.slug, "work-3"));
  const s3 = Tokens.summary(ev3);
  assert.equal(s3.requests, 1, "resumed Work 3 only counted its own step 6, never Work 2's steps");
  assert.equal(s3.inputTokens, 88000);
  assert.equal(s3.lastRequest.requestId, "agy-sess-2:6");

  // Also verify backfillAntigravityTokens upgrades a legacy saved ACP aggregate record on disk.
  const legacyEv1 = {
    schemaVersion:1, comparisonVersion:"previous-input-v1", readsVersion:3,
    workId:`${project.id}/${created.slug}/work-1`, taskId:ev1.taskId, taskMode:"new", continuedFromWork:"", manifest:"", createdAt:ev1.createdAt,
    attempts:[{
      id:ev1.attempts[0].id, agent:"antigravity", config:ev1.attempts[0].config, sessionId:"", resumed:false,
      startedAt:ev1.attempts[0].startedAt, endedAt:ev1.attempts[0].endedAt, model:"gemini-4-neon",
      requests:[{ id:"acp:agy-sess-1:4", model:"gemini-4-neon", at:ev1.attempts[0].endedAt, inputTokens:170000, outputTokens:2000, cacheReadInputTokens:20000, cacheWriteInputTokens:0 }],
      events:[{ at:ev1.attempts[0].endedAt, inputTokens:170000, outputTokens:2000, cacheReadInputTokens:20000, cacheWriteInputTokens:0 }],
      reads:[{ q:0, k:[], c:0 }],
      totals:{ inputTokens:170000, outputTokens:2000, cacheReadInputTokens:20000, cacheWriteInputTokens:0 },
      source:"antigravity prompt usage", complete:false,
    }],
    startup:{ status:"unavailable", reason:"No earlier conversation", baseline:null, first:{ requestId:"acp:agy-sess-1:4", input:170000, model:"gemini-4-neon", agent:"antigravity", at:ev1.attempts[0].endedAt }, difference:null },
  };
  service.store.writeText(project, F.detailPath(created.slug, "work-1").replace(/\.md$/, ".tokens.json"), JSON.stringify(legacyEv1));
  assert.equal(Tokens.summary(service.tokensOfDetail(project, F.detailPath(created.slug, "work-1"))).lastRequest, null, "legacy aggregate record has no lastRequest before backfill");
  service.backfillAntigravityTokens(project, created.slug);
  const upgraded1 = service.tokensOfDetail(project, F.detailPath(created.slug, "work-1"));
  const upgradedSummary1 = Tokens.summary(upgraded1);
  assert.equal(upgradedSummary1.requests, 2, "backfillAntigravityTokens upgraded legacy record to real per-step requests");
  assert.equal(upgradedSummary1.lastRequest.input, 150000);
  assert.equal(upgradedSummary1.outputTokens, 1200, "double-counted thoughtTokens fixed by transcript backfill");
});

// =========================================================================
// 9. Antigravity ACP error chunks (404 / network / OAuth 401), unverified transcript, & stopReason outcomes
// =========================================================================
test("acpPromptOutcome maps max_tokens, max_turn_requests, error, cancelled, and refusal to non-zero stop outcomes", () => {
  assert.deepEqual(acpPromptOutcome({ stopReason:"end_turn" }), { code:0, reason:"" });
  assert.equal(acpPromptOutcome({ stopReason:"max_tokens" }).code, 1);
  assert.match(acpPromptOutcome({ stopReason:"max_tokens" }).reason, /output token limit/i);
  assert.equal(acpPromptOutcome({ stopReason:"max_turn_requests" }).code, 1);
  assert.equal(acpPromptOutcome({ stopReason:"error", error:"Upstream 503" }).code, 1);
  assert.equal(acpPromptOutcome({ stopReason:"error", error:"Upstream 503" }).reason, "Upstream 503");
  assert.equal(acpPromptOutcome({ stopReason:"cancelled" }).code, 1);
  assert.equal(acpPromptOutcome({ stopReason:"refusal" }).code, 1);
});

test("Antigravity ACP marks ⚠ executor errors and missing-final-answer transcripts Stopped, auto-retries OAuth 401, and keeps real markdown answers Done", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-agy-acp-err-"));
  const stateDir = path.join(root, "state"), docsDir = path.join(root, "docs"), agyHome = path.join(root, "agy-cli");
  fs.mkdirSync(stateDir, { recursive:true });
  const writeTx = (sid, rows) => {
    const dir = path.join(agyHome, "brain", sid, ".system_generated", "logs");
    fs.mkdirSync(dir, { recursive:true });
    const body = rows.map(r => JSON.stringify(r)).join("\n") + "\n";
    fs.writeFileSync(path.join(dir, "transcript.jsonl"), body);
    fs.writeFileSync(path.join(dir, "transcript_full.jsonl"), body);
  };
  let scenario = "";
  let oauthAttempt = 0;
  const fakeAgents = {
    available:() => [{ id:"antigravity", available:true, runs:true, name:"Antigravity" }],
    nameOf:() => "Antigravity",
    classifier:() => null,
    command:(_id, opts) => ({
      command:"agy",
      args:["acp", "--dangerously-skip-permissions"],
      cwd:opts.workdir,
      protocol:"acp",
      acp:{ agent:"antigravity", cwd:opts.workdir, resume:opts.resume || null, additionalDirectories:[opts.docs], model:"gemini-4-neon", effort:"high", mode:"", autoApprovePermissions:true },
      dialect:"antigravity",
      steerMode:"live",
    }),
  };
  const service = new Service({
    directory:stateDir,
    agents:fakeAgents,
    autoWatch:false,
    conversations:{ env:{ ...process.env, HOME:root, ANTIGRAVITY_CLI_HOME:agyHome }, home:root },
    spawnFn:() => {
      const c = makeFakeChild(98700 + Math.floor(Math.random() * 100));
      let sid = `agy-err-${scenario}`;
      c.on("rpc-in", msg => {
        if (msg.method === "initialize") {
          c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ protocolVersion:1, agentCapabilities:{ sessionCapabilities:{ resume:{}, close:{} } } } })}\n`);
        } else if (msg.method === "session/new" || msg.method === "session/resume") {
          if (msg.params?.sessionId) sid = msg.params.sessionId;
          c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ sessionId:sid, configOptions:[{ id:"model", category:"model", currentValue:"gemini-4-neon" }] } })}\n`);
        } else if (msg.method === "session/set_config_option") {
          c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ configOptions:[{ id:"model", category:"model", currentValue:"gemini-4-neon" }] } })}\n`);
        } else if (msg.method === "session/prompt") {
          const now = new Date().toISOString();
          if (scenario === "http404") {
            writeTx(sid, [
              { step_index:0, type:"USER_INPUT", source:"USER_EXPLICIT", status:"DONE", created_at:now, content:"investigate" },
              { step_index:1, type:"PLANNER_RESPONSE", status:"DONE", created_at:now, tool_calls:[{ name:"read_file", args:{ Path:"/a.js" } }] },
              { step_index:2, type:"GENERIC", status:"DONE", created_at:now, content:"file contents" },
            ]);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"tool_call", toolCallId:"t1", name:"read_file", args:{ Path:"/a.js" }, status:"completed", kind:"read" } } })}\n`);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"\n⚠ NOT_FOUND (code 404): Requested entity was not found.\n" } } } })}\n`);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ stopReason:"end_turn" } })}\n`);
          } else if (scenario === "unverified") {
            writeTx(sid, [
              { step_index:0, type:"USER_INPUT", source:"USER_EXPLICIT", status:"DONE", created_at:now, content:"investigate" },
              { step_index:1, type:"PLANNER_RESPONSE", status:"DONE", created_at:now, tool_calls:[{ name:"read_file", args:{ Path:"/b.js" } }] },
              { step_index:2, type:"GENERIC", status:"DONE", created_at:now, content:"file contents" },
            ]);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"Let me read /b.js..." } } } })}\n`);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"tool_call", toolCallId:"t2", name:"read_file", args:{ Path:"/b.js" }, status:"completed", kind:"read" } } })}\n`);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ stopReason:"end_turn" } })}\n`);
          } else if (scenario === "oauth401") {
            oauthAttempt++;
            if (oauthAttempt === 1) {
              writeTx(sid, [
                { step_index:0, type:"USER_INPUT", source:"USER_EXPLICIT", status:"DONE", created_at:now, content:"work" },
                { step_index:1, type:"GENERIC", status:"DONE", created_at:now, content:"read" },
              ]);
              c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"\n⚠ UNAUTHENTICATED (code 401): Request had invalid authentication credentials. Expected OAuth 2 access token.\n" } } } })}\n`);
              c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ stopReason:"end_turn" } })}\n`);
            } else {
              writeTx(sid, [
                { step_index:0, type:"USER_INPUT", source:"USER_EXPLICIT", status:"DONE", created_at:now, content:"continue" },
                { step_index:1, type:"PLANNER_RESPONSE", status:"DONE", created_at:now, content:"Finished after OAuth refresh." },
              ]);
              c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"Finished after OAuth refresh." } } } })}\n`);
              c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ stopReason:"end_turn" } })}\n`);
            }
          } else if (scenario === "recovered-markdown") {
            writeTx(sid, [
              { step_index:0, type:"USER_INPUT", source:"USER_EXPLICIT", status:"DONE", created_at:now, content:"check disk" },
              { step_index:1, type:"PLANNER_RESPONSE", status:"DONE", created_at:now, content:"## ⚠️ First: your disk is almost full\n- Clean up old builds." },
            ]);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"\n⚠ Transient blip, retrying...\n" } } } })}\n`);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"## ⚠️ First: your disk is almost full\n- Clean up old builds." } } } })}\n`);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ stopReason:"end_turn" } })}\n`);
          } else if (scenario === "late-transcript") {
            writeTx(sid, [
              { step_index:0, type:"USER_INPUT", source:"USER_EXPLICIT", status:"DONE", created_at:now, content:"late flush" },
              { step_index:1, type:"PLANNER_RESPONSE", status:"DONE", created_at:now, tool_calls:[{ name:"read_file", args:{ Path:"/c.js" } }] },
              { step_index:2, type:"GENERIC", status:"DONE", created_at:now, content:"file contents" },
            ]);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"All done after late flush." } } } })}\n`);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ stopReason:"end_turn" } })}\n`);
            setTimeout(() => {
              writeTx(sid, [
                { step_index:0, type:"USER_INPUT", source:"USER_EXPLICIT", status:"DONE", created_at:now, content:"late flush" },
                { step_index:1, type:"PLANNER_RESPONSE", status:"DONE", created_at:now, tool_calls:[{ name:"read_file", args:{ Path:"/c.js" } }] },
                { step_index:2, type:"GENERIC", status:"DONE", created_at:now, content:"file contents" },
                { step_index:3, type:"PLANNER_RESPONSE", status:"DONE", created_at:new Date().toISOString(), content:"All done after late flush." },
              ]);
            }, 60);
          } else if (scenario === "same-second-404") {
            // Transcript still has an earlier PLANNER_RESPONSE from the same wall-clock second (e.g. rapid resume or mid-turn steer),
            // yet the live ACP stream ended with a trailing ⚠ 404 chunk. It must still stop as Stopped, never Done.
            writeTx(sid, [
              { step_index:0, type:"USER_INPUT", source:"USER_EXPLICIT", status:"DONE", created_at:now, content:"earlier turn" },
              { step_index:1, type:"PLANNER_RESPONSE", status:"DONE", created_at:now, content:"Earlier turn answer." },
            ]);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"\r\n⚠ NOT_FOUND (code 404): Requested entity was not found.\r\nTrace: abc123\r\n" } } } })}\n`);
            c.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ stopReason:"end_turn" } })}\n`);
          }
        }
      });
      return c;
    },
  });
  service.oauthRetryCooldownMs = 0;
  service.agyVerifyGraceMs = 250;
  service.agyVerifyPollMs = 25;
  t.after(() => { service.runs.clear(); service.close(); fs.rmSync(root, { recursive:true, force:true }); });

  const project = service.store.create({ name:"AgyAcpErr", docsPath:docsDir });
  project.defaultAgent = "antigravity"; service.store.save();

  // 1. 404 ⚠ chunk -> Stopped (never Done), reason surfaces NOT_FOUND, error not saved as clean result
  scenario = "http404";
  const l1 = await service.createTopic(project, { text:"Investigate 404", agent:"antigravity", kinds:["ask", "work"], start:true });
  await until(() => !service.runs.size && !service.finishing.size && ["done", "stopped"].includes(F.parseLine(service.readDoc(project, l1.slug)).status), "404 settled");
  const d1 = F.parseLine(service.readDoc(project, l1.slug));
  assert.equal(d1.status, "stopped", "ACP 404 warning chunk must mark Line stopped, not done");
  assert.match(d1.front.why || "", /NOT_FOUND \(code 404\)/);
  const det1 = service.store.readText(project, F.detailPath(l1.slug, "work-1")).text;
  assert.match(det1, /## Stopped/);

  // 2. Missing final PLANNER_RESPONSE in transcript without ⚠ -> Stopped with AGY_UNVERIFIED_STOPPED
  scenario = "unverified";
  const l2 = await service.createTopic(project, { text:"Silent cut off", agent:"antigravity", kinds:["ask", "work"], start:true });
  await until(() => !service.runs.size && !service.finishing.size && ["done", "stopped"].includes(F.parseLine(service.readDoc(project, l2.slug)).status), "unverified settled");
  const d2 = F.parseLine(service.readDoc(project, l2.slug));
  assert.equal(d2.status, "stopped", "ACP exit without final transcript answer must mark Line stopped");
  assert.match(d2.front.why || "", /recorded a final answer/i);

  // 3. OAuth 401 via ⚠ chunk triggers automatic OAuth resume retry and completes Done
  scenario = "oauth401";
  const l3 = await service.createTopic(project, { text:"OAuth ACP", agent:"antigravity", kinds:["ask", "work"], start:true });
  await until(() => !service.runs.size && !service.finishing.size && ["done", "stopped"].includes(F.parseLine(service.readDoc(project, l3.slug)).status), "oauth401 settled");
  const d3 = F.parseLine(service.readDoc(project, l3.slug));
  assert.equal(d3.status, "done", "ACP OAuth 401 should auto-retry and finish done");
  assert.equal(oauthAttempt, 2);
  assert.match(service.store.readText(project, F.detailPath(l3.slug, "work-1")).text, /Finished after OAuth refresh/);

  // 4. Transient ⚠ followed by real markdown answer containing ⚠️ finishes Done cleanly
  scenario = "recovered-markdown";
  const l4 = await service.createTopic(project, { text:"Check disk", agent:"antigravity", kinds:["ask", "work"], start:true });
  await until(() => !service.runs.size && !service.finishing.size && ["done", "stopped"].includes(F.parseLine(service.readDoc(project, l4.slug)).status), "recovered-markdown settled");
  const d4 = F.parseLine(service.readDoc(project, l4.slug));
  assert.equal(d4.status, "done", "real markdown answer containing warning emoji must finish done");
  assert.match(service.store.readText(project, F.detailPath(l4.slug, "work-1")).text, /disk is almost full/);

  // 5. Late-flushed Antigravity transcript (written shortly after session/prompt resolves) still finishes Done cleanly
  scenario = "late-transcript";
  const l5 = await service.createTopic(project, { text:"Late flush", agent:"antigravity", kinds:["ask", "work"], start:true });
  await until(() => !service.runs.size && !service.finishing.size && ["done", "stopped"].includes(F.parseLine(service.readDoc(project, l5.slug)).status), "late-transcript settled");
  const d5 = F.parseLine(service.readDoc(project, l5.slug));
  assert.equal(d5.status, "done", "late-flushed transcript should be picked up by the grace window and finish done");
  assert.match(service.store.readText(project, F.detailPath(l5.slug, "work-1")).text, /All done after late flush/);

  // 6. Same-second earlier PLANNER_RESPONSE must not mask a live trailing multiline/CRLF ⚠ 404 error chunk
  scenario = "same-second-404";
  const l6 = await service.createTopic(project, { text:"Same second 404", agent:"antigravity", kinds:["ask", "work"], start:true });
  await until(() => !service.runs.size && !service.finishing.size && ["done", "stopped"].includes(F.parseLine(service.readDoc(project, l6.slug)).status), "same-second-404 settled");
  const d6 = F.parseLine(service.readDoc(project, l6.slug));
  assert.equal(d6.status, "stopped", "live trailing ⚠ error must not be suppressed by an earlier turn's PLANNER_RESPONSE");
  assert.match(d6.front.why || "", /NOT_FOUND \(code 404\)/);
});

// =========================================================================
// 10. Antigravity selectable transport (ACP vs stream-json) + persistence + agent-check API
// =========================================================================
test("Antigravity supports switching between ACP (default) and stream-json via persisted setting, env override, and agentCheck.pickTransport", { skip:process.platform === "win32" }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-agy-transport-"));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const bin = path.join(root, "bin"), modelFile = path.join(root, "agent-models.json");
  fs.mkdirSync(bin, { recursive:true });
  const agy = path.join(bin, "agy");
  fs.writeFileSync(agy, "#!/bin/sh\nif [ \"$1\" = \"acp\" ]; then echo 'Start the Agent Client Protocol (ACP) stdio server' >&2; exit 0; fi\nif [ \"$1\" = \"--version\" ]; then echo '1.5.17'; exit 0; fi\nexit 0\n", { mode:0o755 });

  const env = { HOME:root, PATH:bin, AGY_CLI_PATH:agy };
  const opts = { workdir:root, docs:"/docs", gitDir:"", also:[] };
  const agents = createAgents({ env, appFolders:[], probeAcp:true });
  agents.useModelFile(modelFile);

  // Default on ACP-capable agy is ACP
  assert.equal(agents.command("antigravity", opts).protocol, "acp");
  assert.equal(agents.transportInfo("antigravity").current, "acp");
  assert.equal(agents.transportInfo("antigravity").default, "acp");
  assert.equal(agents.transportInfo("antigravity").acpSupported, true);

  // Persist model + effort, then switch transport to stream-json: model/effort stay intact
  agents.pickModel("antigravity", "gemini-4-neon", "high");
  assert.equal(agents.pickTransport("antigravity", "stream-json"), true);
  assert.equal(agents.modelFor("antigravity"), "gemini-4-neon");
  assert.equal(agents.effortFor("antigravity"), "high");
  assert.equal(agents.transportFor("antigravity"), "stream-json");
  const sjCmd = agents.command("antigravity", opts);
  assert.equal(sjCmd.protocol, undefined);
  assert.equal(sjCmd.input, "stream-json");
  assert.ok(sjCmd.args.includes("--input-format") && sjCmd.args.includes("stream-json"));

  // Reload from disk in a fresh createAgents instance -> persisted stream-json survives restart
  const reloaded = createAgents({ env, appFolders:[], probeAcp:true });
  reloaded.useModelFile(modelFile);
  assert.equal(reloaded.transportFor("antigravity"), "stream-json");
  assert.equal(reloaded.command("antigravity", opts).input, "stream-json");
  // Changing model preserves saved transport
  reloaded.pickModel("antigravity", "gemini-3.8-flash", "low");
  assert.equal(reloaded.transportFor("antigravity"), "stream-json");

  // agentCheck surfaces transport and pickTransport toggles back to ACP cleanly
  const check = createAgentCheck(reloaded, {
    env,
    run:async (_cmd, args) => args.includes("--version") ? { status:0, stdout:"1.5.17\n", stderr:"" } : { status:0, stdout:"", stderr:"" },
  });
  const checked = await check.check({ fresh:true });
  const agyRow = checked.agents.find(a => a.id === "antigravity");
  assert.equal(agyRow.transport.current, "stream-json");
  assert.equal(agyRow.transport.default, "acp");
  assert.equal(agyRow.transport.acpSupported, true);

  const bad = await check.pickTransport("antigravity", "invalid-mode");
  assert.match(bad.error, /ACP or stream-json/i);
  const badAgent = await check.pickTransport("codex", "acp");
  assert.match(badAgent.error, /cannot pick a protocol/i);

  const backToAcp = await check.pickTransport("antigravity", "acp");
  assert.equal(backToAcp.agents.find(a => a.id === "antigravity").transport.current, "acp");
  assert.equal(reloaded.command("antigravity", opts).protocol, "acp");

  // Cached check() refreshes transport when persisted preference changes externally, and pickTransport waits for an in-flight check
  reloaded.pickTransport("antigravity", "stream-json");
  const cachedAfterExternal = await check.check();
  assert.equal(cachedAfterExternal.agents.find(a => a.id === "antigravity").transport.current, "stream-json");
  const inflightCheck = check.check({ fresh:true });
  const racedPick = await check.pickTransport("antigravity", "acp");
  await inflightCheck;
  assert.equal(racedPick.agents.find(a => a.id === "antigravity").transport.current, "acp");
  assert.equal((await check.check()).agents.find(a => a.id === "antigravity").transport.current, "acp");

  // PENECHO_AGY_PROTOCOL overrides persisted preference without disabling other agents' ACP
  const envOverrideAgents = createAgents({ env:{ ...env, PENECHO_AGY_PROTOCOL:"stream-json" }, appFolders:[], probeAcp:true });
  envOverrideAgents.useModelFile(modelFile);
  assert.equal(envOverrideAgents.command("antigravity", opts).input, "stream-json");
  assert.equal(envOverrideAgents.transportInfo("antigravity").envOverride, "stream-json");
  assert.equal(envOverrideAgents.transportInfo("antigravity").current, "stream-json");

  // Older non-ACP binary rejects explicit ACP selection in pickTransport and defaults to stream-json
  const oldAgy = path.join(bin, "agy-old");
  fs.writeFileSync(oldAgy, "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo '1.4.0'; exit 0; fi\nexit 1\n", { mode:0o755 });
  const oldAgents = createAgents({ env:{ HOME:root, PATH:bin, AGY_CLI_PATH:oldAgy }, appFolders:[], probeAcp:true });
  const oldCheck = createAgentCheck(oldAgents, {
    env:{ HOME:root, PATH:bin, AGY_CLI_PATH:oldAgy },
    run:async (_cmd, args) => args.includes("--version") ? { status:0, stdout:"1.4.0\n", stderr:"" } : { status:0, stdout:"", stderr:"" },
  });
  const oldChecked = await oldCheck.check({ fresh:true });
  const oldRow = oldChecked.agents.find(a => a.id === "antigravity");
  assert.equal(oldRow.transport.default, "stream-json");
  assert.equal(oldRow.transport.acpSupported, false);
  assert.match((await oldCheck.pickTransport("antigravity", "acp")).error, /does not support ACP/i);
});

// =========================================================================
// 11. Antigravity ACP mid-turn token-limit discard/retry visibility, billed ERROR step tokens,
//     thinking `now` reset, and live quiet-output footer indicator (PE-1553)
// =========================================================================
test("Antigravity ACP surfaces discarded token-limit retries live, counts billed ERROR step tokens, clears stale tool `now` on thought chunks, and shows quiet duration in liveFooterText", async t => {
  // Unit checks for parseAntigravityRetry & parseAntigravityStep
  const r1 = parseAntigravityRetry("Error: A response attempt was discarded because it exceeded the output token limit\nPlease provide a shorter response\nRetries remaining: 3");
  assert.equal(r1?.kind, "retry");
  assert.equal(r1?.attempt, 2);
  assert.equal(r1?.of, 4);
  assert.equal(r1?.text, "A response attempt was discarded because it exceeded the output token limit. Trying again (2 of 4).");
  const r2 = parseAntigravityRetry("A response attempt was discarded because it exceeded the output token limit\nPlease provide a shorter response\nRetries remaining: 2");
  assert.equal(r2?.attempt, 3);
  assert.equal(r2?.of, 4);
  assert.equal(parseAntigravityRetry("A response attempt was discarded\nRetries remaining: 0"), null);
  assert.equal(parseAntigravityRetry("Rate limit reached"), null);

  const nonTerminalStep = parseAntigravityStep(JSON.stringify({
    step_index:27, source:"SYSTEM", type:"ERROR_MESSAGE", status:"DONE", created_at:"2026-12-03T05:21:07Z",
    error:"A response attempt was discarded because it exceeded the output token limit\nPlease provide a shorter response\nRetries remaining: 3",
  }));
  assert.equal(nonTerminalStep.changes.length, 1);
  assert.equal(nonTerminalStep.changes[0].add?.kind, "retry");
  assert.equal(nonTerminalStep.changes[0].failed, undefined, "mid-turn retry ERROR_MESSAGE must not mark external conversation failed");

  const terminalStep = parseAntigravityStep(JSON.stringify({
    step_index:28, source:"MODEL", type:"ERROR_MESSAGE", status:"ERROR", created_at:"2026-12-03T05:22:00Z",
    error:"Rate limit reached",
  }));
  assert.equal(terminalStep.changes[0].failed, "Rate limit reached");

  // End-to-end ACP run reproducing PE-1537 Work 4
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-agy-acp-retry-"));
  const stateDir = path.join(root, "state"), docsDir = path.join(root, "docs"), agyHome = path.join(root, "agy-cli");
  fs.mkdirSync(stateDir, { recursive:true });
  const sid = "agy-retry-sess-1";
  const txDir = path.join(agyHome, "brain", sid, ".system_generated", "logs");
  fs.mkdirSync(txDir, { recursive:true });
  const appendTx = rows => {
    const body = rows.map(r => JSON.stringify(r)).join("\n") + "\n";
    fs.appendFileSync(path.join(txDir, "transcript.jsonl"), body);
    fs.appendFileSync(path.join(txDir, "transcript_full.jsonl"), body);
  };

  let acpChild = null;
  let promptId = null;
  const fakeAgents = {
    available:() => [{ id:"antigravity", available:true, runs:true, name:"Antigravity" }],
    nameOf:() => "Antigravity",
    classifier:() => null,
    command:(_id, opts) => ({
      command:"agy",
      args:["acp", "--dangerously-skip-permissions"],
      cwd:opts.workdir,
      protocol:"acp",
      acp:{ agent:"antigravity", cwd:opts.workdir, resume:opts.resume || null, additionalDirectories:[opts.docs], model:"gemini-4-neon", effort:"high", mode:"", autoApprovePermissions:true },
      dialect:"antigravity",
      steerMode:"live",
    }),
  };
  const service = new Service({
    directory:stateDir,
    agents:fakeAgents,
    autoWatch:false,
    conversations:{ env:{ ...process.env, HOME:root, ANTIGRAVITY_CLI_HOME:agyHome }, home:root },
    spawnFn:() => {
      acpChild = makeFakeChild(98910);
      acpChild.on("rpc-in", msg => {
        if (msg.method === "initialize") {
          acpChild.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ protocolVersion:1, agentCapabilities:{ sessionCapabilities:{ resume:{}, close:{} } } } })}\n`);
        } else if (msg.method === "session/new") {
          acpChild.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ sessionId:sid, configOptions:[{ id:"model", category:"model", currentValue:"gemini-4-neon" }] } })}\n`);
        } else if (msg.method === "session/set_config_option") {
          acpChild.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:msg.id, result:{ configOptions:[{ id:"model", category:"model", currentValue:"gemini-4-neon" }] } })}\n`);
        } else if (msg.method === "session/prompt") {
          promptId = msg.id;
          const now = new Date().toISOString();
          appendTx([
            { step_index:0, type:"USER_INPUT", source:"USER_EXPLICIT", status:"DONE", created_at:now, content:"redesign quick start" },
            { step_index:1, type:"PLANNER_RESPONSE", status:"DONE", created_at:now, model:"gemini-4-neon-high", input_tokens:10000, cache_read_tokens:0, output_tokens:250, tool_calls:[{ name:"read_file", args:{ Path:"/repo/orchestrator.js" } }] },
          ]);
          acpChild.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"tool_call", toolCallId:"tc_1", name:"read_file", args:{ Path:"/repo/orchestrator.js" }, status:"in_progress", kind:"read" } } })}\n`);
          acpChild.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"tool_call_update", toolCallId:"tc_1", name:"read_file", args:{ Path:"/repo/orchestrator.js" }, status:"completed", kind:"read", content:[{ type:"content", content:{ type:"text", text:"const x = 1;" } }] } } })}\n`);
          acpChild.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"usage_update", used:10250, size:1048576 } } })}\n`);
        }
      });
      return acpChild;
    },
  });
  t.after(() => { service.runs.clear(); service.close(); fs.rmSync(root, { recursive:true, force:true }); });

  const project = service.store.create({ name:"AgyRetryLive", docsPath:docsDir });
  project.defaultAgent = "antigravity"; service.store.save();
  const created = await service.createTopic(project, { text:"Redesign quick start", agent:"antigravity", kinds:["ask", "work"], start:true });

  await until(() => service.activityOf(project, created.slug, 0).rows.some(r => r.kind === "tool" && r.state === "done"), "read_file completed");
  assert.equal(service.activityOf(project, created.slug, 0).now, "Reading orchestrator.js");

  // 1. Thought chunk arrives after completed tool -> `now` switches from stale "Reading orchestrator.js" to "Thinking"
  acpChild.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"agent_thought_chunk", content:{ type:"text", text:"Comparing inline header layouts.\n\n" } } } })}\n`);
  await until(() => service.activityOf(project, created.slug, 0).now === "Thinking", "thought chunk resets stale tool now to Thinking");

  // 2. Attempt 1 overflows 262,144 output tokens: usage_update arrives slightly BEFORE transcript.jsonl flushes on disk
  acpChild.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"usage_update", used:372029, size:1048576 } } })}\n`);
  setTimeout(() => {
    const now2 = new Date().toISOString();
    appendTx([
      { step_index:2, type:"PLANNER_RESPONSE", status:"ERROR", error:"response exceeded the output token limit", created_at:now2, model:"gemini-4-neon-high", input_tokens:3640, cache_read_tokens:106245, output_tokens:262144, thinking:"Comparing inline header layouts." },
      { step_index:3, source:"SYSTEM", type:"ERROR_MESSAGE", status:"DONE", created_at:now2, error:"A response attempt was discarded because it exceeded the output token limit\nPlease provide a shorter response\nRetries remaining: 3", content:"Error: A response attempt was discarded because it exceeded the output token limit\nPlease provide a shorter response\nRetries remaining: 3" },
    ]);
  }, 60);

  await until(() => service.activityOf(project, created.slug, 0).rows.some(r => r.kind === "retry"), "live retry row surfaced after delayed transcript flush");
  const liveSnap = service.activityOf(project, created.slug, 0);
  const thinkIdx = liveSnap.rows.findIndex(r => r.kind === "say" && r.thinking && /Comparing inline header layouts/.test(r.text || ""));
  const retryIdx = liveSnap.rows.findIndex(r => r.kind === "retry");
  assert.ok(thinkIdx >= 0 && thinkIdx < retryIdx, "discarded attempt's thought block flushed before the retry row");
  assert.equal(liveSnap.rows[retryIdx].text, "A response attempt was discarded because it exceeded the output token limit. Trying again (2 of 4).");
  assert.match(liveSnap.now, /exceeded the output token limit\. Trying again \(2 of 4\)/, "Work now reflects active retry reason");
  assert.ok(liveSnap.heardAt > 0, "activityOf exposes heardAt for live quiet tracking");

  // Live in-memory token evidence already counts the 262,144 output tokens of the status:"ERROR" planner step
  const liveRun = service.runs.get(service.key(project, created.slug));
  assert.equal(liveRun.tokenAttempt.totals.outputTokens, 250 + 262144, "live token totals include discarded ERROR step output tokens");

  // 3. Attempt 2 succeeds cleanly -> settled token evidence keeps all 3 steps (including Step 2's 262,144 output tokens)
  const now3 = new Date().toISOString();
  appendTx([
    { step_index:4, type:"PLANNER_RESPONSE", status:"DONE", created_at:now3, model:"gemini-4-neon-high", input_tokens:2075, cache_read_tokens:107872, output_tokens:1200, content:"Updated Quick Start design cleanly." },
  ]);
  acpChild.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", method:"session/update", params:{ sessionId:sid, update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:"Updated Quick Start design cleanly." } } } })}\n`);
  acpChild.stdout.write(`${JSON.stringify({ jsonrpc:"2.0", id:promptId, result:{ stopReason:"end_turn", usage:{ inputTokens:15715, cachedReadTokens:214117, cachedWriteTokens:0, outputTokens:263594, thoughtTokens:4000, totalTokens:493426 } } })}\n`);

  await until(() => !service.runs.size && !service.finishing.size && F.parseLine(service.readDoc(project, created.slug)).status === "done", "Work finished cleanly after retry");
  const settled = Tokens.summary(service.tokensOfDetail(project, F.detailPath(created.slug, "work-1")));
  assert.equal(settled.requests, 3, "settled per-step requests include Step 1, Step 2 (ERROR), and Step 4 (DONE)");
  assert.equal(settled.outputTokens, 250 + 262144 + 1200);
  assert.equal(settled.inputTokens, 10000 + (3640 + 106245) + (2075 + 107872));

  // 4. UI liveFooterText shows quiet duration after >=3m of silence (and stays plain under 3m or while a tool is running)
  const { document, window } = parseHTML('<html><body><div id="view"></div></body></html>');
  const read = name => fs.readFileSync(path.join(__dirname, "../public/lines", name + ".js"), "utf8");
  const c = vm.createContext({
    document, window, console, navigator:{ platform:"Mac" }, location:{ hash:"#p/line/one" },
    ACT:{}, SEND:{}, HOSTED:false, EMBED:null, STATE_COLOR:{}, LINE_STATUS:require("../public/lines/line-status.js"),
    localStorage:{ getItem:() => null }, sessionStorage:{ getItem:() => null, setItem() {}, removeItem() {} },
    addEventListener() {}, requestAnimationFrame:fn => fn(),
    $: (sel, r = document) => r.querySelector(sel), $$: (sel, r = document) => [...r.querySelectorAll(sel)],
    esc:s => String(s ?? ""), ic:() => "", av:() => "", reducedMotion:() => true, toast:() => {}, nowWhen:() => "",
    can:() => true, availableAgents:() => [], agentInfo:id => ({ id, name:id, color:"#333", mono:"Ag" }), openQuestions:() => [], canStop:() => true,
  });
  vm.runInContext(read("state"), c);
  vm.runInContext(read("composer"), c);
  vm.runInContext(read("line"), c);

  const baseAt = 1_700_000_000_000;
  const doneToolRows = [{ kind:"tool", state:"done", verb:"Read", target:"/repo/orchestrator.js" }];
  const retryRows = [...doneToolRows, { kind:"retry", text:"A response attempt was discarded because it exceeded the output token limit. Trying again (2 of 4)." }];
  const runningToolRows = [{ kind:"tool", state:"running", verb:"Ran", summary:"Running tests", target:"npm test" }];

  assert.equal(c.liveFooterText(doneToolRows, { workdir:"/repo" }, { heardAt:baseAt, now:"Thinking" }, { id:"work-1" }, false, baseAt + 2 * 60000), "Thinking…");
  assert.equal(c.liveFooterText(doneToolRows, { workdir:"/repo" }, { heardAt:baseAt, now:"Thinking" }, { id:"work-1" }, false, baseAt + 17 * 60000), "Thinking… · no new output for 17m");
  assert.equal(
    c.liveFooterText(retryRows, { workdir:"/repo" }, { heardAt:baseAt, now:"Thinking" }, { id:"work-1" }, false, baseAt + 17 * 60000),
    "A response attempt was discarded because it exceeded the output token limit. Trying again (2 of 4). · no new output for 17m",
  );
  assert.equal(c.liveFooterText(runningToolRows, { workdir:"/repo" }, { heardAt:baseAt, now:"Running tests" }, { id:"work-1" }, false, baseAt + 17 * 60000), "Ran · npm test");
});
