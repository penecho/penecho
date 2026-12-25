"use strict";
// Lines made for the parts: created, started, rated and tried again.
const F = require("../../projects/format.js");
const { modelOf } = require("../../../packages/shared/work-pricing.js");
const L = require("../../projects/layout.js");
const { failure, clip } = require("../../projects/store.js");
const { scoreOf, normalizeVerdict } = require("../orch-review.js");
const { ORCH_VIA, blockingToolQuestion, isWork } = require("./words.js");
const { implicitWorkKind, inheritedKind, isReviewWork, optionalScope, requireKind, resolvedWorkKind, storedKind } = require("./kinds.js");
const { FINDING_KINDS, scoreIn } = require("./scores.js");

function addSubLines(orch) {
  // ---------- Doing ----------
  function parentIdentityOf(project, session) {
    if (!session) return null;
    if (!orch.service.isLine(project, session)) throw failure("PARENT_STOPPED", "The parent orchestrator no longer exists.", 409);
    const parentDoc = F.parseLine(orch.service.readDoc(project, session));
    return {
      startGen: orch.ensureSessionGen(project, session),
      lineId: parentDoc.front.id || "",
      created: parentDoc.front.created || "",
    };
  }
  function assertParentActive(project, session, identity, passGen = null, passLineId = "") {
    if (!session) return;
    if (!orch.service.isLine(project, session)) {
      throw failure("PARENT_STOPPED", "The parent orchestrator was deleted or stopped.", 409);
    }
    const curGen = orch.sessionGenOf(project, session);
    if (!identity || curGen !== identity.startGen || curGen <= 0) {
      throw failure("PARENT_STOPPED", "The parent orchestrator was stopped.", 409);
    }
    if (passGen !== null && passGen < curGen) {
      throw failure("PARENT_STOPPED", "The parent orchestrator was stopped.", 409);
    }
    if (orch.service.isStoppingLine?.(project, session)) {
      throw failure("PARENT_STOPPED", "The parent orchestrator was stopped.", 409);
    }
    let parentDoc;
    try {
      parentDoc = F.parseLine(orch.service.readDoc(project, session));
    } catch {
      throw failure("PARENT_STOPPED", "The parent orchestrator is no longer available.", 409);
    }
    if (!F.orchestratorHost(parentDoc.front) || L.ARCHIVED.has(parentDoc.status) || parentDoc.front["archive pending"]) {
      throw failure("PARENT_STOPPED", "The parent orchestrator is no longer active.", 409);
    }
    if ((identity.lineId && (parentDoc.front.id || "") !== identity.lineId)
      || (passLineId && (parentDoc.front.id || "") !== passLineId)
      || (identity.created && (parentDoc.front.created || "") !== identity.created)) {
      throw failure("PARENT_STOPPED", "The parent orchestrator was replaced after deletion.", 409);
    }
    if (parentDoc.status === "stopped" && !orch.service.heldWorks?.(project, session)?.length) {
      throw failure("PARENT_STOPPED", "The parent orchestrator was stopped.", 409);
    }
  }
  async function createLine(project, args, by = "", session = "", passGen = null, passLineId = "", picked = "", slot = null, botFiles = []) {
    const parentIdentity = session ? parentIdentityOf(project, session) : null;
    const guard = session ? () => assertParentActive(project, session, parentIdentity, passGen, passLineId) : null;
    guard?.();
    const task = clip(String(args.task || args.text || ""), 100000).trim();
    if (!task) throw failure("EMPTY", "Say what the task is in task.");
    const preset = orch.assignmentPreset(args.agent);
    const kind = requireKind(args.kind);
    const scope = optionalScope(args.scope);
    // A sub-line runs where its parent Orchestrator runs: the same code folder and branch, so its Work is beside the job it serves.
    let chosen, parentWorkId = "";
    if (!session) {
      // branch:"new": a branch of its own from the trunk, as New branch in the box does.
      chosen = args.branch === "new" ? await orch.service.placeChosen(project, { newFrom:await orch.service.refreshTrunk(project) }) : {};
    } else {
      const parentDoc = F.parseLine(orch.service.readDoc(project, session));
      const open = parentDoc.steps.filter(w => F.AGENT_LIKE(w) && !w.done && !w.off);
      const held = new Set((orch.service.heldWorks?.(project, session) || []).map(run => run.stepId));
      const running = open.filter(w => held.has(w.id));
      const owners = running.length ? running : open;
      if (owners.length === 1) parentWorkId = owners[0].id;
      const hasProjectCode = Boolean(orch.service.codePath?.(project));
      const parentOffMain = String(parentDoc.front.git || "").toLowerCase() === "no"
        || (hasProjectCode && !parentDoc.front.code && !parentDoc.front.branch && !parentDoc.front["new branch from"]);
      if (parentOffMain) {
        if (args.branch === "new") throw failure("NO_BRANCH", "This Orchestrator is running Off main (no Git), so Subtasks cannot create a new branch.", 409);
        chosen = { offMain:true };
      } else if (!orch.service.inFolder) {
        chosen = {};
      } else {
        const parentFolder = parentDoc.front.code ? orch.service.folderMatch(project, parentDoc.front.code) : "";
        const g = orch.service.inFolder(project, parentFolder);
        const trunk = await orch.service.refreshTrunk(g);
        const parentBranch = String(parentDoc.front.branch || parentDoc.front["new branch from"] || orch.service.lineBranch(g, parentDoc) || "").trim();
        if (args.branch === "new") {
          chosen = await orch.service.placeChosen(project, { newFrom:parentBranch || trunk, ...(parentFolder ? { folder:parentFolder } : {}) });
        } else {
          chosen = await orch.service.placeChosen(project, { ...(parentBranch ? { branch:parentBranch } : {}), ...(parentFolder ? { folder:parentFolder } : {}) });
        }
      }
    }
    guard?.();
    const unsent = args.run === false;
    if (args.branch === "new" && !chosen.newFrom) {
      throw failure("NO_BRANCH", orch.service.codePath(project)
        ? "This folder isn't tracked with Git yet. Click Track changes on Home to use branches, or run without a new branch."
        : "A new branch needs a project with a code folder and a Git commit.", 409);
    }
    const fields = { ...(by ? { "orchestrated by":by } : {}), ...(session ? { "orchestrated by slug":session } : {}) };
    if (parentWorkId) fields["orchestrator work"] = parentWorkId;
    if (args.title) fields["title by"] = "you";
    const { slug } = await orch.service.createTopic(project, { text:task, ...(args.title ? { title:clip(String(args.title), 160) } : {}), agent:preset?.agent || "", preset:preset?.id || "", ...(unsent ? { kinds:["ask"], unsent:true, jobKind:kind } : {}), ...(botFiles.length ? { attached:botFiles } : {}), start:false, chosen }, fields, guard);
    const doc = F.parseLine(orch.service.readDoc(project, slug));
    const ask = unsent ? doc.asks.find(F.isUnsent) : doc.asks[0];
    if (unsent) {
      orch.service.sync(project);
      return { line:slug, ref:doc.front.id || "", ask:ask?.id || "", revision:F.hashText(orch.service.readDoc(project, slug)), work:"", kind, ...(scope ? { scope } : {}), started:false };
    }
    const work = doc.steps.find(s => F.AGENT_LIKE(s) && !s.done);
    try {
      guard?.();
    } catch (error) {
      if (work && !L.ARCHIVED.has(doc.status)) {
        orch.service.writeDoc(project, slug, F.setFront(F.updateSteps(orch.service.readDoc(project, slug), steps => { const s = steps.find(x => x.id === work.id); if (s) { s.done = true; s.off = "stopped"; } }), { status:"stopped", why:"Stopped by you" }));
      }
      orch.service.sync(project);
      throw error;
    }
    if (preset && work) orch.service.stepPresets.set(`${orch.service.key(project, slug)}:${work.id}`, preset.id);
    if (work) orch.record({ project:project.id, line:slug, work:work.id, kind, ...(scope ? { scope, scopeSource:"orchestrator" } : {}), preset:preset?.id || "", presetName:preset?.name || "", agent:preset?.agent || work.who || "", model:preset?.model || "", selectedModel:preset?.model || "", effort:preset?.effort || "", by, ...(picked ? { picked } : {}) });
    if (work) slot?.assigned(slug, work.id);
    await orch.service.begin(project, slug, { beforeLaunch:guard });
    return { line:slug, ref:doc.front.id || "", ask:ask.id, work:work?.id || "", kind, ...(scope ? { scope } : {}), started:true };
  }
  async function startLine(project, args, by, session = "", passGen = null, passLineId = "") {
    const parentIdentity = session ? parentIdentityOf(project, session) : null;
    const guard = session ? () => assertParentActive(project, session, parentIdentity, passGen, passLineId) : null;
    const line = orch.lineOf(project, args.line), slug = line.id, pending = line.stations.filter(s => s.unsent);
    if (line.archived || line.running || orch.service.startsNow.has(orch.service.key(project, slug))) throw failure("BUSY", "The Task must be open and idle.", 409);
    if ((args.ask || args.revision) && args.revision !== line.topicHash) throw failure("CONFLICT", "Read the current Task and send its revision with the Ask.", 409);
    guard?.();
    const explicitKind = args.kind !== undefined ? requireKind(args.kind) : "";
    const explicitScope = optionalScope(args.scope);
    let work, preset, kind = explicitKind;
    if (pending.length) {
      const ask = args.ask ? pending.find(s => s.id === args.ask) : pending.length === 1 && pending[0];
      if (!ask) throw failure("BAD_ASK", "Choose a pending Ask from line and send its step id and revision.", 409);
      const saved = orch.service.parsedDoc(project, slug).asks.find(s => s.id === ask.id);
      preset = orch.assignmentPreset(args.agent || ask.savedAgentId);
      kind ||= storedKind(saved?.held?.kind);
      if (!kind) requireKind("");
      const made = await orch.service.runUnsent(project, slug, { step:ask.id, revision:line.topicHash, independent:true, preset:preset?.id || "", beforeLaunch:guard,
        assigned:by ? id => orch.record({ project:project.id, line:slug, work:id, kind, by }) : null });
      work = made.step;
    } else {
      // Older saved Lines already contain a Work with a fixed assignment.
      const queued = line.stations.filter(s => isWork(s) && s.state === "todo");
      if (args.ask || args.agent || line.status !== "not-started" || queued.length !== 1) throw failure("NOT_QUEUED", "There is no saved assignment to start.", 409);
      work = queued[0].id;
      const assigned = orch.service.presetFor(project, slug, queued[0].agent, work);
      preset = orch.assignmentPreset(assigned?.id);
      const existing = orch.recordsOf(project).find(r => r.line === slug && r.work === work);
      kind ||= isReviewWork(queued[0], existing) ? "" : storedKind(existing?.kind);
      if (!kind) requireKind("");
      orch.service.stepPresets.set(`${orch.service.key(project, slug)}:${work}`, preset.id);
      await orch.service.act(project, slug, "start", { beforeLaunch:guard });
    }
    const current = orch.lineOf(project, slug), station = current.stations.find(s => s.id === work);
    if (station && kind) orch.record({ project:project.id, line:slug, work, kind,
      ...(explicitScope ? { scope:explicitScope, scopeSource:"orchestrator" } : {}),
      preset:station.savedAgentId || preset?.id || "", presetName:station.savedAgent || preset?.name || "", agent:station.agent,
      model:modelOf(station) || preset?.model || "", selectedModel:station.selected?.model ?? preset?.model ?? "", effort:orch.effortOf(station, preset?.effort || ""), by });
    return { line:slug, work:station?.id || "", kind, ...(explicitScope ? { scope:explicitScope } : {}), status:current.status, state:station?.state || "", started:["active", "done"].includes(station?.state) };
  }
  async function addTask(project, args, by = "", session = "", passGen = null, passLineId = "", picked = "", slot = null, botFiles = []) {
    const parentIdentity = session ? parentIdentityOf(project, session) : null;
    const guard = session ? () => assertParentActive(project, session, parentIdentity, passGen, passLineId) : null;
    const slug = orch.lineOf(project, args.line).id, task = clip(String(args.task || args.text || ""), 100000).trim();
    if (!task) throw failure("EMPTY", "Say what the task is in task.");
    const preset = orch.assignmentPreset(args.agent);
    const kind = requireKind(args.kind);
    const scope = optionalScope(args.scope);
    guard?.();
    // Written before its agent starts: the prompt tells an assigned Work from the person's own (assignedBy).
    let recorded = "";
    const assigned = id => { recorded = id; slot?.assigned(slug, id); orch.record({ project:project.id, line:slug, work:id, kind, ...(scope ? { scope, scopeSource:"orchestrator" } : {}), preset:preset?.id || "", presetName:preset?.name || "", agent:preset?.agent || "", model:preset?.model || "", selectedModel:preset?.model || "", effort:preset?.effort || "", by, ...(picked ? { picked } : {}) }); };
    // On a sub-Line it runs, its Ask says it is the orchestrator's, so the Line stays its own (PE-1779).
    const via = session && orch.lineOf(project, slug).orchestratedBySlug === session ? ORCH_VIA : "";
    const made = await orch.service.addAgentTask(project, slug, { text:task, preset:preset?.id || "", parallel:args.parallel === true, beforeLaunch:guard, assigned, ...(via ? { via } : {}), ...(botFiles.length ? { attached:botFiles } : {}) });
    const work = made.step, parallel = made.parallel;
    if (work && work !== recorded) assigned(work);
    return { line:slug, work, kind, ...(scope ? { scope } : {}), parallel };
  }
  function rate(project, { line, work, score, outcome, verification, safety, verdict, findings, note = "", kind, scope }, by = "") {
    const l = orch.lineOf(project, line), s = l.stations.find(x => x.id === String(work || ""));
    if (!s || !isWork(s)) throw failure("NOT_FOUND", "That Run is not on this Task.", 404);
    const old = orch.recordsOf(project).find(r => r.line === l.id && r.work === s.id);
    if (isReviewWork(s, old)) throw failure("NOT_RATEABLE", "Review Runs cannot be rated.", 400);
    if (!["done", "off", "error"].includes(s.state)) throw failure("WORK_BUSY", "Wait for this Run to finish before rating it.", 409);
    const hasDims = outcome !== undefined || verification !== undefined || safety !== undefined || verdict !== undefined;
    let n = null, normVerdict = "", dims = null, cleanFindings = null;
    if (hasDims) {
      if (verdict !== undefined && verdict !== null && String(verdict).trim() !== "") {
        normVerdict = normalizeVerdict(verdict);
        if (!normVerdict) throw failure("BAD_SCORE", "verdict must be ready, caveats, fix, or unverified.");
      }
      const parseDim = val => {
        if (val === undefined || val === null || val === "") return null;
        const v = typeof val === "number" || (typeof val === "string" && val.trim()) ? Number(val) : NaN;
        if (!Number.isFinite(v) || v < 0 || v > 5) throw failure("BAD_SCORE", "outcome, verification, and safety are 0 to 5 (one decimal), or null when N/A.");
        return Math.round(v * 10) / 10;
      };
      dims = { outcome:parseDim(outcome), verification:parseDim(verification), safety:parseDim(safety) };
      if (Array.isArray(findings)) {
        cleanFindings = findings.map(f => {
          const fk = FINDING_KINDS.includes(String(f?.kind || "").trim().toLowerCase()) ? String(f.kind).trim().toLowerCase() : "";
          const where = clip(String(f?.where || "").replace(/\s+/g, " ").trim(), 120);
          const detail = clip(String(f?.detail || "").replace(/\s+/g, " ").trim(), 240);
          return fk && detail ? { kind:fk, ...(where ? { where } : {}), detail } : null;
        }).filter(Boolean).slice(0, 8);
      }
      if (normVerdict === "unverified") {
        n = null;
      } else if (dims.outcome != null) {
        n = scoreOf({ verdict:normVerdict, ...dims });
        if (n == null) throw failure("BAD_SCORE", "score is 1 (unusable) to 5 (complete and verified), to one decimal (4.2).");
        if (!normVerdict) {
          const severe = (cleanFindings || []).some(f => f.kind === "bug" || f.kind === "risk");
          normVerdict = n >= 4.5 && !severe ? "ready"
            : n >= 3.5 && dims.outcome >= 3.5 && (dims.safety == null || dims.safety >= 3.5) ? "caveats"
            : "fix";
        }
      } else {
        n = scoreIn(score);
        if (n == null) throw failure("BAD_SCORE", "score is 1 (unusable) to 5 (complete and verified), to one decimal (4.2).");
      }
    } else {
      n = scoreIn(score);
      if (n == null) throw failure("BAD_SCORE", "score is 1 (unusable) to 5 (complete and verified), to one decimal (4.2).");
    }
    const validKind = kind !== undefined ? requireKind(kind) : "";
    const validScope = optionalScope(scope);
    const resolvedKind = validKind || storedKind(old?.kind) || implicitWorkKind(l, s);
    if (!resolvedKind) requireKind("");
    const model = modelOf(s);
    const source = by ? "coordinator" : "user";
    const rating = orch.record({
      project:project.id, line:l.id, work:s.id,
      ...(by ? { scoredBy:by } : {}), score:n, source, ignored:false, note:clip(String(note || ""), 500), scoredAt:new Date().toISOString(),
      kind:resolvedKind,
      ...(validKind ? { kindSource:source } : {}),
      ...(validScope ? { scope:validScope, scopeSource:by ? "orchestrator" : "user" } : {}),
      ...(normVerdict ? { verdict:normVerdict } : { verdict:undefined }),
      ...(dims ? { outcome:dims.outcome, verification:dims.verification, safety:dims.safety } : {}),
      ...(hasDims ? { reportMismatch:undefined } : {}),
      ...(cleanFindings?.length ? { findings:cleanFindings } : hasDims ? { findings:undefined } : {}),
      ...(model ? { model, selectedModel:s.selected?.model ?? old?.selectedModel ?? old?.model ?? "" } : {}),
      ...(old ? {} : {
        preset:s.savedAgentId || "", presetName:s.savedAgent || "", agent:s.agent,
        effort:s.picked?.effort || s.selected?.effort || "", by,
      }),
    });
    try {
      orch.service.setWorkOrchRating?.(project, l.id, s.id, {
        score:n,
        source,
        by:by || "",
        scoredAt:rating.scoredAt,
        note:rating.note,
        kind:resolvedKind,
        verdict:normVerdict || null,
        ...(dims ? { outcome:dims.outcome, verification:dims.verification, safety:dims.safety } : {}),
        ignored:false,
        ...(validScope ? { scope:validScope, scopeSource:by ? "orchestrator" : "user" } : {}),
      });
    } catch { /* Best-effort markdown persistence when a caller mocks service. */ }
    orch.service.changed(project, null, { routed:true });
    orch.service.onChange(project.id);
    return orch.recordedModelRow(rating);
  }
  function inheritAssignment(project, slug, fromWorkId, toWorkId, { preset = null, agent = "", by = "" } = {}) {
    if (!project?.id || !slug || !fromWorkId || !toWorkId || fromWorkId === toWorkId) return null;
    const existing = orch.recordsOf(project).find(r => r.line === slug && r.work === toWorkId);
    if (existing) return existing;
    const prevRecord = orch.recordsOf(project).find(r => r.line === slug && r.work === fromWorkId);
    if (!prevRecord) return null;
    return orch.record({
      project:project.id, line:slug, work:toWorkId, kind:inheritedKind(prevRecord.kind),
      ...(prevRecord.scope ? { scope:prevRecord.scope, ...(prevRecord.scopeSource ? { scopeSource:prevRecord.scopeSource } : {}) } : {}),
      preset:preset?.id || prevRecord.preset || "",
      presetName:preset?.name || prevRecord.presetName || "",
      agent:preset?.agent || agent || prevRecord.agent || "",
      model:preset?.model || prevRecord.model || "",
      selectedModel:preset ? preset.model || "" : prevRecord.selectedModel || prevRecord.model || "",
      effort:preset ? preset.effort || "" : prevRecord.effort || "",
      by:by || prevRecord.by || "",
    });
  }
  async function retryLine(project, args, by = "", session = "", passGen = null, passLineId = "") {
    const parentIdentity = session ? parentIdentityOf(project, session) : null;
    const guard = session ? () => assertParentActive(project, session, parentIdentity, passGen, passLineId) : null;
    guard?.();
    const line = orch.lineOf(project, args.line), slug = line.id, requestedWork = args.work ? String(args.work) : "";
    if (line.archived) throw failure("BUSY", "The Task must be open and idle.", 409);
    if (!requestedWork) {
      if (line.running || orch.service.startsNow.has(orch.service.key(project, slug))) throw failure("BUSY", "The Task must be open and idle.", 409);
      if (line.status !== "stopped") throw failure("NOT_STOPPED", "Only a stopped Task can be retried.", 409);
    }
    const before = new Map(line.stations.filter(isWork).map(s => [s.id, { state:s.state, off:s.off }]));
    const retried = await orch.service.act(project, slug, "retry", { ...(requestedWork ? { step:requestedWork } : {}), ...(guard ? { beforeLaunch:guard } : {}) });
    const current = orch.lineOf(project, slug);
    const station = current.stations.find(s => isWork(s) && s.id === retried?.step);
    const workId = station?.id || "";
    const old = before.get(workId);
    // The service can return a historical Work when Retry settles the Line without launching.
    const changed = station && (!old || old.state !== station.state || old.off !== station.off);
    const started = changed && (!requestedWork || workId === requestedWork)
      && (station.state === "active" || station.state === "done" || (station.state === "wait" && blockingToolQuestion(station.asking)));
    const existingRecord = workId ? orch.recordsOf(project).find(r => r.line === slug && r.work === workId) : null;
    const replacedFromId = retried?.replaced || "";
    const prevRecord = replacedFromId ? orch.recordsOf(project).find(r => r.line === slug && r.work === replacedFromId) : null;
    if (workId && prevRecord && !existingRecord && workId !== prevRecord.work) {
      const currentPreset = station?.savedAgentId ? orch.service.presets?.get(station.savedAgentId) : null;
      const hasRecordedLaunch = Boolean(station && (station.picked || station.selected || station.savedAgentId || station.savedAgent || station.detail));
      const retryEffort = station?.picked?.effort
        || (station?.selected ? station.selected.effort || "" : currentPreset ? currentPreset.effort || "" : hasRecordedLaunch ? "" : prevRecord.effort || "");
      const retryModel = modelOf(station)
        || (station?.selected ? station.selected.model || "" : currentPreset ? currentPreset.model || "" : hasRecordedLaunch ? "" : prevRecord.model || "");
      orch.record({
        project:project.id, line:slug, work:workId, kind:inheritedKind(prevRecord.kind),
        ...(prevRecord.scope ? { scope:prevRecord.scope, ...(prevRecord.scopeSource ? { scopeSource:prevRecord.scopeSource } : {}) } : {}),
        preset:station?.savedAgentId || prevRecord.preset || "",
        presetName:station?.savedAgent || prevRecord.presetName || "",
        agent:station?.agent || prevRecord.agent || "",
        model:retryModel, selectedModel:station?.selected?.model ?? currentPreset?.model ?? "",
        effort:retryEffort,
        by:by || prevRecord.by || "",
      });
    }
    const effectiveRecord = existingRecord || (workId ? orch.recordsOf(project).find(r => r.line === slug && r.work === workId) : null);
    const kind = resolvedWorkKind(current, station, effectiveRecord);
    return {
      line:slug, work:workId, ...(kind ? { kind } : {}),
      status:current.status, state:station?.state || "",
      started:Boolean(started),
    };
  }
  // What wait says of a Line beyond its status, so the coordinator needs no further call to go on (PE-927): a settled Line's
  // newest Work with its result as work gives it, cut in the middle when long; a Line still going, what its agent is doing now
  // and for how long nothing was heard.
  const RESULT_MOST = 8000, RESULT_HEAD = 5000;
  Object.assign(orch, { parentIdentityOf, assertParentActive, createLine, startLine, addTask, rate, inheritAssignment, retryLine, RESULT_MOST, RESULT_HEAD });
}

module.exports = { addSubLines };
