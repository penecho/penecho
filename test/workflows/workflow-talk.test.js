"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { Service } = require("../../modules/lines/service.js");
const { createProjectLines } = require("../../modules/lines/http.js");
const F = require("../../modules/projects/format.js");
const WorkflowTalk = require("../../modules/workflows/workflow-talk.js");

// PE-1879: a workflow made by talking with an agent. The Line that starts from New workflow is told how to interview, and its agent saves
// through PENECHO_WORKFLOW_URL, which goes through the validator of the Workflows page.

const GOOD = `---
format: 1
id: weekly-report
name: Weekly report
version: 1.0.0
description: A short status report from this week's work for a manager: what was done, what is blocked, what comes next.
not for: Long documents, slides or a one-off summary of a single file (use document).
author: You
max works: 3
---

# Weekly report

Drafts the report, checks it reads cleanly, and fixes only what a reader would trip on.

## Step 1 · Draft
- id: draft
- type: normal
- role: writing
- skills: plain-words

Write the report from this week's Lines and files. Three short parts: done, blocked, next.

## Step 2 · Check
- id: check
- type: review
- role: review
- checks: draft
- second opinions: cold-reader

## Step 3 · Fix what the check found
- id: fix
- type: normal
- role: writing
- when: check found P0 or P1
- continues: draft

Deal with the P0 and P1 findings, and nothing else.
`;

async function setup(t, { quiet = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-talk-"));
  const directory = path.join(root, "state"); fs.mkdirSync(directory);
  const agents = { available:() => [], desktop:() => null, terminal:() => "" };
  const api = createProjectLines({
    directory, agents, serviceOptions:{ autoWatch:false, schedules:false }, isThisComputer:() => true,
    authorizeRead:() => null, authorizeWrite:() => null,
    readJson:async (req, limit = Infinity) => { let body = "", size = 0; for await (const chunk of req) { size += chunk.length; if (size > limit) throw Object.assign(new Error("That file is too large."), { status:413, code:"TOO_LARGE" }); body += chunk; } return JSON.parse(body || "{}"); },
    send:(res, status, data) => { res.writeHead(status, { "content-type":"application/json" }); res.end(JSON.stringify(data)); },
  });
  const { service } = api;
  const project = service.store.create({ name:"Talk", docsPath:path.join(root, "docs") });
  project.follow = false; service.store.save();
  service.writeDoc(project, "talk", F.setFront(F.initialLine({ title:"Make a workflow", status:"working", steps:[F.askStep({ words:"Make a weekly report workflow" }), F.workStep({ who:"codex" })] }), { [WorkflowTalk.TALK]:"yes" }));
  service.sync(project);
  const server = http.createServer((req, res) => api.handle(req, res, new URL(req.url, "http://localhost")));
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  t.after(async () => { api.close(); await new Promise(r => server.close(r)); fs.rmSync(root, { recursive:true, force:true, maxRetries:20, retryDelay:50 }); });
  const base = `http://127.0.0.1:${server.address().port}/api/lines`;
  const pass = service.workflowPass(project.id, "talk");
  const agentCall = (body, token = pass, line = "talk") => fetch(`${base}/workflow-call?project=${encodeURIComponent(project.id)}&line=${line}`, { method:"POST", headers:{ "x-penecho-token":token }, body:JSON.stringify(body) }).then(async r => ({ status:r.status, body:await r.json() }));
  const mine = id => path.join(directory, "workflows", "mine", id);
  return { root, directory, service, project, base, agentCall, mine, pass };
}

test("an agent's workflow call: only with its own pass, and a good workflow is saved, on, and marked on the Line", async t => {
  const x = await setup(t);
  assert.equal((await x.agentCall({ do:"list" }, "wrong")).status, 403);
  assert.equal((await x.agentCall({ do:"list" }, x.service.skillPass(x.project.id, "talk"))).status, 403, "another call's pass does not stand for this one");
  assert.equal((await x.agentCall({ do:"list" }, x.pass, "other")).status, 403);
  assert.notEqual(x.service.workflowPass(x.project.id, "talk"), x.service.skillPass(x.project.id, "talk"));
  assert.notEqual(x.service.workflowPass(x.project.id, "talk"), x.service.challengerPass(x.project.id, "talk"));

  const help = await x.agentCall({ do:"help" });
  assert.equal(help.status, 200);
  assert.ok(help.body.calls.create && help.body.calls.update && help.body.calls.remove);

  // Grounded: the existing workflows, and the Skills and Challengers that may be named by id.
  const listed = (await x.agentCall({ do:"list" })).body;
  assert.ok(listed.workflows.some(w => w.id === "coding" && w.description && w.notFor));
  assert.ok(listed.skills.some(s => s.id === "plain-words"));
  assert.ok(listed.secondOpinions.some(s => s.id === "cold-reader"));
  assert.ok(listed.roles.writing);

  const made = await x.agentCall({ do:"create", markdown:GOOD });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(made.body.workflow.id, "weekly-report");
  assert.equal(made.body.workflow.enabled, true);
  assert.equal(made.body.workflow.valid, true);
  assert.deepEqual(made.body.workflow.steps.map(s => s.split(" (")[0]), ["Draft", "Check", "Fix what the check found"]);
  assert.ok(fs.existsSync(path.join(x.mine("weekly-report"), "workflow.md")));
  // The page's own list sees it, and the active copy an agent reads is written into the project.
  const page = await (await fetch(`${x.base}/workflows`)).json();
  assert.equal(page.workflows.find(w => w.id === "weekly-report")?.enabled, true);
  assert.ok(fs.existsSync(path.join(x.project.docsPath, ".penecho", "workflows", "weekly-report.md")));
  // The Line says which workflow its talk made, and the page gets it with the Line.
  assert.equal(F.parseLine(x.service.readDoc(x.project, "talk")).front[WorkflowTalk.OF], "weekly-report");
  const line = x.service.stateOf(x.project).lines.find(l => l.slug === "talk");
  assert.equal(line.workflowTalk.id, "weekly-report");
  assert.equal(line.workflowTalk.name, "Weekly report");
  assert.equal(line.workflowTalk.enabled, true);

  // A second one with the same id is refused: that is an update.
  const again = await x.agentCall({ do:"create", markdown:GOOD });
  assert.equal(again.status, 409);
  assert.equal(again.body.code, "EXISTS");
  const got = (await x.agentCall({ do:"get", id:"weekly-report" })).body.workflow;
  assert.equal(got.files[0].path, "workflow.md");
  assert.match(got.files[0].text, /Weekly report/);
  assert.equal((await x.agentCall({ do:"get", id:"nope" })).status, 404);
});

test("a refused save returns the errors and leaves nothing half made", async t => {
  const x = await setup(t);
  const before = fs.existsSync(path.join(x.directory, "workflows", "mine")) ? fs.readdirSync(path.join(x.directory, "workflows", "mine")) : [];
  // The template's own words are never a real description.
  const blank = GOOD.replace(/^description: .*$/m, "description: Describe what kind of request should use this workflow.").replace(/^not for: .*$/m, "not for: Requests better handled by another workflow or a plain Work.");
  const hollow = await x.agentCall({ do:"create", markdown:blank });
  assert.equal(hollow.status, 400);
  assert.equal(hollow.body.code, "INVALID_WORKFLOW");
  assert.deepEqual(hollow.body.errors.map(e => e.key).sort(), ["description", "not for"]);
  // A step that names a Skill that is not there, and a check that points at nothing, come back together.
  const broken = await x.agentCall({ do:"create", markdown:GOOD.replace("skills: plain-words", "skills: no-such-skill").replace("checks: draft", "checks: ghost") });
  assert.equal(broken.status, 400);
  const keys = broken.body.errors.map(e => e.key);
  assert.ok(keys.includes("steps.draft.skills") && keys.includes("steps.check.checks"), keys.join(","));
  // Too long for a model to choose by, and no brief at all.
  const long = await x.agentCall({ do:"create", markdown:GOOD.replace(/^description: .*$/m, `description: ${"x".repeat(201)}`) });
  assert.match(long.body.errors[0].message, /at most 200/);
  const empty = await x.agentCall({ do:"create", markdown:GOOD.replace("Write the report from this week's Lines and files. Three short parts: done, blocked, next.", "").replace("- skills: plain-words\n", "") });
  assert.equal(empty.body.errors[0].key, "steps.draft.brief");
  assert.equal((await x.agentCall({ do:"create" })).status, 400);
  assert.equal((await x.agentCall({ do:"create", markdown:GOOD, skills:{ "Bad Name":"---\nid: x\n---\nhi" } })).status, 400);
  // Nothing was made, listed or written for any of them.
  const now = fs.existsSync(path.join(x.directory, "workflows", "mine")) ? fs.readdirSync(path.join(x.directory, "workflows", "mine")) : [];
  assert.deepEqual(now.filter(n => !before.includes(n)), []);
  assert.equal((await (await fetch(`${x.base}/workflows`)).json()).workflows.some(w => w.id === "weekly-report"), false);
  assert.equal(fs.existsSync(path.join(x.project.docsPath, ".penecho", "workflows", "weekly-report.md")), false);
  assert.equal(F.parseLine(x.service.readDoc(x.project, "talk")).front[WorkflowTalk.OF], undefined);
});

test("a workflow takes its own Skill and Challenger files, and an update changes only what is sent", async t => {
  const x = await setup(t);
  const skill = "---\nid: report-voice\nname: Report voice\nversion: 1.0.0\ndescription: Short, flat sentences.\nauthor: You\n---\n\nWrite in short, flat sentences. No adjectives.";
  const opinion = "---\nid: manager-read\nname: Manager read\nversion: 1.0.0\ndescription: A manager skims it.\nauthor: You\n---\n\nRead it as a manager with two minutes. P1 if the blocker is not in the first three lines.";
  const md = GOOD.replace("skills: plain-words", "skills: plain-words, report-voice").replace("second opinions: cold-reader", "second opinions: cold-reader, manager-read");
  const made = await x.agentCall({ do:"create", markdown:md, skills:{ "report-voice":skill }, secondOpinions:{ "manager-read":opinion } });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.ok(fs.existsSync(path.join(x.mine("weekly-report"), "skills", "report-voice.md")));
  assert.ok(fs.existsSync(path.join(x.mine("weekly-report"), "second-opinions", "manager-read.md")));

  // "Change step 2": the whole new workflow.md is sent; the helper files stay.
  const changed = await x.agentCall({ do:"update", id:"weekly-report", markdown:md.replace("- id: check\n- type: review\n- role: review", "- id: check\n- type: review\n- role: second-opinion") });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.match(changed.body.workflow.steps[1], /challenger, check/);
  assert.ok(fs.existsSync(path.join(x.mine("weekly-report"), "skills", "report-voice.md")), "a file not sent stays");
  assert.equal(F.parseLine(x.service.readDoc(x.project, "talk")).front[WorkflowTalk.OF], "weekly-report");
  const modern = await x.agentCall({ do:"update", id:"weekly-report",
    markdown:md.replace("role: review", "role: challenger").replace("second opinions:", "challengers:"),
    secondOpinions:{ "manager-read":opinion },
    challengers:{ "manager-read":opinion.replace("two minutes", "one minute") },
  });
  assert.equal(modern.status, 200, JSON.stringify(modern.body));
  assert.match(fs.readFileSync(path.join(x.mine("weekly-report"), "second-opinions", "manager-read.md"), "utf8"), /one minute/);
  assert.ok(!fs.existsSync(path.join(x.mine("weekly-report"), "challengers", "manager-read.md")));
  const newHelper = await x.agentCall({ do:"update", id:"weekly-report", challengers:{ "another-read":opinion.replace("id: manager-read", "id: another-read") } });
  assert.equal(newHelper.status, 200, JSON.stringify(newHelper.body));
  assert.ok(fs.existsSync(path.join(x.mine("weekly-report"), "challengers", "another-read.md")));
  // A bad update changes nothing.
  const kept = fs.readFileSync(path.join(x.mine("weekly-report"), "workflow.md"), "utf8");
  const bad = await x.agentCall({ do:"update", id:"weekly-report", markdown:md.replace("- id: draft", "- id: Draft!") });
  assert.equal(bad.status, 400);
  assert.equal(fs.readFileSync(path.join(x.mine("weekly-report"), "workflow.md"), "utf8"), kept);
  assert.equal((await x.agentCall({ do:"update", id:"weekly-report" })).status, 400);
  assert.equal((await x.agentCall({ do:"update", id:"ghost", markdown:md })).status, 404);

  // A default workflow is changed as the editor does: the person's own copy, with the original kept.
  const shipped = (await x.agentCall({ do:"get", id:"coding" })).body.workflow;
  const text = shipped.files.find(f => f.path === "workflow.md").text;
  const custom = await x.agentCall({ do:"update", id:"coding", markdown:text.replace("max works: 3", "max works: 4") });
  assert.equal(custom.status, 200, JSON.stringify(custom.body));
  assert.equal(custom.body.workflow.customised, true);
  assert.ok(fs.existsSync(path.join(x.mine("coding"), "workflow.md")));
  assert.equal((await x.agentCall({ do:"remove", id:"coding" })).status, 200, "removing the copy brings the original back");
  assert.equal((await x.agentCall({ do:"get", id:"coding" })).body.workflow.customised, false);
  assert.equal((await x.agentCall({ do:"remove", id:"weekly-report" })).status, 200);
  assert.equal(fs.existsSync(x.mine("weekly-report")), false);
  assert.equal(fs.existsSync(path.join(x.project.docsPath, ".penecho", "workflows", "weekly-report.md")), false);
});

test("a bundle of 500 KB passes the route, a bigger body does not, and a scheduled run may only read", async t => {
  const x = await setup(t);
  const big = Array.from({ length:8 }, (_, i) => [`pad-${i}`, `---\nid: pad-${i}\nname: Pad ${i}\nversion: 1.0.0\ndescription: Padding.\nauthor: You\n---\n\n${"A line of text for size.\n".repeat(2400).slice(0, 60000)}`]);
  const body = { do:"create", markdown:GOOD, skills:Object.fromEntries(big) };
  assert.ok(JSON.stringify(body).length > 400 * 1024 && JSON.stringify(body).length < 512 * 1024 + 10 * 1024);
  const made = await x.agentCall(body);
  assert.equal(made.status, 200, JSON.stringify(made.body).slice(0, 300));
  // Past the limit the server stops reading and closes the connection, as it does for any route.
  // On its own connection, so a reset here is never reused by the calls after it.
  const over = await new Promise(resolve => {
    const target = new URL(`${x.base}/workflow-call?project=${encodeURIComponent(x.project.id)}&line=talk`);
    const request = http.request(target, { method:"POST", agent:false, headers:{ "x-penecho-token":x.pass, connection:"close" } }, response => { response.resume(); resolve({ status:response.statusCode }); });
    request.on("error", () => resolve({ status:0 }));
    request.end(JSON.stringify({ do:"create", markdown:GOOD, skills:{ huge:"x".repeat(700 * 1024) } }));
  });
  assert.ok(over.status === 413 || over.status === 0, `refused, not saved (${over.status})`);

  // Nobody is watching a scheduled run: it reads, and a change is left to the person.
  x.service.writeDoc(x.project, "a-run", F.setFront(F.initialLine({ title:"A run", status:"working", steps:[F.askStep({ words:"x" }), F.workStep({ who:"codex" })] }), { schedule:"sch_1" }));
  const runStep = F.parseLine(x.service.readDoc(x.project, "a-run")).steps.find(st => F.AGENT_LIKE(st)).id;
  x.service.scheduledSteps.add(`${x.service.key(x.project, "a-run")}:${runStep}`);
  const scheduled = x.service.workflowPass(x.project.id, "a-run");
  assert.equal((await x.agentCall({ do:"list" }, scheduled, "a-run")).status, 200);
  for (const call of [{ do:"create", markdown:GOOD.replace("weekly-report", "another-one") }, { do:"update", id:"weekly-report", markdown:GOOD }, { do:"remove", id:"weekly-report" }]) {
    assert.equal((await x.agentCall(call, scheduled, "a-run")).status, 403, call.do);
  }
});

test("the env of a run names the workflow call, and only a talk Line is given the interview", async t => {
  const x = await setup(t);
  x.service.schedules = x.service.schedules || {};
  x.service.drawEnv = () => ({ PENECHO_DRAW_URL:"http://127.0.0.1:4555/api/draw", PENECHO_DRAW_PASS:"d" });
  const env = x.service.workflowEnv(x.project, "talk");
  assert.match(env.PENECHO_WORKFLOW_URL, /^http:\/\/127\.0\.0\.1:4555\/api\/lines\/workflow-call\?project=.+&line=talk$/);
  assert.equal(env.PENECHO_WORKFLOW_PASS, x.service.workflowPass(x.project.id, "talk"));
  assert.equal(Object.keys(x.service.skillEnv(x.project, "talk")).sort().join(), "PENECHO_SKILL_PASS,PENECHO_SKILL_URL");

  const talk = F.parseLine(x.service.readDoc(x.project, "talk"));
  const first = x.service.workflowTalkSays(talk, { resumed:false });
  assert.match(first, /asking IS the job/);
  assert.match(first, /Ask only what only you know/);
  assert.match(first, /<!-- penecho: ask="Question\? \| Option A \| Option B" -->/);
  assert.match(first, /PENECHO_WORKFLOW_URL/);
  assert.ok(first.length < 7500, `short enough: ${first.length}`);
  const next = x.service.workflowTalkSays(talk, { resumed:true });
  assert.match(next, /asking is the job/);
  assert.ok(next.length < 800);
  // An ordinary Line gets nothing, so it pays nothing.
  x.service.writeDoc(x.project, "plain", F.initialLine({ title:"Plain", status:"working", steps:[F.askStep({ words:"x" }), F.workStep({ who:"codex" })] }));
  assert.equal(x.service.workflowTalkSays(F.parseLine(x.service.readDoc(x.project, "plain")), { resumed:false }), "");
  assert.equal(WorkflowTalk.isTalk({}), false);
});

test("New workflow starts a Direct Line with Workflows off; its Works carry the interview, the first in full and later ones short", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-talk-run-"));
  const script = path.join(root, "runner.cjs"), calls = [], plans = [];
  fs.writeFileSync(script, `
const plan = JSON.parse(process.argv[2]), resume = process.argv[3], say = o => console.log(JSON.stringify(o));
require("node:readline").createInterface({ input:process.stdin }).once("line", line => {
  require("node:fs").writeFileSync(plan.promptFile, JSON.parse(line).message.content.map(p => p.text || "").join(""));
  const id = resume || plan.session;
  say({ type:"system", subtype:"init", session_id:id, model:"fixture" });
  say({ type:"assistant", message:{ id:plan.promptFile, model:"fixture", usage:{ input_tokens:20, cache_read_input_tokens:0, cache_creation_input_tokens:0, output_tokens:20 }, content:[{ type:"text", text:plan.result || "Done." }] } });
  setTimeout(() => { say({ type:"result", session_id:id, is_error:false, result:plan.result || "Done." }); process.stdin.unref(); }, 1);
});`);
  const agents = {
    available:() => [{ id:"fake", name:"Fake", available:true }],
    command:(agent, { workdir, resume }) => {
      const plan = { session:`session-${calls.length + 1}`, ...plans.shift(), promptFile:path.join(root, `prompt-${calls.length}`) };
      calls.push({ agent, resume, prompt:() => fs.readFileSync(plan.promptFile, "utf8") });
      return { command:process.execPath, args:[script, JSON.stringify(plan), resume || ""], cwd:workdir, input:"stream-json", ownInstructions:true };
    },
  };
  const service = new Service({ directory:path.join(root, "state"), agents, autoWatch:false, memory:{ home:root, env:{} }, conversations:{ home:root, env:{} } });
  const project = service.store.create({ name:"Talk run", docsPath:path.join(root, "docs") });
  project.follow = false;
  t.after(async () => { for (const job of service.runningJobs()) await service.stopWork(project, job.slug).catch(() => {}); service.close(); fs.rmSync(root, { recursive:true, force:true }); });
  const until = async (find, what) => { const end = Date.now() + 8000; while (Date.now() < end) { const v = find(); if (v) return v; await new Promise(r => setTimeout(r, 20)); } throw new Error(`Timed out waiting for ${what}`); };
  const doc = slug => F.parseLine(service.readDoc(project, slug));
  const promptOf = async n => { await until(() => calls.length > n && fs.existsSync(path.join(root, `prompt-${n}`)), `prompt ${n}`); return calls[n].prompt(); };

  plans.push({ result:"Which requests?\n\n<!-- penecho: ask=\"What starts it? | Asking for a \"weekly\" report | Something else\" -->" });
  await assert.rejects(() => service.startWorkflowTalk(project, { text:"  " }), { code:"EMPTY" });
  await assert.rejects(() => service.startWorkflowTalk(project, { text:"x", workflow:"ghost" }), { code:"NOT_FOUND" });
  const { slug } = await service.startWorkflowTalk(project, { text:"A workflow for my weekly report" });
  const front = doc(slug).front;
  assert.equal(front[WorkflowTalk.TALK], "yes");
  assert.equal(front.workflows, "off", "it picks no workflow itself");
  assert.equal(front.orchestrator, undefined, "Direct, no Autopilot");
  const first = await promptOf(0);
  assert.match(first, /A workflow for my weekly report/);
  assert.match(first, /# Workflow talk/);
  assert.match(first, /asking IS the job/);
  assert.doesNotMatch(first, /Workflows you may choose from|workflow="/, "no workflow list on a talk");
  await until(() => !service.heldWorks(project, slug).length && doc(slug).status !== "working", "the Line to come to rest");
  assert.deepEqual(service.lineQuestionsState(project, slug, doc(slug)).allQuestions.map(q => [q.text, q.options]), [["What starts it?", ['Asking for a "weekly" report', "Something else"]]], "its answer buttons, quotation marks and all");

  // A fresh conversation for the next Work is told the whole of it again.
  plans.push({ result:"Noted." });
  await service.addAgentTask(project, slug, { text:"A weekly report: the one for my manager." });
  const second = await promptOf(1);
  assert.match(second, /A weekly report: the one for my manager\./);
  assert.match(second, /# Workflow talk/);
  await until(() => !service.heldWorks(project, slug).length && doc(slug).status !== "working", "rest");

  // The person's answer carries on the same conversation, which has the whole text already: it is reminded in a few lines.
  plans.push({ result:"Noted again." });
  await service.addFeedback(project, slug, { text:"Weekly, for my manager.", taskMode:"continue" });
  const third = await promptOf(2);
  assert.ok(calls[2].resume, "the same conversation is resumed");
  assert.match(third, /Weekly, for my manager\./);
  assert.match(third, /Workflow talk \(still on\)/);
  assert.doesNotMatch(third, /# Workflow talk\n/, "the whole text is not sent again to a conversation that has it");
  await until(() => !service.heldWorks(project, slug).length && doc(slug).status !== "working", "rest");

  // Change with AI: the same, about one workflow.
  plans.push({ result:"Which step?" });
  const changed = await service.startWorkflowTalk(project, { text:"Make the check stricter.", workflow:"coding" });
  assert.equal(doc(changed.slug).front[WorkflowTalk.OF], "coding");
  assert.match(doc(changed.slug).title || "", /Coding task/);
  const fourth = await promptOf(3);
  assert.match(fourth, /Change the workflow “Coding task” \(id coding\): Make the check stricter\./);
  assert.match(fourth, /This talk is about the workflow “Coding task” \(id coding\)/);

  // An ordinary Line never hears of any of it.
  plans.push({ result:"Done." });
  const { slug:plain } = await service.createTopic(project, { text:"Fix the typo.", agent:"fake" });
  assert.doesNotMatch(await promptOf(4), /Workflow talk|PENECHO_WORKFLOW/);
  await until(() => !service.heldWorks(project, plain).length && doc(plain).status !== "working", "rest");
});

test("an answer button keeps its quotation marks, and the options after it", () => {
  const asked = tag => F.takeMeta(`Which one?\n\n<!-- penecho: ${tag} -->`);
  const whole = [{ text:"What error should it handle?", options:['Show "Cannot read properties of undefined" on screen', "Crash quietly"] }];
  for (const tag of [
    'ask="What error should it handle? | Show "Cannot read properties of undefined" on screen | Crash quietly"',
    'ask="What error should it handle? | Show \\"Cannot read properties of undefined\\" on screen | Crash quietly"',
    'ask=\'What error should it handle? | Show "Cannot read properties of undefined" on screen | Crash quietly\'',
  ]) {
    const meta = asked(tag);
    assert.equal(meta.text, "Which one?");
    assert.deepEqual(meta.questions, whole, tag);
  }
  assert.deepEqual(asked('ask="Pick a word | Say "yes" | Say "no""').questions, [{ text:"Pick a word", options:['Say "yes"', 'Say "no"'] }], "a quoted word at the very end");
  assert.deepEqual(asked("ask='Don't stop? | It's fine | No'").questions, [{ text:"Don't stop?", options:["It's fine", "No"] }]);
  assert.deepEqual(asked("ask=“Keep “this” one? | Yes | No”").questions, [{ text:"Keep “this” one?", options:["Yes", "No"] }]);
  assert.deepEqual(asked('ask="Which folder? | C:\\work\\" title="A name"').questions, [{ text:"Which folder?", options:["C:\\work\\"] }]);
  assert.deepEqual(asked('ask="Keep <div class="a" id="b"> here? | Yes"').questions, [{ text:'Keep <div class="a" id="b"> here?', options:["Yes"] }]);

  // Other values of the same comment are still their own, whatever one of them holds.
  const several = asked('title="The "new" name" ask="Keep "x"? | Yes | No" waiting="The "key" is missing" next="Fix "x" | Fix the "x" bug"\n  next="Two | Do two"');
  assert.equal(several.title, 'The "new" name');
  assert.deepEqual(several.questions, [{ text:'Keep "x"?', options:["Yes", "No"] }]);
  assert.equal(several.waiting, 'The "key" is missing');
  assert.deepEqual(several.next, [{ label:'Fix "x"', ask:'Fix the "x" bug' }, { label:"Two", ask:"Do two" }]);
  assert.deepEqual(asked('ask="Go? | Yes | No" multi="true"').questions, [{ text:"Go?", options:["Yes", "No"] }], "a value nobody knows is not part of the answer");
  assert.deepEqual(F.takeMeta('<!-- penecho: ask="One "a"? | Yes" -->\n<!-- penecho: ask="Two? | "b" | No" -->').questions, [{ text:'One "a"?', options:["Yes"] }, { text:"Two?", options:['"b"', "No"] }]);
  assert.equal(asked('ask="Never closed').questions, undefined);
  assert.equal(asked('ask=""').questions, undefined);
});

test("the agent-help copy and the interview file say how a workflow is saved", () => {
  const AgentHelp = require("../../modules/projects/agent-help.js");
  const text = AgentHelp.text({ embeddedBrowser:false });
  assert.match(text, /## Workflows \(steps PenEcho runs for a kind of request\)/);
  assert.match(text, /\$PENECHO_WORKFLOW_URL/);
  assert.match(text, /\$PENECHO_WORKFLOW_PASS/);
  const talk = WorkflowTalk.instructions();
  for (const word of ["asking IS the job", "just make it", "penecho: ask=", "not for", "challengers:", "PENECHO_WORKFLOW_URL", "never more than five", "do not save after a single round", "never a double quote"]) assert.ok(talk.toLowerCase().includes(word.toLowerCase()), word);
  // The format example it teaches is itself a valid workflow.
  const example = talk.match(/```\n(---\nformat: 1[\s\S]*?)```/)[1];
  const parsed = require("../../modules/workflows/workflows.js").parse(example, { resolveSkill:() => ({}), resolveSecondOpinion:() => ({}) });
  assert.deepEqual(parsed.errors.map(e => e.message), []);
});

test("a non-talk Line with workflow of exposes workflowTalk for the Open button without injecting legacy workflowTalkSays", async t => {
  const x = await setup(t);
  // Create a regular Line (no `workflow talk: yes`) such as one running the create-workflow workflow.
  x.service.writeDoc(x.project, "create-wf-line", F.initialLine({
    title:"Create weekly report workflow",
    status:"working",
    steps:[F.askStep({ words:"Create a weekly report workflow" }), F.workStep({ who:"codex" })],
  }));
  x.service.sync(x.project);

  // Before saving any workflow, workflowTalk is absent and workflowTalkOf returns null.
  const beforeDoc = F.parseLine(x.service.readDoc(x.project, "create-wf-line"));
  assert.equal(x.service.workflowTalkOf(beforeDoc), null);
  assert.equal(x.service.stateOf(x.project).lines.find(l => l.slug === "create-wf-line").workflowTalk, undefined);

  // Saving via workflow-call sets `workflow of: weekly-report` without setting `workflow talk: yes`.
  const pass = x.service.workflowPass(x.project.id, "create-wf-line");
  const made = await x.agentCall({ do:"create", markdown:GOOD }, pass, "create-wf-line");
  assert.equal(made.status, 200, JSON.stringify(made.body));

  const afterDoc = F.parseLine(x.service.readDoc(x.project, "create-wf-line"));
  assert.equal(WorkflowTalk.isTalk(afterDoc.front), false);
  assert.equal(WorkflowTalk.talkOf(afterDoc.front), "weekly-report");
  assert.deepEqual(x.service.workflowTalkOf(afterDoc), { id:"weekly-report", name:"Weekly report", valid:true, enabled:true });
  assert.equal(x.service.workflowTalkSays(afterDoc, { resumed:false }), "", "no legacy workflow-talk prompt injected");
  assert.equal(x.service.workflowTalkSays(afterDoc, { resumed:true }), "", "no legacy resumed reminder injected");

  const line = x.service.stateOf(x.project).lines.find(l => l.slug === "create-wf-line");
  assert.deepEqual(line.workflowTalk, { id:"weekly-report", name:"Weekly report", valid:true, enabled:true });

  // If the workflow is later removed, workflowTalk surfaces gone:true cleanly.
  assert.equal((await x.agentCall({ do:"remove", id:"weekly-report" }, pass, "create-wf-line")).status, 200);
  const afterGone = x.service.stateOf(x.project).lines.find(l => l.slug === "create-wf-line");
  assert.deepEqual(afterGone.workflowTalk, { id:"weekly-report", name:"weekly-report", gone:true });
});
