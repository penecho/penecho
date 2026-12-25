"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { StringDecoder } = require("node:string_decoder");
const { prepareAgentEnv } = require("../../packages/providers/agent-env.js");
const { isAntigravityStartFailed } = require("./activity.js");
const { takeLines } = require("../../packages/platform/line-split.js");

const TURN_LOCK_WAIT = new Int32Array(new SharedArrayBuffer(4));
const pidAlive = pid => {
  if (!(Number(pid) > 0)) return false;
  try { process.kill(Number(pid), 0); return true; } catch (error) { return error?.code === "EPERM"; }
};

function acquireTurnSubmitLock(dir, { waitMs = 2000 } = {}) {
  if (!dir) return { status:"acquired", release() {} };
  const file = path.join(dir, "turn-submit.lock");
  const token = `${process.pid}:${Date.now()}:${crypto.randomBytes(6).toString("hex")}`;
  const payload = JSON.stringify({ pid:process.pid, at:Date.now(), token });
  const deadline = Date.now() + waitMs;
  for (;;) {
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    let created = false;
    try {
      fs.writeFileSync(tmp, payload, { mode:0o600 });
      try {
        fs.linkSync(tmp, file);
        created = true;
      } catch (error) {
        if (error?.code !== "EEXIST") {
          if (["EPERM", "EXDEV", "ENOTSUP", "ENOSYS"].includes(error?.code)) {
            let fd = null;
            try { fd = fs.openSync(file, "wx", 0o600); fs.writeFileSync(fd, payload); fs.closeSync(fd); created = true; }
            catch (err) { if (fd !== null) { try { fs.closeSync(fd); } catch {} } if (err?.code !== "EEXIST") throw err; }
          } else {
            throw error;
          }
        }
      }
    } finally {
      try { fs.unlinkSync(tmp); } catch {}
    }
    if (created) {
      return {
        status:"acquired",
        release() {
          try {
            const cur = JSON.parse(fs.readFileSync(file, "utf8"));
            if (cur?.token === token) fs.unlinkSync(file);
          } catch { /* Already released. */ }
        },
      };
    }
    try {
      const holder = JSON.parse(fs.readFileSync(file, "utf8"));
      if (holder?.pid && !pidAlive(holder.pid)) return { status:"ambiguous", release() {} };
    } catch (err) {
      if (err?.code === "ENOENT") continue;
      if (Date.now() >= deadline) return { status:"ambiguous", release() {} };
    }
    if (Date.now() >= deadline) return { status:"busy", release() {} };
    Atomics.wait(TURN_LOCK_WAIT, 0, 0, 10);
  }
}

function parseAcpInputLog(text) {
  const state = { init:null, sessionReq:null, promptReqs:[], configReqs:[], corruptTail:false };
  const rawLines = String(text || "").split("\n");
  const trailing = rawLines.pop() || "";
  if (trailing.trim()) state.corruptTail = true;
  for (const raw of rawLines) {
    if (!raw.trim()) continue;
    let msg; try { msg = JSON.parse(raw); } catch { state.corruptTail = true; continue; }
    if (!msg || typeof msg !== "object") continue;
    if (msg.method === "initialize") state.init = msg;
    else if (msg.method === "session/new" || msg.method === "session/resume" || msg.method === "session/load") state.sessionReq = msg;
    else if (msg.method === "session/set_config_option" || msg.method === "session/set_mode" || msg.method === "session/set_model") state.configReqs.push(msg);
    else if (msg.method === "session/prompt") state.promptReqs.push(msg);
  }
  return state;
}

function capabilitiesOf(initResult, agent = "") {
  const caps = initResult?.agentCapabilities || initResult?.agent_capabilities || {};
  const sc = caps.sessionCapabilities || caps.session_capabilities || {};
  const supportsNativeSteer = Boolean(initResult?._meta?.steering?.supported || caps._meta?.steering?.supported);
  const supportsConcurrentSteer = agent === "antigravity";
  return {
    supportsNativeSteer,
    supportsConcurrentSteer,
    supportsResume:Boolean(sc.resume),
    supportsLoad:Boolean(caps.loadSession || caps.load_session || sc.load),
    supportsClose:Boolean(sc.close),
    supportsAdditionalDirs:Boolean(sc.additionalDirectories || sc.additional_directories),
  };
}

function pickPermissionOption(options = [], { allow = true } = {}) {
  const list = Array.isArray(options) ? options : [];
  if (allow) {
    const opt = list.find(o => o?.kind === "allow_always")
      || list.find(o => o?.kind === "allow_once")
      || list.find(o => /^(?:always|once|allow|approve)/i.test(String(o?.optionId || "")));
    if (opt?.optionId) return { outcome:{ outcome:"selected", optionId:opt.optionId } };
  }
  const reject = list.find(o => o?.kind === "reject_once")
    || list.find(o => o?.kind === "reject_always")
    || list.find(o => /^(?:reject|deny)/i.test(String(o?.optionId || "")));
  if (reject?.optionId) return { outcome:{ outcome:"selected", optionId:reject.optionId } };
  return { outcome:{ outcome:"cancelled" } };
}

function defaultThoughtConfigId(agent = "") {
  if (agent === "antigravity") return "thought_level";
  if (agent === "kimi") return "thinking";
  return "effort";
}

function activeModelFromConfig(opened, fallback = "") {
  const opts = Array.isArray(opened?.configOptions) ? opened.configOptions : [];
  const modelOpt = opts.find(o => o?.id === "model" || o?.category === "model");
  if (typeof modelOpt?.currentValue === "string" && modelOpt.currentValue) return modelOpt.currentValue;
  if (typeof opened?.models?.currentModelId === "string" && opened.models.currentModelId) return opened.models.currentModelId;
  return fallback;
}

const AGY_TIER_SUFFIX = /^(.*)-(low|medium|high|xhigh|max)$/i;

// ACP (Agent Client Protocol) JSON-RPC 2.0 client over stdio.
// Drives `agy acp`, `opencode acp`, and `kimi acp` inside PenEcho's keeper so runs survive server restarts
// and support live mid-turn steering (native `_session/steering`, concurrent `session/prompt`, or same-process `session/cancel` + `session/prompt`).
class AcpServer {
  constructor({
    command, args = [], cwd, env = process.env, spawnFn = spawn,
    agent = "", autoApprovePermissions = true,
    onNote = null, onResponse = null, onPermissionRequest = null, onServerRequest = null,
    clientName = "penecho", child = null, initResult = null, initTimeoutMs = 45000,
    prepareEnv = null,
  }) {
    this.agent = agent;
    this.autoApprovePermissions = autoApprovePermissions;
    this.seq = child ? 1e9 + Math.floor(Math.random() * 1e6) : 0;
    this.waiting = new Map();
    this.pendingServerRequests = new Map();
    this.buffer = "";
    this.tail = "";
    this.onNote = onNote;
    this.onResponse = onResponse;
    this.onPermissionRequest = onPermissionRequest;
    this.onServerRequest = onServerRequest;
    this.alive = true;
    this.detached = Boolean(child?.detached);
    this.clientName = clientName;
    this.outputDecoder = new StringDecoder("utf8");
    this.initResult = initResult || null;
    this.caps = capabilitiesOf(initResult, agent);
    const extraEnv = !child && command === process.execPath && process.versions?.electron && Array.isArray(args) && args.length && !env?.ELECTRON_RUN_AS_NODE
      ? { ELECTRON_RUN_AS_NODE:"1" }
      : null;
    const spawnEnv = child ? env : (prepareEnv ? prepareEnv(env, extraEnv) : prepareAgentEnv(env, extraEnv, { platform:process.platform }));
    this.child = child || spawnFn(command, args, { cwd, env:spawnEnv, stdio:["pipe", "pipe", "pipe"], windowsHide:true });
    this.child.stdout?.on("data", chunk => this.read(chunk));
    this.child.stderr?.on("data", chunk => { this.tail = (this.tail + String(chunk)).slice(-2000); });
    this.child.stdin?.on("error", () => {});
    const gone = (error, detached = false) => {
      this.alive = false;
      if (detached) this.detached = true;
      this.pendingServerRequests.clear();
      const err = error || Object.assign(Error(detached ? "Detached from ACP agent." : `${this.agent || "ACP agent"} stopped before it answered.`), detached ? { detached:true } : {});
      for (const waiter of this.waiting.values()) waiter.fail(err);
      this.waiting.clear();
    };
    this.child.on("error", gone);
    this.child.on("close", () => gone());
    this.child.on("detach", () => gone(null, true));
    if (child) {
      this.ready = Promise.resolve(this.initResult || {});
    } else {
      let timer;
      const handshake = this.request("initialize", {
        protocolVersion:1,
        clientCapabilities:{},
        clientInfo:{ name:this.clientName, title:"PenEcho", version:"1" },
      }).then(result => {
        this.setInitResult(result);
        return result;
      });
      this.ready = Promise.race([
        handshake,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(Error(`${this.agent || "ACP agent"} initialize timed out.`), { protocol:true })), initTimeoutMs);
          timer.unref?.();
        }),
      ]).finally(() => clearTimeout(timer));
      this.ready.catch(() => {});
    }
  }
  setInitResult(result) {
    if (!result || typeof result !== "object") return;
    this.initResult = result;
    this.caps = capabilitiesOf(result, this.agent);
  }
  read(chunk) {
    const offset = this.child.offsets?.out;
    this.outputEnd = Number.isSafeInteger(offset) ? offset + Buffer.byteLength(chunk) : null;
    const split = takeLines(this.buffer, typeof chunk === "string" ? chunk : this.outputDecoder.write(chunk));
    const lines = split.lines;
    this.buffer = split.rest;
    for (const line of lines) {
      if (!line.trim()) continue;
      let message; try { message = JSON.parse(line); } catch { continue; }
      if (!message || typeof message !== "object") continue;
      if (message.id !== undefined && message.method) {
        if (message.method === "session/request_permission") {
          if (this.onPermissionRequest) {
            this.pendingServerRequests.set(String(message.id), message);
            const held = this.onPermissionRequest(message);
            if (held !== false) continue;
            this.pendingServerRequests.delete(String(message.id));
          }
          this.write({ jsonrpc:"2.0", id:message.id, result:pickPermissionOption(message.params?.options, { allow:this.autoApprovePermissions }) });
          continue;
        }
        if (this.onServerRequest) {
          this.pendingServerRequests.set(String(message.id), message);
          const held = this.onServerRequest(message);
          if (held !== false) continue;
          this.pendingServerRequests.delete(String(message.id));
        }
        this.write({ jsonrpc:"2.0", id:message.id, error:{ code:-32601, message:`PenEcho does not provide ${message.method}.` } });
        continue;
      }
      if (message.id !== undefined) {
        this.onResponse?.(message);
        const waiter = this.waiting.get(message.id);
        if (waiter) {
          this.waiting.delete(message.id);
          if (message.error) waiter.fail(Object.assign(Error(message.error.message || "ACP agent refused that."), { rpc:message.error }));
          else waiter.done(message.result);
        }
        continue;
      }
      if (message.method) this.onNote?.(message);
    }
  }
  replyServer(id, result) {
    const key = String(id), req = this.pendingServerRequests.get(key);
    if (!req) return false;
    this.pendingServerRequests.delete(key);
    return this.write({ jsonrpc:"2.0", id:req.id, result });
  }
  replyServerError(id, error) {
    const key = String(id), req = this.pendingServerRequests.get(key);
    if (!req) return false;
    this.pendingServerRequests.delete(key);
    return this.write({ jsonrpc:"2.0", id:req.id, error });
  }
  write(message) {
    if (!this.alive || this.detached || this.child.detached || !this.child.stdin?.writable) return false;
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
    return true;
  }
  notify(method, params) {
    return this.write(params === undefined ? { jsonrpc:"2.0", method } : { jsonrpc:"2.0", method, params });
  }
  request(method, params) {
    return new Promise((done, fail) => {
      if (!this.alive || this.detached || this.child.detached || !this.child.stdin?.writable) {
        fail(Object.assign(Error("ACP connection is no longer writable."), { notSent:true, detached:Boolean(this.detached || this.child.detached) }));
        return;
      }
      const id = ++this.seq;
      this.waiting.set(id, { done, fail });
      this.write({ jsonrpc:"2.0", id, method, params });
    });
  }
  async call(method, params) { await this.ready; return this.request(method, params); }
  close({ reason = "", sessionId = "" } = {}) {
    if (sessionId && this.alive && !this.detached && !this.child.detached && this.caps.supportsClose) {
      try { this.write({ jsonrpc:"2.0", id:++this.seq, method:"session/close", params:{ sessionId } }); } catch {}
    }
    this.alive = false;
    this.pendingServerRequests.clear();
    const err = Error(`${this.agent || "ACP agent"} closed.`);
    for (const waiter of this.waiting.values()) waiter.fail(err);
    this.waiting.clear();
    try { this.child.kill("SIGTERM", reason ? { reason } : undefined); } catch { /* It already ended. */ }
  }
}

async function openAcpSession(server, { cwd, resume = null, additionalDirectories = [], mcpServers = [], retryStartDelayMs = 250 } = {}) {
  const dirs = [...new Set((additionalDirectories || []).filter(Boolean))];
  const servers = Array.isArray(mcpServers) ? mcpServers : [];
  const base = { cwd, mcpServers:servers, ...(dirs.length && server.caps.supportsAdditionalDirs ? { additionalDirectories:dirs } : {}) };
  if (resume) {
    const method = server.caps.supportsResume ? "session/resume" : "session/load";
    const opened = await server.request(method, { sessionId:resume, ...base });
    return { ...(opened || {}), sessionId:opened?.sessionId || resume, resumed:true };
  }
  let opened;
  try {
    opened = await server.request("session/new", base);
  } catch (error) {
    // `agy acp` can hit a transient SQLite opener race ("initialized by another opener") on `session/new`
    // while keeping its booted backend alive. Retrying once in-process avoids a ~25s cold reboot.
    if (server.agent === "antigravity" && server.alive && !server.detached && !server.child?.detached && isAntigravityStartFailed(error?.message)) {
      if (retryStartDelayMs > 0) await new Promise(resolve => { const t = setTimeout(resolve, retryStartDelayMs); t.unref?.(); });
      if (!server.alive || server.detached || server.child?.detached) throw error;
      opened = await server.request("session/new", base);
    } else {
      throw error;
    }
  }
  if (!opened?.sessionId) throw Object.assign(Error("ACP agent did not return a session id."), { protocol:true });
  return { ...opened, resumed:false };
}

async function applyAcpConfig(server, sessionId, opened, { agent = "", model = "", effort = "", mode = "" } = {}) {
  let configOptions = Array.isArray(opened?.configOptions) ? opened.configOptions : [];
  const findOpt = (id, category) => configOptions.find(o => o?.id === id) || (category ? configOptions.find(o => o?.category === category) : null);
  const setOption = async (configId, value) => {
    const res = await server.request("session/set_config_option", { sessionId, configId, value });
    if (Array.isArray(res?.configOptions)) configOptions = res.configOptions;
    return res;
  };
  if (mode) {
    const modeOpt = findOpt("mode", "mode");
    const modeId = modeOpt?.id || "mode";
    if (!modeOpt || modeOpt.currentValue !== mode) {
      const offered = !modeOpt?.options?.length || modeOpt.options.some(o => o?.value === mode);
      if (offered) {
        try { await setOption(modeId, mode); }
        catch (err) {
          if (opened?.modes?.availableModes?.some(m => m?.id === mode)) {
            await server.request("session/set_mode", { sessionId, modeId:mode });
          } else {
            throw err;
          }
        }
      }
    }
  }
  let effectiveModel = String(model || "").trim();
  let effectiveEffort = String(effort || "").trim();
  if (agent === "antigravity" && effectiveModel) {
    const modelOpt = findOpt("model", "model");
    const split = effectiveModel.match(AGY_TIER_SUFFIX);
    if (split && (!modelOpt?.options?.length || !modelOpt.options.some(o => o?.value === effectiveModel))) {
      effectiveModel = split[1];
      if (!effectiveEffort) effectiveEffort = split[2].toLowerCase();
    }
  }
  if (effectiveModel) {
    const modelOpt = findOpt("model", "model");
    const modelId = modelOpt?.id || "model";
    if (!modelOpt || modelOpt.currentValue !== effectiveModel) {
      await setOption(modelId, effectiveModel);
    }
  }
  if (effectiveEffort) {
    const thoughtOpt = findOpt(defaultThoughtConfigId(agent), "thought_level");
    const thoughtId = thoughtOpt?.id || defaultThoughtConfigId(agent);
    if ((thoughtOpt || !configOptions.length) && (!thoughtOpt || thoughtOpt.currentValue !== effectiveEffort)) {
      await setOption(thoughtId, effectiveEffort);
    }
  }
  return { configOptions, model:activeModelFromConfig({ ...opened, configOptions }, effectiveModel) };
}

function acpPromptOutcome(result) {
  const stop = result?.stopReason || "end_turn";
  if (stop === "cancelled") return { code:1, reason:"It was interrupted." };
  if (stop === "refusal") return { code:1, reason:"The agent refused that request." };
  if (stop === "max_tokens") return { code:1, reason:"The agent hit its output token limit before finishing." };
  if (stop === "max_turn_requests") return { code:1, reason:"The agent hit its turn request limit before finishing." };
  if (stop === "error") return { code:1, reason:String(result?.error?.message || result?.error || "The agent stopped with an error.").trim() };
  return { code:0, reason:"" };
}

function isAcpProtocolFallbackError(error, stage) {
  if (!error || error.detached) return false;
  if (error.protocol) return true;
  if (stage === "init") return true;
  if (error.rpc?.code === -32601) return true;
  return false;
}

function matchesAcpOutcome(outcome, sessionId, promptId) {
  if (!outcome || !Number.isSafeInteger(outcome.out) || outcome.out <= 0 || !sessionId || outcome.sessionId !== sessionId) return false;
  if (![0, 1].includes(outcome.result?.code) || typeof outcome.result.reason !== "string") return false;
  if (promptId !== undefined && outcome.promptId !== undefined) return outcome.promptId === promptId;
  return true;
}

function noActiveTurn() { return Object.assign(Error("No turn is running to take this."), { code:"STEER_UNAVAILABLE" }); }

// Shared turn + multi-mode steering state machine used by both `runAcpTurn` and `followAcpTurn`.
function createAcpTurnController(server, {
  agent = "",
  onPromptResult = null,
  onPromptStarted = null,
  onFinished = null,
  concurrentGraceMs = 300,
  cancelSteerTimeoutMs = 4000,
} = {}) {
  const inFlight = new Map();
  const supersededWaiters = new Set();
  const pendingCancelSteers = [];
  let sessionId = null;
  let steeringInProgress = false;
  let done = false;

  const setSession = id => { if (id) sessionId = id; };
  const markDone = (result, identity) => {
    if (done) return;
    done = true;
    const err = Object.assign(Error("Its turn has ended."), { notSent:true });
    for (const w of supersededWaiters) w.onDone();
    supersededWaiters.clear();
    while (pendingCancelSteers.length) {
      const s = pendingCancelSteers.shift();
      clearTimeout(s.timer);
      s.reject(err);
    }
    onFinished?.(result, identity);
  };

  const handlePromptSettled = (id, { result = null, error = null } = {}) => {
    const entry = inFlight.get(id);
    if (!entry) return;
    inFlight.delete(id);
    if (result) onPromptResult?.(result, { id, sessionId });
    // Notify concurrent-prompt steer waiters that an earlier prompt settled (superseded by the newer prompt).
    for (const w of [...supersededWaiters]) w.onSettled(id, error);

    if (done) return;
    if (error?.detached) return;

    // If a cancel+reprompt steer is waiting for this turn to stop, launch the steered prompt on the same session now!
    if (pendingCancelSteers.length > 0 && inFlight.size === 0) {
      const batch = pendingCancelSteers.splice(0, pendingCancelSteers.length);
      for (const s of batch) clearTimeout(s.timer);
      const combined = batch.map(s => s.text).join("\n\n");
      const next = sendPrompt(combined, { isSteer:true });
      steeringInProgress = false;
      next.accepted.then(
        () => { for (const s of batch) s.resolve(true); },
        err => { for (const s of batch) s.reject(err); },
      );
      return;
    }

    // Another prompt is still in flight (e.g., Antigravity concurrent Lease.Steer) or handoff is underway.
    if (inFlight.size > 0 || steeringInProgress) return;

    if (error) {
      markDone({ code:1, reason:error.message || "ACP prompt failed." }, { sessionId, promptId:id });
    } else {
      markDone(acpPromptOutcome(result), { sessionId, promptId:id });
    }
  };

  const trackExistingPrompt = id => {
    if (inFlight.has(id)) return;
    inFlight.set(id, { id });
  };

  const sendPrompt = (text, { isSteer = false, lockDir = "", liveInput = null, ownerGone = null } = {}) => {
    if (!sessionId || !server.alive || server.detached || server.child?.detached) {
      const err = Object.assign(Error("ACP connection is no longer writable."), { notSent:true, detached:Boolean(server.detached || server.child?.detached) });
      return { id:null, accepted:Promise.reject(err), settled:Promise.reject(err) };
    }
    let id = null;
    let rpcPromise = null;
    if (!isSteer && lockDir) {
      const lock = acquireTurnSubmitLock(lockDir);
      try {
        if (lock.status === "ambiguous") {
          const recheck = parseAcpInputLog(liveInput ? liveInput() : "");
          if (recheck.promptReqs.length) return { id:recheck.promptReqs.at(-1).id, skipped:true, accepted:Promise.resolve(true), settled:Promise.resolve(null) };
          return { id:null, ambiguous:true, accepted:Promise.reject(Error("ACP turn submission was interrupted in an unknown state.")), settled:Promise.resolve(null) };
        }
        if (lock.status !== "acquired") return { id:null, skipped:true, accepted:Promise.resolve(false), settled:Promise.resolve(null) };
        if (ownerGone?.() || !server.alive || server.detached || server.child?.detached) return { id:null, skipped:true, accepted:Promise.resolve(false), settled:Promise.resolve(null) };
        const existing = parseAcpInputLog(liveInput ? liveInput() : "");
        if (existing.promptReqs.length) return { id:existing.promptReqs.at(-1).id, skipped:true, accepted:Promise.resolve(true), settled:Promise.resolve(null) };
        if (existing.corruptTail) return { id:null, corrupt:true, accepted:Promise.reject(Error("ACP input log contains an incomplete frame.")), settled:Promise.resolve(null) };
        id = server.seq + 1;
        inFlight.set(id, { id });
        rpcPromise = server.request("session/prompt", { sessionId, prompt:[{ type:"text", text }] });
      } finally {
        lock.release();
      }
    } else {
      id = server.seq + 1;
      inFlight.set(id, { id });
      rpcPromise = server.request("session/prompt", { sessionId, prompt:[{ type:"text", text }] });
    }
    onPromptStarted?.(id, { isSteer });

    let acceptResolve, acceptReject, acceptSettled = false;
    const resolveAccept = () => { if (!acceptSettled) { acceptSettled = true; acceptResolve(true); } };
    const rejectAccept = err => { if (!acceptSettled) { acceptSettled = true; acceptReject(err); } };
    const accepted = new Promise((res, rej) => { acceptResolve = res; acceptReject = rej; });

    const settled = rpcPromise.then(
      result => {
        resolveAccept();
        handlePromptSettled(id, { result });
        return result;
      },
      error => {
        rejectAccept(error);
        handlePromptSettled(id, { error });
        return null;
      },
    );

    if (isSteer) {
      const grace = setTimeout(resolveAccept, concurrentGraceMs);
      grace.unref?.();
      settled.finally(() => clearTimeout(grace));
    } else {
      resolveAccept();
    }
    return { id, accepted, settled };
  };

  const steer = async text => {
    if (done || !server.alive || server.detached || server.child?.detached || !sessionId || (inFlight.size === 0 && !steeringInProgress)) {
      throw noActiveTurn();
    }
    // Mode A: Native ACP `_session/steering` (e.g., OpenCode 2.x -> V2 `delivery: "steer"`).
    if (server.caps.supportsNativeSteer) {
      const res = await server.request("_session/steering", { sessionId, prompt:[{ type:"text", text }] });
      if (res?.outcome === "promptRequired") throw noActiveTurn();
      return true;
    }
    // Mode B: Concurrent `session/prompt` mid-turn steer (e.g., Antigravity `agy acp` `Lease.Steer`).
    if (server.caps.supportsConcurrentSteer) {
      const priorIds = new Set(inFlight.keys());
      const { id:newId, accepted } = sendPrompt(text, { isSteer:true });
      if (!newId) throw noActiveTurn();
      return await new Promise((resolve, reject) => {
        let finishedWait = false;
        const doneWait = (ok, val) => {
          if (finishedWait) return;
          finishedWait = true;
          supersededWaiters.delete(waiter);
          if (ok) resolve(val); else reject(val);
        };
        const waiter = {
          onSettled(settledId, err) {
            if (settledId === newId && err) doneWait(false, err);
            else if (priorIds.has(settledId)) doneWait(true, true);
          },
          onDone() { doneWait(false, Error("Its turn has ended.")); },
        };
        supersededWaiters.add(waiter);
        accepted.then(() => doneWait(true, true), err => doneWait(false, err));
      });
    }
    // Mode C: Same-process `session/cancel` + immediate `session/prompt` (e.g., Kimi 0.35, OpenCode 1.19).
    return await new Promise((resolve, reject) => {
      steeringInProgress = true;
      const entry = {
        text,
        resolve,
        reject,
        timer:setTimeout(() => {
          const idx = pendingCancelSteers.indexOf(entry);
          if (idx >= 0) pendingCancelSteers.splice(idx, 1);
          if (!pendingCancelSteers.length) steeringInProgress = false;
          reject(Error("The agent did not interrupt in time."));
        }, cancelSteerTimeoutMs),
      };
      entry.timer.unref?.();
      pendingCancelSteers.push(entry);
      const sent = server.notify("session/cancel", { sessionId });
      if (!sent) {
        const idx = pendingCancelSteers.indexOf(entry);
        if (idx >= 0) pendingCancelSteers.splice(idx, 1);
        clearTimeout(entry.timer);
        if (!pendingCancelSteers.length) steeringInProgress = false;
        reject(Object.assign(Error("ACP connection is no longer writable."), { notSent:true }));
      }
    });
  };

  return {
    get sessionId() { return sessionId; },
    get inFlightCount() { return inFlight.size; },
    setSession,
    trackExistingPrompt,
    handlePromptSettled,
    sendPrompt,
    steer,
    markDone,
    hasInFlight:id => inFlight.has(id),
  };
}

// Start one Work on a fresh ACP server: initialize -> open/resume session -> configure model/effort/mode -> run prompt (with live steering).
function runAcpTurn(server, {
  cwd, resume = null, additionalDirectories = [], model = "", effort = "", mode = "", input = "",
  onInitialized = null, onSession = null, onConfigured = null, onBeforeTurn = null, onStarted = null, onPromptResult = null,
  concurrentGraceMs = 300, cancelSteerTimeoutMs = 4000, retryStartDelayMs = 250,
}) {
  let finish = null, done = false, stage = "init";
  const ended = new Promise(resolve => { finish = resolve; });
  const finished = (result, identity) => {
    if (done) return;
    done = true;
    if (identity && server.outputEnd) server.turnOutcome = { ...identity, out:server.outputEnd, result };
    finish(result);
  };

  const ctrl = createAcpTurnController(server, {
    agent:server.agent,
    onPromptResult,
    onPromptStarted:(id, info) => { if (!info.isSteer) onStarted?.(id); },
    onFinished:finished,
    concurrentGraceMs,
    cancelSteerTimeoutMs,
  });
  server.turnController = ctrl;

  server.child.on("close", code => {
    ctrl.markDone({ code:code || 1, reason:server.tail.trim().split("\n").pop() || `${server.agent || "ACP agent"} stopped before it finished.`, closed:true, ...(stage === "init" ? { protocol:true } : {}) });
  });

  (async () => {
    const initResult = await server.ready;
    onInitialized?.(initResult, server.caps);
    stage = "session";
    const opened = await openAcpSession(server, { cwd, resume, additionalDirectories, retryStartDelayMs });
    ctrl.setSession(opened.sessionId);
    onSession?.(opened.sessionId, opened);
    stage = "config";
    const configured = await applyAcpConfig(server, opened.sessionId, opened, { agent:server.agent, model, effort, mode });
    onConfigured?.(configured);
    onBeforeTurn?.(opened.sessionId);
    stage = "prompt";
    const keepDir = server.child?.dir || "";
    const liveInput = keepDir ? () => { try { return fs.readFileSync(path.join(keepDir, "input"), "utf8"); } catch { return ""; } } : null;
    const sent = ctrl.sendPrompt(input, { lockDir:keepDir, liveInput });
    if (sent.ambiguous || sent.corrupt) {
      ctrl.markDone({ code:1, reason:"ACP turn submission was interrupted in an unknown state.", protocol:true });
    }
  })().catch(error => {
    if (!error?.detached) {
      ctrl.markDone({ code:1, reason:error.message, ...(isAcpProtocolFallbackError(error, stage) ? { protocol:true } : {}) });
    }
  });

  return ended;
}

// Reattach to an already-running kept ACP process after PenEcho restarts.
function followAcpTurn(server, {
  sessionId = null, savedOutcome = null, phase = "prompt",
  cwd = "", resume = null, additionalDirectories = [], model = "", effort = "", mode = "", input = "",
  inputText = "", readInput = null, isDetached = null,
  onInitialized = null, onSession = null, onConfigured = null, onBeforeTurn = null, onStarted = null, onPromptResult = null,
  concurrentGraceMs = 300, cancelSteerTimeoutMs = 4000, retryStartDelayMs = 250,
} = {}) {
  let finish = null, done = false;
  const ended = new Promise(resolve => { finish = resolve; });
  const keepDir = server.child?.dir || "";
  const liveInput = () => {
    if (typeof readInput === "function") { try { return String(readInput() || ""); } catch { return ""; } }
    if (keepDir) { try { return fs.readFileSync(path.join(keepDir, "input"), "utf8"); } catch { return ""; } }
    return String(inputText || "");
  };
  const ownerGone = () => Boolean(done || !server.alive || server.detached || server.child?.detached || isDetached?.());
  const resolveOnce = (result, identity) => {
    if (done) return;
    done = true;
    if (identity && server.outputEnd) server.turnOutcome = { ...identity, out:server.outputEnd, result };
    finish(result);
  };

  const ctrl = createAcpTurnController(server, {
    agent:server.agent,
    onPromptResult,
    onPromptStarted:(id, info) => { if (!info.isSteer) onStarted?.(id); },
    onFinished:resolveOnce,
    concurrentGraceMs,
    cancelSteerTimeoutMs,
  });
  server.turnController = ctrl;

  const initialLog = parseAcpInputLog(liveInput());
  let observedSessionId = sessionId || initialLog.promptReqs.at(-1)?.params?.sessionId || initialLog.sessionReq?.params?.sessionId || null;
  if (observedSessionId) ctrl.setSession(observedSessionId);
  // If multiple prompt requests exist in the keeper input log (e.g. after mid-turn steer), check which ones already
  // received responses before `child.offsets.out` so we never wait forever for an already-superseded prompt ID.
  const settledBeforeAttach = new Set();
  if (initialLog.promptReqs.length && keepDir && Number(server.child?.offsets?.out) > 0) {
    try {
      const cap = Number(server.child.offsets.out);
      const fd = fs.openSync(path.join(keepDir, "out"), "r");
      try {
        const len = Math.min(cap, fs.fstatSync(fd).size);
        const buf = Buffer.alloc(len);
        const got = fs.readSync(fd, buf, 0, len, 0);
        const wanted = new Set(initialLog.promptReqs.map(r => r.id).filter(id => id !== undefined));
        for (const raw of buf.subarray(0, got).toString("utf8").split("\n")) {
          if (!raw.trim() || !raw.includes('"id"')) continue;
          let m; try { m = JSON.parse(raw); } catch { continue; }
          if (m && m.id !== undefined && !m.method && wanted.has(m.id)) settledBeforeAttach.add(m.id);
        }
      } finally { fs.closeSync(fd); }
    } catch { /* Fall back to tracking the latest prompt request. */ }
  }
  const activePromptReqs = initialLog.promptReqs.filter(r => r.id !== undefined && !settledBeforeAttach.has(r.id));
  for (const req of activePromptReqs) ctrl.trackExistingPrompt(req.id);
  let observedPrompt = initialLog.promptReqs.length > 0 || phase === "prompt";
  const lastPromptId = initialLog.promptReqs.at(-1)?.id;
  const hasSavedOutcome = matchesAcpOutcome(savedOutcome, observedSessionId, lastPromptId);
  const restoreOutcome = () => {
    server.turnOutcome = savedOutcome;
    resolveOnce(savedOutcome.result);
  };
  if (hasSavedOutcome && !ownerGone() && savedOutcome.out <= server.child.offsets?.out) {
    restoreOutcome();
    return ended;
  }

  const seenResponses = new Map(), responseWaiters = new Map();
  const prevResponse = server.onResponse;
  server.onResponse = msg => {
    prevResponse?.(msg);
    if (msg.id === undefined || ownerGone()) return;
    seenResponses.set(msg.id, msg);
    const waiter = responseWaiters.get(msg.id);
    if (waiter) {
      responseWaiters.delete(msg.id);
      if (msg.error) waiter.fail(Object.assign(Error(msg.error.message || "ACP agent refused that."), { rpc:msg.error }));
      else waiter.done(msg.result);
    }
    const parsed = parseAcpInputLog(liveInput());
    if (parsed.init && msg.id === parsed.init.id && msg.result) {
      server.setInitResult(msg.result);
      onInitialized?.(msg.result, server.caps);
    }
    if (parsed.sessionReq && msg.id === parsed.sessionReq.id && !msg.error) {
      const sid = msg.result?.sessionId || parsed.sessionReq.params?.sessionId || "";
      if (sid && !observedSessionId) {
        observedSessionId = sid;
        ctrl.setSession(sid);
        onSession?.(sid, msg.result || {});
      }
    }
    const matchedPrompt = parsed.promptReqs.find(r => r.id === msg.id);
    if (matchedPrompt) {
      observedPrompt = true;
      if (!server.waiting.has(msg.id)) {
        ctrl.trackExistingPrompt(msg.id);
        ctrl.handlePromptSettled(msg.id, msg.error
          ? { error:Object.assign(Error(msg.error.message || "ACP prompt failed."), { rpc:msg.error }) }
          : { result:msg.result || {} });
      }
    }
  };

  const waitResponse = id => {
    if (seenResponses.has(id)) {
      const msg = seenResponses.get(id);
      return msg.error ? Promise.reject(Object.assign(Error(msg.error.message || "ACP agent refused that."), { rpc:msg.error })) : Promise.resolve(msg.result);
    }
    return new Promise((doneRes, failRes) => {
      if (ownerGone()) { failRes(Object.assign(Error("Detached from ACP agent."), { detached:true })); return; }
      responseWaiters.set(id, { done:doneRes, fail:failRes });
    });
  };
  const cancelWaiters = detached => {
    const err = Object.assign(Error(detached ? "Detached from ACP agent." : `${server.agent || "ACP agent"} stopped before it answered.`), detached ? { detached:true } : {});
    for (const waiter of responseWaiters.values()) waiter.fail(err);
    responseWaiters.clear();
  };

  const prevNote = server.onNote;
  server.onNote = note => {
    if (note?.method === "session/update") {
      if (note.params?.sessionId && !observedSessionId) {
        observedSessionId = note.params.sessionId;
        ctrl.setSession(observedSessionId);
      }
      observedPrompt = true;
    }
    prevNote?.(note);
  };

  server.child.on("close", code => {
    cancelWaiters(false);
    if (!done && hasSavedOutcome && !isDetached?.() && savedOutcome.out <= server.child.offsets?.out) {
      restoreOutcome();
      return;
    }
    ctrl.markDone({ code:code || 1, reason:server.tail.trim().split("\n").pop() || `${server.agent || "ACP agent"} stopped before it finished.`, closed:true });
  });

  let delayTimer = null, wakeDelay = null;
  server.child.on("detach", () => {
    clearTimeout(delayTimer);
    wakeDelay?.();
    cancelWaiters(true);
  });

  const promptAlreadySent = hasSavedOutcome || observedPrompt;
  if (!promptAlreadySent && input) {
    (async () => {
      await new Promise(resolve => { wakeDelay = resolve; delayTimer = setTimeout(resolve, 150); delayTimer.unref?.(); });
      wakeDelay = null;
      if (ownerGone() || observedPrompt) return;
      let log = parseAcpInputLog(liveInput());
      if (log.promptReqs.length) {
        for (const r of log.promptReqs) if (r.id !== undefined && !seenResponses.has(r.id)) ctrl.trackExistingPrompt(r.id);
        observedPrompt = true;
        return;
      }
      if (log.corruptTail) {
        ctrl.markDone({ code:1, reason:"ACP input log contains an incomplete frame from an interrupted turn submission.", protocol:true });
        return;
      }
      if (!log.init) {
        if (ownerGone()) return;
        const initRes = await server.request("initialize", { protocolVersion:1, clientCapabilities:{}, clientInfo:{ name:server.clientName, title:"PenEcho", version:"1" } });
        if (ownerGone()) return;
        server.setInitResult(initRes);
        onInitialized?.(initRes, server.caps);
      } else if (log.init.id !== undefined && !server.initResult) {
        const initRes = await waitResponse(log.init.id);
        if (ownerGone()) return;
        server.setInitResult(initRes);
        onInitialized?.(initRes, server.caps);
      }
      if (ownerGone() || observedPrompt) return;
      log = parseAcpInputLog(liveInput());
      if (log.promptReqs.length) {
        for (const r of log.promptReqs) if (r.id !== undefined && !seenResponses.has(r.id)) ctrl.trackExistingPrompt(r.id);
        observedPrompt = true;
        return;
      }
      let opened = null;
      if (!observedSessionId) {
        if (log.sessionReq && log.sessionReq.id !== undefined) {
          opened = await waitResponse(log.sessionReq.id);
          if (ownerGone()) return;
          observedSessionId = opened?.sessionId || log.sessionReq.params?.sessionId || null;
          if (observedSessionId) {
            ctrl.setSession(observedSessionId);
            onSession?.(observedSessionId, opened || {});
          }
        } else {
          opened = await openAcpSession(server, { cwd, resume, additionalDirectories, retryStartDelayMs });
          if (ownerGone()) return;
          observedSessionId = opened.sessionId;
          ctrl.setSession(observedSessionId);
          onSession?.(observedSessionId, opened);
        }
      }
      if (ownerGone() || observedPrompt || !observedSessionId) return;
      if (!log.configReqs.length && (mode || model || effort)) {
        const configured = await applyAcpConfig(server, observedSessionId, opened || {}, { agent:server.agent, model, effort, mode });
        if (ownerGone()) return;
        onConfigured?.(configured);
      }
      onBeforeTurn?.(observedSessionId);
      if (ownerGone() || observedPrompt) return;
      const sent = ctrl.sendPrompt(input, { lockDir:keepDir, liveInput, ownerGone });
      if (sent.ambiguous || sent.corrupt) {
        ctrl.markDone({ code:1, reason:"ACP turn submission was interrupted in an unknown state before completing.", protocol:true });
      }
    })().catch(error => {
      if (!error?.detached && !ownerGone()) ctrl.markDone({ code:1, reason:error.message, protocol:true });
    });
  }
  return ended;
}

function steerAcpTurn(server, text) {
  if (!server?.turnController) return Promise.reject(noActiveTurn());
  return server.turnController.steer(text);
}

module.exports = {
  AcpServer,
  runAcpTurn,
  followAcpTurn,
  steerAcpTurn,
  openAcpSession,
  applyAcpConfig,
  pickPermissionOption,
  capabilitiesOf,
  parseAcpInputLog,
  acpPromptOutcome,
};
