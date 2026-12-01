"use strict";
require("./helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Service } = require("../src/server/project-lines/service.js");
const { createAgents } = require("../src/server/project-lines/agents.js");
const { createAgentPresets } = require("../src/server/project-lines/agent-presets.js");
const { createOrchestrator } = require("../src/server/project-lines/orchestrator.js");
const F = require("../src/server/project-lines/format.js");

// Stop on one Work ends that Work only. The same Line holds Works side by side, and Stop on the Line is what ends them all.
function makeAgentScript(root) {
  const script = path.join(root, "agent.js");
  fs.writeFileSync(script, `
let input = "";
process.stdin.on("data", d => { input += d; });
process.stdin.on("end", () => {
  const request = /<request>([\\s\\S]*?)<\\/request>/.exec(input)?.[1] || input;
  const succeed = (text, delay) => setTimeout(() => {
    console.log(JSON.stringify({ type:"result", is_error:false, result:text }));
    process.exit(0);
  }, delay);
  if (request.includes("mode:slow")) return succeed("Slow done.", 30000);
  return succeed("Quick done.", 300);
});
`);
  return script;
}

const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function until(fn, label = "condition", ms = 7000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function setup(t, name) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `stop-one-${name}-`));
  const script = makeAgentScript(root);
  const directory = path.join(root, "state");
  fs.mkdirSync(directory, { recursive:true });
  const adapter = id => ({
    name:id, mono:id.slice(0, 2), color:"#2563eb", role:"Build",
    resolve:() => ({ command:process.execPath, prefixArgs:[script] }),
    command:(launch, { workdir }) => ({ command:launch.command, args:launch.prefixArgs, cwd:workdir, stdin:true }),
  });
  const agents = createAgents({ env:{ PATH:"" }, extra:{ fake:adapter("Fake"), other:adapter("Other") } });
  const service = new Service({ directory, agents, autoWatch:false });
  service.presets = createAgentPresets({ file:path.join(directory, "agent-presets.json"), agents });
  const fast = service.presets.add({ name:"Fake", agent:"fake" });
  const other = service.presets.add({ name:"Other", agent:"other" });
  const orchestrator = service.orchestrator = createOrchestrator({ service, directory });
  const project = service.store.create({ name, docsPath:path.join(root, "docs") });
  project.follow = false;
  project.autoWake = true;
  service.store.save();
  t.after(() => {
    service.close();
    fs.rmSync(root, { recursive:true, force:true, maxRetries:20, retryDelay:50 });
  });
  const doc = slug => F.parseLine(service.readDoc(project, slug));
  const step = (slug, id) => doc(slug).steps.find(s => s.id === id);
  const runOf = (slug, id) => service.heldWorks(project, slug).find(run => run.stepId === id);
  // What the page is told about a Work: only a run of this PenEcho can be stopped alone.
  const shown = (slug, id) => service.stateOf(project).lines.find(row => row.slug === slug).stations.find(st => st.id === id);
  return { service, orchestrator, project, fast, other, doc, step, runOf, shown };
}

// Two Works at work side by side on one Line: the Line's own run and one beside it.
async function twoRunning(t, name) {
  const ctx = setup(t, name);
  const made = await ctx.orchestrator.call(ctx.project, { do:"create-line", task:"mode:slow first", agent:ctx.fast.id, kind:"code" });
  const lane = await ctx.orchestrator.call(ctx.project, { do:"add-task", line:made.line, task:"mode:slow second", agent:ctx.other.id, kind:"code", parallel:true });
  await until(() => ctx.runOf(made.line, made.work)?.child?.pid && ctx.runOf(made.line, lane.work)?.child?.pid, "both Works running");
  return { ...ctx, line:made.line, first:made.work, second:lane.work };
}

test("Stop on one Work ends it and leaves the Work beside it running", async t => {
  const { service, project, doc, step, runOf, shown, line, first, second } = await twoRunning(t, "one-of-two");
  assert.equal(shown(line, first).stopOne, true, "the page is told each running Work can be stopped alone");
  assert.equal(shown(line, second).stopOne, true);
  const survivor = runOf(line, second), gone = runOf(line, first).child.pid;
  assert.ok(alive(gone));
  await service.act(project, line, "stop", { step:first });
  assert.equal(step(line, first).done, true);
  assert.equal(step(line, first).off, "stopped");
  assert.equal(runOf(line, first), undefined, "its run is gone");
  await until(() => !alive(gone), "the stopped agent process ended");
  assert.equal(step(line, second).done, false, "the other Work is still open");
  assert.equal(runOf(line, second), survivor, "the other run was not touched");
  assert.ok(!survivor.stopping);
  assert.ok(alive(survivor.child.pid), "its agent process is still alive");
  assert.equal(doc(line).status, "working", "the Line is still working");
  assert.equal(shown(line, first).stopOne, undefined, "a stopped Work offers no Stop");
  assert.equal(shown(line, first).state, "off");
  assert.equal(shown(line, second).stopOne, true);
  assert.equal(shown(line, second).state, "active");
  await service.act(project, line, "stop");
  assert.equal(step(line, second).off, "stopped", "Stop on the Line still ends what is left");
});

test("Stopping the last running Work settles the Line like Stop does", async t => {
  const { service, project, doc, step, runOf, line, first, second } = await twoRunning(t, "last-one");
  await service.act(project, line, "stop", { step:first });
  await service.act(project, line, "stop", { step:second });
  assert.equal(step(line, first).off, "stopped");
  assert.equal(step(line, second).off, "stopped");
  assert.equal(service.heldWorks(project, line).length, 0);
  assert.equal(doc(line).status, "stopped");
  assert.equal(doc(line).front.why, "Stopped by you");
  assert.equal(runOf(line, first), undefined);
});

test("Stopping a Work does not stop the one waiting behind it", async t => {
  const { service, orchestrator, project, fast, doc, step, runOf, shown } = setup(t, "queued");
  const made = await orchestrator.call(project, { do:"create-line", task:"mode:slow running", agent:fast.id, kind:"code" });
  const queued = await orchestrator.call(project, { do:"add-task", line:made.line, task:"waiting its turn", agent:fast.id, kind:"code" });
  await until(() => runOf(made.line, made.work)?.child?.pid, "first Work running");
  assert.equal(step(made.line, queued.work).done, false);
  assert.equal(shown(made.line, made.work).stopOne, true);
  assert.equal(shown(made.line, queued.work).stopOne, undefined, "a Work waiting its turn has nothing to stop");
  await service.act(project, made.line, "stop", { step:made.work });
  assert.equal(step(made.line, made.work).off, "stopped");
  assert.equal(step(made.line, queued.work).done, false, "the queued Work is still there, not stopped");
  assert.equal(step(made.line, queued.work).off, undefined);
  assert.equal(service.heldWorks(project, made.line).length, 0, "and it does not start by itself");
  assert.notEqual(doc(made.line).status, "working");
});

test("Stop on a Work that is not running says so and changes nothing", async t => {
  const { service, orchestrator, project, fast, doc, step, runOf } = setup(t, "not-running");
  const made = await orchestrator.call(project, { do:"create-line", task:"mode:slow running", agent:fast.id, kind:"code" });
  const queued = await orchestrator.call(project, { do:"add-task", line:made.line, task:"waiting its turn", agent:fast.id, kind:"code" });
  await until(() => runOf(made.line, made.work)?.child?.pid, "first Work running");
  const before = service.readDoc(project, made.line);
  await assert.rejects(service.act(project, made.line, "stop", { step:queued.work }), { code:"NOT_RUNNING" });
  await assert.rejects(service.act(project, made.line, "stop", { step:"no-such-work" }), { code:"NOT_FOUND" });
  assert.equal(service.readDoc(project, made.line), before);
  assert.ok(runOf(made.line, made.work).child, "the running Work was not touched");
  assert.equal(step(made.line, made.work).done, false);
  await service.act(project, made.line, "stop", { step:made.work });
  await assert.rejects(service.act(project, made.line, "stop", { step:made.work }), { code:"NOT_RUNNING" });
  assert.equal(doc(made.line).steps.filter(s => s.off === "stopped").length, 1);
});
