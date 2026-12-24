"use strict";
// Putting right what an earlier version or a restart left behind, and carrying on with it.
const fs = require("node:fs");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const { isPidAlive } = require("../../../packages/platform/instance-control.js");
const { rolloutTurnSpans } = require("../../agents/codex-history.js");
const { hasNoLegacyTasks } = require("../../projects/task-changes.js");
const { upgradeTopic } = require("../../projects/upgrade.js");
const StopWhy = require("../../projects/stop-why.js");
const { CARRIED_ON, CARRY_ON_MAX, INTERRUPTED, RESTART_NOTE, TRANSIENT_STOP_REASONS } = require("./stop-notes.js");
const { labelTime, openSteps } = require("./steps.js");
const { REPAIR_SLACK_MS } = require("./names.js");

module.exports = class Recover {
  // Topics written in the older two-file form become one file, with a detail file for each piece of work. The old files stay in .history.
  upgradeAll(project, files = null) {
    let changed = false;
    try { if (this.orchestrator?.reviews?.materializeLegacyReviews?.(project) > 0) changed = true; } catch { /* Best effort backfill. */ }
    // The everyday inventory always includes the live Task directory.
    // Never infer absence from a partial list, a stale read or a failed watcher.
    if (!changed && files && files.length < this.store.maxEntries && this.store.layoutOf(project) === 2
      && this.folderWatch.cleanStamp(project.docsPath, files) != null && hasNoLegacyTasks(files)) return false;
    let names;
    try { names = fs.readdirSync(this.store.full(project, L.LINES)); } catch { return changed; }
    for (const name of names) {
      if (!name.endsWith(".tasks.md")) continue;
      const slug = name.slice(0, -".tasks.md".length), key = this.key(project, slug);
      if (this.upgradeProblems.has(key)) continue;
      try { this.upgrade(project, slug); changed = true; }
      catch (error) { this.upgradeProblems.set(key, error.message); process.emitWarning(`PenEcho could not upgrade ${slug}: ${error.message}`); }
    }
    return changed;
  }
  upgrade(project, slug) {
    const topicPath = L.linePath(slug), tasksPath = `${L.LINES}/${slug}.tasks.md`;
    if (!this.store.exists(project, topicPath)) return;
    const topicMd = this.store.readText(project, topicPath).text, tasksMd = this.store.readText(project, tasksPath).text;
    const { md, files, tags } = upgradeTopic({ slug, topicMd, tasksMd, rows:this.activity.load(project, slug).rows });
    this.store.keepHistory(project, topicPath, topicMd);
    this.store.keepHistory(project, tasksPath, tasksMd);
    for (const file of files) this.store.writeText(project, F.detailPath(slug, file.id), file.md);
    this.store.writeText(project, topicPath, md);
    // Last of all, so a failure above simply tries again next time.
    fs.unlinkSync(this.store.resolve(project, tasksPath));
    this.changed(project, [this.store.place(project, tasksPath)]);
    this.activity.tag(project, slug, tags);
    this.markSeen(project, slug);
  }
  // Lines read from another app used to end each Work, and finish, when PenEcho read them, often days after the conversation (PE-491).
  // Such a Work had no task of PenEcho's: it ended when it started and took what it says, and no later than what was said after it. Put right once for each project.
  repairConversationTimes(project) {
    if (this.timesRepaired.has(project.id)) return;
    let topics = [];
    try { topics = this.store.scan(project, null, { ratingOnly:true }).topics; } catch { return; }
    for (const { slug, doc } of topics) { if (doc.front.source) { try { this.repairLineTimes(project, slug); } catch { /* Left as it was. */ } } }
    this.timesRepaired.set(project.id, 1);
  }
  // Codex conversations read before PE-571 ended their last Work when Codex last rewrote the conversation's file: it compacts old ones months later.
  // Its minutes were counted to then too, so only Codex's own record can say. Once for each project, each such Work ends when its own turns did.
  async repairCodexEnds(project) {
    const key = `codex-ends:${project.id}`, conv = this.conversations, bySlug = new Map();
    if (!conv || this.timesRepaired.has(key)) return;
    for (const rec of Object.values(conv.records)) if (rec.agent === "codex" && rec.projectId === project.id && rec.slug) bySlug.set(rec.slug, [...(bySlug.get(rec.slug) || []), rec.id]);
    let fixed = false;
    for (const [slug, ids] of bySlug) {
      if (!this.isLine(project, slug) || this.store.isDeleted(project, slug)) continue;
      const turns = [];
      for (const id of ids) { const file = conv.codexRollout(id); if (file) turns.push(...await rolloutTurnSpans(file).catch(() => [])); }
      if (turns.length) try { fixed = this.repairLineTimes(project, slug, turns) || fixed; } catch { /* Left as it was. */ }
    }
    this.timesRepaired.set(key, 1);
    if (fixed) this.changed(project);
  }
  // `turns`, when known, are the conversation's own turns with when each started and ended; otherwise a Work is trusted for how long it took.
  repairLineTimes(project, slug, turns = null) {
    const md = this.readDoc(project, slug), doc = F.parseLine(md), tookNow = new Map();
    let newest = 0, ours = false, wrote = false;
    doc.steps.forEach((s, i) => {
      if (!F.AGENT_LIKE(s)) { newest = Math.max(newest, labelTime(s.when)); return; }
      const rel = this.stepDetail(project, slug, s);
      if (!this.store.exists(project, rel)) return;
      const text = this.store.readText(project, rel).text, front = F.splitFront(text).front;
      const started = labelTime(front.started), ended = labelTime(front.ended), took = /^(\d+)\s*min/.exec(String(front.took || ""));
      const ran = Boolean(front["task id"] || front["saved agent"] || front["context sent"] || front["codex thread"]);
      if (ran || !started || !ended || !(took || turns)) { ours ||= ran; newest = Math.max(newest, ended || started); return; }
      const after = doc.steps.slice(i + 1).map(x => (F.AGENT_LIKE(x) ? 0 : labelTime(x.when))).find(t => t >= started);
      // Its turns began from its start (written to the minute) until the next Ask. One with no end of its own leaves the Work as it was.
      const mine = turns ? turns.filter(t => t.started >= started && t.started < (after || Infinity)) : [];
      const own = mine.reduce((most, t) => Math.max(most, t.ended), 0), from = mine.reduce((least, t) => Math.min(least, t.started), Infinity);
      if (turns && (!own || mine.some(t => !t.ended))) { newest = Math.max(newest, ended); return; }
      const real = own ? Math.min(own, after || Infinity) : Math.min(started + Number(took[1]) * 60000, after || Infinity);
      const wrong = ended - real > REPAIR_SLACK_MS;
      if (wrong) {
        const minutes = `${Math.max(1, Math.round((real - (own ? from : started)) / 60000))} min`;
        this.store.writeText(project, rel, F.setFront(text, { ended:F.nowLabel(new Date(real)), ...(own ? { took:minutes } : {}) }));
        if (own) tookNow.set(s.id, minutes);
        wrote = true;
      }
      newest = Math.max(newest, wrong ? real : ended);
    });
    let out = tookNow.size ? F.updateSteps(md, steps => { for (const s of steps) if (tookNow.has(s.id)) s.took = tookNow.get(s.id); }) : md;
    // A line PenEcho also ran work on finished when that work did.
    const finished = labelTime(doc.front.finished);
    if (!ours && doc.status === "done" && finished && newest && finished - newest > REPAIR_SLACK_MS) out = F.setFront(out, { finished:F.nowLabel(new Date(newest)) });
    if (out !== md) { this.writeDoc(project, slug, out); wrote = true; }
    return wrote;
  }
  // First everything the agents wrote while PenEcho was closed is read: an agent still going, or one that finished, is simply followed.
  // Work whose agent stopped with PenEcho then carries on by itself, in the same conversation, as Retry would.
  async carryOnAll(restarted) {
    await this.conversations.tick().catch(() => {});
    for (const item of restarted) {
      try {
        if ("finishAt" in item) {
          const project = this.store.get(item.projectId);
          if (!this.ownerLost()) await this.next(project, item.slug, { start:false, at:item.finishAt });
        } else await this.carryOn(item);
      }
      catch (error) { process.emitWarning(`PenEcho could not carry on ${item.slug}: ${error.message}`); }
    }
  }
  async carryOn({ projectId, slug, stepId, pid, carried, lane = false }) {
    const project = this.store.get(projectId), key = this.key(project, slug);
    // You turned off starting work by itself, its agent is somehow still running, or it keeps dying: it stays stopped, with Retry.
    if (this.ownerLost() || project.autoWake === false || isPidAlive(pid) || carried > CARRY_ON_MAX || this.live.has(key) || this.orphansOf(project, slug).length) return;
    if (lane) {
      if (this.lanes.get(key)?.has(stepId) || this.startingWorks.has(`${key}:${stepId}`)) return;
      const md = this.readDoc(project, slug), doc = F.parseLine(md), step = doc.steps.find(s => s.id === stepId);
      if (!step || !step.done || step.off !== "stopped") return;
      const rel = F.detailPath(slug, step.id);
      if (!this.store.exists(project, rel) || F.sectionText(this.store.readText(project, rel).text, "Stopped") !== INTERRUPTED) return;
      this.activity.renote(project, slug, INTERRUPTED, CARRIED_ON, step.id);
      this.store.writeText(project, rel, F.setSection(this.store.readText(project, rel).text, "Stopped", null));
      let nextMd = F.updateSteps(md, steps => { const s = steps.find(x => x.id === step.id); if (s) { s.done = false; s.off = ""; } });
      // Restore working when the Line itself had no separate primary failure so queued Works drain cleanly once the lane completes.
      if (doc.status === "stopped" && doc.front.why === INTERRUPTED && !openSteps(doc.steps).some(s => s.id !== step.id && this.store.exists(project, F.detailPath(slug, s.id)))) {
        nextMd = F.setFront(nextMd, { status:"working", why:null });
      }
      this.writeDoc(project, slug, nextMd);
      const nextDoc = F.parseLine(this.readDoc(project, slug)), nextStep = nextDoc.steps.find(s => s.id === step.id);
      if (!nextStep) return;
      this.carryCounts.set(key, carried);
      try { await this.launch(project, slug, nextStep, nextDoc, { lane:true, resume:true, note:RESTART_NOTE }); } finally { this.carryCounts.delete(key); }
      return;
    }
    if (this.runs.has(key)) return;
    const md = this.readDoc(project, slug), doc = F.parseLine(md), step = doc.steps.find(s => s.id === stepId);
    if (doc.status !== "stopped" || doc.front.why !== INTERRUPTED || !step || step.done || openSteps(doc.steps)[0]?.id !== step.id) return;
    this.activity.renote(project, slug, INTERRUPTED, CARRIED_ON, step.id);
    const rel = F.detailPath(slug, step.id);
    if (this.store.exists(project, rel)) this.store.writeText(project, rel, F.setSection(this.store.readText(project, rel).text, "Stopped", null));
    this.writeDoc(project, slug, F.setFront(md, { status:"working", why:null }));
    this.notes.set(key, RESTART_NOTE);
    this.carryCounts.set(key, carried);
    try { await this.next(project, slug); } finally { this.carryCounts.delete(key); }
  }
  interruptWork(project, slug, step, reason = INTERRUPTED, { updateLineStatus = true, started = 0, at = 0 } = {}) {
    const md = this.readDoc(project, slug), doc = F.parseLine(md), current = doc.steps.find(s => s.id === step.id);
    if (!current || current.done) return false;
    const rel = F.detailPath(slug, step.id);
    const existed = this.store.exists(project, rel);
    const parsedStarted = typeof started === "string" && /^\d{4}-\d\d-\d\dT/.test(started.trim()) ? Date.parse(started.trim()) : NaN;
    const startedMs = typeof started === "number" && Number.isFinite(started) && started > 0 ? started
      : started instanceof Date && Number.isFinite(started.getTime()) ? started.getTime()
      : Number.isFinite(parsedStarted) && parsedStarted > 0 ? parsedStarted
      : 0;
    const startedLabel = startedMs ? F.nowLabel(new Date(startedMs))
      : typeof started === "string" && started ? started
      : (step.when || F.nowLabel());
    let detail = existed ? this.store.readText(project, rel).text : F.initialDetail({ slug, title:doc.title || slug, label:step.label, who:step.who || "agent", started:startedLabel, asks:F.asksFor(doc.steps, step), now:"" });
    const front = F.splitFront(detail).front;
    if (TRANSIENT_STOP_REASONS.has(reason) && front.ended && !front["stop why"]) return false;
    this.activity.load(project, slug, { keepRunning:true });
    this.activity.closeOpen(project, slug, step.id);
    this.activity.fail(project, slug, reason, step.id, at || 0);
    detail = F.setSection(F.setSection(detail, "Now", null), "Stopped", reason, ["Result", "Pictures", "Changes", "How it was done"]);
    const frontPatch = !existed && startedMs ? { "started at":new Date(startedMs).toISOString() } : {};
    if (reason && reason !== INTERRUPTED) {
      const { why, resetsAt } = StopWhy.stopWhyOf(reason);
      detail = F.setFront(detail, { ...frontPatch, "stop why":why || "error", "resets at":why === "limit" && resetsAt ? new Date(resetsAt).toISOString() : null });
    } else {
      detail = F.setFront(detail, { ...frontPatch, "stop why":null, "resets at":null });
    }
    this.store.writeText(project, rel, detail);
    if (updateLineStatus) this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { status:"stopped", why:reason }));
    return true;
  }
  clearFalseInterruptDetail(project, slug, stepId, reason = "") {
    const rel = F.detailPath(slug, stepId);
    if (!this.store.exists(project, rel)) return;
    const detail = this.store.readText(project, rel).text;
    const stopped = F.sectionText(detail, "Stopped");
    if (stopped && (stopped === INTERRUPTED || stopped === reason || TRANSIENT_STOP_REASONS.has(stopped))) {
      const front = F.splitFront(detail).front;
      const cleared = F.setSection(detail, "Stopped", null);
      this.store.writeText(project, rel, front["stop why"] ? F.setFront(cleared, { "stop why":null, "resets at":null }) : cleared);
    }
  }
  // If a Work's detail file already recorded a clean end (e.g. PenEcho crashed between closeDetail()
  // and ticking the step in the Line file), finish ticking it instead of re-running or stranding it.
  closeAlreadyEndedStep(project, slug, step) {
    const md = this.readDoc(project, slug), doc = F.parseLine(md), current = doc.steps.find(s => s.id === step.id);
    if (!current || current.done) return null;
    const rel = F.detailPath(slug, step.id);
    if (!this.store.exists(project, rel)) return null;
    const detail = this.store.readText(project, rel).text, front = F.splitFront(detail).front;
    if (!front.ended || front["stop why"]) return null;
    this.clearFalseInterruptDetail(project, slug, step.id);
    const result = F.sectionText(detail, "Result") || "";
    const summary = F.summaryOf(F.resultOf(result).text) || current.out || "Done";
    const updated = F.updateSteps(md, steps => { const s = steps.find(x => x.id === step.id); if (s && !s.done) F.closeStep(s, { slug, took:front.took || "", summary }); });
    this.writeDoc(project, slug, updated);
    return { closed:true, at:labelTime(front.ended) };
  }
  reconcileOwnedLine(project, slug) {
    const doc = this.parsedDoc(project, slug);
    if (doc.status !== "stopped" || !TRANSIENT_STOP_REASONS.has(doc.front.why)) return;
    const key = this.key(project, slug);
    // Repair the affected parallel Works before their primary clears the shared Line marker.
    for (const run of this.lanes.get(key)?.values() || []) this.reconcileOwnedRun(project, slug, run);
    const primary = this.runs.get(key);
    if (primary) this.reconcileOwnedRun(project, slug, primary);
  }
  reconcileOwnedRun(project, slug, run) {
    const key = this.key(project, slug), primary = this.runs.get(key) === run;
    if (!this.releaseRuntime || run.stopping || (!primary && this.lanes.get(key)?.get(run.stepId) !== run)) return;
    const md = this.readDoc(project, slug), doc = F.parseLine(md), step = doc.steps.find(s => s.id === run.stepId);
    const why = doc.front.why || "";
    if (!step || step.who !== run.agent || doc.status !== "stopped" || !TRANSIENT_STOP_REASONS.has(why)) return;
    if (step.done && (primary || step.off !== "stopped")) return;
    const rel = F.detailPath(slug, step.id), hasDetail = this.store.exists(project, rel);
    const detail = hasDetail ? this.store.readText(project, rel).text : "";
    const stopped = hasDetail ? F.sectionText(detail, "Stopped") : null;
    const front = hasDetail ? F.splitFront(detail).front : {};
    if (front.ended) return;
    if (stopped && !TRANSIENT_STOP_REASONS.has(stopped)) return;
    if (front["stop why"] && !(stopped && TRANSIENT_STOP_REASONS.has(stopped))) return;
    if (!primary && !(stopped && TRANSIENT_STOP_REASONS.has(stopped))) return;
    let line = md;
    if (step.off) line = F.updateSteps(line, steps => { const own = steps.find(s => s.id === step.id); own.done = false; own.off = ""; });
    if (primary) line = F.setFront(line, { status:"working", why:null });
    if (!primary && line !== md) this.writeDoc(project, slug, line);
    if (hasDetail && stopped) {
      let nextDetail = F.setNow(F.setSection(detail, "Stopped", null), run.now || "Working");
      if (front["stop why"]) nextDetail = F.setFront(nextDetail, { "stop why":null, "resets at":null });
      this.store.writeText(project, rel, nextDetail);
    }
    if (primary) this.writeDoc(project, slug, line);
    this.activity.renote(project, slug, stopped || why, "The original agent continued this Work.", step.id);
    this.saveActive();
    this.changed(project);
  }
};
