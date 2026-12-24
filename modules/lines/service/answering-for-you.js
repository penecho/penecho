"use strict";
// The Personal agent, which answers for the person. Paused while legacy-flags.js says so.
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const F = require("../../projects/format.js");
const LINE_STATUS = require("../../../packages/shared/line-status.js");
const { failure, clip } = require("../../projects/store.js");
const { parseLine, parseDialect } = require("../../agents/activity.js");
const Workflows = require("../../workflows/workflows.js");
const WorkflowRun = require("../../workflows/workflow-run.js");
const Autopilot = require("../../workflows/autopilot.js");
const { AGENT_STEPS, ARCHIVED, beforeOpenMerge, challengesOf, openSteps, wantsWork } = require("./steps.js");
const { PERSONAL_ASK, PERSONAL_LOST, PERSONAL_SENT, PERSONAL_WAIT_MS, Personal } = require("./names.js");

module.exports = class PersonalAgent {
  // ---------- The Personal agent (personal.js) ----------
  // The person answered a running Work's question: kept, so the same question with the same options gets the same answer.
  personalRemember(project, slug, stepId, questions, answers, single) {
    if (!this.personal) return;
    let where = slug;
    try { const doc = this.parsedDoc(project, slug); where = `${doc.title || slug}${doc.steps.find(s => s.id === stepId) ? ` · ${doc.steps.find(s => s.id === stepId).label}` : ""}`; } catch { /* The slug will do. */ }
    for (const q of questions) {
      if (q.isSecret || q.multiSelect) continue;
      const raw = answers && typeof answers === "object" ? (answers[q.id] ?? answers[q.key] ?? answers[q.text]) : questions.length === 1 ? single : undefined;
      const value = Array.isArray(raw) ? (raw.length === 1 ? String(raw[0]) : "") : String(raw ?? "");
      if (value) this.personal.remember(q.text, (q.options || []).map(String), value, where);
    }
  }
  // A Line sent with it turned off, or switched off on the Line ("Ignore my usual style").
  personalOff(doc) { return /^(?:off|no|false)$/i.test(String(doc?.front?.personal || "")); }
  // Asleep until the person sets it up or writes a rule: nothing changes for anyone who never asked for it.
  personalOn() { return Boolean(this.personal && (this.personal.isSetUp() || this.personal.hasRules())); }
  // The person's preferences for a new conversation, told once per conversation: the hash goes with the Skills' hashes (skillsSent).
  // The Workflows list (workflows.js): offered on a person's Ask when Workflows is on and no run is active.
  workflowSays(project, doc, answers, known, sent, { slug = "", onCanvas = false, scheduled = false, challengerRun = false, stepKind = "", workflowStep = null, workflowPick = "", handovers = null, pickedBy = "the person", isCoordinator = false } = {}) {
    if (!this.workflows || scheduled || challengerRun || stepKind === "orch-review" || workflowStep) return { text:"", sent:null };
    if (Array.isArray(answers) && answers.some(a => a.challenge)) return { text:"", sent:null };
    if (!WorkflowRun.isEnabledForLine(this, doc)) return { text:"", sent:null };
    if (doc.front["orchestrated by"] || doc.front["orchestrated by slug"]) return { text:"", sent:null };
    const explicitPick = String(workflowPick || "").trim().toLowerCase();
    const askPick = String([...(Array.isArray(answers) ? answers : [])].reverse().find(a => a.workflowPick)?.workflowPick || "").trim().toLowerCase();
    const hasCanvasAsk = Boolean(onCanvas || (Array.isArray(answers) && answers.some(a => a.canvas?.path)));
    if (hasCanvasAsk && !(explicitPick && explicitPick !== "none") && !(askPick && askPick !== "none")) return { text:"", sent:null };
    if (explicitPick === "none") return { text:"", sent:null };
    const inlinePicked = (rec, byWho) => {
      const step1 = rec.workflow.steps?.[0];
      const step1Skills = step1 ? this.workflows.resolveStepHelpers(rec, step1).skills : [];
      return Workflows.listSays({
        picked:rec.workflow,
        docsPath:project.docsPath,
        by:byWho,
        step1Skills,
        market:rec.source === "market",
        isCoordinator,
      });
    };
    if (explicitPick) {
      try { this.workflows.syncActiveForProject(project.docsPath, explicitPick); } catch { /* Best effort. */ }
      const pickedRec = this.workflows.get(explicitPick);
      if (pickedRec && pickedRec.valid && pickedRec.workflow) {
        const built = inlinePicked(pickedRec, pickedBy);
        return { text:built.text, sent:null };
      }
      if (hasCanvasAsk) return { text:"", sent:null };
    }
    const existing = WorkflowRun.stateOf(doc, { service:this, project, slug });
    if (existing && (existing.state === "running" || existing.state === "waiting" || existing.state === "paused")) return { text:"", sent:null };
    // Rebuild <docs>/.penecho/workflows/<id>.md before the Work that needs it (brief-common.md #1).
    try { this.workflows.syncActiveForProject(project.docsPath); } catch { /* Best effort. */ }
    const pickedId = askPick;
    if (pickedId === "none") return { text:"", sent:null };
    if (pickedId) {
      try { this.workflows.syncActiveForProject(project.docsPath, pickedId); } catch { /* Best effort. */ }
    }
    const pickedRec = pickedId ? this.workflows.get(pickedId) : null;
    if (pickedRec && pickedRec.valid && pickedRec.workflow) {
      const built = inlinePicked(pickedRec, "the person");
      return { text:built.text, sent:null, picked:pickedRec.id };
    }
    if (hasCanvasAsk) return { text:"", sent:null };
    const views = this.workflows.views();
    const preview = Workflows.listSays({ workflows:views, docsPath:project.docsPath, handovers });
    if (!preview.text) return { text:"", sent:null };
    const before = sent || (known?.skillsSent && typeof known.skillsSent === "object" ? known.skillsSent : null) || {};
    const alreadySent = Boolean(known && before.workflows && before.workflows === preview.hash);
    const built = alreadySent
      ? Workflows.listSays({ workflows:views, docsPath:project.docsPath, alreadySent:true, handovers })
      : preview;
    return { text:built.text, sent:{ ...before, workflows:built.hash }, listed:true };
  }
  personalSays(project, doc, known, sent, { ask = "", kind = "" } = {}) {
    if (!this.personalOn() || this.personalOff(doc)) return null;
    const block = this.personal.promptBlock(project.id, { ask, kind });
    if (!block.text) return null;
    const assumeSentence = "When you would ask the person something these preferences answer, answer it yourself that way and list it under Assumed.";
    const text = block.text.includes("</your-preferences>")
      ? block.text.replace("</your-preferences>", `${assumeSentence}\n</your-preferences>`)
      : `${block.text}\n${assumeSentence}`;
    const hash = createHash("sha256").update(text).digest("hex").slice(0, 16);
    const before = sent || (known?.skillsSent && typeof known.skillsSent === "object" ? known.skillsSent : null) || {};
    if (before[PERSONAL_SENT] === hash) return { text:"", sent:null };
    return { text, sent:{ ...before, [PERSONAL_SENT]:hash } };
  }
  // The agent the Personal agent answers with: the one the person chose, else the quickest that can answer here (lowest effort, the
  // default first among equals). Its questions are short, and the person may be waiting.
  personalAgentId() {
    const own = this.personal?.agent() || "";
    if (own) return own;
    const all = this.presets?.list?.() || { presets:[] }, rank = e => ({ none:0, minimal:1, low:2, medium:3, "":3.5, high:4, xhigh:5, max:6 }[String(e || "").toLowerCase()] ?? 3.5);
    const fit = all.presets.filter(p => p.available && p.answers && p.showInPicker !== false);
    fit.sort((a, b) => rank(a.effort) - rank(b.effort) || Number(b.id === all.default) - Number(a.id === all.default));
    return fit[0]?.id || "";
  }
  // One read-only model call with that agent, as the Ask tab makes one.
  async personalModel(prompt, { signal, waitMs = PERSONAL_WAIT_MS } = {}) {
    return this.answerWith(this.personalAgentId(), prompt, { signal, waitMs, only:false, none:"None of your agents here can answer for your Personal agent." });
  }
  // One read-only model call with the saved agent `id` (`only`: no other stands in for it), for whatever PenEcho needs read in a line.
  async answerWith(id, prompt, { signal, waitMs = PERSONAL_WAIT_MS, only = true, none = "That agent cannot answer here." } = {}) {
    const Ask = require("../../agents/ask.js");
    const chosen = this.presets && Ask.answeringPreset(this.presets, id);
    if (!chosen || (only && chosen.id !== id)) throw failure("NO_AGENT", none, 409);
    const command = this.agents.answerer(chosen.agent, chosen.auto ? {} : { model:chosen.model || "", effort:chosen.effort || "" });
    if (!command) throw failure("NO_AGENT", `${chosen.name} cannot run on this computer.`, 409);
    const cwd = path.join(os.tmpdir(), "penecho-personal");
    fs.mkdirSync(cwd, { recursive:true });
    const state = {};
    const onLine = (command.json || command.dialect) && this.conversations?.ignoreSession
      ? l => { for (const change of command.dialect ? parseDialect(command.dialect, l, state) : parseLine(l)) if (change.session) this.conversations.ignoreSession(chosen.agent, change.session); }
      : undefined;
    return Ask.runAgent(command, prompt, { cwd, env:this.agents.env, signal, waitMs, ...(onLine ? { onLine } : {}) });
  }
  // Whether the Personal agent answers these questions for the person: the fence first, then their own past answers, then one model
  // call whose reply plain code checks (personal.js). { auto, items, why }: auto only when every question passed.
  async personalDecide(project, slug, doc, workId, questions, { requestType = "question", isSecret = false } = {}) {
    const P = this.personal;
    if (!this.personalOn() || this.personalOff(doc)) return { auto:false, why:"" };
    const onLine = P.load().answers.filter(a => a.project === project.id && a.slug === slug);
    const answeredInWork = onLine.filter(a => a.work === workId).map(a => Personal.questionKey(a.question, a.options));
    const why = P.fence(questions, { requestType, isSecret, answeredInWork, answeredInLine:onLine.map(a => Personal.questionKey(a.question, a.options)) });
    if (why) { P.noteAsked(); return { auto:false, why }; }
    const level = P.level(), reused = questions.map(q => P.recall(q.text, q.options));
    const sameAs = m => `You answered this the same way${m.where ? ` on ${m.where}` : ""}.`;
    let items;
    if (reused.every(Boolean)) {
      items = questions.map((q, i) => ({ id:q.id, answer:reused[i].answer, ruleIds:[], confidence:1, risk:"low", why:sameAs(reused[i]), valid:true, ok:level !== "suggest", reused:true }));
    } else {
      const rules = P.rulesFor(project.id);
      if (!rules.length) { P.noteAsked(); return { auto:false, why:"No rule decides it" }; }
      const request = doc.steps.filter(s => s.kind === "ask" && F.isSentAsk(s) && !s.challenge).map(s => s.text).filter(Boolean).slice(-3).join("\n\n");
      let text;
      try { text = await this.personalModel(Personal.answerPrompt({ request, title:doc.title || slug, rules, decided:doc.decided || [], always:P.always(), questions })); }
      catch { P.noteAsked(); return { auto:false, why:"Your Personal agent could not answer" }; }
      items = Personal.checkAnswers(text, questions, rules, level)
        .map((it, i) => reused[i] ? { ...it, answer:reused[i].answer, valid:true, ok:level !== "suggest", reused:true, why:sameAs(reused[i]) } : it);
    }
    const auto = level !== "suggest" && items.every(it => it.ok);
    if (!auto) {
      items.forEach((it, i) => { if (it.valid) P.suggest({ project:project.id, slug, work:workId, question:questions[i].text, options:questions[i].options, answer:it.answer, why:it.why, ruleIds:it.ruleIds }); });
      P.noteAsked();
    }
    return { auto, items };
  }
  personalRecord(project, slug, doc, workId, questions, items, via) {
    const work = doc.steps.find(s => s.id === workId);
    return questions.map((q, i) => this.personal.recordAnswer({ project:project.id, slug, title:doc.title || slug, work:workId || "", workLabel:work?.label || "", via, question:q.text, options:q.options, answer:items[i].answer, why:items[i].why, ruleIds:items[i].ruleIds || [], confidence:items[i].confidence, reused:Boolean(items[i].reused) }));
  }
  // Whether a Line is currently an active sub-Line owned by its parent Orchestrator (latest non-unsent Ask is not the person's own).
  isOrchOwnedSubLine(project, slug, doc = null) {
    try {
      const d = doc || F.parseLine(this.readDoc(project, slug));
      if (!d?.front || ARCHIVED.has(d.status)) return false;
      if (!d.front["orchestrated by"] && !d.front["orchestrated by slug"]) return false;
      const steps = Array.isArray(d.steps) ? d.steps : [];
      const firstAsk = steps.find(s => s.kind === "ask" && !F.isUnsent(s) && !s.finishedAsk);
      const gave = this.orchestrator?.assignedByLine?.(project)?.get(slug);
      const byOrchSet = new Set();
      if (firstAsk) byOrchSet.add(firstAsk);
      if (gave?.size) {
        steps.forEach((s, i) => {
          if (s.kind !== "ask" || byOrchSet.has(s) || F.isUnsent(s)) return;
          const next = steps.slice(i + 1).find(x => x.kind === "ask" || F.AGENT_LIKE(x));
          if (next && next.kind !== "ask" && gave.has(next.id)) byOrchSet.add(s);
        });
      }
      const lastAsk = [...steps].reverse().find(s => s.kind === "ask" && !F.isUnsent(s) && !s.finishedAsk && !s.challenge && !/^Answered for you by your Personal agent\b/.test(String(s.text || "")));
      if (!lastAsk) return false;
      return !LINE_STATUS.ownAsk({ kind:"ask", unsent:false, finishedAsk:false, challenge:lastAsk.challenge, byOrch:byOrchSet.has(lastAsk), via:lastAsk.via, text:lastAsk.text });
    } catch { return false; }
  }
  // A running Work asked something (Codex requestUserInput, Claude AskUserQuestion, Pi): the card shows at once, and the Personal agent
  // looks at it meanwhile. The person answering first wins: the request is gone by then and nothing is sent.
  personalTakes(req) {
    return Boolean(this.personalOn() && req.requestType !== "approval" && !req.isSecret && Array.isArray(req.questions) && req.questions.length);
  }
  personalLive(project, slug, run, req) {
    // Sub-Line questions always go to the parent Orchestrator (never directly to the person or Personal agent on the sub-Line, PE-1829).
    if (this.isOrchOwnedSubLine(project, slug)) {
      setTimeout(() => this.subLineAsked(project, slug), 1500).unref?.();
      return;
    }
    if (!this.personalTakes(req)) return;
    const busy = `${this.key(project, slug)}:live:${req.id}`;
    if (this.personalBusy.has(busy)) return;
    this.personalBusy.add(busy);
    (async () => {
      const doc = F.parseLine(this.readDoc(project, slug));
      const questions = req.questions.map(q => ({ id:q.id, text:q.text, header:q.header || "", options:(q.options || []).map(String), multiSelect:Boolean(q.multiSelect), isSecret:Boolean(q.isSecret) }));
      const decision = await this.personalDecide(project, slug, doc, run.stepId, questions, { requestType:req.requestType, isSecret:req.isSecret });
      if (!decision.auto || !run.pendingRequests?.has(String(req.id))) { if (decision.items) this.sync(project); if (run.pendingRequests?.has(String(req.id))) { this.subLineAsked(project, slug); this.botAsked(project, slug, run, req); } return; }
      const answers = Object.fromEntries(questions.map((q, i) => [q.id, decision.items[i].answer]));
      try { await this.answer(project, slug, questions[0].text, decision.items[0].answer, { requestId:String(req.id), stepId:run.stepId, answers, via:"personal" }); }
      catch (error) { if (PERSONAL_LOST.has(error?.code)) return; throw error; }
      this.personalRecord(project, slug, doc, run.stepId, questions, decision.items, "live");
      this.sync(project);
    })().catch(() => {}).finally(() => this.personalBusy.delete(busy));
  }
  // A Line waits on its Works' questions: the Personal agent may answer one Work's questions together, and the Line goes on. Tried once
  // per set of questions; the person answering first wins (their answer changes the questions, so this one is stale).
  personalEnd(project, slug) {
    // Sub-Line questions always go to the parent Orchestrator (PE-1779, PE-1829).
    if (this.isOrchOwnedSubLine(project, slug)) { this.subLineAsked(project, slug); return; }
    // No Personal agent (paused, or not set up): nothing answers here, but a sub-Line's parent is still woken, as when it tried and did not answer.
    if (!this.personalOn()) { this.subLineAsked(project, slug); return; }
    const key = this.key(project, slug), busy = `${key}:end`;
    if (this.personalBusy.has(busy)) return;
    this.personalBusy.add(busy);
    let answered = false;
    // The Work that asked is still being saved: answering now would find it busy. Wait for it, a minute at most.
    const quiet = async () => { for (let i = 0; i < 600 && this.heldWorks(project, slug).length; i++) await new Promise(r => setTimeout(r, 100)); return !this.heldWorks(project, slug).length; };
    (async () => {
      if (!await quiet()) return;
      const doc = F.parseLine(this.readDoc(project, slug));
      if (doc.status !== "waiting" || this.personalOff(doc)) return;
      const state = this.lineQuestionsState(project, slug, doc), open = state.allQuestions.filter(q => !q.ticked);
      if (!open.length) return;
      const workId = open[0].workId || "", group = open.filter(q => (q.workId || "") === workId);
      const rev = workId ? (state.revByStep.get(workId) || doc.questionRev) : state.combinedRev;
      if (this.personalTried.get(key) === `${workId}:${rev}`) return;
      this.personalTried.set(key, `${workId}:${rev}`);
      const questions = group.map(q => ({ id:q.id, text:q.text, options:(q.options || []).map(String) }));
      const decision = await this.personalDecide(project, slug, doc, workId, questions);
      if (!decision.auto) { if (decision.items) this.sync(project); return; }
      const answers = Object.fromEntries(questions.map((q, i) => [q.id, decision.items[i].answer]));
      if (!await quiet()) return;
      try { await this.answer(project, slug, "", "", { answers, questionRev:rev, ...(workId ? { stepId:workId } : {}), via:"personal" }); }
      catch (error) { if (PERSONAL_LOST.has(error?.code)) return; throw error; }
      answered = true;
      this.personalRecord(project, slug, doc, workId, questions, decision.items, "end");
      this.sync(project);
    })().catch(() => {}).finally(() => { this.personalBusy.delete(busy); if (!answered) this.subLineAsked(project, slug); });
  }
  // A sub-Line the Orchestrator runs waits on a question: its Orchestrator answers it, woken once if it is not running (PE-1779).
  subLineAsked(project, slug) { try { this.orchestrator?.subLineAsked?.(project, slug); } catch { /* The Orchestrator's next brief lists it. */ } }
  // The Works on a Line after the one an answer went to: they were built on that answer. A Challenger's own look changed nothing.
  laterWorks(doc, entry) {
    const at = doc.steps.findIndex(s => s.id === entry.work), facts = challengesOf(doc);
    return at < 0 ? [] : doc.steps.filter((s, i) => i > at && F.AGENT_LIKE(s) && !F.isUnsent(s) && !s.off && s.kind !== "orch-review" && facts.get(s.id)?.role !== "brief").map(s => s.label);
  }
  personalView() {
    if (!this.personal) return { available:false };
    const agents = (this.presets?.list?.()?.presets || []).filter(p => p.available && p.answers && p.showInPicker !== false).map(p => ({ id:p.id, name:p.name }));
    return { ...this.personal.view(), agents };
  }
  personalLineView(project, slug) {
    if (!this.personal) return { available:false };
    const doc = F.parseLine(this.readDoc(project, slug)), P = this.personal;
    const openKeys = new Set(this.lineQuestionsState(project, slug, doc).allQuestions.filter(q => !q.ticked).map(q => Personal.questionKey(q.text, (q.options || []).map(String))));
    for (const run of this.heldWorks(project, slug)) for (const req of run.pendingRequests?.values() || []) for (const q of req.questions || []) openKeys.add(Personal.questionKey(q.text, (q.options || []).map(String)));
    const answers = P.lineAnswers(project.id, slug).map(a => ({ ...a, laterWorks:this.laterWorks(doc, a) }));
    const suggestions = P.lineSuggestions(project.id, slug).filter(s => openKeys.has(Personal.questionKey(s.question, s.options)))
      .map(s => ({ question:s.question, options:s.options, answer:s.answer, why:s.why, ruleIds:s.ruleIds || [], work:s.work || "" }));
    return { available:true, off:this.personalOff(doc), level:P.level(), answers, suggestions, counts:{ answered:answers.filter(a => !a.changed).length, changed:answers.filter(a => a.changed).length } };
  }
  personalSetOff(project, slug, off) {
    this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { personal:off ? "off" : null }));
    this.sync(project);
    return this.personalLineView(project, slug);
  }
  // The Line record says what the Personal agent answered and, after a change, what the person chose instead.
  personalMarkLine(project, slug, question, before, after) {
    const md = this.readDoc(project, slug), current = F.sectionText(md, F.ANSWERED);
    if (!current) return;
    const lines = current.split("\n"), at = lines.findLastIndex(l => l.startsWith(`- ${question} **`));
    if (at < 0) return;
    lines[at] = `- ${question} **${after}** (changed by you from ${before})`;
    this.writeDoc(project, slug, F.setAbove(md, F.ANSWERED, lines.join("\n")));
  }
  // Change on an "Answered for you" card: the correction goes to the running Work at once, or as a new Work, and names the Works
  // built on the old answer. The rules it cited count for less (once), stop in this project (project), or wait to be reworded (rule).
  async personalChange(project, slug, { answerId = "", answer = "", scope = "once" } = {}) {
    const P = this.personal;
    if (!P) throw failure("UNAVAILABLE", "The Personal agent runs on the computer with your agents.", 409);
    const entry = P.answer(String(answerId));
    if (!entry || entry.project !== project.id || entry.slug !== slug) throw failure("NOT_FOUND", "That answer is gone.", 404);
    const value = String(answer ?? "").trim(), old = entry.answer;
    if (!value) throw failure("BAD_ANSWER", "Pick an answer.");
    const doc = F.parseLine(this.readDoc(project, slug)), later = this.laterWorks(doc, entry);
    if (value === old) return { ok:true, mode:"same", answer:{ ...P.lineAnswers(project.id, slug).find(a => a.id === entry.id), laterWorks:later }, laterWorks:later, profile:this.personalView() };
    const updated = P.changeAnswer(entry.id, value, scope);
    const text = [
      `Correction from the person: for "${entry.question}", use "${value}" instead of "${old}" (their Personal agent had answered for them).`,
      later.length ? `${later.join(" and ")} used the old answer: update what ${later.length > 1 ? "they" : "it"} made to match.` : "",
    ].filter(Boolean).join(" ");
    let sent;
    try { sent = await this.addFeedback(project, slug, { text, noWaitClear:true }); }
    catch (error) { P.changeAnswer(entry.id, old, "once"); throw error; }
    this.personalMarkLine(project, slug, entry.question, old, value);
    const mode = sent === true ? "steered" : sent?.mode === "queued" ? "queued" : "asked";
    return { ok:true, mode, answer:{ ...updated, laterWorks:later }, laterWorks:later, profile:this.personalView() };
  }
  // "Not a problem" on a "Your taste" finding: the Line is told to leave it as it was, and the rule it cited counts for less.
  async personalNotAProblem(project, slug, { work = "", finding = "" } = {}) {
    if (!this.personal) throw failure("UNAVAILABLE", "The Personal agent is not available here.", 409);
    const words = clip(String(finding || ""), 800).trim();
    if (!words) throw failure("EMPTY", "Say which finding.");
    const ids = [...words.matchAll(/\(rule:\s*([a-z0-9-]+)\)/gi)].map(m => m[1]);
    if (this.personal && ids.length) this.personal.weaken(ids);
    const doc = F.parseLine(this.readDoc(project, slug)), looked = work ? doc.steps.find(s => s.id === work) : null;
    const text = `The person says this "${Personal.TASTE_NAME}" finding${looked ? ` from ${looked.label}` : ""} is not a problem: "${words}". Leave that part as it was, and undo the change if you already made it.`;
    const sent = await this.addFeedback(project, slug, { text, noWaitClear:true });
    return { ok:true, mode:sent === true ? "steered" : sent?.mode === "queued" ? "queued" : "asked", weakened:ids };
  }
  // After a Line finishes: one model call proposes lasting preferences from what the person wrote, chose and corrected on it. Only
  // when there is something to learn from, once per new signal, and nothing is used until the person Keeps it.
  personalLearn(project, slug) {
    const P = this.personal;
    if (!this.personalOn()) return;
    const busy = `${this.key(project, slug)}:learn`;
    if (this.personalBusy.has(busy)) return;
    let doc; try { doc = F.parseLine(this.readDoc(project, slug)); } catch { return; }
    if (this.personalOff(doc) || doc.front["orchestrated by"] || doc.front["orchestrated by slug"]) return;
    const asks = doc.steps.filter(s => s.kind === "ask" && F.isSentAsk(s) && !s.challenge && !String(s.text || "").startsWith(PERSONAL_ASK)).map(s => s.text).filter(Boolean);
    const changes = P.lineAnswers(project.id, slug).filter(a => a.changed), decided = doc.decided || [];
    if (asks.length < 2 && !decided.length && !changes.length) return;
    const count = asks.length + decided.length + changes.length, lineKey = `${project.id}:${slug}`;
    if (P.learnedAt(lineKey) >= count) return;
    P.learnedAt(lineKey, count);
    this.personalBusy.add(busy);
    (async () => {
      const text = await this.personalModel(Personal.learnPrompt({ title:doc.title || slug, asks, decided, changes, rules:P.rulesFor(project.id) }));
      const found = Personal.parseLearned(text).map(c => ({ ...c, why:`From ${doc.title || slug}${c.why ? ` · ${c.why}` : ""}` }));
      if (P.propose(found, { project:project.id, slug }).length) this.changedState?.();
    })().catch(() => {}).finally(() => this.personalBusy.delete(busy));
  }
  // The Ask PenEcho writes for a challenge and the Work that answers it, at the end of the Line. `like` is the Work it follows: started by a
  // schedule, so is this one. The new Work, or null when the Line changed meanwhile.
  // ahead: a stopped step going on with another agent takes its place before Runs queued behind it that never started, so a later
  // Ask waiting its turn (a bot's or the person's second message) no longer ends the whole Task with the first agent's error.
  addStepWork(project, slug, ask, who, like, kind = "work", { ahead = false } = {}) {
    const key = this.key(project, slug), original = this.readDoc(project, slug), before = F.parseLine(original);
    const queued = s => AGENT_STEPS.has(s.kind) && s.who !== "you" && !s.took && !this.store.exists(project, F.detailPath(slug, s.id));
    const open = openSteps(before.steps), behind = ahead && like && open.length > 0 && open.every(queued);
    if (before.status !== "working" || (open.length && !behind) || !who || who === "you") return null;
    const ids = new Set(before.steps.map(s => s.id));
    this.writeDoc(project, slug, F.setFront(F.updateSteps(original, steps => {
      const at = behind ? steps.findIndex(s => s.id === like.id) : -1;
      if (at < 0) return beforeOpenMerge(steps, ask, F.workStep({ kind, who }));
      steps.splice(at + 1, 0, ask, F.workStep({ kind, who }));
    }), { status:"working", why:null }));
    const added = F.parseLine(this.readDoc(project, slug)).steps.findLast(s => F.AGENT_LIKE(s) && !s.done && !ids.has(s.id)) || null;
    if (added && like && this.scheduledSteps.has(`${key}:${like.id}`)) this.scheduledSteps.add(`${key}:${added.id}`);
    this.sync(project);
    return added;
  }
  // A Line waiting for a model to be back (autopilot.js): looked at with the workflows that wait.
  autopilotWake(project, slug, opts) { Autopilot.wake(this, project, slug, opts).catch(() => {}); }
  addChallengeWork(project, slug, ask, who, like, kind = "work") {
    return this.addStepWork(project, slug, ask, who, like, kind);
  }
  // Another Ask that finished first can end the Line while this Work still runs, for instance one from another app read by a second
  // PenEcho on the same folder. Its Challenger still steps in: the Line goes back to Working for it.
  async challengeLeftBehind(project, slug, run) {
    if (!this.challengers || run.stopping || this.ownerLost(run) || this.heldWorks(project, slug).length) return;
    let doc; try { doc = F.parseLine(this.readDoc(project, slug)); } catch { return; }
    if (!["done", "ready", "waiting"].includes(doc.status) || openSteps(doc.steps).length || wantsWork(doc.steps)) return;
    if (this.challengeDue(project, slug, doc)?.target.id !== run.stepId) return;
    this.writeDoc(project, slug, F.setFront(this.readDoc(project, slug), { status:"working", why:null, finished:null }));
    await this.next(project, slug);
  }
  // A sub-line came to rest: its parent's Challenger may have been waiting for it.
  pokeChallengeWaits(project, slug) {
    for (const wait of [...this.challengeWaits.values()]) {
      if (wait.project.id !== project.id || wait.slug === slug) continue;
      this.next(wait.project, wait.slug).catch(() => {});
    }
  }
};
