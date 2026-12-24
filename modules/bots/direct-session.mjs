import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import Timer from "@deepseek-ai/cordis-plugin-timer";
import { createUserMessage } from "@deepseek-ai/dsh-llm";
import { SessionId } from "@deepseek-ai/dsh-session";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { installModelSelection } from "@deepseek-ai/dsh-agent";
import {
  mountLoopServices,
  mountPiAi,
  publishPiProviders,
  mountAgentLoop,
  PenEchoCredentials,
} from "../../packages/agent-core/loop.mjs";
import { connectionProfile } from "../../packages/agent-core/connection-profile.mjs";
import { textOutput } from "../../packages/agent-core/text.mjs";
import { mountImages, attachmentContent, normalizeBotAttachments } from "./attachments.mjs";

const DEFAULT_CACHE_TTL_MS = 60000;
const DEFAULT_RESULT_LIMIT = 32000;
const DEFAULT_IDLE_TIMEOUT_MS = 120000;
const READ_ONLY_TOOLS = new Set(["status", "find", "fixture_read"]);
const READ_ONLY_ACTIONS = new Set(["overview", "line", "work", "list", "open", "explain"]);

const QUOTA_RE = /\b(?:429|402|insufficient_quota|rate[_ -]?limit|quota|billing|payment required|usage limit|resource_exhausted|out of credits|credit balance)\b/i;
const CONTEXT_RE = /\b(?:context_length_exceeded|maximum context length|context window|context limit|prompt is too long|too many tokens|input exceeds.*token|token limit)\b/i;

function classifyDirectError(error) {
  if (!error) return null;
  if (error.code === "BOT_QUOTA" || error.code === "BOT_CONTEXT_LIMIT") return error;
  const status = Number(error.status || error.statusCode || error.httpStatus || 0);
  const message = String(error.message || error || "");
  if (status === 429 || status === 402 || QUOTA_RE.test(message)) {
    return Object.assign(new Error(message || "Provider quota or rate limit exceeded."), {
      code: "BOT_QUOTA",
      status: 429,
      cause: error,
    });
  }
  if (CONTEXT_RE.test(message)) {
    return Object.assign(new Error(message || "Conversation exceeded the model context limit."), {
      code: "BOT_CONTEXT_LIMIT",
      status: 413,
      cause: error,
    });
  }
  return null;
}

function clipToolText(text, maxChars = DEFAULT_RESULT_LIMIT, label = "tool result") {
  const s = String(text ?? "");
  if (s.length <= maxChars) return s;
  const reserve = 72;
  if (maxChars <= reserve + 40) return s.slice(0, Math.max(0, maxChars - 1)) + "…";
  const budget = maxChars - reserve;
  const head = Math.ceil(budget * 0.72);
  const tail = budget - head;
  const omitted = s.length - head - tail;
  const note = ` ...[truncated ${omitted} chars of ${label}]... `;
  return (s.slice(0, head) + note + (tail > 0 ? s.slice(-tail) : "")).slice(0, maxChars);
}

function toolPhaseFor(name, args) {
  if (READ_ONLY_TOOLS.has(name)) return "reading";
  if (args && typeof args === "object" && typeof args.do === "string" && READ_ONLY_ACTIONS.has(args.do)) {
    return "reading";
  }
  return "preparing";
}

export function inputSchemaToDshParameters(inputSchema) {
  const props = inputSchema && typeof inputSchema === "object" && inputSchema.properties && typeof inputSchema.properties === "object"
    ? inputSchema.properties
    : {};
  const required = new Set(Array.isArray(inputSchema?.required) ? inputSchema.required : []);
  const out = {};
  for (const [key, spec] of Object.entries(props)) {
    if (!spec || typeof spec !== "object") continue;
    let type = "json";
    if (spec.type === "string" || spec.type === "number" || spec.type === "boolean") {
      type = spec.type;
    } else if (spec.type === "integer") {
      type = "number";
    }
    const entry = { type };
    if (typeof spec.description === "string" && spec.description) entry.description = spec.description;
    if (Array.isArray(spec.enum) && spec.enum.length) entry.enum = [...spec.enum];
    if (required.has(key)) entry.required = true;
    out[key] = entry;
  }
  return out;
}

export function directBotCapability(_preset = {}, options = {}) {
  const hasDirectConn = Boolean(options?.connection && typeof options.connection === "object");
  const source = options?.penechoSource || null;
  const signedIn = source ? source.signedIn?.() !== false : false;
  const hasProvider = hasDirectConn || (signedIn && typeof source?.connection === "function");
  if (!hasProvider) {
    return {
      supported: false,
      transport: null,
      images: false,
      isolation: "enforced",
      reason: "Sign in to PenEcho Cloud to use this agent.",
    };
  }
  return {
    supported: true,
    transport: "direct",
    images: true,
    isolation: "enforced",
  };
}

export function createDirectSessionCache({ ttlMs = DEFAULT_CACHE_TTL_MS } = {}) {
  const entries = new Map();
  const effectiveTtl = Number.isFinite(Number(ttlMs)) && Number(ttlMs) > 0 ? Number(ttlMs) : DEFAULT_CACHE_TTL_MS;

  function evict(key, { dispose = true } = {}) {
    const existing = entries.get(key);
    if (!existing) return null;
    clearTimeout(existing.timer);
    entries.delete(key);
    if (dispose) existing.ctx?.fiber?.dispose?.().catch(() => {});
    return existing;
  }

  return {
    get size() {
      return entries.size;
    },
    has(key) {
      return entries.has(key);
    },
    get(key) {
      return entries.get(key);
    },
    take(key) {
      return evict(key, { dispose: false });
    },
    set(key, entry) {
      evict(key, { dispose: true });
      const record = { ...entry, timer: null };
      record.timer = setTimeout(() => {
        if (entries.get(key) !== record) return;
        entries.delete(key);
        record.ctx?.fiber?.dispose?.().catch(() => {});
      }, effectiveTtl);
      record.timer.unref?.();
      entries.set(key, record);
      return record;
    },
    delete(key) {
      return Boolean(evict(key, { dispose: true }));
    },
    async dispose() {
      const pending = [];
      for (const [key] of [...entries]) {
        const entry = evict(key, { dispose: false });
        if (entry?.ctx?.fiber?.dispose) {
          pending.push(entry.ctx.fiber.dispose().catch(() => {}));
        }
      }
      await Promise.all(pending);
    },
  };
}

function takeFromCache(cache, key) {
  if (!cache) return null;
  if (typeof cache.take === "function") return cache.take(key);
  const existing = cache.get?.(key);
  if (!existing) return null;
  clearTimeout(existing.timer);
  cache.delete?.(key);
  return existing;
}

function putInCache(cache, key, entry, ttlMs = DEFAULT_CACHE_TTL_MS) {
  if (!cache) return false;
  if (typeof cache.take === "function" && typeof cache.set === "function") {
    cache.set(key, entry);
    return true;
  }
  if (typeof cache.set === "function") {
    const timer = setTimeout(() => {
      cache.delete?.(key);
      entry.ctx?.fiber?.dispose?.().catch(() => {});
    }, ttlMs);
    timer.unref?.();
    cache.set(key, { ...entry, timer });
    return true;
  }
  return false;
}

const buildUserMessage = (text, parts = []) =>
  createUserMessage({ content: [{ type: "text", text }, ...parts], source: { kind: "user" } });

export async function runDirectBot({
  request,
  preset = {},
  system = "",
  specs = [],
  invoke,
  emit = null,
  onSteerReady = null,
  penechoSource = null,
  connection = null,
  cache = null,
  tools = null,
  store = null,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  resultLimit = DEFAULT_RESULT_LIMIT,
} = {}) {
  const signal = request?.signal || null;
  if (signal?.aborted) {
    return { text: "", finish: "cancelled" };
  }

  let resolvedConnection = connection;
  if (!resolvedConnection) {
    if (!penechoSource?.connection || penechoSource.signedIn?.() === false) {
      throw Object.assign(new Error("Sign in to PenEcho Cloud to use this agent."), {
        code: "BOT_TOOLS_UNAVAILABLE",
        status: 409,
      });
    }
    resolvedConnection = await penechoSource.connection(preset?.model);
  }
  if (signal?.aborted) {
    return { text: "", finish: "cancelled" };
  }

  const effectiveConnection = preset?.effort
    ? { ...resolvedConnection, effort: preset.effort }
    : resolvedConnection;
  const profile = connectionProfile(effectiveConnection);

  const normalizedFiles = Array.isArray(request?.files) && request.files.length
    ? await normalizeBotAttachments(request.files, {
        store,
        botId: request?.botId || "",
        owner: request?.owner,
        requestId: request?.requestId || "",
        allowedRequestIds: request?.allowedRequestIds || null,
      })
    : { items: [], images: [], textBlocks: [], hasImages: false };

  const hasFiles = normalizedFiles.items.length > 0;
  let directory = hasFiles ? mkdtempSync(join(tmpdir(), "penecho-bot-")) : null;
  let imagesMounted = Boolean(directory);
  const cacheKey = String(request?.botId || "default");

  // Reuse cached clean service ONLY when this request needs no temp attachment directory.
  const cached = !directory ? takeFromCache(cache, cacheKey) : null;
  const ctx = cached?.ctx || new Context();

  let handle = null;
  let failure = null;
  let reusable = null;
  let assistantText = "";
  let timedOut = false;
  let idleTimer = null;
  let callSeq = 0;
  let lastProgressKey = "";
  let acceptingSteer = false;
  let inFlightSteers = 0;
  let needsSteerBreak = false;
  let steeredCount = 0;

  const safeEmit = event => {
    try { emit?.(event); } catch {}
  };
  const emitProgress = (phase, tool) => {
    const key = `${phase}:${tool || ""}`;
    if (key === lastProgressKey) return;
    lastProgressKey = key;
    safeEmit(tool ? { type: "progress", phase, tool } : { type: "progress", phase });
  };

  const cancel = () => {
    try { handle?.agent?.cancel({ kind: "user" }); } catch {}
  };

  const resetIdleTimer = () => {
    clearTimeout(idleTimer);
    idleTimer = null;
    if (!(Number.isFinite(idleTimeoutMs) && idleTimeoutMs > 0)) return;
    idleTimer = setTimeout(() => {
      timedOut = true;
      cancel();
    }, idleTimeoutMs);
    idleTimer.unref?.();
  };

  const toolDefs = Array.isArray(specs) && specs.length
    ? specs.map(spec => ({
        name: spec.name,
        description: spec.description || "",
        parameters: inputSchemaToDshParameters(spec.inputSchema),
      }))
    : (Array.isArray(tools) ? tools : []).map(t => ({
        name: t.name,
        description: t.description || "",
        parameters: t.parameters || {},
      }));

  try {
    let providers = cached?.providers;
    if (directory) await mountImages(ctx, directory);
    if (!cached) {
      await ctx.plugin(Timer);
      await ctx.plugin(PenEchoCredentials);
      await mountLoopServices(ctx, { persona: "You are a PenEcho chat bot." });
      providers = await mountPiAi(ctx);
    }
    ctx.credentials.resolveSecret = ref => (ref === profile.apiKeyEnv ? effectiveConnection.apiKey : undefined);
    publishPiProviders(ctx, providers, {
      [profile.provider]: { ...profile.config, apiKeyEnv: profile.apiKeyEnv },
    });
    if (!cached) await mountAgentLoop(ctx);
    reusable = { ctx, providers };

    const current = {
      provider: profile.provider,
      model: effectiveConnection.apiModel,
      reasoningEffort: profile.reasoningEffort,
    };

    handle = await ctx.agents.create({
      sessionId: SessionId("bot-" + randomUUID()),
      agentOptions: current,
      setup: async agentCtx => {
        if (system) {
          agentCtx.systemPrompt.section({ name: "bot:context", order: 120, text: String(system) });
        }
        installModelSelection(agentCtx, { current, assembled: undefined });
        for (const { name, description, parameters } of toolDefs) {
          agentCtx.tools.register(defineTool({
            name,
            description,
            parameters,
            output: textOutput(),
            async execute(args, toolCtx) {
              resetIdleTimer();
              const callId = String(toolCtx?.callId || toolCtx?.toolCallId || `direct-${++callSeq}`);
              emitProgress(toolPhaseFor(name, args), name);
              try {
                const outcome = await invoke({ callId, name, args });
                return clipToolText(JSON.stringify(outcome ?? { kind: "read", value: null }), resultLimit);
              } catch (error) {
                const payload = {
                  kind: "rejected",
                  code: String(error?.code || "TOOL_ERROR"),
                  message: String(error?.message || "Tool execution failed."),
                };
                return clipToolText(JSON.stringify(payload), resultLimit);
              } finally {
                resetIdleTimer();
              }
            },
          }));
        }
        agentCtx.on("agent/assistant-stream", ({ frame }) => {
          if (frame?.type === "start") {
            if (steeredCount > 0 && assistantText.length > 0 && !/\n\n$/.test(assistantText)) {
              needsSteerBreak = true;
            }
            return;
          }
          if (frame?.type === "chunk" && frame.chunk?.type === "text-delta" && frame.chunk.text) {
            resetIdleTimer();
            if (needsSteerBreak) {
              needsSteerBreak = false;
              const sep = assistantText.endsWith("\n") ? "\n" : "\n\n";
              assistantText += sep;
              safeEmit({ type: "delta", text: sep });
            }
            assistantText += frame.chunk.text;
            safeEmit({ type: "delta", text: frame.chunk.text });
          }
        });
        agentCtx.on("session/event", (_, event) => {
          const { reason } = event?.data || {};
          if (event?.type === "turn/end" && reason?.kind !== "completed") {
            if (reason?.kind !== "cancelled") {
              failure ||= reason?.error || new Error(reason?.kind || "Model failed.");
            }
          }
        });
      },
    });

    if (signal?.aborted) {
      return { text: assistantText, finish: "cancelled" };
    }
    signal?.addEventListener?.("abort", cancel, { once: true });

    const parts = [];
    if (directory) {
      const imageInputFiles = normalizedFiles.images.map(img => ({
        name: img.name,
        data: img.data,
        mediaType: img.mimeType,
      }));
      if (imageInputFiles.length) {
        parts.push(...await attachmentContent(ctx, directory, imageInputFiles));
      }
      for (const block of normalizedFiles.textBlocks) {
        parts.push({ type: "text", text: "\n" + block });
      }
    }

    const liveSteer = async steerInput => {
      if (!acceptingSteer || !handle?.agent || signal?.aborted || timedOut || failure) return false;
      inFlightSteers++;
      try {
        const steerFiles = Array.isArray(steerInput?.files) && steerInput.files.length
          ? await normalizeBotAttachments(steerInput.files, {
              store,
              botId: request?.botId || "",
              owner: steerInput?.owner ?? request?.owner,
              requestId: steerInput?.requestId || "",
            })
          : { items: [], images: [], textBlocks: [], hasImages: false };
        if (!acceptingSteer || !handle?.agent || signal?.aborted || timedOut || failure) return false;
        const steerParts = [];
        if (steerFiles.images.length) {
          if (!directory) {
            directory = mkdtempSync(join(tmpdir(), "penecho-bot-"));
            reusable = null;
          }
          if (!imagesMounted) {
            await mountImages(ctx, directory);
            imagesMounted = true;
          }
          const imageInputFiles = steerFiles.images.map(img => ({
            name: img.name,
            data: img.data,
            mediaType: img.mimeType,
          }));
          steerParts.push(...await attachmentContent(ctx, directory, imageInputFiles));
        }
        for (const block of steerFiles.textBlocks) {
          steerParts.push({ type: "text", text: "\n" + block });
        }
        if (!acceptingSteer || !handle?.agent || signal?.aborted || timedOut || failure) return false;
        steeredCount++;
        resetIdleTimer();
        emitProgress("running");
        handle.agent.steer(buildUserMessage(String(steerInput?.text || ""), steerParts));
        return true;
      } catch {
        return false;
      } finally {
        inFlightSteers = Math.max(0, inFlightSteers - 1);
      }
    };

    acceptingSteer = true;
    try { onSteerReady?.(liveSteer); } catch {}
    emitProgress("running");
    resetIdleTimer();
    handle.agent.followup(buildUserMessage(String(request?.text || ""), parts));
    while (true) {
      await handle.agent.whenIdle();
      if (signal?.aborted || timedOut || failure) break;
      if (inFlightSteers > 0) {
        await new Promise(resolve => {
          const t = setTimeout(resolve, 5);
          t.unref?.();
        });
        continue;
      }
      if (handle.agent.status === "idle") break;
    }
    acceptingSteer = false;
    try { onSteerReady?.(null); } catch {}

    if (signal?.aborted) {
      return { text: assistantText, finish: "cancelled" };
    }
    if (timedOut) {
      return { text: assistantText, finish: "interrupted" };
    }
    if (failure) {
      const classified = classifyDirectError(failure);
      if (classified) throw classified;
      return { text: assistantText, finish: "failed" };
    }
    return { text: assistantText, finish: "completed" };
  } catch (err) {
    if (signal?.aborted || err?.name === "AbortError" || err?.code === "ABORT_ERR") {
      return { text: assistantText, finish: "cancelled" };
    }
    if (timedOut) {
      return { text: assistantText, finish: "interrupted" };
    }
    if (err?.name === "AttachmentError" || err?.code === "INVALID_IMAGE") {
      throw Object.assign(new Error(err.message || "Unsupported or malformed image attachment."), {
        code: "BOT_ATTACHMENT_UNSUPPORTED",
        status: 400,
      });
    }
    if (err?.code === "BOT_QUOTA" || err?.code === "BOT_CONTEXT_LIMIT" || err?.code === "BOT_ATTACHMENT_UNSUPPORTED" || err?.code === "BOT_TOOLS_UNAVAILABLE") {
      throw err;
    }
    const classified = classifyDirectError(err);
    if (classified) throw classified;
    failure ||= err;
    return { text: assistantText, finish: "failed" };
  } finally {
    acceptingSteer = false;
    try { onSteerReady?.(null); } catch {}
    clearTimeout(idleTimer);
    idleTimer = null;
    signal?.removeEventListener?.("abort", cancel);
    if (ctx.credentials) {
      ctx.credentials.resolveSecret = () => undefined;
    }
    let stored = false;
    try {
      await handle?.dispose();
      if (!directory && reusable && !failure && !timedOut && !signal?.aborted && cache) {
        stored = putInCache(cache, cacheKey, reusable);
      }
    } finally {
      if (!stored) {
        await ctx.fiber?.dispose?.().catch(() => {});
      }
      if (directory) {
        try { rmSync(directory, { recursive: true, force: true }); } catch {}
      }
    }
  }
}
