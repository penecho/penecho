"use strict";
// Works that are running, also those an earlier PenEcho left running: finding them again, who owns a Line, and closing.
const { StringDecoder, diagnosticDecoder } = require("../../agents/agent-process.js");
const { takeLines } = require("../../../packages/platform/line-split.js");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../projects/format.js");
const { KEEPER:KEEPER_SCRIPT } = require("../../agents/kept-child.js");
const { isPidAlive } = require("../../../packages/platform/instance-control.js");
const { failure, writeAtomic } = require("../../projects/store.js");
const { parseAppServer, parseAcpUpdate, flushAcpState, userLine, isResult, backgroundOf } = require("../../agents/activity.js");
const ClaudeResults = require("../../agents/claude-results.js");
const { CodexServer, followTurn, steerTurn, turnResult } = require("../../agents/codex-server.js");
const { AcpServer, followAcpTurn, steerAcpTurn } = require("../../agents/acp-server.js");
const RunWatch = require("../../agents/run-watch.js");
const { killWindowsTrees } = require("../../../packages/platform/windows-processes.js");
const { stopSiblingSync } = require("../../insights/home-statistics.js");
const { KEEP_NOTE_MS, KEPT_FIELDS, LOG_LIMIT, claudeStream, trackKeeperFrames } = require("./run-output.js");
const { openSteps } = require("./steps.js");
const { PROMPT_HEAD, UNNAMED_SLACK_MS } = require("./names.js");

module.exports = class Running {
  // What a run under a keeper needs to be taken up again by a PenEcho started later (reattach): kept beside its agent's output,
  // with how far that output has been read. Written a moment after the agent says something, and at once when asked.
  keepNote(project, slug, run, now = false, { strict = false } = {}) {
    const dir = (run.child?.kept && run.child.dir) || run.keepDir;
    if (!dir || run.child?.closed) return;
    const write = () => {
      run.keepTimer = null;
      if (run.child?.closed || run.child?.detached) return;
      const fields = {};
      for (const name of KEPT_FIELDS) if (run[name] !== undefined && typeof run[name] !== "function") fields[name] = run[name];
      if (run.server?.turnOutcome) fields.turnOutcome = run.server.turnOutcome;
      const pending = this.serializePendingRequests(run);
      if (pending.length) fields.pendingToolRequests = pending;
      const offsets = run.child?.offsets ? { ...run.child.offsets } : { out:0, err:0 };
      const frame = offsets.out === run.chunkOffset ? run.frameOffset : Infinity;
      offsets.out = Math.max(0, Math.min(offsets.out, frame, run.partialOffset ?? (offsets.out - Buffer.byteLength(run.server?.buffer || run.buffer || "")), run.tokenDirtyOffset ?? Infinity, run.piDirtyOffset ?? Infinity));
      const data = JSON.stringify({ projectId:project.id, slug, launchId:run.launchId || "", mode:run.keepMode || {}, attempt:run.tokenAttempt?.id || "", offsets, fields });
      if (!strict && run.lastKeepData === data && (!now || fs.existsSync(path.join(dir, "run.json")))) return;
      if (strict) { writeAtomic(path.join(dir, "run.json"), data); run.lastKeepData = data; return; }
      try { writeAtomic(path.join(dir, "run.json"), data); run.lastKeepData = data; } catch { /* Written again next time. */ }
    };
    if (now || strict) {
      const activeRun = !this.closing && !run.stopping && !run.detaching && !run.tokenAttempt?.endedAt && !run.ending;
      if (activeRun && (run.tokenTimer || run.tokenDirty)) this.saveTokens(project, slug, run, { checkpoint:true });
      else if (!activeRun && (run.tokenTimer || run.tokenDirty || run.tokenCanonicalDirty)) this.saveTokens(project, slug, run, { immediate:true });
      this.conversations.flush();
      clearTimeout(run.keepTimer); write(); return;
    }
    if (!run.keepTimer) { run.keepTimer = setTimeout(write, KEEP_NOTE_MS); run.keepTimer.unref?.(); }
  }
  // A Work whose agent a PenEcho before this one started, under a keeper. It kept working while no PenEcho ran; it is followed
  // again from where that PenEcho had read to, with words for it, Stop and its end as before. One that ended meanwhile ends now.
  reattach(entry) {
    const dir = entry.keep;
    const normalClose = fs.existsSync(path.join(dir, "normal-close"));
    let watchdog = "";
    try { watchdog = fs.readFileSync(path.join(dir, "watchdog-kill"), "utf8"); } catch { /* Ordinary run. */ }
    const watchdogStop = watchdog === "end" || watchdog === "stuck";
    if (entry.userStopped || entry.stopping || entry.discoveryIncomplete || fs.existsSync(path.join(dir, "stopped-by-user")) || (fs.existsSync(path.join(dir, "kill")) && !normalClose && !watchdogStop)) return false;
    const hasSpec = fs.existsSync(path.join(dir, "spec.json")), hasClaim = fs.existsSync(path.join(dir, "claim.json")), hasPid = fs.existsSync(path.join(dir, "pid.json")), hasExit = fs.existsSync(path.join(dir, "exit.json"));
    // If PenEcho crashed after allocating the keeper dir + run.json BEFORE writing spec.json/spawning the keeper,
    // remove the unused dir so recovery launches the Work cleanly once.
    if (!hasSpec && !hasClaim && !hasPid && !hasExit) {
      try { fs.rmSync(dir, { recursive:true, force:true }); } catch { /* Cleaned up later. */ }
      return false;
    }
    // Fence the spec-only (or corrupt empty-claim) crash window with an atomic per-launch claim (`claim.json`):
    // if spec.json is aged and unclaimed, recovery atomically acquires the cancellation claim BEFORE returning false,
    // guaranteeing any delayed OS keeper that starts later sees `owner:"cancelled"` and exits without spawning the agent.
    let validClaim = null;
    if (hasClaim) {
      try {
        validClaim = JSON.parse(fs.readFileSync(path.join(dir, "claim.json"), "utf8"));
        if (validClaim?.owner === "cancelled") return false;
      } catch { validClaim = null; }
    }
    if (hasSpec && !validClaim && !hasPid && !hasExit) {
      let aged = false;
      try {
        const refFile = hasClaim ? path.join(dir, "claim.json") : path.join(dir, "spec.json");
        aged = Date.now() - fs.statSync(refFile).mtimeMs > 10_000;
      } catch { return false; }
      if (aged) {
        if (this.keeper?.tryCancelLaunchClaim?.(dir, { corruptAfterMs:10_000 })) return false;
        // Keeper beat us to claim.json: fall through and attach to it!
      }
    }
    let saved; try { saved = JSON.parse(fs.readFileSync(path.join(dir, "run.json"), "utf8")); } catch { return false; }
    let project; try { project = this.store.get(saved.projectId); } catch { return false; }
    const slug = saved.slug, key = this.key(project, slug), fields = saved.fields || {};
    if (!fields.stepId || !this.isLine(project, slug)) return false;
    try {
      const step = F.parseLine(this.readDoc(project, slug)).steps.find(s => s.id === fields.stepId);
      if (step?.done && step.off) return false;
    } catch { /* Proceed if doc unreadable. */ }
    const run = { ...fields, stopping:false, detaching:false, stopped:null, buffer:"", tail:fields.tail || "", nowWritten:0, nowOnDisk:fields.now || "", steer:null, lease:null, leaseTimer:null,
      asking:null, answerTool:null, pendingRequests:new Map(), answeredRequestIds:this.answeredRequestIdsFromInput(dir), piRpcWaiters:new Map(), _piRpcSeq:0,
      place:{ project, slug }, heardAt:Date.now(), keepMode:saved.mode || {}, keepDir:dir, launchId:saved.launchId || "", reattached:true, reattachedAt:Date.now() };
    if (run.dialect === "antigravity") {
      let maxAgyStep = -1;
      for (const existing of this.activity.load(project, slug).rows) {
        if (existing.step !== run.stepId || !existing.id) continue;
        const m = String(existing.id).match(/(?:^|:)agy-(?:think-.+-)?(\d+)$/);
        if (m) maxAgyStep = Math.max(maxAgyStep, Number(m[1]));
      }
      if (maxAgyStep >= 0) { run.agyFloorStep = maxAgyStep; run.agyMaxEmittedStep = maxAgyStep; }
    }
    if (watchdogStop) run.ending = watchdog;
    const hadLiveCheckpoint = Boolean(this.readLiveTokenCheckpoint(project, slug, run.stepId));
    run.tokenEvidence = this.tokensOfDetail(project, F.detailPath(slug, run.stepId)) || null;
    if (hadLiveCheckpoint && run.tokenEvidence) run.tokenCanonicalDirty = true;
    run.tokenAttempt = run.tokenEvidence?.attempts?.find(a => a.id === saved.attempt) || null;
    if (!run.tokenAttempt) run.tokenEvidence = null;
    else if (run.sessionId && !run.tokenAttempt.sessionId) run.tokenAttempt.sessionId = run.sessionId;
    const child = this.keeper.attach(dir, saved.offsets);
    let size = 0; try { size = fs.statSync(path.join(dir, "out")).size; } catch { /* Nothing written yet. */ }
    try {
      const exitInfo = JSON.parse(fs.readFileSync(path.join(dir, "exit.json"), "utf8"));
      if (Number.isInteger(exitInfo?.outSize) && exitInfo.outSize >= 0) size = Math.min(size, exitInfo.outSize);
    } catch { /* Still running or no exit marker yet. */ }
    run.replaying = size > (Number(saved.offsets?.out) || 0);
    const replayed = () => { if (run.replaying && child.offsets.out >= size) run.replaying = false; };
    const raw = text => { if (run.written < LOG_LIMIT) { run.written = (run.written || 0) + text.length; try { fs.appendFileSync(run.log, text); } catch { /* Logging must not stop the work. */ } } };
    let ended = false;
    const done = exit => { if (ended) return; ended = true; this.rejectPiRpcWaiters(run, "The agent closed before answering."); this.clearAllPendingRequests(project, slug, run); if (run.ending) exit = run.ending === "end" && !run.lastFailed ? 0 : 1; run.server?.close({ reason:"completed", sessionId:run.sessionId }); this.ended(project, slug, run, exit).catch(error => this.setStatus(project, slug, "stopped", { why:error.message }).catch(() => {})).finally(() => { this.releaseLine(project, run); this.afterUnwatched(project, slug, run); }); };
    run.child = child;
    if (watchdogStop) this.escalateWatchdog(run);
    trackKeeperFrames(run, child);
    if (run.keepMode.protocol === "app-server") {
      const server = new CodexServer({
        child,
        onNote:note => { run.heardAt = Date.now(); raw(`${JSON.stringify(note)}\n`); if (note?.method === "account/rateLimits/updated") this.agentQuotas?.observeCodexNote?.(note); this.observeTokens(project, slug, run, note); this.applyChanges(project, slug, run, parseAppServer(note)); replayed(); this.keepNote(project, slug, run); },
        onServerRequest:msg => this.handleCodexServerRequest(project, slug, run, server, msg),
        onApprovalRequest:msg => this.handleCodexApprovalRequest(project, slug, run, server, msg),
        onServerRequestResolved:rid => this.resolvePendingRequest(project, slug, run, String(rid), { state:"done", output:"Resolved" }),
      });
      run.server = server;
      this.restorePendingRequests(project, slug, run, fields.pendingToolRequests, server);
      server.child.stderr?.on("data", chunk => { run.tail = (run.tail + String(chunk)).slice(-2000); });
      server.child.on("error", () => {});
      run.steer = text => steerTurn(server, { threadId:run.threadId, turnId:run.turnId, input:text });
      const readInput = () => { try { return fs.readFileSync(path.join(dir, "input"), "utf8"); } catch { return ""; } };
      let savedOutcome = fields.turnOutcome;
      // Older checkpoints consumed the terminal notification without saving its outcome.
      // Trust only a terminal frame for this exact thread and turn.
      if (!savedOutcome && fields.runtimeDone && run.threadId && run.turnId && size) {
        const note = RunWatch.lastRows(path.join(dir, "out"), undefined, { maxSize:size }).findLast(n => n.method === "turn/completed"
          && n.params?.threadId === run.threadId && n.params?.turn?.id === run.turnId);
        if (note) savedOutcome = { threadId:run.threadId, turnId:run.turnId, out:size, result:turnResult(note) };
      }
      followTurn(server, {
        savedOutcome,
        threadId:run.threadId || null,
        turnId:run.turnId || null,
        phase:run.keepMode.phase || (run.turnId ? "turn" : "init"),
        resume:run.keepMode.resume || null,
        thread:run.keepMode.thread || null,
        turn:run.keepMode.turn || null,
        input:run.keepMode.prompt || "",
        readInput,
        isDetached:() => Boolean(this.ownerLost(run) || run.stopping),
        onThread:(id, thread) => { run.threadId = id; run.rolloutPath = thread?.path; run.keepMode.phase = "thread"; this.applyChanges(project, slug, run, [{ session:id }]); this.keepNote(project, slug, run, true); },
        onBeforeTurn:() => { run.keepMode.phase = "starting-turn"; this.keepNote(project, slug, run, true); },
        onStarted:id => { run.modelActivityAt = Date.now(); run.turnId = id; run.keepMode.phase = "turn"; this.recordCodexTurn(project, slug, run); this.keepNote(project, slug, run, true); },
      }).then(async result => {
        if (this.ownerLost(run)) return;
        run.runtimeDone = true;
        if (result.reason) run.failed = result.reason;
        this.clearAllPendingRequests(project, slug, run); // Checkpoints the terminal outcome before the await.
        await this.captureCodexRuntime(project, slug, run, { final:true }).catch(() => {});
        done(result.code);
      });
    } else if (run.keepMode.protocol === "acp") {
      const acpCfg = run.keepMode.acp || {};
      const server = new AcpServer({
        child,
        agent:run.agent,
        autoApprovePermissions:acpCfg.autoApprovePermissions !== false,
        initResult:run.keepMode.initResult || null,
        onNote:note => {
          run.heardAt = Date.now();
          run.modelActivityAt = Date.now();
          raw(`${JSON.stringify(note)}\n`);
          this.observeTokens(project, slug, run, note);
          this.applyChanges(project, slug, run, parseAcpUpdate(note, run, run.agent));
          if (run.agent === "antigravity" && note?.method === "session/update" && note.params?.update?.sessionUpdate === "usage_update" && note.params.update.used > 0) {
            this.pullAntigravityUsage(project, slug, run, { fromUsageNote:true });
          }
          replayed();
          this.keepNote(project, slug, run);
        },
      });
      run.server = server;
      server.child.stderr?.on("data", chunk => { const text = String(chunk); raw(text); run.tail = (run.tail + text).slice(-2000); this.keepNote(project, slug, run); });
      server.child.on("error", () => {});
      run.steer = async text => {
        await steerAcpTurn(server, text);
        this.applyChanges(project, slug, run, flushAcpState(run, run.agent));
        run.acpAgyError = "";
        run.turnOver = 0;
        run.turnOverAt = undefined;
        run.recoveredTurn = false;
      };
      const readInput = () => { try { return fs.readFileSync(path.join(dir, "input"), "utf8"); } catch { return ""; } };
      followAcpTurn(server, {
        savedOutcome:fields.turnOutcome,
        sessionId:run.sessionId || null,
        phase:run.keepMode.phase || (run.sessionId ? "prompt" : "init"),
        cwd:acpCfg.cwd || run.workdir || "",
        resume:acpCfg.resume || null,
        additionalDirectories:acpCfg.additionalDirectories || [],
        model:acpCfg.model || "",
        effort:acpCfg.effort || "",
        mode:acpCfg.mode || "",
        input:run.keepMode.prompt || "",
        readInput,
        isDetached:() => Boolean(this.ownerLost(run) || run.stopping),
        onInitialized:initRes => { run.keepMode.phase = "initialized"; run.keepMode.initResult = initRes; this.keepNote(project, slug, run, true); },
        onSession:id => { run.keepMode.phase = "session"; this.applyChanges(project, slug, run, [{ session:id }]); this.keepNote(project, slug, run, true); },
        onConfigured:cfg => { if (cfg?.model) this.applyChanges(project, slug, run, [{ model:cfg.model }]); run.keepMode.phase = "configured"; this.keepNote(project, slug, run, true); },
        onBeforeTurn:() => { run.keepMode.phase = "starting-turn"; this.keepNote(project, slug, run, true); },
        onStarted:() => { run.modelActivityAt = Date.now(); run.keepMode.phase = "prompt"; this.keepNote(project, slug, run, true); },
        onPromptResult:(res, meta) => {
          this.applyChanges(project, slug, run, flushAcpState(run, run.agent));
          if (run.agent === "antigravity") this.pullAntigravityUsage(project, slug, run);
          if (res?.usage) {
            const usageEvt = { type:"acp_prompt_usage", id:`acp:${meta?.sessionId || run.sessionId || ""}:${meta?.id ?? Date.now()}`, usage:res.usage, model:run.modelSeen || "", agent:run.agent };
            raw(`${JSON.stringify(usageEvt)}\n`);
            this.observeTokens(project, slug, run, usageEvt);
          }
          this.keepNote(project, slug, run);
        },
      }).then(result => {
        if (this.ownerLost(run)) return;
        this.applyChanges(project, slug, run, flushAcpState(run, run.agent));
        if (result.code === 0 && !run.acpAgyError) this.applyChanges(project, slug, run, [{ turnEnd:true }]);
        run.runtimeDone = true;
        if (result.reason) { run.failed = result.reason; if (result.code !== 0) raw(`[acp] ${result.reason}\n`); }
        this.clearAllPendingRequests(project, slug, run);
        done(result.code);
      });
    } else {
      const piRpc = run.keepMode.input === "pi-rpc";
      const streaming = Boolean(run.keepMode.streaming || piRpc);
      if (run.keepMode.permissionMode) run.permissionMode = run.keepMode.permissionMode;
      this.restorePendingRequests(project, slug, run, fields.pendingToolRequests, null);
      const outputDecoder = new StringDecoder("utf8"), errorDecoder = diagnosticDecoder({ env:process.env });
      child.stdout.on("data", chunk => {
        const text = outputDecoder.write(chunk); raw(text);
        const split = takeLines(run.buffer, text), lines = split.lines;
        run.buffer = split.rest;
        if (lines.length) run.heardAt = Date.now();
        for (const line of lines) {
          const event = this.outputFrame(project, slug, run, line);
          if (!event) continue;
          const waiting = backgroundOf(event); if (waiting !== null) run.background = waiting;
          if (!isResult(event)) continue;
          if (this.hasBlockingAsking(run)) continue;
          const agyBlocked = run.agent === "antigravity" && !run.lastFailed && this.hasAntigravityPending(run, { includeError:false });
          if (!run.background && !agyBlocked) { run.turnOver ||= Date.now(); run.turnOverAt ||= run.turnOver; }
          if (streaming && !run.background && !agyBlocked && !run.inputClosed) { child.stdin.end(); run.inputClosed = true; }
        }
        replayed();
        this.keepNote(project, slug, run);
      });
      child.stderr.on("data", chunk => { const text = errorDecoder.write(chunk); raw(text); run.tail = (run.tail + text).slice(-2000); this.keepNote(project, slug, run); });
      if (streaming && !run.inputClosed) run.steer = async text => {
        if (run.inputClosed || child.closed) throw failure("STEER_UNAVAILABLE", "Its turn has ended.", 409);
        if (piRpc) await this.sendPiRpcSteer(run, child, text);
        else child.stdin.write(userLine(text, run.dialect));
        if (claudeStream(run)) ClaudeResults.steer(run);
        run.turnOver = 0;
        run.turnOverAt = undefined;
        run.recoveredTurn = false;
      };
      child.on("detach", () => this.rejectPiRpcWaiters(run, "Detached from agent."));
      child.on("error", error => { run.tail += `\n${error.message}\n`; done(1); });
      child.on("close", exit => {
        const last = outputDecoder.end(); if (last) { raw(last); run.buffer += last; }
        const diagnostic = errorDecoder.end(); raw(diagnostic); run.tail = (run.tail + diagnostic).slice(-2000);
        done(exit);
      });
    }
    if (run.lane) { if (!this.lanes.has(key)) this.lanes.set(key, new Map()); this.lanes.get(key).set(run.stepId, run); }
    else this.runs.set(key, run);
    if (run.proxyRun) this.proxyRuns.set(run.proxyRun, { project, slug, run });
    if (!run.lane) this.takeLine(project, slug, run);
    this.claimLineOwner(project, slug, run);
    const reattachedSession = run.sessionId || run.threadId || "";
    if (reattachedSession && !run.stopping) this.conversations.bind(run.agent, reattachedSession, project, slug, run.workdir || "", run.stepId);
    this.reconcileOwnedRun(project, slug, run);
    this.activity.add(project, slug, { kind:"note", text:"PenEcho restarted while this was running. The agent kept working, and PenEcho follows it again.", step:run.stepId });
    return true;
  }
  // Three-state orphan PID identity verification:
  //   "dead"     — process does not exist
  //   "mismatch" — live PID clearly belongs to a different process (PID reuse)
  //   "match"    — live PID positively verified against recorded start time / command
  //   "unknown"  — live PID whose metadata could not be verified (treat as unresolved owner; never signal blindly)
  identifyOrphanPid(pid, entry) {
    if (!isPidAlive(pid)) return "dead";
    const meta = RunWatch.processMeta?.(pid);
    if (!meta) return "unknown";
    if (meta.zombie) return "dead";
    const normCmd = s => String(s || "").trim().replace(/\s+/g, " ");
    let rawExpectedCmd = "";
    let expectedCmd = "";
    let pidAt = 0;
    let keeperAgent = 0, keeperPid = 0;
    if (entry?.keep) {
      try {
        const ids = JSON.parse(fs.readFileSync(path.join(entry.keep, "pid.json"), "utf8"));
        if (ids?.command) { rawExpectedCmd = String(ids.command).trim(); expectedCmd = path.basename(rawExpectedCmd).toLowerCase(); }
        if (Number(ids?.at) > 0) pidAt = Number(ids.at);
        if (Number(ids?.agent) > 0) keeperAgent = Number(ids.agent);
        if (Number(ids?.keeper) > 0) keeperPid = Number(ids.keeper);
      } catch {}
      if (!expectedCmd) {
        try {
          const spec = JSON.parse(fs.readFileSync(path.join(entry.keep, "spec.json"), "utf8"));
          if (spec?.command) { rawExpectedCmd = String(spec.command).trim(); expectedCmd = path.basename(rawExpectedCmd).toLowerCase(); }
        } catch {}
      }
    }
    const refTime = Math.max(Number(entry?.started) || 0, pidAt);
    const hasRootTime = refTime > 0 && meta.startedAt > 0;
    const isKnownKeeperPid = Boolean(entry?.keep && keeperPid > 0 && Number(pid) === keeperPid && Number(pid) !== keeperAgent);
    const procRec = Array.isArray(entry?.procs) ? entry.procs.find(p => Number(p?.pid) === Number(pid)) : null;

    if (isKnownKeeperPid) {
      // At a known keeper PID, ALWAYS require the verified launcher script (`KEEPER_SCRIPT`) and exact directory
      // argument — even when a saved per-PID record (`procRec`) exists — while preserving independent birth-time & command checks.
      const expectedDir = String(entry.keep || "");
      if (!expectedDir.trim()) return "mismatch";
      const expectedB64Arg = `--dir-b64=${Buffer.from(expectedDir, "utf8").toString("base64url")}`;
      const resolvedKeeper = path.resolve(KEEPER_SCRIPT);
      let realKeeper = "";
      try { realKeeper = fs.realpathSync(KEEPER_SCRIPT); } catch {}
      const keeperCandidates = [...new Set([KEEPER_SCRIPT, resolvedKeeper, realKeeper].filter(p => p && path.isAbsolute(p)))];
      const allowedBases = new Set(["node", "node.exe", "electron", "electron.exe", "penecho", "penecho.exe", path.basename(process.execPath).toLowerCase()]);
      const isAllowedExe = exe => {
        const s = String(exe || "");
        if (!s || /(?:^|\s)-/.test(s)) return false;
        return allowedBases.has(path.basename(s).toLowerCase());
      };
      const isVerifiedKeeperScript = script => {
        const s = String(script || "");
        // Never resolve relative script arguments against PenEcho's own cwd: the inspected process may run from a
        // different working directory where that relative path identifies a different file. Compare directly against
        // the trusted absolute launcher paths derived from `KEEPER_SCRIPT`.
        return Boolean(s && path.isAbsolute(s) && keeperCandidates.includes(s));
      };
      const verifyKeeperCommand = () => {
        // 1) Exact OS argv boundaries available (e.g., Linux /proc/<pid>/cmdline or structured process metadata):
        if (Array.isArray(meta.argv)) {
          if (meta.argv.length !== 3) return "mismatch";
          const [exe, script, dirArg] = meta.argv;
          if (!isAllowedExe(exe) || !isVerifiedKeeperScript(script)) return "mismatch";
          if (dirArg === expectedB64Arg || dirArg === expectedDir) return "match";
          return "mismatch";
        }
        // 2) Flat command string without OS argv boundaries (e.g., macOS `ps -ww -o command=`):
        const rawCmd = String(meta.command || "");
        if (!rawCmd.trim()) return "unknown";
        // Trailing/leading whitespace on flat ps output indicates an extra empty argv element (e.g. `""`).
        if (rawCmd !== rawCmd.trim()) return "mismatch";
        const winQuotes = process.platform === "win32";
        let dirToken = "", dirQuoted = false, rest = "";
        if (rawCmd.endsWith(` ${expectedB64Arg}`)) {
          dirToken = expectedB64Arg;
          rest = rawCmd.slice(0, -(expectedB64Arg.length + 1));
        } else if (winQuotes && rawCmd.endsWith(` "${expectedB64Arg}"`)) {
          dirToken = expectedB64Arg;
          dirQuoted = true;
          rest = rawCmd.slice(0, -(expectedB64Arg.length + 3));
        } else if (rawCmd.endsWith(` ${expectedDir}`)) {
          dirToken = expectedDir;
          rest = rawCmd.slice(0, -(expectedDir.length + 1));
        } else if (winQuotes && rawCmd.endsWith(` "${expectedDir}"`)) {
          dirToken = expectedDir;
          dirQuoted = true;
          rest = rawCmd.slice(0, -(expectedDir.length + 3));
        } else {
          return "mismatch";
        }
        if (!rest || rest !== rest.trimEnd()) return "mismatch";
        let scriptToken = "", scriptQuoted = false, beforeScript = "";
        for (const cand of keeperCandidates) {
          if (rest.endsWith(` ${cand}`)) {
            scriptToken = cand;
            beforeScript = rest.slice(0, -(cand.length + 1));
            break;
          }
          if (winQuotes && rest.endsWith(` "${cand}"`)) {
            scriptToken = cand;
            scriptQuoted = true;
            beforeScript = rest.slice(0, -(cand.length + 3));
            break;
          }
        }
        if (!scriptToken) return "mismatch";
        if (!beforeScript || beforeScript !== beforeScript.trim()) return "mismatch";
        const exeQuoted = winQuotes && beforeScript.length >= 2 && beforeScript.startsWith('"') && beforeScript.endsWith('"');
        const exeToken = exeQuoted ? beforeScript.slice(1, -1) : beforeScript;
        if (!isAllowedExe(exeToken)) return "mismatch";
        if (/\s/.test(exeToken)) {
          const plausibleExe = exeToken === process.execPath || (() => { try { return fs.existsSync(exeToken); } catch { return false; } })();
          if (!plausibleExe) return "mismatch";
        }
        // Without OS argv boundaries, unquoted whitespace inside exe, script, or dirToken makes flat space-joined
        // output ambiguous (e.g., `[node, keeper, "/a b"]` vs `[node, keeper, "/a", "b"]`). Withhold "match"!
        if ((/\s/.test(exeToken) && !exeQuoted) || (/\s/.test(scriptToken) && !scriptQuoted) || (/\s/.test(dirToken) && !dirQuoted)) {
          return "unknown";
        }
        if (!exeQuoted && !scriptQuoted && !dirQuoted && rawCmd !== `${exeToken} ${scriptToken} ${dirToken}`) {
          return "mismatch";
        }
        return "match";
      };
      const keeperStatus = verifyKeeperCommand();
      if (keeperStatus === "mismatch") return "mismatch";
      if (hasRootTime && (meta.startedAt > refTime + 120_000 || meta.startedAt < refTime - 15_000)) return "mismatch";
      if (procRec) {
        const hasTime = Number(procRec.startedAt) > 0 && meta.startedAt > 0;
        const hasCmd = Boolean(normCmd(procRec.command) && normCmd(meta.command));
        if (hasTime && Math.abs(meta.startedAt - Number(procRec.startedAt)) > 2_000) return "mismatch";
        if (hasCmd && normCmd(meta.command) !== normCmd(procRec.command)) return "mismatch";
        if (Array.isArray(procRec.argv) && Array.isArray(meta.argv)) {
          if (procRec.argv.length !== meta.argv.length || procRec.argv.some((a, i) => a !== meta.argv[i])) return "mismatch";
        }
        if (keeperStatus === "unknown") return "unknown";
        return (hasTime && hasCmd) ? "match" : "unknown";
      }
      if (keeperStatus === "unknown") return "unknown";
      return hasRootTime ? "match" : "unknown";
    }

    // When per-process identity metadata was captured for a non-keeper PID, require BOTH matching birth time (±2s) AND
    // matching normalized command line for "match"; a partial record lacking either piece stays "unknown".
    if (procRec) {
      const hasTime = Number(procRec.startedAt) > 0 && meta.startedAt > 0;
      const hasCmd = Boolean(normCmd(procRec.command) && normCmd(meta.command));
      if (hasTime && Math.abs(meta.startedAt - Number(procRec.startedAt)) > 2_000) return "mismatch";
      if (hasCmd && normCmd(meta.command) !== normCmd(procRec.command)) return "mismatch";
      if (Array.isArray(procRec.argv) && Array.isArray(meta.argv)) {
        if (procRec.argv.length !== meta.argv.length || procRec.argv.some((a, i) => a !== meta.argv[i])) return "mismatch";
      }
      if (hasTime && hasCmd) return "match";
      return "unknown";
    }
    const isTrackedDescendant = Array.isArray(entry?.pids) && entry.pids.some(p => Number(p) === Number(pid))
      && Number(pid) !== Number(entry?.pid) && Number(pid) !== keeperAgent && Number(pid) !== keeperPid;
    if (isTrackedDescendant) {
      // Descendant PID recorded without per-PID metadata: never discard a later-born helper against the root's command/timestamp.
      // Only a process born strictly before the run started can be ruled out as PID reuse; otherwise treat as unresolved (`unknown`).
      if (refTime > 0 && meta.startedAt > 0 && meta.startedAt < refTime - 15_000) return "mismatch";
      return "unknown";
    }
    if (hasRootTime && (meta.startedAt > refTime + 120_000 || meta.startedAt < refTime - 15_000)) return "mismatch";
    const rawMetaCmd = Array.isArray(meta.argv) && meta.argv.length ? String(meta.argv[0] || "") : String(meta.command || "");
    const hasRootCmd = Boolean(expectedCmd && (rawMetaCmd.trim() || String(meta.command || "").trim()));
    if (hasRootCmd) {
      // Non-keeper PID (agent root): match strictly against the recorded agent executable (never accept keeper fallback).
      const trimmedMeta = String(meta.command || "").trim();
      const lowerMeta = trimmedMeta.toLowerCase();
      const firstToken = Array.isArray(meta.argv) && meta.argv.length ? String(meta.argv[0] || "").trim() : (trimmedMeta.split(/\s+/).filter(Boolean)[0] || "");
      const exeBase = path.basename(firstToken).toLowerCase();
      const fullLower = rawExpectedCmd.toLowerCase();
      const matchesFull = Boolean(fullLower && (
        (Array.isArray(meta.argv) && meta.argv.length && firstToken.toLowerCase() === fullLower)
        || lowerMeta === fullLower
        || lowerMeta.startsWith(`${fullLower} `)
      ));
      const matchesExe = exeBase === expectedCmd || (process.platform === "win32" && exeBase === `${expectedCmd}.exe`);
      if (!matchesFull && !matchesExe) return "mismatch";
    }
    if (hasRootTime && hasRootCmd) return "match";
    return "unknown";
  }
  verifyOrphanPid(pid, entry) {
    const status = this.identifyOrphanPid(pid, entry);
    return status === "match" || status === "unknown";
  }
  orphanPidsOf(entry) {
    const pids = new Set();
    if (Number(entry?.pid) > 0) pids.add(Number(entry.pid));
    if (Array.isArray(entry?.pids)) for (const p of entry.pids) if (Number(p) > 0) pids.add(Number(p));
    if (Array.isArray(entry?.procs)) for (const p of entry.procs) if (Number(p?.pid) > 0) pids.add(Number(p.pid));
    if (entry?.keep) {
      try {
        const ids = JSON.parse(fs.readFileSync(path.join(entry.keep, "pid.json"), "utf8"));
        const killed = fs.existsSync(path.join(entry.keep, "kill")) && !fs.existsSync(path.join(entry.keep, "normal-close"));
        if (Number(ids?.agent) > 0) pids.add(Number(ids.agent));
        if (!killed && Number(ids?.keeper) > 0) pids.add(Number(ids.keeper));
      } catch { /* No pid.json. */ }
    }
    return [...pids].filter(pid => this.verifyOrphanPid(pid, entry));
  }
  orphansOf(project, slug) {
    if (!this.leftRunning?.length) return [];
    const key = this.key(project, slug);
    return this.leftRunning.filter(entry => (typeof entry === "string" ? entry : entry?.key) === key && (Boolean(entry?.discoveryIncomplete) || this.orphanPidsOf(entry).length > 0));
  }
  projectConversations(project) {
    if (!project?.id) return [];
    if (typeof this.conversations?.recordsForProject === "function") return this.conversations.recordsForProject(project.id);
    return Object.values(this.conversations?.records || {}).filter(r => r?.projectId === project.id);
  }
  hasActiveOwner(project, slug) {
    const key = this.key(project, slug);
    if (this.heldWorks(project, slug).length > 0 || this.orphansOf(project, slug).length > 0 || this.live.get(key)?.size) return true;
    for (const r of this.projectConversations(project)) {
      if (r.projectId === project.id && r.slug === slug && (r.active || r.turnOpen) && this.conversations.isActive(r)) return true;
    }
    return false;
  }
  isStoppingLine(project, slug, local) {
    const key = this.key(project, slug);
    return (this.stopActiveCounts.get(key) || 0) > 0 || (local ?? this.heldWorks(project, slug)).some(r => r.stopping);
  }
  async stopOrphans(project, slug, { step = "" } = {}) {
    const orphans = this.orphansOf(project, slug).filter(entry => !step || entry.stepId === step);
    if (!orphans.length) return [];
    const stillAlive = [], stopped = [], unverified = [];
    // Enumerate full descendant trees across ALL verified orphan PIDs in ONE upfront snapshot BEFORE writing any `kill`
    // marker or signaling any root (so a successor taking over after an earlier failed Stop still discovers & kills detached helpers!).
    const initialByEntry = new Map();
    const matchedRoots = [];
    for (const entry of orphans) {
      const pids = this.orphanPidsOf(entry);
      const matched = [], unknown = [];
      for (const pid of pids) {
        const st = this.identifyOrphanPid(pid, entry);
        if (st === "match") { matched.push(pid); matchedRoots.push(pid); }
        else if (st === "unknown") unknown.push(pid);
      }
      initialByEntry.set(entry, { matched, unknown });
    }
    const tableFn = this.processTable || RunWatch.processTable;
    const capture = matchedRoots.length ? await RunWatch.captureTrees(matchedRoots, { processTable:tableFn }) : { ok:true, trees:new Map() };
    if (matchedRoots.length && !capture.ok) {
      for (const entry of orphans) {
        if ((initialByEntry.get(entry)?.matched || []).length) entry.discoveryIncomplete = true;
      }
      this.saveActive();
      throw failure("STOP_FAILED", "Could not enumerate running agent processes from an earlier PenEcho to stop them safely. Try Stop again.", 409);
    }
    // Persist all newly discovered descendants + per-PID metadata onto each orphan entry BEFORE sending any kill signal.
    // A failed-discovery reservation (`discoveryIncomplete`) is cleared ONLY when its root process is still observed live
    // during captureTrees (`rootFound === true`); if the root exited before descendants could be enumerated, keep it unresolved!
    let updatedMeta = false;
    const unresolvedDiscovery = [];
    for (const entry of orphans) {
      const { matched } = initialByEntry.get(entry) || { matched:[] };
      const pidSet = new Set([...(Array.isArray(entry.pids) ? entry.pids : []), ...(Number(entry.pid) > 0 ? [Number(entry.pid)] : [])]);
      const procByPid = new Map((Array.isArray(entry.procs) ? entry.procs : []).map(p => [Number(p?.pid), p]));
      let entryRootCaptured = false;
      let keeperPid = 0, idsAgent = 0;
      if (entry.keep) {
        try {
          const ids = JSON.parse(fs.readFileSync(path.join(entry.keep, "pid.json"), "utf8"));
          if (Number(ids?.keeper) > 0) keeperPid = Number(ids.keeper);
          if (Number(ids?.agent) > 0) idsAgent = Number(ids.agent);
        } catch {}
      }
      // Only capturing the original AGENT process itself (NEVER the keeper wrapper!) accounts for its descendants.
      const expectedAgentPid = Number(entry.agentPid) || idsAgent || (Number(entry.pid) && Number(entry.pid) !== keeperPid ? Number(entry.pid) : 0);
      for (const rootPid of matched) {
        const tree = capture.trees.get(rootPid);
        if (!tree) continue;
        if (tree.rootFound && expectedAgentPid > 0 && Number(rootPid) === expectedAgentPid && Number(rootPid) !== keeperPid) {
          entryRootCaptured = true;
        }
        for (const p of tree.pids) { if (Number(p) > 0) { pidSet.add(Number(p)); updatedMeta = true; } }
        for (const rec of tree.procs) { if (Number(rec?.pid) > 0) { procByPid.set(Number(rec.pid), rec); updatedMeta = true; } }
      }
      if (entry.discoveryIncomplete) {
        if (entryRootCaptured) { entry.discoveryIncomplete = false; updatedMeta = true; }
        else unresolvedDiscovery.push(entry);
      }
      if (pidSet.size) entry.pids = [...pidSet];
      if (procByPid.size) entry.procs = [...procByPid.values()];
    }
    if (updatedMeta) this.saveActive();
    const selfMeta = process.platform !== "win32" ? RunWatch.processMeta?.(process.pid) : null;
    const killPid = (pid, sig, pgidHint = 0) => {
      const meta = RunWatch.processMeta?.(pid);
      const pgid = meta?.pgid || pgidHint;
      // Only signal a POSIX process group (-pid) when the validated process is genuinely its own process group leader (never our own pgid).
      if (pgid === pid && pid !== process.pid && (!selfMeta || pgid !== selfMeta.pgid)) {
        try { process.kill(-pid, sig); return; } catch { /* Fall through to single PID. */ }
      }
      try { process.kill(pid, sig); } catch { /* Already ended. */ }
    };
    const waitDead = async (entry, ms) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (!this.orphanPidsOf(entry).length) return true;
        await new Promise(r => setTimeout(r, 25));
      }
      return !this.orphanPidsOf(entry).length;
    };
    const graceMs = Number.isFinite(this.stopGraceMs) ? this.stopGraceMs : 1000;
    const killMs = Number.isFinite(this.stopKillMs) ? this.stopKillMs : 500;
    // Write keeper markers for all entries with matched PIDs before signaling, then stop and wait for ALL entries in parallel!
    for (const entry of orphans) {
      const { matched } = initialByEntry.get(entry) || { matched:[] };
      if (entry.keep && matched.length) {
        try { fs.writeFileSync(path.join(entry.keep, "stopped-by-user"), String(Date.now())); } catch {}
        try { fs.writeFileSync(path.join(entry.keep, "kill"), "SIGTERM"); } catch {}
      }
    }
    await Promise.all(orphans.map(async entry => {
      const pids = this.orphanPidsOf(entry);
      const matched = [], unknown = [];
      for (const pid of pids) {
        const st = this.identifyOrphanPid(pid, entry);
        if (st === "match") matched.push(pid);
        else if (st === "unknown") unknown.push(pid);
      }
      const pgidOf = pid => (Array.isArray(entry.procs) ? entry.procs.find(p => Number(p?.pid) === Number(pid))?.pgid : 0) || 0;
      if (process.platform === "win32") await killWindowsTrees([...matched].reverse());
      else for (const pid of [...matched].reverse()) killPid(pid, "SIGTERM", pgidOf(pid));
      if (matched.length && !await waitDead(entry, graceMs)) {
        if (entry.keep) { try { fs.writeFileSync(path.join(entry.keep, "kill"), "SIGKILL"); } catch {} }
        const left = this.orphanPidsOf(entry).filter(pid => this.identifyOrphanPid(pid, entry) === "match");
        if (process.platform === "win32") await killWindowsTrees(left);
        else for (const pid of left) killPid(pid, "SIGKILL", pgidOf(pid));
        await waitDead(entry, killMs);
      }
      if (unknown.length) unverified.push(...unknown);
      if (entry.discoveryIncomplete || this.orphanPidsOf(entry).length) stillAlive.push(entry);
      else stopped.push(entry);
    }));
    if (stopped.length) {
      const removed = new Set(stopped);
      this.leftRunning = this.leftRunning.filter(e => !removed.has(e));
      for (const entry of stopped) this.releaseStopped(project, slug, entry);
      this.saveActive();
    }
    if (stillAlive.length) {
      const msg = unresolvedDiscovery.length
        ? "Process discovery failed before a running agent exited, so detached child processes could not be verified. Check for leftover agent processes before retrying."
        : unverified.length
          ? `Could not verify process identity for PID ${unverified.join(", ")} from an earlier PenEcho; refusing to signal blindly. Stop that process manually before retrying.`
          : "Could not stop the running agent process from an earlier PenEcho. Stop that process before retrying.";
      throw failure("STOP_FAILED", msg, 409);
    }
    return stopped;
  }
  stopGeneration(project, slug) {
    return this.stopGenerations.get(this.key(project, slug)) || 0;
  }
  bumpStopGeneration(project, slug) {
    const key = this.key(project, slug);
    const next = ++this.stopSeq;
    this.stopGenerations.set(key, next);
    this.stopActiveCounts.set(key, (this.stopActiveCounts.get(key) || 0) + 1);
    return next;
  }
  releaseStopGeneration(project, slug) {
    const key = this.key(project, slug);
    const left = (this.stopActiveCounts.get(key) || 1) - 1;
    if (left > 0) this.stopActiveCounts.set(key, left);
    else {
      this.stopActiveCounts.delete(key);
      // Retire finished stop-generation state once no Stop is in flight; monotonic stopSeq ensures no old generation can ever match again.
      this.stopGenerations.delete(key);
    }
  }
  childLinesOf(project, slug, doc = null) {
    const parent = doc || (() => { try { return F.parseLine(this.readDoc(project, slug)); } catch { return null; } })();
    if (!parent || !F.orchestratorHost(parent.front)) return [];
    // The folder's list its watcher keeps, not a fresh walk: the run watch asks this once a minute for every Orchestrator run,
    // and walking a 28,000-file folder each time froze the server for 2-3 s (PE-1793).
    const files = this.folderList(project), entry = this.states.get(project.id);
    const topics = entry?.files === files && entry?.topics && this.folderWatch.cleanStamp(project.docsPath, files) != null
      ? entry.topics : this.store.scan(project, files).topics;
    let groups = this.childGroups.get(topics);
    if (!groups) {
      groups = new Map();
      const parents = F.orchestratorParents(new Map(topics.map(topic => [topic.slug, topic.doc.front])));
      for (const topic of topics) {
        const id = parents.get(topic.slug);
        if (!id || id === topic.slug) continue;
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(topic);
      }
      this.childGroups.set(topics, groups);
    }
    return (groups.get(slug) || []).slice();
  }
  activeChildrenOf(project, slug, doc = null, { includeExternal = false } = {}) {
    return this.childLinesOf(project, slug, doc).filter(t => {
      const childKey = this.key(project, t.slug);
      if (this.heldWorks(project, t.slug).length > 0 || this.startsNow.has(childKey) || this.orphansOf(project, t.slug).length > 0) return true;
      if (includeExternal) {
        if (this.live.get(childKey)?.size) return true;
        if (Object.values(this.conversations?.records || {}).some(r => r.projectId === project.id && r.slug === t.slug && (r.active || r.turnOpen) && this.conversations.isActive(r))) return true;
      }
      return t.doc.status === "working" && !this.live.get(childKey)?.size && openSteps(t.doc.steps).some(F.AGENT_LIKE);
    });
  }
  close() {
    if (this.closed) return this.drained;
    this.closing = true;
    this.closed = true;
    clearInterval(this.timer); this.folderWatch.close(); process.removeListener("exit", this.onExit);
    if (this.reconcileTimer) { clearInterval(this.reconcileTimer); this.reconcileTimer = null; }
    if (this.workflowTimers) { for (const t of this.workflowTimers.values()) clearTimeout(t); this.workflowTimers.clear(); }
    if (this.autopilotTimers) { for (const t of this.autopilotTimers.values()) clearTimeout(t); this.autopilotTimers.clear(); }
    this.onExit(); this.conversations.close(); this.stopRetryWatch?.();
    this.store?.flush?.();
    this.eventBus?.close?.();
    for (const timer of this.shelfTimers.values()) clearTimeout(timer);
    this.shelfTimers.clear();
    const siblings = stopSiblingSync(this).finally(() => this.homeMetricsDb?.close?.());
    this.drained = Promise.allSettled([siblings, ...this.inflightShelfRefresh.values(), ...this.inflightShelfPage.values(),
      ...this.inflightWhole.values(), ...this.inflightStartup.values(), ...this.inflightState.values(), ...this.inflightSummaries.values(), ...this.trunkRefreshes.values()]);
    this.shelfIndex.close();
    this.projectIndex?.close?.();
    this.helperDb?.close?.(); this.semanticEncoder?.close?.();
    this.releaseProjectWatches();
    this.releaseRuntime?.(); this.releaseRuntime = null;
    return this.drained;
  }
  isSessionRunning(agent, id) {
    return this.localRunEntries().some(([, run]) => run.agent === agent && (run.sessionId === id || run.threadId === id))
      || Boolean(this.orchestrator?.reviews?.isActiveSession?.(agent, id));
  }
  runProcessIds(run) {
    const keepDir = (run?.child?.kept && run.child.dir) || run?.keepDir || "";
    let keeperPid = Number(run?.child?.keeperPid) || 0;
    let agentPid = Number(run?.agentPid) || Number(run?.child?.pid) || 0;
    if ((!keeperPid || !agentPid) && keepDir) {
      try {
        const ids = JSON.parse(fs.readFileSync(path.join(keepDir, "pid.json"), "utf8"));
        if (!keeperPid && Number.isInteger(ids?.keeper) && ids.keeper > 0) keeperPid = ids.keeper;
        if (!agentPid && Number.isInteger(ids?.agent) && ids.agent > 0) agentPid = ids.agent;
      } catch {}
    }
    return { keeperPid, agentPid };
  }
  sessionRunPids(agent, id) {
    const entry = this.localRunEntries().find(([, run]) => run.agent === agent && (run.sessionId === id || run.threadId === id));
    return entry ? this.runProcessIds(entry[1]) : {};
  }
  claimLineOwner(project, slug, run) {
    if (!project || !slug || !run?.stepId || run.stopping) return;
    this.conversations?.shared?.claimLineRun?.(project, slug, run.stepId, this.runProcessIds(run));
  }
  releaseLineOwner(project, slug, run) {
    if (!project || !slug || !run?.stepId) return;
    this.conversations?.shared?.releaseLineRun?.(project, slug, run.stepId);
  }
  isInternalSession(agent, id) {
    return Boolean(this.orchestrator?.reviews?.isReviewSession?.(agent, id));
  }
  // Kimi Code names a new conversation only as it ends, so until then its run has no sessionId.
  awaitsName(agent) { return this.localRunEntries().some(([, run]) => run.agent === agent && !run.sessionId && run.promptHead); }
  // Meanwhile a conversation begun in such a run's folder after it started, with its words, is that run's: it is bound at once, never a line of its own.
  // true also while such a conversation has no words yet, so the look leaves it until it has.
  claimUnnamed(agent, id, cwd, head) {
    if (!head?.created || !cwd) return false;
    const real = dir => { try { return fs.realpathSync(dir); } catch { return dir; } }, place = real(cwd);
    const waiting = this.localRunEntries().map(([, run]) => run).filter(run => run.agent === agent && !run.sessionId && run.promptHead && !run.stopping && run.place && run.started - UNNAMED_SLACK_MS <= head.created && real(run.workdir) === place);
    if (!waiting.length) return false;
    if (head.prompt === null) return true;
    // A cut at PROMPT_HEAD can end on a space; trim both ends of both sides so a stored head still matches.
    const headOf = text => String(text).trim().slice(0, PROMPT_HEAD).trimEnd(), words = headOf(head.prompt), run = waiting.find(r => headOf(r.promptHead) === words);
    if (!run) return false;
    this.applyChanges(run.place.project, run.place.slug, run, [{ session:id }]);
    return true;
  }
  runningJobs() {
    const jobs = [];
    for (const [key, run] of this.localRunEntries()) {
      const slash = key.indexOf("/");
      const projectId = slash >= 0 ? key.slice(0, slash) : "";
      const slug = slash >= 0 ? key.slice(slash + 1) : key;
      const project = this.store.projects.find(p => p.id === projectId) || null;
      let title = slug;
      if (project) {
        try { title = F.parseLine(this.readDoc(project, slug))?.title || slug; } catch {}
      }
      jobs.push({
        kind: "project-line",
        key,
        projectId,
        projectName: project?.name || projectId,
        slug,
        title,
        stepId: run.stepId || "",
        stepLabel: run.step || "",
        agent: run.agent || "",
        pid: run.child?.pid || 0,
        started: run.started || 0,
        now: run.now || "",
      });
    }
    return jobs;
  }
  key(project, slug) { return `${project.id}/${slug}`; }
  // The versions a read mark of this Line counts for: the one it has now and, until it next changes, the one read before reviews were left out.
  readVersionsOf(project, slug) { const kept = this.updates[this.key(project, slug)]; return kept ? [kept.revision, kept.readAlso].filter(Boolean) : []; }
  // A Work owns its slot from launch through saving its result (and while Stop awaits full process-tree exit), regardless of which lane it uses.
  localRunEntries() {
    const held = [...this.startingWorks, ...this.finishing].map(([id, run]) => [id.slice(0, id.lastIndexOf(":")), run]);
    const stopping = [...this.stoppingWorks.values()].map(s => [s.key, s.run]);
    const entries = [...this.runs, ...[...this.lanes].flatMap(([key, lane]) => [...lane.values()].map(run => [key, run])), ...held, ...stopping];
    return [...new Map(entries.map(([key, run]) => [`${key}:${run.stepId}:${run.stopping ? `stopping:${run.launchId || ""}` : "active"}`, [key, run]])).values()];
  }
  activeCodexServer() {
    for (const [, run] of this.localRunEntries()) {
      const server = run?.server;
      if (run?.agent === "codex" && server && server.alive && !server.detached && server.ready && !run.stopping) return server;
    }
    return null;
  }
  heldWorks(project, slug) { const key = this.key(project, slug); return this.localRunEntries().filter(([at]) => at === key).map(([, run]) => run); }
  saveActive() {
    try { require("../../code-map/live.js").runsChanged(this); } catch { /* Live map only: never breaks a Run. */ }
    if (!this.releaseRuntime) return;
    writeAtomic(this.activeFile, JSON.stringify([...this.localRunEntries().map(([key, run]) => {
      const keep = (run.child?.kept && run.child.dir) || run.keepDir || "";
      const pids = Array.isArray(run.stoppingPids) && run.stoppingPids.length ? [...new Set(run.stoppingPids)] : null;
      const procs = Array.isArray(run.stoppingProcs) && run.stoppingProcs.length ? run.stoppingProcs : null;
      return { key, stepId:run.stepId, agent:run.agent, sessionId:run.sessionId, ...(run.lane ? { lane:true } : {}), ...(run.exactResume ? { exactResume:true } : {}), ...(run.stopping ? { stopping:true } : {}), ...(run.userStopped ? { userStopped:true } : {}), ...(run.discoveryIncomplete ? { discoveryIncomplete:true } : {}), ...(run.agentPid ? { agentPid:run.agentPid } : {}), pid:run.child?.pid || 0, ...(pids ? { pids } : {}), ...(procs ? { procs } : {}), started:run.started || 0, carried:run.carried || 0, ...(run.launchId ? { launchId:run.launchId } : {}), ...(keep ? { keep } : {}) };
    }), ...(this.leftRunning || [])]));
  }
};
