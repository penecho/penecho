"use strict";
require("../helpers/safety.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const F = require("../../modules/projects/format.js");
const Workflows = require("../../modules/workflows/workflows.js");
const WorkflowRun = require("../../modules/workflows/workflow-run.js");
const { createAgents } = require("../../modules/agents/agents.js");
const { createProjectLines } = require("../../modules/lines/http.js");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "penecho-fast-chooser-test-"));
after(() => fs.rmSync(temp, { recursive:true, force:true }));
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check, label, ms = 12000) {
  const start = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${label}`);
    await wait(20);
  }
}

test("Workflows.choosePrompt gives all workflow + task info inline, forbids file reading/searching, and omits .penecho file pointers", t => {
  const stateDir = fs.mkdtempSync(path.join(temp, "wf-state-"));
  t.after(() => fs.rmSync(stateDir, { recursive:true, force:true }));
  const store = Workflows.createWorkflows({ directory:stateDir });
  store.create({ name:"weekly-report" });
  store.save("weekly-report", {
    files:[{
      path:"workflow.md",
      text:[
        "---",
        "format: 1",
        "id: weekly-report",
        "name: Weekly status report",
        "version: 1.0.0",
        "description: Compile the team's weekly engineering status report with metrics and blockers.",
        "not for: Quick chat updates or slide decks.",
        "---",
        "",
        "## Step 1 · Draft",
        "- id: draft",
        "- type: normal",
        "- role: writing",
        "",
        "Draft the weekly report.",
        "",
        "## Step 2 · Polish",
        "- id: polish",
        "- type: normal",
        "- role: review",
        "- optional: yes",
        "",
        "Optional polish step.",
        "",
      ].join("\n"),
    }],
  });
  store.create({ name:"blank-draft" });

  const prompt = Workflows.choosePrompt({
    workflows:store.listAll(),
    request:"Please compile this week's engineering status report from the notes below; no extra polish pass needed.",
    project:{ name:"PenEcho", codePaths:["/repo/code"], docsPath:"/repo/docs" },
    title:"Q4 Engineering Updates",
    brief:"- **Goal** Track weekly engineering status across server and UI.",
    decided:[{ text:"Include metrics?", answer:"Yes" }],
    priorExchange:"Last Ask: Summarize sprint 11.\nLast Result: Sprint 11 summary saved.",
    make:{ kind:"doc", label:"Document" },
    attachedFiles:["sprint-12-notes.md", "metrics.png"],
  });

  assert.match(prompt, /do not read any files/i, "explicitly forbids file reading");
  assert.match(prompt, /do not .*search/i, "explicitly forbids searching");
  assert.match(prompt, /do not .*tools|no tools/i, "explicitly forbids calling tools");
  assert.match(prompt, /use only the information/i, "tells agent to use only given info");
  assert.doesNotMatch(prompt, /_all\.md|\.penecho\/workflows/i, "never points agent at external workflow files");

  // Includes custom + shipped auto-selectable workflows with full descriptions, Not for, steps, and optional steps.
  assert.match(prompt, /weekly-report[\s\S]*Compile the team's weekly engineering status report/);
  assert.match(prompt, /Not for: Quick chat updates or slide decks\./);
  assert.match(prompt, /optional[^:\n]*:\s*polish/i);
  assert.match(prompt, /\bcoding\b[\s\S]*A contained change to code/);
  assert.match(prompt, /\bsmall-bug-fix\b[\s\S]*One clear fault/);
  assert.doesNotMatch(prompt, /\bgoal-loop\b/, "manual-only goal-loop is excluded");
  assert.doesNotMatch(prompt, /\bblank-draft\b/, "blank-description workflow is excluded");
  assert.ok(prompt.indexOf("weekly-report") < prompt.indexOf("coding"), "custom workflows listed before shipped ones");

  // Includes complete request & task context.
  assert.match(prompt, /PenEcho/);
  assert.match(prompt, /Q4 Engineering Updates/);
  assert.match(prompt, /Track weekly engineering status/);
  assert.match(prompt, /Include metrics\?.*Yes/);
  assert.match(prompt, /Sprint 11 summary saved/);
  assert.match(prompt, /sprint-12-notes\.md/);
  assert.match(prompt, /metrics\.png/);
  assert.match(prompt, /Please compile this week's engineering status report/);
});

test("Workflows.parseChooseReply parses direct JSON, fenced JSON, markers, optional skips, kind/scope, and rejects unknown or manual-only workflows", t => {
  const stateDir = fs.mkdtempSync(path.join(temp, "wf-parse-"));
  t.after(() => fs.rmSync(stateDir, { recursive:true, force:true }));
  const store = Workflows.createWorkflows({ directory:stateDir });
  store.create({ name:"with-opt" });
  store.save("with-opt", {
    files:[{
      path:"workflow.md",
      text:[
        "---",
        "format: 1",
        "id: with-opt",
        "name: With optional",
        "version: 1.0.0",
        "description: Workflow with an optional step.",
        "not for: Simple questions.",
        "---",
        "",
        "## Step 1 · Main",
        "- id: main",
        "- type: normal",
        "- role: coding",
        "",
        "Main work.",
        "",
        "## Step 2 · Optional check",
        "- id: opt-check",
        "- type: normal",
        "- role: review",
        "- optional: yes",
        "",
        "Optional.",
        "",
      ].join("\n"),
    }],
  });
  const eligible = store.listAll().filter(r => r.enabled && r.valid && r.workflow && r.workflow.auto !== false);

  const r1 = Workflows.parseChooseReply('{"workflow":"with-opt","skip":["opt-check","main","bogus"],"kind":"build","scope":"heavy"}', eligible);
  assert.deepEqual(r1, { workflow:"with-opt", skip:["opt-check"], kind:"build", scope:"heavy" });

  const r2 = Workflows.parseChooseReply('```json\n{"workflow":"none","kind":"research","scope":"light"}\n```', eligible);
  assert.deepEqual(r2, { workflow:"none", skip:[], kind:"research", scope:"light" });

  const r3 = Workflows.parseChooseReply('<!-- penecho: workflow="with-opt" skip="opt-check" -->', eligible);
  assert.equal(r3.workflow, "with-opt");
  assert.deepEqual(r3.skip, ["opt-check"]);

  // Manual-only goal-loop or non-existent workflow falls back to "none".
  const r4 = Workflows.parseChooseReply('{"workflow":"goal-loop","kind":"build"}', eligible);
  assert.equal(r4.workflow, "none");
  assert.equal(r4.kind, "build");

  const r5 = Workflows.parseChooseReply('{"workflow":"does-not-exist"}', eligible);
  assert.equal(r5.workflow, "none");
});

test("agents.chooser builds zero-tool, low-effort, no-project-dir commands across built-in CLI adapters", t => {
  const binDir = fs.mkdtempSync(path.join(temp, "fake-bins-"));
  t.after(() => fs.rmSync(binDir, { recursive:true, force:true }));
  for (const cli of ["claude", "codex", "agy", "pi", "omp", "opencode", "kimi", "dsh"]) {
    const file = path.join(binDir, cli);
    fs.writeFileSync(file, "#!/bin/sh\nexit 0\n", { mode:0o755 });
  }
  const agents = createAgents({
    platform:"darwin",
    fromApps:false,
    env:{ PATH:binDir, HOME:binDir },
    paths:{
      stateDir:binDir,
      penecho:{
        ready:() => true,
        open:({ pick, effort }) => ({ id:"proxy-1", url:"http://127.0.0.1:9999/run/1", secret:"sec", pick, effort }),
      },
    },
  });

  assert.equal(agents.canChoose("claude"), true);
  const cl = agents.chooser("claude", { model:"claude-opus-5-5", effort:"high" });
  assert.ok(cl.args.includes("-p"));
  assert.ok(cl.args.includes("--no-session-persistence"));
  assert.ok(cl.args.includes("--strict-mcp-config"));
  assert.ok(cl.args.includes("--disable-slash-commands"));
  const toolsIdx = cl.args.indexOf("--tools");
  assert.ok(toolsIdx >= 0 && cl.args[toolsIdx + 1] === "", "Claude chooser disables all tools (--tools '')");
  const effIdx = cl.args.indexOf("--effort");
  assert.ok(effIdx >= 0 && cl.args[effIdx + 1] === "low", "Claude chooser forces low effort even when preset is high");
  assert.ok(!cl.args.includes("--add-dir"), "no project folders attached");

  const cx = agents.chooser("codex", { model:"gpt-6.3-astra", effort:"xhigh" });
  assert.ok(cx.args.includes("exec"));
  assert.ok(cx.args.includes("--ephemeral"));
  assert.ok(cx.args.includes("--skip-git-repo-check"));
  assert.ok(cx.args.some(a => a.includes('model_reasoning_effort="low"')), "Codex chooser forces low reasoning effort");

  const agTiered = agents.chooser("antigravity", { model:"gemini-4-neon-xhigh", effort:"xhigh" });
  assert.ok(agTiered.args.includes("--disable-slash-commands"));
  assert.ok(agTiered.args.includes("-p"));
  assert.ok(!agTiered.args.includes("--add-dir"));
  assert.equal(agTiered.args[agTiered.args.indexOf("--model") + 1], "gemini-4-neon");
  assert.equal(agTiered.args[agTiered.args.indexOf("--effort") + 1], "low");

  const agTierless = agents.chooser("antigravity", { model:"gemini-pro-orchestrator", effort:"" });
  assert.equal(agTierless.args[agTierless.args.indexOf("--model") + 1], "gemini-pro-orchestrator");
  assert.equal(agTierless.args.includes("--effort"), false, "tierless Antigravity model with empty effort omits --effort");

  const piCmd = agents.chooser("pi", { model:"anthropic/claude", effort:"high" });
  assert.ok(piCmd.args.includes("--no-tools"));
  assert.ok(piCmd.args.includes("--no-session"));
  assert.equal(piCmd.args[piCmd.args.indexOf("--thinking") + 1], "low");

  const ompCmd = agents.chooser("omp", { model:"anthropic/claude", effort:"high" });
  assert.ok(ompCmd.args.includes("--no-tools"));
  assert.ok(ompCmd.args.includes("--no-session"));
  assert.equal(ompCmd.args[ompCmd.args.indexOf("--thinking") + 1], "low");

  const peCmd = agents.chooser("penecho", { model:"pe-model", effort:"high" });
  assert.ok(peCmd.args.includes("--no-tools"));
  assert.equal(peCmd.input, "stream-json");
});

// ---------- End-to-end Service + Autopilot + WorkflowRun integration tests ----------

const agentScript = path.join(temp, "fast-chooser-agent.js");
const configPath = path.join(temp, "fast-chooser-config.json");
const logPath = path.join(temp, "fast-chooser-calls.jsonl");
fs.writeFileSync(agentScript, `
const fs = require("fs");
const args = process.argv.slice(2);
const say = o => console.log(JSON.stringify(o));
const isChoose = args.includes("--choose");
const model = args.includes("--model") ? args[args.indexOf("--model") + 1] : "";
const effort = args.includes("--effort") ? args[args.indexOf("--effort") + 1] : "";
let prompt = "";
process.stdin.on("data", d => prompt += d).on("end", () => {
  const cfg = JSON.parse(fs.readFileSync(${JSON.stringify(configPath)}, "utf8"));
  const cwdFiles = (() => { try { return fs.readdirSync(process.cwd()); } catch { return []; } })();
  fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({
    mode: isChoose ? "choose" : "work",
    model,
    effort,
    cwd: process.cwd(),
    cwdFiles,
    args,
    prompt,
    line: process.env.PENECHO_LINE || "",
    at: Date.now(),
  }) + "\\n");

  if (isChoose) {
    const c = (cfg.choosers || {})[model] || cfg.chooser || {};
    if (c.badEffort && effort === "low") {
      setTimeout(() => {
        process.stderr.write('UNSUPPORTED_REASONING_EFFORT: provider "magpie" model "' + model + '" does not support reasoning effort "low"');
        process.exit(1);
      }, c.badEffortDelay || 0);
      return;
    }
    if (c.hang) { setInterval(() => {}, 1000); return; }
    setTimeout(() => {
      if (c.limit) { process.stderr.write("You've hit your usage limit. Try again at 11:59 PM."); process.exit(1); }
      if (c.error) { process.stderr.write("Chooser failed: 502 Bad Gateway"); process.exit(1); }
      const reply = typeof c.reply === "string" ? c.reply : JSON.stringify(c.reply || { workflow: "none" });
      process.stdout.write(reply);
      process.exit(0);
    }, c.delay || 5);
    return;
  }

  const list = Array.isArray((cfg.workSeq || {})[model]) ? cfg.workSeq[model] : null;
  const idxFile = ${JSON.stringify(path.join(temp, "seq-"))} + model;
  let w = (cfg.works || {})[model] || cfg.work || {};
  if (list) {
    let idx = 0;
    try { idx = Number(fs.readFileSync(idxFile, "utf8")) || 0; } catch {}
    fs.writeFileSync(idxFile, String(idx + 1));
    w = list[Math.min(idx, list.length - 1)] || w;
  }
  setTimeout(() => {
    if (w.limit) { process.stderr.write("You've hit your usage limit. Try again at 11:59 PM."); process.exit(1); }
    if (w.error) { process.stderr.write("Work error"); process.exit(1); }
    const text = w.text || "Done. Review: P0=0 P1=0 P2=0 P3=0";
    say({ type: "system", subtype: "init", session_id: "s-" + Math.random().toString(36).slice(2) });
    say({ type: "assistant", message: { content: [{ type: "text", text }] } });
    say({ type: "result", subtype: "success", is_error: false, result: text });
    process.exit(0);
  }, w.delay || 10);
});
`);

const setPlan = val => {
  for (const f of fs.readdirSync(temp)) if (f.startsWith("seq-")) fs.rmSync(path.join(temp, f), { force:true });
  fs.writeFileSync(configPath, JSON.stringify(val));
};
const readCalls = () => {
  try { return fs.readFileSync(logPath, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse); }
  catch { return []; }
};

let seqCounter = 0;
function makeEnv(t) {
  fs.rmSync(logPath, { force:true });
  setPlan({});
  const mkAdapter = label => ({
    name:label,
    mono:"Fc",
    color:"#111",
    role:"Build",
    resolve:() => ({ command:process.execPath, prefixArgs:[agentScript] }),
    command:(launch, { model, effort } = {}) => ({
      command:launch.command,
      args:[...launch.prefixArgs, ...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : [])],
    }),
    choose:(launch, { model, effort } = {}) => ({
      command:launch.command,
      args:[...launch.prefixArgs, "--choose", ...(model ? ["--model", model] : []), "--effort", effort || "low"],
      keeps:true,
    }),
  });
  const agents = createAgents({
    env:{ PATH:"" },
    extra:{
      alpha:mkAdapter("Alpha"),
      beta:mkAdapter("Beta"),
      gamma:mkAdapter("Gamma"),
    },
  });
  const n = ++seqCounter;
  const directory = path.join(temp, `svc-${n}`);
  const docsPath = path.join(temp, `docs-${n}`);
  const codePath = path.join(temp, `code-${n}`);
  fs.mkdirSync(directory, { recursive:true });
  fs.mkdirSync(docsPath, { recursive:true });
  fs.mkdirSync(codePath, { recursive:true });
  fs.writeFileSync(path.join(codePath, "SECRET_DO_NOT_READ.txt"), "top-secret");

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
  const { service, orchestrator } = lines;
  const project = service.store.create({ name:"FastDemo", docsPath, codePaths:[codePath] });
  project.defaultAgent = "alpha";
  const pAlpha = service.presets.add({ agent:"alpha", name:"Alpha Plan", model:"m-alpha", effort:"high" });
  const pBeta = service.presets.add({ agent:"beta", name:"Beta Build", model:"m-beta", effort:"xhigh" });
  const pGamma = service.presets.add({ agent:"gamma", name:"Gamma Check", model:"m-gamma", effort:"medium" });
  t.after(() => lines.close());
  return { lines, service, orchestrator, project, docsPath, codePath, pAlpha, pBeta, pGamma };
}

const readDoc = (f, slug) => F.parseLine(f.service.readDoc(f.project, slug));
const readDetail = (f, slug, workId) => F.splitFront(f.service.store.readText(f.project, F.detailPath(slug, workId)).text).front;
const waitRest = (f, slug) => until(
  () => !f.service.heldWorks(f.project, slug).length && !f.service.startingWorks.size && !["working", "not-started"].includes(readDoc(f, slug).status) && readDoc(f, slug),
  `Line ${slug} to rest`,
);

test("Auto mode runs dedicated zero-tool Choose Workflow step in isolated empty cwd, then launches Step 1 directly on Step 1's role model with zero discarded Works", async t => {
  const f = makeEnv(t);
  f.service.workflows.setRoles({
    roles:{
      research:[f.pAlpha.id],
      coding:[f.pBeta.id],
      review:[f.pGamma.id],
    },
  });
  setPlan({
    choosers:{
      "m-alpha":{ reply:{ workflow:"coding", skip:[], kind:"build", scope:"standard" } },
    },
    works:{
      "m-beta":{ text:"Implemented the export endpoint and unit tests." },
      "m-gamma":{ text:"Verified clean.\nReview: P0=0 P1=0 P2=0 P3=0" },
    },
  });

  // Request starts with "Research..." so guessed kind is research (pAlpha chooses workflow),
  // chooser picks "coding" workflow -> Step 1 must start directly on pBeta (coding role) with 0 discarded Works!
  const made = await f.orchestrator.start(f.project, {
    goal:"Research and implement a new streaming CSV export endpoint with validation and unit tests",
    preset:"auto",
    requestId:require("node:crypto").randomUUID(),
  });
  const finalDoc = await waitRest(f, made.line);
  const calls = readCalls();

  assert.equal(calls.length, 3, "1 fast choose call + 1 Step 1 build Work + 1 Step 2 review Work");
  assert.equal(calls[0].mode, "choose");
  assert.equal(calls[0].model, "m-alpha", "Research role model ran the Choose Workflow step");
  assert.equal(calls[0].effort, "low", "Choose Workflow step ran at low effort for maximum speed");
  assert.notEqual(calls[0].cwd, f.codePath, "chooser did not run in code folder");
  assert.notEqual(calls[0].cwd, f.docsPath, "chooser did not run in docs folder");
  assert.deepEqual(calls[0].cwdFiles, [], "chooser ran in an empty isolated folder with zero readable files");
  assert.match(calls[0].prompt, /do not read any files/i);
  assert.match(calls[0].prompt, /\bcoding\b[\s\S]*A contained change to code/);
  assert.doesNotMatch(calls[0].prompt, /\.penecho\/workflows|_all\.md/);

  // Step 1 ran directly on m-beta at its full xhigh effort with Step 1 instructions already inlined!
  assert.equal(calls[1].mode, "work");
  assert.equal(calls[1].model, "m-beta");
  assert.equal(calls[1].effort, "xhigh");
  assert.match(calls[1].prompt, /PenEcho chose the workflow "coding"/);
  assert.match(calls[1].prompt, /## Step 1 · Build/);
  assert.doesNotMatch(calls[1].prompt, /PenEcho Workflows: start reply with/);

  assert.equal(calls[2].mode, "work");
  assert.equal(calls[2].model, "m-gamma");

  const allWorks = finalDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(allWorks.length, 2, "zero discarded chooser Work — only Work 1 (Build) and Work 2 (Review)");
  assert.ok(allWorks.every(w => !w.off), "no discarded Work cluttering the Task");
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(finalDoc.front["chosen agent"], "auto");
});

test("Manual chosen model runs fast low-effort Choose Workflow step, keeps Step 1 at its full configured effort, and applies optional skips", async t => {
  const f = makeEnv(t);
  f.service.workflows.setRoles({
    roles:{
      coding:[f.pBeta.id],
      review:[f.pGamma.id],
    },
  });
  f.service.workflows.create({ name:"two-plus-opt" });
  f.service.workflows.save("two-plus-opt", {
    files:[{
      path:"workflow.md",
      text:[
        "---",
        "format: 1",
        "id: two-plus-opt",
        "name: Build with optional docs",
        "version: 1.0.0",
        "description: Build code, optionally write docs, then review.",
        "not for: Simple questions.",
        "---",
        "",
        "## Step 1 · Build",
        "- id: build",
        "- type: normal",
        "- role: coding",
        "",
        "Build the change.",
        "",
        "## Step 2 · Docs",
        "- id: docs",
        "- type: normal",
        "- role: writing",
        "- optional: yes",
        "",
        "Write external docs.",
        "",
        "## Step 3 · Review",
        "- id: review",
        "- type: review",
        "- role: review",
        "- checks: build",
        "",
      ].join("\n"),
    }],
  });

  setPlan({
    choosers:{
      "m-alpha":{ reply:{ workflow:"two-plus-opt", skip:["docs"], kind:"build", scope:"standard" } },
    },
    works:{
      "m-alpha":{ text:"Built the internal helper cleanly." },
      "m-gamma":{ text:"Reviewed clean.\nReview: P0=0 P1=0 P2=0 P3=0" },
    },
  });

  const made = await f.orchestrator.start(f.project, {
    goal:"Build the internal retry helper with unit tests (no external docs needed)",
    preset:f.pAlpha.id,
    requestId:require("node:crypto").randomUUID(),
  });
  const finalDoc = await waitRest(f, made.line);
  const calls = readCalls();

  assert.equal(calls.length, 3, "choose (m-alpha low) -> Step 1 (m-alpha high) -> Step 3 review (m-gamma); optional Step 2 skipped");
  assert.deepEqual(
    calls.map(c => `${c.mode}:${c.model}:${c.effort}`),
    ["choose:m-alpha:low", "work:m-alpha:high", "work:m-gamma:medium"],
  );
  assert.equal(finalDoc.front["workflow skip"], "docs");
  assert.equal(finalDoc.front["chosen agent"], f.pAlpha.id);
  assert.equal(readDetail(f, made.line, "work-1")["agent selection"], "manual");
});

test("When Choose Workflow returns workflow='none' (with refined kind), Work 1 runs directly without workflow catalog clutter", async t => {
  const f = makeEnv(t);
  f.service.workflows.setRoles({
    roles:{
      planning:[f.pAlpha.id],
      design:[f.pBeta.id],
    },
  });
  setPlan({
    choosers:{
      "m-alpha":{ reply:{ workflow:"none", kind:"design", scope:"standard" } },
    },
    works:{
      "m-beta":{ text:"Answered and sketched the colour palette directly." },
      "m-alpha":{ text:"Answered on alpha." },
    },
  });

  const made = await f.orchestrator.start(f.project, {
    goal:"Suggest three cohesive warm neutral hex palettes for our settings header and explain the contrast ratios in detail",
    preset:"auto",
    requestId:require("node:crypto").randomUUID(),
  });
  const finalDoc = await waitRest(f, made.line);
  const calls = readCalls();

  assert.equal(calls.length, 2, "1 fast choose call + 1 direct Work");
  assert.equal(calls[0].mode, "choose");
  assert.equal(calls[1].mode, "work");
  assert.equal(calls[1].model, "m-beta", "Auto re-aligned Work 1 to the Design role model returned by the chooser's kind");
  assert.doesNotMatch(calls[1].prompt, /PenEcho Workflows:/, "Work 1 receives zero workflow catalog noise");
  assert.equal(finalDoc.front.workflow, undefined);
  assert.equal(readDetail(f, made.line, "work-1")["workflow pick"], "none");
});

test("Fast Choose Workflow integrates with <5ms Grill Fast-Pass on format:2 workflows when criteria are already explicit", async t => {
  const f = makeEnv(t);
  f.service.workflows.setRoles({
    roles:{
      planning:[f.pAlpha.id],
      coding:[f.pBeta.id],
      review:[f.pGamma.id],
    },
  });
  setPlan({
    choosers:{
      "m-beta":{ reply:{ workflow:"feature-dev", kind:"build", scope:"standard" } },
    },
    works:{
      "m-alpha":{ text:"## Spec\nDetailed design spec." },
      "m-beta":{ text:"Implemented spec and tests." },
      "m-gamma":{ text:"- [PASS] C1 | Verified\n- [PASS] C2 | Verified\nChecks: pass=2 fail=0 unverified=0" },
    },
  });

  const made = await f.orchestrator.start(f.project, {
    goal:"Build the token export CLI flag. Just run with no questions:\n- Export JSON usage summary on `--export-tokens`\n- Exit 0 with valid JSON and pass unit tests",
    preset:"auto",
    requestId:require("node:crypto").randomUUID(),
  });
  const finalDoc = await waitRest(f, made.line);
  const calls = readCalls();

  // Step 1 (requirements grill) was fast-passed in <5ms with 0 Grill LLM calls!
  assert.equal(calls[0].mode, "choose");
  assert.equal(finalDoc.front["workflow skip"], "requirements", "Step 1 Grill fast-passed after chooser picked feature-dev");
  assert.equal(finalDoc.front["workflow state"], "done");
  assert.equal(calls.filter(c => c.mode === "work").length, 3, "Only Spec (Step 2), Build (Loop Step 1), and Verify (Loop Step 2) ran");
});

test("Quota limit during Choose Workflow fails over to next eligible chooser and hands Step 1 to Step 1's role", async t => {
  const f = makeEnv(t);
  f.service.workflows.setRoles({
    roles:{
      planning:[f.pGamma.id],
      coding:[f.pBeta.id],
      review:[f.pGamma.id],
    },
  });
  setPlan({
    choosers:{
      "m-alpha":{ limit:true },
      "m-gamma":{ reply:{ workflow:"coding", kind:"build", scope:"standard" } },
    },
    works:{
      "m-beta":{ text:"Built feature after chooser failover." },
      "m-gamma":{ text:"Verified clean.\nReview: P0=0 P1=0 P2=0 P3=0" },
    },
  });

  // User manually selected pAlpha on a research-kind prompt, which hits usage limit during Choose Workflow -> fails over to Auto chooser (pGamma in research),
  // which picks "coding" -> Step 1 runs on pBeta (coding role)!
  f.service.workflows.setRoles({
    roles:{
      research:[f.pGamma.id],
      coding:[f.pBeta.id],
      review:[f.pGamma.id],
    },
  });
  const made = await f.orchestrator.start(f.project, {
    goal:"Investigate the root cause of webhook signature verification failures across multi-region edges",
    preset:f.pAlpha.id,
    requestId:require("node:crypto").randomUUID(),
  });
  const finalDoc = await waitRest(f, made.line);
  const calls = readCalls();

  assert.equal(calls[0].mode, "choose");
  assert.equal(calls[0].model, "m-alpha");
  assert.equal(calls[1].mode, "choose");
  assert.equal(calls[1].model, "m-gamma");
  assert.equal(calls[2].mode, "work");
  assert.equal(calls[2].model, "m-beta", "Step 1 handed to coding role after manual model hit quota limit");
  assert.equal(finalDoc.front["workflow state"], "done");
});

test("Manual Change Workflow while Choose Workflow step is in flight aborts chooser immediately and starts user's chosen workflow", async t => {
  const f = makeEnv(t);
  f.service.workflows.setRoles({
    roles:{
      coding:[f.pBeta.id],
      review:[f.pGamma.id],
    },
  });
  setPlan({
    choosers:{
      "m-beta":{ hang:true },
    },
    works:{
      "m-beta":{ text:"Fixed the bug under user's manually changed workflow." },
      "m-gamma":{ text:"Reviewed clean.\nReview: P0=0 P1=0 P2=0 P3=0" },
    },
  });

  const made = await f.orchestrator.start(f.project, {
    goal:"Fix the intermittent race condition in websocket reconnect backoff",
    preset:"auto",
    requestId:require("node:crypto").randomUUID(),
  });

  // Wait until chooser subprocess has actually spawned and openLineView exposes workflowChoosing.
  await until(() => readCalls().some(c => c.mode === "choose"), "chooser subprocess to start");
  const openDuring = await f.service.openLineView(f.project, made.line);
  assert.ok(openDuring.line.workflowChoosing, "UI shows Choosing a workflow while fast chooser is running");

  // User clicks Change workflow -> small-bug-fix while chooser is hanging!
  await WorkflowRun.changeWorkflow(f.service, f.project, made.line, { workflow:"small-bug-fix" });
  const finalDoc = await waitRest(f, made.line);

  assert.match(finalDoc.front.workflow, /^small-bug-fix@/);
  assert.equal(finalDoc.front["workflow state"], "done");
});

test("dsh chooser picks model-supported lowest effort (low for DeepSeek Flash Max on opencode-go, off for official DeepSeek Flash) and disables all 17 tool/title/skill plugins", t => {
  const dshHome = fs.mkdtempSync(path.join(temp, "dsh-home-"));
  const binDir = fs.mkdtempSync(path.join(temp, "dsh-bin-"));
  t.after(() => {
    fs.rmSync(dshHome, { recursive:true, force:true });
    fs.rmSync(binDir, { recursive:true, force:true });
  });
  const headlessDir = path.join(dshHome, "profiles", "headless");
  fs.mkdirSync(headlessDir, { recursive:true });
  fs.writeFileSync(path.join(headlessDir, "package.json"), JSON.stringify({
    name:"dsh-profile-headless",
    dsh:{ profile:{ bundles:["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-headless"] } },
  }));
  fs.writeFileSync(path.join(headlessDir, "cordis.patch.yml"), [
    "- id: llm-pi-ai",
    "  config:",
    "    providers:",
    "      magpie:",
    "        api: openai-completions",
    "        baseURL: https://example.com/v1",
    "        apiKeyEnv: MAGPIE_API_KEY",
    "        models:",
    "          - id: opencode-go/deepseek-v4.1-flash",
    "            name: DeepSeek V4.1 Flash",
    "            reasoningEfforts:",
    "              low: low",
    "              high: high",
    "              max: max",
    "- id: agent-default-model",
    "  config:",
    "    provider: magpie",
    "    model: opencode-go/deepseek-v4.1-flash",
    "    reasoningEffort: max",
    "",
  ].join("\n"));

  const dshBin = path.join(binDir, "dsh");
  fs.writeFileSync(dshBin, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "0.2.5"; exit 0; fi\nexit 0\n', { mode:0o755 });

  const agents = createAgents({
    platform:"darwin",
    fromApps:false,
    env:{ PATH:binDir, HOME:dshHome, DSH_HOME:dshHome, DSH_CLI_PATH:dshBin },
  });

  // Preset configured at max effort on magpie/opencode-go/deepseek-v4.1-flash (which supports low/high/max, NOT off):
  const flashMax = agents.chooser("dsh", { model:"magpie/opencode-go/deepseek-v4.1-flash", effort:"max" });
  assert.ok(Array.isArray(flashMax.dshPatch), "dshPatch present");
  const modelEntry = flashMax.dshPatch.find(e => e.id === "agent-default-model");
  assert.deepEqual(modelEntry, {
    id:"agent-default-model",
    config:{ provider:"magpie", model:"opencode-go/deepseek-v4.1-flash", reasoningEffort:"low" },
  }, "selects low effort (skipping unsupported off and overriding max)");
  for (const disabledId of ["session-title-llm", "agent-instructions", "skill-filesystem", "tool-bash", "tool-fs", "tool-fs-search", "tool-web"]) {
    assert.ok(flashMax.dshPatch.some(e => e.id === disabledId && e.disabled === true), `disables ${disabledId}`);
  }
  assert.equal(flashMax.earlyExitOnResult, true);

  // preserveEffort fallback keeps max when requested:
  const preserved = agents.chooser("dsh", { model:"magpie/opencode-go/deepseek-v4.1-flash", effort:"max", preserveEffort:true });
  assert.equal(preserved.dshPatch.find(e => e.id === "agent-default-model")?.config?.reasoningEffort, "max");

  // Official DeepSeek Flash supports "off", so chooser drops all the way to "off":
  const officialFlash = agents.chooser("dsh", { model:"deepseek-official/deepseek-flash", effort:"max" });
  assert.equal(officialFlash.dshPatch.find(e => e.id === "agent-default-model")?.config?.reasoningEffort, "off");
});

test("UNSUPPORTED_REASONING_EFFORT during Choose Workflow retries once at the preset's configured effort and succeeds cleanly", async t => {
  const f = makeEnv(t);
  f.service.workflows.setRoles({
    roles:{
      coding:[f.pBeta.id],
      review:[f.pGamma.id],
    },
  });
  setPlan({
    choosers:{
      "m-beta":{
        badEffort:true,
        reply:{ workflow:"small-bug-fix", skip:[], kind:"build", scope:"standard" },
      },
    },
    works:{
      "m-beta":{ text:"Fixed bug cleanly after effort fallback." },
      "m-gamma":{ text:"Verified.\nReview: P0=0 P1=0 P2=0 P3=0" },
    },
  });

  const made = await f.orchestrator.start(f.project, {
    goal:"Fix the off-by-one pagination cursor bug in the project list endpoint",
    preset:f.pBeta.id,
    requestId:require("node:crypto").randomUUID(),
  });
  const finalDoc = await waitRest(f, made.line);
  const calls = readCalls();

  assert.equal(calls[0].mode, "choose");
  assert.equal(calls[0].effort, "low", "first tried low effort");
  assert.equal(calls[1].mode, "choose");
  assert.equal(calls[1].effort, "xhigh", "automatically retried at preset's configured effort");
  assert.equal(calls[2].mode, "work");
  assert.match(finalDoc.front.workflow, /^small-bug-fix@/);
  assert.equal(finalDoc.front["workflow state"], "done");
});

test("Never stuck at Choose Workflow: chooser timeout or crash kills child, clears workflowChoosing, stamps workflow pick='none', and runs Work 1 immediately", async t => {
  const f = makeEnv(t);
  f.service.chooseWorkflowTimeoutMs = 120;
  setPlan({
    choosers:{
      "m-alpha":{ hang:true },
      "m-beta":{ error:true },
    },
    works:{
      "m-alpha":{ text:"Completed Work 1 directly after chooser timeout without hanging!" },
      "m-beta":{ text:"Completed Work 1 directly after chooser crash without hanging!" },
    },
  });

  // 1. Hung chooser times out after 120ms -> never leaves Run stuck; fails open to Work 1 immediately!
  const t0 = Date.now();
  const hungLine = await f.orchestrator.start(f.project, {
    goal:"Implement a comprehensive multi-region failover health check dashboard",
    preset:f.pAlpha.id,
    requestId:require("node:crypto").randomUUID(),
  });
  const hungFinal = await waitRest(f, hungLine.line);
  const elapsed = Date.now() - t0;

  assert.ok(elapsed < 4000, `hung chooser failed open quickly (${elapsed}ms) instead of hanging`);
  assert.equal(hungFinal.status, "done");
  assert.equal(hungFinal.steps.find(s => s.id === "work-1")?.done, true);
  const hungDet = readDetail(f, hungLine.line, "work-1");
  assert.equal(hungDet["workflow pick"], "none");
  assert.equal(hungDet["workflow chooser fallback"], "direct");
  const hungView = await f.service.openLineView(f.project, hungLine.line);
  assert.ok(!hungView.line.workflowChoosing, "workflowChoosing cleared cleanly");

  const hungWorkCall = readCalls().find(c => c.mode === "work" && c.model === "m-alpha");
  assert.ok(hungWorkCall, "Work 1 ran immediately");
  assert.doesNotMatch(hungWorkCall.prompt, /PenEcho Workflows: start reply with/, "did not fall back to slow inline workflow choosing inside Work 1");

  // 2. Crashed chooser (502 Bad Gateway) -> fails open immediately to Work 1!
  const crashLine = await f.orchestrator.start(f.project, {
    goal:"Refactor the markdown parser tokenizer to support nested callouts",
    preset:f.pBeta.id,
    requestId:require("node:crypto").randomUUID(),
  });
  const crashFinal = await waitRest(f, crashLine.line);
  assert.equal(crashFinal.status, "done");
  assert.equal(crashFinal.steps.find(s => s.id === "work-1")?.done, true);
  assert.equal(readDetail(f, crashLine.line, "work-1")["workflow pick"], "none");
  assert.equal(readDetail(f, crashLine.line, "work-1")["workflow chooser fallback"], "direct");
});

test("Workflows.choosePrompt preserves complete >6000-char request and full 160-char workflow exclusion text without truncation", t => {
  const stateDir = fs.mkdtempSync(path.join(temp, "wf-no-trunc-"));
  t.after(() => fs.rmSync(stateDir, { recursive:true, force:true }));
  const store = Workflows.createWorkflows({ directory:stateDir });
  const fullDesc = "Run a multi-stage verification and rollout pipeline across services, migrations, schema contracts, staging smoke tests, and production readiness checks today.".padEnd(200, ".");
  const fullNotFor = "Single-file fixes, quick questions, or tasks where the user explicitly asked for a plain direct reply with no multi-step review or rollout pipeline attached!!";
  assert.equal(fullDesc.length, 200);
  assert.equal(fullNotFor.length, 158);

  store.create({ name:"full-bounds" });
  store.save("full-bounds", {
    files:[{
      path:"workflow.md",
      text:[
        "---",
        "format: 1",
        "id: full-bounds",
        "name: Full bounds workflow",
        "version: 1.0.0",
        `description: ${fullDesc}`,
        `not for: ${fullNotFor}`,
        "---",
        "",
        "## Step 1 · Run",
        "- id: run",
        "- type: normal",
        "- role: coding",
        "",
        "Run it.",
        "",
      ].join("\n"),
    }],
  });

  const tailInstruction = "DECISIVE_TAIL_INSTRUCTION: Do NOT run any multi-step rollout pipeline; just reply directly with one short explanation.";
  const longRequest = `Logs:\n${"frame=0x10042 status=retry\n".repeat(320)}\n${tailInstruction}`;
  assert.ok(longRequest.length > 8000, "request exceeds old 6,000-char cap");

  const prompt = Workflows.choosePrompt({
    workflows:store.listAll(),
    request:longRequest,
    attachedFiles:Array.from({ length:15 }, (_, i) => `/tmp/file-${i + 1}.txt`),
  });

  assert.ok(prompt.includes(fullDesc), "preserves full 200-char workflow description");
  assert.ok(prompt.includes(`Not for: ${fullNotFor}`), "preserves full 158-char Not for exclusion text without clipping at 140");
  assert.ok(prompt.includes(tailInstruction), "preserves decisive instructions past 6,000 characters");
  assert.ok(prompt.includes("file-15.txt"), "preserves all attached filenames past 12");
});

test("Shared chooser deadline caps total Choose Workflow duration across retries and quota failovers instead of multiplying timeout per attempt", async t => {
  const Ask = require("../../modules/agents/ask.js");
  const f = makeEnv(t);
  f.service.chooseWorkflowTimeoutMs = 2500;

  const waitMsHistory = [];
  const origRunAgent = Ask.runAgent;
  t.after(() => { Ask.runAgent = origRunAgent; });
  Ask.runAgent = (cmd, prompt, opts = {}) => {
    waitMsHistory.push({ waitMs:opts.waitMs, at:Date.now() });
    return origRunAgent(cmd, prompt, opts);
  };

  // Case 1: Effort retry (first call spends 200ms before UNSUPPORTED_REASONING_EFFORT, retry hangs).
  // Old behavior gave the retry a fresh full 2500ms timeout; shared deadline reduces retry waitMs by elapsed time and caps total chooser duration at ~2500ms.
  setPlan({
    choosers:{
      "m-beta":{ badEffort:true, badEffortDelay:200, hang:true },
    },
    works:{
      "m-beta":{ text:"Work 1 ran right at the shared 2500ms deadline." },
    },
  });

  const made = await f.orchestrator.start(f.project, {
    goal:"Implement a distributed token bucket rate limiter with Redis Lua scripts",
    preset:f.pBeta.id,
    requestId:require("node:crypto").randomUUID(),
  });
  await waitRest(f, made.line);
  const calls1 = readCalls();
  const choose1 = calls1.filter(c => c.mode === "choose");
  const work1 = calls1.find(c => c.mode === "work");
  assert.equal(choose1.length, 2, "initial low-effort call + preserveEffort retry both ran");
  assert.ok(work1, "Work 1 spawned after shared deadline expired");
  assert.equal(waitMsHistory.length, 2, "two Ask.runAgent attempts recorded");
  assert.ok(waitMsHistory[1].waitMs < f.service.chooseWorkflowTimeoutMs - 150, `retry waitMs (${waitMsHistory[1].waitMs}ms) must be reduced by first attempt elapsed time`);
  assert.ok(
    (waitMsHistory[1].at - waitMsHistory[0].at) + waitMsHistory[1].waitMs <= f.service.chooseWorkflowTimeoutMs + 50,
    "shared deadline caps total chooser wait across retries instead of multiplying per attempt",
  );

  // Case 2: Quota failover (first chooser hits limit at 200ms, failover chooser hangs).
  waitMsHistory.length = 0;
  fs.rmSync(logPath, { force:true });
  f.service.workflows.setRoles({ roles:{ coding:[f.pGamma.id] } });
  setPlan({
    choosers:{
      "m-alpha":{ limit:true, delay:200 },
      "m-gamma":{ hang:true },
    },
    works:{
      "m-gamma":{ text:"Failover Work 1 ran within shared 2500ms chooser deadline." },
    },
  });

  const made2 = await f.orchestrator.start(f.project, {
    goal:"Build a streaming NDJSON parser with backpressure handling and unit tests",
    preset:f.pAlpha.id,
    requestId:require("node:crypto").randomUUID(),
  });
  await waitRest(f, made2.line);
  const calls2 = readCalls();
  const work2 = calls2.find(c => c.mode === "work");
  assert.ok(work2 && work2.model === "m-gamma", "Work 1 ran on failover model");
  assert.equal(waitMsHistory.length, 2, "initial chooser + failover chooser both ran");
  assert.ok(waitMsHistory[1].waitMs < f.service.chooseWorkflowTimeoutMs - 150, `failover waitMs (${waitMsHistory[1].waitMs}ms) must be reduced by first attempt elapsed time`);
  assert.ok(
    (waitMsHistory[1].at - waitMsHistory[0].at) + waitMsHistory[1].waitMs <= f.service.chooseWorkflowTimeoutMs + 50,
    "shared deadline caps total chooser wait across quota failovers instead of multiplying per attempt",
  );
});
