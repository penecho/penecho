"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { Service } = require("../../modules/lines/service.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { createAgentPresets } = require("../../modules/agents/agent-presets.js");
const { createProjectLines } = require("../../modules/lines/http.js");
const F = require("../../modules/projects/format.js");
const Repeat = require("../../modules/schedules/repeat.js");
const Schedules = require("../../modules/schedules/schedules.js");

// Schedules (PE-1606): a saved trigger that starts a fresh Line per run, unwatched, told what the runs before it did.

const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi).getTime();

test("every cadence is made tidy, named, and finds its slots", () => {
  const N = Schedules.normalizeWhen;
  assert.deepEqual(N({ every:"manual" }), { every:"manual" });
  assert.deepEqual(N("manual"), { every:"manual" });
  assert.deepEqual(N("on-demand"), { every:"manual" });
  assert.deepEqual(N({ every:"day", time:"8:30" }), { every:"day", time:"08:30" });
  assert.deepEqual(N({ every:"weekly", days:[4, 1, 1, 9], time:"18:05" }), { every:"weekly", days:[1, 4], time:"18:05" });
  assert.deepEqual(N("weekdays 9:00"), { every:"weekdays", time:"09:00" });
  for (const bad of [null, {}, { every:"day" }, { every:"day", time:"24:00" }, { every:"weekly", days:[], time:"08:00" }, { every:"interval", minutes:2 }, { every:"once", at:"tomorrow" }, { every:"hour", minute:60 }]) assert.equal(N(bad), null, JSON.stringify(bad));
  assert.equal(Schedules.labelOf(N({ every:"manual" })), "Manual");
  assert.equal(Schedules.labelOf(N({ every:"weekdays", time:"08:30" })), "Weekdays 08:30");
  assert.equal(Schedules.labelOf(N({ every:"weekly", days:[1, 4], time:"18:15" })), "Mon, Thu 18:15");
  assert.equal(Schedules.labelOf(N({ every:"hour", minute:5 })), "Every hour at :05");
  assert.equal(Schedules.labelOf(N({ every:"interval", minutes:90 })), "Every 90 min");
  assert.equal(Schedules.labelOf(N({ every:"interval", minutes:120 })), "Every 2 hours");
  assert.equal(Schedules.labelOf(N({ every:"once", at:"2026-12-05T09:00" })), "Once · Dec 5 09:00");

  const friday9 = at(2026, 12, 4, 9, 0);
  assert.equal(Schedules.lastSlot(N({ every:"day", time:"08:30" }), friday9), at(2026, 12, 4, 8, 30));
  assert.equal(Schedules.nextSlot(N({ every:"weekdays", time:"08:30" }), friday9), at(2026, 12, 7, 8, 30));
  assert.equal(Schedules.lastSlot(N({ every:"hour", minute:15 }), friday9), at(2026, 12, 4, 8, 15));
  assert.equal(Schedules.nextSlot(N({ every:"hour", minute:15 }), friday9), at(2026, 12, 4, 9, 15));
  const since = at(2026, 12, 4, 7, 0);
  assert.equal(Schedules.lastSlot(N({ every:"interval", minutes:90 }), friday9, since), at(2026, 12, 4, 8, 30));
  assert.equal(Schedules.lastSlot(N({ every:"interval", minutes:90 }), at(2026, 12, 4, 8, 0), since), 0, "the first interval run is one interval after it was set");
  assert.equal(Schedules.nextSlot(N({ every:"interval", minutes:90 }), friday9, since), at(2026, 12, 4, 10, 0));
  assert.equal(Schedules.lastSlot(N({ every:"once", at:"2026-12-04T08:00" }), friday9), at(2026, 12, 4, 8, 0));
  assert.equal(Schedules.nextSlot(N({ every:"once", at:"2026-12-04T08:00" }), friday9), 0);
  assert.equal(Schedules.lastSlot(N({ every:"manual" }), friday9), 0);
  assert.equal(Schedules.nextSlot(N({ every:"manual" }), friday9), 0);
});

test("an unwatched run gets narrower access and the unwatched rules", () => {
  assert.equal(Repeat.unwatchedAccess("claude", "full"), "reviewed");
  assert.equal(Repeat.unwatchedAccess("codex", "full"), "reviewed");
  assert.equal(Repeat.unwatchedAccess("dsh", "full"), "folders");
  assert.equal(Repeat.unwatchedAccess("kimi", "full"), "full");
  const note = Repeat.unwatchedNote({ files:"/docs/files/x", embeddedBrowser:true, tasksRule:"Write tasks." });
  assert.match(note, /nobody is watching/);
  assert.match(note, /Never push, merge, delete, publish, post/);
  assert.match(note, /hand_over/);
  assert.doesNotMatch(Repeat.unwatchedNote({}), /hand_over/);
  assert.equal(Repeat.money("$2"), 2); assert.ok(Number.isNaN(Repeat.money("-1")));
});

test("Claude Code is given the spend cap as --max-budget-usd", () => {
  const agents = createAgents({ env:{ PATH:"", CLAUDE_CLI_PATH:process.execPath } });
  const capped = agents.command("claude", { workdir:os.tmpdir(), docs:os.tmpdir(), budget:2 });
  if (!capped) return; // No way to resolve a Claude launch here.
  const i = capped.args.indexOf("--max-budget-usd");
  assert.ok(i > 0); assert.equal(capped.args[i + 1], "2");
});

// A stand-in for the service, to test the timer alone.
function fakeService() {
  const started = [], busy = new Set();
  let n = 0;
  const quick = { id:"q1", name:"Quick Tasks", quickLines:true, docsPath:"/q" };
  return {
    started, busy,
    store:{ projects:[{ id:"p1", name:"P", docsPath:"/p" }, quick], quickLines:() => quick },
    presets:{ get:id => (id === "p1" ? { id, name:"Fake", agent:"fake" } : null) },
    isLine:() => true, readDoc:() => "# x\n", lineBusy(project, slug) { return busy.has(slug); }, lineFront:() => ({ status:"done" }), firstAskOf:() => "first ask",
    async startScheduled(project, args) { const slug = `run-${++n}`; started.push({ project:project.id, slug, ...args }); return slug; },
    async continueScheduled(project, slug, args) { started.push({ project:project.id, slug, continued:true, ...args }); },
    changed() {},
  };
}
function timer(t, service, clock, extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "schedule-timer-"));
  t.after(() => fs.rmSync(directory, { recursive:true, force:true }));
  const told = [];
  const make = () => Schedules.createSchedules({ directory, service, now:() => clock.now, firstLookMs:0, notify:m => { told.push(m); return true; }, where:() => "Mac", ...extra });
  const schedules = make();
  t.after(() => schedules.close());
  return { schedules, told, directory, make };
}

test("the timer runs a missed slot once, not before it was set, and not twice; each run is a new Line", async t => {
  const clock = { now:at(2026, 12, 4, 9, 0) };
  const service = fakeService();
  const { schedules, make } = timer(t, service, clock);
  const s = schedules.create({ instructions:"Check X and HN\nthen draft", when:{ every:"day", time:"08:30" }, project:"p1", preset:"p1", cap:"2" });
  assert.equal(schedules.view(s).shown, "Check X and HN", "unnamed: shows the first line of its instructions");
  assert.equal(schedules.view(s).named, false);
  assert.equal(schedules.view(s).projectName, "P");
  await schedules.tick();
  assert.equal(service.started.length, 0, "08:30 passed before it was set");
  clock.now = at(2026, 12, 6, 10, 0); // Two days asleep.
  await schedules.tick();
  assert.equal(service.started.length, 1, "missed runs come as one");
  assert.equal(service.started[0].front.schedule, s.id);
  assert.equal(service.started[0].front["schedule run"], "1");
  assert.equal(service.started[0].front["schedule trigger"], "scheduled");
  assert.equal(service.started[0].front["spend cap"], "2");
  assert.equal(service.started[0].preset, "p1");
  assert.match(service.started[0].note, /first run/);
  await schedules.tick();
  assert.equal(service.started.length, 1, "not twice");
  // It kept to disk.
  assert.equal(make().get(s.id).runs[0].slug, "run-1");

  clock.now = at(2026, 12, 7, 8, 31);
  await schedules.tick();
  assert.equal(service.started.length, 2);
  assert.equal(service.started[1].front["schedule run"], "2");
  assert.equal(schedules.view(s).runs.length, 2);
  assert.equal(schedules.view(s).runs[0].slug, "run-2", "newest first");
});

test("Run now starts at once without moving the next slot, and opens the active run instead of a second", async t => {
  const clock = { now:at(2026, 12, 4, 9, 0) };
  const service = fakeService();
  const { schedules } = timer(t, service, clock);
  const s = schedules.create({ instructions:"Pack", when:{ every:"weekdays", time:"08:30" }, project:"quick-lines" });
  assert.equal(schedules.view(s).projectName, "Quick Tasks");
  const next = schedules.view(s).next;
  const run = await schedules.trigger(s.id);
  assert.deepEqual(run, { project:"quick-lines", slug:"run-1" });
  assert.equal(service.started[0].project, "q1", "no project: it runs in Quick Tasks");
  assert.equal(service.started[0].front["schedule trigger"], "manual");
  assert.equal(schedules.view(s).next, next);
  service.busy.add("run-1");
  assert.deepEqual(schedules.view(s).active, { project:"quick-lines", slug:"run-1" });
  await assert.rejects(schedules.trigger(s.id), e => e.code === "ACTIVE" && e.run.slug === "run-1");
  // A due slot while it is still working waits for it.
  clock.now = at(2026, 12, 7, 8, 31);
  await schedules.tick();
  assert.equal(service.started.length, 1);
  service.busy.clear();
  await schedules.tick();
  assert.equal(service.started.length, 2);
});

test("paused, month cap, once, continue mode, and edits", async t => {
  const clock = { now:at(2026, 12, 4, 7, 0) };
  const service = fakeService();
  const { schedules, told } = timer(t, service, clock);
  const paused = schedules.create({ instructions:"A", when:{ every:"day", time:"08:00" }, project:"p1", paused:true });
  const capped = schedules.create({ instructions:"B", when:{ every:"day", time:"08:00" }, project:"p1", monthCap:"5" });
  const once = schedules.create({ instructions:"C", when:{ every:"once", at:"2026-12-04T08:00" }, project:"p1" });
  const keep = schedules.create({ instructions:"D", when:{ every:"day", time:"08:00" }, project:"p1", mode:"continue" });
  capped.spent = { month:"2026-12", usd:5 };
  clock.now = at(2026, 12, 4, 8, 1);
  await schedules.tick();
  const words = service.started.map(r => r.text || "");
  assert.ok(!words.includes("A"), "paused does not run");
  assert.ok(!words.includes("B"), "the month cap is used up");
  assert.equal(schedules.get(capped.id).skipped, "2026-12");
  assert.ok(told.some(m => m.kind === "cap"));
  assert.ok(words.includes("C") && words.includes("D"));
  assert.equal(schedules.view(once).ended, true);
  assert.equal(schedules.get(keep.id).line, service.started.find(r => r.text === "D").slug, "continue mode keeps its first Line");
  clock.now = at(2026, 12, 5, 8, 1);
  await schedules.tick();
  const again = service.started.filter(r => r.text === "D");
  assert.equal(again.length, 2);
  assert.equal(again[1].continued, true, "the next run is the same Line's next Work");
  assert.equal(service.started.filter(r => r.text === "C").length, 1, "once runs once");

  assert.throws(() => schedules.update(paused.id, { when:{ every:"sometimes" } }), /Pick when it runs/);
  assert.throws(() => schedules.update(paused.id, { instructions:" " }), /Say what each run does/);
  assert.throws(() => schedules.update(paused.id, { cap:"-1" }), /spend cap/);
  assert.throws(() => schedules.create({ instructions:"X", when:{ every:"day", time:"08:00" }, project:"nope" }), /project/);
  assert.throws(() => schedules.create({ instructions:"X", when:{ every:"day", time:"08:00" }, preset:"gone" }), /saved agent/);
  const edited = schedules.update(paused.id, { name:"Morning", paused:false, notify:"needs" });
  assert.equal(schedules.view(edited).shown, "Morning");
  assert.equal(schedules.view(edited).notify, "needs");
  assert.equal(schedules.remove(paused.id), true);
  assert.equal(schedules.get(paused.id), null);
});

test("Work 2's repeating Lines move over as schedules that continue their Line", t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "schedule-migrate-"));
  t.after(() => fs.rmSync(directory, { recursive:true, force:true }));
  fs.writeFileSync(path.join(directory, "repeats.json"), JSON.stringify({ lines:[{ project:"p1", slug:"pack", rule:"weekdays 08:30", words:"Make the pack", preset:"", paused:true }] }));
  const schedules = Schedules.createSchedules({ directory, service:fakeService() });
  const [s] = schedules.list();
  assert.equal(s.mode, "continue"); assert.equal(s.line, "pack"); assert.equal(s.paused, true);
  assert.deepEqual(s.when, { every:"weekdays", time:"08:30" });
  assert.ok(fs.existsSync(path.join(directory, "schedules.json")));
});

// The real service with a fake agent.
function agentScript(root) {
  const script = path.join(root, "agent.js");
  fs.writeFileSync(script, `
let input = "";
process.stdin.on("data", d => { input += d; });
process.stdin.on("end", () => {
  require("fs").writeFileSync(process.env.PROMPT_FILE + "." + Date.now() + Math.random(), JSON.stringify({ input, url:process.env.PENECHO_SCHEDULE_URL || "", pass:process.env.PENECHO_SCHEDULE_PASS || "" }));
  setTimeout(() => { console.log(JSON.stringify({ type:"result", is_error:false, result:"Drafted two replies.\\n\\n### Tasks for you\\n\\n- [x] Post the X thread — done\\n- [ ] Reply on HN" })); process.exit(0); }, 150);
});
`);
  return script;
}
async function until(fn, label, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 25)); }
  throw new Error(`Timed out waiting for ${label}`);
}
function setup(t, name) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `schedules-${name}-`));
  const script = agentScript(root), prompts = path.join(root, "prompt");
  process.env.PROMPT_FILE = prompts;
  const directory = path.join(root, "state"); fs.mkdirSync(directory, { recursive:true });
  const agents = createAgents({ env:{ PATH:"" }, extra:{ fake:{
    name:"Fake", mono:"Fa", color:"#2563eb", role:"Build",
    resolve:() => ({ command:process.execPath, prefixArgs:[script] }),
    command:(launch, { workdir }) => ({ command:launch.command, args:launch.prefixArgs, cwd:workdir, stdin:true }),
  } } });
  const service = new Service({ directory, agents, autoWatch:false });
  service.presets = createAgentPresets({ file:path.join(directory, "agent-presets.json"), agents });
  const preset = service.presets.add({ name:"Fake", agent:"fake" });
  const project = service.store.create({ name, docsPath:path.join(root, "docs") });
  project.follow = false; service.store.save();
  const clock = { now:Date.now() };
  const told = [];
  service.notifyPerson = m => { told.push(m); return true; };
  service.drawEnv = () => ({ PENECHO_DRAW_URL:"http://127.0.0.1:9/api/draw", PENECHO_DRAW_PASS:"x" });
  service.schedules = Schedules.createSchedules({ directory, service, now:() => clock.now, firstLookMs:0, notify:service.notifyPerson, where:() => "Test Mac" });
  t.after(() => { service.schedules.close(); service.close(); delete process.env.PROMPT_FILE; fs.rmSync(root, { recursive:true, force:true, maxRetries:20, retryDelay:50 }); });
  const doc = slug => F.parseLine(service.readDoc(project, slug));
  const sent = () => fs.readdirSync(root).filter(f => f.startsWith("prompt.")).sort().map(f => JSON.parse(fs.readFileSync(path.join(root, f), "utf8")));
  return { root, directory, agents, service, project, preset, clock, told, doc, sent };
}

test("a schedule's runs are fresh Lines told about the runs before them, named by the first, and shown as runs", async t => {
  const ctx = setup(t, "run");
  const { service, project } = ctx;
  const s = service.schedules.create({ instructions:"Check X and HN for promotion chances", when:{ every:"weekdays", time:"08:30" }, project:project.id, preset:ctx.preset.id, browser:false });
  const first = await service.schedules.trigger(s.id);
  const one = await until(() => ctx.doc(first.slug).status === "done" && ctx.doc(first.slug), "first run");
  assert.equal(one.front.schedule, s.id);
  assert.equal(one.front["schedule run"], "1");
  assert.equal(one.front["schedule trigger"], "manual");
  const work = one.steps.find(st => st.kind === "work");
  assert.equal(F.splitFront(service.store.readText(project, F.detailPath(first.slug, work.id)).text).front["started by"], "schedule");
  const p1 = ctx.sent()[0];
  assert.match(p1.input, /nobody is watching/);
  assert.match(p1.input, /This is its first run/);
  assert.doesNotMatch(p1.input, /hand_over/, "the browser is off for this schedule");
  assert.match(p1.url, /\/api\/lines\/schedule-call\?project=.+&line=/);
  assert.equal(p1.pass, service.schedulePass(project.id, first.slug));
  // The first finished run names the schedule.
  await until(() => service.schedules.get(s.id).name, "named");
  assert.equal(service.schedules.get(s.id).name, one.title);
  await until(() => ctx.told.some(m => m.kind === "done"), "done notice");

  const second = await service.schedules.trigger(s.id);
  assert.notEqual(second.slug, first.slug, "each run is a new Line");
  const two = await until(() => ctx.doc(second.slug).status === "done" && ctx.doc(second.slug), "second run");
  assert.equal(two.front["schedule run"], "2");
  assert.equal(two.front["title by"], "schedule");
  assert.match(two.title, new RegExp(`^${one.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} · `));
  assert.equal(two.front["schedule linked"], first.slug);
  const p2 = ctx.sent()[1].input;
  assert.match(p2, /Recent runs/);
  assert.match(p2, new RegExp(`Run #1 · .* · Done · lines/${first.slug}\\.md`));
  assert.match(p2, /Summary: Drafted two replies\./);
  assert.match(p2, /Tasks: 1 Done, 0 Skipped, 1 Pending\./);

  // The Line's page and the sidebar know which schedule started it.
  const shown = service.stateOf(project).lines.find(l => l.slug === second.slug);
  assert.equal(shown.schedule.id, s.id);
  assert.equal(shown.schedule.run, 2);
  assert.equal(shown.schedule.label, "Weekdays 08:30");
  assert.equal(shown.schedule.off, false);
  assert.deepEqual(shown.schedule.prev, { project:project.id, slug:first.slug });
  assert.equal(shown.schedule.next, null);
  assert.equal(shown.schedule.linked, 1);
  const earlier = service.stateOf(project).lines.find(l => l.slug === first.slug);
  assert.deepEqual(earlier.schedule.next, { project:project.id, slug:second.slug });
  const compact = service.summaryOf(project).lines.find(l => l.id === second.slug);
  assert.equal(compact.schedule.id, s.id);
  const view = service.schedules.view(service.schedules.get(s.id));
  assert.deepEqual(view.runs.map(r => [r.n, r.status, r.trigger]), [[2, "done", "manual"], [1, "done", "manual"]]);

  // Turned off: its runs stay as ordinary Lines, marked as from a schedule that is off.
  service.schedules.remove(s.id);
  assert.equal(service.stateOf(project).lines.find(l => l.slug === second.slug).schedule.off, true);
});

test("the page's routes and an agent's schedule calls", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "schedules-http-"));
  const directory = path.join(root, "state"); fs.mkdirSync(directory);
  const agents = { available:() => [], desktop:() => null, terminal:() => "" };
  const api = createProjectLines({
    directory, agents, serviceOptions:{ autoWatch:false, schedules:false }, isThisComputer:() => true,
    authorizeRead:() => null, authorizeWrite:() => null,
    readJson:async req => { let body = ""; for await (const chunk of req) body += chunk; return JSON.parse(body || "{}"); },
    send:(res, status, data) => { res.writeHead(status, { "content-type":"application/json" }); res.end(JSON.stringify(data)); },
  });
  const { service } = api;
  const project = service.store.create({ name:"Promo", docsPath:path.join(root, "docs") });
  project.follow = false; service.store.save();
  service.writeDoc(project, "maker", F.initialLine({ title:"Set up promotion", status:"working", steps:[F.askStep({ words:"Run this every morning" }), F.workStep({ who:"codex" })] }));
  service.sync(project);
  const server = http.createServer((req, res) => api.handle(req, res, new URL(req.url, "http://localhost")));
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  t.after(async () => { api.close(); await new Promise(r => server.close(r)); fs.rmSync(root, { recursive:true, force:true, maxRetries:20, retryDelay:50 }); });
  const base = `http://127.0.0.1:${server.address().port}/api/lines`;
  const call = async (method, url, body) => { const r = await fetch(base + url, { method, body:body ? JSON.stringify(body) : undefined }); return { status:r.status, body:await r.json() }; };

  assert.deepEqual((await call("GET", "/schedules")).body, { schedules:[], canRun:true });
  const made = await call("POST", "/schedules", { instructions:"Weekly digest", when:{ every:"weekly", days:[1], time:"09:00" }, project:project.id });
  assert.equal(made.status, 200);
  assert.equal(made.body.schedule.label, "Mon 09:00");
  const id = made.body.schedule.id;
  assert.equal((await call("PATCH", `/schedules/${id}`, { paused:true, name:"Digest" })).body.schedule.paused, true);
  assert.equal((await call("POST", "/schedules", { instructions:"", when:{ every:"day", time:"09:00" } })).status, 400);
  assert.equal((await call("GET", "/projects")).body.schedules.count, 1);

  // "Schedule…" on a Line: it continues that Line, which says so.
  const kept = await call("POST", "/schedules", { instructions:"Run this every morning", when:{ every:"day", time:"07:00" }, project:project.id, mode:"continue", line:"maker" });
  assert.equal(F.parseLine(service.readDoc(project, "maker")).front.schedule, kept.body.schedule.id);

  // An agent's run: only with its own pass, and what it makes shows as a card in its Line.
  const pass = service.schedulePass(project.id, "maker");
  const agentCall = (body, token = pass, line = "maker") => fetch(`${base}/schedule-call?project=${encodeURIComponent(project.id)}&line=${line}`, { method:"POST", headers:{ "x-penecho-token":token }, body:JSON.stringify(body) }).then(async r => ({ status:r.status, body:await r.json() }));
  assert.equal((await agentCall({ do:"list" }, "wrong")).status, 403);
  assert.equal((await agentCall({ do:"list" }, pass, "other")).status, 403);
  const byAgent = await agentCall({ do:"create", instructions:"Check the training job", when:{ every:"interval", minutes:60 } });
  assert.equal(byAgent.status, 200);
  assert.equal(byAgent.body.schedule.when, "Every hour");
  assert.equal(byAgent.body.schedule.paused, false, "an agent's schedule starts at once");
  const agentId = byAgent.body.schedule.id;
  const line = service.stateOf(project).lines.find(l => l.slug === "maker");
  assert.equal(line.schedulesMade.length, 1);
  assert.equal(line.schedulesMade[0].id, agentId);
  assert.ok(line.schedulesMade[0].step, "the card sits after the Work that made it");
  const listed = (await call("GET", "/schedules")).body.schedules.find(s => s.id === agentId);
  assert.equal(listed.createdBy.slug, "maker");
  assert.equal(listed.createdBy.title, "Set up promotion");
  // An agent reads a schedule before changing it, then sends only what changes.
  const got = await agentCall({ do:"get", id:agentId });
  assert.equal(got.status, 200);
  assert.equal(got.body.schedule.instructions, "Check the training job");
  assert.deepEqual(got.body.schedule.whenRule, { every:"interval", minutes:60 });
  assert.equal(got.body.schedule.projectId, project.id);
  const changed = await agentCall({ do:"update", id:agentId, instructions:"Check the training job twice", when:{ every:"day", time:"10:15" } });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.schedule.when, "Every day 10:15");
  assert.equal(changed.body.schedule.instructions, "Check the training job twice");
  assert.equal((await agentCall({ do:"update", id:agentId })).status, 400, "an update names what to change");
  assert.equal((await agentCall({ do:"pause", id:agentId })).body.schedule.paused, true);
  assert.equal((await agentCall({ do:"list" })).body.schedules.length, 3);
  // A scheduled run cannot make more schedules.
  service.writeDoc(project, "a-run", F.setFront(F.initialLine({ title:"A run", status:"working", steps:[F.askStep({ words:"x" }), F.workStep({ who:"codex" })] }), { schedule:agentId }));
  const runStep = F.parseLine(service.readDoc(project, "a-run")).steps.find(st => F.AGENT_LIKE(st)).id;
  service.scheduledSteps.add(`${service.key(project, "a-run")}:${runStep}`);
  assert.equal((await agentCall({ do:"create", instructions:"More", when:{ every:"day", time:"09:00" } }, service.schedulePass(project.id, "a-run"), "a-run")).status, 403);

  assert.equal((await call("DELETE", `/schedules/${id}`)).status, 200);
  assert.equal((await call("DELETE", `/schedules/${id}`)).status, 404);
});

test("schedules.views() and summary() reuse cached parsed Lines, stay fresh on edits/deletes, and index madeIn", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "schedules-perf-"));
  const directory = path.join(root, "state"); fs.mkdirSync(directory, { recursive:true });
  const agents = { available:() => [], desktop:() => null, terminal:() => "" };
  const service = new Service({ directory, agents, autoWatch:false });
  const project = service.store.create({ name:"Perf", docsPath:path.join(root, "docs") });
  project.follow = false; service.store.save();
  const clock = { now:Date.now() };
  const schedules = Schedules.createSchedules({ directory, service, now:() => clock.now, firstLookMs:0 });
  t.after(() => { schedules.close(); service.close(); fs.rmSync(root, { recursive:true, force:true, maxRetries:20, retryDelay:50 }); });

  for (let i = 1; i <= 5; i++) {
    service.writeDoc(project, `run-${i}`, F.initialLine({ title:`Run ${i}`, status:i === 1 ? "waiting" : "done", steps:[F.askStep({ words:`Ask ${i}` })] }));
  }
  const s1 = schedules.create({ instructions:"Fresh runs", when:{ every:"day", time:"09:00" }, project:project.id, name:"Fresh" }, { createdBy:{ project:project.id, slug:"maker", step:"w1" } });
  s1.runs = [
    { project:project.id, slug:"run-1", n:4, at:clock.now - 1000, trigger:"scheduled" },
    { project:project.id, slug:"run-2", n:3, at:clock.now - 2000, trigger:"scheduled" },
    { project:project.id, slug:"run-3", n:2, at:clock.now - 3000, trigger:"scheduled" },
    { project:project.id, slug:"missing-run", n:1, at:clock.now - 4000, trigger:"scheduled", title:"Old title" },
  ];
  // Continue-mode schedule pointing 5 run entries at the same Line.
  const s2 = schedules.create({ instructions:"Continue", when:{ every:"day", time:"10:00" }, project:project.id, name:"Keep", mode:"continue", line:"run-4" });
  s2.runs = Array.from({ length:5 }, (_, idx) => ({ project:project.id, slug:"run-4", n:5 - idx, at:clock.now - idx * 1000, trigger:"scheduled" }));

  // Clear cache so cold load starts clean, then count F.parseLine calls.
  service.store.cache.clear();
  let parses = 0;
  const origParse = F.parseLine;
  F.parseLine = function (...args) { parses++; return origParse.apply(this, args); };
  t.after(() => { F.parseLine = origParse; });

  const cold = schedules.views();
  assert.equal(parses, 4, "cold views() parses each unique existing run Line once (not twice, and deduplicates continue runs)");
  assert.deepEqual(cold[0].runs.map(r => [r.slug, r.title, r.status]), [
    ["run-1", "Run 1", "waiting"],
    ["run-2", "Run 2", "done"],
    ["run-3", "Run 3", "done"],
    ["missing-run", "Old title", "gone"],
  ]);
  assert.equal(cold[1].runs.length, 5);
  assert.ok(cold[1].runs.every(r => r.title === "Run 4" && r.status === "done"));

  // Warm poll: 0 parses.
  parses = 0;
  schedules.views();
  assert.equal(parses, 0, "warm views() reuses cached parsed docs");

  // summary() also reuses cached parsed docs and ignores missing runs without throwing.
  parses = 0;
  assert.deepEqual(schedules.summary(), { count:2, running:0, needs:1 });
  assert.equal(parses, 0, "summary() uses cached parsed docs via lineFront");

  // Editing a run Line invalidates its cache entry and shows up immediately.
  service.writeDoc(project, "run-1", F.initialLine({ title:"Run 1 Updated", status:"done", steps:[F.askStep({ words:"Ask 1" })] }));
  service.writeDoc(project, "run-4", F.initialLine({ title:"Run 4 Waiting", status:"waiting", steps:[F.askStep({ words:"Ask 4" })] }));
  clock.now += 5000; // expire summary()'s 4s memo
  parses = 0;
  const updated = schedules.views();
  assert.equal(parses, 2, "only the two edited Lines are re-parsed");
  assert.equal(updated[0].runs[0].title, "Run 1 Updated");
  assert.equal(updated[0].runs[0].status, "done");
  assert.equal(updated[1].runs[0].title, "Run 4 Waiting");
  assert.equal(updated[1].runs[0].status, "waiting");
  assert.deepEqual(schedules.summary(), { count:2, running:0, needs:1 });

  // Deleting a run Line marks it gone immediately and does not count it as waiting.
  service.store.deleteTopic(project, "run-4", { baseHash:service.store.readText(project, "lines/run-4.md").hash });
  clock.now += 5000;
  const afterDelete = schedules.views();
  assert.equal(afterDelete[1].runs[0].status, "gone");
  assert.deepEqual(schedules.summary(), { count:2, running:0, needs:0 });

  // External deletion on disk (unlinking a Line file) also shows up immediately as gone.
  fs.unlinkSync(path.join(project.docsPath, "lines", "run-2.md"));
  const afterUnlink = schedules.views();
  assert.equal(afterUnlink[0].runs.find(r => r.slug === "run-2").status, "gone");

  // madeIn() index tracks create, update, and remove.
  assert.equal(schedules.madeIn(project.id, "maker").length, 1);
  assert.equal(schedules.madeIn(project.id, "other").length, 0);
  schedules.update(s1.id, { name:"Renamed", paused:true });
  assert.equal(schedules.madeIn(project.id, "maker")[0].name, "Renamed");
  assert.equal(schedules.madeIn(project.id, "maker")[0].paused, true);
  schedules.remove(s1.id);
  assert.equal(schedules.madeIn(project.id, "maker").length, 0);
});

test("a schedule that continues one Line starts each run in a fresh session, and its browser switch reaches the browser pass", async t => {
  const ctx = setup(t, "keep");
  const { service, project } = ctx;
  const passes = [];
  service.browserEnv = args => { passes.push(args); return {}; };
  const s = service.schedules.create({ instructions:"Watch the training job", when:{ every:"hour" }, project:project.id, preset:ctx.preset.id, mode:"continue", browser:false });
  const first = await service.schedules.trigger(s.id);
  await until(() => ctx.doc(first.slug).status === "done", "first run");
  const second = await service.schedules.trigger(s.id);
  assert.equal(second.slug, first.slug, "the run is the same Line's next Work");
  const doc = await until(() => { const d = ctx.doc(first.slug); return d.status === "done" && d.steps.filter(st => st.kind === "work").length === 2 && d; }, "second run");
  const asks = doc.steps.filter(st => st.kind === "ask");
  assert.equal(asks.at(-1).taskMode, "new", "the next run does not resume the last run's conversation");
  assert.ok(passes.length >= 2 && passes.every(p => p.embedded === false && p.draft === true), "a run with the browser off asks for a pass without the embedded browser");
});

test("manual routines never auto-fire on tick, run on demand, expose manual flag, and appear in agent-help", async t => {
  const clock = { now:at(2026, 12, 4, 9, 0) };
  const service = fakeService();
  const { schedules } = timer(t, service, clock);
  const manual = schedules.create(
    { name:"Bug sweep", instructions:"Audit recent changes for bugs and fix verified issues with tests.", when:{ every:"manual" }, project:"p1" },
    { createdBy:{ project:"p1", slug:"maker", title:"Fix race", step:"w1" } },
  );
  const v = schedules.view(manual);
  assert.equal(v.label, "Manual");
  assert.equal(v.manual, true);
  assert.equal(v.next, 0);
  assert.equal(schedules.madeIn("p1", "maker")[0].manual, true);
  assert.equal(schedules.lineInfo(manual.id).manual, true);

  // Advancing days never triggers a manual routine automatically.
  clock.now = at(2026, 12, 10, 12, 0);
  assert.equal(schedules.due(clock.now).length, 0);
  await schedules.tick();
  assert.equal(service.started.length, 0);

  // Triggering manually starts a fresh Line with routine-oriented sibling note.
  const run = await schedules.trigger(manual.id);
  assert.deepEqual(run, { project:"p1", slug:"run-1" });
  assert.equal(service.started.length, 1);
  assert.equal(service.started[0].front["schedule trigger"], "manual");
  assert.match(service.started[0].note, /Routine run for "Bug sweep" \(Manual\)\./);

  // agent-help documents manual routines and the grill-if-needed creation process.
  const AgentHelp = require("../../modules/projects/agent-help.js");
  const help = AgentHelp.text({ embeddedBrowser:false });
  assert.match(help, /\{"every":"manual"\}/);
  assert.match(help, /grill|clarifying question/i);
  assert.match(help, /<!-- penecho: ask=/);
});
