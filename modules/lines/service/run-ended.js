"use strict";
// What happens once an agent has stopped.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../../projects/format.js");
const Git = require("../../../packages/platform/git.js");
const { failure, clip } = require("../../projects/store.js");
const { extractAgyAcpError, ompLogError, isAntigravityStartFailed, isAntigravityOAuthError, isAntigravityNotFoundError, isCodexSandboxBroken, oneLine, formatWaitMs, retryRow } = require("../../agents/activity.js");
const ClaudeResults = require("../../agents/claude-results.js");
const { describeChecks } = require("../../browser/prototype-check.js");
const StopWhy = require("../../projects/stop-why.js");
const WorkflowRun = require("../../workflows/workflow-run.js");
const Autopilot = require("../../workflows/autopilot.js");
const { claudeStream } = require("./run-output.js");
const { AGY_NOT_FOUND_NOTE, AGY_NOT_FOUND_RETRY_SCHEDULE_MS, AGY_OAUTH_NOTE, AGY_OAUTH_RETRY_COOLDOWN_MS, AGY_OAUTH_RETRY_MAX, AGY_UNVERIFIED_STOPPED, NOT_STARTED, PENDING_TASK_STOPPED, PENECHO_DIED, RESUME_MISSING, SESSION_GONE, STUCK_STOPPED, TRANSIENT_STOP_REASONS, UNSTUCK_NOTE, UNSTUCK_TOKEN_LIMIT_NOTE, nextAntigravityNotFoundRetry } = require("./stop-notes.js");
const { firstPara, isChallengerWork, lastLine, openSteps, stepsAfterLastAsk } = require("./steps.js");
const { LINE_BEAT_MS } = require("./names.js");

module.exports = class RunEnded {
  async ended(project, slug, run, exit) {
    if (run._steering) await run._steering.catch(() => {});
    if (this.ownerLost(run)) return;
    this.touchLineOutputs(project, slug);
    if (!run.stopping) this.reconcileOwnedLine(project, slug);
    const key = this.key(project, slug), closing = `${key}:${run.stepId}`;
    this.keepAsks(project, slug);
    Object.assign(run, { now:"Saving result", saying:"" });
    this.finishing.set(closing, run);
    // Its hold on the line in Cloud goes to the Work that follows it here, so that one never finds its own line busy (PE-583).
    // Taken up by none, it is the run's again, and given back when it is released.
    // Handed over as a hold of this computer's own, not penecho.ai's (computer.js), so Cloud never stops the Work that takes it.
    const passed = run.lease, handed = passed ? { id:passed.id } : null;
    if (passed) { clearInterval(run.leaseTimer); run.leaseTimer = null; run.lease = null; this.pendingLease.set(key, handed); }
    let saved = false;
    try { await this.endRun(project, slug, run, exit); saved = true; this.tellEnded(project, slug, run); } finally {
      this.finishing.delete(closing);
      if (!this.ownerLost(run)) this.saveActive();
      try {
        if (saved && !run.stopping && !this.ownerLost(run) && !this.isStaleLaunch(project, slug, run.stepId, run.launchId)) {
          let doc = F.parseLine(this.readDoc(project, slug)), step = doc.steps.find(s => s.id === run.stepId);
          if (!run.lane && ((doc.status === "stopped" && TRANSIENT_STOP_REASONS.has(doc.front.why)) || (doc.status === "not-started" && doc.front.why === NOT_STARTED)) && step?.done && !step.off) {
            const prevWhy = doc.front.why;
            const restored = F.setFront(this.readDoc(project, slug), { status:"working", why:null });
            this.writeDoc(project, slug, restored);
            if (doc.status === "stopped") {
              this.clearFalseInterruptDetail(project, slug, run.stepId, prevWhy);
              this.activity.renote(project, slug, prevWhy, "The original agent continued this Work.", run.stepId);
            }
            doc = F.parseLine(restored);
            step = doc.steps.find(s => s.id === run.stepId);
          }
          if (run.retry && doc.status === "working" && step && !step.done) {
            this.carryCounts.set(key, run.carried || 0);
            try { await this.launch(project, slug, step, doc, run.retry); } finally { this.carryCounts.delete(key); }
          }
          else {
            await this.next(project, slug);
            await this.challengeLeftBehind(project, slug, run);
          }
        }
      } finally {
        if (!this.ownerLost(run) && !this.heldWorks(project, slug).some(r => r.stepId === run.stepId)) {
          this.releaseLineOwner(project, slug, run);
        }
        if (!this.ownerLost(run) && run.sessionId && !this.isSessionRunning(run.agent, run.sessionId)) {
          if (run.stopping && !run.stopReleased) this.releaseStopped(project, slug, run);
          else if (!run.stopping) this.conversations.caughtUp(run.agent, run.sessionId);
        }
        if (handed && this.pendingLease.get(key) === handed) { this.pendingLease.delete(key); run.lease = passed; }
        // A save cut short, or a PenEcho on its way out, keeps the folder: a restart recovers the result from it, and sweeps it then.
        if (saved && !this.ownerLost(run)) this.sweepKeepers();
        if (!this.ownerLost(run)) this.keepAsks(project, slug, { done:true });
        if (this.challengeWaits.size && !this.ownerLost(run)) this.pokeChallengeWaits(project, slug);
        if (run.agent === "antigravity" || run.agent === "codex") this.agentQuotas?.notifyRunEnded?.(run.agent);
      }
    }
  }
  // What others hear about a Task (modules/lines/module.mjs). Nobody listening costs nothing, and a listener's trouble is never the Task's.
  tellOf(name, project, slug, run = {}, more = {}) {
    if (!this.tell) return;
    try {
      const { title } = F.parseLine(this.readDoc(project, slug));
      this.tell(name, { project:project.id, projectName:project.name, task:slug, title:title || slug, work:run.stepId || "", agent:run.agent || "", ...more });
    } catch { /* The Task was moved or removed just now. */ }
  }
  tellStarted(project, slug, run, about) {
    this.activity.add(project, slug, { kind:"start", agent:run.agent, ...about, resumed:run.resumed, step:run.stepId });
    this.tellOf("task.started", project, slug, run);
  }
  tellEnded(project, slug, run) {
    if (!this.tell) return;
    let doc; try { doc = F.parseLine(this.readDoc(project, slug)); } catch { return; }
    const step = doc.steps.find(s => s.id === run.stepId), done = Boolean(step?.done) && !step.off, why = run.stopping ? "Stopped by you" : String(doc.front.why || "");
    if (run.retry && !done) return;                                        // it goes on by itself
    if (!done && !run.stopping && doc.status === "waiting") this.tellOf("task.asked", project, slug, run, { question:why });
    else this.tellOf("task.finished", project, slug, run, { result:done ? "done" : "stopped", minutes:Math.max(1, Math.round((Date.now() - run.started) / 60000)), summary:clip(String(F.summaryOf(run.said || "") || ""), 600), ...(done ? {} : { why }) });
  }
  sweepKeepers() {
    try {
      const keepDirs = new Set([
        ...this.localRunEntries().map(([, run]) => run.child?.dir || run.keepDir).filter(Boolean),
        ...(this.leftRunning || []).map(e => e?.keep).filter(Boolean),
      ]);
      this.keeper?.sweep(keepDirs);
    } catch { /* Swept next time. */ }
  }
  // A run leaves the line: its own run, or a Work alongside it (PE-613).
  dropRun(key, run) {
    if (this.runs.get(key) === run) this.runs.delete(key);
    const lane = this.lanes.get(key);
    if (lane?.get(run.stepId) === run) { lane.delete(run.stepId); if (!lane.size) this.lanes.delete(key); }
    this.saveActive();
  }
  // The page choice a run holds is settled however the run ends (settlePage).
  async endRun(project, slug, run, exit) {
    try { return await this.endRunSteps(project, slug, run, exit); } finally { this.settlePage(project, slug, run); }
  }
  async endRunSteps(project, slug, run, exit) {
    if (this.ownerLost(run)) return;
    const key = this.key(project, slug);
    this.dropRun(key, run);
    this.endModelRun(run);
    // If a newer replacement attempt already owns (or completed) this Work step, abort before mutating tokens, activity, detail, or Line Markdown.
    if (this.isStaleLaunch(project, slug, run.stepId, run.launchId)) return;
    if (run.buffer.trim()) { this.agentSaid(project, slug, run, run.buffer); run.buffer = ""; }
    if (claudeStream(run)) {
      run.said = ClaudeResults.resultOf(run);
      if (run.agent === "claude" && run.tokenAttempt) run.tokenAttempt.workResultSelected = true;
    }
    this.finishTokens(project,slug,run);
    // The agent's title for the line comes out of what is shown as its result, and is kept.
    this.takeMeta(project, slug, run);
    this.activity.closeOpen(project, slug, this.runs.has(key) || this.lanes.has(key) ? run.stepId : "");
    if (run.sessionId) this.conversations.caughtUp(run.agent, run.sessionId, { release:false });
    if (run.stopping || this.ownerLost(run) || this.isStaleLaunch(project, slug, run.stepId, run.launchId)) return;
    // Cloud stopped it for credits, before its first step or in the middle: the Ask goes back to Not sent, saying why. What it did so far stays on its Work.
    const refusal = run.proxyRun ? this.agents.creditsRefused?.(run.agent, run.proxyRun) : null;
    if (refusal && !run.exactResume) {
      const wrote = await this.closeDetail(project, slug, run.stepId, { stopped:"Out of credits", result:run.said, launchId:run.launchId });
      if (wrote === false || run.stopping || this.ownerLost(run) || this.isStaleLaunch(project, slug, run.stepId, run.launchId)) return;
      let held = null; try { held = F.parseLine(this.readDoc(project, slug)).steps.find(s => s.id === run.stepId); } catch { /* Gone. */ }
      if (held && !run.stopping && !this.ownerLost(run) && !this.isStaleLaunch(project, slug, run.stepId, run.launchId)) {
        await this.holdAsks(project, slug, held, { reason:"credits", balance:refusal.details?.balance, required:refusal.details?.required, agent:run.agent }, refusal, { ran:true });
        this.agents.clearCreditsRefusal?.(run.agent, run.proxyRun);
      }
      return;
    }
    let doc;
    try { doc = F.parseLine(this.readDoc(project, slug)); } catch { return; }
    const step = doc.steps.find(s => s.id === run.stepId);
    // A competing PenEcho watching the same folder may have marked this Line stopped or not-started right as this run was running or closing.
    if (!run.lane && ((doc.status === "stopped" && TRANSIENT_STOP_REASONS.has(doc.front.why)) || (doc.status === "not-started" && doc.front.why === NOT_STARTED)) && step && !step.done && step.who === run.agent) {
      const prevWhy = doc.front.why;
      const restored = F.setFront(this.readDoc(project, slug), { status:"working", why:null });
      this.writeDoc(project, slug, restored);
      if (doc.status === "stopped") {
        this.clearFalseInterruptDetail(project, slug, run.stepId, prevWhy);
        this.activity.renote(project, slug, prevWhy, "The original agent continued this Work.", run.stepId);
      }
      doc = F.parseLine(restored);
    }
    // Some agents exit normally even after giving up on every retry, so what they said last counts too.
    if (exit === 0 && run.dialect && run.lastFailed) exit = 1;
    // A standalone Antigravity error_message step without a later answer or result event must surface its error text instead of closing cleanly.
    if (run.dialect === "antigravity" && Number.isInteger(run.agyErrorStep) && run.agyErrorStep >= 0 && (Number.isInteger(run.agyAnswerStep) ? run.agyAnswerStep : -1) <= run.agyErrorStep) {
      if (!run.failed) run.failed = run.agyErrorText || "Antigravity stopped with an error.";
      run.lastFailed = true;
      run.recoveredTurn = false;
      if (exit === 0) exit = 1;
    }
    // Antigravity can exit non-zero after latching an earlier recovered error onto its result or after a later turn finished cleanly.
    if (exit !== 0 && run.dialect === "antigravity" && run.recoveredTurn && !run.lastFailed && run.said && run.ending !== "stuck") exit = 0;
    // Claude Code 2.1.337+ can exit with code 1 after a completed subtype:"success" turn when an earlier auto-mode call went unchecked and was never retried verbatim.
    if (exit === 1 && run.agent === "claude" && run.claudeUncheckedSuccess && !run.lastFailed && !run.resumeError && run.said && run.ending !== "stuck" && !/disk is full|quota is used up|ENOSPC|EDQUOT/i.test(run.tail || "")) exit = 0;
    // For Antigravity, check the transcript for a trailing error on clean exits or when a non-zero exit lacked a stream diagnostic.
    let agyState = run.agent === "antigravity" && (exit === 0 || !run.failed) ? this.checkAntigravityState(run) : null;
    // `agy acp` emits executor errors (HTTP 404, network drops, OAuth 401) as a `⚠ ...` message chunk and resolves `session/prompt`
    // with `end_turn` without recording a final answer in its transcript. Surface that error so OAuth auto-retry or Stopped/Continue runs.
    // Do not suppress a live trailing `run.acpAgyError` just because an earlier turn's PLANNER_RESPONSE exists (e.g. same-second resume or mid-turn steer);
    // only ignore it when the transcript's recorded final answer itself literally matches that `⚠` text.
    const rawAcpAgyErr = run.agent === "antigravity" && run.keepMode?.protocol === "acp"
      ? (run.acpAgyError || extractAgyAcpError(run.said))
      : "";
    const matchedRealAgyWarning = Boolean(rawAcpAgyErr && agyState?.done && extractAgyAcpError(agyState.done.answer) === rawAcpAgyErr);
    if (matchedRealAgyWarning && !run.said) run.said = agyState.done.answer;
    const acpAgyErr = matchedRealAgyWarning ? "" : rawAcpAgyErr;
    if (acpAgyErr) {
      if (!run.failed) run.failed = acpAgyErr;
      if (extractAgyAcpError(run.said)) run.said = "";
      run.lastFailed = true;
      run.recoveredTurn = false;
      if (exit === 0) exit = 1;
    }
    // On ACP clean exits without an error, give a late-flushing Antigravity transcript a brief bounded grace window
    // before concluding the turn ended without a final answer (and to catch any late-flushed ERROR_MESSAGE row).
    if (exit === 0 && run.keepMode?.protocol === "acp" && agyState && !agyState.done && !agyState.finalPlanner && !agyState.pending && !agyState.unansweredWakeup && !agyState.error) {
      const graceMs = Number.isFinite(this.agyVerifyGraceMs) ? Math.max(0, this.agyVerifyGraceMs) : 800;
      const pollMs = Number.isFinite(this.agyVerifyPollMs) ? Math.max(10, this.agyVerifyPollMs) : 100;
      const deadline = Date.now() + graceMs;
      while (Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, Math.min(pollMs, Math.max(10, deadline - Date.now()))));
        if (run.stopping || this.ownerLost(run) || this.isStaleLaunch(project, slug, run.stepId, run.launchId)) return;
        const freshState = this.checkAntigravityState(run);
        if (freshState) agyState = freshState;
        if (!agyState || agyState.done || agyState.finalPlanner || agyState.pending || agyState.unansweredWakeup || agyState.error) break;
      }
    }
    if (agyState?.error) {
      if (!run.failed) run.failed = agyState.error;
      if (exit === 0) exit = 1;
    }
    // The agent's own history can be cleared. The files still say where things stand, so a new conversation carries on from them.
    if (exit !== 0 && run.resumed && !run.exactResume && SESSION_GONE.test(`${run.failed}\n${run.tail}`)) {
      this.forgetSession(project, slug, run.session);
      if (doc.status === "working" && step) { run.retry = { fresh:true, lane:Boolean(run.lane) }; return; }
    }
    // Antigravity can fail before its conversation exists, when two agy runs race on its own database ("initialized by another opener"). Nothing ran, so it starts again once.
    if (!run.exactResume && exit !== 0 && run.dialect === "antigravity" && !run.said && isAntigravityStartFailed(`${run.failed}\n${run.tail}`) && doc.status === "working" && step && !step.done) {
      const once = `${key}:${run.stepId}`;
      if (!this.restarted.has(once)) {
        this.restarted.add(once);
        this.activity.add(project, slug, { kind:"note", text:"Antigravity could not start its conversation. Starting it again.", step:run.stepId });
        run.retry = { lane:Boolean(run.lane) };
        return;
      }
      this.restarted.delete(once);
    }
    // Antigravity can hit HTTP 401 UNAUTHENTICATED when its 1-hour Google OAuth 2 access token expires mid-run; resuming triggers automatic token refresh.
    const authText = `${run.failed}\n${run.tail}`;
    if (!run.exactResume && exit !== 0 && run.dialect === "antigravity" && isAntigravityOAuthError(authText) && doc.status === "working" && step && !step.done) {
      const once = `${key}:${run.stepId}`, prev = this.oauthRetried.get(once) || run.oauthRetry || null, now = Date.now();
      const cooldown = Number.isFinite(this.oauthRetryCooldownMs) ? this.oauthRetryCooldownMs : AGY_OAUTH_RETRY_COOLDOWN_MS;
      if (!prev || (prev.count < AGY_OAUTH_RETRY_MAX && now - prev.at >= cooldown)) {
        const nextRetry = { count:(prev?.count || 0) + 1, at:now };
        this.oauthRetried.set(once, nextRetry);
        this.activity.add(project, slug, { kind:"note", text:"Antigravity's Google OAuth token expired mid-run. Resuming after refresh.", step:run.stepId });
        run.retry = { lane:Boolean(run.lane), oauthRetry:nextRetry, ...(run.sessionId ? { resume:true, note:AGY_OAUTH_NOTE } : {}) };
        return;
      }
      this.oauthRetried.delete(once);
    }
    // Antigravity can hit a transient HTTP 404 (`NOT_FOUND: Requested entity was not found`) mid-run on Google's backend and abort without internal retries; retry 4 times within 5 minutes (10s, 1m, 3m, 5m) on the same session, then stop.
    if (!run.exactResume && exit !== 0 && run.dialect === "antigravity" && isAntigravityNotFoundError(authText) && doc.status === "working" && step && !step.done) {
      const once = `${key}:${run.stepId}`, prev = this.notFoundRetried.get(once) || run.notFoundRetry || null, now = Date.now();
      const schedule = Array.isArray(this.agyNotFoundRetryScheduleMs) && this.agyNotFoundRetryScheduleMs.length
        ? this.agyNotFoundRetryScheduleMs
        : (Number.isFinite(this.agyNotFoundRetryDelayMs)
          ? AGY_NOT_FOUND_RETRY_SCHEDULE_MS.map((_, i) => Math.max(0, this.agyNotFoundRetryDelayMs) * (i + 1))
          : AGY_NOT_FOUND_RETRY_SCHEDULE_MS);
      const plan = nextAntigravityNotFoundRetry(prev, now, schedule);
      if (plan) {
        const { nextRetry, attempt, of, waitMs } = plan;
        const waitLabel = formatWaitMs(waitMs);
        this.notFoundRetried.set(once, nextRetry);
        run.saying = "";
        run.now = waitLabel ? `Retrying in ${waitLabel} (${attempt} of ${of})` : `Trying again (${attempt} of ${of})`;
        this.activity.add(project, slug, { ...retryRow({ attempt, of, why:"Antigravity hit a transient HTTP 404 (NOT_FOUND)", waitMs }), step:run.stepId });
        if (waitMs > 0) {
          const deadline = Date.now() + waitMs;
          const beatEveryMs = this.lineBeatMs || LINE_BEAT_MS;
          let pendingLease = this.pendingLease.get(key), lastBeatAt = Date.now();
          while (Date.now() < deadline) {
            await new Promise(resolve => { const t = setTimeout(resolve, Math.min(100, Math.max(10, deadline - Date.now()))); t.unref?.(); });
            if (run.stopping || this.closing || this.closed || this.ownerLost(run) || this.isStaleLaunch(project, slug, run.stepId, run.launchId)) return;
            if (pendingLease?.id && this.cloudLine?.hold && Date.now() - lastBeatAt >= beatEveryMs) {
              lastBeatAt = Date.now();
              const beat = await this.cloudLine.hold(project, pendingLease).catch(() => null);
              if (beat?.lost) {
                if (this.pendingLease.get(key) === pendingLease) this.pendingLease.delete(key);
                pendingLease = null;
              }
              if (run.stopping || this.closing || this.closed || this.ownerLost(run) || this.isStaleLaunch(project, slug, run.stepId, run.launchId)) return;
            }
          }
          const latestDoc = F.parseLine(this.readDoc(project, slug));
          const latestStep = latestDoc.steps.find(s => s.id === run.stepId);
          if (latestDoc.status !== "working" || !latestStep || latestStep.done) return;
        }
        run.retry = { lane:Boolean(run.lane), notFoundRetry:nextRetry, ...(run.sessionId ? { resume:true, note:AGY_NOT_FOUND_NOTE } : {}) };
        return;
      }
      this.notFoundRetried.delete(once);
    }
    // Its usage limit is told from its own words (stop-why.js); anything else that ends a run early is an error.
    const stopAt = async (reason, known = null) => {
      if (this.ownerLost(run) || this.isStaleLaunch(project, slug, run.stepId, run.launchId)) return;
      this.oauthRetried.delete(`${key}:${run.stepId}`);
      this.notFoundRetried.delete(`${key}:${run.stepId}`);
      const { why, resetsAt } = known || StopWhy.stopWhyOf([run.failed, run.tail, run.said.length < 600 ? run.said : "", reason].join("\n"));
      if (why === "limit") this.agentQuotas?.recordLimitHit?.({ runner:run.agent, model:run.modelSeen || run.model || "", resetsAt, reason });
      this.activity.fail(project, slug, reason, run.stepId);
      const stopTook = run.started ? `${Math.max(1, Math.round((Date.now() - run.started) / 60000))} min` : "";
      const wrote = await this.closeDetail(project, slug, run.stepId, { stopped:reason, why, resetsAt, result:run.said, took:stopTook, workdir:run.workdir || "", from:run.head || "", branch:doc.front.branch || "", started:run.started || 0, who:run.agent || "", launchId:run.launchId, sandbox:Boolean(run.sandboxBroken && !run.sandboxRecovered) || (run.agent === "codex" && isCodexSandboxBroken(reason)) });
      if (wrote === false || run.stopping || this.ownerLost(run) || this.isStaleLaunch(project, slug, run.stepId, run.launchId)) return;
      // A Work alongside stops alone: the line and its other Works carry on (PE-613).
      if (run.lane) {
        this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => { const s = steps.find(x => x.id === run.stepId); if (s) { s.done = true; s.off = "stopped"; } }));
        this.sync(project);
        return;
      }
      // Active workflow steps recover through a single unified owner on both regular and Autopilot Tasks.
      {
        const handled = await WorkflowRun.onStepFailed(this, project, slug, run, { why, resetsAt, reason }).catch(() => null);
        if (handled?.retried || handled?.waiting) return;
      }
      // On Autopilot a main non-workflow Work that a usage limit or an error stopped goes on by itself with the next model (autopilot.js).
      {
        const moved = await Autopilot.onStopped(this, project, slug, run, { why, resetsAt, reason }).catch(() => null);
        if (moved?.retried || moved?.waiting) return;
      }
      WorkflowRun.onStepStopped(this, project, slug);
      const cur = F.parseLine(this.readDoc(project, slug));
      if (cur.status === "working" || (cur.status === "stopped" && TRANSIENT_STOP_REASONS.has(cur.front.why))) await this.setStatus(project, slug, "stopped", { why:reason });
    };
    // Stopped because it sat still on a command that never ended: it carries on by itself, once, where it was.
    if (run.exactResume) {
      if (refusal) {
        this.agents.clearCreditsRefusal?.(run.agent, run.proxyRun);
        await stopAt("Out of credits. Add credits to continue this Run.", { why:"error", resetsAt:0 });
        return;
      }
      if (run.resumeError) { await stopAt(run.resumeError, { why:"error", resetsAt:0 }); return; }
      if (exit !== 0 && RESUME_MISSING.test(authText)) {
        // Drop all aliases to this deleted session, including the per-Work records.
        const sessions = this.sessions[key] || {};
        for (const [name, saved] of Object.entries(sessions)) {
          if (saved.id === run.sessionId && (saved.agent === run.agent || name === run.agent || name.startsWith(`${run.agent}:`) || name.startsWith(`${run.agent}#`))) delete sessions[name];
        }
        this.saveSessions(project.id);
        await stopAt("The agent could not find this Run's saved session.", { why:"error", resetsAt:0 });
        return;
      }
      if (run.ending === "stuck") { await stopAt(STUCK_STOPPED, { why:"error", resetsAt:0 }); return; }
    }
    if (doc.status === "working" && run.ending === "stuck" && step && !step.done) {
      const once = `${key}:${run.stepId}`;
      if (this.unstuck.has(once)) { this.unstuck.delete(once); await stopAt(STUCK_STOPPED, { why:"error", resetsAt:0 }); return; }
      this.unstuck.add(once);
      this.notes.set(key, /exceeded the output token limit/i.test(`${agyState?.error || ""}\n${run.failed || ""}`) ? UNSTUCK_TOKEN_LIMIT_NOTE : UNSTUCK_NOTE);
      run.retry = { lane:Boolean(run.lane) };
      return;
    }
    // PenEcho's own agent always says why in its result. With none, its process died (killed, out of memory): said plainly, never as a stack trace.
    if (exit !== 0 && run.agent === "penecho" && !run.failed) { await stopAt(PENECHO_DIED); return; }
    const ompWhy = exit !== 0 && run.agent === "omp" && !run.failed && !lastLine(run.tail)
      ? ompLogError(run.child?.pid || run.agentPid, { started:run.started, home:this.conversations?.home || this.agents?.env?.HOME || this.agents?.env?.USERPROFILE || os.homedir() })
      : "";
    if (exit !== 0) { await stopAt(clip(oneLine(run.failed, 400) || oneLine(lastLine(run.tail), 400) || oneLine(ompWhy, 400) || `${run.agent} stopped with code ${exit}.`, 400)); return; }
    // For Antigravity exit 0 (normal exit or watchdog-triggered end), verify the transcript has no pending
    // non-daemon background task or unanswered wakeup before marking the Work cleanly done.
    // On ACP, `agy acp` can resolve `session/prompt` with `end_turn` even when a turn died after tool calls without a final answer.
    const watchdogAbandonedEnd = run.ending === "end" && Boolean(agyState?.abandonedRunCmdDone);
    if (agyState && ((!watchdogAbandonedEnd && agyState.pending) || agyState.unansweredWakeup)) { await stopAt(PENDING_TASK_STOPPED, { why:"error", resetsAt:0 }); return; }
    if (run.keepMode?.protocol === "acp" && agyState && !agyState.done && !agyState.finalPlanner && !watchdogAbandonedEnd) { await stopAt(AGY_UNVERIFIED_STOPPED, { why:"error", resetsAt:0 }); return; }
    // An agent can end calmly with only its limit to say: that is a stop too, not a result.
    if (StopWhy.isLimitNotice(run.said)) { await stopAt(clip(oneLine(run.said, 400), 400)); return; }
    this.oauthRetried.delete(`${key}:${run.stepId}`);
    this.notFoundRetried.delete(`${key}:${run.stepId}`);
    this.restarted.delete(`${key}:${run.stepId}`);
    // An agent's own status wins, but a sibling's failure never changes this Work's successful answer.
    if (doc.status !== "working") {
      if (step && (run.said || run.lane || doc.status === "waiting")) {
        const made = await this.followAgentBranch(project, slug, run.stepId, run.started);
        if (run.stopping || this.ownerLost(run)) return;
        if (run.said || run.lane || this.store.exists(project, F.detailPath(slug, run.stepId))) {
          const wrote = await this.closeDetail(project, slug, run.stepId, { result:run.said, requirement:run.requirement, questions:run.metaQuestions, next:run.metaNext, helpers:run.metaHelpers, mistakes:run.metaMistakes, used:run.memoryUsed || "", workdir:run.workdir, from:run.head, branch:doc.front.branch, launchId:run.launchId, who:run.agent, sandbox:Boolean(run.sandboxBroken && !run.sandboxRecovered), ...this.madeIn(project, made) });
          if (wrote === false || run.stopping || this.ownerLost(run) || this.isStaleLaunch(project, slug, run.stepId, run.launchId)) return;
          if (run.said && doc.status !== "stopped") run.endedWell = true;
        } else if (this.isStaleLaunch(project, slug, run.stepId, run.launchId)) {
          return;
        }
        this.stampUntaggedLineQuestions(project, slug, step, { excludeIds:run.priorUntaggedQIds });
        const current = this.parsedDoc(project, slug);
        const questions = this.lineQuestionsState(project, slug, current);
        const waitingOnThis = current.status === "waiting" && (questions.byStep.get(step.id)?.some(q => !q.ticked)
          || (!run.lane && !questions.allQuestions.length && this.isWaitingForReply(current)));
        const took = `${Math.max(1, Math.round((Date.now() - run.started) / 60000))} min`;
        this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => { const s = steps.find(x => x.id === run.stepId); if (s && !s.done) F.closeStep(s, { slug, took, summary:F.summaryOf(run.said), done:!waitingOnThis }); }));
      }
      this.stampUntaggedLineQuestions(project, slug, step || { id:run.stepId, who:run.agent }, { excludeIds:run.priorUntaggedQIds });
      if (!this.ownerLost(run)) this.sync(project);
      return;
    }
    // Not every agent can commit: Codex's sandbox keeps Git's own files read-only. What a run leaves is committed here.
    const worktree = this.worktreeFor(project, slug), title = doc.title || slug;
    if (doc.front.branch && !doc.front.source && fs.existsSync(worktree)) {
      const saved = await Git.commitAll(worktree, clip(oneLine(firstPara(run.said), 120) || title, 120));
      if (run.stopping || this.ownerLost(run)) return;
      if (!saved.ok) { await stopAt(`PenEcho could not commit this work. ${clip(saved.error.split("\n")[0], 200)}`, { why:"error", resetsAt:0 }); return; }
    }
    const made = await this.followAgentBranch(project, slug, run.stepId, run.started);
    if (run.stopping || this.ownerLost(run)) return;
    // A picture the agent asked for becomes a real Canvas now. If it could not be read, the agent hears why and gets one more go.
    const problems = (await this.makePictures(project)).filter(p => p.slug === slug && !this.pictureRetried.has(`${key}:${p.path}`));
    if (run.stopping || this.ownerLost(run)) return;
    if (problems.length) {
      if (run.exactResume) { await stopAt(`PenEcho could not use ${problems.map(p => `${path.basename(p.path)} (${p.error})`).join("; ")}.`, { why:"error", resetsAt:0 }); return; }
      for (const p of problems) this.pictureRetried.add(`${key}:${p.path}`);
      this.notes.set(key, `PenEcho could not use ${problems.map(p => `${path.basename(p.path)} (${p.error})`).join("; ")}. Fix the file so it can become a picture.`);
      run.retry = { lane:Boolean(run.lane) };
      return;
    }
    // A design prototype drawn during this run whose layout check found defects: the agent hears them once and fixes them, like a reviewer looking closely.
    const checked = this.layoutChecksFor(project, slug, run.started).filter(c => !this.pictureRetried.has(`${key}:${run.stepId}:layout:${c.path}`));
    if (checked.length) {
      if (run.exactResume) { await stopAt(`PenEcho's layout check found: ${checked.map(c => describeChecks(path.basename(c.path), c.checks)).join(" | ")}`, { why:"error", resetsAt:0 }); return; }
      for (const c of checked) this.pictureRetried.add(`${key}:${run.stepId}:layout:${c.path}`);
      this.notes.set(key, `PenEcho's layout check of your prototype found: ${checked.map(c => describeChecks(path.basename(c.path), c.checks)).join(" | ")}. Fix each in the same file and read its new picture, or say in one line why one is intended. Change nothing else.`);
      run.retry = { lane:Boolean(run.lane) };
      return;
    }
    for (const bgCanvas of this.lineBackgroundCanvases(project, slug, doc, step)) {
      await this.refreshBackgroundCanvasPicture(project, bgCanvas);
      if (run.stopping || this.ownerLost(run)) return;
    }
    const took = `${Math.max(1, Math.round((Date.now() - run.started) / 60000))} min`, summary = F.summaryOf(run.said);
    const wrote = await this.closeDetail(project, slug, run.stepId, { result:run.said, requirement:run.requirement, questions:run.metaQuestions, next:run.metaNext, helpers:run.metaHelpers, mistakes:run.metaMistakes, used:run.memoryUsed || "", took, workdir:run.workdir, from:run.head, branch:doc.front.branch, launchId:run.launchId, who:run.agent, sandbox:Boolean(run.sandboxBroken && !run.sandboxRecovered), ...this.madeIn(project, made) });
    if (wrote === false || run.stopping || this.ownerLost(run) || this.isStaleLaunch(project, slug, run.stepId, run.launchId)) return;
    run.endedWell = true;
    let md = this.readDoc(project, slug);
    const fresh = F.parseLine(md), now = fresh.steps.find(s => s.id === run.stepId), queued = now ? fresh.steps[now.index + 1]?.kind === "ask" : false;
    const metaWaitWhy = run.metaWaiting || run.metaQuestions?.[0]?.text || "";
    const metaWaiting = Boolean(metaWaitWhy || run.metaQuestions?.length) && !queued;
    // A step that stops for you (grill/prototype, or a blocking question marker in the reply) stays open until you answer, unless you already have.
    if ((now?.wait && !queued) || (now && metaWaiting && !run.lane)) {
      if (fresh.status === "stopped" && TRANSIENT_STOP_REASONS.has(fresh.front.why)) this.clearFalseInterruptDetail(project, slug, run.stepId, fresh.front.why);
      const previousMd = md;
      md = F.updateSteps(md, steps => { F.closeStep(steps[now.index], { slug, took, summary:summary || metaWaitWhy, done:false }); });
      const waitWhy = metaWaiting ? (metaWaitWhy || "Your answer") : (now.kind === "grill" ? "Your answer" : "You asked to see this first");
      md = F.setFront(md, { status:"waiting", why:waitWhy });
      this.writeDoc(project, slug, md);
      const usedQIds = new Set();
      const noticeQuestions = Array.isArray(run.metaQuestions) && run.metaQuestions.length
        ? run.metaQuestions.map(q => {
            const opts = Array.isArray(q.options) ? q.options : [];
            let id = "__waiting__";
            if (opts.length) {
              const orig = F.hashText(q.text);
              id = orig;
              for (let n = 2; usedQIds.has(id); n++) id = F.hashText(`${orig}#${n}`);
              usedQIds.add(id);
              id = `work:${run.stepId}:${id}`;
            }
            return { id, text:q.text, options:opts, workId:run.stepId };
          })
        : (metaWaiting && metaWaitWhy ? [{ id:"__waiting__", text:metaWaitWhy, options:[], workId:run.stepId }] : []);
      this.botNotice(project, slug, previousMd, "waiting", {
        questions:noticeQuestions,
        why:waitWhy,
        work:run.stepId,
        ...(now?.wait && !metaWaiting ? { step:now } : {}),
      });
      this.stampUntaggedLineQuestions(project, slug, step || { id:run.stepId, who:run.agent }, { excludeIds:run.priorUntaggedQIds });
      this.sync(project);
      // The Personal agent may answer these for the person once this Work is saved (personal.js).
      if (metaWaiting) this.personalEnd(project, slug);
      return;
    }
    md = F.updateSteps(md, steps => { const s = steps[now?.index]; if (s) F.closeStep(s, { slug, took, summary:summary || s.out || "Done" }); });
    if (now?.wait) md = F.updateSteps(md, steps => { let at = now.index + 1; while (steps[at]?.kind === "ask") at++; steps.splice(at, 0, F.workStep({ kind:now.kind, who:now.who, wait:true })); });
    // If another PenEcho marked this Line stopped or not-started while closeDetail or Git ran, restore it so ended() can finish the Line.
    if ((fresh.status === "stopped" && TRANSIENT_STOP_REASONS.has(fresh.front.why)) || (fresh.status === "not-started" && fresh.front.why === NOT_STARTED)) {
      const prevWhy = fresh.front.why;
      if (fresh.status === "stopped") this.clearFalseInterruptDetail(project, slug, run.stepId, prevWhy);
      const updated = F.parseLine(md), recent = stepsAfterLastAsk(updated.steps).filter(s => F.AGENT_LIKE(s) && !F.isUnsent(s));
      const restoreLine = !run.lane || (!this.runs.has(key) && !this.lanes.get(key)?.size && !openSteps(updated.steps).some(s => this.store.exists(project, F.detailPath(slug, s.id))) && recent.every(s => !s.off));
      if (restoreLine) {
        md = F.setFront(md, { status:"working", why:null });
        if (fresh.status === "stopped") this.activity.renote(project, slug, prevWhy, "The original agent continued this Work.", run.stepId);
      }
    }
    this.writeDoc(project, slug, md);
    this.stampUntaggedLineQuestions(project, slug, step || { id:run.stepId, who:run.agent }, { excludeIds:run.priorUntaggedQIds });
    this.sync(project, { changedLine:slug });
    // Record silent default route ("self") and inferred kind on Orchestrator Works before next() runs (PE-1097).
    const ended = F.parseLine(md);
    if (!run.lane && !isChallengerWork(ended, { id:run.stepId })) {
      // It reads the project's state, which this Work just changed: made in short turns here, not in one there.
      if (ended.front.orchestrator) await this.cachedStateAsync(project).catch(() => {});
      if (!this.ownerLost(run)) try { this.orchestrator?.workFinished?.(project, slug, run.stepId); } catch {}
    }
    // ended() advances the queue only after this finalizer has released its hold.
  }
  openDesktop(agent, id, cwd) {
    const command = this.agents.desktop?.(agent, id);
    if (!command) return Promise.reject(failure("NO_DESKTOP", "This cannot open in a desktop app on this computer."));
    return this.runDesktop(command, cwd);
  }
  runDesktop(command, cwd) {
    const env = { ...process.env }; delete env.CLAUDE_CODE_ENTRYPOINT; delete env.CLAUDECODE;
    return new Promise((resolve, reject) => {
      let child;
      try { child = this.spawn(command.command, command.args, { cwd:cwd && fs.existsSync(cwd) ? cwd : this.directory, env, stdio:"ignore", windowsHide:true, ...(command.detached ? { detached:true, shell:false } : {}) }); }
      catch (error) { reject(error); return; }
      // A Windows GUI executable stays alive; only the launch request must finish.
      if (command.detached) {
        child.once("error", reject);
        child.once("spawn", () => { child.unref(); resolve(); });
        return;
      }
      const timer = setTimeout(() => { try { child.kill(); } catch { /* It already ended. */ } reject(failure("NO_DESKTOP", "The desktop app did not open.")); }, 30000);
      child.on("error", error => { clearTimeout(timer); reject(error); });
      child.on("close", code => { clearTimeout(timer); if (code === 0) resolve(); else reject(failure("NO_DESKTOP", "The desktop app did not open. Is it installed?")); });
    });
  }
};
