"use strict";
require("../helpers/safety.js");
// Autopilot picks the agent, and that agent checks the workflow catalog (modules/workflows/autopilot.js): no model reads a
// new request first. The agent comes from the one model rule (model-rule.js, orchestrator.autoPreset) for the kind PenEcho takes the
// request to be: the models set for that kind in Settings → Models, in order; else the Agent index for that kind; else any ready one.
// A main Work that a limit or an error stops goes on with the next agent.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const F = require("../../modules/projects/format.js");
const Autopilot = require("../../modules/workflows/autopilot.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { createProjectLines } = require("../../modules/lines/http.js");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-autopilot-test-"));
after(() => fs.rmSync(temp, { recursive:true, force:true }));
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check, label, ms = 10000) {
  const start = Date.now();
  for (;;) { const value = await check(); if (value) return value; if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${label}`); await wait(25); }
}

// ---------- On a running PenEcho ----------

// A stand-in agent: as a reader (--answer) it prints what the test says for its model, as a Work it finishes, or stops on a limit or an error.
const agentScript = path.join(temp, "agent.js"), config = path.join(temp, "config.json"), runsLog = path.join(temp, "runs.jsonl");
fs.writeFileSync(agentScript, `
const fs = require("fs");
const args = process.argv.slice(2), say = o => console.log(JSON.stringify(o));
const model = args.includes("--model") ? args[args.indexOf("--model") + 1] : "", reader = args.includes("--answer");
let prompt = "";
process.stdin.on("data", d => prompt += d).on("end", () => {
  const cfg = JSON.parse(fs.readFileSync(${JSON.stringify(config)}, "utf8"));
  fs.appendFileSync(${JSON.stringify(runsLog)}, JSON.stringify({ reader, model, prompt, line:process.env.PENECHO_LINE || "", at:Date.now() }) + "\\n");
  if (reader) {
    const r = (cfg.readers || {})[model] || cfg.reader || {};
    if (r.hang) { setInterval(() => {}, 1000); return; }
    if (r.fail) { process.stderr.write("reader failed"); process.exit(1); }
    process.stdout.write(r.reply === undefined ? "{}" : r.reply); process.exit(0);
  }
  const w = (cfg.works || {})[model] || cfg.work || {};
  setTimeout(() => {
    if (w.limitNoReset) { process.stderr.write("You've hit your usage limit."); process.exit(1); }
    if (w.limit) { process.stderr.write("You've hit your usage limit. Try again at 11:59 PM."); process.exit(1); }
    if (w.error) { process.stderr.write("Fixture error: it broke"); process.exit(1); }
    const text = w.text || "Done. Review: P0=0 P1=0 P2=0 P3=0";
    say({ type:"system", subtype:"init", session_id:"s-" + Math.random().toString(36).slice(2) });
    if (w.workflowFile) {
      fs.readFileSync(w.workflowFile, "utf8");
      say({ type:"assistant", message:{ content:[{ type:"tool_use", id:"read-workflow", name:"Read", input:{ file_path:w.workflowFile } }] } });
    }
    if (w.ran) say({ type:"assistant", message:{ content:[{ type:"tool_use", id:"ran-command", name:"Bash", input:{ command:w.ran } }] } });
    say({ type:"assistant", message:{ content:[{ type:"text", text }] } }); say({ type:"result", subtype:"success", is_error:false, result:text }); process.exit(0);
  }, w.delay || 15);
});
`);
const plan = value => fs.writeFileSync(config, JSON.stringify(value));
const log = () => { try { return fs.readFileSync(runsLog, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse); } catch { return []; } };
const readers = () => log().filter(r => r.reader), works = () => log().filter(r => !r.reader);

let counter = 0;
function setup(t, { models = ["fast-1", "other-1", "third-1"] } = {}) {
  fs.rmSync(runsLog, { force:true });
  plan({});
  const one = id => ({ name:id, mono:"Fk", color:"#000", role:"Build", resolve:() => ({ command:process.execPath, prefixArgs:[agentScript] }),
    command:(launch, { model } = {}) => ({ command:launch.command, args:[...launch.prefixArgs, ...(model ? ["--model", model] : [])] }),
    answer:(launch, { model } = {}) => ({ command:launch.command, args:[...launch.prefixArgs, "--answer", ...(model ? ["--model", model] : [])] }) });
  const agents = createAgents({ env:{ PATH:"" }, extra:{ fake:one("Fake"), other:one("Other"), third:one("Third") } });
  const directory = path.join(temp, `state-${++counter}`);
  fs.mkdirSync(directory, { recursive:true });
  const lines = createProjectLines({ directory, agents, serviceOptions:{ autoWatch:false }, authorizeRead:() => null, authorizeWrite:() => null, isThisComputer:() => true,
    readJson:req => new Promise((resolve, reject) => { let s = ""; req.on("data", d => s += d).on("end", () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } }); }),
    send:(res, code, data) => { res.writeHead(code, { "content-type":"application/json" }); res.end(JSON.stringify(data)); } });
  const { service, orchestrator } = lines;
  const project = service.store.create({ name:"Demo", docsPath:path.join(temp, `docs-${counter}`) });
  project.defaultAgent = "fake";
  const fast = service.presets.add({ agent:"fake", name:"Fake fast", model:models[0] }), other = service.presets.add({ agent:"other", name:"Other careful", model:models[1] }), third = service.presets.add({ agent:"third", name:"Third", model:models[2] });
  t.after(() => lines.close());
  return { lines, service, orchestrator, project, fast, other, third };
}
const doc = (f, slug) => F.parseLine(f.service.readDoc(f.project, slug));
const detail = (f, slug, work) => F.splitFront(f.service.store.readText(f.project, F.detailPath(slug, work)).text).front;
const rest = (f, slug) => until(() => !f.service.heldWorks(f.project, slug).length && !f.service.startingWorks.size && !["working", "not-started"].includes(doc(f, slug).status) && doc(f, slug), "the Line to come to rest");
const start = (f, goal, preset = "auto") => f.orchestrator.start(f.project, { goal, preset, requestId:require("node:crypto").randomUUID() });

test("a new request on Autopilot calls no reader: the agent-first pick gets the workflow catalog, and the workflow it names makes its Work Step 1", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ coding:[f.other.id], review:[f.third.id] } });
  const workflowFile = path.join(f.project.docsPath, ".penecho", "workflows", "small-bug-fix.md");
  plan({ works:{ "other-1":{ workflowFile, text:"<!-- penecho: workflow=\"small-bug-fix\" -->\nFixed the empty-form crash." } } });
  const made = await start(f, "Fix the crash when the login form is empty and the submit button is pressed twice in a row");
  const finished = await rest(f, made.line);
  assert.equal(readers().length, 0, "no model reads the request first");
  const first = works()[0];
  assert.equal(first.model, "other-1", "the request is Build work, and the model set for Build runs the Work");
  assert.match(first.prompt, /PenEcho Workflows: start reply with/, "the chosen agent is sent the workflow catalog");
  assert.doesNotMatch(first.prompt, /PenEcho chose the workflow/, "PenEcho does not choose the workflow for it");
  assert.match(finished.front.workflow, /^small-bug-fix@/, "the workflow the agent opened runs");
  assert.equal(finished.front["workflow state"], "done");
  assert.equal(works()[1].model, "third-1", "Step 2 chose its model as it always did, from its role");
  const work1 = finished.steps.find(F.AGENT_LIKE);
  const front = detail(f, made.line, work1.id);
  assert.equal(front.autopilot, "agent");
  assert.equal(front["autopilot model"], f.other.id);
  assert.equal(front["autopilot reader"], undefined);
  assert.equal(finished.front["auto agent"], f.other.id, "the Line says which agent it was started on");
  assert.match(finished.front["auto why"], /it checks the workflows/);
  assert.match(finished.front["auto why"], /set for Build in Settings → Models/);
});

// Finished Works with a measured time for each saved agent (minutes), so finish times can rank the pooled roles.
function seedTimes(f, entries) {
  const now = Date.now(), linesDir = path.join(f.project.docsPath, "lines"), records = [];
  fs.mkdirSync(linesDir, { recursive:true });
  entries.forEach((e, i) => {
    const slug = `timed-${i + 1}`, workDir = path.join(f.project.docsPath, "works", slug);
    const startMs = now - (i + 2) * 3600000 + 1300, endMs = startMs + Math.round(e.minutes * 60000);
    const secs = Math.round(e.minutes * 60), took = `${Math.floor(secs / 60)} min ${secs % 60} sec`;
    fs.mkdirSync(workDir, { recursive:true });
    fs.writeFileSync(path.join(linesDir, `${slug}.md`), ["---", `id: PE-${500 + i}`, "status: done", "created: 2026-12-10 10:00", "---", "",
      `# Timed task ${i + 1}`, "", "## Ask · 2026-12-10 10:00", "Do it.", "", `## [x] Work 1 · @${e.p.agent} · ${took}`, "Done.", ""].join("\n"));
    fs.writeFileSync(path.join(workDir, "work-1.md"), ["---", `line: ${slug}`, `who: "@${e.p.agent}"`, `saved agent id: ${e.p.id}`, `saved agent: ${e.p.name}`,
      `model: ${e.p.model}`, `selected model: ${e.p.model}`, `started at: ${new Date(startMs).toISOString()}`, `ended at: ${new Date(endMs).toISOString()}`,
      `took: ${took}`, "---", "", "Done.", ""].join("\n"));
    records.push({ id:`timed-${i + 1}`, project:f.project.id, line:slug, work:"work-1", kind:e.kind || "build", scope:"standard", agent:e.p.agent,
      workflowRole:e.workflowRole, preset:e.p.id, presetName:e.p.name, model:e.p.model, selectedModel:e.p.model, effort:"", score:4.5, at:new Date(startMs).toISOString() });
  });
  const dir = path.join(f.service.directory, "orchestrator");
  fs.mkdirSync(dir, { recursive:true });
  fs.writeFileSync(path.join(dir, "records.json"), JSON.stringify({ records }, null, 2));
  f.orchestrator.reload();
  f.service.states.delete(f.project.id);
}

// Rewritten for the one model rule (PE model-rule Part 2): these replace the Planning/Coding/Research pool ranked by finish time and
// the "most used of the last ten requests, then the default agent" fallbacks.
test("a new request takes the models set for its kind in Settings → Models; other kinds' models do not count; out of usage or Auto-assign off is passed over", t => {
  const f = setup(t);
  const pick = (category, opts = {}) => Autopilot.pickAgent(f.service, f.project, { text:"", category, ...opts });
  f.service.workflows.setRoles({ roles:{ research:[f.third.id], coding:[f.other.id] } });
  assert.deepEqual([pick("build").id, pick("build").source], [f.other.id, "role"]);
  assert.match(pick("build").why, /set for Build in Settings → Models/);
  assert.deepEqual([pick("research").id, pick("research").source], [f.third.id, "role"]);
  assert.match(pick("research").why, /set for Research in Settings → Models/);
  assert.equal(pick("plan").source, "index", "nothing set for Plan: the Agent index, never another kind's models");
  f.service.workflows.setRoles({ roles:{ planning:[f.third.id, f.fast.id] } });
  assert.equal(pick("plan").id, f.third.id, "the first set");
  const real = f.service.agentQuotas;
  f.service.agentQuotas = { ...(real || {}), quotaBlockForPreset:p => (p.id === f.third.id ? { blocked:true, kind:"limit", resetsAt:Date.now() + 3600000 } : null) };
  assert.deepEqual([pick("plan").id, pick("plan").source], [f.fast.id, "role"], "out of usage: the next one set");
  f.service.workflows.setRoles({ roles:{ planning:[f.third.id], coding:[f.other.id] } });
  assert.equal(pick("plan").source, "index", "none set for the kind is ready: the Agent index");
  assert.notEqual(pick("plan").id, f.third.id);
  f.service.agentQuotas = real;
  f.service.presets.update(f.fast.id, { allowDelegation:false });
  f.service.workflows.setRoles({ roles:{ planning:[f.fast.id] } });
  assert.notEqual(pick("plan").id, f.fast.id, "Auto-assign off is never an automatic pick, even when set for the kind");
  f.service.workflows.setRoles({ roles:{ planning:[f.third.id, f.other.id] } });
  assert.equal(pick("plan", { exclude:[f.third.id] }).id, f.other.id, "a model tried for this job is skipped for the next one set");
});

test("the person's order is kept: a faster measured model later in the list does not jump ahead", t => {
  const f = setup(t);
  seedTimes(f, [{ p:f.other, minutes:121 / 60 }, { p:f.other, minutes:121 / 60 }, { p:f.third, minutes:122 / 60 }, { p:f.third, minutes:122 / 60 }]);
  const snap = f.service.workflows.setRoles({ roles:{ coding:[f.third.id, f.other.id] } });
  assert.equal(snap.roleTimes.coding[f.third.id], 2, "times are still measured for display");
  assert.equal(snap.roleTimes.coding[f.other.id], 2);
  assert.equal(Autopilot.pickAgent(f.service, f.project, { category:"build" }).id, f.third.id, "Third is first in the list, though 1 second slower");
});

test("with nothing set for the kind: the Agent index answers, not the most used agent or the default agent", async t => {
  const f = setup(t);
  const pick = () => Autopilot.pickAgent(f.service, f.project, { category:"build" });
  const first = pick();
  assert.equal(first.source, "index");
  assert.match(first.why, /Agent index · Build: within 5 points of the best/);
  f.service.presets.setDefault(f.third.id);
  let n = 0;
  const use = async preset => { f.orchestrator.recordChoice(f.project, "history", `work-${++n}`, { kind:"build", scope:"standard", preset }); await wait(3); };
  const another = [f.fast, f.other, f.third].find(p => p.id !== first.id && p.id !== f.third.id);
  for (let i = 0; i < 6; i++) await use(another);
  assert.equal(pick().source, "index", "the last ten requests and the default agent no longer pick");
  f.service.workflows.setRoles({ roles:{ coding:[another.id] } });
  assert.deepEqual([pick().id, pick().source], [another.id, "role"], "a model set for the kind wins");
});
for (const deferred of [false, true]) test(`a model picked for Autopilot reads and runs Step 1 itself${deferred ? " when a saved Ask is started" : ""}`, async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ coding:[f.other.id], review:[f.third.id] } });
  const workflowFile = path.join(f.project.docsPath, ".penecho", "workflows", "small-bug-fix.md");
  plan({ works:{ "fast-1":{ workflowFile, text:"<!-- penecho: workflow=\"small-bug-fix\" -->\nFixed the empty-form crash." } } });
  const made = await f.orchestrator.start(f.project, { goal:"Fix the empty-form crash", preset:f.fast.id }, { deferred });
  if (deferred) {
    assert.deepEqual(log(), [], "Add for later does not run a model");
    await f.service.sendUnsent(f.project, made.line, { step:"ask-1" });
  }
  const finished = await rest(f, made.line);
  assert.equal(readers().length, 0);
  assert.deepEqual(works().map(work => work.model), ["fast-1", "third-1"]);
  assert.equal(finished.asks[0].manualStep1, true);
  assert.equal(finished.asks[0].text, "Fix the empty-form crash");
  assert.match(works()[0].prompt, /start reply with <!-- penecho: workflow="<id>" --> .*, then follow Docs folder.s \.penecho\/workflows\/<id>\.md/);
  assert.equal(works()[0].prompt.includes("Give that Step 1 to it"), false);
  assert.match(works()[0].prompt, /Carry out the chosen workflow's Step 1 in this Work/);
  assert.equal(detail(f, made.line, finished.steps.find(F.AGENT_LIKE).id)["workflow step"], "fix");
  assert.equal(finished.front["workflow state"], "done");
  assert.equal(finished.front.orchestrator, "yes");
});

test("a later Autopilot draft keeps a manual pick through Step 1 only", async t => {
  const f = setup(t);
  const made = await start(f, "Say hello", f.other.id);
  await rest(f, made.line);
  f.service.workflows.setRoles({ roles:{ coding:[f.other.id], review:[f.third.id] } });
  const workflowFile = path.join(f.project.docsPath, ".penecho", "workflows", "small-bug-fix.md");
  plan({ works:{ "fast-1":{ workflowFile, text:'<!-- penecho: workflow="small-bug-fix" -->\nFixed.' } } });
  const saved = await f.service.saveUnsent(f.project, { topic:made.line, text:"Fix the empty-form crash" });
  await f.service.runUnsent(f.project, made.line, { step:saved.step, preset:f.fast.id, manualStep1:true });
  const finished = await rest(f, made.line);
  assert.deepEqual(works().slice(-2).map(w => w.model), ["fast-1", "third-1"]);
  assert.match(works().at(-2).prompt, /Carry out the chosen workflow's Step 1 in this Work/);
  assert.doesNotMatch(works().at(-2).prompt, /Give that Step 1 to it/);
  const [first, review] = finished.steps.filter(F.AGENT_LIKE).slice(-2);
  assert.equal(detail(f, made.line, first.id)["agent selection"], "manual");
  assert.equal(detail(f, made.line, review.id)["agent selection"], "role");
  const view = f.service.stateOf(f.project).lines.find(l => l.slug === made.line);
  assert.equal(view.draftStarterId, first.id);
});

test("a saved Autopilot Ask uses the model choice made when it is sent", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ research:[f.other.id] } });
  const savedManual = await f.orchestrator.start(f.project, { goal:"Investigate the empty-form crash", preset:f.fast.id }, { deferred:true });
  await f.service.sendUnsent(f.project, savedManual.line, { step:"ask-1", preset:"auto" });
  const auto = await rest(f, savedManual.line);
  assert.equal(readers().length, 0);
  assert.equal(works().at(-1).model, "other-1", "an investigation is Research work: the model set for Research");
  assert.equal(auto.asks[0].manualStep1, false);
  assert.equal(auto.asks[0].autoPick, true);

  const savedAuto = await f.orchestrator.start(f.project, { goal:"Investigate the login timeout", preset:"auto" }, { deferred:true });
  await f.service.sendUnsent(f.project, savedAuto.line, { step:"ask-1", preset:f.fast.id });
  const manual = await rest(f, savedAuto.line);
  assert.equal(readers().length, 0, "nothing is read");
  assert.equal(works().at(-1).model, "fast-1");
  assert.equal(manual.asks[0].manualStep1, true);
  assert.equal(manual.asks[0].autoPick, false);
});

test("no workflow fits: the agent works directly, and the Work is rated under PenEcho's own guess of its kind and size", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ research:[f.third.id] } });
  const made = await start(f, "Investigate why the search index is slow, compare three caching approaches across our services, and write up which to use with measurements");
  const finished = await rest(f, made.line);
  assert.equal(readers().length, 0);
  assert.equal(works()[0].model, "third-1", "Research is the only role set");
  assert.match(works()[0].prompt, /PenEcho Workflows: start reply with/, "the agent checks the catalog itself");
  const work = finished.steps.find(F.AGENT_LIKE), front = detail(f, made.line, work.id);
  assert.equal(front.autopilot, "agent");
  assert.equal(finished.front.workflow, undefined);
  const record = f.orchestrator.records(f.project).find(r => r.line === made.line && r.work === work.id);
  assert.equal(record.kind, front["autopilot category"]);
  assert.equal(record.scope, front["autopilot difficulty"] === "hard" ? "heavy" : "standard");
});
test("every new Autopilot request asks PenEcho Auto for its own kind: no history rule answers instead", async t => {
  const f = setup(t);
  const asked = [], real = f.orchestrator.autoPreset;
  f.orchestrator.autoPreset = (project, opts) => { asked.push(opts); return real(project, opts); };
  const made = await start(f, "Design the settings page with a section for each group of options");
  await rest(f, made.line);
  const second = await start(f, "Write the release notes for the settings page and its new options");
  await rest(f, second.line);
  assert.deepEqual(asked.map(o => [o.kind, o.role]), [["design", "design"], ["write", "write"]], "the second request is not given the agent used before");
  assert.equal(readers().length, 0);
});
test("an explicit model skips the reading: nothing is read and the model runs", async t => {
  const f = setup(t);
  const made = await start(f, "Fix the crash when the login form is empty", f.third.id);
  await rest(f, made.line);
  assert.equal(readers().length, 0);
  assert.equal(works()[0].model, "third-1");
  assert.equal(detail(f, made.line, doc(f, made.line).steps.find(F.AGENT_LIKE).id).autopilot, undefined);
});

test("a follow-up in an Autopilot Line's box gets the agent-first pick again, and nothing is read", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ coding:[f.other.id] } });
  const made = await start(f, "Add a dark mode switch to the settings page");
  await rest(f, made.line);
  f.service.workflows.setRoles({ roles:{ coding:[f.third.id] } });
  const saved = await f.service.saveUnsent(f.project, { text:"Also fix the switch so it keeps its state after a reload", topic:made.line });
  await f.service.act(f.project, made.line, "run-unsent", { step:saved.step, preset:"auto" });
  await rest(f, made.line);
  assert.equal(readers().length, 0);
  assert.deepEqual(works().map(w => w.model), ["other-1", "third-1"], "the model set for Build at the time of each request");
});
test("a next-step request on an Autopilot Line can start its own workflow, and a Direct Line is not chosen for", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ coding:[f.other.id], review:[f.third.id] } });
  const made = await start(f, "Add a dark mode switch to the settings page");
  await rest(f, made.line);
  const workflowFile = path.join(f.project.docsPath, ".penecho", "workflows", "small-bug-fix.md");
  plan({ works:{ "other-1":{ workflowFile, text:"<!-- penecho: workflow=\"small-bug-fix\" -->\nFixed the label." } } });
  await f.service.act(f.project, made.line, "feedback", { text:"Fix the switch label on phones" });
  const finished = await rest(f, made.line);
  assert.equal(readers().length, 0);
  assert.match(works()[1].prompt, /Fix the switch label on phones/);
  assert.match(finished.front.workflow, /^small-bug-fix@/);
  assert.equal(finished.front["workflow state"], "done");
  const followUp = finished.steps.filter(F.AGENT_LIKE)[1];
  assert.equal(detail(f, made.line, followUp.id).autopilot, "agent");
  plan({});
  const direct = (await f.service.createTopic(f.project, { text:"Say hello to the team", agent:"fake" })).slug;
  await rest(f, direct);
  await f.service.act(f.project, direct, "feedback", { text:"And to the others" });
  await rest(f, direct);
  assert.equal(detail(f, direct, doc(f, direct).steps.filter(F.AGENT_LIKE).at(-1).id).autopilot, undefined);
});
test("words for a Work that asks something go to the agent that asked, and nothing is read", async t => {
  const f = setup(t);
  const made = await start(f, "Add a dark mode switch to the settings page");
  await rest(f, made.line);
  const asker = doc(f, made.line).steps.find(F.AGENT_LIKE);
  f.service.writeDoc(f.project, made.line, F.setAbove(F.setFront(f.service.readDoc(f.project, made.line), { status:"waiting", why:"Needs your answer" }), F.QUESTIONS, F.renderQuestions([{ id:"q1", text:"Which colour?", options:["Black", "Grey"], workId:asker.id }])));
  f.orchestrator.autoPreset = () => assert.fail("an answer is nobody else's to take");
  const saved = await f.service.saveUnsent(f.project, { text:"Black", topic:made.line });
  await f.service.act(f.project, made.line, "run-unsent", { step:saved.step, preset:"auto" });
  await rest(f, made.line);
  assert.equal(readers().length, 0);
  assert.equal(works().length, 2);
  assert.equal(doc(f, made.line).steps.filter(F.AGENT_LIKE).at(-1).who, asker.who);
});

test("a request sent while the Line waits for a model to come back is a new request, not an answer", async t => {
  const f = setup(t);
  const made = await start(f, "Add a dark mode switch to the settings page");
  await rest(f, made.line);
  f.service.writeDoc(f.project, made.line, F.setFront(f.service.readDoc(f.project, made.line), { status:"waiting", why:"Waiting for Fake fast, back about 3:00 PM", "autopilot retry":new Date(Date.now() + 3600000).toISOString() }));
  const saved = await f.service.saveUnsent(f.project, { text:"Do the about page instead", topic:made.line });
  await f.service.act(f.project, made.line, "run-unsent", { step:saved.step, preset:"auto" });
  await rest(f, made.line);
  assert.equal(readers().length, 0);
  assert.equal(works().length, 2, "the new request ran");
  assert.equal(doc(f, made.line).status, "done");
});

test("a follow-up with Run with on a model is not chosen for", async t => {
  const f = setup(t);
  const made = await start(f, "Add a dark mode switch to the settings page");
  await rest(f, made.line);
  const saved = await f.service.saveUnsent(f.project, { text:"Now the same for the about page", topic:made.line });
  await f.service.act(f.project, made.line, "run-unsent", { step:saved.step, preset:f.third.id });
  await rest(f, made.line);
  assert.equal(readers().length, 0);
  assert.equal(works().at(-1).model, "third-1");
});

test("an agent with Auto-assign off is never Autopilot's pick, even when set for Planning", async t => {
  const f = setup(t);
  f.service.presets.update(f.fast.id, { allowDelegation:false });
  f.service.workflows.setRoles({ roles:{ planning:[f.fast.id], coding:[f.other.id] } });
  const made = await start(f, "Fix the crash when the login form is empty and the submit button is pressed twice in a row");
  await rest(f, made.line);
  assert.equal(works()[0].model, "other-1");
  const eligible = await f.orchestrator.call(f.project, { do:"agents" });
  assert.deepEqual(eligible.agents.map(a => a.id).sort(), [f.other.id, f.third.id].sort(), "orchestrator assignments do not offer it");
});
test("an agent kept out of Auto-assign is kept out of Auto Reviewer", t => {
  const f = setup(t);
  f.service.presets.update(f.fast.id, { allowDelegation:false });
  f.service.presets.remove(f.third.id);
  const worked = { agent:"other", savedAgentId:f.other.id, picked:{ model:"other-1" } };
  assert.equal(f.orchestrator.reviews.pickReviewer(f.project, worked), null, "the Auto-assign-off preset is not an automatic reviewer");
});

test("a greeting is not read and gets no workflow catalog", async t => {
  const f = setup(t);
  const made = await start(f, "hello");
  await rest(f, made.line);
  assert.equal(readers().length, 0);
  assert.equal(works().length, 1);
  assert.doesNotMatch(works()[0].prompt, /PenEcho Workflows: start reply with/);
});

test("a regular Line with a model chosen by hand is not chosen for", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ coding:[f.other.id] } });
  const saved = await f.service.saveUnsent(f.project, { text:"Fix the crash when the login form is empty", topic:"new", orchestrate:false });
  assert.ok(saved.slug);
  // Sent from the Orchestrator button of a regular Line with its workflow picked by hand.
  await f.service.act(f.project, saved.slug, "run-unsent", { step:saved.step, preset:f.fast.id });
  await rest(f, saved.slug);
  assert.equal(readers().length, 0, "a regular Line with a model chosen is not read");
});

test("a Work that was chosen is not chosen again when it launches again, and its model is put back", async t => {
  const f = setup(t);
  const made = await start(f, "Fix the crash in the footer pagination");
  const finished = await rest(f, made.line);
  const step = finished.steps.find(F.AGENT_LIKE);
  const key = `${f.project.id}/${made.line}:${step.id}`;
  f.service.stepPresets.delete(key);
  const again = await Autopilot.choose(f.service, { project:f.project, slug:made.line, doc:finished, step:{ ...step, who:"fake" } });
  assert.equal(readers().length, 0, "nobody is asked");
  assert.equal(again.step.who, detail(f, made.line, step.id)["autopilot model"] && f.service.presets.get(detail(f, made.line, step.id)["autopilot model"]).agent);
  assert.equal(f.service.stepPresets.get(key), detail(f, made.line, step.id)["autopilot model"]);
});

// ---------- Never stop on one model ----------

const chain = slug => f => doc(f, slug).steps.filter(F.AGENT_LIKE);

test("a main Work that hits a usage limit goes on by itself with the next model", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ coding:[f.fast.id, f.other.id, f.third.id] } });
  plan({ works:{ "fast-1":{ limit:true } } });
  const made = await start(f, "Fix the crash in the footer pagination");
  const finished = await rest(f, made.line);
  assert.equal(finished.status, "done");
  assert.deepEqual(works().map(w => w.model), ["fast-1", "other-1"], "the next model that fits, not the one that stopped");
  const steps = finished.steps.filter(F.AGENT_LIKE);
  assert.equal(steps[0].off, "stopped");
  assert.notEqual(finished.front.why, "Stopped by you");
  const next = detail(f, made.line, steps.at(-1).id);
  assert.equal(next["ran with"], "Other careful");
  assert.match(next["instead of"], /Fake fast.*out of usage/);
  assert.match(works()[1].prompt, /was working on this and stopped \(its usage limit\)/);
});

test("an error does the same, and a step stops after three models", async t => {
  const f = setup(t);
  plan({ work:{ error:true } });
  const made = await start(f, "Fix the crash in the footer pagination");
  const finished = await rest(f, made.line);
  assert.equal(works().length, 3, "three models, never the same one twice");
  assert.equal(new Set(works().map(w => w.model)).size, 3);
  assert.equal(finished.status, "stopped");
  const steps = finished.steps.filter(F.AGENT_LIKE);
  assert.equal(steps.length, 3);
  assert.equal(detail(f, made.line, steps.at(-1).id)["autopilot tried"].split(", ").length, 2, "the third Work knows the two models before it");
});

test("an error on the first model is carried on by the next and the job finishes", async t => {
  const f = setup(t);
  plan({ works:{ "fast-1":{ error:true }, "other-1":{ error:true }, "third-1":{ text:"Fixed it." } } });
  f.service.workflows.setRules({ switchOnLimit:true });
  const made = await start(f, "Fix the crash in the footer pagination");
  const finished = await rest(f, made.line);
  assert.equal(finished.status, "done");
  assert.equal(works().at(-1).model, "third-1");
});

test("when every model left is out of usage the Work waits for the earliest to come back, then goes on", async t => {
  const f = setup(t);
  const back = Date.now() + 3600 * 1000;
  let blocked = new Set([f.other.id, f.third.id]);
  f.service.agentQuotas = { quotaBlockForPreset:p => blocked.has(p.id) ? { blocked:true, kind:"limit", resetsAt:back, reason:"limit" } : { blocked:false }, recordLimitHit:() => {}, snapshot:() => ({ providers:{} }) };
  f.service.workflows.setRoles({ roles:{ coding:[f.fast.id] } });
  plan({ works:{ "fast-1":{ limit:true } } });
  const made = await start(f, "Fix the crash in the footer pagination");
  const waiting = await until(() => doc(f, made.line).status === "waiting" && doc(f, made.line), "the Line to wait");
  assert.match(waiting.front.why, /Waiting for .*, back about/);
  assert.equal(Math.abs(Date.parse(waiting.front["autopilot retry"]) - back) < 2000, true, "it waits for the earliest reset");
  assert.equal(works().length, 1);
  blocked = new Set();
  await Autopilot.wake(f.service, f.project, made.line, { force:true });
  const finished = await rest(f, made.line);
  assert.equal(finished.status, "done");
  assert.equal(works().length, 2);
  assert.equal(finished.front["autopilot retry"], undefined);
});

test("the only model there is: at its usage limit it is waited for, after an error it stops", async t => {
  const f = setup(t, { models:["fast-1"] });
  const real = f.orchestrator.autoPreset;
  f.orchestrator.autoPreset = (project, opts) => { if ((opts.exclude || []).length) throw new Error("No saved agent is free."); return { ...real(project, opts), id:f.fast.id }; };
  plan({ works:{ "fast-1":{ limit:true } } });
  const made = await start(f, "Fix the crash in the footer pagination");
  const waiting = await until(() => doc(f, made.line).status === "waiting" && doc(f, made.line), "the Line to wait");
  assert.match(waiting.front.why, /^Waiting for Fake fast, back about/);
  plan({ works:{ "fast-1":{ error:true } } });
  const second = await start(f, "Fix the typo in the header");
  assert.equal((await rest(f, second.line)).status, "stopped");
});

test("the switch rule off means off, and a Direct Line keeps stopping as it did", async t => {
  const f = setup(t);
  plan({ work:{ limit:true } });
  f.service.workflows.setRules({ switchOnLimit:false });
  const off = await start(f, "Fix the typo in the footer", f.fast.id);
  assert.equal((await rest(f, off.line)).status, "stopped");
  assert.equal(works().length, 1);
  f.service.workflows.setRules({ switchOnLimit:true });
  fs.rmSync(runsLog, { force:true });
  const direct = await f.service.request(f.project, { text:"Fix the typo in the header", topic:"new", preset:f.fast.id });
  assert.equal((await rest(f, direct.slug)).status, "stopped", "a Direct Line is not Autopilot");
  assert.equal(works().length, 1);
});

test("a Work that cannot start on its model starts on the next one", () => {
  const picked = [];
  const presets = { a:{ id:"a", agent:"claude", name:"A" }, b:{ id:"b", agent:"codex", name:"B" } };
  const writes = [];
  const files = new Map();
  const stepDoc = { front:{ orchestrator:"yes" }, steps:[{ id:"work-1", kind:"work", who:"claude", index:1, done:false }, { kind:"ask", id:"ask-1", autoPick:true, text:"Fix it", done:true, index:0 }] };
  const service = {
    key:(p, s) => `${p.id}/${s}`, stepPresets:new Map([["demo/x:work-1", "a"]]), scheduledSteps:new Set(),
    workflows:{ getRules:() => ({ switchOnLimit:true }), getRoles:() => ({}) },
    presets:{ get:id => presets[id] || null, nameFor:p => p.name },
    agents:{ available:() => [{ id:"claude", available:true }, { id:"codex", available:true }] },
    orchestrator:{ autoPreset:(project, opts) => { picked.push(opts); return { id:"b", name:"B", why:"B is next" }; }, guessKind:() => "build", guessScope:() => "standard" },
    pinSettings() {}, store:{ exists:() => false, readText:() => ({ text:"" }), writeText:(p, rel, text) => files.set(rel, text) },
    readDoc:() => "", writeDoc:(p, s, text) => writes.push(text),
  };
  const F2 = require("../../modules/projects/format.js");
  const realParse = F2.parseLine, realUpdate = F2.updateSteps, realAsks = F2.asksFor;
  try {
    F2.parseLine = () => stepDoc; F2.updateSteps = md => md; F2.asksFor = () => [stepDoc.steps[1]];
    const moved = Autopilot.moveBeforeStart(service, { id:"demo" }, "x", stepDoc.steps[0], stepDoc, { reason:"not installed" });
    assert.equal(moved.step.who, "codex");
    assert.deepEqual(picked[0].exclude, ["a"], "the one that could not start is not tried again");
    assert.equal(service.stepPresets.get("demo/x:work-1"), "b");
    // Three models at most for one Work.
    service.autopilotStarts.set("demo/x:work-1", ["a", "b", "c"]);
    assert.equal(Autopilot.moveBeforeStart(service, { id:"demo" }, "x", stepDoc.steps[0], stepDoc, { reason:"again" }), null);
    // Not on a Direct Line.
    const direct = { ...stepDoc, front:{} };
    assert.equal(Autopilot.moveBeforeStart(service, { id:"demo" }, "y", direct.steps[0], direct, { reason:"x" }), null);
  } finally { F2.parseLine = realParse; F2.updateSteps = realUpdate; F2.asksFor = realAsks; }
});

// ---------- P1 regressions (Findings 1, 2, 3, 6) ----------

test("P1-1: ownership lost before or while the choice is saved writes no Work or Line state", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ coding:[f.other.id], review:[f.third.id] } });
  const lineMd = `---\nid: PE-9001\nstatus: working\nwho: "@fake"\norchestrator: yes\n---\n\n# Stale race\n\n## Ask · 2026-12-10 06:00\n\nFix the login bug\n\n${F.AUTO_ASK}\n\n## [ ] Work 1 · @fake\n`;

  // 1a. Ownership already lost: nothing is chosen or written.
  f.service.writeDoc(f.project, "stale-race", lineMd);
  const initialDoc = doc(f, "stale-race");
  const step = initialDoc.steps.find(F.AGENT_LIKE);
  const key = `${f.project.id}/stale-race:${step.id}`;
  const result = await Autopilot.choose(f.service, { project:f.project, slug:"stale-race", doc:initialDoc, step, isAlive:() => false });
  assert.deepEqual(result, { aborted:true });
  assert.equal(f.service.stepPresets.has(key), false);
  assert.equal(f.service.store.exists(f.project, F.detailPath("stale-race", step.id)), false);
  assert.equal(doc(f, "stale-race").front["auto agent"], undefined);

  // 1b. Ownership lost right after the stepPresets write (mid-persist): remaining state writes abort.
  f.service.writeDoc(f.project, "stale-mid", lineMd);
  const midDoc = doc(f, "stale-mid");
  const midStep = midDoc.steps.find(F.AGENT_LIKE);
  let midOwned = true;
  const origPin = f.service.pinSettings.bind(f.service);
  f.service.pinSettings = (...args) => { midOwned = false; return origPin(...args); };
  const midRes = await Autopilot.choose(f.service, { project:f.project, slug:"stale-mid", doc:midDoc, step:midStep, isAlive:() => midOwned });
  assert.deepEqual(midRes, { aborted:true });
  assert.equal(f.service.store.exists(f.project, F.detailPath("stale-mid", midStep.id)), false, "patchDetail must not run once ownership is lost");
  assert.equal(doc(f, "stale-mid").front["auto agent"], undefined, "Line auto agent frontmatter must not be written");
  f.service.pinSettings = origPin;
});
test("P1-2: stopWork and stopOneWork cancel quota-waiting Works, clear timers/retry, and prevent wake from inserting a Work", async t => {
  const f = setup(t);
  const back = Date.now() + 3600 * 1000;
  let blocked = new Set([f.other.id, f.third.id]);
  f.service.agentQuotas = {
    quotaBlockForPreset:p => blocked.has(p.id) ? { blocked:true, kind:"limit", resetsAt:back, reason:"limit" } : { blocked:false },
    recordLimitHit:() => {},
    snapshot:() => ({ providers:{} }),
  };
  f.service.workflows.setRoles({ roles:{ coding:[f.fast.id] } });
  plan({ works:{ "fast-1":{ limit:true } } });

  // Case A: Line-level stopWork() cancels quota wait cleanly.
  const first = await start(f, "Fix the typo in the footer");
  await until(() => doc(f, first.line).status === "waiting" && doc(f, first.line).front["autopilot retry"], "Line A to wait for quota");
  const keyA = f.service.key(f.project, first.line);
  assert.ok(f.service.autopilotTimers?.has(keyA), "timer scheduled for Line A");
  await f.service.stopWork(f.project, first.line);
  assert.equal(f.service.autopilotTimers?.has(keyA), false, "stopWork cleared autopilotTimers");
  const afterA = doc(f, first.line);
  assert.equal(afterA.status, "stopped");
  assert.equal(afterA.front["autopilot retry"], undefined, "stopWork cleared autopilot retry");
  blocked = new Set();
  assert.equal(await Autopilot.wake(f.service, f.project, first.line, { force:true }), false, "wake does not revive a stopped quota wait");
  assert.equal(doc(f, first.line).steps.filter(F.AGENT_LIKE).length, 1, "no replacement Work inserted after stopWork");

  // Case B: Work-level stopOneWork() cancels quota wait on the waiting Work cleanly.
  blocked = new Set([f.other.id, f.third.id]);
  const second = await start(f, "Fix the typo in the header");
  const waitingB = await until(() => doc(f, second.line).status === "waiting" && doc(f, second.line).front["autopilot retry"] && doc(f, second.line), "Line B to wait for quota");
  const keyB = f.service.key(f.project, second.line);
  const workB = waitingB.steps.findLast(F.AGENT_LIKE);
  assert.ok(f.service.autopilotTimers?.has(keyB), "timer scheduled for Line B");
  await f.service.stopOneWork(f.project, second.line, workB.id);
  assert.equal(f.service.autopilotTimers?.has(keyB), false, "stopOneWork cleared autopilotTimers");
  const afterB = doc(f, second.line);
  assert.equal(afterB.status, "stopped");
  assert.equal(afterB.front["autopilot retry"], undefined, "stopOneWork cleared autopilot retry");
  blocked = new Set();
  assert.equal(await Autopilot.wake(f.service, f.project, second.line, { force:true }), false, "wake does not revive a Work stopped via stopOneWork");
  assert.equal(doc(f, second.line).steps.filter(F.AGENT_LIKE).length, 1, "no replacement Work inserted after stopOneWork");
});

test("P1-3a: Step 1 waits instead of launching when every candidate model is quota-blocked, then runs on wake", async t => {
  const f = setup(t);
  const back = Date.now() + 3600 * 1000;
  let allBlocked = true;
  f.service.agentQuotas = {
    quotaBlockForPreset:() => allBlocked ? { blocked:true, kind:"limit", resetsAt:back, reason:"limit" } : { blocked:false },
    recordLimitHit:() => {},
    snapshot:() => ({ providers:{} }),
  };
  plan({ work:{ text:"Done after quota reset." } });

  const made = await start(f, "Fix the crash on startup");
  const waiting = await until(() => doc(f, made.line).status === "waiting" && doc(f, made.line), "Step 1 to wait for quota");
  assert.equal(works().length, 0, "Step 1 must NOT launch on a quota-blocked model");
  assert.match(waiting.front.why, /^Waiting for .*, back about/);
  assert.ok(waiting.front["autopilot retry"], "autopilot retry scheduled");
  assert.ok(f.service.autopilotTimers?.has(f.service.key(f.project, made.line)), "wake timer armed");

  const paused = f.service.stateOf(f.project).lines.find(l => l.slug === made.line);
  const blockedStep = paused.stations.find(s => s.id === "work-1");
  assert.equal(blockedStep.stopWhy, "limit", "a quota gate before launch is not a user stop");
  assert.equal(blockedStep.resetsAt, waiting.front["autopilot retry"]);

  // Once quota clears, wake launches the Work and it finishes cleanly.
  allBlocked = false;
  assert.equal(await Autopilot.wake(f.service, f.project, made.line, { force:true }), true);
  const finished = await rest(f, made.line);
  assert.equal(finished.status, "done");
  assert.equal(works().length, 1, "Step 1 ran once after quota cleared");
  assert.equal(finished.front["autopilot retry"], undefined);
});

test("P1-3b: moveBeforeStart carries replacement steps using their autopilot tried list and waits if remaining models are quota-blocked", () => {
  const picked = [];
  const presets = { a:{ id:"a", agent:"claude", name:"A" }, b:{ id:"b", agent:"missing", name:"B" }, c:{ id:"c", agent:"codex", name:"C" } };
  const files = new Map([[F.detailPath("x", "work-2"), "---\nautopilot tried: a\nautopilot category: build\n---\n"]]);
  const lineSteps = [
    { id:"ask-1", kind:"ask", autoPick:true, text:"Fix it", done:true, index:0 },
    { id:"work-1", kind:"work", who:"claude", done:true, off:"stopped", index:1 },
    { id:"work-2", kind:"work", who:"missing", replaces:"work-1", done:false, index:2 },
  ];
  let lineMd = "---\norchestrator: yes\nstatus: working\n---\n\n# Demo\n";
  const stepDoc = { front:{ orchestrator:"yes" }, steps:lineSteps };
  let autoPickResult = { id:"c", name:"C", why:"C is next" };
  const service = {
    key:(p, s) => `${p.id}/${s}`,
    stepPresets:new Map([["demo/x:work-2", "b"]]),
    scheduledSteps:new Set(),
    workflows:{ getRules:() => ({ switchOnLimit:true }), getRoles:() => ({}) },
    presets:{ get:id => presets[id] || null, nameFor:p => p.name },
    agents:{ available:() => [{ id:"claude", available:true }, { id:"codex", available:true }] },
    orchestrator:{ autoPreset:(_project, opts) => { picked.push(opts); return autoPickResult; }, guessKind:() => "build", guessScope:() => "standard" },
    pinSettings() {},
    sync() {},
    store:{
      exists:(_p, rel) => files.has(rel),
      readText:(_p, rel) => ({ text:files.get(rel) || "" }),
      writeText:(_p, rel, text) => files.set(rel, text),
    },
    readDoc:() => lineMd,
    writeDoc:(_p, _s, text) => { lineMd = text; },
  };
  const F2 = require("../../modules/projects/format.js");
  const realParse = F2.parseLine, realUpdate = F2.updateSteps, realAsks = F2.asksFor;
  try {
    F2.parseLine = () => stepDoc; F2.updateSteps = md => md; F2.asksFor = () => [lineSteps[0]];
    const moved = Autopilot.moveBeforeStart(service, { id:"demo" }, "x", lineSteps[2], stepDoc, { reason:"not installed" });
    assert.ok(moved && moved.step, "replacement step is carried to the next model instead of rejected");
    assert.equal(moved.step.who, "codex");
    assert.deepEqual(picked[0].exclude.sort(), ["a", "b"], "both the prior Work's tried model and the unstartable model are excluded");
    assert.equal(service.stepPresets.get("demo/x:work-2"), "c");
    // Respect the 3-model cap across the replacement chain (a + b + c already tried).
    assert.equal(Autopilot.moveBeforeStart(service, { id:"demo" }, "x", { ...lineSteps[2], who:"codex" }, stepDoc, { reason:"failed" }), null);

    // If the only remaining model is quota-blocked, moveBeforeStart enters wait instead of stranding.
    service.autopilotStarts.clear();
    service.stepPresets.set("demo/x:work-2", "b");
    files.set(F.detailPath("x", "work-2"), "---\nautopilot tried: a\n---\n");
    autoPickResult = { id:"c", name:"C", limited:true, retryAt:Date.now() + 600000, why:"limited" };
    const waiting = Autopilot.moveBeforeStart(service, { id:"demo" }, "x", lineSteps[2], stepDoc, { reason:"not installed" });
    assert.deepEqual(waiting, { waiting:true });
    assert.match(lineMd, /status: waiting/);
    assert.match(lineMd, /autopilot retry:/);
    Autopilot.clearTimer(service, { id:"demo" }, "x");
  } finally { F2.parseLine = realParse; F2.updateSteps = realUpdate; F2.asksFor = realAsks; }
});

test("P1-3c: when the only model hits a usage limit without resetsAt, a bounded recheck is scheduled", async t => {
  const f = setup(t, { models:["fast-1"] });
  const now = 1_800_000_000_000;
  f.service.now = () => now;
  const real = f.orchestrator.autoPreset;
  f.orchestrator.autoPreset = (project, opts) => {
    if ((opts.exclude || []).length) throw new Error("No other agent is left to try.");
    return { ...real(project, opts), id:f.fast.id };
  };
  plan({ works:{ "fast-1":{ limitNoReset:true } } });
  const made = await start(f, "Fix the crash in the footer pagination");
  const waiting = await until(() => doc(f, made.line).status === "waiting" && doc(f, made.line), "the Line to schedule a bounded recheck");
  assert.match(waiting.front.why, /^Waiting for Fake fast, checking again about/);
  const scheduledAt = Date.parse(waiting.front["autopilot retry"]);
  assert.equal(scheduledAt, now + Autopilot.UNKNOWN_RETRY_MS, "bounded recheck is scheduled for unknown reset time");
  assert.ok(f.service.autopilotTimers?.has(f.service.key(f.project, made.line)), "wake timer armed for bounded recheck");
  assert.equal(Autopilot.waitsForModel(waiting.front), true);
});

test("P1-6: computer-wide /api/lines/orchestrator/settings and /sync work with zero projects", async t => {
  const one = id => ({ name:id, mono:"Fk", color:"#000", role:"Build", resolve:() => ({ command:process.execPath, prefixArgs:[agentScript] }),
    command:(launch, { model } = {}) => ({ command:launch.command, args:[...launch.prefixArgs, ...(model ? ["--model", model] : [])] }),
    answer:(launch, { model } = {}) => ({ command:launch.command, args:[...launch.prefixArgs, "--answer", ...(model ? ["--model", model] : [])] }) });
  const agents = createAgents({ env:{ PATH:"" }, extra:{ fake:one("Fake") } });
  const directory = path.join(temp, `state-noproj-${++counter}`);
  fs.mkdirSync(directory, { recursive:true });
  const lines = createProjectLines({ directory, agents, serviceOptions:{ autoWatch:false }, authorizeRead:() => null, authorizeWrite:() => null, isThisComputer:() => true,
    readJson:req => new Promise((resolve, reject) => { let s = ""; req.on("data", d => s += d).on("end", () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } }); }),
    send:(res, code, data) => { res.statusCode = code; res.body = data; res.end?.(); } });
  t.after(() => lines.close());
  assert.equal(lines.service.store.projects.length, 0, "fresh install has no projects");
  const preset = lines.service.presets.add({ agent:"fake", name:"Fake reader", model:"fast-1" });
  const { Readable } = require("node:stream");
  const call = async (method, urlPath, body = null) => {
    const req = Readable.from(body ? [JSON.stringify(body)] : []);
    req.method = method; req.url = urlPath; req.headers = { host:"127.0.0.1:3888" };
    const res = { statusCode:0, body:null, headers:{}, setHeader(k, v) { this.headers[k] = v; }, writeHead(c) { this.statusCode = c; }, end() {} };
    const handled = await lines.handle(req, res, new URL(`http://127.0.0.1:3888${urlPath}`));
    assert.equal(handled, true, `${method} ${urlPath} must be handled`);
    return res;
  };
  const got = await call("GET", "/api/lines/orchestrator/settings");
  assert.equal(got.statusCode, 200);
  assert.equal(got.body.reviewer, "auto");
  assert.equal(got.body.reader, undefined, "Autopilot Default agent setting is removed");
  assert.equal(got.body.readers, undefined);

  // /api/lines/orchestrator/sync routes without a project id.
  lines.orchestrator.sync = async () => ({ sync:{ at:Date.now(), ratings:3, prices:0 }, addedPrices:0, missed:[], settings:lines.orchestrator.settings() });
  const synced = await call("POST", "/api/lines/orchestrator/sync", {});
  assert.equal(synced.statusCode, 200);
  assert.equal(synced.body.sync.ratings, 3);
});

test("Autopilot startup shows the chosen agent at once while it checks the workflow catalog", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ design:[f.third.id] } });
  plan({ works:{ "third-1":{ delay:1500 } } });
  const made = await start(f, "Redesign our homepage so the three product areas each get a section with its own call to action");
  await until(() => works().length === 1, "the chosen agent to start");
  assert.equal(readers().length, 0);
  const view = f.service.stateOf(f.project).lines.find(l => l.slug === made.line);
  assert.ok(view, "line present in state while choosing");
  assert.equal(view.agent, "third", "line agent shows the chosen agent");
  assert.equal(view.stations.find(s => s.id === "work-1")?.agent, "third");
  assert.deepEqual(view.workflowChoosing, { workId:"work-1" }, "choosing a workflow, by the agent itself");
  assert.equal(doc(f, made.line).front["auto agent"], f.third.id);
  await rest(f, made.line);
});
test("WorkflowRun.startChosen records the chosen agent's who in work-1.md instead of a stale disk placeholder", async t => {
  const WorkflowRun = require("../../modules/workflows/workflow-run.js");
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ coding:[f.other.id], review:[f.third.id] } });
  plan({});

  // End-to-end Autopilot run: reader is fake, Step 1 is other -> work-1.md must record who: "@other".
  const made = await start(f, "Fix the header alignment bug");
  const finished = await rest(f, made.line);
  const work1 = finished.steps.find(F.AGENT_LIKE);
  assert.equal(work1.who, "other");
  assert.equal(detail(f, made.line, work1.id).who, "@other", "work-1.md records the chosen Step 1 agent");

  // Direct WorkflowRun.startChosen call when disk Line still has a stale placeholder who on work-1.
  const stale = await f.service.createTopic(f.project, { text:"Fix another bug", agent:"fake", start:false });
  const staleDoc = doc(f, stale.slug);
  const staleStep = staleDoc.steps.find(F.AGENT_LIKE);
  assert.equal(staleStep.who, "fake", "disk step starts with stale placeholder");
  const wfRec = f.service.workflows.get("small-bug-fix");
  WorkflowRun.startChosen(f.service, f.project, stale.slug, { ...staleStep, who:"other" }, wfRec, f.other);
  assert.equal(detail(f, stale.slug, staleStep.id).who, "@other", "startChosen uses step.who instead of re-reading stale disk who");
});

test("Autopilot canvas sidebar request never searches for, chooses, or records a workflow", async t => {
  const { newBundle } = require("../../modules/projects/canvas-file.js");
  const f = setup(t);
  const canvasRel = "files/canvas-107/canvas.penecho.json";
  f.service.store.writeBytes(f.project, canvasRel, JSON.stringify(newBundle({ id:"lines-canvas-107", name:"Canvas 107" })));

  // Fast path: canvas sidebar requests bypass the cold LLM reader completely and never search for workflows.
  plan({ work:{ text:'<!-- penecho: workflow="coding" -->\nAdded London clock.' } });
  const saved = await f.service.saveUnsent(f.project, { text:"add clock for london", canvas:canvasRel });
  // Mark the line as an Autopilot host so Autopilot.choose runs.
  f.service.writeDoc(f.project, saved.slug, F.setFront(f.service.readDoc(f.project, saved.slug), { orchestrator:"yes" }));
  await f.service.sendUnsent(f.project, saved.slug, { step:saved.step, preset:"auto" });
  const finished = await rest(f, saved.slug);

  assert.equal(readers().length, 0, "canvas sidebar request uses deterministic fast path with 0 reader calls");
  assert.equal(works().length, 1, "only one Work ran with no workflow steps");
  assert.doesNotMatch(works()[0].prompt, /<!--\s*penecho:\s*workflow=/i);
  assert.equal(finished.front.workflow, undefined, "no workflow started on canvas autopilot line");

  const latestWork = finished.steps.filter(F.AGENT_LIKE).at(-1);
  const det = detail(f, saved.slug, latestWork.id);
  assert.equal(det["workflow marker"], undefined, "no workflow marker recorded for canvas request");
  assert.equal(det["workflow pick"], undefined, "no workflow pick recorded for canvas request");
  assert.equal(det["autopilot workflow"], undefined, "no autopilot workflow recorded for canvas request");

  const doneView = f.service.stateOf(f.project).lines.find(l => l.slug === saved.slug);
  assert.equal(doneView.workflow, undefined);
  assert.equal(doneView.workflowChoosing, undefined);
  assert.equal(doneView.workflowNone, undefined);
});

test("Autopilot retry on a quota-blocked canvas request ignores any previously saved workflow choice", async t => {
  const { newBundle } = require("../../modules/projects/canvas-file.js");
  const f = setup(t);
  const canvasRel = "files/canvas-retry/canvas.penecho.json";
  f.service.store.writeBytes(f.project, canvasRel, JSON.stringify(newBundle({ id:"lines-canvas-retry", name:"Retry Canvas" })));

  const slug = "canvas-retry-legacy-wf";
  const retryIso = new Date(Date.now() - 1000).toISOString();
  const lineMd = [
    "---",
    "id: PE-9901",
    "status: waiting",
    "why: Waiting for Fake fast, back about 10:00",
    `autopilot retry: ${retryIso}`,
    'who: "@fake"',
    "orchestrator: yes",
    "---",
    "",
    "# Retry Canvas",
    "",
    "## Ask · 2026-12-10 06:00",
    "",
    "Fix the button color on this canvas",
    "",
    F.canvasLine("Retry Canvas", `../${canvasRel}`),
    "",
    F.AUTO_ASK,
    "",
    "## [x] Work 1 · @fake · stopped",
    "",
    `[Details](../works/${slug}/work-1.md)`,
    "",
  ].join("\n");
  f.service.writeDoc(f.project, slug, lineMd);

  // Simulate a pre-change quota-blocked detail file that recorded a workflow choice before the canvas skip change.
  const initialDet = F.initialDetail({
    slug,
    title:"Retry Canvas",
    label:"Work 1",
    who:"fake",
    started:"2026-12-10 06:00",
    asks:F.asksFor(doc(f, slug).steps, doc(f, slug).steps.find(F.AGENT_LIKE)),
  });
  f.service.store.writeText(f.project, F.detailPath(slug, "work-1"), F.setFront(initialDet, {
    autopilot:"chosen",
    "autopilot category":"build",
    "autopilot difficulty":"common",
    "autopilot workflow":"small-bug-fix",
  }));

  plan({ work:{ text:'<!-- penecho: workflow="small-bug-fix" -->\nUpdated the button color on the canvas.' } });
  const woke = await Autopilot.wake(f.service, f.project, slug, { force:true });
  assert.equal(woke, true, "Autopilot.wake resumed the waiting canvas Line");
  const finished = await rest(f, slug);

  assert.equal(finished.status, "done");
  assert.equal(works().length, 1, "only the resumed canvas Work ran — Small bug fix Review never started");
  assert.doesNotMatch(works()[0].prompt, /<!--\s*penecho:\s*workflow=/i, "resumed canvas Work got no workflow prompt");
  assert.equal(finished.front.workflow, undefined, "saved autopilot workflow was ignored for the canvas request");
  assert.equal(finished.front["workflow state"], undefined);

  const resumedWork = finished.steps.filter(F.AGENT_LIKE).at(-1);
  assert.notEqual(resumedWork.id, "work-1");
  const resumedDet = detail(f, slug, resumedWork.id);
  assert.equal(resumedDet["autopilot workflow"], undefined, "carried canvas Work does not keep legacy autopilot workflow");
  assert.equal(resumedDet["workflow step"], undefined, "carried canvas Work is not tagged as a workflow step");
});

test("Autopilot canvas sidebar request with a manually selected workflow runs that workflow without searching for others", async t => {
  const { newBundle } = require("../../modules/projects/canvas-file.js");
  const f = setup(t);
  const canvasRel = "files/canvas-manual-ap/canvas.penecho.json";
  f.service.store.writeBytes(f.project, canvasRel, JSON.stringify(newBundle({ id:"lines-canvas-manual-ap", name:"Canvas Manual AP" })));

  plan({
    work:[
      { text:"Fixed the alignment on canvas." },
      { text:"Review: P0=0 P1=0 P2=0 P3=0\nLooks clean." },
    ],
  });
  const saved = await f.service.saveUnsent(f.project, { text:"Fix clock alignment on canvas", canvas:canvasRel, workflow:"small-bug-fix" });
  f.service.writeDoc(f.project, saved.slug, F.setFront(f.service.readDoc(f.project, saved.slug), { orchestrator:"yes" }));
  await f.service.sendUnsent(f.project, saved.slug, { step:saved.step, preset:"auto" });
  const finished = await rest(f, saved.slug);

  assert.equal(readers().length, 0, "explicit user workflow pick on canvas bypasses cold reader");
  assert.equal(works().length, 2, "Step 1 and Review both ran for the manually selected workflow");
  assert.match(works()[0].prompt, /The person chose the workflow "small-bug-fix"/i);
  assert.equal(finished.front.workflow, "small-bug-fix@1.0.0", "honors the user's manually picked workflow instead of reader's suggestion");
  assert.equal(finished.front["workflow state"], "done");
});

test("goal-loop is excluded from Autopilot.workflowChoices, prose triggers, and the agent's catalog, while /goal and manual pick launch it", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ planning:[f.fast.id], coding:[f.other.id], review:[f.third.id] } });

  // 1. Prose mentioning "goal loop" or "目标循环" does NOT trigger reader or select goal-loop.
  plan({ work:{ text:"Plain answer." } });
  const prose = await start(f, "What is a goal loop in feedback control?");
  const proseDoc = await rest(f, prose.line);
  assert.equal(readers().length, 0, "prose mentioning goal loop skips cold reader on narrow/short question");
  assert.equal(proseDoc.front.workflow, undefined, "prose mentioning goal loop never launches goal-loop");

  // On a longer request the agent gets the catalog, and goal-loop is not in it.
  plan({ work:{ text:"Implemented without goal-loop." } });
  const longGoal = await start(f, "Refactor our distributed cache invalidation architecture across three microservices when nodes rejoin after a network partition.");
  const longDoc = await rest(f, longGoal.line);
  assert.equal(readers().length, 0);
  assert.ok(!Autopilot.workflowChoices(f.service).some(r => r.id === "goal-loop"), "goal-loop is excluded from Autopilot.workflowChoices");
  assert.match(works().at(-1).prompt, /PenEcho Workflows: start reply with/);
  assert.doesNotMatch(works().at(-1).prompt, /goal-loop/, "goal-loop is not in the agent's catalog");
  assert.equal(longDoc.front.workflow, undefined, "goal-loop is never auto-selected");

  // 2. Typing /goal xxxxx passes through orchestrator.start, skips reader, strips /goal, syncs goal-loop.md, and runs Goal Loop!
  plan({
    works:{
      "fast-1":{ text:"## Acceptance Criteria\n- C1: Feature implemented and tested." },
      "other-1":{ text:"Implemented feature and tests." },
      "third-1":{ text:"- [PASS] C1 | Verified feature and tests pass\nChecks: pass=1 fail=0 unverified=0" },
    },
  });
  const readersBefore = readers().length;
  const made = await start(f, "/goal Ship the search filter with unit tests");
  const finished = await rest(f, made.line);
  assert.equal(readers().length, readersBefore, "/goal reads nothing");
  assert.equal(finished.asks[0].text, "Ship the search filter with unit tests", "/goal prefix is stripped from Ask text");
  assert.equal(finished.asks[0].workflowPick, "goal-loop");
  assert.equal(finished.front.workflows, "on");
  assert.match(finished.front.workflow, /^goal-loop@/);
  assert.equal(finished.front["workflow state"], "done");
  assert.ok(fs.existsSync(path.join(f.project.docsPath, ".penecho", "workflows", "goal-loop.md")), "manual goal-loop is synced when picked");
});

// Part 3 of the Round Table fix: a question about why or what a workflow did is answered on the fast path, not read and run.
test("diagnosticAsk: a why / what question that names a workflow is a question, a request to run one is not", () => {
  for (const text of [
    "tell me, this is a very small requirement, why turn to roundtable?",
    "why did it use the round table workflow?",
    "what does the large-feature workflow do?",
    "为什么会变成圆桌？",
  ]) assert.equal(Autopilot.diagnosticAsk(text), true, text);
  for (const text of [
    "Can we update our workflows to add a review step?",
    "please convene a round table: should we drop Windows?",
    "could you hold a roundtable on the pricing?",
    "why don't we hold a roundtable on pricing?",
    "圆桌讨论一下定价？",
    "ask five different models to reply their model ID and thinking effort",
  ]) assert.equal(Autopilot.diagnosticAsk(text), false, text);
});

test("a diagnostic question about Round Table skips the reader and runs no workflow, and asking for a round table routes directly without round-table workflow", async t => {
  const f = setup(t);
  plan({ work:{ text:"It was not chosen on purpose." } });
  const why = await start(f, "tell me, this is a very small requirement, why turn to roundtable?");
  const whyDoc = await rest(f, why.line);
  assert.equal(readers().length, 0, "a diagnostic question is not read");
  assert.equal(whyDoc.front.workflow, undefined, "no workflow is put on the Line");
  assert.equal(whyDoc.steps.filter(F.AGENT_LIKE).length, 1, "one Work");
  assert.equal(detail(f, why.line, "work-1")["autopilot workflow"], "none");

  plan({ work:{ text:"Coordinated opinions via normal orchestrator." } });
  const convene = await start(f, "please convene a round table: should we drop Windows support?");
  const conveneDoc = await rest(f, convene.line);
  assert.equal(conveneDoc.asks[0].workflowPick, "", "plain-language round table does NOT stamp workflowPick: round-table");
  assert.equal(conveneDoc.front.workflow, undefined, "no round-table workflow started");
  assert.equal(readers().length, 0, "no cold reader called");
});

test("diagnosticAsk: polite diagnostic questions about past execution return true, while hyphenated round-table and explicit execution requests return false", () => {
  for (const text of [
    "Can you explain why Round Table started?",
    "Could you please tell me why Round Table ran?",
    "Would you help me understand why it used round-table?",
    "为什么启动了圆桌？",
    "请解释一下为什么启动了圆桌？",
    "请问为什么运行了圆桌？",
    "帮我解释一下为什么启动了圆桌？",
    "帮忙看看为什么启动了圆桌？",
  ]) assert.equal(Autopilot.diagnosticAsk(text), true, text);

  for (const text of [
    "Please convene a round-table: should we ship?",
    "Please convene a round-table: why did it fail?",
    "Why did it fail? Please convene a round-table.",
    "Tell me why round-table started, and convene a round-table",
    "I want you to convene a round-table: why did it fail?",
    "I would like to start a round-table about why it failed",
    "请启动圆桌：为什么失败了？",
    "启动圆桌：为什么失败了？",
    "能不能召集圆桌讨论为什么失败了？",
  ]) assert.equal(Autopilot.diagnosticAsk(text), false, text);
});

test("past-execution diagnostic questions skip the reader with no workflow, and round-table execution asks launch normally without workflowPick", async t => {
  const f = setup(t);

  for (const text of [
    "Can you explain why Round Table started?",
    "为什么启动了圆桌？",
    "请解释一下为什么启动了圆桌？",
  ]) {
    const before = readers().length;
    plan({ work:{ text:"Explained why it ran." } });
    const asked = await start(f, text);
    const finished = await rest(f, asked.line);
    assert.equal(readers().length, before, `0 readers for diagnostic question: ${text}`);
    assert.equal(finished.front.workflow, undefined, `no workflow started for: ${text}`);
    assert.equal(finished.steps.filter(F.AGENT_LIKE).length, 1, `one Work for: ${text}`);
    assert.equal(detail(f, asked.line, "work-1")["autopilot workflow"], "none", `autopilot workflow is none for: ${text}`);
  }

  for (const text of [
    "Please convene a round-table: should we ship?",
    "Please convene a round-table: why did it fail?",
    "请启动圆桌：为什么失败了？",
  ]) {
    const before = readers().length;
    plan({ work:{ text:"Handled via normal orchestrator." } });
    const asked = await start(f, text);
    const finished = await rest(f, asked.line);
    assert.equal(finished.asks[0].workflowPick, "", `no round-table workflowPick stamped for: ${text}`);
    assert.equal(finished.asks[0].text, text, `whole request kept: ${text}`);
    assert.equal(finished.front.workflow, undefined, `no round-table workflow started for: ${text}`);
    assert.equal(readers().length, before, `0 readers for: ${text}`);
  }
});

const workText = (f, slug, work) => f.service.store.readText(f.project, F.detailPath(slug, work)).text;

test("Part 5 incident 1: an agent that opens large-feature.md to look at it runs no heavy workflow", async t => {
  const f = setup(t);
  const workflowFile = path.join(f.project.docsPath, ".penecho", "workflows", "large-feature.md");
  plan({ work:{ workflowFile, text:"| Model | Effort |\n|---|---|\n| fast-1 | high |" } });
  const made = await start(f, "ask five different models to reply their model ID and thinking effort");
  const finished = await rest(f, made.line);
  assert.equal(readers().length, 0);
  assert.match(works()[0].prompt, /PenEcho Workflows: start reply with/, "the agent is sent the workflow catalog");
  assert.ok(fs.existsSync(workflowFile), "the agent really opened the synced large-feature.md");
  assert.match(workText(f, made.line, "work-1"), /large-feature\.md/, "the Read of large-feature.md reached PenEcho");
  assert.equal(works().length, 1, "one Work: no heavy workflow started");
  assert.equal(finished.steps.filter(F.AGENT_LIKE).length, 1);
  assert.equal(finished.asks.length, 1);
  assert.equal(finished.front.workflow, undefined, "no workflow: on the Line");
  assert.equal(finished.front["workflow state"], undefined);
  assert.equal(detail(f, made.line, "work-1").autopilot, "agent");
});
test("Part 5 incident 2: why turn to roundtable? is answered directly, and a head -30 peek at large-feature.md starts nothing", async t => {
  const f = setup(t);
  const peek = `head -30 ${path.join(f.project.docsPath, ".penecho", "workflows", "large-feature.md")}`;
  plan({ work:{ ran:peek, text:"It was not chosen on purpose." } });
  const made = await start(f, "tell me, this is a very small requirement, why turn to roundtable?");
  const finished = await rest(f, made.line);
  assert.match(workText(f, made.line, "work-1"), /head -30/, "the head -30 call reached PenEcho");
  assert.equal(readers().length, 0, "the question is not read");
  assert.equal(works().length, 1);
  assert.equal(finished.steps.filter(F.AGENT_LIKE).length, 1, "one Work");
  assert.equal(finished.front.workflow, undefined, "no workflow: on the Line");
});

test("Part 5: the agent that checks the catalog may say none, and no workflow runs", async t => {
  const f = setup(t);
  plan({ work:{ text:'Nothing to build.\n<!-- penecho: workflow="none" -->' } });
  const made = await start(f, "Add a settings page where the person can choose which models review their work, with a saved default per project and an import from the old settings file.");
  const finished = await rest(f, made.line);
  assert.equal(readers().length, 0);
  assert.match(works()[0].prompt, /PenEcho Workflows: start reply with/);
  assert.equal(works().length, 1, "one Work");
  assert.equal(finished.steps.filter(F.AGENT_LIKE).length, 1);
  assert.equal(finished.front.workflow, undefined, "no workflow: on the Line");
  assert.equal(finished.front["workflow state"], undefined, "no workflow state on the Line");
});
test("Part 5: /goal stays locked when Step 1 says none, while /roundtable passes through without stamping workflowPick", async t => {
  const f = setup(t);
  plan({ work:{ text:'Criteria settled.\n<!-- penecho: workflow="none" -->' } });
  plan({ work:{ text:"Built it." } });
  plan({ work:{ text:"- [PASS] Done\nChecks: pass=1 fail=0 unverified=0" } });
  const made = await start(f, "/goal Ship Windows support");
  const doneGoal = await rest(f, made.line);
  assert.equal(readers().length, 0, "/goal is not read");
  assert.equal(doneGoal.asks[0].workflowPick, "goal-loop");
  assert.equal(doneGoal.asks[0].text, "Ship Windows support");
  assert.match(doneGoal.front.workflow, /^goal-loop@/, "the person's /goal pick is locked: none does not remove it");

  plan({ work:{ text:"Handled /roundtable directly." } });
  const rtMade = await start(f, "/roundtable Should PenEcho ship Windows first?");
  const rtDone = await rest(f, rtMade.line);
  assert.equal(rtDone.asks[0].workflowPick, "", "/roundtable does NOT stamp workflowPick");
  assert.equal(rtDone.asks[0].text, "/roundtable Should PenEcho ship Windows first?");
  assert.equal(rtDone.front.workflow, undefined);
});

test("plain-language 'summon a round table with 3 models...' does not stamp workflowPick and launches as normal orchestrator Task", async t => {
  const f = setup(t);
  plan({ work:{ text:"Opened Subtasks for 3 models and synthesized findings." } });
  const asked = "summon a round table with 3 models to review our sync architecture, find P0 bugs, and propose improvements";
  const made = await start(f, asked);
  const finished = await rest(f, made.line);
  assert.equal(finished.asks[0].workflowPick, "", "plain-language round table must NOT stamp workflowPick: round-table");
  assert.equal(finished.asks[0].text, asked, "the whole request stays the Ask");
  assert.equal(finished.front.workflow, undefined, "no round-table workflow launched");
  assert.equal(readers().length, 0);
  assert.equal(finished.status, "done");
});

test("historical completed round-table@2.0.0 Task with workflow panel/seat frontmatter parses and renders cleanly", t => {
  const f = setup(t);
  const WorkflowRun = require("../../modules/workflows/workflow-run.js");
  const slug = "historical-round-table";
  const md = [
    "---",
    "id: PE-HIST-RT",
    "status: done",
    "who: @fast",
    "created: 2026-12-10 10:00",
    "workflow: round-table@2.0.0",
    "workflow run: 1",
    "workflow state: done",
    "workflow panel: 1/discuss/1/2",
    "workflow seats: p1, p2",
    "---",
    "",
    "# Historical Round Table",
    "",
    "## Ask · 2026-12-10 10:00",
    "<!-- penecho-panel: run=\"1\" step=\"discuss\" loopRound=\"1\" round=\"1\" seat=\"s1\" attempt=\"1\" gen=\"1\" -->",
    "Should we adopt SQLite or Postgres?",
    "",
    "## [x] Work 1 · @fast · 1 min",
    "[Details](../works/historical-round-table/work-1.md)",
    "",
    "Final synthesis: adopt SQLite locally.",
    "",
  ].join("\n");
  f.service.writeDoc(f.project, slug, md);
  f.service.store.writeText(f.project, F.detailPath(slug, "work-1"), "---\nworkflow id: round-table\nworkflow run: 1\nworkflow step: synthesize\nworkflow seat: s1\n---\n\n## Result\n\n<!-- result -->\nFinal synthesis: adopt SQLite locally.\n<!-- /result -->\n");
  const parsed = F.parseLine(f.service.readDoc(f.project, slug));
  assert.equal(parsed.front.workflow, "round-table@2.0.0");
  assert.equal(parsed.front["workflow panel"], "1/discuss/1/2");
  assert.equal(parsed.asks[0].text, "Should we adopt SQLite or Postgres?", "legacy PANEL_MARK stripped from visible Ask text");
  const st = WorkflowRun.stateOf(parsed, { service:f.service, project:f.project, slug });
  assert.ok(st, "WorkflowRun.stateOf succeeds cleanly for historical round-table@2.0.0 Task");
  assert.equal(st.id, "round-table");
  assert.equal(st.state, "done");
  assert.equal(st.steps.length, 1);
  assert.equal(st.steps[0].id, "synthesize");
  assert.equal(st.steps[0].workId, "work-1");
});

test("Autopilot has no Default agent setting: Auto picks by the model rule for the request's kind and ignores the legacy reader", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ planning:[f.fast.id], coding:[f.other.id], review:[f.other.id] } });
  // Legacy settings.reader in settings.json or posted to setSettings is ignored.
  const saved = f.orchestrator.setSettings({ reader:f.third.id });
  assert.equal(saved.reader, undefined);
  const picked = Autopilot.pickAgent(f.service, f.project, { category:"build" });
  assert.deepEqual([picked.id, picked.source], [f.other.id, "role"], "the model set for Build, never the legacy reader");

  // A Build request: Build's model chooses the workflow and, being Step 1's model too, runs Step 1 itself. Planning's model is not asked.
  const workflowFile = path.join(f.project.docsPath, ".penecho", "workflows", "small-bug-fix.md");
  plan({ works:{ "other-1":{ workflowFile, text:'<!-- penecho: workflow="small-bug-fix" -->\nFixed the empty-form crash.' } } });
  const made = await start(f, "Fix the crash when the login form is empty and the submit button is pressed twice in a row");
  const finished = await rest(f, made.line);
  assert.equal(readers().length, 0, "Auto runs directly with no separate reader call");
  assert.equal(works()[0].model, "other-1", "the model set for Build checks the workflows");
  assert.equal(finished.front["auto agent"], f.other.id, "the Task was started on Build's model, not Plan's");
  assert.match(finished.front.workflow, /^small-bug-fix@/, "the workflow the chooser opened runs");
  assert.equal(finished.front["workflow state"], "done");
  assert.equal(finished.front["chosen agent"], "auto");
});
