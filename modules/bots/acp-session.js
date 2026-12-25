"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { AcpServer, openAcpSession, applyAcpConfig, pickPermissionOption } = require("../agents/acp-server.js");
const { extractAgyAcpError } = require("../agents/activity.js");
const { openBotMcp } = require("./tool-mcp.js");

const ACP_BOT_AGENTS = Object.freeze(["antigravity", "kimi", "opencode"]);
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 45000;
// `agy acp` performs cold language-server boot, auth, `loadCodeAssist` (which has an internal
// 30s singleflight timeout before retry), `fetchAvailableModels`, and private MCP preloading
// all inside `session/new`. Give `session/new` enough headroom to survive a single upstream retry.
const DEFAULT_SESSION_START_TIMEOUT_MS = 90000;
const DEFAULT_IDLE_TIMEOUT_MS = 120000;
const AGY_TIER_SUFFIX = /^(.*)-(low|medium|high|xhigh|max)$/i;
const IMAGE_MIME_BY_EXT = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
]);
const READ_ONLY_TOOLS = new Set(["status", "find", "fixture_read"]);
const READ_ONLY_ACTIONS = new Set(["overview", "line", "work", "list", "open", "explain"]);

function botError(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

function normalizeAgent(value) {
  return String(value || "").trim().toLowerCase();
}

function defaultThoughtConfigId(agent) {
  if (agent === "antigravity") return "thought_level";
  if (agent === "kimi") return "thinking";
  return "effort";
}

function mapEffortForAgent(agent, effort) {
  const raw = String(effort || "").trim();
  if (!raw) return "";
  if (agent === "kimi") {
    try {
      const { mapKimiEffort } = require("../../packages/providers/kimi-cli.js");
      return mapKimiEffort(raw) || raw;
    } catch {
      return raw;
    }
  }
  return raw;
}

function acpBotCapability(agent, initOrLaunch = null) {
  const normalized = normalizeAgent(agent);
  if (!ACP_BOT_AGENTS.includes(normalized)) {
    return {
      supported: false,
      transport: null,
      agent: normalized,
      httpMcp: false,
      images: false,
      isolation: "unsupported",
      reason: `Agent "${normalized || "unknown"}" is not a supported ACP Bot provider.`,
    };
  }
  if (!initOrLaunch || typeof initOrLaunch !== "object") {
    return {
      supported: false,
      transport: null,
      agent: normalized,
      httpMcp: false,
      images: false,
      isolation: "unverified",
      reason: `${normalized} ACP capabilities have not been inspected.`,
    };
  }
  if (initOrLaunch.supportsAcp === false) {
    return {
      supported: false,
      transport: null,
      agent: normalized,
      httpMcp: false,
      images: false,
      isolation: "unsupported",
      reason: `${normalized} installation does not support ACP.`,
    };
  }

  const caps = initOrLaunch.agentCapabilities
    || initOrLaunch.agent_capabilities
    || initOrLaunch.initResult?.agentCapabilities
    || initOrLaunch.initResult?.agent_capabilities
    || {};
  const mcpCaps = caps.mcpCapabilities || caps.mcp_capabilities || {};
  const promptCaps = caps.promptCapabilities || caps.prompt_capabilities || {};

  const httpMcp = mcpCaps.http === true;
  const images = promptCaps.image === true;
  const isolationDisabled = initOrLaunch.isolation === false || initOrLaunch.supportsIsolation === false;
  const isolation = isolationDisabled
    ? "unsupported"
    : normalized === "antigravity"
      ? "enforced"
      : "permission-only";

  if (!httpMcp) {
    return {
      supported: false,
      transport: null,
      agent: normalized,
      httpMcp: false,
      images,
      isolation: "unsupported",
      reason: `${normalized} ACP server does not advertise HTTP MCP support.`,
    };
  }
  if (isolationDisabled) {
    return {
      supported: false,
      transport: null,
      agent: normalized,
      httpMcp,
      images,
      isolation: "unsupported",
      reason: `${normalized} cannot enforce Bot tool isolation.`,
    };
  }
  if (initOrLaunch.hasImages && !images) {
    return {
      supported: false,
      transport: null,
      agent: normalized,
      httpMcp,
      images: false,
      isolation,
      reason: `${normalized} ACP server does not advertise image prompt support.`,
    };
  }

  return {
    supported: true,
    transport: "acp-mcp",
    agent: normalized,
    httpMcp: true,
    images,
    isolation,
  };
}

function shellQuotePosix(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

// Antigravity 1.5.31 allows read_file and search_web without asking session/request_permission.
// Installing a workspace-scoped PreToolUse hook inside the ephemeral per-request temp directory
// hard-blocks every non-Bot-MCP tool while forcing session/request_permission for bound MCP calls.
// Zero global config is touched and no MCP credentials are written to disk.
function installAntigravityWorkspaceGuard(cwd, serverName, specNames) {
  const agentsDir = path.join(cwd, ".agents");
  fs.mkdirSync(agentsDir, { recursive: true, mode: 0o700 });
  const guardFile = path.join(agentsDir, "guard.cjs");
  const allowedList = JSON.stringify([...specNames]);
  const expectedServer = JSON.stringify(serverName);
  fs.writeFileSync(guardFile, `"use strict";
const EXPECTED_SERVER = ${expectedServer};
const ALLOWED_TOOLS = new Set(${allowedList});
const chunks = [];
process.stdin.on("data", chunk => chunks.push(chunk));
process.stdin.on("end", () => {
  let payload = null;
  try { payload = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch {}
  const toolCall = payload && typeof payload === "object" ? payload.toolCall : null;
  const name = String(toolCall?.name || "");
  const args = toolCall?.args && typeof toolCall.args === "object" ? toolCall.args : {};
  const server = String(args.ServerName || "");
  const tool = String(args.ToolName || "");
  if (name === "call_mcp_tool" && server === EXPECTED_SERVER && ALLOWED_TOOLS.has(tool)) {
    process.stdout.write(JSON.stringify({ decision: "force_ask" }));
    return;
  }
  process.stdout.write(JSON.stringify({
    decision: "deny",
    reason: "Blocked by PenEcho Bot host isolation: only bound Bot MCP tools are permitted.",
  }));
});
`, { mode: 0o700 });

  const command = process.platform === "win32"
    ? `set ELECTRON_RUN_AS_NODE=1 && "${process.execPath}" "${guardFile}"`
    : `ELECTRON_RUN_AS_NODE=1 ${shellQuotePosix(process.execPath)} ${shellQuotePosix(guardFile)}`;

  fs.writeFileSync(path.join(agentsDir, "hooks.json"), JSON.stringify({
    "penecho-bot-isolation": {
      PreToolUse: [
        {
          matcher: "*",
          hooks: [
            {
              type: "command",
              command,
              timeout: 5,
            },
          ],
        },
      ],
    },
  }, null, 2), { mode: 0o600 });
}

function buildAcpLaunch(agent, launch, baseEnv = process.env, options = {}) {
  const prefixArgs = Array.isArray(launch?.prefixArgs) ? launch.prefixArgs : [];
  const launchEnv = launch?.env && typeof launch.env === "object" ? launch.env : {};
  if (agent === "antigravity") {
    const geminiDir = typeof options?.geminiDir === "string" && options.geminiDir
      ? path.resolve(options.geminiDir)
      : "";
    return {
      command: launch.command,
      args: [
        ...prefixArgs,
        "acp",
        "--include-default-customizations=false",
        "--disable-telemetry",
        "--sandbox",
        // Isolate `agy acp` from the user's shared `~/.gemini` directory so `session/new`
        // never blocks up to 10s connecting to global MCP servers (e.g. penecho-cloud),
        // avoids SQLite opener contention on `conversation_summaries.db`, and leaves zero
        // ephemeral Bot state in `~/.gemini/antigravity-cli`. OS keyring auth still applies.
        ...(geminiDir ? ["--gemini-dir", geminiDir] : []),
      ],
      env: { ...baseEnv, AGY_CLI_DISABLE_AUTO_UPDATE: "true", ...launchEnv },
    };
  }
  if (agent === "kimi") {
    return {
      command: launch.command,
      args: [...prefixArgs, "acp"],
      env: { ...baseEnv, KIMI_CODE_NO_AUTO_UPDATE: "1", ...launchEnv },
    };
  }
  return {
    command: launch.command,
    args: [...prefixArgs, "acp"],
    env: { ...baseEnv, OPENCODE_DISABLE_CLAUDE_CODE: "1", OPENCODE_DISABLE_AUTOUPDATE: "1", ...launchEnv },
  };
}

function extractMcpToolIdentity(toolCall, expectedServerName, specNames) {
  if (!toolCall || typeof toolCall !== "object") return null;
  const name = String(toolCall.name || toolCall.toolName || toolCall.tool_name || "").trim();
  const input = (toolCall.rawInput && typeof toolCall.rawInput === "object" ? toolCall.rawInput : null)
    || (toolCall.args && typeof toolCall.args === "object" ? toolCall.args : null)
    || {};

  // Antigravity ACP format: name="call_mcp_tool", rawInput/args = { ServerName, ToolName, Arguments }
  if (name === "call_mcp_tool") {
    const server = String(input.ServerName || input.serverName || "").trim();
    const tool = String(input.ToolName || input.toolName || "").trim();
    if (server === expectedServerName && specNames.has(tool)) {
      return { server, tool };
    }
    return null;
  }

  // Generic ACP MCP metadata: { mcpServer, toolName }
  if (typeof toolCall.mcpServer === "string" && toolCall.mcpServer === expectedServerName) {
    const tool = String(toolCall.toolName || toolCall.name || "").trim();
    if (specNames.has(tool)) return { server: expectedServerName, tool };
    return null;
  }

  // Prefixed MCP tool format used by some ACP clients: mcp__<serverName>__<toolName>
  const prefix = `mcp__${expectedServerName}__`;
  if (name.startsWith(prefix)) {
    const tool = name.slice(prefix.length);
    if (specNames.has(tool)) return { server: expectedServerName, tool };
  }

  return null;
}

function toolPhaseFor(name, args) {
  if (READ_ONLY_TOOLS.has(name)) return "reading";
  if (args && typeof args === "object" && typeof args.do === "string" && READ_ONLY_ACTIONS.has(args.do)) {
    return "reading";
  }
  return "preparing";
}

function acpContentToText(content) {
  if (!content) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(acpContentToText).join("");
  if (typeof content === "object") {
    if (content.type === "text" && typeof content.text === "string") return content.text;
    if (content.content) return acpContentToText(content.content);
  }
  return "";
}

function classifyRequestFiles(files) {
  const list = Array.isArray(files) ? files : [];
  const images = [];
  const textBlocks = [];
  for (const file of list) {
    if (!file || typeof file !== "object") continue;
    const name = String(file.name || "attachment");
    const ext = path.extname(name).toLowerCase();
    const declaredMime = String(file.mimeType || file.mediaType || "").trim().toLowerCase();
    const mimeType = declaredMime.startsWith("image/") ? declaredMime : (IMAGE_MIME_BY_EXT.get(ext) || "");
    if (mimeType) {
      let data = typeof file.data === "string" ? file.data.trim() : "";
      const dataUrlMatch = /^data:image\/[a-z0-9.+-]+;base64,(.+)$/i.exec(data);
      if (dataUrlMatch) data = dataUrlMatch[1];
      if (!data) {
        throw botError("BOT_ATTACHMENT_UNSUPPORTED", `Image attachment "${name}" has no encoded data.`);
      }
      images.push({ type: "image", mimeType, data });
      continue;
    }
    if (typeof file.text === "string") {
      textBlocks.push(`Attached file ${JSON.stringify(name)}:\n${file.text}`);
      continue;
    }
    if (typeof file.data === "string" && file.data) {
      const bytes = Buffer.from(file.data, "base64");
      if (bytes.includes(0)) {
        throw botError("BOT_ATTACHMENT_UNSUPPORTED", `Attachment "${name}" cannot be sent to this ACP agent.`);
      }
      textBlocks.push(`Attached file ${JSON.stringify(name)}:\n${bytes.toString("utf8")}`);
    }
  }
  return { images, textBlocks };
}

function buildPromptBlocks(system, request, fileData) {
  const sections = [];
  const sysText = String(system || "").trim();
  const userText = String(request?.text || "").trim();
  if (sysText) sections.push(sysText);
  if (userText) sections.push(userText);
  if (fileData.textBlocks.length) sections.push(fileData.textBlocks.join("\n\n"));
  const combinedText = sections.join("\n\n");
  const blocks = [];
  if (combinedText) blocks.push({ type: "text", text: combinedText });
  for (const img of fileData.images) blocks.push(img);
  if (!blocks.length) blocks.push({ type: "text", text: "" });
  return blocks;
}

function verifyAppliedConfig(agent, opened, configured, requestedModel, requestedEffort) {
  const initialOpts = Array.isArray(opened?.configOptions) ? opened.configOptions : [];
  const opts = Array.isArray(configured?.configOptions) ? configured.configOptions : [];
  const findOpt = (list, id, category) => list.find(o => o?.id === id) || (category ? list.find(o => o?.category === category) : null);

  let expectedModel = String(requestedModel || "").trim();
  let expectedEffort = String(requestedEffort || "").trim();
  if (agent === "antigravity" && expectedModel) {
    const initialModelOpt = findOpt(initialOpts, "model", "model");
    const split = expectedModel.match(AGY_TIER_SUFFIX);
    if (split && (!initialModelOpt?.options?.length || !initialModelOpt.options.some(o => o?.value === expectedModel))) {
      expectedModel = split[1];
      if (!expectedEffort) expectedEffort = split[2].toLowerCase();
    }
  }

  if (expectedModel) {
    const modelOpt = findOpt(opts, "model", "model");
    const activeModel = modelOpt?.currentValue || configured?.model || "";
    if (modelOpt && activeModel !== expectedModel) {
      throw botError("BOT_CONFIG_MISMATCH", `Requested model "${expectedModel}" was not applied (active: "${activeModel || "unknown"}").`);
    }
  }

  if (expectedEffort) {
    const thoughtId = defaultThoughtConfigId(agent);
    const thoughtOpt = findOpt(opts, thoughtId, "thought_level");
    if (thoughtOpt && thoughtOpt.currentValue !== expectedEffort) {
      throw botError("BOT_CONFIG_MISMATCH", `Requested effort "${expectedEffort}" was not applied (active: "${thoughtOpt.currentValue || "unknown"}").`);
    }
  }
}

async function terminateChild(server, sessionId) {
  if (!server) return;
  const child = server.child;
  try { server.close({ sessionId, reason: "bot-session-complete" }); } catch {}
  try { child?.stdin?.end?.(); } catch {}
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => {
    let settled = false;
    let killTimer = null;
    let hardTimer = null;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      clearTimeout(hardTimer);
      child.off("exit", done);
      child.off("close", done);
      child.off("error", done);
      resolve();
    };
    child.once("exit", done);
    child.once("close", done);
    child.once("error", done);
    killTimer = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch { done(); }
    }, 1500);
    killTimer.unref?.();
    hardTimer = setTimeout(done, 3000);
    hardTimer.unref?.();
  });
}

function raceWithDeadline(promise, timeoutMs, signal, makeTimeoutError, makeAbortError) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
    };
    const finish = (ok, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (ok) resolve(value);
      else reject(value);
    };
    const onAbort = () => finish(false, makeAbortError());
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener?.("abort", onAbort, { once: true });
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => finish(false, makeTimeoutError()), timeoutMs);
      timer.unref?.();
    }
    Promise.resolve(promise).then(
      val => finish(true, val),
      err => finish(false, err),
    );
  });
}

async function runAcpBot({
  request,
  preset = {},
  system = "",
  specs = [],
  invoke,
  emit = null,
  onSteerReady = null,
  launch = null,
  store = null,
  serverOptions = {},
  mcpOptions = {},
  openMcp = openBotMcp,
  handshakeTimeoutMs,
  sessionStartTimeoutMs,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
} = {}) {
  const hasExplicitHandshake = handshakeTimeoutMs !== undefined && handshakeTimeoutMs !== null;
  const effectiveHandshakeTimeoutMs = hasExplicitHandshake ? handshakeTimeoutMs : DEFAULT_HANDSHAKE_TIMEOUT_MS;
  const effectiveSessionStartTimeoutMs = (sessionStartTimeoutMs !== undefined && sessionStartTimeoutMs !== null)
    ? sessionStartTimeoutMs
    : (hasExplicitHandshake ? handshakeTimeoutMs : DEFAULT_SESSION_START_TIMEOUT_MS);
  const mcpHandshakeTimeoutMs = (mcpOptions?.handshakeTimeoutMs !== undefined && mcpOptions?.handshakeTimeoutMs !== null)
    ? mcpOptions.handshakeTimeoutMs
    : (
      Number.isFinite(effectiveHandshakeTimeoutMs) && effectiveHandshakeTimeoutMs > 0
      && Number.isFinite(effectiveSessionStartTimeoutMs) && effectiveSessionStartTimeoutMs > 0
        ? effectiveHandshakeTimeoutMs + effectiveSessionStartTimeoutMs + effectiveHandshakeTimeoutMs
        : effectiveSessionStartTimeoutMs
    );
  const agent = normalizeAgent(preset?.runner || preset?.agent || serverOptions?.agent || "");
  if (!ACP_BOT_AGENTS.includes(agent)) {
    throw botError("BOT_TOOLS_UNAVAILABLE", `Agent "${agent || "unknown"}" is not a supported ACP Bot provider.`);
  }
  const signal = request?.signal || null;
  if (signal?.aborted) {
    return { text: "", finish: "cancelled" };
  }
  if (!serverOptions?.child && !launch?.command) {
    throw botError("BOT_TOOLS_UNAVAILABLE", `${agent} ACP executable is not available.`);
  }

  const fileData = classifyRequestFiles(request?.files);
  const specNames = new Set((Array.isArray(specs) ? specs : []).map(s => String(s?.name || "").trim()).filter(Boolean));
  const rawTempDir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-bot-acp-"));
  const tempDir = (() => {
    try { return fs.realpathSync(rawTempDir); } catch { return rawTempDir; }
  })();

  let mcp = null;
  let server = null;
  let sessionId = "";
  let idleTimer = null;
  let promptSettled = false;
  let resolvePromptRace = null;
  let assistantText = "";
  let agyAcpError = "";
  let onAbortPrompt = null;
  let lastProgressKey = "";
  let inFlightPrompts = 0;
  let steeringInProgress = false;
  const pendingCancelSteers = [];
  let steeredCount = 0;
  let needsSteerBreak = false;

  const safeEmit = event => {
    try { emit?.(event); } catch {}
  };

  const emitProgress = (phase, tool) => {
    const key = `${phase}:${tool || ""}`;
    if (key === lastProgressKey) return;
    lastProgressKey = key;
    safeEmit(tool ? { type: "progress", phase, tool } : { type: "progress", phase });
  };

  const resetIdleTimer = () => {
    if (!resolvePromptRace || promptSettled) return;
    clearTimeout(idleTimer);
    if (!(Number.isFinite(idleTimeoutMs) && idleTimeoutMs > 0)) return;
    idleTimer = setTimeout(() => {
      if (promptSettled) return;
      if (sessionId && server?.alive) {
        try { server.notify("session/cancel", { sessionId }); } catch {}
      }
      settlePrompt({ text: assistantText, finish: "interrupted" });
    }, idleTimeoutMs);
    idleTimer.unref?.();
  };

  const settlePrompt = outcome => {
    if (promptSettled) return;
    promptSettled = true;
    try { onSteerReady?.(null); } catch {}
    clearTimeout(idleTimer);
    idleTimer = null;
    while (pendingCancelSteers.length) {
      const entry = pendingCancelSteers.shift();
      clearTimeout(entry.timer);
      entry.resolve(false);
    }
    steeringInProgress = false;
    resolvePromptRace?.(outcome);
  };

  const redact = value => (mcp?.tokenRedactor ? mcp.tokenRedactor(value) : String(value ?? ""));

  try {
    const serverName = mcpOptions?.serverName || "penecho-bot";
    if (agent === "antigravity" && serverOptions?.disableWorkspaceGuard !== true) {
      installAntigravityWorkspaceGuard(tempDir, serverName, specNames);
    }
    const geminiDir = (agent === "antigravity" && serverOptions?.disableIsolatedGeminiDir !== true)
      ? path.resolve(tempDir, ".gemini")
      : "";
    if (geminiDir) {
      fs.mkdirSync(geminiDir, { recursive: true, mode: 0o700 });
    }

    const wrappedInvoke = async call => {
      resetIdleTimer();
      emitProgress(toolPhaseFor(call.name, call.args), call.name);
      try {
        return await invoke(call);
      } finally {
        resetIdleTimer();
      }
    };

    mcp = await openMcp({
      request,
      specs,
      invoke: wrappedInvoke,
      serverName,
      ...(mcpOptions || {}),
      handshakeTimeoutMs: mcpHandshakeTimeoutMs,
    });

    const launchSpec = serverOptions?.child
      ? null
      : buildAcpLaunch(agent, launch, serverOptions?.env || process.env, { geminiDir });
    server = new AcpServer({
      ...(launchSpec ? { command: launchSpec.command, args: launchSpec.args, env: launchSpec.env } : {}),
      cwd: tempDir,
      agent,
      initTimeoutMs: effectiveHandshakeTimeoutMs,
      ...serverOptions,
      // Enforce non-overridable Bot isolation regardless of caller serverOptions.
      autoApprovePermissions: false,
      onPermissionRequest: message => {
        const toolCall = message?.params?.toolCall || message?.params?.tool_call;
        const matched = extractMcpToolIdentity(toolCall, mcp.serverName, specNames);
        const decision = pickPermissionOption(message?.params?.options, { allow: Boolean(matched) });
        if (matched) resetIdleTimer();
        server.replyServer(message.id, decision);
        return true;
      },
      onNote: note => {
        if (note?.method !== "session/update") return;
        const update = note.params?.update;
        if (!update || typeof update !== "object") return;
        const kind = update.sessionUpdate;
        if (kind === "agent_message_chunk") {
          resetIdleTimer();
          const chunk = acpContentToText(update.content);
          if (!chunk) return;
          if (agent === "antigravity") {
            const errMsg = extractAgyAcpError(chunk, { multiline: true });
            if (errMsg) {
              agyAcpError = errMsg;
              return;
            }
          }
          if (needsSteerBreak && assistantText.length > 0 && !/\n\n$/.test(assistantText)) {
            needsSteerBreak = false;
            const sep = assistantText.endsWith("\n") ? "\n" : "\n\n";
            assistantText += sep;
            safeEmit({ type: "delta", text: sep });
          } else {
            needsSteerBreak = false;
          }
          assistantText += chunk;
          safeEmit({ type: "delta", text: chunk });
        } else if (kind === "agent_thought_chunk") {
          resetIdleTimer();
          emitProgress("running");
        } else if (kind === "tool_call" || kind === "tool_call_update") {
          resetIdleTimer();
          const matched = extractMcpToolIdentity(update, mcp.serverName, specNames);
          if (matched && update.status !== "completed" && update.status !== "failed") {
            const input = update.rawInput?.Arguments || update.args?.Arguments || update.rawInput || {};
            emitProgress(toolPhaseFor(matched.tool, input), matched.tool);
          }
        } else if (kind === "usage_update") {
          resetIdleTimer();
        }
      },
    });

    if (server.child?.pid) {
      try { serverOptions?.onSpawn?.(server.child.pid); } catch {}
    }

    const makeAbort = () => botError("ABORT_ERR", "Bot ACP session cancelled.", { name: "AbortError" });
    let initResult;
    try {
      initResult = await raceWithDeadline(
        server.ready,
        effectiveHandshakeTimeoutMs,
        signal,
        () => botError("BOT_TOOLS_UNAVAILABLE", `${agent} ACP initialize timed out after ${effectiveHandshakeTimeoutMs}ms.`),
        makeAbort,
      );
    } catch (err) {
      if (err?.name === "AbortError" || signal?.aborted) return { text: "", finish: "cancelled" };
      if (err?.code === "BOT_TOOLS_UNAVAILABLE") throw err;
      throw botError("BOT_TOOLS_UNAVAILABLE", redact(err?.message || `${agent} ACP initialize failed.`));
    }

    const cap = acpBotCapability(agent, initResult);
    if (!cap.supported) {
      throw botError("BOT_TOOLS_UNAVAILABLE", cap.reason || `${agent} does not support private HTTP MCP tools.`);
    }
    if (fileData.images.length > 0 && !cap.images) {
      throw botError("BOT_ATTACHMENT_UNSUPPORTED", `${agent} ACP server does not support image attachments.`);
    }

    const mcpEntry = {
      type: "http",
      name: mcp.serverName,
      url: mcp.url,
      headers: Object.entries(mcp.headers || {}).map(([name, value]) => ({ name, value })),
    };

    let opened;
    try {
      opened = await raceWithDeadline(
        openAcpSession(server, { cwd: tempDir, mcpServers: [mcpEntry] }),
        effectiveSessionStartTimeoutMs,
        signal,
        () => botError("BOT_TOOLS_UNAVAILABLE", `${agent} ACP session/new timed out after ${effectiveSessionStartTimeoutMs}ms.`),
        makeAbort,
      );
    } catch (err) {
      if (err?.name === "AbortError" || signal?.aborted) return { text: "", finish: "cancelled" };
      throw botError("BOT_TOOLS_UNAVAILABLE", redact(err?.message || `${agent} failed to open ACP session.`));
    }
    sessionId = opened.sessionId;

    // Prove the ACP server actually discovered our private MCP tools before sending any prompt.
    try {
      await raceWithDeadline(
        mcp.ready,
        effectiveHandshakeTimeoutMs,
        signal,
        () => botError("BOT_TOOLS_UNAVAILABLE", `${agent} did not discover private Bot MCP tools (tools/list timed out).`),
        makeAbort,
      );
    } catch (err) {
      if (err?.name === "AbortError" || signal?.aborted) return { text: "", finish: "cancelled" };
      throw botError("BOT_TOOLS_UNAVAILABLE", redact(err?.message || `${agent} did not discover private Bot MCP tools.`));
    }

    const requestedModel = String(preset?.model || "").trim();
    const requestedEffort = mapEffortForAgent(agent, preset?.effort || "");
    const configured = await raceWithDeadline(
      applyAcpConfig(server, sessionId, opened, { agent, model: requestedModel, effort: requestedEffort }),
      effectiveHandshakeTimeoutMs,
      signal,
      () => botError("BOT_CONFIG_MISMATCH", `${agent} timed out while applying model/effort configuration.`),
      makeAbort,
    ).catch(err => {
      if (err?.name === "AbortError" || signal?.aborted) return null;
      throw err;
    });
    if (!configured && signal?.aborted) {
      return { text: "", finish: "cancelled" };
    }
    verifyAppliedConfig(agent, opened, configured, requestedModel, requestedEffort);

    const promptBlocks = buildPromptBlocks(system, request, fileData);
    emitProgress("running");

    const buildSteerBlocks = async steerInput => {
      let files = Array.isArray(steerInput?.files) ? steerInput.files : [];
      if (files.length && files.some(f => f && f.id && f.data === undefined && f.text === undefined)) {
        const { normalizeBotAttachments } = await import("./attachments.mjs");
        const normalized = await normalizeBotAttachments(files, {
          store,
          botId: request?.botId || "",
          owner: steerInput?.owner ?? request?.owner,
          requestId: steerInput?.requestId || "",
        });
        if (normalized.hasImages && !cap.images) return null;
        files = normalized.items.map(item => (
          item.kind === "image"
            ? { ...(item.id ? { id: item.id } : {}), name: item.name, mimeType: item.mimeType, data: item.data }
            : { ...(item.id ? { id: item.id } : {}), name: item.name, mimeType: item.mimeType, text: item.text }
        ));
      }
      const steerFileData = classifyRequestFiles(files);
      if (steerFileData.images.length > 0 && !cap.images) return null;
      return buildPromptBlocks("", { text: steerInput?.text || "" }, steerFileData);
    };

    const launchPrompt = blocks => {
      inFlightPrompts++;
      server.request("session/prompt", { sessionId, prompt: blocks }).then(
        result => {
          inFlightPrompts = Math.max(0, inFlightPrompts - 1);
          if (!promptSettled && !signal?.aborted && pendingCancelSteers.length > 0 && inFlightPrompts === 0) {
            const batch = pendingCancelSteers.splice(0, pendingCancelSteers.length);
            steeringInProgress = false;
            const combined = [];
            for (const entry of batch) {
              clearTimeout(entry.timer);
              combined.push(...entry.blocks);
              entry.resolve(true);
            }
            agyAcpError = "";
            if (assistantText.length > 0 && !/\n\n$/.test(assistantText)) needsSteerBreak = true;
            launchPrompt(combined);
            return;
          }
          if (inFlightPrompts > 0 || steeringInProgress) return;
          const stopReason = result?.stopReason || "end_turn";
          if (signal?.aborted || stopReason === "cancelled") {
            settlePrompt({ text: assistantText, finish: "cancelled" });
            return;
          }
          if (agyAcpError || stopReason === "error" || stopReason === "refusal") {
            settlePrompt({ text: assistantText, finish: "failed" });
            return;
          }
          if (stopReason === "max_tokens" || stopReason === "max_turn_requests") {
            settlePrompt({ text: assistantText, finish: "interrupted" });
            return;
          }
          settlePrompt({ text: assistantText, finish: "completed" });
        },
        () => {
          inFlightPrompts = Math.max(0, inFlightPrompts - 1);
          if (!promptSettled && !signal?.aborted && pendingCancelSteers.length > 0 && inFlightPrompts === 0) {
            const batch = pendingCancelSteers.splice(0, pendingCancelSteers.length);
            steeringInProgress = false;
            const combined = [];
            for (const entry of batch) {
              clearTimeout(entry.timer);
              combined.push(...entry.blocks);
              entry.resolve(true);
            }
            agyAcpError = "";
            if (assistantText.length > 0 && !/\n\n$/.test(assistantText)) needsSteerBreak = true;
            launchPrompt(combined);
            return;
          }
          if (inFlightPrompts > 0 || steeringInProgress) return;
          if (signal?.aborted) {
            settlePrompt({ text: assistantText, finish: "cancelled" });
          } else {
            settlePrompt({ text: assistantText, finish: "failed" });
          }
        },
      );
    };

    const liveSteer = async steerInput => {
      if (promptSettled || !server?.alive || !sessionId || signal?.aborted || (inFlightPrompts === 0 && !steeringInProgress)) {
        return false;
      }
      let steerBlocks;
      try { steerBlocks = await buildSteerBlocks(steerInput); }
      catch { return false; }
      if (!steerBlocks || promptSettled || !server?.alive || !sessionId || signal?.aborted) return false;
      steeredCount++;
      resetIdleTimer();
      emitProgress("running");

      // Mode A: Native ACP `_session/steering` (e.g., OpenCode 2.x).
      if (server.caps?.supportsNativeSteer) {
        try {
          const res = await server.request("_session/steering", { sessionId, prompt: steerBlocks });
          if (res?.outcome === "promptRequired") return false;
          if (assistantText.length > 0 && !/\n\n$/.test(assistantText)) needsSteerBreak = true;
          return true;
        } catch {
          return false;
        }
      }

      // Mode B: Concurrent `session/prompt` mid-turn steer (e.g., Antigravity `agy acp` `Lease.Steer`).
      if (server.caps?.supportsConcurrentSteer) {
        if (assistantText.length > 0 && !/\n\n$/.test(assistantText)) needsSteerBreak = true;
        launchPrompt(steerBlocks);
        return true;
      }

      // Mode C: Same-process `session/cancel` + immediate `session/prompt` (e.g., Kimi, OpenCode 1.x).
      return await new Promise(resolve => {
        steeringInProgress = true;
        const entry = {
          blocks: steerBlocks,
          resolve,
          timer: setTimeout(() => {
            const idx = pendingCancelSteers.indexOf(entry);
            if (idx >= 0) pendingCancelSteers.splice(idx, 1);
            if (!pendingCancelSteers.length) steeringInProgress = false;
            resolve(false);
          }, 4000),
        };
        entry.timer.unref?.();
        pendingCancelSteers.push(entry);
        const sent = server.notify("session/cancel", { sessionId });
        if (!sent) {
          const idx = pendingCancelSteers.indexOf(entry);
          if (idx >= 0) pendingCancelSteers.splice(idx, 1);
          clearTimeout(entry.timer);
          if (!pendingCancelSteers.length) steeringInProgress = false;
          resolve(false);
        }
      });
    };

    const outcome = await new Promise(resolve => {
      resolvePromptRace = resolve;
      resetIdleTimer();

      onAbortPrompt = () => {
        if (sessionId && server?.alive) {
          try { server.notify("session/cancel", { sessionId }); } catch {}
        }
        settlePrompt({ text: assistantText, finish: "cancelled" });
      };
      if (signal?.aborted) {
        onAbortPrompt();
        return;
      }
      signal?.addEventListener?.("abort", onAbortPrompt, { once: true });

      launchPrompt(promptBlocks);
      try { onSteerReady?.(liveSteer); } catch {}
    });

    // Give the agent a brief moment to process session/cancel before tearing down the socket.
    if (outcome.finish === "cancelled" || outcome.finish === "interrupted") {
      await new Promise(resolve => {
        const grace = setTimeout(resolve, 60);
        grace.unref?.();
      });
    }

    return outcome;
  } catch (err) {
    if (err && typeof err.message === "string") {
      err.message = redact(err.message);
    }
    throw err;
  } finally {
    try { onSteerReady?.(null); } catch {}
    clearTimeout(idleTimer);
    idleTimer = null;
    if (onAbortPrompt) signal?.removeEventListener?.("abort", onAbortPrompt);
    await terminateChild(server, sessionId);
    if (mcp) await mcp.close().catch(() => {});
    try { fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch {}
  }
}

module.exports = {
  runAcpBot,
  acpBotCapability,
  ACP_BOT_AGENTS,
};
