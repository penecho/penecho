"use strict";
// A request from the page, and what the person says of its result.
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const { failure } = require("../../projects/store.js");
const { nowFrom } = require("../../agents/activity.js");
const { PI_FAMILY } = require("../../agents/conversations.js");
const LegacyFlags = require("../../projects/legacy-flags.js");
const Workflows = require("../../workflows/workflows.js");
const Autopilot = require("../../workflows/autopilot.js");
const { AGY_UNVERIFIED_STOPPED, INTERRUPTED, PENDING_TASK_STOPPED, TRANSIENT_STOP_REASONS } = require("./stop-notes.js");
const { AGENT_STEPS, ARCHIVED, isRunPrompt, markLineCreated } = require("./steps.js");

module.exports = class Requests {
  // ---------- Which Topic a message belongs to ----------
  async chooseTopic(project, words) {
    const topics = this.store.scan(project).topics.filter(t => !ARCHIVED.has(t.doc.status));
    if (!topics.length) return null;
    const named = topics.find(t => t.doc.front.id && new RegExp(`(^|[^\\w-])${t.doc.front.id}($|[^\\w-])`).test(words));
    if (named) return named.slug;
    const slugs = new Set(topics.map(t => t.slug));
    const chosen = await this.router({ words, topics:topics.slice(-40).map(t => ({ slug:t.slug, title:t.title, words:t.doc.words })), agents:this.agents, cwd:this.directory }).catch(() => null);
    return slugs.has(chosen) ? chosen : null;
  }
  // What the composer sends: a new Topic, a chosen one, or whichever one it belongs to.
  async request(project, body = {}) {
    if (body.plan === true) throw failure("SPLIT_RETIRED", "Split jobs have been removed. Send a normal Ask instead.", 410);
    // A saved agent stands for its runner, with its model and effort (F1).
    let explicitAuto = body.preset === "auto";
    let preset = !explicitAuto && body.preset ? this.presets?.get(String(body.preset)) : null;
    const autoList = this.orchestrator?.autoCandidates ? this.orchestrator.autoCandidates() : null;
    const canFallbackAuto = Boolean(this.orchestrator?.autoPreset && (!autoList || autoList.length > 0));
    const nowMs = typeof this.now === "function" ? this.now() : Date.now();
    const heedLimits = this.workflows?.getRules?.().switchOnLimit !== false;
    const isQuotaBlocked = p => heedLimits && Boolean(p && this.agentQuotas?.quotaBlockForPreset?.(p, nowMs)?.blocked);
    const hasUnblockedAuto = Boolean(canFallbackAuto && (!autoList || autoList.some(p => !isQuotaBlocked(p))));
    let fallbackChosenAgent = "";
    if (!explicitAuto && body.preset && !preset) {
      if (canFallbackAuto) { explicitAuto = true; body = { ...body, agent:"", preset:"", manualStep1:false, autoPick:true }; }
      else throw failure("BAD_AGENT", "That saved agent is gone. Pick another.");
    } else if (explicitAuto) {
      if (!canFallbackAuto) throw failure("BAD_AGENT", "PenEcho Auto has no agent to start. Turn on Auto-assign for a visible preset in Settings → Agents.");
      body = { ...body, agent:"", preset:"", manualStep1:false, autoPick:true };
    } else if (preset) {
      const runnerOk = preset.available !== false && this.agents.available().some(a => a.id === preset.agent && a.available && a.runs !== false);
      const blocked = isQuotaBlocked(preset);
      if ((!runnerOk && canFallbackAuto) || (runnerOk && blocked && hasUnblockedAuto)) {
        fallbackChosenAgent = preset.id;
        explicitAuto = true;
        preset = null;
        body = { ...body, agent:"", preset:"", manualStep1:false, autoPick:true };
      } else {
        body = { ...body, agent:preset.agent, preset:preset.id };
      }
    }
    if (!body.fromNote) {
      const slashWf = Workflows.parseAskWorkflow(body.text, { workflow:body.workflow, workflows:body.workflows });
      if (slashWf.matched) {
        const hasFiles = Boolean((body.attachments && body.attachments.length) || body.picture || (body.pictures && body.pictures.length) || (body.attached && body.attached.length) || (body.refers && body.refers.length));
        if (!slashWf.text && !hasFiles) throw failure("EMPTY", Workflows.slashEmptyHint(slashWf.workflow));
        body = { ...body, text:slashWf.text, workflow:slashWf.workflow, workflows:true };
      }
    }
    // Asked beside a Canvas, it is that Canvas's line that is asked: the Ask is saved there and run at once, as Run does for an Ask that waits.
    if (body.canvas) {
      const saved = await this.saveUnsent(project, body);
      await this.runUnsent(project, saved.slug, { step:saved.step, agent:typeof body.agent === "string" ? body.agent : "", preset:explicitAuto ? "auto" : (preset?.id || "") });
      const result = { slug:saved.slug, added:saved.added };
      return saved.lineCreated ? markLineCreated(result) : result;
    }
    const wanted = String(body.topic || "new"), plain = (body.kinds || []).every(k => k === "ask" || k === "work");
    let slug = wanted !== "new" && wanted !== "auto" ? wanted : null;
    if (LegacyFlags.lineJoining && wanted === "auto" && plain && !body.fromNote && String(body.text || "").trim()) slug = await this.chooseTopic(project, String(body.text));
    if (slug && this.isLine(project, slug)) {
      const targetDoc = this.parsedDoc(project, slug);
      if (ARCHIVED.has(targetDoc.status)) throw failure("ARCHIVED", "Reopen this Task before sending an Ask.", 409);
      const qsBefore = this.lineQuestionsState(project, slug, targetDoc);
      const workflowQuotaWait = String(targetDoc.front["workflow state"] || "").trim().toLowerCase() === "waiting" && Boolean(targetDoc.front["workflow retry"]);
      const isReplyWait = Boolean(
        qsBefore.allQuestions.some(q => !q.ticked)
        || (!workflowQuotaWait && !this.isStaleQuestionWait(targetDoc, qsBefore) && this.isWaitingForReply(targetDoc, qsBefore.allQuestions))
      );
      // The agent you chose when you sent this does it, even if another agent started the Topic.
      const hasInput = Boolean(String(body.text || "").trim() || (body.attachments && body.attachments.length) || body.picture);
      const chosen = !explicitAuto && hasInput && this.agents.available().some(a => a.id === body.agent && a.available) ? body.agent : "";
      if (chosen) { this.pickPreset(project, slug, preset?.id || "", chosen); if (!this.live.get(this.key(project, slug))?.size) this.handTo(project, slug, chosen); }
      if (!isReplyWait && (explicitAuto || (chosen && body.manualStep1 && preset?.id))) {
        this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { "chosen agent":explicitAuto ? (fallbackChosenAgent || "auto") : preset.id }));
      }
      this.justHeld.delete(this.key(project, slug));
      const fbMakeLine = F.makeLine(body.make, { uiTemplates:this.uiTemplates, slideTemplates:this.slideTemplates });
      await this.addFeedback(project, slug, { text:body.text, attachments:body.attachments || [], links:[...this.referLines(project, slug, body.refers), ...(fbMakeLine ? [fbMakeLine] : []), ...(this.challengerLine(body.challengers) ? [this.challengerLine(body.challengers)] : []), ...(this.skillLine(body.skills) ? [this.skillLine(body.skills)] : [])], by:chosen, chosen:preset, manualStep1:Boolean(chosen && body.manualStep1), autoPick:Autopilot.appliesTo(this, this.parsedDoc(project, slug), { byHand:Boolean(chosen || preset), explicitAuto }), taskMode:body.taskMode, workflows:body.workflows, workflow:body.workflow });
      this.heldAnswer(project, slug);
      return { slug, added:true };
    }
    // Sent with Off main chosen in the box, the new line has no Git.
    const place = body.chosen || (body.offMain ? await this.placeChosen(project, { offMain:true }) : body.folder ? await this.placeChosen(project, body) : null);
    const chosenFront = explicitAuto ? { "chosen agent":fallbackChosenAgent || "auto" } : (body.manualStep1 && preset?.id ? { "chosen agent":preset.id } : null);
    const made = await this.createTopic(project, place ? { ...body, chosen:place } : body, chosenFront);
    if (made?.slug) this.heldAnswer(project, made.slug);
    return made?.slug ? markLineCreated(made) : made;
  }
  // ---------- Conversations from elsewhere ----------
  async conversationChanges(project, rec, changes) {
    // A conversation that began with a PenEcho run's own prompt is a run's, this PenEcho's or another's on the same folder (the installed app beside
    // a checkout): that PenEcho keeps its Work. Read here it made a second line titled "<request>" out of the prompt (PE-539).
    if (!rec.startedHere && (rec.penechoRun || changes.some(change => isRunPrompt(change.me)))) { if (!rec.penechoRun) { rec.penechoRun = true; this.conversations.dirty = true; } return; }
    // A Line that is gone, deleted in PenEcho or its file removed some other way, takes nothing more from this conversation. Written into
    // a missing file, every look failed and started over: a long Codex conversation (8 MB) was read whole again every minute.
    const gone = slug => this.store.isDeleted(project, slug) || !this.store.exists(project, L.linePath(slug));
    for (const change of changes) {
      // When this conversation last said anything, in its own time: what was said long ago and read only now still ended then.
      if (change.at) rec.heardAt = Math.max(rec.heardAt || 0, change.at);
      if (change.codexFailure) { rec.turnError = change.codexFailure; continue; }
      rec.previousEvent = rec.lastEvent;
      if (change.importEvent) rec.lastEvent = change.importEvent;
      if (change.me || change.pictures?.length || change.files?.length) {
        // What PenEcho's own run sent its agent is already on the line as the Ask. dsh writes it a second after it names the conversation, so after skipUntil.
        if (rec.startedHere && rec.slug && this.heldWorks(project, rec.slug).some(run => run.agent === rec.agent && run.sessionId === rec.id)) continue;
        // Read back after a restart, with its run gone, a continued Work's prompt is still that Work's own, never words said in the app.
        // Taken for them it added a second Ask and set the line working, so the Work was not carried on and Retry left its conversation (PE-639).
        if (rec.startedHere && rec.slug && isRunPrompt(change.me)) { rec.lastSay = ""; continue; }
        rec.asking = null;
        rec.importEvent = change.importEvent || "";
        if (this.importAskSeen(project, rec, change.at)) { rec.lastSay = ""; continue; }
        delete rec.replayThrough;
        const said = F.parseHandoff(change.me || "", project.docsPath), files = [...said.files, ...this.broughtFiles(said.words, change)], named = said.topic && this.isLine(project, said.topic) ? said.topic : rec.slug && said.words ? this.pastedFor(project, rec.slug, said.words, said.files) : "";
        if (said.topic && this.store.isDeleted(project, said.topic)) continue;
        // A pasted Ask can carry the original conversation onto another project's Line. An explicit history copy stays in the selected project.
        const away = !rec.syncCopy && !named && this.pastedElsewhere(project, rec, change.me || "", said.words, files);
        if (away) { await this.moveConversation(project, rec, away); return this.conversationChanges(away, rec, changes.slice(changes.indexOf(change))); }
        if (rec.slug && gone(rec.slug) && !named) continue;
        // Pasted for another Topic: this conversation carries on there from now on.
        if (rec.slug && named && named !== rec.slug) { await this.conversationQuiet(project, rec).catch(() => {}); Object.assign(rec, { slug:"", lastSay:"", stepId:"", appStep:"" }); }
        if (rec.slug) { rec.resumedElsewhere = true; await this.conversationWords(project, rec, said.words, change.at, change.pictures, files); }
        else await this.conversationTopic(project, rec, said.words, change.at, change.pictures, files, named);
        if (rec.agent === "codex") rec.turnError = "";
        rec.lastSay = "";
        continue;
      }
      if (!rec.slug || gone(rec.slug)) continue;
      if (rec.replayThrough) {
        if (change.said) rec.lastSay = change.said;
        if (change.importEvent === rec.replayThrough) delete rec.replayThrough;
        continue;
      }
      if (rec.interrupted && "failed" in change) rec.recoveryError = change.failed;
      if (rec.interrupted && change.said) rec.recoveryError = "";
      const recStep = rec.stepId || this.currentStep(project, rec.slug);
      const prefix = id => rec.startedHere && rec.stepId && this.activity.findById(project, rec.slug, id, rec.stepId) ? id : `${rec.id}:${id}`;
      const seenId = change.add ? change.add.id || change.importEvent : change.said ? change.importSaidBy : "";
      const replayed = seenId && Boolean(this.activity.findById(project, rec.slug, prefix(seenId), recStep));
      const priorTool = change.upsert && this.activity.findById(project, rec.slug, prefix(change.upsert.id), recStep);
      const sameTool = priorTool && Object.entries(change.upsert).every(([k,v]) => k === "id" || JSON.stringify(priorTool[k]) === JSON.stringify(v));
      if (!replayed && !sameTool && (change.add || change.upsert || change.said || (rec.interrupted && (change.patch || change.failed)))) this.resumeWork(project, rec);
      if (change.said) {
        rec.lastSay = change.said;
        // Keep the first supplied name before another reply or the app's own title can arrive.
        const meta = F.takeMeta(change.said);
        if (meta.title && rec.slug) this.nameLine(project, rec.slug, meta.title, rec.agent);
      }
      let row = null;
      if (change.add?.kind === "say" && /<!--\s*penecho:/i.test(change.add.text || "")) change.add = { ...change.add, text:F.takeMeta(change.add.text).text };
      if (change.add) {
        const id = change.add.id ? prefix(change.add.id) : change.importEvent ? prefix(change.importEvent) : "", existing = id && this.activity.findById(project, rec.slug, id, recStep);
        row = existing || this.activity.add(project, rec.slug, { ...change.add, ...(id ? { id } : {}), at:change.at || Date.now(), step:recStep });
      }
      if (change.patch) this.activity.patch(project, rec.slug, prefix(change.patch.id), { ...change.patch, id:prefix(change.patch.id) }, recStep);
      if (change.upsert) { const fields = { ...change.upsert, id:prefix(change.upsert.id) }; row = this.activity.patch(project, rec.slug, fields.id, fields, recStep) || this.activity.add(project, rec.slug, { kind:"tool", ...fields, at:change.at || Date.now(), step:recStep }); }
      if (row?.questions?.length && row.state === "running") rec.asking = { id:row.id, at:row.at, questions:row.questions };
      const closed = change.patch ? prefix(change.patch.id) : change.upsert && change.upsert.state !== "running" ? prefix(change.upsert.id) : "";
      if (closed && closed === rec.asking?.id) { rec.asking = null; rec.now = "Working"; this.bumpTelemetry(project?.id || "", { slug:rec.slug }); }
      const now = row && nowFrom(row);
      if (now) { rec.now = now; if (row.kind !== "tool") rec.saying = row.kind === "say" ? now : ""; this.bumpTelemetry(project?.id || "", { slug:rec.slug }); }
    }
    if (rec.slug && !gone(rec.slug) && (!rec.interrupted || F.parseLine(this.readDoc(project, rec.slug)).status === "working")) { rec.active = true; this.conversationStillGoing(project, rec); }
  }
  // A conversation carried on after its Work was closed: a long quiet stretch only looked like the end. The Work opens again, and ends with what it really says.
  resumeWork(project, rec) {
    if (!rec.stepId || this.conversations?.syncing) return;
    let md; try { md = this.readDoc(project, rec.slug); } catch { return; }
    const doc = F.parseLine(md), step = doc.steps.find(s => s.id === rec.stepId);
    if (rec.interrupted) {
      if (!PI_FAMILY.has(rec.agent) || !rec.piCheckpoint || !step || step.done || !AGENT_STEPS.has(step.kind) || this.runs.has(this.key(project, rec.slug)) || this.ownWork(project, rec.slug, rec, doc.steps)?.id !== step.id || !["working", "stopped"].includes(doc.status) || (doc.status === "stopped" && !String(doc.front.why || "").startsWith("PenEcho closed while this was running."))) return;
      this.writeDoc(project, rec.slug, F.setFront(md, { status:"working", why:null }));
      const rel = F.detailPath(rec.slug, step.id);
      if (this.store.exists(project, rel)) this.store.writeText(project, rel, F.setSection(this.store.readText(project, rel).text, "Stopped", null));
      return;
    }
    if (!step || !AGENT_STEPS.has(step.kind) || ARCHIVED.has(doc.status)) return;
    // Reconcile late completion for an open Work interrupted while waiting on a background task or mid-turn Antigravity check, without ever overwriting a newer Retry/Work.
    if (!step.done && doc.status === "stopped" && (doc.front.why === PENDING_TASK_STOPPED || doc.front.why === AGY_UNVERIFIED_STOPPED)) {
      const stepIdx = doc.steps.indexOf(step);
      const hasNewerWork = doc.steps.slice(stepIdx + 1).some(s => F.AGENT_LIKE(s));
      if (hasNewerWork || this.heldWorks(project, rec.slug).length || this.ownWork(project, rec.slug, rec, doc.steps)?.id !== step.id) return;
      this.writeDoc(project, rec.slug, F.setFront(md, { status:"working", why:null }));
      const rel = F.detailPath(rec.slug, step.id);
      if (this.store.exists(project, rel)) {
        const detail = F.setFront(F.setSection(this.store.readText(project, rel).text, "Stopped", null), { "stop why":null, "resets at":null });
        this.store.writeText(project, rel, detail);
      }
      return;
    }
    if (!step.done) { this.continueCutOff(project, rec, { heard:true }); return; }
    md = F.updateSteps(md, steps => {
      const s = steps.find(x => x.id === rec.stepId);
      const replaces = s.replaces && /^[a-z0-9-]+$/.test(s.replaces) ? `<!-- penecho-replaces: ${s.replaces} -->` : "";
      s.done = false; s.took = ""; delete s.off;
      s.body = [...F.linkLines(s.body).filter(line => !/^\s*\[details\]\(/i.test(line)), replaces].filter(Boolean).join("\n\n");
    });
    this.writeDoc(project, rec.slug, F.setFront(md, { status:"working", why:null, finished:null }));
    // There is something new to review.
    this.setReviewed(project, rec.slug, doc, step, false);
    this.setRating(project, rec.slug, doc, step, { rating:null });
  }
  // A conversation in another app whose open Work was stopped as cut off ("PenEcho closed while this was running") after a long quiet
  // stretch, such as a tool waiting hours for a permission, and which then carried on. Never a run PenEcho lost in a restart
  // (rec.interrupted): carryOn or Retry continues that one. Its proof is what it did after the stop, or what is heard from it right now.
  cutOffStep(project, rec, { heard = false } = {}) {
    if (!rec.slug || !rec.stepId || rec.interrupted) return null;
    let doc; try { doc = this.parsedDoc(project, rec.slug); } catch { return null; }
    const step = doc.steps.find(s => s.id === rec.stepId), key = this.key(project, rec.slug);
    const why = doc.front.why || "";
    if (doc.status !== "stopped" || !TRANSIENT_STOP_REASONS.has(why) || !step || step.done || !AGENT_STEPS.has(step.kind)) return null;
    if (doc.steps.slice(doc.steps.indexOf(step) + 1).some(s => F.AGENT_LIKE(s)) || this.runs.has(key) || this.heldWorks(project, rec.slug).length || this.ownWork(project, rec.slug, rec, doc.steps)?.id !== step.id) return null;
    if (heard) return step;
    if (!String(rec.lastSay || "").trim() && !(rec.agent === "antigravity" && String(rec.turnDoneAnswer || "").trim())) return null;
    if (rec.agent === "antigravity" && String(rec.turnDoneAnswer || "").trim()) return step;
    const rows = this.activity.load(project, rec.slug).rows, stop = rows.findLastIndex(r => r.kind === "error" && r.text === why && r.step === step.id);
    return stop >= 0 && rows.slice(stop + 1).some(r => r.step === step.id && r.kind === "say") ? step : null;
  }
  continueCutOff(project, rec, proof) {
    const step = this.cutOffStep(project, rec, proof);
    if (!step) return false;
    const md = this.readDoc(project, rec.slug), prevWhy = F.parseLine(md).front.why || INTERRUPTED;
    this.writeDoc(project, rec.slug, F.setFront(md, { status:"working", why:null }));
    this.clearFalseInterruptDetail(project, rec.slug, step.id, prevWhy);
    this.activity.renote(project, rec.slug, prevWhy, "The original agent continued this Work.", step.id);
    return true;
  }
  // Whether someone has looked at a Work is one line in its own detail file. The Topic stays as it was, and the line doesn't read as updated.
  // Accepting can also record a chosen output file and vote (rate) the agent that made it.
  setReviewed(project, slug, doc, step, on, opts = {}) {
    const rel = this.stepDetail(project, slug, step), md = this.store.exists(project, rel) ? this.store.readText(project, rel).text : F.setSection(F.initialDetail({ slug, title:doc.title || slug, label:step.label, who:step.who || "agent", started:step.when || F.nowLabel(), asks:F.asksFor(doc.steps, step), now:"" }), "Now", null);
    const cur = F.splitFront(md).front;
    const patch = {};
    let changed = false;
    if (Boolean(cur.reviewed) !== on) {
      patch.reviewed = on ? F.nowLabel() : null;
      changed = true;
    }
    if (on) {
      if (opts.declined === true) {
        if (!cur.declined) { patch.declined = F.nowLabel(); changed = true; }
        const cleanDeclined = Array.isArray(opts.declinedOutputs)
          ? [...new Set(opts.declinedOutputs.map(x => String(x || "").replace(/[\r\n]+/g, " ").trim().slice(0, 500)).filter(Boolean))].slice(0, 20)
          : [];
        const declJson = cleanDeclined.length ? JSON.stringify(cleanDeclined) : null;
        if ((cur["declined outputs"] || null) !== declJson) { patch["declined outputs"] = declJson; changed = true; }
        const cleanDeclNote = opts.declinedNote !== undefined
          ? String(opts.declinedNote || "").replace(/\s+/g, " ").trim().slice(0, 280)
          : "";
        if (opts.declinedNote !== undefined && (cur["declined note"] || "") !== cleanDeclNote) {
          patch["declined note"] = cleanDeclNote || null;
          changed = true;
        }
        if (cur["chosen output"] || cur["chosen output title"] || cur["chosen outputs"]) {
          patch["chosen output"] = null;
          patch["chosen output title"] = null;
          patch["chosen outputs"] = null;
          changed = true;
        }
        if (cur["rating note"] && /^(?:accepted|you chose)\b/i.test(String(cur["rating note"]))) {
          patch.rating = null;
          patch["user score"] = null;
          patch["rating note"] = null;
          patch["rated at"] = null;
          changed = true;
        }
      } else {
        if (opts.chosenOutputs !== undefined || opts.chosenOutput !== undefined) {
          const listIn = Array.isArray(opts.chosenOutputs)
            ? opts.chosenOutputs
            : (opts.chosenOutput ? [opts.chosenOutput] : []);
          const cleanList = [...new Set(listIn.map(x => String(x || "").replace(/[\r\n]+/g, " ").trim().slice(0, 500)).filter(Boolean))].slice(0, 12);
          const cleanOut = String(opts.chosenOutput !== undefined ? opts.chosenOutput : (cleanList[0] || "")).replace(/[\r\n]+/g, " ").trim().slice(0, 500);
          if (cleanOut && !cleanList.includes(cleanOut)) cleanList.unshift(cleanOut);
          const cleanTitle = String(opts.chosenOutputTitle || "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
          const listJson = cleanList.length ? JSON.stringify(cleanList) : null;
          if ((cur["chosen output"] || "") !== cleanOut) { patch["chosen output"] = cleanOut || null; changed = true; }
          if ((cur["chosen output title"] || "") !== cleanTitle) { patch["chosen output title"] = cleanOut && cleanTitle ? cleanTitle : null; changed = true; }
          if ((cur["chosen outputs"] || null) !== listJson) { patch["chosen outputs"] = listJson; changed = true; }
        }
        if ((opts.clearDeclined !== false) && (cur.declined || cur["declined outputs"] || cur["declined note"])) {
          patch.declined = null;
          patch["declined outputs"] = null;
          patch["declined note"] = null;
          changed = true;
        }
        if (opts.autoRate) {
          const rawScore = opts.userScore != null && Number.isFinite(Number(opts.userScore)) ? Math.max(1, Math.min(5, Math.round(Number(opts.userScore) * 10) / 10)) : null;
          const alreadyRated = cur.rating === "good" || cur.rating === "bad";
          if (!alreadyRated || opts.chosenOutput || (Array.isArray(opts.chosenOutputs) && opts.chosenOutputs.length)) {
            const cleanNote = String(opts.ratingNote || "").replace(/\s+/g, " ").trim().slice(0, 280);
            if (cur.rating !== "good") { patch.rating = "good"; changed = true; }
            if (rawScore != null && String(cur["user score"] || "") !== String(rawScore)) { patch["user score"] = String(rawScore); changed = true; }
            if (cleanNote && (cur["rating note"] || "") !== cleanNote && (!alreadyRated || opts.chosenOutput || (Array.isArray(opts.chosenOutputs) && opts.chosenOutputs.length))) { patch["rating note"] = cleanNote; changed = true; }
            if (!cur["rated at"]) { patch["rated at"] = F.nowLabel(); changed = true; }
          }
        }
      }
    } else {
      if (opts.clearChosen !== false && (cur["chosen output"] || cur["chosen output title"] || cur["chosen outputs"])) {
        patch["chosen output"] = null;
        patch["chosen output title"] = null;
        patch["chosen outputs"] = null;
        changed = true;
      }
      if (cur.declined || cur["declined outputs"] || cur["declined note"]) {
        patch.declined = null;
        patch["declined outputs"] = null;
        patch["declined note"] = null;
        changed = true;
      }
      if (opts.clearAutoRating && (cur.rating || cur["user score"] || cur["rating note"])) {
        patch.rating = null;
        patch["user score"] = null;
        patch["rating note"] = null;
        patch["rated at"] = null;
        changed = true;
      }
    }
    if (!changed) return false;
    this.store.writeText(project, rel, F.setFront(md, patch));
    this.lineMemo?.delete(this.key(project, slug));
    return true;
  }
  // Quality rating ("good" | "bad" | null), optional 1-5 user score, and optional note live in the Work's detail file so Topic timestamps stay untouched.
  setRating(project, slug, doc, step, { rating, note, score } = {}) {
    const rel = this.stepDetail(project, slug, step), md = this.store.exists(project, rel) ? this.store.readText(project, rel).text : F.setSection(F.initialDetail({ slug, title:doc.title || slug, label:step.label, who:step.who || "agent", started:step.when || F.nowLabel(), asks:F.asksFor(doc.steps, step), now:"" }), "Now", null);
    const cur = F.splitFront(md).front;
    const rawScore = score != null && Number.isFinite(Number(score)) ? Math.max(1, Math.min(5, Math.round(Number(score) * 10) / 10)) : null;
    const cleanRating = rating === "good" || rating === "bad" ? rating : (rawScore != null ? (rawScore >= 3.5 ? "good" : "bad") : null);
    const hasScore = score !== undefined;
    const cleanScore = cleanRating ? (hasScore ? (rawScore != null ? String(rawScore) : null) : (cur["user score"] || null)) : null;
    const hasNote = note !== undefined;
    const cleanNote = cleanRating ? (hasNote ? String(note || "").replace(/\s+/g, " ").trim().slice(0, 280) : (cur["rating note"] || "")) : "";
    if ((cur.rating || null) === cleanRating && (cur["user score"] || null) === cleanScore && (cur["rating note"] || "") === cleanNote) return;
    this.store.writeText(project, rel, F.setFront(md, {
      rating: cleanRating,
      "user score": cleanScore,
      "rating note": cleanNote || null,
      "rated at": cleanRating ? (cur.rating === cleanRating && cur["rated at"] ? cur["rated at"] : F.nowLabel()) : null,
    }));
    this.lineMemo?.delete(this.key(project, slug));
  }
  // Difficulty tier ("light" | "standard" | "heavy" | null) set by the person lives in the Work's detail file.
  setScope(project, slug, doc, step, { scope } = {}) {
    const rel = this.stepDetail(project, slug, step), md = this.store.exists(project, rel) ? this.store.readText(project, rel).text : F.setSection(F.initialDetail({ slug, title:doc.title || slug, label:step.label, who:step.who || "agent", started:step.when || F.nowLabel(), asks:F.asksFor(doc.steps, step), now:"" }), "Now", null);
    const cur = F.splitFront(md).front;
    const cleanScope = scope === "light" || scope === "standard" || scope === "heavy" ? scope : null;
    if ((cur.scope || null) === cleanScope) return;
    this.store.writeText(project, rel, F.setFront(md, { scope:cleanScope }));
    this.lineMemo?.delete(this.key(project, slug));
  }
  // Coordinator/user `rate` metadata lives in the Work's detail file (alongside manual Good/Not good and --review.md)
  // so PenEcho CLI (~/.penecho) and Desktop (~/Library/Application Support/PenEcho) share one complete rating history.
  setWorkOrchRating(project, slug, workId, fields = {}) {
    if (!project || !slug || !workId || !this.store || !this.parsedDoc) return false;
    if (this.store.isDeleted?.(project, slug)) return false;
    let doc;
    try { doc = this.parsedDoc(project, slug); } catch { return false; }
    const step = doc.steps.find(s => s.id === String(workId));
    if (!step) return false;
    const rel = this.stepDetail(project, slug, step);
    if (!rel) return false;
    const md = this.store.exists(project, rel)
      ? this.store.readText(project, rel).text
      : F.setSection(F.initialDetail({ slug, title:doc.title || slug, label:step.label, who:step.who || "agent", started:step.when || F.nowLabel(), asks:F.asksFor(doc.steps, step), now:"" }), "Now", null);
    const patch = {};
    if ("score" in fields) patch["orch score"] = fields.score != null && Number.isFinite(Number(fields.score)) ? String(Math.round(Number(fields.score) * 10) / 10) : null;
    if ("source" in fields) patch["orch source"] = fields.source ? String(fields.source).trim() : null;
    if ("by" in fields) patch["orch by"] = fields.by ? String(fields.by).trim() : null;
    if ("scoredAt" in fields) patch["orch scored at"] = fields.scoredAt ? String(fields.scoredAt).trim() : null;
    if ("note" in fields) patch["orch note"] = fields.note ? String(fields.note).replace(/\s+/g, " ").trim().slice(0, 500) : null;
    if ("kind" in fields) patch["orch kind"] = fields.kind ? String(fields.kind).trim().toLowerCase() : null;
    if ("verdict" in fields) patch["orch verdict"] = fields.verdict ? String(fields.verdict).trim().toLowerCase() : null;
    if ("outcome" in fields) patch["orch outcome"] = fields.outcome != null && Number.isFinite(Number(fields.outcome)) ? String(Math.round(Number(fields.outcome) * 10) / 10) : null;
    if ("verification" in fields) patch["orch verification"] = fields.verification != null && Number.isFinite(Number(fields.verification)) ? String(Math.round(Number(fields.verification) * 10) / 10) : null;
    if ("safety" in fields) patch["orch safety"] = fields.safety != null && Number.isFinite(Number(fields.safety)) ? String(Math.round(Number(fields.safety) * 10) / 10) : null;
    if ("ignored" in fields) patch["orch ignored"] = fields.ignored ? "yes" : null;
    if ("scope" in fields) {
      const cleanScope = String(fields.scope || "").trim().toLowerCase();
      patch["orch scope"] = cleanScope === "light" || cleanScope === "standard" || cleanScope === "heavy" ? cleanScope : null;
      patch["orch scope source"] = patch["orch scope"] && fields.scopeSource ? String(fields.scopeSource).trim() : null;
    }
    const next = F.setFront(md, patch);
    if (next === md) return false;
    this.store.writeText(project, rel, next);
    this.lineMemo?.delete(this.key(project, slug));
    return true;
  }
};
