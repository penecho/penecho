import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { runAgentSession } from "./agent-session.mjs";
import { createDirectSessionCache } from "./direct-session.mjs";
import { normalizeBotAttachments } from "./attachments.mjs";

const require = createRequire(import.meta.url);
const { createBotRequests } = require("./requests.js");
const {
  createBotToolSession,
  confirmBotAction,
  createPendingConfirmStore,
} = require("./tool-session.js");
const { isReadOnlyCall } = require("./tools.js");
const { resolveBotPreset, botCapability } = require("./model.js");
const { prompt } = require("./prompt.js");
const Core = require("../../packages/shared/bots-core.js");

const PUBLIC_PHASES = new Set(["queued", "running", "reading", "preparing"]);

const EN_NEGATION_OR_OFFER_RE = /\b(?:not|no|never|cannot|can't|couldn't|could not|didn't|did not|doesn't|does not|don't|do not|won't|will not|wouldn't|would not|unable to|failed to|fail to|refused to|without|should i|can i|would you like|want me to|if you want|i can|let me know)\b/i;
const EN_PASSIVE_CLAIM_RE = /\b(?:tasks?|routines?|schedules?|deployments?|releases?|actions?|branch(?:es)?|pull requests?|prs?)\b(?:\s+\S+){0,3}\s+(?:was|were|has been|have been|is|are|successfully)?\s*(?:created|started|dispatched|launched|scheduled|deleted|removed|merged|pushed|deployed|confirmed)\b/i;
const EN_ACTIVE_CLAIM_RE = /\b(?:i(?:'ve| have)?\s+)?(?:successfully\s+)?(?:created|started|dispatched|launched|scheduled|deleted|removed|merged|pushed|deployed|confirmed)\s+(?:a|an|the|your|this|that|new)?\s*(?:tasks?|routines?|schedules?|deployments?|releases?|branch(?:es)?|pull requests?|prs?|changes?|the\s+action)\b/i;
const EN_WATCH_CLAIM_RE = /\b(?:(?:i(?:'ve| have)?\s+)?(?:successfully\s+)?(?:started|enabled|activated|created|set up|turned on)\s+(?:a\s+|an\s+|the\s+|your\s+|this\s+|that\s+|new\s+)?(?:\S+\s+){0,3}(?:monitoring|monitors?|watch(?:es)?)|(?:task\s+)?(?:monitoring|watch(?:es)?)\s+(?:has\s+(?:been\s+)?|is\s+(?:now\s+)?|was\s+|successfully\s+)?(?:started|enabled|activated|created|active|running|set up|turned on))\b/i;
const ZH_NEGATION_OR_OFFER_RE = /(?:无法|不能|未能|没能|没有|尚未|并未|还没有|未(?:创建|新建|派发|启动|开始|开启|打开|设置|安排|调度|删除|移除|合并|推送|部署|确认|执行)|失败|要不要|需要我|是否要|可以帮你|我可以|请确认)/;
const ZH_ACTIVE_CLAIM_RE = /(?:已|已经)(?:成功)?(?:为您|帮你|替你)?(?:创建|新建|派发|启动|开始|安排|调度|删除|移除|合并|推送|部署|确认|执行)(?:了)?(?:一个|新的|该|此|定时|例行)?(?:任务|定时任务|例行任务|Routine|Task|部署|分支|代码|变更|操作|更改)/i;
const ZH_PASSIVE_CLAIM_RE = /(?:任务|定时任务|例行任务|部署|分支|合并|推送)(?:已|已经)(?:成功)?(?:创建|派发|启动|开始|安排|删除|合并|推送|部署|完成|确认|执行)/;
const ZH_SUCCESS_CLAIM_RE = /(?:任务|定时任务|例行任务|部署|合并|推送)(?:创建|派发|启动|部署|合并|推送|删除)成功/;
const ZH_DEPLOY_CLAIM_RE = /(?:已|已经)(?:成功)?(?:部署|合并|推送)(?:到|至|完成|完毕|了)/;
const ZH_WATCH_CLAIM_RE = /(?:(?:已|已经)(?:成功)?(?:为您|帮你|替你)?(?:开启|打开|启动|开始|创建|新建|设置|建立)(?:了)?[^，。！？\n]{0,16}(?:监控|监测|watch)|(?:任务|进度)?(?:监控|监测|watch)[^，。！？\n]{0,8}(?:已|已经)(?:成功)?(?:开启|打开|启动|开始|创建|生效|运行|启用)|(?:任务|进度)?(?:监控|监测)(?:开启|启动|创建|设置)成功)/i;

function isUnverifiedDispatchClaim(text) {
  if (typeof text !== "string" || !text.trim()) return false;
  const segments = text.match(/[^.!?\n。！？;；]+[.!?\n。！？;；]*/g) || [];
  for (const rawSegment of segments) {
    const trimmed = rawSegment.trim();
    if (!trimmed) continue;
    if (/[?？]$/.test(trimmed)) continue;
    const sentence = trimmed.replace(/[.!?\n。！？;；]+$/, "").trim();
    if (!sentence || /^CALL\s*\{/i.test(sentence)) continue;
    const clauses = sentence.split(/[,，]+/);
    for (const rawClause of clauses) {
      const clause = rawClause.trim();
      if (!clause) continue;
      if (!EN_NEGATION_OR_OFFER_RE.test(clause) && (
        EN_PASSIVE_CLAIM_RE.test(clause) ||
        EN_ACTIVE_CLAIM_RE.test(clause) ||
        EN_WATCH_CLAIM_RE.test(clause)
      )) {
        return true;
      }
      if (!ZH_NEGATION_OR_OFFER_RE.test(clause) && (
        ZH_ACTIVE_CLAIM_RE.test(clause) ||
        ZH_PASSIVE_CLAIM_RE.test(clause) ||
        ZH_SUCCESS_CLAIM_RE.test(clause) ||
        ZH_DEPLOY_CLAIM_RE.test(clause) ||
        ZH_WATCH_CLAIM_RE.test(clause)
      )) {
        return true;
      }
    }
  }
  return false;
}

function botError(code, message, status) {
  return Object.assign(new Error(message), {
    code,
    ...(status ? { status } : {}),
  });
}

function abortError(message = "Request was stopped.") {
  return Object.assign(new Error(message), {
    code: "ABORTED",
    name: "AbortError",
  });
}

function steerAbortError(message = "Superseded by mid-turn steer.") {
  return Object.assign(new Error(message), {
    code: "BOT_STEER_RESTART",
    name: "AbortError",
  });
}

let sharpModule = null;
function loadSharp() {
  if (!sharpModule) sharpModule = require("sharp");
  return sharpModule;
}

async function validatePreFlightAttachments(
  attachments,
  files,
  { store, botId, owner, requestId, preset, capability },
) {
  const combined = [
    ...(Array.isArray(attachments) ? attachments : []),
    ...(Array.isArray(files) ? files : []),
  ];
  if (!combined.length) return;

  const normalized = await normalizeBotAttachments(combined, {
    store,
    botId,
    owner,
    requestId,
  });

  if (normalized.hasImages && capability?.images === false) {
    const label = preset?.name || preset?.runner || preset?.agent || "Selected agent";
    throw botError(
      "BOT_ATTACHMENT_UNSUPPORTED",
      `${label} cannot accept image attachments.`,
      400,
    );
  }

  if (normalized.images.length) {
    const sharp = loadSharp();
    for (const img of normalized.images) {
      try {
        await sharp(Buffer.from(img.data, "base64")).metadata();
      } catch {
        throw botError(
          "BOT_ATTACHMENT_UNSUPPORTED",
          `Unsupported or malformed image attachment "${img.name}".`,
          400,
        );
      }
    }
  }
}

export function createBotEngine(options = {}) {
  const { store, service } = options;
  const directory = options.directory || service?.store?.directory || store?.directory || "";
  const now = options.now || Date.now;

  const ownsRequests = !options.requests;
  const requests = options.requests || createBotRequests({
    directory,
    store,
    now,
    reconcile: options.reconcile,
    steer: true,
  });

  const ownsPendingStore = !options.pendingStore;
  const pendingStore = options.pendingStore || createPendingConfirmStore({
    directory,
    now,
  });

  const ownsCache = !options.cache;
  const cache = options.cache || createDirectSessionCache();

  const getPenechoSource = () =>
    options.penechoSource || service?.agents?.launch?.("penecho")?.source || null;

  const getProjects = () => {
    if (typeof options.projects === "function") return options.projects();
    if (Array.isArray(options.projects)) return options.projects;
    if (Array.isArray(service?.store?.projects)) return service.store.projects;
    return [];
  };

  const getPresets = () => options.presets || service?.presets;

  function safeGetBot(id) {
    try { return store?.get?.(id) || null; }
    catch { return null; }
  }

  function readPendingItems(targetBot) {
    if (typeof service?.botPending?.list !== "function") return [];
    try {
      const res = service.botPending.list(targetBot);
      return Array.isArray(res?.items) ? res.items : [];
    } catch {
      return [];
    }
  }

  function defaultResolveOwner(id, message, bot) {
    if (typeof options.resolveOwner === "function") {
      return String(options.resolveOwner(id, message, bot) ?? "");
    }
    if (options.owner !== undefined && options.owner !== null) {
      return String(options.owner);
    }
    if (typeof options.cloudShare?.botOwner === "function") {
      const cloudOwner = options.cloudShare.botOwner();
      return typeof cloudOwner === "string" ? cloudOwner : "";
    }
    const targetBot = bot || safeGetBot(id);
    if (targetBot && targetBot.scope) {
      const owners = new Set(
        Core.projectsOf(targetBot, getProjects())
          .map(p => p?.cloud?.owner)
          .filter(o => typeof o === "string" && o),
      );
      if (owners.size === 1) return owners.values().next().value;
    }
    return typeof message?.owner === "string" ? message.owner : "";
  }

  function invalidatePendingConfirmations(id, requestId, emit) {
    if (!id || !requestId || typeof pendingStore?.invalidateRequest !== "function") return [];
    const invalidated = pendingStore.invalidateRequest(id, requestId) || [];
    const revised = [];
    for (const entry of invalidated) {
      const msgId = entry?.message?.id;
      let current = null;
      if (msgId && typeof store?.getMessage === "function") {
        try { current = store.getMessage(id, msgId); } catch { current = null; }
      }
      current = current || entry?.message;
      if (!current?.card) continue;
      if (current.card.done && current.card.done !== "sent") continue;
      const next = {
        ...current,
        rev: Math.max((current.rev || 0) + 1, (entry.message?.rev || 0) + 1),
        card: { ...current.card, done: "expired" },
      };
      let saved = next;
      if (typeof store?.append === "function") {
        try { saved = store.append(id, next); } catch { /* Best-effort card expiry on store error. */ }
      }
      revised.push(saved);
      if (typeof emit === "function") {
        try { emit("message", { requestId, message: saved }); } catch {}
      }
    }
    return revised;
  }

  function resolveLaunch(agent) {
    if (options.launch) return options.launch;
    if (agent && typeof service?.agents?.launch === "function") {
      try { return service.agents.launch(agent); }
      catch { return null; }
    }
    return null;
  }

  function preflightCapability(bot) {
    const penechoSource = getPenechoSource();
    const preset = resolveBotPreset(bot, {
      presets: getPresets(),
      penechoSource,
      service,
    });
    const agent = String(preset?.runner || preset?.agent || "").trim().toLowerCase();
    const launch = resolveLaunch(agent);

    let capability;
    if (options.runAgentSession) {
      capability = options.capability || {
        supported: true,
        transport: "custom",
        images: true,
        isolation: "enforced",
      };
    } else {
      if (agent === "penecho" && !options.connection) {
        const src = penechoSource || launch?.source || null;
        if (!src?.connection || src.signedIn?.() === false) {
          throw botError(
            "BOT_NO_AGENT",
            "Sign in to PenEcho Cloud to use this agent.",
            409,
          );
        }
      }
      capability = botCapability(preset, launch, {
        service,
        penechoSource,
        connection: options.connection,
      });
      if (!capability.supported || !capability.transport) {
        throw botError(
          "BOT_TOOLS_UNAVAILABLE",
          capability.reason || `${preset?.name || agent || "Selected agent"} cannot run with isolated Bot tools.`,
          409,
        );
      }
    }

    return { preset, launch, capability, penechoSource };
  }

  async function preflight(bot, { attachments = [], files = [], requestId = "", owner = "" } = {}) {
    const pf = preflightCapability(bot);
    await validatePreFlightAttachments(attachments, files, {
      store,
      botId: bot.id,
      owner,
      requestId,
      preset: pf.preset,
      capability: pf.capability,
    });
    return pf;
  }

  async function confirm(id, confirmId, yes, opts = {}) {
    const currentOwner = opts.owner !== undefined
      ? opts.owner
      : defaultResolveOwner(id, null, safeGetBot(id));
    return confirmBotAction(
      {
        directory,
        service,
        store,
        requests,
        orchestrator: options.orchestrator || service?.orchestrator,
        schedules: options.schedules || service?.schedules,
        monitors: options.monitors !== undefined ? options.monitors : service?.botMonitors,
        canvas: options.canvas,
        pendingStore,
        projects: getProjects,
        owner: currentOwner,
        revision: opts.revision,
        now,
      },
      {
        botId: id,
        confirmId,
        yes,
        owner: currentOwner,
        revision: opts.revision,
      },
    );
  }

  async function send(id, message, { onEvent, signal, beforeStart, resolveOwner, revisionOf, owner: callerOwner } = {}) {
    const bot = store.get(id);
    const input = message && typeof message === "object"
      ? message
      : { text: String(message ?? "") };
    const requestId = typeof input.id === "string" && input.id ? input.id : randomUUID();
    const normalizedMessage = { ...input, id: requestId };

    const effectiveResolveOwner = (botId, msg, botObj) => {
      if (typeof resolveOwner === "function") return String(resolveOwner(botId, msg, botObj) ?? "");
      if (callerOwner !== undefined && callerOwner !== null) return String(callerOwner);
      return defaultResolveOwner(botId, msg, botObj);
    };
    const owner = effectiveResolveOwner(id, normalizedMessage, bot);

    // Skip pre-flight only if this requestId is already known (let requests.submit handle replay or conflict).
    const existingReq = requests.getRequest(id, requestId);
    if (!existingReq) {
      const pf = preflightCapability(bot);
      const hasInputs = (Array.isArray(normalizedMessage.attachments) && normalizedMessage.attachments.length > 0)
        || (Array.isArray(normalizedMessage.files) && normalizedMessage.files.length > 0);
      if (hasInputs) {
        await validatePreFlightAttachments(normalizedMessage.attachments, normalizedMessage.files, {
          store,
          botId: bot.id,
          owner,
          requestId,
          preset: pf.preset,
          capability: pf.capability,
        });
        if (signal?.aborted) throw abortError();
      }
    }

    let executed = false;
    let sawTerminalEvent = false;
    const wrappedOnEvent = typeof onEvent === "function"
      ? (type, data) => {
          const payload = data && typeof data === "object"
            ? { ...data, requestId: data.requestId || requestId }
            : { requestId };
          if (type === "done" || type === "error") sawTerminalEvent = true;
          onEvent(type, payload);
        }
      : undefined;

    let admittedPreflight = null;
    const combinedBeforeStart = async ctx => {
      if (typeof beforeStart === "function") await beforeStart(ctx);
      admittedPreflight = await preflight(store.get(id), {
        attachments: ctx.attachments,
        files: ctx.files,
        requestId: ctx.requestId,
        owner: ctx.owner,
      });
    };

    const result = await requests.submit(
      id,
      normalizedMessage,
      {
        steer: true,
        signal,
        onEvent: wrappedOnEvent,
        beforeStart: combinedBeforeStart,
        resolveOwner: effectiveResolveOwner,
        revisionOf,
      },
      async (request, emit, control) => {
        executed = true;
        const currentBot = store.get(id);
        const pf = admittedPreflight || await preflight(currentBot, {
          files: request.files,
          requestId: request.requestId,
          owner: request.owner,
        });

        let lastProgressKey = "running:";
        const emitProgress = (phase, tool, extra = null) => {
          if (!PUBLIC_PHASES.has(phase)) return;
          const cleanTool = typeof tool === "string" && tool.trim() ? tool.trim() : "";
          const key = extra ? "" : `${phase}:${cleanTool}`;
          if (key && key === lastProgressKey) return;
          lastProgressKey = key;
          emit("progress", {
            phase,
            ...(cleanTool ? { tool: cleanTool } : {}),
            ...(extra && typeof extra === "object" ? extra : {}),
          });
        };

        emit("typing", {});

        const postedMessages = [];
        let toolLoopInterrupted = null;

        const toolEmit = (eventName, data) => {
          if (eventName === "message" && data?.message) {
            postedMessages.push(data.message);
            emit("message", { message: data.message });
            return;
          }
          if (eventName === "progress" && data && PUBLIC_PHASES.has(data.phase)) {
            emitProgress(data.phase, data.tool);
            return;
          }
          if (eventName === "interrupted" && data?.code) {
            toolLoopInterrupted = data;
          }
        };

        const toolSession = createBotToolSession({
          request,
          directory,
          service,
          store,
          requests,
          orchestrator: options.orchestrator || service?.orchestrator,
          schedules: options.schedules || service?.schedules,
          monitors: options.monitors !== undefined ? options.monitors : service?.botMonitors,
          canvas: options.canvas,
          emit: toolEmit,
          bot: currentBot,
          projects: getProjects,
          pendingStore,
          now,
        });

        let reply = "";
        const agentEmit = event => {
          if (!event || typeof event !== "object") return;
          if (event.type === "delta" && typeof event.text === "string" && event.text.length > 0) {
            reply += event.text;
            emit("delta", { text: event.text });
            return;
          }
          if (event.type === "progress" && PUBLIC_PHASES.has(event.phase)) {
            emitProgress(event.phase, event.tool);
          }
        };

        const trackedInvoke = async ({ callId, name, args } = {}) => {
          if (name) {
            const phase = isReadOnlyCall(name, args && typeof args === "object" ? args : {})
              ? "reading"
              : "preparing";
            emitProgress(phase, name);
          }
          return toolSession.invoke({ callId, name, args });
        };

        const sessionRunner = options.runAgentSession || runAgentSession;

        const steeredInputs = [];
        const pendingFallbackSteers = [];
        let liveSteerFn = null;
        let steerDeliveryChain = Promise.resolve();
        let attemptController = null;
        let supersededForSteer = false;
        let sessionLoopActive = true;

        const buildSteeredAttempt = () => {
          const allTurnMessages = [
            { requestId: request.requestId, text: request.text, files: request.files, userMessage: null },
            ...steeredInputs,
          ];
          const latest = allTurnMessages.at(-1);
          const priorInTurn = allTurnMessages.slice(0, -1).map(m => (
            m.userMessage || { id: m.requestId, role: "user", text: m.text }
          ));
          const combinedHistory = Object.freeze([
            ...(Array.isArray(request.history) ? request.history : []),
            ...priorInTurn,
          ]);
          const allFiles = [];
          const seenFileIds = new Set();
          for (const m of allTurnMessages) {
            for (const f of m.files || []) {
              const key = f?.id || `${f?.name}:${allFiles.length}`;
              if (seenFileIds.has(key)) continue;
              seenFileIds.add(key);
              allFiles.push(f);
            }
          }
          const allowedRequestIds = new Set([
            request.requestId,
            ...steeredInputs.map(s => s.requestId).filter(Boolean),
          ]);
          const attemptBot = safeGetBot(id) || currentBot;
          return {
            attemptRequest: Object.freeze({
              ...request,
              text: latest.text,
              files: Object.freeze(allFiles),
              history: combinedHistory,
              allowedRequestIds,
              steeredMessages: Object.freeze(steeredInputs.map(s => Object.freeze({
                requestId: s.requestId,
                text: s.text,
                files: s.files,
              }))),
            }),
            attemptSystem: prompt(attemptBot, getProjects(), combinedHistory, readPendingItems(attemptBot)),
          };
        };

        const handleSteer = steerInput => {
          steeredInputs.push(steerInput);
          toolSession.addSteer(steerInput);
          toolLoopInterrupted = null;

          if (!attemptController && typeof liveSteerFn !== "function") {
            pendingFallbackSteers.push(steerInput);
            return;
          }

          steerDeliveryChain = steerDeliveryChain.then(async () => {
            if (!sessionLoopActive || request.signal.aborted) return;
            if (typeof liveSteerFn === "function") {
              let accepted = false;
              try {
                accepted = Boolean(await liveSteerFn(steerInput));
              } catch {
                accepted = false;
              }
              if (accepted) return;
            }
            pendingFallbackSteers.push(steerInput);
            if (attemptController && !attemptController.signal.aborted) {
              supersededForSteer = true;
              attemptController.abort(steerAbortError());
            }
          });
        };
        control?.onSteer?.(handleSteer);

        let activeAttemptRequest = request;
        let activeSystem = prompt(currentBot, getProjects(), request.history, readPendingItems(currentBot));
        let sessionResult = null;
        let sessionError = null;
        const onRequestAbort = () => {
          invalidatePendingConfirmations(id, request.requestId, emit);
        };
        request.signal.addEventListener("abort", onRequestAbort, { once: true });
        try {
          while (true) {
            if (pendingFallbackSteers.length > 0) {
              pendingFallbackSteers.length = 0;
              const rebuilt = buildSteeredAttempt();
              activeAttemptRequest = rebuilt.attemptRequest;
              activeSystem = rebuilt.attemptSystem;
            }
            supersededForSteer = false;
            attemptController = new AbortController();
            const onParentAbort = () => attemptController.abort(request.signal.reason || abortError());
            if (request.signal.aborted) {
              onParentAbort();
            } else {
              request.signal.addEventListener("abort", onParentAbort, { once: true });
            }

            const attemptRequestWithSignal = Object.freeze({
              ...activeAttemptRequest,
              signal: attemptController.signal,
            });

            reply = "";
            sessionResult = null;
            sessionError = null;
            liveSteerFn = null;

            try {
              sessionResult = await sessionRunner({
                request: attemptRequestWithSignal,
                preset: pf.preset,
                system: activeSystem,
                specs: toolSession.specs,
                invoke: trackedInvoke,
                emit: agentEmit,
                onSteerReady: fn => {
                  liveSteerFn = typeof fn === "function" ? fn : null;
                },
                service,
                penechoSource: pf.penechoSource,
                launch: pf.launch,
                cache,
                store,
                ...(options.connection ? { connection: options.connection } : {}),
                ...(options.adapters ? { adapters: options.adapters } : {}),
                ...(options.openMcp ? { openMcp: options.openMcp } : {}),
                ...(options.idleTimeoutMs != null ? { idleTimeoutMs: options.idleTimeoutMs } : {}),
                ...(options.handshakeTimeoutMs != null ? { handshakeTimeoutMs: options.handshakeTimeoutMs } : {}),
              });
            } catch (err) {
              sessionError = err;
            } finally {
              liveSteerFn = null;
              request.signal.removeEventListener("abort", onParentAbort);
              attemptController = null;
            }

            await steerDeliveryChain;
            if (request.signal.aborted) break;

            if (supersededForSteer || pendingFallbackSteers.length > 0) {
              pendingFallbackSteers.length = 0;
              const rebuilt = buildSteeredAttempt();
              activeAttemptRequest = rebuilt.attemptRequest;
              activeSystem = rebuilt.attemptSystem;
              emitProgress("running", "", { reset: true });
              continue;
            }

            if (control?.hasPendingSteers?.()) continue;
            control?.seal?.();
            break;
          }
        } finally {
          sessionLoopActive = false;
          liveSteerFn = null;
          request.signal.removeEventListener("abort", onRequestAbort);
          toolSession.close();
        }

        const steeredIds = steeredInputs.map(s => s.requestId).filter(Boolean);
        const answeredIds = steeredIds.length ? [request.requestId, ...steeredIds] : undefined;

        const outcomes = toolSession.outcomes();
        const verifiedWrites = outcomes.filter(o => o.kind === "applied" || o.kind === "pending");
        const uncertainOutcomes = outcomes.filter(o => o.kind === "uncertain");
        const pendingCardMessages = postedMessages.filter(
          m => m.card?.type === "confirm" && !m.card?.done,
        );
        const appliedCardMessages = postedMessages.filter(
          m => m.card && m.card.type !== "confirm",
        );

        const finish = request.signal.aborted
          ? "cancelled"
          : (sessionError ? "failed" : (sessionResult?.finish || "failed"));

        // 1. User cancellation always wins and never emits false completion.
        if (finish === "cancelled" || request.signal.aborted) {
          invalidatePendingConfirmations(id, request.requestId, emit);
          const err = abortError();
          emit("error", { code: err.code, message: err.message });
          throw err;
        }

        // 2. Uncertain write outcomes must be reported accurately so no duplicate retry runs silently.
        if (uncertainOutcomes.length > 0) {
          const lastUncertain = uncertainOutcomes.at(-1);
          const err = botError(
            "BOT_WRITE_UNCERTAIN",
            lastUncertain.message || "The action was interrupted before its result was recorded. Check existing Tasks before retrying.",
          );
          emit("error", { code: err.code, message: err.message });
          throw err;
        }

        // 2b. Tool discovery must complete when tools are offered; never treat undiscovered sessions as completed.
        if (!sessionError && toolSession.specs.length > 0 && sessionResult?.toolsDiscovered === false) {
          const err = botError(
            "BOT_TOOLS_UNAVAILABLE",
            "Tool discovery did not complete before the agent finished.",
            409,
          );
          emit("error", { code: err.code, message: err.message });
          throw err;
        }

        const rawText = reply || (typeof sessionResult?.text === "string" ? sessionResult.text : "");
        const finalText = rawText.trim();

        // 3. A pending confirmation card can conclude its request cleanly WITHOUT another model call
        //    even if the agent stops with no prose or disconnects after emitting the pending card.
        if (pendingCardMessages.length > 0) {
          if (!sessionError && finish === "completed" && finalText) {
            if (!reply && finalText) emit("delta", { text: rawText });
            const msg = store.append(id, {
              role: "bot",
              text: rawText,
              requestId: request.requestId,
              replyTo: request.requestId,
              ...(answeredIds ? { answeredIds } : {}),
            });
            emit("message", { message: msg });
            emit("done", { messageId: msg.id, pending: true });
            return { message: msg, pending: true, outcomes, ...(answeredIds ? { answeredIds } : {}) };
          }
          const pendingCardMsg = pendingCardMessages.at(-1);
          emit("done", { messageId: pendingCardMsg.id, pending: true });
          return { message: pendingCardMsg, pending: true, outcomes, ...(answeredIds ? { answeredIds } : {}) };
        }

        // 4. Provider error or transport failure / interruption.
        //    Committed cards (already appended & emitted) remain intact; never claim clean success.
        if (sessionError || finish === "failed" || finish === "interrupted") {
          const detail = sessionError || sessionResult?.error || null;
          const defaultCode = finish === "interrupted" ? "BOT_INTERRUPTED" : "BOT_PROVIDER_ERROR";
          const code = detail?.code || (toolLoopInterrupted?.code && finish === "interrupted" ? toolLoopInterrupted.code : defaultCode);
          const defaultMessage = appliedCardMessages.length > 0
            ? (finish === "interrupted"
              ? "Response interrupted after committing an action."
              : "Agent failed after committing an action.")
            : (finish === "interrupted"
              ? "The agent connection was interrupted before completing the request."
              : "Agent failed to complete the request.");
          const err = sessionError && sessionError instanceof Error
            ? Object.assign(sessionError, { code: sessionError.code || code })
            : botError(code, detail?.message || defaultMessage, detail?.status);
          emit("error", {
            code: err.code,
            message: err.message,
            ...(appliedCardMessages.length ? { committedCardIds: appliedCardMessages.map(m => m.id) } : {}),
          });
          throw err;
        }

        // 5. Completed session: emit final prose (or conclude with committed card if no prose).
        if (!finalText) {
          if (appliedCardMessages.length > 0) {
            const cardMsg = appliedCardMessages.at(-1);
            emit("done", { messageId: cardMsg.id });
            return { message: cardMsg, outcomes, ...(answeredIds ? { answeredIds } : {}) };
          }
          const code = toolLoopInterrupted?.code || "BOT_EMPTY_REPLY";
          const msg = toolLoopInterrupted
            ? "Stopped repeated unchanged reads without an answer."
            : "The model returned no answer.";
          const err = botError(code, msg);
          emit("error", { code: err.code, message: err.message });
          throw err;
        }

        if (
          verifiedWrites.length === 0 &&
          appliedCardMessages.length === 0 &&
          pendingCardMessages.length === 0 &&
          isUnverifiedDispatchClaim(finalText)
        ) {
          const err = botError(
            "BOT_UNVERIFIED_DISPATCH",
            "The agent claimed a Task or action succeeded without any verified PenEcho tool receipt.",
          );
          emit("error", { code: err.code, message: err.message });
          throw err;
        }

        if (!reply && rawText) {
          emit("delta", { text: rawText });
        }
        const finalMessage = store.append(id, {
          role: "bot",
          text: rawText,
          requestId: request.requestId,
          replyTo: request.requestId,
          ...(answeredIds ? { answeredIds } : {}),
        });
        emit("message", { message: finalMessage });
        emit("done", { messageId: finalMessage.id });
        return { message: finalMessage, outcomes, ...(answeredIds ? { answeredIds } : {}) };
      },
    );

    // Settled/pending replay for a duplicate requestId: emit terminal events to attached SSE listener.
    if (!executed && wrappedOnEvent && !sawTerminalEvent) {
      if (result?.message) wrappedOnEvent("message", { message: result.message });
      wrappedOnEvent("done", {
        messageId: result?.message?.id,
        ...(result?.pending ? { pending: true } : {}),
      });
    }

    return result;
  }

  function stop(id, requestId) {
    const stopped = requests.stop(id, requestId);
    if (requestId) {
      let status = stopped ? "cancelled" : "";
      if (!status) {
        try { status = requests.getRequest?.(id, requestId)?.status || ""; }
        catch { status = ""; }
      }
      if (stopped || status === "cancelled") {
        invalidatePendingConfirmations(id, requestId);
      }
    }
    return stopped;
  }

  function busy(id) {
    return requests.busy(id);
  }

  function close() {
    if (ownsRequests) requests.close();
    if (ownsPendingStore) pendingStore.close();
    if (ownsCache) cache.dispose().catch(() => {});
  }

  return { send, confirm, stop, busy, close };
}
