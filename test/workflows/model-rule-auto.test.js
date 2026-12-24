"use strict";
require("../helpers/safety.js");
// One model rule (model-rule.js) for PenEcho Auto, the Autopilot Chooser and the orchestrator's Subtasks (orchestrator.js, autopilot.js):
// the person's pick → the models set for that kind in Settings → Models, in their order (a busy one is passed for the next free one) →
// the Agent index for that kind (within 5 points of the best, the fastest one not running a job) → any ready model.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const { createOrchestrator } = require("../../modules/orchestration/orchestrator.js");
const AgentIndex = require("../../modules/ratings/agent-index.js");
const Autopilot = require("../../modules/workflows/autopilot.js");
const WorkflowRun = require("../../modules/workflows/workflow-run.js");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-model-rule-auto-"));
after(() => fs.rmSync(temp, { recursive:true, force:true }));

// The person's own marks set each model's Experience Rate (M15). With these works:
//   a: 93.0 points, 9 min · b: 93.0 points, 6 min · c: 87.3 points (5.7 below the best), 2 min.
const INDEX_WORKS = [["a", 9, "good", 3], ["b", 6, "good", 3], ["c", 2, "bad", 1], ["c", 2, "good", 4]];
// For a coordinator rated below others: a and b 84.6, c 80, e 71.4, d untried.
const DECISION_WORKS = [["a", 9, "good", 3], ["b", 6, "good", 3], ["c", 2, "bad", 1], ["c", 2, "good", 4], ["e", 3, "bad", 2], ["e", 3, "good", 2]];
const ASK = "Fix the failing login test on the settings page";

let counter = 0;
function fixture({ works = INDEX_WORKS, presets = ["a", "b", "c"], roles = {}, coordinator = "", jobWorks = [] } = {}) {
  const directory = fs.mkdtempSync(path.join(temp, `case-${++counter}-`)), project = { id:"p" }, now = Date.now();
  let n = 0;
  const station = (preset, minutes, rating) => ({ id:`work-${++n}`, label:`Work ${n}`, kind:"work", state:"done", took:`${minutes} min`, agent:preset,
    savedAgentId:preset, picked:{ model:`${preset}-1`, effort:"medium" }, rating, startedAt:now - n * 60000, tokens:{ inputTokens:1000, outputTokens:100 } });
  const past = works.flatMap(([preset, minutes, rating, count]) => Array.from({ length:count }, () => station(preset, minutes, rating)));
  const asked = past.flatMap(s => [{ id:`ask-${s.id}`, kind:"ask", state:"done", text:ASK }, s]);
  fs.mkdirSync(path.join(directory, "orchestrator"));
  fs.writeFileSync(path.join(directory, "orchestrator", "records.json"), JSON.stringify({ records:past.map((s, i) => ({ id:String(i), project:"p", line:"past", work:s.id, kind:"build", score:4, at:new Date(now).toISOString() })) }));
  const list = presets.map(id => ({ id, name:id.toUpperCase(), agent:id, model:`${id}-1`, effort:"medium", available:true }));
  const running = [];
  let doc = "---\nid: PE-1\norchestrator: yes\n---\n\n# Job\n", stateCalls = 0;
  const lines = () => [{ id:"past", stations:asked },
    ...(coordinator ? [{ id:"job", stations:[{ id:"work-1", kind:"work", state:"active", agent:coordinator, savedAgentId:coordinator, picked:{ model:`${coordinator}-1`, effort:"medium" } }, ...jobWorks] }] : [])];
  const service = {
    stateOf:() => { stateCalls++; return { lines:lines() }; },
    presets:{ list:() => ({ presets:list, default:"" }), get:id => list.find(p => p.id === id) || null },
    workflows:{ getRoles:() => roles },
    store:{ projects:[{ id:"canvases", myCanvases:true }, project] },
    localRunEntries:() => running.map((presetId, i) => [`p:busy-${i}`, { presetId, agent:presetId, stepId:"work-1" }]),
    readDoc:() => doc, writeDoc:(_p, _s, md) => { doc = md; }, changed() {}, isLine:() => true,
  };
  const orch = createOrchestrator({ service, directory });
  service.orchestrator = orch;
  return { orch, service, project, roles, running, doc:() => doc, stateCalls:() => stateCalls };
}
const busy = (f, ...ids) => { f.running.length = 0; f.running.push(...ids); };

// ---------- Auto (Direct, create-line/add-task without an agent, Autopilot Chooser, moveOn) ----------

test("Auto: the models set for Build in Settings → Models, in order; a busy one is passed for the next free one", () => {
  const f = fixture({ roles:{ coding:["a", "b"] } });
  // No preferredByRole given: Auto reads Settings → Models itself.
  const pick = () => f.orch.autoPreset(f.project, { text:ASK });
  let got = pick();
  assert.equal(got.kind, "build");
  assert.deepEqual([got.id, got.source], ["a", "role"], "nothing running: the first set");
  assert.match(got.why, /set for Build in Settings → Models/);
  busy(f, "a");
  got = pick();
  assert.deepEqual([got.id, got.source], ["b", "role"], "A runs 1: B");
  assert.match(got.why, /set for Build in Settings → Models \(A had 1 job running\)/);
  busy(f, "a", "b");
  assert.equal(pick().id, "a", "both busy: the first again");
  busy(f, "a", "a", "b");
  assert.equal(pick().id, "b", "A 2, B 1: B");
  busy(f, "a", "a", "b", "b");
  assert.equal(pick().id, "a", "a tie: the earlier one");
});

test("Auto: a role outside the Agent index uses its fallback list (data → Research)", () => {
  const f = fixture({ roles:{ research:["c"] } });
  const got = f.orch.autoPreset(f.project, { text:ASK, kind:"research", role:"data" });
  assert.deepEqual([got.id, got.source], ["c", "role"]);
});

test("Auto with nothing set for the kind: the Agent index, within 5 points of the best, the fastest free one", () => {
  const f = fixture();
  const pick = () => f.orch.autoPreset(f.project, { text:ASK });
  let got = pick();
  assert.deepEqual([got.id, got.source], ["b", "index"], "B (6 min) beats A (9 min); C is faster but 5.7 points below the best");
  assert.match(got.why, /Agent index · Build: within 5 points of the best, the fastest one not running a job/);
  busy(f, "b");
  got = pick();
  assert.deepEqual([got.id, got.source], ["a", "index"], "the only faster one in the band runs a job: the next free one");
  busy(f, "a", "b");
  got = pick();
  assert.deepEqual([got.id, got.source], ["c", "index"], "A and B in the top band both run a job: C is free 5.7 points below, so C");
  assert.match(got.why, /top band.*running a job.*next free/i);
  assert.equal(f.orch.indexPick(f.project, { kind:"build" }).id, "c", "indexPick follows the same rule");
  assert.equal(f.orch.autopilotAgent(f.project, { kind:"build" }).id, "c");
  busy(f, "a", "b", "c");
  assert.equal(pick().id, "b", "every model busy: the least busy in the top band, then the fastest");
  assert.equal(f.orch.indexPick(f.project, { kind:"build" }).id, "b");
  busy(f, "a", "b", "b", "c");
  assert.equal(pick().id, "a");
  // A model set for another kind does not count for Build.
  f.roles.review = ["c"];
  assert.equal(f.orch.autoPreset(f.project, { text:ASK }).source, "index");
});

test("Auto: a listed model out of usage is skipped; with none left in the list the Agent index answers; all out → the old fallback", () => {
  const f = fixture({ roles:{ coding:["c"] } });
  f.service.agentQuotas = { quotaBlockForPreset:p => (p.id === "c" ? { blocked:true, kind:"limit", resetsAt:Date.now() + 3600000 } : null) };
  const got = f.orch.autoPreset(f.project, { text:ASK });
  assert.deepEqual([got.id, got.source], ["b", "index"]);
  const back = Date.now() + 7200000;
  f.service.agentQuotas = { quotaBlockForPreset:() => ({ blocked:true, kind:"limit", resetsAt:back }) };
  const out = f.orch.autoPreset(f.project, { text:ASK });
  assert.equal(out.source, "any");
  assert.equal(out.limited, true);
  assert.ok(out.retryAt > 0);
});

test("Auto: keep wins only an exact tie in the band", () => {
  const f = fixture({ works:[["a", 6, "good", 3], ["b", 6, "good", 3], ["c", 2, "bad", 1], ["c", 2, "good", 4]] });
  assert.equal(f.orch.autoPreset(f.project, { text:ASK }).id, "a", "A and B tie on points and time: the earlier one");
  assert.equal(f.orch.autoPreset(f.project, { text:ASK, keep:"b" }).id, "b", "the model already on the Line wins the tie");
  const g = fixture();
  assert.equal(g.orch.autoPreset(g.project, { text:ASK, keep:"a" }).id, "b", "keep never beats a faster model in the band");
});

test("Auto: the old Planning/Coding/Research pool is gone (autopilotAgent is Auto for the kind)", () => {
  const f = fixture({ roles:{ planning:["c"], research:["a"] } });
  const got = f.orch.autopilotAgent(f.project, { kind:"build" });
  assert.deepEqual([got.id, got.source], ["b", "index"], "agents set for Planning or Research do not answer a Build request");
  assert.equal(f.orch.AUTOPILOT_ROLES, undefined);
});

// ---------- indexPick: the Agent index level alone ----------

test("indexPick: the Agent index for a kind, honouring exclude and busy; no project → the first project on this computer", () => {
  const f = fixture({ roles:{ coding:["a"] } });
  let got = f.orch.indexPick(f.project, { kind:"build" });
  assert.deepEqual([got.id, got.name, got.preset?.id], ["b", "B", "b"], "the list in Settings → Models is not this level");
  assert.match(got.why, /Agent index · Build: within 5 points of the best/);
  assert.equal(f.orch.indexPick(f.project, { kind:"build", exclude:["b"] }).id, "a");
  assert.equal(f.orch.indexPick(null, { kind:"build" }).id, "b", "the Settings page has no project: the first non-Canvases one");
  busy(f, "b");
  assert.equal(f.orch.indexPick(f.project, { kind:"build" }).id, "a");
  assert.equal(f.orch.indexPick(f.project, { kind:"build", excludeKey:"p:busy-0", excludeStepId:"work-1" }).id, "b", "the step being placed does not count as busy");
  assert.equal(f.orch.indexPick(f.project, { kind:"build", exclude:["a", "b", "c"] }), null);
  const none = fixture();
  none.service.store.projects = [{ id:"canvases", myCanvases:true }];
  assert.equal(none.orch.indexPick(null, { kind:"build" }), null);
});

test("indexPick caches its ratings per kind: a second call reads no history, busy is still read fresh", () => {
  const f = fixture();
  assert.equal(f.orch.indexPick(f.project, { kind:"build" }).id, "b");
  const reads = f.stateCalls();
  busy(f, "b");
  assert.equal(f.orch.indexPick(f.project, { kind:"build" }).id, "a");
  assert.equal(f.stateCalls(), reads, "the ratings came from the cache");
  f.orch.indexPick(f.project, { kind:"plan" });
  assert.ok(f.stateCalls() > reads, "another kind is rated on its own");
});

test("a Work that ends on an ordinary Line does not make the project's state; an orchestrator's Line still does", () => {
  const f = fixture({ coordinator:"a" });
  f.service.readDoc = () => "---\nid: PE-2\n---\n\n# Ordinary\n";
  assert.equal(f.orch.workFinished(f.project, "job", "work-1"), null);
  assert.equal(f.stateCalls(), 0, "the Line's own file already says it is not an orchestrator's");
  f.service.readDoc = () => "---\nid: PE-1\norchestrator: yes\n---\n\n# Job\n";
  assert.equal(f.orch.workFinished(f.project, "job", "work-1").route, "self");
  assert.ok(f.stateCalls() > 0);
});

test("a model's name is worked out once and names the same model as before", () => {
  const cases = [["claude-opus-5-6", "claude-opus-5-6"], ["Anthropic/Claude-Opus-5-6", "claude-opus-5-6"], ["us.anthropic.claude-opus-5-6", "claude-opus-5-6"],
    ["default", ""], ["", ""], ["a\nb", ""], [undefined, ""], [null, ""], [7, ""]];
  for (let round = 0; round < 2; round++) for (const [name, key] of cases) assert.equal(AgentIndex.modelKey(name), key, String(name));
  for (let i = 0; i < 5000; i++) assert.equal(AgentIndex.modelKey(`Vendor/Model-${i}`), `model-${i}`);
  assert.equal(AgentIndex.modelKey("Vendor/Model-1"), "model-1", "still right after the names kept were let go");
});

// ---------- Autopilot ----------

test("Autopilot asks Auto for the request's kind, and passes the project to the Step 1 choice", () => {
  const asked = [];
  const service = { orchestrator:{ autopilotAgent:() => assert.fail("the three-pool rule is gone"), autoPreset:(_p, opts) => { asked.push(opts); return { id:"b", name:"B", why:"set for Build" }; } },
    workflows:{ getRoles:() => ({ coding:["b"] }) }, presets:{ get:id => ({ id, name:id.toUpperCase(), agent:id }) } };
  const project = { id:"p" };
  const got = Autopilot.pickAgent(service, project, { text:ASK, category:"build", scope:"heavy", exclude:["a"] });
  assert.equal(got.id, "b");
  assert.deepEqual([asked[0].kind, asked[0].role, asked[0].scope, asked[0].exclude], ["build", "build", "heavy", ["a"]]);
  const real = WorkflowRun.step1Preset, seen = [];
  WorkflowRun.step1Preset = (...args) => { seen.push(args); return { id:"c", name:"C" }; };
  try {
    const wfRec = { id:"coding", workflow:{ name:"Coding", steps:[{ id:"build", role:"coding" }] } };
    const chosen = Autopilot.modelFor(service, project, "t", { text:ASK, category:"build", difficulty:"common", wfRec });
    assert.equal(chosen.preset.id, "c");
    assert.equal(seen[0][3]?.project, project, "step1Preset is given the project");
  } finally { WorkflowRun.step1Preset = real; }
});

// ---------- Subtasks ----------

const brief = task => `fixture ${task}`;
const decideParts = (f, parts, route = "delegate") => f.orch.call(f.project, { do:"decide", route, why:"Parts side by side.", parts }, { session:"job" });

test("Subtasks: a build part with no agent goes to the first free model set for Build; parts in the same batch count as busy", async () => {
  const f = fixture({ roles:{ coding:["b", "c"] }, coordinator:"a" });
  let out = await decideParts(f, [{ task:"one", kind:"build", brief:brief("one") }]);
  assert.deepEqual(out.started.map(p => p.agent), ["b"], "Build's first model, without weighing time saved");
  out = await decideParts(f, [{ task:"one", kind:"build", brief:brief("one") }, { task:"two", kind:"build", brief:brief("two") }]);
  assert.deepEqual(out.started.map(p => p.agent), ["b", "c"], "the first part makes B busy for the second");
  busy(f, "b");
  out = await decideParts(f, [{ task:"one", kind:"build", brief:brief("one") }, { task:"two", kind:"build", brief:brief("two") }]);
  assert.deepEqual(out.started.map(p => p.agent), ["c", "b"], "B already runs one: C, then both have one, so B again");
});

test("Subtasks: the coordinator in the list is never given a part; only itself set → kept", async () => {
  const f = fixture({ roles:{ coding:["a", "b"] }, coordinator:"a" });
  let out = await decideParts(f, [{ task:"one", kind:"build", brief:brief("one") }]);
  assert.deepEqual(out.started.map(p => p.agent), ["b"]);
  f.roles.coding = ["a"];
  out = await decideParts(f, [{ task:"one", kind:"build", brief:brief("one") }]);
  assert.equal(out.route, "self");
  assert.equal(out.started, undefined);
  assert.match(out.kept[0].why, /set for Build in Settings → Models/);
});

test("Subtasks: a decision part takes the first listed model rated above the coordinator", async () => {
  const f = fixture({ works:DECISION_WORKS, presets:["a", "b", "c", "e"], roles:{ coding:["e", "b", "a"] }, coordinator:"c" });
  const out = await decideParts(f, [{ task:"choose", kind:"build", role:"decision", brief:brief("choose") }]);
  assert.deepEqual(out.started.map(p => p.agent), ["b"], "E is rated below the coordinator; B is the first above it in the list");
});

test("Subtasks with nothing set: the band gives one part at a time to a model", async () => {
  const f = fixture({ coordinator:"a" });
  const out = await decideParts(f, [{ task:"one", kind:"build", brief:brief("one") }, { task:"two", kind:"build", brief:brief("two") }], "split");
  const agents = (out.started || []).map(p => p.agent);
  assert.equal(new Set(agents).size, agents.length, `no model is given two parts at once: ${agents.join(", ")}`);
  assert.ok(agents.length >= 1, "the faster comparable model takes one");
});

test("Subtasks with nothing set: a model busy on another task is not given a new part while a comparable one is free", async () => {
  // B and C tie on points; B is faster, so B would be picked, but B runs a job on another Line. Both beat the coordinator A with a handoff.
  const works = [["a", 15, "good", 3], ["b", 6, "good", 3], ["c", 7, "good", 3]];
  const f = fixture({ works, coordinator:"a" });
  let out = await decideParts(f, [{ task:"one", kind:"build", brief:brief("one") }]);
  assert.deepEqual(out.started.map(p => p.agent), ["b"], "both free: the faster B");
  busy(f, "b");
  out = await decideParts(f, [{ task:"one", kind:"build", brief:brief("one") }]);
  assert.deepEqual(out.started.map(p => p.agent), ["c"], "B is busy on another task: C, which is free");
});

test("Subtasks: the coordinator's own run and a child Line's run count only where they belong", async () => {
  // C's own child Work is both active on the Line and a run on this computer: it counts once.
  const works = [["a", 15, "good", 3], ["b", 6, "good", 3], ["c", 7, "good", 3]];
  const f = fixture({ works, coordinator:"a" });
  const child = { id:"child", orchestratedBySlug:"job", stations:[{ id:"work-1", kind:"work", state:"active", agent:"c", savedAgentId:"c", picked:{ model:"c-1", effort:"medium" } }] };
  const stateOf = f.service.stateOf;
  f.service.stateOf = (...args) => { const s = stateOf(...args); return { lines:[...s.lines, child] }; };
  const runs = [["p/child", { presetId:"c", agent:"c", stepId:"work-1" }], ["p/job", { presetId:"a", agent:"a", stepId:"work-1" }]];
  f.service.localRunEntries = () => runs;
  let out = await decideParts(f, [{ task:"one", kind:"build", brief:brief("one") }]);
  assert.deepEqual(out.started.map(p => p.agent), ["b"], "C has a part already; the coordinator's own run makes nobody else busy");
  runs.push(["p/other", { presetId:"b", agent:"b", stepId:"work-3" }]);
  out = await decideParts(f, [{ task:"one", kind:"build", brief:brief("one") }]);
  assert.equal(out.route, "self", "B runs a job on another Line of this project and C holds a part: nobody free, so it is kept");
});

test("the brief names the models set for the kind, in order", () => {
  const f = fixture({ roles:{ coding:["b", "c"] }, coordinator:"a" });
  const text = f.orch.brief(f.project, "job", { front:{ orchestrator:"yes" } }, { askText:ASK });
  assert.match(text, /For build work now\. Decision: .*Execution: Models set for Build: B, C \(in this order\)\./);
});
