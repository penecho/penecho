"use strict";
// Sending an Ask, holding it while the Line is busy, and letting it go.
const { randomUUID } = require("node:crypto");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const Git = require("../../../packages/platform/git.js");
const CA = require("../../projects/computer-asks.js");
const { failure, clip } = require("../../projects/store.js");
const { retryRow } = require("../../agents/activity.js");
const WorkflowRun = require("../../workflows/workflow-run.js");
const Autopilot = require("../../workflows/autopilot.js");
const { ARCHIVED, offMainDoc, openSteps, savedAskPreset, setupOf } = require("./steps.js");
const { heldMode } = require("./prompts.js");
const { LINE_BEAT_MS, STEER_MS } = require("./names.js");

module.exports = class Sending {
  // Stop pressed while Run with is on its way: kept for its start.
  askHalt(project, slug) {
    const key = this.key(project, slug);
    if (!this.startsNow.has(key)) return false;
    this.halts.add(key);
    return true;
  }
  // Just before an agent is run: stopped since its start was asked for (the press kept, or the Work ended), it is not run.
  haltedStart(project, slug, step) {
    if (this.halts.has(this.key(project, slug))) return true;
    const doc = F.parseLine(this.readDoc(project, slug)), now = doc.steps.find(s => s.id === step.id);
    return !now || now.done;
  }
  async endHalted(project, slug, step) {
    if (this.closed || this.closing) return;
    this.halts.delete(this.key(project, slug));
    if (this.store.exists(project, F.detailPath(slug, step.id))) await this.closeDetail(project, slug, step.id, { stopped:"Stopped by you", why:"stopped" });
    if (this.closed || this.closing) return;
    this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => { const s = steps.find(x => x.id === step.id); if (s && !s.done) { s.done = true; s.off = "stopped"; } }));
    await this.settleAfterStop(project, slug, { expectedHash:F.hashText(this.readDoc(project, slug)), stopGen:this.stopGeneration(project, slug) });
  }
  async sendUnsent(project, slug, { step, agent = "", preset = "", manualStep1:manualPick, expectedMode = "", expectedAgent = "", expectedStep = "", expectedLaunch = "", canvas = "" } = {}) {
    const key = this.key(project, slug), sendLock = `${key}:${step}`;
    if (this.sendingUnsent.has(sendLock)) throw failure("CONFLICT", "This Ask is already being sent.", 409);
    this.sendingUnsent.add(sendLock);
    try {
      const original = this.readDoc(project, slug), beforeHash = F.hashText(original);
      const { doc, ask } = this.unsentStep(project, slug, step), code = this.codePath(this.lineGit(project, doc)), fields = {};
      if (ARCHIVED.has(doc.status)) throw failure("ARCHIVED", "Reopen this Task before sending an Ask.", 409);
      const checkSavedWorkflowPick = (targetDoc, targetAsk) => {
        const pick = String(targetAsk?.workflowPick || "").trim().toLowerCase();
        if (!pick || pick === "none") return;
        if (!WorkflowRun.isEnabledForLine(this, targetDoc)) {
          const globalOff = !this.workflows || this.workflows.getRules().enabled === false;
          throw failure("WORKFLOWS_OFF", globalOff
            ? "Workflows are turned off. Turn Workflows on in Settings or edit this draft to remove its workflow."
            : "Workflows are turned off for this Task. Turn Workflows on or edit this draft to remove its workflow.", 409);
        }
      };
      checkSavedWorkflowPick(doc, ask);
      const canvasSource = canvas ? this.checkSource(canvas) : "";
      if (canvasSource && (canvasSource.startsWith("files/_incoming/") || !this.store.exists(project, canvasSource))) {
        throw failure("NOT_FOUND", "That Canvas is not in the folder any more.", 404);
      }
      const askBody = ask.body, askWhen = ask.when;
      if (ask.draftId && this.pendingDeliveries.has(`${key}:${ask.draftId}`)) throw failure("DELIVERY_UNCONFIRMED", "Check the target Run before editing or discarding this previously submitted draft.", 409);
      const isOrch = /^(?:yes|true)$/i.test(String(doc.front.orchestrator || ""));
      const isOrchFirstStart = isOrch && !doc.steps.some(F.AGENT_LIKE);
      // An Ask sent to the Orchestrator on a regular Line gets a Work of its own: never steered into, or answering, a Work under way.
      const orchAsk = Boolean(ask.orchestrate && !isOrch);
      if (orchAsk) fields[F.ORCH_WORKS] = "yes";
      const suppliedAgent = Boolean(agent || preset);
      const saved = savedAskPreset(ask);
      if (!preset && saved && (!agent || agent === ask.held.agent)) preset = saved;
      if (!preset && CA.isComputerHold(ask.held) && (!agent || agent === ask.held.agent)) {
        const heldPreset = this.presets?.get(ask.held.preset);
        if (heldPreset?.agent === ask.held.agent) preset = heldPreset.id;
        agent ||= ask.held.agent;
      }
      // Recognize replies to a waiting question before updating the Task's saved model choice,
      // so answering a question (including when the client sends the asking model's preset) never overwrites `chosen agent`.
      const qsBefore = !orchAsk ? this.lineQuestionsState(project, slug, doc) : null;
      const workflowQuotaWait = String(doc.front["workflow state"] || "").trim().toLowerCase() === "waiting" && Boolean(doc.front["workflow retry"]);
      const waitingReply = Boolean(
        !orchAsk && expectedMode !== "next" && (
          (CA.isComputerHold(ask.held) && ask.held.reply)
          || qsBefore?.allQuestions.some(q => !q.ticked)
          || (!workflowQuotaWait && qsBefore && !this.isStaleQuestionWait(doc, qsBefore) && this.isWaitingForReply(doc, qsBefore.allQuestions))
        )
      );
      let isReplyWait = waitingReply;
      // On Autopilot (or explicit Auto), words for a Line that waits on a question answer the agent that asked: nobody else is chosen for them.
      if (waitingReply && (!preset || preset === "auto") && !agent && Autopilot.appliesTo(this, doc, { explicitAuto:preset === "auto" })) {
        const asked = doc.steps.find(s => qsBefore?.byStep.get(s.id)?.some(q => !q.ticked)) || doc.steps.find(s => !s.done && F.AGENT_LIKE(s)) || doc.steps.findLast(s => F.AGENT_LIKE(s) && !s.off);
        if (asked?.who && asked.who !== "you" && this.agents.available().some(a => a.id === asked.who && a.available && a.runs !== false)) { agent = asked.who; preset = ""; isReplyWait = true; }
      }
      // If a chosen model does not exist, is unavailable, or is quota-blocked (and Auto can run), treat the Run as Auto.
      const nowMs = typeof this.now === "function" ? this.now() : Date.now();
      const heedLimits = this.workflows?.getRules?.().switchOnLimit !== false;
      const isQuotaBlocked = p => heedLimits && Boolean(p && this.agentQuotas?.quotaBlockForPreset?.(p, nowMs)?.blocked);
      const canFallbackAuto = Boolean(!isReplyWait && this.orchestrator?.autoPreset && (!this.orchestrator.autoCandidates || this.orchestrator.autoCandidates().length > 0));
      let explicitAuto = preset === "auto";
      let chosenAgentToSave = explicitAuto ? "auto" : "";
      if (!explicitAuto && preset) {
        const pickedPreset = this.presets?.get(preset);
        const runnerOk = Boolean(pickedPreset && pickedPreset.available !== false && this.agents.available().some(a => a.id === pickedPreset.agent && a.available && a.runs !== false));
        const ready = runnerOk && !isQuotaBlocked(pickedPreset);
        if (ready) {
          chosenAgentToSave = pickedPreset.id;
        } else if (canFallbackAuto) {
          explicitAuto = true;
          preset = "auto";
          agent = "";
          chosenAgentToSave = pickedPreset ? pickedPreset.id : "auto";
        }
      } else if (!explicitAuto && agent) {
        const runnerOk = this.agents.available().some(a => a.id === agent && a.available && a.runs !== false);
        if (runnerOk) {
          if (manualPick === true || doc.front["chosen agent"] === `agent:${agent}`) chosenAgentToSave = `agent:${agent}`;
        } else if (canFallbackAuto) {
          explicitAuto = true;
          preset = "auto";
          agent = "";
          chosenAgentToSave = "auto";
        }
      }
      // On Auto (explicit or fallback), workflow choice and Step 1 follow the Auto agent-first rule (autopilot.js).
      const byHand = Boolean((preset && preset !== "auto") || agent);
      const autoPick = Autopilot.appliesTo(this, doc, { orchAsk, byHand, explicitAuto });
      const inheritedChosen = Boolean(!explicitAuto && preset && doc.front["chosen agent"] && doc.front["chosen agent"] === preset);
      const manualStep1 = byHand && preset !== "auto" && (manualPick === true
        || (manualPick !== false && (Boolean(saved && saved === preset) || inheritedChosen || suppliedAgent || ask.manualStep1)));
      if (!isReplyWait && chosenAgentToSave) fields["chosen agent"] = chosenAgentToSave;
      // Validate preset read-only before awaiting Git/external checks; commit preset pick only after final revalidation passes.
      let auto = null;
      const autoStart = preset === "auto" && autoPick;
      if (preset === "auto") {
        if (!this.orchestrator?.autoPreset) throw failure("BAD_AGENT", "PenEcho Auto is unavailable. Choose an agent from Run with.");
        if (autoStart) {
          if (this.orchestrator.autoCandidates && !this.orchestrator.autoCandidates().length) {
            throw failure("BAD_AGENT", "PenEcho Auto has no agent to start. Turn on Auto-assign for a visible preset in Settings → Agents.");
          }
          preset = "";
        } else {
          auto = this.orchestrator.autoPreset(project, { text:ask.text, make:ask.make });
          preset = auto.id;
        }
      }
      let resolvedAgent = agent;
      if (preset) {
        const chosenPreset = this.presets?.get(preset);
        if (!chosenPreset) throw failure("BAD_AGENT", "That saved agent is gone. Pick another.");
        resolvedAgent = chosenPreset.agent;
      }
      if (isOrchFirstStart && auto) {
        Object.assign(fields, {
          "auto agent":auto.id,
          "auto kind":auto.kind || null,
          "auto from":auto.from.join(", ") || null,
          "auto why":auto.why || null,
        });
      }
      // An Ask held back (out of credits, or its line busy elsewhere) waits the same way as one Not sent: sending it starts it (E2E L1).
      const clearWaiting = doc.front.why === F.NOT_SENT || doc.front.why === CA.WAITING || (ask.held && !saved);
      const br = clearWaiting ? await this.branchReadyState(project, doc) : { ready:false, unknown:false, why:null };
      if (this.ownerLost()) throw failure("CLOSING", "PenEcho is shutting down.", 503);
      // A branch of its own only if the box said New branch. Otherwise it runs in your folder.
      if (!doc.front.branch && !doc.front.source && doc.front["new branch from"] && code) {
        if (!await Git.isRepo(code) || !await Git.hasCommits(code)) {
          throw failure("NOT_GIT", "This folder isn't tracked with Git yet. Click Track changes on Home to use branches, or run without a new branch.", 409);
        }
        const base = doc.front["new branch from"];
        let branch = this.ownBranchName(slug);
        if (!await Git.validBranch(code, branch)) branch = `penecho/topic-${F.hashText(slug).slice(0, 8)}`;
        if (base) Object.assign(fields, { branch, base, "new branch from":null, area:"Code" });
      }
      if (isOrchFirstStart && !doc.front.branch && !doc.front.source && !doc.front["new branch from"] && code && !offMainDoc(doc)) {
        const currentBranch = doc.front.base ? null : await this.checkoutBranch(this.lineGit(project, doc));
        Object.assign(fields, { area:"Code", ...(!doc.front.base && currentBranch ? { base:currentBranch } : {}) });
      }
      const who = this.agents.available().some(a => a.id === resolvedAgent && a.available && a.runs !== false) ? resolvedAgent : "";
      if (resolvedAgent && !who) throw failure("CANNOT_RUN", `PenEcho cannot run ${this.agents.nameOf?.(resolvedAgent) || resolvedAgent} on this computer. Paste it instead.`, 400);
      // What you will see happen: carried on in this line's conversation, a new conversation because the app has that one, or after the turn already going in the app.
      const known = who ? this.sessions[key]?.[who] : null, live = this.live.has(key);
      const result = { ok:true, agent:who, fresh:Boolean(known) && !live && await this.heldElsewhere(who, known.id), after:live };
      if (auto || autoStart) result.auto = autoPick ? { agent:"" } : { agent:auto.name, kind:auto.kind, from:auto.from.join(", "), why:auto.why };
      if (this.ownerLost()) throw failure("CLOSING", "PenEcho is shutting down.", 503);
      // Require exact pre-await revision AND draft match so concurrent removal/renumbering of identical drafts never consumes the wrong Ask.
      const latestMd = this.readDoc(project, slug), latestDoc = F.parseLine(latestMd);
      const exact = latestDoc.steps.find(s => s.id === step && F.isUnsent(s) && s.body === askBody && s.when === askWhen);
      if (!exact || F.hashText(latestMd) !== beforeHash) {
        throw failure("CONFLICT", "This Ask changed or was removed before it could be sent. Refresh and try again.", 409);
      }
      if (canvasSource && !this.store.exists(project, canvasSource)) {
        throw failure("NOT_FOUND", "That Canvas is not in the folder any more.", 404);
      }
      checkSavedWorkflowPick(latestDoc, exact);
      if (isOrchFirstStart) this.startRuntime();
      this.pickPreset(project, slug, preset, resolvedAgent);
      const heldNow = this.heldWorks(project, slug);
      const busy = this.runs.get(key) || heldNow.find(r => !r.stopping);
      const going = busy && !busy.stopping ? busy : null;
      const qsState = this.lineQuestionsState(project, slug, latestDoc);
      const goingReqs = going?.pendingRequests?.size ? [...going.pendingRequests.values()] : [];
      const hasApprovalOrSecret = Boolean(going && (goingReqs.some(r => r.requestType === "approval" || r.approval || r.isSecret || r.questions?.some(q => q.isSecret)) || going.asking?.approval || going.asking?.requestType === "approval" || going.asking?.isSecret));
      const sameSetup = Boolean(going && (!preset || setupOf(this.presets?.get(preset)) === going.setup));
      const goingStepHasQs = Boolean(going && qsState.byStep.get(going.stepId)?.some(q => !q.ticked));
      const draftHasRefs = F.linkLines(exact.body).length > 0 || Boolean(exact.workflowPick);
      const canSteerGoing = Boolean(!orchAsk && going?.steer && !going.stopping && !going.inputClosed && !live
        && heldNow.every(r => r === going && !this.hasPendingPrompt(r))
        && latestDoc.steps.some(s => s.id === going.stepId && !s.done && !latestDoc.steps.slice(s.index + 1).some(F.isSentAsk))
        && who && going.agent === who && sameSetup && !hasApprovalOrSecret && !goingReqs.length
        && (!goingStepHasQs || (!draftHasRefs && heldMode(going).mode === "continue")));
      const canInterruptGoing = Boolean(!orchAsk && !canSteerGoing && going && !going.steer && !going.stopping && !going.inputClosed && !going.turnOver && !live
        && this.canInterruptResume(going)
        && heldNow.every(r => r === going && !this.hasPendingPrompt(r))
        && latestDoc.steps.some(s => s.id === going.stepId && !s.done && !latestDoc.steps.slice(s.index + 1).some(F.isSentAsk))
        && who && going.agent === who && sameSetup && !hasApprovalOrSecret && !goingReqs.length
        && (!goingStepHasQs || (!draftHasRefs && heldMode(going).mode === "continue")));
      if (expectedMode === "steer" && (!(canSteerGoing || canInterruptGoing)
        || (expectedAgent && going.agent !== expectedAgent)
        || (expectedStep && going.stepId !== expectedStep)
        || (expectedLaunch && going.launchId !== expectedLaunch))) {
        throw failure("STEER_UNAVAILABLE", "That active Run is no longer ready to steer. Refresh and send again.", 409);
      }
      const queueExplicitNext = Boolean((expectedMode === "next" || (auto && !isOrch) || orchAsk) && going && !going.stopping && !live);

      // Req 4 (live prompt): when the held run is awaiting a non-approval/non-secret tool prompt and user chooses SAME agent, resolve or restart cleanly (never auto-approve permissions or leak secrets).
      if (going && goingReqs.length && !hasApprovalOrSecret && who && going.agent === who && !queueExplicitNext) {
        if (heldNow.length !== 1) throw failure("BUSY", "Open the exact waiting Run to reply.", 409);
        const ownerAuto = heldMode(going);
        const singleReq = goingReqs.length === 1 ? goingReqs[0] : null;
        const reqQs = singleReq?.questions || [];
        const links = F.linkLines(exact.body);
        if (exact.workflowPick && F.workflowPickMark(exact.workflowPick)) links.push(F.workflowPickMark(exact.workflowPick));
        if (canvasSource && !exact.canvas) links.push(F.canvasLine(this.canvasTitle(project, canvasSource) || this.metaOf(project, canvasSource).name || "Canvas", `../${canvasSource}`));
        const ask = F.askStep({ words:exact.text, refs:links });
        if (sameSetup && ownerAuto.mode === "continue" && singleReq?.answer && reqQs.length <= 1) {
          const q0 = reqQs[0];
          const qKey = q0 ? (q0.id || q0.key || q0.text) : "";
          const ansPayload = q0 ? { question:qKey, answer:exact.text, answers:{ [qKey]:singleReq.protocol === "codex" ? [exact.text] : exact.text } } : { answer:exact.text };
          {
            let draftId = exact.draftId, taggedBody = exact.body;
            if (!draftId) {
              draftId = randomUUID();
              taggedBody = [exact.body, `<!-- penecho-draft: ${draftId} -->`].filter(Boolean).join("\n\n");
              const taggedMd = F.updateSteps(latestMd, steps => {
                const idx = steps.findIndex(s => s.id === step && F.isUnsent(s) && s.body === askBody && s.when === askWhen);
                if (idx < 0) throw failure("CONFLICT", "This Ask changed or was removed before it could be sent. Refresh and try again.", 409);
                steps[idx].body = taggedBody;
              });
              this.writeDoc(project, slug, taggedMd, { baseHash:beforeHash });
            }
            const liveDeliveryKey = `${key}:${draftId}`;
            if (this.pendingDeliveries.has(liveDeliveryKey)) throw failure("DELIVERY_UNCONFIRMED", "Check the target Run before editing or discarding this previously submitted draft.", 409);
            this.pendingDeliveries.set(liveDeliveryKey, { work:going.stepId, launch:going.launchId, request:singleReq.id });
            let timeout;
            try { await Promise.race([singleReq.answer(ansPayload), new Promise((_, reject) => { timeout = setTimeout(() => reject(Error("timeout")), STEER_MS); })]); } catch { throw failure("DELIVERY_UNCONFIRMED", "Delivery is unconfirmed. Check the active Run before sending again.", 409); } finally { clearTimeout(timeout); }
            const current = this.store.readText(project, L.linePath(slug));
            const cutMd = F.updateSteps(current.text, steps => {
              const idx = steps.findIndex(s => F.isUnsent(s) && s.draftId === draftId && s.body === taggedBody && s.when === askWhen);
              if (idx < 0) throw failure("DELIVERED_CONFLICT", "The reply was delivered, but its draft changed. Check the Run; do not resend it.", 409);
              steps.splice(idx, 1);
              const wIdx = steps.findIndex(s => s.id === going.stepId);
              if (wIdx < 0) throw failure("CONFLICT", "The reply was delivered but its Run is missing.", 409);
              if (wIdx >= 0) steps.splice(wIdx, 0, ask);
            });
            try { this.writeDoc(project, slug, cutMd, { baseHash:current.hash }); }
            catch { throw failure("DELIVERED_CONFLICT", "The reply was delivered but could not be recorded. Check the Run; do not resend it.", 409); }
            this.pendingDeliveries.delete(liveDeliveryKey);
            const rel = F.detailPath(slug, going.stepId);
            if (this.store.exists(project, rel)) this.store.writeText(project, rel, F.addAsked(this.store.readText(project, rel).text, ask));
            this.activity.add(project, slug, { kind:"note", text:`You replied: ${clip(exact.text, 300)}`, step:going.stepId });
            this.markSeen(project, slug);
            this.sync(project);
            result.steered = going.agent;
            this.heldAnswer(project, slug);
            return result;
          }
        }
        if (F.parseLine(this.readDoc(project, slug)).steps.some(s => s.id === step && F.isUnsent(s))) {
          if (heldNow.length !== 1 || !this.heldWorks(project, slug).includes(going)) throw failure("BUSY", "Resolve the other active Runs first.", 409);
          await this.stopHeldAndWait(project, slug, [going], { userStopped:false });
          if (this.ownerLost()) throw failure("CLOSING", "PenEcho is shutting down.", 503);
          if (canvasSource && !this.store.exists(project, canvasSource)) throw failure("NOT_FOUND", "That Canvas is not in the folder any more.", 404);
          const curMd = this.readDoc(project, slug), curDoc = F.parseLine(curMd);
          const took = `${Math.max(1, Math.round((Date.now() - going.started) / 60000))} min`;
          const stepAfterStop = curDoc.steps.find(s => s.id === going.stepId);
          const basePreset = !preset ? (this.stepPresets.get(`${key}:${going.stepId}`) || (stepAfterStop && this.store.exists(project, this.stepDetail(project, slug, stepAfterStop)) ? F.splitFront(this.store.readText(project, this.stepDetail(project, slug, stepAfterStop)).text).front["saved agent id"] : "")) : "";
          const beforeIds = new Set(curDoc.steps.map(s => s.id));
          let nextMd = F.updateSteps(curMd, steps => {
            const idx = steps.findIndex(s => s.id === step && F.isUnsent(s) && s.body === askBody && s.when === askWhen);
            if (idx < 0 || this.heldWorks(project, slug).length) throw failure("CONFLICT", "The draft or its owner changed. Refresh before sending.", 409);
            if (idx >= 0) steps.splice(idx, 1);
            const gIdx = steps.findIndex(s => s.id === going.stepId);
            if (gIdx >= 0 && !steps[gIdx].done) F.closeStep(steps[gIdx], { slug, took, summary:F.summaryOf(going.said) || "Superseded by your reply", hasDetail:this.store.exists(project, F.detailPath(slug, going.stepId)), done:true });
            steps.splice(gIdx >= 0 ? gIdx + 1 : steps.length, 0, ask, F.workStep({ kind:stepAfterStop?.kind || going.kind || "work", who, replaces:going.stepId }));
          });
          nextMd = F.setFront(nextMd, { ...fields, status:"working", why:null, ...(who && !curDoc.front.who ? { who:`@${who}` } : {}) });
          this.writeDoc(project, slug, nextMd);
          const updatedDoc = F.parseLine(nextMd), added = updatedDoc.steps.findLast(s => !beforeIds.has(s.id) && F.AGENT_LIKE(s) && !s.done);
          if (added) {
            this.pinSettings(project, slug, added, stepAfterStop, preset && this.presets?.get(preset));
            if (preset) this.stepPresets.set(`${key}:${added.id}`, preset);
            else if (basePreset) this.stepPresets.set(`${key}:${added.id}`, basePreset);
            this.orchestrator?.inheritAssignment?.(project, slug, going.stepId, added.id, { agent:who });
            if (ownerAuto.mode === "new") {
              const detRel = F.detailPath(slug, added.id);
              const seeded = F.initialDetail({ slug, title:curDoc.title || slug, label:added.label, who, started:F.nowLabel(), asks:F.asksFor(updatedDoc.steps, added) });
              this.store.writeText(project, detRel, F.setFront(seeded, { "continued from work":going.stepId, "task id":randomUUID(), "task mode":"new", "task why":ownerAuto.why }));
            }
          }
          this.markSeen(project, slug);
          this.sync(project);
          await this.next(project, slug);
          const launched = this.runs.get(key);
          if (launched) result.fresh = !launched.resumed;
          this.heldAnswer(project, slug);
          return result;
        }
      }

      if (clearWaiting && latestDoc.status === "waiting" && !br.unknown) {
        Object.assign(fields, { status:br.ready ? "ready" : "done", why:br.ready ? br.why : null });
      }
      this.justHeld.delete(key);
      if (who && !latestDoc.front.who) fields.who = `@${who}`;
      const consumeDraft = md => F.setFront(F.updateSteps(md, steps => {
        const idx = steps.findIndex(s => s.id === step && F.isUnsent(s) && s.body === askBody && s.when === askWhen);
        if (idx < 0) throw failure("CONFLICT", "This Ask changed or was removed before it could be sent. Refresh and try again.", 409);
        steps.splice(idx, 1);
      }), fields);
      // Your answer from penecho.ai (computer-asks.js, reply): Cloud recorded it and closed the questions, and the agent that asked carries
      // its Work on here as answering it here does. Run with another agent, or carried on meanwhile, it is an Ask like any other.
      const exactLinks = F.linkLines(exact.body);
      if (exact.workflowPick && F.workflowPickMark(exact.workflowPick)) exactLinks.push(F.workflowPickMark(exact.workflowPick));
      if (canvasSource) {
        if (!this.store.exists(project, canvasSource)) throw failure("NOT_FOUND", "That Canvas is not in the folder any more.", 404);
        if (!exact.canvas) exactLinks.push(F.canvasLine(this.canvasTitle(project, canvasSource) || this.metaOf(project, canvasSource).name || "Canvas", `../${canvasSource}`));
      }
      const replyTo = CA.isComputerHold(exact.held) && exact.held.reply ? latestDoc.steps.find(s => s.id === String(exact.held.reply) && F.AGENT_LIKE(s)) : null;
      if (!orchAsk && replyTo && who && replyTo.who === who && !going && !this.live.has(key) && !qsState.byStep.get(replyTo.id)?.length && !latestDoc.steps.some(s => s.replaces === replyTo.id)) {
        const outcome = await this.answer(project, slug, "__waiting__", exact.text, { consumeDraft, by:who, stepId:replyTo.id, decided:true, links:exactLinks, chosen:preset && preset !== exact.held.preset ? this.presets?.get(preset) : null });
        const launched = this.runs.get(key);
        if (launched) result.fresh = !launched.resumed;
        this.heldAnswer(project, slug);
        return { ...result, ...outcome };
      }
      const waiting = this.isWaitingForReply(latestDoc, qsState.allQuestions) || qsState.allQuestions.length > 0;
      if (!orchAsk && waiting && who && !this.live.has(key) && !goingReqs.length && !hasApprovalOrSecret && !((canSteerGoing || canInterruptGoing) && !goingStepHasQs) && !queueExplicitNext) {
        const outcome = await this.addFeedback(project, slug, { text:exact.text, links:exactLinks, by:who, taskMode:exact.taskMode, consumeDraft, chosen:preset && this.presets?.get(preset), replaceSetup:going && !sameSetup, steerOnly:expectedMode === "steer", targetStepId:expectedMode === "steer" && goingStepHasQs ? going.stepId : "" });
        if (outcome?.mode) return { ...result, ...outcome, steered:outcome.steered ? who : undefined, ...(outcome.mode === "queued" && going ? { next:going.agent } : {}) };
        return { ...result, ...(outcome && going ? { steered:who } : {}) };
      }
      const liveNow = Boolean(this.live.get(key)?.size);
      if (who && latestDoc.front.who && !going && !liveNow) this.handTo(project, slug, who);
      // One-shot CLIs without a live steer channel (such as dsh, or older non-ACP fallback builds) steer by cleanly
      // interrupting the active turn and immediately resuming the same session with the user's message.
      if (canInterruptGoing && !queueExplicitNext && !liveNow) {
        const steerAsk = F.askStep({ words:exact.text || "See the attached.", refs:exactLinks, taskMode:exact.taskMode || "continue" });
        const mode = await this.interruptAndResumeSteer(project, slug, going, steerAsk, { consumeDraft, preset });
        this.onUsage("line-steer");
        const launched = this.runs.get(key);
        if (launched) result.fresh = !launched.resumed;
        if (isOrchFirstStart && latestDoc.front.job !== "model-prices") this.onUsage("orchestrator-job");
        this.heldAnswer(project, slug);
        return { ...result, mode, steered:going.agent };
      }
      // The agent already working takes these words into its turn (steer) only with the same model and effort; any other waits for that Work to end (PE-558).
      const prevChosenAgent = String(latestDoc.front["chosen agent"] || "");
      const apart = Boolean((going && (queueExplicitNext || hasApprovalOrSecret || (who && (going.agent !== who || !sameSetup)))) || liveNow);
      const steered = await this.addFeedback(project, slug, { text:exact.text, links:exactLinks, by:who, taskMode:exact.taskMode, orchestrate:orchAsk, autoPick, manualStep1, chosen:preset && this.presets?.get(preset), apart:apart || orchAsk, noWaitClear:true, steerOnly:expectedMode === "steer", consumeDraft, ...(isOrchFirstStart ? { wake:true } : {}) });
      const launched = this.runs.get(key);
      if (steered) result.steered = going.agent;
      else if (going && launched === going) { result.next = going.agent; result.mode = "queued"; }
      else if (liveNow && !launched) {
        const liveWork = this.liveAppWork(project, slug, F.parseLine(this.readDoc(project, slug)).steps);
        if (liveWork?.agent) result.next = liveWork.agent;
        result.mode = "queued";
      }
      else if (launched) result.fresh = !launched.resumed;
      if (result.mode === "queued" && fields["chosen agent"]) {
        const queuedWork = F.parseLine(this.readDoc(project, slug)).steps.findLast(s => F.AGENT_LIKE(s) && !s.done && s.id !== going?.stepId);
        if (queuedWork) (this.queuedPrevChosen ||= new Map()).set(`${key}:${queuedWork.id}`, prevChosenAgent);
      }
      if (isOrchFirstStart && latestDoc.front.job !== "model-prices") this.onUsage("orchestrator-job");
      this.heldAnswer(project, slug);
      return result;
    } finally {
      this.sendingUnsent.delete(sendLock);
    }
  }
  // A run that could not go: the Asks its Work answers go back to Not sent, each saying why (`held`). A Work that never started goes;
  // one that did is kept, stopped. `body` is the answer to give the page when it was waiting for this run to start (Cloud's 402).
  async holdAsks(project, slug, step, held, body = null, { ran = false } = {}) {
    let md = this.readDoc(project, slug);
    md = F.updateSteps(md, steps => {
      const work = steps.find(s => s.id === step.id);
      if (!work) return;
      for (const ask of F.asksFor(steps, work)) { ask.via = F.NOT_SENT; ask.body = [F.withoutHeld(ask.body), F.heldLine(held)].filter(Boolean).join("\n\n"); }
      if (ran) { work.done = true; work.off = "stopped"; } else steps.splice(steps.indexOf(work), 1);
    });
    const hasSibling = this.heldWorks(project, slug).some(r => r.stepId !== step.id && !r.stopping)
      || openSteps(F.parseLine(md).steps).some(s => F.AGENT_LIKE(s) && s.id !== step.id);
    this.writeDoc(project, slug, hasSibling ? md : F.setFront(md, { status:"waiting", why:held.reason === "credits" ? "Out of credits" : held.reason === "busy" ? `Working on ${held.where || "the other side"}` : F.NOT_SENT }));
    this.justHeld.set(this.key(project, slug), { held, body });
    this.sync(project);
  }
  // The model proxy forgets a run's secret as soon as the run is over (review finding 10).
  endModelRun(run) {
    if (!run?.proxyRun || run.proxyEnded) return true;
    run.proxyEnded = true;
    this.proxyRuns.delete(run.proxyRun);
    const ok = this.agents.endRun ? this.agents.endRun(run.agent, run.proxyRun) !== false : true;
    if (!ok) this.pendingProxyEnds.set(run.proxyRun, run.agent);
    else this.pendingProxyEnds.delete(run.proxyRun);
    return ok;
  }
  // A model call of a running Work is being tried again: its activity says so, with how many tries and why ({ kind:"retry", attempt, of, why }).
  modelRetry(proxyRun, info) {
    const held = this.proxyRuns.get(proxyRun);
    if (!held || held.run.proxyEnded || this.runs.get(this.key(held.project, held.slug)) !== held.run) return;
    try { this.activity.add(held.project, held.slug, { ...retryRow(info), step:held.run.stepId }); } catch { /* The line is gone: nothing to show it on. */ }
  }
  // The line given back in Cloud when its run is over, and the line synced at once.
  releaseLine(project, run, { quiet = false } = {}) {
    clearInterval(run.leaseTimer); run.leaseTimer = null;
    const lease = run.lease; run.lease = null;
    if (!lease) return;
    if (quiet) return this.cloudLine?.give({ ...project, cloud:{ ...project.cloud, sync:false } }, lease).catch(() => {});
    return this.cloudLine?.give(project, lease).catch(() => {});
  }
  // A run started here takes its line in Cloud alongside, when Cloud has it free; one already over by then gives it back.
  async takeLine(project, slug, run) {
    const lease = await this.cloudLine?.take(project, slug).catch(() => null);
    if (!lease?.id) return;
    if (this.runs.get(this.key(project, slug)) !== run || run.lease) { this.releaseLine(project, { lease }, { quiet:true }); return; }
    run.lease = lease;
    run.leaseTimer = setInterval(() => this.beatLine(project, slug, lease), this.lineBeatMs || LINE_BEAT_MS);
    run.leaseTimer.unref?.();
  }
  // Still running: said to Cloud every 30 seconds. A hold Cloud says is lost is only let go: the run here carries on (PE-583).
  async beatLine(project, slug, lease) {
    const run = this.runs.get(this.key(project, slug));
    if (!run || run.lease !== lease) return;
    const beat = await this.cloudLine?.hold(project, lease).catch(() => null);
    if (!beat?.lost || run.lease !== lease) return;
    run.lease = null; clearInterval(run.leaseTimer); run.leaseTimer = null;
  }
  // Asks an older PenEcho held back, Not sent, because Cloud said their line was busy elsewhere. Cloud no longer holds back work on this
  // computer (PE-583), so each is a plain Not sent again, with Send, instead of waiting for a sync that may never come. Nothing is started.
  freeHeldTopics(project, topics) {
    const busy = s => F.isUnsent(s) && s.held?.reason === "busy";
    let freed = 0;
    for (const t of topics) {
      if (this.closing || this.closed) break;
      if (!t.doc.steps.some(busy)) continue;
      try {
        let md = F.updateSteps(this.readDoc(project, t.slug), steps => { for (const s of steps) if (busy(s)) s.body = F.withoutHeld(s.body); });
        if (/^Working on /.test(F.parseLine(md).front.why || "") && !this.runs.has(this.key(project, t.slug))) md = F.setFront(md, { why:F.NOT_SENT });
        this.writeDoc(project, t.slug, md);
        freed++;
      } catch { /* The line is gone. */ }
    }
    if (freed && !this.closing && !this.closed) this.sync(project);
    return freed;
  }
  freeHeld(project, files = null) {
    let topics = [];
    try { topics = this.store.scan(project, files || this.folderList(project)).topics; } catch { return 0; }
    return this.freeHeldTopics(project, topics);
  }
  async freeHeldAsync(project, files = null) {
    if (this.closing || this.closed || this.foldersHeld) return 0;
    const opening = this.inflightStartup?.get?.(project.id);
    if (opening) await opening.catch(() => {});
    if (this.closing || this.closed || this.foldersHeld) return 0;
    let topics = [];
    try {
      const listed = files || await this.folderListAsync(project);
      if (this.closing || this.closed) return 0;
      topics = (await this.store.scanAsync(project, listed)).topics;
    } catch { return 0; }
    return this.freeHeldTopics(project, topics);
  }
  // What a run that was asked for just now answers, when it was held back instead of started.
  heldAnswer(project, slug) {
    const key = this.key(project, slug), got = this.justHeld.get(key);
    this.justHeld.delete(key);
    if (got?.held.reason === "credits") throw Object.assign(failure("insufficient_credits", "There are not enough credits for this run. The Ask is kept, Not sent.", 402), { body:got.body || { error:"insufficient_credits", details:{ balance:got.held.balance, required:got.held.required } } });
  }
};
