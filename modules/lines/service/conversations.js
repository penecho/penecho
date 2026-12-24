"use strict";
// Conversations held in another app: finding them, following them, opening them there.
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const Git = require("../../../packages/platform/git.js");
const { failure } = require("../../projects/store.js");
const { openQuestion } = require("../../agents/conversations.js");
const { fromFolder } = require("../../agents/agents.js");
const StopWhy = require("../../projects/stop-why.js");
const { AGY_UNVERIFIED_STOPPED, INTERRUPTED, PENDING_TASK_STOPPED, TRANSIENT_STOP_REASONS } = require("./stop-notes.js");
const { AGENT_STEPS, ARCHIVED, beforeOpenMerge, conversationBranch, labelTime, liveId, offMainDoc, openSteps, stepsAfterLastAsk, wantsWork } = require("./steps.js");
const { LEFT_WORKING_MS } = require("./names.js");

module.exports = class ConversationsPart {
  // Someone asked for what was said lately in this project's folders. Afterwards, the home no longer needs to offer it.
  async syncRecent(project, options) {
    const result = await this.conversations.syncRecent(project, options);
    project.synced = true;
    this.store.save();
    this.sync(project);
    return result;
  }
  conversationStillGoing(project, rec) {
    if (this.store.isDeleted(project, rec.slug)) return;
    const key = this.key(project, rec.slug), all = this.live.get(key) || new Map(), mine = all.get(liveId(rec));
    all.set(liveId(rec), { agent:rec.agent, asking:openQuestion(rec), now:rec.now || "Working", saying:rec.saying || "", started:mine?.started || rec.lastAt || Date.now(), workdir:rec.cwd, via:rec.via, sessionId:rec.id, stepId:rec.stepId || "" });
    this.live.set(key, all);
  }
  // The conversation in another app whose Work this is, made for what was said there (conversationWords, conversationTopic), or null.
  // A conversation PenEcho started for its own run is bound to that run's Work too, but it never owns a Work this way.
  appOwner(project, slug, stepId) {
    for (const rec of this.projectConversations(project)) {
      if (rec.projectId === project.id && rec.slug === slug && rec.appStep === stepId && rec.stepId === stepId) return rec;
    }
    return null;
  }
  // Open Work currently owned by a live conversation in another app (e.g. Codex desktop).
  liveAppWork(project, slug, steps) {
    const entries = [...(this.live.get(this.key(project, slug))?.values() || [])];
    let latest = null;
    for (const entry of entries) {
      const step = (entry.stepId && steps.find(s => s.id === entry.stepId && !s.done))
        || steps.find(s => !s.done && AGENT_STEPS.has(s.kind) && (!entry.agent || s.who === entry.agent))
        || null;
      if (step && (!latest || step.index > latest.step.index)) latest = { step, agent:entry.agent || step.who || "" };
    }
    return latest;
  }
  // Two agents can share a line, and each keeps its own Work. This is the one that belongs to this conversation: the one it has open, or else the latest nobody else is busy with.
  ownWork(project, slug, rec, steps) {
    const key = this.key(project, slug), busy = new Set(this.heldWorks(project, slug).map(run => run.stepId));
    for (const [id, entry] of this.live.get(key) || []) if (id !== liveId(rec) && entry.stepId) busy.add(entry.stepId);
    const open = steps.filter(s => !s.done && AGENT_STEPS.has(s.kind) && !busy.has(s.id));
    // Another agent's Work is never this conversation's, even in the moment after a restart before that agent is heard from again.
    return open.find(s => s.id === rec.stepId) || open.filter(s => !s.who || s.who === rec.agent).pop() || null;
  }
  // Its reply came after its Work was closed and nothing opened it again, as when PenEcho restarted in between. The reply still belongs on that Work.
  async lateReply(project, slug, rec, steps) {
    const work = rec.lastSay && steps.find(s => s.id === rec.stepId && s.done && AGENT_STEPS.has(s.kind)), summary = F.summaryOf(rec.lastSay);
    if (!work || !summary || String(work.body || "").includes(summary)) return;
    if (await this.closeDetail(project, slug, work.id, { result:rec.lastSay, took:work.took, ended:this.heardUntil(rec), who:rec.agent }) === false || this.ownerLost()) return false;
    this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => { const s = steps.find(x => x.id === work.id); if (s) { if (rec.agent) s.who = rec.agent; s.body = F.linkLines(s.body).filter(line => !/^\s*\[details\]\(/i.test(line)).join("\n\n"); F.closeStep(s, { slug, summary }); } }));
  }
  // Pasted without context into a conversation on another Topic. Only your exact words count here, because moving a conversation on a near match would lose its place.
  pastedFor(project, own, words, files = []) {
    const topics = this.store.scan(project).topics.filter(t => !ARCHIVED.has(t.doc.status)), mine = topics.find(t => t.slug === own);
    if (mine && F.unsentMatching(mine.doc, words, files)) return "";
    return topics.find(t => t.slug !== own && F.unsentSaying(t.doc, words))?.slug || "";
  }
  // The Topic holding an Ask that this message is, wherever it was pasted.
  topicWaitingFor(project, words, files = []) {
    return this.store.scan(project).topics.find(t => !ARCHIVED.has(t.doc.status) && F.unsentMatching(t.doc, words, files))?.slug || "";
  }
  // The project whose line this message was pasted from, when that is another project than the one whose folder the agent is in.
  // Pasted with context it names that line's file. Without, only a conversation on no line yet moves, and only on an Ask word for word that nothing here is waiting for.
  pastedElsewhere(project, rec, text, words, files = []) {
    // Another project's folder gone, or unreadable, says nothing about this conversation: that project is passed over, never a reason to stop this one's import.
    const others = this.store.projects.filter(p => p.id !== project.id && p.follow !== false && p.docsPath && fs.existsSync(p.docsPath));
    const attempt = (other, look) => { try { return look(other); } catch { return false; } };
    const named = others.find(other => attempt(other, o => { const topic = F.parseHandoff(text, o.docsPath).topic; return topic && this.isLine(o, topic); }));
    if (named || rec.slug || !words || this.topicWaitingFor(project, words, files)) return named || null;
    return others.find(other => attempt(other, o => this.store.scan(o).topics.some(t => !ARCHIVED.has(t.doc.status) && F.unsentSaying(t.doc, words)))) || null;
  }
  // Only the folder's project can read the conversation, so it keeps reading and hands each message on.
  async moveConversation(project, rec, to) {
    if (rec.slug && !this.store.isDeleted(project, rec.slug)) await this.conversationQuiet(project, rec).catch(() => {});
    const reader = rec.readBy || project.id;
    Object.assign(rec, { projectId:to.id, slug:"", stepId:"", appStep:"", lastSay:"" });
    if (reader === to.id) delete rec.readBy; else rec.readBy = reader;
    this.conversations?.syncRecordIndex?.(rec);
    this.sync(project);
  }
  importAskSeen(project, rec, at) {
    if (!rec.importEvent) return false;
    const slug = rec.slug || rec.reservedSlug;
    if (!slug || !this.store.exists(project, L.linePath(slug))) return false;
    const doc = F.parseLine(this.readDoc(project, slug));
    const marker = `<!-- penecho-import: ${rec.importEvent} -->`;
    const index = doc.steps.findIndex(s => s.kind === "ask" && s.body.includes(marker));
    if (index < 0) return false;
    const work = doc.steps.slice(index + 1).find(s => AGENT_STEPS.has(s.kind));
    if (!work) throw failure("IMPORT_CONFLICT", "The imported Ask's Run is missing; its history has been preserved.", 409);
    Object.assign(rec, { slug, projectId:project.id, stepId:work.id, appStep:work.id, workStarted:at || rec.workStarted || Date.now() });
    this.conversations?.syncRecordIndex?.(rec);
    rec.replayThrough = work.done ? /<!-- penecho-import-through: ([a-f0-9]{64}) -->/.exec(work.body)?.[1] || "" : "";
    this.remember(project, slug, rec.agent, rec.id, work.kind, rec.cwd, { agent:rec.agent, workId:work.id });
    return true;
  }
  async conversationTopic(project, rec, words, at, pictures = [], files = [], named = "") {
    // A new conversation in another app is a new line. It joins a line only when what it says was pasted from one of that line's Asks.
    let slug = named || this.topicWaitingFor(project, words, files);
    if (slug) {
      rec.slug = slug; rec.projectId = project.id;
      this.conversations?.syncRecordIndex?.(rec);
      await this.conversationWords(project, rec, words, at, pictures, files);
    } else {
      ({ slug } = await this.createTopic(project, { text:words || (pictures.length || !files.length ? "See the picture." : "See the file."), ...(words || !pictures.length ? {} : { title:F.pictureTitle(pictures.map(pic => (typeof pic === "string" ? pic : pic?.name || pic?.path || ""))) }), kinds:["ask", "work"], start:false, conversation:rec, at, pictures, attached:files }));
      rec.slug = slug; rec.projectId = project.id;
      this.conversations?.syncRecordIndex?.(rec);
      rec.stepId = rec.appStep = this.currentStep(project, slug);
      rec.workStarted = at || Date.now();
      rec.head = await this.headIn(rec.cwd); rec.headAt = rec.cwd;
      this.activity.add(project, slug, { kind:"start", agent:rec.agent, via:rec.via, at:at || Date.now(), step:rec.stepId });
    }
    const steps = F.parseLine(this.readDoc(project, slug)).steps, work = [...steps].reverse().find(s => AGENT_STEPS.has(s.kind));
    this.remember(project, slug, rec.agent, rec.id, work?.kind || "work", rec.cwd, work ? { agent:rec.agent, workId:work.id } : {});
    this.sync(project);
  }
  // The commit a piece of work started from, if it is still in that checkout. Two checkouts' commits say nothing about what this work changed.
  workFrom(rec) { return rec.headAt && rec.headAt !== rec.cwd ? "" : rec.head; }
  async headIn(folder) { return folder && await Git.isRepo(folder) ? Git.headOf(folder) : ""; }
  tookSince(rec, at) { return rec.workStarted ? `${Math.max(1, Math.round((this.heardUntil(rec, at) - rec.workStarted) / 60000))} min` : F.nowLabel(); }
  // When a conversation's work last moved: what it said, or a helper of its at work. 0 when nothing says, and then it is now.
  heardUntil(rec, at = 0) { return Math.max(at || 0, rec.lastAt || 0, rec.heardAt || 0); }
  // Someone said more in the other app. It joins the Topic in their words, and what they said before it is done. No agent is woken: that conversation is already handling it.
  async conversationWords(project, rec, words, at, pictures = [], files = []) {
    if (this.store.isDeleted(project, rec.slug)) return;
    const slug = rec.slug, when = F.nowLabel(new Date(at || Date.now()));
    let md = this.readDoc(project, slug);
    // This may be an Ask already here, marked Not sent. It becomes this message, in the words really sent, so nothing is there twice.
    const waiting = F.unsentMatching(F.parseLine(md), words, files), kept = waiting ? F.linkLines(waiting.body) : [];

    // Its own pictures, pasted into the app's box, come back with it, often converted to another format. The Ask already holds them.
    const fresh = waiting && pictures.length <= kept.join("\n").split("![").length - 1 ? [] : pictures;
    const refs = [...new Set([...kept, ...this.attachedRefs(project, slug, files), ...this.savePictures(project, slug, fresh)])];
    const ask = F.askStep({ words:words || "", refs, when, via:rec.via || "" });
    if (rec.importEvent) ask.body += `\n\n<!-- penecho-import: ${rec.importEvent} -->`;
    const doc = F.parseLine(md), open = this.ownWork(project, slug, rec, doc.steps), said = rec.lastSay, took = this.tookSince(rec, at);
    const failed = rec.agent === "codex" && rec.turnError;
    if (open && (said || failed)) {
      const made = await this.followAgentBranch(project, slug, open.id, rec.workStarted);
      if (await this.closeDetail(project, slug, open.id, { stopped:failed || "", why:failed ? StopWhy.stopWhyOf(failed).why : "", result:said, took, workdir:rec.cwd, from:this.workFrom(rec), branch:rec.branch || doc.front.branch, started:rec.workStarted, ended:this.heardUntil(rec, at), who:rec.agent, ...this.madeIn(project, made) }) === false) return;
    }
    else if (said) { await this.lateReply(project, slug, rec, doc.steps); md = this.readDoc(project, slug); }
    if (this.ownerLost()) return;
    md = this.readDoc(project, slug);
    md = F.updateSteps(md, steps => {
      if (waiting) {
        const index = steps.findIndex(s => F.isUnsent(s) && s.id === waiting.id && s.body === waiting.body);
        if (index >= 0) steps.splice(index, 1);
      }
      const cur = open && steps.find(s => s.id === open.id);
      // Two messages in a row before the agent has answered belong to the same piece of work.
      if (cur && !said && !failed) { steps.splice(steps.indexOf(cur), 0, ask); return; }
      if (cur) {
        if (rec.agent) cur.who = rec.agent;
        F.closeStep(cur, { slug, took, summary:F.summaryOf(said) || failed || "Done" });
        if (failed) cur.off = "stopped";
        if (rec.previousEvent) cur.body += `\n\n<!-- penecho-import-through: ${rec.previousEvent} -->`;
      }
      beforeOpenMerge(steps, ask, F.workStep({ who:rec.agent }));
    });
    const base = doc.front.base;
    const g = this.lineGit(project, doc);
    if (rec.branch && !this.hasBranches(g)) await this.watchTrunk(g);
    const trunk = this.hasBranches(g) ? this.trunkOf(g) : "";
    md = F.setFront(md, { status:"working", why:null, commit:null, landed:null, finished:null, "new branch from":null, who:`@${rec.agent}`, ...(conversationBranch(rec, F.parseLine(md), trunk) ? { branch:rec.branch } : {}), ...(doc.front.source ? {} : { source:rec.via || null }) });
    this.writeDoc(project, slug, md);
    this.markSeen(project, slug);
    // The Work just made for it. Never the one PenEcho's own run is on, or that run's Work would seem to be this conversation's (PE-503).
    rec.stepId = rec.appStep = open && !said && !failed ? open.id : this.ownWork(project, slug, { ...rec, stepId:"" }, F.parseLine(md).steps)?.id || (this.runs.has(this.key(project, slug)) ? "" : this.currentStep(project, slug));
    if (said || !open || !rec.workStarted) { rec.workStarted = at || Date.now(); rec.head = await this.headIn(rec.cwd); rec.headAt = rec.cwd; }
    this.sync(project);
  }
  // Another PenEcho reading the same folder ended this conversation's turn and wrote its result. Only this PenEcho's own note that it was going is left:
  // kept, it holds the line at Working for good, so it goes and the line is brought up to date.
  async conversationEndedElsewhere(project, rec) {
    if (!rec.slug || this.store.isDeleted(project, rec.slug)) return;
    const key = this.key(project, rec.slug), all = this.live.get(key);
    if (!all?.delete(liveId(rec))) return;
    if (!all.size) this.live.delete(key);
    this.sync(project);
    if (!this.runs.has(key) && !this.live.has(key) && !this.conversations?.shared?.hasLiveLineOwner?.(project, rec.slug)) await this.next(project, rec.slug, { start:this.handBack.delete(key), at:this.heardUntil(rec) });
  }
  // A line still Working when nothing here holds it: either every Work ended (step missed), or a crash/sync left an open
  // step with no tracked run. Left for a minute first, so a run still starting or saving its result settles normally.
  leftWorking(project, t) {
    if (t.doc.status !== "working" || Date.now() - (t.mtime || 0) < LEFT_WORKING_MS) return false;
    const key = this.key(project, t.slug);
    if (this.runs.has(key) || this.live.has(key) || this.lanes.get(key)?.size || this.heldWorks(project, t.slug).length || this.startsNow.has(key) || this.advancing.has(key)) return false;
    if (this.orphansOf(project, t.slug).length) return false;
    if (this.conversations?.shared?.hasLiveLineOwner?.(project, t.slug)) return false;
    for (const rec of this.projectConversations(project)) {
      if (rec.projectId === project.id && rec.slug === t.slug && (((rec.active || rec.turnOpen) && this.conversations.isActive(rec)) || this.conversations.shared?.hasLiveSessionOwner?.(project, rec))) return false;
    }
    return true;
  }
  async healLeftWorking(project, t) {
    if (!this.leftWorking(project, t)) return false;
    let doc = F.parseLine(this.readDoc(project, t.slug));
    if (doc.status !== "working") return false;
    const open = openSteps(doc.steps);
    if (!open.length && !wantsWork(doc.steps)) {
      await this.next(project, t.slug, { start:false });
      return true;
    }
    let endedAt = 0, closedAny = false;
    for (const step of open) {
      if (!AGENT_STEPS.has(step.kind)) continue;
      const closed = this.closeAlreadyEndedStep(project, t.slug, step);
      if (closed?.closed) { closedAny = true; endedAt = Math.max(endedAt, closed.at || 0); }
    }
    doc = F.parseLine(this.readDoc(project, t.slug));
    const left = openSteps(doc.steps), first = left[0];
    if (!first) {
      await this.next(project, t.slug, { start:false, at:endedAt });
      return true;
    }
    // Never skip a preceding human step (e.g. Sketch) to blame a later agent step.
    if (!AGENT_STEPS.has(first.kind) || first.who === "you") {
      await this.next(project, t.slug, { start:false, at:endedAt });
      return true;
    }
    // Only blame `first` as interrupted when it actually has evidence of a launch; untouched queued or externally written work becomes not-started.
    const hasDetail = this.store.exists(project, F.detailPath(t.slug, first.id));
    const stepRows = this.activity.load(project, t.slug).rows.filter(r => r.step === first.id);
    const startRow = stepRows.find(r => r.kind === "start");
    const lastRowAt = stepRows.reduce((m, r) => Math.max(m, r.at || 0), 0);
    if (hasDetail || startRow) {
      this.interruptWork(project, t.slug, first, INTERRUPTED, { started:startRow?.at || 0, at:lastRowAt || startRow?.at || 0 });
      this.sync(project);
      return true;
    }
    await this.next(project, t.slug, { start:false, at:endedAt });
    return true;
  }
  // A line marked stopped with a transient interrupt/watch reason even though every Work after its last Ask finished cleanly
  // (e.g., a second PenEcho interrupted it during endRun's save window or after a restart). Left for a minute first so an active save settles.
  finishedInterrupted(project, t) {
    if (t.doc.status !== "stopped" || !TRANSIENT_STOP_REASONS.has(t.doc.front.why) || Date.now() - (t.mtime || 0) < LEFT_WORKING_MS || openSteps(t.doc.steps).length || wantsWork(t.doc.steps)) return null;
    const key = this.key(project, t.slug);
    if (this.runs.has(key) || this.live.has(key) || this.lanes.get(key)?.size || this.heldWorks(project, t.slug).length || this.advancing.has(key)) return null;
    const recent = stepsAfterLastAsk(t.doc.steps).filter(s => F.AGENT_LIKE(s) && !F.isUnsent(s));
    if (!recent.length || recent.some(s => !s.done || s.off)) return null;
    let endedAt = 0;
    for (const s of recent) {
      const rel = this.stepDetail(project, t.slug, s);
      if (!this.store.exists(project, rel)) return null;
      const front = F.splitFront(this.store.readText(project, rel).text).front;
      if (!front.ended || front["stop why"]) return null;
      endedAt = Math.max(endedAt, labelTime(front.ended));
    }
    return { steps:recent, at:endedAt };
  }
  async healFinishedInterrupted(project, t) {
    const found = this.finishedInterrupted(project, t);
    if (!found) return false;
    const md = this.readDoc(project, t.slug), fresh = F.parseLine(md);
    if (fresh.status !== "stopped" || !TRANSIENT_STOP_REASONS.has(fresh.front.why) || openSteps(fresh.steps).length || wantsWork(fresh.steps)) return false;
    const prevWhy = fresh.front.why;
    for (const s of found.steps) {
      this.clearFalseInterruptDetail(project, t.slug, s.id, prevWhy);
      this.activity.renote(project, t.slug, prevWhy, "This Work had already finished.", s.id);
    }
    this.writeDoc(project, t.slug, F.setFront(md, { status:"working", why:null }));
    await this.next(project, t.slug, { start:false, at:found.at });
    return true;
  }
  // That conversation has finished its turn. Its last words become the result, and anything said here meanwhile goes to it now.
  async conversationQuiet(project, rec) {
    if (this.ownerLost()) return false;
    if (this.store.isDeleted(project, rec.slug)) return;
    const slug = rec.slug, key = this.key(project, slug), all = this.live.get(key);
    all?.delete(liveId(rec));
    if (!all?.size) this.live.delete(key);
    if (this.heldWorks(project, slug).some(run => run.stepId === rec.stepId || run.agent === rec.agent && run.sessionId === rec.id)) return;
    let doc; try { doc = F.parseLine(this.readDoc(project, slug)); } catch { return; }
    if (!ARCHIVED.has(doc.status) && await this.lateReply(project, slug, rec, doc.steps) === false) return false;
    if (this.ownerLost()) return false;
    const running = this.runs.has(key) || Boolean(this.conversations?.shared?.hasLiveLineOwner?.(project, slug));
    if (doc.status === "waiting" && !running) { return this.stoppedInApp(project, slug, rec, doc); }
    // Stopped as cut off, it went on and has now really finished: it ends with what it said.
    if (this.continueCutOff(project, rec)) doc = F.parseLine(this.readDoc(project, slug));
    if (doc.status !== "working") return;
    const open = this.ownWork(project, slug, rec, doc.steps), took = this.tookSince(rec);
    // PenEcho's own run on this Work is still closing it with its answer, which this conversation's record never holds (PE-527).
    if (open && this.finishing.has(`${key}:${open.id}`)) return;
    // While PenEcho's own run is on the line, this conversation's own Work still ends with its reply. The run keeps the line's status (PE-503).
    if (running && (!open || open.id !== rec.stepId || rec.appStep !== rec.stepId)) return;
    const askBefore = open ? [...doc.steps.slice(0, doc.steps.indexOf(open))].reverse().find(s => !F.AGENT_LIKE(s) && labelTime(s.when)) : null;
    const quietStarted = rec.workStarted || (askBefore ? labelTime(askBefore.when) : 0) || this.heardUntil(rec) || 0;
    const quietAt = this.heardUntil(rec) || quietStarted || 0;
    if (rec.interrupted && (rec.turnOpen || rec.recoveryError)) {
      if (open && !this.interruptWork(project, slug, open, rec.recoveryError || INTERRUPTED, { started:quietStarted, at:quietAt })) {
        const closed = this.closeAlreadyEndedStep(project, slug, open);
        if (closed?.closed) { this.sync(project); if (!running) await this.next(project, slug, { start:this.handBack.delete(key), at:closed.at }); }
      }
      return;
    }
    // A conversation that went quiet while a non-daemon background task was still pending or after a trailing
    // error did not finish cleanly: stop it honestly instead of marking it Done with an interim "Waiting..." reply (PE-758, PE-792).
    const openHeld = Boolean(open && this.heldWorks(project, slug).some(run => run.stepId === open.id));
    const agyUnverified = rec.agent === "antigravity" && typeof rec.turnDoneAnswer === "string" && !rec.turnDoneAnswer;
    if (open && !openHeld && rec.stepId === open.id && (rec.pendingTask || rec.turnError || agyUnverified)) {
      const why = rec.turnError || (rec.pendingTask ? PENDING_TASK_STOPPED : AGY_UNVERIFIED_STOPPED);
      if (running || rec.turnError) {
        const { why:stopWhy, resetsAt } = StopWhy.stopWhyOf(why);
        this.activity.fail(project, slug, why, open.id, quietAt);
        if (await this.closeDetail(project, slug, open.id, { stopped:why, why:stopWhy, resetsAt, result:rec.lastSay, took, workdir:rec.cwd, from:this.workFrom(rec), branch:rec.branch || doc.front.branch, started:quietStarted || rec.workStarted, ended:quietAt, who:rec.agent }) === false || this.ownerLost()) return false;
        if (running) this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => { const s = steps.find(x => x.id === open.id); if (s && !s.done) { if (rec.agent) s.who = rec.agent; s.done = true; s.off = "stopped"; } }));
        else await this.setStatus(project, slug, "stopped", { why });
        this.sync(project);
        return;
      }
      if (!this.interruptWork(project, slug, open, why, { started:quietStarted, at:quietAt })) {
        const closed = this.closeAlreadyEndedStep(project, slug, open);
        if (closed?.closed) { this.sync(project); if (!running) await this.next(project, slug, { start:this.handBack.delete(key), at:closed.at }); }
      }
      return;
    }
    // A run PenEcho started that went quiet without a word of reply was cut off, not finished: it stops with Retry instead of showing "Done".
    if (open && !running && rec.startedHere && rec.stepId === open.id && !String(rec.lastSay || "").trim()) {
      if (!this.interruptWork(project, slug, open, rec.recoveryError || INTERRUPTED, { started:quietStarted, at:quietAt })) {
        const closed = this.closeAlreadyEndedStep(project, slug, open);
        if (closed?.closed) { this.sync(project); if (!running) await this.next(project, slug, { start:this.handBack.delete(key), at:closed.at }); }
      }
      return;
    }
    rec.interrupted = false;
    // Which branch it is on may only have become clear since it started.
    const g = this.lineGit(project, doc);
    if (rec.branch && !this.hasBranches(g)) await this.watchTrunk(g);
    const trunk = this.hasBranches(g) ? this.trunkOf(g) : "";
    if (!running && conversationBranch(rec, doc, trunk)) this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { branch:rec.branch }));
    const ended = this.heardUntil(rec);
    const finalSay = rec.agent === "antigravity" && rec.turnDoneAnswer ? rec.turnDoneAnswer : rec.lastSay;
    if (open) {
      const made = await this.followAgentBranch(project, slug, open.id, rec.workStarted);
      if (await this.closeDetail(project, slug, open.id, { result:finalSay, took, workdir:rec.cwd, from:this.workFrom(rec), branch:rec.branch || doc.front.branch, started:rec.workStarted, ended, who:rec.agent, ...this.madeIn(project, made) }) === false || this.ownerLost()) return false;
      this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => { const s = steps.find(x => x.id === open.id); if (s) { if (rec.agent) s.who = rec.agent; F.closeStep(s, { slug, took, summary:F.summaryOf(finalSay) || s.out || "Done" }); if (rec.lastEvent) s.body += `\n\n<!-- penecho-import-through: ${rec.lastEvent} -->`; } }));
    }
    await this.makePictures(project);
    this.sync(project);
    if (running || this.live.has(key)) return;
    // Its status is brought up to date. An agent starts only for words you sent here while it was busy, never for what it said in its own app (PE-497).
    await this.next(project, slug, { start:this.handBack.delete(key), at:ended });
  }
  // It stopped in its own app on a question of its own, as a run here does: its Work keeps what it said and how long it took, still open for your answer.
  async stoppedInApp(project, slug, rec, doc) {
    const open = this.ownWork(project, slug, rec, doc.steps);
    if (!open || open.took || !rec.lastSay) { this.sync(project); return; }
    const took = this.tookSince(rec);
    if (await this.closeDetail(project, slug, open.id, { result:rec.lastSay, took, workdir:rec.cwd, from:this.workFrom(rec), branch:rec.branch || doc.front.branch, started:rec.workStarted, ended:this.heardUntil(rec), who:rec.agent }) === false || this.ownerLost()) return false;
    this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => { const s = steps.find(x => x.id === open.id); if (s) { if (rec.agent) s.who = rec.agent; F.closeStep(s, { slug, took, summary:F.summaryOf(rec.lastSay), done:false }); } }));
    this.sync(project);
  }
  followedStopTarget(run) {
    const { agent, sessionId } = run;
    const app = this.agents.desktop?.(agent, sessionId) ? this.agents.nameOf?.(agent) || agent : this.agents.appOnly?.(agent, sessionId)?.app;
    return { agent, app:app || "", terminal:!app && Boolean(this.agents.terminal?.(agent, sessionId)) };
  }
  async openConversation(project, slug, agent = "", step = "", forStop = false) {
    if (forStop) {
      const followed = step && [...(this.live.get(this.key(project, slug))?.values() || [])].find(run => run.stepId === step && run.agent === agent);
      if (!followed) throw failure("NOT_RUNNING", "This Run is no longer running in that app.", 409);
      const command = this.agents.desktop?.(agent, followed.sessionId) || this.agents.appOnly?.(agent, followed.sessionId);
      if (!command) throw failure("NO_DESKTOP", "Stop this Run in the app or terminal where it is running.");
      await this.runDesktop(command, followed.workdir);
      return { ok:true };
    }
    const who = this.conversationOf(project, slug, F.parseLine(this.readDoc(project, slug)), agent), session = who && this.sessions[this.key(project, slug)][who.agent];
    if (!session) throw failure("NOT_FOUND", "This Topic has no conversation yet.", 404);
    if (!who.canOpen && who.opensApp) { await this.runDesktop(this.agents.appOnly(who.agent, session.id), session.cwd); return { ok:true }; }
    await this.openDesktop(who.agent, this.conversationOfWork(project, slug, who.agent, step) || session.id, session.cwd);
    return { ok:true };
  }
  // A line can have had several conversations with one agent, and only the latest is remembered. What a followed conversation did is marked with its id.
  conversationOfWork(project, slug, agent, step) {
    if (!step) return "";
    for (const row of this.activity.load(project, slug).rows) {
      const id = row.step === step && String(row.id || "").split(":")[0];
      if (id && this.conversations.records[this.conversations.key(agent, id)]) return id;
    }
    return "";
  }
  // The first Paste button goes on to the agent's app, but only when that is certain to land in the right place: this agent's conversation on this line, or a new one in the line's folder if it has none here. Otherwise nothing opens, and what was copied is still there to paste.
  // OpenCode's app cannot be sent to a conversation. While it is open it comes forward all the same, named with the conversation to pick, and only when it is closed does a terminal open.
  // Kimi's app cannot either, and comes forward whenever it is installed. A conversation had in Kimi Code on the command line opens there again, in a terminal.
  async openForPaste(project, slug, agent = "") {
    try {
      const key = this.key(project, slug);
      if (this.runs.has(key)) return { opened:false };
      const doc = F.parseLine(this.readDoc(project, slug)), who = agent || this.conversationOf(project, slug, doc)?.agent || "", session = this.sessions[key]?.[who];
      if (!who) return { opened:false };
      const folder = session?.id ? session.cwd : offMainDoc(doc) ? project.docsPath : (await this.placeForLine(project, slug, doc))?.folder || this.codePath(this.lineGit(project, doc)) || project.docsPath;
      if (folder && !fs.existsSync(folder)) return { opened:false };
      const command = session?.id ? await this.conversations.stillOpens(who, session.id) && (this.agents.desktop?.(who, session.id) || this.agents.openApp?.(who, session.id) || this.terminalWindow(this.agents.terminalLine?.(who, session.id), folder)) : this.agents.desktopNew?.(who, folder) || this.agents.openApp?.(who) || this.terminalWindow(this.agents.terminalLine?.(who), folder);
      if (!command) return { opened:false };
      try { await this.runDesktop(command, folder); } catch (error) { if (command.file) fs.rmSync(command.file, { force:true }); throw error; }
      const title = command.picks && session?.id ? await this.conversations.titleOf?.(who, session.id) : "";
      // A new conversation started in that app goes to whatever folder it shows, so the hint names the line's.
      return { opened:true, app:command.app || this.agents.nameOf?.(who) || who, fresh:!session?.id, ...(command.picks ? { pick:true, ...(title ? { title } : {}), ...(!session?.id && folder ? { folder:path.basename(folder) } : {}) } : {}) };
    } catch { return { opened:false }; }
  }
  // For an agent whose app takes no links. A .command file opens in Terminal with no permission to drive it, which a script would need, and removes itself once it runs.
  terminalWindow(line, folder) {
    if (!line) return null;
    const file = path.join(this.directory, `open-${randomUUID()}.command`);
    fs.writeFileSync(file, `#!/bin/sh\nrm -f "$0"\n${fromFolder(`exec ${line}`, folder)}\n`, { mode:0o700 });
    return { command:"open", args:["-a", "Terminal", file], app:"Terminal", file };
  }
  // Where this Topic's work actually happens, so you can go and look at it.
  workdirOf(project, slug, doc, run) {
    if (run) return run.workdir;
    const session = this.sessions[this.key(project, slug)]?.[(doc.front.who || "").replace(/^@/, "")];
    if (doc.front.source && session?.cwd) return session.cwd;
    const code = this.codePath(this.lineGit(project, doc));
    if (!doc.front.branch) return !doc.front.source && code && !offMainDoc(doc) ? code : project.docsPath;
    const worktree = this.worktreeFor(project, slug);
    return fs.existsSync(worktree) ? worktree : "";
  }
};
