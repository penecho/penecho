"use strict";
// A Work's detail file, from its start to its result.
const F = require("../../projects/format.js");
const CodeMapImpact = require("../../code-map/impact.js");
const Knowledge = require("../../projects/knowledge.js");
const Git = require("../../../packages/platform/git.js");
const { failure } = require("../../projects/store.js");
const { rolloutTurnSettings } = require("../../agents/codex-history.js");
const ProjectDocs = require("../../projects/project-docs.js");
const { accessOf } = require("../../agents/agents.js");
const TaskContext = require("../../orchestration/task-context.js");
const Workflows = require("../../workflows/workflows.js");
const WorkflowRun = require("../../workflows/workflow-run.js");
const Tokens = require("../../insights/token-evidence.js");
const { labelTime, mergeUsedCitations } = require("./steps.js");
const { concreteModel } = require("./names.js");

module.exports = class WorkDetail {
  // Live progress ("now") stays in memory (/telemetry) and in keeper run.json outside docsPath so active runs never rewrite works/<slug>/<step>.md inside the watched docs tree.
  writeNow() {}
  // What a Work started from, in its detail file (N5, N7): how much PenEcho sent, how large the line's file was, and the conversation the agent
  // would otherwise carry (its own, carrying on; the stopped agent's, carried on by another), where PenEcho can read it. A run starting again forgets why the last one stopped.
  recordStart(project, slug, step, { prompt, instructions = "", conversation = null, resumed = false, carried = null, launchId = "", continuation = null, promptDocs = [] }) {
    try {
      const rel = F.detailPath(slug, step.id), sent = Buffer.byteLength(String(prompt || "")) + Buffer.byteLength(String(instructions || ""));
      const line = Buffer.byteLength(this.readDoc(project, slug)), whole = conversation ? this.conversations.transcriptBytes?.(conversation.agent, conversation.id) || 0 : 0;
      const front = { "stop why":null, "resets at":null, "context sent":sent, "context line":line, "context conversation":whole || null, "context resumed":resumed ? "yes" : null, ...(launchId ? { "launch id":launchId } : {}), "docs in prompt":promptDocs.length ? promptDocs.join(", ") : null };
      if (carried) Object.assign(front, { "carried from":`@${carried.agent}`, "carried why":carried.why });
      let md = this.store.readText(project, rel).text;
      if (continuation) {
        md = F.setSection(md, "Stopped", null);
        front.ended = null;
        front.took = null;
      }
      this.store.writeText(project, rel, F.setFront(md, front));
    } catch { /* The numbers are a nicety: the work goes on without them. */ }
  }
  startDetail(project, slug, step, agent, doc, preset = null, dshSelection = null) {
    const rel = F.detailPath(slug, step.id), startedAt = new Date();
    const md = this.store.exists(project, rel) ? F.setNow(this.store.readText(project, rel).text, "Starting") : F.initialDetail({ slug, title:doc.title || slug, label:step.label, who:agent, started:F.nowLabel(startedAt), asks:F.asksFor(doc.steps, step) });
    const front = F.splitFront(md).front;
    const existingStart = front["started at"];
    const asks = F.asksFor(doc.steps, step);
    const source = preset?.inherited && preset.sourceWorkId;
    const selection = front["agent selection"] || (front.autopilot ? "auto"
      : asks.some(a => a.challenge) ? "challenge"
      : front["workflow continuation"] || front["continued from work"] ? "continue"
      : asks.some(a => a.manualStep1) ? "manual"
      : preset?.selectionOrigin || (front["workflow step"] || asks.some(a => a.workflow) ? "workflow"
      : doc.front?.["orchestrated by"] ? "subtask"
      : source ? "inherited" : preset?.id ? "preset" : "default"));
    // Keep launch selections and the runner's configured default separate from runtime observations.
    const selected = preset && !preset.auto ? preset : null;
    const model = selected ? selected.model : this.agents?.modelFor?.(agent);
    const effort = selected ? selected.effort : this.agents?.effortFor?.(agent);
    const selectedAccess = selected?.access || "";
    const effectiveAccess = selectedAccess || accessOf(agent).normal || "";
    const defaults = selected ? "preset" : "auto";
    // Left on Default, the run takes the effort the agent's own settings name: recorded, so the Work is rated with it.
    const ran = effort || (agent === "dsh" && dshSelection?.effort) || this.agents?.configuredEffort?.(agent, agent === "dsh" ? dshSelection?.model || model : model) || "";
    const resolvedModel = concreteModel(agent === "dsh" ? dshSelection?.model : model ? "" : this.agents?.configuredModel?.(agent));
    this.store.writeText(project, rel, F.setFront(md, { "started at":existingStart || startedAt.toISOString(),
      "agent selection":selection,
      ...(preset?.agentRole && !front["agent role"] ? { "agent role":preset.agentRole } : {}),
      ...(selection === "inherited" && source ? { "agent source work":source } : {}),
      "saved agent":selected?.name || null, "saved agent id":selected?.id || null,
      "selected model":model || null, "selected effort":effort || null, "selected access":selectedAccess || null, access:effectiveAccess || null,
      "recorded selection":model || effort ? null : defaults,
      "resolved model":resolvedModel,
      "dsh route":dshSelection ? `${dshSelection.provider}/${dshSelection.model}` : null,
      "ran on":this.originId,
      model:null, effort:ran || null,
      "codex thread":null, "codex turn":null, "codex rollout":null, "runtime source":null }));
    return { preset:selected, model:model || resolvedModel || "", effort:ran || "" };
  }
  recordCodexTurn(project, slug, run) {
    if (!run.threadId || !run.turnId) return;
    run.codexRuntime = { thread:run.threadId, turn:run.turnId, file:run.rolloutPath, detail:F.detailPath(slug, run.stepId) };
    try {
      const r = run.codexRuntime, md = this.store.readText(project, r.detail).text;
      this.store.writeText(project, r.detail, F.setFront(md, { "codex thread":r.thread, "codex turn":r.turn, "codex rollout":r.file || null }));
      // The context can be flushed several seconds after turn/start. These retries never hold up the agent.
      run.runtimeTask = this.captureCodexRuntime(project, slug, run, { attempts:5 });
    } catch { /* Missing metadata must not stop the Work. */ }
  }
  async captureCodexRuntime(project, slug, run, { attempts = 1, final = false } = {}) {
    const r = run.codexRuntime;
    if (!r?.file) return;
    for (let i = 0; i < attempts; i++) {
      if (i) await new Promise(resolve => { setTimeout(resolve, 1000).unref?.(); });
      if (run.codexRuntime !== r || run.runtimeDone && !final) return;
      try {
        const settings = await rolloutTurnSettings(r.file, r.turn);
        if (!settings || run.codexRuntime !== r || run.runtimeDone && !final) continue;
        const model = concreteModel(settings.model);
        if (run.tokenAttempt && model) { Tokens.recordModel(run.tokenEvidence,run.tokenAttempt,model); this.saveTokens(project,slug,run); }
        const md = this.store.readText(project, r.detail).text, front = F.parseLine(md).front;
        // A retry may reuse a Work file. An old callback must never write into its replacement run.
        if (front["codex thread"] !== r.thread || front["codex turn"] !== r.turn) return;
        const effort = settings.effort || front.effort || front["selected effort"] || "";
        if ((front.model || "") !== model || (front.effort || "") !== effort || front["runtime source"] !== "codex turn_context") {
          this.store.writeText(project, r.detail, F.setFront(md, { model, effort:effort || null, "runtime source":"codex turn_context" }));
          this.sync(project);
        }
        if (model && settings.effort) return;
      } catch { /* A missing, incomplete or unreadable rollout can be retried without failing the Work. */ }
    }
  }
  // Check whether a delayed settlement/Stop attempt carrying `launchId` has already been superseded by a newer live or persisted attempt.
  isStaleLaunch(project, slug, stepId, launchId) {
    if (!launchId) return false;
    const key = this.key(project, slug), closing = `${key}:${stepId}`;
    const liveOwner = [this.runs.get(key), this.lanes.get(key)?.get(stepId), this.startingWorks.get(closing), this.finishing.get(closing)]
      .find(r => r && r.stepId === stepId && !r.stopping && r.launchId && r.launchId !== launchId);
    if (liveOwner) return true;
    const rel = F.detailPath(slug, stepId);
    if (this.store.exists(project, rel)) {
      const persistedLaunch = F.splitFront(this.store.readText(project, rel).text).front["launch id"] || "";
      if (persistedLaunch && persistedLaunch !== launchId) return true;
    }
    const manifestRel = TaskContext.manifestFile(slug, stepId);
    if (this.store.exists(project, manifestRel)) {
      try {
        const manifests = JSON.parse(this.store.readText(project, manifestRel).text);
        const latestAttempt = Array.isArray(manifests?.attempts) ? manifests.attempts.at(-1)?.id || "" : "";
        if (latestAttempt && latestAttempt !== launchId) return true;
      } catch { /* Ignore unreadable manifest. */ }
    }
    return false;
  }
  // The whole of a piece of work, for anyone who wants more than the Topic says about it.
  // Work done in another app has no detail file until it ends, so it says when that work began.
  touchLineOutputs(project, slug) {
    const found = this.store.lineOutputNames(project, slug);
    if (found.length) this.folderWatch.touch(project.docsPath, found, { scoped:true });
  }
  async closeDetail(project, slug, stepId, { result = "", requirement = "", questions = null, stopped = "", why = "", resetsAt = 0, took = "", workdir = "", from = "", to:until = "", branch = "", started = 0, ended = 0, launchId = "", who = "", sandbox, used = "", next = null, helpers = null, mistakes = null } = {}) {
    // Git may yield while Stop saves this Work. Read and update its detail only after those checks.
    const to = workdir && from ? until || await Git.headOf(workdir) : "";
    const changes = to && to !== from ? await Git.diffFiles(workdir, from, to) : null;
    const impact = project.codePaths?.length && !this.studyOf(project, slug)
      ? await CodeMapImpact.capture(this, project, slug, stepId, { workdir, from, to }).catch(() => null) : null;
    const key = this.key(project, slug), closing = `${key}:${stepId}`;
    if (this.ownerLost() || this.finishing.get(closing)?.detaching || this.startingWorks.get(closing)?.detaching) return false;
    // Never let an earlier Stop/finalizer overwrite a replacement attempt (live OR already completed) that owns this Work step.
    const rel = F.detailPath(slug, stepId);
    if (this.isStaleLaunch(project, slug, stepId, launchId)) return false;
    const matchingFin = this.finishing.get(closing);
    this.touchLineOutputs(project, slug);
    const matchingStart = this.startingWorks.get(closing);
    const finStopping = matchingFin?.stopping && !matchingFin?.detaching && (!launchId || !matchingFin.launchId || matchingFin.launchId === launchId);
    const startStopping = matchingStart?.stopping && !matchingStart?.detaching && (!launchId || !matchingStart.launchId || matchingStart.launchId === launchId);
    if (finStopping || startStopping) { stopped = "Stopped by you"; why = "stopped"; resetsAt = 0; }
    // A result can still hold the agent's comment (a Work that ended elsewhere): it never shows, and its title is kept.
    const wfMarkerRaw = matchingFin?.workflowMarker?.raw || Workflows.markerOf(result)?.raw || "";
    const meta = F.takeMeta(result);
    result = meta.text;
    requirement ||= meta.requirement;
    used = mergeUsedCitations(used, meta.used);
    const nextList = Array.isArray(next) && next.length ? next : meta.next || [];
    const helperList = Array.isArray(helpers) && helpers.length ? helpers : meta.helpers || [];
    const mistakeList = Array.isArray(mistakes) && mistakes.length ? mistakes : meta.mistakes || [];
    let doc = F.parseLine(this.readDoc(project, slug));
    const step = doc.steps.find(s => s.id === stepId);
    // A saved or recovered reply from another app may not have passed through the live title reader.
    if (meta.title && this.nameLine(project, slug, meta.title, step?.who)) doc = F.parseLine(this.readDoc(project, slug));
    const startTime = started ? new Date(started) : new Date();
    let md = this.store.exists(project, rel) ? this.store.readText(project, rel).text : F.initialDetail({ slug, title:doc.title || slug, label:step?.label || stepId, who:who || step?.who || "agent", started:F.nowLabel(startTime), asks:step ? F.asksFor(doc.steps, step) : [], now:"" });
    md = F.setSection(md, "Now", null);
    md = F.setSection(md, "Stopped", stopped || null, ["Result", "Pictures", "Changes", "How it was done"]);
    if (result) {
      // Keep the complete answer verbatim inside its wrapper, including code examples and headings. F.setResult caps chat summaries at 40k.
      const block = `<!-- result: the agent's last message -->\n${String(result).trim()}\n<!-- /result -->`;
      const current = F.sectionText(md, "Result");
      const priorResult = (matchingFin?.exactResume || matchingStart?.exactResume) && F.resultOf(current).text;
      if (priorResult && priorResult !== result) {
        const earlier = F.sectionText(md, "Earlier results");
        const quoted = priorResult.split("\n").map(line => line ? `> ${line}` : ">").join("\n");
        md = F.setSection(md, "Earlier results", [earlier, quoted].filter(Boolean).join("\n\n"), ["Changes", "How it was done"]);
      }
      md = F.setSection(md, "Result", F.replaceResultBlock(current, block), ["Changes", "How it was done"]);
    }
    if (step?.pictures.length) md = F.setSection(md, "Pictures", step.pictures.map(link => `![${link.name}](../${link.href})`).join("\n\n"), ["Changes", "How it was done"]);
    // When it ended, for the Home's last activity (H1): `started` and `took` alone say it only to the minute's rounding.
    // Work from another app ended when its conversation last said something, which can be days before PenEcho read it.
    const existingFront = F.splitFront(md).front;
    const exactStartMs = started || labelTime(existingFront.started) || startTime.getTime();
    const exactEndMs = ended || Date.now();
    const exactEndIso = new Date(exactEndMs).toISOString();
    const front = { took:took || null, ended:F.nowLabel(new Date(exactEndMs)), "ended at":exactEndIso, ...(existingFront["workflow step"] ? { "workflow step ended at":exactEndIso } : {}), ...(launchId ? { "launch id":launchId } : {}), ...(!existingFront["ran on"] ? { "ran on":this.originId } : {}), ...(!existingFront["started at"] && exactStartMs ? { "started at":new Date(exactStartMs).toISOString() } : {}), ...(wfMarkerRaw && !existingFront["workflow marker"] ? { "workflow marker":wfMarkerRaw } : {}) };
    // Why it stopped, when it did (N5): limit, error or stopped, and when a limit resets if the agent said.
    if (stopped) Object.assign(front, { "stop why":why || "error", "resets at":why === "limit" && resetsAt ? new Date(resetsAt).toISOString() : null });
    else Object.assign(front, { "stop why":null, "resets at":null });
    // The next steps the agent offered: only a Work that ended well offers any, and a later end without them takes the old ones away.
    front.next = !stopped && nextList.length ? JSON.stringify(nextList) : null;
    // What the agent said each Skill of a workflow step changed (format.js takeMeta `helper`): shown on the step's Helpers tab, never in its result.
    front["helper notes"] = !stopped && helperList.length ? JSON.stringify(helperList) : null;
    // The mistakes the agent found in the person's own solution (format.js takeMeta `mistake`), for Study Practice. A stopped Work keeps none.
    front.mistakes = !stopped && mistakeList.length ? JSON.stringify(mistakeList.slice(0, 8)) : null;
    // Codex's sandbox could not start in this run (CODEX_SANDBOX_NOTE). Said by the run that ends; a close with nothing to say keeps it.
    if (sandbox !== undefined) front["sandbox failed"] = sandbox ? "yes" : null;
    // What this piece of work changed, not the whole branch.
    if (changes) {
      const add = changes.files.reduce((n, f) => n + f.add, 0), del = changes.files.reduce((n, f) => n + f.del, 0);
      front.from = from; front.to = to; front.changes = `+${add} -${del} ${changes.files.length}`;
      md = F.setSection(md, "Changes", F.changesBlock({ files:changes.files, branch }), ["How it was done"]);
    }
    // A requirement the agent named: kept with the Work, and filed in the Line's Topic when the Work ended well.
    if (requirement && Knowledge.parseRequirement(requirement)) front.requirement = requirement;
    // The project docs this Work read and the MEMORY.md lines it said it used, counted once per Work at no token cost (PE-1619).
    const rows = this.activity.load(project, slug).rows.filter(row => row.step === stepId);
    if (!project.quickLines && project.docsPath) {
      try {
        const counted = ProjectDocs.recordWork(project.docsPath, { work:`${slug}/${stepId}`, rows, used, workdir });
        if (counted.read.length) front["docs read"] = counted.read.join(", ");
        if (counted.memoryUsed?.length) front["memory used"] = JSON.stringify(counted.memoryUsed);
        if (counted.memorySaved?.length) front["memory saved"] = JSON.stringify(counted.memorySaved);
        if (counted.docRecords?.length) front["docs read info"] = JSON.stringify(counted.docRecords);
      } catch { /* Counts are a nicety: the Work is saved either way. */ }
    }
    md = F.setFront(md, front);
    const metaQs = (Array.isArray(questions) && questions.length ? questions : meta.questions || []).filter(q => q?.text && Array.isArray(q.options) && q.options.length);
    if (metaQs.length && !stopped && F.parseDetailQuestions(md, { workId:stepId }).length === 0) {
      const author = who || step?.who || "agent";
      md = F.setDetailQuestions(md, metaQs.map(q => ({ text:q.text, options:q.options, from:author, explicitAuthor:author })));
    }
    const how = F.howBlock(rows);
    if (how) md = F.setSection(md, "How it was done", how);
    this.store.writeText(project, rel, md);
    if (impact) try { CodeMapImpact.finish(this, project, slug, stepId, impact); } catch { /* Preserve the saved result if map storage is unavailable. */ }
    if (front.requirement && !stopped && step) this.fileRequirement(project, slug, doc, step, front.requirement, result);
    return true;
  }
  // PenEcho, not the agent, puts the requirement in the Line's Topic: no agent reads or rewrites a Topic during a Work (PE-916).
  // A Line in no Topic yet keeps it in its Work file, for the next Topics rebuild.
  fileRequirement(project, slug, doc, step, said, result) {
    if (!Knowledge.topicsOn(project) || this.store.layoutOf(project) !== 2) return false;
    try {
      const topic = Knowledge.topicOfLine(project.docsPath, slug);
      if (!topic || !this.store.exists(project, topic.path)) return false;
      const text = this.store.readText(project, topic.path).text, ask = F.asksFor(doc.steps, step).filter(a => a.text).at(-1)?.text || "";
      const next = Knowledge.applyRequirement(text, { said, line:{ id:doc.front.id || "", slug, title:doc.title || slug }, work:{ id:step.id, label:step.label }, ask, summary:F.summaryOf(result), date:F.nowLabel().slice(0, 10) });
      if (next === text) return false;
      this.store.writeText(project, topic.path, next);
      return true;
    } catch { return false; /* The Topic stays as it was; the Work keeps the requirement. */ }
  }
  // What the agent's comment said: its title goes on the line while the line has none of its own.
  takeMeta(project, slug, run) {
    if (WorkflowRun.markerOpen(run) && run.said) WorkflowRun.observeMarker(this, project, slug, run, run.said);
    WorkflowRun.endUnnamed(this, project, slug, run);
    const meta = F.takeMeta(run.said);
    run.said = meta.text;
    if (meta.requirement) run.requirement = meta.requirement;
    if (meta.waiting) run.metaWaiting = meta.waiting;
    if (meta.questions?.length) run.metaQuestions = meta.questions;
    if (meta.next?.length) run.metaNext = meta.next;
    if (meta.helpers?.length) run.metaHelpers = meta.helpers;
    if (meta.used) run.memoryUsed = mergeUsedCitations(run.memoryUsed, meta.used);
    if (meta.mistakes?.length) run.metaMistakes = meta.mistakes;
    if (run.answer) run.answer = F.takeMeta(run.answer).text;
    if (meta.title) this.nameLine(project, slug, meta.title, run.agent);
    // The page tag waits for the Work's outcome (settlePage): only a Work that ended well chooses.
    if (run.pagePick) run.metaPage = meta.page || "";
  }
  // Study Task, once a run has ended: only the run that holds the choice in memory may make it (one restored after a restart has none, so its
  // late tag is ignored), and only when its Work ended well. A failed or stopped Work gives the choice up, so the next main Work can claim it.
  settlePage(project, slug, run) {
    if (!run?.pagePick || this.ownerLost(run)) return false;
    const pick = run.pagePick;
    run.pagePick = null;
    return this.setPageType(project, slug, run.endedWell ? run.metaPage || "" : "", run.agent, pick);
  }
  // Study Task: this Work and launch hold the page choice, while nobody chose it and no other Work that has not ended holds it. { work, launch } or null.
  claimPage(project, slug, step, launch) {
    if (!step?.id || !launch || this.store.isDeleted(project, slug)) return null;
    try {
      const md = this.readDoc(project, slug), doc = F.parseLine(md);
      if (!F.wantsPageType(doc, { work:step.id })) return null;
      const held = String(doc.front["page pick"] || "").split(" ")[0];
      if (held && held !== step.id && doc.steps.some(s => s.id === held && !s.done)) return null;
      this.writeDoc(project, slug, F.setFront(md, { "page pick":`${step.id} ${launch}` }));
      return { work:step.id, launch };
    } catch { return null; /* The Task is gone or busy: it keeps the default page. */ }
  }
  // The page the agent chose, read again from the file the way nameLine does: written only while this Work and launch still hold the choice and
  // nobody chose since (a pick by you spends it). No choice, two or an unknown one: the page stays open and shows as the default.
  // The claim decides, not wantsPageType again: a parallel Work that ended first never cancels the holder's choice. Only a person's does.
  setPageType(project, slug, page, agent, pick) {
    if (!pick?.work || !pick.launch || this.store.isDeleted(project, slug)) return false;
    try {
      const md = this.readDoc(project, slug), doc = F.parseLine(md);
      if (doc.front["page by"] === "you") { if (doc.front["page pick"]) this.writeDoc(project, slug, F.setFront(md, { "page pick":null })); return false; }
      if (doc.front["page pick"] !== `${pick.work} ${pick.launch}`) return false;
      const type = String(page || "").trim().toLowerCase(), chosen = F.PAGE_TYPES.has(type) && !doc.front["page by"];
      this.writeDoc(project, slug, F.setFront(md, chosen ? { page:type, "page by":agent || "agent", "page pick":null } : { "page pick":null }));
      return chosen;
    } catch { return false; }
  }
  // A Study Task's settings as a Work starts: { hints } while its page is study, else null.
  studyOf(project, slug) {
    try {
      const front = F.parseLine(this.readDoc(project, slug)).front;
      return String(front.page || "").trim().toLowerCase() === "study" ? { hints:/^first$/i.test(String(front.hints || "").trim()) } : null;
    } catch { return null; }
  }
  // Study Practice (study-practice.js), required when first used. A test may set this.studyPractice.
  get studyPracticeModule() { return this.studyPractice || require("../../study/study-practice.js"); }
  studyRead(project, slug) {
    if (!this.isLine(project, slug)) throw failure("NOT_FOUND", "This Task is not in the folder any more.", 404);
    return this.studyPracticeModule.read(this, project, slug);
  }
  // The first title an agent gives a line, from its reply or its app's own name for the conversation, while the line has none of its own. True once it is the line's.
  nameLine(project, slug, title, agent) {
    const said = String(title || "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!said || this.store.isDeleted(project, slug)) return false;
    try {
      const md = this.readDoc(project, slug), doc = F.parseLine(md);
      if (!F.wantsTitle(doc)) return false;
      this.writeDoc(project, slug, F.setFront(F.setTitle(md, said), { "title by":agent || "agent" }));
      return true;
    } catch { return false; /* The line is gone, or its file is busy: the title waits for the next Work. */ }
  }
};
