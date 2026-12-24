"use strict";
// What a part asks, and who answers.
const F = require("../../projects/format.js");
const LINE_STATUS = require("../../../packages/shared/line-status.js");
const AlwaysYours = require("../../projects/always-yours.js");
const { failure, clip } = require("../../projects/store.js");
const { ORCH_VIA, allLines, blockingToolQuestion, isWork, waitPending } = require("./words.js");
const { PERSONS_OWN } = require("./rules.js");

function addQuestions(orch) {
  // ---------- Sub-Lines are the orchestrator's (PE-1779) ----------
  // A question only the person answers: an approval, a secret, or one on the Always yours list (always-yours.js; personal.js isYours adds the person's own).
  const personsQuestion = (q, asking = null) => Boolean(asking?.requestType === "approval" || asking?.approval || asking?.isSecret || q.isSecret
    || (orch.service.personal ? orch.service.personal.isYours(q) : AlwaysYours.isYours(q)));
  const optionWords = o => (typeof o === "string" ? o : String(o?.label ?? o?.value ?? o ?? ""));
  // A Line's open questions, each with what answer needs: its id and options. A running Work's prompt is answered through its request.
  function openQuestionsOf(l) {
    const tool = blockingToolQuestion(l?.asking) ? l.asking : null, asked = [], written = [];
    (tool?.questions || []).forEach((q, i) => {
      if (!q?.text || asked.some(x => x.text === q.text)) return;
      const options = (q.options || []).map(optionWords).filter(Boolean);
      asked.push({ id:String(q.id || `q${i + 1}`), text:q.text, ...(options.length ? { options } : {}), request:true, ...(personsQuestion({ ...q, options }, tool) ? { yours:true } : {}) });
    });
    for (const q of l?.questions || []) {
      if (!q?.text || asked.some(x => x.text === q.text) || written.some(x => x.text === q.text)) continue;
      const options = (q.options || []).map(optionWords).filter(Boolean);
      written.push({ id:String(q.id || q.text), text:q.text, ...(options.length ? { options } : {}), ...(q.workId ? { workId:q.workId } : {}), ...(personsQuestion({ text:q.text, options }) ? { yours:true } : {}) });
    }
    return [...written, ...asked];
  }
  // The person said something on the orchestrator's own Line after the sub-Line asked: their answer to pass on.
  function personSpokeSince(project, session, l) {
    let parent;
    try { parent = orch.lineOf(project, session); } catch { return false; }
    const asked = Math.max(Number(l.asking?.since) || 0, ...(l.stations || []).filter(s => isWork(s) && (s.state === "wait" || s.questions?.length)).map(s => s.endedAt || s.startedAt || 0));
    const since = Math.floor(asked / 60000) * 60000;
    return (parent.stations || []).some(s => LINE_STATUS.ownAsk(s) && F.labelTime(s.when) >= since);
  }
  // The orchestrator answers a question on a sub-Line it runs. One only the person answers needs their word first.
  async function answerSubLine(project, session, args = {}, bot = "") {
    if (!session && !bot) throw failure("NOT_ORCHESTRATOR", "Only an orchestrator answers its Subtasks' questions.", 403);
    const l = orch.lineOf(project, args.line);
    if ((l.orchestratedBySlug || "") !== session || l.id === session) throw failure("NOT_YOURS", "Answer questions only on the Subtasks you run.", 403);
    const open = openQuestionsOf(l);
    if (!open.length) throw failure("NO_QUESTION", "This Task has no open question.", 409);
    let picks = args.answers && typeof args.answers === "object" && !Array.isArray(args.answers) ? Object.entries(args.answers).map(([id, v]) => [String(id), String(v ?? "").trim()]) : [];
    if (!picks.length && args.answer != null) {
      if (open.length !== 1) throw failure("WHICH", "Several questions are open: send answers:{<id>:<answer>}.", 400);
      picks = [[open[0].id, String(args.answer).trim()]];
    }
    if (!picks.length) throw failure("EMPTY", "Send answers:{<id>:<answer>}, or answer for a single question.", 400);
    const chosen = picks.map(([id, value]) => {
      const q = open.find(x => x.id === id || x.text === id);
      if (!q) throw failure("STALE_QUESTION", `No open question ${id} on this Task. Read it again with line.`, 409);
      if (!value) throw failure("EMPTY", `Say the answer to "${q.text}".`, 400);
      return { q, value };
    });
    const personSaid = args.personSaid === true;
    if (chosen.some(c => c.q.yours) && !(personSaid && personSpokeSince(project, session, l))) {
      throw failure("PERSONS_QUESTION", `This question is the person's (${PERSONS_OWN}). Ask them on your own Task, then send their answer with personSaid:true.`, 403);
    }
    for (const c of chosen) if (c.q.options?.length && !c.q.options.includes(c.value)) throw failure("NOT_AN_OPTION", `Answer "${c.q.text}" with one of its options: ${c.q.options.join(" | ")}. For anything else, send it with add-task on that Task.`, 400);
    const extra = { via:"orchestrator", ...(personSaid ? { personSaid:true } : {}) };
    const tool = chosen.filter(c => c.q.request);
    if (tool.length) {
      await orch.service.answer(project, l.id, tool[0].q.text, tool[0].value, { ...extra, requestId:String(l.asking.id || ""), stepId:l.asking.step || "", answers:Object.fromEntries(tool.map(c => [c.q.id, c.value])) });
      return { ok:true, answered:tool.length };
    }
    if (chosen.some(c => !c.q.options?.length)) throw failure("OPEN_QUESTION", "That question has no options to pick from: send your decision with add-task on that Task.", 400);
    await orch.service.answer(project, l.id, "", "", { ...extra, answers:Object.fromEntries(chosen.map(c => [c.q.id, c.value])), questionRev:l.questionRev || "" });
    return { ok:true, answered:chosen.length };
  }
  // The sub-Lines an orchestrator runs that wait on a question (routine or needing the person on the parent Line): listed in its brief, and the reason to wake it (PE-1779, PE-1829).
  function subLineAsks(project, session) {
    let lines;
    try { lines = allLines(orch.stateOf(project)).filter(l => l.orchestratedBySlug === session && l.id !== session && LINE_STATUS.orchAnswers(l)); } catch { return []; }
    return lines.map(l => ({ l, questions:openQuestionsOf(l), why:l.status === "waiting" && !l.questions?.length && !l.asking ? whyOf(project, l.id) : "" }))
      .filter(x => x.questions.length || x.why);
  }
  function whyOf(project, slug) { try { return String(orch.service.parsedDoc(project, slug).front.why || ""); } catch { return ""; } }
  const askLine = x => `${x.l.code || x.l.id} (line "${x.l.id}") asks: ${x.questions.length ? x.questions.map(q => `[${q.id}]${q.yours ? " (ask the person on your own Task first)" : ""} ${q.text}${q.options?.length ? ` (${q.options.join(" | ")})` : ""}`).join("; ") : x.why}`;
  // A sub-Line asked while its orchestrator is not running: it is woken once for that question, with an Ask that says what it is
  // to answer or ask the person on this parent Line. A question older than a day is left for its next brief: waking for it would start work nobody is waiting for.
  const wokenFor = new Map(), WAKE_MOST_MS = 24 * 3600 * 1000;
  async function wakeFor(project, session) {
    if (!session || !orch.isOrchestrator(project, session)) return false;
    let parent;
    try { parent = orch.lineOf(project, session); } catch { return false; }
    // Only a finished orchestrator is woken: one you stopped, or one waiting on your answer, waits for you.
    if (!parent || parent.archived || parent.closed || parent.running || LINE_STATUS.lineWorking(parent) || orch.isWaiting(project, session) || orch.isWaitGrace(project, session)) return false;
    if (!["ready", "landed"].includes(LINE_STATUS.lineState(parent)) || LINE_STATUS.lineNeedsYou(parent)) return false;
    const fresh = subLineAsks(project, session).filter(x => Date.now() - (Number(x.l.statusAt) || Number(x.l.lastActivityAt) || 0) < WAKE_MOST_MS);
    const due = fresh.filter(x => wokenFor.get(`${project.id}/${x.l.id}`) !== F.hashText(askLine(x)));
    if (!due.length) return false;
    for (const x of due) wokenFor.set(`${project.id}/${x.l.id}`, F.hashText(askLine(x)));
    const needsPerson = due.some(x => x.questions.some(q => q.yours));
    const text = [`${due.length === 1 ? "A Subtask you run asks" : "Subtasks you run ask"} something nobody answered yet (the person cannot answer on a Subtask):`, ...due.map(x => `- ${askLine(x)}`),
      needsPerson
        ? `For any question marked "(ask the person on your own Task first)" or about ${PERSONS_OWN}, ask the person here on this parent Task with <!-- penecho: ask="..." --> (never tell them to open the Subtask), then pass their answer on with answer and personSaid:true. Answer all other questions yourself with answer.`
        : `Answer each with answer. If one is about ${PERSONS_OWN}, ask the person here on this parent Task with <!-- penecho: ask="..." --> (never tell them to open the Subtask) and pass their answer on with answer and personSaid:true later.`].join("\n");
    try { await orch.service.addFeedback(project, session, { text, via:ORCH_VIA, taskMode:"continue" }); return true; }
    catch { for (const x of due) wokenFor.delete(`${project.id}/${x.l.id}`); return false; }
  }
  function subLineAsked(project, slug) {
    let l;
    try { l = orch.lineOf(project, slug); } catch { return; }
    if (!LINE_STATUS.orchAnswers(l) || !l.orchestratedBySlug) return;
    wakeFor(project, l.orchestratedBySlug).catch(() => {});
  }
  function waitedLine(project, l) {
    const works = l.stations.filter(isWork);
    if (waitPending(l)) {
      const runs = orch.service.heldWorks?.(project, l.id) || [];
      const now = runs.find(r => r.now)?.now || works.find(s => s.state === "active" && s.now)?.now || "";
      const heard = Math.max(l.lastActivityAt || 0, orch.service.activity?.lastAtOf ? orch.service.activity.lastAtOf(project, l.id) : orch.service.activity?.load(project, l.id).rows.at(-1)?.at || 0, ...runs.map(r => r.heardAt || r.started || 0));
      return { ...(now && now !== "Working" ? { now:clip(now, 200) } : {}), ...(heard ? { quietSeconds:Math.max(0, Math.round((Date.now() - heard) / 1000)) } : {}) };
    }
    const newest = works.findLast(s => s.state !== "todo" && s.state !== "active");
    if (!newest) return {};
    let result = "";
    try { result = orch.workView(project, { line:l.id, work:newest.id }).result || ""; } catch { /* Gone since the Line was read: work says why. */ }
    const cut = result.length > orch.RESULT_MOST;
    if (cut) result = `${result.slice(0, orch.RESULT_HEAD)}\n\n[… ${result.length - orch.RESULT_MOST} characters left out here: call work for all of it …]\n\n${result.slice(orch.RESULT_HEAD - orch.RESULT_MOST)}`;
    return { work:newest.id, state:newest.state, ...(newest.off ? { off:newest.off } : {}), agent:newest.agent, ...(newest.took ? { took:newest.took } : {}), result, ...(cut ? { resultCut:true } : {}),
      ...(works.length > 1 ? { works:works.map(s => ({ work:s.id, state:s.state, ...(s.off ? { off:s.off } : {}) })) } : {}) };
  }
  // wait:<seconds> on create-line or add-task: waited for in the same call, one turn fewer for the coordinator. The wait comes
  // after the task is made and kept as done (agentCall), never inside that operation: a call sent again after PenEcho restarted
  // is answered with the task as it was made and waits on, as a separate wait would.
  async function andWait(project, made, args, signal, session) {
    const seconds = Number(args.wait);
    if (!(seconds > 0) || !made?.line || made.started === false) return made;
    return { ...made, waited:await orch.waitFor(project, { lines:[made.line], seconds }, signal, session) };
  }
  Object.assign(orch, { openQuestionsOf, answerSubLine, subLineAsks, askLine, wakeFor, subLineAsked, waitedLine, andWait });
}

module.exports = { addQuestions };
