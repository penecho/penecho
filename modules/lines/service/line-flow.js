"use strict";
// From one Work to the next: starting, stopping on a question, finishing.
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const Git = require("../../../packages/platform/git.js");
const CA = require("../../projects/computer-asks.js");
const { failure, clip } = require("../../projects/store.js");
const WorkflowRun = require("../../workflows/workflow-run.js");
const { NOT_STARTED } = require("./stop-notes.js");
const { AGENT_STEPS, ARCHIVED, beforeOpenMerge, openSteps, wantsWork } = require("./steps.js");

module.exports = class LineFlow {
  createNote(project, { title, template = [], text = "" }) {
    const name = clip(title, 120).trim() || "Untitled Topic";
    const slug = this.freeSlug(project, F.slugify(name));
    const sections = (Array.isArray(template) ? template : []).slice(0, 12).map(h => `## ${clip(h, 80)}\n\n`).join("");
    const body = clip(text, 200000).trim();
    this.store.writeText(project, L.linePath(slug), `# ${name}\n\n${body ? `${body}\n\n` : ""}${sections}`);
    this.sync(project);
    return { path:L.linePath(slug) };
  }
  // ---------- Moving a Topic along ----------
  // `questions`: the open questions the caller just counted, so the bot's notice does not read the Task's Runs again.
  async setStatus(project, slug, status, { why = null, questions } = {}) {
    if (this.ownerLost()) return;
    const previous = this.readDoc(project, slug);
    this.writeDoc(project, slug, F.setFront(previous, { status, why }));
    if (["waiting","ready","stopped"].includes(status)) this.botNotice(project, slug, previous, status, { questions, why });
    if (ARCHIVED.has(status) && this.browserWorkspace && project?.id && slug) {
      void this.browserWorkspace.dispatch({ action:"close_window", conversationId:`${project.id}/${slug}` }, { fromUi:true }).catch(() => {});
    }
    this.sync(project, why === F.NOT_SENT ? { changedLine:slug } : {});
  }
  clearNoAutoDrain(project, slug) {
    const key = this.key(project, slug);
    this.noAutoDrain.delete(key);
    const md = this.readDoc(project, slug);
    if (F.parseLine(md).front["no auto drain"]) {
      this.writeDoc(project, slug, F.setFront(md, { "no auto drain":null }));
    }
  }
  async begin(project, slug, { step:requestedStep = "", beforeLaunch = null, fastAck = false } = {}) {
    this.startRuntime();
    beforeLaunch?.();
    const key = this.key(project, slug);
    const isHumanStep = s => Boolean(s && (!AGENT_STEPS.has(s.kind) || s.who === "you"));
    if (this.orphansOf(project, slug).length) {
      throw failure("BUSY", "An agent from an earlier PenEcho is still running on this Task. Stop it first, or wait for it to finish.", 409);
    }
    if (this.isStoppingLine(project, slug)) {
      throw failure("BUSY", "This Task is still stopping. Wait for its agent processes to finish before starting again.", 409);
    }
    if (!requestedStep && this.hasActiveOwner(project, slug)) {
      throw failure("BUSY", "This Task is still running or stopping. Wait for its agent to finish before starting again.", 409);
    }
    let doc = F.parseLine(this.readDoc(project, slug));
    if (!requestedStep && /^(?:yes|true)$/i.test(String(doc.front.orchestrator || "")) && !doc.steps.some(F.AGENT_LIKE)) {
      const pending = doc.steps.filter(F.isUnsent);
      if (pending.length === 1) {
        await this.runUnsent(project, slug, { step:pending[0].id });
        const afterDoc = F.parseLine(this.readDoc(project, slug));
        const stepId = this.runs.get(key)?.stepId || openSteps(afterDoc.steps).find(F.AGENT_LIKE)?.id || [...afterDoc.steps].reverse().find(F.AGENT_LIKE)?.id || "";
        return { step:stepId };
      }
    }
    if (doc.status === "not-started" && doc.front.orchestrator === "yes" && doc.front["initial preset"]) {
      this.pickPreset(project, slug, this.presetPicks.get(key) || doc.front["initial preset"]);
    }
    // One specific Work: a stopped one runs again (per-lane Retry, even while other Works run), and one waiting its turn starts now
    // beside the Work that is running, in a conversation of its own, instead of waiting for that Work to finish.
    if (requestedStep) {
      const target = doc.steps.find(s => s.id === String(requestedStep) && F.AGENT_LIKE(s));
      if (!target) throw failure("NOT_FOUND", "That Run is not on this Task any more.", 404);
      if (isHumanStep(target)) {
        throw failure("HUMAN_STEP", `${target.label} is yours to do and cannot be run by an agent.`, 409);
      }
      if (this.heldWorks(project, slug).some(r => r.stepId === target.id)) {
        throw failure("BUSY", "That Run is already running or stopping.", 409);
      }
      if (!target.done) {
        const liveIds = new Set([...(this.live.get(key)?.values() || [])].map(entry => entry.stepId).filter(Boolean));
        const liveWork = this.liveAppWork(project, slug, doc.steps);
        if (liveWork?.step) liveIds.add(liveWork.step.id);
        const started = target.took || target.off || this.runs.get(key)?.stepId === target.id || liveIds.has(target.id)
          || this.appOwner(project, slug, target.id) || this.store.exists(project, this.stepDetail(project, slug, target));
        // Waiting behind another Work: start it now in a lane, so the running Work carries on untouched.
        if (!started) {
          if (!this.hasActiveOwner(project, slug)) {
            throw failure("NOT_QUEUED", "This Run is not waiting behind another one. Start the Task instead.", 409);
          }
          beforeLaunch?.();
          await this.launch(project, slug, target, doc, { lane:true, beforeLaunch });
          this.sync(project);
          return { step:target.id, parallel:true };
        }
      }
      if (!target.done || target.off !== "stopped") {
        throw failure("NOT_STOPPED", "Only a stopped or waiting Run can be started by step id.", 409);
      }
      beforeLaunch?.();
      const rel = F.detailPath(slug, target.id);
      if (this.store.exists(project, rel)) {
        this.store.writeText(project, rel, F.setSection(this.store.readText(project, rel).text, "Stopped", null));
      }
      this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => {
        const s = steps.find(x => x.id === target.id);
        if (s) { s.done = false; s.off = ""; }
      }));
      const nextDoc = F.parseLine(this.readDoc(project, slug)), nextStep = nextDoc.steps.find(s => s.id === target.id);
      const otherOpen = openSteps(nextDoc.steps).some(s => s.id !== target.id);
      const isParallel = this.heldWorks(project, slug).length > 0 || this.live.has(key) || doc.status !== "stopped" || otherOpen;
      if (!isParallel && nextStep) {
        // Clear the discard hold ONLY after all validation passes and we are admitting a primary start.
        this.clearNoAutoDrain(project, slug);
        this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { status:"working", why:null }));
        await this.launch(project, slug, nextStep, F.parseLine(this.readDoc(project, slug)), { lane:false, resume:true, beforeLaunch });
      } else if (nextStep) {
        await this.launch(project, slug, nextStep, nextDoc, { lane:true, resume:true, beforeLaunch });
      }
      this.sync(project);
      return { step:target.id };
    }
    let targetStepId = "", replacedFromId = "";
    if (doc.status === "stopped") {
      await this.endStopped(project, slug, doc);
      doc = F.parseLine(this.readDoc(project, slug));
      // A manually stopped Line has its last Work marked [x] stopped and no open step; Retry adds a fresh Work bound to its original Ask, preset and task id.
      if (!openSteps(doc.steps).length && !wantsWork(doc.steps)) {
        const lastStopped = [...doc.steps].reverse().find(s => F.AGENT_LIKE(s) && s.off === "stopped" && !isHumanStep(s));
        if (lastStopped) {
          const who = lastStopped.who && lastStopped.who !== "you" ? lastStopped.who : doc.front.who?.replace(/^@/, "") || this.chooseAgent(project, lastStopped.kind);
          const beforeIds = new Set(doc.steps.map(s => s.id));
          this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => beforeOpenMerge(steps, F.workStep({ kind:lastStopped.kind, who, replaces:lastStopped.id }))));
          const updated = F.parseLine(this.readDoc(project, slug));
          const added = updated.steps.find(s => !beforeIds.has(s.id) && F.AGENT_LIKE(s) && !s.done);
          if (added) {
            targetStepId = added.id;
            replacedFromId = lastStopped.id;
            const prevDetailRel = this.stepDetail(project, slug, lastStopped);
            const prevFront = this.store.exists(project, prevDetailRel) ? F.splitFront(this.store.readText(project, prevDetailRel).text).front : {};
            const prevPreset = this.stepPresets.get(`${key}:${lastStopped.id}`) || prevFront["saved agent id"] || "";
            if (prevPreset) this.stepPresets.set(`${key}:${added.id}`, prevPreset);
            if (prevFront["task id"]) {
              const detailRel = F.detailPath(slug, added.id);
              const seeded = F.initialDetail({ slug, title:updated.title || slug, label:added.label, who, started:F.nowLabel(), asks:F.asksFor(updated.steps, added) });
              this.store.writeText(project, detailRel, F.setFront(seeded, { "task id":prevFront["task id"], "task mode":"continue", "task continued from":lastStopped.id, "task why":"Retry of stopped Work" }));
            }
          }
        }
      }
    }
    beforeLaunch?.();
    const openBefore = openSteps(F.parseLine(this.readDoc(project, slug)).steps);
    if (!targetStepId && openBefore.length && !isHumanStep(openBefore[0])) targetStepId = openBefore[0].id;
    // Clear the discard hold ONLY after validation succeeds and we are actually starting the Line.
    this.clearNoAutoDrain(project, slug);
    this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { status:"working", why:null }));
    await this.next(project, slug, { beforeLaunch, fastAck });
    if (!targetStepId) {
      const afterDoc = F.parseLine(this.readDoc(project, slug));
      targetStepId = this.runs.get(key)?.stepId || openSteps(afterDoc.steps).find(F.AGENT_LIKE)?.id || [...afterDoc.steps].reverse().find(F.AGENT_LIKE)?.id || "";
    }
    return { step:targetStepId, ...(replacedFromId ? { replaced:replacedFromId } : {}) };
  }
  // A Work that started and stopped, with words of yours sent after it: those words get a new Work of their own, under them, which carries on the same conversation.
  // The stopped one stays where it ended, greyed out, with why it stopped. A Work that stopped before it started is simply the one that runs.
  async endStopped(project, slug, doc) {
    const open = this.startedStopped(project, slug, doc);
    if (!open) return;
    // Walk backwards so consecutive Asks share the disposition of the Work that answered them.
    let answered = false, superseded = false;
    for (let i = doc.steps.length - 1; i > open.index; i--) {
      const step = doc.steps[i];
      if (F.AGENT_LIKE(step)) answered = step.done;
      if (F.isSentAsk(step) && !answered) { superseded = true; break; }
    }
    if (!superseded) return;
    this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => { const s = steps.find(x => x.id === open.id); if (s) { s.done = true; s.off = "ended"; } }));
  }
  startedStopped(project, slug, doc) {
    const open = openSteps(doc.steps)[0];
    return doc.status === "stopped" && open && F.AGENT_LIKE(open) && this.store.exists(project, F.detailPath(slug, open.id)) ? open : null;
  }
  // `start:false` only brings the line's status up to date: work nobody asked PenEcho to start waits as Not started (PE-497).
  // `at` is when the last work really ended, for a line that finishes with it.
  async next(project, slug, { start = true, at = 0, beforeLaunch = null, fastAck = false } = {}) {
    const key = this.key(project, slug);
    if (this.advancing.has(key)) {
      const pending = this.advanceAgain.get(key);
      this.advanceAgain.set(key, { start:start || Boolean(pending?.start), at:Math.max(at, pending?.at || 0), beforeLaunch:beforeLaunch || pending?.beforeLaunch || null, fastAck:fastAck || Boolean(pending?.fastAck) });
      return;
    }
    this.advancing.add(key);
    try { await this.advance(project, slug, { start, at, beforeLaunch, fastAck }); }
    finally { this.advancing.delete(key); }
    const pending = this.advanceAgain.get(key);
    this.advanceAgain.delete(key);
    if (pending) await this.next(project, slug, pending);
  }
  async advance(project, slug, { start = true, at = 0, beforeLaunch = null, fastAck = false } = {}) {
    if (this.ownerLost()) return;
    const key = this.key(project, slug);
    if (this.heldWorks(project, slug).length || this.orphansOf(project, slug).length || this.live.has(key) || this.conversations?.shared?.hasLiveLineOwner?.(project, slug)) return;
    let md = this.readDoc(project, slug), doc = F.parseLine(md);
    if (doc.status !== "working") return;
    // Consume the no-auto-drain hold ONLY here at actual queue admission (after all sibling lanes have finished).
    const heldDrain = this.noAutoDrain.delete(key) || /^(?:yes|true)$/i.test(String(doc.front["no auto drain"] || ""));
    if (doc.front["no auto drain"]) {
      md = F.setFront(md, { "no auto drain":null });
      this.writeDoc(project, slug, md);
      doc = F.parseLine(md);
    }
    if (heldDrain && project.autoWake === false) start = false;
    // A Work a conversation in another app has is done there: PenEcho never puts a second agent on it. Once that conversation is quiet, its reply ends it (PE-503).
    const isHumanStep = s => Boolean(s && (!AGENT_STEPS.has(s.kind) || s.who === "you"));
    const first = openSteps(doc.steps)[0], owner = first && !isHumanStep(first) ? this.appOwner(project, slug, first.id) : null;
    if (owner) {
      const once = `${this.key(project, slug)}:${first.id}`;
      if (owner.active || this.conversations.isActive(owner) || this.endingInApp.has(once)) return;
      this.endingInApp.add(once);
      try { await this.conversationQuiet(project, owner); } finally { this.endingInApp.delete(once); }
      return;
    }
    // Works running alongside (lanes) are not the line's to start again; while one runs, the line is not finished.
    const alongside = this.laneSteps(project, slug), free = steps => openSteps(steps).filter(s => !alongside.has(s.id));
    const nextOpen = free(doc.steps)[0];
    if (!start && (wantsWork(doc.steps) || (nextOpen && !isHumanStep(nextOpen)))) { await this.setStatus(project, slug, "not-started", { why:NOT_STARTED }); return; }
    // Words with nothing done after them get a new piece of work, for whoever has this Topic now.
    if (wantsWork(doc.steps)) {
      const who = doc.front.who?.replace(/^@/, "") || this.chooseAgent(project, "work");
      md = F.updateSteps(md, steps => beforeOpenMerge(steps, F.workStep({ who })));
      this.writeDoc(project, slug, md);
      doc = F.parseLine(md);
    }
    const step = free(doc.steps)[0];
    if (!step && alongside.size) return;
    // Nothing merges by itself. Changes wait on their branch until you choose to merge them.
    if (!step) {
      if (await this.checkMerged(project, slug)) return;
      if (this.ownerLost()) return;
      const creditHold = doc.asks.some(s => F.isUnsent(s) && s.held?.reason === "credits");
      if (creditHold) { await this.setStatus(project, slug, "waiting", { why:"Out of credits" }); return; }
      const prePendingQs = this.lineQuestionsState(project, slug, doc).allQuestions.filter(q => !q.ticked);
      if (prePendingQs.length) {
        await this.setStatus(project, slug, "waiting", { why:doc.front.why || prePendingQs[0].text || "Your answer", questions:prePendingQs });
        this.personalEnd(project, slug);
        return;
      }
      // Workflows (workflow-run.js): advance to the next step after a Work finishes.
      if (await WorkflowRun.due(this, project, slug, doc)) return;
      // A Challenger the person chose steps in now, once: the Work is done, and so are its sub-lines.
      if (await this.challenge(project, slug, doc)) return;
      const g = this.lineGit(project, doc);
      const code = this.codePath(g), branch = doc.front.branch;
      // You asked for a merge and Git does not show it yet. What the agent said is on its Work.
      if (doc.front["merge into"]) { await this.setStatus(project, slug, "ready", { why:`Not merged into ${doc.front["merge into"]} yet` }); return; }
      const ahead = code && branch ? await Git.aheadCount(code, doc.front.base || this.trunkOf(g), branch) : 0;
      if (this.ownerLost()) return;
      if (ahead) { await this.setStatus(project, slug, "ready"); return; }
      // A request that changed no code, such as a question, has no branch to keep. A branch PenEcho did not make is not its to remove.
      if (code && branch && !doc.front.source && this.isOwnBranch(slug, branch)) {
        await Git.removeWorktree(code, this.worktreeFor(project, slug));
        if (this.ownerLost()) return;
        await Git.deleteBranch(code, branch);
      }
      if (this.ownerLost()) return;
      if (doc.steps.some(s => !s.done && s.kind === "merge")) this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => { const at = steps.findIndex(s => !s.done && s.kind === "merge"); if (at >= 0) steps.splice(at, 1); }));
      // An assignment may have arrived during the Git checks above. Reconsider it before finishing.
      const current = F.parseLine(this.readDoc(project, slug));
      if (current.status !== "working" || this.heldWorks(project, slug).length || this.orphansOf(project, slug).length || this.live.has(this.key(project, slug))) return;
      if (openSteps(current.steps).some(s => s.kind !== "merge") || wantsWork(current.steps)) { await this.next(project, slug, { start, at }); return; }
      const pendingQs = this.lineQuestionsState(project, slug, current).allQuestions.filter(q => !q.ticked);
      if (pendingQs.length) {
        await this.setStatus(project, slug, "waiting", { why:current.front.why || pendingQs[0].text || "Your answer", questions:pendingQs });
        this.personalEnd(project, slug);
        return;
      }
      await this.finish(project, slug, at);
      return;
    }
    if (step.kind === "deliver") {
      this.writeDoc(project, slug, F.updateSteps(md, steps => { steps[step.index].done = true; steps[step.index].took = F.nowLabel(at ? new Date(at) : undefined); }));
      await this.finish(project, slug, at);
      return;
    }
    if (isHumanStep(step)) { await this.setStatus(project, slug, "waiting", { why:`${step.label} is yours to do` }); return; }
    // Deterministic <5 ms Grill Fast-Pass: skip Step 1 when the chosen workflow's Grill gate is already satisfied.
    if (await WorkflowRun.tryFastPassGrill(this, project, slug, doc, step)) return;
    await this.launch(project, slug, step, doc, { beforeLaunch, fastAck });
  }
  botNotice(project, slug, previous, status, { questions, why, step, work } = {}) {
    try {
      const doc = F.parseLine(previous);
      if (doc.status === status || doc.front["orchestrated by"] || doc.front["orchestrated by slug"] || !doc.steps.some(F.AGENT_LIKE)) return;
      if (status === "waiting") {
        const w = String(why || "").trim();
        if (w === F.NOT_SENT || w === CA.WAITING || /^Out of credits/i.test(w) || /^Waiting for an available model/i.test(w) || /^Working on /i.test(w)) return;
      }
      this.botWatcher?.notice({ project,slug,status,title:doc.title,doc,...(Array.isArray(questions) ? { questions } : {}),...(step ? { step } : {}),...(work ? { work } : {}),...(why ? { why } : {}) });
    } catch { /* A notification must not interrupt the run. */ }
  }
  // A running agent stopped on questions or an approval (addPendingRequest): the bot shows it at once, though the Task's status stays "working".
  // Not for a sub-Line (its Orchestrator answers) or anything secret. One parse of the Task, no Run file read.
  botAsked(project, slug, run, req) {
    try {
      if (!this.botWatcher || !run?.pendingRequests?.has(String(req?.id)) || req.isSecret) return;
      const isApproval = req.requestType === "approval" || Boolean(req.approval);
      const questions = Array.isArray(req.questions) ? req.questions : [];
      if (questions.some(q => q.isSecret)) return;
      if (!isApproval && !questions.length) return;
      if (this.isOrchOwnedSubLine(project, slug)) return;
      const doc = F.parseLine(this.readDoc(project, slug));
      if (doc.front["orchestrated by"] || doc.front["orchestrated by slug"]) return;
      if (isApproval) {
        const q0 = questions[0];
        const options = (Array.isArray(req.options) && req.options.length ? req.options
          : Array.isArray(q0?.options) && q0.options.length ? q0.options
          : ["Allow", "Deny"]).map(o => o?.label || String(o));
        const optionValues = (Array.isArray(req.optionValues) && req.optionValues.length ? req.optionValues
          : Array.isArray(q0?.optionValues) && q0.optionValues.length ? q0.optionValues
          : options.map(o => String(o).toLowerCase())).map(String);
        const toolName = String(req.toolName || "");
        const toolInput = String(req.toolInput || "");
        this.botWatcher.notice({
          project, slug, status:"waiting", title:doc.title, doc,
          requestId:String(req.id), work:run.stepId || "",
          approval:true, toolName, toolInput, options, optionValues,
          ...(q0?.text ? { question:{ id:q0.id || `approve-${req.id}`, text:q0.text, options } } : {}),
        });
        return;
      }
      this.botWatcher.notice({ project,slug,status:"waiting",title:doc.title,doc,questions,requestId:String(req.id),work:run.stepId || "" });
    } catch { /* A notification must not interrupt the run. */ }
  }
  async finish(project, slug, at = 0) {
    if (this.ownerLost()) return;
    const previous = this.readDoc(project, slug);
    const md = F.setFront(previous, { status:"done", why:null, finished:F.nowLabel(at ? new Date(at) : undefined) });
    this.writeDoc(project, slug, md);
    this.sync(project, { changedLine:slug });
    this.botNotice(project, slug, previous, "done");
    // The Personal agent may have learned something from what the person wrote and chose here. Nothing waits for it.
    try { this.personalLearn(project, slug); } catch { /* An extra too. */ }
  }
};
