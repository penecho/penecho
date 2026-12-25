"use strict";
const F = require("../projects/format.js");
const Core = require("../../packages/shared/bots-core.js");
const { resultOfTask,MOST } = require("./present.js");

function publish(service,store,botId,message) {
  service.eventBus?.publish?.("bot-message",{ botId,id:message.id,role:message.role,unread:store.unread(botId) });
}

const isNonHumanWait = why => {
  const w = String(why || "").trim();
  return w === F.NOT_SENT || w === "Waiting for your computer" || /^Out of credits/i.test(w) || /^Waiting for an available model/i.test(w) || /^Working on /i.test(w);
};

function createBotWatcher({ store,service,notify,push,plan = () => "free",onNotice }) {
  function notice({
    project,slug,status,title,doc,question,questions:asked,requestId = "",work:askedBy = "",
    approval = false,toolName = "",toolInput = "",options,optionValues,step:waitStep = null,why = ""
  }) {
    doc ||= F.parseLine(service.readDoc(project,slug));
    const front = doc.front;
    let heading = { done:"Task completed",ready:"Ready for review",waiting:"Needs your reply",stopped:"Task stopped" }[status];
    if (!heading) return;
    try {
    const isApproval = Boolean(approval);
    if (status === "waiting" && (isNonHumanWait(why) || (!isApproval && !question && !asked?.length && isNonHumanWait(front.why)))) return;
    const all = store.list(service.store.projects);
    const bots = all.filter(b => !b.archivedAt && Core.projectsOf(b,[project]).length);
    const started = id => bots.find(b => b.id === id && b.startedAt);
    const bot = bots.find(b => b.id === front.bot) || started("p-"+project.id) || started("penecho");
    const type = status === "waiting" ? "needs" : status === "stopped" ? "task" : front.schedule ? "routine" : "ready";
    const key = status === "stopped" ? "stopped" : type;
    if (front.schedule && !bot?.notify.routine || bot && !bot.notify[key]) return;
    title ||= doc.title || slug;
    const withinLimit = bot && (bot.startedAt || (Core.canStart(all,plan(),"computer").ok && (!bot.sync || Core.canSync(all).ok)));
    // What the result says goes with the notice, so the person sees what is wanted of them without opening the Task.
    let shown = null;
    const liveStepWait = Boolean(askedBy && (doc.steps || []).some(s => s.id === askedBy && !s.done));
    // A question or approval from a running/just-paused step stands by itself: the older result above it is not what it is about.
    if (status !== "stopped" && !requestId && !isApproval && !liveStepWait) {
      try { shown = resultOfTask(service,project,slug,doc); } catch { /* The notice still goes without it. */ }
    }
    let questions = [], more = 0, confirm = null, approvalText = "";
    if (type === "needs") {
      if (isApproval) {
        const appr = approval && typeof approval === "object" ? approval : null;
        const apprToolName = String(appr?.toolName ?? toolName ?? "");
        const apprToolInput = String(appr?.toolInput ?? toolInput ?? "");
        const rawOptions = appr?.options ?? options ?? question?.options;
        const rawValues = appr?.optionValues ?? appr?.values ?? optionValues ?? question?.optionValues;
        const confirmOptions = (Array.isArray(rawOptions) && rawOptions.length ? rawOptions : ["Allow","Deny"]).map(o => o?.label || String(o));
        const confirmValues = (Array.isArray(rawValues) && rawValues.length ? rawValues : confirmOptions.map(o => o.toLowerCase())).map(String);
        confirm = { toolName:apprToolName,detail:apprToolInput,options:confirmOptions,values:confirmValues };
        approvalText = question?.text || (apprToolName ? `Allow ${apprToolName}${apprToolInput ? `: ${apprToolInput}` : "?"}` : "");
        question = null;
      } else {
        // What the caller already knows comes first: the questions it just counted, or the request a running agent just made.
        // Otherwise the Run's live request and the Task's own list, both in memory. Only when those are empty is one file read,
        // the newest Run's: never the whole history (docs/architecture/performance.md).
        let open = question ? [question] : Array.isArray(asked) ? asked : [
          ...(service.runs?.get(service.key(project,slug))?.asking?.questions || []),
          ...(doc.questions || []).filter(q => !q.ticked).map(q => ({ ...q,id:q.id ? (String(q.id).includes(":") ? q.id : `line:${q.id}`) : F.hashText(q.text) }))
        ];
        if (!open.length && !question && !Array.isArray(asked)) {
          try {
            const step = doc.steps.findLast(F.AGENT_LIKE), rel = step && service.stepDetail(project,slug,step);
            if (rel && service.store.exists(project,rel)) open = (service.detailOf(project,rel).questions || []).filter(q => !q.ticked).map(q => ({ ...q,id:q.id ? (String(q.id).includes(":") ? q.id : `work:${step.id}:${q.id}`) : F.hashText(q.text),workId:step.id }));
          } catch { /* The notice still goes without them. */ }
        }
        open = open.filter((q,i) => q?.text && !q.ticked && !q.isSecret && open.findIndex(x => x.text === q.text) === i);
        questions = open.slice(0,MOST.questions);
        more = open.length-questions.length;
        question = questions[0];
      }
    }
    // A result that ends on a question is waiting for the person, even when the Task's status says it is finished.
    const asks = type === "ready" && shown?.asks.length ? shown.asks : [];
    const wants = Boolean(confirm || questions.length || asks.length);
    if (wants) heading = "Needs your reply";
    if (withinLimit) {
      const work = doc.steps.findLast(F.AGENT_LIKE)?.id || "";
      const card = { type,projectId:project.id,line:slug,work:type === "ready" && shown?.work || work,title,state:status };
      if (front.schedule) card.scheduleId = front.schedule;
      if (confirm) {
        card.work = askedBy || work;
        card.confirm = confirm;
        if (requestId) card.requestId = String(requestId);
        card.key = `${project.id}/${slug}/req:${card.work}:${requestId || "approval"}`;
      } else if (question) {
        card.work = askedBy || question.workId || work;
        card.options = question.multiSelect ? [] : (question.options || []).map(o => o?.label || o);
        // A question with several answers at once is answered in the Task: the card shows it without buttons.
        // Questions without options still go into card.questions with options: [].
        card.questions = questions.map(q => ({ text:q.text,options:q.multiSelect ? [] : (q.options || []).map(o => o?.label || o) }));
        if (more) card.more = more;
        if (requestId) {
          card.requestId = String(requestId);
          card.key = `${project.id}/${slug}/req:${card.work}:${requestId}`;
        } else {
          const qid = question.id ? String(question.id) : (Array.isArray(question.options) && question.options.length ? F.hashText(question.text) : "__waiting__");
          card.key = `${project.id}/${slug}/q:${qid}`;
        }
      } else if (type === "needs") {
        const pendingStep = waitStep || (doc.steps || []).find(s => !s.done && s.wait && s.kind !== "orch-review") || (doc.steps || []).find(s => !s.done && s.kind !== "orch-review");
        if (pendingStep?.id) {
          card.work = askedBy || pendingStep.id || work;
          card.key = `${project.id}/${slug}/step:${pendingStep.id}`;
        } else {
          card.key = `${project.id}/${slug}/q:__waiting__`;
        }
      }
      if (asks.length) card.asks = asks;
      if (shown?.links.length) card.links = shown.links;
      if (shown?.next.length && type === "ready" && !asks.length) card.next = shown.next;
      const text = shown?.summary || approvalText || question?.text || heading+" · "+title;
      const last = store.messages(bot.id,{ after:0 }).findLast(m => m.role === "notice" &&
        m.card?.projectId === project.id && m.card.line === slug);
      const same = (a,b) => JSON.stringify({ ...a,done:undefined }) === JSON.stringify({ ...b,done:undefined });
      if (last && last.text === text && same(last.card,card)) return;
      const message = store.append(bot.id,{ role:"notice",text,card });
      publish(service,store,bot.id,message);
      if (bot.sync) push?.(bot.id);
    }
    notify({ title:heading,body:project.name+" · "+title+(wants ? " · "+(approvalText || question?.text || asks[0]) : ""),projectId:project.id,slug,kind:status });
    } finally {
      if (project && slug) {
        try { onNotice?.({ project,slug }); } catch {}
      }
    }
  }
  return { notice };
}
module.exports = { createBotWatcher,publish };
