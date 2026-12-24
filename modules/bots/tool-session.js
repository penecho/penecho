"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { writeAtomic } = require("../projects/store.js");
const { labelOf } = require("../schedules/schedules.js");
const { botTools, dispatchActions, toolSpecs, validateToolArgs, isReadOnlyCall } = require("./tools.js");
const { taskBrief, unresolved, UNRESOLVED } = require("./prompt.js");

const CONFIRM_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_READ_PAYLOAD_CHARS = 32000;
const MAX_SEEN_READS = 500;
const MAX_TIMEOUT_MS = 2_147_483_647;
const UUID_RE = /^[0-9a-f-]{36}$/i;
const BOT_ID_RE = /^(?:p-[^/\\:\0]+|canvases|penecho|b-[0-9a-f]{12})$/;
const FILE_ID_RE = /^[0-9a-f-]{36}(?:\.[a-z0-9]{1,10})?$/i;

const CLEAN_REJECTION_CODES = new Set([
  "ABORTED",
  "ARCHIVED",
  "ATTACHMENT_COPY_FAILED",
  "BAD_AGENT",
  "BAD_KIND",
  "BAD_SCOPE",
  "BAD_WHEN",
  "BOT_ATTACHMENT_INVALID",
  "BOT_ATTACHMENT_MISSING",
  "BOT_BAD_ACTION",
  "BOT_INVALID_ARGS",
  "BOT_NO_AGENT",
  "BOT_NOT_FOUND",
  "BOT_SCOPE",
  "BOT_UNKNOWN_TOOL",
  "BUSY",
  "CANNOT_RUN",
  "CONFIRM_NEEDS_CLICK",
  "CONFLICT",
  "DUPLICATE_FILE",
  "EMPTY",
  "MISSING_UPLOAD",
  "NO_BRANCH",
  "NO_QUESTION",
  "NOT_AN_OPTION",
  "NOT_FOUND",
  "NOT_ORCHESTRATOR",
  "NOT_PENDING",
  "NOT_YOURS",
  "PERSONS_QUESTION",
  "STALE",
  "STALE_QUESTION",
  "STEER_UNAVAILABLE",
  "WHICH",
]);

const storeFallbackPending = new WeakMap();

function makeError(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}

function stableJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  return "{" + Object.keys(value).sort().filter(k => value[k] !== undefined)
    .map(k => JSON.stringify(k) + ":" + stableJson(value[k])).join(",") + "}";
}

function sha256(text) {
  return crypto.createHash("sha256").update(String(text)).digest("hex");
}

function hasText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function mutationFingerprint(name, args, files = []) {
  return sha256(stableJson({ name, args, files:Array.isArray(files) ? files : [] }));
}

function canonicalizeMutationArgs(name, args, targetProjectId = "") {
  const out = structuredClone({
    ...args,
    ...(targetProjectId ? { project:targetProjectId } : {}),
  });
  delete out.projectId;
  if (name === "task" && dispatchActions.includes(out.do)) {
    if (hasText(out.text) && !hasText(out.task)) {
      out.task = out.text;
      delete out.text;
    } else if (out.text !== undefined && !hasText(out.text)) {
      delete out.text;
    }
    if (out.run === true) {
      delete out.run;
    }
  }
  return out;
}

function confirmCardsMatch(displayed, saved) {
  if (!displayed || !saved || typeof displayed !== "object" || typeof saved !== "object") return false;
  return (
    (displayed.type ?? "") === (saved.type ?? "") &&
    (displayed.confirmId ?? "") === (saved.confirmId ?? "") &&
    (displayed.title ?? "") === (saved.title ?? "") &&
    (displayed.detail ?? "") === (saved.detail ?? "") &&
    (displayed.projectId ?? "") === (saved.projectId ?? "") &&
    (displayed.state ?? "") === (saved.state ?? "") &&
    (displayed.requestId ?? "") === (saved.requestId ?? "")
  );
}

function mutationOperationId(request, name, fingerprint) {
  return "op-" + sha256(`${request.botId}:${request.requestId}:${name}:${fingerprint}`).slice(0, 24);
}

function clipString(text, maxChars) {
  const s = String(text ?? "");
  if (s.length <= maxChars) return s;
  const reserve = 48;
  if (maxChars <= reserve + 20) return s.slice(0, Math.max(0, maxChars - 1)) + "…";
  const budget = maxChars - reserve;
  const head = Math.ceil(budget * 0.72);
  const tail = budget - head;
  const omitted = s.length - head - tail;
  return s.slice(0, head) + ` ...[truncated ${omitted} chars]... ` + (tail > 0 ? s.slice(-tail) : "");
}

function boundReadValue(value, maxChars = MAX_READ_PAYLOAD_CHARS) {
  let serialized;
  try { serialized = JSON.stringify(value); }
  catch { return value; }
  if (!serialized || serialized.length <= maxChars) return value;

  let clipped = false;
  function walk(node, strBudget) {
    if (typeof node === "string") {
      if (node.length > strBudget) {
        clipped = true;
        return clipString(node, strBudget);
      }
      return node;
    }
    if (Array.isArray(node)) return node.map(item => walk(item, strBudget));
    if (node && typeof node === "object") {
      const out = {};
      for (const [k, v] of Object.entries(node)) out[k] = walk(v, strBudget);
      return out;
    }
    return node;
  }

  for (const strBudget of [8000, 2000, 500, 120]) {
    clipped = false;
    const candidate = walk(value, strBudget);
    const wrapped = candidate && typeof candidate === "object" && !Array.isArray(candidate)
      ? { ...candidate, ...(clipped ? { truncated:true } : {}) }
      : candidate;
    if ((JSON.stringify(wrapped) || "").length <= maxChars) return wrapped;
  }
  return {
    truncated:true,
    preview:clipString(serialized, maxChars - 64),
  };
}

function normalizeFileIds(files) {
  if (!Array.isArray(files) || !files.length) return [];
  const out = [];
  const seen = new Set();
  for (const item of files) {
    const id = typeof item === "string" ? item : (item && typeof item === "object" && typeof item.id === "string" ? item.id : "");
    if (!FILE_ID_RE.test(id)) {
      throw makeError("BOT_ATTACHMENT_INVALID", "Invalid attachment reference.", 400);
    }
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function resolveBotFiles({ botId, owner = "", requestId = "", allowedRequestIds = null, fileIds = [], store, directory = "" }) {
  if (!fileIds.length) return [];
  if (typeof botId !== "string" || !BOT_ID_RE.test(botId)) {
    throw makeError("BOT_SCOPE", "Invalid bot identity for attachment access.", 403);
  }
  const baseDir = store?.directory || directory;
  const botAttachDir = baseDir ? path.resolve(baseDir, "bots", "attachments", botId) : "";
  let realAttachDir = "";
  if (botAttachDir) {
    try { realAttachDir = fs.realpathSync(botAttachDir); }
    catch { realAttachDir = ""; }
  }
  const resolved = [];
  for (const fileId of fileIds) {
    if (!FILE_ID_RE.test(fileId)) {
      throw makeError("BOT_ATTACHMENT_INVALID", "Invalid attachment reference.", 400);
    }
    let fullPath = "";
    if (typeof store?.resolveAttachment === "function") {
      const meta = store.resolveAttachment(botId, fileId);
      if (!meta) throw makeError("BOT_ATTACHMENT_MISSING", "Attached file is unavailable.", 404);
      if (typeof meta === "string") {
        fullPath = meta;
      } else {
        if (meta.botId && meta.botId !== botId) throw makeError("BOT_SCOPE", "Attached file does not belong to this bot.", 403);
        if (meta.owner && owner !== meta.owner) throw makeError("BOT_OWNER_MISMATCH", "Attached file owner mismatch.", 403);
        if (meta.requestId) {
          const allowed = allowedRequestIds instanceof Set
            ? allowedRequestIds.has(meta.requestId)
            : (!requestId || meta.requestId === requestId);
          if (!allowed) throw makeError("BOT_SCOPE", "Attached file belongs to a different request.", 403);
        }
        fullPath = typeof meta.path === "string" ? meta.path : "";
      }
    } else if (typeof store?.attachmentPath === "function") {
      fullPath = store.attachmentPath(botId, fileId) || "";
    } else {
      if (typeof store?.readAttachment === "function") {
        const readable = store.readAttachment(botId, fileId);
        if (!readable) throw makeError("BOT_ATTACHMENT_MISSING", "Attached file is unavailable.", 404);
      }
      if (!botAttachDir) throw makeError("BOT_ATTACHMENT_MISSING", "Attachment storage directory is unavailable.", 404);
      fullPath = path.resolve(botAttachDir, fileId);
    }
    if (!fullPath || !path.isAbsolute(fullPath)) {
      throw makeError("BOT_ATTACHMENT_MISSING", "Attached file could not be resolved.", 404);
    }
    let realFull;
    try {
      realFull = fs.realpathSync(fullPath);
      const stat = fs.statSync(realFull);
      if (!stat.isFile()) throw new Error("Not a file.");
    } catch {
      throw makeError("BOT_ATTACHMENT_MISSING", "Attached file is missing or unreadable.", 404);
    }
    if (realAttachDir && !realFull.startsWith(realAttachDir + path.sep)) {
      throw makeError("BOT_SCOPE", "Attached file path escapes bot storage.", 403);
    }
    resolved.push(realFull);
  }
  return resolved;
}

function createMemoryRequests() {
  const entries = new Map();
  return {
    claim(request, operationId, fingerprint) {
      const key = `${request.botId}:${request.requestId}:${operationId}`;
      const existing = entries.get(key);
      if (!existing) {
        entries.set(key, { state:"in_flight", fingerprint, result:null });
        return { state:"claimed" };
      }
      if (existing.fingerprint !== fingerprint) return { state:"conflict" };
      if (existing.state === "settled") return { state:"settled", result:existing.result };
      return { state:"uncertain" };
    },
    settle(request, operationId, result) {
      const key = `${request.botId}:${request.requestId}:${operationId}`;
      const existing = entries.get(key);
      if (existing) {
        existing.state = "settled";
        existing.result = result;
      } else {
        entries.set(key, { state:"settled", fingerprint:"", result });
      }
    },
    getUnresolvedOperation(botId, requestId) {
      const prefix = `${botId}:${requestId}:`;
      for (const [key, entry] of entries.entries()) {
        if (!key.startsWith(prefix)) continue;
        if (entry.state !== "settled") {
          return { operationId:key.slice(prefix.length), state:entry.state, fingerprint:entry.fingerprint };
        }
      }
      return null;
    },
  };
}

function createPendingConfirmStore({ directory = "", now = Date.now } = {}) {
  const root = directory ? path.join(directory, "bots", "pending") : "";
  const memory = new Map();
  const timers = new Map();

  function clearTimer(key) {
    const timer = timers.get(key);
    if (timer) {
      clearTimeout(timer);
      timers.delete(key);
    }
  }

  function read(key) {
    if (typeof key !== "string" || !UUID_RE.test(key)) return null;
    if (!root) return memory.get(key) || null;
    try { return JSON.parse(fs.readFileSync(path.join(root, key), "utf8")); }
    catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }

  function remove(key) {
    clearTimer(key);
    if (!root) {
      memory.delete(key);
      return;
    }
    if (typeof key !== "string" || !UUID_RE.test(key)) return;
    try { fs.unlinkSync(path.join(root, key)); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }

  if (root) {
    let keys = [];
    try { keys = fs.readdirSync(root); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    const current = now();
    for (const key of keys) {
      if (!UUID_RE.test(key)) continue;
      try {
        const entry = read(key);
        if (entry && !(entry.until > current)) remove(key);
      } catch { /* Leave unreadable files alone during best-effort startup sweep. */ }
    }
  }

  function save(key, entry) {
    if (typeof key !== "string" || !UUID_RE.test(key)) {
      throw makeError("BOT_INVALID_ARGS", "Invalid confirmation id.", 400);
    }
    const copy = structuredClone(entry);
    if (root) writeAtomic(path.join(root, key), JSON.stringify(copy), { mode:0o600 });
    else memory.set(key, copy);
    clearTimer(key);
    const delay = Math.max(0, Math.min(Number(copy.until || 0) - now(), MAX_TIMEOUT_MS));
    if (delay > 0) {
      const timer = setTimeout(() => {
        timers.delete(key);
        const currentEntry = read(key);
        if (currentEntry && !(currentEntry.until > now())) {
          try { remove(key); }
          catch { /* Expiry is also enforced on take. */ }
        }
      }, delay);
      timer.unref();
      timers.set(key, timer);
    }
    return copy;
  }

  function take(botId, key) {
    const entry = read(key);
    if (!entry) return { ok:false, reason:"not_found" };
    const ownerBot = entry.botId || entry.id || "";
    if (ownerBot !== botId) return { ok:false, reason:"not_found" };
    // Atomic claim before any await: prevents double-click replay.
    remove(key);
    if (entry.bound !== true || !entry.botId || !entry.requestId || !entry.fingerprint || typeof entry.name !== "string" || !entry.args || typeof entry.args !== "object") {
      return { ok:false, reason:"legacy", entry };
    }
    if (!(entry.until > now())) {
      return { ok:false, reason:"expired", entry };
    }
    return { ok:true, entry };
  }

  function invalidateRequest(botId, requestId) {
    if (!botId || !requestId) return [];
    const invalidated = [];
    if (!root) {
      for (const [key, entry] of [...memory.entries()]) {
        const ownerBot = entry?.botId || entry?.id || "";
        if (ownerBot === botId && entry?.requestId === requestId) {
          remove(key);
          invalidated.push(structuredClone(entry));
        }
      }
      return invalidated;
    }
    let keys = [];
    try { keys = fs.readdirSync(root); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    for (const key of keys) {
      if (!UUID_RE.test(key)) continue;
      let entry;
      try { entry = read(key); }
      catch { continue; }
      if (!entry) continue;
      const ownerBot = entry.botId || entry.id || "";
      if (ownerBot === botId && entry.requestId === requestId) {
        remove(key);
        invalidated.push(entry);
      }
    }
    return invalidated;
  }

  function close() {
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  }

  return { save, get:read, remove, take, invalidateRequest, close };
}

function resolvePendingStore(deps) {
  if (deps.pendingStore) return { pendingStore:deps.pendingStore, owned:false };
  const directory = deps.directory || deps.service?.store?.directory || "";
  if (directory) {
    return { pendingStore:createPendingConfirmStore({ directory, now:deps.now || Date.now }), owned:true };
  }
  if (deps.store && typeof deps.store === "object") {
    let fallback = storeFallbackPending.get(deps.store);
    if (!fallback) {
      fallback = createPendingConfirmStore({ now:deps.now || Date.now });
      storeFallbackPending.set(deps.store, fallback);
    }
    return { pendingStore:fallback, owned:false };
  }
  return { pendingStore:createPendingConfirmStore({ now:deps.now || Date.now }), owned:true };
}

function resolveProjects(deps) {
  if (typeof deps.projects === "function") return deps.projects();
  if (Array.isArray(deps.projects)) return deps.projects;
  if (Array.isArray(deps.service?.store?.projects)) return deps.service.store.projects;
  return [];
}

function createBotToolSession({
  request,
  service,
  store,
  requests,
  orchestrator,
  schedules,
  monitors,
  canvas,
  emit,
  bot,
  projects,
  pendingStore:givenPendingStore,
  directory:givenDirectory,
  now = Date.now,
}) {
  if (!request || typeof request !== "object" || !request.botId || !request.requestId) {
    throw makeError("BOT_INVALID_ARGS", "A bound request with botId and requestId is required.", 400);
  }
  const deps = { service, store, orchestrator, schedules, monitors, canvas, projects, pendingStore:givenPendingStore, directory:givenDirectory, now };
  const { pendingStore, owned:ownsPending } = resolvePendingStore(deps);
  const receiptStore = requests || createMemoryRequests();
  const directory = givenDirectory || store?.directory || service?.store?.directory || "";

  const recorded = [];
  const seenReads = new Map();
  const pendingByFingerprint = new Map();
  const steeredTexts = [];
  const allowedRequestIds = new Set([request.requestId]);
  const admittedFilesList = Array.isArray(request.files) ? [...request.files] : [];
  let consecutiveRepeats = 0;
  let repeatLoopInterrupted = false;
  let closed = false;
  let mutationQueue = Promise.resolve();

  function addSteer(steerInput) {
    if (!steerInput || typeof steerInput !== "object" || closed) return;
    if (typeof steerInput.requestId === "string" && steerInput.requestId) {
      allowedRequestIds.add(steerInput.requestId);
    }
    if (hasText(steerInput.text)) {
      steeredTexts.push(steerInput.text);
    }
    if (Array.isArray(steerInput.files) && steerInput.files.length) {
      for (const f of steerInput.files) admittedFilesList.push(f);
    }
    repeatLoopInterrupted = false;
    resetReadRepeatTracking();
  }

  function record(outcome) {
    recorded.push(outcome);
    return outcome;
  }

  function currentBot() {
    if (typeof store?.get === "function") return store.get(request.botId);
    if (bot) return bot;
    throw makeError("BOT_NOT_FOUND", "Bot not found.", 404);
  }

  function currentTools() {
    return botTools({
      bot:currentBot(),
      projects:resolveProjects(deps),
      service,
      orchestrator,
      schedules,
      monitors,
      canvas,
      store,
      signal:request.signal,
    });
  }

  const specs = toolSpecs(currentTools());

  function enqueueMutation(fn) {
    const run = mutationQueue.then(fn, fn);
    mutationQueue = run.then(() => {}, () => {});
    return run;
  }

  function abortedOutcome() {
    return record({ kind:"rejected", code:"ABORTED", message:"Request was stopped." });
  }

  function resetReadRepeatTracking() {
    consecutiveRepeats = 0;
    for (const entry of seenReads.values()) entry.repeats = 0;
  }

  function recordSeenRead(readKey, hash) {
    if (seenReads.has(readKey)) seenReads.delete(readKey);
    seenReads.set(readKey, { hash, repeats:0 });
    while (seenReads.size > MAX_SEEN_READS) {
      const oldestKey = seenReads.keys().next().value;
      seenReads.delete(oldestKey);
    }
    resetReadRepeatTracking();
  }

  async function invoke({ callId, name, args } = {}) {
    if (closed) {
      return record({ kind:"rejected", code:"BOT_SESSION_CLOSED", message:"Tool session is closed." });
    }
    if (request.signal?.aborted) return abortedOutcome();
    if (repeatLoopInterrupted) {
      return record({
        kind:"rejected",
        code:"BOT_REPEATED_READ_LOOP",
        message:"Stopped repeated unchanged reads with no intervening progress.",
      });
    }

    let tools, tool, validated;
    try {
      tools = currentTools();
      tool = tools.find(t => t.name === name);
      if (!tool) {
        const names = tools.map(t => t.name).join(", ");
        return record({
          kind:"rejected",
          code:"BOT_UNKNOWN_TOOL",
          message:`Unknown bot tool${name ? ` "${name}"` : ""}. Available tools: ${names}.`,
        });
      }
      validated = validateToolArgs(tool, args);
    } catch (error) {
      return record({
        kind:"rejected",
        code:error?.code || "BOT_INVALID_ARGS",
        message:error?.message || "Invalid tool arguments.",
      });
    }

    if (isReadOnlyCall(tool.name, validated)) {
      if (request.signal?.aborted) return abortedOutcome();
      const readKey = stableJson([tool.name, validated]);
      const prev = seenReads.get(readKey);
      let rawValue;
      try {
        rawValue = await tool.run(validated, { signal:request.signal });
      } catch (error) {
        if (request.signal?.aborted || error?.name === "AbortError") return abortedOutcome();
        return record({
          kind:"rejected",
          code:error?.code || "BOT_TOOL_ERROR",
          message:error?.message || "Tool read failed.",
        });
      }
      const value = boundReadValue(rawValue);
      const hash = sha256(stableJson(value));
      if (prev && prev.hash === hash) {
        seenReads.delete(readKey);
        prev.repeats += 1;
        seenReads.set(readKey, prev);
        consecutiveRepeats += 1;
        if (consecutiveRepeats >= 2) {
          repeatLoopInterrupted = true;
          emit?.("interrupted", {
            requestId:request.requestId,
            callId,
            code:"BOT_REPEATED_READ_LOOP",
            tool:tool.name,
          });
          return record({
            kind:"rejected",
            code:"BOT_REPEATED_READ_LOOP",
            message:`Stopped repeated unchanged "${tool.name}" reads with no intervening progress.`,
          });
        }
        return record({
          kind:"rejected",
          code:"BOT_REPEATED_READ",
          message:`"${tool.name}" already returned this exact unchanged result earlier in this request. Use the earlier result, inspect something else, take action, or reply to the person.`,
        });
      }
      recordSeenRead(readKey, hash);
      return record({ kind:"read", value });
    }

    return enqueueMutation(async () => {
      if (closed) {
        return record({ kind:"rejected", code:"BOT_SESSION_CLOSED", message:"Tool session is closed." });
      }
      if (request.signal?.aborted) return abortedOutcome();

      let activeBot, currentProjects, freshTool, effectiveArgs;
      try {
        activeBot = currentBot();
        currentProjects = resolveProjects(deps);
        const freshTools = botTools({
          bot:activeBot,
          projects:currentProjects,
          service,
          orchestrator,
          schedules,
          monitors,
          canvas,
          store,
          signal:request.signal,
        });
        freshTool = freshTools.find(t => t.name === name);
        if (!freshTool) {
          return record({ kind:"rejected", code:"BOT_SCOPE", message:`Tool "${name}" is no longer available for this bot.` });
        }
        effectiveArgs = validateToolArgs(freshTool, args);
      } catch (error) {
        return record({
          kind:"rejected",
          code:error?.code || "BOT_INVALID_ARGS",
          message:error?.message || "Invalid tool arguments.",
        });
      }

      const said = [
        ...(hasText(request.text) ? [request.text] : []),
        ...steeredTexts,
      ];
      if (name === "watch" && !hasText(effectiveArgs.lang)) {
        effectiveArgs = { ...effectiveArgs, lang:/[\u3400-\u9fff]/.test(said.join(" ")) ? "zh" : "en" };
      }
      const starts = name === "task" && dispatchActions.includes(effectiveArgs.do);
      const field = starts ? (effectiveArgs.task ? "task" : effectiveArgs.text ? "text" : "") : "";

      if (field && unresolved(effectiveArgs[field], said, request.history || [])) {
        return record({
          kind:"rejected",
          code:"BOT_UNRESOLVED_TASK",
          message:UNRESOLVED,
          value:{ started:false, why:UNRESOLVED },
        });
      }

      let risk = "";
      try {
        risk = freshTool.risk(effectiveArgs, said);
      } catch (error) {
        return record({
          kind:"rejected",
          code:error?.code || "BOT_SCOPE",
          message:error?.message || "Scope check failed.",
        });
      }

      if (field) {
        effectiveArgs = { ...effectiveArgs, [field]:taskBrief(effectiveArgs[field], said) };
      }

      let admittedFileIds = [];
      let botFiles = [];
      try {
        if (starts) {
          admittedFileIds = normalizeFileIds(admittedFilesList);
          if (admittedFileIds.length) {
            botFiles = resolveBotFiles({
              botId:request.botId,
              owner:request.owner ?? "",
              requestId:request.requestId,
              allowedRequestIds,
              fileIds:admittedFileIds,
              store,
              directory,
            });
          }
        }
      } catch (error) {
        return record({
          kind:"rejected",
          code:error?.code || "BOT_ATTACHMENT_MISSING",
          message:error?.message || "Attachment validation failed.",
        });
      }

      let targetProjectId = freshTool.project?.(effectiveArgs) || activeBot.scope?.projectId || "";
      if (!targetProjectId && name === "routine" && effectiveArgs.do !== "create" && typeof schedules?.views === "function") {
        const rid = effectiveArgs.scheduleId || effectiveArgs.id;
        const matchedRow = schedules.views().find(s => s.id === rid);
        if (matchedRow?.project) targetProjectId = matchedRow.project;
      }
      const targetProject = targetProjectId ? currentProjects.find(p => p.id === targetProjectId) : null;
      const targetProjectOwner = targetProject?.cloud?.owner || "";
      const canonicalArgs = canonicalizeMutationArgs(name, effectiveArgs, targetProjectId);

      const fingerprint = mutationFingerprint(name, canonicalArgs, admittedFileIds);
      const operationId = mutationOperationId(request, name, fingerprint);

      if (typeof receiptStore?.getUnresolvedOperation === "function") {
        const unresolvedOp = await receiptStore.getUnresolvedOperation(request.botId, request.requestId);
        if (unresolvedOp) {
          return record({
            kind:"uncertain",
            operationId:unresolvedOp.operationId || operationId,
            code:"BOT_WRITE_UNCERTAIN",
            message:"Previous write did not record a receipt; check existing Task before retrying.",
          });
        }
      }

      const needsConfirm = Boolean(risk) || Boolean(
        activeBot.askFirst?.startTask &&
        name === "task" &&
        ["start-line", "retry"].includes(canonicalArgs.do)
      );

      if (needsConfirm) {
        if (pendingByFingerprint.has(fingerprint)) {
          return record(pendingByFingerprint.get(fingerprint));
        }
        if (request.signal?.aborted) return abortedOutcome();

        const confirmId = crypto.randomUUID();
        const messageId = crypto.randomUUID();
        const at = now();
        const until = at + CONFIRM_TTL_MS;
        const title = name === "routine" && canonicalArgs.do === "remove"
          ? "Remove Routine " + (canonicalArgs.scheduleId || canonicalArgs.id)
          : canonicalArgs.task || canonicalArgs.text || canonicalArgs.instructions || canonicalArgs.answer || canonicalArgs.prompt || canonicalArgs.title || [canonicalArgs.do, canonicalArgs.to, canonicalArgs.line].filter(Boolean).join(" ");
        const card = {
          type:"confirm",
          confirmId,
          title,
          ...(name === "routine" && canonicalArgs.when ? { detail:labelOf(canonicalArgs.when) } : {}),
          projectId:targetProjectId,
          state:risk || "startTask",
          done:"",
          requestId:request.requestId,
        };
        const messageStub = { id:messageId, rev:0, at, role:"bot", text:"", card, requestId:request.requestId, replyTo:request.requestId };

        // Save immutable approval entry locally BEFORE publishing the confirm card.
        pendingStore.save(confirmId, {
          bound:true,
          confirmId,
          botId:request.botId,
          requestId:request.requestId,
          revision:request.revision ?? 0,
          owner:request.owner ?? "",
          targetProjectOwner,
          operationId,
          targetProjectId,
          name,
          args:canonicalArgs,
          fingerprint,
          files:admittedFileIds,
          ...(allowedRequestIds.size > 1 ? { allowedRequestIds:[...allowedRequestIds] } : {}),
          card,
          message:messageStub,
          messageRev:messageStub.rev || 0,
          until,
        });

        try {
          const savedMsg = typeof store?.append === "function" ? store.append(request.botId, messageStub) : messageStub;
          emit?.("message", { requestId:request.requestId, message:savedMsg });
        } catch (error) {
          try { pendingStore.remove(confirmId); } catch { /* Best-effort cleanup. */ }
          return record({
            kind:"rejected",
            code:error?.code || "BOT_CONFIRM_PUBLISH_FAILED",
            message:error?.message || "Failed to publish confirmation card.",
          });
        }

        resetReadRepeatTracking();
        const pendingOutcome = { kind:"pending", card, operationId, value:{ pending:true, card } };
        pendingByFingerprint.set(fingerprint, pendingOutcome);
        return record(pendingOutcome);
      }

      if (request.signal?.aborted) return abortedOutcome();

      const claim = await receiptStore.claim(request, operationId, fingerprint);
      if (claim?.state === "settled") {
        return record(claim.result);
      }
      if (claim?.state === "uncertain" || claim?.state === "in_flight") {
        return record({
          kind:"uncertain",
          operationId,
          code:"BOT_WRITE_UNCERTAIN",
          message:"Previous write did not record a receipt; check existing Task before retrying.",
        });
      }
      if (claim?.state === "conflict") {
        if (claim.reason === "REQUEST_CANCELLED") {
          return abortedOutcome();
        }
        if (claim.reason === "REVISION_CONFLICT" || claim.reason === "REVISION_MISMATCH" || claim.reason === "REVISION_STALE") {
          return record({
            kind:"rejected",
            operationId,
            code:"BOT_STALE_REVISION",
            message:"Request revision is stale or conflicted.",
          });
        }
        return record({
          kind:"rejected",
          operationId,
          code:"BOT_OPERATION_CONFLICT",
          message:"Operation conflicts with a different previously recorded action.",
        });
      }

      let result;
      try {
        result = await freshTool.run(canonicalArgs, { signal:request.signal, botFiles });
      } catch (error) {
        if (request.signal?.aborted || error?.name === "AbortError") {
          const unc = {
            kind:"uncertain",
            operationId,
            code:"BOT_WRITE_UNCERTAIN",
            message:"Write was interrupted while running; check existing Task before retrying.",
          };
          return record(unc);
        }
        if (CLEAN_REJECTION_CODES.has(error?.code)) {
          const rejected = {
            kind:"rejected",
            operationId,
            code:error.code,
            message:error.message || "Tool action rejected.",
          };
          try { await receiptStore.settle(request, operationId, rejected); } catch { /* Ignore settle error on clean rejection. */ }
          return record(rejected);
        }
        return record({
          kind:"uncertain",
          operationId,
          code:"BOT_WRITE_UNCERTAIN",
          message:`Write failed after dispatch (${error?.message || "unknown error"}); check existing Task before retrying.`,
        });
      }

      const appliedOutcome = {
        kind:"applied",
        operationId,
        value:result,
        ...(result?.card ? { card:result.card } : {}),
      };

      // Persist receipt BEFORE emitting success or posting task card.
      try {
        await receiptStore.settle(request, operationId, appliedOutcome);
      } catch {
        return record({
          kind:"uncertain",
          operationId,
          code:"BOT_WRITE_UNCERTAIN",
          message:"The action may have completed before its receipt was saved; check existing Task before retrying.",
        });
      }

      // Reset read-dedup tracker after an applied mutation so fresh reads work.
      seenReads.clear();
      consecutiveRepeats = 0;

      if (result?.card) {
        const msg = typeof store?.append === "function"
          ? store.append(request.botId, { role:"bot", text:"", card:result.card, requestId:request.requestId, replyTo:request.requestId })
          : { id:crypto.randomUUID(), rev:0, at:now(), role:"bot", text:"", card:result.card, requestId:request.requestId, replyTo:request.requestId };
        if (result.card.type === "watch" && result.card.watchId && msg?.id) {
          monitors?.bindCardMessage?.(result.card.watchId, msg.id);
        }
        emit?.("message", { requestId:request.requestId, message:msg });
      }

      return record(appliedOutcome);
    });
  }

  function close() {
    if (closed) return;
    closed = true;
    if (ownsPending) pendingStore.close();
  }

  return {
    specs,
    invoke,
    addSteer,
    outcomes:() => [...recorded],
    close,
  };
}

async function confirmBotAction(deps = {}, { botId, confirmId, yes, owner, revision } = {}) {
  const { service, store, requests, orchestrator, schedules, monitors, canvas, emit, now = Date.now } = deps;
  const { pendingStore, owned:ownsPending } = resolvePendingStore(deps);
  const receiptStore = requests || createMemoryRequests();
  const directory = deps.directory || store?.directory || service?.store?.directory || "";

  try {
    const claimed = pendingStore.take(botId, confirmId);
    if (!claimed.ok && claimed.reason === "not_found") {
      // Expiry cleanup can remove the approval before the card is opened.
      // A recent missing entry can also be a concurrent claim. Never recreate it
      // or overwrite the decision of the request that is still running.
      const shown = store?.findConfirmMessage?.(botId, confirmId);
      if (shown?.card && !shown.card.done && shown.at + CONFIRM_TTL_MS <= now()) {
        const saved = store.append(botId, { ...shown, rev:shown.rev + 1, card:{ ...shown.card, done:"expired" } });
        emit?.("message", { requestId:shown.requestId, message:saved });
        throw makeError("BOT_CONFIRM_EXPIRED", "Confirmation expired. Ask the bot for a fresh proposal.", 410);
      }
      throw makeError("BOT_NOT_FOUND", "Confirmation unavailable. Check the result before requesting a new confirmation.", 404);
    }

    const entry = claimed.entry;
    const revise = done => {
      if (!entry?.message) return null;
      const next = {
        ...entry.message,
        rev:(entry.message.rev || 0) + 1,
        card:{ ...entry.message.card, done },
      };
      const saved = typeof store?.append === "function" ? store.append(botId, next) : next;
      emit?.("message", { requestId:entry.requestId || "", message:saved });
      return saved;
    };

    if (!claimed.ok && claimed.reason === "legacy") {
      revise("expired");
      throw makeError("BOT_CONFIRM_LEGACY", "Unbound legacy confirmation cannot be executed. Ask the bot for a fresh proposal.", 409);
    }
    if (!claimed.ok && claimed.reason === "expired") {
      revise("expired");
      throw makeError("BOT_CONFIRM_EXPIRED", "Confirmation expired.", 410);
    }

    if (yes !== true) {
      return { message:revise("declined") };
    }

    // 1. Verify immutable fingerprint integrity.
    const expectedFingerprint = mutationFingerprint(entry.name, entry.args, entry.files || []);
    if (expectedFingerprint !== entry.fingerprint) {
      revise("failed");
      throw makeError("BOT_CONFIRM_MISMATCH", "Stored confirmation arguments do not match their fingerprint.", 409);
    }

    // 2. Verify bot still exists and is active.
    let currentBot;
    try {
      currentBot = typeof store?.get === "function" ? store.get(botId) : deps.bot;
    } catch {
      currentBot = null;
    }
    if (!currentBot || currentBot.archivedAt) {
      revise("failed");
      throw makeError("BOT_NOT_FOUND", "Bot is unavailable.", 404);
    }

    // 3. Verify request cancellation, revision validity, and displayed card integrity.
    const storedRequest = typeof receiptStore?.getRequest === "function"
      ? receiptStore.getRequest(botId, entry.requestId)
      : null;
    if (storedRequest && (storedRequest.status === "cancelled" || storedRequest.revisionConflicted)) {
      revise("expired");
      throw makeError("BOT_STALE_REVISION", "Confirmation is stale because the request was cancelled or conflicted.", 409);
    }
    const getRevFn = typeof receiptStore?.revisionOf === "function" ? receiptStore.revisionOf
      : typeof receiptStore?.getRevision === "function" ? receiptStore.getRevision
      : null;
    const expectedRevision = revision !== undefined ? revision
      : deps.revision !== undefined ? deps.revision
      : getRevFn ? getRevFn(botId, entry.requestId)
      : undefined;
    if (expectedRevision !== undefined && expectedRevision !== null && expectedRevision !== entry.revision) {
      revise("expired");
      throw makeError("BOT_STALE_REVISION", "Confirmation is stale due to a newer request revision.", 409);
    }
    if (typeof receiptStore?.checkRevision === "function") {
      const revCheck = receiptStore.checkRevision(botId, entry.requestId, entry.revision);
      if (revCheck && revCheck.ok === false) {
        revise("expired");
        throw makeError("BOT_STALE_REVISION", "Confirmation is stale due to a conflicting revision.", 409);
      }
    }
    const checkRevFn = typeof receiptStore?.isValidRevision === "function" ? receiptStore.isValidRevision
      : typeof receiptStore?.isRevisionValid === "function" ? receiptStore.isRevisionValid
      : null;
    if (checkRevFn && !checkRevFn(botId, entry.requestId, entry.revision)) {
      revise("expired");
      throw makeError("BOT_STALE_REVISION", "Confirmation is stale due to a conflicting revision.", 409);
    }
    const supportsMsgLookup = typeof store?.getMessage === "function" || typeof store?.messages === "function";
    if (supportsMsgLookup) {
      const existingMsg = entry.message?.id
        ? (typeof store.getMessage === "function" ? store.getMessage(botId, entry.message.id) : undefined)
          ?? (typeof store.messages === "function" ? store.messages(botId).find(m => m.id === entry.message.id) : undefined)
        : null;
      if (!existingMsg) {
        throw makeError("BOT_STALE_REVISION", "Confirmation card message is missing.", 409);
      }
      if (existingMsg.card?.done) {
        throw makeError("BOT_STALE_REVISION", "Confirmation was already handled.", 409);
      }
      const expectedMsgRev = entry.messageRev ?? entry.message?.rev ?? 0;
      if ((existingMsg.rev || 0) !== (expectedMsgRev || 0)) {
        throw makeError("BOT_STALE_REVISION", "Confirmation card revision changed before approval.", 409);
      }
      const savedCard = entry.card || entry.message?.card;
      if (!existingMsg.card || !savedCard || !confirmCardsMatch(existingMsg.card, savedCard)) {
        throw makeError("BOT_CONFIRM_MISMATCH", "Displayed confirmation card no longer matches stored approval.", 409);
      }
    }

    // 4. Verify owner match.
    const entryOwner = entry.owner ?? "";
    const currentOwner = owner !== undefined ? owner : deps.owner;
    if ((currentOwner !== undefined && currentOwner !== entryOwner) || (entryOwner && currentOwner === "")) {
      revise("failed");
      throw makeError("BOT_OWNER_MISMATCH", "Confirmation owner does not match current account.", 403);
    }

    // 5. Re-verify current authorized projects, scope, and stored arguments.
    const currentProjects = resolveProjects(deps);
    const tools = botTools({
      bot:currentBot,
      projects:currentProjects,
      service,
      orchestrator,
      schedules,
      monitors,
      canvas,
      store,
    });
    const tool = tools.find(t => t.name === entry.name);
    if (!tool) {
      revise("failed");
      throw makeError("BOT_SCOPE", "This bot no longer has access to that tool.", 403);
    }

    let validatedArgs;
    try {
      validatedArgs = canonicalizeMutationArgs(entry.name, validateToolArgs(tool, entry.args), entry.targetProjectId || "");
    } catch (error) {
      revise("failed");
      throw error;
    }

    if (entry.targetProjectId) {
      const resolvedProjectId = tool.project?.(validatedArgs) || "";
      if (resolvedProjectId !== entry.targetProjectId) {
        revise("failed");
        throw makeError("BOT_SCOPE", "This bot no longer has access to the target project.", 403);
      }
      const targetProject = currentProjects.find(p => p.id === entry.targetProjectId);
      const currentProjectOwner = targetProject?.cloud?.owner || "";
      if (Object.hasOwn(entry, "targetProjectOwner") && currentProjectOwner !== (entry.targetProjectOwner ?? "")) {
        revise("failed");
        throw makeError("BOT_OWNER_MISMATCH", "Project owner changed since confirmation was created.", 403);
      }
      if (entryOwner && currentProjectOwner && currentProjectOwner !== entryOwner) {
        revise("failed");
        throw makeError("BOT_OWNER_MISMATCH", "Project owner no longer matches confirmation owner.", 403);
      }
    }

    // 6. Re-verify attachment ownership and resolve trusted local source paths.
    const starts = entry.name === "task" && dispatchActions.includes(validatedArgs.do);
    let botFiles = [];
    if (starts && Array.isArray(entry.files) && entry.files.length) {
      try {
        const fileIds = normalizeFileIds(entry.files);
        botFiles = resolveBotFiles({
          botId,
          owner:entry.owner ?? "",
          requestId:entry.requestId || "",
          allowedRequestIds:Array.isArray(entry.allowedRequestIds) && entry.allowedRequestIds.length
            ? new Set(entry.allowedRequestIds)
            : null,
          fileIds,
          store,
          directory,
        });
      } catch (error) {
        revise("failed");
        throw error;
      }
    }

    // 7. Claim mutation receipt before executing stored arguments directly.
    const requestCtx = {
      botId,
      requestId:entry.requestId,
      revision:entry.revision,
      owner:entry.owner,
    };
    const operationId = entry.operationId || mutationOperationId(requestCtx, entry.name, entry.fingerprint);
    if (typeof receiptStore?.getUnresolvedOperation === "function") {
      const unresolvedOp = await receiptStore.getUnresolvedOperation(botId, entry.requestId);
      if (unresolvedOp && unresolvedOp.operationId !== operationId) {
        revise("uncertain");
        throw makeError("BOT_WRITE_UNCERTAIN", "Previous write did not record a receipt; check existing Task before retrying.", 409);
      }
    }
    const claim = await receiptStore.claim(requestCtx, operationId, entry.fingerprint);
    if (claim?.state === "settled") {
      const updated = revise("confirmed");
      return { message:updated, outcome:claim.result };
    }
    if (claim?.state === "uncertain" || claim?.state === "in_flight") {
      revise("uncertain");
      throw makeError("BOT_WRITE_UNCERTAIN", "Previous confirmed action may already have started; check existing Task before retrying.", 409);
    }
    if (claim?.state === "conflict") {
      if (claim.reason === "REQUEST_CANCELLED" || claim.reason === "REVISION_CONFLICT" || claim.reason === "REVISION_MISMATCH" || claim.reason === "REVISION_STALE") {
        revise("expired");
        throw makeError("BOT_STALE_REVISION", "Confirmation is stale because the request was cancelled or conflicted.", 409);
      }
      revise("failed");
      throw makeError("BOT_OPERATION_CONFLICT", "Confirmation conflicts with another recorded operation.", 409);
    }

    let result;
    try {
      result = await tool.run(validatedArgs, { botFiles });
    } catch (error) {
      if (CLEAN_REJECTION_CODES.has(error?.code)) {
        const rejected = { kind:"rejected", operationId, code:error.code, message:error.message };
        try { await receiptStore.settle(requestCtx, operationId, rejected); } catch { /* Ignore settle error on rejection. */ }
        revise("failed");
        throw error;
      }
      revise("uncertain");
      throw makeError("BOT_WRITE_UNCERTAIN", `Confirmed action failed after dispatch (${error?.message || "unknown error"}); check existing Task before retrying.`, 500);
    }

    const outcome = {
      kind:"applied",
      operationId,
      value:result,
      ...(result?.card ? { card:result.card } : {}),
    };

    try {
      await receiptStore.settle(requestCtx, operationId, outcome);
    } catch {
      revise("uncertain");
      throw makeError("BOT_WRITE_UNCERTAIN", "Confirmed action may have completed before its receipt was saved; check existing Task before retrying.", 500);
    }

    const updated = revise("confirmed");
    if (result?.card) {
      const cardMsg = typeof store?.append === "function"
        ? store.append(botId, { role:"bot", text:"", card:result.card, requestId:entry.requestId, replyTo:entry.requestId })
        : { id:crypto.randomUUID(), rev:0, at:now(), role:"bot", text:"", card:result.card, requestId:entry.requestId, replyTo:entry.requestId };
      if (result.card.type === "watch" && result.card.watchId && cardMsg?.id) {
        monitors?.bindCardMessage?.(result.card.watchId, cardMsg.id);
      }
      emit?.("message", { requestId:entry.requestId, message:cardMsg });
      return { message:cardMsg, outcome };
    }
    return { message:updated, outcome };
  } finally {
    if (ownsPending) pendingStore.close();
  }
}

module.exports = { createBotToolSession, confirmBotAction, createPendingConfirmStore };
