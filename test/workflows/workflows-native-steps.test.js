"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("../helpers/dom.js");

const { Service } = require("../../modules/lines/service.js");
const { createProjectLines } = require("../../modules/lines/http.js");
const F = require("../../modules/projects/format.js");
const Activity = require("../../modules/agents/activity.js");
const Workflows = require("../../modules/workflows/workflows.js");
const WorkflowRun = require("../../modules/workflows/workflow-run.js");

async function until(find, what = "condition", timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const value = find();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

function makeStreamingFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wf-native-"));
  const directory = path.join(root, "state");
  fs.mkdirSync(directory, { recursive:true });

  const script = path.join(root, "runner.cjs");
  fs.writeFileSync(script, `
const plan = JSON.parse(process.argv[2]), resume = process.argv[3], say = o => console.log(JSON.stringify(o));
require("node:readline").createInterface({ input:process.stdin }).once("line", line => {
  require("node:fs").writeFileSync(plan.promptFile, JSON.parse(line).message.content.map(p => p.text || "").join(""));
  const id = resume || plan.session;
  say({ type:"system", subtype:"init", session_id:id, model:plan.model || "fixture" });
  const chunks = Array.isArray(plan.streamChunks) ? plan.streamChunks : [];
  let tMs = 5;
  for (const ch of chunks) {
    const wait = ch.delay || 15;
    tMs += wait;
    setTimeout(() => {
      say({ type:"stream_event", event:{ type:"content_block_delta", delta:{ type:"text_delta", text:ch.text } } });
    }, tMs);
  }
  (plan.tools || []).forEach((call, n) => {
    tMs += call.delay || 15;
    setTimeout(() => say({ type:"assistant", message:{ id:"call-" + n, model:plan.model || "fixture", content:[{ type:"tool_use", id:"tool-" + n, name:call.name || "Read", input:call.input }] } }), tMs);
  });
  const endAt = Math.max(tMs + 10, plan.delay || 20);
  setTimeout(() => {
    if (plan.result) {
      say({ type:"assistant", message:{ id:plan.promptFile, model:plan.model || "fixture", usage:{ input_tokens:20, cache_read_input_tokens:0, cache_creation_input_tokens:0, output_tokens:20 }, content:[{ type:"text", text:plan.result }] } });
    }
    say({ type:"result", session_id:id, is_error:false, result:plan.result || "Done." });
    process.stdin.unref();
  }, endAt);
});`);

  const presets = [
    { id:"p-claude", name:"Claude Code · opus", agent:"claude", model:"claude-opus-4-6", effort:"high", available:true, showInPicker:true, allowDelegation:true },
    { id:"p-codex", name:"Codex · gpt-5", agent:"codex", model:"gpt-5.3-codex", effort:"high", available:true, showInPicker:true, allowDelegation:true },
  ];
  const calls = [], plans = [];
  const agents = {
    available:() => [{ id:"claude", name:"Claude Code", available:true }, { id:"codex", name:"Codex", available:true }],
    command:(agent, { workdir, resume, model }) => {
      const next = plans.shift() || {};
      const plan = { session:`session-${calls.length + 1}`, model:model || agent, ...next, promptFile:path.join(root, `prompt-${calls.length}`) };
      calls.push({ agent, resume, model:plan.model, prompt:() => fs.readFileSync(plan.promptFile, "utf8") });
      return { command:process.execPath, args:[script, JSON.stringify(plan), resume || ""], cwd:workdir, input:"stream-json", ownInstructions:true };
    },
  };

  const service = new Service({
    directory,
    agents,
    autoWatch:false,
    memory:{ home:root, env:{} },
    conversations:{ home:root, env:{} },
  });
  service.presets = {
    list:() => ({ presets, default:"p-claude" }),
    get:id => presets.find(p => p.id === id) || null,
    handOver:p => (p && !p.auto ? { model:p.model, effort:p.effort } : {}),
    nameFor:p => p?.name || p?.agent || "",
  };
  const project = service.store.create({ name:"Workflow Native Test", docsPath:path.join(root, "docs") });
  project.follow = false;

  t.after(async () => {
    for (const job of service.runningJobs()) await service.stopWork(project, job.slug).catch(() => {});
    service.close();
    fs.rmSync(root, { recursive:true, force:true });
  });

  const doc = slug => F.parseLine(service.readDoc(project, slug));
  const lineView = slug => {
    const text = service.readDoc(project, slug);
    const d = F.parseLine(text);
    return service.lineFrom(project, { slug, path:`lines/${slug}.md`, title:d.title, doc:d, text, mtime:Date.now() });
  };
  const detail = (slug, stepId) => {
    const rel = F.detailPath(slug, stepId);
    const text = service.store.readText(project, rel).text;
    return { text, front:F.splitFront(text).front };
  };
  const rest = slug => until(() => !service.heldWorks(project, slug).length && doc(slug).status !== "working" && doc(slug), "Line to come to rest");
  return { service, project, calls, plans, doc, lineView, detail, rest, directory, root };
}

test("activity parsers emit streamText for chunked deltas across Claude, Codex, Antigravity, ACP, Pi, OpenCode, and dsh", () => {
  // Claude stream_event
  const claude = Activity.parseLine({ type:"stream_event", event:{ type:"content_block_delta", delta:{ type:"text_delta", text:'<!-- penecho: workflow="small-bug-fix" -->\n' } } });
  assert.equal(claude[0]?.streamText, '<!-- penecho: workflow="small-bug-fix" -->\n');

  // Codex exec item.updated
  const codex = Activity.parseLine({ type:"item.updated", item:{ type:"agent_message", text:'<!-- penecho: workflow="coding" -->' } });
  assert.equal(codex[0]?.streamText, '<!-- penecho: workflow="coding" -->');
  assert.equal(codex[0]?.streamReplace, true);

  // Codex app-server delta
  const appDelta = Activity.parseAppServer({ method:"item/agentMessage/delta", params:{ delta:'<!-- penecho: workflow="coding" -->' } });
  assert.equal(appDelta[0]?.streamText, '<!-- penecho: workflow="coding" -->');

  // Antigravity stream-json step_update
  const agyState = {};
  const agy1 = Activity.parseDialect("antigravity", { event:"step_update", step_update:{ step_index:1, step_type:"agent_response", state:"RUNNING", text_delta:"<!-- penecho: " } }, agyState);
  assert.equal(agy1[0]?.streamText, "<!-- penecho: ");
  assert.equal(agy1[0]?.streamReplace, true);
  const agy2 = Activity.parseDialect("antigravity", { event:"step_update", step_update:{ step_index:1, step_type:"agent_response", state:"RUNNING", text_delta:'workflow="small-bug-fix" -->' } }, agyState);
  assert.equal(agy2[0]?.streamText, '<!-- penecho: workflow="small-bug-fix" -->');

  // ACP agent_message_chunk
  const acpState = { agent:"antigravity" };
  const acp1 = Activity.parseAcpUpdate({ method:"session/update", params:{ update:{ sessionUpdate:"agent_message_chunk", content:{ type:"text", text:'<!-- penecho: workflow="none" -->' } } } }, acpState, "antigravity");
  assert.equal(acp1.at(-1)?.streamText, '<!-- penecho: workflow="none" -->');

  // Pi message_update text_delta
  const pi = Activity.parseDialect("pi", { type:"message_update", assistantMessageEvent:{ type:"text_delta", delta:'<!-- penecho: workflow="small-bug-fix" -->' } }, {});
  assert.equal(pi[0]?.streamText, '<!-- penecho: workflow="small-bug-fix" -->');

  // OpenCode & dsh text_delta
  const oc = Activity.parseDialect("opencode", { type:"text_delta", part:{ delta:"<!-- penecho:" } }, {});
  assert.equal(oc[0]?.streamText, "<!-- penecho:");
  const dsh = Activity.parseDialect("dsh", { type:"text_delta", delta:"<!-- penecho:" } , {});
  assert.equal(dsh[0]?.streamText, "<!-- penecho:");
});

test("stream-parses chunked workflow marker mid-Step 1, transitions Choosing -> workflow / none, and records step start/end times", async t => {
  const f = makeStreamingFixture(t);
  f.plans.push(
    {
      delay:450,
      streamChunks:[
        { delay:80, text:"<!-- penecho: " },
        { delay:30, text:'workflow="small-bug-fix" -->\nStarting fix...' },
      ],
      result:'<!-- penecho: workflow="small-bug-fix" -->\nRemoved the starter grid.',
    },
    {
      delay:40,
      result:"Found 1 P1 dark mode border.\n[P1] Dark mode border still visible.\nNot checked: none.\nReview: P0=0 P1=1 P2=0 P3=0",
    },
    {
      delay:40,
      result:"Removed the leftover dark-mode border.",
    },
  );

  const { slug } = await f.service.request(f.project, { text:"Remove starter grid on new canvas", topic:"new", preset:"p-claude" });

  // Before the marker chunks arrive, Line reports workflowChoosing.
  const choosingView = await until(() => {
    const v = f.lineView(slug);
    return v.workflowChoosing ? v : null;
  }, "workflowChoosing state");
  assert.ok(choosingView.workflowChoosing.workId);
  assert.equal(choosingView.workflow, undefined);

  // As soon as chunk 2 completes the marker (while Step 1 is STILL running), workflow appears immediately with canChange=true and startedAt.
  const liveWfView = await until(() => {
    const v = f.lineView(slug);
    return v.workflow?.state === "running" ? v : null;
  }, "streaming marker to activate workflow during Step 1");
  assert.equal(liveWfView.workflow.id, "small-bug-fix");
  assert.equal(liveWfView.workflow.canChange, true);
  assert.equal(liveWfView.workflow.steps[0].state, "running");
  assert.ok(Number.isFinite(liveWfView.workflow.steps[0].startedAt) && liveWfView.workflow.steps[0].startedAt > 0, "Step 1 startedAt recorded while running");
  assert.equal(liveWfView.workflow.steps[0].endedAt, null);
  assert.match(liveWfView.workflow.steps[2].cond, /Only if the review finds P0 or P1/i);

  // Let all 3 steps complete and verify recorded start/end times and totalDurationMs.
  await f.rest(slug);
  const doneView = f.lineView(slug);
  assert.equal(doneView.workflow.state, "done");
  assert.equal(doneView.workflow.steps.length, 3);
  for (const st of doneView.workflow.steps) {
    assert.equal(st.state, "done");
    assert.ok(Number.isFinite(st.startedAt) && st.startedAt > 0, `${st.id} startedAt recorded`);
    assert.ok(Number.isFinite(st.endedAt) && st.endedAt >= st.startedAt, `${st.id} endedAt >= startedAt`);
    assert.equal(st.durationMs, st.endedAt - st.startedAt);
    assert.ok(st.agentId, `${st.id} exposes agentId`);
    const det = f.detail(slug, st.workId);
    assert.ok(det.front["ended at"], `${st.id} detail records ended at`);
    assert.ok(det.front["workflow step ended at"], `${st.id} detail records workflow step ended at`);
  }
  assert.ok(Number.isFinite(doneView.workflow.totalDurationMs) && doneView.workflow.totalDurationMs >= 0);

  // Streamed workflow="none" clears workflowChoosing and reports workflowNone while still running.
  f.plans.push({
    delay:300,
    streamChunks:[{ delay:40, text:'<!-- penecho: workflow="none" -->\nJust answering directly.' }],
    result:'<!-- penecho: workflow="none" -->\nAnswer: 42.',
  });
  const { slug:noneSlug } = await f.service.request(f.project, { text:"What is the answer?", topic:"new", preset:"p-claude" });
  const noneLive = await until(() => {
    const v = f.lineView(noneSlug);
    return v.workflowNone ? v : null;
  }, "streamed workflow=none");
  assert.equal(noneLive.workflowNone.by, "agent");
  assert.equal(noneLive.workflowChoosing, undefined);
  await f.rest(noneSlug);
  assert.equal(f.doc(noneSlug).front.workflow, undefined);
});

test("opening a workflow's file chooses nothing; the marker at the start of the reply chooses at once", async t => {
  const f = makeStreamingFixture(t);
  const file = id => path.join(f.project.docsPath, ".penecho", "workflows", `${id}.md`);
  f.plans.push({ delay:600, tools:[{ delay:40, name:"Bash", input:{ command:`cat lines/x.md; cat ${file("small-bug-fix")}` } }], result:"Fixed the crash." });
  const { slug:readSlug } = await f.service.request(f.project, { text:"Fix the crash on save", topic:"new", preset:"p-claude" });
  await f.rest(readSlug);
  assert.equal(f.doc(readSlug).front.workflow, undefined, "the file it read is not its choice");
  assert.equal(f.lineView(readSlug).workflowNone?.by, "agent", "ended without a marker: no workflow");
  assert.equal(f.calls.length, 1);

  f.plans.push(
    { delay:600, streamChunks:[{ delay:30, text:'<!-- penecho: workflow="small-bug-fix" -->\n' }], tools:[{ delay:40, input:{ file_path:file("small-bug-fix") } }], result:"Fixed the crash." },
    { delay:20, result:"Nothing found.\nReview: P0=0 P1=0 P2=0 P3=0" },
  );
  const { slug } = await f.service.request(f.project, { text:"Fix the crash on load", topic:"new", preset:"p-claude" });
  const live = await until(() => f.lineView(slug).workflow?.state === "running" && f.lineView(slug), "the choice while Step 1 runs");
  assert.equal(live.workflow.id, "small-bug-fix");
  assert.equal(live.workflowChoosing, undefined);
  assert.equal(live.workflow.steps[0].state, "running", "known during Step 1, not at its end");
  await f.rest(slug);
  assert.equal(f.lineView(slug).workflow.state, "done");
  assert.equal(f.detail(slug, "work-2").front["workflow step"], "review", "PenEcho still runs the Review step");
});

test("an agent that works on without naming a workflow stops showing Choosing and ends with none; a marker in its final reply still counts", async t => {
  const f = makeStreamingFixture(t);
  const file = id => path.join(f.project.docsPath, ".penecho", "workflows", `${id}.md`);
  const plain = (n, delay = 15) => Array.from({ length:n }, (_, i) => ({ delay, input:{ file_path:`/src/file-${i}.js` } }));

  f.plans.push({ delay:1200, tools:plain(4, 150), result:"Answer: 42." });
  const { slug:noneSlug } = await f.service.request(f.project, { text:"What is the answer?", topic:"new", preset:"p-claude" });
  await until(() => f.lineView(noneSlug).workflowChoosing, "Choosing at first");
  const working = await until(() => {
    const v = f.lineView(noneSlug);
    return f.service.heldWorks(f.project, noneSlug).length && !v.workflowChoosing ? v : null;
  }, "no longer Choosing, while it works");
  assert.equal(working.workflow, undefined, "and nothing chosen");
  await f.rest(noneSlug);
  assert.equal(f.doc(noneSlug).front.workflow, undefined);
  assert.equal(f.lineView(noneSlug).workflowNone?.by, "agent");
  assert.equal(f.calls.length, 1);

  f.plans.push({ delay:300, tools:plain(5), result:'Fixed.\n\n<!-- penecho: workflow="small-bug-fix" -->' }, { delay:20, result:"Review: P0=0 P1=0 P2=0 P3=0" });
  const { slug:saidSlug } = await f.service.request(f.project, { text:"Fix the menu", topic:"new", preset:"p-claude" });
  await f.rest(saidSlug);
  assert.equal(f.lineView(saidSlug).workflow.id, "small-bug-fix");

  // Deep into a Work a workflow file is only something it reads.
  f.plans.push({ delay:700, tools:[...plain(6), { input:{ file_path:file("small-bug-fix") } }], result:"That is how it works." });
  const { slug:askSlug } = await f.service.request(f.project, { text:"Why was no workflow chosen?", topic:"new", preset:"p-claude" });
  await f.rest(askSlug);
  assert.equal(f.doc(askSlug).front.workflow, undefined);
});

test("a question about workflows reads their files without choosing one, and a request names its workflow by the marker", async t => {
  const f = makeStreamingFixture(t);
  const file = id => path.join(f.project.docsPath, ".penecho", "workflows", `${id}.md`);
  for (const text of ["Why was no workflow chosen?", "How does small-bug-fix decide what to review?"]) {
    const before = f.calls.length;
    f.plans.push({ delay:500, tools:[{ input:{ file_path:file("small-bug-fix") } }, { name:"Bash", input:{ command:`cat ${file("small-bug-fix")}` } }], result:"That is how it works." });
    const { slug } = await f.service.request(f.project, { text, topic:"new", preset:"p-claude" });
    await f.rest(slug);
    assert.equal(f.doc(slug).front.workflow, undefined, text);
    assert.equal(f.calls.length, before + 1, `one Work, no Review: ${text}`);
  }
  f.plans.push({ delay:300, streamChunks:[{ delay:20, text:'<!-- penecho: workflow="small-bug-fix" -->\n' }], tools:[{ input:{ file_path:file("small-bug-fix") } }], result:"Fixed." }, { delay:20, result:"Review: P0=0 P1=0 P2=0 P3=0" });
  const { slug } = await f.service.request(f.project, { text:"Can you use the small-bug-fix workflow to fix the menu?", topic:"new", preset:"p-claude" });
  await until(() => f.lineView(slug).workflow?.id === "small-bug-fix", "small-bug-fix by its marker");
  await f.rest(slug);
});

test("the marker, not the file opened, is the choice", async t => {
  const f = makeStreamingFixture(t);
  const file = id => path.join(f.project.docsPath, ".penecho", "workflows", `${id}.md`);
  f.plans.push({ delay:400, tools:[{ input:{ file_path:file("coding") } }], result:'Only a question.\n\n<!-- penecho: workflow="none" -->' });
  const { slug } = await f.service.request(f.project, { text:"Is this built?", topic:"new", preset:"p-claude" });
  await f.rest(slug);
  assert.equal(f.doc(slug).front.workflow, undefined);
  assert.equal(f.doc(slug).front["workflow state"], undefined);
  assert.equal(f.detail(slug, "work-1").front["workflow step"], undefined);
  assert.equal(f.calls.length, 1, "no Review follows");

  f.plans.push({ delay:400, tools:[{ input:{ file_path:file("coding") } }, { delay:60, input:{ file_path:file("small-bug-fix") } }], result:'<!-- penecho: workflow="small-bug-fix" -->\nFixed.' }, { delay:20, result:"Review: P0=0 P1=0 P2=0 P3=0" });
  const { slug:two } = await f.service.request(f.project, { text:"Fix the crash", topic:"new", preset:"p-claude" });
  await f.rest(two);
  const front = f.doc(two).front;
  assert.equal(front.workflow.split("@")[0], "small-bug-fix");
  assert.equal(front["workflow run"], "1", "one run, not two");
  assert.equal(f.detail(two, "work-1").front["workflow step"], "fix");
});

test("a workflow the person picked shows from the start, before the agent says or opens anything", async t => {
  const f = makeStreamingFixture(t);
  f.plans.push({ delay:500, result:"Built." }, { delay:20, result:"Review: P0=0 P1=0 P2=0 P3=0" });
  const { slug } = await f.service.request(f.project, { text:"Add an export button", topic:"new", preset:"p-claude", workflow:"coding" });
  const live = await until(() => f.calls.length && f.lineView(slug).workflow && f.lineView(slug), "the picked workflow");
  assert.equal(live.workflow.id, "coding");
  assert.equal(live.workflowChoosing, undefined);
  await f.rest(slug);
  assert.equal(f.lineView(slug).workflow.state, "done");
  assert.doesNotMatch(f.calls[0].prompt(), /Begin your reply/);
});

test("workflow-change clears to No workflow with Undo, switches workflows during Step 1, and enforces Step 1 & Settings guards", async t => {
  const f = makeStreamingFixture(t);

  // 1. Clear to "none" during Step 1 -> the running Work carries on alone (never restarted), no later steps, prevWorkflowId kept for Undo.
  f.plans.push(
    { delay:1500, streamChunks:[{ delay:20, text:'<!-- penecho: workflow="small-bug-fix" -->\nWorking...' }], result:'<!-- penecho: workflow="small-bug-fix" -->\nAnswered.' },
  );
  const { slug:clearSlug } = await f.service.request(f.project, { text:"Quick tweak", topic:"new", preset:"p-claude" });
  await until(() => f.lineView(clearSlug).workflow?.canChange === true, "Step 1 active with workflow");
  const clearHeld = f.service.heldWorks(f.project, clearSlug)[0];

  await f.service.act(f.project, clearSlug, "workflow-change", { workflow:"none" });
  assert.equal(f.service.heldWorks(f.project, clearSlug)[0], clearHeld, "the running Work was not stopped");
  assert.equal(f.lineView(clearSlug).workflowNone?.by, "user");
  await f.rest(clearSlug);
  const clearDoc = f.doc(clearSlug);
  assert.equal(clearDoc.front.workflow, undefined, "workflow front matter cleared, and the agent's own marker did not bring it back");
  assert.equal(clearDoc.front["workflow cleared"], "user");
  assert.equal(clearDoc.front["workflow prev"], "small-bug-fix");
  assert.equal(f.calls.length, 1, "the one Work ran to its end: no restart, no later steps");
  const clearView = f.lineView(clearSlug);
  assert.equal(clearView.workflowNone?.by, "user");
  assert.equal(clearView.workflowNone?.prevWorkflowId, "small-bug-fix");
  const clearWorks = clearDoc.steps.filter(F.AGENT_LIKE);
  assert.equal(clearWorks.length, 1);
  assert.ok(clearWorks[0].done && !clearWorks[0].off, "the Work finished normally and was not discarded");

  // 2. Switch workflow from small-bug-fix -> coding during Step 1 -> the running Work stays Step 1, coding's later steps follow.
  f.plans.push(
    { delay:1500, streamChunks:[{ delay:20, text:'<!-- penecho: workflow="small-bug-fix" -->\nWorking...' }], result:'<!-- penecho: workflow="small-bug-fix" -->\nBuilt the coding task.' },
    { delay:30, result:"Reviewed coding task.\nReview: P0=0 P1=0 P2=0 P3=0" },
  );
  const { slug:switchSlug } = await f.service.request(f.project, { text:"Implement feature", topic:"new", preset:"p-claude" });
  await until(() => f.lineView(switchSlug).workflow?.canChange === true && f.lineView(switchSlug).workflow?.id === "small-bug-fix", "small-bug-fix active");
  const switchHeld = f.service.heldWorks(f.project, switchSlug)[0];

  await f.service.act(f.project, switchSlug, "workflow-change", { workflow:"coding" });
  assert.equal(f.service.heldWorks(f.project, switchSlug)[0], switchHeld, "the running Work was not stopped");
  const midView = f.lineView(switchSlug);
  assert.equal(midView.workflow.id, "coding");
  assert.equal(midView.workflow.steps[0].workId, switchHeld.stepId, "the running Work is Step 1 of the new workflow");
  await f.rest(switchSlug);
  const switchView = f.lineView(switchSlug);
  assert.equal(switchView.workflow.id, "coding");
  assert.equal(switchView.workflow.state, "done");
  assert.equal(f.calls.length, 3, "Step 1 was not run again: one Work + coding's review");
  assert.ok(!f.doc(switchSlug).steps.some(s => s.off === "discarded"));

  // 3. Past Step 1 -> workflow-change rejects with PAST_STEP_1.
  await assert.rejects(
    () => f.service.act(f.project, switchSlug, "workflow-change", { workflow:"none" }),
    err => err.code === "PAST_STEP_1",
  );

  // 4. Settings allowChange:false -> workflow-change rejects with CHANGE_DISABLED.
  f.service.workflows.setRules({ allowChange:false });
  await assert.rejects(
    () => f.service.act(f.project, clearSlug, "workflow-change", { workflow:"small-bug-fix" }),
    err => err.code === "CHANGE_DISABLED",
  );
});

test("Workflow Settings exposes step and Change switches and still reads older trail preferences", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wf-set-"));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const lines = createProjectLines({
    directory:path.join(root, "state"),
    authorizeRead:() => null,
    authorizeWrite:() => null,
    readJson:async req => req._body ?? {},
    send:(res, code, data) => { res.writeHead(code); res.end(JSON.stringify(data)); },
    computerRounds:0,
    serviceOptions:{ autoWatch:false, recoverOnStart:false },
    agents:{ available:() => [{ id:"claude", name:"Claude", available:true }], command:() => null },
  });
  t.after(() => lines.close());

  const callHttp = async (method, urlPath, body = null) => {
    const req = { method, url:urlPath, _body:body, headers:{ host:"127.0.0.1" }, socket:{ remoteAddress:"127.0.0.1" } };
    let status = 0, payload = "";
    const res = { headersSent:false, writeHead(c) { status = c; this.headersSent = true; }, end(d) { payload = String(d || ""); }, destroy() {} };
    await lines.handle(req, res, new URL(`http://127.0.0.1${urlPath}`));
    return { status, body:payload ? JSON.parse(payload) : null };
  };

  const initial = await callHttp("GET", "/api/lines/workflows");
  assert.equal(initial.body.rules.showSteps, true);
  assert.equal(initial.body.rules.showTrail, true);
  assert.equal(initial.body.rules.allowChange, true);

  const patched = await callHttp("PATCH", "/api/lines/workflows/rules", { showSteps:false, showTrail:false, allowChange:false });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.rules.showSteps, false);
  assert.equal(patched.body.rules.showTrail, false);
  assert.equal(patched.body.rules.allowChange, false);

  // Verify Settings UI renders all 3 new switches and disables sub-switches when enabled=false.
  const read = name => require("../helpers/source.js").page(name);
  const { window, document } = parseHTML("<!doctype html><html><body></body></html>");
  const ACT = {};
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(), queueMicrotask:fn => fn(),
    localStorage:{ getItem:() => null, setItem:() => {} },
    location:{ hash:"#settings/workflows" }, history:{ replaceState:() => {} }, navigator:{ platform:"MacIntel" },
    S:{ cur:"p1", projects:[], data:{}, route:{ view:"home" }, shelfPage:"settings", thisComputer:true, presets:{ presets:[] } },
    ACT, HOSTED:false, EMBED:false,
    $:(sel, r = document) => (r || document).querySelector(sel),
    $$:(sel, r = document) => [...(r || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic:(n = "", sz = 18) => `<svg data-ic="${n}" width="${sz}" height="${sz}"></svg>`,
    agentInfo:id => ({ id, name:id }),
    api:async () => ({ ok:true }), toast:() => {}, render:() => {}, closeSwitcher:() => {}, openMenu:() => {},
    themeRow:() => "", cloudAsksSectionHTML:() => "",
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("skills.js"), ctx, { filename:"skills.js" });
  vm.runInContext(read("settings.js"), ctx, { filename:"settings.js" });
  vm.runInContext(`takeWorkflows(${JSON.stringify({ canRun:true, rules:{ ...initial.body.rules }, roles:{}, customRoles:[], workflows:[], shownToAgent:0, limits:{ most:16, chars:4000 } })});`, ctx);

  const htmlOn = vm.runInContext("workflowsSettingsHTML()", ctx);
  assert.match(htmlOn, /Show workflow steps inside the Run box/);
  assert.doesNotMatch(htmlOn, /data-rule="showTrail"/);
  assert.match(htmlOn, /Let me change or clear the workflow during step 1/);
  assert.doesNotMatch(htmlOn, /<small>/);

  vm.runInContext(`takeWorkflows(${JSON.stringify({ canRun:true, rules:{ ...initial.body.rules, enabled:false }, roles:{}, customRoles:[], workflows:[], shownToAgent:0, limits:{ most:16, chars:4000 } })});`, ctx);
  const htmlOff = vm.runInContext("workflowsSettingsHTML()", ctx);
  assert.match(htmlOff, /data-rule="showSteps"[^>]*disabled/);
  assert.match(htmlOff, /data-rule="allowChange"[^>]*disabled/);

  // Verify zh translations for the new switches.
  const i18nCtx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    localStorage:{ getItem:k => (k === "penecho-language" ? "zh" : null), setItem:() => {} },
    MutationObserver:class { observe() {} disconnect() {} },
  };
  i18nCtx.globalThis = i18nCtx;
  vm.createContext(i18nCtx);
  vm.runInContext(read("i18n.js"), i18nCtx, { filename:"i18n.js" });
  for (const phrase of [
    "Show workflow steps inside the Run box",
    "Let me change or clear the workflow during step 1",
    "Choosing a workflow",
    "No workflow",
    "Use a workflow",
  ]) {
    assert.notEqual(i18nCtx.linesT(phrase), phrase, `Expected zh translation for "${phrase}"`);
  }
});

function loadLineUi({ line, files = [], wfRules = {}, wfList = [], activityRows = [] } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="view"></div></body></html>');
  if (window.Element?.prototype) {
    window.Element.prototype.scrollTo ||= () => {};
    window.Element.prototype.scrollIntoView ||= () => {};
  }
  const calls = [], toasts = [];
  const ACT = {};
  const LINE_STATUS = require("../../packages/shared/line-status.js");
  const proj = { id:"p1", name:"PenEcho", rev:"r1", lines:[line], files, pictures:[] };
  const S = { cur:"p1", route:{ view:"line", line:line.id }, lineFolded:true, lineRawThread:false, lineSel:null, thisComputer:true, docs:{} };
  const WF = {
    loaded:true,
    canRun:true,
    rules:{ enabled:true, showSteps:true, showTrail:true, allowChange:true, ...wfRules },
    list:wfList.length ? wfList : [
      { id:"small-bug-fix", name:"Small bug fix", description:"One clear fault fixed cleanly.", enabled:true, valid:true },
      { id:"coding", name:"Coding task", description:"A contained change built then reviewed.", enabled:true, valid:true },
      { id:"large-feature", name:"Large feature", description:"Plan first, build parts side by side.", enabled:true, valid:true },
    ],
  };
  const ctx = {
    window, document, console, Date, Number, String, Boolean, Array, Object, JSON, Math, Set, Map, Promise, RegExp, Error,
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(),
    addEventListener:() => {}, removeEventListener:() => {},
    innerWidth:1440, innerHeight:900,
    CSS:{ escape:s => String(s) },
    S, ACT, WF, LINE_STATUS, HOSTED:false, EMBED:false,
    KL_MONTHS:["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],
    STATE_COLOR:{ working:"#0284C7", waiting:"#D97706", done:"#047857", error:"#BE123C" },
    KIND:{ ask:"Ask", work:"Work", note:"Note", canvas:"Canvas" },
    SEND:{},
    $:(sel, root = document) => (root || document).querySelector(sel),
    $$:(sel, root = document) => [...(root || document).querySelectorAll(sel)],
    esc:s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    texInline:s => String(s ?? ""),
    wordsMd:s => String(s ?? ""),
    replaceMarkdownLinks:s => String(s ?? ""),
    holdMath:s => String(s ?? ""),
    nodeTools:() => "", deleteTool:() => "", stepMeta:() => "",
    ic:(name = "", size = 18) => `<svg data-ic="${name}" width="${size}" height="${size}"></svg>`,
    av:(id, sz = 20) => `<span class="av" data-agent="${id}" style="--s:${sz}px">${String(id || "pe").slice(0, 2).toUpperCase()}</span>`,
    agentInfo:id => ({ id, name:{ antigravity:"Antigravity", claude:"Claude Code", codex:"Codex" }[id] || id || "Agent" }),
    project:() => proj,
    lineById:(p, id) => (p?.lines || []).find(x => x.id === id) || null,
    stationById:(l, id) => (l?.stations || []).find(s => s.id === id) || null,
    fileEntry:(p, rel) => (p?.files || []).find(f => f.path === rel) || null,
    fileUrl:(p, rel) => `/api/lines/${p.id}/file?path=${encodeURIComponent(rel)}`,
    assetUrl:(p, rel) => `/api/lines/${p.id}/file?path=${encodeURIComponent(rel)}`,
    pathFor:id => `/projects/${id}`,
    apiUrl:rel => `/api/lines${rel}`,
    shortPath:p => String(p || ""),
    copyText:() => {},
    api:async (url, opts = {}) => {
      calls.push({ url, method:opts.method || "GET", body:opts.body });
      if (String(url).includes("/activity")) return { rows:[], seq:0, running:false, started:0, now:"", nows:{}, reviews:{} };
      if (String(url).includes("/diff")) return { files:[] };
      return { ok:true };
    },
    act:async (l, verb, body) => { calls.push({ url:`/topics/${l.slug}/${verb}`, method:"POST", body }); return { ok:true }; },
    toast:m => toasts.push(m),
    renderRail:() => {}, loadState:async () => {}, loadDoc:async () => ({ md:"" }),
    openQuestions:() => [], isPinned:() => false,
    lineState:() => line.status || "done",
    currentStation:l => l.stations[l.stations.length - 1] || null,
    stateChip:() => "", projectsToggleHTML:() => "", chatButtons:() => "",
    availableAgents:() => [{ id:"antigravity" }, { id:"claude" }],
    composerHTML:() => '<div class="composer"></div>',
    syncComposer:() => {}, focusComposer:() => {}, syncHash:() => {},
    reducedMotion:() => true, workPanelDocked:() => true,
    can:() => true, canMerge:() => false, canRate:() => false,
    reviewMark:() => "", ratingBadge:() => "", orchRatingBadge:() => "",
    nodeIcon:() => "", stepLabel:s => s?.label || "Work",
    lineWorking:l => Boolean(l?.running),
    branchChip:() => "", parentBarHTML:() => "", walkHTML:() => "",
    renderLineHeader:() => {}, subLinesOf:() => [],
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(require("../helpers/source.js").source("apps/web/lines/line.js"), ctx, { filename:"line.js" });

  // Mount minimal Line page shell with #lpTasks and #lpPanel.
  document.querySelector("#view").innerHTML = `
    <section class="lp is-tasks-view" id="linePage">
      <div id="lpHead"></div>
      <div id="lpScroll"><div id="lpTasks"></div><div id="lpThread" hidden></div><div id="lpLifecycle"></div></div>
      <aside id="lpPanel" hidden></aside>
    </section>`;
  if (activityRows.length) {
    const a = vm.runInContext("activityOf", ctx)(proj, line);
    a.loaded = true;
    a.started = line.stations.find(s => s.state === "active")?.startedAt || Date.now() - 30000;
    for (const r of activityRows) a.rows.set(r.i, r);
  }
  ctx.paintLineLifecycle(proj, line);
  return { ctx, document, window, ACT, S, WF, proj, line, calls, toasts };
}

test("A 3-step workflow is one request on the line, each step a row that opens #lpPanel, and it respects the Settings switches", async () => {
  const t0 = Date.now() - 315_000;
  const line = {
    id:"l1", slug:"remove-starter-grid", title:"Remove this part on new canvas", status:"done",
    pictures:[],
    workflow:{
      id:"small-bug-fix", name:"Small bug fix", description:"One clear fault in something that exists.",
      run:1, state:"done", canChange:false, step1WorkId:"work-1", resultStepId:"work-3",
      startedAt:t0, endedAt:t0 + 315_000, totalDurationMs:315_000,
      steps:[
        { id:"fix", name:"Fix", state:"done", why:"", workId:"work-1", agent:"Antigravity", agentId:"antigravity", cond:"", startedAt:t0, endedAt:t0 + 192_000, durationMs:192_000 },
        { id:"review", name:"Review", state:"done", why:"", workId:"work-2", agent:"Claude Code", agentId:"claude", cond:"", startedAt:t0 + 192_000, endedAt:t0 + 257_000, durationMs:65_000 },
        { id:"rework", name:"Fix what the review found", state:"done", why:"", workId:"work-3", agent:"Antigravity", agentId:"antigravity", cond:"Only if the review finds P0 or P1", startedAt:t0 + 257_000, endedAt:t0 + 315_000, durationMs:58_000 },
      ],
    },
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"remove this part on new canvas.", when:"2026-12-09 15:44" },
      { id:"work-1", index:1, kind:"work", label:"Work 1", state:"done", agent:"antigravity", out:"Removed starter grid.", diff:{ add:18, del:6, files:2 }, outputs:[{ kind:"document", path:"apps/web/lines/canvases.js", title:"apps/web/lines/canvases.js", code:true }], pictures:[], files:[], startedAt:t0, endedAt:t0 + 192_000 },
      { id:"ask-2", index:2, kind:"ask", via:"Workflow", workflow:{ run:1, step:"review" }, text:'Workflow "Small bug fix": Review.' },
      { id:"work-2", index:3, kind:"work", label:"Work 2", state:"done", agent:"claude", out:"Found 1 P1: dark mode border still visible.", ranWith:"Claude Code · opus", insteadOf:"Codex (out of usage until 09:38)", pictures:[], files:[], startedAt:t0 + 192_000, endedAt:t0 + 257_000 },
      { id:"ask-3", index:4, kind:"ask", via:"Workflow", workflow:{ run:1, step:"rework" }, text:'Workflow "Small bug fix": Fix what the review found.' },
      { id:"work-3", index:5, kind:"work", label:"Work 3", state:"done", agent:"antigravity", out:"Removed leftover dark-mode border. All 5 tests pass.", diff:{ add:6, del:2, files:2 }, pictures:[], files:[], startedAt:t0 + 257_000, endedAt:t0 + 315_000 },
    ],
  };

  const ui = loadLineUi({ line });
  const cards = [...ui.document.querySelectorAll("#lpTasks .lt-row")];
  assert.equal(cards.length, 1, "all 3 workflow steps stay in ONE Task card");

  const strip = ui.document.querySelector(".wf-strip");
  assert.ok(strip, "the workflow's name stands under the request");
  assert.match(strip.textContent, /Small bug fix/);
  assert.match(ui.document.querySelector(".lt-res-head").textContent, /Removed leftover dark-mode border/);
  const rows = () => [...ui.document.querySelectorAll("#lpTasks .wf-step-row")];
  assert.equal(rows().length, 3, "a row for each step, with nothing to open first");
  assert.match(rows()[0].textContent, /Removed starter grid.*3m 12s/);
  assert.match(rows()[1].textContent, /Found 1 P1.*1m 05s/);
  assert.match(rows()[2].textContent, /0m 58s/);
  assert.doesNotMatch(rows()[1].textContent, /out of usage until/);

  // A step's row opens its Work in #lpPanel, with the workflow's kicker, and stays marked while it is open.
  const details2 = rows()[1].querySelector('.wf-step-pick[data-act="line-work"]');
  assert.equal(details2.dataset.step, "work-2");
  ui.ACT["line-work"](details2);
  const panel = ui.document.querySelector("#lpPanel");
  assert.equal(panel.hidden, false, "#lpPanel opened");
  assert.equal(panel.dataset.step, "work-2");
  assert.match(panel.innerHTML, /lpp-wf-k[^>]*>Small bug fix · Step 2 of 3/);
  assert.equal(panel.querySelector(".lpp-context")?.textContent, "Ran on Claude Code · opus: Codex (out of usage until 09:38)");
  assert.ok(ui.document.querySelector('.wf-step-row[data-step="work-2"]').classList.contains("is-panel-step"));
  ui.ctx.paintLineLifecycle(ui.proj, ui.line);
  assert.ok(ui.document.querySelector('.wf-step-row[data-step="work-2"]').classList.contains("is-panel-step"), "a background refresh keeps the mark");
  ui.ACT["panel-work-next"](panel.querySelector('[data-act="panel-work-next"]'));
  assert.equal(panel.dataset.step, "work-3");
  ui.ACT["panel-work-prev"](panel.querySelector('[data-act="panel-work-prev"]'));
  assert.equal(panel.dataset.step, "work-2");

  // Closing #lpPanel clears is-panel-step.
  await new Promise(r => setTimeout(r, 10));
  ui.ACT["panel-close"]();
  assert.equal(panel.hidden, true);
  assert.equal(ui.document.querySelector(".wf-step-row.is-panel-step"), null);

  // showSteps:false leaves the workflow's name and the result.
  ui.WF.rules.showSteps = false;
  ui.ctx.paintLineLifecycle(ui.proj, ui.line);
  assert.ok(ui.document.querySelector(".wf-strip"), ".wf-strip remains visible when showSteps=false");
  assert.equal(rows().length, 0, "step rows hidden when showSteps=false");
  assert.match(ui.document.querySelector(".lt-res-head").textContent, /Removed leftover dark-mode border/);

  // A rerouted Work can also be shown in a regular Task card and the full thread.
  const regular = loadLineUi({ line:{ ...line, workflow:null, stations:[line.stations[0], line.stations[3]] } });
  assert.doesNotMatch(regular.document.querySelector("#lpTasks").textContent, /out of usage until/);
  assert.doesNotMatch(regular.ctx.workItem(regular.proj, regular.line, line.stations[3]), /out of usage until/);
});

test("Choosing shimmer, Step 1 controls, and Waiting/Stopped recovery stay available without a live tool trail", async () => {
  const startMs = Date.now() - 22_000;
  // 1. Choosing state renders shimmer placeholder.
  const choosingLine = {
    id:"l-choose", slug:"choose-line", title:"Choose test", status:"working", running:true,
    agent:"claude",
    workflowChoosing:{ workId:"work-1", reader:"antigravity" },
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Fix bug" },
      { id:"work-1", index:1, kind:"work", label:"Work 1", state:"active", agent:"antigravity", now:"Reading request…", startedAt:startMs },
    ],
  };
  const uiChoose = loadLineUi({ line:choosingLine });
  assert.match(uiChoose.document.querySelector(".ln-run.is-live .ln-say").textContent, /Choosing a workflow/);
  assert.ok(uiChoose.document.querySelector(".lt-res-skeleton .wf-sk"), "shimmer shown while choosing");
  assert.match(uiChoose.document.querySelector(".ln-run.is-live .ln-gl").getAttribute("aria-label"), /Antigravity/, "shows actual request reader avatar, not stale line agent");

  // 1b. Choosing state with empty reader renders neutral spinning indicator (no stale agent face).
  const neutralChoosingLine = {
    ...choosingLine,
    workflowChoosing:{ workId:"work-1", reader:"" },
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Fix bug" },
      { id:"work-1", index:1, kind:"work", label:"Work 1", state:"active", agent:"", now:"Choosing workflow and model", startedAt:startMs },
    ],
  };
  const uiNeutral = loadLineUi({ line:neutralChoosingLine });
  const neutralMark = uiNeutral.document.querySelector(".ln-run.is-live .ln-gl");
  assert.equal(neutralMark.classList.contains("has-face"), false, "neutral indicator renders without a stale agent avatar");
  assert.equal(neutralMark.getAttribute("aria-label"), "Working");

  // 2. Step 1 still offers Change while tools run quietly.
  const step1Line = {
    id:"l-s1", slug:"step1-line", title:"Step 1 test", status:"working", running:true,
    workflow:{
      id:"small-bug-fix", name:"Small bug fix", description:"One clear fault.",
      run:1, state:"running", canChange:true, step1WorkId:"work-1",
      steps:[
        { id:"fix", name:"Fix", state:"running", why:"", workId:"work-1", agent:"Antigravity", agentId:"antigravity", cond:"", startedAt:startMs, endedAt:null, durationMs:null },
        { id:"review", name:"Review", state:"next", why:"", workId:"", agent:"", agentId:"", cond:"", startedAt:null, endedAt:null, durationMs:null },
        { id:"rework", name:"Fix what the review found", state:"next", why:"", workId:"", agent:"", agentId:"", cond:"Only if the review finds P0 or P1", startedAt:null, endedAt:null, durationMs:null },
      ],
    },
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Fix bug" },
      { id:"work-1", index:1, kind:"work", label:"Work 1", state:"active", agent:"antigravity", now:"Reading canvases.js", startedAt:startMs },
    ],
  };
  const uiS1 = loadLineUi({
    line:step1Line,
    activityRows:[
      { i:1, step:"work-1", kind:"tool", state:"done", verb:"Read", target:"README.md", at:startMs + 5000 },
      { i:2, step:"work-1", kind:"tool", state:"done", verb:"Searched for", target:"starterGrid", at:startMs + 11000 },
    ],
  });
  assert.equal(uiS1.document.querySelector(".wf-live-more, .wf-step-row.is-live .ln-say, .wf-step-row.is-live .ln-prog"), null, "tool activity stays out of the feed even when a saved rule enabled the old trail");

  // Open Change popover and pick "No workflow"
  const changeBtn = uiS1.document.querySelector('[data-act="wf-change-menu"]');
  assert.ok(changeBtn, "Change button rendered during Step 1");
  uiS1.ACT["wf-change-menu"](changeBtn);
  const menu = uiS1.document.querySelector(".wf-menu");
  assert.ok(menu, "Change workflow popover menu opened");
  const noneItem = menu.querySelector('[data-act="wf-change-pick"][data-wf="none"]');
  assert.ok(noneItem, "No workflow item present in Change menu");
  await uiS1.ACT["wf-change-pick"](noneItem);
  const changeCall = uiS1.calls.find(c => c.url.endsWith("/workflow-change"));
  assert.deepEqual(JSON.parse(JSON.stringify(changeCall?.body)), { workflow:"none" });

  // allowChange:false hides Change menu
  uiS1.WF.rules.allowChange = false;
  uiS1.ctx.paintLineLifecycle(uiS1.proj, uiS1.line);
  assert.equal(uiS1.document.querySelector('[data-act="wf-change-menu"]'), null, "allowChange=false hides Change button");

  // 3. No workflow (cleared by user) renders Undo + Use a workflow.
  const noneLine = {
    id:"l-none", slug:"none-line", title:"Cleared test", status:"working", running:true,
    workflowNone:{ workId:"work-2", by:"user", prevWorkflowId:"small-bug-fix" },
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Fix bug" },
      { id:"work-2", index:1, kind:"work", label:"Work 2", state:"active", agent:"antigravity", now:"Working…", startedAt:startMs },
    ],
  };
  const uiNone = loadLineUi({ line:noneLine });
  assert.match(uiNone.document.querySelector(".wf-strip").textContent, /^No workflow/);
  const undoBtn = uiNone.document.querySelector('[data-act="wf-change-pick"][data-wf="small-bug-fix"]');
  assert.ok(undoBtn, "Undo button restores previous workflow");
  assert.ok(uiNone.document.querySelector('[data-act="wf-change-menu"]'), "Use a workflow button present");

  // 4. Waiting & Stopped inline recovery buttons.
  const waitLine = {
    id:"l-wait", slug:"wait-line", title:"Wait test", status:"waiting",
    workflow:{
      id:"small-bug-fix", name:"Small bug fix", description:"", run:1, state:"waiting",
      retryAt:Date.now() + 1800_000, step1WorkId:"work-1",
      steps:[
        { id:"fix", name:"Fix", state:"done", why:"", workId:"work-1", agent:"Antigravity", agentId:"antigravity", cond:"", startedAt:startMs, endedAt:startMs + 60_000, durationMs:60_000 },
        { id:"review", name:"Review", state:"waiting", why:"Waiting until about 16:40", workId:"", agent:"Claude Code", agentId:"claude", cond:"", startedAt:null, endedAt:null, durationMs:null },
      ],
    },
    stations:[
      { id:"ask-1", index:0, kind:"ask", text:"Fix bug" },
      { id:"work-1", index:1, kind:"work", label:"Work 1", state:"done", agent:"antigravity", out:"Fixed it." },
    ],
  };
  const uiWait = loadLineUi({ line:waitLine });
  assert.ok(uiWait.document.querySelector('[data-act="wf-line-try-now"]'), "Try now button inside waiting step");
  assert.ok(uiWait.document.querySelector(".wf-step-row.is-wait"), "waiting step row has amber waiting class");
  assert.match(uiWait.document.querySelector(".wf-step-row.is-wait .ln-say").textContent, /Waiting until about 16:40/);
});

test("conversations started or continued from outside (e.g. Codex desktop) do not show Choosing a workflow", async t => {
  const f = makeStreamingFixture(t);
  const now = Date.now();

  // 1. Line started from outside (Codex desktop).
  const rec = {
    agent:"codex",
    id:"01a2631b-2f08-7ad0-8458-5caec1357de1",
    via:"Codex desktop",
    cwd:f.root,
    now:"Running npm run build",
    lastAt:now,
    lastSay:"",
  };
  await f.service.conversationTopic(f.project, rec, "Build a local Mac package", now);
  assert.ok(rec.slug, "external conversation created a Line");

  // Even before conversationStillGoing registers it in service.live, doc.front.source / import session marks it external.
  const beforeLive = f.lineView(rec.slug);
  assert.equal(beforeLive.workflowChoosing, undefined, "outside-started Line does not show workflowChoosing before live entry");

  // While actively running in Codex desktop (registered in service.live).
  f.service.conversationStillGoing(f.project, rec);
  const whileLive = f.lineView(rec.slug);
  assert.equal(whileLive.elsewhere, true);
  assert.equal(whileLive.workflowChoosing, undefined, "outside-started live Line does not show workflowChoosing");

  const ui = loadLineUi({ line:{ ...whileLive, id:rec.slug, slug:rec.slug } });
  assert.equal(ui.document.querySelector(".wf-strip"), null, "no workflow strip for outside-started Line");
  assert.doesNotMatch(ui.document.querySelector("#lpTasks").textContent, /Choosing a workflow/);
  assert.equal(ui.document.querySelector(".ln-run.is-live .ln-say"), null);

  // 2. PenEcho-started Line (with no workflow marker/checked on Work 1) later continued from outside (Codex desktop).
  const { slug:ownSlug } = await f.service.createTopic(f.project, { text:"Earlier work", kinds:["ask", "work"], agent:"claude", start:false });
  let md = f.service.readDoc(f.project, ownSlug);
  md = F.updateSteps(md, steps => {
    const w = steps.find(s => s.kind === "work");
    if (w) F.closeStep(w, { slug:ownSlug, took:"1 min", summary:"Done." });
  });
  md = F.setFront(md, { status:"done" });
  f.service.writeDoc(f.project, ownSlug, md);

  const extRec = {
    agent:"codex",
    id:"01a2631b-2f08-7ad0-8458-5caec1357de2",
    via:"Codex desktop",
    cwd:f.root,
    slug:ownSlug,
    projectId:f.project.id,
    now:"Checking logs",
    lastAt:Date.now(),
    lastSay:"",
  };
  await f.service.conversationWords(f.project, extRec, "Follow-up from Codex desktop", Date.now());
  f.service.conversationStillGoing(f.project, extRec);
  const contView = f.lineView(ownSlug);
  assert.equal(contView.elsewhere, true);
  assert.equal(contView.workflowChoosing, undefined, "external follow-up does not show workflowChoosing");
});
