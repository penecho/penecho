"use strict";
// Waiting for parts, and what happens when one ends.
const F = require("../../projects/format.js");
const { modelOf } = require("../../../packages/shared/work-pricing.js");
const L = require("../../projects/layout.js");
const { failure, clip } = require("../../projects/store.js");
const { MODEL_PRICES, WAIT_MOST, WAIT_MS, allLines, isWork, waitPending, yes } = require("./words.js");
const { askForWork, implicitWorkKind, isReviewWork, optionalScope, requireKind, storedKind } = require("./kinds.js");
const { handoffGuidance } = require("./rules.js");

function addWaiting(orch) {
  // why on create-line: handing the whole job to one agent records the delegate route there, when decide has not been called.
  function routeOnce(project, session, args, by) {
    if (!session || !String(args.why || "").trim()) return;
    try {
      if (orch.service.parsedDoc(project, session).front.route) return;
      orch.decide(project, session, { route:"delegate", why:args.why, parts:[{ task:args.title || args.task || args.text || "", kind:args.kind, ...(args.scope ? { scope:args.scope } : {}), agent:args.agent }] }, by);
    } catch { /* The task runs all the same: decide says what was wrong with a route. */ }
  }
  async function waitFor(project, { lines = [], seconds = 600 } = {}, signal = null, session = "") {
    // An exact Task can be read directly even after a write invalidated the
    // project. Resolve short codes once, sharing one async snapshot if needed.
    const readOne = slug => !orch.service.store.isDeleted?.(project, slug) && orch.service.buildSingleLineFast?.(project, slug)?.line;
    const refs = [...new Set((Array.isArray(lines) ? lines : [lines]).map(x => String(x || "")))];
    let lookup;
    const initial = new Map();
    for (const ref of refs) {
      let line = readOne(ref);
      if (!line) {
        lookup ||= allLines(orch.service.cachedStateAsync ? (await orch.service.cachedStateAsync(project)).state : orch.stateOf(project));
        line = lookup.find(l => l.id === ref || l.code === ref);
      }
      if (!line) throw failure("NOT_FOUND", `There is no Task "${clip(ref, 80)}". Use overview for the Tasks.`, 404);
      initial.set(line.id, line);
    }
    const slugs = [...initial.keys()];
    const until = Date.now() + Math.min(WAIT_MOST, Math.max(1, Number(seconds) || 600) * 1000);
    if (!slugs.length) throw failure("EMPTY", "Name the Tasks to wait for.");
    const wait = { project:project.id, session, pending:[] };
    const sessionKey = session ? `${project.id}/${session}` : "";
    orch.pruneWaitGrace();
    if (session) { orch.waits.add(wait); orch.lastWaitAt.set(sessionKey, Date.now()); }
    const stoppedWorksOf = l => l.stations
      .filter(s => isWork(s) && s.off !== "discarded" && s.off !== "ended" && (s.state === "error" || (s.state === "off" && (s.off === "stopped" || s.stopWhy === "error" || s.stopWhy === "limit"))))
      .map(s => ({ work:s.id, state:s.state, ...(s.off ? { off:s.off } : {}), ...(s.stopWhy ? { stopWhy:s.stopWhy } : {}) }));
    try {
      for (;;) {
        const now = slugs.map(slug => {
          const line = initial.get(slug) || readOne(slug);
          if (!line) throw failure("NOT_FOUND", `There is no Task "${clip(slug, 80)}". Use overview for the Tasks.`, 404);
          return line;
        });
        initial.clear();
        const halted = session && !signal?.aborted ? now.filter(l => !l.running && !waitPending(l) && l.orchestratedBySlug === session && l.stations.some(s => isWork(s) && cutShort(s))) : [];
        let handed = false;
        for (const l of halted) if (await handOn(project, l, session)) handed = true;
        if (handed) continue;
        wait.pending = now.filter(waitPending).map(l => ({ line:l.id, label:l.code || l.title }));
        const over = !wait.pending.length;
        if (over || Date.now() >= until || signal?.aborted) {
          return {
            done:over,
            lines:now.map(l => {
              const stoppedWorks = stoppedWorksOf(l);
              const questions = orch.openQuestionsOf(l);
              let why = "";
              if (l.status === "stopped" || l.status === "waiting") { try { why = orch.service.parsedDoc(project, l.id).front.why || ""; } catch { why = ""; } }
              return {
                line:l.id, status:l.status, running:Boolean(l.running),
                ...(why ? { why } : {}),
                ...(stoppedWorks.length ? { stoppedWorks } : {}),
                ...(questions.length ? { questions } : {}),
                ...orch.waitedLine(project, l),
              };
            }),
          };
        }
        // External edits and in-memory run transitions need a bounded fallback.
        await new Promise(resolve => {
          const timer = setTimeout(done, Math.min(WAIT_MS, Math.max(0, until - Date.now())));
          const off = orch.service.eventBus?.onLineChange?.((id, slug) => {
            if (id === project.id && slugs.includes(slug)) done();
          });
          function done() {
            clearTimeout(timer);
            off?.();
            signal?.removeEventListener?.("abort", done);
            resolve();
          }
          signal?.addEventListener?.("abort", done, { once:true });
          if (signal?.aborted) done();
        });
      }
    } finally {
      orch.waits.delete(wait);
      orch.pruneWaitGrace();
      if (sessionKey && wait.pending.length && orch.isOrchestrator(project, session)) orch.lastWaitAt.set(sessionKey, Date.now());
      else if (sessionKey) orch.lastWaitAt.delete(sessionKey);
    }
  }
  function setLineStatus(project, { line, to }) {
    const slug = orch.lineOf(project, line).id;
    if (to === "archive") return orch.service.act(project, slug, "close");
    if (to === "reopen") return orch.service.act(project, slug, "reopen");
    if (to === "outdated") return orch.service.act(project, slug, "outdated", { outdated:true });
    if (to === "pin" || to === "unpin") return orch.service.act(project, slug, "pin", { pinned:to === "pin" });
    throw failure("BAD_STATUS", "to is archive, reopen, outdated, pin or unpin.");
  }
  function rename(project, { line, title }) {
    const slug = orch.lineOf(project, line).id;
    return orch.service.act(project, slug, "rename", { title:String(title || ""), baseHash:orch.service.store.readText(project, L.linePath(slug)).hash });
  }

  function activeWorkIdOf(project, slug) {
    if (!project || !slug) return "";
    try {
      const works = orch.lineOf(project, slug).stations.filter(isWork);
      return (works.findLast(s => s.state === "active") || works.at(-1))?.id || "";
    } catch { return ""; }
  }
  function markDelegated(project, session) {
    if (!project || !session) return;
    const workId = activeWorkIdOf(project, session);
    if (workId) orch.trackBounded(orch.delegatedWorks, `${project.id}\0${session}\0${workId}`);
  }
  function takeHandoffGuidance(project, session, own) {
    if (!project || !session) return "";
    const workId = activeWorkIdOf(project, session);
    const key = `${project.id}\0${session}\0${workId || "session"}`;
    if (orch.guidedWorks.has(key)) return "";
    orch.trackBounded(orch.guidedWorks, key);
    return handoffGuidance(yes(own?.front?.["review for you"]));
  }
  // Store writes already name the changed Markdown. Invalidate in-memory
  // metadata without erasing the watch journal used by the next reservation.
  // Polling-only folders still get their normal unconditional refresh.
  // Reset stale route metadata from an earlier finished Work when a new follow-up Work starts on an Orchestrator Line.
  function workStarted(project, slug, step, { continuation = false, sameWorkRecovery = false, lane = false } = {}) {
    if (continuation || sameWorkRecovery || lane || !step?.id || step.replaces) return;
    let md, doc;
    try { md = orch.service.readDoc(project, slug); doc = F.parseLine(md); } catch { return; }
    if (!yes(doc.front.orchestrator) || doc.front.job === MODEL_PRICES) return;
    const hasPriorFinished = doc.steps.some(s => F.AGENT_LIKE(s) && s.done && !s.off && s.id !== step.id);
    if (!hasPriorFinished) return;
    if (doc.front.route || doc.front["route why"] || doc.front["route parts"]) {
      orch.service.writeDoc(project, slug, F.setFront(md, { route:null, "route why":null, "route parts":null }));
      orch.service.changed(project, null, { routed:true });
    }
  }
  // When an Orchestrator Work finishes without calling decide, PenEcho records its silent default route ("self", or "delegate"
  // if it spawned child Lines directly) and infers the Work's kind via job-kind.js so ratings and per-kind rankings stay intact.
  function workFinished(project, slug, stepId) {
    if (!project || !slug || !stepId) return null;
    orch.recordsVersion++;
    let md, doc, line;
    // The Line's own file says whether this is an orchestrator's. Only then is the project's state needed: a Work that just ended
    // has changed it, so asking for it here made it all again, for seconds on a big project, at the end of every Work.
    try { md = orch.service.readDoc(project, slug); doc = F.parseLine(md); } catch { return null; }
    if (!yes(doc.front.orchestrator) || doc.front.job === MODEL_PRICES) return null;
    try { line = orch.lineOf(project, slug); } catch { return null; }
    // Finished with a sub-Line's question still open: woken once to answer it, when this run has let go of the Line (PE-1779).
    if (!isPart(doc.front)) setTimeout(async () => { try { await orch.service.cachedStateAsync?.(project); await orch.wakeFor(project, slug); } catch { /* Asked again after the next Work. */ } }, 2000).unref?.();
    const works = line.stations.filter(isWork);
    const station = works.find(s => s.id === stepId);
    if (!station || isReviewWork(station, null)) return null;
    const workKey = `${project.id}\0${slug}\0${stepId}`;
    const isFirstWork = works[0]?.id === stepId;
    const startMin = station.startedAt ? Math.floor(station.startedAt / 60000) * 60000 : 0;
    const delegated = orch.delegatedWorks.delete(workKey);
    orch.guidedWorks.delete(workKey);
    let route = orch.ROUTES.includes(doc.front.route) ? doc.front.route : "";
    if (!route) {
      const spawnedChild = delegated || allLines(orch.stateOf(project)).some(child =>
        child.id !== slug && (child.orchestratedBySlug === slug || (doc.front.id && child.orchestratedBy === doc.front.id))
        && (isFirstWork || (startMin > 0 && (child.createdAt || 0) >= startMin)));
      route = spawnedChild ? "delegate" : "self";
      orch.service.writeDoc(project, slug, F.setFront(md, { route, "route why":null, "route parts":null }));
      orch.service.changed(project, null, { routed:true });
      orch.service.onChange?.(project.id);
    }
    if (route === "delegate") return { route };
    const old = orch.recordsOf(project).find(r => r.line === slug && r.work === stepId);
    const existingKind = storedKind(old?.kind);
    if (existingKind) return { route, kind:existingKind };
    const ask = askForWork(line, station);
    const askText = ask?.text || (isFirstWork ? line.ask?.text || "" : "");
    let kind = implicitWorkKind(line, station);
    if (!kind && isFirstWork) kind = storedKind(doc.front["auto kind"]);
    if (!kind) kind = orch.classifyKind(askText, { make:ask?.make || null, usual:orch.usualKind(project) }).kind;
    if (!kind && station.diff?.files > 0) kind = "build";
    if (!kind) {
      const idx = works.indexOf(station);
      const recs = orch.recordsOf(project);
      const prior = works.slice(0, idx).reverse().map(w => storedKind(recs.find(r => r.line === slug && r.work === w.id)?.kind)).find(Boolean);
      kind = prior || "plan";
    }
    orch.record({
      project:project.id, line:slug, work:stepId, kind, kindSource:"inferred",
      preset:station.savedAgentId || "", presetName:station.savedAgent || "", agent:station.agent || "",
      model:modelOf(station) || "", selectedModel:station.selected?.model || "", effort:orch.effortOf(station, ""),
      by:doc.front.id || "",
    });
    return { route, kind };
  }

  // One level and no further: a part another agent was given hands nothing on, and no orchestrator's Line is given work by another,
  // or two of them could keep handing the same job to each other.
  const isPart = front => Boolean(front?.["orchestrated by"] || front?.["orchestrated by slug"]);
  function oneLevel(project, session, name, args, own) {
    if (isPart(own?.front) && (orch.LAUNCH_OPS.has(name) || name === "decide")) throw failure("SUB_AGENT", "This is a part another orchestrator handed over. Do it here: it cannot be handed on.", 403);
    if (!["add-task", "start-line", "retry"].includes(name) || !args.line) return;
    const line = orch.lineOf(project, args.line).id;
    if (line !== session && orch.isOrchestrator(project, line)) throw failure("ORCHESTRATOR_LINE", "That Task has an orchestrator of its own, which only the person starts. Put the work on a new Subtask with create-line.", 403);
  }
  const partLabel = part => clip(String(part.task || "").replace(/\s+/g, " ").trim(), 60) || "a part";
  // A decision is an answer, not a change.
  const briefOf = part => { const words = String(part.brief || "").trim(); return words && orch.optionalRole(part.role) === "decision" ? `${words}\n\nChange no files. Answer with the decision and the plan.` : words; };
  // decide's parts with a brief and no agent get theirs, so the route is read from who does what in the end.
  function settleParts(project, session, args) {
    const picks = new Map(), kept = [], parts = (Array.isArray(args.parts) ? args.parts : []).filter(Boolean).slice(0, 20);
    const open = parts.filter(part => orch.namesNobody(part) && String(part.brief || "").trim());
    if (!session || args.route === "self" || !open.length) return { args, picks, kept };
    const eligible = parts.filter(part => !orch.namesNobody(part) || open.includes(part));
    const by = new Map(orch.assignParts(project, session, eligible).map(one => [one.part, one]));
    const all = parts.map(part => {
      const one = by.get(part);
      if (!one) return part;
      const settled = { ...part, agent:one.agent || "self" };
      if (one.agent) picks.set(settled, one); else kept.push({ task:partLabel(part), why:one.kept });
      return settled;
    });
    const others = all.filter(part => !orch.namesNobody(part) && part.agent !== "self").length, route = !others ? "self" : others === all.length ? "delegate" : "split";
    return { args:{ ...args, route, parts:all, ...(route === "self" ? { why:"PenEcho found no other agent that fits." } : {}) }, picks, kept };
  }
  // A task added to a Line with no agent named: the Line's own agent goes on. When its app stopped it, the next that fits; after two, nobody.
  const cutShort = s => ["off", "error"].includes(s.state) && !["ended", "discarded"].includes(s.off) && ["limit", "error"].includes(s.stopWhy) && !/^PenEcho closed while this was running/.test(s.why || "");
  function nextOnLine(project, session, args) {
    const works = orch.lineOf(project, args.line).stations.filter(isWork), last = works.findLast(s => s.state !== "todo"), stopped = works.filter(s => cutShort({ ...s, off:"" }));
    const own = last && !cutShort(last) && orch.agents().agents.find(a => a.id === last.savedAgentId);
    if (own) {
      const role = orch.optionalRole(args.role), kind = requireKind(args.kind), scope = optionalScope(args.scope);
      const setup = orch.subAgents(project, session, kind, scope, role);
      const group = setup.groups.find(g => g.members.some(r => r.p.id === own.id));
      if (group?.given >= orch.ON_LINE_EACH) return { kept:"This agent has two of your parts. Send this again when one finishes, or do it yourself." };
      return { agent:own.id, name:own.name, picked:role, group };
    }
    if (stopped.length > 1) return { kept:"Two agents were stopped on this Line already. Do it yourself." };
    return orch.assignParts(project, session, [args], { without:last && cutShort(last) && last.stopWhy === "error" ? orch.choiceOf(modelOf(last), orch.effortOf(last)) : null, trial:false })[0];
  }
  // A new task on the Line says what happens next: Works stopped on it before are not handed on besides.
  function settleStopped(project, line) {
    const l = orch.lineOf(project, line);
    for (const s of l.stations) if (isWork(s) && cutShort(s)) {
      const r = orch.recordsOf(project).find(x => x.line === l.id && x.work === s.id);
      if (r?.picked && !r.handedOn) orch.record({ project:project.id, line:l.id, work:s.id, handedOn:true });
    }
  }
  // A part PenEcho gave out that its app's usage limit or an error stopped goes on once with the next agent that fits. Stopped again, or with
  // nobody left, it is the orchestrator's own, as wait tells it. A part given to an agent by name stays as that choice left it.
  async function handOn(project, l, session) {
    const recorded = id => orch.recordsOf(project).find(x => x.line === l.id && x.work === id);
    const s = l.stations.find(x => { const r = isWork(x) && cutShort(x) ? recorded(x.id) : null; return r?.picked && !r.handedOn; });
    if (!s) return false;
    const r = recorded(s.id);
    orch.record({ project:project.id, line:l.id, work:s.id, handedOn:true });
    let slot;
    try {
      const [next] = orch.assignParts(project, session, [{ kind:storedKind(r.kind), scope:r.scope || "", role:r.picked === "decision" ? "decision" : "" }],
        { without:s.stopWhy === "error" ? orch.choiceOf(modelOf(s) || r.model, orch.effortOf(s, r.effort)) : null, trial:false });
      if (!next.agent) return false;
      slot = orch.reservePart(project, session, next);
      orch.assertParentActive(project, session, orch.parentIdentityOf(project, session));
      const made = await orch.service.act(project, l.id, "carry-on", { preset:next.agent, step:s.id });
      if (made?.step) orch.record({ project:project.id, line:l.id, work:made.step, picked:r.picked, handedOn:true });
      return Boolean(made?.step);
    } catch { return false; }
    finally { slot?.release(); }
  }
  Object.assign(orch, { routeOnce, waitFor, setLineStatus, rename, markDelegated, takeHandoffGuidance, workStarted, workFinished, isPart, oneLevel, partLabel, briefOf, settleParts, nextOnLine, settleStopped });
}

module.exports = { addWaiting };
