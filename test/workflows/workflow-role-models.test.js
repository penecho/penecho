"use strict";
require("../helpers/safety.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const { createAgents } = require("../../modules/agents/agents.js");
const { createProjectLines } = require("../../modules/lines/http.js");
const WorkflowRun = require("../../modules/workflows/workflow-run.js");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-role-models-test-"));
after(() => fs.rmSync(temp, { recursive:true, force:true }));

let counter = 0;
function setupFixture(t) {
  const one = (id, name) => ({
    name, mono:id.slice(0, 2), color:"#000", role:"Build",
    resolve:() => ({ command:process.execPath, prefixArgs:["-e", "process.exit(0)"] }),
    command:launch => ({ command:launch.command, args:launch.prefixArgs }),
  });
  const agents = createAgents({
    env:{ PATH:"" },
    extra:{
      claude:one("claude", "Claude Code"),
      dsh:one("dsh", "DeepSeek Harness"),
      codex:one("codex", "Codex"),
      antigravity:one("antigravity", "Antigravity"),
    },
  });
  const directory = path.join(temp, `state-${++counter}`);
  fs.mkdirSync(directory, { recursive:true });
  const lines = createProjectLines({
    directory,
    agents,
    serviceOptions:{ autoWatch:false },
    authorizeRead:() => null,
    authorizeWrite:() => null,
    isThisComputer:() => true,
    readJson:async () => ({}),
    send:(res, code, data) => { res.writeHead(code, { "content-type":"application/json" }); res.end(JSON.stringify(data)); },
  });
  t.after(() => lines.close());
  const { service, orchestrator } = lines;
  const project = service.store.create({ name:"Demo", docsPath:path.join(temp, `docs-${counter}`) });
  return { lines, service, orchestrator, project };
}

function seedTimedWorks(service, orchestrator, project, entries) {
  const now = Date.now();
  const baseLineDir = path.join(project.docsPath, "lines");
  fs.mkdirSync(baseLineDir, { recursive:true });
  const records = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const slug = `hist-${i + 1}`;
    const workId = "work-1";
    const startMs = now - (i + 2) * 3600000 + 1300;
    const endMs = startMs + Math.round(e.minutes * 60000);
    const workDir = path.join(project.docsPath, "works", slug);
    fs.mkdirSync(workDir, { recursive:true });
    const tookLabel = Number.isInteger(e.minutes) ? `${e.minutes} min` : `${Math.floor(e.minutes)} min ${Math.round((e.minutes % 1) * 60)} sec`;
    const lineMd = [
      "---",
      `id: PE-${100 + i}`,
      "status: done",
      `created: 2026-12-10 10:0${i % 10}`,
      "---",
      "",
      `# Historical task ${i + 1}`,
      "",
      "## Ask · 2026-12-10 10:00",
      "Implement feature and verify it.",
      "",
      `## [x] Work 1 · @${e.agent} · ${tookLabel}`,
      "Done.",
      "",
    ].join("\n");
    fs.writeFileSync(path.join(baseLineDir, `${slug}.md`), lineMd);
    const detailMd = [
      "---",
      `line: ${slug}`,
      `who: "@${e.agent}"`,
      `saved agent id: ${e.presetId}`,
      `saved agent: ${e.presetName}`,
      `model: ${e.model}`,
      `effort: ${e.effort || ""}`,
      `selected model: ${e.model}`,
      `selected effort: ${e.effort || ""}`,
      `started at: ${new Date(startMs).toISOString()}`,
      `ended at: ${new Date(endMs).toISOString()}`,
      `took: ${tookLabel}`,
      "---",
      "",
      "Done.",
      "",
    ].join("\n");
    fs.writeFileSync(path.join(workDir, `${workId}.md`), detailMd);
    records.push({
      id:`rec-${i + 1}`,
      project:project.id,
      line:slug,
      work:workId,
      kind:e.kind || "build",
      scope:e.scope || "standard",
      agent:e.agent,
      preset:e.presetId,
      presetName:e.presetName,
      model:e.model,
      selectedModel:e.model,
      effort:e.effort || "",
      score:e.score ?? 4.5,
      at:new Date(startMs).toISOString(),
    });
  }
  const recDir = path.join(service.directory, "orchestrator");
  fs.mkdirSync(recDir, { recursive:true });
  fs.writeFileSync(path.join(recDir, "records.json"), JSON.stringify({ records }, null, 2));
  orchestrator.reload();
  service.states.delete(project.id);
}

test("role models keep the order the person set (finish times are shown, never used to reorder)", t => {
  const { service, orchestrator, project } = setupFixture(t);
  const opus = service.presets.add({ agent:"claude", name:"Claude Code · claude-opus-5-5 · high effort", model:"claude-opus-5-5", effort:"high" });
  const flash = service.presets.add({ agent:"dsh", name:"DeepSeek · deepseek-flash · medium effort", model:"deepseek-flash", effort:"medium" });
  const unmeasured = service.presets.add({ agent:"codex", name:"Codex · gpt-6.3-astra · medium effort", model:"gpt-6.3-astra", effort:"medium" });

  // Opus 5.5 is slow (median 13 min), DeepSeek Flash is fast (median 2 min).
  seedTimedWorks(service, orchestrator, project, [
    { agent:"claude", presetId:opus.id, presetName:opus.name, model:"claude-opus-5-5", effort:"high", kind:"build", scope:"standard", score:5.0, minutes:12 },
    { agent:"claude", presetId:opus.id, presetName:opus.name, model:"claude-opus-5-5", effort:"high", kind:"build", scope:"standard", score:5.0, minutes:14 },
    { agent:"claude", presetId:opus.id, presetName:opus.name, model:"claude-opus-5-5", effort:"high", kind:"build", scope:"standard", score:5.0, minutes:13 },
    { agent:"dsh", presetId:flash.id, presetName:flash.name, model:"deepseek-flash", effort:"medium", kind:"build", scope:"light", score:2.8, minutes:1.5 },
    { agent:"dsh", presetId:flash.id, presetName:flash.name, model:"deepseek-flash", effort:"medium", kind:"build", scope:"light", score:2.8, minutes:2.5 },
    { agent:"dsh", presetId:flash.id, presetName:flash.name, model:"deepseek-flash", effort:"medium", kind:"build", scope:"light", score:2.8, minutes:2.0 },
  ]);
  service.stateOf(project);

  const snap = service.workflows.setRoles({ roles:{ coding:[opus.id, unmeasured.id, flash.id] } });
  assert.deepEqual(snap.roles.coding, [opus.id, unmeasured.id, flash.id]);
  assert.deepEqual(service.workflows.getRoles().coding, [opus.id, unmeasured.id, flash.id]);
  assert.equal(snap.roleTimes.coding[flash.id], 2, "times are still measured for display");
  assert.equal(snap.roleTimes.coding[opus.id], 13);
  assert.equal(snap.roleTimes.coding[unmeasured.id], undefined);

  const pick = preferred => orchestrator.autoPreset(project, { text:"Build the billing export module", kind:"build", scope:"standard", role:"coding", preferredByRole:preferred });
  assert.equal(pick(service.workflows.getRoles()).id, opus.id, "the first model the person set starts, though slower");
  assert.equal(pick({ coding:[flash.id, opus.id] }).id, flash.id, "the caller's order is kept as given");

  const codingWf = service.workflows.get("coding");
  assert.equal(WorkflowRun.step1Preset(service, codingWf, {})?.id, opus.id);

  // Reordering is saved as given.
  service.workflows.setRoles({ roles:{ coding:[flash.id, opus.id, unmeasured.id] } });
  assert.deepEqual(service.workflows.getRoles().coding, [flash.id, opus.id, unmeasured.id]);
  assert.equal(WorkflowRun.step1Preset(service, codingWf, {})?.id, flash.id);
});

test("workflow steps take the first role model not running a job; when all are, the least busy, the earlier on a tie (and distinguish presets on the same runner)", t => {
  const { service, orchestrator, project } = setupFixture(t);
  const neon = service.presets.add({ agent:"antigravity", name:"Antigravity · gemini-4-neon · high effort", model:"gemini-4-neon", effort:"high" });
  const hydrogen = service.presets.add({ agent:"antigravity", name:"Antigravity · gemini-4-hydrogen · xhigh effort", model:"gemini-4-hydrogen", effort:"xhigh" });
  const opus = service.presets.add({ agent:"claude", name:"Claude Code · claude-opus-5-5 · high effort", model:"claude-opus-5-5", effort:"high" });

  seedTimedWorks(service, orchestrator, project, [
    { agent:"antigravity", presetId:neon.id, presetName:neon.name, model:"gemini-4-neon", effort:"high", kind:"build", scope:"standard", score:4.5, minutes:3 },
    { agent:"antigravity", presetId:neon.id, presetName:neon.name, model:"gemini-4-neon", effort:"high", kind:"build", scope:"standard", score:4.5, minutes:3 },
    { agent:"antigravity", presetId:hydrogen.id, presetName:hydrogen.name, model:"gemini-4-hydrogen", effort:"xhigh", kind:"build", scope:"standard", score:4.7, minutes:6 },
    { agent:"antigravity", presetId:hydrogen.id, presetName:hydrogen.name, model:"gemini-4-hydrogen", effort:"xhigh", kind:"build", scope:"standard", score:4.7, minutes:6 },
    { agent:"claude", presetId:opus.id, presetName:opus.name, model:"claude-opus-5-5", effort:"high", kind:"build", scope:"standard", score:4.9, minutes:10 },
    { agent:"claude", presetId:opus.id, presetName:opus.name, model:"claude-opus-5-5", effort:"high", kind:"build", scope:"standard", score:4.9, minutes:10 },
  ]);
  service.stateOf(project);
  service.workflows.setRoles({ roles:{ coding:[neon.id, hydrogen.id, opus.id] } });
  assert.deepEqual(service.workflows.getRoles().coding, [neon.id, hydrogen.id, opus.id]);

  const codingWf = service.workflows.get("coding");
  const buildStep = codingWf.workflow.steps[0];
  const runState = { id:codingWf.id, workflowRecord:codingWf, worksByStep:new Map(), detailByWorkId:new Map() };

  const addFakeRun = (slug, stepId, preset, extra = {}) => {
    const key = service.key(project, slug);
    service.stepPresets.set(`${key}:${stepId}`, preset.id);
    service.runs.set(key, { stepId, agent:preset.agent, presetId:preset.id, stopping:false, ...extra });
  };
  const both = (slug, expected, why) => {
    assert.equal(WorkflowRun.step1Preset(service, codingWf, {}, { project })?.id, expected, `Step 1: ${why}`);
    const pick = WorkflowRun.agentFor(service, project, slug, buildStep, runState);
    assert.equal(pick.preset?.id, expected, `Step 2+: ${why}`);
    assert.equal(pick.insteadOf, "", "spreading load never claims out of usage");
  };

  both("t0", neon.id, "nothing running → the first model");

  // 1 job on neon (plus an autopilotChoosing entry that must NOT count) -> hydrogen (same runner, another preset).
  addFakeRun("job-1", "work-1", neon);
  service.startingWorks.set(`${service.key(project, "job-choosing")}:work-1`, {
    stepId:"work-1", agent:neon.agent, presetId:neon.id, autopilotChoosing:true, stopping:false,
  });
  both("t1", hydrogen.id, "one job on neon → hydrogen");

  addFakeRun("job-2", "work-1", hydrogen);
  both("t2", opus.id, "neon and hydrogen each running one → opus");

  addFakeRun("job-3", "work-1", opus);
  both("t3", neon.id, "all running one → the first in the person's order");

  addFakeRun("job-4", "work-1", neon);
  both("t4", hydrogen.id, "neon 2, hydrogen 1, opus 1 → hydrogen, the earlier of the least busy");
});
