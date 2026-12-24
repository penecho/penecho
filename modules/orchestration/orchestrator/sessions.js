"use strict";
// Jobs that run or ran, and which Lines they made.
const F = require("../../projects/format.js");
const LINE_STATUS = require("../../../packages/shared/line-status.js");
const { clip } = require("../../projects/store.js");
const { HELPER_PATH } = require("../../agents/orch-call.js");
const { AUTO_PRESET, allLines, isWork, yes } = require("./words.js");
const { isReviewWork, resolvedWorkKind, storedKind } = require("./kinds.js");

function addSessions(orch) {
  function sessions(project, snapshot = null) {
    // Each Line file's front matter comes from the current cached state's parsed topics when available (avoiding
    // 1,600+ redundant file lookups per call), falling back to service.parsedDoc for mocks or uncached lines.
    const currentState = snapshot?.state || orch.stateOf(project);
    const lines = allLines(currentState);
    const cachedEntry = snapshot || (orch.service.states instanceof Map ? orch.service.states.get(project.id) : null);
    const cachedFronts = cachedEntry && (cachedEntry.state === currentState || cachedEntry.whole?.state === currentState) && Array.isArray(cachedEntry.topics)
      ? new Map(cachedEntry.topics.map(t => [t.slug, t.doc?.front || {}]))
      : null;
    const fronts = new Map(lines.map(l => {
      if (cachedFronts && cachedFronts.has(l.id)) return [l.id, cachedFronts.get(l.id)];
      try { return [l.id, orch.service.parsedDoc(project, l.id).front]; } catch { return [l.id, {}]; }
    }));
    const parents = F.orchestratorParents(fronts);
    const childrenByParent = new Map();
    for (const x of lines) {
      const parent = parents.get(x.id);
      if (!parent || parent === x.id) continue;
      const list = childrenByParent.get(parent);
      if (list) list.push(x); else childrenByParent.set(parent, [x]);
    }
    const held = new Map();
    for (const [key, run] of orch.service.localRunEntries()) {
      if (!held.has(key)) held.set(key, []);
      held.get(key).push(run);
    }
    function activity(l) {
      const runs = held.get(orch.service.key(project, l.id)) || [];
      const reviewing = LINE_STATUS.lineReviewing(l);
      const progress = runs.find(r => r.now)?.now || l.stations.find(s => s.state === "active" && s.now)?.now;
      const lastActivityAt = Math.max(l.lastActivityAt || 0, orch.service.activity?.lastAtOf ? orch.service.activity.lastAtOf(project, l.id) : orch.service.activity.load(project, l.id).rows.at(-1)?.at || 0, ...runs.map(r => r.heardAt || r.started || 0));
      return { lastActivityAt, canStop:runs.some(r => !r.stopping) || reviewing, ...(reviewing ? { reviewing:true } : {}), ...(l.running && progress && progress !== "Working" ? { progress:clip(progress, 300) } : {}) };
    }
    const recordsByWork = new Map(orch.recordsOf(project).map(r => [`${r.line}\0${r.work}`, r]));
    const reason = l => ["stopped", "waiting"].includes(l.status) && fronts.get(l.id)?.why ? { why:fronts.get(l.id).why } : {};
    const workOf = (line, s) => {
      const r = recordsByWork.get(`${line.id}\0${s.id}`), isReview = isReviewWork(s, r);
      const kind = resolvedWorkKind(line, s, r);
      return { work:s.id, label:s.label, ...(kind ? { kind } : {}), agent:s.agent, savedAgent:s.savedAgent || "", state:s.state, reviewed:Boolean(s.reviewed),
        ...(s.off ? { off:s.off } : {}),
        ...(s.stopWhy ? { stopWhy:s.stopWhy } : {}),
        ...(!isReview && s.orchScore ? { score:s.orchScore, note:s.orchNote || "", scoredAt:s.orchScoredAt || "", by:s.orchBy || "" } : {}) };
    };
    return lines.filter(l => yes(fronts.get(l.id).orchestrator)).map(l => {
      const front = fronts.get(l.id), ref = front.id || "", works = l.stations.filter(isWork), last = [...works].reverse().find(s => s.state === "done" && s.out);
      // A report from an earlier Work is named as such, and a Work stopped before it reported says so, instead of reading as this job's answer (PE-639).
      const newest = works.at(-1), earlier = last && newest && newest.id !== last.id ? { reportLabel:last.label || last.id } : {};
      const settled = ["ready", "landed"].includes(LINE_STATUS.lineState(l)) && !LINE_STATUS.lineWorking(l) && !LINE_STATUS.lineNeedsYou(l) && !LINE_STATUS.nextToReview(l);
      const cut = !l.running && !l.archived && !l.closed && !settled && newest?.state === "off" && newest.off === "stopped" && newest.reviewed !== true
        ? { stoppedWork:newest.label || newest.id } : {};
      const children = childrenByParent.get(l.id) || [];
      const waitingOn = new Map();
      if (l.running) for (const wait of orch.waits) {
        if (wait.project === project.id && wait.session === l.id) for (const target of wait.pending) waitingOn.set(target.line, target);
      }
      const route = orch.ROUTES.includes(front.route) ? { route:front.route, routeWhy:front["route why"] || "", ...(front["route parts"] ? { routeParts:front["route parts"] } : {}) } : {};
      // What PenEcho Auto took the job to be and why it started this agent (autoPreset).
      const auto = front["auto agent"] ? { auto:{ kind:storedKind(front["auto kind"]), from:front["auto from"] || "", why:front["auto why"] || "" } } : {};
      const reviewed = works.findLast(s => s.review && !s.review.ignored && (s.review.score || s.review.verdict));
      const unsentAsk = !works.length ? l.stations.find(s => s.kind === "ask" && s.unsent) : null;
      const unsentPreset = unsentAsk?.savedAgentId || "";
      const unsentAgent = unsentPreset && unsentPreset !== AUTO_PRESET ? (orch.service.presets?.get(unsentPreset)?.agent || "") : "";
      const ownReason = unsentAsk && front.why === F.NOT_SENT ? {} : reason(l);
      // When the job was handed over, which is when one kept for later was started: the page keeps the jobs under way in this order.
      const made = madeBy([l, ...children]);
      const askedAt = F.labelTime(l.stations.find(s => s.kind === "ask" && !s.unsent)?.when) || l.createdAt || 0;
      return { line:l.id, ref, title:l.title, status:l.status, askedAt, ...(front["orchestrator request"] ? { requestId:front["orchestrator request"] } : {}), ...(front["attached browser"] ? { browserAttached:true } : {}), ...ownReason, ...route, ...auto, ...(unsentAsk ? { unsent:true, unsentStep:unsentAsk.id, ...(unsentPreset ? { unsentPreset } : {}) } : {}), ...(reviewed ? { ...(reviewed.review.score ? { reviewScore:reviewed.review.score } : {}), ...(reviewed.review.verdict ? { reviewVerdict:reviewed.review.verdict } : {}) } : {}), ...activity(l), ...(waitingOn.size ? { waitingOn:[...waitingOn.values()] } : {}), running:Boolean(l.running), archived:Boolean(l.archived), agent:l.agent || unsentAgent || "", reviewForYou:yes(front["review for you"]), updatedAt:l.updatedAt || 0,
        ...(last ? { report:clip(String(last.out), 600), reportWork:last.id, ...earlier } : {}), ...cut, ...(l.questions?.length ? { questions:l.questions.map(q => q.text) } : {}),
        ...(made.length ? { made } : {}),
        lines:children.map(x => ({ line:x.id, ref:x.code || "", title:x.title, status:x.status, ...reason(x), ...activity(x), running:Boolean(x.running), archived:Boolean(x.archived), works:x.stations.filter(isWork).map(s => workOf(x, s)) })) };
    }).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  // What a Line's Works made that a person opens, newest first, for its session's card: what they drew and what their results point to
  // (work-outputs.js). Plain pictures and links to other Lines stay on the Works.
  const MADE_MOST = 24;
  function madeBy(lines) {
    const made = new Map();
    for (const l of lines) for (const s of [...l.stations].reverse()) {
      if (!isWork(s) || s.state === "todo" || s.off === "discarded") continue;
      for (const o of [...(s.pictures || []).map(pic => ({ kind:"drawn", path:pic.path, title:pic.title })), ...(s.outputs || []).filter(o => o.kind !== "picture" && o.kind !== "line")]) {
        if (made.size < MADE_MOST && !made.has(o.path)) made.set(o.path, { kind:o.kind, path:o.path, ...(o.title ? { title:o.title } : {}), ...(o.code ? { code:true } : {}), line:l.id, step:s.id });
      }
    }
    return [...made.values()];
  }
  // An Orchestrator Line, or a regular Line where a Work was sent to the Orchestrator: its pass works and its sub-lines are its own.
  function isOrchestrator(project, slug) {
    try { return F.orchestratorHost(F.parseLine(orch.service.readDoc(project, slug)).front); } catch { return false; }
  }
  function isWaiting(project, slug) {
    const pid = typeof project === "string" ? project : project?.id;
    if (!pid || !slug) return false;
    for (const wait of orch.waits) if (wait.project === pid && wait.session === slug) return true;
    const proj = typeof project === "object" && project?.docsPath ? project : orch.service.store?.projects?.find(p => p.id === pid);
    if (proj && isOrchestrator(proj, slug) && orch.service.activeChildrenOf?.(proj, slug, null, { includeExternal:true })?.length > 0) return true;
    return false;
  }
  function isWaitGrace(project, slug, now = Date.now()) {
    const pid = typeof project === "string" ? project : project?.id;
    if (!pid || !slug) return false;
    orch.pruneWaitGrace(now);
    const key = `${pid}/${slug}`;
    const recent = orch.lastWaitAt.get(key) || 0;
    if (recent && now - recent < orch.WAIT_GRACE_MS) return true;
    if (recent) orch.lastWaitAt.delete(key);
    return false;
  }
  function passFor(project, slug) {
    const key = `${project.id}/${slug}`;
    // Always reload & complete any pending legacy gen-0 migration strictly BEFORE allocating/ensuring a generation fence,
    // so preparing a launch after a recovered passes.json EIO never bumps generations.json ahead of passes.json.
    orch.loadPasses({ strict:true });
    const latestGen = orch.ensureSessionGen(project, slug);
    const reloaded = orch.passOf.get(key);
    if (reloaded && (orch.passes.get(reloaded)?.gen || 0) >= latestGen) return reloaded;
    let lineId = "";
    try { lineId = F.parseLine(orch.service.readDoc(project, slug)).front.id || ""; } catch {}
    const pass = orch.signPass({ projectId:project.id, slug, gen:latestGen, lineId });
    const entry = { projectId:project.id, slug, gen:latestGen, ...(lineId ? { lineId } : {}) };
    // Persist bounded passes (pruning older generations for this Line) BEFORE caching or handing it to an agent.
    orch.writeBoundedPasses(pass, entry);
    for (const [token, held] of [...orch.passes.entries()]) {
      if (held.projectId === project.id && held.slug === slug) orch.passes.delete(token);
    }
    orch.passOf.set(key, pass);
    orch.passes.set(pass, entry);
    return pass;
  }
  orch.base = "";
  const urlOf = () => {
    const draw = orch.service.drawEnv?.()?.PENECHO_DRAW_URL || "";
    return orch.base || (draw ? draw.replace(/\/api\/draw$/, "/api/lines/orchestrate") : "");
  };
  // Only an orchestrator Line's run is given these. Not *TOKEN*: Codex leaves such names out of the environment its commands get.
  function env(project, slug, doc) {
    if (!yes(doc?.front?.orchestrator) || orch.isPart(doc.front) || !urlOf()) return null;
    return { PENECHO_ORCH_URL:urlOf(), PENECHO_ORCH_PASS:passFor(project, slug), PENECHO_ORCH_ENDPOINT:orch.endpointFile, PENECHO_ORCH_HELPER:HELPER_PATH, PENECHO_ORCH_PROOF_KEY:orch.orchToken, PENECHO_ORCH_INSTANCE:orch.instanceId };
  }
  // The orchestrator's Line when it gave this Work out, so its agent is told it does one part; null for what the person asked themselves.
  function assignedBy(project, slug, work) {
    const r = orch.recordsOf(project).find(x => x.line === slug && x.work === work);
    if (!r?.by) return null;
    let front;
    try { front = orch.service.parsedDoc(project, slug).front; } catch { return null; }
    return yes(front.orchestrator) && !orch.isPart(front) ? null : { line:front["orchestrated by slug"] || "" };
  }
  Object.assign(orch, { sessions, isOrchestrator, isWaiting, isWaitGrace, urlOf, env, assignedBy });
}

module.exports = { addSessions };
