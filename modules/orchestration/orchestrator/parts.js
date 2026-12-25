"use strict";
// Work divided into parts, each with an agent.
const AgentIndex = require("../../ratings/agent-index.js");
const ExperienceRating = require("../../../packages/shared/experience-rating.cjs");
const F = require("../../projects/format.js");
const { modelOf, priceModelOf } = require("../../../packages/shared/work-pricing.js");
const { failure, clip } = require("../../projects/store.js");
const { KINDS } = require("../../../packages/language/job-kind.js");
const ModelRule = require("../../ratings/model-rule.js");
const { allLines, isWork } = require("./words.js");
const { optionalScope, requireKind, storedKind } = require("./kinds.js");

function addParts(orch) {
  const optionalRole = value => {
    const role = String(value || "").trim().toLowerCase();
    if (role && !orch.ROLES.includes(role)) throw failure("BAD_ROLE", `role must be one of: ${orch.ROLES.join(", ")}.`);
    return role || "execution";
  };
  const namesNobody = args => /^(?:auto)?$/i.test(String(args?.agent || "").trim());
  const sameChoice = (a, b) => a.model === b.model && a.effort === b.effort;
  const choiceOf = (model, effort) => ({ model:AgentIndex.modelKey(model), effort:orch.setupEffort(effort) });
  const byGroup = (a, b) => a.key.localeCompare(b.key);
  const executionOrder = (a, b) => orch.byTime(a.free, b.free) || orch.byQuality(a.free, b.free) || a.free.busy - b.free.busy || byGroup(a, b);
  const decisionOrder = (a, b) => orch.byQuality(a.free, b.free) || executionOrder(a, b);

  function subAgents(project, session, kind, scope, role, selfHint = null, context = orch.planContext(project), recent = orch.autoRecent(project, Date.now())) {
    const targetScope = scope || "standard", worker = role === "execution";
    const scored = (presets, handoff, useWorker) => orch.scoredRows(presets, { kind, targetScope, context, recent, handoff, share:true, worker:useWorker })
      .map(r => ({ ...r, of:choiceOf(r.row.model, r.row.effort) }));
    const mine = selfAgent(project, session, selfHint);
    const self = mine ? scored([mine], 0, false)[0] : null;
    const listed = orch.agents().agents, rows = scored(listed.filter(a => !self?.p.id || a.id !== self.p.id), orch.HANDOFF_MINUTES, worker);
    const groups = new Map();
    for (const r of rows) {
      const key = `${r.of.model ? "model:" + r.of.model : "preset:" + r.p.id}\0${r.of.effort}`;
      if (!groups.has(key)) groups.set(key, { key, of:r.of, members:[] });
      groups.get(key).members.push(r);
    }
    const running = runningChoices(project, session);
    const active = new Set(running.map(r => r.work));
    const pending = [...(orch.reservations.get(slotOwner(project, session)) || [])].filter(r => !active.has(r.work));
    // Jobs on other tasks (other Lines and projects) on this computer. This coordinator's own run, and its child Works already counted
    // in `given`, are left out so nothing counts twice.
    const counted = new Set([...active, ...pending.map(r => r.work).filter(Boolean)]), here = `${project.id}/`;
    const elsewhere = orch.runningPresetCounts({ skip:(key, run) => {
      if (!String(key).startsWith(here)) return false;
      const line = String(key).slice(here.length);
      return (session && line === session) || counted.has(workKey(line, run.stepId));
    } });
    for (const g of groups.values()) {
      g.free = g.members.filter(r => !r.out).sort((a, b) => orch.byTime(a, b) || a.busy - b.busy || orch.byId(a, b))[0] || null;
      // given: this coordinator's parts on the model (nextOnLine's ON_LINE_EACH reads only these); elsewhere: its jobs on other tasks.
      g.given = running.filter(x => g.members.some(r => r.p.id === x.preset) || (g.of.model && sameChoice(x.of, g.of))).length
        + pending.filter(r => r.key === g.key || g.members.some(member => member.p.id === r.preset)).length;
      g.elsewhere = elsewhere.ofAll(g.members.map(r => r.p));
    }
    return { self, rows, groups:[...groups.values()].filter(g => !self?.of.model || !sameChoice(g.of, self.of)), presets:listed.length, scope:targetScope };
  }
  // The coordinator running now, also when it runs on no saved agent or is launching before stateOf refreshes.
  function selfAgent(project, session, hint = null) {
    if (hint?.preset) {
      const base = orch.presetRow(hint.preset);
      return base && { ...base, model:hint.model || base.model, effort:hint.effort || base.effort };
    }
    const saved = orch.selfPreset(project, session, hint?.stepId || "");
    if (saved || !session) return saved;
    try {
      const now = orch.selfWork(project, session, hint?.stepId || "");
      if (now?.agent) return { id:"", name:now.savedAgent || now.agent, runner:now.agent, model:priceModelOf(now) || hint?.model || "", effort:orch.effortOf(now, hint?.effort || "") };
    } catch {}
    const runner = String(hint?.agent || "").replace(/^@/, "").toLowerCase();
    return runner ? { id:"", name:runner, runner, model:hint?.model || "", effort:hint?.effort || "" } : null;
  }
  const childrenOf = (project, session) => session ? allLines(orch.stateOf(project)).filter(l => l.orchestratedBySlug === session) : [];
  const slotOwner = (project, session) => `${project.id}\0${session}`;
  const workKey = (line, work) => `${line}\0${work}`;
  const runningChoices = (project, session) => childrenOf(project, session).flatMap(l => l.stations
    .filter(s => isWork(s) && s.state === "active")
    .map(s => ({ preset:s.savedAgentId || "", of:choiceOf(modelOf(s), orch.effortOf(s)), work:workKey(l.id, s.id) })));
  function reservePart(project, session, pick, preset = "") {
    if (!session || (!pick?.group && !preset)) return null;
    const owner = slotOwner(project, session);
    if (!orch.reservations.has(owner)) orch.reservations.set(owner, new Set());
    const slots = orch.reservations.get(owner), slot = { key:pick?.group?.key, preset, work:null };
    slots.add(slot);
    return {
      assigned:(line, work) => { slot.work = workKey(line, work); },
      release:() => {
        slots.delete(slot);
        if (!slots.size) orch.reservations.delete(owner);
      },
    };
  }

  function subChoices({ self, groups, scope }, role, used = new Map(), without = null) {
    // A model running a job anywhere (a part of this coordinator or another task) is not given a new part: SUB.each is 1.
    const free = groups.filter(g => g.free && g.given + (g.elsewhere || 0) + (used.get(g.key) || 0) < orch.SUB.each && (!without || !sameChoice(g.of, without)));
    if (!self) return { list:[], trials:[], why:"PenEcho does not know your own record, so it cannot tell who fits." };
    const ownQuality = self.row.qualityPoints;
    if (role === "decision") {
      const list = free.filter(g => scope !== "guided" && g.free.row.provenKind && g.free.row.qualityPoints > ownQuality).sort(decisionOrder);
      return { list, trials:[], why:"No free agent is rated above you for this kind of work." };
    }
    const eligible = free.filter(g => g.free.row.qualified);
    const best = Math.max(...eligible.map(g => g.free.row.qualityPoints));
    // M15 points sit around the overall average P (about 70): the floor is "not clearly below average", at most SUB.minimum.
    const minimum = Math.min(orch.SUB.minimum, (self.row.average ?? 100 * ExperienceRating.BASELINE_P) - orch.SUB.near);
    const floor = Math.max(minimum, ownQuality - orch.SUB.near, best - orch.SUB.near);
    const list = eligible.filter(g => g.free.row.qualityPoints >= floor).sort(executionOrder);
    const trials = scope === "heavy" ? [] : free.filter(({ free:{ row } }) =>
      row.qualityPoints >= minimum && row.comparable <= orch.SUB.few && row.poor < 2 &&
      (scope !== "standard" || !row.lightOnly || (row.lightRated >= 3 && row.lightAvg >= 4)))
      .filter(g => !list.includes(g)).sort(executionOrder);
    return { list, trials, why:"No comparable free agent is expected to finish this work sooner with briefing and review." };
  }
  const withoutHandoff = r => r.row.effectiveMinutes / r.row.quality;
  const batchMinutes = (self, delegated) => orch.HANDOFF_MINUTES * delegated.length + Math.max(self, ...delegated);
  // A decide batch contains independent parts. Include explicitly kept parts on its self path and briefed named parts on its delegated path.
  function assignParts(project, session, parts, { without = null, trial = true } = {}) {
    const seen = new Map(), used = new Map(), moves = new Map();
    let context, recent;
    const jobs = parts.filter(part => namesNobody(part) || part.agent === "self" || String(part.brief || "").trim())
      .map(part => {
        const kind = requireKind(part.kind), scope = optionalScope(part.scope) || "standard", role = optionalRole(part.role);
        const key = `${kind}\0${scope}\0${role}`;
        context ||= orch.planContext(project);
        recent ||= orch.autoRecent(project, Date.now());
        if (!seen.has(key)) seen.set(key, subAgents(project, session, kind, scope, role, null, context, recent));
        const setup = seen.get(key);
        return { part, kind, role, setup, unnamed:namesNobody(part), existing:setup.rows.find(r => r.p.id === part.agent) };
      });
    // Named handoffs keep the caller’s choice but occupy capacity for unnamed parts in the same batch.
    for (const job of jobs.filter(j => j.existing)) {
      const group = job.setup.groups.find(g => g.members.includes(job.existing));
      if (group) used.set(group.key, (used.get(group.key) || 0) + 1);
    }
    const choices = job => subChoices(job.setup, job.role, used, without);
    const assign = (job, group, picked) => {
      used.set(group.key, (used.get(group.key) || 0) + 1);
      moves.set(job.part, { part:job.part, agent:group.free.p.id, name:group.free.p.name, group, picked });
    };
    // The models set for a part's kind in Settings → Models come first, in the person's order (ModelRule.pickInOrder): a model running
    // a job, or given a part earlier in this batch, is passed for the next free one. The coordinator itself is never given a part.
    const roles = orch.service.workflows?.getRoles?.() || {};
    const runBusy = orch.runningPresetCounts(), batch = new Map();
    const take = id => batch.set(id, (batch.get(id) || 0) + 1);
    for (const job of jobs.filter(j => j.existing)) take(job.existing.p.id);
    const busyNow = r => runBusy(r.p) + (batch.get(r.p.id) || 0);
    const listKept = new Map();
    const assignListed = (job, row) => {
      take(row.p.id);
      const group = job.setup.groups.find(g => g.members.includes(row)) || null;
      if (group) used.set(group.key, (used.get(group.key) || 0) + 1);
      moves.set(job.part, { part:job.part, agent:row.p.id, name:row.p.name, group, picked:job.role, from:"role" });
    };
    for (const job of jobs.filter(j => j.unnamed)) {
      const roleId = orch.KIND_TO_WORKFLOW_ROLE[job.kind] || "";
      const list = roleId ? orch.roleListOf(roles, roleId) : { ids:[] };
      if (!list.ids.length) continue;
      const self = job.setup.self;
      const isSelf = r => Boolean(self && ((self.p.id && r.p.id === self.p.id) || (self.of.model && sameChoice(r.of, self.of))));
      const rows = list.ids.map(id => job.setup.rows.find(r => r.p.id === id)).filter(Boolean);
      const others = rows.filter(r => !isSelf(r)), ready = others.filter(r => !r.out && (!without || !sameChoice(r.of, without)));
      if (job.role === "decision") {
        // A decision goes to the first listed model rated above the coordinator; with none, the band rule below.
        const above = self ? ready.find(r => r.row.qualityPoints > self.row.qualityPoints) : null;
        if (above) assignListed(job, above);
        continue;
      }
      if (ready.length) { assignListed(job, ModelRule.pickInOrder(ready, busyNow)); continue; }
      const selfListed = Boolean(self && ((self.p.id && list.ids.includes(self.p.id)) || rows.some(isSelf)));
      if (selfListed && !others.length) listKept.set(job.part, `You are the model set for ${orch.roleLabel(list.from)} in Settings → Models, so this part is yours. Do it yourself, or name an agent if the person asked for others.`);
    }
    for (const job of jobs.filter(j => j.unnamed && j.role === "decision" && !moves.has(j.part))) {
      const [pick] = choices(job).list;
      if (pick) assign(job, pick, "decision");
    }
    const execution = jobs.filter(j => j.role === "execution" && j.setup.self);
    const open = execution.filter(j => j.unnamed && !moves.has(j.part) && !listKept.has(j.part));
    const trials = trial ? open.filter(j => j.part.trialSafe === true && j.part.independent !== false)
      .flatMap(job => choices(job).trials.map(group => ({ job, group }))) : [];
    const delegated = execution.filter(j => j.existing).map(j => withoutHandoff(j.existing));
    for (const job of execution) {
      const move = moves.get(job.part);
      if (move?.from === "role") delegated.push(withoutHandoff(job.setup.rows.find(r => r.p.id === move.agent)));
    }
    let self = execution.filter(j => !j.existing && moves.get(j.part)?.from !== "role").reduce((sum, job) => sum + withoutHandoff(job.setup.self), 0);
    if (trials.length && orch.dice() < orch.SUB.trial) {
      const { job, group } = trials.sort((a, b) => executionOrder(a.group, b.group))[0];
      assign(job, group, "trial");
      self -= withoutHandoff(job.setup.self);
      delegated.push(withoutHandoff(group.free));
    }
    while (true) {
      const current = batchMinutes(self, delegated);
      let best = null;
      for (const job of open) {
        if (moves.has(job.part)) continue;
        const remaining = self - withoutHandoff(job.setup.self);
        for (const group of choices(job).list) {
          const time = withoutHandoff(group.free), gain = current - batchMinutes(remaining, [...delegated, time]);
          if (gain > 0 && (!best || gain > best.gain || (gain === best.gain && executionOrder(group, best.group) < 0))) {
            best = { job, group, remaining, gain, time };
          }
        }
      }
      if (!best) break;
      assign(best.job, best.group, "execution");
      self = best.remaining;
      delegated.push(best.time);
    }
    return jobs.filter(j => j.unnamed).map(j => moves.get(j.part) ||
      { part:j.part, kept:listKept.get(j.part) || `${choices(j).why} Do it yourself, or name an agent if the person asked for others.` });
  }

  const ROUTING_GUIDANCE = "Consult a higher-rated agent for hard decisions. Delegate independent parts to comparable or stronger agents when the split is expected to finish sooner, including briefing and review. Start independent parts together and run dependent parts in order. Keep parts with no suitable assignment. Explain in one sentence how the route meets the quality needed and finishes sooner, or why it needs a stronger decision.";
  function subNow(project, session, kind, selfHint = null) {
    const context = orch.planContext(project), recent = orch.autoRecent(project, Date.now());
    const choices = role => subChoices(subAgents(project, session, kind, "standard", role, selfHint, context, recent), role);
    const up = choices("decision").list[0]?.free.p.name;
    const offered = orch.agents().agents, presets = offered.length;
    // The models set for this kind in Settings → Models take its parts in that order (assignParts), so the brief names them.
    const roleId = orch.KIND_TO_WORKFLOW_ROLE[kind] || "";
    const list = roleId ? orch.roleListOf(orch.service.workflows?.getRoles?.() || {}, roleId) : { ids:[] };
    if (list.ids.length) {
      const own = selfAgent(project, session, selfHint);
      const names = list.ids.filter(id => !own?.id || id !== own.id).map(id => offered.find(a => a.id === id)?.name).filter(Boolean);
      const execution = names.length ? `Models set for ${orch.roleLabel(list.from)}: ${names.join(", ")} (in this order)`
        : `the model set for ${orch.roleLabel(list.from)} is you, so it stays with you`;
      return `For ${kind} work now. Decision: ${up ? `${up} is rated above you` : "nobody free is rated above you"}. Execution: ${execution}.`;
    }
    const exec = choices("execution");
    const down = exec.list.slice(0, 2).map(g => g.free.p.name).join(", ");
    const tried = exec.trials[0]?.free.p.name;
    const available = !down && presets ? ` ${presets} delegated ${presets === 1 ? "preset is" : "presets are"} available in agents when the person asks for specific, multiple, or all agents.` : "";
    const execution = down ? `${down} may shorten an independent split`
      : presets ? "nobody free fits auto-pick, so it stays with you" : "nobody free fits, so it stays with you";
    const trial = tried ? ` ${tried} can trial on an independent, easy-to-verify part marked trialSafe:true.` : "";
    return `For ${kind || "general"} work now. Decision: ${up ? `${up} is rated above you` : "nobody free is rated above you"}. Execution: ${execution}.${available}${trial}`;
  }

  const PLAN_DEFAULT_LIMIT = 6;
  function plan(project, { kind = "", scope = "", role = "", all = false, limit = 0 } = {}, session = "") {
    kind = storedKind(kind);
    role = optionalRole(role);
    const targetScope = optionalScope(scope) || "standard", setup = subAgents(project, session, kind, targetScope, role);
    const { self, rows } = setup, { list, trials } = subChoices(setup, role);
    const recommended = list.map(g => g.free), testing = trials.map(g => g.free);
    const ordered = [...(self ? [self] : []), ...recommended, ...testing,
      ...rows.filter(r => !recommended.includes(r) && !testing.includes(r)).sort((a, b) => Boolean(a.out) - Boolean(b.out) || orch.byQuality(a, b) || orch.byId(a, b))];
    const showAll = all === true || all === "true" || all === 1;
    const cap = showAll ? Infinity : Number(limit) > 0 ? Math.min(100, Math.round(Number(limit))) : PLAN_DEFAULT_LIMIT;
    const shown = ordered.slice(0, cap + Number(Boolean(self)));
    const more = ordered.length - shown.length;
    const output = shown.map(r => {
      const { agent, name, runner, model, effort, works, scored, score, tierScore, qualityPoints, kindBasis, provenScope, lightOnly,
        medianMinutes, exactTimingSamples, timingBasis, timingSamples, effectiveMinutes, handoffMinutes, qualityAdjustedMinutes } = r.row;
      const you = r === self;
      const fit = you ? "self" : recommended.includes(r)
        ? role === "execution" && orch.byTime(r, self) >= 0 ? "parallel" : role
        : testing.includes(r) ? "trial" : "none";
      return { agent, name, runner, model, effort, you, works, scored, score:orch.round(score, 1), tierScore:orch.round(tierScore), qualityPoints:orch.round(qualityPoints),
        kindBasis, provenScope, lightOnly, medianMinutes:orch.round(medianMinutes), exactTimingSamples, timingBasis, timingSamples,
        effectiveMinutes:orch.round(effectiveMinutes), handoffMinutes, qualityAdjustedMinutes:orch.round(qualityAdjustedMinutes), busy:r.busy, out:r.out, fit };
    });
    return { kind:kind || "all kinds", scope:targetScope, role, days:orch.ROUTE_DAYS, more, agents:output,
      note:`qualityAdjustedMinutes = effectiveMinutes ÷ (qualityPoints / 100) + handoffMinutes. timingBasis explains the duration estimate. fit shows whether a route is recommended, needs a parallel makespan check, or is eligible for a trial.${more ? " Pass all:true for every agent." : ""}` };
  }
  // route and its parts must agree, so a session card never reports a handoff the plan did not have.
  function decide(project, session, { route, why = "", parts = [], kind, scope } = {}, by = "") {
    if (!session) throw failure("NOT_SESSION", "Only an orchestrator's own run records its route.", 403);
    if (!orch.ROUTES.includes(route)) throw failure("BAD_ROUTE", "route is self (you do all of it), delegate (another agent owns it) or split (parts go to different owners).");
    const words = clip(String(why || "").replace(/\s+/g, " ").trim(), 400);
    if (!words) throw failure("NO_WHY", "Explain in why, in one sentence, how the route meets the quality needed and finishes sooner, or why it needs a stronger decision.");
    const offered = new Map(orch.agents().agents.map(a => [a.id, a])), list = (Array.isArray(parts) ? parts : []).filter(Boolean).slice(0, 20);
    for (const part of list) if (part.agent && part.agent !== "self" && !offered.has(part.agent)) throw failure("BAD_AGENT", "Each part's agent is \"self\" or a preset returned by agents.");
    const ownerOf = part => part.agent && part.agent !== "self" ? part.agent : "self";
    const owners = new Set(list.map(ownerOf)), others = list.filter(part => ownerOf(part) !== "self").length;
    if (route === "self" && others) throw failure("BAD_ROUTE", "A self route keeps every part. Use delegate or split when another agent owns one.");
    if (route === "delegate" && (!others || others !== list.length)) throw failure("BAD_ROUTE", "A delegate route gives its parts to other agents; name each with its agent. Use split when you keep a part.");
    if (route === "split" && (list.length < 2 || owners.size < 2 || !others)) throw failure("BAD_ROUTE", "A split route has two or more parts with different owners, at least one of them another agent.");
    const topKind = kind !== undefined ? requireKind(kind) : "";
    const topScope = optionalScope(scope);
    const normalizedParts = list.map(part => {
      const partKind = part.kind != null && String(part.kind).trim() !== "" ? requireKind(part.kind) : "";
      if (!partKind) throw failure("BAD_KIND", `Each part (task) needs its own kind: ${KINDS.join(", ")}.`);
      const partScope = optionalScope(part.scope);
      return { ...part, kind:partKind, ...(partScope ? { scope:partScope } : {}) };
    });
    if (!normalizedParts.length && !topKind) throw failure("BAD_KIND", `Include parts with each task's kind (or kind for a single self task): ${KINDS.join(", ")}.`);
    const said = normalizedParts.map(part => `${clip(String(part.task || "").replace(/\s+/g, " ").trim(), 60) || "a part"} → ${ownerOf(part) === "self" ? "you" : offered.get(part.agent).name}`).join("; ");
    orch.service.writeDoc(project, session, F.setFront(orch.service.readDoc(project, session), { route, "route why":words, "route parts":said ? clip(said, 600) : null }));
    const selfParts = normalizedParts.filter(part => ownerOf(part) === "self");
    const selfKind = selfParts[0]?.kind || (route === "self" ? topKind : "");
    // Self-reported difficulty: allow light/standard, never self-proclaimed heavy (objective split/diff or user chip can still raise it).
    const rawSelfScope = selfParts[0]?.scope || (route === "self" ? topScope : "");
    const selfScope = rawSelfScope && rawSelfScope !== "light" ? "standard" : rawSelfScope;
    if (selfKind) {
      let now = null;
      try {
        const works = orch.lineOf(project, session).stations.filter(isWork);
        now = works.findLast(s => s.state === "active") || works.at(-1) || null;
      } catch {}
      if (now) {
        orch.record({
          project:project.id, line:session, work:now.id, kind:selfKind, kindSource:"decide", route,
          ...(selfScope ? { scope:selfScope, scopeSource:"self" } : {}),
          preset:now.savedAgentId || "", presetName:now.savedAgent || "", agent:now.agent || "",
          model:modelOf(now) || "", effort:now.picked?.effort || now.selected?.effort || "", by,
        });
      }
    }
    orch.service.changed(project, null, { routed:true });
    orch.service.onChange?.(project.id);
    return { route, why:words, parts:normalizedParts.length, delegated:others };
  }
  Object.assign(orch, { optionalRole, namesNobody, choiceOf, subAgents, reservePart, assignParts, ROUTING_GUIDANCE, subNow, plan, decide });
}

module.exports = { addParts };
