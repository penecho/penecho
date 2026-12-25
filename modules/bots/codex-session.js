"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { CodexServer } = require("../agents/codex-server.js");
const { spawnSync: launchSync } = require("../agents/agent-process.js");
const { prepareCodexEnv, prepareIsolatedRuntime } = require("../../packages/providers/codex-cli.js");
const { prepareAgentEnv } = require("../../packages/providers/agent-env.js");

const CODEX_DISABLED_FEATURES = Object.freeze([
  "apps", "auth_elicitation", "browser_use", "browser_use_external", "browser_use_full_cdp_access",
  "code_mode", "computer_use", "goals", "hooks", "image_generation", "in_app_browser",
  "memories", "multi_agent", "multi_agent_v2", "network_proxy", "plugins", "plugin_sharing",
  "recommended_plugins", "remote_plugin", "skill_search", "request_permissions_tool",
  "shell_snapshot", "shell_tool", "skill_mcp_dependency_install", "tool_call_mcp_elicitation",
  "tool_suggest", "unified_exec", "workspace_dependencies", "view_image",
]);

const CODEX_STRICT_CONFIG = Object.freeze([
  'approval_policy="never"',
  'web_search="disabled"',
  "mcp_servers={}",
  "project_doc_max_bytes=0",
  "project_root_markers=[]",
  "include_environment_context=false",
  "include_apps_instructions=false",
  "include_collaboration_mode_instructions=false",
  "skills.include_instructions=false",
  "skills.bundled.enabled=false",
  "orchestrator.skills.enabled=false",
  "orchestrator.mcp.enabled=false",
  "memories.generate_memories=false",
  "memories.use_memories=false",
  "memories.dedicated_tools=false",
  "notify=[]",
  "check_for_update_on_startup=false",
  "analytics.enabled=false",
  "feedback.enabled=false",
  'history.persistence="none"',
]);

const DEFAULT_HANDSHAKE_TIMEOUT_MS = 45000;
const DEFAULT_IDLE_TIMEOUT_MS = 120000;
const DEFAULT_RESULT_LIMIT = 32000;
const READ_ONLY_TOOLS = new Set(["status", "find", "fixture_read"]);
const READ_ONLY_ACTIONS = new Set(["overview", "line", "work", "list", "open", "explain"]);

const QUOTA_RE = /\b(?:429|402|insufficient_quota|rate[_ -]?limit|quota|billing|payment required|usage limit|resource_exhausted|out of credits)\b/i;
const CONTEXT_RE = /\b(?:context_length_exceeded|maximum context length|context window|context limit|prompt is too long|too many tokens|input exceeds.*token|token limit)\b/i;

const probeCache = new Map();

function botError(code, message, status = 409) {
  return Object.assign(new Error(message), { code, status });
}

function classifyCodexError(message) {
  const text = String(message || "");
  if (!text) return null;
  if (QUOTA_RE.test(text)) return botError("BOT_QUOTA", text, 429);
  if (CONTEXT_RE.test(text)) return botError("BOT_CONTEXT_LIMIT", text, 413);
  return null;
}

function clipText(text, maxChars = DEFAULT_RESULT_LIMIT) {
  const s = String(text ?? "");
  if (s.length <= maxChars) return s;
  const reserve = 72;
  if (maxChars <= reserve + 40) return s.slice(0, Math.max(0, maxChars - 1)) + "…";
  const budget = maxChars - reserve;
  const head = Math.ceil(budget * 0.72);
  const tail = budget - head;
  const omitted = s.length - head - tail;
  return (s.slice(0, head) + ` ...[truncated ${omitted} chars of tool result]... ` + (tail > 0 ? s.slice(-tail) : "")).slice(0, maxChars);
}

function toolPhaseFor(name, args) {
  if (READ_ONLY_TOOLS.has(name)) return "reading";
  if (args && typeof args === "object" && typeof args.do === "string" && READ_ONLY_ACTIONS.has(args.do)) {
    return "reading";
  }
  return "preparing";
}

function binaryCacheKey(launch) {
  const parts = [launch.command, ...(launch.prefixArgs || [])];
  const stats = parts.map(file => {
    try {
      const s = fs.statSync(file);
      return `${s.mtimeMs}:${s.size}`;
    } catch {
      return "";
    }
  });
  return [...parts, ...stats].join("\0");
}

function probeCodexHelp(launch, options = {}) {
  if (typeof options.helpText === "string") return options.helpText;
  if (typeof options.probe === "function") {
    return String(options.probe(launch, ["app-server", "--help"]) || "");
  }
  const key = `codex\0${binaryCacheKey(launch)}`;
  if (probeCache.has(key)) return probeCache.get(key);
  const env = prepareAgentEnv(options.env || process.env, launch.env, { platform: process.platform });
  let text = "";
  try {
    const res = launchSync(launch.command, [...(launch.prefixArgs || []), "app-server", "--help"], {
      encoding: "utf8",
      timeout: 8000,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    text = `${res.stdout || ""}\n${res.stderr || ""}`;
  } catch {
    text = "";
  }
  probeCache.set(key, text);
  return text;
}

function codexBotCapability(_preset = {}, launch = null, options = {}) {
  if (!launch || launch.app || !launch.command) {
    return {
      supported: false,
      transport: null,
      images: false,
      isolation: "unsupported",
      reason: "Codex CLI executable is not available on this computer.",
    };
  }
  const help = probeCodexHelp(launch, options);
  const missing = [];
  if (!/--stdio\b/.test(help)) missing.push("--stdio");
  if (!/--strict-config\b/.test(help)) missing.push("--strict-config");
  if (!/--disable\b/.test(help)) missing.push("--disable");
  if (!/(?:-c|--config)\b/.test(help)) missing.push("-c/--config");

  if (missing.length) {
    return {
      supported: false,
      transport: null,
      images: false,
      isolation: "unsupported",
      reason: `Installed Codex CLI lacks required app-server isolation flags (${missing.join(", ")}). Update Codex CLI to use Bot tools.`,
    };
  }

  return {
    supported: true,
    transport: "codex-dynamic",
    images: true,
    isolation: "enforced",
  };
}

function buildCodexBotArgs(launch = {}) {
  const args = [
    ...(Array.isArray(launch.prefixArgs) ? launch.prefixArgs : []),
    "app-server",
    "--stdio",
    "--strict-config",
  ];
  for (const feature of CODEX_DISABLED_FEATURES) args.push("--disable", feature);
  for (const config of CODEX_STRICT_CONFIG) args.push("-c", config);
  return args;
}

function agentMessageText(item) {
  if (!item || typeof item !== "object") return "";
  const type = String(item.type || "").toLowerCase();
  if (!["agentmessage", "agent_message", "assistantmessage", "assistant_message", "message"].includes(type)) return "";
  if (typeof item.text === "string") return item.text;
  if (typeof item.content === "string") return item.content;
  if (!Array.isArray(item.content)) return "";
  return item.content
    .map(part => (typeof part === "string" ? part : part?.text || part?.outputText || part?.output_text || ""))
    .join("");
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

async function terminateCodexServer(server) {
  if (!server) return;
  const child = server.child;
  try { server.close({ reason: "bot-session-complete" }); } catch {}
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
      child.off?.("exit", done);
      child.off?.("close", done);
      child.off?.("error", done);
      resolve();
    };
    child.once?.("exit", done);
    child.once?.("close", done);
    child.once?.("error", done);
    killTimer = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch { done(); }
    }, 1500);
    killTimer.unref?.();
    hardTimer = setTimeout(done, 3000);
    hardTimer.unref?.();
  });
}

async function runCodexBot({
  request,
  preset = {},
  system = "",
  specs = [],
  invoke,
  emit = null,
  onSteerReady = null,
  launch = null,
  env = process.env,
  spawnFn = spawn,
  prepareRuntime = prepareIsolatedRuntime,
  child = null,
  store = null,
  handshakeTimeoutMs = DEFAULT_HANDSHAKE_TIMEOUT_MS,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  resultLimit = DEFAULT_RESULT_LIMIT,
} = {}) {
  const signal = request?.signal || null;
  if (signal?.aborted) {
    return { text: "", finish: "cancelled" };
  }
  if (!child && (!launch || launch.app || !launch.command)) {
    throw botError("BOT_TOOLS_UNAVAILABLE", "Codex CLI executable is not available.", 409);
  }

  const { normalizeBotAttachments } = await import("./attachments.mjs");
  const normalizedFiles = Array.isArray(request?.files) && request.files.length
    ? await normalizeBotAttachments(request.files, {
        store,
        botId: request?.botId || "",
        owner: request?.owner,
        requestId: request?.requestId || "",
        allowedRequestIds: request?.allowedRequestIds || null,
      })
    : { items: [], images: [], textBlocks: [], hasImages: false };

  const specList = Array.isArray(specs) ? specs : [];
  const specMap = new Map(specList.map(s => [String(s?.name || "").trim(), s]).filter(([k]) => Boolean(k)));
  const dynamicTools = specList.map(s => ({
    name: String(s.name),
    description: String(s.description || ""),
    inputSchema: s.inputSchema && typeof s.inputSchema === "object"
      ? s.inputSchema
      : { type: "object", properties: {}, additionalProperties: false },
  }));

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-bot-codex-"));
  try { fs.chmodSync(tempDir, 0o700); } catch {}

  let server = null;
  let threadId = "";
  let turnId = "";
  let assistantText = "";
  let streamedAnyDelta = false;
  let idleTimer = null;
  let settled = false;
  let resolveTurn = null;
  let rejectTurn = null;
  let onAbort = null;
  let lastProgressKey = "";
  let callSeq = 0;
  let steerRegistered = false;
  let steeredCount = 0;
  let needsSteerBreak = false;

  const liveSteer = async steerInput => {
    if (settled || !server?.alive || !threadId || !turnId || signal?.aborted) return false;
    try {
      const steerFiles = Array.isArray(steerInput?.files) && steerInput.files.length
        ? await normalizeBotAttachments(steerInput.files, {
            store,
            botId: request?.botId || "",
            owner: steerInput?.owner ?? request?.owner,
            requestId: steerInput?.requestId || "",
          })
        : { items: [], images: [], textBlocks: [], hasImages: false };
      if (settled || !server?.alive || !threadId || !turnId || signal?.aborted) return false;
      const steerItems = [];
      const steerText = [String(steerInput?.text || "").trim(), ...steerFiles.textBlocks].filter(Boolean).join("\n\n");
      if (steerText || !steerFiles.images.length) {
        steerItems.push({ type: "text", text: steerText });
      }
      for (const img of steerFiles.images) {
        steerItems.push({ type: "image", url: `data:${img.mimeType};base64,${img.data}` });
      }
      steeredCount++;
      resetIdleTimer();
      emitProgress("running");
      await server.request("turn/steer", {
        threadId,
        expectedTurnId: turnId,
        input: steerItems,
      });
      return true;
    } catch {
      return false;
    }
  };

  const maybeRegisterSteer = () => {
    if (steerRegistered || settled || !threadId || !turnId) return;
    steerRegistered = true;
    try { onSteerReady?.(liveSteer); } catch {}
  };
  const clearSteer = () => {
    if (!steerRegistered) return;
    steerRegistered = false;
    try { onSteerReady?.(null); } catch {}
  };

  const safeEmit = event => {
    try { emit?.(event); } catch {}
  };
  const emitProgress = (phase, tool) => {
    const key = `${phase}:${tool || ""}`;
    if (key === lastProgressKey) return;
    lastProgressKey = key;
    safeEmit(tool ? { type: "progress", phase, tool } : { type: "progress", phase });
  };

  const settleOk = outcome => {
    if (settled) return;
    settled = true;
    clearSteer();
    clearTimeout(idleTimer);
    idleTimer = null;
    resolveTurn?.(outcome);
  };
  const settleErr = err => {
    if (settled) return;
    settled = true;
    clearSteer();
    clearTimeout(idleTimer);
    idleTimer = null;
    rejectTurn?.(err);
  };

  const interruptTurn = () => {
    if (server?.alive && threadId && turnId) {
      server.request("turn/interrupt", { threadId, turnId }).catch(() => {});
    }
  };

  const resetIdleTimer = () => {
    if (!resolveTurn || settled) return;
    clearTimeout(idleTimer);
    idleTimer = null;
    if (!(Number.isFinite(idleTimeoutMs) && idleTimeoutMs > 0)) return;
    idleTimer = setTimeout(() => {
      if (settled) return;
      interruptTurn();
      settleOk({ text: assistantText, finish: "interrupted" });
    }, idleTimeoutMs);
    idleTimer.unref?.();
  };

  try {
    let childEnv = env;
    if (!child) {
      const runtimeEnv = typeof prepareRuntime === "function"
        ? await prepareRuntime(tempDir, env, { launch })
        : env;
      childEnv = prepareCodexEnv(runtimeEnv, launch.env, { platform: process.platform, sandboxWindowsPath: true });
    }

    const args = child ? [] : buildCodexBotArgs(launch);

    server = new CodexServer({
      ...(child ? { child } : { command: launch.command, args, env: childEnv, spawnFn }),
      cwd: tempDir,
      clientName: "penecho-bot",
      capabilities: { experimentalApi: true },
      sandboxWindowsPath: true,
      // Ordinary approval requests are NOT intercepted -> CodexServer automatically declines them.
      onDynamicToolCall: message => {
        resetIdleTimer();
        Promise.resolve().then(async () => {
          const params = message?.params && typeof message.params === "object" ? message.params : {};
          if (threadId && params.threadId && String(params.threadId) !== threadId) {
            server.replyServer(message.id, {
              success: false,
              contentItems: [{ type: "inputText", text: JSON.stringify({ kind: "rejected", code: "BOT_THREAD_MISMATCH", message: "Tool call does not match active thread." }) }],
            });
            return;
          }
          const name = String(params.tool || params.name || "").trim();
          const callId = String(params.callId || message.id || `codex-${++callSeq}`);
          if (!specMap.has(name)) {
            server.replyServer(message.id, {
              success: false,
              contentItems: [{ type: "inputText", text: JSON.stringify({ kind: "rejected", code: "BOT_UNKNOWN_TOOL", message: `Unknown tool "${name}".` }) }],
            });
            return;
          }
          let parsedArgs = params.arguments;
          if (parsedArgs === undefined || parsedArgs === null) {
            parsedArgs = {};
          } else if (typeof parsedArgs === "string") {
            if (!parsedArgs.trim()) parsedArgs = {};
            else {
              try { parsedArgs = JSON.parse(parsedArgs); }
              catch {
                server.replyServer(message.id, {
                  success: false,
                  contentItems: [{ type: "inputText", text: JSON.stringify({ kind: "rejected", code: "BOT_INVALID_ARGS", message: `Arguments for "${name}" are invalid JSON.` }) }],
                });
                return;
              }
            }
          }
          if (!parsedArgs || typeof parsedArgs !== "object" || Array.isArray(parsedArgs)) {
            server.replyServer(message.id, {
              success: false,
              contentItems: [{ type: "inputText", text: JSON.stringify({ kind: "rejected", code: "BOT_INVALID_ARGS", message: `Arguments for "${name}" must be a JSON object.` }) }],
            });
            return;
          }

          emitProgress(toolPhaseFor(name, parsedArgs), name);
          try {
            const outcome = await invoke({ callId, name, args: parsedArgs, signal });
            const success = outcome?.kind !== "rejected" && outcome?.kind !== "uncertain";
            const serialized = clipText(JSON.stringify(outcome ?? { kind: "read", value: null }), resultLimit);
            server.replyServer(message.id, {
              success,
              contentItems: [{ type: "inputText", text: serialized }],
            });
          } catch (err) {
            const payload = {
              kind: "rejected",
              code: String(err?.code || "TOOL_ERROR"),
              message: String(err?.message || "Tool execution failed."),
            };
            server.replyServer(message.id, {
              success: false,
              contentItems: [{ type: "inputText", text: clipText(JSON.stringify(payload), resultLimit) }],
            });
          } finally {
            resetIdleTimer();
          }
        }).catch(() => {});
      },
      onNote: note => {
        if (!note || typeof note !== "object") return;
        const fromThread = note.params?.threadId;
        if (fromThread && threadId && String(fromThread) !== threadId) return;

        switch (note.method) {
          case "turn/started":
            if (note.params?.turn?.id) turnId ||= String(note.params.turn.id);
            maybeRegisterSteer();
            resetIdleTimer();
            emitProgress("running");
            break;
          case "item/agentMessage/delta": {
            const delta = note.params?.delta;
            if (typeof delta === "string" && delta) {
              resetIdleTimer();
              if (needsSteerBreak) {
                needsSteerBreak = false;
                const sep = assistantText.endsWith("\n") ? "\n" : "\n\n";
                assistantText += sep;
                safeEmit({ type: "delta", text: sep });
              }
              streamedAnyDelta = true;
              assistantText += delta;
              safeEmit({ type: "delta", text: delta });
            }
            break;
          }
          case "item/completed": {
            resetIdleTimer();
            const text = agentMessageText(note.params?.item);
            if (text && !streamedAnyDelta) {
              if (needsSteerBreak) {
                needsSteerBreak = false;
                const sep = assistantText.endsWith("\n") ? "\n" : "\n\n";
                assistantText += sep;
                safeEmit({ type: "delta", text: sep });
              }
              assistantText += text;
              safeEmit({ type: "delta", text });
            }
            if (text || streamedAnyDelta) {
              streamedAnyDelta = false;
              if (steeredCount > 0 && assistantText.length > 0 && !/\n\n$/.test(assistantText)) {
                needsSteerBreak = true;
              }
            }
            break;
          }
          case "item/started":
          case "item/reasoning/summaryPartAdded":
          case "item/reasoning/summaryTextDelta":
          case "item/reasoning/textDelta":
            resetIdleTimer();
            emitProgress("running");
            break;
          case "error": {
            if (note.params?.willRetry === false) {
              const msg = String(note.params?.error?.message || note.params?.message || "Codex reported an error.");
              const classified = classifyCodexError(msg);
              if (classified) settleErr(classified);
              else settleOk({ text: assistantText, finish: "failed" });
            }
            break;
          }
          case "thread/closed":
            settleOk({ text: assistantText, finish: signal?.aborted ? "cancelled" : "failed" });
            break;
          case "turn/completed": {
            const turn = note.params?.turn || {};
            if (turnId && turn.id && String(turn.id) !== turnId) return;
            const status = String(turn.status || "");
            if (status === "completed") {
              if (!assistantText && Array.isArray(turn.items)) {
                const finalMsg = turn.items.map(agentMessageText).filter(Boolean).at(-1) || "";
                if (finalMsg) {
                  assistantText = finalMsg;
                  safeEmit({ type: "delta", text: finalMsg });
                }
              }
              settleOk({ text: assistantText, finish: "completed" });
              return;
            }
            if (status === "interrupted") {
              settleOk({ text: assistantText, finish: signal?.aborted ? "cancelled" : "interrupted" });
              return;
            }
            const errMsg = String(turn.error?.message || turn.error || `Codex turn ${status || "failed"}.`);
            const classified = classifyCodexError(errMsg);
            if (classified) settleErr(classified);
            else settleOk({ text: assistantText, finish: "failed" });
            break;
          }
        }
      },
    });

    server.child?.once?.("close", () => {
      if (!settled && resolveTurn) {
        const tailErr = classifyCodexError(server.tail);
        if (tailErr) settleErr(tailErr);
        else settleOk({ text: assistantText, finish: signal?.aborted ? "cancelled" : "failed" });
      }
    });
    server.child?.once?.("error", err => {
      if (!settled && resolveTurn) {
        const classified = classifyCodexError(err?.message);
        if (classified) settleErr(classified);
        else settleOk({ text: assistantText, finish: signal?.aborted ? "cancelled" : "failed" });
      }
    });

    const makeAbort = () => botError("ABORT_ERR", "Bot Codex session cancelled.", 499);
    try {
      await raceWithDeadline(
        server.ready,
        handshakeTimeoutMs,
        signal,
        () => botError("BOT_TOOLS_UNAVAILABLE", `Codex app-server initialize timed out after ${handshakeTimeoutMs}ms.`, 409),
        makeAbort,
      );
    } catch (err) {
      if (err?.code === "ABORT_ERR" || signal?.aborted) return { text: "", finish: "cancelled" };
      const classified = classifyCodexError(err?.message || server.tail);
      if (classified) throw classified;
      throw botError("BOT_TOOLS_UNAVAILABLE", err?.message || "Codex app-server failed to initialize.", 409);
    }

    const requestedModel = String(preset?.model || "").trim();
    const requestedEffort = String(preset?.effort || "").trim();

    let startedThread;
    try {
      startedThread = await raceWithDeadline(
        server.request("thread/start", {
          ...(requestedModel ? { model: requestedModel } : {}),
          cwd: tempDir,
          approvalPolicy: "never",
          sandbox: "read-only",
          baseInstructions: String(system || ""),
          developerInstructions: null,
          dynamicTools,
          ephemeral: true,
        }),
        handshakeTimeoutMs,
        signal,
        () => botError("BOT_TOOLS_UNAVAILABLE", `Codex thread/start timed out after ${handshakeTimeoutMs}ms.`, 409),
        makeAbort,
      );
    } catch (err) {
      if (err?.code === "ABORT_ERR" || signal?.aborted) return { text: "", finish: "cancelled" };
      const classified = classifyCodexError(err?.message || server.tail);
      if (classified) throw classified;
      throw botError("BOT_TOOLS_UNAVAILABLE", err?.message || "Codex failed to start an isolated dynamic-tool thread.", 409);
    }

    threadId = String(startedThread?.thread?.id || "");
    if (!threadId) {
      throw botError("BOT_TOOLS_UNAVAILABLE", "Codex app-server did not return a thread ID.", 409);
    }
    if (startedThread?.thread?.ephemeral === false) {
      throw botError("BOT_TOOLS_UNAVAILABLE", "Codex app-server refused ephemeral isolated thread mode.", 409);
    }

    const turnInput = [];
    const promptText = [String(request?.text || "").trim(), ...normalizedFiles.textBlocks].filter(Boolean).join("\n\n");
    turnInput.push({ type: "text", text: promptText });
    for (const img of normalizedFiles.images) {
      turnInput.push({ type: "image", url: `data:${img.mimeType};base64,${img.data}` });
    }

    emitProgress("running");

    const turnDone = new Promise((resolve, reject) => {
      resolveTurn = resolve;
      rejectTurn = reject;
    });

    onAbort = () => {
      interruptTurn();
      settleOk({ text: assistantText, finish: "cancelled" });
    };
    if (signal?.aborted) {
      onAbort();
      return await turnDone;
    }
    signal?.addEventListener?.("abort", onAbort, { once: true });

    resetIdleTimer();

    try {
      const startedTurn = await raceWithDeadline(
        server.request("turn/start", {
          threadId,
          input: turnInput,
          ...(requestedModel ? { model: requestedModel } : {}),
          ...(requestedEffort ? { effort: requestedEffort } : {}),
        }),
        handshakeTimeoutMs,
        signal,
        () => botError("BOT_TIMEOUT", `Codex turn/start timed out after ${handshakeTimeoutMs}ms.`, 504),
        makeAbort,
      );
      if (startedTurn?.turn?.id) turnId ||= String(startedTurn.turn.id);
      maybeRegisterSteer();
    } catch (err) {
      if (err?.code === "ABORT_ERR" || signal?.aborted) return { text: assistantText, finish: "cancelled" };
      const classified = classifyCodexError(err?.message || server.tail);
      if (classified) throw classified;
      return { text: assistantText, finish: "failed" };
    }

    const outcome = await turnDone;

    if (outcome.finish === "cancelled" || outcome.finish === "interrupted") {
      await new Promise(resolve => {
        const grace = setTimeout(resolve, 40);
        grace.unref?.();
      });
    }
    return outcome;
  } finally {
    clearSteer();
    clearTimeout(idleTimer);
    idleTimer = null;
    if (onAbort) signal?.removeEventListener?.("abort", onAbort);
    await terminateCodexServer(server);
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
}

function resetCodexProbeCache() {
  probeCache.clear();
}

module.exports = {
  runCodexBot,
  codexBotCapability,
  buildCodexBotArgs,
  CODEX_DISABLED_FEATURES,
  CODEX_STRICT_CONFIG,
  resetCodexProbeCache,
};
