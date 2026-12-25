"use strict";
// The call an Orchestrator makes, one operation at a time.
const F = require("../../projects/format.js");
const Knowledge = require("../../projects/knowledge.js");
const { failure, clip } = require("../../projects/store.js");
const { KINDS } = require("../../../packages/language/job-kind.js");
const { TOOLS, yes } = require("./words.js");
const { KIND_RULES } = require("./kinds.js");
const { RATING_RULES } = require("./rules.js");

function addCall(orch) {
  // One call, from the tab or the orchestrator's agent. `session`: the orchestrator Line calling, so its own rules apply.
  async function call(project, args = {}, { session = "", bot = "", passGen = null, passLineId = "", signal = null, botFiles = [] } = {}) {
    const hostFiles = Array.isArray(botFiles) ? botFiles.filter(f => typeof f === "string" && f.trim()) : [];
    const name = String(args.do || "");
    const own = session ? F.parseLine(orch.service.readDoc(project, session)) : null, by = own?.front.id || "";
    if (session) orch.oneLevel(project, session, name, args, own);
    switch (name) {
      case "help": return { functions:TOOLS.filter(([n]) => n !== "rebuild-topics" || Knowledge.topicsOn(project)).map(([n, a, d]) => ({ do:n, args:a, does:d })), kinds:KINDS, kindRules:KIND_RULES, ratingRules:RATING_RULES };
      case "overview": return orch.overview(project, args);
      case "line": return orch.lineView(project, args.line);
      case "work": return orch.workView(project, args);
      case "agents": return orch.agents();
      case "stats": return orch.stats(project, args);
      case "plan": return orch.plan(project, args, session);
      case "decide": {
        const { args:settled, picks, kept } = orch.settleParts(project, session, args);
        const decided = orch.decide(project, session, settled, by);
        if (settled.route === "delegate" || settled.route === "split") orch.markDelegated(project, session);
        const answer = { ...decided, ...(kept.length ? { kept } : {}) };
        // The parts of other agents that came with a brief are started here, all of them before any is waited for: handed off one
        // after another, sub-Works ran side by side for only 6% of their time (PE-927).
        const briefed = (Array.isArray(settled.parts) ? settled.parts : []).filter(part => part && part.agent && part.agent !== "self" && String(part.brief || "").trim());
        if (!briefed.length) return answer;
        const started = [], slots = new Map(briefed.map(part => [part, orch.reservePart(project, session, picks.get(part), part.agent)]));
        for (const part of briefed) {
          const label = orch.partLabel(part), pick = picks.get(part), said = { task:label, agent:part.agent, ...(pick ? { name:pick.name, ...(pick.picked === "trial" ? { trial:true } : {}) } : {}) };
          try {
            const made = await orch.createLine(project, { task:orch.briefOf(part), agent:part.agent, kind:part.kind, ...(part.scope ? { scope:part.scope } : {}), ...(part.title ? { title:part.title } : {}), ...(part.branch ? { branch:part.branch } : {}) }, by, session, passGen, passLineId, pick?.picked || "", slots.get(part));
            started.push({ ...said, line:made.line, ref:made.ref, work:made.work });
          } catch (error) { started.push({ ...said, error:clip(error?.message || String(error), 300) }); }
          finally { slots.get(part)?.release(); }
        }
        const next = started.some(part => part.line) ? orch.takeHandoffGuidance(project, session, own) : "";
        return { ...answer, started, ...(next ? { next } : {}) };
      }
      case "prices": return { models:orch.prices() };
      case "set-price": return orch.setPrice(args);
      case "create-line": {
        const one = session && orch.namesNobody(args) ? orch.assignParts(project, session, [args], { trial:args.run !== false })[0] : null;
        if (one?.kept) return { started:false, kept:one.kept };
        const given = one ? { ...args, agent:one.agent } : args;
        const slot = args.run === false ? null : orch.reservePart(project, session, one, given.agent);
        let made;
        try { made = await orch.createLine(project, { ...given, task:orch.briefOf({ ...given, brief:given.task || given.text }) }, by, session, passGen, passLineId, one?.picked || "", slot, hostFiles); }
        finally { slot?.release(); }
        if (made.started) {
          orch.markDelegated(project, session);
          orch.routeOnce(project, session, given, by);
        }
        const next = session && made.started ? orch.takeHandoffGuidance(project, session, own) : "";
        return { ...made, ...(one ? { agent:one.agent, name:one.name } : {}), ...(next ? { next } : {}) };
      }
      case "start-line": return orch.startLine(project, args, by, session, passGen, passLineId);
      case "add-task": {
        if (session && orch.lineOf(project, args.line).id === session) throw failure("OWN_LINE", "Your own Task holds only your work. Start the first related part on a new Subtask with create-line, then add the others to that Subtask with add-task.");
        const one = session && orch.namesNobody(args) ? orch.nextOnLine(project, session, args) : null;
        if (one?.kept) return { line:orch.lineOf(project, args.line).id, started:false, kept:one.kept };
        const given = one ? { ...args, agent:one.agent } : args;
        if (session) orch.settleStopped(project, args.line);
        const slot = args.parallel === true || one?.group ? orch.reservePart(project, session, one, given.agent) : null;
        let added;
        try { added = await orch.addTask(project, { ...given, task:orch.briefOf({ ...given, brief:given.task || given.text }) }, by, session, passGen, passLineId, one?.picked || "", slot, hostFiles); }
        finally { slot?.release(); }
        if (session) orch.markDelegated(project, session);
        const next = session ? orch.takeHandoffGuidance(project, session, own) : "";
        return { ...added, ...(one ? { agent:one.agent, name:one.name } : {}), ...(next ? { next } : {}) };
      }
      case "stop": await orch.service.act(project, orch.lineOf(project, args.line).id, "stop"); return { ok:true };
      case "retry": return orch.retryLine(project, args, by, session, passGen, passLineId);
      case "wait": return orch.waitFor(project, args, signal, session);
      case "rate": {
        // Several at once: each finished Work was a turn of its own to rate.
        if (Array.isArray(args.rates)) {
          const rated = [], errors = [];
          for (const one of args.rates.slice(0, 30)) {
            try { rated.push(orch.rate(project, one || {}, by)); orch.usage("work-rate"); }
            catch (error) { errors.push({ line:String(one?.line || ""), work:String(one?.work || ""), error:clip(error?.message || String(error), 300) }); }
          }
          return { rated, ...(errors.length ? { errors } : {}) };
        }
        const rated = orch.rate(project, args, by); orch.usage("work-rate"); return rated;
      }
      case "review": {
        // A sub-Line it runs is the orchestrator's to accept (PE-1779). Elsewhere the person reviews unless they asked it to review for them.
        const target = orch.lineOf(project, args.line);
        if (own && !yes(own.front["review for you"]) && !(session && target.orchestratedBySlug === session && target.id !== session)) throw failure("PERSON_REVIEWS", "The person reviews these Runs themselves: it is not a Subtask you run. Rate them instead.", 403);
        const slug = target.id;
        if (args.work) await orch.service.act(project, slug, "review", { step:String(args.work), reviewed:args.reviewed !== false });
        else await orch.service.act(project, slug, "review-all");
        return { ok:true };
      }
      case "answer": { const answered = await orch.answerSubLine(project, session, args, bot); orch.usage("work-answer"); return answered; }
      case "todo": await orch.service.act(project, orch.lineOf(project, args.line).id, "todo", { todo:args.todo !== false }); return { ok:true };
      case "status": await orch.setLineStatus(project, args); return { ok:true };
      case "rename": await orch.rename(project, args); return { ok:true };
      case "rebuild-topics": {
        const parentIdentity = session ? orch.parentIdentityOf(project, session) : null;
        const guard = session ? () => orch.assertParentActive(project, session, parentIdentity, passGen, passLineId) : null;
        guard?.();
        if (!session && !args.agent) return orch.service.buildTopics(project, { rebuild:true });
        const choices = orch.service.presets.list();
        const preset = orch.assignmentPreset(args.agent || choices.jobs?.topics || choices.default);
        return orch.service.buildTopics(project, { rebuild:true, preset:preset.id, ...(guard ? { beforeLaunch:guard } : {}) });
      }
      default: throw failure("BAD_FUNCTION", `There is no function "${clip(name, 40)}". Send {"do":"help"} for the list.`);
    }
  }
  Object.assign(orch, { call });
}

module.exports = { addCall };
