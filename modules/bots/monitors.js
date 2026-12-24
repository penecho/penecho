"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { writeAtomic } = require("../projects/store.js");
const { loadSqlite } = require("../../packages/platform/sqlite.js");
const { hashText, NOT_SENT } = require("../projects/format.js");
const { projectsOf } = require("../../packages/shared/bots-core.js");
const LINE_STATUS = require("../../packages/shared/line-status.js");
const { resultOfTask } = require("./present.js");
const { publish } = require("./watcher.js");

const WATCH_MIN_MINUTES = 1, WATCH_DEFAULT_MINUTES = 2, WATCH_MAX_MINUTES = 1440;
const MAX_TARGETS_PER_WATCH = 32;
const MAX_ENDED_IN_MEMORY = 128;
const keyOf = t => t.projectId + "\0" + t.slug;
const targetSet = targets => JSON.stringify(targets.map(keyOf).sort());
const active = w => w.state === "active";
const ended = w => w.state === "off" || w.state === "completed";
const failure = (code,message,status = 400) => Object.assign(new Error(message),{ code,status });
const scopeError = () => failure("BOT_SCOPE","Choose Tasks this Bot can access.");
const pick = (w,zh,en) => w.lang === "zh" ? zh : en;

function ensurePrivateFile(filePath) {
  try {
    if (fs.existsSync(filePath) && (fs.statSync(filePath).mode & 0o077)) {
      fs.chmodSync(filePath,0o600);
    }
  } catch { /* Ignore if file was removed or platform lacks POSIX modes. */ }
}

function serializeForStore(w) {
  if (!ended(w)) return JSON.stringify(w);
  const { signatures, ...rest } = w;
  return JSON.stringify(rest);
}

function openMonitorDb(directory) {
  const sqlite = loadSqlite();
  if (!sqlite?.DatabaseSync) return null;
  const botsDir = path.join(directory,"bots");
  fs.mkdirSync(botsDir,{ recursive:true });
  const dbPath = path.join(botsDir,"monitors.sqlite");
  if (!fs.existsSync(dbPath)) {
    const fd = fs.openSync(dbPath,"a",0o600);
    fs.closeSync(fd);
  }
  const db = new sqlite.DatabaseSync(dbPath);
  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 3000;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS bot_monitors (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        state TEXT NOT NULL,
        ended INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0,
        raw_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bot_monitors_ended_updated
        ON bot_monitors(ended, updated_at DESC, created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_bot_monitors_bot_created
        ON bot_monitors(bot_id, created_at ASC, id ASC);
      CREATE INDEX IF NOT EXISTS idx_bot_monitors_bot_ended_created
        ON bot_monitors(bot_id, ended, created_at ASC, id ASC);
    `);
    ensurePrivateFile(dbPath);
    const stmts = {
      upsert:db.prepare(`
        INSERT INTO bot_monitors (id, bot_id, state, ended, created_at, updated_at, raw_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          bot_id = excluded.bot_id,
          state = excluded.state,
          ended = excluded.ended,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at,
          raw_json = excluded.raw_json
      `),
      insertIgnore:db.prepare(`
        INSERT OR IGNORE INTO bot_monitors (id, bot_id, state, ended, created_at, updated_at, raw_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `),
      loadActive:db.prepare("SELECT raw_json FROM bot_monitors WHERE ended = 0 ORDER BY created_at ASC, id ASC"),
      loadRecentEnded:db.prepare("SELECT raw_json FROM bot_monitors WHERE ended = 1 ORDER BY updated_at DESC, created_at DESC, id DESC LIMIT ?"),
      getById:db.prepare("SELECT raw_json FROM bot_monitors WHERE id = ?"),
      listByBot:db.prepare("SELECT id, raw_json FROM bot_monitors WHERE bot_id = ? ORDER BY created_at ASC, id ASC"),
    };
    return { db,stmts,dbPath };
  } catch (err) {
    try { db.close(); } catch {}
    throw err;
  }
}

function migrateLegacyJson(dbStore,legacyFile) {
  if (!fs.existsSync(legacyFile)) return;
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(legacyFile,"utf8"));
  } catch (err) {
    if (err.code !== "ENOENT") console.warn("Ignoring corrupt legacy monitors.json",err);
    return;
  }
  if (!Array.isArray(parsed?.watches)) {
    console.warn("Ignoring invalid legacy monitors.json: missing watches array");
    return;
  }
  dbStore.db.exec("BEGIN IMMEDIATE");
  try {
    for (const w of parsed.watches) {
      if (!w || typeof w !== "object" || typeof w.id !== "string" || typeof w.botId !== "string" || !Array.isArray(w.targets)) continue;
      const isEnded = ended(w) ? 1 : 0;
      const createdAt = Number(w.createdAt) || 0;
      const updatedAt = Number(w.updatedAt || w.createdAt) || 0;
      dbStore.stmts.insertIgnore.run(w.id,w.botId,String(w.state || "off"),isEnded,createdAt,updatedAt,serializeForStore(w));
    }
    dbStore.db.exec("COMMIT");
  } catch (err) {
    try { dbStore.db.exec("ROLLBACK"); } catch {}
    throw err;
  }
  try {
    fs.renameSync(legacyFile,legacyFile+".migrated");
  } catch (err) {
    if (err.code !== "ENOENT") console.warn("Could not rename migrated monitors.json",err);
  }
}

function view(w) {
  const { signatures, ...fields } = w;
  return { ...fields, targets:w.targets.map(t => ({ ...t })), count:w.targets.length,
    ended:ended(w), paused:w.state === "paused" };
}

function cardOf(w) {
  const count = w.targets.length;
  const codes = w.targets.slice(0,2).map(t => t.code).join(pick(w,"、",", "));
  return {
    type:"watch", watchId:w.id, projectId:w.targets[0].projectId,
    title:w.name || codes + (count > 2 ? pick(w,` 等 ${count} 个任务`,` and ${count-2} more`) : ""),
    detail:pick(w,`每 ${w.minutes} 分钟汇报 · 阻塞立即提醒 · 全部完成自动停止`,
      `Every ${w.minutes} min · Immediate blocker alerts · Stops when all Tasks finish`),
    minutes:w.minutes, count, state:w.state,
    done:w.state === "completed" ? pick(w,"已完成 · 自动停止","Completed · Stopped automatically") : w.state === "off" ? pick(w,"已停止","Stopped") : "",
  };
}

function summary(w,snapshot) {
  const { counts:c, tasks, allComplete } = snapshot;
  const labels = pick(w,{ complete:"完成",running:"运行中",blocked:"阻塞",pending:"待处理" },
    { complete:"complete",running:"running",blocked:"blocked",pending:"pending" });
  const heading = allComplete ? pick(w,"已完成 · 自动停止","Completed · Monitoring stopped") : pick(w,"进度","Progress");
  return [
    heading + " · " + cardOf(w).title,
    Object.keys(labels).map(k => (k === "complete" ? c[k]+"/"+tasks.length : c[k])+" "+labels[k]).join(" · "),
    ...tasks.map(t => [t.code,t.title,labels[t.state],t.reason].filter(Boolean).join(" · ")),
  ].join("\n");
}

function validate(minutes,lines) {
  if (!Number.isInteger(minutes) || minutes < WATCH_MIN_MINUTES || minutes > WATCH_MAX_MINUTES)
    throw failure("BOT_INVALID_ARGS","Use an integer from 1 to 1440 minutes.");
  if (!Array.isArray(lines) || !lines.length || lines.length > MAX_TARGETS_PER_WATCH ||
      lines.some(ref => typeof ref !== "string" || !ref.trim() || /[\/\\\0]/.test(ref)))
    throw failure("BOT_INVALID_ARGS","Choose 1 to 32 Task codes or slugs.");
}

async function resolveTargets(service,bot,projects,lines) {
  const visible = projectsOf(bot,projects);
  const indexes = new Map(), targets = new Map();
  async function matches(pool,ref) {
    const hits = [];
    for (const project of pool) {
      const line = service.buildSingleLineFast(project,ref)?.line;
      if (line) hits.push({ project,line });
    }
    if (hits.length) return hits;
    for (const project of pool) {
      if (!indexes.has(project.id)) {
        const { state } = await service.cachedStateAsync(project);
        const index = new Map();
        for (const rows of [state.lines,state.backlog,state.landed]) for (const line of rows || []) {
          for (const id of new Set([line.id,line.code])) {
            if (!index.has(id)) index.set(id,[]);
            index.get(id).push({ project,line });
          }
        }
        indexes.set(project.id,index);
      }
      hits.push(...(indexes.get(project.id).get(ref) || []));
    }
    return hits;
  }
  for (const ref of new Set(lines.map(s => s.trim()))) {
    let hits = await matches(visible,ref);
    if (!hits.length) {
      // Only distinguish a scope miss for projects explicitly supplied by the caller.
      if ((await matches(projects.filter(p => !visible.includes(p)),ref)).length) throw scopeError();
      throw failure("NOT_FOUND","Task not found: "+ref,404);
    }
    if (hits.some(h => !h.line.archived)) hits = hits.filter(h => !h.line.archived);
    if (hits.length > 1) throw failure("WHICH",hits.map(({ project,line }) =>
      [project.name,line.id,line.title].join(" / ")).join("\n"));
    const { project,line } = hits[0];
    const target = {
      projectId:project.id,
      slug:line.id,
      code:line.code || line.id,
      ...(line.createdAt ? { createdAt:line.createdAt } : {}),
    };
    targets.set(keyOf(target),target);
  }
  return [...targets.values()];
}

const questionsOf = qs => (qs || []).filter(q => q && !q.ticked && !q.isSecret && q.text).map(q => q.text);
const isApprovalOf = r => Boolean(r && (r.requestType === "approval" || r.approval));
const isSecretOnly = r => Boolean(r && r.isBlocking !== false && (
  r.isSecret || (!isApprovalOf(r) && Array.isArray(r.questions) && r.questions.length > 0 &&
    !questionsOf(r.questions).length && r.questions.some(q => q?.isSecret))
));

function requestReason(w,r) {
  if (!r || r.isBlocking === false || r.isSecret) return null;
  if (isApprovalOf(r)) {
    const label = String(r.toolName || r.why || questionsOf(r.questions)[0] || "").trim();
    return label ? pick(w,"需要批准 ","Approval required ")+label : pick(w,"需要批准","Approval required");
  }
  const visible = questionsOf(r.questions);
  if (Array.isArray(r.questions) && r.questions.length > 0 && !visible.length && r.questions.some(q => q?.isSecret)) {
    return null;
  }
  return visible.join(" ") || String(r.why || "").trim() || pick(w,"等待回答","Reply needed");
}

function blocker(w,line,runs) {
  const why = String(line.why || "").trim();
  if (/^Out of credits/i.test(why)) return { reason:why };
  if (line.status === "stopped" || line.status === "error" || line.stations?.some(s => s && LINE_STATUS.isWork(s) && s.state === "error"))
    return { stopped:true,reason:why || pick(w,"任务已停止","Task stopped") };
  if (LINE_STATUS.orchOwned(line)) return null;
  let suppressedSecret = false;
  const requests = [];
  for (const run of runs) {
    for (const r of run.pendingRequests?.values() || []) {
      if (!r || r.isBlocking === false) continue;
      const reason = requestReason(w,r);
      if (reason) requests.push({ r,reason });
      else if (isSecretOnly(r)) suppressedSecret = true;
    }
  }
  if (requests.length) {
    const reason = requests.map(x => x.reason).join(" · ");
    return { reason,requests:requests.map(({ r }) => [r.id,r.toolName,r.toolInput]) };
  }
  const asking = line.asking;
  if (asking && typeof asking === "object" && asking.isBlocking !== false && asking.kind !== "reply" &&
      !(asking.kind === "topic" && line.questions?.length)) {
    const reason = requestReason(w,asking);
    if (reason) {
      const hasId = asking.id != null && asking.id !== "";
      return { reason,...(hasId ? { requests:[[asking.id,asking.toolName,asking.toolInput]] } : {}) };
    }
    if (isSecretOnly(asking)) suppressedSecret = true;
  }
  const questions = questionsOf(line.questions);
  if (questions.length) return { reason:questions.join(" ") };
  if (line.questions?.some(q => q && !q.ticked && q.isSecret)) suppressedSecret = true;
  const step = line.stations?.find(s => s && !s.done && !s.off && s.state !== "done" &&
    (s.wait || s.state === "wait") && (s.human || ["human","prototype","grill"].includes(s.kind)));
  if (step) return { reason:step.question || step.title || why || pick(w,"等待确认","Confirmation needed"),step:step.id };
  if (!suppressedSecret && line.status === "waiting" && why !== NOT_SENT && !/^(Waiting for your computer|Working on |Waiting for an available model)/i.test(why))
    return { reason:why || pick(w,"等待回答","Reply needed") };
  return null;
}

function covered(store,botId,t,issue) {
  const last = store.messages(botId,{ limit:2 }).findLast(m => m.role === "notice");
  const card = last?.card;
  if (!card || card.done || card.projectId !== t.projectId || card.line !== t.slug) return false;
  if (issue.stopped) return card.type === "task" && card.state === "stopped";
  if (issue.requests) return issue.requests.length === 1 && card.requestId && card.requestId === String(issue.requests[0][0]);
  return card.asks?.join(" ") === issue.reason || (card.type === "needs" &&
    (card.questions?.map(q => q.text).join(" ") === issue.reason || last.text === issue.reason ||
      (issue.step && card.work === issue.step)));
}

function createBotMonitors({ directory,service,store,push = () => {},notify = () => false,
  openFolders = async () => {},now = Date.now,debounceMs = 50 }) {
  const legacyFile = path.join(directory,"bots","monitors.json");
  let dbStore = openMonitorDb(directory);
  const sqliteEnabled = Boolean(dbStore);
  const watches = new Map(), results = new Map(), pending = new Map();
  const live = new Map(), byTarget = new Map(), endedOrder = new Map();
  const lastInspections = new Map(), dirtyRows = new Map(), rows = new Map();
  let timer = null, closed = false, ticking = null, unsubscribe = null, activeRound = null;

  function unindexTargets(w) {
    if (!w) return;
    for (const t of w.targets) {
      const k = keyOf(t);
      const set = byTarget.get(k);
      if (set) {
        set.delete(w.id);
        if (!set.size) byTarget.delete(k);
      }
    }
  }

  function indexTargets(w) {
    for (const t of w.targets) {
      const k = keyOf(t);
      let set = byTarget.get(k);
      if (!set) { set = new Set(); byTarget.set(k,set); }
      set.add(w.id);
    }
  }

  function index(w) {
    const prev = live.get(w.id);
    if (prev) unindexTargets(prev);
    watches.set(w.id,w);
    if (!sqliteEnabled) rows.set(w.id,serializeForStore(w));
    if (active(w)) {
      live.set(w.id,w);
      indexTargets(w);
      endedOrder.delete(w.id);
    } else {
      live.delete(w.id);
      lastInspections.delete(w.id);
      if (ended(w)) {
        endedOrder.delete(w.id);
        endedOrder.set(w.id,true);
        while (endedOrder.size > MAX_ENDED_IN_MEMORY) {
          const oldestId = endedOrder.keys().next().value;
          endedOrder.delete(oldestId);
          watches.delete(oldestId);
          lastInspections.delete(oldestId);
          if (!sqliteEnabled) rows.delete(oldestId);
        }
      } else {
        endedOrder.delete(w.id);
      }
    }
  }

  if (dbStore) {
    migrateLegacyJson(dbStore,legacyFile);
    for (const row of dbStore.stmts.loadActive.all()) {
      try { index(JSON.parse(row.raw_json)); } catch {}
    }
    const recentEnded = dbStore.stmts.loadRecentEnded.all(MAX_ENDED_IN_MEMORY).reverse();
    for (const row of recentEnded) {
      try { index(JSON.parse(row.raw_json)); } catch {}
    }
  } else {
    try {
      const parsed = JSON.parse(fs.readFileSync(legacyFile,"utf8"));
      if (Array.isArray(parsed?.watches)) {
        for (const w of parsed.watches) index(w);
      }
    } catch (err) {
      if (err.code !== "ENOENT") console.warn("Ignoring corrupt monitors.json",err);
    }
  }

  // Row-level SQLite transaction for dirty watches only; bounded JSON fallback if node:sqlite is unavailable.
  function flush() {
    if (!dirtyRows.size) return;
    if (dbStore) {
      const batch = [...dirtyRows.values()];
      dbStore.db.exec("BEGIN IMMEDIATE");
      try {
        for (const { w,updatedAt } of batch) {
          dbStore.stmts.upsert.run(
            w.id,
            w.botId,
            w.state,
            ended(w) ? 1 : 0,
            Number(w.createdAt) || 0,
            Number(updatedAt) || 0,
            serializeForStore(w)
          );
        }
        dbStore.db.exec("COMMIT");
        dirtyRows.clear();
      } catch (err) {
        try { dbStore.db.exec("ROLLBACK"); } catch {}
        throw err;
      }
      return;
    }
    if (sqliteEnabled) return;
    writeAtomic(legacyFile,'{"watches":['+[...rows.values()].join(",")+']}',{ mode:0o600 });
    dirtyRows.clear();
  }

  function save(w,defer = false) {
    if (ended(w)) delete w.signatures;
    index(w);
    dirtyRows.set(w.id,{ w,updatedAt:now() });
    if (!defer) flush();
  }

  function loadWatch(id) {
    if (watches.has(id)) return watches.get(id);
    if (!dbStore) return null;
    const row = dbStore.stmts.getById.get(id);
    if (!row?.raw_json) return null;
    try { return JSON.parse(row.raw_json); } catch { return null; }
  }

  async function ready() {
    if (service.foldersHeld) await openFolders();
    if (service.foldersHeld || closed) throw failure("BOT_UNAVAILABLE","Task folders unavailable.",503);
  }

  function owned(bot,id) {
    const w = loadWatch(id);
    if (!w || w.botId !== bot.id) throw failure("BOT_NOT_FOUND","Watch not found.",404);
    if (store.get(bot.id).archivedAt) throw scopeError();
    return w;
  }

  function asksOf(project,t,line) {
    const revision = [line.topicHash,line.readRevision,line.questionRev].filter(Boolean).join("/");
    const key = keyOf(t)+"\0"+revision;
    if (revision && results.has(key)) return results.get(key);
    const doc = service.parsedDocIfThere(project,t.slug);
    const asks = doc && resultOfTask(service,project,t.slug,doc)?.asks || [];
    if (revision) {
      results.set(key,asks);
      if (results.size > 256) results.delete(results.keys().next().value);
    }
    return asks;
  }

  function projectsMapFor(round) {
    const list = service.store.projects;
    if (round && round.projectsRef === list && round.projectsLen === list.length) return round.projectsById;
    const map = new Map(list.map(p => [p.id,p]));
    if (round) {
      round.projectsRef = list;
      round.projectsLen = list.length;
      round.projectsById = map;
    }
    return map;
  }

  function rawInspect(project,t,round) {
    if (!project) return { deleted:true,line:null,runs:[],asks:null };
    const key = keyOf(t);
    if (round?.raw.has(key)) return round.raw.get(key);
    const deleted = Boolean(service.store.isDeleted(project,t.slug));
    const line = deleted ? null : (service.buildSingleLineFast(project,t.slug)?.line || null);
    const runs = line ? service.heldWorks(project,t.slug) : [];
    const entry = { deleted,line,runs,asks:null };
    if (round) round.raw.set(key,entry);
    return entry;
  }

  function inspect(w,t,project,round = null) {
    const raw = rawInspect(project,t,round);
    const line = raw.line;
    const task = { ...t,title:line?.title || "",state:"pending" };
    if (!line) return { task,issue:{ reason:pick(w,"任务不存在","Task missing") } };
    const codeMismatch = Boolean(
      t.code && line.code && line.code !== t.code &&
      !(t.code === t.slug && t.createdAt && line.createdAt === t.createdAt)
    );
    const createdMismatch = Boolean(t.createdAt && line.createdAt && line.createdAt !== t.createdAt);
    if (codeMismatch || createdMismatch) {
      return {
        task:{ ...t,title:"",state:"pending" },
        issue:{ replaced:true,reason:pick(w,"任务不存在或已被替换","Task missing or replaced") },
      };
    }
    task.code = line.code || t.code;
    const runs = raw.runs;
    let issue = blocker(w,line,runs);
    // Parent activity is in memory. Do not open an unwatched parent Task.
    if (issue?.stopped && LINE_STATUS.orchOwned(line) && line.orchestratedBySlug &&
        service.heldWorks(project,line.orchestratedBySlug).length) issue = null;
    if (!issue && (runs.length || LINE_STATUS.lineWorking(line) || LINE_STATUS.isReviewPending(line) ||
        LINE_STATUS.orchAnswers(line) || line.status === "working")) task.state = "running";
    else if (!issue && line.status !== "not-started" && (line.archived || line.closed || ["ready","done","landed","closed"].includes(line.status))) {
      if (raw.asks === null) raw.asks = asksOf(project,t,line);
      const asks = raw.asks;
      if (asks.length) issue = { reason:asks.join(" ") };
      else if (!line.unsent && !line.stations?.some(s => s && (s.unsent || (LINE_STATUS.isWork(s) && !s.done && !s.off && !s.closed && !["done","off","closed"].includes(s.state)))))
        task.state = "complete";
    }
    return { task,issue };
  }

  function snapshotOf(w,bot,{ dirtyTargets = null,round = null } = {}) {
    const allProjects = projectsMapFor(round);
    const candidates = [], seen = new Set();
    for (const t of w.targets) {
      if (seen.has(t.projectId)) continue;
      seen.add(t.projectId);
      const p = allProjects.get(t.projectId);
      if (p) candidates.push(p);
    }
    const projects = new Map(projectsOf(bot,candidates).map(p => [p.id,p]));
    const prevMap = lastInspections.get(w.id);
    const inspections = new Map();
    const counts = { complete:0,running:0,blocked:0,pending:0 };
    const signatures = {}, alerts = [];
    const tasks = w.targets.map(t => {
      const key = keyOf(t);
      let inspected;
      if (dirtyTargets && prevMap?.has(key) && !dirtyTargets.has(key)) {
        const cached = prevMap.get(key);
        inspected = { task:{ ...cached.task },issue:cached.issue };
      } else {
        inspected = inspect(w,t,projects.get(t.projectId),round);
      }
      inspections.set(key,{ task:{ ...inspected.task },issue:inspected.issue });
      const { task,issue } = inspected;
      if (issue) {
        task.state = "blocked";
        task.reason = issue.reason.slice(0,600);
        signatures[key] = hashText(JSON.stringify(issue));
        if (signatures[key] !== w.signatures?.[key]) alerts.push({ task,issue });
      }
      counts[task.state]++;
      return task;
    });
    return { snapshot:{ tasks,counts,allComplete:counts.complete === tasks.length },signatures,alerts,inspections };
  }

  function append(bot,message) {
    const saved = store.append(bot.id,message);
    publish(service,store,bot.id,saved);
    if (bot.sync) Promise.resolve().then(() => push(bot.id)).catch(err => console.warn("Watch sync failed",err));
    return saved;
  }

  function emitAlerts(w,bot,alerts) {
    let sent = 0;
    for (const { task,issue } of alerts) {
      if (covered(store,bot.id,task,issue)) continue;
      const title = pick(w,"任务受阻","Task blocked")+" · "+task.code;
      append(bot,{ role:"notice",text:[title,task.title,task.reason].filter(Boolean).join("\n") });
      Promise.resolve().then(() => notify({ title,body:task.reason,projectId:task.projectId,slug:task.slug,kind:"waiting" }))
        .catch(err => console.warn("Watch notification failed",err));
      sent++;
    }
    return sent;
  }

  function revise(w,bot) {
    const msg = w.messageId && store.getMessage(bot.id,w.messageId);
    if (msg?.card?.watchId === w.id) append(bot,{ ...msg,rev:(msg.rev || 0)+1,card:cardOf(w) });
  }

  function scheduleNext(w) {
    pending.delete(w.id);
    w.nextReportAt = active(w) ? now()+w.minutes*60000 : 0;
  }

  function check(w,bot,report,defer = false,{ dirtyTargets = null,round = null } = {}) {
    const { snapshot,signatures,alerts,inspections } = snapshotOf(w,bot,{ dirtyTargets,round });
    const changed = JSON.stringify(signatures) !== JSON.stringify(w.signatures || {});
    if (!snapshot.allComplete && alerts.length) emitAlerts(w,bot,alerts);
    let message;
    if (report || snapshot.allComplete) {
      message = append(bot,{ role:"notice",text:summary(w,snapshot) });
      if (snapshot.allComplete) w.state = "completed";
      scheduleNext(w);
    }
    if (ended(w)) {
      delete w.signatures;
      lastInspections.delete(w.id);
    } else {
      w.signatures = signatures;
      if (active(w)) lastInspections.set(w.id,inspections);
    }
    if (message || changed) save(w,defer);
    if (snapshot.allComplete) revise(w,bot);
    return { watch:view(w),snapshot,message };
  }

  function configure(bot,previous,targets,options) {
    const { minutes = previous?.minutes ?? WATCH_DEFAULT_MINUTES,name = previous?.name || "",
      lang = previous?.lang,paused = previous?.state === "paused" } = options;
    if (typeof name !== "string" || !["","zh","en",undefined].includes(lang) || typeof paused !== "boolean")
      throw failure("BOT_INVALID_ARGS","Invalid watch name, language or pause setting.");
    const w = { ...previous,botId:bot.id,targets,minutes,name:name.trim(),
      lang:lang || (/[\u3400-\u9fff]/.test(name) ? "zh" : "en"),state:paused ? "paused" : "active" };
    if (!previous) {
      w.createdAt = now();
      w.id = "w_"+w.createdAt.toString(36)+crypto.randomBytes(4).toString("hex");
    }
    const { snapshot,signatures,alerts,inspections } = snapshotOf(w,bot);
    if (snapshot.allComplete) w.state = "completed";
    if (active(w)) {
      const others = [...live.values()].filter(x => x.id !== w.id);
      if (others.length >= 50 || others.filter(x => x.botId === bot.id).length >= 10)
        throw failure("BOT_LIMIT","Active watch limit reached.");
    }
    if (previous && active(w) && alerts.length) emitAlerts(w,bot,alerts);
    if (ended(w)) {
      delete w.signatures;
    } else if (active(w) || !previous) {
      w.signatures = signatures;
    } else {
      // While paused, preserve only previously alerted matching signatures so unseen blockers alert on resume.
      w.signatures = Object.fromEntries(
        Object.entries(signatures).filter(([k,v]) => previous.signatures?.[k] === v)
      );
    }
    scheduleNext(w);
    save(w);
    if (active(w)) lastInspections.set(w.id,inspections);
    else lastInspections.delete(w.id);
    arm();
    if (previous && !ended(previous) && snapshot.allComplete) append(bot,{ role:"notice",text:summary(w,snapshot) });
    revise(w,bot);
    return { watch:view(w),snapshot,card:cardOf(w) };
  }

  async function create(bot,{ lines,minutes = WATCH_DEFAULT_MINUTES,name = "",lang = "" } = {},{ projects = [] } = {}) {
    validate(minutes,lines);
    await ready();
    const targets = await resolveTargets(service,bot,projects,lines);
    const current = store.get(bot.id);
    if (closed || current.archivedAt) throw scopeError();
    const key = targetSet(targets);
    const previous = [...watches.values()].find(w => w.botId === bot.id && !ended(w) && targetSet(w.targets) === key);
    return configure(current,previous,targets,{ minutes,name,lang,paused:false });
  }

  async function update(bot,id,options = {},{ projects = [] } = {}) {
    const old = owned(bot,id);
    validate(options.minutes === undefined ? old.minutes : options.minutes,
      options.lines === undefined ? old.targets.map(t => t.slug) : options.lines);
    await ready();
    const targets = options.lines && await resolveTargets(service,bot,projects,options.lines);
    const w = owned(bot,id);
    if (closed || (ended(w) && options.paused !== false)) throw scopeError();
    return configure(store.get(bot.id),w,targets || w.targets,options);
  }

  async function setPaused(bot,id,paused) {
    if (!paused) {
      const { watch,card } = await update(bot,id,{ paused:false });
      return { watch,card };
    }
    const w = owned(bot,id);
    if (!ended(w) && active(w)) {
      w.state = "paused";
      scheduleNext(w);
      save(w);
      arm();
      revise(w,store.get(bot.id));
    }
    return { watch:view(w),card:cardOf(w) };
  }

  async function reportNow(bot,id) {
    owned(bot,id);
    await ready();
    const w = owned(bot,id);
    if (ended(w)) throw scopeError();
    try { return check(w,store.get(bot.id),true); }
    finally { arm(); }
  }

  function stopAllForBot(botId) {
    let count = 0;
    for (const w of watches.values()) if (w.botId === botId && !ended(w)) {
      w.state = "off";
      scheduleNext(w);
      save(w,true);
      count++;
    }
    if (count) {
      flush();
      arm();
    }
    return count;
  }

  // One deadline queue for both coalesced changes and periodic reports.
  const dueAt = w => Math.min(w.nextReportAt,pending.get(w.id)?.at ?? Infinity);
  function arm() {
    clearTimeout(timer);
    timer = null;
    if (closed || ticking) return;
    if (!live.size) {
      unsubscribe?.();
      unsubscribe = null;
      return;
    }
    unsubscribe ??= service.eventBus?.onLineChange?.(changed);
    let next = Infinity;
    for (const w of live.values()) next = Math.min(next,dueAt(w));
    if (next !== Infinity) timer = setTimeout(tick,Math.max(0,next-now())).unref();
  }

  async function drain() {
    const due = [...live.values()].filter(w => dueAt(w) <= now());
    if (!due.length) return;
    const round = { projectsRef:null,projectsLen:-1,projectsById:null,raw:new Map() };
    activeRound = round;
    try {
      for (const [i,w] of due.entries()) {
        if (i) await new Promise(resolve => setImmediate(resolve));
        if (closed) return;
        try {
          await ready();
          if (closed || watches.get(w.id) !== w || !active(w) || dueAt(w) > now()) continue;
          const entry = pending.get(w.id);
          const isReport = w.nextReportAt <= now();
          const dirtyTargets = isReport ? null : (entry?.targets || null);
          pending.delete(w.id);
          const bot = store.get(w.botId);
          if (bot.archivedAt) stopAllForBot(w.botId);
          else check(w,bot,isReport,true,{ dirtyTargets,round });
        } catch (err) {
          if (closed) return;
          console.warn("Watch check failed",w.id,err);
          if (err.code === "BOT_NOT_FOUND") stopAllForBot(w.botId);
          else if (active(w)) {
            const retry = now()+30000;
            if (w.nextReportAt <= now()) w.nextReportAt = retry;
            pending.set(w.id,{ at:retry,targets:null });
          }
        }
      }
    } finally {
      if (activeRound === round) activeRound = null;
    }
  }

  function tick() {
    if (closed) return Promise.resolve();
    if (!ticking) {
      clearTimeout(timer);
      timer = null;
      ticking = drain().finally(() => {
        ticking = null;
        arm();
        if (!closed) flush();
      }).catch(err => console.warn("Watch persistence failed",err));
    }
    return ticking;
  }

  function changed(projectId,slug) {
    if (closed) return;
    const key = projectId + "\0" + slug;
    if (activeRound) activeRound.raw.delete(key);
    const ids = byTarget.get(key);
    if (!ids?.size) return;
    let needArm = false;
    const due = now()+debounceMs;
    for (const id of ids) {
      const entry = pending.get(id);
      if (entry) {
        if (entry.targets) entry.targets.add(key);
      } else {
        pending.set(id,{ at:due,targets:new Set([key]) });
        needArm = true;
      }
    }
    if (!needArm) return;
    if (debounceMs) arm();
    else void tick();
  }

  arm();

  return {
    list(bot,{ includeEnded = false } = {}) {
      if (!includeEnded || !dbStore) {
        return [...watches.values()]
          .filter(w => w.botId === bot.id && (includeEnded || !ended(w)))
          .sort((a,b) => a.createdAt-b.createdAt)
          .map(view);
      }
      const byId = new Map();
      for (const row of dbStore.stmts.listByBot.all(bot.id)) {
        try {
          const w = JSON.parse(row.raw_json);
          if (w?.id) byId.set(w.id,w);
        } catch {}
      }
      for (const { w } of dirtyRows.values()) {
        if (w.botId === bot.id) byId.set(w.id,w);
      }
      return [...byId.values()].sort((a,b) => a.createdAt-b.createdAt).map(view);
    },
    get(id) {
      const w = loadWatch(id);
      return w ? view(w) : null;
    },
    create,update,setPaused,reportNow,stopAllForBot,tick,
    bindCardMessage(id,messageId) {
      const w = loadWatch(id);
      if (!w) return;
      w.messageId = messageId;
      save(w);
      const msg = store.getMessage(w.botId,messageId);
      if (msg?.card?.state !== w.state) revise(w,store.get(w.botId));
    },
    onNotice:({ project,slug }) => changed(project.id,slug),
    activeTimerCount:() => Number(timer !== null),
    close() {
      closed = true;
      clearTimeout(timer);
      timer = null;
      pending.clear();
      lastInspections.clear();
      unsubscribe?.();
      unsubscribe = null;
      try {
        flush();
      } finally {
        if (dbStore) {
          const db = dbStore.db;
          dbStore = null;
          try { db.close(); } catch {}
        }
      }
    },
  };
}

module.exports = { createBotMonitors,WATCH_MIN_MINUTES,WATCH_DEFAULT_MINUTES,WATCH_MAX_MINUTES };
