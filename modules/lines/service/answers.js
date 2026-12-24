"use strict";
// Answering an agent and adding to a Work that is running.
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const CA = require("../../projects/computer-asks.js");
const { failure, writeAtomic, clip } = require("../../projects/store.js");
const Workflows = require("../../workflows/workflows.js");
const WorkflowRun = require("../../workflows/workflow-run.js");
const Autopilot = require("../../workflows/autopilot.js");
const { AGENT_STEPS, ARCHIVED, NOTES, beforeOpenMerge, isChallengerWork, openSteps, queueBehind, wantsWork } = require("./steps.js");
const { followUpPrompt, heldMode } = require("./prompts.js");
const { PERSONAL_ASK, STEER_MS, orchAnswerWords } = require("./names.js");

module.exports = class Answers {
  // Gives what is left of a Topic to an agent. A Work another agent is running stays that agent's and carries on, and so does one that
  // already ran and is still open because it stopped or asked you something (PE-546: Claude's Work 1 was relabelled Antigravity).
  handTo(project, slug, agent) {
    const key = this.key(project, slug), running = this.runs.get(key), keep = running && !running.stopping && running.agent !== agent ? running.stepId : null;
    const protectedIds = new Set(this.heldWorks(project,slug).map(run => run.stepId));
    const snapshot = F.parseLine(this.readDoc(project,slug));
    for (const entry of this.live.get(key)?.values() || []) if (entry.stepId) protectedIds.add(entry.stepId);
    const liveWork = this.liveAppWork(project, slug, snapshot.steps);
    if (liveWork?.step) protectedIds.add(liveWork.step.id);
    for (const s of snapshot.steps) if (!s.done && AGENT_STEPS.has(s.kind) && this.appOwner(project, slug, s.id)) protectedIds.add(s.id);
    for (const [id, questions] of this.lineQuestionsState(project,slug,snapshot).byStep) if (questions.length) protectedIds.add(id);
    const ran = s => protectedIds.has(s.id) || (s.who && (s.took || s.off || this.store.exists(project, this.stepDetail(project, slug, s))));
    // Works queued behind the one running were each given to the agent their Ask was run with: they keep it (PE-558).
    const md = F.updateSteps(this.readDoc(project, slug), steps => {
      const runAt = running && !running.stopping ? steps.findIndex(s => s.id === running.stepId && !s.done) : -1;
      const liveAt = liveWork?.step ? steps.findIndex(s => s.id === liveWork.step.id && !s.done) : -1;
      const activeAt = [runAt, liveAt].filter(i => i >= 0);
      const at = activeAt.length ? Math.min(...activeAt) : -1;
      steps.forEach((s, i) => { if (!s.done && s.kind !== "merge" && s.kind !== "orch-review" && s.who !== "you" && s.id !== keep && !ran(s) && !(at >= 0 && i > at)) s.who = agent; });
    });
    this.writeDoc(project, slug, F.setFront(md, { who:`@${agent}` }));
  }
  // Words for an agent other than the one working go after its Work, with a Work of their own for that agent. Both are done, one after the other, each by its own agent.
  async addFeedback(project, slug, { text, attachments = [], picture, links = [], by = "", via = "", taskMode = "", orchestrate = false, autoPick = false, manualStep1 = false, apart:split = false, noSteer = false, noWaitClear = false, steerOnly = false, targetStepId = "", chosen = null, replaceSetup = false, consumeDraft = md => md, wake = false, workflows = undefined, workflow = "" }) {
    const rawWords = clip(text, 100000).trim(), key = this.key(project, slug);
    const slashWf = Workflows.parseSlashWorkflow(rawWords);
    const words = slashWf.text;
    if (slashWf.matched) {
      workflow = slashWf.workflow;
      workflows = true;
    }
    if (!words && !attachments.length && !picture && !links.length) throw failure("EMPTY", slashWf.matched ? Workflows.slashEmptyHint(slashWf.workflow) : "Write something first.");
    if (typeof workflows === "boolean") {
      this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { workflows:workflows ? "on" : "off" }));
    }
    if (workflow && F.workflowPickMark(workflow)) {
      links = [...links, F.workflowPickMark(workflow)];
    }
    let docBefore = F.parseLine(this.readDoc(project, slug));
    if (ARCHIVED.has(docBefore.status)) throw failure("ARCHIVED", "Reopen this Task before sending an Ask.", 409);
    // If a prior workflow paused (e.g. a loop hit its round limit) and the person sends a new request
    // instead of clicking "Run more rounds" or "Finish as-is", settle the paused workflow and run the new request.
    if (String(docBefore.front["workflow state"] || "").trim().toLowerCase() === "paused") {
      const preQs = this.lineQuestionsState(project, slug, docBefore);
      if (!preQs.allQuestions.some(q => !q.ticked) && WorkflowRun.settlePausedForNewAsk(this, project, slug)) {
        docBefore = F.parseLine(this.readDoc(project, slug));
      }
    }
    // Words sent while a Challenger looks are for the Line's agent: they wait for a Work of their own, never join the Challenger's conversation.
    if (isChallengerWork(docBefore, { id:(this.runs.get(key) || this.heldWorks(project, slug)[0])?.stepId })) {
      noSteer = true;
      by ||= docBefore.steps.findLast(s => F.AGENT_LIKE(s) && !isChallengerWork(docBefore, s))?.who || "";
    }
    const qsBefore = this.lineQuestionsState(project, slug, docBefore);
    const waitingNow = !this.isStaleQuestionWait(docBefore, qsBefore) && this.isWaitingForReply(docBefore, qsBefore.allQuestions);
    const replyFirst = !noSteer && !split && !via && !noWaitClear && (waitingNow || qsBefore.allQuestions.length > 0);
    const candidates = replyFirst ? docBefore.steps.filter(s => qsBefore.byStep.get(s.id)?.some(q => !q.ticked)) : [];
    const matching = candidates.filter(s => s.who === by);
    const forcedWait = targetStepId ? docBefore.steps.find(s => s.id === targetStepId && F.AGENT_LIKE(s)) || null : null;
    // Several Works wait on questions and nothing says which one these words answer: Send never blocks, they start a new Work and the
    // questions stay open. With one agent on the Line it may carry on its own session, as usual; with several, a session of one would
    // miss the others' work, so it starts fresh with this Line's context (PE-922).
    const unclearWait = replyFirst && !forcedWait && (matching.length > 1 || (!matching.length && candidates.length > 1));
    const lineAgents = new Set(docBefore.steps.filter(s => F.AGENT_LIKE(s) && s.who && s.who !== "you").map(s => s.who));
    if (unclearWait && !taskMode && (lineAgents.size > 1 || (by && !lineAgents.has(by)))) taskMode = "new";
    if (replyFirst && !unclearWait) {
      const targetWait = forcedWait || matching[0] || candidates[0] || docBefore.steps.find(s => !s.done && F.AGENT_LIKE(s))
        || [...docBefore.steps].reverse().find(s => F.AGENT_LIKE(s) && !F.isUnsent(s) && !s.off && qsBefore.byStep.get(s.id)?.some(q => !q.ticked))
        || [...docBefore.steps].reverse().find(s => F.AGENT_LIKE(s) && !F.isUnsent(s) && !s.off)
        || null;
      if (by && targetWait?.who && by !== targetWait.who) {
        // Different agent chosen while Agent A waits: preserve Agent A's pending options, close Agent A's open [ ] step cleanly, and queue/start Agent B.
        const refs = [...links];
        if (picture) refs.push(F.linkMd(picture.name || "My marks", `../${picture.path}`, "image/png"));
        for (const file of attachments.slice(0, 20)) { const to = this.takeFile(project, slug, file); refs.push(F.linkMd(path.basename(to), `../${to}`, file.type)); }
        const ask = F.askStep({ words:words || "See the attached.", refs, via, taskMode });
        const before = this.readDoc(project, slug);
        const active = this.heldWorks(project, slug), owner = active.find(run => run.stepId === targetWait.id);
        if (owner && this.hasPendingPrompt(owner)) throw failure("BUSY", "Resolve the live prompt before changing agents.", 409);
        if (owner) {
          await this.stopHeldAndWait(project, slug, [owner], { userStopped:false });
          if (this.ownerLost() || this.heldWorks(project, slug).some(run => run.stepId === targetWait.id) || this.readDoc(project,slug) !== before) throw failure("CONFLICT", "The waiting Run changed. Review it before sending.", 409);
        }
        let nextMd = consumeDraft(before);
        const taggedLineQs = qsBefore.lineQuestions;
        if (taggedLineQs.length && taggedLineQs.some(q => q.workId && q.workId !== q.rawWorkId)) {
          nextMd = F.setAbove(nextMd, F.QUESTIONS, F.renderQuestions(taggedLineQs));
        }
        const run = this.runs.get(key) || this.heldWorks(project, slug)[0];
        const behind = run && !run.stopping && !this.live.has(key) ? run : null;
        const after = behind && F.parseLine(nextMd).steps.find(s => s.id === behind.stepId && !s.done);
        nextMd = F.updateSteps(nextMd, steps => {
          const waiting = steps.find(s => s.id === targetWait.id);
          if (waiting && !waiting.done) waiting.done = true;
          if (after) queueBehind(steps, after.index, ask, by, behind.agent, { since:behind.started });
          else beforeOpenMerge(steps, ask, F.workStep({ who:by }));
        });
        const added = F.parseLine(nextMd).steps.findLast(s => F.AGENT_LIKE(s) && !docBefore.steps.some(w => w.id === s.id));
        this.pinSettings(project, slug, added, null, chosen);
        this.writeDoc(project, slug, F.setFront(nextMd, { status:"working", why:null, who:`@${by}` }));
        this.markSeen(project, slug);
        return { ok:true, mode:after ? "queued" : await this.continueReply(project,slug,added?.id) };
      }
      const scopedTarget = targetWait && (by || qsBefore.byStep.get(targetWait.id)?.length);
      return this.answer(project, slug, "__waiting__", words, { consumeDraft, by, chosen, replaceSetup, steerOnly, ...(scopedTarget ? { stepId:targetWait.id } : {}), questionRev:scopedTarget ? (qsBefore.revByStep.get(targetWait.id) || docBefore.questionRev) : docBefore.questionRev, attachments, picture, links });
    }
    const refs = [...links];
    if (picture) refs.push(F.linkMd(picture.name || "My marks", `../${picture.path}`, "image/png"));
    for (const file of attachments.slice(0, 20)) { const to = this.takeFile(project, slug, file); refs.push(F.linkMd(path.basename(to), `../${to}`, file.type)); }
    const run = this.runs.get(key) || this.heldWorks(project, slug)[0], ask = F.askStep({ words:words || "See the attached.", refs, via, taskMode, orchestrate, autoPick, manualStep1 });
    const apart = (noSteer || orchestrate || (by && (split || run?.agent !== by))) && run && !run.stopping ? run : null;
    // Requests marked with a source or explicit queue-only stay separate from a turn under way.
    if (!noSteer && !orchestrate && !apart && !via && await this.steer(project, slug, ask, consumeDraft)) { this.onUsage("line-steer"); this.markSeen(project, slug); this.sync(project); return true; }
    if (steerOnly) throw failure("STEER_UNAVAILABLE", "That active Run is no longer ready to steer. Refresh and send again.", 409);
    // A Line waiting for a model to be back does not make a new request wait too.
    if (Autopilot.waitsForModel(docBefore.front)) Autopilot.endWait(this, project, slug, docBefore);
    // Words for a Work that ran and stopped go after it, as they would after a Work still running.
    const md = consumeDraft(this.readDoc(project, slug)), doc = F.parseLine(md), openWait = doc.steps.find(s => !s.done && s.kind !== "merge" && s.kind !== "orch-review");
    const ran = this.runs.has(key) || this.live.has(key) || Boolean(this.startedStopped(project, slug, doc)) || this.stoppedToAsk(doc, project, slug) || Boolean(openWait && F.AGENT_LIKE(openWait) && this.store.exists(project, this.stepDetail(project, slug, openWait)));
    // Words the Work under way could not take wait in the queue with a Work of their own too, so each Ask runs and leaves the queue alone (PE-558).
    const queueOnLive = !via && Boolean(by || split || chosen) && Boolean(this.live.get(key)?.size);
    const liveWork = queueOnLive ? this.liveAppWork(project, slug, doc.steps) : null;
    const behind = apart || (!via && run && !run.stopping && !this.live.has(key) ? run : null);
    const runAfter = behind && doc.steps.find(s => s.id === behind.stepId && !s.done);
    const queueTarget = runAfter && liveWork
      ? (liveWork.step.index > runAfter.index ? liveWork : { step:runAfter, agent:behind.agent })
      : runAfter ? { step:runAfter, agent:behind.agent }
      : liveWork;
    const after = queueTarget?.step || null, afterAgent = queueTarget?.agent || "";
    const resolved = after ? this.lineQuestionsState(project, slug, doc).lineQuestions : [];
    const scoped = resolved.some(q => q.workId && !q.rawWorkId) ? F.setAbove(md, F.QUESTIONS, F.renderQuestions(resolved)) : md;
    const queuedForLive = Boolean(!after && queueOnLive);
    const nextMd = after
      ? F.updateSteps(scoped, steps => queueBehind(steps, after.index, ask, by || afterAgent, afterAgent, { since:queueTarget.step === runAfter ? behind.started : 0 }))
      : queuedForLive
        ? F.updateSteps(md, steps => beforeOpenMerge(steps, ask, F.workStep({ who:by || doc.front.who?.replace(/^@/, "") || this.chooseAgent(project, "work") })))
        : F.insertAsk(md, ask, { running:ran });
    if (after || queuedForLive) this.pinSettings(project, slug, F.parseLine(nextMd).steps.findLast(s => F.AGENT_LIKE(s) && !doc.steps.some(old => old.id === s.id)), null, chosen);
    this.writeDoc(project, slug, nextMd);
    this.markSeen(project, slug);
    if (liveWork || queuedForLive) {
      if (project.autoWake !== false) this.handBack.add(key);
      this.sync(project);
    } else if (!after && !noSteer && (wake || project.autoWake !== false)) await this.handOn(project, slug);
    else this.sync(project);
  }
  // Words for a Work PenEcho is running go straight into its turn, the way typing into Codex or Claude while it works steers it.
  // They sit above that Work, so it answers them too and no new Work follows. An agent that cannot take them now gets them in a Work of their own when it finishes.
  async steer(project, slug, ask, consumeDraft) {
    return (await this.steerOutcome(project, slug, ask, consumeDraft)) === "steered";
  }
  async steerOutcome(project, slug, ask, consumeDraft = md => md) {
    const key = this.key(project, slug), run = this.runs.get(key);
    if (!run?.steer || run.stopping || this.live.has(key) || this.heldWorks(project, slug).some(r => r !== run || this.hasPendingPrompt(r))) return "unavailable";
    const md = this.readDoc(project, slug), doc = F.parseLine(md), work = doc.steps.find(s => s.id === run.stepId);
    // Words already waiting for the next Work stay ahead of these.
    if (!work || work.done || doc.steps.slice(work.index + 1).some(F.isSentAsk)) return "unavailable";
    const above = text => F.updateSteps(consumeDraft(text), steps => { const at = steps.findIndex(s => s.id === run.stepId && !s.done); if (at >= 0) steps.splice(at, 0, { ...ask }); });
    const now = F.parseLine(above(md)), sent = now.steps[now.steps.findIndex(s => s.id === run.stepId) - 1];
    const canvas = sent.canvas ? await this.runCanvas(project, slug, sent.canvas.path) : null;
    const steerFiles = this.askFilePaths(project, sent);
    const steerPptxNote = await this.preparePptxAttachments(project, steerFiles);
    const text = followUpPrompt({ cloudOnly:Boolean(this.cloudOnly), canvas, slug, docs:project.docsPath, said:[this.askSaid(project, now, sent)], files:steerFiles, note:steerPptxNote, askTitle:F.wantsTitle(now) }, work, { plainWords:run.plainWords, steering:true });
    let timer;
    if (this.runs.get(key) !== run || this.heldWorks(project, slug).some(r => r !== run || this.hasPendingPrompt(r))) return "unavailable";
    run._lastSteerError = "";
    let releaseSteer = () => {};
    const steerGate = new Promise(resolve => { releaseSteer = resolve; });
    const prevSteer = run._steering;
    run._steering = prevSteer ? prevSteer.then(() => steerGate) : steerGate;
    try {
      // Only an explicit refusal or a known pre-send failure is safe to retry.
      // A lost connection may reject the promise after the agent got the words.
      const outcome = await Promise.race([
        run.steer(text).then(() => "accepted", err => {
          run._lastSteerError = err?.message || "Steer rejected.";
          return err?.notSent || err?.rpc || err?.code === "STEER_UNAVAILABLE" ? "unavailable" : "unconfirmed";
        }),
        new Promise(resolve => { timer = setTimeout(resolve, STEER_MS, "unconfirmed"); }),
      ]).finally(() => clearTimeout(timer));
      if (outcome !== "accepted") return outcome;
      // It has the words now. They go with its Work, unless that Work closed in the meantime.
      const fresh = this.readDoc(project, slug);
      if (!F.parseLine(fresh).steps.some(s => s.id === run.stepId && !s.done)) return "unconfirmed";
      this.writeDoc(project, slug, above(fresh));
      const rel = F.detailPath(slug, run.stepId);
      if (this.store.exists(project, rel)) this.store.writeText(project, rel, F.addAsked(this.store.readText(project, rel).text, sent));
      this.activity.add(project, slug, { kind:"note", text:`You steered: ${clip(sent.text || ask.text || "", 300)}`, step:run.stepId });
      if (run.steered) this.keepNote(project, slug, run, true);
      return "steered";
    } finally {
      releaseSteer();
      if (run._steering === steerGate) run._steering = null;
    }
  }
  // Bot tool calls target a specific Run. Never let a delayed call answer a prompt,
  // interrupt a replacement Run or silently fall through to the next Run.
  async steerTaskRun(project, slug, { work, text, attached = [] }) {
    const key = this.key(project, slug), run = this.runs.get(key);
    const unavailable = () => failure("STEER_UNAVAILABLE", "No update sent. Check the Task for the current Run and pending questions.", 409);
    if (!work || run?.stepId !== work || !run.steer || run.stopping || run.inputClosed || run.turnOver ||
        this.live.has(key) || this.hasPendingPrompt(run) || this.heldWorks(project, slug).length !== 1) throw unavailable();
    const doc = this.parsedDoc(project, slug), step = doc.steps.find(s => s.id === work);
    if (!step || step.done || ARCHIVED.has(doc.status) || doc.questions.length || this.isWaitingForReply(doc) ||
        doc.steps.slice(step.index + 1).some(F.isSentAsk)) throw unavailable();
    const words = clip(text, 100000).trim();
    if (!words) throw failure("EMPTY", "Say what to change in this Run.");
    const refs = attached.length ? this.attachedRefs(project, slug, attached, { strict:true }) : [];
    if (refs.length < attached.length) throw failure("ATTACHMENT_COPY_FAILED", "Could not copy all attached files.", 409);
    const ask = F.askStep({ words, refs, taskMode:"continue" });
    const outcome = await this.steerOutcome(project, slug, ask);
    if (outcome === "unavailable") throw unavailable();
    if (outcome !== "steered") {
      throw failure("STEER_UNCONFIRMED", "Live delivery was not confirmed. Check the Run before resending.", 409);
    }
    this.onUsage("line-steer");
    this.markSeen(project, slug);
    this.sync(project, { changedLine:slug });
    return { line:slug, work, title:doc.title, mode:"steered" };
  }
  async steerAction(project, slug, { text = "", attachments = [], picture, links = [], refers = [], questionRev, mode = "auto" } = {}) {
    const words = clip(text, 100000).trim(), key = this.key(project, slug);
    const referLinks = Array.isArray(refers) && refers.length ? this.referLines(project, slug, refers) : [];
    if (!words && !attachments.length && !picture && !links.length && !referLinks.length) throw failure("EMPTY", "Write something first.");
    const run = this.runs.get(key);
    const held = this.heldWorks(project, slug);
    const requests = held.flatMap(r => [...(r.pendingRequests?.values() || [])]);
    const activeToolReq = requests.length === 1 ? requests[0] : null;
    const doc = F.parseLine(this.readDoc(project, slug));
    if (questionRev != null && questionRev !== doc.questionRev && mode !== "queue") throw failure("STALE_QUESTION", "Review the updated questions before replying.", 409);
    const hasLiveRun = Boolean(run && !run.stopping && held.length === 1 && !this.live.has(key));
    if (mode === "queue") {
      await this.addFeedback(project, slug, { text:words, attachments, picture, links:[...referLinks, ...links], apart:true, noSteer:true, autoPick:Autopilot.appliesTo(this, doc) });
      return { ok:true, mode:"queued" };
    }
    if (this.isOrchOwnedSubLine(project, slug, doc) && (requests.length || held.some(r => r.asking?.approval || r.asking?.requestType === "approval") || doc.questions.length || this.isWaitingForReply(doc))) {
      throw failure("PARENT_HANDLES_QUESTIONS", "Subtask questions are handled by the parent Task. Answer on the parent Task instead.", 409);
    }
    if (requests.some(req => req.isSecret) || held.some(r => r.asking?.isSecret)) throw failure("SECRET_REQUIRES_CARD", "Answer the secret prompt in its masked input.", 400);
    if (requests.length || held.some(r => r.asking?.approval || r.asking?.requestType === "approval")) {
      if (attachments.length || picture || links.length || referLinks.length) throw failure("UNSUPPORTED_ATTACHMENT", "Queue attachments separately from an interactive prompt.", 400);
      if (!doc.questions.length && held.length === 1 && activeToolReq?.questions?.length === 1 && activeToolReq.requestType !== "approval" && ["live","auto","answer"].includes(mode)) {
        await activeToolReq.answer({ answer:words });
        this.sync(project);
        return { ok:true, mode:"steered", answered:"tool" };
      }
      throw failure("BUSY", "Answer the pending request on its Run card.", 409);
    }
    if ((mode === "auto" || mode === "answer") && doc.questions.length === 1 && !attachments.length && !picture && !links.length && !referLinks.length) {
      return this.answer(project, slug, doc.questions[0].id, words, { questionRev:doc.questionRev });
    }
    if (this.isWaitingForReply(doc)) return this.answer(project, slug, "__waiting__", words, { questionRev:doc.questionRev, attachments, picture, links:[...referLinks, ...links] });
    if (mode === "continue") throw failure("NOT_WAITING", "This Task can no longer continue from that reply.", 409);
    // Stage attachments ONCE so fallbacks reuse resolved refs and never move a staged file twice.
    const stagedRefs = [...referLinks, ...links];
    if (picture) stagedRefs.push(F.linkMd(picture.name || "My marks", `../${picture.path}`, "image/png"));
    for (const file of attachments.slice(0, 20)) { const to = this.takeFile(project, slug, file); stagedRefs.push(F.linkMd(path.basename(to), `../${to}`, file.type)); }
    const ask = F.askStep({ words:words || "See the attached.", refs:stagedRefs, taskMode:hasLiveRun ? "continue" : "" });
    if (hasLiveRun && run.steer && !run.inputClosed && mode !== "interrupt-resume") {
      if (await this.steer(project, slug, ask)) {
        this.onUsage("line-steer");
        this.markSeen(project, slug);
        this.sync(project);
        return { ok:true, mode:"steered" };
      }
      if (mode === "live" && run._lastSteerError) {
        throw failure("STEER_REJECTED", run._lastSteerError, 409);
      }
    }
    if (hasLiveRun && (mode === "interrupt-resume" || (mode === "auto" && this.canInterruptResume(run)))) {
      const mode = await this.interruptAndResumeSteer(project, slug, run, ask);
      this.onUsage("line-steer");
      return { ok:true, mode };
    }
    await this.addFeedback(project, slug, { text:words, links:stagedRefs, apart:true, noSteer:true, autoPick:Autopilot.appliesTo(this, doc) });
    return { ok:true, mode:"queued" };
  }
  async interruptAndResumeSteer(project, slug, run, ask, { consumeDraft = null, preset = "" } = {}) {
    const key = this.key(project, slug);
    if (this.runs.get(key) !== run || this.heldWorks(project, slug).some(r => r !== run || this.hasPendingPrompt(r))) throw failure("BUSY", "Answer the pending request before restarting this Run.", 409);
    const agent = run.agent, prevStepId = run.stepId;
    if (run.sessionId) {
      this.remember(project, slug, run.session, run.sessionId, run.kind, run.workdir, { taskId:run.taskId, policyVersion:run.promptVersion, workId:run.stepId, config:run.config, agent:run.agent, ...(run.orchBrief ? { orchBrief:run.orchBrief } : {}), ...(run.skillsSent ? { skillsSent:run.skillsSent } : {}) });
    }
    await this.stopHeldAndWait(project, slug, [run], { userStopped:false });
    if (this.ownerLost()) throw failure("CLOSING", "PenEcho is shutting down.", 503);
    const took = `${Math.max(1, Math.round((Date.now() - run.started) / 60000))} min`;
    let md = this.readDoc(project, slug);
    if (typeof consumeDraft === "function") md = consumeDraft(md);
    const prevPreset = preset || this.stepPresets.get(`${key}:${prevStepId}`) || "";
    md = F.updateSteps(md, steps => {
      const s = steps.find(x => x.id === prevStepId && !x.done);
      if (s) F.closeStep(s, { slug, took, summary:F.summaryOf(run.said) || "Steered into next turn", done:true });
      const idx = steps.findIndex(x => x.id === prevStepId);
      const insertAt = idx >= 0 ? idx + 1 : steps.length;
      const nextWork = F.workStep({ who:agent, kind:run.kind || "work" });
      steps.splice(insertAt, 0, ask, nextWork);
    });
    md = F.setFront(md, { status:"working", why:null });
    this.writeDoc(project, slug, md);
    const updated = F.parseLine(md);
    const nextStep = updated.steps.find(s => !s.done && F.AGENT_LIKE(s));
    if (nextStep && prevPreset) {
      this.stepPresets.set(`${key}:${nextStep.id}`, prevPreset);
      const chosenPreset = this.presets?.get(prevPreset);
      if (chosenPreset) this.pinSettings(project, slug, nextStep, null, chosenPreset);
    }
    this.markSeen(project, slug);
    this.activity.add(project, slug, { kind:"note", text:`Steered by restarting ${this.agents?.nameOf?.(agent) || agent}'s turn.`, step:prevStepId });
    this.sync(project);
    return this.continueReply(project, slug, nextStep?.id);
  }
  async continueReply(project, slug, stepId) {
    await this.next(project, slug);
    const doc = F.parseLine(this.readDoc(project, slug));
    if (this.heldWorks(project, slug).some(run => run.stepId === stepId) || doc.steps.some(step => step.id === stepId && step.done && !step.off)) return "continued";
    return ["working", "not-started"].includes(doc.status) ? "queued" : "recorded";
  }
  withAnswerLock(key, fn) {
    this.answerLocks ||= new Map();
    const prev = this.answerLocks.get(key) || Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    const tail = next.catch(() => {}).then(() => { if (this.answerLocks.get(key) === tail) this.answerLocks.delete(key); });
    this.answerLocks.set(key, tail);
    return next;
  }
  async answer(project, slug, question, answer, extra = {}) {
    if (extra.via !== "orchestrator" && this.isOrchOwnedSubLine(project, slug)) {
      throw failure("PARENT_HANDLES_QUESTIONS", "Subtask questions are handled by the parent Task. Answer on the parent Task instead.", 409);
    }
    const key = this.key(project, slug);
    const held = this.heldWorks(project, slug);
    const reqId = String(extra.requestId || "").trim();
    const stepId = String(extra.stepId || "").trim();
    const launchId = String(extra.launchId || "").trim();
    const hasAttachments = Boolean((extra.attachments && extra.attachments.length) || extra.picture || (extra.links && extra.links.length));
    // Explicit requestId: must match an active pending tool request (scoped by stepId/launchId when provided); never fall through to another request or Markdown!
    if (reqId) {
      if (hasAttachments) {
        throw failure("UNSUPPORTED_ATTACHMENT", "Attachments cannot be sent as a reply to an interactive tool prompt.", 400);
      }
      const matches = [];
      for (const r of held) {
        if (stepId && r.stepId !== stepId) continue;
        if (launchId && r.launchId && r.launchId !== launchId) continue;
        const found = r.pendingRequests?.get(reqId);
        if (found) matches.push({ run:r, req:found });
      }
      if (!matches.length) {
        throw failure("STALE_REQUEST", "That question is no longer open.", 409);
      }
      if (matches.length > 1) {
        throw failure("AMBIGUOUS_REQUEST", "Multiple active Runs share that request ID; specify stepId.", 409);
      }
      const { run:targetRun, req:targetReq } = matches[0];
      await targetReq.answer({ question, answer, answers:extra.answers, requestId:reqId, cancelled:Boolean(extra.cancelled) });
      const summary = answer || (extra.answers && typeof extra.answers === "object" ? Object.values(extra.answers).flat().join(", ") : "");
      const byPersonal = extra.via === "personal", byOrch = extra.via === "orchestrator";
      this.activity.add(project, slug, {
        kind:"note",
        text:targetReq.isSecret ? "You answered a secret prompt." : `${byPersonal ? "Your Personal agent answered" : byOrch ? orchAnswerWords(extra) : "You answered"}: ${clip(summary || question, 300)}`,
        step:targetRun.stepId,
      });
      // The person's own answer: the same question with the same options is answered the same way next time (personal.js).
      if (!byPersonal && !byOrch && !targetReq.isSecret && targetReq.requestType !== "approval") this.personalRemember(project, slug, targetRun.stepId, targetReq.questions || [], extra.answers, answer);
      this.sync(project);
      return { ok:true, answered:"tool", mode:"steered" };
    }
    return this.withAnswerLock(key, async () => {
      let md = this.readDoc(project, slug);
      let doc = F.parseLine(md);
      const stale = () => failure("STALE_QUESTION", "The questions changed. Review them and try again.", 409);
      const qsState = this.lineQuestionsState(project, slug, doc);
      const generic = question === "__waiting__";
      const note = String(extra.note || "").trim();

      let targetWork = null;
      let explicitMatchedObj = null;
      if (stepId) {
        targetWork = doc.steps.find(s => s.id === stepId && F.AGENT_LIKE(s)) || null;
        if (!targetWork) throw stale();
      } else if (extra.sourceHash) {
        if (F.hashText(md) !== extra.sourceHash) throw stale();
        const source = qsState.lineQuestions.find(q => q.optionLines.includes(extra.sourceLine));
        if (!source || source.options[source.optionLines.indexOf(extra.sourceLine)] !== answer) throw stale();
        question = source.id;
        explicitMatchedObj = source;
        if (source.workId) targetWork = doc.steps.find(s => s.id === source.workId && F.AGENT_LIKE(s)) || null;
      } else if (extra.answers != null && typeof extra.answers === "object" && !Array.isArray(extra.answers)) {
        const ownerIds = new Set();
        for (const id of Object.keys(extra.answers)) {
          const hits = qsState.allQuestions.filter(q => q.id === id || q.rawId === id);
          if (hits.length !== 1) throw stale();
          const hit = hits[0];
          if (hit?.workId) ownerIds.add(hit.workId);
        }
        if (ownerIds.size > 1) throw stale();
        if (ownerIds.size === 1) {
          const onlyId = [...ownerIds][0];
          targetWork = doc.steps.find(s => s.id === onlyId && F.AGENT_LIKE(s)) || null;
        }
      } else if (!generic) {
        const matches = qsState.allQuestions.filter(q => q.id === question || q.rawId === question || q.text === question);
        if (matches.length === 1 && matches[0].workId) {
          targetWork = doc.steps.find(s => s.id === matches[0].workId && F.AGENT_LIKE(s)) || null;
        }
      } else {
        targetWork = doc.steps.find(s => !s.done && AGENT_STEPS.has(s.kind) && s.who !== "you")
          || [...doc.steps].reverse().find(s => F.AGENT_LIKE(s) && !F.isUnsent(s) && !s.off)
          || null;
      }

      if (!targetWork && !generic && (doc.steps.some(s => F.AGENT_LIKE(s) && s.who !== "you") || qsState.allQuestions.some(q => q.rawWorkId))) {
        if (extra.answers || qsState.allQuestions.some(q => q.id === question || q.rawId === question || q.text === question)) throw stale();
        return { ok:false };
      }
      const targetQs = targetWork ? (qsState.byStep.get(targetWork.id) || []) : qsState.allQuestions;
      const matchesRev = (stateNow, rev) => {
        if (stepId) {
          const stepQsNow = stateNow.byStep.get(stepId) || [];
          const stepRevNow = stateNow.revByStep.get(stepId) || stateNow.doc.questionRev;
          return rev === stepRevNow || (!stepQsNow.some(q => q.source === "work") && stepQsNow.length === stateNow.doc.questions.length && rev === stateNow.doc.questionRev);
        }
        return rev === stateNow.doc.questionRev || rev === stateNow.combinedRev || (targetWork && rev === stateNow.revByStep.get(targetWork.id));
      };
      const expectedStepRev = targetWork ? (qsState.revByStep.get(targetWork.id) || doc.questionRev) : qsState.combinedRev;
      const readCurrent = () => {
        md = this.readDoc(project, slug);
        doc = F.parseLine(md);
        const nowState = { ...this.lineQuestionsState(project, slug, doc), doc };
        const curCheck = targetWork ? (nowState.revByStep.get(targetWork.id) || doc.questionRev) : nowState.combinedRev;
        if (curCheck !== expectedStepRev) throw stale();
      };
      if (extra.questionRev != null && !matchesRev({ ...qsState, doc }, extra.questionRev)) throw stale();
      if (!extra.sourceHash && extra.requireRevision && !extra.questionRev && !generic && targetQs.length) throw stale();

      const answeredSet = new Set(), pickedVal = new Map();
      if (extra.answers != null) {
        if (generic || !extra.questionRev || typeof extra.answers !== "object" || Array.isArray(extra.answers)) throw stale();
        for (const [id, value] of Object.entries(extra.answers)) {
          const matches = targetQs.filter(q => q.id === id || q.rawId === id);
          const matchQ = matches.length === 1 ? matches[0] : null;
          if (!matchQ?.options.includes(value)) throw stale();
          answeredSet.add(matchQ);
          pickedVal.set(matchQ, value);
        }
        if (!answeredSet.size) throw stale();
      } else if (!generic) {
        if (explicitMatchedObj && targetQs.includes(explicitMatchedObj)) {
          if (!(answer || note)) return { ok:false };
          answeredSet.add(explicitMatchedObj);
          pickedVal.set(explicitMatchedObj, [answer, note].filter(Boolean).join(" — "));
        } else {
          const matches = targetQs.filter(q => q.id === question || q.rawId === question || q.text === question);
          if (matches.length !== 1 || !(answer || note)) return { ok:false };
          answeredSet.add(matches[0]);
          pickedVal.set(matches[0], [answer, note].filter(Boolean).join(" — "));
        }
      }
      const waitingNow = this.isWaitingForReply(doc, qsState.allQuestions);
      const reply = generic && (answer || note || (hasAttachments && "See the attached."));
      const decided = Boolean(extra.decided && generic && targetWork);
      if (generic && (!reply || (!waitingNow && !targetQs.length && !decided))) return { ok:false };
      const leftForTarget = targetQs.filter(q => !answeredSet.has(q));
      const oneLine = value => String(value).replace(/\s*\n+\s*/g, " ").replace(/\*\*/g, "").trim();
      const decisions = targetQs.filter(q => answeredSet.has(q)).map(q => ({ text:q.text, answer:oneLine(pickedVal.get(q)) }));
      if (extra.answers && note) decisions.push({ text:"Additional feedback", answer:oneLine(note) });
      const partialKey = targetWork?.id || "line";
      let partial = {};
      try { partial = JSON.parse(doc.front["partial decisions"] || "{}"); } catch {}
      const samePartialWork = !targetWork || !doc.front["partial decisions work"] || doc.front["partial decisions work"] === targetWork.id;
      const groupSize = samePartialWork ? (Number(doc.front["partial decisions"]) || 0) : 0;
      if (!partial || typeof partial !== "object" || Array.isArray(partial)) partial = {};
      const group = [...(Array.isArray(partial[partialKey]) ? partial[partialKey] : (groupSize ? doc.decided.slice(-groupSize) : [])), ...decisions];
      const summary = group.map(d => `${d.text} ${d.answer}`).join("; ");
      const open = doc.steps.find(s => !s.done && s.kind !== "merge" && s.kind !== "orch-review");
      const targetDetailRel = targetWork ? this.stepDetail(project, slug, targetWork) : "";
      const targetDetailFront = targetDetailRel && this.store.exists(project, targetDetailRel) ? F.splitFront(this.store.readText(project, targetDetailRel).text).front : {};
      const explicitTarget = Boolean(stepId || !generic || targetQs.length);
      const targetWho = targetWork?.who && targetWork.who !== "you" ? targetWork.who : "";
      const frontWho = doc.front.who?.replace(/^@/, "") || "";
      const targetAgent = (targetWho ? (explicitTarget ? targetWho : frontWho || targetWho) : extra.chosen?.agent || extra.by || frontWho) || (this.agents ? this.chooseAgent(project, "work") : "");
      const targetPreset = targetWork ? (this.stepPresets.get(`${key}:${targetWork.id}`) || targetDetailFront["saved agent id"] || "") : "";
      const heldNow = this.heldWorks(project, slug);
      const { owner, blocked, canContinue } = this.replyExecution(project, slug, doc, heldNow, targetWork);
      const primaryRun = this.runs.get(key);
      const otherActiveRun = (primaryRun && !primaryRun.stopping && (!targetWork || primaryRun.stepId !== targetWork.id) ? primaryRun : null)
        || heldNow.find(r => !r.stopping && (!targetWork || r.stepId !== targetWork.id))
        || null;
      const boundary = otherActiveRun && doc.steps.find(s => s.id === otherActiveRun.stepId && !s.done);
      const queueBehindActive = Boolean(boundary && (!qsState.byStep.get(boundary.id)?.length || (!generic && targetWork)) && !owner && !this.live.has(key) && !this.orphansOf(project, slug).length && !heldNow.some(run => this.hasPendingPrompt(run)));
      if (heldNow.some(run => this.hasPendingPrompt(run)) || ((generic || !leftForTarget.length) && blocked && !queueBehindActive)) throw failure("BUSY", "Resolve the active Run or its tool prompt before replying.", 409);
      const waitingForComputer = doc.status === "waiting" && doc.front.why === CA.WAITING && (!open || (AGENT_STEPS.has(open.kind) && open.who !== "you"));
      const resumesQuestion = (targetQs.length || decided) && !blocked && (decided || waitingForComputer || (targetWork && (waitingNow || doc.status === "working" || (targetWork.done && doc.status === "done"))));
      let resume = (generic || !leftForTarget.length) && (canContinue || resumesQuestion || queueBehindActive);
      let steered = false;
      let forceFreshDecision = null;
      if (hasAttachments && !generic) throw failure("UNSUPPORTED_ATTACHMENT", "Send attachments with a reply to the Run.", 400);
      if (generic && hasAttachments && owner && (owner.lane || heldNow.length > 1)) throw failure("BUSY", "Queue attachments after the active Runs.", 409);
      const refs = [...(extra.links || [])];
      if (extra.picture) refs.push(F.linkMd(extra.picture.name || "My marks", `../${extra.picture.path}`, "image/png"));
      for (const file of (extra.attachments || []).slice(0, 20)) {
        const to = this.takeFile(project, slug, file);
        refs.push(F.linkMd(path.basename(to), `../${to}`, file.type));
      }
      const askWords = generic ? [summary, reply].filter(Boolean).join("\n\n") : `${extra.via === "personal" ? `${PERSONAL_ASK}: ` : extra.via === "orchestrator" ? `${orchAnswerWords(extra)}: ` : ""}${group.map(d => `${d.text}: ${d.answer}`).join("; ")}`;
      if (resume && owner) {
        const ownerAuto = heldMode(owner);
        if (!extra.replaceSetup && ownerAuto.mode === "continue" && owner.steer && !owner.inputClosed && !refs.length) {
          let timer;
          const message = generic ? [summary && `The person decided: ${summary}`, reply].filter(Boolean).join("\n") : extra.via === "personal" ? `${PERSONAL_ASK} (they can change it on the Line page): ${summary}` : extra.via === "orchestrator" ? `${orchAnswerWords(extra)}: ${summary}` : `The person decided: ${summary}`;
          steered = await Promise.race([owner.steer(message).then(() => true, () => false), new Promise((_, reject) => { timer = setTimeout(() => reject(failure("STEER_TIMEOUT", "Delivery is unconfirmed. Check the active Run.", 409)), STEER_MS); })]).finally(() => clearTimeout(timer));
          readCurrent();
        }
        if (!steered) {
          const now = this.heldWorks(project, slug);
          if (extra.steerOnly) throw failure("STEER_UNAVAILABLE", "That active Run is no longer ready to steer. Refresh and send again.", 409);
          if (now.length !== 1 || now[0] !== owner || this.hasPendingPrompt(owner) || (owner.lane && ownerAuto.mode !== "new") || !(doc.status === "working" || waitingNow)) {
            throw failure("BUSY", "The reply could not be delivered. Resolve the active Run before replying.", 409);
          } else {
            await this.stopHeldAndWait(project, slug, [owner], { userStopped:false });
            if (this.ownerLost()) throw failure("BUSY", "The run owner changed. Refresh before replying.", 409);
            readCurrent();
            if (ownerAuto.mode === "new") forceFreshDecision = ownerAuto;
          }
        }
      }
      if (extra.steerOnly && !steered) throw failure("STEER_UNAVAILABLE", "That active Run is no longer ready to steer. Refresh and send again.", 409);
      if (resume && !steered && !queueBehindActive && this.heldWorks(project, slug).length) throw failure("BUSY", "The owner has not stopped. Check the active Run.", 409);
      const acceptedMd = extra.consumeDraft ? extra.consumeDraft(md) : md;
      const latestDecisions = [...doc.decided, ...decisions];
      const latestQsState = this.lineQuestionsState(project, slug, doc);
      let detailUpdate;
      if (targetWork && targetDetailRel && this.store.exists(project, targetDetailRel) && (generic || targetQs.some(q => q.source === "work"))) {
        const leftIds = new Set(leftForTarget.map(q => q.id));
        const curWorkQs = (latestQsState.byStep.get(targetWork.id) || []).filter(q => q.source === "work");
        const nextWorkQs = generic ? [] : curWorkQs.filter(q => leftIds.has(q.id));
        const entry = this.store.readText(project, targetDetailRel);
        detailUpdate = { md:F.setDetailQuestions(entry.text, nextWorkQs), hash:entry.hash };
      }
      const answeredLineIds = new Set(targetQs.filter(q => q.source === "line" && (generic || answeredSet.has(q))).map(q => q.id));
      const remainingLineQs = latestQsState.lineQuestions
        .filter(q => {
          if (generic) return targetWork ? q.workId !== targetWork.id : Boolean(q.rawWorkId);
          return !answeredLineIds.has(q.id);
        })
        .map(q => ({ ...q, workId:q.rawWorkId || q.workId || q.inlineWorkId || "" }));
      let finalMd = F.setAbove(acceptedMd, F.QUESTIONS, remainingLineQs.length ? F.renderQuestions(remainingLineQs) : null);
      // What the Personal agent answered stays apart from Decided by you, which is only ever the person's own (personal.js).
      if (decisions.length && (extra.via === "personal" || (extra.via === "orchestrator" && !extra.personSaid))) {
        const kept = String(F.sectionText(finalMd, F.ANSWERED) || "").split("\n").filter(l => l.startsWith("- "));
        finalMd = F.setAbove(finalMd, F.ANSWERED, [...kept, ...decisions.map(d => `- ${d.text} **${d.answer}**`)].join("\n"));
      } else if (decisions.length) finalMd = F.setAbove(finalMd, F.DECIDED, latestDecisions.map(d => `- ${d.text} **${d.answer}**`).join("\n"));
      const createAsk = Boolean(generic || ((extra.fromWatch || !steered) && resume && !leftForTarget.length && askWords));
      const ask = createAsk ? F.askStep({ words:askWords, refs }) : null;
      const beforeStepIds = new Set(doc.steps.map(s => s.id));
      const contKind = targetWork && AGENT_STEPS.has(targetWork.kind) ? targetWork.kind : "work";
      if (resume && !steered && queueBehindActive && otherActiveRun) {
        finalMd = F.updateSteps(finalMd, steps => {
          if (targetWork) {
            const tw = steps.find(s => s.id === targetWork.id);
            if (tw && !tw.done) tw.done = true;
          }
          const afterIdx = steps.findIndex(s => s.id === otherActiveRun.stepId && !s.done);
          if (afterIdx >= 0) queueBehind(steps, afterIdx, ask, targetAgent, otherActiveRun.agent, { kind:contKind, replaces:targetWork?.id || "", since:otherActiveRun.started });
          else beforeOpenMerge(steps, ...(ask ? [ask] : []), F.workStep({ kind:contKind, who:targetAgent, replaces:targetWork?.id || "" }));
        });
      } else if (resume && !steered) {
        if (targetWork) {
          finalMd = F.carryOn(finalMd, targetAgent, { afterAsks:false, reply:ask, stepId:targetWork.id });
        } else if (open) {
          finalMd = F.carryOn(finalMd, targetAgent, { afterAsks:false, reply:ask });
        } else {
          if (ask) finalMd = F.insertAsk(finalMd, ask);
        }
        const steps = F.parseLine(finalMd).steps;
        if (!openSteps(steps).length) finalMd = F.updateSteps(finalMd, items => beforeOpenMerge(items, F.workStep({ kind:contKind, who:targetAgent, replaces:targetWork?.id || "" })));
      } else if (ask && steered) {
        finalMd = F.updateSteps(finalMd, steps => {
          const at = steps.findIndex(step => step.id === owner.stepId);
          if (at >= 0) steps.splice(at, 0, ask);
        });
      } else if (ask) {
        finalMd = F.insertAsk(finalMd, ask);
      }
      if (group.length || groupSize || doc.front["partial decisions work"]) {
        const keepPartial = !generic && leftForTarget.length > 0;
        if (keepPartial) partial[partialKey] = group; else delete partial[partialKey];
        finalMd = F.setFront(finalMd, {
          "partial decisions":Object.keys(partial).length ? JSON.stringify(partial) : null,
          "partial decisions work":null,
        });
      }
      const writtenDoc = F.parseLine(finalMd);
      const added = resume && !steered
        ? (writtenDoc.steps.findLast(s => !s.done && !beforeStepIds.has(s.id) && F.AGENT_LIKE(s) && (!targetWork || s.replaces === targetWork.id))
           || writtenDoc.steps.findLast(s => !s.done && !beforeStepIds.has(s.id) && F.AGENT_LIKE(s))
           || null)
        : null;
      if (added) {
        this.pinSettings(project, slug, added, targetWork, extra.chosen);
        const previous = targetPreset && this.presets?.get(targetPreset);
        const preset = extra.chosen?.agent === added.who ? extra.chosen.id : targetWho === added.who && (!previous || previous.agent === added.who) && targetPreset;
        if (preset) this.stepPresets.set(`${key}:${added.id}`, preset);
      }
      this.writeDoc(project, slug, resume ? F.setFront(finalMd, { status:"working", why:null }) : finalMd, { baseHash:F.hashText(md) });
      if (detailUpdate) this.store.writeText(project, targetDetailRel, detailUpdate.md, { baseHash:detailUpdate.hash });
      if (added) {
        if (targetWork) this.orchestrator?.inheritAssignment?.(project, slug, targetWork.id, added.id, { agent:added.who });
        const directNewAsks = F.asksFor(writtenDoc.steps, { ...added, replaces:"" });
        const isCanvasReply = Boolean(extra.canvas || directNewAsks.some(a => Boolean(a.canvas?.path)));
        const hasNewWorkflowPick = Boolean(extra.workflow || directNewAsks.some(a => Boolean(a.workflowPick)));
        const targetFrontForWf = targetDetailRel && this.store.exists(project, targetDetailRel)
          ? F.splitFront(this.store.readText(project, targetDetailRel).text).front
          : null;
        const wfAnswerPatch = (!isCanvasReply && !hasNewWorkflowPick)
          ? WorkflowRun.inheritWorkflowExecution(targetFrontForWf, { reason:"answer" })
          : null;
        if (forceFreshDecision || wfAnswerPatch) {
          const detRel = F.detailPath(slug, added.id);
          const seeded = this.store.exists(project, detRel)
            ? this.store.readText(project, detRel).text
            : F.initialDetail({ slug, title:writtenDoc.title || slug, label:added.label, who:added.who || targetAgent, started:F.nowLabel(), asks:F.asksFor(writtenDoc.steps, added) });
          this.store.writeText(project, detRel, F.setFront(seeded, {
            ...(forceFreshDecision ? { "continued from work":targetWork?.id || owner.stepId, "task id":randomUUID(), "task mode":"new", "task why":forceFreshDecision.why } : {}),
            ...(wfAnswerPatch || {}),
          }));
        }
      }
      this.markSeen(project, slug);
      this.activity.add(project, slug, { kind:"note", text:generic ? `You replied: ${clip(reply, 300)}` : `${extra.via === "personal" ? "Your Personal agent answered" : extra.via === "orchestrator" ? orchAnswerWords(extra) : "You decided"}: ${clip(decisions.map(d => d.answer).join("; "), 300)}`, step:targetWork?.id || open?.id || "" });
      if (extra.via !== "personal" && extra.via !== "orchestrator" && !generic) for (const q of answeredSet) this.personal?.remember(q.text, (q.options || []).map(String), pickedVal.get(q), `${doc.title || slug}${targetWork ? ` · ${targetWork.label}` : ""}`);

      this.sync(project);
      const mode = steered ? "steered"
        : (resume && queueBehindActive) ? "queued"
        : resume ? await this.continueReply(project, slug, added?.id || openSteps(writtenDoc.steps)[0]?.id)
        : "recorded";
      return { ok:true, steered, mode };
    });
  }
  hasPendingPrompt(run) {
    return Boolean(run?.pendingRequests?.size || run?.asking?.isSecret || run?.asking?.approval || run?.asking?.requestType === "approval");
  }
  replyExecution(project, slug, doc, active = this.heldWorks(project, slug), targetWork = null) {
    const open = doc.steps.find(step => !step.done && step.kind !== "merge" && step.kind !== "orch-review");
    const author = doc.questions[0]?.explicitAuthor;
    const sameAuthor = author && doc.questions.every(q => q.explicitAuthor === author);
    const owners = active.filter(run => !run.stopping && (targetWork ? run.stepId === targetWork.id : active.length === 1 ? run.stepId === open?.id :
      sameAuthor && run.agent === author && doc.steps.some(step => !step.done && step.id === run.stepId)));
    const owner = owners.length === 1 ? owners[0] : null;
    const blocked = Boolean(active.some(run => this.hasPendingPrompt(run)) || this.live.has(this.key(project, slug)) ||
      this.orphansOf(project, slug).length || (active.length && !owner) ||
      (owner && (!owner.steer || owner.inputClosed) && (owner.lane || active.length > 1)));
    return { owner, blocked, canContinue:!blocked && (this.isWaitingForReply(doc) || Boolean(owner && doc.status === "working")) };
  }
  isWaitingForReply(doc, openQuestions = null) {
    if (!doc || doc.status !== "waiting") return false;
    const why = String(doc.front.why || "");
    if (why === F.NOT_SENT || why === CA.WAITING || /^Out of credits/i.test(why) || /^Working on /i.test(why)) return false;
    // Waiting for a model to be back within its usage, not for you.
    if (Autopilot.waitsForModel(doc.front)) return false;
    const hasQs = Array.isArray(openQuestions) ? openQuestions.length > 0 : doc.questions.length > 0;
    const wfState = String(doc.front["workflow state"] || "").trim().toLowerCase();
    // A workflow paused at its round/budget limit (or waiting on a quota retry) is not awaiting a question reply:
    // sending a new request should start a new request instead of replying to the last reviewer step.
    if (wfState === "paused" && !hasQs) return false;
    if (wfState === "waiting" && Boolean(doc.front["workflow retry"]) && !hasQs) return false;
    const openStep = doc.steps.find(s => !s.done && s.kind !== "merge" && s.kind !== "orch-review");
    if (openStep && (!AGENT_STEPS.has(openStep.kind) || openStep.who === "you")) return false;
    if (!openStep && !hasQs && !why.trim() && doc.steps.some(F.isUnsent) && !doc.steps.some(F.AGENT_LIKE)) return false;
    return true;
  }
  // The agent set the Topic waiting itself, after its work ran: it has a question for you, not a step of yours to do.
  stoppedToAsk(doc, project = null, slug = "") {
    if (!this.isWaitingForReply(doc)) return false;
    const step = doc.steps.find(s => !s.done && s.kind !== "merge" && s.kind !== "orch-review");
    if (!step || !AGENT_STEPS.has(step.kind) || step.who === "you") return false;
    const hasQs = project && slug ? this.lineQuestionsState(project, slug, doc).allQuestions.length > 0 : doc.questions.length > 0;
    return Boolean(step.took || hasQs || String(doc.front.why || "").trim() || (project && slug && this.store.exists(project, this.stepDetail(project, slug, step))));
  }
  markSeen(project, slug, doc = null, batch = null) {
    const seen = (this.seen[project.id] ||= {}), parsed = doc || this.parsedDoc(project, slug);
    const fps = (this.docFingerprints ||= new WeakMap());
    let fp = fps.get(parsed);
    if (!fp) { const now = F.topicFingerprint(parsed); fp = { now, json:JSON.stringify(now) }; fps.set(parsed, fp); }
    // Looked at for every line every three seconds: the file is written only when something in it changed.
    const prev = seen[slug];
    if (prev && (prev === fp.now || JSON.stringify(prev) === fp.json)) return;
    seen[slug] = fp.now;
    if (batch) batch.seen = true;
    else writeAtomic(this.seenFile, JSON.stringify(this.seen));
  }
  // Notices new words in a Topic, wherever they came from. Only words you saved here in PenEcho (`wake`) go to an agent: the folder watcher
  // also sees what sync, another computer or an agent's own app wrote, and PenEcho never starts work by itself (owner, PE-497).
  async pickUp(project, slug, { wake = false, prefetched = null, batch = null } = {}) {
    // Only compared with the file as read again before anything is written, so it may be what is known of the file (store.js TRUST_MS).
    const before = prefetched || this.store.readText(project, L.linePath(slug), { trust:true }), beforeMd = before.text, beforeHash = before.hash;
    // The line's file parsed, as parsedDoc gives it, from the same look at the file.
    const doc = before.doc || (before.doc = F.parseLine(beforeMd)), seen = this.seen[project.id]?.[slug];
    let checkedAsync = false;
    // You deleted the only thing it was waiting on from the Markdown.
    if (doc.front.why === F.NOT_SENT && doc.status !== "ready" && !ARCHIVED.has(doc.status) && !this.hasPendingWork(project, slug, doc)) {
      checkedAsync = true;
      const br = await this.branchReadyState(project, doc);
      if (this.ownerLost()) return false;
      const latestMd = this.readDoc(project, slug), latestDoc = F.parseLine(latestMd);
      if (F.hashText(latestMd) === beforeHash && !this.hasPendingWork(project, slug, latestDoc) && !this.hasActiveOwner(project, slug)) {
        if (br.ready) await this.setStatus(project, slug, "ready", { why:br.why });
        else if (!br.unknown) await this.setStatus(project, slug, latestDoc.steps.length ? "done" : NOTES, { why:null });
      }
    }
    if (this.ownerLost()) return false;
    // Re-read after any async Git check and fingerprint the exact revision processed so a newly arrived Ask is never silently marked seen.
    const currentDoc = checkedAsync ? this.parsedDoc(project, slug) : doc;
    if (!seen?.asks || !wake) { this.markSeen(project, slug, currentDoc, batch); return false; }
    // An Ask marked Not sent wakes nobody. It goes to an agent when you send it.
    const sent = currentDoc.asks.filter(F.isSentAsk), fresh = sent.filter(a => !seen.asks.includes(F.hashText(a.text)));
    this.markSeen(project, slug, currentDoc);
    if (!fresh.length) return false;
    // Words changed in place are not at the end, so the agent is told what they now say.
    if (sent.length <= seen.asks.length) this.notes.set(this.key(project, slug), `They changed what they asked. It now reads:\n${fresh.map(a => a.text).join("\n\n")}`);
    if (project.autoWake !== false) await this.handOn(project, slug);
    else this.sync(project);
    return true;
  }
  // Saying something sends the work back to the agent by itself, the way a follow-up does in a chat.
  async handOn(project, slug) {
    const key = this.key(project, slug);
    // Its conversation is busy elsewhere, so this waits for its turn to finish.
    if (this.live.has(key)) { this.handBack.add(key); this.sync(project); return; }
    let md = this.readDoc(project, slug);
    const doc = F.parseLine(md);
    let carriedFrom = null;
    switch (doc.status) {
      case "ready": case NOTES: case "done": break;
      case "stopped": await this.endStopped(project, slug, doc); md = this.readDoc(project, slug); break;
      case "waiting": {
        if (String(doc.front["workflow state"] || "").trim().toLowerCase() === "paused" && !this.lineQuestionsState(project, slug, doc).allQuestions.some(q => !q.ticked)) {
          WorkflowRun.settlePausedForNewAsk(this, project, slug);
          md = this.readDoc(project, slug);
          break;
        }
        if (!this.isWaitingForReply(doc)) { this.sync(project); return; }
        const step = doc.steps.find(s => !s.done && s.kind !== "merge" && s.kind !== "orch-review"), who = doc.front.who?.replace(/^@/, "") || "";
        if (step?.wait && step.took && doc.steps[doc.steps.indexOf(step) + 1]?.kind === "ask") {
          carriedFrom = step;
          md = F.answerWait(md, who);
        } else if (step && this.stoppedToAsk(doc, project, slug)) {
          carriedFrom = step;
          md = F.carryOn(md, who);
        }
        break;
      }
      default: this.sync(project); return;
    }
    const now = F.parseLine(md).steps;
    const trailingAuto = !openSteps(now).length && !wantsWork(now) && now.some((s, idx) => s.kind === "ask" && F.isSentAsk(s) && s.autoPick && !now.slice(idx + 1).some(F.AGENT_LIKE));
    if (!openSteps(now).length && !wantsWork(now)) md = F.updateSteps(md, steps => beforeOpenMerge(steps, F.workStep({ who:trailingAuto ? "" : (doc.front.who?.replace(/^@/, "") || this.chooseAgent(project, "work")) })));
    md = F.setFront(md, { status:"working", why:null, commit:null, landed:null, finished:null });
    this.writeDoc(project, slug, md);
    if (carriedFrom) {
      const beforeIds = new Set(doc.steps.map(s => s.id));
      const updated = F.parseLine(this.readDoc(project, slug));
      const added = updated.steps.find(s => !beforeIds.has(s.id) && F.AGENT_LIKE(s) && !s.done);
      if (added) {
        const prevPreset = this.stepPresets.get(`${key}:${carriedFrom.id}`) || "";
        if (prevPreset) this.stepPresets.set(`${key}:${added.id}`, prevPreset);
        this.orchestrator?.inheritAssignment?.(project, slug, carriedFrom.id, added.id, { agent:added.who });
      }
    }
    // The Line is already marked working on disk; a status-block refresh that collides (CONFLICT) must not strand it with no Work started.
    try { this.sync(project); } catch (error) { if (error?.code !== "CONFLICT") throw error; }
    await this.next(project, slug);
  }
};
