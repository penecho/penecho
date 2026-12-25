"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const { parseHTML } = require("../helpers/dom.js");
const F = require("../../modules/projects/format.js");
const Workflows = require("../../modules/workflows/workflows.js");
const WorkflowRun = require("../../modules/workflows/workflow-run.js");
const WorkflowVerdict = require("../../modules/workflows/workflow-verdict.js");
const WorkflowContext = require("../../modules/workflows/workflow-context.js");
const Autopilot = require("../../modules/workflows/autopilot.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { createProjectLines } = require("../../modules/lines/http.js");

const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check, what = "condition", timeoutMs = 12000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const val = await check();
    if (val) return val;
    await wait(20);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

function makeFixture(t, {
  models = [
    { agent:"claude", name:"Claude Opus", model:"claude-opus-4-6" },
    { agent:"codex", name:"Codex GPT-5", model:"gpt-5.3-codex" },
    { agent:"gemini", name:"Gemini Pro", model:"gemini-2.5-pro" },
  ],
  onCall = null,
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wf-v2-"));
  const directory = path.join(root, "state");
  const docsPath = path.join(root, "docs");
  fs.mkdirSync(directory, { recursive:true });
  fs.mkdirSync(docsPath, { recursive:true });

  const calls = [];
  const plans = [];
  let seq = 0;

  // Stand-in runner script: reads stdin prompt, prints stream-json events or --answer stdout.
  const runnerScript = path.join(root, "runner.cjs");
  fs.writeFileSync(runnerScript, `
const fs = require("node:fs");
const args = process.argv.slice(2);
const planPath = args[0];
const plan = JSON.parse(fs.readFileSync(planPath, "utf8"));
const say = o => console.log(JSON.stringify(o));
let raw = "";
process.stdin.on("data", d => raw += d).on("end", () => {
  let prompt = raw;
  if (plan.streamJsonInput) {
    const line = raw.split("\\n").find(Boolean) || "";
    try { prompt = JSON.parse(line).message.content.map(p => p.text || "").join(""); } catch {}
  }
  fs.writeFileSync(plan.promptFile, prompt);
  fs.writeFileSync(plan.envFile, JSON.stringify({
    hasOrchHelper: Boolean(process.env.PENECHO_ORCH_HELPER),
    orchLine: process.env.PENECHO_LINE || "",
  }));
  if (plan.reader) {
    if (plan.fail) { process.stderr.write("reader failed\\n"); process.exit(1); }
    process.stdout.write(plan.reply === undefined ? "{}" : plan.reply);
    process.exit(0);
  }
  const sid = plan.resume || plan.session;
  const usage = plan.usage || { input_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 20 };
  setTimeout(() => {
    if (plan.error) {
      process.stderr.write((plan.stderr || "Fixture error: step failed") + "\\n");
      process.exit(1);
    }
    if (plan.limit) {
      process.stderr.write("You've hit your usage limit. Try again at 11:59 PM.\\n");
      process.exit(1);
    }
    const text = plan.result || "Done.";
    say({ type:"system", subtype:"init", session_id:sid, model:plan.model || "fixture" });
    say({ type:"assistant", message:{ id:plan.promptFile, model:plan.model || "fixture", usage, content:[{ type:"text", text }] } });
    say({ type:"result", subtype:"success", session_id:sid, is_error:false, result:text });
    process.exit(0);
  }, plan.delay || 12);
});
`);

  let activeHandler = onCall;
  const makeAgent = id => ({
    name:id,
    mono:id.slice(0, 2).toUpperCase(),
    color:"#2563eb",
    role:"Build",
    resolve:() => ({ command:process.execPath, prefixArgs:[runnerScript] }),
    command:(launch, opts = {}) => {
      const idx = ++seq;
      const promptFile = path.join(root, `prompt-${idx}.txt`);
      const envFile = path.join(root, `env-${idx}.json`);
      const planFile = path.join(root, `plan-${idx}.json`);
      const ctx = {
        idx,
        reader:false,
        agent:id,
        model:opts.model || id,
        effort:opts.effort || "",
        resume:opts.resume || "",
        name:opts.name || "",
        workdir:opts.workdir || "",
        prompt:() => (fs.existsSync(promptFile) ? fs.readFileSync(promptFile, "utf8") : ""),
        env:() => (fs.existsSync(envFile) ? JSON.parse(fs.readFileSync(envFile, "utf8")) : {}),
      };
      const spec = (typeof activeHandler === "function" ? activeHandler(ctx) : null) || plans.shift() || {};
      const planObj = {
        reader:false,
        streamJsonInput:false,
        session:`sess-${id}-${idx}`,
        resume:opts.resume || "",
        model:opts.model || id,
        promptFile,
        envFile,
        ...spec,
      };
      fs.writeFileSync(planFile, JSON.stringify(planObj));
      calls.push({ ...ctx, plan:planObj });
      return { command:launch.command, args:[...launch.prefixArgs, planFile], cwd:opts.workdir };
    },
    answer:(launch, opts = {}) => {
      const idx = ++seq;
      const promptFile = path.join(root, `prompt-${idx}.txt`);
      const envFile = path.join(root, `env-${idx}.json`);
      const planFile = path.join(root, `plan-${idx}.json`);
      const ctx = {
        idx,
        reader:true,
        agent:id,
        model:opts.model || id,
        prompt:() => (fs.existsSync(promptFile) ? fs.readFileSync(promptFile, "utf8") : ""),
        env:() => (fs.existsSync(envFile) ? JSON.parse(fs.readFileSync(envFile, "utf8")) : {}),
      };
      const spec = (typeof activeHandler === "function" ? activeHandler(ctx) : null) || plans.shift() || {};
      const planObj = {
        reader:true,
        promptFile,
        envFile,
        reply:JSON.stringify({ workflow:null, category:"build", difficulty:"common" }),
        ...spec,
      };
      fs.writeFileSync(planFile, JSON.stringify(planObj));
      calls.push({ ...ctx, plan:planObj });
      return { command:launch.command, args:[...launch.prefixArgs, planFile] };
    },
  });

  const extraAgents = {};
  for (const m of models) extraAgents[m.agent] = makeAgent(m.agent);
  const agents = createAgents({ env:{ PATH:"" }, extra:extraAgents });

  function buildLines() {
    return createProjectLines({
      directory,
      agents,
      serviceOptions:{ autoWatch:false },
      authorizeRead:() => null,
      authorizeWrite:() => null,
      isThisComputer:() => true,
      readJson:() => Promise.resolve({}),
      send:(res, code, data) => { res.writeHead(code, { "content-type":"application/json" }); res.end(JSON.stringify(data)); },
    });
  }

  let lines = buildLines();
  lines.service.drawEnv = () => ({ PENECHO_DRAW_URL:"http://127.0.0.1:19999/api/draw" });
  let project = lines.service.store.create({ name:"V2 Test", docsPath });
  project.defaultAgent = models[0].agent;
  project.follow = false;

  const presets = models.map(m => lines.service.presets.add({
    agent:m.agent,
    name:m.name,
    model:m.model,
    effort:m.effort || "high",
    available:true,
    showInPicker:true,
    allowDelegation:true,
  }));

  const rows = presets.map((p, i) => ({
    id:p.id,
    name:p.name,
    agent:p.agent,
    points:88 - i * 2,
    minutes:2 + i * 2,
    out:"",
  }));
  lines.orchestrator.readerRows = () => rows;

  t.after(async () => {
    try { await lines.close(); } catch {}
    fs.rmSync(root, { recursive:true, force:true });
  });

  const doc = slug => F.parseLine(lines.service.readDoc(project, slug));
  const detail = (slug, stepId) => {
    const rel = F.detailPath(slug, stepId);
    const text = lines.service.store.readText(project, rel).text;
    return { text, front:F.splitFront(text).front, result:F.resultOf(F.sectionText(text, "Result")).text };
  };
  const rest = (slug, ms = 12000) => until(() => {
    const d = doc(slug);
    const held = lines.service.heldWorks(project, slug).length;
    const starting = lines.service.startingWorks.size;
    return !held && !starting && !["working", "not-started"].includes(d.status) && d;
  }, `Line ${slug} to settle`, ms);

  const restart = () => {
    lines.close();
    lines = buildLines();
    lines.service.drawEnv = () => ({ PENECHO_DRAW_URL:"http://127.0.0.1:19999/api/draw" });
    lines.orchestrator.readerRows = () => rows;
    project = lines.service.store.projects[0];
    return lines;
  };

  return {
    get lines() { return lines; },
    get service() { return lines.service; },
    get orchestrator() { return lines.orchestrator; },
    get project() { return project; },
    presets,
    calls,
    plans,
    setHandler:fn => { activeHandler = fn; },
    readers:() => calls.filter(c => c.reader),
    works:() => calls.filter(c => !c.reader),
    doc,
    detail,
    rest,
    restart,
    root,
    directory,
    docsPath,
  };
}

// =========================================================================
// Gate 1: Format 2 parser, serializer, limits, custom-first selectForAgent
// =========================================================================
test("Gate 1: format 2 schema, validation, serialization round-trip, custom-first selectForAgent, and verdict fence-safety", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wf-v2-g1-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const store = Workflows.createWorkflows({ directory:dir });
  const views = store.views();

  // Verify shipped v2 workflows & untouched format:1 large-feature; round-table is removed.
  const goalLoop = store.get("goal-loop");
  const featureDev = store.get("feature-dev");
  const largeFeat = store.get("large-feature");
  assert.equal(store.get("round-table"), null, "round-table shipped workflow removed");
  assert.equal(goalLoop.workflow.format, 2);
  assert.equal(featureDev.workflow.format, 2);
  assert.equal(largeFeat.workflow.format, 1, "large-feature stays format: 1 untouched");

  // Loop AST structure checks.
  assert.ok(goalLoop.workflow.blocks.some(b => b.kind === "loop" && b.until?.kind === "checks"));
  const verifyStep = goalLoop.workflow.steps.find(s => s.id === "verify");
  assert.equal(verifyStep.verdict, "checklist", "verdict auto-defaults to checklist when referenced by checks pass");
  const workStep = goalLoop.workflow.steps.find(s => s.id === "work");
  assert.equal(workStep.continues, "self");

  // Round-trip serializeWorkflow -> parse() for shipped v2 workflows.
  for (const rec of [goalLoop, featureDev]) {
    const md = Workflows.serializeWorkflow(rec.workflow);
    const reparsed = Workflows.parse(md);
    assert.equal(reparsed.ok, true, `${rec.id} round-trip failed: ${JSON.stringify(reparsed.errors)}`);
    assert.equal(reparsed.workflow.format, 2);
    assert.equal(reparsed.workflow.steps.length, rec.workflow.steps.length);
    assert.equal(reparsed.workflow.blocks.length, rec.workflow.blocks.length);
    // Bundle export keeps outer format === 1 and validates cleanly.
    const bundle = store.exportBundle(rec.id);
    assert.equal(bundle.format, 1);
    assert.equal(Workflows.validateBundle(bundle).ok, true);
  }

  // Validation rejections: format: 3, type: panel, nested loop, continues: self outside loop, > 16 steps, max runs > 32.
  const mkV2 = (fmExtra, body) => `---\nformat: 2\nid: test-v2\nname: Test V2\nversion: 1.0.0\ndescription: Desc.\nnot for: Other.\n${fmExtra}---\n\n${body}`;
  const panelParsed = Workflows.parse(mkV2("", "## Step 1 · Panel\n- id: discuss\n- type: panel\n\nDebate.\n"));
  assert.equal(panelParsed.ok, false, "type: panel rejected");
  assert.equal(
    panelParsed.errors[0].message,
    'Step "discuss" type "panel" is no longer supported; use normal/auto steps and let the agent open Subtasks when needed.',
  );
  assert.equal(Workflows.parse(mkV2("", "## Step 1 · A\n- id: a\n- type: normal\n- role: coding\n\nGo.\n").replace("format: 2", "format: 3")).workflow.needsNewer, true);
  assert.equal(Workflows.parse(mkV2("", "## Step 1 · A\n- id: a\n- type: normal\n- role: coding\n- continues: self\n\nGo.\n")).ok, false, "continues: self outside loop rejected");
  assert.equal(Workflows.parse(mkV2("max runs: 33\n", "## Step 1 · A\n- id: a\n- type: normal\n- role: coding\n\nGo.\n")).ok, false, "max runs > 32 rejected");
  const seventeen = Array.from({ length:17 }, (_, i) => `## Step ${i + 1} · S${i + 1}\n- id: s${i + 1}\n- type: normal\n- role: coding\n\nDo ${i + 1}.\n`).join("\n");
  assert.equal(Workflows.parse(mkV2("", seventeen)).ok, false, "> 16 steps rejected");
  const nestedLoop = `## Loop · Outer\n- id: outer\n- until: rev checks pass\n- max rounds: 2\n\n### Step 1 · A\n- id: a\n- type: normal\n- role: coding\n\nDo.\n\n### Loop · Inner\n- id: inner\n\n### Step 2 · Rev\n- id: rev\n- type: review\n- role: review\n- checks: a\n- verdict: checklist\n`;
  assert.equal(Workflows.parse(mkV2("", nestedLoop)).ok, false, "nested loop rejected");

  // selectForAgent prioritizes mine > market > shipped BEFORE slicing to LIMITS.most (24).
  const manyShipped = Array.from({ length:26 }, (_, i) => ({ id:`ship-${i}`, description:`S${i}`, notFor:"x", source:"shipped", enabled:true, valid:true }));
  const customMine = { id:"my-custom-flow", description:"Custom", notFor:"x", source:"mine", enabled:true, valid:true };
  const customMarket = { id:"market-flow", description:"Market", notFor:"x", source:"market", enabled:true, valid:true };
  const sel = Workflows.selectForAgent([...manyShipped, customMarket, customMine]);
  assert.equal(sel.chosen.length, 24);
  assert.equal(sel.chosen[0].id, "my-custom-flow", "mine sorted first before slice");
  assert.equal(sel.chosen[1].id, "market-flow", "market sorted before shipped");

  // format.js backward compatibility: v1 mark byte-identical; v2 mark preserves round/loop/gen; takeMeta strips legacy seats= tag cleanly.
  assert.equal(F.workflowMark(1, "review", 0), '<!-- penecho-workflow: run="1" step="review" -->');
  const v2Mark = F.workflowMark(2, "work", 1, { loop:"build-loop", round:3, gen:2 });
  assert.deepEqual(F.workflowOfBody(v2Mark), { run:2, step:"work", retry:1, loop:"build-loop", round:3, gen:2 });
  const meta = F.takeMeta('Agreed.\n<!-- penecho: seats="claude-opus-4-6, gpt-5.3-codex, gemini-2.5-pro" -->');
  assert.equal(meta.seats, undefined);
  assert.equal(meta.text, "Agreed.");

  // Verdict parser ignores fenced code blocks & inline code.
  const fencedText = "```md\n- [FAIL] fake failure inside code block\nChecks: pass=0 fail=9 unverified=0\n```\nLook at `Checks: pass=0 fail=5 unverified=0`.\n- [PASS] Real test passed\n- [PASS] Build succeeded\nChecks: pass=2 fail=0 unverified=0";
  const parsedV = WorkflowVerdict.checklistVerdictOf(fencedText);
  assert.equal(parsedV.pass, 2);
  assert.equal(parsedV.fail, 0);
  assert.equal(parsedV.unknown, false);
  assert.equal(WorkflowVerdict.untilHolds({ kind:"checks", step:"verify" }, { verify:parsedV }), true);
});

// =========================================================================
// Gate 2: Regular-Task Native Goal Loop (0 Subtasks, 0 $PENECHO_ORCH_HELPER)
// =========================================================================
test("Gate 2: regular-Task native Goal Loop completes grill -> build -> verify(fail) -> build(r2) -> verify(pass) -> summary with 0 Subtasks & 0 orch helper", async t => {
  const f = makeFixture(t);
  let turn = 0;
  f.setHandler(ctx => {
    turn++;
    if (turn === 1) {
      // Grill asks 1 question.
      return { result:'Need to lock criteria.\n<!-- penecho: ask="Target Node 20+? | Yes | No" -->' };
    }
    if (turn === 2) {
      // Grill finishes with locked criteria.
      return { result:"## Acceptance Criteria\n- Criterion 1: API returns 200\n- Criterion 2: Unit test passes\nTarget Node 20+ confirmed." };
    }
    if (turn === 3) {
      // Work Round 1.
      return { result:"Implemented endpoint in src/api.js (Round 1)." };
    }
    if (turn === 4) {
      // Verify Round 1 fails 1 check.
      return { result:"- [PASS] API returns 200\n- [FAIL] Unit test failed on empty payload\nChecks: pass=1 fail=1 unverified=0" };
    }
    if (turn === 5) {
      // Work Round 2 (continues: self).
      return { result:"Fixed empty payload guard in src/api.js and re-ran tests (Round 2)." };
    }
    if (turn === 6) {
      // Verify Round 2 passes.
      return { result:"- [PASS] API returns 200\n- [PASS] Unit test passes including empty payload\nChecks: pass=2 fail=0 unverified=0" };
    }
    // Post-loop Summary.
    return { result:"Final Goal Loop summary: all 2 criteria verified across 2 rounds." };
  });

  const made = await f.service.request(f.project, {
    text:"Add health endpoint with tests",
    topic:"new",
    preset:f.presets[0].id,
    workflow:"goal-loop",
  });
  const slug = made.slug;

  // Wait for Grill Q1.
  await until(() => !f.service.heldWorks(f.project, slug).length && f.service.lineQuestionsState(f.project, slug, f.doc(slug)).allQuestions.length === 1, "Grill question");
  // Verify Step 1 inline injection & frozen wf-run-1.md!
  assert.match(f.calls[0].prompt(), /The person chose the workflow "goal-loop"/i);
  assert.match(f.calls[0].prompt(), /## Step 1 · Define done/i, "Step 1 brief inlined without file read");
  const frozenPath = path.join(f.docsPath, "works", slug, "wf-run-1.md");
  assert.ok(fs.existsSync(frozenPath), "wf-run-1.md frozen snapshot created at run start");

  // Mid-run edit to live catalog must NOT corrupt active run (frozen wf-run-1.md wins).
  const origDetail = f.service.workflows.detail("goal-loop").workflow;
  f.service.workflows.save("goal-loop", {
    files:origDetail.files.map(file => file.path === "workflow.md" ? { ...file, text:file.text.replace("max rounds: 4", "max rounds: 1") } : file),
  });

  // Answer Grill Q1 -> rest of Goal Loop runs automatically to completion!
  const q1 = f.service.lineQuestionsState(f.project, slug, f.doc(slug)).allQuestions[0];
  await f.service.answer(f.project, slug, q1.id, "Yes");

  const finalDoc = await f.rest(slug);
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(f.works().length, 6, "Grill(2) + Round1(work+verify) + Round2(work+verify) = 6 works");
  assert.equal(f.readers().length, 0, "regular Task never invokes Autopilot reader");

  // 0 Subtasks & 0 $PENECHO_ORCH_HELPER across ALL 6 works!
  assert.equal(f.service.childLinesOf(f.project, slug).length, 0, "0 Subtasks created");
  for (const c of f.works()) {
    assert.equal(c.env().hasOrchHelper, false, `Work #${c.idx} received no $PENECHO_ORCH_HELPER`);
  }

  // Work Round 2 continued Work Round 1's session (continues: self).
  assert.equal(f.calls[4].resume, f.calls[2].plan.session, "Work Round 2 resumed Work Round 1's exact session");
  assert.match(f.calls[4].prompt(), /Round 2/, "Work Round 2 prompt includes round header");
  assert.match(f.calls[4].prompt(), /Unit test failed on empty payload/, "Work Round 2 receives Round 1 verify findings");

  // Final state reflects frozen maxRounds: 4 and completed Round 2.
  const runState = WorkflowRun.stateOf(finalDoc, { service:f.service, project:f.project, slug });
  assert.equal(runState.state, "done");
  assert.equal(runState.loopState.round, 2);
  assert.equal(runState.loopState.maxRounds, 4, "frozen wf-run-1.md kept original max rounds: 4 despite mid-run edit");
});

// =========================================================================
// Gate 3: Multi-Turn Grill Inheritance (3 consecutive answers via service.answer)
// =========================================================================
test("Gate 3: 3-turn Grill carryOn chain preserves workflow step, run, original Ask, and all Decided by you answers", async t => {
  const f = makeFixture(t);
  let turn = 0;
  f.setHandler(() => {
    turn++;
    if (turn === 1) return { result:'Q1?\n<!-- penecho: ask="Database? | Postgres | SQLite" -->' };
    if (turn === 2) return { result:'Q2?\n<!-- penecho: ask="Auth? | OAuth | API Key" -->' };
    if (turn === 3) return { result:'Q3?\n<!-- penecho: ask="Deploy? | Fly | Docker" -->' };
    if (turn === 4) return { result:"All 3 decisions locked: Postgres, OAuth, Docker." };
    if (turn === 5) return { result:"Built the service per locked criteria." };
    if (turn === 6) return { result:"- [PASS] All criteria met\nChecks: pass=1 fail=0 unverified=0" };
    return { result:"Done summary." };
  });

  const made = await f.service.request(f.project, {
    text:"Build a billing webhook processor",
    topic:"new",
    preset:f.presets[0].id,
    workflow:"goal-loop",
  });
  const slug = made.slug;

  for (const pick of ["Postgres", "OAuth", "Docker"]) {
    await until(() => !f.service.heldWorks(f.project, slug).length && f.service.lineQuestionsState(f.project, slug, f.doc(slug)).allQuestions.length > 0, `Grill question before ${pick}`);
    const q = f.service.lineQuestionsState(f.project, slug, f.doc(slug)).allQuestions[0];
    await f.service.answer(f.project, slug, q.id, pick);
  }

  const finalDoc = await f.rest(slug);
  assert.equal(finalDoc.front["workflow state"], "done");
  const allWorks = finalDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(allWorks.length, 6, "4 Grill turns + Work + Verify");

  // All 4 Grill works preserved workflow step=criteria & workflow run=1.
  for (let i = 0; i < 4; i++) {
    const det = f.detail(slug, allWorks[i].id);
    assert.equal(det.front["workflow step"], "criteria", `Grill turn ${i + 1} kept workflow step=criteria`);
    assert.equal(det.front["workflow run"], "1", `Grill turn ${i + 1} kept workflow run=1`);
  }

  // Downstream Build Work (calls[4]) received original Ask AND all 3 decisions inside <criteria>!
  const buildPrompt = f.calls[4].prompt();
  assert.match(buildPrompt, /Build a billing webhook processor/, "original Ask preserved");
  assert.match(buildPrompt, /<criteria>/);
  assert.match(buildPrompt, /Postgres/);
  assert.match(buildPrompt, /OAuth/);
  assert.match(buildPrompt, /Docker/);
});

// =========================================================================
// Gate 4: Zero-Loss Large Evidence (>8 KB sentinel) & KEEP_TOKENS Switch
// =========================================================================
test("Gate 4: resumedSession === true sends delta-only; resumedSession === false sends full verbatim reset packet preserving >8 KB sentinel without duplicate history", async t => {
  const f = makeFixture(t);
  // Pin the build role to Claude: this test is about the session reset at Claude's 80k limit, not about which agent is chosen.
  f.service.workflows.setRoles({ roles:{ coding:[f.presets[0].id] } });
  const SENTINEL = "MID_OUTPUT_SENTINEL_AT_9KB_VERIFY_TOKEN_42";
  const bigReviewFail = [
    "Detailed review findings:",
    "A".repeat(8600),
    `- [FAIL] Critical check failed: ${SENTINEL}`,
    "B".repeat(1200),
    "- [PASS] Basic lint passed",
    "Checks: pass=1 fail=1 unverified=0",
  ].join("\n");

  const runLoopCase = async (forceReset) => {
    f.calls.length = 0;
    let stepTurn = 0;
    f.setHandler(() => {
      stepTurn++;
      if (stepTurn === 1) return { result:"Criteria: handle large logs cleanly." };
      if (stepTurn === 2) {
        return {
          result:"Implemented Round 1.",
          // Exceed Claude KEEP_TOKENS (80k) when forceReset=true so TaskContext triggers session reset!
          usage:forceReset
            ? { input_tokens:95000, cache_read_input_tokens:0, cache_creation_input_tokens:0, output_tokens:2000 }
            : { input_tokens:1200, cache_read_input_tokens:0, cache_creation_input_tokens:0, output_tokens:300 },
        };
      }
      if (stepTurn === 3) return { result:bigReviewFail };
      if (stepTurn === 4) return { result:"Fixed sentinel issue in Round 2." };
      if (stepTurn === 5) return { result:"- [PASS] All checks pass\nChecks: pass=2 fail=0 unverified=0" };
      return { result:"Summary done." };
    });

    const made = await f.service.request(f.project, {
      text:"ORIGINAL_REQUEST_SENTINEL_XYZ",
      topic:"new",
      preset:f.presets[0].id,
      workflow:"goal-loop",
    });
    await f.rest(made.slug);
    return { slug:made.slug, r2Call:f.calls[3], r1Call:f.calls[1] };
  };

  // Case A: Warm session (resumedSession === true) -> delta-only prompt!
  const warm = await runLoopCase(false);
  assert.equal(warm.r2Call.resume, warm.r1Call.plan.session, "warm session resumed");
  const warmPrompt = warm.r2Call.prompt();
  assert.match(warmPrompt, /Round 2/);
  assert.match(warmPrompt, new RegExp(SENTINEL), "verbatim >8 KB sentinel present in delta prompt");
  assert.doesNotMatch(warmPrompt, /<criteria>/, "delta-only prompt omits duplicated <criteria>");
  assert.doesNotMatch(warmPrompt, /Previous result\nSource:/, "no duplicate historicalPacket");

  // Case B: Context >= KEEP_TOKENS -> fresh session (resumedSession === false) -> full verbatim reset packet!
  const reset = await runLoopCase(true);
  assert.equal(reset.r2Call.resume, "", "session reset when tokens >= KEEP_TOKENS");
  const resetPrompt = reset.r2Call.prompt();
  assert.match(resetPrompt, /ORIGINAL_REQUEST_SENTINEL_XYZ/, "full reset includes original request");
  assert.match(resetPrompt, /<criteria>/, "full reset includes pinned <criteria>");
  assert.match(resetPrompt, new RegExp(SENTINEL), "full reset preserves verbatim >8 KB sentinel");
  assert.match(resetPrompt, /<loop-ledger>/, "full reset includes 1-line Loop Ledger");
  assert.match(resetPrompt, /work-\d+\.md/, "full reset includes Round 1 Work file pointer");
  assert.doesNotMatch(resetPrompt, /Previous result\nSource:/, "historicalPacket Previous result suppressed on v2 workflow step");
});

// =========================================================================
// Gate 5: Removed type: panel Rejection & Safe Historical round-table@2.0.0 Reads
// =========================================================================
test("Gate 5: type: panel is rejected on save, while historical round-table@2.0.0 Tasks with workflow panel/seat metadata parse and render read-only without spawning seats", async t => {
  const f = makeFixture(t);
  const legacyFrozen = [
    "---",
    "format: 2",
    "id: round-table",
    "name: Round Table",
    "version: 2.0.0",
    "description: Historical multi-model panel discussion.",
    "not for: Simple tasks.",
    "---",
    "",
    "# Round Table",
    "",
    "## Step 1 · Frame",
    "- id: frame",
    "- type: grill",
    "- role: planning",
    "",
    "Frame the topic.",
    "",
    "## Step 2 · Discuss",
    "- id: discuss",
    "- type: panel",
    "",
    "Discuss.",
    "",
    "## Step 3 · Synthesize",
    "- id: synthesize",
    "- type: normal",
    "- role: planning",
    "- inputs: discuss",
    "",
    "Synthesize.",
  ].join("\n");

  // 1. Saving a workflow with type: panel fails with explicit unsupported message.
  assert.throws(
    () => f.service.workflows.save("round-table", { files:[{ path:"workflow.md", text:legacyFrozen }] }),
    err => err.code === "INVALID_WORKFLOW" && err.message === 'Step "discuss" type "panel" is no longer supported; use normal/auto steps and let the agent open Subtasks when needed.',
  );

  // 2. Historical completed round-table@2.0.0 Task with workflow panel/seat frontmatter and legacy PANEL_MARK parses & renders cleanly.
  const slug = "historical-rt";
  f.service.writeDoc(f.project, slug, [
    "---",
    "id: PE-HIST-1",
    "status: done",
    "who: @claude",
    "created: 2026-12-10 10:00",
    "workflow: round-table@2.0.0",
    "workflow run: 1",
    "workflow state: done",
    "workflow panel: 1/discuss/1/2",
    "workflow seat: s1",
    "---",
    "",
    "# Historical Round Table",
    "",
    "## Ask · 2026-12-10 10:00",
    '<!-- penecho-panel: run="1" step="discuss" loopRound="1" round="1" seat="s1" attempt="1" gen="1" -->',
    "Should we use SQLite or Postgres?",
    "",
    "## [x] Work 1 · @claude · 1 min",
    "[Details](../works/historical-rt/work-1.md)",
    "",
    "Final synthesis: use SQLite locally.",
    "",
  ].join("\n"));
  f.service.store.writeText(f.project, WorkflowRun.frozenDefPath(slug, 1), `${legacyFrozen}\n`);
  f.service.store.writeText(f.project, F.detailPath(slug, "work-1"), "---\nworkflow id: round-table\nworkflow run: 1\nworkflow step: synthesize\n---\n\n## Result\n\n<!-- result -->\nFinal synthesis: use SQLite locally.\n<!-- /result -->\n");

  const parsed = f.doc(slug);
  assert.equal(parsed.front.workflow, "round-table@2.0.0");
  assert.equal(parsed.front["workflow panel"], "1/discuss/1/2");
  assert.equal(parsed.front["workflow seat"], "s1");
  assert.equal(parsed.asks[0].text, "Should we use SQLite or Postgres?");

  const state = WorkflowRun.stateOf(parsed, { service:f.service, project:f.project, slug });
  assert.ok(state);
  assert.equal(state.id, "round-table");
  assert.equal(state.state, "done");
  assert.equal(state.mainResultStepId, "work-1");
  assert.equal(f.service.childLinesOf(f.project, slug).length, 0, "no seats spawned");

  // 3. Even if a legacy historical Task had workflow state: running with a panel step next, due() stops it cleanly with 0 seats spawned.
  const activeSlug = "historical-rt-running";
  f.service.writeDoc(f.project, activeSlug, [
    "---",
    "id: PE-HIST-2",
    "status: working",
    "who: @claude",
    "created: 2026-12-10 10:00",
    "workflow: round-table@2.0.0",
    "workflow run: 1",
    "workflow state: running",
    "workflow skip: frame",
    "workflow panel: 1/discuss/1/2",
    "---",
    "",
    "# Unfinished Historical Round Table",
    "",
    "## Ask · 2026-12-10 10:00",
    "Should we use SQLite or Postgres?",
    "",
  ].join("\n"));
  f.service.store.writeText(f.project, WorkflowRun.frozenDefPath(activeSlug, 1), `${legacyFrozen}\n`);
  await WorkflowRun.reconcileActiveWorkflows(f.service);
  assert.equal(f.works().length, 0, "reconcileActiveWorkflows spawns 0 runs for legacy panel tasks");
  const acted = await WorkflowRun.due(f.service, f.project, activeSlug, f.doc(activeSlug));
  assert.equal(acted, false);
  assert.equal(f.doc(activeSlug).front["workflow state"], "stopped");
  assert.equal(f.service.childLinesOf(f.project, activeSlug).length, 0, "0 panel seat Subtasks spawned");
});

// =========================================================================
// Gate 6: Fail-Closed Verdict, Stale-Attempt Fence, Malformed Retry & Pause/Resume
// =========================================================================
test("Gate 6: fail-closed verdicts, stale checkedWork rejection, 1-shot malformed retry -> pause -> workflow-resume-loop", async t => {
  // Unit assertions for fail-closed checks & stale-attempt fence.
  const contradictory = WorkflowVerdict.checklistVerdictOf("- [PASS] Lint\n- [FAIL] Tests broke\nChecks: pass=1 fail=0 unverified=0");
  assert.equal(contradictory.unknown, true, "contradictory Checks vs body [FAIL] rejected");
  assert.equal(WorkflowVerdict.untilHolds({ kind:"checks", step:"v" }, { v:contradictory }), false);

  const zeroPass = WorkflowVerdict.checklistVerdictOf("Checks: pass=0 fail=0 unverified=0");
  assert.equal(WorkflowVerdict.untilHolds({ kind:"checks", step:"v" }, { v:zeroPass }), false, "zero pass rejected");

  const blocked = WorkflowVerdict.checklistVerdictOf("- [PASS] Lint\n- [BLOCKED] Need prod creds\nBlocked: Need prod creds\nChecks: pass=1 fail=0 unverified=0 blocked=1");
  assert.equal(WorkflowVerdict.isBlockedVerdict(blocked), true);
  assert.equal(WorkflowVerdict.untilHolds({ kind:"checks", step:"v" }, { v:blocked }), false);

  const cleanPass = WorkflowVerdict.checklistVerdictOf("- [PASS] Lint\n- [PASS] Tests\nChecks: pass=2 fail=0 unverified=0");
  assert.equal(WorkflowVerdict.untilHolds({ kind:"checks", step:"v" }, { v:cleanPass }, { expectedCheckedWork:"work-4", actualCheckedWork:"work-2" }), false, "stale checkedWork rejected");
  assert.equal(WorkflowVerdict.untilHolds({ kind:"checks", step:"v" }, { v:cleanPass }, { expectedCheckedWork:"work-4", actualCheckedWork:"work-4" }), true);

  // End-to-end: malformed verify -> 1 format retry (still malformed) -> paused -> workflow-resume-loop -> pass!
  const f = makeFixture(t);
  let turn = 0;
  f.setHandler(() => {
    turn++;
    if (turn === 1) return { result:"Criteria: endpoint works." };
    if (turn === 2) return { result:"Round 1 implementation." };
    if (turn === 3) return { result:"Looks pretty decent overall!" }; // Malformed #1 (no Checks: line)
    if (turn === 4) return { result:"Still looks okay to me." };     // Malformed retry #2 -> pause!
    if (turn === 5) return { result:"Round 2 polished implementation." };
    if (turn === 6) return { result:"- [PASS] Endpoint works\nChecks: pass=1 fail=0 unverified=0" };
    return { result:"Final summary after resume." };
  });

  const made = await f.service.request(f.project, {
    text:"Build webhook handler",
    topic:"new",
    preset:f.presets[0].id,
    workflow:"goal-loop",
  });
  const slug = made.slug;

  const pausedDoc = await f.rest(slug);
  assert.equal(pausedDoc.front["workflow state"], "paused", "fail-closed paused after 1 malformed retry");
  assert.equal(f.works().length, 4, "Grill + Work R1 + Verify R1 + 1 malformed retry");

  // Resume via workflow-resume-loop HTTP/Service action (+2 rounds).
  const resumed = await f.service.act(f.project, slug, "workflow-resume-loop", { extraRounds:2 });
  assert.equal(resumed.ok, true);
  const doneDoc = await f.rest(slug);
  assert.equal(doneDoc.front["workflow state"], "done", "workflow completed after workflow-resume-loop");
  assert.equal(f.works().length, 6, "Work R2 + Verify R2 (pass) completed");
});

// =========================================================================
// Gate 7: Regular-Task orchestrator works: yes Isolation
// =========================================================================
test("Gate 7: regular Task with normal & auto steps isolates $PENECHO_ORCH_HELPER to auto only and runs 0 Autopilot readers on follow-ups", async t => {
  const f = makeFixture(t);
  // Save a custom format: 2 workflow with normal -> normal -> auto.
  const customMd = [
    "---",
    "format: 2",
    "id: isolation-check",
    "name: Isolation check",
    "version: 1.0.0",
    "description: Verify normal and auto step helper isolation.",
    "not for: General use.",
    "author: Test",
    "max runs: 12",
    "---",
    "",
    "# Isolation check",
    "",
    "## Step 1 · Prep",
    "- id: prep",
    "- type: normal",
    "- role: coding",
    "",
    "Prepare context.",
    "",
    "## Step 2 · Plan",
    "- id: plan",
    "- type: normal",
    "- role: planning",
    "- inputs: prep",
    "",
    "Plan work.",
    "",
    "## Step 3 · Auto fan-out",
    "- id: dispatch",
    "- type: auto",
    "- role: coding",
    "- inputs: plan",
    "",
    "Coordinate finish.",
    "",
  ].join("\n");
  f.service.workflows.save("isolation-check", { files:[{ path:"workflow.md", text:customMd }] });

  f.setHandler(ctx => ({ result:`Completed ${ctx.name || "step"} on ${ctx.model}.` }));

  const made = await f.service.request(f.project, {
    text:"Check isolation",
    topic:"new",
    preset:f.presets[0].id,
    workflow:"isolation-check",
  });
  const slug = made.slug;
  const doneDoc = await f.rest(slug);
  assert.equal(doneDoc.front["workflow state"], "done");

  // Front matter stamped orchestrator works: yes, NOT orchestrator: yes!
  assert.equal(doneDoc.front[F.ORCH_WORKS], "yes");
  assert.equal(doneDoc.front.orchestrator, undefined);
  assert.equal(F.orchestratorHost(doneDoc.front), true);
  assert.equal(F.isAutopilotLine(doneDoc.front), false);
  assert.equal(Autopilot.appliesTo(doneDoc), false);

  // Inspect $PENECHO_ORCH_HELPER per step: Step 1 & Step 2 (normal) = false, Step 3 (auto) = true!
  const parentCalls = f.works();
  assert.equal(parentCalls.length, 3, "Prep + Plan + Auto step ran on parent");
  assert.equal(parentCalls[0].env().hasOrchHelper, false, "Step 1 (normal) does NOT receive $PENECHO_ORCH_HELPER");
  assert.equal(parentCalls[1].env().hasOrchHelper, false, "Step 2 (normal) does NOT receive $PENECHO_ORCH_HELPER");
  assert.equal(parentCalls[2].env().hasOrchHelper, true, "Step 3 (auto) DOES receive $PENECHO_ORCH_HELPER");

  // Follow-up plain Ask on the same regular Task triggers 0 Autopilot reader calls!
  await f.service.act(f.project, slug, "feedback", { text:"Now summarize in two bullets" });
  await f.rest(slug);
  assert.equal(f.readers().length, 0, "regular Task with orchestrator works: yes never invokes Autopilot reader");
});

// =========================================================================
// Gate 8: Unified Regular-Task Error Failover & Restart Reconciliation
// =========================================================================
test("Gate 8: regular-Task mid-loop error failover preserves progress, and simulated restart reconciles mid-loop cleanly", async t => {
  // Part A: Regular-Task mid-loop error failover with saved progress.
  const f = makeFixture(t);
  let workR1Failed = false;
  let turn = 0;
  f.setHandler(ctx => {
    turn++;
    if (turn === 1) return { result:"Criteria: cache works." };
    if (turn === 2 && !workR1Failed) {
      workR1Failed = true;
      return { error:true, stderr:"Crash on first preset during work step" };
    }
    if (turn === 3) return { result:"Completed work after failover onto second preset." };
    if (turn === 4) return { result:"- [PASS] Cache works\nChecks: pass=1 fail=0 unverified=0" };
    return { result:"All done." };
  });

  const made = await f.service.request(f.project, {
    text:"Add LRU cache",
    topic:"new",
    preset:f.presets[0].id,
    workflow:"goal-loop",
  });
  const slug = made.slug;
  const doneDoc = await f.rest(slug);
  assert.equal(doneDoc.front["workflow state"], "done");
  assert.equal(workR1Failed, true);
  assert.notEqual(f.calls[2].agent, f.calls[1].agent, "failed over to a different preset on regular Task");
  assert.match(f.calls[2].prompt(), /work-2\.md/, "failover prompt points to stopped Work file to preserve progress");

  // Part B: Simulated crash & restart mid-loop (between completed Work and pending Verify).
  const f2 = makeFixture(t);
  f2.setHandler(ctx => {
    if (ctx.idx === 1) return { result:"Criteria: migrate cleanly." };
    if (ctx.idx === 2) return { result:"Built migration." };
    if (ctx.idx === 3) return { result:"- [PASS] Migration passes\nChecks: pass=1 fail=0 unverified=0" };
    return { result:"Summary." };
  });
  // Create a Line frozen right after Work Round 1 completed (simulating crash before Verify launched).
  const slug2 = "restart-mid-loop";
  const created = await f2.service.request(f2.project, { text:"Migrate DB", topic:"new", preset:f2.presets[0].id, workflow:"goal-loop" });
  const r2Slug = created.slug;
  await f2.rest(r2Slug);
  // Now rewrite Line state back to just after Work R1 (strip Verify & Summary, mark workflow state running, status working) and restart!
  const beforeRestart = f2.doc(r2Slug);
  const keptSteps = beforeRestart.steps.slice(0, 4); // Ask + Grill + wf-ask + Work R1
  const rawBefore = f2.service.readDoc(f2.project, r2Slug);
  const rebuilt = F.setFront(F.updateSteps(rawBefore, steps => { steps.splice(4); }), {
    status:"working",
    finished:null,
    "workflow state":"running",
    "workflow loop":"build-loop",
    "workflow round":"1",
  });
  f2.service.writeDoc(f2.project, r2Slug, rebuilt);
  assert.equal(keptSteps.length, 4);

  const beforeCalls = f2.works().length;
  f2.restart();
  await WorkflowRun.reconcileActiveWorkflows(f2.service);
  const recovered = await f2.rest(r2Slug);
  assert.equal(recovered.front["workflow state"], "done", "reconcileActiveWorkflows resumed mid-loop cleanly after restart");
  assert.ok(f2.works().length > beforeCalls, "Verify and Summary ran after restart");
});

// =========================================================================
// Gate 9: skills.js Markdown <-> Form AST Round-Trip & Task UI Paused/Panel
// =========================================================================
test("Gate 9: skills.js Markdown <-> Form AST round-trip matches Workflows.parse() for v1 & v2, format > 2 read-only guard, and PE-1984 CSS compliance", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wf-v2-g9-"));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const store = Workflows.createWorkflows({ directory:dir });
  const readUi = name => require("../helpers/source.js").page(name);

  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  const ACT = {};
  const S = { route:{ view:"workflows" }, quickStart:false, newPage:false, shelfPage:"", presets:{ presets:[{ id:"p1", name:"Claude", agent:"claude", available:true }] } };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    setTimeout, clearTimeout, S, ACT, HOSTED:false, EMBED:false,
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    api:async () => ({ ok:true }), toast:() => {}, go:() => {}, syncHash:() => {}, render:() => {},
    challengerConfirm:({ run }) => run(), openMenu:() => {}, closeMenu:() => {}, comp:() => ({ flags:{} }),
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(readUi("skills.js"), ctx, { filename:"skills.js" });

  // Round-trip parity for format: 1 and format: 2 workflows!
  for (const id of ["small-bug-fix", "large-feature", "goal-loop", "feature-dev"]) {
    const rec = store.get(id);
    const detFiles = store.detail(id).workflow.files || [];
    const mdText = detFiles.find(f => f.path === "workflow.md")?.text || "";
    const uiMeta = ctx.wfParseMarkdown(mdText);
    const uiMd = ctx.wfSerializeMarkdown(uiMeta);
    const serverReparsed = Workflows.parse(uiMd);
    assert.equal(serverReparsed.ok, true, `skills.js round-trip for ${id} failed: ${JSON.stringify(serverReparsed.errors)}`);
    assert.equal(serverReparsed.workflow.format, rec.workflow.format, `${id} format preserved`);
    assert.equal(serverReparsed.workflow.blocks.length, rec.workflow.blocks.length, `${id} block count preserved`);
    assert.deepEqual(
      serverReparsed.workflow.steps.map(s => ({ id:s.id, type:s.type, skipWhen:s.skipWhen || "", loopId:s.loopId || "", continues:s.continues || "", verdict:s.verdict || "" })),
      rec.workflow.steps.map(s => ({ id:s.id, type:s.type, skipWhen:s.skipWhen || "", loopId:s.loopId || "", continues:s.continues || "", verdict:s.verdict || "" })),
      `${id} step AST matches 1:1`,
    );
  }

  // Workflow editor Kind select no longer offers Panel (multi-agent).
  const glDraft = ctx.wfBuildDraft(store.detail("goal-loop").workflow);
  ctx.__testDraft = glDraft;
  vm.runInContext("WF.draft = __testDraft; WF.editTab = 'steps'; WF.editRaw = false;", ctx);
  const stepHtml = ctx.wfEditorHTML("goal-loop");
  assert.doesNotMatch(stepHtml, /value="panel"|Panel \(multi-agent\)/, "Panel option removed from workflow editor");

  // format: 3 triggers read-only guard in Form Editor.
  const v3Md = "---\nformat: 3\nid: future\nname: Future\nversion: 1.0.0\ndescription: Future.\nnot for: Old.\n---\n\n## Step 1 · A\n- id: a\n- type: normal\n- role: coding\n\nGo.\n";
  const v3Meta = ctx.wfParseMarkdown(v3Md);
  assert.equal(v3Meta.needsNewer, true, "format > 2 marks needsNewer for read-only guard");
  const v3Draft = ctx.wfBuildDraft({ id:"future", files:[{ path:"workflow.md", text:v3Md }] });
  ctx.__testDraft = v3Draft;
  vm.runInContext("WF.draft = __testDraft;", ctx);
  const v3Html = ctx.wfEditorHTML("future");
  assert.match(v3Html, /newer PenEcho|read-only|disabled/i, "format > 2 editor renders read-only guard");

  // Verify lineWorkflowBarHTML renders paused loop controls + Round k/N + Panel Seats status.
  const lineJs = readUi("line.js");
  assert.match(lineJs, /data-act="wf-line-resume-loop"/, "Run more rounds button wired in line.js");
  assert.match(lineJs, /Run more rounds/, "Run more rounds copy present");
  assert.match(lineJs, /Finish as-is/, "Finish as-is copy present");
  assert.match(lineJs, /workflow-resume-loop/, "workflow-resume-loop action wired");

  // PE-1984 compliance: zero decorative border-left accent bars and zero text-decoration: underline on new v2 classes.
  const skillsCss = readUi("skills.css");
  const v2CssMatch = skillsCss.match(/\.wf-loop-card[\s\S]*?\.lp-wf-paused-why[^\n]*/);
  assert.ok(v2CssMatch, "v2 CSS block present");
  assert.doesNotMatch(v2CssMatch[0], /border-left\s*:/i, "PE-1984: no decorative left accent bars");
  assert.doesNotMatch(v2CssMatch[0], /text-decoration\s*:\s*underline/i, "PE-1984: no underline styles");
});

// =========================================================================
// Gate 10: Deterministic <5 ms Autopilot Fast Path
// =========================================================================
test("Gate 10: Autopilot deterministic fast path runs 0 cold readers and 0 workflow-chooser tokens on greetings, trivial, narrow Light edits, short Q&A, Make slides, and explicit picks", async t => {
  const f = makeFixture(t);
  f.setHandler(ctx => {
    if (ctx.reader) return { reply:JSON.stringify({ workflow:"large-feature", category:"plan", difficulty:"hard" }) };
    return { result:"Quick answer done." };
  });

  const runAp = async (goal, extra = {}) => {
    const made = await f.orchestrator.start(f.project, { goal, preset:"auto", requestId:crypto.randomUUID(), ...extra });
    const doneDoc = await f.rest(made.line);
    return { slug:made.line, doneDoc };
  };

  // 1. Greeting -> 0 readers, 0 workflow-chooser tokens.
  const g1 = await runAp("hello");
  assert.equal(f.readers().length, 0, "greeting skips reader");
  assert.doesNotMatch(f.works().at(-1).prompt(), /PenEcho Workflows:/, "greeting emits 0 workflow-chooser tokens");
  assert.equal(g1.doneDoc.status, "done");

  // 2. Narrow Light edit -> 0 readers, 0 workflow-chooser tokens.
  const g2 = await runAp("Fix the typo in the footer");
  assert.equal(f.readers().length, 0, "narrow Light edit skips reader");
  assert.doesNotMatch(f.works().at(-1).prompt(), /PenEcho Workflows:/, "narrow Light edit emits 0 workflow-chooser tokens");
  assert.equal(g2.doneDoc.status, "done");

  // 3. Short direct Q&A (<= 400 chars, no multi-step trigger) -> 0 readers, 0 workflow-chooser tokens.
  const g3 = await runAp("How does LRU cache eviction work in Redis?");
  assert.equal(f.readers().length, 0, "short direct Q&A skips reader");
  assert.doesNotMatch(f.works().at(-1).prompt(), /PenEcho Workflows:/, "short direct Q&A emits 0 workflow-chooser tokens");
  assert.equal(g3.doneDoc.status, "done");

  // 4. Explicit user workflow pick on Autopilot -> 0 readers, inlines Step 1 directly!
  const savedExplicit = await f.service.saveUnsent(f.project, { text:"Fix edge case in parser", topic:"new", workflow:"small-bug-fix" });
  f.service.writeDoc(f.project, savedExplicit.slug, F.setFront(f.service.readDoc(f.project, savedExplicit.slug), { orchestrator:"yes" }));
  await f.service.sendUnsent(f.project, savedExplicit.slug, { step:savedExplicit.step, preset:"auto" });
  const g4Done = await f.rest(savedExplicit.slug);
  assert.equal(f.readers().length, 0, "explicit user workflow pick skips reader");
  assert.match(g4Done.front.workflow, /^small-bug-fix@/);

  // 5. Unambiguous Make slides -> 0 readers, routes directly to slides workflow!
  const g5 = await runAp("Quarterly roadmap presentation", { make:{ kind:"slides" } });
  assert.equal(f.readers().length, 0, "make.kind === 'slides' skips reader");
  assert.match(g5.doneDoc.front.workflow, /^slides@/);

  // 6. Multi-step workflow trigger keyword MUST NOT fast-path to none -> the chosen agent gets the catalog (no reader).
  const readersBefore = f.readers().length;
  await runAp("Maybe a step by step architecture spec would suit our caching strategy");
  assert.equal(f.readers().length, readersBefore, "no model reads the request first");
  assert.match(f.works().at(-1).prompt(), /PenEcho Workflows:/, "multi-step trigger keyword sends the agent the workflow catalog");
});

for (const deferred of [false, true]) {
  for (const workflows of [true, false]) {
    test(`Quick Start Autopilot ${deferred ? "saved" : "immediate"} with ${workflows ? "a manual workflow" : "Workflows off"}`, async t => {
      const f = makeFixture(t);
      f.setHandler(ctx => ctx.reader
        ? { reply:JSON.stringify({ workflow:"large-feature", category:"plan", difficulty:"hard" }) }
        : { result:"Done." });
      const request = {
        goal:workflows ? "Fix edge case in parser" : "Build a large feature architecture spec for caching",
        preset:"auto", requestId:crypto.randomUUID(), workflows, workflow:workflows ? "small-bug-fix" : "",
      };
      const start = changes => f.orchestrator.start(f.project, { ...request, ...changes }, { deferred });
      const { line } = await start();
      const doc = deferred ? f.doc(line) : await f.rest(line);
      assert.equal(doc.front.workflows, workflows ? "on" : "off");
      assert.equal(doc.steps[0].workflowPick, request.workflow);
      if (deferred) {
        assert.equal(doc.status, "waiting");
      } else if (workflows) {
        assert.equal(f.readers().length, 0, "manual selection bypasses workflow choice");
        assert.match(doc.front.workflow, /^small-bug-fix@/);
      } else {
        assert.ok(!doc.front.workflow, "ignore workflow suggestions when disabled");
        assert.doesNotMatch(f.works().at(-1).prompt(), /PenEcho Workflows:/);
      }

      assert.equal((await start()).line, line, "identical retry returns the original task");
      const conflict = { code:"CONFLICT", status:409 };
      if (workflows) await assert.rejects(start({ workflow:"large-feature" }), conflict);
      await assert.rejects(start({ workflows:!workflows }), conflict);
      await assert.rejects(start({ workflows:undefined }), conflict);
    });
  }
}

test("orchestrator.start preserves legacy fingerprints for omitted workflow options and price lookups", async t => {
  const f = makeFixture(t);
  f.setHandler(() => ({ result:"Done." }));
  const defaultGoal = "Plain deferred request without workflow options";
  const defaultDef = await f.orchestrator.start(f.project, { goal:defaultGoal, preset:f.presets[0].id, requestId:crypto.randomUUID() }, { deferred:true });
  assert.equal(
    f.doc(defaultDef.line).front["request fingerprint"],
    F.hashText(JSON.stringify([defaultGoal, f.presets[0].id, false, [], "deferred"])),
    "omitted workflow options preserve exact legacy deferred fingerprint",
  );

  // Price lookups ignore workflow settings.
  const priceGoal = "Look up current model prices";
  const priceReqId = crypto.randomUUID();
  const priceMade = await f.orchestrator.start(f.project, {
    goal:priceGoal,
    preset:f.presets[0].id,
    purpose:"model-prices",
    requestId:priceReqId,
    workflow:"small-bug-fix",
    workflows:false,
  });
  const priceDoc = await f.rest(priceMade.line);
  assert.equal(
    priceDoc.front["request fingerprint"],
    F.hashText(JSON.stringify([priceGoal, f.presets[0].id, false, [], "model-prices"])),
    "price lookup preserves exact legacy fingerprint even if workflow options are passed",
  );
  assert.equal(priceDoc.front.workflows, undefined, "price lookup ignores workflows:false");
  assert.equal(priceDoc.steps[0].workflowPick, "", "price lookup ignores manual workflow pick");
});

test("/goal xxxxx works across orchestrator.start (immediate & deferred), saveUnsent, createTopic, addFeedback, and request; bare /goal fails EMPTY; /goals is untouched", async t => {
  const f = makeFixture(t);
  f.setHandler(ctx => (ctx.reader ? { reply:JSON.stringify({ workflow:"coding", category:"build", difficulty:"common" }) } : null));
  const pushGoalLoopPlans = () => {
    f.plans.push(
      { result:"## Criteria\n- C1: Works cleanly." },
      { result:"Implemented." },
      { result:"- [PASS] C1 | Verified\nChecks: pass=1 fail=0 unverified=0" },
    );
  };

  // 1. Bare /goal without attachments fails cleanly with EMPTY across all entry points.
  await assert.rejects(f.orchestrator.start(f.project, { goal:"/goal", preset:"auto" }), { code:"EMPTY" });
  await assert.rejects(f.orchestrator.start(f.project, { goal:"/goal   ", preset:"auto" }, { deferred:true }), { code:"EMPTY" });
  await assert.rejects(f.service.saveUnsent(f.project, { text:"/goal" }), { code:"EMPTY" });
  await assert.rejects(f.service.createTopic(f.project, { text:"/goal" }), { code:"EMPTY" });
  await assert.rejects(f.service.request(f.project, { text:"/goal", topic:"new", preset:f.presets[0].id }), { code:"EMPTY" });

  // 2. Non-matching /goals and /goal-foo do NOT trigger goal-loop or strip prefix.
  const nonMatch = await f.service.saveUnsent(f.project, { text:"/goals for Q4", topic:"new" });
  assert.equal(f.doc(nonMatch.slug).asks[0].text, "/goals for Q4");
  assert.equal(f.doc(nonMatch.slug).asks[0].workflowPick, "");
  const nonMatch2 = await f.service.saveUnsent(f.project, { text:"/goal-foo test", topic:"new" });
  assert.equal(f.doc(nonMatch2.slug).asks[0].text, "/goal-foo test");
  assert.equal(f.doc(nonMatch2.slug).asks[0].workflowPick, "");

  // 3. orchestrator.start deferred with /goal xxxxx.
  const def = await f.orchestrator.start(f.project, { goal:"/goal Ship offline cache", preset:"auto", workflows:false, requestId:crypto.randomUUID() }, { deferred:true });
  const defDoc = f.doc(def.line);
  assert.equal(defDoc.asks[0].text, "Ship offline cache");
  assert.equal(defDoc.asks[0].workflowPick, "goal-loop");
  assert.equal(defDoc.front.workflows, "on");

  // 4. orchestrator.start immediate with /goal xxxxx runs Goal Loop on Autopilot with 0 readers.
  pushGoalLoopPlans();
  const imm = await f.orchestrator.start(f.project, { goal:"/goal Add retry backoff", preset:"auto", requestId:crypto.randomUUID() });
  const immDoc = await f.rest(imm.line);
  assert.equal(f.readers().length, 0, "/goal skips reader");
  assert.equal(immDoc.asks[0].text, "Add retry backoff");
  assert.equal(immDoc.asks[0].workflowPick, "goal-loop");
  assert.equal(immDoc.front.workflows, "on");
  assert.match(immDoc.front.workflow, /^goal-loop@/);
  assert.equal(immDoc.front["workflow state"], "done");

  // 5. service.saveUnsent with /goal xxxxx on new & existing Line.
  const unsentNew = await f.service.saveUnsent(f.project, { text:"/goal Draft onboarding flow", topic:"new", workflows:false });
  assert.equal(f.doc(unsentNew.slug).asks[0].text, "Draft onboarding flow");
  assert.equal(f.doc(unsentNew.slug).asks[0].workflowPick, "goal-loop");
  assert.equal(f.doc(unsentNew.slug).front.workflows, "on");
  await f.service.saveUnsent(f.project, { text:"/goal Follow up on onboarding", topic:unsentNew.slug });
  assert.equal(f.doc(unsentNew.slug).asks[1].text, "Follow up on onboarding");
  assert.equal(f.doc(unsentNew.slug).asks[1].workflowPick, "goal-loop");

  // 6. service.createTopic (non-note/non-conversation vs note) & service.request & addFeedback.
  const noteCreated = await f.service.createTopic(f.project, { text:"/goal Keep note literal", fromNote:undefined, conversation:{ agent:"claude", id:"c1", via:"Claude" }, start:false });
  assert.equal(f.doc(noteCreated.slug).asks[0].text, "/goal Keep note literal", "conversation skips /goal stripping");
  assert.equal(f.doc(noteCreated.slug).asks[0].workflowPick, "");

  pushGoalLoopPlans();
  const reqNew = await f.service.request(f.project, { text:"/goal Harden auth checks", topic:"new", preset:f.presets[0].id });
  const reqNewDoc = await f.rest(reqNew.slug);
  assert.equal(reqNewDoc.asks[0].text, "Harden auth checks");
  assert.equal(reqNewDoc.asks[0].workflowPick, "goal-loop");
  assert.match(reqNewDoc.front.workflow, /^goal-loop@/);

  // Bare /goal in addFeedback on existing Line fails EMPTY; valid /goal in addFeedback strips and picks goal-loop.
  await assert.rejects(f.service.addFeedback(f.project, reqNew.slug, { text:"/goal" }), { code:"EMPTY" });
  f.plans.push({ result:"Plain done." });
  const plainLine = await f.service.request(f.project, { text:"Initial plain work", topic:"new", preset:f.presets[0].id });
  await f.rest(plainLine.slug);
  pushGoalLoopPlans();
  await f.service.addFeedback(f.project, plainLine.slug, { text:"/goal Verify follow-up", by:f.presets[0].agent, chosen:f.presets[0] });
  const fbDoc = await f.rest(plainLine.slug);
  assert.equal(fbDoc.asks[1].text, "Verify follow-up");
  assert.equal(fbDoc.asks[1].workflowPick, "goal-loop");
  assert.match(fbDoc.front.workflow, /^goal-loop@/);
});

test("/roundtable and plain-language round-table requests pass straight through without stamping workflowPick", async t => {
  const f = makeFixture(t);
  f.setHandler(() => ({ result:"Handled directly by agent/orchestrator." }));

  // /goal still rejects bare /goal with EMPTY.
  await assert.rejects(f.service.saveUnsent(f.project, { text:"/goal" }), { code:"EMPTY", message:"Say what Goal Loop should achieve after /goal." });

  // /roundtable X is no longer stripped or mapped to round-table across orchestrator.start, saveUnsent, and request.
  const def = await f.orchestrator.start(f.project, { goal:"/roundtable Should we drop Windows?", preset:"auto", requestId:crypto.randomUUID() }, { deferred:true });
  assert.equal(f.doc(def.line).asks[0].text, "/roundtable Should we drop Windows?");
  assert.equal(f.doc(def.line).asks[0].workflowPick, "");

  const unsent = await f.service.saveUnsent(f.project, { text:"/roundtable Compare options", topic:"new" });
  assert.equal(f.doc(unsent.slug).asks[0].text, "/roundtable Compare options");
  assert.equal(f.doc(unsent.slug).asks[0].workflowPick, "");

  // Plain-language "summon a round table with 3 models..." passes through untouched with no workflowPick.
  const plainGoal = "summon a round table with 3 models to debate our caching architecture";
  const plainMade = await f.orchestrator.start(f.project, { goal:plainGoal, preset:"auto", requestId:crypto.randomUUID() });
  const plainDoc = await f.rest(plainMade.line);
  assert.equal(plainDoc.asks[0].text, plainGoal);
  assert.equal(plainDoc.asks[0].workflowPick, "");
  assert.equal(plainDoc.front.workflow, undefined);
  assert.equal(f.readers().length, 0);
});

// =========================================================================
// Gate 11: Common 3-Rule Grill Architecture (Boundary, Fast-Pass, Medium Intake)
// =========================================================================
test("Gate 11A: skip when schema validation (clear | never) rejects non-grill, format 1, and invalid values", () => {
  const validClear = [
    "---",
    "format: 2",
    "id: fast-grill",
    "name: Fast Grill",
    "version: 1.0.0",
    "description: Framing with skip when clear.",
    "not for: Other.",
    "max runs: 4",
    "---",
    "",
    "## Step 1 · Frame",
    "- id: frame",
    "- type: grill",
    "- role: planning",
    "- skip when: clear",
    "",
    "Frame the topic.",
    "",
    "## Step 2 · Execute",
    "- id: exec",
    "- type: normal",
    "- role: coding",
    "",
    "Do it.",
  ].join("\n");
  const pClear = Workflows.parse(validClear);
  assert.equal(pClear.ok, true, JSON.stringify(pClear.errors));
  assert.equal(pClear.workflow.steps[0].skipWhen, "clear");
  const rt = Workflows.parse(Workflows.serializeWorkflow(pClear.workflow));
  assert.equal(rt.ok, true);
  assert.equal(rt.workflow.steps[0].skipWhen, "clear");

  const validNever = validClear.replace("- skip when: clear", "- skip when: never");
  assert.equal(Workflows.parse(validNever).workflow.steps[0].skipWhen, "never");

  const invalidVal = validClear.replace("- skip when: clear", "- skip when: always");
  assert.equal(Workflows.parse(invalidVal).ok, false);

  const onNormal = validClear.replace("- type: grill", "- type: normal");
  assert.equal(Workflows.parse(onNormal).ok, false);
});

test("Gate 11B: Rule 1 Engine/Project Boundary & Rule 2 skip when: clear fast-pass vs vague medium Grill", async t => {
  const f = makeFixture(t, {
    models:[
      { agent:"antigravity", name:"Antigravity · gemini-4-neon · xhigh effort", model:"gemini-4-neon", effort:"xhigh" },
      { agent:"claude", name:"Claude Code · claude-opus-5-5 · high effort", model:"claude-opus-5-5", effort:"high" },
      { agent:"codex", name:"Codex · gpt-6.3-astra · high effort", model:"gpt-6.3-astra", effort:"high" },
    ],
  });
  f.service.workflows.setRoles({ roles:{ planning:[f.presets[0].id], coding:[f.presets[1].id], review:[f.presets[2].id] } });
  const clearWfMd = [
    "---",
    "format: 2",
    "id: fast-decision",
    "name: Fast Decision",
    "version: 1.0.0",
    "description: Clear-skip grill followed by synthesis.",
    "not for: Other.",
    "max runs: 4",
    "---",
    "",
    "# Fast Decision",
    "",
    "## Step 1 · Frame",
    "- id: frame",
    "- type: grill",
    "- role: planning",
    "- skip when: clear",
    "",
    "Frame the topic.",
    "",
    "## Step 2 · Decide",
    "- id: decide",
    "- type: normal",
    "- role: planning",
    "",
    "Give the recommendation.",
  ].join("\n");
  f.service.workflows.save("fast-decision", { files:[{ path:"workflow.md", text:clearWfMd }] });

  // 1. Clear topic fast-passes Step 1 (0 Grill LLM calls) and runs Step 2 at full Planning xhigh!
  f.setHandler(ctx => ({ result:`Output from ${ctx.model} (${ctx.effort || "default"})` }));
  const fastReq = await f.service.request(f.project, {
    text:"Compare SQLite vs Postgres for our local-first sync architecture and recommend one",
    topic:"new",
    preset:f.presets[0].id,
    workflow:"fast-decision",
  });
  const fastDoc = await f.rest(fastReq.slug, 15000);
  assert.equal(fastDoc.front["workflow state"], "done");
  assert.equal(fastDoc.front["workflow skip"], "frame");
  const fastState = WorkflowRun.stateOf(fastDoc, { service:f.service, project:f.project, slug:fastReq.slug });
  assert.equal(fastState.steps[0].state, "skipped");
  assert.equal(fastState.steps[0].why, "Request already clear");
  assert.equal(f.works().length, 1, "0 Grill LLM calls; only Decide ran");
  assert.equal(f.works()[0].effort, "xhigh", "Decide kept full Planning xhigh effort");

  // 2. Vague stub runs Grill at capped medium effort with boundary & intake-only rules enforced, and Decide at xhigh!
  f.calls.length = 0;
  f.setHandler(() => ({ result:"Completed step." }));
  const vagueReq = await f.service.request(f.project, {
    text:"pricing",
    topic:"new",
    preset:f.presets[0].id,
    workflow:"fast-decision",
  });
  const vagueDoc = await f.rest(vagueReq.slug, 15000);
  assert.equal(vagueDoc.front["workflow state"], "done");
  assert.equal(vagueDoc.front["workflow skip"], undefined, "vague stub did not fast-pass");
  assert.equal(f.works().length, 2, "Grill + Decide ran");
  assert.equal(f.works()[0].effort, "medium", "vague Grill capped to medium");
  assert.equal(f.works()[1].effort, "xhigh", "Decide kept full Planning xhigh effort");
  const grillPrompt = f.works()[0].prompt();
  assert.match(grillPrompt, /Never inspect \.penecho\//, "boundary rule enforced");
  assert.match(grillPrompt, /do not audit, map, or scan the whole codebase/i, "intake-only scope enforced");
});

test("Gate 11C: Rule 2 & Rule 3 across workflows — Goal Loop & Feature Dev fast-pass on checklist or 'just run'; step-pinned Grill keeps xhigh", async t => {
  const f = makeFixture(t, {
    models:[
      { agent:"antigravity", name:"Antigravity · gemini-4-neon · xhigh effort", model:"gemini-4-neon", effort:"xhigh" },
      { agent:"claude", name:"Claude Code · claude-opus-5-5 · high effort", model:"claude-opus-5-5", effort:"high" },
      { agent:"codex", name:"Codex · gpt-6.3-astra · high effort", model:"gpt-6.3-astra", effort:"high" },
    ],
  });
  f.service.workflows.setRoles({ roles:{ planning:[f.presets[0].id], coding:[f.presets[1].id], review:[f.presets[2].id] } });

  // 1. Goal Loop with explicit numbered acceptance criteria fast-passes Grill -> launches Step 2 (work) immediately on Coding role with verbatim <criteria>!
  f.calls.length = 0;
  f.setHandler(ctx => {
    if (ctx.agent === "codex") return { result:"- [PASS] GET /health returns 200\n- [PASS] Unit tests pass\nChecks: pass=2 fail=0 unverified=0" };
    return { result:"Implemented /health endpoint and unit tests." };
  });
  const checklistGoal = await f.service.request(f.project, {
    text:"/goal Add health endpoint:\n1. GET /health returns 200 JSON { ok: true }\n2. Unit tests cover 200 response and pass",
    topic:"new",
    preset:f.presets[0].id,
  });
  const goalDoc = await f.rest(checklistGoal.slug, 15000);
  assert.equal(goalDoc.front["workflow state"], "done");
  assert.equal(goalDoc.front["workflow skip"], "criteria", "Goal Loop fast-passed Step 1 Grill on explicit checklist");
  assert.equal(f.works().length, 2, "only Work (coding) + Verify (review) ran — 0 Grill LLM calls");
  assert.equal(f.calls[0].agent, "claude", "Step 2 Work ran on Coding role agent");
  assert.equal(f.calls[0].effort, "high", "Step 2 Work kept full Coding high effort");
  assert.match(f.calls[0].prompt(), /<criteria>[\s\S]*GET \/health returns 200[\s\S]*<\/criteria>/, "Work received verbatim checklist in <criteria>");
  assert.match(f.calls[1].prompt(), /<criteria>[\s\S]*GET \/health returns 200[\s\S]*<\/criteria>/, "Verify received verbatim checklist in <criteria>");

  // 3. Feature Dev with explicit "No questions, just run." fast-passes Grill -> launches Step 2 (spec) immediately at full Planning xhigh!
  f.calls.length = 0;
  f.setHandler(ctx => {
    if (ctx.agent === "codex") return { result:"- [PASS] Dark mode toggle verified\nChecks: pass=1 fail=0 unverified=0" };
    return { result:"Spec/build completed." };
  });
  const bypassFeature = await f.service.request(f.project, {
    text:"Add a dark mode toggle to the settings header. No questions, just run.",
    topic:"new",
    preset:f.presets[0].id,
    workflow:"feature-dev",
  });
  const featDoc = await f.rest(bypassFeature.slug, 15000);
  assert.equal(featDoc.front["workflow state"], "done");
  assert.equal(featDoc.front["workflow skip"], "requirements", "Feature Dev fast-passed Step 1 Grill on explicit bypass");
  assert.equal(f.works().length, 3, "Spec + Build + Verify ran (0 Grill calls)");
  assert.equal(f.calls[0].effort, "xhigh", "Spec (Step 2, normal) kept full Planning xhigh effort");
  assert.match(f.calls[0].prompt(), /Spec and design/);

  // 4. Explicitly pinning a specific agent to Step 1 Grill respects both the pin (no fast-pass) AND its pinned xhigh effort!
  f.calls.length = 0;
  f.service.workflows.patch("goal-loop", { steps:{ criteria:{ agent:f.presets[0].id } } });
  f.setHandler(ctx => {
    if (ctx.agent === "codex") return { result:"- [PASS] Done\nChecks: pass=1 fail=0 unverified=0" };
    return { result:"Step done." };
  });
  const pinnedGoal = await f.service.request(f.project, {
    text:"/goal Ship cache:\n1. LRU cache with max 100 entries\n2. Unit tests pass",
    topic:"new",
    preset:f.presets[1].id,
  });
  const pinnedDoc = await f.rest(pinnedGoal.slug, 15000);
  assert.equal(pinnedDoc.front["workflow state"], "done");
  assert.equal(pinnedDoc.front["workflow skip"], undefined, "explicitly step-pinned Grill did not skip");
  assert.equal(f.calls[0].model, "gemini-4-neon");
  assert.equal(f.calls[0].effort, "xhigh", "explicitly step-pinned Grill kept pinned xhigh effort");
});

test("Round Table works via standard Orchestrator Subtasks while regular Workflows remain intact", async t => {
  const f = makeFixture(t);
  f.setHandler(() => ({ result:"Completed orchestrator roundtable via Subtasks." }));

  const rtGoal = "summon a round table with 3 models (claude high, codex high, gemini xhigh) to audit our caching architecture";
  const made = await f.orchestrator.start(f.project, {
    goal:rtGoal,
    preset:"auto",
    requestId:crypto.randomUUID(),
    workflows:true,
  });
  const doc = await f.rest(made.line);
  assert.equal(doc.status, "done");
  assert.equal(doc.front.workflow, undefined, "plain-language roundtable ask is not intercepted by any workflow");
  assert.equal(doc.steps[0].workflowPick || "", "", "no round-table workflowPick stamped");
  const rtCall = f.works().at(-1);
  assert.equal(rtCall.env().hasOrchHelper, true, "orchestrator roundtable receives $PENECHO_ORCH_HELPER for Subtasks");
  assert.match(rtCall.prompt(), /round table.*run PenEcho Subtasks/i, "orchestrator prompt instructs Subtask roundtable");
  const wfLine = rtCall.prompt().split("\n").find(l => l.startsWith("PenEcho Workflows:")) || "";
  assert.ok(wfLine, "workflow catalog line is present");
  assert.doesNotMatch(wfLine, /\bround-table\b/, "round-table workflow is absent from workflow catalog");
  assert.match(wfLine, /\bcoding\b.*\bsmall-bug-fix\b|\bsmall-bug-fix\b.*\bcoding\b/, "standard workflows remain available in catalog");
});

test("Paused 3-round loop settles automatically when user sends a new request without clicking Finish as-is", async t => {
  const f = makeFixture(t);
  f.service.workflows.setRoles({ roles:{ planning:[f.presets[0].id], coding:[f.presets[0].id], review:[f.presets[1].id] } });
  let phase = "loop";
  f.setHandler(ctx => {
    if (phase === "loop") {
      if (ctx.agent === "codex") return { result:"- [PASS] Basic flow\n- [FAIL] Edge case still fails\nChecks: pass=1 fail=1 unverified=0" };
      return { result:"Implemented attempt." };
    }
    return { result:'<!-- penecho: workflow="none" -->\nHandled the brand-new request cleanly.' };
  });

  // Start a 3-round loop workflow (`feature-dev`: spec + 3 rounds of build/verify) that never passes verify.
  const made = await f.service.request(f.project, {
    text:"Build color fill tool. No questions, just run.",
    topic:"new",
    preset:f.presets[0].id,
    workflow:"feature-dev",
  });
  const slug = made.slug;
  const pausedDoc = await f.rest(slug, 20000);
  assert.equal(pausedDoc.front["workflow state"], "paused", "workflow pauses after 3 rounds");
  assert.equal(pausedDoc.status, "waiting", "paused workflow waits for user choice");
  assert.equal(f.service.isWaitingForReply(pausedDoc), false, "paused loop is NOT treated as waiting for a question reply");

  const pausedLine = f.service.makeState(f.project).state.lines.find(l => l.id === slug);
  assert.equal(pausedLine.workflow?.state, "paused");
  assert.equal(pausedLine.waitingForReply, false, "line payload does not flag paused workflow as waitingForReply");
  const worksBefore = f.works().length;
  assert.equal(worksBefore, 7, "Spec + 3 rounds x (Build + Verify)");

  // User does NOT click "Finish as-is" or "Run more rounds" — instead sends a brand-new request directly.
  phase = "followup";
  await f.service.request(f.project, {
    text:"New requirement: add undo support to the toolbar.",
    topic:slug,
    preset:f.presets[0].id,
  });

  const afterDoc = await f.rest(slug, 15000);
  assert.equal(afterDoc.status, "done", "Task completes cleanly instead of getting stuck on working or waiting");
  assert.equal(afterDoc.front["workflow state"], "done", "prior paused workflow auto-settled to done");
  assert.equal(f.works().length, worksBefore + 1, "exactly one fresh Work ran for the new request");

  const newWork = afterDoc.steps.filter(s => s.kind === "work").at(-1);
  assert.ok(newWork, "new Work step exists");
  assert.equal(newWork.replaces || "", "", "new Work did NOT replace the Round 3 reviewer step");
  const newDetail = f.detail(slug, newWork.id);
  assert.equal(newDetail.front["workflow step"], undefined, "new Work did NOT inherit verify step from paused loop");
  assert.equal(newDetail.front["workflow round"], undefined, "new Work did NOT inherit round 3 from paused loop");
  assert.match(f.works().at(-1).prompt(), /New requirement: add undo support/, "new Work received the new request");
});

test("Paused 3-round loop settles and starts a new workflow when user sends a new request via runUnsent or addAgentTask", async t => {
  const f = makeFixture(t);
  f.service.workflows.setRoles({ roles:{ planning:[f.presets[0].id], coding:[f.presets[0].id], review:[f.presets[1].id] } });
  let phase = "loop";
  f.setHandler(ctx => {
    if (phase === "loop") {
      if (ctx.agent === "codex") return { result:"- [FAIL] Still broken\nChecks: pass=0 fail=1 unverified=0" };
      return { result:"Attempt done." };
    }
    if (ctx.agent === "codex") return { result:"Review clean: 0 serious issues.\nVerdict: clean" };
    return { result:"New workflow step completed." };
  });

  // Case 1: Draft saved + runUnsent while paused starts a new workflow cleanly.
  const made = await f.service.request(f.project, {
    text:"Build widget. No questions, just run.",
    topic:"new",
    preset:f.presets[0].id,
    workflow:"feature-dev",
  });
  const slug = made.slug;
  const pausedDoc = await f.rest(slug, 20000);
  assert.equal(pausedDoc.front["workflow state"], "paused");

  // Saving an unsent draft alone does NOT prematurely finish the paused workflow.
  const draft = await f.service.saveUnsent(f.project, {
    topic:slug,
    text:"Fix the dropdown alignment bug",
    workflow:"small-bug-fix",
  });
  assert.equal(f.doc(slug).front["workflow state"], "paused", "unsent draft leaves paused banner intact until sent");

  // Running the unsent draft settles the paused workflow and runs the new workflow (run 2).
  phase = "new-wf";
  await f.service.runUnsent(f.project, slug, { step:draft.step, preset:f.presets[0].id });
  const doneDoc = await f.rest(slug, 15000);
  assert.equal(doneDoc.status, "done");
  assert.equal(doneDoc.front["workflow state"], "done");
  assert.equal(doneDoc.front.workflow, "small-bug-fix@1.0.0", "new workflow started after settling paused workflow");
  assert.equal(Number(doneDoc.front["workflow run"]), 2, "incremented to workflow run 2");

  // Case 2: addAgentTask (Bot / Orchestrator follow-up) on a paused workflow also settles cleanly.
  phase = "loop";
  const made2 = await f.service.request(f.project, {
    text:"Build second widget. No questions, just run.",
    topic:"new",
    preset:f.presets[0].id,
    workflow:"feature-dev",
  });
  const slug2 = made2.slug;
  assert.equal((await f.rest(slug2, 20000)).front["workflow state"], "paused");

  phase = "new-wf";
  const added = await f.service.addAgentTask(f.project, slug2, {
    text:"Follow-up task from bot",
    preset:f.presets[0].id,
  });
  assert.ok(added.step, "addAgentTask created a new Work step");
  const doneDoc2 = await f.rest(slug2, 15000);
  assert.equal(doneDoc2.status, "done", "addAgentTask on paused workflow completes cleanly");
  assert.equal(doneDoc2.front["workflow state"], "done", "paused workflow settled to done on addAgentTask");
});
