require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { DatabaseSync } = require("node:sqlite");
const { createHomeMetricsDb } = require("../../modules/insights/home-metrics-db.js");
const { cachedHomeStatisticsAsync, drainSiblingSync, stopSiblingSync, syncSiblingMetricsAsync } = require("../../modules/insights/home-statistics.js");
const { statisticsViewFromState, statisticsViewFromStateAsync } = require("../../modules/insights/stats-view.js");
const { createOrchestrator } = require("../../modules/orchestration/orchestrator.js");
const { createWorkflows } = require("../../modules/workflows/workflows.js");

const now = Date.now();
function fixture(id, age = 0) {
  const endedAt = now - age * 86400000;
  return { id, slug:id, title:id, status:"closed", lastActivityAt:endedAt, stations:[
    { kind:"ask", id:"ask-1", text:"Implement a new file parser for the project" },
    { kind:"work", id:"work-1", state:"done", agent:"claude", resolvedModel:"sonnet", took:"2m", startedAt:endedAt - 120000, endedAt },
  ] };
}
function setup(t, loadSqlite) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "stats-perf-"));
  const homeMetricsDb = createHomeMetricsDb({ directory, loadSqlite });
  const project = { id:"main" }, state = { rev:"v1", lines:[fixture("line")] };
  const service = { directory, store:{ projects:[project] }, states:new Map([[project.id, { state }]]), homeMetricsDb, stateOf:() => state };
  t.after(async () => {
    stopSiblingSync?.(service);
    await drainSiblingSync?.(service);
    service.orchestrator?.close();
    homeMetricsDb.close();
    fs.rmSync(directory, { recursive:true, force:true });
  });
  return { project, state, service, homeMetricsDb, now };
}
const label = { projectId:"main", slug:"line", workId:"work-1", askHash:"0123456789abcdef", label:"C", labeledAt:123 };

test("batch-feedback-labels", t => {
  let queries = 0;
  class Counted extends DatabaseSync {
    prepare(sql) {
      const s = super.prepare(sql);
      if (/FROM work_feedback_labels/i.test(sql)) {
        const all = s.all.bind(s);
        s.all = (...args) => { queries++; return all(...args); };
      }
      return s;
    }
  }
  const { homeMetricsDb:db } = setup(t, () => ({ DatabaseSync:Counted }));
  const empty = db.getProjectFeedbackLabels("main");
  assert.equal(db.getProjectFeedbackLabels("main"), empty);
  assert.equal(queries, 1);
  db.setWorkFeedbackLabel(label);
  const lookup = db.makeBatchLabelLookup("main");
  assert.deepEqual(lookup("line", "work-1", label.askHash), { label:"C", hash:label.askHash, updatedAt:123 });
  assert.equal(lookup("line", "work-1", "other"), null);
  assert.equal(db.getProjectFeedbackLabels("main").get("line\0work-1").label, "C");
  assert.equal(queries, 2);
  db.clearWorkFeedbackLabel("main", "line", "work-1");
  assert.equal(db.getProjectFeedbackLabels("main").size, 0);
  assert.equal(queries, 3);
});

test("orderRoleModels-memoized", t => {
  const { service, project, state, homeMetricsDb:db } = setup(t);
  const orch = service.orchestrator = createOrchestrator({ service, directory:service.directory });
  const history = t.mock.method(orch, "history");
  const batch = t.mock.method(db, "makeBatchLabelLookup"), single = t.mock.method(db, "getWorkFeedbackLabel");
  const roles = { coding:["a"] };
  orch.orderRoleModels(roles);
  orch.orderRoleModels(roles);
  assert.equal(history.mock.callCount(), 1);
  assert.equal(history.mock.calls[0].arguments[1].skipExperience, true);
  roles.coding.push("b");
  orch.orderRoleModels(roles);
  db.setWorkFeedbackLabel(label);
  orch.orderRoleModels(roles);
  state.rev = "v2";
  orch.orderRoleModels(roles);
  assert.equal(history.mock.callCount(), 4);
  service.presets = { list:() => ({ presets:[{ id:"a", agent:"claude", model:"sonnet" }] }) };
  orch.orderRoleModels(roles);
  orch.workFinished(project, "line", "work-1");
  orch.orderRoleModels(roles);
  assert.equal(history.mock.callCount(), 6);
  orch.history(project, { state, skipExperience:true });
  assert.equal(batch.mock.callCount() + single.mock.callCount(), 0);
});

test("home-stats-cache-before-roles", async t => {
  const input = setup(t);
  const workflows = input.workflows = createWorkflows({ directory:input.service.directory });
  const order = t.mock.fn(roles => ({ roles }));
  workflows.setRoleOrderer(order);
  const getRoles = t.mock.method(workflows, "getRoles");
  workflows.getRawRoles();
  assert.equal(order.mock.callCount(), 0);
  await Promise.all([cachedHomeStatisticsAsync(input), cachedHomeStatisticsAsync(input)]);
  input.homeMetricsDb.recordVisits("main", { visits:{ line:now } });
  const start = performance.now();
  const hit = await cachedHomeStatisticsAsync(input);
  const elapsed = performance.now() - start;
  t.diagnostic("Warm Home " + elapsed.toFixed(2) + " ms");
  assert.ok(elapsed < 2);
  assert.equal(hit.visits.line, now);
  assert.equal(order.mock.callCount(), 1);
  assert.equal(getRoles.mock.callCount(), 1);
  input.homeMetricsDb.setWorkFeedbackLabel(label);
  const changed = await cachedHomeStatisticsAsync(input);
  assert.equal(getRoles.mock.callCount(), 2);
  assert.equal(changed.visits.line, now);
  assert.equal((await cachedHomeStatisticsAsync({ ...input, homeMetricsDb:null })).periods[30].done, 1);
});

test("idle Today reuses the same hour and adds columns across hours", async t => {
  const input = setup(t);
  input.state.lines = [];
  const at = (hour, minute) => cachedHomeStatisticsAsync({
    ...input, now:+new Date(2026, 0, 15, hour, minute),
  });
  const morning = await at(9, 10);
  assert.equal(morning.periods[1].columns.length, 10);
  assert.equal((await at(9, 59)).periods, morning.periods);
  const afternoon = await at(15, 10);
  assert.equal(afternoon.periods[1].columns.length, 16);
  assert.equal(afternoon.periods[1].columns.at(-1).label, "15:00");
});

async function probe(t, fn) {
  // Pace samples during idle I/O. Include the entire gap (timer delay too),
  // starting before the work and ending on an immediate after it settles.
  // The assertion takes the part of a gap this process computed in: on a busy
  // CI machine the rest is waiting for a processor. The whole gap is printed.
  const cpuUsage = process.threadCpuUsage || process.cpuUsage;
  let lastCpu = cpuUsage(), peakCpu = 0, blocked = 0;
  let last = performance.now(), max = 0, timer, immediate;
  const tick = () => {
    const at = performance.now();
    const cpu = cpuUsage();
    const used = (cpu.user - lastCpu.user + cpu.system - lastCpu.system) / 1000;
    // A gap in which this process hardly computed is a busy computer, not a statistic that holds up the others.
    blocked = Math.max(blocked, Math.min(at - last, used));
    if (at - last > max) {
      max = at - last;
      peakCpu = used;
    }
    lastCpu = cpu;
    last = at;
  };
  const sample = () => {
    tick();
    timer = setTimeout(() => { immediate = setImmediate(sample); }, 1);
  };
  immediate = setImmediate(sample);
  try { return await fn(); }
  finally {
    await new Promise(resolve => setImmediate(resolve));
    tick();
    clearTimeout(timer);
    clearImmediate(immediate);
    t.diagnostic("Maximum setImmediate lag " + max.toFixed(2) + " ms, CPU " + peakCpu.toFixed(2) + " ms");
    assert.ok(blocked < 25, `held up the others for ${blocked}ms`);
  }
}

test("home-stats-non-blocking-siblings", async t => {
  const input = setup(t), { service, homeMetricsDb:db } = input;
  for (const id of ["missing", "slow", "a", "b", "c"]) service.store.projects.push({ id });
  let reads = 0;
  service.cachedStateAsync = async ({ id }) => {
    reads++;
    if (id === "missing") throw Object.assign(new Error(), { code:"FOLDER_MISSING" });
    if (id === "slow") await new Promise(resolve => setTimeout(resolve, 70));
    return { state:{ rev:id, lines:[fixture(id)] } };
  };
  const count = result => result.periods[30].modelsByRole["All roles"][0].runs;
  await probe(t, async () => {
    const start = performance.now();
    const first = await cachedHomeStatisticsAsync(input);
    const elapsed = performance.now() - start;
    t.diagnostic("Cold Home " + elapsed.toFixed(2) + " ms");
    assert.ok(elapsed < 50);
    assert.equal(first.syncingSiblings, true);
    assert.equal(count(first), 1);
    await drainSiblingSync(service);
  });
  assert.equal(reads, 5);
  assert.equal(db.getProjectSyncVersions().size, 5);
  const refreshed = await cachedHomeStatisticsAsync(input);
  assert.equal(count(refreshed), 5);
  assert.equal(refreshed.syncingSiblings, false);
  const version = db.version();
  await syncSiblingMetricsAsync(service, db, { activeId:"main", now });
  assert.equal(db.version(), version);
});

for (const code of ["EPERM", "EACCES", "EIO"]) {
  test(`agent index skips a project denied with ${code}`, async t => {
    const { service, state } = setup(t);
    state.lines[0].stations[1].picked = { model:"claude-sonnet-4", effort:"high" };
    service.store.projects.unshift({ id:"denied" });
    service.cachedStateAsync = async () => { throw Object.assign(new Error(code), { code }); };
    const orch = service.orchestrator = createOrchestrator({ service, directory:service.directory });
    assert.equal((await orch.indexAsync()).works, 1);
  });

  test(`sibling metrics skip a project denied with ${code}`, async t => {
    const { service, homeMetricsDb:db } = setup(t);
    service.store.projects.unshift({ id:"denied" });
    service.cachedStateAsync = async () => { throw Object.assign(new Error(code), { code }); };
    await syncSiblingMetricsAsync(service, db);
    assert.equal(db.getSyncMeta("main")?.stateRev, "v1");
    assert.ok(!db.getSyncMeta("denied"));
  });
}

test("agent index stops on shutdown or cancellation during a project read", async t => {
  const { service } = setup(t);
  service.store.projects.unshift({ id:"pending" });
  const orch = service.orchestrator = createOrchestrator({ service, directory:service.directory });
  for (const code of ["CLOSING", "ABORT_ERR"]) {
    service.cachedStateAsync = async () => { throw Object.assign(new Error(code), { code }); };
    await assert.rejects(orch.indexAsync(), { code });
  }
});

test("home-stats-respects-foldersHeld", async t => {
  const { service, homeMetricsDb:db } = setup(t);
  service.store.projects.push({ id:"other" });
  service.cachedStateAsync = service.stateOf = t.mock.fn();
  const meta = t.mock.method(db, "getProjectSyncVersions");
  service.foldersHeld = true;
  await syncSiblingMetricsAsync(service, db);
  service.foldersHeld = false;
  service.closing = true;
  await syncSiblingMetricsAsync(service, db);
  service.closing = false;
  const pending = syncSiblingMetricsAsync(service, db);
  stopSiblingSync(service);
  await pending;
  assert.equal(service.stateOf.mock.callCount() + meta.mock.callCount(), 0);

  // Stopping during an outstanding folder read must not write into a closing DB.
  const other = setup(t);
  other.service.states.clear();
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  other.service.cachedStateAsync = () => {
    started.resolve();
    return release.promise;
  };
  const write = t.mock.method(other.homeMetricsDb, "syncProject");
  const active = syncSiblingMetricsAsync(other.service, other.homeMetricsDb);
  assert.equal(syncSiblingMetricsAsync(other.service, other.homeMetricsDb), active);
  await started.promise;
  stopSiblingSync(other.service);
  release.resolve({ state:other.state });
  await drainSiblingSync(other.service);
  assert.equal(write.mock.callCount(), 0);
});

test("stats-view-async-parity", async t => {
  const lines = Array.from({ length:1500 }, (_, i) => fixture("line-" + i, i % 45));
  lines[44].stations[1].rating = "good";
  lines[0].stations[1].agent = "codex";
  const state = { rev:"large", lines };
  for (const period of ["7d", "30d", "all"]) for (const agent of ["all", "claude"]) {
    const opts = { period, agent, now };
    const actual = await probe(t, () => {
      const first = statisticsViewFromStateAsync(state, opts);
      assert.equal(statisticsViewFromStateAsync(state, opts), first);
      return first;
    });
    const expected = statisticsViewFromState({ ...state, rev:"" }, opts);
    assert.deepEqual(actual, { ...expected, rev:state.rev });
    assert.equal(actual.hasAnyRatings, true);
  }
  const old = fixture("old", 100);
  old.stations[1].isReview = true;
  old.stations[1].rating = "good";
  assert.equal((await statisticsViewFromStateAsync({ lines:[old] }, { now })).hasAnyRatings, false);
});

test("orchestrator-index-async", async t => {
  const { service, state } = setup(t);
  service.states.clear();
  service.cachedStateAsync = t.mock.fn(async p => {
    service.states.set(p.id, { state });
    return { state };
  });
  const orch = service.orchestrator = createOrchestrator({ service, directory:service.directory });
  const results = await Promise.all(Array.from({ length:5 }, () => orch.indexAsync()));
  assert.equal(service.cachedStateAsync.mock.callCount(), 1);
  assert.deepEqual(results[0], orch.index());
  assert.equal(await orch.indexAsync(), results[0]);
  assert.equal(service.cachedStateAsync.mock.callCount(), 1);
});

test("mixed-age lines retain old ratings without pricing work outside the selected period", async t => {
  const pricing = require("../../packages/shared/work-pricing.js");
  const old = fixture("old-closed", 70);
  old.stations[1].rating = "good";
  old.stations.push({ ...fixture("recent").stations[1], id:"work-2" });
  old.lastActivityAt = now;
  const state = { rev:"expired-closed-runs", lines:[old], landed:[], backlog:[] };
  const expected = statisticsViewFromState({ ...state, rev:"" }, { now });
  const prices = t.mock.method(pricing, "priceFor");
  const result = await statisticsViewFromStateAsync(state, { now });
  assert.equal(result.hasAnyRatings, true);
  assert.deepEqual(result, { ...expected, rev:state.rev });
  assert.equal(prices.mock.callCount(), 1);
});

test("Home and the agent index share a revision's experience history", async t => {
  const input = setup(t);
  const { service, state } = input;
  const orch = service.orchestrator = createOrchestrator({ service, directory:service.directory });
  const signals = t.mock.method(require("../../modules/ratings/experience-signal.js"), "computeLineExperienceSignals");
  await Promise.all([cachedHomeStatisticsAsync(input), orch.indexAsync()]);
  assert.equal(signals.mock.callCount(), 1);
  state.rev = "next";                       // something else in the project changed: this Line is the same one
  await orch.indexAsync();
  assert.equal(signals.mock.callCount(), 1);
  state.rev = "later"; state.lines = [fixture("line")];
  await orch.indexAsync();
  assert.equal(signals.mock.callCount(), 2);
});

test("statistics resolve a repeated request model's price once per calculation", async t => {
  const pricing = require("../../packages/shared/work-pricing.js");
  const state = { rev:"price-snapshot", lines:[fixture("one"), fixture("two")] };
  for (const line of state.lines) line.stations[1].tokens = { inputTokens:1000, outputTokens:200 };
  const opts = { now, prices:[{ model:"sonnet", input:3, output:15 }], pricesKey:"first" };
  const expected = statisticsViewFromState({ ...state, rev:"" }, opts);
  const prices = t.mock.method(pricing, "priceFor");
  assert.deepEqual(await statisticsViewFromStateAsync(state, opts), { ...expected, rev:state.rev });
  assert.equal(prices.mock.callCount(), 1);
  const updated = await statisticsViewFromStateAsync(state, { ...opts, pricesKey:"second", prices:[] });
  assert.equal(updated.totals.estimatedCost, null);
});

test("Home reuses committed model rows, with external edits invalidating the snapshot", t => {
  let reads = 0;
  class Counted extends DatabaseSync {
    prepare(sql) {
      const stmt = super.prepare(sql);
      if (/FROM model_role_runs WHERE project_id IN/i.test(sql.replace(/\s+/g, " "))) {
        const all = stmt.all.bind(stmt);
        stmt.all = (...args) => { reads++; return all(...args); };
      }
      return stmt;
    }
  }
  const { homeMetricsDb:db, service } = setup(t, () => ({ DatabaseSync:Counted }));
  const row = { slug:"line", workId:"w", model:"first", role:"coding", createdAt:now };
  db.syncProject({ projectId:"main", stateRev:"a", modelRunRows:[row] });
  const first = db.queryModelRoleRuns(["main"], now);
  first[0].model = "edited";
  assert.equal(db.queryModelRoleRuns(["main"], now)[0].model, "first");
  assert.equal(reads, 0);
  const writer = createHomeMetricsDb({ directory:service.directory });
  try { writer.syncProject({ projectId:"main", stateRev:"b", modelRunRows:[{ ...row, model:"second" }] }); }
  finally { writer.close(); }
  assert.equal(db.queryModelRoleRuns(["main"], now)[0].model, "second");
  assert.equal(reads, 1);
});
