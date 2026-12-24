"use strict";
// Everything the menu of a Line can do.
const { randomUUID } = require("node:crypto");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const LINE_STATUS = require("../../../packages/shared/line-status.js");
const { failure, clip } = require("../../projects/store.js");
const WorkflowRun = require("../../workflows/workflow-run.js");
const Autopilot = require("../../workflows/autopilot.js");
const { stepRevision } = require("../../bots/step-revision.js");
const { LINE_ACTION_KEYS } = require("../../usage/usage-stats.js");
const { AGENT_STEPS, ARCHIVED, NOTES, WAITS_FOR_YOU, openSteps, wantsWork } = require("./steps.js");

module.exports = class LineActions {
  // Clear the questions for one Work or the whole Line without sending a reply.
  async dismissQuestions(project, slug, doc, stepId = "") {
    const key = this.key(project, slug);
    const qsState = this.lineQuestionsState(project, slug, doc);
    const target = stepId ? doc.steps.find(s => s.id === stepId && F.AGENT_LIKE(s)) : null;
    if (stepId && !target) throw failure("NOT_FOUND", "That Run is not on this Task any more.", 404);
    const dropped = target ? (qsState.byStep.get(target.id) || []) : qsState.allQuestions;
    const pending = qsState.allQuestions.filter(q => !q.ticked);
    const waitingForReply = this.isWaitingForReply(doc, pending);
    const plainWait = waitingForReply && !pending.length;
    const replyWork = plainWait ? openSteps(doc.steps)[0] || doc.steps.findLast(s => F.AGENT_LIKE(s) && !s.off && !F.isUnsent(s)) : null;
    const dismissReply = plainWait && (!target || target === replyWork);
    if (!dropped.length && !dismissReply) return;

    const droppedLine = new Set(dropped.filter(q => q.source === "line").map(q => q.id));
    const left = qsState.lineQuestions.filter(q => !droppedLine.has(q.id)).map(q => ({ ...q, workId:q.rawWorkId || q.workId || q.inlineWorkId || "" }));
    const current = this.readDoc(project, slug);
    let next = F.setAbove(current, F.QUESTIONS, left.length ? F.renderQuestions(left) : null);
    const closeIds = new Set(dropped.filter(q => !q.ticked && q.workId).map(q => q.workId));
    if (dismissReply && replyWork) closeIds.add(replyWork.id);
    // The run ended, but its step stayed open for an answer. Close it before settle checks for interrupted work.
    if (doc.status === "waiting" && closeIds.size && !this.startsNow.has(key)) {
      const active = [...this.heldWorks(project, slug), ...this.orphansOf(project, slug), ...(this.live.get(key)?.values() || [])];
      next = F.updateSteps(next, steps => {
        for (const s of steps) {
          if (!closeIds.has(s.id) || s.done || s.off || !AGENT_STEPS.has(s.kind) || s.who === "you" || active.some(run => !run.stepId || run.stepId === s.id)) continue;
          const owner = this.appOwner(project, slug, s.id);
          if (owner && (owner.active || owner.turnOpen) && this.conversations.isActive(owner)) continue;
          s.done = true;
        }
      });
    }
    if (waitingForReply) {
      const remaining = target && pending.find(q => q.workId !== target.id);
      next = F.setFront(next, { why:remaining?.text || null });
    }
    if (next !== current) this.writeDoc(project, slug, next);
    for (const s of target ? [target] : doc.steps.filter(F.AGENT_LIKE)) {
      const rel = this.stepDetail(project, slug, s);
      if (this.store.exists(project, rel) && qsState.byStep.get(s.id)?.some(q => q.source === "work")) {
        this.store.writeText(project, rel, F.setDetailQuestions(this.store.readText(project, rel).text, []));
      }
    }
    await this.settle(project, slug);
    this.lineMemo?.delete(key);
    this.sync(project);
  }
  // Shared single-Line review core used by both `review-all` and `review-tree`.
  async reviewLine(project, slug, doc, { allowNonFinished = true, allowQuestions = true } = {}) {
    const key = this.key(project, slug);
    // Mark reviewed always succeeds unless a job is actively working in the Line.
    if (this.heldWorks(project, slug).length || this.orphansOf(project, slug).length || this.live.get(key)?.size) throw failure("BUSY", "This Task is still running. Wait for it to finish.", 409);
    // A Work the person stopped is part of what the line finished, so it is reviewed too (PE-757). A discarded or carried-on Work is not.
    const reviewable = step => F.AGENT_LIKE(step) && step.done && (!step.off || step.off === "stopped");
    let worksMarked = 0, clearedTodo = false, settled = false;
    for (const step of doc.steps) if (reviewable(step) && this.setReviewed(project, slug, doc, step, true)) worksMarked++;
    if (doc.front.todo) {
      this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { todo:null }));
      clearedTodo = true;
    }
    // A stopped, waiting, or stale-working line with no running jobs ends here without retrying (PE-527, PE-773),
    // and any unticked questions are cleared when allowed so the click always sticks.
    const nonFinished = !F.FINISHED.has(doc.status) && doc.status !== "ready" && doc.status !== NOTES;
    const qsState = this.lineQuestionsState(project, slug, doc);
    const hasQuestions = qsState.allQuestions.some(q => !q.ticked);
    if ((nonFinished && allowNonFinished) || (hasQuestions && allowQuestions)) {
      if (allowQuestions) {
        for (const s of doc.steps) {
          if (!F.AGENT_LIKE(s)) continue;
          const rel = this.stepDetail(project, slug, s);
          if (this.store.exists(project, rel) && qsState.byStep.get(s.id)?.some(q => q.source === "work")) {
            this.store.writeText(project, rel, F.setDetailQuestions(this.store.readText(project, rel).text, []));
          }
        }
      }
      const open = nonFinished && allowNonFinished ? new Set(openSteps(doc.steps).filter(F.AGENT_LIKE).map(s => s.id)) : new Set();
      const current = this.readDoc(project, slug);
      let next = allowQuestions ? F.setAbove(current, F.QUESTIONS, null) : current;
      if (open.size) next = F.updateSteps(next, steps => { for (const s of steps) if (open.has(s.id)) { s.done = true; s.off = "stopped"; } });
      if (next !== current) this.writeDoc(project, slug, next);
      // Any Work ended by this click is reviewed too, so the line cannot ask again for a mark it already has.
      if (open.size) {
        const ended = F.parseLine(this.readDoc(project, slug));
        for (const step of ended.steps) if (open.has(step.id) && reviewable(step) && this.setReviewed(project, slug, ended, step, true)) worksMarked++;
      }
      if (nonFinished && allowNonFinished) { await this.settle(project, slug); settled = true; }
    }
    if (worksMarked || clearedTodo || settled || allowQuestions) this.lineMemo?.delete(key);
    return { worksMarked, clearedTodo, settled };
  }
  // ---------- What you can do to a Topic ----------
  async archiveJob(project, slug, doc, expectedChildren) {
    if (ARCHIVED.has(doc.status)) return { ok:true };
    const scope = () => {
      const topics = new Map(this.store.scan(project, null, { strict:true, ratingOnly:true }).topics.map(topic => [topic.slug, topic]));
      if (!topics.has(slug)) throw failure("NOT_FOUND", "The job is no longer in this project.", 404);
      const children = new Map();
      for (const [child, parent] of F.orchestratorParents(new Map([...topics].map(([id, topic]) => [id, topic.doc.front])))) {
        if (!children.has(parent)) children.set(parent, []);
        children.get(parent).push(child);
      }
      const family = new Set([slug]);
      for (const parent of family) for (const child of children.get(parent) || []) {
        if (family.has(child)) throw failure("ARCHIVE_CYCLE", "This job’s sub-session links contain a cycle. Fix the links before archiving it.", 409);
        family.add(child);
      }
      return { topics, family };
    };
    const { topics, family } = scope();
    const pending = doc.front["archive pending"];
    const operation = pending ? doc.front["archive operation"] : randomUUID();
    if ([...family].some(id => id !== slug && topics.get(id).doc.front["archive pending"])) {
      throw failure("ARCHIVE_INCOMPLETE", "A sub-session has an unfinished archive. Finish archiving that sub-session first.", 409);
    }
    const admitted = pending ? JSON.parse(pending) : [...family].filter(id => !ARCHIVED.has(topics.get(id).doc.status)).map(id => [id, topics.get(id).doc.front.id || "", topics.get(id).doc.front.created || ""]);
    if (!pending && Array.isArray(expectedChildren)) {
      const actual = admitted.slice(1).map(([id]) => id).sort();
      const expected = [...expectedChildren].sort();
      if (actual.length !== expected.length || actual.some((id, index) => id !== expected[index])) {
        throw failure("ARCHIVE_CHANGED", "The job’s sub-sessions changed. Refresh the project and try Archive again.", 409);
      }
    }
    const targets = admitted.map(([id, ref, created]) => {
      const topic = topics.get(id);
      if (!topic || (topic.doc.front.id || "") !== ref || (topic.doc.front.created || "") !== created || !family.has(id)) {
        throw failure("ARCHIVE_CHANGED", "A session in this unfinished archive moved or was removed. The remaining Tasks were not archived.", 409);
      }
      return topic;
    }).filter(topic => !ARCHIVED.has(topic.doc.status));
    const wasStopped = new Set(admitted.filter(member => member[3] === true).map(([id]) => id));
    const checkExternal = () => {
      const busy = new Set([...family].filter(id => this.live.get(this.key(project, id))?.size));
      for (const record of Object.values(this.conversations.records)) {
        if (record.projectId === project.id && family.has(record.slug) && (record.active || record.turnOpen) && this.conversations.isActive(record)) busy.add(record.slug);
      }
      if (busy.size) throw failure("BUSY", `Stop these sessions in the apps where they are running before archiving: ${[...busy].map(id => topics.get(id).title).join(", ")}.`, 409);
    };
    checkExternal();
    if ([...family].some(id => this.isStoppingLine(project, id))) throw failure("BUSY", "Wait for the job’s sessions to finish stopping, then try Archive again.", 409);
    for (const id of family) this.bumpStopGeneration(project, id);
    try {
      for (const id of family) this.orchestrator?.invalidateSession?.(project, id);
      const interrupted = new Set();
      for (const topic of targets) {
        const id = topic.slug;
        if (this.heldWorks(project, id).length || this.orphansOf(project, id).length || this.startsNow.has(this.key(project, id)) || (topic.doc.status === "working" && openSteps(topic.doc.steps).some(F.AGENT_LIKE))) {
          interrupted.add(id);
          await this.stopWork(project, id, { cascade:false });
        } else {
          this.orchestrator?.stopReviewsForLine?.(project, id);
        }
      }
      if (this.ownerLost()) throw failure("RUNTIME_BUSY", "PenEcho changed owners. Try Archive again.", 409);
      checkExternal();
      const currentScope = scope();
      if (currentScope.family.size !== family.size || [...family].some(id => !currentScope.family.has(id))) {
        throw failure("ARCHIVE_CHANGED", "The job’s sub-sessions changed. Refresh the project and try Archive again.", 409);
      }
      if (targets.some(({ slug:id }) => this.heldWorks(project, id).length || this.orphansOf(project, id).length)) {
        throw failure("BUSY", "Some sessions have not stopped yet. Try Archive again when they are idle.", 409);
      }
      const latest = targets.map(({ slug:id }) => {
        const entry = this.store.readText(project, L.linePath(id));
        const current = F.parseLine(entry.text), original = topics.get(id).doc;
        if (current.front.id !== original.front.id || current.front.created !== original.front.created || ARCHIVED.has(current.status)) {
          throw failure("ARCHIVE_CHANGED", "A session changed while archiving. Refresh the project and try again.", 409);
        }
        return { id, entry, current, stopped:interrupted.has(id) || current.status === "working" || wasStopped.has(id) };
      });
      if (!pending) {
        const root = latest[0];
        const stopped = new Set(latest.filter(target => target.stopped).map(target => target.id));
        this.writeDoc(project, slug, F.setFront(root.entry.text, { "archive operation":operation, "archive pending":JSON.stringify(admitted.map(([id, ref, created]) => [id, ref, created, stopped.has(id)])) }), { baseHash:root.entry.hash });
        root.entry = this.store.readText(project, L.linePath(slug));
      }
      try {
        for (const { id, entry, current, stopped } of latest.reverse()) {
          this.writeDoc(project, id, F.setFront(entry.text, {
            status:"closed", why:null, "before archive":stopped ? "stopped" : current.status,
            "why before archive":stopped ? "Stopped when archived" : current.front.why || null,
            "archive operation":operation, "archived with":id === slug ? null : slug, "archive pending":null,
          }), { baseHash:entry.hash });
        }
      } catch (error) {
        this.sync(project);
        throw failure("ARCHIVE_INCOMPLETE", `The job was only partly archived. Use Archive on the job again to finish. ${error.message}`, 409);
      }
      this.sync(project);
      return { ok:true, archiveOperation:operation, archivedLines:admitted.map(([id]) => id).filter(id => this.parsedDoc(project, id).front["archive operation"] === operation) };
    } finally {
      for (const id of family) this.releaseStopGeneration(project, id);
    }
  }
  async reopenLine(project, slug, doc) {
    const was = String(doc.front["before archive"] || "").toLowerCase(), why = doc.front["why before archive"] || null;
    const clear = { "before archive":null, "why before archive":null, "archive operation":null, "archived with":null, "merged into":null, outdated:null };
    const open = openSteps(doc.steps);
    const started = open.length && AGENT_STEPS.has(open[0].kind) && open[0].who !== "you" ? this.store.exists(project, F.detailPath(slug, open[0].id)) : null;
    let status = was, restoredWhy = why, settle = false;
    if (!was || was === "paused" || ARCHIVED.has(was)) {
      ({ status, why:restoredWhy } = F.normalizeLegacyStatus({ status:"paused", why:why || "", front:doc.front, steps:doc.steps, questions:doc.questions, started }));
      settle = status === "done";
    } else if (was === "working") {
      status = open.length ? (!AGENT_STEPS.has(open[0].kind) || open[0].who === "you" ? "waiting" : "stopped") : wantsWork(doc.steps) ? "not-started" : "done";
      restoredWhy = open.length ? "Stopped when archived" : null;
      settle = status === "done";
    }
    this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { ...clear, status, why:restoredWhy }));
    if (settle) await this.settle(project, slug);
    if (!this.ownerLost()) this.markSeen(project, slug);
  }
  async act(project, slug, action, body = {}) {
    if (!this.isLine(project, slug)) throw failure("NOT_FOUND", "This Topic is not in the folder any more.", 404);
    const doc = F.parseLine(this.readDoc(project, slug));
    switch (action) {
      case "delete": {
        const key = this.key(project, slug);
        const records = Object.values(this.conversations.records).filter(r => r.projectId === project.id && r.slug === slug);
        if (this.heldWorks(project, slug).length || this.orphansOf(project, slug).length || this.live.get(key)?.size || records.some(r => (r.active || r.turnOpen) && this.conversations.isActive(r))) throw failure("BUSY", "This Task is still running. Wait for its agents to finish before deleting it.", 409);
        if (body.confirm !== slug) throw failure("CONFIRM_DELETE", "Confirm the Task you want to delete.");
        if (this.store.isDeleted(project, slug)) throw failure("DELETED", "This Task has already been deleted.", 410);
        const currentEntry = this.store.readText(project, L.linePath(slug));
        if (body.baseHash !== currentEntry.hash) throw failure("CONFLICT", "This Task changed. Close this dialog and try again.", 409);
        // Purge orchestrator generations/passes strictly BEFORE moving the Line so a storage failure aborts Delete cleanly.
        this.orchestrator?.purgeLine?.(project, slug);
        const result = this.store.deleteTopic(project, slug, { baseHash:body.baseHash, bindings:records.map(r => ({ agent:r.agent, id:r.id })) });
        for (const rec of records) rec.active = false;
        this.notes.delete(key); this.gitCache.delete(key); this.stopGenerations.delete(key); this.stopActiveCounts.delete(key); this.noAutoDrain.delete(key);
        try { this.conversations.dirty = true; this.conversations.save(); this.sync(project); }
        catch { result.warning ||= "The line was deleted. Its project index will catch up on the next refresh."; }
        return result;
      }
      case "rename": {
        const title = typeof body.title === "string" ? body.title.trim() : "";
        if (!title || title.length > 160 || /[\r\n\x00-\x1f]/.test(title)) throw failure("BAD_TITLE", "Use a title between 1 and 160 characters on one line.");
        const entry = this.store.readText(project, L.linePath(slug));
        if (body.baseHash !== entry.hash) throw failure("CONFLICT", "This Task changed. Close this dialog and try again.", 409);
        // A name the person gave is theirs: an agent's title never replaces it (N2).
        const next = F.setFront(F.setTitle(entry.text, title), { "title by":"you" });
        this.store.writeText(project, L.linePath(slug), next, { baseHash:entry.hash, history:true });
        this.sync(project);
        break;
      }
      case "start": case "retry": {
        const started = await this.begin(project, slug, body);
        const feature = LINE_ACTION_KEYS[action];
        if (feature) this.onUsage(feature);
        return { ok:true, ...(started || {}) };
      }
      case "continue": return this.continueWork(project, slug, body?.step);
      case "stop": if (body?.step) await this.stopOneWork(project, slug, String(body.step)); else await this.stopWork(project, slug); break;
      case "discard": await this.discardWork(project, slug, doc, String(body.step || "")); break;
      case "carry-on": return this.carryOnWith(project, slug, body);
      case "resend": return this.resendWork(project, slug, body);
      case "unqueue": return this.unqueueWork(project, slug, body);
      case "plan": throw failure("SPLIT_RETIRED", "Split jobs have been removed. Send a normal Ask instead.", 410);
      case "approve": {
        // Validate and close the same snapshot. A concurrent edit must invalidate the click.
        const entry = body?.rev != null ? this.store.readText(project, L.linePath(slug)) : null;
        const current = entry ? F.parseLine(entry.text) : doc;
        const step = current.steps.find(s => !s.done && s.kind !== "orch-review");
        const wanted = body?.step != null ? String(body.step).trim() : "";
        const wantedRev = body?.rev != null ? String(body.rev).trim() : "";
        if ((wanted || wantedRev) && (!step || (wanted && step.id !== wanted))) {
          throw failure("STALE_STEP", "That step is no longer waiting for approval.", 409);
        }
        if (entry) {
          const line = this.lineFrom(project, { ...entry, path:L.linePath(slug), slug, doc:current }, [], { strict:true });
          const station = line.stations.find(s => s.id === step?.id);
          if (!wantedRev || !station || station.state !== "wait" || !station.wait || station.off || station.asked || stepRevision(station) !== wantedRev) {
            throw failure("STALE_STEP", "That step has changed and can no longer be approved.", 409);
          }
        }
        if (!step) break;
        let md = F.updateSteps(entry?.text ?? this.readDoc(project, slug), steps => { F.closeStep(steps[step.index], { slug, took:step.took, summary:step.out || "Approved", hasDetail:this.store.exists(project, F.detailPath(slug, step.id)) }); });
        md = F.setFront(md, { status:"working", why:null });
        try {
          this.writeDoc(project, slug, md, entry ? { baseHash:entry.hash } : undefined);
        } catch (error) {
          if (entry && error.code === "CONFLICT") throw failure("STALE_STEP", "That step has changed.", 409);
          throw error;
        }
        this.notes.set(this.key(project, slug), step.kind === "grill" ? "That is enough questions. Do the work now, following what was decided." : "The person approved the prototype. Now do the work itself.");
        this.sync(project);
        await this.next(project, slug);
        break;
      }
      case "todo": {
        if (typeof body.todo !== "boolean") throw failure("BAD_TODO", "todo is true or false.");
        const key = this.key(project, slug), rel = L.linePath(slug), entry = this.store.readText(project, rel);
        if (body.todo) {
          if (this.heldWorks(project, slug).length || this.orphansOf(project, slug).length || this.live.get(key)?.size) {
            throw failure("BUSY", "This Task is still running. Wait for it to finish.", 409);
          }
          const currentLine = this.lineFrom(project, { ...entry, path:rel, slug, doc });
          if (!LINE_STATUS.canMarkTodo(currentLine)) {
            throw failure("NOT_FINISHED", "Only non-working Tasks with Runs and no pending Asks can be marked Todo.", 409);
          }
          const nonFinished = !F.FINISHED.has(doc.status) && doc.status !== "ready" && doc.status !== NOTES;
          const qsState = this.lineQuestionsState(project, slug, doc);
          const hasQuestions = qsState.allQuestions.some(q => !q.ticked);
          if (nonFinished || hasQuestions) {
            for (const s of doc.steps) {
              if (!F.AGENT_LIKE(s)) continue;
              const detailRel = this.stepDetail(project, slug, s);
              if (this.store.exists(project, detailRel) && qsState.byStep.get(s.id)?.some(q => q.source === "work")) {
                this.store.writeText(project, detailRel, F.setDetailQuestions(this.store.readText(project, detailRel).text, []));
              }
            }
            const open = nonFinished ? new Set(openSteps(doc.steps).filter(F.AGENT_LIKE).map(s => s.id)) : new Set();
            const current = this.readDoc(project, slug);
            let next = F.setAbove(current, F.QUESTIONS, null);
            if (open.size) next = F.updateSteps(next, steps => { for (const s of steps) if (open.has(s.id)) { s.done = true; s.off = "stopped"; } });
            if (next !== current) this.writeDoc(project, slug, next);
            if (nonFinished) await this.settle(project, slug);
          }
          const settledText = this.readDoc(project, slug);
          const settledDoc = F.parseLine(settledText);
          if (!/^(?:yes|true)$/i.test(String(settledDoc.front.todo || ""))) {
            this.writeDoc(project, slug, F.setFront(settledText, { todo:"yes" }));
          }
          this.lineMemo?.delete(key);
        } else if (/^(?:yes|true)$/i.test(String(doc.front.todo || ""))) {
          this.writeDoc(project, slug, F.setFront(entry.text, { todo:null }));
          this.lineMemo?.delete(key);
        }
        this.sync(project);
        break;
      }
      case "review": {
        const step = doc.steps.find(s => s.id === String(body.step || ""));
        if (!step || !F.AGENT_LIKE(step)) throw failure("NOT_FOUND", "That Run is not on this Task any more.", 404);
        if (!step.done) throw failure("NOT_FINISHED", "This Run has not finished yet, so there is nothing to review.", 409);
        const isReviewStep = step.kind === "review" || this.orchestrator?.scoresForLine?.(project, slug)?.some(row => row.work === step.id && row.isReview);
        const on = body.reviewed !== false;
        const rawScore = body.userScore != null && body.userScore !== "" ? Number(body.userScore) : null;
        this.setReviewed(project, slug, doc, step, on, {
          ...(body.chosenOutput !== undefined ? { chosenOutput:body.chosenOutput, chosenOutputTitle:body.chosenOutputTitle } : {}),
          ...(Array.isArray(body.chosenOutputs) ? { chosenOutputs:body.chosenOutputs } : {}),
          ...(body.declined === true ? {
            declined:true,
            ...(Array.isArray(body.declinedOutputs) ? { declinedOutputs:body.declinedOutputs } : {}),
            ...(body.declinedNote !== undefined ? { declinedNote:body.declinedNote } : {}),
          } : {}),
          autoRate: Boolean(on && !isReviewStep && body.declined !== true && body.autoRate === true),
          ...(rawScore != null && Number.isFinite(rawScore) ? { userScore:rawScore } : {}),
          ...(body.ratingNote !== undefined ? { ratingNote:body.ratingNote } : {}),
          clearChosen: body.clearChosen !== false,
          clearAutoRating: body.clearAutoRating === true,
        });
        this.sync(project);
        break;
      }
      // Every finished or stopped Work at once, so nobody has to tick them one by one.
      case "review-all": {
        await this.reviewLine(project, slug, doc, { allowNonFinished:true, allowQuestions:true });
        this.sync(project);
        break;
      }
      // Bulk review for an Orchestrator Line and its direct sub-Lines in one round-trip (PE-764/PE-765).
      case "review-tree": {
        const includeParent = body.includeParent !== false;
        const includeSubLines = body.includeSubLines !== false;
        const includeStopped = body.includeStopped === true;
        // Lines that need you are ended only when the person ticks them in too: their open questions are cleared, as a single Mark reviewed does (PE-922).
        const includeWaiting = body.includeWaiting === true;
        const ref = F.orchestratorHost(doc.front) && doc.front.id ? doc.front.id : "";
        const targets = [];
        const scan = this.store.scan(project);
        const bySlug = new Map(scan.topics.map(t => [t.slug, t]));
        if (includeParent) targets.push({ slug, role:"parent", topic:bySlug.get(slug) || null, doc });
        if (includeSubLines && ref) {
          for (const t of scan.topics) {
            if (t.slug === slug) continue;
            if (t.doc.front["orchestrated by"] === ref) targets.push({ slug:t.slug, role:"child", topic:t, doc:t.doc });
          }
        }
        const marked = [], skipped = [], errors = [];
        for (const target of targets) {
          const code = target.doc.front.id || target.slug;
          try {
            const fresh = F.parseLine(this.readDoc(project, target.slug));
            if (ARCHIVED.has(fresh.status)) {
              skipped.push({ slug:target.slug, code, role:target.role, reason:"archived" });
              continue;
            }
            const key = this.key(project, target.slug);
            if (this.heldWorks(project, target.slug).length || this.orphansOf(project, target.slug).length || this.live.get(key)?.size) {
              skipped.push({ slug:target.slug, code, role:target.role, reason:"running" });
              continue;
            }
            const lineView = target.topic ? this.lineFrom(project, { ...target.topic, doc:fresh }) : null;
            const hasQuestions = this.lineQuestionsState(project, target.slug, fresh).allQuestions.some(q => !q.ticked);
            const waiting = fresh.status === "waiting" || hasQuestions || Boolean(lineView?.asking);
            // A Line waiting only on a Not sent Ask has nothing of an agent's to end.
            if (waiting && (!includeWaiting || (!hasQuestions && !fresh.steps.some(F.AGENT_LIKE)))) {
              skipped.push({ slug:target.slug, code, role:target.role, reason:"waiting" });
              continue;
            }
            if (fresh.status === "not-started") {
              skipped.push({ slug:target.slug, code, role:target.role, reason:"queued" });
              continue;
            }
            const nonFinished = !F.FINISHED.has(fresh.status) && fresh.status !== "ready" && fresh.status !== NOTES;
            if (nonFinished && !waiting && !includeStopped) {
              skipped.push({ slug:target.slug, code, role:target.role, reason:"stopped" });
              continue;
            }
            const out = await this.reviewLine(project, target.slug, fresh, { allowNonFinished:nonFinished && (waiting || includeStopped), allowQuestions:waiting });
            if (out.worksMarked > 0 || out.clearedTodo || out.settled) {
              marked.push({ slug:target.slug, code, role:target.role, worksMarked:out.worksMarked, settled:out.settled });
            } else {
              skipped.push({ slug:target.slug, code, role:target.role, reason:"already-reviewed" });
            }
          } catch (error) {
            errors.push({ slug:target.slug, code, role:target.role, error:error?.message || "Could not mark this line reviewed." });
          }
        }
        if (marked.length) {
          this.sync(project);
          if (LINE_ACTION_KEYS["review-all"]) this.onUsage(LINE_ACTION_KEYS["review-all"]);
        }
        return { ok:true, marked, skipped, errors };
      }
      case "rate": {
        const step = doc.steps.find(s => s.id === String(body.step || ""));
        if (!step || !F.AGENT_LIKE(step)) throw failure("NOT_FOUND", "That Run is not on this Task any more.", 404);
        if (step.kind === "review" || this.orchestrator?.scoresForLine?.(project, slug)?.some(row => row.work === step.id && row.isReview)) {
          throw failure("NOT_RATEABLE", "Review Runs cannot be rated.", 400);
        }
        if (!step.done && !step.off) throw failure("NOT_FINISHED", "This Run has not finished yet, so it cannot be rated yet.", 409);
        const hasScore = body.score !== undefined && body.score !== null && body.score !== "";
        const numScore = hasScore ? Number(body.score) : null;
        if (hasScore && (!Number.isFinite(numScore) || numScore < 1 || numScore > 5)) {
          throw failure("BAD_RATING", "Score must be between 1 and 5.", 400);
        }
        const raw = body.rating == null || body.rating === "" ? (hasScore ? (numScore >= 3.5 ? "good" : "bad") : null) : String(body.rating).trim().toLowerCase();
        if (raw !== null && raw !== "good" && raw !== "bad") throw failure("BAD_RATING", "Rating must be good, bad, or empty.", 400);
        this.setRating(project, slug, doc, step, { rating:raw, ...(hasScore ? { score:numScore } : body.score === null ? { score:null } : {}), ...(body.note !== undefined ? { note:body.note } : {}) });
        this.sync(project);
        break;
      }
      case "scope": {
        const step = doc.steps.find(s => s.id === String(body.step || ""));
        if (!step || !F.AGENT_LIKE(step)) throw failure("NOT_FOUND", "That Run is not on this Task any more.", 404);
        if (step.kind === "review" || this.orchestrator?.scoresForLine?.(project, slug)?.some(row => row.work === step.id && row.isReview)) {
          throw failure("NOT_RATEABLE", "Review Runs cannot have a difficulty tier.", 400);
        }
        const raw = body.scope == null || body.scope === "" ? null : String(body.scope).trim().toLowerCase();
        if (raw !== null && raw !== "light" && raw !== "standard" && raw !== "heavy") throw failure("BAD_SCOPE", "Difficulty must be light, standard, heavy, or empty.", 400);
        this.setScope(project, slug, doc, step, { scope:raw });
        this.sync(project);
        break;
      }
      case "dismiss-questions":
        if (this.isOrchOwnedSubLine(project, slug, doc)) throw failure("PARENT_HANDLES_QUESTIONS", "Subtask questions are handled by the parent Task.", 409);
        await this.dismissQuestions(project, slug, doc, String(body.step || ""));
        break;
      case "drop-unsent": return await this.dropUnsent(project, slug, body);
      case "finish-unsent": await this.finishUnsent(project, slug, body); break;
      case "edit-note": this.editNote(project, slug, body); break;
      case "toggle-task": return this.toggleTask(project, slug, body);
      case "task": return this.setTask(project, slug, body);
      case "drop-yours": return this.dropNode(project, slug, body);
      case "restore-yours": return this.restoreYours(project, slug, body);
      case "take-unsent": return this.takeUnsent(project, slug, body);
      case "run-unsent":
        if (body?.canvas && body?.canvasView && this.store.exists(project, String(body.canvas))) this.sawCanvas(project, body.canvas, body.canvasView);
        return this.runUnsent(project, slug, body);
      case "unsent-picture": this.swapUnsentPicture(project, slug, body); break;
      // Archived, it keeps what it was, so Undo or Reopen puts it back as it was (H1): a line of notes as notes, a waiting one waiting.
      case "close": {
        if (F.orchestratorHost(doc.front) && !ARCHIVED.has(doc.status)) {
          const result = await this.archiveJob(project, slug, doc, body.expectedChildren);
          this.onUsage(LINE_ACTION_KEYS.close);
          return result;
        }
        if (ARCHIVED.has(doc.status)) break;
        const was = ARCHIVED.has(doc.status) ? null : doc.status;
        if (this.activeChildrenOf(project, slug, doc).length) await this.stopWork(project, slug);
        else this.orchestrator?.invalidateSession?.(project, slug);
        if (this.orphansOf(project, slug).length) await this.stopOrphans(project, slug);
        const held = this.heldWorks(project, slug);
        if (held.length) await this.stopHeldAndWait(project, slug, held, { userStopped:true });
        if (this.ownerLost()) return;
        this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { status:"closed", why:null, ...(was ? { "before archive":was, "why before archive":doc.front.why || null } : {}) }));
        this.sync(project);
        break;
      }
      // Outdated (PE-425): archived as close does, and marked so. A line already in the Archive, merged or not, only gets the mark.
      case "outdated": {
        // Undo on a line that was in the Archive already takes only the mark off.
        if (body.outdated === false) { this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { outdated:null })); this.sync(project); break; }
        if (doc.front["archive pending"]) throw failure("ARCHIVE_INCOMPLETE", "Use Archive on the job to finish its previous archive first.", 409);
        const was = ARCHIVED.has(doc.status) ? null : doc.status;
        if (this.activeChildrenOf(project, slug, doc).length) await this.stopWork(project, slug);
        else this.orchestrator?.invalidateSession?.(project, slug);
        if (this.orphansOf(project, slug).length) await this.stopOrphans(project, slug);
        const held = this.heldWorks(project, slug);
        if (held.length) await this.stopHeldAndWait(project, slug, held, { userStopped:true });
        if (this.ownerLost()) return;
        this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { ...(was ? { status:"closed", why:null, "before archive":was, "why before archive":doc.front.why || null } : {}), outdated:"yes" }));
        this.sync(project);
        break;
      }
      // Back on the lines. What it says about being merged stays true; being outdated does not.
      case "reopen": {
        const operation = doc.front["archive operation"];
        if (body.archiveOperation && body.archiveOperation !== operation) throw failure("ARCHIVE_CHANGED", "This archive has changed. Use Back to tasks on its current Archive entry.", 409);
        if (!ARCHIVED.has(doc.status)) break;
        const root = doc.front["archived with"], parent = root && this.isLine(project, root) ? this.parsedDoc(project, root) : null;
        if (parent?.front["archive pending"] && parent.front["archive operation"] === operation) {
          throw failure("ARCHIVE_INCOMPLETE", "Finish archiving the job before restoring its sub-sessions.", 409);
        }
        if (operation && !doc.front["archived with"]) {
          for (const topic of this.store.scan(project, null, { strict:true, ratingOnly:true }).topics) {
            if (topic.doc.front["archive operation"] === operation && topic.doc.front["archived with"] === slug && ARCHIVED.has(topic.doc.status)) {
              const fresh = this.parsedDoc(project, topic.slug);
              if (fresh.front["archive operation"] === operation && fresh.front["archived with"] === slug && ARCHIVED.has(fresh.status)) await this.reopenLine(project, topic.slug, fresh);
            }
          }
        }
        await this.reopenLine(project, slug, this.parsedDoc(project, slug));
        this.sync(project);
        break;
      }
      // A pin, kept in the line's own file, so it goes wherever the project goes (another device, Cloud).
      case "pin": {
        if (typeof body.pinned !== "boolean") throw failure("BAD_PIN", "pinned is true or false.");
        this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { pinned:body.pinned ? "yes" : null }));
        this.sync(project);
        break;
      }
      // Study Task: the page type the person picked (More → Study). Theirs from now on, even while a Work runs: its agent's tag is ignored.
      case "page": {
        const type = String(body?.type || "");
        if (!F.PAGE_TYPES.has(type)) throw failure("BAD_PAGE", "type is study or default.");
        if (ARCHIVED.has(doc.status)) throw failure("ARCHIVED", "Reopen this Task to change it.", 409);
        this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { page:type, "page by":"you", "page pick":null }));
        this.sync(project);
        return { ok:true, pageType:type === "study" ? "study" : "" };
      }
      // Study Task: Hints first on or off here; a card's grade or a mistake marked fixed goes to Study Practice, which answers as its GET does.
      case "study": {
        const hints = typeof body?.hints === "boolean", practice = Boolean(body?.grade && typeof body.grade === "object") || Boolean(body?.mistake && typeof body.mistake === "object");
        if (!hints && !practice) throw failure("BAD_STUDY", "Send hints (true or false), grade or mistake.");
        if (ARCHIVED.has(doc.status)) throw failure("ARCHIVED", "Reopen this Task to change it.", 409);
        if (practice) return await this.studyPracticeModule.act(this, project, slug, body);
        this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { hints:body.hints ? "first" : null }));
        this.sync(project);
        return { ok:true, hints:body.hints };
      }
      case "hand": {
        const agent = clip(body.agent, 40);
        if (!this.agents.available().some(a => a.id === agent)) throw failure("BAD_AGENT", "That agent is not known here.");
        // Handing the line over is a change of agent, so another agent's run stops and this one starts what is left.
        const running = this.runs.get(this.key(project, slug)), stopped = running && running.agent !== agent ? this.stopRun(project, slug) : false;
        this.handTo(project, slug, agent);
        this.sync(project);
        if (stopped) await this.next(project, slug);
        break;
      }
      case "assign": {
        const agent = clip(body.agent, 40), index = Number(body.step);
        this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => { const s = steps[index]; if (s && !s.done && s.kind !== "merge" && s.kind !== "orch-review") s.who = agent; }));
        this.sync(project);
        break;
      }
      case "insert": {
        const kind = String(body.kind), after = Number(body.after);
        if (!F.KIND_LABELS[kind] || !AGENT_STEPS.has(kind)) throw failure("BAD_STEP", "That kind of step cannot be added.");
        this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => { steps.splice(Math.max(0, after + 1), 0, F.workStep({ kind, who:this.chooseAgent(project, kind), wait:WAITS_FOR_YOU.has(kind) })); }));
        this.sync(project);
        break;
      }
      case "feedback": await this.addFeedback(project, slug, { ...body, autoPick:Autopilot.appliesTo(this, F.parseLine(this.readDoc(project, slug)), { byHand:Boolean(body?.by) }) }); break;
      case "workflows": {
        if (typeof body.enabled !== "boolean") throw failure("BAD_WORKFLOWS", "enabled must be true or false.");
        const updated = F.setFront(this.readDoc(project, slug), { workflows:body.enabled ? "on" : "off" });
        this.writeDoc(project, slug, updated);
        if (!body.enabled) {
          const cur = F.parseLine(updated);
          if (String(cur.front["workflow state"] || "").trim().toLowerCase() === "waiting" && !this.heldWorks(project, slug).length) {
            WorkflowRun.stopWorkflow(this, project, slug);
          }
        }
        this.sync(project);
        break;
      }
      case "workflow-stop": return WorkflowRun.stopWorkflow(this, project, slug);
      case "workflow-change": return await WorkflowRun.changeWorkflow(this, project, slug, body);
      case "workflow-try-now": await WorkflowRun.wakeIfDue(this, project, slug, { force:true }); break;
      case "workflow-retry": await WorkflowRun.retryStoppedStep(this, project, slug); break;
      case "workflow-resume-loop": return await WorkflowRun.resumePausedLoop(this, project, slug, body);
      case "workflow-finish": return WorkflowRun.finishWithoutStep(this, project, slug);
      case "steer": return await this.steerAction(project, slug, body);
      case "answer": return await this.answer(project, slug, clip(body.question, 2000), clip(body.answer, 100000), { requireRevision:true, sourceHash:body.sourceHash, sourceLine:body.sourceLine, questionRev:body.questionRev, answers:body.answers, note:clip(body.note, 100000), requestId:clip(body.requestId, 200), stepId:clip(body.stepId, 200), launchId:clip(body.launchId, 200), cancelled:Boolean(body.cancelled), attachments:Array.isArray(body.attachments) ? body.attachments : [], picture:body.picture || null, links:Array.isArray(body.links) ? body.links : [] });
      case "merge": { const merged = await this.merge(project, slug, body); this.onUsage("line-merge"); return merged; }
      default: throw failure("BAD_ACTION", "That action is not available.");
    }
    const feature = LINE_ACTION_KEYS[action];
    if (feature && !(action === "outdated" && body.outdated === false)) this.onUsage(feature);
    return { ok:true };
  }
};
