"use strict";
// Stopping, and what can be done with a stopped Work.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../../projects/format.js");
const { isPidAlive } = require("../../../packages/platform/instance-control.js");
const Git = require("../../../packages/platform/git.js");
const { failure, writeAtomic, clip } = require("../../projects/store.js");
const StopWhy = require("../../projects/stop-why.js");
const RunWatch = require("../../agents/run-watch.js");
const TaskContext = require("../../orchestration/task-context.js");
const WorkflowContract = require("../../workflows/workflow-contract.js");
const WorkflowRun = require("../../workflows/workflow-run.js");
const Autopilot = require("../../workflows/autopilot.js");
const { AGENT_STEPS, beforeOpenMerge, liveId, openSteps, setupOf, wantsWork } = require("./steps.js");

module.exports = class Stopping {
  // The Works running alongside the line's own run (PE-613): their ids, and stopping them all.
  laneSteps(project, slug) { return new Set(this.lanes.get(this.key(project, slug))?.keys() || []); }
  markRunStopping(project, slug, run) {
    // Save the model already evidenced by this attempt before Stop lets the Work be retried.
    if (run.agent === "opencode") this.captureOpenCodeModel(project, slug, run);
    this.saveTokens(project, slug, run, { immediate:true });
    run.stopping = true;
    run.abortChoosing?.();
  }
  stopLanes(project, slug) {
    const key = this.key(project, slug), stopped = this.heldWorks(project, slug).filter(run => run.lane);
    for (const run of stopped) {
      this.markRunStopping(project, slug, run);
      const keepDir = run.child?.dir || run.keepDir;
      if (keepDir) { try { fs.writeFileSync(path.join(keepDir, "kill"), "SIGTERM"); } catch {} }
      if (run.child) (this.stopTree || RunWatch.stopTree)(run.child).catch(() => { try { run.child.kill(); } catch { /* It already ended. */ } });
    }
    this.lanes.delete(key);
    return stopped;
  }
  // The conversation of a run PenEcho just stopped: it is not going on anywhere, so it neither holds the line nor opens the Work again.
  releaseStopped(project, slug, run, options) {
    if (!this.ownerLost() && run?.stepId && !this.heldWorks(project, slug).some(r => r.stepId === run.stepId && !r.stopping)) {
      this.releaseLineOwner(project, slug, run);
    }
    if (!run?.sessionId || this.ownerLost() || this.isSessionRunning(run.agent, run.sessionId)) return;
    run.stopReleased = true;
    try { this.conversations.stoppedRun(run.agent, run.sessionId, options); } catch { /* Its saved state is busy: Stop still ends the Work. */ }
    const key = this.key(project, slug), all = this.live.get(key);
    all?.delete(liveId({ agent:run.agent, id:run.sessionId }));
    if (all && !all.size) this.live.delete(key);
  }
  // Stop held runs on a Line while keeping their durable stopping reservation independent of root exit/finalization until every OS process exits.
  // Capture EVERY held run's full process tree + per-PID metadata in ONE snapshot BEFORE writing any `kill` marker so no
  // root exits and severs descendant ancestry while another lane is still being stopped.
  async stopHeldAndWait(project, slug, held, { userStopped = true } = {}) {
    if (!held.length) return [];
    const key = this.key(project, slug);
    const reservations = [];
    const rootPids = [];
    const rootByRun = new Map();
    for (const run of held) {
      this.markRunStopping(project, slug, run);
      this.clearAllPendingRequests(project, slug, run);
      if (userStopped) run.userStopped = true;
      const keepDir = run.child?.dir || run.keepDir;
      let rootPid = Number(run.child?.pid) || 0;
      if (!rootPid && keepDir) {
        try { rootPid = Number(JSON.parse(fs.readFileSync(path.join(keepDir, "pid.json"), "utf8"))?.agent) || 0; } catch {}
      }
      if (rootPid > 0) { rootPids.push(rootPid); rootByRun.set(run, rootPid); if (!run.agentPid) run.agentPid = rootPid; }
      const stopTag = `${key}:${run.stepId}:${run.launchId || ++this.stoppingSeq}`;
      this.stoppingWorks.set(stopTag, { key, run });
      reservations.push({ stopTag, run });
    }
    // Capture ALL trees + per-PID metadata BEFORE any keeper sees `kill`!
    const tableFn = this.processTable || RunWatch.processTable;
    const capture = rootPids.length ? await RunWatch.captureTrees(rootPids, { processTable:tableFn }) : { ok:true, trees:new Map() };
    for (const { run } of reservations) {
      const rootPid = rootByRun.get(run) || 0;
      const tree = rootPid ? capture.trees.get(rootPid) : null;
      if (rootPid && !capture.ok) run.discoveryIncomplete = true;
      else if (run.discoveryIncomplete && tree?.rootFound) run.discoveryIncomplete = false;
      const mergedPids = [...new Set([...(Array.isArray(run.stoppingPids) ? run.stoppingPids : []), ...(tree?.pids || (rootPid ? [rootPid] : []))])];
      if (mergedPids.length) run.stoppingPids = mergedPids;
      if (tree?.procs?.length) {
        const byPid = new Map((Array.isArray(run.stoppingProcs) ? run.stoppingProcs : []).map(p => [p.pid, p]));
        for (const p of tree.procs) byPid.set(p.pid, p);
        run.stoppingProcs = [...byPid.values()];
      }
    }
    this.saveActive();
    // If process-table enumeration failed while live roots exist, fail closed WITHOUT releasing reservations or severing
    // root-to-descendant ancestry so Retry remains blocked and a subsequent Stop can enumerate and kill the full trees.
    if (rootPids.length && !capture.ok) {
      throw failure("STOP_FAILED", "Could not enumerate running agent processes to stop them safely. Try Stop again.", 409);
    }
    // NOW write user-stop and kill markers for every held keeper and stop all runs in parallel!
    for (const { run } of reservations) {
      const keepDir = run.child?.dir || run.keepDir;
      if (keepDir) {
        if (userStopped) { try { fs.writeFileSync(path.join(keepDir, "stopped-by-user"), String(Date.now())); } catch {} }
        try { fs.writeFileSync(path.join(keepDir, "kill"), "SIGTERM"); } catch {}
      }
    }
    const graceMs = Number.isFinite(this.stopGraceMs) ? this.stopGraceMs : 2500;
    const killMs = Number.isFinite(this.stopKillMs) ? this.stopKillMs : 500;
    const aliveRuns = [];
    await Promise.all(reservations.map(async ({ run }) => {
      if (run.discoveryIncomplete) { aliveRuns.push(run); return; }
      if (!run.child && !(run.stoppingPids?.length)) return;
      const extraPids = Array.isArray(run.stoppingPids) ? run.stoppingPids : [];
      const onTracked = pids => {
        const merged = [...new Set([...(Array.isArray(run.stoppingPids) ? run.stoppingPids : []), ...pids])];
        run.stoppingPids = merged;
        const byPid = new Map((Array.isArray(run.stoppingProcs) ? run.stoppingProcs : []).map(p => [p.pid, p]));
        for (const p of merged) {
          if (!byPid.has(p)) {
            const meta = RunWatch.processMeta?.(p);
            if (meta && !meta.zombie) byPid.set(p, { pid:meta.pid, pgid:meta.pgid, startedAt:meta.startedAt, command:meta.command });
          }
        }
        if (byPid.size) run.stoppingProcs = [...byPid.values()];
        this.saveActive();
      };
      if (this.stopTree && run.child) {
        try { await this.stopTree(run.child); } catch { try { run.child.kill(); } catch {} }
        const anyAlive = [...new Set([run.child.pid, ...extraPids].filter(Boolean))].some(p => isPidAlive(p));
        if (anyAlive) {
          const res = await RunWatch.stopTreeAndWait(run.child, { graceMs, killMs, extraPids, onTracked, preCaptured:true, processTable:tableFn });
          if (!res.stopped) { run.stoppingPids = res.remaining; aliveRuns.push(run); }
        }
      } else {
        const res = await RunWatch.stopTreeAndWait(run.child, { graceMs, killMs, extraPids, onTracked, preCaptured:true, processTable:tableFn });
        if (!res.stopped) { run.stoppingPids = res.remaining; aliveRuns.push(run); }
      }
    }));
    const stillAlive = new Set(aliveRuns);
    const stoppedRuns = held.filter(run => !stillAlive.has(run));
    for (const { run } of reservations) {
      if (stillAlive.has(run)) continue;
      for (const [tag, entry] of [...this.stoppingWorks.entries()]) {
        if (entry.run === run) this.stoppingWorks.delete(tag);
      }
      run.stoppingPids = null;
      run.stoppingProcs = null;
      if (this.runs.get(key) === run) this.runs.delete(key);
      const laneMap = this.lanes.get(key);
      if (laneMap?.get(run.stepId) === run) { laneMap.delete(run.stepId); if (!laneMap.size) this.lanes.delete(key); }
      if (this.startingWorks.get(`${key}:${run.stepId}`) === run) this.startingWorks.delete(`${key}:${run.stepId}`);
    }
    for (const run of stoppedRuns) this.releaseStopped(project, slug, run);
    this.saveActive();
    // Beside a Work that goes on, only what the stopped ones were doing is closed.
    if (stoppedRuns.length) {
      if (this.heldWorks(project, slug).some(run => !stoppedRuns.includes(run))) for (const stepId of new Set(stoppedRuns.map(run => run.stepId))) this.activity.closeOpen(project, slug, stepId);
      else this.activity.closeOpen(project, slug);
    }
    if (aliveRuns.length) {
      throw failure("STOP_FAILED", "Could not stop the running agent process. Stop it before retrying.", 409);
    }
    return stoppedRuns;
  }
  stopRun(project, slug, { stops = null } = {}) {
    const key = this.key(project, slug), held = this.heldWorks(project, slug);
    // Mark every reservation and write keeper kill markers synchronously before anything yields so neither a finalizer nor an immediate restart can revive a stopped run.
    for (const run of held) {
      this.markRunStopping(project, slug, run);
      run.userStopped = true;
      const keepDir = run.child?.dir || run.keepDir;
      if (keepDir) {
        try { fs.writeFileSync(path.join(keepDir, "stopped-by-user"), String(Date.now())); } catch {}
        try { fs.writeFileSync(path.join(keepDir, "kill"), "SIGTERM"); } catch {}
      }
    }
    for (const run of held) if (run.child) {
      const p = (this.stopTree || RunWatch.stopTree)(run.child).catch(() => { try { run.child.kill(); } catch { /* It already ended. */ } });
      if (stops) stops.push(p);
    }
    this.runs.delete(key);
    this.lanes.delete(key);
    // Not waited for here: its process may write for as long as it takes to end it.
    for (const run of held) this.releaseStopped(project, slug, run, { until:Date.now() + 3000 });
    this.saveActive();
    if (held.length) this.activity.closeOpen(project, slug);
    return held.length > 0;
  }
  checkAntigravityState(run) {
    if (!run || run.agent !== "antigravity" || !run.sessionId) return null;
    return (this.antigravityRunState || RunWatch.antigravityRunState)(run, {
      env:this.conversations?.env || process.env,
      home:this.conversations?.home || os.homedir(),
    });
  }
  hasAntigravityPending(run, { includeError = true } = {}) {
    const st = this.checkAntigravityState(run);
    return Boolean(st && (st.pending || st.unansweredWakeup || (includeError && st.error)));
  }
  // Once a minute, each run PenEcho started is looked at (run-watch.js): one held open after its agent is done, or sitting still on a command that never ends,
  // is put right without asking anyone. Stop stays for anyone who wants to end a run sooner.
  async watchRuns(now = Date.now()) {
    if (this.ownerLost()) return;
    if (this.pendingProxyEnds.size) {
      for (const [proxyRun, agent] of [...this.pendingProxyEnds.entries()]) {
        if (this.agents.endRun?.(agent, proxyRun) !== false) this.pendingProxyEnds.delete(proxyRun);
      }
    }
    if (this.runsWatching || now - (this.runsWatchedAt || 0) < RunWatch.CHECK_MS) return;
    const runs = this.localRunEntries().map(([, run]) => run).filter(r => r.place && r.child?.pid && !r.stopping && !r.detaching && !r.ending && !this.finishing.has(`${this.key(r.place.project, r.place.slug)}:${r.stepId}`));
    if (!runs.length) return;
    this.runsWatching = true; this.runsWatchedAt = now;
    try {
      const table = await (this.processTable || RunWatch.processTable)();
      if (this.ownerLost()) return;
      for (const run of runs) {
        if (this.ownerLost(run)) continue;
        const key = this.key(run.place.project, run.place.slug);
        if ((this.runs.get(key) !== run && this.lanes.get(key)?.get(run.stepId) !== run) || run.stopping) continue;
        if (run.agent === "antigravity" && run.keepMode?.protocol === "acp") this.pullAntigravityUsage(run.place.project, run.place.slug, run);
        const rawTree = table && RunWatch.treeOf(table, run.child.pid);
        const tree = rawTree && (process.platform === "win32" ? { ...rawTree, freeable:RunWatch.agentBelow(table, run.child.pid) } : rawTree);
        const reattachGrace = Boolean(run.reattachedAt && now - run.reattachedAt < 90_000 && this.orchestrator?.isOrchestrator?.(run.place.project, run.place.slug));
        const waiting = reattachGrace
          || this.hasBlockingAsking(run)
          || Boolean(this.orchestrator?.isWaiting?.(run.place.project, run.place.slug))
          || Boolean(this.orchestrator?.isWaitGrace?.(run.place.project, run.place.slug, now));
        const what = RunWatch.decide(run, tree, now, {
          finished:r => (this.finishedTurn || RunWatch.finishedTurn)(r),
          finishedOnStuck:r => (this.finishedStuckTurn ? this.finishedStuckTurn(r) : this.checkAntigravityState(r)?.abandonedRunCmdDone || null),
          limitNotice:said => StopWhy.isLimitNotice(said),
          waiting,
          pending:r => this.hasAntigravityPending(r),
        });
        if (what && !this.ownerLost(run)) await this.putRight(run, what).catch(() => {});
      }
    } finally { this.runsWatching = false; }
  }
  async putRight(run, what) {
    if (this.ownerLost(run) || run.stopping) return;
    const { project, slug } = run.place, stopTree = this.stopTree || RunWatch.stopTree;
    const canSignal = () => !this.ownerLost(run) && !run.stopping;
    if (what === "free") {
      await stopTree(run.child, { keepRoot:true, canSignal });
      if (this.ownerLost(run)) return;
      this.activity.add(project, slug, { kind:"note", text:run.turnOver ? "Stopped a command left running after the work was done." : "Stopped a command that sat still for half an hour.", step:run.stepId });
      return;
    }
    // Its stream missed its last words, which its own record has: they are its answer.
    if (what === "end" && run.transcriptAnswer && !String(run.said || "").includes(run.transcriptAnswer.slice(0, 200))) {
      run.said = run.answer = run.transcriptAnswer;
      this.activity.add(project, slug, { kind:"say", text:F.takeMeta(run.transcriptAnswer).text, step:run.stepId });
    }
    if (!canSignal()) return;
    run.ending = what;
    const keepDir = run.child?.dir || run.keepDir;
    if (keepDir) {
      this.keepNote(project, slug, run, true, { strict:true });
      writeAtomic(path.join(keepDir, "watchdog-kill"), what);
    }
    await stopTree(run.child, { canSignal });
    this.escalateWatchdog(run);
  }
  escalateWatchdog(run) {
    const { project, slug } = run.place;
    setTimeout(() => {
      if (!this.ownerLost(run) && !run.stopping && this.heldWorks(project, slug).includes(run) && !run.child?.closed) run.child?.kill("SIGKILL");
    }, 5000).unref?.();
  }
  // Stop ends the work still to do on this line for good. It stays there greyed out, and the line keeps its prior finished state or becomes stopped.
  async stopWork(project, slug, { cascade = true, visited = new Set() } = {}) {
    const key = this.key(project, slug);
    if (visited.has(key)) return;
    visited.add(key);
    // Record monotonic cancellation generation and durably invalidate parent orchestrator session before awaiting any stop.
    const stopGen = this.bumpStopGeneration(project, slug);
    let invalidateError = null;
    try {
      this.orchestrator?.invalidateSession?.(project, slug);
    } catch (error) {
      invalidateError = error;
    }
    try {
      const before = F.parseLine(this.readDoc(project, slug));
      // Immediately fence active workflow contract as stopping/immediate BEFORE terminating processes so reconciler never respawns.
      if (before.front?.workflow && String(before.front["workflow state"] || "").toLowerCase() === "running") {
        WorkflowContract.syncContract(this, project, slug, before, null, {
          state:"stopping",
          stopIntent:"immediate",
          activeDispatchId:"",
        });
      }
      const held = this.heldWorks(project, slug), orphans = this.orphansOf(project, slug), open = openSteps(before.steps).filter(F.AGENT_LIKE);
      const activeChildren = cascade ? this.activeChildrenOf(project, slug, before).filter(t => !visited.has(this.key(project, t.slug))) : [];
      const waitingQuota = Autopilot.waitsForModel(before.front);
      // Run with on its way and nothing running yet: its start ends the Work, before the agent runs (PE-600).
      const halting = this.askHalt(project, slug);
      const stoppedReviews = this.orchestrator?.stopReviewsForLine?.(project, slug) || 0;
      if (!held.length && !orphans.length && !activeChildren.length && !waitingQuota && (halting || (!open.length && stoppedReviews))) {
        if (halting) WorkflowRun.onStepStopped(this, project, slug, "", { immediate:true });
        if (stoppedReviews) this.sync(project);
        if (invalidateError) throw invalidateError;
        return;
      }
      if (!open.length && !held.length && !orphans.length && !activeChildren.length && !waitingQuota) throw failure("NOTHING_TO_STOP", "There is no Run to stop on this Task.", 409);
      if (!held.length && !orphans.length && !activeChildren.length && !waitingQuota && this.live.get(key)?.size) throw failure("BUSY", "This Run is running in another app. Stop it there.", 409);
      if (waitingQuota || before.front["autopilot retry"]) Autopilot.clearTimer(this, project, slug);
      if (waitingQuota && !open.length && !held.length && !orphans.length) {
        const latestMd = this.readDoc(project, slug), latestDoc = F.parseLine(latestMd);
        const waitStep = Autopilot.waitingStepOf(latestDoc);
        let nextMd = waitStep && !waitStep.done
          ? F.updateSteps(latestMd, steps => { const s = steps.find(x => x.id === waitStep.id); if (s && !s.done) { s.done = true; s.off = "stopped"; } })
          : latestMd;
        nextMd = F.setFront(F.setAbove(nextMd, F.QUESTIONS, null), { status:"stopped", why:"Stopped by you", "autopilot retry":null });
        this.writeDoc(project, slug, nextMd);
        WorkflowRun.onStepStopped(this, project, slug, "", { immediate:true });
        await this.settleAfterStop(project, slug, { expectedHash:F.hashText(this.readDoc(project, slug)), stopGen });
        this.sync(project);
      }
      if (open.length || held.length || orphans.length) {
        const ids = new Set([...open.map(s => s.id), ...held.map(run => run.stepId), ...orphans.map(o => o.stepId).filter(Boolean)]);
        const beforeStepIds = new Set(before.steps.map(s => s.id));
        const admittedLaunches = new Map();
        for (const run of [...held, ...orphans]) {
          if (!run.stepId) continue;
          if (!admittedLaunches.has(run.stepId)) admittedLaunches.set(run.stepId, new Set());
          if (run.launchId) admittedLaunches.get(run.stepId).add(run.launchId);
        }
        const persistedLaunchOf = stepId => {
          const detailRel = F.detailPath(slug, stepId);
          if (this.store.exists(project, detailRel)) {
            const id = F.splitFront(this.store.readText(project, detailRel).text).front["launch id"] || "";
            if (id) return id;
          }
          const manifestRel = TaskContext.manifestFile(slug, stepId);
          if (this.store.exists(project, manifestRel)) {
            try {
              const manifests = JSON.parse(this.store.readText(project, manifestRel).text);
              const id = Array.isArray(manifests?.attempts) ? manifests.attempts.at(-1)?.id || "" : "";
              if (id) return id;
            } catch {}
          }
          return "";
        };
        const beforePersistedLaunch = new Map();
        for (const stepId of ids) beforePersistedLaunch.set(stepId, persistedLaunchOf(stepId));
        await this.stopOrphans(project, slug);
        await this.stopHeldAndWait(project, slug, held, { userStopped:true });
        if (this.ownerLost()) return;
        for (const stepId of ids) { this.oauthRetried.delete(`${key}:${stepId}`); this.notFoundRetried.delete(`${key}:${stepId}`); this.restarted.delete(`${key}:${stepId}`); }
        // Re-read after awaiting termination: apply ONLY this Stop's admitted attempt dispositions without clobbering newer work or replacement attempts (live OR already settled).
        const latestMd = this.readDoc(project, slug), latestDoc = F.parseLine(latestMd);
        const heldSet = new Set(held);
        const liveHeld = this.heldWorks(project, slug).filter(r => !heldSet.has(r));
        const liveOrphans = this.orphansOf(project, slug);
        const stepOwnedByNewer = stepId => {
          const allowed = admittedLaunches.get(stepId);
          if (liveHeld.some(r => r.stepId === stepId && (!r.stopping || (r.launchId && allowed && !allowed.has(r.launchId))))) return true;
          if (liveOrphans.some(o => o.stepId === stepId)) return true;
          // Another conversation at work on this line keeps its own Work, not the one stopped here.
          if ([...(this.live.get(key)?.values() || [])].some(entry => !entry.stepId || entry.stepId === stepId)) return true;
          if (allowed?.size && [...allowed].every(id => this.isStaleLaunch(project, slug, stepId, id))) return true;
          const prevLaunch = beforePersistedLaunch.get(stepId) || "";
          const curLaunch = persistedLaunchOf(stepId);
          // Treat BOTH old->new AND absent->present launch ID transitions (legacy Work replaced by a newer launch) as a replacement!
          if (curLaunch && curLaunch !== prevLaunch && (!allowed?.size || !allowed.has(curLaunch))) return true;
          if (prevLaunch && this.isStaleLaunch(project, slug, stepId, prevLaunch)) return true;
          return false;
        };
        const newerOwners = liveHeld.length > 0 || liveOrphans.length > 0 || (!halting && this.startsNow.has(key)) || Boolean(this.live.get(key)?.size);
        const newerOpen = openSteps(latestDoc.steps).some(s => !ids.has(s.id) || stepOwnedByNewer(s.id));
        const newerStepsAdded = latestDoc.steps.some(s => !beforeStepIds.has(s.id));
        const settledReplacement = [...ids].some(stepId => stepOwnedByNewer(stepId));
        const superseded = newerOwners || newerOpen || newerStepsAdded || settledReplacement || this.stopGeneration(project, slug) !== stopGen;
        let nextMd = F.updateSteps(latestMd, steps => {
          for (const s of steps) {
            if (ids.has(s.id) && !s.done && !stepOwnedByNewer(s.id)) { s.done = true; s.off = "stopped"; }
          }
        });
        if (!superseded) {
          // What it was asking you is not wanted any more either.
          nextMd = F.setFront(F.setAbove(nextMd, F.QUESTIONS, null), { status:"stopped", why:"Stopped by you", "autopilot retry":null });
        }
        if (nextMd !== latestMd) this.writeDoc(project, slug, nextMd);
        if (!superseded) WorkflowRun.onStepStopped(this, project, slug, "", { immediate:true });
        const expectedHash = F.hashText(this.readDoc(project, slug));
        const stopBranch = latestDoc.front.branch || "";
        for (const run of held) {
          if (!stepOwnedByNewer(run.stepId) && this.store.exists(project, F.detailPath(slug, run.stepId))) {
            const stopTook = run.started ? `${Math.max(1, Math.round((Date.now() - run.started) / 60000))} min` : "";
            await this.closeDetail(project, slug, run.stepId, { stopped:"Stopped by you", why:"stopped", result:run.said, took:stopTook, workdir:run.workdir || "", from:run.head || "", branch:stopBranch, started:run.started || 0, who:run.agent || "", launchId:run.launchId, sandbox:Boolean(run.sandboxBroken && !run.sandboxRecovered) });
          }
        }
        if (!superseded) await this.settleAfterStop(project, slug, { expectedHash, stopGen, ignoreRuns:heldSet });
        else this.sync(project);
      }
      // Stopping a parent Orchestrator Line also stops its active child sublines (even when the parent itself is idle) and reports failures.
      if (activeChildren.length) {
        const childErrors = [];
        for (const t of activeChildren) {
          try { await this.stopWork(project, t.slug, { cascade:true, visited }); }
          catch (error) { childErrors.push(`${t.slug}: ${error?.message || "stop failed"}`); }
        }
        if (childErrors.length) throw failure("CHILD_STOP_FAILED", `Stopped parent, but could not stop Subtask(s): ${childErrors.join("; ")}`, 409);
      }
      if (invalidateError) throw invalidateError;
    } finally {
      this.releaseStopGeneration(project, slug);
    }
  }
  // Stop on one Work, beside others at work: its agent ends and it stays greyed out as stopped. Every other Work on the line goes on, and so do the ones waiting behind it.
  // Stop on the line (stopWork) is what ends them all. When this was the last Work running here the line settles as that Stop does, and the sub-lines still running under it end too.
  async stopOneWork(project, slug, stepId, { why:stopWhy = "Stopped by you" } = {}) {
    const key = this.key(project, slug);
    const before = F.parseLine(this.readDoc(project, slug)), work = before.steps.find(s => s.id === stepId);
    if (!work || !F.AGENT_LIKE(work) || F.isUnsent(work)) throw failure("NOT_FOUND", "That Run is not on this Task any more.", 404);
    const held = this.heldWorks(project, slug).filter(run => run.stepId === stepId), orphans = this.orphansOf(project, slug).filter(entry => entry.stepId === stepId);
    const waitingStep = Autopilot.waitingStepOf(before);
    const waitingQuota = Boolean(waitingStep && waitingStep.id === stepId);
    if (!waitingQuota && (work.done || (!held.length && !orphans.length))) {
      if (!work.done && [...(this.live.get(key)?.values() || [])].some(entry => entry.stepId === stepId)) throw failure("BUSY", "This Run is running in another app. Stop it there.", 409);
      throw failure("NOT_RUNNING", work.done ? "This Run has already ended." : "This Run is not running.", 409);
    }
    const stopGen = this.bumpStopGeneration(project, slug);
    let invalidateError = null;
    try {
      const last = !this.heldWorks(project, slug).some(run => run.stepId !== stepId) && !this.orphansOf(project, slug).some(entry => entry.stepId !== stepId);
      if (waitingQuota || (last && before.front["autopilot retry"])) Autopilot.clearTimer(this, project, slug);
      // As on the line's Stop, an Orchestrator pass is withdrawn before anything is awaited.
      if (last) { try { this.orchestrator?.invalidateSession?.(project, slug); } catch (error) { invalidateError = error; } }
      const activeChildren = last ? this.activeChildrenOf(project, slug, before).filter(t => t.slug !== slug) : [];
      await this.stopOrphans(project, slug, { step:stepId });
      await this.stopHeldAndWait(project, slug, held, { userStopped:true });
      if (this.ownerLost()) return;
      this.oauthRetried.delete(`${key}:${stepId}`); this.notFoundRetried.delete(`${key}:${stepId}`); this.restarted.delete(`${key}:${stepId}`);
      const heldSet = new Set(held);
      // A Retry that got in while it was ending owns the Work now, not this Stop.
      if (this.heldWorks(project, slug).some(run => run.stepId === stepId && !heldSet.has(run)) || this.orphansOf(project, slug).some(entry => entry.stepId === stepId)) { this.sync(project); return; }
      const latestMd = this.readDoc(project, slug);
      let nextMd = F.updateSteps(latestMd, steps => { const s = steps.find(x => x.id === stepId); if (s && !s.done) { s.done = true; s.off = "stopped"; } });
      // Nothing else at work here: the line is stopped now, as Stop leaves it, and settles below. Beside another Work it stays working.
      const idle = !this.heldWorks(project, slug).some(run => !heldSet.has(run)) && !this.orphansOf(project, slug).length && !this.startsNow.has(key) && !this.live.get(key)?.size && this.stopGeneration(project, slug) === stopGen;
      if (idle) nextMd = F.setFront(nextMd, { status:"stopped", why:stopWhy, ...(waitingQuota || before.front["autopilot retry"] ? { "autopilot retry":null } : {}) });
      // What it was asking you is not wanted any more either.
      const asked = this.lineQuestionsState(project, slug, F.parseLine(nextMd)), mine = asked.byStep.get(stepId) || [];
      if (mine.some(q => q.source === "line")) {
        const dropped = new Set(mine.filter(q => q.source === "line").map(q => q.id));
        const left = asked.lineQuestions.filter(q => !dropped.has(q.id)).map(q => ({ ...q, workId:q.rawWorkId || q.workId || q.inlineWorkId || "" }));
        nextMd = F.setAbove(nextMd, F.QUESTIONS, left.length ? F.renderQuestions(left) : null);
      }
      if (nextMd !== latestMd) this.writeDoc(project, slug, nextMd);
      WorkflowRun.onStepStopped(this, project, slug, stepId);
      const detail = this.stepDetail(project, slug, work);
      if (mine.some(q => q.source === "work") && this.store.exists(project, detail)) this.store.writeText(project, detail, F.setDetailQuestions(this.store.readText(project, detail).text, []));
      const stopBranch = before.front.branch || "";
      for (const run of held) {
        if (this.store.exists(project, F.detailPath(slug, run.stepId))) {
          const stopTook = run.started ? `${Math.max(1, Math.round((Date.now() - run.started) / 60000))} min` : "";
          await this.closeDetail(project, slug, run.stepId, { stopped:stopWhy, why:stopWhy === "Stopped by you" ? "stopped" : "limit", result:run.said, took:stopTook, workdir:run.workdir || "", from:run.head || "", branch:stopBranch, started:run.started || 0, who:run.agent || "", launchId:run.launchId, sandbox:Boolean(run.sandboxBroken && !run.sandboxRecovered) });
        }
      }
      await this.settleAfterStop(project, slug, { expectedHash:F.hashText(this.readDoc(project, slug)), stopGen, ignoreRuns:heldSet });
      this.sync(project);
      const childErrors = [];
      for (const t of activeChildren) {
        try { await this.stopWork(project, t.slug, { cascade:true, visited:new Set([key]) }); }
        catch (error) { childErrors.push(`${t.slug}: ${error?.message || "stop failed"}`); }
      }
      if (childErrors.length) throw failure("CHILD_STOP_FAILED", `Stopped the Run, but could not stop Subtask(s): ${childErrors.join("; ")}`, 409);
      if (invalidateError) throw invalidateError;
    } finally {
      this.releaseStopGeneration(project, slug);
    }
  }
  async settleAfterStop(project, slug, { expectedHash = "", stopGen = null, ignoreRuns = null } = {}) {
    if (this.ownerLost()) return;
    const key = this.key(project, slug);
    const hasOtherHeld = () => this.heldWorks(project, slug).some(r => !ignoreRuns?.has(r));
    if (hasOtherHeld() || this.orphansOf(project, slug).length || this.startsNow.has(key) || this.live.get(key)?.size) return;
    if (stopGen !== null && this.stopGeneration(project, slug) !== stopGen) return;
    const doc = F.parseLine(this.readDoc(project, slug));
    if (openSteps(doc.steps).length) { await this.settle(project, slug); return; }
    const stillMine = () => {
      if (this.ownerLost()) return false;
      if (hasOtherHeld() || this.orphansOf(project, slug).length || this.startsNow.has(key) || this.live.get(key)?.size) return false;
      if (stopGen !== null && this.stopGeneration(project, slug) !== stopGen) return false;
      const latestMd = this.readDoc(project, slug);
      if (expectedHash && F.hashText(latestMd) !== expectedHash) return false;
      const latestDoc = F.parseLine(latestMd);
      if (latestDoc.status !== "stopped" || openSteps(latestDoc.steps).length || wantsWork(latestDoc.steps)) return false;
      return true;
    };
    if (!stillMine()) return;
    if (doc.front["merge into"]) { await this.setStatus(project, slug, "ready", { why:`Not merged into ${doc.front["merge into"]} yet` }); return; }
    const g = this.lineGit(project, doc);
    const code = this.codePath(g), branch = doc.front.branch;
    const ahead = code && branch ? await Git.aheadCount(code, doc.front.base || this.trunkOf(g), branch).catch(() => 0) : 0;
    // Recheck revision, active owners and stop generation after the Git await so a newer Retry/add-task is never overwritten.
    if (!stillMine()) return;
    if (ahead) { await this.setStatus(project, slug, "ready", { why:null }); return; }
    // Keep finished status if an earlier Work completed cleanly; otherwise mark stopped so Retry and Orchestrator wait() see it honestly.
    const freshDoc = F.parseLine(this.readDoc(project, slug));
    if (freshDoc.steps.some(s => F.AGENT_LIKE(s) && s.done && !s.off)) { await this.finish(project, slug, 0); return; }
    await this.setStatus(project, slug, "stopped", { why:"Stopped by you" });
  }
  // Carry on with another agent (N5): a stopped Work stays where it ended, and a new Work on the same line starts a new conversation for the agent you chose,
  // from the line's file, told who stopped and why. Never the stopped agent's conversation, and never while the line runs.
  async carryOnWith(project, slug, { agent = "", preset = "", step:wanted = "" } = {}) {
    const key = this.key(project, slug);
    if (this.heldWorks(project, slug).length || this.orphansOf(project, slug).length || this.live.get(key)?.size) throw failure("BUSY", "This Task is still running. Stop it first, or wait for it to finish.", 409);
    const chosenPreset = preset ? this.presets?.get(String(preset)) : null;
    const to = clip(String(this.pickPreset(project, slug, preset, agent) || ""), 40);
    if (!this.agents.available().some(a => a.id === to && a.available)) throw failure("BAD_AGENT", "That agent is not installed on this computer.");
    const doc = F.parseLine(this.readDoc(project, slug));
    if (doc.status === "working") throw failure("BUSY", "This Task is still running. Stop it first, or wait for it to finish.", 409);
    const open = openSteps(doc.steps)[0], works = doc.steps.filter(s => F.AGENT_LIKE(s) && !F.isUnsent(s));
    const stopped = s => s && (s.off === "stopped" || (!s.done && doc.status === "stopped" && open?.id === s.id));
    const from = wanted ? works.find(s => s.id === String(wanted)) : [...works].reverse().find(s => !s.off || s.off === "stopped");
    if (!stopped(from)) throw failure("NOT_STOPPED", "Only a Run that stopped can be carried on by another agent.", 409);
    const info = this.store.exists(project, this.stepDetail(project, slug, from)) ? this.detailOf(project, this.stepDetail(project, slug, from)).front : {};
    const why = info["stop why"] || (from.off === "stopped" ? "stopped" : "error"), was = from.who && from.who !== "you" ? from.who : (doc.front.who || "").replace(/^@/, "");
    const session = this.sessions[key]?.[this.sessionKey(from, was)]?.id || "";
    const fresh = F.workStep({ kind:AGENT_STEPS.has(from.kind) ? from.kind : "work", who:to, replaces:from.id });
    let insertedIndex = -1;
    let md = F.updateSteps(this.readDoc(project, slug), steps => {
      const idx = steps.findIndex(x => x.id === from.id);
      const s = idx >= 0 ? steps[idx] : null;
      if (s && !s.done) { s.done = true; s.off = "ended"; }
      if (idx >= 0) { steps.splice(idx + 1, 0, fresh); insertedIndex = idx + 1; }
      else beforeOpenMerge(steps, fresh);
    });
    md = F.setFront(md, { status:"working", who:`@${to}`, why:null, "no auto drain":null });
    this.writeDoc(project, slug, md);
    const name = this.agents.nameOf?.(was) || was || "Another agent";
    const fromDetail = this.store.place(project, this.stepDetail(project, slug, from));
    const checkDisk = project.codePath || doc.front.branch ? " Check the stopped Work's progress above and any uncommitted edits on disk (git status / git diff) before redoing completed steps." : " Check the stopped Work's progress above before redoing completed steps.";
    this.notes.set(key, `${name} was working on this and stopped (${StopWhy.whyWords(why)}). The line file has what was asked and done; carry on from there.${fromDetail ? ` Stopped Work details: ${fromDetail}.` : ""}${checkDisk}`);
    const next = F.parseLine(this.readDoc(project, slug));
    const step = (insertedIndex >= 0 && next.steps[insertedIndex] && !next.steps[insertedIndex].done ? next.steps[insertedIndex] : null) || openSteps(next.steps)[0];
    if (step) {
      if (chosenPreset) this.stepPresets.set(`${key}:${step.id}`, chosenPreset.id);
      else if (to === was) {
        const inheritedPreset = this.stepPresets.get(`${key}:${from.id}`) || info["saved agent id"] || "";
        if (inheritedPreset) this.stepPresets.set(`${key}:${step.id}`, inheritedPreset);
      }
      this.orchestrator?.inheritAssignment?.(project, slug, from.id, step.id, { preset:chosenPreset, agent:to });
      const wfCarryPatch = WorkflowRun.inheritWorkflowExecution(info, { reason:"recovery" });
      if (info["task id"] || wfCarryPatch) {
        const detailRel = F.detailPath(slug, step.id);
        const seeded = F.initialDetail({ slug, title:next.title || slug, label:step.label, who:to, started:F.nowLabel(), asks:F.asksFor(next.steps, step) });
        this.store.writeText(project, detailRel, F.setFront(seeded, {
          ...(info["task id"] ? { "task id":info["task id"], "task mode":"continue", "task continued from":from.id, "task why":"Carry on from stopped Work" } : {}),
          ...(wfCarryPatch || {}),
        }));
      }
      if (wfCarryPatch && doc.front["workflow state"] === "stopped") {
        this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { "workflow state":"running" }));
      }
    }
    await this.launch(project, slug, step, next, { fresh:true, carried:{ agent:was, why, session } });
    this.sync(project);
    return { ok:true, step:step?.id || "" };
  }
  // A Work that stopped on its own can be discarded. It stays greyed out, and the line no longer counts as stopped.
  async discardWork(project, slug, doc, stepId) {
    const key = this.key(project, slug);
    const step = doc.steps.find(s => s.id === stepId);
    if (!step || !F.AGENT_LIKE(step)) throw failure("NOT_FOUND", "That Run is not on this Task any more.", 404);
    if (doc.status !== "stopped" || step.done || openSteps(doc.steps)[0] !== step) throw failure("NOT_STOPPED", "Only a Run that stopped can be discarded.", 409);
    this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => { const s = steps.find(x => x.id === stepId); if (s) { s.done = true; s.off = "discarded"; } }));
    const after = F.parseLine(this.readDoc(project, slug)), remaining = openSteps(after.steps);
    const held = this.heldWorks(project, slug), alongside = this.laneSteps(project, slug), free = remaining.filter(s => !alongside.has(s.id));
    if (held.length > 0) {
      // A sibling lane still owns the slot: restore working so its finalizer drains the queue (or settles to not-started if autoWake is off).
      const holdDrain = Boolean(free.length && AGENT_STEPS.has(free[0].kind) && free[0].who !== "you" && project.autoWake === false);
      if (holdDrain) this.noAutoDrain.add(key);
      this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { status:"working", why:null, ...(holdDrain ? { "no auto drain":"yes" } : {}) }));
      this.sync(project);
      return;
    }
    if (free.length && AGENT_STEPS.has(free[0].kind) && free[0].who !== "you" && project.autoWake !== false && !this.orphansOf(project, slug).length && !this.live.has(key)) {
      this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { status:"working", why:null }));
      await this.next(project, slug);
      return;
    }
    await this.settle(project, slug);
  }
  // Send again (PE-403): the latest Work, if it failed, stopped or was discarded, gives its Asks back as Not sent, where they were, so you
  // can choose who runs them. The Work goes to the trash, as Remove sends it, so the Ask takes its place instead of a copy of it at the end.
  async resendWork(project, slug, { step = "" } = {}) {
    const key = this.key(project, slug);
    if (this.heldWorks(project, slug).length || this.orphansOf(project, slug).length || this.live.get(key)?.size) throw failure("BUSY", "This Task is still running. Stop it first, or wait for it to finish.", 409);
    const doc = F.parseLine(this.readDoc(project, slug));
    if (doc.status === "working") throw failure("BUSY", "This Task is still running. Stop it first, or wait for it to finish.", 409);
    const works = doc.steps.filter(s => F.AGENT_LIKE(s) && !F.isUnsent(s)), work = works.find(s => s.id === String(step));
    if (!work) throw failure("NOT_FOUND", "That Run is not on this Task any more.", 404);
    if (work !== works[works.length - 1]) throw failure("NOT_LATEST", "Only the latest Run can be sent again.", 409);
    const open = !work.done && doc.status === "stopped" && openSteps(doc.steps)[0] === work;
    if (!open && work.off !== "stopped" && work.off !== "discarded") throw failure("NOT_STOPPED", "Only a Run that stopped can be sent again.", 409);
    const asks = F.asksFor(doc.steps, work);
    if (!asks.length) throw failure("NOTHING_TO_SEND", "This Run has no Ask of its own to send again.", 409);
    const ids = new Set(asks.map(a => a.id));
    // What it was asking you is not wanted any more either.
    this.writeDoc(project, slug, F.updateSteps(F.setAbove(this.readDoc(project, slug), F.QUESTIONS, null), steps => {
      for (const s of steps) if (ids.has(s.id)) { s.via = F.NOT_SENT; s.body = F.withoutHeld(s.body); }
      const s = steps.find(x => x.id === work.id);
      if (s && !s.done) { s.done = true; s.off = "stopped"; }
    }));
    const { removed } = this.dropYours(project, slug, { step:work.id });
    this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { status:"waiting", why:F.NOT_SENT }));
    this.sync(project);
    // An Ask's id follows its place, so the ones given back are read again: the first Asks Not sent on the line now.
    const sent = F.parseLine(this.readDoc(project, slug)).steps.filter(F.isUnsent).slice(0, asks.length);
    return { ok:true, steps:sent.map(s => s.id), removed };
  }
  // Out of the queue (PE-558): a Work waiting for another to end never starts. Its Asks go back to Not sent, so Run with or Paste picks
  // who does them later. The Work running now goes on untouched; Stop would end it too.
  async unqueueWork(project, slug, { step = "" } = {}) {
    const key = this.key(project, slug), run = this.runs.get(key);
    const held = this.heldWorks(project, slug).filter(r => !r.stopping);
    const going = (run && !run.stopping ? run : null) || held[0] || null;
    const doc = F.parseLine(this.readDoc(project, slug)), work = doc.steps.find(s => s.id === String(step));
    if (!work || !F.AGENT_LIKE(work) || F.isUnsent(work)) throw failure("NOT_FOUND", "That Run is not on this Task any more.", 404);
    const liveWork = this.liveAppWork(project, slug, doc.steps);
    const liveIds = new Set([...(this.live.get(key)?.values() || [])].map(entry => entry.stepId).filter(Boolean));
    if (liveWork?.step) liveIds.add(liveWork.step.id);
    const started = work.done || work.took || work.off || run?.stepId === work.id || held.some(r => r.stepId === work.id) || liveIds.has(work.id) || this.appOwner(project, slug, work.id) || this.store.exists(project, this.stepDetail(project, slug, work));
    if (started) throw failure("NOT_QUEUED", "This Run has started. Stop it instead.", 409);
    const asks = F.asksFor(doc.steps, { ...work, replaces:"" });
    const ids = new Set(asks.map(a => a.id));
    const cleanQueuedDraftBody = body => F.withoutHeld(body)
      .split("\n")
      .filter(line => line !== F.AUTO_ASK && line !== F.MANUAL_STEP_1)
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    let md = F.updateSteps(this.readDoc(project, slug), steps => {
      for (const s of steps) if (ids.has(s.id)) { s.via = F.NOT_SENT; s.body = cleanQueuedDraftBody(s.body); }
      const at = steps.findIndex(x => x.id === work.id);
      if (at >= 0) steps.splice(at, 1);
    });
    this.stepPresets.delete(`${key}:${work.id}`);
    this.workSettings?.delete?.(this.workSettingsKey(project, slug, work.id));
    if (this.queuedPrevChosen?.has(`${key}:${work.id}`)) {
      const prevChosen = this.queuedPrevChosen.get(`${key}:${work.id}`);
      this.queuedPrevChosen.delete(`${key}:${work.id}`);
      md = F.setFront(md, { "chosen agent":prevChosen || null });
    }
    // The line is the running agent's again, not the one it was handed to for the Work that left.
    const activeAgent = going?.agent || liveWork?.agent || "";
    const pickedPresetId = this.presetPicks.get(key);
    const pickedPreset = pickedPresetId ? this.presets?.get(pickedPresetId) : null;
    if (pickedPreset && ((activeAgent && pickedPreset.agent !== activeAgent) || (going?.setup && setupOf(pickedPreset) !== going.setup))) {
      this.presetPicks.delete(key);
    }
    if (activeAgent && doc.front.who !== `@${activeAgent}`) md = F.setFront(md, { who:`@${activeAgent}` });
    const left = F.parseLine(md);
    const hasFinishedWork = left.steps.some(s => F.AGENT_LIKE(s) && s.done && !s.off);
    if (!going && !this.live.get(key)?.size && !openSteps(left.steps).length && !hasFinishedWork) md = F.setFront(md, { status:"waiting", why:F.NOT_SENT });
    if (!going && this.live.get(key)?.size && !openSteps(left.steps).some(s => F.AGENT_LIKE(s) && !liveIds.has(s.id) && !this.appOwner(project, slug, s.id))) this.handBack.delete(key);
    this.writeDoc(project, slug, md);
    if (!going && !this.live.get(key)?.size && !openSteps(left.steps).length && hasFinishedWork) await this.settle(project, slug);
    this.markSeen(project, slug);
    this.sync(project);
    // An Ask's id follows its place: the given-back ones are the first Not sent Asks on the line now, as Send again's are.
    return { ok:true, steps:F.parseLine(this.readDoc(project, slug)).steps.filter(F.isUnsent).slice(0, asks.length).map(s => s.id) };
  }
  // Where a line stands with nothing running: work still to do waits for you or sits not-started, changes on its branch are finished, anything else is done. Nothing is merged or removed.
  async settle(project, slug) {
    if (this.ownerLost()) return;
    const key = this.key(project, slug);
    if (this.heldWorks(project, slug).length || this.orphansOf(project, slug).length || this.startsNow.has(key) || this.live.get(key)?.size) return;
    const beforeMd = this.readDoc(project, slug), doc = F.parseLine(beforeMd), beforeHash = F.hashText(beforeMd);
    const open = openSteps(doc.steps);
    const pendingQs = this.lineQuestionsState(project, slug, doc).allQuestions.filter(q => !q.ticked);
    if (pendingQs.length) { await this.setStatus(project, slug, "waiting", { why:doc.front.why || pendingQs[0].text || "Your answer", questions:pendingQs }); this.personalEnd(project, slug); return; }
    if (open.length) {
      if (!AGENT_STEPS.has(open[0].kind) || open[0].who === "you") { await this.setStatus(project, slug, "waiting", { why:`${open[0].label} is yours to do` }); return; }
      const started = this.store.exists(project, F.detailPath(slug, open[0].id));
      await this.setStatus(project, slug, started ? "stopped" : "not-started", { why:started ? (doc.front.why || "Stopped") : null });
      return;
    }
    if (doc.front["merge into"]) { await this.setStatus(project, slug, "ready", { why:`Not merged into ${doc.front["merge into"]} yet` }); return; }
    const g = this.lineGit(project, doc);
    const code = this.codePath(g), branch = doc.front.branch;
    const ahead = code && branch ? await Git.aheadCount(code, doc.front.base || this.trunkOf(g), branch).catch(() => 0) : 0;
    if (this.ownerLost() || this.heldWorks(project, slug).length || this.orphansOf(project, slug).length || this.startsNow.has(key) || this.live.get(key)?.size) return;
    if (F.hashText(this.readDoc(project, slug)) !== beforeHash) return;
    if (ahead) { await this.setStatus(project, slug, "ready", { why:null }); return; }
    await this.finish(project, slug);
  }
};
