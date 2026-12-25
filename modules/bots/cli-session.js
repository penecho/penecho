"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { StringDecoder } = require("node:string_decoder");
const { spawn, spawnSync: launchSync } = require("../agents/agent-process.js");
const { takeLines } = require("../../packages/platform/line-split.js");
const { isPiNoiseLine, claudeErrorsText, isClaudeAutoModeUncheckedSuccess } = require("../agents/activity.js");
const { prepareAgentEnv } = require("../../packages/providers/agent-env.js");
const { openBotMcp } = require("./tool-mcp.js");
const { resolveBotExtensionPath } = require("./extension.js");

const DEFAULT_HANDSHAKE_TIMEOUT_MS = 45000;
const DEFAULT_IDLE_TIMEOUT_MS = 120000;
const READ_ONLY_TOOLS = new Set(["status", "find", "fixture_read"]);
const READ_ONLY_ACTIONS = new Set(["overview", "line", "work", "list", "open", "explain"]);

const QUOTA_RE = /\b(?:429|402|insufficient_quota|rate[_ -]?limit|quota|billing|payment required|usage limit|resource_exhausted|out of credits|overloaded_error)\b/i;
const CONTEXT_RE = /\b(?:context_length_exceeded|maximum context length|context window|context limit|prompt is too long|too many tokens|input exceeds.*token|token limit)\b/i;

const capabilityCache = new Map();

function botError(code, message, status = 409) {
  return Object.assign(new Error(message), { code, status });
}

function toToolsUnavailableError(err, fallback = "PenEcho Bot tool discovery failed.") {
  if (err instanceof Error && err.code === "BOT_TOOLS_UNAVAILABLE") {
    if (!err.status) err.status = 409;
    return err;
  }
  const msg = String(err?.message || err || "").trim() || fallback;
  const wrapped = botError("BOT_TOOLS_UNAVAILABLE", msg, 409);
  if (err && typeof err === "object") wrapped.cause = err;
  return wrapped;
}

function classifyProviderError(messageOrErr) {
  if (!messageOrErr) return null;
  if (messageOrErr instanceof Error && (messageOrErr.code === "BOT_QUOTA" || messageOrErr.code === "BOT_CONTEXT_LIMIT")) {
    return messageOrErr;
  }
  const text = String(messageOrErr?.message || messageOrErr || "");
  if (!text) return null;
  if (QUOTA_RE.test(text)) return botError("BOT_QUOTA", text, 429);
  if (CONTEXT_RE.test(text)) return botError("BOT_CONTEXT_LIMIT", text, 413);
  return null;
}

function toolPhaseFor(name, args) {
  if (READ_ONLY_TOOLS.has(name)) return "reading";
  if (args && typeof args === "object" && typeof args.do === "string" && READ_ONLY_ACTIONS.has(args.do)) {
    return "reading";
  }
  return "preparing";
}

function binaryCacheKey(prefix, launch) {
  const parts = [launch.command, ...(launch.prefixArgs || [])];
  const stats = parts.map(file => {
    try {
      const s = fs.statSync(file);
      return `${s.mtimeMs}:${s.size}`;
    } catch {
      return "";
    }
  });
  return [prefix, ...parts, ...stats].join("\0");
}

function probeHelp(prefix, launch, options = {}) {
  if (typeof options.helpText === "string") return options.helpText;
  if (typeof options.probe === "function") {
    return String(options.probe(launch, ["--help"]) || "");
  }
  const key = binaryCacheKey(prefix, launch);
  if (capabilityCache.has(key)) return capabilityCache.get(key);
  const env = prepareAgentEnv(options.env || process.env, launch.env, { platform: process.platform });
  delete env.CLAUDE_CODE_ENTRYPOINT;
  delete env.CLAUDECODE;
  let text = "";
  try {
    const res = launchSync(launch.command, [...(launch.prefixArgs || []), "--help"], {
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
  capabilityCache.set(key, text);
  return text;
}

function parseClaudeHelpFlags(help) {
  return {
    hasPrint: /--print\b|\B-p\b/.test(help),
    hasOutputFormat: /--output-format\b/.test(help),
    hasInputFormat: /--input-format\b/.test(help),
    hasMcpConfig: /--mcp-config\b/.test(help),
    hasStrictMcp: /--strict-mcp-config\b/.test(help),
    hasTools: /--tools\b/.test(help),
    hasAllowedTools: /--allowedTools\b|--allowed-tools\b/.test(help),
    hasNoPersist: /--no-session-persistence\b/.test(help),
    hasSettingSources: /--setting-sources\b/.test(help),
    hasDisableSlash: /--disable-slash-commands\b/.test(help),
    hasPartialMessages: /--include-partial-messages\b/.test(help),
    hasDontAsk: /--permission-mode[\s\S]{0,400}?dontAsk/.test(help),
    hasEffort: /--effort\b/.test(help),
    hasSettings: /--settings\b/.test(help),
  };
}

function claudeBotCapability(_preset = {}, launch = null, options = {}) {
  if (!launch || launch.app || !launch.command) {
    return {
      supported: false,
      transport: null,
      images: false,
      isolation: "unsupported",
      reason: "Claude Code CLI executable is not available on this computer.",
    };
  }
  const flags = parseClaudeHelpFlags(probeHelp("claude", launch, options));
  const missing = [];
  if (!flags.hasPrint) missing.push("--print");
  if (!flags.hasOutputFormat) missing.push("--output-format");
  if (!flags.hasMcpConfig) missing.push("--mcp-config");
  if (!flags.hasStrictMcp) missing.push("--strict-mcp-config");
  if (!flags.hasTools) missing.push("--tools");
  if (!flags.hasAllowedTools) missing.push("--allowedTools");
  if (!flags.hasNoPersist) missing.push("--no-session-persistence");
  if (!flags.hasSettingSources) missing.push("--setting-sources");

  if (missing.length) {
    return {
      supported: false,
      transport: null,
      images: false,
      isolation: "unsupported",
      reason: `Installed Claude Code version lacks required isolated MCP flags (${missing.join(", ")}). Update Claude Code to use Bot tools.`,
    };
  }

  return {
    supported: true,
    transport: "claude-mcp",
    images: flags.hasInputFormat,
    isolation: "enforced",
    flags,
  };
}

function parsePiHelpFlags(agent, help) {
  if (agent === "omp") {
    return {
      hasPrint: /--print\b|\B-p\b/.test(help),
      hasMode: /--mode\b/.test(help),
      hasNoSession: /--no-session\b/.test(help),
      hasNoTools: /--no-tools\b/.test(help),
      hasNoExtensions: /--no-extensions\b/.test(help),
      hasExtension: /--extension\b|\B-e\b/.test(help),
      hasNoSkills: /--no-skills\b/.test(help),
      hasNoRules: /--no-rules\b/.test(help),
      hasNoContextFiles: /--no-context-files\b/.test(help),
      hasNoLsp: /--no-lsp\b/.test(help),
      hasNoTitle: /--no-title\b/.test(help),
      hasAutoApprove: /--auto-approve\b/.test(help),
      hasSystemPrompt: /--system-prompt\b/.test(help),
    };
  }
  return {
    hasPrint: /--print\b|\B-p\b/.test(help),
    hasMode: /--mode\b/.test(help),
    hasNoSession: /--no-session\b/.test(help),
    hasNoBuiltinTools: /--no-builtin-tools\b/.test(help),
    hasNoExtensions: /--no-extensions\b/.test(help),
    hasExtension: /--extension\b|\B-e\b/.test(help),
    hasNoMcp: /--no-mcp\b/.test(help),
    hasNoSkills: /--no-skills\b/.test(help),
    hasNoPromptTemplates: /--no-prompt-templates\b/.test(help),
    hasNoThemes: /--no-themes\b/.test(help),
    hasNoContextFiles: /--no-context-files\b/.test(help),
    hasSystemPrompt: /--system-prompt\b/.test(help),
  };
}

function piBotCapability(agent, _preset = {}, launch = null, options = {}) {
  const normalized = String(agent || "").trim().toLowerCase();
  if (normalized !== "pi" && normalized !== "omp") {
    return {
      supported: false,
      transport: null,
      images: false,
      isolation: "unsupported",
      reason: `Agent "${normalized || "unknown"}" is not a Pi/omp extension provider.`,
    };
  }
  if (!launch || launch.app || !launch.command) {
    return {
      supported: false,
      transport: null,
      images: false,
      isolation: "unsupported",
      reason: `${normalized} CLI executable is not available on this computer.`,
    };
  }

  const extPath = options.extensionPath || resolveBotExtensionPath();
  if (!extPath || (!options.extensionPath && !fs.existsSync(extPath))) {
    return {
      supported: false,
      transport: null,
      images: false,
      isolation: "unsupported",
      reason: `PenEcho Bot extension file for ${normalized} is missing.`,
    };
  }

  const flags = parsePiHelpFlags(normalized, probeHelp(normalized, launch, options));
  const missing = [];
  if (!flags.hasPrint) missing.push("-p/--print");
  if (!flags.hasMode) missing.push("--mode");
  if (!flags.hasNoSession) missing.push("--no-session");
  if (!flags.hasNoExtensions) missing.push("--no-extensions");
  if (!flags.hasExtension) missing.push("-e/--extension");
  if (!flags.hasNoSkills) missing.push("--no-skills");
  if (!flags.hasNoContextFiles) missing.push("--no-context-files");
  if (normalized === "pi" && !flags.hasNoBuiltinTools) missing.push("--no-builtin-tools");
  if (normalized === "omp" && !flags.hasNoTools) missing.push("--no-tools");

  if (missing.length) {
    return {
      supported: false,
      transport: null,
      images: false,
      isolation: "unsupported",
      reason: `Installed ${normalized} version lacks required extension isolation flags (${missing.join(", ")}). Update ${normalized} to use Bot tools.`,
    };
  }

  return {
    supported: true,
    transport: "pi-extension",
    images: true,
    isolation: "enforced",
    flags,
    extensionPath: extPath,
  };
}

async function terminateProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try { child.stdin?.destroy?.(); } catch {}
  try { child.kill("SIGTERM"); } catch {}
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
    }, 1000);
    killTimer.unref?.();
    hardTimer = setTimeout(done, 2500);
    hardTimer.unref?.();
  });
}

function claudeTextOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map(part => (typeof part === "string" ? part : part?.type === "text" && typeof part.text === "string" ? part.text : ""))
    .join("");
}

function stripMcpPrefix(toolName, serverName) {
  const prefix = `mcp__${serverName}__`;
  return typeof toolName === "string" && toolName.startsWith(prefix) ? toolName.slice(prefix.length) : String(toolName || "");
}

async function runClaudeBot({
  request,
  preset = {},
  system = "",
  specs = [],
  invoke,
  emit = null,
  launch = null,
  env = process.env,
  spawnFn = spawn,
  openMcp = openBotMcp,
  store = null,
  handshakeTimeoutMs = DEFAULT_HANDSHAKE_TIMEOUT_MS,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  helpFlags = null,
} = {}) {
  const signal = request?.signal || null;
  const specList = Array.isArray(specs) ? specs : [];
  if (signal?.aborted) {
    return { text: "", finish: "cancelled", toolsDiscovered: specList.length === 0 };
  }
  if (!launch || launch.app || !launch.command) {
    throw botError("BOT_TOOLS_UNAVAILABLE", "Claude Code CLI executable is not available.", 409);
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

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-bot-claude-"));
  try { fs.chmodSync(tempDir, 0o700); } catch {}

  let mcp = null;
  let mcpDiscovered = specList.length === 0;
  let mcpReadyError = null;
  let child = null;
  let idleTimer = null;
  let settled = false;
  let pendingCompletion = false;
  let assistantText = "";
  let streamedInMessage = false;
  let sawValidJson = false;
  let sawCompletedResult = false;
  let resultError = null;
  let stderrTail = "";
  let onAbort = null;
  let lastProgressKey = "";

  const safeEmit = event => {
    try { emit?.(event); } catch {}
  };
  const emitProgress = (phase, tool) => {
    const key = `${phase}:${tool || ""}`;
    if (key === lastProgressKey) return;
    lastProgressKey = key;
    safeEmit(tool ? { type: "progress", phase, tool } : { type: "progress", phase });
  };

  try {
    let settlePromise = null;
    const resetIdleTimer = () => {
      if (!settlePromise || settled) return;
      clearTimeout(idleTimer);
      idleTimer = null;
      if (!(Number.isFinite(idleTimeoutMs) && idleTimeoutMs > 0)) return;
      idleTimer = setTimeout(() => {
        if (settled) return;
        settlePromise(null, { text: assistantText, finish: "interrupted", toolsDiscovered: mcpDiscovered });
      }, idleTimeoutMs);
      idleTimer.unref?.();
    };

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
      specs: specList,
      invoke: wrappedInvoke,
      serverName: "penecho-bot",
      handshakeTimeoutMs,
    });

    if (mcp?.ready && typeof mcp.ready.then === "function") {
      if (specList.length > 0) {
        mcp.ready.then(
          () => {
            mcpDiscovered = true;
          },
          err => {
            mcpReadyError = toToolsUnavailableError(err, "PenEcho Bot MCP tool discovery failed.");
            if (settlePromise && !settled && !signal?.aborted) {
              settlePromise(mcpReadyError);
            }
          },
        );
      } else {
        mcp.ready.then(() => {}, () => {});
      }
    }

    const mcpConfigPath = path.join(tempDir, "mcp-config.json");
    const mcpConfig = {
      mcpServers: {
        [mcp.serverName]: {
          type: "http",
          url: mcp.url,
          headers: { ...(mcp.headers || {}) },
        },
      },
    };
    fs.writeFileSync(mcpConfigPath, JSON.stringify(mcpConfig), { mode: 0o600 });
    try { fs.chmodSync(mcpConfigPath, 0o600); } catch {}

    const requestedModel = String(preset?.model || "").trim();
    const requestedEffort = String(preset?.effort || "").trim();
    let settingsPath = "";
    if (requestedEffort) {
      settingsPath = path.join(tempDir, "settings.json");
      fs.writeFileSync(settingsPath, JSON.stringify({ env: { CLAUDE_CODE_EFFORT_LEVEL: requestedEffort } }), { mode: 0o600 });
      try { fs.chmodSync(settingsPath, 0o600); } catch {}
    }

    const allowedTools = specList
      .map(s => String(s?.name || "").trim())
      .filter(Boolean)
      .map(name => `mcp__${mcp.serverName}__${name}`)
      .join(",");

    const useStreamInput = helpFlags ? helpFlags.hasInputFormat !== false : true;
    if (normalizedFiles.hasImages && !useStreamInput) {
      throw botError("BOT_ATTACHMENT_UNSUPPORTED", "Installed Claude Code version does not support stream-json image input.", 400);
    }

    const args = [
      ...(Array.isArray(launch.prefixArgs) ? launch.prefixArgs : []),
      "--print",
      "--output-format", "stream-json",
      ...(useStreamInput ? ["--input-format", "stream-json"] : []),
      "--verbose",
      ...(helpFlags?.hasPartialMessages === false ? [] : ["--include-partial-messages"]),
      "--no-session-persistence",
      ...(helpFlags?.hasDisableSlash === false ? [] : ["--disable-slash-commands"]),
      "--strict-mcp-config",
      "--mcp-config", mcpConfigPath,
      "--tools", "",
      "--setting-sources", "",
      ...(helpFlags?.hasDontAsk === false ? [] : ["--permission-mode", "dontAsk"]),
      ...(allowedTools ? ["--allowedTools", allowedTools] : []),
      ...(requestedModel ? ["--model", requestedModel] : []),
      ...(requestedEffort ? ["--effort", requestedEffort, ...(settingsPath ? ["--settings", settingsPath] : [])] : []),
      ...(system ? ["--system-prompt", String(system)] : []),
    ];

    const childEnv = prepareAgentEnv(env, launch.env, { platform: process.platform });
    delete childEnv.CLAUDE_CODE_ENTRYPOINT;
    delete childEnv.CLAUDECODE;
    delete childEnv.PWD;
    delete childEnv.OLDPWD;

    emitProgress("running");

    const promptText = [String(request?.text || "").trim(), ...normalizedFiles.textBlocks].filter(Boolean).join("\n\n");

    const outcome = await new Promise((resolve, reject) => {
      settlePromise = (err, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(idleTimer);
        idleTimer = null;
        if (err) reject(err);
        else resolve(val);
      };

      const settleCompleted = () => {
        if (settled || pendingCompletion) return;
        if (specList.length === 0 || mcpDiscovered) {
          settlePromise(null, { text: assistantText, finish: "completed", toolsDiscovered: mcpDiscovered });
          return;
        }
        pendingCompletion = true;
        queueMicrotask(() => {
          pendingCompletion = false;
          if (settled) return;
          if (signal?.aborted) {
            settlePromise(null, { text: assistantText, finish: "cancelled", toolsDiscovered: mcpDiscovered });
            return;
          }
          if (mcpDiscovered) {
            settlePromise(null, { text: assistantText, finish: "completed", toolsDiscovered: true });
            return;
          }
          settlePromise(
            mcpReadyError || botError("BOT_TOOLS_UNAVAILABLE", "Agent finished without discovering PenEcho Bot tools.", 409),
          );
        });
      };

      onAbort = () => settlePromise(null, { text: assistantText, finish: "cancelled", toolsDiscovered: mcpDiscovered });
      if (signal?.aborted) {
        onAbort();
        return;
      }
      if (mcpReadyError) {
        settlePromise(mcpReadyError);
        return;
      }
      signal?.addEventListener?.("abort", onAbort, { once: true });

      try {
        child = spawnFn(launch.command, args, {
          cwd: tempDir,
          env: childEnv,
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        });
      } catch (err) {
        settlePromise(botError("BOT_TOOLS_UNAVAILABLE", `Claude Code could not start: ${err.message}`, 409));
        return;
      }

      resetIdleTimer();
      let pending = "";
      const decoder = new StringDecoder("utf8");

      const handleLine = rawLine => {
        const line = String(rawLine || "").trim();
        if (!line) return;
        let obj;
        try { obj = JSON.parse(line); }
        catch { return; }
        if (!obj || typeof obj !== "object") return;
        sawValidJson = true;
        resetIdleTimer();

        if (obj.type === "stream_event") {
          const ev = obj.event;
          if (ev?.type === "content_block_delta" && ev.delta?.type === "text_delta" && typeof ev.delta.text === "string" && ev.delta.text) {
            streamedInMessage = true;
            assistantText += ev.delta.text;
            safeEmit({ type: "delta", text: ev.delta.text });
          } else if (ev?.type === "message_start") {
            streamedInMessage = false;
          }
          return;
        }

        if (obj.type === "assistant") {
          const blocks = Array.isArray(obj.message?.content) ? obj.message.content : [];
          for (const block of blocks) {
            if (!block || typeof block !== "object") continue;
            if (block.type === "text" && typeof block.text === "string" && block.text) {
              if (!streamedInMessage) {
                assistantText += block.text;
                safeEmit({ type: "delta", text: block.text });
              }
            } else if (block.type === "tool_use") {
              const name = stripMcpPrefix(block.name, mcp.serverName);
              emitProgress(toolPhaseFor(name, block.input), name);
            } else if (block.type === "thinking") {
              emitProgress("running");
            }
          }
          streamedInMessage = false;
          return;
        }

        if (obj.type === "result") {
          if (obj.is_error && !isClaudeAutoModeUncheckedSuccess(obj)) {
            const msg = claudeErrorsText(obj) || claudeTextOf(obj.result) || "Claude Code returned an error.";
            resultError = msg;
            const classified = classifyProviderError(msg);
            if (classified) settlePromise(classified);
            else settlePromise(null, { text: assistantText, finish: "failed", toolsDiscovered: mcpDiscovered });
            return;
          }
          const finalResult = typeof obj.result === "string" ? obj.result : "";
          if (!assistantText && finalResult) {
            assistantText = finalResult;
            safeEmit({ type: "delta", text: finalResult });
          }
          sawCompletedResult = true;
          settleCompleted();
        }
      };

      child.stdout?.on("data", chunk => {
        const text = typeof chunk === "string" ? chunk : decoder.write(chunk);
        const split = takeLines(pending, text);
        pending = split.rest;
        for (const line of split.lines) handleLine(line);
      });
      child.stderr?.on("data", chunk => {
        stderrTail = (stderrTail + String(chunk)).slice(-4000);
      });
      child.stdin?.on("error", () => {});
      child.on("error", err => {
        const classified = classifyProviderError(err?.message);
        if (classified) settlePromise(classified);
        else settlePromise(null, { text: assistantText, finish: signal?.aborted ? "cancelled" : "failed", toolsDiscovered: mcpDiscovered });
      });
      child.on("close", code => {
        const tail = pending + decoder.end();
        pending = "";
        if (tail.trim()) handleLine(tail);
        if (settled || pendingCompletion) return;
        if (signal?.aborted) {
          settlePromise(null, { text: assistantText, finish: "cancelled", toolsDiscovered: mcpDiscovered });
          return;
        }
        const errText = resultError || stderrTail;
        const classified = classifyProviderError(errText);
        if (classified) {
          settlePromise(classified);
          return;
        }
        if (code === 0 && sawCompletedResult) {
          settleCompleted();
          return;
        }
        if (code === 0 && sawValidJson && assistantText) {
          settleCompleted();
          return;
        }
        settlePromise(null, { text: assistantText, finish: "failed", toolsDiscovered: mcpDiscovered });
      });

      if (useStreamInput) {
        const contentBlocks = [];
        if (promptText || !normalizedFiles.images.length) {
          contentBlocks.push({ type: "text", text: promptText });
        }
        for (const img of normalizedFiles.images) {
          contentBlocks.push({
            type: "image",
            source: { type: "base64", media_type: img.mimeType, data: img.data },
          });
        }
        child.stdin?.end(`${JSON.stringify({ type: "user", message: { role: "user", content: contentBlocks } })}\n`);
      } else {
        child.stdin?.end(promptText);
      }
    });

    return outcome;
  } catch (err) {
    if (err && typeof err.message === "string" && mcp?.tokenRedactor) {
      err.message = mcp.tokenRedactor(err.message);
    }
    throw err;
  } finally {
    clearTimeout(idleTimer);
    idleTimer = null;
    if (onAbort) signal?.removeEventListener?.("abort", onAbort);
    await terminateProcess(child);
    if (mcp) await mcp.close().catch(() => {});
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
}

function extensionForMime(mimeType) {
  switch (String(mimeType || "").toLowerCase()) {
    case "image/png": return ".png";
    case "image/jpeg": return ".jpg";
    case "image/webp": return ".webp";
    case "image/gif": return ".gif";
    default: return ".img";
  }
}

function piPartsText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(part => part?.type === "text" && typeof part.text === "string")
    .map(part => part.text)
    .join("");
}

async function runPiBot({
  request,
  preset = {},
  system = "",
  specs = [],
  invoke,
  emit = null,
  launch = null,
  env = process.env,
  spawnFn = spawn,
  openMcp = openBotMcp,
  store = null,
  extensionPath = null,
  handshakeTimeoutMs = DEFAULT_HANDSHAKE_TIMEOUT_MS,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  helpFlags = null,
} = {}) {
  const agent = String(preset?.runner || preset?.agent || "pi").trim().toLowerCase();
  if (agent !== "pi" && agent !== "omp") {
    throw botError("BOT_TOOLS_UNAVAILABLE", `Agent "${agent}" is not a Pi/omp extension provider.`, 409);
  }
  const signal = request?.signal || null;
  const specList = Array.isArray(specs) ? specs : [];
  if (signal?.aborted) {
    return { text: "", finish: "cancelled", toolsDiscovered: specList.length === 0 };
  }
  if (!launch || launch.app || !launch.command) {
    throw botError("BOT_TOOLS_UNAVAILABLE", `${agent} CLI executable is not available.`, 409);
  }

  const resolvedExtPath = extensionPath || resolveBotExtensionPath();
  if (!resolvedExtPath || (!extensionPath && !fs.existsSync(resolvedExtPath))) {
    throw botError("BOT_TOOLS_UNAVAILABLE", `Packaged Bot extension for ${agent} was not found.`, 409);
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

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), `penecho-bot-${agent}-`));
  try { fs.chmodSync(tempDir, 0o700); } catch {}

  let mcp = null;
  let mcpDiscovered = specList.length === 0;
  let mcpReadyError = null;
  let child = null;
  let idleTimer = null;
  let settled = false;
  let pendingCompletion = false;
  let assistantText = "";
  let streamedInMessage = false;
  let sawValidJson = false;
  let sawAgentEnd = false;
  let lastErrorText = "";
  let stderrTail = "";
  let onAbort = null;
  let lastProgressKey = "";

  const safeEmit = event => {
    try { emit?.(event); } catch {}
  };
  const emitProgress = (phase, tool) => {
    const key = `${phase}:${tool || ""}`;
    if (key === lastProgressKey) return;
    lastProgressKey = key;
    safeEmit(tool ? { type: "progress", phase, tool } : { type: "progress", phase });
  };

  try {
    let settlePromise = null;
    const resetIdleTimer = () => {
      if (!settlePromise || settled) return;
      clearTimeout(idleTimer);
      idleTimer = null;
      if (!(Number.isFinite(idleTimeoutMs) && idleTimeoutMs > 0)) return;
      idleTimer = setTimeout(() => {
        if (settled) return;
        settlePromise(null, { text: assistantText, finish: "interrupted", toolsDiscovered: mcpDiscovered });
      }, idleTimeoutMs);
      idleTimer.unref?.();
    };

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
      specs: specList,
      invoke: wrappedInvoke,
      serverName: "penecho-bot",
      handshakeTimeoutMs,
    });

    if (mcp?.ready && typeof mcp.ready.then === "function") {
      if (specList.length > 0) {
        mcp.ready.then(
          () => {
            mcpDiscovered = true;
          },
          err => {
            mcpReadyError = toToolsUnavailableError(err, "PenEcho Bot MCP tool discovery failed.");
            if (settlePromise && !settled && !signal?.aborted) {
              settlePromise(mcpReadyError);
            }
          },
        );
      } else {
        mcp.ready.then(() => {}, () => {});
      }
    }

    // Write manifest (URL + specs, NO secret token) to 0o600 temp file; pass Bearer token via private child env.
    const authHeader = String(mcp.headers?.Authorization || "");
    const bearerToken = authHeader.replace(/^Bearer\s+/i, "");
    const manifestPath = path.join(tempDir, "bot-extension.json");
    fs.writeFileSync(manifestPath, JSON.stringify({
      url: mcp.url,
      serverName: mcp.serverName,
      specs: specList,
    }), { mode: 0o600 });
    try { fs.chmodSync(manifestPath, 0o600); } catch {}

    // Stage image attachments privately inside tempDir for @file references (never visible to Task workers).
    const imageAtArgs = [];
    for (let i = 0; i < normalizedFiles.images.length; i++) {
      const img = normalizedFiles.images[i];
      const ext = path.extname(img.name || "").toLowerCase() || extensionForMime(img.mimeType);
      const imgPath = path.join(tempDir, `image-${i + 1}${ext}`);
      fs.writeFileSync(imgPath, Buffer.from(img.data, "base64"), { mode: 0o600 });
      try { fs.chmodSync(imgPath, 0o600); } catch {}
      imageAtArgs.push(`@${imgPath}`);
    }

    const requestedModel = String(preset?.model || "").trim();
    const requestedEffort = String(preset?.effort || "").trim();
    const promptText = [String(request?.text || "").trim(), ...normalizedFiles.textBlocks].filter(Boolean).join("\n\n");

    let args;
    if (agent === "omp") {
      // omp 19.x loads extensions via native ESM import() and requires an .mjs default export.
      // Stage a tiny 0o600 ESM wrapper in tempDir delegating to our packaged CommonJS extension.js.
      const ompEntryPath = path.join(tempDir, "bot-extension.mjs");
      fs.writeFileSync(
        ompEntryPath,
        `import { createRequire } from "node:module";\nconst ext = createRequire(import.meta.url)(${JSON.stringify(resolvedExtPath)});\nexport default (typeof ext === "function" ? ext : ext.default);\n`,
        { mode: 0o600 },
      );
      try { fs.chmodSync(ompEntryPath, 0o600); } catch {}
      args = [
        ...(Array.isArray(launch.prefixArgs) ? launch.prefixArgs : []),
        "-p",
        "--mode=json",
        "--no-session",
        "--no-tools",
        "--no-extensions",
        "--no-skills",
        ...(helpFlags?.hasNoRules === false ? [] : ["--no-rules"]),
        "--no-context-files",
        ...(helpFlags?.hasNoLsp === false ? [] : ["--no-lsp"]),
        ...(helpFlags?.hasNoTitle === false ? [] : ["--no-title"]),
        "--auto-approve",
        "-e", ompEntryPath,
        ...(requestedModel ? [`--model=${requestedModel}`] : []),
        ...(requestedEffort ? [`--thinking=${requestedEffort}`] : []),
        ...(system ? [`--system-prompt=${String(system)}`] : []),
        "--",
        ...imageAtArgs,
        promptText,
      ];
    } else {
      args = [
        ...(Array.isArray(launch.prefixArgs) ? launch.prefixArgs : []),
        "-p",
        "--mode", "json",
        "--no-session",
        "--no-builtin-tools",
        "--no-extensions",
        ...(helpFlags?.hasNoMcp === false ? [] : ["--no-mcp"]),
        "--no-skills",
        ...(helpFlags?.hasNoPromptTemplates === false ? [] : ["--no-prompt-templates"]),
        ...(helpFlags?.hasNoThemes === false ? [] : ["--no-themes"]),
        "--no-context-files",
        "-e", resolvedExtPath,
        ...(requestedModel ? ["--model", requestedModel] : []),
        ...(requestedEffort ? ["--thinking", requestedEffort] : []),
        ...(system ? ["--system-prompt", String(system)] : []),
        "--",
        ...imageAtArgs,
        promptText,
      ];
    }

    const childEnv = prepareAgentEnv(env, {
      ...(launch.env || {}),
      PENECHO_BOT_EXT_CONFIG: manifestPath,
      PENECHO_BOT_MCP_TOKEN: bearerToken,
    }, { platform: process.platform });
    delete childEnv.PWD;
    delete childEnv.OLDPWD;

    emitProgress("running");

    const outcome = await new Promise((resolve, reject) => {
      settlePromise = (err, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(idleTimer);
        idleTimer = null;
        if (err) reject(err);
        else resolve(val);
      };

      const settleCompleted = () => {
        if (settled || pendingCompletion) return;
        if (specList.length === 0 || mcpDiscovered) {
          settlePromise(null, { text: assistantText, finish: "completed", toolsDiscovered: mcpDiscovered });
          return;
        }
        pendingCompletion = true;
        queueMicrotask(() => {
          pendingCompletion = false;
          if (settled) return;
          if (signal?.aborted) {
            settlePromise(null, { text: assistantText, finish: "cancelled", toolsDiscovered: mcpDiscovered });
            return;
          }
          if (mcpDiscovered) {
            settlePromise(null, { text: assistantText, finish: "completed", toolsDiscovered: true });
            return;
          }
          settlePromise(
            mcpReadyError || botError("BOT_TOOLS_UNAVAILABLE", "Agent finished without discovering PenEcho Bot tools.", 409),
          );
        });
      };

      onAbort = () => settlePromise(null, { text: assistantText, finish: "cancelled", toolsDiscovered: mcpDiscovered });
      if (signal?.aborted) {
        onAbort();
        return;
      }
      if (mcpReadyError) {
        settlePromise(mcpReadyError);
        return;
      }
      signal?.addEventListener?.("abort", onAbort, { once: true });

      try {
        child = spawnFn(launch.command, args, {
          cwd: tempDir,
          env: childEnv,
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        });
      } catch (err) {
        settlePromise(botError("BOT_TOOLS_UNAVAILABLE", `${agent} could not start: ${err.message}`, 409));
        return;
      }

      resetIdleTimer();
      let pending = "";
      const decoder = new StringDecoder("utf8");

      const handleLine = rawLine => {
        const line = String(rawLine || "").trim();
        if (!line || isPiNoiseLine(line)) return;
        let obj;
        try { obj = JSON.parse(line); }
        catch { return; }
        if (!obj || typeof obj !== "object") return;
        sawValidJson = true;
        resetIdleTimer();

        switch (obj.type) {
          case "agent_start":
            emitProgress("running");
            break;
          case "tool_execution_start":
            emitProgress(toolPhaseFor(obj.toolName, obj.args), obj.toolName);
            break;
          case "tool_execution_end":
            break;
          case "message_update": {
            const ev = obj.assistantMessageEvent;
            if (ev?.type === "text_delta" && typeof ev.delta === "string" && ev.delta) {
              streamedInMessage = true;
              assistantText += ev.delta;
              safeEmit({ type: "delta", text: ev.delta });
            }
            break;
          }
          case "message_end": {
            const m = obj.message || {};
            if (m.role !== "assistant") break;
            if (m.stopReason === "error" || m.stopReason === "aborted") {
              lastErrorText = String(m.errorMessage || "Model stopped with error.");
              const classified = classifyProviderError(lastErrorText);
              if (classified) {
                settlePromise(classified);
                return;
              }
            } else {
              const text = piPartsText(m.content);
              if (text && !streamedInMessage) {
                assistantText += text;
                safeEmit({ type: "delta", text });
              }
              lastErrorText = "";
            }
            streamedInMessage = false;
            break;
          }
          case "agent_end": {
            if (obj.isTerminal === false || obj.yielded === false || obj.willContinue === true) break;
            sawAgentEnd = true;
            if (lastErrorText) {
              const classified = classifyProviderError(lastErrorText);
              if (classified) settlePromise(classified);
              else settlePromise(null, { text: assistantText, finish: "failed", toolsDiscovered: mcpDiscovered });
            } else {
              settleCompleted();
            }
            break;
          }
        }
      };

      child.stdout?.on("data", chunk => {
        const text = typeof chunk === "string" ? chunk : decoder.write(chunk);
        const split = takeLines(pending, text);
        pending = split.rest;
        for (const line of split.lines) handleLine(line);
      });
      child.stderr?.on("data", chunk => {
        stderrTail = (stderrTail + String(chunk)).slice(-4000);
      });
      child.stdin?.on("error", () => {});
      child.stdin?.end();
      child.on("error", err => {
        const classified = classifyProviderError(err?.message);
        if (classified) settlePromise(classified);
        else settlePromise(null, { text: assistantText, finish: signal?.aborted ? "cancelled" : "failed", toolsDiscovered: mcpDiscovered });
      });
      child.on("close", code => {
        const tail = pending + decoder.end();
        pending = "";
        if (tail.trim()) handleLine(tail);
        if (settled || pendingCompletion) return;
        if (signal?.aborted) {
          settlePromise(null, { text: assistantText, finish: "cancelled", toolsDiscovered: mcpDiscovered });
          return;
        }
        const errText = lastErrorText || stderrTail;
        const classified = classifyProviderError(errText);
        if (classified) {
          settlePromise(classified);
          return;
        }
        if (code === 0 && (sawAgentEnd || (sawValidJson && assistantText && !lastErrorText))) {
          settleCompleted();
          return;
        }
        settlePromise(null, { text: assistantText, finish: "failed", toolsDiscovered: mcpDiscovered });
      });
    });

    return outcome;
  } catch (err) {
    if (err && typeof err.message === "string" && mcp?.tokenRedactor) {
      err.message = mcp.tokenRedactor(err.message);
    }
    throw err;
  } finally {
    clearTimeout(idleTimer);
    idleTimer = null;
    if (onAbort) signal?.removeEventListener?.("abort", onAbort);
    await terminateProcess(child);
    if (mcp) await mcp.close().catch(() => {});
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
}

function resetCapabilityCache() {
  capabilityCache.clear();
}

module.exports = {
  runClaudeBot,
  claudeBotCapability,
  runPiBot,
  piBotCapability,
  classifyProviderError,
  resetCapabilityCache,
};
