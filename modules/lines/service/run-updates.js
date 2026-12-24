"use strict";
// One read sees the local owners exactly once. Keep token summaries off the
// mutable run records. Losing a revision just sends the next answer in full.
const prefixOf = project => `${project.id}/`;
const runHeard = r => Math.max(r?.heardAt || 0, r?.child?.stdoutActivityAt || 0, r?.started || 0);

module.exports = class RunUpdates {
  constructor(source) {
    this.source = source;
    this.tokens = new WeakMap();
    this.revisions = new Map();
    this.sequence = 0;
  }
  bumpTelemetry(projectId = "", extra = null) {
    this.sequence++;
    this.source.notify(projectId, { seq:this.sequence, ...(extra && typeof extra === "object" ? extra : {}) });
  }
  activityOf(project, slug, after, { tail = 0 } = {}, local = this.source.held(project, slug)) {
    const key = prefixOf(project) + slug, orphans = this.source.orphans(project, slug), others = [...(this.source.remote(key) || [])], run = this.source.primary(key) || local[0] || orphans[0] || others[others.length - 1];
    const heardAt = run ? runHeard(run) : 0;
    const heardAts = Object.fromEntries([...others, ...local].filter(e => e.stepId).map(e => [e.stepId, runHeard(e)]).filter(([, t]) => t > 0));
    return { ...this.source.since(project, slug, Number(after) || 0, { tail }), running:Boolean(run), started:run?.started || 0, ...(heardAt ? { heardAt } : {}), ...(Object.keys(heardAts).length ? { heardAts } : {}), now:run?.now || "", nows:Object.fromEntries([...others, ...local].filter(e => e.stepId).map(e => [e.stepId, e.now])), reviews:this.source.reviewNows(project, slug) || {} };
  }
  telemetryOf(project, { since = 0, line = "", after = 0, tail = 200 } = {}) {
    const prefix = prefixOf(project), lineSlug = String(line || "").trim(), local = [];
    const { rev, shelfRev } = this.source.revisions(project);
    const liveTokensOf = r => {
      if (!r?.tokenEvidence) return null;
      const tokenRev = r.tokenRev || 0;
      const cached = this.tokens.get(r);
      if (cached?.rev === tokenRev && cached.evidence === r.tokenEvidence) return cached.summary;
      const full = this.source.tokens(r.tokenEvidence);
      const summary = full ? {
        inputTokens: full.inputTokens ?? null,
        outputTokens: full.outputTokens ?? null,
        cacheReadInputTokens: full.cacheReadInputTokens ?? null,
        cacheWriteInputTokens: full.cacheWriteInputTokens ?? null,
        requests: full.requests || 0,
        requestModel: full.requestModel || "",
      } : null;
      this.tokens.set(r, { rev:tokenRev, evidence:r.tokenEvidence, summary });
      return summary;
    };
    const activitySeqFor = slug => this.source.activitySeq(prefix + slug) || 0;
    const runs = [];
    const seen = new Set();
    for (const [key, run] of this.source.localEntries()) {
      if (!key.startsWith(prefix)) continue;
      const slug = key.slice(prefix.length);
      if (slug === lineSlug) local.push(run);
      const id = `${slug}\0${run.stepId || ""}`;
      seen.add(id);
      const tokens = liveTokensOf(run);
      runs.push({
        slug,
        stepId: run.stepId || "",
        agent: run.agent || "",
        now: run.now || "",
        ...(run.saying ? { saying: run.saying } : {}),
        started: run.started || 0,
        heardAt: runHeard(run),
        stopping: Boolean(run.stopping),
        asking: Boolean(run.asking),
        activitySeq: activitySeqFor(slug),
        ...(tokens ? { tokens } : {}),
      });
    }
    const left = this.source.interrupted();
    if (left?.length) {
      for (const entry of left) {
        const k = typeof entry === "string" ? entry : entry?.key;
        if (!k || !k.startsWith(prefix)) continue;
        const pids = this.source.orphanPids(entry);
        if (!entry?.discoveryIncomplete && !pids.length) continue;
        const slug = k.slice(prefix.length);
        const id = `${slug}\0${entry?.stepId || ""}`;
        if (seen.has(id)) continue;
        seen.add(id);
        runs.push({
          slug,
          stepId: entry?.stepId || "",
          agent: entry?.agent || "",
          now: entry?.now || "",
          started: entry?.started || 0,
          heardAt: entry?.started || 0,
          stopping: false,
          asking: false,
          activitySeq: activitySeqFor(slug),
        });
      }
    }
    for (const [key, all] of this.source.remoteEntries()) {
      if (!key.startsWith(prefix)) continue;
      const slug = key.slice(prefix.length);
      for (const e of all.values()) {
        const id = `${slug}\0${e.stepId || ""}`;
        if (seen.has(id)) continue;
        seen.add(id);
        runs.push({
          slug,
          stepId: e.stepId || "",
          agent: e.agent || "",
          now: e.now || "",
          ...(e.saying ? { saying: e.saying } : {}),
          started: e.started || 0,
          heardAt: runHeard(e),
          stopping: false,
          asking: Boolean(e.asking),
          activitySeq: activitySeqFor(slug),
        });
      }
    }
    const reviews = {};
    const activeReviews = this.source.reviewing(project) || [];
    const reviewSlugs = new Set(activeReviews.map(r => r?.line).filter(Boolean));
    for (const slug of reviewSlugs) {
      const map = this.source.reviewNows(project, slug) || {};
      if (Object.keys(map).length) reviews[slug] = map;
    }
    const sig = JSON.stringify([rev, shelfRev, runs, reviews]);
    const prev = this.revisions.get(project.id);
    let seq;
    if (!prev || prev.sig !== sig) {
      seq = ++this.sequence;
      this.revisions.delete(project.id);
      this.revisions.set(project.id, { sig, seq });
      if (this.revisions.size > 200) this.revisions.delete(this.revisions.keys().next().value);
    } else {
      seq = prev.seq;
    }
    const activeCount = runs.length;
    const sinceNum = Number(since) || 0;
    const afterNum = Number(after) || 0;
    const hasLine = Boolean(lineSlug) && !lineSlug.includes("/") && (
      runs.some(r => r.slug === lineSlug)
      || this.source.activitySeq(prefix + lineSlug) != null
      || this.source.known(project, lineSlug)
    );
    const lineChoosingRun = hasLine
      ? local.find(r => (r.workflowChoosing || r.autopilotChoosing) && !r.workflowMarker && !r.onCanvas && !r.workflowRun)
      : null;
    const lineChoosing = Boolean(lineChoosingRun);
    const lineChoosingStepId = lineChoosingRun?.stepId || "";
    if (sinceNum > 0 && seq === sinceNum) {
      if (!hasLine) return { same:true, projectId:project.id, rev, shelfRev, seq, activeCount };
      const lineSeq = this.source.tailSeq(project, lineSlug);
      if ((afterNum > 0 && lineSeq <= afterNum) || (afterNum === 0 && lineSeq === 0)) {
        return { same:true, projectId:project.id, rev, shelfRev, seq, activeCount, lineChoosing, ...(lineChoosingStepId ? { lineChoosingStepId } : {}) };
      }
    }
    const out = { projectId:project.id, rev, shelfRev, seq, activeCount, runs, reviews };
    if (hasLine) {
      const act = this.activityOf(project, lineSlug, afterNum, { tail }, local);
      out.line = {
        slug: lineSlug,
        rows: act.rows,
        seq: act.seq,
        total: act.total,
        truncated: act.truncated,
        running: act.running,
        started: act.started,
        heardAt: act.heardAt || 0,
        heardAts: act.heardAts || {},
        now: act.now || "",
        nows: act.nows || {},
        reviews: act.reviews || {},
        choosing: lineChoosing,
        ...(lineChoosingStepId ? { choosingStepId: lineChoosingStepId } : {}),
      };
    }
    return out;
  }
};
