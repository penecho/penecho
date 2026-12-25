"use strict";
// Asks not sent yet, notes and tasks: writing, moving, dropping and bringing them back.
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const path = require("node:path");
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const { failure, clip } = require("../../projects/store.js");
const TaskContext = require("../../orchestration/task-context.js");
const Workflows = require("../../workflows/workflows.js");
const WorkflowRun = require("../../workflows/workflow-run.js");
const { toggleTaskInRange } = require("./task-list.js");
const { AGENT_STEPS, ARCHIVED, NOTES, canDrop, changedNode, isEmpty, isSeen, markLineCreated, openSteps, wordsKey } = require("./steps.js");
const { KEEP_DELETED_MS, OWN_CANVAS, REMOVED, fileVersion, lineHref } = require("./names.js");

module.exports = class Unsent {
  // ---------- Asks not sent yet ----------
  // What you write goes in the Topic straight away, marked Not sent. It reaches an agent when you paste it into that agent's own app, or run it here.
  async saveUnsent(project, body = {}) {
    const rawWords = clip(body.text, 200000).trim(), attachments = (body.attachments || []).slice(0, 20);
    const slashWf = Workflows.parseAskWorkflow(rawWords, { workflow:body.workflow, workflows:body.workflows });
    const words = slashWf.text;
    const workflow = slashWf.matched ? slashWf.workflow : body.workflow;
    const workflows = slashWf.matched ? true : body.workflows;
    if (!words && !attachments.length) throw failure("EMPTY", slashWf.matched ? Workflows.slashEmptyHint(slashWf.workflow) : "Write something first.");
    const canvasLine = body.canvas ? await this.lineOfCanvas(project, body.canvas, { title:body.title, chosen:await this.placeChosen(project, body) }) : null;
    const wanted = canvasLine?.slug || String(body.topic || "auto");
    if (body.canvas && body.canvasView) this.sawCanvas(project, body.canvas, body.canvasView);
    let slug = wanted !== "new" && wanted !== "auto" ? wanted : null, lineCreated = canvasLine?.created === true;
    if (wanted === "auto" && words) slug = await this.chooseTopic(project, words);
    let added = false, orchestrate = false;
    if (slug && this.isLine(project, slug)) {
      if (ARCHIVED.has(this.parsedDoc(project, slug).status)) throw failure("ARCHIVED", "Reopen this Task before saving an Ask.", 409);
      const refs = [...this.referLines(project, slug, body.refers), ...attachments.map(file => { const to = this.takeFile(project, slug, file); return F.linkMd(path.basename(to), `../${to}`, file.type); })];
      // Sent beside an open Canvas: the Ask keeps which one, so its run, a retry and a follow-up draw there.
      const mkLine = F.makeLine(body.make, { uiTemplates:this.uiTemplates, slideTemplates:this.slideTemplates });
      if (mkLine) refs.push(mkLine);
      if (this.challengerLine(body.challengers)) refs.push(this.challengerLine(body.challengers));
      if (this.skillLine(body.skills)) refs.push(this.skillLine(body.skills));
      if (workflow && F.workflowPickMark(workflow)) refs.push(F.workflowPickMark(workflow));
      if (body.canvas && this.store.exists(project, String(body.canvas))) refs.push(F.canvasLine(this.canvasTitle(project, body.canvas) || this.metaOf(project, body.canvas).name || "Canvas", `../${body.canvas}`));
      // Sent to the Orchestrator from a regular Line's box: its Work starts fresh and follows the Orchestrator's rules. A sub-line's parts cannot be handed on.
      const front = this.parsedDoc(project, slug).front;
      orchestrate = body.orchestrate === true && !/^(?:yes|true)$/i.test(String(front.orchestrator || "")) && !front["orchestrated by"] && !front["orchestrated by slug"] && !project.quickLines;
      let nextUnsentMd = F.updateSteps(this.readDoc(project, slug), steps => { steps.push(F.askStep({ words:words || "See the picture.", refs, via:F.NOT_SENT, taskMode:orchestrate ? "new" : body.taskMode, orchestrate })); });
      if (typeof workflows === "boolean") nextUnsentMd = F.setFront(nextUnsentMd, { workflows:workflows ? "on" : "off" });
      this.writeDoc(project, slug, nextUnsentMd);
      if (F.parseLine(this.readDoc(project, slug)).status === NOTES) await this.setStatus(project, slug, "waiting", { why:F.NOT_SENT });
      this.markSeen(project, slug);
      this.sync(project, { changedLine:slug });
      added = true;
    } else {
      ({ slug } = await this.createTopic(project, { text:words || "See the picture.", ...(words ? (body.title && !body.canvas ? { title:clip(body.title, 120) } : {}) : { title:F.pictureTitle(attachments.map(file => file.name)) }), kinds:["ask"], attachments, start:false, unsent:true, mapTargets:body.mapTargets, chosen:await this.placeChosen(project, body), make:body.make, challengers:body.challengers, skills:body.skills, personal:body.personal, workflows, workflow }));
      lineCreated = true;
    }
    const result = { slug, added, step:[...F.parseLine(this.readDoc(project, slug)).steps].reverse().find(F.isUnsent)?.id || "", ...(orchestrate ? { orchestrate:true } : {}) };
    return lineCreated ? markLineCreated(result) : result;
  }
  // Where the box said a new line goes: a branch, a new branch from one, main, or off main, where Git has no say.
  async placeChosen(project, body = {}) {
    if (body.offMain && this.codePath(project)) return { offMain:true };
    // In a project with more than one code folder the box names the folder; the branch is one of that folder's.
    const folder = body.folder ? this.folderMatch(project, body.folder) : "";
    if (body.folder && !folder) throw failure("NO_FOLDER", "That code folder is no longer in this project. Choose another.", 409);
    const chosen = await this.chosenBranch(this.inFolder(project, folder), body);
    return folder && folder !== this.codePath(project) ? { ...chosen, folder } : chosen;
  }
  // A note or a drawing, on a line or as the first thing on a new one. Nothing goes to an agent, and nothing is copied.
  async saveYours(project, body = {}) {
    const kind = body.kind === "canvas" ? "canvas" : "note", words = clip(body.text, 200000).trim(), picture = String(body.picture || "").trim(), attachments = (body.attachments || []).slice(0, 20);
    if (kind === "note" && !words && !attachments.length) throw failure("EMPTY", "Write something first.");
    if (kind === "canvas" && (!picture || !picture.startsWith("files/") || !this.store.exists(project, picture))) throw failure("EMPTY", "Draw something first.");
    // Said beside a Canvas, it goes on that Canvas's line. A Canvas with no line yet becomes one where it is: nothing is moved or copied.
    const own = kind === "canvas" && !body.canvas && String(body.topic || "new") === "new" ? picture.replace(/\.png$/, ".penecho.json") : "";
    const beside = body.canvas || (OWN_CANVAS.test(own) && this.store.exists(project, own) ? own : "");
    const canvasLine = beside ? await this.lineOfCanvas(project, beside, { title:body.title, chosen:await this.placeChosen(project, body) }) : null;
    const wanted = canvasLine?.slug || String(body.topic || "new");
    let slug = wanted !== "new" && this.isLine(project, wanted) ? wanted : null, lineCreated = canvasLine?.created === true;
    const added = Boolean(slug);
    if (beside && kind === "canvas" && beside === picture.replace(/\.png$/, ".penecho.json")) {
      const result = { slug, added:false, step:F.parseLine(this.readDoc(project, slug)).steps.find(s => s.kind === "canvas" && s.pictures.some(p => lineHref(p.href) === picture))?.id || "" };
      return lineCreated ? markLineCreated(result) : result;
    }
    if (!slug) {
      const said = F.withoutLatex(words);
      const title = clip(body.title, 120).trim() || (kind === "note" && said ? F.titleFromText(said) : `${new Date().toLocaleDateString("en", { month:"short", day:"numeric" })} · ${project.name || "Drawing"}`);
      slug = await this.newYoursLine(project, { title, chosen:await this.placeChosen(project, body) });
      lineCreated = true;
    }
    const files = attachments.map(file => { const to = this.takeFile(project, slug, file); return F.linkMd(path.basename(to), `../${to}`, file.type); });
    const step = kind === "canvas"
      ? F.canvasStep({ picture:`../${this.takeFile(project, slug, { path:picture, name:path.basename(picture) })}`, title:clip(body.title, 120).trim() || "Drawing", words })
      : F.noteStep({ words, refs:[...this.referLines(project, slug, body.refers), ...files] });
    this.writeDoc(project, slug, F.addYours(this.readDoc(project, slug), step));
    this.markSeen(project, slug);
    this.sync(project);
    const doc = F.parseLine(this.readDoc(project, slug)), result = { slug, added, step:[...doc.steps].reverse().find(s => s.kind === kind)?.id || "" };
    return lineCreated ? markLineCreated(result) : result;
  }
  // A line that starts with your own words or drawing. It has nothing to send yet, so it is neither waiting nor started.
  async newYoursLine(project, { title, chosen = {}, slug:wanted = "" }) {
    const code = this.codePath(this.inFolder(project, chosen.folder || "")), base = F.slugify(title);
    const slug = wanted || this.freeSlug(project, base);
    let branch = null, from = null;
    if (code && !chosen.offMain) { if (chosen.branch) branch = chosen.branch; if (chosen.newFrom) from = chosen.newFrom; }
    const meta = { id:this.store.nextId(project), status:NOTES, branch, base:null, newBranchFrom:from, git:chosen.offMain ? "no" : null, area:"Work", labels:["Work"], priority:2, created:F.nowLabel(), code, steps:[], title };
    this.writeDoc(project, slug, F.initialLine(meta));
    return slug;
  }
  // A note can be changed. What went to an agent cannot: it is what the agent read.
  editNote(project, slug, { step, text } = {}) {
    const words = clip(text, 200000).trim(), doc = F.parseLine(this.readDoc(project, slug)), note = doc.steps.find(s => s.id === step && s.kind === "note");
    if (!note) throw failure("NOT_FOUND", "That note is not on this Task any more.", 404);
    if (!words) throw failure("EMPTY", "A note needs some words. Remove it instead.");
    this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => {
      const s = steps.find(x => x.id === step);
      const kept = String(s.body).split("\n").filter(line => /^>\s*Refers to \[/.test(line) || F.isLinkOnly(line));
      s.body = [F.safeWords(words), ...kept].filter(Boolean).join("\n\n");
    }));
    this.markSeen(project, slug);
    this.sync(project);
  }
  // Ticking a Markdown checkbox inside a Line item persists [x] / [ ] in place without rewriting other steps.
  toggleTask(project, slug, { step, index, checked, expected } = {}) {
    const stepId = String(step || "");
    if (!stepId || !Number.isInteger(index) || index < 0 || typeof checked !== "boolean") {
      throw failure("BAD_TASK", "Specify step, a non-negative task index, and checked true or false.");
    }
    const md = this.readDoc(project, slug), doc = F.parseLine(md);
    if (ARCHIVED.has(doc.status)) throw failure("CLOSED", "This Task is archived.", 409);
    const range = F.stepLineRange(md, stepId);
    if (!range || !["ask", "note", "canvas"].includes(range.step.kind)) {
      throw failure("NOT_FOUND", "That item is not on this Task any more.", 404);
    }
    const updated = toggleTaskInRange(md, range.startLine, range.endLine, {
      index,
      checked,
      expected: typeof expected === "string" ? clip(expected, 4000) : "",
      stripAskTags: range.step.kind === "ask",
    });
    if (updated.error === "TASK_CHANGED") throw failure("TASK_CHANGED", "That checkbox changed. Refresh and try again.", 409);
    if (updated.error) throw failure("NOT_FOUND", "That checkbox is not on this item any more.", 404);
    if (updated.changed) {
      this.writeDoc(project, slug, updated.text);
      this.markSeen(project, slug);
      this.sync(project);
    }
    return { ok:true, step:stepId, index, checked };
  }
  // The person's Done, Skip or Undo on a small task in a Work's result (### Tasks for you). It is written on the task's own line,
  // so the next run of the Line reads the choice from the Markdown; a copy of the result in the Line file is kept in step.
  setTask(project, slug, { step, index, state, link, expected } = {}) {
    const stepId = String(step || ""), wanted = String(state || "").toLowerCase();
    if (!stepId || !Number.isInteger(index) || index < 0 || !["open", "done", "skipped"].includes(wanted)) {
      throw failure("BAD_TASK", "Specify a Run, a task index, and open, done or skipped.");
    }
    const doc = F.parseLine(this.readDoc(project, slug)), work = doc.steps.find(s => s.id === stepId && F.AGENT_LIKE(s));
    if (!work) throw failure("NOT_FOUND", "That Run is not on this Task any more.", 404);
    const rel = this.stepDetail(project, slug, work);
    if (!rel || !this.store.exists(project, rel)) throw failure("NOT_FOUND", "That task is not in this Run's result any more.", 404);
    const entry = this.store.readText(project, rel), tasks = F.parseTasks(F.resultOf(F.sectionText(entry.text, "Result")).text);
    const hit = tasks[index], want = String(expected || "").trim();
    if (!hit) throw failure("NOT_FOUND", "That task is not in this Run's result any more.", 404);
    if (want && hit.text !== want) throw failure("TASK_CHANGED", "That task changed. Refresh and try again.", 409);
    const cleanLink = wanted === "done" ? clip(String(link || "").replace(/\s*\n+\s*/g, " ").trim(), 2000) : "";
    const updated = F.setTaskState(entry.text, { index, text:hit.text, state:wanted, link:cleanLink });
    if (updated.changed) this.store.writeText(project, rel, updated.text, { baseHash:entry.hash });
    const lineMd = this.readDoc(project, slug);
    if (F.parseTasks(lineMd).some(task => task.text === hit.text)) {
      const lineUpdate = F.setTaskState(lineMd, { text:hit.text, state:wanted, link:cleanLink });
      if (lineUpdate.changed) this.writeDoc(project, slug, lineUpdate.text);
    }
    this.markSeen(project, slug);
    this.sync(project);
    return { ok:true, step:stepId, index, state:wanted };
  }
  // Active Runs on this Line and the steps they own, so deleting an unrelated idle/stopped Run or Ask is safe while another Run works.
  activeDropState(project, slug, doc) {
    const key = this.key(project, slug);
    const held = this.heldWorks(project, slug);
    const orphans = this.orphansOf(project, slug);
    const liveEntries = [...(this.live.get(key)?.values() || [])];
    const starting = this.startsNow.has(key);
    const activeWorkIds = new Set();
    const activeSessionNames = new Set();
    const activeSessionIds = new Set();
    let unidentified = false;
    for (const run of held) {
      if (run?.stepId) activeWorkIds.add(run.stepId); else unidentified = true;
      if (run?.session) activeSessionNames.add(run.session);
      if (run?.sessionId) activeSessionIds.add(run.sessionId);
    }
    for (const entry of orphans) {
      if (entry?.stepId) activeWorkIds.add(entry.stepId); else unidentified = true;
      if (entry?.sessionId) activeSessionIds.add(entry.sessionId);
    }
    for (const entry of liveEntries) {
      if (entry?.stepId) {
        activeWorkIds.add(entry.stepId);
      } else {
        const matched = doc.steps.find(s => !s.done && AGENT_STEPS.has(s.kind) && (!entry?.agent || s.who === entry.agent));
        if (matched) activeWorkIds.add(matched.id); else unidentified = true;
      }
    }
    // Any open (in-progress or queued) agent Work is not idle.
    for (const s of doc.steps) {
      if (F.AGENT_LIKE(s) && !s.done) activeWorkIds.add(s.id);
    }
    const hasActiveTask = Boolean(doc.status === "working" || held.length || orphans.length || starting || liveEntries.length);
    // If the Task says working (or has an active entry without a stepId) and we cannot tell which Work is active, fail closed.
    if (hasActiveTask && !activeWorkIds.size) unidentified = true;
    const protectedWorkIds = new Set(activeWorkIds);
    const protectedAskIds = new Set();
    const byId = new Map(doc.steps.map(s => [s.id, s]));
    const directPrecedingAsks = step => {
      const at = doc.steps.indexOf(step);
      if (at < 0) return [];
      const own = [];
      for (let i = at - 1; i >= 0 && doc.steps[i].kind === "ask"; i--) own.unshift(doc.steps[i]);
      return own.filter(a => F.isSentAsk(a) && !a.answered);
    };
    const visitWork = (step, seen = new Set()) => {
      if (!step || seen.has(step.id)) return;
      seen.add(step.id);
      protectedWorkIds.add(step.id);
      for (const a of directPrecedingAsks(step)) protectedAskIds.add(a.id);
      if (step.replaces) {
        const source = byId.get(step.replaces);
        if (source && F.AGENT_LIKE(source)) visitWork(source, seen);
      }
    };
    for (const id of activeWorkIds) visitWork(byId.get(id));
    return { hasActiveTask, starting, unidentified, activeWorkIds, protectedWorkIds, protectedAskIds, activeSessionNames, activeSessionIds };
  }
  // Delete on a node of the Line (PE-1144). What it said leaves everything an agent reads on this Line, and the next Work starts a
  // conversation of its own, as the ones so far may hold it. While another Run works, only nodes owned by active/queued Runs are blocked.
  async dropNode(project, slug, { step, seen } = {}) {
    const doc = F.parseLine(this.readDoc(project, slug)), mine = doc.steps.find(s => s.id === String(step || "")), key = this.key(project, slug), archived = ARCHIVED.has(doc.status);
    // A review shown from its Work's record alone has no node in the file.
    const shown = !mine && /^(.+)--review$/.exec(String(step || ""))?.[1];
    if (shown && doc.steps.some(s => s.id === shown) && !this.orchestrator?.reviews?.isReviewing?.(project, slug, shown)) { this.markReview(project, slug, shown, true); this.sync(project); return { ok:true }; }
    if (!mine || (!F.isUnsent(mine) && !canDrop(mine))) throw failure("NOT_FOUND", "That is not on this Task any more.", 404);
    if (!isSeen(doc, mine, seen)) throw changedNode();
    if (F.isUnsent(mine)) { await this.dropUnsent(project, slug, { step:mine.id }); return { ok:true }; }
    const own = ["note", "canvas", "meeting"].includes(mine.kind);
    const active = this.activeDropState(project, slug, doc);
    const blockedByActive = active.hasActiveTask && (
      active.starting
      || active.unidentified
      || active.protectedWorkIds.has(mine.id)
      || active.protectedAskIds.has(mine.id)
      || (mine.kind === "orch-review" && active.protectedWorkIds.has(mine.reviewOf || mine.id.replace(/--review$/, "")))
    );
    if (!own && blockedByActive) throw failure("BUSY", "This Task is still running. Wait for it to finish before deleting this.", 409);
    const reviewed = mine.kind === "orch-review" ? mine.reviewOf || mine.id.replace(/--review$/, "") : F.AGENT_LIKE(mine) ? mine.id : "";
    if (reviewed && this.orchestrator?.reviews?.isReviewing?.(project, slug, reviewed)) throw failure("BUSY", "This is still being reviewed. Stop the review first.", 409);
    const result = this.dropYours(project, slug, { step:mine.id });
    const sessions = this.sessions[key];
    // The next Work never resumes one whose rules are older than today's; a stopped one has no Continue.
    // Keep any actively running sibling's session intact.
    if (sessions) {
      let changed = false;
      for (const [name, session] of Object.entries(sessions)) {
        if (active.hasActiveTask && (active.activeSessionNames.has(name) || (session?.workId && active.protectedWorkIds.has(session.workId)) || (session?.id && active.activeSessionIds.has(session.id)))) continue;
        session.policyVersion = 0; session.dropped = true; changed = true;
      }
      if (changed) this.saveSessions(project.id);
    }
    const now = F.parseLine(this.readDoc(project, slug)), empty = isEmpty(now);
    const stillActive = Boolean(this.heldWorks(project, slug).length || this.orphansOf(project, slug).length || this.startsNow.has(key) || this.live.get(key)?.size || now.status === "working");
    if (archived) { if (!own) this.dropArchived(project, slug); }
    else if (!own && !stillActive && empty) this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { status:NOTES, why:null }));
    else if (!own && !stillActive && !F.FINISHED.has(now.status) && now.status !== "ready" && now.status !== NOTES) {
      if (now.steps.some(F.isUnsent) && !openSteps(now.steps).length && !now.questions.some(q => !q.ticked)) this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { status:"waiting", why:F.NOT_SENT }));
      else await this.settle(project, slug);
    }
    this.markSeen(project, slug);
    this.sync(project);
    return result;
  }
  // A node gone from an archived Line (a merged one is) leaves it archived. What it was before goes by what is left, should it be reopened.
  dropArchived(project, slug) {
    const md = this.readDoc(project, slug), doc = F.parseLine(md), was = doc.front["before archive"];
    this.writeDoc(project, slug, F.setFront(md, { "why before archive":null, ...(was ? { "before archive":isEmpty(doc) ? NOTES : ["done", "ready", NOTES].includes(was) ? was : null } : {}) }));
  }
  // What else said it: quotes of it, its Asks' part in other Works' files, the answers it asked for, the record of what a Work was sent.
  // Returns what Restore needs.
  unmention(project, slug, doc, mine) {
    const work = F.AGENT_LIKE(mine) && !mine.off, kept = this.unname(project, slug, doc, mine);
    const answered = new Set(work ? F.asksFor(doc.steps, { ...mine, replaces:"" }).map(s => s.id) : []);
    const parsed = new Map(doc.steps.map(s => [s.id, s]));
    kept.edits = [];
    this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => {
      for (const s of steps) {
        if (s.id === mine.id) continue;
        const before = String(s.body || "");
        let lines = before.split("\n");
        if (parsed.get(s.id)?.refers.length) lines = lines.filter(line => { const ref = F.refersIn(line)[0]; return !ref || F.referTarget(doc, ref)?.id !== mine.id; });
        if (F.AGENT_LIKE(mine)) lines = lines.filter(line => line !== `<!-- penecho-replaces: ${mine.id} -->`);
        if (answered.has(s.id)) lines.push("", F.ANSWERED_MARK);
        if (lines.length === before.split("\n").length) continue;
        const after = lines.join("\n").trim();
        s.body = after; kept.edits.push({ before, after });
      }
    }));
    if (F.AGENT_LIKE(mine)) {
      const questions = this.lineQuestionsState(project, slug, doc).byStep.get(mine.id) || [], gone = new Set(questions.filter(q => q.source === "line").map(q => q.rawId));
      let md = this.readDoc(project, slug);
      if (gone.size) {
        kept.questions = F.sectionText(md, F.QUESTIONS);
        const left = F.parseLine(md).questions.filter(q => !gone.has(q.id));
        md = F.setAbove(md, F.QUESTIONS, left.length ? F.renderQuestions(left) : null);
      }
      const detail = this.stepDetail(project, slug, mine), words = `${mine.body}\n${detail && this.store.exists(project, detail) ? this.store.readText(project, detail).text : ""}`;
      const isGone = d => words.includes(d.text), decided = doc.decided.filter(isGone);
      if (decided.length) {
        kept.decided = decided;
        const left = doc.decided.filter(d => !isGone(d));
        md = F.setAbove(md, F.DECIDED, left.length ? left.map(d => `- ${d.text} **${d.answer}**`).join("\n") : null);
      }
      // What the line says it waits for or stopped on may be this Work's words.
      if (doc.front.why && doc.front.why !== F.NOT_SENT && (words.includes(doc.front.why) || questions.some(q => q.text === doc.front.why))) md = F.setFront(md, { why:null });
      if (work && mine.kind === "work") md = F.setFront(md, { "last work":Math.max(mine.num, Number(doc.front["last work"]) || 0) });
      if (md !== this.readDoc(project, slug)) this.writeDoc(project, slug, md);
      // A Work not finished that was to carry this one on starts by itself.
      for (const s of doc.steps) {
        const rel = F.AGENT_LIKE(s) && s.id !== mine.id ? F.detailPath(slug, s.id) : "";
        if (!rel || !this.store.exists(project, rel)) continue;
        const text = this.store.readText(project, rel).text, front = F.splitFront(text).front;
        const patch = Object.fromEntries(["continued from work", "task continued from"].filter(name => front[name] === mine.id).map(name => [name, null]));
        if (Object.keys(patch).length) this.store.writeText(project, rel, F.setFront(text, patch));
      }
    }
    if (mine.kind === "ask") {
      kept.asked = [];
      for (const s of doc.steps) {
        if (!F.AGENT_LIKE(s)) continue;
        const rel = F.detailPath(slug, s.id);
        if (!this.store.exists(project, rel)) continue;
        const text = this.store.readText(project, rel).text, next = F.removeAsked(text, mine);
        if (next !== text) { this.store.writeText(project, rel, next); kept.asked.push(s.id); }
      }
    }
    const start = String(mine.text || mine.out || "").trim().slice(0, 80), source = F.AGENT_LIKE(mine) ? F.detailPath(slug, mine.id) : "";
    this.unsay(project, slug, (field, text, attempt) => (start && text.includes(start)) || (field === "history" && source && attempt.sources?.some(s => s.path === source)), mine.id);
    return kept;
  }
  // The record of what each Work was sent, word for word, which only a person checking a run reads, without the parts that say what is deleted.
  unsay(project, slug, says, skip = "") {
    let names = []; try { names = fs.readdirSync(this.store.resolve(project, L.worksDir(slug))).filter(n => n.endsWith(".context.json")); } catch { /* No Works yet. */ }
    for (const name of names) {
      const rel = `${L.worksDir(slug)}/${name}`;
      if (skip && rel === TaskContext.manifestFile(slug, skip)) continue;
      try {
        const record = JSON.parse(this.store.readText(project, rel).text);
        let changed = false;
        for (const attempt of record.attempts || []) for (const field of ["history", "currentAsk"]) {
          if (!attempt[field] || !says(field, attempt[field], attempt)) continue;
          attempt[field] = ""; changed = true;
        }
        if (changed) this.store.writeText(project, rel, JSON.stringify(record));
      } catch { /* An unreadable record says nothing. */ }
    }
  }
  // A Line nobody named is called by the first words of its first Ask or note, and so are its Works' files, whatever it is called since. Deleted, they
  // are called by what is left. Returns what Restore needs.
  unname(project, slug, doc, mine) {
    const kept = {}, was = String(doc.title || "").trim(), yours = doc.front["title by"] === "you", names = new Set(F.namesOf(mine).filter(name => !yours || name !== was));
    if (!names.size) return kept;
    const title = names.has(was) ? F.nameLeft(doc.steps.filter(s => s.id !== mine.id)) : was;
    names.delete(title);
    if (names.has(was)) {
      kept.title = { was, by:doc.front["title by"] || null, now:title };
      this.writeDoc(project, slug, F.setFront(F.setTitle(this.readDoc(project, slug), title), { "title by":null }));
    }
    let files = []; try { files = fs.readdirSync(this.store.resolve(project, L.worksDir(slug))).filter(n => n.endsWith(".md")); } catch { /* No Works yet. */ }
    for (const name of files) {
      const rel = `${L.worksDir(slug)}/${name}`;
      let text = ""; try { text = this.store.readText(project, rel).text; } catch { continue; /* Too large to open as text. */ }
      const head = /^# .+$/m.exec(text)?.[0] || "", said = [...names].find(n => head.endsWith(`: ${n}`));
      if (!said) continue;
      const now = `${head.slice(0, -said.length)}${title}`;
      this.store.writeText(project, rel, F.setTitle(text, now.slice(2)));
      (kept.heads ||= []).push({ rel, was:head, now });
    }
    this.unsay(project, slug, (field, text) => field === "history" && text.split("\n").some(line => names.has(line.trim())));
    return kept;
  }
  // A review has its Work's record behind it, which keeps the rating for the statistics. Deleted, it is not put back on the Line from there.
  markReview(project, slug, workId, deleted) {
    const md = this.readDoc(project, slug), ids = new Set(String(F.splitFront(md).front["reviews deleted"] || "").split(/[\s,]+/).filter(Boolean));
    if (deleted) ids.add(workId); else ids.delete(workId);
    this.writeDoc(project, slug, F.setFront(md, { "reviews deleted":[...ids].join(", ") || null }));
  }
  // A note or drawing you remove is kept in the docs folder's .trash, so Undo, or the line's menu later, brings it back where it was. Its picture never leaves the line's files.
  // So is a greyed-out Work (stopped, discarded or carried on), with its detail file, so a later Work can take its number without finding the old one.
  dropYours(project, slug, { step } = {}) {
    const doc = F.parseLine(this.readDoc(project, slug)), at = doc.steps.findIndex(s => s.id === step && canDrop(s)), mine = doc.steps[at];
    if (!mine) throw failure("NOT_FOUND", "That is not on this Task any more.", 404);
    const removed = randomBytes(6).toString("hex"), file = this.store.resolve(project, `${REMOVED}/${slug}--${removed}.json`, { forWrite:true });
    fs.mkdirSync(path.dirname(file), { recursive:true });
    const work = F.AGENT_LIKE(mine), textOf = rel => (this.store.exists(project, rel) ? this.store.readText(project, rel).text : null);
    // Its review goes with it.
    const review = work ? doc.steps.find(s => s.kind === "orch-review" && s.reviewOf === mine.id) : null;
    const detail = work || mine.kind === "orch-review" ? textOf(F.detailPath(slug, mine.id)) : null, context = work ? textOf(TaskContext.manifestFile(slug, mine.id)) : null;
    const before = doc.steps[at - 1];
    // Internal workflow-generated Ask immediately preceding this Work belongs exclusively to it.
    const wfAsk = work && before?.kind === "ask" && before.workflow
      && !doc.steps.some(s => F.AGENT_LIKE(s) && s.id !== mine.id && F.workflowOf(doc.steps, s)?.ask === before.id)
      ? before : null;
    const anchor = wfAsk ? doc.steps[at - 2] : before;
    const wfCleanup = work ? WorkflowRun.captureOrphanedWorkflow(this, project, slug, doc, mine) : null;
    const rec = { v:1, slug, at:wfAsk ? at - 1 : at, after:anchor?.id || null, ...(anchor && F.isYours(anchor) ? { afterKey:wordsKey(anchor) } : {}), removedAt:new Date().toISOString(), status:doc.status, why:doc.front.why || "", step:mine, ...(wfAsk ? { workflowAsk:wfAsk } : {}), ...(wfCleanup ? { workflow:wfCleanup } : {}), ...(detail === null ? {} : { detail }), ...(context === null ? {} : { context }), ...(review ? { review:{ step:review, detail:textOf(F.detailPath(slug, review.id)) } } : {}) };
    // Saved before anything changes, so nothing is ever lost half way.
    fs.writeFileSync(file, JSON.stringify(rec, null, 2));
    const kept = this.unmention(project, slug, doc, mine);
    fs.writeFileSync(file, JSON.stringify({ ...rec, ...kept }, null, 2));
    this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => {
      for (const id of [step, review?.id, wfAsk?.id]) { const i = id ? steps.findIndex(x => x.id === id) : -1; if (i >= 0) steps.splice(i, 1); }
    }));
    if (wfCleanup) WorkflowRun.clearOrphanedWorkflow(this, project, slug, wfCleanup);
    if (mine.kind === "orch-review") this.markReview(project, slug, mine.reviewOf || mine.id.replace(/--review$/, ""), true);
    for (const rel of [detail === null ? "" : F.detailPath(slug, mine.id), context === null ? "" : TaskContext.manifestFile(slug, mine.id), rec.review?.detail ? F.detailPath(slug, review.id) : ""].filter(Boolean)) {
      this.changed(project, [this.store.place(project, rel)]);
      fs.rmSync(this.store.resolve(project, rel, { forWrite:true }), { force:true });
    }
    if (detail !== null || work) this.activity.retag(project, slug, mine.id, `removed-${removed}`);
    if (review) this.activity.retag(project, slug, review.id, `removed-${removed}--review`);
    this.markSeen(project, slug);
    this.sync(project);
    return { ok:true, removed };
  }
  restoreYours(project, slug, { removed } = {}) {
    const id = String(removed || "");
    if (!/^[a-f0-9]{12}$/.test(id)) throw failure("NOT_FOUND", "That is not in the trash any more.", 404);
    let file = "", rec = null;
    try { file = this.store.resolve(project, `${REMOVED}/${slug}--${id}.json`); rec = JSON.parse(fs.readFileSync(file, "utf8")); } catch { throw failure("NOT_FOUND", "That is not in the trash any more.", 404); }
    if (rec?.slug !== slug || !rec.step || !canDrop(rec.step)) throw failure("NOT_FOUND", "That is not in the trash any more.", 404);
    const work = F.AGENT_LIKE(rec.step), was = rec.step.id, steps = F.parseLine(this.readDoc(project, slug)).steps;
    // A later Work took its number while it was gone, so it comes back with the next free one.
    if (work && steps.some(s => s.kind === rec.step.kind && s.num === rec.step.num)) {
      rec.step.num = Math.max(0, ...steps.filter(s => s.kind === rec.step.kind).map(s => s.num)) + 1;
      rec.step.id = F.slugify(`${rec.step.label.replace(/\s+\d+$/, "")} ${rec.step.num}`, rec.step.kind);
      rec.step.body = String(rec.step.body || "").split(`(${slug}/${was}.md)`).join(`(${slug}/${rec.step.id}.md)`);
    }
    this.writeDoc(project, slug, F.updateSteps(this.readDoc(project, slug), steps => {
      // Its place is after the same node as before, which may have another id by now.
      let behind = rec.after ? steps.findIndex(x => x.id === rec.after && (!rec.afterKey || wordsKey(x) === rec.afterKey)) : -1;
      if (behind < 0 && rec.afterKey) behind = steps.findIndex(x => wordsKey(x) === rec.afterKey);
      for (const edit of rec.edits || []) {
        const at = s => String(s.body || "").trim(), s = steps.find(x => at(x) === edit.after) || (edit.after && steps.find(x => at(x).startsWith(`${edit.after}\n`)));
        if (s) s.body = `${edit.before}${at(s).slice(edit.after.length)}`;
      }
      const review = rec.review?.step;
      if (review) { review.reviewOf = rec.step.id; review.body = String(review.body || "").split(`penecho-review-of: ${was} `).join(`penecho-review-of: ${rec.step.id} `).split(`(${slug}/${was}--review.md)`).join(`(${slug}/${rec.step.id}--review.md)`); }
      steps.splice(behind >= 0 ? behind + 1 : rec.after ? Math.min(rec.at, steps.length) : 0, 0, ...(rec.workflowAsk ? [rec.workflowAsk] : []), rec.step, ...(review ? [review] : []));
    }));
    const put = (rel, text) => { if (typeof text === "string" && !this.store.exists(project, rel)) this.store.writeText(project, rel, text); };
    let md = this.readDoc(project, slug);
    if (rec.questions && F.sectionText(md, F.QUESTIONS) == null) md = F.setAbove(md, F.QUESTIONS, rec.questions);
    if (rec.decided?.length) md = F.setAbove(md, F.DECIDED, [...F.parseLine(md).decided, ...rec.decided].map(d => `- ${d.text} **${d.answer}**`).join("\n"));
    // Deleting the last of its Asks and Works left a Line of notes.
    if (rec.status && rec.status !== NOTES && F.parseLine(md).status === NOTES && (rec.step.kind === "ask" || work)) md = F.setFront(md, { status:rec.status, why:rec.why || null });
    // Unless someone has named it since.
    const named = F.parseLine(md);
    if (rec.title && named.title === rec.title.now && !named.front["title by"]) md = F.setFront(F.setTitle(md, rec.title.was), { "title by":rec.title.by });
    if (md !== this.readDoc(project, slug)) this.writeDoc(project, slug, md);
    for (const head of rec.heads || []) {
      const text = this.store.exists(project, head.rel) ? this.store.readText(project, head.rel).text : "";
      if (/^# .+$/m.exec(text)?.[0] === head.now) this.store.writeText(project, head.rel, F.setTitle(text, head.was.slice(2)));
    }
    for (const id of rec.asked || []) {
      const rel = F.detailPath(slug, id);
      if (this.store.exists(project, rel)) this.store.writeText(project, rel, F.addAsked(this.store.readText(project, rel).text, rec.step));
    }
    if (rec.step.kind === "orch-review") {
      put(F.detailPath(slug, rec.step.id), rec.detail);
      this.markReview(project, slug, rec.step.reviewOf || rec.step.id.replace(/--review$/, ""), false);
      this.activity.retag(project, slug, `removed-${id}`, rec.step.id);
    }
    if (rec.review) { put(F.detailPath(slug, `${rec.step.id}--review`), rec.review.detail); this.activity.retag(project, slug, `removed-${id}--review`, `${rec.step.id}--review`); }
    if (work) put(TaskContext.manifestFile(slug, rec.step.id), rec.context);
    if (work) {
      if (typeof rec.detail === "string" && !this.store.exists(project, F.detailPath(slug, rec.step.id))) this.store.writeText(project, F.detailPath(slug, rec.step.id), rec.detail);
      this.activity.retag(project, slug, `removed-${id}`, rec.step.id);
    }
    if (rec.workflow) WorkflowRun.restoreOrphanedWorkflow(this, project, slug, rec.workflow);
    fs.rmSync(file, { force:true });
    this.markSeen(project, slug);
    this.sync(project);
    return { ok:true };
  }
  // Everything deleted in the last week: lines, and notes or drawings taken off a line.
  deletedOf(project, removed, titles) {
    this.store.purgeDeleted(project, Date.now() - KEEP_DELETED_MS);
    const lines = Object.values(this.store.deleted).filter(r => r.projectId === project.id && r.phase === "completed").map(r => {
      let title = r.slug;
      try { title = (fs.readFileSync(this.store.resolve(project, r.bundle ? `${r.trash}/${L.linePath(r.slug)}` : r.trash, { forWrite:true }), "utf8").match(/^# (.+)$/m) || [])[1] || r.slug; } catch { /* Its title is its file name. */ }
      return { slug:r.slug, title:clip(title, 160), deletedAt:r.deletedAt || 0, goneAt:(r.deletedAt || 0) + KEEP_DELETED_MS };
    }).sort((a, b) => b.deletedAt - a.deletedAt);
    // A drawing that left its line because its Canvas was deleted comes back with that Canvas, not by itself.
    const canvases = this.deletedCanvases(project), held = new Set(canvases.flatMap(c => c.steps));
    const nodes = [...removed.entries()].flatMap(([slug, list]) => list.filter(n => !held.has(`${slug}:${n.removed}`)).map(n => ({ ...n, slug, line:titles.get(slug) || "", lineGone:!titles.has(slug), goneAt:Date.parse(n.removedAt || "") + KEEP_DELETED_MS }))).sort((a, b) => b.removedAt.localeCompare(a.removedAt));
    return { lines, nodes, canvases:canvases.map(({ steps, ...canvas }) => canvas), files:this.deletedFiles(project), days:KEEP_DELETED_MS / 86400000 };
  }
  restoreLine(project, { slug } = {}) {
    const result = this.store.restoreTopic(project, String(slug || ""));
    this.sync(project);
    return result;
  }
  // What was removed from each line and can come back, newest first.
  removedByLine(project) {
    const by = new Map();
    let dir = "";
    try { dir = this.store.resolve(project, REMOVED); } catch { return by; }
    let names = [];
    try { names = fs.readdirSync(dir).filter(n => n.endsWith(".json")); } catch { return by; }
    const memo = (this.removedMemo ||= new Map()), now = Date.now();
    for (const name of names) {
      try {
        const m = /^(.+)--([a-f0-9]{12})\.json$/.exec(name);
        if (!m) continue;
        const full = path.join(dir, name), stat = fs.statSync(full, { throwIfNoEntry:false });
        if (!stat?.isFile()) { memo.delete(full); continue; }
        const ver = fileVersion(stat);
        let parsed = memo.get(full);
        if (!parsed || parsed.ver !== ver) {
          const rec = JSON.parse(fs.readFileSync(full, "utf8"));
          const words = rec.slug === m[1] ? F.stepWords(rec.step) || "" : "";
          const entry = rec.slug === m[1] ? { removed:m[2], kind:rec.step.kind, words:clip(words.replace(/\s+/g, " "), 80), removedAt:rec.removedAt || "", at:Date.parse(rec.removedAt || "") } : null;
          const after = fs.statSync(full, { throwIfNoEntry:false });
          if (after?.isFile() && fileVersion(after) === ver) {
            if (memo.size >= 2000) memo.clear();
            memo.set(full, { ver, entry });
          } else memo.delete(full);
          parsed = { ver, entry };
        }
        if (!parsed.entry) continue;
        if (parsed.entry.at < now - KEEP_DELETED_MS) { fs.rmSync(full, { force:true }); memo.delete(full); continue; }
        const { removed, kind, words, removedAt } = parsed.entry;
        (by.get(m[1]) || by.set(m[1], []).get(m[1])).push({ removed, kind, words, removedAt });
      } catch { /* A file someone changed by hand is left alone. */ }
    }
    for (const list of by.values()) list.sort((a, b) => b.removedAt.localeCompare(a.removedAt));
    return by;
  }
};
