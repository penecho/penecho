"use strict";
require("../helpers/safety.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { test, after } = require("node:test");
const F = require("../../modules/projects/format.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { createProjectLines } = require("../../modules/lines/http.js");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-agent-selection-test-"));
after(() => fs.rmSync(temp, { recursive:true, force:true }));
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check, label, ms = 12000) {
  const start = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${label}`);
    await wait(25);
  }
}

const agentScript = path.join(temp, "agent.js");
const config = path.join(temp, "config.json");
const runsLog = path.join(temp, "runs.jsonl");
fs.writeFileSync(agentScript, `
const fs = require("fs");
const args = process.argv.slice(2), say = o => console.log(JSON.stringify(o));
const model = args.includes("--model") ? args[args.indexOf("--model") + 1] : "";
let prompt = "";
process.stdin.on("data", d => prompt += d).on("end", () => {
  const cfg = JSON.parse(fs.readFileSync(${JSON.stringify(config)}, "utf8"));
  fs.appendFileSync(${JSON.stringify(runsLog)}, JSON.stringify({ model, prompt, line:process.env.PENECHO_LINE || "", at:Date.now() }) + "\\n");
  const w = (cfg.works || {})[model] || cfg.work || {};
  setTimeout(() => {
    if (w.limit) { process.stderr.write("You've hit your usage limit. Try again at 11:59 PM."); process.exit(1); }
    if (w.error) { process.stderr.write("Fixture error: it broke"); process.exit(1); }
    const text = w.text || "Done. Review: P0=0 P1=0 P2=0 P3=0";
    say({ type:"system", subtype:"init", session_id:"s-" + Math.random().toString(36).slice(2) });
    say({ type:"assistant", message:{ content:[{ type:"text", text }] } });
    say({ type:"result", subtype:"success", is_error:false, result:text });
    process.exit(0);
  }, w.delay || 15);
});
`);

const plan = value => fs.writeFileSync(config, JSON.stringify(value));
const works = () => {
  try { return fs.readFileSync(runsLog, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse); }
  catch { return []; }
};

let counter = 0;
function setup(t) {
  fs.rmSync(runsLog, { force:true });
  plan({});
  const one = id => ({
    name:id, mono:"Fk", color:"#000", role:"Build",
    resolve:() => ({ command:process.execPath, prefixArgs:[agentScript] }),
    command:(launch, { model } = {}) => ({ command:launch.command, args:[...launch.prefixArgs, ...(model ? ["--model", model] : [])] }),
  });
  const agents = createAgents({ env:{ PATH:"" }, extra:{ fake:one("Fake"), other:one("Other"), third:one("Third") } });
  const directory = path.join(temp, `state-${++counter}`);
  fs.mkdirSync(directory, { recursive:true });
  const lines = createProjectLines({
    directory, agents, serviceOptions:{ autoWatch:false },
    authorizeRead:() => null, authorizeWrite:() => null, isThisComputer:() => true,
    readJson:async () => ({}),
    send:(res, code, data) => { res.writeHead(code, { "content-type":"application/json" }); res.end(JSON.stringify(data)); },
  });
  const { service, orchestrator } = lines;
  const project = service.store.create({ name:"Demo", docsPath:path.join(temp, `docs-${counter}`) });
  project.defaultAgent = "fake";
  const fast = service.presets.add({ agent:"fake", name:"Fake fast", model:"fast-1" });
  const other = service.presets.add({ agent:"other", name:"Other coding", model:"other-1" });
  const third = service.presets.add({ agent:"third", name:"Third review", model:"third-1" });
  t.after(() => lines.close());
  return { lines, service, orchestrator, project, fast, other, third };
}

const doc = (f, slug) => F.parseLine(f.service.readDoc(f.project, slug));
const detail = (f, slug, work) => F.splitFront(f.service.store.readText(f.project, F.detailPath(slug, work)).text).front;
const rest = (f, slug) => until(
  () => !f.service.heldWorks(f.project, slug).length && !f.service.startingWorks.size && !["working", "not-started"].includes(doc(f, slug).status) && doc(f, slug),
  "the Line to come to rest",
);

test("Autopilot settings UI omits Default agent row and backend ignores legacy reader setting", t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ planning:[f.fast.id], coding:[f.other.id] } });
  // Simulate a legacy orchestrator/settings.json that still had a reader pinned to third.
  const settingsDir = path.join(f.service.directory, "orchestrator");
  fs.mkdirSync(settingsDir, { recursive:true });
  fs.writeFileSync(path.join(settingsDir, "settings.json"), JSON.stringify({ reader:f.third.id }, null, 2));

  const picked = f.orchestrator.autopilotAgent(f.project, { kind:"plan" });
  assert.equal(picked.source, "role", "ignores legacy reader and picks from the Models list for the request's kind");
  assert.equal(picked.id, f.fast.id, "the Plan list's first model, not the legacy reader preset");
  const build = f.orchestrator.autopilotAgent(f.project, { kind:"build" });
  assert.equal(build.source, "role");
  assert.equal(build.id, f.other.id, "a build request reads the Build list");

  const orchSource = require("../helpers/source.js").source("apps/web/lines/orchestrator.js");
  const settingsSource = require("../helpers/source.js").source("apps/web/lines/settings.js");
  assert.doesNotMatch(orchSource, /id="orchSetReader"|'orchSetReader'/, "Autopilot gear popover must not render Default agent selector");
  assert.doesNotMatch(settingsSource, /id="apSetReader"|'apSetReader'/, "Settings -> Autopilot must not render Default agent selector");
});

test("Auto mode picks the workflow chooser from the Models list for the request's kind, hands Step 1 to its role when that differs, and keeps next draft default as Auto", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ planning:[f.fast.id], research:[f.fast.id], coding:[f.other.id], review:[f.third.id] } });
  plan({
    works:{
      "fast-1":{ text:'<!-- penecho: workflow="coding" -->\nCoding task fits.' },
      "other-1":{ text:'<!-- penecho: workflow="coding" -->\nBuilt the feature with tests.' },
      "third-1":{ text:"Checked everything.\nReview: P0=0 P1=0 P2=0 P3=0" },
    },
  });

  // A build request: the Build list's model chooses the workflow, and as Step 1's role model too it keeps Step 1.
  const made = await f.orchestrator.start(f.project, {
    goal:"Implement a new export endpoint with validation and unit tests",
    preset:"auto",
    requestId:require("node:crypto").randomUUID(),
  });
  const finished = await rest(f, made.line);

  assert.equal(finished.front["chosen agent"], "auto", "Task records user's Auto choice");
  assert.deepEqual(works().map(w => w.model), ["other-1", "third-1"], "Build list chooses the workflow and keeps Step 1, then review role checks");
  assert.doesNotMatch(works()[0].prompt, /marker only, then stop:[^\n]*coding/, "no handover to itself");
  assert.equal(finished.front["workflow state"], "done");

  const view = f.service.stateOf(f.project).lines.find(l => l.slug === made.line);
  assert.deepEqual(view.draftChoice, { mode:"auto" }, "next draft defaults to user's last choice (Auto), not Step 1 (other-1)");

  // A research request: the Research list's model chooses, and Step 1 of the coding workflow goes to the Build list's model.
  const made2 = await f.orchestrator.start(f.project, {
    goal:"Research the options for a new export endpoint",
    preset:"auto",
    requestId:require("node:crypto").randomUUID(),
  });
  const finished2 = await rest(f, made2.line);
  assert.deepEqual(works().slice(2).map(w => w.model), ["fast-1", "other-1", "third-1"], "Research list chooses, hands Step 1 to coding role, then review role checks");
  assert.match(works()[2].prompt, /marker only, then stop:[^\n]*coding/, "Auto chooser gets deterministic Step 1 handover list");
  assert.equal(finished2.front["workflow state"], "done");
  assert.equal(finished2.front["chosen agent"], "auto");
});

test("User-chosen model runs chooser + Step 1, persists as next draft default, and updates when user switches model", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ planning:[f.fast.id], coding:[f.other.id], review:[f.third.id] } });
  plan({
    works:{
      "fast-1":{ text:'<!-- penecho: workflow="coding" -->\nBuilt by fast.' },
      "other-1":{ text:'<!-- penecho: workflow="coding" -->\nBuilt by other.' },
      "third-1":{ text:"Looks clean.\nReview: P0=0 P1=0 P2=0 P3=0" },
    },
  });

  const made = await f.orchestrator.start(f.project, {
    goal:"Implement a new export endpoint with validation and unit tests",
    preset:f.fast.id,
    requestId:require("node:crypto").randomUUID(),
  });
  let finished = await rest(f, made.line);

  assert.equal(finished.front["chosen agent"], f.fast.id);
  assert.deepEqual(works().map(w => w.model), ["fast-1", "third-1"], "chosen model keeps workflow choice + Step 1; Step 2 uses review role");
  let view = f.service.stateOf(f.project).lines.find(l => l.slug === made.line);
  assert.deepEqual(view.draftChoice, { mode:"preset", presetId:f.fast.id });

  // Add a follow-up draft and run it with its default (fast) -> still keeps chooser + Step 1!
  const d1 = await f.service.saveUnsent(f.project, { topic:made.line, text:"Add pagination support to the export endpoint and tests" });
  await f.service.runUnsent(f.project, made.line, { step:d1.step, preset:f.fast.id, manualStep1:true });
  finished = await rest(f, made.line);
  assert.deepEqual(works().slice(2).map(w => w.model), ["fast-1", "third-1"], "default follow-up draft keeps chosen model for chooser + Step 1");
  assert.equal(finished.front["chosen agent"], f.fast.id);

  // Add another draft and switch to Auto -> updates chosen agent to auto; the Build list's model chooses and keeps Step 1.
  plan({
    works:{
      "fast-1":{ text:'<!-- penecho: workflow="coding" -->\nCoding fits.' },
      "other-1":{ text:'<!-- penecho: workflow="coding" -->\nAdded CSV format and tests.' },
      "third-1":{ text:"Verified.\nReview: P0=0 P1=0 P2=0 P3=0" },
    },
  });
  const d2 = await f.service.saveUnsent(f.project, { topic:made.line, text:"Add CSV format option to the export endpoint with tests" });
  await f.service.runUnsent(f.project, made.line, { step:d2.step, preset:"auto" });
  finished = await rest(f, made.line);
  assert.equal(finished.front["chosen agent"], "auto", "switching a draft to Auto updates the Task's last user choice");
  assert.deepEqual(works().slice(4).map(w => w.model), ["other-1", "third-1"], "switched-to-Auto draft runs on the Build list's model, not the earlier chosen one");
  view = f.service.stateOf(f.project).lines.find(l => l.slug === made.line);
  assert.deepEqual(view.draftChoice, { mode:"auto" });
});

test("Missing or unavailable chosen model falls back to Auto (chooser from the request kind's Models list)", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ planning:[f.fast.id], coding:[f.other.id], review:[f.third.id] } });
  plan({
    works:{
      "fast-1":{ text:'<!-- penecho: workflow="coding" -->\nCoding fits.' },
      "other-1":{ text:'<!-- penecho: workflow="coding" -->\nBuilt feature.' },
      "third-1":{ text:"Checked.\nReview: P0=0 P1=0 P2=0 P3=0" },
    },
  });

  // 1. Non-existent preset ID at New Task creation falls back cleanly to Auto.
  const made = await f.orchestrator.start(f.project, {
    goal:"Implement a new export endpoint with validation and unit tests",
    preset:"deleted-preset-id",
    requestId:require("node:crypto").randomUUID(),
  });
  const finished = await rest(f, made.line);
  assert.equal(finished.front["chosen agent"], "auto");
  assert.deepEqual(works().map(w => w.model), ["other-1", "third-1"], "missing preset runs equivalent to Auto (Build list)");
});

test("Mid-run quota failover from a manually chosen model drops manualStep1 and hands Step 1 to coding role (Work 18 -> Work 19)", async t => {
  const f = setup(t);
  // fast-1 is picked by hand; the request is a design job, so third-1 (Design list) takes over as chooser; other-1 is in Coding.
  const slowThird = f.third;
  const codingOther = f.other;
  const manualFast = f.fast;
  f.service.workflows.setRoles({ roles:{ design:[slowThird.id], coding:[codingOther.id], review:[slowThird.id] } });
  plan({
    works:{
      "fast-1":{ limit:true },
      "third-1":{ text:'<!-- penecho: workflow="coding" -->\nCoding task fits.' },
      "other-1":{ text:"Implemented the redesign." },
    },
  });

  const made = await f.orchestrator.start(f.project, {
    goal:"Redesign the code map layout and add automated verification tests",
    preset:manualFast.id,
    requestId:require("node:crypto").randomUUID(),
  });
  const finished = await rest(f, made.line);

  // fast-1 hit limit -> third-1 carried over as Auto chooser -> handed Step 1 off to other-1 (coding role)!
  const ranModels = works().map(w => w.model);
  assert.equal(ranModels[0], "fast-1");
  assert.equal(ranModels[1], "third-1", "carried over to the Design list's model (the request's kind)");
  assert.equal(ranModels[2], "other-1", "Step 1 handed off to coding role instead of staying locked on third-1");
  assert.doesNotMatch(works()[1].prompt, /Carry out the chosen workflow's Step 1 in this Work/, "carried-over model must not inherit manualStep1 lock");
  assert.match(works()[1].prompt, /marker only, then stop:[^\n]*coding/, "carried-over model gets Step 1 handover instructions");
  const allWorks = finished.steps.filter(F.AGENT_LIKE);
  const step1Work = allWorks.find(w => detail(f, made.line, w.id)["workflow step"] === "build");
  assert.ok(step1Work, "build Step 1 recorded");
  assert.equal(step1Work.who, "other", "coding role executed Step 1");
  assert.notEqual(detail(f, made.line, step1Work.id)["agent selection"], "manual", "handed-over Step 1 must not be labeled manual");
});

test("Client runChoice follows draftChoice (Auto stays Auto, chosen model stays chosen with manualStep1, missing model falls back to Auto)", () => {
  const lineJs = require("../helpers/source.js").source("apps/web/lines/line.js");
  const presets = [
    { id:"p-fast", agent:"fake", name:"Fake fast", model:"fast-1", available:true, showInPicker:true, allowDelegation:true },
    { id:"p-code", agent:"other", name:"Other coding", model:"other-1", available:true, showInPicker:true, allowDelegation:true },
  ];
  const agents = [
    { id:"fake", name:"Fake", available:true, runs:true },
    { id:"other", name:"Other", available:true, runs:true },
  ];
  const ctx = vm.createContext({
    HOSTED:null, EMBED:null, ORCHSET:{ data:{ agents:2 }, missing:false },
    S:{ presets:{ presets }, runWith:{}, runPresetOn:{}, runPickAt:{}, agents },
    availableAgents:() => agents,
    runPresets:() => presets,
    runnablePresets:() => presets,
    autoPresets:() => presets,
    presetById:id => presets.find(x => x.id === id) || null,
    defaultPreset:() => presets[0],
    defaultPresetAgent:() => "fake",
    orchSettings:() => ({ agents:2 }),
    isOrchLine:l => Boolean(l.orchestrator),
    isWaitingReplyLine:() => false,
    can:() => true,
    agentInfo:id => agents.find(a => a.id === id) || { id, name:id },
    presetShouldShowFacts:() => false,
    presetFacts:() => "",
    presetAccessTag:() => "",
    workflowForStep:() => null,
    stationById:(l, id) => (l.stations || []).find(s => s.id === id) || null,
    lastWork:l => (l.stations || []).findLast(s => s.kind === "work") || null,
    lineWorker:l => l.agent || "",
    esc:s => String(s || ""),
    ic:() => "",
    $:() => null,
    $$:() => [],
    document:{ addEventListener() {}, querySelector:() => null, querySelectorAll:() => [] },
    window:{ addEventListener() {} },
    navigator:{ platform:"MacIntel" },
    localStorage:{ getItem:() => null, setItem() {}, removeItem() {} },
    location:{ hash:"" },
    ACT:{},
  });
  // Extract just the run-choice helpers block from line.js (between runnableAgents and refreshRunLabels).
  const startIdx = lineJs.indexOf("const runnableAgents = () =>");
  const endIdx = lineJs.indexOf("function refreshRunLabels()");
  assert.ok(startIdx > 0 && endIdx > startIdx, "located runChoice block in line.js");
  vm.runInContext(lineJs.slice(startIdx, endIdx), ctx);

  const p = { id:"proj", defaultAgent:"fake" };
  const ask = { id:"ask-2", kind:"ask", unsent:true };

  // 1. Auto task where Step 1 ran on p-code: new draft STILL defaults to Auto!
  const autoLine = {
    id:"l1", orchestrator:true, draftChoice:{ mode:"auto" }, draftStarterId:"work-1",
    stations:[{ id:"work-1", kind:"work", agent:"other", savedAgentId:"p-code", state:"done" }, ask],
  };
  const c1 = ctx.runChoice(p, autoLine, ask);
  assert.equal(c1.preset.id, "auto", "Auto task's new draft defaults to Auto even though Step 1 ran on Other");

  // 2. Manual task where user chose p-fast and Step 2 ran on p-code: new draft defaults to p-fast with manualStep1!
  const manualLine = {
    id:"l2", orchestrator:true, draftChoice:{ mode:"preset", presetId:"p-fast" }, draftStarterId:"work-1",
    stations:[
      { id:"work-1", kind:"work", agent:"fake", savedAgentId:"p-fast", state:"done" },
      { id:"work-2", kind:"work", agent:"other", savedAgentId:"p-code", state:"done" },
      ask,
    ],
  };
  const c2 = ctx.runChoice(p, manualLine, ask);
  assert.equal(c2.preset.id, "p-fast");
  assert.equal(c2.manualStep1, true, "default button for user-chosen model keeps manualStep1");

  // 3. Manual task whose chosen model no longer exists: new draft falls back to Auto!
  const deletedLine = {
    id:"l3", orchestrator:true, draftChoice:{ mode:"preset", presetId:"p-deleted" },
    stations:[{ id:"work-1", kind:"work", agent:"other", savedAgentId:"p-code", state:"done" }, ask],
  };
  const c3 = ctx.runChoice(p, deletedLine, ask);
  assert.equal(c3.preset.id, "auto", "missing chosen preset falls back to Auto");

  // 4. Direct (non-Autopilot) task where user chose Auto: new draft STILL defaults to PenEcho Auto!
  const directAutoLine = {
    id:"l4", orchestrator:false, draftChoice:{ mode:"auto" }, draftStarterId:"work-1",
    stations:[{ id:"work-1", kind:"work", agent:"other", savedAgentId:"p-code", state:"done" }, ask],
  };
  const c4 = ctx.runChoice(p, directAutoLine, ask);
  assert.equal(c4.preset.id, "auto", "Direct task's Auto choice persists to new draft");
});

test("Client runChoice defaults a draft to the agent working on the Task now (latest if several), so the person can steer into it", () => {
  const lineJs = require("../helpers/source.js").source("apps/web/lines/line.js");
  const presets = [
    { id:"p-fast", agent:"fake", name:"Fake fast", model:"fast-1", available:true, showInPicker:true, allowDelegation:true },
    { id:"p-code", agent:"other", name:"Other coding", model:"other-1", available:true, showInPicker:true, allowDelegation:true },
  ];
  const agents = [
    { id:"fake", name:"Fake", available:true, runs:true },
    { id:"other", name:"Other", available:true, runs:true },
    { id:"third", name:"Third", available:true, runs:true },
  ];
  const S = { presets:{ presets }, runWith:{}, runPresetOn:{}, runPickAt:{}, agents };
  const ctx = vm.createContext({
    HOSTED:null, EMBED:null, ORCHSET:{ data:{ agents:2 }, missing:false }, S,
    availableAgents:() => agents, runPresets:() => presets, runnablePresets:() => presets, autoPresets:() => presets,
    presetById:id => presets.find(x => x.id === id) || null, defaultPreset:() => presets[0], defaultPresetAgent:() => "fake",
    orchSettings:() => ({ agents:2 }), isOrchLine:l => Boolean(l.orchestrator), isWaitingReplyLine:() => false, can:() => true,
    agentInfo:id => agents.find(a => a.id === id) || { id, name:id },
    presetShouldShowFacts:() => false, presetFacts:() => "", presetAccessTag:() => "",
    workflowForStep:() => null, stationById:(l, id) => (l.stations || []).find(s => s.id === id) || null,
    lastWork:l => (l.stations || []).findLast(s => s.kind === "work") || null, lineWorker:l => l.agent || "",
    esc:s => String(s || ""), ic:() => "", $:() => null, $$:() => [],
    document:{ addEventListener() {}, querySelector:() => null, querySelectorAll:() => [] },
    window:{ addEventListener() {} }, navigator:{ platform:"MacIntel" },
    localStorage:{ getItem:() => null, setItem() {}, removeItem() {} }, location:{ hash:"" }, ACT:{},
  });
  vm.runInContext(lineJs.slice(lineJs.indexOf("const runnableAgents = () =>"), lineJs.indexOf("function refreshRunLabels()")), ctx);
  const p = { id:"proj", defaultAgent:"fake" };
  const ask = { id:"ask-9", kind:"ask", unsent:true };

  // An Autopilot Task whose next draft would be Autopilot, with Other working now: Run steers into Other.
  const running = {
    id:"r1", orchestrator:true, draftChoice:{ mode:"auto" }, running:true, runAgent:"other", runSteers:true,
    stations:[{ id:"work-1", kind:"work", agent:"fake", state:"done" }, { id:"work-2", kind:"work", agent:"other", state:"active" }, ask],
  };
  const c1 = ctx.runChoice(p, running, ask);
  assert.equal(c1.a.id, "other", "the working agent is the default, not Autopilot");
  assert.equal(c1.mode, "steer", "so the draft steers into the Run under way");

  // Two agents working: the latest one is the default.
  const two = {
    id:"r2", draftChoice:{ mode:"preset", presetId:"p-fast" }, running:true, runAgent:"fake", runSteers:true,
    stations:[{ id:"work-1", kind:"work", agent:"fake", state:"active" }, { id:"work-2", kind:"work", agent:"third", state:"active" }, ask],
  };
  assert.equal(ctx.runChoice(p, two, ask).a.id, "third", "the latest working agent wins");

  // Nobody working: the earlier rules still decide.
  const idle = { ...running, id:"r3", running:false, runAgent:"", stations:[{ id:"work-1", kind:"work", agent:"other", state:"done" }, ask] };
  assert.equal(ctx.runChoice(p, idle, ask).preset.id, "auto", "with no agent working, Autopilot stays the default");

  // A pick made in the Run menu still wins.
  S.runWith.r1 = "fake";
  assert.equal(ctx.runChoice(p, running, ask).a.id, "fake", "a manual pick beats the working agent");

  // A draft saved for a chosen agent keeps it.
  const savedAsk = { ...ask, id:"ask-10", savedAgentId:"p-fast" };
  assert.equal(ctx.runChoice(p, { ...running, id:"r4" }, savedAsk).a.id, "fake", "a draft saved for an agent keeps that agent");
});

test("Direct new task with Auto starts immediately and runs the Build list's model as chooser and Step 1", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ planning:[f.fast.id], coding:[f.other.id], review:[f.third.id] } });
  plan({
    works:{
      "fast-1":{ text:'<!-- penecho: workflow="coding" -->\nCoding task fits.' },
      "other-1":{ text:'<!-- penecho: workflow="coding" -->\nImplemented endpoint and tests.' },
      "third-1":{ text:"Checked.\nReview: P0=0 P1=0 P2=0 P3=0" },
    },
  });

  const autoMade = await f.service.request(f.project, {
    topic:"new",
    text:"Implement a new export endpoint with validation and unit tests",
    preset:"auto",
  });
  const autoFinished = await rest(f, autoMade.slug);
  assert.equal(autoFinished.front["chosen agent"], "auto");
  assert.equal(autoFinished.front["workflow state"], "done");
  assert.deepEqual(works().map(w => w.model), ["other-1", "third-1"]);
});

test("Direct new task with a deleted preset falls back to Auto and starts immediately", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ planning:[f.fast.id], coding:[f.other.id], review:[f.third.id] } });
  plan({
    works:{
      "fast-1":{ text:'<!-- penecho: workflow="coding" -->\nCoding task fits.' },
      "other-1":{ text:'<!-- penecho: workflow="coding" -->\nImplemented endpoint and tests.' },
      "third-1":{ text:"Checked.\nReview: P0=0 P1=0 P2=0 P3=0" },
    },
  });

  const missingMade = await f.service.request(f.project, {
    topic:"new",
    text:"Implement a new import endpoint with validation and unit tests",
    preset:"deleted-preset-id",
  });
  const missingFinished = await rest(f, missingMade.slug);
  assert.equal(missingFinished.front["chosen agent"], "auto");
  assert.equal(missingFinished.front["workflow state"], "done");
  assert.deepEqual(works().map(w => w.model), ["other-1", "third-1"]);
});

test("Auto Step 1 handover skips models with allowDelegation:false and falls through to the next eligible model", async t => {
  const f = setup(t);
  f.service.presets.update(f.other.id, { allowDelegation:false });
  f.service.workflows.setRoles({ roles:{ research:[f.fast.id], coding:[f.other.id, f.third.id], review:[f.fast.id] } });
  plan({
    works:{
      "fast-1":{ text:'<!-- penecho: workflow="coding" -->\nCoding task fits.' },
      "other-1":{ text:"SHOULD NOT RUN" },
      "third-1":{ text:"Built feature with tests." },
    },
  });

  // A research request: the Research list's model (fast-1) chooses and hands Step 1 to the Build list.
  const made = await f.orchestrator.start(f.project, {
    goal:"Research the options for a new export endpoint",
    preset:"auto",
    requestId:require("node:crypto").randomUUID(),
  });
  const finished = await rest(f, made.line);
  assert.equal(finished.front["workflow state"], "done");
  const models = works().map(w => w.model);
  assert.ok(!models.includes("other-1"), "excluded model (allowDelegation:false) must never run Step 1");
  assert.equal(models[0], "fast-1", "the Research list's model runs chooser");
  assert.equal(models[1], "third-1", "Step 1 hands off to next eligible coding model after skipping excluded model");

  // When the only coding model is excluded, the Build list counts as empty: Step 1 never goes to the excluded model. The next level
  // is the Agent index; it offers the chooser itself here, so the chooser keeps Step 1.
  f.service.workflows.setRoles({ roles:{ research:[f.fast.id], coding:[f.other.id], review:[f.third.id] } });
  const indexAsks = [];
  f.service.orchestrator.indexPick = (project, opts = {}) => {
    indexAsks.push({ project:project?.id || "", kind:opts.kind });
    const preset = f.service.presets.get(f.fast.id);
    return { preset, id:preset.id, name:preset.name, why:"Agent index · Build: within 5 points of the best, fastest free" };
  };
  plan({
    works:{
      "fast-1":{ text:'<!-- penecho: workflow="coding" -->\nBuilt feature directly.' },
      "other-1":{ text:"SHOULD NOT RUN" },
      "third-1":{ text:"Looks clean.\nReview: P0=0 P1=0 P2=0 P3=0" },
    },
  });
  const made2 = await f.orchestrator.start(f.project, {
    goal:"Research the options for a new billing report endpoint",
    preset:"auto",
    requestId:require("node:crypto").randomUUID(),
  });
  const finished2 = await rest(f, made2.line);
  assert.equal(finished2.front["workflow state"], "done");
  const models2 = works().slice(models.length).map(w => w.model);
  assert.ok(!models2.includes("other-1"), "sole excluded coding model must not run Step 1");
  assert.deepEqual(models2, ["fast-1", "third-1"]);
  // The chooser's Step 1 handover list asks the index with this project and the coding role's kind.
  const { ROLE_TO_KIND } = require("../../modules/ratings/model-rule.js");
  assert.ok(indexAsks.some(a => a.project === f.project.id && a.kind === ROLE_TO_KIND.coding), `Step 1 handover asks the Agent index for ${ROLE_TO_KIND.coding}: ${JSON.stringify(indexAsks)}`);
});

test("Direct request falls back to Auto when the manually chosen preset is quota-blocked", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ planning:[f.fast.id], coding:[f.other.id], review:[f.fast.id] } });
  const realQuotas = f.service.agentQuotas;
  f.service.agentQuotas = {
    ...(realQuotas || {}),
    quotaBlockForPreset:p => (p?.id === f.third.id ? { blocked:true, kind:"limit", resetsAt:Date.now() + 3600000 } : { blocked:false }),
  };
  plan({
    works:{
      "fast-1":{ text:'<!-- penecho: workflow="coding" -->\nCoding task fits.' },
      "other-1":{ text:'<!-- penecho: workflow="coding" -->\nBuilt feature with tests.' },
      "third-1":{ text:"SHOULD NOT RUN (quota-blocked)" },
    },
  });

  const made = await f.service.request(f.project, {
    topic:"new",
    text:"Implement a new export endpoint with validation and unit tests",
    preset:f.third.id,
    manualStep1:true,
  });
  const finished = await rest(f, made.slug);
  const models = works().map(w => w.model);
  assert.ok(!models.includes("third-1"), "quota-blocked preset must not be launched on Direct request");
  assert.equal(models[0], "other-1", "fell back to Auto: the Build list's model chooses and keeps Step 1");
  assert.equal(models[1], "fast-1", "review role checks");
  assert.equal(finished.front["workflow state"], "done");
});

test("Replying to a waiting Auto task with the asking model's preset preserves chosen agent: auto", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ planning:[f.fast.id], coding:[f.other.id], review:[f.third.id] } });
  plan({
    works:{
      "fast-1":{ text:'<!-- penecho: workflow="coding" -->\nCoding task fits.' },
      "other-1":{ text:'<!-- penecho: workflow="coding" -->\nNeed one detail first.\n<!-- penecho: ask="Output format? | CSV | JSON" -->' },
      "third-1":{ text:"Checked.\nReview: P0=0 P1=0 P2=0 P3=0" },
    },
  });

  const made = await f.orchestrator.start(f.project, {
    goal:"Implement a new export endpoint with validation and unit tests",
    preset:"auto",
    requestId:require("node:crypto").randomUUID(),
  });
  const waitingDoc = await rest(f, made.line);
  assert.equal(waitingDoc.status, "waiting");
  assert.equal(waitingDoc.front["chosen agent"], "auto");

  // Client replies to the waiting question carrying the asking model's preset (other-1).
  plan({
    works:{
      "other-1":{ text:"Implemented CSV export with tests." },
      "third-1":{ text:"Checked.\nReview: P0=0 P1=0 P2=0 P3=0" },
    },
  });
  const replyDraft = await f.service.saveUnsent(f.project, { topic:made.line, text:"Use CSV." });
  await f.service.runUnsent(f.project, made.line, { step:replyDraft.step, preset:f.other.id, agent:"other" });
  const finished = await rest(f, made.line);
  assert.equal(finished.front["workflow state"], "done");
  assert.equal(finished.front["chosen agent"], "auto", "replying to a waiting question must not overwrite chosen agent: auto");
  const view = f.service.stateOf(f.project).lines.find(l => l.slug === made.line);
  assert.deepEqual(view.draftChoice, { mode:"auto" }, "next draft default stays Auto after replying to a waiting question");

  // Also test waiting without an ask tag (plain <!-- penecho: waiting="..." -->).
  plan({
    works:{
      "fast-1":{ text:'<!-- penecho: workflow="coding" -->\nCoding task fits.' },
      "other-1":{ text:'<!-- penecho: workflow="coding" -->\nWaiting on credentials.\n<!-- penecho: waiting="Provide test API key" -->' },
    },
  });
  const d2 = await f.service.saveUnsent(f.project, { topic:made.line, text:"Add webhook delivery with retry tests" });
  await f.service.runUnsent(f.project, made.line, { step:d2.step, preset:"auto" });
  const waitingDoc2 = await rest(f, made.line);
  assert.equal(waitingDoc2.status, "waiting");
  assert.equal(waitingDoc2.front["chosen agent"], "auto");

  plan({
    works:{
      "other-1":{ text:"Webhook delivery implemented with tests." },
      "third-1":{ text:"Checked.\nReview: P0=0 P1=0 P2=0 P3=0" },
    },
  });
  const replyDraft2 = await f.service.saveUnsent(f.project, { topic:made.line, text:"Key added to .env.test." });
  await f.service.runUnsent(f.project, made.line, { step:replyDraft2.step, preset:f.other.id, agent:"other" });
  const finished2 = await rest(f, made.line);
  assert.equal(finished2.front["workflow state"], "done");
  assert.equal(finished2.front["chosen agent"], "auto", "replying to plain waiting state must not overwrite chosen agent: auto");
});

test("Step 2 with an empty role list runs on the Agent index pick for its kind, not the first or default saved agent", async t => {
  const f = setup(t);
  f.service.workflows.setRoles({ roles:{ planning:[f.fast.id], coding:[f.fast.id] } });
  f.service.reviewerFor = () => null;
  const asked = [];
  f.service.orchestrator.indexPick = (project, opts = {}) => {
    asked.push({ project, ...opts });
    const preset = f.service.presets.get(f.third.id);
    return { preset, id:preset.id, name:preset.name, why:"Agent index · Check: within 5 points of the best, fastest free" };
  };
  plan({
    works:{
      "fast-1":{ text:'<!-- penecho: workflow="coding" -->\nBuilt the endpoint.' },
      "third-1":{ text:"Looks clean.\nReview: P0=0 P1=0 P2=0 P3=0" },
    },
  });
  const made = await f.orchestrator.start(f.project, {
    goal:"Implement a new export endpoint with validation and unit tests",
    preset:f.fast.id,
    requestId:require("node:crypto").randomUUID(),
  });
  const finished = await rest(f, made.line);
  assert.deepEqual(works().map(w => w.model), ["fast-1", "third-1"], "the review step went to the Agent index pick");
  const review = asked.find(a => a.kind === "check");
  assert.ok(review, "the review step asked the Agent index for kind check");
  assert.equal(review.project.id, f.project.id);
  const stepWorks = finished.steps.filter(F.AGENT_LIKE);
  assert.equal(detail(f, made.line, stepWorks[1].id)["agent selection"], "index");
});
