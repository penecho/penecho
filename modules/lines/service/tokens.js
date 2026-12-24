"use strict";
// What a Work read and wrote, counted while it runs and filled in afterwards.
const { StringDecoder } = require("../../agents/agent-process.js");
const { takeLines } = require("../../../packages/platform/line-split.js");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../projects/format.js");
const { failure, writeAtomic } = require("../../projects/store.js");
const { flushAcpThought, parseAntigravityRetry } = require("../../agents/activity.js");
const { antigravityTranscript, antigravityLiveTranscript } = require("../../agents/antigravity-sessions.js");
const { readPlain } = require("../../agents/agent-sessions.js");
const { rolloutLines } = require("../../agents/codex-history.js");
const TaskContext = require("../../orchestration/task-context.js");
const Tokens = require("../../insights/token-evidence.js");
const Backfill = require("../../insights/token-backfill.js");
const { kimiUsageRecords } = require("../../agents/kimi-sessions.js");
const { OUTPUT_LOOK_BYTES, OUTPUT_LOOK_MS } = require("./run-output.js");
const { STATION_TOKEN_RECORD, isChallengerWork, labelTime, tokenLabel } = require("./steps.js");
const { BACKFILL_MAX_BYTES, BACKFILL_VERSION, concreteModel } = require("./names.js");

module.exports = class TokensPart {
  worktreeFor(project, slug) { return path.join(this.directory, "worktrees", project.id, F.hashText(slug) + "-" + slug.replace(/[^a-z0-9-]/gi, "").slice(0, 30)); }
  sessionKey(step, agent) { return step.taskId ? `${agent}:${step.taskId}:${step.kind === "review" ? "review" : "work"}` : step.kind === "review" ? `${agent}:review` : agent; }
  // The real model ID a run with this pick gets. What the agent reported for the newest Work with the same pick says it, this Line's first;
  // a pick no Work reported on yet is its own ID.
  realModelOf(project, slug, steps, agent, picked) {
    const pick = picked || concreteModel(this.agents?.configuredModel?.(agent));
    if (!pick) return "";
    for (const s of [...steps].reverse()) {
      if (!F.AGENT_LIKE(s) || s.who !== agent) continue;
      const detail = this.stepDetail(project, slug, s), front = this.store.exists(project, detail) ? this.detailOf(project, detail).front : {};
      if (front.model && (front["selected model"] || front["resolved model"]) === pick) return front.model;
    }
    let found = null;
    for (const line of Object.values(this.sessions)) for (const rec of Object.values(line || {}))
      if (rec?.agent === agent && rec.picked === pick && rec.model && (!found || rec.ranAt > found.ranAt)) found = rec;
    return found?.model || pick;
  }
  // The model a run picked and the one it reported, kept with its conversation for realModelOf.
  ranModel(project, slug, run) {
    try {
      const front = this.detailOf(project, F.detailPath(slug, run.stepId)).front, picked = front["selected model"] || front["resolved model"];
      return picked && front.model ? { picked, model:front.model, ranAt:Date.now() } : {};
    } catch { return {}; }
  }
  // Whether the saved conversation ran as this Work will: same agent, kind, model and effort. The picks it was saved with (config) decide
  // only where the real model IDs cannot. The same Work carrying on keeps its conversation.
  sameSetup(project, slug, doc, step, agent, preset, saved, config) {
    const same = saved.config === config, work = saved.workId && doc.steps.find(s => s.id === saved.workId);
    if (!work || work.id === step.id || work.who !== agent || (work.kind === "review") !== (step.kind === "review")) return same;
    const detail = this.stepDetail(project, slug, work);
    if (!this.store.exists(project, detail)) return same;
    const front = this.detailOf(project, detail).front, effort = (!preset?.runnerDefaults && preset?.effort) || "", picked = (!preset?.runnerDefaults && preset?.model) || "";
    const wantedAccess = (!preset?.runnerDefaults && preset?.access) || "";
    if ((front["selected access"] || "") !== wantedAccess) return false;
    // Two routes of one model are two connections.
    const route = front["selected model"] || "";
    if (picked.includes("/") && route.includes("/") && picked !== route) return same;
    const was = { model:front.model, effort:front.effort || front["selected effort"] || "" };
    const now = { model:this.realModelOf(project, slug, doc.steps, agent, picked), effort:same ? was.effort : effort || this.agents?.configuredEffort?.(agent, picked) || "" };
    return TaskContext.sameRun(was, now) ?? same;
  }
  remember(project, slug, name, id, kind, cwd = "", metadata = {}) {
    const key = this.key(project, slug), entry = this.sessions[key] ||= {};
    entry[name] = { id, kind, cwd, ...metadata };
    // Task and agent aliases change as subsequent Works run. Keep the last session of each Work independently.
    if (metadata.workId) {
      const detail = F.detailPath(slug, metadata.workId);
      const workStartedAt = this.store.exists(project, detail) ? this.detailOf(project, detail).front["started at"] : "";
      entry[`:work:${metadata.workId}`] = { ...entry[name], name, ...(workStartedAt ? { workStartedAt } : {}) };
    }
    if (metadata.taskId) entry[kind === "review" ? `${metadata.agent}:review` : metadata.agent] = entry[name];
    this.saveSessions(project.id);
  }
  workFromDetail(detail) {
    const m = /^works\/([^/]+)\/([^/]+)\.md$/.exec(String(detail || ""));
    return m ? { slug:m[1], stepId:m[2] } : null;
  }
  activeTokenRun(project, slug, stepId) {
    const key = this.key(project, slug);
    const main = this.runs.get(key);
    if (main && main.stepId === stepId && main.tokenEvidence) return main;
    const lane = this.lanes.get(key)?.get(stepId);
    if (lane && lane.stepId === stepId && lane.tokenEvidence) return lane;
    return null;
  }
  liveTokenSafeKey(project, slug, stepId) {
    const safe = value => String(value).replace(/[^\p{L}\p{N}-]/gu, "_");
    return `${safe(project.id)}/${safe(slug)}/${safe(stepId)}`;
  }
  liveTokenPath(project, slug, stepId) {
    if (!project?.id || !slug || !stepId) return "";
    const safe = value => String(value).replace(/[^\p{L}\p{N}-]/gu, "_");
    return path.join(this.directory, "live-tokens", safe(project.id), safe(slug), `${safe(stepId)}.tokens.json`);
  }
  liveTokenKeysSet() {
    if (this._liveTokenKeys) return this._liveTokenKeys;
    const keys = new Set();
    const root = path.join(this.directory, "live-tokens");
    try {
      for (const proj of fs.readdirSync(root, { withFileTypes:true })) {
        if (!proj.isDirectory()) continue;
        const projDir = path.join(root, proj.name);
        for (const slug of fs.readdirSync(projDir, { withFileTypes:true })) {
          if (!slug.isDirectory()) continue;
          const slugDir = path.join(projDir, slug.name);
          for (const file of fs.readdirSync(slugDir, { withFileTypes:true })) {
            if (!file.isFile() || !file.name.endsWith(".tokens.json")) continue;
            keys.add(`${proj.name}/${slug.name}/${file.name.slice(0, -".tokens.json".length)}`);
          }
        }
      }
    } catch { /* No live token checkpoints yet. */ }
    this._liveTokenKeys = keys;
    return keys;
  }
  readLiveTokenCheckpoint(project, slug, stepId) {
    if (!project?.id || !slug || !stepId) return null;
    const safeKey = this.liveTokenSafeKey(project, slug, stepId);
    if (!this.liveTokenKeysSet().has(safeKey)) return null;
    const file = this.liveTokenPath(project, slug, stepId);
    try {
      const stat = fs.statSync(file);
      const cache = (this._liveTokenRecords ||= new Map());
      const prev = cache.get(safeKey);
      if (prev && prev.mtimeMs === stat.mtimeMs && prev.size === stat.size) return prev;
      const evidence = JSON.parse(fs.readFileSync(file, "utf8"));
      const rec = { evidence, mtimeMs:stat.mtimeMs, size:stat.size };
      cache.set(safeKey, rec);
      return rec;
    } catch {
      this.liveTokenKeysSet().delete(safeKey);
      this._liveTokenRecords?.delete(safeKey);
      return null;
    }
  }
  removeLiveTokenCheckpoint(project, slug, stepId) {
    if (!project?.id || !slug || !stepId) return;
    const safeKey = this.liveTokenSafeKey(project, slug, stepId);
    const file = this.liveTokenPath(project, slug, stepId);
    this.liveTokenKeysSet().delete(safeKey);
    this._liveTokenRecords?.delete(safeKey);
    if (file) try { fs.rmSync(file, { force:true }); } catch { /* Already gone. */ }
  }
  promoteLiveTokenCheckpoint(project, slug, stepId) {
    const live = this.readLiveTokenCheckpoint(project, slug, stepId);
    if (!live?.evidence) return false;
    try {
      const tokenPath = TaskContext.taskFile(slug, stepId);
      const canonical = this.store.readIfThere(project, tokenPath);
      if (!canonical || live.mtimeMs >= (canonical.mtime || 0)) {
        this.store.writeText(project, tokenPath, JSON.stringify(live.evidence));
      }
      this.removeLiveTokenCheckpoint(project, slug, stepId);
      return true;
    } catch { return false; }
  }
  tokenRecord(project, detail, { strict = false, trust = false } = {}) {
    try {
      const work = !strict ? this.workFromDetail(detail) : null;
      const liveRun = work ? this.activeTokenRun(project, work.slug, work.stepId) : null;
      if (liveRun?.tokenEvidence) {
        const rev = liveRun.tokenRev || 0;
        if (!liveRun._tokenRecord || liveRun._tokenRecord.rev !== rev || liveRun._tokenRecord.evidence !== liveRun.tokenEvidence) {
          liveRun._tokenRecord = { rev, stamp:`live:${project.id}:${work.slug}:${work.stepId}:${rev}`, evidence:liveRun.tokenEvidence };
        }
        return liveRun._tokenRecord;
      }
      const liveCheckpoint = work ? this.readLiveTokenCheckpoint(project, work.slug, work.stepId) : null;
      const tokenPath = detail.replace(/\.md$/, ".tokens.json");
      const entry = !strict && trust
        ? this.store.readIfThere(project, tokenPath, { trust:true })
        : (liveCheckpoint ? this.store.readIfThere(project, tokenPath) : this.store.readText(project, tokenPath));
      if (liveCheckpoint?.evidence && (!entry || liveCheckpoint.mtimeMs >= (entry.mtime || 0))) {
        liveCheckpoint.stamp ||= `cp:${liveCheckpoint.mtimeMs}:${liveCheckpoint.size}`;
        return liveCheckpoint;
      }
      if (!entry) return null;
      const memo = this.tokenRecords ||= new WeakMap();
      if (!memo.has(entry)) {
        let evidence = null;
        try { evidence = JSON.parse(entry.text); } catch { /* Unreadable counts are none. */ }
        memo.set(entry, { evidence, stamp:`f:${entry.mtime}:${entry.size}:${entry.hash}` });
      }
      return memo.get(entry);
    }
    catch (error) {
      if (strict && !(error instanceof SyntaxError) && !["NOT_FOUND", "ENOENT", "ENOTDIR"].includes(error?.code)) throw error;
      return null;
    }
  }
  tokensOfDetail(project, detail, options) {
    const evidence = this.tokenRecord(project, detail, options)?.evidence;
    return evidence ? structuredClone(evidence) : null;
  }
  tokenSummary(record, events = false) {
    if (!record) return null;
    if (!("summary" in record)) {
      if (!record.evidence) return null;
      record.summary = Tokens.summary(record.evidence);
    }
    if (!("line" in record)) {
      if (record.summary) { const { events:ignored, ...line } = record.summary; record.line = line; }
      else record.line = null;
    }
    return (events ? record.summary : record.line) || null;
  }
  // Lightweight snapshot attached to a cached station: keeps only the compact summary and version stamp,
  // never pinning the full parsed .tokens.json evidence object in lineMemo/states after Store.cache evicts the file.
  stationTokenSnapshot(record) {
    if (!record) return null;
    const summary = this.tokenSummary(record, true);
    return { stamp:record.stamp || "", summary, line:record.line || null };
  }
  projectTokens(project, lines, { pinned = false, freshLines = null } = {}) {
    // An Orchestrator review uses tokens as a Work does, so it is counted with them.
    const countsTokens = step => step.kind === "orch-review" ? Boolean(step.detail) : F.AGENT_LIKE(step) && !step.unsent && step.state !== "todo";
    const rows = [], works = new Set(), memo = (this.lineTokens ||= new WeakMap());
    for (const line of lines) {
      if (pinned) {
        for (const step of line.stations) {
          if (!countsTokens(step)) continue;
          works.add(step.detail || F.detailPath(line.slug, step.id));
          const row = step.detail && this.tokenRow(project, line, step, { pinned:true });
          if (row) rows.push(row);
        }
        continue;
      }
      // A line kept from the last state (keptLines) has the same Works, so their usage is not read again.
      let mine = memo.get(line);
      if (!mine) {
        mine = { rows:[], works:[] };
        const freshLine = Boolean(freshLines?.has(line));
        for (const step of line.stations) {
          if (!countsTokens(step)) continue;
          mine.works.push(step.detail || F.detailPath(line.slug,step.id));
          const row = step.detail && this.tokenRow(project, line, step, { fresh:freshLine });
          if (row) mine.rows.push(row);
        }
        memo.set(line, mine);
      }
      rows.push(...mine.rows);
      for (const work of mine.works) works.add(work);
    }
    if (pinned) return { ...Tokens.projectSummary(rows), works:works.size };
    // The summary goes over every event of every Work. While no Work's counts changed it is the one made last time (PE-595).
    // Keep up to two recent summaries per project (e.g. full state + Cloud view subset) so they never thrash each other's cache.
    const summaries = (this.tokenSummaries ||= new Map()), bucket = summaries.get(project.id) || [];
    const hit = bucket.find(last => last.works === works.size && last.rows.length === rows.length && last.rows.every((row, i) => row === rows[i]));
    if (hit) return hit.summary;
    const summary = { ...Tokens.projectSummary(rows), works:works.size };
    summaries.set(project.id, [{ rows, works:works.size, summary }, ...bucket.slice(0, 1)]);
    return summary;
  }
  async projectTokensAsync(project, lines, { pinned = false, freshLines = null } = {}, maybeYield = null) {
    const countsTokens = step => step.kind === "orch-review" ? Boolean(step.detail) : F.AGENT_LIKE(step) && !step.unsent && step.state !== "todo";
    const rows = [], works = new Set(), memo = (this.lineTokens ||= new WeakMap());
    for (let i = 0; i < lines.length; i++) {
      if (maybeYield) await maybeYield();
      const line = lines[i];
      if (pinned) {
        for (const step of line.stations) {
          if (!countsTokens(step)) continue;
          works.add(step.detail || F.detailPath(line.slug, step.id));
          const row = step.detail && this.tokenRow(project, line, step, { pinned:true });
          if (row) rows.push(row);
        }
        continue;
      }
      let mine = memo.get(line);
      if (!mine) {
        mine = { rows:[], works:[] };
        const freshLine = Boolean(freshLines?.has(line));
        for (const step of line.stations) {
          if (!countsTokens(step)) continue;
          mine.works.push(step.detail || F.detailPath(line.slug, step.id));
          const row = step.detail && this.tokenRow(project, line, step, { fresh:freshLine });
          if (row) mine.rows.push(row);
        }
        memo.set(line, mine);
      }
      rows.push(...mine.rows);
      for (const work of mine.works) works.add(work);
    }
    if (maybeYield) await maybeYield();
    if (pinned) return { ...Tokens.projectSummary(rows), works:works.size };
    const summaries = (this.tokenSummaries ||= new Map()), bucket = summaries.get(project.id) || [];
    const hit = bucket.find(last => last.works === works.size && last.rows.length === rows.length && last.rows.every((row, i) => row === rows[i]));
    if (hit) return hit.summary;
    const summary = { ...Tokens.projectSummary(rows), works:works.size };
    summaries.set(project.id, [{ rows, works:works.size, summary }, ...bucket.slice(0, 1)]);
    return summary;
  }
  // One Work's token counts as the project's summary takes them: the same object while its .tokens.json and its step are unchanged.
  tokenRow(project, line, step, { pinned = false, fresh = false } = {}) {
    if (pinned && Object.hasOwn(step, STATION_TOKEN_RECORD)) {
      const summary = this.tokenSummary(step[STATION_TOKEN_RECORD], true);
      return summary ? { ...summary, ...(step.tokens?.startup ? { startup:step.tokens.startup } : {}), lineId:line.slug, stepId:step.id, label:tokenLabel(step), evidencePath:step.tokenEvidencePath } : null;
    }
    const file = step.detail.replace(/\.md$/, ".tokens.json"), memo = (this.tokenRows ||= new Map()), key = `${project.id}\u0000${file}`;
    const record = fresh && Object.hasOwn(step, STATION_TOKEN_RECORD) ? step[STATION_TOKEN_RECORD] : this.tokenRecord(project, step.detail, { trust:true });
    const stamp = record?.stamp || "";
    const startup = JSON.stringify(step.tokens?.startup || null), had = memo.get(key);
    const sameRecord = stamp ? had?.stamp === stamp : (!had?.stamp && had?.record === record);
    if (had && sameRecord && had.startup === startup && had.slug === line.slug && had.step === step.id && had.label === tokenLabel(step) && had.evidence === step.tokenEvidencePath) return had.row;
    const summary = this.tokenSummary(record, true);
    // The line already compared each new task with its agent's earlier conversation.
    const row = summary ? { ...summary,...(step.tokens?.startup ? { startup:step.tokens.startup } : {}),lineId:line.slug,stepId:step.id,label:tokenLabel(step),evidencePath:step.tokenEvidencePath } : null;
    memo.set(key, { stamp, ...(stamp ? {} : { record }), startup, slug:line.slug, step:step.id, label:tokenLabel(step), evidence:step.tokenEvidencePath, row });
    return row;
  }
  prepareTask(project, slug, step, doc, agent = "") {
    const detail = this.stepDetail(project, slug, step);
    const md = this.store.exists(project, detail) ? this.store.readText(project, detail).text : F.initialDetail({ slug, title:doc.title || slug, label:step.label, who:step.who, started:F.nowLabel(), asks:F.asksFor(doc.steps, step) });
    const detailFront = F.splitFront(md).front;
    const targetId = step.replaces || detailFront["continued from work"] || detailFront["task continued from"] || "";
    const targetStep = targetId ? doc.steps.find(s => s.id !== step.id && s.id === targetId && F.AGENT_LIKE(s)) : null;
    if (targetId && !targetStep) throw failure("MISSING_WORK", `The continuation target ${targetId} is missing. Restore it before starting this Run.`, 409);
    step.continuedFromWork = targetId;
    // The conversation a Work may carry on is never a Challenger's: that one looked once and is done.
    const previous = targetStep || [...doc.steps.slice(0, step.index)].reverse().find(s => F.AGENT_LIKE(s) && !isChallengerWork(doc, s));
    const previousDetail = previous && this.stepDetail(project, slug, previous);
    const previousFront = previous && this.store.exists(project,previousDetail) ? F.splitFront(this.store.readText(project,previousDetail).text).front : {};
    // How big the conversation is that continuing would carry, and how long it has been idle.
    const prevSaved = previous ? this.tokensOfDetail(project, previousDetail) : null;
    if (previous && (!prevSaved || !Tokens.hasUsage(prevSaved))) this.backfillTokensNow(project, slug);
    const last = previous && this.tokenSummary(this.tokenRecord(project, previousDetail));
    const auto = { agent, size:last?.lastRequest?.input ?? null, model:last?.lastRequest?.model || "", endedAt:labelTime(previousFront.ended) || last?.lastRequest?.at || 0 };
    const task = TaskContext.taskDecision({ slug,doc,step,front:detailFront,previous,previousFront,auto });
    step.taskId = task.id;
    this.store.writeText(project,detail,F.setFront(md,{ "task id":task.id,"task mode":task.mode,"task continued from":task.from || null,"task why":task.why || null }));
    return { task, previous, sameWorkRecovery:Boolean(detailFront["context sent"]) };
  }
  // The last measured request of the conversation this agent would otherwise have resumed on this line: its latest Work here.
  lastConversation(project, slug, steps, step, agent) {
    const target = step.replaces || step.continuedFromWork;
    for (const s of target ? steps.filter(work => work.id === target) : steps.slice(0, step.index).reverse()) {
      if (!F.AGENT_LIKE(s) || (s.kind === "review") !== (step.kind === "review")) continue;
      const t = this.tokenSummary(this.tokenRecord(project, this.stepDetail(project, slug, s)));
      if (t?.lastRequest && (t.lastRequest.agent || s.who) === agent) return t.lastRequest;
    }
    return null;
  }
  // ---------- Token usage of Works that ran before it was saved ----------
  // The agents' own usage reports are in the line's run log. They are read back once, in the background and one line at a time;
  // a small file remembers the size of each log read, so a log is read again only when it has grown. No model is called.
  runLogOf(project, slug) { return path.join(this.directory, "runs", project.id, `${slug.replace(/[^\p{L}\p{N}-]/gu, "_")}.log`); }
  backfillState() {
    if (this.tokenBackfill) return this.tokenBackfill;
    const file = path.join(this.directory, "token-backfill.json");
    let done = {}; try { done = JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch { /* None read yet. */ }
    return (this.tokenBackfill = { file, done, queue:[], queued:new Set(), busy:false });
  }
  // `stepId`, a finished Work with no usage: one done in its agent's own app is looked for once in that app's transcript.
  queueTokenBackfill(project, slug, stepId = "") {
    const b = this.backfillState(), key = this.key(project, slug), app = Boolean(stepId) && !(b.appTried ||= new Set()).has(`${key}/${stepId}`);
    if (b.queued.has(key) || (b.checked?.has(key) && !app)) return;
    let log = false;
    if (!b.checked?.has(key)) {
      (b.checked ||= new Set()).add(key);
      const stat = fs.statSync(this.runLogOf(project, slug), { throwIfNoEntry:false });
      log = Boolean(stat && b.done[key] !== `${BACKFILL_VERSION}:${stat.size}` && stat.size <= BACKFILL_MAX_BYTES);
    }
    if (!log && !app) return;
    b.queued.add(key); b.queue.push({ project, slug, key, log, stepId });
    if (!b.busy) this.drainTokenBackfill();
  }
  async drainTokenBackfill() {
    const b = this.backfillState(); b.busy = true;
    try {
      while (b.queue.length && !this.closing && !this.closed) {
        // Yield while a project's initial startup preview or cold hydration is in flight (PE-2608).
        const starting = this.inflightStartup?.size > 0 || this.inflightState?.size > 0;
        if (starting) {
          await new Promise(resolve => setTimeout(resolve, 1000).unref?.());
          continue;
        }
        const job = b.queue.shift();
        if (job.log) try { this.backfillTokens(job.project, job.slug, await fs.promises.readFile(this.runLogOf(job.project, job.slug), "utf8")); } catch { /* A log that cannot be read is left alone. */ }
        try { this.backfillAntigravityTokens(job.project, job.slug); } catch { /* Looked for again after a restart. */ }
        try { await this.backfillAppTokens(job.project, job.slug); } catch { /* Looked for again after a restart. */ }
        if (job.stepId) (b.appTried ||= new Set()).add(`${job.key}/${job.stepId}`);
        b.queued.delete(job.key);
        await new Promise(resolve => setTimeout(resolve, 50).unref?.());
      }
    } finally { b.busy = false; }
  }
  backfillTokensNow(project, slug) {
    try { this.backfillAntigravityTokens(project, slug); } catch { /* The Work starts without it. */ }
    const log = this.runLogOf(project, slug), stat = fs.statSync(log, { throwIfNoEntry:false });
    if (!stat || stat.size > BACKFILL_MAX_BYTES || this.backfillState().done[this.key(project, slug)] === `${BACKFILL_VERSION}:${stat.size}`) return;
    try { this.backfillTokens(project, slug, fs.readFileSync(log, "utf8")); } catch { /* The Work starts without it. */ }
  }
  // Upgrade saved Antigravity ACP token records that only recorded turn-aggregate prompt usage, using Antigravity's transcript.
  backfillAntigravityTokens(project, slug) {
    if (!this.isLine(project, slug)) return;
    const b = this.backfillState(), key = this.key(project, slug), live = this.runs.get(key);
    const doc = F.parseLine(this.readDoc(project, slug));
    const env = this.conversations?.env || process.env, home = this.conversations?.home;
    const cwd = this.workdirOf(project, slug, doc, null) || this.codePath(this.lineGit(project, doc)) || project.docsPath;
    const pickFile = sid => {
      for (const candidate of [antigravityTranscript(sid, env, home), antigravityLiveTranscript(sid, env, home)]) {
        if (!candidate) continue;
        const st = fs.statSync(candidate, { throwIfNoEntry:false });
        if (st?.isFile() && st.size <= BACKFILL_MAX_BYTES) return { file:candidate, size:st.size };
      }
      return null;
    };
    let wrote = 0, remembered = false;
    for (const step of doc.steps) {
      const detail = F.detailPath(slug, step.id), file = TaskContext.taskFile(slug, step.id), tried = `${key}/${step.id}`;
      if (!F.AGENT_LIKE(step) || !step.done || live?.stepId === step.id || this.stepDetail(project, slug, step) !== detail || !this.store.exists(project, file)) continue;
      const saved = this.tokensOfDetail(project, detail);
      if (!saved || Tokens.hasUsage(saved) || !saved.attempts?.some(a => a.agent === "antigravity")) continue;
      (b.appTried ||= new Set()).add(tried);
      const sids = [...new Set(saved.attempts.filter(a => a.agent === "antigravity").map(a => a.sessionId || (a.requests || []).map(r => /^acp:([^:]+):/.exec(r?.id || "")?.[1]).find(Boolean) || (a.results || []).map(id => /^acp:([^:]+):/.exec(id || "")?.[1]).find(Boolean) || "").filter(Boolean))];
      if (!sids.length) continue;
      const picked = new Map(sids.map(sid => [sid, pickFile(sid)]));
      const looked = `agy:${tried}`, stamp = `${BACKFILL_VERSION}:${sids.map(sid => `${sid}=${picked.get(sid)?.size || 0}`).join(",")}`;
      if (b.done[looked] === stamp) continue;
      const front = this.store.exists(project, detail) ? F.splitFront(this.store.readText(project, detail).text).front : {};
      const upgraded = Backfill.withAntigravityTranscript(saved, sid => {
        const info = picked.get(sid);
        if (!info) return "";
        try { return fs.readFileSync(info.file, "utf8"); } catch { return ""; }
      }, { cwd, detailEndedAt:labelTime(front.ended) });
      if (upgraded) {
        this.store.writeText(project, file, JSON.stringify(upgraded));
        wrote++;
        if (looked in b.done) { delete b.done[looked]; remembered = true; }
      } else {
        b.done[looked] = stamp;
        remembered = true;
      }
    }
    if (remembered) try { writeAtomic(b.file, JSON.stringify(b.done)); } catch { /* Looked for again next time. */ }
    if (wrote) this.changedState(project);
  }
  backfillTokens(project, slug, text) {
    const b = this.backfillState(), key = this.key(project, slug), runs = Backfill.sections(text), live = this.runs.get(key);
    let wrote = 0;
    const doc = this.isLine(project, slug) ? F.parseLine(this.readDoc(project, slug)) : null;
    if (doc) for (const step of doc.steps) {
      const detail = F.detailPath(slug, step.id), file = TaskContext.taskFile(slug, step.id);
      if (!F.AGENT_LIKE(step) || live?.stepId === step.id || this.stepDetail(project, slug, step) !== detail || !this.store.exists(project, detail)) continue;
      // Saved usage is kept as it is; only what the Work read is added to it, when it was saved before PenEcho recorded reads or all of them.
      // Saved evidence with no usage at all, from an agent whose usage PenEcho could not read yet, gets it from the log.
      // Claude totals saved before each turn's result was added up are mended from the log once (BACKFILL_VERSION 4).
      const saved = this.store.exists(project, file) ? this.tokensOfDetail(project, detail) : null;
      const complete = saved && Tokens.hasUsage(saved) && Tokens.readsRecorded(saved), mend = complete && !saved.totalsMended && saved.attempts.some(a => a.agent === "claude");
      const reread = complete && saved.readsVersion !== Tokens.READS_VERSION;
      if (saved && (!step.done || complete && !mend && !reread)) continue;
      const mine = runs.filter(r => r.label === step.label);
      if (!mine.length) continue;
      const kimi = this.conversations?.kimi ? (id, since, until) => kimiUsageRecords(this.conversations.kimi, id, since, until) : null;
      const fromLog = Backfill.evidenceFor({ workId:`${project.id}/${slug}/${step.id}`, runs:mine, model:F.splitFront(this.store.readText(project, detail).text).front.model || "", log:path.basename(this.runLogOf(project, slug)), kimi,
        cwd:this.workdirOf(project, slug, doc, null) || this.codePath(this.lineGit(project, doc)) || project.docsPath });
      const reads = saved && Tokens.hasUsage(saved) && (!complete || reread) ? Backfill.withReads(saved, fromLog) : null;
      const evidence = !saved ? fromLog : mend ? Backfill.withTotals(reads || saved, fromLog) || reads : Tokens.hasUsage(saved) ? reads : Backfill.withUsage(saved, fromLog);
      if (evidence) { this.store.writeText(project, file, JSON.stringify(evidence)); wrote++; }
    }
    b.done[key] = `${BACKFILL_VERSION}:${fs.statSync(this.runLogOf(project, slug), { throwIfNoEntry:false })?.size || 0}`;
    try { writeAtomic(b.file, JSON.stringify(b.done)); } catch { /* Read again next time. */ }
    if (wrote) this.changedState(project);
  }
  // Works done in an agent's own app are read into the line from its transcript, which also keeps the usage of each request: Claude's, and Codex's rollout (PE-503).
  // Each finished Work with no usage is looked for once: in the conversations its activity came from, in the time that activity spans.
  async backfillAppTokens(project, slug) {
    const b = this.backfillState(), key = this.key(project, slug), conv = this.conversations;
    if (!conv || !this.isLine(project, slug)) return;
    const live = this.runs.get(key), appTried = (b.appTried ||= new Set());
    const candidates = F.parseLine(this.readDoc(project, slug)).steps.filter(step => {
      const detail = F.detailPath(slug, step.id), file = TaskContext.taskFile(slug, step.id), tried = `${key}/${step.id}`;
      return F.AGENT_LIKE(step) && step.done && live?.stepId !== step.id && !appTried.has(tried) && !this.store.exists(project, file) && this.stepDetail(project, slug, step) === detail && this.store.exists(project, detail);
    });
    if (!candidates.length) return;
    const rows = this.activity.load(project, slug).rows;
    // This line's own conversations. Each transcript is streamed line by line once for all eligible Works
    // without buffering raw JSONL lines or joining multi-hundred-MB strings in memory.
    const lineRecs = [];
    for (const rec of this.projectConversations(project)) {
      if ((rec.agent === "claude" || rec.agent === "codex") && rec.slug === slug) lineRecs.push(rec);
    }
    const sizeOf = full => (fs.statSync(full, { throwIfNoEntry:false }) || fs.statSync(`${full}.zst`, { throwIfNoEntry:false }))?.size || 0;
    const todo = [];
    for (const step of candidates) {
      const detail = F.detailPath(slug, step.id), file = TaskContext.taskFile(slug, step.id), tried = `${key}/${step.id}`;
      appTried.add(tried);
      // Tool rows from an app carry "<conversation id>:<tool id>". A Work with no rows of its own is found by its start and end, in this line's app conversations.
      const mine = rows.filter(r => r.step === step.id && r.at > 0), front = F.splitFront(this.store.readText(project, detail).text).front;
      const ids = new Map(mine.map(r => /^([0-9a-f]{8}-[0-9a-f-]{27}):/.exec(r.id || "")?.[1]).filter(Boolean).map(id => [id, conv.records[conv.key("codex", id)] ? "codex" : "claude"]));
      const named = ids.size;
      for (const rec of lineRecs) if ((!step.who || rec.agent === step.who) && (rec.stepId === step.id || !named && (!rec.startedHere || rec.resumedElsewhere))) ids.set(rec.id, rec.agent);
      // Its rows can miss the ends of its time: Codex writes a request's usage after the reply it gave. The Work's own minutes still hold it.
      const started = labelTime(front.started), ended = labelTime(front.ended) && labelTime(front.ended) + 60000;
      const since = mine.length ? Math.min(Math.min(...mine.map(r => r.at)) - 1000, started || Infinity) : started, until = mine.length ? Math.max(Math.max(...mine.map(r => r.at)) + 1000, ended || 0) : ended;
      if (!ids.size || !since || until <= since) continue;
      const sources = [...ids].map(([id, agent]) => {
        if (agent === "codex") return { id, agent, full:conv.codexRollout(id), via:conv.records[conv.key("codex", id)]?.via || "Codex" };
        const rec = conv.records[conv.key("claude", id)];
        return { id, agent, full:rec?.file || this.claudeTranscript(id), via:rec?.via || "Claude Code" };
      }).filter(source => source.full);
      if (!sources.length) continue;
      // A Work its transcripts had nothing for is not read again after a restart, until one of them changes.
      const looked = `app:${tried}`, seen = `${BACKFILL_VERSION}:${since}:${until}:${sources.map(source => `${source.id}=${sizeOf(source.full)}`).join(",")}`;
      if (b.done[looked] === seen) continue;
      const workId = `${project.id}/${slug}/${step.id}`;
      const codexSources = sources.filter(s => s.agent === "codex");
      const claudeSources = sources.filter(s => s.agent === "claude");
      todo.push({
        step, detail, file, looked, seen, since, until, workId,
        codexObs:codexSources.map(source => ({ source, obs:Backfill.createRolloutObserver({ workId, since, until, via:source.via, threadId:source.id }) })),
        claudeSources,
        claudeObs:claudeSources.length ? Backfill.createTranscriptObserver({ workId, since, until, via:claudeSources[0].via }) : null,
      });
    }
    if (!todo.length) return;
    // Stream each unique Codex rollout file at most once across all eligible candidates.
    const codexByFile = new Map();
    for (const item of todo) {
      for (const entry of item.codexObs) {
        let list = codexByFile.get(entry.source.full);
        if (!list) codexByFile.set(entry.source.full, list = []);
        list.push(entry.obs);
      }
    }
    for (const [full, observers] of codexByFile) {
      if (this.closing || this.closed) return;
      try {
        for await (const line of rolloutLines(full)) {
          if (this.closing || this.closed) return;
          if (!line.includes('"token_count"') && !line.includes('"turn_context"')) continue;
          let o; try { o = JSON.parse(line); } catch { continue; }
          for (const obs of observers) obs.observe(o);
        }
      } catch { /* Gone: nothing to count. */ }
    }
    // Stream each unique Claude transcript file at most once across all eligible candidates.
    const claudeByFile = new Map();
    for (const item of todo) {
      if (!item.claudeObs) continue;
      for (const source of item.claudeSources) {
        let bucket = claudeByFile.get(source.full);
        if (!bucket) claudeByFile.set(source.full, bucket = { minSince:Infinity, maxUntil:0, observers:[] });
        if (item.since < bucket.minSince) bucket.minSince = item.since;
        if (item.until > bucket.maxUntil) bucket.maxUntil = item.until;
        bucket.observers.push(item.claudeObs);
      }
    }
    for (const [full, bucket] of claudeByFile) {
      if (this.closing || this.closed) return;
      try {
        for await (const line of rolloutLines(full)) {
          if (this.closing || this.closed) return;
          if (!line.includes('"assistant"') && !line.includes('"tool_result"')) continue;
          let o; try { o = JSON.parse(line); } catch { continue; }
          const at = Date.parse(o?.timestamp || "");
          if (!Number.isFinite(at) || at < bucket.minSince || at > bucket.maxUntil) continue;
          for (const obs of bucket.observers) obs.observe(o, at);
        }
      } catch { /* Gone: nothing to count. */ }
    }
    let wrote = 0, remembered = false;
    for (const item of todo) {
      let evidence = null;
      for (const entry of item.codexObs) evidence ||= entry.obs.finish();
      if (item.claudeObs) evidence = item.claudeObs.finish() || evidence;
      if (evidence) { this.store.writeText(project, item.file, JSON.stringify(evidence)); wrote++; if (item.looked in b.done) { delete b.done[item.looked]; remembered = true; } }
      else { b.done[item.looked] = item.seen; remembered = true; }
    }
    if (remembered) try { writeAtomic(b.file, JSON.stringify(b.done)); } catch { /* Looked for again next time. */ }
    if (wrote) this.changedState(project);
  }
  claudeTranscript(id) {
    const root = this.conversations?.claudeProjects;
    if (!root || !/^[0-9a-f-]{36}$/.test(id)) return "";
    try { for (const folder of fs.readdirSync(root)) { const full = path.join(root, folder, `${id}.jsonl`); if (fs.existsSync(full)) return full; } } catch { /* No Claude here. */ }
    return "";
  }
  saveTokens(project, slug, run, { immediate = false, checkpoint = false } = {}) {
    if (!run.tokenEvidence) return;
    run.tokenDirty = true;
    run.tokenCanonicalDirty = true;
    run.tokenDirtyOffset ??= run.frameOffset ?? run.child?.offsets?.out;
    run.tokenRev = (run.tokenRev || 0) + 1;
    this.bumpTelemetry(project?.id || "", { slug });
    const activeRun = !immediate && !this.closing && !run.stopping && !run.detaching && !run.tokenAttempt?.endedAt;
    if (activeRun && !checkpoint) {
      if (!run.tokenTimer) {
        run.tokenTimer = setTimeout(() => {
          run.tokenTimer = null;
          try {
            if (!this.ownerLost(run) && !this.isStaleLaunch(project, slug, run.stepId, run.launchId)) {
              const stillActive = !this.closing && !run.stopping && !run.detaching && !run.tokenAttempt?.endedAt;
              this.saveTokens(project, slug, run, stillActive ? { checkpoint:true } : { immediate:true });
            }
          } catch { /* Accounting cannot stop the agent. */ }
        }, 1500);
        run.tokenTimer.unref();
      }
      return;
    }
    clearTimeout(run.tokenTimer); run.tokenTimer = null;
    if (activeRun && checkpoint) {
      try {
        const liveFile = this.liveTokenPath(project, slug, run.stepId);
        if (liveFile) {
          fs.mkdirSync(path.dirname(liveFile), { recursive:true });
          writeAtomic(liveFile, JSON.stringify(run.tokenEvidence));
          this.liveTokenKeysSet().add(this.liveTokenSafeKey(project, slug, run.stepId));
        }
        const held = run.tokenDirtyOffset != null;
        run.tokenDirty = false; run.tokenDirtyOffset = null;
        if (held) this.keepNote(project, slug, run);
      } catch { /* Accounting cannot stop the agent. */ }
      return;
    }
    try {
      this.store.writeText(project, TaskContext.taskFile(slug, run.stepId), JSON.stringify(run.tokenEvidence));
      this.removeLiveTokenCheckpoint(project, slug, run.stepId);
      const held = run.tokenDirtyOffset != null;
      run.tokenDirty = false; run.tokenCanonicalDirty = false; run.tokenDirtyOffset = null;
      if (held) this.keepNote(project, slug, run);
    } catch { /* Accounting cannot stop the agent. */ }
  }
  observeTokens(project, slug, run, value) {
    if (!run.tokenEvidence || !run.tokenAttempt) return;
    let event = value; if (typeof value === "string") { try { event = JSON.parse(value); } catch { return; } }
    if (Tokens.observe(run.tokenEvidence,run.tokenAttempt,event,{ threadId:run.threadId,turnId:run.turnId })) { this.saveTokens(project,slug,run); this.checkSpendCap(project, slug, run); }
    if (run.agent === "claude" && event?.type === "assistant") this.settleClaudeOutput(project, slug, run).catch(() => {});
  }
  // A streamed Claude request reports a placeholder for its output until its turn ends, so a running Work's percent read high (PE-564).
  // Claude's transcript has each request's real output as soon as that request ends: read what it added since the last look.
  async settleClaudeOutput(project, slug, run, force = false) {
    const a = run.tokenAttempt;
    if (run.settling && force) run.settleAgain = true;
    if (!a?.sessionId || run.settling || (!force && Date.now() - (run.settledAt || 0) < OUTPUT_LOOK_MS)) return;
    run.settling = true; run.settledAt = Date.now();
    let handle = null;
    try {
      if (run.transcript?.id !== a.sessionId) run.transcript = { id:a.sessionId, file:this.claudeTranscript(a.sessionId), offset:0, rest:"", decoder:new StringDecoder("utf8"), waiting:new Map() };
      const look = run.transcript;
      if (!look.file) return;
      handle = await fs.promises.open(look.file, "r");
      const { size } = await handle.stat();
      // A long resumed conversation: this Work's requests are at its end.
      if (!look.offset) look.offset = Math.max(0, size - OUTPUT_LOOK_BYTES);
      const fresh = [];
      if (size > look.offset) {
        const buffer = Buffer.alloc(size - look.offset);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, look.offset);
        look.offset += bytesRead;
        const split = takeLines(look.rest, look.decoder.write(buffer.subarray(0, bytesRead))), lines = split.lines;
        look.rest = split.rest;
        for (const line of lines) {
          if (!line.includes('"output_tokens"')) continue;
          try { const o = JSON.parse(line); if (o.type === "assistant" && o.message?.id && !o.isSidechain && Date.parse(o.timestamp || "") >= a.startedAt - 1000) fresh.push(o.message); } catch { /* A broken line says nothing. */ }
        }
      }
      // A request can reach the transcript before PenEcho has read its streamed event: it is tried again at the next look.
      const messages = [...look.waiting.values(), ...fresh];
      if (!messages.length) return;
      const { touched, unknown } = Tokens.settleOutput(run.tokenEvidence, a, messages);
      look.waiting = new Map(messages.filter(m => unknown.includes(m.id)).slice(-50).map(m => [m.id, m]));
      if (touched) this.saveTokens(project, slug, run, { immediate:force });
    } catch { /* Accounting cannot stop the agent. */ } finally {
      await handle?.close().catch(() => {}); run.settling = false;
      if (run.settleAgain) { run.settleAgain = false; this.settleClaudeOutput(project, slug, run, true).catch(() => {}); }
    }
  }
  recordRunnerModel(project, slug, run, value, source) {
    const model = concreteModel(value);
    if (!model || run.modelSeen === model || run.stopping) return;
    try {
      const rel = F.detailPath(slug, run.stepId);
      this.store.writeText(project, rel, F.setFront(this.store.readText(project, rel).text, { model, "runtime source":source }));
      run.modelSeen = model;
    } catch { /* Model metadata cannot stop the Work. */ }
  }
  captureOpenCodeModel(project, slug, run) {
    const attempt = run.tokenAttempt, started = attempt?.startedAt || run.started;
    if (!run.sessionId || !started || run.stopping) return;
    const ids = run.openCodeMessageId ? [...new Set([...(attempt?.requests.map(r => r.id) || []), run.openCodeMessageId])] : [];
    const rows = this.conversations.openCodeModels(run.sessionId, { ids, started, ended:Date.now() }).filter(row => concreteModel(row.model));
    if (!rows.length) return;
    rows.sort((a, b) => b.at - a.at);
    const models = new Map(rows.map(r => [r.id, r.model]));
    if (attempt) Tokens.recordRequestModels(run.tokenEvidence, attempt, models);
    const latest = ids.length ? ids.findLast(id => models.has(id)) : rows[0].id;
    // An older assistant message cannot replace the latest request's streamed model.
    if (!run.openCodeModelId || ids.indexOf(latest) >= ids.indexOf(run.openCodeModelId)) {
      this.recordRunnerModel(project, slug, run, models.get(latest), "OpenCode assistant message");
    }
    return true;
  }
  // Pull newly completed per-step PLANNER_RESPONSE usage (including billed ERROR steps) and mid-turn retry ERROR_MESSAGE notices
  // from Antigravity's live compact transcript during an ACP run.
  pullAntigravityUsage(project, slug, run, { fromUsageNote = false } = {}) {
    if (run.agent !== "antigravity" || run.keepMode?.protocol !== "acp" || !run.sessionId || run.stopping || run.detaching) return;
    const a = run.tokenAttempt;
    if (a && !a.sessionId) a.sessionId = run.sessionId;
    const scheduleFollowup = () => {
      if (!fromUsageNote || run.agyUsageRetryTimer || a?.endedAt) return;
      run.agyUsageRetryTimer = setTimeout(() => {
        run.agyUsageRetryTimer = null;
        if (!this.ownerLost(run) && !run.stopping && !run.detaching && !run.ending) this.pullAntigravityUsage(project, slug, run);
      }, 200);
      run.agyUsageRetryTimer.unref?.();
    };
    try {
      const env = this.conversations?.env || process.env, home = this.conversations?.home;
      const file = run.agyUsageFile || antigravityLiveTranscript(run.sessionId, env, home);
      if (!file) { scheduleFollowup(); return; }
      run.agyUsageFile = file;
      const st = fs.statSync(file, { throwIfNoEntry:false });
      if (!st?.isFile()) { scheduleFollowup(); return; }
      const MAX_CHUNK = 2 * 1024 * 1024;
      let offset = Number.isFinite(run.agyUsageOffset) ? run.agyUsageOffset : 0;
      if (st.size <= offset) { scheduleFollowup(); return; }
      if (st.size - offset > MAX_CHUNK) {
        offset = Math.max(0, st.size - MAX_CHUNK);
        const { next } = readPlain(file, offset, Math.min(st.size, offset + 65536), 65536);
        if (next > offset) offset = next;
      }
      const { lines, next } = readPlain(file, offset, st.size, MAX_CHUNK);
      run.agyUsageOffset = next;
      const since = ((a?.startedAt || run.started || 0) > 0) ? (a?.startedAt || run.started || 0) - 2000 : 0;
      const minStep = Number.isInteger(run.agyUsageFloorStep) ? run.agyUsageFloorStep : -1;
      const rawBlock = lines.join("\n");
      if (run.tokenEvidence && a && !a.endedAt) {
        const items = Backfill.antigravityTranscriptEvents(rawBlock, {
          sessionId:run.sessionId,
          since,
          minStep,
          includeReads:false,
          fallbackAt:Date.now(),
        });
        let touched = false;
        for (const item of items) {
          if (Tokens.observe(run.tokenEvidence, a, item.event, { at:item.at })) touched = true;
        }
        if (touched) this.saveTokens(project, slug, run);
      }
      if (!run.ending) {
        for (const raw of lines) {
          if (!raw || raw[0] !== "{" || !raw.includes('"ERROR_MESSAGE"')) continue;
          let o; try { o = JSON.parse(raw); } catch { continue; }
          if (!o || o.type !== "ERROR_MESSAGE") continue;
          const idx = Number.isInteger(o.step_index) ? o.step_index : -1;
          if (minStep >= 0 && idx >= 0 && idx <= minStep) continue;
          const parsedAt = Date.parse(o.created_at || "");
          if (since > 0 && Number.isFinite(parsedAt) && parsedAt < since) continue;
          const retry = o.status !== "ERROR" && parseAntigravityRetry(o.error || o.content);
          if (!retry) continue;
          const id = `agy-retry-${idx >= 0 ? idx : next}`;
          if (!this.activity.findById(project, slug, this.scopeActivityId(run, id), run.stepId)) {
            this.applyChanges(project, slug, run, [
              ...flushAcpThought(run),
              { add:{ ...retry, id, ...(Number.isFinite(parsedAt) && parsedAt > 0 ? { at:parsedAt } : {}) } },
            ]);
          }
        }
      }
    } catch { /* Transcript may not be flushed yet; the next step or finishTokens checks again. */ }
  }
  // At the end of an Antigravity ACP attempt, settle every per-step request and aligned tool read from Antigravity's transcript.
  settleAntigravityUsage(project, slug, run) {
    const a = run.tokenAttempt;
    if (run.agent !== "antigravity" || run.keepMode?.protocol !== "acp" || !run.sessionId || !run.tokenEvidence || !a || a.endedAt) return;
    if (!a.sessionId) a.sessionId = run.sessionId;
    try {
      const env = this.conversations?.env || process.env, home = this.conversations?.home;
      let file = "";
      for (const candidate of [antigravityTranscript(run.sessionId, env, home), antigravityLiveTranscript(run.sessionId, env, home)]) {
        if (!candidate) continue;
        const st = fs.statSync(candidate, { throwIfNoEntry:false });
        if (st?.isFile() && st.size <= BACKFILL_MAX_BYTES) { file = candidate; break; }
      }
      if (!file) return;
      const text = fs.readFileSync(file, "utf8");
      const items = Backfill.antigravityTranscriptEvents(text, {
        sessionId:run.sessionId,
        since:(a.startedAt || run.started || 0) - 2000,
        until:Date.now() + 2000,
        minStep:Number.isInteger(run.agyUsageFloorStep) ? run.agyUsageFloorStep : -1,
        includeReads:true,
        fallbackAt:Date.now(),
      });
      if (!items.some(item => item.event.type === "PLANNER_RESPONSE")) return;
      if (!a.cwd && run.workdir) a.cwd = run.workdir;
      const hasReads = items.some(item => item.event.type === "antigravity_transcript_read");
      if (hasReads) a.reads = [];
      for (const item of items) Tokens.observe(run.tokenEvidence, a, item.event, { at:item.at });
    } catch { /* Accounting cannot stop the Work. */ }
  }
  finishTokens(project, slug, run) {
    if (run.agyUsageRetryTimer) { clearTimeout(run.agyUsageRetryTimer); run.agyUsageRetryTimer = null; }
    if (run.agent === "opencode") this.captureOpenCodeModel(project, slug, run);
    if (!run.tokenAttempt) return;
    if (run.agent === "antigravity" && run.keepMode?.protocol === "acp") this.settleAntigravityUsage(project, slug, run);
    // Kimi prints no usage while it runs. Its own log has it, for each request of this run.
    if (run.agent === "kimi" && run.sessionId && !run.tokenAttempt.requests.length && this.conversations?.kimi)
      for (const o of kimiUsageRecords(this.conversations.kimi, run.sessionId, run.started - 1000)) Tokens.observe(run.tokenEvidence,run.tokenAttempt,o,{ at:o.time });
    if (!run.modelSeen && run.agent !== "codex" && run.agent !== "opencode") {
      this.recordRunnerModel(project, slug, run, run.tokenAttempt.requests.findLast(r => r.model)?.model, "request usage");
    }
    Tokens.finish(run.tokenEvidence,run.tokenAttempt);
    this.saveTokens(project,slug,run,{ immediate:true });
    // The requests' own outputs too, so each one in the evidence is real, not only the Work's total.
    if (run.agent === "claude") this.settleClaudeOutput(project, slug, run, true).catch(() => {});
    if (run.sessionId) this.remember(project,slug,run.session,run.sessionId,run.kind,run.workdir,{ taskId:run.taskId,policyVersion:run.promptVersion,workId:run.stepId,config:run.config,agent:run.agent,...this.ranModel(project,slug,run),...(run.orchBrief ? { orchBrief:run.orchBrief } : {}),...(run.skillsSent ? { skillsSent:run.skillsSent } : {}),cumulative:run.tokenAttempt.lastCumulative || (run.exactResume ? run.tokenAttempt.cumulativeBaseline : null) });
  }
};
