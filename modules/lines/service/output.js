"use strict";
// What a running agent writes, turned into what the page shows.
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../projects/format.js");
const { failure, clip } = require("../../projects/store.js");
const { eventOf, toolRow, partsText, tail, OUTPUT_MAX, TEXT_MAX, cleanThinking, parseLine, parseDialect, codexSandboxBrokeIn, nowFrom, oneLine } = require("../../agents/activity.js");
const ClaudeResults = require("../../agents/claude-results.js");
const { antigravityLiveTranscript } = require("../../agents/antigravity-sessions.js");
const { readPlain } = require("../../agents/agent-sessions.js");
const { checkpointOf } = require("../../agents/pi-checkpoint.js");
const WorkflowRun = require("../../workflows/workflow-run.js");
const Tokens = require("../../insights/token-evidence.js");
const { claudeStream, piNoiseTypes, skipPiFrame } = require("./run-output.js");
const { CODEX_SANDBOX_NOTE } = require("./stop-notes.js");
const { concreteModel } = require("./names.js");

module.exports = class Output {
  outputFrame(project, slug, run, line) {
    if (run.dialect === "pi" && skipPiFrame(line)) return null;
    const event = eventOf(line);
    if (run.dialect === "pi" && piNoiseTypes.has(event?.type)) return null;
    if (event && typeof event === "object") this.agentSaid(project, slug, run, event);
    else if (!run.dialect) this.applyChanges(project, slug, run, parseLine(line, null));
    return event && typeof event === "object" ? event : null;
  }
  // Scope per-session sequential row IDs (e.g. Antigravity `agy-2`, Codex `item_1`, Pi `ui-1`) by step and launch
  // so a second Work or a fresh retry on the same Line never patches an earlier Work's rows.
  scopeActivityId(run, rawId) {
    if (!rawId) return "";
    const id = String(rawId);
    if (!run?.stepId || id.startsWith("kept:") || id.startsWith(`${run.stepId}:`) || id.startsWith(`${run.stepId}/`)) return id;
    if (/^(?:agy-\d+|acp-|item_\d+|codex-reason-|codex-ask-|ui-|claude-(?:perm|ask)-)/.test(id)) {
      return `${run.stepId}:${run.launchId || "run"}:${id}`;
    }
    return id;
  }
  // When an agent reads a local image file (e.g. Antigravity `read_file` on a PNG), capture a copy for activity thumbnails.
  readToolImage(project, run, target) {
    const raw = String(target || "").trim();
    if (!raw || !path.isAbsolute(raw)) return null;
    const ext = path.extname(raw).toLowerCase();
    const mime = { ".png":"image/png", ".jpg":"image/jpeg", ".jpeg":"image/jpeg", ".gif":"image/gif", ".webp":"image/webp" }[ext];
    if (!mime) return null;
    try {
      const real = fs.realpathSync(raw);
      const st = fs.statSync(real);
      if (!st.isFile() || st.size <= 0 || st.size > 8 * 1024 * 1024) return null;
      const roots = [project?.docsPath, ...(project?.codePaths || []), run?.workdir];
      if (run?.agyTranscriptFile) roots.push(path.dirname(path.dirname(path.dirname(run.agyTranscriptFile))));
      const allowed = roots.filter(Boolean).some(root => {
        try {
          const r = fs.realpathSync(root);
          return real === r || real.startsWith(`${r}${path.sep}`);
        } catch { return false; }
      });
      if (!allowed) return null;
      return { type:mime, data:fs.readFileSync(real).toString("base64") };
    } catch { return null; }
  }
  // Pull summarized block thinking written by Antigravity to its compact transcript alongside stream-json events.
  // Only newly appended bytes since the previous step are read, entries are gated by `maxStep` and `agyMaxEmittedStep`
  // so buffered stdout, reattach, or late flushes never dump historical thinking ahead of or after earlier tools.
  pullAntigravityThinking(project, slug, run, maxStep = Infinity) {
    if (run.dialect !== "antigravity" || !run.sessionId) return;
    try {
      const env = this.conversations?.env || process.env, home = this.conversations?.home;
      const file = run.agyTranscriptFile || antigravityLiveTranscript(run.sessionId, env, home);
      if (file) {
        run.agyTranscriptFile = file;
        const st = fs.statSync(file, { throwIfNoEntry:false });
        if (st?.isFile()) {
          const MAX_CHUNK = 2 * 1024 * 1024;
          let offset = Number.isFinite(run.agyTranscriptOffset) ? run.agyTranscriptOffset : 0;
          if (st.size > offset) {
            if (st.size - offset > MAX_CHUNK) {
              offset = Math.max(0, st.size - MAX_CHUNK);
              const { next } = readPlain(file, offset, Math.min(st.size, offset + 65536), 65536);
              if (next > offset) offset = next;
            }
            const { lines, next } = readPlain(file, offset, st.size, MAX_CHUNK);
            run.agyTranscriptOffset = next;
            const queue = run.agyThinkQueue ||= new Map();
            const summaries = run.agyToolSummaries ||= new Map();
            for (const raw of lines) {
              if (!raw || !raw.includes('"PLANNER_RESPONSE"')) continue;
              let o; try { o = JSON.parse(raw); } catch { continue; }
              if (o?.type !== "PLANNER_RESPONSE") continue;
              const idx = Number.isInteger(o.step_index) ? o.step_index : -1;
              if (Number.isInteger(run.agyTurnStartStep) && idx >= 0 && idx <= run.agyTurnStartStep) continue;
              if (Number.isInteger(run.agyFloorStep) && idx >= 0 && idx <= run.agyFloorStep) continue;
              const at = Date.parse(o.created_at) || 0;
              if (!Number.isInteger(run.agyTurnStartStep) && at && run.started && at < run.started - 5000) continue;
              const calls = Array.isArray(o.tool_calls) ? o.tool_calls : [];
              if (idx >= 0 && calls.length) {
                for (let ci = 0; ci < calls.length; ci++) {
                  const rawSum = calls[ci]?.args?.toolSummary ?? calls[ci]?.args?.Summary ?? calls[ci]?.args?.Description;
                  let sum = typeof rawSum === "string" ? rawSum.trim() : "";
                  if (/^".*"$/s.test(sum)) { try { sum = String(JSON.parse(sum) || "").trim(); } catch {} }
                  if (sum) summaries.set(`agy-${idx + 1 + ci}`, oneLine(sum, 160));
                }
              }
              const hasContent = typeof o.content === "string" && Boolean(o.content.trim());
              const thought = typeof o.thinking === "string" ? cleanThinking(o.thinking) : "";
              if (!thought || (hasContent && !calls.length)) continue;
              const key = idx >= 0 ? idx : next;
              if (!queue.has(key)) queue.set(key, { idx, key, thought, at });
            }
          }
        }
      }
      const queue = run.agyThinkQueue;
      if (!queue?.size) return;
      const emittedFloor = Number.isInteger(run.agyMaxEmittedStep) ? run.agyMaxEmittedStep : -1;
      for (const [k, item] of [...queue.entries()]) {
        if (item.idx >= 0 && item.idx <= emittedFloor) queue.delete(k);
      }
      const ready = [...queue.values()].filter(item => item.idx < 0 || item.idx <= maxStep).sort((a, b) => a.key - b.key);
      if (!ready.length) return;
      for (const item of ready) {
        queue.delete(item.key);
        const id = `agy-think-${run.stepId}-${run.launchId ? `${run.launchId}-` : ""}${item.key}`;
        if (!this.activity.findById(project, slug, id, run.stepId)) {
          this.activity.add(project, slug, { kind:"say", thinking:true, id, text:clip(item.thought, TEXT_MAX), step:run.stepId, ...(item.at ? { at:item.at } : {}) });
        }
        if (item.idx >= 0 && item.idx >= (run.agyPendingThinkStep ?? -1)) run.agyNeedThinking = false;
      }
    } catch { /* Transcript may not be flushed yet; the next step checks again. */ }
  }
  agentSaid(project, slug, run, line) {
    if (typeof line === "string") return this.outputFrame(project, slug, run, line);
    if (run.agent === "claude" && line?.type === "rate_limit_event") {
      this.agentQuotas?.observeClaudeEvent?.(line, { model:run.modelSeen || run.model || "" });
    }
    if (!run.exactResume) this.observeTokens(project,slug,run,line);
    const changes = run.dialect ? parseDialect(run.dialect, line, run) : parseLine(line), checkpoint = run.dialect === "pi" ? checkpointOf(line) : null;
    if (run.dialect === "antigravity" && line) {
      if (line.event === "init" && line.conversation_id) {
        if (run.agyResumeSession && line.conversation_id !== run.agyResumeSession) {
          run.agyTranscriptFile = "";
          run.agyTranscriptOffset = 0;
        }
      } else if (line.event === "step_update" && line.step_update) {
        const su = line.step_update;
        const stepIdx = Number.isInteger(su.step_index) ? su.step_index : Infinity;
        if (su.step_type === "user_input" && Number.isInteger(su.step_index)) run.agyTurnStartStep = su.step_index;
        else if (su.step_type === "tool") {
          const needsSummary = changes.some(c => c.upsert?.verb === "Ran" && !c.upsert.summary && !run.agyToolSummaries?.has(c.upsert.id));
          if (run.agyNeedThinking || needsSummary) this.pullAntigravityThinking(project, slug, run, stepIdx);
          if (run.agyToolSummaries?.size) {
            for (const c of changes) {
              if (c.upsert && !c.upsert.summary) {
                const sum = run.agyToolSummaries.get(c.upsert.id);
                if (sum) c.upsert = { ...c.upsert, summary:sum };
              }
            }
          }
        }
      }
    }
    // Pi emits the assistant message before executing its tools. Record the calls
    // before acknowledging that message, even if the process stops just here.
    if (checkpoint) {
      const message = checkpoint.message, content = Array.isArray(message.content) ? message.content : [{ type:"text", text:message.content }];
      for (const change of changes) if (change.add?.kind === "say") change.add.id ||= `pi:${run.stepId}:${checkpoint.hash}`;
      if (message.role === "assistant") for (const part of content) {
        if (part?.type === "toolCall") changes.push({ add:{ kind:"tool", id:part.id, state:"running", ...toolRow(part.name, part.arguments) } });
      }
      if (message.role === "toolResult") changes.push({ patch:{ id:message.toolCallId, state:message.isError ? "failed" : "done", output:tail(partsText(content), OUTPUT_MAX) } });
    }
    this.applyChanges(project, slug, run, changes);
    if (run.dialect === "antigravity" && line?.event === "step_update" && line.step_update) {
      const su = line.step_update;
      if (su.step_type === "tool" && Number.isInteger(su.step_index)) {
        run.agyMaxEmittedStep = Math.max(run.agyMaxEmittedStep ?? -1, su.step_index);
      } else if (su.step_type === "agent_response" && su.state === "DONE" && !changes.some(c => c.add?.kind === "say")) {
        const stepIdx = Number.isInteger(su.step_index) ? su.step_index : Infinity;
        run.agyNeedThinking = true;
        run.agyPendingThinkStep = Number.isInteger(su.step_index) ? su.step_index : -1;
        this.pullAntigravityThinking(project, slug, run, stepIdx);
      }
    }
    if (run.resumeError) return;
    if (run.exactResume) this.observeTokens(project,slug,run,line);
    const edge = checkpoint || (run.dialect === "pi" && line.type === "session" && Date.parse(line.timestamp) && { at:Date.parse(line.timestamp) });
    if (edge && run.sessionId && !run.stopping && this.conversations.checkpointPi(run.sessionId, edge, run.agent) && run.piDirtyOffset == null && run.child?.offsets) {
      run.piDirtyOffset = run.frameOffset ?? run.child.offsets.out;
      this.conversations.afterSave.add(() => { run.piDirtyOffset = null; this.keepNote(project, slug, run); });
    }
  }
  applyChanges(project, slug, run, changes) {
    if (run.exactResume && (run.resumeError || changes.some(change => change.session && change.session !== run.sessionId))) {
      run.resumeError ||= "The agent opened a different session. PenEcho stopped the attempt to protect this Work's saved session.";
      run.failed = run.resumeError;
      if (run.server) run.server.close();
      else run.child?.kill();
      return;
    }
    for (const change of changes) {
      if (change.session && !run.stopping && run.bound !== change.session) {
        run.bound = change.session;
        run.sessionId = change.session;
        if (run.tokenAttempt && !run.tokenAttempt.sessionId) run.tokenAttempt.sessionId = change.session;
        this.remember(project, slug, run.session, change.session, run.kind, run.workdir, { taskId:run.taskId,policyVersion:run.promptVersion,workId:run.stepId,config:run.config,agent:run.agent,...(run.orchBrief ? { orchBrief:run.orchBrief } : {}),...(run.skillsSent ? { skillsSent:run.skillsSent } : {}) });
        this.claimLineOwner(project, slug, run);
        this.conversations.bind(run.agent, change.session, project, slug, run.workdir, run.stepId);
        this.saveActive();
      }
      if (change.openCodeMessageId) run.openCodeMessageId = change.openCodeMessageId;
      // OpenCode model metadata describes one assistant message. Other runners announce the run's model at init.
      const model = concreteModel(change.model);
      if (model && !run.stopping) {
        if (run.agent === "opencode") run.openCodeModelId = change.openCodeMessageId || "";
        else if (run.tokenAttempt && run.modelSeen !== model) { Tokens.recordModel(run.tokenEvidence,run.tokenAttempt,model); this.saveTokens(project,slug,run); }
        this.recordRunnerModel(project, slug, run, model, run.agent === "opencode" ? "OpenCode output" : "runner output");
      }
      if (change.streamText) {
        run.modelActivityAt = Date.now();
        WorkflowRun.observeStreamText(this, project, slug, run, change.streamText, { replace:Boolean(change.streamReplace) });
      }
      if (change.said) { run.modelActivityAt = Date.now(); run.said = change.said; run.recoveredTurn = false; run.claudeUncheckedSuccess = false; if (/<!--\s*penecho:\s*workflow=/i.test(change.said)) WorkflowRun.observeMarker(this, project, slug, run, change.said); }
      if (change.upsert || change.patch || change.add?.kind === "tool") { run.recoveredTurn = false; run.claudeUncheckedSuccess = false; }
      if (claudeStream(run)) ClaudeResults.observe(run, change);
      if ("failed" in change) { run.failed = change.failed || run.failed; run.lastFailed = true; run.recoveredTurn = false; run.claudeUncheckedSuccess = false; run.hadTurnError = true; }
      else if (change.turnEnd) {
        // A later turn that finished cleanly supersedes an earlier turn's error (e.g. mid-run Google OAuth 401 before a steered turn refreshed and succeeded),
        // unless keepFailed is set (Pi emits message_end(stopReason="error") followed by a plain agent_end).
        if (!change.keepFailed || !run.lastFailed) {
          run.recoveredTurn = Boolean(change.recovered || run.lastFailed || run.hadTurnError);
          run.claudeUncheckedSuccess = Boolean(change.claudeUncheckedSuccess);
          run.lastFailed = false;
          run.failed = "";
          run.tail = "";
        }
      }
      if (change.recovered) { run.lastFailed = false; run.failed = ""; run.hadTurnError = true; }
      if (change.rpcResponse && run.piRpcWaiters?.size) {
        const { id, success, error } = change.rpcResponse;
        const waiter = id ? run.piRpcWaiters.get(id) : null;
        if (waiter) {
          run.piRpcWaiters.delete(id);
          if (success) waiter.resolve();
          else waiter.reject(failure("STEER_UNAVAILABLE", error || "Pi RPC command rejected.", 409));
        }
      }
      if (change.promptRejected) {
        run.lastFailed = true;
        run.failed = change.failed || run.failed || "Pi prompt failed.";
        run.turnOver ||= Date.now();
        run.turnOverAt ||= run.turnOver;
        if (!run.inputClosed && !run.child?.stdin?.writableEnded) {
          try { run.child?.stdin?.end(); } catch {}
          run.inputClosed = true;
        }
      }
      if (change.clearAsking) this.clearAllPendingRequests(project, slug, run, { output:"Closed" });
      if (change.cancelAsking) this.resolvePendingRequest(project, slug, run, change.cancelAsking, { state:"done", output:change.cancelReason || "Cancelled" });
      if (change.cancelControlRequest) this.resolvePendingRequest(project, slug, run, change.cancelControlRequest, { state:"done", output:"Cancelled" });
      let row = null;
      // What the agent said, as the line's page shows it while it works: without the comment PenEcho reads at the end (N2).
      if (change.add?.kind === "say" && /<!--\s*penecho:/i.test(change.add.text || "")) {
        if (/<!--\s*penecho:\s*workflow=/i.test(change.add.text || "")) WorkflowRun.observeMarker(this, project, slug, run, change.add.text);
        const stripped = F.takeMeta(change.add.text).text;
        change.add = stripped ? { ...change.add, text:stripped } : null;
      }
      if (change.add) {
        // Assign a deterministic replay ID from the kept stdout byte offset so reattach after a crash before debounced
        // tokens/checkpoints flush never duplicates Claude or other runners' reply/note rows in the activity log.
        if (!change.add.id && run.frameOffset != null) {
          change.add = { ...change.add, id:`kept:${run.launchId || run.stepId}:${run.frameOffset}:${run.frameAddSeq = (run.frameAddSeq || 0) + 1}` };
        }
        const addId = change.add.id ? this.scopeActivityId(run, change.add.id) : "";
        const addFields = addId && addId !== change.add.id ? { ...change.add, id:addId } : change.add;
        // Read again after a restart (reattach), a row already kept is not added twice.
        const existing = (run.dialect === "pi" || run.replaying) && addFields.id ? this.activity.findById(project, slug, addFields.id, run.stepId) : null;
        row = existing || this.activity.add(project, slug, { ...addFields, step:run.stepId });
      }
      let patchedRow = null;
      if (change.patch) {
        const patchId = this.scopeActivityId(run, change.patch.id);
        const patchFields = patchId !== change.patch.id ? { ...change.patch, id:patchId } : change.patch;
        patchedRow = this.activity.patch(project, slug, patchId, patchFields, run.stepId);
      }
      if (change.upsert) {
        const upsertId = this.scopeActivityId(run, change.upsert.id);
        const upsertFields = upsertId !== change.upsert.id ? { ...change.upsert, id:upsertId } : change.upsert;
        row = this.activity.patch(project, slug, upsertId, upsertFields, run.stepId) || this.activity.add(project, slug, { kind:"tool", ...upsertFields, step:run.stepId });
      }
      if (row && (change.add || change.upsert)) WorkflowRun.observeCall(this, project, slug, run, row);
      const doneRow = row || patchedRow;
      if (doneRow?.kind === "tool") try { require("../../code-map/live.js").note(this, project, slug, doneRow); } catch { /* Live map only: never breaks a Run. */ }
      // Codex's Windows sandbox could not start: say so once, unless a later command runs outside the sandbox and recovers.
      if (run.agent === "codex" && !run.sandboxBroken && codexSandboxBrokeIn(doneRow)) {
        run.sandboxBroken = true;
        this.activity.add(project, slug, { kind:"note", text:CODEX_SANDBOX_NOTE, step:run.stepId });
      }
      if (run.agent === "codex" && run.sandboxBroken && doneRow?.kind === "tool" && doneRow.state === "done" && doneRow.verb === "Ran") {
        run.sandboxRecovered = true;
      }
      if (doneRow?.kind === "tool" && doneRow.verb === "Read" && doneRow.state === "done" && !doneRow.pictures?.length && doneRow.target && doneRow.id) {
        const img = this.readToolImage(project, run, doneRow.target);
        if (img) {
          const withPic = this.activity.patch(project, slug, doneRow.id, { images:[img] }, run.stepId);
          if (row && withPic) row = withPic;
        }
      }
      if (change.asking) this.handlePiAsking(project, slug, run, change.asking.rowId ? { ...change.asking, rowId:this.scopeActivityId(run, change.asking.rowId) } : change.asking);
      if (change.controlRequest) this.handleClaudeControlRequest(project, slug, run, change.controlRequest);
      if (change.patch && run.pendingRequests?.size) {
        const scopedPatchId = this.scopeActivityId(run, change.patch.id);
        for (const req of [...run.pendingRequests.values()]) {
          if (req.rowId === change.patch.id || req.rowId === scopedPatchId) this.resolvePendingRequest(project, slug, run, req.id, { clearRow:false });
        }
      }
      const now = row && nowFrom(row);
      if (now) { run.now = now; run.nowTool = row.kind === "tool"; if (!run.nowTool) run.saying = row.kind === "say" ? now : ""; this.bumpTelemetry(project?.id || "", { slug }); this.writeNow(project, slug, run); }
      // Thinking after a command is no longer running that command. What it last said still stands.
      else if (change.now && run.nowTool) { run.now = change.now; run.nowTool = false; this.bumpTelemetry(project?.id || "", { slug }); this.writeNow(project, slug, run); }
    }
  }
};
