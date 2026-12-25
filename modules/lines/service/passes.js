"use strict";
// Work that starts by itself: Routines, Challengers, Skills and Workflows.
const { createHmac } = require("node:crypto");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const WorkPricing = require("../../../packages/shared/work-pricing.js");
const Repeat = require("../../schedules/repeat.js");
const { failure, clip } = require("../../projects/store.js");
const WorkflowRun = require("../../workflows/workflow-run.js");
const WorkflowTalk = require("../../workflows/workflow-talk.js");
const Tokens = require("../../insights/token-evidence.js");
const { AGENT_STEPS, ARCHIVED, beforeOpenMerge, isIndependentAsk, openSteps, savedAskPreset } = require("./steps.js");

module.exports = class Passes {
  // Or it runs here in the background, as Send always did.
  // Stop can be pressed as soon as Run with is (PE-600): pressed before the agent runs, it ends the start before the agent is run.
  // A task for one agent on this line that starts now, beside whatever the line is running (orchestrator, PE-613). Each task is an Ask
  // with a Work of its own, in a conversation of its own. With nothing running on the line, it is simply the line's next Work.
  // ---------- Repeating Lines (repeat.js, PE-1606) ----------
  lineFront(project, slug) {
    const doc = this.parsedDocIfThere(project, slug);
    return doc ? { ...doc.front, status:doc.status, title:doc.title || "" } : null;
  }
  lineBusy(project, slug) {
    const key = this.key(project, slug);
    return Boolean(this.heldWorks(project, slug).length || this.orphansOf(project, slug).length || this.live.get(key)?.size || this.startsNow.has(key) || this.isStoppingLine(project, slug) || this.halts.has(key));
  }
  firstAskOf(project, slug) { const doc = this.parsedDoc(project, slug); return doc.asks.find(a => !F.isUnsent(a))?.text || ""; }
  // What a run Line shows of the schedule that started it (schedules.js lineInfo). `full`: the Line's own page, with the runs before and after it.
  scheduleOf(project, slug, doc, { full = false } = {}) {
    const id = String(doc.front.schedule || "");
    const made = full ? this.schedules?.madeIn(project.id, slug) || [] : [];
    if (!id) return made.length ? { schedulesMade:made } : {};
    const live = this.schedules ? this.schedules.lineInfo(id, { projectId:project.id, slug, full }) : null;
    const linked = String(doc.front["schedule linked"] || "").split(",").map(x => x.trim()).filter(Boolean);
    const schedule = {
      id, name:live?.name || String(doc.front["schedule name"] || ""), run:Number(doc.front["schedule run"]) || 0, trigger:doc.front["schedule trigger"] === "manual" ? "manual" : "scheduled",
      label:live?.label || "", manual:Boolean(live?.manual), paused:Boolean(live?.paused), off:!live || Boolean(live.off),
      ...(full ? { prev:live?.prev || null, next:live?.next || null, runs:live?.runs || 0, linked:linked.length, nextRun:live?.next_run || 0 } : {}),
    };
    return { schedule, ...(made.length ? { schedulesMade:made } : {}) };
  }
  // A schedule's fresh run: a new Line whose first Work runs as nobody is watching, told about the runs before it (note).
  async startScheduled(project, { text, title = "", preset = "", front = {}, note = "" } = {}) {
    const chosen = preset ? this.presets?.get(preset) : null;
    if (preset && !chosen) throw failure("BAD_AGENT", "That saved agent is gone. Pick another.");
    const named = title ? { ...front, "title by":"schedule" } : front;
    const { slug } = await this.createTopic(project, { text, title, preset:chosen?.id || "", agent:chosen?.agent || "", start:false }, named);
    const doc = this.parsedDoc(project, slug), step = doc.steps.find(s => F.AGENT_LIKE(s) && !s.done && s.who !== "you");
    if (step) {
      const key = `${this.key(project, slug)}:${step.id}`;
      this.scheduledSteps.add(key);
      if (note) this.scheduleNotes.set(key, note);
      if (chosen) this.stepPresets.set(key, chosen.id);
    }
    await this.begin(project, slug);
    return slug;
  }
  // A schedule that continues one Line: its next run is the Line's next Work.
  async continueScheduled(project, slug, { text, preset = "", front = {} } = {}) {
    const entry = this.store.readText(project, L.linePath(slug));
    this.store.writeText(project, L.linePath(slug), F.setFront(entry.text, front), { baseHash:entry.hash });
    await this.addAgentTask(project, slug, { text, preset, scheduled:true });
  }
  // The pass a run uses to make or change schedules (PENECHO_SCHEDULE_PASS): it names the Line, so a schedule knows where it was made.
  schedulePass(projectId, slug) { return createHmac("sha256", this.scheduleSecret).update(`${projectId}\u0000${slug}`).digest("base64url"); }
  // The same for Challengers, Skills and Workflows (PENECHO_CHALLENGER_PASS, PENECHO_SKILL_PASS, PENECHO_WORKFLOW_PASS), a different value each so one pass cannot stand for another.
  challengerPass(projectId, slug) { return createHmac("sha256", this.scheduleSecret).update(`challenger\u0000${projectId}\u0000${slug}`).digest("base64url"); }
  skillPass(projectId, slug) { return createHmac("sha256", this.scheduleSecret).update(`skill\u0000${projectId}\u0000${slug}`).digest("base64url"); }
  workflowPass(projectId, slug) { return createHmac("sha256", this.scheduleSecret).update(`workflow\u0000${projectId}\u0000${slug}`).digest("base64url"); }
  // The address and pass of one agent function, given to the runs that get the schedule one. Empty where PenEcho draws nowhere, runs no
  // schedules, or is only the Cloud view.
  callEnv(project, slug, route, prefix, pass) {
    const draw = this.drawEnv?.()?.PENECHO_DRAW_URL || "";
    if (!draw || !this.schedules || this.cloudOnly) return {};
    const url = new URL(draw.replace(/\/api\/draw$/, `/api/lines/${route}`));
    url.searchParams.set("project", project.id); url.searchParams.set("line", slug);
    return { [`PENECHO_${prefix}_URL`]:url.toString(), [`PENECHO_${prefix}_PASS`]:pass };
  }
  scheduleEnv(project, slug) { return this.callEnv(project, slug, "schedule-call", "SCHEDULE", this.schedulePass(project.id, slug)); }
  challengerEnv(project, slug) { return this.callEnv(project, slug, "challenger-call", "CHALLENGER", this.challengerPass(project.id, slug)); }
  skillEnv(project, slug) { return this.callEnv(project, slug, "skill-call", "SKILL", this.skillPass(project.id, slug)); }
  workflowEnv(project, slug) { return this.callEnv(project, slug, "workflow-call", "WORKFLOW", this.workflowPass(project.id, slug)); }
  // A talk that makes or changes a workflow (workflow-talk.js): a Line whose agent interviews the person. It runs Direct with Workflows off,
  // so it picks no workflow itself, and it is the only kind of Line given the interview's instructions.
  async startWorkflowTalk(project, { text, workflow = "" } = {}) {
    if (!this.workflows) throw failure("NO_WORKFLOWS", "Workflows run in PenEcho on a computer.", 409);
    const words = clip(text, 4000).trim();
    if (!words) throw failure("EMPTY", "Say what the workflow should do first.");
    const id = String(workflow || "").trim(), target = id ? this.workflows.get(id) : null;
    if (id && !target) throw failure("NOT_FOUND", "That workflow is not here any more.", 404);
    const name = target?.workflow?.name || id;
    const { slug } = await this.createTopic(project, { text:target ? `Change the workflow “${name}” (id ${id}): ${words}` : words, title:target ? `Change ${name}` : "", workflows:false, start:true }, { [WorkflowTalk.TALK]:"yes", ...(target ? { [WorkflowTalk.OF]:id } : {}) });
    return { slug, ...(target ? { workflow:id } : {}) };
  }
  workflowTalkSays(doc, { resumed = false } = {}) {
    if (!WorkflowTalk.isTalk(doc?.front)) return "";
    const id = WorkflowTalk.talkOf(doc.front), made = id && this.workflows?.get(id)?.workflow;
    return WorkflowTalk.says({ resumed, id, name:made?.name || "" });
  }
  // What a Line shows beside its Works when it is a workflow talk or created/updated a workflow, so the page can open it.
  workflowTalkOf(doc) {
    const id = WorkflowTalk.talkOf(doc?.front);
    if (!WorkflowTalk.isTalk(doc?.front) && !id) return null;
    const rec = id && this.workflows?.get(id);
    return { ...(rec ? { id, name:rec.workflow?.name || id, valid:rec.valid, enabled:rec.enabled } : id ? { id, name:id, gone:true } : {}) };
  }
  // What a running Work has cost so far, at the saved price of its model. Null when its model has no price or nothing was measured.
  runCost(run) {
    const tokens = run?.tokenEvidence ? Tokens.summary(run.tokenEvidence) : null;
    if (!tokens) return null;
    const prices = this.orchestrator?.pricesKept?.().list || [];
    const chosen = run.priceModel || run.keepMode?.priceModel || "";
    const model = WorkPricing.priceModelOf({ tokens, agent:run.agent, selected:chosen ? { model:chosen } : null }) || chosen;
    return WorkPricing.estimate(tokens, WorkPricing.priceFor(model || "", prices));
  }
  // A Line's `spend cap`: a Work that reaches it is stopped, as Stop would, and says why. Looked at most every 3 s while tokens come in.
  // Claude Code is given the same cap (--max-budget-usd), so it stops even for a model with no saved price.
  checkSpendCap(project, slug, run) {
    if (run.capHit || run.stopping || !run.tokenEvidence) return;
    const at = Date.now();
    if (at - (run.capLookAt || 0) < 3000) return;
    run.capLookAt = at;
    try {
      const cap = run.spendCap || run.keepMode?.spendCap || Repeat.money(F.splitFront(this.readDoc(project, slug)).front["spend cap"]) || 0;
      if (!(cap > 0)) return;
      const usd = this.runCost(run);
      if (usd == null || usd < cap) return;
      run.capHit = true;
      const why = `Stopped at its $${cap} spend cap`;
      // Stop's own finalizers say "Stopped by you"; the Line and the Work then say the cap instead.
      this.stopOneWork(project, slug, run.stepId, { why }).then(() => this.restampStop(project, slug, run.stepId, why)).catch(() => {});
      const title = F.parseLine(this.readDoc(project, slug)).title || slug;
      this.notifyPerson({ title:"Spend cap reached", body:`${title}: ${why}.`, projectId:project.id, slug, kind:"cap" });
    } catch { /* Accounting cannot stop the agent by mistake. */ }
  }
  // A few fields in a Work's detail front matter.
  markDetail(project, slug, stepId, patch) {
    const rel = F.detailPath(slug, stepId);
    if (this.store.exists(project, rel)) this.store.writeText(project, rel, F.setFront(this.store.readText(project, rel).text, patch));
  }
  restampStop(project, slug, stepId, why) {
    const doc = F.parseLine(this.readDoc(project, slug));
    if (doc.status === "stopped" && doc.front.why === "Stopped by you") { this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { why })); this.sync(project); }
    const rel = F.detailPath(slug, stepId);
    if (!this.store.exists(project, rel)) return;
    const text = this.store.readText(project, rel).text;
    if (/\n## Stopped\n+Stopped by you\n/.test(text)) {
      this.store.writeText(project, rel, F.setFront(F.setSection(text, "Stopped", why, ["Result", "Pictures", "Changes", "How it was done"]), { "stop why":"limit" }));
    }
  }
  // A Work its schedule started has ended (or stopped): its cost goes on the month's total, and the person hears how it went (schedules.js ended).
  afterUnwatched(project, slug, run) {
    try {
      if (!(run.scheduled || run.keepMode?.scheduled) || run.retry || this.closing || this.closed) return;
      if (!this.isLine(project, slug)) return;
      const doc = F.parseLine(this.readDoc(project, slug));
      this.schedules?.ended(project, slug, { cost:this.runCost(run), capHit:Boolean(run.capHit), said:run.said || "" }, doc);
      this.changed?.(project);
    } catch { /* Telling the person cannot break the Line. */ }
  }
  async addParallel(project, slug, args = {}) { return this.addAgentTask(project, slug, { ...args, parallel:true }); }
  async addAgentTask(project, slug, { text, preset = "", agent = "", parallel = false, savedAsk = "", revision = "", beforeLaunch = null, assigned = null, scheduled = false, via = "", attached = [] } = {}) {
    this.startRuntime();
    beforeLaunch?.();
    if (!this.isLine(project, slug)) throw failure("NOT_FOUND", "This Task is not in the folder any more.", 404);
    const key = this.key(project, slug), original = this.readDoc(project, slug), before = F.parseLine(original);
    if (this.isStoppingLine(project, slug) || this.halts.has(key)) throw failure("BUSY", "Wait for Stop to finish.", 409);
    if (ARCHIVED.has(before.status)) throw failure("ARCHIVED", "This Task is archived. Reopen it first.", 409);
    let ask, words = "";
    if (savedAsk) {
      if (F.hashText(original) !== revision) throw failure("CONFLICT", "The Task changed. Read it again before starting the Ask.", 409);
      const open = before.steps.filter(s => F.AGENT_LIKE(s) && !s.done);
      const historical = open.length === 1 && (
        (before.status === "stopped" && this.startedStopped(project, slug, before))
        || (before.status === "waiting" && (open[0].took || before.questions.length || this.store.exists(project, F.detailPath(slug, open[0].id))))
      );
      if (this.heldWorks(project, slug).length || this.orphansOf(project, slug).length || this.live.has(key) || this.startsNow.get(key) > 1 || (open.length && !historical)) {
        throw failure("BUSY", "Wait for the assigned Runs before starting a saved Ask.", 409);
      }
      const saved = before.asks.find(s => s.id === savedAsk && F.isUnsent(s));
      if (!saved) throw failure("NOT_FOUND", "That Ask is no longer waiting to be sent.", 404);
      preset ||= savedAskPreset(saved);
      ask = { ...saved, via:"", held:null, body:F.withoutHeld(saved.body) };
    } else {
      words = clip(text, 100000).trim();
      if (!words) throw failure("EMPTY", "Say what this task is first.");
    }
    const chosen = preset ? this.presets?.get(String(preset)) : null;
    if (preset && !chosen) throw failure("BAD_AGENT", "That saved agent is gone. Pick another.");
    const who = chosen?.agent || clip(agent, 40) || before.front.who?.replace(/^@/, "") || this.chooseAgent(project, "work");
    if (!this.agents.available().some(a => a.id === who && a.available && a.runs !== false)) throw failure("CANNOT_RUN", `PenEcho cannot run ${this.agents.nameOf?.(who) || who} on this computer.`, 400);
    beforeLaunch?.();
    if (!savedAsk) {
      const filesToAttach = Array.isArray(attached) ? attached : [];
      const refs = filesToAttach.length ? this.attachedRefs(project, slug, filesToAttach, { strict:true }) : [];
      if (filesToAttach.length && refs.length < filesToAttach.length) {
        throw failure("ATTACHMENT_COPY_FAILED", "Could not copy all attached files.", 409);
      }
      // Beside another Work, in place of one that stopped, or asked to be independent, it starts fresh. Otherwise its agent's short, cached
      // conversation carries on as for any Ask (autoMode): a forced fresh start costs more there (PE-1180).
      // A schedule's next run on one Line starts fresh too, so its context does not grow with every run.
      ask = F.askStep({ words, refs, via:via === "Orchestrator" ? via : "", taskMode:scheduled || parallel || ["waiting", "stopped"].includes(before.status) || isIndependentAsk(words) ? "new" : "" });
    }
    let baseMd = original, curBefore = before;
    if (String(before.front["workflow state"] || "").trim().toLowerCase() === "paused" && !before.questions.length) {
      if (WorkflowRun.settlePausedForNewAsk(this, project, slug)) {
        baseMd = this.readDoc(project, slug);
        curBefore = F.parseLine(baseMd);
      }
    }
    // An independent non-parallel add-task on a waiting Line supersedes ONLY the waiting Work that asked/ran,
    // preserving any untouched queued Works behind it and their order.
    const parallelWaiting = parallel && curBefore.status === "waiting";
    const supersedeWaiting = !parallel && curBefore.status === "waiting" && !this.heldWorks(project, slug).length && !this.orphansOf(project, slug).length && !this.live.has(key);
    let md = F.updateSteps(baseMd, steps => {
      if (savedAsk) steps.splice(ask.index, 1);
      if (supersedeWaiting) {
        const ranOpen = steps.filter(s => !s.done && AGENT_STEPS.has(s.kind) && s.who !== "you" && (s.took || this.store.exists(project, F.detailPath(slug, s.id))));
        if (ranOpen.length) {
          for (const s of ranOpen) { s.done = true; s.off = "ended"; }
        } else if (curBefore.questions.length > 0) {
          const firstOpen = openSteps(steps).find(s => AGENT_STEPS.has(s.kind) && s.who !== "you");
          if (firstOpen) { firstOpen.done = true; firstOpen.off = "ended"; }
        }
      }
      beforeOpenMerge(steps, ask, F.workStep({ who }));
    });
    if (supersedeWaiting && curBefore.questions.length) md = F.setAbove(md, F.QUESTIONS, null);
    md = F.setFront(md, { ...(parallelWaiting ? {} : { status:"working", why:null }), ...(curBefore.front.who ? {} : { who:`@${who}` }) });
    this.writeDoc(project, slug, md);
    const doc = F.parseLine(this.readDoc(project, slug)), step = [...doc.steps].reverse().find(s => F.AGENT_LIKE(s) && !s.done && s.who === who);
    if (chosen && step) this.stepPresets.set(`${key}:${step.id}`, chosen.id);
    // Started by its schedule (schedules.js): it runs as nobody is watching (launchWork).
    if (scheduled && step) this.scheduledSteps.add(`${key}:${step.id}`);
    if (step) assigned?.(step.id);
    this.markSeen(project, slug);
    if (before.status === "stopped") await this.endStopped(project, slug, { ...doc, status:"stopped" });
    if (!parallel || !step) { await this.next(project, slug, { beforeLaunch }); this.sync(project); return { slug, step:step?.id || "", agent:who, parallel:false }; }
    const busy = parallelWaiting || this.heldWorks(project, slug).length > 0 || this.orphansOf(project, slug).length > 0 || this.live.has(key);
    await this.launch(project, slug, step, doc, { lane:busy, beforeLaunch });
    return { slug, step:step.id, agent:who, parallel:busy };
  }
  async runUnsent(project, slug, how = {}) {
    const key = this.key(project, slug);
    this.startsNow.set(key, (this.startsNow.get(key) || 0) + 1);
    try {
      if (how.independent) return await this.addAgentTask(project, slug, { savedAsk:how.step, revision:how.revision, preset:how.preset, beforeLaunch:how.beforeLaunch || null, assigned:how.assigned || null });
      return await this.sendUnsent(project, slug, how);
    }
    finally {
      const left = (this.startsNow.get(key) || 1) - 1, halt = !left && this.halts.has(key);
      if (left) this.startsNow.set(key, left); else { this.startsNow.delete(key); this.halts.delete(key); }
      // Pressed before there was a Work, and no agent was started after it to catch it.
      if (halt) await this.stopWork(project, slug).catch(() => {});
    }
  }
};
