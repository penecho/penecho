"use strict";
// Starting an agent on a Work.
const { StringDecoder, diagnosticDecoder } = require("../../agents/agent-process.js");
const { takeLines } = require("../../../packages/platform/line-split.js");
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const F = require("../../projects/format.js");
const CodeMapImpact = require("../../code-map/impact.js");
const L = require("../../projects/layout.js");
const { stageDshPatch } = require("../../agents/dsh-models.js");
const Knowledge = require("../../projects/knowledge.js");
const Repeat = require("../../schedules/repeat.js");
const Git = require("../../../packages/platform/git.js");
const { failure, clip, toolsFolder } = require("../../projects/store.js");
const { parseAppServer, parseAcpUpdate, flushAcpState, userLine, piRpcInit, isResult, backgroundOf } = require("../../agents/activity.js");
const ClaudeResults = require("../../agents/claude-results.js");
const { antigravityLiveTranscript, lastAntigravityStep } = require("../../agents/antigravity-sessions.js");
const { CodexServer, runTurn, steerTurn } = require("../../agents/codex-server.js");
const { AcpServer, runAcpTurn, steerAcpTurn } = require("../../agents/acp-server.js");
const Memory = require("../../projects/memory.js");
const ProjectDocs = require("../../projects/project-docs.js");
const { accessOf } = require("../../agents/agents.js");
const { prepareAgentEnv } = require("../../../packages/providers/agent-env.js");
const AgentHelp = require("../../projects/agent-help.js");
const DesktopLink = require("../../../packages/platform/desktop-link.js");
const NOTE_CARD = require("../../../packages/shared/note-card.js");
const TaskContext = require("../../orchestration/task-context.js");
const WorkflowRun = require("../../workflows/workflow-run.js");
const Autopilot = require("../../workflows/autopilot.js");
const Tokens = require("../../insights/token-evidence.js");
const { LOG_LIMIT, claudeStream, trackKeeperFrames } = require("./run-output.js");
const { SESSION_GONE } = require("./stop-notes.js");
const { AGENT_STEPS, ARCHIVED, challengesOf, offMainDoc, openSteps, setupOf } = require("./steps.js");
const { buildAsk, buildInstructions, canvasBlock, grillQuestionNote, projectGitRule, reviewedPermissionNote, wantsPageAsk, whatToDo } = require("./prompts.js");
const { BUILD_TOPICS, LINE_BEAT_MS, PROMPT_HEAD, shownPages } = require("./names.js");

module.exports = class Launch {
  // Whether a conversation is someone else's right now: open in its app, or carried on there. PenEcho never writes into one of those, because the app would not see it.
  // Claude says exactly which conversations a process holds. For the others, one PenEcho did not start, or one you went on with in the app, stays the app's.
  async heldElsewhere(agent, id) {
    if (!id) return false;
    const open = await this.agents.openNow?.(agent).catch(() => null);
    if (open) return open.has(id);
    const rec = this.conversations?.records?.[this.conversations.key(agent, id)];
    return Boolean(rec && (!rec.startedHere || rec.resumedElsewhere));
  }
  forgetSession(project, slug, name) {
    const entry = this.sessions[this.key(project, slug)];
    if (entry?.[name]) { delete entry[name]; this.saveSessions(project.id); }
  }
  stoppedWork(doc, step) {
    return step.done ? step.off === "stopped"
      : doc.status === "stopped" && !step.off && openSteps(doc.steps)[0] === step;
  }
  defaultStoppedWork(doc) {
    if (doc.status !== "stopped") return null;
    return openSteps(doc.steps)[0] || doc.steps.findLast(s => F.AGENT_LIKE(s) && this.stoppedWork(doc, s));
  }
  workSession(project, slug, step, info) {
    const agent = step.who;
    if (!info || !agent || agent === "you" || !AGENT_STEPS.has(step.kind) || step.from || F.isUnsent(step)) return null;
    const entries = this.sessions[this.key(project, slug)] || {};
    const belongs = (name, saved) => saved?.id && !saved.dropped && (!saved.from || saved.from === project.id)
      && (saved.agent ? saved.agent === agent : name === agent || name.startsWith(`${agent}:`) || name.startsWith(`${agent}#`))
      && (!saved.kind || (saved.kind === "review") === (step.kind === "review"))
      && (!saved.taskId || !info["task id"] || saved.taskId === info["task id"])
      && (!saved.workStartedAt || saved.workStartedAt === info["started at"]);
    const exact = entries[`:work:${step.id}`];
    if (exact) return belongs(exact.name, exact) ? exact : null;
    // Older data has either the lane's own key or a task entry that still names this Work.
    const matches = Object.entries(entries).filter(([name, saved]) => belongs(name, saved) && (
      saved.workId === step.id || (!saved.workId && name.endsWith(`#${step.id}`))
    ));
    if (!matches.length || new Set(matches.map(([, saved]) => saved.id)).size !== 1) return null;
    const [name, saved] = matches.find(([key]) => key === this.sessionKey({ ...step, taskId:info["task id"] }, agent) + `#${step.id}`)
      || matches.find(([key]) => key.includes(":")) || matches[0];
    return { ...saved, name };
  }
  async continueWork(project, slug, requested) {
    this.startRuntime();
    const doc = F.parseLine(this.readDoc(project, slug));
    const key = this.key(project, slug);
    if (this.closed || this.closing || this.ownerLost()) throw failure("CLOSING", "PenEcho is shutting down.", 503);
    if (ARCHIVED.has(doc.status)) throw failure("NOT_STOPPED", "Open this Task before continuing a stopped Run.", 409);
    if (this.isStoppingLine(project, slug) || this.startsNow.has(key) || this.orphansOf(project, slug).length) {
      throw failure("BUSY", "Wait for the Task's agents to finish stopping before continuing.", 409);
    }
    const step = requested ? doc.steps.find(s => s.id === String(requested)) : this.defaultStoppedWork(doc);
    if (!step) throw failure("NOT_STOPPED", "Choose a stopped Run to continue.", 409);
    if (!AGENT_STEPS.has(step.kind) || step.who === "you") throw failure("HUMAN_STEP", "This step cannot be run by an agent.", 409);
    const primary = doc.status === "stopped" && (this.defaultStoppedWork(doc) === step);
    const held = this.heldWorks(project, slug), appOwner = this.appOwner(project, slug, step.id);
    if (held.some(r => r.stepId === step.id) || appOwner || (primary && this.hasActiveOwner(project, slug))) {
      throw failure("BUSY", "This Run or its Task is still running. Wait for it to finish before continuing.", 409);
    }
    if (!this.stoppedWork(doc, step)) throw failure("NOT_STOPPED", "Only a stopped Run can be continued.", 409);
    const rel = F.detailPath(slug, step.id);
    const info = this.stepDetail(project, slug, step) === rel && this.store.exists(project, rel) ? this.detailOf(project, rel).front : null;
    const saved = this.workSession(project, slug, step, info);
    if (!saved) throw failure("NO_WORK_SESSION", "This Run has no saved session to continue on this computer.", 409);
    if (this.isSessionRunning(step.who, saved.id)) throw failure("SESSION_BUSY", "This session is already in use.", 409);
    if (this.leftRunning?.some(r => r.agent === step.who && r.sessionId === saved.id && (r.discoveryIncomplete || this.orphanPidsOf(r).length))) {
      throw failure("SESSION_BUSY", "An earlier agent process still holds this session.", 409);
    }
    if (saved.cwd && !fs.statSync(saved.cwd, { throwIfNoEntry:false })?.isDirectory()) {
      throw failure("CONTINUE_FAILED", "This session's original working folder is unavailable.", 409);
    }
    // Keep a separate lane when there is an unrelated open Work or another agent owns the Line.
    const lane = !primary && (openSteps(doc.steps).length > 0 || this.hasActiveOwner(project, slug));
    await this.launch(project, slug, step, doc, { lane, continuation:saved });
    return { ok:true, step:step.id };
  }
  // Reuse the selected task's session; independent tasks receive fresh sessions and bounded source context.
  // A new request on Autopilot is read before its Work starts, which can take a while: the call comes back as soon as the reading begins,
  // so the person's Send does not wait for it, and the Work carries on in the background (autopilot.js tells it with held.reading).
  async launch(project, slug, step, doc, options = {}) {
    if (options.continuation || options.resume || options.carried || options.lane) return this.launchNow(project, slug, step, doc, options);
    let reading = null;
    const readingStarted = new Promise(resolve => { reading = resolve; });
    const done = this.launchNow(project, slug, step, doc, { ...options, reading });
    done.catch(() => {});
    await Promise.race([done, readingStarted]);
  }
  shouldChooseWorkflowAtStart(project, slug, doc, step, { continuation = null, resume = false, carried = null, lane = false } = {}) {
    if (!this.workflows || continuation || resume || carried || lane) return false;
    if (!step || step.kind !== "work" || step.replaces || F.workflowOf(doc.steps, step)) return false;
    if (!WorkflowRun.isEnabledForLine(this, doc)) return false;
    if (doc.front["orchestrated by"] || doc.front["orchestrated by slug"]) return false;
    if (this.scheduledSteps?.has(`${this.key(project, slug)}:${step.id}`)) return false;
    if (this.stepCanvas(doc, step)) return false;
    const asks = F.asksFor(doc.steps, step);
    if (asks.some(a => a.challenge || a.workflow || a.canvas?.path)) return false;
    const person = String(asks.findLast(a => a.workflowPick)?.workflowPick || "").trim().toLowerCase();
    if (person) return false;
    const existingWf = WorkflowRun.stateOf(doc, { service:this, project, slug });
    if (existingWf && (existingWf.state === "running" || existingWf.state === "waiting" || existingWf.state === "paused")) return false;
    const detRel = this.stepDetail(project, slug, step);
    const detFront = detRel && this.store.exists(project, detRel) ? this.detailOf(project, detRel).front : null;
    if (detFront?.["workflow marker"] || detFront?.["workflow pick"] || detFront?.["workflow checked"] || detFront?.autopilot) return false;
    const choices = typeof this.workflows.listAll === "function"
      ? this.workflows.listAll().filter(r => r && r.enabled && r.valid && r.workflow && r.workflow.auto !== false)
      : (this.workflows.views?.() || []).filter(w => w && w.enabled !== false && w.valid !== false && w.auto !== false);
    return choices.length > 0;
  }
  async launchNow(project, slug, step, doc, { fresh = false, plain = false, carried = null, lane = false, resume = false, note = "", oauthRetry = null, notFoundRetry = null, beforeLaunch = null, continuation = null, reading = null, fastAck = false } = {}) {
    this.startRuntime();
    if (this.closed || this.closing) return;
    beforeLaunch?.();
    const key = this.key(project, slug), id = `${key}:${step.id}`;
    if (this.isStoppingLine(project, slug) || this.startingWorks.has(id) || this.finishing.has(id) || this.runs.get(key)?.stepId === step.id || this.lanes.get(key)?.has(step.id) || this.orphansOf(project, slug).length || (!continuation && this.haltedStart(project, slug, step))) {
      if (continuation) throw failure("BUSY", "This Run cannot start while it has another owner or is stopping.", 409);
      return;
    }
    const startChoosing = this.shouldChooseWorkflowAtStart(project, slug, doc, step, { continuation, resume, carried, lane });
    const held = { stepId:step.id, agent:step.who, lane, now:"Starting", started:Date.now(), reserved:true, detaching:false, place:{ project, slug }, ...(startChoosing ? { workflowChoosing:true } : {}), ...(reading ? { reading } : {}), ...(continuation ? { sessionId:continuation.id, exactResume:true } : {}) };
    this.startingWorks.set(id, held);
    let parentStoppedErr = null;
    let reopened = false;
    try {
      this.saveActive();
      if (fastAck && !continuation && !resume && !carried && !lane) {
        reading?.();
        // Resolving the acknowledgement alone cannot release HTTP while Auto is
        // synchronously rebuilding routing history. Yield after saving ownership,
        // then share the cooperative state build with any arriving Task page.
        if (!this.cloudOnly && F.asksFor(doc.steps, step).some(ask => ask.autoPick)) {
          await new Promise(resolve => setImmediate(resolve));
          const cancelled = () => this.ownerLost(held) || held.stopping || this.startingWorks.get(id) !== held;
          if (cancelled()) return;
          await this.cachedStateAsync(project).catch(() => {});
          if (cancelled()) return;
        }
      }
      if (continuation) {
        if (!this.agents.available().some(a => a.id === step.who && a.available && a.runs !== false)) {
          throw failure("CONTINUE_FAILED", "The agent that did this Run is unavailable on this computer.", 409);
        }
        if (this.agents.hasResumeSession?.(step.who, continuation.id) === false) {
          throw failure("NO_WORK_SESSION", "The agent could not find this Run's saved session.", 409);
        }
        const binding = this.conversations.records[this.conversations.key(step.who, continuation.id)];
        if ((binding?.slug && (binding.projectId !== project.id || binding.slug !== slug))
            || (binding && (binding.active || binding.turnOpen) && this.conversations.isActive(binding))
            || await this.heldElsewhere(step.who, continuation.id)) {
          throw failure("SESSION_BUSY", "This session is held by another app or Task.", 409);
        }
        if (await this.agents.creditsRefusal?.(step.who).catch(() => null)) {
          throw failure("CONTINUE_FAILED", "Out of credits. Add credits to continue this Run.", 409);
        }
        if (this.ownerLost(held) || held.stopping || this.startingWorks.get(id) !== held || this.isStoppingLine(project, slug)) {
          throw failure("BUSY", "This Run was stopped before it could continue.", 409);
        }
        const md = this.readDoc(project, slug), current = F.parseLine(md);
        const target = current.steps.find(s => s.id === step.id);
        if (!target || target.who !== step.who || target.kind !== step.kind || target.from || ARCHIVED.has(current.status) || !this.stoppedWork(current, target)) {
          throw failure("NOT_STOPPED", "This Run changed before it could continue.", 409);
        }
        const detail = this.stepDetail(project, slug, target);
        const info = detail === F.detailPath(slug, target.id) && this.store.exists(project, detail) ? this.detailOf(project, detail).front : null;
        if (this.workSession(project, slug, target, info)?.id !== continuation.id) {
          throw failure("NO_WORK_SESSION", "This Run's saved session changed before it could continue.", 409);
        }
        if (this.orphansOf(project, slug).length || this.startsNow.has(key) || this.live.get(key)?.get(`${step.who}:${continuation.id}`)
            || (!lane && (this.heldWorks(project, slug).some(r => r !== held) || this.live.get(key)?.size))) {
          throw failure("BUSY", "This Task started another Run before this session could continue.", 409);
        }
        let updated = F.updateSteps(md, steps => {
          const s = steps.find(x => x.id === step.id);
          s.done = false; s.off = "";
        });
        if (!lane) {
          this.noAutoDrain.delete(key);
          updated = F.setFront(updated, { status:"working", why:null, finished:null, "no auto drain":null });
        }
        this.writeDoc(project, slug, updated);
        reopened = true;
        // The stopped step of a workflow run: the run goes on with it, so its next steps follow this Work.
        doc = WorkflowRun.onStepContinued(this, project, slug, target.id) ? F.parseLine(this.readDoc(project, slug)) : F.parseLine(updated);
        step = doc.steps.find(s => s.id === target.id);
      }
      await this.launchWork(project, slug, step, doc, { fresh, plain, carried, lane, resume, note, oauthRetry, notFoundRetry, beforeLaunch, continuation, reservation:held });
      if (continuation && !held.run) throw failure("BUSY", "This Run stopped before its session could continue.", 409);
    }
    catch (error) {
      if (this.startingWorks.get(id) !== held && (!held.run || this.startingWorks.get(id) !== held.run)) {
        if (continuation) throw failure("BUSY", "This Run stopped before its session could continue.", 409);
        return;
      }
      if (error?.code === "PARENT_STOPPED") {
        parentStoppedErr = error;
        this.writeDoc(project, slug, F.setFront(F.updateSteps(this.readDoc(project, slug), steps => { const s = steps.find(x => x.id === step.id); if (s && !s.done) { s.done = true; s.off = "stopped"; } }), lane ? {} : { status:"stopped", why:"Stopped by you" }));
      } else {
        if (this.closed || this.closing || held.detaching || this.startingWorks.get(id)?.detaching) {
          if (continuation) throw failure("CLOSING", "PenEcho is shutting down.", 503);
          return;
        }
        if (!continuation || reopened) await this.failStart(project, slug, step, error.message, lane);
        // A continued workflow step that could not start leaves its run stopped again, as it was.
        if (continuation && reopened) WorkflowRun.onStepStopped(this, project, slug, step.id);
        if (continuation) throw error.status ? error : failure("CONTINUE_FAILED", error.message, 409);
      }
    }
    finally {
      if (this.startingWorks.get(id) === held || (held.run && this.startingWorks.get(id) === held.run)) {
        this.startingWorks.delete(id);
        if (!this.ownerLost(held)) {
          this.saveActive();
          this.sync(project, { changedLine:slug });
        }
      }
    }
    if (parentStoppedErr) throw parentStoppedErr;
    if (this.closed || this.closing || held.detaching) return;
    if (lane && !held.stopping && !this.lanes.get(key)?.has(step.id)) await this.next(project, slug);
  }
  async failStart(project, slug, step, reason, lane) {
    if (this.closed || this.closing) return;
    const held = this.startingWorks.get(`${this.key(project, slug)}:${step.id}`);
    if (held?.stopping || held?.detaching || this.haltedStart(project, slug, step)) return;
    this.activity.fail(project, slug, reason, step.id);
    await this.closeDetail(project, slug, step.id, { stopped:reason, why:"error" });
    if (this.closed || this.closing || held?.stopping || held?.detaching || this.haltedStart(project, slug, step)) return;
    if (lane) this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => { const s = steps.find(x => x.id === step.id); if (s) { s.done = true; s.off = "stopped"; } }));
    else await this.setStatus(project, slug, "stopped", { why:reason });
  }
  async launchWork(project, slug, step, doc, { fresh = false, plain = false, carried = null, lane = false, resume = false, note: retryNote = "", oauthRetry = null, notFoundRetry = null, beforeLaunch = null, continuation = null, reservation = null } = {}) {
    const key = this.key(project, slug);
    const cannotStart = async reason => {
      if (continuation) throw failure("CONTINUE_FAILED", reason, 409);
      await this.failStart(project, slug, step, reason, lane);
    };
    // On Autopilot a Work that cannot start on its model (not installed, out of credits, would not run) starts on the next one (autopilot.js).
    const startElsewhere = async reason => {
      if (continuation || resume || carried || lane) return false;
      const moved = Autopilot.moveBeforeStart(this, project, slug, step, doc, { reason });
      if (!moved) return false;
      if (moved.waiting) return true;
      if (reservation) reservation.agent = moved.preset.agent;
      await this.launchWork(project, slug, moved.step, moved.doc, { fresh, plain, carried, lane, resume, note:retryNote, oauthRetry, notFoundRetry, beforeLaunch, continuation, reservation });
      return true;
    };
    const replaced = () => reservation && this.startingWorks.get(`${key}:${step.id}`) !== reservation;
    // Human-owned steps must never be reassigned to an agent or dispatched.
    if (!AGENT_STEPS.has(step.kind) || step.who === "you") {
      if (!lane) await this.setStatus(project, slug, "waiting", { why:`${step.label} is yours to do` });
      return;
    }
    // A new request on Autopilot gets its agent first (agent-first rule, autopilot.js); that agent then checks the workflow catalog.
    if (!continuation && !resume && !carried && !lane) {
      const abort = new AbortController();
      const alive = () => !abort.signal.aborted && !replaced() && !this.ownerLost(reservation) && !reservation?.stopping;
      if (reservation) reservation.abortChoosing = () => abort.abort();
      const watch = reservation ? setInterval(() => { if (!alive()) abort.abort(); }, 50) : null;
      watch?.unref?.();
      let chose = null;
      try { chose = await Autopilot.choose(this, { project, slug, doc, step, held:reservation, signal:abort.signal, isAlive:alive }); }
      catch { chose = null; }
      finally { clearInterval(watch); if (reservation) delete reservation.abortChoosing; }
      if (chose?.aborted || replaced() || this.ownerLost(reservation) || reservation?.stopping) return;
      if (chose?.waiting) return;
      if (chose?.step) { step = chose.step; doc = chose.doc; if (reservation) reservation.agent = step.who; }
    }
    // A workflow picked by hand starts on the model the person set for its Step 1 (never for Canvas sidebar requests).
    const onCanvasStep = Boolean(this.stepCanvas(doc, step));
    if (!continuation && !resume && !carried && !onCanvasStep) step = WorkflowRun.pickedStep1(this, project, slug, doc, step);
    // Dedicated ultra-fast zero-tool Choose Workflow step: runs before git/codemap/work setup so workflow selection returns in ~1-3s.
    if (!continuation && !resume && !carried && !lane && !onCanvasStep) {
      const abort = new AbortController();
      const alive = () => !abort.signal.aborted && !replaced() && !this.ownerLost(reservation) && !reservation?.stopping;
      if (reservation) reservation.abortChoosing = () => abort.abort();
      const watch = reservation ? setInterval(() => { if (!alive()) abort.abort(); }, 50) : null;
      watch?.unref?.();
      let wfChose = null;
      try { wfChose = await WorkflowRun.runChooseWorkflowStep(this, { project, slug, doc, step, held:reservation, signal:abort.signal, isAlive:alive }); }
      catch { wfChose = null; }
      finally { clearInterval(watch); if (reservation) delete reservation.abortChoosing; }
      if (wfChose?.aborted || replaced() || this.ownerLost(reservation) || reservation?.stopping) return;
      if (wfChose?.waiting || wfChose?.fastPassed) return;
      if (wfChose?.step) { step = wfChose.step; doc = wfChose.doc; if (reservation) reservation.agent = step.who; }
    }
    // A Work alongside the line's own run starts a conversation of its own (PE-613), unless resuming its own lane or continuing a specific prior Work.

    const agent = step.who && step.who !== "you" ? step.who : doc.front.who?.replace(/^@/, "") || this.chooseAgent(project, step.kind);
    const g = this.lineGit(project, doc);
    const code = this.codePath(g), external = Boolean(doc.front.source);
    let branch = doc.front.branch, base = doc.front.base || this.trunkOf(g);
    if (!agent || !this.agents.available().some(a => a.id === agent && a.available)) {
      const missing = agent ? `${agent} is not installed on this computer. Hand this to another agent, or copy the prompt into one you run yourself.` : "No agent is installed on this computer. Copy the prompt into one you run yourself.";
      if (!await startElsewhere(missing)) await cannotStart(missing);
      return;
    }
    // The box said New branch: the branch is made now, as the work starts.
    const from = doc.front["new branch from"];
    if (!continuation && !branch && from && code && !external) {
      if (!await Git.isRepo(code) || !await Git.hasCommits(code)) {
        await cannotStart("This folder isn't tracked with Git yet. Click Track changes on Home to use branches, or run without a new branch.");
        return;
      }
      branch = await this.freeBranchName(code, slug); base = from;
      if (replaced() || this.ownerLost(reservation) || reservation?.stopping) return;
      this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { branch, base, "new branch from":null, area:"Code" }));
      this.branchCache.delete(this.gitId(g));
    }
    // A line begun in your folder keeps the branch it began on: once the folder is on another one, it works in that branch's own folder (PE-520).
    if (!continuation && !branch && !from && code && this.hasBranches(g)) {
      const began = this.lineBranch(g, doc);
      if (began && began !== await Git.currentBranch(code)) {
        branch = began; base = this.trunkOf(g);
        // Opened first, so a conversation carrying on in your folder is told where the branch is.
        const made = await this.checkoutOf(g, branch, base, this.checkoutFolder(g, branch));
        if (replaced() || this.ownerLost(reservation) || reservation?.stopping) return;
      if (!made.ok) { await cannotStart(`PenEcho could not open a folder for ${branch}. ${made.error}`); return; }
      }
    }
    // No branch of its own: it works in your folder, on the branch that is checked out there.
    const inPlace = !branch && !external && Boolean(code) && !offMainDoc(doc);
    // Resolve before prepareTask creates this Work's placeholder detail: it has not run yet.
    if (replaced() || this.ownerLost(reservation) || reservation?.stopping) return;
    const settingsKey = this.workSettingsKey(project, slug, step.id);
    if (continuation && !this.workSettings.has(settingsKey)) this.pinSettings(project, slug, { ...step, who:agent }, step);
    const presetForTask = this.presetFor(project,slug,agent,step.id);
    if (!this.workSettings.has(settingsKey)) this.pinSettings(project, slug, { ...step, who:agent }, null, presetForTask);
    const detailPath = F.detailPath(slug, step.id);
    const seededFront = !continuation && this.store.exists(project, detailPath) ? F.splitFront(this.store.readText(project, detailPath).text).front : null;
    const seededWorkflowPick = (onCanvasStep || seededFront?.["workflow continuation"]) ? "" : String(seededFront?.["workflow pick"] || "").trim().toLowerCase();
    // A Work Autopilot or Choose Workflow started on a workflow PenEcho chose carries on the Line's conversation like any other.
    if (seededWorkflowPick && seededWorkflowPick !== "none" && !continuation && !seededFront?.autopilot && !seededFront?.["workflow chooser"]) fresh = true;
    const continuedEvidence = continuation ? this.tokensOfDetail(project, detailPath) : null;
    const continuedFront = continuation ? this.detailOf(project, detailPath).front : null;
    const { task, previous, sameWorkRecovery } = continuation ? {
      task:{ id:continuedFront["task id"] || continuedEvidence?.taskId || continuation.taskId || `legacy-${TaskContext.hash(`${slug}/${step.id}`).slice(0, 20)}`,
        mode:continuedFront["task mode"] || continuedEvidence?.taskMode || "continue", from:continuedFront["task continued from"], why:continuedFront["task why"] },
      previous:null, sameWorkRecovery:true,
    } : this.prepareTask(project,slug,step,doc,agent);
    if (continuation) step.taskId = task.id;
    // Separate the step's own saved lane session from today's execution slot: if this Work previously ran in a parallel lane
    // and is now retried in the primary slot (`lane: false`), keep resuming its saved per-step lane session.
    // Also when continuing a warm previous Work (`task.mode === "continue"`), resolve its parallel lane session key too.
    const priorUntaggedQIds = new Set(doc.questions.filter(q => !q.workId && q.inlineWorkId !== step.id).map(q => q.id));
    if (lane && !resume && !step.continuedFromWork) fresh = true;
    const baseSessionKey = this.sessionKey(step, agent);
    const stepSessionKey = `${baseSessionKey}#${step.id}`;
    const lineSessions = this.sessions[key] || {};
    const findStepSessionKey = (kind, sid, taskId = "") => {
      if (!sid) return "";
      const exactKey = `${this.sessionKey({ kind, taskId }, agent)}#${sid}`;
      if (lineSessions[exactKey]?.id) return exactKey;
      const suffix = `#${sid}`, isReview = kind === "review";
      return Object.keys(lineSessions).find(k =>
        k.endsWith(suffix)
        && (k === `${agent}${suffix}` || k.startsWith(`${agent}:`))
        && lineSessions[k]?.id
        && (!lineSessions[k].kind || (lineSessions[k].kind === "review") === isReview)
      ) || "";
    };
    const matchedStepKey = findStepSessionKey(step.kind, step.id, step.taskId);
    const previousStepKey = !matchedStepKey && task.mode === "continue" && previous
      ? findStepSessionKey(previous.kind || step.kind, previous.id, task.id) || Object.keys(lineSessions).find(key => {
        const rec = lineSessions[key];
        return (key === agent || key.startsWith(`${agent}:`)) && rec?.id && rec.workId === previous.id && (rec.kind === "review" || key === `${agent}:review`) === (step.kind === "review");
      }) : "";
    const name = continuation?.name || matchedStepKey || (lane ? stepSessionKey : baseSessionKey);
    const config = TaskContext.hash(JSON.stringify([agent,(!presetForTask?.runnerDefaults && presetForTask?.model) || "",(!presetForTask?.runnerDefaults && presetForTask?.effort) || "",step.kind === "review" ? "review" : "work",...(presetForTask?.access ? [presetForTask.access] : [])]));
    const candidate = lineSessions[matchedStepKey || previousStepKey || (lane ? stepSessionKey : baseSessionKey)];
    const saved = !step.continuedFromWork || matchedStepKey || previousStepKey || candidate?.workId === previous?.id || candidate?.workId === step.id ? candidate : null;
    // Version 1 froze a blanket Git ban in code sessions and orchestrator briefs. Keep unrelated conversations warm.
    const staleGitRule = session => session?.policyVersion === 1 && (branch || inPlace || external || session.orchBrief);
    const compatible = saved?.policyVersion === TaskContext.VERSION || (saved?.policyVersion === 1 && !staleGitRule(saved));
    let known = fresh || (task.mode === "new" && !sameWorkRecovery && !matchedStepKey) || !compatible || !this.sameSetup(project, slug, doc, step, agent, presetForTask, saved, config) ? null : saved;
    const legacy = saved || this.sessions[key]?.[step.kind === "review" ? `${agent}:review` : agent];
    if (!fresh && !known && sameWorkRecovery && legacy?.id && !legacy.dropped && !staleGitRule(legacy) && (!legacy.workId || legacy.workId === step.id || legacy.workId === previous?.id) && (!legacy.config || this.sameSetup(project, slug, doc, step, agent, presetForTask, legacy, config))) known = legacy;
    // A conversation the line had in the project it moved from was told that project's folders. The next work starts a new one here, which reads the files.
    if (known?.from && known.from !== project.id) known = null;
    if (continuation) known = continuation;
    else if (known && (await this.heldElsewhere(agent, known.id) || this.localRunEntries().some(([, r]) => r.exactResume && r.agent === agent && r.sessionId === known.id))) known = null;
    let workdir = project.docsPath;
    // A conversation carries on in its own folder. Otherwise work gets a checkout of its own.
    // A line from another app that has since moved to a branch works there too.
    const ownBranch = branch && !(external && branch === base);
    const branchHome = ownBranch && code ? await Git.worktreeOf(code,branch) : "";
    const location = known || this.sessions[key]?.[agent];
    if (continuation && known.cwd && !fs.existsSync(known.cwd)) throw failure("CONTINUE_FAILED", "This session's original working folder is unavailable.", 409);
    if (known?.cwd && fs.existsSync(known.cwd)) workdir = known.cwd;
    else if (branchHome && fs.existsSync(branchHome)) workdir = branchHome;
    else if (location?.cwd && (!location.from || location.from === project.id) && fs.existsSync(location.cwd)) workdir = location.cwd;
    else if ((external && !ownBranch) || inPlace) workdir = code || project.docsPath;
    else if (branch) {
      if (!code) { await cannotStart("This project has no code folder any more."); return; }
      const made = await this.checkoutOf(g, branch, base, this.worktreeFor(project, slug));
      if (replaced() || this.ownerLost(reservation) || reservation?.stopping) return;
      if (!made.ok) { await cannotStart(made.error); return; }
      workdir = made.worktree;
    }
    // A program started in a folder that is not there fails as "spawn <program> ENOENT", which blames the agent.
    if (!fs.existsSync(workdir)) { await cannotStart(`The folder this work runs in is gone: ${workdir}. Point the project at a code folder that exists, or recreate that folder.`); return; }
    // The same conversation carrying on after a restart or OAuth retry already has your words.
    // A replacement Work with its own direct Ask(s) (e.g. a reply to its question) sends only those new Ask(s)
    // instead of re-issuing the source Work's original Ask into a resumed or fresh continuation.
    const directAsks = step.replaces ? F.asksFor(doc.steps, { ...step, replaces:"" }) : [];
    const answers = continuation || known && !step.continuedFromWork && (resume || this.carryCounts.has(key)) ? [] : (directAsks.length ? directAsks : F.asksFor(doc.steps, step)), tellOf = answers.slice(1);
    const attached = answers.flatMap(a => this.askFilePaths(project, a));
    const pptxNote = await this.preparePptxAttachments(project, attached);
    // A conversation carrying on in its own folder hears where the line's branch is, if that is somewhere else.
    const branchFolder = ownBranch && code ? await Git.worktreeOf(code, branch) : "", real = dir => { try { return fs.realpathSync(dir); } catch { return dir; } };
    const elsewhere = branchFolder && real(branchFolder) !== real(workdir) ? branchFolder : "";
    const note = [retryNote, continuation ? "" : this.notes.get(key), pptxNote, elsewhere ? `This line's work is on branch ${branch}, checked out in ${elsewhere}. Work and commit there, not in your current directory.` : ""].filter(Boolean).join("\n\n");
    if (replaced() || this.ownerLost(reservation) || reservation?.stopping) return;
    if (!continuation) this.notes.delete(key);
    const canvas = await this.runCanvas(project, slug, this.stepCanvas(doc, step));
    const gitDir = branch || ((external || inPlace) && code) ? await Git.commonDir(workdir) : "";
    const merging = Boolean(doc.front["merge into"]);
    const mergeDir = merging && code && doc.front["merge into"] ? (await this.mergeFolder(g, doc.front["merge into"])).dir : "";
    const extraFolders = [...(mergeDir ? [mergeDir] : []), ...(elsewhere ? [elsewhere] : [])];
    const presetAccess = this.presets?.handOver(presetForTask)?.access || "";
    // A run its schedule started has nobody watching: never Full access where the agent has a narrower choice (Repeat.unwatchedAccess).
    const scheduled = this.scheduledSteps.has(`${key}:${step.id}`);
    const effectiveAccess = scheduled ? Repeat.unwatchedAccess(agent, presetAccess || accessOf(agent).normal || "") : presetAccess || accessOf(agent).normal || "";
    const spendCap = Repeat.money(doc.front["spend cap"]) || 0;
    const ctx = {
      compact:true, cloudOnly:Boolean(this.cloudOnly), canvas, onCanvas:Boolean(canvas), project:project.name, quickLines:Boolean(project.quickLines), docs:project.docsPath, code:Boolean(branch) || ((external || inPlace) && Boolean(code)), git:Boolean(gitDir), workdir, slug, branch:elsewhere || (external && !branchFolder) ? null : branch, base, topicPath:this.store.place(project, L.linePath(slug)), detailPath:this.store.place(project, F.detailPath(slug, step.id)), linesFolder:this.store.full(project, L.LINES), memory:project.projectMemory !== false, knowledge:canvas || doc.front.job === BUILD_TOPICS || project.quickLines ? "" : !Knowledge.topicsOn(project) ? Knowledge.TOPICS_OFF : this.store.layoutOf(project) === 2 ? Knowledge.knowledgeNote(project.docsPath, slug) : "", words:answers[0]?.text || `Carry on with ${step.label} for this task.`,
      prompt:project.quickLines ? "" : (project.prompt || ""),
      files:attached, said:tellOf.map(a => this.askSaid(project, doc, a)).filter(Boolean), note, moved:Boolean(known) && (known.kind || "work") !== step.kind, continuing:doc.steps.some(s => s.done && F.AGENT_LIKE(s)),
      merging, askTitle:F.wantsTitle(doc), sub:this.orchestrator?.assignedBy?.(project, slug, step.id) || null, agent, access:effectiveAccess, extraFolders,
      // A schedule's run uses PenEcho's browser only when its schedule allows it.
      embeddedBrowser:!this.cloudOnly && Boolean(DesktopLink.active()) && !(scheduled && doc.front.schedule && this.schedules?.get(String(doc.front.schedule))?.browser === false),
      attachedBrowser:!this.cloudOnly && DesktopLink.active() ? String(doc.front["attached browser"] || "").trim() : "",
    };
    // Project docs (PE-1619): their folder and names in one line, and the docs the person pinned, whole, in the stable instructions.
    if (!canvas && !project.quickLines && project.docsPath) {
      try {
        const pinned = ProjectDocs.promptDocs(project.docsPath);
        const docAsk = answers.map(a => a?.text || "").join(" ").trim();
        const relevantDocs = this.playbooks ? this.playbooks.getRules().relevantDocs !== false : true;
        ctx.docsLine = ProjectDocs.docsLine(project.docsPath, undefined, undefined, { ask:docAsk, relevantDocs });
        ctx.pinnedDocs = ProjectDocs.promptBlock(project.docsPath, pinned);
        ctx.promptDocList = [...pinned.docs, ...pinned.named].map(d => d.path);
      } catch { /* A folder that cannot be read sends no docs line. */ }
    }
    // A merge you asked for happens where the target branch is checked out, so the agent may write there too.
    // So may the folder of programs every project shares, which a sandboxed agent could otherwise only fill inside the docs folder.
    const tools = toolsFolder(), shared = (() => { try { fs.mkdirSync(tools, { recursive:true }); return [tools]; } catch { return []; } })();
    const pptxCache = this.pptxCacheDir();
    const unpackedAccess = pptxCache && fs.existsSync(pptxCache) ? [pptxCache] : [];
    const also = [...extraFolders, ...shared, ...unpackedAccess];
    // Keep hidden project guidance stable. Put changing Work paths and naming rules in the actual message,
    // because resumed agents can retain their original system/developer instructions.
    if (!this.cloudOnly && project?.docsPath && fs.existsSync(project.docsPath)) {
      try { AgentHelp.install(path.join(project.docsPath, Memory.TOOL_DIR), { embeddedBrowser:ctx.embeddedBrowser }); } catch { /* A folder it cannot write to is left alone. */ }
    }
    const instructions = buildInstructions(ctx, step);
    // Out of credits is a state, not a failure: the Ask goes back to Not sent and says why.
    const refusal = continuation ? null : await this.agents.creditsRefusal?.(agent).catch(() => null);
    // The levels each of its models takes, where only the agent's own list says them, read before its command is made (agents.js, refusal).
    await this.agents.listLevels?.(agent).catch(() => null);
    await this.agents.whenUpdated?.(agent);
    if (replaced() || this.closed || this.closing || this.startingWorks.get(`${key}:${step.id}`)?.detaching) return;
    if (reservation?.stopping || this.haltedStart(project, slug, step)) { await this.endHalted(project, slug, step); return; }
    if (refusal) {
      if (await startElsewhere("out of credits")) return;
      await this.holdAsks(project, slug, step, { reason:"credits", balance:refusal.details?.balance, required:refusal.details?.required, agent }, refusal); return;
    }
    // A project kept in Cloud: the line is taken there too, so penecho.ai and your other computers see it working. Never waited for: busy
    // elsewhere, or Cloud slow or away, it runs here all the same, and the two sides are merged afterwards (PE-583). See takeLine.
    const waiting = this.pendingLease.get(key);
    this.pendingLease.delete(key);
    const lease = waiting?.id ? waiting : null;
    if (replaced() || this.closed || this.closing || this.startingWorks.get(`${key}:${step.id}`)?.detaching) { if (lease) this.releaseLine(project, { lease }, { quiet:true }); return; }
    if (this.startingWorks.get(`${key}:${step.id}`)?.stopping || this.haltedStart(project, slug, step)) { if (lease) this.releaseLine(project, { lease }, { quiet:true }); await this.endHalted(project, slug, step); return; }
    const preset = presetForTask;
    // A Work whose Ask was sent to the Orchestrator on a regular Line is told and given what an Orchestrator Line's Work is.
    // A Challenger's own Work is never an Orchestrator's: it looks, and hands nothing on.
    const challenged = challengesOf(doc).get(step.id) || null, challengerRun = challenged?.role === "brief";
    const wfAsk = onCanvasStep ? null : F.workflowOf(doc.steps, step);
    const wfRunNow = !onCanvasStep && this.workflows ? WorkflowRun.stateOf(doc, { service:this, project, slug }) : null;
    const wfStepIdNow = wfAsk?.step || seededFront?.["workflow step"] || "";
    let wfStepDef = wfRunNow?.workflow?.steps?.find(s => s.id === wfStepIdNow) || null;
    if (!wfStepDef && !onCanvasStep && this.workflows) {
      const pickedIdNow = String(seededWorkflowPick || F.asksFor(doc.steps, step).findLast(a => a.workflowPick)?.workflowPick || "").trim().toLowerCase();
      if (pickedIdNow && pickedIdNow !== "none") {
        const recNow = this.workflows.get(pickedIdNow);
        if (recNow?.valid && recNow.workflow?.steps?.[0]) wfStepDef = recNow.workflow.steps[0];
      }
    }
    const wfCheckingRun = Boolean(wfStepDef?.isChecking && wfStepDef?.type !== "auto");
    const wfNonAutoStep = Boolean(wfStepDef && wfStepDef.type !== "auto");
    // Isolate $PENECHO_ORCH_HELPER strictly to type: "auto" workflow steps (and plain non-workflow Autopilot Tasks).
    const orchDoc = (challengerRun || wfCheckingRun || wfNonAutoStep)
      ? { ...doc, front:{ ...doc.front, orchestrator:"", [F.ORCH_WORKS]:"" } }
      : !F.isAutopilotLine(doc.front) && F.asksFor(doc.steps, step.replaces ? { ...step, replaces:"" } : step).some(a => a.orchestrate)
        ? { ...doc, front:{ ...doc.front, orchestrator:"yes" } }
        : doc;
    // An orchestrator reaches PenEcho's functions over this computer's network, so its sandbox lets it.
    const network = Boolean(this.orchestrator?.env(project, slug, orchDoc));
    const conversationId = `${project.id}/${slug}`;
    let command;
    try {
      command = this.agents.command(agent, { workdir, docs:project.docsPath, gitDir, also, resume:known?.id || null, exactResume:Boolean(continuation), plain, instructions, name:(doc.title || clip(doc.words || "", 80)).trim(), network, runtimeDirectory:this.directory, ...(this.presets ? this.presets.handOver(preset) : preset && !preset.auto ? { model:preset.model, effort:preset.effort } : null), ...(scheduled ? { access:effectiveAccess } : null), ...(spendCap ? { budget:spendCap } : null) });
    } catch (error) {
      if (lease) this.releaseLine(project, { lease }, { quiet:true });
      throw error;
    }
    // Kimi counts as here with only its desktop app, which cannot be started in the background.
    if (!command) {
      if (lease) this.releaseLine(project, { lease }, { quiet:true });
      const name = this.agents.nameOf?.(agent) || agent, why = this.agents.launch?.(agent) ? `${agent} could not be started.` : `Only ${name}'s app is on this computer, and PenEcho cannot run it in the background. Paste this into ${name} instead.`;
      if (!await startElsewhere(why)) await cannotStart(why);
      return;
    }
    const runs = path.join(this.directory, "runs", project.id);
    fs.mkdirSync(runs, { recursive:true });
    const log = path.join(runs, `${slug.replace(/[^\p{L}\p{N}-]/gu, "_")}.log`);
    fs.appendFileSync(log, `\n--- ${F.nowLabel()} ${step.label} (${agent})\n`);
    // The caller started the Line. A sibling may have failed while this Work was preparing; keep that stopped status.
    // The Line stays its own agent's while a Challenger or Workflow reviewer with another agent looks.
    let md = (continuation && lane) || challengerRun || wfCheckingRun ? this.readDoc(project, slug) : F.setFront(this.readDoc(project, slug), { who:`@${agent}` });
    md = F.updateSteps(md, steps => { const s = steps.find(x => x.id === step.id); if (s) s.who = agent; });
    this.writeDoc(project, slug, md);
    if (!challengerRun && !wfCheckingRun) try { this.orchestrator?.workStarted?.(project, slug, step, { continuation:Boolean(continuation), sameWorkRecovery, lane }); } catch {}
    const detailMeta = this.startDetail(project, slug, step, agent, doc, preset, command.dshSelection);
    this.watchAsks(project, slug);
    if (scheduled) this.markDetail(project, slug, step.id, { "started by":"schedule", access:effectiveAccess || null });
    let head = gitDir ? continuedFront?.from || await Git.headOf(workdir) : "", runMapVersion;
    if (project.codePaths?.length && !this.studyOf(project, slug)) {
      runMapVersion = await CodeMapImpact.start(this, project, slug, step.id, { workdir, from:head, obsolete:() => replaced() || this.ownerLost(reservation) || reservation?.stopping }).catch(() => {});
    }
    if (!continuation && !this.cloudOnly && this.states.get(project.id)?.topics?.length >= 20) await this.cachedStateAsync(project).catch(() => {}); // Step 1's agents are picked from it below: for more than a few Tasks, made in short turns here, not in one there.
    if (replaced() || this.ownerLost(reservation) || reservation?.stopping) {
      this.endModelRun({ agent, proxyRun:command.proxyRun });
      if (lease) this.releaseLine(project, { lease });
      return;
    }
    // A page drawn before, which would go on showing how things were (a changed app beside its old prototype).
    ctx.shown = canvas ? [] : shownPages(project.docsPath, slug);
    const isWfV2Step = Boolean(!continuation && wfAsk && wfRunNow?.workflow?.format >= 2);
    const history = known ? null : TaskContext.historicalPacket({ slug,doc,step,task,topicText:this.readDoc(project,slug),previous,detailOf:work=>this.stepDetail(project,slug,work),readDetail:rel=>this.store.exists(project,rel) ? this.store.readText(project,rel).text : "",readActivity:work=>this.activity?.load(project,slug)?.rows?.filter(row=>row.step===work.id)||[],skipStandardHistory:isWfV2Step });
    if (continuation) {
      ctx.words = "Continue where you stopped in this session. Keep all previous work and finish the remaining task.";
      ctx.askTitle = false;
    }
    const askBody = buildAsk(ctx);
    const request = !command.ownInstructions && !known ? `<request>\n${askBody}\n</request>` : askBody;
    const make = [...answers].reverse().find(a => a.make)?.make || null;
    const askClassified = this.askIntent ? this.askIntent.classify(askBody, { make, files:attached, semantic:false }) : null;
    const askResolvedKind = this.askIntent ? this.askIntent.kind(askBody, { make, files:attached }).kind : "";
    const makeSays = make ? F.makeSay(
      make,
      path.join(project.docsPath, "files", slug),
      path.join(project.docsPath, ".penecho", "ppt-slides.md"),
      make.kind === "card" ? NOTE_CARD.NOTE_CONTRACT : "",
      path.join(project.docsPath, ".penecho", "design-prototype.md"),
      path.join(project.docsPath, ".penecho", "ui-templates.md"),
      {
        canvasDir:canvas ? os.tmpdir() : undefined,
        docsDir:path.join(project.docsPath, ProjectDocs.FOLDER),
        askText:askBody,
        suggestTemplates:this.playbooks ? this.playbooks.getRules().suggestTemplates !== false : true,
        semanticEncoder:this.semanticEncoder,
        scope:askClassified?.scope || "",
        uiTemplates:this.uiTemplates,
        slideTemplates:this.slideTemplates,
      },
    ) : "";
    // A challenge (challengers.js): the Challenger hears its brief and where the work is; the Work after it hears what was found.
    const challengeSays = answers.some(a => a.challenge) && challenged ? this.challengeSays(project, slug, doc, step, challenged) : "";
    // Skills (skills.js): every always-on one, and those the Ask it answers picked. Not for a Challenger's own Work or a review's.
    // A conversation that already got the same text is not told it again; a changed or newly picked Skill is.
    const isAutopilot = Boolean(F.isAutopilotLine(doc.front) || answers.some(a => a.orchestrate));
    const skillWork = challengerRun || wfCheckingRun || step.kind === "orch-review" ? { text:"", sent:null }
      : this.skillSays({ answers:continuation ? F.asksFor(doc.steps, step) : answers, known, scheduled, autopilot:isAutopilot });
    const skillSays = skillWork.text;
    // Workflows (workflows.js & workflow-run.js): the list on a person's Ask, or the step prompt on a workflow step.
    // Canvas sidebar requests never search for a workflow, but honor one the user manually picked.
    // Step 1 of a workflow the person gave to another model is started there, so this agent only chooses. An Autopilot coordinator keeps Step 1.
    const isCanvasRequest = Boolean(canvas || onCanvasStep);
    // A workflow PenEcho picked (Autopilot, handover, or retried Step 1) is soft: Step 1 may still back out with workflow="none". One the person picked stays locked.
    const penechoPick = Boolean(seededWorkflowPick && seededWorkflowPick !== "none" && seededFront?.["workflow manual"] !== "yes" && !answers.some(a => a.workflowPick));
    const manualCanvasWorkflow = isCanvasRequest && Boolean(
      (seededWorkflowPick && seededWorkflowPick !== "none" && seededFront?.["workflow manual"] === "yes")
      || [...answers].reverse().find(a => a.workflowPick && a.workflowPick !== "none")
      || (wfAsk && WorkflowRun.isManualCanvasWorkflowRun(this, project, slug, doc, wfAsk.run))
    );
    const skipCanvasWorkflow = isCanvasRequest && !manualCanvasWorkflow;
    if (!skipCanvasWorkflow && !continuation && !wfAsk) {
      doc = WorkflowRun.settleSuperseded(this, project, slug, doc);
    }
    const manualStep1 = answers.some(a => a.manualStep1) && !seededFront?.autopilot && (!seededFront?.["agent selection"] || seededFront["agent selection"] === "manual");
    const wfHandovers = manualStep1 || isCanvasRequest || continuation || wfAsk || !this.workflows ? new Map() : WorkflowRun.step1Handovers(this, { agent, preset:presetForTask }, { project });
    const workflowListWork = skipCanvasWorkflow || continuation ? { text:"", sent:null }
      : this.workflowSays(project, doc, answers, known, skillWork.sent, { slug, onCanvas:isCanvasRequest, handovers:wfHandovers, scheduled, challengerRun:Boolean(challenged) || answers.some(a => a.challenge), stepKind:step.kind, workflowStep:wfAsk, workflowPick:seededWorkflowPick, pickedBy:penechoPick ? "PenEcho" : "the person", isCoordinator:isAutopilot || manualStep1 });
    let workflowSays = workflowListWork.text;
    if (workflowSays && manualStep1 && !wfAsk && seededFront?.autopilot !== "chosen") {
      workflowSays += "\nCarry out the chosen workflow's Step 1 in this Work. Keep responsibility for Step 1 even when you delegate parts of it.";
    }
    if (workflowListWork.sent) skillWork.sent = workflowListWork.sent;
    const wfHanded = workflowListWork.listed ? WorkflowRun.handoverFront(wfHandovers) : "";
    if (!continuation && (wfHanded || seededFront?.[WorkflowRun.HANDOVER_KEY])) this.markDetail(project, slug, step.id, { [WorkflowRun.HANDOVER_KEY]:wfHanded || null });
    const workflowStepSays = !skipCanvasWorkflow && !continuation && wfAsk ? WorkflowRun.stepPrompt(this, project, slug, doc, step, { resumedSession:Boolean(known) }) : "";
    // The Personal agent (personal.js): the person's preferences for this project, told once per conversation (kept with the Skills' hashes).
    const personalWork = challengerRun || step.kind === "orch-review" ? null : this.personalSays(project, doc, known, skillWork.sent, { ask:askBody, kind:askResolvedKind });
    const personalSays = personalWork?.text || "";
    if (personalWork?.sent) skillWork.sent = personalWork.sent;
    // A workflow talk (workflow-talk.js): the interview's instructions go with every Work of that Line, and with no other.
    const talkSays = challengerRun || wfCheckingRun || step.kind === "orch-review" ? "" : this.workflowTalkSays(doc, { resumed:Boolean(known) });
    // An orchestrator line's agent is told how to use PenEcho's functions (orchestrator.js, PE-613).
    // Resumed conversations keep their earlier brief unless upgrading from the 2-line Light brief to the full brief (PE-1097).
    const orchOpts = { agent, preset:detailMeta?.preset || null, stepId:step.id, model:detailMeta?.model || "", effort:detailMeta?.effort || "", askText:askBody, make, hasCanvas:Boolean(canvas), hasAttachments:attached.length > 0, resumedBrief:known ? (known.orchBrief || "full") : "" };
    const orchestrating = continuation ? "" : this.orchestrator?.brief(project, slug, orchDoc, { ...orchOpts, hasGitRule:Boolean(projectGitRule(ctx)) }) || "";
    const orchBriefMode = continuation ? "" : (this.orchestrator?.briefMode?.(orchDoc, orchOpts) || "");
    const orchBriefTier = continuation ? (known?.orchBrief || "") : (this.orchestrator?.briefTag?.(orchBriefMode) || orchBriefMode);
    // Include Grill in the current-run message so resumed agents get it even if they keep their original instructions.
    const questionSays = grillQuestionNote(ctx);
    // Study Task: the first main Work of a new Task chooses its page. This Work and launch hold the choice before the agent starts, so a
    // parallel Work, a late result or the person's own pick meanwhile never lets an agent's tag overwrite it (claimPage, setPageType).
    const launchNow = randomUUID();
    const pageClaim = wantsPageAsk({ doc, step, continuation:Boolean(continuation), challengerRun:challengerRun || answers.some(a => a.challenge), wfCheckingRun, sub:ctx.sub, scheduled }) ? this.claimPage(project, slug, step, launchNow) : null;
    ctx.askPage = Boolean(pageClaim);
    // A Study Task's Work hears the Study lines; Hints first as it is now is kept on the Work, so a later switch never changes how its answer shows.
    ctx.study = challengerRun || wfCheckingRun || step.kind === "review" || step.kind === "orch-review" ? null : this.studyOf(project, slug);
    if (ctx.study?.hints) this.markDetail(project, slug, step.id, { hints:"first" });
    const mapHints = runMapVersion && !this.studyOf(project, slug) ? CodeMapImpact.targetPrompt(project, doc.front, runMapVersion) : "";
    const prompt = continuation
      ? [request, mapHints, `Continue ${step.label} in ${ctx.topicPath}.`, ctx.canvas ? `The Canvas attached to this task is at ${ctx.canvas.file}.` : "", questionSays, skillSays, personalSays, talkSays, reviewedPermissionNote(ctx), ctx.note].filter(Boolean).join("\n\n")
      : [request,TaskContext.runEnvelope(ctx,step,task,history?.text),mapHints,ctx.canvas ? canvasBlock(ctx) : "",(challengerRun || wfCheckingRun) ? reviewedPermissionNote(ctx) : whatToDo(step,ctx),questionSays,scheduled ? Repeat.unwatchedNote({ files:path.join(project.docsPath, "files", slug), embeddedBrowser:ctx.embeddedBrowser, tasksRule:F.TASKS_RULE || "" }) : "",scheduled ? this.scheduleNotes.get(`${key}:${step.id}`) || "" : "",orchestrating,makeSays,skillSays,workflowSays,workflowStepSays,personalSays,talkSays,challengeSays,ctx.note || "",ctx.study ? F.studySay({ slug, hints:ctx.study.hints }) : "",F.metaAsk({ title:ctx.askTitle, page:ctx.askPage }),command.ownInstructions ? "" : instructions].filter(Boolean).join("\n\n");
    const manifest = TaskContext.manifestFile(slug,step.id), attemptId = launchNow;
    let manifests; try { manifests = JSON.parse(this.store.readText(project,manifest).text); } catch { manifests = {schemaVersion:1,attempts:[]}; }
    if (!Array.isArray(manifests.attempts)) manifests = {schemaVersion:1,attempts:[]};
    manifests.attempts.push({ id:attemptId,policyVersion:TaskContext.VERSION,taskId:task.id,taskMode:task.mode,workId:step.id,at:Date.now(),reason:known ? "Continue this task" : task.mode === "new" ? "New independent task" : "Task recovery in a fresh session",historicalBytes:history?.historicalBytes || 0,historicalLimitBytes:TaskContext.HISTORY_BYTES,currentAskBytes:TaskContext.bytes(askBody),currentAsk:askBody,promptBytes:TaskContext.bytes(prompt),sources:history?.sources || [],promptSha256:TaskContext.hash(prompt),history:history?.text || "",requestSha256:TaskContext.hash(askBody),resumed:Boolean(known) });
    this.store.writeText(project,manifest,JSON.stringify(manifests));
    this.recordStart(project, slug, step, { prompt, instructions:command.ownInstructions ? instructions : "", conversation:known ? { agent, id:known.id } : carried?.session ? { agent:carried.agent, id:carried.session } : null, resumed:Boolean(known), carried, launchId:attemptId, continuation, promptDocs:ctx.promptDocList || [] });
    const run = { agent, lease:lease?.id ? lease : null, leaseTimer:lease?.id ? setInterval(() => this.beatLine(project, slug, lease), this.lineBeatMs || LINE_BEAT_MS) : null, proxyRun:command.proxyRun || "", dialect:command.dialect || "", step:step.label, stepId:step.id, kind:step.kind, session:name, sessionId:known?.id || "", resumed:Boolean(known), started:Date.now(), carried:this.carryCounts.get(key) || 0, log, workdir, head, written:0, tail:"", buffer:"", said:"", failed:"", now:"Starting", nowWritten:0, nowOnDisk:"Starting", stopping:false, stopped:null, plainWords:Boolean(command.ownInstructions), steer:null, onCanvas:skipCanvasWorkflow };
    if (orchBriefTier) {
      const prev = known?.orchBrief || "";
      const fullTag = this.orchestrator?.briefTag?.("full") || "full";
      run.orchBrief = orchBriefTier === fullTag || prev === fullTag ? fullTag : orchBriefTier;
    }
    if (skillWork.sent) run.skillsSent = skillWork.sent;
    if (!skipCanvasWorkflow) {
      if (seededWorkflowPick) {
        run.workflowMarker = { id:seededWorkflowPick, skip:[], raw:`<!-- penecho: workflow="${seededWorkflowPick}" -->`, ...(penechoPick ? { soft:true } : {}) };
        // takeChoice's own branch clears this run on a back-out, so it must be the run startChosen wrote.
        if (penechoPick) run.workflowRun = Number(seededFront["workflow run"]) || 0;
      } else if (workflowSays && !wfAsk) {
        run.workflowChoosing = true;
      }
    }
    // Its model and effort, so Run with knows whether words for it steer in or wait for their own Work (PE-558).
    run.setup = setupOf(presetForTask?.chosen || presetForTask);
    run.taskId = task.id; run.config = config; run.promptVersion = known ? known.policyVersion || 0 : TaskContext.VERSION;
    if (run.dialect === "antigravity" && known?.id) {
      try {
        const file = antigravityLiveTranscript(known.id, this.conversations?.env || process.env, this.conversations?.home);
        const st = file && fs.statSync(file, { throwIfNoEntry:false });
        if (file && st?.isFile()) {
          run.agyResumeSession = known.id;
          run.agyTranscriptFile = file;
          run.agyTranscriptOffset = st.size;
          run.agyUsageFile = file;
          run.agyUsageOffset = st.size;
          run.agyUsageFloorStep = lastAntigravityStep(file);
        }
      } catch { /* Fall back to turn step filtering. */ }
    }
    if (continuation) run.exactResume = true;
    run.priorUntaggedQIds = priorUntaggedQIds;
    // For the look that finds a run held open after its agent is done (watchRuns): where it is, and when the agent last said anything.
    run.place = { project, slug }; run.heardAt = run.started;
    run.lane = lane;
    if (oauthRetry) run.oauthRetry = oauthRetry;
    if (notFoundRetry) run.notFoundRetry = notFoundRetry;
    // To know its conversation by, for an agent that names it late (claimUnnamed).
    run.promptHead = known ? "" : prompt.trim().slice(0, PROMPT_HEAD);
    const oldEvidence = continuation ? continuedEvidence : this.tokensOfDetail(project, detailPath);
    const baseline = !continuation && task.mode === "new" ? this.lastConversation(project,slug,doc.steps,step,agent) : null;
    run.tokenEvidence = (continuation && oldEvidence?.attempts) || (oldEvidence?.taskId === task.id && Tokens.summary(oldEvidence)) ? oldEvidence : Tokens.create({ workId:`${project.id}/${slug}/${step.id}`,taskId:task.id,taskMode:task.mode,continuedFromWork:step.continuedFromWork || task.from,baseline,manifest });
    if (task.why) run.tokenEvidence.decision ||= { mode:task.mode, why:task.why };
    if (sameWorkRecovery && run.tokenEvidence !== oldEvidence) run.tokenEvidence.historyIncomplete = true;
    const usageConfig = TaskContext.hash(JSON.stringify([config,instructions,command.cwd]));
    run.tokenAttempt = Tokens.startAttempt(run.tokenEvidence,{id:attemptId,agent,config:usageConfig,sessionId:known?.id,resumed:Boolean(known),cumulative:known?.cumulative || null,cwd:command.cwd});
    this.saveTokens(project,slug,run,{ immediate:true });
    const raw = text => { if (run.written < LOG_LIMIT) { run.written += text.length; try { fs.appendFileSync(log, text); } catch { /* Logging must not stop the work. */ } } };
    let ended = false;
    run.leaseTimer?.unref?.();
    // Ended by PenEcho because its agent was done but held open, it ended as the agent would have; stopped because it was stuck, it did not.
    const done = exit => { if (ended) return; ended = true; if (run.ending) exit = run.ending === "end" && !run.lastFailed ? 0 : 1; run.server?.close({ reason:"completed", sessionId:run.sessionId }); this.ended(project, slug, run, exit).catch(error => this.setStatus(project, slug, "stopped", { why:error.message }).catch(() => {})).finally(() => { this.releaseLine(project, run); this.afterUnwatched(project, slug, run); }); };
    // Which line this is, so a drawing sent with /api/draw lands on it (and on its Canvas) without being told.
    // And where this PenEcho draws: ~/.penecho/draw.json may name another one running on the computer (PE-539).
    const orchEnv = this.orchestrator?.env(project, slug, orchDoc) || null;
    const browserRestricted = agent === "penecho";
    const browserEnv = this.browserEnv?.({ restricted:browserRestricted, roots:[workdir, project.docsPath, ...also], workId:`${project.id}/${slug}/${step.id}`, conversationId, embedded:ctx.embeddedBrowser, ...(scheduled ? { draft:true } : {}) }) || {};
    const childEnv = { ...process.env, ...(this.drawEnv?.() || {}), ...this.scheduleEnv(project, slug), ...this.challengerEnv(project, slug), ...this.skillEnv(project, slug), ...this.workflowEnv(project, slug), PENECHO_DOCS_FOLDER:project.docsPath, PENECHO_PROJECT:project.id, PENECHO_LINE:slug };
    for (const name of Object.keys(childEnv)) if (/^PENECHO_BROWSER_(?:URL|PASS|ENDPOINT|HELPER|FILE|PROOF_KEY|INSTANCE|CONVERSATION|EMBEDDED)$/i.test(name)) delete childEnv[name];
    Object.assign(childEnv, browserEnv);
    if (!ctx.embeddedBrowser) { delete childEnv.PENECHO_BROWSER_EMBEDDED; delete childEnv.PENECHO_BROWSER_CONVERSATION; }
    if (browserRestricted) { delete childEnv.PENECHO_BROWSER_FILE; delete childEnv.PENECHO_BROWSER_HELPER; }
    for (const name of Object.keys(childEnv)) if (/^PENECHO_ORCH_(?:URL|PASS|ENDPOINT|HELPER|PROOF_KEY|INSTANCE)$/i.test(name)) delete childEnv[name];
    if (orchEnv) Object.assign(childEnv, orchEnv);
    // Runs from PenEcho are not to be mistaken for what a person typed in a desktop app that happened to start PenEcho.
    delete childEnv.CLAUDE_CODE_ENTRYPOINT; delete childEnv.CLAUDECODE;
    if (workdir) { delete childEnv.PWD; delete childEnv.OLDPWD; }
    // Stop or shutdown may have arrived while the Work's detail or Git snapshot was being prepared.
    if (replaced() || this.closed || this.closing || this.startingWorks.get(`${key}:${step.id}`)?.detaching) {
      this.endModelRun(run); this.releaseLine(project, run, { quiet:true }); return;
    }
    if (this.startingWorks.get(`${key}:${step.id}`)?.stopping || this.haltedStart(project, slug, step)) {
      this.endModelRun(run); this.releaseLine(project, run); await this.endHalted(project, slug, step); return;
    }
    if (beforeLaunch) {
      try { beforeLaunch(); }
      catch (error) { this.endModelRun(run); this.releaseLine(project, run); throw error; }
    }
    const piRpc = command.protocol !== "app-server" && command.protocol !== "acp" && command.input === "pi-rpc" && !command.promptLast;
    const streaming = command.protocol !== "app-server" && command.protocol !== "acp" && (command.input === "stream-json" || piRpc) && !command.promptLast;
    run.permissionMode = command.permissionMode || "";
    run.unattended = Boolean(doc.front?.["orchestrated by"]) || scheduled;
    run.scheduled = scheduled; run.spendCap = spendCap; run.priceModel = detailMeta?.model || "";
    run.keepMode = command.protocol === "app-server"
      ? { protocol:"app-server", phase:"init", resume:known?.id || null, thread:command.thread || null, turn:command.turn || null, prompt, unattended:run.unattended }
      : command.protocol === "acp"
        ? { protocol:"acp", agent, phase:"init", acp:command.acp || {}, prompt, unattended:run.unattended, initResult:null }
        : { protocol:"plain", streaming, input:command.input || "", permissionMode:command.permissionMode || "", unattended:run.unattended };
    if (scheduled) Object.assign(run.keepMode, { scheduled:true, spendCap, priceModel:run.priceModel });
    run.launchId = attemptId;
    if (pageClaim) run.pagePick = pageClaim;
    // Allocate and persist the unique keeper directory + mandatory initial run.json + active-runs.json BEFORE spawning the keeper,
    // eliminating any crash window where a live keeper is invisible to restart recovery.
    if (this.keeper) run.keepDir = this.keeper.allocate(`${slug}-${step.id}`);
    let transientPatch = "", launchArgs = command.args;
    const removeTransientPatch = () => {
      if (transientPatch) try { fs.rmSync(transientPatch, { recursive:true, force:true }); } catch { /* Cleanup must not interrupt Work completion. */ }
    };
    if (command.dshPatch) {
      try {
        if (!run.keepDir) transientPatch = fs.mkdtempSync(path.join(this.directory, "dsh-run-"));
        launchArgs = stageDshPatch(command, run.keepDir || transientPatch);
      } catch (error) {
        removeTransientPatch();
        if (run.keepDir) this.keeper.discardUnstarted(run.keepDir);
        ended = true;
        this.releaseLine(project, run);
        await cannotStart(`dsh could not prepare its model selection: ${error.message}`);
        return;
      }
    }
    if (run.keepDir) {
      try {
        this.keepNote(project, slug, run, true, { strict:true });
      } catch (error) {
        removeTransientPatch();
        this.keeper.discardUnstarted(run.keepDir);
        ended = true;
        this.endModelRun(run);
        this.releaseLine(project, run);
        await cannotStart(`${agent} could not save its launch record: ${error.message}`);
        return;
      }
    }
    if (reservation) reservation.run = run;
    this.startingWorks.set(`${key}:${step.id}`, run);
    this.saveActive();
    if (workflowListWork.picked && run.workflowChoosing) WorkflowRun.pickedChoice(this, project, slug, run, workflowListWork.picked);
    try {
      if (command.protocol === "app-server") {
        const sandboxWindowsPath = command.sandboxWindowsPath ?? true;
        const appServerEnv = command.prepareEnv ? command.prepareEnv(childEnv, command.env) : prepareAgentEnv(childEnv, command.env, { platform:process.platform, sandboxWindowsPath });
        const server = new CodexServer({
          command:command.command, args:command.args, cwd:command.cwd, env:appServerEnv, sandboxWindowsPath,
          spawnFn:(c, a, o) => this.agentSpawn(c, a, { ...o, keepName:`${slug}-${step.id}`, ...(run.keepDir ? { dir:run.keepDir } : {}) }),
          onNote:note2 => { run.heardAt = Date.now(); raw(`${JSON.stringify(note2)}\n`); if (note2?.method === "account/rateLimits/updated") this.agentQuotas?.observeCodexNote?.(note2); this.observeTokens(project,slug,run,note2); this.applyChanges(project, slug, run, parseAppServer(note2)); this.keepNote(project, slug, run); },
          onServerRequest:msg => this.handleCodexServerRequest(project, slug, run, server, msg),
          onApprovalRequest:msg => this.handleCodexApprovalRequest(project, slug, run, server, msg),
          onServerRequestResolved:rid => this.resolvePendingRequest(project, slug, run, String(rid), { state:"done", output:"Resolved" }),
        });
        run.server = server; run.child = server.child;
        trackKeeperFrames(run, run.child);
        server.child.stderr?.on("data", chunk => { run.tail = (run.tail + String(chunk)).slice(-2000); });
        server.child.on("error", () => {});
        run.steer = text => steerTurn(server, { threadId:run.threadId, turnId:run.turnId, input:text });
        runTurn(server, { resume:known?.id || null, thread:command.thread, turn:command.turn, input:prompt,
          onInitialized:() => { run.keepMode.phase = "initialized"; this.keepNote(project, slug, run, true); },
          onThread:(id, thread) => { run.threadId = id; run.rolloutPath = thread.path; run.keepMode.phase = "thread"; this.applyChanges(project, slug, run, [{ session:id }]); this.keepNote(project, slug, run, true); },
          onBeforeTurn:() => { run.keepMode.phase = "starting-turn"; this.keepNote(project, slug, run, true); },
          onStarted:id => { run.modelActivityAt = Date.now(); run.turnId = id; run.keepMode.phase = "turn"; this.recordCodexTurn(project, slug, run); this.keepNote(project, slug, run, true); },
        }).then(async result => {
          if (this.ownerLost(run)) return;
          run.runtimeDone = true;
          if (result.reason) run.failed = result.reason;
          this.clearAllPendingRequests(project, slug, run); // Checkpoints the terminal outcome before the await.
          await this.captureCodexRuntime(project, slug, run, { final:true });
          // An older Codex without the app-server still works the plain way.
          if (result.protocol && !known && !run.stopping && !run.detaching && !SESSION_GONE.test(result.reason)) { ended = true; this.finishTokens(project,slug,run); server.close(); this.releaseLine(project, run, { quiet:true }); this.dropRun(key, run); this.launch(project, slug, step, F.parseLine(this.readDoc(project, slug)), { plain:true, lane:Boolean(run.lane) }).catch(error => this.setStatus(project, slug, "stopped", { why:error.message }).catch(() => {})); return; }
          done(result.code);
        });
      } else if (command.protocol === "acp") {
        const acpCfg = command.acp || {};
        const acpEnv = command.prepareEnv
          ? command.prepareEnv(childEnv, { ...command.env, ...(orchEnv || {}) })
          : prepareAgentEnv(childEnv, { ...command.env, ...(orchEnv || {}) }, { platform:process.platform });
        const server = new AcpServer({
          command:command.command, args:launchArgs, cwd:command.cwd, env:acpEnv, agent,
          autoApprovePermissions:acpCfg.autoApprovePermissions !== false,
          spawnFn:(c, a, o) => this.agentSpawn(c, a, { ...o, keepName:`${slug}-${step.id}`, ...(run.keepDir ? { dir:run.keepDir } : {}) }),
          onNote:note2 => {
            run.heardAt = Date.now();
            run.modelActivityAt = Date.now();
            raw(`${JSON.stringify(note2)}\n`);
            this.observeTokens(project, slug, run, note2);
            this.applyChanges(project, slug, run, parseAcpUpdate(note2, run, agent));
            if (agent === "antigravity" && note2?.method === "session/update" && note2.params?.update?.sessionUpdate === "usage_update" && note2.params.update.used > 0) {
              this.pullAntigravityUsage(project, slug, run, { fromUsageNote:true });
            }
            this.keepNote(project, slug, run);
          },
        });
        run.server = server; run.child = server.child;
        trackKeeperFrames(run, run.child);
        const errorDecoder = diagnosticDecoder({ env:childEnv });
        server.child.stderr?.on("data", chunk => { const text = errorDecoder.write(chunk); raw(text); run.tail = (run.tail + text).slice(-2000); this.keepNote(project, slug, run); });
        server.child.on("error", () => {});
        run.steer = async text => {
          await steerAcpTurn(server, text);
          this.applyChanges(project, slug, run, flushAcpState(run, agent));
          run.acpAgyError = "";
          run.turnOver = 0;
          run.turnOverAt = undefined;
          run.recoveredTurn = false;
        };
        runAcpTurn(server, {
          cwd:acpCfg.cwd || command.cwd,
          resume:acpCfg.resume ?? known?.id ?? null,
          additionalDirectories:acpCfg.additionalDirectories || [],
          model:acpCfg.model || "",
          effort:acpCfg.effort || "",
          mode:acpCfg.mode || "",
          input:prompt,
          onInitialized:initRes => { run.keepMode.phase = "initialized"; run.keepMode.initResult = initRes; this.keepNote(project, slug, run, true); },
          onSession:id => { run.keepMode.phase = "session"; this.applyChanges(project, slug, run, [{ session:id }]); this.keepNote(project, slug, run, true); },
          onConfigured:cfg => { if (cfg?.model) this.applyChanges(project, slug, run, [{ model:cfg.model }]); run.keepMode.phase = "configured"; this.keepNote(project, slug, run, true); },
          onBeforeTurn:() => { run.keepMode.phase = "starting-turn"; this.keepNote(project, slug, run, true); },
          onStarted:() => { run.modelActivityAt = Date.now(); run.keepMode.phase = "prompt"; this.keepNote(project, slug, run, true); },
          onPromptResult:(res, meta) => {
            this.applyChanges(project, slug, run, flushAcpState(run, agent));
            if (agent === "antigravity") this.pullAntigravityUsage(project, slug, run);
            if (res?.usage) {
              const usageEvt = { type:"acp_prompt_usage", id:`acp:${meta?.sessionId || run.sessionId || ""}:${meta?.id ?? Date.now()}`, usage:res.usage, model:run.modelSeen || "", agent };
              raw(`${JSON.stringify(usageEvt)}\n`);
              this.observeTokens(project, slug, run, usageEvt);
            }
            this.keepNote(project, slug, run);
          },
        }).then(async result => {
          if (this.ownerLost(run)) return;
          const diagnostic = errorDecoder.end();
          if (diagnostic) { raw(diagnostic); run.tail = (run.tail + diagnostic).slice(-2000); }
          this.applyChanges(project, slug, run, flushAcpState(run, agent));
          if (result.code === 0 && !run.acpAgyError) this.applyChanges(project, slug, run, [{ turnEnd:true }]);
          run.runtimeDone = true;
          if (result.reason) { run.failed = result.reason; if (result.code !== 0) raw(`[acp] ${result.reason}\n`); }
          this.clearAllPendingRequests(project, slug, run);
          // Backward compatibility: if ACP handshake fails before output on an unexpected/older CLI build, retry using the plain CLI.
          if (result.protocol && !run.said && !run.stopping && !run.detaching && !SESSION_GONE.test(result.reason)) {
            ended = true;
            this.finishTokens(project, slug, run);
            server.close({ sessionId:run.sessionId });
            this.releaseLine(project, run, { quiet:true });
            this.dropRun(key, run);
            this.launch(project, slug, step, F.parseLine(this.readDoc(project, slug)), { plain:true, lane:Boolean(run.lane) }).catch(error => this.setStatus(project, slug, "stopped", { why:error.message }).catch(() => {}));
            return;
          }
          done(result.code);
        });
      } else {
        // Pre-stage initial prompt in keeper dir before spawning keeper so a crash right after spawn never strands prompt delivery.
        const initialInput = piRpc ? piRpcInit(prompt, { eventFilter:command.rpcEventFilter }) : streaming ? userLine(prompt, run.dialect) : (command.promptLast ? "" : prompt);
        // An agent that reads no words from stdin takes them as its last argument.
        const plainEnv = command.prepareEnv ? command.prepareEnv(childEnv, { ...command.env, ...(orchEnv || {}) }) : prepareAgentEnv(childEnv, { ...command.env, ...(orchEnv || {}) }, { platform:process.platform, sandboxWindowsPath:Boolean(command.sandboxWindowsPath) });
        const child = this.agentSpawn(command.command, command.promptLast ? [...launchArgs, prompt] : launchArgs, { cwd:command.cwd, stdio:["pipe", "pipe", "pipe"], windowsHide:true, env:plainEnv, keepName:`${slug}-${step.id}`, ...(piRpc ? { streamFilter:"pi-rpc" } : {}), ...(run.keepDir ? { dir:run.keepDir, initialInput, closeInput:!streaming } : {}) });
        run.child = child;
        trackKeeperFrames(run, child);
        if (transientPatch) child.once("close", removeTransientPatch);
        const outputDecoder = new StringDecoder("utf8"), errorDecoder = diagnosticDecoder({ env:childEnv });
        child.stdout?.on("data", chunk => {
          const text = typeof chunk === "string" ? chunk : outputDecoder.write(chunk); raw(text);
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
            // An agent waiting on commands it left running takes another turn when they end, so words for it still steer in meanwhile (PE-558).
            if (streaming && !run.background && !agyBlocked && !child.stdin?.writableEnded && !run.inputClosed) { child.stdin?.end(); run.inputClosed = true; }
          }
          this.keepNote(project, slug, run);
        });
        child.stderr?.on("data", chunk => { const text = errorDecoder.write(chunk); raw(text); run.tail = (run.tail + text).slice(-2000); this.keepNote(project, slug, run); });
        child.stdin?.on("error", () => {});
        if (streaming) {
          if (!child.kept) child.stdin?.write(initialInput);
          run.steer = async text => {
            if (!child.stdin?.writable || child.stdin.writableEnded || run.inputClosed) throw failure("STEER_UNAVAILABLE", "Its turn has ended.", 409);
            if (piRpc) await this.sendPiRpcSteer(run, child, text);
            else child.stdin.write(userLine(text, run.dialect));
            if (claudeStream(run)) ClaudeResults.steer(run);
            run.turnOver = 0;
            run.turnOverAt = undefined;
            run.recoveredTurn = false;
          };
        } else if (!child.kept) child.stdin?.end(initialInput);
        child.on("detach", () => this.rejectPiRpcWaiters(run, "Detached from agent."));
        child.on("error", error => { this.rejectPiRpcWaiters(run, error.message); this.clearAllPendingRequests(project, slug, run); run.tail += `\n${error.message}\n`; done(1); });
        child.on("close", exit => {
          this.rejectPiRpcWaiters(run, "The agent closed before answering.");
          this.clearAllPendingRequests(project, slug, run);
          const last = outputDecoder.end(); if (last) { raw(last); run.buffer += last; }
          const diagnostic = errorDecoder.end(); raw(diagnostic); run.tail = (run.tail + diagnostic).slice(-2000);
          done(exit);
        });
      }
    } catch (error) {
      if (!run.child) {
        removeTransientPatch();
        if (run.keepDir) this.keeper.discardUnstarted(run.keepDir);
      }
      ended = true; this.endModelRun(run); this.releaseLine(project, run);
      await cannotStart(`${agent} could not be started: ${error.message}`);
      return;
    }
    // A process handle is not a started agent: count only the successful spawn event.
    // An app-server already running (Codex) has spawned before: count this Work now.
    const refreshOwner = () => {
      if (run.stopping || this.ownerLost(run)) return;
      this.claimLineOwner(project, slug, run);
      const sid = run.sessionId || run.threadId || "";
      if (sid) this.conversations.bind(agent, sid, project, slug, workdir, step.id);
    };
    if ((run.keepMode?.protocol === "app-server" || run.keepMode?.protocol === "acp") && run.child?.pid) this.onUsage("work-run", agent); else run.child?.once("spawn", () => { this.onUsage("work-run", agent); refreshOwner(); });
    if (lane) { run.lane = true; if (!this.lanes.has(key)) this.lanes.set(key, new Map()); this.lanes.get(key).set(step.id, run); }
    else this.runs.set(key, run);
    this.claimLineOwner(project, slug, run);
    if (known?.id && !run.stopping) this.conversations.bind(agent, known.id, project, slug, workdir, step.id);
    if (!lease && !lane) this.takeLine(project, slug, run);
    if (run.proxyRun) this.proxyRuns.set(run.proxyRun, { project, slug, run });
    this.keepNote(project, slug, run, true);
    this.saveActive();
    this.tellStarted(project, slug, run, { label:step.label, where:workdir, branch:branch || "" });
    this.sync(project, { changedLine:slug });
  }
};
