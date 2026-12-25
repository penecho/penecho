import { createRequire } from "node:module";
import { normalizeBotAttachments } from "./attachments.mjs";
import { runDirectBot } from "./direct-session.mjs";

const require = createRequire(import.meta.url);
const { botCapability } = require("./model.js");
const { runAcpBot } = require("./acp-session.js");
const { runCodexBot } = require("./codex-session.js");
const { runClaudeBot, runPiBot, classifyProviderError } = require("./cli-session.js");

const PUBLIC_PHASES = new Set(["running", "reading", "preparing"]);
const VALID_FINISHES = new Set(["completed", "cancelled", "interrupted", "failed"]);
const PASSTHROUGH_ERROR_CODES = new Set([
  "BOT_TOOLS_UNAVAILABLE",
  "BOT_ATTACHMENT_UNSUPPORTED",
  "BOT_ATTACHMENT_INVALID",
  "BOT_ATTACHMENT_MISSING",
  "BOT_OWNER_MISMATCH",
  "BOT_SCOPE",
  "BOT_NO_AGENT",
  "BOT_QUOTA",
  "BOT_CONTEXT_LIMIT",
  "BOT_CONFIG_MISMATCH",
]);

function botError(code, message, status) {
  return Object.assign(new Error(message), { code, status });
}

export { botCapability };
export { classifyProviderError as classifyBotError };

function makePublicEmitter(emit) {
  if (typeof emit !== "function") return () => {};
  return event => {
    if (!event || typeof event !== "object") return;
    if (event.type === "delta") {
      if (typeof event.text === "string" && event.text.length > 0) {
        try { emit({ type: "delta", text: event.text }); } catch {}
      }
      return;
    }
    if (event.type === "progress" && PUBLIC_PHASES.has(event.phase)) {
      const payload = typeof event.tool === "string" && event.tool.trim()
        ? { type: "progress", phase: event.phase, tool: event.tool.trim() }
        : { type: "progress", phase: event.phase };
      try { emit(payload); } catch {}
    }
  };
}

function attachErrorDetail(result, err) {
  if (!err || !result || typeof result !== "object") return result;
  const code = typeof err.code === "string" ? err.code : "";
  const message = typeof err.message === "string" ? err.message : String(err || "");
  if (code || message) {
    Object.defineProperty(result, "error", {
      value: { ...(code ? { code } : {}), ...(message ? { message } : {}) },
      enumerable: false,
      configurable: true,
    });
  }
  return result;
}

function normalizeResult(raw, signal) {
  if (signal?.aborted) {
    return { text: typeof raw?.text === "string" ? raw.text : "", finish: "cancelled" };
  }
  const text = typeof raw?.text === "string" ? raw.text : "";
  const finish = VALID_FINISHES.has(raw?.finish) ? raw.finish : "failed";
  const out = { text, finish };
  if (typeof raw?.toolsDiscovered === "boolean") {
    Object.defineProperty(out, "toolsDiscovered", {
      value: raw.toolsDiscovered,
      enumerable: false,
      configurable: true,
    });
  }
  if (raw?.error) attachErrorDetail(out, raw.error);
  return out;
}

export async function runAgentSession({
  request,
  preset = {},
  system = "",
  specs = [],
  invoke,
  emit = null,
  onSteerReady = null,
  service = null,
  penechoSource = null,
  launch = null,
  cache = null,
  openMcp = null,
  tools = null,
  adapters = null,
  store = null,
  ...rest
} = {}) {
  const agent = String(preset?.runner || preset?.agent || "").trim().toLowerCase();
  let effectiveLaunch = launch;
  if (!effectiveLaunch && agent && typeof service?.agents?.launch === "function") {
    try { effectiveLaunch = service.agents.launch(agent); } catch { effectiveLaunch = null; }
  }
  const effectivePenechoSource = penechoSource || effectiveLaunch?.source || null;

  // 1. Pre-flight capability check BEFORE accepting the message or starting any child process.
  const cap = botCapability(preset, effectiveLaunch, {
    service,
    penechoSource: effectivePenechoSource,
    ...rest,
  });
  if (!cap.supported || !cap.transport) {
    throw botError(
      "BOT_TOOLS_UNAVAILABLE",
      cap.reason || `${preset?.name || agent || "Selected agent"} cannot run with isolated Bot tools.`,
      409,
    );
  }

  // 2. Pre-flight attachment validation & capability check BEFORE accepting the message.
  let effectiveRequest = request || {};
  if (Array.isArray(request?.files) && request.files.length > 0) {
    const normalized = await normalizeBotAttachments(request.files, {
      store,
      botId: request?.botId || "",
      owner: request?.owner,
      requestId: request?.requestId || "",
      allowedRequestIds: request?.allowedRequestIds || null,
    });
    if (normalized.hasImages && cap.images === false) {
      throw botError(
        "BOT_ATTACHMENT_UNSUPPORTED",
        `${preset?.name || agent || "Selected agent"} cannot accept image attachments.`,
        400,
      );
    }
    effectiveRequest = {
      ...request,
      files: normalized.items.map(item => (
        item.kind === "image"
          ? { ...(item.id ? { id: item.id } : {}), name: item.name, mimeType: item.mimeType, data: item.data }
          : { ...(item.id ? { id: item.id } : {}), name: item.name, mimeType: item.mimeType, text: item.text }
      )),
    };
  }

  // 3. Pre-flight cancellation check.
  const signal = effectiveRequest?.signal || null;
  if (signal?.aborted) {
    return { text: "", finish: "cancelled" };
  }

  const publicEmit = makePublicEmitter(emit);
  const adapterInput = {
    request: effectiveRequest,
    preset,
    system,
    specs,
    invoke,
    emit: publicEmit,
    ...(typeof onSteerReady === "function" ? { onSteerReady } : {}),
    service,
    penechoSource: effectivePenechoSource,
    launch: effectiveLaunch,
    cache,
    tools,
    store,
    ...(openMcp ? { openMcp } : {}),
    ...(cap.flags ? { helpFlags: cap.flags } : {}),
    ...(cap.extensionPath ? { extensionPath: cap.extensionPath } : {}),
    ...rest,
  };

  try {
    let result;
    switch (cap.transport) {
      case "direct":
        result = await (adapters?.direct || runDirectBot)(adapterInput);
        break;
      case "acp-mcp":
        result = await (adapters?.acp || runAcpBot)(adapterInput);
        break;
      case "codex-dynamic":
        result = await (adapters?.codex || runCodexBot)(adapterInput);
        break;
      case "claude-mcp":
        result = await (adapters?.claude || runClaudeBot)(adapterInput);
        break;
      case "pi-extension":
        result = await (adapters?.pi || runPiBot)(adapterInput);
        break;
      default:
        throw botError("BOT_TOOLS_UNAVAILABLE", `Unsupported Bot transport "${cap.transport}".`, 409);
    }
    return normalizeResult(result, signal);
  } catch (err) {
    if (PASSTHROUGH_ERROR_CODES.has(err?.code) || (typeof err?.code === "string" && err.code.startsWith("BOT_"))) {
      if (err.code === "BOT_TOOLS_UNAVAILABLE" && !err.status) err.status = 409;
      if (err.code === "BOT_ATTACHMENT_UNSUPPORTED" && !err.status) err.status = 400;
      throw err;
    }
    if (signal?.aborted || err?.name === "AbortError" || err?.code === "ABORT_ERR") {
      return { text: "", finish: "cancelled" };
    }
    const classified = classifyProviderError(err);
    if (classified) throw classified;
    return attachErrorDetail({ text: "", finish: "failed" }, err);
  }
}
