"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createEventBus } = require("../../packages/platform/event-bus.js");
const { createBotStore } = require("../../modules/bots/store.js");
const { loadSqlite } = require("../../packages/platform/sqlite.js");
const { Service } = require("../../modules/lines/service.js");
const {
  createBotMonitors,
  WATCH_MIN_MINUTES,
  WATCH_DEFAULT_MINUTES,
  WATCH_MAX_MINUTES,
} = require("../../modules/bots/monitors.js");

function makeHarness(t, {
  projects = [{ id: "proj-a", name: "Alpha" }],
  initialLines = {},
  initialDocs = {},
  initialDetails = {},
  foldersHeld = false,
  startNow = 1_700_000_000_000,
  debounceMs = 0,
} = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "bots-monitors-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  let clock = startNow;
  const now = () => clock;
  const advance = (ms) => { clock += ms; return clock; };

  const store = createBotStore({ directory, now });
  t.after(() => store.close());
  store.list(projects);

  const eventBus = createEventBus({ heartbeatMs: 0, coalesceMs: 0 });
  t.after(() => eventBus.close());

  // linesByProject: Map<projectId, Map<slug, lineObj>>
  const linesByProject = new Map();
  for (const p of projects) linesByProject.set(p.id, new Map());
  for (const [pid, mapOrArr] of Object.entries(initialLines)) {
    const m = linesByProject.get(pid) || new Map();
    const list = Array.isArray(mapOrArr) ? mapOrArr : Object.values(mapOrArr);
    for (const l of list) m.set(l.id || l.slug, l);
    linesByProject.set(pid, m);
  }

  // docsByKey: Map<"pid\0slug", doc>
  const docsByKey = new Map(Object.entries(initialDocs));
  // detailsByKey: Map<"pid\0rel", detail>
  const detailsByKey = new Map(Object.entries(initialDetails));
  // runsByKey: Map<"pid\0slug", run[]>
  const runsByKey = new Map();
  // deletedKeys: Set<"pid\0slug">
  const deletedKeys = new Set();

  const counters = {
    buildSingleLineFast: 0,
    cachedStateAsync: 0,
    stateOf: 0,
    detailOf: 0,
    parsedDocIfThere: 0,
    createTopic: 0,
    addAgentTask: 0,
    openFolders: 0,
  };
  const pushes = [];
  const notifications = [];
  const sseEvents = [];

  const origPublish = eventBus.publish.bind(eventBus);
  eventBus.publish = (type, payload, opts) => {
    sseEvents.push({ type, payload, opts });
    return origPublish(type, payload, opts);
  };

  const service = {
    foldersHeld,
    eventBus,
    store: {
      projects,
      exists(project, rel) {
        return detailsByKey.has(`${project.id}\0${rel}`);
      },
      isDeleted(project, slug) {
        return deletedKeys.has(`${project.id}\0${slug}`);
      },
    },
    buildSingleLineFast(project, slug) {
      counters.buildSingleLineFast++;
      if (this.foldersHeld && !project?.example) {
        throw Object.assign(new Error("Project folders are held."), { code: "FOLDERS_HELD", status: 423 });
      }
      const line = linesByProject.get(project.id)?.get(slug);
      return line ? { line, cached: null } : null;
    },
    async cachedStateAsync(project) {
      counters.cachedStateAsync++;
      if (this.foldersHeld && !project?.example) {
        throw Object.assign(new Error("Project folders are held."), { code: "FOLDERS_HELD", status: 423 });
      }
      const all = [...(linesByProject.get(project.id)?.values() || [])];
      const lines = all.filter((l) => !l.archived && !l.queued);
      const backlog = all.filter((l) => !l.archived && l.queued);
      const landed = all.filter((l) => l.archived);
      return { state: { lines, backlog, landed } };
    },
    stateOf() {
      counters.stateOf++;
      throw new Error("monitors.js must not call synchronous stateOf");
    },
    heldWorks(project, slug) {
      return runsByKey.get(`${project.id}\0${slug}`) || [];
    },
    parsedDocIfThere(project, slug) {
      counters.parsedDocIfThere++;
      return docsByKey.get(`${project.id}\0${slug}`) || null;
    },
    stepDetail(_project, slug, step) {
      return `works/${slug}/${step.id}.md`;
    },
    detailOf(project, rel) {
      counters.detailOf++;
      return detailsByKey.get(`${project.id}\0${rel}`) || { front: {}, result: { text: "" } };
    },
    createTopic() {
      counters.createTopic++;
      throw new Error("monitors must never call createTopic");
    },
    addAgentTask() {
      counters.addAgentTask++;
      throw new Error("monitors must never call addAgentTask");
    },
  };

  const openFolders = async () => {
    counters.openFolders++;
    service.foldersHeld = false;
  };

  const monitors = createBotMonitors({
    directory,
    service,
    store,
    push: (botId) => { pushes.push(botId); },
    notify: (n) => { notifications.push(n); return true; },
    openFolders,
    now,
    debounceMs,
  });
  t.after(() => monitors.close());

  const setLine = (pid, line) => {
    let m = linesByProject.get(pid);
    if (!m) { m = new Map(); linesByProject.set(pid, m); }
    m.set(line.id || line.slug, line);
  };
  const setRuns = (pid, slug, runs) => runsByKey.set(`${pid}\0${slug}`, runs);
  const setDoc = (pid, slug, doc) => docsByKey.set(`${pid}\0${slug}`, doc);
  const setDetail = (pid, rel, detail) => detailsByKey.set(`${pid}\0${rel}`, detail);
  const markDeleted = (pid, slug) => deletedKeys.add(`${pid}\0${slug}`);

  return {
    directory,
    store,
    service,
    eventBus,
    monitors,
    now,
    advance,
    counters,
    pushes,
    notifications,
    sseEvents,
    setLine,
    setRuns,
    setDoc,
    setDetail,
    markDeleted,
    linesByProject,
  };
}

function makeLine(slug, code, {
  title = `Task ${code}`,
  status = "working",
  running = status === "working",
  archived = false,
  closed = false,
  why = "",
  questions = [],
  stations = null,
  readRevision = "",
  orchOwned = false,
  orchestratedBySlug = "",
  createdAt = 0,
  asking = null,
  unsent = false,
} = {}) {
  return {
    id: slug,
    slug,
    code,
    title,
    status,
    running,
    archived,
    closed,
    why,
    questions,
    stations: stations || [{ id: "work-1", kind: "work", state: status === "working" ? "active" : "done", done: status !== "working" }],
    readRevision: readRevision || `${slug}:${status}:${why}:${questions.length}`,
    ...(orchOwned ? { orchOwned: true } : {}),
    ...(orchestratedBySlug ? { orchestratedBySlug } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(asking ? { asking } : {}),
    ...(unsent ? { unsent: true } : {}),
  };
}

test("exports constants with exact values", () => {
  assert.equal(WATCH_MIN_MINUTES, 1);
  assert.equal(WATCH_DEFAULT_MINUTES, 2);
  assert.equal(WATCH_MAX_MINUTES, 1440);
});

test("1) resolves mixed PE-xxxx codes and slugs for 8 tasks, and validates NOT_FOUND, WHICH, BOT_SCOPE, and minutes", async (t) => {
  const projA = { id: "proj-a", name: "Alpha" };
  const projB = { id: "proj-b", name: "Beta" };
  const linesA = [
    makeLine("task-2644", "PE-2644", { title: "Fix login" }),
    makeLine("task-2645", "PE-2645", { title: "Fix cache" }),
    makeLine("task-2646", "PE-2646", { title: "Add metrics" }),
    makeLine("task-2647", "PE-2647", { title: "Refactor API" }),
    makeLine("task-2648", "PE-2648", { title: "Polish UI" }),
    makeLine("task-2649", "PE-2649", { title: "Update docs" }),
    makeLine("task-2650", "PE-2650", { title: "Run bench" }),
    makeLine("task-2562", "PE-2562", { title: "Audit sync" }),
    // Archived task sharing PE-2644 should not cause WHICH when active PE-2644 exists
    makeLine("task-2644-old", "PE-2644", { title: "Old login", status: "done", archived: true, running: false }),
    // Duplicate active PE-7777 in same project -> WHICH
    makeLine("dup-1", "PE-7777", { title: "Dup One" }),
    makeLine("dup-2", "PE-7777", { title: "Dup Two" }),
  ];
  const linesB = [
    makeLine("beta-only", "PE-9001", { title: "Beta task" }),
    // Cross-project duplicate PE-2645 -> WHICH for all-projects bot
    makeLine("beta-2645", "PE-2645", { title: "Beta cache" }),
  ];

  const h = makeHarness(t, {
    projects: [projA, projB],
    initialLines: { "proj-a": linesA, "proj-b": linesB },
  });

  const botA = h.store.get("p-proj-a");
  const allBot = h.store.get("penecho");

  // Invalid minutes rejected with BOT_INVALID_ARGS (400)
  for (const bad of [0, -1, 1.5, 1441, "2", null]) {
    await assert.rejects(
      () => h.monitors.create(botA, { lines: ["PE-2644"], minutes: bad }, { projects: [projA, projB] }),
      (err) => err.code === "BOT_INVALID_ARGS" && err.status === 400
    );
  }

  // Empty lines or >32 lines rejected with BOT_INVALID_ARGS (400)
  await assert.rejects(
    () => h.monitors.create(botA, { lines: [] }, { projects: [projA] }),
    (err) => err.code === "BOT_INVALID_ARGS" && err.status === 400
  );
  await assert.rejects(
    () => h.monitors.create(botA, { lines: Array.from({ length: 33 }, (_, i) => `PE-${i}`) }, { projects: [projA] }),
    (err) => err.code === "BOT_INVALID_ARGS" && err.status === 400
  );

  // Mixed PE-xxxx codes + slugs for 8 tasks in proj-a
  const refs = ["PE-2644", "task-2645", "PE-2646", "PE-2647", "task-2648", "PE-2649", "PE-2650", "PE-2562"];
  const created = await h.monitors.create(botA, { lines: refs, minutes: 2, lang: "zh" }, { projects: [projA, projB] });

  assert.match(created.watch.id, /^w_[0-9a-z]+[0-9a-f]{8}$/);
  assert.equal(created.watch.count, 8);
  assert.equal(created.watch.minutes, 2);
  assert.equal(created.watch.state, "active");
  assert.equal(created.watch.ended, false);
  assert.equal(created.card.type, "watch");
  assert.equal(created.card.watchId, created.watch.id);
  assert.equal(created.card.projectId, "proj-a");
  assert.equal(created.card.count, 8);
  assert.equal(created.card.minutes, 2);
  assert.equal(created.card.state, "active");
  assert.equal(created.card.done, "");
  assert.equal(h.monitors.activeTimerCount(), 1);
  // Shared cachedStateAsync at most once per allowed project across all 6 PE-xxxx lookups
  assert.equal(h.counters.cachedStateAsync, 1);

  // Deduplication: same bot + same sorted target set updates in-place instead of creating a second watch
  const updatedSame = await h.monitors.create(
    botA,
    { lines: [...refs].reverse(), minutes: 5, name: "八任务进度", lang: "zh" },
    { projects: [projA, projB] }
  );
  assert.equal(updatedSame.watch.id, created.watch.id);
  assert.equal(updatedSame.watch.minutes, 5);
  assert.equal(updatedSame.watch.name, "八任务进度");
  assert.equal(h.monitors.list(botA).length, 1);

  // NOT_FOUND (404)
  await assert.rejects(
    () => h.monitors.create(botA, { lines: ["PE-99999"] }, { projects: [projA, projB] }),
    (err) => err.code === "NOT_FOUND" && err.status === 404
  );

  // WHICH (400) for duplicate active PE-7777 in same project
  await assert.rejects(
    () => h.monitors.create(botA, { lines: ["PE-7777"] }, { projects: [projA, projB] }),
    (err) => err.code === "WHICH" && err.status === 400 && /Alpha/.test(err.message) && /dup-1/.test(err.message) && /dup-2/.test(err.message)
  );

  // WHICH (400) for cross-project duplicate PE-2645 on all-projects bot
  await assert.rejects(
    () => h.monitors.create(allBot, { lines: ["PE-2645"] }, { projects: [projA, projB] }),
    (err) => err.code === "WHICH" && err.status === 400 && /Alpha/.test(err.message) && /Beta/.test(err.message)
  );

  // BOT_SCOPE (400) when project bot tries to watch a task in another project
  await assert.rejects(
    () => h.monitors.create(botA, { lines: ["PE-9001"] }, { projects: [projA, projB] }),
    (err) => err.code === "BOT_SCOPE" && err.status === 400
  );
});

test("2) fake clock ticks at 120s and 240s emit periodic summaries even with zero task changes, and never invoke createTopic/addAgentTask", async (t) => {
  const projA = { id: "proj-a", name: "Alpha" };
  const linesA = [
    makeLine("t1", "PE-2644", { title: "One", status: "working" }),
    makeLine("t2", "PE-2645", { title: "Two", status: "ready", running: false }),
  ];
  const h = makeHarness(t, { projects: [projA], initialLines: { "proj-a": linesA } });
  const bot = h.store.create({ name: "PenEcho2", scope: { kind: "all" } });
  h.store.update(bot.id, { sync: true });

  const { watch } = await h.monitors.create(
    h.store.get(bot.id),
    { lines: ["PE-2644", "PE-2645"], minutes: 2, lang: "zh" },
    { projects: [projA] }
  );

  // Before 120s: tick does nothing
  h.advance(60_000);
  await h.monitors.tick();
  assert.equal(h.store.messages(bot.id).length, 0);

  // At t = 120_000 ms: first periodic report arrives
  h.advance(60_000);
  await h.monitors.tick();
  let msgs = h.store.messages(bot.id);
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].role, "notice");
  assert.match(msgs[0].text, /1\/2/);
  assert.match(msgs[0].text, /PE-2644/);
  assert.match(msgs[0].text, /PE-2645/);
  assert.ok(h.sseEvents.some((e) => e.type === "bot-message" && e.payload.botId === bot.id));
  assert.equal(h.pushes.filter((id) => id === bot.id).length, 1);

  // At t = 240_000 ms: second periodic report arrives even though nothing changed
  h.advance(120_000);
  await h.monitors.tick();
  msgs = h.store.messages(bot.id);
  assert.equal(msgs.length, 2);
  assert.equal(msgs[1].role, "notice");
  assert.equal(h.counters.createTopic, 0);
  assert.equal(h.counters.addAgentTask, 0);
  assert.equal(h.counters.stateOf, 0);
  assert.equal(h.monitors.get(watch.id).nextReportAt, h.now() + 120_000);
});

test("3) immediate blocker alerts on pendingRequests, stopped, and ready-with-asks; deduplicates identical signature and re-alerts on change", async (t) => {
  const projA = { id: "proj-a", name: "Alpha" };
  const linesA = [
    makeLine("t1", "PE-2644", { title: "Task 1", status: "working" }),
    makeLine("t2", "PE-2645", { title: "Task 2", status: "working" }),
    makeLine("t3", "PE-2646", { title: "Task 3", status: "working" }),
  ];
  const h = makeHarness(t, { projects: [projA], initialLines: { "proj-a": linesA }, debounceMs: 0 });
  const bot = h.store.create({ name: "PenEcho2", scope: { kind: "all" } });

  await h.monitors.create(
    bot,
    { lines: ["PE-2644", "PE-2645", "PE-2646"], minutes: 2, lang: "zh" },
    { projects: [projA] }
  );

  // At t = 35s: t1 gets a live pendingRequests question while line status is still "working"
  h.advance(35_000);
  const prMap = new Map([
    ["req-1", { id: "req-1", requestType: "question", isBlocking: true, questions: [{ id: "q1", text: "选择哪种方案？" }] }],
  ]);
  h.setRuns("proj-a", "t1", [{ stepId: "work-1", pendingRequests: prMap }]);
  h.monitors.onNotice({ project: projA, slug: "t1" });
  await new Promise((r) => setImmediate(r));

  // The fake clock stays fixed. Use append sequence because equal timestamps sort by random message ID.
  let msgs = h.store.messages(bot.id, { after: 0 });
  assert.equal(msgs.length, 1);
  assert.match(msgs[0].text, /PE-2644/);
  assert.match(msgs[0].text, /选择哪种方案/);

  // Re-emitting the same unchanged blocker does NOT duplicate the alert
  h.eventBus.emitLineEvent("proj-a", "t1");
  await new Promise((r) => setImmediate(r));
  assert.equal(h.store.messages(bot.id, { after: 0 }).length, 1);

  // Changing the question triggers a fresh immediate alert
  const prMap2 = new Map([
    ["req-2", { id: "req-2", requestType: "approval", isBlocking: true, toolName: "bash", toolInput: "rm -rf build" }],
  ]);
  h.setRuns("proj-a", "t1", [{ stepId: "work-1", pendingRequests: prMap2 }]);
  h.monitors.onNotice({ project: projA, slug: "t1" });
  await new Promise((r) => setImmediate(r));
  msgs = h.store.messages(bot.id, { after: 0 });
  assert.equal(msgs.length, 2);
  assert.match(msgs[1].text, /bash/);

  // t2 switches to stopped -> immediate alert
  h.setLine("proj-a", makeLine("t2", "PE-2645", { title: "Task 2", status: "stopped", running: false, why: "Process exited 1" }));
  h.eventBus.emitLineEvent("proj-a", "t2");
  await new Promise((r) => setImmediate(r));
  msgs = h.store.messages(bot.id, { after: 0 });
  assert.equal(msgs.length, 3);
  assert.match(msgs[2].text, /PE-2645/);

  // t3 finishes with status ready, but latest work result ends with a question (asks.length > 0) -> blocked, not complete!
  h.setLine("proj-a", makeLine("t3", "PE-2646", { title: "Task 3", status: "ready", running: false, readRevision: "rev-asks-1" }));
  h.setDoc("proj-a", "t3", { front: {}, steps: [{ kind: "work", id: "work-1", done: true }], questions: [] });
  h.setDetail("proj-a", "works/t3/work-1.md", { front: {}, result: { text: "实现已完成。\n\n是否现在直接上线？" } });
  h.eventBus.emitLineEvent("proj-a", "t3");
  await new Promise((r) => setImmediate(r));
  msgs = h.store.messages(bot.id, { after: 0 });
  assert.equal(msgs.length, 4);
  assert.match(msgs[3].text, /PE-2646/);
  assert.match(msgs[3].text, /是否现在直接上线/);
});

test("4) auto-completes immediately when 8th task finishes without asks, revises bound card, and clears timer to 0", async (t) => {
  const projA = { id: "proj-a", name: "Alpha" };
  const linesA = Array.from({ length: 8 }, (_, i) =>
    makeLine(`task-${i + 1}`, `PE-${2644 + i}`, {
      title: `Task ${i + 1}`,
      status: i < 7 ? "done" : "working",
      running: i === 7,
      readRevision: `rev-${i + 1}-init`,
    })
  );
  const h = makeHarness(t, { projects: [projA], initialLines: { "proj-a": linesA }, debounceMs: 0 });
  const bot = h.store.create({ name: "PenEcho2", scope: { kind: "all" } });

  // Give the first 7 done tasks clean results so resultOfTask cache is also exercised
  for (let i = 1; i <= 7; i++) {
    h.setDoc("proj-a", `task-${i}`, { front: {}, steps: [{ kind: "work", id: "work-1", done: true }], questions: [] });
    h.setDetail("proj-a", `works/task-${i}/work-1.md`, { front: {}, result: { text: `任务 ${i} 已完成，所有测试通过。` } });
  }

  const created = await h.monitors.create(
    bot,
    { lines: linesA.map((l) => l.code), minutes: 2, lang: "zh" },
    { projects: [projA] }
  );
  assert.equal(created.snapshot.counts.complete, 7);
  assert.equal(created.snapshot.counts.running, 1);
  assert.equal(h.monitors.activeTimerCount(), 1);
  const detailReadsAfterCreate = h.counters.detailOf;
  assert.equal(detailReadsAfterCreate, 7);

  // Bind card message in bot chat
  const cardMsg = h.store.append(bot.id, { role: "bot", text: "已开启监控。", card: created.card });
  h.monitors.bindCardMessage(created.watch.id, cardMsg.id);

  // Advance 2 minutes and tick: cached completed tasks must NOT re-read detailOf
  h.advance(120_000);
  await h.monitors.tick();
  assert.equal(h.counters.detailOf, detailReadsAfterCreate);

  // Now the 8th task becomes ready with no open questions / asks
  h.setLine("proj-a", makeLine("task-8", "PE-2651", { title: "Task 8", status: "ready", running: false, readRevision: "rev-8-done" }));
  h.setDoc("proj-a", "task-8", { front: {}, steps: [{ kind: "work", id: "work-1", done: true }], questions: [] });
  h.setDetail("proj-a", "works/task-8/work-1.md", { front: {}, result: { text: "第 8 个任务全部验证完毕。" } });
  h.eventBus.emitLineEvent("proj-a", "task-8");
  await new Promise((r) => setImmediate(r));

  const finishedWatch = h.monitors.get(created.watch.id);
  assert.equal(finishedWatch.state, "completed");
  assert.equal(finishedWatch.ended, true);
  assert.equal(finishedWatch.nextReportAt, 0);
  assert.equal(h.monitors.activeTimerCount(), 0);
  // Default list excludes ended watches; includeEnded returns it
  assert.equal(h.monitors.list(bot).length, 0);
  assert.equal(h.monitors.list(bot, { includeEnded: true }).length, 1);

  // Bound card message was updated in place with rev incremented and non-empty done
  const revisedCardMsg = h.store.getMessage(bot.id, cardMsg.id);
  assert.equal(revisedCardMsg.rev, 1);
  assert.equal(revisedCardMsg.card.state, "completed");
  assert.ok(revisedCardMsg.card.done && revisedCardMsg.card.done.length > 0);

  // Final completion summary was posted
  const notices = h.store.messages(bot.id, { after: 0 }).filter((m) => m.role === "notice");
  assert.equal(notices.length, 2); // 1 periodic + 1 final summary
  assert.match(notices[1].text, /8\/8/);
  assert.match(notices[1].text, /自动停止/);

  // Advancing another 10 minutes produces no new messages
  h.advance(600_000);
  await h.monitors.tick();
  assert.equal(h.store.messages(bot.id).filter((m) => m.role === "notice").length, 2);
});

test("5) restart recovery from monitors.sqlite preserves nextReportAt and respects foldersHeld during startup", async (t) => {
  const projA = { id: "proj-a", name: "Alpha" };
  const linesA = [makeLine("t1", "PE-2644", { title: "Task 1", status: "working" })];
  const h = makeHarness(t, { projects: [projA], initialLines: { "proj-a": linesA } });
  const bot = h.store.create({ name: "PenEcho2", scope: { kind: "all" } });

  const { watch } = await h.monitors.create(
    bot,
    { lines: ["PE-2644"], minutes: 2, lang: "zh" },
    { projects: [projA] }
  );
  const expectedNextReportAt = watch.nextReportAt;
  const dbPath = path.join(h.directory, "bots", "monitors.sqlite");
  assert.ok(fs.existsSync(dbPath));
  if (process.platform !== "win32") assert.equal(fs.statSync(dbPath).mode & 0o777, 0o600);
  assert.equal(fs.existsSync(path.join(h.directory, "bots", "monitors.json")), false);

  // Simulate process shutdown
  h.monitors.close();
  assert.equal(h.monitors.activeTimerCount(), 0);

  // Simulate restart with service.foldersHeld = true: construction MUST NOT read project files or call openFolders
  h.service.foldersHeld = true;
  const readsBefore = h.counters.buildSingleLineFast;
  const cachedBefore = h.counters.cachedStateAsync;
  const openBefore = h.counters.openFolders;

  const restored = createBotMonitors({
    directory: h.directory,
    service: h.service,
    store: h.store,
    openFolders: async () => {
      h.counters.openFolders++;
      h.service.foldersHeld = false;
    },
    now: h.now,
    debounceMs: 0,
  });
  t.after(() => restored.close());

  assert.equal(h.counters.buildSingleLineFast, readsBefore);
  assert.equal(h.counters.cachedStateAsync, cachedBefore);
  assert.equal(h.counters.openFolders, openBefore);
  assert.equal(restored.activeTimerCount(), 1);

  const recoveredWatch = restored.get(watch.id);
  assert.ok(recoveredWatch);
  assert.equal(recoveredWatch.nextReportAt, expectedNextReportAt);
  assert.equal(recoveredWatch.state, "active");

  // When nextReportAt arrives, tick unlocks folders via openFolders() and sends the report
  h.advance(120_000);
  await restored.tick();
  assert.equal(h.counters.openFolders, openBefore + 1);
  assert.equal(h.store.messages(bot.id).length, 1);
  assert.match(h.store.messages(bot.id)[0].text, /PE-2644/);
});

test("6) create with already-complete tasks ends immediately with 0 timers; setPaused, update, reportNow, stopAllForBot, and 4-state edge cases", async (t) => {
  const projA = { id: "proj-a", name: "Alpha" };
  const linesA = [
    makeLine("done-1", "PE-1001", { title: "Already done", status: "done", running: false }),
    makeLine("work-1", "PE-1002", { title: "Working task", status: "working", running: true }),
    makeLine("parent-1", "PE-1003", { title: "Parent", status: "ready", running: false }),
    makeLine("sub-stopped", "PE-1004", {
      title: "Sub stopped",
      status: "stopped",
      running: false,
      orchOwned: true,
      orchestratedBySlug: "parent-1",
    }),
    makeLine("non-human-wait", "PE-1005", {
      title: "Waiting computer",
      status: "waiting",
      running: false,
      why: "Waiting for your computer",
    }),
    makeLine("credits-wait", "PE-1006", {
      title: "No credits",
      status: "waiting",
      running: false,
      why: "Out of credits",
    }),
  ];
  const h = makeHarness(t, { projects: [projA], initialLines: { "proj-a": linesA }, debounceMs: 0 });
  const bot = h.store.create({ name: "PenEcho2", scope: { kind: "all" } });
  const otherBot = h.store.get("p-proj-a");

  // Creating a watch whose tasks are already complete marks completed immediately, 0 timers
  const already = await h.monitors.create(bot, { lines: ["PE-1001"], minutes: 2, lang: "en" }, { projects: [projA] });
  assert.equal(already.watch.state, "completed");
  assert.equal(already.watch.ended, true);
  assert.equal(already.watch.nextReportAt, 0);
  assert.equal(already.card.done, "Completed · Stopped automatically");
  assert.equal(h.monitors.activeTimerCount(), 0);

  // 4-state edge cases:
  // - orchOwned stopped while parent is NOT running -> blocked
  // - Waiting for your computer -> pending (NOT blocked)
  // - Out of credits -> blocked
  const edge = await h.monitors.create(
    bot,
    { lines: ["PE-1002", "PE-1004", "PE-1005", "PE-1006"], minutes: 3, lang: "en" },
    { projects: [projA] }
  );
  const byCode = Object.fromEntries(edge.snapshot.tasks.map((x) => [x.code, x]));
  assert.equal(byCode["PE-1002"].state, "running");
  assert.equal(byCode["PE-1004"].state, "blocked");
  assert.equal(byCode["PE-1005"].state, "pending");
  assert.equal(byCode["PE-1006"].state, "blocked");

  const cardMsg = h.store.append(bot.id, { role: "bot", text: "Watching.", card: edge.card });
  h.monitors.bindCardMessage(edge.watch.id, cardMsg.id);

  // Foreign bot cannot update/pause/report -> BOT_NOT_FOUND (404)
  await assert.rejects(
    () => h.monitors.setPaused(otherBot, edge.watch.id, true),
    (err) => err.code === "BOT_NOT_FOUND" && err.status === 404
  );

  // Pause clears timer and revises card
  const pausedRes = await h.monitors.setPaused(bot, edge.watch.id, true);
  assert.equal(pausedRes.watch.state, "paused");
  assert.equal(pausedRes.watch.paused, true);
  assert.equal(h.monitors.activeTimerCount(), 0);
  assert.equal(h.store.getMessage(bot.id, cardMsg.id).card.state, "paused");

  // Resume restores timer and revises card
  const resumedRes = await h.monitors.setPaused(bot, edge.watch.id, false);
  assert.equal(resumedRes.watch.state, "active");
  assert.equal(resumedRes.watch.paused, false);
  assert.equal(h.monitors.activeTimerCount(), 1);
  assert.equal(h.store.getMessage(bot.id, cardMsg.id).card.state, "active");

  // reportNow posts progress notice and shifts nextReportAt
  h.advance(30_000);
  const reported = await h.monitors.reportNow(bot, edge.watch.id);
  assert.equal(reported.message.role, "notice");
  assert.equal(reported.watch.nextReportAt, h.now() + 3 * 60_000);

  // update changes minutes and revises bound card
  const updated = await h.monitors.update(bot, edge.watch.id, { minutes: 10, name: "Custom Monitor" }, { projects: [projA] });
  assert.equal(updated.watch.minutes, 10);
  assert.equal(updated.card.title, "Custom Monitor");
  assert.equal(h.store.getMessage(bot.id, cardMsg.id).card.minutes, 10);

  // stopAllForBot stops active watches for that bot and clears timer
  const stoppedCount = h.monitors.stopAllForBot(bot.id);
  assert.equal(stoppedCount, 1);
  assert.equal(h.monitors.get(edge.watch.id).state, "off");
  assert.equal(h.monitors.get(edge.watch.id).ended, true);
  assert.equal(h.monitors.activeTimerCount(), 0);
});

test("7) suppresses duplicate blocker alert when watcher.js already posted a matching card in the same bot", async (t) => {
  const projA = { id: "proj-a", name: "Alpha" };
  const linesA = [makeLine("t1", "PE-2644", { title: "Task 1", status: "working" })];
  const h = makeHarness(t, { projects: [projA], initialLines: { "proj-a": linesA }, debounceMs: 0 });
  const botA = h.store.get("p-proj-a");

  await h.monitors.create(botA, { lines: ["PE-2644"], minutes: 2, lang: "zh" }, { projects: [projA] });

  // Simulate watcher.js already posting a stopped card for proj-a / t1 into p-proj-a
  h.store.append(botA.id, {
    role: "notice",
    text: "Task stopped · Task 1",
    card: { type: "task", projectId: "proj-a", line: "t1", state: "stopped", title: "Task 1" },
  });
  h.setLine("proj-a", makeLine("t1", "PE-2644", { title: "Task 1", status: "stopped", running: false, why: "Crashed" }));
  h.eventBus.emitLineEvent("proj-a", "t1");
  await new Promise((r) => setImmediate(r));

  // No duplicate blocker message appended to p-proj-a
  assert.equal(h.store.messages(botA.id).length, 1);
});

test("shared deadline coalesces bursts, ignores unrelated events and recovers a missed change at the next report", async (t) => {
  const h = makeHarness(t, { debounceMs: 50, initialLines: { "proj-a": [
    makeLine("a", "PE-1"), makeLine("b", "PE-2"),
  ] } });
  const bot = h.store.get("p-proj-a");
  const { projects } = h.service.store;
  const first = await h.monitors.create(bot, { lines: ["a"] }, { projects });
  const second = await h.monitors.create(bot, { lines: ["b"], minutes: 1 }, { projects });
  assert.equal(h.monitors.activeTimerCount(), 1);
  const reads = h.counters.buildSingleLineFast;
  h.setLine("proj-a", makeLine("a", "PE-1", { status: "waiting", questions: [
    { text: "private", isSecret: true }, { text: "answered", ticked: true }, { text: "Which account?" },
  ] }));
  for (let i = 0; i < 100; i++) {
    h.eventBus.emitLineEvent("proj-a", "other");
    h.eventBus.emitLineEvent("proj-a", "a");
    h.monitors.onNotice({ project: projects[0], slug: "a" });
  }
  h.advance(49);
  await h.monitors.tick();
  assert.equal(h.counters.buildSingleLineFast, reads);
  h.advance(1);
  await Promise.all([h.monitors.tick(), h.monitors.tick()]);
  assert.equal(h.counters.buildSingleLineFast, reads + 1);
  const alerts = h.store.messages(bot.id);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].text, /Which account/);
  assert.doesNotMatch(alerts[0].text, /private|answered/);
  assert.equal(h.monitors.get(first.watch.id).nextReportAt, first.watch.nextReportAt);
  h.setLine("proj-a", makeLine("b", "PE-2", { status: "done" }));
  h.advance(59950);
  await h.monitors.tick();
  assert.equal(h.monitors.get(second.watch.id).state, "completed");
  assert.equal(h.monitors.activeTimerCount(), 1);
  assert.equal(h.counters.cachedStateAsync, 0);
  assert.equal(h.counters.stateOf, 0);
  await h.monitors.setPaused(bot, first.watch.id, true);
  assert.equal(h.monitors.activeTimerCount(), 0);
});

test("active limits apply to creation and resume, while a duplicate at capacity stays editable", async (t) => {
  const lines = Array.from({ length: 11 }, (_, i) => makeLine("task-" + i, "PE-" + i));
  const h = makeHarness(t, { initialLines: { "proj-a": lines } });
  const bots = Array.from({ length: 6 }, (_, i) => h.store.create({ name: "Bot " + i, scope: { kind: "all" } }));
  const start = (bot, i) => h.monitors.create(bot, { lines: [lines[i].id] }, { projects: h.service.store.projects });
  for (const bot of bots.slice(0, 5)) {
    for (let i = 0; i < 10; i++) await start(bot, i);
    await assert.rejects(start(bot, 10), { code: "BOT_LIMIT" });
  }
  await assert.rejects(start(bots[5], 0), { code: "BOT_LIMIT" });
  const { watch } = await start(bots[0], 0);
  assert.equal(h.monitors.list(bots[0]).length, 10);
  await h.monitors.setPaused(bots[0], watch.id, true);
  await start(bots[5], 0);
  await assert.rejects(h.monitors.setPaused(bots[0], watch.id, false), { code: "BOT_LIMIT" });
  assert.equal(h.monitors.get(watch.id).state, "paused");
  assert.equal(h.monitors.activeTimerCount(), 1);
  for (const bot of bots) h.monitors.stopAllForBot(bot.id);
  assert.equal(h.monitors.activeTimerCount(), 0);
});

test("P1-1: identity verification detects replaced Task with same slug and never rebinds or auto-stops", async (t) => {
  const projA = { id: "proj-a", name: "Alpha" };
  const h = makeHarness(t, {
    projects: [projA],
    initialLines: {
      "proj-a": [
        makeLine("shared-slug", "PE-001", { title: "Original task", status: "working", createdAt: 1_700_000_001_000 }),
        makeLine("same-code-slug", "PE-002", { title: "Original two", status: "working", createdAt: 1_700_000_002_000 }),
        makeLine("nocode-slug", "", { title: "Initially no code", status: "working", createdAt: 1_700_000_003_000 }),
      ],
    },
    debounceMs: 0,
  });
  const bot = h.store.create({ name: "PenEcho2", scope: { kind: "all" } });

  // Case A: PE-001 deleted and replaced at the same slug by completed PE-999
  const w1 = await h.monitors.create(bot, { lines: ["PE-001"], minutes: 2, lang: "en" }, { projects: [projA] });
  assert.equal(w1.watch.targets[0].code, "PE-001");
  assert.equal(w1.watch.targets[0].createdAt, 1_700_000_001_000);

  h.setLine("proj-a", makeLine("shared-slug", "PE-999", {
    title: "Unrelated replacement",
    status: "done",
    running: false,
    createdAt: 1_700_000_999_000,
  }));
  h.eventBus.emitLineEvent("proj-a", "shared-slug");
  await new Promise((r) => setImmediate(r));

  const w1After = h.monitors.get(w1.watch.id);
  assert.equal(w1After.state, "active");
  assert.equal(w1After.ended, false);
  assert.equal(h.monitors.activeTimerCount(), 1);
  const msgs1 = h.store.messages(bot.id, { after: 0 });
  assert.equal(msgs1.length, 1);
  assert.match(msgs1[0].text, /PE-001/);
  assert.doesNotMatch(msgs1[0].text, /PE-999/);
  assert.match(msgs1[0].text, /missing or replaced/i);
  assert.equal(h.notifications.length, 1);

  // Case B: same code PE-002 at same slug, but different createdAt -> still treated as replaced
  const w2 = await h.monitors.create(bot, { lines: ["PE-002"], minutes: 2, lang: "zh" }, { projects: [projA] });
  h.setLine("proj-a", makeLine("same-code-slug", "PE-002", {
    title: "Recreated task",
    status: "done",
    running: false,
    createdAt: 1_700_000_888_000,
  }));
  h.eventBus.emitLineEvent("proj-a", "same-code-slug");
  await new Promise((r) => setImmediate(r));
  assert.equal(h.monitors.get(w2.watch.id).state, "active");
  const msgs2 = h.store.messages(bot.id, { after: 0 });
  assert.equal(msgs2.length, 2);
  assert.match(msgs2[1].text, /任务不存在或已被替换/);

  // Case C: target initially had no code (t.code === t.slug) and matching createdAt later receives a code -> allowed
  const w3 = await h.monitors.create(bot, { lines: ["nocode-slug"], minutes: 2, lang: "en" }, { projects: [projA] });
  assert.equal(w3.watch.targets[0].code, "nocode-slug");
  assert.equal(w3.watch.targets[0].createdAt, 1_700_000_003_000);
  h.setLine("proj-a", makeLine("nocode-slug", "PE-333", {
    title: "Initially no code",
    status: "done",
    running: false,
    createdAt: 1_700_000_003_000,
  }));
  h.eventBus.emitLineEvent("proj-a", "nocode-slug");
  await new Promise((r) => setImmediate(r));
  assert.equal(h.monitors.get(w3.watch.id).state, "completed");
});

test("P1-2: branch Task with unchecked Merge/Deliver or errored orch-review completes, while unfinished/errored work stations do not", async (t) => {
  const projA = { id: "proj-a", name: "Alpha" };
  const h = makeHarness(t, {
    projects: [projA],
    initialLines: {
      "proj-a": [
        makeLine("branch-task", "PE-201", {
          title: "Feature branch",
          status: "working",
          stations: [
            { id: "work-1", kind: "work", state: "active", done: false },
            { id: "merge-1", kind: "merge", state: "todo", done: false },
            { id: "deliver-1", kind: "deliver", state: "todo", done: false },
          ],
        }),
        makeLine("unfinished-work", "PE-202", {
          title: "Two works",
          status: "ready",
          running: false,
          stations: [
            { id: "work-1", kind: "work", state: "done", done: true },
            { id: "work-2", kind: "work", state: "todo", done: false },
          ],
        }),
        makeLine("errored-work", "PE-203", {
          title: "Errored work",
          status: "ready",
          running: false,
          stations: [
            { id: "work-1", kind: "work", state: "error", done: false },
          ],
        }),
        makeLine("unsent-ask", "PE-204", {
          title: "Unsent ask",
          status: "ready",
          running: false,
          stations: [
            { id: "work-1", kind: "work", state: "done", done: true },
            { id: "ask-2", kind: "ask", unsent: true },
          ],
        }),
      ],
    },
    debounceMs: 0,
  });
  const bot = h.store.create({ name: "PenEcho2", scope: { kind: "all" } });

  const wBranch = await h.monitors.create(bot, { lines: ["PE-201"], minutes: 2, lang: "en" }, { projects: [projA] });
  assert.equal(wBranch.watch.state, "active");

  // Branch work completes: manual Merge + Deliver remain unchecked, and an orch-review errored -> still complete!
  h.setLine("proj-a", makeLine("branch-task", "PE-201", {
    title: "Feature branch",
    status: "ready",
    running: false,
    stations: [
      { id: "work-1", kind: "work", state: "done", done: true },
      { id: "orch-rev-1", kind: "orch-review", state: "error", done: false },
      { id: "merge-1", kind: "merge", state: "todo", done: false },
      { id: "deliver-1", kind: "deliver", state: "todo", done: false },
    ],
  }));
  h.eventBus.emitLineEvent("proj-a", "branch-task");
  await new Promise((r) => setImmediate(r));

  assert.equal(h.monitors.get(wBranch.watch.id).state, "completed");
  assert.equal(h.monitors.activeTimerCount(), 0);

  // Unfinished work station -> pending; errored work station -> blocked; unsent ask -> pending
  const wChecks = await h.monitors.create(bot, { lines: ["PE-202", "PE-203", "PE-204"], minutes: 2, lang: "en" }, { projects: [projA] });
  const byCode = Object.fromEntries(wChecks.snapshot.tasks.map((x) => [x.code, x]));
  assert.equal(byCode["PE-202"].state, "pending");
  assert.equal(byCode["PE-203"].state, "blocked");
  assert.equal(byCode["PE-204"].state, "pending");
});

test("P1-3: immediate blocker alerts fire when blocked just before periodic report, on resume after pause, and never on BOT_LIMIT failure", async (t) => {
  const projA = { id: "proj-a", name: "Alpha" };
  const h = makeHarness(t, {
    projects: [projA],
    initialLines: {
      "proj-a": [
        makeLine("t1", "PE-301", { title: "Task 1", status: "working" }),
        makeLine("t2", "PE-302", { title: "Task 2", status: "working" }),
      ],
    },
    debounceMs: 50,
  });
  const bot = h.store.create({ name: "PenEcho2", scope: { kind: "all" } });

  // (a) Blocker appears 20 ms before nextReportAt (inside debounceMs = 50)
  const w1 = await h.monitors.create(bot, { lines: ["PE-301"], minutes: 2, lang: "en" }, { projects: [projA] });
  h.advance(119_980);
  h.setLine("proj-a", makeLine("t1", "PE-301", { title: "Task 1", status: "stopped", running: false, why: "Exit code 1" }));
  h.eventBus.emitLineEvent("proj-a", "t1");
  // Advance 20 ms to exact nextReportAt (120_000 ms) so tick hits report === true
  h.advance(20);
  await h.monitors.tick();
  await Promise.resolve();

  const msgsA = h.store.messages(bot.id, { after: 0 });
  assert.equal(msgsA.length, 2, "must post both immediate blocker alert and periodic progress report");
  assert.match(msgsA[0].text, /Task blocked · PE-301/);
  assert.match(msgsA[0].text, /Exit code 1/);
  assert.match(msgsA[1].text, /Progress/);
  assert.equal(h.notifications.length, 1);
  assert.equal(h.notifications[0].slug, "t1");

  // Re-emitting same blocker does not duplicate
  h.eventBus.emitLineEvent("proj-a", "t1");
  h.advance(50);
  await h.monitors.tick();
  assert.equal(h.store.messages(bot.id, { after: 0 }).length, 2);
  assert.equal(h.notifications.length, 1);

  // (b) Pause -> task becomes blocked while paused -> update while paused does NOT swallow signature -> resume alerts immediately
  const w2 = await h.monitors.create(bot, { lines: ["PE-302"], minutes: 2, lang: "en" }, { projects: [projA] });
  await h.monitors.setPaused(bot, w2.watch.id, true);

  h.setLine("proj-a", makeLine("t2", "PE-302", {
    title: "Task 2",
    status: "waiting",
    running: false,
    questions: [{ text: "Approve production deploy?" }],
  }));
  // Update while still paused must NOT emit alert or swallow unseen blocker signature
  await h.monitors.update(bot, w2.watch.id, { minutes: 5 }, { projects: [projA] });
  await Promise.resolve();
  assert.equal(h.store.messages(bot.id, { after: 0 }).length, 2);
  assert.equal(h.notifications.length, 1);

  // Resume fires blocker notice + notify immediately
  await h.monitors.setPaused(bot, w2.watch.id, false);
  await Promise.resolve();
  const msgsB = h.store.messages(bot.id, { after: 0 });
  assert.equal(msgsB.length, 3);
  assert.match(msgsB[2].text, /Task blocked · PE-302/);
  assert.match(msgsB[2].text, /Approve production deploy\?/);
  assert.equal(h.notifications.length, 2);
  assert.equal(h.notifications[1].slug, "t2");

  // (c) BOT_LIMIT rejection on resume emits zero notices and zero notifications
  await h.monitors.setPaused(bot, w2.watch.id, true);
  h.setLine("proj-a", makeLine("t2", "PE-302", {
    title: "Task 2",
    status: "stopped",
    running: false,
    why: "New crash while paused",
  }));
  // Fill remaining 9 slots for this bot (w1 is active = 1, add 9 more = 10 active)
  for (let i = 0; i < 9; i++) {
    const slug = `filler-${i}`;
    h.setLine("proj-a", makeLine(slug, `PE-39${i}`, { status: "working" }));
    await h.monitors.create(bot, { lines: [slug], minutes: 2, lang: "en" }, { projects: [projA] });
  }
  const msgCountBefore = h.store.messages(bot.id, { after: 0 }).length;
  const notifCountBefore = h.notifications.length;
  await assert.rejects(() => h.monitors.setPaused(bot, w2.watch.id, false), { code: "BOT_LIMIT" });
  await Promise.resolve();
  assert.equal(h.store.messages(bot.id, { after: 0 }).length, msgCountBefore);
  assert.equal(h.notifications.length, notifCountBefore);
  assert.equal(h.monitors.get(w2.watch.id).state, "paused");
});

test("P1-4: external-process line.asking & boolean approval detection with strict secret filtering", async (t) => {
  const projA = { id: "proj-a", name: "Alpha" };
  const h = makeHarness(t, {
    projects: [projA],
    initialLines: {
      "proj-a": [
        makeLine("ext-q", "PE-401", { title: "External Q", status: "working" }),
        makeLine("ext-a", "PE-402", { title: "External Approval", status: "working" }),
        makeLine("ext-sec", "PE-403", { title: "Secret asking", status: "working" }),
        makeLine("ext-mix", "PE-404", { title: "Mixed asking", status: "working" }),
        makeLine("ext-ign", "PE-405", { title: "Non-blocking/reply asking", status: "working" }),
        makeLine("pr-bool", "PE-406", { title: "Boolean approval run", status: "working" }),
      ],
    },
    debounceMs: 0,
  });
  const bot = h.store.create({ name: "PenEcho2", scope: { kind: "all" } });
  const codes = ["PE-401", "PE-402", "PE-403", "PE-404", "PE-405", "PE-406"];
  const { watch } = await h.monitors.create(bot, { lines: codes, minutes: 2, lang: "en" }, { projects: [projA] });

  // 1) External process sets line.asking with question (runs = [])
  h.setLine("proj-a", makeLine("ext-q", "PE-401", {
    title: "External Q",
    status: "working",
    asking: { id: "ask-1", kind: "tool", isBlocking: true, questions: [{ text: "Pick region?" }] },
  }));
  // 2) External process sets line.asking with approval: true (runs = [])
  h.setLine("proj-a", makeLine("ext-a", "PE-402", {
    title: "External Approval",
    status: "working",
    asking: { id: "ask-2", kind: "tool", approval: true, isBlocking: true, toolName: "git_push" },
  }));
  // 3) All-secret line.asking (even with status: waiting) must NOT leak or alert
  h.setLine("proj-a", makeLine("ext-sec", "PE-403", {
    title: "Secret asking",
    status: "waiting",
    running: false,
    asking: { id: "ask-3", kind: "tool", isBlocking: true, questions: [{ text: "TOP_SECRET_KEY", isSecret: true }] },
  }));
  // 4) Mixed secret + public questions in line.asking -> only public alerts, secret never leaks
  h.setLine("proj-a", makeLine("ext-mix", "PE-404", {
    title: "Mixed asking",
    status: "working",
    asking: {
      id: "ask-4",
      kind: "tool",
      isBlocking: true,
      questions: [
        { text: "DB_PASSWORD", isSecret: true },
        { text: "Which environment?" },
      ],
    },
  }));
  // 5) Non-blocking and kind: "reply" asking -> stays running (not blocked)
  h.setLine("proj-a", makeLine("ext-ign", "PE-405", {
    title: "Non-blocking/reply asking",
    status: "working",
    asking: { id: "ask-5", kind: "reply", isBlocking: true, questions: [{ text: "Guess?" }] },
  }));
  // 6) pendingRequests with approval: true (without requestType: "approval") + all-secret sibling request ignored
  h.setRuns("proj-a", "pr-bool", [{
    stepId: "work-1",
    pendingRequests: new Map([
      ["r-sec", { id: "r-sec", requestType: "question", isBlocking: true, questions: [{ text: "API_TOKEN", isSecret: true }] }],
      ["r-app", { id: "r-app", approval: true, isBlocking: true, toolName: "deploy_prod" }],
    ]),
  }]);

  const rep = await h.monitors.reportNow(bot, watch.id);
  const byCode = Object.fromEntries(rep.snapshot.tasks.map((x) => [x.code, x]));
  assert.equal(byCode["PE-401"].state, "blocked");
  assert.match(byCode["PE-401"].reason, /Pick region\?/);
  assert.equal(byCode["PE-402"].state, "blocked");
  assert.match(byCode["PE-402"].reason, /Approval required git_push/);
  assert.equal(byCode["PE-403"].state, "pending");
  assert.equal(byCode["PE-404"].state, "blocked");
  assert.match(byCode["PE-404"].reason, /Which environment\?/);
  assert.doesNotMatch(byCode["PE-404"].reason, /DB_PASSWORD/);
  assert.equal(byCode["PE-405"].state, "running");
  assert.equal(byCode["PE-406"].state, "blocked");
  assert.match(byCode["PE-406"].reason, /Approval required deploy_prod/);
  assert.doesNotMatch(byCode["PE-406"].reason, /API_TOKEN/);

  const allText = h.store.messages(bot.id, { after: 0 }).map((m) => m.text).join("\n");
  assert.doesNotMatch(allText, /TOP_SECRET_KEY|DB_PASSWORD|API_TOKEN/);

  // Also test asking with isSecret: true directly and kind: "topic" delegated to line.questions
  h.setLine("proj-a", makeLine("ext-sec", "PE-403", {
    title: "Secret asking",
    status: "waiting",
    running: false,
    asking: { id: "ask-3b", kind: "tool", isSecret: true, isBlocking: true, questions: [{ text: "SHOULD_NOT_LEAK" }] },
  }));
  h.setLine("proj-a", makeLine("ext-ign", "PE-405", {
    title: "Topic asking",
    status: "waiting",
    running: false,
    asking: { id: "ask-5b", kind: "topic", isBlocking: true, questions: [{ text: "From asking" }] },
    questions: [{ text: "From line.questions" }],
  }));
  const rep2 = await h.monitors.reportNow(bot, watch.id);
  const byCode2 = Object.fromEntries(rep2.snapshot.tasks.map((x) => [x.code, x]));
  assert.equal(byCode2["PE-403"].state, "pending");
  assert.equal(byCode2["PE-405"].state, "blocked");
  assert.equal(byCode2["PE-405"].reason, "From line.questions");
  assert.doesNotMatch(h.store.messages(bot.id, { after: 0 }).map((m) => m.text).join("\n"), /SHOULD_NOT_LEAK/);
});

test("P1-5: WeakMap state index avoids O(N*M) scans on 2,000 tasks x 32 targets; monitors do dirty-target inspect and per-round sharing", async (t) => {
  // (a) Verify Service.prototype.cachedStateLine & cachedStatePictures index caching for 2,000 tasks x 32 targets
  let idReads = 0;
  const cachedLines = Array.from({ length: 2000 }, (_, i) => {
    const slug = `task-${i}`;
    return {
      get id() { idReads++; return slug; },
      slug,
      removed: [],
    };
  });
  const cachedState = { lines: cachedLines, backlog: [], landed: [], pictures: [{ path: "files/p.png", source: "files/p.penecho.json" }] };
  const fakeSvc = {
    cachedStateLine: Service.prototype.cachedStateLine,
    cachedStatePictures: Service.prototype.cachedStatePictures,
  };
  // 2 rounds x 32 targets = 64 lookups against 2,000 tasks
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 32; i++) {
      const targetSlug = `task-${1999 - i}`;
      const found = fakeSvc.cachedStateLine(cachedState, targetSlug);
      assert.ok(found);
      assert.equal(found.slug, targetSlug);
    }
  }
  // Built index once (2,000 id reads, not 64 * 2,000 = 128,000)
  assert.equal(idReads, 2000);
  // Length change invalidates and rebuilds cleanly
  cachedLines.push({ get id() { idReads++; return "task-2000"; }, slug: "task-2000", removed: [] });
  assert.equal(fakeSvc.cachedStateLine(cachedState, "task-2000")?.slug, "task-2000");
  assert.equal(idReads, 4001);
  // Pictures WeakMap reuses the same Map across calls
  const pMap1 = fakeSvc.cachedStatePictures(cachedState);
  const pMap2 = fakeSvc.cachedStatePictures(cachedState);
  assert.equal(pMap1, pMap2);
  assert.equal(pMap1.get("files/p.png")?.source, "files/p.penecho.json");

  // (b) monitors.js: 32-target watch event only re-inspects the 1 dirty target; two watches in same drain() share 1 raw read with per-watch lang
  const projA = { id: "proj-a", name: "Alpha" };
  const lines32 = Array.from({ length: 32 }, (_, i) => makeLine(`t-${i}`, `PE-${500 + i}`, { status: "working" }));
  const h = makeHarness(t, { projects: [projA], initialLines: { "proj-a": lines32 }, debounceMs: 50 });
  const botZh = h.store.create({ name: "BotZh", scope: { kind: "all" } });
  const botEn = h.store.create({ name: "BotEn", scope: { kind: "all" } });

  await h.monitors.create(botZh, { lines: lines32.map((l) => l.id), minutes: 2, lang: "zh" }, { projects: [projA] });
  await h.monitors.create(botEn, { lines: ["t-0"], minutes: 2, lang: "en" }, { projects: [projA] });

  const readsBefore = h.counters.buildSingleLineFast;
  h.setLine("proj-a", makeLine("t-0", "PE-500", { status: "stopped", running: false, why: "Boom" }));
  h.eventBus.emitLineEvent("proj-a", "t-0");
  h.advance(50);
  await h.monitors.tick();

  // Across BOTH watches (32 targets + 1 target = 33 targets), only 1 buildSingleLineFast read happened!
  assert.equal(h.counters.buildSingleLineFast - readsBefore, 1);
  const zhMsg = h.store.messages(botZh.id, { after: 0 })[0];
  const enMsg = h.store.messages(botEn.id, { after: 0 })[0];
  assert.match(zhMsg.text, /任务受阻 · PE-500/);
  assert.match(enMsg.text, /Task blocked · PE-500/);
});

test("P1-6: legacy monitors.json migration, corrupt JSON resilience, and 6,000-ended-watch bounded memory + row-level SQLite updates", async (t) => {
  const projA = { id: "proj-a", name: "Alpha" };
  const h = makeHarness(t, {
    projects: [projA],
    initialLines: { "proj-a": [makeLine("t1", "PE-601", { title: "Active task", status: "working" })] },
    debounceMs: 0,
  });
  const bot = h.store.create({ name: "PenEcho2", scope: { kind: "all" } });

  // Part A: Legacy monitors.json migration + stripping signatures on ended rows
  const migDir = fs.mkdtempSync(path.join(os.tmpdir(), "bots-monitors-mig-"));
  t.after(() => fs.rmSync(migDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(migDir, "bots"), { recursive: true });
  const legacyPath = path.join(migDir, "bots", "monitors.json");
  fs.writeFileSync(legacyPath, JSON.stringify({
    watches: [
      {
        id: "w_active1",
        botId: bot.id,
        targets: [{ projectId: "proj-a", slug: "t1", code: "PE-601" }],
        minutes: 2,
        name: "Migrated active",
        lang: "en",
        state: "active",
        createdAt: h.now() - 60_000,
        nextReportAt: h.now() + 60_000,
        signatures: { "proj-a\0t1": "sig-keep" },
      },
      {
        id: "w_ended1",
        botId: bot.id,
        targets: [{ projectId: "proj-a", slug: "t1", code: "PE-601" }],
        minutes: 2,
        name: "Migrated ended",
        lang: "en",
        state: "completed",
        createdAt: h.now() - 120_000,
        nextReportAt: 0,
        signatures: { "proj-a\0t1": "sig-strip" },
      },
    ],
  }));

  const migrated = createBotMonitors({ directory: migDir, service: h.service, store: h.store, now: h.now, debounceMs: 0 });
  t.after(() => migrated.close());
  assert.equal(fs.existsSync(legacyPath), false);
  assert.equal(fs.existsSync(legacyPath + ".migrated"), true);
  assert.equal(fs.existsSync(path.join(migDir, "bots", "monitors.sqlite")), true);
  assert.equal(migrated.list(bot).length, 1);
  assert.equal(migrated.list(bot, { includeEnded: true }).length, 2);
  assert.equal(migrated.get("w_active1")?.nextReportAt, h.now() + 60_000);
  migrated.close();

  // Verify ended watch had signatures stripped in SQLite
  const sqlite = loadSqlite();
  assert.ok(sqlite?.DatabaseSync);
  const migDb = new sqlite.DatabaseSync(path.join(migDir, "bots", "monitors.sqlite"));
  const endedRow = migDb.prepare("SELECT raw_json FROM bot_monitors WHERE id = ?").get("w_ended1");
  const activeRow = migDb.prepare("SELECT raw_json FROM bot_monitors WHERE id = ?").get("w_active1");
  migDb.close();
  assert.equal(JSON.parse(endedRow.raw_json).signatures, undefined);
  assert.deepEqual(JSON.parse(activeRow.raw_json).signatures, { "proj-a\0t1": "sig-keep" });

  // Part B: Corrupt legacy monitors.json warns gracefully without crashing startup
  const corruptDir = fs.mkdtempSync(path.join(os.tmpdir(), "bots-monitors-corrupt-"));
  t.after(() => fs.rmSync(corruptDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(corruptDir, "bots"), { recursive: true });
  fs.writeFileSync(path.join(corruptDir, "bots", "monitors.json"), "{not valid json");
  const origWarn = console.warn;
  let warned = 0;
  console.warn = () => { warned++; };
  let corruptMonitors;
  try {
    corruptMonitors = createBotMonitors({ directory: corruptDir, service: h.service, store: h.store, now: h.now, debounceMs: 0 });
  } finally {
    console.warn = origWarn;
  }
  t.after(() => corruptMonitors?.close());
  assert.ok(warned >= 1);
  assert.equal(corruptMonitors.list(bot).length, 0);

  // Part C: 6,000 ended watches + 1 active watch -> bounded in-memory cache + tiny row-level WAL write
  const scaleDir = fs.mkdtempSync(path.join(os.tmpdir(), "bots-monitors-6k-"));
  t.after(() => fs.rmSync(scaleDir, { recursive: true, force: true }));
  const initMon = createBotMonitors({ directory: scaleDir, service: h.service, store: h.store, now: h.now, debounceMs: 0 });
  const { watch: activeWatch } = await initMon.create(bot, { lines: ["PE-601"], minutes: 2, lang: "en" }, { projects: [projA] });
  initMon.close();

  const dbPath = path.join(scaleDir, "bots", "monitors.sqlite");
  const seedDb = new sqlite.DatabaseSync(dbPath);
  seedDb.exec("BEGIN IMMEDIATE");
  const insert = seedDb.prepare(
    "INSERT INTO bot_monitors (id, bot_id, state, ended, created_at, updated_at, raw_json) VALUES (?, ?, 'completed', 1, ?, ?, ?)"
  );
  const baseTs = h.now() - 10_000_000;
  for (let i = 0; i < 6000; i++) {
    const id = `w_hist_${String(i).padStart(5, "0")}`;
    const ts = baseTs + i * 1000;
    const rec = {
      id,
      botId: bot.id,
      targets: [{ projectId: "proj-a", slug: "t1", code: "PE-601" }],
      minutes: 2,
      name: `Historical watch ${i}`,
      lang: "en",
      state: "completed",
      createdAt: ts,
      nextReportAt: 0,
    };
    insert.run(id, bot.id, ts, ts, JSON.stringify(rec));
  }
  seedDb.exec("COMMIT");
  seedDb.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  seedDb.close();

  const scaled = createBotMonitors({ directory: scaleDir, service: h.service, store: h.store, now: h.now, debounceMs: 0 });
  t.after(() => scaled.close());

  // Default list returns only the 1 active watch; includeEnded serves all 6,001 from SQLite
  assert.equal(scaled.list(bot).length, 1);
  assert.equal(scaled.list(bot, { includeEnded: true }).length, 6001);

  // Verify bounded in-memory ended cache (<= 128):
  // Update oldest ended watch (#0) directly in SQLite: since it was NOT loaded into memory, get() reads the fresh SQLite row.
  // Update newest ended watch (#5999) directly in SQLite: since it IS in the 128-entry in-memory cache, get() returns the cached version.
  const probeDb = new sqlite.DatabaseSync(dbPath);
  const updateName = probeDb.prepare("UPDATE bot_monitors SET raw_json = replace(raw_json, ?, ?) WHERE id = ?");
  updateName.run("Historical watch 0", "SQLITE_READ_0", "w_hist_00000");
  updateName.run("Historical watch 5999", "SQLITE_READ_5999", "w_hist_05999");
  probeDb.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  probeDb.close();

  assert.equal(scaled.get("w_hist_00000")?.name, "SQLITE_READ_0");
  assert.equal(scaled.get("w_hist_05999")?.name, "Historical watch 5999");

  // Periodic report on the 1 active watch updates ONLY its single row (tiny WAL write, not a ~1.28 MiB full rewrite)
  const walPath = dbPath + "-wal";
  const walBefore = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;
  h.advance(120_000);
  await scaled.tick();
  const walAfter = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;
  const walDelta = walAfter - walBefore;
  assert.ok(walDelta > 0 && walDelta < 65_536, `expected row-level WAL write < 64 KiB, got ${walDelta} bytes`);
  assert.equal(scaled.get(activeWatch.id)?.nextReportAt, h.now() + 120_000);
  scaled.close();
});
