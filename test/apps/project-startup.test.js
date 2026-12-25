"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { setImmediate:tick } = require("node:timers/promises");
const { Service } = require("../../modules/lines/service.js");
const { Store } = require("../../modules/projects/store.js");
const { createAgents } = require("../../modules/agents/agents.js");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "project-startup-"));
  const directory = path.join(root, "state"), docsPath = path.join(root, "docs");
  fs.mkdirSync(directory);
  const store = new Store({ directory, docsBase:root });
  const project = store.create({ name:"History", docsPath });
  const detail = i => path.join(docsPath, "works", "task-" + i, "work-1.md");
  for (let i = 0; i < 251; i++) {
    const slug = "task-" + i;
    fs.mkdirSync(path.dirname(detail(i)), { recursive:true });
    fs.writeFileSync(path.join(docsPath, "lines", slug + ".md"),
      `---\nid: H-${i}\nstatus: done\nbranch: old-branch\n---\n\n# Task ${i}\n\n## Ask · 2026-01-01 12:00\n\nPlease check.\n\n## [x] Work 1 · @codex · 1 min\n\nFinished\n\n[Details](../works/${slug}/work-1.md)\n`);
    fs.writeFileSync(detail(i), "---\nwho: @codex\nreviewed: yes\n---\n\n## Result\n\nDone.\n");
  }
  fs.writeFileSync(detail(0).replace(".md", ".tokens.json"), JSON.stringify({
    schemaVersion:1, workId:"task-0/work-1", startup:{ status:"unknown" },
    attempts:[{ agent:"codex", requests:[], events:[], totals:{ inputTokens:123, outputTokens:45 } }],
  }));
  const services = [];
  t.after(async () => {
    for (const s of services) await s.close();
    fs.rmSync(root, { recursive:true, force:true });
  });
  function open() {
    const s = new Service({ directory, docsBase:root, agents:createAgents({ env:{ PATH:"" } }), recoverOnStart:true, folderWatch:{ enabled:false } });
    services.push(s);
    return { s, p:s.store.get(project.id) };
  }
  return { open, detail };
}

test("project list and first light page share a preview, then publish full token and detail data under a new revision", async t => {
  const { open } = fixture(t);
  const { s, p } = open();
  const tokens = t.mock.method(s, "tokenRecord"), build = t.mock.method(s, "makeStateAsync");
  const rename = t.mock.method(fs, "renameSync");
  const writes = file => rename.mock.calls.filter(c => c.arguments[1] === file).length;
  const summary = await s.summaryOfAsync(p);
  assert.equal(summary.lines.length, 251);
  const sync = t.mock.method(s.store, "syncGeneratedAsync");
  await s.watchAll();
  assert.equal(sync.mock.callCount(), 0);
  const light = await s.stateForAsync(p, "light");
  assert.equal(build.mock.callCount(), 1);
  assert.equal(tokens.mock.callCount(), 0);
  assert.equal(writes(s.updatesFile), 1);
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(s.updatesFile))).length, 251);
  assert.equal(light.lines.length, 251);
  assert.ok(!light.lines.some(l => l.branch), "a project without code has no branches");
  assert.equal(light.lines.every(l => l.light), true);
  const first = s.stateSince(p, light, "");
  await tick();
  await s.inflightState.get(p.id);
  const hydrated = await s.stateForAsync(p, "light");
  assert.notEqual(hydrated.rev, light.rev);
  assert.equal(hydrated.tokens.inputTokens, 123);
  assert.equal(s.stateSince(p, hydrated, first.tag).delta, true);
  const full = await s.stateForAsync(p, "light", { full:"task-0", parts:"tokens" });
  const line = full.lines.find(l => l.id === "task-0");
  assert.equal(line.stations.at(-1).fullOut, "Done.");
  assert.equal(line.readRevision, summary.lines.find(l => l.id === line.id).readRevision);
  await Promise.all(s.inflightSummaries.values());
  assert.ok(fs.readdirSync(s.directory).some(name => name.startsWith("sidebar-")));
  await s.watchAll();
  assert.equal(sync.mock.callCount(), 1);
  assert.equal(writes(s.seenFile), 1);
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(s.seenFile))[p.id]).length, 251);
});

test("unchanged finished rows survive restart, but editing just a Work exposes its new question immediately", async t => {
  const { open, detail } = fixture(t);
  const first = open();
  const initial = await first.s.stateForAsync(first.p, "light");
  Object.assign(first.p, { skillsMigrated:1, canvasSkillFolders:[], memorySkillFolders:[] });
  first.s.store.save();
  await first.s.close();
  fs.appendFileSync(detail(1), "\n## Questions for you\n\n**Which size?**\n\n- [ ] Small\n- [ ] Large\n");
  const { s, p } = open();
  const reads = t.mock.method(s, "lineQuestionsState");
  const light = await s.stateForAsync(p, "light");
  assert.deepEqual([...new Set(reads.mock.calls.map(c => c.arguments[1]))], ["task-1"]);
  const changed = light.lines.find(l => l.id === "task-1");
  assert.ok(!changed.light);
  assert.equal(changed.questions[0].text, "Which size?");
  const row = view => JSON.stringify(view.lines.find(l => l.id === "task-0"));
  assert.equal(row(light), row(initial));
});

test("startupView persists rows and returns provisional preview on non-line churn, but returns null after a Task write (PE-2608)", async t => {
  const { open } = fixture(t);
  // Case 1: non-line churn (memoryKey changes mid-scan, lineWriteVersion unchanged).
  const a = open();
  let memVer = 1;
  a.s.memoryKey = () => `mem-${memVer}`;
  const origMake = a.s.makeStateAsync.bind(a.s);
  let bumped = false;
  a.s.makeStateAsync = async (...args) => {
    const out = await origMake(...args);
    if (!bumped && args[2]?.startup) { bumped = true; memVer = 2; }
    return out;
  };
  const view = await a.s.startupView(a.p);
  assert.ok(view, "provisional preview returned despite non-line churn");
  assert.equal(view.hydrationScheduled, true, "background hydration scheduled immediately");
  assert.ok(fs.readdirSync(a.s.directory).some(name => name.startsWith("startup-")), "startup cache persisted despite churn");

  // While hydration is active and prior.until has expired (and even with non-line key churn), startupView keeps returning prior.
  let releaseHydrate;
  const pendingHydrate = new Promise(resolve => { releaseHydrate = resolve; });
  view.hydrating = true;
  view.until = Date.now() - 10_000;
  a.s.inflightState.set(a.p.id, pendingHydrate);
  memVer = 3;
  assert.equal(await a.s.startupView(a.p), view, "light startupView reuses prior while cold hydration is in flight");
  assert.equal(await a.s.startupView(a.p, { summaryOnly:true }), view, "summaryOnly startupView reuses prior while cold hydration is in flight");
  a.s.inflightState.delete(a.p.id);
  releaseHydrate();
  await a.s.close();

  // Case 2: a PenEcho Task write bumps lineWriteVersion mid-scan -> startupView returns null for immediate visibility.
  const b = open();
  let bMem = 1, wroteTask = false;
  b.s.memoryKey = () => `mem-${bMem}`;
  const origMakeB = b.s.makeStateAsync.bind(b.s);
  b.s.makeStateAsync = async (...args) => {
    const out = await origMakeB(...args);
    if (!wroteTask && args[2]?.startup) {
      wroteTask = true;
      bMem = 2;
      b.s.writeDoc(b.p, "task-0", b.s.readDoc(b.p, "task-0") + "\n");
    }
    return out;
  };
  assert.equal(await b.s.startupView(b.p), null, "Task write invalidates provisional preview");
});

test("archived lines are cached in startup-*.json and reused across restart (PE-2608)", async t => {
  const { open } = fixture(t);
  const first = open();
  const docsPath = first.p.docsPath;
  const archPath = path.join(docsPath, "lines", "task-2.md");
  fs.writeFileSync(archPath,
    "---\nid: H-2\nstatus: closed\n---\n\n# Archived Task\n\n## Ask · 2026-01-01 12:00\n\nOld.\n\n## [x] Work 1 · @codex · 1 min\n\nDone.\n\n[Details](../works/task-2/work-1.md)\n");
  first.s.store.placeLine(first.p, "task-2", true);
  Object.assign(first.p, { skillsMigrated:1, canvasSkillFolders:[], memorySkillFolders:[] });
  first.s.store.save();
  const initial = await first.s.stateForAsync(first.p, "light");
  assert.ok(initial.landed.some(l => l.id === "task-2"), "archived line sits in landed");
  const cacheName = fs.readdirSync(first.s.directory).find(name => name.startsWith("startup-"));
  const savedRows = new Map(JSON.parse(fs.readFileSync(path.join(first.s.directory, cacheName), "utf8")).rows);
  assert.ok(savedRows.has("task-2"), "archived line stored in startup cache");
  assert.equal(savedRows.get("task-2").row.archived, true);
  await first.s.close();

  const second = open();
  const built = [];
  const origLineFrom = second.s.lineFrom.bind(second.s);
  second.s.lineFrom = (project, topic, ...rest) => { built.push(topic.slug); return origLineFrom(project, topic, ...rest); };
  const restarted = await second.s.stateForAsync(second.p, "light");
  assert.equal(built.includes("task-2"), false, "unchanged archived line skipped lineFrom on restart");
  assert.ok(restarted.landed.some(l => l.id === "task-2"), "restarted archived line still in landed");
});

test("an external Task arriving during hydration invalidates the sidebar and first page preview", async t => {
  const { open } = fixture(t);
  const { s, p } = open();
  const preview = await s.startupView(p);
  assert.ok(preview);
  preview.hydrating = true;
  s.inflightState.set(p.id, Promise.resolve());
  try {
    fs.writeFileSync(path.join(p.docsPath, "lines", "outside.md"),
      "---\nid: H-999\nstatus: done\n---\n\n# Outside\n\n## Ask · 2026-01-01 12:00\n\nAn external addition.\n");
    s.folderWatch.touch(p.docsPath, ["lines/outside.md"]);
    assert.equal(await s.startupView(p), null);
    assert.equal(await s.startupView(p, { summaryOnly:true }), null);
  } finally { s.inflightState.delete(p.id); }
  const light = await s.stateForAsync(p, "light");
  assert.ok(light.lines.some(row => row.id === "outside"));
  assert.ok((await s.summaryOfAsync(p)).lines.some(row => row.id === "outside"));
});
