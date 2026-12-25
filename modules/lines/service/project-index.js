"use strict";
// The index of Lines beside the files: a row for each Line, kept in step with what is on disk.
const F = require("../../projects/format.js");
const L = require("../../projects/layout.js");
const WorkflowContract = require("../../workflows/workflow-contract.js");

module.exports = class ProjectIndex {
  constructor({ index, held, read, snapshot, scanContracts, syncContract }) {
    this.index = index;
    this.held = held;
    this.read = read;
    this.snapshot = snapshot;
    this.scanContracts = scanContracts;
    this.syncContract = syncContract;
  }
  get projectIndex() { return this.index(); }
  projectLineRowFrom(project, line) {
    if (!line) return null;
    // State lines are immutable and shared across snapshots (see keptLines).
    const memo = this.indexRows ||= new WeakMap();
    const cached = memo.get(line);
    if (cached?.lineRow.projectId === project.id) return cached;
    const slug = String(line.slug || line.id || "").trim();
    if (!slug) return null;
    const stations = Array.isArray(line.stations) ? line.stations : [];
    const works = stations.filter(s => s && s.kind && s.kind !== "ask" && s.kind !== "note" && s.kind !== "canvas");
    const openWorks = works.filter(s => s.state === "active" || s.state === "running" || s.state === "waiting");
    const lineRow = {
      projectId:project.id,
      slug,
      id:String(line.code || slug),
      title:String(line.title || slug),
      status:String(line.status || ""),
      archived:Boolean(line.archived),
      pinned:Boolean(line.pinned),
      area:String(line.area || ""),
      priority:String(line.priority || ""),
      who:String(line.agent || ""),
      createdAt:Number(line.createdAt) || 0,
      updatedAt:Number(line.updatedAt || line.statusAt || 0),
      lastActivityAt:Number(line.lastActivityAt || line.updatedAt || 0),
      unread:0,
      workCount:works.length,
      openWorkCount:openWorks.length,
      workflowId:String(line.workflow?.id || ""),
      workflowState:String(line.workflow?.state || ""),
      workflowRun:Number(line.workflow?.run) || 0,
      parentSlug:String(line.parent || line.orchestratedBySlug || ""),
      fileMtimeMs:Number(line.statusAt) || 0,
      fileHash:String(line.topicHash || ""),
      summary:{
        id:slug,
        slug,
        code:line.code || slug,
        title:line.title || slug,
        status:line.status || "",
        archived:Boolean(line.archived),
        archivedAt:line.archivedAt || 0,
        landedAt:line.landedAt || "",
        closed:Boolean(line.closed),
        outdated:Boolean(line.outdated),
        pinned:Boolean(line.pinned),
        agent:line.agent || "",
        updatedAt:line.updatedAt || line.statusAt || 0,
      },
    };
    const workRows = works.map((s, idx) => ({
      projectId:project.id,
      slug,
      workId:String(s.id || `work-${idx + 1}`),
      stepIndex:idx,
      who:String(s.agent || ""),
      model:String(s.model || ""),
      done:s.state === "done" || Boolean(s.done),
      off:Boolean(s.off || s.state === "stopped"),
      startedAt:Number(s.startedAt) || 0,
      endedAt:Number(s.endedAt) || 0,
      workflowStep:String(s.workflowStep || ""),
      workflowRound:Number(s.workflowRound) || 0,
      verdict:String(s.verdict || ""),
      fileHash:"",
    }));
    const mapped = { lineRow, workRows };
    memo.set(line, mapped);
    return mapped;
  }
  syncProjectIndexSnapshot(project, state, topics = []) {
    if (!this.projectIndex || this.held() || !project?.id || !state) return;
    try {
      const hadMeta = this.projectIndex.getProjectMeta(project.id);
      if (hadMeta?.rev === state.rev) return;
      const activeLines = [];
      const archivedLines = [];
      const allWorks = [];
      for (const line of [...(state.lines || []), ...(state.backlog || [])]) {
        const mapped = this.projectLineRowFrom(project, line);
        if (!mapped) continue;
        activeLines.push(mapped.lineRow);
        allWorks.push(...mapped.workRows);
      }
      for (const line of (state.landed || [])) {
        const mapped = this.projectLineRowFrom(project, line);
        if (!mapped) continue;
        archivedLines.push(mapped.lineRow.archived ? mapped.lineRow : { ...mapped.lineRow, archived:true });
        allWorks.push(...mapped.workRows);
      }
      this.projectIndex.upsertProjectSnapshot(project.id, {
        immutable:true,
        lines:activeLines,
        archived:archivedLines,
        works:allWorks,
        rev:String(state.rev || ""),
      });
      if (!hadMeta && Array.isArray(topics) && topics.length) {
        this.scanContracts(project, topics);
      }
    } catch { /* Projection is strictly rebuildable; never fail state builds. */ }
  }
  ensureProjectIndexed(project) {
    if (!this.projectIndex || this.held() || !project?.id) return false;
    if (this.projectIndex.getProjectMeta(project.id)) return true;
    try {
      const entry = this.snapshot(project);
      // A cache miss already populated the projection. Only a warm entry
      // after index recovery needs an explicit replay.
      if (entry?.state && !this.projectIndex.getProjectMeta(project.id)) this.syncProjectIndexSnapshot(project, entry.state, entry.topics);
      return Boolean(this.projectIndex.getProjectMeta(project.id));
    } catch { return false; }
  }
  projectIndexLineUpdate(project, slug) {
    if (!this.projectIndex || !project?.id || !slug) return;
    try {
      const rel = L.linePath(slug);
      const entry = this.read(project, rel);
      if (!entry) {
        this.projectIndex.deleteLine(project.id, slug);
        return;
      }
      const doc = entry.doc || F.parseLine(entry.text);
      const archived = L.ARCHIVED.has(doc.status);
      const works = (doc.steps || []).filter(F.AGENT_LIKE);
      const openWorks = works.filter(s => !s.done && !s.off);
      const wfRaw = String(doc.front?.workflow || "").trim();
      const wfAt = wfRaw.lastIndexOf("@");
      const lineRow = {
        projectId:project.id,
        slug,
        id:String(doc.front?.id || slug),
        title:F.shownTitle(doc) || slug,
        status:String(doc.status || ""),
        archived,
        pinned:/^(?:yes|true)$/i.test(String(doc.front?.pinned || "")),
        area:String(doc.front?.area || ""),
        priority:String(doc.front?.priority || ""),
        who:String(doc.front?.who || "").replace(/^@/, ""),
        createdAt:Number(entry.mtime) || Date.now(),
        updatedAt:Number(entry.mtime) || Date.now(),
        lastActivityAt:Number(entry.mtime) || Date.now(),
        unread:0,
        workCount:works.length,
        openWorkCount:openWorks.length,
        workflowId:(wfAt > 0 ? wfRaw.slice(0, wfAt) : wfRaw).toLowerCase(),
        workflowState:String(doc.front?.["workflow state"] || "").toLowerCase(),
        workflowRun:Number(doc.front?.["workflow run"]) || 0,
        parentSlug:String(doc.parent || doc.front?.["orchestrated by slug"] || ""),
        fileMtimeMs:Number(entry.mtime) || 0,
        fileHash:F.hashText(entry.text),
        summary:{ id:slug, slug, code:doc.front?.id || slug, title:F.shownTitle(doc) || slug, status:doc.status || "", archived, updatedAt:Number(entry.mtime) || Date.now() },
      };
      this.projectIndex.upsertLine(project.id, lineRow);
      // Markdown is authoritative: if a Line's Markdown frontmatter transitions to an active workflow state
      // (e.g. via external edit, Cloud sync, or manual reopen) while the contract was missing or terminal, re-track it in O(1).
      if (!archived && !doc.front?.["workflow panel"] && WorkflowContract.ACTIVE_STATES.has(lineRow.workflowState) && lineRow.workflowId && lineRow.workflowRun > 0 && lineRow.status !== "stopped") {
        const existing = this.projectIndex.getContract(project.id, slug, lineRow.workflowRun);
        if (!existing || WorkflowContract.TERMINAL_STATES.has(existing.state)) {
          this.syncContract(project, slug, doc, {
            workflowId:lineRow.workflowId,
            run:lineRow.workflowRun,
            state:lineRow.workflowState,
            stopIntent:"",
            stalledReason:"",
            activeDispatchId:"",
          });
        }
      }
    } catch { /* Best effort incremental projection update. */ }
  }
};
